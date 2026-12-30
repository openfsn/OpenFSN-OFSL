// @aiep ofsl-plan-0007-database-sqlite-mysql-unified-api#feature/db-session
// 以可信实体目录构造查询，并通过同一个 SOCI 会话读回。
#include "database_repository_sql.hpp"
#include "database_mariadb_repository.hpp"
#include "database_repository_mutation_internal.hpp"

#include "ofsn_database.h"
#include "../../runtime/ofsn_security_limits.h"
#include "../../runtime/ofsn_utf8.h"

#include <soci/blob.h>
#include <soci/blob-exchange.h>
#include <soci/row-exchange.h>

#include <algorithm>
#include <charconv>
#include <cmath>
#include <cctype>
#include <limits>
#include <map>
#include <new>
#include <set>
#include <stdexcept>
#include <string_view>
#include <utility>

namespace ofsl::database {
namespace {
using repository_mutation_internal::parsePragmaInteger;

bool validPhysicalName(std::string_view value) noexcept {
  if (value.empty() || value.size() > OFSN_LIMIT_SQL_IDENT_MAX_LEN_HARD_MAX) return false;
  for (std::size_t i = 0; i < value.size(); ++i) {
    const auto c = static_cast<unsigned char>(value[i]);
    const bool alpha = (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || c == '_';
    const bool digit = c >= '0' && c <= '9';
    if (!(alpha || (i && digit))) return false;
  }
  return true;
}

std::string quotePhysicalName(std::string_view value) {
  if (!validPhysicalName(value)) throw std::invalid_argument("invalid trusted SQLite identifier");
  return std::string("\"") + std::string(value) + "\"";
}

ofsn_status_t queryStatus(const soci::sqlite3_soci_error& error, const SqlPolicy& policy,
    const NativeBusyDeadline& busy, const Deadline& deadline) noexcept {
  if (policy.callbackFailure != OFSN_OK) return policy.callbackFailure;
  if (policy.denied) return OFSN_ERR_PERMISSION_DENIED;
  if (busy.timedOut() || deadlineExpired(deadline) || (error.result() & 0xff) == SQLITE_INTERRUPT)
    return OFSN_ERR_TIMEOUT;
  switch (error.result() & 0xff) {
    case SQLITE_BUSY: case SQLITE_LOCKED: return OFSN_ERR_BUSY;
    case SQLITE_AUTH: case SQLITE_PERM: case SQLITE_READONLY: return OFSN_ERR_PERMISSION_DENIED;
    case SQLITE_TOOBIG: case SQLITE_NOMEM: case SQLITE_FULL: return OFSN_ERR_RESOURCE_EXHAUSTED;
    case SQLITE_CONSTRAINT: case SQLITE_MISMATCH: return OFSN_ERR_INVALID_ARG;
    case SQLITE_SCHEMA: return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
    default: return OFSN_ERR_INTERNAL;
  }
}

ofsn_status_t queryStatus(const SqlPolicy& policy, const NativeBusyDeadline& busy,
    const Deadline& deadline) noexcept {
  if (policy.callbackFailure != OFSN_OK) return policy.callbackFailure;
  if (policy.denied) return OFSN_ERR_PERMISSION_DENIED;
  if (busy.timedOut() || deadlineExpired(deadline)) return OFSN_ERR_TIMEOUT;
  return OFSN_ERR_INTERNAL;
}

const runtime::DatabaseField* entityField(const runtime::DatabaseEntity& entity, std::string_view id) noexcept {
  const auto found = std::find_if(entity.fields.begin(), entity.fields.end(), [&](const auto& field) { return field.id == id; });
  return found == entity.fields.end() ? nullptr : &*found;
}

const runtime::DatabaseColumn* tableColumn(const runtime::DatabaseTable& table, std::string_view id) noexcept {
  const auto found = std::find_if(table.columns.begin(), table.columns.end(), [&](const auto& column) { return column.id == id; });
  return found == table.columns.end() ? nullptr : &*found;
}

struct KeyField final {
  const runtime::DatabaseField* field = nullptr;
  const runtime::DatabaseColumn* column = nullptr;
  std::string bindingName;
};

struct OutputField final {
  const runtime::DatabaseField* field = nullptr;
  const runtime::DatabaseColumn* column = nullptr;
  soci::indicator valueIndicator = soci::i_null;
  std::int64_t integer = 0;
  double real = 0;
  std::string text;
  ofstd::ByteStorage bytes;
  std::unique_ptr<soci::blob> blob;
};

bool fixedWidthKeyTag(runtime::DatabaseValueTag tag) noexcept {
  return tag == runtime::DatabaseValueTag::Bool || tag == runtime::DatabaseValueTag::Int64
      || tag == runtime::DatabaseValueTag::UInt64;
}

bool supportedFindValueTag(runtime::DatabaseValueTag tag) noexcept {
  return fixedWidthKeyTag(tag) || repositoryIsTextTag(tag) || tag == runtime::DatabaseValueTag::Bytes
      || tag == runtime::DatabaseValueTag::Float64;
}

bool strictTypeMatches(runtime::DatabaseValueTag tag, std::string type) {
  std::transform(type.begin(), type.end(), type.begin(), [](unsigned char c) { return static_cast<char>(std::toupper(c)); });
  switch (tag) {
    case runtime::DatabaseValueTag::Bool: case runtime::DatabaseValueTag::Int64:
    case runtime::DatabaseValueTag::UInt64: return type == "INT" || type == "INTEGER";
    case runtime::DatabaseValueTag::Float64: return type == "REAL";
    case runtime::DatabaseValueTag::Text: case runtime::DatabaseValueTag::DecimalText:
    case runtime::DatabaseValueTag::Date: case runtime::DatabaseValueTag::UtcDateTime: return type == "TEXT";
    case runtime::DatabaseValueTag::Bytes: return type == "BLOB";
    case runtime::DatabaseValueTag::Null: return false;
  }
  return false;
}

Json makeDatabaseValue(runtime::DatabaseValueTag tag, const OutputField& output) {
  Json boolValue;
  Json int64Value;
  Json uint64Value;
  Json float64Value;
  Json textValue;
  Json bytesValue;
  Json decimalValue;
  Json dateValue;
  Json utcDateTimeValue;
  if (output.valueIndicator == soci::i_null) {
    if (!output.field->nullable) throw std::invalid_argument("non-nullable SQLite field is NULL");
    tag = runtime::DatabaseValueTag::Null;
  } else if (tag == runtime::DatabaseValueTag::Bool) {
    if (output.integer != 0 && output.integer != 1) throw std::invalid_argument("SQLite BOOL value must be 0 or 1");
    boolValue = Json::boolean(output.integer != 0);
  } else if (tag == runtime::DatabaseValueTag::Int64) {
    int64Value = Json::signedInteger(output.integer);
  } else if (tag == runtime::DatabaseValueTag::UInt64) {
    if (output.integer < 0) throw std::invalid_argument("SQLite integer is outside UINT64 range");
    uint64Value = Json::unsignedInteger(static_cast<std::uint64_t>(output.integer));
  } else if (tag == runtime::DatabaseValueTag::Float64) {
    if (!std::isfinite(output.real)) throw std::invalid_argument("SQLite REAL is not finite");
    float64Value = Json::number(output.real);
  } else if (repositoryIsTextTag(tag)) {
    if (tag == runtime::DatabaseValueTag::Text) textValue = Json::string(output.text);
    else if (tag == runtime::DatabaseValueTag::DecimalText) decimalValue = Json::string(output.text);
    else if (tag == runtime::DatabaseValueTag::Date) dateValue = Json::string(output.text);
    else utcDateTimeValue = Json::string(output.text);
  } else if (tag == runtime::DatabaseValueTag::Bytes) {
    bytesValue = Json::bytes(output.bytes);
  }
  return Json::object({
      {"boolValue", std::move(boolValue)}, {"bytesValue", std::move(bytesValue)},
      {"dateValue", std::move(dateValue)}, {"decimalValue", std::move(decimalValue)},
      {"float64Value", std::move(float64Value)}, {"int64Value", std::move(int64Value)},
      {"tag", Json::signedInteger(static_cast<std::int64_t>(tag))}, {"textValue", std::move(textValue)},
      {"uint64Value", std::move(uint64Value)}, {"utcDateTimeValue", std::move(utcDateTimeValue)}});
}

ofsn_status_t verifyPhysicalPrimaryKey(soci::session& connection, const Deadline& deadline,
    ofsn_database_session_t& session, NativeBusyDeadline& busy, const runtime::DatabaseOperationTarget& target,
    const std::vector<KeyField>& keys) {
  if (!target.table || !target.entity || keys.empty()) return OFSN_ERR_INVALID_ARG;
  std::vector<std::string> expected;
  expected.reserve(keys.size());
  for (const auto& key : keys) expected.push_back(key.column->physicalName);

  const auto sql = std::string("PRAGMA table_info(") + quotePhysicalName(target.table->physicalName) + ")";
  if (sql.size() > 4096 || deadlineExpired(deadline)) return deadlineExpired(deadline) ? OFSN_ERR_TIMEOUT : OFSN_ERR_RESOURCE_EXHAUSTED;
  {
    Authorizer authorizer(session, SqlRole::repositoryMetadata, &target);
    std::size_t tableRows = 0;
    try {
      soci::statement statement(connection);
      statement.alloc();
      statement.prepare(std::string("PRAGMA table_list(") + quotePhysicalName(target.table->physicalName) + ")");
      soci::row row;
      statement.exchange(soci::into(row));
      statement.define_and_bind();
      if (deadlineExpired(deadline)) return OFSN_ERR_TIMEOUT;
      busy.reset();
      statement.execute();
      while (statement.fetch()) {
        ++tableRows;
        if (row.size() != 6 || row.get<std::string>(0) != "main"
            || row.get<std::string>(1) != target.table->physicalName || row.get<std::string>(2) != "table")
          return OFSN_ERR_NOT_SUPPORTED;
        std::int64_t physicalColumnCount = 0;
        std::int64_t strict = 0;
        if (!parsePragmaInteger(row.get<std::string>(3), physicalColumnCount)
            || !parsePragmaInteger(row.get<std::string>(5), strict)
            || physicalColumnCount != static_cast<std::int64_t>(target.table->columns.size())
            || strict != 1) return OFSN_ERR_NOT_SUPPORTED;
        if (deadlineExpired(deadline)) return OFSN_ERR_TIMEOUT;
      }
    } catch (const soci::sqlite3_soci_error& error) {
      return queryStatus(error, authorizer.policy(), busy, deadline);
    } catch (...) {
      return queryStatus(authorizer.policy(), busy, deadline);
    }
    if (authorizer.policy().denied || authorizer.policy().callbackFailure != OFSN_OK)
      return queryStatus(authorizer.policy(), busy, deadline);
    if (tableRows != 1) return OFSN_ERR_NOT_SUPPORTED;
  }

  Authorizer authorizer(session, SqlRole::repositoryMetadata, &target);
  std::vector<std::string> actual(keys.size());
  std::vector<bool> seen(keys.size(), false);
  std::map<std::string, std::string> declaredTypes;
  std::size_t physicalColumnCount = 0;
  try {
    soci::statement statement(connection);
    statement.alloc();
    statement.prepare(sql);
    soci::row row;
    statement.exchange(soci::into(row));
    statement.define_and_bind();
    if (deadlineExpired(deadline)) return OFSN_ERR_TIMEOUT;
    busy.reset();
    statement.execute();
    while (statement.fetch()) {
      if (row.size() != 6 || ++physicalColumnCount > target.table->columns.size()) return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
      const auto name = row.get<std::string>(1);
      const auto type = row.get<std::string>(2);
      if (!declaredTypes.emplace(name, type).second) return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
      int pkOrder = 0;
      if (!parsePragmaInteger(row.get<std::string>(5), pkOrder)) return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
      if (pkOrder > 0) {
        if (pkOrder > static_cast<int>(keys.size()) || seen[static_cast<std::size_t>(pkOrder - 1)])
          return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
        seen[static_cast<std::size_t>(pkOrder - 1)] = true;
        actual[static_cast<std::size_t>(pkOrder - 1)] = name;
      }
      if (deadlineExpired(deadline)) return OFSN_ERR_TIMEOUT;
    }
  } catch (const soci::sqlite3_soci_error& error) {
    return queryStatus(error, authorizer.policy(), busy, deadline);
  } catch (...) {
    return queryStatus(authorizer.policy(), busy, deadline);
  }
  if (authorizer.policy().denied || authorizer.policy().callbackFailure != OFSN_OK)
    return queryStatus(authorizer.policy(), busy, deadline);
  for (std::size_t i = 0; i < keys.size(); ++i)
    if (!seen[i] || actual[i] != expected[i]) return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
  if (physicalColumnCount != target.table->columns.size()) return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
  for (const auto& column : target.table->columns) {
    const auto found = declaredTypes.find(column.physicalName);
    if (found == declaredTypes.end() || !strictTypeMatches(column.tag, found->second))
      return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
  }
  return OFSN_OK;
}

}  // namespace

bool repositoryReadSignedInteger(const Json& value, std::int64_t* output) noexcept {
  if (!output) return false;
  if (value.kind == Json::Kind::signed_integer) {
    *output = value.signedValue;
    return true;
  }
  if (value.kind == Json::Kind::unsigned_integer) {
    if (value.unsignedValue > static_cast<std::uint64_t>((std::numeric_limits<std::int64_t>::max)()))
      return false;
    *output = static_cast<std::int64_t>(value.unsignedValue);
    return true;
  }
  if (value.kind != Json::Kind::string || value.stringValue.empty()) return false;
  std::int64_t parsedValue = 0;
  const auto* first = value.stringValue.data();
  const auto* last = first + value.stringValue.size();
  const auto parsed = std::from_chars(first, last, parsedValue, 10);
  if (parsed.ec != std::errc{} || parsed.ptr != last) return false;
  char normalized[32];
  const auto formatted = std::to_chars(normalized, normalized + sizeof(normalized), parsedValue, 10);
  if (formatted.ec != std::errc{} || static_cast<std::size_t>(formatted.ptr - normalized) != value.stringValue.size()
      || !std::equal(normalized, formatted.ptr, value.stringValue.begin())) return false;
  *output = parsedValue;
  return true;
}

bool repositoryReadUnsignedInteger(const Json& value, std::uint64_t* output) noexcept {
  if (!output) return false;
  if (value.kind == Json::Kind::unsigned_integer) {
    *output = value.unsignedValue;
    return true;
  }
  if (value.kind == Json::Kind::signed_integer) {
    if (value.signedValue < 0) return false;
    *output = static_cast<std::uint64_t>(value.signedValue);
    return true;
  }
  if (value.kind != Json::Kind::string || value.stringValue.empty()) return false;
  std::uint64_t parsedValue = 0;
  const auto* first = value.stringValue.data();
  const auto* last = first + value.stringValue.size();
  const auto parsed = std::from_chars(first, last, parsedValue, 10);
  if (parsed.ec != std::errc{} || parsed.ptr != last) return false;
  char normalized[32];
  const auto formatted = std::to_chars(normalized, normalized + sizeof(normalized), parsedValue, 10);
  if (formatted.ec != std::errc{} || static_cast<std::size_t>(formatted.ptr - normalized) != value.stringValue.size()
      || !std::equal(normalized, formatted.ptr, value.stringValue.begin())) return false;
  *output = parsedValue;
  return true;
}

std::string quoteRepositorySqliteIdentifier(std::string_view physicalName) {
  return quotePhysicalName(physicalName);
}

ofsn_status_t appendRepositoryPrimaryKeyPredicate(const runtime::DatabaseOperationTarget& target,
    const std::vector<const runtime::DatabaseField*>& orderedKeyFields,
    const std::vector<std::string>& bindingNames, std::string* sql) noexcept {
  return boundary([&]() -> ofsn_status_t {
    if (!sql) return OFSN_ERR_NULL_PTR;
    if (!target.entity || !target.table || orderedKeyFields.empty()
        || orderedKeyFields.size() != target.entity->primaryKey.size()
        || orderedKeyFields.size() != target.table->primaryKey.size()
        || bindingNames.size() != orderedKeyFields.size()) return OFSN_ERR_INVALID_ARG;
    std::string predicate = " WHERE ";
    for (std::size_t i = 0; i < orderedKeyFields.size(); ++i) {
      const auto* field = orderedKeyFields[i];
      if (!field || field->id != target.entity->primaryKey[i] || field->columnId != target.table->primaryKey[i]
          || !repositoryValidBindingName(bindingNames[i])) return OFSN_ERR_INVALID_ARG;
      const auto* column = tableColumn(*target.table, field->columnId);
      if (!column || !validPhysicalName(column->physicalName)) return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
      if (i) predicate += " AND ";
      predicate += quotePhysicalName(column->physicalName) + " = :" + bindingNames[i];
    }
    sql->append(predicate);
    return OFSN_OK;
  });
}

ofsn_status_t verifyRepositoryPrimaryKeySchema(ofsn_database_session_t& session, soci::session& connection,
    const Deadline& deadline, NativeBusyDeadline& busy, const runtime::DatabaseOperationTarget& target,
    const std::vector<const runtime::DatabaseField*>& orderedKeyFields) noexcept {
  return boundary([&]() -> ofsn_status_t {
    if (!connection.is_connected() || !target.entity || !target.table
        || orderedKeyFields.size() != target.entity->primaryKey.size()
        || orderedKeyFields.empty()) return OFSN_ERR_INVALID_ARG;
    std::vector<KeyField> keys;
    keys.reserve(orderedKeyFields.size());
    for (std::size_t i = 0; i < orderedKeyFields.size(); ++i) {
      const auto* field = orderedKeyFields[i];
      if (!field || field->id != target.entity->primaryKey[i]) return OFSN_ERR_INVALID_ARG;
      const auto* column = tableColumn(*target.table, field->columnId);
      if (!column || target.table->primaryKey[i] != column->id) return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
      keys.push_back(KeyField{field, column, {}});
    }
    return verifyPhysicalPrimaryKey(connection, deadline, session, busy, target, keys);
  });
}

ofsn_status_t verifyRepositoryPrimaryKeySchema(ofsn_database_session_t& session, const Deadline& deadline,
    NativeBusyDeadline& busy, const runtime::DatabaseOperationTarget& target,
    const std::vector<const runtime::DatabaseField*>& orderedKeyFields) noexcept {
  if (!session.connection) return OFSN_ERR_NOT_INITIALIZED;
  return verifyRepositoryPrimaryKeySchema(session, *session.connection, deadline, busy, target, orderedKeyFields);
}

ofsn_status_t runRepositoryPrimaryKeySelectSql(ofsn_database_session_t& session, soci::session& connection,
    const Deadline& deadline, const runtime::DatabaseOperationTarget& target,
    const std::vector<const runtime::DatabaseField*>& orderedKeyFields, const std::string& sql,
    const RepositoryParameterBindings& bindings, RepositoryStatementExchange exchange,
    RepositoryStatementConsumer consume, void* state) noexcept {
  return boundary([&]() -> ofsn_status_t {
    if (!exchange || !consume || !state) return OFSN_ERR_NULL_PTR;
    if (!connection.is_connected()) return OFSN_ERR_NOT_INITIALIZED;
    if (!target.database.catalog || !target.entity || !target.table || orderedKeyFields.empty()
        || orderedKeyFields.size() != target.entity->primaryKey.size()
        || orderedKeyFields.size() != target.table->primaryKey.size()) return OFSN_ERR_INVALID_ARG;
    if (deadlineExpired(deadline)) return OFSN_ERR_TIMEOUT;

    NativeBusyDeadline busy(session, deadline);
    if (!busy.ready()) return OFSN_ERR_NOT_INITIALIZED;
    ActiveDeadline activeDeadline(session, deadline);
    const bool internalSnapshot = !session.transaction;
    if (internalSnapshot) {
      ofsn_status_t beginStatus = OFSN_ERR_INTERNAL;
      {
        Authorizer authorizer(session, SqlRole::internal);
        busy.reset();
        try {
          connection.begin();
          beginStatus = OFSN_OK;
        } catch (const soci::sqlite3_soci_error& error) {
          beginStatus = queryStatus(error, authorizer.policy(), busy, deadline);
        } catch (...) {
          beginStatus = queryStatus(authorizer.policy(), busy, deadline);
        }
      }
      if (beginStatus != OFSN_OK) return beginStatus;
    }

    const auto runSnapshot = [&]() noexcept -> ofsn_status_t {
      try {
        const auto physicalStatus = verifyRepositoryPrimaryKeySchema(
            session, connection, deadline, busy, target, orderedKeyFields);
        if (physicalStatus != OFSN_OK) return physicalStatus;
        if (sql.size() > static_cast<std::size_t>(session.limits.maxSqlBytes)) return OFSN_ERR_RESOURCE_EXHAUSTED;

        Authorizer authorizer(session, SqlRole::repositoryFind, &target);
        try {
          soci::statement statement(connection);
          statement.alloc();
          statement.prepare(sql);
          bindings.exchange(statement, connection);
          exchange(statement, state);
          statement.define_and_bind();
          if (deadlineExpired(deadline)) return OFSN_ERR_TIMEOUT;
          busy.reset();
          statement.execute();
          const bool found = statement.fetch();
          if (authorizer.policy().denied || authorizer.policy().callbackFailure != OFSN_OK)
            return queryStatus(authorizer.policy(), busy, deadline);
          if (!authorizer.policy().sawSelect || !authorizer.policy().sawRead) return OFSN_ERR_PERMISSION_DENIED;
          const auto consumeStatus = consume(statement, found, state);
          if (consumeStatus != OFSN_OK) return consumeStatus;
          return deadlineExpired(deadline) ? OFSN_ERR_TIMEOUT : OFSN_OK;
        } catch (const soci::sqlite3_soci_error& error) {
          return queryStatus(error, authorizer.policy(), busy, deadline);
        } catch (const std::bad_alloc&) {
          return OFSN_ERR_RESOURCE_EXHAUSTED;
        } catch (...) {
          return queryStatus(authorizer.policy(), busy, deadline);
        }
      } catch (const std::bad_alloc&) {
        return OFSN_ERR_RESOURCE_EXHAUSTED;
      } catch (...) {
        return queryStatus(session.policy, busy, deadline);
      }
    };
    auto status = deadlineExpired(deadline) ? OFSN_ERR_TIMEOUT : runSnapshot();

    if (internalSnapshot) {
      ofsn_status_t rollbackStatus = OFSN_ERR_INTERNAL;
      {
        Authorizer authorizer(session, SqlRole::internal);
        busy.reset();
        try {
          connection.rollback();
          rollbackStatus = authorizer.policy().denied || authorizer.policy().callbackFailure != OFSN_OK
              ? queryStatus(authorizer.policy(), busy, deadline) : OFSN_OK;
        } catch (const soci::sqlite3_soci_error& error) {
          rollbackStatus = queryStatus(error, authorizer.policy(), busy, deadline);
        } catch (...) {
          rollbackStatus = queryStatus(authorizer.policy(), busy, deadline);
        }
      }
      if (rollbackStatus != OFSN_OK) {
        if (&connection == session.connection.get()) session.invalid = true;
        else { try { connection.close(); } catch (...) {} }
        return rollbackStatus;
      }
      if (deadlineExpired(deadline)) return OFSN_ERR_TIMEOUT;
    }
    if (status != OFSN_OK) return status;
    return deadlineExpired(deadline) ? OFSN_ERR_TIMEOUT : OFSN_OK;
  });
}

ofsn_status_t runRepositoryPrimaryKeySelectSql(ofsn_database_session_t& session, const Deadline& deadline,
    const runtime::DatabaseOperationTarget& target,
    const std::vector<const runtime::DatabaseField*>& orderedKeyFields, const std::string& sql,
    const RepositoryParameterBindings& bindings, RepositoryStatementExchange exchange,
    RepositoryStatementConsumer consume, void* state) noexcept {
  if (!session.connection) return OFSN_ERR_NOT_INITIALIZED;
  return runRepositoryPrimaryKeySelectSql(session, *session.connection, deadline, target,
      orderedKeyFields, sql, bindings, exchange, consume, state);
}

ofsn_status_t runRepositoryFindSql(ofsn_database_session_t& session, const Deadline& deadline,
    const runtime::DatabaseOperationTarget& target, const Json& entityId,
    std::uint64_t maximumResultBytes, Json* entityRow) noexcept {
  if (session.backend == runtime::DatabaseBackendKind::MariaDb) {
    return runMariaDbRepositoryFindSql(session, deadline, target, entityId, maximumResultBytes, entityRow);
  }
  return boundary([&]() -> ofsn_status_t {
    if (!entityRow) return OFSN_ERR_NULL_PTR;
    if (maximumResultBytes != static_cast<std::uint64_t>(session.limits.maxResultBytes)) return OFSN_ERR_INTERNAL;
    if (!session.connection || !session.connection->is_connected()) return OFSN_ERR_NOT_INITIALIZED;
    if (!target.database.catalog || !target.entity || !target.table || target.entity->tableId != target.table->id)
      return OFSN_ERR_INVALID_ARG;
    if (deadlineExpired(deadline)) return OFSN_ERR_TIMEOUT;
    if (target.entity->primaryKey.empty() || target.entity->primaryKey.size() > static_cast<std::size_t>(session.limits.maxParameters)
        || target.table->primaryKey.size() != target.entity->primaryKey.size()) return OFSN_ERR_NOT_SUPPORTED;
    if (runtime::databaseEntity(*target.database.catalog, target.entity->id) != target.entity
        || runtime::databaseTable(*target.database.catalog, target.table->id) != target.table) return OFSN_ERR_INVALID_ARG;

    const auto* keyObject = repositoryFindMember(entityId, "key");
    if (entityId.kind != Json::Kind::object || entityId.members.size() != 1 || !keyObject
        || keyObject->kind != Json::Kind::object || keyObject->members.size() != target.entity->primaryKey.size())
      return OFSN_ERR_INVALID_ARG;

    std::vector<KeyField> keys;
    std::vector<runtime::DatabaseValueDefinition> keyDefinitions;
    std::vector<std::string> bindingNames;
    std::set<std::string> keyIds;
    keys.reserve(target.entity->primaryKey.size());
    keyDefinitions.reserve(target.entity->primaryKey.size());
    bindingNames.reserve(target.entity->primaryKey.size());
    for (std::size_t i = 0; i < target.entity->primaryKey.size(); ++i) {
      const auto& fieldId = target.entity->primaryKey[i];
      const auto* field = entityField(*target.entity, fieldId);
      if (!field || runtime::databaseField(*target.entity, fieldId) != field || field->nullable
          || !supportedFindValueTag(field->tag) || !keyIds.insert(fieldId).second)
        return OFSN_ERR_NOT_SUPPORTED;
      const auto* column = tableColumn(*target.table, field->columnId);
      if (!column || target.table->primaryKey[i] != column->id || !validPhysicalName(column->physicalName))
        return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
      const auto* value = repositoryFindMember(*keyObject, fieldId);
      if (!value) return OFSN_ERR_INVALID_ARG;
      keys.push_back(KeyField{field, column, "p" + std::to_string(i)});
      const auto maximumBytes = (repositoryIsTextTag(field->tag) || field->tag == runtime::DatabaseValueTag::Bytes)
          ? static_cast<std::uint64_t>(session.limits.maxValueBytes) : 0;
      keyDefinitions.push_back(runtime::DatabaseValueDefinition{fieldId, field->tag, false, maximumBytes});
      bindingNames.push_back(keys.back().bindingName);
    }
    for (const auto& member : keyObject->members) if (!keyIds.count(member.first)) return OFSN_ERR_INVALID_ARG;
    if (target.keyFields.size() != keyIds.size()) return OFSN_ERR_PERMISSION_DENIED;
    std::set<std::string> authorizedKeys;
    for (const auto* field : target.keyFields)
      if (!field || runtime::databaseField(*target.entity, field->id) != field || !keyIds.count(field->id)
          || !authorizedKeys.insert(field->id).second) return OFSN_ERR_PERMISSION_DENIED;

    if (target.fields.size() != target.entity->fields.size() || target.fields.empty()) return OFSN_ERR_NOT_SUPPORTED;
    std::set<std::string> resultIds;
    std::vector<std::unique_ptr<OutputField>> outputs;
    outputs.reserve(target.fields.size());
    for (const auto* field : target.fields) {
      if (!field || !resultIds.insert(field->id).second || !supportedFindValueTag(field->tag)) return OFSN_ERR_NOT_SUPPORTED;
      const auto* catalogField = entityField(*target.entity, field->id);
      const auto* column = tableColumn(*target.table, field->columnId);
      if (catalogField != field || !column || !validPhysicalName(column->physicalName) || column->tag != field->tag)
        return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
      outputs.push_back(std::make_unique<OutputField>(OutputField{field, column}));
    }
    for (const auto& field : target.entity->fields) if (!resultIds.count(field.id)) return OFSN_ERR_NOT_SUPPORTED;

    RepositoryParameterBindings bindings;
    auto status = bindings.initialize(keyDefinitions, *keyObject, session.limits, bindingNames);
    if (status != OFSN_OK) return status;
    ReadPoolLease readLease(session, deadline);
    if (readLease.status() != OFSN_OK) return readLease.status();
    auto& readConn = readLease.connection();
    status = validateSessionSchemaVersion(session, readConn, deadline);
    if (status != OFSN_OK) return status;
    std::vector<const runtime::DatabaseField*> orderedKeyFields;
    orderedKeyFields.reserve(keys.size());
    for (const auto& key : keys) orderedKeyFields.push_back(key.field);
    std::string sql = "SELECT ";
    for (std::size_t i = 0; i < outputs.size(); ++i) {
      if (i) sql += ",";
      sql += quoteRepositorySqliteIdentifier(outputs[i]->column->physicalName);
    }
    sql += " FROM " + quoteRepositorySqliteIdentifier(target.table->physicalName);
    status = appendRepositoryPrimaryKeyPredicate(target, orderedKeyFields, bindingNames, &sql);
    if (status != OFSN_OK) return status;

    Json stagedRow;
    struct FindState final {
      std::vector<std::unique_ptr<OutputField>>& outputs;
      Json& row;
      std::uint64_t maximumValueBytes;
      soci::session& connection;
    } state{outputs, stagedRow, static_cast<std::uint64_t>(session.limits.maxValueBytes), readConn};
    const auto exchange = [](soci::statement& statement, void* opaque) {
      auto& queryState = *static_cast<FindState*>(opaque);
      for (const auto& output : queryState.outputs) {
        if (output->field->tag == runtime::DatabaseValueTag::Float64)
          statement.exchange(soci::into(output->real, output->valueIndicator));
        else if (repositoryIsTextTag(output->field->tag))
          statement.exchange(soci::into(output->text, output->valueIndicator));
        else if (output->field->tag == runtime::DatabaseValueTag::Bytes) {
          output->blob = std::make_unique<soci::blob>(queryState.connection);
          statement.exchange(soci::into(*output->blob, output->valueIndicator));
        }
        else
          statement.exchange(soci::into(output->integer, output->valueIndicator));
      }
    };
    const auto consume = [](soci::statement& statement, bool found, void* opaque) -> ofsn_status_t {
      auto& queryState = *static_cast<FindState*>(opaque);
      if (!found) {
        queryState.row = Json{};
        return OFSN_OK;
      }
      std::vector<std::pair<std::string, Json>> fieldValues;
      fieldValues.reserve(queryState.outputs.size());
      for (const auto& output : queryState.outputs) {
        if (output->valueIndicator == soci::i_null) {
          if (!output->field->nullable) return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
        } else {
          if (output->field->tag == runtime::DatabaseValueTag::Bool
              && output->integer != 0 && output->integer != 1) return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
          if (output->field->tag == runtime::DatabaseValueTag::UInt64 && output->integer < 0)
            return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
          if (repositoryIsTextTag(output->field->tag)) {
            if (output->text.size() > queryState.maximumValueBytes) return OFSN_ERR_RESOURCE_EXHAUSTED;
            if (!runtime::is_valid_utf8(reinterpret_cast<const std::uint8_t*>(output->text.data()), output->text.size()))
              return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
          } else if (output->field->tag == runtime::DatabaseValueTag::Bytes) {
            const auto length = output->blob->get_len();
            if (length > queryState.maximumValueBytes) return OFSN_ERR_RESOURCE_EXHAUSTED;
            ofstd::ByteStorage bytes(length);
            if (length != 0 && output->blob->read_from_start(bytes.data(), length) != length)
              return OFSN_ERR_INTERNAL;
            output->bytes = std::move(bytes);
          }
        }
        fieldValues.emplace_back(output->field->id, makeDatabaseValue(output->field->tag, *output));
      }
      if (statement.fetch()) return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
      queryState.row = Json::object({{"fields", Json::object(std::move(fieldValues))}});
      return OFSN_OK;
    };
    status = runRepositoryPrimaryKeySelectSql(session, readConn, deadline, target, orderedKeyFields, sql,
        bindings, exchange, consume, &state);
    if (status != OFSN_OK) return status;
    *entityRow = std::move(stagedRow);
    return OFSN_OK;
  });
}

}  // namespace ofsl::database
