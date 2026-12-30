// @aiep ofsl-plan-0007-database-sqlite-mysql-unified-api#feature/db-wasm
#include "database_web_lock.hpp"

#if defined(__EMSCRIPTEN__)
#include "database_internal.h"
#include "database_session_internal.hpp"
#include "../../runtime/ofsn_context_internal.hpp"
#include "../../runtime/ofsn_utf8.h"
#include <emscripten.h>
#include <algorithm>
#include <array>
#include <limits>
#include <mutex>
#include <unordered_map>
#include <utility>

EM_JS(void, ofsl_database_web_lock_release_js, (std::uint32_t lease), {
  const adapter = Module.__ofslDatabaseWebLocks;
  if (adapter && typeof adapter.release === 'function') adapter.release(lease);
});

namespace ofsl::database {
namespace {
constexpr std::size_t kMaximumPendingDatabaseWebAdmissions = 128;
std::mutex admissionsMutex;
std::unordered_map<std::uint64_t, std::shared_ptr<DatabaseWebAdmission>> admissions;
std::uint64_t nextAdmissionToken = 1;
thread_local std::uint64_t activeAdmissionToken = 0;

std::shared_ptr<DatabaseWebAdmission> findAdmission(std::uint64_t token) noexcept {
  if (!token) return {};
  try {
    std::lock_guard lock(admissionsMutex);
    const auto found = admissions.find(token);
    return found == admissions.end() ? std::shared_ptr<DatabaseWebAdmission>{} : found->second;
  } catch (...) { return {}; }
}

std::int32_t remainingMs(const DatabaseWebAdmission& admission) noexcept {
  const auto now = std::chrono::steady_clock::now();
  if (now >= admission.deadline) return 0;
  const auto remaining = admission.deadline - now;
  auto milliseconds = std::chrono::duration_cast<std::chrono::milliseconds>(remaining).count();
  if (std::chrono::duration_cast<std::chrono::steady_clock::duration>(std::chrono::milliseconds(milliseconds)) < remaining)
    ++milliseconds;
  return static_cast<std::int32_t>(std::clamp<std::int64_t>(milliseconds, 1, admission.timeoutMs));
}

void clearActive(std::uint64_t token) noexcept {
  if (activeAdmissionToken == token) activeAdmissionToken = 0;
}
}  // namespace

bool sameDatabaseTarget(const runtime::DatabaseTarget& left,
    const runtime::DatabaseTarget& right) noexcept {
  return left.uri == right.uri && left.rootId == right.rootId && left.nativePath == right.nativePath
      && left.owner == right.owner && left.schemaVersion == right.schemaVersion && left.writable == right.writable
      && left.catalog.get() == right.catalog.get();
}

ofsn_status_t storeDatabaseWebAdmission(std::shared_ptr<DatabaseWebAdmission> admission,
    std::uint64_t* output) noexcept {
  if (!admission || !output) return OFSN_ERR_NULL_PTR;
  try {
    std::lock_guard lock(admissionsMutex);
    if (admissions.size() >= kMaximumPendingDatabaseWebAdmissions
        || nextAdmissionToken == 0 || nextAdmissionToken == (std::numeric_limits<std::uint64_t>::max)())
      return OFSN_ERR_RESOURCE_EXHAUSTED;
    if (admission->kind == DatabaseWebAdmissionKind::begin
        || admission->kind == DatabaseWebAdmissionKind::repository
        || admission->kind == DatabaseWebAdmissionKind::sessionQuery) {
      for (const auto& [_, current] : admissions) {
        if (current && (current->kind == DatabaseWebAdmissionKind::begin
            || current->kind == DatabaseWebAdmissionKind::repository
            || current->kind == DatabaseWebAdmissionKind::sessionQuery)
            && current->sessionHandle == admission->sessionHandle
            && current->sessionIdentity == admission->sessionIdentity) return OFSN_ERR_BUSY;
      }
    }
    const auto token = nextAdmissionToken++;
    const auto [_, inserted] = admissions.emplace(token, std::move(admission));
    if (!inserted) return OFSN_ERR_RESOURCE_EXHAUSTED;
    *output = token;
    return OFSN_OK;
  } catch (...) { return OFSN_ERR_RESOURCE_EXHAUSTED; }
}

std::shared_ptr<DatabaseWebAdmission> activeDatabaseWebAdmissionFor(std::string_view logicalId) noexcept {
  auto admission = findAdmission(activeAdmissionToken);
  if (!admission) return {};
  if (!logicalId.empty() && (admission->kind != DatabaseWebAdmissionKind::open
      || admission->logicalId != logicalId)) return {};
  return admission;
}

ofsn_status_t matchDatabaseWebAdmissionContext(const std::shared_ptr<DatabaseWebAdmission>& admission,
    const ofsn_context_t* context) noexcept {
  if (!admission || !context || !admission->contextBinding) return OFSN_ERR_PERMISSION_DENIED;
  const auto current = runtime::borrowContextPermissionBinding(context);
  return current && current.get() == admission->contextBinding.get() ? OFSN_OK : OFSN_ERR_PERMISSION_DENIED;
}

bool transferDatabaseWebAdmissionLease(const std::shared_ptr<DatabaseWebAdmission>& admission,
    ofsn_database_session_t& session) noexcept {
  if (!admission || admission->kind != DatabaseWebAdmissionKind::begin || admission->lockLease == 0
      || session.transactionWebLock.get() != 0) return false;
  try {
    std::lock_guard lock(admissionsMutex);
    const auto found = admissions.find(activeAdmissionToken);
    if (activeAdmissionToken == 0 || found == admissions.end() || found->second != admission
        || admission->leaseTransferred || admission->lockLease == 0) return false;
    session.transactionWebLock.adopt(admission->lockLease);
    admission->lockLease = 0;
    admission->leaseTransferred = true;
    return true;
  } catch (...) { return false; }
}

void releaseDatabaseWebLock(std::uint32_t lease) noexcept {
  if (lease != 0) ofsl_database_web_lock_release_js(lease);
}

void releaseFinishedTransactionWebLock(ofsn_database_session_t* handle,
    const void* expectedIdentity) noexcept {
  DatabaseWebLockLease released;
  {
    std::lock_guard lock(core_internal::sessionsMutex);
    const auto* slot = core_internal::findSession(handle);
    if (!slot || (expectedIdentity && slot->session.get() != expectedIdentity)) return;
    auto& session = *slot->session;
    const bool connectionClosed = !session.connection || !session.connection->is_connected();
    if (session.transaction || (session.invalid && !connectionClosed)) return;
    released = std::move(session.transactionWebLock);
  }
  released.release();
}

ofsn_status_t verifyRepositoryWebAdmission(const ofsn_context_t* context,
    ofsn_database_repository_t* repository, ofsn_database_session_t* sessionHandle,
    const void* sessionIdentity, const std::string& logicalDatabaseId,
    const std::string& sessionUri, const std::string& sessionRootId,
    const std::string& sessionNativePath, std::uint64_t sessionOwner,
    const std::string& sessionOwnerToken, std::uint32_t sessionSchemaVersion,
    bool sessionWritable, bool sessionInTransaction, std::uint32_t transactionWebLockLease,
    runtime::DatabaseScope scope, std::shared_ptr<DatabaseWebAdmission>* outAdmission) noexcept {
  if (!outAdmission) return OFSN_ERR_NULL_PTR;
  outAdmission->reset();
  auto admission = activeDatabaseWebAdmissionFor();
  if (sessionInTransaction) {
    if (admission) return OFSN_ERR_PERMISSION_DENIED;
#if !defined(OFSL_DATABASE_OPFS_VALIDATION)
    if (transactionWebLockLease == 0) return OFSN_ERR_NOT_SUPPORTED;
#else
    (void)transactionWebLockLease;
#endif
    return OFSN_OK;
  }
#if !defined(OFSL_DATABASE_OPFS_VALIDATION)
  if (!admission) return OFSN_ERR_NOT_SUPPORTED;
#endif
  if (!admission) return OFSN_OK;
  if (admission->kind != DatabaseWebAdmissionKind::repository
      || admission->repositoryHandle != reinterpret_cast<std::uintptr_t>(repository)
      || admission->sessionHandle != reinterpret_cast<std::uintptr_t>(sessionHandle)
      || admission->sessionIdentity != sessionIdentity
      || admission->repositoryScope != scope) return OFSN_ERR_PERMISSION_DENIED;
  const auto contextStatus = matchDatabaseWebAdmissionContext(admission, context);
  if (contextStatus != OFSN_OK) return contextStatus;
  if (deadlineExpired(admission->deadline)) return OFSN_ERR_TIMEOUT;
  runtime::DatabaseTarget currentTarget;
  const auto targetStatus = runtime::databaseTarget(context, logicalDatabaseId, &currentTarget);
  if (targetStatus != OFSN_OK) return targetStatus;
  if (!sameDatabaseTarget(currentTarget, admission->target)
      || currentTarget.uri != sessionUri || currentTarget.rootId != sessionRootId
      || currentTarget.nativePath != sessionNativePath || currentTarget.owner != sessionOwner
      || currentTarget.ownerToken != sessionOwnerToken
      || currentTarget.schemaVersion != sessionSchemaVersion
      || currentTarget.writable != sessionWritable) return OFSN_ERR_PERMISSION_DENIED;
  *outAdmission = std::move(admission);
  return OFSN_OK;
}

ofsn_status_t verifySessionQueryWebAdmission(const ofsn_context_t* context,
    ofsn_database_session_t* sessionHandle, const void* sessionIdentity,
    const std::string& logicalDatabaseId, const std::string& sessionUri,
    const std::string& sessionRootId, const std::string& sessionNativePath,
    std::uint64_t sessionOwner, const std::string& sessionOwnerToken,
    std::uint32_t sessionSchemaVersion, bool sessionWritable, bool sessionInTransaction,
    std::uint32_t transactionWebLockLease, std::shared_ptr<DatabaseWebAdmission>* outAdmission) noexcept {
  if (!outAdmission) return OFSN_ERR_NULL_PTR;
  outAdmission->reset();
  auto admission = activeDatabaseWebAdmissionFor();
  if (sessionInTransaction) {
    if (admission) return OFSN_ERR_PERMISSION_DENIED;
#if !defined(OFSL_DATABASE_OPFS_VALIDATION)
    if (transactionWebLockLease == 0) return OFSN_ERR_NOT_SUPPORTED;
#else
    (void)transactionWebLockLease;
#endif
    return OFSN_OK;
  }
#if !defined(OFSL_DATABASE_OPFS_VALIDATION)
  if (!admission) return OFSN_ERR_NOT_SUPPORTED;
#endif
  if (!admission) return OFSN_OK;
  if (admission->kind != DatabaseWebAdmissionKind::sessionQuery
      || admission->sessionHandle != reinterpret_cast<std::uintptr_t>(sessionHandle)
      || admission->sessionIdentity != sessionIdentity
      || admission->repositoryScope != runtime::DatabaseScope::Query) return OFSN_ERR_PERMISSION_DENIED;
  const auto contextStatus = matchDatabaseWebAdmissionContext(admission, context);
  if (contextStatus != OFSN_OK) return contextStatus;
  if (deadlineExpired(admission->deadline)) return OFSN_ERR_TIMEOUT;
  runtime::DatabaseTarget currentTarget;
  const auto targetStatus = runtime::databaseTarget(context, logicalDatabaseId, &currentTarget);
  if (targetStatus != OFSN_OK) return targetStatus;
  if (!sameDatabaseTarget(currentTarget, admission->target)
      || currentTarget.uri != sessionUri || currentTarget.rootId != sessionRootId
      || currentTarget.nativePath != sessionNativePath || currentTarget.owner != sessionOwner
      || currentTarget.ownerToken != sessionOwnerToken
      || currentTarget.schemaVersion != sessionSchemaVersion
      || currentTarget.writable != sessionWritable) return OFSN_ERR_PERMISSION_DENIED;
  *outAdmission = std::move(admission);
  return OFSN_OK;
}

extern "C" ofsn_status_t ofsl_database_web_admission_prepare_session_query(const ofsn_context_t* context,
    ofsn_database_session_t* sessionHandle, std::uint64_t* outputToken,
    std::int32_t* outAlreadyLocked) noexcept {
  if (!outputToken || !outAlreadyLocked) return OFSN_ERR_NULL_PTR;
  *outputToken = 0;
  *outAlreadyLocked = 0;
  return boundary([&]() -> ofsn_status_t {
    const auto startedAt = std::chrono::steady_clock::now();
    std::string ownerToken, logicalId, sessionUri, sessionRootId, sessionNativePath;
    std::array<std::uint8_t, 32> resourceToken{};
    const void* sessionIdentity = nullptr;
    std::uint64_t sessionOwner = 0;
    std::uint32_t sessionSchemaVersion = 0;
    std::int32_t timeoutMs = 0;
    bool sessionWritable = false;
    {
      std::lock_guard lock(core_internal::sessionsMutex);
      const auto* sessionSlot = core_internal::findSession(sessionHandle);
      if (!sessionSlot) return OFSN_ERR_NOT_INITIALIZED;
      const auto& session = *sessionSlot->session;
      if (session.disposed || session.disposing || session.invalid) return OFSN_ERR_NOT_INITIALIZED;
      if (session.busy) return OFSN_ERR_BUSY;
#if defined(OFSL_DATABASE_OPFS_VALIDATION)
      if (session.validationPinned) return OFSN_ERR_BUSY;
#endif
      if (session.transaction) {
        if (session.transactionWebLock.get() != 0) { *outAlreadyLocked = 1; return OFSN_OK; }
#if !defined(OFSL_DATABASE_OPFS_VALIDATION)
        return OFSN_ERR_NOT_SUPPORTED;
#else
        *outAlreadyLocked = 1;
        return OFSN_OK;
#endif
      }
      ownerToken = session.ownerToken;
      resourceToken = session.resourceToken;
      logicalId = session.logicalDatabaseId;
      sessionUri = session.uri;
      sessionRootId = session.rootId;
      sessionNativePath = session.webLockIdentity;
      sessionOwner = session.owner;
      sessionSchemaVersion = session.schemaVersion;
      sessionWritable = session.writable;
      timeoutMs = session.limits.timeoutMs;
      sessionIdentity = &session;
    }
    auto binding = runtime::borrowContextPermissionBinding(context);
    if (!binding) return OFSN_ERR_PERMISSION_DENIED;
    runtime::DatabaseTarget target;
    auto status = runtime::databaseTarget(context, logicalId, &target);
    if (status != OFSN_OK) return status;
    if (target.uri != sessionUri || target.rootId != sessionRootId || target.nativePath != sessionNativePath
        || target.owner != sessionOwner || target.ownerToken != ownerToken
        || target.schemaVersion != sessionSchemaVersion || target.writable != sessionWritable)
      return OFSN_ERR_PERMISSION_DENIED;
    runtime::OperationTicket ticket;
    status = runtime::beginOwnedResourceOperation(reinterpret_cast<const std::uint8_t*>(ownerToken.data()),
        ownerToken.size(), context, resourceToken.data(), resourceToken.size(),
        runtime::ResourceKind::DatabaseSession, sessionIdentity, "database.query", &ticket);
    if (status != OFSN_OK) return status;
    ticket.abort();
    auto admission = std::make_shared<DatabaseWebAdmission>();
    admission->kind = DatabaseWebAdmissionKind::sessionQuery;
    admission->contextBinding = std::move(binding);
    admission->target = std::move(target);
    admission->logicalId = std::move(logicalId);
    admission->lockIdentity = admission->target.nativePath;
    if (admission->lockIdentity.empty() || admission->lockIdentity.size() > kDatabaseWebLockIdentityMaxBytes
        || admission->lockIdentity.find('\0') != std::string::npos
        || !runtime::is_valid_utf8(reinterpret_cast<const std::uint8_t*>(admission->lockIdentity.data()),
            admission->lockIdentity.size())) return OFSN_ERR_RESOURCE_EXHAUSTED;
    admission->sessionHandle = reinterpret_cast<std::uintptr_t>(sessionHandle);
    admission->sessionIdentity = sessionIdentity;
    admission->repositoryScope = runtime::DatabaseScope::Query;
    admission->timeoutMs = timeoutMs;
    admission->deadline = startedAt + std::chrono::milliseconds(timeoutMs);
    if (deadlineExpired(admission->deadline)) return OFSN_ERR_TIMEOUT;
    return storeDatabaseWebAdmission(std::move(admission), outputToken);
  });
}

extern "C" ofsn_status_t ofsl_database_web_admission_prepare_repository(const ofsn_context_t* context,
    ofsn_database_repository_t* repository, std::int32_t operationKind,
    std::uint64_t* outputToken, std::int32_t* outAlreadyLocked) noexcept {
  if (!outputToken || !outAlreadyLocked) return OFSN_ERR_NULL_PTR;
  *outputToken = 0;
  *outAlreadyLocked = 0;
  return boundary([&]() -> ofsn_status_t {
    if (operationKind != 1 && operationKind != 2) return OFSN_ERR_INVALID_ARG;
    const auto scope = operationKind == 1 ? runtime::DatabaseScope::Query : runtime::DatabaseScope::Execute;
    const char* const scopeName = operationKind == 1 ? "database.query" : "database.execute";
    const auto startedAt = std::chrono::steady_clock::now();
    std::string ownerToken, logicalId, sessionUri, sessionRootId, sessionNativePath;
    std::array<std::uint8_t, 32> resourceToken{};
    std::uintptr_t sessionHandle = 0;
    const void* sessionIdentity = nullptr;
    std::uint64_t sessionOwner = 0;
    std::uint32_t sessionSchemaVersion = 0;
    std::int32_t timeoutMs = 0;
    bool sessionWritable = false;
    {
      std::lock_guard lock(core_internal::sessionsMutex);
      const auto* repoSlot = core_internal::findRepository(repository);
      if (!repoSlot) return OFSN_ERR_NOT_INITIALIZED;
      if (repoSlot->busy) return OFSN_ERR_BUSY;
      auto* const rawSession = repoSlot->sessionHandle;
      const auto* sessionSlot = core_internal::findSession(rawSession);
      if (!sessionSlot) return OFSN_ERR_NOT_INITIALIZED;
      const auto& session = *sessionSlot->session;
      if (session.disposed || session.disposing || session.invalid) return OFSN_ERR_NOT_INITIALIZED;
      if (session.busy) return OFSN_ERR_BUSY;
#if defined(OFSL_DATABASE_OPFS_VALIDATION)
      if (session.validationPinned) return OFSN_ERR_BUSY;
#endif
      // 已处于本会话显式事务内时复用该会话持有的物理库 Web Lock，避免重入自死锁。
      if (session.transaction) {
        if (session.transactionWebLock.get() != 0) {
          *outAlreadyLocked = 1;
          return OFSN_OK;
        }
#if !defined(OFSL_DATABASE_OPFS_VALIDATION)
        return OFSN_ERR_NOT_SUPPORTED;
#else
        *outAlreadyLocked = 1;
        return OFSN_OK;
#endif
      }
      ownerToken = session.ownerToken;
      resourceToken = session.resourceToken;
      logicalId = session.logicalDatabaseId;
      sessionUri = session.uri;
      sessionRootId = session.rootId;
      sessionNativePath = session.webLockIdentity;
      sessionOwner = session.owner;
      sessionSchemaVersion = session.schemaVersion;
      sessionWritable = session.writable;
      timeoutMs = session.limits.timeoutMs;
      sessionHandle = reinterpret_cast<std::uintptr_t>(rawSession);
      sessionIdentity = &session;
    }
    if (operationKind == 2 && !sessionWritable) return OFSN_ERR_PERMISSION_DENIED;
    auto binding = runtime::borrowContextPermissionBinding(context);
    if (!binding) return OFSN_ERR_PERMISSION_DENIED;
    runtime::DatabaseTarget target;
    auto status = runtime::databaseTarget(context, logicalId, &target);
    if (status != OFSN_OK) return status;
    if (target.uri != sessionUri || target.rootId != sessionRootId || target.nativePath != sessionNativePath
        || target.owner != sessionOwner || target.ownerToken != ownerToken
        || target.schemaVersion != sessionSchemaVersion || target.writable != sessionWritable)
      return OFSN_ERR_PERMISSION_DENIED;
    if (operationKind == 2 && !target.writable) return OFSN_ERR_PERMISSION_DENIED;
    runtime::OperationTicket ticket;
    status = runtime::beginOwnedResourceOperation(reinterpret_cast<const std::uint8_t*>(ownerToken.data()),
        ownerToken.size(), context, resourceToken.data(), resourceToken.size(),
        runtime::ResourceKind::DatabaseSession, sessionIdentity, scopeName, &ticket);
    if (status != OFSN_OK) return status;
    ticket.abort();
    auto admission = std::make_shared<DatabaseWebAdmission>();
    admission->kind = DatabaseWebAdmissionKind::repository;
    admission->contextBinding = std::move(binding);
    admission->target = std::move(target);
    admission->logicalId = std::move(logicalId);
    admission->lockIdentity = admission->target.nativePath;
    if (admission->lockIdentity.empty() || admission->lockIdentity.size() > kDatabaseWebLockIdentityMaxBytes
        || admission->lockIdentity.find('\0') != std::string::npos
        || !runtime::is_valid_utf8(reinterpret_cast<const std::uint8_t*>(admission->lockIdentity.data()),
            admission->lockIdentity.size())) return OFSN_ERR_RESOURCE_EXHAUSTED;
    admission->sessionHandle = sessionHandle;
    admission->repositoryHandle = reinterpret_cast<std::uintptr_t>(repository);
    admission->sessionIdentity = sessionIdentity;
    admission->repositoryScope = scope;
    admission->timeoutMs = timeoutMs;
    admission->deadline = startedAt + std::chrono::milliseconds(timeoutMs);
    if (deadlineExpired(admission->deadline)) return OFSN_ERR_TIMEOUT;
    return storeDatabaseWebAdmission(std::move(admission), outputToken);
  });
}

DatabaseWebAdmission::~DatabaseWebAdmission() noexcept {
  // 未转交给事务的租约必须在挂起请求销毁时归还。
  releaseDatabaseWebLock(lockLease);
}

extern "C" ofsn_status_t ofsl_database_web_admission_details(std::uint64_t token,
    std::uint8_t* outputIdentity, std::uint64_t capacity, std::uint64_t* outputLength,
    std::int32_t* outputTimeoutMs) noexcept {
  if (!outputLength || !outputTimeoutMs || (!outputIdentity && capacity)) return OFSN_ERR_NULL_PTR;
  *outputLength = 0;
  *outputTimeoutMs = 0;
  const auto admission = findAdmission(token);
  if (!admission) return OFSN_ERR_NOT_INITIALIZED;
  const auto remaining = remainingMs(*admission);
  if (remaining < 1) return OFSN_ERR_TIMEOUT;
  *outputLength = admission->lockIdentity.size();
  *outputTimeoutMs = remaining;
  if (capacity < admission->lockIdentity.size()) return OFSN_ERR_BUFFER_TOO_SMALL;
  if (!admission->lockIdentity.empty())
    std::copy(admission->lockIdentity.begin(), admission->lockIdentity.end(), outputIdentity);
  return OFSN_OK;
}

extern "C" ofsn_status_t ofsl_database_web_admission_activate(std::uint64_t token,
    std::uint32_t lease) noexcept {
  if (!token || !lease) return OFSN_ERR_INVALID_ARG;
  try {
    std::lock_guard lock(admissionsMutex);
    const auto found = admissions.find(token);
    if (found == admissions.end()) return OFSN_ERR_NOT_INITIALIZED;
    auto& admission = *found->second;
    if (activeAdmissionToken != 0 || admission.lockLease != 0 || admission.leaseTransferred)
      return OFSN_ERR_BUSY;
    if (remainingMs(admission) < 1) return OFSN_ERR_TIMEOUT;
    admission.lockLease = lease;
    activeAdmissionToken = token;
    return OFSN_OK;
  } catch (...) { return OFSN_ERR_INTERNAL; }
}

extern "C" ofsn_status_t ofsl_database_web_admission_finish(std::uint64_t token,
    std::int32_t* outputTransferred) noexcept {
  if (!outputTransferred) return OFSN_ERR_NULL_PTR;
  *outputTransferred = 0;
  if (!token) return OFSN_ERR_INVALID_ARG;
  std::shared_ptr<DatabaseWebAdmission> retired;
  try {
    {
      std::lock_guard lock(admissionsMutex);
      const auto found = admissions.find(token);
      if (found == admissions.end()) return OFSN_ERR_NOT_INITIALIZED;
      if (activeAdmissionToken != token) return OFSN_ERR_PERMISSION_DENIED;
      retired = std::move(found->second);
      admissions.erase(found);
      *outputTransferred = retired->leaseTransferred ? 1 : 0;
      clearActive(token);
    }
    retired.reset();
    return OFSN_OK;
  } catch (...) { return OFSN_ERR_INTERNAL; }
}

extern "C" ofsn_status_t ofsl_database_web_admission_cancel(std::uint64_t token) noexcept {
  if (!token) return OFSN_ERR_INVALID_ARG;
  std::shared_ptr<DatabaseWebAdmission> retired;
  try {
    {
      std::lock_guard lock(admissionsMutex);
      const auto found = admissions.find(token);
      if (found == admissions.end()) return OFSN_ERR_NOT_INITIALIZED;
      retired = std::move(found->second);
      admissions.erase(found);
      clearActive(token);
    }
    retired.reset();
    return OFSN_OK;
  } catch (...) { return OFSN_ERR_INTERNAL; }
}
}  // namespace ofsl::database
#endif
