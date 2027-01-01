// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2a-crypto-split-no-ext
// X.509 与 PEM/DER 全路径深度验证套件：覆盖解析、SPKI Pin、私钥核对、纯内存链校验、CSR 与签发。
#pragma once

#include "CryptoAsymmetric.hpp"
#include "CryptoPqc.hpp"
#include "CryptoX509.hpp"

#include <cstdint>
#include <cstdio>
#include <cstring>
#include <stdexcept>
#include <string>
#include <string_view>
#include <utility>

namespace crypto_x509_test {

inline openfsn::Bytes toUtf8Bytes(openfsn::StringView text) {
  return openfsn::Bytes::fromSpan(openfsn::ByteSpan(text));
}

template <typename Fn>
inline bool expectOfslError(Fn&& fn, ofsn_status_t expectedCode, const char* label, int& failures) {
  const auto res = fn();
  if (res.ok()) {
    std::printf("FAIL[%s]: 期望失败错误码(%d) 但成功返回\n", label, static_cast<int>(expectedCode));
    failures += 1;
    return false;
  }
  if (res.code() != expectedCode) {
    std::printf("FAIL[%s]: 期望错误码 %d 实际 %d (%s)\n",
                label, static_cast<int>(expectedCode), static_cast<int>(res.code()), res.name());
    failures += 1;
    return false;
  }
  return true;
}

template <typename T>
inline T requireResult(openfsn::Result<T>&& res, const char* label, int& failures) {
  if (!res.ok()) {
    std::printf("FAIL[%s]: 意外失败 code=%d (%s)\n",
                label, static_cast<int>(res.code()), res.name());
    failures += 1;
    throw std::runtime_error(label);
  }
  if constexpr (!std::is_void_v<T>) return std::move(res.value());
}

inline void runX509Suite(const openfsn::OfslContext& ctx,
                         const openfsn::OfslContext& emptyCtx,
                         const openfsn::OfslContext& asymCtx,
                         const openfsn::OfslContext& pqcCtx,
                         int& failures) {
  using openfsn::crypto::asymmetric::Ed448;
  using openfsn::crypto::pqc::MLDSA;
  using openfsn::crypto::x509::X509;
  using openfsn::crypto::x509::X509CsrOptions;
  using openfsn::crypto::x509::X509SignOptions;
  using openfsn::crypto::x509::X509VerifyOptions;

  // 1. 生成三级 Ed448 密钥对：Root CA、Intermediate CA、Leaf
  const auto rootKp = requireResult(Ed448::generateKeyPair(asymCtx), "x509.gen.root", failures);
  const auto interKp = requireResult(Ed448::generateKeyPair(asymCtx), "x509.gen.inter", failures);
  const auto leafKp = requireResult(Ed448::generateKeyPair(asymCtx), "x509.gen.leaf", failures);
  const auto rogueRootKp = requireResult(Ed448::generateKeyPair(asymCtx), "x509.gen.rogue", failures);

  // 2. 无授权上下文必须被拒绝
  expectOfslError([&]() { return X509::parse(emptyCtx, rootKp.publicKey); },
                  OFSN_ERR_PERMISSION_DENIED, "x509.parse.unauth", failures);

  // 3. 自签 Root CA 与 Rogue Root CA
  X509SignOptions rootOpts{};
  rootOpts.commonName = "OpenFSN Root CA";
  rootOpts.organization = openfsn::String("OpenFSN");
  rootOpts.country = openfsn::String("CN");
  rootOpts.validDays = 3650;
  rootOpts.isCa = true;
  rootOpts.pathLen = 1;
  const auto rootPem = requireResult(
      X509::signCertificate(ctx, rootKp.publicKey, openfsn::nullopt, rootKp.privateKey, rootOpts),
      "x509.sign.root", failures);
  const auto rootBytes = toUtf8Bytes(rootPem);

  X509SignOptions rogueOpts = rootOpts;
  rogueOpts.commonName = "Rogue Root CA";
  const auto roguePem = requireResult(
      X509::signCertificate(ctx, rogueRootKp.publicKey, openfsn::nullopt, rogueRootKp.privateKey, rogueOpts),
      "x509.sign.rogue", failures);
  const auto rogueBytes = toUtf8Bytes(roguePem);

  // 4. pemToDer / derToPem 往返与安全校验
  const auto rootDer = requireResult(X509::pemToDer(ctx, rootPem), "x509.pemToDer.root", failures);
  const auto rePem = requireResult(X509::derToPem(ctx, rootDer, "CERTIFICATE"), "x509.derToPem.root", failures);
  const auto rootDer2 = requireResult(X509::pemToDer(ctx, rePem), "x509.pemToDer.root2", failures);
  if (rootDer.empty() || !(rootDer == rootDer2)) {
    std::printf("FAIL[x509.pem_der_roundtrip]: DER 往返不一致\n");
    failures += 1;
  }
  expectOfslError([&]() { return X509::derToPem(ctx, rootDer, "BAD\nLABEL"); },
                  OFSN_ERR_INVALID_ARG, "x509.derToPem.label_injection", failures);
  expectOfslError([&]() { return X509::derToPem(ctx, rootDer, "CERT---FAKE"); },
                  OFSN_ERR_INVALID_ARG, "x509.derToPem.dash_label", failures);
  expectOfslError([&]() { return X509::derToPem(ctx, rootDer, "-CERT"); },
                  OFSN_ERR_INVALID_ARG, "x509.derToPem.leading_dash_label", failures);
  expectOfslError([&]() { return X509::derToPem(ctx, rootDer, "CERT-"); },
                  OFSN_ERR_INVALID_ARG, "x509.derToPem.trailing_dash_label", failures);

  // 5. parse 解析 Root CA 详情
  const auto rootInfo = requireResult(X509::parse(ctx, rootDer), "x509.parse.root", failures);
  const std::string_view rootSubject(rootInfo.subjectDn.data(), rootInfo.subjectDn.size());
  if (!rootInfo.isCa || rootInfo.pathLen != 1 || rootSubject.find("OpenFSN Root CA") == std::string_view::npos
      || rootInfo.fingerprintSha256Hex.size() != 64 || rootInfo.spkiSha256Hex.size() != 64
      || !(rootInfo.publicKeyDer == rootKp.publicKey)) {
    std::printf("FAIL[x509.parse.root]: 解析结果字段不符合预期\n");
    failures += 1;
  }

  // 6. checkPrivateKey 与 computeSpkiPin
  if (!requireResult(X509::checkPrivateKey(ctx, rootBytes, rootKp.privateKey),
                     "x509.checkPrivateKey.match", failures)) {
    std::printf("FAIL[x509.checkPrivateKey.match]: 匹配私钥返回 false\n");
    failures += 1;
  }
  if (requireResult(X509::checkPrivateKey(ctx, rootBytes, leafKp.privateKey),
                    "x509.checkPrivateKey.mismatch", failures)) {
    std::printf("FAIL[x509.checkPrivateKey.mismatch]: 错误私钥返回 true\n");
    failures += 1;
  }
  const auto rootPin = requireResult(X509::computeSpkiPin(ctx, rootBytes), "x509.computeSpkiPin.root", failures);
  if (!(rootPin.sha256Hex == rootInfo.spkiSha256Hex) || !(rootPin.sha256Base64 == rootInfo.spkiSha256Base64)
      || rootPin.sha256Bytes.size() != 32) {
    std::printf("FAIL[x509.computeSpkiPin]: SPKI Pin 与 parse 不一致\n");
    failures += 1;
  }

  // 7. 签发 Intermediate CA 并用 CSR 签发 Leaf 证书
  X509SignOptions interOpts{};
  interOpts.commonName = "OpenFSN Intermediate CA";
  interOpts.organization = openfsn::String("OpenFSN");
  interOpts.validDays = 1825;
  interOpts.isCa = true;
  interOpts.pathLen = 0;
  const auto interPem = requireResult(
      X509::signCertificate(ctx, interKp.publicKey, openfsn::Optional<openfsn::Bytes>(rootBytes), rootKp.privateKey, interOpts),
      "x509.sign.inter", failures);
  const auto interBytes = toUtf8Bytes(interPem);

  X509CsrOptions csrOpts{};
  csrOpts.commonName = "api.openfsn.test";
  csrOpts.organization = openfsn::String("OpenFSN");
  csrOpts.country = openfsn::String("CN");
  csrOpts.dnsNames = {"api.openfsn.test", "edge.openfsn.test"};
  csrOpts.ipAddresses = {"127.0.0.1"};
  const auto leafCsrPem = requireResult(X509::createCsr(ctx, leafKp.privateKey, csrOpts), "x509.createCsr", failures);
  const std::string_view csrView(leafCsrPem.data(), leafCsrPem.size());
  if (csrView.find("BEGIN CERTIFICATE REQUEST") == std::string_view::npos) {
    std::printf("FAIL[x509.createCsr]: 未产出标准 CSR PEM\n");
    failures += 1;
  }

  X509SignOptions leafOpts{};
  leafOpts.commonName = "api.openfsn.test";
  leafOpts.validDays = 90;
  leafOpts.isCa = false;
  leafOpts.pathLen = -1;
  leafOpts.dnsNames = {"api.openfsn.test", "edge.openfsn.test"};
  leafOpts.ipAddresses = {"127.0.0.1"};
  const auto leafPem = requireResult(
      X509::signCertificate(ctx, toUtf8Bytes(leafCsrPem), openfsn::Optional<openfsn::Bytes>(interBytes), interKp.privateKey, leafOpts),
      "x509.sign.leaf", failures);
  const auto leafBytes = toUtf8Bytes(leafPem);
  const auto leafInfo = requireResult(X509::parse(ctx, leafBytes), "x509.parse.leaf", failures);
  const auto leafPin = requireResult(X509::computeSpkiPin(ctx, leafBytes), "x509.computeSpkiPin.leaf", failures);
  if (leafInfo.isCa || leafInfo.dnsNames.size() != 2 || leafInfo.ipAddresses.size() != 1) {
    std::printf("FAIL[x509.parse.leaf]: Leaf SAN/CA 属性错误\n");
    failures += 1;
  }

  // 非 CA 证书尝试签发子证书必须被拒绝
  expectOfslError(
      [&]() { return X509::signCertificate(ctx, rootKp.publicKey, openfsn::Optional<openfsn::Bytes>(leafBytes), leafKp.privateKey, leafOpts); },
      OFSN_CRYPTO_X509_ERR_INVALID_CERTIFICATE, "x509.sign.non_ca_issuer", failures);

  // 空字节 issuerCertInput / 非法 pathLen / pathLen=0 中间 CA 签发子 CA / DN NUL 字节拒绝
  expectOfslError(
      [&]() { return X509::signCertificate(ctx, leafKp.publicKey, openfsn::Optional<openfsn::Bytes>(openfsn::Bytes{}), interKp.privateKey, leafOpts); },
      OFSN_CRYPTO_X509_ERR_INVALID_CERTIFICATE, "x509.sign.empty_issuer_bytes", failures);
  {
    X509SignOptions badPathLeaf = leafOpts;
    badPathLeaf.pathLen = 0;
    expectOfslError(
        [&]() { return X509::signCertificate(ctx, leafKp.publicKey, openfsn::Optional<openfsn::Bytes>(interBytes), interKp.privateKey, badPathLeaf); },
        OFSN_ERR_INVALID_ARG, "x509.sign.leaf_with_pathlen", failures);
    X509SignOptions badPathNeg = interOpts;
    badPathNeg.pathLen = -2;
    expectOfslError(
        [&]() { return X509::signCertificate(ctx, interKp.publicKey, openfsn::Optional<openfsn::Bytes>(rootBytes), rootKp.privateKey, badPathNeg); },
        OFSN_ERR_INVALID_ARG, "x509.sign.pathlen_lt_minus1", failures);
    X509SignOptions subCaOpts = interOpts;
    subCaOpts.commonName = "Illegal Sub CA";
    subCaOpts.pathLen = 0;
    expectOfslError(
        [&]() { return X509::signCertificate(ctx, leafKp.publicKey, openfsn::Optional<openfsn::Bytes>(interBytes), interKp.privateKey, subCaOpts); },
        OFSN_CRYPTO_X509_ERR_INVALID_CERTIFICATE, "x509.sign.pathlen0_subca", failures);
    X509SignOptions nulOrgOpts = leafOpts;
    nulOrgOpts.organization = openfsn::String("bad\0org", 7);
    expectOfslError(
        [&]() { return X509::signCertificate(ctx, leafKp.publicKey, openfsn::Optional<openfsn::Bytes>(interBytes), interKp.privateKey, nulOrgOpts); },
        OFSN_ERR_INVALID_ARG, "x509.sign.dn_nul.sdk", failures);
    const char nulSignOptsJson[] =
        "{\"commonName\":\"a\",\"country\":null,\"dnsNames\":[],\"ipAddresses\":[],"
        "\"isCa\":false,\"organization\":\"bad\\u0000org\",\"pathLen\":-1,\"serialHex\":null,\"validDays\":30}";
    const char nullIssuerJson[] = "null";
    std::uint64_t tmpLen = 0;
    const auto cSignNul = ofsn_x509_cert_sign(
        ctx.nativeHandle(), leafKp.publicKey.data(), leafKp.publicKey.size(),
        reinterpret_cast<const std::uint8_t*>(nullIssuerJson), sizeof(nullIssuerJson) - 1,
        interKp.privateKey.data(), interKp.privateKey.size(),
        reinterpret_cast<const std::uint8_t*>(nulSignOptsJson), sizeof(nulSignOptsJson) - 1,
        nullptr, 0, &tmpLen);
    if (cSignNul != OFSN_ERR_INVALID_ARG) {
      std::printf("FAIL[x509.sign.dn_nul.core]: 期望 -2 实际 %d\n", static_cast<int>(cSignNul));
      failures += 1;
    }
  }
  {
    X509CsrOptions nulCsr = csrOpts;
    nulCsr.country = openfsn::String("C\0N", 3);
    expectOfslError(
        [&]() { return X509::createCsr(ctx, leafKp.privateKey, nulCsr); },
        OFSN_ERR_INVALID_ARG, "x509.csr.dn_nul.sdk", failures);
    const char nulCsrOptsJson[] =
        "{\"commonName\":\"a\",\"country\":\"C\\u0000N\",\"dnsNames\":[],\"ipAddresses\":[],\"organization\":null}";
    std::uint64_t tmpLen = 0;
    const auto cCsrNul = ofsn_x509_csr_generate(
        ctx.nativeHandle(), leafKp.privateKey.data(), leafKp.privateKey.size(),
        reinterpret_cast<const std::uint8_t*>(nulCsrOptsJson), sizeof(nulCsrOptsJson) - 1,
        nullptr, 0, &tmpLen);
    if (cCsrNul != OFSN_ERR_INVALID_ARG) {
      std::printf("FAIL[x509.csr.dn_nul.core]: 期望 -2 实际 %d\n", static_cast<int>(cCsrNul));
      failures += 1;
    }
  }

  // 8. verifyChain 完整正反例验证
  const openfsn::Array<openfsn::Bytes> interChain{interBytes};
  const openfsn::Array<openfsn::Bytes> rootAnchors{rootBytes};
  const openfsn::Array<openfsn::Bytes> rogueAnchors{rogueBytes};
  const std::int64_t midTime = (leafInfo.notBeforeEpochSec + leafInfo.notAfterEpochSec) / 2;
  X509VerifyOptions okVerify{};
  okVerify.hostname = openfsn::String("api.openfsn.test");
  okVerify.verificationTimeEpochSec = midTime;
  okVerify.expectedSpkiPinsBase64 = {leafPin.sha256Base64};
  const auto resOk = requireResult(
      X509::verifyChain(ctx, leafBytes, interChain, rootAnchors, openfsn::Optional<X509VerifyOptions>(okVerify)),
      "x509.verifyChain.ok", failures);
  if (!resOk.valid || !resOk.matchedSpkiPin || resOk.chainLength != 3
      || !(resOk.leafFingerprintSha256Hex == leafInfo.fingerprintSha256Hex)) {
    std::printf("FAIL[x509.verifyChain.ok]: valid=%d status=%s chainLen=%u matchedPin=%d\n",
                resOk.valid ? 1 : 0, resOk.statusCode.c_str(), resOk.chainLength, resOk.matchedSpkiPin ? 1 : 0);
    failures += 1;
  }

  X509VerifyOptions badHost = okVerify;
  badHost.hostname = openfsn::String("evil.openfsn.test");
  const auto resBadHost = requireResult(
      X509::verifyChain(ctx, leafBytes, interChain, rootAnchors, openfsn::Optional<X509VerifyOptions>(badHost)),
      "x509.verifyChain.bad_host", failures);
  if (resBadHost.valid) {
    std::printf("FAIL[x509.verifyChain.bad_host]: 错主机名居然通过\n");
    failures += 1;
  }

  X509VerifyOptions badPin = okVerify;
  badPin.expectedSpkiPinsBase64 = {"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA="};
  const auto resBadPin = requireResult(
      X509::verifyChain(ctx, leafBytes, interChain, rootAnchors, openfsn::Optional<X509VerifyOptions>(badPin)),
      "x509.verifyChain.bad_pin", failures);
  if (resBadPin.valid || resBadPin.matchedSpkiPin) {
    std::printf("FAIL[x509.verifyChain.bad_pin]: 错 SPKI Pin 居然通过\n");
    failures += 1;
  }

  const auto resRogue = requireResult(
      X509::verifyChain(ctx, leafBytes, interChain, rogueAnchors, openfsn::Optional<X509VerifyOptions>(okVerify)),
      "x509.verifyChain.rogue_ca", failures);
  if (resRogue.valid) {
    std::printf("FAIL[x509.verifyChain.rogue_ca]: 未知根证书居然通过\n");
    failures += 1;
  }

  X509VerifyOptions expired = okVerify;
  expired.verificationTimeEpochSec = leafInfo.notAfterEpochSec + 3600;
  const auto resExpired = requireResult(
      X509::verifyChain(ctx, leafBytes, interChain, rootAnchors, openfsn::Optional<X509VerifyOptions>(expired)),
      "x509.verifyChain.expired", failures);
  if (resExpired.valid) {
    std::printf("FAIL[x509.verifyChain.expired]: 过期时间居然通过\n");
    failures += 1;
  }

  expectOfslError([&]() { return X509::verifyChain(ctx, leafBytes, interChain, openfsn::Array<openfsn::Bytes>{}, openfsn::nullopt); },
                  OFSN_ERR_INVALID_ARG, "x509.verifyChain.empty_anchors", failures);
  openfsn::Array<openfsn::Bytes> tooManyIntermediates;
  for (int i = 0; i < 17; ++i) tooManyIntermediates.push(interBytes);
  expectOfslError([&]() { return X509::verifyChain(ctx, leafBytes, tooManyIntermediates, rootAnchors, openfsn::nullopt); },
                  OFSN_ERR_INVALID_ARG, "x509.verifyChain.too_many_intermediates", failures);
  openfsn::Bytes oversizedCert;
  oversizedCert.resize(1048577U);
  std::memset(oversizedCert.data(), 0x30, oversizedCert.size());
  expectOfslError([&]() { return X509::parse(ctx, oversizedCert); },
                  OFSN_ERR_RESOURCE_EXHAUSTED, "x509.parse.oversized", failures);

  {
    X509VerifyOptions negTime = okVerify;
    negTime.verificationTimeEpochSec = -1LL;
    expectOfslError([&]() { return X509::verifyChain(ctx, leafBytes, interChain, rootAnchors, openfsn::Optional<X509VerifyOptions>(negTime)); },
                    OFSN_ERR_INVALID_ARG, "x509.verifyChain.negative_epoch", failures);

    X509VerifyOptions hugeTime = okVerify;
    hugeTime.verificationTimeEpochSec = 10000000000LL;
    expectOfslError([&]() { return X509::verifyChain(ctx, leafBytes, interChain, rootAnchors, openfsn::Optional<X509VerifyOptions>(hugeTime)); },
                    OFSN_ERR_INVALID_ARG, "x509.verifyChain.overflow_epoch", failures);

    X509VerifyOptions emptyHost = okVerify;
    emptyHost.hostname = openfsn::String("");
    expectOfslError([&]() { return X509::verifyChain(ctx, leafBytes, interChain, rootAnchors, openfsn::Optional<X509VerifyOptions>(emptyHost)); },
                    OFSN_ERR_INVALID_ARG, "x509.verifyChain.empty_hostname", failures);

    X509VerifyOptions nulHost = okVerify;
    nulHost.hostname = openfsn::String("api\0evil", 8);
    expectOfslError([&]() { return X509::verifyChain(ctx, leafBytes, interChain, rootAnchors, openfsn::Optional<X509VerifyOptions>(nulHost)); },
                    OFSN_ERR_INVALID_ARG, "x509.verifyChain.nul_hostname.sdk", failures);
    const char interEmpty[] = "[]";
    const char anchorNonEmpty[] = "[\"AA\"]";
    const char nulHostJson[] =
        "{\"crlPems\":[],\"expectedSpkiPinsBase64\":[],\"hostname\":\"api\\u0000evil\","
        "\"maxChainDepth\":null,\"ocspResponses\":[],\"requireRevocationInfo\":false,"
        "\"usage\":null,\"verificationTimeEpochSec\":null}";
    std::uint64_t tmpLen = 0;
    const auto cVerifyNul = ofsn_x509_chain_verify(
        ctx.nativeHandle(), leafBytes.data(), leafBytes.size(),
        reinterpret_cast<const std::uint8_t*>(interEmpty), sizeof(interEmpty) - 1,
        reinterpret_cast<const std::uint8_t*>(anchorNonEmpty), sizeof(anchorNonEmpty) - 1,
        reinterpret_cast<const std::uint8_t*>(nulHostJson), sizeof(nulHostJson) - 1,
        nullptr, 0, &tmpLen);
    if (cVerifyNul != OFSN_ERR_INVALID_ARG) {
      std::printf("FAIL[x509.verifyChain.nul_hostname.core]: 期望 -2 实际 %d\n", static_cast<int>(cVerifyNul));
      failures += 1;
    }

    // FIX-07: usage 默认拒绝 UNSPECIFIED、tlsServer 缺 hostname 拒绝、requireRevocationInfo 无材料拒绝
    X509VerifyOptions unspecifiedUsage = okVerify;
    unspecifiedUsage.usage = openfsn::String("UNSPECIFIED");
    expectOfslError([&]() { return X509::verifyChain(ctx, leafBytes, interChain, rootAnchors, openfsn::Optional<X509VerifyOptions>(unspecifiedUsage)); },
                    OFSN_ERR_INVALID_ARG, "x509.verifyChain.usage_unspecified", failures);

    X509VerifyOptions missingHostTlsServer = okVerify;
    missingHostTlsServer.hostname.reset();
    missingHostTlsServer.usage = openfsn::String("tlsServer");
    expectOfslError([&]() { return X509::verifyChain(ctx, leafBytes, interChain, rootAnchors, openfsn::Optional<X509VerifyOptions>(missingHostTlsServer)); },
                    OFSN_ERR_INVALID_ARG, "x509.verifyChain.tls_server_missing_host", failures);

    X509VerifyOptions reqRev = okVerify;
    reqRev.requireRevocationInfo = true;
    const auto resNoRev = requireResult(
        X509::verifyChain(ctx, leafBytes, interChain, rootAnchors, openfsn::Optional<X509VerifyOptions>(reqRev)),
        "x509.verifyChain.require_revocation_missing", failures);
    if (resNoRev.valid) {
      std::printf("FAIL[x509.verifyChain.require_revocation_missing]: 无吊销材料居然通过\n");
      failures += 1;
    }
  }

  // 9. 非 PKCS#8 裸密钥输入被干净拒绝 + DER 颁发者与显式 serialHex 签发验证
  const auto mldsaKp = requireResult(MLDSA::generateKeyPair(pqcCtx, "ML-DSA-44"), "x509.gen.mldsa", failures);
  X509SignOptions rawRejectOpts{};
  rawRejectOpts.commonName = "Invalid Raw Key Cert";
  rawRejectOpts.validDays = 365;
  rawRejectOpts.isCa = false;
  rawRejectOpts.pathLen = -1;
  expectOfslError(
      [&]() { return X509::signCertificate(ctx, mldsaKp.publicKey, openfsn::nullopt, mldsaKp.privateKey, rawRejectOpts); },
      OFSN_CRYPTO_X509_ERR_INVALID_KEY, "x509.sign.raw_pqc_rejected", failures);

  X509SignOptions explicitSerialOpts = leafOpts;
  explicitSerialOpts.serialHex = openfsn::String("0102030405060708");
  const auto interDer = requireResult(X509::pemToDer(ctx, interPem), "x509.pemToDer.inter", failures);
  const auto derIssuedPem = requireResult(
      X509::signCertificate(ctx, leafKp.publicKey, openfsn::Optional<openfsn::Bytes>(interDer), interKp.privateKey, explicitSerialOpts),
      "x509.sign.der_issued", failures);
  const auto derIssuedInfo = requireResult(X509::parse(ctx, toUtf8Bytes(derIssuedPem)), "x509.parse.der_issued", failures);
  if (!(derIssuedInfo.serialHex == "0102030405060708")) {
    std::printf("FAIL[x509.sign.serialHex]: serial=%s\n", derIssuedInfo.serialHex.c_str());
    failures += 1;
  }

  {
    X509SignOptions oddSerial = leafOpts;
    oddSerial.serialHex = openfsn::String("123");
    expectOfslError(
        [&]() { return X509::signCertificate(ctx, leafKp.publicKey, openfsn::Optional<openfsn::Bytes>(interBytes), interKp.privateKey, oddSerial); },
        OFSN_ERR_INVALID_ARG, "x509.sign.odd_serial", failures);
    X509SignOptions msb20Serial = leafOpts;
    const std::string msb20Str = "80" + std::string(38, '0');
    msb20Serial.serialHex = openfsn::String(msb20Str.data(), msb20Str.size());
    expectOfslError(
        [&]() { return X509::signCertificate(ctx, leafKp.publicKey, openfsn::Optional<openfsn::Bytes>(interBytes), interKp.privateKey, msb20Serial); },
        OFSN_ERR_INVALID_ARG, "x509.sign.msb20_serial", failures);
  }

  std::printf("OK: X.509 全部 8 个接口及安全负例验证通过\n");
}

}  // namespace crypto_x509_test
