// @aiep ofsl-plan-0016-v224-app-platform-capabilities#feature/v224-wave1b-app-content-bridge
// app_deeplink Core 实现：SEC-09/SEC-29 深链强制黑名单、白名单校验、user:pass@ 剥离与受控外部打开（零未授权 STL、零异常）。
#include "app_deeplink_core.h"

#include "../ofstd/ofstd_canonical_json_try.h"
#include "../../pal/app_deeplink/app_deeplink_pal.hpp"
#include "../../runtime/ofsn_exception_status.h"
#include "../../runtime/ofsn_utf8.h"

#include <cstddef>
#include <cstdint>
#include <cstring>

namespace ofsl::app_deeplink {
namespace {

using ofsl::ofstd::ByteStorage;
using ofsl::ofstd::CanonicalJsonValue;
using ofsl::ofstd::JsonBudget;
using ofsl::ofstd::TextStorage;

constexpr std::uint64_t kHardMaxUriBytes = 65536ULL;
constexpr std::size_t kMaxPolicyJsonBytes = 65536U;
constexpr std::size_t kMaxPolicyListEntries = 64U;
constexpr std::size_t kMaxSchemeLen = 64U;
constexpr std::size_t kMaxHostLen = 255U;

constexpr const char kPermDeeplinkOpen[] = "app.deeplink.open";
constexpr std::uint64_t kPermDeeplinkOpenLen = 17ULL;
constexpr const char kPermDeeplinkRead[] = "app.deeplink.read";
constexpr std::uint64_t kPermDeeplinkReadLen = 17ULL;

// 强制永不放行的危险 Scheme 黑名单（即使 policy.allowedSchemes 误配也硬拒绝）。
constexpr const char* kForbiddenSchemes[] = {
    "javascript", "vbscript", "data",        "file",        "blob",
    "about",      "ms-msdt",  "ms-officecmd", "search-ms",  "shell",
    "cmd",        "powershell", "ms-cxh",    "jscript",     "livescript",
    "mocha",      "jar",      "view-source", "filesystem",
};

char asciiLower(char c) noexcept {
  return (c >= 'A' && c <= 'Z') ? static_cast<char>(c + ('a' - 'A')) : c;
}

int hexVal(char c) noexcept {
  if (c >= '0' && c <= '9') return c - '0';
  if (c >= 'a' && c <= 'f') return c - 'a' + 10;
  if (c >= 'A' && c <= 'F') return c - 'A' + 10;
  return -1;
}

bool asciiEqCI(const char* a, std::size_t aLen, const char* b, std::size_t bLen) noexcept {
  if (aLen != bLen) return false;
  for (std::size_t i = 0U; i < aLen; ++i) {
    if (asciiLower(a[i]) != asciiLower(b[i])) return false;
  }
  return true;
}

bool isForbiddenScheme(const char* lowerScheme, std::size_t len) noexcept {
  for (const char* item : kForbiddenSchemes) {
    const std::size_t itemLen = std::strlen(item);
    if (len == itemLen && std::memcmp(lowerScheme, item, len) == 0) return true;
  }
  return false;
}

bool isStandardWebOrMailScheme(const char* lowerScheme, std::size_t len) noexcept {
  return (len == 5U && std::memcmp(lowerScheme, "https", 5U) == 0) ||
         (len == 4U && std::memcmp(lowerScheme, "http", 4U) == 0) ||
         (len == 6U && std::memcmp(lowerScheme, "mailto", 6U) == 0);
}

bool isValidRfc3986Scheme(const char* s, std::size_t len) noexcept {
  if (s == nullptr || len == 0U || len > kMaxSchemeLen) return false;
  const char first = asciiLower(s[0]);
  if (first < 'a' || first > 'z') return false;
  for (std::size_t i = 1U; i < len; ++i) {
    const char c = asciiLower(s[i]);
    const bool ok = (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') ||
                    c == '+' || c == '-' || c == '.';
    if (!ok) return false;
  }
  return true;
}

bool parsePortStrict(const char* p, std::size_t len) noexcept {
  if (p == nullptr || len == 0U || len > 5U) return false;
  std::uint32_t v = 0U;
  for (std::size_t i = 0U; i < len; ++i) {
    if (p[i] < '0' || p[i] > '9') return false;
    v = v * 10U + static_cast<std::uint32_t>(p[i] - '0');
  }
  return v >= 1U && v <= 65535U;
}

bool isSafeHostChars(const char* h, std::size_t len) noexcept {
  if (h == nullptr || len == 0U || len > kMaxHostLen) return false;
  if (h[0] == '-' || h[len - 1U] == '-' || h[0] == '.') return false;
  for (std::size_t i = 0U; i < len; ++i) {
    const char c = h[i];
    const bool ok = (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') ||
                    (c >= '0' && c <= '9') || c == '.' || c == '-' || c == '_';
    if (!ok) return false;
  }
  return true;
}

bool isSafeIpv6Inner(const char* h, std::size_t len) noexcept {
  if (h == nullptr || len < 2U || len > 64U) return false;
  bool hasColon = false;
  for (std::size_t i = 0U; i < len; ++i) {
    const char c = h[i];
    const bool ok = (c >= '0' && c <= '9') || (c >= 'a' && c <= 'f') ||
                    (c >= 'A' && c <= 'F') || c == ':' || c == '.';
    if (!ok) return false;
    if (c == ':') hasColon = true;
  }
  return hasColon;
}

ofsn_status_t verifyPermission(
    const ofsn_context_t* context,
    const char* scope,
    std::uint64_t scopeLen) noexcept {
  if (context == nullptr) return OFSN_ERR_PERMISSION_DENIED;
  const ofsn_status_t routeStatus = ofsn_context_check_authorization_route_v1(
      context, OFSN_AUTHORIZATION_ROUTE_LEGACY_LITERAL);
  if (routeStatus != OFSN_OK) return routeStatus;
  std::int32_t allowed = 0;
  const ofsn_status_t permStatus = ofsn_context_has_permission(context, scope, scopeLen, &allowed);
  if (permStatus != OFSN_OK) return permStatus;
  return allowed != 0 ? OFSN_OK : OFSN_ERR_PERMISSION_DENIED;
}

ofsn_status_t copyBytesOut(
    const char* data,
    std::size_t len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  if (out_len == nullptr || (out_buf == nullptr && out_cap != 0ULL)) {
    return OFSN_ERR_NULL_PTR;
  }
  *out_len = static_cast<std::uint64_t>(len);
  if (out_buf == nullptr && out_cap == 0ULL) return OFSN_OK;
  if (out_cap < static_cast<std::uint64_t>(len)) return OFSN_ERR_BUFFER_TOO_SMALL;
  if (len > 0U) std::memcpy(out_buf, data, len);
  return OFSN_OK;
}

struct ParsedPolicy final {
  char allowedSchemes[kMaxPolicyListEntries][kMaxSchemeLen + 1U]{};
  std::size_t allowedSchemeCount = 0U;
  bool hasAllowedHosts = false;
  char allowedHosts[kMaxPolicyListEntries][kMaxHostLen + 1U]{};
  std::size_t allowedHostCount = 0U;
  std::uint32_t maxUriBytes = static_cast<std::uint32_t>(kHardMaxUriBytes);
  bool hasAllowCustomSchemes = false;
  bool allowCustomSchemes = true;
};

ofsn_status_t decodePolicy(
    const std::uint8_t* policy,
    std::uint64_t policyLen,
    ParsedPolicy* out) noexcept {
  if (out == nullptr) return OFSN_ERR_NULL_PTR;
  *out = ParsedPolicy{};
  // 默认策略：仅允许 https，最大 64 KiB。
  std::memcpy(out->allowedSchemes[0], "https", 6U);
  out->allowedSchemeCount = 1U;
  out->maxUriBytes = static_cast<std::uint32_t>(kHardMaxUriBytes);

  if (policyLen == 0ULL) return OFSN_OK;
  if (policy == nullptr) return OFSN_ERR_NULL_PTR;
  if (policyLen == 4ULL && std::memcmp(policy, "null", 4U) == 0) return OFSN_OK;
  if (policyLen > kMaxPolicyJsonBytes) return OFSN_ERR_INVALID_ARG;

  ofsn_status_t parseStatus = OFSN_OK;
  const ofsn_status_t exSt = ofsl::runtime::invokeWithExceptionStatus([&] {
    ByteStorage raw;
    raw.assign(policy, policy + static_cast<std::size_t>(policyLen));
    CanonicalJsonValue obj;
    if (!ofsl::ofstd::tryDecodeCanonicalJsonObject(
            raw, obj, JsonBudget{kMaxPolicyJsonBytes, kMaxPolicyJsonBytes, 16U, 1024U})) {
      parseStatus = OFSN_ERR_INVALID_ARG;
      return;
    }

    // 严格拒绝任何未知配置键，防止静默忽略拼写错误或降级安全策略。
    for (const auto& member : obj.members) {
      const auto& key = member.first;
      if (key != "allowedSchemes" && key != "allowedHosts" &&
          key != "maxUriBytes" && key != "allowCustomSchemes") {
        parseStatus = OFSN_ERR_INVALID_ARG;
        return;
      }
    }

    const auto* schemesVal = obj.findMember("allowedSchemes");
    if (schemesVal == nullptr || schemesVal->kind != CanonicalJsonValue::Kind::array ||
        schemesVal->elements.empty() || schemesVal->elements.size() > kMaxPolicyListEntries) {
      parseStatus = OFSN_ERR_INVALID_ARG;
      return;
    }
    out->allowedSchemeCount = 0U;
    for (const auto& elem : schemesVal->elements) {
      if (elem.kind != CanonicalJsonValue::Kind::string ||
          !isValidRfc3986Scheme(elem.stringValue.data(), elem.stringValue.size())) {
        parseStatus = OFSN_ERR_INVALID_ARG;
        return;
      }
      const std::size_t sLen = elem.stringValue.size();
      char lowerBuf[kMaxSchemeLen + 1U]{};
      for (std::size_t i = 0U; i < sLen; ++i) lowerBuf[i] = asciiLower(elem.stringValue[i]);
      lowerBuf[sLen] = '\0';
      // 若调用方把危险黑名单误配到 allowedSchemes，忽略加入有效白名单（后续命中仍硬拒）。
      if (!isForbiddenScheme(lowerBuf, sLen)) {
        std::memcpy(out->allowedSchemes[out->allowedSchemeCount], lowerBuf, sLen + 1U);
        ++out->allowedSchemeCount;
      }
    }

    const auto* hostsVal = obj.findMember("allowedHosts");
    if (hostsVal != nullptr && hostsVal->kind != CanonicalJsonValue::Kind::null_value) {
      if (hostsVal->kind != CanonicalJsonValue::Kind::array ||
          hostsVal->elements.size() > kMaxPolicyListEntries) {
        parseStatus = OFSN_ERR_INVALID_ARG;
        return;
      }
      out->hasAllowedHosts = true;
      out->allowedHostCount = 0U;
      for (const auto& elem : hostsVal->elements) {
        if (elem.kind != CanonicalJsonValue::Kind::string ||
            elem.stringValue.empty() || elem.stringValue.size() > kMaxHostLen) {
          parseStatus = OFSN_ERR_INVALID_ARG;
          return;
        }
        const std::size_t hLen = elem.stringValue.size();
        for (std::size_t i = 0U; i < hLen; ++i) {
          out->allowedHosts[out->allowedHostCount][i] = asciiLower(elem.stringValue[i]);
        }
        out->allowedHosts[out->allowedHostCount][hLen] = '\0';
        ++out->allowedHostCount;
      }
    }

    const auto* maxBytesVal = obj.findMember("maxUriBytes");
    if (maxBytesVal != nullptr && maxBytesVal->kind != CanonicalJsonValue::Kind::null_value) {
      if (maxBytesVal->kind != CanonicalJsonValue::Kind::unsigned_integer ||
          maxBytesVal->unsignedValue == 0ULL || maxBytesVal->unsignedValue > kHardMaxUriBytes) {
        parseStatus = OFSN_ERR_INVALID_ARG;
        return;
      }
      out->maxUriBytes = static_cast<std::uint32_t>(maxBytesVal->unsignedValue);
    }

    const auto* customVal = obj.findMember("allowCustomSchemes");
    if (customVal != nullptr && customVal->kind != CanonicalJsonValue::Kind::null_value) {
      if (customVal->kind != CanonicalJsonValue::Kind::boolean) {
        parseStatus = OFSN_ERR_INVALID_ARG;
        return;
      }
      out->hasAllowCustomSchemes = true;
      out->allowCustomSchemes = customVal->booleanValue;
    }
  });
  return exSt != OFSN_OK ? exSt : parseStatus;
}

enum class RejectKind : int {
  kNone = 0,
  kSchemeDenied = 1,
  kInvalidUri = 2,
};

struct ValidationOutcome final {
  bool valid = false;
  RejectKind rejectKind = RejectKind::kNone;
  const char* rejectedReason = nullptr;
  char scheme[kMaxSchemeLen + 1U]{};
  bool hasScheme = false;
  char host[kMaxHostLen + 1U]{};
  bool hasHost = false;
  TextStorage path;
  bool hasPath = false;
  TextStorage query;
  bool hasQuery = false;
  TextStorage redactedUri;
};

void setReject(ValidationOutcome* out, RejectKind kind, const char* reason) noexcept {
  out->valid = false;
  out->rejectKind = kind;
  out->rejectedReason = reason;
  out->redactedUri.clear();
}

ofsn_status_t validateUriInternal(
    const char* rawUri,
    std::uint64_t rawUriLen,
    const ParsedPolicy& policy,
    ValidationOutcome* out) noexcept {
  if (out == nullptr) return OFSN_ERR_NULL_PTR;
  if (rawUri == nullptr && rawUriLen != 0ULL) return OFSN_ERR_NULL_PTR;

  const std::uint64_t limit =
      policy.maxUriBytes < kHardMaxUriBytes ? static_cast<std::uint64_t>(policy.maxUriBytes) : kHardMaxUriBytes;
  if (rawUriLen > limit) return OFSN_APP_DEEPLINK_ERR_URI_TOO_LONG;

  const auto totalLen = static_cast<std::size_t>(rawUriLen);
  if (totalLen == 0U) {
    setReject(out, RejectKind::kInvalidUri, "EMPTY_URI");
    return OFSN_OK;
  }

  if (!ofsl::runtime::is_valid_utf8(reinterpret_cast<const std::uint8_t*>(rawUri), totalLen)) {
    setReject(out, RejectKind::kInvalidUri, "INVALID_UTF8");
    return OFSN_OK;
  }

  // 第一遍严格拦截任意 C0/C1/BiDi 控制字符、危险元字符以及 %00..%1F/%7F 混淆编码。
  for (std::size_t i = 0U; i < totalLen; ++i) {
    const unsigned char c = static_cast<unsigned char>(rawUri[i]);
    if (c < 0x20U || c == 0x7FU || c == '"' || c == '\\' || c == '<' || c == '>' || c == '`') {
      setReject(out, RejectKind::kInvalidUri, "CONTROL_OR_UNSAFE_CHAR");
      return OFSN_OK;
    }
    if (c == 0xC2U && i + 1U < totalLen) {
      const unsigned char b1 = static_cast<unsigned char>(rawUri[i + 1U]);
      if (b1 >= 0x80U && b1 <= 0x9FU) {
        setReject(out, RejectKind::kInvalidUri, "C1_CONTROL_CHAR");
        return OFSN_OK;
      }
    }
    if (c == 0xE2U && i + 2U < totalLen) {
      const unsigned char b1 = static_cast<unsigned char>(rawUri[i + 1U]);
      const unsigned char b2 = static_cast<unsigned char>(rawUri[i + 2U]);
      if ((b1 == 0x80U && b2 >= 0xAAU && b2 <= 0xAEU) ||
          (b1 == 0x81U && b2 >= 0xA6U && b2 <= 0xA9U)) {
        setReject(out, RejectKind::kInvalidUri, "BIDI_CONTROL_CHAR");
        return OFSN_OK;
      }
    }
    if (c == '%') {
      if (i + 2U >= totalLen) {
        setReject(out, RejectKind::kInvalidUri, "INVALID_PERCENT_ENCODING");
        return OFSN_OK;
      }
      const int hi = hexVal(rawUri[i + 1U]);
      const int lo = hexVal(rawUri[i + 2U]);
      if (hi < 0 || lo < 0) {
        setReject(out, RejectKind::kInvalidUri, "INVALID_PERCENT_ENCODING");
        return OFSN_OK;
      }
      const unsigned char dec = static_cast<unsigned char>((hi << 4) | lo);
      if (dec < 0x20U || dec == 0x7FU) {
        setReject(out, RejectKind::kInvalidUri, "ENCODED_CONTROL_CHAR");
        return OFSN_OK;
      }
    }
  }

  // 跳过前导 ASCII 空格，但不允许 URI 内部继续包含未编码空格。
  std::size_t start = 0U;
  while (start < totalLen && rawUri[start] == ' ') ++start;
  std::size_t end = totalLen;
  while (end > start && rawUri[end - 1U] == ' ') --end;
  if (start >= end) {
    setReject(out, RejectKind::kInvalidUri, "EMPTY_URI");
    return OFSN_OK;
  }
  const char* uri = rawUri + start;
  const std::size_t uLen = end - start;
  for (std::size_t i = 0U; i < uLen; ++i) {
    if (uri[i] == ' ') {
      setReject(out, RejectKind::kInvalidUri, "WHITESPACE_IN_URI");
      return OFSN_OK;
    }
  }

  // 定位 scheme 分隔冒号，严格按 RFC 3986 解析（含 % 混淆如 java%73cript: 直接拒止）。
  std::size_t colon = 0U;
  while (colon < uLen && uri[colon] != ':') ++colon;
  if (colon == 0U || colon >= uLen) {
    setReject(out, RejectKind::kInvalidUri, "MISSING_SCHEME");
    return OFSN_OK;
  }
  if (!isValidRfc3986Scheme(uri, colon)) {
    setReject(out, RejectKind::kSchemeDenied, "INVALID_SCHEME_SYNTAX");
    return OFSN_OK;
  }

  for (std::size_t i = 0U; i < colon; ++i) out->scheme[i] = asciiLower(uri[i]);
  out->scheme[colon] = '\0';
  out->hasScheme = true;

  // 强制黑名单：永不放行。
  if (isForbiddenScheme(out->scheme, colon)) {
    setReject(out, RejectKind::kSchemeDenied, "FORBIDDEN_SCHEME");
    return OFSN_OK;
  }

  // 强制白名单：必须在 allowedSchemes 内。
  bool schemeAllowed = false;
  for (std::size_t i = 0U; i < policy.allowedSchemeCount; ++i) {
    const std::size_t itemLen = std::strlen(policy.allowedSchemes[i]);
    if (colon == itemLen && std::memcmp(out->scheme, policy.allowedSchemes[i], colon) == 0) {
      schemeAllowed = true;
      break;
    }
  }
  if (!schemeAllowed) {
    setReject(out, RejectKind::kSchemeDenied, "SCHEME_NOT_ALLOWED");
    return OFSN_OK;
  }

  if (policy.hasAllowCustomSchemes && !policy.allowCustomSchemes &&
      !isStandardWebOrMailScheme(out->scheme, colon)) {
    setReject(out, RejectKind::kSchemeDenied, "CUSTOM_SCHEME_DISALLOWED");
    return OFSN_OK;
  }

  const std::size_t afterColon = colon + 1U;
  const bool isHttpOrHttps =
      (colon == 5U && std::memcmp(out->scheme, "https", 5U) == 0) ||
      (colon == 4U && std::memcmp(out->scheme, "http", 4U) == 0);
  const bool hasDoubleSlash = (afterColon + 1U < uLen && uri[afterColon] == '/' && uri[afterColon + 1U] == '/');

  if (isHttpOrHttps && !hasDoubleSlash) {
    setReject(out, RejectKind::kInvalidUri, "MISSING_AUTHORITY");
    return OFSN_OK;
  }

  std::size_t pathStart = afterColon;
  std::size_t hostPortStart = 0U;
  std::size_t hostPortLen = 0U;
  bool hasAuthority = false;

  if (hasDoubleSlash) {
    hasAuthority = true;
    const std::size_t authStart = afterColon + 2U;
    std::size_t authEnd = authStart;
    while (authEnd < uLen && uri[authEnd] != '/' && uri[authEnd] != '?' && uri[authEnd] != '#') {
      ++authEnd;
    }
    pathStart = authEnd;
    if (authEnd <= authStart) {
      setReject(out, RejectKind::kInvalidUri, "EMPTY_AUTHORITY");
      return OFSN_OK;
    }
    // 强制剥离权威段中的任何 user:pass@（定位最后一个 '@'）。
    std::size_t hpStart = authStart;
    for (std::size_t i = authStart; i < authEnd; ++i) {
      if (uri[i] == '@') hpStart = i + 1U;
    }
    if (hpStart >= authEnd) {
      setReject(out, RejectKind::kInvalidUri, "EMPTY_HOST_AFTER_USERINFO");
      return OFSN_OK;
    }
    const char* hp = uri + hpStart;
    const std::size_t hpLen = authEnd - hpStart;
    for (std::size_t i = 0U; i < hpLen; ++i) {
      if (hp[i] == '@' || hp[i] == '%') {
        setReject(out, RejectKind::kInvalidUri, "INVALID_HOST_CHAR");
        return OFSN_OK;
      }
    }
    hostPortStart = hpStart;
    hostPortLen = hpLen;

    if (hp[0] == '[') {
      std::size_t rb = 1U;
      while (rb < hpLen && hp[rb] != ']') ++rb;
      if (rb >= hpLen || !isSafeIpv6Inner(hp + 1U, rb - 1U)) {
        setReject(out, RejectKind::kInvalidUri, "INVALID_IPV6_HOST");
        return OFSN_OK;
      }
      const std::size_t hLen = rb - 1U;
      for (std::size_t i = 0U; i < hLen; ++i) out->host[i] = asciiLower(hp[1U + i]);
      out->host[hLen] = '\0';
      out->hasHost = true;
      if (rb + 1U < hpLen) {
        if (hp[rb + 1U] != ':' || !parsePortStrict(hp + rb + 2U, hpLen - rb - 2U)) {
          setReject(out, RejectKind::kInvalidUri, "INVALID_PORT");
          return OFSN_OK;
        }
      }
    } else {
      std::size_t cPos = hpLen;
      for (std::size_t i = 0U; i < hpLen; ++i) {
        if (hp[i] == ':') {
          if (cPos != hpLen) {
            setReject(out, RejectKind::kInvalidUri, "INVALID_HOST_PORT");
            return OFSN_OK;
          }
          cPos = i;
        }
      }
      if (!isSafeHostChars(hp, cPos)) {
        setReject(out, RejectKind::kInvalidUri, "INVALID_HOST_SYNTAX");
        return OFSN_OK;
      }
      for (std::size_t i = 0U; i < cPos; ++i) out->host[i] = asciiLower(hp[i]);
      out->host[cPos] = '\0';
      out->hasHost = true;
      if (cPos < hpLen && !parsePortStrict(hp + cPos + 1U, hpLen - cPos - 1U)) {
        setReject(out, RejectKind::kInvalidUri, "INVALID_PORT");
        return OFSN_OK;
      }
    }
  } else {
    if (afterColon >= uLen) {
      setReject(out, RejectKind::kInvalidUri, "EMPTY_SCHEME_BODY");
      return OFSN_OK;
    }
  }

  // 若配置了 allowedHosts，要求 host 命中白名单。
  if (policy.hasAllowedHosts) {
    bool hostMatched = false;
    if (out->hasHost) {
      const std::size_t curHostLen = std::strlen(out->host);
      for (std::size_t i = 0U; i < policy.allowedHostCount; ++i) {
        const std::size_t allowLen = std::strlen(policy.allowedHosts[i]);
        if (asciiEqCI(out->host, curHostLen, policy.allowedHosts[i], allowLen)) {
          hostMatched = true;
          break;
        }
      }
    }
    if (!hostMatched) {
      setReject(out, RejectKind::kInvalidUri, "HOST_NOT_ALLOWED");
      return OFSN_OK;
    }
  }

  // 提取 path / query / fragment，并重建彻底剥离 user:pass@ 的 redactedUri。
  std::size_t queryPos = uLen;
  std::size_t fragPos = uLen;
  for (std::size_t i = pathStart; i < uLen; ++i) {
    if (uri[i] == '?' && queryPos == uLen && fragPos == uLen) queryPos = i;
    else if (uri[i] == '#' && fragPos == uLen) { fragPos = i; break; }
  }
  const std::size_t pathEnd = queryPos < fragPos ? queryPos : fragPos;
  const std::size_t pathLen = pathEnd > pathStart ? (pathEnd - pathStart) : 0U;
  const bool hasQuery = (queryPos < fragPos);
  const std::size_t queryLen = hasQuery ? (fragPos - queryPos - 1U) : 0U;

  const ofsn_status_t buildSt = ofsl::runtime::invokeWithExceptionStatus([&] {
    if (pathLen > 0U) {
      out->path.assign(uri + pathStart, pathLen);
      out->hasPath = true;
    }
    if (hasQuery) {
      out->query.assign(uri + queryPos + 1U, queryLen);
      out->hasQuery = true;
    }
    out->redactedUri.clear();
    out->redactedUri.append(out->scheme, colon);
    if (hasAuthority) {
      out->redactedUri.append("://", 3U);
      // 输出规范化后的 host 与可选端口（不含任何 user:pass@）。
      const char* hp = uri + hostPortStart;
      for (std::size_t i = 0U; i < hostPortLen; ++i) {
        const char ch = asciiLower(hp[i]);
        out->redactedUri.append(&ch, 1U);
      }
      if (pathEnd < uLen || pathLen > 0U) {
        out->redactedUri.append(uri + pathStart, uLen - pathStart);
      }
    } else {
      out->redactedUri.append(":", 1U);
      out->redactedUri.append(uri + afterColon, uLen - afterColon);
    }
  });
  if (buildSt != OFSN_OK) return buildSt;

  out->valid = true;
  out->rejectKind = RejectKind::kNone;
  out->rejectedReason = nullptr;
  return OFSN_OK;
}

}  // namespace

ofsn_status_t validateUri(
    const char* raw_uri,
    std::uint64_t raw_uri_len,
    const std::uint8_t* policy,
    std::uint64_t policy_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  if (out_len == nullptr || (out_buf == nullptr && out_cap != 0ULL)) return OFSN_ERR_NULL_PTR;
  if (raw_uri == nullptr && raw_uri_len != 0ULL) { *out_len = 0ULL; return OFSN_ERR_NULL_PTR; }
  if (policy == nullptr && policy_len != 0ULL) { *out_len = 0ULL; return OFSN_ERR_NULL_PTR; }

  ParsedPolicy parsedPolicy{};
  const ofsn_status_t polSt = decodePolicy(policy, policy_len, &parsedPolicy);
  if (polSt != OFSN_OK) { *out_len = 0ULL; return polSt; }

  ValidationOutcome outcome{};
  const ofsn_status_t valSt = validateUriInternal(raw_uri, raw_uri_len, parsedPolicy, &outcome);
  if (valSt != OFSN_OK) { *out_len = 0ULL; return valSt; }

  ofsn_status_t encodeSt = OFSN_OK;
  const ofsn_status_t exSt = ofsl::runtime::invokeWithExceptionStatus([&] {
    CanonicalJsonValue result = CanonicalJsonValue::emptyObject();
    result.setMember("host", outcome.valid && outcome.hasHost
                                 ? CanonicalJsonValue::text(outcome.host)
                                 : CanonicalJsonValue{});
    result.setMember("path", outcome.valid && outcome.hasPath
                                 ? CanonicalJsonValue::text(outcome.path.data(), outcome.path.size())
                                 : CanonicalJsonValue{});
    result.setMember("query", outcome.valid && outcome.hasQuery
                                  ? CanonicalJsonValue::text(outcome.query.data(), outcome.query.size())
                                  : CanonicalJsonValue{});
    result.setMember("redactedUri", outcome.valid
                                        ? CanonicalJsonValue::text(outcome.redactedUri.data(), outcome.redactedUri.size())
                                        : CanonicalJsonValue{});
    result.setMember("rejectedReason", !outcome.valid && outcome.rejectedReason != nullptr
                                           ? CanonicalJsonValue::text(outcome.rejectedReason)
                                           : CanonicalJsonValue{});
    result.setMember("scheme", outcome.hasScheme
                                   ? CanonicalJsonValue::text(outcome.scheme)
                                   : CanonicalJsonValue{});
    result.setMember("valid", CanonicalJsonValue::boolean(outcome.valid));

    TextStorage encoded;
    if (!ofsl::ofstd::tryEncodeCanonicalJsonText(
            result, encoded, JsonBudget{kHardMaxUriBytes * 2ULL + 4096ULL, kHardMaxUriBytes * 2ULL + 4096ULL, 16U, 1024U})) {
      encodeSt = OFSN_ERR_RESOURCE_EXHAUSTED;
      return;
    }
    encodeSt = copyBytesOut(encoded.data(), encoded.size(), out_buf, out_cap, out_len);
  });
  return exSt != OFSN_OK ? exSt : encodeSt;
}

ofsn_status_t openExternal(
    const ofsn_context_t* context,
    const char* raw_uri,
    std::uint64_t raw_uri_len,
    const std::uint8_t* policy,
    std::uint64_t policy_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  if (out_len == nullptr || (out_buf == nullptr && out_cap != 0ULL)) return OFSN_ERR_NULL_PTR;
  if (raw_uri == nullptr && raw_uri_len != 0ULL) { *out_len = 0ULL; return OFSN_ERR_NULL_PTR; }
  if (policy == nullptr && policy_len != 0ULL) { *out_len = 0ULL; return OFSN_ERR_NULL_PTR; }

  const ofsn_status_t authSt = verifyPermission(context, kPermDeeplinkOpen, kPermDeeplinkOpenLen);
  if (authSt != OFSN_OK) { *out_len = 0ULL; return authSt; }

  ParsedPolicy parsedPolicy{};
  const ofsn_status_t polSt = decodePolicy(policy, policy_len, &parsedPolicy);
  if (polSt != OFSN_OK) { *out_len = 0ULL; return polSt; }

  ValidationOutcome outcome{};
  const ofsn_status_t valSt = validateUriInternal(raw_uri, raw_uri_len, parsedPolicy, &outcome);
  if (valSt != OFSN_OK) { *out_len = 0ULL; return valSt; }

  if (!outcome.valid) {
    *out_len = 0ULL;
    return outcome.rejectKind == RejectKind::kSchemeDenied
               ? OFSN_APP_DEEPLINK_ERR_SCHEME_DENIED
               : OFSN_APP_DEEPLINK_ERR_INVALID_URI;
  }

  // 两阶段探长零副作用：先构造确定性结果 JSON 并核验输出缓冲容量，缓冲不足时直接返 BUFFER_TOO_SMALL，绝不提前唤起外部程序。
  TextStorage encoded;
  ofsn_status_t encodeSt = OFSN_OK;
  const ofsn_status_t exSt = ofsl::runtime::invokeWithExceptionStatus([&] {
    CanonicalJsonValue result = CanonicalJsonValue::emptyObject();
    result.setMember("opened", CanonicalJsonValue::boolean(true));
    result.setMember("redactedUri", CanonicalJsonValue::text(outcome.redactedUri.data(), outcome.redactedUri.size()));
    result.setMember("scheme", CanonicalJsonValue::text(outcome.scheme));

    if (!ofsl::ofstd::tryEncodeCanonicalJsonText(
            result, encoded, JsonBudget{kHardMaxUriBytes * 2ULL + 4096ULL, kHardMaxUriBytes * 2ULL + 4096ULL, 16U, 1024U})) {
      encodeSt = OFSN_ERR_RESOURCE_EXHAUSTED;
      return;
    }
  });
  if (exSt != OFSN_OK) { *out_len = 0ULL; return exSt; }
  if (encodeSt != OFSN_OK) { *out_len = 0ULL; return encodeSt; }

  const std::uint64_t needed = static_cast<std::uint64_t>(encoded.size());
  if (out_buf == nullptr || out_cap < needed) {
    *out_len = needed;
    return OFSN_ERR_BUFFER_TOO_SMALL;
  }

  // 仅在输出缓冲足够承接结果时，向宿主 PAL 传递经过白名单验证且剥离 user:pass@ 的 redactedUri 并执行一次外部打开。
  const ofsn_status_t palSt = ofsl::pal::app_deeplink::open_external_uri(
      outcome.redactedUri.data(), static_cast<std::uint64_t>(outcome.redactedUri.size()));
  if (palSt != OFSN_OK) {
    *out_len = 0ULL;
    return palSt;
  }

  if (encoded.size() > 0U) {
    std::memcpy(out_buf, encoded.data(), encoded.size());
  }
  *out_len = needed;
  return OFSN_OK;
}

ofsn_status_t getInitialLink(
    const ofsn_context_t* context,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  if (out_len == nullptr || (out_buf == nullptr && out_cap != 0ULL)) return OFSN_ERR_NULL_PTR;
  const ofsn_status_t authSt = verifyPermission(context, kPermDeeplinkRead, kPermDeeplinkReadLen);
  if (authSt != OFSN_OK) { *out_len = 0ULL; return authSt; }
  return ofsl::pal::app_deeplink::query_initial_link_json(out_buf, out_cap, out_len);
}

}  // namespace ofsl::app_deeplink
