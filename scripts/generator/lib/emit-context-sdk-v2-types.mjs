export function cppV2Type(typeRef, context) {
  if (!typeRef || typeRef.type === 'void') return 'void';
  const type = typeRef.type;
  const publicType = context.cppV2PublicTypeBindings?.[type];
  if (publicType) return publicType;
  const types = context.namedTypeModels ?? {};
  const primitive = {
    bool: 'bool', int8: 'std::int8_t', uint8: 'std::uint8_t', int16: 'std::int16_t',
    uint16: 'std::uint16_t', int32: 'std::int32_t', uint32: 'std::uint32_t', int64: 'std::int64_t',
    uint64: 'std::uint64_t', float32: 'float', float64: 'double', string: 'std::string',
    bytes: 'std::vector<std::uint8_t>',
  }[type];
  if (primitive) return primitive;
  if (type === 'array') return `std::vector<${cppV2Type(typeRef.items, context)}>`;
  if (type === 'set') return `std::set<${cppV2Type(typeRef.items, context)}>`;
  if (type === 'map') return `std::map<std::string, ${cppV2Type(typeRef.value, context)}>`;
  if (type === 'optional') return `std::optional<${cppV2Type(typeRef.item, context)}>`;
  return types[type]?.publicOwner ? `::openfsn::${types[type].publicOwner.split('.').join('::')}` : type;
}
// 将物理 V2 carrier 投影为公开 SDK 类型，避免泄漏 Wire 名称。
