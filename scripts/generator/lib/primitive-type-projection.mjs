// Generator 只机械丰富中立 generated descriptor，不反向依赖 Compiler 实现层。
import { readFileSync } from 'node:fs';

const projection = JSON.parse(readFileSync(
  new URL('../../../ofsl/registry/primitive-types.generated.json', import.meta.url),
  'utf8',
));
const primitiveTypeDescriptors = projection.primitives;
if (projection.schemaVersion !== 1
    || projection.generatedFrom !== 'scripts/compiler/lib/type-registry.mjs'
    || !Array.isArray(primitiveTypeDescriptors)) {
  throw new Error('primitive-types.generated.json is not a supported primitive descriptor projection');
}
const names = new Set();
for (const descriptor of primitiveTypeDescriptors) {
  for (const field of ['id', 'name', 'qualifiedName', 'cCarrier', 'wireClass', 'futureValueClass']) {
    if (typeof descriptor?.[field] !== 'string' || descriptor[field].length === 0) {
      throw new Error(`primitive-types.generated.json primitive is missing ${field}`);
    }
  }
  if (descriptor.id !== descriptor.name || names.has(descriptor.name)) {
    throw new Error(`primitive-types.generated.json contains invalid or duplicate primitive ${descriptor.name}`);
  }
  names.add(descriptor.name);
}

export const GENERATOR_PRIMITIVE_DESCRIPTORS = Object.freeze(
  primitiveTypeDescriptors.map((source) => Object.freeze(projectPrimitive(source))),
);

export const GENERATOR_PRIMITIVE_TYPE_NAMES = Object.freeze(
  GENERATOR_PRIMITIVE_DESCRIPTORS.map((descriptor) => descriptor.name),
);

const BY_NAME = new Map(GENERATOR_PRIMITIVE_DESCRIPTORS.map((descriptor) => [descriptor.name, descriptor]));

export function generatorPrimitiveDescriptor(typeName) {
  return BY_NAME.get(typeName);
}

function projectPrimitive(source) {
  const abiWidth = cAbiWidthBits(source.cCarrier, source.widthBits);
  const targets = Object.freeze(Object.fromEntries(
    ['ts', 'cpp_sdk']
      .map((target) => [target, targetType(source, target)]),
  ));
  const marshal = Object.freeze(Object.fromEntries(
    Object.entries(targets).map(([target, publicType]) => [target, Object.freeze({
      publicType,
      kind: marshalKind(source, target),
      widthBits: source.widthBits,
      signed: source.signed,
      floatingPoint: source.floatingPoint,
    })]),
  ));
  return {
    name: source.name,
    cType: source.cCarrier,
    width: abiWidth,
    signed: source.signed,
    float: source.floatingPoint,
    wireClass: source.wireClass,
    targets,
    marshal,
  };
}

function cAbiWidthBits(cCarrier, logicalWidthBits) {
  const widths = {
    int8_t: 8,
    uint8_t: 8,
    int16_t: 16,
    uint16_t: 16,
    int32_t: 32,
    uint32_t: 32,
    int64_t: 64,
    uint64_t: 64,
    float: 32,
    double: 64,
  };
  return widths[cCarrier] ?? logicalWidthBits;
}

function targetType(source, target) {
  if (source.name === 'void') return 'void';
  if (source.name === 'bool') return target === 'cpp_sdk' ? 'bool' : 'boolean';
  if (source.name === 'string') {
    return { ts: 'string', cpp_sdk: 'std::string' }[target];
  }
  if (source.name === 'bytes') {
    return { ts: 'Uint8Array', cpp_sdk: 'std::vector<std::uint8_t>' }[target];
  }
  if (source.floatingPoint) {
    if (target === 'cpp_sdk') return source.widthBits === 32 ? 'float' : 'double';
    return 'number';
  }
  if (target === 'ts') return source.widthBits === 64 ? 'bigint' : 'number';
  if (target === 'cpp_sdk') return `std::${source.cCarrier}`;
  return 'invalid';
}

function marshalKind(source, target) {
  if (source.wireClass !== 'scalar') return source.wireClass;
  if (source.name === 'bool') return 'boolean';
  if (source.floatingPoint) return `float${source.widthBits}`;
  if (source.widthBits === 64 && target === 'ts') return 'bigint';
  return 'checked-integer';
}
