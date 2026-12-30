// @aiep ofsl-plan-0005-filesystem-original-chain-cross-platform#feature/filesystem-security
#ifndef OFSN_AUTHORITY_STATE_HPP
#define OFSN_AUTHORITY_STATE_HPP
#include "ofsn_authority_internal.hpp"
#include "ofsn_context_internal.hpp"
#include "ofsn_exception_status.h"
#include "ofsn_policy_state.hpp"
#include <condition_variable>
#include <mutex>
#include <string>
#include <unordered_map>
#include <vector>

namespace ofsl::runtime {

struct AuthorityState;
struct OwnerState;
struct GrantState;

struct VerifiedContextBinding final : ContextPermissionBinding {
  std::weak_ptr<OwnerState> owner;
  std::shared_ptr<GrantState> grant;
  uint64_t generation = 0;
  bool alive = true;
  ofsn_context_t* proxy = nullptr;
  ofsn_status_t hasPermission(std::string_view scope, int32_t* allowed) const noexcept override;
  ofsn_status_t checkRoute(uint32_t route) const noexcept override;
  ofsn_status_t verifyCondition(std::string_view condition, int32_t* satisfied) const noexcept override;
};

struct AuthorityState final {
  std::string token;
  uint64_t instance = 0;
  bool closing = false;
  bool alive = true;
  std::vector<std::shared_ptr<OwnerState>> owners;
  std::shared_ptr<policy::ManagedState> managed;
  std::shared_ptr<pal::filesystem::Provider> fileProvider;
  std::shared_ptr<void> hostLifecycle;
};

struct OwnerState final {
  std::string token;
  std::weak_ptr<AuthorityState> authority;
  uint64_t instance = 0;
  uint64_t incarnation = 0;
  std::string subject;
  std::string domain;
  uint64_t maximumContexts = 0;
  uint64_t issuedContexts = 0;
  uint64_t tickets = 0;
  uint64_t reservations = 0;
  bool closing = false;
  bool alive = true;
  std::vector<std::shared_ptr<GrantState>> grants;
  std::vector<std::shared_ptr<VerifiedContextBinding>> contexts;
  std::vector<std::shared_ptr<ResourceState>> resources;
  std::shared_ptr<const policy::Principal> principal;
};

struct GrantState final {
  uint64_t auditAlias = 0;
  std::string token;
  std::weak_ptr<OwnerState> owner;
  uint64_t instance = 0;
  uint64_t incarnation = 0;
  uint64_t generation = 1;
  uint64_t expiry = 0;
  std::string uri;
  int32_t scopeKind = 0;
  std::vector<std::string> scopes;
  bool alive = true;
  std::shared_ptr<const policy::GrantSources> sources;
};

struct ResourceState final {
  uint64_t auditAlias = 0;
  std::weak_ptr<OwnerState> owner;
  std::string token;
  bool alive = true;
  bool reserved = true;
  bool closing = false;
  void* payload = nullptr;
  ResourceCleanup cleanup = nullptr;
  ResourceKind kind = ResourceKind::Untyped;
  std::string canonicalURI, rootId;
  uint64_t payloadBytes = 0;
  const void* identity = nullptr;
  std::shared_ptr<VerifiedContextBinding> creationBinding;
};

struct OperationState final {
  std::shared_ptr<OwnerState> owner;
  std::shared_ptr<VerifiedContextBinding> binding;
  std::string uri;
  std::string scope;
  std::vector<std::string> additionalScopes;
  bool pending = true;
  std::shared_ptr<ResourceState> resource;
  ResourceKind resourceKind = ResourceKind::Untyped;
  const void* resourceIdentity = nullptr;
};

enum class TokenKind { Authority, Owner, Grant, Resource };
struct ActiveToken final {
  TokenKind kind;
  std::shared_ptr<AuthorityState> authority;
  std::shared_ptr<OwnerState> owner;
  std::shared_ptr<GrantState> grant;
  std::shared_ptr<ResourceState> resource;
};

// 唯一活动token表与仲裁锁；不复制scope或撤销策略到其他registry。
struct AuthorityRegistry final {
  std::mutex mutex;
  std::condition_variable changed;
  uint64_t nextIdentity = 1;
  uint64_t policyPreparationBytes = 0;
  uint64_t preparingAuthorities = 0;
  std::unordered_map<std::string, ActiveToken> tokens;
};

AuthorityRegistry& authorityRegistry() noexcept;
extern thread_local bool authorityCallbackActive;
struct CallbackFence final {
  CallbackFence() noexcept { authorityCallbackActive = true; }
  ~CallbackFence() { authorityCallbackActive = false; }
};

ofsn_status_t tokenShape(const uint8_t* bytes, uint64_t length) noexcept;
bool zeroToken(const uint8_t* bytes) noexcept;
std::string tokenKey(const uint8_t* bytes);
ofsn_status_t freshToken(std::string* token) noexcept;
ofsn_status_t outputTokenShape(uint8_t* out, uint64_t capacity, uint64_t* length) noexcept;
void publishToken(const std::string& token, uint8_t* out, uint64_t* length) noexcept;
bool validIdentityText(const char* text, uint64_t length) noexcept;
bool canonicalResourceURI(std::string_view uri) noexcept;
bool scopeAllowed(const GrantState& grant, std::string_view scope) noexcept;
bool uriAllowed(const GrantState& grant, std::string_view uri) noexcept;
bool grantCurrent(const GrantState& grant, uint64_t generation) noexcept;
bool ownerCurrent(const std::shared_ptr<OwnerState>& owner) noexcept;
std::shared_ptr<AuthorityState> findAuthority(const uint8_t* token);
std::shared_ptr<OwnerState> findOwner(const uint8_t* token);
std::shared_ptr<GrantState> findGrant(const uint8_t* token);
std::shared_ptr<ResourceState> findResource(const uint8_t* token);
ofsn_status_t bindingCurrent(const std::shared_ptr<OwnerState>& owner,
    const std::shared_ptr<VerifiedContextBinding>& binding,
    std::string_view uri, std::string_view scope) noexcept;
ofsn_status_t bindingCurrent(const std::shared_ptr<OwnerState>& owner,
    const std::shared_ptr<VerifiedContextBinding>& binding,
    std::string_view uri, std::string_view scope, const std::vector<std::string>& additionalScopes) noexcept;
void deactivateOwner(const std::shared_ptr<OwnerState>& owner) noexcept;
void deactivateGrant(const std::shared_ptr<GrantState>& grant) noexcept;
void retireOwner(std::shared_ptr<OwnerState> owner) noexcept;
void releaseResource(const std::shared_ptr<ResourceState>& resource) noexcept;

}  // namespace ofsl::runtime
#endif
