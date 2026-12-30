// @aiep ofsl-plan-0007-database-sqlite-mysql-unified-api#feature/db-query
#include "database_internal.h"
#include "database_repository_mutation.hpp"
#include "database_repository_sql.hpp"
#include "database_session_internal.hpp"

#include <algorithm>

namespace ofsl::database {
namespace {
using core_internal::RepositoryLease;
using core_internal::RepositorySnapshot;
using core_internal::SessionAuthSnapshot;
using core_internal::captureSessionAuthSnapshot;
using core_internal::withDatabaseSessionRequest;

ofsn_status_t checkRepositoryOutput(std::uint8_t* output, std::uint64_t capacity,
    std::uint64_t* length) noexcept {
  if (!length || (!output && capacity)) return OFSN_ERR_NULL_PTR;
  return OFSN_OK;
}

ofsn_status_t validateRepositoryFindEntityId(const Json& entityId,
    const runtime::DatabaseEntity& entity) {
  if (entityId.kind != Json::Kind::object || entityId.members.size() != 1) return OFSN_ERR_INVALID_ARG;
  const auto& key = ofstd::canonicalJsonMember(entityId, "key");
  if (key.kind != Json::Kind::object || key.members.size() != entity.primaryKey.size()) return OFSN_ERR_INVALID_ARG;
  for (const auto& keyField : entity.primaryKey) {
    const auto found = std::lower_bound(key.members.begin(), key.members.end(), keyField,
        [](const auto& member, const std::string& name) { return member.first < name; });
    if (found == key.members.end() || found->first != keyField) return OFSN_ERR_INVALID_ARG;
  }
  return OFSN_OK;
}

ofsn_status_t repositoryFind(std::chrono::steady_clock::time_point startedAt,
    const ofsn_context_t* context, ofsn_database_repository_t* repository,
    const Json& input, std::uint64_t wireSize, std::uint8_t* output,
    std::uint64_t capacity, std::uint64_t* length, std::int32_t* outPresent) noexcept {
  if (!outPresent) return OFSN_ERR_NULL_PTR;
  *outPresent = 0;
  const auto outputStatus = checkRepositoryOutput(output, capacity, length);
  if (outputStatus != OFSN_OK) return outputStatus;
  *length = 0;
  return boundary([&]() -> ofsn_status_t {
    if (wireSize > 1048576ULL) return OFSN_ERR_RESOURCE_EXHAUSTED;
    RepositorySnapshot repositorySnapshot;
    RepositoryLease repositoryLease(repository, &repositorySnapshot);
    if (repositoryLease.status() != OFSN_OK) return repositoryLease.status();

    SessionAuthSnapshot auth;
    auto status = captureSessionAuthSnapshot(repositorySnapshot.sessionHandle, &auth);
    if (status != OFSN_OK) return status;
    runtime::DatabaseTarget catalogTarget;
    status = runtime::databaseTarget(context, auth.logicalDatabaseId, &catalogTarget);
    if (status != OFSN_OK) return status;
    if (catalogTarget.schemaVersion != auth.schemaVersion) return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
    if (!catalogTarget.catalog) return OFSN_ERR_PERMISSION_DENIED;
    const auto* entity = runtime::databaseEntity(*catalogTarget.catalog, repositorySnapshot.entityId);
    if (!entity) return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;

    status = validateRepositoryFindEntityId(input, *entity);
    if (status != OFSN_OK) return status;

    runtime::DatabaseResourceRequest request;
    request.entityId = repositorySnapshot.entityId;
    request.scope = runtime::DatabaseScope::Query;
    request.resourceCode = runtime::DatabaseResourceCode::Fields;
    request.fields.reserve(entity->fields.size());
    for (const auto& field : entity->fields) request.fields.emplace_back(field.id);
    request.keyFields.reserve(entity->primaryKey.size());
    for (const auto& field : entity->primaryKey) request.keyFields.emplace_back(field);
    return withDatabaseSessionRequest(startedAt, context, repositorySnapshot.sessionHandle, auth, request,
        [&](ofsn_database_session_t& session, const Deadline& deadline,
            const runtime::DatabaseOperationTarget& target) -> ofsn_status_t {
          if (target.database.schemaVersion != session.schemaVersion) return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
          if (!target.entity || target.entity->id != repositorySnapshot.entityId
              || target.fields.size() != entity->fields.size()
              || target.keyFields.size() != entity->primaryKey.size()) return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
          Json row;
          const auto queryStatus = runRepositoryFindSql(session, deadline, target, input,
              static_cast<std::uint64_t>(session.limits.maxResultBytes), &row);
          if (queryStatus != OFSN_OK) return queryStatus;
          if (row.kind == Json::Kind::null_value) {
            *length = 0;
            *outPresent = 0;
            return OFSN_OK;
          }
          const auto encodeStatus = encodeResult(row, generatedCanonicalEncodeEntityRow, session.limits,
              output, capacity, length, &deadline);
          if (encodeStatus == OFSN_OK || encodeStatus == OFSN_ERR_BUFFER_TOO_SMALL) *outPresent = 1;
          return encodeStatus;
        }, repository);
  });
}

}  // namespace

ofsn_status_t find(std::chrono::steady_clock::time_point startedAt,
    const ofsn_context_t* context, ofsn_database_repository_t* repository,
    const Json& entityId, std::uint64_t wireSize, std::uint8_t* output,
    std::uint64_t capacity, std::uint64_t* length, std::int32_t* outPresent) noexcept {
  return repositoryFind(startedAt, context, repository, entityId, wireSize,
      output, capacity, length, outPresent);
}

ofsn_status_t insert(std::chrono::steady_clock::time_point startedAt,
    const ofsn_context_t* context, ofsn_database_repository_t* repository,
    const ofstd::CanonicalJsonValue& record, std::uint64_t wireSize,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* length) noexcept {
  if (checkRepositoryOutput(output, capacity, length) != OFSN_OK) return OFSN_ERR_NULL_PTR;
  *length = 0;
  if (wireSize > 1048576ULL) return OFSN_ERR_RESOURCE_EXHAUSTED;
  if (record.kind != Json::Kind::object || record.members.empty()) return OFSN_ERR_INVALID_ARG;
  return boundary([&]() -> ofsn_status_t {
    RepositorySnapshot repositorySnapshot;
    RepositoryLease repositoryLease(repository, &repositorySnapshot);
    if (repositoryLease.status() != OFSN_OK) return repositoryLease.status();

    SessionAuthSnapshot auth;
    auto status = captureSessionAuthSnapshot(repositorySnapshot.sessionHandle, &auth);
    if (status != OFSN_OK) return status;
    runtime::DatabaseTarget catalogTarget;
    status = runtime::databaseTarget(context, auth.logicalDatabaseId, &catalogTarget);
    if (status != OFSN_OK) return status;
    if (catalogTarget.schemaVersion != auth.schemaVersion) return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
    if (!catalogTarget.catalog) return OFSN_ERR_PERMISSION_DENIED;
    const auto* entity = runtime::databaseEntity(*catalogTarget.catalog, repositorySnapshot.entityId);
    if (!entity) return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;

    runtime::DatabaseResourceRequest request;
    request.entityId = repositorySnapshot.entityId;
    request.scope = runtime::DatabaseScope::Execute;
    request.resourceCode = runtime::DatabaseResourceCode::Fields;
    request.fields.reserve(record.members.size());
    for (const auto& member : record.members) request.fields.emplace_back(member.first);
    request.keyFields.reserve(entity->primaryKey.size());
    for (const auto& field : entity->primaryKey) request.keyFields.emplace_back(field);
    return withDatabaseSessionRequest(startedAt, context, repositorySnapshot.sessionHandle, auth, request,
        [&](ofsn_database_session_t& session, const Deadline& deadline,
            const runtime::DatabaseOperationTarget& target) -> ofsn_status_t {
          if (target.database.schemaVersion != session.schemaVersion) return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
          if (!target.entity || target.entity->id != repositorySnapshot.entityId
              || target.fields.size() != record.members.size() || !target.relations.empty())
            return OFSN_ERR_PERMISSION_DENIED;
          for (std::size_t i = 0; i < record.members.size(); ++i) {
            if (!target.fields[i] || target.fields[i]->id != record.members[i].first)
              return OFSN_ERR_PERMISSION_DENIED;
          }
          if (target.keyFields.size() != entity->primaryKey.size()) return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
          for (std::size_t i = 0; i < entity->primaryKey.size(); ++i) {
            if (!target.keyFields[i] || target.keyFields[i]->id != entity->primaryKey[i])
              return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
          }
          return runRepositoryInsertSql(session, deadline, target, record, output, capacity, length);
        }, repository);
  });
}
// generated database C ABI 的 repository.update typed operation 锚点。
static ofsn_status_t updateRepositoryWithResult(std::chrono::steady_clock::time_point startedAt,
    const ofsn_context_t* context, ofsn_database_repository_t* repository,
    const Json& entityId, std::uint64_t entityIdWireSize, const Json& patch,
    std::uint64_t patchWireSize, std::uint8_t* output,
    std::uint64_t capacity, std::uint64_t* length) noexcept {
  if (checkRepositoryOutput(output, capacity, length) != OFSN_OK) return OFSN_ERR_NULL_PTR;
  *length = 0;
  if (patch.kind != Json::Kind::object || patch.members.empty()) return OFSN_ERR_INVALID_ARG;
  return boundary([&]() -> ofsn_status_t {
    RepositorySnapshot repositorySnapshot;
    RepositoryLease repositoryLease(repository, &repositorySnapshot);
    if (repositoryLease.status() != OFSN_OK) return repositoryLease.status();

    SessionAuthSnapshot auth;
    auto status = captureSessionAuthSnapshot(repositorySnapshot.sessionHandle, &auth);
    if (status != OFSN_OK) return status;
    runtime::DatabaseTarget catalogTarget;
    status = runtime::databaseTarget(context, auth.logicalDatabaseId, &catalogTarget);
    if (status != OFSN_OK) return status;
    if (catalogTarget.schemaVersion != auth.schemaVersion) return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
    if (!catalogTarget.catalog) return OFSN_ERR_PERMISSION_DENIED;
    const auto* entity = runtime::databaseEntity(*catalogTarget.catalog, repositorySnapshot.entityId);
    if (!entity) return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
    for (const auto& member : patch.members) {
      if (!runtime::databaseField(*entity, member.first)) return OFSN_ERR_INVALID_ARG;
    }

    status = validateRepositoryFindEntityId(entityId, *entity);
    if (status != OFSN_OK) return status;

    runtime::DatabaseResourceRequest request;
    request.entityId = repositorySnapshot.entityId;
    request.scope = runtime::DatabaseScope::Execute;
    request.resourceCode = runtime::DatabaseResourceCode::Fields;
    request.fields.reserve(patch.members.size());
    for (const auto& member : patch.members) request.fields.emplace_back(member.first);
    request.keyFields.reserve(entity->primaryKey.size());
    for (const auto& field : entity->primaryKey) request.keyFields.emplace_back(field);
    return withDatabaseSessionRequest(startedAt, context, repositorySnapshot.sessionHandle, auth, request,
        [&](ofsn_database_session_t& session, const Deadline& deadline,
            const runtime::DatabaseOperationTarget& target) -> ofsn_status_t {
          if (target.database.schemaVersion != session.schemaVersion) return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
          if (!target.entity || target.entity->id != repositorySnapshot.entityId
              || target.fields.size() != patch.members.size()
              || target.keyFields.size() != entity->primaryKey.size() || !target.relations.empty())
            return OFSN_ERR_PERMISSION_DENIED;
          for (std::size_t i = 0; i < patch.members.size(); ++i)
            if (!target.fields[i] || target.fields[i]->id != patch.members[i].first)
              return OFSN_ERR_PERMISSION_DENIED;
          for (std::size_t i = 0; i < entity->primaryKey.size(); ++i)
            if (!target.keyFields[i] || target.keyFields[i]->id != entity->primaryKey[i])
              return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
          // 两个 canonical JSON 参数仍共用 1 MiB wire 上限；实际绑定预算由 binder 单独计算。
          if (entityIdWireSize > 1048576ULL || patchWireSize > 1048576ULL - entityIdWireSize)
            return OFSN_ERR_RESOURCE_EXHAUSTED;
          return runRepositoryUpdateSql(session, deadline, target, entityId, patch,
              output, capacity, length);
        }, repository);
  });
}

ofsn_status_t update(std::chrono::steady_clock::time_point startedAt,
    const ofsn_context_t* context, ofsn_database_repository_t* repository,
    const Json& entityId, std::uint64_t entityIdWireSize, const Json& patch,
    std::uint64_t patchWireSize, std::uint8_t* output, std::uint64_t capacity,
    std::uint64_t* length) noexcept {
  return updateRepositoryWithResult(startedAt, context, repository, entityId,
      entityIdWireSize, patch, patchWireSize, output, capacity, length);
}

}  // namespace ofsl::database
