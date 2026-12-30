// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2c-ofstd-db-compression-split
// 线程安全并发映射 ConcurrentMap 与并发集合 ConcurrentSet 实现。
#include "collections_concurrent_internal.hpp"

namespace ofsl::collections_concurrent {
using namespace detail;

ofsn_status_t concurrentMapCreate(ofsn_collections_concurrent_map_t** out_handle) noexcept {
  return createConcurrentHandle(out_handle);
}

ofsn_status_t concurrentMapDestroy(ofsn_collections_concurrent_map_t* map) noexcept {
  return destroyConcurrentHandle(map);
}

ofsn_status_t concurrentMapSize(ofsn_collections_concurrent_map_t* map,
                                std::uint64_t* out_value) noexcept {
  if (out_value == nullptr) return OFSN_ERR_NULL_PTR;
  ConcurrentLease<ofsn_collections_concurrent_map_t> lease(map);
  if (!lease) return OFSN_ERR_NOT_INITIALIZED;
  std::shared_lock<std::shared_mutex> lock(lease->mutex);
  *out_value = static_cast<std::uint64_t>(lease->data.entries.size());
  return OFSN_OK;
}

ofsn_status_t concurrentMapClear(ofsn_collections_concurrent_map_t* map) noexcept {
  ConcurrentLease<ofsn_collections_concurrent_map_t> lease(map);
  if (!lease) return OFSN_ERR_NOT_INITIALIZED;
  std::unique_lock<std::shared_mutex> lock(lease->mutex);
  lease->data.entries.clear();
  lease->data.totalEntryBytes = 0;
  lease->data.totalQuotedKeyBytes = 0;
  return OFSN_OK;
}

ofsn_status_t concurrentMapSet(ofsn_collections_concurrent_map_t* map,
                               const char* key,
                               std::uint64_t key_len,
                               const std::uint8_t* value,
                               std::uint64_t value_len) noexcept {
  ConcurrentLease<ofsn_collections_concurrent_map_t> lease(map);
  if (!lease) return OFSN_ERR_NOT_INITIALIZED;

  ofsn_status_t result = OFSN_OK;
  const ofsn_status_t exStatus = ofsl::runtime::invokeWithExceptionStatus([&] {
    TextBuffer ownedKey;
    auto status = validateKeyBytes(key, key_len, ownedKey);
    if (status != OFSN_OK) { result = status; return; }

    StoredValue stored;
    status = decodeAndStoreValue(value, value_len, stored);
    if (status != OFSN_OK) { result = status; return; }

    TextBuffer quoted = quoteUtf8JsonString(ownedKey);
    const std::uint64_t quotedSize = static_cast<std::uint64_t>(quoted.size());
    const std::uint64_t entrySize =
        quotedSize + 1ULL + static_cast<std::uint64_t>(stored.canonicalJson.size());

    std::unique_lock<std::shared_mutex> lock(lease->mutex);
    auto& entries = lease->data.entries;
    auto it = std::lower_bound(
        entries.begin(), entries.end(), ownedKey,
        [](const MapEntry& entry, const TextBuffer& targetKey) {
          return lessUtf8Key(entry.key, targetKey);
        });

    if (it != entries.end() && it->key == ownedKey) {
      const std::uint64_t oldEntrySize = static_cast<std::uint64_t>(it->quotedKey.size())
          + 1ULL + static_cast<std::uint64_t>(it->stored.canonicalJson.size());
      const std::uint64_t newTotalEntryBytes = lease->data.totalEntryBytes - oldEntrySize + entrySize;
      if (arraySerializedSize(static_cast<std::uint64_t>(entries.size()), newTotalEntryBytes)
          > kConcurrentMaxSerializedBytes) {
        result = OFSN_ERR_RESOURCE_EXHAUSTED;
        return;
      }
      it->stored = std::move(stored);
      lease->data.totalEntryBytes = newTotalEntryBytes;
      return;
    }

    const std::uint64_t currentCount = static_cast<std::uint64_t>(entries.size());
    if (currentCount >= kConcurrentMaxEntries) { result = OFSN_ERR_RESOURCE_EXHAUSTED; return; }
    const std::uint64_t newTotalEntryBytes = lease->data.totalEntryBytes + entrySize;
    if (arraySerializedSize(currentCount + 1ULL, newTotalEntryBytes)
        > kConcurrentMaxSerializedBytes) {
      result = OFSN_ERR_RESOURCE_EXHAUSTED;
      return;
    }

    entries.emplace(it, MapEntry{std::move(ownedKey), std::move(quoted), std::move(stored)});
    lease->data.totalEntryBytes = newTotalEntryBytes;
    lease->data.totalQuotedKeyBytes += quotedSize;
  });
  return exStatus != OFSN_OK ? exStatus : result;
}

ofsn_status_t concurrentMapGet(ofsn_collections_concurrent_map_t* map,
                               const char* key,
                               std::uint64_t key_len,
                               std::uint8_t* out_buf,
                               std::uint64_t out_cap,
                               std::uint64_t* out_len) noexcept {
  if (out_len == nullptr) return OFSN_ERR_NULL_PTR;
  if (out_buf == nullptr && out_cap != 0) return OFSN_ERR_NULL_PTR;
  ConcurrentLease<ofsn_collections_concurrent_map_t> lease(map);
  if (!lease) return OFSN_ERR_NOT_INITIALIZED;

  ofsn_status_t result = OFSN_OK;
  const ofsn_status_t exStatus = ofsl::runtime::invokeWithExceptionStatus([&] {
    TextBuffer ownedKey;
    const auto status = validateKeyBytes(key, key_len, ownedKey);
    if (status != OFSN_OK) { result = status; return; }

    std::shared_lock<std::shared_mutex> lock(lease->mutex);
    const auto& entries = lease->data.entries;
    const auto it = std::lower_bound(
        entries.begin(), entries.end(), ownedKey,
        [](const MapEntry& entry, const TextBuffer& targetKey) {
          return lessUtf8Key(entry.key, targetKey);
        });
    if (it == entries.end() || it->key != ownedKey) { result = OFSN_ERR_INVALID_ARG; return; }
    result = writeByteBuffer(it->stored.canonicalJson, out_buf, out_cap, out_len);
  });
  return exStatus != OFSN_OK ? exStatus : result;
}

ofsn_status_t concurrentMapHas(ofsn_collections_concurrent_map_t* map,
                               const char* key,
                               std::uint64_t key_len,
                               std::int32_t* out_value) noexcept {
  if (out_value == nullptr) return OFSN_ERR_NULL_PTR;
  ConcurrentLease<ofsn_collections_concurrent_map_t> lease(map);
  if (!lease) return OFSN_ERR_NOT_INITIALIZED;

  ofsn_status_t result = OFSN_OK;
  const ofsn_status_t exStatus = ofsl::runtime::invokeWithExceptionStatus([&] {
    TextBuffer ownedKey;
    const auto status = validateKeyBytes(key, key_len, ownedKey);
    if (status != OFSN_OK) { result = status; return; }

    std::shared_lock<std::shared_mutex> lock(lease->mutex);
    const auto& entries = lease->data.entries;
    const auto it = std::lower_bound(
        entries.begin(), entries.end(), ownedKey,
        [](const MapEntry& entry, const TextBuffer& targetKey) {
          return lessUtf8Key(entry.key, targetKey);
        });
    *out_value = (it != entries.end() && it->key == ownedKey) ? 1 : 0;
  });
  return exStatus != OFSN_OK ? exStatus : result;
}

ofsn_status_t concurrentMapRemove(ofsn_collections_concurrent_map_t* map,
                                  const char* key,
                                  std::uint64_t key_len,
                                  std::int32_t* out_value) noexcept {
  if (out_value == nullptr) return OFSN_ERR_NULL_PTR;
  ConcurrentLease<ofsn_collections_concurrent_map_t> lease(map);
  if (!lease) return OFSN_ERR_NOT_INITIALIZED;

  ofsn_status_t result = OFSN_OK;
  const ofsn_status_t exStatus = ofsl::runtime::invokeWithExceptionStatus([&] {
    TextBuffer ownedKey;
    const auto status = validateKeyBytes(key, key_len, ownedKey);
    if (status != OFSN_OK) { result = status; return; }

    std::unique_lock<std::shared_mutex> lock(lease->mutex);
    auto& entries = lease->data.entries;
    auto it = std::lower_bound(
        entries.begin(), entries.end(), ownedKey,
        [](const MapEntry& entry, const TextBuffer& targetKey) {
          return lessUtf8Key(entry.key, targetKey);
        });
    if (it == entries.end() || it->key != ownedKey) {
      *out_value = 0;
      return;
    }
    const std::uint64_t quotedSize = static_cast<std::uint64_t>(it->quotedKey.size());
    const std::uint64_t entrySize =
        quotedSize + 1ULL + static_cast<std::uint64_t>(it->stored.canonicalJson.size());
    lease->data.totalEntryBytes -= entrySize;
    lease->data.totalQuotedKeyBytes -= quotedSize;
    entries.erase(it);
    *out_value = 1;
  });
  return exStatus != OFSN_OK ? exStatus : result;
}

ofsn_status_t concurrentMapKeys(ofsn_collections_concurrent_map_t* map,
                                std::uint8_t* out_buf,
                                std::uint64_t out_cap,
                                std::uint64_t* out_len) noexcept {
  if (out_len == nullptr) return OFSN_ERR_NULL_PTR;
  if (out_buf == nullptr && out_cap != 0) return OFSN_ERR_NULL_PTR;
  ConcurrentLease<ofsn_collections_concurrent_map_t> lease(map);
  if (!lease) return OFSN_ERR_NOT_INITIALIZED;

  std::shared_lock<std::shared_mutex> lock(lease->mutex);
  return writeJsonArrayResult(
      lease->data.entries.size(),
      lease->data.totalQuotedKeyBytes,
      [&](std::size_t idx) -> const TextBuffer& {
        return lease->data.entries[idx].quotedKey;
      },
      out_buf, out_cap, out_len);
}

ofsn_status_t concurrentSetCreate(ofsn_collections_concurrent_set_t** out_handle) noexcept {
  return createConcurrentHandle(out_handle);
}

ofsn_status_t concurrentSetDestroy(ofsn_collections_concurrent_set_t* set) noexcept {
  return destroyConcurrentHandle(set);
}

ofsn_status_t concurrentSetSize(ofsn_collections_concurrent_set_t* set,
                                std::uint64_t* out_value) noexcept {
  if (out_value == nullptr) return OFSN_ERR_NULL_PTR;
  ConcurrentLease<ofsn_collections_concurrent_set_t> lease(set);
  if (!lease) return OFSN_ERR_NOT_INITIALIZED;
  std::shared_lock<std::shared_mutex> lock(lease->mutex);
  *out_value = static_cast<std::uint64_t>(lease->data.entries.size());
  return OFSN_OK;
}

ofsn_status_t concurrentSetClear(ofsn_collections_concurrent_set_t* set) noexcept {
  ConcurrentLease<ofsn_collections_concurrent_set_t> lease(set);
  if (!lease) return OFSN_ERR_NOT_INITIALIZED;
  std::unique_lock<std::shared_mutex> lock(lease->mutex);
  lease->data.entries.clear();
  lease->data.totalItemBytes = 0;
  return OFSN_OK;
}

ofsn_status_t concurrentSetAdd(ofsn_collections_concurrent_set_t* set,
                               const std::uint8_t* value,
                               std::uint64_t value_len,
                               std::int32_t* out_value) noexcept {
  if (out_value == nullptr) return OFSN_ERR_NULL_PTR;
  ConcurrentLease<ofsn_collections_concurrent_set_t> lease(set);
  if (!lease) return OFSN_ERR_NOT_INITIALIZED;

  ofsn_status_t result = OFSN_OK;
  const ofsn_status_t exStatus = ofsl::runtime::invokeWithExceptionStatus([&] {
    StoredValue stored;
    const auto status = decodeAndStoreValue(value, value_len, stored);
    if (status != OFSN_OK) { result = status; return; }

    std::unique_lock<std::shared_mutex> lock(lease->mutex);
    auto& entries = lease->data.entries;
    auto it = std::lower_bound(
        entries.begin(), entries.end(), stored.canonicalJson,
        [](const StoredValue& item, const ByteBuffer& keyBytes) {
          return lessUnsignedBytes(item.canonicalJson, keyBytes);
        });
    if (it != entries.end() && it->canonicalJson == stored.canonicalJson) {
      *out_value = 0;
      return;
    }

    const std::uint64_t currentCount = static_cast<std::uint64_t>(entries.size());
    if (currentCount >= kConcurrentMaxEntries) { result = OFSN_ERR_RESOURCE_EXHAUSTED; return; }
    const std::uint64_t addedBytes = static_cast<std::uint64_t>(stored.canonicalJson.size());
    const std::uint64_t newTotalItemBytes = lease->data.totalItemBytes + addedBytes;
    if (arraySerializedSize(currentCount + 1ULL, newTotalItemBytes)
        > kConcurrentMaxSerializedBytes) {
      result = OFSN_ERR_RESOURCE_EXHAUSTED;
      return;
    }

    entries.emplace(it, std::move(stored));
    lease->data.totalItemBytes = newTotalItemBytes;
    *out_value = 1;
  });
  return exStatus != OFSN_OK ? exStatus : result;
}

ofsn_status_t concurrentSetHas(ofsn_collections_concurrent_set_t* set,
                               const std::uint8_t* value,
                               std::uint64_t value_len,
                               std::int32_t* out_value) noexcept {
  if (out_value == nullptr) return OFSN_ERR_NULL_PTR;
  ConcurrentLease<ofsn_collections_concurrent_set_t> lease(set);
  if (!lease) return OFSN_ERR_NOT_INITIALIZED;

  ofsn_status_t result = OFSN_OK;
  const ofsn_status_t exStatus = ofsl::runtime::invokeWithExceptionStatus([&] {
    StoredValue stored;
    const auto status = decodeAndStoreValue(value, value_len, stored);
    if (status != OFSN_OK) { result = status; return; }

    std::shared_lock<std::shared_mutex> lock(lease->mutex);
    const auto& entries = lease->data.entries;
    const auto it = std::lower_bound(
        entries.begin(), entries.end(), stored.canonicalJson,
        [](const StoredValue& item, const ByteBuffer& keyBytes) {
          return lessUnsignedBytes(item.canonicalJson, keyBytes);
        });
    *out_value = (it != entries.end() && it->canonicalJson == stored.canonicalJson) ? 1 : 0;
  });
  return exStatus != OFSN_OK ? exStatus : result;
}

ofsn_status_t concurrentSetRemove(ofsn_collections_concurrent_set_t* set,
                                  const std::uint8_t* value,
                                  std::uint64_t value_len,
                                  std::int32_t* out_value) noexcept {
  if (out_value == nullptr) return OFSN_ERR_NULL_PTR;
  ConcurrentLease<ofsn_collections_concurrent_set_t> lease(set);
  if (!lease) return OFSN_ERR_NOT_INITIALIZED;

  ofsn_status_t result = OFSN_OK;
  const ofsn_status_t exStatus = ofsl::runtime::invokeWithExceptionStatus([&] {
    StoredValue stored;
    const auto status = decodeAndStoreValue(value, value_len, stored);
    if (status != OFSN_OK) { result = status; return; }

    std::unique_lock<std::shared_mutex> lock(lease->mutex);
    auto& entries = lease->data.entries;
    auto it = std::lower_bound(
        entries.begin(), entries.end(), stored.canonicalJson,
        [](const StoredValue& item, const ByteBuffer& keyBytes) {
          return lessUnsignedBytes(item.canonicalJson, keyBytes);
        });
    if (it == entries.end() || it->canonicalJson != stored.canonicalJson) {
      *out_value = 0;
      return;
    }
    lease->data.totalItemBytes -= static_cast<std::uint64_t>(it->canonicalJson.size());
    entries.erase(it);
    *out_value = 1;
  });
  return exStatus != OFSN_OK ? exStatus : result;
}

ofsn_status_t concurrentSetValues(ofsn_collections_concurrent_set_t* set,
                                  std::uint8_t* out_buf,
                                  std::uint64_t out_cap,
                                  std::uint64_t* out_len) noexcept {
  if (out_len == nullptr) return OFSN_ERR_NULL_PTR;
  if (out_buf == nullptr && out_cap != 0) return OFSN_ERR_NULL_PTR;
  ConcurrentLease<ofsn_collections_concurrent_set_t> lease(set);
  if (!lease) return OFSN_ERR_NOT_INITIALIZED;

  std::shared_lock<std::shared_mutex> lock(lease->mutex);
  return writeJsonArrayResult(
      lease->data.entries.size(),
      lease->data.totalItemBytes,
      [&](std::size_t idx) -> const ByteBuffer& {
        return lease->data.entries[idx].canonicalJson;
      },
      out_buf, out_cap, out_len);
}

}  // namespace ofsl::collections_concurrent
