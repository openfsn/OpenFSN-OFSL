// @aiep ofsl-plan-0014-v222-async-model-and-stdlib-core#feature/wave1d-net-fs-tty-ipc-primitives
#ifndef OPENFSN_OFSL_CPP_CORE_TERMINAL_TERMINAL_CORE_H_
#define OPENFSN_OFSL_CPP_CORE_TERMINAL_TERMINAL_CORE_H_

// terminal 终端 TTY 探测、尺寸、原始模式、ANSI/OSC 防逃逸净化与无回显口令读取核心声明。

#include "../../c_api/ofsn_terminal.h"

#include <cstdint>

namespace ofsl::terminal {

struct TerminalSize final {
  std::uint32_t columns = 0U;
  std::uint32_t rows = 0U;
  bool isTty = false;
};

ofsn_status_t isTty(std::uint32_t stream_kind, std::int32_t* out_value) noexcept;

ofsn_status_t getSize(
    const ofsn_context_t* context,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

ofsn_status_t setRawMode(
    const ofsn_context_t* context,
    std::int32_t enabled,
    std::int32_t* out_value) noexcept;

ofsn_status_t sanitizeOutput(
    const char* text,
    std::uint64_t text_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

ofsn_status_t writeSanitized(
    const ofsn_context_t* context,
    const char* text,
    std::uint64_t text_len,
    std::uint64_t* out_value) noexcept;

ofsn_status_t readSecretLine(
    const ofsn_context_t* context,
    std::uint32_t max_bytes,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

}  // namespace ofsl::terminal

#endif  // OPENFSN_OFSL_CPP_CORE_TERMINAL_TERMINAL_CORE_H_
