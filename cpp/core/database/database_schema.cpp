// @aiep ofsl-database-plan-0008-v2-18-pool-ddl-and-compression#feature/v218-database-expansion
// 受管结构化 DDL 与元数据查询：createTable/alterTable/dropTable/createIndex/dropIndex/listTables/describeTable。
// 全部经 managed_r1 的 database.schema 授权；SQL 只由结构化 DTO 生成，SQLite 另由 managedSchema Authorizer 兜底。
#include "database_schema.hpp"

#include "database_session_internal.hpp"

#include <algorithm>
#include <cctype>
#include <cstdlib>

namespace ofsl::database {
namespace {

using namespace managed_ext;
using core_internal::SessionAuthSnapshot;

std::string lower(std::string_view text) {
  std::string out(text);
  std::transform(out.begin(), out.end(), out.begin(), [](unsigned char c) { return static_cast<char>(std::tolower(c)); });
  return out;
}

bool isCatalogTable(const runtime::DatabaseOperationTarget& target, std::string_view name) {
  return std::any_of(target.tables.begin(), target.tables.end(),
      [&](const runtime::DatabaseTable* table) { return table && lower(table->physicalName) == name; });
}

template <typename Callback>
ofsn_status_t withSchemaScope(std::chrono::steady_clock::time_point startedAt, const ofsn_context_t* context,
    ofsn_database_session_t* handle, Callback&& callback) noexcept {
  return boundary([&]() -> ofsn_status_t {
    SessionAuthSnapshot auth;
    auto status = core_internal::captureSessionAuthSnapshot(handle, &auth);
    if (status != OFSN_OK) return status;
    runtime::DatabaseResourceRequest request;
    request.scope = runtime::DatabaseScope::Schema;
    request.resourceCode = runtime::DatabaseResourceCode::SchemaObject;
    return core_internal::withDatabaseSessionRequest(startedAt, context, handle, auth, request,
        [&](ofsn_database_session_t& session, const Deadline& deadline,
            const runtime::DatabaseOperationTarget& target) -> ofsn_status_t {
          if (target.database.schemaVersion != session.schemaVersion) return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
          auto inner = requireUsable(session, true);
          if (inner != OFSN_OK) return inner;
          inner = validateSessionSchemaVersion(session, deadline);
          if (inner != OFSN_OK) return inner;
          // 事务内 DDL 双端统一拒绝，避免隐式提交差异。
          if (session.transaction) return OFSN_ERR_BUSY;
          return callback(session, deadline, target);
        });
  });
}

// 迁移锁：MariaDB 使用含库名隔离的命名锁串行化 DDL（SQLite 由事务写锁串行化）。
std::string buildSchemaLockName(std::string_view dbName) {
  static constexpr std::string_view kPrefix = "ofsl_schema_migration_";
  auto isSafe = [](char c) noexcept {
    return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '_' || c == '-';
  };
  bool allSafe = !dbName.empty() && dbName.size() <= 40;
  if (allSafe) {
    for (char c : dbName) {
      if (!isSafe(c)) { allSafe = false; break; }
    }
  }
  if (allSafe) return std::string(kPrefix) + std::string(dbName);
  std::uint64_t hash = 14695981039346656037ULL;
  for (unsigned char c : dbName) {
    hash ^= c;
    hash *= 1099511628211ULL;
  }
  static constexpr char kHex[] = "0123456789abcdef";
  std::string out(kPrefix);
  for (int shift = 60; shift >= 0; shift -= 4) {
    out.push_back(kHex[(hash >> shift) & 0x0fU]);
  }
  return out;
}

class SchemaLock final {
public:
  SchemaLock(ofsn_database_session_t& session, const Deadline& deadline, std::string_view dbName) noexcept
      : session_(session), lockName_(buildSchemaLockName(dbName)) {
    if (session.backend != runtime::DatabaseBackendKind::MariaDb) { status_ = OFSN_OK; return; }
    bool granted = false;
    const RowCallback onRow = [&](const soci::row& row) {
      std::string cell;
      granted = rowCell(row, 0, &cell) && cell == "1";
      return false;
    };
    status_ = runGeneratedSql(session, deadline, SqlRole::managedSchema,
        "SELECT GET_LOCK('" + lockName_ + "', 5)", &onRow, nullptr);
    if (status_ == OFSN_OK && !granted) status_ = OFSN_ERR_BUSY;
    held_ = status_ == OFSN_OK;
  }
  ~SchemaLock() noexcept {
    if (!held_) return;
    const RowCallback ignore = [](const soci::row&) { return false; };
    // 使用独立短清理截止时间，避免 DDL 超时后因原 deadline 已过期而跳过 RELEASE_LOCK。
    const auto cleanupDeadline = std::chrono::steady_clock::now() + std::chrono::seconds(3);
    (void)runGeneratedSql(session_, cleanupDeadline, SqlRole::managedSchema,
        "SELECT RELEASE_LOCK('" + lockName_ + "')", &ignore, nullptr);
  }
  ofsn_status_t status() const noexcept { return status_; }
private:
  ofsn_database_session_t& session_;
  std::string lockName_;
  ofsn_status_t status_ = OFSN_OK;
  bool held_ = false;
};

ofsn_status_t tableExists(ofsn_database_session_t& session, const Deadline& deadline, const std::string& name, bool* exists) {
  const bool sqlite = session.backend == runtime::DatabaseBackendKind::Sqlite;
  const std::string sql = sqlite
      ? "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = '" + name + "'"
      : "SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_TYPE = 'BASE TABLE' AND TABLE_NAME = '"
          + name + "'";
  *exists = false;
  const RowCallback onRow = [&](const soci::row&) { *exists = true; return false; };
  return runGeneratedSql(session, deadline, SqlRole::managedSchema, sql, &onRow, nullptr);
}

struct ColumnInfo final {
  std::string name;
  int type = kText;
  std::uint64_t maxLength = 0;
  bool nullable = true, primaryKey = false, unique = false, autoIncrement = false;
};

int mapSqliteType(const std::string& declared, std::uint64_t* maxLength) {
  std::string t(declared);
  std::transform(t.begin(), t.end(), t.begin(), [](unsigned char c) { return static_cast<char>(std::toupper(c)); });
  if (t == "INTEGER" || t == "INT") return kInt64;
  if (t == "UINT64") return kUInt64;
  if (t == "REAL") return kFloat64;
  if (t == "BOOL") return kBool;
  if (t == "BLOB") return kBytes;
  if (t.rfind("BLOB(", 0) == 0 && t.size() > 6) {
    *maxLength = std::strtoull(t.c_str() + 5, nullptr, 10);
    return kBytes;
  }
  if (t == "DECIMALTEXT") return kDecimal;
  if (t == "DATETEXT") return kDate;
  if (t == "UTCDATETIMETEXT") return kUtcDateTime;
  if (t.rfind("VARCHAR(", 0) == 0 && t.size() > 9) {
    *maxLength = std::strtoull(t.c_str() + 8, nullptr, 10);
    return kVarchar;
  }
  return kText;
}

int mapMariaType(const std::string& columnType, std::uint64_t* maxLength) {
  const auto t = lower(columnType);
  const auto number = [&](std::size_t from) { return std::strtoull(t.c_str() + from, nullptr, 10); };
  if (t.rfind("bigint", 0) == 0) return t.find("unsigned") != std::string::npos ? kUInt64 : kInt64;
  if (t.rfind("tinyint(1)", 0) == 0) return kBool;
  if (t.rfind("double", 0) == 0 || t.rfind("float", 0) == 0) return kFloat64;
  if (t.rfind("varchar(", 0) == 0) { *maxLength = number(8); return kVarchar; }
  if (t.rfind("varbinary(", 0) == 0) { *maxLength = number(10); return kBytes; }
  if (t.find("blob") != std::string::npos) return kBytes;
  if (t.rfind("decimal", 0) == 0) return kDecimal;
  if (t.rfind("datetime", 0) == 0 || t.rfind("timestamp", 0) == 0) return kUtcDateTime;
  if (t.rfind("date", 0) == 0) return kDate;
  return kText;
}

Json columnJson(const ColumnInfo& c) {
  return Json::object({{"autoIncrement", Json::boolean(c.autoIncrement)}, {"defaultValue", Json{}},
      {"maxLength", c.maxLength ? u64(c.maxLength) : Json{}}, {"name", Json::string(c.name)},
      {"nullable", Json::boolean(c.nullable)}, {"primaryKey", Json::boolean(c.primaryKey)},
      {"type", Json::signedInteger(c.type)}, {"unique", Json::boolean(c.unique)}});
}

Json indexJson(const std::string& name, const std::vector<std::string>& columns, bool unique) {
  std::vector<Json> cols;
  for (const auto& col : columns) cols.push_back(Json::string(col));
  return Json::object({{"columns", Json::array(std::move(cols))}, {"name", Json::string(name)}, {"unique", Json::boolean(unique)}});
}

ofsn_status_t readColumns(ofsn_database_session_t& session, const Deadline& deadline, const std::string& name,
    std::vector<ColumnInfo>* columns) {
  columns->clear();
  if (session.backend == runtime::DatabaseBackendKind::Sqlite) {
    const RowCallback onRow = [&](const soci::row& row) {
      std::string cell, type;
      ColumnInfo c;
      if (!rowCell(row, 1, &c.name)) return true;
      rowCell(row, 2, &type);
      c.type = mapSqliteType(type, &c.maxLength);
      c.nullable = !(rowCell(row, 3, &cell) && cell == "1");
      c.primaryKey = rowCell(row, 5, &cell) && cell != "0";
      columns->push_back(std::move(c));
      return true;
    };
    auto status = runGeneratedSql(session, deadline, SqlRole::managedSchema, "PRAGMA table_info(" + quote(SqlDialect::Sqlite, name) + ")",
        &onRow, nullptr);
    if (status != OFSN_OK || columns->empty()) return status;
    std::string createSql;
    const RowCallback onSql = [&](const soci::row& row) { rowCell(row, 0, &createSql); return false; };
    status = runGeneratedSql(session, deadline, SqlRole::managedSchema,
        "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = '" + name + "'", &onSql, nullptr);
    if (status != OFSN_OK) return status;
    std::string upperSql = createSql;
    std::transform(upperSql.begin(), upperSql.end(), upperSql.begin(), [](unsigned char c) { return static_cast<char>(std::toupper(c)); });
    const bool autoInc = upperSql.find("AUTOINCREMENT") != std::string::npos;
    for (auto& c : *columns) c.autoIncrement = autoInc && c.primaryKey && c.type == kInt64;
    return OFSN_OK;
  }
  const RowCallback onRow = [&](const soci::row& row) {
    std::string cell;
    ColumnInfo c;
    if (!rowCell(row, 0, &c.name)) return true;
    std::string type, nullable, key, extra;
    rowCell(row, 1, &type);
    c.type = mapMariaType(type, &c.maxLength);
    c.nullable = rowCell(row, 2, &nullable) && nullable == "YES";
    c.primaryKey = rowCell(row, 3, &key) && key == "PRI";
    c.unique = key == "UNI";
    c.autoIncrement = rowCell(row, 4, &extra) && lower(extra).find("auto_increment") != std::string::npos;
    columns->push_back(std::move(c));
    return true;
  };
  return runGeneratedSql(session, deadline, SqlRole::managedSchema,
      "SELECT COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE, COLUMN_KEY, EXTRA FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() "
      "AND TABLE_NAME = '" + name + "' ORDER BY ORDINAL_POSITION", &onRow, nullptr);
}

ofsn_status_t validateIndexAgainstColumns(const IndexSpec& index, const std::vector<ColumnInfo>& columns) noexcept {
  for (const auto& colName : index.columns) {
    const auto found = std::find_if(columns.begin(), columns.end(), [&](const ColumnInfo& c) { return c.name == colName; });
    if (found == columns.end()) return OFSN_ERR_INVALID_ARG;
    if (validateIndexedColumnLimit(found->type, found->maxLength > 0, found->maxLength) != OFSN_OK)
      return OFSN_ERR_INVALID_ARG;
  }
  return OFSN_OK;
}

ofsn_status_t readIndexes(ofsn_database_session_t& session, const Deadline& deadline, const std::string& name,
    std::vector<ColumnInfo>* columns, std::vector<Json>* indexes) {
  if (session.backend == runtime::DatabaseBackendKind::Sqlite) {
    struct Entry { std::string name; bool unique; char origin; };
    std::vector<Entry> entries;
    const RowCallback onList = [&](const soci::row& row) {
      std::string idxName, unique, origin;
      if (rowCell(row, 1, &idxName)) {
        rowCell(row, 2, &unique);
        rowCell(row, 3, &origin);
        entries.push_back({idxName, unique == "1", origin.empty() ? 'c' : origin[0]});
      }
      return true;
    };
    auto status = runGeneratedSql(session, deadline, SqlRole::managedSchema, "PRAGMA index_list(" + quote(SqlDialect::Sqlite, name) + ")",
        &onList, nullptr);
    if (status != OFSN_OK) return status;
    for (const auto& entry : entries) {
      if (!validLowerIdentifier(entry.name) && entry.origin == 'c') continue;
      std::vector<std::string> cols;
      const RowCallback onInfo = [&](const soci::row& row) {
        std::string col;
        if (rowCell(row, 2, &col)) cols.push_back(col);
        return true;
      };
      std::string quoted = quote(SqlDialect::Sqlite, entry.name);
      status = runGeneratedSql(session, deadline, SqlRole::managedSchema, "PRAGMA index_info(" + quoted + ")", &onInfo, nullptr);
      if (status != OFSN_OK) return status;
      if (entry.origin == 'u' && cols.size() == 1) {
        for (auto& c : *columns) if (c.name == cols.front()) c.unique = true;
      } else if (entry.origin == 'c') {
        indexes->push_back(indexJson(entry.name, cols, entry.unique));
      }
    }
    return OFSN_OK;
  }
  std::string current;
  std::vector<std::string> cols;
  bool unique = false;
  const auto flush = [&]() {
    if (!current.empty() && current != "PRIMARY") indexes->push_back(indexJson(current, cols, unique));
    cols.clear();
  };
  const RowCallback onRow = [&](const soci::row& row) {
    std::string idx, nonUnique, col;
    if (!rowCell(row, 0, &idx) || !rowCell(row, 2, &col)) return true;
    rowCell(row, 1, &nonUnique);
    if (idx != current) { flush(); current = idx; unique = nonUnique == "0"; }
    cols.push_back(col);
    return true;
  };
  const auto status = runGeneratedSql(session, deadline, SqlRole::managedSchema,
      "SELECT INDEX_NAME, NON_UNIQUE, COLUMN_NAME FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() "
      "AND TABLE_NAME = '" + name + "' ORDER BY INDEX_NAME, SEQ_IN_INDEX", &onRow, nullptr);
  flush();
  return status;
}

ofsn_status_t migrationResult(const ofsn_database_session_t& session, const Deadline& deadline, bool applied,
    const std::string& target, std::uint8_t* out, std::uint64_t cap, std::uint64_t* len) {
  const Json result = Json::object({{"applied", Json::boolean(applied)}, {"outcome", Json::signedInteger(kOutcomeCompleted)},
      {"targetName", Json::string(target)}});
  return encodeResult(result, generatedCanonicalEncodeSchemaMigrationResult, session.limits, out, cap, len, &deadline);
}

// 执行前预检回执容量，避免 DDL 已生效后才返回 BUFFER_TOO_SMALL。
ofsn_status_t precheckMigration(const ofsn_database_session_t& session, const Deadline& deadline, const std::string& target,
    std::uint64_t cap, std::uint64_t* len) {
  std::uint64_t need = 0;
  const Json sample = Json::object({{"applied", Json::boolean(true)}, {"outcome", Json::signedInteger(kOutcomeCompleted)},
      {"targetName", Json::string(target)}});
  auto status = encodeResult(sample, generatedCanonicalEncodeSchemaMigrationResult, session.limits, nullptr, 0, &need, &deadline);
  if (status != OFSN_OK) return status;
  if (cap < need) { *len = need; return OFSN_ERR_BUFFER_TOO_SMALL; }
  return OFSN_OK;
}

// 依次执行语句；SQLite 在受管事务内原子完成，MariaDB 失败时尽力清理本次新建的表。
ofsn_status_t runStatements(ofsn_database_session_t& session, const Deadline& deadline,
    std::string_view dbName, const std::vector<std::string>& statements, const std::string& createdTable) {
  SchemaLock lock(session, deadline, dbName);
  if (lock.status() != OFSN_OK) return lock.status();
  const bool sqlite = session.backend == runtime::DatabaseBackendKind::Sqlite;
  bool owned = false;
  if (sqlite) {
    const auto begin = beginOwnedTransaction(session, deadline, &owned);
    if (begin != OFSN_OK) return begin;
  }
  ofsn_status_t result = OFSN_OK;
  for (const auto& sql : statements) {
    result = runGeneratedSql(session, deadline, SqlRole::managedSchema, sql, nullptr, nullptr);
    if (result != OFSN_OK) break;
  }
  if (sqlite) return finishOwnedTransaction(session, deadline, owned, result);
  if (result != OFSN_OK && !createdTable.empty())
    (void)runGeneratedSql(session, deadline, SqlRole::managedSchema, "DROP TABLE IF EXISTS " + quote(SqlDialect::MariaDb, createdTable),
        nullptr, nullptr);
  return result;
}

constexpr std::uint64_t kMaxWire = 1048576ULL;
bool outputOk(std::uint8_t* out, std::uint64_t cap, std::uint64_t* len) noexcept { return len && (out || !cap); }
bool textPtrOk(const char* text, std::uint64_t length) noexcept { return text || !length; }

}  // namespace

ofsn_status_t createTable(std::chrono::steady_clock::time_point startedAt, const ofsn_context_t* context,
    ofsn_database_session_t* handle, const Json& table, std::uint64_t wire, std::uint8_t* out, std::uint64_t cap,
    std::uint64_t* len) noexcept {
  if (!outputOk(out, cap, len)) return OFSN_ERR_NULL_PTR;
  *len = 0;
  if (wire > kMaxWire) return OFSN_ERR_RESOURCE_EXHAUSTED;
  return withSchemaScope(startedAt, context, handle, [&](auto& session, const auto& deadline, const auto& target) -> ofsn_status_t {
    TableSpec spec;
    auto status = parseTableSpec(table, &spec);
    if (status != OFSN_OK) return status;
    if (isCatalogTable(target, spec.name)) return OFSN_ERR_PERMISSION_DENIED;
    std::vector<std::string> statements;
    status = buildCreateTable(dialectOf(session), spec, &statements);
    if (status != OFSN_OK) return status;
    status = precheckMigration(session, deadline, spec.name, cap, len);
    if (status != OFSN_OK) return status;
    bool existed = false;
    status = tableExists(session, deadline, spec.name, &existed);
    if (status != OFSN_OK) return status;
    if (existed) {
      if (!spec.ifNotExists) return OFSN_ERR_BUSY;
      return migrationResult(session, deadline, false, spec.name, out, cap, len);
    }
    status = runStatements(session, deadline, target.database.mariadb.database, statements, spec.name);
    if (status != OFSN_OK) return status;
    return migrationResult(session, deadline, true, spec.name, out, cap, len);
  });
}

ofsn_status_t alterTable(std::chrono::steady_clock::time_point startedAt, const ofsn_context_t* context,
    ofsn_database_session_t* handle, const Json& spec, std::uint64_t wire, std::uint8_t* out, std::uint64_t cap,
    std::uint64_t* len) noexcept {
  if (!outputOk(out, cap, len)) return OFSN_ERR_NULL_PTR;
  *len = 0;
  if (wire > kMaxWire) return OFSN_ERR_RESOURCE_EXHAUSTED;
  return withSchemaScope(startedAt, context, handle, [&](auto& session, const auto& deadline, const auto& target) -> ofsn_status_t {
    std::string table, columnName, newName, indexName;
    std::int64_t op = 0;
    bool ifExists = false;
    if (!readString(member(spec, "tableName"), &table) || !validLowerIdentifier(table) || !readInt(member(spec, "op"), &op))
      return OFSN_ERR_INVALID_ARG;
    if (const auto* flag = member(spec, "ifExists"); !isNull(flag) && !readBool(flag, &ifExists)) return OFSN_ERR_INVALID_ARG;
    if (isCatalogTable(target, table)) return OFSN_ERR_PERMISSION_DENIED;
    const auto dialect = dialectOf(session);
    auto status = precheckMigration(session, deadline, table, cap, len);
    if (status != OFSN_OK) return status;
    bool existed = false;
    status = tableExists(session, deadline, table, &existed);
    if (status != OFSN_OK) return status;
    if (!existed) return OFSN_DATABASE_ERR_NOT_FOUND;
    std::vector<ColumnInfo> columns;
    std::vector<std::string> statements;
    bool noop = false;
    const std::string quotedTable = quote(dialect, table);
    switch (op) {
      case 1: {  // ADD_COLUMN
        const auto* def = member(spec, "column");
        ColumnSpec column;
        if (isNull(def)) return OFSN_ERR_INVALID_ARG;
        status = parseColumnSpec(*def, &column);
        if (status != OFSN_OK) return status;
        if (column.primaryKey || column.unique || column.autoIncrement || (!column.nullable && !column.defaultValue))
          return OFSN_ERR_INVALID_ARG;
        std::string text;
        status = buildColumnDefinition(dialect, column, false, &text);
        if (status != OFSN_OK) return status;
        statements.push_back("ALTER TABLE " + quotedTable + " ADD COLUMN " + text);
        break;
      }
      case 2: case 3: {  // DROP_COLUMN / RENAME_COLUMN
        if (!readString(member(spec, "columnName"), &columnName) || !validLowerIdentifier(columnName)) return OFSN_ERR_INVALID_ARG;
        status = readColumns(session, deadline, table, &columns);
        if (status != OFSN_OK) return status;
        const auto found = std::find_if(columns.begin(), columns.end(), [&](const ColumnInfo& c) { return c.name == columnName; });
        if (found == columns.end()) {
          if (op == 2 && ifExists) { noop = true; break; }
          return OFSN_DATABASE_ERR_NOT_FOUND;
        }
        if (found->primaryKey) return OFSN_ERR_PERMISSION_DENIED;
        if (op == 2) {
          statements.push_back("ALTER TABLE " + quotedTable + " DROP COLUMN " + quote(dialect, columnName));
        } else {
          if (!readString(member(spec, "newColumnName"), &newName) || !validLowerIdentifier(newName)) return OFSN_ERR_INVALID_ARG;
          statements.push_back("ALTER TABLE " + quotedTable + " RENAME COLUMN " + quote(dialect, columnName) + " TO " + quote(dialect, newName));
        }
        break;
      }
      case 4: {  // ADD_INDEX
        const auto* def = member(spec, "index");
        IndexSpec index;
        if (isNull(def)) return OFSN_ERR_INVALID_ARG;
        status = parseIndexSpec(*def, &index);
        if (status != OFSN_OK) return status;
        status = readColumns(session, deadline, table, &columns);
        if (status != OFSN_OK) return status;
        status = validateIndexAgainstColumns(index, columns);
        if (status != OFSN_OK) return status;
        std::string text;
        status = buildCreateIndex(dialect, table, index, false, &text);
        if (status != OFSN_OK) return status;
        statements.push_back(std::move(text));
        break;
      }
      case 5:  // DROP_INDEX
        if (!readString(member(spec, "indexName"), &indexName) || !validLowerIdentifier(indexName)) return OFSN_ERR_INVALID_ARG;
        statements.push_back(buildDropIndex(dialect, table, indexName, ifExists));
        break;
      default: return OFSN_ERR_INVALID_ARG;
    }
    if (noop) return migrationResult(session, deadline, false, table, out, cap, len);
    status = runStatements(session, deadline, target.database.mariadb.database, statements, std::string());
    if (status != OFSN_OK) return status;
    return migrationResult(session, deadline, true, table, out, cap, len);
  });
}

ofsn_status_t dropTable(std::chrono::steady_clock::time_point startedAt, const ofsn_context_t* context,
    ofsn_database_session_t* handle, const char* tableName, std::uint64_t tableLen, std::int32_t ifExists,
    std::uint8_t* out, std::uint64_t cap, std::uint64_t* len) noexcept {
  if (!outputOk(out, cap, len) || !textPtrOk(tableName, tableLen)) return OFSN_ERR_NULL_PTR;
  *len = 0;
  if (tableLen > 64) return OFSN_ERR_INVALID_ARG;
  const std::string table(tableName ? tableName : "", static_cast<std::size_t>(tableLen));
  return withSchemaScope(startedAt, context, handle, [&](auto& session, const auto& deadline, const auto& target) -> ofsn_status_t {
    if (!validLowerIdentifier(table)) return OFSN_ERR_INVALID_ARG;
    if (isCatalogTable(target, table)) return OFSN_ERR_PERMISSION_DENIED;
    auto status = precheckMigration(session, deadline, table, cap, len);
    if (status != OFSN_OK) return status;
    bool existed = false;
    status = tableExists(session, deadline, table, &existed);
    if (status != OFSN_OK) return status;
    if (!existed) {
      if (!ifExists) return OFSN_DATABASE_ERR_NOT_FOUND;
      return migrationResult(session, deadline, false, table, out, cap, len);
    }
    status = runStatements(session, deadline, target.database.mariadb.database,
        {"DROP TABLE " + quote(dialectOf(session), table)}, std::string());
    if (status != OFSN_OK) return status;
    return migrationResult(session, deadline, true, table, out, cap, len);
  });
}

ofsn_status_t createIndex(std::chrono::steady_clock::time_point startedAt, const ofsn_context_t* context,
    ofsn_database_session_t* handle, const char* tableName, std::uint64_t tableLen, const Json& indexJsonValue,
    std::uint64_t wire, std::int32_t ifNotExists, std::uint8_t* out, std::uint64_t cap, std::uint64_t* len) noexcept {
  if (!outputOk(out, cap, len) || !textPtrOk(tableName, tableLen)) return OFSN_ERR_NULL_PTR;
  *len = 0;
  if (tableLen > 64) return OFSN_ERR_INVALID_ARG;
  if (wire > 65536ULL) return OFSN_ERR_RESOURCE_EXHAUSTED;
  const std::string table(tableName ? tableName : "", static_cast<std::size_t>(tableLen));
  return withSchemaScope(startedAt, context, handle, [&](auto& session, const auto& deadline, const auto& target) -> ofsn_status_t {
    IndexSpec index;
    auto status = parseIndexSpec(indexJsonValue, &index);
    if (status != OFSN_OK || !validLowerIdentifier(table)) return OFSN_ERR_INVALID_ARG;
    if (isCatalogTable(target, table)) return OFSN_ERR_PERMISSION_DENIED;
    status = precheckMigration(session, deadline, index.name, cap, len);
    if (status != OFSN_OK) return status;
    bool existed = false;
    status = tableExists(session, deadline, table, &existed);
    if (status != OFSN_OK) return status;
    if (!existed) return OFSN_DATABASE_ERR_NOT_FOUND;
    std::vector<ColumnInfo> columns;
    status = readColumns(session, deadline, table, &columns);
    if (status != OFSN_OK) return status;
    status = validateIndexAgainstColumns(index, columns);
    if (status != OFSN_OK) return status;
    std::string sql;
    status = buildCreateIndex(dialectOf(session), table, index, ifNotExists != 0, &sql);
    if (status != OFSN_OK) return status;
    status = runStatements(session, deadline, target.database.mariadb.database, {sql}, std::string());
    if (status != OFSN_OK) return status;
    return migrationResult(session, deadline, true, index.name, out, cap, len);
  });
}

ofsn_status_t dropIndex(std::chrono::steady_clock::time_point startedAt, const ofsn_context_t* context,
    ofsn_database_session_t* handle, const char* tableName, std::uint64_t tableLen, const char* indexName,
    std::uint64_t indexLen, std::int32_t ifExists, std::uint8_t* out, std::uint64_t cap, std::uint64_t* len) noexcept {
  if (!outputOk(out, cap, len) || !textPtrOk(tableName, tableLen) || !textPtrOk(indexName, indexLen)) return OFSN_ERR_NULL_PTR;
  *len = 0;
  if (tableLen > 64 || indexLen > 64) return OFSN_ERR_INVALID_ARG;
  const std::string table(tableName ? tableName : "", static_cast<std::size_t>(tableLen));
  const std::string index(indexName ? indexName : "", static_cast<std::size_t>(indexLen));
  return withSchemaScope(startedAt, context, handle, [&](auto& session, const auto& deadline, const auto& target) -> ofsn_status_t {
    if (!validLowerIdentifier(table) || !validLowerIdentifier(index)) return OFSN_ERR_INVALID_ARG;
    if (isCatalogTable(target, table)) return OFSN_ERR_PERMISSION_DENIED;
    auto status = precheckMigration(session, deadline, index, cap, len);
    if (status != OFSN_OK) return status;
    status = runStatements(session, deadline, target.database.mariadb.database,
        {buildDropIndex(dialectOf(session), table, index, ifExists != 0)}, std::string());
    if (status != OFSN_OK) return status;
    return migrationResult(session, deadline, true, index, out, cap, len);
  });
}

ofsn_status_t listTables(std::chrono::steady_clock::time_point startedAt, const ofsn_context_t* context,
    ofsn_database_session_t* handle, std::uint8_t* out, std::uint64_t cap, std::uint64_t* len) noexcept {
  if (!outputOk(out, cap, len)) return OFSN_ERR_NULL_PTR;
  *len = 0;
  return withSchemaScope(startedAt, context, handle, [&](auto& session, const auto& deadline, const auto&) -> ofsn_status_t {
    const bool sqlite = session.backend == runtime::DatabaseBackendKind::Sqlite;
    std::vector<Json> names;
    const RowCallback onRow = [&](const soci::row& row) {
      std::string name;
      if (rowCell(row, 0, &name) && validLowerIdentifier(name)) names.push_back(Json::string(name));
      return names.size() < 1024;
    };
    const auto status = runGeneratedSql(session, deadline, SqlRole::managedSchema,
        sqlite ? "SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name"
               : "SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_TYPE = 'BASE TABLE' ORDER BY TABLE_NAME",
        &onRow, nullptr);
    if (status != OFSN_OK) return status;
    return encodeResult(Json::object({{"tables", Json::array(std::move(names))}}), generatedCanonicalEncodeSchemaTableListResult,
        session.limits, out, cap, len, &deadline);
  });
}

ofsn_status_t describeTable(std::chrono::steady_clock::time_point startedAt, const ofsn_context_t* context,
    ofsn_database_session_t* handle, const char* tableName, std::uint64_t tableLen, std::uint8_t* out, std::uint64_t cap,
    std::uint64_t* len, std::int32_t* present) noexcept {
  if (!present || !outputOk(out, cap, len) || !textPtrOk(tableName, tableLen)) return OFSN_ERR_NULL_PTR;
  *len = 0;
  *present = 0;
  if (tableLen > 64) return OFSN_ERR_INVALID_ARG;
  const std::string table(tableName ? tableName : "", static_cast<std::size_t>(tableLen));
  return withSchemaScope(startedAt, context, handle, [&](auto& session, const auto& deadline, const auto&) -> ofsn_status_t {
    if (!validLowerIdentifier(table)) return OFSN_ERR_INVALID_ARG;
    bool existed = false;
    auto status = tableExists(session, deadline, table, &existed);
    if (status != OFSN_OK || !existed) return status;
    std::vector<ColumnInfo> columns;
    std::vector<Json> indexes;
    status = readColumns(session, deadline, table, &columns);
    if (status != OFSN_OK) return status;
    status = readIndexes(session, deadline, table, &columns, &indexes);
    if (status != OFSN_OK) return status;
    std::vector<Json> columnValues;
    for (const auto& c : columns) columnValues.push_back(columnJson(c));
    const Json info = Json::object({{"columns", Json::array(std::move(columnValues))}, {"indexes", Json::array(std::move(indexes))},
        {"name", Json::string(table)}});
    status = encodeResult(info, generatedCanonicalEncodeSchemaTableInfo, session.limits, out, cap, len, &deadline);
    if (status == OFSN_OK || status == OFSN_ERR_BUFFER_TOO_SMALL) *present = 1;
    return status;
  });
}

}  // namespace ofsl::database
