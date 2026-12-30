// @openfsn/ofsl-runtime 公共类型定义（由 index.ts 统一导出，保持单文件 < 40 KB）。

import type {
  NetworkServerRouteDiagnostic,
} from './network-provider.js';
import type { OfslWasmAssetIdentity } from './wasmAssetIdentity.js';
import type { MemoryArena, OfslContext, OfslWasmModule } from './index.js';

/** 资源句柄：64 位指针在超出安全整数范围时以 bigint 表示，否则为 number。 */
export type OfslHandle = number | bigint;
/** WASM C ABI scalar 实参；bool 在边界上归一为 0/1。 */
export type OfslWasmScalar = number | bigint | boolean;
/** 无句柄 C ABI 调用实参；Uint8Array 会按 pointer + uint64 length 展开。 */
export type OfslWasmCallInput = OfslWasmScalar | Uint8Array | OfslContext;
/** 通用无句柄调用支持的标量、字节与资源返回载体。 */
export type OfslWasmResultKind =
  | 'void'
  | 'bool'
  | 'int8'
  | 'uint8'
  | 'int16'
  | 'uint16'
  | 'int32'
  | 'uint32'
  | 'int64'
  | 'uint64'
  | 'float32'
  | 'float64'
  | 'scalar'
  | 'bytes'
  | 'string'
  | 'utf8_json'
  | 'resource'
  | 'optional'
  | 'struct';

/** 显式 scalar out 参数；name 缺省时运行时使用 outputN。 */
export interface OfslWasmScalarOutput {
  name?: string;
  kind?: OfslWasmResultKind;
  resultKind?: OfslWasmResultKind;
  type?: OfslWasmResultKind;
  width?: 8 | 16 | 32 | 64;
  scalarWidth?: 1 | 2 | 4 | 8;
  signed?: boolean;
}

/** 无句柄调用结果描述；utf8_json 只返回原始 UTF-8 carrier，不在 runtime 解析。 */
export interface OfslWasmCallOptions {
  /** 仅 managed resource return 的固定32字节 companion，与 handle 在同一次调用发布。 */
  companion?: { name: 'companion'; byteLength: 32 };
  kind?: OfslWasmResultKind;
  resultKind?: OfslWasmResultKind;
  item?: OfslWasmResultKind;
  value?: OfslWasmResultKind;
  optional?: boolean;
  /** 调用成功后，将指定 Uint8Array 入参的 WASM 内容复制回 caller buffer。 */
  copyBackInputs?: number | readonly number[];
  outputs?: OfslWasmScalarOutput[];
  explicitOutParams?: OfslWasmScalarOutput[];
  width?: 8 | 16 | 32 | 64;
  scalarWidth?: 1 | 2 | 4 | 8;
  signed?: boolean;
}

/** deferred request_take 的混合 carrier：scope 是 token，requestBytes 是 Core 生成的原始请求字节。 */
export interface OfslDeferredRequestTakeResult {
  readonly scope: {
    readonly ownerToken: bigint;
    readonly generation: bigint;
    readonly requestToken: bigint;
    readonly causalToken: bigint;
  };
  readonly requestBytes: Uint8Array;
}

export type OfslDeferredDispatcher = (
  requestBytes: Uint8Array,
  scope: OfslDeferredRequestTakeResult['scope'],
) => Uint8Array | { output: Uint8Array; status?: number } | Promise<Uint8Array | { output: Uint8Array; status?: number }>;

export type OfslWasmCallResult =
  | { readonly handle: OfslHandle; readonly companion: Uint8Array }
  | undefined
  | null
  | boolean
  | number
  | bigint
  | string
  | Uint8Array
  | Record<string, boolean | number | bigint>;

/** 权限输入：显式 scope 数组、canonical JSON 文本或其 UTF-8 字节。 */
export type OfslPermissionInput = readonly string[] | string | Uint8Array;

/** v2 通用 JSON 值；跨 ABI 统一使用 canonical UTF-8 JSON bytes。 */
export type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };

/** loadOfslWasm 选项：定制 .wasm 资源 URL、二进制共享单元、模块工厂、现成实例或禁用缓存。 */
export interface LoadOfslWasmOptions {
  moduleUrl?: string | URL;
  defaultModuleUrl?: string | URL;
  binaryUnit?: string;
  assetIdentity?: OfslWasmAssetIdentity;
  moduleFactory?: (options?: Record<string, unknown>) => unknown | Promise<unknown>;
  instance?: unknown;
  noCache?: boolean;
}

/** configureOfslRuntime 选项：注入「模块名 → URL」映射、模块工厂或自定义 URL 解析器。 */
export interface ConfigureOfslRuntimeOptions {
  assetIdentities?: Record<string, OfslWasmAssetIdentity | null>;
  moduleUrls?: Record<string, string | URL>;
  moduleFactories?: Record<string, (options?: Record<string, unknown>) => unknown | Promise<unknown>>;
  resolveModuleUrl?: (moduleName: string) => string | URL;
}

/** 标准 Web HTTP Provider 的宿主注入项；未提供时使用全局 Fetch API。 */
export interface BrowserNetworkHttpModuleFactoryOptions {
  fetch?: typeof globalThis.fetch;
}

/** 标准 Web WebSocket Provider 的宿主注入项；未提供时使用全局 WebSocket API。 */
export interface BrowserNetworkWebSocketModuleFactoryOptions {
  WebSocket?: typeof globalThis.WebSocket;
}

/** Standard Web Server 通过受管 Gateway 建立远端 listener。 */
export interface BrowserNetworkServerModuleFactoryOptions {
  WebSocket?: typeof globalThis.WebSocket;
  gatewayUrl: string;
  protocolVersion?: string;
  token?: string;
  tokenProvider?: () => string | Promise<string>;
}

export interface WasmMemoryCarrier {
  readonly moduleName: string;
  readonly ptrSize?: number;
  readonly pointerWidth?: number;
  readonly heapU8: Uint8Array;
  readonly dataView: DataView;
  getExport(name: string): (...args: unknown[]) => unknown;
  toError(moduleName: string, status: number): Error;
}

export type WasmCallCallback<T> = (mem: MemoryArena) => T;
export type WasmModuleExportFn = (...args: unknown[]) => unknown;

export interface RawWasmInstanceLike {
  exports?: Record<string, unknown> & { memory?: WebAssembly.Memory | { buffer: ArrayBufferLike } };
  instance?: RawWasmInstanceLike;
  HEAPU8?: Uint8Array;
  memory?: WebAssembly.Memory | { buffer: ArrayBufferLike };
  ptrSize?: number;
  pointerWidth?: number;
  MEMORY64?: boolean;
  wasmMemory64?: boolean;
  addFunction?: (fn: (...args: unknown[]) => unknown, signature: string) => number;
  removeFunction?: (ptr: number) => void;
  sqlite3?: {
    asyncPostInit?: () => Promise<void>;
    capi?: {
      sqlite3_vfs_find?: (name: string) => unknown;
    };
  };
  ofslDatabaseWorkerLifecycle?: {
    bound: boolean;
    suspended: boolean;
    subscribe?: (listener: () => void) => () => void;
  };
  [key: string]: unknown;
}

export type { NetworkServerRouteDiagnostic, OfslWasmModule };
