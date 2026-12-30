// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave1-binary-unit-model
// @openfsn/ofsl-runtime 核心门面：承载 OFSLError、OfslContext、OfslWasmModule 与 loadOfslWasm。

import { createValidatedContextInput, getValidatedContextInputHandle, isValidatedContextInput } from './contextInput.js';
import { getBrowserNetworkAdapter } from './browserNetworkPermissions.js';
import { createNetworkServerRouteDiagnostic, type NetworkServerRouteDiagnostic } from './network-provider.js';
import { createDatabaseWebLocks, isDatabaseWebLockOperation, type DatabaseWebLocksAdapter } from './databaseWebLocks.js';
import { runDeferred, type DeferredRuntimeWasmTarget } from './deferredRuntime.js';
import { ResourceOwner } from './resourceOwner.js';
import { evictWasmModule, loadWasmModule } from './moduleLoading.js';
import { attachWasmDiagnosticInstance } from './diagnosticBus.js';
import { parseExpectedCAbi, type OfslWasmAssetIdentity } from './wasmAssetIdentity.js';
import { normalizeResultSpec } from './resultDescriptor.js';
import { OFSL_SECURITY_LIMITS } from './securityLimits.js';
import { parseStrictJson } from './strictJson.js';
import {
  MemoryArena,
  addPointerOffset,
  isZeroPointer,
  normalizeHeapOffset,
  normalizePointerValue,
  normalizeSize,
  nullPointerFor,
  pointerSizeFor,
  toU64Arg,
} from './memoryArena.js';
import {
  OFSN_ERR_BUFFER_TOO_SMALL,
  OFSN_OK,
  callInArena,
  captureWasmFunction,
  copyBackCallInputs,
  detectPtrSize,
  invokeNoHandleResult,
  marshalCallInputs,
  normalizeCopyBackInputs,
  normalizeInstance,
  normalizePermissionPayload,
  normalizeScalarArgument,
  readPresentBit,
  validateCallInputs,
  validateScalarInputs,
} from './wasmCallMarshaling.js';
import type {
  LoadOfslWasmOptions,
  OfslDeferredDispatcher,
  OfslDeferredRequestTakeResult,
  OfslHandle,
  OfslPermissionInput,
  OfslWasmCallInput,
  OfslWasmCallOptions,
  OfslWasmCallResult,
  OfslWasmResultKind,
  OfslWasmScalar,
  RawWasmInstanceLike,
  WasmCallCallback,
  WasmModuleExportFn,
} from './runtimeTypes.js';

interface ModulePrivateState {
  wasm: OfslWasmModule;
  moduleName: string;
  binaryUnit: string;
  databaseWebLocks: DatabaseWebLocksAdapter | null;
  contextDestroy: WasmModuleExportFn | undefined;
  verifiedDestroy: WasmModuleExportFn | undefined;
  owner?: ResourceOwner;
  assetProof?: string;
}

interface ContextState {
  wasm: OfslWasmModule;
  moduleName: string;
  handle: OfslHandle | null;
  destroyContext: (handle: OfslHandle) => unknown | Promise<unknown>;
  destroyPromise?: Promise<void> | null;
}

const BINARY_UNIT_PATTERN = /^[a-z][a-z0-9_]{0,63}$/;
const modulePrivateStates = new WeakMap<object, ModulePrivateState>();
const contextStates = new WeakMap<object, ContextState>();
const contextConstructorToken = Symbol('ofsl.context.constructor');

/** OFSL 跨语言错误：承载 ofsn_status_t 的数值码、符号名与所属模块名。 */
export class OFSLError extends Error {
  readonly module: string;
  readonly code: number;
  declare readonly route?: NetworkServerRouteDiagnostic;

  constructor(
    moduleName: string,
    code: number,
    name: string,
    message: string,
    route: NetworkServerRouteDiagnostic | undefined = undefined,
  ) {
    super(message);
    this.name = name;
    this.module = moduleName;
    this.code = Number(code);
    if (route !== undefined) {
      Object.defineProperty(this, 'route', {
        value: createNetworkServerRouteDiagnostic(route),
        enumerable: true,
        writable: false,
        configurable: false,
      });
    }
  }
}

/** 绑定到单个 WASM 实例的权限上下文；destroy 后不得复用。 */
export class OfslContext {
  constructor(
    token: symbol,
    wasm: OfslWasmModule,
    handle: OfslHandle,
    destroyContext: (handle: OfslHandle) => unknown | Promise<unknown>,
  ) {
    if (token !== contextConstructorToken) {
      throw new TypeError('OfslContext 实例必须由 OfslWasmModule 创建');
    }
    contextStates.set(this, { wasm, moduleName: wasm.moduleName, handle, destroyContext });
  }

  get wasm(): OfslWasmModule {
    return getContextState(this).wasm;
  }

  get moduleName(): string {
    return getContextState(this).moduleName;
  }

  async destroy(): Promise<void> {
    const state = getContextState(this);
    if (state.handle === null) return;
    if (state.destroyPromise) return state.destroyPromise;

    const handle = state.handle;
    const destroyPromise = Promise.resolve().then(async () => {
      modulePrivateStates.get(state.wasm)?.databaseWebLocks?.abortContext(state);
      const status = Number(await state.destroyContext(handle));
      if (status !== OFSN_OK) {
        throw state.wasm.toError(state.moduleName, status);
      }
      state.handle = null;
    });
    state.destroyPromise = destroyPromise;
    try {
      await destroyPromise;
    } finally {
      if (state.destroyPromise === destroyPromise) state.destroyPromise = null;
    }
  }
}

/** 加载并按 binaryUnit 缓存指定模块的 .wasm 实例。 */
export async function loadOfslWasm(moduleName: string, options: LoadOfslWasmOptions = {}): Promise<OfslWasmModule> {
  return loadWasmModule<OfslWasmModule>(moduleName, options, {
    wrap: (instance, cacheUnit) => new OfslWasmModule(moduleName, instance, cacheUnit),
    wrapStrict: (instance, identity, proof, cacheUnit) => wrapStrictModule(moduleName, instance, identity, proof, cacheUnit),
    isActive: (wasm) => modulePrivateStates.get(wasm)?.owner?.phase === 'active',
  });
}

async function wrapStrictModule(
  moduleName: string,
  instance: unknown,
  identity: OfslWasmAssetIdentity,
  proof: string,
  binaryUnit = moduleName,
): Promise<OfslWasmModule> {
  const normalized = normalizeInstance(instance);
  const existing = modulePrivateStates.get(normalized);
  if (existing) {
    if (existing.binaryUnit !== binaryUnit || existing.owner?.phase !== 'active' || existing.assetProof !== proof) {
      throw new TypeError('严格加载与既有实例 owner 或资产 proof 冲突');
    }
    return existing.wasm;
  }
  const wasm = new OfslWasmModule(moduleName, normalized, binaryUnit);
  try {
    const arena = new MemoryArena(wasm);
    try {
      const slot = arena.alloc(8);
      if (wasm.getExport('ofsn_version_get')(slot) !== OFSN_OK) throw new Error('C ABI 版本查询失败');
      if (arena.readU64(slot) !== parseExpectedCAbi(identity.expectedCAbi)) throw new Error('C ABI 版本不匹配');
    } finally { arena.releaseAll(); }
    const state = modulePrivateStates.get(wasm)!;
    if (state.owner?.phase !== 'active') throw new TypeError('严格加载期间实例 owner 已关闭或正在关闭');
    state.assetProof = proof;
    return wasm;
  } catch (cause) {
    try { await wasm.teardown(); } catch { /* 保留原校验错误；只清理本次创建的未发布 owner。 */ }
    throw cause;
  }
}

/** 单个 .wasm 实例门面：封装句柄生命周期、字节调用与内存编排（同 binaryUnit 可共享）。 */
export class OfslWasmModule {
  readonly moduleName!: string;
  readonly binaryUnit!: string;
  readonly instance!: RawWasmInstanceLike;
  readonly ptrSize!: 4 | 8;
  readonly mem!: MemoryArena;
  deferredDispatcher!: OfslDeferredDispatcher | null;
  readonly exports!: Record<string, WasmModuleExportFn | undefined>;

  constructor(moduleName: string, instance: unknown, binaryUnit: string = moduleName) {
    if (binaryUnit !== moduleName && (typeof binaryUnit !== 'string' || !BINARY_UNIT_PATTERN.test(binaryUnit))) {
      throw new TypeError('OFSL binaryUnit 无效');
    }
    const normalizedInstance = normalizeInstance(instance);
    const existing = modulePrivateStates.get(normalizedInstance);
    if (existing) {
      if (existing.binaryUnit !== binaryUnit) throw new TypeError('同一 WASM 实例不能跨 binaryUnit 绑定');
      return existing.wasm;
    }
    const privateState: ModulePrivateState = {
      wasm: this,
      moduleName,
      binaryUnit,
      databaseWebLocks: moduleName === 'database' ? createDatabaseWebLocks(normalizedInstance, this, {
        contextHandle: (ctx) => contextStates.get(ctx as object)?.handle ?? getValidatedContextInputHandle(ctx, this),
        contextIdentity: (ctx) => (contextStates.get(ctx as object) ?? ctx) as Record<string, unknown>,
        invoke: (fnName, ins, resKind, opts) => this.#callNoHandleDirect(fnName, ins as OfslWasmCallInput[], resKind as OfslWasmResultKind | OfslWasmCallOptions, opts as OfslWasmCallOptions),
        nullPointer: () => nullPointerFor(this),
        runInArena: (callback) => callInArena(this, callback),
        toU64Arg,
      }) : null,
      contextDestroy: captureWasmFunction(normalizedInstance, 'ofsn_context_destroy'),
      verifiedDestroy: captureWasmFunction(normalizedInstance, 'ofsn_verified_context_destroy_v1'),
    };
    modulePrivateStates.set(this, privateState);
    this.moduleName = moduleName;
    this.binaryUnit = binaryUnit;
    this.instance = normalizedInstance;
    this.ptrSize = detectPtrSize(this.instance);
    this.mem = new MemoryArena(this);
    this.deferredDispatcher = null;
    this.exports = new Proxy({} as Record<string, WasmModuleExportFn | undefined>, {
      get: (_target, property) => {
        if (typeof property !== 'string') return undefined;
        return this.getExport(property);
      },
    });
    const ownerCleanup = captureWasmFunction(normalizedInstance, `ofsn_${moduleName}_owner_cleanup`)
      ?? (binaryUnit !== moduleName ? captureWasmFunction(normalizedInstance, `ofsn_${binaryUnit}_owner_cleanup`) : undefined);
    const detachDiagnostic = attachWasmDiagnosticInstance(this);
    privateState.owner = new ResourceOwner(
      this as unknown as { moduleName: string; deferredDispatcher: unknown; toError(m: string, s: number): Error; [k: string]: unknown },
      ownerCleanup,
      () => {
        detachDiagnostic();
        modulePrivateStates.get(this)?.databaseWebLocks?.beginTeardown();
        evictWasmModule(this);
      },
      () => new OFSLError(moduleName, -4, 'OFSN_ERR_NOT_INITIALIZED', 'WASM 实例已关闭或正在关闭'),
    );
    // 底层实例和包装共享同一状态，关闭后再次包装仍指向原 owner。
    modulePrivateStates.set(normalizedInstance, privateState);
  }

  /** 关闭整个实例 owner；共享该缓存实例的全部 consumer 一并失效。借入 Context 须由其持有者释放。 */
  teardown(): Promise<void> {
    return modulePrivateStates.get(this)!.owner!.teardown();
  }

  get heapU8(): Uint8Array {
    if (this.instance.HEAPU8) return this.instance.HEAPU8;
    const memory = this.instance.memory || this.instance.exports?.memory;
    if (!memory?.buffer) {
      throw new Error(`WASM module ${this.moduleName} does not expose linear memory`);
    }
    return new Uint8Array(memory.buffer);
  }

  get dataView(): DataView {
    return new DataView(this.heapU8.buffer);
  }

  getExport(name: string): WasmModuleExportFn {
    const candidates = [name, `_${name}`];
    for (const candidate of candidates) {
      const value = this.instance[candidate] ?? this.instance.exports?.[candidate];
      if (typeof value === 'function') return value as WasmModuleExportFn;
    }
    throw new Error(`WASM module ${this.moduleName} does not export ${name}`);
  }

  registerDeferredDispatcher(dispatcher: OfslDeferredDispatcher): this {
    if (typeof dispatcher !== 'function') throw new TypeError('deferred dispatcher must be a function');
    this.deferredDispatcher = dispatcher;
    return this;
  }

  registerCallbackFunction(callback: (...args: unknown[]) => number | void, signature: string): number {
    if (typeof callback !== 'function' || typeof signature !== 'string') {
      throw new TypeError('WASM callback registration expects a function and signature');
    }
    const addFunction = this.instance.addFunction;
    if (typeof addFunction !== 'function') {
      throw new Error(`WASM module ${this.moduleName} does not expose addFunction`);
    }
    const invoke = (...args: unknown[]) => modulePrivateStates.get(this)!.owner!.runCallback(callback, args);
    return Number(addFunction(invoke, signature));
  }

  unregisterCallbackFunction(pointer: number): void {
    if (!pointer) return;
    const removeFunction = this.instance.removeFunction;
    if (typeof removeFunction === 'function') removeFunction(pointer);
  }

  copyCallbackInput(pointer: number | bigint, length: number | bigint): Uint8Array {
    const size = normalizeSize(length);
    const offset = normalizeHeapOffset(this, pointer, size, 'callback input');
    if (size === 0) return new Uint8Array();
    return new Uint8Array(this.heapU8.slice(offset, addPointerOffset(offset, size) as number));
  }

  allocateCallbackOutput(data: Uint8Array): OfslHandle {
    if (!(data instanceof Uint8Array)) throw new TypeError('WASM callback output must be Uint8Array');
    if (data.byteLength === 0) return nullPointerFor(this);
    const pointer = normalizePointerValue(
      this.getExport('ofsn_alloc')(toU64Arg(data.byteLength)),
      this.ptrSize,
      'allocated pointer',
    );
    if (isZeroPointer(pointer)) throw this.toError(this.moduleName, -6);
    try {
      const offset = normalizeHeapOffset(this, pointer, data.byteLength, 'callback output');
      this.heapU8.set(data, offset);
    } catch (error) {
      // WHY：线性内存无法表示原生高地址时仍须用原 bigint 释放，避免泄漏或截断。
      this.getExport('ofsn_free')(pointer);
      throw error;
    }
    return pointer;
  }

  writeCallbackPointer(slot: number | bigint, value: number | bigint): void {
    const pointerSize = pointerSizeFor(this, slot);
    const target = normalizeHeapOffset(this, slot, pointerSize, 'callback pointer');
    if (pointerSize === 8) this.dataView.setBigUint64(target, BigInt(value), true);
    else this.dataView.setUint32(target, Number(value), true);
  }

  writeCallbackInt32(slot: number | bigint, value: number): void {
    this.dataView.setInt32(normalizeHeapOffset(this, slot, 4, 'callback int32'), Number(value), true);
  }

  writeCallbackUint64(slot: number | bigint, value: number | bigint): void {
    this.dataView.setBigUint64(normalizeHeapOffset(this, slot, 8, 'callback uint64'), BigInt(value), true);
  }

  call<T>(callback: WasmCallCallback<T>): T {
    return modulePrivateStates.get(this)!.owner!.withContinuation(
      (scope) => callInArena(this, (mem) => callback.call(scope, mem)),
    );
  }

  async createHandle(createExportName: string, scalarArgs: OfslWasmScalar[] = []): Promise<OfslHandle> {
    validateScalarInputs(createExportName, scalarArgs);
    return callInArena(this, (mem) => {
      const slot = mem.alloc(this.ptrSize);
      const status = Number(this.getExport(createExportName)(
        ...scalarArgs.map(normalizeScalarArgument),
        slot,
      ));
      if (status !== OFSN_OK) throw this.toError(this.moduleName, status);
      const handle = mem.readPtr(slot);
      if (handle === 0 || handle === 0n) {
        throw this.toError(this.moduleName, -999);
      }
      return handle;
    });
  }

  // WHY：复用唯一 MemoryArena/two-phase carrier；value 由既有 adapter 编解码。
  async callNoHandle(
    functionExportName: string,
    inputs: OfslWasmCallInput[] = [],
    resultKind: OfslWasmResultKind | OfslWasmCallOptions = 'void',
    options: OfslWasmCallOptions = {},
  ): Promise<OfslWasmCallResult> {
    if (this.moduleName === 'database' && isDatabaseWebLockOperation(functionExportName)) {
      // @aiep ofsl-plan-0007-database-sqlite-mysql-unified-api#feature/db-wasm
      return modulePrivateStates.get(this)!.databaseWebLocks!.callOperation(functionExportName, inputs, resultKind, options) as Promise<OfslWasmCallResult>;
    }
    return this.#callNoHandleDirect(functionExportName, inputs, resultKind, options);
  }

  async #callNoHandleDirect(
    functionExportName: string,
    inputs: OfslWasmCallInput[] = [],
    resultKind: OfslWasmResultKind | OfslWasmCallOptions = 'void',
    options: OfslWasmCallOptions = {},
  ): Promise<OfslWasmCallResult> {
    const result = normalizeResultSpec(resultKind as string, options);
    const adapter = getBrowserNetworkAdapter(this.instance);
    const contextFirst = Array.isArray(inputs)
      && (contextStates.has(inputs[0] as object) || isValidatedContextInput(inputs[0]));
    const deferBusinessValidation = typeof adapter?.callNoHandle === 'function' && contextFirst;
    const callInputs = normalizeCallInputs(this, functionExportName, inputs, deferBusinessValidation);
    if (!deferBusinessValidation) validateCallInputs(functionExportName, callInputs);
    if (adapter?.callNoHandle) {
      return callRuntimeAdapter(this.moduleName, () => adapter.callNoHandle!(functionExportName, callInputs, result)) as Promise<OfslWasmCallResult>;
    }
    const copyBackInputs = normalizeCopyBackInputs(functionExportName, callInputs, result.copyBackInputs);
    const fn = this.getExport(functionExportName);
    return callInArena(this, (mem) => {
      const inputArgs = marshalCallInputs(mem, callInputs);
      const value = invokeNoHandleResult(this, mem, fn, functionExportName, inputArgs, result);
      if (copyBackInputs) copyBackCallInputs(mem, callInputs, inputArgs, copyBackInputs);
      return value;
    });
  }

  async callDeferredRequestTake(functionExportName: string, operation: OfslHandle): Promise<OfslDeferredRequestTakeResult> {
    const fn = this.getExport(functionExportName);
    return callInArena(this, (mem) => {
      const lengthPtr = mem.alloc(8);
      const ownerPtr = mem.alloc(8);
      const generationPtr = mem.alloc(8);
      const requestPtr = mem.alloc(8);
      const causalPtr = mem.alloc(8);
      const invoke = (outputPtr: OfslHandle, capacity: number) => Number(fn(
        operation,
        outputPtr,
        toU64Arg(capacity),
        lengthPtr,
        ownerPtr,
        generationPtr,
        requestPtr,
        causalPtr,
      ));
      let status = invoke(nullPointerFor(this), 0);
      if (status !== OFSN_OK && status !== OFSN_ERR_BUFFER_TOO_SMALL) {
        throw this.toError(this.moduleName, status);
      }
      let length = mem.readU64AsSafeNumber(lengthPtr);
      let outputPtr = mem.alloc(length === 0 ? 1 : length);
      status = invoke(outputPtr, length);
      if (status === OFSN_ERR_BUFFER_TOO_SMALL) {
        mem.free(outputPtr);
        length = mem.readU64AsSafeNumber(lengthPtr);
        outputPtr = mem.alloc(length === 0 ? 1 : length);
        status = invoke(outputPtr, length);
      }
      if (status !== OFSN_OK) throw this.toError(this.moduleName, status);
      return {
        scope: {
          ownerToken: mem.readU64(ownerPtr),
          generation: mem.readU64(generationPtr),
          requestToken: mem.readU64(requestPtr),
          causalToken: mem.readU64(causalPtr),
        },
        requestBytes: mem.read(outputPtr, mem.readU64AsSafeNumber(lengthPtr)),
      };
    });
  }

  async runDeferred({
    startExportName,
    inputs = [],
    dispatcher,
    resultKind = 'bytes',
    timeoutMs = 30000,
  }: {
    startExportName: string;
    inputs?: OfslWasmCallInput[];
    dispatcher?: OfslDeferredDispatcher | null;
    resultKind?: 'bytes' | 'string' | 'utf8_json';
    timeoutMs?: number;
  }): Promise<Uint8Array> {
    return modulePrivateStates.get(this)!.owner!.withContinuation((scope) => runDeferred(
      scope as unknown as DeferredRuntimeWasmTarget,
      { startExportName, inputs, dispatcher, resultKind, timeoutMs },
      (code, name, message) => new OFSLError(this.moduleName, code, name, message),
      this,
    ));
  }

  async destroyHandle(destroyExportName: string, handle: OfslHandle): Promise<void> {
    const adapter = getBrowserNetworkAdapter(this.instance);
    if (adapter?.destroyHandle) {
      await callRuntimeAdapter(this.moduleName, () => adapter.destroyHandle!(destroyExportName, handle));
      return;
    }
    const status = Number(this.getExport(destroyExportName)(handle));
    if (status !== OFSN_OK) throw this.toError(this.moduleName, status);
  }

  async callBytes(functionExportName: string, handle: OfslHandle, input: Uint8Array): Promise<Uint8Array> {
    if (!(input instanceof Uint8Array)) {
      throw new TypeError(`${functionExportName} expects Uint8Array input`);
    }
    const fn = this.getExport(functionExportName);
    return callInArena(this, (mem) => {
      const inPtr = mem.alloc(input.byteLength);
      mem.write(inPtr, input);
      const lenPtr = mem.alloc(8);

      let status = Number(fn(handle, inPtr, toU64Arg(input.byteLength), nullPointerFor(this), 0n, lenPtr));
      if (status !== OFSN_OK) throw this.toError(this.moduleName, status);

      let outLen = mem.readU64AsSafeNumber(lenPtr);
      let outPtr = outLen === 0 ? mem.alloc(1) : mem.alloc(outLen);
      status = Number(fn(handle, inPtr, toU64Arg(input.byteLength), outPtr, toU64Arg(outLen), lenPtr));
      if (status === OFSN_ERR_BUFFER_TOO_SMALL) {
        mem.free(outPtr);
        outLen = mem.readU64AsSafeNumber(lenPtr);
        outPtr = outLen === 0 ? mem.alloc(1) : mem.alloc(outLen);
        status = Number(fn(handle, inPtr, toU64Arg(input.byteLength), outPtr, toU64Arg(outLen), lenPtr));
      }
      if (status !== OFSN_OK) throw this.toError(this.moduleName, status);

      return mem.read(outPtr, mem.readU64AsSafeNumber(lenPtr));
    });
  }

  async callBytesVector(
    functionExportName: string,
    handle: OfslHandle,
    inputs: Uint8Array[],
    extraArgs: unknown[] = [],
  ): Promise<Uint8Array> {
    this.validateByteInputs(functionExportName, inputs);
    const adapter = getBrowserNetworkAdapter(this.instance);
    if (adapter?.callBytesVector) {
      return callRuntimeAdapter(this.moduleName, () => adapter.callBytesVector!(functionExportName, handle, inputs, extraArgs));
    }
    const fn = this.getExport(functionExportName);
    return callInArena(this, (mem) => {
      const args = marshalByteInputs(mem, inputs);
      const lenPtr = mem.alloc(8);
      let status = Number(fn(handle, ...extraArgs, ...args, nullPointerFor(this), 0n, lenPtr));
      if (status !== OFSN_OK) throw this.toError(this.moduleName, status);

      let outLen = mem.readU64AsSafeNumber(lenPtr);
      let outPtr = outLen === 0 ? mem.alloc(1) : mem.alloc(outLen);
      status = Number(fn(handle, ...extraArgs, ...args, outPtr, toU64Arg(outLen), lenPtr));
      if (status === OFSN_ERR_BUFFER_TOO_SMALL) {
        mem.free(outPtr);
        outLen = mem.readU64AsSafeNumber(lenPtr);
        outPtr = outLen === 0 ? mem.alloc(1) : mem.alloc(outLen);
        status = Number(fn(handle, ...extraArgs, ...args, outPtr, toU64Arg(outLen), lenPtr));
      }
      if (status !== OFSN_OK) throw this.toError(this.moduleName, status);
      return mem.read(outPtr, mem.readU64AsSafeNumber(lenPtr));
    });
  }

  async callOptionalBytesVector(
    functionExportName: string,
    handle: OfslHandle,
    inputs: Uint8Array[],
    extraArgs: unknown[] = [],
  ): Promise<Uint8Array | null> {
    this.validateByteInputs(functionExportName, inputs);
    const fn = this.getExport(functionExportName);
    return callInArena(this, (mem) => {
      const args = marshalByteInputs(mem, inputs);
      const lenPtr = mem.alloc(8);
      const presentPtr = mem.alloc(4);
      let status = Number(fn(handle, ...extraArgs, ...args, nullPointerFor(this), 0n, lenPtr, presentPtr));
      if (status !== OFSN_OK) throw this.toError(this.moduleName, status);
      if (readPresentBit(mem, presentPtr) === 0) {
        if (mem.readU64AsSafeNumber(lenPtr) !== 0) throw this.toError(this.moduleName, -999);
        const emptyOutput = mem.alloc(1);
        status = Number(fn(handle, ...extraArgs, ...args, emptyOutput, 0n, lenPtr, presentPtr));
        if (status !== OFSN_OK) throw this.toError(this.moduleName, status);
        if (mem.readU64AsSafeNumber(lenPtr) !== 0 || readPresentBit(mem, presentPtr) !== 0) {
          throw this.toError(this.moduleName, -999);
        }
        return null;
      }

      let outLen = mem.readU64AsSafeNumber(lenPtr);
      let outPtr = outLen === 0 ? mem.alloc(1) : mem.alloc(outLen);
      status = Number(fn(handle, ...extraArgs, ...args, outPtr, toU64Arg(outLen), lenPtr, presentPtr));
      if (status === OFSN_ERR_BUFFER_TOO_SMALL) {
        mem.free(outPtr);
        outLen = mem.readU64AsSafeNumber(lenPtr);
        outPtr = outLen === 0 ? mem.alloc(1) : mem.alloc(outLen);
        status = Number(fn(handle, ...extraArgs, ...args, outPtr, toU64Arg(outLen), lenPtr, presentPtr));
      }
      if (status !== OFSN_OK) throw this.toError(this.moduleName, status);
      if (readPresentBit(mem, presentPtr) !== 1) throw this.toError(this.moduleName, -999);
      return mem.read(outPtr, mem.readU64AsSafeNumber(lenPtr));
    });
  }

  async callJson(functionExportName: string, handle: OfslHandle, inputs: Uint8Array[]): Promise<unknown> {
    const bytes = await this.callBytesVector(functionExportName, handle, inputs);
    return parseStrictJson(bytes, {
      maxBytes: OFSL_SECURITY_LIMITS.structuredMaxBytes.hardMax.json,
      label: 'wasmRuntimeFacade.callJson',
    });
  }

  async callOptionalJson(functionExportName: string, handle: OfslHandle, inputs: Uint8Array[]): Promise<unknown | null> {
    const bytes = await this.callOptionalBytesVector(functionExportName, handle, inputs);
    if (bytes === null) return null;
    return parseStrictJson(bytes, {
      maxBytes: OFSL_SECURITY_LIMITS.structuredMaxBytes.hardMax.json,
      label: 'wasmRuntimeFacade.callOptionalJson',
    });
  }

  async callString(functionExportName: string, handle: OfslHandle, inputs: Uint8Array[]): Promise<string> {
    const bytes = await this.callBytesVector(functionExportName, handle, inputs);
    return new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes);
  }

  async callOptionalString(functionExportName: string, handle: OfslHandle, inputs: Uint8Array[]): Promise<string | null> {
    const bytes = await this.callOptionalBytesVector(functionExportName, handle, inputs);
    if (bytes === null) return null;
    return new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes);
  }

  async callBool(functionExportName: string, handle: OfslHandle, inputs: Uint8Array[], extraArgs: unknown[] = []): Promise<boolean> {
    this.validateByteInputs(functionExportName, inputs);
    const fn = this.getExport(functionExportName);
    return callInArena(this, (mem) => {
      const args = marshalByteInputs(mem, inputs);
      const outPtr = mem.alloc(4);
      const status = Number(fn(handle, ...extraArgs, ...args, outPtr));
      if (status !== OFSN_OK) throw this.toError(this.moduleName, status);
      return mem.readI32(outPtr) !== 0;
    });
  }

  async callOptionalBool(functionExportName: string, handle: OfslHandle, inputs: Uint8Array[], extraArgs: unknown[] = []): Promise<boolean | null> {
    this.validateByteInputs(functionExportName, inputs);
    const fn = this.getExport(functionExportName);
    return callInArena(this, (mem) => {
      const args = marshalByteInputs(mem, inputs);
      const outPtr = mem.alloc(4);
      const presentPtr = mem.alloc(4);
      const status = Number(fn(handle, ...extraArgs, ...args, outPtr, presentPtr));
      if (status !== OFSN_OK) throw this.toError(this.moduleName, status);
      return readPresentBit(mem, presentPtr) === 0 ? null : mem.readI32(outPtr) !== 0;
    });
  }

  async callI64(functionExportName: string, handle: OfslHandle, inputs: Uint8Array[], signed = true, extraArgs: unknown[] = []): Promise<bigint> {
    this.validateByteInputs(functionExportName, inputs);
    const fn = this.getExport(functionExportName);
    return callInArena(this, (mem) => {
      const args = marshalByteInputs(mem, inputs);
      const outPtr = mem.alloc(8);
      const status = Number(fn(handle, ...extraArgs, ...args, outPtr));
      if (status !== OFSN_OK) throw this.toError(this.moduleName, status);
      return signed ? mem.readI64(outPtr) : mem.readU64(outPtr);
    });
  }

  async callOptionalI64(functionExportName: string, handle: OfslHandle, inputs: Uint8Array[], signed = true, extraArgs: unknown[] = []): Promise<bigint | null> {
    this.validateByteInputs(functionExportName, inputs);
    const fn = this.getExport(functionExportName);
    return callInArena(this, (mem) => {
      const args = marshalByteInputs(mem, inputs);
      const outPtr = mem.alloc(8);
      const presentPtr = mem.alloc(4);
      const status = Number(fn(handle, ...extraArgs, ...args, outPtr, presentPtr));
      if (status !== OFSN_OK) throw this.toError(this.moduleName, status);
      if (readPresentBit(mem, presentPtr) === 0) return null;
      return signed ? mem.readI64(outPtr) : mem.readU64(outPtr);
    });
  }

  /** 搬运已有可信 token，由所属 WASM 验证并绑定；销毁使用创建时复制的 owner。 */
  async bindVerifiedContext(
    authority: Uint8Array,
    owner: Uint8Array,
    grant: Uint8Array,
    expectedGeneration: bigint,
  ): Promise<OfslContext> {
    for (const token of [authority, owner, grant]) {
      if (!(token instanceof Uint8Array) || token.byteLength !== 32) throw new TypeError('授权 token 必须为32字节 Uint8Array');
    }
    if (typeof expectedGeneration !== 'bigint' || expectedGeneration < 0n || expectedGeneration > 0xffffffffffffffffn) {
      throw new RangeError('expectedGeneration 必须为 uint64 bigint');
    }
    const destroy = modulePrivateStates.get(this)!.verifiedDestroy;
    if (!destroy) throw new Error('WASM 未导出 ofsn_verified_context_destroy_v1');
    const ownerCopy = owner.slice();
    const zero32 = new Uint8Array(32);
    try {
      return this.call((mem) => {
        const tokenPtrs: OfslHandle[] = [];
        try {
          const args: unknown[] = [];
          for (const token of [authority, ownerCopy, grant]) {
            const ptr = mem.alloc(32);
            mem.write(ptr, token);
            tokenPtrs.push(ptr);
            args.push(ptr, 32n);
          }
          const slot = mem.alloc(this.ptrSize);
          this.writeCallbackPointer(slot, 0);
          const status = Number(this.getExport('ofsn_verified_context_bind_v1')(...args, expectedGeneration, slot));
          if (status !== OFSN_OK) throw this.toError(this.moduleName, status);
          const handle = mem.readPtr(slot);
          if (isZeroPointer(handle)) throw this.toError(this.moduleName, -999);
          return new OfslContext(contextConstructorToken, this, handle, (value) => callInArena(this, (arena) => {
            const ownerPtr = arena.alloc(32);
            const contextSlot = arena.alloc(this.ptrSize);
            this.writeCallbackPointer(contextSlot, value);
            try {
              arena.write(ownerPtr, ownerCopy);
              const destroyStatus = Number(destroy(ownerPtr, 32n, contextSlot));
              if (destroyStatus === OFSN_OK) ownerCopy.fill(0);
              return destroyStatus;
            } finally {
              arena.write(ownerPtr, zero32);
            }
          }));
        } finally {
          for (const ptr of tokenPtrs) mem.write(ptr, zero32);
        }
      });
    } catch (error) {
      ownerCopy.fill(0);
      throw error;
    }
  }

  async createContext(permissions: OfslPermissionInput): Promise<OfslContext> {
    const adapter = getBrowserNetworkAdapter(this.instance);
    if (typeof adapter?.createContext === 'function') {
      const adapterDestroyContext = adapter.destroyContext;
      if (typeof adapterDestroyContext !== 'function') {
        throw new Error(`Browser adapter for ${this.moduleName} does not support context destruction`);
      }
      const contextHandle = (await callRuntimeAdapter(this.moduleName, () => adapter.createContext!(permissions))) as OfslHandle | null | undefined;
      if (contextHandle === null || contextHandle === undefined || contextHandle === 0 || contextHandle === 0n) {
        throw this.toError(this.moduleName, -999);
      }
      const destroyContext = (handle: OfslHandle) => callRuntimeAdapter(this.moduleName, async () => {
        const status = await adapterDestroyContext.call(adapter, handle);
        return status === undefined ? OFSN_OK : status;
      });
      return new OfslContext(contextConstructorToken, this, contextHandle, destroyContext);
    }
    const destroyContext = modulePrivateStates.get(this)?.contextDestroy;
    if (typeof destroyContext !== 'function') {
      throw new Error(`WASM module ${this.moduleName} does not export ofsn_context_destroy`);
    }
    const permissionsJson = normalizePermissionPayload(permissions);
    return callInArena(this, (mem) => {
      const payloadPtr = mem.alloc(permissionsJson.byteLength);
      mem.write(payloadPtr, permissionsJson);
      const contextSlot = mem.alloc(this.ptrSize);
      const status = Number(
        this.getExport('ofsn_context_create_from_json')(
          payloadPtr,
          toU64Arg(permissionsJson.byteLength),
          contextSlot,
        ),
      );
      if (status !== OFSN_OK) {
        throw this.toError(this.moduleName, status);
      }
      const contextHandle = mem.readPtr(contextSlot);
      if (contextHandle === 0 || contextHandle === 0n) {
        throw this.toError(this.moduleName, -999);
      }
      return new OfslContext(contextConstructorToken, this, contextHandle, destroyContext);
    });
  }

  validateByteInputs(functionExportName: string, inputs: unknown): void {
    if (!Array.isArray(inputs)) {
      throw new TypeError(`${functionExportName} expects Uint8Array[] inputs`);
    }
    for (const input of inputs) {
      if (!(input instanceof Uint8Array)) {
        throw new TypeError(`${functionExportName} expects Uint8Array[] inputs`);
      }
    }
  }

  toError(moduleName: string, status: number): OFSLError {
    const statusCode = Number(status);
    const namePtr = this.getExport('ofsn_status_name_get')(statusCode) as OfslHandle;
    const messagePtr = this.getExport('ofsn_status_message_get')(statusCode) as OfslHandle;
    return new OFSLError(
      moduleName,
      statusCode,
      this.mem.readCString(namePtr),
      this.mem.readCString(messagePtr),
    );
  }
}

function marshalByteInputs(mem: MemoryArena, inputs: Uint8Array[]): unknown[] {
  const args: unknown[] = [];
  for (const input of inputs) {
    const inPtr = mem.alloc(input.byteLength);
    mem.write(inPtr, input);
    args.push(inPtr, toU64Arg(input.byteLength));
  }
  return args;
}

function getContextState(context: OfslContext): ContextState {
  const state = contextStates.get(context);
  if (!state) throw new TypeError('OfslContext 实例必须由 OfslWasmModule 创建');
  return state;
}

function normalizeCallInputs(
  wasm: OfslWasmModule,
  functionExportName: string,
  inputs: unknown,
  deferBusinessValidation = false,
): unknown[] {
  if (!Array.isArray(inputs)) {
    throw new TypeError(`${functionExportName} expects scalar or Uint8Array inputs`);
  }
  return inputs.map((input, index) => {
    if (input !== null && typeof input === 'object' && contextStates.has(input)) {
      const state = getContextState(input as OfslContext);
      if (index !== 0) throw new TypeError(`${functionExportName} context descriptor must be at inputs[0]`);
      if (state.wasm !== wasm) {
        throw new Error(`OFSL context for ${state.moduleName} cannot cross WASM instances`);
      }
      if (state.handle === null) {
        throw new Error(`OFSL context for ${state.moduleName} is already destroyed`);
      }
      return createValidatedContextInput(wasm, state.handle);
    }
    if (isValidatedContextInput(input)) {
      if (index !== 0) throw new TypeError(`${functionExportName} context descriptor must be at inputs[0]`);
      getValidatedContextInputHandle(input, wasm);
      return input;
    }
    if (!deferBusinessValidation && typeof input !== 'number' && typeof input !== 'bigint' && typeof input !== 'boolean' && !(input instanceof Uint8Array)) {
      throw new TypeError(`${functionExportName} expects scalar, Uint8Array, or context inputs`);
    }
    return input;
  });
}

async function callRuntimeAdapter<T>(moduleName: string, callback: () => Promise<T> | T): Promise<T> {
  try {
    return await callback();
  } catch (error) {
    if (error instanceof OFSLError) throw error;
    const err = error as { code?: unknown; name?: unknown; message?: unknown; route?: NetworkServerRouteDiagnostic } | null;
    if (err && Number.isInteger(err.code) && typeof err.name === 'string') {
      throw new OFSLError(moduleName, err.code as number, err.name, String(err.message ?? ''), err.route);
    }
    throw error;
  }
}
