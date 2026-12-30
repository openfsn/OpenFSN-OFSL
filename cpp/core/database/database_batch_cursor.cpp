// @aiep ofsl-database-plan-0008-v2-18-pool-ddl-and-compression#feature/v218-database-expansion
// 受门控结构化批量事务（database.sql_batch）、保存点与有界游标。
#include "database_managed_common.hpp"

#include "database_mariadb_query.hpp"
#include "database_mariadb_repository.hpp"
#include "database_repository_mutation.hpp"
#include "database_repository_sql.hpp"
#include "database_session_internal.hpp"
#include "database_sqlite_query.hpp"
#include "../../runtime/ofsn_l0_security.hpp"
#include "../../runtime/ofsn_security_limits.h"
#include "../../runtime/ofsn_utf8.h"

#include <algorithm>
#include <array>
#include <charconv>
#include <condition_variable>
#include <mutex>
#include <set>

namespace ofsl::database {
namespace {

using namespace managed_ext;
using core_internal::SessionAuthSnapshot;

constexpr std::size_t kMaxBatchItems = 256;
enum BatchKind : std::int64_t { kInsert = 1, kUpdate = 2, kRemove = 3, kUpsert = 4 };

struct PlannedBatchItem final {
  BatchKind kind = kInsert;
  std::string entityId;
  const Json* record = nullptr;
  const Json* entityIdValue = nullptr;
  const Json* patch = nullptr;
  const Json* filter = nullptr;
  std::vector<std::string> conflictFields;
};

bool validEntityIdName(std::string_view entity) noexcept {
  return !entity.empty() && entity.size() <= 64 && entity.find('\0') == std::string_view::npos
      && runtime::is_valid_utf8(reinterpret_cast<const std::uint8_t*>(entity.data()), entity.size());
}

ofsn_status_t parseBatchPlan(const Json& items, std::vector<PlannedBatchItem>* plan) {
  if (!plan || items.kind != Json::Kind::array || items.elements.empty() || items.elements.size() > kMaxBatchItems) {
    return OFSN_ERR_INVALID_ARG;
  }
  plan->clear();
  plan->reserve(items.elements.size());
  for (const auto& item : items.elements) {
    if (item.kind != Json::Kind::object) return OFSN_ERR_INVALID_ARG;
    std::int64_t rawKind = 0;
    PlannedBatchItem entry;
    if (!readInt(member(item, "kind"), &rawKind) || rawKind < kInsert || rawKind > kUpsert
        || !readString(member(item, "entityId"), &entry.entityId) || !validEntityIdName(entry.entityId)) {
      return OFSN_ERR_INVALID_ARG;
    }
    entry.kind = static_cast<BatchKind>(rawKind);
    const auto* record = member(item, "record");
    const auto* idVal = member(item, "entityIdValue");
    const auto* patch = member(item, "patch");
    const auto* filter = member(item, "filter");
    const auto* conflicts = member(item, "conflictFields");
    if (entry.kind == kInsert) {
      if (!record || record->kind != Json::Kind::object || record->members.empty()
          || !isNull(idVal) || !isNull(patch) || !isNull(filter) || !isNull(conflicts)) {
        return OFSN_ERR_INVALID_ARG;
      }
      entry.record = record;
    } else if (entry.kind == kUpdate) {
      if (!isNull(record) || !isNull(conflicts)
          || !patch || patch->kind != Json::Kind::object || patch->members.empty()) {
        return OFSN_ERR_INVALID_ARG;
      }
      if (isNull(idVal) && isNull(filter)) return OFSN_ERR_INVALID_ARG;
      if (!isNull(idVal)) {
        if (idVal->kind != Json::Kind::object) return OFSN_ERR_INVALID_ARG;
        entry.entityIdValue = idVal;
      }
      if (!isNull(filter)) {
        if (filter->kind != Json::Kind::object) return OFSN_ERR_INVALID_ARG;
        entry.filter = filter;
      }
      entry.patch = patch;
    } else if (entry.kind == kRemove) {
      if (!isNull(record) || !isNull(patch) || !isNull(conflicts)) return OFSN_ERR_INVALID_ARG;
      if (isNull(idVal) && isNull(filter)) return OFSN_ERR_INVALID_ARG;
      if (!isNull(idVal)) {
        if (idVal->kind != Json::Kind::object) return OFSN_ERR_INVALID_ARG;
        entry.entityIdValue = idVal;
      }
      if (!isNull(filter)) {
        if (filter->kind != Json::Kind::object) return OFSN_ERR_INVALID_ARG;
        entry.filter = filter;
      }
    } else {  // kUpsert
      if (!record || record->kind != Json::Kind::object || record->members.empty()
          || !isNull(idVal) || !isNull(patch) || !isNull(filter)) {
        return OFSN_ERR_INVALID_ARG;
      }
      if (!isNull(conflicts)) {
        if (conflicts->kind != Json::Kind::array) return OFSN_ERR_INVALID_ARG;
        for (const auto& c : conflicts->elements) {
          if (c.kind != Json::Kind::string || c.stringValue.empty()) return OFSN_ERR_INVALID_ARG;
          entry.conflictFields.push_back(c.stringValue);
        }
      }
      entry.record = record;
    }
    plan->push_back(std::move(entry));
  }
  return OFSN_OK;
}

ofsn_status_t buildItemTarget(const runtime::DatabaseTarget& dbTarget, const runtime::DatabaseEntity& entity,
    const runtime::DatabaseTable& table, const std::vector<std::string>& fieldNames,
    bool checkWritableFields, bool forbidPrimaryKeyFields, runtime::DatabaseOperationTarget* outTarget) {
  outTarget->database = dbTarget;
  outTarget->entity = &entity;
  outTarget->table = &table;
  outTarget->fields.clear();
  outTarget->keyFields.clear();
  for (const auto& keyName : entity.primaryKey) {
    const auto* keyField = runtime::databaseField(entity, keyName);
    if (!keyField) return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
    outTarget->keyFields.push_back(keyField);
  }
  std::set<std::string> seen;
  for (const auto& fieldName : fieldNames) {
    if (!seen.insert(fieldName).second) return OFSN_ERR_INVALID_ARG;
    const auto* field = runtime::databaseField(entity, fieldName);
    if (!field) return OFSN_ERR_INVALID_ARG;
    if (checkWritableFields && (field->generated || field->readOnly)) return OFSN_ERR_PERMISSION_DENIED;
    if (forbidPrimaryKeyFields
        && std::find(entity.primaryKey.begin(), entity.primaryKey.end(), field->id) != entity.primaryKey.end()) {
      return OFSN_ERR_PERMISSION_DENIED;
    }
    outTarget->fields.push_back(field);
  }
  return OFSN_OK;
}

ofsn_status_t validateEntityIdObject(const Json& entityIdValue, const runtime::DatabaseEntity& entity) {
  const auto* key = member(entityIdValue, "key");
  if (entityIdValue.kind != Json::Kind::object || entityIdValue.members.size() != 1
      || !key || key->kind != Json::Kind::object || key->members.size() != entity.primaryKey.size()) {
    return OFSN_ERR_INVALID_ARG;
  }
  for (const auto& keyName : entity.primaryKey) {
    if (!member(*key, keyName)) return OFSN_ERR_INVALID_ARG;
  }
  return OFSN_OK;
}

ofsn_status_t combineEntityIdAndFilter(const Json& entityIdValue, const runtime::DatabaseEntity& entity,
    const Json& userFilter, Json* combined) {
  if (!combined) return OFSN_ERR_NULL_PTR;
  const auto status = validateEntityIdObject(entityIdValue, entity);
  if (status != OFSN_OK) return status;
  const auto* keyObj = member(entityIdValue, "key");
  std::vector<Json> pkConditions;
  for (const auto& keyName : entity.primaryKey) {
    const auto* val = member(*keyObj, keyName);
    if (!val) return OFSN_ERR_INVALID_ARG;
    pkConditions.push_back(Json::object({{"field", Json::string(keyName)}, {"op", Json::signedInteger(1)},
        {"value", *val}, {"values", Json{}}}));
  }
  const auto* userConds = member(userFilter, "conditions");
  const auto* userGroups = member(userFilter, "groups");
  const auto* userLogic = member(userFilter, "logic");
  const auto* userNegate = member(userFilter, "negate");
  if (!userConds || userConds->kind != Json::Kind::array) return OFSN_ERR_INVALID_ARG;
  std::int64_t logic = 1;
  bool negate = false;
  if (!isNull(userLogic) && !readInt(userLogic, &logic)) return OFSN_ERR_INVALID_ARG;
  if (!isNull(userNegate) && !readBool(userNegate, &negate)) return OFSN_ERR_INVALID_ARG;
  if (logic != 1 && logic != 2) return OFSN_ERR_INVALID_ARG;
  const bool hasUserGroups = userGroups && userGroups->kind == Json::Kind::array && !userGroups->elements.empty();
  if (userConds->elements.empty() && !hasUserGroups) return OFSN_ERR_INVALID_ARG;
  if (logic == 1 && !negate) {
    for (const auto& c : userConds->elements) pkConditions.push_back(c);
    *combined = Json::object({{"conditions", Json::array(std::move(pkConditions))},
        {"groups", userGroups ? *userGroups : Json{}}, {"logic", Json::signedInteger(1)},
        {"negate", Json::boolean(false)}});
    return OFSN_OK;
  }
  if (hasUserGroups) return OFSN_ERR_INVALID_ARG;
  std::vector<Json> wrappedGroups;
  wrappedGroups.push_back(Json::object({{"conditions", *userConds}, {"groups", Json{}},
      {"logic", Json::signedInteger(logic)}, {"negate", Json::boolean(negate)}}));
  *combined = Json::object({{"conditions", Json::array(std::move(pkConditions))},
      {"groups", Json::array(std::move(wrappedGroups))}, {"logic", Json::signedInteger(1)},
      {"negate", Json::boolean(false)}});
  return OFSN_OK;
}

ofsn_status_t scratchRunAndExtractAffected(const std::function<ofsn_status_t(std::uint8_t*, std::uint64_t, std::uint64_t*)>& call,
    std::uint64_t* affectedOut) {
  ofstd::ByteStorage buffer(8192);
  for (int attempt = 0; attempt < 2; ++attempt) {
    std::uint64_t written = 0;
    const auto status = call(buffer.data(), buffer.size(), &written);
    if (status == OFSN_ERR_BUFFER_TOO_SMALL) {
      if (written > (1U << 20)) return OFSN_ERR_RESOURCE_EXHAUSTED;
      buffer.resize(static_cast<std::size_t>(written));
      continue;
    }
    if (status != OFSN_OK) return status;
    buffer.resize(static_cast<std::size_t>(written));
    try {
      const auto parsed = ofstd::canonical_json_detail::TypedReader(buffer).read();
      if (parsed.kind != ofstd::canonical_json_detail::ParsedValue::Kind::object) return OFSN_ERR_INTERNAL;
      for (const auto& entry : parsed.members) {
        if (entry.first != "affectedRows") continue;
        using PKind = ofstd::canonical_json_detail::ParsedValue::Kind;
        if ((entry.second.kind != PKind::string && entry.second.kind != PKind::number) || entry.second.text.empty()) {
          return OFSN_ERR_INTERNAL;
        }
        std::uint64_t val = 0;
        const char* first = entry.second.text.data();
        const char* last = first + entry.second.text.size();
        const auto conv = std::from_chars(first, last, val, 10);
        if (conv.ec != std::errc{} || conv.ptr != last) return OFSN_ERR_INTERNAL;
        *affectedOut = val;
        return OFSN_OK;
      }
      return OFSN_ERR_INTERNAL;
    } catch (...) {
      return OFSN_ERR_INTERNAL;
    }
  }
  return OFSN_ERR_INTERNAL;
}

// ---- 游标注册表 ----
struct CursorSlot final {
  std::uint64_t identity = 0;
  ofsn_database_session_t* session = nullptr;
  std::string entityId;
  Json filter, options;
  std::uint64_t offset = 0;
  std::uint32_t pageSize = 0;
  bool busy = false, closing = false, done = false;
};
using CursorTable = runtime::l0::GenerationalHandleTable<CursorSlot, 16U>;
std::mutex cursorMutex;
std::condition_variable cursorFinishedCv;
CursorTable cursors(
    runtime::l0::resolveHandleLimit(runtime::l0::HandleLimitProfile::OsIoDefault),
    CursorTable::maxPlatformPointerGeneration());
std::vector<std::uint64_t> activeCursorHandles;

CursorSlot* findCursor(ofsn_database_cursor_t* handle) noexcept {
  const auto identity = static_cast<std::uint64_t>(reinterpret_cast<std::uintptr_t>(handle));
  if (identity == 0U) return nullptr;
  auto* slot = cursors.borrow(identity);
  return (slot != nullptr && slot->identity == identity) ? slot : nullptr;
}

// 与 findBy 相同的授权/执行链：Query + Entity，逐页重新验证；rows 返回 EntityRow 数组。
ofsn_status_t runCursorQuery(std::chrono::steady_clock::time_point startedAt, const ofsn_context_t* context,
    ofsn_database_session_t* handle, const std::string& entityId, const Json& filter, const Json& userOptions,
    std::uint64_t offset, std::uint64_t limit, std::vector<Json>* rows) noexcept {
  return boundary([&]() -> ofsn_status_t {
    SessionAuthSnapshot auth;
    auto status = core_internal::captureSessionAuthSnapshot(handle, &auth);
    if (status != OFSN_OK) return status;
    runtime::DatabaseTarget catalogTarget;
    status = runtime::databaseTarget(context, auth.logicalDatabaseId, &catalogTarget);
    if (status != OFSN_OK) return status;
    if (catalogTarget.schemaVersion != auth.schemaVersion) return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
    if (!catalogTarget.catalog) return OFSN_ERR_PERMISSION_DENIED;
    const auto* entity = runtime::databaseEntity(*catalogTarget.catalog, entityId);
    if (!entity) return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
    runtime::DatabaseResourceRequest request;
    request.entityId = entityId;
    request.scope = runtime::DatabaseScope::Query;
    request.resourceCode = runtime::DatabaseResourceCode::Entity;
    for (const auto& f : entity->fields) request.fields.emplace_back(f.id);
    for (const auto& k : entity->primaryKey) request.keyFields.emplace_back(k);
    return core_internal::withDatabaseSessionRequest(startedAt, context, handle, auth, request,
        [&](ofsn_database_session_t& session, const Deadline& deadline, const runtime::DatabaseOperationTarget& target) -> ofsn_status_t {
          if (target.database.schemaVersion != session.schemaVersion) return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
          std::vector<Json> order;
          if (const auto* given = member(userOptions, "orderBy"); !isNull(given)) {
            if (given->kind != Json::Kind::array) return OFSN_ERR_INVALID_ARG;
            order = given->elements;
          }
          if (order.empty())
            for (const auto& key : entity->primaryKey)
              order.push_back(Json::object({{"direction", Json::signedInteger(1)}, {"field", Json::string(key)}}));
          const auto* projection = member(userOptions, "projection");
          const Json options = Json::object({{"limit", u64(limit)}, {"offset", u64(offset)},
              {"orderBy", Json::array(std::move(order))}, {"projection", projection ? *projection : Json{}}});
          Json rowList;
          const auto queryStatus = session.backend == runtime::DatabaseBackendKind::MariaDb
              ? runMariaDbRepositoryFindBySql(session, deadline, target, filter, options, false, &rowList)
              : runSqliteRepositoryFindBySql(session, deadline, target, filter, options, false, &rowList);
          if (queryStatus != OFSN_OK) return queryStatus;
          const auto* list = member(rowList, "rows");
          if (!list || list->kind != Json::Kind::array) return OFSN_ERR_INTERNAL;
          *rows = list->elements;
          return OFSN_OK;
        });
  });
}

}  // namespace

ofsn_status_t savepoint(std::chrono::steady_clock::time_point startedAt, const ofsn_context_t* context,
    ofsn_database_session_t* handle, const char* name, std::uint64_t nameLen,
    ofsn_database_savepoint_action_t action) noexcept {
  if (!name && nameLen) return OFSN_ERR_NULL_PTR;
  return boundary([&]() -> ofsn_status_t {
    const std::string label(name ? name : "", static_cast<std::size_t>(nameLen));
    if (nameLen > 32 || !validIdentifier(label) || action < 1 || action > 3) return OFSN_ERR_INVALID_ARG;
    SessionAuthSnapshot auth;
    auto status = core_internal::captureSessionAuthSnapshot(handle, &auth);
    if (status != OFSN_OK) return status;
    runtime::DatabaseResourceRequest request;
    request.scope = runtime::DatabaseScope::Transaction;
    request.resourceCode = runtime::DatabaseResourceCode::Transaction;
    return core_internal::withDatabaseSessionRequest(startedAt, context, handle, auth, request,
        [&](ofsn_database_session_t& session, const Deadline& deadline,
            const runtime::DatabaseOperationTarget& target) -> ofsn_status_t {
          if (target.database.schemaVersion != session.schemaVersion) return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
          auto inner = requireUsable(session, true);
          if (inner != OFSN_OK) return inner;
          if (!session.transaction) return OFSN_ERR_NOT_INITIALIZED;
          const auto quoted = quote(dialectOf(session), label);
          const std::string sql = action == OFSN_DATABASE_SAVEPOINT_ACTION_BEGIN ? "SAVEPOINT " + quoted
              : action == OFSN_DATABASE_SAVEPOINT_ACTION_COMMIT ? "RELEASE SAVEPOINT " + quoted : "ROLLBACK TO SAVEPOINT " + quoted;
          return runGeneratedSql(session, deadline, SqlRole::internal, sql, nullptr, nullptr);
        });
  });
}

ofsn_status_t executeBatch(std::chrono::steady_clock::time_point startedAt, const ofsn_context_t* context,
    ofsn_database_session_t* handle, const Json& items, std::uint64_t wire, std::uint8_t* out, std::uint64_t cap,
    std::uint64_t* len) noexcept {
  if (!len || (!out && cap)) return OFSN_ERR_NULL_PTR;
  *len = 0;
  if (wire > 1048576ULL) return OFSN_ERR_RESOURCE_EXHAUSTED;
  return boundary([&]() -> ofsn_status_t {
    std::vector<PlannedBatchItem> plan;
    auto status = parseBatchPlan(items, &plan);
    if (status != OFSN_OK) return status;
    SessionAuthSnapshot auth;
    status = core_internal::captureSessionAuthSnapshot(handle, &auth);
    if (status != OFSN_OK) return status;
    runtime::DatabaseResourceRequest request;
    request.scope = runtime::DatabaseScope::SqlBatch;
    request.resourceCode = runtime::DatabaseResourceCode::Database;
    return core_internal::withDatabaseSessionRequest(startedAt, context, handle, auth, request,
        [&](ofsn_database_session_t& session, const Deadline& deadline,
            const runtime::DatabaseOperationTarget& target) -> ofsn_status_t {
          if (target.database.schemaVersion != session.schemaVersion) return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
          auto inner = requireUsable(session, true);
          if (inner != OFSN_OK) return inner;
          if (!target.database.writable || !target.database.catalog) return OFSN_ERR_PERMISSION_DENIED;
          inner = validateSessionSchemaVersion(session, deadline);
          if (inner != OFSN_OK) return inner;

          // 预检所有条目关联的 Catalog 实体、字段及主键契约。
          struct ResolvedStep final {
            const runtime::DatabaseEntity* entity = nullptr;
            const runtime::DatabaseTable* table = nullptr;
            runtime::DatabaseOperationTarget primaryTarget;
            runtime::DatabaseOperationTarget secondaryTarget;
            Json upsertId;
            Json upsertPatch;
            Json effectiveFilter;
          };
          std::vector<ResolvedStep> steps(plan.size());
          for (std::size_t i = 0; i < plan.size(); ++i) {
            const auto& item = plan[i];
            auto& step = steps[i];
            step.entity = runtime::databaseEntity(*target.database.catalog, item.entityId);
            if (!step.entity) return OFSN_ERR_PERMISSION_DENIED;
            step.table = runtime::databaseTable(*target.database.catalog, step.entity->tableId);
            if (!step.table) return OFSN_ERR_PERMISSION_DENIED;

            if (item.kind == kInsert) {
              std::vector<std::string> fields;
              for (const auto& m : item.record->members) fields.push_back(m.first);
              inner = buildItemTarget(target.database, *step.entity, *step.table, fields, true, false, &step.primaryTarget);
              if (inner != OFSN_OK) return inner;
            } else if (item.kind == kUpdate) {
              std::vector<std::string> fields;
              for (const auto& m : item.patch->members) fields.push_back(m.first);
              inner = buildItemTarget(target.database, *step.entity, *step.table, fields, true, true, &step.primaryTarget);
              if (inner != OFSN_OK) return inner;
              if (item.entityIdValue && item.filter) {
                inner = combineEntityIdAndFilter(*item.entityIdValue, *step.entity, *item.filter, &step.effectiveFilter);
                if (inner != OFSN_OK) return inner;
              } else if (item.entityIdValue) {
                inner = validateEntityIdObject(*item.entityIdValue, *step.entity);
                if (inner != OFSN_OK) return inner;
              } else {
                step.effectiveFilter = *item.filter;
              }
            } else if (item.kind == kRemove) {
              std::vector<std::string> fields;
              for (const auto& f : step.entity->fields) fields.push_back(f.id);
              inner = buildItemTarget(target.database, *step.entity, *step.table, fields, false, false, &step.primaryTarget);
              if (inner != OFSN_OK) return inner;
              if (item.entityIdValue && item.filter) {
                inner = combineEntityIdAndFilter(*item.entityIdValue, *step.entity, *item.filter, &step.effectiveFilter);
                if (inner != OFSN_OK) return inner;
              } else if (item.entityIdValue) {
                inner = validateEntityIdObject(*item.entityIdValue, *step.entity);
                if (inner != OFSN_OK) return inner;
              } else {
                step.effectiveFilter = *item.filter;
              }
            } else {  // kUpsert
              std::vector<std::string> primary = step.entity->primaryKey;
              std::sort(primary.begin(), primary.end());
              std::vector<std::string> conflict = item.conflictFields.empty() ? step.entity->primaryKey : item.conflictFields;
              std::sort(conflict.begin(), conflict.end());
              if (primary.empty() || primary != conflict) return OFSN_ERR_INVALID_ARG;
              for (const auto& key : primary) if (!member(*item.record, key)) return OFSN_ERR_INVALID_ARG;

              std::vector<std::string> insertFields, patchFields;
              std::vector<std::pair<std::string, Json>> keyPairs, patchPairs;
              for (const auto& key : step.entity->primaryKey) {
                keyPairs.emplace_back(key, *member(*item.record, key));
              }
              for (const auto& m : item.record->members) {
                insertFields.push_back(m.first);
                if (std::find(primary.begin(), primary.end(), m.first) == primary.end()) {
                  patchFields.push_back(m.first);
                  patchPairs.push_back(m);
                }
              }
              if (patchFields.empty()) return OFSN_ERR_INVALID_ARG;
              inner = buildItemTarget(target.database, *step.entity, *step.table, patchFields, true, true, &step.primaryTarget);
              if (inner != OFSN_OK) return inner;
              inner = buildItemTarget(target.database, *step.entity, *step.table, insertFields, true, false, &step.secondaryTarget);
              if (inner != OFSN_OK) return inner;
              step.upsertId = Json::object({{"key", Json::object(std::move(keyPairs))}});
              step.upsertPatch = Json::object(std::move(patchPairs));
            }
          }

          // 执行前预检最大回执容量，避免 DML 已提交后才返回 BUFFER_TOO_SMALL。
          std::vector<Json> sample;
          for (std::size_t i = 0; i < plan.size(); ++i)
            sample.push_back(Json::object({{"affectedRows", u64(static_cast<std::uint64_t>(session.limits.maxAffectedRows))},
                {"index", u64(i)}}));
          std::uint64_t need = 0;
          inner = encodeResult(Json::object({{"commitState", Json::signedInteger(kCommitCommitted)},
              {"outcome", Json::signedInteger(kOutcomeCompleted)}, {"results", Json::array(sample)},
              {"totalAffectedRows", u64(static_cast<std::uint64_t>(session.limits.maxAffectedRows))}}),
              generatedCanonicalEncodeBatchOperationResult, session.limits, nullptr, 0, &need, &deadline);
          if (inner != OFSN_OK) return inner;
          if (cap < need) { *len = need; return OFSN_ERR_BUFFER_TOO_SMALL; }

          bool owned = false;
          inner = beginOwnedTransaction(session, deadline, &owned);
          if (inner != OFSN_OK) return inner;
          if (!owned) {
            inner = runGeneratedSql(session, deadline, SqlRole::internal, "SAVEPOINT _ofsl_batch_sp", nullptr, nullptr);
            if (inner != OFSN_OK) return inner;
          }

          std::vector<Json> results;
          std::uint64_t total = 0;
          ofsn_status_t result = OFSN_OK;
          const bool isMariaDb = session.backend == runtime::DatabaseBackendKind::MariaDb;
          for (std::size_t i = 0; i < plan.size() && result == OFSN_OK; ++i) {
            const auto& item = plan[i];
            const auto& step = steps[i];
            std::uint64_t rows = 0;
            if (item.kind == kInsert) {
              result = scratchRunAndExtractAffected([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
                return runRepositoryInsertSql(session, deadline, step.primaryTarget, *item.record, b, c, l);
              }, &rows);
            } else if (item.kind == kUpdate) {
              if (item.entityIdValue && !item.filter) {
                result = scratchRunAndExtractAffected([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
                  return runRepositoryUpdateSql(session, deadline, step.primaryTarget, *item.entityIdValue, *item.patch, b, c, l);
                }, &rows);
              } else {
                result = scratchRunAndExtractAffected([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
                  return isMariaDb
                      ? runMariaDbRepositoryUpdateBySql(session, deadline, step.primaryTarget, step.effectiveFilter, *item.patch, b, c, l)
                      : runSqliteRepositoryUpdateBySql(session, deadline, step.primaryTarget, step.effectiveFilter, *item.patch, b, c, l);
                }, &rows);
              }
            } else if (item.kind == kRemove) {
              if (item.entityIdValue && !item.filter) {
                result = scratchRunAndExtractAffected([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
                  return runRepositoryRemoveSql(session, deadline, step.primaryTarget, *item.entityIdValue, b, c, l);
                }, &rows);
              } else {
                result = scratchRunAndExtractAffected([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
                  return isMariaDb
                      ? runMariaDbRepositoryRemoveBySql(session, deadline, step.primaryTarget, step.effectiveFilter, b, c, l)
                      : runSqliteRepositoryRemoveBySql(session, deadline, step.primaryTarget, step.effectiveFilter, b, c, l);
                }, &rows);
              }
            } else {  // kUpsert
              result = scratchRunAndExtractAffected([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
                return runRepositoryUpdateSql(session, deadline, step.primaryTarget, step.upsertId, step.upsertPatch, b, c, l);
              }, &rows);
              if (result == OFSN_DATABASE_ERR_NOT_FOUND && !session.invalid) {
                result = scratchRunAndExtractAffected([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
                  return runRepositoryInsertSql(session, deadline, step.secondaryTarget, *item.record, b, c, l);
                }, &rows);
              }
            }
            if (result == OFSN_OK && session.invalid) result = OFSN_ERR_INTERNAL;
            if (result != OFSN_OK) break;
            if (rows > static_cast<std::uint64_t>(session.limits.maxAffectedRows) - total) {
              result = OFSN_ERR_RESOURCE_EXHAUSTED;
              break;
            }
            total += rows;
            results.push_back(Json::object({{"affectedRows", u64(rows)}, {"index", u64(i)}}));
          }

          if (!owned) {
            if (result == OFSN_OK) {
              result = runGeneratedSql(session, deadline, SqlRole::internal, "RELEASE SAVEPOINT _ofsl_batch_sp", nullptr, nullptr);
            } else if (session.transaction && !session.invalid) {
              (void)runGeneratedSql(session, deadline, SqlRole::internal, "ROLLBACK TO SAVEPOINT _ofsl_batch_sp", nullptr, nullptr);
              (void)runGeneratedSql(session, deadline, SqlRole::internal, "RELEASE SAVEPOINT _ofsl_batch_sp", nullptr, nullptr);
            }
          }
          result = finishOwnedTransaction(session, deadline, owned, result);
          if (result != OFSN_OK) return result;
          return encodeResult(Json::object({{"commitState", Json::signedInteger(owned ? kCommitCommitted : kCommitUncommitted)},
              {"outcome", Json::signedInteger(kOutcomeCompleted)}, {"results", Json::array(std::move(results))},
              {"totalAffectedRows", u64(total)}}), generatedCanonicalEncodeBatchOperationResult, session.limits, out, cap, len, &deadline);
        });
  });
}

ofsn_status_t openCursor(std::chrono::steady_clock::time_point startedAt, const ofsn_context_t* context,
    ofsn_database_session_t* handle, const char* entityId, std::uint64_t entityIdLen, const Json& filter,
    std::uint64_t filterWire, const Json& options, std::uint64_t optionsWire, std::uint32_t pageSize,
    ofsn_database_cursor_t** output) noexcept {
  if (!output || (!entityId && entityIdLen)) return OFSN_ERR_NULL_PTR;
  *output = nullptr;
  return boundary([&]() -> ofsn_status_t {
    if (!entityIdLen || entityIdLen > 64 || pageSize == 0 || filterWire > 1048576ULL || optionsWire > 1048576ULL - filterWire)
      return OFSN_ERR_INVALID_ARG;
    const std::string entity(entityId, static_cast<std::size_t>(entityIdLen));
    if (entity.find('\0') != std::string::npos) return OFSN_ERR_INVALID_ARG;
    if (filter.kind != Json::Kind::object) return OFSN_ERR_INVALID_ARG;
    if (options.kind == Json::Kind::object) {
      if (!isNull(member(options, "limit")) || !isNull(member(options, "offset"))) return OFSN_ERR_INVALID_ARG;
    } else if (options.kind != Json::Kind::null_value) {
      return OFSN_ERR_INVALID_ARG;
    }
    const Json normalized = options.kind == Json::Kind::object ? options
        : Json::object({{"limit", Json{}}, {"offset", Json{}}, {"orderBy", Json{}}, {"projection", Json{}}});
    // 打开时即完成授权与过滤/排序编译验证（取 1 行后丢弃），失败不分配游标槽位。
    std::vector<Json> probe;
    auto status = runCursorQuery(startedAt, context, handle, entity, filter, normalized, 0, 1, &probe);
    if (status != OFSN_OK) return status;
    std::lock_guard lock(cursorMutex);
    const std::uint64_t id = cursors.allocate();
    if (id == 0U) return OFSN_ERR_RESOURCE_EXHAUSTED;
    auto* slot = cursors.borrow(id);
    slot->identity = id;
    slot->session = handle;
    slot->entityId = entity;
    slot->filter = filter;
    slot->options = normalized;
    slot->pageSize = pageSize;
    slot->busy = false;
    slot->closing = false;
    slot->done = false;
    activeCursorHandles.push_back(id);
    *output = reinterpret_cast<ofsn_database_cursor_t*>(static_cast<std::uintptr_t>(id));
    return OFSN_OK;
  });
}

ofsn_status_t fetchPage(std::chrono::steady_clock::time_point startedAt, const ofsn_context_t* context,
    ofsn_database_cursor_t* cursor, std::uint32_t pageSize, std::uint8_t* out, std::uint64_t cap,
    std::uint64_t* len) noexcept {
  if (!len || (!out && cap)) return OFSN_ERR_NULL_PTR;
  *len = 0;
  return boundary([&]() -> ofsn_status_t {
    if (pageSize == 0) return OFSN_ERR_INVALID_ARG;
    ofsn_database_session_t* session = nullptr;
    std::string entity;
    Json filter, options;
    std::uint64_t offset = 0;
    struct CursorBusyGuard final {
      ofsn_database_cursor_t* handle = nullptr;
      std::uint64_t identity = 0;
      bool active = false;
      bool advance = false;
      std::uint64_t consumed = 0;
      bool done = false;
      ~CursorBusyGuard() noexcept {
        if (!active) return;
        std::lock_guard lock(cursorMutex);
        if (auto* slot = findCursor(handle); slot && slot->identity == identity) {
          slot->busy = false;
          if (advance) { slot->offset += consumed; slot->done = done; }
        }
        cursorFinishedCv.notify_all();
      }
    } busyGuard{cursor, 0, false, false, 0, false};
    {
      std::lock_guard lock(cursorMutex);
      auto* slot = findCursor(cursor);
      if (!slot || slot->closing) return OFSN_ERR_NOT_INITIALIZED;
      if (slot->busy) return OFSN_ERR_BUSY;
      slot->busy = true;
      busyGuard.identity = slot->identity;
      busyGuard.active = true;
      session = slot->session; entity = slot->entityId; filter = slot->filter; options = slot->options;
      offset = slot->offset;
    }
    std::vector<Json> rows;
    ofsn_status_t status = OFSN_OK;
    std::uint64_t consumed = 0;
    bool hasMore = false;
    {
      SessionAuthSnapshot auth;
      status = core_internal::captureSessionAuthSnapshot(session, &auth);
      if (status == OFSN_OK && pageSize > static_cast<std::uint32_t>(auth.limits.maxRows - 1)) status = OFSN_ERR_INVALID_ARG;
    }
    if (status == OFSN_OK)
      status = runCursorQuery(startedAt, context, session, entity, filter, options, offset, static_cast<std::uint64_t>(pageSize) + 1, &rows);
    if (status != OFSN_OK) return status;
    hasMore = rows.size() > pageSize;
    if (hasMore) rows.resize(pageSize);
    consumed = rows.size();
    const Json page = Json::object({{"hasMore", Json::boolean(hasMore)}, {"rows", Json::array(std::move(rows))}});
    Limits limits;
    {
      SessionAuthSnapshot auth;
      if (core_internal::captureSessionAuthSnapshot(session, &auth) == OFSN_OK) limits = auth.limits;
    }
    status = encodeResult(page, generatedCanonicalEncodeCursorPage, limits, out, cap, len, nullptr);
    if (status == OFSN_OK) {
      busyGuard.advance = true;
      busyGuard.consumed = consumed;
      busyGuard.done = !hasMore;
    }
    return status;
  });
}

ofsn_status_t cursorDispose(ofsn_database_cursor_t* cursor) noexcept {
  if (!cursor) return OFSN_ERR_NULL_PTR;
  std::lock_guard lock(cursorMutex);
  auto* slot = findCursor(cursor);
  if (!slot || slot->closing) return OFSN_ERR_NOT_INITIALIZED;
  if (slot->busy) return OFSN_ERR_BUSY;
  const std::uint64_t id = slot->identity;
  cursors.release(id);
  activeCursorHandles.erase(
      std::remove(activeCursorHandles.begin(), activeCursorHandles.end(), id),
      activeCursorHandles.end());
  return OFSN_OK;
}

ofsn_status_t ownerCleanup() noexcept {
  std::unique_lock<std::mutex> lock(cursorMutex);
  // 先标关闭并排空仍在执行 fetchPage 的 slot.busy，彻底杜绝并发 UAF。
  while (!activeCursorHandles.empty()) {
    bool anyBusy = false;
    for (const std::uint64_t id : activeCursorHandles) {
      if (auto* slot = cursors.borrow(id)) {
        slot->closing = true;
        if (slot->busy) anyBusy = true;
      }
    }
    if (!anyBusy) {
      for (const std::uint64_t id : activeCursorHandles) {
        (void)cursors.release(id);
      }
      activeCursorHandles.clear();
      break;
    }
    cursorFinishedCv.wait(lock);
  }
  return OFSN_OK;
}

}  // namespace ofsl::database
