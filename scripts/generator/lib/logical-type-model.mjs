// logical type 与 ABI transport 分离，避免复合契约在多 target 上退化为无类型 JSON。
import { toSnakeCase } from './emit-context-format.mjs';
import {
  GENERATOR_PRIMITIVE_TYPE_NAMES,
  generatorPrimitiveDescriptor,
} from './primitive-type-projection.mjs';

export { GENERATOR_PRIMITIVE_TYPE_NAMES } from './primitive-type-projection.mjs';
const PUBLIC_FIELD_TARGET_ORDER = ['cpp_sdk'];
const SUPPORTED_PUBLIC_TYPE_TARGETS = new Set(['ts', 'cpp_sdk']);
const PORTABLE_PUBLIC_FIELD_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
const RESERVED_PUBLIC_FIELD_NAMES = {
  cpp_sdk: new Set([
    'alignas', 'alignof', 'and', 'and_eq', 'asm', 'atomic_cancel', 'atomic_commit', 'atomic_noexcept',
    'auto', 'bitand', 'bitor', 'bool', 'break', 'case', 'catch', 'char', 'char8_t', 'char16_t',
    'char32_t', 'class', 'compl', 'concept', 'const', 'consteval', 'constexpr', 'constinit',
    'const_cast', 'continue', 'co_await', 'co_return', 'co_yield', 'decltype', 'default', 'delete',
    'do', 'double', 'dynamic_cast', 'else', 'enum', 'explicit', 'export', 'extern', 'false', 'float',
    'for', 'friend', 'goto', 'if', 'inline', 'int', 'long', 'mutable', 'namespace', 'new', 'noexcept',
    'not', 'not_eq', 'nullptr', 'operator', 'or', 'or_eq', 'private', 'protected', 'public', 'reflexpr',
    'register', 'reinterpret_cast', 'requires', 'return', 'short', 'signed', 'sizeof', 'static',
    'static_assert', 'static_cast', 'struct', 'switch', 'synchronized', 'template', 'this', 'thread_local',
    'throw', 'true', 'try', 'typedef', 'typeid', 'typename', 'union', 'unsigned', 'using', 'virtual',
    'void', 'volatile', 'wchar_t', 'while', 'xor', 'xor_eq',
  ]),
};
const RESERVED_CPP_ENUM_MEMBER_NAMES = new Set([
  ...RESERVED_PUBLIC_FIELD_NAMES.cpp_sdk,
  'NULL',
]);

export function buildNamedTypeModels(types = {}, targetIds = [], failures = [], options = {}) {
  const normalizedTargetIds = normalizeTargetIds(targetIds);
  const projectedCTypeNames = new Map();
  return Object.fromEntries(
    Object.entries(types).map(([name, definition]) => {
      const base = {
        name,
        kind: definition?.kind,
        exposure: definition?.exposure ?? null,
        publicOwner: definition?.publicOwner ?? null,
        targetNames: Object.fromEntries(normalizedTargetIds.map((target) => [target, name])),
      };
      if (definition?.kind === 'struct') {
        return [name, {
          ...base,
          fields: (definition.fields ?? []).map((field) => {
            validatePublicFieldName(field.name, normalizedTargetIds, failures, `types.${name}.fields.${field.name}`);
            const logicalType = buildLogicalType(field.type, {
              failures,
              path: `types.${name}.fields.${field.name}`,
              scope: 'nested',
              types,
            });
            return {
              name: field.name,
              cppName: projectCppIdentifier(field.name),
              logicalType,
              publicTypes: derivePublicTypes(logicalType, types, normalizedTargetIds, { compositeWire: true }),
            };
          }),
        }];
      }
      if (definition?.kind === 'enum') {
        const enumSnake = toSnakeCase(name).replace(/^_/, '');
        const cPrefix = options.cPrefix ?? 'ofsn_module';
        const constantPrefix = options.constantPrefix ?? cPrefix.toUpperCase();
        const cType = `${cPrefix}_${enumSnake}_t`;
        registerProjectedCTypeName(cType, name, projectedCTypeNames, failures);
        return [name, {
          ...base,
          cType,
          cValues: (definition.values ?? []).map((value) => ({
            ...value,
            cName: `${constantPrefix}_${toSnakeCase(name).replace(/^_/, '').toUpperCase()}_${value.name}`,
          })),
          valueList: (definition.values ?? []).map((value) => value.value).join(', '),
          values: (definition.values ?? []).map((value) => ({
            ...value,
            cppName: projectCppEnumMemberName(value.name),
          })),
        }];
      }
      if (definition?.kind === 'union') {
        const unionSnake = toSnakeCase(name).replace(/^_/, '');
        const cPrefix = options.cPrefix ?? 'ofsn_module';
        const constantPrefix = options.constantPrefix ?? cPrefix.toUpperCase();
        const cKindType = `${cPrefix}_${unionSnake}_kind_t`;
        const cWireType = `${cPrefix}_${unionSnake}_wire_t`;
        registerProjectedCTypeName(cKindType, name, projectedCTypeNames, failures);
        registerProjectedCTypeName(cWireType, name, projectedCTypeNames, failures);
        const wireCases = buildUnionWireCases(name, types, failures, `types.${name}`);
        return [name, {
          ...base,
          discriminator: definition.discriminator,
          cKindType,
          cWireTag: `${cPrefix}_${unionSnake}_wire`,
          cWireType,
          variants: (definition.variants ?? []).map((variant, index) => ({
            tag: variant.tag,
            pascalTag: toPascalTag(variant.tag),
            tsSeparator: index === 0 ? '' : '|',
            cName: `${constantPrefix}_${unionSnake.toUpperCase()}_${toSnakeCase(variant.tag).toUpperCase()}`,
            cValue: index + 1,
            fields: (variant.fields ?? []).map((field) => {
              validatePublicFieldName(field.name, normalizedTargetIds, failures, `types.${name}.variants.${variant.tag}.${field.name}`);
              const logicalType = buildLogicalType(field.type, {
                failures,
                path: `types.${name}.variants.${variant.tag}.${field.name}`,
                scope: 'nested',
                types,
              });
              return {
                name: field.name,
                cppName: projectCppIdentifier(field.name),
                logicalType,
                publicTypes: derivePublicTypes(logicalType, types, normalizedTargetIds, { compositeWire: true }),
              };
            }),
          })),
          wireCases,
        }];
      }
      if (definition?.kind === 'callback') {
        return [name, {
          ...base,
          params: definition.params ?? [],
          returns: definition.returns,
          throwsStatus: definition.throws_status === true,
        }];
      }
      if (definition?.kind === 'alias') {
        return [name, {
          ...base,
          target: definition.target,
          carrier: definition.carrier,
        }];
      }
      return [name, {
        ...base,
        ...(definition?.values ? { values: definition.values } : {}),
        ...(definition?.lifecycle ? { lifecycle: definition.lifecycle } : {}),
      }];
    }),
  );
}

export function buildUnionWireCases(typeName, types = {}, failures = [], path = `types.${typeName}`) {
  const cases = [];
  const visit = (currentTypeName, prefix, tags, metadata) => {
    const definition = types[currentTypeName];
    if (definition?.kind !== 'union') {
      failures.push(`${path}: union wire references non-union ${currentTypeName}`);
      return;
    }
    for (const variant of definition.variants ?? []) {
      const variantPath = [...prefix];
      const nextTags = [...tags, { path: [...variantPath, 'kind'], value: variant.tag }];
      const nextMetadata = [...metadata];
      const rawFields = [];
      const nestedFields = [];
      for (const field of variant.fields ?? []) {
        const fieldPath = [...variantPath, field.name];
        const resolved = resolvePrimitiveAliasType(field.type, types)?.type ?? field.type?.type;
        if (resolved === 'bytes' || (resolved === 'string' && (variant.fields?.length ?? 0) === 1)) {
          rawFields.push({ path: fieldPath, kind: resolved, type: field.type });
        } else if (types[resolved]?.kind === 'union') {
          nestedFields.push({ path: fieldPath, typeName: resolved });
        } else {
          nextMetadata.push({ path: fieldPath, type: field.type });
        }
      }
      if (rawFields.length === 1 && nestedFields.length === 0) {
        cases.push({ tags: nextTags, metadata: nextMetadata, raw: rawFields[0] });
        continue;
      }
      if (rawFields.length === 0 && nestedFields.length === 1) {
        visit(nestedFields[0].typeName, nestedFields[0].path, nextTags, nextMetadata);
        continue;
      }
      failures.push(`${path}.${variant.tag}: each concrete union branch must resolve exactly one raw string/bytes payload`);
    }
  };
  visit(typeName, [], [], []);
  return cases;
}

export function buildTsUnionWireCodec(model) {
  if (model?.kind !== 'union' || !Array.isArray(model.wireCases) || model.wireCases.length === 0) return '';
  const encoder = `OFSL_${toSnakeCase(model.name).toUpperCase()}_TEXT_ENCODER`;
  const decoder = `OFSL_${toSnakeCase(model.name).toUpperCase()}_TEXT_DECODER`;
  const stable = `ofsl${model.name}CanonicalJson`;
  const metadataValue = `ofsl${model.name}MetadataValue`;
  const encodeName = `encode${model.name}Transport`;
  const decodeName = `decode${model.name}Transport`;
  const encodeCases = model.wireCases.map((wireCase) => {
    const condition = wireCase.tags.map((tag) => `${tsPath('value', tag.path)} === ${JSON.stringify(tag.value)}`).join(' && ');
    const metadata = tsObjectLiteral(wireCase, 'value', false);
    const payload = wireCase.raw.kind === 'string'
      ? `${encoder}.encode(${tsPath('value', wireCase.raw.path)})`
      : tsPath('value', wireCase.raw.path);
    return `  if (${condition}) return { infoJson: ${encoder}.encode(${stable}(${metadata})), payload: ${payload} };`;
  }).join('\n');
  const decodeCases = model.wireCases.map((wireCase) => {
    const condition = wireCase.tags.map((tag) => `${metadataValue}(metadata, ${JSON.stringify(tag.path)}) === ${JSON.stringify(tag.value)}`).join(' && ');
    return `  if (${condition}) return ${tsObjectLiteral(wireCase, 'metadata', true)} as ${model.name};`;
  }).join('\n');
  return `const ${encoder} = new TextEncoder();
const ${decoder} = new TextDecoder('utf-8', { fatal: true });
function ${stable}(value: unknown): string {
  if (value === null || typeof value === 'boolean' || typeof value === 'number' || typeof value === 'string') return JSON.stringify(value);
  if (Array.isArray(value)) return \`[\${value.map((item) => ${stable}(item)).join(',')}]\`;
  if (typeof value !== 'object') throw new TypeError('${model.name} metadata must be JSON-compatible');
  const record = value as Record<string, unknown>;
  return \`{\${Object.keys(record).sort().map((key) => \`\${JSON.stringify(key)}:\${${stable}(record[key])}\`).join(',')}}\`;
}
function ${metadataValue}(value: unknown, path: readonly string[]): unknown {
  let current = value;
  for (const segment of path) {
    if (current === null || typeof current !== 'object' || Array.isArray(current)) throw new TypeError('${model.name} metadata path is invalid');
    current = (current as Record<string, unknown>)[segment];
  }
  return current;
}
export function ${encodeName}(value: ${model.name}): { infoJson: Uint8Array; payload: Uint8Array } {
${encodeCases}
  throw new TypeError('${model.name} has an unknown discriminator');
}
export function ${decodeName}(infoJson: Uint8Array, payload: Uint8Array): ${model.name} {
  const text = ${decoder}.decode(infoJson);
  const metadata = JSON.parse(text) as Record<string, unknown>;
  if (${stable}(metadata) !== text) throw new TypeError('${model.name} metadata must be canonical JSON');
${decodeCases}
  throw new TypeError('${model.name} metadata has an unknown discriminator');
}`;
}

function tsObjectLiteral(wireCase, source, decodePayload) {
  const root = new Map();
  const insert = (path, expression) => {
    let node = root;
    for (const segment of path.slice(0, -1)) {
      if (!node.has(segment)) node.set(segment, new Map());
      node = node.get(segment);
    }
    node.set(path.at(-1), expression);
  };
  for (const tag of wireCase.tags) insert(tag.path, JSON.stringify(tag.value));
  for (const field of wireCase.metadata) insert(field.path, tsPath(source, field.path));
  if (decodePayload) {
    const rawExpression = wireCase.raw.kind === 'string'
      ? `new TextDecoder('utf-8', { fatal: true }).decode(payload)`
      : 'payload';
    insert(wireCase.raw.path, rawExpression);
  }
  const render = (node) => `{ ${[...node.entries()].map(([key, value]) => (
    `${key}: ${value instanceof Map ? render(value) : value}`
  )).join(', ')} }`;
  return render(root);
}

function tsPath(root, path) {
  return [root, ...path].join('.');
}

function toPascalTag(value) {
  return String(value ?? '')
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map((part) => part[0].toUpperCase() + part.slice(1))
    .join('');
}

function projectCppEnumMemberName(name) {
  return projectCppIdentifier(name, RESERVED_CPP_ENUM_MEMBER_NAMES);
}

export function projectCppIdentifier(name, occupiedNames = RESERVED_CPP_ENUM_MEMBER_NAMES) {
  const baseName = String(name ?? 'Value');
  if (!occupiedNames.has(baseName)) return baseName;
  let candidate = `${baseName}_`;
  while (occupiedNames.has(candidate)) candidate += '_';
  return candidate;
}

function validatePublicFieldName(fieldName, targetIds, failures, path) {
  const invalidTargets = PUBLIC_FIELD_TARGET_ORDER.filter((target) => (
    targetIds.includes(target)
    && (typeof fieldName !== 'string'
      || !PORTABLE_PUBLIC_FIELD_NAME.test(fieldName)
      || (target !== 'cpp_sdk' && RESERVED_PUBLIC_FIELD_NAMES[target].has(fieldName)))
  ));
  if (invalidTargets.length === 0) return;

  // WHY：在共享公开模型层拒绝，避免各 target 静默改名后形成不一致契约。
  addFailure(
    failures,
    `${path}: field name ${fieldName ?? '[missing]'} is invalid for public SDK targets ${invalidTargets.join(', ')}; implicit rename is forbidden`,
  );
}

export function buildLogicalType(typeRef, options = {}) {
  const {
    failures = [],
    path = 'type',
    scope = 'direct',
    types = {},
  } = options;
  const type = typeRef?.type;
  const primitiveType = resolvePrimitiveAliasType(typeRef, types);

  if (primitiveType) {
    return primitiveType;
  }
  if (type === 'json_value') {
    return { type };
  }
  if (type === 'array') {
    return {
      type,
      items: buildLogicalType(typeRef.items, {
        failures,
        path: `${path}.items`,
        scope: 'nested',
        types,
      }),
    };
  }
  if (type === 'set') {
    return {
      type,
      items: buildLogicalType(typeRef.items, {
        failures,
        path: `${path}.items`,
        scope: 'nested',
        types,
      }),
    };
  }
  if (type === 'map') {
    if (typeRef.key?.type !== 'string') {
      addFailure(failures, `${path}.key: map key type must be string`);
    }
    return {
      type,
      key: { type: 'string' },
      value: buildLogicalType(typeRef.value, {
        failures,
        path: `${path}.value`,
        scope: 'nested',
        types,
      }),
    };
  }
  if (type === 'optional') {
    return {
      type,
      item: buildLogicalType(typeRef.item, {
        failures,
        path: `${path}.item`,
        scope: scope === 'direct' ? 'direct-optional' : 'nested',
        types,
      }),
    };
  }

  const namedType = typeof type === 'string' ? types[type] : undefined;
  if (!namedType) {
    addFailure(failures, `${path}: unknown named type ${type ?? '[missing]'}`);
    return { type: type ?? 'invalid' };
  }
  if (scope === 'nested' && namedType.kind === 'resource') {
    addFailure(failures, `${path}: resource ${type} cannot be nested in a composite type`);
  }
  if (namedType.kind === 'alias') {
    if (namedType.target?.type === 'map' && namedType.carrier?.type === 'map') return { type };
    addFailure(failures, `${path}: alias ${type} must resolve to a primitive type`);
    return { type: 'invalid' };
  }
  return { type };
}

export function resolvePrimitiveAliasType(typeRef, types = {}) {
  let type = typeRef?.type;
  const visited = new Set();
  while (typeof type === 'string' && type.length > 0) {
    if (generatorPrimitiveDescriptor(type)) return { type };
    if (visited.has(type)) return null;
    visited.add(type);
    const definition = types[type];
    if (definition?.kind !== 'alias') return null;
    type = definition.target?.type;
  }
  return null;
}

export function derivePublicTypes(logicalType, types = {}, targetIds = [], options = {}) {
  const normalizedTargetIds = normalizeTargetIds(targetIds);
  return Object.fromEntries(
    normalizedTargetIds.map((target) => [target, formatTargetType(logicalType, target, types, options)]),
  );
}

function formatTargetType(typeRef, target, types, options = {}) {
  const { publicTypeBindings = new Map() } = options;
  const type = typeRef?.type;
  const publicTypeBinding = publicTypeBindings.get(type);
  if (publicTypeBinding) {
    return publicTypeBinding.targets?.[target] ?? 'invalid';
  }
  const primitiveType = resolvePrimitiveAliasType(typeRef, types);
  if (primitiveType) {
    return primitiveTargetType(primitiveType.type, target);
  }
  if (type === 'json_value') {
    return {
      ts: 'JsonValue',
      cpp_sdk: 'openfsn::JsonValue',
    }[target] ?? 'invalid';
  }
  if (type === 'array') {
    const item = formatTargetType(typeRef.items, target, types, {
      ...options,
    });
    return {
      ts: `Array<${item}>`,
      cpp_sdk: `std::vector<${item}>`,
    }[target];
  }
  if (type === 'set') {
    const item = formatTargetType(typeRef.items, target, types, {
      ...options,
    });
    return {
      ts: `Set<${item}>`,
      cpp_sdk: `std::set<${item}>`,
    }[target];
  }
  if (type === 'map') {
    const value = formatTargetType(typeRef.value, target, types, {
      ...options,
    });
    return {
      ts: `Record<string, ${value}>`,
      cpp_sdk: `std::map<std::string, ${value}>`,
    }[target];
  }
  if (type === 'optional') {
    const item = formatTargetType(typeRef.item, target, types, {
      ...options,
    });
    return {
      ts: `${item} | null`,
      cpp_sdk: `std::optional<${item}>`,
    }[target];
  }
  if (types[type]?.kind === 'resource') {
    return {
      ts: type,
      cpp_sdk: type,
    }[target];
  }
  if (types[type]?.kind === 'callback') {
    const callback = types[type];
    const params = (callback.params ?? []).map((param) => ({
      name: param.name,
      type: formatTargetType(param.type, target, types, options),
    }));
    const result = formatTargetType(callback.returns, target, types, options);
    if (target === 'cpp_sdk') return `std::function<${result}(${params.map((param) => param.type).join(', ')})>`;
    return `(${params.map((param) => `${param.name}: ${param.type}`).join(', ')}) => ${result}`;
  }
  if (types[type]) {
    return type;
  }
  return primitiveTargetType(type, target);
}

function primitiveTargetType(type, target) {
  const descriptor = generatorPrimitiveDescriptor(type);
  if (!descriptor) return 'invalid';
  return descriptor.targets[target] ?? 'invalid';
}

function addFailure(failures, message) {
  if (!failures.includes(message)) {
    failures.push(message);
  }
}

function registerProjectedCTypeName(name, owner, names, failures) {
  const key = name.normalize('NFC').toLowerCase();
  const previousOwner = names.get(key);
  if (previousOwner) {
    addFailure(failures, `types.${owner}: 生成的 C 类型名 ${name} 与 types.${previousOwner} 发生大小写或 Unicode 规范等价冲突`);
    return;
  }
  names.set(key, owner);
}

function normalizeTargetIds(targetIds) {
  if (!Array.isArray(targetIds)) {
    throw new TypeError('targetIds must be an array');
  }
  const normalized = [];
  for (const targetId of targetIds) {
    if (typeof targetId !== 'string' || targetId.length === 0) {
      throw new TypeError('targetIds must contain non-empty strings');
    }
    if (!SUPPORTED_PUBLIC_TYPE_TARGETS.has(targetId)) {
      throw new TypeError(`unsupported public SDK target ${targetId}`);
    }
    if (!normalized.includes(targetId)) {
      normalized.push(targetId);
    }
  }
  return normalized;
}
