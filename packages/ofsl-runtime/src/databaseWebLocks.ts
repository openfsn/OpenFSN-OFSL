// 数据库 WASM 路径 Web Locks 并发准入协调器。

import type { MemoryArena } from './memoryArena.js';
import type { OfslHandle, RawWasmInstanceLike, WasmMemoryCarrier } from './runtimeTypes.js';
import { parseStrictJson } from './strictJson.js';

const OFSN_ERR_NOT_INITIALIZED = -4;
const OFSN_ERR_NOT_SUPPORTED = -5;
const OFSN_ERR_RESOURCE_EXHAUSTED = -6;
const OFSN_ERR_TIMEOUT = -8;
const OFSN_ERR_PERMISSION_DENIED = -9;
const OFSN_ERR_BUFFER_TOO_SMALL = -3;
const OFSN_OK = 0;

interface DatabaseBridgeContextIdentity {
  wasm?: unknown;
  handle?: unknown;
  destroyContext?: unknown;
  destroyPromise?: unknown;
}

export interface DatabaseWebLocksBridge {
  contextHandle(ctx: unknown): OfslHandle;
  contextIdentity(ctx: unknown): DatabaseBridgeContextIdentity;
  invoke(functionExportName: string, inputs: unknown[], resultKind?: unknown, options?: unknown): Promise<unknown>;
  nullPointer(): OfslHandle;
  runInArena<T>(callback: (mem: MemoryArena) => T): T;
  toU64Arg(value: number | bigint): bigint;
}

export interface DatabaseWebLocksAdapter {
  callOperation(functionExportName: string, inputs: unknown[], resultKind: unknown, options: unknown): Promise<unknown>;
  acquire(identity: string, timeoutMs: number, contextIdentity: DatabaseBridgeContextIdentity): Promise<{ leaseId: number; request: PendingLockRequest }>;
  release(leaseId: number): void;
  abortContext(contextIdentity: unknown): void;
  abortPending(reason?: Error): void;
  beginTeardown(): void;
}

interface PendingLockRequest {
  requestId: number;
  contextIdentity: DatabaseBridgeContextIdentity;
  deadline: number;
  phase: 'queued' | 'granted' | 'handed-off' | 'released' | 'aborted';
  cancellationReason: Error | null;
  timer: ReturnType<typeof setTimeout> | null;
  abort(reason: Error): void;
}

interface LeaseEntry {
  gate: { promise: Promise<void>; resolve: () => void; reject: (err: unknown) => void };
  request: PendingLockRequest;
}

function databaseError(code: number, name: string, message: string): Error & { code: number; name: string; module: 'database' } {
  return Object.assign(new Error(message), { code, name, module: 'database' as const });
}

function databaseOpenTimeout(options: unknown): number | null {
  if (!(options instanceof Uint8Array)) return null;
  try {
    const value = parseStrictJson(options, { label: 'databaseWebLocks' });
    if (value === null) return 30000;
    if (typeof value !== 'object' || Array.isArray(value)) return null;
    const obj = value as { timeoutMs?: unknown };
    if (!Object.hasOwn(obj, 'timeoutMs') || obj.timeoutMs === null) return 30000;
    return typeof obj.timeoutMs === 'number' && Number.isSafeInteger(obj.timeoutMs) && obj.timeoutMs > 0 && obj.timeoutMs <= 300000
      ? obj.timeoutMs
      : null;
  } catch { return null; }
}

const REPOSITORY_WEB_LOCK_KINDS: Readonly<Record<string, number>> = Object.freeze({
  ofsn_database_repository_find: 1,
  ofsn_database_repository_find_by: 1,
  ofsn_database_repository_find_one_by: 1,
  ofsn_database_repository_count: 1,
  ofsn_database_repository_insert: 2,
  ofsn_database_repository_update: 2,
  ofsn_database_repository_update_by: 2,
  ofsn_database_repository_remove: 2,
  ofsn_database_repository_remove_by: 2,
});

export function isDatabaseWebLockOperation(functionExportName: string): boolean {
  return functionExportName === 'ofsn_database_session_open'
    || functionExportName === 'ofsn_database_session_begin'
    || functionExportName === 'ofsn_database_session_query'
    || Object.hasOwn(REPOSITORY_WEB_LOCK_KINDS, functionExportName);
}

function createDeferred() {
  let resolve!: () => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<void>((complete, fail) => { resolve = complete; reject = fail; });
  return { promise, resolve, reject };
}

async function lockNameFor(identity: string): Promise<string> {
  if (typeof identity !== 'string' || identity.length === 0) {
    throw databaseError(OFSN_ERR_NOT_SUPPORTED, 'OFSN_ERR_NOT_SUPPORTED', 'database lock identity is unavailable');
  }
  const subtle = globalThis.crypto?.subtle;
  if (!subtle || typeof TextEncoder !== 'function') {
    throw databaseError(OFSN_ERR_NOT_SUPPORTED, 'OFSN_ERR_NOT_SUPPORTED', 'Web Crypto is required for database lock names');
  }
  const bytes = new TextEncoder().encode(identity);
  const digest = new Uint8Array(await subtle.digest('SHA-256', bytes));
  let hex = '';
  for (const value of digest) hex += value.toString(16).padStart(2, '0');
  return `openfsn:ofsl:database:${hex}`;
}

// @aiep ofsl-plan-0007-database-sqlite-mysql-unified-api#feature/db-wasm
export function createDatabaseWebLocks(
  moduleInstance: RawWasmInstanceLike,
  runtime: WasmMemoryCarrier,
  bridge: DatabaseWebLocksBridge,
): DatabaseWebLocksAdapter {
  const bridgeProperty = '__ofslDatabaseWebLocks';
  if (!moduleInstance || (typeof moduleInstance !== 'object' && typeof moduleInstance !== 'function')
      || Reflect.has(moduleInstance, bridgeProperty) || !Object.isExtensible(moduleInstance)) {
    throw new TypeError('database WASM Module 的 Web Locks bridge 属性已被占用、继承或不可扩展');
  }
  const pending = new Map<number, PendingLockRequest>();
  const leases = new Map<number, LeaseEntry>();
  let nextRequestId = 1;
  let nextLeaseId = 1;
  let closing = false;

  const release = (leaseId: number): void => {
    const lease = leases.get(Number(leaseId));
    if (!lease) return;
    leases.delete(Number(leaseId));
    if (lease.request.phase !== 'aborted') lease.request.phase = 'released';
    if (lease.request.timer !== null) clearTimeout(lease.request.timer);
    pending.delete(lease.request.requestId);
    lease.gate.resolve();
  };

  const lifecycle = moduleInstance?.ofslDatabaseWorkerLifecycle;

  const assertAdmissionActive = (admission: { leaseId: number; request: PendingLockRequest } | null): void => {
    const { leaseId, request } = admission ?? {};
    if (request?.cancellationReason) throw request.cancellationReason;
    if (!request || leaseId === undefined || request.phase !== 'granted' || leases.get(leaseId)?.request !== request) {
      throw databaseError(OFSN_ERR_NOT_INITIALIZED, 'OFSN_ERR_NOT_INITIALIZED', 'database Web Lock admission is no longer active');
    }
    if (lifecycle?.suspended) {
      const error = databaseError(OFSN_ERR_PERMISSION_DENIED, 'OFSN_ERR_PERMISSION_DENIED', '页面生命周期已撤销数据库操作权限');
      request.abort(error);
      throw request.cancellationReason ?? error;
    }
    if (closing || !isContextActive(request.contextIdentity, runtime)) {
      const error = databaseError(OFSN_ERR_NOT_INITIALIZED, 'OFSN_ERR_NOT_INITIALIZED', 'database Context or Runtime is closing');
      request.abort(error);
      throw request.cancellationReason ?? error;
    }
    if (performance.now() >= request.deadline) {
      const error = databaseError(OFSN_ERR_TIMEOUT, 'OFSN_ERR_TIMEOUT', 'database lock deadline expired');
      request.abort(error);
      throw request.cancellationReason ?? error;
    }
  };

  const markAdmissionHandedOff = (admission: { leaseId: number; request: PendingLockRequest }): void => {
    assertAdmissionActive(admission);
    admission.request.phase = 'handed-off';
    if (admission.request.timer !== null) clearTimeout(admission.request.timer);
    pending.delete(admission.request.requestId);
  };

  const abortPending = (reason: Error = databaseError(
    OFSN_ERR_NOT_INITIALIZED,
    'OFSN_ERR_NOT_INITIALIZED',
    'database Web Lock admission was cancelled',
  )): void => {
    for (const request of pending.values()) request.abort(reason);
  };

  const unsubscribeLifecycle = typeof lifecycle?.subscribe === 'function'
    ? lifecycle.subscribe(() => abortPending(databaseError(
      OFSN_ERR_PERMISSION_DENIED,
      'OFSN_ERR_PERMISSION_DENIED',
      '页面生命周期已撤销数据库操作权限',
    )))
    : null;

  const adapter: DatabaseWebLocksAdapter = {
    async callOperation(functionExportName, inputs, resultKind, options) {
      if (!Array.isArray(inputs) || inputs.length < 2) {
        throw new TypeError(`${functionExportName} 缺少 Web Lock admission 输入`);
      }
      if (!runtime || !bridge) {
        throw databaseError(OFSN_ERR_NOT_SUPPORTED, 'OFSN_ERR_NOT_SUPPORTED', 'database Web Lock runtime bridge is unavailable');
      }
      const contextIdentity = bridge.contextIdentity(inputs[0]);
      const timeoutMs = functionExportName === 'ofsn_database_session_open'
        ? databaseOpenTimeout(inputs[2])
        : null;
      if (timeoutMs === null && functionExportName === 'ofsn_database_session_open') {
        // 非法选项交由原 Core 路径按既有合同返回错误。
        return bridge.invoke(functionExportName, inputs, resultKind, options);
      }

      const prepared = prepareDatabaseAdmission(functionExportName, inputs, timeoutMs, runtime, bridge);
      if (prepared.alreadyLocked) {
        return bridge.invoke(functionExportName, inputs, resultKind, options);
      }
      const token = prepared.token;
      let leaseId = 0;
      let activated = false;
      let finished = false;
      let transferred = false;
      let admission: { leaseId: number; request: PendingLockRequest } | null = null;
      try {
        const request = databaseAdmissionDetails(token, runtime, bridge);
        admission = await adapter.acquire(request.identity, request.timeoutMs, contextIdentity);
        leaseId = admission.leaseId;
        assertAdmissionActive(admission);
        activateDatabaseAdmission(token, leaseId, runtime);
        activated = true;
        assertAdmissionActive(admission);
        markAdmissionHandedOff(admission);
        const result = await bridge.invoke(functionExportName, inputs, resultKind, options);
        transferred = finishDatabaseAdmission(token, runtime, bridge);
        finished = true;
        if (!transferred) adapter.release(leaseId);
        return result;
      } finally {
        if (!finished) {
          let cancelled = false;
          try {
            cancelDatabaseAdmission(token, runtime);
            cancelled = true;
          } catch { /* 保留原始 Web Lock/Core 错误。 */ }
          // 未激活时 C++ 尚未接管 leaseId；已激活的 begin 交由 C++ 析构按 leaseTransferred 精确释锁。
          if (leaseId !== 0 && !transferred
              && (!activated || (!cancelled && functionExportName !== 'ofsn_database_session_begin'))) {
            adapter.release(leaseId);
          }
        }
      }
    },

    async acquire(identity, timeoutMs, contextIdentity) {
      if (lifecycle?.suspended) {
        throw databaseError(OFSN_ERR_PERMISSION_DENIED, 'OFSN_ERR_PERMISSION_DENIED', '页面生命周期已撤销数据库操作权限');
      }
      if (closing) throw databaseError(OFSN_ERR_NOT_INITIALIZED, 'OFSN_ERR_NOT_INITIALIZED', 'database Runtime is closing');
      const locks = (globalThis as { navigator?: { locks?: LockManager } }).navigator?.locks;
      if (!locks || typeof locks.request !== 'function' || typeof AbortController !== 'function') {
        throw databaseError(OFSN_ERR_NOT_SUPPORTED, 'OFSN_ERR_NOT_SUPPORTED', 'Web Locks API is unavailable');
      }
      if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 300000) {
        throw databaseError(OFSN_ERR_TIMEOUT, 'OFSN_ERR_TIMEOUT', 'database lock deadline expired');
      }

      const deadline = performance.now() + timeoutMs;
      const controller = new AbortController();
      const requestId = nextRequestId++;
      const acquired = createDeferred();
      acquired.promise.catch(() => {});
      let acquiredLease = 0;
      let timer: ReturnType<typeof setTimeout> | null = null;
      let resolveAcquired!: (value: number) => void;
      let rejectAcquired!: (reason: unknown) => void;
      const acquiredLeasePromise = new Promise<number>((res, rej) => {
        resolveAcquired = res;
        rejectAcquired = rej;
      });
      acquiredLeasePromise.catch(() => {});

      const request: PendingLockRequest = {
        requestId,
        contextIdentity,
        deadline,
        phase: 'queued',
        cancellationReason: null,
        timer: null,
        abort(reason) {
          if (this.phase === 'aborted' || this.phase === 'handed-off' || this.phase === 'released') return;
          this.cancellationReason = reason;
          this.phase = 'aborted';
          if (!controller.signal.aborted) controller.abort();
          rejectAcquired(reason);
          if (acquiredLease) release(acquiredLease);
          else {
            if (this.timer !== null) clearTimeout(this.timer);
            pending.delete(requestId);
          }
        },
      };
      pending.set(requestId, request);

      const timeoutError = databaseError(OFSN_ERR_TIMEOUT, 'OFSN_ERR_TIMEOUT', 'database lock deadline expired');
      timer = setTimeout(() => request.abort(timeoutError), timeoutMs);
      request.timer = timer;
      try {
        const name = await lockNameFor(identity);
        if (request.cancellationReason || performance.now() >= deadline) {
          if (!request.cancellationReason) request.abort(timeoutError);
          throw request.cancellationReason ?? timeoutError;
        }
        const lockRequest = locks.request(name, { mode: 'exclusive', signal: controller.signal }, async (lock) => {
          if (!lock) throw databaseError(OFSN_ERR_NOT_SUPPORTED, 'OFSN_ERR_NOT_SUPPORTED', 'exclusive Web Lock was not granted');
          if (nextLeaseId > 0xffffffff) {
            throw databaseError(OFSN_ERR_RESOURCE_EXHAUSTED, 'OFSN_ERR_RESOURCE_EXHAUSTED', 'database Web Lock lease space exhausted');
          }
          const leaseId = nextLeaseId++;
          const gate = createDeferred();
          leases.set(leaseId, { gate, request });
          acquiredLease = leaseId;
          if (request.cancellationReason || performance.now() >= deadline) {
            if (!request.cancellationReason) request.abort(timeoutError);
            else release(leaseId);
            return;
          }
          request.phase = 'granted';
          resolveAcquired(leaseId);
          await gate.promise;
        });
        Promise.resolve(lockRequest).catch((error) => {
          if (request.phase === 'queued') {
            request.abort(request.cancellationReason ?? (controller.signal.aborted ? timeoutError : (error instanceof Error ? error : new Error(String(error)))));
          } else if (request.phase === 'granted' && acquiredLease) {
            release(acquiredLease);
          }
        });

        const leaseId = await acquiredLeasePromise;
        if (request.cancellationReason || performance.now() >= deadline) {
          if (!request.cancellationReason) request.abort(timeoutError);
          throw request.cancellationReason ?? timeoutError;
        }
        return { leaseId, request };
      } catch (error) {
        request.abort(request.cancellationReason ?? (error instanceof Error ? error : new Error(String(error))));
        throw request.cancellationReason ?? error;
      } finally {
        if (request.phase !== 'granted') {
          if (timer !== null) clearTimeout(timer);
          pending.delete(requestId);
        }
      }
    },

    release,

    abortContext(contextIdentity) {
      for (const request of pending.values()) {
        if (request.contextIdentity === contextIdentity) {
          request.abort(databaseError(
            OFSN_ERR_NOT_INITIALIZED,
            'OFSN_ERR_NOT_INITIALIZED',
            'database Context was destroyed during lock admission',
          ));
        }
      }
    },

    abortPending,

    beginTeardown() {
      if (closing) return;
      closing = true;
      abortPending();
      if (unsubscribeLifecycle) unsubscribeLifecycle();
    },
  };

  try {
    if (Reflect.has(moduleInstance, bridgeProperty) || !Object.isExtensible(moduleInstance)) {
      throw new TypeError('database WASM Module 的 Web Locks bridge 属性已被占用、继承或不可扩展');
    }
    Object.defineProperty(moduleInstance, bridgeProperty, {
      configurable: false,
      enumerable: false,
      value: Object.freeze({ release }),
      writable: false,
    });
  } catch (error) {
    if (unsubscribeLifecycle) {
      try { unsubscribeLifecycle(); } catch { /* 保留 bridge 安装错误。 */ }
    }
    throw error;
  }

  return Object.freeze(adapter);
}

function isContextActive(contextIdentity: DatabaseBridgeContextIdentity, runtime: unknown): boolean {
  if (!contextIdentity || contextIdentity.wasm !== runtime
      || contextIdentity.handle === null || contextIdentity.handle === undefined) return false;
  return typeof contextIdentity.destroyContext !== 'function' || !contextIdentity.destroyPromise;
}

function prepareDatabaseAdmission(
  functionExportName: string,
  inputs: unknown[],
  timeoutMs: number | null,
  runtime: WasmMemoryCarrier,
  bridge: DatabaseWebLocksBridge,
): { token: bigint; alreadyLocked: boolean } {
  const contextHandle = bridge.contextHandle(inputs[0]);
  return bridge.runInArena((mem) => {
    const tokenPointer = mem.alloc(8);
    let status: number;
    let alreadyLocked = false;
    if (functionExportName === 'ofsn_database_session_open') {
      const databaseId = inputs[1];
      const options = inputs[2];
      if (!(databaseId instanceof Uint8Array) || !(options instanceof Uint8Array)) {
        throw new TypeError('database.open 的受限文本参数必须为 Uint8Array');
      }
      const databaseIdPointer = mem.alloc(databaseId.byteLength);
      if (databaseId.byteLength) mem.write(databaseIdPointer, databaseId);
      status = Number(runtime.getExport('ofsl_database_web_admission_prepare_open')(
        contextHandle,
        databaseIdPointer,
        bridge.toU64Arg(databaseId.byteLength),
        timeoutMs,
        tokenPointer,
      ));
    } else if (functionExportName === 'ofsn_database_session_begin') {
      status = Number(runtime.getExport('ofsl_database_web_admission_prepare_begin')(
        contextHandle,
        inputs[1],
        tokenPointer,
      ));
    } else if (functionExportName === 'ofsn_database_session_query') {
      const alreadyLockedPointer = mem.alloc(4);
      status = Number(runtime.getExport('ofsl_database_web_admission_prepare_session_query')(
        contextHandle,
        inputs[1],
        tokenPointer,
        alreadyLockedPointer,
      ));
      if (status === OFSN_OK) alreadyLocked = mem.readI32(alreadyLockedPointer) !== 0;
    } else {
      const operationKind = REPOSITORY_WEB_LOCK_KINDS[functionExportName];
      const alreadyLockedPointer = mem.alloc(4);
      status = Number(runtime.getExport('ofsl_database_web_admission_prepare_repository')(
        contextHandle,
        inputs[1],
        operationKind,
        tokenPointer,
        alreadyLockedPointer,
      ));
      if (status === OFSN_OK) alreadyLocked = mem.readI32(alreadyLockedPointer) !== 0;
    }
    if (status !== OFSN_OK) throw runtime.toError('database', status);
    return { token: alreadyLocked ? 0n : mem.readU64(tokenPointer), alreadyLocked };
  });
}

function databaseAdmissionDetails(
  token: bigint,
  runtime: WasmMemoryCarrier,
  bridge: DatabaseWebLocksBridge,
): { identity: string; timeoutMs: number } {
  return bridge.runInArena((mem) => {
    const lengthPointer = mem.alloc(8);
    const timeoutPointer = mem.alloc(4);
    const fn = runtime.getExport('ofsl_database_web_admission_details');
    let status = Number(fn(token, bridge.nullPointer(), 0n, lengthPointer, timeoutPointer));
    if (status !== OFSN_ERR_BUFFER_TOO_SMALL && status !== OFSN_OK) throw runtime.toError('database', status);
    const length = mem.readU64AsSafeNumber(lengthPointer);
    if (length <= 0) throw runtime.toError('database', -999);
    const identityPointer = mem.alloc(length);
    status = Number(fn(token, identityPointer, bridge.toU64Arg(length), lengthPointer, timeoutPointer));
    if (status !== OFSN_OK) throw runtime.toError('database', status);
    const identity = new TextDecoder('utf-8', { fatal: true }).decode(mem.read(identityPointer, length));
    const timeoutMs = mem.readI32(timeoutPointer);
    if (timeoutMs < 1) throw runtime.toError('database', OFSN_ERR_TIMEOUT);
    return { identity, timeoutMs };
  });
}

function activateDatabaseAdmission(token: bigint, leaseId: number, runtime: WasmMemoryCarrier): void {
  const status = Number(runtime.getExport('ofsl_database_web_admission_activate')(token, leaseId));
  if (status !== OFSN_OK) throw runtime.toError('database', status);
}

function finishDatabaseAdmission(
  token: bigint,
  runtime: WasmMemoryCarrier,
  bridge: DatabaseWebLocksBridge,
): boolean {
  return bridge.runInArena((mem) => {
    const transferredPointer = mem.alloc(4);
    const status = Number(runtime.getExport('ofsl_database_web_admission_finish')(token, transferredPointer));
    if (status !== OFSN_OK) throw runtime.toError('database', status);
    return mem.readI32(transferredPointer) !== 0;
  });
}

function cancelDatabaseAdmission(token: bigint, runtime: WasmMemoryCarrier): void {
  const status = Number(runtime.getExport('ofsl_database_web_admission_cancel')(token));
  if (status !== OFSN_OK && status !== OFSN_ERR_NOT_INITIALIZED) throw runtime.toError('database', status);
}
