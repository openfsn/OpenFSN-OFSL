// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2c-ofstd-db-compression-split
// WHY：实现 RFC 6901 JSON Pointer 与 RFC 6902 JSON Patch，复用既有迭代式 CanonicalJsonValue 与 Rfc8259Parser，
// 全程无递归、无额外第三方依赖，确保 Native 与 Emscripten 64KB WASM 栈安全。

#include "json_core.h"
#include "collections_json.hpp"
#include "../ofstd/ofstd_storage.h"
#include "../../runtime/ofsn_exception_status.h"
#include "../../runtime/ofsn_utf8.h"

#include <algorithm>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <limits>
#include <utility>

namespace ofsl::json {
namespace {

constexpr std::uint32_t kPatchHardMaxDepth = 64U;
constexpr std::uint64_t kPatchHardMaxNodes = 65536ULL;
constexpr std::uint64_t kPatchHardMaxBytes = 4ULL * 1024ULL * 1024ULL;

using TextBuffer = json_detail::TextBuffer;
using TokenStorage = ofstd::ValueStorage<TextBuffer>;
using JsonValue = ofstd::CanonicalJsonValue;

enum class ArrayTokenKind : std::uint8_t {
  invalid,
  dash,
  index,
};

bool lessUtf8Text(const TextBuffer& left, const TextBuffer& right) noexcept {
  return std::lexicographical_compare(
      left.begin(), left.end(), right.begin(), right.end(),
      [](char lhs, char rhs) {
        return static_cast<unsigned char>(lhs) < static_cast<unsigned char>(rhs);
      });
}

bool textEqualsLiteral(const TextBuffer& value, const char* literal) noexcept {
  const std::size_t literalLen = std::strlen(literal);
  return value.size() == literalLen && std::memcmp(value.data(), literal, literalLen) == 0;
}

ofsn_status_t validateBudgetParameters(std::uint32_t maxDepth,
                                       std::uint64_t maxNodes,
                                       std::uint64_t maxBytes) noexcept {
  if (maxDepth == 0 || maxDepth > kPatchHardMaxDepth
      || maxNodes == 0 || maxNodes > kPatchHardMaxNodes
      || maxBytes == 0 || maxBytes > kPatchHardMaxBytes) {
    return OFSN_ERR_INVALID_ARG;
  }
  return OFSN_OK;
}

bool isValidUtf8NoNul(const std::uint8_t* data, std::uint64_t length) noexcept {
  if (data == nullptr) return length == 0;
  if (length > static_cast<std::uint64_t>(std::numeric_limits<std::size_t>::max())) {
    return false;
  }
  if (length != 0 && std::memchr(data, 0, static_cast<std::size_t>(length)) != nullptr) {
    return false;
  }
  return ofsl::runtime::is_valid_utf8(data, length);
}

ofsn_status_t writeOutputBytes(const TextBuffer& bytes,
                               std::uint8_t* outBuf,
                               std::uint64_t outCap,
                               std::uint64_t* outLen) noexcept {
  if (outLen == nullptr) return OFSN_ERR_NULL_PTR;
  if (outBuf == nullptr && outCap != 0) return OFSN_ERR_NULL_PTR;
  *outLen = static_cast<std::uint64_t>(bytes.size());
  if (outBuf == nullptr && outCap == 0) return OFSN_OK;
  if (outCap < bytes.size()) return OFSN_ERR_BUFFER_TOO_SMALL;
  if (!bytes.empty()) std::memcpy(outBuf, bytes.data(), bytes.size());
  return OFSN_OK;
}

ofsn_status_t parseJsonDocument(const std::uint8_t* input,
                                std::uint64_t inputLength,
                                std::uint32_t maxDepth,
                                std::uint64_t maxNodes,
                                std::uint64_t maxBytes,
                                json_detail::IterativeValueGuard& outGuard) {
  if (input == nullptr && inputLength != 0) return OFSN_ERR_NULL_PTR;
  if (inputLength > maxBytes) return OFSN_ERR_RESOURCE_EXHAUSTED;
  if (!isValidUtf8NoNul(input, inputLength)) return OFSN_ERR_INVALID_ARG;

  json_detail::Rfc8259Parser parser(
      input, static_cast<std::size_t>(inputLength), maxDepth, maxNodes, maxBytes);
  auto outcome = parser.parse();
  if (outcome.error == json_detail::JsonErrorKind::limit) return OFSN_ERR_RESOURCE_EXHAUSTED;
  if (outcome.error != json_detail::JsonErrorKind::none) return OFSN_ERR_INVALID_ARG;
  outGuard = std::move(outcome.guard);
  return OFSN_OK;
}

bool parseJsonPointer(const char* pointer,
                      std::uint64_t pointerLength,
                      TokenStorage& outTokens) {
  outTokens.clear();
  if (pointerLength == 0) return true;
  if (pointer == nullptr) return false;
  const auto len = static_cast<std::size_t>(pointerLength);
  if (pointer[0] != '/') return false;

  TextBuffer current;
  for (std::size_t i = 1; i <= len; ++i) {
    if (i == len || pointer[i] == '/') {
      outTokens.push_back(std::move(current));
      current.clear();
      continue;
    }
    const char ch = pointer[i];
    if (ch == '~') {
      if (i + 1 >= len) return false;
      const char next = pointer[++i];
      if (next == '0') current.push_back('~');
      else if (next == '1') current.push_back('/');
      else return false;
    } else {
      current.push_back(ch);
    }
  }
  return true;
}

ArrayTokenKind parseArrayIndexToken(const TextBuffer& token, std::size_t* outIndex) noexcept {
  if (token.empty()) return ArrayTokenKind::invalid;
  if (token.size() == 1 && token[0] == '-') return ArrayTokenKind::dash;
  if (token[0] == '0') {
    if (token.size() != 1) return ArrayTokenKind::invalid;
    *outIndex = 0;
    return ArrayTokenKind::index;
  }
  std::size_t value = 0;
  for (std::size_t i = 0; i < token.size(); ++i) {
    const char ch = token[i];
    if (ch < '0' || ch > '9') return ArrayTokenKind::invalid;
    const auto digit = static_cast<std::size_t>(ch - '0');
    if (value > (std::numeric_limits<std::size_t>::max() - digit) / 10) {
      return ArrayTokenKind::invalid;
    }
    value = value * 10 + digit;
  }
  *outIndex = value;
  return ArrayTokenKind::index;
}

const JsonValue* findObjectMemberConst(const JsonValue& objectNode,
                                       const TextBuffer& key) noexcept {
  const auto& members = objectNode.members;
  const auto it = std::lower_bound(
      members.begin(), members.end(), key,
      [](const auto& member, const TextBuffer& targetKey) {
        return lessUtf8Text(member.first, targetKey);
      });
  if (it == members.end() || it->first != key) return nullptr;
  return &it->second;
}

const JsonValue* findObjectMemberLiteral(const JsonValue& objectNode,
                                         const char* literal) {
  TextBuffer key(literal);
  return findObjectMemberConst(objectNode, key);
}

const JsonValue* resolvePointerConst(const JsonValue& root,
                                     const TokenStorage& tokens) noexcept {
  const auto* current = &root;
  for (const auto& token : tokens) {
    if (current->kind == JsonValue::Kind::object) {
      current = findObjectMemberConst(*current, token);
      if (current == nullptr) return nullptr;
    } else if (current->kind == JsonValue::Kind::array) {
      std::size_t idx = 0;
      if (parseArrayIndexToken(token, &idx) != ArrayTokenKind::index
          || idx >= current->elements.size()) {
        return nullptr;
      }
      current = &current->elements[idx];
    } else {
      return nullptr;
    }
  }
  return current;
}

JsonValue* resolveParentMutable(JsonValue& root, const TokenStorage& tokens) noexcept {
  if (tokens.empty()) return nullptr;
  auto* current = &root;
  for (std::size_t i = 0; i + 1 < tokens.size(); ++i) {
    const auto& token = tokens[i];
    if (current->kind == JsonValue::Kind::object) {
      auto& members = current->members;
      auto it = std::lower_bound(
          members.begin(), members.end(), token,
          [](const auto& member, const TextBuffer& targetKey) {
            return lessUtf8Text(member.first, targetKey);
          });
      if (it == members.end() || it->first != token) return nullptr;
      current = &it->second;
    } else if (current->kind == JsonValue::Kind::array) {
      std::size_t idx = 0;
      if (parseArrayIndexToken(token, &idx) != ArrayTokenKind::index
          || idx >= current->elements.size()) {
        return nullptr;
      }
      current = &current->elements[idx];
    } else {
      return nullptr;
    }
  }
  return current;
}

// 显式栈迭代比较两个 CanonicalJsonValue 深度语义等价性，避免递归爆栈。
bool jsonValuesEqualIteratively(const JsonValue& left, const JsonValue& right) {
  struct PairFrame final {
    const JsonValue* lhs = nullptr;
    const JsonValue* rhs = nullptr;
  };
  ofstd::ValueStorage<PairFrame> stack;
  stack.push_back({&left, &right});
  while (!stack.empty()) {
    const auto frame = stack.back();
    stack.pop_back();
    const auto* lhs = frame.lhs;
    const auto* rhs = frame.rhs;
    if (lhs->kind != rhs->kind) return false;
    switch (lhs->kind) {
      case JsonValue::Kind::null_value:
        break;
      case JsonValue::Kind::boolean:
        if (lhs->booleanValue != rhs->booleanValue) return false;
        break;
      case JsonValue::Kind::signed_integer:
        if (lhs->signedValue != rhs->signedValue) return false;
        break;
      case JsonValue::Kind::unsigned_integer:
        if (lhs->unsignedValue != rhs->unsignedValue) return false;
        break;
      case JsonValue::Kind::number:
        if (lhs->numberValue != rhs->numberValue) return false;
        break;
      case JsonValue::Kind::string:
        if (lhs->stringValue != rhs->stringValue) return false;
        break;
      case JsonValue::Kind::bytes:
        if (lhs->bytesValue != rhs->bytesValue) return false;
        break;
      case JsonValue::Kind::array:
        if (lhs->elements.size() != rhs->elements.size()) return false;
        for (std::size_t i = 0; i < lhs->elements.size(); ++i) {
          stack.push_back({&lhs->elements[i], &rhs->elements[i]});
        }
        break;
      case JsonValue::Kind::object:
        if (lhs->members.size() != rhs->members.size()) return false;
        for (std::size_t i = 0; i < lhs->members.size(); ++i) {
          if (lhs->members[i].first != rhs->members[i].first) return false;
          stack.push_back({&lhs->members[i].second, &rhs->members[i].second});
        }
        break;
      default:
        return false;
    }
  }
  return true;
}

ofsn_status_t makeScalarOrEmptyContainer(const JsonValue& source,
                                         JsonValue& outValue) {
  switch (source.kind) {
    case JsonValue::Kind::null_value:
      outValue = {};
      return OFSN_OK;
    case JsonValue::Kind::boolean:
      outValue = JsonValue::boolean(source.booleanValue);
      return OFSN_OK;
    case JsonValue::Kind::signed_integer:
      outValue = JsonValue::signedInteger(source.signedValue);
      return OFSN_OK;
    case JsonValue::Kind::unsigned_integer:
      outValue = JsonValue::unsignedInteger(source.unsignedValue);
      return OFSN_OK;
    case JsonValue::Kind::number:
      outValue = JsonValue::number(source.numberValue);
      return OFSN_OK;
    case JsonValue::Kind::string:
      outValue = JsonValue::string(source.stringValue);
      return OFSN_OK;
    case JsonValue::Kind::bytes:
      outValue = JsonValue::bytes(source.bytesValue);
      return OFSN_OK;
    case JsonValue::Kind::array:
      outValue = JsonValue::emptyArray();
      return OFSN_OK;
    case JsonValue::Kind::object:
      outValue = JsonValue::emptyObject();
      return OFSN_OK;
    default:
      return OFSN_ERR_INVALID_ARG;
  }
}

bool isNonEmptyContainer(const JsonValue& value) noexcept {
  return (value.kind == JsonValue::Kind::array && !value.elements.empty())
      || (value.kind == JsonValue::Kind::object && !value.members.empty());
}

// 显式栈迭代深拷贝 CanonicalJsonValue，并在拷贝过程按硬节点上限阻断指数膨胀 DoS。
ofsn_status_t cloneJsonValueIteratively(const JsonValue& source,
                                        std::uint64_t maxNodesCeiling,
                                        json_detail::IterativeValueGuard& outGuard) {
  struct CloneFrame final {
    const JsonValue* source = nullptr;
    std::size_t nextIndex = 0;
    JsonValue target;
  };
  struct CloneStackGuard final {
    ofstd::ValueStorage<CloneFrame> frames;
    CloneStackGuard() = default;
    CloneStackGuard(const CloneStackGuard&) = delete;
    CloneStackGuard& operator=(const CloneStackGuard&) = delete;
    ~CloneStackGuard() noexcept {
      for (auto it = frames.rbegin(); it != frames.rend(); ++it) {
        json_detail::destroyIteratively(it->target);
      }
    }
  } stackGuard;

  std::uint64_t nodeCount = 1;
  if (nodeCount > maxNodesCeiling) return OFSN_ERR_RESOURCE_EXHAUSTED;

  if (!isNonEmptyContainer(source)) {
    json_detail::IterativeValueGuard leaf;
    const auto status = makeScalarOrEmptyContainer(source, leaf.value);
    if (status != OFSN_OK) return status;
    outGuard = std::move(leaf);
    return OFSN_OK;
  }

  {
    CloneFrame rootFrame;
    rootFrame.source = &source;
    rootFrame.target = source.kind == JsonValue::Kind::array
        ? JsonValue::emptyArray()
        : JsonValue::emptyObject();
    if (source.kind == JsonValue::Kind::array) {
      rootFrame.target.elements.reserve(source.elements.size());
    } else {
      rootFrame.target.members.reserve(source.members.size());
    }
    stackGuard.frames.push_back(std::move(rootFrame));
  }

  auto& frames = stackGuard.frames;
  while (!frames.empty()) {
    auto& top = frames.back();
    const bool isArray = top.source->kind == JsonValue::Kind::array;
    const std::size_t totalChildren = isArray
        ? top.source->elements.size()
        : top.source->members.size();

    if (top.nextIndex < totalChildren) {
      const std::size_t idx = top.nextIndex++;
      const JsonValue* childSrc = isArray
          ? &top.source->elements[idx]
          : &top.source->members[idx].second;
      if (++nodeCount > maxNodesCeiling) return OFSN_ERR_RESOURCE_EXHAUSTED;

      if (!isNonEmptyContainer(*childSrc)) {
        json_detail::IterativeValueGuard childLeaf;
        const auto status = makeScalarOrEmptyContainer(*childSrc, childLeaf.value);
        if (status != OFSN_OK) return status;
        if (isArray) {
          top.target.elements.push_back(std::move(childLeaf.value));
        } else {
          top.target.members.emplace_back(
              top.source->members[idx].first, std::move(childLeaf.value));
        }
      } else {
        CloneFrame childFrame;
        childFrame.source = childSrc;
        childFrame.target = childSrc->kind == JsonValue::Kind::array
            ? JsonValue::emptyArray()
            : JsonValue::emptyObject();
        if (childSrc->kind == JsonValue::Kind::array) {
          childFrame.target.elements.reserve(childSrc->elements.size());
        } else {
          childFrame.target.members.reserve(childSrc->members.size());
        }
        frames.push_back(std::move(childFrame));
      }
      continue;
    }

    json_detail::IterativeValueGuard completed;
    completed.value = std::move(top.target);
    frames.pop_back();
    if (frames.empty()) {
      outGuard = std::move(completed);
      return OFSN_OK;
    }
    auto& parent = frames.back();
    const std::size_t parentChildIdx = parent.nextIndex - 1;
    if (parent.source->kind == JsonValue::Kind::array) {
      parent.target.elements.push_back(std::move(completed.value));
    } else {
      parent.target.members.emplace_back(
          parent.source->members[parentChildIdx].first, std::move(completed.value));
    }
  }
  return OFSN_ERR_INTERNAL;
}

ofsn_status_t measureJsonTreeIteratively(const JsonValue& root,
                                         std::uint32_t maxDepth,
                                         std::uint64_t maxNodes) {
  struct MeasureFrame final {
    const JsonValue* node = nullptr;
    std::uint32_t depth = 0;
  };
  ofstd::ValueStorage<MeasureFrame> stack;
  stack.push_back({&root, 0});
  std::uint64_t nodeCount = 0;

  while (!stack.empty()) {
    const auto frame = stack.back();
    stack.pop_back();
    if (frame.depth > maxDepth) return OFSN_ERR_RESOURCE_EXHAUSTED;
    if (++nodeCount > maxNodes) return OFSN_ERR_RESOURCE_EXHAUSTED;

    if (frame.node->kind == JsonValue::Kind::array) {
      for (const auto& elem : frame.node->elements) {
        stack.push_back({&elem, frame.depth + 1});
      }
    } else if (frame.node->kind == JsonValue::Kind::object) {
      for (const auto& member : frame.node->members) {
        stack.push_back({&member.second, frame.depth + 1});
      }
    }
  }
  return OFSN_OK;
}

bool isProperPrefix(const TokenStorage& prefix, const TokenStorage& full) noexcept {
  if (prefix.size() >= full.size()) return false;
  for (std::size_t i = 0; i < prefix.size(); ++i) {
    if (prefix[i] != full[i]) return false;
  }
  return true;
}

ofsn_status_t applyAddValue(JsonValue& root,
                            const TokenStorage& tokens,
                            JsonValue&& newValue) {
  if (tokens.empty()) {
    json_detail::destroyIteratively(root);
    root = std::move(newValue);
    return OFSN_OK;
  }
  JsonValue* parent = resolveParentMutable(root, tokens);
  if (parent == nullptr) return OFSN_ERR_INVALID_ARG;
  const auto& last = tokens.back();

  if (parent->kind == JsonValue::Kind::object) {
    auto& members = parent->members;
    auto it = std::lower_bound(
        members.begin(), members.end(), last,
        [](const auto& member, const TextBuffer& key) {
          return lessUtf8Text(member.first, key);
        });
    if (it != members.end() && it->first == last) {
      json_detail::destroyIteratively(it->second);
      it->second = std::move(newValue);
    } else {
      members.emplace(it, last, std::move(newValue));
    }
    return OFSN_OK;
  }

  if (parent->kind == JsonValue::Kind::array) {
    std::size_t idx = 0;
    const auto kind = parseArrayIndexToken(last, &idx);
    if (kind == ArrayTokenKind::dash) {
      parent->elements.push_back(std::move(newValue));
      return OFSN_OK;
    }
    if (kind == ArrayTokenKind::index && idx <= parent->elements.size()) {
      parent->elements.insert(
          parent->elements.begin() + static_cast<std::ptrdiff_t>(idx),
          std::move(newValue));
      return OFSN_OK;
    }
    return OFSN_ERR_INVALID_ARG;
  }
  return OFSN_ERR_INVALID_ARG;
}

ofsn_status_t applyRemoveValue(JsonValue& root,
                               const TokenStorage& tokens,
                               json_detail::IterativeValueGuard* removedOut) noexcept {
  if (tokens.empty()) return OFSN_ERR_INVALID_ARG;
  JsonValue* parent = resolveParentMutable(root, tokens);
  if (parent == nullptr) return OFSN_ERR_INVALID_ARG;
  const auto& last = tokens.back();

  if (parent->kind == JsonValue::Kind::object) {
    auto& members = parent->members;
    auto it = std::lower_bound(
        members.begin(), members.end(), last,
        [](const auto& member, const TextBuffer& key) {
          return lessUtf8Text(member.first, key);
        });
    if (it == members.end() || it->first != last) return OFSN_ERR_INVALID_ARG;
    if (removedOut != nullptr) {
      json_detail::destroyIteratively(removedOut->value);
      removedOut->value = std::move(it->second);
    } else {
      json_detail::destroyIteratively(it->second);
    }
    members.erase(it);
    return OFSN_OK;
  }

  if (parent->kind == JsonValue::Kind::array) {
    std::size_t idx = 0;
    if (parseArrayIndexToken(last, &idx) != ArrayTokenKind::index
        || idx >= parent->elements.size()) {
      return OFSN_ERR_INVALID_ARG;
    }
    auto it = parent->elements.begin() + static_cast<std::ptrdiff_t>(idx);
    if (removedOut != nullptr) {
      json_detail::destroyIteratively(removedOut->value);
      removedOut->value = std::move(*it);
    } else {
      json_detail::destroyIteratively(*it);
    }
    parent->elements.erase(it);
    return OFSN_OK;
  }
  return OFSN_ERR_INVALID_ARG;
}

ofsn_status_t applyReplaceValue(JsonValue& root,
                                const TokenStorage& tokens,
                                JsonValue&& newValue) noexcept {
  if (tokens.empty()) {
    json_detail::destroyIteratively(root);
    root = std::move(newValue);
    return OFSN_OK;
  }
  JsonValue* parent = resolveParentMutable(root, tokens);
  if (parent == nullptr) return OFSN_ERR_INVALID_ARG;
  const auto& last = tokens.back();

  if (parent->kind == JsonValue::Kind::object) {
    auto& members = parent->members;
    auto it = std::lower_bound(
        members.begin(), members.end(), last,
        [](const auto& member, const TextBuffer& key) {
          return lessUtf8Text(member.first, key);
        });
    if (it == members.end() || it->first != last) return OFSN_ERR_INVALID_ARG;
    json_detail::destroyIteratively(it->second);
    it->second = std::move(newValue);
    return OFSN_OK;
  }

  if (parent->kind == JsonValue::Kind::array) {
    std::size_t idx = 0;
    if (parseArrayIndexToken(last, &idx) != ArrayTokenKind::index
        || idx >= parent->elements.size()) {
      return OFSN_ERR_INVALID_ARG;
    }
    json_detail::destroyIteratively(parent->elements[idx]);
    parent->elements[idx] = std::move(newValue);
    return OFSN_OK;
  }
  return OFSN_ERR_INVALID_ARG;
}

ofsn_status_t requirePatchPointer(const JsonValue& opObject,
                                  const char* fieldName,
                                  TokenStorage& outTokens) {
  const auto* field = findObjectMemberLiteral(opObject, fieldName);
  if (field == nullptr || field->kind != JsonValue::Kind::string) {
    return OFSN_ERR_INVALID_ARG;
  }
  if (!parseJsonPointer(field->stringValue.data(), field->stringValue.size(), outTokens)) {
    return OFSN_ERR_INVALID_ARG;
  }
  return OFSN_OK;
}

}  // namespace

ofsn_status_t jsonPointerGet(const std::uint8_t* document,
                             std::uint64_t document_len,
                             const char* pointer,
                             std::uint64_t pointer_len,
                             std::uint32_t max_depth,
                             std::uint64_t max_nodes,
                             std::uint64_t max_bytes,
                             std::uint8_t* out_buf,
                             std::uint64_t out_cap,
                             std::uint64_t* out_len) noexcept {
  if (out_len == nullptr) return OFSN_ERR_NULL_PTR;
  if (out_buf == nullptr && out_cap != 0) return OFSN_ERR_NULL_PTR;
  if (document == nullptr && document_len != 0) return OFSN_ERR_NULL_PTR;
  if (pointer == nullptr && pointer_len != 0) return OFSN_ERR_NULL_PTR;

  const auto budgetStatus = validateBudgetParameters(max_depth, max_nodes, max_bytes);
  if (budgetStatus != OFSN_OK) return budgetStatus;
  if (pointer_len > max_bytes) return OFSN_ERR_RESOURCE_EXHAUSTED;
  if (!isValidUtf8NoNul(reinterpret_cast<const std::uint8_t*>(pointer), pointer_len)) {
    return OFSN_ERR_INVALID_ARG;
  }

  ofsn_status_t result = OFSN_OK;
  const ofsn_status_t exStatus = ofsl::runtime::invokeWithExceptionStatus([&] {
    TokenStorage tokens;
    if (!parseJsonPointer(pointer, pointer_len, tokens)) {
      result = OFSN_ERR_INVALID_ARG;
      return;
    }

    json_detail::IterativeValueGuard docGuard;
    const auto parseStatus = parseJsonDocument(
        document, document_len, max_depth, max_nodes, max_bytes, docGuard);
    if (parseStatus != OFSN_OK) {
      result = parseStatus;
      return;
    }

    const JsonValue* target = resolvePointerConst(docGuard.value, tokens);
    if (target == nullptr) {
      result = OFSN_ERR_INVALID_ARG;
      return;
    }

    TextBuffer rendered;
    if (!json_detail::renderFormattedValue(*target, 0, max_bytes, rendered)) {
      result = OFSN_ERR_RESOURCE_EXHAUSTED;
      return;
    }
    result = writeOutputBytes(rendered, out_buf, out_cap, out_len);
  });
  return exStatus != OFSN_OK ? exStatus : result;
}

ofsn_status_t jsonPointerExists(const std::uint8_t* document,
                                std::uint64_t document_len,
                                const char* pointer,
                                std::uint64_t pointer_len,
                                std::uint32_t max_depth,
                                std::uint64_t max_nodes,
                                std::uint64_t max_bytes,
                                std::int32_t* out_value) noexcept {
  if (out_value == nullptr) return OFSN_ERR_NULL_PTR;
  if (document == nullptr && document_len != 0) return OFSN_ERR_NULL_PTR;
  if (pointer == nullptr && pointer_len != 0) return OFSN_ERR_NULL_PTR;

  const auto budgetStatus = validateBudgetParameters(max_depth, max_nodes, max_bytes);
  if (budgetStatus != OFSN_OK) return budgetStatus;
  if (pointer_len > max_bytes) return OFSN_ERR_RESOURCE_EXHAUSTED;
  if (!isValidUtf8NoNul(reinterpret_cast<const std::uint8_t*>(pointer), pointer_len)) {
    return OFSN_ERR_INVALID_ARG;
  }

  ofsn_status_t result = OFSN_OK;
  const ofsn_status_t exStatus = ofsl::runtime::invokeWithExceptionStatus([&] {
    TokenStorage tokens;
    if (!parseJsonPointer(pointer, pointer_len, tokens)) {
      result = OFSN_ERR_INVALID_ARG;
      return;
    }

    json_detail::IterativeValueGuard docGuard;
    const auto parseStatus = parseJsonDocument(
        document, document_len, max_depth, max_nodes, max_bytes, docGuard);
    if (parseStatus != OFSN_OK) {
      result = parseStatus;
      return;
    }

    const JsonValue* target = resolvePointerConst(docGuard.value, tokens);
    *out_value = target != nullptr ? 1 : 0;
  });
  return exStatus != OFSN_OK ? exStatus : result;
}

ofsn_status_t jsonPatchApply(const std::uint8_t* document,
                             std::uint64_t document_len,
                             const std::uint8_t* patch,
                             std::uint64_t patch_len,
                             std::uint32_t max_depth,
                             std::uint64_t max_nodes,
                             std::uint64_t max_bytes,
                             std::uint8_t* out_buf,
                             std::uint64_t out_cap,
                             std::uint64_t* out_len) noexcept {
  if (out_len == nullptr) return OFSN_ERR_NULL_PTR;
  if (out_buf == nullptr && out_cap != 0) return OFSN_ERR_NULL_PTR;
  if (document == nullptr && document_len != 0) return OFSN_ERR_NULL_PTR;
  if (patch == nullptr && patch_len != 0) return OFSN_ERR_NULL_PTR;

  const auto budgetStatus = validateBudgetParameters(max_depth, max_nodes, max_bytes);
  if (budgetStatus != OFSN_OK) return budgetStatus;

  const std::uint64_t effectiveMaxNodes = (std::min)(max_nodes, kPatchHardMaxNodes);
  ofsn_status_t result = OFSN_OK;
  const ofsn_status_t exStatus = ofsl::runtime::invokeWithExceptionStatus([&] {
    json_detail::IterativeValueGuard workDoc;
    auto status = parseJsonDocument(
        document, document_len, max_depth, effectiveMaxNodes, max_bytes, workDoc);
    if (status != OFSN_OK) { result = status; return; }

    json_detail::IterativeValueGuard patchDoc;
    status = parseJsonDocument(
        patch, patch_len, max_depth, effectiveMaxNodes, max_bytes, patchDoc);
    if (status != OFSN_OK) { result = status; return; }

    if (patchDoc.value.kind != JsonValue::Kind::array) {
      result = OFSN_ERR_INVALID_ARG;
      return;
    }

    TokenStorage pathTokens;
    TokenStorage fromTokens;
    for (const auto& opNode : patchDoc.value.elements) {
      if (opNode.kind != JsonValue::Kind::object) { result = OFSN_ERR_INVALID_ARG; return; }
      const auto* opField = findObjectMemberLiteral(opNode, "op");
      if (opField == nullptr || opField->kind != JsonValue::Kind::string) {
        result = OFSN_ERR_INVALID_ARG;
        return;
      }

      status = requirePatchPointer(opNode, "path", pathTokens);
      if (status != OFSN_OK) { result = status; return; }

      const auto& opName = opField->stringValue;
      bool mutated = false;
      if (textEqualsLiteral(opName, "add")) {
        const auto* valueField = findObjectMemberLiteral(opNode, "value");
        if (valueField == nullptr) { result = OFSN_ERR_INVALID_ARG; return; }
        json_detail::IterativeValueGuard cloned;
        status = cloneJsonValueIteratively(*valueField, effectiveMaxNodes, cloned);
        if (status != OFSN_OK) { result = status; return; }
        status = applyAddValue(workDoc.value, pathTokens, std::move(cloned.value));
        if (status != OFSN_OK) { result = status; return; }
        mutated = true;
      } else if (textEqualsLiteral(opName, "remove")) {
        status = applyRemoveValue(workDoc.value, pathTokens, nullptr);
        if (status != OFSN_OK) { result = status; return; }
      } else if (textEqualsLiteral(opName, "replace")) {
        const auto* valueField = findObjectMemberLiteral(opNode, "value");
        if (valueField == nullptr) { result = OFSN_ERR_INVALID_ARG; return; }
        json_detail::IterativeValueGuard cloned;
        status = cloneJsonValueIteratively(*valueField, effectiveMaxNodes, cloned);
        if (status != OFSN_OK) { result = status; return; }
        status = applyReplaceValue(workDoc.value, pathTokens, std::move(cloned.value));
        if (status != OFSN_OK) { result = status; return; }
        mutated = true;
      } else if (textEqualsLiteral(opName, "move")) {
        status = requirePatchPointer(opNode, "from", fromTokens);
        if (status != OFSN_OK) { result = status; return; }
        if (isProperPrefix(fromTokens, pathTokens)) { result = OFSN_ERR_INVALID_ARG; return; }
        if (fromTokens == pathTokens) {
          if (resolvePointerConst(workDoc.value, fromTokens) == nullptr) {
            result = OFSN_ERR_INVALID_ARG;
            return;
          }
          continue;
        }
        json_detail::IterativeValueGuard moved;
        status = applyRemoveValue(workDoc.value, fromTokens, &moved);
        if (status != OFSN_OK) { result = status; return; }
        status = applyAddValue(workDoc.value, pathTokens, std::move(moved.value));
        if (status != OFSN_OK) { result = status; return; }
        mutated = true;
      } else if (textEqualsLiteral(opName, "copy")) {
        status = requirePatchPointer(opNode, "from", fromTokens);
        if (status != OFSN_OK) { result = status; return; }
        const JsonValue* srcNode = resolvePointerConst(workDoc.value, fromTokens);
        if (srcNode == nullptr) { result = OFSN_ERR_INVALID_ARG; return; }
        json_detail::IterativeValueGuard copied;
        status = cloneJsonValueIteratively(*srcNode, effectiveMaxNodes, copied);
        if (status != OFSN_OK) { result = status; return; }
        status = applyAddValue(workDoc.value, pathTokens, std::move(copied.value));
        if (status != OFSN_OK) { result = status; return; }
        mutated = true;
      } else if (textEqualsLiteral(opName, "test")) {
        const auto* valueField = findObjectMemberLiteral(opNode, "value");
        if (valueField == nullptr) { result = OFSN_ERR_INVALID_ARG; return; }
        const JsonValue* actualNode = resolvePointerConst(workDoc.value, pathTokens);
        if (actualNode == nullptr) { result = OFSN_ERR_INVALID_ARG; return; }
        if (!jsonValuesEqualIteratively(*actualNode, *valueField)) {
          result = OFSN_ERR_INVALID_ARG;
          return;
        }
      } else {
        result = OFSN_ERR_INVALID_ARG;
        return;
      }
      if (mutated) {
        status = measureJsonTreeIteratively(workDoc.value, max_depth, effectiveMaxNodes);
        if (status != OFSN_OK) { result = status; return; }
      }
    }

    status = measureJsonTreeIteratively(workDoc.value, max_depth, effectiveMaxNodes);
    if (status != OFSN_OK) { result = status; return; }

    TextBuffer rendered;
    if (!json_detail::renderFormattedValue(workDoc.value, 0, max_bytes, rendered)) {
      result = OFSN_ERR_RESOURCE_EXHAUSTED;
      return;
    }
    result = writeOutputBytes(rendered, out_buf, out_cap, out_len);
  });
  return exStatus != OFSN_OK ? exStatus : result;
}

}  // namespace ofsl::json
