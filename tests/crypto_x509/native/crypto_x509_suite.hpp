// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2a-crypto-split-no-ext
// X.509 与 PEM/DER 全路径深度验证套件：覆盖解析、SPKI Pin、私钥核对、纯内存链校验、CSR 与签发。
#pragma once

#include "CryptoAsymmetric.hpp"
#include "CryptoPqc.hpp"
#include "CryptoX509.hpp"

#include <cstdint>
#include <cstdio>
#include <optional>
#include <span>
#include <stdexcept>
#include <string>
#include <vector>

namespace crypto_x509_test {

inline std::vector<std::uint8_t> toUtf8Bytes(const std::string& text) {
  return std::vector<std::uint8_t>(text.begin(), text.end());
}

template <typename ErrType, typename Fn>
inline bool expectOfslError(Fn&& fn, ofsn_status_t expectedCode, const char* label, int& failures) {
  try {
    fn();
    std::printf("FAIL[%s]: 期望抛出 OFSLError(%d) 但成功返回\n", label, static_cast<int>(expectedCode));
    failures += 1;
    return false;
  } catch (const ErrType& err) {
    if (err.code != expectedCode) {
      std::printf("FAIL[%s]: 期望错误码 %d 实际 %d (%s)\n",
                  label, static_cast<int>(expectedCode), static_cast<int>(err.code), err.name.c_str());
      failures += 1;
      return false;
    }
    return true;
  } catch (const std::exception& err) {
    std::printf("FAIL[%s]: 抛出非目标 OFSLError 异常: %s\n", label, err.what());
    failures += 1;
    return false;
  }
}

inline void runX509Suite(const openfsn::crypto_x509::OfslContext& ctx,
                         const openfsn::crypto_x509::OfslContext& emptyCtx,
                         const openfsn::crypto_asymmetric::OfslContext& asymCtx,
                         const openfsn::crypto_pqc::OfslContext& pqcCtx,
                         int& failures) {
  using openfsn::crypto::asymmetric::Ed448;
  using openfsn::crypto::pqc::MLDSA;
  using openfsn::crypto::x509::X509;
  using openfsn::crypto::x509::X509CsrOptions;
  using openfsn::crypto::x509::X509SignOptions;
  using openfsn::crypto::x509::X509VerifyOptions;
  using X509Error = openfsn::crypto_x509::OFSLError;

  // 1. 生成三级 Ed448 密钥对：Root CA、Intermediate CA、Leaf
  const auto rootKp = Ed448::generateKeyPair(asymCtx);
  const auto interKp = Ed448::generateKeyPair(asymCtx);
  const auto leafKp = Ed448::generateKeyPair(asymCtx);
  const auto rogueRootKp = Ed448::generateKeyPair(asymCtx);

  // 2. 无授权上下文必须被拒绝
  expectOfslError<X509Error>([&]() { (void)X509::parse(emptyCtx, rootKp.publicKey); },
                             OFSN_ERR_PERMISSION_DENIED, "x509.parse.unauth", failures);

  // 3. 自签 Root CA 与 Rogue Root CA
  X509SignOptions rootOpts{};
  rootOpts.commonName = "OpenFSN Root CA";
  rootOpts.organization = "OpenFSN";
  rootOpts.country = "CN";
  rootOpts.validDays = 3650;
  rootOpts.isCa = true;
  rootOpts.pathLen = 1;
  const auto rootPem = X509::signCertificate(ctx, rootKp.publicKey, std::nullopt, rootKp.privateKey, rootOpts);
  const auto rootBytes = toUtf8Bytes(rootPem);

  X509SignOptions rogueOpts = rootOpts;
  rogueOpts.commonName = "Rogue Root CA";
  const auto roguePem = X509::signCertificate(ctx, rogueRootKp.publicKey, std::nullopt, rogueRootKp.privateKey, rogueOpts);
  const auto rogueBytes = toUtf8Bytes(roguePem);

  // 4. pemToDer / derToPem 往返与安全校验
  const auto rootDer = X509::pemToDer(ctx, rootPem);
  const auto rePem = X509::derToPem(ctx, rootDer, "CERTIFICATE");
  const auto rootDer2 = X509::pemToDer(ctx, rePem);
  if (rootDer.empty() || rootDer != rootDer2) {
    std::printf("FAIL[x509.pem_der_roundtrip]: DER 往返不一致\n");
    failures += 1;
  }
  expectOfslError<X509Error>([&]() { (void)X509::derToPem(ctx, rootDer, "BAD\nLABEL"); },
                             OFSN_ERR_INVALID_ARG, "x509.derToPem.label_injection", failures);
  expectOfslError<X509Error>([&]() { (void)X509::derToPem(ctx, rootDer, "CERT---FAKE"); },
                             OFSN_ERR_INVALID_ARG, "x509.derToPem.dash_label", failures);
  expectOfslError<X509Error>([&]() { (void)X509::derToPem(ctx, rootDer, "-CERT"); },
                             OFSN_ERR_INVALID_ARG, "x509.derToPem.leading_dash_label", failures);
  expectOfslError<X509Error>([&]() { (void)X509::derToPem(ctx, rootDer, "CERT-"); },
                             OFSN_ERR_INVALID_ARG, "x509.derToPem.trailing_dash_label", failures);

  // 5. parse 解析 Root CA 详情
  const auto rootInfo = X509::parse(ctx, rootDer);
  if (!rootInfo.isCa || rootInfo.pathLen != 1 || rootInfo.subjectDn.find("OpenFSN Root CA") == std::string::npos
      || rootInfo.fingerprintSha256Hex.size() != 64 || rootInfo.spkiSha256Hex.size() != 64
      || rootInfo.publicKeyDer != rootKp.publicKey) {
    std::printf("FAIL[x509.parse.root]: 解析结果字段不符合预期\n");
    failures += 1;
  }

  // 6. checkPrivateKey 与 computeSpkiPin
  if (!X509::checkPrivateKey(ctx, rootBytes, rootKp.privateKey)) {
    std::printf("FAIL[x509.checkPrivateKey.match]: 匹配私钥返回 false\n");
    failures += 1;
  }
  if (X509::checkPrivateKey(ctx, rootBytes, leafKp.privateKey)) {
    std::printf("FAIL[x509.checkPrivateKey.mismatch]: 错误私钥返回 true\n");
    failures += 1;
  }
  const auto rootPin = X509::computeSpkiPin(ctx, rootBytes);
  if (rootPin.sha256Hex != rootInfo.spkiSha256Hex || rootPin.sha256Base64 != rootInfo.spkiSha256Base64
      || rootPin.sha256Bytes.size() != 32) {
    std::printf("FAIL[x509.computeSpkiPin]: SPKI Pin 与 parse 不一致\n");
    failures += 1;
  }

  // 7. 签发 Intermediate CA 并用 CSR 签发 Leaf 证书
  X509SignOptions interOpts{};
  interOpts.commonName = "OpenFSN Intermediate CA";
  interOpts.organization = "OpenFSN";
  interOpts.validDays = 1825;
  interOpts.isCa = true;
  interOpts.pathLen = 0;
  const auto interPem = X509::signCertificate(ctx, interKp.publicKey, rootBytes, rootKp.privateKey, interOpts);
  const auto interBytes = toUtf8Bytes(interPem);

  X509CsrOptions csrOpts{};
  csrOpts.commonName = "api.openfsn.test";
  csrOpts.organization = "OpenFSN";
  csrOpts.country = "CN";
  csrOpts.dnsNames = {"api.openfsn.test", "edge.openfsn.test"};
  csrOpts.ipAddresses = {"127.0.0.1"};
  const auto leafCsrPem = X509::createCsr(ctx, leafKp.privateKey, csrOpts);
  if (leafCsrPem.find("BEGIN CERTIFICATE REQUEST") == std::string::npos) {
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
  const auto leafPem = X509::signCertificate(ctx, toUtf8Bytes(leafCsrPem), interBytes, interKp.privateKey, leafOpts);
  const auto leafBytes = toUtf8Bytes(leafPem);
  const auto leafInfo = X509::parse(ctx, leafBytes);
  const auto leafPin = X509::computeSpkiPin(ctx, leafBytes);
  if (leafInfo.isCa || leafInfo.dnsNames.size() != 2 || leafInfo.ipAddresses.size() != 1) {
    std::printf("FAIL[x509.parse.leaf]: Leaf SAN/CA 属性错误\n");
    failures += 1;
  }

  // 非 CA 证书尝试签发子证书必须被拒绝
  expectOfslError<X509Error>(
      [&]() { (void)X509::signCertificate(ctx, rootKp.publicKey, leafBytes, leafKp.privateKey, leafOpts); },
      OFSN_CRYPTO_X509_ERR_INVALID_CERTIFICATE, "x509.sign.non_ca_issuer", failures);

  // 空字节 issuerCertInput / 非法 pathLen / pathLen=0 中间 CA 签发子 CA / DN NUL 字节拒绝
  expectOfslError<X509Error>(
      [&]() { (void)X509::signCertificate(ctx, leafKp.publicKey, std::vector<std::uint8_t>{}, interKp.privateKey, leafOpts); },
      OFSN_CRYPTO_X509_ERR_INVALID_CERTIFICATE, "x509.sign.empty_issuer_bytes", failures);
  {
    X509SignOptions badPathLeaf = leafOpts;
    badPathLeaf.pathLen = 0;
    expectOfslError<X509Error>(
        [&]() { (void)X509::signCertificate(ctx, leafKp.publicKey, interBytes, interKp.privateKey, badPathLeaf); },
        OFSN_ERR_INVALID_ARG, "x509.sign.leaf_with_pathlen", failures);
    X509SignOptions badPathNeg = interOpts;
    badPathNeg.pathLen = -2;
    expectOfslError<X509Error>(
        [&]() { (void)X509::signCertificate(ctx, interKp.publicKey, rootBytes, rootKp.privateKey, badPathNeg); },
        OFSN_ERR_INVALID_ARG, "x509.sign.pathlen_lt_minus1", failures);
    X509SignOptions subCaOpts = interOpts;
    subCaOpts.commonName = "Illegal Sub CA";
    subCaOpts.pathLen = 0;
    expectOfslError<X509Error>(
        [&]() { (void)X509::signCertificate(ctx, leafKp.publicKey, interBytes, interKp.privateKey, subCaOpts); },
        OFSN_CRYPTO_X509_ERR_INVALID_CERTIFICATE, "x509.sign.pathlen0_subca", failures);
    X509SignOptions nulOrgOpts = leafOpts;
    nulOrgOpts.organization = std::string("bad\0org", 7);
    bool sdkRejectedNul = false;
    try {
      (void)X509::signCertificate(ctx, leafKp.publicKey, interBytes, interKp.privateKey, nulOrgOpts);
    } catch (const std::invalid_argument&) {
      sdkRejectedNul = true;
    }
    if (!sdkRejectedNul) {
      std::printf("FAIL[x509.sign.dn_nul.sdk]: 未拒绝控制字符\n");
      failures += 1;
    }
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
    nulCsr.country = std::string("C\0N", 3);
    bool sdkRejectedNul = false;
    try {
      (void)X509::createCsr(ctx, leafKp.privateKey, nulCsr);
    } catch (const std::invalid_argument&) {
      sdkRejectedNul = true;
    }
    if (!sdkRejectedNul) {
      std::printf("FAIL[x509.csr.dn_nul.sdk]: 未拒绝控制字符\n");
      failures += 1;
    }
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
  const std::int64_t midTime = (leafInfo.notBeforeEpochSec + leafInfo.notAfterEpochSec) / 2;
  X509VerifyOptions okVerify{};
  okVerify.hostname = "api.openfsn.test";
  okVerify.verificationTimeEpochSec = midTime;
  okVerify.expectedSpkiPinsBase64 = {leafPin.sha256Base64};
  const auto resOk = X509::verifyChain(ctx, leafBytes, {interBytes}, {rootBytes}, okVerify);
  if (!resOk.valid || !resOk.matchedSpkiPin || resOk.chainLength != 3
      || resOk.leafFingerprintSha256Hex != leafInfo.fingerprintSha256Hex) {
    std::printf("FAIL[x509.verifyChain.ok]: valid=%d status=%s chainLen=%u matchedPin=%d\n",
                resOk.valid ? 1 : 0, resOk.statusCode.c_str(), resOk.chainLength, resOk.matchedSpkiPin ? 1 : 0);
    failures += 1;
  }

  X509VerifyOptions badHost = okVerify;
  badHost.hostname = "evil.openfsn.test";
  const auto resBadHost = X509::verifyChain(ctx, leafBytes, {interBytes}, {rootBytes}, badHost);
  if (resBadHost.valid) {
    std::printf("FAIL[x509.verifyChain.bad_host]: 错主机名居然通过\n");
    failures += 1;
  }

  X509VerifyOptions badPin = okVerify;
  badPin.expectedSpkiPinsBase64 = {"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA="};
  const auto resBadPin = X509::verifyChain(ctx, leafBytes, {interBytes}, {rootBytes}, badPin);
  if (resBadPin.valid || resBadPin.matchedSpkiPin) {
    std::printf("FAIL[x509.verifyChain.bad_pin]: 错 SPKI Pin 居然通过\n");
    failures += 1;
  }

  const auto resRogue = X509::verifyChain(ctx, leafBytes, {interBytes}, {rogueBytes}, okVerify);
  if (resRogue.valid) {
    std::printf("FAIL[x509.verifyChain.rogue_ca]: 未知根证书居然通过\n");
    failures += 1;
  }

  X509VerifyOptions expired = okVerify;
  expired.verificationTimeEpochSec = leafInfo.notAfterEpochSec + 3600;
  const auto resExpired = X509::verifyChain(ctx, leafBytes, {interBytes}, {rootBytes}, expired);
  if (resExpired.valid) {
    std::printf("FAIL[x509.verifyChain.expired]: 过期时间居然通过\n");
    failures += 1;
  }

  expectOfslError<X509Error>([&]() { (void)X509::verifyChain(ctx, leafBytes, {interBytes}, {}, std::nullopt); },
                             OFSN_ERR_INVALID_ARG, "x509.verifyChain.empty_anchors", failures);
  std::vector<std::vector<std::uint8_t>> tooManyIntermediates(17, interBytes);
  expectOfslError<X509Error>([&]() { (void)X509::verifyChain(ctx, leafBytes, tooManyIntermediates, {rootBytes}, std::nullopt); },
                             OFSN_ERR_INVALID_ARG, "x509.verifyChain.too_many_intermediates", failures);
  std::vector<std::uint8_t> oversizedCert(1048577U, 0x30U);
  expectOfslError<X509Error>([&]() { (void)X509::parse(ctx, oversizedCert); },
                             OFSN_ERR_RESOURCE_EXHAUSTED, "x509.parse.oversized", failures);

  {
    X509VerifyOptions negTime = okVerify;
    negTime.verificationTimeEpochSec = -1LL;
    expectOfslError<X509Error>([&]() { (void)X509::verifyChain(ctx, leafBytes, {interBytes}, {rootBytes}, negTime); },
                               OFSN_ERR_INVALID_ARG, "x509.verifyChain.negative_epoch", failures);

    X509VerifyOptions hugeTime = okVerify;
    hugeTime.verificationTimeEpochSec = 10000000000LL;
    expectOfslError<X509Error>([&]() { (void)X509::verifyChain(ctx, leafBytes, {interBytes}, {rootBytes}, hugeTime); },
                               OFSN_ERR_INVALID_ARG, "x509.verifyChain.overflow_epoch", failures);

    X509VerifyOptions emptyHost = okVerify;
    emptyHost.hostname = "";
    expectOfslError<X509Error>([&]() { (void)X509::verifyChain(ctx, leafBytes, {interBytes}, {rootBytes}, emptyHost); },
                               OFSN_ERR_INVALID_ARG, "x509.verifyChain.empty_hostname", failures);

    X509VerifyOptions nulHost = okVerify;
    nulHost.hostname = std::string("api\0evil", 8);
    bool sdkRejectedNul = false;
    try {
      (void)X509::verifyChain(ctx, leafBytes, {interBytes}, {rootBytes}, nulHost);
    } catch (const std::invalid_argument&) {
      sdkRejectedNul = true;
    }
    if (!sdkRejectedNul) {
      std::printf("FAIL[x509.verifyChain.nul_hostname.sdk]: 未拒绝控制字符\n");
      failures += 1;
    }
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
    unspecifiedUsage.usage = "UNSPECIFIED";
    expectOfslError<X509Error>([&]() { (void)X509::verifyChain(ctx, leafBytes, {interBytes}, {rootBytes}, unspecifiedUsage); },
                               OFSN_ERR_INVALID_ARG, "x509.verifyChain.usage_unspecified", failures);

    X509VerifyOptions missingHostTlsServer = okVerify;
    missingHostTlsServer.hostname.reset();
    missingHostTlsServer.usage = "tlsServer";
    expectOfslError<X509Error>([&]() { (void)X509::verifyChain(ctx, leafBytes, {interBytes}, {rootBytes}, missingHostTlsServer); },
                               OFSN_ERR_INVALID_ARG, "x509.verifyChain.tls_server_missing_host", failures);

    X509VerifyOptions reqRev = okVerify;
    reqRev.requireRevocationInfo = true;
    const auto resNoRev = X509::verifyChain(ctx, leafBytes, {interBytes}, {rootBytes}, reqRev);
    if (resNoRev.valid) {
      std::printf("FAIL[x509.verifyChain.require_revocation_missing]: 无吊销材料居然通过\n");
      failures += 1;
    }
  }

  // 9. 非 PKCS#8 裸密钥输入被干净拒绝 + DER 颁发者与显式 serialHex 签发验证
  const auto mldsaKp = MLDSA::generateKeyPair(pqcCtx, "ML-DSA-44");
  X509SignOptions rawRejectOpts{};
  rawRejectOpts.commonName = "Invalid Raw Key Cert";
  rawRejectOpts.validDays = 365;
  rawRejectOpts.isCa = false;
  rawRejectOpts.pathLen = -1;
  expectOfslError<X509Error>(
      [&]() { (void)X509::signCertificate(ctx, mldsaKp.publicKey, std::nullopt, mldsaKp.privateKey, rawRejectOpts); },
      OFSN_CRYPTO_X509_ERR_INVALID_KEY, "x509.sign.raw_pqc_rejected", failures);

  X509SignOptions explicitSerialOpts = leafOpts;
  explicitSerialOpts.serialHex = "0102030405060708";
  const auto derIssuedPem = X509::signCertificate(ctx, leafKp.publicKey, X509::pemToDer(ctx, interPem), interKp.privateKey, explicitSerialOpts);
  const auto derIssuedInfo = X509::parse(ctx, toUtf8Bytes(derIssuedPem));
  if (derIssuedInfo.serialHex != "0102030405060708") {
    std::printf("FAIL[x509.sign.serialHex]: serial=%s\n", derIssuedInfo.serialHex.c_str());
    failures += 1;
  }

  {
    X509SignOptions oddSerial = leafOpts;
    oddSerial.serialHex = "123";
    expectOfslError<X509Error>(
        [&]() { (void)X509::signCertificate(ctx, leafKp.publicKey, interBytes, interKp.privateKey, oddSerial); },
        OFSN_ERR_INVALID_ARG, "x509.sign.odd_serial", failures);
    X509SignOptions msb20Serial = leafOpts;
    msb20Serial.serialHex = "80" + std::string(38, '0');
    expectOfslError<X509Error>(
        [&]() { (void)X509::signCertificate(ctx, leafKp.publicKey, interBytes, interKp.privateKey, msb20Serial); },
        OFSN_ERR_INVALID_ARG, "x509.sign.msb20_serial", failures);
  }

  std::printf("OK: X.509 全部 8 个接口及安全负例验证通过\n");
}

}  // namespace crypto_x509_test
