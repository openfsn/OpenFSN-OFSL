#ifndef OPENFSN_OFSL_CPP_CORE_DATABASE_INTERNAL_H_
#define OPENFSN_OFSL_CPP_CORE_DATABASE_INTERNAL_H_

#include "database_core.h"
#include "database_web_lock.hpp"
#include "ofsn_database.h"
#include "../../runtime/ofsn_exception_status.h"
#include "../../runtime/ofsn_authority_internal.hpp"
#include "../../../third_party/sqlite3/sqlite3.h"
#include <soci/session.h>
#include <soci/transaction.h>
#include <soci/sqlite3/soci-sqlite3.h>
#if !defined(__EMSCRIPTEN__)
#include <soci/connection-pool.h>
#endif

#include <chrono>
#include <array>
#include <cstdint>
#include <condition_variable>
#include <memory>
#include <mutex>
#include <string>
#include <string_view>
#include <vector>

namespace ofsl::database {
class MariaDbTlsBackendFactory;
using Json = ofstd::CanonicalJsonValue;
using Deadline = std::chrono::steady_clock::time_point;
#if defined(OFSL_DATABASE_OPFS_VALIDATION) && defined(__EMSCRIPTEN__)
using ValidationConfirm = void (*)(void*, const std::uint8_t*, std::uint64_t, std::int64_t) noexcept;
extern "C" void ofsl_validation_hold_after_confirmation();
extern "C" void ofsl_validation_record_confirmation(double, double, int);
#endif
inline bool deadlineExpired(const Deadline& deadline) noexcept {
  return std::chrono::steady_clock::now() >= deadline;
}
// 切换当前会话活跃进度截止时间；嵌套作用域退出时恢复外层截止时间。
class ActiveDeadline final {
public:
  ActiveDeadline(ofsn_database_session_t& session, const Deadline& deadline) noexcept;
  ~ActiveDeadline() noexcept;
  ActiveDeadline(const ActiveDeadline&) = delete;
  ActiveDeadline& operator=(const ActiveDeadline&) = delete;
private:
  ofsn_database_session_t& session_;
  const Deadline* previous_;
};
// SOCI 安装一次 Native SQLite busy hook；每次操作只在会话状态中切换截止时间。
class NativeBusyDeadline final {
public:
  NativeBusyDeadline(ofsn_database_session_t&, const Deadline&) noexcept;
  ~NativeBusyDeadline() noexcept;
  NativeBusyDeadline(const NativeBusyDeadline&) = delete;
  NativeBusyDeadline& operator=(const NativeBusyDeadline&) = delete;
  bool ready() const noexcept { return installed_; }
  void reset() noexcept { timedOut_ = false; }
  bool timedOut() const noexcept { return timedOut_; }
  int waitOne() noexcept;
private:
  ofsn_database_session_t& session_;
  Deadline deadline_;
  NativeBusyDeadline* previous_ = nullptr;
  bool installed_ = false, timedOut_ = false;
};
template <typename Callback>
ofsn_status_t boundary(Callback&& callback) noexcept {
  ofsn_status_t result = OFSN_ERR_INTERNAL;
  const auto status = runtime::invokeWithExceptionStatus([&] { result = callback(); });
  return status == OFSN_OK ? result : status;
}
struct Limits final {
  std::int32_t timeoutMs = 30000, maxRows = 1000, maxResultBytes = 1048576;
  std::int32_t maxValueBytes = 262144, maxSqlBytes = 65536, maxBindBytes = 1048576, maxParameters = 128;
  std::int32_t maxAffectedRows = 1000;
  std::uint32_t poolProfile = 0, readOnlyPoolSize = 0, writePoolSize = 0;
  bool mariadbTlsDisabled = false;
};
struct NativeMapping final {
  ofstd::TextStorage uri;
  std::uint64_t owner = 0;
  ofstd::TextStorage path, rootId, ownerToken;
  std::uint32_t schemaVersion = 0;
  runtime::DatabaseBackendKind backend = runtime::DatabaseBackendKind::Sqlite;
  runtime::DatabaseMariaDbConfig mariadb;
};
enum class SqlRole {
  info,
  internal,
  repositoryMetadata,
  repositoryFind,
  repositoryQuery,
  repositoryMutationMetadata,
  repositoryRemoveDml,
  repositoryRemoveByDml,
  repositoryInsertDml,
  repositoryUpdateDml,
  repositoryUpdateByDml,
  statementQuery,
  managedSchema,
  managedBatch
};
struct SqlPolicy final {
  SqlRole role;
  bool denied = false;
  ofsn_status_t callbackFailure = OFSN_OK;
  const runtime::DatabaseOperationTarget* target = nullptr;
  std::string_view metadataTable;
  bool sawSelect = false, sawRead = false, sawDelete = false, allowCatalogRead = false;
  const std::vector<const runtime::DatabaseField*>* insertFields = nullptr;
  bool sawInsert = false;
  const std::vector<const runtime::DatabaseField*>* updateFields = nullptr;
  bool sawUpdate = false;
  const std::vector<const runtime::DatabaseField*>* filterFields = nullptr;
};
// 同一 SOCI 会话上的 SQLite authorizer role guard；target 仅在当前受信操作内有效。
class Authorizer final {
public:
  Authorizer(ofsn_database_session_t&, SqlRole,
      const runtime::DatabaseOperationTarget* target = nullptr) noexcept;
  ~Authorizer() noexcept;
  Authorizer(const Authorizer&) = delete;
  Authorizer& operator=(const Authorizer&) = delete;
  SqlPolicy& policy() noexcept;
private:
  ofsn_database_session_t& session_;
  SqlPolicy previous_;
};
}  // namespace ofsl::database

// @aiep ofsl-plan-0007-database-sqlite-mysql-unified-api#feature/db-session
struct ofsn_database_session final {
  // 连接由 SOCI 管理；db/mariadbHandle 仅在各自后端用于安全加固、超时与事务状态检测。
  ofsl::runtime::DatabaseBackendKind backend = ofsl::runtime::DatabaseBackendKind::Sqlite;
  std::unique_ptr<soci::sqlite3_backend_factory> sqliteFactory;
  sqlite3* db = nullptr;
  void* mariadbHandle = nullptr;
  const ofsl::database::Deadline* activeDeadline = nullptr;
  ofsl::database::NativeBusyDeadline* activeBusy = nullptr;
  ofsl::ofstd::TextStorage uri;
#if defined(__EMSCRIPTEN__)
  ofsl::ofstd::TextStorage rootId;
  ofsl::ofstd::TextStorage webLockIdentity;
#endif
  std::uint64_t owner = 0;
  ofsl::ofstd::TextStorage ownerToken;
  std::array<std::uint8_t, 32> resourceToken{};
  std::string logicalDatabaseId;
  std::uint32_t schemaVersion = 0;
  std::uint64_t handleId = 0;
  std::uint64_t childResources = 0;
  ofsl::database::Limits limits;
  ofsl::database::SqlPolicy policy{ofsl::database::SqlRole::internal};
  bool writable = false, transaction = false, sqliteImmediateTx = false, busy = false, disposing = false, disposed = false, invalid = false;
#if defined(OFSL_DATABASE_OPFS_VALIDATION) && defined(__EMSCRIPTEN__)
  bool validationPinned = false;
  std::unique_ptr<ofsl::runtime::OperationTicket> validationTicket;
  void* validationObserver = nullptr;
  ofsl::database::ValidationConfirm validationConfirm = nullptr;
#endif
  std::condition_variable finished;
  // 事务析构可能回滚并触发 SQLite 回调；先销毁事务，再销毁连接，回调状态仍存活。
  // 声明在连接/事务之前，确保 owner 清理时先销毁物理资源、最后释放 Web Lock。
#if defined(__EMSCRIPTEN__)
  ofsl::database::DatabaseWebLockLease transactionWebLock;
#endif
  std::unique_ptr<soci::session> connection;
  std::unique_ptr<soci::transaction> transactionHandle;
#if !defined(__EMSCRIPTEN__)
  std::unique_ptr<ofsl::database::MariaDbTlsBackendFactory> mariadbTlsFactory;
  std::string sqlitePoolPath;
  std::string mariadbPoolConnectString;
  std::unique_ptr<soci::connection_pool> readPool;
  std::vector<std::chrono::steady_clock::time_point> readPoolLastUsed;
  std::chrono::milliseconds readPoolIdleTimeout{std::chrono::seconds(60)};
  std::uint64_t readPoolLeases = 0;
  std::uint64_t readPoolReturns = 0;
  std::uint64_t readPoolIdleEvictions = 0;
  std::uint64_t readPoolHealthRebuilds = 0;
  std::uint64_t readPoolRollbacks = 0;
  std::mutex readPoolMutex;
#endif
  ~ofsn_database_session() noexcept;
};

namespace ofsl::database {
inline ActiveDeadline::ActiveDeadline(ofsn_database_session_t& session, const Deadline& deadline) noexcept
    : session_(session), previous_(session.activeDeadline) {
  session_.activeDeadline = &deadline;
}
inline ActiveDeadline::~ActiveDeadline() noexcept { session_.activeDeadline = previous_; }

// 非事务态只读查询 RAII 租借守卫：有 readPool 时借出并做空闲淘汰/健康重建/归还前 ROLLBACK 清洗；
// 处于显式事务或未启用 readPool 时回退到会话主连接。
class ReadPoolLease final {
public:
  ReadPoolLease(ofsn_database_session_t& session, const Deadline& deadline) noexcept;
  ~ReadPoolLease() noexcept;
  ReadPoolLease(const ReadPoolLease&) = delete;
  ReadPoolLease& operator=(const ReadPoolLease&) = delete;
  ofsn_status_t status() const noexcept { return status_; }
  bool usingPool() const noexcept { return leased_; }
  soci::session& connection() const noexcept { return *connection_; }
private:
  ofsn_database_session_t& session_;
  soci::session* connection_ = nullptr;
  std::size_t slot_ = 0;
  bool leased_ = false;
  ofsn_status_t status_ = OFSN_ERR_NOT_INITIALIZED;
};
#if !defined(__EMSCRIPTEN__)
ofsn_status_t configurePooledSqliteConnection(ofsn_database_session_t& session, soci::session& pooled,
    const Deadline& deadline) noexcept;
ofsn_status_t configurePooledMariaDbConnection(ofsn_database_session_t& session, soci::session& pooled,
    const Deadline& deadline) noexcept;
#endif
#if defined(OFSL_DATABASE_OPFS_VALIDATION) && defined(__EMSCRIPTEN__)
// 仅供受控验证宿主持有会话身份；入场权限仍由 Core 的原有路径重验。
ofsn_status_t retainValidationSession(ofsn_database_session_t*) noexcept;
ofsn_status_t activateValidationSession(ofsn_database_session_t*, void*, ValidationConfirm) noexcept;
ofsn_status_t validationSessionTimeout(ofsn_database_session_t*, std::int32_t*) noexcept;
ofsn_status_t validationOpenOptionsTimeout(const Json&, std::int32_t*) noexcept;
ofsn_status_t cancelValidationSession(ofsn_database_session_t*) noexcept;
void releaseValidationSession(ofsn_database_session_t*) noexcept;
#endif
using Encoder = ofsn_status_t (*)(const Json&, std::uint8_t*, std::uint64_t, std::uint64_t*, const ofstd::JsonBudget&) noexcept;
ofsn_status_t openNativeDatabase(const NativeMapping&, ofsn_database_session_t&, const Deadline&) noexcept;
ofsn_status_t encodeResult(const Json&, Encoder, const Limits&, std::uint8_t*, std::uint64_t, std::uint64_t*, const Deadline*) noexcept;
ofsn_status_t runSessionTransaction(ofsn_database_session_t&, const Deadline&, const char*) noexcept;
ofsn_status_t readSessionSchemaVersion(ofsn_database_session_t&, const Deadline&, std::int64_t*) noexcept;
ofsn_status_t readSessionSchemaVersion(ofsn_database_session_t&, soci::session&, const Deadline&, std::int64_t*) noexcept;
ofsn_status_t validateSessionSchemaVersion(ofsn_database_session_t&, const Deadline&) noexcept;
ofsn_status_t validateSessionSchemaVersion(ofsn_database_session_t&, soci::session&, const Deadline&) noexcept;
ofsn_status_t runRepositoryFindSql(ofsn_database_session_t&, const Deadline&,
    const runtime::DatabaseOperationTarget&, const Json&, std::uint64_t, Json*) noexcept;
int sqliteAuthorizer(void*, int, const char*, const char*, const char*, const char*) noexcept;
int sqliteProgress(void*) noexcept;
int sqliteBusy(void*, int) noexcept;
}  // namespace ofsl::database
#endif
