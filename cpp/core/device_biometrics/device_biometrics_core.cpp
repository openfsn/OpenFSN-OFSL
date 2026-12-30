// @aiep ofsl-plan-0016-v224-app-platform-capabilities#feature/v224-wave1c-biometrics-keystore
// device_biometrics Core 完整实现：强制 P14 权限复验、challengeHex 强熵校验、
// 域分离 SHA-256 绑定载荷重算与原子硬件签名断言自检（绝不返回裸 boolean，绝不伪造 BIOMETRIC_STRONG）。
#include "device_biometrics_core.h"
#include "device_biometrics_codec.hpp"
#include "../hardware_keystore/biometric_session_bridge.hpp"

#include "../../pal/device_biometrics/device_biometrics_pal.hpp"
#include "../../runtime/ofsn_context_internal.hpp"
#include "../../runtime/ofsn_exception_status.h"
#include "../../runtime/ofsn_internal_sha256.hpp"
#include "../../runtime/ofsn_l0_security.hpp"

#include <botan/base64.h>
#include <botan/data_src.h>
#include <botan/pubkey.h>
#include <botan/x509_key.h>

#include <atomic>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <memory>

namespace ofsl::device_biometrics {
namespace {

std::atomic<std::uint64_t> gAssertionSignCounter{0U};

// BiometricSignAssertion JSON 确定性输出上界（覆盖最大 128B 签名 hex、256B SPKI base64 与全部元数据）。
constexpr std::uint64_t kMaxSignAssertionJsonBytes = 1024U;

// 纵深防御 P14 权限核验：同时支持 managed_r1 与 legacy_literal，无 secret.biometrics.authenticate 立即拒绝。
ofsn_status_t checkBiometricPermission(
    const ofsn_context_t* const context,
    bool* const outIsManagedRoute) noexcept {
  if (outIsManagedRoute != nullptr) *outIsManagedRoute = false;
  if (context == nullptr) return OFSN_ERR_PERMISSION_DENIED;
  bool isManaged = false;
  if (ofsn_context_check_authorization_route_v1(context, OFSN_AUTHORIZATION_ROUTE_MANAGED_R1) == OFSN_OK) {
    isManaged = true;
  } else {
    const ofsn_status_t routeSt = ofsn_context_check_authorization_route_v1(
        context, OFSN_AUTHORIZATION_ROUTE_LEGACY_LITERAL);
    if (routeSt != OFSN_OK) return routeSt;
  }
  std::int32_t allowed = 0;
  const ofsn_status_t st = ofsn_context_has_permission(
      context, "secret.biometrics.authenticate", 30U, &allowed);
  if (st != OFSN_OK) return st;
  if (allowed == 0) return OFSN_ERR_PERMISSION_DENIED;
  if (outIsManagedRoute != nullptr) *outIsManagedRoute = isManaged;
  return OFSN_OK;
}

// 强制已认证主体绑定校验（fail-closed）：杜绝跨主体自报 principalId。
ofsn_status_t checkBiometricPrincipalBinding(
    const ofsn_context_t* const context,
    const bool isManagedRoute,
    const char* const principalId,
    const std::size_t principalLen) noexcept {
  if (context == nullptr || principalId == nullptr || principalLen == 0U) {
    return OFSN_ERR_PERMISSION_DENIED;
  }
  if (isManagedRoute) {
    ofsl::runtime::VerifiedPrincipalIdentityView verified{};
    if (ofsl::runtime::borrowVerifiedPrincipalIdentity(context, &verified) != OFSN_OK) {
      return OFSN_ERR_PERMISSION_DENIED;
    }
    if (verified.subjectId == nullptr || verified.subjectIdLen != principalLen) {
      return OFSN_ERR_PERMISSION_DENIED;
    }
    return ofsl::runtime::l0::ct_equal(verified.subjectId, principalId, principalLen)
        ? OFSN_OK : OFSN_ERR_PERMISSION_DENIED;
  }

  char scopeBuf[320]{};
  static constexpr char kPrefix[] = "secret.principal.";
  constexpr std::size_t kPrefixLen = sizeof(kPrefix) - 1U;
  if (kPrefixLen + principalLen >= sizeof(scopeBuf)) return OFSN_ERR_PERMISSION_DENIED;
  std::memcpy(scopeBuf, kPrefix, kPrefixLen);
  std::memcpy(scopeBuf + kPrefixLen, principalId, principalLen);
  std::int32_t matched = 0;
  const ofsn_status_t st = ofsn_context_has_permission(
      context, scopeBuf, static_cast<std::uint64_t>(kPrefixLen + principalLen), &matched);
  ofsl::runtime::l0::secure_zero(scopeBuf, sizeof(scopeBuf));
  if (st != OFSN_OK) return st;
  return matched != 0 ? OFSN_OK : OFSN_ERR_PERMISSION_DENIED;
}

// 将 32 字节摘要编码为无填充 Base64Url（用于 WebAuthn clientDataJSON 挑战绑定核验）。
void encodeDigestBase64UrlNoPad(const std::uint8_t digest[32], char out[44]) noexcept {
  static constexpr char kTbl[] = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
  std::size_t di = 0U;
  std::size_t si = 0U;
  while (si + 3U <= 32U) {
    const std::uint32_t v = (static_cast<std::uint32_t>(digest[si]) << 16U)
        | (static_cast<std::uint32_t>(digest[si + 1U]) << 8U) | digest[si + 2U];
    out[di++] = kTbl[(v >> 18U) & 0x3FU];
    out[di++] = kTbl[(v >> 12U) & 0x3FU];
    out[di++] = kTbl[(v >> 6U) & 0x3FU];
    out[di++] = kTbl[v & 0x3FU];
    si += 3U;
  }
  const std::uint32_t tail = (static_cast<std::uint32_t>(digest[30]) << 16U)
      | (static_cast<std::uint32_t>(digest[31]) << 8U);
  out[di++] = kTbl[(tail >> 18U) & 0x3FU];
  out[di++] = kTbl[(tail >> 12U) & 0x3FU];
  out[di++] = kTbl[(tail >> 6U) & 0x3FU];
  out[di] = '\0';
}

// 使用 Botan 对 PAL 返回的硬件签名断言执行密码学自检，防止异常后端输出伪造或损坏签名。
bool verifyAssertionSignatureSelfCheck(
    const ofsl::pal::device_biometrics::PalBiometricAuthResult& palRes,
    const std::uint8_t bindingDigest[32]) noexcept {
  if (palRes.signatureLen == 0U || palRes.signatureLen > sizeof(palRes.signature)
      || palRes.publicKeySpkiDerLen == 0U
      || palRes.publicKeySpkiDerLen > sizeof(palRes.publicKeySpkiDer)) {
    return false;
  }

  // 构造待验消息：WebAuthn 模式独立核验 clientDataJson 挑战绑定与 UP/UV 标志位，并拼接
  // authenticatorData || SHA-256(clientDataJson)；直签模式验证 32 字节 bindingDigest。
  std::uint8_t signedBuf[sizeof(palRes.authenticatorData) + 32U]{};
  const std::uint8_t* msgPtr = bindingDigest;
  std::size_t msgLen = 32U;
  if (palRes.isWebAuthnAssertion) {
    if (palRes.authenticatorDataLen < 37U
        || palRes.authenticatorDataLen > sizeof(palRes.authenticatorData)
        || palRes.clientDataJsonLen == 0U
        || palRes.clientDataJsonLen >= sizeof(palRes.clientDataJson)
        || palRes.clientDataJson[palRes.clientDataJsonLen] != '\0'
        || (palRes.authenticatorData[32] & 0x05U) != 0x05U) {
      return false;
    }
    // 强校验 rpIdHash（authenticatorData[0..31] == SHA-256(rpId)），杜绝跨 RP 断言重放。
    std::size_t rpIdLen = 0U;
    while (rpIdLen < sizeof(palRes.webAuthnRpId) && palRes.webAuthnRpId[rpIdLen] != '\0') ++rpIdLen;
    if (rpIdLen == 0U || rpIdLen >= sizeof(palRes.webAuthnRpId)) return false;
    std::uint8_t expectedRpIdHash[32]{};
    ofsl::runtime::InternalSha256 rsha;
    rsha.update(reinterpret_cast<const std::uint8_t*>(palRes.webAuthnRpId), rpIdLen);
    rsha.final(expectedRpIdHash);
    const bool rpMatched = ofsl::runtime::l0::ct_equal(palRes.authenticatorData, expectedRpIdHash, 32U);
    ofsl::runtime::l0::secure_zero(expectedRpIdHash, sizeof(expectedRpIdHash));
    if (!rpMatched) return false;

    // 强校验 clientDataJson 类型为 webauthn.get、精确匹配 challenge，并在指定预期 origin 时核验。
    if (std::strstr(palRes.clientDataJson, "\"type\":\"webauthn.get\"") == nullptr) return false;
    char expectedChallenge[44]{};
    encodeDigestBase64UrlNoPad(bindingDigest, expectedChallenge);
    char needle[64]{};
    static constexpr char kChPrefix[] = "\"challenge\":\"";
    constexpr std::size_t kChPrefixLen = sizeof(kChPrefix) - 1U;
    std::memcpy(needle, kChPrefix, kChPrefixLen);
    std::memcpy(needle + kChPrefixLen, expectedChallenge, 43U);
    needle[kChPrefixLen + 43U] = '"';
    needle[kChPrefixLen + 44U] = '\0';
    if (std::strstr(palRes.clientDataJson, needle) == nullptr) return false;

    std::size_t originLen = 0U;
    while (originLen < sizeof(palRes.webAuthnExpectedOrigin)
        && palRes.webAuthnExpectedOrigin[originLen] != '\0') {
      ++originLen;
    }
    if (originLen >= sizeof(palRes.webAuthnExpectedOrigin)) return false;
    if (originLen > 0U) {
      static constexpr char kOrigPrefix[] = "\"origin\":\"";
      constexpr std::size_t kOrigPrefixLen = sizeof(kOrigPrefix) - 1U;
      char originNeedle[kOrigPrefixLen + sizeof(palRes.webAuthnExpectedOrigin) + 2U]{};
      std::memcpy(originNeedle, kOrigPrefix, kOrigPrefixLen);
      std::memcpy(originNeedle + kOrigPrefixLen, palRes.webAuthnExpectedOrigin, originLen);
      originNeedle[kOrigPrefixLen + originLen] = '"';
      originNeedle[kOrigPrefixLen + originLen + 1U] = '\0';
      if (std::strstr(palRes.clientDataJson, originNeedle) == nullptr) return false;
    }

    std::uint8_t clientHash[32]{};
    ofsl::runtime::InternalSha256 csha;
    csha.update(reinterpret_cast<const std::uint8_t*>(palRes.clientDataJson), palRes.clientDataJsonLen);
    csha.final(clientHash);
    std::memcpy(signedBuf, palRes.authenticatorData, palRes.authenticatorDataLen);
    std::memcpy(signedBuf + palRes.authenticatorDataLen, clientHash, 32U);
    msgPtr = signedBuf;
    msgLen = palRes.authenticatorDataLen + 32U;
  }

  bool verified = false;
  const ofsn_status_t exSt = ofsl::runtime::invokeWithExceptionStatus([&]() {
    Botan::DataSource_Memory ds(palRes.publicKeySpkiDer, palRes.publicKeySpkiDerLen);
    const std::unique_ptr<Botan::Public_Key> pubKey = Botan::X509::load_key(ds);
    if (!pubKey) return;

    if (std::strcmp(palRes.algorithm, "ECDSA_P256_SHA256") == 0) {
      if (pubKey->algo_name() != "ECDSA" || pubKey->key_length() != 256U) return;
      if (palRes.signatureLen >= 8U && palRes.signature[0] == 0x30U) {
        Botan::PK_Verifier v(*pubKey, "SHA-256", Botan::Signature_Format::DerSequence);
        verified = v.verify_message(msgPtr, msgLen, palRes.signature, palRes.signatureLen);
        if (verified) return;
      }
      if (palRes.signatureLen == 64U) {
        Botan::PK_Verifier v(*pubKey, "SHA-256", Botan::Signature_Format::Standard);
        verified = v.verify_message(msgPtr, msgLen, palRes.signature, palRes.signatureLen);
      }
      return;
    }

    if (std::strcmp(palRes.algorithm, "ED25519") == 0) {
      if (pubKey->algo_name() != "Ed25519" || palRes.signatureLen != 64U) return;
      Botan::PK_Verifier v(*pubKey, "Pure", Botan::Signature_Format::Standard);
      verified = v.verify_message(msgPtr, msgLen, palRes.signature, palRes.signatureLen);
    }
  });
  ofsl::runtime::l0::secure_zero(signedBuf, sizeof(signedBuf));
  return exSt == OFSN_OK && verified;
}

}  // namespace

ofsn_status_t getCapabilities(
    const ofsn_context_t* const context,
    std::uint8_t* const out_buf,
    const std::uint64_t out_cap,
    std::uint64_t* const out_len) noexcept {
  if (out_len == nullptr) return OFSN_ERR_NULL_PTR;
  *out_len = 0U;
  if (out_buf == nullptr && out_cap != 0U) return OFSN_ERR_NULL_PTR;

  if (const ofsn_status_t permSt = checkBiometricPermission(context, nullptr); permSt != OFSN_OK) {
    return permSt;
  }

  ofsl::pal::device_biometrics::PalBiometricCapabilities palCaps{};
  const ofsn_status_t palSt = ofsl::pal::device_biometrics::probe_capabilities(&palCaps);
  if (palSt != OFSN_OK) return palSt;

  ofsn_status_t encodeSt = OFSN_OK;
  const ofsn_status_t exSt = ofsl::runtime::invokeWithExceptionStatus([&]() {
    BiometricCapabilities caps{};
    caps.available = palCaps.available;
    caps.enrolled = palCaps.enrolled;
    caps.biometricKind = static_cast<BiometricKind>(palCaps.biometricKind);
    caps.authLevel = static_cast<BiometricAuthLevel>(palCaps.authLevel);
    caps.hardwareKeySignSupported = palCaps.hardwareKeySignSupported;
    caps.webAuthnBridge = palCaps.webAuthnBridge;
    caps.detail.assign(palCaps.detail, std::strlen(palCaps.detail));
    encodeSt = detail::encodeCapabilitiesJson(caps, out_buf, out_cap, out_len);
  });
  return exSt == OFSN_OK ? encodeSt : exSt;
}

ofsn_status_t authenticateAndSign(
    const ofsn_context_t* const context,
    const std::uint8_t* const request,
    const std::uint64_t request_len,
    std::uint8_t* const out_buf,
    const std::uint64_t out_cap,
    std::uint64_t* const out_len) noexcept {
  if (out_len == nullptr) return OFSN_ERR_NULL_PTR;
  *out_len = 0U;
  if (out_buf == nullptr && out_cap != 0U) return OFSN_ERR_NULL_PTR;
  if (request == nullptr && request_len != 0U) return OFSN_ERR_NULL_PTR;

  bool isManagedRoute = false;
  if (const ofsn_status_t permSt = checkBiometricPermission(context, &isManagedRoute); permSt != OFSN_OK) {
    return permSt;
  }

  detail::ParsedSignRequest parsed{};
  if (const ofsn_status_t parseSt = detail::parseSignRequestJson(request, request_len, &parsed);
      parseSt != OFSN_OK) {
    return parseSt;
  }

  if (!detail::isValidTextField(parsed.principalId, parsed.principalIdLen, detail::kMaxPrincipalIdBytes)) {
    return OFSN_ERR_INVALID_ARG;
  }
  if (const ofsn_status_t bindSt = checkBiometricPrincipalBinding(
          context, isManagedRoute, parsed.principalId, parsed.principalIdLen);
      bindSt != OFSN_OK) {
    return bindSt;
  }

  // SEC-29 防线：强制校验 challengeHex 偶数合法 hex、解码后 >= 16 字节且严禁全零。
  std::uint8_t challengeBytes[detail::kMaxChallengeBytes]{};
  std::size_t challengeLen = 0U;
  if (!detail::decodeChallengeHex(
          parsed.challengeHex, parsed.challengeHexLen, challengeBytes, &challengeLen)) {
    return OFSN_DEVICE_BIOMETRICS_ERR_INVALID_CHALLENGE;
  }

  if (!detail::isValidAlias(parsed.keyAlias, parsed.keyAliasLen)
      || !detail::isValidTextField(parsed.sessionContext, parsed.sessionContextLen, detail::kMaxSessionContextBytes)
      || !detail::isValidTextField(parsed.reason, parsed.reasonLen, detail::kMaxReasonBytes)) {
    ofsl::runtime::l0::secure_zero(challengeBytes, sizeof(challengeBytes));
    return OFSN_ERR_INVALID_ARG;
  }

  // 两阶段 C ABI 尺寸探测（out_buf == nullptr && out_cap == 0）：直接返回确定性缓冲上界，
  // 绝不触发 PAL 生物识别交互或递增签名计数器。
  if (out_buf == nullptr && out_cap == 0U) {
    ofsl::runtime::l0::secure_zero(challengeBytes, sizeof(challengeBytes));
    *out_len = kMaxSignAssertionJsonBytes;
    return OFSN_ERR_BUFFER_TOO_SMALL;
  }

  // 计算域分离绑定载荷 SHA-256 摘要，并立即擦除明文挑战字节。
  std::uint8_t bindingDigest[32]{};
  detail::computeBiometricBindingDigest(
      challengeBytes, challengeLen,
      parsed.principalId, parsed.principalIdLen,
      parsed.keyAlias, parsed.keyAliasLen,
      parsed.sessionContext, parsed.sessionContextLen,
      bindingDigest);
  ofsl::runtime::l0::secure_zero(challengeBytes, sizeof(challengeBytes));

  ofsl::pal::device_biometrics::PalBiometricAuthRequest palReq{};
  palReq.bindingDigest = bindingDigest;
  palReq.bindingDigestLen = sizeof(bindingDigest);
  palReq.keyAlias = parsed.keyAlias;
  palReq.keyAliasLen = parsed.keyAliasLen;
  palReq.principalId = parsed.principalId;
  palReq.principalIdLen = parsed.principalIdLen;
  palReq.sessionContext = parsed.sessionContext;
  palReq.sessionContextLen = parsed.sessionContextLen;
  palReq.reason = parsed.reason;
  palReq.reasonLen = parsed.reasonLen;
  palReq.allowDevicePinFallback = parsed.allowDevicePinFallback;

  ofsl::pal::device_biometrics::PalBiometricAuthResult palRes{};
  const ofsn_status_t palSt = ofsl::pal::device_biometrics::execute_authenticate_and_sign(palReq, &palRes);
  if (palSt != OFSN_OK) {
    ofsl::runtime::l0::secure_zero(bindingDigest, sizeof(bindingDigest));
    ofsl::runtime::l0::secure_zero(&palRes, sizeof(palRes));
    return palSt;
  }

  // 防御性校验 PAL 输出字段边界与算法字符串 NUL 终止，防止异常 PAL 造成越界读取。
  palRes.algorithm[sizeof(palRes.algorithm) - 1U] = '\0';
  if (palRes.signatureLen == 0U || palRes.signatureLen > sizeof(palRes.signature)
      || palRes.publicKeySpkiDerLen == 0U
      || palRes.publicKeySpkiDerLen > sizeof(palRes.publicKeySpkiDer)) {
    ofsl::runtime::l0::secure_zero(bindingDigest, sizeof(bindingDigest));
    ofsl::runtime::l0::secure_zero(&palRes, sizeof(palRes));
    return OFSN_DEVICE_BIOMETRICS_ERR_AUTH_FAILED;
  }

  // 严格强认证等级裁决：禁止将 UNAVAILABLE 或未经允许的 PIN 降级伪装为 BIOMETRIC_STRONG。
  const bool levelAllowed =
      (palRes.authLevel == OFSN_DEVICE_BIOMETRICS_BIOMETRIC_AUTH_LEVEL_BIOMETRIC_STRONG)
      || (parsed.allowDevicePinFallback
          && palRes.authLevel == OFSN_DEVICE_BIOMETRICS_BIOMETRIC_AUTH_LEVEL_DEVICE_CREDENTIAL);
  if (!levelAllowed || !verifyAssertionSignatureSelfCheck(palRes, bindingDigest)) {
    ofsl::runtime::l0::secure_zero(bindingDigest, sizeof(bindingDigest));
    ofsl::runtime::l0::secure_zero(&palRes, sizeof(palRes));
    return OFSN_DEVICE_BIOMETRICS_ERR_AUTH_FAILED;
  }

  ofsn_status_t encodeSt = OFSN_OK;
  const ofsn_status_t exSt = ofsl::runtime::invokeWithExceptionStatus([&]() {
    BiometricSignAssertion assertion{};
    detail::encodeLowerHex(palRes.signature, palRes.signatureLen, assertion.signatureHex);
    const auto b64 = Botan::base64_encode(palRes.publicKeySpkiDer, palRes.publicKeySpkiDerLen);
    assertion.publicKeySpkiBase64.assign(b64.data(), b64.size());
    assertion.algorithm.assign(palRes.algorithm, std::strlen(palRes.algorithm));
    assertion.authLevel = static_cast<BiometricAuthLevel>(palRes.authLevel);
    assertion.authenticatedAtUnixSec = palRes.authenticatedAtUnixSec;
    // 先预估所需字节，确认缓冲区足以承接完整 JSON 再提交原子计数器递增与会话写入，防失败污染副作用。
    assertion.signCounter = palRes.signCounter > 0U ? palRes.signCounter : 1U;
    std::uint64_t previewLen = 0U;
    const ofsn_status_t probeSt = detail::encodeSignAssertionJson(assertion, nullptr, 0U, &previewLen);
    if (probeSt != OFSN_OK) {
      encodeSt = probeSt;
      return;
    }
    if (out_cap < previewLen) {
      *out_len = previewLen > kMaxSignAssertionJsonBytes ? previewLen : kMaxSignAssertionJsonBytes;
      encodeSt = OFSN_ERR_BUFFER_TOO_SMALL;
      return;
    }
    const std::uint64_t nextCounter = gAssertionSignCounter.fetch_add(1U, std::memory_order_acq_rel) + 1U;
    assertion.signCounter = palRes.signCounter >= nextCounter ? palRes.signCounter : nextCounter;
    encodeSt = detail::encodeSignAssertionJson(assertion, out_buf, out_cap, out_len);
  });
  // 仅当输出缓冲区满足且 JSON 编码确认 OFSN_OK 后才登记本进程已验证生物识别会话。
  if (exSt == OFSN_OK && encodeSt == OFSN_OK) {
    static_cast<void>(ofsl::biometric_session::recordVerifiedSession(
        parsed.principalId,
        parsed.principalIdLen,
        parsed.keyAlias,
        parsed.keyAliasLen,
        parsed.sessionContext,
        parsed.sessionContextLen,
        bindingDigest,
        palRes.authLevel,
        palRes.authenticatedAtUnixSec));
  }
  ofsl::runtime::l0::secure_zero(bindingDigest, sizeof(bindingDigest));
  ofsl::runtime::l0::secure_zero(&palRes, sizeof(palRes));
  return exSt == OFSN_OK ? encodeSt : exSt;
}

}  // namespace ofsl::device_biometrics
