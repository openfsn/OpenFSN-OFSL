// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2d-platform-split-and-6d
// v2.20.0 secret_store 共享 Core：Principal + (service, account) 隔离命名空间派生与受管授权（零 Botan、零 STL、零异常）。

#include "secret_store_core.h"

#include "../../c_api/ofsn_secret_store.h"
#include "../../pal/secret_store/secret_store_provider.hpp"
#include "../../runtime/ofsn_authority_internal.hpp"
#include "../../runtime/ofsn_context_internal.hpp"
#include "../../runtime/ofsn_internal_sha256.hpp"
#include "../../runtime/ofsn_status.h"

#include <cstddef>
#include <cstdint>
#include <cstdio>
#include <cstring>

namespace ofsl::secret_store {
namespace {

constexpr std::size_t kMaxSecKey = 256u;
constexpr std::size_t kMaxSecVal = 16'384u;

bool isValidSecretId(const char* s, std::size_t len) noexcept {
  if (s == nullptr || len == 0 || len > kMaxSecKey) return false;
  if (len == 1 && s[0] == '.') return false;
  for (std::size_t i = 0; i < len; ++i) {
    const unsigned char c = static_cast<unsigned char>(s[i]);
    const bool ok = (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9')
        || c == '.' || c == '_' || c == '@' || c == '-';
    if (!ok || (c == '.' && i + 1 < len && s[i + 1] == '.')) return false;
  }
  return true;
}

// 使用内部共享最小 SHA-256 计算 Principal + (service, account) 隔离哈希，防止 Windows 大小写碰撞。
bool computeSecretTargetSha256Hex(
    const ofsl::runtime::VerifiedPrincipalIdentityView& principal,
    const char* service, std::size_t serviceLen,
    const char* account, std::size_t accountLen,
    char outHex[65]) noexcept {
  ofsl::runtime::InternalSha256 hasher;
  const auto feedField = [&](const char* data, std::uint64_t len) noexcept {
    std::uint8_t leLen[8]{};
    for (int i = 0; i < 8; ++i) leLen[i] = static_cast<std::uint8_t>((len >> (i * 8)) & 0xFFu);
    hasher.update(leLen, sizeof(leLen));
    if (len > 0 && data != nullptr) {
      hasher.update(reinterpret_cast<const std::uint8_t*>(data), static_cast<std::size_t>(len));
    }
  };
  feedField(principal.issuer, principal.issuerLen);
  feedField(principal.audience, principal.audienceLen);
  feedField(principal.applicationId, principal.applicationIdLen);
  feedField(principal.subjectId, principal.subjectIdLen);
  const char tf = principal.hasTenant ? '1' : '0';
  feedField(&tf, 1u);
  if (principal.hasTenant) feedField(principal.tenantId, principal.tenantIdLen);
  feedField(service, static_cast<std::uint64_t>(serviceLen));
  feedField(account, static_cast<std::uint64_t>(accountLen));
  hasher.finalHex(outHex);
  return true;
}

std::size_t copySanitizedPrefix(const char* src, std::uint64_t len, char* dst, std::size_t maxLen) noexcept {
  if (src == nullptr || len == 0) { dst[0] = '-'; return 1u; }
  const std::size_t n = static_cast<std::size_t>(len < maxLen ? len : maxLen);
  for (std::size_t i = 0; i < n; ++i) {
    const char c = src[i];
    const bool ok = (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z')
        || (c >= '0' && c <= '9') || c == '.' || c == '_' || c == '@' || c == '-';
    dst[i] = ok ? c : '_';
  }
  return n;
}

ofsn_status_t prepareSecretTarget(
    const ofsn_context_t* auth, const char* service, std::uint64_t serviceLen,
    const char* account, std::uint64_t accountLen, const char* action, std::uint64_t actionLen,
    char* outScopedTarget, std::size_t outScopedCap, std::size_t* outScopedLen) noexcept {
  if (serviceLen > kMaxSecKey || accountLen > kMaxSecKey) return OFSN_SECRET_STORE_ERR_PAYLOAD_TOO_LARGE;
  const auto sLen = static_cast<std::size_t>(serviceLen);
  const auto aLen = static_cast<std::size_t>(accountLen);
  if (!isValidSecretId(service, sLen) || !isValidSecretId(account, aLen)) return OFSN_ERR_INVALID_ARG;

  ofsl::runtime::VerifiedPrincipalIdentityView principal{};
  if (ofsl::runtime::borrowVerifiedPrincipalIdentity(auth, &principal) != OFSN_OK) return OFSN_ERR_PERMISSION_DENIED;

  constexpr const char* kUriPrefix = "secret://ofsl/";
  constexpr std::size_t kUriPrefixLen = 14u;
  char managedUri[kUriPrefixLen + kMaxSecKey + 1 + kMaxSecKey + 1]{};
  std::memcpy(managedUri, kUriPrefix, kUriPrefixLen);
  std::memcpy(managedUri + kUriPrefixLen, service, sLen);
  managedUri[kUriPrefixLen + sLen] = '/';
  std::memcpy(managedUri + kUriPrefixLen + sLen + 1, account, aLen);

  const ofsn_status_t authStatus = ofsl::runtime::verifyPlatformManagedOperation(
      auth, action, actionLen, managedUri, static_cast<std::uint64_t>(kUriPrefixLen + sLen + 1 + aLen));
  if (authStatus != OFSN_OK) return authStatus;

  char shaHex[65]{};
  if (!computeSecretTargetSha256Hex(principal, service, sLen, account, aLen, shaHex)) {
    return OFSN_ERR_INTERNAL;
  }

  char appB[24]{}, subB[24]{}, tenB[24]{};
  const std::size_t appN = copySanitizedPrefix(principal.applicationId, principal.applicationIdLen, appB, sizeof(appB));
  const std::size_t subN = copySanitizedPrefix(principal.subjectId, principal.subjectIdLen, subB, sizeof(subB));
  const std::size_t tenN = principal.hasTenant
      ? copySanitizedPrefix(principal.tenantId, principal.tenantIdLen, tenB, sizeof(tenB))
      : (tenB[0] = '-', 1u);

  const int headN = std::snprintf(
      outScopedTarget, outScopedCap, "ofsl:v1:%.*s:%.*s:%.*s:%s:",
      static_cast<int>(appN), appB, static_cast<int>(subN), subB, static_cast<int>(tenN), tenB, shaHex);
  if (headN <= 0 || static_cast<std::size_t>(headN) + sLen >= outScopedCap) return OFSN_ERR_INTERNAL;
  std::memcpy(outScopedTarget + headN, service, sLen);
  const std::size_t total = static_cast<std::size_t>(headN) + sLen;
  outScopedTarget[total] = '\0';
  *outScopedLen = total;
  return OFSN_OK;
}

}  // namespace

ofsn_status_t secretStoreSet(
    const ofsn_context_t* auth, const char* service, std::uint64_t service_len,
    const char* account, std::uint64_t account_len, const std::uint8_t* secret, std::uint64_t secret_len) noexcept {
  if ((service == nullptr && service_len != 0) || (account == nullptr && account_len != 0)
      || (secret == nullptr && secret_len != 0)) return OFSN_ERR_NULL_PTR;
  if (secret_len > kMaxSecVal) return OFSN_SECRET_STORE_ERR_PAYLOAD_TOO_LARGE;
  char target[512]{};
  std::size_t tLen = 0;
  const ofsn_status_t st = prepareSecretTarget(
      auth, service, service_len, account, account_len, "secret_store.secret.write", 25, target, sizeof(target), &tLen);
  if (st != OFSN_OK) return st;
  return pal::setPlatformSecret(target, tLen, account, static_cast<std::size_t>(account_len), secret, static_cast<std::size_t>(secret_len));
}

ofsn_status_t secretStoreGet(
    const ofsn_context_t* auth, const char* service, std::uint64_t service_len,
    const char* account, std::uint64_t account_len,
    std::uint8_t* out_buf, std::uint64_t out_cap, std::uint64_t* out_len, std::int32_t* out_present) noexcept {
  if (out_len == nullptr || out_present == nullptr) return OFSN_ERR_NULL_PTR;
  *out_len = 0;
  *out_present = 0;
  if ((service == nullptr && service_len != 0) || (account == nullptr && account_len != 0)
      || (out_buf == nullptr && out_cap != 0)) return OFSN_ERR_NULL_PTR;
  char target[512]{};
  std::size_t tLen = 0;
  const ofsn_status_t st = prepareSecretTarget(
      auth, service, service_len, account, account_len, "secret_store.secret.read", 24, target, sizeof(target), &tLen);
  if (st != OFSN_OK) return st;
  bool found = false;
  std::size_t needed = 0;
  const std::size_t cap = out_cap > kMaxSecVal ? kMaxSecVal : static_cast<std::size_t>(out_cap);
  const ofsn_status_t palSt = pal::getPlatformSecret(target, tLen, account, static_cast<std::size_t>(account_len), &found, out_buf, cap, &needed);
  if (palSt == OFSN_ERR_BUFFER_TOO_SMALL) {
    *out_present = found ? 1 : 0;
    *out_len = static_cast<std::uint64_t>(needed);
    return OFSN_ERR_BUFFER_TOO_SMALL;
  }
  if (palSt != OFSN_OK) return palSt;
  *out_present = found ? 1 : 0;
  *out_len = found ? static_cast<std::uint64_t>(needed) : 0;
  return OFSN_OK;
}

ofsn_status_t secretStoreDelete(
    const ofsn_context_t* auth, const char* service, std::uint64_t service_len,
    const char* account, std::uint64_t account_len, std::int32_t* out_value) noexcept {
  if (out_value == nullptr) return OFSN_ERR_NULL_PTR;
  *out_value = 0;
  if ((service == nullptr && service_len != 0) || (account == nullptr && account_len != 0)) return OFSN_ERR_NULL_PTR;
  char target[512]{};
  std::size_t tLen = 0;
  const ofsn_status_t st = prepareSecretTarget(
      auth, service, service_len, account, account_len, "secret_store.secret.write", 25, target, sizeof(target), &tLen);
  if (st != OFSN_OK) return st;
  bool deleted = false;
  const ofsn_status_t palSt = pal::deletePlatformSecret(target, tLen, account, static_cast<std::size_t>(account_len), &deleted);
  if (palSt != OFSN_OK) return palSt;
  *out_value = deleted ? 1 : 0;
  return OFSN_OK;
}

}  // namespace ofsl::secret_store
