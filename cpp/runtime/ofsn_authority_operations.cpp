// @aiep ofsl-plan-0005-filesystem-original-chain-cross-platform#feature/filesystem-security
#include "ofsn_authority_state.hpp"
#include <algorithm>
#include <limits>
#include <cstring>

namespace ofsl::runtime {
ofsn_status_t databaseTarget(const ofsn_context_t* context, std::string_view id, DatabaseTarget* output) noexcept {
  if (!context || !output) return OFSN_ERR_NULL_PTR;
  try {
    const auto binding = std::dynamic_pointer_cast<VerifiedContextBinding>(borrowContextPermissionBinding(context));
    std::lock_guard lock(authorityRegistry().mutex);
    const auto owner = binding ? binding->owner.lock() : nullptr;
    if (!ownerCurrent(owner) || !binding->alive) return OFSN_ERR_PERMISSION_DENIED;
    const auto authority = owner->authority.lock();
    if (!authority || !authority->managed) return OFSN_ERR_PERMISSION_DENIED;
    const auto& mappings = authority->managed->databaseMappings;
    const auto found = std::find_if(mappings.begin(),mappings.end(),[&](const auto& m) {
      return m.logicalId == id && m.resourceDomain == owner->domain;
    });
    if (found == mappings.end()) return OFSN_ERR_PERMISSION_DENIED;
    *output = {found->uri,found->rootId,found->nativePath,owner->incarnation,owner->token,found->schemaVersion,
        found->catalog,found->writable,found->backend,found->mariadb};
    return OFSN_OK;
  } catch (...) { return statusFromException(std::current_exception()); }
}
namespace {

void finishOperation(const std::shared_ptr<OperationState>& state) noexcept {
  if (!state || !state->pending) return;
  state->pending = false;
  if (state->owner->tickets != 0) --state->owner->tickets;
  authorityRegistry().changed.notify_all();
}

void abortReservation(const std::shared_ptr<ResourceState>& state) noexcept {
  if (!state || !state->reserved) return;
  auto owner = state->owner.lock();
  releaseResource(state);
  if (owner) {
    auto& resources = owner->resources;
    resources.erase(std::remove(resources.begin(), resources.end(), state), resources.end());
  }
}

bool resourceMatches(const std::shared_ptr<OwnerState>& owner,
    const std::shared_ptr<ResourceState>& resource, ResourceKind kind, const void* identity) noexcept {
  return resource && resource->alive && !resource->reserved && !resource->closing && resource->owner.lock() == owner
      && resource->kind == kind && identity && resource->identity == identity;
}
ofsn_status_t ownedOperationCurrent(const std::shared_ptr<OperationState>& operation) noexcept {
  if (!operation || !operation->pending) return OFSN_ERR_PERMISSION_DENIED;
  auto status = bindingCurrent(operation->owner,operation->binding,operation->uri,operation->scope,
      operation->additionalScopes);
  if (status != OFSN_OK) return status;
  const auto& resource = operation->resource;
  if (!resourceMatches(operation->owner,resource,operation->resourceKind,operation->resourceIdentity)
      || (resource->kind != ResourceKind::DatabaseSession && resource->creationBinding != operation->binding)
      || resource->canonicalURI != operation->uri || !operation->binding->grant->sources
      || resource->rootId != operation->binding->grant->sources->rootId) return OFSN_ERR_PERMISSION_DENIED;
  return OFSN_OK;
}
ofsn_status_t ticketCapacity(const std::shared_ptr<OwnerState>& owner) noexcept {
  const auto authority = owner->authority.lock();
  if (!authority || !authority->managed) return OFSN_OK;
  const auto& limits = authority->managed->limits;
  uint64_t tickets = 0;
  for (const auto& item : authority->owners) tickets += item->tickets;
  if (authority->managed->mutationSequence == (std::numeric_limits<uint64_t>::max)()
      || owner->tickets >= limits.ticketsPerOwner || tickets >= limits.ticketsPerAuthority)
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  if (!policy::reserveBytes(*authority,2048,false)) return OFSN_ERR_RESOURCE_EXHAUSTED;
  policy::releaseBytes(*authority->managed,2048,false);
  return OFSN_OK;
}
ofsn_status_t prepareOperationAudit(const std::shared_ptr<OperationState>& operation) noexcept {
  const auto authority = operation->owner->authority.lock();
  if (!authority || !authority->managed) return OFSN_OK;
  try { policy::requireAudit(*authority->managed); return OFSN_OK; }
  catch (const policy::Failure& error) { return error.status; }
  catch (...) { return statusFromException(std::current_exception()); }
}
void recordOperationAudit(const std::shared_ptr<OperationState>& operation,ofsn_status_t status,uint64_t resourceAlias = 0) noexcept {
  const auto authority = operation->owner->authority.lock();
  if (authority && authority->managed)
    policy::recordAudit(*authority->managed,"resource-operation",operation->owner.get(),operation->binding->grant.get(),
        operation->scope,status,resourceAlias ? resourceAlias : operation->resource ? operation->resource->auditAlias : 0);
}

}  // namespace

WorkingMemoryLease::~WorkingMemoryLease() noexcept { release(); }
WorkingMemoryLease::WorkingMemoryLease(WorkingMemoryLease&& other) noexcept
    : authority_(std::move(other.authority_)), bytes_(other.bytes_) { other.bytes_ = 0; }
WorkingMemoryLease& WorkingMemoryLease::operator=(WorkingMemoryLease&& other) noexcept {
  if (this != &other) { release(); authority_ = std::move(other.authority_); bytes_ = other.bytes_; other.bytes_ = 0; }
  return *this;
}
void WorkingMemoryLease::release() noexcept {
  if (!authority_) return;
  // Provider回调已持有原fence；析构返还原账户，不递归加锁。
  if (authorityCallbackActive) policy::releaseBytes(*authority_->managed,bytes_,false);
  else { std::lock_guard lock(authorityRegistry().mutex); policy::releaseBytes(*authority_->managed,bytes_,false); }
  authority_.reset(); bytes_ = 0;
}
ofsn_status_t OperationTicket::reserveWorkingBytes(uint64_t bytes,WorkingMemoryLease* out) const noexcept {
  if (!out) return OFSN_ERR_NULL_PTR;
  try {
    const auto reserve = [&]() -> ofsn_status_t {
      if (out->authority_) return OFSN_ERR_BUSY;
      if (!state_ || !state_->pending) return OFSN_ERR_PERMISSION_DENIED;
      const auto status = state_->resource ? ownedOperationCurrent(state_)
          : bindingCurrent(state_->owner,state_->binding,state_->uri,state_->scope,state_->additionalScopes);
      if (status != OFSN_OK) return status;
      const auto authority = state_->owner->authority.lock();
      if (!authority || !authority->managed) return OFSN_ERR_PERMISSION_DENIED;
      if (!policy::reserveBytes(*authority,bytes,false)) return OFSN_ERR_RESOURCE_EXHAUSTED;
      out->authority_ = authority; out->bytes_ = bytes;
      return OFSN_OK;
    };
    if (authorityCallbackActive) return reserve();
    std::lock_guard lock(authorityRegistry().mutex); return reserve();
  } catch (...) { return statusFromException(std::current_exception()); }
}

OperationTicket::OperationTicket() noexcept = default;
OperationTicket::~OperationTicket() noexcept { abort(); }
OperationTicket::OperationTicket(OperationTicket&& other) noexcept : state_(std::move(other.state_)) {}
OperationTicket& OperationTicket::operator=(OperationTicket&& other) noexcept {
  if (this != &other) { abort(); state_ = std::move(other.state_); }
  return *this;
}

ofsn_status_t OperationTicket::commit(TrustedCommit callback, void* payload) noexcept {
  if (authorityCallbackActive) return OFSN_ERR_BUSY;
  policy::AuditDrain auditDrain;
  if (!callback) return OFSN_ERR_NULL_PTR;
  try {
    std::lock_guard lock(authorityRegistry().mutex);
    if (!state_ || !state_->pending) return OFSN_ERR_PERMISSION_DENIED;
    auto status = bindingCurrent(state_->owner, state_->binding, state_->uri, state_->scope,state_->additionalScopes);
    if (status == OFSN_OK) status = prepareOperationAudit(state_);
    if (status == OFSN_OK) {
      CallbackFence fence;
      try { status = callback(payload); }
      catch (...) { status = statusFromException(std::current_exception()); }
      recordOperationAudit(state_,status);
    }
    finishOperation(state_);
    state_.reset();
    return status;
  } catch (...) { return statusFromException(std::current_exception()); }
}

ofsn_status_t OperationTicket::commitResource(TrustedCommit callback, void* payload,
    ResourceReservation& reservation, void* resourcePayload, ResourceCleanup cleanup,
    uint8_t* out, uint64_t capacity, uint64_t* length) noexcept {
  if (authorityCallbackActive) return OFSN_ERR_BUSY;
  policy::AuditDrain auditDrain;
  if (!callback || !cleanup) return OFSN_ERR_NULL_PTR;
  try {
    std::lock_guard lock(authorityRegistry().mutex);
    if (!state_ || !state_->pending) return OFSN_ERR_PERMISSION_DENIED;
    const auto operation = state_;
    auto status = bindingCurrent(operation->owner, operation->binding, operation->uri, operation->scope,
        operation->additionalScopes);
    const auto resource = reservation.state_;
    if (status == OFSN_OK && (!resource || !resource->alive || !resource->reserved
        || resource->owner.lock() != operation->owner)) status = OFSN_ERR_PERMISSION_DENIED;
    if (status == OFSN_OK && resource->kind != ResourceKind::Untyped) {
      if (resource->canonicalURI != operation->uri || !operation->binding->grant->sources
          || resource->rootId != operation->binding->grant->sources->rootId)
        status = OFSN_ERR_PERMISSION_DENIED;
      else resource->creationBinding = operation->binding;
    }
    if (status == OFSN_OK) status = outputTokenShape(out, capacity, length);
    if (status == OFSN_OK) status = prepareOperationAudit(operation);
    if (status == OFSN_OK) {
      CallbackFence fence;
      try { status = callback(payload); }
      catch (...) { status = statusFromException(std::current_exception()); }
      // 熵源、registry节点和输出检查均已完成；Provider成功后只发布已准备结果。
      if (status == OFSN_OK) reservation.publishPrepared(resourcePayload, cleanup, out, length);
      recordOperationAudit(operation,status,resource->auditAlias);
    }
    if (status != OFSN_OK && resource && resource->owner.lock() == operation->owner) {
      abortReservation(resource);
      reservation.state_.reset();
    }
    finishOperation(operation);
    state_.reset();
    return status;
  } catch (...) { return statusFromException(std::current_exception()); }
}

void OperationTicket::abort() noexcept {
  if (!state_) return;
  if (authorityCallbackActive) {
    // 回调内析构也只释放已持有同一仲裁锁的ticket，绝不隐式提交。
    finishOperation(state_);
  } else {
    std::lock_guard lock(authorityRegistry().mutex);
    finishOperation(state_);
  }
  state_.reset();
}

OperationTicket::operator bool() const noexcept { return bool(state_); }

ofsn_status_t beginOperation(const uint8_t* ownerBytes, uint64_t ownerLength,
    const ofsn_context_t* context, std::string_view uri, std::string_view scope,
    OperationTicket* outTicket, const uint64_t* expectedOwnerIncarnation) noexcept {
  if (authorityCallbackActive) return OFSN_ERR_BUSY;
  try {
    if (!expectedOwnerIncarnation) {
      const auto status = tokenShape(ownerBytes, ownerLength);
      if (status != OFSN_OK) return status;
    } else if (ownerBytes || ownerLength) {
      return OFSN_ERR_INVALID_ARG;
    }
    if (!context || !outTicket) return OFSN_ERR_NULL_PTR;
    const auto binding = std::dynamic_pointer_cast<VerifiedContextBinding>(borrowContextPermissionBinding(context));
    std::lock_guard lock(authorityRegistry().mutex);
    const auto owner = expectedOwnerIncarnation ? (binding ? binding->owner.lock() : nullptr) : findOwner(ownerBytes);
    if (!ownerCurrent(owner)) return OFSN_ERR_PERMISSION_DENIED;
    if (!binding || !binding->alive || binding->owner.lock() != owner) return OFSN_ERR_PERMISSION_DENIED;
    if (expectedOwnerIncarnation && (!*expectedOwnerIncarnation || owner->incarnation != *expectedOwnerIncarnation))
      return OFSN_ERR_PERMISSION_DENIED;
    if (!canonicalResourceURI(uri) || scope.empty()) return OFSN_ERR_INVALID_ARG;
    auto status = bindingCurrent(owner, binding, uri, scope);
    if (status != OFSN_OK) return status;
    if (outTicket->state_) return OFSN_ERR_BUSY;
    status = ticketCapacity(owner);
    if (status != OFSN_OK) return status;
    auto state = std::make_shared<OperationState>();
    state->owner = owner;
    state->binding = binding;
    state->uri = uri;
    state->scope = scope;
    ++owner->tickets;
    outTicket->state_ = std::move(state);
    return OFSN_OK;
  } catch (...) { return statusFromException(std::current_exception()); }
}

ResourceReservation::ResourceReservation() noexcept = default;
ResourceReservation::~ResourceReservation() noexcept { abort(); }
ResourceReservation::ResourceReservation(ResourceReservation&& other) noexcept : state_(std::move(other.state_)) {}
ResourceReservation& ResourceReservation::operator=(ResourceReservation&& other) noexcept {
  if (this != &other) { abort(); state_ = std::move(other.state_); }
  return *this;
}

ofsn_status_t ResourceReservation::publish(void* payload, ResourceCleanup cleanup,
    uint8_t* out, uint64_t capacity, uint64_t* length) noexcept {
  if (authorityCallbackActive) return OFSN_ERR_BUSY;
  try {
    if (!cleanup) return OFSN_ERR_NULL_PTR;
    std::lock_guard lock(authorityRegistry().mutex);
    auto owner = state_ ? state_->owner.lock() : nullptr;
    if (!state_ || !state_->alive || !state_->reserved || !ownerCurrent(owner)) return OFSN_ERR_PERMISSION_DENIED;
    if (state_->kind != ResourceKind::Untyped) return OFSN_ERR_PERMISSION_DENIED;
    auto status = outputTokenShape(out, capacity, length);
    if (status != OFSN_OK) return status;
    publishPrepared(payload, cleanup, out, length);
    return OFSN_OK;
  } catch (...) { return statusFromException(std::current_exception()); }
}

void ResourceReservation::publishPrepared(void* payload, ResourceCleanup cleanup,
    uint8_t* out, uint64_t* length) noexcept {
  state_->payload = payload;
  state_->identity = payload;
  state_->cleanup = cleanup;
  state_->reserved = false;
  --state_->owner.lock()->reservations;
  publishToken(state_->token, out, length);
  state_.reset();
}

void ResourceReservation::abort() noexcept {
  if (!state_) return;
  if (authorityCallbackActive) abortReservation(state_);
  else {
    std::lock_guard lock(authorityRegistry().mutex);
    abortReservation(state_);
  }
  state_.reset();
}

ofsn_status_t reserveResource(const uint8_t* ownerBytes, uint64_t ownerLength,
    uint64_t maximumResources, ResourceReservation* outReservation) noexcept {
  if (authorityCallbackActive) return OFSN_ERR_BUSY;
  try {
    const auto status = tokenShape(ownerBytes, ownerLength);
    if (status != OFSN_OK) return status;
    if (!outReservation) return OFSN_ERR_NULL_PTR;
    if (maximumResources == 0) return OFSN_ERR_INVALID_ARG;
    std::lock_guard lock(authorityRegistry().mutex);
    const auto owner = findOwner(ownerBytes);
    if (!ownerCurrent(owner)) return OFSN_ERR_PERMISSION_DENIED;
    if (outReservation->state_) return OFSN_ERR_BUSY;
    if (owner->resources.size() >= maximumResources) return OFSN_ERR_RESOURCE_EXHAUSTED;
    const auto authority = owner->authority.lock();
    if (authority->managed) {
      // 受管资源必须提供typed身份和实际payload字节预算，不能走旧无预算入口。
      return OFSN_ERR_NOT_SUPPORTED;
    }
    auto resource = std::make_shared<ResourceState>();
    resource->owner = owner;
    const auto tokenStatus = freshToken(&resource->token);
    if (tokenStatus != OFSN_OK) return tokenStatus;
    auto& tokens = authorityRegistry().tokens;
    tokens.emplace(resource->token, ActiveToken{TokenKind::Resource, {}, {}, {}, resource});
    try { owner->resources.push_back(resource); }
    catch (...) { tokens.erase(resource->token); throw; }
    ++owner->reservations;
    outReservation->state_ = std::move(resource);
    return OFSN_OK;
  } catch (...) { return statusFromException(std::current_exception()); }
}

ofsn_status_t registerOwnedResource(const uint8_t* owner, uint64_t ownerLength,
    uint64_t maximumResources, void* payload, ResourceCleanup cleanup,
    uint8_t* out, uint64_t capacity, uint64_t* length) noexcept {
  if (authorityCallbackActive) return OFSN_ERR_BUSY;
  // probe不预留quota，不触发熵源，不转移payload。
  try {
    auto status = tokenShape(owner, ownerLength);
    if (status != OFSN_OK) return status;
    if (!cleanup || !length) return OFSN_ERR_NULL_PTR;
    if (maximumResources == 0) return OFSN_ERR_INVALID_ARG;
    {
      std::lock_guard lock(authorityRegistry().mutex);
      if (!ownerCurrent(findOwner(owner))) return OFSN_ERR_PERMISSION_DENIED;
      status = outputTokenShape(out, capacity, length);
      if (status != OFSN_OK) return status;
    }
    ResourceReservation reservation;
    status = reserveResource(owner, ownerLength, maximumResources, &reservation);
    return status == OFSN_OK ? reservation.publish(payload, cleanup, out, capacity, length) : status;
  } catch (...) { return statusFromException(std::current_exception()); }
}

ofsn_status_t OperationTicket::fileTarget(FileOperationTarget* out) const noexcept {
  if (authorityCallbackActive) return OFSN_ERR_BUSY;
  if (!out) return OFSN_ERR_NULL_PTR;
  try {
    std::lock_guard lock(authorityRegistry().mutex);
    if (!state_ || !state_->pending) return OFSN_ERR_PERMISSION_DENIED;
    auto status = bindingCurrent(state_->owner,state_->binding,state_->uri,state_->scope,state_->additionalScopes);
    if (status != OFSN_OK) return status;
    const auto authority = state_->owner->authority.lock();
    if (!authority || !authority->managed || !state_->binding->grant->sources) return OFSN_ERR_PERMISSION_DENIED;
    if (!authority->fileProvider) return OFSN_ERR_NOT_SUPPORTED;
    FileOperationTarget value;
    value.provider = authority->fileProvider;
    value.resourceDomain = state_->owner->domain;
    value.rootId = state_->binding->grant->sources->rootId;
    value.canonicalURI = state_->uri;
    *out = std::move(value);
    return OFSN_OK;
  } catch (...) { return statusFromException(std::current_exception()); }
}

ofsn_status_t beginOwnedResourceOperation(const uint8_t* ownerBytes, uint64_t ownerLength,
    const ofsn_context_t* context, const uint8_t* resourceBytes, uint64_t resourceLength,
    ResourceKind expectedKind, const void* identity, std::string_view scope,
    OperationTicket* out) noexcept {
  const std::vector<std::string_view> noAdditionalScopes;
  return beginOwnedResourceOperationWithScopes(ownerBytes,ownerLength,context,resourceBytes,resourceLength,
      expectedKind,identity,scope,noAdditionalScopes,out);
}

ofsn_status_t beginOwnedResourceOperationWithScopes(const uint8_t* ownerBytes, uint64_t ownerLength,
    const ofsn_context_t* context, const uint8_t* resourceBytes, uint64_t resourceLength,
    ResourceKind expectedKind, const void* identity, std::string_view scope,
    const std::vector<std::string_view>& additionalScopes, OperationTicket* out) noexcept {
  if (authorityCallbackActive) return OFSN_ERR_BUSY;
  try {
    auto status = tokenShape(ownerBytes,ownerLength); if (status != OFSN_OK) return status;
    status = tokenShape(resourceBytes,resourceLength); if (status != OFSN_OK) return status;
    if (!context || !out) return OFSN_ERR_NULL_PTR;
    if ((expectedKind != ResourceKind::FilesystemFile && expectedKind != ResourceKind::FilesystemWatch && expectedKind != ResourceKind::DatabaseSession)
        || scope.empty() || additionalScopes.size() > 1) return OFSN_ERR_INVALID_ARG;
    for (size_t i = 0; i < additionalScopes.size(); ++i) {
      if (additionalScopes[i].empty() || additionalScopes[i] == scope) return OFSN_ERR_INVALID_ARG;
      for (size_t previous = 0; previous < i; ++previous)
        if (additionalScopes[previous] == additionalScopes[i]) return OFSN_ERR_INVALID_ARG;
    }
    const auto binding = std::dynamic_pointer_cast<VerifiedContextBinding>(borrowContextPermissionBinding(context));
    std::lock_guard lock(authorityRegistry().mutex);
    const auto owner = findOwner(ownerBytes);
    if (!ownerCurrent(owner)) return OFSN_ERR_PERMISSION_DENIED;
    const auto resource = findResource(resourceBytes);
    if (!resourceMatches(owner,resource,expectedKind,identity)) return OFSN_ERR_PERMISSION_DENIED;
    if (resource->kind != ResourceKind::DatabaseSession && resource->creationBinding != binding) return OFSN_ERR_PERMISSION_DENIED;
    if (out->state_) return OFSN_ERR_BUSY;
    auto operation = std::make_shared<OperationState>();
    operation->owner = owner; operation->binding = binding;
    operation->uri = resource->canonicalURI; operation->scope = scope;
    operation->resource = resource; operation->resourceKind = expectedKind; operation->resourceIdentity = identity;
    operation->additionalScopes.reserve(additionalScopes.size());
    for (const auto requiredScope : additionalScopes) operation->additionalScopes.emplace_back(requiredScope);
    status = bindingCurrent(owner,binding,operation->uri,operation->scope,operation->additionalScopes);
    if (status != OFSN_OK) return status;
    if (!binding->grant->sources || binding->grant->sources->rootId != resource->rootId) return OFSN_ERR_PERMISSION_DENIED;
    status = ticketCapacity(owner); if (status != OFSN_OK) return status;
    ++owner->tickets;
    out->state_ = std::move(operation);
    return OFSN_OK;
  } catch (...) { return statusFromException(std::current_exception()); }
}

ofsn_status_t OperationTicket::commitOwnedResource(TrustedResourceCommit callback, void* request) noexcept {
  if (authorityCallbackActive) return OFSN_ERR_BUSY;
  policy::AuditDrain auditDrain;
  if (!callback) return OFSN_ERR_NULL_PTR;
  try {
    std::lock_guard lock(authorityRegistry().mutex);
    auto status = ownedOperationCurrent(state_);
    if (status == OFSN_OK) status = prepareOperationAudit(state_);
    if (status == OFSN_OK) {
      CallbackFence fence;
      try { status = callback(state_->resource->payload,request); }
      catch (...) { status = statusFromException(std::current_exception()); }
      recordOperationAudit(state_,status);
    }
    finishOperation(state_); state_.reset();
    return status;
  } catch (...) { return statusFromException(std::current_exception()); }
}

ofsn_status_t OperationTicket::commitCloseResource(TrustedResourceCommit callback, void* request,
    bool terminalAfterCallback) noexcept {
  if (authorityCallbackActive) return OFSN_ERR_BUSY;
  policy::AuditDrain auditDrain;
  if (!callback) return OFSN_ERR_NULL_PTR;
  try {
    std::lock_guard lock(authorityRegistry().mutex);
    auto status = ownedOperationCurrent(state_);
    if (status == OFSN_OK) status = prepareOperationAudit(state_);
    if (status == OFSN_OK) {
      const auto operation = state_;
      { CallbackFence fence;
        try { status = callback(operation->resource->payload,request); }
        catch (...) { status = statusFromException(std::current_exception()); }
      }
      recordOperationAudit(operation,status);
      if (status == OFSN_OK || terminalAfterCallback) {
        releaseResource(operation->resource);
        auto& resources = operation->owner->resources;
        resources.erase(std::remove(resources.begin(),resources.end(),operation->resource),resources.end());
      }
    }
    finishOperation(state_); state_.reset();
    return status;
  } catch (...) { return statusFromException(std::current_exception()); }
}

ofsn_status_t reserveTypedResource(const uint8_t* ownerBytes, uint64_t ownerLength,
    ResourceKind kind, std::string_view uri, std::string_view rootId,
    uint64_t maximum, uint64_t payloadBytes, ResourceReservation* out) noexcept {
  if (authorityCallbackActive) return OFSN_ERR_BUSY;
  try {
    auto status = tokenShape(ownerBytes,ownerLength); if (status != OFSN_OK) return status;
    if (!out) return OFSN_ERR_NULL_PTR;
    if ((kind != ResourceKind::FilesystemFile && kind != ResourceKind::FilesystemWatch && kind != ResourceKind::DatabaseSession) || !maximum || maximum > 128 || !payloadBytes
        || !canonicalResourceURI(uri) || !validIdentityText(rootId.data(),rootId.size())) return OFSN_ERR_INVALID_ARG;
    std::lock_guard lock(authorityRegistry().mutex);
    const auto owner = findOwner(ownerBytes);
    if (!ownerCurrent(owner)) return OFSN_ERR_PERMISSION_DENIED;
    const auto authority = owner->authority.lock();
    if (!authority || !authority->managed) return OFSN_ERR_PERMISSION_DENIED;
    auto& managed = *authority->managed;
    if (out->state_) return OFSN_ERR_BUSY;
    uint64_t count = 0;
    for (const auto& item : authority->owners) count += item->resources.size();
    if (owner->resources.size() >= maximum || count >= managed.limits.resourcesPerAuthority
        || managed.mutationSequence == (std::numeric_limits<uint64_t>::max)()) return OFSN_ERR_RESOURCE_EXHAUSTED;
    const policy::FileSelector requested{owner->domain,std::string(rootId),std::string(uri),false};
    if (std::none_of(managed.roots.begin(),managed.roots.end(),[&](const auto& root) { return policy::covers(root,requested); }))
      return OFSN_ERR_PERMISSION_DENIED;
    const auto overhead = static_cast<uint64_t>(uri.size()+rootId.size()) * 4 + 2048;
    if (payloadBytes > managed.limits.managedBytesPerRuntime || overhead > managed.limits.managedBytesPerRuntime - payloadBytes)
      return OFSN_ERR_RESOURCE_EXHAUSTED;
    const auto bytes = payloadBytes + overhead;
    if (!policy::reserveBytes(*authority,bytes,false)) return OFSN_ERR_RESOURCE_EXHAUSTED;
    policy::releaseBytes(managed,bytes,false);
    auto resource = std::make_shared<ResourceState>();
    resource->owner = owner; resource->kind = kind; resource->canonicalURI = uri; resource->rootId = rootId;
    resource->payloadBytes = payloadBytes;
    status = freshToken(&resource->token); if (status != OFSN_OK) return status;
    if (authorityRegistry().nextIdentity == (std::numeric_limits<uint64_t>::max)()) return OFSN_ERR_RESOURCE_EXHAUSTED;
    resource->auditAlias = authorityRegistry().nextIdentity++;
    auto& tokens = authorityRegistry().tokens;
    tokens.emplace(resource->token,ActiveToken{TokenKind::Resource,{},{},{},resource});
    try { owner->resources.push_back(resource); }
    catch (...) { tokens.erase(resource->token); throw; }
    ++owner->reservations;
    policy::mutation(managed);
    out->state_ = std::move(resource);
    return OFSN_OK;
  } catch (...) { return statusFromException(std::current_exception()); }
}

ofsn_status_t retainOwnedResource(const uint8_t* ownerBytes, uint64_t ownerLength,
    const uint8_t* resourceBytes, uint64_t resourceLength, ResourceKind kind, const void* identity,
    OperationTicket* out) noexcept {
  if (authorityCallbackActive) return OFSN_ERR_BUSY;
  try {
    auto status = tokenShape(ownerBytes,ownerLength); if (status != OFSN_OK) return status;
    status = tokenShape(resourceBytes,resourceLength); if (status != OFSN_OK) return status;
    if (!out || kind != ResourceKind::DatabaseSession) return OFSN_ERR_INVALID_ARG;
    std::lock_guard lock(authorityRegistry().mutex);
    const auto owner = findOwner(ownerBytes); const auto resource = findResource(resourceBytes);
    if (!ownerCurrent(owner) || !resourceMatches(owner,resource,kind,identity)) return OFSN_ERR_PERMISSION_DENIED;
    if (out->state_) return OFSN_ERR_BUSY;
    status = ticketCapacity(owner); if (status != OFSN_OK) return status;
    auto operation = std::make_shared<OperationState>(); operation->owner = owner;
    ++owner->tickets; out->state_ = std::move(operation);
    return OFSN_OK;
  } catch (...) { return statusFromException(std::current_exception()); }
}

ofsn_status_t closeOwnedResource(const uint8_t* ownerBytes, uint64_t ownerLength,
    uint8_t* resourceBytes, uint64_t resourceLength, ResourceKind kind, const void* identity,
    TrustedResourceCommit callback, void* request) noexcept {
  if (authorityCallbackActive) return OFSN_ERR_BUSY;
  try {
    auto status = tokenShape(ownerBytes,ownerLength); if (status != OFSN_OK) return status;
    status = tokenShape(resourceBytes,resourceLength); if (status != OFSN_OK) return status;
    if (!callback) return OFSN_ERR_NULL_PTR;
    std::shared_ptr<OwnerState> owner;
    std::shared_ptr<ResourceState> resource;
    {
      std::lock_guard lock(authorityRegistry().mutex);
      owner = findOwner(ownerBytes); resource = findResource(resourceBytes);
      if (!owner || !owner->alive || !resourceMatches(owner,resource,kind,identity)) return OFSN_ERR_PERMISSION_DENIED;
      status = ticketCapacity(owner); if (status != OFSN_OK) return status;
      resource->closing = true; ++owner->tickets;
    }
    // 资源和原 owner ticket 保证关闭期间不被 shutdown 清理；不得在仲裁锁内调用 SQLite。
    try { CallbackFence fence; status = callback(resource->payload,request); }
    catch (...) { status = statusFromException(std::current_exception()); }
    {
      std::lock_guard lock(authorityRegistry().mutex);
      if (status == OFSN_OK) {
        releaseResource(resource);
        auto& resources = owner->resources;
        resources.erase(std::remove(resources.begin(),resources.end(),resource),resources.end());
        const auto authority = owner->authority.lock();
        if (authority && authority->managed) policy::mutation(*authority->managed);
        std::memset(resourceBytes,0,OFSN_AUTHORITY_TOKEN_BYTES);
      } else resource->closing = false;
      if (owner->tickets) --owner->tickets;
      authorityRegistry().changed.notify_all();
    }
    return status;
  } catch (...) { return statusFromException(std::current_exception()); }
}

ofsn_status_t cleanupOwnedResource(const uint8_t* ownerBytes, uint64_t ownerLength,
    uint8_t* resourceBytes, uint64_t resourceLength, ResourceKind kind, const void* identity) noexcept {
  if (authorityCallbackActive) return OFSN_ERR_BUSY;
  try {
    auto status = tokenShape(ownerBytes,ownerLength); if (status != OFSN_OK) return status;
    status = tokenShape(resourceBytes,resourceLength); if (status != OFSN_OK) return status;
    if (zeroToken(resourceBytes)) return OFSN_OK;
    std::lock_guard lock(authorityRegistry().mutex);
    const auto owner = findOwner(ownerBytes);
    const auto resource = findResource(resourceBytes);
    if (!owner || !owner->alive || !resourceMatches(owner,resource,kind,identity)) return OFSN_ERR_PERMISSION_DENIED;
    releaseResource(resource);
    auto& resources = owner->resources;
    resources.erase(std::remove(resources.begin(),resources.end(),resource),resources.end());
    const auto authority = owner->authority.lock();
    if (authority && authority->managed) policy::mutation(*authority->managed);
    std::memset(resourceBytes,0,OFSN_AUTHORITY_TOKEN_BYTES);
    return OFSN_OK;
  } catch (...) { return statusFromException(std::current_exception()); }
}

struct OperationTicketAccess final {
  static ofsn_status_t attachAdditionalScope(OperationTicket& ticket,
      const char* additionalScope, uint64_t additionalScopeLength) noexcept {
    if (!additionalScope || additionalScopeLength == 0
        || additionalScopeLength > static_cast<uint64_t>((std::numeric_limits<size_t>::max)())) {
      ticket.abort();
      return OFSN_ERR_INVALID_ARG;
    }
    ofsn_status_t checked = OFSN_OK;
    const auto status = invokeWithExceptionStatus([&]() {
      std::lock_guard<std::mutex> lock(authorityRegistry().mutex);
      const auto& state = ticket.state_;
      if (!state || !state->pending) {
        checked = OFSN_ERR_PERMISSION_DENIED;
        return;
      }
      if (state->scope.size() == static_cast<size_t>(additionalScopeLength)
          && std::memcmp(state->scope.data(), additionalScope,
              static_cast<size_t>(additionalScopeLength)) == 0) {
        checked = OFSN_ERR_INVALID_ARG;
        return;
      }
      state->additionalScopes.emplace_back(additionalScope, static_cast<size_t>(additionalScopeLength));
      checked = bindingCurrent(state->owner, state->binding,
          state->uri, state->scope, state->additionalScopes);
    });
    const ofsn_status_t finalStatus = status != OFSN_OK ? status : checked;
    if (finalStatus != OFSN_OK) {
      ticket.abort();
    }
    return finalStatus;
  }
};

ofsn_status_t beginOperation(const uint8_t* owner, uint64_t ownerLength,
    const ofsn_context_t* context, const char* canonicalURI, uint64_t canonicalURILength,
    const char* scope, uint64_t scopeLength, OperationTicket* outTicket,
    const uint64_t* expectedOwnerIncarnation) noexcept {
  if ((canonicalURI == nullptr && canonicalURILength != 0)
      || (scope == nullptr && scopeLength != 0)) {
    return OFSN_ERR_INVALID_ARG;
  }
  if (canonicalURILength > static_cast<uint64_t>((std::numeric_limits<size_t>::max)())
      || scopeLength > static_cast<uint64_t>((std::numeric_limits<size_t>::max)())) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  }
  return beginOperation(owner, ownerLength, context,
      {canonicalURI ? canonicalURI : "", static_cast<size_t>(canonicalURILength)},
      {scope ? scope : "", static_cast<size_t>(scopeLength)},
      outTicket, expectedOwnerIncarnation);
}

ofsn_status_t beginOperationWithScope(const uint8_t* owner, uint64_t ownerLength,
    const ofsn_context_t* context, const char* canonicalURI, uint64_t canonicalURILength,
    const char* scope, uint64_t scopeLength,
    const char* additionalScope, uint64_t additionalScopeLength,
    OperationTicket* outTicket) noexcept {
  if (additionalScope == nullptr || additionalScopeLength == 0) {
    return OFSN_ERR_INVALID_ARG;
  }
  const auto status = beginOperation(owner, ownerLength, context,
      canonicalURI, canonicalURILength, scope, scopeLength, outTicket);
  if (status != OFSN_OK) return status;
  return OperationTicketAccess::attachAdditionalScope(*outTicket, additionalScope, additionalScopeLength);
}

}  // namespace ofsl::runtime
