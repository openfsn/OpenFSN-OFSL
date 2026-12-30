#include "deterministic_random_core.h"

// @aiep ofsl-ofstd-v2-0-0-breaking-public-surface-upgrade-plan#feature/ofstd-wave2
// WHY：资源 C ABI 只把句柄绑定到唯一 owner/Core registry，确保 destroy 后旧 raw 不会复活。
#include "../../c_api/ofsn_deterministic_random.h"
#include "../../runtime/ofsn_exception_status.h"
#include "../../runtime/ofsn_l0_security.hpp"

#include <algorithm>
#include <condition_variable>
#include <cstddef>
#include <cstdint>
#include <exception>
#include <mutex>
#include <new>
#include <vector>

struct RandomEntry final {
  std::uint64_t handle = 0;
  std::size_t activeOperations = 0;
  std::size_t activeIndex = 0;
  bool closing = false;
};

using RandomHandleTable = ofsl::runtime::l0::GenerationalHandleTable<RandomEntry, 16U>;

struct RandomModuleOwner final {
  ofsl::deterministic_random::DeterministicRandomCore core;
  std::mutex registryMutex;
  std::condition_variable registryCondition;
  std::size_t activeOperations = 0;
  bool destroying = false;
  RandomHandleTable table{
      ofsl::runtime::l0::resolveHandleLimit(ofsl::runtime::l0::HandleLimitProfile::LightweightDefault),
      RandomHandleTable::maxPlatformPointerGeneration()};
  std::vector<std::uint64_t> activeTokens;

  ~RandomModuleOwner() noexcept {
    std::unique_lock<std::mutex> lock(registryMutex);
    destroying = true;
    registryCondition.wait(lock, [this] { return activeOperations == 0; });
    for (auto iterator = activeTokens.rbegin(); iterator != activeTokens.rend(); ++iterator) {
      const std::uint64_t token = *iterator;
      if (const auto* entry = table.borrow(token); entry != nullptr && entry->handle != 0) {
        try { core.engineDestroy(entry->handle); } catch (...) {}
      }
      table.release(token);
    }
    activeTokens.clear();
  }
};

namespace ofsl::deterministic_random {
namespace {

RandomModuleOwner& generatedOwner() noexcept {
  static RandomModuleOwner owner;
  return owner;
}

ofsn_random_sequence_t* encodeToken(const std::uint64_t token) noexcept {
  return reinterpret_cast<ofsn_random_sequence_t*>(static_cast<std::uintptr_t>(token));
}

std::uint64_t decodeToken(const ofsn_random_sequence_t* sequence) noexcept {
  return static_cast<std::uint64_t>(reinterpret_cast<std::uintptr_t>(sequence));
}

void removeActiveToken(RandomModuleOwner& owner, const std::size_t index) noexcept {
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

class EngineLease final {
public:
  explicit EngineLease(ofsn_random_sequence_t* sequence) noexcept {
    if (sequence == nullptr) return;
    auto& owner = generatedOwner();
    const std::uint64_t token = decodeToken(sequence);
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

  ~EngineLease() {
    if (!active_) return;
    std::lock_guard<std::mutex> lock(owner_->registryMutex);
    if (auto* entry = owner_->table.borrow(token_); entry != nullptr && entry->activeOperations != 0) {
      --entry->activeOperations;
    }
    --owner_->activeOperations;
    if (owner_->activeOperations == 0) owner_->registryCondition.notify_all();
  }

  explicit operator bool() const noexcept { return active_; }
  DeterministicRandomCore* core() const noexcept { return &owner_->core; }
  std::uint64_t handle() const noexcept { return handle_; }

private:
  RandomModuleOwner* owner_ = nullptr;
  std::uint64_t token_ = 0;
  std::uint64_t handle_ = 0;
  bool active_ = false;
};

ofsn_status_t sequenceStatus(ofsn_random_sequence_t* sequence) noexcept {
  if (sequence == nullptr) return OFSN_ERR_NULL_PTR;
  auto& owner = generatedOwner();
  const std::uint64_t token = decodeToken(sequence);
  std::lock_guard<std::mutex> lock(owner.registryMutex);
  const auto* entry = owner.table.borrow(token);
  return !owner.destroying && entry != nullptr && !entry->closing && entry->handle != 0
      ? OFSN_OK : OFSN_ERR_NOT_INITIALIZED;
}

ofsn_status_t statusFromCurrentException() noexcept {
  return ofsl::runtime::statusFromException(std::current_exception());
}

}  // namespace

ofsn_status_t engineCreate(
    std::uint64_t seed,
    ofsn_deterministic_random_deterministic_random_algorithm_t algorithm,
    ofsn_random_sequence_t** output) noexcept {
  if (output == nullptr) return OFSN_ERR_NULL_PTR;
  *output = nullptr;
  try {
    auto& owner = generatedOwner();
    std::lock_guard<std::mutex> lock(owner.registryMutex);
    if (owner.destroying) return OFSN_ERR_NOT_INITIALIZED;
    const auto handle = owner.core.engineCreate(algorithm, seed);
    const std::uint64_t token = owner.table.allocate(RandomEntry{handle, 0, owner.activeTokens.size(), false});
    if (token == 0) {
      owner.core.engineDestroy(handle);
      return OFSN_ERR_RESOURCE_EXHAUSTED;
    }
    try { owner.activeTokens.push_back(token); }
    catch (...) {
      owner.table.release(token);
      owner.core.engineDestroy(handle);
      throw;
    }
    *output = encodeToken(token);
    return OFSN_OK;
  } catch (...) {
    return statusFromCurrentException();
  }
}

ofsn_status_t engineDestroy(ofsn_random_sequence_t* sequence) noexcept {
  if (sequence == nullptr) return OFSN_ERR_NULL_PTR;
  auto& owner = generatedOwner();
  const std::uint64_t token = decodeToken(sequence);
  std::lock_guard<std::mutex> lock(owner.registryMutex);
  auto* entry = owner.table.borrow(token);
  if (owner.destroying || entry == nullptr || entry->closing || entry->handle == 0) {
    return OFSN_ERR_NOT_INITIALIZED;
  }
  if (entry->activeOperations != 0 || owner.activeOperations != 0) return OFSN_ERR_BUSY;
  entry->closing = true;
  const auto handle = entry->handle;
  try {
    owner.core.engineDestroy(handle);
    removeActiveToken(owner, entry->activeIndex);
    owner.table.release(token);
    return OFSN_OK;
  } catch (...) {
    entry->closing = false;
    return statusFromCurrentException();
  }
}

ofsn_status_t engineFillBytes(
    ofsn_random_sequence_t* sequence, std::uint64_t length,
    std::uint8_t* output, std::uint64_t capacity,
    std::uint64_t* outputLength) noexcept {
  EngineLease lease(sequence);
  if (!lease) return sequenceStatus(sequence);
  return ofsl::deterministic_random::engineFillBytes(
      lease.core(), lease.handle(), length, output, capacity, outputLength);
}

ofsn_status_t engineNextUint64(
    ofsn_random_sequence_t* sequence, std::uint64_t* output) noexcept {
  EngineLease lease(sequence);
  if (!lease) return sequenceStatus(sequence);
  return ofsl::deterministic_random::engineNextUint64(
      lease.core(), lease.handle(), output);
}

ofsn_status_t engineGetAlgorithm(
    ofsn_random_sequence_t* sequence,
    ofsn_deterministic_random_deterministic_random_algorithm_t* output) noexcept {
  EngineLease lease(sequence);
  if (!lease) return sequenceStatus(sequence);
  if (output == nullptr) return OFSN_ERR_NULL_PTR;
  std::int32_t algorithm = 0;
  const auto status = ofsl::deterministic_random::engineGetAlgorithm(
      lease.core(), lease.handle(), &algorithm);
  if (status == OFSN_OK) *output = algorithm;
  return status;
}

ofsn_status_t engineUniformInt(
    ofsn_random_sequence_t* sequence,
    std::int64_t minInclusive,
    std::int64_t maxInclusive,
    std::int64_t* output) noexcept {
  EngineLease lease(sequence);
  if (!lease) return sequenceStatus(sequence);
  return ofsl::deterministic_random::engineUniformInt(
      lease.core(), lease.handle(), minInclusive, maxInclusive, output);
}

ofsn_status_t engineUniformFloat(
    ofsn_random_sequence_t* sequence,
    double minInclusive,
    double maxExclusive,
    double* output) noexcept {
  EngineLease lease(sequence);
  if (!lease) return sequenceStatus(sequence);
  return ofsl::deterministic_random::engineUniformFloat(
      lease.core(), lease.handle(), minInclusive, maxExclusive, output);
}

ofsn_status_t engineUuidFromEngine(
    ofsn_random_sequence_t* sequence,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* outputLength) noexcept {
  EngineLease lease(sequence);
  if (!lease) return sequenceStatus(sequence);
  return ofsl::deterministic_random::engineUuidFromEngine(
      lease.core(), lease.handle(), output, capacity, outputLength);
}

// 清理本实例持有的全部确定性随机序列句柄。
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
  for (auto it = owner.activeTokens.rbegin(); it != owner.activeTokens.rend(); ++it) {
    const std::uint64_t token = *it;
    auto* entry = owner.table.borrow(token);
    if (entry != nullptr && entry->handle != 0) {
      static_cast<void>(ofsl::runtime::invokeWithExceptionStatus([&] {
        owner.core.engineDestroy(entry->handle);
      }));
    }
    owner.table.release(token);
  }
  owner.activeTokens.clear();
  return OFSN_OK;
}

}  // namespace ofsl::deterministic_random
