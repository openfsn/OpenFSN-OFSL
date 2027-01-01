// 将物理 V2 carrier 投影为公开零 STL C++ SDK 类型，避免泄漏 Wire 名称与 STL 容器。
export function cppV2Type(typeRef, context) {
  if (!typeRef || typeRef.type === 'void') return 'void';
  const type = typeRef.type;
  const publicType = context.cppV2PublicTypeBindings?.[type];
  if (publicType) return publicType;
  const types = context.namedTypeModels ?? {};
  const primitive = {
    bool: 'bool', int8: 'int8_t', uint8: 'uint8_t', int16: 'int16_t',
    uint16: 'uint16_t', int32: 'int32_t', uint32: 'uint32_t', int64: 'int64_t',
    uint64: 'uint64_t', float32: 'float', float64: 'double', string: '::openfsn::String',
    bytes: '::openfsn::Bytes', json_value: '::openfsn::JsonValue',
  }[type];
  if (primitive) return primitive;
  if (type === 'array' || type === 'set') return `::openfsn::Array<${cppV2Type(typeRef.items, context)}>`;
  if (type === 'map') return `::openfsn::Map<${cppV2Type(typeRef.value, context)}>`;
  if (type === 'optional') return `::openfsn::Optional<${cppV2Type(typeRef.item, context)}>`;
  return types[type]?.publicOwner ? `::openfsn::${types[type].publicOwner.split('.').join('::')}` : type;
}
