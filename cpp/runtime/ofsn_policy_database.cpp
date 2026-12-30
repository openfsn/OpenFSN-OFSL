// @aiep ofsl-runtime-authorization-system-development-plan#feature/policy-runtime
// 校验授权策略中的数据库映射及可信实体目录。
#include "ofsn_authority_state.hpp"
#include "ofsn_utf8.h"
#include <algorithm>
#include <cctype>
#include <limits>
#include <set>

namespace ofsl::runtime::policy {
namespace {
std::string databaseText(const Json& value, uint64_t limit, bool physical = false) {
  const auto& result = value.string();
  if (!validIdentityText(result.data(),result.size()) || result.size() > limit) fail();
  if (physical) for (size_t i = 0; i < result.size(); ++i) {
    const auto c = static_cast<unsigned char>(result[i]);
    if (!((c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || c == '_'
        || (i && c >= '0' && c <= '9'))) fail();
  }
  return result;
}
std::string databaseSql(const Json& value, uint64_t limit) {
  const auto& result = value.string();
  if (result.empty() || result.size() > limit || !is_valid_utf8(
      reinterpret_cast<const uint8_t*>(result.data()),result.size())) fail();
  bool hasCode = false;
  for (const auto raw : result) {
    const auto c = static_cast<unsigned char>(raw);
    if (c == 0 || c == 0x7f || (c < 0x20 && c != '\t' && c != '\r' && c != '\n')) fail();
    if (!std::isspace(c)) hasCode = true;
  }
  if (!hasCode) fail();
  return result;
}
void databaseArray(const Json& value, uint64_t maximum = 1024) {
  if (value.kind != Json::Kind::Array) fail();
  if (value.array.size() > maximum) fail(OFSN_ERR_RESOURCE_EXHAUSTED);
}
bool databaseFlag(const Json& value) {
  const auto number = value.number(); if (number > 1) fail(); return number != 0;
}
DatabaseValueTag databaseTag(const Json& value) {
  const auto& tag = value.string();
  if (tag == "NULL") return DatabaseValueTag::Null;
  if (tag == "BOOL") return DatabaseValueTag::Bool;
  if (tag == "INT64") return DatabaseValueTag::Int64;
  if (tag == "UINT64") return DatabaseValueTag::UInt64;
  if (tag == "FLOAT64") return DatabaseValueTag::Float64;
  if (tag == "TEXT") return DatabaseValueTag::Text;
  if (tag == "BYTES") return DatabaseValueTag::Bytes;
  if (tag == "DECIMAL_TEXT") return DatabaseValueTag::DecimalText;
  if (tag == "DATE") return DatabaseValueTag::Date;
  if (tag == "UTC_DATETIME") return DatabaseValueTag::UtcDateTime;
  fail();
}
DatabaseScope databaseReadWriteScope(const Json& value) {
  const auto& scope = value.string();
  if (scope == "query") return DatabaseScope::Query;
  if (scope == "execute") return DatabaseScope::Execute;
  fail();
}
DatabaseRoutineKind databaseRoutineKind(const Json& value) {
  const auto& kind = value.string();
  if (kind == "FUNCTION") return DatabaseRoutineKind::Function;
  if (kind == "PROCEDURE") return DatabaseRoutineKind::Procedure;
  fail();
}
std::string databaseReferentialAction(const Json& value) {
  const auto& action = value.string();
  if (action != "NO_ACTION" && action != "RESTRICT" && action != "CASCADE" && action != "SET_NULL") fail();
  return action;
}
std::vector<std::string> databaseStringList(const Json& value, uint64_t limit, uint64_t maximum = 1024,
    bool physical = false) {
  databaseArray(value,maximum); std::vector<std::string> result; std::set<std::string> seen;
  for (const auto& item : value.array) {
    auto next = databaseText(item,limit,physical);
    if (!seen.insert(next).second) fail();
    result.push_back(std::move(next));
  }
  return result;
}
std::vector<DatabaseValueDefinition> databaseValueDefinitions(const Json& value, const Limits& limits) {
  databaseArray(value); std::vector<DatabaseValueDefinition> result; std::set<std::string> seen;
  for (const auto& item : value.array) {
    item.shape({"id","tag","nullable","maximumBytes"});
    DatabaseValueDefinition next{databaseText(item.at("id"),limits.idBytes),databaseTag(item.at("tag")),
        databaseFlag(item.at("nullable")),item.at("maximumBytes").number()};
    const bool variable = next.tag == DatabaseValueTag::Text || next.tag == DatabaseValueTag::Bytes
        || next.tag == DatabaseValueTag::DecimalText || next.tag == DatabaseValueTag::Date
        || next.tag == DatabaseValueTag::UtcDateTime;
    if (next.tag == DatabaseValueTag::Null || !seen.insert(next.id).second
        || (variable && (!next.maximumBytes || next.maximumBytes > limits.policyJsonBytes))
        || (!variable && next.maximumBytes)) fail();
    result.push_back(std::move(next));
  }
  return result;
}
std::vector<DatabaseResourceReference> databaseResources(const Json& value, const Limits& limits) {
  databaseArray(value); std::vector<DatabaseResourceReference> result; std::set<std::string> seen;
  for (const auto& item : value.array) {
    item.shape({"entityId","fields","relations"});
    DatabaseResourceReference next;
    next.entityId = databaseText(item.at("entityId"),limits.idBytes);
    if (!seen.insert(next.entityId).second) fail();
    next.fields = databaseStringList(item.at("fields"),limits.idBytes);
    next.relations = databaseStringList(item.at("relations"),limits.idBytes);
    result.push_back(std::move(next));
  }
  return result;
}
void validateDatabaseResources(const DatabaseCatalog& catalog, const std::vector<DatabaseResourceReference>& resources) {
  for (const auto& resource : resources) {
    const auto* entity = databaseEntity(catalog,resource.entityId); if (!entity) fail();
    for (const auto& field : resource.fields) if (!databaseField(*entity,field)) fail();
    for (const auto& relation : resource.relations) if (!databaseRelation(*entity,relation)) fail();
  }
}
bool databaseKeyColumns(const DatabaseTable& table, const std::vector<std::string>& columns) {
  if (!columns.empty() && columns == table.primaryKey) return true;
  return std::any_of(table.indexes.begin(),table.indexes.end(),[&](const auto& index) {
    return index.unique && index.columns == columns;
  });
}
bool databaseForeignKeyMatches(const DatabaseTable& table, std::string_view targetTable,
    const std::vector<std::string>& columns, const std::vector<std::string>& targetColumns) {
  return std::any_of(table.foreignKeys.begin(),table.foreignKeys.end(),[&](const auto& item) {
    return item.targetTableId == targetTable && item.columns == columns && item.targetColumns == targetColumns;
  });
}
void validateDatabaseTables(const DatabaseCatalog& catalog) {
  for (const auto& table : catalog.tables) {
    for (const auto& column : table.primaryKey) if (!databaseColumn(table,column)) fail();
    std::set<std::string> foreignIds, foreignNames, indexIds;
    for (const auto& foreignKey : table.foreignKeys) {
      const auto* target = databaseTable(catalog,foreignKey.targetTableId);
      if (!target || !foreignIds.insert(foreignKey.id).second || !foreignNames.insert(foreignKey.physicalName).second
          || foreignKey.columns.empty()
          || foreignKey.columns.size() != foreignKey.targetColumns.size()) fail();
      for (const auto& column : foreignKey.columns) if (!databaseColumn(table,column)) fail();
      for (const auto& column : foreignKey.targetColumns) if (!databaseColumn(*target,column)) fail();
      if (!databaseKeyColumns(*target,foreignKey.targetColumns)) fail();
      if (foreignKey.onDelete == "SET_NULL" || foreignKey.onUpdate == "SET_NULL")
        for (const auto& id : foreignKey.columns) if (!databaseColumn(table,id)->nullable) fail();
    }
    for (const auto& index : table.indexes) {
      if (!indexIds.insert(index.id).second || index.columns.empty()) fail();
      for (const auto& column : index.columns) if (!databaseColumn(table,column)) fail();
    }
  }
}
uint64_t databaseJsonNodes(const Json& value) {
  uint64_t nodes = 1;
  const auto append = [&](uint64_t count) {
    if (count > (std::numeric_limits<uint64_t>::max)() - nodes) fail(OFSN_ERR_RESOURCE_EXHAUSTED);
    nodes += count;
  };
  if (value.kind == Json::Kind::Array) {
    for (const auto& item : value.array) append(databaseJsonNodes(item));
  } else if (value.kind == Json::Kind::Object) {
    for (const auto& item : value.object) {
      append(1);
      append(databaseJsonNodes(item.second));
    }
  }
  return nodes;
}
uint64_t databaseRetainedEstimate(const Json& value) {
  const auto serializedBytes = static_cast<uint64_t>(canonical(value).size());
  constexpr uint64_t baseBytes = 4096, nodeBytes = 256, textMultiplier = 8;
  const auto maximum = (std::numeric_limits<uint64_t>::max)();
  if (serializedBytes > (maximum - baseBytes) / textMultiplier) fail(OFSN_ERR_RESOURCE_EXHAUSTED);
  uint64_t bytes = baseBytes + serializedBytes * textMultiplier;
  const auto nodes = databaseJsonNodes(value);
  if (nodes > (maximum - bytes) / nodeBytes) fail(OFSN_ERR_RESOURCE_EXHAUSTED);
  return bytes + nodes * nodeBytes;
}
}

std::shared_ptr<const DatabaseCatalog> parseDatabaseCatalog(const Json& value, const Limits& limits, uint32_t schemaVersion) {
  value.shape({"entities","tables","statements","migrations","sequences","routines","blobs"});
  auto catalog = std::make_shared<DatabaseCatalog>();
  const auto& tables = value.at("tables"); databaseArray(tables);
  std::set<std::string> tableIds, physicalTables;
  for (const auto& item : tables.array) {
    item.shape({"id","physicalName","kind","columns","primaryKey","foreignKeys","indexes"});
    DatabaseTable table; table.id = databaseText(item.at("id"),limits.idBytes);
    table.physicalName = databaseText(item.at("physicalName"),limits.idBytes,true);
    table.kind = item.at("kind").string();
    if ((table.kind != "TABLE" && table.kind != "VIEW") || !tableIds.insert(table.id).second
        || !physicalTables.insert(table.physicalName).second) fail();
    const auto& columns = item.at("columns"); databaseArray(columns);
    std::set<std::string> columnIds, physicalColumns;
    for (const auto& column : columns.array) {
      column.shape({"id","physicalName","tag","nullable","generated"});
      DatabaseColumn next{databaseText(column.at("id"),limits.idBytes),
          databaseText(column.at("physicalName"),limits.idBytes,true),databaseTag(column.at("tag")),
          databaseFlag(column.at("nullable")),databaseFlag(column.at("generated"))};
      if (next.tag == DatabaseValueTag::Null || !columnIds.insert(next.id).second
          || !physicalColumns.insert(next.physicalName).second) fail();
      table.columns.push_back(std::move(next));
    }
    table.primaryKey = databaseStringList(item.at("primaryKey"),limits.idBytes,128);
    const auto& foreignKeys = item.at("foreignKeys"); databaseArray(foreignKeys);
    for (const auto& foreignKey : foreignKeys.array) {
      foreignKey.shape({"id","physicalName","columns","targetTableId","targetColumns","onDelete","onUpdate"});
      DatabaseForeignKey next{databaseText(foreignKey.at("id"),limits.idBytes),
          databaseText(foreignKey.at("physicalName"),limits.idBytes,true),
          databaseText(foreignKey.at("targetTableId"),limits.idBytes),
          databaseReferentialAction(foreignKey.at("onDelete")),databaseReferentialAction(foreignKey.at("onUpdate")),
          databaseStringList(foreignKey.at("columns"),limits.idBytes,128),
          databaseStringList(foreignKey.at("targetColumns"),limits.idBytes,128)};
      table.foreignKeys.push_back(std::move(next));
    }
    const auto& indexes = item.at("indexes"); databaseArray(indexes);
    std::set<std::string> physicalIndexes;
    for (const auto& index : indexes.array) {
      index.shape({"id","physicalName","unique","columns"});
      DatabaseIndex next{databaseText(index.at("id"),limits.idBytes),
          databaseText(index.at("physicalName"),limits.idBytes,true),databaseFlag(index.at("unique")),
          databaseStringList(index.at("columns"),limits.idBytes,128)};
      if (!physicalIndexes.insert(next.physicalName).second) fail();
      table.indexes.push_back(std::move(next));
    }
    if (table.kind == "VIEW" && (!table.primaryKey.empty() || !table.foreignKeys.empty() || !table.indexes.empty())) fail();
    catalog->tables.push_back(std::move(table));
  }
  validateDatabaseTables(*catalog);

  const auto& entities = value.at("entities"); databaseArray(entities);
  std::set<std::string> entityIds;
  for (const auto& item : entities.array) {
    item.shape({"id","tableId","fields","primaryKey","relations"});
    DatabaseEntity entity; entity.id = databaseText(item.at("id"),limits.idBytes);
    entity.tableId = databaseText(item.at("tableId"),limits.idBytes);
    const auto* table = databaseTable(*catalog,entity.tableId);
    if (!entityIds.insert(entity.id).second || !table || table->kind != "TABLE") fail();
    const auto& fields = item.at("fields"); databaseArray(fields);
    std::set<std::string> fieldIds, usedColumns;
    for (const auto& field : fields.array) {
      field.shape({"id","columnId","tag","nullable","generated","readOnly"});
      DatabaseField next{databaseText(field.at("id"),limits.idBytes),databaseText(field.at("columnId"),limits.idBytes),
          databaseTag(field.at("tag")),databaseFlag(field.at("nullable")),databaseFlag(field.at("generated")),
          databaseFlag(field.at("readOnly"))};
      const auto* column = databaseColumn(*table,next.columnId);
      if (!fieldIds.insert(next.id).second || !usedColumns.insert(next.columnId).second || !column
          || next.tag != column->tag || next.nullable != column->nullable || next.generated != column->generated) fail();
      entity.fields.push_back(std::move(next));
    }
    entity.primaryKey = databaseStringList(item.at("primaryKey"),limits.idBytes,128);
    if (entity.primaryKey.empty()) fail();
    std::vector<std::string> primaryKeyColumns;
    for (const auto& key : entity.primaryKey) {
      const auto* field = databaseField(entity,key); if (!field) fail();
      primaryKeyColumns.push_back(field->columnId);
    }
    if (primaryKeyColumns != table->primaryKey) fail();
    const auto& relations = item.at("relations"); databaseArray(relations);
    std::set<std::string> relationIds;
    for (const auto& relation : relations.array) {
      relation.shape({"id","targetEntityId","cardinality","keys"},{"joinTableId","joinSourceColumns","joinTargetColumns"});
      DatabaseRelation next; next.id = databaseText(relation.at("id"),limits.idBytes);
      next.targetEntityId = databaseText(relation.at("targetEntityId"),limits.idBytes);
      const auto& cardinality = relation.at("cardinality").string();
      if (cardinality == "ONE_TO_ONE") next.cardinality = DatabaseRelationCardinality::OneToOne;
      else if (cardinality == "ONE_TO_MANY") next.cardinality = DatabaseRelationCardinality::OneToMany;
      else if (cardinality == "MANY_TO_MANY") next.cardinality = DatabaseRelationCardinality::ManyToMany;
      else fail();
      const auto& keys = relation.at("keys"); databaseArray(keys,128);
      for (const auto& key : keys.array) {
        key.shape({"sourceFieldId","targetFieldId"});
        next.keys.push_back({databaseText(key.at("sourceFieldId"),limits.idBytes),
            databaseText(key.at("targetFieldId"),limits.idBytes)});
      }
      if (next.cardinality == DatabaseRelationCardinality::ManyToMany) {
        next.joinTableId = databaseText(relation.at("joinTableId"),limits.idBytes);
        next.joinSourceColumns = databaseStringList(relation.at("joinSourceColumns"),limits.idBytes,128);
        next.joinTargetColumns = databaseStringList(relation.at("joinTargetColumns"),limits.idBytes,128);
        if (!next.keys.empty() || next.joinSourceColumns.empty() || next.joinTargetColumns.empty()) fail();
      } else if (next.keys.empty() || relation.find("joinTableId") || relation.find("joinSourceColumns")
          || relation.find("joinTargetColumns")) fail();
      if (!relationIds.insert(next.id).second) fail();
      entity.relations.push_back(std::move(next));
    }
    catalog->entities.push_back(std::move(entity));
  }
  for (const auto& entity : catalog->entities) for (const auto& relation : entity.relations) {
    const auto* target = databaseEntity(*catalog,relation.targetEntityId); if (!target) fail();
    const auto* sourceTable = databaseTable(*catalog,entity.tableId);
    const auto* targetTable = databaseTable(*catalog,target->tableId);
    if (relation.cardinality == DatabaseRelationCardinality::ManyToMany) {
      const auto* join = databaseTable(*catalog,relation.joinTableId);
      std::vector<std::string> sourceKey, targetKey;
      for (const auto& id : entity.primaryKey) sourceKey.push_back(databaseField(entity,id)->columnId);
      for (const auto& id : target->primaryKey) targetKey.push_back(databaseField(*target,id)->columnId);
      if (!join || join->kind != "TABLE" || relation.joinSourceColumns.size() != sourceKey.size()
          || relation.joinTargetColumns.size() != targetKey.size()
          || !databaseForeignKeyMatches(*join,entity.tableId,relation.joinSourceColumns,sourceKey)
          || !databaseForeignKeyMatches(*join,target->tableId,relation.joinTargetColumns,targetKey)) fail();
    } else {
      std::vector<std::string> sourceColumns, targetColumns;
      for (const auto& key : relation.keys) {
        const auto* source = databaseField(entity,key.sourceFieldId);
        const auto* destination = databaseField(*target,key.targetFieldId);
        if (!source || !destination || source->tag != destination->tag) fail();
        sourceColumns.push_back(source->columnId); targetColumns.push_back(destination->columnId);
      }
      const bool forward = databaseForeignKeyMatches(*sourceTable,target->tableId,sourceColumns,targetColumns);
      const bool reverse = databaseForeignKeyMatches(*targetTable,entity.tableId,targetColumns,sourceColumns);
      if (relation.cardinality == DatabaseRelationCardinality::OneToMany ? !reverse : (!forward && !reverse)) fail();
      if (relation.cardinality == DatabaseRelationCardinality::OneToOne
          && ((forward && !databaseKeyColumns(*sourceTable,sourceColumns))
              || (reverse && !databaseKeyColumns(*targetTable,targetColumns)))) fail();
    }
  }

  const auto& statements = value.at("statements"); databaseArray(statements);
  std::set<std::string> statementIds;
  for (const auto& item : statements.array) {
    item.shape({"id","sql","scope","parameters","results","resources"});
    DatabaseStatement next; next.id = databaseText(item.at("id"),limits.idBytes);
    next.sql = databaseSql(item.at("sql"),limits.policyJsonBytes);
    next.scope = databaseReadWriteScope(item.at("scope"));
    next.parameters = databaseValueDefinitions(item.at("parameters"),limits);
    next.results = databaseValueDefinitions(item.at("results"),limits);
    next.resources = databaseResources(item.at("resources"),limits);
    if (!statementIds.insert(next.id).second) fail();
    validateDatabaseResources(*catalog,next.resources); catalog->statements.push_back(std::move(next));
  }
  const auto& migrations = value.at("migrations"); databaseArray(migrations);
  std::set<std::string> migrationIds; std::set<uint32_t> migrationTargets;
  for (const auto& item : migrations.array) {
    item.shape({"id","fromVersion","toVersion","tableIds","steps"});
    const auto fromVersion = item.at("fromVersion").number(), toVersion = item.at("toVersion").number();
    if (fromVersion > (std::numeric_limits<uint32_t>::max)() || toVersion > (std::numeric_limits<uint32_t>::max)()) fail();
    DatabaseMigration next; next.id = databaseText(item.at("id"),limits.idBytes);
    next.fromVersion = static_cast<uint32_t>(fromVersion); next.toVersion = static_cast<uint32_t>(toVersion);
    next.tableIds = databaseStringList(item.at("tableIds"),limits.idBytes);
    if (!migrationIds.insert(next.id).second || !migrationTargets.insert(next.toVersion).second
        || !next.fromVersion || next.toVersion <= next.fromVersion
        || next.toVersion > schemaVersion) fail();
    for (const auto& tableId : next.tableIds) if (!tableIds.count(tableId)) fail();
    const auto& steps = item.at("steps"); databaseArray(steps);
    std::set<std::string> stepIds;
    for (const auto& step : steps.array) {
      step.shape({"id","sql","parameters"});
      DatabaseMigrationStep typedStep{databaseText(step.at("id"),limits.idBytes),
          databaseSql(step.at("sql"),limits.policyJsonBytes),databaseValueDefinitions(step.at("parameters"),limits)};
      if (!stepIds.insert(typedStep.id).second) fail();
      next.steps.push_back(std::move(typedStep));
    }
    if (next.steps.empty()) fail();
    catalog->migrations.push_back(std::move(next));
  }
  const auto& sequences = value.at("sequences"); databaseArray(sequences);
  std::set<std::string> sequenceIds;
  for (const auto& item : sequences.array) {
    item.shape({"id","sql","resultTag"});
    DatabaseSequence next{databaseText(item.at("id"),limits.idBytes),databaseSql(item.at("sql"),limits.policyJsonBytes),
        databaseTag(item.at("resultTag"))};
    if (!sequenceIds.insert(next.id).second || next.resultTag != DatabaseValueTag::Int64) fail();
    catalog->sequences.push_back(std::move(next));
  }
  const auto& routines = value.at("routines"); databaseArray(routines);
  std::set<std::string> routineIds;
  for (const auto& item : routines.array) {
    item.shape({"id","kind","sql","scope","parameters","results","resources"});
    DatabaseRoutine next; next.id = databaseText(item.at("id"),limits.idBytes);
    next.sql = databaseSql(item.at("sql"),limits.policyJsonBytes);
    next.kind = databaseRoutineKind(item.at("kind"));
    next.scope = databaseReadWriteScope(item.at("scope"));
    next.parameters = databaseValueDefinitions(item.at("parameters"),limits);
    next.results = databaseValueDefinitions(item.at("results"),limits);
    next.resources = databaseResources(item.at("resources"),limits);
    if (!routineIds.insert(next.id).second) fail();
    validateDatabaseResources(*catalog,next.resources); catalog->routines.push_back(std::move(next));
  }
  const auto& blobs = value.at("blobs"); databaseArray(blobs);
  std::set<std::string> blobIds, blobSelectors;
  for (const auto& item : blobs.array) {
    item.shape({"id","entityId","fieldId","keyFields","modes"});
    DatabaseBlob next; next.id = databaseText(item.at("id"),limits.idBytes);
    next.entityId = databaseText(item.at("entityId"),limits.idBytes);
    next.fieldId = databaseText(item.at("fieldId"),limits.idBytes);
    next.keyFields = databaseStringList(item.at("keyFields"),limits.idBytes,128);
    const auto& modes = item.at("modes"); databaseArray(modes,2); std::set<DatabaseBlobMode> seenModes;
    for (const auto& mode : modes.array) {
      const auto& name = mode.string(); DatabaseBlobMode valueMode;
      if (name == "READ_ONLY") valueMode = DatabaseBlobMode::ReadOnly;
      else if (name == "READ_WRITE") valueMode = DatabaseBlobMode::ReadWrite;
      else fail();
      if (!seenModes.insert(valueMode).second) fail();
      next.modes.push_back(valueMode);
    }
    const auto* entity = databaseEntity(*catalog,next.entityId);
    const auto* field = entity ? databaseField(*entity,next.fieldId) : nullptr;
    const std::string selector = next.entityId + "\n" + next.fieldId;
    if (!blobIds.insert(next.id).second || !blobSelectors.insert(selector).second || !entity || !field
        || field->tag != DatabaseValueTag::Bytes || next.keyFields != entity->primaryKey || next.modes.empty()) fail();
    catalog->blobs.push_back(std::move(next));
  }
  catalog->retainedBytes = databaseRetainedEstimate(value);
  return catalog;
}
}
