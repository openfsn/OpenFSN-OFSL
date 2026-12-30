// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave1-binary-unit-model
// WASM 加载与配置的唯一入口；按 binaryUnit 缓存单实例，资源生命周期由 canonical module owner 管理。

import { loadFailure } from './loadDiagnostics.js';
import { assetProofKey, readVerifiedWasm, snapshotAssetIdentity, type OfslWasmAssetIdentity } from './wasmAssetIdentity.js';
import type { ConfigureOfslRuntimeOptions, LoadOfslWasmOptions, RawWasmInstanceLike } from './runtimeTypes.js';

const BINARY_UNIT_PATTERN = /^[a-z][a-z0-9_]{0,63}$/;

export interface WasmModuleLifecycleAdapter<TWasm> {
  wrap(instance: unknown, cacheUnit: string): TWasm;
  wrapStrict(instance: unknown, identity: OfslWasmAssetIdentity, proof: string, cacheUnit: string): Promise<TWasm>;
  isActive(wasm: TWasm): boolean;
}

interface DatabaseWorkerLifecycleBridge {
  readonly bound: boolean;
  readonly suspended: boolean;
  subscribe(listener: () => void): () => void;
}

type ModuleFactoryFn = (options?: Record<string, unknown>) => unknown | Promise<unknown>;

const moduleCache = new Map<string, unknown>();
const moduleFactoryIds = new WeakMap<ModuleFactoryFn, number>();
const databaseReadiness = new WeakMap<object, Promise<void>>();
let nextModuleFactoryId = 1;

const runtimeConfig = {
  moduleUrls: new Map<string, string | URL>(),
  moduleFactories: new Map<string, ModuleFactoryFn>(),
  resolveModuleUrl: null as ((moduleName: string) => string | URL) | null,
  assetIdentities: new Map<string, OfslWasmAssetIdentity>(),
};

const databaseWorkerLifecycle = createDatabaseWorkerLifecycle();

export function configureOfslRuntime(options: ConfigureOfslRuntimeOptions = {}): void {
  const identityUpdates: Array<[string, OfslWasmAssetIdentity | null]> = [];
  if (options.assetIdentities !== undefined) {
    if (!options.assetIdentities || typeof options.assetIdentities !== 'object' || Array.isArray(options.assetIdentities)) {
      throw new TypeError('assetIdentities 必须为按 unit 配置的对象');
    }
    for (const [unit, identity] of Object.entries(options.assetIdentities)) {
      if (!/^[a-z][a-z0-9_]*$/.test(unit)) throw new TypeError('assetIdentities 的 unit 无效');
      identityUpdates.push([unit, identity === null ? null : snapshotAssetIdentity(identity, unit)]);
    }
  }
  if (options.resolveModuleUrl !== undefined) {
    if (typeof options.resolveModuleUrl !== 'function') throw new TypeError('resolveModuleUrl 必须为函数');
    runtimeConfig.resolveModuleUrl = options.resolveModuleUrl;
  }
  if (options.moduleUrls !== undefined) {
    for (const [name, url] of Object.entries(options.moduleUrls)) runtimeConfig.moduleUrls.set(name, url);
  }
  if (options.moduleFactories !== undefined) {
    if (!options.moduleFactories || typeof options.moduleFactories !== 'object' || Array.isArray(options.moduleFactories)) {
      throw new TypeError('moduleFactories 必须为对象');
    }
    for (const [name, factory] of Object.entries(options.moduleFactories)) {
      if (typeof factory !== 'function') throw new TypeError(`moduleFactories.${name} 必须为函数`);
      runtimeConfig.moduleFactories.set(name, factory);
    }
  }
  for (const [unit, identity] of identityUpdates) {
    if (identity === null) runtimeConfig.assetIdentities.delete(unit);
    else runtimeConfig.assetIdentities.set(unit, identity);
  }
}

export function getConfiguredModuleUrl(moduleName: string): string | URL | undefined {
  return runtimeConfig.moduleUrls.get(moduleName);
}

export function evictWasmModule(wasm: unknown): void {
  for (const [key, value] of moduleCache) if (value === wasm) moduleCache.delete(key);
}

export async function loadWasmModule<TWasm>(
  moduleName: string,
  options: LoadOfslWasmOptions,
  lifecycle: WasmModuleLifecycleAdapter<TWasm>,
): Promise<TWasm> {
  let identity: OfslWasmAssetIdentity | undefined;
  let moduleUrl: URL | null = null;
  let factory: ModuleFactoryFn | undefined;
  let instance: unknown;
  let cacheKey: string | undefined;
  let cacheUnit = moduleName;
  let proof = '';
  const noCache = options.noCache;
  try {
    if (!/^[a-z][a-z0-9_]*$/.test(moduleName)) throw new TypeError('OFSL 模块名无效');
    if (options.binaryUnit !== undefined && (typeof options.binaryUnit !== 'string' || !BINARY_UNIT_PATTERN.test(options.binaryUnit))) {
      throw new TypeError('OFSL binaryUnit 无效');
    }
    const selectedIdentity = options.assetIdentity === undefined ? runtimeConfig.assetIdentities.get(moduleName) : options.assetIdentity;
    if (selectedIdentity !== undefined) identity = snapshotAssetIdentity(selectedIdentity, moduleName);
    if (options.binaryUnit !== undefined && identity?.binaryUnit !== undefined && options.binaryUnit !== identity.binaryUnit) {
      throw new TypeError('options.binaryUnit 与 assetIdentity.binaryUnit 不一致');
    }
    cacheUnit = identity ? (identity.binaryUnit ?? moduleName) : (options.binaryUnit ?? moduleName);
    instance = options.instance;
    const explicitFactory = options.moduleFactory;
    factory = explicitFactory || runtimeConfig.moduleFactories.get(moduleName);
    if (!identity && !instance && factory && !explicitFactory) {
      cacheKey = `${cacheUnit}:configured-factory:${getFactoryId(factory)}`;
      if (!noCache && moduleCache.has(cacheKey)) return moduleCache.get(cacheKey) as TWasm;
    }
    moduleUrl = instance && !identity ? null : resolveModuleUrl(moduleName, options, cacheUnit);
    if (identity && (instance || explicitFactory || factory)) throw new TypeError('严格加载不能使用外部实例或工厂');
    if (identity) {
      proof = JSON.stringify([moduleUrl!.href, assetProofKey(identity)]);
      cacheKey = `${cacheUnit}:strict:${proof}`;
    } else if (!instance && !explicitFactory && !factory) {
      cacheKey = `${cacheUnit}:${moduleUrl!.href}`;
    }
  } catch (cause) { throw loadFailure(moduleName, 'resolve', moduleUrl, cause); }
  if (!noCache && cacheKey && moduleCache.has(cacheKey)) return moduleCache.get(cacheKey) as TWasm;

  const pending = Promise.resolve().then(async (): Promise<TWasm> => {
    if (instance) {
      try { await ensureDatabaseOpfsReady(moduleName, instance); }
      catch (cause) { throw loadFailure(moduleName, 'factory', moduleUrl, cause); }
      return lifecycle.wrap(instance, cacheUnit);
    }
    const bytes = identity ? await readVerifiedWasm(moduleName, moduleUrl!, identity) : undefined;
    let selectedFactory = factory;
    if (!selectedFactory) {
      try {
        const imported = (await import(moduleUrl!.href)) as Record<string, unknown>;
        selectedFactory = (imported.default ?? imported.createModule ?? imported) as ModuleFactoryFn;
        if (typeof selectedFactory !== 'function') throw new TypeError('WASM glue 未导出工厂');
      } catch (cause) { throw loadFailure(moduleName, 'import', moduleUrl, cause); }
    }
    let created: unknown;
    try {
      const factoryOptions: Record<string, unknown> = {
        locateFile: (fileName: string) => new URL(fileName, moduleUrl!).href,
      };
      if (moduleUrl && cacheUnit === 'ofsl_filesystem_opfs') {
        // 为独立的 OPFS pthread 变体显式绑定自身脚本 URL，确保重命名为 .wasm.js 或经 CDN 部署时代理 Worker 零 404。
        factoryOptions.mainScriptUrlOrBlob = moduleUrl.href;
      }
      if (bytes) factoryOptions.wasmBinary = bytes;
      created = await selectedFactory(factoryOptions);
      await ensureDatabaseOpfsReady(moduleName, created);
      if (!identity) return lifecycle.wrap(created, cacheUnit);
    } catch (cause) { throw loadFailure(moduleName, 'factory', moduleUrl, cause); }
    try { return await lifecycle.wrapStrict(created, identity, proof, cacheUnit); }
    catch (cause) { throw loadFailure(moduleName, 'abi', moduleUrl, cause); }
  });
  const cached = !noCache && cacheKey;
  if (cached && cacheKey) moduleCache.set(cacheKey, pending);
  try {
    const wasm = await pending;
    if (cached && cacheKey && moduleCache.get(cacheKey) === pending) {
      if (lifecycle.isActive(wasm)) moduleCache.set(cacheKey, wasm);
      else moduleCache.delete(cacheKey);
    }
    return wasm;
  } catch (error) {
    if (cached && cacheKey && moduleCache.get(cacheKey) === pending) moduleCache.delete(cacheKey);
    throw error;
  }
}

async function ensureDatabaseOpfsReady(moduleName: string, instance: unknown): Promise<void> {
  if (moduleName !== 'database') return;
  if (!instance || (typeof instance !== 'object' && typeof instance !== 'function')) {
    throw new TypeError('database WASM instance 无效');
  }
  const existing = databaseReadiness.get(instance as object);
  if (existing) return existing;
  const pending = Promise.resolve().then(async () => {
    const typedInstance = instance as RawWasmInstanceLike;
    await bindDatabaseWorkerLifecycle(typedInstance);
    const sqlite3 = typedInstance.sqlite3;
    if (!sqlite3 || typeof sqlite3.asyncPostInit !== 'function'
        || typeof sqlite3.capi?.sqlite3_vfs_find !== 'function') {
      throw new TypeError('database WASM 缺少绑定到同一 Module 的 SQLite 官方 bootstrap');
    }
    await sqlite3.asyncPostInit();
    if (!sqlite3.capi.sqlite3_vfs_find('opfs')) {
      throw new Error('database WASM 的 SQLite 官方 OPFS VFS 未就绪');
    }
  });
  databaseReadiness.set(instance as object, pending);
  try { await pending; }
  catch (error) {
    if (databaseReadiness.get(instance as object) === pending) databaseReadiness.delete(instance as object);
    throw error;
  }
}

const DATABASE_WORKER_LIFECYCLE_PROTOCOL = 'openfsn.ofsl.database.worker-lifecycle';
const DATABASE_WORKER_LIFECYCLE_VERSION = 1;
const DATABASE_WORKER_LIFECYCLE_TIMEOUT_MS = 5000;

function createDatabaseWorkerLifecycle(): { ready: Promise<DatabaseWorkerLifecycleBridge> } | null {
  const globalWorkerScope = (globalThis as { DedicatedWorkerGlobalScope?: new (...args: unknown[]) => unknown }).DedicatedWorkerGlobalScope;
  const workerSelf = globalThis as { self?: unknown; addEventListener?: (type: string, listener: (event: MessageEvent) => void) => void };
  if (typeof globalWorkerScope !== 'function'
      || typeof workerSelf.self !== 'object' || !(workerSelf.self instanceof globalWorkerScope)) return null;
  let resolveReady!: (bridge: DatabaseWorkerLifecycleBridge) => void;
  const ready = new Promise<DatabaseWorkerLifecycleBridge>((resolve) => { resolveReady = resolve; });
  const state = { bound: false, suspended: false, listeners: new Set<() => void>() };
  const bridge: DatabaseWorkerLifecycleBridge = Object.freeze({
    get bound() { return state.bound; },
    get suspended() { return state.suspended; },
    subscribe(listener: () => void) {
      if (typeof listener !== 'function') throw new TypeError('Worker 生命周期监听器无效');
      state.listeners.add(listener);
      if (state.suspended) listener();
      return () => { state.listeners.delete(listener); };
    },
  });
  const suspend = (): void => {
    if (state.suspended) return;
    state.suspended = true;
    for (const listener of [...state.listeners]) listener();
  };
  (workerSelf.self as EventTarget).addEventListener('message', (rawEvent: Event) => {
    const event = rawEvent as MessageEvent;
    const message = event.data as Record<string, unknown> | null;
    if (message?.protocol !== DATABASE_WORKER_LIFECYCLE_PROTOCOL) return;
    const ports = event.ports ?? [];
    if (state.bound) {
      for (const port of ports) port.close();
      return;
    }
    if (message.version !== DATABASE_WORKER_LIFECYCLE_VERSION || message.action !== 'bind'
        || ports.length !== 1 || !['active', 'suspended'].includes(String(message.initialState))) {
      for (const port of ports) port.close();
      return;
    }
    const [port] = ports;
    state.bound = true;
    state.suspended = message.initialState === 'suspended';
    port.addEventListener('message', (portEvent: MessageEvent) => {
      const command = portEvent.data as Record<string, unknown> | null;
      if (command?.protocol !== DATABASE_WORKER_LIFECYCLE_PROTOCOL
          || command.version !== DATABASE_WORKER_LIFECYCLE_VERSION) {
        suspend();
        port.postMessage({ protocol: DATABASE_WORKER_LIFECYCLE_PROTOCOL, version: DATABASE_WORKER_LIFECYCLE_VERSION, action: 'suspended' });
        return;
      }
      if (command.action === 'suspend') {
        suspend();
        port.postMessage({ protocol: DATABASE_WORKER_LIFECYCLE_PROTOCOL, version: DATABASE_WORKER_LIFECYCLE_VERSION, action: 'suspended' });
      } else if (command.action === 'resume') {
        port.postMessage({ protocol: DATABASE_WORKER_LIFECYCLE_PROTOCOL, version: DATABASE_WORKER_LIFECYCLE_VERSION, action: 'resume-ignored' });
      } else {
        suspend();
        port.postMessage({ protocol: DATABASE_WORKER_LIFECYCLE_PROTOCOL, version: DATABASE_WORKER_LIFECYCLE_VERSION, action: 'suspended' });
      }
    });
    port.addEventListener('messageerror', suspend);
    port.addEventListener('close', suspend);
    port.start();
    resolveReady(bridge);
    port.postMessage({ protocol: DATABASE_WORKER_LIFECYCLE_PROTOCOL, version: DATABASE_WORKER_LIFECYCLE_VERSION, action: 'ready' });
  });
  return { ready };
}

async function bindDatabaseWorkerLifecycle(instance: RawWasmInstanceLike): Promise<void> {
  if (!databaseWorkerLifecycle) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let bridge: DatabaseWorkerLifecycleBridge;
  try {
    bridge = await Promise.race([
      databaseWorkerLifecycle.ready,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('database Worker 缺少页面生命周期中继')), DATABASE_WORKER_LIFECYCLE_TIMEOUT_MS);
      }),
    ]);
  } finally { if (timer !== undefined) clearTimeout(timer); }
  if (!bridge.bound || bridge.suspended) throw new Error('database Worker 生命周期中继未激活或已撤销');
  if (Object.hasOwn(instance, 'ofslDatabaseWorkerLifecycle')) {
    throw new TypeError('database WASM 生命周期中继属性已占用');
  }
  Object.defineProperty(instance, 'ofslDatabaseWorkerLifecycle', { value: bridge });
}

function getFactoryId(factory: ModuleFactoryFn): number {
  let id = moduleFactoryIds.get(factory);
  if (id === undefined) { id = nextModuleFactoryId++; moduleFactoryIds.set(factory, id); }
  return id;
}

function resolveModuleUrl(moduleName: string, options: LoadOfslWasmOptions, cacheUnit: string): URL {
  if (options.moduleUrl) return toUrl(options.moduleUrl);
  if (runtimeConfig.moduleUrls.has(moduleName)) return toUrl(runtimeConfig.moduleUrls.get(moduleName)!);
  if (runtimeConfig.resolveModuleUrl) return toUrl(runtimeConfig.resolveModuleUrl(moduleName));
  if (options.defaultModuleUrl) return toUrl(options.defaultModuleUrl);
  if (typeof document !== 'undefined') return new URL(`./${cacheUnit}.js`, document.baseURI);
  return new URL(`../../../dist/wasm/${cacheUnit}/${cacheUnit}.js`, import.meta.url);
}

function toUrl(value: string | URL): URL {
  return new URL(value instanceof URL ? value.href : value, import.meta.url);
}
