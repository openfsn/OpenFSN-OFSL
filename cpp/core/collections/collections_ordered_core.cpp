// @aiep ofsl-plan-0014-v222-async-model-and-stdlib-core#feature/wave1c-ofstd-decimal-collections-text
// collections 增量核心实现：OrderedMap、OrderedSet 与确定性最小堆 PriorityQueue（复用 OFSTD 存储，零未授权 STL）。

#include "collections_core.h"

#include "../../runtime/ofsn_exception_status.h"
#include "../../runtime/ofsn_status.h"

#include <algorithm>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <limits>
#include <utility>

namespace ofsl::collections {

// 由 Generator 在 collections_c_api 中生成的 Canonical JSON 编解码器声明。
ofsn_status_t generatedCanonicalDecodeOrderedMapSetEntries(
    const std::uint8_t*, std::uint64_t, ofsl::ofstd::ValueStorage<OrderedMapEntry>*) noexcept;
ofsn_status_t generatedCanonicalEncodeOrderedMapSetResult(
    const ofsl::ofstd::ValueStorage<OrderedMapEntry>&,
    std::uint8_t*, std::uint64_t, std::uint64_t*) noexcept;
ofsn_status_t generatedCanonicalDecodeOrderedMapGetEntries(
    const std::uint8_t*, std::uint64_t, ofsl::ofstd::ValueStorage<OrderedMapEntry>*) noexcept;
ofsn_status_t generatedCanonicalDecodeOrderedMapDeleteEntries(
    const std::uint8_t*, std::uint64_t, ofsl::ofstd::ValueStorage<OrderedMapEntry>*) noexcept;
ofsn_status_t generatedCanonicalEncodeOrderedMapDeleteResult(
    const ofsl::ofstd::ValueStorage<OrderedMapEntry>&,
    std::uint8_t*, std::uint64_t, std::uint64_t*) noexcept;
ofsn_status_t generatedCanonicalDecodeOrderedMapRangeEntries(
    const std::uint8_t*, std::uint64_t, ofsl::ofstd::ValueStorage<OrderedMapEntry>*) noexcept;
ofsn_status_t generatedCanonicalEncodeOrderedMapRangeResult(
    const ofsl::ofstd::ValueStorage<OrderedMapEntry>&,
    std::uint8_t*, std::uint64_t, std::uint64_t*) noexcept;

ofsn_status_t generatedCanonicalDecodeOrderedSetInsertItems(
    const std::uint8_t*, std::uint64_t, ofsl::ofstd::ValueStorage<ofsl::ofstd::TextStorage>*) noexcept;
ofsn_status_t generatedCanonicalEncodeOrderedSetInsertResult(
    const ofsl::ofstd::ValueStorage<ofsl::ofstd::TextStorage>&,
    std::uint8_t*, std::uint64_t, std::uint64_t*) noexcept;
ofsn_status_t generatedCanonicalDecodeOrderedSetDeleteItems(
    const std::uint8_t*, std::uint64_t, ofsl::ofstd::ValueStorage<ofsl::ofstd::TextStorage>*) noexcept;
ofsn_status_t generatedCanonicalEncodeOrderedSetDeleteResult(
    const ofsl::ofstd::ValueStorage<ofsl::ofstd::TextStorage>&,
    std::uint8_t*, std::uint64_t, std::uint64_t*) noexcept;
ofsn_status_t generatedCanonicalDecodeOrderedSetHasItems(
    const std::uint8_t*, std::uint64_t, ofsl::ofstd::ValueStorage<ofsl::ofstd::TextStorage>*) noexcept;
ofsn_status_t generatedCanonicalDecodeOrderedSetRangeItems(
    const std::uint8_t*, std::uint64_t, ofsl::ofstd::ValueStorage<ofsl::ofstd::TextStorage>*) noexcept;
ofsn_status_t generatedCanonicalEncodeOrderedSetRangeResult(
    const ofsl::ofstd::ValueStorage<ofsl::ofstd::TextStorage>&,
    std::uint8_t*, std::uint64_t, std::uint64_t*) noexcept;

ofsn_status_t generatedCanonicalDecodePriorityQueuePushItems(
    const std::uint8_t*, std::uint64_t, ofsl::ofstd::ValueStorage<PriorityQueueItem>*) noexcept;
ofsn_status_t generatedCanonicalEncodePriorityQueuePushResult(
    const ofsl::ofstd::ValueStorage<PriorityQueueItem>&,
    std::uint8_t*, std::uint64_t, std::uint64_t*) noexcept;
ofsn_status_t generatedCanonicalDecodePriorityQueuePeekItems(
    const std::uint8_t*, std::uint64_t, ofsl::ofstd::ValueStorage<PriorityQueueItem>*) noexcept;
ofsn_status_t generatedCanonicalEncodeOptionalPriorityQueueItem(
    const ofsl::ofstd::Optional<PriorityQueueItem>&,
    std::uint8_t*, std::uint64_t, std::uint64_t*) noexcept;
ofsn_status_t generatedCanonicalDecodePriorityQueuePopItems(
    const std::uint8_t*, std::uint64_t, ofsl::ofstd::ValueStorage<PriorityQueueItem>*) noexcept;
ofsn_status_t generatedCanonicalEncodePriorityQueuePopResult(
    const PriorityQueuePopResult&,
    std::uint8_t*, std::uint64_t, std::uint64_t*) noexcept;

namespace {

// 无符号 UTF-8 字节字典序比较（跨平台确定性，不受 char 符号性影响）。
int compareUtf8Bytes(
    const char* a, std::size_t aLen,
    const char* b, std::size_t bLen) noexcept {
  const std::size_t common = aLen < bLen ? aLen : bLen;
  if (common != 0U) {
    const int cmp = std::memcmp(a, b, common);
    if (cmp != 0) return cmp < 0 ? -1 : 1;
  }
  if (aLen == bLen) return 0;
  return aLen < bLen ? -1 : 1;
}

bool lessUtf8Text(
    const ofsl::ofstd::TextStorage& a,
    const ofsl::ofstd::TextStorage& b) noexcept {
  return compareUtf8Bytes(a.data(), a.size(), b.data(), b.size()) < 0;
}

// 规范化 OrderedMap 条目：按 key 严格升序去重（后出现覆盖先出现）。
void canonicalizeMapEntries(ofsl::ofstd::ValueStorage<OrderedMapEntry>& entries) {
  bool strictlySorted = true;
  for (std::size_t i = 1U; i < entries.size(); ++i) {
    if (!lessUtf8Text(entries[i - 1U].key, entries[i].key)) {
      strictlySorted = false;
      break;
    }
  }
  if (strictlySorted) return;

  std::stable_sort(entries.begin(), entries.end(),
      [](const OrderedMapEntry& lhs, const OrderedMapEntry& rhs) noexcept {
        return lessUtf8Text(lhs.key, rhs.key);
      });
  std::size_t writeIdx = 0U;
  for (std::size_t readIdx = 0U; readIdx < entries.size(); ++readIdx) {
    if (writeIdx > 0U && entries[writeIdx - 1U].key == entries[readIdx].key) {
      entries[writeIdx - 1U] = std::move(entries[readIdx]);
    } else {
      if (writeIdx != readIdx) entries[writeIdx] = std::move(entries[readIdx]);
      ++writeIdx;
    }
  }
  entries.resize(writeIdx);
}

// 规范化 OrderedSet 条目：按元素 UTF-8 字典序严格升序去重。
void canonicalizeSetItems(ofsl::ofstd::ValueStorage<ofsl::ofstd::TextStorage>& items) {
  bool strictlySorted = true;
  for (std::size_t i = 1U; i < items.size(); ++i) {
    if (!lessUtf8Text(items[i - 1U], items[i])) {
      strictlySorted = false;
      break;
    }
  }
  if (strictlySorted) return;

  std::sort(items.begin(), items.end(), lessUtf8Text);
  items.erase(std::unique(items.begin(), items.end()), items.end());
}

// 优先队列比较器：priority 升序，相同时 sequence 升序保证 FIFO 稳定。
bool pqLess(const PriorityQueueItem& a, const PriorityQueueItem& b) noexcept {
  if (a.priority != b.priority) return a.priority < b.priority;
  return a.sequence < b.sequence;
}

// 最小堆下沉（用于最小堆原语维护）。
void minHeapSiftDown(
    ofsl::ofstd::ValueStorage<PriorityQueueItem>& heap,
    std::size_t index,
    std::size_t count) noexcept {
  while (true) {
    const std::size_t left = index * 2U + 1U;
    if (left >= count) break;
    std::size_t smallest = left;
    const std::size_t right = left + 1U;
    if (right < count && pqLess(heap[right], heap[left])) {
      smallest = right;
    }
    if (!pqLess(heap[smallest], heap[index])) break;
    std::swap(heap[index], heap[smallest]);
    index = smallest;
  }
}

void minHeapBuild(ofsl::ofstd::ValueStorage<PriorityQueueItem>& heap) noexcept {
  if (heap.size() <= 1U) return;
  for (std::size_t i = heap.size() / 2U; i > 0U; --i) {
    minHeapSiftDown(heap, i - 1U, heap.size());
  }
}

// 通过最小堆提取确定性升序序列（索引 0 恒为最小元素，且序列天然满足最小堆性质与全局有序）。
void canonicalizePriorityQueue(ofsl::ofstd::ValueStorage<PriorityQueueItem>& items) {
  if (items.size() <= 1U) return;
  minHeapBuild(items);
  ofsl::ofstd::ValueStorage<PriorityQueueItem> sorted;
  sorted.reserve(items.size());
  std::size_t count = items.size();
  while (count > 0U) {
    sorted.push_back(std::move(items[0U]));
    --count;
    if (count > 0U) {
      items[0U] = std::move(items[count]);
      minHeapSiftDown(items, 0U, count);
    }
  }
  items = std::move(sorted);
}

ofsn_status_t writeTwoPhaseText(
    const ofsl::ofstd::TextStorage& text,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  if (requiredLength == nullptr) return OFSN_ERR_NULL_PTR;
  if (output == nullptr && capacity != 0U) return OFSN_ERR_NULL_PTR;
  const std::uint64_t len = static_cast<std::uint64_t>(text.size());
  *requiredLength = len;
  if (output == nullptr && capacity == 0U) return OFSN_OK;
  if (capacity < len) return OFSN_ERR_BUFFER_TOO_SMALL;
  if (len != 0U) std::memcpy(output, text.data(), text.size());
  return OFSN_OK;
}

}  // namespace

ofsn_status_t orderedMapSetCore(
    const std::uint8_t* entries, std::uint64_t entriesLength,
    const char* key, std::uint64_t keyLength,
    const char* valueJson, std::uint64_t valueJsonLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  ofsn_status_t innerStatus = OFSN_OK;
  const auto exStatus = ofsl::runtime::invokeWithExceptionStatus([&] {
    ofsl::ofstd::ValueStorage<OrderedMapEntry> list;
    const auto st = generatedCanonicalDecodeOrderedMapSetEntries(entries, entriesLength, &list);
    if (st != OFSN_OK) {
      innerStatus = st;
      return;
    }
    canonicalizeMapEntries(list);

    ofsl::ofstd::TextStorage keyStr(key != nullptr ? key : "", static_cast<std::size_t>(keyLength));
    ofsl::ofstd::TextStorage valStr(
        valueJson != nullptr ? valueJson : "", static_cast<std::size_t>(valueJsonLength));

    const auto it = std::lower_bound(list.begin(), list.end(), keyStr,
        [](const OrderedMapEntry& entry, const ofsl::ofstd::TextStorage& target) noexcept {
          return lessUtf8Text(entry.key, target);
        });
    if (it != list.end() && it->key == keyStr) {
      it->valueJson = std::move(valStr);
    } else {
      list.insert(it, OrderedMapEntry{std::move(keyStr), std::move(valStr)});
    }
    innerStatus = generatedCanonicalEncodeOrderedMapSetResult(list, output, capacity, requiredLength);
  });
  return exStatus != OFSN_OK ? exStatus : innerStatus;
}

ofsn_status_t orderedMapGetCore(
    const std::uint8_t* entries, std::uint64_t entriesLength,
    const char* key, std::uint64_t keyLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength,
    std::int32_t* present) noexcept {
  if (requiredLength == nullptr || present == nullptr) return OFSN_ERR_NULL_PTR;
  ofsn_status_t innerStatus = OFSN_OK;
  const auto exStatus = ofsl::runtime::invokeWithExceptionStatus([&] {
    ofsl::ofstd::ValueStorage<OrderedMapEntry> list;
    const auto st = generatedCanonicalDecodeOrderedMapGetEntries(entries, entriesLength, &list);
    if (st != OFSN_OK) {
      innerStatus = st;
      return;
    }
    canonicalizeMapEntries(list);

    ofsl::ofstd::TextStorage keyStr(key != nullptr ? key : "", static_cast<std::size_t>(keyLength));
    const auto it = std::lower_bound(list.begin(), list.end(), keyStr,
        [](const OrderedMapEntry& entry, const ofsl::ofstd::TextStorage& target) noexcept {
          return lessUtf8Text(entry.key, target);
        });
    if (it == list.end() || it->key != keyStr) {
      *requiredLength = 0U;
      *present = 0;
      innerStatus = OFSN_OK;
      return;
    }
    const auto writeSt = writeTwoPhaseText(it->valueJson, output, capacity, requiredLength);
    if (writeSt == OFSN_OK) *present = 1;
    innerStatus = writeSt;
  });
  return exStatus != OFSN_OK ? exStatus : innerStatus;
}

ofsn_status_t orderedMapDeleteCore(
    const std::uint8_t* entries, std::uint64_t entriesLength,
    const char* key, std::uint64_t keyLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  ofsn_status_t innerStatus = OFSN_OK;
  const auto exStatus = ofsl::runtime::invokeWithExceptionStatus([&] {
    ofsl::ofstd::ValueStorage<OrderedMapEntry> list;
    const auto st = generatedCanonicalDecodeOrderedMapDeleteEntries(entries, entriesLength, &list);
    if (st != OFSN_OK) {
      innerStatus = st;
      return;
    }
    canonicalizeMapEntries(list);

    ofsl::ofstd::TextStorage keyStr(key != nullptr ? key : "", static_cast<std::size_t>(keyLength));
    const auto it = std::lower_bound(list.begin(), list.end(), keyStr,
        [](const OrderedMapEntry& entry, const ofsl::ofstd::TextStorage& target) noexcept {
          return lessUtf8Text(entry.key, target);
        });
    if (it != list.end() && it->key == keyStr) {
      list.erase(it);
    }
    innerStatus = generatedCanonicalEncodeOrderedMapDeleteResult(list, output, capacity, requiredLength);
  });
  return exStatus != OFSN_OK ? exStatus : innerStatus;
}

ofsn_status_t orderedMapRangeCore(
    const std::uint8_t* entries, std::uint64_t entriesLength,
    const char* minKey, std::uint64_t minKeyLength,
    const char* maxKey, std::uint64_t maxKeyLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  ofsn_status_t innerStatus = OFSN_OK;
  const auto exStatus = ofsl::runtime::invokeWithExceptionStatus([&] {
    ofsl::ofstd::ValueStorage<OrderedMapEntry> list;
    const auto st = generatedCanonicalDecodeOrderedMapRangeEntries(entries, entriesLength, &list);
    if (st != OFSN_OK) {
      innerStatus = st;
      return;
    }
    canonicalizeMapEntries(list);

    ofsl::ofstd::TextStorage minStr(minKey != nullptr ? minKey : "", static_cast<std::size_t>(minKeyLength));
    ofsl::ofstd::TextStorage maxStr(maxKey != nullptr ? maxKey : "", static_cast<std::size_t>(maxKeyLength));
    ofsl::ofstd::ValueStorage<OrderedMapEntry> result;
    if (!lessUtf8Text(maxStr, minStr)) {
      const auto beginIt = std::lower_bound(list.begin(), list.end(), minStr,
          [](const OrderedMapEntry& entry, const ofsl::ofstd::TextStorage& target) noexcept {
            return lessUtf8Text(entry.key, target);
          });
      for (auto it = beginIt; it != list.end(); ++it) {
        if (lessUtf8Text(maxStr, it->key)) break;
        result.push_back(*it);
      }
    }
    innerStatus = generatedCanonicalEncodeOrderedMapRangeResult(result, output, capacity, requiredLength);
  });
  return exStatus != OFSN_OK ? exStatus : innerStatus;
}

ofsn_status_t orderedSetInsertCore(
    const std::uint8_t* items, std::uint64_t itemsLength,
    const char* value, std::uint64_t valueLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  ofsn_status_t innerStatus = OFSN_OK;
  const auto exStatus = ofsl::runtime::invokeWithExceptionStatus([&] {
    ofsl::ofstd::ValueStorage<ofsl::ofstd::TextStorage> list;
    const auto st = generatedCanonicalDecodeOrderedSetInsertItems(items, itemsLength, &list);
    if (st != OFSN_OK) {
      innerStatus = st;
      return;
    }
    canonicalizeSetItems(list);

    ofsl::ofstd::TextStorage valStr(value != nullptr ? value : "", static_cast<std::size_t>(valueLength));
    const auto it = std::lower_bound(list.begin(), list.end(), valStr, lessUtf8Text);
    if (it == list.end() || *it != valStr) {
      list.insert(it, std::move(valStr));
    }
    innerStatus = generatedCanonicalEncodeOrderedSetInsertResult(list, output, capacity, requiredLength);
  });
  return exStatus != OFSN_OK ? exStatus : innerStatus;
}

ofsn_status_t orderedSetDeleteCore(
    const std::uint8_t* items, std::uint64_t itemsLength,
    const char* value, std::uint64_t valueLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  ofsn_status_t innerStatus = OFSN_OK;
  const auto exStatus = ofsl::runtime::invokeWithExceptionStatus([&] {
    ofsl::ofstd::ValueStorage<ofsl::ofstd::TextStorage> list;
    const auto st = generatedCanonicalDecodeOrderedSetDeleteItems(items, itemsLength, &list);
    if (st != OFSN_OK) {
      innerStatus = st;
      return;
    }
    canonicalizeSetItems(list);

    ofsl::ofstd::TextStorage valStr(value != nullptr ? value : "", static_cast<std::size_t>(valueLength));
    const auto it = std::lower_bound(list.begin(), list.end(), valStr, lessUtf8Text);
    if (it != list.end() && *it == valStr) {
      list.erase(it);
    }
    innerStatus = generatedCanonicalEncodeOrderedSetDeleteResult(list, output, capacity, requiredLength);
  });
  return exStatus != OFSN_OK ? exStatus : innerStatus;
}

ofsn_status_t orderedSetHasCore(
    const std::uint8_t* items, std::uint64_t itemsLength,
    const char* value, std::uint64_t valueLength,
    std::int32_t* outValue) noexcept {
  if (outValue == nullptr) return OFSN_ERR_NULL_PTR;
  ofsn_status_t innerStatus = OFSN_OK;
  const auto exStatus = ofsl::runtime::invokeWithExceptionStatus([&] {
    ofsl::ofstd::ValueStorage<ofsl::ofstd::TextStorage> list;
    const auto st = generatedCanonicalDecodeOrderedSetHasItems(items, itemsLength, &list);
    if (st != OFSN_OK) {
      innerStatus = st;
      return;
    }
    canonicalizeSetItems(list);

    ofsl::ofstd::TextStorage valStr(value != nullptr ? value : "", static_cast<std::size_t>(valueLength));
    const auto it = std::lower_bound(list.begin(), list.end(), valStr, lessUtf8Text);
    *outValue = (it != list.end() && *it == valStr) ? 1 : 0;
    innerStatus = OFSN_OK;
  });
  return exStatus != OFSN_OK ? exStatus : innerStatus;
}

ofsn_status_t orderedSetRangeCore(
    const std::uint8_t* items, std::uint64_t itemsLength,
    const char* minValue, std::uint64_t minValueLength,
    const char* maxValue, std::uint64_t maxValueLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  ofsn_status_t innerStatus = OFSN_OK;
  const auto exStatus = ofsl::runtime::invokeWithExceptionStatus([&] {
    ofsl::ofstd::ValueStorage<ofsl::ofstd::TextStorage> list;
    const auto st = generatedCanonicalDecodeOrderedSetRangeItems(items, itemsLength, &list);
    if (st != OFSN_OK) {
      innerStatus = st;
      return;
    }
    canonicalizeSetItems(list);

    ofsl::ofstd::TextStorage minStr(minValue != nullptr ? minValue : "", static_cast<std::size_t>(minValueLength));
    ofsl::ofstd::TextStorage maxStr(maxValue != nullptr ? maxValue : "", static_cast<std::size_t>(maxValueLength));
    ofsl::ofstd::ValueStorage<ofsl::ofstd::TextStorage> result;
    if (!lessUtf8Text(maxStr, minStr)) {
      const auto beginIt = std::lower_bound(list.begin(), list.end(), minStr, lessUtf8Text);
      for (auto it = beginIt; it != list.end(); ++it) {
        if (lessUtf8Text(maxStr, *it)) break;
        result.push_back(*it);
      }
    }
    innerStatus = generatedCanonicalEncodeOrderedSetRangeResult(result, output, capacity, requiredLength);
  });
  return exStatus != OFSN_OK ? exStatus : innerStatus;
}

ofsn_status_t priorityQueuePushCore(
    const std::uint8_t* items, std::uint64_t itemsLength,
    std::int64_t priority,
    const char* payloadJson, std::uint64_t payloadJsonLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  ofsn_status_t innerStatus = OFSN_OK;
  const auto exStatus = ofsl::runtime::invokeWithExceptionStatus([&] {
    ofsl::ofstd::ValueStorage<PriorityQueueItem> list;
    const auto st = generatedCanonicalDecodePriorityQueuePushItems(items, itemsLength, &list);
    if (st != OFSN_OK) {
      innerStatus = st;
      return;
    }
    std::uint64_t maxSeq = 0U;
    for (const auto& item : list) {
      if (item.sequence > maxSeq) maxSeq = item.sequence;
    }
    if (maxSeq == (std::numeric_limits<std::uint64_t>::max)()) {
      innerStatus = OFSN_ERR_INVALID_ARG;
      return;
    }
    PriorityQueueItem next{};
    next.priority = priority;
    next.sequence = maxSeq + 1ULL;
    next.payloadJson.assign(
        payloadJson != nullptr ? payloadJson : "",
        static_cast<std::size_t>(payloadJsonLength));
    list.push_back(std::move(next));
    canonicalizePriorityQueue(list);
    innerStatus = generatedCanonicalEncodePriorityQueuePushResult(list, output, capacity, requiredLength);
  });
  return exStatus != OFSN_OK ? exStatus : innerStatus;
}

ofsn_status_t priorityQueuePeekCore(
    const std::uint8_t* items, std::uint64_t itemsLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength,
    std::int32_t* present) noexcept {
  if (requiredLength == nullptr || present == nullptr) return OFSN_ERR_NULL_PTR;
  ofsn_status_t innerStatus = OFSN_OK;
  const auto exStatus = ofsl::runtime::invokeWithExceptionStatus([&] {
    ofsl::ofstd::ValueStorage<PriorityQueueItem> list;
    const auto st = generatedCanonicalDecodePriorityQueuePeekItems(items, itemsLength, &list);
    if (st != OFSN_OK) {
      innerStatus = st;
      return;
    }
    if (list.empty()) {
      *requiredLength = 0U;
      *present = 0;
      innerStatus = OFSN_OK;
      return;
    }
    minHeapBuild(list);
    ofsl::ofstd::Optional<PriorityQueueItem> top(list[0U]);
    const auto encSt = generatedCanonicalEncodeOptionalPriorityQueueItem(top, output, capacity, requiredLength);
    if (encSt == OFSN_OK) *present = 1;
    innerStatus = encSt;
  });
  return exStatus != OFSN_OK ? exStatus : innerStatus;
}

ofsn_status_t priorityQueuePopCore(
    const std::uint8_t* items, std::uint64_t itemsLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  ofsn_status_t innerStatus = OFSN_OK;
  const auto exStatus = ofsl::runtime::invokeWithExceptionStatus([&] {
    ofsl::ofstd::ValueStorage<PriorityQueueItem> list;
    const auto st = generatedCanonicalDecodePriorityQueuePopItems(items, itemsLength, &list);
    if (st != OFSN_OK) {
      innerStatus = st;
      return;
    }
    PriorityQueuePopResult res{};
    if (!list.empty()) {
      canonicalizePriorityQueue(list);
      res.popped = std::move(list[0U]);
      list.erase(list.begin());
      res.remaining = std::move(list);
    }
    innerStatus = generatedCanonicalEncodePriorityQueuePopResult(res, output, capacity, requiredLength);
  });
  return exStatus != OFSN_OK ? exStatus : innerStatus;
}

}  // namespace ofsl::collections
