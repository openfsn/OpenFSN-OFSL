// @aiep ofsl-plan-0007-database-sqlite-mysql-unified-api#feature/db-query
// database v2 结构化查询、条件写与命名只读查询的 Core 锚点入口（派发至 SQLite / MariaDB）。
#include "database_core.h"
#include "database_internal.h"
#include "database_mariadb_query.hpp"
#include "database_session_internal.hpp"
#include "database_sqlite_query.hpp"
#include "../../runtime/ofsn_utf8.h"

#include <algorithm>
#include <string>
#include <string_view>
#include <vector>

namespace ofsl::database {
namespace {

using core_internal::captureSessionAuthSnapshot;
using core_internal::RepositoryLease;
using core_internal::RepositorySnapshot;
using core_internal::SessionAuthSnapshot;
using core_internal::withDatabaseSessionRequest;

constexpr std::uint64_t kMaxCanonicalInputBytes = 1048576ULL;

ofsn_status_t checkOutBuffer(std::uint8_t* output, std::uint64_t capacity, std::uint64_t* length) noexcept {
  if (!length || (!output && capacity)) return OFSN_ERR_NULL_PTR;
  return OFSN_OK;
}

bool validIdentifierText(std::string_view text) noexcept {
  return !text.empty() && text.size() <= 64 && text.find('\0') == std::string_view::npos
      && runtime::is_valid_utf8(reinterpret_cast<const std::uint8_t*>(text.data()), text.size());
}

}  // namespace

ofsn_status_t findBy(std::chrono::steady_clock::time_point startedAt,
    const ofsn_context_t* context, ofsn_database_repository_t* repository,
    const Json& filter, std::uint64_t filterWireSize,
    const Json& options, std::uint64_t optionsWireSize,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* length) noexcept {
  if (checkOutBuffer(output, capacity, length) != OFSN_OK) return OFSN_ERR_NULL_PTR;
  *length = 0;
  return boundary([&]() -> ofsn_status_t {
    if (filterWireSize > kMaxCanonicalInputBytes
        || optionsWireSize > kMaxCanonicalInputBytes - filterWireSize) {
      return OFSN_ERR_RESOURCE_EXHAUSTED;
    }
    RepositorySnapshot repoSnap;
    RepositoryLease repoLease(repository, &repoSnap);
    if (repoLease.status() != OFSN_OK) return repoLease.status();
    SessionAuthSnapshot auth;
    auto status = captureSessionAuthSnapshot(repoSnap.sessionHandle, &auth);
    if (status != OFSN_OK) return status;

    runtime::DatabaseTarget catalogTarget;
    status = runtime::databaseTarget(context, auth.logicalDatabaseId, &catalogTarget);
    if (status != OFSN_OK) return status;
    if (catalogTarget.schemaVersion != auth.schemaVersion) return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
    if (!catalogTarget.catalog) return OFSN_ERR_PERMISSION_DENIED;
    const auto* entity = runtime::databaseEntity(*catalogTarget.catalog, repoSnap.entityId);
    if (!entity) return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;

    runtime::DatabaseResourceRequest request;
    request.entityId = repoSnap.entityId;
    request.scope = runtime::DatabaseScope::Query;
    request.resourceCode = runtime::DatabaseResourceCode::Entity;
    request.fields.reserve(entity->fields.size());
    for (const auto& f : entity->fields) request.fields.emplace_back(f.id);
    request.keyFields.reserve(entity->primaryKey.size());
    for (const auto& k : entity->primaryKey) request.keyFields.emplace_back(k);

    return withDatabaseSessionRequest(startedAt, context, repoSnap.sessionHandle, auth, request,
        [&](ofsn_database_session_t& session, const Deadline& deadline,
            const runtime::DatabaseOperationTarget& target) -> ofsn_status_t {
          if (target.database.schemaVersion != session.schemaVersion) return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
          Json rowList;
          const auto qStatus = session.backend == runtime::DatabaseBackendKind::MariaDb
              ? runMariaDbRepositoryFindBySql(session, deadline, target, filter, options, false, &rowList)
              : runSqliteRepositoryFindBySql(session, deadline, target, filter, options, false, &rowList);
          if (qStatus != OFSN_OK) return qStatus;
          return encodeResult(rowList, generatedCanonicalEncodeEntityRowList, session.limits,
              output, capacity, length, &deadline);
        }, repository);
  });
}

ofsn_status_t findOneBy(std::chrono::steady_clock::time_point startedAt,
    const ofsn_context_t* context, ofsn_database_repository_t* repository,
    const Json& filter, std::uint64_t filterWireSize,
    const Json& options, std::uint64_t optionsWireSize,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* length,
    std::int32_t* present) noexcept {
  if (!present || checkOutBuffer(output, capacity, length) != OFSN_OK) return OFSN_ERR_NULL_PTR;
  *length = 0;
  *present = 0;
  return boundary([&]() -> ofsn_status_t {
    if (filterWireSize > kMaxCanonicalInputBytes
        || optionsWireSize > kMaxCanonicalInputBytes - filterWireSize) {
      return OFSN_ERR_RESOURCE_EXHAUSTED;
    }
    RepositorySnapshot repoSnap;
    RepositoryLease repoLease(repository, &repoSnap);
    if (repoLease.status() != OFSN_OK) return repoLease.status();
    SessionAuthSnapshot auth;
    auto status = captureSessionAuthSnapshot(repoSnap.sessionHandle, &auth);
    if (status != OFSN_OK) return status;

    runtime::DatabaseTarget catalogTarget;
    status = runtime::databaseTarget(context, auth.logicalDatabaseId, &catalogTarget);
    if (status != OFSN_OK) return status;
    if (catalogTarget.schemaVersion != auth.schemaVersion) return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
    if (!catalogTarget.catalog) return OFSN_ERR_PERMISSION_DENIED;
    const auto* entity = runtime::databaseEntity(*catalogTarget.catalog, repoSnap.entityId);
    if (!entity) return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;

    runtime::DatabaseResourceRequest request;
    request.entityId = repoSnap.entityId;
    request.scope = runtime::DatabaseScope::Query;
    request.resourceCode = runtime::DatabaseResourceCode::Entity;
    request.fields.reserve(entity->fields.size());
    for (const auto& f : entity->fields) request.fields.emplace_back(f.id);
    request.keyFields.reserve(entity->primaryKey.size());
    for (const auto& k : entity->primaryKey) request.keyFields.emplace_back(k);

    return withDatabaseSessionRequest(startedAt, context, repoSnap.sessionHandle, auth, request,
        [&](ofsn_database_session_t& session, const Deadline& deadline,
            const runtime::DatabaseOperationTarget& target) -> ofsn_status_t {
          if (target.database.schemaVersion != session.schemaVersion) return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
          Json row;
          const auto qStatus = session.backend == runtime::DatabaseBackendKind::MariaDb
              ? runMariaDbRepositoryFindBySql(session, deadline, target, filter, options, true, &row)
              : runSqliteRepositoryFindBySql(session, deadline, target, filter, options, true, &row);
          if (qStatus != OFSN_OK) return qStatus;
          if (row.kind == Json::Kind::null_value) {
            *present = 0;
            *length = 0;
            return OFSN_OK;
          }
          const auto encStatus = encodeResult(row, generatedCanonicalEncodeEntityRow, session.limits,
              output, capacity, length, &deadline);
          if (encStatus == OFSN_OK) *present = 1;
          return encStatus;
        }, repository);
  });
}

ofsn_status_t count(std::chrono::steady_clock::time_point startedAt,
    const ofsn_context_t* context, ofsn_database_repository_t* repository,
    const Json& filter, std::uint64_t filterWireSize,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* length) noexcept {
  if (checkOutBuffer(output, capacity, length) != OFSN_OK) return OFSN_ERR_NULL_PTR;
  *length = 0;
  return boundary([&]() -> ofsn_status_t {
    if (filterWireSize > kMaxCanonicalInputBytes) return OFSN_ERR_RESOURCE_EXHAUSTED;
    RepositorySnapshot repoSnap;
    RepositoryLease repoLease(repository, &repoSnap);
    if (repoLease.status() != OFSN_OK) return repoLease.status();
    SessionAuthSnapshot auth;
    auto status = captureSessionAuthSnapshot(repoSnap.sessionHandle, &auth);
    if (status != OFSN_OK) return status;

    runtime::DatabaseTarget catalogTarget;
    status = runtime::databaseTarget(context, auth.logicalDatabaseId, &catalogTarget);
    if (status != OFSN_OK) return status;
    if (catalogTarget.schemaVersion != auth.schemaVersion) return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
    if (!catalogTarget.catalog) return OFSN_ERR_PERMISSION_DENIED;
    const auto* entity = runtime::databaseEntity(*catalogTarget.catalog, repoSnap.entityId);
    if (!entity) return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;

    runtime::DatabaseResourceRequest request;
    request.entityId = repoSnap.entityId;
    request.scope = runtime::DatabaseScope::Query;
    request.resourceCode = runtime::DatabaseResourceCode::Entity;
    request.fields.reserve(entity->fields.size());
    for (const auto& f : entity->fields) request.fields.emplace_back(f.id);
    request.keyFields.reserve(entity->primaryKey.size());
    for (const auto& k : entity->primaryKey) request.keyFields.emplace_back(k);

    return withDatabaseSessionRequest(startedAt, context, repoSnap.sessionHandle, auth, request,
        [&](ofsn_database_session_t& session, const Deadline& deadline,
            const runtime::DatabaseOperationTarget& target) -> ofsn_status_t {
          if (target.database.schemaVersion != session.schemaVersion) return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
          std::uint64_t countVal = 0;
          const auto qStatus = session.backend == runtime::DatabaseBackendKind::MariaDb
              ? runMariaDbRepositoryCountSql(session, deadline, target, filter, &countVal)
              : runSqliteRepositoryCountSql(session, deadline, target, filter, &countVal);
          if (qStatus != OFSN_OK) return qStatus;
          const Json payload = Json::object({{"count", Json::unsignedInteger(countVal)}});
          return encodeResult(payload, generatedCanonicalEncodeEntityCountResult, session.limits,
              output, capacity, length, &deadline);
        }, repository);
  });
}

ofsn_status_t updateBy(std::chrono::steady_clock::time_point startedAt,
    const ofsn_context_t* context, ofsn_database_repository_t* repository,
    const Json& filter, std::uint64_t filterWireSize,
    const Json& patch, std::uint64_t patchWireSize,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* length) noexcept {
  if (checkOutBuffer(output, capacity, length) != OFSN_OK) return OFSN_ERR_NULL_PTR;
  *length = 0;
  return boundary([&]() -> ofsn_status_t {
    if (filterWireSize > kMaxCanonicalInputBytes
        || patchWireSize > kMaxCanonicalInputBytes - filterWireSize) {
      return OFSN_ERR_RESOURCE_EXHAUSTED;
    }
    RepositorySnapshot repoSnap;
    RepositoryLease repoLease(repository, &repoSnap);
    if (repoLease.status() != OFSN_OK) return repoLease.status();
    SessionAuthSnapshot auth;
    auto status = captureSessionAuthSnapshot(repoSnap.sessionHandle, &auth);
    if (status != OFSN_OK) return status;

    runtime::DatabaseTarget catalogTarget;
    status = runtime::databaseTarget(context, auth.logicalDatabaseId, &catalogTarget);
    if (status != OFSN_OK) return status;
    if (catalogTarget.schemaVersion != auth.schemaVersion) return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
    if (!catalogTarget.catalog) return OFSN_ERR_PERMISSION_DENIED;
    const auto* entity = runtime::databaseEntity(*catalogTarget.catalog, repoSnap.entityId);
    if (!entity) return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;

    runtime::DatabaseResourceRequest request;
    request.entityId = repoSnap.entityId;
    request.scope = runtime::DatabaseScope::Execute;
    request.resourceCode = runtime::DatabaseResourceCode::Entity;
    request.fields.reserve(entity->fields.size());
    for (const auto& f : entity->fields) request.fields.emplace_back(f.id);
    request.keyFields.reserve(entity->primaryKey.size());
    for (const auto& k : entity->primaryKey) request.keyFields.emplace_back(k);

    return withDatabaseSessionRequest(startedAt, context, repoSnap.sessionHandle, auth, request,
        [&](ofsn_database_session_t& session, const Deadline& deadline,
            const runtime::DatabaseOperationTarget& target) -> ofsn_status_t {
          if (target.database.schemaVersion != session.schemaVersion) return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
          return session.backend == runtime::DatabaseBackendKind::MariaDb
              ? runMariaDbRepositoryUpdateBySql(session, deadline, target, filter, patch, output, capacity, length)
              : runSqliteRepositoryUpdateBySql(session, deadline, target, filter, patch, output, capacity, length);
        }, repository);
  });
}

ofsn_status_t removeBy(std::chrono::steady_clock::time_point startedAt,
    const ofsn_context_t* context, ofsn_database_repository_t* repository,
    const Json& filter, std::uint64_t filterWireSize,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* length) noexcept {
  if (checkOutBuffer(output, capacity, length) != OFSN_OK) return OFSN_ERR_NULL_PTR;
  *length = 0;
  return boundary([&]() -> ofsn_status_t {
    if (filterWireSize > kMaxCanonicalInputBytes) return OFSN_ERR_RESOURCE_EXHAUSTED;
    RepositorySnapshot repoSnap;
    RepositoryLease repoLease(repository, &repoSnap);
    if (repoLease.status() != OFSN_OK) return repoLease.status();
    SessionAuthSnapshot auth;
    auto status = captureSessionAuthSnapshot(repoSnap.sessionHandle, &auth);
    if (status != OFSN_OK) return status;

    runtime::DatabaseTarget catalogTarget;
    status = runtime::databaseTarget(context, auth.logicalDatabaseId, &catalogTarget);
    if (status != OFSN_OK) return status;
    if (catalogTarget.schemaVersion != auth.schemaVersion) return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
    if (!catalogTarget.catalog) return OFSN_ERR_PERMISSION_DENIED;
    const auto* entity = runtime::databaseEntity(*catalogTarget.catalog, repoSnap.entityId);
    if (!entity) return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;

    runtime::DatabaseResourceRequest request;
    request.entityId = repoSnap.entityId;
    request.scope = runtime::DatabaseScope::Execute;
    request.resourceCode = runtime::DatabaseResourceCode::Entity;
    request.fields.reserve(entity->fields.size());
    for (const auto& f : entity->fields) request.fields.emplace_back(f.id);
    request.keyFields.reserve(entity->primaryKey.size());
    for (const auto& k : entity->primaryKey) request.keyFields.emplace_back(k);

    return withDatabaseSessionRequest(startedAt, context, repoSnap.sessionHandle, auth, request,
        [&](ofsn_database_session_t& session, const Deadline& deadline,
            const runtime::DatabaseOperationTarget& target) -> ofsn_status_t {
          if (target.database.schemaVersion != session.schemaVersion) return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
          return session.backend == runtime::DatabaseBackendKind::MariaDb
              ? runMariaDbRepositoryRemoveBySql(session, deadline, target, filter, output, capacity, length)
              : runSqliteRepositoryRemoveBySql(session, deadline, target, filter, output, capacity, length);
        }, repository);
  });
}

ofsn_status_t query(std::chrono::steady_clock::time_point startedAt,
    const ofsn_context_t* context, ofsn_database_session_t* sessionHandle,
    const char* statementId, std::uint64_t statementIdLength,
    const Json& parameters, std::uint64_t parametersWireSize,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* length) noexcept {
  if ((!statementId && statementIdLength) || checkOutBuffer(output, capacity, length) != OFSN_OK) {
    return OFSN_ERR_NULL_PTR;
  }
  *length = 0;
  return boundary([&]() -> ofsn_status_t {
    if (parametersWireSize > kMaxCanonicalInputBytes) return OFSN_ERR_RESOURCE_EXHAUSTED;
    if (parameters.kind != Json::Kind::object) return OFSN_ERR_INVALID_ARG;
    const std::string stmtId(statementId ? statementId : "", static_cast<std::size_t>(statementIdLength));
    if (!validIdentifierText(stmtId)) return OFSN_ERR_INVALID_ARG;

    SessionAuthSnapshot auth;
    auto status = captureSessionAuthSnapshot(sessionHandle, &auth);
    if (status != OFSN_OK) return status;

    runtime::DatabaseTarget catalogTarget;
    status = runtime::databaseTarget(context, auth.logicalDatabaseId, &catalogTarget);
    if (status != OFSN_OK) return status;
    if (catalogTarget.schemaVersion != auth.schemaVersion) return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
    if (!catalogTarget.catalog) return OFSN_ERR_PERMISSION_DENIED;
    const auto* statement = runtime::databaseStatement(*catalogTarget.catalog, stmtId);
    if (!statement || statement->scope != runtime::DatabaseScope::Query) return OFSN_ERR_PERMISSION_DENIED;

    // 校验调用方参数键与 catalog 声明参数完全一致（按声明顺序送入 Runtime 授权校验）。
    if (parameters.members.size() != statement->parameters.size()) return OFSN_ERR_INVALID_ARG;
    runtime::DatabaseResourceRequest request;
    request.statementId = stmtId;
    request.scope = runtime::DatabaseScope::Query;
    request.resourceCode = runtime::DatabaseResourceCode::Statement;
    request.parameterIds.reserve(statement->parameters.size());
    for (const auto& param : statement->parameters) {
      if (!repositoryFindMember(parameters, param.id)) return OFSN_ERR_INVALID_ARG;
      request.parameterIds.emplace_back(param.id);
    }

    return withDatabaseSessionRequest(startedAt, context, sessionHandle, auth, request,
        [&](ofsn_database_session_t& session, const Deadline& deadline,
            const runtime::DatabaseOperationTarget& target) -> ofsn_status_t {
          if (target.database.schemaVersion != session.schemaVersion) return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
          Json queryResult;
          const auto qStatus = session.backend == runtime::DatabaseBackendKind::MariaDb
              ? runMariaDbSessionQuerySql(session, deadline, target, parameters, &queryResult)
              : runSqliteSessionQuerySql(session, deadline, target, parameters, &queryResult);
          if (qStatus != OFSN_OK) return qStatus;
          return encodeResult(queryResult, generatedCanonicalEncodeQueryResult, session.limits,
              output, capacity, length, &deadline);
        }, nullptr, true);
  });
}

}  // namespace ofsl::database
