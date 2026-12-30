// @aiep ofsl-plan-0005-filesystem-original-chain-cross-platform#feature/filesystem-security
#include "ofsn_authority_state.hpp"
#include "ofsn_random.h"
#include "ofsn_utf8.h"
#include <algorithm>
#include <chrono>
#include <cstring>
#include <limits>

namespace ofsl::runtime {

thread_local bool authorityCallbackActive = false;

AuthorityRegistry& authorityRegistry() noexcept {
  static AuthorityRegistry registry;
  return registry;
}

ofsn_status_t tokenShape(const uint8_t* bytes, uint64_t length) noexcept {
  if (bytes == nullptr) return OFSN_ERR_NULL_PTR;
  return length == OFSN_AUTHORITY_TOKEN_BYTES ? OFSN_OK : OFSN_ERR_INVALID_ARG;
}

bool zeroToken(const uint8_t* bytes) noexcept {
  uint8_t combined = 0;
  for (size_t i = 0; i < OFSN_AUTHORITY_TOKEN_BYTES; ++i) combined |= bytes[i];
  return combined == 0;
}

std::string tokenKey(const uint8_t* bytes) {
  return std::string(reinterpret_cast<const char*>(bytes), OFSN_AUTHORITY_TOKEN_BYTES);
}

ofsn_status_t freshToken(std::string* token) noexcept {
  try {
    for (unsigned attempt = 0; attempt < 16; ++attempt) {
      uint8_t bytes[OFSN_AUTHORITY_TOKEN_BYTES];
      const auto status = ofsn_random_fill(bytes, sizeof(bytes));
      if (status != OFSN_OK) return status;
      if (zeroToken(bytes)) continue;
      auto candidate = tokenKey(bytes);
      if (authorityRegistry().tokens.find(candidate) != authorityRegistry().tokens.end()) continue;
      *token = std::move(candidate);
      return OFSN_OK;
    }
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (...) { return statusFromException(std::current_exception()); }
}

ofsn_status_t outputTokenShape(uint8_t* out, uint64_t capacity, uint64_t* length) noexcept {
  if (length == nullptr) return OFSN_ERR_NULL_PTR;
  if (capacity < OFSN_AUTHORITY_TOKEN_BYTES) {
    *length = OFSN_AUTHORITY_TOKEN_BYTES;
    return OFSN_ERR_BUFFER_TOO_SMALL;
  }
  return out == nullptr ? OFSN_ERR_NULL_PTR : OFSN_OK;
}

void publishToken(const std::string& token, uint8_t* out, uint64_t* length) noexcept {
  std::memcpy(out, token.data(), OFSN_AUTHORITY_TOKEN_BYTES);
  *length = OFSN_AUTHORITY_TOKEN_BYTES;
}

bool validIdentityText(const char* text, uint64_t length) noexcept {
  if (text == nullptr || length == 0 || length > 4096) return false;
  const auto* bytes = reinterpret_cast<const uint8_t*>(text);
  if (!is_valid_utf8(bytes, length)) return false;
  for (uint64_t i = 0; i < length; ++i) {
    if (bytes[i] < 0x20 || bytes[i] == 0x7f) return false;
  }
  return true;
}

bool canonicalResourceURI(std::string_view uri) noexcept {
  if (uri.empty() || uri.size() > 16384 || !is_valid_utf8(
          reinterpret_cast<const uint8_t*>(uri.data()), uri.size())) return false;
  const auto colon = uri.find(':');
  if (colon == std::string_view::npos || colon < 2 || colon + 3 >= uri.size()
      || uri.substr(colon + 1, 2) != "//") return false;
  if (uri[0] < 'a' || uri[0] > 'z') return false;
  for (size_t i = 1; i < colon; ++i) {
    const auto c = uri[i];
    if (!((c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '+' || c == '-' || c == '.')) return false;
  }
  // 沿既有受管URI的字面规则拒绝编码别名；模块仍负责自己的scheme和Provider边界。
  for (size_t i = colon + 3; i < uri.size(); ++i) {
    const auto c = static_cast<unsigned char>(uri[i]);
    if (c <= 0x20 || c == 0x7f || c == '\\' || c == '?' || c == '#' || c == ':' || c == '%') return false;
  }
  size_t start = colon + 3;
  for (size_t i = start; i <= uri.size(); ++i) {
    if (i != uri.size() && uri[i] != '/') continue;
    const auto part = uri.substr(start, i - start);
    if (part.empty() || part == "." || part == "..") return false;
    start = i + 1;
  }
  return true;
}

bool scopeAllowed(const GrantState& grant, std::string_view scope) noexcept {
  return std::any_of(grant.scopes.begin(), grant.scopes.end(), [scope](const auto& allowed) {
    return allowed == scope;
  });
}

bool uriAllowed(const GrantState& grant, std::string_view uri) noexcept {
  if (uri == grant.uri) return true;
  if (grant.scopeKind != OFSN_GRANT_SCOPE_SUBTREE || uri.size() <= grant.uri.size()
      || uri.compare(0, grant.uri.size(), grant.uri) != 0) return false;
  return grant.uri.back() == '/' || uri[grant.uri.size()] == '/';
}

bool grantCurrent(const GrantState& grant, uint64_t generation) noexcept {
  if (!grant.alive || grant.generation != generation) return false;
  const auto owner = grant.owner.lock();
  const auto authority = owner ? owner->authority.lock() : nullptr;
  if (authority && authority->managed && !policy::managedCurrent(grant)) return false;
  const auto now = std::chrono::duration_cast<std::chrono::milliseconds>(
      std::chrono::system_clock::now().time_since_epoch()).count();
  return grant.expiry == 0 || (now >= 0 && grant.expiry > static_cast<uint64_t>(now));
}

bool ownerCurrent(const std::shared_ptr<OwnerState>& owner) noexcept {
  if (!owner || !owner->alive || owner->closing) return false;
  const auto authority = owner->authority.lock();
  return authority && authority->alive && !authority->closing && authority->instance == owner->instance;
}

std::shared_ptr<AuthorityState> findAuthority(const uint8_t* token) {
  const auto found = authorityRegistry().tokens.find(tokenKey(token));
  return found != authorityRegistry().tokens.end() && found->second.kind == TokenKind::Authority
      ? found->second.authority : nullptr;
}
std::shared_ptr<OwnerState> findOwner(const uint8_t* token) {
  const auto found = authorityRegistry().tokens.find(tokenKey(token));
  return found != authorityRegistry().tokens.end() && found->second.kind == TokenKind::Owner
      ? found->second.owner : nullptr;
}
std::shared_ptr<GrantState> findGrant(const uint8_t* token) {
  const auto found = authorityRegistry().tokens.find(tokenKey(token));
  return found != authorityRegistry().tokens.end() && found->second.kind == TokenKind::Grant
      ? found->second.grant : nullptr;
}
std::shared_ptr<ResourceState> findResource(const uint8_t* token) {
  const auto found = authorityRegistry().tokens.find(tokenKey(token));
  return found != authorityRegistry().tokens.end() && found->second.kind == TokenKind::Resource
      && found->second.resource && !found->second.resource->reserved
      ? found->second.resource : nullptr;
}

ofsn_status_t bindingCurrent(const std::shared_ptr<OwnerState>& owner,
    const std::shared_ptr<VerifiedContextBinding>& binding,
    std::string_view uri, std::string_view scope) noexcept {
  if (!ownerCurrent(owner) || !binding || !binding->alive || binding->owner.lock() != owner
      || !binding->grant || binding->grant->owner.lock() != owner
      || binding->grant->instance != owner->instance
      || binding->grant->incarnation != owner->incarnation
      || !grantCurrent(*binding->grant, binding->generation)
      || !uriAllowed(*binding->grant, uri) || !scopeAllowed(*binding->grant, scope)) {
    return OFSN_ERR_PERMISSION_DENIED;
  }
  return OFSN_OK;
}

ofsn_status_t bindingCurrent(const std::shared_ptr<OwnerState>& owner,
    const std::shared_ptr<VerifiedContextBinding>& binding,
    std::string_view uri, std::string_view scope,
    const std::vector<std::string>& additionalScopes) noexcept {
  auto status = bindingCurrent(owner,binding,uri,scope);
  if (status != OFSN_OK) return status;
  for (size_t i = 0; i < additionalScopes.size(); ++i) {
    const auto& required = additionalScopes[i];
    if (required.empty() || required == scope) return OFSN_ERR_INVALID_ARG;
    for (size_t previous = 0; previous < i; ++previous)
      if (additionalScopes[previous] == required) return OFSN_ERR_INVALID_ARG;
    status = bindingCurrent(owner,binding,uri,required);
    if (status != OFSN_OK) return status;
  }
  return OFSN_OK;
}

ofsn_status_t VerifiedContextBinding::hasPermission(std::string_view scope, int32_t* allowed) const noexcept {
  if (authorityCallbackActive) return OFSN_ERR_BUSY;
  std::lock_guard lock(authorityRegistry().mutex);
  if (!alive || !ownerCurrent(owner.lock()) || !grant || !grantCurrent(*grant, generation)) {
    return OFSN_ERR_PERMISSION_DENIED;
  }
  *allowed = scopeAllowed(*grant, scope) ? 1 : 0;
  return OFSN_OK;
}

ofsn_status_t VerifiedContextBinding::checkRoute(uint32_t route) const noexcept {
  if (authorityCallbackActive) return OFSN_ERR_BUSY;
  std::lock_guard lock(authorityRegistry().mutex);
  const auto own = owner.lock();
  if (!alive || !ownerCurrent(own) || !grant || !grantCurrent(*grant,generation)) return OFSN_ERR_PERMISSION_DENIED;
  const auto authority = own->authority.lock();
  const auto expected = authority->managed ? OFSN_AUTHORIZATION_ROUTE_MANAGED_R1 : OFSN_AUTHORIZATION_ROUTE_LEGACY_LITERAL;
  return route == static_cast<uint32_t>(expected) ? OFSN_OK : OFSN_ERR_PERMISSION_DENIED;
}

ofsn_status_t VerifiedContextBinding::verifyCondition(std::string_view condition, int32_t* satisfied) const noexcept {
  if (authorityCallbackActive) return OFSN_ERR_BUSY;
  std::lock_guard lock(authorityRegistry().mutex);
  const auto own = owner.lock();
  const auto authority = own ? own->authority.lock() : nullptr;
  if (!authority || !authority->managed || !alive || !ownerCurrent(own) || !grant
      || !grantCurrent(*grant,generation) || !grant->sources || grant->owner.lock() != own
      || grant->instance != own->instance || grant->incarnation != own->incarnation) return OFSN_ERR_PERMISSION_DENIED;
  const auto& managed = *authority->managed;
  const auto definition = managed.definitions.find(condition);
  if (definition == managed.definitions.end() || !definition->second.verification) return OFSN_ERR_INVALID_ARG;
  if (definition->second.proofKind != "runtime.filesystem.grant_current.v1") return OFSN_ERR_NOT_SUPPORTED;
  const bool root = std::any_of(managed.roots.begin(),managed.roots.end(),[&](const auto& r) {
    return r.rootId == grant->sources->rootId && r.resourceDomain == own->domain
        && policy::covers(r,policy::FileSelector{own->domain,grant->sources->rootId,grant->uri,
            grant->scopeKind == OFSN_GRANT_SCOPE_SUBTREE});
  });
  if (!root) return OFSN_ERR_PERMISSION_DENIED;
  *satisfied = 1;
  return OFSN_OK;
}

}  // namespace ofsl::runtime
