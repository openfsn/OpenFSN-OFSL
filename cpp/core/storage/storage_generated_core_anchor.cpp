// storage Generated Core 锚点：将 C ABI 缓冲与资源句柄安全桥接到 StorageCore。
// @aiep ofsl-storage-plan-0001-overview#feature/core-real
#include "storage_core.h"

#include "../../c_api/ofsn_storage.h"
#include "../../runtime/ofsn_exception_status.h"
#include "../../runtime/ofsn_l0_security.hpp"

#include <condition_variable>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <limits>
#include <memory>
#include <mutex>
#include <new>
#include <vector>

struct StorageEntry final {
  std::unique_ptr<ofsl::storage::StorageCore> core;
  std::size_t activeOperations = 0;
  std::size_t activeIndex = 0;
  bool closing = false;
};

using StorageHandleTable = ofsl::runtime::l0::GenerationalHandleTable<StorageEntry, 16U>;

struct StorageModuleOwner final {
  std::mutex mutex;
  std::condition_variable condition;
  bool destroying = false;
  std::size_t activeOperations = 0;
  StorageHandleTable table{
      ofsl::runtime::l0::resolveHandleLimit(ofsl::runtime::l0::HandleLimitProfile::LightweightDefault),
      StorageHandleTable::maxPlatformPointerGeneration()};
  std::vector<std::uint64_t> activeTokens;

  ~StorageModuleOwner() noexcept {
    std::unique_lock<std::mutex> lock(mutex);
    destroying = true;
    condition.wait(lock, [this] { return activeOperations == 0; });
    for (const std::uint64_t token : activeTokens) {
      table.release(token);
    }
    activeTokens.clear();
  }
};

namespace ofsl::storage {
namespace {

using Bytes = ofsl::ofstd::ByteStorage;

StorageModuleOwner& moduleOwner() noexcept {
  static StorageModuleOwner owner;
  return owner;
}

ofsn_storage_t* encodeToken(const std::uint64_t token) noexcept {
  return reinterpret_cast<ofsn_storage_t*>(static_cast<std::uintptr_t>(token));
}

std::uint64_t decodeToken(const ofsn_storage_t* handle) noexcept {
  return static_cast<std::uint64_t>(reinterpret_cast<std::uintptr_t>(handle));
}

void removeActiveToken(StorageModuleOwner& owner, const std::size_t index) noexcept {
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

bool anyClosingBusy(const StorageModuleOwner& owner) noexcept {
  for (const std::uint64_t token : owner.activeTokens) {
    const auto* entry = owner.table.borrow(token);
    if (entry != nullptr && entry->closing && entry->activeOperations != 0) {
      return true;
    }
  }
  return false;
}

class StorageLease final {
public:
  explicit StorageLease(ofsn_storage_t* store) noexcept {
    if (store == nullptr) return;
    auto& owner = moduleOwner();
    const std::uint64_t token = decodeToken(store);
    std::lock_guard<std::mutex> lock(owner.mutex);
    auto* entry = owner.table.borrow(token);
    if (owner.destroying || entry == nullptr || entry->closing || entry->core == nullptr) {
      return;
    }
    owner_ = &owner;
    token_ = token;
    core_ = entry->core.get();
    active_ = true;
    ++owner_->activeOperations;
    ++entry->activeOperations;
  }

  ~StorageLease() noexcept {
    if (!active_ || owner_ == nullptr || token_ == 0) return;
    std::lock_guard<std::mutex> lock(owner_->mutex);
    if (auto* entry = owner_->table.borrow(token_); entry != nullptr && entry->activeOperations > 0) {
      --entry->activeOperations;
    }
    if (owner_->activeOperations > 0) --owner_->activeOperations;
    owner_->condition.notify_all();
  }

  StorageLease(const StorageLease&) = delete;
  StorageLease& operator=(const StorageLease&) = delete;

  explicit operator bool() const noexcept { return active_; }
  StorageCore* core() const noexcept { return core_; }

private:
  StorageModuleOwner* owner_ = nullptr;
  std::uint64_t token_ = 0;
  StorageCore* core_ = nullptr;
  bool active_ = false;
};

// WHY：C ABI 锚点层临时拷贝的明文口令、键与值在退出或异常路径须强制清零。
class AnchorScrubGuard final {
public:
  explicit AnchorScrubGuard(Bytes& target) noexcept : target_(&target) {}
  AnchorScrubGuard(const AnchorScrubGuard&) = delete;
  AnchorScrubGuard& operator=(const AnchorScrubGuard&) = delete;
  ~AnchorScrubGuard() noexcept {
    if (target_ != nullptr) {
      StorageCore::scrubBytes(*target_);
    }
  }

private:
  Bytes* target_;
};

ofsn_status_t validateOutputTransport(
    const std::uint8_t* output,
    std::uint64_t capacity,
    const std::uint64_t* requiredLength) noexcept {
  if (requiredLength == nullptr || (output == nullptr && capacity != 0)) return OFSN_ERR_NULL_PTR;
  return OFSN_OK;
}

ofsn_status_t readCarrier(
    const std::uint8_t* input,
    std::uint64_t inputLength,
    Bytes& carrier) {
  // WHY：指针区间差由 ptrdiff_t 表示，超界长度必须在指针运算前拒绝。
  if (inputLength > static_cast<std::uint64_t>(std::numeric_limits<std::ptrdiff_t>::max())
      || inputLength > static_cast<std::uint64_t>(std::numeric_limits<std::size_t>::max())
      || inputLength > static_cast<std::uint64_t>(carrier.max_size())) return OFSN_ERR_RESOURCE_EXHAUSTED;
  carrier.clear();
  if (inputLength != 0) {
    carrier.assign(input, input + static_cast<std::size_t>(inputLength));
  }
  return OFSN_OK;
}

ofsn_status_t writeCarrier(
    const Bytes& carrier,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  const auto transportStatus = validateOutputTransport(output, capacity, requiredLength);
  if (transportStatus != OFSN_OK) return transportStatus;
  const auto required = static_cast<std::uint64_t>(carrier.size());
  if (output == nullptr && capacity == 0) {
    *requiredLength = required;
    return OFSN_OK;
  }
  if (capacity < required) {
    *requiredLength = required;
    return OFSN_ERR_BUFFER_TOO_SMALL;
  }
  if (!carrier.empty()) std::memcpy(output, carrier.data(), carrier.size());
  *requiredLength = required;
  return OFSN_OK;
}

ofsn_status_t statusFromCore(StorageCore::Status status) noexcept {
  switch (status) {
    case StorageCore::Status::ok: return OFSN_OK;
    case StorageCore::Status::invalid_argument: return OFSN_ERR_INVALID_ARG;
    case StorageCore::Status::not_initialized: return OFSN_STORAGE_ERR_NOT_INITIALIZED;
    case StorageCore::Status::not_found: return OFSN_STORAGE_ERR_NOT_FOUND;
    case StorageCore::Status::corrupt_blob: return OFSN_STORAGE_ERR_CORRUPT_BLOB;
    case StorageCore::Status::not_supported: return OFSN_ERR_NOT_SUPPORTED;
    case StorageCore::Status::resource_exhausted: return OFSN_ERR_RESOURCE_EXHAUSTED;
    case StorageCore::Status::io_error: return OFSN_ERR_INTERNAL;
  }
  return OFSN_ERR_INTERNAL;
}

ofsn_status_t invokeGet(
    StorageCore& core,
    const std::uint8_t* input,
    std::uint64_t inputLength,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  const auto transportStatus = validateOutputTransport(output, capacity, requiredLength);
  if (transportStatus != OFSN_OK) return transportStatus;
  if (input == nullptr && inputLength != 0) return OFSN_ERR_NULL_PTR;
  Bytes key;
  Bytes result;
  AnchorScrubGuard scrubKey(key);
  AnchorScrubGuard scrubResult(result);
  auto operationStatus = OFSN_ERR_INTERNAL;
  const auto exceptionStatus = ofsl::runtime::invokeWithExceptionStatus([&] {
    operationStatus = readCarrier(input, inputLength, key);
    if (operationStatus == OFSN_OK) operationStatus = statusFromCore(core.get(key, result));
  });
  if (exceptionStatus != OFSN_OK) return exceptionStatus;
  if (operationStatus != OFSN_OK) return operationStatus;
  return writeCarrier(result, output, capacity, requiredLength);
}

}  // namespace

ofsn_status_t create(
    const ofsn_context_t*,
    const std::uint8_t* payload,
    std::uint64_t payloadLength,
    ofsn_storage_t** outHandle) noexcept {
  if (outHandle == nullptr) return OFSN_ERR_NULL_PTR;
  *outHandle = nullptr;
  if (payload == nullptr && payloadLength != 0) return OFSN_ERR_NULL_PTR;
  std::unique_ptr<StorageCore> core;
  auto operationStatus = OFSN_ERR_INTERNAL;
  const auto exceptionStatus = ofsl::runtime::invokeWithExceptionStatus([&] {
    Bytes carrier;
    AnchorScrubGuard scrubCarrier(carrier);
    operationStatus = readCarrier(payload, payloadLength, carrier);
    if (operationStatus != OFSN_OK) return;
    core = std::make_unique<StorageCore>();
    operationStatus = statusFromCore(core->create(carrier));
  });
  if (exceptionStatus != OFSN_OK) return exceptionStatus;
  if (operationStatus != OFSN_OK) return operationStatus;

  auto& owner = moduleOwner();
  std::lock_guard<std::mutex> lock(owner.mutex);
  if (owner.destroying) return OFSN_ERR_NOT_INITIALIZED;
  const std::uint64_t token = owner.table.allocate(
      StorageEntry{std::move(core), 0, owner.activeTokens.size(), false});
  if (token == 0) return OFSN_ERR_RESOURCE_EXHAUSTED;
  try {
    owner.activeTokens.push_back(token);
  } catch (...) {
    owner.table.release(token);
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  }
  *outHandle = encodeToken(token);
  return OFSN_OK;
}

ofsn_status_t set(
    const ofsn_context_t*,
    ofsn_storage_t* store,
    const std::uint8_t* key,
    std::uint64_t keyLength,
    const std::uint8_t* value,
    std::uint64_t valueLength) noexcept {
  if (store == nullptr) return OFSN_ERR_NULL_PTR;
  if ((key == nullptr && keyLength != 0) || (value == nullptr && valueLength != 0)) {
    return OFSN_ERR_NULL_PTR;
  }
  StorageLease lease(store);
  if (!lease) return OFSN_ERR_NOT_INITIALIZED;
  auto operationStatus = OFSN_ERR_INTERNAL;
  const auto exceptionStatus = ofsl::runtime::invokeWithExceptionStatus([&] {
    Bytes keyBytes;
    Bytes valueBytes;
    AnchorScrubGuard scrubKey(keyBytes);
    AnchorScrubGuard scrubValue(valueBytes);
    operationStatus = readCarrier(key, keyLength, keyBytes);
    if (operationStatus != OFSN_OK) return;
    operationStatus = readCarrier(value, valueLength, valueBytes);
    if (operationStatus == OFSN_OK) operationStatus = statusFromCore(lease.core()->set(keyBytes, valueBytes));
  });
  return exceptionStatus == OFSN_OK ? operationStatus : exceptionStatus;
}

ofsn_status_t get(
    const ofsn_context_t*,
    ofsn_storage_t* store,
    const std::uint8_t* key,
    std::uint64_t keyLength,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  if (store == nullptr) return OFSN_ERR_NULL_PTR;
  StorageLease lease(store);
  if (!lease) return OFSN_ERR_NOT_INITIALIZED;
  return invokeGet(*lease.core(), key, keyLength, output, capacity, requiredLength);
}

ofsn_status_t remove(
    const ofsn_context_t*,
    ofsn_storage_t* store,
    const std::uint8_t* key,
    std::uint64_t keyLength) noexcept {
  if (store == nullptr) return OFSN_ERR_NULL_PTR;
  if (key == nullptr && keyLength != 0) return OFSN_ERR_NULL_PTR;
  StorageLease lease(store);
  if (!lease) return OFSN_ERR_NOT_INITIALIZED;
  auto operationStatus = OFSN_ERR_INTERNAL;
  const auto exceptionStatus = ofsl::runtime::invokeWithExceptionStatus([&] {
    Bytes keyBytes;
    AnchorScrubGuard scrubKey(keyBytes);
    operationStatus = readCarrier(key, keyLength, keyBytes);
    if (operationStatus == OFSN_OK) operationStatus = statusFromCore(lease.core()->remove(keyBytes));
  });
  return exceptionStatus == OFSN_OK ? operationStatus : exceptionStatus;
}

ofsn_status_t clear(
    const ofsn_context_t*,
    ofsn_storage_t* store) noexcept {
  if (store == nullptr) return OFSN_ERR_NULL_PTR;
  StorageLease lease(store);
  if (!lease) return OFSN_ERR_NOT_INITIALIZED;
  auto operationStatus = OFSN_ERR_INTERNAL;
  const auto exceptionStatus = ofsl::runtime::invokeWithExceptionStatus([&] {
    operationStatus = statusFromCore(lease.core()->clear());
  });
  return exceptionStatus == OFSN_OK ? operationStatus : exceptionStatus;
}

ofsn_status_t exportSnapshot(
    const ofsn_context_t*,
    ofsn_storage_t* store,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  if (store == nullptr) return OFSN_ERR_NULL_PTR;
  const auto transportStatus = validateOutputTransport(output, capacity, requiredLength);
  if (transportStatus != OFSN_OK) return transportStatus;
  StorageLease lease(store);
  if (!lease) return OFSN_ERR_NOT_INITIALIZED;
  Bytes snapshot;
  auto operationStatus = OFSN_ERR_INTERNAL;
  const auto exceptionStatus = ofsl::runtime::invokeWithExceptionStatus([&] {
    operationStatus = statusFromCore(lease.core()->exportSnapshot(snapshot));
  });
  if (exceptionStatus != OFSN_OK) return exceptionStatus;
  if (operationStatus != OFSN_OK) return operationStatus;
  return writeCarrier(snapshot, output, capacity, requiredLength);
}

ofsn_status_t importSnapshot(
    const ofsn_context_t*,
    ofsn_storage_t* store,
    const std::uint8_t* snapshot,
    std::uint64_t snapshotLength) noexcept {
  if (store == nullptr) return OFSN_ERR_NULL_PTR;
  if (snapshot == nullptr && snapshotLength != 0) return OFSN_ERR_NULL_PTR;
  StorageLease lease(store);
  if (!lease) return OFSN_ERR_NOT_INITIALIZED;
  auto operationStatus = OFSN_ERR_INTERNAL;
  const auto exceptionStatus = ofsl::runtime::invokeWithExceptionStatus([&] {
    Bytes blob;
    operationStatus = readCarrier(snapshot, snapshotLength, blob);
    if (operationStatus == OFSN_OK) operationStatus = statusFromCore(lease.core()->importSnapshot(blob));
  });
  return exceptionStatus == OFSN_OK ? operationStatus : exceptionStatus;
}

ofsn_status_t dispose(ofsn_storage_t* store) noexcept {
  if (store == nullptr) return OFSN_ERR_NULL_PTR;
  auto& owner = moduleOwner();
  const std::uint64_t token = decodeToken(store);
  std::unique_lock<std::mutex> lock(owner.mutex);
  auto* entry = owner.table.borrow(token);
  if (owner.destroying || entry == nullptr || entry->closing || entry->core == nullptr) {
    return OFSN_ERR_NOT_INITIALIZED;
  }
  entry->closing = true;
  owner.condition.wait(lock, [&owner, token] {
    const auto* cur = owner.table.borrow(token);
    return owner.destroying || cur == nullptr || cur->activeOperations == 0;
  });
  if (owner.destroying) return OFSN_ERR_NOT_INITIALIZED;
  entry = owner.table.borrow(token);
  if (entry == nullptr) return OFSN_ERR_NOT_INITIALIZED;
  removeActiveToken(owner, entry->activeIndex);
  owner.table.release(token);
  return OFSN_OK;
}

// 清理本实例持有的全部 StorageRef 安全存储实例并触发秘密内存擦除。
ofsn_status_t ownerCleanup() noexcept {
  auto& owner = moduleOwner();
  std::unique_lock<std::mutex> lock(owner.mutex);
  if (owner.destroying) return OFSN_OK;
  for (const std::uint64_t token : owner.activeTokens) {
    if (auto* entry = owner.table.borrow(token); entry != nullptr) {
      entry->closing = true;
    }
  }
  owner.condition.wait(lock, [&owner] {
    return owner.destroying || !anyClosingBusy(owner);
  });
  if (owner.destroying) return OFSN_OK;
  for (const std::uint64_t token : owner.activeTokens) {
    owner.table.release(token);
  }
  owner.activeTokens.clear();
  return OFSN_OK;
}

}  // namespace ofsl::storage
