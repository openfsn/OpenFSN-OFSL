// @aiep ofsl-logger-plan-0002-diagnostic-and-log-kit#feature/logger0002-logger-v2-diagnostic
// logger 模块平台抽象层（PAL）纯 C++ 接口声明：严格隔离 <uv.h> 与 OS 头文件，双轨共用唯一接口。
#ifndef OPENFSN_OFSL_CPP_PAL_LOGGER_LOGGER_PAL_H_
#define OPENFSN_OFSL_CPP_PAL_LOGGER_LOGGER_PAL_H_

#include "../../runtime/ofsn_status.h"

#include <cstddef>
#include <cstdint>

namespace ofsl::pal::logger {

enum class PalSinkKind : std::int32_t {
  kMemoryRing = 1,
  kStdout = 2,
  kRotatingSlot = 3,
};

struct PalSinkConfig final {
  PalSinkKind kind = PalSinkKind::kMemoryRing;
  const char* slotId = nullptr;
  std::size_t slotIdLength = 0U;
  std::uint32_t maxFileBytes = 0U;
  std::uint32_t maxFiles = 0U;
};

struct LoggerPalSink;

// 为单个 LoggerSession 创建独立的 PAL Sink 状态句柄（默认处于 MEMORY_RING 模式）。
ofsn_status_t palCreateSink(LoggerPalSink** outSink) noexcept;

// 冲刷并安全销毁 PAL Sink（Native 下经由常驻 libuv 执行器同步完成句柄关闭后释放）。
void palDestroySink(LoggerPalSink* sink) noexcept;

// 绑定逻辑 Sink 配置（严禁 OS 路径；WASM 下返回 OFSN_ERR_NOT_SUPPORTED）。
ofsn_status_t palBindSinkProfile(
    LoggerPalSink* sink,
    const PalSinkConfig& config) noexcept;

// 向已绑定的 PAL Sink 发射一条已格式化日志行（MEMORY_RING 为无操作，STDOUT/ROTATING_SLOT 异步投递）。
ofsn_status_t palEmitLine(
    LoggerPalSink* sink,
    std::int32_t level,
    const char* line,
    std::size_t lineLength) noexcept;

// 同步冲刷并等待已投递的 PAL Sink 写入完成。
ofsn_status_t palFlushSink(LoggerPalSink* sink) noexcept;

}  // namespace ofsl::pal::logger

#endif  // OPENFSN_OFSL_CPP_PAL_LOGGER_LOGGER_PAL_H_
