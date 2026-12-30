// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave1c-security-baseline-and-fixes
// database Wave 2 安全负向与边界验收夹具（FIX-02/FIX-06/FIX-10）。
#pragma once

#include "../../../cpp/core/database/database_filter_sql.hpp"
#include "../../../cpp/core/database/database_mariadb_tls_factory.hpp"
#include "../../../cpp/runtime/ofsn_security_limits.h"

#include <array>
#include <atomic>
#include <chrono>
#include <cstdint>
#include <cstring>
#include <iostream>
#include <stdexcept>
#include <string>
#include <thread>
#include <vector>

namespace ofsl::database::test {

inline void verifyDatabaseFix02MariaDbTlsDefaults(bool verbose) {
  using namespace ofsl::database;
  runtime::DatabaseMariaDbConfig remoteCfg{};
  remoteCfg.host = "db.example.com";
  remoteCfg.port = 3306;
  remoteCfg.database = "app";
  remoteCfg.user = "appuser";
  Limits limits{};

  // 1. 默认态必须 enforceTls=true 且 verifyServerCert=true（即使未传 sslCa）。
  const auto defOpts = buildMariaDbTlsOptions(remoteCfg, limits);
  if (!defOpts.enforceTls || !defOpts.verifyServerCert) {
    throw std::runtime_error("FIX-02 MariaDB 默认必须开启 TLS 与 verify-full");
  }

  // 2. 非回环目标禁止 tlsMode=disabled。
  MariaDbTlsOptions outOpts{};
  if (resolveMariaDbTlsOptions(remoteCfg, limits, "disabled", &outOpts) != OFSN_ERR_INVALID_ARG) {
    throw std::runtime_error("FIX-02 MariaDB 非回环主机允许了 tlsMode=disabled");
  }
  if (resolveMariaDbTlsOptions(remoteCfg, limits, "verify-full", &outOpts) != OFSN_OK
      || !outOpts.enforceTls || !outOpts.verifyServerCert) {
    throw std::runtime_error("FIX-02 MariaDB verify-full 解析失败");
  }

  // 3. 回环与 UDS 目标显式传 tlsMode=disabled 才允许明文。
  for (const char* localHost : {"127.0.0.1", "localhost", "::1", "[::1]", "/var/run/mysqld/mysqld.sock", "unix:/tmp/m.sock"}) {
    if (!isLoopbackOrUdsMariaDbHost(localHost)) {
      throw std::runtime_error(std::string("FIX-02 回环/UDS 识别失败: ") + localHost);
    }
    remoteCfg.host = localHost;
    if (resolveMariaDbTlsOptions(remoteCfg, limits, "disabled", &outOpts) != OFSN_OK
        || outOpts.enforceTls || outOpts.verifyServerCert) {
      throw std::runtime_error(std::string("FIX-02 本地回环/UDS tlsMode=disabled 失败: ") + localHost);
    }
  }
  if (verbose) std::cout << "DATABASE_WAVE2_FIX02_TLS_GREEN\n";
}

inline void verifyDatabaseFix10LimitsAndSqlGuards(bool verbose) {
  using namespace ofsl::database;
  Limits limits{};

  // 1. 嵌套括号超过 64 层必须返回 INVALID_ARG。
  const std::string nested65 =
      "SELECT " + std::string(OFSN_LIMIT_SQL_MAX_PAREN_DEPTH_HARD_MAX + 1U, '(') + "1"
      + std::string(OFSN_LIMIT_SQL_MAX_PAREN_DEPTH_HARD_MAX + 1U, ')');
  if (validateReadOnlyStatementSql(nested65, limits) != OFSN_ERR_INVALID_ARG) {
    throw std::runtime_error("FIX-10 65 层嵌套括号 SQL 未返回 INVALID_ARG");
  }
  const std::string nested64 =
      "SELECT " + std::string(OFSN_LIMIT_SQL_MAX_PAREN_DEPTH_HARD_MAX, '(') + "1"
      + std::string(OFSN_LIMIT_SQL_MAX_PAREN_DEPTH_HARD_MAX, ')');
  if (validateReadOnlyStatementSql(nested64, limits) != OFSN_OK) {
    throw std::runtime_error("FIX-10 合法 64 层括号 SQL 被误拒绝");
  }

  // 2. 65 字符标识符必须拒绝，MariaDB LIKE 长度 >256 与通配符 >8 必须拒绝。
  runtime::DatabaseEntity entity{};
  entity.id = "t";
  entity.tableId = "t";
  entity.fields.push_back({"name", "name", runtime::DatabaseValueTag::Text, false, false, false});
  entity.primaryKey = {"name"};
  runtime::DatabaseTable table{};
  table.id = "t";
  table.physicalName = std::string(OFSN_LIMIT_SQL_IDENT_MAX_LEN_HARD_MAX + 1U, 'a');
  table.columns.push_back({"name", "name", runtime::DatabaseValueTag::Text, false, false});
  table.primaryKey = {"name"};
  runtime::DatabaseOperationTarget longTableTarget{};
  longTableTarget.table = &table;
  longTableTarget.entity = &entity;

  CompiledFilter compiled{};
  const auto emptyFilterJson = Json::object({
      {"conditions", Json::array({})},
      {"groups", Json{}},
      {"logic", Json{}},
      {"negate", Json{}},
  });
  if (compileEntityFilter(SqlDialect::Sqlite, longTableTarget, emptyFilterJson, limits, false, 0U, &compiled)
      != OFSN_ERR_INVALID_ARG) {
    throw std::runtime_error("FIX-10 65 字符物理表名未被拒绝");
  }

  table.physicalName = "valid_tbl";
  auto makeLikeFilter = [](const std::string& pattern) {
    auto val = Json::object({
        {"boolValue", Json{}},
        {"bytesValue", Json{}},
        {"dateValue", Json{}},
        {"decimalValue", Json{}},
        {"float64Value", Json{}},
        {"int64Value", Json{}},
        {"tag", Json::signedInteger(6)},
        {"textValue", Json::string(pattern)},
        {"uint64Value", Json{}},
        {"utcDateTimeValue", Json{}},
    });
    auto cond = Json::object({
        {"field", Json::string("name")},
        {"op", Json::signedInteger(8)},
        {"value", std::move(val)},
        {"values", Json{}},
    });
    return Json::object({
        {"conditions", Json::array({std::move(cond)})},
        {"groups", Json{}},
        {"logic", Json{}},
        {"negate", Json{}},
    });
  };
  if (compileEntityFilter(SqlDialect::MariaDb, longTableTarget,
          makeLikeFilter(std::string(257U, 'x')), limits, false, 0U, &compiled) != OFSN_ERR_INVALID_ARG) {
    throw std::runtime_error("FIX-10 MariaDB >256 字节 LIKE 模式未被拒绝");
  }
  if (compileEntityFilter(SqlDialect::MariaDb, longTableTarget,
          makeLikeFilter("a%b%c%d%e%f%g%h%i%"), limits, false, 0U, &compiled) != OFSN_ERR_INVALID_ARG) {
    throw std::runtime_error("FIX-10 MariaDB >8 个 LIKE 通配符未被拒绝");
  }
  if (compileEntityFilter(SqlDialect::MariaDb, longTableTarget,
          makeLikeFilter("a%b%c_d"), limits, false, 0U, &compiled) != OFSN_OK) {
    throw std::runtime_error("FIX-10 合法 MariaDB LIKE 模式被误拒绝");
  }
  if (verbose) std::cout << "DATABASE_WAVE2_FIX10_SQL_GUARDS_GREEN\n";
}

inline void verifyDatabaseFix06HandlesAndSqliteLikeRuntime(bool verbose) {
  database_matrix::Fixture fixture(1);
  database_matrix::Parsed emptyOverrides;
  database_matrix::Context openCtx(fixture, emptyOverrides, "database.open");
  database_matrix::Context queryCtx(fixture, emptyOverrides, "database.query");

  auto openSession = [&]() -> ofsn_database_session_t* {
    ofsn_database_session_open_operation_t* op = nullptr;
    constexpr char opts[] = "null";
    if (ofsn_database_session_open(
            openCtx.value, "matrix", 6,
            reinterpret_cast<const std::uint8_t*>(opts), sizeof(opts) - 1, &op) != OFSN_OK
        || op == nullptr) {
      throw std::runtime_error("FIX-06 DB open 启动失败");
    }
    (void)waitDatabaseOperation(op, ofsn_database_session_open_operation_poll);
    ofsn_database_session_t* s = nullptr;
    const auto st = ofsn_database_session_open_operation_take_session(op, &s);
    (void)ofsn_database_session_open_operation_destroy(op);
    if (st != OFSN_OK || s == nullptr) throw std::runtime_error("FIX-06 DB take session 失败");
    return s;
  };
  auto getRepo = [&](ofsn_database_session_t* s) -> ofsn_database_repository_t* {
    ofsn_database_repository_get_operation_t* op = nullptr;
    if (ofsn_database_repository_get(openCtx.value, s, "text_records", 12, &op) != OFSN_OK || op == nullptr) {
      throw std::runtime_error("FIX-06 DB getRepository 启动失败");
    }
    (void)waitDatabaseOperation(op, ofsn_database_repository_get_operation_poll);
    ofsn_database_repository_t* r = nullptr;
    const auto st = ofsn_database_repository_get_operation_take_repository(op, &r);
    (void)ofsn_database_repository_get_operation_destroy(op);
    if (st != OFSN_OK || r == nullptr) throw std::runtime_error("FIX-06 DB take repository 失败");
    return r;
  };

  // 1. Session & Repository double-dispose + ABA 拦截。
  auto* s1 = openSession();
  auto* r1 = getRepo(s1);
  if (ofsn_database_repository_dispose(r1) != OFSN_OK
      || ofsn_database_repository_dispose(r1) != OFSN_ERR_NOT_INITIALIZED) {
    (void)ofsn_database_session_dispose(s1);
    throw std::runtime_error("FIX-06 Repository double-dispose 未返回 NOT_INITIALIZED");
  }
  if (ofsn_database_session_dispose(s1) != OFSN_OK
      || ofsn_database_session_dispose(s1) != OFSN_ERR_NOT_INITIALIZED) {
    throw std::runtime_error("FIX-06 Session double-dispose 未返回 NOT_INITIALIZED");
  }

  auto* s2 = openSession();
  auto* r2 = getRepo(s2);
  if (ofsn_database_repository_dispose(r1) != OFSN_ERR_NOT_INITIALIZED
      || ofsn_database_session_dispose(s1) != OFSN_ERR_NOT_INITIALIZED) {
    (void)ofsn_database_repository_dispose(r2);
    (void)ofsn_database_session_dispose(s2);
    throw std::runtime_error("FIX-06 DB ABA 旧句柄未拦截");
  }

  // 2. 运行期 SQLite LIKE >256 字节模式必须被 SQLITE_LIMIT_LIKE_PATTERN_LENGTH 拒绝。
  {
    const std::string longLikeFilter =
        "{\"conditions\":[{\"field\":\"value\",\"op\":8,\"value\":{"
        "\"boolValue\":null,\"bytesValue\":null,\"dateValue\":null,\"decimalValue\":null,"
        "\"float64Value\":null,\"int64Value\":null,\"tag\":6,\"textValue\":\""
        + std::string(300U, 'z')
        + "\",\"uint64Value\":null,\"utcDateTimeValue\":null},\"values\":null}],"
          "\"groups\":null,\"logic\":null,\"negate\":null}";
    constexpr char findOpts[] = "{\"limit\":null,\"offset\":null,\"orderBy\":null,\"projection\":null}";
    ofsn_database_repository_find_by_operation_t* op = nullptr;
    if (ofsn_database_repository_find_by(
            queryCtx.value, r2,
            reinterpret_cast<const std::uint8_t*>(longLikeFilter.data()), longLikeFilter.size(),
            reinterpret_cast<const std::uint8_t*>(findOpts), sizeof(findOpts) - 1, &op) != OFSN_OK
        || op == nullptr) {
      (void)ofsn_database_repository_dispose(r2);
      (void)ofsn_database_session_dispose(s2);
      throw std::runtime_error("FIX-10 SQLite LIKE 入口失败");
    }
    ofsn_database_operation_state_t st = OFSN_DATABASE_OPERATION_PENDING;
    (void)waitDatabaseOperation(op, ofsn_database_repository_find_by_operation_poll, &st);
    std::uint64_t outLen = 0U;
    const auto takeSt = ofsn_database_repository_find_by_operation_take_json(op, nullptr, 0U, &outLen);
    (void)ofsn_database_repository_find_by_operation_destroy(op);
    if (takeSt == OFSN_OK) {
      (void)ofsn_database_repository_dispose(r2);
      (void)ofsn_database_session_dispose(s2);
      throw std::runtime_error("FIX-10 SQLite >256 LIKE 模式未被 SQLite 限制拒绝");
    }
  }

  // 3. Cursor double-dispose + ABA + 并发 fetchPage/dispose 排空。
  auto openCursor = [&](ofsn_database_session_t* s) -> ofsn_database_cursor_t* {
    constexpr char emptyF[] = "{\"conditions\":[],\"groups\":null,\"logic\":null,\"negate\":null}";
    constexpr char findOpts[] = "{\"limit\":null,\"offset\":null,\"orderBy\":null,\"projection\":null}";
    ofsn_database_cursor_open_operation_t* op = nullptr;
    if (ofsn_database_cursor_open(
            queryCtx.value, s, "records", 7,
            reinterpret_cast<const std::uint8_t*>(emptyF), sizeof(emptyF) - 1,
            reinterpret_cast<const std::uint8_t*>(findOpts), sizeof(findOpts) - 1,
            10U, &op) != OFSN_OK || op == nullptr) {
      throw std::runtime_error("FIX-06 cursor open 启动失败");
    }
    (void)waitDatabaseOperation(op, ofsn_database_cursor_open_operation_poll);
    ofsn_database_cursor_t* c = nullptr;
    const auto st = ofsn_database_cursor_open_operation_take_cursor(op, &c);
    (void)ofsn_database_cursor_open_operation_destroy(op);
    if (st != OFSN_OK || c == nullptr) throw std::runtime_error("FIX-06 cursor take 失败");
    return c;
  };

  auto* c1 = openCursor(s2);
  if (ofsn_database_cursor_dispose(c1) != OFSN_OK
      || ofsn_database_cursor_dispose(c1) != OFSN_ERR_NOT_INITIALIZED) {
    (void)ofsn_database_repository_dispose(r2);
    (void)ofsn_database_session_dispose(s2);
    throw std::runtime_error("FIX-06 Cursor double-dispose 未返回 NOT_INITIALIZED");
  }
  auto* c2 = openCursor(s2);
  if (ofsn_database_cursor_dispose(c1) != OFSN_ERR_NOT_INITIALIZED) {
    (void)ofsn_database_cursor_dispose(c2);
    (void)ofsn_database_repository_dispose(r2);
    (void)ofsn_database_session_dispose(s2);
    throw std::runtime_error("FIX-06 Cursor ABA 旧句柄未拦截");
  }

  // 并发 fetchPage + dispose/ownerCleanup 竞态压力（验证 slot.busy 排空）。
  std::thread fetcher([&] {
    for (int i = 0; i < 8; ++i) {
      ofsn_database_cursor_fetch_page_operation_t* fop = nullptr;
      if (ofsn_database_cursor_fetch_page(queryCtx.value, c2, 4U, &fop) == OFSN_OK && fop != nullptr) {
        (void)waitDatabaseOperation(fop, ofsn_database_cursor_fetch_page_operation_poll);
        (void)ofsn_database_cursor_fetch_page_operation_destroy(fop);
      }
    }
  });
  std::this_thread::sleep_for(std::chrono::milliseconds(1));
  (void)ofsn_database_cursor_dispose(c2);
  fetcher.join();

  (void)ofsn_database_repository_dispose(r2);
  (void)ofsn_database_session_dispose(s2);
  if (verbose) std::cout << "DATABASE_WAVE2_FIX06_FIX10_RUNTIME_GREEN\n";
}

inline void runDatabaseSecurityWave2Checks(bool verbose = false) {
  verifyDatabaseFix02MariaDbTlsDefaults(verbose);
  verifyDatabaseFix10LimitsAndSqlGuards(verbose);
  verifyDatabaseFix06HandlesAndSqliteLikeRuntime(verbose);
  if (verbose) std::cout << "DATABASE_WAVE2_SECURITY_GREEN\n";
}

}  // namespace ofsl::database::test
