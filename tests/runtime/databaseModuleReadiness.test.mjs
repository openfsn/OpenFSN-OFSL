import assert from 'node:assert/strict';
import test from 'node:test';
import { loadOfslWasm, OfslWasmModule } from '@openfsn/ofsl-runtime';
import { isDatabaseWebLockOperation } from '@openfsn/ofsl-runtime/databaseWebLocks';

function databaseModule({asyncPostInit, findVfs}) {
  return {
    HEAPU8: new Uint8Array(64),
    sqlite3: {asyncPostInit, capi: {sqlite3_vfs_find: findVfs}},
  };
}

function readinessFailure(error) {
  assert.equal(error.stage, 'factory');
  assert.equal(error.code, 'OFSL_WASM_FACTORY_FAILED');
  return true;
}

test('database Runtime resolve waits for official asyncPostInit and checks the same Module VFS', async () => {
  let finishInitialization;
  let ready = false;
  let initCalls = 0;
  let vfsCalls = 0;
  const module = databaseModule({
    asyncPostInit() {
      initCalls += 1;
      return new Promise((resolve) => { finishInitialization = () => { ready = true; resolve(); }; });
    },
    findVfs(name) {
      assert.equal(name, 'opfs');
      vfsCalls += 1;
      return ready ? 1 : 0;
    },
  });
  const pending = loadOfslWasm('database', {moduleFactory: () => module, noCache: true});
  let settled = false;
  pending.then(() => { settled = true; }, () => { settled = true; });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(initCalls, 1);
  assert.equal(vfsCalls, 0);
  assert.equal(settled, false, 'Runtime 不得在 OPFS asyncPostInit 完成前 resolve');

  finishInitialization();
  const runtime = await pending;
  assert.equal(runtime.instance, module, 'Runtime 必须包装刚完成 OPFS 初始化的同一 Module');
  assert.equal(vfsCalls, 1);
  await runtime.teardown();
});

test('database Runtime 在官方 asyncPostInit 拒绝时 fail closed', async () => {
  const cause = new Error('SQLite OPFS 初始化失败');
  let vfsCalls = 0;
  const module = databaseModule({
    asyncPostInit: async () => { throw cause; },
    findVfs: () => { vfsCalls += 1; return 1; },
  });
  await assert.rejects(loadOfslWasm('database', {moduleFactory: () => module, noCache: true}), (error) => {
    assert.equal(error.cause, cause);
    return readinessFailure(error);
  });
  assert.equal(vfsCalls, 0, '初始化失败后不得按 VFS 查询成功降级');
});

test('database Runtime 在官方 OPFS VFS 缺失时拒绝 factory 和 external instance', async () => {
  let initCalls = 0;
  let vfsCalls = 0;
  const module = databaseModule({
    asyncPostInit: async () => { initCalls += 1; },
    findVfs(name) {
      assert.equal(name, 'opfs');
      vfsCalls += 1;
      return 0;
    },
  });
  await assert.rejects(loadOfslWasm('database', {moduleFactory: () => module, noCache: true}), readinessFailure);
  await assert.rejects(loadOfslWasm('database', {instance: module}), readinessFailure);
  assert.equal(initCalls, 2);
  assert.equal(vfsCalls, 2);
});

function withMockNavigatorLocks(handler, run) {
  const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const currentNavigator = globalThis.navigator ?? {};
  const originalLocks = Object.getOwnPropertyDescriptor(currentNavigator, 'locks');
  const mockLocks = {request: handler};
  let replacedNavigator = false;
  if (!originalNavigator || originalNavigator.configurable) {
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      writable: true,
      value: new Proxy(currentNavigator, {
        get(target, property, receiver) {
          if (property === 'locks') return mockLocks;
          const value = Reflect.get(target, property, receiver);
          return typeof value === 'function' ? value.bind(target) : value;
        },
      }),
    });
    replacedNavigator = true;
  } else {
    Object.defineProperty(currentNavigator, 'locks', {configurable: true, value: mockLocks});
  }
  return Promise.resolve().then(run).finally(() => {
    if (replacedNavigator) {
      if (originalNavigator) Object.defineProperty(globalThis, 'navigator', originalNavigator);
      else delete globalThis.navigator;
    } else if (originalLocks) {
      Object.defineProperty(currentNavigator, 'locks', originalLocks);
    } else {
      delete currentNavigator.locks;
    }
  });
}

function createDatabaseWebLockHarness({
  alreadyLocked = false,
  remainingTimeoutMs = 5000,
  activateStatus = 0,
  identity = '/ofsl-db-v1-test.sqlite3',
} = {}) {
  const heap = new Uint8Array(65536);
  const view = new DataView(heap.buffer);
  const encoder = new TextEncoder();
  const statusNames = new Map([
    [-4, 'OFSN_ERR_NOT_INITIALIZED'],
    [-7, 'OFSN_ERR_BUSY'],
    [-8, 'OFSN_ERR_TIMEOUT'],
    [-9, 'OFSN_ERR_PERMISSION_DENIED'],
  ]);
  const statusNameOffsets = new Map();
  let nextOffset = 16;
  const writeCString = (text) => {
    const start = nextOffset;
    const encoded = encoder.encode(`${text}\0`);
    heap.set(encoded, start);
    nextOffset += encoded.byteLength + 8;
    return start;
  };
  for (const [code, name] of statusNames) statusNameOffsets.set(code, writeCString(name));
  const genericMessageOffset = writeCString('mock database status');
  const identityBytes = encoder.encode(identity);
  const calls = [];
  const listeners = new Set();
  const lifecycle = {
    bound: true,
    suspended: false,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    triggerSuspend() {
      this.suspended = true;
      for (const listener of [...listeners]) listener();
    },
  };
  let nextToken = 1n;
  const tokens = new Map();
  const instance = {
    HEAPU8: heap,
    ofslDatabaseWorkerLifecycle: lifecycle,
    ofsn_alloc(length) {
      const pointer = nextOffset;
      nextOffset += Number(length) + 16;
      return pointer;
    },
    ofsn_free() {},
    ofsn_status_name_get(code) { return statusNameOffsets.get(Number(code)) ?? genericMessageOffset; },
    ofsn_status_message_get() { return genericMessageOffset; },
    ofsn_verified_context_bind_v1(_a, _al, _o, _ol, _g, _gl, _gen, slot) {
      view.setUint32(slot, 101, true);
      return 0;
    },
    ofsn_verified_context_destroy_v1(_o, _ol, slot) {
      calls.push('context_destroy');
      view.setUint32(slot, 0, true);
      return 0;
    },
    ofsn_database_owner_cleanup() {
      calls.push('owner_cleanup');
      return 0;
    },
    ofsl_database_web_admission_prepare_repository(_ctx, repoHandle, kind, tokenPtr, alreadyPtr) {
      calls.push(`prepare_repo:${repoHandle}:${kind}`);
      view.setInt32(alreadyPtr, alreadyLocked ? 1 : 0, true);
      if (alreadyLocked) {
        view.setBigUint64(tokenPtr, 0n, true);
        return 0;
      }
      const token = nextToken++;
      tokens.set(token, {lease: 0});
      view.setBigUint64(tokenPtr, token, true);
      return 0;
    },
    ofsl_database_web_admission_details(token, outPtr, capacity, lenPtr, timeoutPtr) {
      calls.push(`details:${token}`);
      if (!tokens.has(token)) return -4;
      view.setBigUint64(lenPtr, BigInt(identityBytes.byteLength), true);
      view.setInt32(timeoutPtr, remainingTimeoutMs, true);
      if (Number(capacity) < identityBytes.byteLength) return -3;
      heap.set(identityBytes, outPtr);
      return 0;
    },
    ofsl_database_web_admission_activate(token, lease) {
      calls.push(`activate:${token}:${lease}`);
      if (activateStatus !== 0) return activateStatus;
      const entry = tokens.get(token);
      if (!entry) return -4;
      entry.lease = lease;
      return 0;
    },
    ofsl_database_web_admission_finish(token, transferredPtr) {
      calls.push(`finish:${token}`);
      const entry = tokens.get(token);
      if (!entry) return -4;
      tokens.delete(token);
      view.setInt32(transferredPtr, 0, true);
      return 0;
    },
    ofsl_database_web_admission_cancel(token) {
      calls.push(`cancel:${token}`);
      const entry = tokens.get(token);
      if (!entry) return -4;
      tokens.delete(token);
      if (entry.lease) instance.__ofslDatabaseWebLocks.release(entry.lease);
      return 0;
    },
    ofsn_database_repository_insert(_ctx, repoHandle, _recPtr, _recLen, outOpPtr) {
      calls.push(`invoke_insert:${repoHandle}`);
      view.setUint32(outOpPtr, 505, true);
      return 0;
    },
    ofsn_database_repository_find(_ctx, repoHandle, _idPtr, _idLen, outOpPtr) {
      calls.push(`invoke_find:${repoHandle}`);
      view.setUint32(outOpPtr, 506, true);
      return 0;
    },
    ofsl_database_web_admission_prepare_session_query(_ctx, sessHandle, tokenPtr, alreadyLockedPtr) {
      calls.push(`prepare_session_query:${sessHandle}`);
      if (alreadyLocked) {
        view.setInt32(alreadyLockedPtr, 1, true);
        view.setBigUint64(tokenPtr, 0n, true);
        return 0;
      }
      view.setInt32(alreadyLockedPtr, 0, true);
      const token = nextToken++;
      tokens.set(token, {lease: 0});
      view.setBigUint64(tokenPtr, token, true);
      return 0;
    },
    ofsn_database_session_query(_ctx, sessHandle, _idPtr, _idLen, _pPtr, _pLen, outOpPtr) {
      calls.push(`invoke_session_query:${sessHandle}`);
      view.setUint32(outOpPtr, 507, true);
      return 0;
    },
  };
  const wasm = new OfslWasmModule('database', instance);
  return {wasm, instance, calls, lifecycle, tokens};
}

test('databaseWebLocks 覆盖 Repository 全部 CRUD 操作并在显式事务内复用已有租约避免自死锁', async () => {
  for (const name of [
    'ofsn_database_session_open',
    'ofsn_database_session_begin',
    'ofsn_database_session_query',
    'ofsn_database_repository_find',
    'ofsn_database_repository_find_by',
    'ofsn_database_repository_find_one_by',
    'ofsn_database_repository_count',
    'ofsn_database_repository_insert',
    'ofsn_database_repository_update',
    'ofsn_database_repository_update_by',
    'ofsn_database_repository_remove',
    'ofsn_database_repository_remove_by',
  ]) {
    assert.equal(isDatabaseWebLockOperation(name), true, `${name} 必须纳入 Web Lock 协调`);
  }
  assert.equal(isDatabaseWebLockOperation('ofsn_database_repository_get'), false);
  assert.equal(isDatabaseWebLockOperation('ofsn_database_session_commit'), false);
  assert.equal(isDatabaseWebLockOperation('ofsn_database_session_rollback'), false);

  const harness = createDatabaseWebLockHarness({alreadyLocked: true});
  let lockRequests = 0;
  await withMockNavigatorLocks(async () => {
    lockRequests += 1;
    throw new Error('显式事务内不得重入申请 Web Lock');
  }, async () => {
    const token32 = new Uint8Array(32).fill(7);
    const context = await harness.wasm.bindVerifiedContext(token32, token32, token32, 1n);
    const op = await harness.wasm.callNoHandle(
      'ofsn_database_repository_insert',
      [context, 42, new Uint8Array([123, 125])],
      {kind: 'resource'},
    );
    assert.equal(op, 505);
    assert.equal(lockRequests, 0, 'prepare 返回 alreadyLocked=1 时不得调用 navigator.locks.request');
    const queryOp = await harness.wasm.callNoHandle(
      'ofsn_database_session_query',
      [context, 11, new Uint8Array([113]), new Uint8Array([123, 125])],
      {kind: 'resource'},
    );
    assert.equal(queryOp, 507);
    assert.deepEqual(harness.calls, [
      'prepare_repo:42:2',
      'invoke_insert:42',
      'prepare_session_query:11',
      'invoke_session_query:11',
    ]);
    await context.destroy();
    await harness.wasm.teardown();
  });
});

test('databaseWebLocks 在获锁后、进入 WASM 前遇撤权(-9)/Context销毁(-4)/teardown(-4)/超时(-8)均零调用且释锁', async () => {
  for (const scenario of ['revoke', 'context-destroy', 'teardown', 'activate-timeout']) {
    const harness = createDatabaseWebLockHarness({
      alreadyLocked: false,
      activateStatus: scenario === 'activate-timeout' ? -8 : 0,
    });
    const token32 = new Uint8Array(32).fill(9);
    const context = await harness.wasm.bindVerifiedContext(token32, token32, token32, 1n);
    let lockCallbackCompleted = false;
    let teardownPromise = null;
    await withMockNavigatorLocks(async (_name, _options, callback) => {
      const done = callback({name: _name, mode: 'exclusive'});
      if (scenario === 'revoke') {
        Promise.resolve().then(() => harness.lifecycle.triggerSuspend());
      } else if (scenario === 'context-destroy') {
        Promise.resolve().then(() => { context.destroy().catch(() => {}); });
      } else if (scenario === 'teardown') {
        Promise.resolve().then(() => { teardownPromise = harness.wasm.teardown(); });
      }
      await done;
      lockCallbackCompleted = true;
    }, async () => {
      const expectedCode = scenario === 'revoke' ? -9 : scenario === 'activate-timeout' ? -8 : -4;
      await assert.rejects(
        () => harness.wasm.callNoHandle(
          'ofsn_database_repository_insert',
          [context, 77, new Uint8Array([123, 125])],
          {kind: 'resource'},
        ),
        (error) => Number(error?.code) === expectedCode,
        `获锁后竞态 ${scenario} 必须返回 ${expectedCode}`,
      );
      if (teardownPromise) await teardownPromise;
    });
    assert.equal(lockCallbackCompleted, true, `${scenario} 失败后必须立即归还 Web Lock`);
    assert.equal(harness.calls.some((entry) => entry.startsWith('invoke_insert')), false,
      `${scenario} 获锁后竞态绝对不得进入 WASM 执行写入`);
    assert.equal(harness.calls.some((entry) => entry.startsWith('cancel:')), true,
      `${scenario} 必须清理 C++ admission`);
    assert.equal(harness.tokens.size, 0, `${scenario} 后不得遗留挂起 admission`);
    await context.destroy();
    await harness.wasm.teardown();
  }
});
