#ifndef OPENFSN_OFSL_CPP_CORE_OFSTD_OFSTD_CANONICAL_JSON_OBJECT_RAISE_H_
#define OPENFSN_OFSL_CPP_CORE_OFSTD_OFSTD_CANONICAL_JSON_OBJECT_RAISE_H_

// @aiep ofsl-language-plan-0002-v2-unified-translation#feature/core-v2
// WHY：对象字段升格保持独立，避免 canonical JSON 主头超过单文件门禁。
inline std::string quote(std::string_view value) {
  std::string output(1, '"');
  constexpr char hex[] = "0123456789abcdef";
  for (const auto character : value) {
    const auto byte = static_cast<unsigned char>(character);
    switch (byte) {
      case '"': output += "\\\""; break;
      case '\\': output += "\\\\"; break;
      case '\b': output += "\\b"; break;
      case '\f': output += "\\f"; break;
      case '\n': output += "\\n"; break;
      case '\r': output += "\\r"; break;
      case '\t': output += "\\t"; break;
      default:
        if (byte < 0x20) {
          output += "\\u00";
          output.push_back(hex[byte >> 4]);
          output.push_back(hex[byte & 0xf]);
        } else {
          output.push_back(static_cast<char>(byte));
        }
    }
  }
  output.push_back('"');
  return output;
}

inline const CanonicalJsonValue& requireMember(const CanonicalJsonValue& value, std::string_view name) {
  if (value.kind != CanonicalJsonValue::Kind::object) throw std::invalid_argument("typed object expected");
  const auto found = std::lower_bound(value.members.begin(), value.members.end(), name,
      [](const auto& member, std::string_view key) { return lessUtf8(member.first, key); });
  if (found == value.members.end() || found->first != name) throw std::invalid_argument("typed field missing");
  return found->second;
}

inline std::string raiseObject(const CanonicalJsonValue& input, const CanonicalJsonTypeDescriptor& descriptor) {
  if (input.kind != CanonicalJsonValue::Kind::object || input.members.size() < descriptor.fieldCount) {
    throw std::invalid_argument("typed struct shape mismatch");
  }
  if (descriptor.rejectUnknownFields && input.members.size() != descriptor.fieldCount) {
    throw std::invalid_argument("typed closed struct shape mismatch");
  }
  std::vector<std::pair<std::string_view, std::string>> fields;
  fields.reserve(descriptor.fieldCount);
  for (std::size_t index = 0; index < descriptor.fieldCount; ++index) {
    const auto& field = descriptor.fields[index];
    fields.emplace_back(field.name, raise(requireMember(input, field.name), *field.type));
  }
  const auto raiseUnknown = [&](const auto& self, const CanonicalJsonValue& value) -> std::string {
    switch (value.kind) {
      case CanonicalJsonValue::Kind::null_value: return "null";
      case CanonicalJsonValue::Kind::boolean: return value.booleanValue ? "true" : "false";
      case CanonicalJsonValue::Kind::number: return CanonicalJsonValidator::formatNumber(value.numberValue);
      case CanonicalJsonValue::Kind::string: return quote(value.stringValue);
      case CanonicalJsonValue::Kind::array: {
        std::string output = "[";
        for (std::size_t index = 0; index < value.elements.size(); ++index) {
          if (index != 0) output.push_back(',');
          output += self(self, value.elements[index]);
        }
        output.push_back(']');
        return output;
      }
      case CanonicalJsonValue::Kind::object: {
        std::string output = "{";
        for (std::size_t index = 0; index < value.members.size(); ++index) {
          if (index != 0) output.push_back(',');
          output += quote(value.members[index].first);
          output.push_back(':');
          output += self(self, value.members[index].second);
        }
        output.push_back('}');
        return output;
      }
      default: throw std::invalid_argument("unknown field is not a JSON value");
    }
  };
  for (const auto& member : input.members) {
    bool known = false;
    for (std::size_t index = 0; index < descriptor.fieldCount; ++index) {
      if (descriptor.fields[index].name == member.first) known = true;
    }
    if (!known) fields.emplace_back(member.first, raiseUnknown(raiseUnknown, member.second));
  }
  std::sort(fields.begin(), fields.end(),
      [](const auto& left, const auto& right) { return lessUtf8(left.first, right.first); });
  std::string output = "{";
  for (std::size_t index = 0; index < fields.size(); ++index) {
    if (index != 0) output.push_back(',');
    output += quote(fields[index].first);
    output.push_back(':');
    output += fields[index].second;
  }
  output.push_back('}');
  return output;
}

#endif
