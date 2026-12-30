// 确定性向量输入编解码器：支持 hex/utf8/be32/concat 字节段与 typedArgs v1（含 $ofslU64/$ofslI64/$ofslBytesHex）。
import assert from 'node:assert/strict';
import type { MatrixMethodInfo, TypedArgsInput } from './types.js';

export const TYPED_ARGS_KIND = 'ofsl.matrix.typedArgs.v1' as const;
const OFSL_U64_TAG = '$ofslU64';
const OFSL_I64_TAG = '$ofslI64';
const OFSL_BYTES_HEX_TAG = '$ofslBytesHex';
const OFSL_RESOURCE_TAG = '$ofslResource';
const MAX_U64 = 18446744073709551615n;
const MIN_I64 = -9223372036854775808n;
const MAX_I64 = 9223372036854775807n;

/**
 * 解码单段编码对象 → Uint8Array。
 */
export function decodeSegment(spec: Record<string, unknown>): Uint8Array {
  if (spec == null || typeof spec !== 'object') {
    throw new Error('input 段必须是对象');
  }
  if ('hex' in spec) {
    return hexToBytes(String(spec.hex));
  }
  if ('utf8' in spec) {
    return new TextEncoder().encode(String(spec.utf8));
  }
  if ('be32' in spec) {
    const n = Number(spec.be32);
    assert.ok(Number.isInteger(n) && n >= 0 && n <= 0xffffffff, `be32 须为 uint32: ${String(spec.be32)}`);
    const buf = new Uint8Array(4);
    new DataView(buf.buffer).setUint32(0, n >>> 0, false);
    return buf;
  }
  throw new Error(`不支持的 input 段键: ${Object.keys(spec).join(', ')}`);
}

/**
 * 解码 concat 段数组并拼接为连续 Uint8Array。
 */
export function decodeConcat(parts: readonly Record<string, unknown>[]): Uint8Array {
  assert.ok(Array.isArray(parts), 'concat 必须是数组');
  const chunks = parts.map((part) => decodeSegment(part));
  const total = chunks.reduce((sum, c) => sum + c.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

/**
 * 解码向量 `input` 字段为 `Uint8Array` 或强秩序 `TypedArgsInput`。
 */
export function decodeInput(
  input: Record<string, unknown>,
  methodInfo?: MatrixMethodInfo,
): Uint8Array | TypedArgsInput {
  if (input == null || typeof input !== 'object') {
    throw new Error('input 必须是对象');
  }

  if ('args' in input) {
    const argsSpec = input.args as Record<string, unknown> | null;
    assert.ok(typeof argsSpec === 'object' && argsSpec !== null, 'input.args 必须是对象');
    const paramNames = methodInfo?.params ?? [];
    assert.ok(Array.isArray(paramNames), 'input.args 需要 IDL 参数名');
    if (paramNames.length === 0) {
      const extra = Object.keys(argsSpec);
      assert.equal(extra.length, 0, `input.args 包含未知参数: ${extra.join(', ')}`);
      return createTypedArgs([], [], methodInfo?.paramTypes ?? [], methodInfo?.namedTypes ?? {});
    }

    if (paramNames.length === 1) {
      const onlyName = paramNames[0];
      const spec = Object.hasOwn(argsSpec, onlyName) ? argsSpec[onlyName] : argsSpec;
      const value = decodeInputValue(spec);
      return createTypedArgs([onlyName], [value], methodInfo?.paramTypes ?? [], methodInfo?.namedTypes ?? {});
    }

    const argKeys = Object.keys(argsSpec);
    const missing = paramNames.filter((name) => !Object.hasOwn(argsSpec, name));
    assert.equal(missing.length, 0, `input.args 缺少参数: ${missing.join(', ')}`);
    const extra = argKeys.filter((name) => !paramNames.includes(name));
    assert.equal(extra.length, 0, `input.args 包含未知参数: ${extra.join(', ')}`);
    return createTypedArgs(
      paramNames,
      paramNames.map((name) => decodeInputValue(argsSpec[name])),
      methodInfo?.paramTypes ?? [],
      methodInfo?.namedTypes ?? {},
    );
  }

  return decodeInputSpec(input);
}

export function isTypedArgsInput(value: unknown): value is TypedArgsInput {
  return value != null && typeof value === 'object' && (value as TypedArgsInput).kind === TYPED_ARGS_KIND;
}

/**
 * 递归解码 JSON-line v2 的显式 typed tag，避免 i64/u64 经 Number 丢失精度。
 */
export function decodeTypedValue(value: unknown): unknown {
  if (value == null || typeof value !== 'object' || value instanceof Uint8Array) return value;
  if (Array.isArray(value)) return value.map((item) => decodeTypedValue(item));

  const record = value as Record<string, unknown>;
  const keys = Object.keys(record);
  const typedKeys = keys.filter((key) => [OFSL_U64_TAG, OFSL_I64_TAG, OFSL_BYTES_HEX_TAG].includes(key));
  if (typedKeys.length > 0) {
    if (keys.length !== 1 || typedKeys.length !== 1) {
      throw new Error('typed tag 必须是仅含一个 $ofslU64、$ofslI64 或 $ofslBytesHex 的对象');
    }
    const [tag] = typedKeys;
    const taggedValue = record[tag];
    if (tag === OFSL_U64_TAG) return parseCanonicalU64(taggedValue);
    if (tag === OFSL_I64_TAG) return parseCanonicalI64(taggedValue);
    return parseCanonicalBytesHex(taggedValue);
  }

  return Object.fromEntries(
    Object.entries(record).map(([key, item]) => [key, decodeTypedValue(item)]),
  );
}

/**
 * 递归编码 JSON-line v2 的 typed tag；BigInt 永不直接传给 `JSON.stringify`。
 */
export function encodeTypedValue(value: unknown): unknown {
  if (typeof value === 'bigint') {
    if (value < 0n) {
      assert.ok(value >= MIN_I64, `i64 超出范围: ${value}`);
      return { [OFSL_I64_TAG]: value.toString() };
    }
    assert.ok(value <= MAX_U64, `u64 超出范围: ${value}`);
    return { [OFSL_U64_TAG]: value.toString() };
  }
  if (value instanceof Uint8Array) return { [OFSL_BYTES_HEX_TAG]: bytesToHex(value) };
  if (value instanceof ArrayBuffer) return { [OFSL_BYTES_HEX_TAG]: bytesToHex(new Uint8Array(value)) };
  if (ArrayBuffer.isView(value)) {
    return { [OFSL_BYTES_HEX_TAG]: bytesToHex(new Uint8Array(value.buffer, value.byteOffset, value.byteLength)) };
  }
  if (Array.isArray(value)) return value.map((item) => encodeTypedValue(item));
  if (value != null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([key, item]) => [key, encodeTypedValue(item)]),
    );
  }
  return value;
}

/**
 * 将 hex 字符串解码为 Uint8Array。
 */
export function hexToBytes(hex: string): Uint8Array {
  const normalized = String(hex).replace(/\s+/g, '').toLowerCase();
  assert.match(normalized, /^[0-9a-f]*$/, `非法 hex: ${hex}`);
  assert.equal(normalized.length % 2, 0, `hex 长度须为偶数: ${hex}`);
  const out = new Uint8Array(normalized.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = Number.parseInt(normalized.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

/**
 * 将 Uint8Array 格式化为小写 hex 字符串。
 */
export function bytesToHex(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('hex');
}

function decodeInputSpec(spec: Record<string, unknown>): Uint8Array {
  if ('hex' in spec) return hexToBytes(String(spec.hex));
  if ('utf8' in spec) return new TextEncoder().encode(String(spec.utf8));
  if ('be32' in spec) return decodeSegment(spec);
  if ('concat' in spec) return decodeConcat(spec.concat as Record<string, unknown>[]);
  throw new Error(`input 须含 hex、utf8 或 concat: ${JSON.stringify(spec)}`);
}

function decodeInputValue(spec: unknown): unknown {
  if (spec == null || typeof spec !== 'object') return spec;
  if (isEncodedBytesSpec(spec)) {
    return decodeInputSpec(spec as Record<string, unknown>);
  }
  if (Array.isArray(spec)) return spec.map((item) => decodeInputValue(item));
  const record = spec as Record<string, unknown>;
  if (Object.keys(record).length === 1 && Object.hasOwn(record, OFSL_RESOURCE_TAG)) {
    if (typeof record[OFSL_RESOURCE_TAG] !== 'string' || (record[OFSL_RESOURCE_TAG] as string).length === 0) {
      throw new Error(`${OFSL_RESOURCE_TAG} 必须是非空字符串 token`);
    }
    return record;
  }
  if (Object.keys(record).some((key) => [OFSL_U64_TAG, OFSL_I64_TAG, OFSL_BYTES_HEX_TAG].includes(key))) {
    return decodeTypedValue(record);
  }
  if (!isPlainRecord(record)) return record;
  return Object.fromEntries(
    Object.entries(record).map(([key, item]) => [key, decodeInputValue(item)]),
  );
}

function isPlainRecord(value: object): boolean {
  const prototype = Object.getPrototypeOf(value) as object | null;
  return prototype === Object.prototype || prototype === null;
}

function isEncodedBytesSpec(spec: unknown): boolean {
  if (spec == null || typeof spec !== 'object' || Array.isArray(spec)) return false;
  const keys = Object.keys(spec);
  return keys.length === 1 && ['hex', 'utf8', 'be32', 'concat'].includes(keys[0]);
}

function createTypedArgs(
  names: string[],
  values: unknown[],
  descriptors: unknown[],
  namedTypes: Record<string, unknown>,
): TypedArgsInput {
  return {
    kind: TYPED_ARGS_KIND,
    names,
    values,
    descriptors,
    namedTypes,
    named: Object.fromEntries(names.map((name, index) => [name, values[index]])),
  };
}

function parseCanonicalU64(value: unknown): bigint {
  assert.equal(typeof value, 'string', '$ofslU64 必须是十进制字符串');
  const str = value as string;
  assert.match(str, /^(?:0|[1-9][0-9]*)$/, `$ofslU64 不是 canonical 十进制: ${str}`);
  const parsed = BigInt(str);
  assert.ok(parsed <= MAX_U64, `$ofslU64 超出范围: ${str}`);
  return parsed;
}

function parseCanonicalI64(value: unknown): bigint {
  assert.equal(typeof value, 'string', '$ofslI64 必须是十进制字符串');
  const str = value as string;
  assert.match(str, /^(?:0|-[1-9][0-9]*|[1-9][0-9]*)$/, `$ofslI64 不是 canonical 十进制: ${str}`);
  const parsed = BigInt(str);
  assert.ok(parsed >= MIN_I64 && parsed <= MAX_I64, `$ofslI64 超出范围: ${str}`);
  return parsed;
}

function parseCanonicalBytesHex(value: unknown): Uint8Array {
  assert.equal(typeof value, 'string', '$ofslBytesHex 必须是小写 hex 字符串');
  const str = value as string;
  assert.match(str, /^[0-9a-f]*$/, `$ofslBytesHex 不是 canonical 小写 hex: ${str}`);
  assert.equal(str.length % 2, 0, `$ofslBytesHex 长度须为偶数: ${str}`);
  const out = new Uint8Array(str.length / 2);
  for (let index = 0; index < out.length; index += 1) {
    out[index] = Number.parseInt(str.slice(index * 2, index * 2 + 2), 16);
  }
  return out;
}
