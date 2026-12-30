// @aiep ofsl-database-trusted-native-host#feature/native-host
// 仅限内部验证：装配原 ManagedState，真实授权及执行仍由 Runtime 决定。
#pragma once
#include "../runtime/native/functionalAuthority.hpp"
#include "../../cpp/runtime/ofsn_authority_internal.hpp"
#include "../../cpp/runtime/ofsn_policy.h"
#include <cstdint>
#include <memory>
#include <string>
#include <utility>

namespace ofsl::test::database {
inline std::shared_ptr<const ofsl::runtime::DatabaseCatalog> recordsCatalog() {
  using namespace ofsl::runtime;
  auto catalog = std::make_shared<DatabaseCatalog>();

  DatabaseTable table;
  table.id = "records";
  table.physicalName = "records";
  table.kind = "TABLE";
  table.columns.push_back({"id", "id", DatabaseValueTag::Int64, false, false});
  table.columns.push_back({"value", "value", DatabaseValueTag::Int64, false, false});
  table.primaryKey = {"id"};
  catalog->tables.push_back(std::move(table));

  DatabaseEntity entity;
  entity.id = "records";
  entity.tableId = "records";
  entity.fields.push_back({"id", "id", DatabaseValueTag::Int64, false, false, false});
  entity.fields.push_back({"value", "value", DatabaseValueTag::Int64, false, false, false});
  entity.primaryKey = {"id"};
  catalog->entities.push_back(std::move(entity));

  DatabaseTable uint64Table;
  uint64Table.id = "uint64_records";
  uint64Table.physicalName = "uint64_records";
  uint64Table.kind = "TABLE";
  uint64Table.columns.push_back({"id", "id", DatabaseValueTag::UInt64, false, false});
  uint64Table.columns.push_back({"value", "value", DatabaseValueTag::UInt64, false, false});
  uint64Table.primaryKey = {"id"};
  catalog->tables.push_back(std::move(uint64Table));

  DatabaseEntity uint64Entity;
  uint64Entity.id = "uint64_records";
  uint64Entity.tableId = "uint64_records";
  uint64Entity.fields.push_back({"id", "id", DatabaseValueTag::UInt64, false, false, false});
  uint64Entity.fields.push_back({"value", "value", DatabaseValueTag::UInt64, false, false, false});
  uint64Entity.primaryKey = {"id"};
  catalog->entities.push_back(std::move(uint64Entity));

  DatabaseTable textTable;
  textTable.id = "text_records";
  textTable.physicalName = "text_records";
  textTable.kind = "TABLE";
  textTable.columns.push_back({"id", "id", DatabaseValueTag::Text, false, false});
  textTable.columns.push_back({"value", "value", DatabaseValueTag::Text, false, false});
  textTable.primaryKey = {"id"};
  catalog->tables.push_back(std::move(textTable));

  DatabaseEntity textEntity;
  textEntity.id = "text_records";
  textEntity.tableId = "text_records";
  textEntity.fields.push_back({"id", "id", DatabaseValueTag::Text, false, false, false});
  textEntity.fields.push_back({"value", "value", DatabaseValueTag::Text, false, false, false});
  textEntity.primaryKey = {"id"};
  catalog->entities.push_back(std::move(textEntity));

  DatabaseTable floatTable;
  floatTable.id = "float_records";
  floatTable.physicalName = "float_records";
  floatTable.kind = "TABLE";
  floatTable.columns.push_back({"id", "id", DatabaseValueTag::Int64, false, false});
  floatTable.columns.push_back({"value", "value", DatabaseValueTag::Float64, false, false});
  floatTable.primaryKey = {"id"};
  catalog->tables.push_back(std::move(floatTable));

  DatabaseEntity floatEntity;
  floatEntity.id = "float_records";
  floatEntity.tableId = "float_records";
  floatEntity.fields.push_back({"id", "id", DatabaseValueTag::Int64, false, false, false});
  floatEntity.fields.push_back({"value", "value", DatabaseValueTag::Float64, false, false, false});
  floatEntity.primaryKey = {"id"};
  catalog->entities.push_back(std::move(floatEntity));

  DatabaseTable floatKeyTable;
  floatKeyTable.id = "float_key_records";
  floatKeyTable.physicalName = "float_key_records";
  floatKeyTable.kind = "TABLE";
  floatKeyTable.columns.push_back({"id", "id", DatabaseValueTag::Float64, false, false});
  floatKeyTable.columns.push_back({"value", "value", DatabaseValueTag::Int64, false, false});
  floatKeyTable.primaryKey = {"id"};
  catalog->tables.push_back(std::move(floatKeyTable));

  DatabaseEntity floatKeyEntity;
  floatKeyEntity.id = "float_key_records";
  floatKeyEntity.tableId = "float_key_records";
  floatKeyEntity.fields.push_back({"id", "id", DatabaseValueTag::Float64, false, false, false});
  floatKeyEntity.fields.push_back({"value", "value", DatabaseValueTag::Int64, false, false, false});
  floatKeyEntity.primaryKey = {"id"};
  catalog->entities.push_back(std::move(floatKeyEntity));

  DatabaseTable compositeKeyTable;
  compositeKeyTable.id = "composite_key_records";
  compositeKeyTable.physicalName = "composite_key_records";
  compositeKeyTable.kind = "TABLE";
  compositeKeyTable.columns.push_back({"id", "id", DatabaseValueTag::Int64, false, false});
  compositeKeyTable.columns.push_back({"scope", "scope", DatabaseValueTag::Text, false, false});
  compositeKeyTable.columns.push_back({"value", "value", DatabaseValueTag::Text, false, false});
  compositeKeyTable.primaryKey = {"scope", "id"};
  catalog->tables.push_back(std::move(compositeKeyTable));

  DatabaseEntity compositeKeyEntity;
  compositeKeyEntity.id = "composite_key_records";
  compositeKeyEntity.tableId = "composite_key_records";
  compositeKeyEntity.fields.push_back({"id", "id", DatabaseValueTag::Int64, false, false, false});
  compositeKeyEntity.fields.push_back({"scope", "scope", DatabaseValueTag::Text, false, false, false});
  compositeKeyEntity.fields.push_back({"value", "value", DatabaseValueTag::Text, false, false, false});
  compositeKeyEntity.primaryKey = {"scope", "id"};
  catalog->entities.push_back(std::move(compositeKeyEntity));

  DatabaseTable typedValueTable;
  typedValueTable.id = "typed_value_records";
  typedValueTable.physicalName = "typed_value_records";
  typedValueTable.kind = "TABLE";
  typedValueTable.columns.push_back({"binary_key", "binary_key", DatabaseValueTag::Bytes, false, false});
  typedValueTable.columns.push_back({"date_key", "date_key", DatabaseValueTag::Date, false, false});
  typedValueTable.columns.push_back({"decimal_text", "decimal_text", DatabaseValueTag::DecimalText, false, false});
  typedValueTable.columns.push_back({"utc_datetime", "utc_datetime", DatabaseValueTag::UtcDateTime, false, false});
  typedValueTable.columns.push_back({"payload", "payload", DatabaseValueTag::Bytes, true, false});
  typedValueTable.primaryKey = {"binary_key", "date_key"};
  catalog->tables.push_back(std::move(typedValueTable));

  DatabaseEntity typedValueEntity;
  typedValueEntity.id = "typed_value_records";
  typedValueEntity.tableId = "typed_value_records";
  typedValueEntity.fields.push_back({"binary_key", "binary_key", DatabaseValueTag::Bytes, false, false, false});
  typedValueEntity.fields.push_back({"date_key", "date_key", DatabaseValueTag::Date, false, false, false});
  typedValueEntity.fields.push_back({"decimal_text", "decimal_text", DatabaseValueTag::DecimalText, false, false, false});
  typedValueEntity.fields.push_back({"utc_datetime", "utc_datetime", DatabaseValueTag::UtcDateTime, false, false, false});
  typedValueEntity.fields.push_back({"payload", "payload", DatabaseValueTag::Bytes, true, false, false});
  typedValueEntity.primaryKey = {"binary_key", "date_key"};
  catalog->entities.push_back(std::move(typedValueEntity));

  DatabaseStatement aboveStmt;
  aboveStmt.id = "records_above_threshold";
  aboveStmt.sql = "SELECT id, value FROM records WHERE value >= :minVal ORDER BY id ASC";
  aboveStmt.scope = DatabaseScope::Query;
  aboveStmt.parameters.push_back({"minVal", DatabaseValueTag::Int64, false, 0});
  aboveStmt.results.push_back({"id", DatabaseValueTag::Int64, false, 0});
  aboveStmt.results.push_back({"value", DatabaseValueTag::Int64, false, 0});
  aboveStmt.resources.push_back({"records", {"id", "value"}, {}});
  catalog->statements.push_back(std::move(aboveStmt));

  DatabaseStatement badWriteStmt;
  badWriteStmt.id = "records_bad_write";
  badWriteStmt.sql = "DELETE FROM records WHERE id = :id";
  badWriteStmt.scope = DatabaseScope::Query;
  badWriteStmt.parameters.push_back({"id", DatabaseValueTag::Int64, false, 0});
  badWriteStmt.results.push_back({"id", DatabaseValueTag::Int64, false, 0});
  badWriteStmt.resources.push_back({"records", {"id"}, {}});
  catalog->statements.push_back(std::move(badWriteStmt));

  return catalog;
}

inline void setup(const Token& authority, const std::string& uri, const std::string& path, uint64_t expiry,
    std::uint32_t schemaVersion = 1) {
  using namespace ofsl::runtime;
  using namespace ofsl::runtime::policy;
  std::lock_guard lock(authorityRegistry().mutex);
  const auto state = findAuthority(authority.data());
  check(state != nullptr, "受管测试 authority");
  state->managed = std::make_shared<ManagedState>();
  auto& managed = *state->managed; managed.targetId = "database-validation"; managed.trustedTime = true;
  managed.limits.contextsPerOwner = 1024;
  managed.limits.auditSlotsPerAuthority = 4096;
  managed.roots.push_back({"database","root","datafile://database",true});
  managed.databaseMappings.push_back({"matrix","database","root",uri,path,schemaVersion,recordsCatalog()});
  managed.databaseMappings.back().writable = true;
  const std::vector<std::string> actions{"database.execute","database.open",
      "database.query","database.schema","database.sql_batch","database.transaction"};
  for (const auto& action : actions) managed.definitions.emplace(action,Definition{"database","",false,true});
  auto snapshot = std::make_shared<Snapshot>(); snapshot->revision = 1;
  snapshot->groups.push_back({"group",1,actions});
  Binding binding; binding.id = "binding"; binding.groupId = "group"; binding.revision = 1;
  binding.validUntilMs = expiry; binding.resource = {"database","root",uri,false};
  binding.principal.value.issuer = "issuer"; binding.principal.value.audience = "audience";
  binding.principal.value.applicationId = "app"; binding.principal.value.subjectId = "matrix";
  binding.principal.value.sessionId = "session";
  snapshot->bindings.push_back(std::move(binding)); managed.snapshot = std::move(snapshot);
}
inline ofsn_status_t createOwner(const Token& authority, Token& owner, uint64_t expiry, uint64_t maximum) {
  const auto wall = ofsl::runtime::policy::wallMs();
  const std::string input = "{\"schemaVersion\":\"1\",\"principal\":{\"issuer\":\"issuer\",\"audience\":\"audience\","
      "\"applicationId\":\"app\",\"subjectId\":\"matrix\",\"tenantId\":null,\"sessionId\":\"session\",\"authenticatedAtMs\":\""
      + std::to_string(wall-100) + "\",\"validUntilMs\":\"" + std::to_string(expiry)
      + "\"},\"resourceDomain\":\"database\",\"maximumContexts\":\"" + std::to_string(maximum) + "\"}";
  uint64_t length = 0;
  const auto status = ofsn_resource_owner_create_managed_v1(authority.data(),authority.size(),
      reinterpret_cast<const uint8_t*>(input.data()),input.size(),owner.data(),owner.size(),&length);
  return status == OFSN_OK && length != owner.size() ? OFSN_ERR_INTERNAL : status;
}
}  // namespace ofsl::test::database
