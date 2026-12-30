// @aiep ofsl-plan-0016-v224-app-platform-capabilities#feature/v224-browser-opfs-provider
// 浏览器 OPFS 持久文件系统可信宿主装配层（RFC-0049）：
// 仅面向可信宿主（Broker origin Dedicated Worker 与页面侧异步 RPC 桥接），
// 严禁作为业务 SDK 暴露或绕过 OFSL Runtime 逐操作授权与 C++ Core。

import {
  createBrowserFilesystemAuthority,
  type BrowserAuthorizationPrincipal,
  type BrowserFilesystemAuthorityOptions,
  type BrowserFilesystemRootConfig,
  type OfslBrowserFilesystemAuthority,
} from './browserFilesystemAuthorization.js';
import { getConfiguredModuleUrl } from './moduleLoading.js';
import type { OfslWasmAssetIdentity } from './wasmAssetIdentity.js';
import { loadOfslWasm, type OfslWasmModule } from './wasmRuntimeFacade.js';

/** PAL 私有浏览器 OPFS 持久 Provider 标识（仅限可信宿主装配，业务不可见）。 */
export const BROWSER_OPFS_FS_PROVIDER_ID = 'browser-opfs-fs-v1' as const;

/** 浏览器 OPFS 持久 epoch 初始化模式标识。 */
export const BROWSER_OPFS_EPOCH_MODE = 'persistent_opfs_epoch' as const;

/** 浏览器 OPFS 独立 WASM 变体二进制单元名（与默认非 pthread ofsl_filesystem 严格分键隔离）。 */
export const BROWSER_OPFS_WASM_BINARY_UNIT = 'ofsl_filesystem_opfs' as const;

/** 打包后 @openfsn/ofsl-filesystem 包内独立 OPFS WASM glue 文件名。 */
export const BROWSER_OPFS_WASM_JS_FILENAME = 'ofsl_filesystem_opfs.wasm.js' as const;

/** 打包后 @openfsn/ofsl-filesystem 包内独立 OPFS WASM 二进制文件名。 */
export const BROWSER_OPFS_WASM_FILENAME = 'ofsl_filesystem_opfs.wasm' as const;

/** @openfsn/ofsl-filesystem/assets 公开资产解析器的最小鸭子类型接口。 */
export interface BrowserOpfsWasmAssetResolverLike {
  resolveWasmAsset(
    unit: string,
    options?: { readonly assetBaseURL?: string | URL; readonly variant?: 'default' | 'opfs' },
  ): {
    readonly moduleUrl: URL;
    readonly wasmUrl?: URL;
    readonly assetIdentity?: OfslWasmAssetIdentity;
  };
  resolveOpfsWasmAsset?(options?: { readonly assetBaseURL?: string | URL }): {
    readonly moduleUrl: URL;
    readonly wasmUrl?: URL;
    readonly assetIdentity?: OfslWasmAssetIdentity;
  };
}

/** 浏览器 OPFS 独立 WASM 变体资产解析选项。 */
export interface BrowserOpfsWasmResolutionOptions {
  /** 调用方显式传入的 OPFS WASM glue URL（最高优先级，兼容自定义部署路径）。 */
  readonly moduleUrl?: string | URL;
  /** @openfsn/ofsl-filesystem/assets 资产解析器模块（优先解析包内 OPFS 变体及其校验身份）。 */
  readonly assetResolver?: BrowserOpfsWasmAssetResolverLike;
  /** 透传给 assetResolver 的静态资源根基址（必须以 / 结尾的绝对 URL）。 */
  readonly assetBaseURL?: string | URL;
  /** @openfsn/ofsl-filesystem 包根目录、wasm 目录或默认 ofsl_filesystem.wasm.js URL，自动映射至同包 OPFS 变体。 */
  readonly filesystemPackageUrl?: string | URL;
  /** 解析相对路径时的基准 URL（默认取当前 Worker location 或模块 URL）。 */
  readonly baseUrl?: string | URL;
}

/** 浏览器 OPFS 独立 WASM 变体解析结果。 */
export interface BrowserOpfsWasmAssetResolution {
  readonly moduleUrl: URL;
  readonly binaryUnit: typeof BROWSER_OPFS_WASM_BINARY_UNIT;
  readonly assetIdentity?: OfslWasmAssetIdentity;
}

/** 加载浏览器 OPFS 独立 WASM 变体选项。 */
export interface LoadBrowserOpfsWasmOptions extends BrowserOpfsWasmResolutionOptions {
  readonly assetIdentity?: OfslWasmAssetIdentity;
  readonly moduleFactory?: (options?: Record<string, unknown>) => unknown | Promise<unknown>;
  readonly instance?: unknown;
  readonly noCache?: boolean;
}

/** 一站式异步创建 OPFS Broker 宿主选项（未显式传 wasm 时自动解析加载包内 OPFS 变体）。 */
export interface OpenBrowserOpfsBrokerHostOptions extends Omit<BrowserOpfsBrokerHostOptions, 'wasm'> {
  readonly wasm?: OfslWasmModule;
  readonly wasmOptions?: LoadBrowserOpfsWasmOptions;
}

/** Broker origin 生命周期桥接实例（挂载在 Emscripten WASM Module 实例上）。 */
export interface BrowserOpfsBrokerLifecycleBridge {
  readonly bound: boolean;
  readonly suspended: boolean;
  readonly revoked: boolean;
  readonly isolatedBrokerOrigin: boolean;
  readonly brokerOrigin: string;
  readonly guestOrigin: string;
  subscribe(listener: () => void): () => void;
  revoke(): void;
}

/** 安装 Broker Dedicated Worker 生命周期桥接参数。 */
export interface BrowserOpfsBrokerLifecycleOptions {
  /** 可信 Broker 独立 origin（必须与 Worker self.location.origin 严格相等）。 */
  readonly brokerOrigin: string;
  /** 必填 guest 页面 origin（必须非空且严格不同于 brokerOrigin，以阻断同源 Worker 冒充隔离）。 */
  readonly guestOrigin: string;
  /** 必须由调用方显式证明已完成独立 origin 或等效强存储分区验证（不得省略）。 */
  readonly isolatedBrokerOrigin: boolean;
}

/** Broker Dedicated Worker 侧 OPFS 宿主创建选项。 */
export interface BrowserOpfsBrokerHostOptions {
  readonly wasm: OfslWasmModule;
  readonly brokerOrigin: string;
  readonly guestOrigin: string;
  readonly targetId?: string;
  readonly roots?: readonly BrowserFilesystemRootConfig[];
  readonly limits?: Record<string, unknown>;
  readonly authorityInstanceId: string;
  readonly principalIdentity: BrowserAuthorizationPrincipal;
  readonly isolatedBrokerOrigin: boolean;
}

/** Broker Dedicated Worker 侧 RPC 请求封包。 */
export interface BrowserOpfsRpcRequest {
  readonly id: string;
  readonly epochId: string;
  readonly callerOrigin?: string;
  readonly action: string;
  readonly payload?: Record<string, unknown>;
}

/** Broker Dedicated Worker 侧 RPC 响应封包。 */
export interface BrowserOpfsRpcResponse {
  readonly id: string;
  readonly ok: boolean;
  readonly status?: number;
  readonly result?: unknown;
  readonly error?: string;
}

/** Broker Dedicated Worker 侧 OPFS 宿主句柄。 */
export interface BrowserOpfsBrokerHost {
  readonly epochId: string;
  readonly brokerOrigin: string;
  readonly guestOrigin: string;
  readonly authority: OfslBrowserFilesystemAuthority;
  readonly lifecycle: BrowserOpfsBrokerLifecycleBridge;
  readonly revoked: boolean;
  readonly closed: boolean;
  registerCleanupHook(hook: () => Promise<void> | void): () => void;
  dispatchRpc(
    request: BrowserOpfsRpcRequest,
    handler: (
      request: BrowserOpfsRpcRequest,
      authority: OfslBrowserFilesystemAuthority,
    ) => Promise<unknown> | unknown,
  ): Promise<BrowserOpfsRpcResponse>;
  revoke(): Promise<void>;
  shutdown(): Promise<void>;
}

/** 最小可移植 Worker 端点接口（避免强耦合特定 TS DOM/WebWorker 库声明）。 */
export interface BrowserOpfsWorkerEndpoint {
  postMessage(message: unknown, transfer?: unknown[]): void;
  addEventListener(type: 'message' | 'error' | 'messageerror', listener: (event: unknown) => void): void;
  removeEventListener(type: 'message' | 'error' | 'messageerror', listener: (event: unknown) => void): void;
  terminate?(): void;
}

/** Window 侧异步 Worker 桥接配置。 */
export interface BrowserOpfsWorkerBridgeOptions {
  readonly worker: BrowserOpfsWorkerEndpoint;
  readonly brokerOrigin: string;
  readonly epochId: string;
  readonly callerOrigin?: string;
  readonly requestTimeoutMs?: number;
}

/** Window 侧纯异步 OPFS Worker 通信桥（绝不阻塞 Window 主线程）。 */
export interface BrowserOpfsWorkerBridge {
  readonly brokerOrigin: string;
  readonly epochId: string;
  readonly disposed: boolean;
  invoke<T = unknown>(action: string, payload?: Record<string, unknown>): Promise<T>;
  revokeEpoch(): Promise<void>;
  dispose(options?: { readonly terminateWorker?: boolean }): void;
}

interface WorkerGlobalLike {
  readonly location?: { readonly origin?: string };
  readonly crossOriginIsolated?: boolean;
  readonly DedicatedWorkerGlobalScope?: unknown;
  readonly navigator?: {
    readonly storage?: {
      readonly getDirectory?: unknown;
    };
  };
  readonly FileSystemFileHandle?: {
    readonly prototype?: {
      readonly createSyncAccessHandle?: unknown;
    };
  };
}

const MAX_RETIRED_EPOCH_IDS = 4096;
const ACTIVE_EPOCH_IDS = new Set<string>();
const RETIRED_EPOCH_IDS = new Set<string>();
const ACTIVE_BRIDGE_STACKS = new WeakMap<Record<string, unknown>, BrowserOpfsBrokerLifecycleBridge[]>();

function retireEpochKey(key: string): void {
  RETIRED_EPOCH_IDS.add(key);
  while (RETIRED_EPOCH_IDS.size > MAX_RETIRED_EPOCH_IDS) {
    const oldest = RETIRED_EPOCH_IDS.values().next().value;
    if (oldest === undefined) break;
    RETIRED_EPOCH_IDS.delete(oldest);
  }
}

function assertNonEmptyString(value: unknown, label: string): asserts value is string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new TypeError(`${label} 必须是非空字符串`);
  }
}

function validateOriginFormat(origin: string, label: string): string {
  assertNonEmptyString(origin, label);
  const trimmed = origin.trim();
  if (trimmed === 'null') {
    throw new TypeError(`${label} 不得为不透明 null origin`);
  }
  const allowedPrefix = trimmed.startsWith('https://')
    || trimmed.startsWith('http://127.0.0.1:')
    || trimmed.startsWith('http://localhost:');
  if (!allowedPrefix) {
    throw new TypeError(`${label} 必须是 https:// 或本机 loopback origin`);
  }
  const rest = trimmed.slice(trimmed.indexOf('://') + 3);
  if (rest.length === 0 || /[/?#\\\s]/u.test(rest)) {
    throw new TypeError(`${label} 包含非法路径或空白字符`);
  }
  return trimmed;
}

function validatePrincipalIdentity(
  principal: BrowserAuthorizationPrincipal,
): BrowserAuthorizationPrincipal {
  if (!principal || typeof principal !== 'object') {
    throw new TypeError('principalIdentity 必须是对象');
  }
  assertNonEmptyString(principal.issuer, 'principalIdentity.issuer');
  assertNonEmptyString(principal.audience, 'principalIdentity.audience');
  assertNonEmptyString(principal.applicationId, 'principalIdentity.applicationId');
  assertNonEmptyString(principal.subjectId, 'principalIdentity.subjectId');
  if (principal.tenantId !== null && principal.tenantId !== undefined) {
    assertNonEmptyString(principal.tenantId, 'principalIdentity.tenantId');
  }
  return Object.freeze({
    issuer: principal.issuer,
    audience: principal.audience,
    applicationId: principal.applicationId,
    subjectId: principal.subjectId,
    tenantId: principal.tenantId ?? null,
  });
}

function assertOpfsDedicatedWorkerContext(
  brokerOrigin: string,
  guestOrigin: string,
  isolatedBrokerOrigin: boolean,
): void {
  const scope = globalThis as unknown as WorkerGlobalLike;
  const ctor = scope.DedicatedWorkerGlobalScope;
  if (typeof ctor !== 'function' || !(globalThis instanceof (ctor as new (...args: unknown[]) => unknown))) {
    throw new Error('browser-opfs-fs-v1 仅允许在 Broker Dedicated Worker 内运行（禁止主线程或 Node）');
  }
  if (scope.crossOriginIsolated !== true) {
    throw new Error('browser-opfs-fs-v1 要求 crossOriginIsolated（COOP/COEP）隔离上下文');
  }
  if (isolatedBrokerOrigin !== true) {
    throw new Error('browser-opfs-fs-v1 要求显式证明独立 Broker origin 或等效强存储分区');
  }
  const actualOrigin = scope.location?.origin;
  if (typeof actualOrigin !== 'string' || actualOrigin !== brokerOrigin) {
    throw new Error(`Broker Worker 实际 origin(${String(actualOrigin)}) 与声明 brokerOrigin(${brokerOrigin}) 不一致`);
  }
  if (guestOrigin === actualOrigin) {
    throw new Error('RFC-0049 禁止同源 Worker 冒充隔离 Broker（guestOrigin 不得等于 brokerOrigin）');
  }
  if (typeof scope.navigator?.storage?.getDirectory !== 'function'
      || typeof scope.FileSystemFileHandle?.prototype?.createSyncAccessHandle !== 'function') {
    throw new Error('当前运行时缺少 OPFS 或 FileSystemSyncAccessHandle 能力');
  }
}

/**
 * 在 Broker Dedicated Worker 内部为 WASM 实例安装 OPFS 生命周期桥接。
 * 该桥接用于向 C++ Runtime 证明独立 Broker Worker 身份并传递撤销信号。
 */
export function installBrowserOpfsBrokerLifecycle(
  wasmInstance: Record<string, unknown>,
  options: BrowserOpfsBrokerLifecycleOptions,
): BrowserOpfsBrokerLifecycleBridge {
  if (!wasmInstance || typeof wasmInstance !== 'object') {
    throw new TypeError('wasmInstance 必须是有效对象');
  }
  const brokerOrigin = validateOriginFormat(options?.brokerOrigin, 'brokerOrigin');
  const guestOrigin = validateOriginFormat(options?.guestOrigin, 'guestOrigin');
  if (options?.isolatedBrokerOrigin !== true) {
    throw new Error('browser-opfs-fs-v1 要求显式传入 isolatedBrokerOrigin: true');
  }
  const isolatedBrokerOrigin = true;
  if (guestOrigin === brokerOrigin) {
    throw new Error('RFC-0049 禁止同源 Worker 冒充隔离 Broker（guestOrigin 不得等于 brokerOrigin）');
  }
  assertOpfsDedicatedWorkerContext(brokerOrigin, guestOrigin, isolatedBrokerOrigin);

  const listeners = new Set<() => void>();
  let suspended = false;
  let revoked = false;

  const bridge: BrowserOpfsBrokerLifecycleBridge = {
    get bound() { return !revoked; },
    get suspended() { return suspended; },
    get revoked() { return revoked; },
    get isolatedBrokerOrigin() { return isolatedBrokerOrigin; },
    brokerOrigin,
    guestOrigin,
    subscribe(listener: () => void): () => void {
      if (typeof listener !== 'function') {
        throw new TypeError('lifecycle listener 必须是函数');
      }
      if (revoked || suspended) {
        listener();
        return () => {};
      }
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    revoke(): void {
      if (revoked) return;
      revoked = true;
      suspended = true;
      const stack = ACTIVE_BRIDGE_STACKS.get(wasmInstance);
      if (stack) {
        const idx = stack.indexOf(bridge);
        if (idx >= 0) stack.splice(idx, 1);
        if (wasmInstance.ofslOpfsBrokerLifecycle === bridge && stack.length > 0) {
          wasmInstance.ofslOpfsBrokerLifecycle = stack[stack.length - 1];
        }
      }
      const snapshot = [...listeners];
      listeners.clear();
      for (const listener of snapshot) {
        try {
          listener();
        } catch {
          // 撤销通知保持尽力排空，不中断其余监听器。
        }
      }
    },
  };

  let stack = ACTIVE_BRIDGE_STACKS.get(wasmInstance);
  if (!stack) {
    stack = [];
    ACTIVE_BRIDGE_STACKS.set(wasmInstance, stack);
  }
  stack.push(bridge);
  wasmInstance.ofslOpfsBrokerLifecycle = bridge;
  return bridge;
}

/**
 * 在 Broker 独立 origin Dedicated Worker 内创建受管 OPFS 持久宿主实例。
 * 严格校验隔离条件、防重放 epoch 标识与认证主体身份，并在关闭/撤销时回收全部句柄而不删除持久数据。
 */
export function createBrowserOpfsBrokerHost(
  options: BrowserOpfsBrokerHostOptions,
): BrowserOpfsBrokerHost {
  if (!options || typeof options !== 'object') {
    throw new TypeError('createBrowserOpfsBrokerHost 需要对象参数');
  }
  const { wasm } = options;
  if (!wasm || typeof wasm !== 'object' || !wasm.instance) {
    throw new TypeError('wasm 必须是有效的 OfslWasmModule 实例');
  }
  const brokerOrigin = validateOriginFormat(options.brokerOrigin, 'brokerOrigin');
  const guestOrigin = validateOriginFormat(options.guestOrigin, 'guestOrigin');
  if (options.isolatedBrokerOrigin !== true) {
    throw new Error('browser-opfs-fs-v1 要求显式传入 isolatedBrokerOrigin: true');
  }
  const isolatedBrokerOrigin = true;
  if (guestOrigin === brokerOrigin) {
    throw new Error('RFC-0049 禁止同源 Worker 冒充隔离 Broker（guestOrigin 不得等于 brokerOrigin）');
  }
  assertNonEmptyString(options.authorityInstanceId, 'authorityInstanceId');
  const epochId = options.authorityInstanceId.trim();
  const epochKey = `${brokerOrigin}\u0000${epochId}`;
  if (ACTIVE_EPOCH_IDS.has(epochKey) || RETIRED_EPOCH_IDS.has(epochKey)) {
    throw wasm.toError(wasm.moduleName, -9);
  }
  const principalIdentity = validatePrincipalIdentity(options.principalIdentity);

  const lifecycle = installBrowserOpfsBrokerLifecycle(
    wasm.instance as unknown as Record<string, unknown>,
    { brokerOrigin, guestOrigin, isolatedBrokerOrigin },
  );

  const authorityOptions: BrowserFilesystemAuthorityOptions = {
    providerId: BROWSER_OPFS_FS_PROVIDER_ID,
    targetId: options.targetId ?? 'browser-opfs-broker-host',
    roots: options.roots,
    limits: options.limits,
    initialization: {
      mode: BROWSER_OPFS_EPOCH_MODE,
      brokerOrigin,
      authorityInstanceId: epochId,
      principalIdentity,
    },
  };

  let authority: OfslBrowserFilesystemAuthority;
  try {
    authority = createBrowserFilesystemAuthority(wasm, authorityOptions);
  } catch (error) {
    lifecycle.revoke();
    throw error;
  }

  ACTIVE_EPOCH_IDS.add(epochKey);
  const cleanupHooks = new Set<() => Promise<void> | void>();
  const seenRequestIds = new Set<string>();
  let revoked = false;
  let closed = false;
  let revokePromise: Promise<void> | null = null;
  let shutdownPromise: Promise<void> | null = null;

  const drainCleanups = async (): Promise<void> => {
    const hooks = [...cleanupHooks];
    cleanupHooks.clear();
    for (const hook of hooks) {
      try {
        await hook();
      } catch {
        // 清理钩子逐一排空，避免单个异常阻断句柄回收。
      }
    }
  };

  const revoke = (): Promise<void> => {
    if (revokePromise) return revokePromise;
    revoked = true;
    ACTIVE_EPOCH_IDS.delete(epochKey);
    retireEpochKey(epochKey);
    lifecycle.revoke();
    revokePromise = drainCleanups();
    return revokePromise;
  };

  const shutdown = (): Promise<void> => {
    if (closed) return Promise.resolve();
    if (shutdownPromise) return shutdownPromise;
    shutdownPromise = (async () => {
      await revoke();
      try {
        authority.shutdown();
      } finally {
        closed = true;
      }
    })();
    return shutdownPromise;
  };

  return {
    epochId,
    brokerOrigin,
    guestOrigin,
    authority,
    lifecycle,
    get revoked() { return revoked; },
    get closed() { return closed; },
    registerCleanupHook(hook: () => Promise<void> | void): () => void {
      if (typeof hook !== 'function') {
        throw new TypeError('cleanup hook 必须是函数');
      }
      if (revoked || closed) {
        void Promise.resolve().then(() => hook()).catch(() => {});
        return () => {};
      }
      cleanupHooks.add(hook);
      return () => {
        cleanupHooks.delete(hook);
      };
    },
    async dispatchRpc(
      request: BrowserOpfsRpcRequest,
      handler: (
        req: BrowserOpfsRpcRequest,
        auth: OfslBrowserFilesystemAuthority,
      ) => Promise<unknown> | unknown,
    ): Promise<BrowserOpfsRpcResponse> {
      if (!request || typeof request !== 'object') {
        return { id: '', ok: false, status: -2, error: '非法 RPC 请求' };
      }
      const reqId = typeof request.id === 'string' ? request.id : '';
      if (reqId.length === 0 || typeof request.action !== 'string' || request.action.length === 0) {
        return { id: reqId, ok: false, status: -2, error: '缺少请求 id 或 action' };
      }
      if (revoked || closed || authority.closed || request.epochId !== epochId) {
        return { id: reqId, ok: false, status: -9, error: '旧 epoch 或已撤销宿主拒绝执行' };
      }
      if (typeof request.callerOrigin !== 'string'
          || (request.callerOrigin !== guestOrigin && request.callerOrigin !== brokerOrigin)) {
        return { id: reqId, ok: false, status: -9, error: '缺失或未授权 callerOrigin 拒绝执行' };
      }
      if (seenRequestIds.has(reqId)) {
        return { id: reqId, ok: false, status: -9, error: '检测到重放请求 id，拒绝执行' };
      }
      seenRequestIds.add(reqId);
      if (seenRequestIds.size > 8192) {
        const oldest = seenRequestIds.values().next().value;
        if (oldest !== undefined) seenRequestIds.delete(oldest);
      }
      if (request.action === '__ofsl_opfs_revoke__') {
        await shutdown();
        return { id: reqId, ok: true, status: 0, result: { revoked: true } };
      }
      try {
        const result = await handler(request, authority);
        return { id: reqId, ok: true, status: 0, result };
      } catch (error) {
        const status = typeof (error as { code?: unknown })?.code === 'number'
          ? (error as { code: number }).code
          : -1;
        return {
          id: reqId,
          ok: false,
          status,
          error: error instanceof Error ? error.message : String(error),
        };
      }
    },
    revoke,
    shutdown,
  };
}

function resolveDefaultAnchorUrl(): string {
  const scope = globalThis as { location?: { href?: string } };
  if (typeof scope.location?.href === 'string' && scope.location.href.length > 0) {
    try {
      return new URL(scope.location.href).href;
    } catch {
      // 非标准 location.href 回退到当前模块 URL。
    }
  }
  return import.meta.url;
}

function resolveAnchorUrl(baseUrl?: string | URL): string {
  if (baseUrl !== undefined) {
    return baseUrl instanceof URL ? baseUrl.href : new URL(baseUrl, resolveDefaultAnchorUrl()).href;
  }
  return resolveDefaultAnchorUrl();
}

function deriveOpfsUrlFromFilesystemAsset(input: string | URL, anchor: string): URL {
  const url = input instanceof URL ? new URL(input.href) : new URL(input, anchor);
  if (/\/ofsl_filesystem_opfs(?:\.wasm)?\.js$/u.test(url.pathname)) {
    return url;
  }
  if (url.pathname.endsWith('/ofsl_filesystem.wasm.js')) {
    url.pathname = `${url.pathname.slice(0, -'ofsl_filesystem.wasm.js'.length)}${BROWSER_OPFS_WASM_JS_FILENAME}`;
    return url;
  }
  if (url.pathname.endsWith('/ofsl_filesystem.js')) {
    url.pathname = `${url.pathname.slice(0, -'ofsl_filesystem.js'.length)}${BROWSER_OPFS_WASM_BINARY_UNIT}.js`;
    return url;
  }
  if (url.pathname.endsWith('/ofsl_filesystem.wasm')) {
    url.pathname = `${url.pathname.slice(0, -'ofsl_filesystem.wasm'.length)}${BROWSER_OPFS_WASM_JS_FILENAME}`;
    return url;
  }
  if (url.pathname.endsWith('/ofsl_filesystem_opfs.wasm')) {
    url.pathname = `${url.pathname.slice(0, -'ofsl_filesystem_opfs.wasm'.length)}${BROWSER_OPFS_WASM_JS_FILENAME}`;
    return url;
  }
  if (url.pathname.endsWith('/wasm/')) {
    url.pathname = `${url.pathname}${BROWSER_OPFS_WASM_JS_FILENAME}`;
    return url;
  }
  if (url.pathname.endsWith('/wasm')) {
    url.pathname = `${url.pathname}/${BROWSER_OPFS_WASM_JS_FILENAME}`;
    return url;
  }
  const dirPath = url.pathname.endsWith('/') ? url.pathname : `${url.pathname}/`;
  url.pathname = `${dirPath}wasm/${BROWSER_OPFS_WASM_JS_FILENAME}`;
  return url;
}

function resolveSiblingFilesystemOpfsUrl(runtimeModuleUrl: string): URL | null {
  try {
    const current = new URL(runtimeModuleUrl);
    // 在正式交付槽 openfsn_modules/openfsn/ofsl-runtime/js/... 或 node_modules/@openfsn/ofsl-runtime/js/...
    // 布局中，自动定位同槽兄弟包 @openfsn/ofsl-filesystem 内的独立 OPFS WASM 变体。
    if (current.pathname.includes('/packages/ofsl-runtime/')) return null;
    const replaced = current.pathname.replace(
      /\/ofsl-runtime\/(?:js|dist)\/[^/]+$/u,
      `/ofsl-filesystem/wasm/${BROWSER_OPFS_WASM_JS_FILENAME}`,
    );
    if (replaced === current.pathname) return null;
    const candidate = new URL(current.href);
    candidate.pathname = replaced;
    candidate.search = '';
    candidate.hash = '';
    return candidate;
  } catch {
    return null;
  }
}

/**
 * 解析独立 Browser OPFS WASM 变体（ofsl_filesystem_opfs.wasm.js）URL 与可选资产身份。
 * 优先级：显式 moduleUrl > assetResolver > filesystemPackageUrl > configureOfslRuntime 配置 > 同槽兄弟包自动定位。
 * 普通页面调用 @openfsn/ofsl-filesystem 不经过本入口，始终继续加载非 pthread 默认产物。
 */
export function resolveBrowserOpfsWasmAsset(
  options: BrowserOpfsWasmResolutionOptions = {},
): BrowserOpfsWasmAssetResolution {
  if (options !== null && typeof options !== 'object') {
    throw new TypeError('resolveBrowserOpfsWasmAsset 参数必须是对象');
  }
  const anchor = resolveAnchorUrl(options.baseUrl);
  if (options.moduleUrl !== undefined) {
    const explicit = options.moduleUrl instanceof URL
      ? new URL(options.moduleUrl.href)
      : new URL(options.moduleUrl, anchor);
    return { moduleUrl: explicit, binaryUnit: BROWSER_OPFS_WASM_BINARY_UNIT };
  }
  if (options.assetResolver !== undefined) {
    const resolver = options.assetResolver;
    const assetOptions = options.assetBaseURL !== undefined ? { assetBaseURL: options.assetBaseURL } : undefined;
    if (typeof resolver.resolveOpfsWasmAsset === 'function') {
      const resolved = resolver.resolveOpfsWasmAsset(assetOptions);
      return {
        moduleUrl: new URL(resolved.moduleUrl.href),
        binaryUnit: BROWSER_OPFS_WASM_BINARY_UNIT,
        ...(resolved.assetIdentity ? { assetIdentity: resolved.assetIdentity } : {}),
      };
    }
    const resolved = resolver.resolveWasmAsset('filesystem_io', {
      ...(assetOptions ?? {}),
      variant: 'opfs',
    });
    const derivedUrl = deriveOpfsUrlFromFilesystemAsset(resolved.moduleUrl, anchor);
    const matchesOpfsIdentity = resolved.assetIdentity?.binaryUnit === BROWSER_OPFS_WASM_BINARY_UNIT;
    return {
      moduleUrl: derivedUrl,
      binaryUnit: BROWSER_OPFS_WASM_BINARY_UNIT,
      ...(matchesOpfsIdentity && resolved.assetIdentity ? { assetIdentity: resolved.assetIdentity } : {}),
    };
  }
  if (options.filesystemPackageUrl !== undefined) {
    return {
      moduleUrl: deriveOpfsUrlFromFilesystemAsset(options.filesystemPackageUrl, anchor),
      binaryUnit: BROWSER_OPFS_WASM_BINARY_UNIT,
    };
  }
  const configuredOpfs = getConfiguredModuleUrl(BROWSER_OPFS_WASM_BINARY_UNIT);
  if (configuredOpfs !== undefined) {
    const url = configuredOpfs instanceof URL ? new URL(configuredOpfs.href) : new URL(configuredOpfs, anchor);
    return { moduleUrl: url, binaryUnit: BROWSER_OPFS_WASM_BINARY_UNIT };
  }
  const configuredFilesystem = getConfiguredModuleUrl('filesystem_io') ?? getConfiguredModuleUrl('ofsl_filesystem');
  if (configuredFilesystem !== undefined) {
    return {
      moduleUrl: deriveOpfsUrlFromFilesystemAsset(configuredFilesystem, anchor),
      binaryUnit: BROWSER_OPFS_WASM_BINARY_UNIT,
    };
  }
  const siblingUrl = options.baseUrl === undefined ? resolveSiblingFilesystemOpfsUrl(import.meta.url) : null;
  if (siblingUrl !== null) {
    return { moduleUrl: siblingUrl, binaryUnit: BROWSER_OPFS_WASM_BINARY_UNIT };
  }
  return {
    moduleUrl: new URL(`./wasm/${BROWSER_OPFS_WASM_JS_FILENAME}`, anchor),
    binaryUnit: BROWSER_OPFS_WASM_BINARY_UNIT,
  };
}

/** 解析独立 Browser OPFS WASM 变体 glue URL 的便捷封装。 */
export function resolveBrowserOpfsWasmUrl(options: BrowserOpfsWasmResolutionOptions = {}): URL {
  return resolveBrowserOpfsWasmAsset(options).moduleUrl;
}

/**
 * 加载独立 Browser OPFS WASM 变体（binaryUnit="ofsl_filesystem_opfs"）。
 * 与默认非 pthread ofsl_filesystem 实例严格分键缓存，互不干扰。
 */
export async function loadBrowserOpfsWasm(
  options: LoadBrowserOpfsWasmOptions = {},
): Promise<OfslWasmModule> {
  if (options !== null && typeof options !== 'object') {
    throw new TypeError('loadBrowserOpfsWasm 参数必须是对象');
  }
  if (options.instance !== undefined || options.moduleFactory !== undefined) {
    return loadOfslWasm('filesystem_io', {
      binaryUnit: BROWSER_OPFS_WASM_BINARY_UNIT,
      ...(options.instance !== undefined ? { instance: options.instance } : {}),
      ...(options.moduleFactory !== undefined ? { moduleFactory: options.moduleFactory } : {}),
      ...(options.noCache !== undefined ? { noCache: options.noCache } : {}),
    });
  }
  const resolved = resolveBrowserOpfsWasmAsset(options);
  const assetIdentity = options.assetIdentity ?? resolved.assetIdentity;
  return loadOfslWasm('filesystem_io', {
    binaryUnit: BROWSER_OPFS_WASM_BINARY_UNIT,
    moduleUrl: resolved.moduleUrl,
    ...(assetIdentity !== undefined ? { assetIdentity } : {}),
    ...(options.noCache !== undefined ? { noCache: options.noCache } : {}),
  });
}

/**
 * 在独立 Broker Dedicated Worker 内一站式装配 OPFS 持久文件系统宿主：
 * 1. 先执行隔离 Dedicated Worker 与身份边界预检（非隔离环境 fail-closed，避免无效加载 pthread WASM）；
 * 2. 若未传入现成 wasm，自动优先解析并加载打包后的 @openfsn/ofsl-filesystem 包内 ofsl_filesystem_opfs.wasm.js；
 * 3. 绑定生命周期桥接并创建受管 OPFS 权威宿主。
 */
export async function openBrowserOpfsBrokerHost(
  options: OpenBrowserOpfsBrokerHostOptions,
): Promise<BrowserOpfsBrokerHost> {
  if (!options || typeof options !== 'object') {
    throw new TypeError('openBrowserOpfsBrokerHost 需要对象参数');
  }
  const brokerOrigin = validateOriginFormat(options.brokerOrigin, 'brokerOrigin');
  const guestOrigin = validateOriginFormat(options.guestOrigin, 'guestOrigin');
  if (options.isolatedBrokerOrigin !== true) {
    throw new Error('browser-opfs-fs-v1 要求显式传入 isolatedBrokerOrigin: true');
  }
  if (guestOrigin === brokerOrigin) {
    throw new Error('RFC-0049 禁止同源 Worker 冒充隔离 Broker（guestOrigin 不得等于 brokerOrigin）');
  }
  assertNonEmptyString(options.authorityInstanceId, 'authorityInstanceId');
  validatePrincipalIdentity(options.principalIdentity);
  assertOpfsDedicatedWorkerContext(brokerOrigin, guestOrigin, true);

  const wasm = options.wasm ?? await loadBrowserOpfsWasm(options.wasmOptions);
  return createBrowserOpfsBrokerHost({
    ...options,
    wasm,
  });
}

/**
 * 在 Window 页面或 Broker 宿主框架侧创建纯异步 OPFS Worker 通信桥。
 * 所有跨线程调用均为异步 Promise，严禁在 Window 主线程执行同步阻塞等待或直接调用 OPFS API。
 */
export function createBrowserOpfsWorkerBridge(
  options: BrowserOpfsWorkerBridgeOptions,
): BrowserOpfsWorkerBridge {
  if (!options || typeof options !== 'object' || !options.worker) {
    throw new TypeError('createBrowserOpfsWorkerBridge 需要有效的 worker 端点');
  }
  const brokerOrigin = validateOriginFormat(options.brokerOrigin, 'brokerOrigin');
  assertNonEmptyString(options.epochId, 'epochId');
  const epochId = options.epochId.trim();
  const callerOrigin = options.callerOrigin
    ? validateOriginFormat(options.callerOrigin, 'callerOrigin')
    : undefined;
  const timeoutMs = options.requestTimeoutMs ?? 30_000;
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs <= 0) {
    throw new RangeError('requestTimeoutMs 必须是正安全整数');
  }

  const { worker } = options;
  let seq = 0;
  let disposed = false;
  const pending = new Map<string, {
    resolve: (value: unknown) => void;
    reject: (reason: Error) => void;
    timer: ReturnType<typeof setTimeout>;
  }>();

  const rejectAll = (reason: Error): void => {
    for (const [id, entry] of pending) {
      clearTimeout(entry.timer);
      pending.delete(id);
      entry.reject(reason);
    }
  };

  const onMessage = (event: unknown): void => {
    const data = (event as { data?: BrowserOpfsRpcResponse } | null)?.data;
    if (!data || typeof data !== 'object' || typeof data.id !== 'string') return;
    const entry = pending.get(data.id);
    if (!entry) return;
    pending.delete(data.id);
    clearTimeout(entry.timer);
    if (data.ok) {
      entry.resolve(data.result);
      return;
    }
    const err = new Error(data.error ?? `OPFS Worker RPC 失败（status=${String(data.status)}）`) as Error & {
      code?: number;
    };
    if (typeof data.status === 'number') err.code = data.status;
    entry.reject(err);
  };

  const detachListeners = (): void => {
    worker.removeEventListener('message', onMessage);
    worker.removeEventListener('error', onError);
    worker.removeEventListener('messageerror', onError);
  };

  const onError = (event: unknown): void => {
    const message = (event as { message?: string } | null)?.message ?? 'Broker Worker 发生异常';
    disposed = true;
    detachListeners();
    rejectAll(new Error(message));
  };

  worker.addEventListener('message', onMessage);
  worker.addEventListener('error', onError);
  worker.addEventListener('messageerror', onError);

  const invoke = <T = unknown>(action: string, payload?: Record<string, unknown>): Promise<T> => {
    if (disposed) {
      return Promise.reject(Object.assign(new Error('OPFS Worker 桥接已关闭'), { code: -9 }));
    }
    if (typeof action !== 'string' || action.trim().length === 0) {
      return Promise.reject(new TypeError('action 必须是非空字符串'));
    }
    const id = `${epochId}:${String(++seq)}`;
    const request: BrowserOpfsRpcRequest = {
      id,
      epochId,
      ...(callerOrigin ? { callerOrigin } : {}),
      action,
      ...(payload ? { payload } : {}),
    };
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(Object.assign(new Error(`OPFS Worker RPC 超时：${action}`), { code: -7 }));
      }, timeoutMs);
      pending.set(id, {
        resolve: resolve as (value: unknown) => void,
        reject,
        timer,
      });
      try {
        worker.postMessage(request);
      } catch (error) {
        pending.delete(id);
        clearTimeout(timer);
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
  };

  const dispose = (disposeOptions?: { readonly terminateWorker?: boolean }): void => {
    if (disposed) return;
    disposed = true;
    detachListeners();
    rejectAll(Object.assign(new Error('OPFS Worker 桥接已销毁'), { code: -9 }));
    if (disposeOptions?.terminateWorker === true && typeof worker.terminate === 'function') {
      worker.terminate();
    }
  };

  return {
    brokerOrigin,
    epochId,
    get disposed() { return disposed; },
    invoke,
    async revokeEpoch(): Promise<void> {
      if (disposed) return;
      try {
        await invoke('__ofsl_opfs_revoke__');
      } finally {
        dispose({ terminateWorker: false });
      }
    },
    dispose,
  };
}
