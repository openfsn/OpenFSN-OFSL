// @aiep ofsl-plan-0014-v222-async-model-and-stdlib-core#feature/wave1c-ofstd-decimal-collections-text
// Layer 0 跨模块协作取消令牌 ID 注册表（零 STL、零堆分配、防 ABA）：供 execution 与 text_utils 等模块共同读写取消状态。
#ifndef OPENFSN_OFSL_CPP_RUNTIME_OFSN_CANCEL_ID_REGISTRY_HPP_
#define OPENFSN_OFSL_CPP_RUNTIME_OFSN_CANCEL_ID_REGISTRY_HPP_

#include "ofsn_status.h"

#include <atomic>
#include <cstdint>
#include <mutex>

#if defined(_WIN32) && !defined(__EMSCRIPTEN__)
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#elif !defined(__EMSCRIPTEN__) && !defined(__wasm__)
#include <dlfcn.h>
#endif

namespace ofsl::runtime {

constexpr std::uint64_t kCancelIdTriggeredSentinel = ~UINT64_C(0);
constexpr std::uint32_t kCancelIdCapacity = 8192U;
constexpr std::uint32_t kCancelIdInvalidSlot = 0xFFFFFFFFU;
constexpr std::uint32_t kCancelIdSlotBits = 16U;
constexpr std::uint64_t kCancelIdSlotMask = (UINT64_C(1) << kCancelIdSlotBits) - UINT64_C(1);
constexpr std::uint64_t kCancelIdMaxGeneration =
    (UINT64_C(1) << (64U - kCancelIdSlotBits)) - UINT64_C(1);

using ExternalCancelIdQueryFn = ofsn_status_t (*)(std::uint64_t, std::int32_t*);

// 跨二进制单元纯值传递的无状态取消令牌 ID 固定槽代际表（零 STL 容器、零堆分配、防 ABA）。
class CancelIdTable final {
public:
  ofsn_status_t create(std::uint64_t* const outTokenId) noexcept {
    if (outTokenId == nullptr) return OFSN_ERR_NULL_PTR;
    *outTokenId = 0U;
    std::lock_guard<std::mutex> lock(mutex_);
    std::uint32_t idx = kCancelIdInvalidSlot;
    if (freeHead_ != kCancelIdInvalidSlot) {
      idx = freeHead_;
      freeHead_ = slots_[idx].nextFree;
      slots_[idx].nextFree = kCancelIdInvalidSlot;
    } else if (nextFresh_ < kCancelIdCapacity) {
      idx = nextFresh_++;
      slots_[idx].generation = 1U;
      slots_[idx].nextFree = kCancelIdInvalidSlot;
      slots_[idx].retired = 0U;
    } else {
      return OFSN_ERR_RESOURCE_EXHAUSTED;
    }
    Slot& slot = slots_[idx];
    slot.occupied = 1U;
    slot.triggered.store(0U, std::memory_order_release);
    *outTokenId = (slot.generation << kCancelIdSlotBits) | static_cast<std::uint64_t>(idx + 1U);
    return OFSN_OK;
  }

  ofsn_status_t trigger(const std::uint64_t tokenId, std::int32_t* const outTriggered) noexcept {
    if (outTriggered == nullptr) return OFSN_ERR_NULL_PTR;
    *outTriggered = 0;
    if (tokenId == 0U) return OFSN_ERR_INVALID_ARG;
    std::lock_guard<std::mutex> lock(mutex_);
    Slot* const slot = resolveLocked(tokenId);
    if (slot == nullptr) return OFSN_ERR_NOT_INITIALIZED;
    std::uint8_t expected = 0U;
    if (slot->triggered.compare_exchange_strong(expected, 1U, std::memory_order_acq_rel)) {
      *outTriggered = 1;
    } else {
      *outTriggered = 0;
    }
    return OFSN_OK;
  }

  ofsn_status_t isTriggered(const std::uint64_t tokenId, std::int32_t* const outTriggered) noexcept {
    if (outTriggered == nullptr) return OFSN_ERR_NULL_PTR;
    *outTriggered = 0;
    if (tokenId == 0U) return OFSN_ERR_INVALID_ARG;
    std::lock_guard<std::mutex> lock(mutex_);
    const Slot* const slot = resolveLocked(tokenId);
    if (slot == nullptr) return OFSN_ERR_NOT_INITIALIZED;
    *outTriggered = slot->triggered.load(std::memory_order_acquire) != 0U ? 1 : 0;
    return OFSN_OK;
  }

  ofsn_status_t release(const std::uint64_t tokenId) noexcept {
    if (tokenId == 0U) return OFSN_OK;
    std::lock_guard<std::mutex> lock(mutex_);
    std::uint32_t idx = kCancelIdInvalidSlot;
    Slot* const slot = resolveWithIndexLocked(tokenId, &idx);
    if (slot == nullptr) return OFSN_OK;
    releaseSlotLocked(idx);
    return OFSN_OK;
  }

  void cleanupAll() noexcept {
    std::lock_guard<std::mutex> lock(mutex_);
    for (std::uint32_t idx = 0U; idx < nextFresh_; ++idx) {
      if (slots_[idx].occupied != 0U) {
        releaseSlotLocked(idx);
      }
    }
  }

private:
  struct Slot final {
    std::uint64_t generation = 1U;
    std::uint32_t nextFree = kCancelIdInvalidSlot;
    std::uint8_t occupied = 0U;
    std::atomic<std::uint8_t> triggered{0U};
    std::uint8_t retired = 0U;
    std::uint8_t reserved = 0U;
  };

  Slot* resolveWithIndexLocked(const std::uint64_t tokenId, std::uint32_t* const outIdx) noexcept {
    const std::uint64_t slotId = tokenId & kCancelIdSlotMask;
    const std::uint64_t gen = tokenId >> kCancelIdSlotBits;
    if (slotId == 0U || gen == 0U) return nullptr;
    const std::uint64_t rawIdx = slotId - 1U;
    if (rawIdx >= static_cast<std::uint64_t>(nextFresh_)) return nullptr;
    const auto idx = static_cast<std::uint32_t>(rawIdx);
    Slot& slot = slots_[idx];
    if (slot.occupied == 0U || slot.retired != 0U || slot.generation != gen) return nullptr;
    if (outIdx != nullptr) *outIdx = idx;
    return &slot;
  }

  Slot* resolveLocked(const std::uint64_t tokenId) noexcept {
    return resolveWithIndexLocked(tokenId, nullptr);
  }

  void releaseSlotLocked(const std::uint32_t idx) noexcept {
    Slot& slot = slots_[idx];
    slot.occupied = 0U;
    slot.triggered.store(0U, std::memory_order_release);
    if (slot.generation >= kCancelIdMaxGeneration) {
      slot.retired = 1U;
      slot.nextFree = kCancelIdInvalidSlot;
    } else {
      slot.generation += 1U;
      slot.nextFree = freeHead_;
      freeHead_ = idx;
    }
  }

  std::mutex mutex_;
  std::uint32_t nextFresh_ = 0U;
  std::uint32_t freeHead_ = kCancelIdInvalidSlot;
  Slot slots_[kCancelIdCapacity]{};
};

inline CancelIdTable& globalLocalCancelIdTable() noexcept {
  static CancelIdTable table;
  return table;
}

inline ofsn_status_t cancelIdCreate(std::uint64_t* const outTokenId) noexcept {
  return globalLocalCancelIdTable().create(outTokenId);
}

inline ofsn_status_t cancelIdTrigger(const std::uint64_t tokenId, std::int32_t* const outTriggered) noexcept {
  return globalLocalCancelIdTable().trigger(tokenId, outTriggered);
}

inline ofsn_status_t cancelIdIsTriggeredLocal(const std::uint64_t tokenId, std::int32_t* const outTriggered) noexcept {
  return globalLocalCancelIdTable().isTriggered(tokenId, outTriggered);
}

inline ofsn_status_t cancelIdRelease(const std::uint64_t tokenId) noexcept {
  return globalLocalCancelIdTable().release(tokenId);
}

inline void cancelIdCleanupAll() noexcept {
  globalLocalCancelIdTable().cleanupAll();
}

// 仅在 Native 多共享库隔离场景下按进程已加载符号动态发现 ofsl_execution 查询入口，零静态依赖与零循环边。
inline ExternalCancelIdQueryFn resolveExternalCancelIdQueryFn() noexcept {
#if defined(_WIN32) && !defined(__EMSCRIPTEN__)
  if (HMODULE execMod = ::GetModuleHandleW(L"ofsl_execution.dll"); execMod != nullptr) {
    if (auto* const fn = reinterpret_cast<ExternalCancelIdQueryFn>(
            ::GetProcAddress(execMod, "ofsn_execution_cancel_id_query"));
        fn != nullptr) {
      return fn;
    }
  }
  if (HMODULE mainMod = ::GetModuleHandleW(nullptr); mainMod != nullptr) {
    return reinterpret_cast<ExternalCancelIdQueryFn>(
        ::GetProcAddress(mainMod, "ofsn_execution_cancel_id_query"));
  }
  return nullptr;
#elif !defined(__EMSCRIPTEN__) && !defined(__wasm__)
  return reinterpret_cast<ExternalCancelIdQueryFn>(
      ::dlsym(RTLD_DEFAULT, "ofsn_execution_cancel_id_query"));
#else
  return nullptr;
#endif
}

// 查询协作取消令牌是否已触发：0 表示未启用取消；UINT64_MAX 兼容哨兵；其余先查本地表，再查进程内已加载 execution 表。
inline bool isCancelIdTriggered(
    const std::uint64_t tokenId,
    const ExternalCancelIdQueryFn externalQuery = nullptr) noexcept {
  if (tokenId == 0U) return false;
  if (tokenId == kCancelIdTriggeredSentinel) return true;
  std::int32_t triggered = 0;
  const ofsn_status_t localSt = globalLocalCancelIdTable().isTriggered(tokenId, &triggered);
  if (localSt == OFSN_OK) {
    return triggered != 0;
  }
  if (externalQuery != nullptr) {
    triggered = 0;
    if (externalQuery(tokenId, &triggered) == OFSN_OK) {
      return triggered != 0;
    }
  }
  return false;
}

}  // namespace ofsl::runtime

#endif  // OPENFSN_OFSL_CPP_RUNTIME_OFSN_CANCEL_ID_REGISTRY_HPP_
