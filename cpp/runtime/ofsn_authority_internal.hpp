// @aiep ofsl-plan-0005-filesystem-original-chain-cross-platform#feature/filesystem-security
#ifndef OFSN_AUTHORITY_INTERNAL_HPP
#define OFSN_AUTHORITY_INTERNAL_HPP

#include "ofsn_authority.h"
#include <algorithm>
#include <cstdint>
#include <memory>
#include <string>
#include <string_view>
#include <vector>

namespace ofsl::pal::filesystem { class Provider; }

namespace ofsl::runtime {

struct OperationState;
struct ResourceState;
struct AuthorityState;
// 仅可信Core/Provider可传入；参数和授权前置拒绝必须零副作用。
// 真实OS I/O失败可部分提交，count仅成功有效；policy发布仍须失败零发布。
using TrustedCommit = ofsn_status_t (*)(void*);
using ResourceCleanup = void (*)(void*) noexcept;
using TrustedResourceCommit = ofsn_status_t (*)(void*, void*);
enum class ResourceKind { Untyped, FilesystemFile, FilesystemWatch, DatabaseSession };
enum class DatabaseValueTag : uint8_t {
  Null = 1, Bool, Int64, UInt64, Float64, Text, Bytes, DecimalText, Date, UtcDateTime
};
enum class DatabaseScope : uint8_t { Create, Open, Query, Execute, Transaction, Info, Schema, SqlBatch };
enum class DatabaseResourceCode : uint8_t {
  Database, Entity, Fields, Provision, Statement, SchemaObject, Sequence, Routine, Blob, CursorSource, Transaction, Handle
};
enum class DatabaseRelationCardinality : uint8_t { OneToOne, OneToMany, ManyToMany };
enum class DatabaseBlobMode : uint8_t { ReadOnly, ReadWrite };
enum class DatabaseRoutineKind : uint8_t { Function, Procedure };
struct DatabaseCatalog;
struct DatabaseField final {
  std::string id, columnId;
  DatabaseValueTag tag = DatabaseValueTag::Null;
  bool nullable = false, generated = false, readOnly = false;
};
struct DatabaseColumn final {
  std::string id, physicalName;
  DatabaseValueTag tag = DatabaseValueTag::Null;
  bool nullable = false, generated = false;
};
struct DatabaseForeignKey final {
  std::string id, physicalName, targetTableId, onDelete, onUpdate;
  std::vector<std::string> columns, targetColumns;
};
struct DatabaseIndex final {
  std::string id, physicalName;
  bool unique = false;
  std::vector<std::string> columns;
};
struct DatabaseTable final {
  std::string id, physicalName, kind;
  std::vector<DatabaseColumn> columns;
  std::vector<std::string> primaryKey;
  std::vector<DatabaseForeignKey> foreignKeys;
  std::vector<DatabaseIndex> indexes;
};
struct DatabaseRelationKey final { std::string sourceFieldId, targetFieldId; };
struct DatabaseRelation final {
  std::string id, targetEntityId, joinTableId;
  DatabaseRelationCardinality cardinality = DatabaseRelationCardinality::OneToOne;
  std::vector<DatabaseRelationKey> keys;
  std::vector<std::string> joinSourceColumns, joinTargetColumns;
};
struct DatabaseEntity final {
  std::string id, tableId;
  std::vector<DatabaseField> fields;
  std::vector<std::string> primaryKey;
  std::vector<DatabaseRelation> relations;
};
struct DatabaseResourceReference final {
  std::string entityId;
  std::vector<std::string> fields, relations;
};
struct DatabaseValueDefinition final {
  std::string id;
  DatabaseValueTag tag = DatabaseValueTag::Null;
  bool nullable = false;
  uint64_t maximumBytes = 0;
};
struct DatabaseStatement final {
  // SQL只来自受信配置；Core必须按typed definitions用SOCI use/into绑定。
  std::string id, sql;
  DatabaseScope scope = DatabaseScope::Query;
  std::vector<DatabaseValueDefinition> parameters, results;
  std::vector<DatabaseResourceReference> resources;
};
struct DatabaseMigrationStep final {
  std::string id, sql;
  std::vector<DatabaseValueDefinition> parameters;
};
struct DatabaseMigration final {
  std::string id;
  uint32_t fromVersion = 0, toVersion = 0;
  std::vector<std::string> tableIds;
  std::vector<DatabaseMigrationStep> steps;
};
struct DatabaseSequence final {
  std::string id, sql;
  DatabaseValueTag resultTag = DatabaseValueTag::Int64;
};
struct DatabaseRoutine final {
  std::string id, sql;
  DatabaseRoutineKind kind = DatabaseRoutineKind::Function;
  DatabaseScope scope = DatabaseScope::Query;
  std::vector<DatabaseValueDefinition> parameters, results;
  std::vector<DatabaseResourceReference> resources;
};
struct DatabaseBlob final {
  std::string id, entityId, fieldId;
  std::vector<std::string> keyFields;
  std::vector<DatabaseBlobMode> modes;
};
struct DatabaseResolvedResource final {
  const DatabaseEntity* entity = nullptr;
  const DatabaseTable* table = nullptr;
  std::vector<const DatabaseField*> keyFields;
  std::vector<const DatabaseField*> fields;
  std::vector<const DatabaseRelation*> relations;
};
struct DatabaseCatalog final {
  std::vector<DatabaseEntity> entities;
  std::vector<DatabaseTable> tables;
  std::vector<DatabaseStatement> statements;
  std::vector<DatabaseMigration> migrations;
  std::vector<DatabaseSequence> sequences;
  std::vector<DatabaseRoutine> routines;
  std::vector<DatabaseBlob> blobs;
  uint64_t retainedBytes = 0;
};
inline const DatabaseEntity* databaseEntity(const DatabaseCatalog& catalog, std::string_view id) noexcept {
  const auto found = std::find_if(catalog.entities.begin(),catalog.entities.end(),[&](const auto& item) { return item.id == id; });
  return found == catalog.entities.end() ? nullptr : &*found;
}
inline const DatabaseTable* databaseTable(const DatabaseCatalog& catalog, std::string_view id) noexcept {
  const auto found = std::find_if(catalog.tables.begin(),catalog.tables.end(),[&](const auto& item) { return item.id == id; });
  return found == catalog.tables.end() ? nullptr : &*found;
}
inline const DatabaseColumn* databaseColumn(const DatabaseTable& table, std::string_view id) noexcept {
  const auto found = std::find_if(table.columns.begin(),table.columns.end(),[&](const auto& item) { return item.id == id; });
  return found == table.columns.end() ? nullptr : &*found;
}
inline const DatabaseField* databaseField(const DatabaseEntity& entity, std::string_view id) noexcept {
  const auto found = std::find_if(entity.fields.begin(),entity.fields.end(),[&](const auto& item) { return item.id == id; });
  return found == entity.fields.end() ? nullptr : &*found;
}
inline const DatabaseRelation* databaseRelation(const DatabaseEntity& entity, std::string_view id) noexcept {
  const auto found = std::find_if(entity.relations.begin(),entity.relations.end(),[&](const auto& item) { return item.id == id; });
  return found == entity.relations.end() ? nullptr : &*found;
}
inline const DatabaseStatement* databaseStatement(const DatabaseCatalog& catalog, std::string_view id) noexcept {
  const auto found = std::find_if(catalog.statements.begin(),catalog.statements.end(),[&](const auto& item) { return item.id == id; });
  return found == catalog.statements.end() ? nullptr : &*found;
}
inline const DatabaseMigration* databaseMigration(const DatabaseCatalog& catalog, std::string_view id) noexcept {
  const auto found = std::find_if(catalog.migrations.begin(),catalog.migrations.end(),[&](const auto& item) { return item.id == id; });
  return found == catalog.migrations.end() ? nullptr : &*found;
}
inline const DatabaseSequence* databaseSequence(const DatabaseCatalog& catalog, std::string_view id) noexcept {
  const auto found = std::find_if(catalog.sequences.begin(),catalog.sequences.end(),[&](const auto& item) { return item.id == id; });
  return found == catalog.sequences.end() ? nullptr : &*found;
}
inline const DatabaseRoutine* databaseRoutine(const DatabaseCatalog& catalog, std::string_view id) noexcept {
  const auto found = std::find_if(catalog.routines.begin(),catalog.routines.end(),[&](const auto& item) { return item.id == id; });
  return found == catalog.routines.end() ? nullptr : &*found;
}
inline const DatabaseBlob* databaseBlob(const DatabaseCatalog& catalog, std::string_view id) noexcept {
  const auto found = std::find_if(catalog.blobs.begin(),catalog.blobs.end(),[&](const auto& item) { return item.id == id; });
  return found == catalog.blobs.end() ? nullptr : &*found;
}
enum class DatabaseBackendKind : uint8_t { Sqlite = 0, MariaDb = 1 };
// 仅限可信 Native 服务端宿主装配；凭据与网络地址不得暴露给公开 API 或日志。
struct DatabaseMariaDbConfig final {
  std::string host;
  std::uint16_t port = 3306;
  std::string database, user, password, charset, sslCa, sslCert, sslKey;
};
struct DatabaseTarget final {
  std::string uri, rootId, nativePath;
  uint64_t owner = 0;
  std::string ownerToken;
  std::uint32_t schemaVersion = 0;
  std::shared_ptr<const DatabaseCatalog> catalog;
  bool writable{false};
  DatabaseBackendKind backend{DatabaseBackendKind::Sqlite};
  DatabaseMariaDbConfig mariadb;
};
ofsn_status_t databaseTarget(const ofsn_context_t*, std::string_view logicalId, DatabaseTarget*) noexcept;
struct FileOperationTarget final {
  std::shared_ptr<pal::filesystem::Provider> provider;
  std::string resourceDomain, rootId, canonicalURI;
};
class ResourceReservation;
class WorkingMemoryLease final {
public:
  WorkingMemoryLease() noexcept = default;
  ~WorkingMemoryLease() noexcept;
  WorkingMemoryLease(WorkingMemoryLease&&) noexcept;
  WorkingMemoryLease& operator=(WorkingMemoryLease&&) noexcept;
  WorkingMemoryLease(const WorkingMemoryLease&) = delete;
  WorkingMemoryLease& operator=(const WorkingMemoryLease&) = delete;
private:
  std::shared_ptr<AuthorityState> authority_;
  uint64_t bytes_ = 0;
  void release() noexcept;
  friend class OperationTicket;
};

class OperationTicket final {
public:
  OperationTicket() noexcept;
  ~OperationTicket() noexcept;
  OperationTicket(OperationTicket&&) noexcept;
  OperationTicket& operator=(OperationTicket&&) noexcept;
  OperationTicket(const OperationTicket&) = delete;
  OperationTicket& operator=(const OperationTicket&) = delete;
  ofsn_status_t commit(TrustedCommit callback, void* payload) noexcept;
  ofsn_status_t fileTarget(FileOperationTarget* outTarget) const noexcept;
  ofsn_status_t reserveWorkingBytes(uint64_t bytes, WorkingMemoryLease* outLease) const noexcept;
  ofsn_status_t commitOwnedResource(TrustedResourceCommit callback, void* request) noexcept;
  ofsn_status_t commitCloseResource(TrustedResourceCommit callback, void* request,
      bool terminalAfterCallback = false) noexcept;
  // 回调不得改动reservation；仅OK转移resourcePayload所有权，失败只取消同owner准备态。
  ofsn_status_t commitResource(TrustedCommit callback, void* payload, ResourceReservation& reservation,
      void* resourcePayload, ResourceCleanup cleanup, uint8_t* outResource,
      uint64_t capacity, uint64_t* length) noexcept;
  void abort() noexcept;
  explicit operator bool() const noexcept;
private:
  std::shared_ptr<OperationState> state_;
  friend ofsn_status_t beginOperation(const uint8_t*, uint64_t, const ofsn_context_t*,
      std::string_view, std::string_view, OperationTicket*, const uint64_t*) noexcept;
  friend ofsn_status_t beginOwnedResourceOperation(const uint8_t*, uint64_t, const ofsn_context_t*,
      const uint8_t*, uint64_t, ResourceKind, const void*, std::string_view, OperationTicket*) noexcept;
  friend ofsn_status_t beginOwnedResourceOperationWithScopes(const uint8_t*, uint64_t, const ofsn_context_t*,
      const uint8_t*, uint64_t, ResourceKind, const void*, std::string_view,
      const std::vector<std::string_view>&, OperationTicket*) noexcept;
  friend ofsn_status_t retainOwnedResource(const uint8_t*, uint64_t, const uint8_t*, uint64_t,
      ResourceKind, const void*, OperationTicket*) noexcept;
  friend ofsn_status_t beginDatabaseSessionOperation(const ofsn_context_t*, const uint8_t*, uint64_t,
      const void*, const struct DatabaseResourceRequest*, struct DatabaseOperationTarget*) noexcept;
  friend struct OperationTicketAccess; };

// 仅可信Core构造；logical IDs 来自输入契约，物理标识必须从 catalog 解析。
struct DatabaseResourceRequest final {
  std::string_view logicalDatabaseId, entityId, fieldId, tableId, statementId, migrationId, sequenceId, routineId;
  std::string_view sourceStatementId;
  std::vector<std::string_view> fields, keyFields, relations, parameterIds, tableIds;
  std::uint32_t schemaVersion = 0;
  DatabaseScope scope = DatabaseScope::Query;
  DatabaseResourceCode resourceCode = DatabaseResourceCode::Database;
  DatabaseBlobMode blobMode = DatabaseBlobMode::ReadOnly;
  DatabaseResourceCode cursorSourceCode = DatabaseResourceCode::Entity;
};
struct DatabaseOperationTarget final {
  DatabaseTarget database;
  const DatabaseEntity* entity = nullptr;
  const DatabaseTable* table = nullptr;
  const DatabaseStatement* statement = nullptr;
  const DatabaseMigration* migration = nullptr;
  const DatabaseSequence* sequence = nullptr;
  const DatabaseRoutine* routine = nullptr;
  const DatabaseBlob* blob = nullptr;
  std::vector<const DatabaseTable*> tables;
  std::vector<const DatabaseField*> keyFields;
  std::vector<const DatabaseField*> fields;
  std::vector<const DatabaseRelation*> relations;
  std::vector<DatabaseResolvedResource> resources;
  OperationTicket ticket;
};
// selector仅限制受信catalog成员；授权仍复用R1 exact URI/action，不产生调用方级字段ACL。
ofsn_status_t beginDatabaseOperation(const ofsn_context_t*, const DatabaseResourceRequest*,
    DatabaseOperationTarget*) noexcept;
ofsn_status_t beginDatabaseSessionOperation(const ofsn_context_t*, const uint8_t* resource,
    uint64_t resourceLength, const void* expectedIdentity, const DatabaseResourceRequest*,
    DatabaseOperationTarget*) noexcept;
// 仅签发create授权票据；Core须在票据回调中证明物理create-new无覆盖语义。
ofsn_status_t beginDatabaseCreate(const ofsn_context_t*, std::string_view logicalDatabaseId,
    std::uint32_t requestedSchemaVersion, DatabaseTarget*, OperationTicket*) noexcept;

// 传入代次时由可信Context派生owner，代次必须非零且匹配；否则沿用owner token路径。
ofsn_status_t beginOperation(const uint8_t* owner, uint64_t ownerLength,
    const ofsn_context_t* context, std::string_view canonicalURI,
    std::string_view scope, OperationTicket* outTicket,
    const uint64_t* expectedOwnerIncarnation = nullptr) noexcept;
ofsn_status_t beginOwnedResourceOperation(const uint8_t* owner, uint64_t ownerLength,
    const ofsn_context_t* context, const uint8_t* resource, uint64_t resourceLength,
    ResourceKind expectedKind, const void* expectedIdentity, std::string_view scope,
    OperationTicket* outTicket) noexcept;
ofsn_status_t beginOwnedResourceOperationWithScopes(const uint8_t* owner, uint64_t ownerLength,
    const ofsn_context_t* context, const uint8_t* resource, uint64_t resourceLength,
    ResourceKind expectedKind, const void* expectedIdentity, std::string_view scope,
    const std::vector<std::string_view>& additionalScopes, OperationTicket* outTicket) noexcept;
ofsn_status_t cleanupOwnedResource(const uint8_t* owner, uint64_t ownerLength,
    uint8_t* resource, uint64_t resourceLength, ResourceKind expectedKind,
    const void* expectedIdentity) noexcept;
ofsn_status_t retainOwnedResource(const uint8_t*, uint64_t, const uint8_t*, uint64_t,
    ResourceKind, const void*, OperationTicket*) noexcept;
ofsn_status_t closeOwnedResource(const uint8_t*, uint64_t, uint8_t*, uint64_t,
    ResourceKind, const void*, TrustedResourceCommit, void*) noexcept;

class ResourceReservation final {
public:
  ResourceReservation() noexcept;
  ~ResourceReservation() noexcept;
  ResourceReservation(ResourceReservation&&) noexcept;
  ResourceReservation& operator=(ResourceReservation&&) noexcept;
  ResourceReservation(const ResourceReservation&) = delete;
  ResourceReservation& operator=(const ResourceReservation&) = delete;
  ofsn_status_t publish(void* payload, ResourceCleanup cleanup, uint8_t* outResource,
      uint64_t capacity, uint64_t* length) noexcept;
  void abort() noexcept;
private:
  std::shared_ptr<ResourceState> state_;
  void publishPrepared(void* payload, ResourceCleanup cleanup, uint8_t* outResource,
      uint64_t* length) noexcept;
  friend class OperationTicket;
  friend ofsn_status_t reserveResource(const uint8_t*, uint64_t, uint64_t,
      ResourceReservation*) noexcept;
  friend ofsn_status_t reserveTypedResource(const uint8_t*, uint64_t, ResourceKind,
      std::string_view, std::string_view, uint64_t, uint64_t, ResourceReservation*) noexcept;
};
ofsn_status_t reserveResource(const uint8_t* owner, uint64_t ownerLength,
    uint64_t maximumResources, ResourceReservation* outReservation) noexcept;
ofsn_status_t reserveTypedResource(const uint8_t* owner, uint64_t ownerLength,
    ResourceKind kind, std::string_view canonicalURI, std::string_view rootId,
    uint64_t maximumResources, uint64_t payloadBytes, ResourceReservation* outReservation) noexcept;

// payload只允许可信模块注册；cleanup不得提交敏感副作用，失败时ownership仍属于调用方。
ofsn_status_t registerOwnedResource(const uint8_t* owner, uint64_t ownerLength,
    uint64_t maximumResources, void* payload, ResourceCleanup cleanup,
    uint8_t* outResource, uint64_t capacity, uint64_t* length) noexcept;

// 仅供无 STL 耦合 Core 使用的定长字节串 beginOperation 与多 scope 校验入口。
ofsn_status_t beginOperation(const uint8_t* owner, uint64_t ownerLength,
    const ofsn_context_t* context, const char* canonicalURI, uint64_t canonicalURILength,
    const char* scope, uint64_t scopeLength, OperationTicket* outTicket,
    const uint64_t* expectedOwnerIncarnation = nullptr) noexcept;
ofsn_status_t beginOperationWithScope(const uint8_t* owner, uint64_t ownerLength,
    const ofsn_context_t* context, const char* canonicalURI, uint64_t canonicalURILength,
    const char* scope, uint64_t scopeLength,
    const char* additionalScope, uint64_t additionalScopeLength,
    OperationTicket* outTicket) noexcept;

// 判断 context 是否为活跃的 managed_r1 受管上下文。
[[nodiscard]] bool isManagedVerifiedContext(const ofsn_context_t* context) noexcept;

// platform 非文件 URI 受管资源域（env://、secret://、shell://）managed_r1 逐操作静默复验。
// 必须验证 owner/authority/binding/grant 活跃、TTL 未过期、action 已授权且 resourceUri 被 grant 覆盖，并记录审计。
[[nodiscard]] ofsn_status_t verifyPlatformManagedOperation(
    const ofsn_context_t* context,
    const char* action,
    std::uint64_t actionLen,
    const char* resourceUri,
    std::uint64_t resourceUriLen) noexcept;

}  // namespace ofsl::runtime
#endif
