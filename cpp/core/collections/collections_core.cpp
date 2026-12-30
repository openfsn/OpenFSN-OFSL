#include "collections_core.h"

// @aiep ofsl-ofstd-v2-0-0-breaking-public-surface-upgrade-plan#feature/ofstd-wave1

#include "../ofstd/ofstd_canonical_json.h"
#include "../ofstd/ofstd_utf8.h"
#include "../ofstd/ofstd_value_kind_registry.generated.h"
#include "../../runtime/ofsn_security_limits.h"
#include "../../runtime/ofsn_status.h"

#include <algorithm>
#include <bit>
#include <cmath>
#include <limits>
#include <new>
#include <stdexcept>
#include <string>
#include <utility>

namespace ofsl::collections {
namespace {

constexpr std::uint64_t kMaxPayloadBytes = 1U << 20;
constexpr std::uint32_t kDefaultJsonMaxDepth = 64;
constexpr std::uint64_t kDefaultJsonMaxNodes = 65536;

// 复合值边界委托共享 canonical 实现，确保所有模块只认同一套编码规则。
void validateCollectionJson(std::int32_t kind,
                            const std::vector<std::uint8_t>& payload,
                            std::uint32_t maxDepth,
                            std::uint64_t maxNodes) {
  ofstd::ByteStorage owned(payload.begin(), payload.end());
  const auto root = ofstd::validateCanonicalJson(owned, maxDepth, maxNodes);
  const bool arrayKind = kind == 16 || kind == 17 || kind == 19;
  if ((arrayKind && root != ofstd::CanonicalJsonRoot::array)
      || (kind == 18 && root != ofstd::CanonicalJsonRoot::object)) {
    throw std::invalid_argument("canonical JSON root does not match ValueKind");
  }
}

const ofstd::CanonicalJsonTypeDescriptor& valueDescriptor(std::int32_t kind) {
  switch (kind) {
    case 1: return ofstd::kCanonicalJsonNullDescriptor;
    case 2: return ofstd::kCanonicalJsonBoolDescriptor;
    case 3:
    case 5:
    case 7: return ofstd::kCanonicalJsonInt32Descriptor;
    case 4:
    case 6:
    case 8: return ofstd::kCanonicalJsonUInt32Descriptor;
    case 9: return ofstd::kCanonicalJsonInt64Descriptor;
    case 10: return ofstd::kCanonicalJsonUInt64Descriptor;
    case 11: return ofstd::kCanonicalJsonFloat32Descriptor;
    case 12: return ofstd::kCanonicalJsonFloat64Descriptor;
    case 13:
    case 14: return ofstd::kCanonicalJsonStringDescriptor;
    case 15: return ofstd::kCanonicalJsonBytesDescriptor;
    default: throw std::invalid_argument("ValueKind has no scalar descriptor");
  }
}

ofstd::CanonicalJsonValue projectValue(const Value& value) {
  switch (value.kind) {
    case 1: return {};
    case 2: return ofstd::CanonicalJsonValue::boolean(value.scalarPayload != 0);
    case 3:
    case 5:
    case 7:
    case 9: return ofstd::CanonicalJsonValue::signedInteger(static_cast<std::int64_t>(value.scalarPayload));
    case 4:
    case 6:
    case 8:
    case 10: return ofstd::CanonicalJsonValue::unsignedInteger(value.scalarPayload);
    case 11: return ofstd::CanonicalJsonValue::number(
        std::bit_cast<float>(static_cast<std::uint32_t>(value.scalarPayload)));
    case 12: return ofstd::CanonicalJsonValue::number(std::bit_cast<double>(value.scalarPayload));
    case 13: {
      ofstd::ByteStorage encoded;
      const auto codePoint = static_cast<std::uint32_t>(value.scalarPayload);
      if (codePoint <= 0x7f) encoded.push_back(static_cast<std::uint8_t>(codePoint));
      else if (codePoint <= 0x7ff) {
        encoded.push_back(static_cast<std::uint8_t>(0xc0U | (codePoint >> 6)));
        encoded.push_back(static_cast<std::uint8_t>(0x80U | (codePoint & 0x3fU)));
      } else if (codePoint <= 0xffff) {
        encoded.push_back(static_cast<std::uint8_t>(0xe0U | (codePoint >> 12)));
        encoded.push_back(static_cast<std::uint8_t>(0x80U | ((codePoint >> 6) & 0x3fU)));
        encoded.push_back(static_cast<std::uint8_t>(0x80U | (codePoint & 0x3fU)));
      } else {
        encoded.push_back(static_cast<std::uint8_t>(0xf0U | (codePoint >> 18)));
        encoded.push_back(static_cast<std::uint8_t>(0x80U | ((codePoint >> 12) & 0x3fU)));
        encoded.push_back(static_cast<std::uint8_t>(0x80U | ((codePoint >> 6) & 0x3fU)));
        encoded.push_back(static_cast<std::uint8_t>(0x80U | (codePoint & 0x3fU)));
      }
      return ofstd::CanonicalJsonValue::string(std::string(encoded.begin(), encoded.end()));
    }
    case 14: return ofstd::CanonicalJsonValue::string(
        std::string(value.bytesPayload.begin(), value.bytesPayload.end()));
    case 15: return ofstd::CanonicalJsonValue::bytes(
        ofstd::ByteStorage(value.bytesPayload.begin(), value.bytesPayload.end()));
    default: throw std::invalid_argument("ValueKind has no scalar projection");
  }
}

bool hasCanonicalSignedPayload(std::uint64_t payload, std::uint32_t width) {
  if (width == 64) return true;
  const std::uint64_t valueMask = (UINT64_C(1) << width) - 1;
  const std::uint64_t signBit = UINT64_C(1) << (width - 1);
  const std::uint64_t high = payload & ~valueMask;
  return (payload & signBit) == 0 ? high == 0 : high == ~valueMask;
}

bool hasCanonicalUnsignedPayload(std::uint64_t payload, std::uint32_t width) {
  return width == 64 || (payload >> width) == 0;
}

void requireEmptyBytes(const std::vector<std::uint8_t>& bytes) {
  if (!bytes.empty()) throw std::invalid_argument("unused bytes carrier must be empty");
}

void validateValue(const Value& value) {
  if (ofstd::findValueKind(value.kind) == nullptr) throw std::invalid_argument("unknown ValueKind");
  if (value.bytesPayload.size() > kMaxPayloadBytes) {
    throw std::invalid_argument("value payload exceeds limit");
  }
  switch (value.kind) {
    case 1:
      if (value.scalarPayload != 0) throw std::invalid_argument("null scalar carrier must be zero");
      requireEmptyBytes(value.bytesPayload);
      return;
    case 2:
      if (value.scalarPayload > 1) throw std::invalid_argument("boolean carrier must be zero or one");
      requireEmptyBytes(value.bytesPayload);
      return;
    case 3:
      if (!hasCanonicalSignedPayload(value.scalarPayload, 8)) throw std::invalid_argument("noncanonical int8 carrier");
      requireEmptyBytes(value.bytesPayload);
      return;
    case 4:
      if (!hasCanonicalUnsignedPayload(value.scalarPayload, 8)) throw std::invalid_argument("noncanonical uint8 carrier");
      requireEmptyBytes(value.bytesPayload);
      return;
    case 5:
      if (!hasCanonicalSignedPayload(value.scalarPayload, 16)) throw std::invalid_argument("noncanonical int16 carrier");
      requireEmptyBytes(value.bytesPayload);
      return;
    case 6:
      if (!hasCanonicalUnsignedPayload(value.scalarPayload, 16)) throw std::invalid_argument("noncanonical uint16 carrier");
      requireEmptyBytes(value.bytesPayload);
      return;
    case 7:
      if (!hasCanonicalSignedPayload(value.scalarPayload, 32)) throw std::invalid_argument("noncanonical int32 carrier");
      requireEmptyBytes(value.bytesPayload);
      return;
    case 8:
      if (!hasCanonicalUnsignedPayload(value.scalarPayload, 32)) throw std::invalid_argument("noncanonical uint32 carrier");
      requireEmptyBytes(value.bytesPayload);
      return;
    case 9:
    case 10:
      requireEmptyBytes(value.bytesPayload);
      return;
    case 11:
      if ((value.scalarPayload >> 32) != 0
          || !std::isfinite(std::bit_cast<float>(static_cast<std::uint32_t>(value.scalarPayload)))) {
        throw std::invalid_argument("noncanonical float32 carrier");
      }
      requireEmptyBytes(value.bytesPayload);
      return;
    case 12:
      if (!std::isfinite(std::bit_cast<double>(value.scalarPayload))) {
        throw std::invalid_argument("nonfinite float64 carrier");
      }
      requireEmptyBytes(value.bytesPayload);
      return;
    case 13:
      if (value.scalarPayload > 0x10ffffU
          || (value.scalarPayload >= 0xd800U && value.scalarPayload <= 0xdfffU)) {
        throw std::invalid_argument("invalid Unicode code point");
      }
      requireEmptyBytes(value.bytesPayload);
      return;
    case 14:
      if (value.scalarPayload != 0) throw std::invalid_argument("string scalar carrier must be zero");
      ofstd::validateUtf8(value.bytesPayload, true);
      return;
    case 15:
      if (value.scalarPayload != 0) throw std::invalid_argument("bytes scalar carrier must be zero");
      return;
    case 16:
    case 17:
    case 18:
    case 19:
      if (value.scalarPayload != 0) throw std::invalid_argument("collection scalar carrier must be zero");
      validateCollectionJson(value.kind, value.bytesPayload,
                             kDefaultJsonMaxDepth, kDefaultJsonMaxNodes);
      return;
    default:
      throw std::invalid_argument("unknown ValueKind");
  }
}

}  // namespace

Value CollectionsCore::valueCreate(std::int32_t kind,
                                   std::uint64_t scalarPayload,
                                   const std::vector<std::uint8_t>& bytesPayload) const {
  Value value{kind, scalarPayload, bytesPayload};
  validateValue(value);
  return value;
}

std::uint64_t CollectionsCore::dequeCreate(std::int32_t elementKind,
                                           std::uint64_t maxEntries,
                                           std::uint64_t maxPayloadBytes) {
  std::lock_guard<std::mutex> lock(dequeMutex_);
  if (ofstd::findValueKind(elementKind) == nullptr) throw std::invalid_argument("unknown ValueKind");
  if (deques_.size() >= ofsl::runtime::limits::kHandlesPerInstanceMaxLightweightValueDefault) {
    throw std::bad_alloc();
  }
  const auto handle = nextHandle();
  deques_.emplace(handle, DequeState{elementKind, {maxEntries, maxPayloadBytes}, {}});
  return handle;
}

void CollectionsCore::dequeDestroy(std::uint64_t deque) {
  std::lock_guard<std::mutex> lock(dequeMutex_);
  if (deques_.erase(deque) != 1) throw std::invalid_argument("unknown Deque handle");
}

std::uint64_t CollectionsCore::dequeGetSize(std::uint64_t deque) const {
  std::lock_guard<std::mutex> lock(dequeMutex_);
  return static_cast<std::uint64_t>(requireDeque(deque).values.size());
}

void CollectionsCore::dequeClear(std::uint64_t deque) {
  std::lock_guard<std::mutex> lock(dequeMutex_);
  auto& state = requireDeque(deque);
  state.values.clear();
  state.limits.payloadBytes = 0;
}

void CollectionsCore::dequePush(std::uint64_t deque, std::int32_t end, const Value& value) {
  std::lock_guard<std::mutex> lock(dequeMutex_);
  if (end != 1 && end != 2) throw std::invalid_argument("unknown DequeEnd");
  const auto copied = valueClone(value);
  auto& state = requireDeque(deque);
  requireValueKind(copied, state.elementKind);
  requireCapacity(state.limits, state.values.size(), 1, 0, valuePayloadBytes(copied));
  if (state.nextPopToken == 0) throw std::bad_alloc();
  const auto token = state.nextPopToken++;
  if (end == 1) state.values.push_front({copied, token});
  else state.values.push_back({copied, token});
  state.limits.payloadBytes += valuePayloadBytes(copied);
}

std::optional<Value> CollectionsCore::dequePeek(std::uint64_t deque, std::int32_t end) const {
  std::lock_guard<std::mutex> lock(dequeMutex_);
  if (end != 1 && end != 2) throw std::invalid_argument("unknown DequeEnd");
  const auto& state = requireDeque(deque);
  if (state.values.empty()) return std::nullopt;
  return end == 1 ? state.values.front().value : state.values.back().value;
}

std::optional<Value> CollectionsCore::dequePop(std::uint64_t deque, std::int32_t end) {
  std::lock_guard<std::mutex> lock(dequeMutex_);
  if (end != 1 && end != 2) throw std::invalid_argument("unknown DequeEnd");
  auto& state = requireDeque(deque);
  if (state.values.empty()) return std::nullopt;
  Value selected = end == 1 ? state.values.front().value : state.values.back().value;
  state.limits.payloadBytes -= valuePayloadBytes(selected);
  if (end == 1) state.values.pop_front();
  else state.values.pop_back();
  return selected;
}

DequePopPreparation CollectionsCore::dequePopPrepare(
    std::uint64_t deque, std::int32_t end) {
  std::lock_guard<std::mutex> lock(dequeMutex_);
  if (end != 1 && end != 2) throw std::invalid_argument("unknown DequeEnd");
  auto& state = requireDeque(deque);
  if (state.values.empty()) return {};
  const auto& item = end == 1 ? state.values.front() : state.values.back();
  return {item.value, item.token};
}

std::int32_t CollectionsCore::dequePopCommit(
    std::uint64_t deque, std::int32_t end, std::uint64_t token) noexcept {
  if (token == 0 || (end != 1 && end != 2)) return OFSN_ERR_INVALID_ARG;
  std::lock_guard<std::mutex> lock(dequeMutex_);
  try {
    auto& state = requireDeque(deque);
    if (state.values.empty()) return OFSN_ERR_BUSY;
    const auto& item = end == 1 ? state.values.front() : state.values.back();
    if (item.token != token) return OFSN_ERR_BUSY;
    state.limits.payloadBytes -= valuePayloadBytes(item.value);
    if (end == 1) state.values.pop_front();
    else state.values.pop_back();
    return OFSN_OK;
  } catch (const std::invalid_argument&) {
    return OFSN_ERR_NOT_INITIALIZED;
  } catch (...) {
    return OFSN_ERR_INTERNAL;
  }
}

List CollectionsCore::listSort(const List& list, std::int32_t order,
                               std::uint64_t offset, std::uint64_t count) const {
  if (order != 1 && order != 2) throw std::invalid_argument("unknown SortOrder");
  requireHomogeneousOrderableList(list);
  requireRange(list.values.size(), offset, count);
  auto result = list;
  auto first = result.values.begin() + static_cast<std::ptrdiff_t>(offset);
  auto last = first + static_cast<std::ptrdiff_t>(count);
  std::stable_sort(first, last, [order](const auto& left, const auto& right) {
    const auto comparison = compareValues(left, right);
    return order == 1 ? comparison < 0 : comparison > 0;
  });
  return result;
}

std::optional<std::uint64_t> CollectionsCore::listBinarySearch(
    const List& list, const Value& value, std::int32_t order,
    std::uint64_t offset, std::uint64_t count) const {
  if (order != 1 && order != 2) throw std::invalid_argument("unknown SortOrder");
  requireHomogeneousOrderableList(list);
  const auto target = valueClone(value);
  const auto* targetDescriptor = ofstd::findValueKind(target.kind);
  if (targetDescriptor == nullptr || !targetDescriptor->orderable) {
    throw std::invalid_argument("List target ValueKind is not orderable");
  }
  if (!list.values.empty()) requireValueKind(target, list.values.front().kind);
  requireRange(list.values.size(), offset, count);
  auto first = list.values.begin() + static_cast<std::ptrdiff_t>(offset);
  auto last = first + static_cast<std::ptrdiff_t>(count);
  const auto found = std::lower_bound(first, last, target, [order](const auto& left, const auto& right) {
    const auto comparison = compareValues(left, right);
    return order == 1 ? comparison < 0 : comparison > 0;
  });
  if (found == last || !valuesEqual(*found, target)) return std::nullopt;
  return static_cast<std::uint64_t>(std::distance(list.values.cbegin(), found));
}

List CollectionsCore::listReverse(const List& list,
                                  std::uint64_t offset, std::uint64_t count) const {
  for (const auto& value : list.values) validateValue(value);
  requireRange(list.values.size(), offset, count);
  auto result = list;
  auto first = result.values.begin() + static_cast<std::ptrdiff_t>(offset);
  std::reverse(first, first + static_cast<std::ptrdiff_t>(count));
  return result;
}

List CollectionsCore::listRotate(const List& list,
                                 std::uint64_t offset, std::uint64_t count,
                                 std::int64_t distance) const {
  for (const auto& value : list.values) validateValue(value);
  requireRange(list.values.size(), offset, count);
  auto result = list;
  if (count == 0) return result;
  const auto signedCount = static_cast<std::int64_t>(count);
  const auto normalized = static_cast<std::uint64_t>((distance % signedCount + signedCount) % signedCount);
  auto first = result.values.begin() + static_cast<std::ptrdiff_t>(offset);
  auto last = first + static_cast<std::ptrdiff_t>(count);
  std::rotate(first, last - static_cast<std::ptrdiff_t>(normalized), last);
  return result;
}

bool CollectionsCore::listEqual(const List& left, const List& right) const {
  for (const auto& value : left.values) validateValue(value);
  for (const auto& value : right.values) validateValue(value);
  if (left.values.size() != right.values.size()) return false;
  return std::equal(left.values.begin(), left.values.end(), right.values.begin(), valuesEqual);
}

std::vector<std::uint8_t> CollectionsCore::valueEncodeCanonicalJson(const Value& value) const {
  const auto checked = valueClone(value);
  if (checked.kind >= 16 && checked.kind <= 19) return checked.bytesPayload;
  const auto encoded = ofstd::encodeCanonicalJsonValue(projectValue(checked), valueDescriptor(checked.kind));
  return {encoded.begin(), encoded.end()};
}

Value CollectionsCore::valueDecodeCanonicalJson(std::int32_t expectedKind,
                                                const std::vector<std::uint8_t>& payload,
                                                std::uint32_t maxDepth,
                                                std::uint64_t maxNodes,
                                                std::uint64_t maxBytes) const {
  if (ofstd::findValueKind(expectedKind) == nullptr) throw std::invalid_argument("unknown ValueKind");
  if (payload.size() > maxBytes || payload.size() > kMaxPayloadBytes) {
    throw std::invalid_argument("canonical JSON payload exceeds limit");
  }
  ofstd::ByteStorage owned(payload.begin(), payload.end());
  static_cast<void>(ofstd::validateCanonicalJson(owned, maxDepth, maxNodes));
  if (expectedKind >= 16 && expectedKind <= 19) {
    validateCollectionJson(expectedKind, payload, maxDepth, maxNodes);
    return valueCreate(expectedKind, 0, payload);
  }
  const auto typed = ofstd::decodeCanonicalJsonValue(owned, valueDescriptor(expectedKind), maxDepth, maxNodes);
  switch (expectedKind) {
    case 1: return valueCreate(expectedKind, 0, {});
    case 2: return valueCreate(expectedKind, typed.booleanValue ? 1 : 0, {});
    case 3:
    case 5:
    case 7:
    case 9: return valueCreate(expectedKind, static_cast<std::uint64_t>(typed.signedValue), {});
    case 4:
    case 6:
    case 8:
    case 10: return valueCreate(expectedKind, typed.unsignedValue, {});
    case 11: return valueCreate(expectedKind,
        std::bit_cast<std::uint32_t>(static_cast<float>(typed.numberValue)), {});
    case 12: return valueCreate(expectedKind, std::bit_cast<std::uint64_t>(typed.numberValue), {});
    case 13: {
      const ofstd::ByteStorage decoded(typed.stringValue.begin(), typed.stringValue.end());
      const auto codePoint = ofstd::decodeUtf8CodePoint(decoded, 0);
      if (codePoint.width != decoded.size()) throw std::invalid_argument("single code point expected");
      return valueCreate(expectedKind, codePoint.value, {});
    }
    case 14: return valueCreate(expectedKind, 0,
        {typed.stringValue.begin(), typed.stringValue.end()});
    case 15: return valueCreate(expectedKind, 0,
        {typed.bytesValue.begin(), typed.bytesValue.end()});
    default: throw std::invalid_argument("unknown ValueKind");
  }
}

std::uint64_t CollectionsCore::valuePayloadBytes(const Value& value) noexcept {
  return static_cast<std::uint64_t>(value.bytesPayload.size());
}

void CollectionsCore::requireValueKind(const Value& value, std::int32_t expectedKind) {
  if (value.kind != expectedKind) throw std::invalid_argument("ValueKind does not match collection type");
}

bool CollectionsCore::valuesEqual(const Value& left, const Value& right) noexcept {
  return left.kind == right.kind
      && left.scalarPayload == right.scalarPayload
      && left.bytesPayload == right.bytesPayload;
}

int CollectionsCore::compareValues(const Value& left, const Value& right) {
  requireValueKind(right, left.kind);
  const auto scalarComparison = [](const auto& lhs, const auto& rhs) {
    return lhs < rhs ? -1 : lhs > rhs ? 1 : 0;
  };
  switch (left.kind) {
    case 2:
    case 4:
    case 6:
    case 8:
    case 10:
    case 13:
      return scalarComparison(left.scalarPayload, right.scalarPayload);
    case 3:
    case 5:
    case 7:
    case 9:
      return scalarComparison(static_cast<std::int64_t>(left.scalarPayload),
                              static_cast<std::int64_t>(right.scalarPayload));
    case 11:
      return scalarComparison(
          std::bit_cast<float>(static_cast<std::uint32_t>(left.scalarPayload)),
          std::bit_cast<float>(static_cast<std::uint32_t>(right.scalarPayload)));
    case 12:
      return scalarComparison(std::bit_cast<double>(left.scalarPayload),
                              std::bit_cast<double>(right.scalarPayload));
    case 14:
    case 15:
      if (left.bytesPayload == right.bytesPayload) return 0;
      return std::lexicographical_compare(
          left.bytesPayload.begin(), left.bytesPayload.end(),
          right.bytesPayload.begin(), right.bytesPayload.end()) ? -1 : 1;
    default:
      throw std::invalid_argument("ValueKind is not orderable");
  }
}

void CollectionsCore::requireCapacity(const CollectionLimits& limits,
                                      std::uint64_t currentEntries,
                                      std::uint64_t entryDelta,
                                      std::uint64_t oldPayload,
                                      std::uint64_t newPayload) {
  if (entryDelta > limits.maxEntries || currentEntries > limits.maxEntries - entryDelta) {
    throw std::invalid_argument("collection entry limit exceeded");
  }
  if (oldPayload > limits.payloadBytes) {
    throw std::invalid_argument("collection payload accounting is invalid");
  }
  const auto retainedPayload = limits.payloadBytes - oldPayload;
  if (newPayload > limits.maxPayloadBytes || retainedPayload > limits.maxPayloadBytes - newPayload) {
    throw std::invalid_argument("collection payload limit exceeded");
  }
}

void CollectionsCore::requireRange(std::uint64_t size,
                                   std::uint64_t offset,
                                   std::uint64_t count) {
  if (offset > size || count > size - offset) {
    throw std::invalid_argument("List range out of bounds");
  }
  const auto maxDistance = static_cast<std::uint64_t>(
      std::numeric_limits<std::vector<Value>::difference_type>::max());
  if (offset > maxDistance || count > maxDistance || offset > maxDistance - count) {
    throw std::invalid_argument("List range exceeds iterator distance");
  }
}

void CollectionsCore::requireHomogeneousOrderableList(const List& list) {
  if (list.values.empty()) return;
  const auto kind = list.values.front().kind;
  const auto* descriptor = ofstd::findValueKind(kind);
  if (descriptor == nullptr || !descriptor->orderable) {
    throw std::invalid_argument("List ValueKind is not orderable");
  }
  for (const auto& value : list.values) {
    validateValue(value);
    requireValueKind(value, kind);
  }
}

CollectionsCore::DequeState& CollectionsCore::requireDeque(std::uint64_t deque) {
  const auto found = deques_.find(deque);
  if (found == deques_.end()) throw std::invalid_argument("unknown Deque handle");
  return found->second;
}

const CollectionsCore::DequeState& CollectionsCore::requireDeque(std::uint64_t deque) const {
  const auto found = deques_.find(deque);
  if (found == deques_.end()) throw std::invalid_argument("unknown Deque handle");
  return found->second;
}

std::uint64_t CollectionsCore::nextHandle() {
  if (nextHandle_ == 0) throw std::bad_alloc();
  return nextHandle_++;
}

}  // namespace ofsl::collections

