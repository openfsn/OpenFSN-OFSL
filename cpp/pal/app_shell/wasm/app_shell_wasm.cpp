// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2d-platform-split-and-6d
// WASM app_shell PAL 兜底实现：浏览器异步剪贴板/通知由 Core 交给 @openfsn/ofsl-runtime 桥接，外部 URI 统一返回 -5。

#include "../app_shell_provider.hpp"

namespace ofsl::app_shell::pal {

ofsn_status_t readPlatformClipboardText(
    bool* outHasText,
    char*,
    std::size_t,
    std::size_t* outLen) noexcept {
  if (outHasText != nullptr) *outHasText = false;
  if (outLen != nullptr) *outLen = 0;
  return OFSN_ERR_NOT_SUPPORTED;
}

ofsn_status_t writePlatformClipboardText(
    const char*,
    std::size_t) noexcept {
  return OFSN_ERR_NOT_SUPPORTED;
}

ofsn_status_t readPlatformClipboardBytes(
    bool* outHasData,
    std::uint8_t*,
    std::size_t,
    std::size_t* outLen) noexcept {
  if (outHasData != nullptr) *outHasData = false;
  if (outLen != nullptr) *outLen = 0;
  return OFSN_ERR_NOT_SUPPORTED;
}

ofsn_status_t writePlatformClipboardBytes(
    const std::uint8_t*,
    std::size_t) noexcept {
  return OFSN_ERR_NOT_SUPPORTED;
}

ofsn_status_t sendPlatformNotification(
    const char*,
    std::size_t,
    const char*,
    std::size_t,
    const char*,
    std::size_t,
    const char*,
    std::size_t,
    bool,
    std::int32_t* outSource,
    bool* outDelivered,
    char*,
    std::size_t,
    std::size_t* outIdLen) noexcept {
  if (outSource != nullptr) *outSource = static_cast<std::int32_t>(AppShellSource::WEB);
  if (outDelivered != nullptr) *outDelivered = false;
  if (outIdLen != nullptr) *outIdLen = 0;
  return OFSN_ERR_NOT_SUPPORTED;
}

ofsn_status_t openPlatformShellUri(
    const char*,
    std::size_t) noexcept {
  return OFSN_ERR_NOT_SUPPORTED;
}

bool isPlatformForegroundFocused() noexcept {
  return false;
}

ofsn_status_t listPlatformClipboardFormats(
    bool* outHasText, bool* outHasHtml, bool* outHasBytes,
    bool* outHasImagePng, bool* outHasUriList, bool* outHasOther) noexcept {
  if (outHasText) *outHasText = false;
  if (outHasHtml) *outHasHtml = false;
  if (outHasBytes) *outHasBytes = false;
  if (outHasImagePng) *outHasImagePng = false;
  if (outHasUriList) *outHasUriList = false;
  if (outHasOther) *outHasOther = false;
  return OFSN_ERR_NOT_SUPPORTED;
}

ofsn_status_t writePlatformClipboardHtml(
    const char*, std::size_t, const char*, std::size_t, bool, bool* outWrotePlainTextFallback) noexcept {
  if (outWrotePlainTextFallback != nullptr) *outWrotePlainTextFallback = false;
  return OFSN_ERR_NOT_SUPPORTED;
}

ofsn_status_t readPlatformClipboardHtml(
    bool* outHasHtml, char*, std::size_t, std::size_t* outHtmlLen,
    bool* outHasPlainText, char*, std::size_t, std::size_t* outPlainLen,
    std::int32_t* outSource) noexcept {
  if (outHasHtml) *outHasHtml = false;
  if (outHtmlLen) *outHtmlLen = 0U;
  if (outHasPlainText) *outHasPlainText = false;
  if (outPlainLen) *outPlainLen = 0U;
  if (outSource) *outSource = static_cast<std::int32_t>(AppShellSource::WEB);
  return OFSN_ERR_NOT_SUPPORTED;
}

}  // namespace ofsl::app_shell::pal
