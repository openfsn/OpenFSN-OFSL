#ifndef OFSL_TESTS_FRAMEWORK_NATIVE_JSON_LINE_DRIVER_H
#define OFSL_TESTS_FRAMEWORK_NATIVE_JSON_LINE_DRIVER_H

#include "ofsn_runtime.h"
#include "ofsn_exception_status.h"
#include "ofsn_context.h"
#include "../../../cpp/core/ofstd/ofstd_canonical_json.h"

#include <charconv>
#include <cstddef>
#include <cstdint>
#include <cstdio>
#if defined(_WIN32)
#include <io.h>
#else
#include <fcntl.h>
#include <unistd.h>
#endif
#include <functional>
#include <initializer_list>
#include <limits>
#include <map>
#include <optional>
#include <stdexcept>
#include <string>
#include <string_view>
#include <system_error>
#include <utility>
#include <vector>

namespace ofsl::test::jsonline {

inline constexpr std::string_view kProtocol = "ofsl.matrix.jsonLine.v2";
inline constexpr std::string_view kU64Tag = "$ofslU64";
inline constexpr std::string_view kI64Tag = "$ofslI64";
inline constexpr std::string_view kBytesTag = "$ofslBytesHex";
inline constexpr std::string_view kResourceTag = "$ofslResource";
inline constexpr std::uint64_t kU64Sentinel = UINT64_C(0xd4c3b2a1908f7e6d);
inline constexpr std::int32_t kI32Sentinel = INT32_C(0x5a6b7c4d);

struct JsonValue {
  enum class Kind { null_value, boolean, number, string, array, object, u64, i64, bytes };

  Kind kind = Kind::null_value;
  bool boolean = false;
  std::string scalar;
  std::vector<std::uint8_t> byte_values;
  std::vector<JsonValue> array_values;
  std::map<std::string, JsonValue, std::less<>> object_values;

  bool is_array() const noexcept { return kind == Kind::array; }
  bool is_object() const noexcept { return kind == Kind::object; }
  const std::vector<JsonValue>& array() const { return array_values; }
  const std::map<std::string, JsonValue, std::less<>>& object() const { return object_values; }

  static JsonValue null() { return {}; }
  static JsonValue booleanValue(bool value) { JsonValue out; out.kind = Kind::boolean; out.boolean = value; return out; }
  static JsonValue number(std::string value) { JsonValue out; out.kind = Kind::number; out.scalar = std::move(value); return out; }
  static JsonValue string(std::string value) { JsonValue out; out.kind = Kind::string; out.scalar = std::move(value); return out; }
  static JsonValue u64(std::uint64_t value) { JsonValue out; out.kind = Kind::u64; out.scalar = std::to_string(value); return out; }
  static JsonValue i64(std::int64_t value) { JsonValue out; out.kind = Kind::i64; out.scalar = std::to_string(value); return out; }
  static JsonValue bytes(std::vector<std::uint8_t> value) { JsonValue out; out.kind = Kind::bytes; out.byte_values = std::move(value); return out; }
  static JsonValue arrayValue(std::vector<JsonValue> value) { JsonValue out; out.kind = Kind::array; out.array_values = std::move(value); return out; }
  static JsonValue objectValue(std::map<std::string, JsonValue, std::less<>> value) { JsonValue out; out.kind = Kind::object; out.object_values = std::move(value); return out; }
};

class Parser {
public:
  explicit Parser(std::string_view input) : input_(input) {}

  JsonValue parseDocument() {
    auto value = parseValue();
    skipWhitespace();
    if (position_ != input_.size()) throw std::runtime_error("trailing JSON input");
    return value;
  }

private:
  JsonValue parseValue() {
    skipWhitespace();
    if (position_ >= input_.size()) throw std::runtime_error("unexpected JSON end");
    switch (input_[position_]) {
      case '{': return parseObject();
      case '[': return parseArray();
      case '"': return JsonValue::string(parseString());
      case 't': consumeLiteral("true"); return JsonValue::booleanValue(true);
      case 'f': consumeLiteral("false"); return JsonValue::booleanValue(false);
      case 'n': consumeLiteral("null"); return JsonValue::null();
      default: return JsonValue::number(parseNumber());
    }
  }

  JsonValue parseObject() {
    expect('{');
    std::map<std::string, JsonValue, std::less<>> values;
    skipWhitespace();
    if (consume('}')) return JsonValue::objectValue(std::move(values));
    while (true) {
      skipWhitespace();
      if (position_ >= input_.size() || input_[position_] != '"') throw std::runtime_error("object key must be string");
      auto key = parseString();
      skipWhitespace();
      expect(':');
      if (values.contains(key)) throw std::runtime_error("duplicate JSON object key");
      values.emplace(std::move(key), parseValue());
      skipWhitespace();
      if (consume('}')) break;
      expect(',');
    }
    return JsonValue::objectValue(std::move(values));
  }

  JsonValue parseArray() {
    expect('[');
    std::vector<JsonValue> values;
    skipWhitespace();
    if (consume(']')) return JsonValue::arrayValue(std::move(values));
    while (true) {
      values.push_back(parseValue());
      skipWhitespace();
      if (consume(']')) break;
      expect(',');
    }
    return JsonValue::arrayValue(std::move(values));
  }

  std::string parseString() {
    expect('"');
    std::string out;
    while (position_ < input_.size()) {
      const auto ch = input_[position_++];
      if (ch == '"') return out;
      if (static_cast<unsigned char>(ch) < 0x20) throw std::runtime_error("JSON control character");
      if (ch != '\\') {
        out.push_back(ch);
        continue;
      }
      if (position_ >= input_.size()) throw std::runtime_error("unterminated JSON escape");
      const auto escaped = input_[position_++];
      switch (escaped) {
        case '"': case '\\': case '/': out.push_back(escaped); break;
        case 'b': out.push_back('\b'); break;
        case 'f': out.push_back('\f'); break;
        case 'n': out.push_back('\n'); break;
        case 'r': out.push_back('\r'); break;
        case 't': out.push_back('\t'); break;
        case 'u': {
          auto codePoint = parseHex4();
          if (codePoint >= 0xd800 && codePoint <= 0xdbff) {
            if (!consume('\\') || !consume('u')) throw std::runtime_error("missing low surrogate");
            const auto low = parseHex4();
            if (low < 0xdc00 || low > 0xdfff) throw std::runtime_error("invalid low surrogate");
            codePoint = 0x10000U + ((codePoint - 0xd800U) << 10U) + (low - 0xdc00U);
          } else if (codePoint >= 0xdc00 && codePoint <= 0xdfff) {
            throw std::runtime_error("unexpected low surrogate");
          }
          appendUnicode(out, codePoint);
          break;
        }
        default: throw std::runtime_error("invalid JSON escape");
      }
    }
    throw std::runtime_error("unterminated JSON string");
  }

  std::string parseNumber() {
    const auto start = position_;
    consume('-');
    if (consume('0')) {
      if (position_ < input_.size() && isDigit(input_[position_])) throw std::runtime_error("noncanonical JSON number");
    } else {
      consumeDigits();
    }
    if (consume('.')) consumeDigits();
    if (position_ < input_.size() && (input_[position_] == 'e' || input_[position_] == 'E')) {
      ++position_;
      if (position_ < input_.size() && (input_[position_] == '+' || input_[position_] == '-')) ++position_;
      consumeDigits();
    }
    return std::string(input_.substr(start, position_ - start));
  }

  std::uint32_t parseHex4() {
    if (position_ + 4 > input_.size()) throw std::runtime_error("short unicode escape");
    std::uint32_t value = 0;
    for (int index = 0; index < 4; ++index) {
      value = (value << 4U) | hexDigit(input_[position_++]);
    }
    return value;
  }

  static void appendUnicode(std::string& out, std::uint32_t value) {
    if (value <= 0x7f) out.push_back(static_cast<char>(value));
    else if (value <= 0x7ff) {
      out.push_back(static_cast<char>(0xc0 | (value >> 6U)));
      out.push_back(static_cast<char>(0x80 | (value & 0x3fU)));
    } else if (value <= 0xffff) {
      out.push_back(static_cast<char>(0xe0 | (value >> 12U)));
      out.push_back(static_cast<char>(0x80 | ((value >> 6U) & 0x3fU)));
      out.push_back(static_cast<char>(0x80 | (value & 0x3fU)));
    } else if (value <= 0x10ffff) {
      out.push_back(static_cast<char>(0xf0 | (value >> 18U)));
      out.push_back(static_cast<char>(0x80 | ((value >> 12U) & 0x3fU)));
      out.push_back(static_cast<char>(0x80 | ((value >> 6U) & 0x3fU)));
      out.push_back(static_cast<char>(0x80 | (value & 0x3fU)));
    } else {
      throw std::runtime_error("unicode code point out of range");
    }
  }

  void consumeLiteral(std::string_view literal) {
    if (input_.substr(position_, literal.size()) != literal) throw std::runtime_error("invalid JSON literal");
    position_ += literal.size();
  }

  void consumeDigits() {
    const auto start = position_;
    while (position_ < input_.size() && isDigit(input_[position_])) ++position_;
    if (start == position_) throw std::runtime_error("expected JSON digit");
  }

  void skipWhitespace() {
    while (position_ < input_.size() && (input_[position_] == ' ' || input_[position_] == '\t' || input_[position_] == '\r' || input_[position_] == '\n')) ++position_;
  }

  bool consume(char expected) {
    if (position_ < input_.size() && input_[position_] == expected) { ++position_; return true; }
    return false;
  }

  void expect(char expected) {
    if (!consume(expected)) throw std::runtime_error("unexpected JSON character");
  }

  static bool isDigit(char value) noexcept { return value >= '0' && value <= '9'; }
  static std::uint32_t hexDigit(char value) {
    if (value >= '0' && value <= '9') return static_cast<std::uint32_t>(value - '0');
    if (value >= 'a' && value <= 'f') return static_cast<std::uint32_t>(value - 'a' + 10);
    if (value >= 'A' && value <= 'F') return static_cast<std::uint32_t>(value - 'A' + 10);
    throw std::runtime_error("invalid unicode hex digit");
  }

  std::string_view input_;
  std::size_t position_ = 0;
};

inline std::vector<std::uint8_t> decodeHex(std::string_view text) {
  if ((text.size() & 1U) != 0U) throw std::runtime_error("hex length must be even");
  std::vector<std::uint8_t> out(text.size() / 2);
  for (std::size_t index = 0; index < out.size(); ++index) {
    const auto high = text[index * 2];
    const auto low = text[index * 2 + 1];
    const auto digit = [](char value) -> std::uint8_t {
      if (value >= '0' && value <= '9') return static_cast<std::uint8_t>(value - '0');
      if (value >= 'a' && value <= 'f') return static_cast<std::uint8_t>(value - 'a' + 10);
      if (value >= 'A' && value <= 'F') return static_cast<std::uint8_t>(value - 'A' + 10);
      throw std::runtime_error("invalid hex digit");
    };
    out[index] = static_cast<std::uint8_t>((digit(high) << 4U) | digit(low));
  }
  return out;
}

inline std::string encodeHex(const std::vector<std::uint8_t>& bytes) {
  static constexpr char digits[] = "0123456789abcdef";
  std::string out;
  out.reserve(bytes.size() * 2);
  for (const auto value : bytes) {
    out.push_back(digits[value >> 4U]);
    out.push_back(digits[value & 0x0fU]);
  }
  return out;
}

inline JsonValue decodeTaggedValue(const JsonValue& value) {
  if (value.is_array()) {
    std::vector<JsonValue> out;
    out.reserve(value.array().size());
    for (const auto& item : value.array()) out.push_back(decodeTaggedValue(item));
    return JsonValue::arrayValue(std::move(out));
  }
  if (value.is_object()) {
    const auto& object = value.object();
    if (object.size() == 1) {
      const auto& [key, tagged] = *object.begin();
      if ((key == kU64Tag || key == kI64Tag || key == kBytesTag) && tagged.kind != JsonValue::Kind::string) {
        throw std::runtime_error("tagged carrier must contain string");
      }
      if (key == kU64Tag) { JsonValue out = tagged; out.kind = JsonValue::Kind::u64; return out; }
      if (key == kI64Tag) { JsonValue out = tagged; out.kind = JsonValue::Kind::i64; return out; }
      if (key == kBytesTag) return JsonValue::bytes(decodeHex(tagged.scalar));
    }
    std::map<std::string, JsonValue, std::less<>> out;
    for (const auto& [key, item] : object) out.emplace(key, decodeTaggedValue(item));
    return JsonValue::objectValue(std::move(out));
  }
  return value;
}

inline std::string escapeJson(std::string_view value) {
  std::string out;
  out.reserve(value.size() + 2);
  for (const auto ch : value) {
    switch (ch) {
      case '"': out += "\\\""; break;
      case '\\': out += "\\\\"; break;
      case '\b': out += "\\b"; break;
      case '\f': out += "\\f"; break;
      case '\n': out += "\\n"; break;
      case '\r': out += "\\r"; break;
      case '\t': out += "\\t"; break;
      default:
        if (static_cast<unsigned char>(ch) < 0x20) {
          char buffer[7]{};
          std::snprintf(buffer, sizeof(buffer), "\\u%04x", static_cast<unsigned char>(ch));
          out += buffer;
        } else out.push_back(ch);
    }
  }
  return out;
}

inline std::string toJson(const JsonValue& value) {
  switch (value.kind) {
    case JsonValue::Kind::null_value: return "null";
    case JsonValue::Kind::boolean: return value.boolean ? "true" : "false";
    case JsonValue::Kind::number: return value.scalar;
    case JsonValue::Kind::string: return "\"" + escapeJson(value.scalar) + "\"";
    case JsonValue::Kind::u64: return "{\"$ofslU64\":\"" + value.scalar + "\"}";
    case JsonValue::Kind::i64: return "{\"$ofslI64\":\"" + value.scalar + "\"}";
    case JsonValue::Kind::bytes: return "{\"$ofslBytesHex\":\"" + encodeHex(value.byte_values) + "\"}";
    case JsonValue::Kind::array: {
      std::string out = "[";
      for (std::size_t index = 0; index < value.array_values.size(); ++index) {
        if (index != 0) out += ',';
        out += toJson(value.array_values[index]);
      }
      return out + ']';
    }
    case JsonValue::Kind::object: {
      std::string out = "{";
      bool first = true;
      for (const auto& [key, item] : value.object_values) {
        if (!first) out += ',';
        first = false;
        out += "\"" + escapeJson(key) + "\":" + toJson(item);
      }
      return out + '}';
    }
  }
  throw std::runtime_error("unknown JSON value kind");
}

struct Request {
  std::string method;
  std::map<std::string, JsonValue, std::less<>> args;
  std::optional<JsonValue> context;

  const JsonValue& arg(std::string_view name) const {
    const auto it = args.find(name);
    if (it == args.end()) throw std::runtime_error("missing typed argument");
    return it->second;
  }
};

class ContextHandle {
public:
  ContextHandle() = default;
  ContextHandle(const ContextHandle&) = delete;
  ContextHandle& operator=(const ContextHandle&) = delete;

  ContextHandle(ContextHandle&& other) noexcept
      : handle_(other.handle_), status_(other.status_), provided_(other.provided_) {
    other.handle_ = nullptr;
    other.provided_ = false;
  }

  ContextHandle& operator=(ContextHandle&& other) noexcept {
    if (this == &other) return *this;
    reset();
    handle_ = other.handle_;
    status_ = other.status_;
    provided_ = other.provided_;
    other.handle_ = nullptr;
    other.provided_ = false;
    return *this;
  }

  ~ContextHandle() { reset(); }

  static ContextHandle fromRequest(const Request& request) {
    ContextHandle result;
    if (!request.context.has_value()) return result;
    result.provided_ = true;

    const auto& context = *request.context;
    std::string permissionsJson;
    if (context.is_array()) {
      permissionsJson = toJson(context);
    } else if (context.is_object()) {
      const auto& fields = context.object();
      const auto raw = fields.find("rawJson");
      if (raw != fields.end()) {
        if (raw->second.kind != JsonValue::Kind::string) {
          result.status_ = OFSN_ERR_INVALID_ARG;
          return result;
        }
        permissionsJson = raw->second.scalar;
      } else {
        const auto permissions = fields.find("permissions");
        if (permissions == fields.end() || !permissions->second.is_array()) {
          result.status_ = OFSN_ERR_INVALID_ARG;
          return result;
        }
        permissionsJson = toJson(permissions->second);
      }
    } else {
      result.status_ = OFSN_ERR_INVALID_ARG;
      return result;
    }

    ofsn_context_t* handle = nullptr;
    result.status_ = ofsn_context_create_from_json(
        reinterpret_cast<const std::uint8_t*>(permissionsJson.data()),
        static_cast<std::uint64_t>(permissionsJson.size()),
        &handle);
    if (result.status_ == OFSN_OK) {
      result.handle_ = handle;
    } else if (handle != nullptr) {
      ofsn_context_destroy(handle);
    }
    return result;
  }

  ofsn_status_t status() const noexcept { return status_; }
  bool provided() const noexcept { return provided_; }
  const ofsn_context_t* native() const noexcept { return handle_; }

private:
  void reset() noexcept {
    if (handle_ != nullptr) {
      ofsn_context_destroy(handle_);
      handle_ = nullptr;
    }
  }

  ofsn_context_t* handle_ = nullptr;
  ofsn_status_t status_ = OFSN_OK;
  bool provided_ = false;
};

inline const JsonValue& requireField(const JsonValue& value, std::string_view name) {
  if (!value.is_object()) throw std::runtime_error("expected JSON object");
  const auto it = value.object().find(name);
  if (it == value.object().end()) throw std::runtime_error("missing JSON field");
  return it->second;
}

inline std::string asString(const JsonValue& value) {
  if (value.kind != JsonValue::Kind::string) throw std::runtime_error("expected string carrier");
  return value.scalar;
}

inline bool asBool(const JsonValue& value) {
  if (value.kind != JsonValue::Kind::boolean) throw std::runtime_error("expected boolean carrier");
  return value.boolean;
}

inline std::uint64_t asU64(const JsonValue& value) {
  const auto* text = &value.scalar;
  if (value.kind != JsonValue::Kind::u64 && value.kind != JsonValue::Kind::number) throw std::runtime_error("expected uint64 carrier");
  if (value.kind == JsonValue::Kind::number && !text->empty() && (*text)[0] == '-') throw std::runtime_error("negative uint64 carrier");
  std::uint64_t out = 0;
  const auto parsed = std::from_chars(text->data(), text->data() + text->size(), out);
  if (parsed.ec != std::errc{} || parsed.ptr != text->data() + text->size()) throw std::runtime_error("invalid uint64 carrier");
  return out;
}

inline std::int64_t asI64(const JsonValue& value) {
  if (value.kind != JsonValue::Kind::i64 && value.kind != JsonValue::Kind::number) throw std::runtime_error("expected int64 carrier");
  std::int64_t out = 0;
  const auto parsed = std::from_chars(value.scalar.data(), value.scalar.data() + value.scalar.size(), out);
  if (parsed.ec != std::errc{} || parsed.ptr != value.scalar.data() + value.scalar.size()) throw std::runtime_error("invalid int64 carrier");
  return out;
}

inline double asDouble(const JsonValue& value) {
  if (value.kind != JsonValue::Kind::number) throw std::runtime_error("expected number carrier");
  double out = 0;
  const auto parsed = std::from_chars(value.scalar.data(), value.scalar.data() + value.scalar.size(), out);
  if (parsed.ec != std::errc{} || parsed.ptr != value.scalar.data() + value.scalar.size()) {
    throw std::runtime_error("invalid number carrier");
  }
  return out;
}

inline std::int8_t asI8(const JsonValue& value) {
  const auto parsed = asI64(value);
  if (parsed < std::numeric_limits<std::int8_t>::min() || parsed > std::numeric_limits<std::int8_t>::max()) throw std::runtime_error("int8 carrier out of range");
  return static_cast<std::int8_t>(parsed);
}

inline std::int16_t asI16(const JsonValue& value) {
  const auto parsed = asI64(value);
  if (parsed < std::numeric_limits<std::int16_t>::min() || parsed > std::numeric_limits<std::int16_t>::max()) throw std::runtime_error("int16 carrier out of range");
  return static_cast<std::int16_t>(parsed);
}

inline std::int32_t asI32(const JsonValue& value) {
  const auto parsed = asI64(value);
  if (parsed < std::numeric_limits<std::int32_t>::min() || parsed > std::numeric_limits<std::int32_t>::max()) throw std::runtime_error("int32 carrier out of range");
  return static_cast<std::int32_t>(parsed);
}

inline std::uint8_t asU8(const JsonValue& value) {
  const auto parsed = asU64(value);
  if (parsed > std::numeric_limits<std::uint8_t>::max()) throw std::runtime_error("uint8 carrier out of range");
  return static_cast<std::uint8_t>(parsed);
}

inline std::uint16_t asU16(const JsonValue& value) {
  const auto parsed = asU64(value);
  if (parsed > std::numeric_limits<std::uint16_t>::max()) throw std::runtime_error("uint16 carrier out of range");
  return static_cast<std::uint16_t>(parsed);
}

inline std::uint32_t asU32(const JsonValue& value) {
  const auto parsed = asU64(value);
  if (parsed > std::numeric_limits<std::uint32_t>::max()) throw std::runtime_error("uint32 carrier out of range");
  return static_cast<std::uint32_t>(parsed);
}

inline const std::vector<std::uint8_t>& asBytes(const JsonValue& value) {
  if (value.kind != JsonValue::Kind::bytes) throw std::runtime_error("expected bytes carrier");
  return value.byte_values;
}

inline Request parseRequest(std::string_view line) {
  const auto root = decodeTaggedValue(Parser(line).parseDocument());
  Request request{asString(requireField(root, "method")), {}, std::nullopt};
  const auto& names = requireField(root, "argNames");
  const auto& args = requireField(root, "args");
  if (!names.is_array() || !args.is_array() || names.array().size() != args.array().size()) throw std::runtime_error("bad typed args");
  for (std::size_t index = 0; index < names.array().size(); ++index) {
    request.args.emplace(asString(names.array()[index]), args.array()[index]);
  }
  const auto context = root.object().find("context");
  if (context != root.object().end()) request.context = context->second;
  return request;
}

inline JsonValue parseJsonValue(std::string_view document) {
  return decodeTaggedValue(Parser(document).parseDocument());
}

inline std::string successJson(const JsonValue& value) {
  return "{\"ok\":true,\"json\":" + toJson(value) + '}';
}

inline std::string successBytes(const std::vector<std::uint8_t>& value) {
  return "{\"ok\":true,\"bytes\":\"" + encodeHex(value) + "\"}";
}

inline std::string encodeBase64(const std::vector<std::uint8_t>& value) {
  constexpr std::string_view alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  std::string out;
  out.reserve(((value.size() + 2) / 3) * 4);
  for (std::size_t index = 0; index < value.size(); index += 3) {
    const auto first = static_cast<std::uint32_t>(value[index]);
    const auto second = index + 1 < value.size() ? static_cast<std::uint32_t>(value[index + 1]) : 0;
    const auto third = index + 2 < value.size() ? static_cast<std::uint32_t>(value[index + 2]) : 0;
    const auto packed = (first << 16U) | (second << 8U) | third;
    out.push_back(alphabet[(packed >> 18U) & 0x3fU]);
    out.push_back(alphabet[(packed >> 12U) & 0x3fU]);
    out.push_back(index + 1 < value.size() ? alphabet[(packed >> 6U) & 0x3fU] : '=');
    out.push_back(index + 2 < value.size() ? alphabet[packed & 0x3fU] : '=');
  }
  return out;
}

inline std::uint8_t decodeBase64Digit(char value) {
  constexpr std::string_view alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  const auto index = alphabet.find(value);
  if (index == std::string_view::npos) throw std::invalid_argument("invalid canonical Base64");
  return static_cast<std::uint8_t>(index);
}

inline std::vector<std::uint8_t> decodeBase64(std::string_view value) {
  if (value.size() % 4 != 0) throw std::invalid_argument("invalid canonical Base64 length");
  std::vector<std::uint8_t> out;
  out.reserve(value.size() / 4 * 3);
  for (std::size_t index = 0; index < value.size(); index += 4) {
    const auto first = decodeBase64Digit(value[index]);
    const auto second = decodeBase64Digit(value[index + 1]);
    const auto thirdPadding = value[index + 2] == '=';
    const auto fourthPadding = value[index + 3] == '=';
    if (thirdPadding && !fourthPadding) throw std::invalid_argument("invalid canonical Base64 padding");
    if ((thirdPadding || fourthPadding) && index + 4 != value.size()) throw std::invalid_argument("canonical Base64 padding must be final");
    const auto third = thirdPadding ? 0 : decodeBase64Digit(value[index + 2]);
    const auto fourth = fourthPadding ? 0 : decodeBase64Digit(value[index + 3]);
    const auto packed = (static_cast<std::uint32_t>(first) << 18U)
        | (static_cast<std::uint32_t>(second) << 12U)
        | (static_cast<std::uint32_t>(third) << 6U)
        | static_cast<std::uint32_t>(fourth);
    out.push_back(static_cast<std::uint8_t>((packed >> 16U) & 0xffU));
    if (!thirdPadding) out.push_back(static_cast<std::uint8_t>((packed >> 8U) & 0xffU));
    if (!fourthPadding) out.push_back(static_cast<std::uint8_t>(packed & 0xffU));
  }
  if (encodeBase64(out) != value) throw std::invalid_argument("non-canonical Base64");
  return out;
}

inline std::string toCanonicalJson(const JsonValue& value) {
  switch (value.kind) {
    case JsonValue::Kind::u64:
    case JsonValue::Kind::i64:
      return "\"" + escapeJson(value.scalar) + "\"";
    case JsonValue::Kind::bytes: {
      const ::ofsl::ofstd::ByteStorage canonicalBytes(value.byte_values.begin(), value.byte_values.end());
      return "\"" + ::ofsl::ofstd::canonical_json_detail::encodeBase64Url(canonicalBytes) + "\"";
    }
    case JsonValue::Kind::array: {
      std::string out = "[";
      for (std::size_t index = 0; index < value.array_values.size(); ++index) {
        if (index != 0) out.push_back(',');
        out += toCanonicalJson(value.array_values[index]);
      }
      return out + ']';
    }
    case JsonValue::Kind::object: {
      std::string out = "{";
      bool first = true;
      for (const auto& [key, item] : value.object_values) {
        if (!first) out.push_back(',');
        first = false;
        out += "\"" + escapeJson(key) + "\":" + toCanonicalJson(item);
      }
      return out + '}';
    }
    default:
      return toJson(value);
  }
}

inline JsonValue tagCanonicalU64(const JsonValue& value) {
  if (value.kind != JsonValue::Kind::string) throw std::invalid_argument("canonical uint64 must be a string");
  std::uint64_t parsed = 0;
  const auto result = std::from_chars(value.scalar.data(), value.scalar.data() + value.scalar.size(), parsed);
  if (result.ec != std::errc{} || result.ptr != value.scalar.data() + value.scalar.size()) {
    throw std::invalid_argument("invalid canonical uint64");
  }
  return JsonValue::u64(parsed);
}

inline JsonValue tagCanonicalI64(const JsonValue& value) {
  if (value.kind != JsonValue::Kind::string) throw std::invalid_argument("canonical int64 must be a string");
  std::int64_t parsed = 0;
  const auto result = std::from_chars(value.scalar.data(), value.scalar.data() + value.scalar.size(), parsed);
  if (result.ec != std::errc{} || result.ptr != value.scalar.data() + value.scalar.size()) {
    throw std::invalid_argument("invalid canonical int64");
  }
  return JsonValue::i64(parsed);
}

inline JsonValue tagCanonicalBytes(const JsonValue& value) {
  if (value.kind != JsonValue::Kind::string) throw std::invalid_argument("canonical bytes must be a string");
  const auto decoded = ::ofsl::ofstd::canonical_json_detail::decodeBase64Url(value.scalar);
  return JsonValue::bytes(std::vector<std::uint8_t>(decoded.begin(), decoded.end()));
}

template <typename Normalizer>
inline JsonValue tagCanonicalArray(const JsonValue& value, Normalizer normalizer) {
  if (!value.is_array()) throw std::invalid_argument("canonical array expected");
  std::vector<JsonValue> out;
  out.reserve(value.array_values.size());
  for (const auto& item : value.array_values) out.push_back(normalizer(item));
  return JsonValue::arrayValue(std::move(out));
}

template <typename Normalizer>
inline JsonValue tagCanonicalMap(const JsonValue& value, Normalizer normalizer) {
  if (!value.is_object()) throw std::invalid_argument("canonical map expected");
  std::map<std::string, JsonValue, std::less<>> out;
  for (const auto& [key, item] : value.object_values) out.emplace(key, normalizer(item));
  return JsonValue::objectValue(std::move(out));
}

template <typename Normalizer>
inline JsonValue tagCanonicalOptional(const JsonValue& value, Normalizer normalizer) {
  return value.kind == JsonValue::Kind::null_value ? value : normalizer(value);
}

template <typename Normalizer>
inline JsonValue tagCanonicalJson(const JsonValue& value, Normalizer normalizer) {
  return normalizer(value);
}

inline std::string errorResponse(std::string_view module, ofsn_status_t status, std::string_view overrideMessage = {}) {
  const auto* name = ofsn_status_name_get(status);
  const auto* message = ofsn_status_message_get(status);
  return "{\"ok\":false,\"error\":{\"code\":" + std::to_string(status)
      + ",\"name\":\"" + escapeJson(name == nullptr ? "OFSN_ERR_INTERNAL" : name)
      + "\",\"module\":\"" + escapeJson(module)
      + "\",\"message\":\"" + escapeJson(overrideMessage.empty() ? (message == nullptr ? "error" : message) : overrideMessage)
      + "\"}}";
}

inline std::string errorFromCurrentException(std::string_view module) {
  return errorResponse(module, ofsl::runtime::statusFromException(std::current_exception()));
}

struct BytesResult {
  ofsn_status_t status = OFSN_OK;
  std::vector<std::uint8_t> bytes;
  bool contractFailure = false;
};

template <typename Invoke>
BytesResult invokeTwoPhase(Invoke&& invoke) {
  std::uint64_t required = kU64Sentinel;
  auto status = invoke(nullptr, 0, &required);
  if (status != OFSN_OK && status != OFSN_ERR_BUFFER_TOO_SMALL) return {status, {}, required != kU64Sentinel};
  if (required == kU64Sentinel) return {OFSN_ERR_INTERNAL, {}, true};
  if (required > static_cast<std::uint64_t>(std::numeric_limits<std::size_t>::max())) return {OFSN_ERR_RESOURCE_EXHAUSTED, {}, false};

  if (required > 0) {
    std::vector<std::uint8_t> undersized(static_cast<std::size_t>(required), 0xa5U);
    const auto sentinel = undersized;
    std::uint64_t observed = kU64Sentinel;
    const auto undersizedStatus = invoke(undersized.data(), required - 1, &observed);
    if (undersizedStatus != OFSN_ERR_BUFFER_TOO_SMALL || observed != required || undersized != sentinel) {
      return {OFSN_ERR_INTERNAL, {}, true};
    }
  }

  std::vector<std::uint8_t> output(static_cast<std::size_t>(required));
  std::uint8_t emptyScratch = 0;
  std::uint64_t actual = kU64Sentinel;
  status = invoke(output.empty() ? &emptyScratch : output.data(), required, &actual);
  if (status == OFSN_ERR_BUFFER_TOO_SMALL) {
    if (actual > static_cast<std::uint64_t>(std::numeric_limits<std::size_t>::max())) return {OFSN_ERR_RESOURCE_EXHAUSTED, {}, false};
    output.resize(static_cast<std::size_t>(actual));
    status = invoke(output.empty() ? &emptyScratch : output.data(), actual, &actual);
  }
  if (status != OFSN_OK) return {status, {}, false};
  if (actual > output.size()) return {OFSN_ERR_INTERNAL, {}, true};
  output.resize(static_cast<std::size_t>(actual));
  return {OFSN_OK, std::move(output), false};
}

inline JsonValue object(std::initializer_list<std::pair<const std::string, JsonValue>> fields) {
  std::map<std::string, JsonValue, std::less<>> out;
  for (const auto& field : fields) out.emplace(field.first, field.second);
  return JsonValue::objectValue(std::move(out));
}

inline std::string requireResourceToken(const JsonValue& value) {
  if (!value.is_object() || value.object().size() != 1) {
    throw std::invalid_argument("resource envelope expected");
  }
  const auto it = value.object().find(kResourceTag);
  if (it == value.object().end() || it->second.kind != JsonValue::Kind::string || it->second.scalar.empty()) {
    throw std::invalid_argument("resource envelope token expected");
  }
  return it->second.scalar;
}

inline JsonValue resourceEnvelope(std::string token) {
  if (token.empty()) throw std::invalid_argument("resource token must not be empty");
  return object({{std::string(kResourceTag), JsonValue::string(std::move(token))}});
}

class ResourceStore {
public:
  ResourceStore() = default;
  ResourceStore(const ResourceStore&) = delete;
  ResourceStore& operator=(const ResourceStore&) = delete;

  ~ResourceStore() noexcept {
    for (auto& [token, entry] : entries_) {
      static_cast<void>(token);
      if (!entry.release) continue;
      try {
        entry.release(entry.pointer);
      } catch (...) {
      }
    }
  }

  template <typename T, typename Destroy>
  std::string insert(T* pointer, std::string_view typeTag, Destroy destroy) {
    if (pointer == nullptr) throw std::invalid_argument("resource output is null");
    if (typeTag.empty()) throw std::invalid_argument("resource type tag must not be empty");
    std::string token;
    try {
      token = "resource-" + std::to_string(nextToken_++);
      entries_.emplace(token, Entry{
        pointer,
        std::string(typeTag),
        [destroy](void* raw) noexcept { static_cast<void>(destroy(static_cast<T*>(raw))); },
      });
    } catch (...) {
      try {
        static_cast<void>(destroy(pointer));
      } catch (...) {
      }
      throw;
    }
    return token;
  }

  template <typename T>
  T* lookup(const JsonValue& value, std::string_view typeTag) const {
    const auto token = requireResourceToken(value);
    const auto it = entries_.find(token);
    if (it == entries_.end() || it->second.pointer == nullptr || it->second.typeTag != typeTag) {
      throw std::invalid_argument("unknown or destroyed resource token");
    }
    return static_cast<T*>(it->second.pointer);
  }

  template <typename T>
  T* lookupOrNull(const JsonValue& value, std::string_view typeTag) const {
    if (value.kind == JsonValue::Kind::null_value) return nullptr;
    return lookup<T>(value, typeTag);
  }

  void consume(const JsonValue& value, std::string_view typeTag) {
    if (value.kind == JsonValue::Kind::null_value) return;
    const auto token = requireResourceToken(value);
    const auto it = entries_.find(token);
    if (it == entries_.end() || it->second.typeTag != typeTag) throw std::invalid_argument("unknown or destroyed resource token");
    entries_.erase(it);
  }

private:
  struct Entry {
    void* pointer = nullptr;
    std::string typeTag;
    std::function<void(void*)> release;
  };

  std::uint64_t nextToken_ = 1;
  std::map<std::string, Entry, std::less<>> entries_;
};

namespace detail {

inline FILE*& protocolStdoutSlot() noexcept {
  static FILE* stream = nullptr;
  return stream;
}

inline FILE* protocolStdoutStream() noexcept {
  FILE* const stream = protocolStdoutSlot();
  return stream != nullptr ? stream : stdout;
}

}  // namespace detail

// 隔离 matrix JSON-line 协议通道与被测模块合法写往 stdout 的控制台输出（如 debug.consoleDebug）。
class ScopedProtocolStdout final {
public:
  ScopedProtocolStdout() noexcept {
    std::fflush(stdout);
    std::fflush(stderr);
#if defined(_WIN32)
    const int dupFd = ::_dup(1);
    if (dupFd < 0) return;
    FILE* const stream = ::_fdopen(dupFd, "wb");
    if (stream == nullptr) {
      (void)::_close(dupFd);
      return;
    }
    if (::_dup2(2, 1) < 0) {
      (void)std::fclose(stream);
      return;
    }
#else
    const int dupFd = ::fcntl(STDOUT_FILENO, F_DUPFD_CLOEXEC, 3);
    if (dupFd < 0) return;
    FILE* const stream = ::fdopen(dupFd, "wb");
    if (stream == nullptr) {
      (void)::close(dupFd);
      return;
    }
    if (::dup2(STDERR_FILENO, STDOUT_FILENO) < 0) {
      (void)std::fclose(stream);
      return;
    }
#endif
    previous_ = detail::protocolStdoutSlot();
    stream_ = stream;
    detail::protocolStdoutSlot() = stream;
  }

  ~ScopedProtocolStdout() noexcept {
    if (stream_ == nullptr) return;
    std::fflush(stdout);
    std::fflush(stream_);
    detail::protocolStdoutSlot() = previous_;
#if defined(_WIN32)
    (void)::_dup2(::_fileno(stream_), 1);
#else
    (void)::dup2(::fileno(stream_), STDOUT_FILENO);
#endif
    (void)std::fclose(stream_);
  }

  ScopedProtocolStdout(const ScopedProtocolStdout&) = delete;
  ScopedProtocolStdout& operator=(const ScopedProtocolStdout&) = delete;

private:
  FILE* stream_ = nullptr;
  FILE* previous_ = nullptr;
};

inline int emitLine(const std::string& line) {
  FILE* const stream = detail::protocolStdoutStream();
  std::fputs(line.c_str(), stream);
  std::fputc('\n', stream);
  std::fflush(stream);
  return 0;
}

}

#endif
