// @aiep ofsl-plan-0007-database-sqlite-mysql-unified-api#feature/db-wasm
// 官方 Web 包 G3 扩展 Worker 动作：无显式事务竞争、取消/排空/获锁后竞态、CDP 配额与浏览器准入探针。
import { Database } from '/database-sdk/Database.js';

export const G3_ACTIONS = new Set([
  'g3-untx-open',
  'g3-untx-insert',
  'g3-untx-find',
  'g3-destroy-context',
  'g3-teardown',
  'g3-verify-readback',
  'g3-quota-seed',
  'g3-quota-write',
  'g3-quota-close',
  'g3-quota-recover',
  'g3-authority-probe',
]);

const QUOTA_ENTITY_ID = 'quota_records';
let quotaProbeState = null;

function textValue(value) {
  return {
    tag: 6, boolValue: null, int64Value: null, uint64Value: null, float64Value: null,
    textValue: value, bytesValue: null, decimalValue: null, dateValue: null, utcDateTimeValue: null,
  };
}

function quotaCatalog() {
  return {
    entities: [{
      id: QUOTA_ENTITY_ID,
      tableId: QUOTA_ENTITY_ID,
      fields: [
        {id: 'id', columnId: 'id', tag: 'INT64', nullable: '0', generated: '0', readOnly: '0'},
        {id: 'payload', columnId: 'payload', tag: 'TEXT', nullable: '0', generated: '0', readOnly: '0'},
      ],
      primaryKey: ['id'],
      relations: [],
    }],
    tables: [{
      id: QUOTA_ENTITY_ID,
      physicalName: 'quota_records',
      kind: 'TABLE',
      columns: [
        {id: 'id', physicalName: 'id', tag: 'INT64', nullable: '0', generated: '0'},
        {id: 'payload', physicalName: 'payload', tag: 'TEXT', nullable: '0', generated: '0'},
      ],
      primaryKey: ['id'],
      foreignKeys: [],
      indexes: [],
    }],
    statements: [], migrations: [], sequences: [], routines: [], blobs: [],
  };
}

function seedQuotaTable(sqlite3, filename) {
  const {capi, wasm} = sqlite3;
  const scope = wasm.scopedAllocPush();
  let database = 0;
  let failure = null;
  try {
    const out = wasm.scopedAlloc(wasm.ptrSizeof);
    wasm.pokePtr(out, 0);
    const flags = capi.SQLITE_OPEN_READWRITE | capi.SQLITE_OPEN_CREATE;
    const openStatus = capi.sqlite3_open_v2(filename, out, flags, 'opfs');
    database = wasm.peekPtr(out);
    if (openStatus !== capi.SQLITE_OK) {
      throw new Error(`配额测试库打开失败（${openStatus}）：${database ? capi.sqlite3_errmsg(database) : 'no handle'}`);
    }
    const sql = 'PRAGMA user_version = 1; CREATE TABLE quota_records (id INTEGER PRIMARY KEY, payload TEXT NOT NULL) STRICT';
    const execStatus = capi.sqlite3_exec(database, sql, 0, 0, 0);
    if (execStatus !== capi.SQLITE_OK) {
      throw new Error(`配额测试表初始化失败（${execStatus}）：${capi.sqlite3_errmsg(database)}`);
    }
  } catch (error) {
    failure = error;
  }
  let closeStatus = capi.SQLITE_OK;
  if (database) {
    try { closeStatus = capi.sqlite3_close_v2(database); }
    catch (error) { failure ??= error; }
  }
  try { wasm.scopedAllocPop(scope); }
  catch (error) { failure ??= error; }
  if (failure) throw failure;
  if (closeStatus !== capi.SQLITE_OK) throw new Error(`配额测试库关闭失败（${closeStatus}）`);
}

function assertCompatibilityId(value) {
  if (typeof value !== 'string' || !/^[0-9a-f]{64}$/u.test(value)) {
    throw new Error('测试宿主必须提供正式 database permission catalog compatibilityId');
  }
}

function assertInt64Text(value, label) {
  if (typeof value !== 'string' || !/^-?\d+$/u.test(value)) {
    throw new Error(`${label} 必须为十进制 INT64 字符串`);
  }
  return BigInt(value);
}

export async function handleG3Action(action, data, {module, runtime, sqlite3}, helpers) {
  const {
    createManagedContext,
    openSession,
    closeSession,
    databaseFilename,
    requiredLockProbe,
    serializeWorkerFailure,
    int64,
    entityId,
    probeAuthorityStatus,
  } = helpers;

  if (action === 'g3-authority-probe') {
    const status = probeAuthorityStatus(module);
    return {
      authorityStatus: status,
      environment: {
        userAgent: navigator.userAgent,
        platform: navigator.platform,
        crossOriginIsolated: globalThis.crossOriginIsolated,
        sharedArrayBuffer: typeof globalThis.SharedArrayBuffer === 'function',
        secureContext: globalThis.isSecureContext,
        opfsAvailable: typeof navigator.storage?.getDirectory === 'function',
      },
    };
  }

  if (action === 'g3-untx-open') {
    const probe = requiredLockProbe();
    if (probe.live) throw new Error('无事务竞争探针已有 Session');
    const timeoutMs = data.timeoutMs;
    if (!(timeoutMs === null || (Number.isInteger(timeoutMs) && timeoutMs >= 1 && timeoutMs <= 300000))) {
      throw new Error('timeoutMs 必须为 null 或 1..300000');
    }
    probe.live = await openSession(probe.managed.context, timeoutMs, probe.databaseId);
    return {opened: true, databaseId: probe.databaseId, databaseFilename: probe.databaseFilename, timeoutMs};
  }

  if (action === 'g3-untx-insert') {
    const probe = requiredLockProbe();
    if (!probe.live?.repository) throw new Error('无事务写入探针尚未打开 Repository');
    const id = assertInt64Text(data.rowId, 'rowId');
    const value = assertInt64Text(data.rowValue, 'rowValue');
    const postGrantRace = data.postGrantRace ?? null;
    const originalLocksRequest = postGrantRace ? navigator.locks.request.bind(navigator.locks) : null;
    let postGrantTriggered = false;
    let teardownPromise = null;
    let destroyPromise = null;
    if (postGrantRace) {
      let armed = true;
      navigator.locks.request = (name, options, callback) => {
        if (!armed) return originalLocksRequest(name, options, callback);
        armed = false;
        return originalLocksRequest(name, options, (lock) => {
          const result = callback(lock);
          // 浏览器已授锁；在获锁 microtask 与 callOperation 进入 WASM 之间触发取消。
          Promise.resolve().then(() => {
            postGrantTriggered = true;
            if (postGrantRace === 'context-destroy') {
              destroyPromise = probe.managed.context.destroy();
              destroyPromise.catch(() => {});
            } else if (postGrantRace === 'teardown') {
              probe.tornDown = true;
              teardownPromise = runtime.teardown();
              teardownPromise.catch(() => {});
            }
          });
          return result;
        });
      };
    }
    const startedAt = performance.now();
    try {
      self.postMessage({
        ok: true,
        action: 'g3-untx-insert-started',
        stage: 'before Repository.insert',
        databaseId: probe.databaseId,
        rowId: data.rowId,
      });
      const mutation = await probe.live.repository.insert(probe.managed.context, {
        id: int64(id),
        value: int64(value),
      });
      const elapsedMs = performance.now() - startedAt;
      let readbackMatches = null;
      if (data.verifyReadback) {
        const row = await probe.live.repository.find(probe.managed.context, entityId(id));
        readbackMatches = row?.fields?.value?.int64Value === value;
      }
      return {
        insertOk: true,
        stage: 'Repository.insert',
        elapsedMs,
        outcome: mutation.outcome,
        commitState: mutation.commitState,
        affectedRows: mutation.affectedRows?.toString() ?? null,
        readbackMatches,
        postGrantTriggered,
      };
    } catch (error) {
      const elapsedMs = performance.now() - startedAt;
      let teardownCompleted = null;
      let destroyCompleted = null;
      if (teardownPromise) {
        await teardownPromise;
        teardownCompleted = true;
      }
      if (destroyPromise) {
        await destroyPromise;
        destroyCompleted = true;
      }
      return {
        insertOk: false,
        stage: 'Repository.insert',
        elapsedMs,
        postGrantTriggered,
        teardownCompleted,
        destroyCompleted,
        error: serializeWorkerFailure(error),
      };
    } finally {
      if (originalLocksRequest) navigator.locks.request = originalLocksRequest;
    }
  }

  if (action === 'g3-untx-find') {
    const probe = requiredLockProbe();
    if (!probe.live?.repository) throw new Error('无事务读取探针尚未打开 Repository');
    const id = assertInt64Text(data.rowId, 'rowId');
    const startedAt = performance.now();
    try {
      const row = await probe.live.repository.find(probe.managed.context, entityId(id));
      return {
        findOk: true,
        elapsedMs: performance.now() - startedAt,
        found: row !== null,
        value: row?.fields?.value?.int64Value?.toString() ?? null,
      };
    } catch (error) {
      return {
        findOk: false,
        elapsedMs: performance.now() - startedAt,
        error: serializeWorkerFailure(error),
      };
    }
  }

  if (action === 'g3-destroy-context') {
    const probe = requiredLockProbe();
    const startedAt = performance.now();
    await probe.managed.context.destroy();
    return {destroyed: true, elapsedMs: performance.now() - startedAt};
  }

  if (action === 'g3-teardown') {
    const probe = requiredLockProbe();
    const startedAt = performance.now();
    probe.tornDown = true;
    await runtime.teardown();
    return {tornDown: true, elapsedMs: performance.now() - startedAt};
  }

  if (action === 'g3-verify-readback') {
    assertCompatibilityId(data.compatibilityId);
    const databaseId = data.databaseId ?? 'matrix';
    const checkIds = Array.isArray(data.checkIds) ? data.checkIds : [];
    const managed = await createManagedContext(module, runtime, data.compatibilityId, databaseId);
    let live = null;
    try {
      live = await openSession(managed.context, null, databaseId);
      const rows = {};
      for (const idText of checkIds) {
        const id = assertInt64Text(idText, 'checkId');
        const row = await live.repository.find(managed.context, entityId(id));
        rows[idText] = row === null ? null : (row.fields?.value?.int64Value?.toString() ?? null);
      }
      let recoveryWrite = null;
      if (data.recoveryRowId && data.recoveryRowValue) {
        const recId = assertInt64Text(data.recoveryRowId, 'recoveryRowId');
        const recVal = assertInt64Text(data.recoveryRowValue, 'recoveryRowValue');
        const inserted = await live.repository.insert(managed.context, {id: int64(recId), value: int64(recVal)});
        const read = await live.repository.find(managed.context, entityId(recId));
        recoveryWrite = {
          affectedRows: inserted.affectedRows?.toString() ?? null,
          readbackMatches: read?.fields?.value?.int64Value === recVal,
          readbackValue: read?.fields?.value?.int64Value?.toString() ?? null,
        };
      }
      return {verified: true, rows, recoveryWrite};
    } finally {
      if (live) await closeSession(live);
      await managed.close();
    }
  }

  if (action === 'g3-quota-seed') {
    assertCompatibilityId(data.compatibilityId);
    if (quotaProbeState) throw new Error('配额探针状态已占用');
    const filename = await databaseFilename();
    seedQuotaTable(sqlite3, filename);
    const managed = await createManagedContext(module, runtime, data.compatibilityId, 'matrix', quotaCatalog());
    let live = null;
    try {
      const session = await Database.open(managed.context, 'matrix',
        {timeoutMs: null, poolProfile: null, readOnlyPoolSize: null, writePoolSize: null});
      live = {session, repository: null};
      live.repository = await session.getRepository(managed.context, QUOTA_ENTITY_ID);
      const inserted = await live.repository.insert(managed.context, {
        id: int64(17n),
        payload: textValue('baseline'),
      });
      const read = await live.repository.find(managed.context, entityId(17n));
      quotaProbeState = {managed, live, databaseFilename: filename};
      return {
        seeded: true,
        databaseFilename: filename,
        affectedRows: inserted.affectedRows?.toString() ?? null,
        baselineMatches: read?.fields?.payload?.textValue === 'baseline',
      };
    } catch (error) {
      if (live) await closeSession(live);
      await managed.close();
      throw error;
    }
  }

  if (action === 'g3-quota-write') {
    if (!quotaProbeState) throw new Error('配额探针尚未建立');
    const payloadBytes = Number(data.payloadBytes ?? 131072);
    const payload = 'x'.repeat(payloadBytes);
    try {
      const mutation = await quotaProbeState.live.repository.insert(quotaProbeState.managed.context, {
        id: int64(18n),
        payload: textValue(payload),
      });
      return {
        writeOk: true,
        outcome: mutation.outcome,
        commitState: mutation.commitState,
        affectedRows: mutation.affectedRows?.toString() ?? null,
      };
    } catch (error) {
      return {
        writeOk: false,
        error: serializeWorkerFailure(error),
      };
    }
  }

  if (action === 'g3-quota-close') {
    const state = quotaProbeState;
    if (!state) return {closed: true, alreadyClosed: true};
    quotaProbeState = null;
    const cleanupErrors = [];
    if (state.live?.repository) {
      try { await state.live.repository.dispose(); }
      catch (error) { cleanupErrors.push({stage: 'repository.dispose', ...serializeWorkerFailure(error)}); }
    }
    if (state.live?.session) {
      try { await state.live.session.dispose(); }
      catch (error) { cleanupErrors.push({stage: 'session.dispose', ...serializeWorkerFailure(error)}); }
    }
    try { await state.managed.close(); }
    catch (error) { cleanupErrors.push({stage: 'managed.close', ...serializeWorkerFailure(error)}); }
    return {closed: cleanupErrors.length === 0, cleanupErrors};
  }

  if (action === 'g3-quota-recover') {
    assertCompatibilityId(data.compatibilityId);
    const payloadBytes = Number(data.payloadBytes ?? 131072);
    const expectedPayload = 'x'.repeat(payloadBytes);
    const managed = await createManagedContext(module, runtime, data.compatibilityId, 'matrix', quotaCatalog());
    let live = null;
    try {
      const session = await Database.open(managed.context, 'matrix',
        {timeoutMs: null, poolProfile: null, readOnlyPoolSize: null, writePoolSize: null});
      live = {session, repository: null};
      live.repository = await session.getRepository(managed.context, QUOTA_ENTITY_ID);
      const baseline = await live.repository.find(managed.context, entityId(17n));
      const failedRow = await live.repository.find(managed.context, entityId(18n));
      const retryWrite = await live.repository.insert(managed.context, {
        id: int64(19n),
        payload: textValue(expectedPayload),
      });
      const retryRead = await live.repository.find(managed.context, entityId(19n));
      const retryText = retryRead?.fields?.payload?.textValue ?? null;
      return {
        recovered: true,
        baselineMatches: baseline?.fields?.payload?.textValue === 'baseline',
        failedRowAbsent: failedRow === null,
        retryWriteOutcome: retryWrite.outcome,
        retryWriteCommitState: retryWrite.commitState,
        retryAffectedRows: retryWrite.affectedRows?.toString() ?? null,
        retryReadLength: retryText?.length ?? null,
        retryReadMatches: retryText === expectedPayload,
      };
    } finally {
      if (live) await closeSession(live);
      await managed.close();
    }
  }

  throw new Error(`未知的 G3 动作：${action}`);
}
