// @aiep ofsl-logger-plan-0002-diagnostic-and-log-kit#feature/logger0002-logger-v2-diagnostic
// logger 模块内部会话结构与诊断辅助声明：仅供 cpp/core/logger/ 内部翻译单元共用，不对外暴露。
#ifndef OPENFSN_OFSL_CPP_CORE_LOGGER_LOGGER_INTERNAL_HPP_
#define OPENFSN_OFSL_CPP_CORE_LOGGER_LOGGER_INTERNAL_HPP_

#include "logger_core.h"

#include "../../pal/logger/logger_pal.h"

#include <atomic>
#include <cstddef>
#include <cstdint>
#include <mutex>

struct ofsn_logger_session final {
  struct FlightSlot final {
    bool used = false;
    std::uint64_t seq = 0U;
    std::uint64_t timestampNs = 0U;
    std::uint64_t wallMs = 0U;
    ofsl::logger::LogLevel level = ofsl::logger::LogLevel::INFO;
    bool truncated = false;
    ofsl::ofstd::TextStorage message;
    ofsl::ofstd::Optional<ofsl::ofstd::TextStorage> spanId;
    ofsl::ofstd::Optional<ofsl::logger::LoggerContextMap> context;
  };

  struct SpanSlot final {
    bool used = false;
    bool closed = false;
    bool ok = true;
    std::uint64_t seq = 0U;
    std::uint64_t startNs = 0U;
    std::uint64_t startMs = 0U;
    std::uint64_t durationNs = 0U;
    char spanId[24]{};
    ofsl::ofstd::TextStorage name;
  };

  // 侵入式链表指针仅在全局 SessionRegistry 自旋锁保护下读写。
  ofsn_logger_session* regPrev = nullptr;
  ofsn_logger_session* regNext = nullptr;
  bool closing = false;
  std::uint32_t inflightOps = 0U;

  std::mutex mutex;
  ofsl::pal::logger::LoggerPalSink* palSink = nullptr;
  ofsl::ofstd::TextStorage serviceName;
  ofsl::logger::LogLevel minLevel = ofsl::logger::LogLevel::INFO;
  std::uint32_t capacity = 512U;

  ofsl::ofstd::ValueStorage<FlightSlot> ring;
  std::uint32_t ringHead = 0U;
  std::uint32_t ringCount = 0U;
  std::uint64_t nextEventSeq = 1U;
  std::uint64_t emittedCount = 0U;
  std::uint64_t droppedCount = 0U;

  ofsl::ofstd::ValueStorage<SpanSlot> spans;
  std::uint64_t nextSpanSeq = 1U;
  std::uint64_t activeSpanCount = 0U;
  std::uint64_t completedSpanCount = 0U;
  std::uint64_t bundleSeq = 1U;

  ofsl::logger::SinkProfileKind sinkKind = ofsl::logger::SinkProfileKind::MEMORY_RING;
  ofsl::ofstd::TextStorage sinkSlotId;
};

namespace ofsl::logger::detail {

constexpr std::uint32_t kDefaultRingCapacity = 512U;
constexpr std::uint32_t kMaxRingCapacity = 512U;
constexpr std::size_t kMaxEventPayloadBytes = 4096U;
constexpr std::size_t kMaxSpanTableSize = 256U;
constexpr std::size_t kMaxSpanNameBytes = 128U;
constexpr std::size_t kMaxServiceNameBytes = 96U;
constexpr std::size_t kMaxSlotIdBytes = 64U;
constexpr std::size_t kSpanIdFixedLength = 19U;
constexpr std::size_t kMaxDiagnosticBundleBytes = 10240U;

struct SessionRegistry final {
  std::atomic_flag lock{};
  ofsn_logger_session* head = nullptr;
  ofsn_logger_session* tail = nullptr;
};

// constinit + atomic_flag 零静态析构 UB，确保模块卸载与 ownerCleanup 并发安全。
inline constinit SessionRegistry g_session_registry{};

class RegistryLockGuard final {
public:
  explicit RegistryLockGuard(std::atomic_flag& flag) noexcept : flag_(flag) {
    while (flag_.test_and_set(std::memory_order_acquire)) {
      // 仅保护轻量指针链表校验与摘除，锁内不做分配与 I/O。
    }
  }
  ~RegistryLockGuard() noexcept {
    flag_.clear(std::memory_order_release);
  }
  RegistryLockGuard(const RegistryLockGuard&) = delete;
  RegistryLockGuard& operator=(const RegistryLockGuard&) = delete;

private:
  std::atomic_flag& flag_;
};

class SessionLease final {
public:
  explicit SessionLease(ofsn_logger_session_t* session) noexcept;
  ~SessionLease() noexcept;
  SessionLease(const SessionLease&) = delete;
  SessionLease& operator=(const SessionLease&) = delete;
  ofsn_logger_session_t* get() const noexcept { return session_; }

private:
  ofsn_logger_session_t* session_ = nullptr;
};

std::uint64_t readMonotonicNs() noexcept;
std::uint64_t readWallMs() noexcept;
void formatIso8601Utc(std::uint64_t wallMs, char* outBuf, std::size_t outCap) noexcept;
const char* levelToBundleString(LogLevel level) noexcept;
const char* sinkKindName(SinkProfileKind kind) noexcept;
void truncateUtf8Bounded(
    const char* src,
    std::size_t srcLen,
    std::size_t maxBytes,
    ofsl::ofstd::TextStorage& outText,
    bool& outTruncated);

}  // namespace ofsl::logger::detail

#endif  // OPENFSN_OFSL_CPP_CORE_LOGGER_LOGGER_INTERNAL_HPP_
