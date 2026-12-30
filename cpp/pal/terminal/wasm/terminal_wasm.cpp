// @aiep ofsl-plan-0014-v222-async-model-and-stdlib-core#feature/wave1d-net-fs-tty-ipc-primitives
// Terminal WASM PAL：浏览器沙箱无原生 TTY，除纯值 sanitizeOutput 外全部显式返回 OFSN_ERR_NOT_SUPPORTED (-5)。

#include "../terminal_pal.hpp"

namespace ofsl::pal::terminal {

ofsn_status_t isTty(std::uint32_t streamKind, std::int32_t* outValue) noexcept {
  (void)streamKind;
  if (outValue != nullptr) *outValue = 0;
  return OFSN_ERR_NOT_SUPPORTED;
}

ofsn_status_t getSize(PalTerminalSize* outSize) noexcept {
  if (outSize != nullptr) *outSize = PalTerminalSize{};
  return OFSN_ERR_NOT_SUPPORTED;
}

ofsn_status_t setRawMode(bool enabled, std::int32_t* outPreviousOrCurrent) noexcept {
  (void)enabled;
  if (outPreviousOrCurrent != nullptr) *outPreviousOrCurrent = 0;
  return OFSN_ERR_NOT_SUPPORTED;
}

ofsn_status_t writeStdout(const char* text, std::uint64_t textLen, std::uint64_t* outWritten) noexcept {
  (void)text;
  (void)textLen;
  if (outWritten != nullptr) *outWritten = 0U;
  return OFSN_ERR_NOT_SUPPORTED;
}

ofsn_status_t readSecretLine(
    std::uint32_t maxBytes,
    std::uint8_t* outBuf,
    std::uint64_t outCap,
    std::uint64_t* outLen) noexcept {
  (void)maxBytes;
  (void)outBuf;
  (void)outCap;
  if (outLen != nullptr) *outLen = 0U;
  return OFSN_ERR_NOT_SUPPORTED;
}

}  // namespace ofsl::pal::terminal
