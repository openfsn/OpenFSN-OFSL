// @aiep ofsl-runtime-authorization-system-development-plan#feature/policy-runtime
#pragma once
#include "ofsn_authority_internal.hpp"
#include "ofsn_policy_json.hpp"
#include <map>
#include <memory>
#include <set>
#include <chrono>
#include <array>
#include <cstdint>
namespace ofsl::runtime {
struct GrantState;
struct OwnerState;
struct AuthorityState;
struct DatabaseCatalog;
namespace policy {
#define OFSN_POLICY_LIMITS(X) \
 X(identityBytes,256,4096) X(uriBytes,4096,16384) X(idBytes,64,64) \
 X(displayNameBytes,256,256) X(descriptionBytes,1024,1024) \
 X(policyJsonBytes,262144,1048576) X(jsonDepth,16,32) \
 X(groups,128,512) X(actionsPerGroup,64,256) X(bindings,512,2048) \
 X(grantScopes,64,256) X(sourcesPerGrant,64,256) X(selectorPathSegments,64,256) \
 X(retiredIds,4096,16384) X(evaluationSteps,65536,1048576) \
 X(policyWorkingBytes,8388608,33554432) X(authoritiesPerRuntime,8,32) \
 X(ownersPerAuthority,16,256) X(liveGrantsPerOwner,64,128) X(liveGrantsPerAuthority,1024,4096) \
 X(contextsPerOwner,64,1024) X(retainedContextsPerAuthority,1024,4096) \
 X(resourcesPerAuthority,1024,4096) X(ticketsPerOwner,128,1024) X(ticketsPerAuthority,256,4096) \
 X(ownerRotationsPerMinute,16,256) X(ownerRotationBurst,2,16) \
 X(policyPublicationsPerSecond,1,10) X(policyPublicationBurst,1,4) \
 X(auditSlotsPerAuthority,256,4096) X(auditRecordBytes,1024,1024) \
 X(managementResultBytes,4096,4096) X(managedBytesPerRuntime,67108864,268435456) \
 X(maxGrantTtlMs,3600000,3600000) X(maxSessionTtlMs,3600000,3600000)
struct Limits final {
#define OFSN_LIMIT_MEMBER(name, initial, hard) uint64_t name = initial;
  OFSN_POLICY_LIMITS(OFSN_LIMIT_MEMBER)
#undef OFSN_LIMIT_MEMBER
};
std::shared_ptr<const DatabaseCatalog> parseDatabaseCatalog(const Json&, const Limits&, uint32_t schemaVersion);
struct Principal final {
  std::string issuer, audience, applicationId, subjectId, sessionId;
  std::string tenantId;
  bool nullTenant = true;
  uint64_t authenticatedAtMs = 0, validUntilMs = 0;
};
struct PrincipalSelector final {
  Principal value;
  bool anySession = false;
};
struct FileSelector final { std::string resourceDomain, rootId, uri; bool subtree = false; };
// 仅由可信宿主创建时装配，生命周期归属于原 authority。
struct DatabaseMapping final {
  std::string logicalId, resourceDomain, rootId, uri, nativePath;
  std::uint32_t schemaVersion = 0;
  std::shared_ptr<const DatabaseCatalog> catalog;
  uint64_t catalogBytes = 0;
  bool writable = false;
  DatabaseBackendKind backend = DatabaseBackendKind::Sqlite;
  DatabaseMariaDbConfig mariadb;
};
struct Group final {
  std::string id;
  uint64_t revision = 0;
  std::vector<std::string> actions;
};
struct Binding final {
  std::string id, groupId;
  uint64_t revision = 0, validUntilMs = 0;
  PrincipalSelector principal;
  FileSelector resource;
  bool deny = false;
};
// 目录存在不代表受管可签发；只有已支持managed操作引用的action可进入策略。
struct Definition final { std::string unit, proofKind; bool verification = false, managedAction = false; };
struct Snapshot final {
  std::string targetId, policyEpoch, compatibilityId;
  uint64_t revision = 0;
  std::vector<Group> groups;
  std::vector<Binding> bindings;
  std::vector<std::pair<std::string,std::string>> groupBindings;
  std::set<std::string> retiredGroups, retiredBindings;
  uint64_t bytes = 0;
};
struct Source final {
  std::string actionId, bindingId, groupId;
  uint64_t bindingRevision = 0, groupRevision = 0;
};
struct GrantSources final {
  uint64_t issuedPolicyRevision = 0, monotonicDeadlineMs = 0;
  std::string rootId;
  std::vector<Source> actions;
  uint64_t chargedBytes = 0;
};
struct SourceIndex final {
  std::string bindingId, groupId, actionId, resourceDomain, rootId;
  std::weak_ptr<GrantState> grant;
  std::weak_ptr<const Principal> principal;
};
struct Rate final {
  uint64_t tokens = 0, lastMs = 0;
  bool available(uint64_t now, uint64_t perPeriod, uint64_t period, uint64_t burst) const noexcept;
  void consume(uint64_t now, uint64_t perPeriod, uint64_t period, uint64_t burst) noexcept;
};
struct ManagedState final {
  Limits limits;
  std::string targetId, runtimeDomainId, policyEpoch, managerEpoch, compatibilityId;
  std::map<std::string, Definition, std::less<>> definitions;
  std::vector<FileSelector> roots;
  std::vector<DatabaseMapping> databaseMappings;
  std::shared_ptr<const Snapshot> snapshot;
  uint64_t mutationSequence = 1, highWater = 0;
  uint64_t lastWallMs = 0, lastElapsedMs = 0;
  uint64_t workingBytes = 0;
  uint64_t reservedBytes = 0;
  uint64_t runtimeReservedBytes = 0;
  uint64_t auditUsed = 0;
  uint64_t auditHead = 0, auditSequence = 0, auditDomainAlias = 0;
  bool auditDraining = false;
  std::vector<std::array<char,1024>> auditRecords;
  std::vector<SourceIndex> sources;
  bool prepareActive = false, clockFailed = false;
  bool trustedTime = false;
  Rate ownerRate, publishRate;
  std::string lastOperation, lastInput, lastResult;
};
#if defined(__GNUC__) || defined(__clang__)
struct __attribute__((visibility("hidden"))) ActivationLease final {
#else
struct ActivationLease final {
#endif
  uint64_t bytes = 0;
  ActivationLease() = default;
  ActivationLease(const ActivationLease&) = delete;
  ActivationLease& operator=(const ActivationLease&) = delete;
  ActivationLease(ActivationLease&& other) noexcept;
  ActivationLease& operator=(ActivationLease&& other) noexcept;
  void release() noexcept;
  ~ActivationLease();
};
#if defined(__GNUC__) || defined(__clang__)
__attribute__((visibility("hidden")))
#endif
ofsn_status_t reserveAuthorityActivation(ActivationLease& activation);
#if defined(__GNUC__) || defined(__clang__)
__attribute__((visibility("hidden")))
#endif
ofsn_status_t registerAuthority(const std::shared_ptr<AuthorityState>& authority,
    ActivationLease& activation, std::uint8_t* tokenOutput);
Limits parseLimits(const Json& value);
Principal parsePrincipal(const Json& value, const Limits& limits);
std::shared_ptr<const Snapshot> parseSnapshot(const Json& value, const ManagedState& state);
void validateTransition(const Snapshot& previous, const Snapshot& next);
bool matches(const PrincipalSelector& selector, const Principal& principal) noexcept;
bool covers(const FileSelector& outer, const FileSelector& inner) noexcept;
bool intersects(const FileSelector& a, const FileSelector& b) noexcept;
const Group* group(const Snapshot& value, std::string_view id) noexcept;
const Binding* binding(const Snapshot& value, std::string_view id) noexcept;
uint64_t wallMs() noexcept;
uint64_t elapsedMs() noexcept;
bool trustedNow(ManagedState& state, uint64_t* wall, uint64_t* elapsed) noexcept;
bool managedCurrent(const GrantState& grant) noexcept;
void mutation(ManagedState& state) noexcept;
std::shared_ptr<const GrantSources> evaluate(const ManagedState& state, const Snapshot& snapshot,
    const OwnerState& owner, std::string_view uri, int32_t scopeKind,
    const std::vector<std::string>& scopes, uint64_t expiry, uint64_t wall, uint64_t elapsed);
uint64_t liveGrants(const AuthorityState& authority) noexcept;
uint64_t retainedContexts(const AuthorityState& authority) noexcept;
uint64_t retainedBytes(const AuthorityState& authority) noexcept;
uint64_t policyRetainedBytes(const AuthorityState& authority) noexcept;
bool reserveBytes(AuthorityState& authority,uint64_t bytes,bool policyWork = true) noexcept;
void releaseBytes(ManagedState& managed,uint64_t bytes,bool policyWork = true) noexcept;
struct MemoryLease final {
  std::shared_ptr<AuthorityState> authority;
  uint64_t bytes = 0;
  ~MemoryLease();
};
void requireAudit(ManagedState& managed);
void recordAudit(ManagedState& managed,const char* event,const OwnerState* owner = nullptr,
    const GrantState* grant = nullptr,std::string_view action = {},ofsn_status_t result = OFSN_OK,
    uint64_t resourceAlias = 0) noexcept;
bool tryEmitRuntimeAudit(const char* message,uint64_t length) noexcept;
void drainAudits() noexcept;
struct AuditDrain final { ~AuditDrain() noexcept { drainAudits(); } };
std::vector<SourceIndex> sourceIndex(const std::vector<std::shared_ptr<GrantState>>& grants,uint64_t budget);
void invalidateManagedAuthoritiesForSuspend() noexcept;
bool isPlatformManagedRootUri(const char* uri, std::size_t uriLen) noexcept;
}
}
