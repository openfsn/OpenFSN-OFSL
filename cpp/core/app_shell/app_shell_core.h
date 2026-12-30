// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2d-platform-split-and-6d
#ifndef OPENFSN_OFSL_CPP_CORE_APP_SHELL_APP_SHELL_CORE_H_
#define OPENFSN_OFSL_CPP_CORE_APP_SHELL_APP_SHELL_CORE_H_

// WHY：生成器固定从该稳定路径接入 app_shell Core（零 STL、零异常）。
#include "../ofstd/ofstd_canonical_json.h"
#include "../ofstd/ofstd_storage.h"
#include "../../runtime/ofsn_context_internal.hpp"
#include "../../runtime/ofsn_deferred_completion.hpp"
#include "../../runtime/ofsn_status.h"

#include <cstdint>

namespace ofsl::app_shell {

enum class Source : std::int32_t {
  WINDOWS = 1,
  LINUX = 2,
  MACOS = 3,
  IOS = 4,
  ANDROID = 5,
  WEB = 6,
  UNKNOWN = 7,
};

// 剪贴板数据格式类别枚举（与 app_shell.ofsl.ts 冻结值一一对应）。
enum class ClipboardFormatKind : std::int32_t {
  PLAIN_TEXT = 1,
  HTML = 2,
  BYTES = 3,
  IMAGE_PNG = 4,
  URI_LIST = 5,
  OTHER = 6,
};

// 当前剪贴板可用格式摘要。
struct ClipboardFormatsResult final {
  ofsl::ofstd::ValueStorage<ClipboardFormatKind> formats;
  ofsl::ofstd::ValueStorage<ofsl::ofstd::TextStorage> mimeTypes;
  bool hasText = false;
  bool hasHtml = false;
  bool hasBytes = false;
};

// 富剪贴板 HTML 读写安全选项。
struct ClipboardHtmlOptions final {
  ofsl::ofstd::Optional<std::uint32_t> maxBytes;
  ofsl::ofstd::Optional<bool> requireForegroundFocus;
  ofsl::ofstd::Optional<bool> stripExternalImages;
};

// 富剪贴板 HTML 净化写入结果。
struct ClipboardHtmlWriteResult final {
  std::uint32_t writtenBytes = 0U;
  bool sanitized = false;
  std::uint32_t strippedNodes = 0U;
  bool wrotePlainTextFallback = false;
};

// 富剪贴板 HTML 净化读取结果。
struct ClipboardHtmlReadResult final {
  ofsl::ofstd::Optional<ofsl::ofstd::TextStorage> html;
  ofsl::ofstd::Optional<ofsl::ofstd::TextStorage> plainTextFallback;
  bool sanitized = false;
  std::uint32_t strippedNodes = 0U;
  Source source = Source::UNKNOWN;
};

struct NotificationOptions final {
  ofsl::ofstd::CanonicalJsonValue subtitle;
  ofsl::ofstd::CanonicalJsonValue tag;
  ofsl::ofstd::CanonicalJsonValue silent;
};

struct NotificationSendResult final {
  bool delivered = false;
  Source source = Source::UNKNOWN;
  ofsl::ofstd::CanonicalJsonValue notificationId;
};

ofsn_status_t clipboardReadText(
    ofsl::runtime::DeferredCoreInvocation* invocation) noexcept;

ofsn_status_t clipboardWriteText(
    ofsl::runtime::DeferredCoreInvocation* invocation) noexcept;

ofsn_status_t clipboardReadBytes(
    ofsl::runtime::DeferredCoreInvocation* invocation) noexcept;

ofsn_status_t clipboardWriteBytes(
    ofsl::runtime::DeferredCoreInvocation* invocation) noexcept;

ofsn_status_t clipboardListFormats(
    const ofsn_context_t* context,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

ofsn_status_t clipboardWriteHtml(
    const ofsn_context_t* context,
    const char* html,
    std::uint64_t html_len,
    const std::uint8_t* plain_text_fallback,
    std::uint64_t plain_text_fallback_len,
    const std::uint8_t* options,
    std::uint64_t options_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

ofsn_status_t clipboardReadHtml(
    const ofsn_context_t* context,
    const std::uint8_t* options,
    std::uint64_t options_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

ofsn_status_t notificationSend(
    ofsl::runtime::DeferredCoreInvocation* invocation) noexcept;

ofsn_status_t shellOpenUri(
    const ofsn_context_t* auth,
    const char* uri,
    std::uint64_t uri_len) noexcept;

}  // namespace ofsl::app_shell

#endif  // OPENFSN_OFSL_CPP_CORE_APP_SHELL_APP_SHELL_CORE_H_
