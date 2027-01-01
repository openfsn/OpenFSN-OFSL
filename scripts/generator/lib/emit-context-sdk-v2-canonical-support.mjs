// 零 STL、零异常 Header-Only C++ SDK 的 Canonical JSON JsonTraits 特化与 Wire 编解码生成器。
import { buildV2CppFieldStorageNames } from './emit-context-v2-projection.mjs';
import { cppV2Type } from './emit-context-sdk-v2-types.mjs';

export function buildV2CppCanonicalSupport() {
  return '';
}

export function buildV2CppOwnerJsonSupport(ownerPart, context) {
  if (!context?.cppSdkNeedsJson || !ownerPart) return '';
  const types = context.namedTypeModels ?? {};
  const typeModel = findOwnerTypeModel(ownerPart, types);
  if (!typeModel) return '';
  const metadataPayload = (context.operationModels ?? [])
    .map((operation) => operation?.metadataPayload)
    .find((item) => item?.shape === 'struct' && item.typeName === typeModel.name) ?? null;
  if (typeModel.kind === 'union' && (typeModel.wireCases?.length ?? 0) > 0) {
    return buildV2CppUnionWireHeaderBlock(typeModel, types, context);
  }
  if (metadataPayload) {
    return buildV2CppStructRawWireHeaderBlock(metadataPayload, ownerPart, context);
  }
  if (typeModel.kind === 'enum') {
    return buildV2CppEnumJsonTraits(typeModel, ownerPart);
  }
  if (typeModel.kind === 'struct') {
    const rawFunctions = Object.entries(context.idl?.services?.[context.serviceName]?.functions ?? {})
      .map(([name, fn]) => ({ name, ...fn }));
    const cppFieldStorageNames = buildV2CppFieldStorageNames(types, rawFunctions);
    return buildV2CppStructJsonTraits(typeModel, ownerPart, cppFieldStorageNames);
  }
  return '';
}

function findOwnerTypeModel(ownerPart, types) {
  return Object.values(types).find((type) => (
    type?.exposure !== 'internal' && type?.publicOwner === ownerPart.owner
  )) ?? null;
}

function guardMacro(prefix, cppNamespace, className) {
  return `OPENFSN_OFSL_${prefix}_${cppNamespace}_${className}_HPP`.replace(/[^A-Za-z0-9_]/gu, '_').toUpperCase();
}

function buildV2CppEnumJsonTraits(typeModel, ownerPart) {
  const qualified = `::openfsn::${ownerPart.cppNamespace}::${ownerPart.className}`;
  const guard = guardMacro('JSON_TRAITS', ownerPart.cppNamespace, ownerPart.className);
  const values = (typeModel.values ?? []).map((item) => `${item.value}LL`);
  const arrDecl = values.length > 0
    ? `static constexpr int64_t kValues[] = {${values.join(', ')}};\n  static constexpr size_t kCount = ${values.length}U;`
    : 'static constexpr int64_t kValues[1] = {0LL};\n  static constexpr size_t kCount = 0U;';
  return `#ifndef ${guard}
#define ${guard}
namespace openfsn::detail {
template <> struct JsonTraits<${qualified}> {
  ${arrDecl}
  static ofsn_status_t encodeTo(JsonWriter& w, const ${qualified}& v) noexcept {
    return encodeEnumValue(w, v, kValues, kCount);
  }
  static ofsn_status_t decodeFrom(const ParsedJson& p, ${qualified}& o) noexcept {
    return decodeEnumValue(p, kValues, kCount, o);
  }
};
} // namespace openfsn::detail
#endif`;
}

function buildV2CppStructJsonTraits(typeModel, ownerPart, cppFieldStorageNames) {
  const qualified = `::openfsn::${ownerPart.cppNamespace}::${ownerPart.className}`;
  const guard = guardMacro('JSON_TRAITS', ownerPart.cppNamespace, ownerPart.className);
  const fields = [...(typeModel.fields ?? [])].sort((left, right) => (
    left.name < right.name ? -1 : left.name > right.name ? 1 : 0
  ));
  if (fields.length === 0) {
    return `#ifndef ${guard}
#define ${guard}
namespace openfsn::detail {
template <> struct JsonTraits<${qualified}> {
  static ofsn_status_t encodeTo(JsonWriter& w, const ${qualified}&) noexcept {
    const ofsn_status_t s = w.beginObject();
    return s == OFSN_OK ? w.endObject() : s;
  }
  static ofsn_status_t decodeFrom(const ParsedJson& p, ${qualified}& o) noexcept {
    const ofsn_status_t s = verifyClosedStruct(p, 0U);
    if (s == OFSN_OK) o = ${qualified}{};
    return s;
  }
};
} // namespace openfsn::detail
#endif`;
  }
  const encodeLines = fields.map((field, index) => {
    const storage = cppFieldStorageNames.get(`${typeModel.name}.${field.name}`) ?? field.cppName ?? field.name;
    return `    if (s == OFSN_OK) s = encodeStructField(w, ${JSON.stringify(field.name)}, v.${storage}, ${index}U);`;
  }).join('\n');
  const decodeLines = fields.map((field) => {
    const storage = cppFieldStorageNames.get(`${typeModel.name}.${field.name}`) ?? field.cppName ?? field.name;
    return `    if (s == OFSN_OK) s = decodeStructField(p, ${JSON.stringify(field.name)}, r.${storage});`;
  }).join('\n');
  return `#ifndef ${guard}
#define ${guard}
namespace openfsn::detail {
template <> struct JsonTraits<${qualified}> {
  static ofsn_status_t encodeTo(JsonWriter& w, const ${qualified}& v) noexcept {
    ofsn_status_t s = w.beginObject();
${encodeLines}
    return s == OFSN_OK ? w.endObject() : s;
  }
  static ofsn_status_t decodeFrom(const ParsedJson& p, ${qualified}& o) noexcept {
    ofsn_status_t s = verifyClosedStruct(p, ${fields.length}U);
    ${qualified} r{};
${decodeLines}
    if (s == OFSN_OK) o = mv(r);
    return s;
  }
};
} // namespace openfsn::detail
#endif`;
}

function buildV2CppStructRawWireHeaderBlock(model, ownerPart, context) {
  const publicType = `::openfsn::${ownerPart.cppNamespace}::${ownerPart.className}`;
  const guard = guardMacro('WIRE', ownerPart.cppNamespace, ownerPart.className);
  const metadataFields = [...model.metadataFields].sort((left, right) => (
    left.name < right.name ? -1 : left.name > right.name ? 1 : 0
  ));
  const decodeLines = metadataFields.map((field) => (
    `  if (ofsl_s_ == OFSN_OK) ofsl_s_ = ::openfsn::detail::decodeStructField(ofsl_root_, ${JSON.stringify(field.name)}, ofsl_r_.${field.cppName ?? field.name});`
  )).join('\n');
  const rawStorage = model.rawField.cppName ?? model.rawField.name;
  return `#ifndef ${guard}
#define ${guard}
namespace openfsn::${context.moduleName}::detail {
inline ofsn_status_t decode${model.typeName}Wire(::openfsn::ByteSpan infoJson, ::openfsn::Bytes payload, ${publicType}& out) noexcept {
  ::openfsn::detail::ParsedJson ofsl_root_;
  ::openfsn::detail::JsonParser ofsl_parser_(infoJson);
  ofsn_status_t ofsl_s_ = ofsl_parser_.parse(ofsl_root_);
  if (ofsl_s_ == OFSN_OK) ofsl_s_ = ::openfsn::detail::verifyClosedStruct(ofsl_root_, ${metadataFields.length}U);
  ${publicType} ofsl_r_{};
${decodeLines}
  if (ofsl_s_ != OFSN_OK) return ofsl_s_;
  ofsl_r_.${rawStorage} = ::openfsn::detail::mv(payload);
  out = ::openfsn::detail::mv(ofsl_r_);
  return OFSN_OK;
}
} // namespace openfsn::${context.moduleName}::detail
#endif`;
}

function buildV2CppUnionWireHeaderBlock(model, types, context) {
  const ownerParts = model.publicOwner.split('.');
  const cppNamespace = ownerParts.slice(0, -1).join('::');
  const className = ownerParts.at(-1);
  const publicType = `::openfsn::${cppNamespace}::${className}`;
  const guard = guardMacro('WIRE', cppNamespace, className);
  const wireType = `${className}WireChannels`;
  const encoders = [];
  const decoders = [];
  for (const [index, wireCase] of model.wireCases.entries()) {
    const tree = buildUnionMetadataTree(wireCase);
    const layers = buildCppUnionLayers(model, wireCase, types, context);
    const writeLines = emitUnionWriteTree(tree, layers, 'ofsl_w_', 'ofsl_s_', 0);
    const rawAccess = cppUnionFieldAccess(layers, wireCase.raw.path);
    const payloadLines = wireCase.raw.kind === 'string'
      ? [
        `if (!${rawAccess}.valid()) return OFSN_ERR_RESOURCE_EXHAUSTED;`,
        `ofsl_s_ = ::openfsn::detail::validateUtf8(::openfsn::detail::u8p(${rawAccess}.data()), ${rawAccess}.size(), false);`,
        'if (ofsl_s_ != OFSN_OK) return ofsl_s_;',
        `::openfsn::Bytes ofsl_payload_ = ::openfsn::Bytes::fromSpan(::openfsn::ByteSpan(${rawAccess}.view()));`,
        'if (!ofsl_payload_.valid()) return OFSN_ERR_RESOURCE_EXHAUSTED;',
      ]
      : [
        `if (!${rawAccess}.valid()) return OFSN_ERR_RESOURCE_EXHAUSTED;`,
        `::openfsn::Bytes ofsl_payload_ = ::openfsn::Bytes::fromSpan(${rawAccess}.view());`,
        'if (!ofsl_payload_.valid()) return OFSN_ERR_RESOURCE_EXHAUSTED;',
      ];
    const bodyLines = [
      '::openfsn::RawBuffer ofsl_buf_;',
      '::openfsn::detail::JsonWriter ofsl_w_(ofsl_buf_);',
      'ofsn_status_t ofsl_s_ = ofsl_w_.checkBudgetReady();',
      ...writeLines,
      'if (ofsl_s_ != OFSN_OK) return ofsl_s_;',
      ...payloadLines,
      'out.infoJson = ::openfsn::Bytes::adopt(::openfsn::detail::mv(ofsl_buf_));',
      'out.payload = ::openfsn::detail::mv(ofsl_payload_);',
      'return OFSN_OK;',
    ];
    encoders.push(cppNestedUnionIf(layers, bodyLines));
    decoders.push(emitUnionDecodeCase(index, wireCase, tree, layers, context));
  }
  return `#ifndef ${guard}
#define ${guard}
namespace openfsn::${context.moduleName}::detail {
struct ${wireType} final {
  ::openfsn::Bytes infoJson;
  ::openfsn::Bytes payload;
};

inline ofsn_status_t encode${className}Wire(const ${publicType}& value, ${wireType}& out) noexcept {
${encoders.join('\n')}
  return OFSN_ERR_INVALID_ARG;
}

inline ofsn_status_t decode${className}Wire(::openfsn::ByteSpan infoJson, ::openfsn::Bytes payload, ${publicType}& out) noexcept {
  ::openfsn::detail::ParsedJson ofsl_root_;
  ::openfsn::detail::JsonParser ofsl_parser_(infoJson);
  const ofsn_status_t ofsl_ps_ = ofsl_parser_.parse(ofsl_root_);
  if (ofsl_ps_ != OFSN_OK) return ofsl_ps_;
  auto ofsl_match_tag_ = [](const ::openfsn::detail::ParsedJson& node, const char* const* segs, size_t count, ::openfsn::StringView expected) noexcept -> bool {
    const ::openfsn::detail::ParsedJson* cur = &node;
    for (size_t i = 0U; i < count; ++i) {
      cur = cur->findMember(::openfsn::StringView(segs[i]));
      if (cur == nullptr) return false;
    }
    return cur->kind == ::openfsn::detail::ParsedJson::Kind::string && cur->text.view() == expected;
  };
${decoders.join('\n')}
  return OFSN_ERR_INVALID_ARG;
}
} // namespace openfsn::${context.moduleName}::detail
#endif`;
}

function emitUnionWriteTree(node, layers, writerVar, statusVar) {
  const lines = [`if (${statusVar} == OFSN_OK) ${statusVar} = ${writerVar}.beginObject();`];
  const entries = [...node.entries()].sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0));
  for (const [index, [name, value]] of entries.entries()) {
    lines.push(`if (${statusVar} == OFSN_OK) ${statusVar} = ${writerVar}.writeObjectKey(${JSON.stringify(name)}, ${index}U);`);
    if (value instanceof Map) {
      lines.push(...emitUnionWriteTree(value, layers, writerVar, statusVar));
    } else if (value.kind === 'tag') {
      lines.push(`if (${statusVar} == OFSN_OK) ${statusVar} = ${writerVar}.writeString(${JSON.stringify(value.value)});`);
    } else {
      const access = cppUnionFieldAccess(layers, value.path);
      lines.push(`if (${statusVar} == OFSN_OK) ${statusVar} = ::openfsn::detail::JsonTraits<::openfsn::detail::Dec<decltype(${access})>>::encodeTo(${writerVar}, ${access});`);
    }
  }
  lines.push(`if (${statusVar} == OFSN_OK) ${statusVar} = ${writerVar}.endObject();`);
  return lines;
}

function emitUnionDecodeCase(caseIndex, wireCase, tree, layers, context) {
  const tagDecls = wireCase.tags.map((tag, idx) => (
    `    static constexpr const char* kTag${caseIndex}_${idx}[] = {${tag.path.map((seg) => JSON.stringify(seg)).join(', ')}};`
  )).join('\n');
  const tagCond = wireCase.tags.map((tag, idx) => (
    `ofsl_match_tag_(ofsl_root_, kTag${caseIndex}_${idx}, ${tag.path.length}U, ${JSON.stringify(tag.value)})`
  )).join(' && ');
  const nodeChecks = [];
  const nodeVarByPath = new Map([['', 'ofsl_root_']]);
  const visitNodes = (node, path) => {
    const parentVar = nodeVarByPath.get(path.join('.'));
    nodeChecks.push(`      if (ofsl_s_ == OFSN_OK) ofsl_s_ = ::openfsn::detail::verifyClosedStruct(${parentVar}, ${node.size}U);`);
    const entries = [...node.entries()].sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0));
    for (const [name, value] of entries) {
      if (!(value instanceof Map)) continue;
      const childPath = [...path, name];
      const childVar = `ofsl_n_${childPath.join('_')}_`;
      nodeVarByPath.set(childPath.join('.'), childVar);
      nodeChecks.push(`      const ::openfsn::detail::ParsedJson* ${childVar}p_ = ofsl_s_ == OFSN_OK ? ${parentVar}.findMember(${JSON.stringify(name)}) : nullptr;`);
      nodeChecks.push(`      if (ofsl_s_ == OFSN_OK && ${childVar}p_ == nullptr) ofsl_s_ = OFSN_ERR_INVALID_ARG;`);
      nodeChecks.push(`      const ::openfsn::detail::ParsedJson& ${childVar} = ${childVar}p_ != nullptr ? *${childVar}p_ : ofsl_root_;`);
      visitNodes(value, childPath);
    }
  };
  visitNodes(tree, []);
  const fieldDecls = [];
  const fieldVarByPath = new Map();
  for (const [idx, field] of wireCase.metadata.entries()) {
    const varName = `ofsl_f_${idx}_`;
    fieldVarByPath.set(field.path.join('.'), varName);
    const parentVar = nodeVarByPath.get(field.path.slice(0, -1).join('.'));
    const cppType = cppV2Type(field.type, context);
    fieldDecls.push(`      ${cppType} ${varName}{};`);
    fieldDecls.push(`      if (ofsl_s_ == OFSN_OK) ofsl_s_ = ::openfsn::detail::decodeStructField(${parentVar}, ${JSON.stringify(field.path.at(-1))}, ${varName});`);
  }
  const rawPrep = wireCase.raw.kind === 'string'
    ? [
      '      if (ofsl_s_ == OFSN_OK) ofsl_s_ = ::openfsn::detail::validateUtf8(payload.data(), payload.size(), false);',
      '      if (ofsl_s_ != OFSN_OK) return ofsl_s_;',
      '      ::openfsn::String ofsl_raw_(::openfsn::detail::cp(payload.data()), payload.size());',
      '      if (!ofsl_raw_.valid()) return OFSN_ERR_RESOURCE_EXHAUSTED;',
    ]
    : [
      '      if (ofsl_s_ != OFSN_OK) return ofsl_s_;',
      '      ::openfsn::Bytes ofsl_raw_ = ::openfsn::detail::mv(payload);',
    ];
  const constructed = cppUnionDecodeConstruction(layers, wireCase, fieldVarByPath, context);
  return `  {
${tagDecls}
    if (${tagCond}) {
      ofsn_status_t ofsl_s_ = OFSN_OK;
${nodeChecks.join('\n')}${fieldDecls.length ? `\n${fieldDecls.join('\n')}` : ''}
${rawPrep.join('\n')}
      out = ${constructed};
      return OFSN_OK;
    }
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
      variable: `ofsl_wc_${index}_`,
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

function cppNestedUnionIf(layers, bodyLines) {
  let output = '';
  for (const [index, layer] of layers.entries()) {
    output += `${'  '.repeat(index + 1)}if (const auto* ${layer.variable} = ::openfsn::get_if<${layer.variantType}>(&${layer.source})) {\n`;
  }
  const pad = '  '.repeat(layers.length + 1);
  output += bodyLines.map((line) => `${pad}${line}`).join('\n') + '\n';
  for (let index = layers.length - 1; index >= 0; index -= 1) {
    output += `${'  '.repeat(index + 1)}}\n`;
  }
  return output;
}

function cppUnionFieldAccess(layers, path) {
  const layer = [...layers].reverse().find((candidate) => candidate.prefix.every((part, index) => path[index] === part));
  const relative = path.slice(layer.prefix.length);
  if (relative.length !== 1) throw new Error(`${layers[0].model.name}: union field path is unsupported`);
  return `${layer.variable}->${relative[0]}`;
}

function cppUnionDecodeConstruction(layers, wireCase, fieldVarByPath, context) {
  let nested = null;
  for (let index = layers.length - 1; index >= 0; index -= 1) {
    const layer = layers[index];
    const args = layer.variant.fields.map((field) => {
      const path = [...layer.prefix, field.name];
      if (index + 1 < layers.length && samePath(layers[index + 1].prefix, path)) return nested;
      if (samePath(wireCase.raw.path, path)) return '::openfsn::detail::mv(ofsl_raw_)';
      const varName = fieldVarByPath.get(path.join('.'));
      if (!varName) throw new Error(`${layers[0].model.name}: union field ${path.join('.')} has no wire source`);
      return `::openfsn::detail::mv(${varName})`;
    });
    const unionType = cppV2Type({ type: layer.model.name }, context);
    nested = `${unionType}{${layer.variantType}{${args.join(', ')}}}`;
  }
  return nested;
}

function samePath(left, right) {
  return left.length === right.length && left.every((part, index) => part === right[index]);
}
