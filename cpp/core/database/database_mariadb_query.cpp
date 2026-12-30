// @aiep ofsl-plan-0007-database-sqlite-mysql-unified-api#feature/db-query
// MariaDB 结构化查询、条件写与命名只读查询实现（原版 SOCI 4.1.4 soci_mysql）。
#include "database_mariadb_query.hpp"
#include "database_filter_sql.hpp"
#include "database_mariadb_native.hpp"
#include "database_mariadb_tls_factory.hpp"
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

struct MariaDbResultColumn final {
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

bool supportedMariaDbTag(runtime::DatabaseValueTag tag) noexcept {
  return tag == runtime::DatabaseValueTag::Bool || tag == runtime::DatabaseValueTag::Int64
      || tag == runtime::DatabaseValueTag::UInt64 || tag == runtime::DatabaseValueTag::Float64
      || repositoryIsTextTag(tag) || tag == runtime::DatabaseValueTag::Bytes;
}

void bindMariaDbColumns(soci::statement& statement, soci::session& connection,
    std::vector<std::unique_ptr<MariaDbResultColumn>>& columns) {
  for (const auto& col : columns) {
    if (col->tag == runtime::DatabaseValueTag::Float64) {
      statement.exchange(soci::into(col->real, col->indicator));
    } else if (repositoryIsTextTag(col->tag)) {
      statement.exchange(soci::into(col->text, col->indicator));
    } else if (col->tag == runtime::DatabaseValueTag::Bytes) {
      col->blob = std::make_unique<soci::blob>(connection);
      statement.exchange(soci::into(*col->blob, col->indicator));
    } else {
      // Bool / Int64 / UInt64 统一经有符号 64 位读回，防止负值经 strtoull 静默绕回。
      statement.exchange(soci::into(col->integer, col->indicator));
    }
  }
}

ofsn_status_t readMariaDbRow(const std::vector<std::unique_ptr<MariaDbResultColumn>>& columns,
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

ofsn_status_t collectOrderedMariaDbKeys(const runtime::DatabaseOperationTarget& target,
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

void publishBytes(const ofstd::ByteStorage& receipt, std::uint8_t* output, std::uint64_t* length) noexcept {
  if (!receipt.empty()) std::copy(receipt.begin(), receipt.end(), output);
  *length = static_cast<std::uint64_t>(receipt.size());
}

bool rollbackMariaDbOwnedTx(ofsn_database_session_t& session, const Deadline& deadline) noexcept {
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

ofsn_status_t runMariaDbConditionalMutation(ofsn_database_session_t& session, const Deadline& deadline,
    const runtime::DatabaseOperationTarget& target, const std::vector<const runtime::DatabaseField*>& keys,
    const std::string& countSql, const RepositoryParameterBindings& countBindings,
    const std::string& dmlSql, const RepositoryParameterBindings& dmlBindings,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* length) noexcept {
  if (!length || (!output && capacity)) return OFSN_ERR_NULL_PTR;
  *length = 0;
  return boundary([&]() -> ofsn_status_t {
  if (!session.connection || !session.mariadbHandle || session.invalid
      || session.disposed || session.disposing) return OFSN_ERR_NOT_INITIALIZED;
  if (!session.writable || !target.database.writable) return OFSN_ERR_PERMISSION_DENIED;
  if (deadlineExpired(deadline)) return OFSN_ERR_TIMEOUT;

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
    const auto beginStatus = runMariaDbTransaction(session, deadline, "begin");
    if (beginStatus != OFSN_OK) return beginStatus;
    if (session.invalid || !session.transaction) {
      return deadlineExpired(deadline) ? OFSN_ERR_TIMEOUT : OFSN_ERR_INTERNAL;
    }
  }
  const auto failBeforeDml = [&](ofsn_status_t failure) -> ofsn_status_t {
    if (!callerOwnsTx) (void)rollbackMariaDbOwnedTx(session, deadline);
    return failure;
  };
  const auto publishUnknown = [&]() -> ofsn_status_t {
    session.invalid = true;
    publishBytes(unknownReceipt, output, length);
    return OFSN_OK;
  };

  status = verifyMariaDbPhysicalSchema(session, deadline, target, keys, true, true);
  if (status != OFSN_OK) return failBeforeDml(status);
  if (countSql.size() > static_cast<std::size_t>(session.limits.maxSqlBytes)
      || dmlSql.size() > static_cast<std::size_t>(session.limits.maxSqlBytes)) {
    return failBeforeDml(OFSN_ERR_RESOURCE_EXHAUSTED);
  }
  if (deadlineExpired(deadline)) return failBeforeDml(OFSN_ERR_TIMEOUT);

  // 事务内预检匹配行数，超过 maxAffectedRows 直接拒绝并保持零修改。
  std::int64_t matchedRows = 0;
  try {
    soci::statement countStmt(*session.connection);
    countStmt.alloc();
    countStmt.prepare(countSql);
    countBindings.exchange(countStmt, *session.connection);
    countStmt.exchange(soci::into(matchedRows));
    countStmt.define_and_bind();
    if (deadlineExpired(deadline)) return failBeforeDml(OFSN_ERR_TIMEOUT);
    countStmt.execute();
    if (!countStmt.fetch() || countStmt.fetch()) return failBeforeDml(OFSN_ERR_INTERNAL);
  } catch (const soci::mysql_soci_error& error) {
    return failBeforeDml(mapMariaDbErrno(static_cast<unsigned int>(error.get_backend_error_code()), deadline));
  } catch (const std::bad_alloc&) {
    return failBeforeDml(OFSN_ERR_RESOURCE_EXHAUSTED);
  } catch (...) {
    return failBeforeDml(deadlineExpired(deadline) ? OFSN_ERR_TIMEOUT : OFSN_ERR_INTERNAL);
  }
  if (matchedRows < 0 || matchedRows > static_cast<std::int64_t>(session.limits.maxAffectedRows)) {
    return failBeforeDml(OFSN_ERR_RESOURCE_EXHAUSTED);
  }

  bool executeAttempted = false;
  long long affectedRows = -1;
  unsigned int lastErrNum = 0;
  ofsn_status_t dmlStatus = OFSN_OK;
  try {
    soci::statement dmlStmt(*session.connection);
    dmlStmt.alloc();
    dmlStmt.prepare(dmlSql);
    dmlBindings.exchange(dmlStmt, *session.connection);
    dmlStmt.define_and_bind();
    if (deadlineExpired(deadline)) return failBeforeDml(OFSN_ERR_TIMEOUT);
    executeAttempted = true;
    dmlStmt.execute(true);
    affectedRows = dmlStmt.get_affected_rows();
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
    if (callerOwnsTx && session.transaction && mariadbTransactionStillActive(session)) {
      if ((dmlStatus == OFSN_ERR_INVALID_ARG && isMariaDbAbortableConstraintErrno(lastErrNum))
          || (dmlStatus == OFSN_ERR_BUSY && isMariaDbRetryableLockErrno(lastErrNum))) {
        return dmlStatus;
      }
    }
    if (!callerOwnsTx && rollbackMariaDbOwnedTx(session, deadline)) return dmlStatus;
    return publishUnknown();
  }

  if (affectedRows < 0 || affectedRows > static_cast<long long>(session.limits.maxAffectedRows)) {
    if (!callerOwnsTx && rollbackMariaDbOwnedTx(session, deadline)) {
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
    if (!callerOwnsTx && rollbackMariaDbOwnedTx(session, deadline)) {
      return receiptStatus != OFSN_OK ? receiptStatus : OFSN_ERR_INTERNAL;
    }
    return publishUnknown();
  }

  if (deadlineExpired(deadline)) {
    if (!callerOwnsTx && rollbackMariaDbOwnedTx(session, deadline)) return OFSN_ERR_TIMEOUT;
    return publishUnknown();
  }

  if (callerOwnsTx) {
    publishBytes(finalReceipt, output, length);
    return OFSN_OK;
  }
  const auto commitStatus = runMariaDbTransaction(session, deadline, "commit");
  if (session.invalid) return publishUnknown();
  if (commitStatus == OFSN_OK && !session.transaction) {
    publishBytes(finalReceipt, output, length);
    return OFSN_OK;
  }
  if (commitStatus != OFSN_OK && session.transaction && rollbackMariaDbOwnedTx(session, deadline)) {
    return commitStatus;
  }
  return publishUnknown();
  });
}
#endif

}  // namespace

ofsn_status_t runMariaDbRepositoryFindBySql(ofsn_database_session_t& session, const Deadline& deadline,
    const runtime::DatabaseOperationTarget& target, const Json& filterJson, const Json& optionsJson,
    bool singleRowMode, Json* resultOut) noexcept {
#if !defined(OFSL_DATABASE_ENABLE_MARIADB) || defined(__EMSCRIPTEN__)
  (void)session; (void)deadline; (void)target; (void)filterJson; (void)optionsJson;
  (void)singleRowMode; (void)resultOut;
  return OFSN_ERR_NOT_SUPPORTED;
#else
  if (!resultOut) return OFSN_ERR_NULL_PTR;
  return boundary([&]() -> ofsn_status_t {
    if (!session.connection || !session.mariadbHandle || session.invalid
        || session.disposed || session.disposing) return OFSN_ERR_NOT_INITIALIZED;
    if (!target.database.catalog || !target.entity || !target.table) return OFSN_ERR_INVALID_ARG;
    if (deadlineExpired(deadline)) return OFSN_ERR_TIMEOUT;

    std::vector<const runtime::DatabaseField*> keys;
    auto status = collectOrderedMariaDbKeys(target, &keys);
    if (status != OFSN_OK) return status;

    CompiledFilter filter;
    status = compileEntityFilter(SqlDialect::MariaDb, target, filterJson, session.limits, false, 0, &filter);
    if (status != OFSN_OK) return status;
    CompiledFindOptions options;
    status = compileFindOptions(SqlDialect::MariaDb, target, optionsJson, session.limits, singleRowMode, &options);
    if (status != OFSN_OK) return status;

    RepositoryParameterBindings bindings;
    if (!filter.paramDefinitions.empty()) {
      status = bindings.initialize(filter.paramDefinitions, filter.paramValuesObject,
          session.limits, filter.bindingNames);
      if (status != OFSN_OK) return status;
    }

    if (target.fields.size() != target.entity->fields.size() || target.fields.empty()) return OFSN_ERR_NOT_SUPPORTED;
    const auto& selectedFields = options.projectionFields.empty() ? target.fields : options.projectionFields;
    std::vector<std::unique_ptr<MariaDbResultColumn>> outputs;
    outputs.reserve(selectedFields.size());
    std::string sql = "SELECT ";
    for (std::size_t i = 0; i < selectedFields.size(); ++i) {
      const auto* field = selectedFields[i];
      if (!field || !supportedMariaDbTag(field->tag)) return OFSN_ERR_NOT_SUPPORTED;
      const auto* column = runtime::databaseColumn(*target.table, field->columnId);
      if (!column || column->tag != field->tag) return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
      if (i > 0) sql += ",";
      sql += quoteDialectIdentifier(SqlDialect::MariaDb, column->physicalName);
      auto col = std::make_unique<MariaDbResultColumn>();
      col->id = field->id;
      col->tag = field->tag;
      col->nullable = field->nullable;
      outputs.push_back(std::move(col));
    }
    sql += " FROM " + quoteDialectIdentifier(SqlDialect::MariaDb, target.table->physicalName);
    sql += filter.whereClause;
    sql += options.orderByClause;
    const std::uint64_t fetchLimit = singleRowMode ? 1ULL
        : (options.hasExplicitLimit ? static_cast<std::uint64_t>(options.limit)
            : static_cast<std::uint64_t>(session.limits.maxRows) + 1ULL);
    sql += " LIMIT " + std::to_string(fetchLimit);
    if (options.hasOffset) sql += " OFFSET " + std::to_string(options.offset);
    if (sql.size() > static_cast<std::size_t>(session.limits.maxSqlBytes)) return OFSN_ERR_RESOURCE_EXHAUSTED;

    ReadPoolLease readLease(session, deadline);
    if (readLease.status() != OFSN_OK) return readLease.status();
    auto& readConn = readLease.connection();
    const bool internalReadOnlyTx = !session.transaction;
    if (internalReadOnlyTx) {
      try {
        readConn << "START TRANSACTION READ ONLY";
      } catch (const soci::mysql_soci_error& error) {
        return mapMariaDbErrno(static_cast<unsigned int>(error.get_backend_error_code()), deadline);
      } catch (...) {
        return deadlineExpired(deadline) ? OFSN_ERR_TIMEOUT : OFSN_ERR_INTERNAL;
      }
    }

    std::vector<Json> rows;
    ofsn_status_t queryStatus = validateSessionSchemaVersion(session, readConn, deadline);
    if (queryStatus == OFSN_OK) {
      queryStatus = verifyMariaDbPhysicalSchema(session, readConn, deadline, target, keys, false, false);
    }
    if (queryStatus == OFSN_OK) {
      try {
        soci::statement stmt(readConn);
        stmt.alloc();
        stmt.prepare(sql);
        if (!filter.paramDefinitions.empty()) bindings.exchange(stmt, readConn);
        bindMariaDbColumns(stmt, readConn, outputs);
        stmt.define_and_bind();
        if (deadlineExpired(deadline)) {
          queryStatus = OFSN_ERR_TIMEOUT;
        } else {
          stmt.execute();
          std::uint64_t approxBytes = 16;
          while (stmt.fetch()) {
            if (deadlineExpired(deadline)) { queryStatus = OFSN_ERR_TIMEOUT; break; }
            if (!singleRowMode && !options.hasExplicitLimit
                && rows.size() >= static_cast<std::size_t>(session.limits.maxRows)) {
              queryStatus = OFSN_ERR_RESOURCE_EXHAUSTED;
              break;
            }
            Json row;
            const auto rowSt = readMariaDbRow(outputs,
                static_cast<std::uint64_t>(session.limits.maxValueBytes),
                static_cast<std::uint64_t>(session.limits.maxResultBytes), &approxBytes, &row);
            if (rowSt != OFSN_OK) { queryStatus = rowSt; break; }
            rows.push_back(std::move(row));
            if (singleRowMode) break;
          }
        }
      } catch (const soci::mysql_soci_error& error) {
        queryStatus = mapMariaDbErrno(static_cast<unsigned int>(error.get_backend_error_code()), deadline);
      } catch (const std::bad_alloc&) {
        queryStatus = OFSN_ERR_RESOURCE_EXHAUSTED;
      } catch (...) {
        queryStatus = deadlineExpired(deadline) ? OFSN_ERR_TIMEOUT : OFSN_ERR_INTERNAL;
      }
    }
    if (internalReadOnlyTx) {
      try {
        readConn << "ROLLBACK";
      } catch (...) {
        if (!readLease.usingPool()) session.invalid = true;
        else { try { readConn.close(); } catch (...) {} }
        if (queryStatus == OFSN_OK) queryStatus = OFSN_ERR_INTERNAL;
      }
    }
    if (queryStatus != OFSN_OK) return queryStatus;
    if (deadlineExpired(deadline)) return OFSN_ERR_TIMEOUT;
    if (singleRowMode) {
      *resultOut = rows.empty() ? Json{} : std::move(rows.front());
    } else {
      *resultOut = Json::object({{"rows", Json::array(std::move(rows))}});
    }
    return OFSN_OK;
  });
#endif
}

ofsn_status_t runMariaDbRepositoryCountSql(ofsn_database_session_t& session, const Deadline& deadline,
    const runtime::DatabaseOperationTarget& target, const Json& filterJson,
    std::uint64_t* countOut) noexcept {
#if !defined(OFSL_DATABASE_ENABLE_MARIADB) || defined(__EMSCRIPTEN__)
  (void)session; (void)deadline; (void)target; (void)filterJson; (void)countOut;
  return OFSN_ERR_NOT_SUPPORTED;
#else
  if (!countOut) return OFSN_ERR_NULL_PTR;
  *countOut = 0;
  return boundary([&]() -> ofsn_status_t {
    if (!session.connection || !session.mariadbHandle || session.invalid
        || session.disposed || session.disposing) return OFSN_ERR_NOT_INITIALIZED;
    if (!target.database.catalog || !target.entity || !target.table) return OFSN_ERR_INVALID_ARG;
    if (deadlineExpired(deadline)) return OFSN_ERR_TIMEOUT;

    std::vector<const runtime::DatabaseField*> keys;
    auto status = collectOrderedMariaDbKeys(target, &keys);
    if (status != OFSN_OK) return status;

    CompiledFilter filter;
    status = compileEntityFilter(SqlDialect::MariaDb, target, filterJson, session.limits, false, 0, &filter);
    if (status != OFSN_OK) return status;
    RepositoryParameterBindings bindings;
    if (!filter.paramDefinitions.empty()) {
      status = bindings.initialize(filter.paramDefinitions, filter.paramValuesObject,
          session.limits, filter.bindingNames);
      if (status != OFSN_OK) return status;
    }

    const std::string sql = "SELECT COUNT(*) FROM "
        + quoteDialectIdentifier(SqlDialect::MariaDb, target.table->physicalName) + filter.whereClause;
    if (sql.size() > static_cast<std::size_t>(session.limits.maxSqlBytes)) return OFSN_ERR_RESOURCE_EXHAUSTED;

    ReadPoolLease readLease(session, deadline);
    if (readLease.status() != OFSN_OK) return readLease.status();
    auto& readConn = readLease.connection();
    const bool internalReadOnlyTx = !session.transaction;
    if (internalReadOnlyTx) {
      try {
        readConn << "START TRANSACTION READ ONLY";
      } catch (const soci::mysql_soci_error& error) {
        return mapMariaDbErrno(static_cast<unsigned int>(error.get_backend_error_code()), deadline);
      } catch (...) {
        return deadlineExpired(deadline) ? OFSN_ERR_TIMEOUT : OFSN_ERR_INTERNAL;
      }
    }

    std::int64_t rawCount = 0;
    ofsn_status_t queryStatus = validateSessionSchemaVersion(session, readConn, deadline);
    if (queryStatus == OFSN_OK) {
      queryStatus = verifyMariaDbPhysicalSchema(session, readConn, deadline, target, keys, false, false);
    }
    if (queryStatus == OFSN_OK) {
      try {
        soci::statement stmt(readConn);
        stmt.alloc();
        stmt.prepare(sql);
        if (!filter.paramDefinitions.empty()) bindings.exchange(stmt, readConn);
        stmt.exchange(soci::into(rawCount));
        stmt.define_and_bind();
        if (deadlineExpired(deadline)) {
          queryStatus = OFSN_ERR_TIMEOUT;
        } else {
          stmt.execute();
          if (!stmt.fetch() || stmt.fetch()) queryStatus = OFSN_ERR_INTERNAL;
        }
      } catch (const soci::mysql_soci_error& error) {
        queryStatus = mapMariaDbErrno(static_cast<unsigned int>(error.get_backend_error_code()), deadline);
      } catch (const std::bad_alloc&) {
        queryStatus = OFSN_ERR_RESOURCE_EXHAUSTED;
      } catch (...) {
        queryStatus = deadlineExpired(deadline) ? OFSN_ERR_TIMEOUT : OFSN_ERR_INTERNAL;
      }
    }
    if (internalReadOnlyTx) {
      try {
        readConn << "ROLLBACK";
      } catch (...) {
        if (!readLease.usingPool()) session.invalid = true;
        else { try { readConn.close(); } catch (...) {} }
        if (queryStatus == OFSN_OK) queryStatus = OFSN_ERR_INTERNAL;
      }
    }
    if (queryStatus != OFSN_OK) return queryStatus;
    if (deadlineExpired(deadline)) return OFSN_ERR_TIMEOUT;
    if (rawCount < 0) return OFSN_ERR_INTERNAL;
    *countOut = static_cast<std::uint64_t>(rawCount);
    return OFSN_OK;
  });
#endif
}

ofsn_status_t runMariaDbRepositoryUpdateBySql(ofsn_database_session_t& session, const Deadline& deadline,
    const runtime::DatabaseOperationTarget& target, const Json& filterJson, const Json& patchJson,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* length) noexcept {
#if !defined(OFSL_DATABASE_ENABLE_MARIADB) || defined(__EMSCRIPTEN__)
  (void)session; (void)deadline; (void)target; (void)filterJson; (void)patchJson;
  (void)output; (void)capacity; (void)length;
  return OFSN_ERR_NOT_SUPPORTED;
#else
  return boundary([&]() -> ofsn_status_t {
    if (!target.database.catalog || !target.entity || !target.table) return OFSN_ERR_INVALID_ARG;
    if (patchJson.kind != Json::Kind::object || patchJson.members.empty()) return OFSN_ERR_INVALID_ARG;
    if (patchJson.members.size() > static_cast<std::size_t>(session.limits.maxParameters)) {
      return OFSN_ERR_RESOURCE_EXHAUSTED;
    }

    std::vector<const runtime::DatabaseField*> keys;
    auto status = collectOrderedMariaDbKeys(target, &keys);
    if (status != OFSN_OK) return status;

    std::vector<runtime::DatabaseValueDefinition> combinedDefs;
    std::vector<std::string> combinedNames;
    std::vector<std::pair<std::string, Json>> combinedValues;
    std::set<std::string> seenPatchFields;
    std::string setClause;
    for (std::size_t i = 0; i < patchJson.members.size(); ++i) {
      const auto& [fieldId, fieldVal] = patchJson.members[i];
      if (!seenPatchFields.insert(fieldId).second) return OFSN_ERR_INVALID_ARG;
      const auto* field = runtime::databaseField(*target.entity, fieldId);
      if (!field || field->generated || field->readOnly || !supportedMariaDbTag(field->tag)) {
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
      const std::string bindName = "u" + std::to_string(i);
      if (i > 0) setClause += ", ";
      setClause += quoteDialectIdentifier(SqlDialect::MariaDb, column->physicalName) + " = :" + bindName;
      const auto maxValBytes = (repositoryIsTextTag(field->tag)
          || field->tag == runtime::DatabaseValueTag::Bytes)
          ? static_cast<std::uint64_t>(session.limits.maxValueBytes) : 0ULL;
      combinedDefs.push_back(runtime::DatabaseValueDefinition{bindName, field->tag, field->nullable, maxValBytes});
      combinedNames.push_back(bindName);
      combinedValues.emplace_back(bindName, fieldVal);
    }

    CompiledFilter filter;
    status = compileEntityFilter(SqlDialect::MariaDb, target, filterJson, session.limits,
        true, patchJson.members.size(), &filter);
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

    const std::string quotedTable = quoteDialectIdentifier(SqlDialect::MariaDb, target.table->physicalName);
    const std::string countSql = "SELECT COUNT(*) FROM " + quotedTable + filter.whereClause;
    const std::string dmlSql = "UPDATE " + quotedTable + " SET " + setClause + filter.whereClause;

    return runMariaDbConditionalMutation(session, deadline, target, keys, countSql, countBindings,
        dmlSql, dmlBindings, output, capacity, length);
  });
#endif
}

ofsn_status_t runMariaDbRepositoryRemoveBySql(ofsn_database_session_t& session, const Deadline& deadline,
    const runtime::DatabaseOperationTarget& target, const Json& filterJson,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* length) noexcept {
#if !defined(OFSL_DATABASE_ENABLE_MARIADB) || defined(__EMSCRIPTEN__)
  (void)session; (void)deadline; (void)target; (void)filterJson;
  (void)output; (void)capacity; (void)length;
  return OFSN_ERR_NOT_SUPPORTED;
#else
  return boundary([&]() -> ofsn_status_t {
    if (!target.database.catalog || !target.entity || !target.table) return OFSN_ERR_INVALID_ARG;
    std::vector<const runtime::DatabaseField*> keys;
    auto status = collectOrderedMariaDbKeys(target, &keys);
    if (status != OFSN_OK) return status;

    CompiledFilter filter;
    status = compileEntityFilter(SqlDialect::MariaDb, target, filterJson, session.limits, true, 0, &filter);
    if (status != OFSN_OK) return status;

    RepositoryParameterBindings bindings;
    if (!filter.paramDefinitions.empty()) {
      status = bindings.initialize(filter.paramDefinitions, filter.paramValuesObject,
          session.limits, filter.bindingNames);
      if (status != OFSN_OK) return status;
    }

    const std::string quotedTable = quoteDialectIdentifier(SqlDialect::MariaDb, target.table->physicalName);
    const std::string countSql = "SELECT COUNT(*) FROM " + quotedTable + filter.whereClause;
    const std::string dmlSql = "DELETE FROM " + quotedTable + filter.whereClause;

    return runMariaDbConditionalMutation(session, deadline, target, keys, countSql, bindings,
        dmlSql, bindings, output, capacity, length);
  });
#endif
}

ofsn_status_t runMariaDbSessionQuerySql(ofsn_database_session_t& session, const Deadline& deadline,
    const runtime::DatabaseOperationTarget& target, const Json& parametersJson,
    Json* resultOut) noexcept {
#if !defined(OFSL_DATABASE_ENABLE_MARIADB) || defined(__EMSCRIPTEN__)
  (void)session; (void)deadline; (void)target; (void)parametersJson; (void)resultOut;
  return OFSN_ERR_NOT_SUPPORTED;
#else
  if (!resultOut) return OFSN_ERR_NULL_PTR;
  return boundary([&]() -> ofsn_status_t {
    if (!session.connection || !session.mariadbHandle || session.invalid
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

    std::vector<std::unique_ptr<MariaDbResultColumn>> outputs;
    outputs.reserve(target.statement->results.size());
    for (const auto& def : target.statement->results) {
      if (!supportedMariaDbTag(def.tag)) return OFSN_ERR_NOT_SUPPORTED;
      auto col = std::make_unique<MariaDbResultColumn>();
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

    // 非显式事务下启用只读事务快照，在服务端层面强制只读。
    const bool internalReadOnlyTx = !session.transaction;
    if (internalReadOnlyTx) {
      try {
        readConn << "START TRANSACTION READ ONLY";
      } catch (const soci::mysql_soci_error& error) {
        return mapMariaDbErrno(static_cast<unsigned int>(error.get_backend_error_code()), deadline);
      } catch (...) {
        return deadlineExpired(deadline) ? OFSN_ERR_TIMEOUT : OFSN_ERR_INTERNAL;
      }
    }

    std::vector<Json> rows;
    ofsn_status_t queryStatus = OFSN_OK;
    try {
      soci::statement stmt(readConn);
      stmt.alloc();
      stmt.prepare(target.statement->sql);
      if (!target.statement->parameters.empty()) bindings.exchange(stmt, readConn);
      bindMariaDbColumns(stmt, readConn, outputs);
      stmt.define_and_bind();
      if (deadlineExpired(deadline)) {
        queryStatus = OFSN_ERR_TIMEOUT;
      } else {
        stmt.execute();
        // 严密校验结果集存在且实际返回列数与 catalog results 精确相等，杜绝 post_fetch 越界读取。
        auto* mysqlStmt = static_cast<MariaDbTlsStatementBackend*>(stmt.get_backend());
        if (!mysqlStmt || !mysqlStmt->result()
            || static_cast<std::size_t>(mysql_num_fields(mysqlStmt->result())) != outputs.size()) {
          queryStatus = OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
        } else {
          std::uint64_t approxBytes = 16;
          while (stmt.fetch()) {
            if (deadlineExpired(deadline)) { queryStatus = OFSN_ERR_TIMEOUT; break; }
            if (rows.size() >= static_cast<std::size_t>(session.limits.maxRows)) {
              queryStatus = OFSN_ERR_RESOURCE_EXHAUSTED;
              break;
            }
            Json row;
            const auto rowSt = readMariaDbRow(outputs,
                static_cast<std::uint64_t>(session.limits.maxValueBytes),
                static_cast<std::uint64_t>(session.limits.maxResultBytes), &approxBytes, &row);
            if (rowSt != OFSN_OK) { queryStatus = rowSt; break; }
            rows.push_back(std::move(row));
          }
        }
      }
    } catch (const soci::mysql_soci_error& error) {
      queryStatus = mapMariaDbErrno(static_cast<unsigned int>(error.get_backend_error_code()), deadline);
    } catch (const std::bad_alloc&) {
      queryStatus = OFSN_ERR_RESOURCE_EXHAUSTED;
    } catch (...) {
      queryStatus = deadlineExpired(deadline) ? OFSN_ERR_TIMEOUT : OFSN_ERR_INTERNAL;
    }

    if (internalReadOnlyTx) {
      try {
        readConn << "ROLLBACK";
      } catch (...) {
        if (!readLease.usingPool()) session.invalid = true;
        else { try { readConn.close(); } catch (...) {} }
        if (queryStatus == OFSN_OK) queryStatus = OFSN_ERR_INTERNAL;
      }
    }
    if (queryStatus != OFSN_OK) return queryStatus;
    if (deadlineExpired(deadline)) return OFSN_ERR_TIMEOUT;
    *resultOut = Json::object({{"rows", Json::array(std::move(rows))}});
    return OFSN_OK;
  });
#endif
}

}  // namespace ofsl::database
