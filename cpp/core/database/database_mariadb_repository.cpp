// @aiep ofsl-plan-0007-database-sqlite-mysql-unified-api#feature/db-session
// 通过原版 SOCI soci_mysql 实现 MariaDB 仓储 find/insert/update/remove，与 SQLite 后端保持相同安全与回执语义。
#include "database_mariadb_repository.hpp"
#include "database_mariadb_native.hpp"
#include "database_repository_mutation_internal.hpp"
#include "../../runtime/ofsn_utf8.h"

#include <algorithm>
#include <cmath>
#include <limits>
#include <memory>
#include <new>
#include <set>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#if defined(OFSL_DATABASE_ENABLE_MARIADB) && !defined(__EMSCRIPTEN__)
#include <soci/blob.h>
#include <soci/blob-exchange.h>
#include <soci/mysql/soci-mysql.h>
#include <soci/statement.h>
#endif

namespace ofsl::database {
namespace {

#if defined(OFSL_DATABASE_ENABLE_MARIADB) && !defined(__EMSCRIPTEN__)
using repository_mutation_internal::encodeReceipt;
using repository_mutation_internal::entityMutationReceipt;
using repository_mutation_internal::findMember;

constexpr std::int32_t kOutcomeCompleted = 1;
constexpr std::int32_t kOutcomeUnknown = 2;
constexpr std::int32_t kCommitUncommitted = 1;
constexpr std::int32_t kCommitCommitted = 2;
constexpr std::int32_t kCommitUnknown = 3;

struct MariaDbOutputField final {
  const runtime::DatabaseField* field = nullptr;
  const runtime::DatabaseColumn* column = nullptr;
  soci::indicator indicator = soci::i_null;
  std::int64_t integer = 0;
  std::uint64_t unsignedInteger = 0;
  double real = 0;
  std::string text;
  ofstd::ByteStorage bytes;
  std::unique_ptr<soci::blob> blob;
};

bool supportedMariaDbTag(runtime::DatabaseValueTag tag) noexcept {
  return tag == runtime::DatabaseValueTag::Bool || tag == runtime::DatabaseValueTag::Int64
      || tag == runtime::DatabaseValueTag::UInt64 || tag == runtime::DatabaseValueTag::Float64
      || repositoryIsTextTag(tag) || tag == runtime::DatabaseValueTag::Bytes;
}

Json makeMariaDbValue(runtime::DatabaseValueTag tag, const MariaDbOutputField& out) {
  Json boolValue, int64Value, uint64Value, float64Value, textValue, bytesValue,
      decimalValue, dateValue, utcDateTimeValue;
  if (out.indicator == soci::i_null) {
    if (!out.field->nullable) throw std::invalid_argument("non-nullable MariaDB field is NULL");
    tag = runtime::DatabaseValueTag::Null;
  } else if (tag == runtime::DatabaseValueTag::Bool) {
    if (out.integer != 0 && out.integer != 1) throw std::invalid_argument("MariaDB BOOL must be 0 or 1");
    boolValue = Json::boolean(out.integer != 0);
  } else if (tag == runtime::DatabaseValueTag::Int64) {
    int64Value = Json::signedInteger(out.integer);
  } else if (tag == runtime::DatabaseValueTag::UInt64) {
    uint64Value = Json::unsignedInteger(out.unsignedInteger);
  } else if (tag == runtime::DatabaseValueTag::Float64) {
    if (!std::isfinite(out.real)) throw std::invalid_argument("MariaDB DOUBLE is not finite");
    float64Value = Json::number(out.real);
  } else if (tag == runtime::DatabaseValueTag::Text) {
    textValue = Json::string(out.text);
  } else if (tag == runtime::DatabaseValueTag::DecimalText) {
    decimalValue = Json::string(out.text);
  } else if (tag == runtime::DatabaseValueTag::Date) {
    dateValue = Json::string(out.text);
  } else if (tag == runtime::DatabaseValueTag::UtcDateTime) {
    utcDateTimeValue = Json::string(out.text);
  } else if (tag == runtime::DatabaseValueTag::Bytes) {
    bytesValue = Json::bytes(out.bytes);
  }
  return Json::object({
      {"boolValue", std::move(boolValue)}, {"bytesValue", std::move(bytesValue)},
      {"dateValue", std::move(dateValue)}, {"decimalValue", std::move(decimalValue)},
      {"float64Value", std::move(float64Value)}, {"int64Value", std::move(int64Value)},
      {"tag", Json::signedInteger(static_cast<std::int64_t>(tag))}, {"textValue", std::move(textValue)},
      {"uint64Value", std::move(uint64Value)}, {"utcDateTimeValue", std::move(utcDateTimeValue)}});
}

ofsn_status_t appendMariaDbPrimaryKeyWhere(const runtime::DatabaseOperationTarget& target,
    const std::vector<const runtime::DatabaseField*>& keyFields,
    const std::vector<std::string>& bindingNames, std::string* sql) {
  if (!sql || !target.table || keyFields.empty() || keyFields.size() != bindingNames.size()) {
    return OFSN_ERR_INVALID_ARG;
  }
  sql->append(" WHERE ");
  for (std::size_t i = 0; i < keyFields.size(); ++i) {
    const auto* col = runtime::databaseColumn(*target.table, keyFields[i]->columnId);
    if (!col || !repositoryValidBindingName(bindingNames[i])) return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
    if (i) sql->append(" AND ");
    sql->append(quoteMariaDbIdentifier(col->physicalName));
    sql->append(" = :");
    sql->append(bindingNames[i]);
  }
  return OFSN_OK;
}

void publishReceiptBytes(const ofstd::ByteStorage& receipt, std::uint8_t* output,
    std::uint64_t* length) noexcept {
  if (!receipt.empty()) std::copy(receipt.begin(), receipt.end(), output);
  *length = static_cast<std::uint64_t>(receipt.size());
}

bool rollbackMariaDbOwnedTransaction(ofsn_database_session_t& session, const Deadline& deadline) noexcept {
  if (session.invalid || !session.transaction) {
    session.invalid = true;
    return false;
  }
  const auto status = runMariaDbTransaction(session, deadline, "rollback");
  if (status != OFSN_OK || session.invalid || session.transaction) {
    session.invalid = true;
    return false;
  }
  return true;
}

ofsn_status_t publishMariaDbUnknown(ofsn_database_session_t& session, const ofstd::ByteStorage& unknown,
    std::uint8_t* output, std::uint64_t* length) noexcept {
  session.invalid = true;
  publishReceiptBytes(unknown, output, length);
  return OFSN_OK;
}

ofsn_status_t runMariaDbMutation(ofsn_database_session_t& session, const Deadline& deadline,
    const runtime::DatabaseOperationTarget& target,
    const std::vector<const runtime::DatabaseField*>& orderedKeyFields,
    const std::string& sql, const RepositoryParameterBindings& bindings,
    const RepositoryMutationReceipts& receipts, bool checkForeignKeys,
    ofsn_status_t incompleteRowsStatus, std::uint8_t* output,
    std::uint64_t capacity, std::uint64_t* length) noexcept {
  if (!length || (!output && capacity)) return OFSN_ERR_NULL_PTR;
  *length = 0;
  return boundary([&]() -> ofsn_status_t {
    if (!session.connection || !session.mariadbHandle || session.invalid
        || session.disposed || session.disposing) return OFSN_ERR_NOT_INITIALIZED;
    if (!session.writable || !target.database.writable) return OFSN_ERR_PERMISSION_DENIED;
    if (deadlineExpired(deadline)) return OFSN_ERR_TIMEOUT;

    const auto requiredCapacity = static_cast<std::uint64_t>((std::max)({
        receipts.committed.size(), receipts.uncommitted.size(), receipts.unknown.size()}));
    if (capacity < requiredCapacity) {
      *length = requiredCapacity;
      return OFSN_ERR_BUFFER_TOO_SMALL;
    }

    const auto schemaStatus = validateSessionSchemaVersion(session, deadline);
    if (schemaStatus != OFSN_OK) return schemaStatus;

    const bool callerOwnsTransaction = session.transaction;
    if (!callerOwnsTransaction) {
      const auto beginStatus = runMariaDbTransaction(session, deadline, "begin");
      if (beginStatus != OFSN_OK) return beginStatus;
      if (session.invalid || !session.transaction) {
        return deadlineExpired(deadline) ? OFSN_ERR_TIMEOUT : OFSN_ERR_INTERNAL;
      }
    }
    const auto failBeforeDml = [&](ofsn_status_t failure) -> ofsn_status_t {
      if (!callerOwnsTransaction) (void)rollbackMariaDbOwnedTransaction(session, deadline);
      return failure;
    };

    const auto physicalStatus = verifyMariaDbPhysicalSchema(
        session, deadline, target, orderedKeyFields, true, checkForeignKeys);
    if (physicalStatus != OFSN_OK) return failBeforeDml(physicalStatus);
    if (sql.size() > static_cast<std::size_t>(session.limits.maxSqlBytes)) {
      return failBeforeDml(OFSN_ERR_RESOURCE_EXHAUSTED);
    }
    if (deadlineExpired(deadline)) return failBeforeDml(OFSN_ERR_TIMEOUT);

    bool executeAttempted = false;
    long long affectedRows = -1;
    unsigned int lastErrNum = 0;
    ofsn_status_t dmlStatus = OFSN_OK;
    try {
      soci::statement statement(*session.connection);
      statement.alloc();
      statement.prepare(sql);
      bindings.exchange(statement, *session.connection);
      statement.define_and_bind();
      if (deadlineExpired(deadline)) return failBeforeDml(OFSN_ERR_TIMEOUT);
      executeAttempted = true;
      statement.execute(true);
      affectedRows = statement.get_affected_rows();
    } catch (const soci::mysql_soci_error& error) {
      lastErrNum = static_cast<unsigned int>(error.get_backend_error_code());
      dmlStatus = mapMariaDbErrno(lastErrNum, deadline);
    } catch (const std::bad_alloc&) {
      dmlStatus = OFSN_ERR_RESOURCE_EXHAUSTED;
    } catch (...) {
      dmlStatus = deadlineExpired(deadline) ? OFSN_ERR_TIMEOUT : OFSN_ERR_INTERNAL;
    }

    if (dmlStatus != OFSN_OK) {
      if (!executeAttempted) return failBeforeDml(dmlStatus);
      // 显式事务下约束冲突或锁等待超时且服务端事务仍存活，保留事务状态返回准确错误码。
      if (callerOwnsTransaction && session.transaction && mariadbTransactionStillActive(session)) {
        if ((dmlStatus == OFSN_ERR_INVALID_ARG && isMariaDbAbortableConstraintErrno(lastErrNum))
            || (dmlStatus == OFSN_ERR_BUSY && isMariaDbRetryableLockErrno(lastErrNum))) {
          return dmlStatus;
        }
      }
      if (!callerOwnsTransaction && rollbackMariaDbOwnedTransaction(session, deadline)) return dmlStatus;
      return publishMariaDbUnknown(session, receipts.unknown, output, length);
    }

    if (affectedRows < 0) {
      if (!callerOwnsTransaction && rollbackMariaDbOwnedTransaction(session, deadline)) {
        return OFSN_ERR_NOT_SUPPORTED;
      }
      return publishMariaDbUnknown(session, receipts.unknown, output, length);
    }
    if (affectedRows < 1) {
      if (!callerOwnsTransaction && !rollbackMariaDbOwnedTransaction(session, deadline)) {
        return publishMariaDbUnknown(session, receipts.unknown, output, length);
      }
      return deadlineExpired(deadline) ? OFSN_ERR_TIMEOUT : incompleteRowsStatus;
    }
    if (affectedRows > 1) {
      if (!callerOwnsTransaction && rollbackMariaDbOwnedTransaction(session, deadline)) {
        return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
      }
      return publishMariaDbUnknown(session, receipts.unknown, output, length);
    }
    if (deadlineExpired(deadline)) {
      if (!callerOwnsTransaction && rollbackMariaDbOwnedTransaction(session, deadline)) {
        return OFSN_ERR_TIMEOUT;
      }
      return publishMariaDbUnknown(session, receipts.unknown, output, length);
    }
    if (callerOwnsTransaction) {
      publishReceiptBytes(receipts.uncommitted, output, length);
      return OFSN_OK;
    }
    const auto commitStatus = runMariaDbTransaction(session, deadline, "commit");
    if (session.invalid) return publishMariaDbUnknown(session, receipts.unknown, output, length);
    if (commitStatus == OFSN_OK && !session.transaction) {
      publishReceiptBytes(receipts.committed, output, length);
      return OFSN_OK;
    }
    if (commitStatus != OFSN_OK && session.transaction
        && rollbackMariaDbOwnedTransaction(session, deadline)) {
      return commitStatus;
    }
    return publishMariaDbUnknown(session, receipts.unknown, output, length);
  });
}
#endif

}  // namespace

ofsn_status_t runMariaDbRepositoryFindSql(ofsn_database_session_t& session, const Deadline& deadline,
    const runtime::DatabaseOperationTarget& target, const Json& entityId,
    std::uint64_t maximumResultBytes, Json* entityRow) noexcept {
#if !defined(OFSL_DATABASE_ENABLE_MARIADB) || defined(__EMSCRIPTEN__)
  (void)session; (void)deadline; (void)target; (void)entityId; (void)maximumResultBytes; (void)entityRow;
  return OFSN_ERR_NOT_SUPPORTED;
#else
  return boundary([&]() -> ofsn_status_t {
    if (!entityRow) return OFSN_ERR_NULL_PTR;
    if (maximumResultBytes != static_cast<std::uint64_t>(session.limits.maxResultBytes)) return OFSN_ERR_INTERNAL;
    if (!session.connection || !session.mariadbHandle) return OFSN_ERR_NOT_INITIALIZED;
    if (!target.database.catalog || !target.entity || !target.table || target.entity->tableId != target.table->id) {
      return OFSN_ERR_INVALID_ARG;
    }
    if (deadlineExpired(deadline)) return OFSN_ERR_TIMEOUT;
    const auto keyCount = target.entity->primaryKey.size();
    if (keyCount == 0 || keyCount > static_cast<std::size_t>(session.limits.maxParameters)
        || target.table->primaryKey.size() != keyCount || target.keyFields.size() != keyCount) {
      return OFSN_ERR_NOT_SUPPORTED;
    }

    const auto* keyObject = repositoryFindMember(entityId, "key");
    if (entityId.kind != Json::Kind::object || entityId.members.size() != 1 || !keyObject
        || keyObject->kind != Json::Kind::object || keyObject->members.size() != keyCount) {
      return OFSN_ERR_INVALID_ARG;
    }

    std::vector<const runtime::DatabaseField*> orderedKeyFields;
    std::vector<runtime::DatabaseValueDefinition> keyDefinitions;
    std::vector<std::string> bindingNames;
    orderedKeyFields.reserve(keyCount);
    keyDefinitions.reserve(keyCount);
    bindingNames.reserve(keyCount);
    for (std::size_t i = 0; i < keyCount; ++i) {
      const auto& fieldId = target.entity->primaryKey[i];
      const auto* field = runtime::databaseField(*target.entity, fieldId);
      if (!field || target.keyFields[i] != field || field->nullable || !supportedMariaDbTag(field->tag)) {
        return OFSN_ERR_PERMISSION_DENIED;
      }
      const auto* col = runtime::databaseColumn(*target.table, field->columnId);
      if (!col || target.table->primaryKey[i] != col->id) return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
      if (!repositoryFindMember(*keyObject, fieldId)) return OFSN_ERR_INVALID_ARG;
      orderedKeyFields.push_back(field);
      const auto maxBytes = (repositoryIsTextTag(field->tag) || field->tag == runtime::DatabaseValueTag::Bytes)
          ? static_cast<std::uint64_t>(session.limits.maxValueBytes) : 0;
      keyDefinitions.push_back(runtime::DatabaseValueDefinition{fieldId, field->tag, false, maxBytes});
      bindingNames.push_back("p" + std::to_string(i));
    }

    if (target.fields.size() != target.entity->fields.size() || target.fields.empty()) {
      return OFSN_ERR_NOT_SUPPORTED;
    }
    std::set<std::string> seenFieldIds;
    std::vector<std::unique_ptr<MariaDbOutputField>> outputs;
    outputs.reserve(target.fields.size());
    for (const auto* field : target.fields) {
      if (!field || runtime::databaseField(*target.entity, field->id) != field
          || !seenFieldIds.insert(field->id).second || !supportedMariaDbTag(field->tag)) {
        return OFSN_ERR_PERMISSION_DENIED;
      }
      const auto* col = runtime::databaseColumn(*target.table, field->columnId);
      if (!col || col->tag != field->tag) return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
      outputs.push_back(std::make_unique<MariaDbOutputField>(MariaDbOutputField{field, col}));
    }

    RepositoryParameterBindings bindings;
    auto status = bindings.initialize(keyDefinitions, *keyObject, session.limits, bindingNames);
    if (status != OFSN_OK) return status;

    std::string sql = "SELECT ";
    for (std::size_t i = 0; i < outputs.size(); ++i) {
      if (i) sql += ", ";
      sql += quoteMariaDbIdentifier(outputs[i]->column->physicalName);
    }
    sql += " FROM " + quoteMariaDbIdentifier(target.table->physicalName);
    status = appendMariaDbPrimaryKeyWhere(target, orderedKeyFields, bindingNames, &sql);
    if (status != OFSN_OK) return status;
    sql += " LIMIT 2";
    if (sql.size() > static_cast<std::size_t>(session.limits.maxSqlBytes)) return OFSN_ERR_RESOURCE_EXHAUSTED;

    // 与 SQLite 对齐：无显式事务时使用只读池并开启内部只读快照事务包裹元数据校验与查询，消除 TOCTOU 窗口。
    ReadPoolLease readLease(session, deadline);
    if (readLease.status() != OFSN_OK) return readLease.status();
    auto& readConn = readLease.connection();
    const bool internalSnapshot = !session.transaction;
    if (internalSnapshot) {
      try {
        readConn.begin();
      } catch (const soci::mysql_soci_error& error) {
        return mapMariaDbErrno(static_cast<unsigned int>(error.get_backend_error_code()), deadline);
      } catch (...) {
        return deadlineExpired(deadline) ? OFSN_ERR_TIMEOUT : OFSN_ERR_INTERNAL;
      }
    }

    const auto runFindSnapshot = [&]() -> ofsn_status_t {
      auto stepStatus = validateSessionSchemaVersion(session, readConn, deadline);
      if (stepStatus != OFSN_OK) return stepStatus;
      stepStatus = verifyMariaDbPhysicalSchema(session, readConn, deadline, target, orderedKeyFields, false, false);
      if (stepStatus != OFSN_OK) return stepStatus;
      try {
        soci::statement statement(readConn);
        statement.alloc();
        statement.prepare(sql);
        bindings.exchange(statement, readConn);
        for (const auto& out : outputs) {
          if (out->field->tag == runtime::DatabaseValueTag::Float64) {
            statement.exchange(soci::into(out->real, out->indicator));
          } else if (repositoryIsTextTag(out->field->tag)) {
            statement.exchange(soci::into(out->text, out->indicator));
          } else if (out->field->tag == runtime::DatabaseValueTag::Bytes) {
            out->blob = std::make_unique<soci::blob>(readConn);
            statement.exchange(soci::into(*out->blob, out->indicator));
          } else {
            // UINT64 与 SQLite 一致经有符号 int64 读回并校验非负，避免负值绕回。
            statement.exchange(soci::into(out->integer, out->indicator));
          }
        }
        statement.define_and_bind();
        if (deadlineExpired(deadline)) return OFSN_ERR_TIMEOUT;
        statement.execute();
        const bool found = statement.fetch();
        if (!found) {
          *entityRow = Json{};
          return deadlineExpired(deadline) ? OFSN_ERR_TIMEOUT : OFSN_OK;
        }
        const auto maxValueBytes = static_cast<std::uint64_t>(session.limits.maxValueBytes);
        std::vector<std::pair<std::string, Json>> fieldValues;
        fieldValues.reserve(outputs.size());
        for (const auto& out : outputs) {
          if (out->indicator == soci::i_null) {
            if (!out->field->nullable) return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
          } else if (out->field->tag == runtime::DatabaseValueTag::Bool
              && out->integer != 0 && out->integer != 1) {
            return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
          } else if (out->field->tag == runtime::DatabaseValueTag::UInt64) {
            if (out->integer < 0) return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
            out->unsignedInteger = static_cast<std::uint64_t>(out->integer);
          } else if (repositoryIsTextTag(out->field->tag)) {
            if (out->text.size() > maxValueBytes) return OFSN_ERR_RESOURCE_EXHAUSTED;
            if (!runtime::is_valid_utf8(reinterpret_cast<const std::uint8_t*>(out->text.data()), out->text.size())) {
              return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
            }
          } else if (out->field->tag == runtime::DatabaseValueTag::Bytes) {
            const auto len = out->blob->get_len();
            if (len > maxValueBytes) return OFSN_ERR_RESOURCE_EXHAUSTED;
            ofstd::ByteStorage bytes(len);
            if (len != 0 && out->blob->read_from_start(bytes.data(), len) != len) return OFSN_ERR_INTERNAL;
            out->bytes = std::move(bytes);
          }
          fieldValues.emplace_back(out->field->id, makeMariaDbValue(out->field->tag, *out));
        }
        if (statement.fetch()) return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
        *entityRow = Json::object({{"fields", Json::object(std::move(fieldValues))}});
        return deadlineExpired(deadline) ? OFSN_ERR_TIMEOUT : OFSN_OK;
      } catch (const soci::mysql_soci_error& error) {
        return mapMariaDbErrno(static_cast<unsigned int>(error.get_backend_error_code()), deadline);
      } catch (const std::bad_alloc&) {
        return OFSN_ERR_RESOURCE_EXHAUSTED;
      } catch (...) {
        return deadlineExpired(deadline) ? OFSN_ERR_TIMEOUT : OFSN_ERR_INTERNAL;
      }
    };

    const auto findStatus = deadlineExpired(deadline) ? OFSN_ERR_TIMEOUT : runFindSnapshot();
    if (internalSnapshot) {
      auto failRollback = [&]() noexcept {
        if (!readLease.usingPool()) session.invalid = true;
        else { try { readConn.close(); } catch (...) {} }
      };
      try {
        readConn.rollback();
      } catch (const soci::mysql_soci_error& error) {
        failRollback();
        return mapMariaDbErrno(static_cast<unsigned int>(error.get_backend_error_code()), deadline);
      } catch (...) {
        failRollback();
        return deadlineExpired(deadline) ? OFSN_ERR_TIMEOUT : OFSN_ERR_INTERNAL;
      }
    }
    return findStatus;
  });
#endif
}

ofsn_status_t runMariaDbRepositoryInsertSql(ofsn_database_session_t& session, const Deadline& deadline,
    const runtime::DatabaseOperationTarget& target, const Json& record,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* length) noexcept {
#if !defined(OFSL_DATABASE_ENABLE_MARIADB) || defined(__EMSCRIPTEN__)
  (void)session; (void)deadline; (void)target; (void)record; (void)output; (void)capacity; (void)length;
  return OFSN_ERR_NOT_SUPPORTED;
#else
  if (!length || (!output && capacity)) return OFSN_ERR_NULL_PTR;
  *length = 0;
  return boundary([&]() -> ofsn_status_t {
    if (!target.database.catalog || !target.entity || !target.table || record.kind != Json::Kind::object
        || record.members.empty() || record.members.size() > static_cast<std::size_t>(session.limits.maxParameters)) {
      return OFSN_ERR_INVALID_ARG;
    }
    const auto keyCount = target.entity->primaryKey.size();
    if (keyCount == 0 || target.table->primaryKey.size() != keyCount || target.keyFields.size() != keyCount) {
      return OFSN_ERR_NOT_SUPPORTED;
    }
    if (!target.table->foreignKeys.empty()) return OFSN_ERR_NOT_SUPPORTED;

    std::vector<const runtime::DatabaseField*> keyFields;
    keyFields.reserve(keyCount);
    for (std::size_t i = 0; i < keyCount; ++i) {
      const auto* kf = target.keyFields[i];
      if (!kf || kf->id != target.entity->primaryKey[i] || kf->columnId != target.table->primaryKey[i]) {
        return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
      }
      if (kf->nullable || kf->generated || kf->readOnly) return OFSN_ERR_PERMISSION_DENIED;
      if (!findMember(record, kf->id)) return OFSN_ERR_INVALID_ARG;
      keyFields.push_back(kf);
    }

    std::vector<const runtime::DatabaseField*> fields;
    std::vector<runtime::DatabaseValueDefinition> definitions;
    std::vector<std::string> bindingNames;
    std::set<std::string_view> mappedColumns;
    for (const auto& ef : target.entity->fields) {
      const auto* col = runtime::databaseColumn(*target.table, ef.columnId);
      if (!col || ef.tag != col->tag || ef.nullable != col->nullable || ef.generated != col->generated
          || !mappedColumns.insert(ef.columnId).second) {
        return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
      }
      const auto* val = findMember(record, ef.id);
      if (!ef.nullable && !ef.generated && !ef.readOnly && !val) return OFSN_ERR_INVALID_ARG;
      if (!val) continue;
      if (ef.generated || ef.readOnly) return OFSN_ERR_PERMISSION_DENIED;
      fields.push_back(&ef);
      definitions.push_back(runtime::DatabaseValueDefinition{
          ef.id, ef.tag, ef.nullable, static_cast<std::uint64_t>(session.limits.maxValueBytes)});
      bindingNames.push_back("p" + std::to_string(bindingNames.size()));
    }
    if (mappedColumns.size() != target.table->columns.size() || fields.empty()) {
      return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
    }
    if (fields.size() != record.members.size() || fields.size() != target.fields.size()) {
      return OFSN_ERR_PERMISSION_DENIED;
    }
    for (const auto* authorized : target.fields) {
      if (!authorized || std::find(fields.begin(), fields.end(), authorized) == fields.end()) {
        return OFSN_ERR_PERMISSION_DENIED;
      }
    }

    RepositoryParameterBindings bindings;
    auto status = bindings.initialize(definitions, record, session.limits, bindingNames);
    if (status != OFSN_OK) return status;

    std::string sql = "INSERT INTO " + quoteMariaDbIdentifier(target.table->physicalName) + " (";
    for (std::size_t i = 0; i < fields.size(); ++i) {
      const auto* col = runtime::databaseColumn(*target.table, fields[i]->columnId);
      if (!col) return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
      if (i) sql += ", ";
      sql += quoteMariaDbIdentifier(col->physicalName);
    }
    sql += ") VALUES (";
    for (std::size_t i = 0; i < bindingNames.size(); ++i) {
      if (i) sql += ", ";
      sql += ":" + bindingNames[i];
    }
    sql += ")";

    std::vector<std::pair<std::string, Json>> keyValues;
    keyValues.reserve(keyFields.size());
    for (const auto* kf : keyFields) keyValues.emplace_back(kf->id, *findMember(record, kf->id));
    const auto id = Json::object({{"key", Json::object(std::move(keyValues))}});
    const Json one = Json::unsignedInteger(1), none;
    RepositoryMutationReceipts receipts;
    status = encodeReceipt(entityMutationReceipt(kOutcomeCompleted, kCommitCommitted, one, id),
        generatedCanonicalEncodeEntityMutationResult, session.limits, &receipts.committed);
    if (status != OFSN_OK) return status;
    status = encodeReceipt(entityMutationReceipt(kOutcomeCompleted, kCommitUncommitted, one, id),
        generatedCanonicalEncodeEntityMutationResult, session.limits, &receipts.uncommitted);
    if (status != OFSN_OK) return status;
    status = encodeReceipt(entityMutationReceipt(kOutcomeUnknown, kCommitUnknown, none, none),
        generatedCanonicalEncodeEntityMutationResult, session.limits, &receipts.unknown);
    if (status != OFSN_OK) return status;

    return runMariaDbMutation(session, deadline, target, keyFields, sql, bindings, receipts,
        true, OFSN_DATABASE_ERR_SCHEMA_MISMATCH, output, capacity, length);
  });
#endif
}

ofsn_status_t runMariaDbRepositoryUpdateSql(ofsn_database_session_t& session, const Deadline& deadline,
    const runtime::DatabaseOperationTarget& target, const Json& entityId, const Json& patch,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* length) noexcept {
#if !defined(OFSL_DATABASE_ENABLE_MARIADB) || defined(__EMSCRIPTEN__)
  (void)session; (void)deadline; (void)target; (void)entityId; (void)patch; (void)output; (void)capacity; (void)length;
  return OFSN_ERR_NOT_SUPPORTED;
#else
  if (!length || (!output && capacity)) return OFSN_ERR_NULL_PTR;
  *length = 0;
  return boundary([&]() -> ofsn_status_t {
    if (!target.database.catalog || !target.entity || !target.table || patch.kind != Json::Kind::object
        || patch.members.empty() || patch.members.size() >= static_cast<std::size_t>(session.limits.maxParameters)) {
      return OFSN_ERR_INVALID_ARG;
    }
    const auto keyCount = target.entity->primaryKey.size();
    const auto maxParams = static_cast<std::size_t>(session.limits.maxParameters);
    if (keyCount == 0 || keyCount > maxParams || target.table->primaryKey.size() != keyCount
        || target.keyFields.size() != keyCount) {
      return OFSN_ERR_NOT_SUPPORTED;
    }
    if (keyCount > maxParams - patch.members.size()) return OFSN_ERR_INVALID_ARG;
    const auto* key = findMember(entityId, "key");
    if (entityId.kind != Json::Kind::object || entityId.members.size() != 1 || !key
        || key->kind != Json::Kind::object || key->members.size() != keyCount) {
      return OFSN_ERR_INVALID_ARG;
    }

    std::vector<const runtime::DatabaseField*> fields, keyFields;
    std::vector<runtime::DatabaseValueDefinition> definitions;
    std::vector<std::string> bindingNames, keyBindingNames;
    std::vector<std::pair<std::string, Json>> values;

    for (std::size_t i = 0; i < keyCount; ++i) {
      const auto* kf = target.keyFields[i];
      if (!kf || kf->id != target.entity->primaryKey[i] || kf->columnId != target.table->primaryKey[i]) {
        return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
      }
      if (kf->nullable || kf->generated) return OFSN_ERR_PERMISSION_DENIED;
      if (!findMember(*key, kf->id)) return OFSN_ERR_INVALID_ARG;
      keyFields.push_back(kf);
      keyBindingNames.push_back("k" + std::to_string(i));
    }

    for (const auto& member : patch.members) {
      const auto* field = runtime::databaseField(*target.entity, member.first);
      if (!field) return OFSN_ERR_INVALID_ARG;
      if (field->generated || field->readOnly
          || std::find(target.entity->primaryKey.begin(), target.entity->primaryKey.end(), field->id)
              != target.entity->primaryKey.end()) return OFSN_ERR_PERMISSION_DENIED;
      fields.push_back(field);
      definitions.push_back(runtime::DatabaseValueDefinition{
          field->id, field->tag, field->nullable, static_cast<std::uint64_t>(session.limits.maxValueBytes)});
      bindingNames.push_back("u" + std::to_string(fields.size() - 1));
      values.emplace_back(member.first, member.second);
    }
    if (target.fields.size() != fields.size()) return OFSN_ERR_PERMISSION_DENIED;
    for (std::size_t i = 0; i < fields.size(); ++i) {
      if (target.fields[i] != fields[i]) return OFSN_ERR_PERMISSION_DENIED;
    }
    for (std::size_t i = 0; i < keyCount; ++i) {
      const auto* kf = keyFields[i];
      values.emplace_back(kf->id, *findMember(*key, kf->id));
      definitions.push_back(runtime::DatabaseValueDefinition{
          kf->id, kf->tag, false, static_cast<std::uint64_t>(session.limits.maxValueBytes)});
      bindingNames.push_back(keyBindingNames[i]);
    }
    const auto bindingValues = Json::object(std::move(values));
    RepositoryParameterBindings bindings;
    auto status = bindings.initialize(definitions, bindingValues, session.limits, bindingNames);
    if (status != OFSN_OK) return status;

    std::string sql = "UPDATE " + quoteMariaDbIdentifier(target.table->physicalName) + " SET ";
    for (std::size_t i = 0; i < fields.size(); ++i) {
      const auto* col = runtime::databaseColumn(*target.table, fields[i]->columnId);
      if (!col) return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
      if (i) sql += ", ";
      sql += quoteMariaDbIdentifier(col->physicalName) + " = :" + bindingNames[i];
    }
    status = appendMariaDbPrimaryKeyWhere(target, keyFields, keyBindingNames, &sql);
    if (status != OFSN_OK) return status;

    const Json one = Json::unsignedInteger(1), none;
    RepositoryMutationReceipts receipts;
    status = encodeReceipt(entityMutationReceipt(kOutcomeCompleted, kCommitCommitted, one, entityId),
        generatedCanonicalEncodeEntityMutationResult, session.limits, &receipts.committed);
    if (status != OFSN_OK) return status;
    status = encodeReceipt(entityMutationReceipt(kOutcomeCompleted, kCommitUncommitted, one, entityId),
        generatedCanonicalEncodeEntityMutationResult, session.limits, &receipts.uncommitted);
    if (status != OFSN_OK) return status;
    status = encodeReceipt(entityMutationReceipt(kOutcomeUnknown, kCommitUnknown, none, none),
        generatedCanonicalEncodeEntityMutationResult, session.limits, &receipts.unknown);
    if (status != OFSN_OK) return status;

    return runMariaDbMutation(session, deadline, target, keyFields, sql, bindings, receipts,
        true, OFSN_DATABASE_ERR_NOT_FOUND, output, capacity, length);
  });
#endif
}

ofsn_status_t runMariaDbRepositoryRemoveSql(ofsn_database_session_t& session, const Deadline& deadline,
    const runtime::DatabaseOperationTarget& target, const Json& entityId,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* length) noexcept {
#if !defined(OFSL_DATABASE_ENABLE_MARIADB) || defined(__EMSCRIPTEN__)
  (void)session; (void)deadline; (void)target; (void)entityId; (void)output; (void)capacity; (void)length;
  return OFSN_ERR_NOT_SUPPORTED;
#else
  if (!length || (!output && capacity)) return OFSN_ERR_NULL_PTR;
  *length = 0;
  return boundary([&]() -> ofsn_status_t {
    if (!target.database.catalog || !target.entity || !target.table) return OFSN_ERR_PERMISSION_DENIED;
    const auto keyCount = target.entity->primaryKey.size();
    if (keyCount == 0 || keyCount > static_cast<std::size_t>(session.limits.maxParameters)
        || target.table->primaryKey.size() != keyCount || target.keyFields.size() != keyCount) {
      return OFSN_ERR_NOT_SUPPORTED;
    }
    const auto* key = findMember(entityId, "key");
    if (entityId.kind != Json::Kind::object || entityId.members.size() != 1 || !key
        || key->kind != Json::Kind::object || key->members.size() != keyCount) {
      return OFSN_ERR_INVALID_ARG;
    }

    std::vector<const runtime::DatabaseField*> keyFields;
    std::vector<std::string> bindingNames;
    std::vector<runtime::DatabaseValueDefinition> keyDefinitions;
    for (std::size_t i = 0; i < keyCount; ++i) {
      const auto* kf = target.keyFields[i];
      if (!kf || kf->id != target.entity->primaryKey[i] || kf->columnId != target.table->primaryKey[i]) {
        return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
      }
      if (kf->nullable) return OFSN_ERR_PERMISSION_DENIED;
      if (!findMember(*key, kf->id)) return OFSN_ERR_INVALID_ARG;
      keyFields.push_back(kf);
      bindingNames.push_back("p" + std::to_string(i));
      keyDefinitions.push_back(runtime::DatabaseValueDefinition{
          kf->id, kf->tag, false, static_cast<std::uint64_t>(session.limits.maxValueBytes)});
    }

    RepositoryParameterBindings bindings;
    auto status = bindings.initialize(keyDefinitions, *key, session.limits, bindingNames);
    if (status != OFSN_OK) return status;

    std::string sql = "DELETE FROM " + quoteMariaDbIdentifier(target.table->physicalName);
    status = appendMariaDbPrimaryKeyWhere(target, keyFields, bindingNames, &sql);
    if (status != OFSN_OK) return status;

    const Json one = Json::unsignedInteger(1), none;
    RepositoryMutationReceipts receipts;
    status = encodeReceipt(entityMutationReceipt(kOutcomeCompleted, kCommitCommitted, one, entityId),
        generatedCanonicalEncodeEntityMutationResult, session.limits, &receipts.committed);
    if (status != OFSN_OK) return status;
    status = encodeReceipt(entityMutationReceipt(kOutcomeCompleted, kCommitUncommitted, one, entityId),
        generatedCanonicalEncodeEntityMutationResult, session.limits, &receipts.uncommitted);
    if (status != OFSN_OK) return status;
    status = encodeReceipt(entityMutationReceipt(kOutcomeUnknown, kCommitUnknown, none, none),
        generatedCanonicalEncodeEntityMutationResult, session.limits, &receipts.unknown);
    if (status != OFSN_OK) return status;

    return runMariaDbMutation(session, deadline, target, keyFields, sql, bindings, receipts,
        true, OFSN_DATABASE_ERR_NOT_FOUND, output, capacity, length);
  });
#endif
}

}  // namespace ofsl::database
