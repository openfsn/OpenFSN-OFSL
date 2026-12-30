// @aiep ofsl-rfc-0024-language-v2-unified-translation-deferred-callback#feature/language-contract
#ifndef OFSL_LANGUAGE_CORE_DETAIL_H
#define OFSL_LANGUAGE_CORE_DETAIL_H

#include "language_core.h"

#include <algorithm>
#include <cmath>
#include <limits>

namespace ofsl::language {
namespace {

using Value = JsonValue;
using Path = ValueStorage<TextStorage>;
using namespace ::ofsl::ofstd;

constexpr std::uint64_t kHardInputBytes = 16'777'216;
constexpr std::uint64_t kHardNodes = 1'000'000;
constexpr std::uint64_t kHardLeafBytes = 1'048'576;
constexpr std::uint32_t kHardDepth = 256;
constexpr std::uint32_t kHardBatchItems = 1'024;
constexpr std::uint64_t kHardBatchBytes = 1'048'576;
constexpr std::uint64_t kMaxCatalogEntries = 10'000;
constexpr std::uint64_t kMaxCatalogBytes = 16'777'216;

bool fail(ErrorCode code, ErrorCode& error) {
  error = code;
  return false;
}

bool isObject(const Value& value) { return value.kind == Value::Kind::object; }

const Value* findMember(const Value& value, const TextStorage& name) {
  if (!isObject(value)) return nullptr;
  for (const auto& item : value.members) {
    if (item.first == name) return &item.second;
  }
  return nullptr;
}

bool requireMember(const Value& value, const TextStorage& name, ErrorCode code,
                   const Value*& result, ErrorCode& error) {
  const auto* found = findMember(value, name);
  if (found == nullptr) return fail(code, error);
  result = found;
  return true;
}

bool requireObject(const Value& value, ErrorCode code, ErrorCode& error) {
  if (!isObject(value)) return fail(code, error);
  ValueStorage<TextStorage> names;
  names.reserve(value.members.size());
  for (const auto& member : value.members) {
    names.push_back(member.first);
  }
  std::sort(names.begin(), names.end());
  if (std::adjacent_find(names.begin(), names.end()) != names.end()) return fail(code, error);
  return true;
}

bool rejectUnknownMembers(const Value& value, std::initializer_list<const char*> allowed,
                          ErrorCode code, ErrorCode& error) {
  if (!requireObject(value, code, error)) return false;
  for (const auto& member : value.members) {
    if (std::find(allowed.begin(), allowed.end(), member.first) == allowed.end()) {
      return fail(code, error);
    }
  }
  return true;
}

bool readString(const Value& value, ErrorCode code, TextStorage& result, ErrorCode& error) {
  if (value.kind != Value::Kind::string) return fail(code, error);
  result = value.stringValue;
  return true;
}

bool readUnsigned(const Value& value, ErrorCode code, std::uint64_t& result, ErrorCode& error) {
  if (value.kind == Value::Kind::unsigned_integer) {
    result = value.unsignedValue;
    return true;
  }
  if (value.kind == Value::Kind::signed_integer && value.signedValue >= 0) {
    result = static_cast<std::uint64_t>(value.signedValue);
    return true;
  }
  if (value.kind == Value::Kind::number && std::isfinite(value.numberValue) && value.numberValue >= 0 &&
      std::trunc(value.numberValue) == value.numberValue && value.numberValue <= kMaxSafeJsonInteger) {
    result = static_cast<std::uint64_t>(value.numberValue);
    return true;
  }
  return fail(code, error);
}

bool optionalUnsigned(const Value& object, const TextStorage& name, std::uint64_t fallback,
                      ErrorCode code, std::uint64_t& result, ErrorCode& error) {
  const auto* value = findMember(object, name);
  if (value == nullptr) {
    result = fallback;
    return true;
  }
  return readUnsigned(*value, code, result, error);
}

bool countNodes(const Value& value, std::size_t depth, std::size_t& count,
                std::uint32_t maxDepth, std::uint64_t maxNodes, std::size_t& leafBytes,
                std::uint64_t maxLeafBytes, ErrorCode& error) {
  if (depth > maxDepth || count >= maxNodes) return fail(ErrorCode::limit_exceeded, error);
  ++count;
  if (value.kind == Value::Kind::string) {
    leafBytes = value.stringValue.size();
  } else if (value.kind == Value::Kind::signed_integer) {
    if (value.signedValue < -kMaxSafeJsonInteger || value.signedValue > kMaxSafeJsonInteger) {
      return fail(ErrorCode::invalid_data, error);
    }
  } else if (value.kind == Value::Kind::unsigned_integer) {
    if (value.unsignedValue > static_cast<std::uint64_t>(kMaxSafeJsonInteger)) {
      return fail(ErrorCode::invalid_data, error);
    }
  } else if (value.kind == Value::Kind::number) {
    if (!std::isfinite(value.numberValue) ||
        (std::trunc(value.numberValue) == value.numberValue &&
         std::fabs(value.numberValue) > static_cast<double>(kMaxSafeJsonInteger))) {
      return fail(ErrorCode::invalid_data, error);
    }
  } else if (value.kind == Value::Kind::bytes) {
    return fail(ErrorCode::invalid_data, error);
  } else if (value.kind == Value::Kind::array) {
    for (const auto& child : value.elements) {
      std::size_t childLeafBytes = 0;
      if (!countNodes(child, depth + 1, count, maxDepth, maxNodes, childLeafBytes,
                      maxLeafBytes, error)) return false;
      leafBytes = std::max(leafBytes, childLeafBytes);
    }
  } else if (value.kind == Value::Kind::object) {
    ValueStorage<TextStorage> names;
    names.reserve(value.members.size());
    for (const auto& child : value.members) {
      if (child.first.size() > maxLeafBytes) return fail(ErrorCode::limit_exceeded, error);
      names.push_back(child.first);
      std::size_t childLeafBytes = 0;
      if (!countNodes(child.second, depth + 1, count, maxDepth, maxNodes, childLeafBytes,
                      maxLeafBytes, error)) return false;
      leafBytes = std::max(leafBytes, childLeafBytes);
    }
    std::sort(names.begin(), names.end());
    if (std::adjacent_find(names.begin(), names.end()) != names.end()) {
      return fail(ErrorCode::invalid_data, error);
    }
  }
  if (leafBytes > maxLeafBytes) return fail(ErrorCode::limit_exceeded, error);
  return true;
}

bool encodeBounded(const Value& value, std::uint64_t maxBytes, std::uint64_t maxLeafBytes,
                   std::uint32_t maxDepth, std::uint64_t maxNodes,
                   ByteStorage& result, ErrorCode& error) {
  // WHY：可判定的预算失败先映射为 Language 错误码，避免由 C ABI 异常兜底降级。
  std::size_t count = 0;
  std::size_t largestLeaf = 0;
  if (!countNodes(value, 0, count, maxDepth, maxNodes, largestLeaf, maxLeafBytes, error)) return false;
  result = encodeCanonicalJsonValue(
      value, kCanonicalJsonValueDescriptor, JsonBudget{UINT64_MAX, maxLeafBytes, maxDepth, maxNodes});
  if (result.size() > maxBytes) return fail(ErrorCode::limit_exceeded, error);
  return true;
}

template<typename LimitsType>
class JsonOutputBudget final {
public:
  explicit JsonOutputBudget(const LimitsType& limits)
      : limits_(limits), maxBytes_(limits.maxBatchResponseBytes) {}

  std::uint64_t remaining() const noexcept { return maxBytes_ - usedBytes_; }

  bool addStructuralBytes(std::uint64_t count, ErrorCode& error) {
    if (count > remaining()) return fail(ErrorCode::limit_exceeded, error);
    usedBytes_ += count;
    return true;
  }

  bool chargeString(const TextStorage& value, ErrorCode& error) {
    if (value.size() > limits_.maxLeafBytes || value.size() > remaining()) {
      return fail(ErrorCode::limit_exceeded, error);
    }
    return chargeEncoded(Value::string(TextStorage(value)), error);
  }

  bool chargeLeaf(const Value& value, ErrorCode& error) {
    if (value.kind == Value::Kind::string) {
      return chargeString(value.stringValue, error);
    }
    return chargeEncoded(value, error);
  }

private:
  bool chargeEncoded(const Value& value, ErrorCode& error) {
    ByteStorage encoded;
    if (!encodeBounded(value, remaining(), limits_.maxLeafBytes, limits_.maxDepth,
                       limits_.maxNodes, encoded, error)) return false;
    return addStructuralBytes(encoded.size(), error);
  }

  const LimitsType& limits_;
  std::uint64_t maxBytes_;
  std::uint64_t usedBytes_ = 0;
};

template<typename Budget>
bool chargeUnchangedTree(const Value& value, Budget& budget, ErrorCode& error) {
  if (value.kind == Value::Kind::array) {
    if (!budget.addStructuralBytes(1, error)) return false;
    for (std::size_t index = 0; index < value.elements.size(); ++index) {
      if (index != 0 && !budget.addStructuralBytes(1, error)) return false;
      if (!chargeUnchangedTree(value.elements[index], budget, error)) return false;
    }
    return budget.addStructuralBytes(1, error);
  }
  if (value.kind == Value::Kind::object) {
    if (!budget.addStructuralBytes(1, error)) return false;
    for (std::size_t index = 0; index < value.members.size(); ++index) {
      const auto& member = value.members[index];
      if (index != 0 && !budget.addStructuralBytes(1, error)) return false;
      if (!budget.chargeString(member.first, error) || !budget.addStructuralBytes(1, error) ||
          !chargeUnchangedTree(member.second, budget, error)) return false;
    }
    return budget.addStructuralBytes(1, error);
  }
  return budget.chargeLeaf(value, error);
}

bool validateConfigValue(const Value& value, ErrorCode& error) {
  ByteStorage encoded;
  return encodeBounded(value, kHardInputBytes, kHardLeafBytes, kHardDepth, kHardNodes,
                       encoded, error);
}

bool readScheduling(const Value& value, std::uint32_t& processConcurrency,
                    std::uint32_t& queueCapacity, std::uint32_t& timeoutMs, ErrorCode& error) {
  if (!rejectUnknownMembers(value, {"processConcurrency", "queueCapacity", "timeoutMs"},
                            ErrorCode::invalid_options, error)) return false;
  std::uint64_t concurrency = 0;
  std::uint64_t queue = 0;
  std::uint64_t timeout = 0;
  if (!optionalUnsigned(value, "processConcurrency", 4, ErrorCode::invalid_options, concurrency, error) ||
      !optionalUnsigned(value, "queueCapacity", 1'024, ErrorCode::invalid_options, queue, error) ||
      !optionalUnsigned(value, "timeoutMs", 30'000, ErrorCode::invalid_options, timeout, error)) return false;
  if (concurrency == 0 || concurrency > 64 || queue == 0 || queue > 65'536 || timeout == 0 || timeout > 600'000) {
    return fail(ErrorCode::invalid_options, error);
  }
  processConcurrency = static_cast<std::uint32_t>(concurrency);
  queueCapacity = static_cast<std::uint32_t>(queue);
  timeoutMs = static_cast<std::uint32_t>(timeout);
  return true;
}

template<typename LimitsType>
bool readLimits(const Value& value, LimitsType& limits, ErrorCode& error) {
  if (!rejectUnknownMembers(value,
      {"inputBytes", "maxDepth", "maxNodes", "maxLeafBytes", "maxBatchItems",
       "maxBatchRequestBytes", "maxBatchResponseBytes"}, ErrorCode::invalid_options, error)) return false;
  std::uint64_t depth = 0;
  std::uint64_t items = 0;
  if (!optionalUnsigned(value, "inputBytes", 1'048'576, ErrorCode::invalid_options, limits.inputBytes, error) ||
      !optionalUnsigned(value, "maxDepth", 64, ErrorCode::invalid_options, depth, error) ||
      !optionalUnsigned(value, "maxNodes", 100'000, ErrorCode::invalid_options, limits.maxNodes, error) ||
      !optionalUnsigned(value, "maxLeafBytes", 65'536, ErrorCode::invalid_options, limits.maxLeafBytes, error) ||
      !optionalUnsigned(value, "maxBatchItems", 64, ErrorCode::invalid_options, items, error) ||
      !optionalUnsigned(value, "maxBatchRequestBytes", 262'144, ErrorCode::invalid_options,
                        limits.maxBatchRequestBytes, error) ||
      !optionalUnsigned(value, "maxBatchResponseBytes", 262'144, ErrorCode::invalid_options,
                        limits.maxBatchResponseBytes, error)) return false;
  if (limits.inputBytes == 0 || limits.inputBytes > kHardInputBytes || depth == 0 || depth > kHardDepth ||
      limits.maxNodes == 0 || limits.maxNodes > kHardNodes || limits.maxLeafBytes == 0 ||
      limits.maxLeafBytes > kHardLeafBytes || items == 0 || items > kHardBatchItems ||
      limits.maxBatchRequestBytes == 0 || limits.maxBatchRequestBytes > kHardBatchBytes ||
      limits.maxBatchResponseBytes == 0 || limits.maxBatchResponseBytes > kHardBatchBytes) {
    return fail(ErrorCode::invalid_options, error);
  }
  limits.maxDepth = static_cast<std::uint32_t>(depth);
  limits.maxBatchItems = static_cast<std::uint32_t>(items);
  return true;
}

bool catalogTokensMatch(const TextStorage& source, const TextStorage& translation);

template<typename CatalogMap, typename LimitsType>
bool readCatalogs(const Value& value, CatalogMap& catalogs, const LimitsType& limits,
                  ErrorCode& error) {
  if (value.kind != Value::Kind::array) return fail(ErrorCode::invalid_data, error);
  std::uint64_t entryCount = 0;
  std::uint64_t catalogBytes = 0;
  for (const auto& snapshot : value.elements) {
    if (!rejectUnknownMembers(snapshot,
        {"schemaVersion", "sourceLocale", "targetLocale", "revision", "entries"},
        ErrorCode::invalid_data, error)) return false;
    const Value* member = nullptr;
    if (!requireMember(snapshot, "schemaVersion", ErrorCode::invalid_data, member, error)) return false;
    std::uint64_t schemaVersion = 0;
    if (!readUnsigned(*member, ErrorCode::invalid_data, schemaVersion, error)) return false;
    if (schemaVersion != 1) return fail(ErrorCode::invalid_data, error);
    TextStorage sourceLocale;
    TextStorage targetLocale;
    if (!requireMember(snapshot, "sourceLocale", ErrorCode::invalid_data, member, error) ||
        !readString(*member, ErrorCode::invalid_data, sourceLocale, error) ||
        !requireMember(snapshot, "targetLocale", ErrorCode::invalid_data, member, error) ||
        !readString(*member, ErrorCode::invalid_data, targetLocale, error)) return false;
    if (sourceLocale.empty() || targetLocale.empty()) return fail(ErrorCode::invalid_data, error);
    if (!requireMember(snapshot, "revision", ErrorCode::invalid_data, member, error)) return false;
    if (member->kind != Value::Kind::null_value) return fail(ErrorCode::invalid_data, error);
    const Value* entriesPointer = nullptr;
    if (!requireMember(snapshot, "entries", ErrorCode::invalid_data, entriesPointer, error)) return false;
    const auto& entries = *entriesPointer;
    if (entries.kind != Value::Kind::array) return fail(ErrorCode::invalid_data, error);
    const auto key = std::make_pair(sourceLocale, targetLocale);
    auto partition = std::lower_bound(catalogs.begin(), catalogs.end(), key,
        [](const auto& item, const auto& candidate) { return item.first < candidate; });
    if (partition != catalogs.end() && partition->first == key) {
      return fail(ErrorCode::invalid_data, error);
    }
    typename CatalogMap::value_type newPartition{key, {}};
    auto& destination = catalogs.insert(partition, std::move(newPartition))->second;
    for (const auto& entry : entries.elements) {
      if (!rejectUnknownMembers(entry, {"source", "context", "translation"},
                                ErrorCode::invalid_data, error)) return false;
      TextStorage source;
      TextStorage context;
      TextStorage translation;
      if (!requireMember(entry, "source", ErrorCode::invalid_data, member, error) ||
          !readString(*member, ErrorCode::invalid_data, source, error) ||
          !requireMember(entry, "context", ErrorCode::invalid_data, member, error) ||
          !readString(*member, ErrorCode::invalid_data, context, error) ||
          !requireMember(entry, "translation", ErrorCode::invalid_data, member, error) ||
          !readString(*member, ErrorCode::invalid_data, translation, error)) return false;
      if (source.size() > limits.maxLeafBytes || context.size() > limits.maxLeafBytes ||
          translation.size() > limits.maxLeafBytes) {
        return fail(ErrorCode::limit_exceeded, error);
      }
      if (!catalogTokensMatch(source, translation)) {
        return fail(ErrorCode::invalid_data, error);
      }
      ByteStorage encodedEntry;
      if (!encodeBounded(entry, kHardInputBytes, kHardLeafBytes, kHardDepth, kHardNodes,
                         encodedEntry, error)) return false;
      if (++entryCount > kMaxCatalogEntries || encodedEntry.size() > kMaxCatalogBytes - catalogBytes) {
        return fail(ErrorCode::limit_exceeded, error);
      }
      catalogBytes += encodedEntry.size();
      const auto entryKey = std::make_pair(source, context);
      auto entryPosition = std::lower_bound(destination.begin(), destination.end(), entryKey,
          [](const auto& item, const auto& candidate) { return item.first < candidate; });
      if (entryPosition != destination.end() && entryPosition->first == entryKey) {
        return fail(ErrorCode::invalid_data, error);
      }
      destination.insert(entryPosition, std::make_pair(entryKey, translation));
    }
  }
  return true;
}

bool isIdentifier(unsigned char value) {
  return (value >= 'A' && value <= 'Z') || (value >= 'a' && value <= 'z') ||
         (value >= '0' && value <= '9') || value == '_';
}

bool isNameStart(unsigned char value) {
  return (value >= 'A' && value <= 'Z') || (value >= 'a' && value <= 'z') || value == '_';
}

struct Token final {
  std::size_t end = 0;
  TextStorage name;
  bool valid = false;
};

Token tokenAt(const TextStorage& text, std::size_t position) {
  if (position >= text.size()) return {};
  if (text[position] == ':') {
    if (position != 0 && isIdentifier(static_cast<unsigned char>(text[position - 1]))) return {};
    std::size_t end = position + 1;
    if (end >= text.size() || !isNameStart(static_cast<unsigned char>(text[end]))) return {};
    ++end;
    while (end < text.size() && isIdentifier(static_cast<unsigned char>(text[end]))) ++end;
    return {end, text.substr(position + 1, end - position - 1), true};
  }
  if (text[position] != '{') return {};
  std::size_t end = position + 1;
  if (end >= text.size() || !isNameStart(static_cast<unsigned char>(text[end]))) return {};
  ++end;
  while (end < text.size() && isIdentifier(static_cast<unsigned char>(text[end]))) ++end;
  if (end >= text.size() || text[end] != '}') return {};
  return {end + 1, text.substr(position + 1, end - position - 1), true};
}

ValueStorage<TextStorage> activeTokenCounts(const TextStorage& text) {
  ValueStorage<TextStorage> counts;
  for (std::size_t index = 0; index < text.size();) {
    if (text[index] == '\\') {
      std::size_t marker = index;
      while (marker < text.size() && text[marker] == '\\') ++marker;
      const auto token = tokenAt(text, marker);
      if (token.valid) {
        if (((marker - index) & 1U) == 0U) counts.push_back(token.name);
        index = token.end;
      } else {
        index = marker;
      }
      continue;
    }
    const auto token = tokenAt(text, index);
    if (token.valid) {
      counts.push_back(token.name);
      index = token.end;
    } else {
      ++index;
    }
  }
  std::sort(counts.begin(), counts.end());
  return counts;
}

bool catalogTokensMatch(const TextStorage& source, const TextStorage& translation) {
  return activeTokenCounts(source) == activeTokenCounts(translation);
}

bool scalarText(const Value& value, TextStorage& result, ErrorCode& error) {
  if (value.kind == Value::Kind::string) {
    result = value.stringValue;
    return true;
  }
  if (value.kind == Value::Kind::boolean) {
    result = value.booleanValue ? "true" : "false";
    return true;
  }
  if (value.kind == Value::Kind::signed_integer) {
    result = std::to_string(value.signedValue);
    return true;
  }
  if (value.kind == Value::Kind::unsigned_integer) {
    result = std::to_string(value.unsignedValue);
    return true;
  }
  if (value.kind == Value::Kind::number && std::isfinite(value.numberValue) &&
      (std::trunc(value.numberValue) != value.numberValue ||
       std::fabs(value.numberValue) <= static_cast<double>(kMaxSafeJsonInteger))) {
    const auto encoded = encodeCanonicalJsonValue(value, kCanonicalJsonValueDescriptor);
    result.assign(encoded.begin(), encoded.end());
    return true;
  }
  return fail(ErrorCode::invalid_options, error);
}

bool appendBounded(TextStorage& output, const TextStorage& value, std::uint64_t maxBytes,
                   ErrorCode& error) {
  if (value.size() > maxBytes - output.size()) {
    return fail(ErrorCode::limit_exceeded, error);
  }
  output.append(value);
  return true;
}

bool appendBounded(TextStorage& output, char value, std::uint64_t maxBytes, ErrorCode& error) {
  if (output.size() >= maxBytes) return fail(ErrorCode::limit_exceeded, error);
  output.push_back(value);
  return true;
}

bool appendRepeatedBounded(TextStorage& output, std::size_t count, char value,
                           std::uint64_t maxBytes, ErrorCode& error) {
  if (count > maxBytes - output.size()) {
    return fail(ErrorCode::limit_exceeded, error);
  }
  output.append(count, value);
  return true;
}

bool substituteTokens(const TextStorage& source,
                      const ValueStorage<std::pair<TextStorage, TextStorage>>& params,
                      std::uint64_t maxBytes, TextStorage& result, ErrorCode& error) {
  TextStorage output;
  output.reserve(static_cast<std::size_t>(std::min<std::uint64_t>(maxBytes, source.size())));
  for (std::size_t index = 0; index < source.size();) {
    if (source[index] == '\\') {
      std::size_t marker = index;
      while (marker < source.size() && source[marker] == '\\') ++marker;
      const auto token = tokenAt(source, marker);
      if (token.valid) {
        const auto retainedSlashes = (marker - index) / 2;
        if (!appendRepeatedBounded(output, retainedSlashes, '\\', maxBytes, error)) return false;
        const auto original = source.substr(marker, token.end - marker);
        if (((marker - index) & 1U) != 0U) {
          if (!appendBounded(output, original, maxBytes, error)) return false;
        } else {
          const auto found = std::lower_bound(params.begin(), params.end(), token.name,
              [](const auto& item, const TextStorage& name) { return item.first < name; });
          if (!appendBounded(output,
                             found == params.end() || found->first != token.name ? original : found->second,
                             maxBytes, error)) return false;
        }
        index = token.end;
      } else {
        if (!appendBounded(output, source.substr(index, marker - index), maxBytes, error)) return false;
        index = marker;
      }
      continue;
    }
    const auto token = tokenAt(source, index);
    if (!token.valid) {
      if (!appendBounded(output, source[index++], maxBytes, error)) return false;
      continue;
    }
    const auto original = source.substr(index, token.end - index);
    const auto found = std::lower_bound(params.begin(), params.end(), token.name,
        [](const auto& item, const TextStorage& name) { return item.first < name; });
    if (!appendBounded(output,
                       found == params.end() || found->first != token.name ? original : found->second,
                       maxBytes, error)) return false;
    index = token.end;
  }
  result = std::move(output);
  return true;
}

bool parsePointer(const TextStorage& pointer, Path& result, ErrorCode& error) {
  if (pointer.empty()) {
    result.clear();
    return true;
  }
  if (pointer.front() != '/') return fail(ErrorCode::invalid_options, error);
  Path parsed;
  std::size_t start = 1;
  while (true) {
    const auto slash = pointer.find('/', start);
    const auto end = slash == TextStorage::npos ? pointer.size() : slash;
    TextStorage segment;
    for (std::size_t index = start; index < end; ++index) {
      if (pointer[index] != '~') {
        segment.push_back(pointer[index]);
      } else {
        if (index + 1 >= end || (pointer[index + 1] != '0' && pointer[index + 1] != '1')) {
          return fail(ErrorCode::invalid_options, error);
        }
        segment.push_back(pointer[++index] == '0' ? '~' : '/');
      }
    }
    parsed.push_back(std::move(segment));
    if (slash == TextStorage::npos) break;
    start = slash + 1;
  }
  result = std::move(parsed);
  return true;
}

bool isPrefix(const Path& prefix, const Path& value) {
  return prefix.size() <= value.size() && std::equal(prefix.begin(), prefix.end(), value.begin());
}

bool readPointerList(const Value& value, ErrorCode code, ValueStorage<Path>& result,
                     ErrorCode& error) {
  if (value.kind != Value::Kind::array) return fail(code, error);
  ValueStorage<Path> parsed;
  for (const auto& item : value.elements) {
    TextStorage pointer;
    Path path;
    if (!readString(item, code, pointer, error) || !parsePointer(pointer, path, error)) return false;
    parsed.push_back(std::move(path));
  }
  std::sort(parsed.begin(), parsed.end());
  parsed.erase(std::unique(parsed.begin(), parsed.end()), parsed.end());
  result = std::move(parsed);
  return true;
}

bool validArrayIndex(const TextStorage& segment, std::size_t& index) {
  if (segment.empty() || (segment.size() > 1 && segment.front() == '0')) return false;
  std::size_t parsed = 0;
  for (const unsigned char ch : segment) {
    if (ch < '0' || ch > '9') return false;
    const auto digit = static_cast<std::size_t>(ch - '0');
    if (parsed > (std::numeric_limits<std::size_t>::max() - digit) / 10) return false;
    parsed = parsed * 10 + digit;
  }
  index = parsed;
  return true;
}

struct PreserveRule final {
  TextStorage kind;
  TextStorage value;
};

bool readPreserveRules(const Value& value, ValueStorage<PreserveRule>& result,
                       ErrorCode& error) {
  if (value.kind != Value::Kind::array) return fail(ErrorCode::invalid_options, error);
  ValueStorage<PreserveRule> parsed;
  for (const auto& item : value.elements) {
    if (!rejectUnknownMembers(item, {"kind", "value"}, ErrorCode::invalid_options, error)) return false;
    const Value* member = nullptr;
    TextStorage kind;
    if (!requireMember(item, "kind", ErrorCode::invalid_options, member, error) ||
        !readString(*member, ErrorCode::invalid_options, kind, error)) return false;
    if (kind == "wholeUrl") {
      if (findMember(item, "value") != nullptr) return fail(ErrorCode::invalid_options, error);
      parsed.push_back({kind, {}});
    } else if (kind == "exact" || kind == "prefix") {
      TextStorage text;
      if (!requireMember(item, "value", ErrorCode::invalid_options, member, error) ||
          !readString(*member, ErrorCode::invalid_options, text, error)) return false;
      if (kind == "prefix" && text.empty()) return fail(ErrorCode::invalid_options, error);
      parsed.push_back({kind, text});
    } else {
      return fail(ErrorCode::invalid_options, error);
    }
  }
  result = std::move(parsed);
  return true;
}

bool isWholeUrl(const TextStorage& value) {
  const auto separator = value.find("://");
  if (separator == TextStorage::npos || separator == 0 || separator + 3 >= value.size()) return false;
  if (!((value[0] >= 'A' && value[0] <= 'Z') || (value[0] >= 'a' && value[0] <= 'z'))) return false;
  for (std::size_t index = 1; index < separator; ++index) {
    const char ch = value[index];
    if (!((ch >= 'A' && ch <= 'Z') || (ch >= 'a' && ch <= 'z') || (ch >= '0' && ch <= '9') ||
          ch == '+' || ch == '.' || ch == '-')) return false;
  }
  for (const unsigned char ch : value) {
    if (ch <= 0x20 || ch == 0x7f) return false;
  }
  const auto authorityEnd = value.find_first_of("/?#", separator + 3);
  return authorityEnd == TextStorage::npos ? separator + 3 < value.size() : authorityEnd > separator + 3;
}

struct Options final {
  TextStorage sourceLocale;
  TextStorage targetLocale;
  TextStorage context;
  ValueStorage<TextStorage> fallbackLocales;
  bool fieldsSpecified = false;
  ValueStorage<Path> fields;
  ValueStorage<Path> excludeFields;
  ValueStorage<PreserveRule> preserveRules;
  ValueStorage<std::pair<TextStorage, TextStorage>> params;
  bool missingIsError = false;
};

bool readOptions(const Value* value, Options& result, ErrorCode& error) {
  if (value == nullptr || value->kind == Value::Kind::null_value) return true;
  if (!rejectUnknownMembers(*value,
      {"sourceLocale", "targetLocale", "context", "fallbackLocales", "fields", "excludeFields",
       "preserveRules", "params", "onMissing", "onExternalError"},
      ErrorCode::invalid_options, error)) return false;
  const auto* source = findMember(*value, "sourceLocale");
  const auto* target = findMember(*value, "targetLocale");
  if ((source == nullptr) != (target == nullptr)) return fail(ErrorCode::invalid_options, error);
  if (source != nullptr) {
    if (!readString(*source, ErrorCode::invalid_options, result.sourceLocale, error) ||
        !readString(*target, ErrorCode::invalid_options, result.targetLocale, error)) return false;
    if (result.sourceLocale.empty() || result.targetLocale.empty()) return fail(ErrorCode::invalid_options, error);
  }
  if (const auto* context = findMember(*value, "context")) {
    if (!readString(*context, ErrorCode::invalid_options, result.context, error)) return false;
  }
  if (const auto* fallbacks = findMember(*value, "fallbackLocales")) {
    if (fallbacks->kind != Value::Kind::array) return fail(ErrorCode::invalid_options, error);
    ValueStorage<std::pair<TextStorage, std::size_t>> orderedFallbacks;
    orderedFallbacks.reserve(fallbacks->elements.size());
    for (const auto& locale : fallbacks->elements) {
      TextStorage text;
      if (!readString(locale, ErrorCode::invalid_options, text, error)) return false;
      if (text.empty()) return fail(ErrorCode::invalid_options, error);
      orderedFallbacks.emplace_back(std::move(text), orderedFallbacks.size());
    }
    std::sort(orderedFallbacks.begin(), orderedFallbacks.end(), [](const auto& left, const auto& right) {
      return left.first == right.first ? left.second < right.second : left.first < right.first;
    });
    ValueStorage<std::pair<std::size_t, TextStorage>> uniqueFallbacks;
    for (std::size_t index = 0; index < orderedFallbacks.size(); ++index) {
      if (index == 0 || orderedFallbacks[index - 1].first != orderedFallbacks[index].first) {
        uniqueFallbacks.emplace_back(orderedFallbacks[index].second, orderedFallbacks[index].first);
      }
    }
    std::sort(uniqueFallbacks.begin(), uniqueFallbacks.end(),
              [](const auto& left, const auto& right) { return left.first < right.first; });
    for (auto& fallback : uniqueFallbacks) {
      result.fallbackLocales.push_back(std::move(fallback.second));
    }
  }
  if (const auto* fields = findMember(*value, "fields")) {
    result.fieldsSpecified = true;
    if (!readPointerList(*fields, ErrorCode::invalid_options, result.fields, error)) return false;
  }
  if (const auto* excluded = findMember(*value, "excludeFields")) {
    if (!readPointerList(*excluded, ErrorCode::invalid_options, result.excludeFields, error)) return false;
  }
  if (const auto* rules = findMember(*value, "preserveRules")) {
    if (!readPreserveRules(*rules, result.preserveRules, error)) return false;
  }
  if (const auto* params = findMember(*value, "params")) {
    if (!requireObject(*params, ErrorCode::invalid_options, error)) return false;
    for (const auto& item : params->members) {
      if (item.second.kind != Value::Kind::string && item.second.kind != Value::Kind::boolean &&
          item.second.kind != Value::Kind::signed_integer && item.second.kind != Value::Kind::unsigned_integer &&
          item.second.kind != Value::Kind::number) {
        return fail(ErrorCode::invalid_options, error);
      }
      TextStorage text;
      if (!scalarText(item.second, text, error)) return false;
      result.params.emplace_back(item.first, std::move(text));
    }
    std::sort(result.params.begin(), result.params.end(),
              [](const auto& left, const auto& right) { return left.first < right.first; });
  }
  if (const auto* missing = findMember(*value, "onMissing")) {
    TextStorage policy;
    if (!readString(*missing, ErrorCode::invalid_options, policy, error)) return false;
    if (policy != "source" && policy != "error") return fail(ErrorCode::invalid_options, error);
    result.missingIsError = policy == "error";
  }
  if (const auto* external = findMember(*value, "onExternalError")) {
    TextStorage policy;
    if (!readString(*external, ErrorCode::invalid_options, policy, error)) return false;
    if (policy != "fallback" && policy != "error") return fail(ErrorCode::invalid_options, error);
  }
  return true;
}

bool matchesPreserve(const TextStorage& text, const ValueStorage<PreserveRule>& rules) {
  for (const auto& rule : rules) {
    if ((rule.kind == "wholeUrl" && isWholeUrl(text)) ||
        (rule.kind == "exact" && text == rule.value) ||
        (rule.kind == "prefix" && text.substr(0, rule.value.size()) == rule.value)) return true;
  }
  return false;
}

bool excludedPath(const Path& path, const ValueStorage<Path>& excluded) {
  return std::any_of(excluded.begin(), excluded.end(), [&](const Path& item) { return isPrefix(item, path); });
}

bool canDescend(const Path& path, const Options& options) {
  if (!options.fieldsSpecified) return true;
  return std::any_of(options.fields.begin(), options.fields.end(), [&](const Path& item) {
    return isPrefix(path, item) || isPrefix(item, path);
  });
}

bool selectedLeaf(const Path& path, const Options& options) {
  if (!options.fieldsSpecified) return true;
  return std::any_of(options.fields.begin(), options.fields.end(), [&](const Path& item) {
    return isPrefix(item, path);
  });
}

bool validateArraySelectors(const Path& current, const Options& options, ErrorCode& error) {
  const auto validate = [&](const ValueStorage<Path>& pointers) {
    for (const auto& pointer : pointers) {
      if (isPrefix(current, pointer) && pointer.size() > current.size()) {
        std::size_t ignored = 0;
        if (!validArrayIndex(pointer[current.size()], ignored)) {
          return false;
        }
      }
    }
    return true;
  };
  if (!validate(options.fields) || !validate(options.excludeFields)) {
    return fail(ErrorCode::invalid_options, error);
  }
  return true;
}

template<typename CatalogMap, typename Budget, typename LimitsType>
bool translateTree(const Value& value, Path& path, const Options& options, const CatalogMap& catalogs,
                   Budget& budget, const LimitsType& limits, Value& result, ErrorCode& error) {
  if (excludedPath(path, options.excludeFields)) {
    if (!chargeUnchangedTree(value, budget, error)) return false;
    result = value;
    return true;
  }
  if (value.kind == Value::Kind::array) {
    if (!canDescend(path, options)) {
      if (!chargeUnchangedTree(value, budget, error)) return false;
      result = value;
      return true;
    }
    if (!validateArraySelectors(path, options, error) || !budget.addStructuralBytes(1, error)) return false;
    ValueStorage<Value> children;
    for (std::size_t index = 0; index < value.elements.size(); ++index) {
      if (index != 0 && !budget.addStructuralBytes(1, error)) return false;
      path.push_back(std::to_string(index));
      Value child;
      const bool translated = translateTree(value.elements[index], path, options, catalogs, budget, limits,
                                            child, error);
      path.pop_back();
      if (!translated) return false;
      children.push_back(std::move(child));
    }
    if (!budget.addStructuralBytes(1, error)) return false;
    result = Value::array(std::move(children));
    return true;
  }
  if (value.kind == Value::Kind::object) {
    if (!canDescend(path, options)) {
      if (!chargeUnchangedTree(value, budget, error)) return false;
      result = value;
      return true;
    }
    if (!budget.addStructuralBytes(1, error)) return false;
    ValueStorage<std::pair<TextStorage, Value>> children;
    for (std::size_t index = 0; index < value.members.size(); ++index) {
      const auto& member = value.members[index];
      if (index != 0 && !budget.addStructuralBytes(1, error)) return false;
      if (!budget.chargeString(member.first, error) || !budget.addStructuralBytes(1, error)) return false;
      path.push_back(member.first);
      Value child;
      const bool translated = translateTree(member.second, path, options, catalogs, budget, limits,
                                            child, error);
      path.pop_back();
      if (!translated) return false;
      children.emplace_back(member.first, std::move(child));
    }
    if (!budget.addStructuralBytes(1, error)) return false;
    result = Value::object(std::move(children));
    return true;
  }
  if (value.kind != Value::Kind::string || !selectedLeaf(path, options) ||
      matchesPreserve(value.stringValue, options.preserveRules)) {
    if (!budget.chargeLeaf(value, error)) return false;
    result = value;
    return true;
  }

  const TextStorage* translated = &value.stringValue;
  bool found = false;
  if (!options.sourceLocale.empty()) {
    const auto findTranslation = [&](const TextStorage& target) {
      const auto partitionKey = std::make_pair(options.sourceLocale, target);
      const auto partition = std::lower_bound(catalogs.begin(), catalogs.end(), partitionKey,
          [](const auto& item, const auto& key) { return item.first < key; });
      if (partition == catalogs.end() || partition->first != partitionKey) return false;
      const auto entryKey = std::make_pair(value.stringValue, options.context);
      const auto entry = std::lower_bound(partition->second.begin(), partition->second.end(), entryKey,
          [](const auto& item, const auto& key) { return item.first < key; });
      if (entry == partition->second.end() || entry->first != entryKey) return false;
      translated = &entry->second;
      return true;
    };
    found = findTranslation(options.targetLocale);
    for (const auto& target : options.fallbackLocales) {
      if (found || findTranslation(target)) {
        found = true;
        break;
      }
    }
  }
  if (!found) {
    if (options.missingIsError) return fail(ErrorCode::key_not_found, error);
  }
  const auto maxRawBytes = std::min(limits.maxLeafBytes, budget.remaining());
  TextStorage translatedText;
  if (!substituteTokens(*translated, options.params, maxRawBytes, translatedText, error)) return false;
  auto translatedValue = Value::string(std::move(translatedText));
  if (!budget.chargeLeaf(translatedValue, error)) return false;
  result = std::move(translatedValue);
  return true;
}

} // namespace
} // namespace ofsl::language

#endif
