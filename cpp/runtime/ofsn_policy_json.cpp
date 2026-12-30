// @aiep ofsl-runtime-authorization-system-development-plan#feature/policy-runtime
#include "ofsn_policy_json.hpp"
// 输入先严格验证边界与编码，再构造策略值；不自动修复调用方JSON。
#include "ofsn_utf8.h"
#include <algorithm>
#include <limits>
namespace ofsl::runtime::policy {
const Json* Json::find(std::string_view name) const noexcept {
  for (const auto& entry : object) if (entry.first == name) return &entry.second;
  return nullptr;
}
const Json& Json::at(std::string_view name) const {
  const auto* value = find(name);
  if (kind != Kind::Object || !value) fail();
  return *value;
}
void Json::shape(std::initializer_list<std::string_view> required,
    std::initializer_list<std::string_view> optional) const {
  if (kind != Kind::Object) fail();
  for (auto key : required) if (!find(key)) fail();
  for (const auto& entry : object) {
    if (std::find(required.begin(), required.end(), entry.first) == required.end()
        && std::find(optional.begin(), optional.end(), entry.first) == optional.end()) fail();
  }
}
const std::string& Json::string() const { if (kind != Kind::String) fail(); return text; }
uint64_t Json::number() const {
  const auto& value = string();
  if (value.empty() || (value.size() > 1 && value[0] == '0')) fail();
  uint64_t result = 0;
  for (char c : value) {
    if (c < '0' || c > '9' || result > ((std::numeric_limits<uint64_t>::max)() - (c - '0')) / 10) fail();
    result = result * 10 + (c - '0');
  }
  return result;
}
namespace {
class Parser final {
  std::string_view input_;
  size_t offset_ = 0;
  uint64_t depth_, budget_;
  bool numbers_;
  void charge(uint64_t amount) { if (amount > budget_) fail(OFSN_ERR_RESOURCE_EXHAUSTED); budget_ -= amount; }
  void whitespace() { while (offset_ < input_.size() && (input_[offset_] == ' ' || input_[offset_] == '\r'
      || input_[offset_] == '\n' || input_[offset_] == '\t')) ++offset_; }
  bool take(char c) { whitespace(); if (offset_ < input_.size() && input_[offset_] == c) { ++offset_; return true; } return false; }
  uint32_t hex() {
    uint32_t value = 0;
    for (int n = 0; n < 4; ++n) {
      if (offset_ == input_.size()) fail();
      const char c = input_[offset_++];
      value <<= 4;
      if (c >= '0' && c <= '9') value |= c - '0';
      else if (c >= 'a' && c <= 'f') value |= c - 'a' + 10;
      else if (c >= 'A' && c <= 'F') value |= c - 'A' + 10;
      else fail();
    }
    return value;
  }
  void append(std::string& value, uint32_t cp) {
    if (cp == 0 || (cp >= 0xd800 && cp <= 0xdfff)) fail();
    if (cp < 0x80) value += static_cast<char>(cp);
    else if (cp < 0x800) { value += static_cast<char>(0xc0 | (cp >> 6)); value += static_cast<char>(0x80 | (cp & 63)); }
    else if (cp < 0x10000) { value += static_cast<char>(0xe0 | (cp >> 12)); value += static_cast<char>(0x80 | ((cp >> 6) & 63)); value += static_cast<char>(0x80 | (cp & 63)); }
    else { value += static_cast<char>(0xf0 | (cp >> 18)); value += static_cast<char>(0x80 | ((cp >> 12) & 63)); value += static_cast<char>(0x80 | ((cp >> 6) & 63)); value += static_cast<char>(0x80 | (cp & 63)); }
  }
  std::string string() {
    if (!take('"')) fail();
    std::string value;
    while (offset_ < input_.size()) {
      const auto c = static_cast<unsigned char>(input_[offset_++]);
      if (c == '"') { charge(value.size()); return value; }
      if (c < 0x20) fail();
      if (c != '\\') { value += static_cast<char>(c); continue; }
      if (offset_ == input_.size()) fail();
      const auto escape = input_[offset_++];
      switch (escape) {
        case '"': case '\\': case '/': value += escape; break;
        case 'b': value += '\b'; break; case 'f': value += '\f'; break;
        case 'n': value += '\n'; break; case 'r': value += '\r'; break; case 't': value += '\t'; break;
        case 'u': {
          auto cp = hex();
          if (cp >= 0xd800 && cp <= 0xdbff) {
            if (offset_ + 2 > input_.size() || input_.substr(offset_, 2) != "\\u") fail();
            offset_ += 2; const auto low = hex();
            if (low < 0xdc00 || low > 0xdfff) fail();
            cp = 0x10000 + ((cp - 0xd800) << 10) + low - 0xdc00;
          }
          append(value, cp); break;
        }
        default: fail();
      }
    }
    fail();
  }
  Json value(uint64_t nesting) {
    if (nesting > depth_) fail();
    charge(sizeof(Json)); whitespace();
    if (offset_ == input_.size()) fail();
    Json result;
    if (input_[offset_] == '"') { result.kind = Json::Kind::String; result.text = string(); }
    else if (take('{')) {
      result.kind = Json::Kind::Object;
      if (!take('}')) do {
        auto key = string(); if (result.find(key) || !take(':')) fail();
        charge(sizeof(std::pair<std::string, Json>) + key.size());
        result.object.emplace_back(std::move(key), value(nesting + 1));
        if (take('}')) return result;
      } while (take(',')); else return result;
      fail();
    } else if (take('[')) {
      result.kind = Json::Kind::Array;
      if (!take(']')) do {
        charge(sizeof(Json)); result.array.push_back(value(nesting + 1));
        if (take(']')) return result;
      } while (take(',')); else return result;
      fail();
    } else if (input_.substr(offset_, 4) == "null") offset_ += 4;
    else if (numbers_ && input_[offset_] >= '0' && input_[offset_] <= '9') {
      result.kind = Json::Kind::Number;
      const auto start = offset_;
      while (offset_ < input_.size() && input_[offset_] >= '0' && input_[offset_] <= '9') ++offset_;
      result.text = std::string(input_.substr(start,offset_ - start));
      if (result.text.size() > 1 && result.text[0] == '0') fail();
    }
    else fail();
    return result;
  }
public:
  Parser(std::string_view input, uint64_t depth, uint64_t bytes, bool numbers)
      : input_(input), depth_(depth), budget_(bytes), numbers_(numbers) {}
  Json run() { auto result = value(1); whitespace(); if (offset_ != input_.size()) fail(); return result; }
};
}
Json parse(const uint8_t* bytes, uint64_t length, uint64_t maximumBytes, uint64_t depth, uint64_t workingBytes, bool numbers) {
  if (!bytes) fail(OFSN_ERR_NULL_PTR);
  if (!length) fail();
  if (length > maximumBytes || length > workingBytes) fail(OFSN_ERR_RESOURCE_EXHAUSTED);
  if (!is_valid_utf8(bytes, length)) fail();
  for (uint64_t i = 0; i < length; ++i) if (!bytes[i]) fail();
  return Parser(std::string_view(reinterpret_cast<const char*>(bytes), static_cast<size_t>(length)), depth,
      workingBytes - length,numbers).run();
}
std::string quote(std::string_view value) {
  static constexpr char hex[] = "0123456789abcdef";
  std::string result = "\"";
  for (unsigned char c : value) {
    if (c == '"' || c == '\\') { result += '\\'; result += static_cast<char>(c); }
    else if (c < 0x20) { result += "\\u00"; result += hex[c >> 4]; result += hex[c & 15]; }
    else result += static_cast<char>(c);
  }
  return result + '"';
}
std::string canonical(const Json& value) {
  if (value.kind == Json::Kind::String) return quote(value.text);
  if (value.kind == Json::Kind::Number) return value.text;
  if (value.kind == Json::Kind::Null) return "null";
  std::string result;
  if (value.kind == Json::Kind::Array) {
    result = "["; for (const auto& item : value.array) { if (result.size() > 1) result += ','; result += canonical(item); } return result + ']';
  }
  std::vector<const std::pair<std::string, Json>*> ordered;
  for (const auto& entry : value.object) ordered.push_back(&entry);
  std::sort(ordered.begin(), ordered.end(), [](auto a, auto b) { return a->first < b->first; });
  result = "{"; for (const auto* entry : ordered) { if (result.size() > 1) result += ','; result += quote(entry->first) + ':' + canonical(entry->second); } return result + '}';
}
bool uuid(std::string_view value) noexcept {
  if (value.size() != 36) return false;
  for (size_t i = 0; i < value.size(); ++i) {
    if (i == 8 || i == 13 || i == 18 || i == 23) { if (value[i] != '-') return false; }
    else if (!((value[i] >= '0' && value[i] <= '9') || (value[i] >= 'a' && value[i] <= 'f'))) return false;
  }
  return true;
}
}
