// @aiep ofsl-plan-0014-v222-async-model-and-stdlib-core#feature/wave1d-net-fs-tty-ipc-primitives
#ifndef OPENFSN_OFSL_CPP_PAL_TERMINAL_TERMINAL_PAL_HPP_
#define OPENFSN_OFSL_CPP_PAL_TERMINAL_TERMINAL_PAL_HPP_

// Terminal 平台抽象层接口：封装各宿主 TTY 探测、窗口尺寸、原始模式、标准输出写入与无回显口令读取。

#include "../../c_api/ofsn_terminal.h"

#include <cstdint>

namespace ofsl::pal::terminal {

struct PalTerminalSize final {
  std::uint32_t columns = 0U;
  std::uint32_t rows = 0U;
  bool isTty = false;
};

ofsn_status_t isTty(std::uint32_t streamKind, std::int32_t* outValue) noexcept;
ofsn_status_t getSize(PalTerminalSize* outSize) noexcept;
ofsn_status_t setRawMode(bool enabled, std::int32_t* outPreviousOrCurrent) noexcept;
ofsn_status_t writeStdout(const char* text, std::uint64_t textLen, std::uint64_t* outWritten) noexcept;
ofsn_status_t readSecretLine(
    std::uint32_t maxBytes,
    std::uint8_t* outBuf,
    std::uint64_t outCap,
    std::uint64_t* outLen) noexcept;

}  // namespace ofsl::pal::terminal

#endif  // OPENFSN_OFSL_CPP_PAL_TERMINAL_TERMINAL_PAL_HPP_
