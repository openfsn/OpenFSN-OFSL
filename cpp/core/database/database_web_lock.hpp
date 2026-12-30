// @aiep ofsl-plan-0007-database-sqlite-mysql-unified-api#feature/db-wasm
#ifndef OPENFSN_OFSL_CPP_CORE_DATABASE_WEB_LOCK_HPP_
#define OPENFSN_OFSL_CPP_CORE_DATABASE_WEB_LOCK_HPP_

#if defined(__EMSCRIPTEN__)
#include <chrono>
#include <cstddef>
#include <cstdint>
#include <memory>
#include <string>
#include <string_view>
#include "../../runtime/ofsn_authority_internal.hpp"
#include "../../runtime/ofsn_context_internal.hpp"
#include "ofsn_database.h"
#include "ofsn_context.h"

namespace ofsl::database {

constexpr std::size_t kDatabaseWebLockIdentityMaxBytes = 8192;
enum class DatabaseWebAdmissionKind { open, begin, repository, sessionQuery };
struct DatabaseWebAdmission final {
  DatabaseWebAdmissionKind kind = DatabaseWebAdmissionKind::open;
  std::shared_ptr<runtime::ContextPermissionBinding> contextBinding;
  runtime::DatabaseTarget target;
  std::string logicalId;
  std::string lockIdentity;
  std::uintptr_t sessionHandle = 0;
  std::uintptr_t repositoryHandle = 0;
  const void* sessionIdentity = nullptr;
  runtime::DatabaseScope repositoryScope = runtime::DatabaseScope::Open;
  std::chrono::steady_clock::time_point deadline{};
  std::int32_t timeoutMs = 0;
  std::uint32_t lockLease = 0;
  bool leaseTransferred = false;
  ~DatabaseWebAdmission() noexcept;
};

bool sameDatabaseTarget(const runtime::DatabaseTarget&, const runtime::DatabaseTarget&) noexcept;
ofsn_status_t storeDatabaseWebAdmission(std::shared_ptr<DatabaseWebAdmission>, std::uint64_t*) noexcept;
std::shared_ptr<DatabaseWebAdmission> activeDatabaseWebAdmissionFor(std::string_view logicalId = {}) noexcept;
ofsn_status_t matchDatabaseWebAdmissionContext(const std::shared_ptr<DatabaseWebAdmission>&,
    const ofsn_context_t*) noexcept;
bool transferDatabaseWebAdmissionLease(const std::shared_ptr<DatabaseWebAdmission>&,
    ofsn_database_session_t&) noexcept;
ofsn_status_t verifyRepositoryWebAdmission(const ofsn_context_t* context,
    ofsn_database_repository_t* repository, ofsn_database_session_t* sessionHandle,
    const void* sessionIdentity, const std::string& logicalDatabaseId,
    const std::string& sessionUri, const std::string& sessionRootId,
    const std::string& sessionNativePath, std::uint64_t sessionOwner,
    const std::string& sessionOwnerToken, std::uint32_t sessionSchemaVersion,
    bool sessionWritable, bool sessionInTransaction, std::uint32_t transactionWebLockLease,
    runtime::DatabaseScope scope, std::shared_ptr<DatabaseWebAdmission>* outAdmission) noexcept;
ofsn_status_t verifySessionQueryWebAdmission(const ofsn_context_t* context,
    ofsn_database_session_t* sessionHandle, const void* sessionIdentity,
    const std::string& logicalDatabaseId, const std::string& sessionUri,
    const std::string& sessionRootId, const std::string& sessionNativePath,
    std::uint64_t sessionOwner, const std::string& sessionOwnerToken,
    std::uint32_t sessionSchemaVersion, bool sessionWritable, bool sessionInTransaction,
    std::uint32_t transactionWebLockLease, std::shared_ptr<DatabaseWebAdmission>* outAdmission) noexcept;
void releaseFinishedTransactionWebLock(ofsn_database_session_t* handle,
    const void* expectedIdentity) noexcept;

// 私有 Runtime 适配器授予的 Web 锁租约。
void releaseDatabaseWebLock(std::uint32_t lease) noexcept;

class DatabaseWebLockLease final {
public:
  DatabaseWebLockLease() noexcept = default;
  explicit DatabaseWebLockLease(std::uint32_t lease) noexcept : lease_(lease) {}
  ~DatabaseWebLockLease() noexcept { release(); }
  DatabaseWebLockLease(DatabaseWebLockLease&& other) noexcept : lease_(other.lease_) { other.lease_ = 0; }
  DatabaseWebLockLease& operator=(DatabaseWebLockLease&& other) noexcept {
    if (this != &other) { release(); lease_ = other.lease_; other.lease_ = 0; }
    return *this;
  }
  DatabaseWebLockLease(const DatabaseWebLockLease&) = delete;
  DatabaseWebLockLease& operator=(const DatabaseWebLockLease&) = delete;

  void adopt(std::uint32_t lease) noexcept {
    if (lease_ == 0) lease_ = lease;
  }
  void release() noexcept {
    const auto lease = lease_;
    lease_ = 0;
    if (lease != 0) releaseDatabaseWebLock(lease);
  }
  [[nodiscard]] std::uint32_t get() const noexcept { return lease_; }

private:
  std::uint32_t lease_ = 0;
};

}  // namespace ofsl::database

// These helpers are exported only by the Web database WASM target for its Runtime adapter.
namespace ofsl::database {
extern "C" {
ofsn_status_t ofsl_database_web_admission_prepare_open(const ofsn_context_t*, const std::uint8_t*,
    std::uint64_t, std::int32_t, std::uint64_t*) noexcept;
ofsn_status_t ofsl_database_web_admission_prepare_begin(const ofsn_context_t*, ofsn_database_session_t*,
    std::uint64_t*) noexcept;
ofsn_status_t ofsl_database_web_admission_prepare_repository(const ofsn_context_t*,
    ofsn_database_repository_t*, std::int32_t, std::uint64_t*, std::int32_t*) noexcept;
ofsn_status_t ofsl_database_web_admission_prepare_session_query(const ofsn_context_t*,
    ofsn_database_session_t*, std::uint64_t*, std::int32_t*) noexcept;
ofsn_status_t ofsl_database_web_admission_details(std::uint64_t, std::uint8_t*, std::uint64_t,
    std::uint64_t*, std::int32_t*) noexcept;
ofsn_status_t ofsl_database_web_admission_activate(std::uint64_t, std::uint32_t) noexcept;
ofsn_status_t ofsl_database_web_admission_finish(std::uint64_t, std::int32_t*) noexcept;
ofsn_status_t ofsl_database_web_admission_cancel(std::uint64_t) noexcept;
}
}  // namespace ofsl::database
#endif

#endif
