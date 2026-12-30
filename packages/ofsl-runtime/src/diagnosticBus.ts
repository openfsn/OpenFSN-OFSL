// Web @openfsn/ofsl-runtime 多实例粘性诊断总线聚合器（守 H3/P9：每 .wasm 实例独立总线，宿主侧聚合）。

import {
  MemoryArena,
  normalizeHeapOffset,
  nullPointerFor,
  toU64Arg,
} from './memoryArena.js';
import {
  OFSN_ERR_BUFFER_TOO_SMALL,
  OFSN_OK,
  callInArena,
} from './wasmCallMarshaling.js';
import { parseStrictJson } from './strictJson.js';
import type { WasmMemoryCarrier, WasmModuleExportFn } from './runtimeTypes.js';

export const OFSN_DEBUG_MODE_PROD_SILENT = 0 as const;
export const OFSN_DEBUG_MODE_DIAGNOSTIC = 1 as const;
export const OFSN_DEBUG_MODE_VERBOSE = 2 as const;

export const OFSN_DEBUG_FLAG_CONSOLE_STDOUT = 1 << 0;
export const OFSN_DEBUG_FLAG_FAULT_RING = 1 << 1;
export const OFSN_DEBUG_FLAG_STDERR_DIAGNOSTICS = 1 << 2;
const ALLOWED_DEBUG_FLAGS = OFSN_DEBUG_FLAG_CONSOLE_STDOUT
  | OFSN_DEBUG_FLAG_FAULT_RING
  | OFSN_DEBUG_FLAG_STDERR_DIAGNOSTICS;

export type OfslDiagnosticMode = 0 | 1 | 2;
export type OfslDiagnosticLevel = 0 | 1 | 2 | 3 | 4 | 5;
export type OfslDiagnosticFaultKind = 'none' | 'exception' | 'assert' | 'runtime' | 'audit';

export interface OfslDiagnosticBusConfig {
  readonly mode: OfslDiagnosticMode;
  readonly consoleStdoutEnabled: boolean;
  readonly minLevel: OfslDiagnosticLevel;
  readonly flags: number;
}

export interface OfslDiagnosticFaultRecord {
  readonly sequence: number;
  readonly timestampNs: number;
  readonly status: number;
  readonly level: number;
  readonly kind: OfslDiagnosticFaultKind | string;
  readonly summary: string;
  readonly file: string;
  readonly line: number;
  readonly function: string;
}

export interface OfslDiagnosticInstanceSnapshot {
  readonly schemaVersion: number;
  readonly mode: number;
  readonly consoleStdoutEnabled: boolean;
  readonly capacity: number;
  readonly count: number;
  readonly dropped: number;
  readonly nextSequence: number;
  readonly faults: readonly OfslDiagnosticFaultRecord[];
}

export interface OfslTaggedDiagnosticFault extends OfslDiagnosticFaultRecord {
  readonly instanceId: string;
  readonly moduleName: string;
  readonly retained: boolean;
}

export interface OfslDiagnosticInstanceReport {
  readonly instanceId: string;
  readonly moduleName: string;
  readonly retained: boolean;
  readonly count: number;
  readonly dropped: number;
  readonly nextSequence: number;
  readonly error?: string;
}

export interface OfslAggregatedDiagnosticSnapshot {
  readonly schemaVersion: 1;
  readonly config: OfslDiagnosticBusConfig;
  readonly instanceCount: number;
  readonly activeInstanceCount: number;
  readonly retainedInstanceCount: number;
  readonly totalFaults: number;
  readonly totalDropped: number;
  readonly instances: readonly OfslDiagnosticInstanceReport[];
  readonly faults: readonly OfslTaggedDiagnosticFault[];
}

export type OfslDiagnosticSinkFn = (level: number, message: string) => void;

export interface OfslDiagnosticInstanceHook {
  readonly instanceId?: string;
  readonly moduleName: string;
  readonly stickyRetainOnUnregister?: boolean;
  readFaults(): OfslDiagnosticInstanceSnapshot | string | Uint8Array;
  configure?(config: OfslDiagnosticBusConfig): void;
  setSink?(sink: OfslDiagnosticSinkFn | null): void;
}

export interface RegisterDiagnosticInstanceOptions {
  readonly instanceId?: string;
  readonly stickyRetainOnUnregister?: boolean;
}

export interface UnregisterDiagnosticInstanceOptions {
  readonly preserveFaults?: boolean;
}

export interface ConfigureDiagnosticBusOptions {
  readonly mode?: OfslDiagnosticMode;
  readonly consoleStdoutEnabled?: boolean;
  readonly minLevel?: OfslDiagnosticLevel;
  readonly flags?: number;
  readonly sink?: OfslDiagnosticSinkFn | null;
}

interface RegisteredEntry {
  readonly instanceId: string;
  readonly moduleName: string;
  readonly stickyRetainOnUnregister: boolean;
  readonly readFaults: () => OfslDiagnosticInstanceSnapshot | string | Uint8Array;
  readonly configure?: (config: OfslDiagnosticBusConfig) => void;
  readonly setSink?: (sink: OfslDiagnosticSinkFn | null) => void;
}

interface RetainedEntry {
  readonly instanceId: string;
  readonly moduleName: string;
  readonly snapshot: OfslDiagnosticInstanceSnapshot;
}

const DEFAULT_BUS_CONFIG: OfslDiagnosticBusConfig = Object.freeze({
  mode: OFSN_DEBUG_MODE_PROD_SILENT,
  consoleStdoutEnabled: true,
  minLevel: 3,
  flags: OFSN_DEBUG_FLAG_CONSOLE_STDOUT | OFSN_DEBUG_FLAG_FAULT_RING,
});

const textDecoder = new TextDecoder();
let nextSyntheticInstanceId = 1;
let stickyConfig: OfslDiagnosticBusConfig = { ...DEFAULT_BUS_CONFIG };
let stickySink: OfslDiagnosticSinkFn | null = null;
const registeredInstances = new Map<string, RegisteredEntry>();
const retainedInstances = new Map<string, RetainedEntry>();
const MAX_RETAINED_INSTANCES = 64;

function normalizeMode(mode: unknown, fallback: OfslDiagnosticMode): OfslDiagnosticMode {
  if (mode === 0 || mode === 1 || mode === 2) return mode;
  throw new RangeError(`无效的诊断模式: ${String(mode)}`);
}

function normalizeLevel(level: unknown, fallback: OfslDiagnosticLevel): OfslDiagnosticLevel {
  if (typeof level === 'number' && Number.isInteger(level) && level >= 0 && level <= 5) {
    return level as OfslDiagnosticLevel;
  }
  if (level === undefined) return fallback;
  throw new RangeError(`无效的诊断级别: ${String(level)}`);
}

function isWasmCarrier(value: unknown): value is WasmMemoryCarrier {
  return typeof value === 'object'
    && value !== null
    && typeof (value as WasmMemoryCarrier).moduleName === 'string'
    && typeof (value as WasmMemoryCarrier).getExport === 'function';
}

function tryCaptureExport(wasm: WasmMemoryCarrier, name: string): WasmModuleExportFn | null {
  try {
    return wasm.getExport(name);
  } catch {
    return null;
  }
}

function readWasmFaultsTwoPhase(wasm: WasmMemoryCarrier, readFn: WasmModuleExportFn): OfslDiagnosticInstanceSnapshot {
  return callInArena(wasm, (mem: MemoryArena) => {
    const outLenPtr = mem.alloc(8);
    let status = Number(readFn(nullPointerFor(wasm), toU64Arg(0), outLenPtr));
    if (status !== OFSN_OK && status !== OFSN_ERR_BUFFER_TOO_SMALL) {
      throw wasm.toError(wasm.moduleName, status);
    }
    let required = mem.readU64AsSafeNumber(outLenPtr);
    let outPtr = mem.alloc(required === 0 ? 1 : required);
    status = Number(readFn(outPtr, toU64Arg(required), outLenPtr));
    if (status === OFSN_ERR_BUFFER_TOO_SMALL) {
      mem.free(outPtr);
      required = mem.readU64AsSafeNumber(outLenPtr);
      outPtr = mem.alloc(required === 0 ? 1 : required);
      status = Number(readFn(outPtr, toU64Arg(required), outLenPtr));
    }
    if (status !== OFSN_OK) {
      throw wasm.toError(wasm.moduleName, status);
    }
    const bytes = mem.read(outPtr, mem.readU64AsSafeNumber(outLenPtr));
    return normalizeSnapshot(bytes);
  });
}

function pushConfigToWasm(wasm: WasmMemoryCarrier, config: OfslDiagnosticBusConfig): void {
  const configureFn = tryCaptureExport(wasm, 'ofsn_debug_configure');
  if (!configureFn) return;
  callInArena(wasm, (mem: MemoryArena) => {
    // 对应 C ABI struct ofsn_debug_config (5 * uint32/int32 = 20 bytes)。
    const ptr = mem.alloc(20);
    const offset = normalizeHeapOffset(wasm, ptr, 20, 'ofsn_debug_config_t');
    const view = wasm.dataView;
    view.setUint32(offset + 0, 20, true);
    view.setUint32(offset + 4, config.mode, true);
    view.setInt32(offset + 8, config.consoleStdoutEnabled ? 1 : 0, true);
    view.setUint32(offset + 12, config.minLevel, true);
    view.setUint32(offset + 16, config.flags, true);
    const status = Number(configureFn(ptr));
    if (status !== OFSN_OK) {
      throw wasm.toError(wasm.moduleName, status);
    }
  });
}

function normalizeSnapshot(raw: OfslDiagnosticInstanceSnapshot | string | Uint8Array): OfslDiagnosticInstanceSnapshot {
  let parsed: unknown = raw;
  if (raw instanceof Uint8Array || typeof raw === 'string') {
    parsed = parseStrictJson(raw, { label: 'diagnosticBus' });
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new TypeError('故障快照必须为对象');
  }
  const obj = parsed as Record<string, unknown>;
  const faultsRaw = Array.isArray(obj.faults) ? obj.faults : [];
  const faults: OfslDiagnosticFaultRecord[] = faultsRaw.map((entry) => {
    const item = (entry && typeof entry === 'object' ? entry : {}) as Record<string, unknown>;
    return {
      sequence: Number(item.sequence ?? 0),
      timestampNs: Number(item.timestampNs ?? 0),
      status: Number(item.status ?? 0),
      level: Number(item.level ?? 0),
      kind: String(item.kind ?? 'runtime'),
      summary: String(item.summary ?? ''),
      file: String(item.file ?? ''),
      line: Number(item.line ?? 0),
      function: String(item.function ?? ''),
    };
  });
  return {
    schemaVersion: Number(obj.schemaVersion ?? 1),
    mode: Number(obj.mode ?? 0),
    consoleStdoutEnabled: obj.consoleStdoutEnabled !== false,
    capacity: Number(obj.capacity ?? 64),
    count: Number(obj.count ?? faults.length),
    dropped: Number(obj.dropped ?? 0),
    nextSequence: Number(obj.nextSequence ?? 1),
    faults,
  };
}

function retainSnapshotLocked(entry: RegisteredEntry): void {
  try {
    const snapshot = normalizeSnapshot(entry.readFaults());
    if (snapshot.faults.length === 0 && snapshot.dropped === 0) return;
    if (retainedInstances.size >= MAX_RETAINED_INSTANCES) {
      const oldestKey = retainedInstances.keys().next().value;
      if (oldestKey !== undefined) retainedInstances.delete(oldestKey);
    }
    retainedInstances.set(entry.instanceId, {
      instanceId: entry.instanceId,
      moduleName: entry.moduleName,
      snapshot,
    });
  } catch {
    // 卸载阶段快照读取失败不得阻断实例清理。
  }
}

/** 读取当前粘性诊断总线配置。 */
export function getDiagnosticBusConfig(): OfslDiagnosticBusConfig {
  return { ...stickyConfig };
}

/** 配置并粘性同步到所有已注册及后续注册的 .wasm 实例诊断总线。 */
export function configureDiagnosticBus(options: ConfigureDiagnosticBusOptions = {}): OfslDiagnosticBusConfig {
  if (options === null || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('诊断总线配置必须为对象');
  }
  const nextMode = options.mode === undefined
    ? stickyConfig.mode
    : normalizeMode(options.mode, stickyConfig.mode);
  if (options.consoleStdoutEnabled !== undefined && typeof options.consoleStdoutEnabled !== 'boolean') {
    throw new TypeError(`无效的 consoleStdoutEnabled: ${String(options.consoleStdoutEnabled)}`);
  }
  const nextConsole = options.consoleStdoutEnabled === undefined
    ? stickyConfig.consoleStdoutEnabled
    : options.consoleStdoutEnabled;
  const nextMinLevel = normalizeLevel(options.minLevel, stickyConfig.minLevel);
  let nextFlags = stickyConfig.flags;
  if (options.flags !== undefined) {
    if (typeof options.flags !== 'number'
        || !Number.isInteger(options.flags)
        || options.flags < 0
        || (options.flags & ~ALLOWED_DEBUG_FLAGS) !== 0) {
      throw new RangeError(`无效的诊断标志位: ${String(options.flags)}`);
    }
    nextFlags = options.flags;
  }
  if (options.sink !== undefined && options.sink !== null && typeof options.sink !== 'function') {
    throw new TypeError('诊断 sink 必须为函数或 null');
  }

  // 所有参数均已校验通过，原子更新粘性配置后再同步各已注册实例。
  if (nextConsole) nextFlags |= OFSN_DEBUG_FLAG_CONSOLE_STDOUT;
  else nextFlags &= ~OFSN_DEBUG_FLAG_CONSOLE_STDOUT;

  stickyConfig = Object.freeze({
    mode: nextMode,
    consoleStdoutEnabled: nextConsole,
    minLevel: nextMinLevel,
    flags: nextFlags,
  });

  if (options.sink !== undefined) {
    stickySink = options.sink;
  }

  for (const entry of registeredInstances.values()) {
    entry.configure?.(stickyConfig);
    if (options.sink !== undefined) {
      entry.setSink?.(stickySink);
    }
  }
  return getDiagnosticBusConfig();
}

/** 注册单个 .wasm 实例或其故障读取钩子到粘性聚合器，返回注销函数。 */
export function registerDiagnosticInstance(
  hookOrWasm: OfslDiagnosticInstanceHook | WasmMemoryCarrier,
  options: RegisterDiagnosticInstanceOptions = {},
): () => void {
  const instanceId = options.instanceId
    ?? (!isWasmCarrier(hookOrWasm) && hookOrWasm.instanceId ? hookOrWasm.instanceId : undefined)
    ?? `${hookOrWasm.moduleName}#${nextSyntheticInstanceId++}`;
  const stickyRetain = options.stickyRetainOnUnregister
    ?? (!isWasmCarrier(hookOrWasm) ? (hookOrWasm.stickyRetainOnUnregister ?? true) : true);

  let entry: RegisteredEntry;
  if (isWasmCarrier(hookOrWasm)) {
    const readFn = tryCaptureExport(hookOrWasm, 'ofsn_debug_read_faults');
    if (!readFn) {
      throw new Error(`WASM 实例 ${hookOrWasm.moduleName} 未导出 ofsn_debug_read_faults`);
    }
    entry = {
      instanceId,
      moduleName: hookOrWasm.moduleName,
      stickyRetainOnUnregister: stickyRetain,
      readFaults: () => readWasmFaultsTwoPhase(hookOrWasm, readFn),
      configure: (cfg) => pushConfigToWasm(hookOrWasm, cfg),
    };
  } else {
    if (!hookOrWasm || typeof hookOrWasm.readFaults !== 'function' || typeof hookOrWasm.moduleName !== 'string') {
      throw new TypeError('无效的诊断实例钩子');
    }
    entry = {
      instanceId,
      moduleName: hookOrWasm.moduleName,
      stickyRetainOnUnregister: stickyRetain,
      readFaults: () => hookOrWasm.readFaults(),
      configure: hookOrWasm.configure ? (cfg) => hookOrWasm.configure!(cfg) : undefined,
      setSink: hookOrWasm.setSink ? (sink) => hookOrWasm.setSink!(sink) : undefined,
    };
  }

  registeredInstances.set(instanceId, entry);
  retainedInstances.delete(instanceId);
  entry.configure?.(stickyConfig);
  if (stickySink !== null) {
    entry.setSink?.(stickySink);
  }
  return () => {
    unregisterDiagnosticInstance(instanceId, { preserveFaults: entry.stickyRetainOnUnregister });
  };
}

/** 注销指定实例；默认按粘性策略保留卸载前最后一次非空故障快照。 */
export function unregisterDiagnosticInstance(
  instanceId: string,
  options: UnregisterDiagnosticInstanceOptions = {},
): boolean {
  const entry = registeredInstances.get(instanceId);
  if (!entry) return false;
  const preserve = options.preserveFaults ?? entry.stickyRetainOnUnregister;
  if (preserve) retainSnapshotLocked(entry);
  registeredInstances.delete(instanceId);
  return true;
}

/** 内部自动挂载：仅当 .wasm 导出 ofsn_debug_read_faults 时接入粘性总线，兼容无诊断导出夹具。 */
export function attachWasmDiagnosticInstance(wasm: WasmMemoryCarrier): () => void {
  if (!tryCaptureExport(wasm, 'ofsn_debug_read_faults')) {
    return () => {};
  }
  return registerDiagnosticInstance(wasm, { stickyRetainOnUnregister: true });
}

/** 聚合所有活跃与已保留 .wasm 实例的故障环快照并附带实例标签。 */
export function collectDiagnosticFaults(): OfslAggregatedDiagnosticSnapshot {
  const instances: OfslDiagnosticInstanceReport[] = [];
  const faults: OfslTaggedDiagnosticFault[] = [];
  let totalDropped = 0;

  const appendReport = (
    instanceId: string,
    moduleName: string,
    retained: boolean,
    snapshot: OfslDiagnosticInstanceSnapshot,
  ) => {
    totalDropped += snapshot.dropped;
    instances.push({
      instanceId,
      moduleName,
      retained,
      count: snapshot.faults.length,
      dropped: snapshot.dropped,
      nextSequence: snapshot.nextSequence,
    });
    for (const fault of snapshot.faults) {
      faults.push({
        ...fault,
        instanceId,
        moduleName,
        retained,
      });
    }
  };

  for (const entry of registeredInstances.values()) {
    try {
      const snapshot = normalizeSnapshot(entry.readFaults());
      appendReport(entry.instanceId, entry.moduleName, false, snapshot);
    } catch (error) {
      instances.push({
        instanceId: entry.instanceId,
        moduleName: entry.moduleName,
        retained: false,
        count: 0,
        dropped: 0,
        nextSequence: 0,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  for (const entry of retainedInstances.values()) {
    appendReport(entry.instanceId, entry.moduleName, true, entry.snapshot);
  }

  faults.sort((left, right) => (
    left.timestampNs - right.timestampNs
    || left.instanceId.localeCompare(right.instanceId)
    || left.sequence - right.sequence
  ));

  return {
    schemaVersion: 1,
    config: getDiagnosticBusConfig(),
    instanceCount: instances.length,
    activeInstanceCount: registeredInstances.size,
    retainedInstanceCount: retainedInstances.size,
    totalFaults: faults.length,
    totalDropped,
    instances,
    faults,
  };
}

/** 重置 Web 粘性诊断总线状态（仅用于测试隔离）。 */
export function resetDiagnosticBus(): void {
  registeredInstances.clear();
  retainedInstances.clear();
  stickyConfig = { ...DEFAULT_BUS_CONFIG };
  stickySink = null;
}
