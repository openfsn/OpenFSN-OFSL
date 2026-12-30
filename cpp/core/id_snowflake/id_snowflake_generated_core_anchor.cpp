#include "id_snowflake_core.h"

// @aiep ofsl-id-snowflake-module-intake-validation-plan#feature/id-core
// @aiep ofsl-id-snowflake-module-intake-validation-plan#feature/generated-surfaces
// WHY：资源 envelope 在 owner registry 中保留 tombstone，避免 close/next 竞态复活悬挂句柄。
#include <condition_variable>
#include <cstring>
#include <exception>
#include <new>
#include <vector>
#include "../../runtime/ofsn_l0_security.hpp"

struct Snowflake64Entry final {
  std::unique_ptr<ofsl::id_snowflake::Snowflake64Core> core;
  std::size_t activeOperations = 0;
  std::size_t activeIndex = 0;
  bool closing = false;
};

using Snowflake64HandleTable = ofsl::runtime::l0::GenerationalHandleTable<Snowflake64Entry, 16U>;

struct SnowflakeModuleOwner final {
  std::mutex mutex;
  std::condition_variable condition;
  bool destroying = false;
  std::size_t activeOperations = 0;
  Snowflake64HandleTable table{
      ofsl::runtime::l0::resolveHandleLimit(ofsl::runtime::l0::HandleLimitProfile::LightweightDefault),
      Snowflake64HandleTable::maxPlatformPointerGeneration()};
  std::vector<std::uint64_t> activeTokens;

  ~SnowflakeModuleOwner() noexcept {
    std::unique_lock<std::mutex> lock(mutex);
    destroying = true;
    condition.wait(lock, [this] { return activeOperations == 0; });
    for (const std::uint64_t token : activeTokens) {
      table.release(token);
    }
    activeTokens.clear();
  }
};

namespace ofsl::id_snowflake {

ofsn_status_t generatedCanonicalDecodeSnowflake64State(
    const std::uint8_t*, std::uint64_t, Snowflake64State*) noexcept;
ofsn_status_t generatedCanonicalEncodeSnowflake64Parts(
    const Snowflake64Parts&, std::uint8_t*, std::uint64_t, std::uint64_t*) noexcept;
ofsn_status_t generatedCanonicalEncodeSnowflake64State(
    const Snowflake64State&, std::uint8_t*, std::uint64_t, std::uint64_t*) noexcept;
ofsn_status_t generatedCanonicalEncodeUUIDParts(
    const UUIDParts&, std::uint8_t*, std::uint64_t, std::uint64_t*) noexcept;

namespace {

// WHY：可选恢复态由生成器编码为严格四字节 null，不能放宽为带空白的 JSON 变体。
bool isCanonicalNullState(
    const std::uint8_t* state, const std::uint64_t stateLength) noexcept {
  return state != nullptr && stateLength == 4
      && state[0] == static_cast<std::uint8_t>('n')
      && state[1] == static_cast<std::uint8_t>('u')
      && state[2] == static_cast<std::uint8_t>('l')
      && state[3] == static_cast<std::uint8_t>('l');
}

bool isNonCanonicalNullState(
    const std::uint8_t* state, const std::uint64_t stateLength) noexcept {
  if (state == nullptr) return false;
  std::uint64_t begin = 0;
  std::uint64_t end = stateLength;
  const auto isJsonWhitespace = [](const std::uint8_t value) noexcept {
    return value == static_cast<std::uint8_t>(' ')
        || value == static_cast<std::uint8_t>('\t')
        || value == static_cast<std::uint8_t>('\n')
        || value == static_cast<std::uint8_t>('\r');
  };
  while (begin < end && isJsonWhitespace(state[begin])) ++begin;
  while (end > begin && isJsonWhitespace(state[end - 1])) --end;
  return end - begin == 4 && !isCanonicalNullState(state, stateLength)
      && state[begin] == static_cast<std::uint8_t>('n')
      && state[begin + 1] == static_cast<std::uint8_t>('u')
      && state[begin + 2] == static_cast<std::uint8_t>('l')
      && state[begin + 3] == static_cast<std::uint8_t>('l');
}

SnowflakeModuleOwner& moduleOwner() noexcept {
  static SnowflakeModuleOwner owner;
  return owner;
}

ofsn_snowflake* encodeToken64(const std::uint64_t token) noexcept {
  return reinterpret_cast<ofsn_snowflake*>(static_cast<std::uintptr_t>(token));
}

std::uint64_t decodeToken64(const ofsn_snowflake* handle) noexcept {
  return static_cast<std::uint64_t>(reinterpret_cast<std::uintptr_t>(handle));
}

void removeActiveToken64(SnowflakeModuleOwner& owner, const std::size_t index) noexcept {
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

class HandleLease final {
public:
  explicit HandleLease(ofsn_snowflake* handle) noexcept {
    if (handle == nullptr) return;
    auto& owner = moduleOwner();
    const std::uint64_t token = decodeToken64(handle);
    std::lock_guard<std::mutex> lock(owner.mutex);
    auto* entry = owner.table.borrow(token);
    if (owner.destroying || entry == nullptr || entry->closing || entry->core == nullptr) return;
    owner_ = &owner;
    token_ = token;
    core_ = entry->core.get();
    ++owner_->activeOperations;
    ++entry->activeOperations;
  }

  ~HandleLease() noexcept {
    if (owner_ == nullptr || token_ == 0) return;
    std::lock_guard<std::mutex> lock(owner_->mutex);
    if (auto* entry = owner_->table.borrow(token_); entry != nullptr && entry->activeOperations > 0) {
      --entry->activeOperations;
    }
    if (owner_->activeOperations > 0) --owner_->activeOperations;
    owner_->condition.notify_all();
  }

  explicit operator bool() const noexcept { return core_ != nullptr; }
  Snowflake64Core* core() const noexcept { return core_; }

private:
  SnowflakeModuleOwner* owner_ = nullptr;
  std::uint64_t token_ = 0;
  Snowflake64Core* core_ = nullptr;
};

}  // namespace

ofsn_status_t open(
    const std::uint64_t epochMs,
    const std::uint8_t datacenterId,
    const std::uint8_t workerId,
    const std::uint8_t* state,
    const std::uint64_t stateLength,
    ofsn_snowflake** output) noexcept {
  if (output == nullptr) return OFSN_ERR_NULL_PTR;
  *output = nullptr;
  if (state == nullptr && stateLength != 0) return OFSN_ERR_NULL_PTR;
  if (isNonCanonicalNullState(state, stateLength)) return OFSN_ERR_INVALID_ARG;
  try {
    Snowflake64State typedState{};
    const Snowflake64State* statePointer = nullptr;
    if ((state != nullptr || stateLength != 0) && !isCanonicalNullState(state, stateLength)) {
      const auto decoded = generatedCanonicalDecodeSnowflake64State(state, stateLength, &typedState);
      if (decoded != OFSN_OK) return decoded;
      statePointer = &typedState;
    }
    std::unique_ptr<Snowflake64Core> core;
    const auto created = Snowflake64Core::create(
        epochMs, datacenterId, workerId, statePointer, &core);
    if (created != OFSN_OK) return created;
    auto& owner = moduleOwner();
    std::uint64_t token = 0;
    {
      std::lock_guard<std::mutex> lock(owner.mutex);
      if (owner.destroying) return OFSN_ERR_NOT_INITIALIZED;
      token = owner.table.allocate(Snowflake64Entry{std::move(core), 0, owner.activeTokens.size(), false});
      if (token == 0) return OFSN_ERR_RESOURCE_EXHAUSTED;
      try {
        owner.activeTokens.push_back(token);
      } catch (...) {
        owner.table.release(token);
        throw;
      }
    }
    *output = encodeToken64(token);
    return OFSN_OK;
  } catch (const std::bad_alloc&) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (...) {
    return OFSN_ERR_INTERNAL;
  }
}

ofsn_status_t next(
    ofsn_snowflake* handle,
    const std::uint64_t timestampMs,
    std::uint64_t* output) noexcept {
  HandleLease lease(handle);
  if (!lease) return OFSN_ERR_NOT_INITIALIZED;
  return lease.core()->next(timestampMs, output);
}

ofsn_status_t parse(
    const std::uint64_t id,
    const std::uint64_t epochMs,
    std::uint8_t* output,
    const std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  Snowflake64Parts typed{};
  const auto status = Snowflake64Core::parse(id, epochMs, &typed);
  if (status != OFSN_OK) return status;
  return generatedCanonicalEncodeSnowflake64Parts(typed, output, capacity, requiredLength);
}

ofsn_status_t exportState(
    ofsn_snowflake* handle,
    std::uint8_t* output,
    const std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  HandleLease lease(handle);
  if (!lease) return OFSN_ERR_NOT_INITIALIZED;
  Snowflake64State typed{};
  const auto status = lease.core()->exportState(&typed);
  if (status != OFSN_OK) return status;
  return generatedCanonicalEncodeSnowflake64State(typed, output, capacity, requiredLength);
}

ofsn_status_t close(ofsn_snowflake* handle) noexcept {
  if (handle == nullptr) return OFSN_ERR_NOT_INITIALIZED;
  auto& owner = moduleOwner();
  const std::uint64_t token = decodeToken64(handle);
  std::unique_lock<std::mutex> lock(owner.mutex);
  auto* entry = owner.table.borrow(token);
  if (owner.destroying || entry == nullptr || entry->closing || entry->core == nullptr) {
    return OFSN_ERR_NOT_INITIALIZED;
  }
  entry->closing = true;
  try {
    owner.condition.wait(lock, [&owner, token] {
      const auto* cur = owner.table.borrow(token);
      return owner.destroying || cur == nullptr || cur->activeOperations == 0;
    });
  } catch (...) {
    if (auto* cur = owner.table.borrow(token); cur != nullptr) cur->closing = false;
    return OFSN_ERR_INTERNAL;
  }
  if (owner.destroying) return OFSN_ERR_NOT_INITIALIZED;
  entry = owner.table.borrow(token);
  if (entry == nullptr) return OFSN_ERR_NOT_INITIALIZED;
  removeActiveToken64(owner, entry->activeIndex);
  owner.table.release(token);
  return OFSN_OK;
}

ofsn_status_t uuidV4(
    std::uint8_t* output,
    const std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  if (requiredLength == nullptr) return OFSN_ERR_NULL_PTR;
  if (output == nullptr && capacity == 0) {
    *requiredLength = UuidCore::kCanonicalLength;
    return OFSN_OK;
  }
  if (output == nullptr) return OFSN_ERR_NULL_PTR;
  if (capacity < UuidCore::kCanonicalLength) {
    *requiredLength = UuidCore::kCanonicalLength;
    return OFSN_ERR_BUFFER_TOO_SMALL;
  }
  char buffer[UuidCore::kCanonicalLength]{};
  const auto status = UuidCore::generateV4(buffer);
  if (status != OFSN_OK) return status;
  std::memcpy(output, buffer, UuidCore::kCanonicalLength);
  *requiredLength = UuidCore::kCanonicalLength;
  return OFSN_OK;
}

ofsn_status_t uuidV7(
    const std::uint64_t timestampMs,
    std::uint8_t* output,
    const std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  if (requiredLength == nullptr) return OFSN_ERR_NULL_PTR;
  if (timestampMs > UuidCore::kMaxTimestampMs) return OFSN_ERR_INVALID_ARG;
  if (output == nullptr && capacity == 0) {
    *requiredLength = UuidCore::kCanonicalLength;
    return OFSN_OK;
  }
  if (output == nullptr) return OFSN_ERR_NULL_PTR;
  if (capacity < UuidCore::kCanonicalLength) {
    *requiredLength = UuidCore::kCanonicalLength;
    return OFSN_ERR_BUFFER_TOO_SMALL;
  }
  char buffer[UuidCore::kCanonicalLength]{};
  const auto status = UuidCore::generateV7(timestampMs, buffer);
  if (status != OFSN_OK) return status;
  std::memcpy(output, buffer, UuidCore::kCanonicalLength);
  *requiredLength = UuidCore::kCanonicalLength;
  return OFSN_OK;
}

ofsn_status_t uuidParse(
    const char* text,
    const std::uint64_t textLength,
    std::uint8_t* output,
    const std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  UUIDParts typed{};
  const auto status = UuidCore::parse(text, textLength, &typed);
  if (status != OFSN_OK) return status;
  return generatedCanonicalEncodeUUIDParts(typed, output, capacity, requiredLength);
}

}  // namespace ofsl::id_snowflake

// 128-bit 雪花生成器实例与代次句柄注册表（置于文件尾部，避免扰动既有 allowlist 行号）。
struct Snowflake128Entry final {
  std::unique_ptr<ofsl::id_snowflake::Snowflake128Core> core;
  std::size_t activeOperations = 0;
  std::size_t activeIndex = 0;
  bool closing = false;
};

using Snowflake128HandleTable = ofsl::runtime::l0::GenerationalHandleTable<Snowflake128Entry, 16U>;

struct Snowflake128Owner final {
  std::mutex mutex;
  std::condition_variable condition;
  bool destroying = false;
  std::size_t activeOperations = 0;
  Snowflake128HandleTable table{
      ofsl::runtime::l0::resolveHandleLimit(ofsl::runtime::l0::HandleLimitProfile::LightweightDefault),
      Snowflake128HandleTable::maxPlatformPointerGeneration()};
  std::vector<std::uint64_t> activeTokens;

  ~Snowflake128Owner() noexcept {
    std::unique_lock<std::mutex> lock(mutex);
    destroying = true;
    condition.wait(lock, [this] { return activeOperations == 0; });
    for (const std::uint64_t token : activeTokens) {
      table.release(token);
    }
    activeTokens.clear();
  }
};

namespace ofsl::id_snowflake {

ofsn_status_t generatedCanonicalDecodeSnowflake128State(
    const std::uint8_t*, std::uint64_t, Snowflake128State*) noexcept;
ofsn_status_t generatedCanonicalEncodeSnowflake128Parts(
    const Snowflake128Parts&, std::uint8_t*, std::uint64_t, std::uint64_t*) noexcept;
ofsn_status_t generatedCanonicalEncodeSnowflake128State(
    const Snowflake128State&, std::uint8_t*, std::uint64_t, std::uint64_t*) noexcept;

namespace {

Snowflake128Owner& moduleOwner128() noexcept {
  static Snowflake128Owner owner;
  return owner;
}

ofsn_snowflake_id128* encodeToken128(const std::uint64_t token) noexcept {
  return reinterpret_cast<ofsn_snowflake_id128*>(static_cast<std::uintptr_t>(token));
}

std::uint64_t decodeToken128(const ofsn_snowflake_id128* handle) noexcept {
  return static_cast<std::uint64_t>(reinterpret_cast<std::uintptr_t>(handle));
}

void removeActiveToken128(Snowflake128Owner& owner, const std::size_t index) noexcept {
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

bool anyClosing64Busy(const SnowflakeModuleOwner& owner) noexcept {
  for (const std::uint64_t token : owner.activeTokens) {
    const auto* entry = owner.table.borrow(token);
    if (entry != nullptr && entry->closing && entry->activeOperations > 0) {
      return true;
    }
  }
  return false;
}

bool anyClosing128Busy(const Snowflake128Owner& owner) noexcept {
  for (const std::uint64_t token : owner.activeTokens) {
    const auto* entry = owner.table.borrow(token);
    if (entry != nullptr && entry->closing && entry->activeOperations > 0) {
      return true;
    }
  }
  return false;
}

class HandleLease128 final {
public:
  explicit HandleLease128(ofsn_snowflake_id128* handle) noexcept {
    if (handle == nullptr) return;
    auto& owner = moduleOwner128();
    const std::uint64_t token = decodeToken128(handle);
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

  ~HandleLease128() noexcept {
    if (!active_ || owner_ == nullptr || token_ == 0) return;
    std::lock_guard<std::mutex> lock(owner_->mutex);
    if (auto* entry = owner_->table.borrow(token_); entry != nullptr && entry->activeOperations > 0) {
      --entry->activeOperations;
    }
    if (owner_->activeOperations > 0) --owner_->activeOperations;
    owner_->condition.notify_all();
  }

  explicit operator bool() const noexcept { return active_; }
  Snowflake128Core* core() const noexcept { return core_; }

private:
  Snowflake128Owner* owner_ = nullptr;
  std::uint64_t token_ = 0;
  Snowflake128Core* core_ = nullptr;
  bool active_ = false;
};

}  // namespace

ofsn_status_t ownerCleanup() noexcept {
  {
    auto& owner64 = moduleOwner();
    std::unique_lock<std::mutex> lock(owner64.mutex);
    if (!owner64.destroying) {
      for (const std::uint64_t token : owner64.activeTokens) {
        if (auto* entry = owner64.table.borrow(token); entry != nullptr) {
          entry->closing = true;
        }
      }
      owner64.condition.wait(lock, [&owner64] {
        return owner64.destroying || !anyClosing64Busy(owner64);
      });
      if (!owner64.destroying) {
        for (const std::uint64_t token : owner64.activeTokens) {
          owner64.table.release(token);
        }
        owner64.activeTokens.clear();
      }
    }
  }
  {
    auto& owner128 = moduleOwner128();
    std::unique_lock<std::mutex> lock(owner128.mutex);
    if (!owner128.destroying) {
      for (const std::uint64_t token : owner128.activeTokens) {
        if (auto* entry = owner128.table.borrow(token); entry != nullptr) {
          entry->closing = true;
        }
      }
      owner128.condition.wait(lock, [&owner128] {
        return owner128.destroying || !anyClosing128Busy(owner128);
      });
      if (!owner128.destroying) {
        for (const std::uint64_t token : owner128.activeTokens) {
          owner128.table.release(token);
        }
        owner128.activeTokens.clear();
      }
    }
  }
  return OFSN_OK;
}

ofsn_status_t open128(
    const std::uint64_t epochMs,
    const std::uint32_t nodeId,
    const std::uint8_t* state,
    const std::uint64_t stateLength,
    ofsn_snowflake_id128** output) noexcept {
  if (output == nullptr) return OFSN_ERR_NULL_PTR;
  *output = nullptr;
  if (state == nullptr && stateLength != 0) return OFSN_ERR_NULL_PTR;
  if (isNonCanonicalNullState(state, stateLength)) return OFSN_ERR_INVALID_ARG;

  Snowflake128State typedState{};
  const Snowflake128State* statePointer = nullptr;
  if ((state != nullptr || stateLength != 0) && !isCanonicalNullState(state, stateLength)) {
    const auto decoded = generatedCanonicalDecodeSnowflake128State(state, stateLength, &typedState);
    if (decoded != OFSN_OK) return decoded;
    statePointer = &typedState;
  }

  std::unique_ptr<Snowflake128Core> core;
  const auto created = Snowflake128Core::create(epochMs, nodeId, statePointer, &core);
  if (created != OFSN_OK) return created;

  auto& owner = moduleOwner128();
  std::lock_guard<std::mutex> lock(owner.mutex);
  if (owner.destroying) return OFSN_ERR_NOT_INITIALIZED;
  const std::uint64_t token = owner.table.allocate(
      Snowflake128Entry{std::move(core), 0, owner.activeTokens.size(), false});
  if (token == 0) return OFSN_ERR_RESOURCE_EXHAUSTED;
  try {
    owner.activeTokens.push_back(token);
  } catch (...) {
    owner.table.release(token);
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  }
  *output = encodeToken128(token);
  return OFSN_OK;
}

ofsn_status_t next128(
    ofsn_snowflake_id128* handle,
    const std::uint64_t timestampMs,
    std::uint8_t* output,
    const std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  HandleLease128 lease(handle);
  if (!lease) return OFSN_ERR_NOT_INITIALIZED;
  if (requiredLength == nullptr) return OFSN_ERR_NULL_PTR;
  if (output == nullptr && capacity == 0) {
    const auto preflight = lease.core()->preflightNext(timestampMs);
    if (preflight != OFSN_OK) return preflight;
    *requiredLength = kSnowflake128HexLength;
    return OFSN_OK;
  }
  if (output == nullptr) return OFSN_ERR_NULL_PTR;
  if (capacity < kSnowflake128HexLength) {
    const auto preflight = lease.core()->preflightNext(timestampMs);
    if (preflight != OFSN_OK) return preflight;
    *requiredLength = kSnowflake128HexLength;
    return OFSN_ERR_BUFFER_TOO_SMALL;
  }
  char buffer[kSnowflake128HexLength]{};
  const auto status = lease.core()->next(timestampMs, buffer);
  if (status != OFSN_OK) return status;
  std::memcpy(output, buffer, kSnowflake128HexLength);
  *requiredLength = kSnowflake128HexLength;
  return OFSN_OK;
}

ofsn_status_t parse128(
    const char* idHex,
    const std::uint64_t idHexLength,
    const std::uint64_t epochMs,
    std::uint8_t* output,
    const std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  Snowflake128Parts typed{};
  const auto status = Snowflake128Core::parse(idHex, idHexLength, epochMs, &typed);
  if (status != OFSN_OK) return status;
  return generatedCanonicalEncodeSnowflake128Parts(typed, output, capacity, requiredLength);
}

ofsn_status_t exportState128(
    ofsn_snowflake_id128* handle,
    std::uint8_t* output,
    const std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  HandleLease128 lease(handle);
  if (!lease) return OFSN_ERR_NOT_INITIALIZED;
  Snowflake128State typed{};
  const auto status = lease.core()->exportState(&typed);
  if (status != OFSN_OK) return status;
  return generatedCanonicalEncodeSnowflake128State(typed, output, capacity, requiredLength);
}

ofsn_status_t close128(ofsn_snowflake_id128* handle) noexcept {
  if (handle == nullptr) return OFSN_ERR_NOT_INITIALIZED;
  auto& owner = moduleOwner128();
  const std::uint64_t token = decodeToken128(handle);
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
  removeActiveToken128(owner, entry->activeIndex);
  owner.table.release(token);
  return OFSN_OK;
}

}  // namespace ofsl::id_snowflake
