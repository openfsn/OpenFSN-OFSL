// @aiep ofsl-rfc-0046-runtime-debug-console-and-diagnostic-logger#feature/rfc0046-layer0-runtime-debug
// Layer 0 每模块实例诊断总线的宿主 C ABI；实现由 Runtime 私有头与唯一 Runtime owner 持有。
// 诊断总线默认 PROD_SILENT，Console 标准输出 Provider 默认启用。
#ifndef OFSN_RUNTIME_DEBUG_H
#define OFSN_RUNTIME_DEBUG_H

#include "ofsn_status.h"
#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

// 诊断总线运行模式：默认 PROD_SILENT（符合 SPEC-CAPI §13.7）。
enum ofsn_debug_mode {
  OFSN_DEBUG_MODE_PROD_SILENT = 0,
  OFSN_DEBUG_MODE_DIAGNOSTIC = 1,
  OFSN_DEBUG_MODE_VERBOSE = 2
};

// 诊断与控制台日志级别。
enum ofsn_debug_level {
  OFSN_DEBUG_LEVEL_TRACE = 0,
  OFSN_DEBUG_LEVEL_DEBUG = 1,
  OFSN_DEBUG_LEVEL_INFO = 2,
  OFSN_DEBUG_LEVEL_WARN = 3,
  OFSN_DEBUG_LEVEL_ERROR = 4,
  OFSN_DEBUG_LEVEL_FATAL = 5
};

// 故障环记录类型。
enum ofsn_debug_fault_kind {
  OFSN_DEBUG_FAULT_NONE = 0,
  OFSN_DEBUG_FAULT_EXCEPTION = 1,
  OFSN_DEBUG_FAULT_ASSERT = 2,
  OFSN_DEBUG_FAULT_RUNTIME = 3,
  OFSN_DEBUG_FAULT_AUDIT = 4
};

// Provider 分离控制位。
enum ofsn_debug_flags {
  OFSN_DEBUG_FLAG_CONSOLE_STDOUT = 1u << 0,
  OFSN_DEBUG_FLAG_FAULT_RING = 1u << 1,
  OFSN_DEBUG_FLAG_STDERR_DIAGNOSTICS = 1u << 2
};

#define OFSN_DEBUG_FAULT_RING_CAPACITY 64u
#define OFSN_DEBUG_FAULT_SLOT_BYTES 512u
#define OFSN_DEBUG_SUMMARY_MAX_BYTES 192u
#define OFSN_DEBUG_FILE_MAX_BYTES 192u
#define OFSN_DEBUG_FUNCTION_MAX_BYTES 96u

typedef struct ofsn_debug_config {
  uint32_t struct_size;
  uint32_t mode;
  int32_t console_stdout_enabled;
  uint32_t min_level;
  uint32_t flags;
} ofsn_debug_config_t;

typedef void (*ofsn_debug_sink_fn)(
    int32_t level,
    const char* message,
    uint64_t message_length,
    void* userdata);

// 宿主专用 C ABI：配置本实例诊断总线与 Console 标准输出 Provider 开关。
ofsn_status_t ofsn_debug_configure(const ofsn_debug_config_t* config);

// 宿主专用 C ABI：读取本实例当前诊断配置快照。
ofsn_status_t ofsn_debug_get_config(ofsn_debug_config_t* out_config);

// 宿主专用 C ABI：绑定或清除本实例诊断 sink 回调（回调始终在无锁状态下执行）。
ofsn_status_t ofsn_debug_set_sink(ofsn_debug_sink_fn sink, void* userdata);

// 诊断总线发送接口：转发至已注册 sink；无 sink 时遵循 PROD_SILENT 与诊断标志约束。
ofsn_status_t ofsn_debug_emit(int32_t level, const char* message, uint64_t message_length);

// 宿主专用 C ABI：严格遵守 P6 两阶段缓冲区探测协议读取本实例 64 槽故障环 JSON 快照。
ofsn_status_t ofsn_debug_read_faults(uint8_t* buffer, uint64_t buffer_capacity, uint64_t* out_length);

// Console 标准输出 Provider 专用写入入口：独立于诊断总线 PROD_SILENT，默认开启以保障 CLI 开箱即用。
ofsn_status_t ofsn_debug_console_write(int32_t level, const char* message, uint64_t message_length);

#ifdef __cplusplus
}
#endif

#endif /* OFSN_RUNTIME_DEBUG_H */
