// v2 composite C++ adapter：从唯一 IDL logical type 机械投影 descriptor 与 Core-facing owned type。
import { createHash } from 'node:crypto';

const PRIMITIVE_DESCRIPTORS = Object.freeze({
  null: 'ofsl::ofstd::kCanonicalJsonNullDescriptor',
  bool: 'ofsl::ofstd::kCanonicalJsonBoolDescriptor',
  int8: 'ofsl::ofstd::kCanonicalJsonInt32Descriptor',
  uint8: 'ofsl::ofstd::kCanonicalJsonUInt32Descriptor',
  int16: 'ofsl::ofstd::kCanonicalJsonInt32Descriptor',
  uint16: 'ofsl::ofstd::kCanonicalJsonUInt32Descriptor',
  int32: 'ofsl::ofstd::kCanonicalJsonInt32Descriptor',
  uint32: 'ofsl::ofstd::kCanonicalJsonUInt32Descriptor',
  int64: 'ofsl::ofstd::kCanonicalJsonInt64Descriptor',
  uint64: 'ofsl::ofstd::kCanonicalJsonUInt64Descriptor',
  float32: 'ofsl::ofstd::kCanonicalJsonFloat32Descriptor',
  float64: 'ofsl::ofstd::kCanonicalJsonFloat64Descriptor',
  string: 'ofsl::ofstd::kCanonicalJsonStringDescriptor',
  bytes: 'ofsl::ofstd::kCanonicalJsonBytesDescriptor',
  json_value: 'ofsl::ofstd::kCanonicalJsonValueDescriptor',
});

export function buildCppCanonicalJsonAdapter({ functions = [], validationFunctions = [], types = {}, failures = [] } = {}) {
  const descriptors = new Map();
  const namedDescriptors = new Map();
  const aliases = new Map();
  const anonymousBridges = new Map();
  const valueEncodeDescriptors = new Map();
  const emission = [];
  const loweringNames = new Set();
  const directLoweringNames = new Set();

  const ensure = (typeRef, preferredName = '') => {
    const resolvedTypeRef = resolveAliasType(typeRef, types);
    const primitive = PRIMITIVE_DESCRIPTORS[resolvedTypeRef?.type];
    if (primitive) {
      if (resolvedTypeRef?.type === 'json_value' && preferredName) {
        aliases.set(toPascal(preferredName), `using ${toPascal(preferredName)} = ofsl::ofstd::CanonicalJsonValue;`);
      }
      return primitive;
    }
    const named = types[resolvedTypeRef?.type];
    if (named?.kind === 'enum' || named?.kind === 'struct') {
      const name = resolvedTypeRef.type;
      const descriptorName = `k${toPascal(name)}CanonicalJsonDescriptor`;
      if (!namedDescriptors.has(name)) {
        namedDescriptors.set(name, { name, descriptorName, definition: named, state: 'pending' });
        emitNamed(name);
      }
      return descriptorName;
    }
    if (['array', 'set', 'map', 'optional'].includes(resolvedTypeRef?.type)) {
      const signature = stableTypeSignature(resolvedTypeRef);
      const descriptorName = `k${toPascal(preferredName || resolvedTypeRef.type)}${shortHash(signature)}CanonicalJsonDescriptor`;
      if (!descriptors.has(signature)) {
        const entry = { signature, descriptorName, typeRef: resolvedTypeRef, state: 'pending', text: '' };
        descriptors.set(signature, entry);
        entry.text = emitAnonymous(entry, preferredName);
        entry.state = 'done';
        emission.push(entry.text);
      }
      aliases.set(toPascal(preferredName || `${typeRef.type}Value`),
        `using ${toPascal(preferredName || `${resolvedTypeRef.type}Value`)} = ofsl::ofstd::CanonicalJsonValue;`);
      return descriptors.get(signature).descriptorName;
    }
    throw new Error(`v2 C++ canonical JSON descriptor 不支持 logical type ${typeRef?.type ?? '[missing]'}`);
  };

  const emitNamed = (name) => {
    const entry = namedDescriptors.get(name);
    if (!entry || entry.state === 'done') return;
    if (entry.state === 'visiting') throw new Error(`v2 C++ canonical JSON descriptor cycle: ${name}`);
    entry.state = 'visiting';
    const definition = entry.definition;
    if (definition.kind === 'enum') {
      const valuesName = `k${toPascal(name)}CanonicalJsonEnumValues`;
      const values = (definition.values ?? []).map((item) => Number(item.value));
      entry.text = `inline constexpr std::int64_t ${valuesName}[] = {${values.join(', ')}};
inline constexpr ofsl::ofstd::CanonicalJsonTypeDescriptor ${entry.descriptorName}{
    ofsl::ofstd::CanonicalJsonTypeKind::enumeration, ${JSON.stringify(name)}, nullptr, nullptr, nullptr,
    nullptr, 0, ${valuesName}, ${values.length}};`;
    } else {
      const fields = (definition.fields ?? []).map((field) => ({
        name: field.name,
        descriptor: ensure(field.logicalType ?? field.type, `${name}${toPascal(field.name)}`),
      }));
      const fieldsName = `k${toPascal(name)}CanonicalJsonFields`;
      const fieldsDeclaration = fields.length ? `inline constexpr ofsl::ofstd::CanonicalJsonFieldDescriptor ${fieldsName}[] = {
${fields.map((field) => `  {${JSON.stringify(field.name)}, &${field.descriptor}},`).join('\n')}
};
` : '';
      entry.text = `${fieldsDeclaration}inline constexpr ofsl::ofstd::CanonicalJsonTypeDescriptor ${entry.descriptorName}{
    ofsl::ofstd::CanonicalJsonTypeKind::structure, ${JSON.stringify(name)}, nullptr, nullptr, nullptr,
    ${fields.length ? fieldsName : 'nullptr'}, ${fields.length}, nullptr, 0${definition.rejectUnknownFields === true ? ', true' : ''}};`;
    }
    entry.state = 'done';
    emission.push(entry.text);
  };

  const emitAnonymous = (entry, preferredName) => {
    const typeRef = entry.typeRef;
    const label = preferredName || typeRef.type;
    if (typeRef.type === 'array' || typeRef.type === 'set' || typeRef.type === 'optional') {
      const item = typeRef.items ?? typeRef.item;
      const itemDescriptor = ensure(item, `${label}Item`);
      return `inline constexpr ofsl::ofstd::CanonicalJsonTypeDescriptor ${entry.descriptorName}{
    ofsl::ofstd::CanonicalJsonTypeKind::${typeRef.type}, ${JSON.stringify(label)}, &${itemDescriptor}};`;
    }
    const keyDescriptor = ensure(typeRef.key, `${label}Key`);
    const valueDescriptor = ensure(typeRef.value, `${label}Value`);
    return `inline constexpr ofsl::ofstd::CanonicalJsonTypeDescriptor ${entry.descriptorName}{
    ofsl::ofstd::CanonicalJsonTypeKind::map, ${JSON.stringify(label)}, nullptr,
    &${keyDescriptor}, &${valueDescriptor}};`;
  };

  for (const fn of functions) {
    for (const param of fn.cAbi?.params ?? []) {
      if (param.abiKind !== 'utf8_json') continue;
      const alias = logicalAlias(param.logicalType, `${toPascal(fn.name)}${toPascal(param.name)}`, types);
      param.cppCanonicalJson = {
        alias,
        descriptor: ensure(param.logicalType, alias),
        valueName: `${param.cName}_typed`,
        lower: typeof fn.generatedCoreAnchor === 'string' && types[param.logicalType?.type]?.kind === 'struct'
          ? `lower${toPascal(param.logicalType.type)}CanonicalValue`
          : null,
      };
      if (param.cppCanonicalJson.lower) {
        loweringNames.add(param.logicalType.type);
        directLoweringNames.add(param.logicalType.type);
      }
      if (typeof fn.generatedCoreAnchor === 'string' && isCanonicalComposite(param.logicalType, types)) {
        const bridgeType = resolveAliasType(param.logicalType, types);
        collectTypeStructs(bridgeType, types, loweringNames);
        aliases.set(alias, `using ${alias} = ${cppOwnedType(bridgeType, types)};`);
        anonymousBridges.set(alias, {
          name: alias,
          typeRef: bridgeType,
          descriptorName: param.cppCanonicalJson.descriptor,
        });
      }
      if (!types[param.logicalType?.type]) {
        if (!aliases.has(alias)) aliases.set(alias, `using ${alias} = ofsl::ofstd::CanonicalJsonValue;`);
      }
    }
    if (fn.cAbi?.returns?.abiKind === 'utf8_json') {
      const alias = logicalAlias(fn.cAbi.returns.logicalType, `${toPascal(fn.name)}Result`, types);
      fn.cAbi.transportManagedCompositeResult = fn.cAbi.params.some((param) => param.abiKind === 'resource');
      fn.cAbi.returns.cppCanonicalJson = {
        alias,
        descriptor: ensure(fn.cAbi.returns.logicalType, alias),
        valueName: 'typed_result',
        raise: typeof fn.generatedCoreAnchor === 'string' && types[fn.cAbi.returns.logicalType?.type]?.kind === 'struct'
          ? `raise${toPascal(fn.cAbi.returns.logicalType.type)}CanonicalValue`
          : null,
      };
      if (fn.cAbi.returns.cppCanonicalJson.raise) {
        loweringNames.add(fn.cAbi.returns.logicalType.type);
        directLoweringNames.add(fn.cAbi.returns.logicalType.type);
      }
      if (typeof fn.generatedCoreAnchor === 'string' && isCanonicalComposite(fn.cAbi.returns.logicalType, types)) {
        const bridgeType = resolveAliasType(fn.cAbi.returns.logicalType, types);
        collectTypeStructs(bridgeType, types, loweringNames);
        aliases.set(alias, `using ${alias} = ${cppOwnedType(bridgeType, types)};`);
        anonymousBridges.set(alias, {
          name: alias,
          typeRef: bridgeType,
          descriptorName: fn.cAbi.returns.cppCanonicalJson.descriptor,
        });
      }
      if (!types[fn.cAbi.returns.logicalType?.type]) {
        if (!aliases.has(alias)) aliases.set(alias, `using ${alias} = ofsl::ofstd::CanonicalJsonValue;`);
      }
    }
  }

  for (const fn of validationFunctions) {
    const closedParams = (fn.cAbi?.params ?? []).filter((param) => containsClosedStruct(param.logicalType, types));
    const budget = fn.attributes?.canonical_input_max_bytes;
    if (closedParams.length > 0) {
      if (!Number.isSafeInteger(budget)) {
        failures.push(`${fn.name}: canonical input 预算无法表示为安全的 C++ 整数字面量`);
        continue;
      }
      if (closedParams.some((param) => param.abiKind !== 'utf8_json')) {
        failures.push(`${fn.name}: canonical input 的 C++ 投影仅支持 UTF-8 JSON ABI carrier`);
        continue;
      }
      for (const param of closedParams) {
        param.cppCanonicalValidationDescriptor = ensure(param.logicalType, toPascal(param.name));
        param.cppCanonicalInputMaxBytes = budget;
      }
    }
    if (fn.isAsyncOperation === true && fn.isDeferredOperation !== true
        && typeof fn.generatedCoreAnchor === 'string') {
      const registerValueEncoder = (typeRef) => {
        const resolvedTypeRef = resolveAliasType(typeRef, types);
        if (types[resolvedTypeRef?.type]?.kind === 'struct') {
          valueEncodeDescriptors.set(resolvedTypeRef.type, ensure(resolvedTypeRef, resolvedTypeRef.type));
        }
      };
      for (const param of fn.cAbi?.params ?? []) {
        if (param.abiKind === 'utf8_json') registerValueEncoder(param.logicalType);
      }
      const result = fn.cAbi?.returns;
      if (result?.abiKind === 'utf8_json') {
        const resolvedResultType = resolveAliasType(result.logicalType, types);
        const valueType = result.isOptionalReturn === true && resolvedResultType?.type === 'optional'
          ? resolvedResultType.item
          : resolvedResultType;
        registerValueEncoder(valueType);
      }
    }
  }
  for (const name of namedDescriptors.keys()) emitNamed(name);
  for (const name of [...loweringNames]) collectNestedStructs(name, types, loweringNames);
  const definitions = emission;
  const loweredStructs = [...namedDescriptors.values()]
    .filter((entry) => entry.definition.kind === 'struct' && loweringNames.has(entry.name))
    .sort((left, right) => compareOrdinal(left.name, right.name));
  const loweringDeclarations = loweredStructs.map((entry) => {
    const pascal = toPascal(entry.name);
    return `template <typename Target>\ninline Target lower${pascal}CanonicalValue(const ofsl::ofstd::CanonicalJsonValue& input);\ntemplate <typename Source>\ninline ofsl::ofstd::CanonicalJsonValue raise${pascal}CanonicalValue(const Source& input);`;
  }).join('\n');
  const loweringDefinitions = loweredStructs
    .map((entry) => emitStructLowering(entry.name, entry.definition, types)).join('\n\n');
  const lowering = loweringDeclarations.length === 0
    ? ''
    : `${loweringDeclarations}\n\n${loweringDefinitions}`;
  const bridges = [
    ...loweredStructs
      .filter((entry) => directLoweringNames.has(entry.name))
      .map((entry) => emitCanonicalBridge(entry.name, entry.descriptorName)),
    ...[...anonymousBridges.values()]
      .sort((left, right) => compareOrdinal(left.name, right.name))
      .map((entry) => emitAnonymousCanonicalBridge(entry.name, entry.typeRef, entry.descriptorName, types)),
    ...[...valueEncodeDescriptors.entries()]
      .sort(([left], [right]) => compareOrdinal(left, right))
      .map(([name, descriptor]) => emitCanonicalValueEncodeBridge(name, descriptor)),
  ].join('\n\n');
  const optionalStorageHelpers = `template <typename T>
struct GeneratedCanonicalOptionalStorageTraits {
  using value_type = T;
  static constexpr bool optional = false;
};

template <typename T>
struct GeneratedCanonicalOptionalStorageTraits<std::optional<T>> {
  using value_type = T;
  static constexpr bool optional = true;
};

template <typename Storage, typename Lower>
Storage generatedCanonicalLowerOptional(
    const ofsl::ofstd::CanonicalJsonValue& input, Lower lower) {
  if (input.kind == ofsl::ofstd::CanonicalJsonValue::Kind::null_value) return Storage{};
  if constexpr (std::is_same_v<Storage, ofsl::ofstd::CanonicalJsonValue>) {
    return input;
  } else {
    using Item = typename GeneratedCanonicalOptionalStorageTraits<Storage>::value_type;
    return Storage(static_cast<Item>(lower(input)));
  }
}

template <typename Storage, typename Raise>
ofsl::ofstd::CanonicalJsonValue generatedCanonicalRaiseOptional(
    const Storage& input, Raise raise) {
  if constexpr (std::is_same_v<Storage, ofsl::ofstd::CanonicalJsonValue>) {
    return input;
  } else if constexpr (GeneratedCanonicalOptionalStorageTraits<Storage>::optional) {
    return input.has_value() ? raise(*input) : ofsl::ofstd::CanonicalJsonValue{};
  } else {
    return raise(input);
  }
}`;
  return {
    active: definitions.length !== 0 || aliases.size !== 0,
    aliases: [optionalStorageHelpers, ...[...aliases.values()].sort(compareOrdinal)].join('\n'),
    descriptors: definitions.join('\n\n'),
    lowering,
    bridges,
  };
}

function containsClosedStruct(typeRef, types, visited = new Set()) {
  if (!typeRef || typeof typeRef !== 'object') return false;
  const name = typeRef?.type;
  const definition = types[name];
  if (definition && visited.has(name)) return false;
  if (definition) visited.add(name);
  if (definition?.kind === 'struct') {
    if (definition.rejectUnknownFields === true) return true;
    return (definition.fields ?? []).some((field) => containsClosedStruct(field.logicalType ?? field.type, types, visited));
  }
  if (definition?.kind === 'alias') return containsClosedStruct(definition.carrier ?? definition.target, types, visited);
  if (definition?.kind === 'union') return (definition.variants ?? []).some((variant) =>
    (variant.fields ?? []).some((field) => containsClosedStruct(field.logicalType ?? field.type, types, visited)));
  return ['item', 'items', 'key', 'value'].some((key) => containsClosedStruct(typeRef?.[key], types, visited));
}

function emitCanonicalValueEncodeBridge(name, descriptorName) {
  return `ofsn_status_t generatedCanonicalEncode${toPascal(name)}(
    const ofsl::ofstd::CanonicalJsonValue& input, std::uint8_t* output, std::uint64_t capacity,
    std::uint64_t* requiredLength, const ofsl::ofstd::JsonBudget& budget) noexcept {
  if (requiredLength == nullptr) return OFSN_ERR_NULL_PTR;
  try {
    const auto carrier = ofsl::ofstd::encodeCanonicalJsonValue(input, ${descriptorName}, budget);
    *requiredLength = static_cast<std::uint64_t>(carrier.size());
    if (output == nullptr && capacity == 0) return OFSN_OK;
    if (output == nullptr) return OFSN_ERR_NULL_PTR;
    if (capacity < carrier.size()) return OFSN_ERR_BUFFER_TOO_SMALL;
    if (!carrier.empty()) std::memcpy(output, carrier.data(), carrier.size());
    return OFSN_OK;
  } catch (const std::bad_alloc&) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (const std::invalid_argument&) {
    return OFSN_ERR_INVALID_ARG;
  } catch (...) {
    return OFSN_ERR_INTERNAL;
  }
}`;
}

function collectNestedStructs(name, types, loweringNames) {
  const definition = types[name];
  if (definition?.kind !== 'struct') return;
  for (const field of definition.fields ?? []) {
    collectTypeStructs(field.logicalType ?? field.type, types, loweringNames);
  }
}

function collectTypeStructs(typeRef, types, loweringNames) {
  const resolvedTypeRef = resolveAliasType(typeRef, types);
  const type = resolvedTypeRef?.type;
  if (types[type]?.kind === 'struct') {
    if (loweringNames.has(type)) return;
    loweringNames.add(type);
    collectNestedStructs(type, types, loweringNames);
    return;
  }
  for (const key of ['items', 'item', 'key', 'value']) {
    if (resolvedTypeRef?.[key]) collectTypeStructs(resolvedTypeRef[key], types, loweringNames);
  }
}

function emitStructLowering(name, definition, types) {
  const sortedFields = [...(definition.fields ?? [])].sort((left, right) => compareOrdinal(left.name, right.name));
  const lowerLines = [`template <typename Target>`,
    `inline Target lower${toPascal(name)}CanonicalValue(const ofsl::ofstd::CanonicalJsonValue& input) {`,
    `  Target result{};`];
  const raisedMembers = [];
  for (const field of sortedFields) {
    const typeRef = field.logicalType ?? field.type;
    const source = `ofsl::ofstd::canonicalJsonMember(input, ${JSON.stringify(field.name)})`;
    lowerLines.push(`  result.${field.name} = ${lowerScalarExpression(typeRef, source, types, `decltype(result.${field.name})`)};`);
    raisedMembers.push(`    {${JSON.stringify(field.name)}, ${raiseScalarExpression(typeRef, `input.${field.name}`, types)}},`);
  }
  lowerLines.push('  return result;', '}');
  return `${lowerLines.join('\n')}

template <typename Source>
inline ofsl::ofstd::CanonicalJsonValue raise${toPascal(name)}CanonicalValue(const Source& input) {
  return ofsl::ofstd::CanonicalJsonValue::object({
${raisedMembers.join('\n')}
  });
}`;
}

function emitCanonicalBridge(name, descriptorName) {
  const pascal = toPascal(name);
  return `ofsn_status_t generatedCanonicalDecode${pascal}(
    const std::uint8_t* input, std::uint64_t inputLength, ${name}* output,
    const ofsl::ofstd::JsonBudget& budget) noexcept {
  if (output == nullptr || (input == nullptr && inputLength != 0)) return OFSN_ERR_NULL_PTR;
  if (inputLength > static_cast<std::uint64_t>(std::numeric_limits<std::size_t>::max())) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  }
  try {
    ofsl::ofstd::ByteStorage carrier;
    if (inputLength != 0) carrier.assign(input, input + static_cast<std::size_t>(inputLength));
    *output = lower${pascal}CanonicalValue<${name}>(
        ofsl::ofstd::decodeCanonicalJsonValue(carrier, ${descriptorName}, budget));
    return OFSN_OK;
  } catch (const std::bad_alloc&) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (const std::invalid_argument&) {
    return OFSN_ERR_INVALID_ARG;
  } catch (...) {
    return OFSN_ERR_INTERNAL;
  }
}

ofsn_status_t generatedCanonicalDecode${pascal}(
    const std::uint8_t* input, std::uint64_t inputLength, ${name}* output) noexcept {
  return generatedCanonicalDecode${pascal}(
      input, inputLength, output,
      ofsl::ofstd::JsonBudget{std::numeric_limits<std::uint64_t>::max(),
                             std::numeric_limits<std::uint64_t>::max(), 64, 65'536});
}

ofsn_status_t generatedCanonicalEncode${pascal}(
    const ${name}& input, std::uint8_t* output, std::uint64_t capacity,
    std::uint64_t* requiredLength, const ofsl::ofstd::JsonBudget& budget) noexcept {
  if (requiredLength == nullptr) return OFSN_ERR_NULL_PTR;
  try {
    const auto carrier = ofsl::ofstd::encodeCanonicalJsonValue(
        raise${pascal}CanonicalValue(input), ${descriptorName}, budget);
    *requiredLength = static_cast<std::uint64_t>(carrier.size());
    if (output == nullptr && capacity == 0) return OFSN_OK;
    if (output == nullptr) return OFSN_ERR_NULL_PTR;
    if (capacity < carrier.size()) return OFSN_ERR_BUFFER_TOO_SMALL;
    if (!carrier.empty()) std::memcpy(output, carrier.data(), carrier.size());
    return OFSN_OK;
  } catch (const std::bad_alloc&) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (const std::invalid_argument&) {
    return OFSN_ERR_INVALID_ARG;
  } catch (...) {
    return OFSN_ERR_INTERNAL;
  }
}

ofsn_status_t generatedCanonicalEncode${pascal}(
    const ${name}& input, std::uint8_t* output, std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  return generatedCanonicalEncode${pascal}(
      input, output, capacity, requiredLength,
      ofsl::ofstd::JsonBudget{std::numeric_limits<std::uint64_t>::max(),
                             std::numeric_limits<std::uint64_t>::max(), 64, 65'536});
}`;
}

function emitAnonymousCanonicalBridge(name, typeRef, descriptorName, types) {
  const cppType = cppOwnedType(typeRef, types);
  const lower = lowerScalarExpression(typeRef, 'decoded', types, cppType);
  const raise = raiseScalarExpression(typeRef, 'input', types);
  return `ofsn_status_t generatedCanonicalDecode${name}(
    const std::uint8_t* input, std::uint64_t inputLength, ${cppType}* output,
    const ofsl::ofstd::JsonBudget& budget) noexcept {
  if (output == nullptr || (input == nullptr && inputLength != 0)) return OFSN_ERR_NULL_PTR;
  if (inputLength > static_cast<std::uint64_t>(std::numeric_limits<std::size_t>::max())) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  }
  try {
    ofsl::ofstd::ByteStorage carrier;
    if (inputLength != 0) carrier.assign(input, input + static_cast<std::size_t>(inputLength));
    const auto decoded = ofsl::ofstd::decodeCanonicalJsonValue(carrier, ${descriptorName}, budget);
    *output = ${lower};
    return OFSN_OK;
  } catch (const std::bad_alloc&) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (const std::invalid_argument&) {
    return OFSN_ERR_INVALID_ARG;
  } catch (...) {
    return OFSN_ERR_INTERNAL;
  }
}

ofsn_status_t generatedCanonicalDecode${name}(
    const std::uint8_t* input, std::uint64_t inputLength, ${cppType}* output) noexcept {
  return generatedCanonicalDecode${name}(
      input, inputLength, output,
      ofsl::ofstd::JsonBudget{std::numeric_limits<std::uint64_t>::max(),
                             std::numeric_limits<std::uint64_t>::max(), 64, 65'536});
}

ofsn_status_t generatedCanonicalEncode${name}(
    const ${cppType}& input, std::uint8_t* output, std::uint64_t capacity,
    std::uint64_t* requiredLength, const ofsl::ofstd::JsonBudget& budget) noexcept {
  if (requiredLength == nullptr) return OFSN_ERR_NULL_PTR;
  try {
    const auto carrier = ofsl::ofstd::encodeCanonicalJsonValue(${raise}, ${descriptorName}, budget);
    *requiredLength = static_cast<std::uint64_t>(carrier.size());
    if (output == nullptr && capacity == 0) return OFSN_OK;
    if (output == nullptr) return OFSN_ERR_NULL_PTR;
    if (capacity < carrier.size()) return OFSN_ERR_BUFFER_TOO_SMALL;
    if (!carrier.empty()) std::memcpy(output, carrier.data(), carrier.size());
    return OFSN_OK;
  } catch (const std::bad_alloc&) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (const std::invalid_argument&) {
    return OFSN_ERR_INVALID_ARG;
  } catch (...) {
    return OFSN_ERR_INTERNAL;
  }
}

ofsn_status_t generatedCanonicalEncode${name}(
    const ${cppType}& input, std::uint8_t* output, std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  return generatedCanonicalEncode${name}(
      input, output, capacity, requiredLength,
      ofsl::ofstd::JsonBudget{std::numeric_limits<std::uint64_t>::max(),
                             std::numeric_limits<std::uint64_t>::max(), 64, 65'536});
}`;
}

function lowerScalarExpression(typeRef, source, types, targetType) {
  const resolvedTypeRef = resolveAliasType(typeRef, types);
  if (resolvedTypeRef !== typeRef) return lowerScalarExpression(resolvedTypeRef, source, types, targetType);
  const type = resolvedTypeRef?.type;
  if (type === 'bool') return `${source}.booleanValue`;
  if (['int8', 'int16'].includes(type)) {
    return `[&]() {
    const auto value = ${source}.signedValue;
    if (value < static_cast<std::int64_t>(std::numeric_limits<${targetType}>::min())
        || value > static_cast<std::int64_t>(std::numeric_limits<${targetType}>::max())) {
      throw std::invalid_argument("canonical JSON signed integer exceeds target range");
    }
    return static_cast<${targetType}>(value);
  }()`;
  }
  if (['uint8', 'uint16'].includes(type)) {
    return `[&]() {
    const auto value = ${source}.unsignedValue;
    if (value > static_cast<std::uint64_t>(std::numeric_limits<${targetType}>::max())) {
      throw std::invalid_argument("canonical JSON unsigned integer exceeds target range");
    }
    return static_cast<${targetType}>(value);
  }()`;
  }
  if (['int32', 'int64'].includes(type)) return `static_cast<${targetType}>(${source}.signedValue)`;
  if (['uint32', 'uint64'].includes(type)) return `static_cast<${targetType}>(${source}.unsignedValue)`;
  if (type === 'float32' || type === 'float64') return `static_cast<${targetType}>(${source}.numberValue)`;
  if (type === 'string') return `${source}.stringValue`;
  if (type === 'bytes') return `${targetType}{${source}.bytesValue.begin(), ${source}.bytesValue.end()}`;
  if (type === 'json_value') return source;
  if (types[type]?.kind === 'enum') return `static_cast<${targetType}>(${source}.signedValue)`;
  if (types[type]?.kind === 'struct') return `lower${toPascal(type)}CanonicalValue<${targetType}>(${source})`;
  if (type === 'optional') {
    const itemType = cppDependentMemberType(`GeneratedCanonicalOptionalStorageTraits<${targetType}>`, 'value_type');
    return `generatedCanonicalLowerOptional<${targetType}>(${source}, [](const auto& decoded) {
    return ${lowerScalarExpression(typeRef.item, 'decoded', types, itemType)};
  })`;
  }
  if (type === 'array' || type === 'set') {
    const itemType = cppDependentMemberType(targetType, 'value_type');
    const insert = type === 'set' ? 'insert' : 'push_back';
    return `[&]() {
    ${targetType} value{};
    for (const auto& item : ${source}.elements) value.${insert}(${lowerScalarExpression(typeRef.items, 'item', types, itemType)});
    return value;
  }()`;
  }
  if (type === 'map') {
    if (typeRef.key?.type !== 'string') throw new Error('v2 C++ typed lowering 仅支持 string map key');
    const valueType = cppDependentMemberType(targetType, 'mapped_type');
    return `[&]() {
    ${targetType} value{};
    for (const auto& member : ${source}.members) value.emplace(member.first, ${lowerScalarExpression(typeRef.value, 'member.second', types, valueType)});
    return value;
  }()`;
  }
  throw new Error(`v2 C++ typed lowering 不支持 ${type ?? '[missing]'}`);
}

function cppDependentMemberType(type, member) {
  return `typename ${String(type).replace(/^typename\s+/, '')}::${member}`;
}

function raiseScalarExpression(typeRef, source, types) {
  const resolvedTypeRef = resolveAliasType(typeRef, types);
  if (resolvedTypeRef !== typeRef) return raiseScalarExpression(resolvedTypeRef, source, types);
  const type = resolvedTypeRef?.type;
  if (type === 'bool') return `ofsl::ofstd::CanonicalJsonValue::boolean(${source})`;
  if (['int8', 'int16', 'int32', 'int64'].includes(type) || types[type]?.kind === 'enum') {
    return `ofsl::ofstd::CanonicalJsonValue::signedInteger(static_cast<std::int64_t>(${source}))`;
  }
  if (['uint8', 'uint16', 'uint32', 'uint64'].includes(type)) {
    return `ofsl::ofstd::CanonicalJsonValue::unsignedInteger(static_cast<std::uint64_t>(${source}))`;
  }
  if (type === 'float32' || type === 'float64') return `ofsl::ofstd::CanonicalJsonValue::number(${source})`;
  if (type === 'string') return `ofsl::ofstd::CanonicalJsonValue::string(${source})`;
  if (type === 'bytes') return `ofsl::ofstd::CanonicalJsonValue::bytes({(${source}).begin(), (${source}).end()})`;
  if (type === 'json_value') return source;
  if (types[type]?.kind === 'struct') return `raise${toPascal(type)}CanonicalValue(${source})`;
  if (type === 'optional') {
    return `generatedCanonicalRaiseOptional(${source}, [](const auto& value) {
      return ${raiseScalarExpression(typeRef.item, 'value', types)};
    })`;
  }
  if (type === 'array' || type === 'set') {
    return `[&]() {
      std::vector<ofsl::ofstd::CanonicalJsonValue> values;
      values.reserve((${source}).size());
      for (const auto& item : (${source})) values.push_back(${raiseScalarExpression(typeRef.items, 'item', types)});
      return ofsl::ofstd::CanonicalJsonValue::array(std::move(values));
    }()`;
  }
  if (type === 'map') {
    if (typeRef.key?.type !== 'string') throw new Error('v2 C++ typed raising 仅支持 string map key');
    return `[&]() {
      std::vector<std::pair<std::string, ofsl::ofstd::CanonicalJsonValue>> members;
      members.reserve((${source}).size());
      for (const auto& member : (${source})) members.emplace_back(member.first, ${raiseScalarExpression(typeRef.value, 'member.second', types)});
      return ofsl::ofstd::CanonicalJsonValue::object(std::move(members));
    }()`;
  }
  throw new Error(`v2 C++ typed raising 不支持 ${type ?? '[missing]'}`);
}

function logicalAlias(typeRef, fallback, types) {
  if (types[typeRef?.type]?.kind === 'struct') return toPascal(typeRef.type);
  if (typeRef?.type === 'optional' && types[typeRef.item?.type]?.kind === 'struct') {
    return `Optional${toPascal(typeRef.item.type)}`;
  }
  return fallback;
}

function isAnonymousComposite(typeRef, types) {
  return ['array', 'set', 'map', 'optional'].includes(typeRef?.type) && !types[typeRef?.type];
}

function isCanonicalComposite(typeRef, types) {
  if (isAnonymousComposite(typeRef, types)) return true;
  const resolvedTypeRef = resolveAliasType(typeRef, types);
  return types[typeRef?.type]?.kind === 'alias'
    && ['array', 'set', 'map', 'optional'].includes(resolvedTypeRef?.type);
}

function cppOwnedType(typeRef, types) {
  const resolvedTypeRef = resolveAliasType(typeRef, types);
  if (resolvedTypeRef !== typeRef) return cppOwnedType(resolvedTypeRef, types);
  const type = resolvedTypeRef?.type;
  const primitive = {
    bool: 'bool',
    int8: 'std::int8_t',
    uint8: 'std::uint8_t',
    int16: 'std::int16_t',
    uint16: 'std::uint16_t',
    int32: 'std::int32_t',
    uint32: 'std::uint32_t',
    int64: 'std::int64_t',
    uint64: 'std::uint64_t',
    float32: 'float',
    float64: 'double',
    string: 'std::string',
    bytes: 'std::vector<std::uint8_t>',
    json_value: '::ofsl::ofstd::CanonicalJsonValue',
  }[type];
  if (primitive) return primitive;
  if (types[type]?.kind === 'struct' || types[type]?.kind === 'enum') return toPascal(type);
  if (type === 'array') return `std::vector<${cppOwnedType(typeRef.items, types)}>`;
  if (type === 'set') return `std::set<${cppOwnedType(typeRef.items, types)}>`;
  if (type === 'map') return `std::map<${cppOwnedType(typeRef.key, types)}, ${cppOwnedType(typeRef.value, types)}>`;
  if (type === 'optional') return `std::optional<${cppOwnedType(typeRef.item, types)}>`;
  throw new Error(`v2 C++ owned type 不支持 ${type ?? '[missing]'}`);
}

function resolveAliasType(typeRef, types) {
  let current = typeRef;
  const visited = new Set();
  while (types[current?.type]?.kind === 'alias') {
    if (visited.has(current.type)) throw new Error(`v2 C++ canonical JSON 类型别名出现循环引用：${current.type}`);
    visited.add(current.type);
    const definition = types[current.type];
    current = definition.carrier ?? definition.target;
    if (!current || typeof current.type !== 'string') {
      throw new Error(`v2 C++ canonical JSON 类型别名 ${[...visited].at(-1)} 缺少有效载体`);
    }
  }
  return current;
}

function stableTypeSignature(typeRef) {
  if (!typeRef || typeof typeRef !== 'object') return 'invalid';
  const result = { type: typeRef.type };
  for (const key of ['items', 'item', 'key', 'value']) {
    if (typeRef[key]) result[key] = JSON.parse(stableTypeSignature(typeRef[key]));
  }
  return JSON.stringify(result);
}

function shortHash(value) {
  return createHash('sha256').update(value).digest('hex').slice(0, 8);
}

function toPascal(value) {
  return String(value ?? '').replace(/(^|[^A-Za-z0-9]+)([A-Za-z0-9])/g, (_, __, letter) => letter.toUpperCase()) || 'Value';
}

function compareOrdinal(left, right) {
  return left < right ? -1 : left > right ? 1 : 0;
}
