// @aiep ofsl-plan-0007-database-sqlite-mysql-unified-api#feature/db-provider
// 基于原版 SOCI soci_mysql 与 LGPL-2.1 MariaDB Connector/C 动态库实现可信 Native 服务端会话、事务与元数据安全校验。
#include "database_mariadb_native.hpp"
#include "database_mariadb_tls_factory.hpp"
#include "../../runtime/ofsn_security_limits.h"

#include <algorithm>
#include <cctype>
#include <cstring>
#include <limits>
#include <map>
#include <new>
#include <stdexcept>
#include <string>
#include <string_view>
#include <vector>

#if defined(OFSL_DATABASE_ENABLE_MARIADB) && !defined(__EMSCRIPTEN__)
#include <soci/mysql/soci-mysql.h>
#include <soci/row-exchange.h>
#include <soci/statement.h>
#endif

namespace ofsl::database {
namespace {

bool validMariaDbPhysicalName(std::string_view value) noexcept {
  if (value.empty() || value.size() > OFSN_LIMIT_SQL_IDENT_MAX_LEN_HARD_MAX) return false;
  for (std::size_t i = 0; i < value.size(); ++i) {
    const auto c = static_cast<unsigned char>(value[i]);
    const bool alpha = (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || c == '_';
    const bool digit = c >= '0' && c <= '9';
    if (!(alpha || (i && digit))) return false;
  }
  return true;
}

#if defined(OFSL_DATABASE_ENABLE_MARIADB) && !defined(__EMSCRIPTEN__)
std::string escapeSociConnectValue(std::string_view raw) {
  std::string quoted;
  quoted.reserve(raw.size() + 4);
  quoted.push_back('\'');
  for (const char ch : raw) {
    if (ch == '\'' || ch == '\\') quoted.push_back('\\');
    quoted.push_back(ch);
  }
  quoted.push_back('\'');
  return quoted;
}

std::string toLowerAscii(std::string_view input) {
  std::string out(input.begin(), input.end());
  std::transform(out.begin(), out.end(), out.begin(), [](unsigned char c) {
    return static_cast<char>(std::tolower(c));
  });
  return out;
}

bool mariadbDataTypeMatches(runtime::DatabaseValueTag tag, std::string_view rawType) {
  const auto type = toLowerAscii(rawType);
  switch (tag) {
    case runtime::DatabaseValueTag::Bool:
      // 显式排除 BIT：MariaDB 文本协议返回原始字节而非 ASCII 数字，会破坏 SOCI 数值读回。
      return type == "tinyint" || type == "boolean" || type == "bool"
          || type == "int" || type == "integer" || type == "bigint";
    case runtime::DatabaseValueTag::Int64:
    case runtime::DatabaseValueTag::UInt64:
      return type == "bigint" || type == "int" || type == "integer"
          || type == "mediumint" || type == "smallint" || type == "tinyint";
    case runtime::DatabaseValueTag::Float64:
      return type == "double" || type == "float";
    case runtime::DatabaseValueTag::Text:
    case runtime::DatabaseValueTag::DecimalText:
    case runtime::DatabaseValueTag::Date:
    case runtime::DatabaseValueTag::UtcDateTime:
      return type == "varchar" || type == "char" || type == "text"
          || type == "tinytext" || type == "mediumtext" || type == "longtext"
          || type == "decimal" || type == "numeric" || type == "date"
          || type == "datetime" || type == "timestamp";
    case runtime::DatabaseValueTag::Bytes:
      return type == "blob" || type == "tinyblob" || type == "mediumblob"
          || type == "longblob" || type == "varbinary" || type == "binary";
    case runtime::DatabaseValueTag::Null:
      return false;
  }
  return false;
}

unsigned int timeoutSecondsFor(std::int32_t timeoutMs) noexcept {
  if (timeoutMs <= 0) return 1;
  return static_cast<unsigned int>((static_cast<std::int64_t>(timeoutMs) + 999) / 1000);
}

// 仅以整数格式化秒与三位小数毫秒，完全不受宿主进程 LC_NUMERIC locale 影响。
std::string formatMaxStatementTimeSeconds(std::int32_t timeoutMs) {
  const std::int64_t boundedMs = timeoutMs < 100 ? 100 : static_cast<std::int64_t>(timeoutMs);
  const std::int64_t seconds = boundedMs / 1000;
  const std::int64_t millis = boundedMs % 1000;
  std::string frac = std::to_string(millis);
  while (frac.size() < 3) frac.insert(frac.begin(), '0');
  return std::to_string(seconds) + "." + frac;
}

#endif

}  // namespace

std::string quoteMariaDbIdentifier(std::string_view physicalName) {
  if (!validMariaDbPhysicalName(physicalName)) {
    throw std::invalid_argument("invalid trusted MariaDB identifier");
  }
  return std::string("`") + std::string(physicalName) + "`";
}

bool isMariaDbAbortableConstraintErrno(unsigned int errNum) noexcept {
  switch (errNum) {
    case 1048:  // ER_BAD_NULL_ERROR
    case 1062:  // ER_DUP_ENTRY
    case 1264:  // ER_WARN_DATA_OUT_OF_RANGE
    case 1364:  // ER_NO_DEFAULT_FOR_FIELD
    case 1406:  // ER_DATA_TOO_LONG
    case 1451:  // ER_ROW_IS_REFERENCED_2
    case 1452:  // ER_NO_REFERENCED_ROW_2
    case 4025:  // ER_CONSTRAINT_FAILED
      return true;
    default:
      return false;
  }
}

bool isMariaDbRetryableLockErrno(unsigned int errNum) noexcept {
  // 1213 (ER_LOCK_DEADLOCK) 必然在 InnoDB 服务端回滚整笔事务，严禁视为显式事务可恢复错误。
  return errNum == 1205;  // ER_LOCK_WAIT_TIMEOUT
}

ofsn_status_t mapMariaDbErrno(unsigned int errNum, const Deadline& deadline) noexcept {
  if (deadlineExpired(deadline) || errNum == 1969) return OFSN_ERR_TIMEOUT;  // 1969 = ER_STATEMENT_TIMEOUT
  switch (errNum) {
    case 1205:  // ER_LOCK_WAIT_TIMEOUT
    case 1213:  // ER_LOCK_DEADLOCK
      return OFSN_ERR_BUSY;
    case 1044:  // ER_DBACCESS_DENIED_ERROR
    case 1045:  // ER_ACCESS_DENIED_ERROR
    case 1142:  // ER_TABLEACCESS_DENIED_ERROR
    case 1143:  // ER_COLUMNACCESS_DENIED_ERROR
    case 1290:  // ER_OPTION_PREVENTS_STATEMENT
    case 1792:  // ER_CANT_EXECUTE_IN_READ_ONLY_TRANSACTION
      return OFSN_ERR_PERMISSION_DENIED;
    case 1040:  // ER_CON_COUNT_ERROR
    case 1041:  // ER_OUT_OF_RESOURCES
    case 1153:  // ER_NET_PACKET_TOO_LARGE
      return OFSN_ERR_RESOURCE_EXHAUSTED;
    case 1054:  // ER_BAD_FIELD_ERROR
    case 1146:  // ER_NO_SUCH_TABLE
      return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
    default:
      if (isMariaDbAbortableConstraintErrno(errNum)) return OFSN_ERR_INVALID_ARG;
      return OFSN_ERR_INTERNAL;
  }
}

bool mariadbTransactionStillActive(ofsn_database_session_t& session) noexcept {
#if defined(OFSL_DATABASE_ENABLE_MARIADB) && !defined(__EMSCRIPTEN__)
  // MySQL/MariaDB 协议的 ERR 包不刷新 conn->server_status；必须经服务端实时往返核实 @@in_transaction。
  if (!session.connection || !session.mariadbHandle) return false;
  try {
    std::int64_t inTx = 0;
    soci::indicator ind = soci::i_null;
    soci::statement stmt(*session.connection);
    stmt.alloc();
    stmt.prepare("SELECT @@in_transaction");
    stmt.exchange(soci::into(inTx, ind));
    stmt.define_and_bind();
    stmt.execute();
    if (!stmt.fetch() || ind != soci::i_ok) return false;
    return inTx == 1;
  } catch (...) {
    return false;
  }
#else
  (void)session;
  return false;
#endif
}

ofsn_status_t openMariaDbDatabase(const NativeMapping& trusted, ofsn_database_session_t& session,
    const Deadline& deadline) noexcept {
#if !defined(OFSL_DATABASE_ENABLE_MARIADB) || defined(__EMSCRIPTEN__)
  (void)trusted;
  (void)session;
  (void)deadline;
  return OFSN_ERR_NOT_SUPPORTED;
#else
  return boundary([&]() -> ofsn_status_t {
    if (trusted.mariadb.host.empty() || trusted.mariadb.database.empty()
        || trusted.mariadb.user.empty() || trusted.mariadb.port == 0) {
      return OFSN_ERR_PERMISSION_DENIED;
    }
    if (deadlineExpired(deadline)) return OFSN_ERR_TIMEOUT;

    const auto fail = [&](ofsn_status_t status) noexcept {
      session.mariadbHandle = nullptr;
      session.readPool.reset();
      session.readPoolLastUsed.clear();
      session.mariadbPoolConnectString.clear();
      session.connection.reset();
      session.mariadbTlsFactory.reset();
      return status;
    };

    const auto openedTls = openSessionWithMariaDbTls(trusted.mariadb, session.limits, deadline,
        &session.mariadbTlsFactory, &session.connection);
    if (openedTls != OFSN_OK) return fail(openedTls);
    if (deadlineExpired(deadline)) return fail(OFSN_ERR_TIMEOUT);

    auto* backend = static_cast<MariaDbTlsSessionBackend*>(session.connection->get_backend());
    if (!backend || !backend->conn()) return fail(OFSN_ERR_INTERNAL);
    session.mariadbHandle = backend->conn();
    session.backend = runtime::DatabaseBackendKind::MariaDb;

    // 启用严格 SQL 模式（含 NO_AUTO_VALUE_ON_ZERO）、locale 无关语句超时，并在只读映射下强制服务端只读事务。
    try {
      *session.connection <<
          "SET SESSION sql_mode = "
          "'STRICT_TRANS_TABLES,STRICT_ALL_TABLES,NO_AUTO_VALUE_ON_ZERO,NO_ZERO_IN_DATE,"
          "NO_ZERO_DATE,ERROR_FOR_DIVISION_BY_ZERO,NO_ENGINE_SUBSTITUTION'";
      *session.connection << ("SET SESSION max_statement_time = "
          + formatMaxStatementTimeSeconds(session.limits.timeoutMs));
      if (!session.writable) {
        *session.connection << "SET SESSION transaction_read_only = 1";
      }
      // 当显式要求只读分池或启用 HIGH_CONCURRENCY/READ_HEAVY 档位时，基于同一个强 TLS factory 初始化只读连接池；
      // 会话写入受 SessionLease 串行保护，写操作（含 writePoolSize 配置）统一复用主写连接，不建立冗余空壳池。
      const std::uint32_t readSize = session.limits.readOnlyPoolSize > 0 ? session.limits.readOnlyPoolSize
          : (session.limits.poolProfile == 3U ? 2U : (session.limits.poolProfile == 4U ? 4U : 0U));
      if (readSize > 0 && session.mariadbTlsFactory) {
        session.mariadbPoolConnectString = buildMariaDbTlsConnectString(trusted.mariadb, session.limits);
        session.readPool = std::make_unique<soci::connection_pool>(readSize);
        session.readPoolLastUsed.assign(readSize, std::chrono::steady_clock::now());
        for (std::uint32_t i = 0; i < readSize; ++i) {
          const auto pooledStatus = configurePooledMariaDbConnection(session, session.readPool->at(i), deadline);
          if (pooledStatus != OFSN_OK) return fail(pooledStatus);
        }
      }
    } catch (const soci::mysql_soci_error& error) {
      return fail(mapMariaDbErrno(static_cast<unsigned int>(error.get_backend_error_code()), deadline));
    } catch (...) {
      return fail(deadlineExpired(deadline) ? OFSN_ERR_TIMEOUT : OFSN_ERR_INTERNAL);
    }
    if (deadlineExpired(deadline)) return fail(OFSN_ERR_TIMEOUT);
    return OFSN_OK;
  });
#endif
}

ofsn_status_t configurePooledMariaDbConnection(ofsn_database_session_t& session, soci::session& pooled,
    const Deadline& deadline) noexcept {
#if !defined(OFSL_DATABASE_ENABLE_MARIADB) || defined(__EMSCRIPTEN__)
  (void)session; (void)pooled; (void)deadline;
  return OFSN_ERR_NOT_SUPPORTED;
#else
  if (!session.mariadbTlsFactory || session.mariadbPoolConnectString.empty()) return OFSN_ERR_NOT_INITIALIZED;
  if (deadlineExpired(deadline)) return OFSN_ERR_TIMEOUT;
  try {
    pooled.open(*session.mariadbTlsFactory, session.mariadbPoolConnectString);
    pooled <<
        "SET SESSION sql_mode = "
        "'STRICT_TRANS_TABLES,STRICT_ALL_TABLES,NO_AUTO_VALUE_ON_ZERO,NO_ZERO_IN_DATE,"
        "NO_ZERO_DATE,ERROR_FOR_DIVISION_BY_ZERO,NO_ENGINE_SUBSTITUTION'";
    pooled << ("SET SESSION max_statement_time = "
        + formatMaxStatementTimeSeconds(session.limits.timeoutMs));
    pooled << "SET SESSION transaction_read_only = 1";
    return deadlineExpired(deadline) ? OFSN_ERR_TIMEOUT : OFSN_OK;
  } catch (const soci::mysql_soci_error& error) {
    return mapMariaDbErrno(static_cast<unsigned int>(error.get_backend_error_code()), deadline);
  } catch (const std::bad_alloc&) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (...) {
    return deadlineExpired(deadline) ? OFSN_ERR_TIMEOUT : OFSN_ERR_INTERNAL;
  }
#endif
}

ofsn_status_t runMariaDbTransaction(ofsn_database_session_t& session, const Deadline& deadline,
    const char* operation) noexcept {
#if !defined(OFSL_DATABASE_ENABLE_MARIADB) || defined(__EMSCRIPTEN__)
  (void)session;
  (void)deadline;
  (void)operation;
  return OFSN_ERR_NOT_SUPPORTED;
#else
  return boundary([&]() -> ofsn_status_t {
    if (!operation) return OFSN_ERR_NULL_PTR;
    const bool starting = std::strcmp(operation, "begin") == 0;
    const bool committing = std::strcmp(operation, "commit") == 0;
    const bool rollingBack = std::strcmp(operation, "rollback") == 0;
    if (!starting && !committing && !rollingBack) return OFSN_ERR_INVALID_ARG;
    if (!session.connection || !session.mariadbHandle || session.invalid
        || session.disposed || session.disposing) return OFSN_ERR_NOT_INITIALIZED;
    if (session.transaction != static_cast<bool>(session.transactionHandle)) {
      session.invalid = true;
      return OFSN_ERR_INTERNAL;
    }
    if (starting ? session.transaction : !session.transaction) {
      return starting ? OFSN_ERR_BUSY : OFSN_ERR_NOT_INITIALIZED;
    }
    if (!rollingBack && deadlineExpired(deadline)) return OFSN_ERR_TIMEOUT;

    try {
      if (starting) {
        session.transactionHandle = std::make_unique<soci::transaction>(*session.connection);
        session.transaction = true;
      } else if (committing) {
        session.transactionHandle->commit();
        session.transactionHandle.reset();
        session.transaction = false;
      } else {
        session.transactionHandle->rollback();
        session.transactionHandle.reset();
        session.transaction = false;
      }
    } catch (const soci::mysql_soci_error& error) {
      session.invalid = true;
      return mapMariaDbErrno(static_cast<unsigned int>(error.get_backend_error_code()), deadline);
    } catch (const std::bad_alloc&) {
      session.invalid = true;
      return OFSN_ERR_RESOURCE_EXHAUSTED;
    } catch (...) {
      session.invalid = true;
      return deadlineExpired(deadline) ? OFSN_ERR_TIMEOUT : OFSN_ERR_INTERNAL;
    }

    if (!rollingBack && deadlineExpired(deadline)) {
      session.invalid = true;
      return OFSN_ERR_TIMEOUT;
    }
    return OFSN_OK;
  });
#endif
}

ofsn_status_t readMariaDbSchemaVersion(ofsn_database_session_t& session, soci::session& conn,
    const Deadline& deadline, std::int64_t* output) noexcept {
#if !defined(OFSL_DATABASE_ENABLE_MARIADB) || defined(__EMSCRIPTEN__)
  (void)session;
  (void)conn;
  (void)deadline;
  (void)output;
  return OFSN_ERR_NOT_SUPPORTED;
#else
  if (!output) return OFSN_ERR_NULL_PTR;
  return boundary([&]() -> ofsn_status_t {
    if (!session.connection || !session.mariadbHandle) return OFSN_ERR_NOT_INITIALIZED;
    if (deadlineExpired(deadline)) return OFSN_ERR_TIMEOUT;
    std::int64_t schemaVersion = -1;
    soci::indicator indicator = soci::i_null;
    try {
      soci::statement statement(conn);
      statement.alloc();
      statement.prepare("SELECT `schema_version` FROM `_ofsl_schema_meta` LIMIT 2");
      statement.exchange(soci::into(schemaVersion, indicator));
      statement.define_and_bind();
      if (deadlineExpired(deadline)) return OFSN_ERR_TIMEOUT;
      statement.execute();
      if (!statement.fetch() || indicator != soci::i_ok || statement.fetch()) {
        return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
      }
      if (deadlineExpired(deadline)) return OFSN_ERR_TIMEOUT;
    } catch (const soci::mysql_soci_error& error) {
      return mapMariaDbErrno(static_cast<unsigned int>(error.get_backend_error_code()), deadline);
    } catch (const std::bad_alloc&) {
      return OFSN_ERR_RESOURCE_EXHAUSTED;
    } catch (...) {
      return deadlineExpired(deadline) ? OFSN_ERR_TIMEOUT : OFSN_ERR_INTERNAL;
    }
    *output = schemaVersion;
    return OFSN_OK;
  });
#endif
}

ofsn_status_t readMariaDbSchemaVersion(ofsn_database_session_t& session, const Deadline& deadline,
    std::int64_t* output) noexcept {
  if (!session.connection) return OFSN_ERR_NOT_INITIALIZED;
  return readMariaDbSchemaVersion(session, *session.connection, deadline, output);
}

ofsn_status_t verifyMariaDbPhysicalSchema(ofsn_database_session_t& session, soci::session& conn,
    const Deadline& deadline, const runtime::DatabaseOperationTarget& target,
    const std::vector<const runtime::DatabaseField*>& orderedKeyFields,
    bool forMutation, bool checkForeignKeys) noexcept {
#if !defined(OFSL_DATABASE_ENABLE_MARIADB) || defined(__EMSCRIPTEN__)
  (void)session;
  (void)conn;
  (void)deadline;
  (void)target;
  (void)orderedKeyFields;
  (void)forMutation;
  (void)checkForeignKeys;
  return OFSN_ERR_NOT_SUPPORTED;
#else
  return boundary([&]() -> ofsn_status_t {
    if (!session.connection || !session.mariadbHandle || !target.table || !target.entity) {
      return OFSN_ERR_PERMISSION_DENIED;
    }
    if (orderedKeyFields.empty() || orderedKeyFields.size() != target.table->primaryKey.size()) {
      return OFSN_ERR_INVALID_ARG;
    }
    if (deadlineExpired(deadline)) return OFSN_ERR_TIMEOUT;

    const std::string tableName = target.table->physicalName;
    if (!validMariaDbPhysicalName(tableName)) return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;

    try {
      // 1. 核实物理对象必须是当前 schema 下的真实 BASE TABLE。
      {
        std::string tableType;
        soci::statement stmt(conn);
        stmt.alloc();
        stmt.prepare(
            "SELECT TABLE_TYPE FROM INFORMATION_SCHEMA.TABLES "
            "WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = :t LIMIT 2");
        stmt.exchange(soci::use(tableName, "t"));
        stmt.exchange(soci::into(tableType));
        stmt.define_and_bind();
        stmt.execute();
        if (!stmt.fetch() || stmt.fetch()) return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
        if (tableType != "BASE TABLE") return OFSN_ERR_NOT_SUPPORTED;
      }

      // 2. 核实物理列集合、类型、可空性以及无隐藏默认值/生成列/自增/ON UPDATE 副作用。
      struct ColumnInfo final {
        std::string dataType;
        std::string isNullable;
        std::string extra;
        bool hasDefault = false;
      };
      std::map<std::string, ColumnInfo> physicalColumns;
      {
        std::string colName, dataType, isNullable, extra, colDefault;
        soci::indicator defaultInd = soci::i_null;
        soci::statement stmt(conn);
        stmt.alloc();
        stmt.prepare(
            "SELECT COLUMN_NAME, DATA_TYPE, IS_NULLABLE, EXTRA, COLUMN_DEFAULT "
            "FROM INFORMATION_SCHEMA.COLUMNS "
            "WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = :t "
            "ORDER BY ORDINAL_POSITION");
        stmt.exchange(soci::use(tableName, "t"));
        stmt.exchange(soci::into(colName));
        stmt.exchange(soci::into(dataType));
        stmt.exchange(soci::into(isNullable));
        stmt.exchange(soci::into(extra));
        stmt.exchange(soci::into(colDefault, defaultInd));
        stmt.define_and_bind();
        stmt.execute();
        while (stmt.fetch()) {
          if (physicalColumns.size() >= target.table->columns.size()) return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
          // MariaDB 中无显式默认值的可空列有时以字面量 "NULL" 呈现，仅非 NULL 实际默认值视为有默认副作用。
          const bool hasDefault = (defaultInd == soci::i_ok) && (colDefault != "NULL");
          if (!physicalColumns.emplace(colName, ColumnInfo{dataType, isNullable, extra, hasDefault}).second) {
            return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
          }
          if (deadlineExpired(deadline)) return OFSN_ERR_TIMEOUT;
        }
      }
      if (physicalColumns.size() != target.table->columns.size()) return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
      for (const auto& column : target.table->columns) {
        const auto found = physicalColumns.find(column.physicalName);
        if (found == physicalColumns.end()) return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
        if (!mariadbDataTypeMatches(column.tag, found->second.dataType)) return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
        const auto extraLower = toLowerAscii(found->second.extra);
        if (forMutation && (found->second.hasDefault || column.generated
            || extraLower.find("generated") != std::string::npos
            || extraLower.find("auto_increment") != std::string::npos
            || extraLower.find("on update") != std::string::npos)) {
          return OFSN_ERR_NOT_SUPPORTED;
        }
        const bool physicalNullable = (found->second.isNullable == "YES");
        if (forMutation && physicalNullable != column.nullable) return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
      }

      // 3. 核实物理主键列序与受管 catalog 主键完全一致。
      std::vector<std::string> actualPk;
      {
        std::string pkCol;
        soci::statement stmt(conn);
        stmt.alloc();
        stmt.prepare(
            "SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.KEY_COLUMN_USAGE "
            "WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = :t AND CONSTRAINT_NAME = 'PRIMARY' "
            "ORDER BY ORDINAL_POSITION");
        stmt.exchange(soci::use(tableName, "t"));
        stmt.exchange(soci::into(pkCol));
        stmt.define_and_bind();
        stmt.execute();
        while (stmt.fetch()) {
          actualPk.push_back(pkCol);
          if (actualPk.size() > orderedKeyFields.size()) return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
        }
      }
      if (actualPk.size() != orderedKeyFields.size()) return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
      for (std::size_t i = 0; i < orderedKeyFields.size(); ++i) {
        const auto* col = runtime::databaseColumn(*target.table, orderedKeyFields[i]->columnId);
        if (!col || actualPk[i] != col->physicalName) return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
      }

      // 4. 写操作前核实目标表无隐藏触发器，并在需要时拒绝外键级联风险。
      if (forMutation) {
        std::int64_t triggerFound = 0;
        soci::statement trigStmt(conn);
        trigStmt.alloc();
        trigStmt.prepare(
            "SELECT 1 FROM INFORMATION_SCHEMA.TRIGGERS "
            "WHERE EVENT_OBJECT_SCHEMA = DATABASE() AND EVENT_OBJECT_TABLE = :t LIMIT 1");
        trigStmt.exchange(soci::use(tableName, "t"));
        trigStmt.exchange(soci::into(triggerFound));
        trigStmt.define_and_bind();
        trigStmt.execute();
        if (trigStmt.fetch()) return OFSN_ERR_NOT_SUPPORTED;

        if (checkForeignKeys) {
          // 同时检测当前库出向外键与跨库子表引用当前库目标表的入向外键，避免级联漏检与跨库误报。
          std::int64_t fkFound = 0;
          soci::statement fkStmt(conn);
          fkStmt.alloc();
          fkStmt.prepare(
              "SELECT 1 FROM INFORMATION_SCHEMA.KEY_COLUMN_USAGE "
              "WHERE REFERENCED_TABLE_NAME IS NOT NULL "
              "AND ((TABLE_SCHEMA = DATABASE() AND TABLE_NAME = :t1) "
              "OR (REFERENCED_TABLE_SCHEMA = DATABASE() AND REFERENCED_TABLE_NAME = :t2)) LIMIT 1");
          fkStmt.exchange(soci::use(tableName, "t1"));
          fkStmt.exchange(soci::use(tableName, "t2"));
          fkStmt.exchange(soci::into(fkFound));
          fkStmt.define_and_bind();
          fkStmt.execute();
          if (fkStmt.fetch()) return OFSN_ERR_NOT_SUPPORTED;
        }
      }
      return deadlineExpired(deadline) ? OFSN_ERR_TIMEOUT : OFSN_OK;
    } catch (const soci::mysql_soci_error& error) {
      return mapMariaDbErrno(static_cast<unsigned int>(error.get_backend_error_code()), deadline);
    } catch (const std::bad_alloc&) {
      return OFSN_ERR_RESOURCE_EXHAUSTED;
    } catch (...) {
      return deadlineExpired(deadline) ? OFSN_ERR_TIMEOUT : OFSN_ERR_INTERNAL;
    }
  });
#endif
}

ofsn_status_t verifyMariaDbPhysicalSchema(ofsn_database_session_t& session, const Deadline& deadline,
    const runtime::DatabaseOperationTarget& target,
    const std::vector<const runtime::DatabaseField*>& orderedKeyFields,
    bool forMutation, bool checkForeignKeys) noexcept {
  if (!session.connection) return OFSN_ERR_PERMISSION_DENIED;
  return verifyMariaDbPhysicalSchema(session, *session.connection, deadline, target,
      orderedKeyFields, forMutation, checkForeignKeys);
}

}  // namespace ofsl::database
