#ifndef OPENFSN_OFSL_CPP_CORE_OFSTD_OFSTD_CANONICAL_JSON_H_
#define OPENFSN_OFSL_CPP_CORE_OFSTD_OFSTD_CANONICAL_JSON_H_

// @aiep ofsl-ofstd-v0-4-0-value-collections-json-plan#feature/canonical-json-adapter

#include "ofstd_storage.h"
#include "ofstd_utf8.h"
#include "ofstd_canonical_json_value.h"

#include <algorithm>
#include <charconv>
#include <cmath>
#include <cstdint>
#include <limits>
#include <stdexcept>
#include <string>
#include <string_view>
#include <type_traits>
#include <utility>
#include <vector>

namespace ofsl::ofstd {

inline constexpr std::int64_t kMaxSafeJsonInteger = 9'007'199'254'740'991;

// WHY：预算属于调用方的资源策略，不属于类型 descriptor，避免同一 JSON 类型在不同宿主形成分叉语义。
struct JsonBudget final {
  std::uint64_t maxTotalBytes;
  std::uint64_t maxStringBytes;
  std::uint32_t maxDepth;
  std::uint64_t maxNodes;
};

// Native 与 WASM 共用同一严格校验器，并以既有 Runtime oracle 的规范拼写为判定边界。
enum class CanonicalJsonRoot { scalar, array, object };

class CanonicalJsonValidator final {
public:
  CanonicalJsonValidator(const ByteStorage& input, std::uint32_t maxDepth, std::uint64_t maxNodes)
      : CanonicalJsonValidator(input, JsonBudget{UINT64_MAX, UINT64_MAX, maxDepth, maxNodes}) {}

  CanonicalJsonValidator(const ByteStorage& input, const JsonBudget& budget)
      : input_(input), maxStringBytes_(budget.maxStringBytes), maxDepth_(budget.maxDepth), maxNodes_(budget.maxNodes) {
    if (maxDepth_ == 0 || maxNodes_ == 0) throw std::invalid_argument("canonical JSON limits must be nonzero");
    if (input_.size() > budget.maxTotalBytes) fail();
    validateUtf8(input_, true);
  }

  CanonicalJsonRoot validate() {
    // WHY：根节点不占用嵌套层级，使结果元数据中的 FieldIssue 在冻结 depth4 内可表达。
    const auto root = parseValue(0);
    if (position_ != input_.size()) fail();
    return root;
  }

private:
  [[noreturn]] static void fail() { throw std::invalid_argument("non-canonical JSON"); }

  char peek() const noexcept {
    return position_ < input_.size() ? static_cast<char>(input_[position_]) : '\0';
  }

  char take() {
    if (position_ >= input_.size()) fail();
    return static_cast<char>(input_[position_++]);
  }

  void expect(char expected) {
    if (take() != expected) fail();
  }

  CanonicalJsonRoot parseValue(std::uint32_t depth) {
    if (depth > maxDepth_ || ++nodes_ > maxNodes_) fail();
    switch (peek()) {
      case '[': parseArray(depth); return CanonicalJsonRoot::array;
      case '{': parseObject(depth); return CanonicalJsonRoot::object;
      case '"': static_cast<void>(parseString()); return CanonicalJsonRoot::scalar;
      case 't': parseLiteral("true"); return CanonicalJsonRoot::scalar;
      case 'f': parseLiteral("false"); return CanonicalJsonRoot::scalar;
      case 'n': parseLiteral("null"); return CanonicalJsonRoot::scalar;
      default: parseNumber(); return CanonicalJsonRoot::scalar;
    }
  }

  void parseArray(std::uint32_t depth) {
    expect('[');
    if (peek() == ']') {
      take();
      return;
    }
    while (true) {
      parseValue(depth + 1);
      if (peek() == ',') {
        take();
        continue;
      }
      expect(']');
      return;
    }
  }

  void parseObject(std::uint32_t depth) {
    expect('{');
    if (peek() == '}') {
      take();
      return;
    }
    ByteStorage previousKey;
    bool first = true;
    while (true) {
      if (peek() != '"') fail();
      auto key = parseString();
      if (!first && !std::lexicographical_compare(previousKey.begin(), previousKey.end(), key.begin(), key.end())) fail();
      previousKey = std::move(key);
      first = false;
      expect(':');
      parseValue(depth + 1);
      if (peek() == ',') {
        take();
        continue;
      }
      expect('}');
      return;
    }
  }

  ByteStorage parseString() {
    expect('"');
    ByteStorage decoded;
    while (true) {
      const auto byte = static_cast<unsigned char>(take());
      if (byte == '"') return decoded;
      if (byte < 0x20) fail();
      if (byte != '\\') {
        appendStringByte(decoded, byte);
        continue;
      }
      const auto escaped = take();
      switch (escaped) {
        case '"': appendStringByte(decoded, '"'); break;
        case '\\': appendStringByte(decoded, '\\'); break;
        case 'b': appendStringByte(decoded, '\b'); break;
        case 'f': appendStringByte(decoded, '\f'); break;
        case 'n': appendStringByte(decoded, '\n'); break;
        case 'r': appendStringByte(decoded, '\r'); break;
        case 't': appendStringByte(decoded, '\t'); break;
        case 'u': parseCanonicalControlEscape(decoded); break;
        default: fail();
      }
    }
  }

  void appendStringByte(ByteStorage& decoded, std::uint8_t value) {
    if (decoded.size() >= maxStringBytes_) fail();
    decoded.push_back(value);
  }

  void parseCanonicalControlEscape(ByteStorage& decoded) {
    if (take() != '0' || take() != '0') fail();
    const auto high = take();
    const auto low = take();
    const auto value = static_cast<unsigned>(hexDigit(high) * 16 + hexDigit(low));
    if (value == 0 || value >= 0x20 || value == 0x08 || value == 0x09
        || value == 0x0a || value == 0x0c || value == 0x0d) fail();
    if ((high >= 'A' && high <= 'F') || (low >= 'A' && low <= 'F')) fail();
    appendStringByte(decoded, static_cast<std::uint8_t>(value));
  }

  static unsigned hexDigit(char digit) {
    if (digit >= '0' && digit <= '9') return static_cast<unsigned>(digit - '0');
    if (digit >= 'a' && digit <= 'f') return static_cast<unsigned>(digit - 'a' + 10);
    fail();
  }

  void parseLiteral(std::string_view literal) {
    for (const auto character : literal) expect(character);
  }

  void parseNumber() {
    const auto start = position_;
    if (peek() == '-') take();
    if (peek() == '0') {
      take();
      if (peek() >= '0' && peek() <= '9') fail();
    } else {
      requireDigitOneToNine();
      while (peek() >= '0' && peek() <= '9') take();
    }
    if (peek() == '.') {
      take();
      const auto fractionStart = position_;
      while (peek() >= '0' && peek() <= '9') take();
      if (fractionStart == position_ || input_[position_ - 1] == '0') fail();
    }
    if (peek() == 'e') {
      take();
      if (peek() != '+' && peek() != '-') fail();
      take();
      requireDigitOneToNine();
      while (peek() >= '0' && peek() <= '9') take();
    }
    const auto text = std::string_view(reinterpret_cast<const char*>(input_.data() + start), position_ - start);
    double value = 0;
    const auto parsed = std::from_chars(text.data(), text.data() + text.size(), value, std::chars_format::general);
    if (parsed.ec != std::errc{} || parsed.ptr != text.data() + text.size() || !std::isfinite(value)) fail();
    if (formatNumber(value) != text) fail();
  }

  void requireDigitOneToNine() {
    if (peek() < '1' || peek() > '9') fail();
    take();
  }

public:
  static std::string formatNumber(float value) { return formatNumberImpl(value); }
  static std::string formatNumber(double value) { return formatNumberImpl(value); }

private:
  template <typename Float>
  static std::string formatNumberImpl(Float value) {
    if (value == 0) return "0";
    char buffer[128]{};
    if constexpr (std::is_same_v<Float, float>) {
      // WHY：逐精度尝试与 JS Math.fround/toPrecision 同源，避免 1e-6 边界受二进制近似值影响指数窗口。
      for (int precision = 1; precision <= 9; ++precision) {
        const auto rendered = std::to_chars(
            buffer, buffer + sizeof(buffer), value, std::chars_format::general, precision);
        if (rendered.ec != std::errc{}) continue;
        const auto candidate = normalizeNumberText(std::string(buffer, rendered.ptr));
        float parsed = 0;
        const auto decoded = std::from_chars(
            candidate.data(), candidate.data() + candidate.size(), parsed, std::chars_format::general);
        if (decoded.ec == std::errc{} && decoded.ptr == candidate.data() + candidate.size() && parsed == value) {
          return candidate;
        }
      }
    }
    const auto rendered = std::to_chars(buffer, buffer + sizeof(buffer), value, std::chars_format::general);
    if (rendered.ec != std::errc{}) fail();
    return normalizeNumberText(std::string(buffer, rendered.ptr));
  }

  static std::string normalizeNumberText(std::string value) {
    const auto exponentPosition = value.find('e');
    if (exponentPosition == std::string::npos) return value;
    auto mantissa = value.substr(0, exponentPosition);
    const auto exponentText = value.substr(exponentPosition + 1);
    bool negativeExponent = false;
    std::size_t exponentIndex = 0;
    if (!exponentText.empty() && (exponentText[0] == '+' || exponentText[0] == '-')) {
      negativeExponent = exponentText[0] == '-';
      exponentIndex = 1;
    }
    int exponent = 0;
    for (; exponentIndex < exponentText.size(); ++exponentIndex) {
      const auto digit = exponentText[exponentIndex];
      if (digit < '0' || digit > '9' || exponent > 1000) fail();
      exponent = exponent * 10 + (digit - '0');
    }
    if (negativeExponent) exponent = -exponent;

    const bool negative = !mantissa.empty() && mantissa.front() == '-';
    const auto sign = negative ? std::string("-") : std::string{};
    if (negative) mantissa.erase(mantissa.begin());
    const auto decimalPosition = mantissa.find('.');
    const auto integerDigits = decimalPosition == std::string::npos ? mantissa.size() : decimalPosition;
    mantissa.erase(std::remove(mantissa.begin(), mantissa.end(), '.'), mantissa.end());
    const auto adjustedExponent = exponent + static_cast<int>(integerDigits) - 1;
    if (adjustedExponent >= -6 && adjustedExponent < 21) {
      const auto decimalIndex = static_cast<int>(integerDigits) + exponent;
      if (decimalIndex <= 0) {
        return sign + "0." + std::string(static_cast<std::size_t>(-decimalIndex), '0') + mantissa;
      }
      if (decimalIndex >= static_cast<int>(mantissa.size())) {
        return sign + mantissa + std::string(static_cast<std::size_t>(decimalIndex) - mantissa.size(), '0');
      }
      return sign + mantissa.substr(0, static_cast<std::size_t>(decimalIndex)) + "."
          + mantissa.substr(static_cast<std::size_t>(decimalIndex));
    }

    std::string normalizedExponent = exponent < 0 ? "-" : "+";
    const auto absoluteExponent = exponent < 0 ? -exponent : exponent;
    normalizedExponent += std::to_string(absoluteExponent);
    return sign + mantissa.substr(0, 1) + (mantissa.size() > 1 ? "." + mantissa.substr(1) : "")
        + "e" + normalizedExponent;
  }

  const ByteStorage& input_;
  std::uint64_t maxStringBytes_;
  std::uint32_t maxDepth_;
  std::uint64_t maxNodes_;
  std::size_t position_ = 0;
  std::uint64_t nodes_ = 0;
};

inline CanonicalJsonRoot validateCanonicalJson(const ByteStorage& input,
                                               std::uint32_t maxDepth,
                                               std::uint64_t maxNodes) {
  return CanonicalJsonValidator(input, maxDepth, maxNodes).validate();
}

inline CanonicalJsonRoot validateCanonicalJson(const ByteStorage& input, const JsonBudget& budget) {
  return CanonicalJsonValidator(input, budget).validate();
}

namespace canonical_json_detail {

struct ParsedValue final {
  enum class Kind { null_value, boolean, number, string, array, object };
  Kind kind = Kind::null_value;
  bool booleanValue = false;
  std::string text;
  std::vector<ParsedValue> elements;
  std::vector<std::pair<std::string, ParsedValue>> members;
};

class TypedReader final {
public:
  explicit TypedReader(const ByteStorage& input)
      : text_(input.empty() ? "" : reinterpret_cast<const char*>(input.data()), input.size()) {}

  ParsedValue read() {
    auto value = readValue();
    if (position_ != text_.size()) fail();
    return value;
  }

private:
  [[noreturn]] static void fail() { throw std::invalid_argument("canonical JSON typed decode failed"); }

  char peek() const noexcept { return position_ < text_.size() ? text_[position_] : '\0'; }

  char take() {
    if (position_ >= text_.size()) fail();
    return text_[position_++];
  }

  void expect(char expected) {
    if (take() != expected) fail();
  }

  bool consume(std::string_view value) {
    if (text_.size() - position_ < value.size() || text_.substr(position_, value.size()) != value) return false;
    position_ += value.size();
    return true;
  }

  ParsedValue readValue() {
    if (peek() == 'n') {
      if (!consume("null")) fail();
      return {};
    }
    if (peek() == 't' || peek() == 'f') {
      ParsedValue result;
      result.kind = ParsedValue::Kind::boolean;
      result.booleanValue = peek() == 't';
      if (!consume(result.booleanValue ? "true" : "false")) fail();
      return result;
    }
    if (peek() == '"') {
      ParsedValue result;
      result.kind = ParsedValue::Kind::string;
      result.text = readString();
      return result;
    }
    if (peek() == '[') return readArray();
    if (peek() == '{') return readObject();
    return readNumber();
  }

  ParsedValue readNumber() {
    ParsedValue result;
    result.kind = ParsedValue::Kind::number;
    const auto start = position_;
    if (peek() == '-') take();
    while ((peek() >= '0' && peek() <= '9') || peek() == '.' || peek() == 'e'
           || peek() == '+' || peek() == '-') take();
    if (start == position_) fail();
    result.text.assign(text_.substr(start, position_ - start));
    return result;
  }

  ParsedValue readArray() {
    expect('[');
    ParsedValue result;
    result.kind = ParsedValue::Kind::array;
    if (peek() == ']') {
      take();
      return result;
    }
    while (true) {
      result.elements.push_back(readValue());
      if (peek() == ',') {
        take();
        continue;
      }
      expect(']');
      return result;
    }
  }

  ParsedValue readObject() {
    expect('{');
    ParsedValue result;
    result.kind = ParsedValue::Kind::object;
    if (peek() == '}') {
      take();
      return result;
    }
    while (true) {
      auto key = readString();
      expect(':');
      result.members.emplace_back(std::move(key), readValue());
      if (peek() == ',') {
        take();
        continue;
      }
      expect('}');
      return result;
    }
  }

  std::string readString() {
    expect('"');
    std::string result;
    while (true) {
      const auto byte = static_cast<unsigned char>(take());
      if (byte == '"') return result;
      if (byte != '\\') {
        result.push_back(static_cast<char>(byte));
        continue;
      }
      switch (take()) {
        case '"': result.push_back('"'); break;
        case '\\': result.push_back('\\'); break;
        case 'b': result.push_back('\b'); break;
        case 'f': result.push_back('\f'); break;
        case 'n': result.push_back('\n'); break;
        case 'r': result.push_back('\r'); break;
        case 't': result.push_back('\t'); break;
        case 'u': {
          if (take() != '0' || take() != '0') fail();
          const auto high = hex(take());
          const auto low = hex(take());
          result.push_back(static_cast<char>(high * 16 + low));
          break;
        }
        default: fail();
      }
    }
  }

  static unsigned hex(char digit) {
    if (digit >= '0' && digit <= '9') return static_cast<unsigned>(digit - '0');
    if (digit >= 'a' && digit <= 'f') return static_cast<unsigned>(digit - 'a' + 10);
    fail();
  }

  std::string_view text_;
  std::size_t position_ = 0;
};

template <typename Integer>
Integer readInteger(std::string_view text) {
  Integer value{};
  const auto parsed = std::from_chars(text.data(), text.data() + text.size(), value, 10);
  if (parsed.ec != std::errc{} || parsed.ptr != text.data() + text.size()) {
    throw std::invalid_argument("canonical integer range exceeded");
  }
  char rendered[32]{};
  const auto encoded = std::to_chars(rendered, rendered + sizeof(rendered), value, 10);
  if (encoded.ec != std::errc{} || std::string_view(rendered, encoded.ptr - rendered) != text) {
    throw std::invalid_argument("non-canonical integer");
  }
  return value;
}

inline bool lessUtf8(std::string_view left, std::string_view right) {
  return std::lexicographical_compare(
      left.begin(), left.end(), right.begin(), right.end(),
      [](char lhs, char rhs) {
        return static_cast<unsigned char>(lhs) < static_cast<unsigned char>(rhs);
      });
}

inline const ParsedValue& requireMember(const ParsedValue& value, std::string_view name) {
  if (value.kind != ParsedValue::Kind::object) throw std::invalid_argument("canonical JSON object expected");
  const auto found = std::lower_bound(value.members.begin(), value.members.end(), name,
      [](const auto& member, std::string_view key) { return lessUtf8(member.first, key); });
  if (found == value.members.end() || found->first != name) throw std::invalid_argument("canonical JSON field missing");
  return found->second;
}

inline std::string encodeBase64Url(const ByteStorage& input) {
  constexpr std::string_view alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
  std::string output;
  output.reserve((input.size() * 4 + 2) / 3);
  for (std::size_t index = 0; index < input.size(); index += 3) {
    const auto first = static_cast<std::uint32_t>(input[index]);
    const auto second = index + 1 < input.size() ? static_cast<std::uint32_t>(input[index + 1]) : 0;
    const auto third = index + 2 < input.size() ? static_cast<std::uint32_t>(input[index + 2]) : 0;
    const auto packed = (first << 16) | (second << 8) | third;
    output.push_back(alphabet[(packed >> 18) & 0x3f]);
    output.push_back(alphabet[(packed >> 12) & 0x3f]);
    if (index + 1 < input.size()) output.push_back(alphabet[(packed >> 6) & 0x3f]);
    if (index + 2 < input.size()) output.push_back(alphabet[packed & 0x3f]);
  }
  return output;
}

inline unsigned decodeBase64UrlDigit(char digit) {
  constexpr std::string_view alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
  const auto position = alphabet.find(digit);
  if (position == std::string_view::npos) throw std::invalid_argument("canonical Base64URL expected");
  return static_cast<unsigned>(position);
}

inline ByteStorage decodeBase64Url(std::string_view input) {
  if (input.size() % 4 == 1) throw std::invalid_argument("canonical Base64URL expected");
  ByteStorage output;
  output.reserve(input.size() / 4 * 3 + 2);
  for (std::size_t index = 0; index < input.size(); index += 4) {
    const auto remaining = input.size() - index;
    const auto first = decodeBase64UrlDigit(input[index]);
    const auto second = decodeBase64UrlDigit(input[index + 1]);
    const auto third = remaining > 2 ? decodeBase64UrlDigit(input[index + 2]) : 0;
    const auto fourth = remaining > 3 ? decodeBase64UrlDigit(input[index + 3]) : 0;
    const auto packed = (first << 18) | (second << 12) | (third << 6) | fourth;
    output.push_back(static_cast<std::uint8_t>((packed >> 16) & 0xff));
    if (remaining > 2) output.push_back(static_cast<std::uint8_t>((packed >> 8) & 0xff));
    if (remaining > 3) output.push_back(static_cast<std::uint8_t>(packed & 0xff));
  }
  if (encodeBase64Url(output) != input) throw std::invalid_argument("non-canonical Base64URL");
  return output;
}

inline CanonicalJsonValue lower(const ParsedValue& input, const CanonicalJsonTypeDescriptor& descriptor);
inline std::string raise(const CanonicalJsonValue& input, const CanonicalJsonTypeDescriptor& descriptor);

inline CanonicalJsonValue lowerUnknown(const ParsedValue& input) {
  switch (input.kind) {
    case ParsedValue::Kind::null_value: return {};
    case ParsedValue::Kind::boolean: return CanonicalJsonValue::boolean(input.booleanValue);
    case ParsedValue::Kind::string: return CanonicalJsonValue::string(input.text);
    case ParsedValue::Kind::number: {
      double value = 0;
      const auto parsed = std::from_chars(input.text.data(), input.text.data() + input.text.size(), value);
      if (parsed.ec != std::errc{} || parsed.ptr != input.text.data() + input.text.size()) {
        throw std::invalid_argument("unknown canonical number invalid");
      }
      if (std::isfinite(value) && std::trunc(value) == value
          && std::fabs(value) > static_cast<double>(kMaxSafeJsonInteger)) {
        throw std::invalid_argument("unknown canonical integer exceeds safe range");
      }
      return CanonicalJsonValue::number(value);
    }
    case ParsedValue::Kind::array: {
      std::vector<CanonicalJsonValue> values;
      values.reserve(input.elements.size());
      for (const auto& item : input.elements) values.push_back(lowerUnknown(item));
      return CanonicalJsonValue::array(std::move(values));
    }
    case ParsedValue::Kind::object: {
      std::vector<std::pair<std::string, CanonicalJsonValue>> members;
      members.reserve(input.members.size());
      for (const auto& member : input.members) members.emplace_back(member.first, lowerUnknown(member.second));
      return CanonicalJsonValue::object(std::move(members));
    }
  }
  throw std::invalid_argument("unknown canonical value invalid");
}

inline CanonicalJsonValue lowerStructure(const ParsedValue& input, const CanonicalJsonTypeDescriptor& descriptor) {
  if (input.kind != ParsedValue::Kind::object || input.members.size() < descriptor.fieldCount) {
    throw std::invalid_argument("canonical JSON struct shape mismatch");
  }
  std::vector<std::pair<std::string, CanonicalJsonValue>> members;
  members.reserve(descriptor.fieldCount);
  for (std::size_t index = 0; index < descriptor.fieldCount; ++index) {
    const auto& field = descriptor.fields[index];
    members.emplace_back(field.name, lower(requireMember(input, field.name), *field.type));
  }
  for (const auto& member : input.members) {
    bool known = false;
    for (std::size_t index = 0; index < descriptor.fieldCount; ++index) {
      if (descriptor.fields[index].name == member.first) known = true;
    }
    if (!known && descriptor.rejectUnknownFields) throw std::invalid_argument("unknown canonical JSON field");
    if (!known) members.emplace_back(member.first, lowerUnknown(member.second));
  }
  std::sort(members.begin(), members.end(),
      [](const auto& left, const auto& right) { return lessUtf8(left.first, right.first); });
  return CanonicalJsonValue::object(std::move(members));
}

inline CanonicalJsonValue lower(const ParsedValue& input, const CanonicalJsonTypeDescriptor& descriptor) {
  switch (descriptor.kind) {
    case CanonicalJsonTypeKind::null_value:
      if (input.kind != ParsedValue::Kind::null_value) throw std::invalid_argument("null expected");
      return {};
    case CanonicalJsonTypeKind::boolean:
      if (input.kind != ParsedValue::Kind::boolean) throw std::invalid_argument("boolean expected");
      return CanonicalJsonValue::boolean(input.booleanValue);
    case CanonicalJsonTypeKind::int32:
      if (input.kind != ParsedValue::Kind::number) throw std::invalid_argument("int32 JSON number expected");
      return CanonicalJsonValue::signedInteger(readInteger<std::int32_t>(input.text));
    case CanonicalJsonTypeKind::uint32:
      if (input.kind != ParsedValue::Kind::number) throw std::invalid_argument("uint32 JSON number expected");
      return CanonicalJsonValue::unsignedInteger(readInteger<std::uint32_t>(input.text));
    case CanonicalJsonTypeKind::int64:
      if (input.kind != ParsedValue::Kind::string) throw std::invalid_argument("int64 JSON string expected");
      return CanonicalJsonValue::signedInteger(readInteger<std::int64_t>(input.text));
    case CanonicalJsonTypeKind::uint64:
      if (input.kind != ParsedValue::Kind::string) throw std::invalid_argument("uint64 JSON string expected");
      return CanonicalJsonValue::unsignedInteger(readInteger<std::uint64_t>(input.text));
    case CanonicalJsonTypeKind::float32:
    case CanonicalJsonTypeKind::float64: {
      if (input.kind != ParsedValue::Kind::number) throw std::invalid_argument("float JSON number expected");
      double value = 0;
      const auto parsed = std::from_chars(input.text.data(), input.text.data() + input.text.size(), value);
      if (parsed.ec != std::errc{} || parsed.ptr != input.text.data() + input.text.size() || !std::isfinite(value)) {
        throw std::invalid_argument("finite float expected");
      }
      if (descriptor.kind == CanonicalJsonTypeKind::float32) value = static_cast<float>(value);
      const auto canonical = descriptor.kind == CanonicalJsonTypeKind::float32
          ? CanonicalJsonValidator::formatNumber(static_cast<float>(value))
          : CanonicalJsonValidator::formatNumber(value);
      if (canonical != input.text) throw std::invalid_argument("non-canonical typed float");
      return CanonicalJsonValue::number(value);
    }
    case CanonicalJsonTypeKind::string:
      if (input.kind != ParsedValue::Kind::string) throw std::invalid_argument("string expected");
      return CanonicalJsonValue::string(input.text);
    case CanonicalJsonTypeKind::bytes:
      if (input.kind != ParsedValue::Kind::string) throw std::invalid_argument("bytes string expected");
      return CanonicalJsonValue::bytes(decodeBase64Url(input.text));
    case CanonicalJsonTypeKind::enumeration: {
      if (input.kind != ParsedValue::Kind::number) throw std::invalid_argument("enum JSON number expected");
      const auto value = readInteger<std::int32_t>(input.text);
      if (std::find(descriptor.enumValues, descriptor.enumValues + descriptor.enumValueCount, value)
          == descriptor.enumValues + descriptor.enumValueCount) throw std::invalid_argument("unknown enum value");
      return CanonicalJsonValue::signedInteger(value);
    }
    case CanonicalJsonTypeKind::structure:
      return lowerStructure(input, descriptor);
    case CanonicalJsonTypeKind::json_value:
      return lowerUnknown(input);
    case CanonicalJsonTypeKind::array:
    case CanonicalJsonTypeKind::set: {
      if (input.kind != ParsedValue::Kind::array || descriptor.item == nullptr) throw std::invalid_argument("array expected");
      std::vector<CanonicalJsonValue> values;
      values.reserve(input.elements.size());
      std::string previous;
      for (const auto& item : input.elements) {
        auto lowered = lower(item, *descriptor.item);
        if (descriptor.kind == CanonicalJsonTypeKind::set) {
          const auto canonical = raise(lowered, *descriptor.item);
          if (!previous.empty() && !lessUtf8(previous, canonical)) {
            throw std::invalid_argument("canonical set must be strictly sorted");
          }
          previous = canonical;
        }
        values.push_back(std::move(lowered));
      }
      return CanonicalJsonValue::array(std::move(values));
    }
    case CanonicalJsonTypeKind::map: {
      if (input.kind != ParsedValue::Kind::object || descriptor.key == nullptr || descriptor.value == nullptr
          || descriptor.key->kind != CanonicalJsonTypeKind::string) throw std::invalid_argument("string-keyed map expected");
      std::vector<std::pair<std::string, CanonicalJsonValue>> values;
      values.reserve(input.members.size());
      for (const auto& member : input.members) values.emplace_back(member.first, lower(member.second, *descriptor.value));
      return CanonicalJsonValue::object(std::move(values));
    }
    case CanonicalJsonTypeKind::optional:
      if (input.kind == ParsedValue::Kind::null_value) return {};
      if (descriptor.item == nullptr) throw std::invalid_argument("optional item descriptor missing");
      return lower(input, *descriptor.item);
  }
  throw std::invalid_argument("unsupported canonical JSON descriptor");
}

#include "ofstd_canonical_json_object_raise.h"

template <typename Integer>
std::string formatInteger(Integer value) {
  char buffer[32]{};
  const auto rendered = std::to_chars(buffer, buffer + sizeof(buffer), value, 10);
  if (rendered.ec != std::errc{}) throw std::invalid_argument("integer formatting failed");
  return {buffer, rendered.ptr};
}

struct JsonRaiseBudget final {
  explicit JsonRaiseBudget(const JsonBudget& value) : budget(value) {
    if (budget.maxDepth == 0 || budget.maxNodes == 0) {
      throw std::invalid_argument("canonical JSON limits must be nonzero");
    }
  }

  void enter(std::uint32_t depth) {
    if (depth > budget.maxDepth || ++nodes > budget.maxNodes) {
      throw std::invalid_argument("canonical JSON raise depth or node limit exceeded");
    }
  }

  void checkString(std::size_t bytes) const {
    if (bytes > budget.maxStringBytes) {
      throw std::invalid_argument("canonical JSON raise string byte limit exceeded");
    }
  }

  void checkOutput(std::size_t bytes) const {
    if (bytes > budget.maxTotalBytes) {
      throw std::invalid_argument("canonical JSON raise total byte limit exceeded");
    }
  }

  const JsonBudget& budget;
  std::uint64_t nodes = 0;
};

inline std::string raiseJsonValue(const CanonicalJsonValue& input,
                                  JsonRaiseBudget* const limits,
                                  std::uint32_t depth) {
  if (limits != nullptr) limits->enter(depth);
  std::string output;
  switch (input.kind) {
    case CanonicalJsonValue::Kind::null_value: output = "null"; break;
    case CanonicalJsonValue::Kind::boolean: output = input.booleanValue ? "true" : "false"; break;
    case CanonicalJsonValue::Kind::signed_integer:
      if (input.signedValue < -kMaxSafeJsonInteger || input.signedValue > kMaxSafeJsonInteger) {
        throw std::invalid_argument("json_value integer exceeds safe range");
      }
      output = formatInteger(input.signedValue);
      break;
    case CanonicalJsonValue::Kind::unsigned_integer:
      if (input.unsignedValue > static_cast<std::uint64_t>(kMaxSafeJsonInteger)) {
        throw std::invalid_argument("json_value integer exceeds safe range");
      }
      output = formatInteger(input.unsignedValue);
      break;
    case CanonicalJsonValue::Kind::number:
      if (!std::isfinite(input.numberValue)
          || (std::trunc(input.numberValue) == input.numberValue
              && std::fabs(input.numberValue) > static_cast<double>(kMaxSafeJsonInteger))) {
        throw std::invalid_argument("json_value number exceeds supported range");
      }
      output = CanonicalJsonValidator::formatNumber(input.numberValue);
      break;
    case CanonicalJsonValue::Kind::string:
      if (limits != nullptr) limits->checkString(input.stringValue.size());
      output = quote(input.stringValue);
      break;
    case CanonicalJsonValue::Kind::array: {
      output = "[";
      for (std::size_t index = 0; index < input.elements.size(); ++index) {
        if (index != 0) output.push_back(',');
        output += raiseJsonValue(input.elements[index], limits, depth + 1);
      }
      output.push_back(']');
      break;
    }
    case CanonicalJsonValue::Kind::object: {
      auto members = input.members;
      std::sort(members.begin(), members.end(), [](const auto& left, const auto& right) {
        return lessUtf8(left.first, right.first);
      });
      output = "{";
      for (std::size_t index = 0; index < members.size(); ++index) {
        if (index != 0 && !lessUtf8(members[index - 1].first, members[index].first)) {
          throw std::invalid_argument("json_value object keys must be unique");
        }
        if (index != 0) output.push_back(',');
        if (limits != nullptr) limits->checkString(members[index].first.size());
        output += quote(members[index].first);
        output.push_back(':');
        output += raiseJsonValue(members[index].second, limits, depth + 1);
      }
      output.push_back('}');
      break;
    }
    case CanonicalJsonValue::Kind::bytes:
      throw std::invalid_argument("json_value does not carry bytes nodes");
  }
  if (limits != nullptr) limits->checkOutput(output.size());
  return output;
}

inline std::string raiseJsonValue(const CanonicalJsonValue& input) {
  return raiseJsonValue(input, nullptr, 0);
}

inline std::string raise(const CanonicalJsonValue& input, const CanonicalJsonTypeDescriptor& descriptor) {
  switch (descriptor.kind) {
    case CanonicalJsonTypeKind::null_value:
      if (input.kind != CanonicalJsonValue::Kind::null_value) throw std::invalid_argument("typed null expected");
      return "null";
    case CanonicalJsonTypeKind::boolean:
      if (input.kind != CanonicalJsonValue::Kind::boolean) throw std::invalid_argument("typed boolean expected");
      return input.booleanValue ? "true" : "false";
    case CanonicalJsonTypeKind::int32:
      if (input.kind != CanonicalJsonValue::Kind::signed_integer
          || input.signedValue < std::numeric_limits<std::int32_t>::min()
          || input.signedValue > std::numeric_limits<std::int32_t>::max()) throw std::invalid_argument("typed int32 expected");
      return formatInteger(input.signedValue);
    case CanonicalJsonTypeKind::uint32:
      if (input.kind != CanonicalJsonValue::Kind::unsigned_integer
          || input.unsignedValue > std::numeric_limits<std::uint32_t>::max()) throw std::invalid_argument("typed uint32 expected");
      return formatInteger(input.unsignedValue);
    case CanonicalJsonTypeKind::int64:
      if (input.kind != CanonicalJsonValue::Kind::signed_integer) throw std::invalid_argument("typed int64 expected");
      return quote(formatInteger(input.signedValue));
    case CanonicalJsonTypeKind::uint64:
      if (input.kind != CanonicalJsonValue::Kind::unsigned_integer) throw std::invalid_argument("typed uint64 expected");
      return quote(formatInteger(input.unsignedValue));
    case CanonicalJsonTypeKind::float32:
      if (input.kind != CanonicalJsonValue::Kind::number || !std::isfinite(input.numberValue)) throw std::invalid_argument("typed float32 expected");
      return CanonicalJsonValidator::formatNumber(static_cast<float>(input.numberValue));
    case CanonicalJsonTypeKind::float64:
      if (input.kind != CanonicalJsonValue::Kind::number || !std::isfinite(input.numberValue)) throw std::invalid_argument("typed float64 expected");
      return CanonicalJsonValidator::formatNumber(input.numberValue);
    case CanonicalJsonTypeKind::string:
      if (input.kind != CanonicalJsonValue::Kind::string) throw std::invalid_argument("typed string expected");
      return quote(input.stringValue);
    case CanonicalJsonTypeKind::bytes:
      if (input.kind != CanonicalJsonValue::Kind::bytes) throw std::invalid_argument("typed bytes expected");
      return quote(encodeBase64Url(input.bytesValue));
    case CanonicalJsonTypeKind::enumeration:
      if (input.kind != CanonicalJsonValue::Kind::signed_integer
          || std::find(descriptor.enumValues, descriptor.enumValues + descriptor.enumValueCount, input.signedValue)
              == descriptor.enumValues + descriptor.enumValueCount) throw std::invalid_argument("typed enum expected");
      return formatInteger(input.signedValue);
    case CanonicalJsonTypeKind::structure:
      return raiseObject(input, descriptor);
    case CanonicalJsonTypeKind::json_value:
      return raiseJsonValue(input);
    case CanonicalJsonTypeKind::array:
    case CanonicalJsonTypeKind::set: {
      if (input.kind != CanonicalJsonValue::Kind::array || descriptor.item == nullptr) throw std::invalid_argument("typed array expected");
      std::vector<std::string> items;
      items.reserve(input.elements.size());
      for (const auto& item : input.elements) items.push_back(raise(item, *descriptor.item));
      if (descriptor.kind == CanonicalJsonTypeKind::set) {
        std::sort(items.begin(), items.end(), lessUtf8);
        if (std::adjacent_find(items.begin(), items.end()) != items.end()) throw std::invalid_argument("typed set duplicate");
      }
      std::string output = "[";
      for (std::size_t index = 0; index < items.size(); ++index) {
        if (index != 0) output.push_back(',');
        output += items[index];
      }
      output.push_back(']');
      return output;
    }
    case CanonicalJsonTypeKind::map: {
      if (input.kind != CanonicalJsonValue::Kind::object || descriptor.value == nullptr
          || descriptor.key == nullptr || descriptor.key->kind != CanonicalJsonTypeKind::string) {
        throw std::invalid_argument("typed string-keyed map expected");
      }
      auto members = input.members;
      std::sort(members.begin(), members.end(), [](const auto& left, const auto& right) {
        return lessUtf8(left.first, right.first);
      });
      std::string output = "{";
      for (std::size_t index = 0; index < members.size(); ++index) {
        if (index != 0 && !lessUtf8(members[index - 1].first, members[index].first)) {
          throw std::invalid_argument("typed map keys must be unique");
        }
        if (index != 0) output.push_back(',');
        output += quote(members[index].first);
        output.push_back(':');
        output += raise(members[index].second, *descriptor.value);
      }
      output.push_back('}');
      return output;
    }
    case CanonicalJsonTypeKind::optional:
      if (input.kind == CanonicalJsonValue::Kind::null_value) return "null";
      if (descriptor.item == nullptr) throw std::invalid_argument("optional item descriptor missing");
      return raise(input, *descriptor.item);
  }
  throw std::invalid_argument("unsupported typed canonical JSON value");
}

}  // namespace canonical_json_detail

inline CanonicalJsonValue decodeCanonicalJsonValue(const ByteStorage& input,
                                                   const CanonicalJsonTypeDescriptor& descriptor,
                                                   const JsonBudget& budget) {
  static_cast<void>(validateCanonicalJson(input, budget));
  return canonical_json_detail::lower(canonical_json_detail::TypedReader(input).read(), descriptor);
}

inline CanonicalJsonValue decodeCanonicalJsonValue(const ByteStorage& input,
                                                   const CanonicalJsonTypeDescriptor& descriptor,
                                                   std::uint32_t maxDepth = 64,
                                                   std::uint64_t maxNodes = 65536) {
  return decodeCanonicalJsonValue(
      input, descriptor, JsonBudget{UINT64_MAX, UINT64_MAX, maxDepth, maxNodes});
}

inline ByteStorage encodeCanonicalJsonValue(const CanonicalJsonValue& value,
                                            const CanonicalJsonTypeDescriptor& descriptor,
                                            const JsonBudget& budget) {
  canonical_json_detail::JsonRaiseBudget raiseBudget(budget);
  const auto encoded = descriptor.kind == CanonicalJsonTypeKind::json_value
      ? canonical_json_detail::raiseJsonValue(value, &raiseBudget, 0)
      : canonical_json_detail::raise(value, descriptor);
  ByteStorage output(encoded.begin(), encoded.end());
  static_cast<void>(validateCanonicalJson(output, budget));
  return output;
}

inline ByteStorage encodeCanonicalJsonValue(const CanonicalJsonValue& value,
                                            const CanonicalJsonTypeDescriptor& descriptor) {
  return encodeCanonicalJsonValue(value, descriptor, JsonBudget{UINT64_MAX, UINT64_MAX, 64, 65536});
}

inline const CanonicalJsonValue& canonicalJsonMember(const CanonicalJsonValue& value,
                                                     std::string_view name) {
  return canonical_json_detail::requireMember(value, name);
}

}  // namespace ofsl::ofstd

// WHY：SDK 的公开 JsonValue 只提供 shared leaf 的拥有值别名，避免生成语言重新实现 JSON 树。
namespace openfsn {
using JsonValue = ::ofsl::ofstd::CanonicalJsonValue;
}

#endif
