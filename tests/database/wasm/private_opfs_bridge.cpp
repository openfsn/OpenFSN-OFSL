// @aiep ofsl-plan-0007-database-sqlite-mysql-unified-api#feature/db-wasm
// 仅供受控验证构建：此文件不参与生产 database 模块。
#include <emscripten.h>
#include <sqlite3.h>
#include <cstddef>
#include <cstdint>
#include <chrono>
#include <cstring>

#include "../../../cpp/core/database/database_internal.h"

extern "C" int ofsl_database_g0_authority_start(const char*, std::uint8_t*, std::uint64_t*) noexcept;
extern "C" int ofsl_database_g0_authority_stop() noexcept;
namespace {
struct Member final { const char* name; const char* signature; std::uint32_t offset, size; };
struct Code final { const char* name; std::int32_t value; };
static_assert(sizeof(void*) == 4 && sizeof(Member) == 16 && sizeof(Code) == 8);
#define MEMBER(type, name, signature) {#name, signature, offsetof(type, name), sizeof(((type*)nullptr)->name)}
// 名称和签名沿用 SQLite 3.46.1 ext/wasm/api/sqlite3-wasm.c 的三项描述；布局取本实例真实头文件。
const Member fileMembers[] = { MEMBER(sqlite3_file, pMethods, "p") };
const Member ioMembers[] = {
  MEMBER(sqlite3_io_methods, iVersion, "i"), MEMBER(sqlite3_io_methods, xClose, "i(p)"),
  MEMBER(sqlite3_io_methods, xRead, "i(ppij)"), MEMBER(sqlite3_io_methods, xWrite, "i(ppij)"),
  MEMBER(sqlite3_io_methods, xTruncate, "i(pj)"), MEMBER(sqlite3_io_methods, xSync, "i(pi)"),
  MEMBER(sqlite3_io_methods, xFileSize, "i(pp)"), MEMBER(sqlite3_io_methods, xLock, "i(pi)"),
  MEMBER(sqlite3_io_methods, xUnlock, "i(pi)"), MEMBER(sqlite3_io_methods, xCheckReservedLock, "i(pp)"),
  MEMBER(sqlite3_io_methods, xFileControl, "i(pip)"), MEMBER(sqlite3_io_methods, xSectorSize, "i(p)"),
  MEMBER(sqlite3_io_methods, xDeviceCharacteristics, "i(p)"), MEMBER(sqlite3_io_methods, xShmMap, "i(piiip)"),
  MEMBER(sqlite3_io_methods, xShmLock, "i(piii)"), MEMBER(sqlite3_io_methods, xShmBarrier, "v(p)"),
  MEMBER(sqlite3_io_methods, xShmUnmap, "i(pi)"), MEMBER(sqlite3_io_methods, xFetch, "i(pjip)"),
  MEMBER(sqlite3_io_methods, xUnfetch, "i(pjp)")
};
const Member vfsMembers[] = {
  MEMBER(sqlite3_vfs, iVersion, "i"), MEMBER(sqlite3_vfs, szOsFile, "i"),
  MEMBER(sqlite3_vfs, mxPathname, "i"), MEMBER(sqlite3_vfs, pNext, "p"),
  MEMBER(sqlite3_vfs, zName, "s"), MEMBER(sqlite3_vfs, pAppData, "p"),
  MEMBER(sqlite3_vfs, xOpen, "i(pppip)"), MEMBER(sqlite3_vfs, xDelete, "i(ppi)"),
  MEMBER(sqlite3_vfs, xAccess, "i(ppip)"), MEMBER(sqlite3_vfs, xFullPathname, "i(ppip)"),
  MEMBER(sqlite3_vfs, xDlOpen, "p(pp)"), MEMBER(sqlite3_vfs, xDlError, "p(pip)"),
  MEMBER(sqlite3_vfs, xDlSym, "p()"), MEMBER(sqlite3_vfs, xDlClose, "v(pp)"),
  MEMBER(sqlite3_vfs, xRandomness, "i(pip)"), MEMBER(sqlite3_vfs, xSleep, "i(pi)"),
  MEMBER(sqlite3_vfs, xCurrentTime, "i(pp)"), MEMBER(sqlite3_vfs, xGetLastError, "i(pip)"),
  MEMBER(sqlite3_vfs, xCurrentTimeInt64, "i(pp)"), MEMBER(sqlite3_vfs, xSetSystemCall, "i(ppp)"),
  MEMBER(sqlite3_vfs, xGetSystemCall, "p(pp)"), MEMBER(sqlite3_vfs, xNextSystemCall, "p(pp)")
};
#undef MEMBER
#define CODE(name) {#name, name}
const Code codes[] = {
  CODE(SQLITE_ACCESS_EXISTS), CODE(SQLITE_ACCESS_READWRITE), CODE(SQLITE_BUSY), CODE(SQLITE_CANTOPEN),
  CODE(SQLITE_ERROR), CODE(SQLITE_IOERR), CODE(SQLITE_IOERR_ACCESS), CODE(SQLITE_IOERR_CLOSE),
  CODE(SQLITE_IOERR_DELETE), CODE(SQLITE_IOERR_FSYNC), CODE(SQLITE_IOERR_LOCK), CODE(SQLITE_IOERR_READ),
  CODE(SQLITE_IOERR_SHORT_READ), CODE(SQLITE_IOERR_TRUNCATE), CODE(SQLITE_IOERR_UNLOCK), CODE(SQLITE_IOERR_WRITE),
  CODE(SQLITE_LOCK_EXCLUSIVE), CODE(SQLITE_LOCK_NONE), CODE(SQLITE_LOCK_PENDING), CODE(SQLITE_LOCK_RESERVED),
  CODE(SQLITE_LOCK_SHARED), CODE(SQLITE_LOCKED), CODE(SQLITE_MISUSE), CODE(SQLITE_NOTFOUND),
  CODE(SQLITE_OPEN_CREATE), CODE(SQLITE_OPEN_DELETEONCLOSE), CODE(SQLITE_OPEN_MAIN_DB),
  CODE(SQLITE_OPEN_READONLY), CODE(SQLITE_OPEN_READWRITE), CODE(SQLITE_IOCAP_UNDELETABLE_WHEN_OPEN)
};
#undef CODE
template <typename T, std::size_t N> constexpr int count(const T (&)[N]) { return static_cast<int>(N); }

// 首步直接验证同实例标准 VFS：第二模式只读重开，返回 41；错误返回负 SQLite 结果码。
int probe(const char* path, int readOnly) {
  sqlite3* db = nullptr;
  const int flags = readOnly ? SQLITE_OPEN_READONLY : SQLITE_OPEN_READWRITE | SQLITE_OPEN_CREATE;
  int rc = sqlite3_open_v2(path, &db, flags, "opfs");
  int result = 0;
  if (rc == SQLITE_OK && !readOnly) {
    rc = sqlite3_exec(db, "CREATE TABLE IF NOT EXISTS g0 (value INTEGER NOT NULL);"
        "DELETE FROM g0; INSERT INTO g0 VALUES (41);", nullptr, nullptr, nullptr);
  } else if (rc == SQLITE_OK) {
    sqlite3_stmt* statement = nullptr;
    rc = sqlite3_prepare_v2(db, "SELECT value FROM g0", -1, &statement, nullptr);
    if (rc == SQLITE_OK) {
      rc = sqlite3_step(statement);
      if (rc == SQLITE_ROW) { result = sqlite3_column_int(statement, 0); rc = SQLITE_OK; }
      else if (rc == SQLITE_DONE) rc = SQLITE_ERROR;
    }
    const int finalized = sqlite3_finalize(statement);
    if (rc == SQLITE_OK) rc = finalized;
  }
  const int closed = sqlite3_close(db);
  if (rc == SQLITE_OK) rc = closed;
  return rc == SQLITE_OK ? result : -rc;
}
thread_local std::chrono::steady_clock::time_point receiptTime;
thread_local bool receiptAvailable = false;
struct FailedCleanup final {
  void* operation = nullptr;
  ofsn_status_t (*cleanup)(void*) noexcept = nullptr;
  ofsn_status_t status = OFSN_OK;
};
thread_local FailedCleanup failedCleanup;
int cleanupStatus() noexcept { return failedCleanup.status; }

double markReceipt() noexcept {
  receiptTime = std::chrono::steady_clock::now();
  receiptAvailable = true;
  return std::chrono::duration<double, std::milli>(receiptTime.time_since_epoch()).count();
}

void clearReceipt() noexcept { receiptAvailable = false; }
}  // namespace

std::chrono::steady_clock::time_point ofsl_validation_consume_receipt(
    std::chrono::steady_clock::time_point fallback) noexcept {
  if (!receiptAvailable) return fallback;
  receiptAvailable = false;
  return receiptTime <= fallback ? receiptTime : fallback;
}

EM_JS(void, ofsl_database_private_publish_bridge, (std::uintptr_t alloc, std::uintptr_t dealloc, std::uintptr_t realloc,
    std::uintptr_t find, std::uintptr_t reg, std::uintptr_t unreg, std::uintptr_t uriBoolean,
    std::uintptr_t sourceId, std::uintptr_t probePtr, std::uintptr_t authorityStart, std::uintptr_t authorityStop,
    std::uintptr_t receiptMark, std::uintptr_t receiptClear, std::uintptr_t cleanupStatusPtr,
    const Member* file, int fileCount, int fileSize, const Member* io, int ioCount, int ioSize,
    const Member* vfs, int vfsCount, int vfsSize, const Code* values, int valueCount), {
  const receive = Module['ofslDatabaseValidationBridge'];
  if (typeof receive !== 'function') return;
  const bytes = () => new Uint8Array(wasmMemory.buffer);
  const view = () => new DataView(wasmMemory.buffer);
  const decode = (p) => { const b = bytes(); let end = p; while (b[end]) ++end;
    return new TextDecoder().decode(b.slice(p, end)); };
  const layout = (name, p, n, size) => {
    const members = {};
    for (let i = 0; i < n; ++i, p += 16) {
      const d = view(); const key = decode(d.getUint32(p, true));
      members[key] = {signature: decode(d.getUint32(p + 4, true)),
        offset: d.getUint32(p + 8, true), sizeof: d.getUint32(p + 12, true)};
    }
    return {name, sizeof: size, members};
  };
  const constants = {};
  for (let i = 0; i < valueCount; ++i, values += 8) {
    const d = view(); constants[decode(d.getUint32(values, true))] = d.getInt32(values + 4, true);
  }
  Module['ofslDatabaseOpfsValidationReady'] = false;
  receive({memory: wasmMemory, table: wasmTable,
    alloc: wasmTable.get(alloc), dealloc: wasmTable.get(dealloc), realloc: wasmTable.get(realloc),
    find: wasmTable.get(find), register: wasmTable.get(reg), unregister: wasmTable.get(unreg),
    uriBoolean: wasmTable.get(uriBoolean), sourceId: wasmTable.get(sourceId), probe: wasmTable.get(probePtr),
    authorityStart: wasmTable.get(authorityStart), authorityStop: wasmTable.get(authorityStop),
    markReceipt: wasmTable.get(receiptMark), clearReceipt: wasmTable.get(receiptClear),
    cleanupStatus: wasmTable.get(cleanupStatusPtr),
    structs: [layout('sqlite3_file', file, fileCount, fileSize), layout('sqlite3_io_methods', io, ioCount, ioSize),
      layout('sqlite3_vfs', vfs, vfsCount, vfsSize)], constants,
    isReady: () => Module['ofslDatabaseOpfsValidationReady'] === true,
    markReady: () => { Module['ofslDatabaseOpfsValidationReady'] = true; }});
});

namespace {
__attribute__((constructor)) void initializeBridge() {
  ofsl_database_private_publish_bridge(reinterpret_cast<std::uintptr_t>(&sqlite3_malloc), reinterpret_cast<std::uintptr_t>(&sqlite3_free),
      reinterpret_cast<std::uintptr_t>(&sqlite3_realloc), reinterpret_cast<std::uintptr_t>(&sqlite3_vfs_find),
      reinterpret_cast<std::uintptr_t>(&sqlite3_vfs_register), reinterpret_cast<std::uintptr_t>(&sqlite3_vfs_unregister),
      reinterpret_cast<std::uintptr_t>(&sqlite3_uri_boolean), reinterpret_cast<std::uintptr_t>(&sqlite3_sourceid),
      reinterpret_cast<std::uintptr_t>(&probe), reinterpret_cast<std::uintptr_t>(&ofsl_database_g0_authority_start),
      reinterpret_cast<std::uintptr_t>(&ofsl_database_g0_authority_stop),
      reinterpret_cast<std::uintptr_t>(&markReceipt), reinterpret_cast<std::uintptr_t>(&clearReceipt), reinterpret_cast<std::uintptr_t>(&cleanupStatus), fileMembers, count(fileMembers), sizeof(sqlite3_file),
      ioMembers, count(ioMembers), sizeof(sqlite3_io_methods), vfsMembers, count(vfsMembers), sizeof(sqlite3_vfs),
      codes, count(codes));
}
}  // namespace

EM_JS(int, ofsl_database_opfs_validation_ready, (), {
  return Module['ofslDatabaseOpfsValidationReady'] === true ? 1 : 0;
});

// 仅供验证调度使用：资源类型由 Generator 的现有 resourceName 声明给出。
extern "C" ofsn_status_t ofsl_validation_resource_acquire(
    const char* type, const void* resource, void** lease) noexcept {
  if (!type || !resource || !lease) return OFSN_ERR_NULL_PTR;
  *lease = nullptr;
  if (std::strcmp(type, "DatabaseSessionRef") != 0) return OFSN_ERR_NOT_SUPPORTED;
  auto* session = static_cast<ofsn_database_session_t*>(const_cast<void*>(resource));
  const auto status = ofsl::database::retainValidationSession(session);
  if (status == OFSN_OK) *lease = session;
  return status;
}

extern "C" ofsn_status_t ofsl_validation_resource_activate(
    void* lease, void* observer, ofsl::database::ValidationConfirm confirm) noexcept {
  return ofsl::database::activateValidationSession(static_cast<ofsn_database_session_t*>(lease), observer, confirm);
}

extern "C" ofsn_status_t ofsl_validation_value_timeout(const char* type, const char* item,
    const ofsl::ofstd::CanonicalJsonValue* value, std::int32_t* timeout) noexcept {
  if (!type || !item || !value || !timeout) return OFSN_ERR_NULL_PTR;
  if (std::strcmp(type, "optional") != 0 || std::strcmp(item, "OpenOptions") != 0)
    return OFSN_ERR_NOT_SUPPORTED;
  return ofsl::database::validationOpenOptionsTimeout(*value, timeout);
}

extern "C" ofsn_status_t ofsl_validation_result_policy(const char* type, std::int32_t* policy) noexcept {
  return ofsl::database::validationResultPolicy(type, policy);
}

extern "C" ofsn_status_t ofsl_validation_resource_timeout(void* lease, std::int32_t* timeout) noexcept {
  return ofsl::database::validationSessionTimeout(static_cast<ofsn_database_session_t*>(lease), timeout);
}

extern "C" ofsn_status_t ofsl_validation_resource_unknown(void* lease, const char* resultType,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* length) noexcept {
  return ofsl::database::prepareValidationUnknown(static_cast<ofsn_database_session_t*>(lease), resultType, output, capacity, length);
}

extern "C" ofsn_status_t ofsl_validation_resource_cancel(void* lease) noexcept {
  return ofsl::database::cancelValidationSession(static_cast<ofsn_database_session_t*>(lease));
}

extern "C" void ofsl_validation_resource_release(void* lease) noexcept {
  ofsl::database::releaseValidationSession(static_cast<ofsn_database_session_t*>(lease));
}

EM_JS(int, ofsl_validation_schedule_index, (int callback, void* value), {
  if (globalThis.__ofslG0Scheduled) return 0;
  globalThis.__ofslG0Scheduled = true;
  setTimeout(() => {
    const finish = () => { globalThis.__ofslAsyncifyEnabled = false; globalThis.__ofslG0Scheduled = false; };
    const run = Asyncify.instrumentFunction(getWasmTableEntry(callback));
    globalThis.__ofslAsyncifyEnabled = true;
    try {
      run(value);
      if (Asyncify.currData) Asyncify.whenDone().then(finish, (error) => { finish(); setTimeout(() => { throw error; }, 0); });
      else finish();
    } catch (error) { finish(); setTimeout(() => { throw error; }, 0); }
  }, 0);
  return 1;
});

extern "C" int ofsl_validation_schedule(void (*callback)(void*), void* value) noexcept {
  if (failedCleanup.operation) return 0;
  return ofsl_validation_schedule_index(static_cast<int>(reinterpret_cast<std::uintptr_t>(callback)), value);
}

EM_JS(int, ofsl_validation_fail_cleanup, (), { return globalThis.__ofslG0FailCleanup ? 1 : 0; });
EM_JS(void, ofsl_validation_record_confirmation, (double observed, double deadline, int phase), {
  if (!globalThis.__captureDispatch) return;
  const record = globalThis.__ofslConfirmationTiming ||= {};
  record.observedAt = performance.timeOrigin + observed;
  record.deadlineAt = performance.timeOrigin + deadline;
  record[phase ? 'afterCallbackAt' : 'beforeCallbackAt'] = performance.timeOrigin + performance.now();
});
EM_JS(void, ofsl_validation_hold_after_owned_result, (), {
  if (Asyncify.state === Asyncify.State.Rewinding) return Asyncify.handleSleep(() => {});
  const delay = Number(globalThis.__ofslG0HoldOwnedMs || 0);
  if (delay <= 0) return;
  globalThis.__ofslG0HoldOwnedMs = 0;
  globalThis.__ofslG0OwnedAt = performance.timeOrigin + performance.now();
  return Asyncify.handleSleep((wake) => setTimeout(() => wake(0), delay));
});

extern "C" void ofsl_validation_cleanup_failed(void* operation,
    ofsn_status_t (*cleanup)(void*) noexcept, ofsn_status_t status) noexcept {
  failedCleanup = {operation, cleanup, status};
}

// 仅供受控验证：确认后的物理返回可被延迟，Core 输出与截止时间不变。
EM_JS(void, ofsl_validation_hold_after_confirmation, (), {
  if (Asyncify.state === Asyncify.State.Rewinding) return Asyncify.handleSleep(() => {});
  const delay = Number(globalThis.__ofslG0AckHoldMs || 0);
  if (delay <= 0) return;
  globalThis.__ofslG0AckHoldMs = 0;
  globalThis.__ofslG0AckAt = performance.timeOrigin + performance.now();
  return Asyncify.handleSleep((wake) => setTimeout(() => wake(0), delay));
});
