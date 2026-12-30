// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2c-ofstd-db-compression-split
#include "memory_buffer_core.h"

// WHY：该适配器只桥接唯一 MemoryBufferCore，并使用 OFSTD 共享分配器暂存跨边界输出。
#include "../../c_api/ofsn_memory_buffer.h"
#include "../../runtime/ofsn_exception_status.h"
#include "../../runtime/ofsn_l0_security.hpp"
#include "../../runtime/ofsn_runtime_errors.h"
#include "../../runtime/ofsn_status.h"

#include <cstring>
#include <algorithm>
#include <cstddef>
#include <exception>
#include <limits>
#include <condition_variable>
#include <mutex>
#include <new>
#include <vector>

struct BufferEntry final {
  std::uint64_t handle = 0;
  std::uint64_t activeOperations = 0;
  std::size_t activeIndex = 0;
  bool closing = false;
};

using BufferHandleTable = ofsl::runtime::l0::GenerationalHandleTable<BufferEntry, 16U>;

struct MemoryModuleOwner final {
  ofsl::memory_buffer::MemoryBufferCore core;
  std::mutex registryMutex;
  std::condition_variable registryCondition;
  std::size_t activeOperations = 0;
  bool destroying = false;
  BufferHandleTable table{
      ofsl::runtime::l0::resolveHandleLimit(ofsl::runtime::l0::HandleLimitProfile::LightweightDefault),
      BufferHandleTable::maxPlatformPointerGeneration()};
  std::vector<std::uint64_t> activeTokens;

  ~MemoryModuleOwner() noexcept {
    std::unique_lock<std::mutex> lock(registryMutex);
    destroying = true;
    registryCondition.wait(lock, [this] { return activeOperations == 0; });
    for (const std::uint64_t token : activeTokens) {
      if (const auto* entry = table.borrow(token); entry != nullptr && entry->handle != 0) {
        try { core.bufferDestroy(entry->handle); } catch (...) {}
      }
      table.release(token);
    }
    activeTokens.clear();
  }
};

namespace ofsl::memory_buffer {
namespace {

using CoreBytes = std::vector<std::uint8_t>;

MemoryModuleOwner& generatedOwner() noexcept {
  static MemoryModuleOwner owner;
  return owner;
}

MemoryBufferCore& generatedCore() noexcept {
  return generatedOwner().core;
}

bool invalidInput(const std::uint8_t* input, std::uint64_t length) noexcept {
  return input == nullptr && length != 0;
}

bool invalidLength(std::uint64_t length) noexcept {
  return length > static_cast<std::uint64_t>(std::numeric_limits<std::size_t>::max());
}

ofsn_memory_buffer_t* encodeToken(const std::uint64_t token) noexcept {
  return reinterpret_cast<ofsn_memory_buffer_t*>(static_cast<std::uintptr_t>(token));
}

std::uint64_t decodeToken(const ofsn_memory_buffer_t* buffer) noexcept {
  return static_cast<std::uint64_t>(reinterpret_cast<std::uintptr_t>(buffer));
}

void removeActiveToken(MemoryModuleOwner& owner, const std::size_t index) noexcept {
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

class BufferLease final {
public:
  explicit BufferLease(ofsn_memory_buffer_t* buffer) noexcept {
    if (buffer == nullptr) return;
    auto& owner = generatedOwner();
    const std::uint64_t token = decodeToken(buffer);
    std::lock_guard<std::mutex> lock(owner.registryMutex);
    auto* entry = owner.table.borrow(token);
    if (owner.destroying || entry == nullptr || entry->closing || entry->handle == 0) return;
    owner_ = &owner;
    token_ = token;
    handle_ = entry->handle;
    ++owner_->activeOperations;
    ++entry->activeOperations;
    active_ = true;
  }

  ~BufferLease() {
    if (!active_) return;
    std::lock_guard<std::mutex> lock(owner_->registryMutex);
    if (auto* entry = owner_->table.borrow(token_); entry != nullptr && entry->activeOperations != 0) {
      --entry->activeOperations;
    }
    --owner_->activeOperations;
    if (owner_->activeOperations == 0) owner_->registryCondition.notify_all();
  }

  explicit operator bool() const noexcept { return active_; }
  MemoryBufferCore* core() const noexcept { return &owner_->core; }
  std::uint64_t handle() const noexcept { return handle_; }

private:
  MemoryModuleOwner* owner_ = nullptr;
  std::uint64_t token_ = 0;
  std::uint64_t handle_ = 0;
  bool active_ = false;
};

ofsn_status_t bufferOwnerStatus(ofsn_memory_buffer_t* buffer) noexcept {
  if (buffer == nullptr) return OFSN_ERR_NULL_PTR;
  auto& owner = generatedOwner();
  const std::uint64_t token = decodeToken(buffer);
  std::lock_guard<std::mutex> lock(owner.registryMutex);
  const auto* entry = owner.table.borrow(token);
  return !owner.destroying && entry != nullptr && !entry->closing && entry->handle != 0
      ? OFSN_OK : OFSN_ERR_NOT_INITIALIZED;
}

CoreBytes readCarrier(const std::uint8_t* input, std::uint64_t length) {
  if (length > static_cast<std::uint64_t>(std::numeric_limits<std::size_t>::max())) {
    throw std::bad_alloc();
  }
  CoreBytes bytes;
  if (length != 0) bytes.assign(input, input + static_cast<std::size_t>(length));
  return bytes;
}

BufferStorage stageCarrier(const CoreBytes& bytes) {
  return BufferStorage(bytes.begin(), bytes.end());
}

std::int32_t writeCarrier(
    const CoreBytes& bytes, std::uint8_t* output,
    std::uint64_t capacity, std::uint64_t* requiredLength) {
  if (requiredLength == nullptr) return OFSN_ERR_NULL_PTR;
  const auto staged = stageCarrier(bytes);
  const auto required = static_cast<std::uint64_t>(staged.size());
  if (output == nullptr && capacity == 0) {
    *requiredLength = required;
    return OFSN_OK;
  }
  if (output == nullptr) return OFSN_ERR_NULL_PTR;
  if (capacity < required) {
    *requiredLength = required;
    return OFSN_ERR_BUFFER_TOO_SMALL;
  }
  if (required != 0) std::memcpy(output, staged.data(), staged.size());
  *requiredLength = required;
  return OFSN_OK;
}

template <typename Callback>
std::int32_t invokeGeneratedCore(Callback&& callback) noexcept {
  try {
    return callback(generatedCore());
  } catch (...) {
    return ofsl::runtime::statusFromException(std::current_exception());
  }
}

}  // namespace

ofsn_status_t bufferCreate(
    std::uint64_t maxSize, ofsn_memory_buffer_t** output) noexcept {
  if (output == nullptr) return OFSN_ERR_NULL_PTR;
  *output = nullptr;
  try {
    auto& owner = generatedOwner();
    std::lock_guard<std::mutex> lock(owner.registryMutex);
    if (owner.destroying) return OFSN_ERR_NOT_INITIALIZED;
    const auto handle = owner.core.bufferCreate(maxSize);
    const std::uint64_t token = owner.table.allocate(BufferEntry{handle, 0, owner.activeTokens.size(), false});
    if (token == 0) {
      owner.core.bufferDestroy(handle);
      return OFSN_ERR_RESOURCE_EXHAUSTED;
    }
    try { owner.activeTokens.push_back(token); }
    catch (...) {
      owner.table.release(token);
      owner.core.bufferDestroy(handle);
      throw;
    }
    *output = encodeToken(token);
    return OFSN_OK;
  } catch (...) {
    return ofsl::runtime::statusFromException(std::current_exception());
  }
}

ofsn_status_t bufferCreateCopy(
    const std::uint8_t* input, std::uint64_t inputLength,
    std::uint64_t maxSize, ofsn_memory_buffer_t** output) noexcept {
  if (output == nullptr) return OFSN_ERR_NULL_PTR;
  *output = nullptr;
  if (invalidInput(input, inputLength)) return OFSN_ERR_NULL_PTR;
  if (invalidLength(inputLength)) return OFSN_ERR_RESOURCE_EXHAUSTED;
  try {
    const auto bytes = readCarrier(input, inputLength);
    auto& owner = generatedOwner();
    std::lock_guard<std::mutex> lock(owner.registryMutex);
    if (owner.destroying) return OFSN_ERR_NOT_INITIALIZED;
    const auto handle = owner.core.bufferCreateCopy(bytes, maxSize);
    const std::uint64_t token = owner.table.allocate(BufferEntry{handle, 0, owner.activeTokens.size(), false});
    if (token == 0) {
      owner.core.bufferDestroy(handle);
      return OFSN_ERR_RESOURCE_EXHAUSTED;
    }
    try { owner.activeTokens.push_back(token); }
    catch (...) {
      owner.table.release(token);
      owner.core.bufferDestroy(handle);
      throw;
    }
    *output = encodeToken(token);
    return OFSN_OK;
  } catch (...) {
    return ofsl::runtime::statusFromException(std::current_exception());
  }
}

ofsn_status_t bufferDestroy(ofsn_memory_buffer_t* buffer) noexcept {
  if (buffer == nullptr) return OFSN_ERR_NULL_PTR;
  auto& owner = generatedOwner();
  const std::uint64_t token = decodeToken(buffer);
  std::unique_lock<std::mutex> lock(owner.registryMutex);
  auto* entry = owner.table.borrow(token);
  if (owner.destroying || entry == nullptr || entry->closing || entry->handle == 0) {
    return OFSN_ERR_NOT_INITIALIZED;
  }
  if (entry->activeOperations != 0 || owner.activeOperations != 0) return OFSN_ERR_BUSY;
  entry->closing = true;
  const auto handle = entry->handle;
  try {
    owner.core.bufferDestroy(handle);
    removeActiveToken(owner, entry->activeIndex);
    owner.table.release(token);
    return OFSN_OK;
  } catch (...) {
    entry->closing = false;
    return ofsl::runtime::statusFromException(std::current_exception());
  }
}

ofsn_status_t bufferGetSize(ofsn_memory_buffer_t* buffer, std::uint64_t* output) noexcept {
  if (output == nullptr) return OFSN_ERR_NULL_PTR;
  BufferLease lease(buffer);
  if (!lease) return bufferOwnerStatus(buffer);
  try {
    *output = lease.core()->bufferGetSize(lease.handle());
    return OFSN_OK;
  } catch (...) {
    return ofsl::runtime::statusFromException(std::current_exception());
  }
}

ofsn_status_t bufferGetCapacity(ofsn_memory_buffer_t* buffer, std::uint64_t* output) noexcept {
  if (output == nullptr) return OFSN_ERR_NULL_PTR;
  BufferLease lease(buffer);
  if (!lease) return bufferOwnerStatus(buffer);
  try {
    *output = lease.core()->bufferGetCapacity(lease.handle());
    return OFSN_OK;
  } catch (...) {
    return ofsl::runtime::statusFromException(std::current_exception());
  }
}

ofsn_status_t bufferGetMaxSize(ofsn_memory_buffer_t* buffer, std::uint64_t* output) noexcept {
  if (output == nullptr) return OFSN_ERR_NULL_PTR;
  BufferLease lease(buffer);
  if (!lease) return bufferOwnerStatus(buffer);
  try {
    *output = lease.core()->bufferGetMaxSize(lease.handle());
    return OFSN_OK;
  } catch (...) {
    return ofsl::runtime::statusFromException(std::current_exception());
  }
}

ofsn_status_t bufferClear(ofsn_memory_buffer_t* buffer) noexcept {
  BufferLease lease(buffer);
  if (!lease) return bufferOwnerStatus(buffer);
  try {
    lease.core()->bufferClear(lease.handle());
    return OFSN_OK;
  } catch (...) {
    return ofsl::runtime::statusFromException(std::current_exception());
  }
}

ofsn_status_t bufferReserve(ofsn_memory_buffer_t* buffer, std::uint64_t capacity) noexcept {
  BufferLease lease(buffer);
  if (!lease) return bufferOwnerStatus(buffer);
  try {
    lease.core()->bufferReserve(lease.handle(), capacity);
    return OFSN_OK;
  } catch (...) {
    return ofsl::runtime::statusFromException(std::current_exception());
  }
}

ofsn_status_t bufferResize(
    ofsn_memory_buffer_t* buffer, std::uint64_t size, std::uint32_t fill) noexcept {
  BufferLease lease(buffer);
  if (!lease) return bufferOwnerStatus(buffer);
  try {
    lease.core()->bufferResize(lease.handle(), size, fill);
    return OFSN_OK;
  } catch (...) {
    return ofsl::runtime::statusFromException(std::current_exception());
  }
}

ofsn_status_t bufferAssign(
    ofsn_memory_buffer_t* buffer, const std::uint8_t* input,
    std::uint64_t inputLength) noexcept {
  BufferLease lease(buffer);
  if (!lease) return bufferOwnerStatus(buffer);
  if (invalidInput(input, inputLength)) return OFSN_ERR_NULL_PTR;
  if (invalidLength(inputLength)) return OFSN_ERR_RESOURCE_EXHAUSTED;
  try {
    lease.core()->bufferAssign(lease.handle(), readCarrier(input, inputLength));
    return OFSN_OK;
  } catch (...) {
    return ofsl::runtime::statusFromException(std::current_exception());
  }
}

ofsn_status_t bufferAppend(
    ofsn_memory_buffer_t* buffer, const std::uint8_t* input,
    std::uint64_t inputLength) noexcept {
  BufferLease lease(buffer);
  if (!lease) return bufferOwnerStatus(buffer);
  if (invalidInput(input, inputLength)) return OFSN_ERR_NULL_PTR;
  if (invalidLength(inputLength)) return OFSN_ERR_RESOURCE_EXHAUSTED;
  try {
    lease.core()->bufferAppend(lease.handle(), readCarrier(input, inputLength));
    return OFSN_OK;
  } catch (...) {
    return ofsl::runtime::statusFromException(std::current_exception());
  }
}

ofsn_status_t bufferInsert(
    ofsn_memory_buffer_t* buffer, std::uint64_t offset,
    const std::uint8_t* input, std::uint64_t inputLength) noexcept {
  BufferLease lease(buffer);
  if (!lease) return bufferOwnerStatus(buffer);
  if (invalidInput(input, inputLength)) return OFSN_ERR_NULL_PTR;
  if (invalidLength(inputLength)) return OFSN_ERR_RESOURCE_EXHAUSTED;
  try {
    lease.core()->bufferInsert(lease.handle(), offset, readCarrier(input, inputLength));
    return OFSN_OK;
  } catch (...) {
    return ofsl::runtime::statusFromException(std::current_exception());
  }
}

ofsn_status_t bufferErase(
    ofsn_memory_buffer_t* buffer, std::uint64_t offset,
    std::uint64_t length) noexcept {
  BufferLease lease(buffer);
  if (!lease) return bufferOwnerStatus(buffer);
  try {
    lease.core()->bufferErase(lease.handle(), offset, length);
    return OFSN_OK;
  } catch (...) {
    return ofsl::runtime::statusFromException(std::current_exception());
  }
}

ofsn_status_t bufferRead(
    ofsn_memory_buffer_t* buffer, std::uint64_t offset,
    std::uint64_t requestedLength, std::uint8_t* output,
    std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  BufferLease lease(buffer);
  if (!lease) return bufferOwnerStatus(buffer);
  try {
    return writeCarrier(
        lease.core()->bufferRead(lease.handle(), offset, requestedLength),
        output, capacity, requiredLength);
  } catch (...) {
    return ofsl::runtime::statusFromException(std::current_exception());
  }
}

std::int32_t bytesCopy(
    const std::uint8_t* input, std::uint64_t inputLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  if (invalidInput(input, inputLength)) return OFSN_ERR_NULL_PTR;
  return invokeGeneratedCore([&](MemoryBufferCore& core) {
    return writeCarrier(core.bytesCopy(readCarrier(input, inputLength)), output, capacity, requiredLength);
  });
}

std::int32_t bytesMove(
    const std::uint8_t* input, std::uint64_t inputLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  if (invalidInput(input, inputLength)) return OFSN_ERR_NULL_PTR;
  return invokeGeneratedCore([&](MemoryBufferCore& core) {
    return writeCarrier(core.bytesMove(readCarrier(input, inputLength)), output, capacity, requiredLength);
  });
}

std::int32_t bytesFill(
    std::uint64_t length, std::uint32_t value,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  return invokeGeneratedCore([&](MemoryBufferCore& core) {
    return writeCarrier(core.bytesFill(length, value), output, capacity, requiredLength);
  });
}

std::int32_t bytesCompare(
    const std::uint8_t* left, std::uint64_t leftLength,
    const std::uint8_t* right, std::uint64_t rightLength,
    std::int32_t* value) noexcept {
  if (invalidInput(left, leftLength) || invalidInput(right, rightLength) || value == nullptr) {
    return OFSN_ERR_NULL_PTR;
  }
  return invokeGeneratedCore([&](MemoryBufferCore& core) {
    const auto candidate = core.bytesCompare(readCarrier(left, leftLength), readCarrier(right, rightLength));
    *value = candidate;
    return OFSN_OK;
  });
}

std::int32_t bytesEqual(
    const std::uint8_t* left, std::uint64_t leftLength,
    const std::uint8_t* right, std::uint64_t rightLength,
    std::int32_t* value) noexcept {
  if (invalidInput(left, leftLength) || invalidInput(right, rightLength) || value == nullptr) {
    return OFSN_ERR_NULL_PTR;
  }
  return invokeGeneratedCore([&](MemoryBufferCore& core) {
    const auto candidate = core.bytesEqual(readCarrier(left, leftLength), readCarrier(right, rightLength));
    *value = candidate ? 1 : 0;
    return OFSN_OK;
  });
}

std::int32_t bytesFind(
    const std::uint8_t* input, std::uint64_t inputLength,
    const std::uint8_t* needle, std::uint64_t needleLength,
    std::uint64_t startOffset, std::int32_t* found, std::uint64_t* offset) noexcept {
  if (invalidInput(input, inputLength) || invalidInput(needle, needleLength)
      || found == nullptr || offset == nullptr) {
    return OFSN_ERR_NULL_PTR;
  }
  return invokeGeneratedCore([&](MemoryBufferCore& core) {
    const auto candidate = core.bytesFind(
        readCarrier(input, inputLength), readCarrier(needle, needleLength), startOffset);
    *found = candidate.found ? 1 : 0;
    *offset = candidate.offset;
    return OFSN_OK;
  });
}

std::int32_t bytesSecureZero(
    std::uint64_t length,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  return invokeGeneratedCore([&](MemoryBufferCore& core) {
    return writeCarrier(core.bytesSecureZero(length), output, capacity, requiredLength);
  });
}

// 清理本实例持有的全部 Buffer 资源。
std::int32_t ownerCleanup() noexcept {
  auto& owner = generatedOwner();
  std::unique_lock<std::mutex> lock(owner.registryMutex);
  if (owner.destroying) return OFSN_OK;
  for (const std::uint64_t token : owner.activeTokens) {
    if (auto* entry = owner.table.borrow(token); entry != nullptr) {
      entry->closing = true;
    }
  }
  owner.registryCondition.wait(lock, [&owner] {
    if (owner.destroying) return true;
    for (const std::uint64_t token : owner.activeTokens) {
      const auto* entry = owner.table.borrow(token);
      if (entry != nullptr && entry->closing && entry->activeOperations != 0) {
        return false;
      }
    }
    return true;
  });
  if (owner.destroying) return OFSN_OK;
  for (const std::uint64_t token : owner.activeTokens) {
    auto* entry = owner.table.borrow(token);
    if (entry != nullptr && entry->handle != 0) {
      static_cast<void>(ofsl::runtime::invokeWithExceptionStatus([&] {
        owner.core.bufferDestroy(entry->handle);
      }));
    }
    owner.table.release(token);
  }
  owner.activeTokens.clear();
  return OFSN_OK;
}

}  // namespace ofsl::memory_buffer
