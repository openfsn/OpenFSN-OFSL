// @aiep ofsl-plan-0007-database-sqlite-mysql-unified-api#feature/db-session
// 将仓储写入映射为主键限定的参数化 SQL。
#include "database_repository_mutation.hpp"
#include "database_mariadb_repository.hpp"
#include "database_repository_mutation_internal.hpp"
#include "database_repository_update_sql.hpp"

#include <soci/row-exchange.h>

#include <algorithm>
#include <cctype>
#include <new>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

namespace ofsl::database {
namespace {
using repository_mutation_internal::findMember;
using repository_mutation_internal::SqliteLengthLimitGuard;
using repository_mutation_internal::textDatabaseValue;
using repository_mutation_internal::entityMutationReceipt;
using repository_mutation_internal::parsePragmaInteger;

constexpr std::int32_t kOutcomeCompleted = 1;
constexpr std::int32_t kOutcomeUnknown = 2;
constexpr std::int32_t kCommitUncommitted = 1;
constexpr std::int32_t kCommitCommitted = 2;
constexpr std::int32_t kCommitUnknown = 3;

ofsn_status_t verifyRepositoryInsertPhysicalSchema(ofsn_database_session_t& session, const Deadline& deadline,
    NativeBusyDeadline& busy, const runtime::DatabaseOperationTarget& target) noexcept {
  if (!target.table || !target.entity || !session.connection || !session.connection->is_connected())
    return OFSN_ERR_PERMISSION_DENIED;
  if (target.table->kind != "TABLE" && target.table->kind != "table") return OFSN_ERR_NOT_SUPPORTED;
  if (target.table->columns.empty() || target.table->columns.size() > static_cast<std::size_t>(session.limits.maxRows))
    return OFSN_ERR_NOT_SUPPORTED;

  const auto sql = std::string("PRAGMA main.table_xinfo(")
      + quoteRepositorySqliteIdentifier(target.table->physicalName) + ")";
  if (sql.size() > static_cast<std::size_t>(session.limits.maxSqlBytes)) return OFSN_ERR_RESOURCE_EXHAUSTED;
  SqliteLengthLimitGuard valueLimit(session.db, session.limits.maxValueBytes);
  if (!valueLimit.ready()) return OFSN_ERR_NOT_SUPPORTED;
  ofsn_status_t result = OFSN_ERR_INTERNAL;
  {
    Authorizer authorizer(session, SqlRole::repositoryMutationMetadata, &target);
    try {
      soci::statement statement(*session.connection);
      statement.alloc();
      statement.prepare(sql);
      soci::row row;
      statement.exchange(soci::into(row));
      statement.define_and_bind();
      if (deadlineExpired(deadline)) result = OFSN_ERR_TIMEOUT;
      else {
        busy.reset();
        statement.execute();
        std::vector<std::string_view> seen;
        seen.reserve(target.table->columns.size());
        result = OFSN_OK;
        while (statement.fetch()) {
          if (row.size() != 7 || seen.size() >= target.table->columns.size()) {
            result = OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
            break;
          }
          const auto name = row.get<std::string>(1);
          const auto type = row.get<std::string>(2);
          const auto notNullText = row.get<std::string>(3);
          const auto primaryKeyOrderText = row.get<std::string>(5);
          const auto hiddenText = row.get<std::string>(6);
          int notNull = 0;
          int primaryKeyOrder = 0;
          int hidden = 0;
          if (!parsePragmaInteger(notNullText, notNull)
              || !parsePragmaInteger(primaryKeyOrderText, primaryKeyOrder)
              || !parsePragmaInteger(hiddenText, hidden)) {
            result = OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
            break;
          }
          const auto column = std::find_if(target.table->columns.begin(), target.table->columns.end(),
              [&](const auto& item) { return item.physicalName == name; });
          if (column == target.table->columns.end()
              || std::find(seen.begin(), seen.end(), column->physicalName) != seen.end()) {
            result = OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
            break;
          }
          if (row.get_indicator(4) == soci::i_ok || hidden != 0 || column->generated) {
            result = OFSN_ERR_NOT_SUPPORTED;
            break;
          }
          if (primaryKeyOrder == 0 && (notNull != 0) == column->nullable) {
            result = OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
            break;
          }
          if (primaryKeyOrder > 0 && column->nullable) {
            result = OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
            break;
          }
          const auto expectedType = [&]() {
            auto normalized = type;
            std::transform(normalized.begin(), normalized.end(), normalized.begin(),
                [](unsigned char ch) { return static_cast<char>(std::toupper(ch)); });
            switch (column->tag) {
              case runtime::DatabaseValueTag::Bool: case runtime::DatabaseValueTag::Int64:
              case runtime::DatabaseValueTag::UInt64: return normalized == "INT" || normalized == "INTEGER";
              case runtime::DatabaseValueTag::Float64: return normalized == "REAL";
              case runtime::DatabaseValueTag::Text: case runtime::DatabaseValueTag::DecimalText:
              case runtime::DatabaseValueTag::Date: case runtime::DatabaseValueTag::UtcDateTime:
                return normalized == "TEXT";
              case runtime::DatabaseValueTag::Bytes: return normalized == "BLOB";
              case runtime::DatabaseValueTag::Null: return false;
            }
            return false;
          }();
          if (!expectedType) {
            result = OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
            break;
          }
          seen.push_back(column->physicalName);
          if (deadlineExpired(deadline)) {
            result = OFSN_ERR_TIMEOUT;
            break;
          }
        }
        if (result == OFSN_OK && seen.size() != target.table->columns.size())
          result = OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
        if (authorizer.policy().denied || authorizer.policy().callbackFailure != OFSN_OK)
          result = repository_mutation_internal::sqlStatus(authorizer.policy(), busy, deadline);
        else if (busy.timedOut() || deadlineExpired(deadline)) result = OFSN_ERR_TIMEOUT;
      }
    } catch (const soci::sqlite3_soci_error& error) {
      result = repository_mutation_internal::sqlStatus(error.result(), authorizer.policy(), busy, deadline);
    } catch (const std::bad_alloc&) {
      result = OFSN_ERR_RESOURCE_EXHAUSTED;
    } catch (...) {
      result = repository_mutation_internal::sqlStatus(authorizer.policy(), busy, deadline);
    }
  }
  if (!valueLimit.restore()) return OFSN_ERR_NOT_SUPPORTED;
  return result;
}

ofsn_status_t buildRepositoryInsertSql(const runtime::DatabaseOperationTarget& target, const Json& record,
    const Limits& limits, std::vector<const runtime::DatabaseField*>* fields,
    std::vector<const runtime::DatabaseField*>* keyFields,
    std::vector<runtime::DatabaseValueDefinition>* definitions,
    std::vector<std::string>* bindingNames, std::string* sql) noexcept {
  return boundary([&]() -> ofsn_status_t {
    if (!fields || !keyFields || !definitions || !bindingNames || !sql) return OFSN_ERR_NULL_PTR;
    if (!target.database.catalog || !target.entity || !target.table || record.kind != Json::Kind::object
        || record.members.empty() || record.members.size() > static_cast<std::size_t>(limits.maxParameters))
      return OFSN_ERR_INVALID_ARG;
    const auto keyCount = target.entity->primaryKey.size();
    if (keyCount == 0 || target.table->primaryKey.size() != keyCount
        || target.keyFields.size() != keyCount) return OFSN_ERR_NOT_SUPPORTED;
    if (!target.table->foreignKeys.empty()) return OFSN_ERR_NOT_SUPPORTED;

    keyFields->clear();
    keyFields->reserve(keyCount);
    for (std::size_t i = 0; i < keyCount; ++i) {
      const auto* keyField = target.keyFields[i];
      if (!keyField || keyField->id != target.entity->primaryKey[i]
          || runtime::databaseField(*target.entity, keyField->id) != keyField)
        return OFSN_ERR_PERMISSION_DENIED;
      if (keyField->columnId != target.table->primaryKey[i]) return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
      const auto* column = runtime::databaseColumn(*target.table, keyField->columnId);
      if (!column || column->id != target.table->primaryKey[i] || keyField->tag != column->tag
          || keyField->nullable != column->nullable || keyField->generated != column->generated)
        return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
      if (keyField->nullable || keyField->generated || keyField->readOnly)
        return OFSN_ERR_PERMISSION_DENIED;
      if (!findMember(record, keyField->id)) return OFSN_ERR_INVALID_ARG;
      keyFields->push_back(keyField);
    }

    std::vector<std::string_view> recordIds;
    recordIds.reserve(record.members.size());
    for (const auto& member : record.members) {
      if (member.first.empty() || std::find(recordIds.begin(), recordIds.end(), member.first) != recordIds.end())
        return OFSN_ERR_INVALID_ARG;
      recordIds.push_back(member.first);
    }

    std::vector<std::string_view> mappedColumns;
    mappedColumns.reserve(target.entity->fields.size());
    fields->clear();
    definitions->clear();
    bindingNames->clear();
    for (const auto& entityField : target.entity->fields) {
      const auto* column = runtime::databaseColumn(*target.table, entityField.columnId);
      if (!column || entityField.id.empty() || entityField.columnId.empty()
          || entityField.tag != column->tag || entityField.nullable != column->nullable
          || entityField.generated != column->generated
          || std::find(mappedColumns.begin(), mappedColumns.end(), entityField.columnId) != mappedColumns.end())
        return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
      mappedColumns.push_back(entityField.columnId);
      const auto* value = findMember(record, entityField.id);
      if (!entityField.nullable && !entityField.generated && !entityField.readOnly && !value)
        return OFSN_ERR_INVALID_ARG;
      if (!value) continue;
      if (entityField.generated || entityField.readOnly) return OFSN_ERR_PERMISSION_DENIED;
      fields->push_back(&entityField);
      definitions->push_back(runtime::DatabaseValueDefinition{entityField.id, entityField.tag,
          entityField.nullable, static_cast<std::uint64_t>(limits.maxValueBytes)});
      bindingNames->push_back("p" + std::to_string(bindingNames->size()));
    }
    if (mappedColumns.size() != target.table->columns.size() || fields->size() != record.members.size()
        || fields->empty()) return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
    for (const auto* keyField : *keyFields)
      if (std::find(fields->begin(), fields->end(), keyField) == fields->end()) return OFSN_ERR_INVALID_ARG;
    const auto& authorizedFields = target.fields;
    if (authorizedFields.size() != fields->size()) return OFSN_ERR_PERMISSION_DENIED;
    for (std::size_t i = 0; i < authorizedFields.size(); ++i) {
      const auto* authorized = authorizedFields[i];
      if (!authorized || std::find(fields->begin(), fields->end(), authorized) == fields->end())
        return OFSN_ERR_PERMISSION_DENIED;
      for (std::size_t prior = 0; prior < i; ++prior)
        if (authorizedFields[prior] == authorized || authorizedFields[prior]->id == authorized->id)
          return OFSN_ERR_PERMISSION_DENIED;
    }
    for (const auto id : recordIds) {
      const auto field = std::find_if(fields->begin(), fields->end(),
          [&](const auto* candidate) { return candidate && candidate->id == id; });
      if (field == fields->end()) return OFSN_ERR_PERMISSION_DENIED;
    }

    *sql = "INSERT OR ABORT INTO " + quoteRepositorySqliteIdentifier(target.table->physicalName) + " (";
    for (std::size_t i = 0; i < fields->size(); ++i) {
      const auto* column = runtime::databaseColumn(*target.table, (*fields)[i]->columnId);
      if (!column || column->physicalName.empty()) return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
      if (i) *sql += ", ";
      *sql += quoteRepositorySqliteIdentifier(column->physicalName);
    }
    *sql += ") VALUES (";
    for (std::size_t i = 0; i < bindingNames->size(); ++i) {
      if (i) *sql += ", ";
      *sql += ":" + (*bindingNames)[i];
    }
    *sql += ")";
    return sql->size() > static_cast<std::uint64_t>(limits.maxSqlBytes)
        ? OFSN_ERR_RESOURCE_EXHAUSTED : OFSN_OK;
  });
}

struct RepositoryInsertSqlContext final {
  const std::vector<const runtime::DatabaseField*>* fields = nullptr;
  const std::vector<const runtime::DatabaseField*>* keyFields = nullptr;
  const std::string* sql = nullptr;
  const RepositoryParameterBindings* bindings = nullptr;
};

ofsn_status_t executeRepositoryInsertDml(ofsn_database_session_t& session, const Deadline& deadline,
    const runtime::DatabaseOperationTarget& target, NativeBusyDeadline& busy, void* opaque,
    RepositoryMutationExecution* execution) noexcept {
  if (!opaque || !execution) return OFSN_ERR_NULL_PTR;
  const auto& context = *static_cast<const RepositoryInsertSqlContext*>(opaque);
  if (!context.fields || !context.keyFields || !context.sql || !context.bindings) return OFSN_ERR_INVALID_ARG;
  auto status = repository_mutation_internal::verifyPhysicalSafety(session, deadline, busy, target, true);
  if (status != OFSN_OK) return status;
  status = verifyRepositoryInsertPhysicalSchema(session, deadline, busy, target);
  if (status != OFSN_OK) return status;
  status = verifyRepositoryPrimaryKeySchema(session, deadline, busy, target, *context.keyFields);
  if (status != OFSN_OK) return status;
  if (deadlineExpired(deadline)) return OFSN_ERR_TIMEOUT;

  Authorizer authorizer(session, SqlRole::repositoryInsertDml, &target);
  authorizer.policy().insertFields = context.fields;
  if (&authorizer.policy() != &session.policy || authorizer.policy().target != &target)
    return OFSN_ERR_PERMISSION_DENIED;
  try {
    soci::statement statement(*session.connection);
    statement.alloc();
    statement.prepare(*context.sql);
    if (!authorizer.policy().sawInsert) return OFSN_ERR_PERMISSION_DENIED;
    context.bindings->exchange(statement, *session.connection);
    statement.define_and_bind();
    if (deadlineExpired(deadline)) return OFSN_ERR_TIMEOUT;
    busy.reset();
    execution->executeAttempted = true;
    statement.execute(true);
    execution->affectedRows = statement.get_affected_rows();
    if (authorizer.policy().denied || authorizer.policy().callbackFailure != OFSN_OK)
      return repository_mutation_internal::sqlStatus(authorizer.policy(), busy, deadline);
    return busy.timedOut() || deadlineExpired(deadline) ? OFSN_ERR_TIMEOUT : OFSN_OK;
  } catch (const soci::sqlite3_soci_error& error) {
    execution->sqliteResult = error.result();
    execution->sqliteExtendedResult = error.extended_result();
    return repository_mutation_internal::sqlStatus(error.result(), authorizer.policy(), busy, deadline);
  } catch (const std::bad_alloc&) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (...) {
    return repository_mutation_internal::sqlStatus(authorizer.policy(), busy, deadline);
  }
}

ofsn_status_t buildRepositoryUpdateSql(const runtime::DatabaseOperationTarget& target,
    const Json& entityId, const Json& patch, const Limits& limits,
    std::vector<const runtime::DatabaseField*>* fields,
    std::vector<const runtime::DatabaseField*>* keyFields,
    std::vector<runtime::DatabaseValueDefinition>* definitions,
    std::vector<std::string>* bindingNames, Json* bindingValues, std::string* sql) noexcept {
  return boundary([&]() -> ofsn_status_t {
    if (!fields || !keyFields || !definitions || !bindingNames || !bindingValues || !sql)
      return OFSN_ERR_NULL_PTR;
    if (!target.database.catalog || !target.entity || !target.table
        || patch.kind != Json::Kind::object || patch.members.empty()
        || patch.members.size() >= static_cast<std::size_t>(limits.maxParameters))
      return OFSN_ERR_INVALID_ARG;
    const auto keyCount = target.entity->primaryKey.size();
    const auto maxParameters = static_cast<std::size_t>(limits.maxParameters);
    if (keyCount == 0 || keyCount > maxParameters || target.table->primaryKey.size() != keyCount
        || target.keyFields.size() != keyCount) return OFSN_ERR_NOT_SUPPORTED;
    if (keyCount > maxParameters - patch.members.size()) return OFSN_ERR_INVALID_ARG;

    const auto* key = findMember(entityId, "key");
    if (entityId.kind != Json::Kind::object || entityId.members.size() != 1 || !key
        || key->kind != Json::Kind::object || key->members.size() != keyCount)
      return OFSN_ERR_INVALID_ARG;

    keyFields->clear();
    keyFields->reserve(keyCount);
    std::vector<std::string> keyBindingNames;
    keyBindingNames.reserve(keyCount);
    for (std::size_t i = 0; i < keyCount; ++i) {
      const auto* keyField = target.keyFields[i];
      if (!keyField || keyField->id != target.entity->primaryKey[i]
          || runtime::databaseField(*target.entity, keyField->id) != keyField)
        return OFSN_ERR_PERMISSION_DENIED;
      if (keyField->columnId != target.table->primaryKey[i]) return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
      const auto* column = runtime::databaseColumn(*target.table, keyField->columnId);
      if (!column || column->id != target.table->primaryKey[i] || keyField->tag != column->tag
          || keyField->nullable != column->nullable || keyField->generated != column->generated)
        return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
      if (keyField->nullable || keyField->generated) return OFSN_ERR_PERMISSION_DENIED;
      if (!findMember(*key, keyField->id)) return OFSN_ERR_INVALID_ARG;
      keyFields->push_back(keyField);
      keyBindingNames.push_back("k" + std::to_string(i));
    }

    std::vector<std::string_view> mappedColumns;
    mappedColumns.reserve(target.entity->fields.size());
    for (const auto& entityField : target.entity->fields) {
      const auto* column = runtime::databaseColumn(*target.table, entityField.columnId);
      if (!column || entityField.id.empty() || entityField.columnId.empty()
          || entityField.tag != column->tag || entityField.nullable != column->nullable
          || entityField.generated != column->generated
          || std::find(mappedColumns.begin(), mappedColumns.end(), entityField.columnId) != mappedColumns.end())
        return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
      mappedColumns.push_back(entityField.columnId);
    }

    fields->clear();
    definitions->clear();
    bindingNames->clear();
    std::vector<std::pair<std::string, Json>> values;
    values.reserve(patch.members.size() + keyCount);
    fields->reserve(patch.members.size());
    definitions->reserve(patch.members.size() + keyCount);
    bindingNames->reserve(patch.members.size() + keyCount);

    for (const auto& member : patch.members) {
      if (member.first.empty()) return OFSN_ERR_INVALID_ARG;
      const auto found = std::find_if(target.entity->fields.begin(), target.entity->fields.end(),
          [&](const auto& field) { return field.id == member.first; });
      if (found == target.entity->fields.end()) return OFSN_ERR_INVALID_ARG;
      if (found->generated || found->readOnly
          || std::find(target.entity->primaryKey.begin(), target.entity->primaryKey.end(), found->id)
              != target.entity->primaryKey.end()
          || std::find(target.table->primaryKey.begin(), target.table->primaryKey.end(), found->columnId)
              != target.table->primaryKey.end()) return OFSN_ERR_PERMISSION_DENIED;
      const auto* column = runtime::databaseColumn(*target.table, found->columnId);
      if (!column || found->columnId.empty() || found->tag != column->tag
          || found->nullable != column->nullable || found->generated != column->generated
          || column->generated) return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
      fields->push_back(&*found);
      definitions->push_back(runtime::DatabaseValueDefinition{found->id, found->tag,
          found->nullable, static_cast<std::uint64_t>(limits.maxValueBytes)});
      bindingNames->push_back("u" + std::to_string(fields->size() - 1));
      values.emplace_back(member.first, member.second);
    }
    if (fields->empty()) return OFSN_ERR_INVALID_ARG;
    if (target.fields.size() != fields->size()) return OFSN_ERR_PERMISSION_DENIED;
    for (std::size_t i = 0; i < fields->size(); ++i)
      if (target.fields[i] != (*fields)[i]) return OFSN_ERR_PERMISSION_DENIED;

    for (std::size_t i = 0; i < keyCount; ++i) {
      const auto* keyField = (*keyFields)[i];
      const auto* keyValue = findMember(*key, keyField->id);
      if (!keyValue) return OFSN_ERR_INVALID_ARG;
      values.emplace_back(keyField->id, *keyValue);
      definitions->push_back(runtime::DatabaseValueDefinition{keyField->id, keyField->tag,
          false, static_cast<std::uint64_t>(limits.maxValueBytes)});
      bindingNames->push_back(keyBindingNames[i]);
    }
    *bindingValues = Json::object(std::move(values));

    *sql = "UPDATE OR ABORT " + quoteRepositorySqliteIdentifier(target.table->physicalName) + " SET ";
    for (std::size_t i = 0; i < fields->size(); ++i) {
      const auto* column = runtime::databaseColumn(*target.table, (*fields)[i]->columnId);
      if (!column) return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
      if (i) *sql += ", ";
      *sql += quoteRepositorySqliteIdentifier(column->physicalName) + " = :" + (*bindingNames)[i];
    }
    auto status = appendRepositoryPrimaryKeyPredicate(target, *keyFields, keyBindingNames, sql);
    if (status != OFSN_OK) return status;
    return sql->size() > static_cast<std::uint64_t>(limits.maxSqlBytes)
        ? OFSN_ERR_RESOURCE_EXHAUSTED : OFSN_OK;
  });
}

}  // namespace

ofsn_status_t prepareRepositoryUpdateSqlItem(const runtime::DatabaseOperationTarget& target,
    const Json& entityId, const Json& patch,
    const Limits& limits, RepositoryUpdateSqlItem* item, ofsn_status_t limitExceededStatus) noexcept {
  if (!item) return OFSN_ERR_NULL_PTR;
  return boundary([&]() -> ofsn_status_t {
    auto& authorizerTarget = item->authorizerTarget;
    authorizerTarget.database = target.database;
    authorizerTarget.entity = target.entity;
    authorizerTarget.table = target.table;
    authorizerTarget.keyFields = target.keyFields;
    authorizerTarget.fields.clear();
    if (patch.kind != Json::Kind::object || patch.members.empty()) return OFSN_ERR_INVALID_ARG;
    authorizerTarget.fields.reserve(patch.members.size());
    for (const auto& member : patch.members) {
      const auto authorized = std::find_if(target.fields.begin(), target.fields.end(),
          [&](const auto* field) { return field && field->id == member.first; });
      if (authorized == target.fields.end()) return OFSN_ERR_PERMISSION_DENIED;
      authorizerTarget.fields.push_back(*authorized);
    }

    std::vector<const runtime::DatabaseField*> fields, keyFields;
    std::vector<runtime::DatabaseValueDefinition> definitions;
    std::vector<std::string> bindingNames;
    Json bindingValues;
    auto status = buildRepositoryUpdateSql(authorizerTarget, entityId, patch, limits,
        &fields, &keyFields, &definitions, &bindingNames,
        &bindingValues, &item->sql);
    if (status != OFSN_OK) return status;
    return item->bindings.initialize(definitions, bindingValues, limits, bindingNames, limitExceededStatus);
  });
}

ofsn_status_t executeRepositoryUpdateSqlItemDml(ofsn_database_session_t& session,
    const Deadline& deadline, const runtime::DatabaseOperationTarget& target,
    NativeBusyDeadline& busy, void* opaque, RepositoryMutationExecution* execution) noexcept {
  if (!opaque || !execution) return OFSN_ERR_NULL_PTR;
  const auto& item = *static_cast<const RepositoryUpdateSqlItem*>(opaque);
  auto status = repository_mutation_internal::verifyPhysicalSafety(session, deadline, busy, target, true);
  if (status != OFSN_OK) return status;
  status = verifyRepositoryInsertPhysicalSchema(session, deadline, busy, target);
  if (status != OFSN_OK) return status;
  status = verifyRepositoryPrimaryKeySchema(session, deadline, busy, target,
      item.authorizerTarget.keyFields);
  if (status != OFSN_OK) return status;
  if (deadlineExpired(deadline)) return OFSN_ERR_TIMEOUT;

  Authorizer authorizer(session, SqlRole::repositoryUpdateDml, &item.authorizerTarget);
  authorizer.policy().updateFields = &item.authorizerTarget.fields;
  if (&authorizer.policy() != &session.policy || authorizer.policy().target != &item.authorizerTarget)
    return OFSN_ERR_PERMISSION_DENIED;
  try {
    soci::statement statement(*session.connection);
    statement.alloc();
    statement.prepare(item.sql);
    if (!authorizer.policy().sawUpdate || !authorizer.policy().sawRead) return OFSN_ERR_PERMISSION_DENIED;
    item.bindings.exchange(statement, *session.connection);
    statement.define_and_bind();
    if (deadlineExpired(deadline)) return OFSN_ERR_TIMEOUT;
    busy.reset();
    execution->executeAttempted = true;
    statement.execute(true);
    execution->affectedRows = statement.get_affected_rows();
    if (authorizer.policy().denied || authorizer.policy().callbackFailure != OFSN_OK)
      return repository_mutation_internal::sqlStatus(authorizer.policy(), busy, deadline);
    return busy.timedOut() || deadlineExpired(deadline) ? OFSN_ERR_TIMEOUT : OFSN_OK;
  } catch (const soci::sqlite3_soci_error& error) {
    execution->sqliteResult = error.result();
    execution->sqliteExtendedResult = error.extended_result();
    return repository_mutation_internal::sqlStatus(error.result(), authorizer.policy(), busy, deadline);
  } catch (const std::bad_alloc&) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (...) {
    return repository_mutation_internal::sqlStatus(authorizer.policy(), busy, deadline);
  }
}

ofsn_status_t runRepositoryInsertSql(ofsn_database_session_t& session, const Deadline& deadline,
    const runtime::DatabaseOperationTarget& target, const Json& record,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* length) noexcept {
  if (session.backend == runtime::DatabaseBackendKind::MariaDb) {
    return runMariaDbRepositoryInsertSql(session, deadline, target, record, output, capacity, length);
  }
  if (!length || (!output && capacity)) return OFSN_ERR_NULL_PTR;
  *length = 0;
  return boundary([&]() -> ofsn_status_t {
    std::vector<const runtime::DatabaseField*> insertFields, keyFields;
    std::vector<runtime::DatabaseValueDefinition> definitions;
    std::vector<std::string> bindingNames;
    std::string sql;
    auto status = buildRepositoryInsertSql(target, record, session.limits, &insertFields,
        &keyFields, &definitions, &bindingNames, &sql);
    if (status != OFSN_OK) return status;

    RepositoryParameterBindings bindings;
    status = bindings.initialize(definitions, record, session.limits, bindingNames);
    if (status != OFSN_OK) return status;
    std::vector<std::pair<std::string, Json>> keyValues;
    keyValues.reserve(keyFields.size());
    for (const auto* keyField : keyFields) {
      if (!keyField) return OFSN_ERR_PERMISSION_DENIED;
      const auto* keyValue = findMember(record, keyField->id);
      if (!keyValue) return OFSN_ERR_INVALID_ARG;
      keyValues.emplace_back(keyField->id, *keyValue);
    }
    const auto id = Json::object({{"key", Json::object(std::move(keyValues))}});
    const Json oneAffectedRow = Json::unsignedInteger(1);
    const Json noAffectedRows;
    const Json noId;
    RepositoryMutationReceipts receipts;
    status = repository_mutation_internal::encodeReceipt(entityMutationReceipt(kOutcomeCompleted, kCommitCommitted, oneAffectedRow, id),
        generatedCanonicalEncodeEntityMutationResult,
        session.limits, &receipts.committed);
    if (status != OFSN_OK) return status;
    status = repository_mutation_internal::encodeReceipt(entityMutationReceipt(kOutcomeCompleted, kCommitUncommitted, oneAffectedRow, id),
        generatedCanonicalEncodeEntityMutationResult,
        session.limits, &receipts.uncommitted);
    if (status != OFSN_OK) return status;
    status = repository_mutation_internal::encodeReceipt(entityMutationReceipt(kOutcomeUnknown, kCommitUnknown, noAffectedRows, noId),
        generatedCanonicalEncodeEntityMutationResult,
        session.limits, &receipts.unknown);
    if (status != OFSN_OK) return status;

    RepositoryInsertSqlContext context{&insertFields, &keyFields, &sql, &bindings};
    return runRepositoryMutationSql(session, deadline, target, receipts, executeRepositoryInsertDml,
        &context, OFSN_DATABASE_ERR_SCHEMA_MISMATCH, output, capacity, length);
  });
}

ofsn_status_t runRepositoryUpdateSql(ofsn_database_session_t& session, const Deadline& deadline,
    const runtime::DatabaseOperationTarget& target, const Json& entityId, const Json& patch,
    std::uint8_t* output, std::uint64_t capacity,
    std::uint64_t* length) noexcept {
  if (session.backend == runtime::DatabaseBackendKind::MariaDb) {
    return runMariaDbRepositoryUpdateSql(session, deadline, target, entityId, patch, output, capacity, length);
  }
  if (!length || (!output && capacity)) return OFSN_ERR_NULL_PTR;
  *length = 0;
  return boundary([&]() -> ofsn_status_t {
    if (!session.connection || !session.connection->is_connected() || session.invalid
        || session.disposed || session.disposing) return OFSN_ERR_NOT_INITIALIZED;
    if (!session.writable || !target.database.writable) return OFSN_ERR_PERMISSION_DENIED;
    if (!target.entity || !target.table || !target.database.catalog) return OFSN_ERR_PERMISSION_DENIED;
    if (deadlineExpired(deadline)) return OFSN_ERR_TIMEOUT;

    RepositoryUpdateSqlItem item;
    auto status = prepareRepositoryUpdateSqlItem(target, entityId, patch, session.limits, &item);
    if (status != OFSN_OK) return status;

    const Json oneAffectedRow = Json::unsignedInteger(1);
    const Json noAffectedRows;
    RepositoryMutationReceipts receipts;
    const auto makeReceipt = [&](std::int32_t outcome, std::int32_t commitState,
        const Json& affectedRows, const Json& resultId) {
      return entityMutationReceipt(outcome, commitState, affectedRows, resultId);
    };
    const Json noId;
    const repository_mutation_internal::CanonicalJsonValueEncoder receiptEncoder =
        generatedCanonicalEncodeEntityMutationResult;
    status = repository_mutation_internal::encodeReceipt(makeReceipt(
        kOutcomeCompleted, kCommitCommitted, oneAffectedRow, entityId),
        receiptEncoder, session.limits, &receipts.committed);
    if (status != OFSN_OK) return status;
    status = repository_mutation_internal::encodeReceipt(makeReceipt(
        kOutcomeCompleted, kCommitUncommitted, oneAffectedRow, entityId),
        receiptEncoder, session.limits, &receipts.uncommitted);
    if (status != OFSN_OK) return status;
    status = repository_mutation_internal::encodeReceipt(makeReceipt(
        kOutcomeUnknown, kCommitUnknown, noAffectedRows, noId),
        receiptEncoder, session.limits, &receipts.unknown);
    if (status != OFSN_OK) return status;

    return runRepositoryMutationSql(session, deadline, target, receipts,
        executeRepositoryUpdateSqlItemDml, &item, OFSN_DATABASE_ERR_NOT_FOUND,
        output, capacity, length);
  });
}

}  // namespace ofsl::database
