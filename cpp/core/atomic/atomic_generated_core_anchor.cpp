#include "atomic_core.h"

// @aiep ofsl-ofstd-v2-0-0-breaking-public-surface-upgrade-plan#feature/ofstd-wave2
// WHY：该适配器只把 C opaque handle 绑定到唯一 AtomicCore，不复制原子语义。
#include "../../c_api/ofsn_atomic.h"
#include "../../runtime/ofsn_exception_status.h"
#include "../../runtime/ofsn_l0_security.hpp"

#include <algorithm>
#include <cstdint>
#include <cstddef>
#include <condition_variable>
#include <exception>
#include <mutex>
#include <new>
#include <vector>

struct AtomicModuleOwner;

struct AtomicEntry final {
  std::uint64_t handle = 0;
  std::uint64_t activeOperations = 0;
  std::size_t activeIndex = 0;
  bool closing = false;
};

using AtomicHandleTable = ofsl::runtime::l0::GenerationalHandleTable<AtomicEntry, 16U>;

struct AtomicModuleOwner final {
  ofsl::atomic::AtomicCore core;
  std::mutex registryMutex;
  std::condition_variable registryCondition;
  std::size_t activeOperations = 0;
  bool destroying = false;
  AtomicHandleTable table{
      ofsl::runtime::l0::resolveHandleLimit(ofsl::runtime::l0::HandleLimitProfile::LightweightDefault),
      AtomicHandleTable::maxPlatformPointerGeneration()};
  std::vector<std::uint64_t> activeTokens;

  ~AtomicModuleOwner() noexcept {
    std::unique_lock<std::mutex> lock(registryMutex);
    destroying = true;
    registryCondition.wait(lock, [this] { return activeOperations == 0; });
    for (const std::uint64_t token : activeTokens) {
      if (const auto* entry = table.borrow(token); entry != nullptr && entry->handle != 0) {
        try { core.valueDestroy(entry->handle); } catch (...) {}
      }
      table.release(token);
    }
    activeTokens.clear();
  }
};

namespace ofsl::atomic {
namespace {

AtomicModuleOwner& generatedOwner() noexcept {
  static AtomicModuleOwner owner;
  return owner;
}

AtomicCore& generatedCore() noexcept {
  return generatedOwner().core;
}

ofsn_atomic_value_t* encodeToken(const std::uint64_t token) noexcept {
  return reinterpret_cast<ofsn_atomic_value_t*>(static_cast<std::uintptr_t>(token));
}

std::uint64_t decodeToken(const ofsn_atomic_value_t* value) noexcept {
  return static_cast<std::uint64_t>(reinterpret_cast<std::uintptr_t>(value));
}

void removeActiveToken(AtomicModuleOwner& owner, const std::size_t index) noexcept {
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

class ValueLease final {
public:
  explicit ValueLease(ofsn_atomic_value_t* value) noexcept {
    if (value == nullptr) return;
    auto& owner = generatedOwner();
    const std::uint64_t token = decodeToken(value);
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

  ~ValueLease() {
    if (!active_) return;
    std::lock_guard<std::mutex> lock(owner_->registryMutex);
    if (auto* entry = owner_->table.borrow(token_); entry != nullptr && entry->activeOperations != 0) {
      --entry->activeOperations;
    }
    --owner_->activeOperations;
    if (owner_->activeOperations == 0) owner_->registryCondition.notify_all();
  }

  explicit operator bool() const noexcept { return active_; }
  AtomicCore* core() const noexcept { return &owner_->core; }
  std::uint64_t handle() const noexcept { return handle_; }

private:
  AtomicModuleOwner* owner_ = nullptr;
  std::uint64_t token_ = 0;
  std::uint64_t handle_ = 0;
  bool active_ = false;
};

ofsn_status_t valueOwnerStatus(ofsn_atomic_value_t* value) noexcept {
  if (value == nullptr) return OFSN_ERR_NULL_PTR;
  auto& owner = generatedOwner();
  const std::uint64_t token = decodeToken(value);
  std::lock_guard<std::mutex> lock(owner.registryMutex);
  const auto* entry = owner.table.borrow(token);
  return !owner.destroying && entry != nullptr && !entry->closing && entry->handle != 0
      ? OFSN_OK : OFSN_ERR_NOT_INITIALIZED;
}

ofsn_status_t statusFromCurrentException() noexcept {
  return ofsl::runtime::statusFromException(std::current_exception());
}

}  // namespace

ofsn_status_t valueCreate(
    ofsn_atomic_type_t type, std::uint64_t initialValue,
    ofsn_atomic_value_t** output) noexcept {
  if (output == nullptr) return OFSN_ERR_NULL_PTR;
  *output = nullptr;
  try {
    auto& owner = generatedOwner();
    std::lock_guard<std::mutex> lock(owner.registryMutex);
    if (owner.destroying) return OFSN_ERR_NOT_INITIALIZED;
    const auto handle = owner.core.valueCreate(type, initialValue);
    const std::uint64_t token = owner.table.allocate(AtomicEntry{handle, 0, owner.activeTokens.size(), false});
    if (token == 0) {
      owner.core.valueDestroy(handle);
      return OFSN_ERR_RESOURCE_EXHAUSTED;
    }
    try { owner.activeTokens.push_back(token); }
    catch (...) {
      owner.table.release(token);
      owner.core.valueDestroy(handle);
      throw;
    }
    *output = encodeToken(token);
    return OFSN_OK;
  } catch (...) {
    return statusFromCurrentException();
  }
}

ofsn_status_t valueDestroy(ofsn_atomic_value_t* value) noexcept {
  if (value == nullptr) return OFSN_ERR_NULL_PTR;
  auto& owner = generatedOwner();
  const std::uint64_t token = decodeToken(value);
  std::unique_lock<std::mutex> lock(owner.registryMutex);
  auto* entry = owner.table.borrow(token);
  if (owner.destroying || entry == nullptr || entry->closing || entry->handle == 0) {
    return OFSN_ERR_NOT_INITIALIZED;
  }
  if (entry->activeOperations != 0 || owner.activeOperations != 0) return OFSN_ERR_BUSY;
  entry->closing = true;
  const auto handle = entry->handle;
  try {
    owner.core.valueDestroy(handle);
    removeActiveToken(owner, entry->activeIndex);
    owner.table.release(token);
    return OFSN_OK;
  } catch (...) {
    entry->closing = false;
    return statusFromCurrentException();
  }
}

ofsn_status_t valueLoad(
    ofsn_atomic_value_t* value, ofsn_atomic_memory_order_t order,
    std::uint64_t* output) noexcept {
  ValueLease lease(value);
  if (!lease) return valueOwnerStatus(value);
  return ofsl::atomic::valueLoad(lease.core(), lease.handle(), order, output);
}

ofsn_status_t valueStore(
    ofsn_atomic_value_t* value, std::uint64_t newValue,
    ofsn_atomic_memory_order_t order) noexcept {
  ValueLease lease(value);
  if (!lease) return valueOwnerStatus(value);
  return ofsl::atomic::valueStore(lease.core(), lease.handle(), newValue, order);
}

ofsn_status_t valueExchange(
    ofsn_atomic_value_t* value, std::uint64_t newValue,
    ofsn_atomic_memory_order_t order, std::uint64_t* output) noexcept {
  ValueLease lease(value);
  if (!lease) return valueOwnerStatus(value);
  return ofsl::atomic::valueExchange(lease.core(), lease.handle(), newValue, order, output);
}

ofsn_status_t valueCompareExchange(
    ofsn_atomic_value_t* value, std::uint64_t expected,
    std::uint64_t desired, ofsn_atomic_memory_order_t successOrder,
    ofsn_atomic_memory_order_t failureOrder, std::uint64_t* observed,
    std::int32_t* exchanged) noexcept {
  ValueLease lease(value);
  if (!lease) return valueOwnerStatus(value);
  return ofsl::atomic::valueCompareExchange(
      lease.core(), lease.handle(), expected, desired, successOrder,
      failureOrder, observed, exchanged);
}

ofsn_status_t valueFetchCalculate(
    ofsn_atomic_value_t* value, ofsn_atomic_fetch_operation_t operation,
    std::uint64_t operand, ofsn_atomic_memory_order_t order,
    std::uint64_t* output) noexcept {
  ValueLease lease(value);
  if (!lease) return valueOwnerStatus(value);
  return ofsl::atomic::valueFetchCalculate(
      lease.core(), lease.handle(), operation, operand, order, output);
}

// 清理本实例持有的全部原子值句柄。
ofsn_status_t ownerCleanup() noexcept {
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
        owner.core.valueDestroy(entry->handle);
      }));
    }
    owner.table.release(token);
  }
  owner.activeTokens.clear();
  return OFSN_OK;
}

}  // namespace ofsl::atomic
