// @aiep ofsl-plan-0007-database-sqlite-mysql-unified-api#feature/db-query
// SQLite（Native 与 Web OPFS）结构化查询与命名只读查询实现（原版 SOCI 4.1.4）。
#include "database_sqlite_query.hpp"
#include "database_filter_sql.hpp"
#include "database_repository_mutation_internal.hpp"
#include "../../runtime/ofsn_utf8.h"

#include <soci/blob.h>
#include <soci/blob-exchange.h>
#include <soci/statement.h>

#include <algorithm>
#include <cmath>
#include <limits>
#include <memory>
#include <new>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

namespace ofsl::database {
namespace {

using repository_mutation_internal::sqlStatus;
using sqlite_query_internal::supportedSqliteTag;

struct SqliteResultColumn final {
  std::string id;
  runtime::DatabaseValueTag tag = runtime::DatabaseValueTag::Null;
  bool nullable = false;
  std::uint64_t maxValueBytes = 0;
  soci::indicator indicator = soci::i_null;
  std::int64_t integer = 0;
  double real = 0;
  std::string text;
  ofstd::ByteStorage bytes;
  std::unique_ptr<soci::blob> blob;
};

ofsn_status_t sqliteQueryError(const soci::sqlite3_soci_error& error, const SqlPolicy& policy,
    const NativeBusyDeadline& busy, const Deadline& deadline) noexcept {
  return sqlStatus(error.result(), policy, busy, deadline);
}

void bindResultColumns(soci::statement& statement, soci::session& connection,
    std::vector<std::unique_ptr<SqliteResultColumn>>& columns) {
  for (const auto& col : columns) {
    if (col->tag == runtime::DatabaseValueTag::Float64) {
      statement.exchange(soci::into(col->real, col->indicator));
    } else if (repositoryIsTextTag(col->tag)) {
      statement.exchange(soci::into(col->text, col->indicator));
    } else if (col->tag == runtime::DatabaseValueTag::Bytes) {
      col->blob = std::make_unique<soci::blob>(connection);
      statement.exchange(soci::into(*col->blob, col->indicator));
    } else {
      statement.exchange(soci::into(col->integer, col->indicator));
    }
  }
}

ofsn_status_t readRowFromColumns(const std::vector<std::unique_ptr<SqliteResultColumn>>& columns,
    std::uint64_t maxValueBytes, std::uint64_t maxResultBytes,
    std::uint64_t* approxBytes, Json* outRow) {
  std::vector<std::pair<std::string, Json>> fields;
  fields.reserve(columns.size());
  for (const auto& col : columns) {
    Json boolVal, int64Val, uint64Val, float64Val, textVal, bytesVal, decVal, dateVal, dtVal;
    auto tag = col->tag;
    std::uint64_t valueBytes = 32;
    if (col->indicator == soci::i_null) {
      if (!col->nullable) return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
      tag = runtime::DatabaseValueTag::Null;
    } else if (tag == runtime::DatabaseValueTag::Bool) {
      if (col->integer != 0 && col->integer != 1) return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
      boolVal = Json::boolean(col->integer != 0);
    } else if (tag == runtime::DatabaseValueTag::Int64) {
      int64Val = Json::signedInteger(col->integer);
    } else if (tag == runtime::DatabaseValueTag::UInt64) {
      if (col->integer < 0) return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
      uint64Val = Json::unsignedInteger(static_cast<std::uint64_t>(col->integer));
    } else if (tag == runtime::DatabaseValueTag::Float64) {
      if (!std::isfinite(col->real)) return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
      float64Val = Json::number(col->real);
    } else if (repositoryIsTextTag(tag)) {
      const auto colMax = col->maxValueBytes ? (std::min)(col->maxValueBytes, maxValueBytes) : maxValueBytes;
      if (col->text.size() > colMax) return OFSN_ERR_RESOURCE_EXHAUSTED;
      if (!runtime::is_valid_utf8(reinterpret_cast<const std::uint8_t*>(col->text.data()), col->text.size())) {
        return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
      }
      valueBytes += col->text.size();
      if (tag == runtime::DatabaseValueTag::Text) textVal = Json::string(col->text);
      else if (tag == runtime::DatabaseValueTag::DecimalText) decVal = Json::string(col->text);
      else if (tag == runtime::DatabaseValueTag::Date) dateVal = Json::string(col->text);
      else dtVal = Json::string(col->text);
    } else if (tag == runtime::DatabaseValueTag::Bytes) {
      const auto colMax = col->maxValueBytes ? (std::min)(col->maxValueBytes, maxValueBytes) : maxValueBytes;
      const auto len = col->blob->get_len();
      if (len > colMax) return OFSN_ERR_RESOURCE_EXHAUSTED;
      ofstd::ByteStorage bytes(len);
      if (len != 0 && col->blob->read_from_start(bytes.data(), len) != len) return OFSN_ERR_INTERNAL;
      valueBytes += len;
      bytesVal = Json::bytes(std::move(bytes));
    }
    if (valueBytes > maxResultBytes || *approxBytes > maxResultBytes - valueBytes) {
      return OFSN_ERR_RESOURCE_EXHAUSTED;
    }
    *approxBytes += valueBytes;
    fields.emplace_back(col->id, Json::object({
        {"boolValue", std::move(boolVal)}, {"bytesValue", std::move(bytesVal)},
        {"dateValue", std::move(dateVal)}, {"decimalValue", std::move(decVal)},
        {"float64Value", std::move(float64Val)}, {"int64Value", std::move(int64Val)},
        {"tag", Json::signedInteger(static_cast<std::int64_t>(tag))}, {"textValue", std::move(textVal)},
        {"uint64Value", std::move(uint64Val)}, {"utcDateTimeValue", std::move(dtVal)}}));
  }
  *outRow = Json::object({{"fields", Json::object(std::move(fields))}});
  return OFSN_OK;
}

ofsn_status_t collectOrderedPrimaryKeys(const runtime::DatabaseOperationTarget& target,
    std::vector<const runtime::DatabaseField*>* outKeys) {
  if (!target.entity || !target.table || target.entity->primaryKey.empty()
      || target.entity->primaryKey.size() != target.table->primaryKey.size()) {
    return OFSN_ERR_NOT_SUPPORTED;
  }
  outKeys->clear();
  outKeys->reserve(target.entity->primaryKey.size());
  for (std::size_t i = 0; i < target.entity->primaryKey.size(); ++i) {
    const auto* field = runtime::databaseField(*target.entity, target.entity->primaryKey[i]);
    if (!field || field->nullable || field->columnId != target.table->primaryKey[i]) {
      return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
    }
    outKeys->push_back(field);
  }
  return OFSN_OK;
}

ofsn_status_t beginInternalReadSnapshot(ofsn_database_session_t& session, soci::session& conn,
    const Deadline& deadline, NativeBusyDeadline& busy) noexcept {
  Authorizer authorizer(session, SqlRole::internal);
  busy.reset();
  try {
    conn.begin();
    return OFSN_OK;
  } catch (const soci::sqlite3_soci_error& error) {
    return sqliteQueryError(error, authorizer.policy(), busy, deadline);
  } catch (...) {
    return sqlStatus(authorizer.policy(), busy, deadline);
  }
}

ofsn_status_t endInternalReadSnapshot(ofsn_database_session_t& session, soci::session& conn,
    const Deadline& deadline, NativeBusyDeadline& busy) noexcept {
  Authorizer authorizer(session, SqlRole::internal);
  busy.reset();
  auto failRollback = [&](ofsn_status_t st) noexcept {
    if (&conn == session.connection.get()) session.invalid = true;
    else { try { conn.close(); } catch (...) {} }
    return st;
  };
  try {
    conn.rollback();
    if (authorizer.policy().denied || authorizer.policy().callbackFailure != OFSN_OK) {
      return failRollback(sqlStatus(authorizer.policy(), busy, deadline));
    }
    return OFSN_OK;
  } catch (const soci::sqlite3_soci_error& error) {
    return failRollback(sqliteQueryError(error, authorizer.policy(), busy, deadline));
  } catch (...) {
    return failRollback(sqlStatus(authorizer.policy(), busy, deadline));
  }
}

}  // namespace

ofsn_status_t runSqliteRepositoryFindBySql(ofsn_database_session_t& session, const Deadline& deadline,
    const runtime::DatabaseOperationTarget& target, const Json& filterJson, const Json& optionsJson,
    bool singleRowMode, Json* resultOut) noexcept {
  if (!resultOut) return OFSN_ERR_NULL_PTR;
  return boundary([&]() -> ofsn_status_t {
    if (!session.connection || !session.connection->is_connected() || session.invalid
        || session.disposed || session.disposing) return OFSN_ERR_NOT_INITIALIZED;
    if (!target.database.catalog || !target.entity || !target.table) return OFSN_ERR_INVALID_ARG;
    if (deadlineExpired(deadline)) return OFSN_ERR_TIMEOUT;

    std::vector<const runtime::DatabaseField*> keys;
    auto status = collectOrderedPrimaryKeys(target, &keys);
    if (status != OFSN_OK) return status;

    CompiledFilter filter;
    status = compileEntityFilter(SqlDialect::Sqlite, target, filterJson, session.limits, false, 0, &filter);
    if (status != OFSN_OK) return status;
    CompiledFindOptions options;
    status = compileFindOptions(SqlDialect::Sqlite, target, optionsJson, session.limits, singleRowMode, &options);
    if (status != OFSN_OK) return status;

    RepositoryParameterBindings bindings;
    if (!filter.paramDefinitions.empty()) {
      status = bindings.initialize(filter.paramDefinitions, filter.paramValuesObject,
          session.limits, filter.bindingNames);
      if (status != OFSN_OK) return status;
    }

    if (target.fields.size() != target.entity->fields.size() || target.fields.empty()) return OFSN_ERR_NOT_SUPPORTED;
    const auto& selectedFields = options.projectionFields.empty() ? target.fields : options.projectionFields;
    std::vector<std::unique_ptr<SqliteResultColumn>> outputs;
    outputs.reserve(selectedFields.size());
    std::string sql = "SELECT ";
    for (std::size_t i = 0; i < selectedFields.size(); ++i) {
      const auto* field = selectedFields[i];
      if (!field || !supportedSqliteTag(field->tag)) return OFSN_ERR_NOT_SUPPORTED;
      const auto* column = runtime::databaseColumn(*target.table, field->columnId);
      if (!column || column->tag != field->tag) return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
      if (i > 0) sql += ",";
      sql += quoteDialectIdentifier(SqlDialect::Sqlite, column->physicalName);
      auto col = std::make_unique<SqliteResultColumn>();
      col->id = field->id;
      col->tag = field->tag;
      col->nullable = field->nullable;
      outputs.push_back(std::move(col));
    }
    sql += " FROM " + quoteDialectIdentifier(SqlDialect::Sqlite, target.table->physicalName);
    sql += filter.whereClause;
    sql += options.orderByClause;
    // 未显式指定 limit 时取 maxRows+1 以检测超限并报错（不截断）。
    const std::uint64_t fetchLimit = singleRowMode ? 1ULL
        : (options.hasExplicitLimit ? static_cast<std::uint64_t>(options.limit)
            : static_cast<std::uint64_t>(session.limits.maxRows) + 1ULL);
    sql += " LIMIT " + std::to_string(fetchLimit);
    if (options.hasOffset) sql += " OFFSET " + std::to_string(options.offset);
    if (sql.size() > static_cast<std::size_t>(session.limits.maxSqlBytes)) return OFSN_ERR_RESOURCE_EXHAUSTED;

    ReadPoolLease readLease(session, deadline);
    if (readLease.status() != OFSN_OK) return readLease.status();
    auto& readConn = readLease.connection();
    status = validateSessionSchemaVersion(session, readConn, deadline);
    if (status != OFSN_OK) return status;

    std::vector<const runtime::DatabaseField*> allowedReadFields = filter.referencedFields;
    for (const auto* f : options.referencedFields) {
      if (std::find(allowedReadFields.begin(), allowedReadFields.end(), f) == allowedReadFields.end()) {
        allowedReadFields.push_back(f);
      }
    }
    for (const auto* f : selectedFields) {
      if (std::find(allowedReadFields.begin(), allowedReadFields.end(), f) == allowedReadFields.end()) {
        allowedReadFields.push_back(f);
      }
    }

    NativeBusyDeadline busy(session, deadline);
    if (!busy.ready()) return OFSN_ERR_NOT_INITIALIZED;
    ActiveDeadline activeDeadline(session, deadline);
    const bool internalSnapshot = !session.transaction;
    if (internalSnapshot) {
      status = beginInternalReadSnapshot(session, readConn, deadline, busy);
      if (status != OFSN_OK) return status;
    }

    std::vector<Json> rows;
    const auto runSnapshot = [&]() -> ofsn_status_t {
      auto schemaSt = verifyRepositoryPrimaryKeySchema(session, readConn, deadline, busy, target, keys);
      if (schemaSt != OFSN_OK) return schemaSt;
      Authorizer auth(session, SqlRole::repositoryQuery, &target);
      auth.policy().filterFields = &allowedReadFields;
      try {
        soci::statement stmt(readConn);
        stmt.alloc();
        stmt.prepare(sql);
        if (!filter.paramDefinitions.empty()) bindings.exchange(stmt, readConn);
        bindResultColumns(stmt, readConn, outputs);
        stmt.define_and_bind();
        if (deadlineExpired(deadline)) return OFSN_ERR_TIMEOUT;
        busy.reset();
        stmt.execute();
        std::uint64_t approxBytes = 16;
        while (stmt.fetch()) {
          if (deadlineExpired(deadline)) return OFSN_ERR_TIMEOUT;
          if (!singleRowMode && !options.hasExplicitLimit
              && rows.size() >= static_cast<std::size_t>(session.limits.maxRows)) {
            return OFSN_ERR_RESOURCE_EXHAUSTED;
          }
          Json row;
          const auto rowSt = readRowFromColumns(outputs,
              static_cast<std::uint64_t>(session.limits.maxValueBytes),
              static_cast<std::uint64_t>(session.limits.maxResultBytes), &approxBytes, &row);
          if (rowSt != OFSN_OK) return rowSt;
          rows.push_back(std::move(row));
          if (singleRowMode) break;
        }
        if (auth.policy().denied || auth.policy().callbackFailure != OFSN_OK) {
          return sqlStatus(auth.policy(), busy, deadline);
        }
        if (!auth.policy().sawSelect || !auth.policy().sawRead) return OFSN_ERR_PERMISSION_DENIED;
        return deadlineExpired(deadline) ? OFSN_ERR_TIMEOUT : OFSN_OK;
      } catch (const soci::sqlite3_soci_error& error) {
        return sqliteQueryError(error, auth.policy(), busy, deadline);
      } catch (const std::bad_alloc&) {
        return OFSN_ERR_RESOURCE_EXHAUSTED;
      } catch (...) {
        return sqlStatus(auth.policy(), busy, deadline);
      }
    };

    status = deadlineExpired(deadline) ? OFSN_ERR_TIMEOUT : runSnapshot();
    if (internalSnapshot) {
      const auto endSt = endInternalReadSnapshot(session, readConn, deadline, busy);
      if (endSt != OFSN_OK) return endSt;
    }
    if (status != OFSN_OK) return status;
    if (singleRowMode) {
      *resultOut = rows.empty() ? Json{} : std::move(rows.front());
    } else {
      *resultOut = Json::object({{"rows", Json::array(std::move(rows))}});
    }
    return OFSN_OK;
  });
}

ofsn_status_t runSqliteRepositoryCountSql(ofsn_database_session_t& session, const Deadline& deadline,
    const runtime::DatabaseOperationTarget& target, const Json& filterJson,
    std::uint64_t* countOut) noexcept {
  if (!countOut) return OFSN_ERR_NULL_PTR;
  *countOut = 0;
  return boundary([&]() -> ofsn_status_t {
    if (!session.connection || !session.connection->is_connected() || session.invalid
        || session.disposed || session.disposing) return OFSN_ERR_NOT_INITIALIZED;
    if (!target.database.catalog || !target.entity || !target.table) return OFSN_ERR_INVALID_ARG;
    if (deadlineExpired(deadline)) return OFSN_ERR_TIMEOUT;

    std::vector<const runtime::DatabaseField*> keys;
    auto status = collectOrderedPrimaryKeys(target, &keys);
    if (status != OFSN_OK) return status;

    CompiledFilter filter;
    status = compileEntityFilter(SqlDialect::Sqlite, target, filterJson, session.limits, false, 0, &filter);
    if (status != OFSN_OK) return status;
    RepositoryParameterBindings bindings;
    if (!filter.paramDefinitions.empty()) {
      status = bindings.initialize(filter.paramDefinitions, filter.paramValuesObject,
          session.limits, filter.bindingNames);
      if (status != OFSN_OK) return status;
    }

    const std::string sql = "SELECT COUNT(*) FROM "
        + quoteDialectIdentifier(SqlDialect::Sqlite, target.table->physicalName) + filter.whereClause;
    if (sql.size() > static_cast<std::size_t>(session.limits.maxSqlBytes)) return OFSN_ERR_RESOURCE_EXHAUSTED;

    ReadPoolLease readLease(session, deadline);
    if (readLease.status() != OFSN_OK) return readLease.status();
    auto& readConn = readLease.connection();
    status = validateSessionSchemaVersion(session, readConn, deadline);
    if (status != OFSN_OK) return status;

    NativeBusyDeadline busy(session, deadline);
    if (!busy.ready()) return OFSN_ERR_NOT_INITIALIZED;
    ActiveDeadline activeDeadline(session, deadline);
    const bool internalSnapshot = !session.transaction;
    if (internalSnapshot) {
      status = beginInternalReadSnapshot(session, readConn, deadline, busy);
      if (status != OFSN_OK) return status;
    }

    std::int64_t rawCount = 0;
    const auto runSnapshot = [&]() -> ofsn_status_t {
      auto schemaSt = verifyRepositoryPrimaryKeySchema(session, readConn, deadline, busy, target, keys);
      if (schemaSt != OFSN_OK) return schemaSt;
      Authorizer auth(session, SqlRole::repositoryQuery, &target);
      auth.policy().filterFields = &filter.referencedFields;
      try {
        soci::statement stmt(readConn);
        stmt.alloc();
        stmt.prepare(sql);
        if (!filter.paramDefinitions.empty()) bindings.exchange(stmt, readConn);
        stmt.exchange(soci::into(rawCount));
        stmt.define_and_bind();
        if (deadlineExpired(deadline)) return OFSN_ERR_TIMEOUT;
        busy.reset();
        stmt.execute();
        if (!stmt.fetch() || stmt.fetch()) return OFSN_ERR_INTERNAL;
        if (auth.policy().denied || auth.policy().callbackFailure != OFSN_OK) {
          return sqlStatus(auth.policy(), busy, deadline);
        }
        if (!auth.policy().sawSelect) return OFSN_ERR_PERMISSION_DENIED;
        return deadlineExpired(deadline) ? OFSN_ERR_TIMEOUT : OFSN_OK;
      } catch (const soci::sqlite3_soci_error& error) {
        return sqliteQueryError(error, auth.policy(), busy, deadline);
      } catch (const std::bad_alloc&) {
        return OFSN_ERR_RESOURCE_EXHAUSTED;
      } catch (...) {
        return sqlStatus(auth.policy(), busy, deadline);
      }
    };

    status = deadlineExpired(deadline) ? OFSN_ERR_TIMEOUT : runSnapshot();
    if (internalSnapshot) {
      const auto endSt = endInternalReadSnapshot(session, readConn, deadline, busy);
      if (endSt != OFSN_OK) return endSt;
    }
    if (status != OFSN_OK) return status;
    if (rawCount < 0) return OFSN_ERR_INTERNAL;
    *countOut = static_cast<std::uint64_t>(rawCount);
    return OFSN_OK;
  });
}

ofsn_status_t runSqliteSessionQuerySql(ofsn_database_session_t& session, const Deadline& deadline,
    const runtime::DatabaseOperationTarget& target, const Json& parametersJson,
    Json* resultOut) noexcept {
  if (!resultOut) return OFSN_ERR_NULL_PTR;
  return boundary([&]() -> ofsn_status_t {
    if (!session.connection || !session.connection->is_connected() || session.invalid
        || session.disposed || session.disposing) return OFSN_ERR_NOT_INITIALIZED;
    if (!target.statement || target.statement->scope != runtime::DatabaseScope::Query
        || target.statement->results.empty()) {
      return OFSN_ERR_PERMISSION_DENIED;
    }
    if (deadlineExpired(deadline)) return OFSN_ERR_TIMEOUT;

    auto status = validateReadOnlyStatementSql(target.statement->sql, session.limits);
    if (status != OFSN_OK) return status;

    if (target.statement->parameters.size() > static_cast<std::size_t>(session.limits.maxParameters)) {
      return OFSN_ERR_RESOURCE_EXHAUSTED;
    }
    RepositoryParameterBindings bindings;
    if (!target.statement->parameters.empty()) {
      std::vector<std::string> paramNames;
      paramNames.reserve(target.statement->parameters.size());
      for (const auto& def : target.statement->parameters) paramNames.push_back(def.id);
      status = bindings.initialize(target.statement->parameters, parametersJson, session.limits, paramNames);
      if (status != OFSN_OK) return status;
    } else if (parametersJson.kind != Json::Kind::object || !parametersJson.members.empty()) {
      return OFSN_ERR_INVALID_ARG;
    }

    std::vector<std::unique_ptr<SqliteResultColumn>> outputs;
    outputs.reserve(target.statement->results.size());
    for (const auto& def : target.statement->results) {
      if (!supportedSqliteTag(def.tag)) return OFSN_ERR_NOT_SUPPORTED;
      auto col = std::make_unique<SqliteResultColumn>();
      col->id = def.id;
      col->tag = def.tag;
      col->nullable = def.nullable;
      col->maxValueBytes = def.maximumBytes;
      outputs.push_back(std::move(col));
    }

    ReadPoolLease readLease(session, deadline);
    if (readLease.status() != OFSN_OK) return readLease.status();
    auto& readConn = readLease.connection();
    status = validateSessionSchemaVersion(session, readConn, deadline);
    if (status != OFSN_OK) return status;

    NativeBusyDeadline busy(session, deadline);
    if (!busy.ready()) return OFSN_ERR_NOT_INITIALIZED;
    ActiveDeadline activeDeadline(session, deadline);
    const bool internalSnapshot = !session.transaction;
    if (internalSnapshot) {
      status = beginInternalReadSnapshot(session, readConn, deadline, busy);
      if (status != OFSN_OK) return status;
    }

    std::vector<Json> rows;
    const auto runSnapshot = [&]() -> ofsn_status_t {
      Authorizer auth(session, SqlRole::statementQuery, &target);
      try {
        soci::statement stmt(readConn);
        stmt.alloc();
        stmt.prepare(target.statement->sql);
        if (!stmt.get_backend()
            || stmt.get_backend()->prepare_for_describe() != static_cast<int>(outputs.size())) {
          return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
        }
        if (!target.statement->parameters.empty()) bindings.exchange(stmt, readConn);
        bindResultColumns(stmt, readConn, outputs);
        stmt.define_and_bind();
        if (deadlineExpired(deadline)) return OFSN_ERR_TIMEOUT;
        busy.reset();
        stmt.execute();
        std::uint64_t approxBytes = 16;
        while (stmt.fetch()) {
          if (deadlineExpired(deadline)) return OFSN_ERR_TIMEOUT;
          if (rows.size() >= static_cast<std::size_t>(session.limits.maxRows)) {
            return OFSN_ERR_RESOURCE_EXHAUSTED;
          }
          Json row;
          const auto rowSt = readRowFromColumns(outputs,
              static_cast<std::uint64_t>(session.limits.maxValueBytes),
              static_cast<std::uint64_t>(session.limits.maxResultBytes), &approxBytes, &row);
          if (rowSt != OFSN_OK) return rowSt;
          rows.push_back(std::move(row));
        }
        if (auth.policy().denied || auth.policy().callbackFailure != OFSN_OK) {
          return sqlStatus(auth.policy(), busy, deadline);
        }
        if (!auth.policy().sawSelect) return OFSN_ERR_PERMISSION_DENIED;
        return deadlineExpired(deadline) ? OFSN_ERR_TIMEOUT : OFSN_OK;
      } catch (const soci::sqlite3_soci_error& error) {
        return sqliteQueryError(error, auth.policy(), busy, deadline);
      } catch (const std::bad_alloc&) {
        return OFSN_ERR_RESOURCE_EXHAUSTED;
      } catch (...) {
        return sqlStatus(auth.policy(), busy, deadline);
      }
    };

    status = deadlineExpired(deadline) ? OFSN_ERR_TIMEOUT : runSnapshot();
    if (internalSnapshot) {
      const auto endSt = endInternalReadSnapshot(session, readConn, deadline, busy);
      if (endSt != OFSN_OK) return endSt;
    }
    if (status != OFSN_OK) return status;
    *resultOut = Json::object({{"rows", Json::array(std::move(rows))}});
    return OFSN_OK;
  });
}

}  // namespace ofsl::database
