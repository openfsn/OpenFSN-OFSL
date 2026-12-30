// @aiep ofsl-plan-0014-v222-async-model-and-stdlib-core#feature/wave1c-ofstd-decimal-collections-text
// text_utils 纯输入命令行参数解析实现（绝不访问 OS argv 或环境变量，零未授权 STL）。

#include "text_utils_core.h"

#include "../../c_api/ofsn_text_utils.h"
#include "../../runtime/ofsn_exception_status.h"
#include "../../runtime/ofsn_status.h"

#include <algorithm>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <utility>

namespace ofsl::text_utils {

ofsn_status_t generatedCanonicalDecodeParseArgsArgs(
    const std::uint8_t*, std::uint64_t,
    ofsl::ofstd::ValueStorage<ofsl::ofstd::TextStorage>*) noexcept;
ofsn_status_t generatedCanonicalEncodeParsedArgsResult(
    const ParsedArgsResult&,
    std::uint8_t*, std::uint64_t, std::uint64_t*) noexcept;

namespace {

constexpr std::size_t kMaxSpecJsonBytes = 256U * 1024U;
constexpr std::size_t kMaxSpecDepth = 16U;

enum class FlagType : std::uint8_t { Boolean, String, Number };

struct FlagSpec final {
  ofsl::ofstd::TextStorage name;
  char shortName = '\0';
  FlagType type = FlagType::String;
  bool hasDefault = false;
  ofsl::ofstd::TextStorage defaultJson;
};

struct FlagValue final {
  ofsl::ofstd::TextStorage name;
  ofsl::ofstd::TextStorage rawJson;
};

bool isJsonWs(char ch) noexcept {
  return ch == ' ' || ch == '\t' || ch == '\r' || ch == '\n';
}

bool isHexChar(char ch) noexcept {
  return (ch >= '0' && ch <= '9') || (ch >= 'a' && ch <= 'f') || (ch >= 'A' && ch <= 'F');
}

void appendJsonEscapedString(ofsl::ofstd::TextStorage& dst, const ofsl::ofstd::TextStorage& src) {
  static constexpr char kHex[17] = "0123456789abcdef";
  dst.push_back('"');
  for (const char ch : src) {
    const unsigned char u = static_cast<unsigned char>(ch);
    if (ch == '"') dst += "\\\"";
    else if (ch == '\\') dst += "\\\\";
    else if (ch == '\b') dst += "\\b";
    else if (ch == '\f') dst += "\\f";
    else if (ch == '\n') dst += "\\n";
    else if (ch == '\r') dst += "\\r";
    else if (ch == '\t') dst += "\\t";
    else if (u < 0x20U) {
      dst += "\\u00";
      dst.push_back(kHex[(u >> 4U) & 0x0FU]);
      dst.push_back(kHex[u & 0x0FU]);
    } else {
      dst.push_back(ch);
    }
  }
  dst.push_back('"');
}

bool isValidJsonNumber(const ofsl::ofstd::TextStorage& s) noexcept {
  if (s.empty()) return false;
  std::size_t pos = 0U;
  if (s[pos] == '-') ++pos;
  if (pos >= s.size()) return false;
  if (s[pos] == '0') {
    ++pos;
  } else if (s[pos] >= '1' && s[pos] <= '9') {
    while (pos < s.size() && s[pos] >= '0' && s[pos] <= '9') ++pos;
  } else {
    return false;
  }
  if (pos < s.size() && s[pos] == '.') {
    ++pos;
    if (pos >= s.size() || s[pos] < '0' || s[pos] > '9') return false;
    while (pos < s.size() && s[pos] >= '0' && s[pos] <= '9') ++pos;
  }
  if (pos < s.size() && (s[pos] == 'e' || s[pos] == 'E')) {
    ++pos;
    if (pos < s.size() && (s[pos] == '+' || s[pos] == '-')) ++pos;
    if (pos >= s.size() || s[pos] < '0' || s[pos] > '9') return false;
    while (pos < s.size() && s[pos] >= '0' && s[pos] <= '9') ++pos;
  }
  return pos == s.size();
}

// 紧凑无递归 RFC 8259 specJson 解析器（拒绝重复键、非法转义与超深嵌套）。
class SpecJsonReader final {
public:
  SpecJsonReader(const char* data, std::size_t len) noexcept : data_(data), len_(len) {}

  void skipWs() noexcept {
    while (pos_ < len_ && isJsonWs(data_[pos_])) ++pos_;
  }
  bool atEnd() const noexcept { return pos_ >= len_; }
  char peek() const noexcept { return pos_ < len_ ? data_[pos_] : '\0'; }
  bool consume(char ch) noexcept {
    if (pos_ >= len_ || data_[pos_] != ch) return false;
    ++pos_;
    return true;
  }

  bool readString(ofsl::ofstd::TextStorage& out) {
    out.clear();
    if (!consume('"')) return false;
    while (pos_ < len_) {
      const unsigned char u = static_cast<unsigned char>(data_[pos_++]);
      if (u == '"') return true;
      if (u < 0x20U) return false;
      if (u != '\\') {
        out.push_back(static_cast<char>(u));
        continue;
      }
      if (pos_ >= len_) return false;
      const char esc = data_[pos_++];
      switch (esc) {
        case '"': out.push_back('"'); break;
        case '\\': out.push_back('\\'); break;
        case '/': out.push_back('/'); break;
        case 'b': out.push_back('\b'); break;
        case 'f': out.push_back('\f'); break;
        case 'n': out.push_back('\n'); break;
        case 'r': out.push_back('\r'); break;
        case 't': out.push_back('\t'); break;
        case 'u': {
          if (len_ - pos_ < 4U) return false;
          std::uint32_t cp = 0U;
          for (std::size_t i = 0U; i < 4U; ++i) {
            const char h = data_[pos_++];
            if (!isHexChar(h)) return false;
            cp = (cp << 4U) | static_cast<std::uint32_t>(
                h >= '0' && h <= '9' ? h - '0' : (h >= 'a' && h <= 'f' ? 10 + h - 'a' : 10 + h - 'A'));
          }
          if (cp >= 0xD800U && cp <= 0xDFFFU) return false;
          if (cp < 0x80U) {
            out.push_back(static_cast<char>(cp));
          } else if (cp < 0x800U) {
            out.push_back(static_cast<char>(0xC0U | (cp >> 6U)));
            out.push_back(static_cast<char>(0x80U | (cp & 0x3FU)));
          } else {
            out.push_back(static_cast<char>(0xE0U | (cp >> 12U)));
            out.push_back(static_cast<char>(0x80U | ((cp >> 6U) & 0x3FU)));
            out.push_back(static_cast<char>(0x80U | (cp & 0x3FU)));
          }
          break;
        }
        default:
          return false;
      }
    }
    return false;
  }

  bool readRawValue(ofsl::ofstd::TextStorage& outRaw) {
    skipWs();
    const std::size_t start = pos_;
    ofsl::ofstd::ValueStorage<char> containers;
    bool expectValue = true;
    while (true) {
      skipWs();
      if (expectValue) {
        if (pos_ >= len_) return false;
        const char ch = data_[pos_];
        if (ch == '{' || ch == '[') {
          if (containers.size() >= kMaxSpecDepth) return false;
          ++pos_;
          skipWs();
          const char close = (ch == '{') ? '}' : ']';
          if (pos_ < len_ && data_[pos_] == close) {
            ++pos_;
            expectValue = false;
          } else {
            containers.push_back(ch);
            if (ch == '{') {
              ofsl::ofstd::TextStorage k;
              if (!readString(k)) return false;
              skipWs();
              if (!consume(':')) return false;
            }
          }
        } else if (ch == '"') {
          ofsl::ofstd::TextStorage tmp;
          if (!readString(tmp)) return false;
          expectValue = false;
        } else if (ch == 't' && len_ - pos_ >= 4U && std::memcmp(data_ + pos_, "true", 4U) == 0) {
          pos_ += 4U;
          expectValue = false;
        } else if (ch == 'f' && len_ - pos_ >= 5U && std::memcmp(data_ + pos_, "false", 5U) == 0) {
          pos_ += 5U;
          expectValue = false;
        } else if (ch == 'n' && len_ - pos_ >= 4U && std::memcmp(data_ + pos_, "null", 4U) == 0) {
          pos_ += 4U;
          expectValue = false;
        } else if (ch == '-' || (ch >= '0' && ch <= '9')) {
          const std::size_t numStart = pos_;
          while (pos_ < len_ && ((data_[pos_] >= '0' && data_[pos_] <= '9')
              || data_[pos_] == '-' || data_[pos_] == '+' || data_[pos_] == '.'
              || data_[pos_] == 'e' || data_[pos_] == 'E')) {
            ++pos_;
          }
          ofsl::ofstd::TextStorage numTok(data_ + numStart, pos_ - numStart);
          if (!isValidJsonNumber(numTok)) return false;
          expectValue = false;
        } else {
          return false;
        }
      } else {
        if (containers.empty()) break;
        const char top = containers.back();
        const char close = (top == '{') ? '}' : ']';
        if (peek() == close) {
          ++pos_;
          containers.pop_back();
          continue;
        }
        if (!consume(',')) return false;
        skipWs();
        if (top == '{') {
          ofsl::ofstd::TextStorage k;
          if (!readString(k)) return false;
          skipWs();
          if (!consume(':')) return false;
        }
        expectValue = true;
      }
    }
    outRaw.assign(data_ + start, pos_ - start);
    return true;
  }

private:
  const char* data_ = nullptr;
  std::size_t len_ = 0U;
  std::size_t pos_ = 0U;
};

bool parseFlagType(const ofsl::ofstd::TextStorage& typeStr, FlagType* out) noexcept {
  if (typeStr == "boolean" || typeStr == "bool") { *out = FlagType::Boolean; return true; }
  if (typeStr == "string") { *out = FlagType::String; return true; }
  if (typeStr == "number" || typeStr == "int" || typeStr == "integer") { *out = FlagType::Number; return true; }
  return false;
}

bool parseFlagSpecObject(
    SpecJsonReader& reader, const ofsl::ofstd::TextStorage& defaultName, FlagSpec& out) {
  out = FlagSpec{};
  out.name = defaultName;
  reader.skipWs();
  if (reader.peek() == '"') {
    ofsl::ofstd::TextStorage typeText;
    return reader.readString(typeText) && parseFlagType(typeText, &out.type);
  }
  if (!reader.consume('{')) return false;
  reader.skipWs();
  if (reader.consume('}')) return !out.name.empty();

  ofsl::ofstd::ValueStorage<ofsl::ofstd::TextStorage> seen;
  while (true) {
    reader.skipWs();
    ofsl::ofstd::TextStorage field;
    if (!reader.readString(field)) return false;
    for (const auto& k : seen) {
      if (k == field) return false;
    }
    seen.push_back(field);
    reader.skipWs();
    if (!reader.consume(':')) return false;
    reader.skipWs();

    if (field == "name") {
      if (!reader.readString(out.name) || out.name.empty()) return false;
    } else if (field == "short" || field == "alias") {
      ofsl::ofstd::TextStorage sh;
      if (!reader.readString(sh) || sh.size() != 1U) return false;
      out.shortName = sh[0];
    } else if (field == "type") {
      ofsl::ofstd::TextStorage ty;
      if (!reader.readString(ty) || !parseFlagType(ty, &out.type)) return false;
    } else if (field == "default") {
      if (!reader.readRawValue(out.defaultJson)) return false;
      out.hasDefault = true;
    } else {
      ofsl::ofstd::TextStorage ignored;
      if (!reader.readRawValue(ignored)) return false;
    }
    reader.skipWs();
    if (reader.consume('}')) break;
    if (!reader.consume(',')) return false;
  }
  return !out.name.empty();
}

bool parseCliSpecJson(
    const char* text, std::size_t len,
    ofsl::ofstd::ValueStorage<FlagSpec>& specs, bool* hasExplicitSchema) {
  specs.clear();
  *hasExplicitSchema = false;
  if (len == 0U) return true;
  if (len > kMaxSpecJsonBytes) return false;

  SpecJsonReader reader(text, len);
  reader.skipWs();
  if (!reader.consume('{')) return false;
  reader.skipWs();
  if (reader.consume('}')) {
    reader.skipWs();
    return reader.atEnd();
  }

  ofsl::ofstd::ValueStorage<ofsl::ofstd::TextStorage> seenTop;
  while (true) {
    reader.skipWs();
    ofsl::ofstd::TextStorage key;
    if (!reader.readString(key) || key.empty()) return false;
    for (const auto& k : seenTop) {
      if (k == key) return false;
    }
    seenTop.push_back(key);
    reader.skipWs();
    if (!reader.consume(':')) return false;
    reader.skipWs();

    if ((key == "options" || key == "flags") && reader.peek() == '[') {
      *hasExplicitSchema = true;
      reader.consume('[');
      reader.skipWs();
      if (!reader.consume(']')) {
        while (true) {
          FlagSpec spec{};
          if (!parseFlagSpecObject(reader, ofsl::ofstd::TextStorage(), spec)) return false;
          specs.push_back(std::move(spec));
          reader.skipWs();
          if (reader.consume(']')) break;
          if (!reader.consume(',')) return false;
        }
      }
    } else if ((key == "options" || key == "flags") && reader.peek() == '{') {
      *hasExplicitSchema = true;
      reader.consume('{');
      reader.skipWs();
      if (!reader.consume('}')) {
        ofsl::ofstd::ValueStorage<ofsl::ofstd::TextStorage> seenNested;
        while (true) {
          reader.skipWs();
          ofsl::ofstd::TextStorage optName;
          if (!reader.readString(optName) || optName.empty()) return false;
          for (const auto& nk : seenNested) {
            if (nk == optName) return false;
          }
          seenNested.push_back(optName);
          reader.skipWs();
          if (!reader.consume(':')) return false;
          FlagSpec spec{};
          if (!parseFlagSpecObject(reader, optName, spec)) return false;
          specs.push_back(std::move(spec));
          reader.skipWs();
          if (reader.consume('}')) break;
          if (!reader.consume(',')) return false;
        }
      }
    } else if (reader.peek() == '{' || reader.peek() == '"') {
      *hasExplicitSchema = true;
      FlagSpec spec{};
      if (!parseFlagSpecObject(reader, key, spec)) return false;
      specs.push_back(std::move(spec));
    } else {
      ofsl::ofstd::TextStorage ignored;
      if (!reader.readRawValue(ignored)) return false;
    }

    reader.skipWs();
    if (reader.consume('}')) break;
    if (!reader.consume(',')) return false;
  }
  reader.skipWs();
  return reader.atEnd();
}

void setFlagValue(
    ofsl::ofstd::ValueStorage<FlagValue>& values,
    const ofsl::ofstd::TextStorage& name, ofsl::ofstd::TextStorage rawJson) {
  for (auto& item : values) {
    if (item.name == name) {
      item.rawJson = std::move(rawJson);
      return;
    }
  }
  values.push_back(FlagValue{name, std::move(rawJson)});
}

bool encodeTypedFlagValue(
    FlagType type, const ofsl::ofstd::TextStorage& rawValue, ofsl::ofstd::TextStorage& outJson) {
  outJson.clear();
  if (type == FlagType::Boolean) {
    if (rawValue == "true" || rawValue == "1") { outJson = "true"; return true; }
    if (rawValue == "false" || rawValue == "0") { outJson = "false"; return true; }
    return false;
  }
  if (type == FlagType::Number) {
    if (!isValidJsonNumber(rawValue)) return false;
    outJson = rawValue;
    return true;
  }
  appendJsonEscapedString(outJson, rawValue);
  return true;
}

const FlagSpec* findSpecByName(
    const ofsl::ofstd::ValueStorage<FlagSpec>& specs, const ofsl::ofstd::TextStorage& name) noexcept {
  for (const auto& s : specs) {
    if (s.name == name) return &s;
  }
  return nullptr;
}

const FlagSpec* findSpecByShort(
    const ofsl::ofstd::ValueStorage<FlagSpec>& specs, char sh) noexcept {
  for (const auto& s : specs) {
    if (s.shortName != '\0' && s.shortName == sh) return &s;
  }
  return nullptr;
}

}  // namespace

ofsn_status_t parseArgsCore(
    const std::uint8_t* args, std::uint64_t argsLength,
    const char* specJson, std::uint64_t specJsonLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  if (requiredLength == nullptr) return OFSN_ERR_NULL_PTR;
  if (output == nullptr && capacity != 0U) return OFSN_ERR_NULL_PTR;
  if ((argsLength > 0U && args == nullptr)
      || (specJsonLength > 0U && specJson == nullptr)) {
    return OFSN_ERR_NULL_PTR;
  }

  ofsn_status_t innerStatus = OFSN_OK;
  const auto exStatus = ofsl::runtime::invokeWithExceptionStatus([&] {
    ofsl::ofstd::ValueStorage<ofsl::ofstd::TextStorage> argList;
    const auto decSt = generatedCanonicalDecodeParseArgsArgs(args, argsLength, &argList);
    if (decSt != OFSN_OK) {
      innerStatus = decSt;
      return;
    }

    ofsl::ofstd::ValueStorage<FlagSpec> specs;
    bool hasExplicitSchema = false;
    if (!parseCliSpecJson(specJson, static_cast<std::size_t>(specJsonLength), specs, &hasExplicitSchema)) {
      innerStatus = OFSN_TEXT_UTILS_ERR_INVALID_ARGS;
      return;
    }

    ofsl::ofstd::ValueStorage<FlagValue> flagValues;
    for (const auto& s : specs) {
      if (s.hasDefault) setFlagValue(flagValues, s.name, s.defaultJson);
    }

    ParsedArgsResult result{};
    bool afterDoubleDash = false;
    for (std::size_t i = 0U; i < argList.size(); ++i) {
      const auto& arg = argList[i];
      if (afterDoubleDash) {
        result.positionals.push_back(arg);
        continue;
      }
      if (arg == "--") {
        afterDoubleDash = true;
        continue;
      }
      if (arg.size() > 2U && arg[0] == '-' && arg[1] == '-') {
        const std::size_t eqPos = arg.find('=', 2U);
        const bool hasEq = (eqPos != ofsl::ofstd::TextStorage::npos);
        ofsl::ofstd::TextStorage name = hasEq ? arg.substr(2U, eqPos - 2U) : arg.substr(2U);
        if (name.empty()) {
          innerStatus = OFSN_TEXT_UTILS_ERR_INVALID_ARGS;
          return;
        }
        if (!hasEq && name.size() > 3U && name[0] == 'n' && name[1] == 'o' && name[2] == '-') {
          ofsl::ofstd::TextStorage posName = name.substr(3U);
          const FlagSpec* negSpec = findSpecByName(specs, posName);
          if (negSpec != nullptr && negSpec->type == FlagType::Boolean) {
            setFlagValue(flagValues, negSpec->name, ofsl::ofstd::TextStorage("false"));
            continue;
          }
        }
        const FlagSpec* spec = findSpecByName(specs, name);
        if (spec == nullptr) {
          if (hasExplicitSchema) {
            result.unknown.push_back(arg);
            continue;
          }
          if (hasEq) {
            ofsl::ofstd::TextStorage encoded;
            appendJsonEscapedString(encoded, arg.substr(eqPos + 1U));
            setFlagValue(flagValues, name, std::move(encoded));
          } else {
            setFlagValue(flagValues, name, ofsl::ofstd::TextStorage("true"));
          }
          continue;
        }
        if (spec->type == FlagType::Boolean) {
          if (hasEq) {
            ofsl::ofstd::TextStorage encoded;
            if (!encodeTypedFlagValue(FlagType::Boolean, arg.substr(eqPos + 1U), encoded)) {
              innerStatus = OFSN_TEXT_UTILS_ERR_INVALID_ARGS;
              return;
            }
            setFlagValue(flagValues, spec->name, std::move(encoded));
          } else {
            setFlagValue(flagValues, spec->name, ofsl::ofstd::TextStorage("true"));
          }
        } else {
          ofsl::ofstd::TextStorage rawVal;
          if (hasEq) {
            rawVal = arg.substr(eqPos + 1U);
          } else {
            if (i + 1U >= argList.size()) {
              innerStatus = OFSN_TEXT_UTILS_ERR_INVALID_ARGS;
              return;
            }
            rawVal = argList[++i];
          }
          ofsl::ofstd::TextStorage encoded;
          if (!encodeTypedFlagValue(spec->type, rawVal, encoded)) {
            innerStatus = OFSN_TEXT_UTILS_ERR_INVALID_ARGS;
            return;
          }
          setFlagValue(flagValues, spec->name, std::move(encoded));
        }
        continue;
      }

      if (arg.size() >= 2U && arg[0] == '-' && arg[1] != '-') {
        for (std::size_t j = 1U; j < arg.size(); ++j) {
          const char sh = arg[j];
          const FlagSpec* spec = findSpecByShort(specs, sh);
          if (spec == nullptr) {
            if (hasExplicitSchema) {
              ofsl::ofstd::TextStorage unk("-");
              unk.push_back(sh);
              result.unknown.push_back(std::move(unk));
            } else {
              ofsl::ofstd::TextStorage keyName(1U, sh);
              setFlagValue(flagValues, keyName, ofsl::ofstd::TextStorage("true"));
            }
            continue;
          }
          if (spec->type == FlagType::Boolean) {
            setFlagValue(flagValues, spec->name, ofsl::ofstd::TextStorage("true"));
          } else {
            ofsl::ofstd::TextStorage rawVal;
            if (j + 1U < arg.size()) {
              rawVal = arg.substr(j + 1U);
              j = arg.size();
            } else {
              if (i + 1U >= argList.size()) {
                innerStatus = OFSN_TEXT_UTILS_ERR_INVALID_ARGS;
                return;
              }
              rawVal = argList[++i];
            }
            ofsl::ofstd::TextStorage encoded;
            if (!encodeTypedFlagValue(spec->type, rawVal, encoded)) {
              innerStatus = OFSN_TEXT_UTILS_ERR_INVALID_ARGS;
              return;
            }
            setFlagValue(flagValues, spec->name, std::move(encoded));
          }
        }
        continue;
      }

      result.positionals.push_back(arg);
    }

    std::sort(flagValues.begin(), flagValues.end(),
        [](const FlagValue& a, const FlagValue& b) noexcept {
          const std::size_t common = a.name.size() < b.name.size() ? a.name.size() : b.name.size();
          const int cmp = common == 0U ? 0 : std::memcmp(a.name.data(), b.name.data(), common);
          return cmp != 0 ? (cmp < 0) : (a.name.size() < b.name.size());
        });

    result.flagsJson.push_back('{');
    for (std::size_t idx = 0U; idx < flagValues.size(); ++idx) {
      if (idx != 0U) result.flagsJson.push_back(',');
      appendJsonEscapedString(result.flagsJson, flagValues[idx].name);
      result.flagsJson.push_back(':');
      result.flagsJson += flagValues[idx].rawJson;
    }
    result.flagsJson.push_back('}');

    innerStatus = generatedCanonicalEncodeParsedArgsResult(result, output, capacity, requiredLength);
  });
  return exStatus != OFSN_OK ? exStatus : innerStatus;
}

}  // namespace ofsl::text_utils
