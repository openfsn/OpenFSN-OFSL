#ifndef OPENFSN_OFSL_CPP_PAL_APP_SHELL_APP_SHELL_PROVIDER_HPP_
#define OPENFSN_OFSL_CPP_PAL_APP_SHELL_APP_SHELL_PROVIDER_HPP_

// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2d-platform-split-and-6d
// app_shell 剪贴板、系统通知与受控外部 URI 唤起 PAL 统一抽象接口（零 STL 依赖）。

#include "../../runtime/ofsn_status.h"

#include <cstddef>
#include <cstdint>

namespace ofsl::app_shell::pal {

enum class AppShellSource : std::int32_t {
  WINDOWS = 1,
  LINUX = 2,
  MACOS = 3,
  IOS = 4,
  ANDROID = 5,
  WEB = 6,
  UNKNOWN = 7,
};

// 剪贴板 PAL：读写 UTF-8 文本与二进制字节（硬上限 4 MiB 由 Core 与 PAL 共同守卫）。
ofsn_status_t readPlatformClipboardText(
    bool* outHasText,
    char* outBuf,
    std::size_t outCap,
    std::size_t* outLen) noexcept;

ofsn_status_t writePlatformClipboardText(
    const char* text,
    std::size_t textLen) noexcept;

ofsn_status_t readPlatformClipboardBytes(
    bool* outHasData,
    std::uint8_t* outBuf,
    std::size_t outCap,
    std::size_t* outLen) noexcept;

ofsn_status_t writePlatformClipboardBytes(
    const std::uint8_t* data,
    std::size_t dataLen) noexcept;

// 系统通知 PAL（title <= 256B, body <= 4 KiB）。
ofsn_status_t sendPlatformNotification(
    const char* title,
    std::size_t titleLen,
    const char* body,
    std::size_t bodyLen,
    const char* subtitle,
    std::size_t subtitleLen,
    const char* tag,
    std::size_t tagLen,
    bool silent,
    std::int32_t* outSource,
    bool* outDelivered,
    char* outIdBuf,
    std::size_t outIdCap,
    std::size_t* outIdLen) noexcept;

// 受控外部 URI 唤起 PAL（Core 已完成 scheme 白名单、去控制字符与 managed_r1 校验）。
ofsn_status_t openPlatformShellUri(
    const char* uri,
    std::size_t uriLen) noexcept;

// 前台焦点探测 PAL：核验当前进程是否持有前台窗口焦点，阻断后台静默富剪贴板读写。
bool isPlatformForegroundFocused() noexcept;

// 剪贴板可用格式枚举 PAL。
ofsn_status_t listPlatformClipboardFormats(
    bool* outHasText,
    bool* outHasHtml,
    bool* outHasBytes,
    bool* outHasImagePng,
    bool* outHasUriList,
    bool* outHasOther) noexcept;

// 富剪贴板 HTML 写入 PAL（仅接收经 Layer 0 白名单净化后的安全 HTML 及可选纯文本回退，并如实回传是否实际写入纯文本回退）。
ofsn_status_t writePlatformClipboardHtml(
    const char* sanitizedHtml,
    std::size_t htmlLen,
    const char* plainText,
    std::size_t plainTextLen,
    bool hasPlainText,
    bool* outWrotePlainTextFallback) noexcept;

// 富剪贴板 HTML 读取 PAL（两阶段探测：读取原生 HTML 与纯文本回退，由 Core 层强制再次净化）。
ofsn_status_t readPlatformClipboardHtml(
    bool* outHasHtml,
    char* outHtmlBuf,
    std::size_t outHtmlCap,
    std::size_t* outHtmlLen,
    bool* outHasPlainText,
    char* outPlainBuf,
    std::size_t outPlainCap,
    std::size_t* outPlainLen,
    std::int32_t* outSource) noexcept;

}  // namespace ofsl::app_shell::pal

#endif  // OPENFSN_OFSL_CPP_PAL_APP_SHELL_APP_SHELL_PROVIDER_HPP_
