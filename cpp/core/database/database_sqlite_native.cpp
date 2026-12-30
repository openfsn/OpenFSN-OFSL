// @aiep ofsl-plan-0007-database-sqlite-mysql-unified-api#feature/db-provider
#include "database_internal.h"
#include "database_mariadb_native.hpp"

#include <algorithm>
#include <limits>
#include <new>
#if !defined(__EMSCRIPTEN__)
#include <thread>
#endif

#if defined(__EMSCRIPTEN__) && defined(OFSL_DATABASE_OPFS_VALIDATION)
extern "C" int ofsl_database_opfs_validation_ready();
#endif

namespace ofsl::database {
NativeBusyDeadline::NativeBusyDeadline(ofsn_database_session_t& session, const Deadline& deadline) noexcept
    : session_(session), deadline_(deadline), previous_(session.activeBusy) {
  session_.activeBusy = this;
  installed_ = session_.connection && session_.connection->is_connected();
}

NativeBusyDeadline::~NativeBusyDeadline() noexcept {
  if (session_.activeBusy == this) session_.activeBusy = previous_;
}

int NativeBusyDeadline::waitOne() noexcept {
#if !defined(__EMSCRIPTEN__)
  auto now = std::chrono::steady_clock::now();
  if (now < deadline_) {
    constexpr auto interval = std::chrono::milliseconds(5);
    std::this_thread::sleep_until((std::min)(now + interval, deadline_));
    now = std::chrono::steady_clock::now();
  }
  if (now >= deadline_) {
    timedOut_ = true;
    return 0;
  }
  return 1;
#else
  return 0;
#endif
}

int sqliteProgress(void* data) noexcept {
  const auto* session = static_cast<const ofsn_database_session_t*>(data);
#if defined(__EMSCRIPTEN__)
  if (session->invalid) return 1;
#endif
  return session->activeDeadline && deadlineExpired(*session->activeDeadline) ? 1 : 0;
}

int sqliteBusy(void* data, int) noexcept {
  auto* session = static_cast<ofsn_database_session_t*>(data);
  return session->activeBusy ? session->activeBusy->waitOne() : 0;
}

#if !defined(__EMSCRIPTEN__)
namespace {

ofsn_status_t rebuildPooledConnection(ofsn_database_session_t& session, std::size_t slot,
    soci::session& pooled, const Deadline& deadline) noexcept {
  try {
    pooled.close();
  } catch (...) {}
  const ofsn_status_t status = session.backend == runtime::DatabaseBackendKind::MariaDb
      ? configurePooledMariaDbConnection(session, pooled, deadline)
      : configurePooledSqliteConnection(session, pooled, deadline);
  if (status != OFSN_OK) {
    try { pooled.close(); } catch (...) {}
    return status;
  }
  std::lock_guard lock(session.readPoolMutex);
  if (slot < session.readPoolLastUsed.size()) {
    session.readPoolLastUsed[slot] = std::chrono::steady_clock::now();
  }
  return OFSN_OK;
}

bool isPooledConnectionHealthy(ofsn_database_session_t& session, soci::session& pooled) noexcept {
  if (!pooled.is_connected()) return false;
  if (session.backend != runtime::DatabaseBackendKind::Sqlite) return true;
  auto* backend = static_cast<soci::sqlite3_session_backend*>(pooled.get_backend());
  sqlite3* rawDb = backend ? reinterpret_cast<sqlite3*>(backend->conn_) : nullptr;
  if (!rawDb || sqlite3_db_readonly(rawDb, "main") != 1) return false;
  if (sqlite3_get_autocommit(rawDb) == 0) {
    Authorizer auth(session, SqlRole::internal);
    const Deadline noInterrupt = Deadline::max();
    ActiveDeadline active(session, noInterrupt);
    try {
      pooled << "ROLLBACK";
    } catch (...) {
      return false;
    }
    if (sqlite3_get_autocommit(rawDb) == 0) return false;
  }
  return true;
}

}  // namespace

ofsn_status_t configurePooledSqliteConnection(ofsn_database_session_t& session, soci::session& pooled,
    const Deadline& deadline) noexcept {
  if (session.sqlitePoolPath.empty() || session.sqlitePoolPath == ":memory:") return OFSN_ERR_NOT_INITIALIZED;
  if (deadlineExpired(deadline)) return OFSN_ERR_TIMEOUT;
  try {
    soci::connection_parameters readParams(soci::sqlite3, "");
    readParams.set_option("dbname", session.sqlitePoolPath);
    readParams.set_option("nocreate", "true");
    readParams.set_option("timeout", "0");
    readParams.set_option("readonly", "true");
    pooled.open(readParams);
    auto* pBackend = static_cast<soci::sqlite3_session_backend*>(pooled.get_backend());
    if (!pBackend || !pBackend->conn_) return OFSN_ERR_INTERNAL;
    auto* rawDb = reinterpret_cast<sqlite3*>(pBackend->conn_);
    if (sqlite3_db_config(rawDb, SQLITE_DBCONFIG_DEFENSIVE, 1, nullptr) != SQLITE_OK
        || sqlite3_db_config(rawDb, SQLITE_DBCONFIG_TRUSTED_SCHEMA, 0, nullptr) != SQLITE_OK
        || sqlite3_busy_handler(rawDb, sqliteBusy, &session) != SQLITE_OK) {
      return OFSN_ERR_INTERNAL;
    }
    sqlite3_progress_handler(rawDb, 1000, sqliteProgress, &session);
    constexpr int rowHardLimit = 16 * 1024 * 1024;
    constexpr int likePatternMaxLen = 256;
    (void)sqlite3_limit(rawDb, SQLITE_LIMIT_LENGTH, rowHardLimit);
    (void)sqlite3_limit(rawDb, SQLITE_LIMIT_SQL_LENGTH, session.limits.maxSqlBytes);
    (void)sqlite3_limit(rawDb, SQLITE_LIMIT_VARIABLE_NUMBER, session.limits.maxParameters);
    (void)sqlite3_limit(rawDb, SQLITE_LIMIT_LIKE_PATTERN_LENGTH, likePatternMaxLen);
    if (sqlite3_limit(rawDb, SQLITE_LIMIT_LENGTH, -1) < session.limits.maxValueBytes
        || sqlite3_limit(rawDb, SQLITE_LIMIT_SQL_LENGTH, -1) < session.limits.maxSqlBytes
        || sqlite3_limit(rawDb, SQLITE_LIMIT_VARIABLE_NUMBER, -1) < session.limits.maxParameters
        || sqlite3_limit(rawDb, SQLITE_LIMIT_LIKE_PATTERN_LENGTH, -1) != likePatternMaxLen) {
      return OFSN_ERR_NOT_SUPPORTED;
    }
    NativeBusyDeadline initBusy(session, deadline);
    ActiveDeadline activeInit(session, deadline);
    pooled << "PRAGMA foreign_keys = ON;";
    if (sqlite3_set_authorizer(rawDb, sqliteAuthorizer, &session) != SQLITE_OK) return OFSN_ERR_INTERNAL;
    return deadlineExpired(deadline) ? OFSN_ERR_TIMEOUT : OFSN_OK;
  } catch (const soci::sqlite3_soci_error& error) {
    if (deadlineExpired(deadline)) return OFSN_ERR_TIMEOUT;
    const int code = error.result() & 0xff;
    if (code == SQLITE_BUSY || code == SQLITE_LOCKED) return OFSN_ERR_BUSY;
    if (code == SQLITE_READONLY || code == SQLITE_PERM || code == SQLITE_AUTH) return OFSN_ERR_PERMISSION_DENIED;
    return OFSN_ERR_INTERNAL;
  } catch (const std::bad_alloc&) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (...) {
    return deadlineExpired(deadline) ? OFSN_ERR_TIMEOUT : OFSN_ERR_INTERNAL;
  }
}

ReadPoolLease::ReadPoolLease(ofsn_database_session_t& session, const Deadline& deadline) noexcept
    : session_(session) {
  if (!session.connection || session.invalid || session.disposed || session.disposing) {
    status_ = OFSN_ERR_NOT_INITIALIZED;
    return;
  }
  // 显式事务内或未配置只读连接池时固定走会话主连接，确保事务隔离一致性。
  if (session.transaction || !session.readPool) {
    connection_ = session.connection.get();
    status_ = OFSN_OK;
    return;
  }
  const auto now = std::chrono::steady_clock::now();
  if (now >= deadline) {
    status_ = OFSN_ERR_TIMEOUT;
    return;
  }
  const auto remMs = std::chrono::duration_cast<std::chrono::milliseconds>(deadline - now).count();
  const int waitMs = remMs <= 0 ? 0
      : static_cast<int>((std::min<long long>)(remMs, std::numeric_limits<int>::max()));
  try {
    if (!session.readPool->try_lease(slot_, waitMs)) {
      status_ = OFSN_ERR_TIMEOUT;
      return;
    }
  } catch (...) {
    status_ = deadlineExpired(deadline) ? OFSN_ERR_TIMEOUT : OFSN_ERR_INTERNAL;
    return;
  }
  leased_ = true;
  soci::session& pooled = session.readPool->at(slot_);
  bool idleExpired = false;
  {
    std::lock_guard lock(session.readPoolMutex);
    ++session.readPoolLeases;
    if (slot_ < session.readPoolLastUsed.size()) {
      const auto idle = std::chrono::steady_clock::now() - session.readPoolLastUsed[slot_];
      if (idle >= session.readPoolIdleTimeout) {
        idleExpired = true;
        ++session.readPoolIdleEvictions;
      }
    }
  }
  bool needsRebuild = idleExpired;
  if (!needsRebuild && !isPooledConnectionHealthy(session, pooled)) {
    std::lock_guard lock(session.readPoolMutex);
    ++session.readPoolHealthRebuilds;
    needsRebuild = true;
  }
  if (needsRebuild) {
    const auto rebuildStatus = rebuildPooledConnection(session, slot_, pooled, deadline);
    if (rebuildStatus != OFSN_OK) {
      status_ = rebuildStatus;
      return;
    }
  } else {
    std::lock_guard lock(session.readPoolMutex);
    if (slot_ < session.readPoolLastUsed.size()) {
      session.readPoolLastUsed[slot_] = std::chrono::steady_clock::now();
    }
  }
  connection_ = &pooled;
  status_ = OFSN_OK;
}

ReadPoolLease::~ReadPoolLease() noexcept {
  if (!leased_ || !session_.readPool) return;
  soci::session& pooled = session_.readPool->at(slot_);
  if (pooled.is_connected()) {
    if (session_.backend == runtime::DatabaseBackendKind::Sqlite) {
      auto* backend = static_cast<soci::sqlite3_session_backend*>(pooled.get_backend());
      sqlite3* rawDb = backend ? reinterpret_cast<sqlite3*>(backend->conn_) : nullptr;
      if (!rawDb) {
        try { pooled.close(); } catch (...) {}
      } else if (sqlite3_get_autocommit(rawDb) == 0) {
        Authorizer auth(session_, SqlRole::internal);
        const Deadline noInterrupt = Deadline::max();
        ActiveDeadline active(session_, noInterrupt);
        bool rolledBack = false;
        try {
          pooled << "ROLLBACK";
          rolledBack = sqlite3_get_autocommit(rawDb) != 0;
        } catch (...) {
          rolledBack = false;
        }
        if (rolledBack) {
          std::lock_guard lock(session_.readPoolMutex);
          ++session_.readPoolRollbacks;
        } else {
          try { pooled.close(); } catch (...) {}
        }
      }
    } else {
      bool cleaned = false;
      try {
        pooled << "ROLLBACK";
        cleaned = true;
      } catch (...) {
        cleaned = false;
      }
      if (cleaned) {
        std::lock_guard lock(session_.readPoolMutex);
        ++session_.readPoolRollbacks;
      } else {
        try { pooled.close(); } catch (...) {}
      }
    }
  }
  {
    std::lock_guard lock(session_.readPoolMutex);
    ++session_.readPoolReturns;
    if (slot_ < session_.readPoolLastUsed.size()) {
      session_.readPoolLastUsed[slot_] = std::chrono::steady_clock::now();
    }
  }
  try {
    session_.readPool->give_back(slot_);
  } catch (...) {}
  leased_ = false;
}
#else
ReadPoolLease::ReadPoolLease(ofsn_database_session_t& session, const Deadline&) noexcept
    : session_(session) {
  if (!session.connection || session.invalid || session.disposed || session.disposing) {
    status_ = OFSN_ERR_NOT_INITIALIZED;
    return;
  }
  connection_ = session.connection.get();
  status_ = OFSN_OK;
}

ReadPoolLease::~ReadPoolLease() noexcept = default;
#endif

ofsn_status_t openNativeDatabase(const NativeMapping& trusted, ofsn_database_session_t& session,
    const Deadline& deadline) noexcept {
  if (trusted.backend == runtime::DatabaseBackendKind::MariaDb) {
    return openMariaDbDatabase(trusted, session, deadline);
  }
  return boundary([&]() -> ofsn_status_t {
    if (trusted.path.empty()) return OFSN_ERR_PERMISSION_DENIED;
#if defined(__EMSCRIPTEN__)
#if defined(OFSL_DATABASE_OPFS_VALIDATION)
    if (!ofsl_database_opfs_validation_ready() || !sqlite3_vfs_find("opfs")) return OFSN_ERR_NOT_SUPPORTED;
#else
    if (!sqlite3_vfs_find("opfs")) return OFSN_ERR_NOT_SUPPORTED;
#endif
#elif defined(_WIN32) || (defined(__linux__) && !defined(__ANDROID__))
    if (deadlineExpired(deadline)) return OFSN_ERR_TIMEOUT;
#else
    if (deadlineExpired(deadline)) return OFSN_ERR_TIMEOUT;
    return OFSN_ERR_NOT_SUPPORTED;
#endif
    if (deadlineExpired(deadline)) return OFSN_ERR_TIMEOUT;

    const auto fail = [&](ofsn_status_t status) noexcept {
      session.db = nullptr;
      session.connection.reset();
      return status;
    };
    soci::connection_parameters parameters(soci::sqlite3, "");
    parameters.set_option("dbname", trusted.path);
    // 打开逻辑数据库不得创建底层文件；文件创建属于独立的可信操作，默认按只读方式打开。
    parameters.set_option("nocreate", "true");
    parameters.set_option("timeout", "0");
    if (!session.writable) parameters.set_option("readonly", "true");
#if defined(__EMSCRIPTEN__)
    parameters.set_option("vfs", "opfs");
#endif
#if defined(_WIN32) || (defined(__linux__) && !defined(__ANDROID__))
    if (deadlineExpired(deadline)) return fail(OFSN_ERR_TIMEOUT);
    try {
      // trusted.path 来自 Runtime 的可信映射；Windows 与 Linux 使用系统默认 SQLite VFS 与宿主权限模型。
      session.connection = std::make_unique<soci::session>(parameters);
    } catch (const soci::sqlite3_soci_error& error) {
      if (deadlineExpired(deadline)) return fail(OFSN_ERR_TIMEOUT);
      const int code = error.result() & 0xff;
      switch (code) {
        case SQLITE_BUSY: case SQLITE_LOCKED: return fail(OFSN_ERR_BUSY);
        case SQLITE_INTERRUPT: return fail(OFSN_ERR_TIMEOUT);
        case SQLITE_AUTH: case SQLITE_PERM: case SQLITE_READONLY: return fail(OFSN_ERR_PERMISSION_DENIED);
        case SQLITE_TOOBIG: case SQLITE_NOMEM: case SQLITE_FULL: return fail(OFSN_ERR_RESOURCE_EXHAUSTED);
        case SQLITE_CONSTRAINT: return fail(OFSN_ERR_INVALID_ARG);
        default: return fail(OFSN_ERR_INTERNAL);
      }
    } catch (const std::bad_alloc&) {
      if (deadlineExpired(deadline)) return fail(OFSN_ERR_TIMEOUT);
      return fail(OFSN_ERR_RESOURCE_EXHAUSTED);
    } catch (...) {
      if (deadlineExpired(deadline)) return fail(OFSN_ERR_TIMEOUT);
      return fail(OFSN_ERR_INTERNAL);
    }
#else
    session.connection = std::make_unique<soci::session>(parameters);
#endif
    if (deadlineExpired(deadline)) return fail(OFSN_ERR_TIMEOUT);
    auto* backend = static_cast<soci::sqlite3_session_backend*>(session.connection->get_backend());
    if (!backend || !backend->conn_) return fail(OFSN_ERR_INTERNAL);
    session.db = reinterpret_cast<sqlite3*>(backend->conn_);

    // This is the same connection opened and owned by SOCI. The borrowed raw
    // handle is used only for SQLite host-safety configuration and limits.
    if (sqlite3_db_config(session.db, SQLITE_DBCONFIG_DEFENSIVE, 1, nullptr) != SQLITE_OK
        || sqlite3_db_config(session.db, SQLITE_DBCONFIG_TRUSTED_SCHEMA, 0, nullptr) != SQLITE_OK
        || sqlite3_busy_handler(session.db, sqliteBusy, &session) != SQLITE_OK) return fail(OFSN_ERR_INTERNAL);
    sqlite3_progress_handler(session.db, 1000, sqliteProgress, &session);
    // SQLite 的长度限制覆盖整行而非单个值；用独立硬限约束引擎分配，不把单值限额当行限额。
    constexpr int rowHardLimit = 16 * 1024 * 1024;
    constexpr int likePatternMaxLen = 256;
    (void)sqlite3_limit(session.db, SQLITE_LIMIT_LENGTH, rowHardLimit);
    (void)sqlite3_limit(session.db, SQLITE_LIMIT_SQL_LENGTH, session.limits.maxSqlBytes);
    (void)sqlite3_limit(session.db, SQLITE_LIMIT_VARIABLE_NUMBER, session.limits.maxParameters);
    (void)sqlite3_limit(session.db, SQLITE_LIMIT_LIKE_PATTERN_LENGTH, likePatternMaxLen);
    if (sqlite3_limit(session.db, SQLITE_LIMIT_LENGTH, -1) < session.limits.maxValueBytes
        || sqlite3_limit(session.db, SQLITE_LIMIT_SQL_LENGTH, -1) < session.limits.maxSqlBytes
        || sqlite3_limit(session.db, SQLITE_LIMIT_VARIABLE_NUMBER, -1) < session.limits.maxParameters
        || sqlite3_limit(session.db, SQLITE_LIMIT_LIKE_PATTERN_LENGTH, -1) != likePatternMaxLen)
      return fail(OFSN_ERR_NOT_SUPPORTED);

    // 在安装 Authorizer 前由 Core 受控初始化外键与 WAL 日志模式，确保非授权 SQL 无法执行任何 PRAGMA。
    {
      struct InitDeadlineScope final {
        ofsn_database_session_t& s;
        const Deadline* prev;
        InitDeadlineScope(ofsn_database_session_t& sess, const Deadline& d) noexcept
            : s(sess), prev(sess.activeDeadline) { s.activeDeadline = &d; }
        ~InitDeadlineScope() noexcept { s.activeDeadline = prev; }
      };
      NativeBusyDeadline initBusy(session, deadline);
      InitDeadlineScope activeInit(session, deadline);
      try {
        *session.connection << "PRAGMA foreign_keys = ON;";
#if !defined(__EMSCRIPTEN__)
        // 仅在显式启用高并发/低延迟连接池配置时切换 WAL；默认单连接维持原 DELETE 日志语义以兼容既有锁/回滚矩阵合同。
        const bool enableWal = session.limits.poolProfile >= 2U || session.limits.readOnlyPoolSize > 0
            || session.limits.writePoolSize > 0;
        if (enableWal && session.writable && trusted.path != ":memory:") {
          std::string currentJournal;
          *session.connection << "PRAGMA journal_mode;", soci::into(currentJournal);
          if (currentJournal != "wal" && currentJournal != "WAL") {
            std::string newJournal;
            *session.connection << "PRAGMA journal_mode = WAL;", soci::into(newJournal);
          }
          *session.connection << "PRAGMA synchronous = NORMAL;";
        }
#endif
      } catch (const soci::sqlite3_soci_error& error) {
        if (initBusy.timedOut() || deadlineExpired(deadline)) return fail(OFSN_ERR_TIMEOUT);
        const int code = error.result() & 0xff;
        if (code == SQLITE_BUSY || code == SQLITE_LOCKED) return fail(OFSN_ERR_BUSY);
        if (code == SQLITE_READONLY || code == SQLITE_PERM) return fail(OFSN_ERR_PERMISSION_DENIED);
        return fail(OFSN_ERR_INTERNAL);
      } catch (...) {
        return fail(deadlineExpired(deadline) ? OFSN_ERR_TIMEOUT : OFSN_ERR_INTERNAL);
      }
    }

    if (sqlite3_set_authorizer(session.db, sqliteAuthorizer, &session) != SQLITE_OK) return fail(OFSN_ERR_INTERNAL);

#if !defined(__EMSCRIPTEN__)
    session.sqlitePoolPath = trusted.path;
    const std::uint32_t readSize = session.limits.readOnlyPoolSize > 0 ? session.limits.readOnlyPoolSize
        : (session.limits.poolProfile == 3U ? 2U : (session.limits.poolProfile == 4U ? 4U : 0U));
    if (readSize > 0 && trusted.path != ":memory:") {
      try {
        session.readPool = std::make_unique<soci::connection_pool>(readSize);
        session.readPoolLastUsed.assign(readSize, std::chrono::steady_clock::now());
        for (std::uint32_t i = 0; i < readSize; ++i) {
          const auto pooledStatus = configurePooledSqliteConnection(session, session.readPool->at(i), deadline);
          if (pooledStatus != OFSN_OK) {
            session.readPool.reset();
            session.readPoolLastUsed.clear();
            return fail(pooledStatus);
          }
        }
      } catch (...) {
        session.readPool.reset();
        session.readPoolLastUsed.clear();
        return fail(deadlineExpired(deadline) ? OFSN_ERR_TIMEOUT : OFSN_ERR_INTERNAL);
      }
    }
#endif
    if (deadlineExpired(deadline)) return fail(OFSN_ERR_TIMEOUT);
    return OFSN_OK;
  });
}
}  // namespace ofsl::database
