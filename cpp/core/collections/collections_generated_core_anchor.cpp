#include "collections_core.h"

// @aiep ofsl-ofstd-v2-0-0-breaking-public-surface-upgrade-plan#feature/ofstd-wave1
// @aiep ofsl-ofstd-v2-0-0-breaking-public-surface-upgrade-plan#feature/ofstd-focused
// WHY：raw C carrier seam 保持稳定，唯一生成 adapter 负责 typed value 投影。
#include "../ofstd/ofstd_storage.h"
#include "../../c_api/ofsn_collections.h"
#include "../../runtime/ofsn_exception_status.h"
#include "../../runtime/ofsn_l0_security.hpp"
#include "../../runtime/ofsn_runtime_errors.h"
#include "../../runtime/ofsn_status.h"

#include <cstring>
#include <algorithm>
#include <condition_variable>
#include <cstddef>
#include <exception>
#include <limits>
#include <mutex>
#include <new>
#include <stdexcept>
#include <vector>

struct DequeEntry final {
  std::uint64_t handle = 0;
  std::size_t activeOperations = 0;
  std::size_t activeIndex = 0;
  bool closing = false;
};

using DequeHandleTable = ofsl::runtime::l0::GenerationalHandleTable<DequeEntry, 16U>;

struct CollectionsModuleOwner final {
  ofsl::collections::CollectionsCore core;
  std::mutex registryMutex;
  std::condition_variable registryCondition;
  std::size_t activeOperations = 0;
  bool destroying = false;
  // 使用 L0 分层代际句柄表 + 轻量内存值配额，销毁即释放槽位并递增代次，彻底消除 tombstone 泄漏与 ABA。
  DequeHandleTable table{
      ofsl::runtime::l0::resolveHandleLimit(ofsl::runtime::l0::HandleLimitProfile::LightweightDefault),
      DequeHandleTable::maxPlatformPointerGeneration()};
  std::vector<std::uint64_t> activeTokens;

  ~CollectionsModuleOwner() noexcept {
    std::unique_lock<std::mutex> lock(registryMutex);
    destroying = true;
    registryCondition.wait(lock, [this] { return activeOperations == 0; });
    for (const std::uint64_t token : activeTokens) {
      if (const auto* entry = table.borrow(token); entry != nullptr && entry->handle != 0) {
        try { core.dequeDestroy(entry->handle); } catch (...) {}
      }
      table.release(token);
    }
    activeTokens.clear();
  }
};

namespace ofsl::collections {

ofsn_status_t generatedCanonicalDecodeValue(
    const std::uint8_t*, std::uint64_t, Value*) noexcept;
ofsn_status_t generatedCanonicalEncodeValue(
    const Value&, std::uint8_t*, std::uint64_t, std::uint64_t*) noexcept;
ofsn_status_t generatedCanonicalDecodeList(
    const std::uint8_t*, std::uint64_t, List*) noexcept;
ofsn_status_t generatedCanonicalEncodeList(
    const List&, std::uint8_t*, std::uint64_t, std::uint64_t*) noexcept;

namespace {

CollectionsModuleOwner& generatedOwner() noexcept {
  static CollectionsModuleOwner owner;
  return owner;
}

CollectionsCore& generatedCore() noexcept {
  return generatedOwner().core;
}

ofsn_collections_deque_t* encodeToken(const std::uint64_t token) noexcept {
  return reinterpret_cast<ofsn_collections_deque_t*>(static_cast<std::uintptr_t>(token));
}

std::uint64_t decodeToken(const ofsn_collections_deque_t* deque) noexcept {
  return static_cast<std::uint64_t>(reinterpret_cast<std::uintptr_t>(deque));
}

void removeActiveToken(CollectionsModuleOwner& owner, const std::size_t index) noexcept {
  if (index >= owner.activeTokens.size()) return;
  const std::size_t lastIndex = owner.activeTokens.size() - 1U;
  if (index != lastIndex) {
    const std::uint64_t movedToken = owner.activeTokens[lastIndex];
    owner.activeTokens[index] = movedToken;
    if (auto* movedEntry = owner.table.borrow(movedToken); movedEntry != nullptr) {
      movedEntry->activeIndex = index;
    }
  }
  owner.activeTokens.pop_back();
}

class OperationLease final {
public:
  OperationLease(CollectionsModuleOwner& owner,
                 ofsn_collections_deque_t* deque,
                 bool requireDeque) noexcept
      : owner_(&owner) {
    std::lock_guard<std::mutex> lock(owner.registryMutex);
    if (owner.destroying) return;
    if (requireDeque) {
      if (deque == nullptr) return;
      const std::uint64_t token = decodeToken(deque);
      auto* entry = owner.table.borrow(token);
      if (entry == nullptr || entry->closing || entry->handle == 0) {
        return;
      }
      token_ = token;
      handle_ = entry->handle;
      ++entry->activeOperations;
    }
    ++owner.activeOperations;
    active_ = true;
  }

  ~OperationLease() {
    if (!active_) return;
    std::lock_guard<std::mutex> lock(owner_->registryMutex);
    if (token_ != 0) {
      if (auto* entry = owner_->table.borrow(token_); entry != nullptr && entry->activeOperations != 0) {
        --entry->activeOperations;
      }
    }
    --owner_->activeOperations;
    if (owner_->activeOperations == 0) owner_->registryCondition.notify_all();
  }

  explicit operator bool() const noexcept { return active_; }
  std::uint64_t handle() const noexcept { return handle_; }

private:
  CollectionsModuleOwner* owner_ = nullptr;
  std::uint64_t token_ = 0;
  std::uint64_t handle_ = 0;
  bool active_ = false;
};

template <typename Callback>
ofsn_status_t invokeCore(CollectionsCore* core, std::uint64_t handle,
                          Callback&& callback) noexcept {
  if (core == nullptr || core != &generatedCore()) return OFSN_ERR_NOT_INITIALIZED;
  static_cast<void>(handle);
  OperationLease lease(generatedOwner(), nullptr, false);
  if (!lease) return OFSN_ERR_NOT_INITIALIZED;
  try {
    return callback(*core);
  } catch (...) {
    return static_cast<ofsn_status_t>(
        ofsl::runtime::statusFromException(std::current_exception()));
  }
}

template <typename Callback>
ofsn_status_t invokeDeque(ofsn_collections_deque_t* deque,
                          Callback&& callback) noexcept {
  if (deque == nullptr) return OFSN_ERR_NULL_PTR;
  OperationLease lease(generatedOwner(), deque, true);
  if (!lease) return OFSN_ERR_NOT_INITIALIZED;
  try {
    return callback(generatedCore(), lease.handle());
  } catch (...) {
    return static_cast<ofsn_status_t>(
        ofsl::runtime::statusFromException(std::current_exception()));
  }
}

std::vector<std::uint8_t> readBytes(const std::uint8_t* input, std::uint64_t length) {
  if (input == nullptr && length != 0) throw std::invalid_argument("null bytes");
  if (length > static_cast<std::uint64_t>(std::numeric_limits<std::size_t>::max())) {
    throw std::bad_alloc();
  }
  return length == 0
      ? std::vector<std::uint8_t>{}
      : std::vector<std::uint8_t>(input, input + static_cast<std::size_t>(length));
}

ofsn_status_t writeBytes(const std::vector<std::uint8_t>& bytes,
                         std::uint8_t* output,
                         std::uint64_t capacity,
                         std::uint64_t* requiredLength) noexcept {
  if (requiredLength == nullptr) return OFSN_ERR_NULL_PTR;
  if (output == nullptr && capacity != 0) return OFSN_ERR_NULL_PTR;
  *requiredLength = static_cast<std::uint64_t>(bytes.size());
  if (output == nullptr && capacity == 0) return OFSN_OK;
  if (capacity < bytes.size()) return OFSN_ERR_BUFFER_TOO_SMALL;
  if (!bytes.empty()) std::memcpy(output, bytes.data(), bytes.size());
  return OFSN_OK;
}

ofsn_status_t writeOptionalValue(const std::optional<Value>& value,
                                 std::uint8_t* output,
                                 std::uint64_t capacity,
                                 std::uint64_t* requiredLength,
                                 std::int32_t* present) noexcept {
  if (requiredLength == nullptr || present == nullptr) return OFSN_ERR_NULL_PTR;
  if (!value.has_value()) {
    *requiredLength = 0;
    *present = 0;
    return OFSN_OK;
  }
  const auto status = generatedCanonicalEncodeValue(
      *value, output, capacity, requiredLength);
  if (status == OFSN_OK) *present = 1;
  return status;
}

}  // namespace

ofsn_status_t dequeCreate(ofsn_collections_value_kind_t elementKind,
                          std::uint64_t maxEntries,
                          std::uint64_t maxPayloadBytes,
                          ofsn_collections_deque_t** output) noexcept {
  if (output == nullptr) return OFSN_ERR_NULL_PTR;
  auto* core = &generatedCore();
  return invokeCore(core, 0, [&](CollectionsCore& typedCore) {
    const auto handle = typedCore.dequeCreate(elementKind, maxEntries, maxPayloadBytes);
    std::uint64_t token = 0;
    try {
      auto& moduleOwner = generatedOwner();
      std::lock_guard<std::mutex> lock(moduleOwner.registryMutex);
      if (moduleOwner.destroying) {
        typedCore.dequeDestroy(handle);
        return OFSN_ERR_NOT_INITIALIZED;
      }
      token = moduleOwner.table.allocate(DequeEntry{handle, 0, moduleOwner.activeTokens.size(), false});
      if (token == 0) {
        typedCore.dequeDestroy(handle);
        return OFSN_ERR_RESOURCE_EXHAUSTED;
      }
      try { moduleOwner.activeTokens.push_back(token); }
      catch (...) {
        moduleOwner.table.release(token);
        throw;
      }
    } catch (...) {
      typedCore.dequeDestroy(handle);
      throw;
    }
    *output = encodeToken(token);
    return OFSN_OK;
  });
}

ofsn_status_t valueCreate(ofsn_collections_value_kind_t kind,
                          std::uint64_t scalarPayload,
                          const std::uint8_t* bytesPayload,
                          std::uint64_t bytesPayloadLength,
                          std::uint8_t* output,
                          std::uint64_t capacity,
                          std::uint64_t* requiredLength) noexcept {
  return invokeCore(&generatedCore(), 0, [&](CollectionsCore& core) {
    const auto value = core.valueCreate(
        kind, scalarPayload, readBytes(bytesPayload, bytesPayloadLength));
    return generatedCanonicalEncodeValue(value, output, capacity, requiredLength);
  });
}

ofsn_status_t valueClone(const std::uint8_t* value, std::uint64_t valueLength,
                         std::uint8_t* output, std::uint64_t capacity,
                         std::uint64_t* requiredLength) noexcept {
  Value typed;
  const auto status = generatedCanonicalDecodeValue(value, valueLength, &typed);
  if (status != OFSN_OK) return status;
  return invokeCore(&generatedCore(), 0, [&](CollectionsCore& core) {
    return generatedCanonicalEncodeValue(
        core.valueClone(typed), output, capacity, requiredLength);
  });
}

ofsn_status_t valueGetKind(const std::uint8_t* value, std::uint64_t valueLength,
                           ofsn_collections_value_kind_t* output) noexcept {
  if (output == nullptr) return OFSN_ERR_NULL_PTR;
  Value typed;
  const auto status = generatedCanonicalDecodeValue(value, valueLength, &typed);
  if (status != OFSN_OK) return status;
  return invokeCore(&generatedCore(), 0, [&](CollectionsCore& core) {
    *output = static_cast<ofsn_collections_value_kind_t>(core.valueGetKind(typed));
    return OFSN_OK;
  });
}

ofsn_status_t valueGetScalar(const std::uint8_t* value, std::uint64_t valueLength,
                             std::uint64_t* output) noexcept {
  if (output == nullptr) return OFSN_ERR_NULL_PTR;
  Value typed;
  const auto status = generatedCanonicalDecodeValue(value, valueLength, &typed);
  if (status != OFSN_OK) return status;
  return invokeCore(&generatedCore(), 0, [&](CollectionsCore& core) {
    *output = core.valueGetScalar(typed);
    return OFSN_OK;
  });
}

ofsn_status_t valueCopyBytes(const std::uint8_t* value, std::uint64_t valueLength,
                             std::uint8_t* output, std::uint64_t capacity,
                             std::uint64_t* requiredLength) noexcept {
  Value typed;
  const auto status = generatedCanonicalDecodeValue(value, valueLength, &typed);
  if (status != OFSN_OK) return status;
  return invokeCore(&generatedCore(), 0, [&](CollectionsCore& core) {
    return writeBytes(core.valueCopyBytes(typed), output, capacity, requiredLength);
  });
}

ofsn_status_t dequeDestroy(ofsn_collections_deque_t* deque) noexcept {
  if (deque == nullptr) return OFSN_ERR_NULL_PTR;
  const std::uint64_t token = decodeToken(deque);
  auto& owner = generatedOwner();
  std::lock_guard<std::mutex> lock(owner.registryMutex);
  if (owner.destroying) return OFSN_ERR_NOT_INITIALIZED;
  auto* node = owner.table.borrow(token);
  if (node == nullptr || node->closing || node->handle == 0) {
    return OFSN_ERR_NOT_INITIALIZED;
  }
  if (node->activeOperations != 0) return OFSN_ERR_BUSY;
  node->closing = true;
  try {
    owner.core.dequeDestroy(node->handle);
    removeActiveToken(owner, node->activeIndex);
    owner.table.release(token);
    return OFSN_OK;
  } catch (...) {
    node->closing = false;
    return static_cast<ofsn_status_t>(
        ofsl::runtime::statusFromException(std::current_exception()));
  }
}

ofsn_status_t dequeGetSize(ofsn_collections_deque_t* deque,
                           std::uint64_t* output) noexcept {
  if (output == nullptr) return OFSN_ERR_NULL_PTR;
  return invokeDeque(deque, [&](CollectionsCore& typedCore, std::uint64_t handle) {
    *output = typedCore.dequeGetSize(handle);
    return OFSN_OK;
  });
}

ofsn_status_t dequeClear(ofsn_collections_deque_t* deque) noexcept {
  return invokeDeque(deque, [&](CollectionsCore& typedCore, std::uint64_t handle) {
    typedCore.dequeClear(handle);
    return OFSN_OK;
  });
}

ofsn_status_t dequePush(ofsn_collections_deque_t* deque,
                        ofsn_collections_deque_end_t end,
                        const std::uint8_t* value,
                        std::uint64_t valueLength) noexcept {
  return invokeDeque(deque, [&](CollectionsCore& typedCore, std::uint64_t handle) {
    Value typed;
    const auto status = generatedCanonicalDecodeValue(value, valueLength, &typed);
    if (status != OFSN_OK) return status;
    typedCore.dequePush(handle, end, typed);
    return OFSN_OK;
  });
}

ofsn_status_t dequePeek(ofsn_collections_deque_t* deque,
                        ofsn_collections_deque_end_t end,
                        std::uint8_t* output,
                        std::uint64_t capacity,
                        std::uint64_t* requiredLength,
                        std::int32_t* present) noexcept {
  return invokeDeque(deque, [&](CollectionsCore& typedCore, std::uint64_t handle) {
    return writeOptionalValue(
        typedCore.dequePeek(handle, end), output, capacity, requiredLength, present);
  });
}

ofsn_status_t dequePop(ofsn_collections_deque_t* deque,
                       ofsn_collections_deque_end_t end,
                       std::uint8_t* output,
                       std::uint64_t capacity,
                       std::uint64_t* requiredLength,
                       std::int32_t* present) noexcept {
  if (requiredLength == nullptr || present == nullptr) return OFSN_ERR_NULL_PTR;
  return invokeDeque(deque, [&](CollectionsCore& typedCore, std::uint64_t handle) {
    const auto prepared = typedCore.dequePopPrepare(handle, end);
    if (!prepared.value.has_value()) {
      *requiredLength = 0;
      *present = 0;
      return OFSN_OK;
    }
    std::uint64_t required = 0;
    const auto probeStatus = generatedCanonicalEncodeValue(
        *prepared.value, nullptr, 0, &required);
    if (probeStatus != OFSN_OK) return probeStatus;
    if (output == nullptr && capacity == 0) {
      *requiredLength = required;
      *present = 1;
      return OFSN_OK;
    }
    if (output == nullptr) return OFSN_ERR_NULL_PTR;
    if (capacity < required) {
      *requiredLength = required;
      return OFSN_ERR_BUFFER_TOO_SMALL;
    }
    const auto boundedSize = static_cast<std::uint64_t>(std::numeric_limits<std::size_t>::max());
    if (required > boundedSize) return OFSN_ERR_RESOURCE_EXHAUSTED;
    std::vector<std::uint8_t> encoded(static_cast<std::size_t>(required));
    std::uint64_t encodedLength = 0;
    const auto encodeStatus = generatedCanonicalEncodeValue(
        *prepared.value, encoded.data(), required, &encodedLength);
    if (encodeStatus != OFSN_OK) return encodeStatus;
    if (encodedLength != required || encodedLength > capacity) return OFSN_ERR_INTERNAL;
    const auto commitStatus = typedCore.dequePopCommit(handle, end, prepared.token);
    if (commitStatus != OFSN_OK) return commitStatus;
    if (encodedLength != 0) std::memcpy(output, encoded.data(), encodedLength);
    *requiredLength = encodedLength;
    *present = 1;
    return OFSN_OK;
  });
}

ofsn_status_t listSort(const std::uint8_t* list, std::uint64_t listLength,
                       ofsn_collections_sort_order_t order,
                       std::uint64_t offset, std::uint64_t count,
                       std::uint8_t* output, std::uint64_t capacity,
                       std::uint64_t* requiredLength) noexcept {
  List typed;
  const auto status = generatedCanonicalDecodeList(list, listLength, &typed);
  if (status != OFSN_OK) return status;
  return invokeCore(&generatedCore(), 0, [&](CollectionsCore& core) {
    const auto sorted = core.listSort(typed, order, offset, count);
    return generatedCanonicalEncodeList(sorted, output, capacity, requiredLength);
  });
}

ofsn_status_t listBinarySearch(const std::uint8_t* list, std::uint64_t listLength,
                               const std::uint8_t* value, std::uint64_t valueLength,
                               ofsn_collections_sort_order_t order,
                               std::uint64_t offset, std::uint64_t count,
                               std::uint64_t* output,
                               std::int32_t* present) noexcept {
  if (output == nullptr || present == nullptr) return OFSN_ERR_NULL_PTR;
  List typedList;
  Value typedValue;
  auto status = generatedCanonicalDecodeList(list, listLength, &typedList);
  if (status != OFSN_OK) return status;
  status = generatedCanonicalDecodeValue(value, valueLength, &typedValue);
  if (status != OFSN_OK) return status;
  return invokeCore(&generatedCore(), 0, [&](CollectionsCore& core) {
    const auto found = core.listBinarySearch(
        typedList, typedValue, order, offset, count);
    *present = found.has_value() ? 1 : 0;
    *output = found.value_or(0);
    return OFSN_OK;
  });
}

ofsn_status_t listReverse(const std::uint8_t* list, std::uint64_t listLength,
                          std::uint64_t offset, std::uint64_t count,
                          std::uint8_t* output, std::uint64_t capacity,
                          std::uint64_t* requiredLength) noexcept {
  List typed;
  const auto status = generatedCanonicalDecodeList(list, listLength, &typed);
  if (status != OFSN_OK) return status;
  return invokeCore(&generatedCore(), 0, [&](CollectionsCore& core) {
    return generatedCanonicalEncodeList(
        core.listReverse(typed, offset, count), output, capacity, requiredLength);
  });
}

ofsn_status_t listRotate(const std::uint8_t* list, std::uint64_t listLength,
                         std::uint64_t offset, std::uint64_t count,
                         std::int64_t distance,
                         std::uint8_t* output, std::uint64_t capacity,
                         std::uint64_t* requiredLength) noexcept {
  List typed;
  const auto status = generatedCanonicalDecodeList(list, listLength, &typed);
  if (status != OFSN_OK) return status;
  return invokeCore(&generatedCore(), 0, [&](CollectionsCore& core) {
    return generatedCanonicalEncodeList(
        core.listRotate(typed, offset, count, distance), output, capacity, requiredLength);
  });
}

ofsn_status_t listEqual(const std::uint8_t* left, std::uint64_t leftLength,
                        const std::uint8_t* right, std::uint64_t rightLength,
                        std::int32_t* output) noexcept {
  if (output == nullptr) return OFSN_ERR_NULL_PTR;
  List typedLeft;
  List typedRight;
  auto status = generatedCanonicalDecodeList(left, leftLength, &typedLeft);
  if (status != OFSN_OK) return status;
  status = generatedCanonicalDecodeList(right, rightLength, &typedRight);
  if (status != OFSN_OK) return status;
  return invokeCore(&generatedCore(), 0, [&](CollectionsCore& core) {
    *output = core.listEqual(typedLeft, typedRight) ? 1 : 0;
    return OFSN_OK;
  });
}

ofsn_status_t valueEncodeCanonicalJson(
    const std::uint8_t* value, std::uint64_t valueLength,
    std::uint8_t* output, std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  Value typed;
  const auto status = generatedCanonicalDecodeValue(value, valueLength, &typed);
  if (status != OFSN_OK) return status;
  return invokeCore(&generatedCore(), 0, [&](CollectionsCore& core) {
    return writeBytes(
        core.valueEncodeCanonicalJson(typed), output, capacity, requiredLength);
  });
}

ofsn_status_t valueDecodeCanonicalJson(
    ofsn_collections_value_kind_t expectedKind,
    const std::uint8_t* payload, std::uint64_t payloadLength,
    std::uint32_t maxDepth, std::uint64_t maxNodes, std::uint64_t maxBytes,
    std::uint8_t* output, std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  return invokeCore(&generatedCore(), 0, [&](CollectionsCore& core) {
    const auto value = core.valueDecodeCanonicalJson(
        expectedKind, readBytes(payload, payloadLength), maxDepth, maxNodes, maxBytes);
    return generatedCanonicalEncodeValue(value, output, capacity, requiredLength);
  });
}

// 清理本实例持有的全部 Deque 句柄。
ofsn_status_t ownerCleanup() noexcept {
  auto& owner = generatedOwner();
  std::unique_lock<std::mutex> lock(owner.registryMutex);
  owner.registryCondition.wait(lock, [&owner] { return owner.destroying || owner.activeOperations == 0; });
  if (owner.destroying) return OFSN_OK;
  for (const std::uint64_t token : owner.activeTokens) {
    auto* entry = owner.table.borrow(token);
    if (entry != nullptr && !entry->closing && entry->handle != 0) {
      static_cast<void>(ofsl::runtime::invokeWithExceptionStatus([&] {
        owner.core.dequeDestroy(entry->handle);
      }));
    }
    owner.table.release(token);
  }
  owner.activeTokens.clear();
  return OFSN_OK;
}

ofsn_status_t bitSetCreate(
    std::uint32_t bitCapacity,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  return bitSetCreateCore(bitCapacity, output, capacity, requiredLength);
}

ofsn_status_t bitSetSet(
    const std::uint8_t* bits, std::uint64_t bitsLength,
    std::uint32_t bitIndex, std::int32_t value,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  return bitSetSetCore(bits, bitsLength, bitIndex, value, output, capacity, requiredLength);
}

ofsn_status_t bitSetGet(
    const std::uint8_t* bits, std::uint64_t bitsLength,
    std::uint32_t bitIndex, std::int32_t* outValue) noexcept {
  return bitSetGetCore(bits, bitsLength, bitIndex, outValue);
}

ofsn_status_t bitSetCount(
    const std::uint8_t* bits, std::uint64_t bitsLength,
    std::uint32_t* outValue) noexcept {
  return bitSetCountCore(bits, bitsLength, outValue);
}

ofsn_status_t bitSetAnd(
    const std::uint8_t* left, std::uint64_t leftLength,
    const std::uint8_t* right, std::uint64_t rightLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  return bitSetAndCore(left, leftLength, right, rightLength, output, capacity, requiredLength);
}

ofsn_status_t bitSetOr(
    const std::uint8_t* left, std::uint64_t leftLength,
    const std::uint8_t* right, std::uint64_t rightLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  return bitSetOrCore(left, leftLength, right, rightLength, output, capacity, requiredLength);
}

ofsn_status_t bitSetXor(
    const std::uint8_t* left, std::uint64_t leftLength,
    const std::uint8_t* right, std::uint64_t rightLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  return bitSetXorCore(left, leftLength, right, rightLength, output, capacity, requiredLength);
}

ofsn_status_t orderedMapSet(
    const std::uint8_t* entries, std::uint64_t entriesLength,
    const char* key, std::uint64_t keyLength,
    const char* valueJson, std::uint64_t valueJsonLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  return orderedMapSetCore(
      entries, entriesLength, key, keyLength, valueJson, valueJsonLength, output, capacity, requiredLength);
}

ofsn_status_t orderedMapGet(
    const std::uint8_t* entries, std::uint64_t entriesLength,
    const char* key, std::uint64_t keyLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength,
    std::int32_t* present) noexcept {
  return orderedMapGetCore(
      entries, entriesLength, key, keyLength, output, capacity, requiredLength, present);
}

ofsn_status_t orderedMapDelete(
    const std::uint8_t* entries, std::uint64_t entriesLength,
    const char* key, std::uint64_t keyLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  return orderedMapDeleteCore(entries, entriesLength, key, keyLength, output, capacity, requiredLength);
}

ofsn_status_t orderedMapRange(
    const std::uint8_t* entries, std::uint64_t entriesLength,
    const char* minKey, std::uint64_t minKeyLength,
    const char* maxKey, std::uint64_t maxKeyLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  return orderedMapRangeCore(
      entries, entriesLength, minKey, minKeyLength, maxKey, maxKeyLength, output, capacity, requiredLength);
}

ofsn_status_t orderedSetInsert(
    const std::uint8_t* items, std::uint64_t itemsLength,
    const char* value, std::uint64_t valueLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  return orderedSetInsertCore(items, itemsLength, value, valueLength, output, capacity, requiredLength);
}

ofsn_status_t orderedSetDelete(
    const std::uint8_t* items, std::uint64_t itemsLength,
    const char* value, std::uint64_t valueLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  return orderedSetDeleteCore(items, itemsLength, value, valueLength, output, capacity, requiredLength);
}

ofsn_status_t orderedSetHas(
    const std::uint8_t* items, std::uint64_t itemsLength,
    const char* value, std::uint64_t valueLength,
    std::int32_t* outValue) noexcept {
  return orderedSetHasCore(items, itemsLength, value, valueLength, outValue);
}

ofsn_status_t orderedSetRange(
    const std::uint8_t* items, std::uint64_t itemsLength,
    const char* minValue, std::uint64_t minValueLength,
    const char* maxValue, std::uint64_t maxValueLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  return orderedSetRangeCore(
      items, itemsLength, minValue, minValueLength, maxValue, maxValueLength, output, capacity, requiredLength);
}

ofsn_status_t priorityQueuePush(
    const std::uint8_t* items, std::uint64_t itemsLength,
    std::int64_t priority,
    const char* payloadJson, std::uint64_t payloadJsonLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  return priorityQueuePushCore(
      items, itemsLength, priority, payloadJson, payloadJsonLength, output, capacity, requiredLength);
}

ofsn_status_t priorityQueuePeek(
    const std::uint8_t* items, std::uint64_t itemsLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength,
    std::int32_t* present) noexcept {
  return priorityQueuePeekCore(items, itemsLength, output, capacity, requiredLength, present);
}

ofsn_status_t priorityQueuePop(
    const std::uint8_t* items, std::uint64_t itemsLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  return priorityQueuePopCore(items, itemsLength, output, capacity, requiredLength);
}

}  // namespace ofsl::collections
