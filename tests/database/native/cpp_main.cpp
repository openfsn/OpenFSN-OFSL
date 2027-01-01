// @aiep ofsl-plan-0007-database-sqlite-mysql-unified-api#feature/db-shared-chain
#include "ofsn_database.h"
#include "Database.hpp"
#include "matrix_support.hpp"
#include "../../../cpp/core/database/database_internal.h"
#include "../../../cpp/core/database/database_session_internal.hpp"
#include "../../../third_party/sqlite3/sqlite3.h"
#include "soci_g0_preflight.hpp"
#ifdef _WIN32
#include "trusted_native_host_probe.hpp"
#endif

#include <algorithm>
#include <array>
#include <atomic>
#include <chrono>
#include <condition_variable>
#include <cstdint>
#include <cstdio>
#include <exception>
#include <iostream>
#include <map>
#include <mutex>
#include <string>
#include <thread>
#include <vector>

#include "sqlite_abi_entry_deadline.hpp"
#include "security_wave2_fixture.hpp"
#if defined(_WIN32) || (defined(__linux__) && !defined(__ANDROID__))
#include "independent_process_readback.hpp"
#endif

namespace {
using namespace database_matrix;

void error(ofsn_status_t status) {
  std::cout << "{\"ok\":false,\"error\":{\"code\":" << status << ",\"name\":"
      << json::quote(ofsn_status_name_get(status)) << ",\"module\":\"database\"}}" << std::endl;
}
void result(const std::string& value) { std::cout << "{\"ok\":true,\"json\":" << value << '}' << std::endl; }
bool lifecycleFlag(const Parsed& request, std::string_view name) {
  const auto* lifecycle = member(request, "lifecycle");
  const auto* flag = lifecycle ? member(*lifecycle, name) : nullptr;
  return flag && flag->kind == Parsed::Kind::boolean && flag->booleanValue;
}
ofsn_status_t lifecycleStatus(const Parsed& request, std::string_view name) {
  const auto* lifecycle = member(request, "lifecycle");
  const auto* value = lifecycle ? member(*lifecycle, name) : nullptr;
  if (!value) return OFSN_OK;
  if (value->kind != Parsed::Kind::number) return OFSN_ERR_INTERNAL;
  try {
    const auto status = json::readInteger<ofsn_status_t>(value->text);
    return status == OFSN_OK ? OFSN_ERR_INTERNAL : status;
  } catch (...) { return OFSN_ERR_INTERNAL; }
}

#include "sqlite_close_trace_gate.hpp"

struct GuardOpenOperation final {
  ofsn_database_session_open_operation_t* value = nullptr;
  ~GuardOpenOperation() { if (value) (void)ofsn_database_session_open_operation_destroy(value); }
};

struct GuardSession final {
  ofsn_database_session_t* value = nullptr;
  ~GuardSession() { if (value) (void)ofsn_database_session_dispose(value); }
};

struct GuardRepository final {
  ofsn_database_repository_t* value = nullptr;
  ~GuardRepository() { if (value) (void)ofsn_database_repository_dispose(value); }
};

void seedSchemaVersion(Fixture& fixture, std::uint32_t schemaVersion) {
  const auto path = pathUtf8(fixture.database);
  soci::connection_parameters parameters(soci::sqlite3, path.c_str());
  soci::session connection(parameters);
  connection << ("PRAGMA user_version = " + std::to_string(schemaVersion));
}

struct SchemaVersionOverride final {
  Fixture& fixture;
  bool active = false;
  explicit SchemaVersionOverride(Fixture& state) : fixture(state) {}
  void seed(std::uint32_t schemaVersion) {
    active = true;
    seedSchemaVersion(fixture, schemaVersion);
  }
  ~SchemaVersionOverride() noexcept {
    if (!active) return;
    try {
      seedSchemaVersion(fixture, fixture.schemaVersion);
    } catch (...) {
      std::fputs("schemaVersion 预算夹具恢复失败\n", stderr);
      std::terminate();
    }
  }
};

std::uint64_t ownerTickets(const Token& token) {
  auto& registry = ofsl::runtime::authorityRegistry();
  std::lock_guard lock(registry.mutex);
  const auto owner = ofsl::runtime::findOwner(token.data());
  if (!owner || !ofsl::runtime::ownerCurrent(owner)) throw std::runtime_error("无法观察受控 owner 的真实票据");
  return owner->tickets;
}

#include "sqlite_open_deadline.hpp"

#if defined(_WIN32) || (defined(__linux__) && !defined(__ANDROID__))
#include "sqlite_lock_deadline.hpp"
#endif

struct Harness final {
#ifdef _WIN32
  SqliteDeleteLog& sqliteLog;
  explicit Harness(SqliteDeleteLog& log) : sqliteLog(log) {}
#endif
  Fixture fixture;
  std::map<std::uint64_t, ofsn_database_session_t*> handles;
  std::map<std::uint64_t, ofsn_database_repository_t*> repositories;
  std::map<std::uint64_t, ofsn_database_cursor_t*> cursors;
  std::map<std::uint64_t, std::uint64_t> repositorySessions;
  std::uint64_t next = 1;
  ofsn_database_repository_t* lastDisposedRepository = nullptr;
  sqlite3* commitConnection = nullptr;
  ofsn_database_session_t* commitSession = nullptr;
  ~Harness() {
    for (const auto& item : cursors) (void)ofsn_database_cursor_dispose(item.second);
    for (const auto& item : repositories) (void)ofsn_database_repository_dispose(item.second);
    for (const auto& item : handles) (void)ofsn_database_session_dispose(item.second);
  }

  ofsn_database_session_t* session(const Parsed& request) {
    const auto& handle = required(arg(request, "session"), "handle");
    if (handle.kind != Parsed::Kind::number) return nullptr;
    const auto id = json::readInteger<std::uint64_t>(handle.text);
    const auto found = handles.find(id);
    return found == handles.end() ? nullptr : found->second;
  }

  ofsn_database_repository_t* repository(const Parsed& request) {
    const auto& handle = required(arg(request, "repository"), "handle");
    if (handle.kind != Parsed::Kind::number) return nullptr;
    const auto id = json::readInteger<std::uint64_t>(handle.text);
    const auto found = repositories.find(id);
    return found == repositories.end() ? nullptr : found->second;
  }

  ofsn_database_cursor_t* cursor(const Parsed& request) {
    const auto& handle = required(arg(request, "cursor"), "handle");
    if (handle.kind != Parsed::Kind::number) return nullptr;
    const auto id = json::readInteger<std::uint64_t>(handle.text);
    const auto found = cursors.find(id);
    return found == cursors.end() ? nullptr : found->second;
  }

  void disposeBudgetProbeResources(const Parsed& request) noexcept {
    const auto fail = [](const char* message) noexcept {
      std::fputs(message, stderr);
      std::terminate();
    };
    const auto& handle = required(arg(request, "repository"), "handle");
    const auto repositoryId = json::readInteger<std::uint64_t>(handle.text);
    const auto repositoryEntry = repositories.find(repositoryId);
    const auto ownerEntry = repositorySessions.find(repositoryId);
    if (repositoryEntry == repositories.end() || ownerEntry == repositorySessions.end())
      fail("预算探针清理无法解析仓库所属会话\n");
    const auto sessionId = ownerEntry->second;
    const auto repositoryStatus = ofsn_database_repository_dispose(repositoryEntry->second);
    if (repositoryStatus != OFSN_OK) fail("预算探针仓库释放失败\n");
    if (lastDisposedRepository == repositoryEntry->second) lastDisposedRepository = nullptr;
    repositories.erase(repositoryEntry);
    repositorySessions.erase(ownerEntry);
    const bool hasOtherRepositories = std::any_of(repositorySessions.begin(), repositorySessions.end(),
        [sessionId](const auto& item) { return item.second == sessionId; });
    if (hasOtherRepositories) return;
    const auto sessionEntry = handles.find(sessionId);
    if (sessionEntry == handles.end()) return;
    if (ofsn_database_session_dispose(sessionEntry->second) != OFSN_OK)
      fail("预算探针会话释放失败\n");
    handles.erase(sessionEntry);
  }

  void verifySdkReadAndRaii(Context& queryContext) {
    Parsed noOverrides;
    Context openContext(fixture, noOverrides, "database.open");
    const openfsn::OfslContext openAuth(openContext.value), queryAuth(queryContext.value);
    for (int pass = 0; pass < 2; ++pass) {
      // 离开本作用域由生成 SDK 析构器释放 Repository 和 Session，再读取同一真实文件。
      auto sessionRes = openfsn::database::Database::open(openAuth, "matrix", openfsn::nullopt);
      ofsl::test::check(sessionRes.ok(), "生成 C++ SDK 必须成功打开数据库会话");
      auto sdkSession = std::move(sessionRes.value());
      auto repoRes = sdkSession.getRepository(openAuth, "records");
      ofsl::test::check(repoRes.ok(), "生成 C++ SDK 必须成功获取仓库");
      auto sdkRepository = std::move(repoRes.value());
      openfsn::database::DatabaseValue key{};
      key.tag = openfsn::database::ValueTag::INT64;
      key.int64Value = 17;
      openfsn::database::EntityId id;
      id.key.set("id", std::move(key));
      const auto rowRes = sdkRepository.find(queryAuth, id);
      ofsl::test::check(rowRes.ok() && rowRes.value().has_value() && rowRes.value()->fields.size() == 2,
          "生成 C++ SDK 必须读取实体行");
      const auto* value = rowRes.value()->fields.find("value");
      ofsl::test::check(value != nullptr && value->tag == openfsn::database::ValueTag::INT64
          && value->int64Value.has_value() && *value->int64Value == 9007199254740995LL,
          "生成 C++ SDK 必须保留超过 2^53 的实体整数");
    }
  }

  template <typename Operation, typename Poll, typename Take, typename Destroy>
  void bufferResult(ofsn_status_t status, Operation* operation, Poll poll, Take take, Destroy destroy,
      ofsn_status_t* finalStatus = nullptr) {
    std::uint64_t length = 0;
    std::vector<std::uint8_t> bytes;
    if (status == OFSN_OK && operation) {
      (void)waitDatabaseOperation(operation, poll);
      status = take(operation, nullptr, 0, &length);
      if (status == OFSN_OK) {
        bytes.resize(static_cast<std::size_t>(length));
        status = take(operation, bytes.empty() ? nullptr : bytes.data(), bytes.size(), &length);
      }
    } else if (status == OFSN_OK) status = OFSN_ERR_INTERNAL;
    if (operation) {
      const auto cleanup = destroy(operation);
      if (status == OFSN_OK && cleanup != OFSN_OK) status = cleanup;
    }
    if (finalStatus) *finalStatus = status;
    if (status != OFSN_OK) return error(status);
    result(std::string(bytes.begin(), bytes.end()));
  }

  template <typename Operation, typename Poll, typename Take, typename Destroy>
  void bufferNullableResult(ofsn_status_t status, Operation* operation, Poll poll, Take take, Destroy destroy,
      ofsn_status_t expectedReadbackFailure = OFSN_OK) {
    if (expectedReadbackFailure != OFSN_OK) {
      if (status != OFSN_OK || !operation) {
        if (operation) (void)destroy(operation);
        return error(OFSN_ERR_INTERNAL);
      }
      (void)waitDatabaseOperation(operation, poll);
      constexpr std::uint64_t sentinelLength = 0xFEDCBA9876543210ULL;
      constexpr std::int32_t sentinelPresent = -1;
      std::array<std::uint8_t, 16> output;
      output.fill(0xA5);
      auto length = sentinelLength;
      auto present = sentinelPresent;
      const auto takeStatus = take(operation, output.data(), output.size(), &length, &present);
      const auto cleanup = destroy(operation);
      const bool outputsUntouched = length == sentinelLength && present == sentinelPresent
          && std::all_of(output.begin(), output.end(), [](std::uint8_t byte) { return byte == 0xA5; });
      if (takeStatus != expectedReadbackFailure || !outputsUntouched || cleanup != OFSN_OK)
        return error(OFSN_ERR_INTERNAL);
      return error(takeStatus);
    }
    std::uint64_t length = 0;
    std::int32_t present = 0;
    std::vector<std::uint8_t> bytes;
    if (status == OFSN_OK && operation) {
      (void)waitDatabaseOperation(operation, poll);
      status = take(operation, nullptr, 0, &length, &present);
      if (status == OFSN_OK && (present < 0 || present > 1)) status = OFSN_ERR_INTERNAL;
      if (status == OFSN_OK && present == 0) {
        if (length != 0) status = OFSN_ERR_INTERNAL;
        else {
          std::uint8_t empty{};
          status = take(operation, &empty, 0, &length, &present);
          if (status == OFSN_OK && (length != 0 || present != 0)) status = OFSN_ERR_INTERNAL;
        }
      } else if (status == OFSN_OK) {
        constexpr std::uint64_t shortLengthSentinel = 0xFEDCBA9876543210ULL;
        std::array<std::uint8_t, 1> shortBuffer{{0xA5}};
        auto shortLength = shortLengthSentinel;
        std::int32_t shortPresent = -1;
        const auto requiredLength = length;
        if (requiredLength <= shortBuffer.size()) status = OFSN_ERR_INTERNAL;
        else {
          const auto shortStatus = take(operation, shortBuffer.data(), shortBuffer.size(),
              &shortLength, &shortPresent);
            if (shortStatus != OFSN_ERR_BUFFER_TOO_SMALL || shortLength != requiredLength
                || shortBuffer[0] != 0xA5) status = OFSN_ERR_INTERNAL;
          else {
            bytes.resize(static_cast<std::size_t>(requiredLength));
            auto readbackLength = shortLengthSentinel;
            present = -1;
            status = take(operation, bytes.data(), bytes.size(), &readbackLength, &present);
            if (status == OFSN_OK && (readbackLength != requiredLength || present != 1))
              status = OFSN_ERR_INTERNAL;
          }
        }
      }
    } else if (status == OFSN_OK) status = OFSN_ERR_INTERNAL;
    if (operation) {
      const auto cleanup = destroy(operation);
      if (status == OFSN_OK && cleanup != OFSN_OK) status = cleanup;
    }
    if (status != OFSN_OK) return error(status);
    if (present == 0) return result("null");
    result(std::string(bytes.begin(), bytes.end()));
  }

  template <typename Operation, typename Poll, typename Take, typename Destroy>
  void voidResult(ofsn_status_t status, Operation* operation, Poll poll, Take take, Destroy destroy) {
    if (status == OFSN_OK && operation) {
      (void)waitDatabaseOperation(operation, poll);
      status = take(operation);
    } else if (status == OFSN_OK) status = OFSN_ERR_INTERNAL;
    if (operation) {
      const auto cleanup = destroy(operation);
      if (status == OFSN_OK && cleanup != OFSN_OK) status = cleanup;
    }
    if (status != OFSN_OK) return error(status);
    result("null");
  }

#include "sqlite_abi_entry_open_method.hpp"
  void observeOpenAdmission(Context& context, std::string_view id, const std::string& options) {
    const bool fileBefore = fs::exists(fixture.database);
    const auto optionsByteLength = options.size();
    CloseTraceGate gate;
    gate.connectionOnly = true;
    GuardOpenOperation opening;
    GuardSession session;
    ofsn_status_t entryStatus = OFSN_ERR_INTERNAL;
    {
      // 捕获此调用真实建立的 SQLite 连接，完成后立即撤销全局自动扩展。
      TraceRegistration registration(gate);
      entryStatus = ofsn_database_session_open(context.value, id.data(), id.size(),
          reinterpret_cast<const std::uint8_t*>(options.data()), optionsByteLength, &opening.value);
      if (entryStatus == OFSN_OK && opening.value) {
        (void)waitDatabaseOperation(opening.value, ofsn_database_session_open_operation_poll);
      }
      registration.cancel();
    }
    const bool operationPublished = opening.value != nullptr;
    const bool connectionObserved = gate.connection != nullptr;
    const bool fileAfter = fs::exists(fixture.database);
    std::string takeStatus = "null", sessionDestroyStatus = "null", operationDestroyStatus = "null";
    if (entryStatus == OFSN_OK && opening.value) {
      takeStatus = std::to_string(ofsn_database_session_open_operation_take_session(opening.value, &session.value));
    }
    const bool sessionPublished = session.value != nullptr;
    if (session.value) {
      const auto status = ofsn_database_session_dispose(session.value);
      sessionDestroyStatus = std::to_string(status);
      if (status == OFSN_OK) session.value = nullptr;
    }
    if (opening.value) {
      const auto status = ofsn_database_session_open_operation_destroy(opening.value);
      operationDestroyStatus = std::to_string(status);
      if (status == OFSN_OK) opening.value = nullptr;
    }
    const auto boolean = [](bool value) { return value ? "true" : "false"; };
    result("{\"entryStatus\":" + std::to_string(entryStatus)
        + ",\"optionsByteLength\":" + std::to_string(optionsByteLength)
        + ",\"operationPublished\":" + boolean(operationPublished)
        + ",\"connectionObserved\":" + boolean(connectionObserved)
        + ",\"fileBefore\":" + boolean(fileBefore) + ",\"fileAfter\":" + boolean(fileAfter)
        + ",\"fileCreated\":" + boolean(!fileBefore && fileAfter)
        + ",\"filePresenceUnchanged\":" + boolean(fileBefore == fileAfter)
        + ",\"takeStatus\":" + takeStatus + ",\"sessionPublished\":" + boolean(sessionPublished)
        + ",\"sessionDestroyStatus\":" + sessionDestroyStatus
        + ",\"operationDestroyStatus\":" + operationDestroyStatus + '}');
  }

#include "sqlite_queue_and_missing_methods.hpp"
#include "sqlite_commit_deadline_method.hpp"

  void dispatch(const Parsed& request) {
    const auto method = asString(required(request, "method"));
#if defined(_WIN32) || (defined(__linux__) && !defined(__ANDROID__))
    if (method == "open" && lifecycleFlag(request, "verifyIndependentProcessReadback"))
      verifyIndependentProcessReadback(fixture);
#endif
    if (method == "entityManagerDispose") {
      const auto& handleValue = required(arg(request, "session"), "handle");
      const auto id = json::readInteger<std::uint64_t>(handleValue.text);
      auto* handle = session(request);
      if (handle == commitSession) { commitConnection = nullptr; commitSession = nullptr; }
      const auto status = ofsn_database_session_dispose(handle);
      if (status != OFSN_OK) return error(status);
      handles.erase(id);
      return result("null");
    }
    if (method == "entityRepositoryDispose") {
      const auto& handleValue = required(arg(request, "repository"), "handle");
      const auto id = json::readInteger<std::uint64_t>(handleValue.text);
      auto* handle = repository(request);
      const auto status = ofsn_database_repository_dispose(handle);
      if (status != OFSN_OK) return error(status);
      lastDisposedRepository = handle;
      repositories.erase(id);
      repositorySessions.erase(id);
      return result("null");
    }
    if (method == "cursorDispose") {
      const auto& handleValue = required(arg(request, "cursor"), "handle");
      const auto id = json::readInteger<std::uint64_t>(handleValue.text);
      auto* handle = cursor(request);
      const auto status = ofsn_database_cursor_dispose(handle);
      if (status != OFSN_OK) return error(status);
      cursors.erase(id);
      return result("null");
    }
    if (method == "ownerCleanup") {
      const auto status = ofsn_database_owner_cleanup();
      if (status != OFSN_OK) return error(status);
      return result("null");
    }
    if (method == "observeSqlitePragmas") {
      int fkEnabled = -1;
      if (commitConnection) {
        (void)sqlite3_db_config(commitConnection, SQLITE_DBCONFIG_ENABLE_FKEY, -1, &fkEnabled);
      }
      const auto path = pathUtf8(fixture.database);
      soci::connection_parameters params(soci::sqlite3, path.c_str());
      soci::session probeConn(params);
      std::string journalMode;
      probeConn << "PRAGMA journal_mode;", soci::into(journalMode);
      return result("{\"foreignKeysEnabled\":" + std::string(fkEnabled == 1 ? "true" : "false")
          + ",\"journalMode\":" + json::quote(journalMode) + '}');
    }
    if (method == "observeReadPool") {
      auto* handle = session(request);
      std::lock_guard lock(ofsl::database::core_internal::sessionsMutex);
      const auto* slot = ofsl::database::core_internal::findSession(handle);
      if (!slot || !slot->session) return error(OFSN_ERR_NOT_INITIALIZED);
      auto& sess = *slot->session;
      std::lock_guard poolLock(sess.readPoolMutex);
      return result("{\"leases\":" + std::to_string(sess.readPoolLeases)
          + ",\"returns\":" + std::to_string(sess.readPoolReturns)
          + ",\"idleEvictions\":" + std::to_string(sess.readPoolIdleEvictions)
          + ",\"healthRebuilds\":" + std::to_string(sess.readPoolHealthRebuilds)
          + ",\"rollbacks\":" + std::to_string(sess.readPoolRollbacks)
          + ",\"poolSlots\":" + std::to_string(sess.readPoolLastUsed.size()) + '}');
    }
    if (method == "controlReadPool") {
      auto* handle = session(request);
      const auto action = asString(arg(request, "action"));
      ofsn_database_session_t* sessPtr = nullptr;
      {
        std::lock_guard lock(ofsl::database::core_internal::sessionsMutex);
        const auto* slot = ofsl::database::core_internal::findSession(handle);
        if (!slot || !slot->session) return error(OFSN_ERR_NOT_INITIALIZED);
        sessPtr = slot->session.get();
      }
      if (!sessPtr->readPool || sessPtr->readPoolLastUsed.empty()) return error(OFSN_ERR_NOT_INITIALIZED);
      if (action == "expireIdle") {
        std::lock_guard poolLock(sessPtr->readPoolMutex);
        sessPtr->readPoolIdleTimeout = std::chrono::milliseconds(1);
        for (auto& ts : sessPtr->readPoolLastUsed) ts -= std::chrono::seconds(5);
        return result("null");
      }
      if (action == "corruptSlot0") {
        {
          std::lock_guard poolLock(sessPtr->readPoolMutex);
          sessPtr->readPoolIdleTimeout = std::chrono::seconds(60);
        }
        sessPtr->readPool->at(0).close();
        return result("null");
      }
      if (action == "verifyPreReturnRollback") {
        const auto deadline = std::chrono::steady_clock::now() + std::chrono::seconds(5);
        std::uint64_t beforeRollbacks = 0;
        {
          std::lock_guard poolLock(sessPtr->readPoolMutex);
          beforeRollbacks = sessPtr->readPoolRollbacks;
        }
        bool wasInTx = false;
        {
          ofsl::database::ReadPoolLease lease(*sessPtr, deadline);
          if (lease.status() != OFSN_OK || !lease.usingPool()) return error(OFSN_ERR_INTERNAL);
          ofsl::database::Authorizer auth(*sessPtr, ofsl::database::SqlRole::internal);
          lease.connection().begin();
          auto* b = static_cast<soci::sqlite3_session_backend*>(lease.connection().get_backend());
          wasInTx = b && b->conn_ && sqlite3_get_autocommit(reinterpret_cast<sqlite3*>(b->conn_)) == 0;
        }
        std::uint64_t afterRollbacks = 0;
        {
          std::lock_guard poolLock(sessPtr->readPoolMutex);
          afterRollbacks = sessPtr->readPoolRollbacks;
        }
        bool cleanAfter = false;
        {
          ofsl::database::ReadPoolLease checkLease(*sessPtr, deadline);
          if (checkLease.status() != OFSN_OK) return error(OFSN_ERR_INTERNAL);
          auto* b = static_cast<soci::sqlite3_session_backend*>(checkLease.connection().get_backend());
          cleanAfter = b && b->conn_ && sqlite3_get_autocommit(reinterpret_cast<sqlite3*>(b->conn_)) != 0;
        }
        return result("{\"wasInTx\":" + std::string(wasInTx ? "true" : "false")
            + ",\"rolledBackOnReturn\":" + std::string(afterRollbacks == beforeRollbacks + 1 ? "true" : "false")
            + ",\"cleanAfterReturn\":" + std::string(cleanAfter ? "true" : "false") + '}');
      }
      return error(OFSN_ERR_INVALID_ARG);
    }
    const std::string_view scope = method == "open" || method == "getRepository" ? "database.open"
        : method == "find" || method == "findBy" || method == "findOneBy" || method == "count"
            || method == "query" || method == "probeSessionQuerySql" || method == "aggregate"
            || method == "openCursor" || method == "fetchPage" ? "database.query"
        : method == "insert" || method == "update" || method == "remove" || method == "updateBy"
            || method == "removeBy" || method == "upsert" || method == "insertMany"
            || method == "updateManyById" || method == "removeManyById" ? "database.execute"
        : method == "createTable" || method == "alterTable" || method == "dropTable"
            || method == "createIndex" || method == "dropIndex" || method == "listTables"
            || method == "describeTable" ? "database.schema"
        : method == "executeBatch" ? "database.sql_batch"
        : "database.transaction";
    Context context(fixture, request, scope);
    if (method == "open") {
      const auto id = asString(arg(request, "databaseId"));
      const auto& optionsArg = arg(request, "options");
      const auto options = canonical(optionsArg);
      if (lifecycleFlag(request, "observeAbiEntryDeadline")) return observeAbiEntryDeadline(context, id, options);
      if (lifecycleFlag(request, "observeOpenDeadline")) return observeOpenDeadline(context, id, options);
      if (lifecycleFlag(request, "verifyMissingFileNoCreate")) return observeMissingFileNoCreate(request, id, options);
      if (lifecycleFlag(request, "observeOpenAdmission"))
        return observeOpenAdmission(context, id, optionsArg.kind == Parsed::Kind::string ? std::string(asString(optionsArg)) : options);
      if (lifecycleFlag(request, "seedFindReadbackBudgetRows")) fixture.seedFindReadbackBudgetRows();
      ofsn_database_session_open_operation_t* operation = nullptr;
      CloseTraceGate capture;
      capture.connectionOnly = true;
      ofsn_status_t status;
      if (lifecycleFlag(request, "captureCommitConnection")) {
        TraceRegistration registration(capture);
        status = ofsn_database_session_open(context.value, id.data(), id.size(),
            reinterpret_cast<const std::uint8_t*>(options.data()), options.size(), &operation);
        if (status == OFSN_OK && operation) {
          (void)waitDatabaseOperation(operation, ofsn_database_session_open_operation_poll);
        }
        registration.cancel();
      } else {
        status = ofsn_database_session_open(context.value, id.data(), id.size(),
            reinterpret_cast<const std::uint8_t*>(options.data()), options.size(), &operation);
      }
      ofsn_database_session_t* handle = nullptr;
      if (status == OFSN_OK && operation) {
        (void)waitDatabaseOperation(operation, ofsn_database_session_open_operation_poll);
        status = ofsn_database_session_open_operation_take_session(operation, &handle);
      } else if (status == OFSN_OK) status = OFSN_ERR_INTERNAL;
      if (operation) {
        const auto cleanup = ofsn_database_session_open_operation_destroy(operation);
        if (status == OFSN_OK && cleanup != OFSN_OK) status = cleanup;
      }
      if (status != OFSN_OK) return error(status);
      if (!handle) return error(OFSN_ERR_INTERNAL);
      if (lifecycleFlag(request, "captureCommitConnection")) {
        if (!capture.connection) throw std::runtime_error("未捕获实际 SQLite 连接");
        commitSession = handle;
        commitConnection = capture.connection;
      }
      const auto number = next++;
      handles.emplace(number, handle);
      return result("{\"handle\":" + std::to_string(number) + "}");
    }

    if (method == "getRepository") {
      const auto& sessionValue = required(arg(request, "session"), "handle");
      const auto sessionId = json::readInteger<std::uint64_t>(sessionValue.text);
      auto* sessionHandle = session(request);
      const auto entityId = asString(arg(request, "entityId"));
      ofsn_database_repository_get_operation_t* operation = nullptr;
      const auto status = ofsn_database_repository_get(context.value, sessionHandle,
          entityId.data(), entityId.size(), &operation);
      ofsn_database_repository_t* repositoryHandle = nullptr;
      auto takeStatus = status;
      if (takeStatus == OFSN_OK && operation) {
        (void)waitDatabaseOperation(operation, ofsn_database_repository_get_operation_poll);
        takeStatus = ofsn_database_repository_get_operation_take_repository(operation, &repositoryHandle);
      } else if (takeStatus == OFSN_OK) takeStatus = OFSN_ERR_INTERNAL;
      if (operation) {
        const auto cleanup = ofsn_database_repository_get_operation_destroy(operation);
        if (takeStatus == OFSN_OK && cleanup != OFSN_OK) takeStatus = cleanup;
      }
      if (takeStatus != OFSN_OK) return error(takeStatus);
      if (!repositoryHandle) return error(OFSN_ERR_INTERNAL);
      const auto number = next++;
      repositories.emplace(number, repositoryHandle);
      repositorySessions.emplace(number, sessionId);
      return result("{\"handle\":" + std::to_string(number) + "}");
    }

    if (method == "find") {
      auto* repositoryHandle = repository(request);
      if (lifecycleFlag(request, "staleHandleAfterDisposeAndReopen") && lastDisposedRepository)
        repositoryHandle = lastDisposedRepository;
      if (lifecycleFlag(request, "verifySdkReadAndRaii")) verifySdkReadAndRaii(context);
      const auto id = canonical(arg(request, "id"));
      if (lifecycleFlag(request, "observeQueueDeadline")) return findQueueDeadline(context, repositoryHandle, id);
      ofsn_database_repository_find_operation_t* operation = nullptr;
      const auto status = ofsn_database_repository_find(context.value, repositoryHandle,
          reinterpret_cast<const std::uint8_t*>(id.data()), id.size(), &operation);
      return bufferNullableResult(status, operation,
          ofsn_database_repository_find_operation_poll,
          ofsn_database_repository_find_operation_take_json, ofsn_database_repository_find_operation_destroy,
          lifecycleStatus(request, "findTakeJsonExpectedError"));
    }

    if (method == "insert") {
      auto* repositoryHandle = repository(request);
      auto record = canonical(arg(request, "record"));
      const bool oversizedBudgetProbe = lifecycleFlag(request, "schemaBudgetPreflightOversizedInsert");
      const bool validBindingBudgetProbe = lifecycleFlag(request, "schemaBudgetPreflightValidBinding");
      SchemaVersionOverride schemaVersionOverride(fixture);
      if (oversizedBudgetProbe || validBindingBudgetProbe) {
        schemaVersionOverride.seed(fixture.schemaVersion + 1);
      }
      if (oversizedBudgetProbe) {
        const auto textValue = [](const std::string& value) {
          return std::string("{\"tag\":6,\"boolValue\":null,\"int64Value\":null,\"uint64Value\":null,"
              "\"float64Value\":null,\"textValue\":\"") + value
              + "\",\"bytesValue\":null,\"decimalValue\":null,\"dateValue\":null,\"utcDateTimeValue\":null}";
        };
        const std::string oversizedValue(262145, 'x');
        record = canonical(parse("{\"id\":" + textValue("budget-preflight")
            + ",\"value\":" + textValue(oversizedValue) + "}"));
      }
#if defined(_WIN32) || (defined(__linux__) && !defined(__ANDROID__))
      if (lifecycleFlag(request, "observeQueueDeadline") || lifecycleFlag(request, "observeReleaseDeadline"))
        return result(observeSqliteLockDeadline(fixture, context, repositoryHandle, record,
            lifecycleFlag(request, "observeReleaseDeadline")));
#endif
      if (lifecycleFlag(request, "observeLateMutationCommit"))
        return observeLateRelease(context, repositoryHandle, record);
      ofsn_database_repository_insert_operation_t* operation = nullptr;
      const auto status = ofsn_database_repository_insert(context.value, repositoryHandle,
          reinterpret_cast<const std::uint8_t*>(record.data()), record.size(), &operation);
      if (status == OFSN_OK && operation && lifecycleFlag(request, "cancelAfterReady")) {
        (void)waitDatabaseOperation(operation, ofsn_database_repository_insert_operation_poll);
        ofsl::test::expectStatus(ofsn_database_repository_insert_operation_cancel(operation),
            OFSN_ERR_BUSY,"已完成实体写入的取消必须过迟");
      }
      ofsn_status_t finalStatus = OFSN_ERR_INTERNAL;
      bufferResult(status, operation, ofsn_database_repository_insert_operation_poll,
          ofsn_database_repository_insert_operation_take_json,
          ofsn_database_repository_insert_operation_destroy, &finalStatus);
      const auto expectedStatus = oversizedBudgetProbe ? OFSN_ERR_RESOURCE_EXHAUSTED
          : OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
      if ((oversizedBudgetProbe || validBindingBudgetProbe) && finalStatus != expectedStatus)
        disposeBudgetProbeResources(request);
      return;
    }

    if (method == "update") {
      auto* repositoryHandle = repository(request);
      const auto id = canonical(arg(request, "id"));
      const auto patch = canonical(arg(request, "patch"));
      ofsn_database_repository_update_operation_t* operation = nullptr;
      const auto status = ofsn_database_repository_update(context.value, repositoryHandle,
          reinterpret_cast<const std::uint8_t*>(id.data()), id.size(),
          reinterpret_cast<const std::uint8_t*>(patch.data()), patch.size(), &operation);
      return bufferResult(status, operation,
          ofsn_database_repository_update_operation_poll,
          ofsn_database_repository_update_operation_take_json, ofsn_database_repository_update_operation_destroy);
    }

    if (method == "remove") {
      auto* repositoryHandle = repository(request);
      const auto id = canonical(arg(request, "id"));
      ofsn_database_repository_remove_operation_t* operation = nullptr;
      const auto status = ofsn_database_repository_remove(context.value, repositoryHandle,
          reinterpret_cast<const std::uint8_t*>(id.data()), id.size(), &operation);
      return bufferResult(status, operation,
          ofsn_database_repository_remove_operation_poll,
          ofsn_database_repository_remove_operation_take_json, ofsn_database_repository_remove_operation_destroy);
    }

#include "sqlite_query_dispatch.hpp"
#include "sqlite_managed_dispatch.hpp"

    auto* handle = session(request);
    if (method == "begin") {
      ofsn_database_session_begin_operation_t* operation = nullptr;
      const auto status = ofsn_database_session_begin(context.value, handle, &operation);
      return voidResult(status, operation, ofsn_database_session_begin_operation_poll,
          ofsn_database_session_begin_operation_take, ofsn_database_session_begin_operation_destroy);
    }
    if (method == "commit") {
      if (lifecycleFlag(request, "observeLateCommit")) return observeLateCommit(context, handle);
      if (lifecycleFlag(request, "observeAbiEntryFailure"))
        return result(observeVoidAbiEntryFailure<ofsn_database_session_commit_operation_t>(
            [&](auto** op) { return ofsn_database_session_commit(context.value, handle, op); },
            ofsn_database_session_commit_operation_poll, ofsn_database_session_commit_operation_take,
            ofsn_database_session_commit_operation_destroy));
      if (lifecycleFlag(request, "revokeAfterCommitEntry")) return commitAfterEntryRevoke(context, handle);
      ofsn_database_session_commit_operation_t* operation = nullptr;
#ifdef _WIN32
      if (lifecycleFlag(request, "blockJournalDeleteDuringCommit")) {
        JournalDeleteBlock block(sqliteLog, fixture.database);
        const auto status = ofsn_database_session_commit(context.value, handle, &operation);
        if (status == OFSN_OK && operation) {
          (void)waitDatabaseOperation(operation, ofsn_database_session_commit_operation_poll);
        }
        if (!block.observed()) {
          if (operation) (void)ofsn_database_session_commit_operation_destroy(operation);
          throw std::runtime_error("未观察到该回滚日志的一次 SQLite 删除失败");
        }
        return voidResult(status, operation, ofsn_database_session_commit_operation_poll,
            ofsn_database_session_commit_operation_take, ofsn_database_session_commit_operation_destroy);
      }
#endif
      const auto status = ofsn_database_session_commit(context.value, handle, &operation);
      return voidResult(status, operation, ofsn_database_session_commit_operation_poll,
          ofsn_database_session_commit_operation_take, ofsn_database_session_commit_operation_destroy);
    }
    if (method == "rollback") {
      ofsn_database_session_rollback_operation_t* operation = nullptr;
      const auto status = ofsn_database_session_rollback(context.value, handle, &operation);
      return voidResult(status, operation, ofsn_database_session_rollback_operation_poll,
          ofsn_database_session_rollback_operation_take, ofsn_database_session_rollback_operation_destroy);
    }
    error(OFSN_ERR_INVALID_ARG);
  }
};
}  // namespace

int main(int argc, char** argv) {
#if defined(_WIN32) || (defined(__linux__) && !defined(__ANDROID__))
  if (argc >= 2 && (std::string_view(argv[1]) == "--database-process-readback-write"
      || std::string_view(argv[1]) == "--database-process-readback-read")) {
    if (argc != 4) return 2;
    const std::string_view mode = std::string_view(argv[1]) == "--database-process-readback-write" ? "write" : "read";
    return runIndependentProcessReadbackChild(mode, argv[2], argv[3]);
  }
#endif
#ifdef _WIN32
  if (argc >= 2 && std::string_view(argv[1]) == "--trusted-host-probe") {
    if (argc != 3) {
      std::fprintf(stderr, "用法：ofsl_database_cpp_test.exe --trusted-host-probe <run-id>\n");
      return 2;
    }
    return runTrustedNativeHostProbe(argv[2]);
  }
  if (argc >= 2 && std::string_view(argv[1]) == "--trusted-host-probe-guest") {
    if (argc != 3) return 2;
    return runTrustedNativeHostProbeGuest(argv[2]);
  }
#endif
  if (argc >= 2 && std::string_view(argv[1]) == "--security-wave2") {
    try {
      ofsl::database::test::runDatabaseSecurityWave2Checks(true);
      return 0;
    } catch (const std::exception& failure) {
      std::fprintf(stderr, "database security-wave2 失败：%s\n", failure.what());
      return 1;
    }
  }
  if (argc < 2 || argc > 3 || std::string_view(argv[1]) != "--matrix") {
    std::fprintf(stderr, "请通过 --matrix 使用 database 夹具\n");
    return 2;
  }
  try {
    verifySociG0SqlitePreflight();
    verifySchemaVersionOpen();
    ofsl::database::test::runDatabaseSecurityWave2Checks(false);
#ifdef _WIN32
    SqliteDeleteLog sqliteLog;
    sqliteLog.install();
    Harness harness(sqliteLog);
#else
    Harness harness;
#endif
    if (argc == 3) {
      const std::string_view option(argv[2]), prefix("--matrix-startup-ready=");
      if (option.substr(0, prefix.size()) != prefix) return 2;
      const auto nonce = option.substr(prefix.size());
      if (nonce.size() != 32 || !std::all_of(nonce.begin(), nonce.end(), [](char ch) {
        return (ch >= '0' && ch <= '9') || (ch >= 'a' && ch <= 'f');
      })) return 2;
      std::cout << "{\"protocol\":\"ofsl.matrix.startupReady\",\"version\":1,\"module\":\"database\",\"nonce\":\"" << nonce << "\"}" << std::endl;
    }
    std::string line;
    while (std::getline(std::cin, line)) {
      if (line.empty()) continue;
      try { harness.dispatch(parse(line)); }
      catch (const std::exception& failure) {
#if defined(_WIN32) || (defined(__linux__) && !defined(__ANDROID__))
        try {
          const auto request = parse(line);
          if (lifecycleFlag(request, "verifyIndependentProcessReadback"))
            std::fprintf(stderr, "跨进程数据库读回失败：%s\n", failure.what());
        } catch (...) {}
#endif
        error(OFSN_ERR_INVALID_ARG);
      }
    }
    return 0;
  } catch (const std::exception& failure) {
    std::fprintf(stderr, "database matrix 启动失败：%s\n", failure.what());
    return 1;
  }
}
