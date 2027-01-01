// @aiep ofsl-plan-0016-v224-app-platform-capabilities#feature/v224-browser-opfs-provider
// Node 侧浏览器 OPFS Provider 负测与回归套件：
// 1. 静态核实正式 --filesystem-opfs WASM 产物真实链接 Emscripten WasmFS OPFS 后端；
// 2. 核实 Node 环境下 browser-opfs-fs-v1 / 缺字段 / MariaDB 稳定 fail-closed 返回 -5 且零副作用；
// 3. 核实 browserOpfsWorkerHost 宿主桥接在非 Worker 环境下拒绝启动并完整管理 RPC 撤销与排空；
// 4. 核实公开 IDL/业务契约零 provider 选择器与浏览器存储 API 泄漏（RFC-0049 附录第 8 条）。

import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import {
  BROWSER_OPFS_EPOCH_MODE,
  BROWSER_OPFS_FS_PROVIDER_ID,
  BROWSER_OPFS_WASM_BINARY_UNIT,
  BROWSER_OPFS_WASM_JS_FILENAME,
  configureOfslRuntime,
  createBrowserOpfsBrokerHost,
  createBrowserOpfsWorkerBridge,
  installBrowserOpfsBrokerLifecycle,
  loadBrowserOpfsWasm,
  loadOfslWasm,
  openBrowserOpfsBrokerHost,
  resolveBrowserOpfsWasmAsset,
  resolveBrowserOpfsWasmUrl,
} from '../../packages/ofsl-runtime/dist/index.js';
import { readRepositoryVersion } from '../../scripts/lib/ofsl-contract-utils.mjs';
import { runTestProcess } from '../framework/run-test-process.mjs';
import { mkRepoTempDirIn } from '../framework/temp-root.mjs';

const repoRoot = resolve(import.meta.dirname, '../..');

function findGeneratedOpfsWasmDir(outputBaseRoot) {
  const buildWebRoot = resolve(outputBaseRoot, 'build/web');
  if (!existsSync(buildWebRoot)) return null;
  for (const entry of readdirSync(buildWebRoot)) {
    const candidate = resolve(buildWebRoot, entry, 'gen/wasm/ofsl_filesystem');
    if (existsSync(resolve(candidate, 'ofsl_filesystem_opfs.js'))
        && existsSync(resolve(candidate, 'ofsl_filesystem_opfs.wasm'))) {
      return {
        dir: candidate,
        jsFile: 'ofsl_filesystem_opfs.js',
        wasmFile: 'ofsl_filesystem_opfs.wasm',
        defaultJsFile: existsSync(resolve(candidate, 'ofsl_filesystem.js')) ? 'ofsl_filesystem.js' : null,
        defaultWasmFile: existsSync(resolve(candidate, 'ofsl_filesystem.wasm')) ? 'ofsl_filesystem.wasm' : null,
      };
    }
  }
  return null;
}

function locatePackedWebFilesystemWasmDir() {
  const version = readRepositoryVersion({ sourceRoot: repoRoot });
  const candidate = resolve(repoRoot, 'dist/web', `dev-${version}`, 'openfsn_modules/openfsn/ofsl-filesystem/wasm');
  if (existsSync(resolve(candidate, 'ofsl_filesystem_opfs.wasm.js'))
      && existsSync(resolve(candidate, 'ofsl_filesystem_opfs.wasm'))
      && existsSync(resolve(candidate, 'ofsl_filesystem.wasm.js'))
      && existsSync(resolve(candidate, 'ofsl_filesystem.wasm'))) {
    return {
      dir: candidate,
      jsFile: 'ofsl_filesystem_opfs.wasm.js',
      wasmFile: 'ofsl_filesystem_opfs.wasm',
      defaultJsFile: 'ofsl_filesystem.wasm.js',
      defaultWasmFile: 'ofsl_filesystem.wasm',
      fromPackedPackage: true,
    };
  }
  return null;
}

function ensureOpfsWasmAssets() {
  if (process.env.OFSL_OPFS_WASM_DIR) {
    const dir = resolve(process.env.OFSL_OPFS_WASM_DIR);
    const jsFile = existsSync(resolve(dir, 'ofsl_filesystem_opfs.wasm.js'))
      ? 'ofsl_filesystem_opfs.wasm.js'
      : 'ofsl_filesystem_opfs.js';
    const wasmFile = 'ofsl_filesystem_opfs.wasm';
    assert.ok(existsSync(resolve(dir, jsFile)), `缺少指定 OPFS JS 产物：${dir}/${jsFile}`);
    assert.ok(existsSync(resolve(dir, wasmFile)), `缺少指定 OPFS WASM 产物：${dir}/${wasmFile}`);
    const defaultJsFile = existsSync(resolve(dir, 'ofsl_filesystem.wasm.js'))
      ? 'ofsl_filesystem.wasm.js'
      : existsSync(resolve(dir, 'ofsl_filesystem.js'))
        ? 'ofsl_filesystem.js'
        : null;
    const defaultWasmFile = existsSync(resolve(dir, 'ofsl_filesystem.wasm')) ? 'ofsl_filesystem.wasm' : null;
    return { dir, jsFile, wasmFile, defaultJsFile, defaultWasmFile, fromPackedPackage: jsFile.endsWith('.wasm.js'), cleanup: () => {} };
  }
  const packed = locatePackedWebFilesystemWasmDir();
  if (packed) {
    return { ...packed, cleanup: () => {} };
  }
  const tempRoot = mkRepoTempDirIn(repoRoot, resolve(repoRoot, 'temp/tests/filesystem'), 'opfs-node-neg');
  mkdirSync(tempRoot, { recursive: true });
  writeFileSync(resolve(tempRoot, 'README.md'), 'Node 侧 OPFS 负测临时独立构建根；测试结束自动清理。\n', 'utf8');
  const gen = runTestProcess(process.execPath, [
    'scripts/generator/generate-from-idl.mjs',
    '--modules', 'filesystem_io,filesystem_meta,filesystem_watch,filesystem_lock,filesystem_glob',
    '--output-target', 'web',
    '--out-dir', tempRoot,
  ], { cwd: repoRoot, encoding: 'utf8', timeout: 120_000 });
  assert.equal(gen.status, 0, `生成 IDL 胶水失败：${gen.stdout}\n${gen.stderr}`);
  const build = runTestProcess(process.execPath, [
    'scripts/wasm/build-module-wasm.mjs',
    '--module', 'filesystem_io',
    '--filesystem-opfs',
    '--output-target', 'web',
    '--output-root', tempRoot,
  ], { cwd: repoRoot, encoding: 'utf8', timeout: 180_000 });
  assert.equal(build.status, 0, `构建 OPFS WASM 失败：${build.stdout}\n${build.stderr}`);
  const located = findGeneratedOpfsWasmDir(tempRoot);
  assert.ok(located, `未在独立输出根找到 ofsl_filesystem_opfs 产物：${tempRoot}`);
  return {
    ...located,
    fromPackedPackage: false,
    cleanup: () => {
      try { rmSync(tempRoot, { recursive: true, force: true }); } catch { /* 忽略清理异常 */ }
    },
  };
}

function createAuthorityRaw(wasm, config) {
  const bytes = new TextEncoder().encode(JSON.stringify(config));
  const cfgPtr = wasm._ofsn_alloc(BigInt(bytes.length));
  const outPtr = wasm._ofsn_alloc(32n);
  const lenPtr = wasm._ofsn_alloc(8n);
  try {
    wasm.HEAPU8.set(bytes, cfgPtr);
    const status = Number(wasm._ofsn_trusted_application_authority_create_v1(
      cfgPtr, BigInt(bytes.length), outPtr, 32n, lenPtr,
    ));
    return status;
  } finally {
    wasm._ofsn_free(cfgPtr);
    wasm._ofsn_free(outPtr);
    wasm._ofsn_free(lenPtr);
  }
}

test('Node 端加载正式 OPFS WASM：双产物隔离 + 静态链接证明 + 全链路 fail-closed 返回 -5 且 MariaDB 拒绝', { timeout: 240_000 }, async () => {
  const assets = ensureOpfsWasmAssets();
  try {
    const jsPath = resolve(assets.dir, assets.jsFile);
    const wasmPath = resolve(assets.dir, assets.wasmFile);
    const jsSource = readFileSync(jsPath, 'utf8');
    // RFC-0049 附录第 1 条：静态证明正式 OPFS 变体确实链接了 Emscripten WasmFS OPFS 后端与同步访问句柄路径。
    assert.match(jsSource, /_wasmfs_opfs_init_root_directory/u, '必须链接 WasmFS OPFS 根初始化入口');
    assert.match(jsSource, /createSyncAccessHandle/u, '必须链接 OPFS FileSystemSyncAccessHandle 路径');
    assert.match(jsSource, /ofsl_probe_browser_opfs_worker_env/u, '必须包含 OPFS Worker 安全探测桩');
    assert.match(jsSource, /verifiedBrowserOpfsBrokerHost/u, '必须包含 Broker origin 策略验证桩');
    assert.match(jsSource, /stringToUTF8OnStack/u, '必须包含 WasmFS OPFS 目录枚举所需栈字符串助手');
    assert.match(jsSource, /\bPThread\b/u, '独立 OPFS 变体必须启用 PThread 支持 WasmFS 代理线程');
    if (assets.fromPackedPackage) {
      assert.match(jsSource, /new URL\(\s*['"]ofsl_filesystem_opfs\.wasm\.js['"]\s*,\s*import\.meta\.url\s*\)/u,
        '包内 OPFS glue 必须将 pthread Worker 脚本 URL 重定向为 ofsl_filesystem_opfs.wasm.js');
    }

    // 若存在同包默认非 pthread 产物，同时核验默认产物零 pthread 污染且在普通 Node 中可正常加载。
    if (assets.defaultJsFile && assets.defaultWasmFile) {
      const defaultJsPath = resolve(assets.dir, assets.defaultJsFile);
      const defaultWasmPath = resolve(assets.dir, assets.defaultWasmFile);
      const defaultJsSource = readFileSync(defaultJsPath, 'utf8');
      assert.doesNotMatch(defaultJsSource, /\bPThread\b/u, '默认 ofsl_filesystem.wasm.js 严禁包含 PThread（保障普通非隔离网页零回归）');
      assert.doesNotMatch(defaultJsSource, /_wasmfs_opfs_init_root_directory/u, '默认 ofsl_filesystem.wasm.js 不得混入 WasmFS OPFS');
      const { default: defaultFactory } = await import(pathToFileURL(defaultJsPath).href);
      const defaultInstance = await defaultFactory({ wasmBinary: readFileSync(defaultWasmPath) });
      assert.equal(createAuthorityRaw(defaultInstance, {
        schemaVersion: '1',
        targetId: 'node-default-no-opfs',
        limits: {},
        providerId: BROWSER_OPFS_FS_PROVIDER_ID,
        roots: [{ rootId: 'root', resourceDomain: 'filesystem', uriRoot: 'datafile://root' }],
        initialization: {
          mode: BROWSER_OPFS_EPOCH_MODE,
          brokerOrigin: 'https://broker.example.test',
          authorityInstanceId: 'epoch-default-neg-0001',
          principalIdentity: {
            issuer: 'https://broker.local',
            audience: 'openfsn-ofsl',
            applicationId: 'miniapp-neg',
            subjectId: 'user-neg',
            tenantId: null,
          },
        },
      }), -5, '默认非 pthread 产物创建 browser-opfs-fs-v1 必须稳定返回 -5');
    }

    const { default: factory } = await import(pathToFileURL(jsPath).href);
    const instance = await factory({ wasmBinary: readFileSync(wasmPath) });
    assert.equal(typeof globalThis.window, 'undefined', 'Node 环境不得伪造 window');

    const baseRoots = [{ rootId: 'root', resourceDomain: 'filesystem', uriRoot: 'datafile://root' }];
    const validPrincipal = {
      issuer: 'https://broker.local',
      audience: 'openfsn-ofsl',
      applicationId: 'miniapp-neg',
      subjectId: 'user-neg',
      tenantId: null,
    };

    // 1. 合法 persistent_opfs_epoch 在 Node 非 Worker 环境下必须稳定返回 -5（零 MEMFS 回退）。
    assert.equal(createAuthorityRaw(instance, {
      schemaVersion: '1',
      targetId: 'node-neg-opfs',
      limits: {},
      providerId: BROWSER_OPFS_FS_PROVIDER_ID,
      roots: baseRoots,
      initialization: {
        mode: BROWSER_OPFS_EPOCH_MODE,
        brokerOrigin: 'https://broker.example.test',
        authorityInstanceId: 'epoch-node-0001',
        principalIdentity: validPrincipal,
      },
    }), -5, 'Node 环境创建 browser-opfs-fs-v1 必须返回 -5');

    // 2. 缺失持久 epoch 字段或误用 new_volatile_epoch 必须返回 -5。
    for (const badInit of [
      { mode: 'new_volatile_epoch' },
      { mode: BROWSER_OPFS_EPOCH_MODE },
      { mode: BROWSER_OPFS_EPOCH_MODE, brokerOrigin: 'https://broker.example.test' },
      {
        mode: BROWSER_OPFS_EPOCH_MODE,
        brokerOrigin: 'http://insecure.example.com',
        authorityInstanceId: 'epoch-node-0002',
        principalIdentity: validPrincipal,
      },
      {
        mode: BROWSER_OPFS_EPOCH_MODE,
        brokerOrigin: 'https://broker.example.test',
        authorityInstanceId: 'short',
        principalIdentity: validPrincipal,
      },
    ]) {
      assert.equal(createAuthorityRaw(instance, {
        schemaVersion: '1',
        targetId: 'node-neg-bad-init',
        limits: {},
        providerId: BROWSER_OPFS_FS_PROVIDER_ID,
        roots: baseRoots,
        initialization: badInit,
      }), -5, `非法 OPFS initialization 必须返回 -5：${JSON.stringify(badInit)}`);
    }

    // 3. browser-volatile-fs-v1 传入 persistent_opfs_epoch 或在 Node 下调用也必须拒绝。
    assert.equal(createAuthorityRaw(instance, {
      schemaVersion: '1',
      targetId: 'node-neg-volatile',
      limits: {},
      providerId: 'browser-volatile-fs-v1',
      roots: baseRoots,
      initialization: { mode: 'new_volatile_epoch' },
    }), -5, 'Node 环境创建 browser-volatile-fs-v1 必须返回 -5');

    // 4. MariaDB 搭配 browser-opfs-fs-v1 必须返回 -5。
    assert.equal(createAuthorityRaw(instance, {
      schemaVersion: '1',
      targetId: 'node-neg-mariadb',
      limits: {},
      providerId: BROWSER_OPFS_FS_PROVIDER_ID,
      roots: baseRoots,
      initialization: {
        mode: BROWSER_OPFS_EPOCH_MODE,
        brokerOrigin: 'https://broker.example.test',
        authorityInstanceId: 'epoch-node-mariadb-0001',
        principalIdentity: validPrincipal,
      },
      databaseMappings: [{
        logicalDatabaseId: 'app-db',
        resourceDomain: 'filesystem',
        rootId: 'root',
        uri: 'datafile://root/app.db',
        schemaVersion: '1',
        backend: 'mariadb',
        catalog: { schemaVersion: '1', tables: [] },
        mariadb: { host: '127.0.0.1', port: '3306', database: 'app', user: 'u', password: 'p' },
      }],
    }), -5, 'MariaDB 搭配 browser-opfs-fs-v1 必须返回 -5');

    // 5. TS 宿主层在 Node 下拒绝安装 Broker 生命周期或创建宿主（含 B-4 省略 guestOrigin / isolatedBrokerOrigin 拒止）。
    assert.throws(
      () => installBrowserOpfsBrokerLifecycle(instance, {
        brokerOrigin: 'https://broker.example.test',
        guestOrigin: 'https://guest.example.test',
        isolatedBrokerOrigin: true,
      }),
      /Dedicated Worker/u,
      'Node 非 Worker 环境必须拒绝安装 OPFS Broker 生命周期桥',
    );
    assert.throws(
      () => installBrowserOpfsBrokerLifecycle(instance, {
        brokerOrigin: 'https://broker.example.test',
        isolatedBrokerOrigin: true,
      }),
      /guestOrigin/u,
      'B-4: 省略 guestOrigin 必须直接拒绝',
    );
    assert.throws(
      () => installBrowserOpfsBrokerLifecycle(instance, {
        brokerOrigin: 'https://broker.example.test',
        guestOrigin: 'https://guest.example.test',
      }),
      /isolatedBrokerOrigin/u,
      'B-4: 省略 isolatedBrokerOrigin 必须直接拒绝（不得隐式 ?? true）',
    );
    const wrapped = await loadOfslWasm('filesystem_io', {
      binaryUnit: 'ofsl_filesystem',
      instance,
    });
    assert.throws(
      () => createBrowserOpfsBrokerHost({
        wasm: wrapped,
        brokerOrigin: 'https://broker.example.test',
        guestOrigin: 'https://guest.example.test',
        authorityInstanceId: 'epoch-node-ts-0001',
        principalIdentity: validPrincipal,
        isolatedBrokerOrigin: true,
      }),
      /Dedicated Worker/u,
      'Node 非 Worker 环境必须拒绝创建 OPFS Broker 宿主',
    );
  } finally {
    assets.cleanup();
  }
});

test('browserOpfsWorkerBridge 异步消息协议、撤销排空与异常回收验证', async () => {
  const listeners = new Map();
  let terminated = false;
  const mockWorker = {
    postMessage(msg) {
      queueMicrotask(() => {
        const handler = listeners.get('message');
        if (!handler) return;
        if (msg.action === 'ping') {
          handler({ data: { id: msg.id, ok: true, status: 0, result: { pong: msg.payload?.v } } });
        } else if (msg.action === '__ofsl_opfs_revoke__') {
          handler({ data: { id: msg.id, ok: true, status: 0, result: { revoked: true } } });
        } else {
          handler({ data: { id: msg.id, ok: false, status: -9, error: 'denied' } });
        }
      });
    },
    addEventListener(type, fn) { listeners.set(type, fn); },
    removeEventListener(type, fn) { if (listeners.get(type) === fn) listeners.delete(type); },
    terminate() { terminated = true; },
  };

  const bridge = createBrowserOpfsWorkerBridge({
    worker: mockWorker,
    brokerOrigin: 'http://127.0.0.1:41001',
    epochId: 'epoch-bridge-test-0001',
    callerOrigin: 'http://127.0.0.1:41002',
    requestTimeoutMs: 5000,
  });
  const res = await bridge.invoke('ping', { v: 42 });
  assert.deepEqual(res, { pong: 42 });
  await assert.rejects(() => bridge.invoke('forbidden'), (err) => err.code === -9);
  await bridge.revokeEpoch();
  assert.equal(bridge.disposed, true);
  await assert.rejects(() => bridge.invoke('ping'), (err) => err.code === -9);
  assert.equal(terminated, false);

  const bridge2 = createBrowserOpfsWorkerBridge({
    worker: mockWorker,
    brokerOrigin: 'http://127.0.0.1:41001',
    epochId: 'epoch-bridge-test-0002',
  });
  // N-1 回归：invoke 空 action 返回 rejected Promise 而非同步 throw。
  let syncThrew = false;
  let emptyActionPromise;
  try {
    emptyActionPromise = bridge2.invoke('   ');
  } catch {
    syncThrew = true;
  }
  assert.equal(syncThrew, false, 'N-1: invoke 空 action 不得同步 throw');
  await assert.rejects(() => emptyActionPromise, TypeError);
  bridge2.dispose({ terminateWorker: true });
  assert.equal(terminated, true);

  // M-6 回归：worker 发生 error 事件后必须立即移除全部事件监听器，零泄漏。
  const activeListeners = new Map();
  const errWorker = {
    postMessage() {},
    addEventListener(type, fn) { activeListeners.set(type, fn); },
    removeEventListener(type, fn) { if (activeListeners.get(type) === fn) activeListeners.delete(type); },
  };
  const errBridge = createBrowserOpfsWorkerBridge({
    worker: errWorker,
    brokerOrigin: 'http://127.0.0.1:41001',
    epochId: 'epoch-bridge-error-0003',
  });
  const pendingReq = errBridge.invoke('ping');
  assert.equal(activeListeners.size, 3);
  activeListeners.get('error')({ message: 'worker crashed' });
  await assert.rejects(() => pendingReq, /worker crashed/u);
  assert.equal(errBridge.disposed, true);
  assert.equal(activeListeners.size, 0, 'M-6: onError 触发后必须通过共享 detachListeners 立即移除全部监听器');
});

test('B-4 / M-6 回归：缺失 callerOrigin 拒止、并发 revoke()+shutdown() 零竞态与过期 hook 异常隔离', async () => {
  const prevCtor = globalThis.DedicatedWorkerGlobalScope;
  const prevCross = globalThis.crossOriginIsolated;
  const prevLoc = globalThis.location;
  const prevNav = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const prevFsfh = globalThis.FileSystemFileHandle;

  class FakeWorkerGlobal {}
  Object.setPrototypeOf(globalThis, FakeWorkerGlobal.prototype);
  const restoreProto = () => Object.setPrototypeOf(globalThis, Object.prototype);
  globalThis.DedicatedWorkerGlobalScope = FakeWorkerGlobal;
  globalThis.crossOriginIsolated = true;
  globalThis.location = { origin: 'https://broker.race.test' };
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { storage: { getDirectory: () => Promise.resolve({}) } },
  });
  globalThis.FileSystemFileHandle = class { createSyncAccessHandle() {} };

  const events = [];
  const mem = new Uint8Array(65536);
  let bump = 1024;
  let shutdownCalled = false;
  const fakeInstance = {
    HEAPU8: mem,
    _ofsn_alloc(n) { const p = bump; bump += Number(n) + 16; return p; },
    _ofsn_free() {},
    _ofsn_trusted_application_authority_create_v1(_cfg, _len, outPtr, _cap, lenPtr) {
      for (let i = 0; i < 32; i += 1) mem[outPtr + i] = i + 1;
      new DataView(mem.buffer).setBigUint64(lenPtr, 32n, true);
      return 0;
    },
    _ofsn_host_authority_shutdown_v1() {
      shutdownCalled = true;
      events.push('authority.shutdown');
      return 0;
    },
  };
  const fakeWasm = await loadOfslWasm('filesystem_io', {
    binaryUnit: 'ofsl_filesystem',
    instance: fakeInstance,
  });
  const principal = {
    issuer: 'https://idp.test',
    audience: 'openfsn-ofsl',
    applicationId: 'app-race',
    subjectId: 'user-race',
    tenantId: null,
  };

  try {
    const host = createBrowserOpfsBrokerHost({
      wasm: fakeWasm,
      brokerOrigin: 'https://broker.race.test',
      guestOrigin: 'https://guest.race.test',
      authorityInstanceId: 'epoch-m6-race-0001',
      principalIdentity: principal,
      isolatedBrokerOrigin: true,
    });

    // B-4 回归：dispatchRpc 省略 callerOrigin 一律返回 -9，绝不放行。
    const missingCaller = await host.dispatchRpc(
      { id: 'rpc-no-caller', epochId: host.epochId, action: 'ping' },
      () => ({ ok: true }),
    );
    assert.equal(missingCaller.ok, false);
    assert.equal(missingCaller.status, -9, 'B-4: 省略 callerOrigin 必须返回 -9');

    const okCaller = await host.dispatchRpc(
      { id: 'rpc-with-caller', epochId: host.epochId, callerOrigin: 'https://guest.race.test', action: 'ping' },
      () => ({ pong: true }),
    );
    assert.equal(okCaller.ok, true);

    // M-6 回归：并发调用 revoke() 与 shutdown() 必须共享同一 revokePromise，待全部清理钩子完成后再 shutdown authority。
    let releaseCleanup;
    const cleanupGate = new Promise((r) => { releaseCleanup = r; });
    host.registerCleanupHook(async () => {
      events.push('cleanup.start');
      await cleanupGate;
      events.push('cleanup.done');
    });

    const pRevoke1 = host.revoke();
    const pRevoke2 = host.revoke();
    assert.equal(pRevoke1, pRevoke2, 'M-6: 并发 revoke() 必须返回同一缓存 Promise');
    const pShutdown = host.shutdown();
    await Promise.resolve();
    assert.equal(shutdownCalled, false, 'M-6: 清理钩子未完成前严禁提前销毁 authority');
    releaseCleanup();
    await Promise.all([pRevoke1, pRevoke2, pShutdown]);
    assert.deepEqual(events, ['cleanup.start', 'cleanup.done', 'authority.shutdown']);

    // M-6 回归：revoked 后注册抛出异常的 cleanup hook 不得产生未捕获 Promise 拒绝。
    let unhandled = false;
    const onUnhandled = () => { unhandled = true; };
    process.once('unhandledRejection', onUnhandled);
    host.registerCleanupHook(async () => { throw new Error('late-hook-boom'); });
    await new Promise((r) => setTimeout(r, 20));
    process.removeListener('unhandledRejection', onUnhandled);
    assert.equal(unhandled, false, 'M-6: 过期 cleanup hook 抛错必须被安全吞除不产生 unhandledRejection');
  } finally {
    restoreProto();
    if (prevCtor === undefined) delete globalThis.DedicatedWorkerGlobalScope;
    else globalThis.DedicatedWorkerGlobalScope = prevCtor;
    if (prevCross === undefined) delete globalThis.crossOriginIsolated;
    else globalThis.crossOriginIsolated = prevCross;
    if (prevLoc === undefined) delete globalThis.location;
    else globalThis.location = prevLoc;
    if (prevNav) Object.defineProperty(globalThis, 'navigator', prevNav);
    else delete globalThis.navigator;
    if (prevFsfh === undefined) delete globalThis.FileSystemFileHandle;
    else globalThis.FileSystemFileHandle = prevFsfh;
  }
});

test('RFC-0049 附录第 8 条：公开业务 IDL 契约零 provider 选择器与浏览器存储 API 泄漏', () => {
  const forbidden = /browser-opfs-fs-v1|browser-volatile-fs-v1|providerId|opfs|navigator\.storage|SyncAccessHandle/iu;
  for (const relPath of [
    'ofsl/idl/filesystem_io/filesystem_io.json',
    'ofsl/idl/filesystem_meta/filesystem_meta.json',
    'ofsl/idl/filesystem_watch/filesystem_watch.json',
    'ofsl/idl/filesystem_lock/filesystem_lock.json',
    'ofsl/idl/filesystem_glob/filesystem_glob.json',
  ]) {
    const idl = JSON.parse(readFileSync(resolve(repoRoot, relPath), 'utf8'));
    const surfaceTokens = [];
    for (const [serviceName, service] of Object.entries(idl.services ?? {})) {
      surfaceTokens.push(serviceName);
      for (const [fnName, fn] of Object.entries(service.functions ?? {})) {
        surfaceTokens.push(fnName, fn.publicMethod ?? '', fn.publicOwner ?? '', fn.cSymbol ?? '');
        for (const param of fn.params ?? []) surfaceTokens.push(param.name ?? '');
      }
    }
    for (const [typeName, typeDef] of Object.entries(idl.types ?? {})) {
      surfaceTokens.push(typeName, typeDef.publicOwner ?? '');
      for (const field of typeDef.fields ?? []) surfaceTokens.push(field.name ?? '');
    }
    for (const token of surfaceTokens) {
      assert.doesNotMatch(token, forbidden,
        `公开业务 IDL 符号不得暴露私有 Provider 或浏览器 OPFS 细节：${relPath} -> ${token}`);
    }
  }
});

test('OPFS 双产物 Runtime 资产解析优先级与 openBrowserOpfsBrokerHost 非 Worker 拒止', async () => {
  const explicit = resolveBrowserOpfsWasmAsset({
    moduleUrl: 'https://broker.example.test/custom/ofsl_filesystem_opfs.wasm.js',
  });
  assert.equal(explicit.moduleUrl.href, 'https://broker.example.test/custom/ofsl_filesystem_opfs.wasm.js');
  assert.equal(explicit.binaryUnit, BROWSER_OPFS_WASM_BINARY_UNIT);

  const mockIdentity = {
    unit: 'filesystem_io',
    packageName: '@openfsn/ofsl-filesystem',
    packageVersion: readRepositoryVersion({ sourceRoot: repoRoot }),
    inputDigest: 'a'.repeat(64),
    wasmSha256: 'b'.repeat(64),
    wasmBytes: 1234,
    expectedCAbi: '1.0.0',
    binaryUnit: BROWSER_OPFS_WASM_BINARY_UNIT,
  };
  const fromOpfsResolver = resolveBrowserOpfsWasmAsset({
    assetResolver: {
      resolveWasmAsset() {
        throw new Error('当存在 resolveOpfsWasmAsset 时应优先调用它');
      },
      resolveOpfsWasmAsset({ assetBaseURL } = {}) {
        return {
          moduleUrl: new URL(`wasm/${BROWSER_OPFS_WASM_JS_FILENAME}`, assetBaseURL ?? 'https://cdn.example.test/fs/'),
          assetIdentity: mockIdentity,
        };
      },
    },
    assetBaseURL: 'https://cdn.example.test/pkg/',
  });
  assert.equal(fromOpfsResolver.moduleUrl.href, 'https://cdn.example.test/pkg/wasm/ofsl_filesystem_opfs.wasm.js');
  assert.deepEqual(fromOpfsResolver.assetIdentity, mockIdentity);

  const fromLegacyResolver = resolveBrowserOpfsWasmAsset({
    assetResolver: {
      resolveWasmAsset() {
        return {
          moduleUrl: new URL('https://cdn.example.test/legacy/wasm/ofsl_filesystem.wasm.js'),
          assetIdentity: { ...mockIdentity, binaryUnit: 'ofsl_filesystem' },
        };
      },
    },
  });
  assert.equal(fromLegacyResolver.moduleUrl.href, 'https://cdn.example.test/legacy/wasm/ofsl_filesystem_opfs.wasm.js');
  assert.equal(fromLegacyResolver.assetIdentity, undefined, '旧解析器返回默认 binaryUnit 时不得误绑定为 OPFS 身份');

  assert.equal(
    resolveBrowserOpfsWasmUrl({ filesystemPackageUrl: 'https://broker.example.test/openfsn_modules/openfsn/ofsl-filesystem/' }).href,
    'https://broker.example.test/openfsn_modules/openfsn/ofsl-filesystem/wasm/ofsl_filesystem_opfs.wasm.js',
  );
  assert.equal(
    resolveBrowserOpfsWasmUrl({ filesystemPackageUrl: 'https://broker.example.test/pkg/wasm/ofsl_filesystem.wasm.js' }).href,
    'https://broker.example.test/pkg/wasm/ofsl_filesystem_opfs.wasm.js',
  );
  assert.equal(
    resolveBrowserOpfsWasmUrl({ filesystemPackageUrl: 'https://broker.example.test/gen/ofsl_filesystem.js' }).href,
    'https://broker.example.test/gen/ofsl_filesystem_opfs.js',
  );

  // 通过 configureOfslRuntime 配置 ofsl_filesystem_opfs URL 时可自动命中，且不干扰普通配置。
  configureOfslRuntime({
    moduleUrls: {
      [BROWSER_OPFS_WASM_BINARY_UNIT]: 'https://broker.example.test/configured/ofsl_filesystem_opfs.wasm.js',
    },
  });
  assert.equal(
    resolveBrowserOpfsWasmUrl().href,
    'https://broker.example.test/configured/ofsl_filesystem_opfs.wasm.js',
  );

  // openBrowserOpfsBrokerHost 在 Node 非 Worker 下必须在加载 WASM 之前即刻 fail-closed。
  await assert.rejects(
    () => openBrowserOpfsBrokerHost({
      brokerOrigin: 'https://broker.example.test',
      guestOrigin: 'https://guest.example.test',
      authorityInstanceId: 'epoch-open-node-neg-0001',
      principalIdentity: {
        issuer: 'https://idp.test',
        audience: 'openfsn-ofsl',
        applicationId: 'app-neg',
        subjectId: 'user-neg',
        tenantId: null,
      },
      isolatedBrokerOrigin: true,
    }),
    /Dedicated Worker/u,
  );

  // loadBrowserOpfsWasm 使用独立 binaryUnit 缓存键，与默认 ofsl_filesystem 互不冲突。
  const fakeMem = new Uint8Array(4096);
  const fakeInst = {
    HEAPU8: fakeMem,
    _ofsn_alloc() { return 64; },
    _ofsn_free() {},
  };
  const loadedOpfs = await loadBrowserOpfsWasm({ instance: fakeInst, noCache: true });
  assert.equal(loadedOpfs.binaryUnit, BROWSER_OPFS_WASM_BINARY_UNIT);
  assert.equal(loadedOpfs.moduleName, 'filesystem_io');
  await loadedOpfs.teardown();
});
