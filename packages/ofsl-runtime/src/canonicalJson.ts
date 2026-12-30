// OFSL canonical JSON 编解码：按 IDL logical type 在复合边界生成稳定 UTF-8 JSON 文本。

import {
  DEFAULT_CANONICAL_JSON_LIMITS,
  assertCanonicalJsonByteLimit,
  assertCanonicalJsonString,
  assertCanonicalText,
  assertNoDuplicateObjectKeys,
  compareUtf8,
  decodeBase64,
  encodeBase64,
  hasUnpairedSurrogate,
  type CanonicalJsonLimits,
} from './canonicalJsonInternals.js';

/** IDL primitive type 名称。 */
export type OfslPrimitiveTypeName =
  | 'void'
  | 'bool'
  | 'int32'
  | 'uint32'
  | 'int64'
  | 'uint64'
  | 'float32'
  | 'float64'
  | 'string'
  | 'bytes';

/** IDL named alias；canonical JSON 按其 target 复用同一逻辑类型编解码。 */
export interface OfslAliasType {
  kind: 'alias';
  target: OfslLogicalTypeRef;
}

/** IDL named struct 形态。 */
export interface OfslStructType {
  kind: 'struct';
  fields: Array<{ name: string; type: OfslLogicalTypeRef }>;
}

/** IDL named enum 形态；运行时只接受 IDL 明示值闭集。 */
export interface OfslEnumType {
  kind: 'enum';
  values: Array<{ name: string; value: number }>;
}

/** canonical JSON 可解析的 IDL named type。 */
export type OfslNamedType = OfslStructType | OfslEnumType | OfslAliasType;

/** IDL logical type 引用：兼容当前 JSON IDL typeRef 形态。 */
export type OfslLogicalTypeRef =
  | string
  | { type: OfslPrimitiveTypeName; ownership?: 'caller' | 'transfer' | 'borrow' }
  | { type: 'json_value'; ownership?: 'caller' | 'transfer' | 'borrow' }
  | { type: string; ownership?: 'caller' | 'transfer' | 'borrow' }
  | { type: 'array'; items: OfslLogicalTypeRef }
  | { type: 'set'; items: OfslLogicalTypeRef }
  | { type: 'map'; key: { type: 'string' }; value: OfslLogicalTypeRef }
  | { type: 'optional'; item: OfslLogicalTypeRef }
  | OfslNamedType;

/** canonical JSON 预算；所有字段必须是非负 JavaScript safe integer，深度和节点数不得为零。 */
export type OfslCanonicalJsonLimits = CanonicalJsonLimits;

/** canonical JSON helper 选项：提供 IDL types 表以解析 named type。 */
export interface OfslCanonicalJsonOptions {
  types?: Record<string, OfslNamedType>;
  namedTypes?: Record<string, OfslNamedType>;
  profile?: 'v1' | 'v2';
  limits?: OfslCanonicalJsonLimits;
}

interface CanonicalJsonContext {
  profile: 'v1' | 'v2';
  types: Record<string, OfslNamedType>;
  limits: CanonicalJsonLimits;
  decodedUnknownFields: WeakMap<object, Record<string, unknown>>;
}

interface CanonicalNumberBox {
  [CANONICAL_NUMBER]: true;
  kind: 'float32' | 'float64';
  value: number;
}

const I64_MIN = -(1n << 63n);
const I64_MAX = (1n << 63n) - 1n;
const U64_MAX = (1n << 64n) - 1n;
const I8_MIN = -(1n << 7n);
const I8_MAX = (1n << 7n) - 1n;
const U8_MAX = (1n << 8n) - 1n;
const I16_MIN = -(1n << 15n);
const I16_MAX = (1n << 15n) - 1n;
const U16_MAX = (1n << 16n) - 1n;
const U32_MAX = (1n << 32n) - 1n;
const CANONICAL_NUMBER = Symbol('ofsl.canonicalNumber');

const primitiveJsonTypes = new Set([
  'bool', 'int8', 'uint8', 'int16', 'uint16', 'int32', 'uint32', 'int64', 'uint64', 'float32', 'float64', 'string', 'bytes',
]);

// 按 IDL logical type 编码复合边界 canonical JSON；浮点使用 shortest-round-trip 与统一指数窗口。
export function encodeOfslCanonicalJson(
  typeRef: OfslLogicalTypeRef,
  value: unknown,
  options: OfslCanonicalJsonOptions = {},
): string {
  const context = createCanonicalJsonContext(options);
  const typedValue = encodeLogicalValue(typeRef, value, context, '$');
  const output = stringifyCanonicalJsonValue(typedValue);
  assertCanonicalJsonByteLimit(output, context.limits, 'output');
  return output;
}

// 按 IDL logical type 严格解码 canonical JSON；输入存在重复 key、额外空白或非 canonical number/string 拼写时 fail-fast。
export function decodeOfslCanonicalJson(
  typeRef: OfslLogicalTypeRef,
  json: string | Uint8Array,
  options: OfslCanonicalJsonOptions = {},
): unknown {
  const context = createCanonicalJsonContext(options);
  const text = normalizeJsonInput(json, context.limits);
  assertNoDuplicateObjectKeys(text, context.limits);
  const parsed = JSON.parse(text) as unknown;
  const value = decodeLogicalValue(typeRef, parsed, context, '$');
  const canonical = stringifyCanonicalJsonValue(encodeLogicalValue(typeRef, value, context, '$'));
  if (text !== canonical) {
    throw new SyntaxError('non-canonical JSON');
  }
  return value;
}

function createCanonicalJsonContext(options: OfslCanonicalJsonOptions): CanonicalJsonContext {
  const canonicalOptions = options ?? {};
  const profile = canonicalOptions.profile ?? 'v1';
  if (profile !== 'v1' && profile !== 'v2') {
    throw new TypeError(`unknown canonical JSON profile: ${String(profile)}`);
  }
  return {
    profile,
    types: canonicalOptions.types ?? canonicalOptions.namedTypes ?? {},
    limits: normalizeCanonicalJsonLimits(canonicalOptions.limits),
    decodedUnknownFields: new WeakMap(),
  };
}

function normalizeJsonInput(json: unknown, limits: CanonicalJsonLimits): string {
  if (typeof json === 'string') {
    if (hasUnpairedSurrogate(json)) throw new TypeError('canonical JSON input must be well-formed UTF-16');
    assertCanonicalJsonByteLimit(json, limits, 'input');
    return json;
  }
  if (json instanceof Uint8Array) {
    assertCanonicalJsonByteLimit(json.byteLength, limits, 'input');
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(json);
    } catch (error) {
      throw new SyntaxError(`invalid UTF-8 JSON input: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  throw new TypeError('canonical JSON input must be a string or Uint8Array');
}

function normalizeCanonicalJsonLimits(rawLimits: unknown): CanonicalJsonLimits {
  if (rawLimits === undefined) return DEFAULT_CANONICAL_JSON_LIMITS;
  if (!rawLimits || typeof rawLimits !== 'object' || Array.isArray(rawLimits)) {
    throw new TypeError('canonical JSON limits must be a plain object');
  }
  const prototype = Object.getPrototypeOf(rawLimits);
  if (prototype !== Object.prototype && prototype !== null) {
    throw new TypeError('canonical JSON limits must be a plain object');
  }
  const obj = rawLimits as Record<string, unknown>;
  const allowed = new Set(Object.keys(DEFAULT_CANONICAL_JSON_LIMITS));
  for (const key of Reflect.ownKeys(obj)) {
    if (typeof key !== 'string' || !allowed.has(key)) {
      throw new TypeError(`unknown canonical JSON limit ${String(key)}`);
    }
    const descriptor = Object.getOwnPropertyDescriptor(obj, key);
    if (!descriptor || !Object.hasOwn(descriptor, 'value') || !descriptor.enumerable) {
      throw new TypeError(`canonical JSON limit ${key} must be a data property`);
    }
  }
  const limits: CanonicalJsonLimits = { ...DEFAULT_CANONICAL_JSON_LIMITS };
  for (const key of allowed as Set<keyof CanonicalJsonLimits>) {
    if (!Object.hasOwn(obj, key)) continue;
    const value = obj[key];
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
      throw new RangeError(`canonical JSON limit ${key} must be a non-negative safe integer`);
    }
    if ((key === 'maxDepth' || key === 'maxNodes') && value === 0) {
      throw new RangeError(`canonical JSON limit ${key} must be nonzero`);
    }
    limits[key] = value;
  }
  return limits;
}

function consumeCanonicalJsonNode(
  context: CanonicalJsonContext,
  state: { nodes: number },
  path: string,
  depth: number,
): void {
  if (depth > context.limits.maxDepth) {
    throw new RangeError(`${path}: canonical JSON depth limit exceeded`);
  }
  state.nodes += 1;
  if (state.nodes > context.limits.maxNodes) {
    throw new RangeError(`${path}: canonical JSON node limit exceeded`);
  }
}

function encodeLogicalValue(typeRef: OfslLogicalTypeRef, value: unknown, context: CanonicalJsonContext, path: string): unknown {
  const type = resolveLogicalType(typeRef, context, path);
  if ('kind' in type) {
    if (type.kind === 'struct') return encodeStructValue(type, value, context, path);
    if (type.kind === 'enum') return encodeEnumValue(type, value, path);
    throw new TypeError(`${path}: unsupported named type kind ${String((type as { kind: unknown }).kind)}`);
  }

  switch (type.type) {
    case 'bool': return expectBoolean(value, path);
    case 'int8': return Number(normalizeBoundedInteger(value, I8_MIN, I8_MAX, 'int8', path));
    case 'uint8': return Number(normalizeBoundedInteger(value, 0n, U8_MAX, 'uint8', path));
    case 'int16': return Number(normalizeBoundedInteger(value, I16_MIN, I16_MAX, 'int16', path));
    case 'uint16': return Number(normalizeBoundedInteger(value, 0n, U16_MAX, 'uint16', path));
    case 'int32': return Number(normalizeBoundedInteger(value, -(1n << 31n), (1n << 31n) - 1n, 'int32', path));
    case 'uint32': return Number(normalizeBoundedInteger(value, 0n, U32_MAX, 'uint32', path));
    case 'int64': return normalizeBoundedInteger(value, I64_MIN, I64_MAX, 'int64', path).toString();
    case 'uint64': return normalizeBoundedInteger(value, 0n, U64_MAX, 'uint64', path).toString();
    case 'float32': return makeCanonicalNumber('float32', normalizeFloatValue(Math.fround(expectNumber(value, path)), path));
    case 'float64': return makeCanonicalNumber('float64', normalizeFloatValue(expectNumber(value, path), path));
    case 'string': return expectString(value, path);
    case 'bytes': return encodeBase64(expectBytes(value, path), context.profile);
    case 'array': return encodeArrayValue(type as { items: OfslLogicalTypeRef }, value, context, path);
    case 'set': return encodeSetValue(type as { items: OfslLogicalTypeRef }, value, context, path);
    case 'map': return encodeMapValue(type as { key?: { type?: string }; value: OfslLogicalTypeRef }, value, context, path);
    case 'optional': return value === null ? null : encodeLogicalValue((type as { item: OfslLogicalTypeRef }).item, value, context, path);
    case 'json_value': return normalizeJsonValue(value, path, context);
    case 'void': throw new TypeError(`${path}: void is not valid inside canonical JSON`);
    default: throw new TypeError(`${path}: unsupported logical type ${type.type}`);
  }
}

function decodeLogicalValue(typeRef: OfslLogicalTypeRef, value: unknown, context: CanonicalJsonContext, path: string): unknown {
  const type = resolveLogicalType(typeRef, context, path);
  if ('kind' in type) {
    if (type.kind === 'struct') return decodeStructValue(type, value, context, path);
    if (type.kind === 'enum') return decodeEnumValue(type, value, path);
    throw new TypeError(`${path}: unsupported named type kind ${String((type as { kind: unknown }).kind)}`);
  }

  switch (type.type) {
    case 'bool': return expectBoolean(value, path);
    case 'int8': return Number(decodeJsonInteger(value, I8_MIN, I8_MAX, 'int8', path, false));
    case 'uint8': return Number(decodeJsonInteger(value, 0n, U8_MAX, 'uint8', path, false));
    case 'int16': return Number(decodeJsonInteger(value, I16_MIN, I16_MAX, 'int16', path, false));
    case 'uint16': return Number(decodeJsonInteger(value, 0n, U16_MAX, 'uint16', path, false));
    case 'int32': return Number(decodeJsonInteger(value, -(1n << 31n), (1n << 31n) - 1n, 'int32', path, false));
    case 'uint32': return Number(decodeJsonInteger(value, 0n, U32_MAX, 'uint32', path, false));
    case 'int64': return decodeJsonInteger(value, I64_MIN, I64_MAX, 'int64', path, true);
    case 'uint64': return decodeJsonInteger(value, 0n, U64_MAX, 'uint64', path, true);
    case 'float32': return normalizeFloatValue(Math.fround(expectNumber(value, path)), path);
    case 'float64': return normalizeFloatValue(expectNumber(value, path), path);
    case 'string': return expectString(value, path);
    case 'bytes': return decodeBase64(expectString(value, path), path, context.profile);
    case 'array': return decodeArrayValue(type as { items: OfslLogicalTypeRef }, value, context, path);
    case 'set': return decodeSetValue(type as { items: OfslLogicalTypeRef }, value, context, path);
    case 'map': return decodeMapValue(type as { key?: { type?: string }; value: OfslLogicalTypeRef }, value, context, path);
    case 'optional': return value === null ? null : decodeLogicalValue((type as { item: OfslLogicalTypeRef }).item, value, context, path);
    case 'json_value': return normalizeJsonValue(value, path, context);
    case 'void': throw new TypeError(`${path}: void is not valid inside canonical JSON`);
    default: throw new TypeError(`${path}: unsupported logical type ${type.type}`);
  }
}

function resolveLogicalType(
  typeRef: OfslLogicalTypeRef,
  context: CanonicalJsonContext,
  path: string,
  aliases = new Set<string>(),
): Exclude<OfslLogicalTypeRef, string | OfslAliasType> {
  if (typeof typeRef === 'string') {
    return resolveLogicalType({ type: typeRef }, context, path, aliases);
  }
  if (!typeRef || typeof typeRef !== 'object') {
    throw new TypeError(`${path}: logical type must be an object`);
  }
  if ('kind' in typeRef && typeRef.kind) {
    if (typeRef.kind === 'alias') {
      return resolveLogicalType(typeRef.target, context, path, aliases);
    }
    return typeRef;
  }
  const typed = typeRef as { type?: unknown };
  if (typeof typed.type !== 'string') {
    throw new TypeError(`${path}: logical type must carry type`);
  }
  if (primitiveJsonTypes.has(typed.type) || typed.type === 'array' || typed.type === 'map' || typed.type === 'optional' || typed.type === 'void') {
    return typeRef as Exclude<OfslLogicalTypeRef, string | OfslAliasType>;
  }
  if (typed.type === 'set') {
    if (context.profile !== 'v2') throw new TypeError(`${path}: set requires canonical JSON v2 profile`);
    return typeRef as Exclude<OfslLogicalTypeRef, string | OfslAliasType>;
  }
  if (typed.type === 'json_value') {
    if (context.profile !== 'v2') throw new TypeError(`${path}: json_value requires canonical JSON v2 profile`);
    return typeRef as Exclude<OfslLogicalTypeRef, string | OfslAliasType>;
  }

  const named = context.types[typed.type];
  if (!named) {
    throw new TypeError(`${path}: unknown named type ${typed.type}`);
  }
  if (named.kind === 'alias') {
    if (aliases.has(typed.type)) {
      throw new TypeError(`${path}: cyclic named type alias ${typed.type}`);
    }
    const nextAliases = new Set(aliases);
    nextAliases.add(typed.type);
    return resolveLogicalType(named.target, context, path, nextAliases);
  }
  return named;
}

function encodeEnumValue(type: OfslEnumType, value: unknown, path: string): number {
  return expectEnumValue(type, value, path);
}

function decodeEnumValue(type: OfslEnumType, value: unknown, path: string): number {
  return expectEnumValue(type, value, path);
}

function expectEnumValue(type: OfslEnumType, value: unknown, path: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value)) {
    throw new TypeError(`${path}: enum integer value expected`);
  }
  if (!(type.values ?? []).some((entry) => entry?.value === value)) {
    throw new RangeError(`${path}: unknown enum value ${String(value)}`);
  }
  return value;
}

function encodeStructValue(
  type: OfslStructType,
  value: unknown,
  context: CanonicalJsonContext,
  path: string,
): Record<string, unknown> {
  const object = expectPlainObject(value, path);
  const fields = type.fields ?? [];
  const fieldNames = new Set(fields.map((field) => field.name));
  for (const key of Object.keys(object)) {
    if (!fieldNames.has(key)) throw new TypeError(`${path}: unknown field ${key}`);
  }

  const result = Object.create(null) as Record<string, unknown>;
  for (const field of fields) {
    if (!Object.prototype.hasOwnProperty.call(object, field.name)) {
      throw new TypeError(`${path}: missing required field ${field.name}`);
    }
    result[field.name] = encodeLogicalValue(field.type, object[field.name], context, `${path}.${field.name}`);
  }
  // WHY：higher-minor 未知字段只参与原输入的 canonical 校验，不暴露给调用方，也不放宽普通 encode。
  const decodedUnknownFields = context.decodedUnknownFields.get(object);
  if (decodedUnknownFields) {
    for (const [key, item] of Object.entries(decodedUnknownFields)) {
      result[key] = item;
    }
  }
  return result;
}

function decodeStructValue(
  type: OfslStructType,
  value: unknown,
  context: CanonicalJsonContext,
  path: string,
): Record<string, unknown> {
  const object = expectPlainObject(value, path);
  const fields = type.fields ?? [];
  const fieldNames = new Set(fields.map((field) => field.name));
  const unknownFields = Object.create(null) as Record<string, unknown>;
  for (const key of Object.keys(object)) {
    if (!fieldNames.has(key)) {
      assertCanonicalText(key, `${path}.${key}`, 'field name');
      unknownFields[key] = normalizeUnknownJsonValue(object[key], `${path}.${key}`);
    }
  }

  const result: Record<string, unknown> = {};
  for (const field of fields) {
    if (!Object.prototype.hasOwnProperty.call(object, field.name)) {
      throw new TypeError(`${path}: missing required field ${field.name}`);
    }
    defineOwnDataProperty(
      result,
      field.name,
      decodeLogicalValue(field.type, object[field.name], context, `${path}.${field.name}`),
    );
  }
  if (Object.keys(unknownFields).length > 0) {
    context.decodedUnknownFields.set(result, unknownFields);
  }
  return result;
}

function encodeArrayValue(type: { items: OfslLogicalTypeRef }, value: unknown, context: CanonicalJsonContext, path: string): unknown[] {
  if (!Array.isArray(value)) throw new TypeError(`${path}: array value expected`);
  return value.map((item, index) => encodeLogicalValue(type.items, item, context, `${path}[${index}]`));
}

function decodeArrayValue(type: { items: OfslLogicalTypeRef }, value: unknown, context: CanonicalJsonContext, path: string): unknown[] {
  if (!Array.isArray(value)) throw new TypeError(`${path}: array JSON value expected`);
  return value.map((item, index) => decodeLogicalValue(type.items, item, context, `${path}[${index}]`));
}

function encodeSetValue(type: { items: OfslLogicalTypeRef }, value: unknown, context: CanonicalJsonContext, path: string): unknown[] {
  if (!(value instanceof Set)) throw new TypeError(`${path}: set value expected`);
  const encoded = [...value].map((item, index) => encodeLogicalValue(type.items, item, context, `${path}[${index}]`));
  const sortable = encoded.map((item) => ({ item, canonical: stringifyCanonicalJsonValue(item) }));
  sortable.sort((left, right) => compareUtf8(left.canonical, right.canonical));
  for (let index = 1; index < sortable.length; index += 1) {
    if (sortable[index - 1].canonical === sortable[index].canonical) {
      throw new TypeError(`${path}: set contains duplicate canonical value`);
    }
  }
  return sortable.map((entry) => entry.item);
}

function decodeSetValue(type: { items: OfslLogicalTypeRef }, value: unknown, context: CanonicalJsonContext, path: string): Set<unknown> {
  if (!Array.isArray(value)) throw new TypeError(`${path}: set JSON array expected`);
  const decoded: unknown[] = [];
  let previous: string | null = null;
  for (let index = 0; index < value.length; index += 1) {
    const item = decodeLogicalValue(type.items, value[index], context, `${path}[${index}]`);
    const canonical = stringifyCanonicalJsonValue(encodeLogicalValue(type.items, item, context, `${path}[${index}]`));
    if (previous !== null && compareUtf8(previous, canonical) >= 0) {
      throw new SyntaxError(`${path}: canonical set must be strictly sorted without duplicates`);
    }
    previous = canonical;
    decoded.push(item);
  }
  return new Set(decoded);
}

function encodeMapValue(
  type: { key?: { type?: string }; value: OfslLogicalTypeRef },
  value: unknown,
  context: CanonicalJsonContext,
  path: string,
): Record<string, unknown> {
  if (type.key?.type !== 'string') throw new TypeError(`${path}: map key type must be string`);
  const result = Object.create(null) as Record<string, unknown>;
  const entries = value instanceof Map
    ? [...value.entries()]
    : Object.entries(expectPlainObject(value, path));
  for (const [key, item] of entries) {
    if (typeof key !== 'string') throw new TypeError(`${path}: map key must be string`);
    assertCanonicalText(key, `${path}.${key}`, 'map key');
    result[key] = encodeLogicalValue(type.value, item, context, `${path}.${key}`);
  }
  return result;
}

function decodeMapValue(
  type: { key?: { type?: string }; value: OfslLogicalTypeRef },
  value: unknown,
  context: CanonicalJsonContext,
  path: string,
): Record<string, unknown> {
  if (type.key?.type !== 'string') throw new TypeError(`${path}: map key type must be string`);
  const object = expectPlainObject(value, path);
  const result = Object.create(null) as Record<string, unknown>;
  for (const key of Object.keys(object)) {
    assertCanonicalText(key, `${path}.${key}`, 'map key');
    result[key] = decodeLogicalValue(type.value, object[key], context, `${path}.${key}`);
  }
  return result;
}

function normalizeUnknownJsonValue(value: unknown, path: string): unknown {
  if (value === null || typeof value === 'boolean') return value;
  if (typeof value === 'number') {
    const normalized = normalizeFloatValue(value, path);
    if (Number.isInteger(normalized) && !Number.isSafeInteger(normalized)) {
      throw new RangeError(`${path}: JSON integer must be a safe integer`);
    }
    return normalized;
  }
  if (typeof value === 'string') return expectString(value, path);
  if (Array.isArray(value)) {
    return value.map((item, index) => normalizeUnknownJsonValue(item, `${path}[${index}]`));
  }
  if (value && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    const result = Object.create(null) as Record<string, unknown>;
    for (const key of Object.keys(obj)) {
      assertCanonicalText(key, `${path}.${key}`, 'object key');
      result[key] = normalizeUnknownJsonValue(obj[key], `${path}.${key}`);
    }
    return result;
  }
  throw new TypeError(`${path}: JSON value expected`);
}

function defineOwnDataProperty(object: Record<string, unknown>, key: string, value: unknown): void {
  Object.defineProperty(object, key, {
    configurable: true,
    enumerable: true,
    value,
    writable: true,
  });
}

function expectPlainObject(value: unknown, path: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value) || value instanceof ArrayBuffer || ArrayBuffer.isView(value)) {
    throw new TypeError(`${path}: object value expected`);
  }
  return value as Record<string, unknown>;
}

function normalizeJsonValue(value: unknown, path: string, context: CanonicalJsonContext): unknown {
  return normalizeJsonValueNode(value, path, context, { active: new WeakSet(), nodes: 0 }, 0);
}

function normalizeJsonValueNode(
  value: unknown,
  path: string,
  context: CanonicalJsonContext,
  state: { active: WeakSet<object>; nodes: number },
  depth: number,
): unknown {
  consumeCanonicalJsonNode(context, state, path, depth);
  if (value === null) return null;
  if (Array.isArray(value)) {
    if (Object.getPrototypeOf(value) !== Array.prototype) {
      throw new TypeError(`${path}: JSON array must use the standard Array prototype`);
    }
    const lengthDescriptor = Object.getOwnPropertyDescriptor(value, 'length');
    if (!lengthDescriptor || !Object.hasOwn(lengthDescriptor, 'value')) {
      throw new TypeError(`${path}: JSON array length must be a data property`);
    }
    const length = lengthDescriptor.value as number;
    for (const key of Reflect.ownKeys(value)) {
      if (typeof key === 'symbol') throw new TypeError(`${path}: JSON array must not contain symbol properties`);
      if (key === 'length') continue;
      if (!isCanonicalArrayIndex(key, length)) throw new TypeError(`${path}: JSON array contains an unsupported property ${key}`);
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (!descriptor || !Object.hasOwn(descriptor, 'value') || !descriptor.enumerable) {
        throw new TypeError(`${path}[${key}]: JSON array item must be an enumerable data property`);
      }
    }
    if (state.active.has(value)) throw new TypeError(`${path}: circular JSON value`);
    state.active.add(value);
    try {
      const result = new Array<unknown>(length);
      for (let index = 0; index < length; index += 1) {
        const key = String(index);
        const descriptor = Object.getOwnPropertyDescriptor(value, key);
        if (!descriptor || !Object.hasOwn(descriptor, 'value')) {
          throw new TypeError(`${path}: sparse JSON array is not allowed`);
        }
        result[index] = normalizeJsonValueNode(descriptor.value, `${path}[${index}]`, context, state, depth + 1);
      }
      return result;
    } finally {
      state.active.delete(value);
    }
  }
  switch (typeof value) {
    case 'boolean': return value;
    case 'number': {
      const normalized = normalizeFloatValue(value, path);
      if (Number.isInteger(normalized) && !Number.isSafeInteger(normalized)) {
        throw new RangeError(`${path}: JSON integer must be a safe integer`);
      }
      return normalized;
    }
    case 'string':
      assertCanonicalJsonString(value, path, context.limits, 'JSON string value');
      return value;
    case 'object': {
      const obj = expectPlainObject(value, path);
      const prototype = Object.getPrototypeOf(obj);
      if (prototype !== Object.prototype && prototype !== null) {
        throw new TypeError(`${path}: JSON object must be a plain object`);
      }
      if (state.active.has(obj)) throw new TypeError(`${path}: circular JSON value`);
      state.active.add(obj);
      try {
        const result: Record<string, unknown> = {};
        for (const key of Reflect.ownKeys(obj)) {
          if (typeof key !== 'string') throw new TypeError(`${path}: JSON object must not contain symbol properties`);
          const descriptor = Object.getOwnPropertyDescriptor(obj, key);
          if (!descriptor || !Object.hasOwn(descriptor, 'value') || !descriptor.enumerable) {
            throw new TypeError(`${path}.${key}: JSON object field must be an enumerable data property`);
          }
          assertCanonicalJsonString(key, `${path}.${key}`, context.limits, 'JSON object key');
          defineOwnDataProperty(
            result,
            key,
            normalizeJsonValueNode(descriptor.value, `${path}.${key}`, context, state, depth + 1),
          );
        }
        return result;
      } finally {
        state.active.delete(obj);
      }
    }
    default:
      throw new TypeError(`${path}: unsupported JSON value ${typeof value}`);
  }
}

function isCanonicalArrayIndex(key: string, length: number): boolean {
  if (!/^(?:0|[1-9][0-9]*)$/.test(key)) return false;
  const index = Number(key);
  return Number.isSafeInteger(index) && index >= 0 && index < length && String(index) === key;
}

function expectBoolean(value: unknown, path: string): boolean {
  if (typeof value !== 'boolean') throw new TypeError(`${path}: boolean value expected`);
  return value;
}

function expectNumber(value: unknown, path: string): number {
  if (typeof value !== 'number') throw new TypeError(`${path}: number value expected`);
  return value;
}

function expectString(value: unknown, path: string): string {
  if (typeof value !== 'string') throw new TypeError(`${path}: string value expected`);
  assertCanonicalText(value, path, 'string value');
  return value;
}

function expectBytes(value: unknown, path: string): Uint8Array {
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  throw new TypeError(`${path}: Uint8Array bytes value expected`);
}

function normalizeBoundedInteger(value: unknown, min: bigint, max: bigint, label: string, path: string): bigint {
  let bigintValue: bigint;
  if (typeof value === 'bigint') {
    bigintValue = value;
  } else if (typeof value === 'number' && Number.isSafeInteger(value)) {
    bigintValue = BigInt(value);
  } else {
    throw new TypeError(`${path}: ${label} value must be a bigint or safe integer`);
  }
  if (bigintValue < min || bigintValue > max) {
    throw new RangeError(`${path}: ${label} range exceeded`);
  }
  return bigintValue;
}

function decodeJsonInteger(value: unknown, min: bigint, max: bigint, label: string, path: string, wireString: boolean): bigint {
  if (wireString && typeof value !== 'string') throw new TypeError(`${path}: ${label} JSON string expected`);
  if (!wireString && typeof value !== 'number') throw new TypeError(`${path}: ${label} JSON number expected`);
  if (wireString) {
    const str = value as string;
    const pattern = label === 'uint64' ? /^(0|[1-9][0-9]*)$/ : /^(0|-?[1-9][0-9]*)$/;
    if (!pattern.test(str)) throw new SyntaxError(`${path}: canonical ${label} string expected`);
    const bigintValue = BigInt(str);
    if (bigintValue < min || bigintValue > max) throw new RangeError(`${path}: ${label} range exceeded`);
    return bigintValue;
  }
  const num = value as number;
  if (!Number.isInteger(num)) throw new TypeError(`${path}: ${label} integer expected`);
  const bigintValue = BigInt(num);
  if (bigintValue < min || bigintValue > max) throw new RangeError(`${path}: ${label} range exceeded`);
  return bigintValue;
}

function normalizeFloatValue(value: number, path: string): number {
  if (!Number.isFinite(value)) throw new TypeError(`${path}: finite float value expected`);
  return Object.is(value, -0) ? 0 : value;
}

function makeCanonicalNumber(kind: 'float32' | 'float64', value: number): CanonicalNumberBox {
  return { [CANONICAL_NUMBER]: true, kind, value };
}

function isCanonicalNumber(value: unknown): value is CanonicalNumberBox {
  return Boolean(value && typeof value === 'object' && (value as Record<symbol, unknown>)[CANONICAL_NUMBER]);
}

function stringifyCanonicalJsonValue(value: unknown): string {
  if (value === null) return 'null';
  if (isCanonicalNumber(value)) return formatCanonicalNumber(value.value, value.kind);
  if (Array.isArray(value)) return `[${value.map((item) => stringifyCanonicalJsonValue(item)).join(',')}]`;
  switch (typeof value) {
    case 'boolean': return value ? 'true' : 'false';
    case 'number': return formatCanonicalNumber(value);
    case 'string': return JSON.stringify(value);
    case 'object': return stringifyCanonicalJsonObject(value as Record<string, unknown>);
    default: throw new TypeError(`unsupported JSON value ${typeof value}`);
  }
}

function stringifyCanonicalJsonObject(value: Record<string, unknown>): string {
  const keys = Object.keys(value).sort(compareUtf8);
  return `{${keys.map((key) => `${JSON.stringify(key)}:${stringifyCanonicalJsonValue(value[key])}`).join(',')}}`;
}

function formatCanonicalNumber(value: number, kind: 'json' | 'float32' | 'float64' = 'json'): string {
  if (!Number.isFinite(value)) throw new TypeError('finite JSON number expected');
  if (Object.is(value, -0)) return '0';
  if (kind === 'float32') return formatFloat32Shortest(value);
  if (kind === 'float64') return formatFloat64Shortest(value);
  return Number(value).toString();
}

function formatFloat32Shortest(value: number): string {
  const normalized = Math.fround(value);
  if (Object.is(normalized, -0)) return '0';
  for (let precision = 1; precision <= 9; precision += 1) {
    const candidate = formatFloat64Shortest(Number(normalized.toPrecision(precision)));
    if (Math.fround(Number(candidate)) === normalized) return candidate;
  }
  return formatFloat64Shortest(normalized);
}

function formatFloat64Shortest(value: number): string {
  return Number(value).toString();
}
