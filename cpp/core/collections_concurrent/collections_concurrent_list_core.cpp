// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2c-ofstd-db-compression-split
// 线程安全并发列表 ConcurrentList 与实例清理 ownerCleanup 实现。
#include "collections_concurrent_internal.hpp"

namespace ofsl::collections_concurrent {
namespace detail {

ConcurrentRegistryOwner& concurrentOwner() noexcept {
  static ConcurrentRegistryOwner owner;
  return owner;
}

}  // namespace detail

using namespace detail;

ofsn_status_t concurrentListCreate(ofsn_collections_concurrent_list_t** out_handle) noexcept {
  return createConcurrentHandle(out_handle);
}

ofsn_status_t concurrentListDestroy(ofsn_collections_concurrent_list_t* list) noexcept {
  return destroyConcurrentHandle(list);
}

ofsn_status_t concurrentListSize(ofsn_collections_concurrent_list_t* list,
                                 std::uint64_t* out_value) noexcept {
  if (out_value == nullptr) return OFSN_ERR_NULL_PTR;
  ConcurrentLease<ofsn_collections_concurrent_list_t> lease(list);
  if (!lease) return OFSN_ERR_NOT_INITIALIZED;
  std::shared_lock<std::shared_mutex> lock(lease->mutex);
  *out_value = static_cast<std::uint64_t>(lease->data.items.size());
  return OFSN_OK;
}

ofsn_status_t concurrentListClear(ofsn_collections_concurrent_list_t* list) noexcept {
  ConcurrentLease<ofsn_collections_concurrent_list_t> lease(list);
  if (!lease) return OFSN_ERR_NOT_INITIALIZED;
  std::unique_lock<std::shared_mutex> lock(lease->mutex);
  lease->data.items.clear();
  lease->data.totalItemBytes = 0;
  return OFSN_OK;
}

ofsn_status_t concurrentListPush(ofsn_collections_concurrent_list_t* list,
                                 const std::uint8_t* value,
                                 std::uint64_t value_len,
                                 std::uint64_t* out_value) noexcept {
  if (out_value == nullptr) return OFSN_ERR_NULL_PTR;
  ConcurrentLease<ofsn_collections_concurrent_list_t> lease(list);
  if (!lease) return OFSN_ERR_NOT_INITIALIZED;

  ofsn_status_t result = OFSN_OK;
  const ofsn_status_t exStatus = ofsl::runtime::invokeWithExceptionStatus([&] {
    StoredValue stored;
    const auto status = decodeAndStoreValue(value, value_len, stored);
    if (status != OFSN_OK) { result = status; return; }

    std::unique_lock<std::shared_mutex> lock(lease->mutex);
    const std::uint64_t currentCount = static_cast<std::uint64_t>(lease->data.items.size());
    if (currentCount >= kConcurrentMaxEntries) { result = OFSN_ERR_RESOURCE_EXHAUSTED; return; }
    const std::uint64_t addedBytes = static_cast<std::uint64_t>(stored.canonicalJson.size());
    const std::uint64_t newTotalItemBytes = lease->data.totalItemBytes + addedBytes;
    if (arraySerializedSize(currentCount + 1ULL, newTotalItemBytes)
        > kConcurrentMaxSerializedBytes) {
      result = OFSN_ERR_RESOURCE_EXHAUSTED;
      return;
    }

    lease->data.items.push_back(std::move(stored));
    lease->data.totalItemBytes = newTotalItemBytes;
    *out_value = currentCount + 1ULL;
  });
  return exStatus != OFSN_OK ? exStatus : result;
}

ofsn_status_t concurrentListPop(ofsn_collections_concurrent_list_t* list,
                                std::uint8_t* out_buf,
                                std::uint64_t out_cap,
                                std::uint64_t* out_len) noexcept {
  if (out_len == nullptr) return OFSN_ERR_NULL_PTR;
  if (out_buf == nullptr && out_cap != 0) return OFSN_ERR_NULL_PTR;
  ConcurrentLease<ofsn_collections_concurrent_list_t> lease(list);
  if (!lease) return OFSN_ERR_NOT_INITIALIZED;

  // 两阶段探测（out_buf == nullptr && out_cap == 0）只读尾部长度，不移除元素。
  if (out_buf == nullptr && out_cap == 0) {
    std::shared_lock<std::shared_mutex> lock(lease->mutex);
    if (lease->data.items.empty()) return OFSN_ERR_INVALID_ARG;
    *out_len = static_cast<std::uint64_t>(lease->data.items.back().canonicalJson.size());
    return OFSN_OK;
  }

  std::unique_lock<std::shared_mutex> lock(lease->mutex);
  if (lease->data.items.empty()) return OFSN_ERR_INVALID_ARG;
  const auto& tail = lease->data.items.back().canonicalJson;
  const std::uint64_t required = static_cast<std::uint64_t>(tail.size());
  *out_len = required;
  if (out_cap < required) return OFSN_ERR_BUFFER_TOO_SMALL;
  if (!tail.empty()) std::memcpy(out_buf, tail.data(), tail.size());
  lease->data.totalItemBytes -= required;
  lease->data.items.pop_back();
  return OFSN_OK;
}

ofsn_status_t concurrentListGet(ofsn_collections_concurrent_list_t* list,
                                std::uint64_t index,
                                std::uint8_t* out_buf,
                                std::uint64_t out_cap,
                                std::uint64_t* out_len) noexcept {
  if (out_len == nullptr) return OFSN_ERR_NULL_PTR;
  if (out_buf == nullptr && out_cap != 0) return OFSN_ERR_NULL_PTR;
  ConcurrentLease<ofsn_collections_concurrent_list_t> lease(list);
  if (!lease) return OFSN_ERR_NOT_INITIALIZED;

  std::shared_lock<std::shared_mutex> lock(lease->mutex);
  if (index >= static_cast<std::uint64_t>(lease->data.items.size())) {
    return OFSN_ERR_INVALID_ARG;
  }
  return writeByteBuffer(
      lease->data.items[static_cast<std::size_t>(index)].canonicalJson,
      out_buf, out_cap, out_len);
}

ofsn_status_t concurrentListSet(ofsn_collections_concurrent_list_t* list,
                                std::uint64_t index,
                                const std::uint8_t* value,
                                std::uint64_t value_len) noexcept {
  ConcurrentLease<ofsn_collections_concurrent_list_t> lease(list);
  if (!lease) return OFSN_ERR_NOT_INITIALIZED;

  ofsn_status_t result = OFSN_OK;
  const ofsn_status_t exStatus = ofsl::runtime::invokeWithExceptionStatus([&] {
    StoredValue stored;
    const auto status = decodeAndStoreValue(value, value_len, stored);
    if (status != OFSN_OK) { result = status; return; }

    std::unique_lock<std::shared_mutex> lock(lease->mutex);
    if (index >= static_cast<std::uint64_t>(lease->data.items.size())) {
      result = OFSN_ERR_INVALID_ARG;
      return;
    }
    auto& slot = lease->data.items[static_cast<std::size_t>(index)];
    const std::uint64_t oldBytes = static_cast<std::uint64_t>(slot.canonicalJson.size());
    const std::uint64_t newBytes = static_cast<std::uint64_t>(stored.canonicalJson.size());
    const std::uint64_t newTotalItemBytes = lease->data.totalItemBytes - oldBytes + newBytes;
    if (arraySerializedSize(static_cast<std::uint64_t>(lease->data.items.size()), newTotalItemBytes)
        > kConcurrentMaxSerializedBytes) {
      result = OFSN_ERR_RESOURCE_EXHAUSTED;
      return;
    }

    slot = std::move(stored);
    lease->data.totalItemBytes = newTotalItemBytes;
  });
  return exStatus != OFSN_OK ? exStatus : result;
}

ofsn_status_t concurrentListSnapshot(ofsn_collections_concurrent_list_t* list,
                                     std::uint8_t* out_buf,
                                     std::uint64_t out_cap,
                                     std::uint64_t* out_len) noexcept {
  if (out_len == nullptr) return OFSN_ERR_NULL_PTR;
  if (out_buf == nullptr && out_cap != 0) return OFSN_ERR_NULL_PTR;
  ConcurrentLease<ofsn_collections_concurrent_list_t> lease(list);
  if (!lease) return OFSN_ERR_NOT_INITIALIZED;

  std::shared_lock<std::shared_mutex> lock(lease->mutex);
  return writeJsonArrayResult(
      lease->data.items.size(),
      lease->data.totalItemBytes,
      [&](std::size_t idx) -> const ByteBuffer& {
        return lease->data.items[idx].canonicalJson;
      },
      out_buf, out_cap, out_len);
}


void concurrentOwnerCleanupAll() noexcept {
  auto& owner = concurrentOwner();
  std::unique_lock<std::mutex> lock(owner.registryMutex);
  owner.registryCondition.wait(lock, [&owner] { return owner.destroying || owner.activeOperations == 0; });
  if (owner.destroying) return;
  for (const std::uint64_t token : owner.activeTokens) {
    if (const auto* entry = owner.table.borrow(token);
        entry != nullptr && entry->destroyAndFree != nullptr && entry->ptr != nullptr) {
      entry->destroyAndFree(entry->ptr);
    }
    owner.table.release(token);
  }
  owner.activeTokens.clear();
}

ofsn_status_t ownerCleanup() noexcept {
  concurrentOwnerCleanupAll();
  return OFSN_OK;
}

}  // namespace ofsl::collections_concurrent
