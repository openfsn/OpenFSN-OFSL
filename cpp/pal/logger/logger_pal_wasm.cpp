// @aiep ofsl-logger-plan-0002-diagnostic-and-log-kit#feature/logger0002-logger-v2-diagnostic
// logger 模块 WASM PAL 实现：MEMORY_RING / STDOUT 安全无阻塞运行，bindSinkProfile 与 ROTATING_SLOT 返回 -5。
#include "logger_pal.h"

#include <atomic>
#include <cstdio>
#include <new>

namespace ofsl::pal::logger {

struct LoggerPalSink final {
  std::atomic<std::int32_t> activeKind{static_cast<std::int32_t>(PalSinkKind::kMemoryRing)};
};

ofsn_status_t palCreateSink(LoggerPalSink** outSink) noexcept {
  if (outSink == nullptr) return OFSN_ERR_NULL_PTR;
  *outSink = nullptr;
  auto* sink = new (std::nothrow) LoggerPalSink{};
  if (sink == nullptr) return OFSN_ERR_RESOURCE_EXHAUSTED;
  *outSink = sink;
  return OFSN_OK;
}

void palDestroySink(LoggerPalSink* sink) noexcept {
  delete sink;
}

ofsn_status_t palBindSinkProfile(
    LoggerPalSink* sink,
    const PalSinkConfig& /*config*/) noexcept {
  if (sink == nullptr) return OFSN_ERR_NOT_INITIALIZED;
  // 浏览器端不支持宿主流式日志文件轮转槽位与 SinkProfile 绑定，统一按未支持 (-5) 兜底。
  return OFSN_ERR_NOT_SUPPORTED;
}

ofsn_status_t palEmitLine(
    LoggerPalSink* sink,
    const std::int32_t level,
    const char* line,
    const std::size_t lineLength) noexcept {
  if (sink == nullptr) return OFSN_ERR_NOT_INITIALIZED;
  if (line == nullptr && lineLength != 0U) return OFSN_ERR_NULL_PTR;

  const std::int32_t kind = sink->activeKind.load(std::memory_order_acquire);
  if (kind == static_cast<std::int32_t>(PalSinkKind::kMemoryRing)) {
    return OFSN_OK;
  }
  if (kind == static_cast<std::int32_t>(PalSinkKind::kStdout)) {
    FILE* const stream = (level <= 1) ? stderr : stdout;
    if (lineLength > 0U && line != nullptr) {
      std::fwrite(line, 1U, lineLength, stream);
    }
    std::fputc('\n', stream);
    return OFSN_OK;
  }
  return OFSN_ERR_NOT_SUPPORTED;
}

ofsn_status_t palFlushSink(LoggerPalSink* sink) noexcept {
  if (sink == nullptr) return OFSN_ERR_NOT_INITIALIZED;
  const std::int32_t kind = sink->activeKind.load(std::memory_order_acquire);
  if (kind == static_cast<std::int32_t>(PalSinkKind::kStdout)) {
    std::fflush(stdout);
    std::fflush(stderr);
  }
  return OFSN_OK;
}

}  // namespace ofsl::pal::logger
