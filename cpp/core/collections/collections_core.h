#ifndef OPENFSN_OFSL_CPP_CORE_COLLECTIONS_COLLECTIONS_CORE_H_
#define OPENFSN_OFSL_CPP_CORE_COLLECTIONS_COLLECTIONS_CORE_H_

// @aiep ofsl-ofstd-v2-0-0-breaking-public-surface-upgrade-plan#feature/ofstd-wave1

#include <cstdint>
#include <deque>
#include <map>
#include <mutex>
#include <optional>
#include <vector>

namespace ofsl::collections {

// 宿主值采用拥有型字段，避免跨 ABI 保留宿主对象引用或借用内存。
struct Value final {
  std::int32_t kind = 1;
  std::uint64_t scalarPayload = 0;
  std::vector<std::uint8_t> bytesPayload;
};

struct List final {
  std::vector<Value> values;
};

struct Map final {
  std::vector<Value> keys;
  std::vector<Value> values;
};

struct Set final {
  std::vector<Value> values;
};

struct DequePopPreparation final {
  std::optional<Value> value;
  std::uint64_t token = 0;
};

class CollectionsCore final {
public:
  Value valueCreate(std::int32_t kind,
                    std::uint64_t scalarPayload,
                    const std::vector<std::uint8_t>& bytesPayload) const;
  Value valueClone(const Value& value) const;
  std::int32_t valueGetKind(const Value& value) const;
  std::uint64_t valueGetScalar(const Value& value) const;
  std::vector<std::uint8_t> valueCopyBytes(const Value& value) const;

  std::uint64_t dequeCreate(std::int32_t elementKind,
                            std::uint64_t maxEntries,
                            std::uint64_t maxPayloadBytes);
  void dequeDestroy(std::uint64_t deque);
  std::uint64_t dequeGetSize(std::uint64_t deque) const;
  void dequeClear(std::uint64_t deque);
  void dequePush(std::uint64_t deque, std::int32_t end, const Value& value);
  std::optional<Value> dequePeek(std::uint64_t deque, std::int32_t end) const;
  std::optional<Value> dequePop(std::uint64_t deque, std::int32_t end);
  DequePopPreparation dequePopPrepare(std::uint64_t deque, std::int32_t end);
  std::int32_t dequePopCommit(std::uint64_t deque, std::int32_t end,
                              std::uint64_t token) noexcept;

  List listSort(const List& list, std::int32_t order,
                std::uint64_t offset, std::uint64_t count) const;
  std::optional<std::uint64_t> listBinarySearch(
      const List& list, const Value& value, std::int32_t order,
      std::uint64_t offset, std::uint64_t count) const;
  List listReverse(const List& list, std::uint64_t offset, std::uint64_t count) const;
  List listRotate(const List& list, std::uint64_t offset,
                  std::uint64_t count, std::int64_t distance) const;
  bool listEqual(const List& left, const List& right) const;

  std::vector<std::uint8_t> valueEncodeCanonicalJson(const Value& value) const;
  Value valueDecodeCanonicalJson(std::int32_t expectedKind,
                                 const std::vector<std::uint8_t>& payload,
                                 std::uint32_t maxDepth,
                                 std::uint64_t maxNodes,
                                 std::uint64_t maxBytes) const;

  std::vector<std::uint8_t> jsonCanonicalize(const std::uint8_t* input,
                                             std::uint64_t inputLength,
                                             std::uint32_t maxDepth,
                                             std::uint64_t maxNodes,
                                             std::uint64_t maxBytes) const;
  std::vector<std::uint8_t> jsonFormat(const std::uint8_t* input,
                                       std::uint64_t inputLength,
                                       std::uint8_t indentSpaces,
                                       std::uint32_t maxDepth,
                                       std::uint64_t maxNodes,
                                       std::uint64_t maxBytes) const;

private:
  struct CollectionLimits final {
    std::uint64_t maxEntries;
    std::uint64_t maxPayloadBytes;
    std::uint64_t payloadBytes = 0;
  };

  struct DequeState final {
    struct Item final {
      Value value;
      std::uint64_t token;
    };

    std::int32_t elementKind;
    CollectionLimits limits;
    std::deque<Item> values;
    std::uint64_t nextPopToken = 1;
  };

  static std::uint64_t valuePayloadBytes(const Value& value) noexcept;
  static void requireValueKind(const Value& value, std::int32_t expectedKind);
  static bool valuesEqual(const Value& left, const Value& right) noexcept;
  static int compareValues(const Value& left, const Value& right);
  static void requireCapacity(const CollectionLimits& limits,
                              std::uint64_t currentEntries,
                              std::uint64_t entryDelta,
                              std::uint64_t oldPayload,
                              std::uint64_t newPayload);
  static void requireRange(std::uint64_t size,
                           std::uint64_t offset,
                           std::uint64_t count);
  static void requireHomogeneousOrderableList(const List& list);

  DequeState& requireDeque(std::uint64_t deque);
  const DequeState& requireDeque(std::uint64_t deque) const;
  std::uint64_t nextHandle();

  std::uint64_t nextHandle_ = 1;
  mutable std::mutex dequeMutex_;
  std::map<std::uint64_t, DequeState> deques_;
};

}  // namespace ofsl::collections

#include "../../runtime/ofsn_status.h"

namespace ofsl::collections {

ofsn_status_t ownerCleanup() noexcept;

}  // namespace ofsl::collections

#include "../ofstd/ofstd_storage.h"

namespace ofsl::collections {

// 有序键值映射与确定性最小堆优先队列值类型。
struct OrderedMapEntry final {
  ofsl::ofstd::TextStorage key;
  ofsl::ofstd::TextStorage valueJson;
};

struct PriorityQueueItem final {
  std::int64_t priority = 0;
  std::uint64_t sequence = 0;
  ofsl::ofstd::TextStorage payloadJson;
};

struct PriorityQueuePopResult final {
  ofsl::ofstd::Optional<PriorityQueueItem> popped;
  ofsl::ofstd::ValueStorage<PriorityQueueItem> remaining;
};

// BitSet 纯值位图内部核心实现（collections_bitset_core.cpp）。
ofsn_status_t bitSetCreateCore(
    std::uint32_t bitCapacity,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;
ofsn_status_t bitSetSetCore(
    const std::uint8_t* bits, std::uint64_t bitsLength,
    std::uint32_t bitIndex, std::int32_t value,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;
ofsn_status_t bitSetGetCore(
    const std::uint8_t* bits, std::uint64_t bitsLength,
    std::uint32_t bitIndex, std::int32_t* outValue) noexcept;
ofsn_status_t bitSetCountCore(
    const std::uint8_t* bits, std::uint64_t bitsLength,
    std::uint32_t* outValue) noexcept;
ofsn_status_t bitSetAndCore(
    const std::uint8_t* left, std::uint64_t leftLength,
    const std::uint8_t* right, std::uint64_t rightLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;
ofsn_status_t bitSetOrCore(
    const std::uint8_t* left, std::uint64_t leftLength,
    const std::uint8_t* right, std::uint64_t rightLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;
ofsn_status_t bitSetXorCore(
    const std::uint8_t* left, std::uint64_t leftLength,
    const std::uint8_t* right, std::uint64_t rightLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;

// OrderedMap / OrderedSet / PriorityQueue 内部核心实现（collections_ordered_core.cpp）。
ofsn_status_t orderedMapSetCore(
    const std::uint8_t* entries, std::uint64_t entriesLength,
    const char* key, std::uint64_t keyLength,
    const char* valueJson, std::uint64_t valueJsonLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;
ofsn_status_t orderedMapGetCore(
    const std::uint8_t* entries, std::uint64_t entriesLength,
    const char* key, std::uint64_t keyLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength,
    std::int32_t* present) noexcept;
ofsn_status_t orderedMapDeleteCore(
    const std::uint8_t* entries, std::uint64_t entriesLength,
    const char* key, std::uint64_t keyLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;
ofsn_status_t orderedMapRangeCore(
    const std::uint8_t* entries, std::uint64_t entriesLength,
    const char* minKey, std::uint64_t minKeyLength,
    const char* maxKey, std::uint64_t maxKeyLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;

ofsn_status_t orderedSetInsertCore(
    const std::uint8_t* items, std::uint64_t itemsLength,
    const char* value, std::uint64_t valueLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;
ofsn_status_t orderedSetDeleteCore(
    const std::uint8_t* items, std::uint64_t itemsLength,
    const char* value, std::uint64_t valueLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;
ofsn_status_t orderedSetHasCore(
    const std::uint8_t* items, std::uint64_t itemsLength,
    const char* value, std::uint64_t valueLength,
    std::int32_t* outValue) noexcept;
ofsn_status_t orderedSetRangeCore(
    const std::uint8_t* items, std::uint64_t itemsLength,
    const char* minValue, std::uint64_t minValueLength,
    const char* maxValue, std::uint64_t maxValueLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;

ofsn_status_t priorityQueuePushCore(
    const std::uint8_t* items, std::uint64_t itemsLength,
    std::int64_t priority,
    const char* payloadJson, std::uint64_t payloadJsonLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;
ofsn_status_t priorityQueuePeekCore(
    const std::uint8_t* items, std::uint64_t itemsLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength,
    std::int32_t* present) noexcept;
ofsn_status_t priorityQueuePopCore(
    const std::uint8_t* items, std::uint64_t itemsLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;

}  // namespace ofsl::collections

#endif
