// @aiep ofsl-plan-0007-database-sqlite-mysql-unified-api#feature/db-transaction
#include "database_internal.h"
#include "database_mariadb_native.hpp"
#include "../../runtime/ofsn_exception_status.h"

#include <algorithm>
#include <cstring>
#include <utility>

namespace ofsl::database {
Authorizer::Authorizer(ofsn_database_session_t& session, SqlRole role,
    const runtime::DatabaseOperationTarget* target) noexcept
    : session_(session), previous_(std::move(session.policy)) {
  session_.policy = SqlPolicy{role, false, OFSN_OK, target, {}, false, false};
}

Authorizer::~Authorizer() noexcept { session_.policy = std::move(previous_); }

SqlPolicy& Authorizer::policy() noexcept { return session_.policy; }

namespace {
class Progress final {
public:
  Progress(ofsn_database_session_t& session, const Deadline& deadline)
      : session_(session), deadline_(deadline), previous_(session.activeDeadline) {
    session_.activeDeadline = &deadline_;
  }
  // 事务 helper 嵌套运行时恢复外层进度期限。
  ~Progress() { session_.activeDeadline = previous_; }
  bool expired() const noexcept {
#if defined(OFSL_DATABASE_OPFS_VALIDATION) && defined(__EMSCRIPTEN__)
    if (session_.invalid) return true;
#endif
    return deadlineExpired(deadline_);
  }
private:
  ofsn_database_session_t& session_;
  const Deadline& deadline_;
  const Deadline* previous_;
};

bool equalsAscii(const char* value, const char* expected) noexcept {
  if (!value || !expected) return false;
  while (*value && *expected) {
    auto a = *value++, b = *expected++;
    if (a >= 'A' && a <= 'Z') a = static_cast<char>(a + ('a' - 'A'));
    if (b >= 'A' && b <= 'Z') b = static_cast<char>(b + ('a' - 'A'));
    if (a != b) return false;
  }
  return *value == '\0' && *expected == '\0';
}

bool startsWithAsciiNoCase(const char* value, const char* prefix) noexcept {
  if (!value || !prefix) return false;
  while (*prefix) {
    auto a = *value++, b = *prefix++;
    if (!a) return false;
    if (a >= 'A' && a <= 'Z') a = static_cast<char>(a + ('a' - 'A'));
    if (b >= 'A' && b <= 'Z') b = static_cast<char>(b + ('a' - 'A'));
    if (a != b) return false;
  }
  return true;
}

ofsn_status_t sqliteStatus(int code, const SqlPolicy& policy, const NativeBusyDeadline& busy) noexcept {
  if (policy.callbackFailure != OFSN_OK) return policy.callbackFailure;
  if (policy.denied) return OFSN_ERR_PERMISSION_DENIED;
  switch (code & 0xff) {
    case SQLITE_BUSY: case SQLITE_LOCKED: return busy.timedOut() ? OFSN_ERR_TIMEOUT : OFSN_ERR_BUSY;
    case SQLITE_INTERRUPT: return OFSN_ERR_TIMEOUT;
    case SQLITE_AUTH: case SQLITE_PERM: case SQLITE_READONLY: return OFSN_ERR_PERMISSION_DENIED;
    case SQLITE_TOOBIG: case SQLITE_NOMEM: case SQLITE_FULL: return OFSN_ERR_RESOURCE_EXHAUSTED;
    case SQLITE_CONSTRAINT: return OFSN_ERR_INVALID_ARG;
    default: return OFSN_ERR_INTERNAL;
  }
}
ofsn_status_t sociStatus(const soci::sqlite3_soci_error& error, const SqlPolicy& policy,
    const NativeBusyDeadline& busy) noexcept {
  return sqliteStatus(error.result(), policy, busy);
}
ofsn_status_t sociStatus(const SqlPolicy& policy, const NativeBusyDeadline& busy) noexcept {
  if (policy.callbackFailure != OFSN_OK) return policy.callbackFailure;
  if (policy.denied) return OFSN_ERR_PERMISSION_DENIED;
  return busy.timedOut() ? OFSN_ERR_TIMEOUT : OFSN_ERR_INTERNAL;
}

}  // namespace

#if defined(OFSL_DATABASE_OPFS_VALIDATION) && defined(__EMSCRIPTEN__)
void notifyValidationConfirmation(ofsn_database_session_t& session, const ofstd::ByteStorage& bytes,
    const Deadline& observedAt) noexcept {
  if (session.validationConfirm) session.validationConfirm(session.validationObserver, bytes.data(), bytes.size(),
      std::chrono::duration_cast<std::chrono::nanoseconds>(observedAt.time_since_epoch()).count());
}
#endif

int sqliteAuthorizer(void* data, int action, const char* first, const char* second,
    const char* databaseName, const char* source) noexcept {
  auto& policy = static_cast<ofsn_database_session_t*>(data)->policy;
  const auto result = [&]() noexcept {
    if (source) return SQLITE_DENY;
    if (policy.role == SqlRole::internal)
      return action == SQLITE_TRANSACTION || action == SQLITE_SAVEPOINT ? SQLITE_OK : SQLITE_DENY;
    if (policy.role == SqlRole::info)
      return action == SQLITE_PRAGMA && equalsAscii(first, "user_version") && (!second || !*second)
          ? SQLITE_OK : SQLITE_DENY;
    if (policy.role == SqlRole::managedSchema || policy.role == SqlRole::managedBatch) {
      // 受管 DDL/批量 DML：SQL 全由 Core 生成；此处只放行 main 库的固定动作集合。
      if (databaseName && !equalsAscii(databaseName, "main")) return SQLITE_DENY;
      const bool schema = policy.role == SqlRole::managedSchema;
      const auto internalTable = [](const char* name) noexcept {
        if (!name) return true;
        return equalsAscii(name, "sqlite_master") || equalsAscii(name, "sqlite_schema")
            || equalsAscii(name, "sqlite_sequence");
      };
      switch (action) {
        case SQLITE_TRANSACTION: case SQLITE_SAVEPOINT: case SQLITE_SELECT: case SQLITE_RECURSIVE: return SQLITE_OK;
        case SQLITE_READ: return SQLITE_OK;
        case SQLITE_CREATE_TABLE: case SQLITE_CREATE_INDEX: case SQLITE_DROP_TABLE: case SQLITE_DROP_INDEX:
        case SQLITE_ALTER_TABLE: case SQLITE_REINDEX:
          return schema ? SQLITE_OK : SQLITE_DENY;
        case SQLITE_INSERT: case SQLITE_UPDATE:
          if (schema) return internalTable(first) ? SQLITE_OK : SQLITE_DENY;
          return first && !internalTable(first) && !startsWithAsciiNoCase(first, "sqlite_")
              && !startsWithAsciiNoCase(first, "_ofsl_") ? SQLITE_OK : SQLITE_DENY;
        case SQLITE_DELETE:
          // SQLite DROP TABLE 除校验 DROP_TABLE 与系统表外，还会对被删表本身触发 SQLITE_DELETE（见 sqlite3DropTable）。
          if (schema) {
            return internalTable(first) || (first && !startsWithAsciiNoCase(first, "sqlite_")
                && !startsWithAsciiNoCase(first, "_ofsl_")) ? SQLITE_OK : SQLITE_DENY;
          }
          return first && !internalTable(first) && !startsWithAsciiNoCase(first, "sqlite_")
              && !startsWithAsciiNoCase(first, "_ofsl_") ? SQLITE_OK : SQLITE_DENY;
        case SQLITE_PRAGMA:
          if (!schema || !first) return SQLITE_DENY;
          return equalsAscii(first, "table_info") || equalsAscii(first, "table_xinfo") || equalsAscii(first, "index_list")
              || equalsAscii(first, "index_info") || equalsAscii(first, "index_xinfo") || equalsAscii(first, "foreign_key_list")
              ? SQLITE_OK : SQLITE_DENY;
        case SQLITE_FUNCTION:
          if (!second) return SQLITE_DENY;
          return equalsAscii(second, "load_extension") || equalsAscii(second, "fts3_tokenizer")
              || equalsAscii(second, "readfile") || equalsAscii(second, "writefile") || equalsAscii(second, "edit")
              ? SQLITE_DENY : SQLITE_OK;
        default: return SQLITE_DENY;
      }
    }
    if (policy.role == SqlRole::repositoryMetadata) {
      const auto* target = policy.target;
      return action == SQLITE_PRAGMA
          && (equalsAscii(first, "table_info") || equalsAscii(first, "table_list"))
          && (!databaseName || equalsAscii(databaseName, "main")) && second && target && target->table
          && std::string_view(second) == std::string_view(target->table->physicalName)
          ? SQLITE_OK : SQLITE_DENY;
    }
    if (policy.role == SqlRole::repositoryMutationMetadata) {
      if (!policy.target || !policy.target->table) return SQLITE_DENY;
      if (action == SQLITE_PRAGMA) {
        if (!databaseName || !equalsAscii(databaseName, "main")) return SQLITE_DENY;
        if (equalsAscii(first, "table_list")) return (!second || !*second) ? SQLITE_OK : SQLITE_DENY;
        if ((equalsAscii(first, "table_info") || equalsAscii(first, "table_xinfo")) && second
            && std::string_view(second) == policy.target->table->physicalName) return SQLITE_OK;
        return equalsAscii(first, "foreign_key_list") && second && !policy.metadataTable.empty()
            && std::string_view(second) == policy.metadataTable ? SQLITE_OK : SQLITE_DENY;
      }
      if (policy.allowCatalogRead && action == SQLITE_SELECT) { policy.sawSelect = true; return SQLITE_OK; }
      if (policy.allowCatalogRead && action == SQLITE_READ && databaseName
          && (equalsAscii(databaseName, "main") || equalsAscii(databaseName, "temp"))
          && first && (equalsAscii(first, "sqlite_master")
              || (equalsAscii(databaseName, "temp") && equalsAscii(first, "sqlite_temp_master"))) && second
          && (equalsAscii(second, "type") || equalsAscii(second, "tbl_name"))) {
        policy.sawRead = true;
        return SQLITE_OK;
      }
      return SQLITE_DENY;
    }
    if (policy.role == SqlRole::repositoryRemoveDml) {
      const auto* target = policy.target;
      if (!target || !target->table || !target->entity || !databaseName
          || !equalsAscii(databaseName, "main") || !first) return SQLITE_DENY;
      if (action == SQLITE_DELETE && std::string_view(first) == target->table->physicalName) {
        policy.sawDelete = true;
        return SQLITE_OK;
      }
      if (action != SQLITE_READ || std::string_view(first) != target->table->physicalName || !second)
        return SQLITE_DENY;
      for (const auto* field : target->keyFields) {
        if (!field || field->columnId.empty()) continue;
        const auto* column = runtime::databaseColumn(*target->table, field->columnId);
        if (column && std::string_view(second) == std::string_view(column->physicalName)) {
          policy.sawRead = true;
          return SQLITE_OK;
        }
      }
      return SQLITE_DENY;
    }
    if (policy.role == SqlRole::repositoryInsertDml) {
      // SQLITE_INSERT 不提供列名；精确列集合由已授权 target.fields 与构造语句的同一 field vector 约束。
      // 本回调只确认 SOCI statement 的写目标，不把 action 当作列级证明。
      const auto* target = policy.target;
      const auto* fields = policy.insertFields;
      if (!target || !target->table || !target->entity || !databaseName
          || !equalsAscii(databaseName, "main") || !first || action != SQLITE_INSERT
          || std::string_view(first) != target->table->physicalName || !fields || fields->empty()
          || fields->size() != target->fields.size()) return SQLITE_DENY;
      for (std::size_t i = 0; i < fields->size(); ++i) {
        const auto* field = (*fields)[i];
        if (!field || field->generated || field->readOnly || field->columnId.empty()
            || std::find(target->fields.begin(), target->fields.end(), field) == target->fields.end())
          return SQLITE_DENY;
        for (std::size_t prior = 0; prior < i; ++prior)
          if ((*fields)[prior] == field) return SQLITE_DENY;
      }
      policy.sawInsert = true;
      return SQLITE_OK;
    }
    if (policy.role == SqlRole::repositoryUpdateDml) {
      const auto* target = policy.target;
      const auto* fields = policy.updateFields;
      if (!target || !target->table || !target->entity || !databaseName
          || !equalsAscii(databaseName, "main") || !first) return SQLITE_DENY;
      if (action == SQLITE_UPDATE && std::string_view(first) == target->table->physicalName) {
        if (!second || !fields || fields->empty() || fields->size() != target->fields.size()) return SQLITE_DENY;
        for (std::size_t i = 0; i < fields->size(); ++i) {
          const auto* field = (*fields)[i];
          if (!field || field->generated || field->readOnly || field->columnId.empty()
              || std::find(target->fields.begin(), target->fields.end(), field) == target->fields.end()
              || std::find(target->entity->primaryKey.begin(), target->entity->primaryKey.end(), field->id)
                  != target->entity->primaryKey.end()
              || std::find(target->table->primaryKey.begin(), target->table->primaryKey.end(), field->columnId)
                  != target->table->primaryKey.end()) return SQLITE_DENY;
          for (std::size_t prior = 0; prior < i; ++prior)
            if ((*fields)[prior] == field || (*fields)[prior]->columnId == field->columnId) return SQLITE_DENY;
          const auto* column = runtime::databaseColumn(*target->table, field->columnId);
          if (!column || column->generated || std::string_view(second) != column->physicalName) continue;
          policy.sawUpdate = true;
          return SQLITE_OK;
        }
        return SQLITE_DENY;
      }
      if (action != SQLITE_READ || std::string_view(first) != target->table->physicalName || !second)
        return SQLITE_DENY;
      for (const auto* field : target->keyFields) {
        if (!field || field->columnId.empty()) continue;
        const auto* column = runtime::databaseColumn(*target->table, field->columnId);
        if (column && std::string_view(second) == std::string_view(column->physicalName)) {
          policy.sawRead = true;
          return SQLITE_OK;
        }
      }
      return SQLITE_DENY;
    }
    if (policy.role == SqlRole::repositoryFind || policy.role == SqlRole::repositoryQuery) {
      const auto* target = policy.target;
      if (!target || !target->table || !target->entity) return SQLITE_DENY;
      if (action == SQLITE_SELECT) { policy.sawSelect = true; return SQLITE_OK; }
      if (policy.role == SqlRole::repositoryQuery && action == SQLITE_FUNCTION && second
          && (equalsAscii(second, "count") || equalsAscii(second, "like") || equalsAscii(second, "glob")
              || equalsAscii(second, "sum") || equalsAscii(second, "total") || equalsAscii(second, "min")
              || equalsAscii(second, "max") || equalsAscii(second, "avg"))) return SQLITE_OK;
      // SQLite 对 SELECT COUNT(*) 或纯主键扫描会以空列名 "" 触发 SQLITE_READ（见 sqlite3.c:3501/150560，未限定库名时 databaseName 为 nullptr）。
      if (policy.role == SqlRole::repositoryQuery && action == SQLITE_READ && second && *second == '\0'
          && (!databaseName || equalsAscii(databaseName, "main"))
          && first && std::string_view(first) == std::string_view(target->table->physicalName)) {
        policy.sawRead = true;
        return SQLITE_OK;
      }
      if (action != SQLITE_READ || !databaseName || !equalsAscii(databaseName, "main")
          || !first || std::string_view(first) != std::string_view(target->table->physicalName) || !second) return SQLITE_DENY;
      const auto permitsField = [&](const runtime::DatabaseField* field) noexcept {
        if (!field || field->columnId.empty()) return false;
        const auto* column = runtime::databaseColumn(*target->table, field->columnId);
        return column && std::string_view(second) == std::string_view(column->physicalName);
      };
      for (const auto* field : target->fields) if (permitsField(field)) {
        policy.sawRead = true;
        return SQLITE_OK;
      }
      for (const auto* field : target->keyFields) if (permitsField(field)) {
        policy.sawRead = true;
        return SQLITE_OK;
      }
      if (policy.role == SqlRole::repositoryQuery && policy.filterFields) {
        for (const auto* field : *policy.filterFields) if (permitsField(field)) {
          policy.sawRead = true;
          return SQLITE_OK;
        }
      }
    }
    if (policy.role == SqlRole::repositoryRemoveByDml) {
      const auto* target = policy.target;
      if (!target || !target->table || !target->entity) return SQLITE_DENY;
      if (action == SQLITE_FUNCTION && second
          && (equalsAscii(second, "like") || equalsAscii(second, "glob"))) return SQLITE_OK;
      if (!databaseName || !equalsAscii(databaseName, "main") || !first) return SQLITE_DENY;
      if (action == SQLITE_DELETE && std::string_view(first) == target->table->physicalName) {
        policy.sawDelete = true;
        return SQLITE_OK;
      }
      if (action != SQLITE_READ || std::string_view(first) != target->table->physicalName || !second
          || !policy.filterFields) return SQLITE_DENY;
      for (const auto* field : *policy.filterFields) {
        if (!field || field->columnId.empty()) continue;
        const auto* column = runtime::databaseColumn(*target->table, field->columnId);
        if (column && std::string_view(second) == std::string_view(column->physicalName)) {
          policy.sawRead = true;
          return SQLITE_OK;
        }
      }
      return SQLITE_DENY;
    }
    if (policy.role == SqlRole::repositoryUpdateByDml) {
      const auto* target = policy.target;
      const auto* fields = policy.updateFields;
      if (!target || !target->table || !target->entity) return SQLITE_DENY;
      if (action == SQLITE_FUNCTION && second
          && (equalsAscii(second, "like") || equalsAscii(second, "glob"))) return SQLITE_OK;
      if (!databaseName || !equalsAscii(databaseName, "main") || !first) return SQLITE_DENY;
      if (action == SQLITE_UPDATE && std::string_view(first) == target->table->physicalName) {
        if (!second || !fields || fields->empty()) return SQLITE_DENY;
        for (std::size_t i = 0; i < fields->size(); ++i) {
          const auto* field = (*fields)[i];
          if (!field || field->generated || field->readOnly || field->columnId.empty()
              || std::find(target->fields.begin(), target->fields.end(), field) == target->fields.end()
              || std::find(target->entity->primaryKey.begin(), target->entity->primaryKey.end(), field->id)
                  != target->entity->primaryKey.end()
              || std::find(target->table->primaryKey.begin(), target->table->primaryKey.end(), field->columnId)
                  != target->table->primaryKey.end()) return SQLITE_DENY;
          for (std::size_t prior = 0; prior < i; ++prior)
            if ((*fields)[prior] == field || (*fields)[prior]->columnId == field->columnId) return SQLITE_DENY;
          const auto* column = runtime::databaseColumn(*target->table, field->columnId);
          if (!column || column->generated || std::string_view(second) != column->physicalName) continue;
          policy.sawUpdate = true;
          return SQLITE_OK;
        }
        return SQLITE_DENY;
      }
      if (action != SQLITE_READ || std::string_view(first) != target->table->physicalName || !second
          || !policy.filterFields) return SQLITE_DENY;
      for (const auto* field : *policy.filterFields) {
        if (!field || field->columnId.empty()) continue;
        const auto* column = runtime::databaseColumn(*target->table, field->columnId);
        if (column && std::string_view(second) == std::string_view(column->physicalName)) {
          policy.sawRead = true;
          return SQLITE_OK;
        }
      }
      return SQLITE_DENY;
    }
    if (policy.role == SqlRole::statementQuery) {
      const auto* target = policy.target;
      if (!target || !target->statement) return SQLITE_DENY;
      if (action == SQLITE_SELECT) { policy.sawSelect = true; return SQLITE_OK; }
      if (action == SQLITE_FUNCTION && second) {
        if (equalsAscii(second, "load_extension") || equalsAscii(second, "fts3_tokenizer")
            || equalsAscii(second, "randomblob") || equalsAscii(second, "zeroblob"))
          return SQLITE_DENY;
        return SQLITE_OK;
      }
      if (action != SQLITE_READ || !first || !second) return SQLITE_DENY;
      if (*second == '\0') {
        if (databaseName && !equalsAscii(databaseName, "main")) return SQLITE_DENY;
      } else if (!databaseName || !equalsAscii(databaseName, "main")) {
        return SQLITE_DENY;
      }
      for (const auto& resource : target->resources) {
        if (!resource.table || !resource.entity
            || std::string_view(first) != std::string_view(resource.table->physicalName)) continue;
        // SQLite 对 SELECT COUNT(*) 命名查询以空列名 "" 触发已登记表的 SQLITE_READ。
        if (*second == '\0') {
          policy.sawRead = true;
          return SQLITE_OK;
        }
        // 仅放行声明在 statement.resources 中的实体字段对应列（若 resources.fields 为空则允许该实体已登记列）。
        if (!resource.fields.empty()) {
          for (const auto* field : resource.fields) {
            if (!field || field->columnId.empty()) continue;
            const auto* column = runtime::databaseColumn(*resource.table, field->columnId);
            if (column && std::string_view(second) == std::string_view(column->physicalName)) {
              policy.sawRead = true;
              return SQLITE_OK;
            }
          }
        } else {
          for (const auto& field : resource.entity->fields) {
            const auto* column = runtime::databaseColumn(*resource.table, field.columnId);
            if (column && std::string_view(second) == std::string_view(column->physicalName)) {
              policy.sawRead = true;
              return SQLITE_OK;
            }
          }
        }
      }
      return SQLITE_DENY;
    }
    return SQLITE_DENY;
  }();
  if (result == SQLITE_DENY) policy.denied = true;
  return result;
}

ofsn_status_t runSessionTransaction(ofsn_database_session_t& session, const Deadline& deadline,
    const char* operation) noexcept {
  if (session.backend == runtime::DatabaseBackendKind::MariaDb) {
    return runMariaDbTransaction(session, deadline, operation);
  }
  return boundary([&]() -> ofsn_status_t {
    if (!operation) return OFSN_ERR_NULL_PTR;
    const bool starting = std::strcmp(operation, "begin") == 0;
    const bool committing = std::strcmp(operation, "commit") == 0;
    const bool rollingBack = std::strcmp(operation, "rollback") == 0;
    if (!starting && !committing && !rollingBack) return OFSN_ERR_INVALID_ARG;
    if (!session.connection || !session.connection->is_connected() || session.invalid
        || session.disposed || session.disposing) return OFSN_ERR_NOT_INITIALIZED;
    if (session.transaction != (static_cast<bool>(session.transactionHandle) || session.sqliteImmediateTx)) {
      session.invalid = true;
      return OFSN_ERR_INTERNAL;
    }
    if (starting ? session.transaction : !session.transaction) return starting ? OFSN_ERR_BUSY : OFSN_ERR_NOT_INITIALIZED;
    if (!rollingBack && deadlineExpired(deadline)) return OFSN_ERR_TIMEOUT;

    NativeBusyDeadline busy(session, deadline);
    if (!busy.ready()) return OFSN_ERR_INTERNAL;
    // 回滚负责释放资源，不允许进度截止中断；SQLite busy 等待仍受原业务期限约束。
    const auto progressDeadline = rollingBack ? Deadline::max() : deadline;
    Progress progress(session, progressDeadline);
    if (!rollingBack && progress.expired()) return OFSN_ERR_TIMEOUT;
    Authorizer authorizer(session, SqlRole::internal);
    busy.reset();
    try {
      if (starting) {
        const bool useImmediate = session.writable && (session.limits.poolProfile >= 2U
            || session.limits.readOnlyPoolSize > 0 || session.limits.writePoolSize > 0);
        if (useImmediate) {
          *session.connection << "BEGIN IMMEDIATE";
          session.sqliteImmediateTx = true;
        } else {
          session.transactionHandle = std::make_unique<soci::transaction>(*session.connection);
        }
        session.transaction = true;
      } else if (committing) {
        if (session.sqliteImmediateTx) {
          *session.connection << "COMMIT";
          session.sqliteImmediateTx = false;
        } else {
          session.transactionHandle->commit();
          session.transactionHandle.reset();
        }
        session.transaction = false;
      } else {
        if (session.sqliteImmediateTx) {
          *session.connection << "ROLLBACK";
          session.sqliteImmediateTx = false;
        } else {
          session.transactionHandle->rollback();
          session.transactionHandle.reset();
        }
        session.transaction = false;
      }
    } catch (const soci::sqlite3_soci_error& error) {
      if (!starting || (session.db && sqlite3_get_autocommit(session.db) == 0)) session.invalid = true;
      return sociStatus(error, authorizer.policy(), busy);
    } catch (const std::bad_alloc&) {
      if (!starting || (session.db && sqlite3_get_autocommit(session.db) == 0)) session.invalid = true;
      return OFSN_ERR_RESOURCE_EXHAUSTED;
    } catch (...) {
      if (!starting || (session.db && sqlite3_get_autocommit(session.db) == 0)) session.invalid = true;
      return sociStatus(authorizer.policy(), busy);
    }

    const auto observedAt = std::chrono::steady_clock::now();
#if defined(OFSL_DATABASE_OPFS_VALIDATION) && defined(__EMSCRIPTEN__)
    ofsl_validation_record_confirmation(std::chrono::duration<double, std::milli>(observedAt.time_since_epoch()).count(),
        std::chrono::duration<double, std::milli>(deadline.time_since_epoch()).count(), 0);
#endif
    if (!rollingBack && observedAt >= deadline) {
      // 事务动作已发生但超出本次期限；不伪造结果，并关闭状态不再可证明的会话。
      session.invalid = true;
      return OFSN_ERR_TIMEOUT;
    }
#if defined(OFSL_DATABASE_OPFS_VALIDATION) && defined(__EMSCRIPTEN__)
    ofsl_validation_hold_after_confirmation();
#endif
    return OFSN_OK;
  });
}

ofsn_status_t readSessionSchemaVersion(ofsn_database_session_t& session, soci::session& conn,
    const Deadline& deadline, std::int64_t* output) noexcept {
  if (session.backend == runtime::DatabaseBackendKind::MariaDb) {
    return readMariaDbSchemaVersion(session, conn, deadline, output);
  }
  if (!output) return OFSN_ERR_NULL_PTR;
  return boundary([&]() -> ofsn_status_t {
    if (deadlineExpired(deadline)) return OFSN_ERR_TIMEOUT;
    NativeBusyDeadline busy(session, deadline);
    if (!busy.ready()) return OFSN_ERR_NOT_INITIALIZED;
    Progress progress(session, deadline);
    Authorizer authorizer(session, SqlRole::info);
    std::int64_t schemaVersion = -1;
    try {
      soci::statement statement(conn);
      statement.alloc();
      statement.prepare("PRAGMA user_version");
      statement.exchange(soci::into(schemaVersion));
      statement.define_and_bind();
      if (progress.expired()) return OFSN_ERR_TIMEOUT;
      busy.reset();
      statement.execute();
      if (!statement.fetch() || statement.fetch()) return OFSN_ERR_INTERNAL;
      if (progress.expired()) return OFSN_ERR_TIMEOUT;
    } catch (const soci::sqlite3_soci_error& error) {
      return sociStatus(error, authorizer.policy(), busy);
    } catch (...) {
      return sociStatus(authorizer.policy(), busy);
    }
    *output = schemaVersion;
    return OFSN_OK;
  });
}

ofsn_status_t readSessionSchemaVersion(ofsn_database_session_t& session, const Deadline& deadline,
    std::int64_t* output) noexcept {
  if (!session.connection) return OFSN_ERR_NOT_INITIALIZED;
  return readSessionSchemaVersion(session, *session.connection, deadline, output);
}

ofsn_status_t validateSessionSchemaVersion(ofsn_database_session_t& session, soci::session& conn,
    const Deadline& deadline) noexcept {
  std::int64_t actualSchemaVersion = -1;
  const auto status = readSessionSchemaVersion(session, conn, deadline, &actualSchemaVersion);
  if (status != OFSN_OK) return status;
  if (actualSchemaVersion <= 0
      || static_cast<std::uint64_t>(actualSchemaVersion) != session.schemaVersion)
    return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
  return OFSN_OK;
}

ofsn_status_t validateSessionSchemaVersion(ofsn_database_session_t& session,
    const Deadline& deadline) noexcept {
  if (!session.connection) return OFSN_ERR_NOT_INITIALIZED;
  return validateSessionSchemaVersion(session, *session.connection, deadline);
}

}  // namespace ofsl::database
