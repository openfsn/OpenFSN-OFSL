// @aiep ofsl-ofstd-v0-1-0-foundation-ssot-plan#feature/type-ssot
// Compiler primitive 闭集唯一 owner；Schema 与 Generator 只能通过机械闭合门禁消费同一集合。
const DESCRIPTORS = [
  primitive('void', null, null, false, 'void', 'none', 'none'),
  primitive('bool', 1, false, false, 'int32_t', 'scalar', 'boolean'),
  primitive('int8', 8, true, false, 'int8_t', 'scalar', 'integer'),
  primitive('uint8', 8, false, false, 'uint8_t', 'scalar', 'integer'),
  primitive('int16', 16, true, false, 'int16_t', 'scalar', 'integer'),
  primitive('uint16', 16, false, false, 'uint16_t', 'scalar', 'integer'),
  primitive('int32', 32, true, false, 'int32_t', 'scalar', 'integer'),
  primitive('uint32', 32, false, false, 'uint32_t', 'scalar', 'integer'),
  primitive('int64', 64, true, false, 'int64_t', 'scalar', 'integer'),
  primitive('uint64', 64, false, false, 'uint64_t', 'scalar', 'integer'),
  primitive('float32', 32, null, true, 'float', 'scalar', 'float'),
  primitive('float64', 64, null, true, 'double', 'scalar', 'float'),
  primitive('string', null, null, false, 'pointer+uint64_t', 'utf8', 'string'),
  primitive('bytes', null, null, false, 'pointer+uint64_t', 'bytes', 'bytes'),
];

export const PRIMITIVE_TYPE_DESCRIPTORS = Object.freeze(DESCRIPTORS);
export const PRIMITIVE_TYPE_NAMES = Object.freeze(DESCRIPTORS.map((descriptor) => descriptor.name));

const V1_TYPE_PROFILE = profile('v1', {
  irSchemaPath: '../../../ofsl/schema/ir.v1.schema.json',
  irVersion: '1.0',
  idlSchemaPath: '../../../ofsl/schema/idl.v1.schema.json',
  idlVersion: '1.0.0',
  typeRefKinds: ['primitive', 'named', 'array', 'map', 'optional'],
});
const V2_TYPE_PROFILE = profile('v2', {
  irSchemaPath: '../../../ofsl/schema/ir.v2.1.schema.json',
  irVersion: '2.1',
  idlSchemaPath: '../../../ofsl/schema/idl.v2.1.schema.json',
  idlVersion: '2.1.0',
  typeRefKinds: ['primitive', 'named', 'array', 'map', 'optional', 'set', 'json_value'],
  compositePolicy: {
    encoding: 'utf8_json',
    set: 'canonical-sorted-array',
    nestedBytes: 'base64url-no-padding',
    int64: 'decimal-string',
    uint64: 'decimal-string',
    floatSpecial: 'reject-non-finite',
    bool: { cCarrier: 'int32_t', allowedValues: [0, 1] },
  },
});

// v2 仅建立类型契约；实际 JSON 编码与排序语义由后续 Batch C 实现。
export const TYPE_PROFILES = Object.freeze({ v1: V1_TYPE_PROFILE, v2: V2_TYPE_PROFILE });
const LEGACY_V2_TYPE_PROFILE = profile('v2', {
  ...V2_TYPE_PROFILE,
  irSchemaPath: '../../../ofsl/schema/ir.v2.schema.json', irVersion: '2.0',
  idlSchemaPath: '../../../ofsl/schema/idl.v2.schema.json', idlVersion: '2.0.0',
});
const IDL_FORMATS = Object.freeze({ '1.0.0': V1_TYPE_PROFILE, '2.0.0': LEGACY_V2_TYPE_PROFILE, '2.1.0': V2_TYPE_PROFILE });

export function resolveTypeProfile(profile = 'v1') {
  if (typeof profile === 'string' && TYPE_PROFILES[profile]) return TYPE_PROFILES[profile];
  if (profile && typeof profile === 'object' && TYPE_PROFILES[profile.name] === profile) return profile;
  if (profile === LEGACY_V2_TYPE_PROFILE) return profile;
  throw new Error(`unknown OFSL type profile: ${String(profile)}`);
}

export function resolveTypeProfileByIdlVersion(idlVersion) {
  if (Object.hasOwn(IDL_FORMATS, idlVersion)) return IDL_FORMATS[idlVersion];
  throw new Error(`unknown OFSL IDL version: ${String(idlVersion)}`);
}

export function resolveUniformTypeProfileByIdlVersions(idlVersions) {
  const profiles = new Set([...idlVersions].map((idlVersion) => resolveTypeProfileByIdlVersion(idlVersion)));
  if (profiles.size !== 1) {
    throw new Error('canonical IDL artifacts must use one explicit type profile');
  }
  return [...profiles][0];
}

const VALUE_KINDS = [
  valueKind('null', 'NULL', 1, null, 'none', false, false, 'null', 'null'),
  valueKind('boolean', 'BOOLEAN', 2, 'bool', 'scalar', true, true, 'boolean', 'boolean'),
  valueKind('int8', 'INT8', 3, 'int8', 'scalar', true, true, 'number', 'integer'),
  valueKind('uint8', 'UINT8', 4, 'uint8', 'scalar', true, true, 'number', 'integer'),
  valueKind('int16', 'INT16', 5, 'int16', 'scalar', true, true, 'number', 'integer'),
  valueKind('uint16', 'UINT16', 6, 'uint16', 'scalar', true, true, 'number', 'integer'),
  valueKind('int32', 'INT32', 7, 'int32', 'scalar', true, true, 'number', 'integer'),
  valueKind('uint32', 'UINT32', 8, 'uint32', 'scalar', true, true, 'number', 'integer'),
  valueKind('int64', 'INT64', 9, 'int64', 'scalar', true, true, 'integer-string', 'bigint'),
  valueKind('uint64', 'UINT64', 10, 'uint64', 'scalar', true, true, 'integer-string', 'bigint'),
  valueKind('float32', 'FLOAT32', 11, 'float32', 'scalar', false, true, 'number', 'float'),
  valueKind('float64', 'FLOAT64', 12, 'float64', 'scalar', false, true, 'number', 'float'),
  valueKind('code-point', 'CODE_POINT', 13, null, 'scalar', true, true, 'string', 'code-point'),
  valueKind('string', 'STRING', 14, 'string', 'bytes', true, true, 'string', 'string'),
  valueKind('bytes', 'BYTES', 15, 'bytes', 'bytes', true, true, 'base64', 'bytes'),
  valueKind('list', 'LIST', 16, null, 'canonical-json', false, false, 'array', 'list'),
  valueKind('deque', 'DEQUE', 17, null, 'canonical-json', false, false, 'array', 'deque'),
  valueKind('map', 'MAP', 18, null, 'canonical-json', false, false, 'object', 'map'),
  valueKind('set', 'SET', 19, null, 'canonical-json', false, false, 'array', 'set'),
];

export const VALUE_KIND_DESCRIPTORS = Object.freeze(VALUE_KINDS);
export const VALUE_KIND_NAMES = Object.freeze(VALUE_KINDS.map((descriptor) => descriptor.enumName));

const VALUE_KIND_BY_NAME = new Map(VALUE_KINDS.map((descriptor) => [descriptor.enumName, descriptor]));

export function valueKindByName(enumName) {
  return VALUE_KIND_BY_NAME.get(enumName);
}

const PRIMITIVE_TYPE_NAME_SET = new Set(PRIMITIVE_TYPE_NAMES);

export function isPrimitiveTypeName(typeName) {
  return PRIMITIVE_TYPE_NAME_SET.has(typeName);
}

function primitive(id, widthBits, signed, floatingPoint, cCarrier, wireClass, futureValueClass) {
  return Object.freeze({
    id,
    name: id,
    qualifiedName: `ofsl.primitive.${id}`,
    widthBits,
    signed,
    floatingPoint,
    cCarrier,
    wireClass,
    futureValueClass,
  });
}

function profile(name, fields) {
  return Object.freeze({
    name,
    ...fields,
    typeRefKinds: Object.freeze([...fields.typeRefKinds]),
    ...(fields.compositePolicy ? {
      compositePolicy: Object.freeze({
        ...fields.compositePolicy,
        bool: Object.freeze({
          ...fields.compositePolicy.bool,
          allowedValues: Object.freeze([...fields.compositePolicy.bool.allowedValues]),
        }),
      }),
    } : {}),
  });
}

function valueKind(id, enumName, value, primitiveName, carrier, hashable, orderable, jsonClass, sdkClass) {
  return Object.freeze({
    id,
    enumName,
    value,
    primitiveName,
    carrier,
    hashable,
    orderable,
    jsonClass,
    sdkClass,
  });
}
