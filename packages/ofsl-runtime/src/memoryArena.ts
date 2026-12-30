// OFSL 跨边界内存：集中处理 pointer 宽度、线性内存偏移和 arena 生命周期。

import type { OfslHandle, WasmMemoryCarrier } from './runtimeTypes.js';

export class MemoryArena {
  readonly wasm: WasmMemoryCarrier;
  private readonly allocations: Set<OfslHandle>;

  constructor(wasm: WasmMemoryCarrier) {
    this.wasm = wasm;
    this.allocations = new Set();
  }

  alloc(size: number | bigint): OfslHandle {
    const normalizedSize = normalizeSize(size);
    const rawPointer = this.wasm.getExport('ofsn_alloc')(toU64Arg(normalizedSize)) as OfslHandle;
    const ptr = normalizePointerValue(
      rawPointer,
      pointerSizeFor(this.wasm, rawPointer),
      'allocated pointer',
    );
    if (isZeroPointer(ptr) && normalizedSize !== 0) {
      throw this.wasm.toError(this.wasm.moduleName, -6);
    }
    this.allocations.add(ptr);
    return ptr;
  }

  free(ptr: number | bigint): void {
    const normalizedPtr = normalizePointerValue(ptr, pointerSizeFor(this.wasm, ptr), 'pointer');
    if (!this.allocations.has(normalizedPtr) && !isZeroPointer(normalizedPtr)) {
      return;
    }
    this.wasm.getExport('ofsn_free')(normalizedPtr);
    this.allocations.delete(normalizedPtr);
  }

  write(ptr: number | bigint, data: Uint8Array): void {
    if (!(data instanceof Uint8Array)) throw new TypeError('MemoryArena.write expects Uint8Array');
    const normalizedPtr = normalizeHeapOffset(this.wasm, ptr, data.byteLength, 'memory write');
    this.wasm.heapU8.set(data, normalizedPtr);
  }

  read(ptr: number | bigint, length: number): Uint8Array {
    const normalizedLength = normalizeSize(length);
    const normalizedPtr = normalizeHeapOffset(this.wasm, ptr, normalizedLength, 'memory read');
    if (normalizedLength === 0) return new Uint8Array();
    return new Uint8Array(this.wasm.heapU8.slice(normalizedPtr, addPointerOffset(normalizedPtr, normalizedLength) as number));
  }

  readPtr(ptr: number | bigint): OfslHandle {
    const pointerSize = pointerSizeFor(this.wasm, ptr);
    const normalizedPtr = normalizeHeapOffset(this.wasm, ptr, pointerSize, 'pointer read');
    if (pointerSize === 8) {
      const value = this.wasm.dataView.getBigUint64(normalizedPtr, true);
      if (value > BigInt(Number.MAX_SAFE_INTEGER)) return value;
      return Number(value);
    }
    return this.wasm.dataView.getUint32(normalizedPtr, true);
  }

  readU64(ptr: number | bigint): bigint {
    return this.wasm.dataView.getBigUint64(normalizeHeapOffset(this.wasm, ptr, 8, 'uint64 read'), true);
  }

  readI64(ptr: number | bigint): bigint {
    return this.wasm.dataView.getBigInt64(normalizeHeapOffset(this.wasm, ptr, 8, 'int64 read'), true);
  }

  readU64AsSafeNumber(ptr: number | bigint): number {
    const value = this.readU64(ptr);
    if (value > BigInt(Number.MAX_SAFE_INTEGER)) {
      throw new RangeError(`uint64 value ${value} exceeds Number.MAX_SAFE_INTEGER`);
    }
    return Number(value);
  }

  readI32(ptr: number | bigint): number {
    return this.wasm.dataView.getInt32(normalizeHeapOffset(this.wasm, ptr, 4, 'int32 read'), true);
  }

  readCString(ptr: number | bigint): string {
    const heap = this.wasm.heapU8;
    const normalizedPtr = normalizeHeapOffset(this.wasm, ptr, 0, 'C string read');
    let end = normalizedPtr;
    while (end < heap.length && heap[end] !== 0) end += 1;
    return new TextDecoder('utf-8', { ignoreBOM: true }).decode(heap.slice(normalizedPtr, end));
  }

  releaseAll(): void {
    const pending = [...this.allocations].reverse();
    let firstError: unknown;
    let hasError = false;
    for (const ptr of pending) {
      try {
        this.free(ptr);
      } catch (error) {
        if (!hasError) {
          firstError = error;
          hasError = true;
        }
      }
    }
    if (hasError) {
      throw firstError;
    }
  }
}

export function pointerSizeFor(wasm: WasmMemoryCarrier | null | undefined, pointer?: unknown): 4 | 8 {
  const explicitSize = wasm?.ptrSize ?? wasm?.pointerWidth;
  if (explicitSize === 4 || explicitSize === 8) return explicitSize;
  // WHY：轻量测试宿主可能只返回 bigint；按返回载体推断 memory64，避免截断。
  return typeof pointer === 'bigint' ? 8 : 4;
}

export function nullPointerFor(wasm: WasmMemoryCarrier): OfslHandle {
  return pointerSizeFor(wasm) === 8 ? 0n : 0;
}

export function normalizePointerValue(pointer: unknown, pointerSize: 4 | 8, label = 'pointer'): OfslHandle {
  if (pointerSize !== 4 && pointerSize !== 8) {
    throw new RangeError(`${label} has unsupported pointer width ${String(pointerSize)}`);
  }
  const maxPointer = pointerSize === 8 ? 0xffffffffffffffffn : 0xffffffffn;
  if (typeof pointer === 'bigint') {
    if (pointer < 0n || pointer > maxPointer) {
      throw new RangeError(`${label} ${pointer} is outside ${pointerSize * 8}-bit pointer range`);
    }
    return pointerSize === 8 ? pointer : Number(pointer);
  }
  if (typeof pointer !== 'number' || !Number.isSafeInteger(pointer) || pointer < 0 || BigInt(pointer) > maxPointer) {
    throw new RangeError(`${label} ${String(pointer)} is not a safe pointer`);
  }
  return pointer;
}

export function normalizeHeapOffset(
  wasm: WasmMemoryCarrier,
  pointer: unknown,
  length: number | bigint,
  label: string,
): number {
  const normalizedPointer = normalizePointerValue(pointer, pointerSizeFor(wasm, pointer), label);
  const normalizedLength = normalizeSize(length);
  const heap = wasm.heapU8;
  if (!Number.isSafeInteger(heap.byteLength) || heap.byteLength < 0) {
    throw new RangeError('Invalid WASM memory heap byteLength');
  }
  const pointerBigInt = typeof normalizedPointer === 'bigint'
    ? normalizedPointer
    : BigInt(normalizedPointer);
  const heapLength = BigInt(heap.byteLength);
  const lengthBigInt = BigInt(normalizedLength);
  if (pointerBigInt > heapLength || lengthBigInt > heapLength - pointerBigInt) {
    throw new RangeError(`${label} ${pointerBigInt} with length ${lengthBigInt} is outside linear memory`);
  }
  // WHY：DataView/TypedArray 只接受 Number 偏移，转换前已用 bigint 完成边界判定。
  return Number(pointerBigInt);
}

export function addPointerOffset(pointer: OfslHandle, length: number): OfslHandle {
  return typeof pointer === 'bigint' ? pointer + BigInt(length) : pointer + length;
}

export function isZeroPointer(pointer: unknown): boolean {
  return pointer === 0 || pointer === 0n;
}

export function normalizeSize(size: unknown): number {
  if (typeof size === 'bigint') {
    if (size > BigInt(Number.MAX_SAFE_INTEGER) || size < 0n) {
      throw new RangeError(`size ${size} exceeds Number.MAX_SAFE_INTEGER`);
    }
    return Number(size);
  }
  if (typeof size !== 'number' || !Number.isSafeInteger(size) || size < 0) {
    throw new RangeError(`invalid allocation size ${String(size)}`);
  }
  return size;
}

export function toU64Arg(value: number | bigint): bigint {
  return typeof value === 'bigint' ? value : BigInt(value);
}
