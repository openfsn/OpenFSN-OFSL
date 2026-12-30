#ifndef OPENFSN_OFSL_CPP_CORE_OFSTD_OFSTD_CANONICAL_JSON_TRY_H_
#define OPENFSN_OFSL_CPP_CORE_OFSTD_OFSTD_CANONICAL_JSON_TRY_H_

#include "ofstd_canonical_json.h"

namespace ofsl::ofstd {

// @aiep ofsl-rfc-0046-runtime-debug-console-and-diagnostic-logger#feature/rfc0046-layer2-diagnostic-logger
// 供零异常边界模块复用的 Canonical JSON 无异常编解码包装，避免各模块重复手写 JSON 逻辑。
inline bool tryEncodeCanonicalJsonText(
    const CanonicalJsonValue& value,
    TextStorage& outText,
    const JsonBudget& budget = JsonBudget{UINT64_MAX, UINT64_MAX, 64, 65536}) noexcept {
  try {
    const ByteStorage encoded = encodeCanonicalJsonValue(value, kCanonicalJsonValueDescriptor, budget);
    outText.assign(reinterpret_cast<const char*>(encoded.data()), encoded.size());
    return true;
  } catch (...) {
    outText.clear();
    return false;
  }
}

namespace canonical_json_detail {

// 在保持 validateCanonicalJson 严格校验前提下，无损承载 uint64/int64 诊断字段（如 timestampNs）。
inline CanonicalJsonValue lowerLosslessObjectValue(const ParsedValue& input) {
  using ParsedKind = ParsedValue::Kind;
  switch (input.kind) {
    case ParsedKind::null_value: return {};
    case ParsedKind::boolean: return CanonicalJsonValue::boolean(input.booleanValue);
    case ParsedKind::string: return CanonicalJsonValue::string(input.text);
    case ParsedKind::number: {
      const bool hasFractionOrExp = input.text.find_first_of(".eE") != std::string::npos;
      if (!hasFractionOrExp && !input.text.empty()) {
        if (input.text[0] == '-') {
          std::int64_t signedVal = 0;
          const auto parsed = std::from_chars(
              input.text.data(), input.text.data() + input.text.size(), signedVal);
          if (parsed.ec == std::errc{} && parsed.ptr == input.text.data() + input.text.size()) {
            return CanonicalJsonValue::signedInteger(signedVal);
          }
        } else {
          std::uint64_t unsignedVal = 0;
          const auto parsed = std::from_chars(
              input.text.data(), input.text.data() + input.text.size(), unsignedVal);
          if (parsed.ec == std::errc{} && parsed.ptr == input.text.data() + input.text.size()) {
            return CanonicalJsonValue::unsignedInteger(unsignedVal);
          }
        }
      }
      double value = 0;
      const auto parsed = std::from_chars(input.text.data(), input.text.data() + input.text.size(), value);
      if (parsed.ec != std::errc{} || parsed.ptr != input.text.data() + input.text.size() || !std::isfinite(value)) {
        throw std::invalid_argument("canonical number invalid");
      }
      return CanonicalJsonValue::number(value);
    }
    case ParsedKind::array: {
      std::vector<CanonicalJsonValue> values;
      values.reserve(input.elements.size());
      for (const auto& item : input.elements) values.push_back(lowerLosslessObjectValue(item));
      return CanonicalJsonValue::array(std::move(values));
    }
    case ParsedKind::object: {
      std::vector<std::pair<std::string, CanonicalJsonValue>> members;
      members.reserve(input.members.size());
      for (const auto& member : input.members) {
        members.emplace_back(member.first, lowerLosslessObjectValue(member.second));
      }
      return CanonicalJsonValue::object(std::move(members));
    }
  }
  throw std::invalid_argument("canonical value invalid");
}

}  // namespace canonical_json_detail

inline bool tryDecodeCanonicalJsonObject(
    const ByteStorage& input,
    CanonicalJsonValue& outValue,
    const JsonBudget& budget = JsonBudget{UINT64_MAX, UINT64_MAX, 64, 65536}) noexcept {
  try {
    static_cast<void>(validateCanonicalJson(input, budget));
    const auto parsed = canonical_json_detail::TypedReader(input).read();
    if (parsed.kind != canonical_json_detail::ParsedValue::Kind::object) return false;
    outValue = canonical_json_detail::lowerLosslessObjectValue(parsed);
    return true;
  } catch (...) {
    return false;
  }
}

}  // namespace ofsl::ofstd

#endif
