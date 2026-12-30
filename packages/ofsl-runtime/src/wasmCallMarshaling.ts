// OFSL WASM C ABI 参数封送、标量/缓冲区读取与调用辅助函数（从 index.ts 拆出以保持单文件 < 40 KB）。

import { getValidatedContextInputHandle, isValidatedContextInput } from './contextInput.js';
import {
  MemoryArena,
  isZeroPointer,
  normalizeHeapOffset,
  nullPointerFor,
  toU64Arg,
} from './memoryArena.js';
import {
  isBufferResultKind,
  isScalarResultKind,
  normalizeResultKind,
  scalarSlotSize,
  type ResultSpecLike,
} from './resultDescriptor.js';
import type {
  OfslHandle,
  OfslWasmCallResult,
  RawWasmInstanceLike,
  WasmMemoryCarrier,
  WasmModuleExportFn,
} from './runtimeTypes.js';

export const OFSN_OK = 0;
export const OFSN_ERR_BUFFER_TOO_SMALL = -3;

export function callInArena<T>(wasm: WasmMemoryCarrier, callback: (mem: MemoryArena) => T): T {
  const arena = new MemoryArena(wasm);
  try { return callback(arena); }
  finally { arena.releaseAll(); }
}

export function readPresentBit(mem: MemoryArena, presentPtr: OfslHandle): number {
  const present = mem.readI32(presentPtr);
  if (present !== 0 && present !== 1) {
    throw new RangeError('optional out_present must be 0 or 1');
  }
  return present;
}

export function validateScalarInputs(functionExportName: string, inputs: unknown): void {
  if (!Array.isArray(inputs)) {
    throw new TypeError(`${functionExportName} expects scalar[] inputs`);
  }
  for (const input of inputs) {
    if (!isScalarInput(input)) {
      throw new TypeError(`${functionExportName} expects scalar[] inputs`);
    }
  }
}

export function validateCallInputs(functionExportName: string, inputs: unknown[]): void {
  for (const input of inputs) {
    if (!isScalarInput(input) && !(input instanceof Uint8Array) && !isValidatedContextInput(input)) {
      throw new TypeError(`${functionExportName} expects scalar, Uint8Array, or context inputs`);
    }
  }
}

export function normalizeCopyBackInputs(
  functionExportName: string,
  inputs: unknown[],
  value: unknown,
): Set<number> | null {
  if (value === undefined) return null;
  const indexes = Array.isArray(value) ? value : [value];
  for (const index of indexes) {
    if (typeof index !== 'number' || !Number.isSafeInteger(index) || index < 0 || index >= inputs.length || !(inputs[index] instanceof Uint8Array)) {
      throw new TypeError(`${functionExportName} copyBackInputs must reference Uint8Array inputs`);
    }
  }
  return new Set(indexes as number[]);
}

export function copyBackCallInputs(
  mem: MemoryArena,
  inputs: unknown[],
  inputArgs: unknown[],
  indexes: Set<number>,
): void {
  let argOffset = 0;
  for (let index = 0; index < inputs.length; index += 1) {
    const input = inputs[index];
    if (indexes.has(index) && input instanceof Uint8Array) {
      input.set(mem.read(inputArgs[argOffset] as OfslHandle, input.byteLength));
    }
    argOffset += input instanceof Uint8Array ? 2 : 1;
  }
}

export function isScalarInput(value: unknown): boolean {
  return typeof value === 'number' || typeof value === 'bigint' || typeof value === 'boolean';
}

export function normalizeScalarArgument(value: unknown): number | bigint {
  if (typeof value === 'boolean') return value ? 1 : 0;
  return value as number | bigint;
}

export function marshalCallInputs(mem: MemoryArena, inputs: unknown[]): unknown[] {
  const args: unknown[] = [];
  for (const input of inputs) {
    if (input instanceof Uint8Array) {
      const pointer = input.byteLength === 0 ? nullPointerFor(mem.wasm) : mem.alloc(input.byteLength);
      if (!isZeroPointer(pointer)) mem.write(pointer, input);
      args.push(pointer, toU64Arg(input.byteLength));
      continue;
    }
    args.push(isValidatedContextInput(input)
      ? getValidatedContextInputHandle(input, mem.wasm)
      : normalizeScalarArgument(input));
  }
  return args;
}

export function invokeNoHandleResult(
  wasm: WasmMemoryCarrier,
  mem: MemoryArena,
  fn: WasmModuleExportFn,
  functionExportName: string,
  inputArgs: unknown[],
  result: ResultSpecLike,
): OfslWasmCallResult {
  if (Object.hasOwn(result, 'companion')) {
    const descriptor = result.companion;
    if (result.kind !== 'resource' || result.optional === true || result.outputs || result.explicitOutParams
        || !descriptor || descriptor.name !== 'companion' || descriptor.byteLength !== 32
        || Object.keys(descriptor).length !== 2) {
      throw new TypeError(`${functionExportName} companion 只支持 resource 与固定32字节输出`);
    }
    const value = { handle: nullPointerFor(wasm), companion: new Uint8Array(32) };
    const companion = mem.alloc(32);
    const length = mem.alloc(8);
    const handle = mem.alloc(wasm.ptrSize ?? 4);
    const status = Number(fn(...inputArgs, companion, toU64Arg(32), length, handle));
    if (status !== OFSN_OK) throw wasm.toError(wasm.moduleName, status);
    if (mem.readU64AsSafeNumber(length) !== 32) throw wasm.toError(wasm.moduleName, -999);
    value.handle = mem.readPtr(handle);
    if (isZeroPointer(value.handle)) throw wasm.toError(wasm.moduleName, -999);
    const offset = normalizeHeapOffset(wasm, companion, 32, 'resource companion');
    for (let index = 0; index < 32; index++) value.companion[index] = wasm.heapU8[offset + index];
    return value;
  }
  const outputs = (result.outputs ?? result.explicitOutParams ?? []) as Array<Record<string, unknown>>;
  if (outputs.length > 0) {
    return invokeScalarOutputs(wasm, mem, fn, functionExportName, inputArgs, outputs);
  }

  const kind = normalizeResultKind(result.kind ?? result.resultKind, result);
  if (kind === 'void') {
    const status = Number(fn(...inputArgs));
    if (status !== OFSN_OK) throw wasm.toError(wasm.moduleName, status);
    return undefined;
  }
  if (kind === 'resource') {
    const outPtr = mem.alloc(wasm.ptrSize ?? 4);
    const status = Number(fn(...inputArgs, outPtr));
    if (status !== OFSN_OK) throw wasm.toError(wasm.moduleName, status);
    return mem.readPtr(outPtr) as unknown as OfslWasmCallResult;
  }
  if (isScalarResultKind(kind)) {
    return invokeScalarResult(wasm, mem, fn, inputArgs, kind!, result);
  }
  if (isBufferResultKind(kind)) {
    return invokeBufferResult(wasm, mem, fn, inputArgs, kind!, result.optional === true);
  }
  throw new TypeError(`${functionExportName} has unsupported result kind ${String(kind)}`);
}

function invokeScalarOutputs(
  wasm: WasmMemoryCarrier,
  mem: MemoryArena,
  fn: WasmModuleExportFn,
  functionExportName: string,
  inputArgs: unknown[],
  outputs: Array<Record<string, unknown>>,
): Record<string, boolean | number | bigint> {
  const slots = outputs.map((output) => {
    const spec: ResultSpecLike = { ...output };
    spec.kind = normalizeResultKind((output.kind ?? output.resultKind ?? output.type) as string | undefined, spec);
    return spec;
  });
  if (slots.some((output) => !isScalarResultKind(output.kind))) {
    throw new TypeError(`${functionExportName} explicit outputs must be scalar result kinds`);
  }
  const pointers = slots.map((output) => mem.alloc(scalarSlotSize(output.kind, output)));
  const status = Number(fn(...inputArgs, ...pointers));
  if (status !== OFSN_OK) throw wasm.toError(wasm.moduleName, status);
  const values: Record<string, boolean | number | bigint> = {};
  slots.forEach((output, index) => {
    const name = typeof output.name === 'string' ? output.name : `output${index}`;
    values[name] = readScalarResult(mem, pointers[index], output.kind!, output);
  });
  return values;
}

function invokeScalarResult(
  wasm: WasmMemoryCarrier,
  mem: MemoryArena,
  fn: WasmModuleExportFn,
  inputArgs: unknown[],
  kind: string,
  result: ResultSpecLike,
): boolean | number | bigint | null {
  const outPtr = mem.alloc(scalarSlotSize(kind, result));
  const presentPtr = result.optional === true ? mem.alloc(4) : nullPointerFor(wasm);
  const status = Number(fn(...inputArgs, outPtr, ...(result.optional === true ? [presentPtr] : [])));
  if (status !== OFSN_OK) throw wasm.toError(wasm.moduleName, status);
  if (result.optional === true && readPresentBit(mem, presentPtr) === 0) return null;
  return readScalarResult(mem, outPtr, kind, result);
}

function invokeBufferResult(
  wasm: WasmMemoryCarrier,
  mem: MemoryArena,
  fn: WasmModuleExportFn,
  inputArgs: unknown[],
  kind: string,
  optional: boolean,
): string | Uint8Array | null {
  const lenPtr = mem.alloc(8);
  const presentPtr = optional ? mem.alloc(4) : nullPointerFor(wasm);
  const call = (outPtr: OfslHandle, outLen: number) => Number(fn(
    ...inputArgs,
    outPtr,
    toU64Arg(outLen),
    lenPtr,
    ...(optional ? [presentPtr] : []),
  ));
  let status = call(nullPointerFor(wasm), 0);
  // WHY：C ABI 可用 BUFFER_TOO_SMALL 完成零容量探测，并通过 lenPtr 回填所需长度。
  if (status !== OFSN_OK && status !== OFSN_ERR_BUFFER_TOO_SMALL) throw wasm.toError(wasm.moduleName, status);
  if (optional && readPresentBit(mem, presentPtr) === 0) return null;

  let outLen = mem.readU64AsSafeNumber(lenPtr);
  let outPtr = mem.alloc(outLen === 0 ? 1 : outLen);
  status = call(outPtr, outLen);
  if (status === OFSN_ERR_BUFFER_TOO_SMALL) {
    mem.free(outPtr);
    outLen = mem.readU64AsSafeNumber(lenPtr);
    outPtr = mem.alloc(outLen === 0 ? 1 : outLen);
    status = call(outPtr, outLen);
  }
  if (status !== OFSN_OK) throw wasm.toError(wasm.moduleName, status);
  if (optional && readPresentBit(mem, presentPtr) === 0) return null;
  const bytes = mem.read(outPtr, mem.readU64AsSafeNumber(lenPtr));
  // 跨 WASM C ABI 的 UTF-8 字符串按原样解码，不得剥离合法前导 U+FEFF（BOM），保持与 Native P5 一致。
  return kind === 'string' ? new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes) : bytes;
}

function readScalarResult(
  mem: MemoryArena,
  pointer: OfslHandle,
  kind: string,
  result: ResultSpecLike,
): boolean | number | bigint {
  const view = mem.wasm.dataView;
  const offset = normalizeHeapOffset(mem.wasm, pointer, scalarSlotSize(kind, result), 'scalar output');
  if (kind === 'bool') return mem.readI32(offset) !== 0;
  if (kind === 'int64' || (kind === 'scalar' && result.signed === true && result.width === 64)) return mem.readI64(offset);
  if (kind === 'uint64' || (kind === 'scalar' && result.signed === false && result.width === 64)) return mem.readU64(offset);
  if (kind === 'float32') return view.getFloat32(offset, true);
  if (kind === 'float64') return view.getFloat64(offset, true);
  if (kind === 'int8') return view.getInt8(offset);
  if (kind === 'uint8') return view.getUint8(offset);
  if (kind === 'int16') return view.getInt16(offset, true);
  if (kind === 'uint16') return view.getUint16(offset, true);
  if (kind === 'uint32') return view.getUint32(offset, true);
  return view.getInt32(offset, true);
}

export function normalizePermissionPayload(permissions: unknown): Uint8Array {
  if (permissions instanceof Uint8Array) {
    return permissions;
  }
  if (typeof permissions === 'string') {
    return new TextEncoder().encode(permissions);
  }
  if (Array.isArray(permissions)) {
    for (const scope of permissions) {
      if (typeof scope !== 'string') {
        throw new TypeError('OFSL permission scopes must be strings');
      }
      if (scope.includes('\0')) {
        throw new TypeError('OFSL permission scopes must not contain NUL');
      }
    }
    return new TextEncoder().encode(JSON.stringify(permissions));
  }
  throw new TypeError('OFSL permissions must be Uint8Array, string, or readonly string[]');
}

export function normalizeInstance(instance: unknown): RawWasmInstanceLike {
  const raw = instance as RawWasmInstanceLike | null | undefined;
  if (raw?.exports || raw?.HEAPU8) return raw;
  if (raw?.instance?.exports) return raw.instance;
  throw new Error('Invalid OFSL WASM module instance');
}

export function captureWasmFunction(instance: RawWasmInstanceLike, name: string): WasmModuleExportFn | undefined {
  for (const candidate of [name, `_${name}`]) {
    const value = instance[candidate] ?? instance.exports?.[candidate];
    if (typeof value === 'function') return value as WasmModuleExportFn;
  }
  return undefined;
}

export function detectPtrSize(instance: RawWasmInstanceLike): 4 | 8 {
  if (instance.ptrSize === 8 || instance.pointerWidth === 8) return 8;
  if (instance.ptrSize === 4 || instance.pointerWidth === 4) return 4;
  if (instance.MEMORY64 === true || instance.wasmMemory64 === true) return 8;
  return 4;
}
