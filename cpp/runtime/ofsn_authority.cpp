// @aiep ofsl-plan-0005-filesystem-original-chain-cross-platform#feature/filesystem-security
#include "ofsn_authority_state.hpp"
#include <algorithm>
#include <cstring>
#include <limits>

namespace ofsl::runtime {
namespace {

template <class Action> ofsn_status_t boundary(Action&& action) noexcept {
  if (authorityCallbackActive) return OFSN_ERR_BUSY;
  policy::AuditDrain auditDrain;
  try { return action(); }
  catch (const policy::Failure& failure) { return failure.status; }
  catch (...) { return statusFromException(std::current_exception()); }
}

bool authorityOwns(const std::shared_ptr<AuthorityState>& authority,
    const std::shared_ptr<OwnerState>& owner) noexcept {
  return authority && authority->alive && !authority->closing && ownerCurrent(owner)
      && owner->authority.lock() == authority && owner->instance == authority->instance;
}

ofsn_status_t contextShape(const uint8_t* authority, uint64_t authorityLength,
    const uint8_t* owner, uint64_t ownerLength) noexcept {
  auto status = tokenShape(authority, authorityLength);
  return status != OFSN_OK ? status : tokenShape(owner, ownerLength);
}

}  // namespace

void releaseResource(const std::shared_ptr<ResourceState>& resource) noexcept {
  if (!resource->alive) return;
  resource->alive = false;
  auto owner = resource->owner.lock();
  if (resource->reserved) {
    resource->reserved = false;
    if (owner && owner->reservations != 0) --owner->reservations;
  }
  if (!resource->token.empty()) authorityRegistry().tokens.erase(resource->token);
  auto cleanup = resource->cleanup;
  auto payload = resource->payload;
  resource->cleanup = nullptr;
  resource->payload = nullptr;
  resource->identity = nullptr;
  resource->payloadBytes = 0;
  resource->creationBinding.reset();
  if (cleanup) {
    CallbackFence fence;
    cleanup(payload);
  }
}

void deactivateOwner(const std::shared_ptr<OwnerState>& owner) noexcept {
  owner->closing = true;
  const auto authority = owner->authority.lock();
  if (authority && authority->managed) policy::mutation(*authority->managed);
  for (const auto& grant : owner->grants) {
    if (!grant->alive) continue;
    deactivateGrant(grant);
  }
  owner->grants.clear();
  for (const auto& context : owner->contexts) {
    if (!context->alive) continue;
    context->alive = false;
    CallbackFence fence;
    deactivateVerifiedContext(context->proxy);
  }
}

void deactivateGrant(const std::shared_ptr<GrantState>& grant) noexcept {
  grant->alive = false;
  if (grant->generation != (std::numeric_limits<uint64_t>::max)()) ++grant->generation;
  authorityRegistry().tokens.erase(grant->token);
  const auto owner = grant->owner.lock();
  const auto authority = owner ? owner->authority.lock() : nullptr;
  if (authority && authority->managed) policy::mutation(*authority->managed);
}

void retireOwner(std::shared_ptr<OwnerState> owner) noexcept {
  deactivateOwner(owner);
  for (const auto& resource : owner->resources) releaseResource(resource);
  owner->resources.clear();
  for (const auto& context : owner->contexts) releaseVerifiedContext(context->proxy);
  owner->contexts.clear();
  owner->alive = false;
  authorityRegistry().tokens.erase(owner->token);
  const auto authority = owner->authority.lock();
  if (authority) {
    auto& owners = authority->owners;
    owners.erase(std::remove(owners.begin(), owners.end(), owner), owners.end());
  }
}

}  // namespace ofsl::runtime

using namespace ofsl::runtime;

ofsn_status_t ofsn_host_authority_bind_v1(uint8_t*, uint64_t, uint64_t*) {
  // 尚无经过验收的OFSL-owned保护宿主；公开入口不得用自报身份降级。
  return authorityCallbackActive ? OFSN_ERR_BUSY : OFSN_ERR_NOT_SUPPORTED;
}

ofsn_status_t ofsn_resource_owner_create_v1(const uint8_t* authorityBytes, uint64_t authorityLength,
    const char* subject, uint64_t subjectLength, const char* domain, uint64_t domainLength,
    uint64_t maximumContexts, uint8_t* out, uint64_t capacity, uint64_t* length) {
  return boundary([&] {
    auto status = tokenShape(authorityBytes, authorityLength);
    if (status != OFSN_OK) return status;
    if (subject == nullptr || domain == nullptr || length == nullptr) return OFSN_ERR_NULL_PTR;
    if (!validIdentityText(subject, subjectLength) || !validIdentityText(domain, domainLength)
        || maximumContexts == 0) return OFSN_ERR_INVALID_ARG;
    std::unique_lock lock(authorityRegistry().mutex);
    const auto authority = findAuthority(authorityBytes);
    if (!authority || !authority->alive || authority->closing) return OFSN_ERR_PERMISSION_DENIED;
    if (authority->managed) return OFSN_ERR_PERMISSION_DENIED;
    status = outputTokenShape(out, capacity, length);
    if (status != OFSN_OK) return status;
    auto& registry = authorityRegistry();
    if (registry.nextIdentity == (std::numeric_limits<uint64_t>::max)()) return OFSN_ERR_RESOURCE_EXHAUSTED;
    auto owner = std::make_shared<OwnerState>();
    owner->subject.assign(subject, static_cast<size_t>(subjectLength));
    owner->domain.assign(domain, static_cast<size_t>(domainLength));
    owner->maximumContexts = maximumContexts;
    owner->instance = authority->instance;
    owner->incarnation = registry.nextIdentity;
    owner->authority = authority;
    status = freshToken(&owner->token);
    if (status != OFSN_OK) return status;
    authority->owners.push_back(owner);
    try { registry.tokens.emplace(owner->token, ActiveToken{TokenKind::Owner, {}, owner, {}, {}}); }
    catch (...) { authority->owners.pop_back(); throw; }
    ++registry.nextIdentity;
    publishToken(owner->token, out, length);
    return OFSN_OK;
  });
}

ofsn_status_t ofsn_grant_issue_v1(const uint8_t* authorityBytes, uint64_t authorityLength,
    const uint8_t* ownerBytes, uint64_t ownerLength, const char* uri, uint64_t uriLength,
    int32_t scopeKind, const uint8_t* json, uint64_t jsonLength, uint64_t expiry,
    uint8_t* out, uint64_t capacity, uint64_t* length, uint64_t* generation) {
  return boundary([&] {
    auto status = contextShape(authorityBytes, authorityLength, ownerBytes, ownerLength);
    if (status != OFSN_OK) return status;
    if (!uri || !json || !length || !generation) return OFSN_ERR_NULL_PTR;
    if (uriLength > 16384
        || (scopeKind != OFSN_GRANT_SCOPE_EXACT && scopeKind != OFSN_GRANT_SCOPE_SUBTREE)) {
      return OFSN_ERR_INVALID_ARG;
    }
    const std::string ownedURI(uri,static_cast<size_t>(uriLength));
    if (!canonicalResourceURI(ownedURI)) return OFSN_ERR_INVALID_ARG;
    {
      std::lock_guard lock(authorityRegistry().mutex);
      const auto authority = findAuthority(authorityBytes);
      if (authority && authority->managed && jsonLength > authority->managed->limits.policyJsonBytes)
        return OFSN_ERR_RESOURCE_EXHAUSTED;
    }
    std::vector<std::string> scopes;
    status = parseContextPermissions(json, jsonLength, &scopes);
    if (status != OFSN_OK) return status;
    policy::MemoryLease memory;
    std::unique_lock lock(authorityRegistry().mutex);
    const auto authority = findAuthority(authorityBytes);
    const auto owner = findOwner(ownerBytes);
    if (!authorityOwns(authority, owner)) return OFSN_ERR_PERMISSION_DENIED;
    std::shared_ptr<const policy::GrantSources> sources;
    if (authority->managed) {
      auto& managed = *authority->managed;
      if (managed.mutationSequence == (std::numeric_limits<uint64_t>::max)()) return OFSN_ERR_RESOURCE_EXHAUSTED;
      uint64_t wall = 0, elapsed = 0;
      if (!policy::trustedNow(managed,&wall,&elapsed)) return OFSN_ERR_PERMISSION_DENIED;
      if (owner->grants.size() >= managed.limits.liveGrantsPerOwner
          || policy::liveGrants(*authority) >= managed.limits.liveGrantsPerAuthority) return OFSN_ERR_RESOURCE_EXHAUSTED;
      memory.bytes = 8192 + scopes.size() * 3072 + uriLength * 2;
      if (!policy::reserveBytes(*authority,memory.bytes)) { memory.bytes = 0; return OFSN_ERR_RESOURCE_EXHAUSTED; }
      memory.authority = authority;
      const auto snapshot = managed.snapshot;
      const auto sequence = managed.mutationSequence;
      lock.unlock();
      sources = policy::evaluate(managed,*snapshot,*owner,ownedURI,scopeKind,scopes,expiry,wall,elapsed);
      lock.lock();
      if (!authorityOwns(authority,owner)) return OFSN_ERR_PERMISSION_DENIED;
      if (managed.snapshot != snapshot || managed.mutationSequence != sequence) return OFSN_ERR_BUSY;
      if (!policy::trustedNow(managed,&wall,&elapsed) || wall >= expiry || elapsed >= sources->monotonicDeadlineMs)
        return OFSN_ERR_PERMISSION_DENIED;
    }
    status = outputTokenShape(out, capacity, length);
    if (status != OFSN_OK) return status;
    auto grant = std::make_shared<GrantState>();
    grant->owner = owner;
    grant->instance = owner->instance;
    grant->incarnation = owner->incarnation;
    grant->uri = ownedURI;
    grant->scopeKind = scopeKind;
    grant->scopes = std::move(scopes);
    grant->expiry = expiry;
    grant->sources = std::move(sources);
    std::vector<policy::SourceIndex> indices;
    if (authority->managed) {
      auto& managed = *authority->managed;
      std::vector<std::shared_ptr<GrantState>> all;
      all.reserve(static_cast<size_t>(managed.limits.liveGrantsPerAuthority));
      for (const auto& item : authority->owners) for (const auto& current : item->grants) if (current->alive) all.push_back(current);
      all.push_back(grant);
      const auto sequence = managed.mutationSequence;
      lock.unlock();
      indices = policy::sourceIndex(all,managed.limits.policyWorkingBytes);
      lock.lock();
      if (!authorityOwns(authority,owner)) return OFSN_ERR_PERMISSION_DENIED;
      if (sequence != managed.mutationSequence) return OFSN_ERR_BUSY;
      if (!policy::reserveBytes(*authority,indices.size() * 2048)) return OFSN_ERR_RESOURCE_EXHAUSTED;
      policy::releaseBytes(managed,indices.size() * 2048);
      policy::requireAudit(managed);
    }
    status = freshToken(&grant->token);
    if (status != OFSN_OK) return status;
    if (authorityRegistry().nextIdentity == (std::numeric_limits<uint64_t>::max)()) return OFSN_ERR_RESOURCE_EXHAUSTED;
    grant->auditAlias = authorityRegistry().nextIdentity++;
    owner->grants.push_back(grant);
    try { authorityRegistry().tokens.emplace(grant->token, ActiveToken{TokenKind::Grant, {}, {}, grant, {}}); }
    catch (...) { owner->grants.pop_back(); throw; }
    if (authority->managed) {
      authority->managed->sources.swap(indices);
      policy::mutation(*authority->managed);
      policy::recordAudit(*authority->managed,"grant-issued",owner.get(),grant.get());
    }
    publishToken(grant->token, out, length);
    *generation = 1;
    return OFSN_OK;
  });
}

ofsn_status_t ofsn_grant_revoke_v1(const uint8_t* authorityBytes, uint64_t authorityLength,
    uint8_t* grantBytes, uint64_t grantLength, uint64_t expected, uint64_t* generation) {
  return boundary([&] {
    auto status = contextShape(authorityBytes, authorityLength, grantBytes, grantLength);
    if (status != OFSN_OK) return status;
    if (!generation) return OFSN_ERR_NULL_PTR;
    if (zeroToken(grantBytes)) return OFSN_OK;
    std::lock_guard lock(authorityRegistry().mutex);
    const auto authority = findAuthority(authorityBytes);
    const auto grant = findGrant(grantBytes);
    const auto owner = grant ? grant->owner.lock() : nullptr;
    if (!authorityOwns(authority, owner) || !grant->alive || grant->generation != expected) {
      return OFSN_ERR_PERMISSION_DENIED;
    }
    deactivateGrant(grant);
    auto& grants = owner->grants;
    grants.erase(std::remove(grants.begin(), grants.end(), grant), grants.end());
    std::memset(grantBytes, 0, OFSN_AUTHORITY_TOKEN_BYTES);
    *generation = grant->generation;
    return OFSN_OK;
  });
}

ofsn_status_t ofsn_verified_context_bind_v1(const uint8_t* authorityBytes, uint64_t authorityLength,
    const uint8_t* ownerBytes, uint64_t ownerLength, const uint8_t* grantBytes, uint64_t grantLength,
    uint64_t generation, ofsn_context_t** out) {
  return boundary([&] {
    auto status = contextShape(authorityBytes, authorityLength, ownerBytes, ownerLength);
    if (status != OFSN_OK) return status;
    status = tokenShape(grantBytes, grantLength);
    if (status != OFSN_OK) return status;
    if (!out) return OFSN_ERR_NULL_PTR;
    std::lock_guard lock(authorityRegistry().mutex);
    const auto authority = findAuthority(authorityBytes);
    const auto owner = findOwner(ownerBytes);
    const auto grant = findGrant(grantBytes);
    if (!authorityOwns(authority, owner) || !grant || grant->owner.lock() != owner
        || !grantCurrent(*grant, generation)) return OFSN_ERR_PERMISSION_DENIED;
    if (owner->issuedContexts >= owner->maximumContexts) return OFSN_ERR_RESOURCE_EXHAUSTED;
    if (authority->managed && (authority->managed->mutationSequence == (std::numeric_limits<uint64_t>::max)()
        || policy::retainedContexts(*authority) >= authority->managed->limits.retainedContextsPerAuthority))
      return OFSN_ERR_RESOURCE_EXHAUSTED;
    if (authority->managed) {
      if (!policy::reserveBytes(*authority,4096,false)) return OFSN_ERR_RESOURCE_EXHAUSTED;
      policy::releaseBytes(*authority->managed,4096,false);
      policy::requireAudit(*authority->managed);
    }
    auto binding = std::make_shared<VerifiedContextBinding>();
    binding->owner = owner;
    binding->grant = grant;
    binding->generation = generation;
    // 先保留owner容器容量，避免已发布proxy之后再发生可失败分配。
    owner->contexts.reserve(owner->contexts.size() + 1);
    status = createVerifiedContext(binding, &binding->proxy);
    if (status != OFSN_OK) return status;
    owner->contexts.push_back(binding);
    ++owner->issuedContexts;
    if (authority->managed) {
      policy::mutation(*authority->managed);
      policy::recordAudit(*authority->managed,"context-bound",owner.get(),grant.get());
    }
    *out = binding->proxy;
    return OFSN_OK;
  });
}

ofsn_status_t ofsn_verified_context_destroy_v1(const uint8_t* ownerBytes, uint64_t ownerLength,
    ofsn_context_t** context) {
  return boundary([&] {
    const auto status = tokenShape(ownerBytes, ownerLength);
    if (status != OFSN_OK) return status;
    if (!context) return OFSN_ERR_NULL_PTR;
    if (!*context) return OFSN_OK;
    if (zeroToken(ownerBytes)) { *context = nullptr; return OFSN_OK; }
    const auto binding = std::dynamic_pointer_cast<VerifiedContextBinding>(
        borrowContextPermissionBinding(*context, true));
    std::lock_guard lock(authorityRegistry().mutex);
    const auto owner = findOwner(ownerBytes);
    if (!owner || !owner->alive || !binding || binding->owner.lock() != owner) {
      return OFSN_ERR_PERMISSION_DENIED;
    }
    // 撤权可能已由生命周期事件先行失活绑定；同一 owner 仍可清除调用方句柄，
    // 但不能借 destroy 重新激活 context 或执行其他操作。
    if (!binding->alive) { *context = nullptr; return OFSN_OK; }
    binding->alive = false;
    const auto authority = owner->authority.lock();
    if (authority && authority->managed) policy::mutation(*authority->managed);
    { CallbackFence fence; deactivateVerifiedContext(*context); }
    *context = nullptr;
    return OFSN_OK;
  });
}

ofsn_status_t ofsn_resource_cleanup_v1(const uint8_t* ownerBytes, uint64_t ownerLength,
    uint8_t* resourceBytes, uint64_t resourceLength) {
  return boundary([&] {
    auto status = contextShape(ownerBytes, ownerLength, resourceBytes, resourceLength);
    if (status != OFSN_OK) return status;
    if (zeroToken(resourceBytes)) return OFSN_OK;
    std::lock_guard lock(authorityRegistry().mutex);
    const auto owner = findOwner(ownerBytes);
    const auto resource = findResource(resourceBytes);
    if (!owner || !owner->alive || !resource || !resource->alive || resource->owner.lock() != owner) {
      return OFSN_ERR_PERMISSION_DENIED;
    }
    releaseResource(resource);
    auto& resources = owner->resources;
    resources.erase(std::remove(resources.begin(), resources.end(), resource), resources.end());
    std::memset(resourceBytes, 0, OFSN_AUTHORITY_TOKEN_BYTES);
    return OFSN_OK;
  });
}

ofsn_status_t ofsn_resource_owner_close_v1(uint8_t* bytes, uint64_t length) {
  return boundary([&] {
    const auto status = tokenShape(bytes, length);
    if (status != OFSN_OK) return status;
    if (zeroToken(bytes)) return OFSN_OK;
    std::lock_guard lock(authorityRegistry().mutex);
    const auto owner = findOwner(bytes);
    if (!owner || !owner->alive) return OFSN_ERR_PERMISSION_DENIED;
    const bool contexts = std::any_of(owner->contexts.begin(), owner->contexts.end(),
        [](const auto& context) { return context->alive; });
    if (owner->closing || contexts || owner->tickets || !owner->resources.empty()) return OFSN_ERR_BUSY;
    retireOwner(owner);
    std::memset(bytes, 0, OFSN_AUTHORITY_TOKEN_BYTES);
    return OFSN_OK;
  });
}

ofsn_status_t ofsn_resource_owner_shutdown_v1(uint8_t* bytes, uint64_t length) {
  return boundary([&] {
    const auto status = tokenShape(bytes, length);
    if (status != OFSN_OK) return status;
    if (zeroToken(bytes)) return OFSN_OK;
    auto& registry = authorityRegistry();
    std::unique_lock lock(registry.mutex);
    const auto owner = findOwner(bytes);
    if (!owner || !owner->alive) return OFSN_ERR_PERMISSION_DENIED;
    deactivateOwner(owner);
#if defined(__EMSCRIPTEN__) && defined(OFSL_DATABASE_OPFS_VALIDATION)
    // 受控 OPFS 验证事件循环须继续执行在途 future，不能同步等待自身。
    if (owner->tickets != 0) return OFSN_ERR_BUSY;
#endif
    registry.changed.wait(lock, [&] { return owner->tickets == 0 || !owner->alive; });
    if (!owner->alive) return OFSN_ERR_PERMISSION_DENIED;
    retireOwner(owner);
    std::memset(bytes, 0, OFSN_AUTHORITY_TOKEN_BYTES);
    return OFSN_OK;
  });
}

ofsn_status_t ofsn_host_authority_shutdown_v1(uint8_t* bytes, uint64_t length) {
  return boundary([&] {
    const auto status = tokenShape(bytes, length);
    if (status != OFSN_OK) return status;
    if (zeroToken(bytes)) return OFSN_OK;
    auto& registry = authorityRegistry();
    std::unique_lock lock(registry.mutex);
    const auto authority = findAuthority(bytes);
    if (!authority || !authority->alive) return OFSN_ERR_PERMISSION_DENIED;
    authority->closing = true;
    for (const auto& owner : authority->owners) deactivateOwner(owner);
#if defined(__EMSCRIPTEN__) && defined(OFSL_DATABASE_OPFS_VALIDATION)
    if (std::any_of(authority->owners.begin(),authority->owners.end(),
        [](const auto& owner) { return owner->tickets != 0; })) return OFSN_ERR_BUSY;
#endif
    registry.changed.wait(lock, [&] {
      return !authority->alive || std::all_of(authority->owners.begin(), authority->owners.end(),
          [](const auto& owner) { return owner->tickets == 0; });
    });
    if (!authority->alive) return OFSN_ERR_PERMISSION_DENIED;
    while (!authority->owners.empty()) retireOwner(authority->owners.back());
    authority->alive = false;
    registry.tokens.erase(authority->token);
    std::memset(bytes, 0, OFSN_AUTHORITY_TOKEN_BYTES);
    auto provider = std::move(authority->fileProvider);
    auto lifecycle = std::move(authority->hostLifecycle);
    lock.unlock();
    lifecycle.reset();
    provider.reset();
    return OFSN_OK;
  });
}
