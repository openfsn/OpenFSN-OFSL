// @aiep ofsl-plan-0007-database-sqlite-mysql-unified-api#feature/db-session
#include "database_repository_mutation.hpp"
#include "database_mariadb_repository.hpp"
#include "database_repository_mutation_internal.hpp"

#include <soci/row-exchange.h>

#include <algorithm>
#include <cctype>
#include <limits>
#include <new>
#include <sqlite3.h>
#include <string>
#include <string_view>
#include <vector>

namespace ofsl::database {

namespace {
using repository_mutation_internal::findMember;
using repository_mutation_internal::SqliteLengthLimitGuard;
using repository_mutation_internal::textDatabaseValue;

constexpr std::int32_t kOutcomeCompleted = 1;
constexpr std::int32_t kOutcomeUnknown = 2;
constexpr std::int32_t kCommitUncommitted = 1;
constexpr std::int32_t kCommitCommitted = 2;
constexpr std::int32_t kCommitUnknown = 3;
constexpr std::uint64_t kMaxPhysicalSchemaMetadataBytes = 1048576ULL;

using MutationReceiptEncoder = repository_mutation_internal::CanonicalJsonValueEncoder;

ofsn_status_t mutationSqlStatus(const SqlPolicy& policy, const NativeBusyDeadline& busy,
    const Deadline& deadline) noexcept {
  if (policy.callbackFailure != OFSN_OK) return policy.callbackFailure;
  if (policy.denied) return OFSN_ERR_PERMISSION_DENIED;
  if (busy.timedOut() || deadlineExpired(deadline)) return OFSN_ERR_TIMEOUT;
  return OFSN_ERR_INTERNAL;
}

ofsn_status_t mutationSqlStatus(int resultCode, const SqlPolicy& policy,
    const NativeBusyDeadline& busy, const Deadline& deadline) noexcept {
  if (policy.callbackFailure != OFSN_OK) return policy.callbackFailure;
  if (policy.denied) return OFSN_ERR_PERMISSION_DENIED;
  if (busy.timedOut() || deadlineExpired(deadline) || (resultCode & 0xff) == SQLITE_INTERRUPT)
    return OFSN_ERR_TIMEOUT;
  switch (resultCode & 0xff) {
    case SQLITE_BUSY: case SQLITE_LOCKED: return OFSN_ERR_BUSY;
    case SQLITE_AUTH: case SQLITE_PERM: case SQLITE_READONLY: return OFSN_ERR_PERMISSION_DENIED;
    case SQLITE_TOOBIG: case SQLITE_NOMEM: case SQLITE_FULL: return OFSN_ERR_RESOURCE_EXHAUSTED;
    case SQLITE_CONSTRAINT: case SQLITE_MISMATCH: return OFSN_ERR_INVALID_ARG;
    case SQLITE_SCHEMA: return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
    default: return OFSN_ERR_INTERNAL;
  }
}

ofsn_status_t mutationSqlStatus(const soci::sqlite3_soci_error& error, const SqlPolicy& policy,
    const NativeBusyDeadline& busy, const Deadline& deadline) noexcept {
  return mutationSqlStatus(error.result(), policy, busy, deadline);
}

bool equalAsciiInsensitive(std::string_view left, std::string_view right) noexcept {
  if (left.size() != right.size()) return false;
  for (std::size_t i = 0; i < left.size(); ++i) {
    auto a = static_cast<unsigned char>(left[i]);
    auto b = static_cast<unsigned char>(right[i]);
    if (a >= 'A' && a <= 'Z') a = static_cast<unsigned char>(a - 'A' + 'a');
    if (b >= 'A' && b <= 'Z') b = static_cast<unsigned char>(b - 'A' + 'a');
    if (a != b) return false;
  }
  return true;
}

ofsn_status_t encodeMutationReceiptLocal(const Json& value, MutationReceiptEncoder encoder,
    const Limits& limits, ofstd::ByteStorage* output) noexcept {
  if (!output) return OFSN_ERR_NULL_PTR;
  if (!encoder) return OFSN_ERR_INVALID_ARG;
  return boundary([&]() -> ofsn_status_t {
    // 调用方显式选择唯一 DSL 类型的 descriptor；先完整编码并核验容量，再允许事务或 DML 开始。
    const ofstd::JsonBudget budget{static_cast<std::uint64_t>(limits.maxResultBytes),
        static_cast<std::uint64_t>(limits.maxValueBytes), 64, 65'536};
    std::uint64_t requiredLength = 0;
    auto status = encoder(value, nullptr, 0, &requiredLength, budget);
    if (status != OFSN_OK) return status;
    if (requiredLength > static_cast<std::uint64_t>(limits.maxResultBytes)
        || requiredLength > static_cast<std::uint64_t>(std::numeric_limits<std::size_t>::max()))
      return OFSN_ERR_RESOURCE_EXHAUSTED;
    ofstd::ByteStorage bytes;
    bytes.resize(static_cast<std::size_t>(requiredLength));
    std::uint64_t encodedLength = 0;
    status = encoder(value, bytes.empty() ? nullptr : bytes.data(), requiredLength, &encodedLength, budget);
    if (status != OFSN_OK) return status;
    if (encodedLength != requiredLength) return OFSN_ERR_INTERNAL;
    *output = std::move(bytes);
    return OFSN_OK;
  });
}

void publishReceipt(const ofstd::ByteStorage& receipt, std::uint8_t* output,
    std::uint64_t* length) noexcept {
  if (!receipt.empty()) std::copy(receipt.begin(), receipt.end(), output);
  *length = static_cast<std::uint64_t>(receipt.size());
}

ofsn_status_t runTransaction(ofsn_database_session_t& session, const Deadline& deadline,
    const char* operation) noexcept {
  return runSessionTransaction(session, deadline, operation);
}

ofsn_status_t verifyRepositoryMutationPhysicalSafety(ofsn_database_session_t& session, const Deadline& deadline,
    NativeBusyDeadline& busy, const runtime::DatabaseOperationTarget& target, bool forInsert) noexcept {
  if (!target.table || !session.connection || !session.connection->is_connected()) return OFSN_ERR_PERMISSION_DENIED;
  if (deadlineExpired(deadline)) return OFSN_ERR_TIMEOUT;

  std::vector<std::string> mainTables;
  std::uint64_t tableListRows = 0, foreignKeyRows = 0, schemaBytes = 0;
  bool targetTableSeen = false;
  SqliteLengthLimitGuard valueLimit(session.db, session.limits.maxValueBytes);
  if (!valueLimit.ready()) return OFSN_ERR_NOT_SUPPORTED;
  ofsn_status_t pragmaStatus = OFSN_ERR_INTERNAL;
  try {
    pragmaStatus = [&]() -> ofsn_status_t {
    {
      Authorizer authorizer(session, SqlRole::repositoryMutationMetadata, &target);
      try {
        soci::statement statement(*session.connection);
        statement.alloc();
        statement.prepare("PRAGMA main.table_list");
        soci::row row;
        statement.exchange(soci::into(row));
        statement.define_and_bind();
        if (deadlineExpired(deadline)) return OFSN_ERR_TIMEOUT;
        busy.reset();
        statement.execute();
        while (statement.fetch()) {
          if (row.size() != 6) return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
          if (tableListRows >= static_cast<std::uint64_t>(session.limits.maxRows))
            return OFSN_ERR_RESOURCE_EXHAUSTED;
          ++tableListRows;
          const auto schema = row.get<std::string>(0);
          const auto name = row.get<std::string>(1);
          const auto type = row.get<std::string>(2);
          if (schema.size() > static_cast<std::size_t>(session.limits.maxValueBytes)
              || name.size() > static_cast<std::size_t>(session.limits.maxValueBytes)
              || type.size() > static_cast<std::size_t>(session.limits.maxValueBytes))
            return OFSN_ERR_RESOURCE_EXHAUSTED;
          const auto rowBytes = static_cast<std::uint64_t>(schema.size())
              + static_cast<std::uint64_t>(name.size()) + static_cast<std::uint64_t>(type.size());
          if (rowBytes > kMaxPhysicalSchemaMetadataBytes - schemaBytes)
            return OFSN_ERR_RESOURCE_EXHAUSTED;
          schemaBytes += rowBytes;
          if (forInsert && schema == "main" && name == target.table->physicalName) {
            if (type != "table") return OFSN_ERR_NOT_SUPPORTED;
            targetTableSeen = true;
          }
          if (schema != "main" || type == "view") continue;
          if (mainTables.size() >= static_cast<std::size_t>(session.limits.maxRows))
            return OFSN_ERR_RESOURCE_EXHAUSTED;
          if (name.empty()) return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
          try { (void)quoteRepositorySqliteIdentifier(name); }
          catch (...) { return OFSN_ERR_NOT_SUPPORTED; }
          mainTables.push_back(name);
          if (deadlineExpired(deadline)) return OFSN_ERR_TIMEOUT;
        }
        if (authorizer.policy().denied || authorizer.policy().callbackFailure != OFSN_OK)
          return mutationSqlStatus(authorizer.policy(), busy, deadline);
        if (busy.timedOut() || deadlineExpired(deadline)) return OFSN_ERR_TIMEOUT;
      } catch (const soci::sqlite3_soci_error& error) {
        return mutationSqlStatus(error, authorizer.policy(), busy, deadline);
      } catch (const std::bad_alloc&) {
        return OFSN_ERR_RESOURCE_EXHAUSTED;
      } catch (...) {
        return mutationSqlStatus(authorizer.policy(), busy, deadline);
      }
    }

    if (forInsert && !targetTableSeen) return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
    for (const auto& tableName : mainTables) {
      if (deadlineExpired(deadline)) return OFSN_ERR_TIMEOUT;
      const auto sql = std::string("PRAGMA main.foreign_key_list(")
          + quoteRepositorySqliteIdentifier(tableName) + ")";
      if (sql.size() > static_cast<std::size_t>(session.limits.maxSqlBytes)) return OFSN_ERR_RESOURCE_EXHAUSTED;
      Authorizer authorizer(session, SqlRole::repositoryMutationMetadata, &target);
      authorizer.policy().metadataTable = tableName;
      try {
        soci::statement statement(*session.connection);
        statement.alloc();
        statement.prepare(sql);
        soci::row row;
        statement.exchange(soci::into(row));
        statement.define_and_bind();
        if (deadlineExpired(deadline)) return OFSN_ERR_TIMEOUT;
        busy.reset();
        statement.execute();
        while (statement.fetch()) {
          if (row.size() != 8) return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
          if (foreignKeyRows >= static_cast<std::uint64_t>(session.limits.maxRows))
            return OFSN_ERR_RESOURCE_EXHAUSTED;
          ++foreignKeyRows;
          std::string referencedTable;
          for (std::size_t column = 2; column < row.size(); ++column) {
            if (row.get_indicator(column) != soci::i_ok) continue;
            const auto value = row.get<std::string>(column);
            if (value.size() > static_cast<std::size_t>(session.limits.maxValueBytes)
                || value.size() > kMaxPhysicalSchemaMetadataBytes - schemaBytes)
              return OFSN_ERR_RESOURCE_EXHAUSTED;
            schemaBytes += static_cast<std::uint64_t>(value.size());
            if (column == 2) referencedTable = value;
          }
          if (referencedTable.empty()) return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
          if (forInsert && equalAsciiInsensitive(tableName, target.table->physicalName))
            return OFSN_ERR_NOT_SUPPORTED;
          if (equalAsciiInsensitive(referencedTable, target.table->physicalName)) return OFSN_ERR_NOT_SUPPORTED;
          if (deadlineExpired(deadline)) return OFSN_ERR_TIMEOUT;
        }
        if (authorizer.policy().denied || authorizer.policy().callbackFailure != OFSN_OK)
          return mutationSqlStatus(authorizer.policy(), busy, deadline);
        if (busy.timedOut() || deadlineExpired(deadline)) return OFSN_ERR_TIMEOUT;
      } catch (const soci::sqlite3_soci_error& error) {
        return mutationSqlStatus(error, authorizer.policy(), busy, deadline);
      } catch (const std::bad_alloc&) {
        return OFSN_ERR_RESOURCE_EXHAUSTED;
      } catch (...) {
        return mutationSqlStatus(authorizer.policy(), busy, deadline);
      }
    }
    return OFSN_OK;
    }();
  } catch (const std::bad_alloc&) {
    pragmaStatus = OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (...) {
    pragmaStatus = OFSN_ERR_INTERNAL;
  }
  if (!valueLimit.restore()) return OFSN_ERR_NOT_SUPPORTED;
  if (pragmaStatus != OFSN_OK) return pragmaStatus;

  const std::vector<runtime::DatabaseValueDefinition> definitions{
      runtime::DatabaseValueDefinition{"tableName", runtime::DatabaseValueTag::Text, false,
          static_cast<std::uint64_t>(session.limits.maxValueBytes)}};
  const std::vector<std::string> bindingNames{"p0"};
  const auto values = Json::object({{"tableName", textDatabaseValue(target.table->physicalName)}});
  RepositoryParameterBindings bindings;
  auto status = bindings.initialize(definitions, values, session.limits, bindingNames);
  if (status != OFSN_OK) return status;
  static constexpr std::string_view triggerSql =
      "SELECT 1 FROM main.sqlite_master WHERE type='trigger' AND tbl_name COLLATE NOCASE=:p0 "
      "UNION ALL SELECT 1 FROM temp.sqlite_master WHERE type='trigger' AND tbl_name COLLATE NOCASE=:p0 LIMIT 1";
  if (triggerSql.size() > static_cast<std::size_t>(session.limits.maxSqlBytes))
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  Authorizer catalogAuthorizer(session, SqlRole::repositoryMutationMetadata, &target);
  catalogAuthorizer.policy().allowCatalogRead = true;
  try {
    soci::statement statement(*session.connection);
    statement.alloc();
    statement.prepare(std::string(triggerSql));
    bindings.exchange(statement, *session.connection);
    long long triggerFound = 0;
    statement.exchange(soci::into(triggerFound));
    statement.define_and_bind();
    if (deadlineExpired(deadline)) return OFSN_ERR_TIMEOUT;
    busy.reset();
    statement.execute();
    const bool found = statement.fetch();
    if (catalogAuthorizer.policy().denied || catalogAuthorizer.policy().callbackFailure != OFSN_OK)
      return mutationSqlStatus(catalogAuthorizer.policy(), busy, deadline);
    if (!catalogAuthorizer.policy().sawSelect || !catalogAuthorizer.policy().sawRead)
      return OFSN_ERR_PERMISSION_DENIED;
    if (found) return OFSN_ERR_NOT_SUPPORTED;
    return busy.timedOut() || deadlineExpired(deadline) ? OFSN_ERR_TIMEOUT : OFSN_OK;
  } catch (const soci::sqlite3_soci_error& error) {
    return mutationSqlStatus(error, catalogAuthorizer.policy(), busy, deadline);
  } catch (const std::bad_alloc&) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (...) {
    return mutationSqlStatus(catalogAuthorizer.policy(), busy, deadline);
  }
}

// true 表示回滚已由正式 transaction receipt helper 确认；其余路径须按 UNKNOWN 处理。
bool rollbackOwnedTransaction(ofsn_database_session_t& session, const Deadline& deadline) noexcept {
  if (session.invalid || !session.transaction) {
    session.invalid = true;
    return false;
  }
  const auto status = runTransaction(session, deadline, "rollback");
  if (status != OFSN_OK || session.invalid || session.transaction) {
    session.invalid = true;
    return false;
  }
  return true;
}

ofsn_status_t publishUnknown(ofsn_database_session_t& session, const ofstd::ByteStorage& unknown,
    std::uint8_t* output, std::uint64_t* length) noexcept {
  session.invalid = true;
  publishReceipt(unknown, output, length);
  return OFSN_OK;
}

bool isAbortableSqliteConstraint(int result, int extendedResult) noexcept {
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

bool isRetryableSqliteLock(const RepositoryMutationExecution& execution) noexcept {
  const auto code = execution.sqliteResult & 0xff;
  return code == SQLITE_BUSY || code == SQLITE_LOCKED;
}

bool sqliteTransactionStillActive(ofsn_database_session_t& session) noexcept {
  // session.db 是打开时从同一 SOCI backend 借用的句柄；这里仅读取事务状态。
  return session.db && sqlite3_get_autocommit(session.db) == 0;
}

struct RepositoryRemoveSqlContext final {
  const std::vector<const runtime::DatabaseField*>* orderedKeyFields = nullptr;
  const std::string* sql = nullptr;
  const RepositoryParameterBindings* bindings = nullptr;
};

ofsn_status_t executeRepositoryRemoveDml(ofsn_database_session_t& session, const Deadline& deadline,
    const runtime::DatabaseOperationTarget& target, NativeBusyDeadline& busy, void* opaque,
    RepositoryMutationExecution* execution) noexcept {
  if (!opaque || !execution) return OFSN_ERR_NULL_PTR;
  const auto& context = *static_cast<const RepositoryRemoveSqlContext*>(opaque);
  if (!context.orderedKeyFields || !context.sql || !context.bindings) return OFSN_ERR_INVALID_ARG;
  auto status = verifyRepositoryMutationPhysicalSafety(session, deadline, busy, target, false);
  if (status != OFSN_OK) return status;
  status = verifyRepositoryPrimaryKeySchema(session, deadline, busy, target, *context.orderedKeyFields);
  if (status != OFSN_OK) return status;
  if (deadlineExpired(deadline)) return OFSN_ERR_TIMEOUT;

  Authorizer authorizer(session, SqlRole::repositoryRemoveDml, &target);
  if (&authorizer.policy() != &session.policy || authorizer.policy().target != &target)
    return OFSN_ERR_PERMISSION_DENIED;
  try {
    soci::statement statement(*session.connection);
    statement.alloc();
    statement.prepare(*context.sql);
    if (!authorizer.policy().sawDelete || !authorizer.policy().sawRead) return OFSN_ERR_PERMISSION_DENIED;
    context.bindings->exchange(statement, *session.connection);
    statement.define_and_bind();
    if (deadlineExpired(deadline)) return OFSN_ERR_TIMEOUT;
    busy.reset();
    execution->executeAttempted = true;
    statement.execute(true);
    execution->affectedRows = statement.get_affected_rows();
    if (authorizer.policy().denied || authorizer.policy().callbackFailure != OFSN_OK)
      return mutationSqlStatus(authorizer.policy(), busy, deadline);
    return busy.timedOut() || deadlineExpired(deadline) ? OFSN_ERR_TIMEOUT : OFSN_OK;
  } catch (const soci::sqlite3_soci_error& error) {
    execution->sqliteResult = error.result();
    execution->sqliteExtendedResult = error.extended_result();
    return mutationSqlStatus(error, authorizer.policy(), busy, deadline);
  } catch (const std::bad_alloc&) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (...) {
    return mutationSqlStatus(authorizer.policy(), busy, deadline);
  }
}


}  // namespace

namespace repository_mutation_internal {
ofsn_status_t sqlStatus(const SqlPolicy& policy, const NativeBusyDeadline& busy,
    const Deadline& deadline) noexcept {
  return mutationSqlStatus(policy, busy, deadline);
}

ofsn_status_t sqlStatus(int resultCode, const SqlPolicy& policy, const NativeBusyDeadline& busy,
    const Deadline& deadline) noexcept {
  return mutationSqlStatus(resultCode, policy, busy, deadline);
}

ofsn_status_t encodeReceipt(const Json& value, CanonicalJsonValueEncoder encoder,
    const Limits& limits, ofstd::ByteStorage* output) noexcept {
  return encodeMutationReceiptLocal(value, encoder, limits, output);
}

ofsn_status_t verifyPhysicalSafety(ofsn_database_session_t& session, const Deadline& deadline,
    NativeBusyDeadline& busy, const runtime::DatabaseOperationTarget& target, bool forInsert) noexcept {
  return verifyRepositoryMutationPhysicalSafety(session, deadline, busy, target, forInsert);
}
}  // namespace repository_mutation_internal

ofsn_status_t runRepositoryMutationSql(ofsn_database_session_t& session, const Deadline& deadline,
    const runtime::DatabaseOperationTarget& target, const RepositoryMutationReceipts& receipts,
    RepositoryMutationSqlOperation operation, void* operationContext, ofsn_status_t incompleteRowsStatus,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* length) noexcept {
  if (!length || (!output && capacity)) return OFSN_ERR_NULL_PTR;
  *length = 0;
  return boundary([&]() -> ofsn_status_t {
    if (!session.connection || !session.connection->is_connected() || session.invalid
        || session.disposed || session.disposing) return OFSN_ERR_NOT_INITIALIZED;
    if (!session.writable || !target.database.writable) return OFSN_ERR_PERMISSION_DENIED;
    if (!target.entity || !target.table || !target.database.catalog || !operation
        || incompleteRowsStatus == OFSN_OK
        || receipts.committed.empty() || receipts.uncommitted.empty()
        || receipts.unknown.empty()) return OFSN_ERR_INVALID_ARG;
    if (deadlineExpired(deadline)) return OFSN_ERR_TIMEOUT;

    const auto requiredCapacity = static_cast<std::uint64_t>((std::max)({receipts.committed.size(),
        receipts.uncommitted.size(), receipts.unknown.size()}));
    if (capacity < requiredCapacity) {
      *length = requiredCapacity;
      return OFSN_ERR_BUFFER_TOO_SMALL;
    }

    const auto schemaStatus = validateSessionSchemaVersion(session, deadline);
    if (schemaStatus != OFSN_OK) return schemaStatus;

    const bool callerOwnsTransaction = session.transaction;
    if (!callerOwnsTransaction) {
      const auto beginStatus = runTransaction(session, deadline, "begin");
      if (beginStatus != OFSN_OK) return beginStatus;
      if (session.invalid || !session.transaction)
        return deadlineExpired(deadline) ? OFSN_ERR_TIMEOUT : OFSN_ERR_INTERNAL;
    }
    const auto failBeforeDml = [&](ofsn_status_t failure) -> ofsn_status_t {
      if (!callerOwnsTransaction) (void)rollbackOwnedTransaction(session, deadline);
      return failure;
    };

    NativeBusyDeadline busy(session, deadline);
    if (!busy.ready()) return failBeforeDml(OFSN_ERR_NOT_INITIALIZED);
    ActiveDeadline activeDeadline(session, deadline);
    for (;;) {
      if (deadlineExpired(deadline)) return failBeforeDml(OFSN_ERR_TIMEOUT);
      RepositoryMutationExecution execution;
      const auto operationStatus = operation(session, deadline, target, busy, operationContext, &execution);
      if (operationStatus != OFSN_OK) {
        if (!execution.executeAttempted) return failBeforeDml(operationStatus);
        if (callerOwnsTransaction && session.transaction && operationStatus == OFSN_ERR_BUSY
            && isRetryableSqliteLock(execution) && sqliteTransactionStillActive(session)) return operationStatus;
        if (callerOwnsTransaction && session.transaction && operationStatus == OFSN_ERR_INVALID_ARG
            && isAbortableSqliteConstraint(execution.sqliteResult, execution.sqliteExtendedResult)
            && sqliteTransactionStillActive(session)) return operationStatus;
        if (!callerOwnsTransaction && operationStatus == OFSN_ERR_BUSY
            && isRetryableSqliteLock(execution) && session.transaction && !session.invalid) {
          if (!rollbackOwnedTransaction(session, deadline))
            return publishUnknown(session, receipts.unknown, output, length);
          if (deadlineExpired(deadline) || busy.waitOne() == 0) return OFSN_ERR_TIMEOUT;
          busy.reset();
          const auto beginStatus = runTransaction(session, deadline, "begin");
          if (beginStatus != OFSN_OK) return beginStatus;
          if (session.invalid || !session.transaction) return OFSN_ERR_INTERNAL;
          continue;
        }
        if (!callerOwnsTransaction && rollbackOwnedTransaction(session, deadline)) return operationStatus;
        return publishUnknown(session, receipts.unknown, output, length);
      }
      if (!execution.executeAttempted) return failBeforeDml(OFSN_ERR_INTERNAL);
      if (execution.affectedRows < 0) {
        if (!callerOwnsTransaction && rollbackOwnedTransaction(session, deadline)) return OFSN_ERR_NOT_SUPPORTED;
        return publishUnknown(session, receipts.unknown, output, length);
      }
      if (execution.affectedRows < 1) {
        if (!callerOwnsTransaction && !rollbackOwnedTransaction(session, deadline))
          return publishUnknown(session, receipts.unknown, output, length);
        if (deadlineExpired(deadline)) return OFSN_ERR_TIMEOUT;
        return incompleteRowsStatus;
      }
      if (execution.affectedRows > 1) {
        if (!callerOwnsTransaction && rollbackOwnedTransaction(session, deadline))
          return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
        return publishUnknown(session, receipts.unknown, output, length);
      }
      if (deadlineExpired(deadline)) {
        if (!callerOwnsTransaction && rollbackOwnedTransaction(session, deadline)) return OFSN_ERR_TIMEOUT;
        return publishUnknown(session, receipts.unknown, output, length);
      }
      if (callerOwnsTransaction) {
        publishReceipt(receipts.uncommitted, output, length);
        return OFSN_OK;
      }

      const auto commitStatus = runTransaction(session, deadline, "commit");
      if (session.invalid) return publishUnknown(session, receipts.unknown, output, length);
      if (commitStatus == OFSN_OK && !session.transaction) {
        publishReceipt(receipts.committed, output, length);
        return OFSN_OK;
      }
      if (commitStatus != OFSN_OK && session.transaction && rollbackOwnedTransaction(session, deadline))
        return commitStatus;
      return publishUnknown(session, receipts.unknown, output, length);
    }
  });
}

ofsn_status_t runRepositoryRemoveSql(ofsn_database_session_t& session, const Deadline& deadline,
    const runtime::DatabaseOperationTarget& target, const Json& entityId,
    std::uint8_t* output, std::uint64_t capacity,
    std::uint64_t* length) noexcept {
  if (session.backend == runtime::DatabaseBackendKind::MariaDb) {
    return runMariaDbRepositoryRemoveSql(session, deadline, target, entityId, output, capacity, length);
  }
  if (!length || (!output && capacity)) return OFSN_ERR_NULL_PTR;
  *length = 0;
  return boundary([&]() -> ofsn_status_t {
    if (!session.connection || !session.connection->is_connected() || session.invalid
        || session.disposed || session.disposing) return OFSN_ERR_NOT_INITIALIZED;
    if (!session.writable || !target.database.writable) return OFSN_ERR_PERMISSION_DENIED;
    if (!target.entity || !target.table || !target.database.catalog) return OFSN_ERR_PERMISSION_DENIED;
    if (deadlineExpired(deadline)) return OFSN_ERR_TIMEOUT;

    const auto keyCount = target.entity->primaryKey.size();
    if (keyCount == 0 || keyCount > static_cast<std::size_t>(session.limits.maxParameters)
        || target.table->primaryKey.size() != keyCount || target.keyFields.size() != keyCount)
      return OFSN_ERR_NOT_SUPPORTED;

    const auto* key = findMember(entityId, "key");
    if (entityId.kind != Json::Kind::object || entityId.members.size() != 1 || !key
        || key->kind != Json::Kind::object || key->members.size() != keyCount) return OFSN_ERR_INVALID_ARG;

    std::vector<const runtime::DatabaseField*> orderedKeyFields;
    std::vector<std::string> bindingNames;
    std::vector<runtime::DatabaseValueDefinition> keyDefinitions;
    orderedKeyFields.reserve(keyCount);
    bindingNames.reserve(keyCount);
    keyDefinitions.reserve(keyCount);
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
      if (keyField->nullable) return OFSN_ERR_PERMISSION_DENIED;
      if (!findMember(*key, keyField->id)) return OFSN_ERR_INVALID_ARG;
      orderedKeyFields.push_back(keyField);
      bindingNames.push_back("p" + std::to_string(i));
      keyDefinitions.push_back(runtime::DatabaseValueDefinition{keyField->id, keyField->tag, false,
          static_cast<std::uint64_t>(session.limits.maxValueBytes)});
    }

    RepositoryParameterBindings bindings;
    auto status = bindings.initialize(keyDefinitions, *key, session.limits, bindingNames);
    if (status != OFSN_OK) return status;

    std::string sql = "DELETE FROM " + quoteRepositorySqliteIdentifier(target.table->physicalName);
    status = appendRepositoryPrimaryKeyPredicate(target, orderedKeyFields, bindingNames, &sql);
    if (status != OFSN_OK) return status;
    if (sql.size() > static_cast<std::uint64_t>(session.limits.maxSqlBytes))
      return OFSN_ERR_RESOURCE_EXHAUSTED;

    const Json oneAffectedRow = Json::unsignedInteger(1);
    const Json noAffectedRows;
    ofstd::ByteStorage committedReceipt, uncommittedReceipt, unknownReceipt;
    status = encodeMutationReceiptLocal(repository_mutation_internal::entityMutationReceipt(
        kOutcomeCompleted, kCommitCommitted, oneAffectedRow, entityId),
        generatedCanonicalEncodeEntityMutationResult, session.limits, &committedReceipt);
    if (status != OFSN_OK) return status;
    status = encodeMutationReceiptLocal(repository_mutation_internal::entityMutationReceipt(
        kOutcomeCompleted, kCommitUncommitted, oneAffectedRow, entityId),
        generatedCanonicalEncodeEntityMutationResult, session.limits, &uncommittedReceipt);
    if (status != OFSN_OK) return status;
    status = encodeMutationReceiptLocal(repository_mutation_internal::entityMutationReceipt(
        kOutcomeUnknown, kCommitUnknown, noAffectedRows, Json{}),
        generatedCanonicalEncodeEntityMutationResult, session.limits, &unknownReceipt);
    if (status != OFSN_OK) return status;
    RepositoryMutationReceipts receipts{std::move(committedReceipt), std::move(uncommittedReceipt),
        std::move(unknownReceipt)};
    RepositoryRemoveSqlContext context{&orderedKeyFields, &sql, &bindings};
    return runRepositoryMutationSql(session, deadline, target, receipts, executeRepositoryRemoveDml,
        &context, OFSN_DATABASE_ERR_NOT_FOUND, output, capacity, length);
  });
}

}  // namespace ofsl::database
