#ifndef OPENFSN_OFSL_CPP_CORE_DATABASE_SESSION_INTERNAL_HPP_
#define OPENFSN_OFSL_CPP_CORE_DATABASE_SESSION_INTERNAL_HPP_

// 会话与仓储槽位的所有权和释放由数据库 Core 管理。
#include "database_internal.h"
#include "../../runtime/ofsn_l0_security.hpp"
#include "../../runtime/ofsn_security_limits.h"

#include <type_traits>

namespace ofsl::database::core_internal {

struct SessionSlot final {
  std::uint64_t identity = 0;
  std::unique_ptr<ofsn_database_session_t> session;
};

struct RepositorySlot final {
  std::uint64_t identity = 0;
  ofsn_database_session_t* sessionHandle = nullptr;
  std::string entityId;
  bool busy = false;
};

using SessionTable = runtime::l0::GenerationalHandleTable<SessionSlot, 16U>;
using RepositoryTable = runtime::l0::GenerationalHandleTable<RepositorySlot, 16U>;

struct SessionAuthSnapshot final {
  const void* identity = nullptr;
  std::array<std::uint8_t, 32> resourceToken{};
  std::string logicalDatabaseId;
#if defined(__EMSCRIPTEN__)
  std::string uri;
  std::string rootId;
  std::string webLockIdentity;
  std::string ownerToken;
  std::uint64_t owner = 0;
  std::uint32_t transactionWebLockLease = 0;
  bool writable = false;
  bool transaction = false;
#endif
  std::uint32_t schemaVersion = 0;
  Limits limits;
};

extern std::mutex sessionsMutex;
extern SessionTable sessions;
extern RepositoryTable repositories;

SessionSlot* findSession(ofsn_database_session_t*) noexcept;
RepositorySlot* findRepository(ofsn_database_repository_t*) noexcept;
ofsn_status_t captureSessionAuthSnapshot(ofsn_database_session_t*, SessionAuthSnapshot*);

struct RepositorySnapshot final {
  ofsn_database_session_t* sessionHandle = nullptr;
  std::string entityId;
};

class RepositoryLease final {
public:
  RepositoryLease(ofsn_database_repository_t* handle, RepositorySnapshot* output) : handle_(handle) {
    if (!output) { status_ = OFSN_ERR_NULL_PTR; return; }
    std::lock_guard lock(sessionsMutex);
    auto* slot = findRepository(handle);
    if (!slot) return;
    if (slot->busy) { status_ = OFSN_ERR_BUSY; return; }
    output->sessionHandle = slot->sessionHandle;
    output->entityId = slot->entityId;
    slot->busy = true;
    identity_ = slot->identity;
    status_ = OFSN_OK;
  }
  ~RepositoryLease() noexcept {
    if (!identity_) return;
    std::lock_guard lock(sessionsMutex);
    auto* slot = findRepository(handle_);
    if (slot && slot->identity == identity_) slot->busy = false;
  }
  RepositoryLease(const RepositoryLease&) = delete;
  RepositoryLease& operator=(const RepositoryLease&) = delete;
  ofsn_status_t status() const noexcept { return status_; }
private:
  ofsn_database_repository_t* handle_;
  std::uint64_t identity_ = 0;
  ofsn_status_t status_ = OFSN_ERR_NOT_INITIALIZED;
};

class SessionLease final {
public:
  explicit SessionLease(ofsn_database_session_t*);
  ~SessionLease() noexcept;
  SessionLease(const SessionLease&) = delete;
  SessionLease& operator=(const SessionLease&) = delete;
  void closeInvalid() noexcept;
  ofsn_status_t status() const noexcept { return status_; }
  ofsn_database_session_t& get() const noexcept { return *session_; }
private:
  ofsn_database_session_t* session_ = nullptr;
  ofsn_status_t status_ = OFSN_ERR_NOT_INITIALIZED;
};

template <typename Callback>
ofsn_status_t withDatabaseSessionRequest(std::chrono::steady_clock::time_point startedAt,
    const ofsn_context_t* context, ofsn_database_session_t* handle, const SessionAuthSnapshot& auth,
    runtime::DatabaseResourceRequest& request, Callback&& callback,
    [[maybe_unused]] ofsn_database_repository_t* webRepositoryHandle = nullptr,
    [[maybe_unused]] bool webSessionQuery = false) noexcept {
  return boundary([&]() -> ofsn_status_t {
#if defined(__EMSCRIPTEN__)
    std::shared_ptr<DatabaseWebAdmission> webAdmission;
    if (webRepositoryHandle != nullptr) {
      const auto admissionStatus = verifyRepositoryWebAdmission(context, webRepositoryHandle, handle,
          auth.identity, auth.logicalDatabaseId, auth.uri, auth.rootId, auth.webLockIdentity,
          auth.owner, auth.ownerToken, auth.schemaVersion, auth.writable, auth.transaction,
          auth.transactionWebLockLease, request.scope, &webAdmission);
      if (admissionStatus != OFSN_OK) return admissionStatus;
    } else if (webSessionQuery) {
      const auto admissionStatus = verifySessionQueryWebAdmission(context, handle,
          auth.identity, auth.logicalDatabaseId, auth.uri, auth.rootId, auth.webLockIdentity,
          auth.owner, auth.ownerToken, auth.schemaVersion, auth.writable, auth.transaction,
          auth.transactionWebLockLease, &webAdmission);
      if (admissionStatus != OFSN_OK) return admissionStatus;
    }
#endif
    request.logicalDatabaseId = auth.logicalDatabaseId;
    runtime::DatabaseOperationTarget target;
    auto status = runtime::beginDatabaseSessionOperation(context, auth.resourceToken.data(),
        auth.resourceToken.size(), auth.identity, &request, &target);
    if (status != OFSN_OK) return status;
    using CallbackType = std::remove_reference_t<Callback>;
    struct Invocation final {
      ofsn_database_session_t* handle;
      std::chrono::steady_clock::time_point startedAt;
      const void* expectedIdentity;
      CallbackType* callback;
      runtime::DatabaseOperationTarget* target;
#if defined(__EMSCRIPTEN__)
      bool requiresWebLock;
      std::shared_ptr<DatabaseWebAdmission> webAdmission;
#endif
    } invocation{handle, startedAt, auth.identity, &callback, &target
#if defined(__EMSCRIPTEN__)
      , (webRepositoryHandle != nullptr || webSessionQuery), std::move(webAdmission)
#endif
    };
    status = target.ticket.commitOwnedResource([](void*, void* raw) -> ofsn_status_t {
      auto& call = *static_cast<Invocation*>(raw);
      SessionLease lease(call.handle);
      if (lease.status() != OFSN_OK) return lease.status();
      auto& session = lease.get();
      if (&session != call.expectedIdentity) return OFSN_ERR_NOT_INITIALIZED;
#if defined(__EMSCRIPTEN__)
      if (call.requiresWebLock) {
        if (session.transaction) {
          if (call.webAdmission) return OFSN_ERR_PERMISSION_DENIED;
#if !defined(OFSL_DATABASE_OPFS_VALIDATION)
          if (session.transactionWebLock.get() == 0) return OFSN_ERR_NOT_SUPPORTED;
#endif
        } else {
#if !defined(OFSL_DATABASE_OPFS_VALIDATION)
          if (!call.webAdmission) return OFSN_ERR_NOT_SUPPORTED;
#endif
        }
      }
      const Deadline deadline = call.webAdmission ? call.webAdmission->deadline
          : call.startedAt + std::chrono::milliseconds(session.limits.timeoutMs);
#else
      const Deadline deadline = call.startedAt + std::chrono::milliseconds(session.limits.timeoutMs);
#endif
      const auto result = deadlineExpired(deadline) ? OFSN_ERR_TIMEOUT : boundary([&]() -> ofsn_status_t {
        return (*call.callback)(session, deadline, *call.target);
      });
      lease.closeInvalid();
      return result;
    }, &invocation);
#if defined(__EMSCRIPTEN__)
    releaseFinishedTransactionWebLock(handle, auth.identity);
#endif
    return status;
  });
}

}  // namespace ofsl::database::core_internal

#endif
