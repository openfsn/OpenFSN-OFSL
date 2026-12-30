// @aiep ofsl-runtime-authorization-system-development-plan#feature/policy-runtime
#include "ofsn_policy_state.hpp"
#include "ofsn_authority_state.hpp"
#include <algorithm>
#include <limits>
#include <cstdio>
#include <cstring>
#if defined(_WIN32)
#define NOMINMAX
#include <windows.h>
#elif defined(__linux__)
#include <time.h>
#endif
namespace ofsl::runtime::policy {
namespace {
std::string text(const Json& value, uint64_t maximum, bool empty = false) {
  const auto& result = value.string();
  if ((!empty && result.empty()) || result.size() > maximum) fail();
  for (unsigned char c : result) if (c < 0x20 || c == 0x7f) fail();
  return result;
}
std::string id(const Json& value) { auto result = text(value, 64); if (!uuid(result)) fail(); return result; }
void arrayLimit(const Json& value, uint64_t limit) {
  if (value.kind != Json::Kind::Array) fail();
  if (value.array.size() > limit) fail(OFSN_ERR_RESOURCE_EXHAUSTED);
}
std::vector<std::string> stringSet(const Json& value, uint64_t count, uint64_t bytes, bool ids = false) {
  arrayLimit(value, count); std::vector<std::string> result;
  for (const auto& item : value.array) {
    auto next = ids ? id(item) : text(item, bytes);
    if (!result.empty() && next <= result.back()) fail();
    result.push_back(std::move(next));
  }
  return result;
}
Principal principalFields(const Json& value, const Limits& limits) {
  Principal result;
  result.issuer = text(value.at("issuer"), limits.identityBytes);
  result.audience = text(value.at("audience"), limits.identityBytes);
  result.applicationId = text(value.at("applicationId"), limits.identityBytes);
  result.subjectId = text(value.at("subjectId"), limits.identityBytes);
  const auto& tenant = value.at("tenantId");
  result.nullTenant = tenant.kind == Json::Kind::Null;
  if (!result.nullTenant) result.tenantId = text(tenant, limits.identityBytes);
  return result;
}
PrincipalSelector selector(const Json& value, const Limits& limits) {
  value.shape({"issuer","audience","applicationId","subjectId","tenantId","session"});
  PrincipalSelector result; result.value = principalFields(value, limits);
  const auto& session = value.at("session");
  const auto& mode = session.at("mode").string();
  if (mode == "exact") { session.shape({"mode","sessionId"}); result.value.sessionId = text(session.at("sessionId"), limits.identityBytes); }
  else if (mode == "any_authenticated") { session.shape({"mode"}); result.anySession = true; }
  else fail();
  return result;
}
FileSelector resource(const Json& value, const ManagedState& state) {
  value.shape({"kind","resourceDomain","rootId","uri","scopeKind"});
  if (value.at("kind").string() != "filesystem" && value.at("kind").string() != "platform") fail(OFSN_ERR_NOT_SUPPORTED);
  FileSelector result;
  result.resourceDomain = text(value.at("resourceDomain"), state.limits.identityBytes);
  result.rootId = text(value.at("rootId"), state.limits.identityBytes);
  result.uri = text(value.at("uri"), state.limits.uriBytes);
  if (!canonicalResourceURI(result.uri)) fail();
  const auto& scope = value.at("scopeKind").string();
  if (scope != "exact" && scope != "subtree") fail();
  result.subtree = scope == "subtree";
  if (static_cast<uint64_t>(std::count(result.uri.begin(), result.uri.end(), '/')) - 1 > state.limits.selectorPathSegments)
    fail(OFSN_ERR_RESOURCE_EXHAUSTED);
  if (std::none_of(state.roots.begin(), state.roots.end(), [&](const auto& root) { return covers(root, result); }))
    fail(OFSN_ERR_PERMISSION_DENIED);
  return result;
}
bool samePrincipal(const PrincipalSelector& a, const PrincipalSelector& b) {
  return a.anySession == b.anySession && a.value.sessionId == b.value.sessionId
      && a.value.issuer == b.value.issuer && a.value.audience == b.value.audience
      && a.value.applicationId == b.value.applicationId && a.value.subjectId == b.value.subjectId
      && a.value.nullTenant == b.value.nullTenant && a.value.tenantId == b.value.tenantId;
}
bool sameBinding(const Binding& a, const Binding& b) {
  return a.groupId == b.groupId && a.deny == b.deny && a.validUntilMs == b.validUntilMs
      && samePrincipal(a.principal,b.principal) && a.resource.resourceDomain == b.resource.resourceDomain
      && a.resource.rootId == b.resource.rootId && a.resource.uri == b.resource.uri && a.resource.subtree == b.resource.subtree;
}
void checkRevision(uint64_t previous, uint64_t next, bool changed) {
  if (changed) { if (previous == (std::numeric_limits<uint64_t>::max)()) fail(OFSN_ERR_RESOURCE_EXHAUSTED);
    if (next != previous + 1) fail(); }
  else if (next != previous) fail();
}
}
Limits parseLimits(const Json& value) {
  if (value.kind != Json::Kind::Object) fail();
  Limits result;
  for (const auto& [name, field] : value.object) {
    const auto number = field.number(); bool known = false;
#define OFSN_PARSE_LIMIT(key, initial, hard) if (name == #key) { if (!number || number > hard) fail(); result.key = number; known = true; }
    OFSN_POLICY_LIMITS(OFSN_PARSE_LIMIT)
#undef OFSN_PARSE_LIMIT
    if (!known) fail();
  }
  return result;
}
Principal parsePrincipal(const Json& value, const Limits& limits) {
  value.shape({"issuer","audience","applicationId","subjectId","tenantId","sessionId","authenticatedAtMs","validUntilMs"});
  auto result = principalFields(value, limits);
  result.sessionId = text(value.at("sessionId"), limits.identityBytes);
  result.authenticatedAtMs = value.at("authenticatedAtMs").number();
  result.validUntilMs = value.at("validUntilMs").number();
  if (!result.validUntilMs || result.authenticatedAtMs >= result.validUntilMs
      || result.validUntilMs - result.authenticatedAtMs > limits.maxSessionTtlMs) fail(OFSN_ERR_PERMISSION_DENIED);
  return result;
}
std::shared_ptr<const Snapshot> parseSnapshot(const Json& value, const ManagedState& state) {
  value.shape({"schemaVersion","targetId","policyEpoch","revision","catalog","groups","bindings","retiredIds"});
  auto result = std::make_shared<Snapshot>();
  if (value.at("schemaVersion").string() != "1") fail();
  result->targetId = value.at("targetId").string(); result->policyEpoch = id(value.at("policyEpoch"));
  result->revision = value.at("revision").number(); if (!result->revision) fail();
  const auto& catalog = value.at("catalog"); catalog.shape({"schemaVersion","compatibilityId"});
  result->compatibilityId = catalog.at("compatibilityId").string();
  if (result->targetId != state.targetId || result->policyEpoch != state.policyEpoch
      || catalog.at("schemaVersion").string() != "1" || result->compatibilityId != state.compatibilityId) fail();
  const auto& groups = value.at("groups"); arrayLimit(groups, state.limits.groups);
  for (const auto& item : groups.array) {
    item.shape({"id","revision","displayName","description","actions"});
    Group next; next.id = id(item.at("id")); next.revision = item.at("revision").number();
    if (!next.revision || (!result->groups.empty() && next.id <= result->groups.back().id)) fail();
    text(item.at("displayName"), state.limits.displayNameBytes, true);
    text(item.at("description"), state.limits.descriptionBytes, true);
    next.actions = stringSet(item.at("actions"), state.limits.actionsPerGroup, state.limits.idBytes);
    for (const auto& action : next.actions) { auto found = state.definitions.find(action);
      if (found == state.definitions.end() || found->second.verification || !found->second.managedAction) fail(); }
    result->groups.push_back(std::move(next));
  }
  const auto& bindings = value.at("bindings"); arrayLimit(bindings, state.limits.bindings);
  for (const auto& item : bindings.array) {
    item.shape({"id","revision","principal","groupId","resource","effect","validUntilMs"});
    Binding next; next.id = id(item.at("id")); next.revision = item.at("revision").number();
    if (!next.revision || (!result->bindings.empty() && next.id <= result->bindings.back().id)) fail();
    next.principal = selector(item.at("principal"), state.limits); next.groupId = id(item.at("groupId"));
    const auto* selected = group(*result, next.groupId); if (!selected) fail();
    next.resource = resource(item.at("resource"), state); const auto& effect = item.at("effect").string();
    if (effect != "allow" && effect != "deny") fail();
    next.deny = effect == "deny";
    next.validUntilMs = item.at("validUntilMs").number(); if (!next.deny && !next.validUntilMs) fail();
    const bool databaseResource = !next.resource.subtree && std::any_of(state.databaseMappings.begin(),state.databaseMappings.end(),[&](const auto& m) {
      return m.resourceDomain == next.resource.resourceDomain && m.rootId == next.resource.rootId && m.uri == next.resource.uri;
    });
    if (std::none_of(selected->actions.begin(), selected->actions.end(), [&](const auto& action) {
      const char* unit = state.definitions.at(action).unit.c_str();
      const bool fs = std::strcmp(unit, "filesystem_io") == 0 || std::strcmp(unit, "filesystem_meta") == 0
          || std::strcmp(unit, "filesystem_watch") == 0 || std::strcmp(unit, "filesystem_lock") == 0
          || std::strcmp(unit, "filesystem_acl") == 0;
      const bool plat = std::strcmp(unit, "platform") == 0 || std::strcmp(unit, "secret_store") == 0
          || std::strcmp(unit, "app_shell") == 0;
      return fs || plat || (std::strcmp(unit, "database") == 0 && databaseResource);
    })) fail();
    result->groupBindings.emplace_back(next.groupId,next.id);
    result->bindings.push_back(std::move(next));
  }
  const auto& retired = value.at("retiredIds"); retired.shape({"groups","bindings"});
  const auto retiredGroups = stringSet(retired.at("groups"), state.limits.retiredIds,64,true);
  const auto retiredBindings = stringSet(retired.at("bindings"),state.limits.retiredIds,64,true);
  if (retiredGroups.size() + retiredBindings.size() > state.limits.retiredIds) fail(OFSN_ERR_RESOURCE_EXHAUSTED);
  result->retiredGroups.insert(retiredGroups.begin(), retiredGroups.end());
  result->retiredBindings.insert(retiredBindings.begin(), retiredBindings.end());
  for (const auto& g : result->groups) if (result->retiredGroups.count(g.id)) fail();
  for (const auto& b : result->bindings) if (result->retiredBindings.count(b.id)) fail();
  std::sort(result->groupBindings.begin(),result->groupBindings.end());
  result->bytes = canonical(value).size() * 32;
  return result;
}
void validateTransition(const Snapshot& old, const Snapshot& next) {
  for (const auto& id : old.retiredGroups) if (!next.retiredGroups.count(id)) fail();
  for (const auto& id : old.retiredBindings) if (!next.retiredBindings.count(id)) fail();
  for (const auto& g : old.groups) if (!group(next,g.id) && !next.retiredGroups.count(g.id)) fail();
  for (const auto& b : old.bindings) if (!binding(next,b.id) && !next.retiredBindings.count(b.id)) fail();
  for (const auto& g : next.groups) {
    const auto* previous = group(old,g.id);
    if (previous) checkRevision(previous->revision,g.revision,previous->actions != g.actions);
    else if (g.revision != 1 || old.retiredGroups.count(g.id)) fail();
  }
  for (const auto& b : next.bindings) {
    const auto* previous = binding(old,b.id);
    if (previous) checkRevision(previous->revision,b.revision,!sameBinding(*previous,b));
    else if (b.revision != 1 || old.retiredBindings.count(b.id)) fail();
  }
}
bool matches(const PrincipalSelector& selector, const Principal& value) noexcept {
  const auto& p = selector.value;
  return p.issuer == value.issuer && p.audience == value.audience && p.applicationId == value.applicationId
      && p.subjectId == value.subjectId && p.nullTenant == value.nullTenant && p.tenantId == value.tenantId
      && (selector.anySession || p.sessionId == value.sessionId);
}
bool covers(const FileSelector& a, const FileSelector& b) noexcept {
  if (a.resourceDomain != b.resourceDomain || a.rootId != b.rootId) return false;
  if (a.uri == b.uri) return a.subtree || !b.subtree;
  return a.subtree && b.uri.size() > a.uri.size() && b.uri.compare(0,a.uri.size(),a.uri) == 0 && b.uri[a.uri.size()] == '/';
}
bool intersects(const FileSelector& a, const FileSelector& b) noexcept {
  return covers(a,b) || covers(b,a) || (a.resourceDomain == b.resourceDomain && a.rootId == b.rootId && a.uri == b.uri);
}
const Group* group(const Snapshot& value, std::string_view id) noexcept {
  for (const auto& g : value.groups) if (g.id == id) return &g;
  return nullptr;
}
const Binding* binding(const Snapshot& value, std::string_view id) noexcept {
  for (const auto& b : value.bindings) if (b.id == id) return &b;
  return nullptr;
}
uint64_t wallMs() noexcept {
  const auto value = std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::system_clock::now().time_since_epoch()).count();
  return value < 0 ? 0 : static_cast<uint64_t>(value);
}
uint64_t elapsedMs() noexcept {
#if defined(_WIN32)
  return GetTickCount64();
#elif defined(__linux__) && defined(CLOCK_BOOTTIME)
  timespec now{}; if (clock_gettime(CLOCK_BOOTTIME,&now) != 0) return 0;
  return static_cast<uint64_t>(now.tv_sec) * 1000 + static_cast<uint64_t>(now.tv_nsec) / 1000000;
#else
  return static_cast<uint64_t>(std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::steady_clock::now().time_since_epoch()).count());
#endif
}
bool trustedNow(ManagedState& state, uint64_t* wall, uint64_t* elapsed) noexcept {
  const auto w = wallMs(), e = elapsedMs();
  if (!state.trustedTime || state.clockFailed || !w || !e || w < state.lastWallMs || e < state.lastElapsedMs) {
    state.clockFailed = true; return false;
  }
  state.lastWallMs = w; state.lastElapsedMs = e; *wall = w; *elapsed = e; return true;
}
bool managedCurrent(const GrantState& grant) noexcept {
  const auto owner = grant.owner.lock(); if (!owner || !owner->principal || !grant.sources) return false;
  const auto authority = owner->authority.lock(); if (!authority || !authority->managed) return false;
  uint64_t wall = 0, elapsed = 0;
  return trustedNow(*authority->managed,&wall,&elapsed) && wall >= owner->principal->authenticatedAtMs
      && wall < owner->principal->validUntilMs && elapsed < grant.sources->monotonicDeadlineMs;
}
void mutation(ManagedState& state) noexcept {
  if (state.mutationSequence != (std::numeric_limits<uint64_t>::max)()) ++state.mutationSequence;
}
bool Rate::available(uint64_t now, uint64_t rate, uint64_t period, uint64_t burst) const noexcept {
  if (!lastMs) return burst > 0;
  if (now < lastMs) return false;
  const auto delta = now - lastMs;
  return tokens || delta >= period || delta * rate / period > 0;
}
void Rate::consume(uint64_t now, uint64_t rate, uint64_t period, uint64_t burst) noexcept {
  if (!lastMs) tokens = burst;
  else if (now >= lastMs) {
    const auto delta = now - lastMs;
    const auto added = delta >= period * burst ? burst : delta * rate / period;
    tokens = (std::min)(burst,tokens + added);
  }
  if (tokens) --tokens;
  lastMs = now;
}
bool allowsPolicyUriAccess(std::string_view uri, bool writable) noexcept {
  return !writable || !uri.starts_with("appfile://");
}
bool filesystemActionRequiresWrite(const char* action) noexcept; bool platformManagedUriAllowed(const char* action, const char* uri, std::size_t uriLen) noexcept;  // Fail-closed：filesystem 写权限与 platform 非文件 URI 校验。
std::shared_ptr<const GrantSources> evaluate(const ManagedState& state, const Snapshot& snapshot,
    const OwnerState& owner, std::string_view uri, int32_t scopeKind,
    const std::vector<std::string>& scopes, uint64_t expiry, uint64_t wall, uint64_t elapsed) {
  if (!owner.principal) fail(OFSN_ERR_PERMISSION_DENIED);
  if (!expiry) fail();
  if (scopes.empty()) fail();
  if (scopes.size() > state.limits.grantScopes || scopes.size() > state.limits.sourcesPerGrant)
    fail(OFSN_ERR_RESOURCE_EXHAUSTED);
  if (uri.size() > state.limits.uriBytes) fail();
  const auto& principal = *owner.principal;
  if (wall < principal.authenticatedAtMs || expiry <= wall || expiry > principal.validUntilMs
      || expiry - wall > state.limits.maxGrantTtlMs
      || expiry - wall > (std::numeric_limits<uint64_t>::max)() - elapsed) fail(OFSN_ERR_PERMISSION_DENIED);
  auto result = std::make_shared<GrantSources>(); result->issuedPolicyRevision = snapshot.revision;
  result->chargedBytes = 2048 + scopes.size() * 1024 + uri.size() * 2;
  result->monotonicDeadlineMs = elapsed + expiry - wall;
  const FileSelector* root = nullptr;
  for (const auto& candidate : state.roots) {
    const FileSelector request{owner.domain,candidate.rootId,std::string(uri),scopeKind == OFSN_GRANT_SCOPE_SUBTREE};
    if (covers(candidate,request)) {
      if (root && root->rootId != candidate.rootId) fail(OFSN_ERR_PERMISSION_DENIED);
      root = &candidate;
    }
  }
  if (!root) fail(OFSN_ERR_PERMISSION_DENIED);
  result->rootId = root->rootId;
  const FileSelector requested{owner.domain,root->rootId,std::string(uri),scopeKind == OFSN_GRANT_SCOPE_SUBTREE};
  uint64_t steps = 0;
  std::set<std::string> seen;
  for (const auto& action : scopes) {
    if (!seen.insert(action).second) fail();
    const auto definition = state.definitions.find(action);
    if (definition == state.definitions.end() || definition->second.verification
        || !definition->second.managedAction) fail();
    if (definition->second.unit == "database") {
      if (scopeKind != OFSN_GRANT_SCOPE_EXACT || std::none_of(state.databaseMappings.begin(),state.databaseMappings.end(),
          [&](const auto& m) { return m.resourceDomain == owner.domain && m.rootId == root->rootId && m.uri == uri; }))
        fail(OFSN_ERR_PERMISSION_DENIED);
      if ((action == "database.execute" || action == "database.schema" || action == "database.transaction"
              || action == "database.sql_batch")
          && !allowsPolicyUriAccess(uri,true)) fail(OFSN_ERR_PERMISSION_DENIED);
    } else if (std::strcmp(definition->second.unit.c_str(), "filesystem_io") == 0
        || std::strcmp(definition->second.unit.c_str(), "filesystem_meta") == 0
        || std::strcmp(definition->second.unit.c_str(), "filesystem_watch") == 0
        || std::strcmp(definition->second.unit.c_str(), "filesystem_lock") == 0
        || std::strcmp(definition->second.unit.c_str(), "filesystem_acl") == 0) {
      if (!allowsPolicyUriAccess(uri, filesystemActionRequiresWrite(action.c_str()))) fail(OFSN_ERR_PERMISSION_DENIED);
    } else if (std::strcmp(definition->second.unit.c_str(), "platform") == 0
        || std::strcmp(definition->second.unit.c_str(), "secret_store") == 0
        || std::strcmp(definition->second.unit.c_str(), "app_shell") == 0) { if (!platformManagedUriAllowed(action.c_str(), uri.data(), uri.size())) fail(OFSN_ERR_PERMISSION_DENIED); } else fail(OFSN_ERR_PERMISSION_DENIED);
    const Binding* allow = nullptr;
    for (const auto& candidate : snapshot.bindings) {
      if (++steps > state.limits.evaluationSteps) fail(OFSN_ERR_RESOURCE_EXHAUSTED);
      const auto* selected = group(snapshot,candidate.groupId);
      if (!selected || !matches(candidate.principal,principal)
          || std::find(selected->actions.begin(),selected->actions.end(),action) == selected->actions.end()) continue;
      if (definition->second.unit == "database" && (candidate.resource.subtree || candidate.resource.uri != uri)) continue;
      if (candidate.deny) {
        if ((candidate.validUntilMs == 0 || candidate.validUntilMs > wall) && intersects(candidate.resource,requested))
          fail(OFSN_ERR_PERMISSION_DENIED);
      } else if (!allow && candidate.validUntilMs >= expiry && covers(candidate.resource,requested)) allow = &candidate;
    }
    if (!allow) fail(OFSN_ERR_PERMISSION_DENIED);
    result->actions.push_back(Source{action,allow->id,allow->groupId,allow->revision,group(snapshot,allow->groupId)->revision});
  }
  std::sort(result->actions.begin(),result->actions.end(),[](const auto& a,const auto& b) { return a.actionId < b.actionId; });
  return result;
}
uint64_t liveGrants(const AuthorityState& authority) noexcept {
  uint64_t count = 0;
  for (const auto& owner : authority.owners) for (const auto& grant : owner->grants) if (grant->alive) ++count;
  return count;
}
uint64_t retainedContexts(const AuthorityState& authority) noexcept {
  uint64_t count = 0;
  for (const auto& owner : authority.owners) count += owner->contexts.size();
  return count;
}
uint64_t policyRetainedBytes(const AuthorityState& authority) noexcept {
  if (!authority.managed) return 0;
  const auto& state = *authority.managed;
  uint64_t bytes = state.workingBytes + state.reservedBytes + (state.snapshot ? state.snapshot->bytes : 0)
      + state.sources.size() * 2048 + state.lastInput.size() * 2 + state.lastResult.size() * 2;
  for (const auto& m : state.databaseMappings)
    bytes += 512 + (m.logicalId.size()+m.resourceDomain.size()+m.rootId.size()+m.uri.size()+m.nativePath.size()
        +m.mariadb.host.size()+m.mariadb.database.size()+m.mariadb.user.size()+m.mariadb.password.size()
        +m.mariadb.charset.size()+m.mariadb.sslCa.size()+m.mariadb.sslCert.size()+m.mariadb.sslKey.size()) * 4 + m.catalogBytes;
  for (const auto& owner : authority.owners) {
    for (const auto& grant : owner->grants) bytes += grant->sources ? grant->sources->chargedBytes : 2048;
    // 旧Context继续持有终态来源，保守重复计费避免移表后漏账。
    for (const auto& context : owner->contexts)
      if (context->grant && context->grant->sources) bytes += context->grant->sources->chargedBytes;
  }
  for (const auto& source : state.sources) bytes += source.resourceDomain.capacity() * 4 + source.rootId.capacity() * 4;
  return bytes;
}
uint64_t retainedBytes(const AuthorityState& authority) noexcept {
  if (!authority.managed) return 0;
  const auto& state = *authority.managed;
  uint64_t bytes = 8192 + policyRetainedBytes(authority) + state.runtimeReservedBytes + state.auditRecords.size() * 1024;
  for (const auto& owner : authority.owners) {
    bytes += 4096 + owner->contexts.size() * 4096 + owner->resources.size() * 1024 + owner->tickets * 2048;
    bytes += (owner->subject.capacity() + owner->domain.capacity()) * 4;
    if (owner->principal) {
      const auto& p = *owner->principal;
      bytes += (p.issuer.capacity() + p.audience.capacity() + p.applicationId.capacity()
          + p.subjectId.capacity() + p.tenantId.capacity() + p.sessionId.capacity()) * 4;
    }
    for (const auto& resource : owner->resources)
      bytes += resource->payloadBytes + (resource->canonicalURI.capacity() + resource->rootId.capacity()) * 4;
  }
  return bytes;
}
bool reserveBytes(AuthorityState& authority,uint64_t bytes,bool policyWork) noexcept {
  auto& state = *authority.managed;
  if (policyWork) {
    const auto used = policyRetainedBytes(authority);
    if (used > state.limits.policyWorkingBytes || bytes > state.limits.policyWorkingBytes - used) return false;
  }
  // 未激活authority准备态也占同一Runtime总账，避免并发create放大额度。
  uint64_t total = authorityRegistry().policyPreparationBytes, limit = state.limits.managedBytesPerRuntime;
  for (const auto& entry : authorityRegistry().tokens) {
    if (entry.second.kind != TokenKind::Authority || !entry.second.authority->managed) continue;
    const auto& a = *entry.second.authority;
    limit = (std::min)(limit,a.managed->limits.managedBytesPerRuntime);
    const auto cost = retainedBytes(a);
    if (cost > limit || total > limit - cost) return false;
    total += cost;
  }
  if (total > limit || bytes > limit - total) return false;
  (policyWork ? state.reservedBytes : state.runtimeReservedBytes) += bytes; return true;
}
void releaseBytes(ManagedState& state,uint64_t bytes,bool policyWork) noexcept {
  auto& reserved = policyWork ? state.reservedBytes : state.runtimeReservedBytes;
  reserved = bytes <= reserved ? reserved - bytes : 0;
}
MemoryLease::~MemoryLease() {
  if (authority && bytes) {
    std::lock_guard lock(authorityRegistry().mutex);
    releaseBytes(*authority->managed,bytes);
  }
}
void requireAudit(ManagedState& state) {
  if (state.auditUsed >= state.limits.auditSlotsPerAuthority
      || state.auditSequence == (std::numeric_limits<uint64_t>::max)()) fail(OFSN_ERR_RESOURCE_EXHAUSTED);
  if (state.auditRecords.empty()) state.auditRecords.resize(static_cast<size_t>(state.limits.auditSlotsPerAuthority));
}
void recordAudit(ManagedState& state,const char* event,const OwnerState* owner,
    const GrantState* grant,std::string_view action,ofsn_status_t result,uint64_t resourceAlias) noexcept {
  if (state.auditUsed >= state.auditRecords.size()) return;
  // 动作来自已校验的目录（至多64字节），不复制主体、token、URI或Provider内容。
  if (action.empty()) action = event;
  std::array<char,385> escaped{}; size_t used = 0;
  static constexpr char hex[] = "0123456789abcdef";
  for (const auto byte : action) {
    const auto c = static_cast<unsigned char>(byte);
    if (c == '"' || c == '\\') { escaped[used++] = '\\'; escaped[used++] = byte; }
    else if (c < 0x20) {
      for (char prefix : std::string_view("\\u00")) escaped[used++] = prefix;
      escaped[used++] = hex[c >> 4]; escaped[used++] = hex[c & 15];
    } else escaped[used++] = byte;
  }
  uint64_t bindingRevision = 0, domainAlias = 0;
  if (grant && grant->sources) for (const auto& source : grant->sources->actions)
    if (source.actionId == action) bindingRevision = source.bindingRevision;
  if (owner) state.auditDomainAlias = owner->instance;
  if (owner) for (size_t i = 0; i < state.roots.size(); ++i)
    if (state.roots[i].resourceDomain == owner->domain) { domainAlias = i + 1; break; }
  auto& slot = state.auditRecords[static_cast<size_t>((state.auditHead + state.auditUsed++) % state.auditRecords.size())];
  std::snprintf(slot.data(),slot.size(),
      "{\"event\":\"%s\",\"sequence\":\"%llu\",\"subjectAlias\":\"%llu\",\"runtimeDomainAlias\":\"%llu\","
      "\"resourceDomainAlias\":\"%llu\",\"policyRevision\":\"%llu\",\"bindingRevision\":\"%llu\","
      "\"grantGeneration\":\"%llu\",\"action\":\"%s\",\"resourceAlias\":\"%llu\",\"result\":\"%s\",\"reason\":\"%d\"}\n",
      event,static_cast<unsigned long long>(++state.auditSequence),
      static_cast<unsigned long long>(owner ? owner->incarnation : 0),
      static_cast<unsigned long long>(state.auditDomainAlias),static_cast<unsigned long long>(domainAlias),
      static_cast<unsigned long long>(state.snapshot->revision),static_cast<unsigned long long>(bindingRevision),
      static_cast<unsigned long long>(grant ? grant->generation : 0),escaped.data(),
      static_cast<unsigned long long>(resourceAlias ? resourceAlias : grant ? grant->auditAlias : 0),
      result == OFSN_OK ? "committed" : "rejected",static_cast<int>(result));
}
void drainAudits() noexcept {
  static thread_local bool draining = false;
  if (authorityCallbackActive || draining) return;
  draining = true;
  std::array<std::shared_ptr<ManagedState>,32> states{};
  size_t count = 0;
  {
    std::lock_guard lock(authorityRegistry().mutex);
    for (const auto& entry : authorityRegistry().tokens) {
      if (entry.second.kind != TokenKind::Authority || !entry.second.authority->managed) continue;
      if (count == states.size()) break;
      states[count++] = entry.second.authority->managed;
    }
  }
  for (size_t i = 0; i < count; ++i) {
    auto& state = *states[i]; uint64_t budget = 0;
    {
      std::lock_guard lock(authorityRegistry().mutex);
      if (state.auditDraining) continue;
      state.auditDraining = true; budget = state.auditUsed;
    }
    // 每轮只送入口时已存在的有限记录；sink重入可追加，不能递归或无限延长本次drain。
    while (budget--) {
      std::array<char,1024> record{};
      {
        std::lock_guard lock(authorityRegistry().mutex);
        if (!state.auditUsed) break;
        record = state.auditRecords[static_cast<size_t>(state.auditHead)];
      }
      if (!tryEmitRuntimeAudit(record.data(),std::strlen(record.data()))) break;
      {
        std::lock_guard lock(authorityRegistry().mutex);
        state.auditRecords[static_cast<size_t>(state.auditHead)].fill(0);
        state.auditHead = (state.auditHead + 1) % state.auditRecords.size(); --state.auditUsed;
      }
    }
    { std::lock_guard lock(authorityRegistry().mutex); state.auditDraining = false; }
  }
  draining = false;
}
std::vector<SourceIndex> sourceIndex(const std::vector<std::shared_ptr<GrantState>>& grants,uint64_t budget) {
  uint64_t count = 0;
  uint64_t required = 0;
  for (const auto& grant : grants) if (grant->sources) {
    const auto owner = grant->owner.lock();
    const auto perSource = 2048 + (owner ? owner->domain.size() * 4 : 0) + grant->sources->rootId.size() * 4;
    if (grant->sources->actions.size() > (budget - required) / perSource) fail(OFSN_ERR_RESOURCE_EXHAUSTED);
    required += grant->sources->actions.size() * perSource;
    count += grant->sources->actions.size();
  }
  std::vector<SourceIndex> result; result.reserve(static_cast<size_t>(count));
  for (const auto& grant : grants) {
    const auto owner = grant->owner.lock();
    if (!grant->sources || !owner) continue;
    for (const auto& source : grant->sources->actions)
      result.push_back(SourceIndex{source.bindingId,source.groupId,source.actionId,owner->domain,
          grant->sources->rootId,grant,owner->principal});
  }
  std::sort(result.begin(),result.end(),[](const auto& a,const auto& b) {
    if (a.bindingId != b.bindingId) return a.bindingId < b.bindingId;
    if (a.groupId != b.groupId) return a.groupId < b.groupId;
    return a.actionId < b.actionId;
  });
  return result;
}
void invalidateManagedAuthoritiesForSuspend() noexcept {
  if (authorityCallbackActive) return;
  auto& registry = authorityRegistry();
  std::lock_guard lock(registry.mutex);
  for (const auto& entry : registry.tokens) {
    if (entry.second.kind != TokenKind::Authority || !entry.second.authority->managed) continue;
    const auto& authority = entry.second.authority;
    authority->closing = true;
    authority->managed->clockFailed = true;
    for (const auto& owner : authority->owners) deactivateOwner(owner);
  }
}
bool filesystemActionRequiresWrite(const char* action) noexcept {
  if (action == nullptr) return true;
  const auto matchesAction = [action](const char* expected) noexcept {
    return std::strcmp(action, expected) == 0;
  };
  return !matchesAction("filesystem.read")
      && !matchesAction("filesystem.stat")
      && !matchesAction("filesystem.list")
      && !matchesAction("filesystem.close")
      && !matchesAction("filesystem.watch")
      && !matchesAction("filesystem.metadata")
      && !matchesAction("filesystem.private_acl")
      && !matchesAction("filesystem.lock");
}
}
