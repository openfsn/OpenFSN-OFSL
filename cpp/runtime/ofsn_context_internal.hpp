// @aiep ofsl-plan-0005-filesystem-original-chain-cross-platform#feature/filesystem-security
#ifndef OPENFSN_OFSL_CPP_RUNTIME_OFSN_CONTEXT_INTERNAL_HPP_
#define OPENFSN_OFSL_CPP_RUNTIME_OFSN_CONTEXT_INTERNAL_HPP_

// 仅供 Runtime/PAL 私有衔接；不得从公开 C ABI、SDK 或 IDL 暴露 context 身份。

#include "ofsn_context.h"

#include <atomic>
#include <memory>
#include <mutex>
#include <string_view>
#include <string>
#include <vector>

namespace ofsl::runtime {

class ContextPermissionBinding {
public:
  virtual ~ContextPermissionBinding() = default;
  virtual ofsn_status_t hasPermission(std::string_view scope, int32_t* allowed) const noexcept = 0;
  virtual ofsn_status_t checkRoute(uint32_t) const noexcept { return OFSN_ERR_PERMISSION_DENIED; }
  virtual ofsn_status_t verifyCondition(std::string_view, int32_t*) const noexcept { return OFSN_ERR_PERMISSION_DENIED; }
};

ofsn_status_t parseContextPermissions(const uint8_t* json, uint64_t length,
    std::vector<std::string>* permissions) noexcept;
ofsn_status_t createVerifiedContext(std::shared_ptr<ContextPermissionBinding> binding,
    ofsn_context_t** outContext) noexcept;
std::shared_ptr<ContextPermissionBinding> borrowContextPermissionBinding(
    const ofsn_context_t* context, bool includeInactive = false) noexcept;
void deactivateVerifiedContext(const ofsn_context_t* context) noexcept;
void releaseVerifiedContext(const ofsn_context_t* context) noexcept;

struct ContextCacheIdentity;

class ContextLease final {
public:
  using MaterialCopy = ofsn_status_t (*)(void*, const std::uint8_t*, std::uint64_t) noexcept;

  // 转换发生在借出 Context 的模块，所属 Runtime 校验并持有对象。
  ContextLease(const ofsn_context_t* context);
  [[nodiscard]] explicit operator bool() const noexcept;
  [[nodiscard]] ofsn_status_t hasPermission(
      std::string_view scope, std::int32_t* allowed) const noexcept;
  [[nodiscard]] std::shared_ptr<const ContextCacheIdentity> cacheIdentity() const noexcept;
  [[nodiscard]] ofsn_status_t resolveTLSMaterial(
      std::string_view reference, std::uint32_t purpose, std::uint64_t maximumBytes,
      MaterialCopy copy, void* destination) const noexcept;

private:
  struct State;
  struct OwnedState;
  std::shared_ptr<const State> state_;
};

using ContextCacheInvalidationCallback = void (*)(
    void*, const ContextCacheIdentity*) noexcept;

struct ContextCacheInvalidationState final {
  std::mutex mutex;
  void* owner = nullptr;
  ContextCacheInvalidationCallback callback = nullptr;
};

struct ContextCacheIdentity final {
  mutable std::mutex invalidationMutex;
  mutable std::weak_ptr<ContextCacheInvalidationState> invalidationState;
  mutable std::atomic<bool> alive{true};
};

[[nodiscard]] std::shared_ptr<const ContextCacheIdentity> borrowContextCacheIdentity(
    const ofsn_context_t* context) noexcept;

void bindContextCacheInvalidation(
    const std::shared_ptr<const ContextCacheIdentity>& identity,
    const std::shared_ptr<ContextCacheInvalidationState>& state) noexcept;

void invalidateContextCacheIdentity(
    const std::shared_ptr<const ContextCacheIdentity>& identity) noexcept;

[[nodiscard]] bool contextCacheIdentityAlive(
    const std::shared_ptr<const ContextCacheIdentity>& identity) noexcept;

[[nodiscard]] ofsn_status_t resolveContextTLSMaterial(
    const ofsn_context_t* context,
    std::string_view reference,
    std::uint32_t purpose,
    std::uint64_t maximumBytes,
    std::vector<std::uint8_t>* outMaterial) noexcept;

// 受控 Principal 身份只读视图（仅限 Runtime/Core 内部安全隔离，不得暴露给公开 C ABI/SDK）。
struct VerifiedPrincipalIdentityView final {
  const char* issuer = nullptr;
  std::uint64_t issuerLen = 0;
  const char* audience = nullptr;
  std::uint64_t audienceLen = 0;
  const char* applicationId = nullptr;
  std::uint64_t applicationIdLen = 0;
  const char* subjectId = nullptr;
  std::uint64_t subjectIdLen = 0;
  const char* tenantId = nullptr;
  std::uint64_t tenantIdLen = 0;
  bool hasTenant = false;
  const char* sessionId = nullptr;
  std::uint64_t sessionIdLen = 0;
  std::shared_ptr<const void> keepAlive;
};

// 仅对活跃且绑定 managed_r1 Verified Principal 的 context 返回 OFSN_OK；
// 对 nullptr、legacy_literal 或已撤销/过期/无 principal 的 context 严格 fail-closed 返回 OFSN_ERR_PERMISSION_DENIED。
[[nodiscard]] ofsn_status_t borrowVerifiedPrincipalIdentity(
    const ofsn_context_t* context,
    VerifiedPrincipalIdentityView* outIdentity) noexcept;

}  // namespace ofsl::runtime

#endif  // OPENFSN_OFSL_CPP_RUNTIME_OFSN_CONTEXT_INTERNAL_HPP_
