// 类型归一模块：保持原始语义产物中的字符串类型为 IR 可消费对象形状，加入 ownership 语义。
import { isResourceCompanionOutput } from './resource-companion.mjs';
import {
  PRIMITIVE_TYPE_DESCRIPTORS,
  isPrimitiveTypeName,
  resolveTypeProfile,
} from './type-registry.mjs';

const OUT_PRIMITIVE_TYPES = new Set(
  PRIMITIVE_TYPE_DESCRIPTORS
    .filter((descriptor) => descriptor.wireClass === 'scalar')
    .map((descriptor) => descriptor.name),
);

export function resolveTypes(semanticModel, failures, profile = 'v1') {
  const typeProfile = resolveTypeProfile(profile);
  const namedTypeNames = new Set((semanticModel.types ?? []).map((typeDef) => typeDef.name));
  const namedTypeKinds = new Map((semanticModel.types ?? []).map((typeDef) => [typeDef.name, typeDef.kind]));
  return {
    ...semanticModel,
    types: Object.fromEntries(
      (semanticModel.types ?? []).map((typeDef) => [typeDef.name, normalizeNamedType(typeDef, semanticModel, failures, namedTypeNames, typeProfile)]),
    ),
    errors: [...semanticModel.errors].sort((a, b) => a.value - b.value),
    functions: semanticModel.functions.map((fn) => ({
      ...fn,
      params: fn.params.map(({ ownership, ...param }) => {
        const type = normalizeType(param.type, {
          position: 'params',
          ownership,
          failures,
          context: `${semanticModel.module}.${fn.name}.${param.name}`,
          namedTypeNames,
          typeProfile,
        });
        if (param.direction === 'out' && !isAllowedOutType(type, namedTypeKinds)
            && !isResourceCompanionOutput(fn, { ...param, type })) {
          failures.push(
            `${semanticModel.module}.${fn.name}.${param.name}: out parameter ${param.name} type ${type.type ?? 'invalid'} is not allowed`,
          );
          const { direction, ...inputParam } = param;
          return { ...inputParam, type };
        }
        return { ...param, type };
      }),
      returns: normalizeType(
        typeof fn.returns === 'string' ? fn.returns : fn.returns.type,
        {
          position: 'returns',
          failures,
          context: `${semanticModel.module}.${fn.name}.returns`,
          namedTypeNames,
          typeProfile,
        },
      ),
    })),
  };
}

function isAllowedOutType(type, namedTypeKinds) {
  return OUT_PRIMITIVE_TYPES.has(type?.type) || namedTypeKinds.get(type?.type) === 'enum';
}

function normalizeNamedType(typeDef, semanticModel, failures, namedTypeNames, typeProfile) {
  const publicMetadata = projectPublicTypeMetadata(typeDef);
  if (typeDef.kind === 'union') {
    return {
      kind: 'union',
      discriminator: typeDef.discriminator,
      variants: typeDef.variants.map((variant) => ({
        tag: variant.tag,
        fields: variant.fields.map((field) => ({
          ...field,
          type: normalizeType(field.type, {
            position: 'field',
            failures,
            context: `${semanticModel.module}.types.${typeDef.name}.${variant.tag}.${field.name}`,
            namedTypeNames,
            typeProfile,
          }),
        })),
      })),
      ...publicMetadata,
    };
  }
  if (typeDef.kind === 'alias') {
    const target = normalizeType(typeDef.target, {
      position: 'alias-target',
      failures,
      context: `${semanticModel.module}.types.${typeDef.name}`,
      namedTypeNames,
      typeProfile,
    });
    if (!isPrimitiveTypeName(target.type) && !(target.type === 'map' && target.key?.type === 'string')) {
      failures.push(`${semanticModel.module}.types.${typeDef.name}: 类型别名目标必须是直接基础类型或键类型为 string 的 map`);
    }
    return {
      kind: 'alias',
      target,
      carrier: structuredClone(target),
      ...publicMetadata,
    };
  }
  if (typeDef.kind === 'callback') {
    return {
      kind: 'callback',
      params: typeDef.params.map((param) => ({
        name: param.name,
        type: normalizeType(param.type, {
          position: 'callback-param',
          failures,
          context: `${semanticModel.module}.types.${typeDef.name}.${param.name}`,
          namedTypeNames,
          typeProfile,
        }),
      })),
      returns: normalizeType(typeDef.returns, {
        position: 'callback-return',
        failures,
        context: `${semanticModel.module}.types.${typeDef.name}.returns`,
        namedTypeNames,
        typeProfile,
      }),
      throws_status: typeDef.throws_status === true,
      ...publicMetadata,
    };
  }
  if (typeDef.kind !== 'struct') {
    const { name, ...rest } = typeDef;
    return {
      ...rest,
    };
  }

  return {
    kind: typeDef.kind,
    fields: typeDef.fields.map((field) => ({
      ...field,
      type: normalizeType(field.type, {
        position: 'field',
        failures,
        context: `${semanticModel.module}.types.${typeDef.name}.${field.name}`,
        namedTypeNames,
        typeProfile,
      }),
    })),
    ...publicMetadata,
  };
}

function projectPublicTypeMetadata(typeDef) {
  return Object.fromEntries(
    ['action', 'exposure', 'publicOwner', 'resourceCapability', 'threadSafe', 'rejectUnknownFields']
      .filter((key) => Object.hasOwn(typeDef, key))
      .map((key) => [key, typeDef[key]]),
  );
}

function normalizeType(typeName, { position, ownership, failures, context, namedTypeNames, typeProfile }) {
  const normalized = typeName.replace(/\s+/g, '');
  if (normalized === 'number' || normalized === 'bigint') {
    failures.push(`${context}: bare ${normalized} is forbidden; use a canonical fixed numeric token`);
    return { type: 'invalid' };
  }
  if (normalized === 'JsonValue' || normalized === 'json_value') {
    if (!typeProfile.typeRefKinds.includes('json_value')) {
      failures.push(`${context}: JsonValue requires the explicit v2 profile`);
      return { type: 'invalid' };
    }
    return { type: 'json_value' };
  }
  const setItem = parseSetType(normalized, failures, context, typeProfile);
  if (setItem === 'invalid') {
    return { type: 'invalid' };
  }
  if (setItem) {
    return {
      type: 'set',
      items: normalizeType(setItem, {
        position: 'nested',
        failures,
        context: `${context}.items`,
        namedTypeNames,
        typeProfile,
      }),
    };
  }
  const unsupportedReason = getUnsupportedTypeReason(normalized);
  if (unsupportedReason) {
    failures.push(`${context}: unsupported TypeScript type ${typeName}; ${unsupportedReason}`);
    return { type: 'invalid' };
  }

  const optional = parseOptionalUnion(normalized);
  if (optional) {
    return {
      type: 'optional',
      item: normalizeType(optional, {
        position: 'nested',
        failures,
        context: `${context}.optional`,
        namedTypeNames,
        typeProfile,
      }),
    };
  }

  const arrayItem = parseArrayType(normalized);
  if (arrayItem) {
    return {
      type: 'array',
      items: normalizeType(arrayItem, {
        position: 'nested',
        failures,
        context: `${context}.items`,
        namedTypeNames,
        typeProfile,
      }),
    };
  }

  const recordValue = parseRecordType(normalized, failures, context);
  if (recordValue) {
    return {
      type: 'map',
      key: { type: 'string' },
      value: normalizeType(recordValue, {
        position: 'nested',
        failures,
        context: `${context}.value`,
        namedTypeNames,
        typeProfile,
      }),
    };
  }

  const primitive = {
    void: 'void',
    boolean: 'bool',
    string: 'string',
    Uint8Array: 'bytes',
  }[normalized] ?? normalized;

  if (!isPrimitiveTypeName(primitive) && !isKnownNamedType(primitive, namedTypeNames)) {
    failures.push(`${context}: unknown named type ${primitive}`);
    return { type: 'invalid' };
  }

  const ref = { type: primitive };
  if ((primitive === 'bytes' || primitive === 'string') && (position === 'params' || position === 'returns')) {
    ref.ownership = ownership ?? (position === 'params' ? 'borrow' : 'caller');
  }
  return ref;
}

function getUnsupportedTypeReason(normalized) {
  if (/^\[.*\]$/.test(normalized)) {
    return 'tuple syntax is not part of the current DSL surface';
  }
  if (/^Promise</.test(normalized)) {
    return 'Promise return types are not part of the current DSL surface';
  }
  if (normalized.includes('?') && normalized.includes(':') && normalized.includes('extends')) {
    return 'conditional types are not part of the current DSL surface';
  }
  if (normalized.includes('<') || normalized.includes('>')) {
    if (/^(Array|ReadonlyArray|Record)</.test(normalized)) {
      return null;
    }
    return 'unsupported TypeScript generic syntax';
  }
  if (normalized.includes('|') && !parseOptionalUnion(normalized)) {
    return 'only T | null optional unions are part of the current DSL surface';
  }
  if (normalized.includes('&')) {
    return 'intersection types are not part of the current DSL surface';
  }
  if (/^\{.*\}$/.test(normalized)) {
    return 'object type literals must be declared as named struct definitions';
  }
  return null;
}

function parseOptionalUnion(normalized) {
  if (!normalized.includes('|')) {
    return null;
  }
  const parts = splitTopLevel(normalized, '|');
  if (parts.length !== 2 || !parts.includes('null')) {
    return null;
  }
  return parts.find((part) => part !== 'null') ?? null;
}

function parseArrayType(normalized) {
  if (normalized.endsWith('[]')) {
    return normalized.slice(0, -2);
  }
  const generic = parseGenericType(normalized, ['Array', 'ReadonlyArray']);
  if (!generic) {
    return null;
  }
  const args = splitTopLevel(generic.args, ',');
  return args.length === 1 ? args[0] : null;
}

function parseSetType(normalized, failures, context, typeProfile) {
  const generic = parseGenericType(normalized, ['Set']);
  if (!generic) return null;
  const args = splitTopLevel(generic.args, ',');
  if (args.length !== 1) {
    failures.push(`${context}: Set<T> must have exactly one type argument`);
    return 'invalid';
  }
  if (!typeProfile.typeRefKinds.includes('set')) {
    failures.push(`${context}: Set<T> requires the explicit v2 profile`);
    return 'invalid';
  }
  return args[0];
}

function parseRecordType(normalized, failures, context) {
  const generic = parseGenericType(normalized, ['Record']);
  if (!generic) {
    return null;
  }
  const args = splitTopLevel(generic.args, ',');
  if (args.length !== 2) {
    failures.push(`${context}: Record<K,V> must have exactly two type arguments`);
    return 'invalid';
  }
  if (args[0] !== 'string') {
    failures.push(`${context}: Record key type must be string`);
  }
  return args[1];
}

function parseGenericType(normalized, names) {
  for (const name of names) {
    const prefix = `${name}<`;
    if (normalized.startsWith(prefix) && normalized.endsWith('>')) {
      return {
        name,
        args: normalized.slice(prefix.length, -1),
      };
    }
  }
  return null;
}

function splitTopLevel(value, delimiter) {
  const parts = [];
  let depth = 0;
  let start = 0;
  for (let index = 0; index < value.length; index += 1) {
    const char = value[index];
    if (char === '<') {
      depth += 1;
    } else if (char === '>') {
      depth -= 1;
    } else if (char === delimiter && depth === 0) {
      parts.push(value.slice(start, index));
      start = index + 1;
    }
  }
  parts.push(value.slice(start));
  return parts.filter((part) => part.length > 0);
}

function isKnownNamedType(typeName, namedTypeNames) {
  return namedTypeNames?.has(typeName) === true;
}
