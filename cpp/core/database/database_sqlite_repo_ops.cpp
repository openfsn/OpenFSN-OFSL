// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave1c-security-baseline-and-fixes
// SQLite（Native 与 Web OPFS）仓储条件写（updateBy/removeBy）实现（由 database_sqlite_query.cpp 拆分）。
#include "database_sqlite_query.hpp"
#include "database_filter_sql.hpp"
#include "database_repository_mutation_internal.hpp"

#include <soci/statement.h>

#include <algorithm>
#include <cstdint>
#include <new>
#include <set>
#include <string>
#include <utility>
#include <vector>

namespace ofsl::database {
namespace {

using repository_mutation_internal::encodeReceipt;
using repository_mutation_internal::entityMutationReceipt;
using repository_mutation_internal::findMember;
using repository_mutation_internal::sqlStatus;
using repository_mutation_internal::verifyPhysicalSafety;
using sqlite_query_internal::supportedSqliteTag;

constexpr std::int32_t kOutcomeCompleted = 1;
constexpr std::int32_t kOutcomeUnknown = 2;
constexpr std::int32_t kCommitUncommitted = 1;
constexpr std::int32_t kCommitCommitted = 2;
constexpr std::int32_t kCommitUnknown = 3;

ofsn_status_t sqliteQueryError(const soci::sqlite3_soci_error& error, const SqlPolicy& policy,
    const NativeBusyDeadline& busy, const Deadline& deadline) noexcept {
  return sqlStatus(error.result(), policy, busy, deadline);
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

bool rollbackOwnedTx(ofsn_database_session_t& session, const Deadline& deadline) noexcept {
  if (session.invalid || !session.transaction) {
    session.invalid = true;
    return false;
  }
  const auto status = runSessionTransaction(session, deadline, "rollback");
  if (status != OFSN_OK || session.invalid || session.transaction) {
    session.invalid = true;
    return false;
  }
  return true;
}

void publishReceiptBytes(const ofstd::ByteStorage& receipt, std::uint8_t* output,
    std::uint64_t* length) noexcept {
  if (!receipt.empty()) std::copy(receipt.begin(), receipt.end(), output);
  *length = static_cast<std::uint64_t>(receipt.size());
}

bool isAbortableConstraint(int result, int extendedResult) noexcept {
  if (result != SQLITE_CONSTRAINT || (extendedResult & 0xff) != result) return false;
  switch (extendedResult) {
    case SQLITE_CONSTRAINT_CHECK:
    case SQLITE_CONSTRAINT_FOREIGNKEY:
    case SQLITE_CONSTRAINT_NOTNULL:
    case SQLITE_CONSTRAINT_PRIMARYKEY:
    case SQLITE_CONSTRAINT_UNIQUE:
    case SQLITE_CONSTRAINT_ROWID:
    case SQLITE_CONSTRAINT_DATATYPE:
      return true;
    default:
      return false;
  }
}

ofsn_status_t runSqliteConditionalMutation(ofsn_database_session_t& session, const Deadline& deadline,
    const runtime::DatabaseOperationTarget& target, const std::vector<const runtime::DatabaseField*>& keys,
    const std::string& countSql, const RepositoryParameterBindings& countBindings,
    const std::string& dmlSql, const RepositoryParameterBindings& dmlBindings,
    SqlRole dmlRole, const std::vector<const runtime::DatabaseField*>* updateFields,
    const std::vector<const runtime::DatabaseField*>& filterFields,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* length) noexcept {
  if (!length || (!output && capacity)) return OFSN_ERR_NULL_PTR;
  *length = 0;
  return boundary([&]() -> ofsn_status_t {
  if (!session.connection || !session.connection->is_connected() || session.invalid
      || session.disposed || session.disposing) return OFSN_ERR_NOT_INITIALIZED;
  if (!session.writable || !target.database.writable) return OFSN_ERR_PERMISSION_DENIED;
  if (deadlineExpired(deadline)) return OFSN_ERR_TIMEOUT;

  // 在任何事务或 DML 前预检最大回执容量与 UNKNOWN 回执，避免写后才报 BUFFER_TOO_SMALL。
  const Json maxAffected = Json::unsignedInteger(static_cast<std::uint64_t>(session.limits.maxAffectedRows));
  ofstd::ByteStorage maxCommitted, maxUncommitted, unknownReceipt;
  auto status = encodeReceipt(entityMutationReceipt(kOutcomeCompleted, kCommitCommitted, maxAffected, Json{}),
      generatedCanonicalEncodeEntityMutationResult, session.limits, &maxCommitted);
  if (status != OFSN_OK) return status;
  status = encodeReceipt(entityMutationReceipt(kOutcomeCompleted, kCommitUncommitted, maxAffected, Json{}),
      generatedCanonicalEncodeEntityMutationResult, session.limits, &maxUncommitted);
  if (status != OFSN_OK) return status;
  status = encodeReceipt(entityMutationReceipt(kOutcomeUnknown, kCommitUnknown, Json{}, Json{}),
      generatedCanonicalEncodeEntityMutationResult, session.limits, &unknownReceipt);
  if (status != OFSN_OK) return status;

  const auto requiredCapacity = static_cast<std::uint64_t>((std::max)({
      maxCommitted.size(), maxUncommitted.size(), unknownReceipt.size()}));
  if (capacity < requiredCapacity) {
    *length = requiredCapacity;
    return OFSN_ERR_BUFFER_TOO_SMALL;
  }

  status = validateSessionSchemaVersion(session, deadline);
  if (status != OFSN_OK) return status;

  const bool callerOwnsTx = session.transaction;
  if (!callerOwnsTx) {
    const auto beginStatus = runSessionTransaction(session, deadline, "begin");
    if (beginStatus != OFSN_OK) return beginStatus;
    if (session.invalid || !session.transaction) {
      return deadlineExpired(deadline) ? OFSN_ERR_TIMEOUT : OFSN_ERR_INTERNAL;
    }
  }
  const auto failBeforeDml = [&](ofsn_status_t failure) -> ofsn_status_t {
    if (!callerOwnsTx) (void)rollbackOwnedTx(session, deadline);
    return failure;
  };
  const auto publishUnknown = [&]() -> ofsn_status_t {
    session.invalid = true;
    publishReceiptBytes(unknownReceipt, output, length);
    return OFSN_OK;
  };

  NativeBusyDeadline busy(session, deadline);
  if (!busy.ready()) return failBeforeDml(OFSN_ERR_NOT_INITIALIZED);
  ActiveDeadline activeDeadline(session, deadline);

  status = verifyPhysicalSafety(session, deadline, busy, target, false);
  if (status != OFSN_OK) return failBeforeDml(status);
  status = verifyRepositoryPrimaryKeySchema(session, deadline, busy, target, keys);
  if (status != OFSN_OK) return failBeforeDml(status);
  if (countSql.size() > static_cast<std::size_t>(session.limits.maxSqlBytes)
      || dmlSql.size() > static_cast<std::size_t>(session.limits.maxSqlBytes)) {
    return failBeforeDml(OFSN_ERR_RESOURCE_EXHAUSTED);
  }
  if (deadlineExpired(deadline)) return failBeforeDml(OFSN_ERR_TIMEOUT);

  // 事务内先计匹配行数，超过 maxAffectedRows 直接拒绝且零写入。
  std::int64_t matchedRows = 0;
  {
    Authorizer countAuth(session, SqlRole::repositoryQuery, &target);
    countAuth.policy().filterFields = &filterFields;
    try {
      soci::statement countStmt(*session.connection);
      countStmt.alloc();
      countStmt.prepare(countSql);
      countBindings.exchange(countStmt, *session.connection);
      countStmt.exchange(soci::into(matchedRows));
      countStmt.define_and_bind();
      if (deadlineExpired(deadline)) return failBeforeDml(OFSN_ERR_TIMEOUT);
      busy.reset();
      countStmt.execute();
      if (!countStmt.fetch() || countStmt.fetch()) return failBeforeDml(OFSN_ERR_INTERNAL);
      if (countAuth.policy().denied || countAuth.policy().callbackFailure != OFSN_OK) {
        return failBeforeDml(sqlStatus(countAuth.policy(), busy, deadline));
      }
      if (!countAuth.policy().sawSelect) return failBeforeDml(OFSN_ERR_PERMISSION_DENIED);
    } catch (const soci::sqlite3_soci_error& error) {
      return failBeforeDml(sqliteQueryError(error, countAuth.policy(), busy, deadline));
    } catch (const std::bad_alloc&) {
      return failBeforeDml(OFSN_ERR_RESOURCE_EXHAUSTED);
    } catch (...) {
      return failBeforeDml(sqlStatus(countAuth.policy(), busy, deadline));
    }
  }
  if (matchedRows < 0 || matchedRows > static_cast<std::int64_t>(session.limits.maxAffectedRows)) {
    return failBeforeDml(OFSN_ERR_RESOURCE_EXHAUSTED);
  }

  bool executeAttempted = false;
  long long affectedRows = -1;
  int sqliteRes = 0, sqliteExt = 0;
  ofsn_status_t dmlStatus = OFSN_OK;
  {
    Authorizer dmlAuth(session, dmlRole, &target);
    dmlAuth.policy().updateFields = updateFields;
    dmlAuth.policy().filterFields = &filterFields;
    try {
      soci::statement dmlStmt(*session.connection);
      dmlStmt.alloc();
      dmlStmt.prepare(dmlSql);
      if (dmlRole == SqlRole::repositoryRemoveByDml && !dmlAuth.policy().sawDelete) {
        return failBeforeDml(OFSN_ERR_PERMISSION_DENIED);
      }
      if (dmlRole == SqlRole::repositoryUpdateByDml && !dmlAuth.policy().sawUpdate) {
        return failBeforeDml(OFSN_ERR_PERMISSION_DENIED);
      }
      dmlBindings.exchange(dmlStmt, *session.connection);
      dmlStmt.define_and_bind();
      if (deadlineExpired(deadline)) return failBeforeDml(OFSN_ERR_TIMEOUT);
      busy.reset();
      executeAttempted = true;
      dmlStmt.execute(true);
      affectedRows = dmlStmt.get_affected_rows();
      if (dmlAuth.policy().denied || dmlAuth.policy().callbackFailure != OFSN_OK) {
        dmlStatus = sqlStatus(dmlAuth.policy(), busy, deadline);
      } else if (busy.timedOut() || deadlineExpired(deadline)) {
        dmlStatus = OFSN_ERR_TIMEOUT;
      }
    } catch (const soci::sqlite3_soci_error& error) {
      sqliteRes = error.result();
      sqliteExt = error.extended_result();
      dmlStatus = sqliteQueryError(error, dmlAuth.policy(), busy, deadline);
    } catch (const std::bad_alloc&) {
      dmlStatus = OFSN_ERR_RESOURCE_EXHAUSTED;
    } catch (...) {
      dmlStatus = sqlStatus(dmlAuth.policy(), busy, deadline);
    }
  }

  if (dmlStatus != OFSN_OK) {
    if (!executeAttempted) return failBeforeDml(dmlStatus);
    const bool txAlive = session.db && sqlite3_get_autocommit(session.db) == 0;
    if (callerOwnsTx && session.transaction && txAlive) {
      if ((dmlStatus == OFSN_ERR_BUSY && ((sqliteRes & 0xff) == SQLITE_BUSY || (sqliteRes & 0xff) == SQLITE_LOCKED))
          || (dmlStatus == OFSN_ERR_INVALID_ARG && isAbortableConstraint(sqliteRes, sqliteExt))) {
        return dmlStatus;
      }
    }
    if (!callerOwnsTx && rollbackOwnedTx(session, deadline)) return dmlStatus;
    return publishUnknown();
  }

  if (affectedRows < 0 || affectedRows > static_cast<long long>(session.limits.maxAffectedRows)) {
    if (!callerOwnsTx && rollbackOwnedTx(session, deadline)) {
      return affectedRows < 0 ? OFSN_ERR_NOT_SUPPORTED : OFSN_ERR_RESOURCE_EXHAUSTED;
    }
    return publishUnknown();
  }

  ofstd::ByteStorage finalReceipt;
  ofsn_status_t receiptStatus = OFSN_ERR_INTERNAL;
  try {
    const Json affectedVal = Json::unsignedInteger(static_cast<std::uint64_t>(affectedRows));
    receiptStatus = encodeReceipt(
        entityMutationReceipt(kOutcomeCompleted, callerOwnsTx ? kCommitUncommitted : kCommitCommitted,
            affectedVal, Json{}),
        generatedCanonicalEncodeEntityMutationResult, session.limits, &finalReceipt);
  } catch (const std::bad_alloc&) {
    receiptStatus = OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (...) {
    receiptStatus = OFSN_ERR_INTERNAL;
  }
  if (receiptStatus != OFSN_OK || finalReceipt.size() > capacity) {
    if (!callerOwnsTx && rollbackOwnedTx(session, deadline)) {
      return receiptStatus != OFSN_OK ? receiptStatus : OFSN_ERR_INTERNAL;
    }
    return publishUnknown();
  }

  if (deadlineExpired(deadline)) {
    if (!callerOwnsTx && rollbackOwnedTx(session, deadline)) return OFSN_ERR_TIMEOUT;
    return publishUnknown();
  }

  if (callerOwnsTx) {
    publishReceiptBytes(finalReceipt, output, length);
    return OFSN_OK;
  }
  const auto commitStatus = runSessionTransaction(session, deadline, "commit");
  if (session.invalid) return publishUnknown();
  if (commitStatus == OFSN_OK && !session.transaction) {
    publishReceiptBytes(finalReceipt, output, length);
    return OFSN_OK;
  }
  if (commitStatus != OFSN_OK && session.transaction && rollbackOwnedTx(session, deadline)) {
    return commitStatus;
  }
  return publishUnknown();
  });
}

}  // namespace

ofsn_status_t runSqliteRepositoryUpdateBySql(ofsn_database_session_t& session, const Deadline& deadline,
    const runtime::DatabaseOperationTarget& target, const Json& filterJson, const Json& patchJson,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* length) noexcept {
  return boundary([&]() -> ofsn_status_t {
    if (!target.database.catalog || !target.entity || !target.table) return OFSN_ERR_INVALID_ARG;
    if (patchJson.kind != Json::Kind::object || patchJson.members.empty()) return OFSN_ERR_INVALID_ARG;
    if (patchJson.members.size() > static_cast<std::size_t>(session.limits.maxParameters)) {
      return OFSN_ERR_RESOURCE_EXHAUSTED;
    }

    std::vector<const runtime::DatabaseField*> keys;
    auto status = collectOrderedPrimaryKeys(target, &keys);
    if (status != OFSN_OK) return status;

    std::vector<const runtime::DatabaseField*> updateFields;
    std::vector<runtime::DatabaseValueDefinition> combinedDefs;
    std::vector<std::string> combinedNames;
    std::vector<std::pair<std::string, Json>> combinedValues;
    std::set<std::string> seenPatchFields;
    std::string setClause;
    for (std::size_t i = 0; i < patchJson.members.size(); ++i) {
      const auto& [fieldId, fieldVal] = patchJson.members[i];
      if (!seenPatchFields.insert(fieldId).second) return OFSN_ERR_INVALID_ARG;
      const auto* field = runtime::databaseField(*target.entity, fieldId);
      if (!field || field->generated || field->readOnly || !supportedSqliteTag(field->tag)) {
        return OFSN_ERR_INVALID_ARG;
      }
      if (std::find(target.entity->primaryKey.begin(), target.entity->primaryKey.end(), field->id)
              != target.entity->primaryKey.end()
          || std::find(target.table->primaryKey.begin(), target.table->primaryKey.end(), field->columnId)
              != target.table->primaryKey.end()) {
        return OFSN_ERR_INVALID_ARG;
      }
      const auto* column = runtime::databaseColumn(*target.table, field->columnId);
      if (!column || column->generated || column->tag != field->tag) return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
      updateFields.push_back(field);
      const std::string bindName = "u" + std::to_string(i);
      if (i > 0) setClause += ", ";
      setClause += quoteDialectIdentifier(SqlDialect::Sqlite, column->physicalName) + " = :" + bindName;
      const auto maxValBytes = (repositoryIsTextTag(field->tag)
          || field->tag == runtime::DatabaseValueTag::Bytes)
          ? static_cast<std::uint64_t>(session.limits.maxValueBytes) : 0ULL;
      combinedDefs.push_back(runtime::DatabaseValueDefinition{bindName, field->tag, field->nullable, maxValBytes});
      combinedNames.push_back(bindName);
      combinedValues.emplace_back(bindName, fieldVal);
    }

    CompiledFilter filter;
    status = compileEntityFilter(SqlDialect::Sqlite, target, filterJson, session.limits,
        true, updateFields.size(), &filter);
    if (status != OFSN_OK) return status;

    RepositoryParameterBindings countBindings;
    if (!filter.paramDefinitions.empty()) {
      status = countBindings.initialize(filter.paramDefinitions, filter.paramValuesObject,
          session.limits, filter.bindingNames);
      if (status != OFSN_OK) return status;
    }
    for (std::size_t i = 0; i < filter.paramDefinitions.size(); ++i) {
      combinedDefs.push_back(filter.paramDefinitions[i]);
      combinedNames.push_back(filter.bindingNames[i]);
      const auto* val = findMember(filter.paramValuesObject, filter.bindingNames[i]);
      if (!val) return OFSN_ERR_INTERNAL;
      combinedValues.emplace_back(filter.bindingNames[i], *val);
    }
    RepositoryParameterBindings dmlBindings;
    status = dmlBindings.initialize(combinedDefs, Json::object(std::move(combinedValues)),
        session.limits, combinedNames);
    if (status != OFSN_OK) return status;

    const std::string quotedTable = quoteDialectIdentifier(SqlDialect::Sqlite, target.table->physicalName);
    const std::string countSql = "SELECT COUNT(*) FROM " + quotedTable + filter.whereClause;
    const std::string dmlSql = "UPDATE " + quotedTable + " SET " + setClause + filter.whereClause;

    return runSqliteConditionalMutation(session, deadline, target, keys, countSql, countBindings,
        dmlSql, dmlBindings, SqlRole::repositoryUpdateByDml, &updateFields, filter.referencedFields,
        output, capacity, length);
  });
}

ofsn_status_t runSqliteRepositoryRemoveBySql(ofsn_database_session_t& session, const Deadline& deadline,
    const runtime::DatabaseOperationTarget& target, const Json& filterJson,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* length) noexcept {
  return boundary([&]() -> ofsn_status_t {
    if (!target.database.catalog || !target.entity || !target.table) return OFSN_ERR_INVALID_ARG;
    std::vector<const runtime::DatabaseField*> keys;
    auto status = collectOrderedPrimaryKeys(target, &keys);
    if (status != OFSN_OK) return status;

    CompiledFilter filter;
    status = compileEntityFilter(SqlDialect::Sqlite, target, filterJson, session.limits, true, 0, &filter);
    if (status != OFSN_OK) return status;

    RepositoryParameterBindings bindings;
    if (!filter.paramDefinitions.empty()) {
      status = bindings.initialize(filter.paramDefinitions, filter.paramValuesObject,
          session.limits, filter.bindingNames);
      if (status != OFSN_OK) return status;
    }

    const std::string quotedTable = quoteDialectIdentifier(SqlDialect::Sqlite, target.table->physicalName);
    const std::string countSql = "SELECT COUNT(*) FROM " + quotedTable + filter.whereClause;
    const std::string dmlSql = "DELETE FROM " + quotedTable + filter.whereClause;

    return runSqliteConditionalMutation(session, deadline, target, keys, countSql, bindings,
        dmlSql, bindings, SqlRole::repositoryRemoveByDml, nullptr, filter.referencedFields,
        output, capacity, length);
  });
}

}  // namespace ofsl::database
