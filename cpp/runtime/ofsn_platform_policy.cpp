// @aiep ofsl-platform-plan-0004-v2-15-app-capabilities#feature/plan0004-pal-security-impl
// platform 非文件 URI 受管授权校验与受控 Principal 身份视图实现（零 STL findings、零异常）。
#include "ofsn_policy_state.hpp"
#include "ofsn_authority_state.hpp"
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <limits>
#include <mutex>

namespace ofsl::runtime::policy {
namespace {

// 校验 platform URI 的 UTF-8 编码合法性，防止非法字节序列绕过分段校验。
bool isValidPlatformUtf8(const unsigned char* bytes, std::size_t length) noexcept {
  std::size_t index = 0;
  while (index < length) {
    const unsigned char b0 = bytes[index];
    if (b0 < 0x80U) {
      ++index;
      continue;
    }
    if (b0 >= 0xC2U && b0 <= 0xDFU) {
      if (index + 1 >= length) return false;
      const unsigned char b1 = bytes[index + 1];
      if ((b1 & 0xC0U) != 0x80U) return false;
      index += 2;
      continue;
    }
    if (b0 >= 0xE0U && b0 <= 0xEFU) {
      if (index + 2 >= length) return false;
      const unsigned char b1 = bytes[index + 1];
      const unsigned char b2 = bytes[index + 2];
      if ((b1 & 0xC0U) != 0x80U || (b2 & 0xC0U) != 0x80U) return false;
      if (b0 == 0xE0U && b1 < 0xA0U) return false;
      if (b0 == 0xEDU && b1 > 0x9FU) return false;
      index += 3;
      continue;
    }
    if (b0 >= 0xF0U && b0 <= 0xF4U) {
      if (index + 3 >= length) return false;
      const unsigned char b1 = bytes[index + 1];
      const unsigned char b2 = bytes[index + 2];
      const unsigned char b3 = bytes[index + 3];
      if ((b1 & 0xC0U) != 0x80U || (b2 & 0xC0U) != 0x80U || (b3 & 0xC0U) != 0x80U) return false;
      if (b0 == 0xF0U && b1 < 0x90U) return false;
      if (b0 == 0xF4U && b1 > 0x8FU) return false;
      index += 4;
      continue;
    }
    return false;
  }
  return true;
}

// 校验 platform 非文件 URI 主体分段：拒绝控制字符、查询/片段/百分号编码、空段与 "."/".."。
bool validatePlatformUriBody(const char* uri, std::size_t uriLen, std::size_t bodyStart,
    std::size_t* outSegmentCount, std::size_t* outLastSegStart,
    std::size_t* outLastSegLen, std::size_t* outMaxSegLen) noexcept {
  if (uri == nullptr || bodyStart >= uriLen || uriLen > 16384) return false;
  if (!isValidPlatformUtf8(reinterpret_cast<const unsigned char*>(uri), uriLen)) return false;
  for (std::size_t i = bodyStart; i < uriLen; ++i) {
    const auto c = static_cast<unsigned char>(uri[i]);
    if (c <= 0x20U || c == 0x7FU || c == '\\' || c == '?' || c == '#' || c == ':' || c == '%') {
      return false;
    }
  }
  std::size_t segmentCount = 0;
  std::size_t segStart = bodyStart;
  std::size_t lastSegStart = bodyStart;
  std::size_t lastSegLen = 0;
  std::size_t maxSegLen = 0;
  for (std::size_t i = bodyStart; i <= uriLen; ++i) {
    if (i != uriLen && uri[i] != '/') continue;
    const std::size_t segLen = i - segStart;
    if (segLen == 0) return false;
    if ((segLen == 1 && uri[segStart] == '.')
        || (segLen == 2 && uri[segStart] == '.' && uri[segStart + 1] == '.')) {
      return false;
    }
    ++segmentCount;
    lastSegStart = segStart;
    lastSegLen = segLen;
    if (segLen > maxSegLen) maxSegLen = segLen;
    segStart = i + 1;
  }
  *outSegmentCount = segmentCount;
  *outLastSegStart = lastSegStart;
  *outLastSegLen = lastSegLen;
  *outMaxSegLen = maxSegLen;
  return segmentCount > 0;
}

// 精确比较定长 ASCII 字符串。
bool asciiEqualExact(const char* value, std::size_t valueLen, const char* expected) noexcept {
  const std::size_t expectedLen = std::strlen(expected);
  return valueLen == expectedLen && std::memcmp(value, expected, expectedLen) == 0;
}

// 大小写不敏感前缀校验，要求变量名严格长于前缀。
bool asciiStartsWithIgnoreCase(const char* value, std::size_t valueLen, const char* upperPrefix) noexcept {
  const std::size_t prefixLen = std::strlen(upperPrefix);
  if (valueLen <= prefixLen) return false;
  for (std::size_t i = 0; i < prefixLen; ++i) {
    char c = value[i];
    if (c >= 'a' && c <= 'z') c = static_cast<char>(c - ('a' - 'A'));
    if (c != upperPrefix[i]) return false;
  }
  return true;
}

// 大小写不敏感子串匹配，用于拦截环境变量名中的高危凭据关键词。
bool containsAsciiIgnoreCase(const char* value, std::size_t valueLen, const char* upperNeedle) noexcept {
  const std::size_t needleLen = std::strlen(upperNeedle);
  if (needleLen == 0 || valueLen < needleLen) return false;
  for (std::size_t i = 0; i <= valueLen - needleLen; ++i) {
    bool matched = true;
    for (std::size_t j = 0; j < needleLen; ++j) {
      char c = value[i + j];
      if (c >= 'a' && c <= 'z') c = static_cast<char>(c - ('a' - 'A'));
      if (c != upperNeedle[j]) {
        matched = false;
        break;
      }
    }
    if (matched) return true;
  }
  return false;
}

// 拒绝包含凭据/密钥关键词的环境变量名，防止 APP_SECRET/APP_TOKEN/APP_KEY 等经前缀白名单泄漏。
bool hasSensitiveEnvKeyword(const char* name, std::size_t len) noexcept {
  static constexpr const char* kSensitiveSubstrings[] = {
      "SECRET", "TOKEN", "PASSWORD", "PASSWD", "KEY",
      "CREDENTIAL", "AUTH", "COOKIE", "PRIVATE",
  };
  for (const char* kw : kSensitiveSubstrings) {
    if (containsAsciiIgnoreCase(name, len, kw)) return true;
  }
  return false;
}

// 校验环境变量名分段字符合法性（[A-Za-z_][A-Za-z0-9_]*，<= 256B）。
bool isValidEnvSegmentChars(const char* name, std::size_t len) noexcept {
  if (name == nullptr || len == 0 || len > 256) return false;
  const auto first = static_cast<unsigned char>(name[0]);
  const bool firstOk = (first >= 'A' && first <= 'Z') || (first >= 'a' && first <= 'z') || first == '_';
  if (!firstOk) return false;
  for (std::size_t i = 1; i < len; ++i) {
    const auto c = static_cast<unsigned char>(name[i]);
    const bool ok = (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z')
        || (c >= '0' && c <= '9') || c == '_';
    if (!ok) return false;
  }
  return true;
}

// 判断环境变量名是否属于受控白名单（同步与 environment_appdir_core.cpp 保持完全一致）。
bool isAllowedEnvironmentName(const char* name, std::size_t len) noexcept {
  if (!isValidEnvSegmentChars(name, len)) return false;
  if (hasSensitiveEnvKeyword(name, len)) return false;
#if defined(_WIN32)
  // Windows 环境变量名不区分大小写；受管 URI 强制全大写规范形式，防止小写别名绕过 deny 规则。
  for (std::size_t i = 0; i < len; ++i) {
    if (name[i] >= 'a' && name[i] <= 'z') return false;
  }
#endif
  if (asciiStartsWithIgnoreCase(name, len, "OFSL_APP_")
      || asciiStartsWithIgnoreCase(name, len, "OPENFSN_APP_")
      || asciiStartsWithIgnoreCase(name, len, "APP_")) {
    return true;
  }
  return asciiEqualExact(name, len, "TZ")
      || asciiEqualExact(name, len, "LANG")
      || asciiEqualExact(name, len, "LC_ALL")
      || asciiEqualExact(name, len, "NO_COLOR")
      || asciiEqualExact(name, len, "NODE_ENV")
      || asciiEqualExact(name, len, "OFSL_ENV");
}

// 校验非文件 URI 主体首段必须为唯一受管命名空间 "ofsl"。
bool hasOfslRootSegment(const char* uri, std::size_t uriLen, std::size_t bodyStart) noexcept {
  if (bodyStart + 4 > uriLen || std::memcmp(uri + bodyStart, "ofsl", 4) != 0) return false;
  return bodyStart + 4 == uriLen || uri[bodyStart + 4] == '/';
}

// 校验 platform 非文件 URI（env://ofsl、secret://ofsl、shell://ofsl）是否符合动作白名单与分段约束。
// allowRootOnly=true 仅用于策略根/Grant 选择器；运行期操作校验必须传 false 强制要求精确叶子段。
bool platformManagedUriAllowedImpl(
    const char* action,
    const char* uri,
    std::size_t uriLen,
    bool allowRootOnly) noexcept {
  if (action == nullptr || uri == nullptr || uriLen == 0 || uriLen > 16384) return false;
  std::size_t segmentCount = 0;
  std::size_t lastSegStart = 0;
  std::size_t lastSegLen = 0;
  std::size_t maxSegLen = 0;

  if (std::strcmp(action, "platform.environment.variable.read") == 0) {
    if (uriLen <= 6 || std::memcmp(uri, "env://", 6) != 0) return false;
    if (!hasOfslRootSegment(uri, uriLen, 6)) return false;
    if (!validatePlatformUriBody(uri, uriLen, 6, &segmentCount, &lastSegStart, &lastSegLen, &maxSegLen)) {
      return false;
    }
    const char* seg = uri + lastSegStart;
    if (segmentCount == 1) return allowRootOnly;
    if (segmentCount != 2) return false;
    return isAllowedEnvironmentName(seg, lastSegLen);
  }

  if (std::strcmp(action, "secret_store.secret.read") == 0 || std::strcmp(action, "secret_store.secret.write") == 0) {
    if (uriLen <= 9 || std::memcmp(uri, "secret://", 9) != 0) return false;
    if (!hasOfslRootSegment(uri, uriLen, 9)) return false;
    if (!validatePlatformUriBody(uri, uriLen, 9, &segmentCount, &lastSegStart, &lastSegLen, &maxSegLen)) {
      return false;
    }
    if (maxSegLen > 256) return false;
    if (segmentCount == 1) return allowRootOnly;
    return segmentCount == 3;
  }

  if (std::strcmp(action, "app_shell.shell.open") == 0) {
    if (uriLen <= 8 || std::memcmp(uri, "shell://", 8) != 0) return false;
    if (!hasOfslRootSegment(uri, uriLen, 8)) return false;
    if (!validatePlatformUriBody(uri, uriLen, 8, &segmentCount, &lastSegStart, &lastSegLen, &maxSegLen)) {
      return false;
    }
    const char* seg = uri + lastSegStart;
    if (segmentCount == 1) return allowRootOnly;
    if (segmentCount != 2) return false;
    return asciiEqualExact(seg, lastSegLen, "https")
        || asciiEqualExact(seg, lastSegLen, "http")
        || asciiEqualExact(seg, lastSegLen, "mailto");
  }

  return false;
}

}  // namespace

bool platformManagedUriAllowed(const char* action, const char* uri, std::size_t uriLen) noexcept;

// 严格校验 platform 非文件受管根 URI，仅允许无尾斜杠、无查询片段的固定 3 个受控根。
bool isPlatformManagedRootUri(const char* uri, std::size_t uriLen) noexcept {
  if (uri == nullptr || uriLen == 0) return false;
  return asciiEqualExact(uri, uriLen, "env://ofsl")
      || asciiEqualExact(uri, uriLen, "secret://ofsl")
      || asciiEqualExact(uri, uriLen, "shell://ofsl");
}

// 策略根配置与 Grant 选择器使用的 platform 非文件 URI 校验（允许根级子树）。
bool platformManagedUriAllowed(const char* action, const char* uri, std::size_t uriLen) noexcept {
  return platformManagedUriAllowedImpl(action, uri, uriLen, true);
}

}  // namespace ofsl::runtime::policy

namespace ofsl::runtime {

// 读取受控 Principal 身份只读视图；任何非 managed_r1、已撤销、过期或空上下文均 fail-closed。
ofsn_status_t borrowVerifiedPrincipalIdentity(
    const ofsn_context_t* context,
    VerifiedPrincipalIdentityView* outIdentity) noexcept {
  if (outIdentity == nullptr) return OFSN_ERR_NULL_PTR;
  *outIdentity = VerifiedPrincipalIdentityView{};
  if (context == nullptr) return OFSN_ERR_PERMISSION_DENIED;
  if (authorityCallbackActive) return OFSN_ERR_BUSY;
  const auto binding = std::dynamic_pointer_cast<VerifiedContextBinding>(
      borrowContextPermissionBinding(context));
  if (!binding) return OFSN_ERR_PERMISSION_DENIED;

  std::lock_guard<std::mutex> lock(authorityRegistry().mutex);
  const auto owner = binding->owner.lock();
  const auto authority = owner ? owner->authority.lock() : nullptr;
  if (!binding->alive || !ownerCurrent(owner) || !authority || !authority->managed
      || !binding->grant || binding->grant->owner.lock() != owner
      || binding->grant->instance != owner->instance
      || binding->grant->incarnation != owner->incarnation
      || !grantCurrent(*binding->grant, binding->generation)
      || !owner->principal) {
    return OFSN_ERR_PERMISSION_DENIED;
  }

  const auto& p = *owner->principal;
  outIdentity->issuer = p.issuer.data();
  outIdentity->issuerLen = static_cast<std::uint64_t>(p.issuer.size());
  outIdentity->audience = p.audience.data();
  outIdentity->audienceLen = static_cast<std::uint64_t>(p.audience.size());
  outIdentity->applicationId = p.applicationId.data();
  outIdentity->applicationIdLen = static_cast<std::uint64_t>(p.applicationId.size());
  outIdentity->subjectId = p.subjectId.data();
  outIdentity->subjectIdLen = static_cast<std::uint64_t>(p.subjectId.size());
  outIdentity->hasTenant = !p.nullTenant;
  if (!p.nullTenant) {
    outIdentity->tenantId = p.tenantId.data();
    outIdentity->tenantIdLen = static_cast<std::uint64_t>(p.tenantId.size());
  }
  outIdentity->sessionId = p.sessionId.data();
  outIdentity->sessionIdLen = static_cast<std::uint64_t>(p.sessionId.size());
  outIdentity->keepAlive = owner->principal;
  return OFSN_OK;
}

// 判断 context 是否绑定了 managed_r1 VerifiedContextBinding；即使已撤销、过期或处于重入状态仍返回 true，避免回退 legacy_literal。
bool isManagedVerifiedContext(const ofsn_context_t* context) noexcept {
  if (context == nullptr) return false;
  const auto binding = std::dynamic_pointer_cast<VerifiedContextBinding>(
      borrowContextPermissionBinding(context, true));
  return binding != nullptr;
}

// 校验 platform 非文件 URI 受管操作的上下文、权限、根覆盖与 TTL，并在通过后记录审计。
ofsn_status_t verifyPlatformManagedOperation(
    const ofsn_context_t* context,
    const char* action,
    std::uint64_t actionLen,
    const char* resourceUri,
    std::uint64_t resourceUriLen) noexcept {
  if (authorityCallbackActive) return OFSN_ERR_BUSY;
  if (action == nullptr || actionLen == 0 || resourceUri == nullptr || resourceUriLen == 0) {
    return OFSN_ERR_INVALID_ARG;
  }
  if (actionLen > 64 || resourceUriLen > 16384) {
    return OFSN_ERR_INVALID_ARG;
  }
  char actionBuf[65]{};
  for (std::uint64_t i = 0; i < actionLen; ++i) {
    if (action[i] == '\0') return OFSN_ERR_INVALID_ARG;
    actionBuf[i] = action[i];
  }
  actionBuf[actionLen] = '\0';

  if (!policy::platformManagedUriAllowedImpl(
          actionBuf, resourceUri, static_cast<std::size_t>(resourceUriLen), false)) {
    return OFSN_ERR_PERMISSION_DENIED;
  }
  if (context == nullptr) return OFSN_ERR_PERMISSION_DENIED;
  const auto binding = std::dynamic_pointer_cast<VerifiedContextBinding>(
      borrowContextPermissionBinding(context));
  if (!binding) return OFSN_ERR_PERMISSION_DENIED;

  policy::AuditDrain auditDrain;
  std::lock_guard<std::mutex> lock(authorityRegistry().mutex);
  const auto owner = binding->owner.lock();
  const auto status = bindingCurrent(
      owner,
      binding,
      {resourceUri, static_cast<std::size_t>(resourceUriLen)},
      {actionBuf, static_cast<std::size_t>(actionLen)});
  if (status != OFSN_OK) return status;

  const auto authority = owner->authority.lock();
  if (!authority || !authority->managed || !owner->principal || !binding->grant->sources) {
    return OFSN_ERR_PERMISSION_DENIED;
  }
  auto& managed = *authority->managed;
  if (!policy::managedCurrent(*binding->grant)) {
    return OFSN_ERR_PERMISSION_DENIED;
  }

  bool rootCovered = false;
  for (const auto& root : managed.roots) {
    if (root.resourceDomain != owner->domain || root.rootId != binding->grant->sources->rootId) {
      continue;
    }
    const auto rLen = static_cast<std::uint64_t>(root.uri.size());
    if (rLen == resourceUriLen
        && std::memcmp(root.uri.data(), resourceUri, static_cast<std::size_t>(rLen)) == 0) {
      rootCovered = true;
      break;
    }
    if (root.subtree && resourceUriLen > rLen
        && std::memcmp(root.uri.data(), resourceUri, static_cast<std::size_t>(rLen)) == 0
        && resourceUri[rLen] == '/') {
      rootCovered = true;
      break;
    }
  }
  if (!rootCovered) return OFSN_ERR_PERMISSION_DENIED;

  if (managed.auditUsed >= managed.limits.auditSlotsPerAuthority
      || managed.auditSequence == (std::numeric_limits<std::uint64_t>::max)()) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  }
  if (managed.auditRecords.empty()) {
    const auto resizeStatus = invokeWithExceptionStatus([&]() {
      managed.auditRecords.resize(static_cast<std::size_t>(managed.limits.auditSlotsPerAuthority));
    });
    if (resizeStatus != OFSN_OK) return resizeStatus;
  }
  if (managed.auditUsed >= managed.auditRecords.size()) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  }

  policy::recordAudit(
      managed,
      "platform-operation",
      owner.get(),
      binding->grant.get(),
      {actionBuf, static_cast<std::size_t>(actionLen)},
      OFSN_OK,
      0);
  return OFSN_OK;
}

}  // namespace ofsl::runtime
