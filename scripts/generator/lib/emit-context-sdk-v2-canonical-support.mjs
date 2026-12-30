import { createHash } from 'node:crypto';

import { buildV2CppFieldStorageNames } from './emit-context-v2-projection.mjs';
import { cppV2Type } from './emit-context-sdk-v2-types.mjs';

export function buildV2CppCanonicalSupport(context) {
  const types = context.namedTypeModels ?? {};
  const metadataPayloadTypes = new Set((context.operationModels ?? [])
    .map((operation) => operation?.metadataPayload?.typeName)
    .filter(Boolean));
  const named = Object.entries(types)
    .filter(([name, type]) => (type?.kind === 'struct' || type?.kind === 'enum') && !metadataPayloadTypes.has(name))
    .map(([, type]) => type);
  const descriptors = buildV2DescriptorDefinitions(named, types);
  const rawFunctions = Object.entries(context.idl?.services?.[context.serviceName]?.functions ?? {})
    .map(([name, fn]) => ({ name, ...fn }));
  const cppFieldStorageNames = buildV2CppFieldStorageNames(types, rawFunctions);
  const traits = buildV2CanonicalTraits(named, context, cppFieldStorageNames);
  const unionWireSupport = [
    buildV2CppUnionWireSupport(types, context),
    buildV2CppStructRawWireSupport(context.operationModels ?? [], context),
  ].filter(Boolean).join('\n\n');
  return `
#include "ofstd_canonical_json.h"
#include <limits>
#include <map>
#include <optional>
#include <set>
#include <type_traits>
#include <utility>
#include <vector>

namespace openfsn::${context.moduleName}::ofsl_v2 {
using CanonicalJsonValue = ::ofsl::ofstd::CanonicalJsonValue;
using ByteStorage = ::ofsl::ofstd::ByteStorage;

${descriptors}
${traits}

template <typename T>
std::vector<std::uint8_t> encode(const T& value, const ::ofsl::ofstd::JsonBudget& budget) {
  const auto carrier = ::ofsl::ofstd::encodeCanonicalJsonValue(
      toCanonical(value), CanonicalTraits<T>::descriptor(), budget);
  return {carrier.begin(), carrier.end()};
}

template <typename T>
std::vector<std::uint8_t> encode(const T& value) {
  return encode(value, ::ofsl::ofstd::JsonBudget{
      std::numeric_limits<std::uint64_t>::max(), std::numeric_limits<std::uint64_t>::max(), 64, 65'536});
}

template <typename T>
T decode(const std::vector<std::uint8_t>& raw, const ::ofsl::ofstd::JsonBudget& budget) {
  const ByteStorage carrier(raw.begin(), raw.end());
  return fromCanonical<T>(::ofsl::ofstd::decodeCanonicalJsonValue(
      carrier, CanonicalTraits<T>::descriptor(), budget));
}

template <typename T>
T decode(const std::vector<std::uint8_t>& raw) {
  return decode<T>(raw, ::ofsl::ofstd::JsonBudget{
      std::numeric_limits<std::uint64_t>::max(), std::numeric_limits<std::uint64_t>::max(), 64, 65'536});
}

${unionWireSupport}
} // namespace openfsn::${context.moduleName}::ofsl_v2
`;
}

function buildV2CppUnionWireSupport(types, context) {
  return Object.values(types)
    .filter((model) => model?.kind === 'union' && (model.wireCases?.length ?? 0) > 0)
    .map((model) => buildV2CppUnionWireModel(model, types, context))
    .join('\n\n');
}

function buildV2CppStructRawWireSupport(operationModels, context) {
  const seen = new Set();
  return operationModels
    .map((operation) => operation?.metadataPayload)
    .filter((model) => model?.shape === 'struct' && !seen.has(model.typeName) && seen.add(model.typeName))
    .map((model) => buildV2CppStructRawWireModel(model, context))
    .join('\n\n');
}

function buildV2CppStructRawWireModel(model, context) {
  const descriptorName = `ofsl${model.typeName}WireMetadataDescriptor`;
  const fields = [...model.metadataFields]
    .sort((left, right) => left.name.localeCompare(right.name))
    .map((field) => `    {${JSON.stringify(field.name)}, &CanonicalTraits<${cppV2Type(field.logicalType, context)}>::descriptor()},`)
    .join('\n');
  const construction = [model.rawField, ...model.metadataFields]
    .sort((left, right) => {
      const type = context.namedTypeModels?.[model.typeName];
      const order = new Map((type?.fields ?? []).map((field, index) => [field.name, index]));
      return (order.get(left.name) ?? 0) - (order.get(right.name) ?? 0);
    })
    .map((field) => field.name === model.rawField.name
      ? 'payload'
      : `fromCanonical<${cppV2Type(field.logicalType, context)}>(::ofsl::ofstd::canonicalJsonMember(metadata, ${JSON.stringify(field.name)}))`)
    .join(', ');
  const publicType = cppV2Type({ type: model.typeName }, context);
  return `inline const ::ofsl::ofstd::CanonicalJsonTypeDescriptor& ${descriptorName}() {
  static const ::ofsl::ofstd::CanonicalJsonFieldDescriptor fields[] = {
${fields}
  };
  static const ::ofsl::ofstd::CanonicalJsonTypeDescriptor value{::ofsl::ofstd::CanonicalJsonTypeKind::structure, "${model.typeName}WireMetadata", nullptr, nullptr, nullptr, fields, ${model.metadataFields.length}, nullptr, 0};
  return value;
}

inline ${publicType} decode${model.typeName}Wire(const std::vector<std::uint8_t>& infoJson, const std::vector<std::uint8_t>& payload) {
  const ByteStorage carrier(infoJson.begin(), infoJson.end());
  const auto metadata = ::ofsl::ofstd::decodeCanonicalJsonValue(carrier, ${descriptorName}());
  return ${publicType}{${construction}};
}`;
}

function buildV2CppUnionWireModel(model, types, context) {
  const wireType = `${model.name}WireChannels`;
  const descriptors = [];
  const encoders = [];
  const decoders = [];
  for (const [index, wireCase] of model.wireCases.entries()) {
    const tree = buildUnionMetadataTree(wireCase);
    const descriptor = emitUnionMetadataDescriptor(model, index, tree, context, descriptors);
    const layers = buildCppUnionLayers(model, wireCase, types, context);
    const metadata = cppUnionMetadataValue(tree, layers);
    const rawAccess = cppUnionFieldAccess(layers, wireCase.raw.path);
    const payload = wireCase.raw.kind === 'string'
      ? `std::vector<std::uint8_t>(${rawAccess}.begin(), ${rawAccess}.end())`
      : rawAccess;
    const body = `const auto carrier = ::ofsl::ofstd::encodeCanonicalJsonValue(${metadata}, ${descriptor}());\n${cppIndent(3)}return {std::vector<std::uint8_t>(carrier.begin(), carrier.end()), ${payload}};`;
    encoders.push(cppNestedUnionIf(layers, body));
    const tagCondition = wireCase.tags
      .map((tag) => `${cppCanonicalMemberPath('metadata', tag.path)}.stringValue == ${JSON.stringify(tag.value)}`)
      .join(' && ');
    const constructed = cppUnionDecodeConstruction(layers, wireCase, context);
    decoders.push(`  try {
    const auto metadata = ::ofsl::ofstd::decodeCanonicalJsonValue(carrier, ${descriptor}());
    if (${tagCondition}) return ${constructed};
  } catch (const std::invalid_argument&) {
  }`);
  }
  const publicType = cppV2Type({ type: model.name }, context);
  return `${descriptors.join('\n\n')}

struct ${wireType} final {
  std::vector<std::uint8_t> infoJson;
  std::vector<std::uint8_t> payload;
};

inline ${wireType} encode${model.name}Wire(const ${publicType}& value) {
${encoders.join('\n')}
  throw std::invalid_argument("${model.name} has an unknown discriminator");
}

inline ${publicType} decode${model.name}Wire(const std::vector<std::uint8_t>& infoJson, const std::vector<std::uint8_t>& payload) {
  const ByteStorage carrier(infoJson.begin(), infoJson.end());
${decoders.join('\n')}
  throw std::invalid_argument("${model.name} metadata has an unknown discriminator");
}`;
}

function buildUnionMetadataTree(wireCase) {
  const root = new Map();
  const insert = (path, leaf) => {
    let node = root;
    for (const segment of path.slice(0, -1)) {
      if (!node.has(segment)) node.set(segment, new Map());
      node = node.get(segment);
    }
    node.set(path.at(-1), leaf);
  };
  for (const tag of wireCase.tags) insert(tag.path, { kind: 'tag', value: tag.value });
  for (const field of wireCase.metadata) insert(field.path, { kind: 'field', path: field.path, type: field.type });
  return root;
}

function emitUnionMetadataDescriptor(model, caseIndex, root, context, output) {
  const visit = (node, path) => {
    const children = [];
    for (const [name, value] of [...node.entries()].sort(([left], [right]) => left.localeCompare(right))) {
      const descriptor = value instanceof Map
        ? `${visit(value, [...path, name])}()`
        : value.kind === 'tag'
          ? 'CanonicalTraits<std::string>::descriptor()'
          : `CanonicalTraits<${cppV2Type(value.type, context)}>::descriptor()`;
      children.push(`    {${JSON.stringify(name)}, &${descriptor}},`);
    }
    const suffix = path.length === 0 ? 'Root' : path.map((part) => part[0].toUpperCase() + part.slice(1)).join('');
    const name = `ofsl${model.name}WireCase${caseIndex}${suffix}Descriptor`;
    output.push(`inline const ::ofsl::ofstd::CanonicalJsonTypeDescriptor& ${name}() {
  static const ::ofsl::ofstd::CanonicalJsonFieldDescriptor fields[] = {
${children.join('\n')}
  };
  static const ::ofsl::ofstd::CanonicalJsonTypeDescriptor value{::ofsl::ofstd::CanonicalJsonTypeKind::structure, "${model.name}WireMetadata", nullptr, nullptr, nullptr, fields, ${children.length}, nullptr, 0};
  return value;
}`);
    return name;
  };
  return visit(root, []);
}

function buildCppUnionLayers(rootModel, wireCase, types, context) {
  const layers = [];
  let model = rootModel;
  let previous = null;
  for (const [index, tag] of wireCase.tags.entries()) {
    const prefix = tag.path.slice(0, -1);
    if (previous) {
      const relative = prefix.slice(previous.prefix.length);
      if (relative.length !== 1) throw new Error(`${rootModel.name}: nested union wire path is unsupported`);
      const field = previous.variant.fields.find((candidate) => candidate.name === relative[0]);
      model = types[field?.logicalType?.type];
      if (model?.kind !== 'union') throw new Error(`${rootModel.name}: nested union wire field is not a named union`);
    }
    const variant = model.variants.find((candidate) => candidate.tag === tag.value);
    if (!variant) throw new Error(`${rootModel.name}: union wire tag ${tag.value} is not declared`);
    const namespace = model.publicOwner.split('.').slice(0, -1).join('::');
    const publicType = context.cppV2PublicTypeBindings?.[model.name];
    const layer = {
      model,
      variant,
      prefix,
      variable: `wire_case_${index}`,
      variantType: publicType
        ? `${publicType}${variant.pascalTag}`
        : `::openfsn::${namespace}::${model.name}${variant.pascalTag}`,
      source: previous ? `${previous.variable}->${prefix.at(-1)}` : 'value',
    };
    layers.push(layer);
    previous = layer;
  }
  return layers;
}

function cppNestedUnionIf(layers, body) {
  let output = '';
  for (const [index, layer] of layers.entries()) {
    output += `${cppIndent(index + 1)}if (const auto* ${layer.variable} = std::get_if<${layer.variantType}>(&${layer.source})) {\n`;
  }
  output += `${cppIndent(layers.length + 1)}${body}\n`;
  for (let index = layers.length - 1; index >= 0; index -= 1) output += `${cppIndent(index + 1)}}\n`;
  return output;
}

function cppUnionMetadataValue(node, layers) {
  const entries = [...node.entries()].sort(([left], [right]) => left.localeCompare(right)).map(([name, value]) => {
    if (value instanceof Map) return `{${JSON.stringify(name)}, ${cppUnionMetadataValue(value, layers)}}`;
    if (value.kind === 'tag') return `{${JSON.stringify(name)}, CanonicalJsonValue::string(${JSON.stringify(value.value)})}`;
    return `{${JSON.stringify(name)}, toCanonical(${cppUnionFieldAccess(layers, value.path)})}`;
  });
  return `CanonicalJsonValue::object({${entries.join(', ')}})`;
}

function cppUnionFieldAccess(layers, path) {
  const layer = [...layers].reverse().find((candidate) => candidate.prefix.every((part, index) => path[index] === part));
  const relative = path.slice(layer.prefix.length);
  if (relative.length !== 1) throw new Error(`${layers[0].model.name}: union field path is unsupported`);
  return `${layer.variable}->${relative[0]}`;
}

function cppUnionDecodeConstruction(layers, wireCase, context) {
  let nested = null;
  for (let index = layers.length - 1; index >= 0; index -= 1) {
    const layer = layers[index];
    const args = layer.variant.fields.map((field) => {
      const path = [...layer.prefix, field.name];
      if (index + 1 < layers.length && samePath(layers[index + 1].prefix, path)) return nested;
      if (samePath(wireCase.raw.path, path)) {
        return wireCase.raw.kind === 'string'
          ? 'std::string(payload.begin(), payload.end())'
          : 'payload';
      }
      const metadata = wireCase.metadata.find((candidate) => samePath(candidate.path, path));
      if (!metadata) throw new Error(`${layers[0].model.name}: union field ${path.join('.')} has no wire source`);
      return `fromCanonical<${cppV2Type(metadata.type, context)}>(${cppCanonicalMemberPath('metadata', path)})`;
    });
    const unionType = cppV2Type({ type: layer.model.name }, context);
    nested = `${unionType}{${layer.variantType}{${args.join(', ')}}}`;
  }
  return nested;
}

function cppCanonicalMemberPath(root, path) {
  return path.reduce((expression, part) => `::ofsl::ofstd::canonicalJsonMember(${expression}, ${JSON.stringify(part)})`, root);
}

function samePath(left, right) {
  return left.length === right.length && left.every((part, index) => part === right[index]);
}

function cppIndent(level) {
  return '  '.repeat(level);
}

function buildV2DescriptorDefinitions(named, types) {
  const emitted = new Set();
  const output = [];
  const descriptorName = (typeRef) => {
    const type = typeRef?.type;
    const primitive = {
      bool: '::ofsl::ofstd::kCanonicalJsonBoolDescriptor',
      int8: '::ofsl::ofstd::kCanonicalJsonInt32Descriptor', uint8: '::ofsl::ofstd::kCanonicalJsonUInt32Descriptor',
      int16: '::ofsl::ofstd::kCanonicalJsonInt32Descriptor', uint16: '::ofsl::ofstd::kCanonicalJsonUInt32Descriptor',
      int32: '::ofsl::ofstd::kCanonicalJsonInt32Descriptor',
      uint32: '::ofsl::ofstd::kCanonicalJsonUInt32Descriptor', int64: '::ofsl::ofstd::kCanonicalJsonInt64Descriptor',
      uint64: '::ofsl::ofstd::kCanonicalJsonUInt64Descriptor', float32: '::ofsl::ofstd::kCanonicalJsonFloat32Descriptor',
      float64: '::ofsl::ofstd::kCanonicalJsonFloat64Descriptor', string: '::ofsl::ofstd::kCanonicalJsonStringDescriptor',
      bytes: '::ofsl::ofstd::kCanonicalJsonBytesDescriptor',
      json_value: '::ofsl::ofstd::kCanonicalJsonValueDescriptor',
    }[type];
    if (primitive) return primitive;
    if (types[type]?.kind === 'enum' || types[type]?.kind === 'struct') {
      emitNamed(type);
      return `k${type}CanonicalJsonDescriptor`;
    }
    if (type === 'array' || type === 'set' || type === 'optional') {
      const child = descriptorName(typeRef.items ?? typeRef.item);
      const key = createHash('sha256').update(JSON.stringify(typeRef)).digest('hex').slice(0, 8);
      const name = `k${type[0].toUpperCase()}${type.slice(1)}${key}CanonicalJsonDescriptor`;
      if (!emitted.has(name)) {
        emitted.add(name);
        output.push(`inline constexpr ::ofsl::ofstd::CanonicalJsonTypeDescriptor ${name}{::ofsl::ofstd::CanonicalJsonTypeKind::${type}, "${type}", &${child}};`);
      }
      return name;
    }
    if (type === 'map') {
      const value = descriptorName(typeRef.value);
      const key = createHash('sha256').update(JSON.stringify(typeRef)).digest('hex').slice(0, 8);
      const name = `kMap${key}CanonicalJsonDescriptor`;
      if (!emitted.has(name)) {
        emitted.add(name);
        output.push(`inline constexpr ::ofsl::ofstd::CanonicalJsonTypeDescriptor ${name}{::ofsl::ofstd::CanonicalJsonTypeKind::map, "map", nullptr, &::ofsl::ofstd::kCanonicalJsonStringDescriptor, &${value}};`);
      }
      return name;
    }
    return '::ofsl::ofstd::kCanonicalJsonNullDescriptor';
  };
  function emitNamed(name) {
    const definition = types[name];
    if (!definition || emitted.has(name)) return;
    emitted.add(name);
    if (definition.kind === 'enum') {
      const valuesName = `k${name}CanonicalJsonEnumValues`;
      output.push(`inline constexpr std::int64_t ${valuesName}[] = {${(definition.values ?? []).map((value) => value.value).join(', ')}};`);
      output.push(`inline constexpr ::ofsl::ofstd::CanonicalJsonTypeDescriptor k${name}CanonicalJsonDescriptor{::ofsl::ofstd::CanonicalJsonTypeKind::enumeration, "${name}", nullptr, nullptr, nullptr, nullptr, 0, ${valuesName}, ${definition.values?.length ?? 0}};`);
      return;
    }
    const fieldsName = `k${name}CanonicalJsonFields`;
    const fields = (definition.fields ?? []).map((field) => `  {"${field.name}", &${descriptorName(field.logicalType ?? field.type)}},`).join('\n');
    output.push(`inline constexpr ::ofsl::ofstd::CanonicalJsonFieldDescriptor ${fieldsName}[] = {\n${fields}\n};`);
    output.push(`inline constexpr ::ofsl::ofstd::CanonicalJsonTypeDescriptor k${name}CanonicalJsonDescriptor{::ofsl::ofstd::CanonicalJsonTypeKind::structure, "${name}", nullptr, nullptr, nullptr, ${fieldsName}, ${definition.fields?.length ?? 0}, nullptr, 0};`);
  }
  for (const type of named) emitNamed(type.name);
  return output.join('\n\n');
}

function buildV2CanonicalTraits(named, context, cppFieldStorageNames) {
  const lines = [];
  lines.push(`template <typename T> struct CanonicalTraits;\ntemplate <typename T> inline CanonicalJsonValue toCanonical(const T& value) { return CanonicalTraits<T>::to(value); }\ntemplate <typename T> inline T fromCanonical(const CanonicalJsonValue& value) { return CanonicalTraits<T>::from(value); }`);
  const primitiveTraits = [
    ['bool', 'boolean(value)', 'value.booleanValue', 'kCanonicalJsonBoolDescriptor'],
    ['std::int8_t', 'signedInteger(value)', narrowSignedCanonicalDecode('std::int8_t'), 'kCanonicalJsonInt32Descriptor'],
    ['std::uint8_t', 'unsignedInteger(value)', narrowUnsignedCanonicalDecode('std::uint8_t'), 'kCanonicalJsonUInt32Descriptor'],
    ['std::int16_t', 'signedInteger(value)', narrowSignedCanonicalDecode('std::int16_t'), 'kCanonicalJsonInt32Descriptor'],
    ['std::uint16_t', 'unsignedInteger(value)', narrowUnsignedCanonicalDecode('std::uint16_t'), 'kCanonicalJsonUInt32Descriptor'],
    ['std::int32_t', 'signedInteger(value)', 'static_cast<std::int32_t>(value.signedValue)', 'kCanonicalJsonInt32Descriptor'],
    ['std::uint32_t', 'unsignedInteger(value)', 'static_cast<std::uint32_t>(value.unsignedValue)', 'kCanonicalJsonUInt32Descriptor'],
    ['std::int64_t', 'signedInteger(value)', 'static_cast<std::int64_t>(value.signedValue)', 'kCanonicalJsonInt64Descriptor'],
    ['std::uint64_t', 'unsignedInteger(value)', 'static_cast<std::uint64_t>(value.unsignedValue)', 'kCanonicalJsonUInt64Descriptor'],
    ['float', 'number(value)', 'static_cast<float>(value.numberValue)', 'kCanonicalJsonFloat32Descriptor'],
    ['double', 'number(value)', 'value.numberValue', 'kCanonicalJsonFloat64Descriptor'],
    ['std::string', 'string(value)', 'value.stringValue', 'kCanonicalJsonStringDescriptor'],
    ['std::vector<std::uint8_t>', 'bytes(ByteStorage(value.begin(), value.end()))', 'std::vector<std::uint8_t>(value.bytesValue.begin(), value.bytesValue.end())', 'kCanonicalJsonBytesDescriptor'],
  ];
  for (const [type, encode, decode, descriptor] of primitiveTraits) {
    lines.push(`template <> struct CanonicalTraits<${type}> { static const auto& descriptor() { return ::ofsl::ofstd::${descriptor}; } static CanonicalJsonValue to(const ${type}& value) { return CanonicalJsonValue::${encode}; } static ${type} from(const CanonicalJsonValue& value) { return ${decode}; } };`);
  }
  lines.push(`template <> struct CanonicalTraits<CanonicalJsonValue> { static const auto& descriptor() { return ::ofsl::ofstd::kCanonicalJsonValueDescriptor; } static CanonicalJsonValue to(const CanonicalJsonValue& value) { return value; } static CanonicalJsonValue from(const CanonicalJsonValue& value) { return value; } };`);
  lines.push(`template <typename T> struct CanonicalTraits<std::vector<T>> { static const auto& descriptor() { if constexpr (std::is_same_v<T, std::uint8_t>) return ::ofsl::ofstd::kCanonicalJsonBytesDescriptor; else { static const ::ofsl::ofstd::CanonicalJsonTypeDescriptor value{::ofsl::ofstd::CanonicalJsonTypeKind::array, "array", &CanonicalTraits<T>::descriptor()}; return value; } } static CanonicalJsonValue to(const std::vector<T>& value) { if constexpr (std::is_same_v<T, std::uint8_t>) return CanonicalJsonValue::bytes(ByteStorage(value.begin(), value.end())); else { std::vector<CanonicalJsonValue> result; result.reserve(value.size()); for (const auto& item : value) result.push_back(toCanonical(item)); return CanonicalJsonValue::array(std::move(result)); } } static std::vector<T> from(const CanonicalJsonValue& value) { if constexpr (std::is_same_v<T, std::uint8_t>) return std::vector<T>(value.bytesValue.begin(), value.bytesValue.end()); else { std::vector<T> result; result.reserve(value.elements.size()); for (const auto& item : value.elements) result.push_back(fromCanonical<T>(item)); return result; } } };`);
  lines.push(`template <typename T> struct CanonicalTraits<std::optional<T>> { static const auto& descriptor() { static const ::ofsl::ofstd::CanonicalJsonTypeDescriptor value{::ofsl::ofstd::CanonicalJsonTypeKind::optional, "optional", &CanonicalTraits<T>::descriptor()}; return value; } static CanonicalJsonValue to(const std::optional<T>& value) { return value.has_value() ? toCanonical(*value) : CanonicalJsonValue{}; } static std::optional<T> from(const CanonicalJsonValue& value) { return value.kind == CanonicalJsonValue::Kind::null_value ? std::nullopt : std::optional<T>{fromCanonical<T>(value)}; } };`);
  lines.push(`template <typename T> struct CanonicalTraits<std::set<T>> { static const auto& descriptor() { static const ::ofsl::ofstd::CanonicalJsonTypeDescriptor value{::ofsl::ofstd::CanonicalJsonTypeKind::set, "set", &CanonicalTraits<T>::descriptor()}; return value; } static CanonicalJsonValue to(const std::set<T>& value) { std::vector<CanonicalJsonValue> result; for (const auto& item : value) result.push_back(toCanonical(item)); return CanonicalJsonValue::array(std::move(result)); } static std::set<T> from(const CanonicalJsonValue& value) { std::set<T> result; for (const auto& item : value.elements) result.emplace(fromCanonical<T>(item)); return result; } };`);
  lines.push(`template <typename T> struct CanonicalTraits<std::map<std::string, T>> { static const auto& descriptor() { static const ::ofsl::ofstd::CanonicalJsonTypeDescriptor value{::ofsl::ofstd::CanonicalJsonTypeKind::map, "map", nullptr, &::ofsl::ofstd::kCanonicalJsonStringDescriptor, &CanonicalTraits<T>::descriptor()}; return value; } static CanonicalJsonValue to(const std::map<std::string, T>& value) { std::vector<std::pair<std::string, CanonicalJsonValue>> result; for (const auto& item : value) result.emplace_back(item.first, toCanonical(item.second)); return CanonicalJsonValue::object(std::move(result)); } static std::map<std::string, T> from(const CanonicalJsonValue& value) { std::map<std::string, T> result; for (const auto& item : value.members) result.emplace(item.first, fromCanonical<T>(item.second)); return result; } };`);
  for (const type of named) {
    const cppName = cppV2Type({ type: type.name }, context);
    if (type.kind === 'enum') {
      lines.push(`template <> struct CanonicalTraits<${cppName}> { static const auto& descriptor() { return k${type.name}CanonicalJsonDescriptor; } static CanonicalJsonValue to(const ${cppName}& value) { return CanonicalJsonValue::signedInteger(static_cast<std::int64_t>(value)); } static ${cppName} from(const CanonicalJsonValue& value) { return static_cast<${cppName}>(value.signedValue); } };`);
    } else {
      // WHY：OFSTD 的既有 typed adapter 以 UTF-8 排序的成员数组执行二分查找；生成的宿主对象必须先按字段名排序，不能依赖 DSL 字段声明顺序。
      const orderedFields = [...(type.fields ?? [])].sort((left, right) => (
        left.name < right.name ? -1 : left.name > right.name ? 1 : 0
      ));
      const encode = orderedFields.map((field) => {
        const storage = cppFieldStorageNames.get(`${type.name}.${field.name}`) ?? field.cppName ?? field.name;
        return `{"${field.name}", toCanonical(value.${storage})}`;
      }).join(', ');
      const decode = (type.fields ?? []).map((field) => {
        const storage = cppFieldStorageNames.get(`${type.name}.${field.name}`) ?? field.cppName ?? field.name;
        return `result.${storage} = fromCanonical<${cppV2Type(field.logicalType ?? field.type, context)}>(::ofsl::ofstd::canonicalJsonMember(value, "${field.name}"));`;
      }).join('\n    ');
      lines.push(`template <> struct CanonicalTraits<${cppName}> { static const auto& descriptor() { return k${type.name}CanonicalJsonDescriptor; } static CanonicalJsonValue to(const ${cppName}& value) { return CanonicalJsonValue::object({${encode}}); } static ${cppName} from(const CanonicalJsonValue& value) { ${cppName} result{}; ${decode} return result; } };`);
    }
  }
  return lines.join('\n\n');
}

function narrowSignedCanonicalDecode(cppType) {
  return `[&]() { const auto raw = value.signedValue; if (raw < static_cast<std::int64_t>(std::numeric_limits<${cppType}>::min()) || raw > static_cast<std::int64_t>(std::numeric_limits<${cppType}>::max())) throw std::invalid_argument("canonical JSON signed integer exceeds target range"); return static_cast<${cppType}>(raw); }()`;
}

function narrowUnsignedCanonicalDecode(cppType) {
  return `[&]() { const auto raw = value.unsignedValue; if (raw > static_cast<std::uint64_t>(std::numeric_limits<${cppType}>::max())) throw std::invalid_argument("canonical JSON unsigned integer exceeds target range"); return static_cast<${cppType}>(raw); }()`;
}
