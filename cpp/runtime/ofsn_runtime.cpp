// @aiep ofsl-rfc-rfc-0004-logger-language-whitelist#feature/storage-logger-language-phase1
// OFSL 共享运行时设施的实现：跨边界堆分配、CSPRNG 与全局状态码查询。
// 本文件按平台条件编译为各路径的 PAL：Native（Windows / Apple / Linux / 其它 POSIX）与 WASM（Emscripten）；
// 同一份源码编译进所有模块的 .so/.dll 与 .wasm（H5 双轨同源），是全仓唯一手填的运行时实现层。
#include "ofsn_alloc.h"
#include "ofsn_abi.h"
#include "ofsn_clock_provider.h"
#include "ofsn_debug_internal.hpp"
#include "ofsn_exception_status.h"
#include "ofsn_l0_security.hpp"
#include "ofsn_random.h"
#include "ofsn_security_limits.h"
#include "ofsn_status.h"

#include <chrono>
#include <cstddef>
#include <cstdint>
#include <cstdlib>
#include <limits>
#include <mutex>

// 平台头按目标三元组择一引入：Windows 用 BCrypt 系统 CSPRNG；
// Apple / *BSD 用 arc4random；Linux 用 getrandom；其余 POSIX 回退 /dev/urandom。
#if defined(_WIN32)
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#include <bcrypt.h>
#pragma comment(lib, "bcrypt.lib")
#elif defined(__APPLE__) || defined(__OpenBSD__) || defined(__FreeBSD__)
#include <stdlib.h>
#elif defined(__EMSCRIPTEN__)
// Emscripten（WASM）：经 libc getentropy 取系统 CSPRNG（底层映射到 crypto.getRandomValues / Node randomFillSync）。
#include <sys/random.h>
#else
#include <cerrno>
#include <cstdio>
#if defined(__linux__)
#include <sys/random.h>
#include <unistd.h>
#endif
#endif

namespace {

// Runtime 内部以 O(1) 开放寻址指针哈希槽表登记每个跨边界指针，使未注册/宿主/错 runtime/已释放指针不会落入宿主 CRT 的 free。
// 该表只描述本 Runtime 实例的 provenance，严禁指针前移解引用（ptr - sizeof(Header)），不构成公开 owner 或第二分配器。
class RuntimeAllocator final {
  enum class SlotState : std::uint8_t {
    Empty = 0U,
    Occupied = 1U,
    Tombstone = 2U,
  };

  struct Slot final {
    void* pointer = nullptr;
    std::size_t size = 0U;
    SlotState state = SlotState::Empty;
  };

  static constexpr std::size_t kInitialCapacity = 64U;
  static constexpr std::size_t kInvalidSlot = (std::numeric_limits<std::size_t>::max)();

public:
  ~RuntimeAllocator() noexcept {
    std::free(slots_);
    slots_ = nullptr;
    capacity_ = 0U;
    occupiedCount_ = 0U;
    tombstoneCount_ = 0U;
  }

  void* allocate(const uint64_t size) noexcept {
    if (!isAllocatable(size)) return nullptr;
    const auto nativeSize = static_cast<std::size_t>(size);
    return track(std::malloc(nativeSize), nativeSize);
  }

  void* allocateZeroed(const uint64_t count, const uint64_t size) noexcept {
    uint64_t totalBytes = 0U;
    if (!ofsl::runtime::l0::checked_mul_u64(count, size, &totalBytes)) return nullptr;
    if (!isAllocatable(totalBytes)) return nullptr;
    const auto nativeCount = static_cast<std::size_t>(count);
    const auto nativeSize = static_cast<std::size_t>(size);
    return track(std::calloc(nativeCount, nativeSize), static_cast<std::size_t>(totalBytes));
  }

  void* resize(void* const pointer, const uint64_t size) noexcept {
    if (pointer == nullptr) return allocate(size);
    if (size == 0U) {
      release(pointer);
      return nullptr;
    }
    if (!isAllocatable(size)) return nullptr;

    std::lock_guard<std::mutex> lock(mutex_);
    Slot* slot = findOccupiedSlot(pointer);
    if (slot == nullptr) return nullptr;
    if (!ensureInsertCapacityLocked()) return nullptr;
    slot = findOccupiedSlot(pointer);
    if (slot == nullptr) return nullptr;

    const auto nativeSize = static_cast<std::size_t>(size);
    void* const resized = std::realloc(pointer, nativeSize);
    if (resized == nullptr) return nullptr;
    if (resized == pointer) {
      slot->size = nativeSize;
      return resized;
    }
    slot->pointer = nullptr;
    slot->size = 0U;
    slot->state = SlotState::Tombstone;
    --occupiedCount_;
    ++tombstoneCount_;
    insertLocked(resized, nativeSize);
    return resized;
  }

  void release(void* const pointer) noexcept {
    if (pointer == nullptr) return;
    std::lock_guard<std::mutex> lock(mutex_);
    Slot* const slot = findOccupiedSlot(pointer);
    if (slot == nullptr) return;
    slot->pointer = nullptr;
    slot->size = 0U;
    slot->state = SlotState::Tombstone;
    --occupiedCount_;
    ++tombstoneCount_;
    std::free(pointer);
  }

private:
  static bool isAllocatable(const uint64_t size) noexcept {
    return size != 0U
        && size <= OFSN_LIMIT_ALLOC_SINGLE_MAX_BYTES_HARD_MAX
        && size <= static_cast<uint64_t>((std::numeric_limits<std::size_t>::max)());
  }

  static std::size_t hashPointer(const void* const pointer) noexcept {
    auto value = static_cast<std::uint64_t>(reinterpret_cast<std::uintptr_t>(pointer));
    value ^= value >> 30U;
    value *= UINT64_C(0xbf58476d1ce4e5b9);
    value ^= value >> 27U;
    value *= UINT64_C(0x94d049bb133111eb);
    value ^= value >> 31U;
    return static_cast<std::size_t>(value);
  }

  void* track(void* const pointer, const std::size_t size) noexcept {
    if (pointer == nullptr) return nullptr;
    std::lock_guard<std::mutex> lock(mutex_);
    if (!ensureInsertCapacityLocked()) {
      std::free(pointer);
      return nullptr;
    }
    insertLocked(pointer, size);
    return pointer;
  }

  bool ensureInsertCapacityLocked() noexcept {
    if (slots_ == nullptr) {
      std::size_t bytes = 0U;
      if (!ofsl::runtime::l0::checked_mul_size(kInitialCapacity, sizeof(Slot), &bytes)) return false;
      auto* const initialSlots = static_cast<Slot*>(std::calloc(kInitialCapacity, sizeof(Slot)));
      if (initialSlots == nullptr) return false;
      slots_ = initialSlots;
      capacity_ = kInitialCapacity;
      occupiedCount_ = 0U;
      tombstoneCount_ = 0U;
      return true;
    }

    if ((occupiedCount_ + tombstoneCount_ + 1U) * 2U <= capacity_) return true;

    std::size_t nextCapacity = capacity_;
    if (occupiedCount_ * 4U > capacity_) {
      if (nextCapacity > (std::numeric_limits<std::size_t>::max)() / 2U) return false;
      nextCapacity *= 2U;
    }
    std::size_t allocBytes = 0U;
    if (!ofsl::runtime::l0::checked_mul_size(nextCapacity, sizeof(Slot), &allocBytes)) return false;
    auto* const nextSlots = static_cast<Slot*>(std::calloc(nextCapacity, sizeof(Slot)));
    if (nextSlots == nullptr) return false;

    const std::size_t nextMask = nextCapacity - 1U;
    for (std::size_t i = 0U; i < capacity_; ++i) {
      if (slots_[i].state != SlotState::Occupied) continue;
      std::size_t idx = hashPointer(slots_[i].pointer) & nextMask;
      while (nextSlots[idx].state == SlotState::Occupied) {
        idx = (idx + 1U) & nextMask;
      }
      nextSlots[idx] = slots_[i];
    }

    std::free(slots_);
    slots_ = nextSlots;
    capacity_ = nextCapacity;
    tombstoneCount_ = 0U;
    return true;
  }

  Slot* findOccupiedSlot(void* const pointer) noexcept {
    if (slots_ == nullptr || capacity_ == 0U || pointer == nullptr) return nullptr;
    const std::size_t mask = capacity_ - 1U;
    std::size_t idx = hashPointer(pointer) & mask;
    for (std::size_t probe = 0U; probe < capacity_; ++probe) {
      Slot& slot = slots_[idx];
      if (slot.state == SlotState::Empty) return nullptr;
      if (slot.state == SlotState::Occupied && slot.pointer == pointer) return &slot;
      idx = (idx + 1U) & mask;
    }
    return nullptr;
  }

  void insertLocked(void* const pointer, const std::size_t size) noexcept {
    const std::size_t mask = capacity_ - 1U;
    std::size_t idx = hashPointer(pointer) & mask;
    std::size_t firstTombstone = kInvalidSlot;
    for (std::size_t probe = 0U; probe < capacity_; ++probe) {
      Slot& slot = slots_[idx];
      if (slot.state == SlotState::Empty) {
        const std::size_t target = (firstTombstone != kInvalidSlot) ? firstTombstone : idx;
        if (firstTombstone != kInvalidSlot) --tombstoneCount_;
        slots_[target].pointer = pointer;
        slots_[target].size = size;
        slots_[target].state = SlotState::Occupied;
        ++occupiedCount_;
        return;
      }
      if (slot.state == SlotState::Tombstone && firstTombstone == kInvalidSlot) {
        firstTombstone = idx;
      } else if (slot.state == SlotState::Occupied && slot.pointer == pointer) {
        slot.size = size;
        return;
      }
      idx = (idx + 1U) & mask;
    }
    if (firstTombstone != kInvalidSlot) {
      --tombstoneCount_;
      slots_[firstTombstone].pointer = pointer;
      slots_[firstTombstone].size = size;
      slots_[firstTombstone].state = SlotState::Occupied;
      ++occupiedCount_;
    }
  }

  std::mutex mutex_;
  Slot* slots_ = nullptr;
  std::size_t capacity_ = 0U;
  std::size_t occupiedCount_ = 0U;
  std::size_t tombstoneCount_ = 0U;
};

RuntimeAllocator& runtimeAllocator() noexcept {
  static RuntimeAllocator allocator;
  return allocator;
}

using OfsnLogSink = ofsn_debug_sink_fn;

thread_local bool g_runtime_bus_emitting = false;

// 直连零 STL POD 诊断总线（constinit + std::atomic_flag），锁外执行回调并经 O1 边界保护。
bool tryEmitToDiagnosticBus(
    const int32_t level,
    const char* message,
    const uint64_t messageLength) noexcept {
  if (message == nullptr && messageLength != 0) return false;
  if (messageLength > static_cast<uint64_t>(std::numeric_limits<std::size_t>::max())) return false;
  if (g_runtime_bus_emitting) return false;

  ofsn_debug_sink_fn sink = nullptr;
  void* userdata = nullptr;
  ofsl::runtime::detail::snapshotBusSinkAndMode(&sink, &userdata, nullptr, nullptr, nullptr);
  if (sink == nullptr) return false;

  g_runtime_bus_emitting = true;
  const auto result = ofsl::runtime::invokeWithExceptionStatus([&] {
    // 回调不在自旋锁内执行：同一 sink 可重设或并发 emit，Runtime 不承诺跨线程全局顺序。
    sink(level, message == nullptr ? "" : message, messageLength, userdata);
  });
  g_runtime_bus_emitting = false;
  return result == OFSN_OK;
}

}  // namespace

namespace ofsl::runtime::policy {
bool tryEmitRuntimeAudit(const char* message, uint64_t length) noexcept {
  return tryEmitToDiagnosticBus(1, message, length);
}
}

// v1 兼容面保留原符号至 v2 major cutover，但与 v2 共享同一 allocator owner。
void* ofsn_alloc(const uint64_t size) {
  return runtimeAllocator().allocate(size);
}

// v2 声明仍由 E/F 生成公开面；此处仅是唯一 Runtime 实现体。
extern "C" void* ofsn_malloc(const uint64_t size) {
  return runtimeAllocator().allocate(size);
}

extern "C" void* ofsn_calloc(const uint64_t count, const uint64_t size) {
  return runtimeAllocator().allocateZeroed(count, size);
}

extern "C" void* ofsn_realloc(void* const pointer, const uint64_t size) {
  return runtimeAllocator().resize(pointer, size);
}

extern "C" void ofsn_free(void* const pointer) {
  runtimeAllocator().release(pointer);
}

// 内部旧 sink 入口桥接到 Layer 0 诊断总线，待 L3 logger 零兼容替换后统一退役。
extern "C" void ofsn_log_set_sink(OfsnLogSink sink, void* const userdata) {
  ofsl::runtime::detail::setBusSink(sink, userdata);
}

extern "C" void ofsn_log_emit(const int32_t level, const char* message, const uint64_t messageLength) {
  (void)tryEmitToDiagnosticBus(level, message, messageLength);
}

ofsn_status_t ofsn_version_get(ofsn_version_t* out_version) {
  if (out_version == nullptr) return OFSN_ERR_NULL_PTR;
  *out_version = OFSN_ABI_VERSION;
  return OFSN_OK;
}

ofsn_status_t ofsn_capability_query(
    ofsn_capability_t capability,
    ofsn_version_t* out_version,
    int32_t* out_supported) {
  if (out_version == nullptr || out_supported == nullptr) return OFSN_ERR_NULL_PTR;
  switch (capability) {
#include "ofsn_capabilities.inc"
    default:
      return OFSN_ERR_INVALID_ARG;
  }
}

// 填充密码学安全随机字节：先做参数 / 容量校验，再按平台分支取系统 CSPRNG。
ofsn_status_t ofsn_random_fill(uint8_t* out, uint64_t out_len) {
  // 边界：非零长度却给空指针属调用错误；零长度直接成功返回。
  if (out == nullptr && out_len != 0) return OFSN_ERR_NULL_PTR;
  if (out_len == 0) return OFSN_OK;
  // 长度超出平台 size_t 上限无法承载，判定为资源耗尽。
  if (out_len > static_cast<uint64_t>(std::numeric_limits<std::size_t>::max())) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  }

#if defined(_WIN32)
  // Windows：BCryptGenRandom 单次受 ULONG 上限约束，分块循环填满整个缓冲区。
  uint64_t remaining = out_len;
  auto* cursor = out;
  while (remaining > 0) {
    const auto chunk = remaining > static_cast<uint64_t>(std::numeric_limits<ULONG>::max())
        ? std::numeric_limits<ULONG>::max()
        : static_cast<ULONG>(remaining);
    if (BCryptGenRandom(nullptr, cursor, chunk, BCRYPT_USE_SYSTEM_PREFERRED_RNG) < 0) {
      return OFSN_ERR_INTERNAL;
    }
    cursor += chunk;
    remaining -= chunk;
  }
  return OFSN_OK;
#elif defined(__APPLE__) || defined(__OpenBSD__) || defined(__FreeBSD__)
  // Apple / *BSD：arc4random_buf 不会失败，一次填满。
  arc4random_buf(out, static_cast<std::size_t>(out_len));
  return OFSN_OK;
#elif defined(__linux__)
  // Linux：getrandom 单次受 ssize_t 上限约束且可能被信号打断，分块循环并对 EINTR 重试。
  uint64_t remaining = out_len;
  auto* cursor = out;
  while (remaining > 0) {
    const auto max_chunk = static_cast<uint64_t>(std::numeric_limits<ssize_t>::max());
    const auto chunk = remaining > max_chunk ? static_cast<std::size_t>(max_chunk) : static_cast<std::size_t>(remaining);
    const auto read_count = getrandom(cursor, chunk, 0);
    if (read_count < 0) {
      if (errno == EINTR) continue;  // 被信号中断则重试本块
      return OFSN_ERR_INTERNAL;
    }
    if (read_count == 0) return OFSN_ERR_INTERNAL;  // 读到 0 字节视为异常
    cursor += read_count;
    remaining -= static_cast<uint64_t>(read_count);
  }
  return OFSN_OK;
#elif defined(__EMSCRIPTEN__)
  // 浏览器 / Node（WASM）：经 Emscripten libc 的 getentropy 取系统 CSPRNG（底层映射到
  // crypto.getRandomValues / Node randomFillSync）；单次上限 256 字节，分块循环填满整个缓冲区。
  uint64_t remaining = out_len;
  auto* cursor = out;
  while (remaining > 0) {
    const std::size_t chunk = remaining > 256 ? 256 : static_cast<std::size_t>(remaining);
    if (getentropy(cursor, chunk) != 0) {
      return OFSN_ERR_INTERNAL;
    }
    cursor += chunk;
    remaining -= chunk;
  }
  return OFSN_OK;
#else
  // 其它 POSIX 回退：从 /dev/urandom 读取；必须恰好读满且正常关闭，否则报内部错误。
  auto* file = std::fopen("/dev/urandom", "rb");
  if (file == nullptr) return OFSN_ERR_NOT_SUPPORTED;
  const auto read_count = std::fread(out, 1, static_cast<std::size_t>(out_len), file);
  const auto close_status = std::fclose(file);
  if (read_count != static_cast<std::size_t>(out_len) || close_status != 0) {
    return OFSN_ERR_INTERNAL;
  }
  return OFSN_OK;
#endif
}

namespace {

template <typename Clock>
ofsn_status_t clock_info_impl(
    int32_t* supported, int64_t* resolution_seconds, int32_t* resolution_nanoseconds) noexcept {
  constexpr auto resolution = std::chrono::ceil<std::chrono::nanoseconds>(typename Clock::duration{1}).count();
  if constexpr (resolution <= 0) return OFSN_ERR_INTERNAL;
  *supported = 1;
  *resolution_seconds = static_cast<int64_t>(resolution / 1'000'000'000);
  *resolution_nanoseconds = static_cast<int32_t>(resolution % 1'000'000'000);
  return OFSN_OK;
}

template <typename Clock>
ofsn_status_t clock_time_impl(int64_t* seconds, int32_t* nanoseconds) noexcept {
  return ofsl::runtime::invokeWithExceptionStatus([&] {
    const auto count = std::chrono::duration_cast<std::chrono::nanoseconds>(
        Clock::now().time_since_epoch()).count();
    *seconds = static_cast<int64_t>(count / 1'000'000'000);
    *nanoseconds = static_cast<int32_t>(count % 1'000'000'000);
  });
}

}  // namespace

ofsn_status_t ofsn_pal_clock_get_info(
    int32_t kind,
    int32_t* supported,
    int64_t* resolution_seconds,
    int32_t* resolution_nanoseconds) {
  if (supported == nullptr || resolution_seconds == nullptr || resolution_nanoseconds == nullptr) {
    return OFSN_ERR_NULL_PTR;
  }
  switch (kind) {
    case 1:
      return clock_info_impl<std::chrono::system_clock>(supported, resolution_seconds, resolution_nanoseconds);
    case 2:
      return clock_info_impl<std::chrono::steady_clock>(supported, resolution_seconds, resolution_nanoseconds);
    default:
      return OFSN_ERR_INVALID_ARG;
  }
}

ofsn_status_t ofsn_pal_clock_get_time(int32_t kind, int64_t* seconds, int32_t* nanoseconds) {
  if (seconds == nullptr || nanoseconds == nullptr) return OFSN_ERR_NULL_PTR;
  switch (kind) {
    case 1:
      return clock_time_impl<std::chrono::system_clock>(seconds, nanoseconds);
    case 2:
      return clock_time_impl<std::chrono::steady_clock>(seconds, nanoseconds);
    default:
      return OFSN_ERR_INVALID_ARG;
  }
}

// 状态码 → 可读消息：全局码就地枚举，模块专属码经生成的聚合注入（OFSN_STATUS_MESSAGE_CASES 分支）。
#if defined(OFSN_USE_GENERATED_STATUS_ERRORS)
#define OFSN_STATUS_ALL_ERRORS_INCLUDE <ofsn_status_all_errors.inc>
#else
#define OFSN_STATUS_ALL_ERRORS_INCLUDE "ofsn_status_all_errors.inc"
#endif
const char* ofsn_status_message_get(ofsn_status_t status) {
  switch (status) {
#define OFSN_STATUS_MESSAGE_CASES
#include "ofsn_status_global_errors.inc"
#undef OFSN_STATUS_MESSAGE_CASES
// 生成聚合由注册模块 IDL 机械渲染；Foundation Runtime 不持有业务模块 .inc 依赖。
#define OFSN_STATUS_MESSAGE_CASES
#include OFSN_STATUS_ALL_ERRORS_INCLUDE
#undef OFSN_STATUS_MESSAGE_CASES
    default: return "unknown status";  // 未登记状态码兜底
  }
}

// 状态码 → 符号名：用途同上，供日志 / 跨语言错误对象呈现可读符号名（OFSN_STATUS_NAME_CASES 分支）。
const char* ofsn_status_name_get(ofsn_status_t status) {
  switch (status) {
#define OFSN_STATUS_NAME_CASES
#include "ofsn_status_global_errors.inc"
#undef OFSN_STATUS_NAME_CASES
// 名称分支复用同一份生成聚合，保证名称与消息的登记集合严格一致。
#define OFSN_STATUS_NAME_CASES
#include OFSN_STATUS_ALL_ERRORS_INCLUDE
#undef OFSN_STATUS_NAME_CASES
#undef OFSN_STATUS_ALL_ERRORS_INCLUDE
    default: return "OFSN_ERR_UNKNOWN";  // 未登记状态码兜底
  }
}
