// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2c-ofstd-db-compression-split
#ifndef OPENFSN_OFSL_CPP_CORE_COLLECTIONS_COLLECTIONS_JSON_HPP_
#define OPENFSN_OFSL_CPP_CORE_COLLECTIONS_COLLECTIONS_JSON_HPP_

// WHY：通用 RFC 8259 JSON 校验、规范化与格式化复用 OFSTD UTF-8 与 Canonical JSON 编码底座；
// 解析、渲染与销毁全部采用堆上显式工作栈迭代实现，确保 Native 与 Emscripten 64KB WASM 栈下均为 O(1) 调用栈消耗。

#include "../ofstd/ofstd_canonical_json.h"
#include "../ofstd/ofstd_utf8.h"

#include <algorithm>
#include <charconv>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <limits>
#include <utility>

namespace ofsl::collections::json_detail {

// 硬上限保护单次输入/输出缓冲与容器嵌套深度，防止恶意载荷或缩进膨胀 DoS。
inline constexpr std::uint32_t kHardMaxDepth = 256U;
inline constexpr std::uint64_t kHardMaxBytes = 16U * 1024U * 1024U;
inline constexpr std::uint8_t kMaxIndentSpaces = 8U;

enum class JsonErrorKind : std::uint8_t {
  none,
  syntax,
  limit,
};

using TextBuffer = decltype(ofstd::CanonicalJsonValue::stringValue);
using ValueArray = decltype(ofstd::CanonicalJsonValue::elements);
using MemberArray = decltype(ofstd::CanonicalJsonValue::members);

// 零拷贝只读字节视图，用于在不做堆拷贝的前提下先校验预算与 UTF-8。
struct ByteSpan final {
  const std::uint8_t* ptr = nullptr;
  std::size_t len = 0;

  std::size_t size() const noexcept { return len; }
  std::uint8_t operator[](std::size_t index) const noexcept { return ptr[index]; }
};

// 迭代拆空 CanonicalJsonValue 子树，避免深层嵌套在作用域退出或异常展开时触发默认递归析构栈溢出。
inline void destroyIteratively(ofstd::CanonicalJsonValue& root) noexcept {
  ValueArray pending;
  auto drain = [&](ofstd::CanonicalJsonValue& node) noexcept {
    try {
      for (auto& element : node.elements) pending.push_back(std::move(element));
      node.elements.clear();
      for (auto& member : node.members) pending.push_back(std::move(member.second));
      node.members.clear();
    } catch (...) {
      // 仅在极端 OOM 情况下退化，外层已限制深度 <= 256 保持有界。
    }
  };
  drain(root);
  while (!pending.empty()) {
    auto current = std::move(pending.back());
    pending.pop_back();
    drain(current);
  }
}

struct IterativeValueGuard final {
  ofstd::CanonicalJsonValue value;

  IterativeValueGuard() = default;
  IterativeValueGuard(IterativeValueGuard&&) noexcept = default;
  IterativeValueGuard& operator=(IterativeValueGuard&&) noexcept = default;
  IterativeValueGuard(const IterativeValueGuard&) = delete;
  IterativeValueGuard& operator=(const IterativeValueGuard&) = delete;

  ~IterativeValueGuard() noexcept {
    destroyIteratively(value);
  }
};

struct JsonParseOutcome final {
  JsonErrorKind error = JsonErrorKind::none;
  IterativeValueGuard guard;
  std::uint64_t nodes = 0;  // 成功时精确计数；limit 时表示已消耗额度，syntax 时仅反映解析进度。
};

inline void validateJsonDepthAndByteBudget(std::uint32_t maxDepth,
                                           std::uint64_t maxBytes) {
  if (maxDepth == 0 || maxDepth > kHardMaxDepth
      || maxBytes == 0 || maxBytes > kHardMaxBytes) {
    throw std::invalid_argument("JSON budget parameter out of range");
  }
}

inline void validateJsonBudget(std::uint32_t maxDepth,
                               std::uint64_t maxNodes,
                               std::uint64_t maxBytes) {
  validateJsonDepthAndByteBudget(maxDepth, maxBytes);
  if (maxNodes == 0) throw std::invalid_argument("JSON budget parameter out of range");
}

class Rfc8259Parser final {
public:
  Rfc8259Parser(const std::uint8_t* data,
                std::size_t size,
                std::uint32_t maxDepth,
                std::uint64_t maxNodes,
                std::uint64_t maxStringBytes)
      : text_(size == 0 ? "" : reinterpret_cast<const char*>(data), size),
        maxDepth_(maxDepth),
        maxNodes_(maxNodes),
        maxStringBytes_(maxStringBytes) {}

  JsonParseOutcome parse() {
    struct ParseFrame final {
      bool isObject = false;
      bool hasPendingKey = false;
      TextBuffer pendingKey;
      ofstd::CanonicalJsonValue container;
    };

    struct FrameStackGuard final {
      std::vector<ParseFrame> frames;

      FrameStackGuard() = default;
      FrameStackGuard(const FrameStackGuard&) = delete;
      FrameStackGuard& operator=(const FrameStackGuard&) = delete;

      ~FrameStackGuard() noexcept {
        for (auto it = frames.rbegin(); it != frames.rend(); ++it) {
          destroyIteratively(it->container);
        }
      }
    } stackGuard;

    auto& frames = stackGuard.frames;
    bool expectingValue = true;
    IterativeValueGuard completed;

    while (true) {
      if (expectingValue) {
        skipWhitespace();
        if (frames.size() > maxDepth_ || nodes_ >= maxNodes_) {
          return {JsonErrorKind::limit, {}};
        }
        ++nodes_;
        if (!hasRemaining()) return {JsonErrorKind::syntax, {}};

        const char ch = peek();
        if (ch == '[') {
          ++position_;
          skipWhitespace();
          if (peek() == ']') {
            ++position_;
            completed.value = ofstd::CanonicalJsonValue::array({});
            expectingValue = false;
            continue;
          }
          ParseFrame frame;
          frame.isObject = false;
          frame.container = ofstd::CanonicalJsonValue::array({});
          frames.push_back(std::move(frame));
          continue;
        }
        if (ch == '{') {
          ++position_;
          skipWhitespace();
          if (peek() == '}') {
            ++position_;
            completed.value = ofstd::CanonicalJsonValue::object({});
            expectingValue = false;
            continue;
          }
          TextBuffer key;
          const auto keyError = parseString(&key);
          if (keyError != JsonErrorKind::none) return {keyError, {}};
          skipWhitespace();
          if (peek() != ':') return {JsonErrorKind::syntax, {}};
          ++position_;
          ParseFrame frame;
          frame.isObject = true;
          frame.hasPendingKey = true;
          frame.pendingKey = std::move(key);
          frame.container = ofstd::CanonicalJsonValue::object({});
          frames.push_back(std::move(frame));
          continue;
        }

        const auto scalarError = parseScalar(&completed.value);
        if (scalarError != JsonErrorKind::none) return {scalarError, {}};
        expectingValue = false;
      } else {
        if (frames.empty()) {
          skipWhitespace();
          if (position_ != text_.size()) return {JsonErrorKind::syntax, {}};
          JsonParseOutcome outcome;
          outcome.error = JsonErrorKind::none;
          outcome.guard.value = std::move(completed.value);
          return outcome;
        }

        auto& top = frames.back();
        if (top.isObject) {
          if (!top.hasPendingKey) return {JsonErrorKind::syntax, {}};
          top.container.members.emplace_back(std::move(top.pendingKey), std::move(completed.value));
          top.hasPendingKey = false;
        } else {
          top.container.elements.push_back(std::move(completed.value));
        }

        skipWhitespace();
        if (top.isObject) {
          if (peek() == ',') {
            ++position_;
            skipWhitespace();
            TextBuffer key;
            const auto keyError = parseString(&key);
            if (keyError != JsonErrorKind::none) return {keyError, {}};
            skipWhitespace();
            if (peek() != ':') return {JsonErrorKind::syntax, {}};
            ++position_;
            top.pendingKey = std::move(key);
            top.hasPendingKey = true;
            expectingValue = true;
            continue;
          }
          if (peek() == '}') {
            ++position_;
            auto& members = top.container.members;
            // 统一按 UTF-8 字节序排序并严格拒绝重复对象键，避免跨宿主覆盖歧义。
            std::sort(members.begin(), members.end(),
                      [](const auto& left, const auto& right) {
                        return ofstd::canonical_json_detail::lessUtf8(left.first, right.first);
                      });
            for (std::size_t index = 1; index < members.size(); ++index) {
              if (members[index - 1].first == members[index].first) {
                return {JsonErrorKind::syntax, {}};
              }
            }
            completed.value = std::move(top.container);
            frames.pop_back();
            continue;
          }
          return {JsonErrorKind::syntax, {}};
        } else {
          if (peek() == ',') {
            ++position_;
            expectingValue = true;
            continue;
          }
          if (peek() == ']') {
            ++position_;
            completed.value = std::move(top.container);
            frames.pop_back();
            continue;
          }
          return {JsonErrorKind::syntax, {}};
        }
      }
    }
  }

  std::uint64_t nodeCount() const noexcept { return nodes_; }

private:
  static bool isWhitespace(char ch) noexcept {
    return ch == ' ' || ch == '\t' || ch == '\n' || ch == '\r';
  }

  void skipWhitespace() noexcept {
    while (position_ < text_.size() && isWhitespace(text_[position_])) ++position_;
  }

  bool hasRemaining() const noexcept { return position_ < text_.size(); }

  char peek() const noexcept { return position_ < text_.size() ? text_[position_] : '\0'; }

  bool consumeLiteral(std::string_view literal) noexcept {
    if (text_.size() - position_ < literal.size()
        || text_.substr(position_, literal.size()) != literal) {
      return false;
    }
    position_ += literal.size();
    return true;
  }

  static bool parseHex4(std::string_view text, std::size_t offset, std::uint32_t* outValue) noexcept {
    if (offset + 4 > text.size()) return false;
    std::uint32_t value = 0;
    for (std::size_t index = 0; index < 4; ++index) {
      const char ch = text[offset + index];
      std::uint32_t nibble = 0;
      if (ch >= '0' && ch <= '9') nibble = static_cast<std::uint32_t>(ch - '0');
      else if (ch >= 'a' && ch <= 'f') nibble = static_cast<std::uint32_t>(ch - 'a' + 10);
      else if (ch >= 'A' && ch <= 'F') nibble = static_cast<std::uint32_t>(ch - 'A' + 10);
      else return false;
      value = (value << 4U) | nibble;
    }
    *outValue = value;
    return true;
  }

  bool appendUtf8CodePoint(TextBuffer& output, std::uint32_t codePoint) const {
    if (codePoint == 0 || codePoint > 0x10FFFFU
        || (codePoint >= 0xD800U && codePoint <= 0xDFFFU)) {
      return false;
    }
    char encoded[4]{};
    std::size_t width = 0;
    if (codePoint <= 0x7FU) {
      encoded[0] = static_cast<char>(codePoint);
      width = 1;
    } else if (codePoint <= 0x7FFU) {
      encoded[0] = static_cast<char>(0xC0U | (codePoint >> 6U));
      encoded[1] = static_cast<char>(0x80U | (codePoint & 0x3FU));
      width = 2;
    } else if (codePoint <= 0xFFFFU) {
      encoded[0] = static_cast<char>(0xE0U | (codePoint >> 12U));
      encoded[1] = static_cast<char>(0x80U | ((codePoint >> 6U) & 0x3FU));
      encoded[2] = static_cast<char>(0x80U | (codePoint & 0x3FU));
      width = 3;
    } else {
      encoded[0] = static_cast<char>(0xF0U | (codePoint >> 18U));
      encoded[1] = static_cast<char>(0x80U | ((codePoint >> 12U) & 0x3FU));
      encoded[2] = static_cast<char>(0x80U | ((codePoint >> 6U) & 0x3FU));
      encoded[3] = static_cast<char>(0x80U | (codePoint & 0x3FU));
      width = 4;
    }
    if (output.size() + width > maxStringBytes_) return false;
    output.append(encoded, width);
    return true;
  }

  JsonErrorKind parseString(TextBuffer* outValue) {
    if (peek() != '"') return JsonErrorKind::syntax;
    ++position_;
    TextBuffer decoded;
    while (hasRemaining()) {
      const auto byte = static_cast<unsigned char>(text_[position_++]);
      if (byte == '"') {
        *outValue = std::move(decoded);
        return JsonErrorKind::none;
      }
      if (byte < 0x20U) return JsonErrorKind::syntax;
      if (byte != '\\') {
        if (decoded.size() >= maxStringBytes_) return JsonErrorKind::limit;
        decoded.push_back(static_cast<char>(byte));
        continue;
      }
      if (!hasRemaining()) return JsonErrorKind::syntax;
      const char escaped = text_[position_++];
      char mapped = '\0';
      switch (escaped) {
        case '"': mapped = '"'; break;
        case '\\': mapped = '\\'; break;
        case '/': mapped = '/'; break;
        case 'b': mapped = '\b'; break;
        case 'f': mapped = '\f'; break;
        case 'n': mapped = '\n'; break;
        case 'r': mapped = '\r'; break;
        case 't': mapped = '\t'; break;
        case 'u': {
          std::uint32_t first = 0;
          if (!parseHex4(text_, position_, &first)) return JsonErrorKind::syntax;
          position_ += 4;
          if (first >= 0xDC00U && first <= 0xDFFFU) return JsonErrorKind::syntax;
          std::uint32_t codePoint = first;
          if (first >= 0xD800U && first <= 0xDBFFU) {
            if (position_ + 6 > text_.size()
                || text_[position_] != '\\' || text_[position_ + 1] != 'u') {
              return JsonErrorKind::syntax;
            }
            std::uint32_t second = 0;
            if (!parseHex4(text_, position_ + 2, &second)
                || second < 0xDC00U || second > 0xDFFFU) {
              return JsonErrorKind::syntax;
            }
            position_ += 6;
            codePoint = 0x10000U + ((first - 0xD800U) << 10U) + (second - 0xDC00U);
          }
          // 统一拒绝 NUL 字符，确保规范化产物与 OFSL Canonical JSON 校验器完全兼容。
          if (codePoint == 0) return JsonErrorKind::syntax;
          if (!appendUtf8CodePoint(decoded, codePoint)) return JsonErrorKind::limit;
          continue;
        }
        default:
          return JsonErrorKind::syntax;
      }
      if (decoded.size() >= maxStringBytes_) return JsonErrorKind::limit;
      decoded.push_back(mapped);
    }
    return JsonErrorKind::syntax;
  }

  JsonErrorKind parseNumber(ofstd::CanonicalJsonValue* outValue) {
    const auto start = position_;
    if (peek() == '-') ++position_;
    if (!hasRemaining()) return JsonErrorKind::syntax;
    if (peek() == '0') {
      ++position_;
      if (hasRemaining() && peek() >= '0' && peek() <= '9') return JsonErrorKind::syntax;
    } else if (peek() >= '1' && peek() <= '9') {
      ++position_;
      while (hasRemaining() && peek() >= '0' && peek() <= '9') ++position_;
    } else {
      return JsonErrorKind::syntax;
    }
    if (hasRemaining() && peek() == '.') {
      ++position_;
      const auto fracStart = position_;
      while (hasRemaining() && peek() >= '0' && peek() <= '9') ++position_;
      if (position_ == fracStart) return JsonErrorKind::syntax;
    }
    if (hasRemaining() && (peek() == 'e' || peek() == 'E')) {
      ++position_;
      if (hasRemaining() && (peek() == '+' || peek() == '-')) ++position_;
      const auto expStart = position_;
      while (hasRemaining() && peek() >= '0' && peek() <= '9') ++position_;
      if (position_ == expStart) return JsonErrorKind::syntax;
    }
    const auto token = text_.substr(start, position_ - start);
    double value = 0;
    const auto parsed = std::from_chars(
        token.data(), token.data() + token.size(), value, std::chars_format::general);
    if (parsed.ec != std::errc{} || parsed.ptr != token.data() + token.size()
        || !std::isfinite(value)) {
      return JsonErrorKind::syntax;
    }
    if (value == 0.0) value = 0.0;
    // 与 OFSL ofstd_canonical_json.h json_value 安全数值子集严格对齐：拒绝绝对值超过 2^53-1 的整值浮点，
    // 保证 jsonCanonicalize 产物 100% 通过 decodeCanonicalJsonValue 且跨 JS/C++ 无损一致。
    if (std::trunc(value) == value
        && std::fabs(value) > static_cast<double>(ofstd::kMaxSafeJsonInteger)) {
      return JsonErrorKind::syntax;
    }
    *outValue = ofstd::CanonicalJsonValue::number(value);
    return JsonErrorKind::none;
  }

  JsonErrorKind parseScalar(ofstd::CanonicalJsonValue* outValue) {
    switch (peek()) {
      case 'n':
        if (!consumeLiteral("null")) return JsonErrorKind::syntax;
        *outValue = {};
        return JsonErrorKind::none;
      case 't':
        if (!consumeLiteral("true")) return JsonErrorKind::syntax;
        *outValue = ofstd::CanonicalJsonValue::boolean(true);
        return JsonErrorKind::none;
      case 'f':
        if (!consumeLiteral("false")) return JsonErrorKind::syntax;
        *outValue = ofstd::CanonicalJsonValue::boolean(false);
        return JsonErrorKind::none;
      case '"': {
        TextBuffer text;
        const auto error = parseString(&text);
        if (error != JsonErrorKind::none) return error;
        *outValue = ofstd::CanonicalJsonValue::string(std::move(text));
        return JsonErrorKind::none;
      }
      default:
        return parseNumber(outValue);
    }
  }

  std::string_view text_;
  std::uint32_t maxDepth_;
  std::uint64_t maxNodes_;
  std::uint64_t maxStringBytes_;
  std::size_t position_ = 0;
  std::uint64_t nodes_ = 0;
};

// 以调用方给定的剩余预算在唯一 RFC 8259 parser 中解析；零节点预算表示已耗尽。
inline JsonParseOutcome parseRfc8259JsonView(const std::uint8_t* input,
                                             std::uint64_t inputLength,
                                             std::uint32_t maxDepth,
                                             std::uint64_t maxNodes,
                                             std::uint64_t maxBytes) {
  validateJsonDepthAndByteBudget(maxDepth, maxBytes);
  if (inputLength > maxBytes) return {JsonErrorKind::limit, {}, 0};
  if (inputLength != 0 && input == nullptr) return {JsonErrorKind::syntax, {}, 0};
  if (maxNodes == 0) return {JsonErrorKind::limit, {}, 0};

  const auto boundedLength = static_cast<std::size_t>(inputLength);
  try {
    ofstd::validateUtf8(ByteSpan{input, boundedLength}, true);
  } catch (const std::invalid_argument&) {
    return {JsonErrorKind::syntax, {}, 0};
  }

  Rfc8259Parser parser(input, boundedLength, maxDepth, maxNodes, maxBytes);
  auto outcome = parser.parse();
  outcome.nodes = parser.nodeCount();
  return outcome;
}

inline bool appendChecked(TextBuffer& output, std::string_view chunk, std::uint64_t maxBytes) {
  if (chunk.size() > maxBytes || output.size() > maxBytes - chunk.size()) return false;
  output.append(chunk.data(), chunk.size());
  return true;
}

inline bool appendIndent(TextBuffer& output,
                         std::uint32_t depth,
                         std::uint8_t indentSpaces,
                         std::uint64_t maxBytes) {
  const auto count = static_cast<std::uint64_t>(depth) * static_cast<std::uint64_t>(indentSpaces);
  if (count > maxBytes || output.size() > maxBytes - count) return false;
  output.append(static_cast<std::size_t>(count), ' ');
  return true;
}

// 迭代渲染格式化 JSON，保证 Native 与 Emscripten 64KB WASM 栈下调用栈为 O(1)。
inline bool renderFormattedValue(const ofstd::CanonicalJsonValue& root,
                                 std::uint8_t indentSpaces,
                                 std::uint64_t maxBytes,
                                 TextBuffer& output) {
  struct RenderFrame final {
    const ofstd::CanonicalJsonValue* node = nullptr;
    std::size_t index = 0;
    std::uint32_t depth = 0;
    bool opened = false;
  };

  std::vector<RenderFrame> stack;
  stack.push_back({&root, 0, 0, false});

  while (!stack.empty()) {
    auto& frame = stack.back();
    const auto& value = *frame.node;
    switch (value.kind) {
      case ofstd::CanonicalJsonValue::Kind::null_value:
        if (!appendChecked(output, "null", maxBytes)) return false;
        stack.pop_back();
        break;
      case ofstd::CanonicalJsonValue::Kind::boolean:
        if (!appendChecked(output, value.booleanValue ? "true" : "false", maxBytes)) return false;
        stack.pop_back();
        break;
      case ofstd::CanonicalJsonValue::Kind::number:
        if (!appendChecked(output, ofstd::CanonicalJsonValidator::formatNumber(value.numberValue), maxBytes)) {
          return false;
        }
        stack.pop_back();
        break;
      case ofstd::CanonicalJsonValue::Kind::string:
        if (!appendChecked(output, ofstd::canonical_json_detail::quote(value.stringValue), maxBytes)) return false;
        stack.pop_back();
        break;
      case ofstd::CanonicalJsonValue::Kind::array: {
        if (value.elements.empty()) {
          if (!appendChecked(output, "[]", maxBytes)) return false;
          stack.pop_back();
          break;
        }
        if (!frame.opened) {
          if (!appendChecked(output, "[", maxBytes)) return false;
          frame.opened = true;
        }
        if (frame.index < value.elements.size()) {
          const auto childIndex = frame.index++;
          const auto childDepth = frame.depth + 1;
          const auto* child = &value.elements[childIndex];
          if (childIndex != 0 && !appendChecked(output, ",", maxBytes)) return false;
          if (indentSpaces != 0) {
            if (!appendChecked(output, "\n", maxBytes)
                || !appendIndent(output, childDepth, indentSpaces, maxBytes)) {
              return false;
            }
          }
          stack.push_back({child, 0, childDepth, false});
        } else {
          if (indentSpaces != 0) {
            if (!appendChecked(output, "\n", maxBytes)
                || !appendIndent(output, frame.depth, indentSpaces, maxBytes)) {
              return false;
            }
          }
          if (!appendChecked(output, "]", maxBytes)) return false;
          stack.pop_back();
        }
        break;
      }
      case ofstd::CanonicalJsonValue::Kind::object: {
        if (value.members.empty()) {
          if (!appendChecked(output, "{}", maxBytes)) return false;
          stack.pop_back();
          break;
        }
        if (!frame.opened) {
          if (!appendChecked(output, "{", maxBytes)) return false;
          frame.opened = true;
        }
        if (frame.index < value.members.size()) {
          const auto childIndex = frame.index++;
          const auto childDepth = frame.depth + 1;
          const auto& member = value.members[childIndex];
          if (childIndex != 0 && !appendChecked(output, ",", maxBytes)) return false;
          if (indentSpaces != 0) {
            if (!appendChecked(output, "\n", maxBytes)
                || !appendIndent(output, childDepth, indentSpaces, maxBytes)) {
              return false;
            }
          }
          if (!appendChecked(output, ofstd::canonical_json_detail::quote(member.first), maxBytes)
              || !appendChecked(output, indentSpaces != 0 ? ": " : ":", maxBytes)) {
            return false;
          }
          stack.push_back({&member.second, 0, childDepth, false});
        } else {
          if (indentSpaces != 0) {
            if (!appendChecked(output, "\n", maxBytes)
                || !appendIndent(output, frame.depth, indentSpaces, maxBytes)) {
              return false;
            }
          }
          if (!appendChecked(output, "}", maxBytes)) return false;
          stack.pop_back();
        }
        break;
      }
      default:
        return false;
    }
  }
  return true;
}

inline bool validateRfc8259JsonView(const std::uint8_t* input,
                                    std::uint64_t inputLength,
                                    std::uint32_t maxDepth,
                                    std::uint64_t maxNodes,
                                    std::uint64_t maxBytes) {
  validateJsonBudget(maxDepth, maxNodes, maxBytes);
  // 合法预算下，载荷超 maxBytes / maxDepth / maxNodes 与语法非法统一返回 false，且先判长度避免堆分配。
  return parseRfc8259JsonView(input, inputLength, maxDepth, maxNodes, maxBytes).error
      == JsonErrorKind::none;
}

template <typename BytesContainer>
inline BytesContainer formatRfc8259JsonView(const std::uint8_t* input,
                                            std::uint64_t inputLength,
                                            std::uint8_t indentSpaces,
                                            std::uint32_t maxDepth,
                                            std::uint64_t maxNodes,
                                            std::uint64_t maxBytes) {
  validateJsonBudget(maxDepth, maxNodes, maxBytes);
  if (indentSpaces > kMaxIndentSpaces) {
    throw std::invalid_argument("JSON indentSpaces exceeds supported range");
  }
  // 统一载荷超限语义：输入超 maxBytes / 超深度 / 超节点 / 输出膨胀超 maxBytes 均抛 bad_alloc 映射 RESOURCE_EXHAUSTED。
  const auto outcome = parseRfc8259JsonView(input, inputLength, maxDepth, maxNodes, maxBytes);
  if (outcome.error == JsonErrorKind::limit) throw std::bad_alloc();
  if (outcome.error != JsonErrorKind::none) {
    throw std::invalid_argument("invalid RFC 8259 JSON payload");
  }
  TextBuffer rendered;
  if (!renderFormattedValue(outcome.guard.value, indentSpaces, maxBytes, rendered)) {
    throw std::bad_alloc();
  }
  return BytesContainer(rendered.begin(), rendered.end());
}

}  // namespace ofsl::collections::json_detail

namespace ofsl::json {
namespace json_detail = ::ofsl::collections::json_detail;
}  // namespace ofsl::json

#endif
