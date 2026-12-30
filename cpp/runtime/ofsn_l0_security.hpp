// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave1b-runtime-decouple-and-x509
// L0 纯头文件安全原语：防回绕算术、常时间比对、防死存储清零与通用分层代际句柄表。
// 约束：零异常、零 STL 容器、零堆散列表，供所有模块及单文件测试独立编译复用。
#ifndef OFSN_L0_SECURITY_HPP
#define OFSN_L0_SECURITY_HPP

#include "ofsn_security_limits.h"

#include <atomic>
#include <cstddef>
#include <cstdint>
#include <limits>
#include <new>
#include <utility>

namespace ofsl::runtime::l0 {

// 64 位无符号整数防回绕加法。
inline bool checked_add_u64(
    const std::uint64_t a,
    const std::uint64_t b,
    std::uint64_t* const out) noexcept {
  if (out == nullptr) return false;
  if (a > (std::numeric_limits<std::uint64_t>::max)() - b) return false;
  *out = a + b;
  return true;
}

// 64 位无符号整数防下溢减法。
inline bool checked_sub_u64(
    const std::uint64_t a,
    const std::uint64_t b,
    std::uint64_t* const out) noexcept {
  if (out == nullptr || a < b) return false;
  *out = a - b;
  return true;
}

// 64 位无符号整数防回绕乘法。
inline bool checked_mul_u64(
    const std::uint64_t a,
    const std::uint64_t b,
    std::uint64_t* const out) noexcept {
  if (out == nullptr) return false;
  if (a == 0U || b == 0U) {
    *out = 0U;
    return true;
  }
  if (a > (std::numeric_limits<std::uint64_t>::max)() / b) return false;
  *out = a * b;
  return true;
}

// size_t 无符号整数防回绕乘法。
inline bool checked_mul_size(
    const std::size_t a,
    const std::size_t b,
    std::size_t* const out) noexcept {
  if (out == nullptr) return false;
  if (a == 0U || b == 0U) {
    *out = 0U;
    return true;
  }
  if (a > (std::numeric_limits<std::size_t>::max)() / b) return false;
  *out = a * b;
  return true;
}

// 常时间字节比对：通过 volatile 逐字节异或累积与信号栅栏防止短路与时序侧信道。
inline bool ct_equal(const void* const a, const void* const b, const std::size_t n) noexcept {
  if (n == 0U) return true;
  if (a == nullptr || b == nullptr) return false;
  const volatile auto* const pa = static_cast<const volatile unsigned char*>(a);
  const volatile auto* const pb = static_cast<const volatile unsigned char*>(b);
  unsigned int diff = 0U;
  for (std::size_t i = 0U; i < n; ++i) {
    diff |= static_cast<unsigned int>(pa[i] ^ pb[i]);
  }
  std::atomic_signal_fence(std::memory_order_seq_cst);
  return diff == 0U;
}

// 安全内存清零：使用 volatile 写零配合 seq_cst 信号栅栏防止编译器死存储消除。
inline void secure_zero(void* const ptr, const std::size_t n) noexcept {
  if (ptr == nullptr || n == 0U) return;
  volatile unsigned char* const p = static_cast<volatile unsigned char*>(ptr);
  for (std::size_t i = 0U; i < n; ++i) {
    p[i] = 0U;
  }
  std::atomic_signal_fence(std::memory_order_seq_cst);
}

// 判定单段路径名是否命中 Windows 保留设备名（大小写不敏感，拦截 CON/PRN/AUX/NUL/COM1..9/LPT1..9 及扩展名、尾部点/空格变体）。
inline bool is_windows_reserved_device_name(const char* const name, const std::size_t len) noexcept {
  if (name == nullptr || len == 0U) return false;
  std::size_t trimmedLen = len;
  while (trimmedLen > 0U && (name[trimmedLen - 1U] == '.' || name[trimmedLen - 1U] == ' ')) {
    --trimmedLen;
  }
  if (trimmedLen == 0U) return false;
  std::size_t stemLen = 0U;
  while (stemLen < trimmedLen && name[stemLen] != '.') {
    ++stemLen;
  }
  while (stemLen > 0U && name[stemLen - 1U] == ' ') {
    --stemLen;
  }
  if (stemLen != 3U && stemLen != 4U) return false;
  const auto asciiUpper = [](const unsigned char c) noexcept -> unsigned char {
    return (c >= 'a' && c <= 'z') ? static_cast<unsigned char>(c - ('a' - 'A')) : c;
  };
  const unsigned char c0 = asciiUpper(static_cast<unsigned char>(name[0]));
  const unsigned char c1 = asciiUpper(static_cast<unsigned char>(name[1]));
  const unsigned char c2 = asciiUpper(static_cast<unsigned char>(name[2]));
  if (stemLen == 3U) {
    return (c0 == 'C' && c1 == 'O' && c2 == 'N')
        || (c0 == 'P' && c1 == 'R' && c2 == 'N')
        || (c0 == 'A' && c1 == 'U' && c2 == 'X')
        || (c0 == 'N' && c1 == 'U' && c2 == 'L');
  }
  const unsigned char c3 = static_cast<unsigned char>(name[3]);
  if (c3 < '1' || c3 > '9') return false;
  return (c0 == 'C' && c1 == 'O' && c2 == 'M')
      || (c0 == 'L' && c1 == 'P' && c2 == 'T');
}

// 分层句柄容量档位，对齐 ofsn_security_limits.h 定义的实例级限额。
enum class HandleLimitProfile : std::uint8_t {
  OsIoDefault = 0U,
  OsIoHardMax = 1U,
  LightweightDefault = 2U,
  LightweightHardMax = 3U,
};

inline constexpr std::size_t resolveHandleLimit(const HandleLimitProfile profile) noexcept {
  switch (profile) {
    case HandleLimitProfile::OsIoDefault:
      return static_cast<std::size_t>(limits::kHandlesPerInstanceMaxOsIoDefault);
    case HandleLimitProfile::OsIoHardMax:
      return static_cast<std::size_t>(limits::kHandlesPerInstanceMaxOsIoHardMax);
    case HandleLimitProfile::LightweightDefault:
      return static_cast<std::size_t>(limits::kHandlesPerInstanceMaxLightweightValueDefault);
    case HandleLimitProfile::LightweightHardMax:
      return static_cast<std::size_t>(limits::kHandlesPerInstanceMaxLightweightValueHardMax);
  }
  return static_cast<std::size_t>(limits::kHandlesPerInstanceMaxOsIoDefault);
}

// 通用分层代际句柄表：
// - 编码为 (generation << SlotBits) | (slotIndex + 1)，保证 0 永不合法；
// - generation 从 1 起递增，耗尽后槽位永久退役以彻底防止 ABA；
// - 采用两级固定页表实现 O(1) 索引与惰性按需分配，无堆散列表且槽位地址稳定。
template <typename Entry, std::size_t SlotBits = 16U>
class GenerationalHandleTable final {
  static_assert(SlotBits >= 1U && SlotBits <= 24U, "SlotBits 必须在 [1, 24] 区间内");

public:
  static constexpr std::uint64_t kSlotMask = (UINT64_C(1) << SlotBits) - UINT64_C(1);
  static constexpr std::uint64_t kMaxGeneration =
      (UINT64_C(1) << (64U - SlotBits)) - UINT64_C(1);
  static constexpr std::size_t kInvalidIndex = (std::numeric_limits<std::size_t>::max)();

  // 计算当前平台指针位宽下无截断的最大代次（兼容 32 位 WASM 与 64 位 Native）。
  static constexpr std::uint64_t maxPlatformPointerGeneration() noexcept {
    if constexpr (sizeof(std::uintptr_t) >= 8U) {
      return kMaxGeneration;
    } else {
      constexpr std::size_t ptrBits = sizeof(std::uintptr_t) * 8U;
      if constexpr (ptrBits <= SlotBits) {
        return UINT64_C(0);
      } else {
        return (UINT64_C(1) << (ptrBits - SlotBits)) - UINT64_C(1);
      }
    }
  }

  explicit GenerationalHandleTable(
      const std::size_t maxCapacity = resolveHandleLimit(HandleLimitProfile::OsIoDefault),
      const std::uint64_t maxGeneration = kMaxGeneration) noexcept
      : capacity_(maxCapacity > static_cast<std::size_t>(kSlotMask)
                      ? static_cast<std::size_t>(kSlotMask)
                      : maxCapacity),
        maxGeneration_(maxGeneration == 0U || maxGeneration > kMaxGeneration
                           ? kMaxGeneration
                           : maxGeneration) {}

  GenerationalHandleTable(const GenerationalHandleTable&) = delete;
  GenerationalHandleTable& operator=(const GenerationalHandleTable&) = delete;

  ~GenerationalHandleTable() noexcept {
    if (pages_ == nullptr) return;
    for (std::size_t idx = 0U; idx < nextFresh_; ++idx) {
      Slot& slot = slotAt(idx);
      if (slot.occupied) {
        slot.storage.value.~Entry();
        slot.occupied = false;
      }
    }
    for (std::size_t p = 0U; p < pageCount_; ++p) {
      delete pages_[p];
      pages_[p] = nullptr;
    }
    delete[] pages_;
    pages_ = nullptr;
  }

  template <typename... Args>
  std::uint64_t allocate(Args&&... args) noexcept {
    std::size_t idx = kInvalidIndex;
    if (freeHead_ != kInvalidIndex) {
      idx = freeHead_;
      Slot& slot = slotAt(idx);
      freeHead_ = slot.nextFree;
      slot.nextFree = kInvalidIndex;
    } else if (nextFresh_ < capacity_) {
      if (!ensurePageFor(nextFresh_)) return 0U;
      idx = nextFresh_++;
    } else {
      return 0U;
    }

    Slot& slot = slotAt(idx);
    ::new (static_cast<void*>(&slot.storage.value)) Entry(std::forward<Args>(args)...);
    slot.occupied = true;
    ++activeCount_;
    return encodeHandle(slot.generation, idx);
  }

  Entry* borrow(const std::uint64_t handle) noexcept {
    std::uint64_t gen = 0U;
    std::size_t idx = 0U;
    if (!decodeHandle(handle, &gen, &idx)) return nullptr;
    Slot& slot = slotAt(idx);
    if (!slot.occupied || slot.retired || slot.generation != gen) return nullptr;
    return &slot.storage.value;
  }

  const Entry* borrow(const std::uint64_t handle) const noexcept {
    std::uint64_t gen = 0U;
    std::size_t idx = 0U;
    if (!decodeHandle(handle, &gen, &idx)) return nullptr;
    const Slot& slot = slotAt(idx);
    if (!slot.occupied || slot.retired || slot.generation != gen) return nullptr;
    return &slot.storage.value;
  }

  bool release(const std::uint64_t handle, Entry* const outRemoved = nullptr) noexcept {
    std::uint64_t gen = 0U;
    std::size_t idx = 0U;
    if (!decodeHandle(handle, &gen, &idx)) return false;
    Slot& slot = slotAt(idx);
    if (!slot.occupied || slot.retired || slot.generation != gen) return false;

    Entry* const entryPtr = &slot.storage.value;
    if (outRemoved != nullptr) {
      *outRemoved = std::move(*entryPtr);
    }
    entryPtr->~Entry();
    slot.occupied = false;
    --activeCount_;

    if (slot.generation >= maxGeneration_) {
      slot.retired = true;
      slot.nextFree = kInvalidIndex;
      ++retiredCount_;
    } else {
      ++slot.generation;
      slot.nextFree = freeHead_;
      freeHead_ = idx;
    }
    return true;
  }

  std::size_t activeCount() const noexcept { return activeCount_; }
  std::size_t retiredCount() const noexcept { return retiredCount_; }
  std::size_t capacity() const noexcept { return capacity_; }

  bool isSlotRetired(const std::size_t idx) const noexcept {
    if (idx >= nextFresh_) return false;
    return slotAt(idx).retired;
  }

private:
  static constexpr std::size_t kPageBits = 8U;
  static constexpr std::size_t kPageSize = std::size_t{1} << kPageBits;
  static constexpr std::size_t kPageMask = kPageSize - 1U;

  struct Slot final {
    std::uint64_t generation = 1U;
    std::size_t nextFree = kInvalidIndex;
    union Storage {
      Storage() noexcept {}
      ~Storage() noexcept {}
      Entry value;
    } storage;
    bool occupied = false;
    bool retired = false;
  };

  struct Page final {
    Slot slots[kPageSize]{};
  };

  static constexpr std::uint64_t encodeHandle(
      const std::uint64_t gen,
      const std::size_t idx) noexcept {
    return (gen << SlotBits) | static_cast<std::uint64_t>(idx + 1U);
  }

  bool decodeHandle(
      const std::uint64_t handle,
      std::uint64_t* const outGen,
      std::size_t* const outIdx) const noexcept {
    if (handle == 0U) return false;
    const std::uint64_t slotId = handle & kSlotMask;
    if (slotId == 0U) return false;
    const std::size_t idx = static_cast<std::size_t>(slotId - 1U);
    const std::uint64_t gen = handle >> SlotBits;
    if (gen == 0U || idx >= nextFresh_) return false;
    *outGen = gen;
    *outIdx = idx;
    return true;
  }

  bool ensurePageFor(const std::size_t idx) noexcept {
    if (capacity_ == 0U) return false;
    if (pages_ == nullptr) {
      pageCount_ = (capacity_ + kPageMask) >> kPageBits;
      pages_ = new (std::nothrow) Page*[pageCount_]{};
      if (pages_ == nullptr) {
        pageCount_ = 0U;
        return false;
      }
    }
    const std::size_t pageIdx = idx >> kPageBits;
    if (pageIdx >= pageCount_) return false;
    if (pages_[pageIdx] == nullptr) {
      pages_[pageIdx] = new (std::nothrow) Page();
      if (pages_[pageIdx] == nullptr) return false;
    }
    return true;
  }

  Slot& slotAt(const std::size_t idx) noexcept {
    return pages_[idx >> kPageBits]->slots[idx & kPageMask];
  }

  const Slot& slotAt(const std::size_t idx) const noexcept {
    return pages_[idx >> kPageBits]->slots[idx & kPageMask];
  }

  std::size_t capacity_ = 0U;
  std::uint64_t maxGeneration_ = kMaxGeneration;
  Page** pages_ = nullptr;
  std::size_t pageCount_ = 0U;
  std::size_t nextFresh_ = 0U;
  std::size_t freeHead_ = kInvalidIndex;
  std::size_t activeCount_ = 0U;
  std::size_t retiredCount_ = 0U;
};

}  // namespace ofsl::runtime::l0

#endif  // OFSN_L0_SECURITY_HPP
