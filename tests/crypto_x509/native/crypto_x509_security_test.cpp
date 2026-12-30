// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave1c-security-baseline-and-fixes
// FIX-07 安全回归测试：校验 X.509 usage 强制校验、拒绝 UNSPECIFIED、tlsServer 强制主机名与纯内存 CRL 吊销验证。

#include "crypto_x509_core.h"
#include "crypto_x509_internal.hpp"
#include "../ofstd/ofstd_canonical_json.h"

#include <botan/asn1_obj.h>
#include <botan/base64.h>
#include <botan/bigint.h>
#include <botan/ed25519.h>
#include <botan/pkcs8.h>
#include <botan/pubkey.h>
#include <botan/x509_ca.h>
#include <botan/x509_crl.h>
#include <botan/x509_ext.h>
#include <botan/x509_key.h>
#include <botan/x509cert.h>
#include <botan/x509self.h>

#include <chrono>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <optional>
#include <string>
#include <vector>

namespace ofsl::crypto_x509 {

// 测试桩：提供与新契约 8 字段一致的 Canonical JSON 编解码（与 crypto_x509_core.cpp 直连测）。
ofsn_status_t generatedCanonicalEncodeX509CertInfo(
    const X509CertInfo&, std::uint8_t*, std::uint64_t, std::uint64_t*,
    const ofsl::ofstd::JsonBudget&) noexcept { return OFSN_OK; }
ofsn_status_t generatedCanonicalEncodeX509SpkiPin(
    const X509SpkiPin&, std::uint8_t*, std::uint64_t, std::uint64_t*,
    const ofsl::ofstd::JsonBudget&) noexcept { return OFSN_OK; }
ofsn_status_t generatedCanonicalDecodeX509CsrOptions(
    const std::uint8_t*, std::uint64_t, X509CsrOptions*,
    const ofsl::ofstd::JsonBudget&) noexcept { return OFSN_OK; }
ofsn_status_t generatedCanonicalDecodeX509SignOptions(
    const std::uint8_t*, std::uint64_t, X509SignOptions*,
    const ofsl::ofstd::JsonBudget&) noexcept { return OFSN_OK; }
ofsn_status_t generatedCanonicalDecodeX509SignCertificateIssuerCertInput(
    const std::uint8_t*, std::uint64_t, std::optional<std::vector<std::uint8_t>>*,
    const ofsl::ofstd::JsonBudget&) noexcept { return OFSN_OK; }

ofsn_status_t generatedCanonicalEncodeX509VerifyResult(
    const X509VerifyResult& input, std::uint8_t* output, std::uint64_t capacity,
    std::uint64_t* requiredLength, const ofsl::ofstd::JsonBudget& budget) noexcept {
  ofsl::ofstd::CanonicalJsonValue obj = ofsl::ofstd::CanonicalJsonValue::emptyObject();
  obj.setMember("chainLength", ofsl::ofstd::CanonicalJsonValue::unsignedInteger(input.chainLength));
  obj.setMember("leafFingerprintSha256Hex", ofsl::ofstd::CanonicalJsonValue::text(
      input.leafFingerprintSha256Hex.data(), input.leafFingerprintSha256Hex.size()));
  obj.setMember("matchedSpkiPin", ofsl::ofstd::CanonicalJsonValue::boolean(input.matchedSpkiPin));
  obj.setMember("statusCode", ofsl::ofstd::CanonicalJsonValue::text(
      input.statusCode.data(), input.statusCode.size()));
  obj.setMember("valid", ofsl::ofstd::CanonicalJsonValue::boolean(input.valid));
  const auto encoded = ofsl::ofstd::encodeCanonicalJsonValue(
      obj, ofsl::ofstd::kCanonicalJsonValueDescriptor, budget);
  *requiredLength = static_cast<std::uint64_t>(encoded.size());
  if (output == nullptr && capacity == 0U) return OFSN_OK;
  if (capacity < encoded.size()) return OFSN_ERR_BUFFER_TOO_SMALL;
  std::memcpy(output, encoded.data(), encoded.size());
  return OFSN_OK;
}

ofsn_status_t generatedCanonicalDecodeOptionalX509VerifyOptions(
    const std::uint8_t* input, std::uint64_t inputLength,
    std::optional<X509VerifyOptions>* output,
    const ofsl::ofstd::JsonBudget& budget) noexcept {
  if (inputLength == 0U) { output->reset(); return OFSN_OK; }
  ofsl::ofstd::ByteStorage carrier(input, input + inputLength);
  if (carrier.size() == 4U && std::memcmp(carrier.data(), "null", 4U) == 0) {
    output->reset();
    return OFSN_OK;
  }
  const auto v = ofsl::ofstd::decodeCanonicalJsonValue(
      carrier, ofsl::ofstd::kCanonicalJsonValueDescriptor, budget);
  if (v.kind == ofsl::ofstd::CanonicalJsonValue::Kind::null_value) { output->reset(); return OFSN_OK; }
  X509VerifyOptions opts{};
  if (const auto* m = v.findMember("hostname"); m && m->kind == ofsl::ofstd::CanonicalJsonValue::Kind::string)
    opts.hostname = std::string(m->stringValue.data(), m->stringValue.size());
  if (const auto* m = v.findMember("usage"); m && m->kind == ofsl::ofstd::CanonicalJsonValue::Kind::string)
    opts.usage = std::string(m->stringValue.data(), m->stringValue.size());
  if (const auto* m = v.findMember("requireRevocationInfo"); m && m->kind == ofsl::ofstd::CanonicalJsonValue::Kind::boolean)
    opts.requireRevocationInfo = m->booleanValue;
  if (const auto* m = v.findMember("crlPems"); m && m->kind == ofsl::ofstd::CanonicalJsonValue::Kind::array) {
    for (const auto& item : m->elements) opts.crlPems.emplace_back(item.stringValue.data(), item.stringValue.size());
  }
  if (const auto* m = v.findMember("verificationTimeEpochSec");
      m && m->kind == ofsl::ofstd::CanonicalJsonValue::Kind::signed_integer) {
    opts.verificationTimeEpochSec = m->signedValue;
  }
  *output = std::move(opts);
  return OFSN_OK;
}

ofsn_status_t generatedCanonicalDecodeX509VerifyChainIntermediates(
    const std::uint8_t*, std::uint64_t, std::vector<std::vector<std::uint8_t>>* output,
    const ofsl::ofstd::JsonBudget&) noexcept {
  output->clear();
  return OFSN_OK;
}

ofsn_status_t generatedCanonicalDecodeX509VerifyChainTrustAnchors(
    const std::uint8_t* input, std::uint64_t inputLength,
    std::vector<std::vector<std::uint8_t>>* output,
    const ofsl::ofstd::JsonBudget& budget) noexcept {
  ofsl::ofstd::ByteStorage carrier(input, input + inputLength);
  const auto v = ofsl::ofstd::decodeCanonicalJsonValue(
      carrier, ofsl::ofstd::kCanonicalJsonValueDescriptor, budget);
  output->clear();
  for (const auto& elem : v.elements) {
    const auto decoded = Botan::base64_decode(
        std::string_view(elem.stringValue.data(), elem.stringValue.size()));
    output->emplace_back(decoded.begin(), decoded.end());
  }
  return OFSN_OK;
}

}  // namespace ofsl::crypto_x509

namespace {

int gFailures = 0;

void expect(bool cond, const char* msg) {
  if (!cond) {
    std::printf("FAIL[x509_security]: %s\n", msg);
    ++gFailures;
  }
}

ofsn_status_t verifyWithJson(
    const std::vector<std::uint8_t>& leaf,
    const std::vector<std::uint8_t>& root,
    const std::string& optsJson,
    std::string* outJson) {
  ofsl::ofstd::CanonicalJsonValue anchorsArr = ofsl::ofstd::CanonicalJsonValue::emptyArray();
  const std::string rootB64 = Botan::base64_encode(root);
  anchorsArr.pushElement(ofsl::ofstd::CanonicalJsonValue::text(rootB64.data(), rootB64.size()));
  const auto anchorsEnc = ofsl::ofstd::encodeCanonicalJsonValue(
      anchorsArr, ofsl::ofstd::kCanonicalJsonValueDescriptor);
  const char interJson[] = "[]";

  std::uint64_t reqLen = 0;
  auto st = ofsl::crypto_x509::x509VerifyChain(
      nullptr,
      leaf.data(), leaf.size(),
      reinterpret_cast<const std::uint8_t*>(interJson), sizeof(interJson) - 1,
      anchorsEnc.data(), anchorsEnc.size(),
      reinterpret_cast<const std::uint8_t*>(optsJson.data()), optsJson.size(),
      nullptr, 0, &reqLen);
  if (st != OFSN_OK) return st;
  std::vector<std::uint8_t> buf(static_cast<std::size_t>(reqLen));
  st = ofsl::crypto_x509::x509VerifyChain(
      nullptr,
      leaf.data(), leaf.size(),
      reinterpret_cast<const std::uint8_t*>(interJson), sizeof(interJson) - 1,
      anchorsEnc.data(), anchorsEnc.size(),
      reinterpret_cast<const std::uint8_t*>(optsJson.data()), optsJson.size(),
      buf.data(), buf.size(), &reqLen);
  if (st == OFSN_OK && outJson) outJson->assign(reinterpret_cast<const char*>(buf.data()), reqLen);
  return st;
}

}  // namespace

int main() {
  std::setvbuf(stdout, nullptr, _IONBF, 0);
  try {
  auto& rng = ofsl::crypto_x509::detail::threadRng();
  Botan::Ed25519_PrivateKey caKey(rng);
  Botan::Ed25519_PrivateKey leafKey(rng);

  const auto now = std::chrono::system_clock::now();
  const auto notBefore = Botan::X509_Time(now - std::chrono::hours(1));
  const auto notAfter = Botan::X509_Time(now + std::chrono::hours(48));

  Botan::Extensions caExt;
  caExt.add_new(std::make_unique<Botan::Cert_Extension::Basic_Constraints>(true, 1), true);
  caExt.add_new(std::make_unique<Botan::Cert_Extension::Key_Usage>(
      Botan::Key_Constraints(Botan::Key_Constraints::KeyCertSign | Botan::Key_Constraints::CrlSign)), true);
  auto caSkid = std::make_unique<Botan::Cert_Extension::Subject_Key_ID>(caKey.subject_public_key(), "SHA-256");
  const auto caSkidBytes = caSkid->get_key_id();
  caExt.add_new(std::move(caSkid));
  caExt.add_new(std::make_unique<Botan::Cert_Extension::Authority_Key_ID>(caSkidBytes));
  Botan::X509_DN caDn;
  caDn.add_attribute("X520.CommonName", "OFSL Test Root CA");
  auto signer = Botan::X509_Object::choose_sig_format(caKey, rng, "", "");
  const Botan::X509_Certificate caCert = Botan::X509_CA::make_cert(
      *signer, rng, Botan::BigInt(1), signer->algorithm_identifier(),
      caKey.subject_public_key(), notBefore, notAfter,
      caDn, caDn, caExt);
  Botan::X509_CA ca(caCert, caKey, "", rng);

  Botan::Extensions leafExt;
  leafExt.add_new(std::make_unique<Botan::Cert_Extension::Basic_Constraints>(false, 0), true);
  leafExt.add_new(std::make_unique<Botan::Cert_Extension::Key_Usage>(Botan::Key_Constraints::DigitalSignature), true);
  leafExt.add_new(std::make_unique<Botan::Cert_Extension::Extended_Key_Usage>(
      std::vector<Botan::OID>{Botan::OID::from_string("PKIX.ServerAuth")}), false);
  Botan::AlternativeName san;
  san.add_dns("api.ofsl.test");
  leafExt.add_new(std::make_unique<Botan::Cert_Extension::Subject_Alternative_Name>(san));
  auto leafSkid = std::make_unique<Botan::Cert_Extension::Subject_Key_ID>(leafKey.subject_public_key(), "SHA-256");
  leafExt.add_new(std::move(leafSkid));
  leafExt.add_new(std::make_unique<Botan::Cert_Extension::Authority_Key_ID>(caSkidBytes));
  Botan::X509_DN leafDn;
  leafDn.add_attribute("X520.CommonName", "api.ofsl.test");
  auto leafSigner = Botan::X509_Object::choose_sig_format(caKey, rng, "", "");
  const Botan::X509_Certificate leafCert = Botan::X509_CA::make_cert(
      *leafSigner, rng, Botan::BigInt(1001), leafSigner->algorithm_identifier(),
      leafKey.subject_public_key(), notBefore, notAfter,
      caCert.subject_dn(), leafDn, leafExt);

  const auto caDer = caCert.BER_encode();
  const auto leafDer = leafCert.BER_encode();

  // 1. 默认选项（无 hostname）因默认 usage=tlsServer 必须返回 OFSN_ERR_INVALID_ARG
  std::string res;
  expect(verifyWithJson(leafDer, caDer, "null", &res) == OFSN_ERR_INVALID_ARG,
         "默认 tlsServer 缺失 hostname 必须返回 -2");
  expect(verifyWithJson(leafDer, caDer, "{\"hostname\":\"api.ofsl.test\",\"usage\":\"UNSPECIFIED\"}", &res)
             == OFSN_ERR_INVALID_ARG,
         "显式 UNSPECIFIED 用途必须被拒绝返回 -2");

  // 2. 合法 tlsServer + 主机名校验通过
  expect(verifyWithJson(leafDer, caDer, "{\"hostname\":\"api.ofsl.test\",\"usage\":\"tlsServer\"}", &res) == OFSN_OK
             && res.find("\"valid\":true") != std::string::npos,
         "tlsServer + 匹配 hostname 与 EKU 应校验通过");

  // 3. 用途 EKU 不匹配（如证书仅声明 ServerAuth 却按 codeSigning 校验）必须失败
  expect(verifyWithJson(leafDer, caDer, "{\"usage\":\"codeSigning\"}", &res) == OFSN_OK
             && res.find("\"valid\":false") != std::string::npos,
         "ServerAuth 证书按 codeSigning 用途校验必须失败");

  // 4. requireRevocationInfo=true 但未传 CRL/OCSP 必须校验失败
  expect(verifyWithJson(leafDer, caDer,
                        "{\"hostname\":\"api.ofsl.test\",\"requireRevocationInfo\":true,\"usage\":\"tlsServer\"}", &res) == OFSN_OK
             && res.find("\"valid\":false") != std::string::npos,
         "requireRevocationInfo=true 无吊销材料必须校验失败");

  // 5. 纯内存 CRL（先未吊销 -> 通过；后加入叶子序列号 -> 吊销拦截）
  const Botan::X509_CRL emptyCrl = ca.new_crl(rng, 86400);
  const Botan::X509_CRL revokedCrl = ca.update_crl(emptyCrl, {Botan::CRL_Entry(leafCert, Botan::CRL_Code::KeyCompromise)}, rng);

  ofsl::ofstd::CanonicalJsonValue optsGoodCrl = ofsl::ofstd::CanonicalJsonValue::emptyObject();
  ofsl::ofstd::CanonicalJsonValue goodCrlArr = ofsl::ofstd::CanonicalJsonValue::emptyArray();
  const std::string emptyCrlPem = emptyCrl.PEM_encode();
  goodCrlArr.pushElement(ofsl::ofstd::CanonicalJsonValue::text(emptyCrlPem.data(), emptyCrlPem.size()));
  optsGoodCrl.setMember("crlPems", std::move(goodCrlArr));
  optsGoodCrl.setMember("hostname", ofsl::ofstd::CanonicalJsonValue::text("api.ofsl.test"));
  optsGoodCrl.setMember("requireRevocationInfo", ofsl::ofstd::CanonicalJsonValue::boolean(true));
  optsGoodCrl.setMember("usage", ofsl::ofstd::CanonicalJsonValue::text("tlsServer"));
  const auto goodCrlBytes = ofsl::ofstd::encodeCanonicalJsonValue(optsGoodCrl, ofsl::ofstd::kCanonicalJsonValueDescriptor);
  expect(verifyWithJson(leafDer, caDer, std::string(goodCrlBytes.begin(), goodCrlBytes.end()), &res) == OFSN_OK
             && res.find("\"valid\":true") != std::string::npos,
         "提供有效未吊销 CRL 且 requireRevocationInfo=true 应通过");

  ofsl::ofstd::CanonicalJsonValue optsRevoked = ofsl::ofstd::CanonicalJsonValue::emptyObject();
  ofsl::ofstd::CanonicalJsonValue badCrlArr = ofsl::ofstd::CanonicalJsonValue::emptyArray();
  const std::string revokedCrlPem = revokedCrl.PEM_encode();
  badCrlArr.pushElement(ofsl::ofstd::CanonicalJsonValue::text(revokedCrlPem.data(), revokedCrlPem.size()));
  optsRevoked.setMember("crlPems", std::move(badCrlArr));
  optsRevoked.setMember("hostname", ofsl::ofstd::CanonicalJsonValue::text("api.ofsl.test"));
  optsRevoked.setMember("requireRevocationInfo", ofsl::ofstd::CanonicalJsonValue::boolean(true));
  optsRevoked.setMember("usage", ofsl::ofstd::CanonicalJsonValue::text("tlsServer"));
  const auto revokedBytes = ofsl::ofstd::encodeCanonicalJsonValue(optsRevoked, ofsl::ofstd::kCanonicalJsonValueDescriptor);
  expect(verifyWithJson(leafDer, caDer, std::string(revokedBytes.begin(), revokedBytes.end()), &res) == OFSN_OK
             && res.find("\"valid\":false") != std::string::npos,
         "叶子证书已被 CRL 吊销必须校验失败");

  std::printf(gFailures == 0 ? "X509 SECURITY TESTS PASSED\n" : "X509 SECURITY TESTS FAILED (%d)\n", gFailures);
  return gFailures == 0 ? 0 : 1;
  } catch (const std::exception& e) {
    std::printf("EXCEPTION[x509_security]: %s\n", e.what());
    return 2;
  } catch (...) {
    std::printf("EXCEPTION[x509_security]: unknown\n");
    return 3;
  }
}
