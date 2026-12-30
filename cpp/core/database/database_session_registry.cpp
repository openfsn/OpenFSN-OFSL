// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave1c-security-baseline-and-fixes
// 数据库会话与仓储代际句柄表及生命周期租守卫（从 database_core.cpp 拆分）。
#include "database_session_internal.hpp"
#include "database_mariadb_tls_factory.hpp"
#include "ofsn_database.h"
#include "../../runtime/ofsn_authority_internal.hpp"
#include "../../runtime/ofsn_context_internal.hpp"
#include "../../runtime/ofsn_utf8.h"

#include <array>
#include <chrono>
#include <memory>
#include <string_view>
#include <utility>

namespace ofsl::database::core_internal {

std::mutex sessionsMutex;
SessionTable sessions(
    runtime::l0::resolveHandleLimit(runtime::l0::HandleLimitProfile::OsIoDefault),
    SessionTable::maxPlatformPointerGeneration());
RepositoryTable repositories(
    runtime::l0::resolveHandleLimit(runtime::l0::HandleLimitProfile::OsIoDefault),
    RepositoryTable::maxPlatformPointerGeneration());

#if defined(OFSL_DATABASE_OPFS_VALIDATION) && defined(__EMSCRIPTEN__)
thread_local ofsn_database_session_t* validationActiveSession = nullptr;
#endif

SessionSlot* findSession(ofsn_database_session_t* handle) noexcept {
  const auto identity = static_cast<std::uint64_t>(reinterpret_cast<std::uintptr_t>(handle));
  if (identity == 0U) return nullptr;
  auto* slot = sessions.borrow(identity);
  return (slot != nullptr && slot->identity == identity && slot->session) ? slot : nullptr;
}

RepositorySlot* findRepository(ofsn_database_repository_t* handle) noexcept {
  const auto identity = static_cast<std::uint64_t>(reinterpret_cast<std::uintptr_t>(handle));
  if (identity == 0U) return nullptr;
  auto* slot = repositories.borrow(identity);
  return (slot != nullptr && slot->identity == identity) ? slot : nullptr;
}

ofsn_status_t captureSessionAuthSnapshot(ofsn_database_session_t* handle,
    SessionAuthSnapshot* output) {
  if (!output) return OFSN_ERR_NULL_PTR;
  std::lock_guard lock(sessionsMutex);
  const auto* slot = findSession(handle);
  if (!slot) return OFSN_ERR_NOT_INITIALIZED;
  const auto& session = *slot->session;
  if (session.busy) return OFSN_ERR_BUSY;
  if (session.disposed || session.disposing || session.invalid) return OFSN_ERR_NOT_INITIALIZED;
  output->identity = slot->session.get();
  output->resourceToken = session.resourceToken;
  output->logicalDatabaseId = session.logicalDatabaseId;
#if defined(__EMSCRIPTEN__)
  output->uri = session.uri;
  output->rootId = session.rootId;
  output->webLockIdentity = session.webLockIdentity;
  output->ownerToken = session.ownerToken;
  output->owner = session.owner;
  output->transactionWebLockLease = session.transactionWebLock.get();
  output->writable = session.writable;
  output->transaction = session.transaction;
#endif
  output->schemaVersion = session.schemaVersion;
  output->limits = session.limits;
  return OFSN_OK;
}

SessionLease::SessionLease(ofsn_database_session_t* candidate) {
  std::lock_guard lock(sessionsMutex);
  const auto* slot = findSession(candidate);
  if (!slot) return;
  auto& entry = *slot->session;
  if (entry.busy) { status_ = OFSN_ERR_BUSY; return; }
#if defined(OFSL_DATABASE_OPFS_VALIDATION) && defined(__EMSCRIPTEN__)
  if (entry.validationPinned && validationActiveSession != candidate) { status_ = OFSN_ERR_BUSY; return; }
#endif
  if (entry.disposed || entry.disposing || entry.invalid) return;
  entry.busy = true;
  session_ = &entry;
  status_ = OFSN_OK;
}

SessionLease::~SessionLease() noexcept {
  if (!session_) return;
  std::lock_guard lock(sessionsMutex);
  session_->busy = false;
  session_->finished.notify_all();
}

void SessionLease::closeInvalid() noexcept {
  sqlite3* borrowed = nullptr;
  void* borrowedMariaDb = nullptr;
  {
    std::lock_guard lock(sessionsMutex);
    // 锁内绝不调用 is_connected()，避免 MariaDB 发起阻塞 mysql_ping 或因远端断连跳过句柄清理。
    if (!session_->invalid || !session_->connection) return;
    borrowed = session_->db;
    borrowedMariaDb = session_->mariadbHandle;
    session_->db = nullptr;
    session_->mariadbHandle = nullptr;
  }
  try {
    // SOCI 事务析构会尝试回滚未完成事务；先于拥有连接销毁它。
    session_->transactionHandle.reset();
    if (session_->sqliteImmediateTx) {
      try { *session_->connection << "ROLLBACK"; } catch (...) {}
      session_->sqliteImmediateTx = false;
    }
    session_->transaction = false;
#if !defined(__EMSCRIPTEN__)
    session_->readPool.reset();
    session_->readPoolLastUsed.clear();
    session_->mariadbPoolConnectString.clear();
    session_->sqlitePoolPath.clear();
    session_->mariadbTlsFactory.reset();
#endif
    session_->connection->close();
  } catch (...) {
    if (session_->backend == runtime::DatabaseBackendKind::Sqlite && session_->connection->is_connected()) {
      std::lock_guard lock(sessionsMutex);
      session_->db = borrowed;
      session_->mariadbHandle = borrowedMariaDb;
    }
  }
}

}  // namespace ofsl::database::core_internal

namespace ofsl::database {
#if defined(__EMSCRIPTEN__)
using core_internal::findSession;
using core_internal::sessionsMutex;

extern "C" ofsn_status_t ofsl_database_web_admission_prepare_open(const ofsn_context_t* context,
    const std::uint8_t* logicalIdBytes, std::uint64_t logicalIdLength, std::int32_t timeoutMs,
    std::uint64_t* outputToken) noexcept {
  if (!outputToken || (!logicalIdBytes && logicalIdLength)) return OFSN_ERR_NULL_PTR;
  *outputToken = 0;
  return boundary([&]() -> ofsn_status_t {
    if (!logicalIdLength || logicalIdLength > 64 || timeoutMs < 1 || timeoutMs > 300000)
      return OFSN_ERR_INVALID_ARG;
    const std::string logicalId(reinterpret_cast<const char*>(logicalIdBytes),
        static_cast<std::size_t>(logicalIdLength));
    if (logicalId.find('\0') != std::string::npos
        || !runtime::is_valid_utf8(reinterpret_cast<const std::uint8_t*>(logicalId.data()), logicalId.size()))
      return OFSN_ERR_INVALID_ARG;
    const auto startedAt = std::chrono::steady_clock::now();
    auto binding = runtime::borrowContextPermissionBinding(context);
    if (!binding) return OFSN_ERR_PERMISSION_DENIED;
    auto admission = std::make_shared<DatabaseWebAdmission>();
    admission->kind = DatabaseWebAdmissionKind::open;
    admission->contextBinding = std::move(binding);
    admission->logicalId = logicalId;
    admission->timeoutMs = timeoutMs;
    admission->deadline = startedAt + std::chrono::milliseconds(timeoutMs);
    auto status = runtime::databaseTarget(context, logicalId, &admission->target);
    if (status != OFSN_OK) return status;
    admission->lockIdentity = admission->target.nativePath;
    if (admission->lockIdentity.empty() || admission->lockIdentity.size() > kDatabaseWebLockIdentityMaxBytes
        || admission->lockIdentity.find('\0') != std::string::npos
        || !runtime::is_valid_utf8(reinterpret_cast<const std::uint8_t*>(admission->lockIdentity.data()),
            admission->lockIdentity.size())) return OFSN_ERR_RESOURCE_EXHAUSTED;
    runtime::OperationTicket ticket;
    status = runtime::beginOperation(nullptr, 0, context, admission->target.uri, "database.open",
        &ticket, &admission->target.owner);
    if (status != OFSN_OK) return status;
    ticket.abort();
    if (deadlineExpired(admission->deadline)) return OFSN_ERR_TIMEOUT;
    return storeDatabaseWebAdmission(std::move(admission), outputToken);
  });
}

extern "C" ofsn_status_t ofsl_database_web_admission_prepare_begin(const ofsn_context_t* context,
    ofsn_database_session_t* handle, std::uint64_t* outputToken) noexcept {
  if (!outputToken) return OFSN_ERR_NULL_PTR;
  *outputToken = 0;
  return boundary([&]() -> ofsn_status_t {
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
      std::lock_guard lock(sessionsMutex);
      const auto* slot = findSession(handle);
      if (!slot) return OFSN_ERR_NOT_INITIALIZED;
      const auto& session = *slot->session;
      if (session.busy || session.transaction || session.transactionWebLock.get() != 0) return OFSN_ERR_BUSY;
      if (session.disposed || session.disposing || session.invalid) return OFSN_ERR_NOT_INITIALIZED;
#if defined(OFSL_DATABASE_OPFS_VALIDATION)
      if (session.validationPinned) return OFSN_ERR_BUSY;
#endif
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
      sessionHandle = reinterpret_cast<std::uintptr_t>(handle);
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
        runtime::ResourceKind::DatabaseSession, sessionIdentity, "database.transaction", &ticket);
    if (status != OFSN_OK) return status;
    ticket.abort();
    auto admission = std::make_shared<DatabaseWebAdmission>();
    admission->kind = DatabaseWebAdmissionKind::begin;
    admission->contextBinding = std::move(binding);
    admission->target = std::move(target);
    admission->logicalId = std::move(logicalId);
    admission->lockIdentity = admission->target.nativePath;
    if (admission->lockIdentity.empty() || admission->lockIdentity.size() > kDatabaseWebLockIdentityMaxBytes
        || admission->lockIdentity.find('\0') != std::string::npos
        || !runtime::is_valid_utf8(reinterpret_cast<const std::uint8_t*>(admission->lockIdentity.data()),
            admission->lockIdentity.size())) return OFSN_ERR_RESOURCE_EXHAUSTED;
    admission->sessionHandle = sessionHandle;
    admission->sessionIdentity = sessionIdentity;
    admission->timeoutMs = timeoutMs;
    admission->deadline = startedAt + std::chrono::milliseconds(timeoutMs);
    if (deadlineExpired(admission->deadline)) return OFSN_ERR_TIMEOUT;
    return storeDatabaseWebAdmission(std::move(admission), outputToken);
  });
}
#endif

#if defined(OFSL_DATABASE_OPFS_VALIDATION) && defined(__EMSCRIPTEN__)
using core_internal::validationActiveSession;

ofsn_status_t retainValidationSession(ofsn_database_session_t* handle) noexcept {
  return boundary([&]() -> ofsn_status_t {
    std::string ownerToken;
    std::array<std::uint8_t, 32> resource{};
    const void* identity = nullptr;
    {
      std::lock_guard lock(sessionsMutex);
      const auto* slot = findSession(handle);
      if (!slot || slot->session->disposed || slot->session->disposing || slot->session->invalid)
        return OFSN_ERR_NOT_INITIALIZED;
      if (slot->session->busy || slot->session->validationPinned) return OFSN_ERR_BUSY;
      ownerToken = slot->session->ownerToken;
      resource = slot->session->resourceToken;
      identity = slot->session.get();
    }
    auto ticket = std::make_unique<runtime::OperationTicket>();
    const auto status = runtime::retainOwnedResource(reinterpret_cast<const std::uint8_t*>(ownerToken.data()),
        ownerToken.size(), resource.data(), resource.size(), runtime::ResourceKind::DatabaseSession,
        identity, ticket.get());
    if (status != OFSN_OK) return status;
    std::lock_guard lock(sessionsMutex);
    const auto* slot = findSession(handle);
    if (!slot || slot->session.get() != identity || slot->session->disposing || slot->session->invalid)
      return OFSN_ERR_NOT_INITIALIZED;
    if (slot->session->busy || slot->session->validationPinned) return OFSN_ERR_BUSY;
    slot->session->validationPinned = true;
    slot->session->validationTicket = std::move(ticket);
    return OFSN_OK;
  });
}

ofsn_status_t activateValidationSession(ofsn_database_session_t* handle, void* observer,
    ValidationConfirm confirm) noexcept {
  return boundary([&]() -> ofsn_status_t {
    std::lock_guard lock(sessionsMutex);
    const auto* slot = findSession(handle);
    if (!slot || !slot->session->validationPinned) return OFSN_ERR_NOT_INITIALIZED;
    if (validationActiveSession != nullptr) return OFSN_ERR_BUSY;
    validationActiveSession = handle;
    slot->session->validationObserver = observer;
    slot->session->validationConfirm = confirm;
    return OFSN_OK;
  });
}

ofsn_status_t validationSessionTimeout(ofsn_database_session_t* handle, std::int32_t* timeout) noexcept {
  if (!timeout) return OFSN_ERR_NULL_PTR;
  return boundary([&]() -> ofsn_status_t {
    std::lock_guard lock(sessionsMutex);
    const auto* slot = findSession(handle);
    if (!slot || !slot->session->validationPinned) return OFSN_ERR_NOT_INITIALIZED;
    *timeout = slot->session->limits.timeoutMs;
    return OFSN_OK;
  });
}

ofsn_status_t cancelValidationSession(ofsn_database_session_t* handle) noexcept {
  return boundary([&]() -> ofsn_status_t {
    sqlite3* db = nullptr;
    {
      std::lock_guard lock(sessionsMutex);
      const auto* slot = findSession(handle);
      if (!slot || !slot->session->validationPinned || !slot->session->busy) return OFSN_ERR_BUSY;
      slot->session->invalid = true;
      db = slot->session->db;
    }
    if (db) sqlite3_interrupt(db);
    return OFSN_OK;
  });
}

void releaseValidationSession(ofsn_database_session_t* handle) noexcept {
  std::unique_ptr<runtime::OperationTicket> ticket;
  {
    std::lock_guard lock(sessionsMutex);
    if (validationActiveSession == handle) validationActiveSession = nullptr;
    const auto* slot = findSession(handle);
    if (slot) {
      slot->session->validationPinned = false;
      slot->session->validationObserver = nullptr;
      slot->session->validationConfirm = nullptr;
      ticket = std::move(slot->session->validationTicket);
    }
  }
}
#endif
}  // namespace ofsl::database
