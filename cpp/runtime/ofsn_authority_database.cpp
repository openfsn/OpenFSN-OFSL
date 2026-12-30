// @aiep ofsl-runtime-authorization-system-development-plan#feature/policy-runtime
#include "ofsn_authority_state.hpp"
#include <algorithm>
#include <set>
#include <utility>

namespace ofsl::runtime {
namespace {
constexpr uint64_t databaseIdBytes = 64;

std::string_view databaseAction(DatabaseScope scope) noexcept {
  switch (scope) {
    case DatabaseScope::Create: return "database.create";
    case DatabaseScope::Open: return "database.open";
    case DatabaseScope::Query: return "database.query";
    case DatabaseScope::Execute: return "database.execute";
    case DatabaseScope::Transaction: return "database.transaction";
    case DatabaseScope::Info: return "database.info";
    case DatabaseScope::Schema: return "database.schema";
    case DatabaseScope::SqlBatch: return "database.sql_batch";
  }
  return {};
}
bool databaseId(std::string_view value) noexcept {
  return value.size() <= databaseIdBytes && validIdentityText(value.data(),value.size());
}
bool databaseIdList(const std::vector<std::string_view>& values) {
  std::set<std::string_view> seen;
  for (const auto value : values) if (!databaseId(value) || !seen.insert(value).second) return false;
  return true;
}
bool databaseMatches(const std::vector<std::string_view>& requested, const std::vector<std::string>& trusted) noexcept {
  if (requested.size() != trusted.size()) return false;
  for (size_t i = 0; i < requested.size(); ++i) if (requested[i] != trusted[i]) return false;
  return true;
}
bool noEntitySelectors(const DatabaseResourceRequest& request) noexcept {
  return request.entityId.empty() && request.fieldId.empty() && request.fields.empty()
      && request.keyFields.empty() && request.relations.empty();
}
bool noTableSelectors(const DatabaseResourceRequest& request) noexcept {
  return request.tableId.empty() && request.migrationId.empty() && request.tableIds.empty()
      && request.schemaVersion == 0;
}
bool noStatementIds(const DatabaseResourceRequest& request) noexcept {
  return request.statementId.empty() && request.sourceStatementId.empty();
}
bool noStatementSelectors(const DatabaseResourceRequest& request) noexcept {
  return noStatementIds(request) && request.parameterIds.empty();
}
bool noSequenceRoutineSelectors(const DatabaseResourceRequest& request) noexcept {
  return request.sequenceId.empty() && request.routineId.empty();
}
bool resolveFieldList(const DatabaseEntity& entity, const std::vector<std::string_view>& requested,
    std::vector<const DatabaseField*>* output) {
  if (!databaseIdList(requested)) return false;
  for (const auto id : requested) {
    const auto* field = databaseField(entity,id);
    if (!field) return false;
    output->push_back(field);
  }
  return true;
}
bool resolveRelationList(const DatabaseEntity& entity, const std::vector<std::string_view>& requested,
    std::vector<const DatabaseRelation*>* output) {
  if (!databaseIdList(requested)) return false;
  for (const auto id : requested) {
    const auto* relation = databaseRelation(entity,id);
    if (!relation) return false;
    output->push_back(relation);
  }
  return true;
}
bool resolveEntity(const DatabaseTarget& database, const DatabaseResourceRequest& request,
    DatabaseOperationTarget* target, bool fieldsRequired) {
  if (!databaseId(request.entityId) || !request.fieldId.empty() || !databaseIdList(request.keyFields)) return false;
  const auto* entity = database.catalog ? databaseEntity(*database.catalog,request.entityId) : nullptr;
  const auto* table = entity && database.catalog ? databaseTable(*database.catalog,entity->tableId) : nullptr;
  if (!entity || !table) return false;
  if (!resolveFieldList(*entity,request.fields,&target->fields)
      || !resolveRelationList(*entity,request.relations,&target->relations)) return false;
  if (!request.keyFields.empty() && !databaseMatches(request.keyFields,entity->primaryKey)) return false;
  if (fieldsRequired && request.fields.empty() && request.relations.empty() && request.keyFields.empty()) return false;
  for (const auto id : request.keyFields) {
    const auto* field = databaseField(*entity,id);
    if (!field) return false;
    target->keyFields.push_back(field);
  }
  target->entity = entity; target->table = table;
  DatabaseResolvedResource resource; resource.entity = entity; resource.table = table;
  resource.fields = target->fields; resource.relations = target->relations; resource.keyFields = target->keyFields;
  target->resources.push_back(std::move(resource));
  return true;
}
bool appendRegisteredResources(const DatabaseCatalog& catalog,
    const std::vector<DatabaseResourceReference>& references, DatabaseOperationTarget* target) {
  for (const auto& reference : references) {
    const auto* entity = databaseEntity(catalog,reference.entityId);
    const auto* table = entity ? databaseTable(catalog,entity->tableId) : nullptr;
    if (!entity || !table) return false;
    DatabaseResolvedResource resource; resource.entity = entity; resource.table = table;
    for (const auto& id : reference.fields) {
      const auto* field = databaseField(*entity,id); if (!field) return false;
      resource.fields.push_back(field);
    }
    for (const auto& id : reference.relations) {
      const auto* relation = databaseRelation(*entity,id); if (!relation) return false;
      resource.relations.push_back(relation);
    }
    target->resources.push_back(std::move(resource));
  }
  return true;
}
bool resolveStatement(const DatabaseCatalog& catalog, std::string_view id,
    const DatabaseResourceRequest& request, DatabaseOperationTarget* target, bool cursorSource) {
  if (!databaseId(id) || !databaseIdList(request.parameterIds)) return false;
  const auto* statement = databaseStatement(catalog,id);
  if (!statement || (cursorSource && statement->scope != DatabaseScope::Query)) return false;
  if (!cursorSource && request.scope != DatabaseScope::Open && request.scope != statement->scope) return false;
  if (cursorSource && request.parameterIds.empty()) {
    // fetchPage只重验已登记的source query，不重新接收打开游标时的参数。
  } else if (request.scope == DatabaseScope::Open && request.parameterIds.empty()) {
    // prepare只登记用途；执行参数在query/execute ticket中按完整有序签名再次匹配。
  } else {
    std::vector<std::string> parameterIds;
    for (const auto& parameter : statement->parameters) parameterIds.push_back(parameter.id);
    if (!databaseMatches(request.parameterIds,parameterIds)) return false;
  }
  if (!appendRegisteredResources(catalog,statement->resources,target)) return false;
  target->statement = statement;
  return true;
}
ofsn_status_t resolveDatabaseRequest(const DatabaseResourceRequest& request, DatabaseTarget database,
    DatabaseOperationTarget* target) noexcept {
  try {
    if (!target || !database.catalog || !database.schemaVersion) return OFSN_ERR_PERMISSION_DENIED;
    target->database = std::move(database);
    const auto& catalog = *target->database.catalog;
    switch (request.resourceCode) {
      case DatabaseResourceCode::Database:
        if (!noEntitySelectors(request) || !noTableSelectors(request) || !noStatementSelectors(request)
            || !noSequenceRoutineSelectors(request)
            || (request.scope != DatabaseScope::Open && request.scope != DatabaseScope::Info
                && request.scope != DatabaseScope::SqlBatch)) return OFSN_ERR_INVALID_ARG;
        return OFSN_OK;
      case DatabaseResourceCode::Entity:
      case DatabaseResourceCode::Fields: {
        if (!noTableSelectors(request) || !noStatementSelectors(request) || !noSequenceRoutineSelectors(request)
            || (request.scope != DatabaseScope::Open && request.scope != DatabaseScope::Query
                && request.scope != DatabaseScope::Execute)) return OFSN_ERR_INVALID_ARG;
        if (request.resourceCode == DatabaseResourceCode::Entity && !request.relations.empty()) return OFSN_ERR_INVALID_ARG;
        if (request.resourceCode == DatabaseResourceCode::Fields && request.scope == DatabaseScope::Open) return OFSN_ERR_INVALID_ARG;
        if (request.scope == DatabaseScope::Open
            && (!request.fields.empty() || !request.keyFields.empty() || !request.relations.empty())) return OFSN_ERR_INVALID_ARG;
        if (!resolveEntity(target->database,request,target,request.resourceCode == DatabaseResourceCode::Fields))
          return OFSN_ERR_PERMISSION_DENIED;
        return OFSN_OK;
      }
      case DatabaseResourceCode::Statement: {
        if (!noEntitySelectors(request) || !noTableSelectors(request) || !noSequenceRoutineSelectors(request)
            || request.statementId.empty() || !request.sourceStatementId.empty()
            || (request.scope != DatabaseScope::Open && request.scope != DatabaseScope::Query
                && request.scope != DatabaseScope::Execute)) return OFSN_ERR_INVALID_ARG;
        return resolveStatement(catalog,request.statementId,request,target,false)
            ? OFSN_OK : OFSN_ERR_PERMISSION_DENIED;
      }
      case DatabaseResourceCode::Provision:
      case DatabaseResourceCode::Handle:
        return OFSN_ERR_INVALID_ARG;
      case DatabaseResourceCode::SchemaObject: {
        if (!noEntitySelectors(request) || !noStatementSelectors(request) || !noSequenceRoutineSelectors(request)
            || request.scope != DatabaseScope::Schema || !request.fieldId.empty()) return OFSN_ERR_INVALID_ARG;
        if (!request.migrationId.empty()) {
          target->migration = databaseMigration(catalog,request.migrationId);
          if (!target->migration) return OFSN_ERR_PERMISSION_DENIED;
          if (request.schemaVersion && target->migration->toVersion != request.schemaVersion) return OFSN_ERR_PERMISSION_DENIED;
        } else if (request.schemaVersion) {
          const auto found = std::find_if(catalog.migrations.begin(),catalog.migrations.end(),[&](const auto& migration) {
            return migration.toVersion == request.schemaVersion;
          });
          if (found != catalog.migrations.end()) target->migration = &*found;
          else if (request.schemaVersion != target->database.schemaVersion) return OFSN_ERR_PERMISSION_DENIED;
        }
        if (target->migration && (!request.tableId.empty()
            || (!request.tableIds.empty() && !databaseMatches(request.tableIds,target->migration->tableIds))))
          return OFSN_ERR_INVALID_ARG;
        if (!request.tableId.empty() && !request.tableIds.empty()) return OFSN_ERR_INVALID_ARG;
        if (!request.tableId.empty()) {
          if (!databaseId(request.tableId)) return OFSN_ERR_INVALID_ARG;
          target->table = databaseTable(catalog,request.tableId);
          if (!target->table) return OFSN_ERR_PERMISSION_DENIED;
          target->tables.push_back(target->table);
        } else if (target->migration) {
          for (const auto& id : target->migration->tableIds) {
            const auto* table = databaseTable(catalog,id); if (!table) return OFSN_ERR_PERMISSION_DENIED;
            target->tables.push_back(table);
          }
        } else if (!request.tableIds.empty()) {
          if (!databaseIdList(request.tableIds)) return OFSN_ERR_INVALID_ARG;
          for (const auto id : request.tableIds) {
            const auto* table = databaseTable(catalog,id); if (!table) return OFSN_ERR_PERMISSION_DENIED;
            target->tables.push_back(table);
          }
        } else {
          for (const auto& table : catalog.tables) target->tables.push_back(&table);
        }
        return OFSN_OK;
      }
      case DatabaseResourceCode::Sequence:
        if (!noEntitySelectors(request) || !noTableSelectors(request) || !noStatementSelectors(request)
            || !request.routineId.empty() || request.sequenceId.empty()
            || request.scope != DatabaseScope::Execute) return OFSN_ERR_INVALID_ARG;
        target->sequence = databaseSequence(catalog,request.sequenceId);
        return target->sequence ? OFSN_OK : OFSN_ERR_PERMISSION_DENIED;
      case DatabaseResourceCode::Routine: {
        if (!noEntitySelectors(request) || !noTableSelectors(request) || !noStatementIds(request)
            || !request.sequenceId.empty() || !databaseId(request.routineId)
            || !databaseIdList(request.parameterIds)) return OFSN_ERR_INVALID_ARG;
        target->routine = databaseRoutine(catalog,request.routineId);
        if (!target->routine || target->routine->scope != request.scope
            || (request.scope != DatabaseScope::Query && request.scope != DatabaseScope::Execute))
          return OFSN_ERR_PERMISSION_DENIED;
        std::vector<std::string> parameterIds;
        for (const auto& parameter : target->routine->parameters) parameterIds.push_back(parameter.id);
        if (!databaseMatches(request.parameterIds,parameterIds)
            || !appendRegisteredResources(catalog,target->routine->resources,target)) return OFSN_ERR_PERMISSION_DENIED;
        return OFSN_OK;
      }
      case DatabaseResourceCode::Blob: {
        if (!databaseId(request.entityId) || !databaseId(request.fieldId) || !databaseIdList(request.keyFields)
            || !request.fields.empty() || !request.relations.empty() || !request.tableId.empty()
            || !request.tableIds.empty() || !request.statementId.empty() || !request.migrationId.empty()
            || !request.sequenceId.empty() || !request.routineId.empty() || !request.sourceStatementId.empty()
            || !request.parameterIds.empty() || request.schemaVersion) return OFSN_ERR_INVALID_ARG;
        const auto expectedScope = request.blobMode == DatabaseBlobMode::ReadOnly ? DatabaseScope::Query
            : request.blobMode == DatabaseBlobMode::ReadWrite ? DatabaseScope::Execute : DatabaseScope::Create;
        if (expectedScope == DatabaseScope::Create
            || (request.scope != DatabaseScope::Open && request.scope != expectedScope)) return OFSN_ERR_INVALID_ARG;
        const auto found = std::find_if(catalog.blobs.begin(),catalog.blobs.end(),[&](const auto& blob) {
          return blob.entityId == request.entityId && blob.fieldId == request.fieldId;
        });
        if (found == catalog.blobs.end() || std::find(found->modes.begin(),found->modes.end(),request.blobMode) == found->modes.end()
            || !databaseMatches(request.keyFields,found->keyFields)) return OFSN_ERR_PERMISSION_DENIED;
        target->blob = &*found; target->entity = databaseEntity(catalog,found->entityId);
        target->table = target->entity ? databaseTable(catalog,target->entity->tableId) : nullptr;
        if (!target->entity || !target->table) return OFSN_ERR_PERMISSION_DENIED;
        for (const auto& id : found->keyFields) {
          const auto* field = databaseField(*target->entity,id); if (!field) return OFSN_ERR_PERMISSION_DENIED;
          target->keyFields.push_back(field);
        }
        const auto* blobField = databaseField(*target->entity,found->fieldId);
        if (!blobField) return OFSN_ERR_PERMISSION_DENIED;
        target->fields.push_back(blobField);
        DatabaseResolvedResource resource; resource.entity = target->entity; resource.table = target->table;
        resource.fields = target->fields; resource.keyFields = target->keyFields;
        target->resources.push_back(std::move(resource));
        return OFSN_OK;
      }
      case DatabaseResourceCode::CursorSource: {
        if (request.scope != DatabaseScope::Query || !noTableSelectors(request) || !request.statementId.empty()
            || !request.sequenceId.empty() || !request.routineId.empty() || !request.fieldId.empty()) return OFSN_ERR_INVALID_ARG;
        if (request.cursorSourceCode == DatabaseResourceCode::Statement) {
          if (!noEntitySelectors(request) || request.sourceStatementId.empty() || !request.parameterIds.empty()) return OFSN_ERR_INVALID_ARG;
          return resolveStatement(catalog,request.sourceStatementId,request,target,true)
              ? OFSN_OK : OFSN_ERR_PERMISSION_DENIED;
        }
        if (!request.sourceStatementId.empty() || !request.parameterIds.empty()) return OFSN_ERR_INVALID_ARG;
        if (request.cursorSourceCode != DatabaseResourceCode::Entity
            && request.cursorSourceCode != DatabaseResourceCode::Fields) return OFSN_ERR_INVALID_ARG;
        if (request.cursorSourceCode == DatabaseResourceCode::Entity && !request.relations.empty()) return OFSN_ERR_INVALID_ARG;
        if (!resolveEntity(target->database,request,target,request.cursorSourceCode == DatabaseResourceCode::Fields))
          return OFSN_ERR_PERMISSION_DENIED;
        return OFSN_OK;
      }
      case DatabaseResourceCode::Transaction:
        if (!noEntitySelectors(request) || !noTableSelectors(request) || !noStatementSelectors(request)
            || !noSequenceRoutineSelectors(request) || request.scope != DatabaseScope::Transaction) return OFSN_ERR_INVALID_ARG;
        return OFSN_OK;
    }
    return OFSN_ERR_INVALID_ARG;
  } catch (...) { return statusFromException(std::current_exception()); }
}
}

ofsn_status_t beginDatabaseOperation(const ofsn_context_t* context, const DatabaseResourceRequest* request,
    DatabaseOperationTarget* output) noexcept {
  if (!context || !request || !output) return OFSN_ERR_NULL_PTR;
  if (output->ticket) return OFSN_ERR_BUSY;
  if (!databaseId(request->logicalDatabaseId)) return OFSN_ERR_INVALID_ARG;
  if (request->resourceCode != DatabaseResourceCode::Database
      || (request->scope != DatabaseScope::Open && request->scope != DatabaseScope::Info)) return OFSN_ERR_INVALID_ARG;
  DatabaseTarget database; auto status = databaseTarget(context,request->logicalDatabaseId,&database);
  if (status != OFSN_OK) return status;
  DatabaseOperationTarget target;
  status = resolveDatabaseRequest(*request,std::move(database),&target);
  if (status != OFSN_OK) return status;
  const auto action = databaseAction(request->scope);
  if (action.empty()) return OFSN_ERR_INVALID_ARG;
  status = beginOperation(nullptr,0,context,target.database.uri,action,&target.ticket,&target.database.owner);
  if (status != OFSN_OK) return status;
  *output = std::move(target);
  return OFSN_OK;
}

ofsn_status_t beginDatabaseSessionOperation(const ofsn_context_t* context, const uint8_t* resource,
    uint64_t resourceLength, const void* expectedIdentity, const DatabaseResourceRequest* request,
    DatabaseOperationTarget* output) noexcept {
  if (!context || !request || !output) return OFSN_ERR_NULL_PTR;
  if (output->ticket) return OFSN_ERR_BUSY;
  if (!databaseId(request->logicalDatabaseId)) return OFSN_ERR_INVALID_ARG;
  if (request->scope == DatabaseScope::Create || request->resourceCode == DatabaseResourceCode::Provision
      || request->resourceCode == DatabaseResourceCode::Handle) return OFSN_ERR_INVALID_ARG;
  DatabaseTarget database; auto status = databaseTarget(context,request->logicalDatabaseId,&database);
  if (status != OFSN_OK) return status;
  DatabaseOperationTarget target;
  status = resolveDatabaseRequest(*request,std::move(database),&target);
  if (status != OFSN_OK) return status;
  const auto action = databaseAction(request->scope);
  if (action.empty()) return OFSN_ERR_INVALID_ARG;
  try {
    std::vector<std::string_view> additionalScopes;
    if (request->resourceCode == DatabaseResourceCode::Statement && request->scope == DatabaseScope::Open) {
      if (!target.statement) return OFSN_ERR_PERMISSION_DENIED;
      additionalScopes.push_back(databaseAction(target.statement->scope));
    } else if (request->resourceCode == DatabaseResourceCode::Routine) {
      additionalScopes.push_back(databaseAction(DatabaseScope::Open));
    } else if (request->resourceCode == DatabaseResourceCode::Blob && request->scope == DatabaseScope::Open) {
      additionalScopes.push_back(databaseAction(request->blobMode == DatabaseBlobMode::ReadOnly
          ? DatabaseScope::Query : DatabaseScope::Execute));
    }
    if (std::any_of(additionalScopes.begin(),additionalScopes.end(),[](std::string_view value) { return value.empty(); }))
      return OFSN_ERR_INVALID_ARG;
    status = beginOwnedResourceOperationWithScopes(reinterpret_cast<const uint8_t*>(target.database.ownerToken.data()),
        target.database.ownerToken.size(),context,resource,resourceLength,ResourceKind::DatabaseSession,
        expectedIdentity,action,additionalScopes,&target.ticket);
    if (status != OFSN_OK) return status;
    if (!target.ticket.state_ || target.ticket.state_->uri != target.database.uri
        || !target.ticket.state_->owner || target.ticket.state_->owner->incarnation != target.database.owner
        || !target.ticket.state_->resource || target.ticket.state_->resource->rootId != target.database.rootId) {
      target.ticket.abort();
      return OFSN_ERR_PERMISSION_DENIED;
    }
    *output = std::move(target);
    return OFSN_OK;
  } catch (...) { return statusFromException(std::current_exception()); }
}

ofsn_status_t beginDatabaseCreate(const ofsn_context_t* context, std::string_view logicalDatabaseId,
    uint32_t requestedSchemaVersion, DatabaseTarget* output, OperationTicket* ticket) noexcept {
  if (!context || !output || !ticket) return OFSN_ERR_NULL_PTR;
  if (*ticket) return OFSN_ERR_BUSY;
  if (!databaseId(logicalDatabaseId) || !requestedSchemaVersion) return OFSN_ERR_INVALID_ARG;
  DatabaseTarget target; auto status = databaseTarget(context,logicalDatabaseId,&target);
  if (status != OFSN_OK) return status;
  if (!target.catalog || target.schemaVersion != requestedSchemaVersion) return OFSN_ERR_PERMISSION_DENIED;
  status = beginOperation(nullptr,0,context,target.uri,databaseAction(DatabaseScope::Create),ticket,&target.owner);
  if (status != OFSN_OK) return status;
  *output = std::move(target);
  return OFSN_OK;
}
}
