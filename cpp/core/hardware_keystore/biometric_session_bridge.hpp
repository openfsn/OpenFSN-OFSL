// @aiep ofsl-plan-0016-v224-app-platform-capabilities#feature/v224-wave1c-biometrics-keystore
// 进程内受信任生物识别会话桥（零未授权 STL、零异常、零跨模块链接依赖）。
// 仅在 device_biometrics 完成真实密码学自检后登记未过期强认证会话，供 hardware_keystore 在
// requireBiometric=true 签名时核验主体、别名、会话凭证或绑定摘要与过期时间窗。
#ifndef OPENFSN_OFSL_CPP_CORE_HARDWARE_KEYSTORE_BIOMETRIC_SESSION_BRIDGE_HPP_
#define OPENFSN_OFSL_CPP_CORE_HARDWARE_KEYSTORE_BIOMETRIC_SESSION_BRIDGE_HPP_

#include "../../runtime/ofsn_l0_security.hpp"

#include <cstddef>
#include <cstdint>
#include <cstring>
#include <ctime>
#include <mutex>

namespace ofsl::biometric_session {

inline constexpr std::size_t kMaxSessionSlots = 64U;
inline constexpr std::size_t kMaxPrincipalBytes = 256U;
inline constexpr std::size_t kMaxAliasBytes = 128U;
inline constexpr std::size_t kMaxContextBytes = 512U;
inline constexpr std::int64_t kDefaultSessionTtlSec = 300LL;
inline constexpr std::int64_t kMaxSessionTtlSec = 300LL;
inline constexpr std::int64_t kMaxClockSkewBackSec = 5LL;

inline constexpr std::int32_t kAuthLevelDeviceCredential = 2;
inline constexpr std::int32_t kAuthLevelBiometricStrong = 3;

struct VerifiedSessionSlot final {
  bool occupied = false;
  std::int32_t authLevel = 0;
  std::int64_t authenticatedAtUnixSec = 0;
  std::int64_t expiresAtUnixSec = 0;
  std::size_t principalLen = 0U;
  char principalId[kMaxPrincipalBytes + 1U]{};
  std::size_t keyAliasLen = 0U;
  char keyAlias[kMaxAliasBytes + 1U]{};
  std::size_t sessionContextLen = 0U;
  char sessionContext[kMaxContextBytes + 1U]{};
  char bindingToken[96]{};  // 格式："ofsl-bio-v1:" + 64位小写hex绑定摘要
  std::size_t bindingTokenLen = 0U;

  void wipe() noexcept {
    occupied = false;
    authLevel = 0;
    authenticatedAtUnixSec = 0;
    expiresAtUnixSec = 0;
    principalLen = 0U;
    keyAliasLen = 0U;
    sessionContextLen = 0U;
    bindingTokenLen = 0U;
    ofsl::runtime::l0::secure_zero(principalId, sizeof(principalId));
    ofsl::runtime::l0::secure_zero(keyAlias, sizeof(keyAlias));
    ofsl::runtime::l0::secure_zero(sessionContext, sizeof(sessionContext));
    ofsl::runtime::l0::secure_zero(bindingToken, sizeof(bindingToken));
  }
};

struct VerifiedSessionTable final {
  std::mutex mutex;
  std::size_t nextEvict = 0U;
  VerifiedSessionSlot slots[kMaxSessionSlots]{};
};

inline VerifiedSessionTable& sessionTable() noexcept {
  static VerifiedSessionTable* const table = new VerifiedSessionTable();
  return *table;
}

inline std::int64_t currentUnixSeconds() noexcept {
  const std::time_t now = std::time(nullptr);
  return now > 0 ? static_cast<std::int64_t>(now) : 0LL;
}

inline bool ctSliceEqual(
    const char* const a,
    const std::size_t aLen,
    const char* const b,
    const std::size_t bLen) noexcept {
  if (aLen != bLen) return false;
  if (aLen == 0U) return true;
  if (a == nullptr || b == nullptr) return false;
  return ofsl::runtime::l0::ct_equal(a, b, aLen);
}

inline void encodeBindingToken(const std::uint8_t digest[32], char out[96], std::size_t* const outLen) noexcept {
  static constexpr char kPrefix[] = "ofsl-bio-v1:";
  static constexpr std::size_t kPrefixLen = sizeof(kPrefix) - 1U;
  static constexpr char kHex[] = "0123456789abcdef";
  std::memcpy(out, kPrefix, kPrefixLen);
  for (std::size_t i = 0U; i < 32U; ++i) {
    out[kPrefixLen + i * 2U] = kHex[(digest[i] >> 4U) & 0x0FU];
    out[kPrefixLen + i * 2U + 1U] = kHex[digest[i] & 0x0FU];
  }
  out[kPrefixLen + 64U] = '\0';
  if (outLen != nullptr) *outLen = kPrefixLen + 64U;
}

// 登记一条已通过密码学验签自检的生物识别会话（强制限制有效等级与 TTL 上限）。
inline bool recordVerifiedSession(
    const char* const principalId,
    const std::size_t principalLen,
    const char* const keyAlias,
    const std::size_t keyAliasLen,
    const char* const sessionContext,
    const std::size_t sessionContextLen,
    const std::uint8_t bindingDigest[32],
    const std::int32_t authLevel,
    const std::int64_t authenticatedAtUnixSec,
    const std::int64_t ttlSec = kDefaultSessionTtlSec) noexcept {
  if (principalId == nullptr || principalLen == 0U || principalLen > kMaxPrincipalBytes) return false;
  if (keyAlias == nullptr || keyAliasLen == 0U || keyAliasLen > kMaxAliasBytes) return false;
  if (sessionContext == nullptr || sessionContextLen == 0U || sessionContextLen > kMaxContextBytes) return false;
  if (bindingDigest == nullptr) return false;
  if (authLevel != kAuthLevelBiometricStrong && authLevel != kAuthLevelDeviceCredential) return false;
  if (ttlSec <= 0LL) return false;

  const std::int64_t clampedTtl = ttlSec > kMaxSessionTtlSec ? kMaxSessionTtlSec : ttlSec;
  const std::int64_t authTime = authenticatedAtUnixSec > 0LL ? authenticatedAtUnixSec : currentUnixSeconds();
  if (authTime <= 0LL) return false;

  VerifiedSessionTable& table = sessionTable();
  std::lock_guard<std::mutex> lock(table.mutex);

  const std::int64_t now = currentUnixSeconds();
  std::size_t targetIdx = kMaxSessionSlots;
  for (std::size_t i = 0U; i < kMaxSessionSlots; ++i) {
    VerifiedSessionSlot& slot = table.slots[i];
    if (slot.occupied && now > slot.expiresAtUnixSec) {
      slot.wipe();
    }
    if (slot.occupied
        && ctSliceEqual(slot.principalId, slot.principalLen, principalId, principalLen)
        && ctSliceEqual(slot.keyAlias, slot.keyAliasLen, keyAlias, keyAliasLen)
        && ctSliceEqual(slot.sessionContext, slot.sessionContextLen, sessionContext, sessionContextLen)) {
      targetIdx = i;
      break;
    }
    if (!slot.occupied && targetIdx == kMaxSessionSlots) {
      targetIdx = i;
    }
  }
  if (targetIdx == kMaxSessionSlots) {
    targetIdx = table.nextEvict % kMaxSessionSlots;
    table.nextEvict = (table.nextEvict + 1U) % kMaxSessionSlots;
  }

  VerifiedSessionSlot& dst = table.slots[targetIdx];
  dst.wipe();
  dst.occupied = true;
  dst.authLevel = authLevel;
  dst.authenticatedAtUnixSec = authTime;
  dst.expiresAtUnixSec = authTime + clampedTtl;
  dst.principalLen = principalLen;
  std::memcpy(dst.principalId, principalId, principalLen);
  dst.principalId[principalLen] = '\0';
  dst.keyAliasLen = keyAliasLen;
  std::memcpy(dst.keyAlias, keyAlias, keyAliasLen);
  dst.keyAlias[keyAliasLen] = '\0';
  dst.sessionContextLen = sessionContextLen;
  std::memcpy(dst.sessionContext, sessionContext, sessionContextLen);
  dst.sessionContext[sessionContextLen] = '\0';
  encodeBindingToken(bindingDigest, dst.bindingToken, &dst.bindingTokenLen);
  return true;
}

// 核验 options.sessionContext 是否命中本进程内未过期且主体/别名/强度等级均匹配的已验证生物识别会话。
// 支持直接匹配原始 sessionContext 或匹配 "ofsl-bio-v1:<64位绑定摘要hex>"。
inline bool verifyActiveSession(
    const char* const principalId,
    const std::size_t principalLen,
    const char* const keyAlias,
    const std::size_t keyAliasLen,
    const char* const presentedSessionContext,
    const std::size_t presentedLen,
    const bool allowDevicePinFallback,
    const std::int64_t nowUnixSec = 0LL) noexcept {
  if (principalId == nullptr || principalLen == 0U || principalLen > kMaxPrincipalBytes) return false;
  if (keyAlias == nullptr || keyAliasLen == 0U || keyAliasLen > kMaxAliasBytes) return false;
  if (presentedSessionContext == nullptr || presentedLen == 0U || presentedLen > kMaxContextBytes) return false;

  const std::int64_t now = nowUnixSec > 0LL ? nowUnixSec : currentUnixSeconds();
  if (now <= 0LL) return false;

  VerifiedSessionTable& table = sessionTable();
  std::lock_guard<std::mutex> lock(table.mutex);

  for (std::size_t i = 0U; i < kMaxSessionSlots; ++i) {
    VerifiedSessionSlot& slot = table.slots[i];
    if (!slot.occupied) continue;
    if (now > slot.expiresAtUnixSec) {
      slot.wipe();
      continue;
    }
    if (now + kMaxClockSkewBackSec < slot.authenticatedAtUnixSec) continue;
    if (!ctSliceEqual(slot.principalId, slot.principalLen, principalId, principalLen)) continue;
    if (!ctSliceEqual(slot.keyAlias, slot.keyAliasLen, keyAlias, keyAliasLen)) continue;

    const bool levelOk = (slot.authLevel == kAuthLevelBiometricStrong)
        || (allowDevicePinFallback && slot.authLevel == kAuthLevelDeviceCredential);
    if (!levelOk) continue;

    const bool contextMatch = ctSliceEqual(
        slot.sessionContext, slot.sessionContextLen, presentedSessionContext, presentedLen);
    const bool tokenMatch = ctSliceEqual(
        slot.bindingToken, slot.bindingTokenLen, presentedSessionContext, presentedLen);
    if (contextMatch || tokenMatch) {
      return true;
    }
  }
  return false;
}

// 清除进程内全部生物识别会话缓存（由 ownerCleanup 或测试收尾调用）。
inline void clearAllSessions() noexcept {
  VerifiedSessionTable& table = sessionTable();
  std::lock_guard<std::mutex> lock(table.mutex);
  for (std::size_t i = 0U; i < kMaxSessionSlots; ++i) {
    table.slots[i].wipe();
  }
  table.nextEvict = 0U;
}

}  // namespace ofsl::biometric_session

#endif  // OPENFSN_OFSL_CPP_CORE_HARDWARE_KEYSTORE_BIOMETRIC_SESSION_BRIDGE_HPP_
