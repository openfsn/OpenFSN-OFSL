// @aiep ofsl-plan-0007-database-sqlite-mysql-unified-api#feature/db-session
#include "database_internal.h"
#include "database_mariadb_tls_factory.hpp"
#include "database_repository_mutation.hpp"
#include "database_session_internal.hpp"
#include "ofsn_database.h"
#include "../../runtime/ofsn_authority_internal.hpp"
#include "../../runtime/ofsn_context_internal.hpp"
#include "../../runtime/ofsn_exception_status.h"
#include "../../runtime/ofsn_utf8.h"

#include <algorithm>
#include <array>
#include <limits>
#include <memory>
#include <string_view>
#include <utility>

namespace ofsl::database {
using core_internal::captureSessionAuthSnapshot;
using core_internal::findRepository;
using core_internal::findSession;
using core_internal::RepositoryLease;
using core_internal::RepositorySnapshot;
using core_internal::RepositorySlot;
using core_internal::SessionAuthSnapshot;
using core_internal::SessionLease;
using core_internal::SessionSlot;
using core_internal::withDatabaseSessionRequest;
using core_internal::sessions;
using core_internal::sessionsMutex;
using core_internal::repositories;

namespace {
bool validText(const ofstd::TextStorage& text) noexcept {
  return text.find('\0') == text.npos && runtime::is_valid_utf8(
      reinterpret_cast<const std::uint8_t*>(text.data()), text.size());
}

ofsn_status_t parseOptions(const Json& input, Limits* limits) {
  if (!limits) return OFSN_ERR_NULL_PTR;
  if (input.kind == Json::Kind::null_value) return OFSN_OK;
  if (input.kind != Json::Kind::object) return OFSN_ERR_INVALID_ARG;
  const auto readBoundedUint = [&](const char* key, std::uint32_t minVal, std::uint32_t maxVal,
      std::uint32_t* target) -> ofsn_status_t {
    const auto& node = ofstd::canonicalJsonMember(input, key);
    if (node.kind == Json::Kind::null_value) return OFSN_OK;
    std::uint64_t val = 0;
    if (node.kind == Json::Kind::unsigned_integer) val = node.unsignedValue;
    else if (node.kind == Json::Kind::signed_integer && node.signedValue >= 0) val = static_cast<std::uint64_t>(node.signedValue);
    else return OFSN_ERR_INVALID_ARG;
    if (val < minVal || val > maxVal) return OFSN_ERR_INVALID_ARG;
    *target = static_cast<std::uint32_t>(val);
    return OFSN_OK;
  };
  std::uint32_t timeoutMs = static_cast<std::uint32_t>(limits->timeoutMs);
  if (auto st = readBoundedUint("timeoutMs", 1U, 300000U, &timeoutMs); st != OFSN_OK) return st;
  limits->timeoutMs = static_cast<std::int32_t>(timeoutMs);
  if (auto st = readBoundedUint("poolProfile", 1U, 4U, &limits->poolProfile); st != OFSN_OK) return st;
  if (auto st = readBoundedUint("readOnlyPoolSize", 1U, 64U, &limits->readOnlyPoolSize); st != OFSN_OK) return st;
  if (auto st = readBoundedUint("writePoolSize", 1U, 64U, &limits->writePoolSize); st != OFSN_OK) return st;
  for (const auto& member : input.members) {
    if (member.first != "tlsMode") continue;
    if (member.second.kind != Json::Kind::null_value) {
      if (member.second.kind != Json::Kind::string) return OFSN_ERR_INVALID_ARG;
      if (member.second.stringValue == "disabled") {
        limits->mariadbTlsDisabled = true;
      } else if (member.second.stringValue == "verify-full") {
        limits->mariadbTlsDisabled = false;
      } else {
        return OFSN_ERR_INVALID_ARG;
      }
    }
    break;
  }
  return OFSN_OK;
}

template <typename Callback>
ofsn_status_t withSession(std::chrono::steady_clock::time_point startedAt, const ofsn_context_t* context,
    ofsn_database_session_t* handle, const char* scope, Callback&& callback,
    [[maybe_unused]] bool requireWebAdmission = false) noexcept {
  return boundary([&]() -> ofsn_status_t {
    std::string ownerToken;
#if defined(__EMSCRIPTEN__)
    std::string logicalDatabaseId;
#endif
    std::array<std::uint8_t,32> resourceToken{};
    const void* identity = nullptr;
#if defined(__EMSCRIPTEN__)
    std::string sessionUri, sessionRootId, sessionNativePath, sessionOwnerToken;
    std::uint64_t sessionOwner = 0;
    std::uint32_t sessionSchemaVersion = 0;
    bool sessionWritable = false;
    std::shared_ptr<DatabaseWebAdmission> admission;
#endif
    {
      std::lock_guard lock(sessionsMutex);
      const auto* slot = findSession(handle);
      if (!slot) return OFSN_ERR_NOT_INITIALIZED;
      ownerToken = slot->session->ownerToken;
      resourceToken = slot->session->resourceToken;
      identity = slot->session.get();
#if defined(__EMSCRIPTEN__)
      logicalDatabaseId = slot->session->logicalDatabaseId;
      sessionUri = slot->session->uri;
      sessionRootId = slot->session->rootId;
      sessionNativePath = slot->session->webLockIdentity;
      sessionOwner = slot->session->owner;
      sessionOwnerToken = slot->session->ownerToken;
      sessionSchemaVersion = slot->session->schemaVersion;
      sessionWritable = slot->session->writable;
#endif
    }
#if defined(__EMSCRIPTEN__)
    if (requireWebAdmission) {
      admission = activeDatabaseWebAdmissionFor();
#if !defined(OFSL_DATABASE_OPFS_VALIDATION)
      if (!admission) return OFSN_ERR_NOT_SUPPORTED;
#endif
      if (admission) {
        if (admission->kind != DatabaseWebAdmissionKind::begin
            || admission->sessionHandle != reinterpret_cast<std::uintptr_t>(handle)
            || admission->sessionIdentity != identity) return OFSN_ERR_PERMISSION_DENIED;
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
      }
    }
#endif
    runtime::OperationTicket ticket;
    auto status = runtime::beginOwnedResourceOperation(reinterpret_cast<const uint8_t*>(ownerToken.data()),ownerToken.size(),
        context,resourceToken.data(),resourceToken.size(),runtime::ResourceKind::DatabaseSession,identity,scope,&ticket);
    if (status != OFSN_OK) {
      if (status == OFSN_ERR_PERMISSION_DENIED && std::string_view(scope) == "database.transaction") {
        std::lock_guard lock(sessionsMutex);
        const auto* slot = findSession(handle);
        if (slot && slot->session.get() == identity && slot->session->transaction
            && !slot->session->busy && !slot->session->disposing && !slot->session->disposed)
          slot->session->invalid = true;
      }
      return status;
    }
    struct Request {
      ofsn_database_session_t* handle;
      std::chrono::steady_clock::time_point started;
      Callback* callback;
#if defined(__EMSCRIPTEN__)
      std::shared_ptr<DatabaseWebAdmission> admission;
#endif
    };
    Request request{handle,startedAt,&callback
#if defined(__EMSCRIPTEN__)
      ,admission
#endif
    };
    status = ticket.commitOwnedResource([](void*, void* raw) -> ofsn_status_t {
      auto& r = *static_cast<Request*>(raw);
      SessionLease lease(r.handle);
      if (lease.status() != OFSN_OK) return lease.status();
      auto& session = lease.get();
#if defined(__EMSCRIPTEN__)
      const Deadline deadline = r.admission ? r.admission->deadline
          : r.started + std::chrono::milliseconds(session.limits.timeoutMs);
      auto result = deadlineExpired(deadline) ? OFSN_ERR_TIMEOUT : (*r.callback)(session,deadline);
      if (r.admission && result == OFSN_OK && session.transaction
          && !transferDatabaseWebAdmissionLease(r.admission, session)) {
        session.invalid = true;
        result = OFSN_ERR_INTERNAL;
      }
#else
      const Deadline deadline = r.started + std::chrono::milliseconds(session.limits.timeoutMs);
      const auto result = (*r.callback)(session,deadline);
#endif
      lease.closeInvalid();
      return result;
    },&request);
#if defined(__EMSCRIPTEN__)
    releaseFinishedTransactionWebLock(handle, identity);
#endif
    return status;
  });
}

ofsn_status_t checkOutput(std::uint8_t* output, std::uint64_t capacity, std::uint64_t* length) noexcept {
  if (!length || (!output && capacity)) return OFSN_ERR_NULL_PTR;
  return OFSN_OK;
}

}  // namespace

#if defined(OFSL_DATABASE_OPFS_VALIDATION) && defined(__EMSCRIPTEN__)
ofsn_status_t validationOpenOptionsTimeout(const Json& options, std::int32_t* timeout) noexcept {
  if (!timeout) return OFSN_ERR_NULL_PTR;
  return boundary([&]() -> ofsn_status_t {
    Limits limits;
    const auto status = parseOptions(options, &limits);
    if (status == OFSN_OK) *timeout = limits.timeoutMs;
    return status;
  });
}
#endif

ofsn_status_t open(std::chrono::steady_clock::time_point startedAt,
    const ofsn_context_t* context, const char* logicalId, std::uint64_t logicalIdLength,
    const Json& options, std::uint64_t, ofsn_database_session_t** output) noexcept {
  if (!output || (!logicalId && logicalIdLength)) return OFSN_ERR_NULL_PTR;
  return boundary([&]() -> ofsn_status_t {
    if (logicalIdLength == 0 || logicalIdLength > 64) return OFSN_ERR_INVALID_ARG;
    const ofstd::TextStorage id(logicalId, static_cast<std::size_t>(logicalIdLength));
    if (!validText(id)) return OFSN_ERR_INVALID_ARG;
    Limits limits;
    auto status = parseOptions(options, &limits);
    if (status != OFSN_OK) return status;
    Deadline deadline = startedAt + std::chrono::milliseconds(limits.timeoutMs);
    NativeMapping trusted;
    runtime::DatabaseTarget target;
    status = runtime::databaseTarget(context,id,&target);
    if (status != OFSN_OK) return status;
#if defined(__EMSCRIPTEN__)
    const auto webAdmission = activeDatabaseWebAdmissionFor();
#if !defined(OFSL_DATABASE_OPFS_VALIDATION)
    if (!webAdmission) return OFSN_ERR_NOT_SUPPORTED;
#endif
    if (webAdmission) {
      if (webAdmission->kind != DatabaseWebAdmissionKind::open || webAdmission->logicalId != id
          || webAdmission->timeoutMs != limits.timeoutMs
          || !sameDatabaseTarget(target, webAdmission->target)) return OFSN_ERR_PERMISSION_DENIED;
      status = matchDatabaseWebAdmissionContext(webAdmission, context);
      if (status != OFSN_OK) return status;
      if (deadlineExpired(webAdmission->deadline)) return OFSN_ERR_TIMEOUT;
      deadline = webAdmission->deadline;
    }
#endif
    trusted = {target.uri,target.owner,target.nativePath,target.rootId,target.ownerToken,target.schemaVersion,
        target.backend,target.mariadb};
    if (target.writable && trusted.uri.starts_with("appfile://")) return OFSN_ERR_PERMISSION_DENIED;
    runtime::OperationTicket ticket;
    status = runtime::beginOperation(nullptr, 0, context, trusted.uri, "database.open", &ticket, &trusted.owner);
    if (status != OFSN_OK) return status;
    auto candidate = std::make_unique<ofsn_database_session_t>();
    candidate->backend = trusted.backend;
    candidate->uri = trusted.uri;
#if defined(__EMSCRIPTEN__)
    candidate->rootId = target.rootId;
    candidate->webLockIdentity = target.nativePath;
#endif
    candidate->owner = trusted.owner;
    candidate->ownerToken = trusted.ownerToken;
    candidate->logicalDatabaseId = id;
    candidate->schemaVersion = trusted.schemaVersion;
    candidate->limits = limits;
    // 打开时锁存可信宿主模式；每次写入仍须重新检查当前 DatabaseTarget 与 Execute 授权。
    candidate->writable = target.writable;
    ofsn_database_session_t* raw = nullptr;
    auto work = [&]() -> ofsn_status_t {
      {
        std::lock_guard lock(sessionsMutex);
        if (sessions.activeCount() >= sessions.capacity()) return OFSN_ERR_RESOURCE_EXHAUSTED;
      }
      const auto opened = openNativeDatabase(trusted, *candidate, deadline);
      if (opened != OFSN_OK) return opened;
      std::int64_t actualSchemaVersion = -1;
      const auto schemaStatus = readSessionSchemaVersion(*candidate, deadline, &actualSchemaVersion);
      if (schemaStatus != OFSN_OK) return schemaStatus;
      if (actualSchemaVersion <= 0
          || static_cast<std::uint64_t>(actualSchemaVersion) != trusted.schemaVersion)
        return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
      if (deadlineExpired(deadline)) return OFSN_ERR_TIMEOUT;
      std::lock_guard lock(sessionsMutex);
      const std::uint64_t id = sessions.allocate();
      if (id == 0U) return OFSN_ERR_RESOURCE_EXHAUSTED;
      auto* slot = sessions.borrow(id);
      slot->identity = id;
      candidate->handleId = id;
      slot->session = std::move(candidate);
      raw = reinterpret_cast<ofsn_database_session_t*>(static_cast<std::uintptr_t>(id));
      return OFSN_OK;
    };
    runtime::ResourceReservation reservation;
    status = runtime::reserveTypedResource(reinterpret_cast<const uint8_t*>(trusted.ownerToken.data()),trusted.ownerToken.size(),
        runtime::ResourceKind::DatabaseSession,trusted.uri,trusted.rootId,64,sizeof(ofsn_database_session_t),&reservation);
    if (status != OFSN_OK) return status;
    auto* payload = candidate.get();
    auto cleanup = [](void* rawPtr) noexcept {
      std::unique_ptr<ofsn_database_session_t> retired;
      if (rawPtr != nullptr) {
        std::unique_lock<std::mutex> lock(sessionsMutex);
        auto* targetSession = static_cast<ofsn_database_session_t*>(rawPtr);
        const std::uint64_t id = targetSession->handleId;
        if (id != 0U) {
          if (auto* slot = sessions.borrow(id); slot && slot->session.get() == targetSession) {
            targetSession->disposing = true;
            targetSession->finished.wait(lock, [&] { return !targetSession->busy; });
            SessionSlot removed;
            if (sessions.release(id, &removed)) {
              retired = std::move(removed.session);
            }
          }
        }
      }
      // 原 R1 已等待所有 ticket；关闭不占用 Session mutex。
      retired.reset();
    };
    uint64_t resourceLength = 0;
    status = ticket.commitResource([](void* raw) -> ofsn_status_t { return (*static_cast<decltype(work)*>(raw))(); },
        &work,reservation,payload,cleanup,payload->resourceToken.data(),payload->resourceToken.size(),&resourceLength);
    if (status == OFSN_OK) *output = raw;
    return status;
  });
}

ofsn_status_t getRepository(std::chrono::steady_clock::time_point startedAt,
    const ofsn_context_t* context, ofsn_database_session_t* handle,
    const char* entityId, std::uint64_t entityIdLength,
    ofsn_database_repository_t** output) noexcept {
  if (!output || (!entityId && entityIdLength)) return OFSN_ERR_NULL_PTR;
  *output = nullptr;
  return boundary([&]() -> ofsn_status_t {
    if (!entityIdLength || entityIdLength > 64) return OFSN_ERR_INVALID_ARG;
    const std::string entity(entityId, static_cast<std::size_t>(entityIdLength));
    if (!validText(entity)) return OFSN_ERR_INVALID_ARG;

    SessionAuthSnapshot auth;
    auto status = captureSessionAuthSnapshot(handle, &auth);
    if (status != OFSN_OK) return status;
    runtime::DatabaseResourceRequest request;
    request.entityId = entity;
    request.scope = runtime::DatabaseScope::Open;
    request.resourceCode = runtime::DatabaseResourceCode::Entity;
    return withDatabaseSessionRequest(startedAt, context, handle, auth, request,
        [&](ofsn_database_session_t& session, const Deadline& deadline,
            const runtime::DatabaseOperationTarget& target) -> ofsn_status_t {
          if (target.database.schemaVersion != session.schemaVersion) return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
          if (deadlineExpired(deadline)) return OFSN_ERR_TIMEOUT;
          std::lock_guard lock(sessionsMutex);
          const auto* sessionSlot = findSession(handle);
          if (!sessionSlot || sessionSlot->session.get() != &session) return OFSN_ERR_NOT_INITIALIZED;
          if (session.childResources >= repositories.capacity()) return OFSN_ERR_RESOURCE_EXHAUSTED;
          const std::uint64_t repoId = repositories.allocate();
          if (repoId == 0U) return OFSN_ERR_RESOURCE_EXHAUSTED;
          auto* slot = repositories.borrow(repoId);
          slot->entityId = entity;
          slot->sessionHandle = handle;
          slot->busy = false;
          slot->identity = repoId;
          ++session.childResources;
          *output = reinterpret_cast<ofsn_database_repository_t*>(static_cast<std::uintptr_t>(repoId));
          return OFSN_OK;
        });
  });
}

// generated database C ABI 的 repository.remove typed operation 锚点。
ofsn_status_t remove(std::chrono::steady_clock::time_point startedAt,
    const ofsn_context_t* context, ofsn_database_repository_t* repository,
    const Json& entityId, std::uint64_t wireSize, std::uint8_t* output,
    std::uint64_t capacity, std::uint64_t* length) noexcept {
  if (checkOutput(output, capacity, length) != OFSN_OK) return OFSN_ERR_NULL_PTR;
  *length = 0;
  return boundary([&]() -> ofsn_status_t {
    RepositorySnapshot repositorySnapshot;
    RepositoryLease repositoryLease(repository, &repositorySnapshot);
    if (repositoryLease.status() != OFSN_OK) return repositoryLease.status();
    SessionAuthSnapshot auth;
    auto status = captureSessionAuthSnapshot(repositorySnapshot.sessionHandle, &auth);
    if (status != OFSN_OK) return status;
    runtime::DatabaseTarget catalogTarget;
    status = runtime::databaseTarget(context, auth.logicalDatabaseId, &catalogTarget);
    if (status != OFSN_OK) return status;
    if (catalogTarget.schemaVersion != auth.schemaVersion) return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
    if (!catalogTarget.catalog) return OFSN_ERR_PERMISSION_DENIED;
    const auto* entity = runtime::databaseEntity(*catalogTarget.catalog, repositorySnapshot.entityId);
    if (!entity) return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;

    runtime::DatabaseResourceRequest request;
    request.entityId = repositorySnapshot.entityId;
    request.scope = runtime::DatabaseScope::Execute;
    request.resourceCode = runtime::DatabaseResourceCode::Entity;
    request.keyFields.reserve(entity->primaryKey.size());
    for (const auto& key : entity->primaryKey) request.keyFields.emplace_back(key);
    return withDatabaseSessionRequest(startedAt, context, repositorySnapshot.sessionHandle, auth, request,
        [&](ofsn_database_session_t& session, const Deadline& deadline,
            const runtime::DatabaseOperationTarget& target) -> ofsn_status_t {
          if (target.database.schemaVersion != session.schemaVersion) return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
          if (!target.entity || target.entity->id != repositorySnapshot.entityId
              || target.keyFields.size() != entity->primaryKey.size()) return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
          if (wireSize > 1048576ULL) return OFSN_ERR_RESOURCE_EXHAUSTED;
          return runRepositoryRemoveSql(session, deadline, target, entityId, output, capacity, length);
        }, repository);
  });
}

ofsn_status_t encodeResult(const Json& value, Encoder encoder, const Limits& limits,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* length, const Deadline* deadline) noexcept {
  if (auto status = checkOutput(output, capacity, length); status != OFSN_OK) return status;
  return boundary([&]() -> ofsn_status_t {
    const auto maximum = static_cast<std::uint64_t>(limits.maxResultBytes);
    const ofstd::JsonBudget budget{maximum, maximum, 64, 65536};
    ofstd::ByteStorage bytes(static_cast<std::size_t>(maximum));
    std::uint64_t size = 0;
    const auto status = encoder(value, bytes.data(), maximum, &size, budget);
    if (status != OFSN_OK) return status;
    if (deadline && deadlineExpired(*deadline)) return OFSN_ERR_TIMEOUT;
    if ((output || capacity) && capacity < size) {
      *length = size;
      return OFSN_ERR_BUFFER_TOO_SMALL;
    }
    // 读取结果先完整编码到私有缓冲，再决定是否向调用者发布。
    if (!output && !capacity) { *length = size; return OFSN_OK; }
    std::copy_n(bytes.data(), static_cast<std::size_t>(size), output);
    *length = size;
    return OFSN_OK;
  });
}

#define OFSL_DATABASE_TRANSACTION_METHOD(name, operation, admission) \
ofsn_status_t name(std::chrono::steady_clock::time_point startedAt, const ofsn_context_t* context, \
    ofsn_database_session_t* handle) noexcept { \
  return withSession(startedAt, context, handle, "database.transaction", [&](auto& session, const auto& deadline) { \
    return runSessionTransaction(session, deadline, #operation); \
  }, admission); \
}
OFSL_DATABASE_TRANSACTION_METHOD(begin, begin, true)
OFSL_DATABASE_TRANSACTION_METHOD(commit, commit, false)
OFSL_DATABASE_TRANSACTION_METHOD(rollback, rollback, false)
#undef OFSL_DATABASE_TRANSACTION_METHOD

ofsn_status_t entityManagerDispose(ofsn_database_session_t* handle) noexcept {
  return boundary([&]() -> ofsn_status_t {
    std::string ownerToken;
    std::array<std::uint8_t,32> resourceToken{};
    const void* identity = nullptr;
    {
      std::lock_guard lock(sessionsMutex);
      const auto* slot = findSession(handle);
      if (!slot) return OFSN_ERR_NOT_INITIALIZED;
      auto& entry = *slot->session;
#if defined(OFSL_DATABASE_OPFS_VALIDATION) && defined(__EMSCRIPTEN__)
      if (entry.validationPinned) return OFSN_ERR_BUSY;
#endif
      if (entry.disposing || entry.disposed) return OFSN_ERR_BUSY;
      if (entry.busy) return OFSN_ERR_BUSY;
      if (entry.transaction && !entry.invalid) return OFSN_ERR_BUSY;
      if (entry.childResources != 0) return OFSN_ERR_BUSY;
      entry.disposing = true;
      ownerToken = slot->session->ownerToken;
      resourceToken = slot->session->resourceToken;
      identity = slot->session.get();
    }
    const auto status = runtime::closeOwnedResource(reinterpret_cast<const uint8_t*>(ownerToken.data()),ownerToken.size(),
        resourceToken.data(),resourceToken.size(),runtime::ResourceKind::DatabaseSession,identity,
        [](void* raw, void*) -> ofsn_status_t {
          auto& entry = *static_cast<ofsn_database_session_t*>(raw);
          {
            std::lock_guard lock(sessionsMutex);
#if defined(OFSL_DATABASE_OPFS_VALIDATION) && defined(__EMSCRIPTEN__)
            if (entry.validationPinned) return OFSN_ERR_BUSY;
#endif
            if (entry.busy || entry.disposed || (entry.transaction && !entry.invalid)
                || entry.childResources != 0) return OFSN_ERR_BUSY;
          }
          try {
            if (entry.invalid) {
              // 授权复核失败使会话失效时，先让 SOCI 析构回滚未提交事务，再关闭连接。
              entry.transactionHandle.reset();
              if (entry.sqliteImmediateTx && entry.connection) {
                try { *entry.connection << "ROLLBACK"; } catch (...) {}
                entry.sqliteImmediateTx = false;
              }
              entry.transaction = false;
            }
#if !defined(__EMSCRIPTEN__)
            entry.readPool.reset();
            entry.readPoolLastUsed.clear();
            entry.mariadbPoolConnectString.clear();
            entry.sqlitePoolPath.clear();
            entry.mariadbTlsFactory.reset();
#endif
            if (entry.connection) entry.connection->close();
          } catch (...) {
            return OFSN_ERR_INTERNAL;
          }
          { std::lock_guard lock(sessionsMutex); entry.db = nullptr; entry.mariadbHandle = nullptr; entry.disposed = true; }
          return OFSN_OK;
        },nullptr);
    if (status != OFSN_OK) {
      std::lock_guard lock(sessionsMutex);
      const auto* slot = findSession(handle);
      if (slot && slot->session.get() == identity) slot->session->disposing = false;
    }
#if defined(__EMSCRIPTEN__)
    else releaseFinishedTransactionWebLock(handle, identity);
#endif
    return status;
  });
}

ofsn_status_t entityRepositoryDispose(ofsn_database_repository_t* handle) noexcept {
  return boundary([&]() -> ofsn_status_t {
    std::lock_guard lock(sessionsMutex);
    auto* slot = findRepository(handle);
    if (!slot) return OFSN_ERR_NOT_INITIALIZED;
    if (slot->busy) return OFSN_ERR_BUSY;
    const auto* sessionSlot = findSession(slot->sessionHandle);
    if (!sessionSlot) return OFSN_ERR_NOT_INITIALIZED;
    auto& session = *sessionSlot->session;
    if (session.childResources == 0) return OFSN_ERR_INTERNAL;
    --session.childResources;
    repositories.release(slot->identity);
    return OFSN_OK;
  });
}
}  // namespace ofsl::database

ofsn_database_session::~ofsn_database_session() noexcept = default;
