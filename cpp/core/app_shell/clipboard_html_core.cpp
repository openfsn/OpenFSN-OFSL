// @aiep ofsl-plan-0016-v224-app-platform-capabilities#feature/v224-wave1b-app-content-bridge
// app_shell 富剪贴板 HTML 双向白名单净化读写、前台焦点门槛（FOCUS_REQUIRED）与格式枚举 Core 实现（零未授权 STL、零异常）。
#include "app_shell_core.h"

#include "html_sanitizer.hpp"
#include "../ofstd/ofstd_canonical_json_try.h"
#include "../../c_api/ofsn_app_shell.h"
#include "../../pal/app_shell/app_shell_provider.hpp"
#include "../../runtime/ofsn_exception_status.h"
#include "../../runtime/ofsn_status.h"
#include "../../runtime/ofsn_utf8.h"

#include <cstddef>
#include <cstdint>
#include <cstring>
#include <utility>

namespace ofsl::app_shell {
namespace {

using ofsl::ofstd::ByteStorage;
using ofsl::ofstd::CanonicalJsonValue;
using ofsl::ofstd::JsonBudget;
using ofsl::ofstd::TextStorage;

constexpr std::uint64_t kHardMaxClipboardHtmlBytes = 4ULL * 1024ULL * 1024ULL;
constexpr std::size_t kMaxOptionsJsonBytes = 8192U;

constexpr const char kPermClipboardRead[] = "app_shell.clipboard.read";
constexpr std::uint64_t kPermClipboardReadLen = 24ULL;
constexpr const char kPermClipboardWrite[] = "app_shell.clipboard.write";
constexpr std::uint64_t kPermClipboardWriteLen = 25ULL;
// 受信任宿主显式授予 context 的后台剪贴板特权标志，不可通过不可信 JSON 入参伪造。
constexpr const char kPermClipboardBackground[] = "app_shell.clipboard.background_access";
constexpr std::uint64_t kPermClipboardBackgroundLen = 37ULL;

struct ParsedClipboardHtmlOptions final {
  std::uint32_t maxBytes = static_cast<std::uint32_t>(kHardMaxClipboardHtmlBytes);
  bool explicitRequireForegroundFocus = false;
  bool stripExternalImages = true;
};

bool hasTrustedBackgroundClipboardPrivilege(const ofsn_context_t* context) noexcept {
  if (context == nullptr) return false;
  std::int32_t allowed = 0;
  const ofsn_status_t st = ofsn_context_has_permission(
      context, kPermClipboardBackground, kPermClipboardBackgroundLen, &allowed);
  return st == OFSN_OK && allowed != 0;
}

// 前台焦点强门禁：仅当 OS 确认进程持有前台焦点，或受信任宿主显式授予 context 后台特权（且未显式收紧前台要求）时放行；
// 普通调用方即便传入 requireForegroundFocus=false 也一律返回 FOCUS_REQUIRED。
bool isForegroundFocusSatisfied(
    const ofsn_context_t* context,
    const ParsedClipboardHtmlOptions& opts) noexcept {
  if (pal::isPlatformForegroundFocused()) return true;
  if (opts.explicitRequireForegroundFocus) return false;
  return hasTrustedBackgroundClipboardPrivilege(context);
}

ofsn_status_t verifyPermission(
    const ofsn_context_t* context,
    const char* scope,
    std::uint64_t scopeLen) noexcept {
  if (context == nullptr) return OFSN_ERR_PERMISSION_DENIED;
  const ofsn_status_t routeStatus = ofsn_context_check_authorization_route_v1(
      context, OFSN_AUTHORIZATION_ROUTE_LEGACY_LITERAL);
  if (routeStatus != OFSN_OK) return routeStatus;
  std::int32_t allowed = 0;
  const ofsn_status_t permStatus = ofsn_context_has_permission(context, scope, scopeLen, &allowed);
  if (permStatus != OFSN_OK) return permStatus;
  return allowed != 0 ? OFSN_OK : OFSN_ERR_PERMISSION_DENIED;
}

ofsn_status_t copyBytesOut(
    const char* data,
    std::size_t len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  if (out_len == nullptr || (out_buf == nullptr && out_cap != 0ULL)) {
    return OFSN_ERR_NULL_PTR;
  }
  *out_len = static_cast<std::uint64_t>(len);
  if (out_buf == nullptr && out_cap == 0ULL) return OFSN_OK;
  if (out_cap < static_cast<std::uint64_t>(len)) return OFSN_ERR_BUFFER_TOO_SMALL;
  if (len > 0U) std::memcpy(out_buf, data, len);
  return OFSN_OK;
}

ofsn_status_t decodeHtmlOptions(
    const std::uint8_t* options,
    std::uint64_t optionsLen,
    ParsedClipboardHtmlOptions* out) noexcept {
  if (out == nullptr) return OFSN_ERR_NULL_PTR;
  *out = ParsedClipboardHtmlOptions{};
  if (optionsLen == 0ULL) return OFSN_OK;
  if (options == nullptr) return OFSN_ERR_NULL_PTR;
  if (optionsLen == 4ULL && std::memcmp(options, "null", 4U) == 0) return OFSN_OK;
  if (optionsLen > kMaxOptionsJsonBytes) return OFSN_ERR_INVALID_ARG;

  ofsn_status_t innerSt = OFSN_OK;
  const ofsn_status_t exSt = ofsl::runtime::invokeWithExceptionStatus([&] {
    ByteStorage raw;
    raw.assign(options, options + static_cast<std::size_t>(optionsLen));
    CanonicalJsonValue obj;
    if (!ofsl::ofstd::tryDecodeCanonicalJsonObject(
            raw, obj, JsonBudget{kMaxOptionsJsonBytes, kMaxOptionsJsonBytes, 16U, 512U})) {
      innerSt = OFSN_ERR_INVALID_ARG;
      return;
    }

    // 严格拒绝任何未知配置键，防止调用方误配导致安全策略静默降级。
    for (const auto& member : obj.members) {
      const auto& key = member.first;
      if (key != "maxBytes" && key != "requireForegroundFocus" && key != "stripExternalImages") {
        innerSt = OFSN_ERR_INVALID_ARG;
        return;
      }
    }

    const auto* maxBytesVal = obj.findMember("maxBytes");
    if (maxBytesVal != nullptr && maxBytesVal->kind != CanonicalJsonValue::Kind::null_value) {
      if (maxBytesVal->kind != CanonicalJsonValue::Kind::unsigned_integer ||
          maxBytesVal->unsignedValue == 0ULL ||
          maxBytesVal->unsignedValue > kHardMaxClipboardHtmlBytes) {
        innerSt = OFSN_ERR_INVALID_ARG;
        return;
      }
      out->maxBytes = static_cast<std::uint32_t>(maxBytesVal->unsignedValue);
    }

    const auto* focusVal = obj.findMember("requireForegroundFocus");
    if (focusVal != nullptr && focusVal->kind != CanonicalJsonValue::Kind::null_value) {
      if (focusVal->kind != CanonicalJsonValue::Kind::boolean) {
        innerSt = OFSN_ERR_INVALID_ARG;
        return;
      }
      // 入参仅可显式收紧前台要求，绝不允许普通调用方以 false 绕过前台焦点门禁。
      out->explicitRequireForegroundFocus = focusVal->booleanValue;
    }

    const auto* imgVal = obj.findMember("stripExternalImages");
    if (imgVal != nullptr && imgVal->kind != CanonicalJsonValue::Kind::null_value) {
      if (imgVal->kind != CanonicalJsonValue::Kind::boolean) {
        innerSt = OFSN_ERR_INVALID_ARG;
        return;
      }
      out->stripExternalImages = imgVal->booleanValue;
    }
  });
  return exSt != OFSN_OK ? exSt : innerSt;
}

ofsn_status_t decodeOptionalPlainTextFallback(
    const std::uint8_t* raw,
    std::uint64_t rawLen,
    std::uint64_t maxBytes,
    bool* outPresent,
    TextStorage* outText) noexcept {
  if (outPresent == nullptr || outText == nullptr) return OFSN_ERR_NULL_PTR;
  *outPresent = false;
  outText->clear();
  if (rawLen == 0ULL) return OFSN_OK;
  if (raw == nullptr) return OFSN_ERR_NULL_PTR;
  if (rawLen == 4ULL && std::memcmp(raw, "null", 4U) == 0) return OFSN_OK;
  if (rawLen > kHardMaxClipboardHtmlBytes * 2ULL) return OFSN_APP_SHELL_ERR_PAYLOAD_TOO_LARGE;

  ofsn_status_t innerSt = OFSN_OK;
  const ofsn_status_t exSt = ofsl::runtime::invokeWithExceptionStatus([&] {
    ByteStorage carrier;
    carrier.assign(raw, raw + static_cast<std::size_t>(rawLen));
    const JsonBudget budget{kHardMaxClipboardHtmlBytes * 2ULL, kHardMaxClipboardHtmlBytes * 2ULL, 8U, 64U};
    const CanonicalJsonValue decoded = ofsl::ofstd::decodeCanonicalJsonValue(
        carrier, ofsl::ofstd::kCanonicalJsonStringDescriptor, budget);
    if (decoded.kind != CanonicalJsonValue::Kind::string) {
      innerSt = OFSN_ERR_INVALID_ARG;
      return;
    }
    if (decoded.stringValue.size() > maxBytes) {
      innerSt = OFSN_APP_SHELL_ERR_PAYLOAD_TOO_LARGE;
      return;
    }
    outText->assign(decoded.stringValue.data(), decoded.stringValue.size());
    *outPresent = true;
  });
  return exSt != OFSN_OK ? exSt : innerSt;
}

ofsn_status_t sanitizeHtmlIntoText(
    const char* input,
    std::size_t inputLen,
    const ParsedClipboardHtmlOptions& opts,
    TextStorage* outSanitized,
    std::uint32_t* outStrippedNodes) noexcept {
  if (outSanitized == nullptr || outStrippedNodes == nullptr) return OFSN_ERR_NULL_PTR;
  outSanitized->clear();
  *outStrippedNodes = 0U;

  ofsl::html_sanitizer::SanitizeConfig cfg{};
  cfg.allow_links = true;
  cfg.allow_images = !opts.stripExternalImages;
  cfg.allow_tables = true;
  cfg.allow_formatting = true;
  cfg.max_depth = ofsl::html_sanitizer::kHardMaxDepth;
  cfg.max_nodes = ofsl::html_sanitizer::kHardMaxNodes;
  cfg.max_output_bytes = static_cast<std::uint64_t>(opts.maxBytes);

  struct SinkCtx final {
    TextStorage* dst = nullptr;
    bool failed = false;
  };
  SinkCtx sinkCtx{outSanitized, false};
  const auto sinkFn = [](const char* data, std::size_t len, void* ctxPtr) noexcept -> bool {
    auto* ctx = static_cast<SinkCtx*>(ctxPtr);
    const ofsn_status_t cpSt = ofsl::runtime::invokeWithExceptionStatus([&] {
      if (len > 0U && data != nullptr) {
        ctx->dst->assign(data, len);
      } else {
        ctx->dst->clear();
      }
    });
    if (cpSt != OFSN_OK) {
      ctx->failed = true;
      return false;
    }
    return true;
  };

  ofsl::html_sanitizer::SanitizeStats stats{};
  const ofsn_status_t st = ofsl::html_sanitizer::sanitize_html_sink(
      input, inputLen, cfg, sinkFn, &sinkCtx, &stats);
  if (st != OFSN_OK) {
    if (sinkCtx.failed) return OFSN_ERR_RESOURCE_EXHAUSTED;
    if ((stats.violation_flags & ofsl::html_sanitizer::kViolationInputLimitExceeded) != 0U ||
        st == OFSN_ERR_RESOURCE_EXHAUSTED) {
      return OFSN_APP_SHELL_ERR_PAYLOAD_TOO_LARGE;
    }
    return st;
  }
  const std::uint64_t stripped =
      static_cast<std::uint64_t>(stats.removed_tag_count) +
      static_cast<std::uint64_t>(stats.removed_attribute_count);
  *outStrippedNodes = stripped > 0xFFFFFFFFULL ? 0xFFFFFFFFU : static_cast<std::uint32_t>(stripped);
  return OFSN_OK;
}

}  // namespace

ofsn_status_t clipboardListFormats(
    const ofsn_context_t* context,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  if (out_len == nullptr || (out_buf == nullptr && out_cap != 0ULL)) return OFSN_ERR_NULL_PTR;
  const ofsn_status_t authSt = verifyPermission(context, kPermClipboardRead, kPermClipboardReadLen);
  if (authSt != OFSN_OK) { *out_len = 0ULL; return authSt; }

  bool hasText = false;
  bool hasHtml = false;
  bool hasBytes = false;
  bool hasImagePng = false;
  bool hasUriList = false;
  bool hasOther = false;
  const ofsn_status_t palSt = pal::listPlatformClipboardFormats(
      &hasText, &hasHtml, &hasBytes, &hasImagePng, &hasUriList, &hasOther);
  if (palSt != OFSN_OK) { *out_len = 0ULL; return palSt; }

  ofsn_status_t innerSt = OFSN_OK;
  const ofsn_status_t exSt = ofsl::runtime::invokeWithExceptionStatus([&] {
    CanonicalJsonValue formats = CanonicalJsonValue::emptyArray();
    CanonicalJsonValue mimes = CanonicalJsonValue::emptyArray();
    if (hasText) {
      formats.pushElement(CanonicalJsonValue::signedInteger(OFSN_APP_SHELL_CLIPBOARD_FORMAT_KIND_PLAIN_TEXT));
      mimes.pushElement(CanonicalJsonValue::text("text/plain"));
    }
    if (hasHtml) {
      formats.pushElement(CanonicalJsonValue::signedInteger(OFSN_APP_SHELL_CLIPBOARD_FORMAT_KIND_HTML));
      mimes.pushElement(CanonicalJsonValue::text("text/html"));
    }
    if (hasBytes) {
      formats.pushElement(CanonicalJsonValue::signedInteger(OFSN_APP_SHELL_CLIPBOARD_FORMAT_KIND_BYTES));
      mimes.pushElement(CanonicalJsonValue::text("application/vnd.openfsn.ofsl.bytes"));
    }
    if (hasImagePng) {
      formats.pushElement(CanonicalJsonValue::signedInteger(OFSN_APP_SHELL_CLIPBOARD_FORMAT_KIND_IMAGE_PNG));
      mimes.pushElement(CanonicalJsonValue::text("image/png"));
    }
    if (hasUriList) {
      formats.pushElement(CanonicalJsonValue::signedInteger(OFSN_APP_SHELL_CLIPBOARD_FORMAT_KIND_URI_LIST));
      mimes.pushElement(CanonicalJsonValue::text("text/uri-list"));
    }
    if (hasOther) {
      formats.pushElement(CanonicalJsonValue::signedInteger(OFSN_APP_SHELL_CLIPBOARD_FORMAT_KIND_OTHER));
      mimes.pushElement(CanonicalJsonValue::text("application/octet-stream"));
    }

    CanonicalJsonValue result = CanonicalJsonValue::emptyObject();
    result.setMember("formats", std::move(formats));
    result.setMember("hasBytes", CanonicalJsonValue::boolean(hasBytes));
    result.setMember("hasHtml", CanonicalJsonValue::boolean(hasHtml));
    result.setMember("hasText", CanonicalJsonValue::boolean(hasText));
    result.setMember("mimeTypes", std::move(mimes));

    TextStorage encoded;
    if (!ofsl::ofstd::tryEncodeCanonicalJsonText(result, encoded)) {
      innerSt = OFSN_ERR_RESOURCE_EXHAUSTED;
      return;
    }
    innerSt = copyBytesOut(encoded.data(), encoded.size(), out_buf, out_cap, out_len);
  });
  return exSt != OFSN_OK ? exSt : innerSt;
}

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
    std::uint64_t* out_len) noexcept {
  if (out_len == nullptr || (out_buf == nullptr && out_cap != 0ULL)) return OFSN_ERR_NULL_PTR;
  if (html == nullptr && html_len != 0ULL) { *out_len = 0ULL; return OFSN_ERR_NULL_PTR; }
  if (plain_text_fallback == nullptr && plain_text_fallback_len != 0ULL) { *out_len = 0ULL; return OFSN_ERR_NULL_PTR; }
  if (options == nullptr && options_len != 0ULL) { *out_len = 0ULL; return OFSN_ERR_NULL_PTR; }

  const ofsn_status_t authSt = verifyPermission(context, kPermClipboardWrite, kPermClipboardWriteLen);
  if (authSt != OFSN_OK) { *out_len = 0ULL; return authSt; }

  ParsedClipboardHtmlOptions opts{};
  const ofsn_status_t optSt = decodeHtmlOptions(options, options_len, &opts);
  if (optSt != OFSN_OK) { *out_len = 0ULL; return optSt; }

  if (html_len > static_cast<std::uint64_t>(opts.maxBytes)) {
    *out_len = 0ULL;
    return OFSN_APP_SHELL_ERR_PAYLOAD_TOO_LARGE;
  }
  if (!ofsl::runtime::is_valid_utf8(
          reinterpret_cast<const std::uint8_t*>(html), static_cast<std::size_t>(html_len))) {
    *out_len = 0ULL;
    return OFSN_ERR_INVALID_ARG;
  }

  bool hasPlainText = false;
  TextStorage plainText;
  const ofsn_status_t ptSt = decodeOptionalPlainTextFallback(
      plain_text_fallback, plain_text_fallback_len, static_cast<std::uint64_t>(opts.maxBytes),
      &hasPlainText, &plainText);
  if (ptSt != OFSN_OK) { *out_len = 0ULL; return ptSt; }

  // 前台焦点硬门槛：后台静默写入直接阻断，防范剪贴板投毒（普通调用方不可通过入参绕过）。
  if (!isForegroundFocusSatisfied(context, opts)) {
    *out_len = 0ULL;
    return OFSN_APP_SHELL_ERR_FOCUS_REQUIRED;
  }

  TextStorage sanitizedHtml;
  std::uint32_t strippedNodes = 0U;
  const ofsn_status_t sanSt = sanitizeHtmlIntoText(
      html, static_cast<std::size_t>(html_len), opts, &sanitizedHtml, &strippedNodes);
  if (sanSt != OFSN_OK) { *out_len = 0ULL; return sanSt; }

  // 两阶段探长零副作用：按 wrotePlainTextFallback=false（长度上界，"false" 5 字节 >= "true" 4 字节）
  // 预构建结果 JSON；当输出缓冲为空或容量不足时直接返回 BUFFER_TOO_SMALL，绝不提前写入系统剪贴板。
  TextStorage probeEncoded;
  ofsn_status_t encodeSt = OFSN_OK;
  const ofsn_status_t probeExSt = ofsl::runtime::invokeWithExceptionStatus([&] {
    CanonicalJsonValue preview = CanonicalJsonValue::emptyObject();
    preview.setMember("sanitized", CanonicalJsonValue::boolean(true));
    preview.setMember("strippedNodes", CanonicalJsonValue::unsignedInteger(strippedNodes));
    preview.setMember("writtenBytes", CanonicalJsonValue::unsignedInteger(static_cast<std::uint64_t>(sanitizedHtml.size())));
    preview.setMember("wrotePlainTextFallback", CanonicalJsonValue::boolean(false));
    if (!ofsl::ofstd::tryEncodeCanonicalJsonText(preview, probeEncoded)) {
      encodeSt = OFSN_ERR_RESOURCE_EXHAUSTED;
      return;
    }
  });
  if (probeExSt != OFSN_OK) { *out_len = 0ULL; return probeExSt; }
  if (encodeSt != OFSN_OK) { *out_len = 0ULL; return encodeSt; }

  const std::uint64_t neededCap = static_cast<std::uint64_t>(probeEncoded.size());
  if (out_buf == nullptr || out_cap < neededCap) {
    *out_len = neededCap;
    return OFSN_ERR_BUFFER_TOO_SMALL;
  }

  bool wrotePlainTextFallback = false;
  const ofsn_status_t palSt = pal::writePlatformClipboardHtml(
      sanitizedHtml.data(), sanitizedHtml.size(),
      hasPlainText ? plainText.data() : nullptr,
      hasPlainText ? plainText.size() : 0U,
      hasPlainText,
      &wrotePlainTextFallback);
  if (palSt != OFSN_OK) { *out_len = 0ULL; return palSt; }

  if (!wrotePlainTextFallback) {
    if (probeEncoded.size() > 0U) {
      std::memcpy(out_buf, probeEncoded.data(), probeEncoded.size());
    }
    *out_len = neededCap;
    return OFSN_OK;
  }

  ofsn_status_t innerSt = OFSN_OK;
  const ofsn_status_t exSt = ofsl::runtime::invokeWithExceptionStatus([&] {
    CanonicalJsonValue result = CanonicalJsonValue::emptyObject();
    result.setMember("sanitized", CanonicalJsonValue::boolean(true));
    result.setMember("strippedNodes", CanonicalJsonValue::unsignedInteger(strippedNodes));
    result.setMember("writtenBytes", CanonicalJsonValue::unsignedInteger(static_cast<std::uint64_t>(sanitizedHtml.size())));
    result.setMember("wrotePlainTextFallback", CanonicalJsonValue::boolean(true));

    TextStorage encoded;
    if (!ofsl::ofstd::tryEncodeCanonicalJsonText(result, encoded)) {
      innerSt = OFSN_ERR_RESOURCE_EXHAUSTED;
      return;
    }
    innerSt = copyBytesOut(encoded.data(), encoded.size(), out_buf, out_cap, out_len);
  });
  return exSt != OFSN_OK ? exSt : innerSt;
}

ofsn_status_t clipboardReadHtml(
    const ofsn_context_t* context,
    const std::uint8_t* options,
    std::uint64_t options_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  if (out_len == nullptr || (out_buf == nullptr && out_cap != 0ULL)) return OFSN_ERR_NULL_PTR;
  if (options == nullptr && options_len != 0ULL) { *out_len = 0ULL; return OFSN_ERR_NULL_PTR; }

  const ofsn_status_t authSt = verifyPermission(context, kPermClipboardRead, kPermClipboardReadLen);
  if (authSt != OFSN_OK) { *out_len = 0ULL; return authSt; }

  ParsedClipboardHtmlOptions opts{};
  const ofsn_status_t optSt = decodeHtmlOptions(options, options_len, &opts);
  if (optSt != OFSN_OK) { *out_len = 0ULL; return optSt; }

  // 前台焦点硬门槛：后台静默读取直接阻断，防范剪贴板窃取（普通调用方不可通过入参绕过）。
  if (!isForegroundFocusSatisfied(context, opts)) {
    *out_len = 0ULL;
    return OFSN_APP_SHELL_ERR_FOCUS_REQUIRED;
  }

  ofsn_status_t innerSt = OFSN_OK;
  const ofsn_status_t exSt = ofsl::runtime::invokeWithExceptionStatus([&] {
    bool hasHtml = false;
    bool hasPlain = false;
    std::size_t htmlLen = 0U;
    std::size_t plainLen = 0U;
    std::int32_t source = static_cast<std::int32_t>(Source::UNKNOWN);

    ofsn_status_t probeSt = pal::readPlatformClipboardHtml(
        &hasHtml, nullptr, 0U, &htmlLen,
        &hasPlain, nullptr, 0U, &plainLen, &source);
    if (probeSt != OFSN_OK && probeSt != OFSN_ERR_BUFFER_TOO_SMALL) {
      innerSt = probeSt;
      return;
    }
    if ((hasHtml && htmlLen > opts.maxBytes) || (hasPlain && plainLen > opts.maxBytes)) {
      innerSt = OFSN_APP_SHELL_ERR_PAYLOAD_TOO_LARGE;
      return;
    }

    TextStorage rawHtml;
    TextStorage rawPlain;
    if (hasHtml && htmlLen > 0U) rawHtml.resize(htmlLen);
    if (hasPlain && plainLen > 0U) rawPlain.resize(plainLen);

    if ((hasHtml && htmlLen > 0U) || (hasPlain && plainLen > 0U)) {
      const ofsn_status_t readSt = pal::readPlatformClipboardHtml(
          &hasHtml,
          rawHtml.empty() ? nullptr : rawHtml.data(), rawHtml.size(), &htmlLen,
          &hasPlain,
          rawPlain.empty() ? nullptr : rawPlain.data(), rawPlain.size(), &plainLen, &source);
      if (readSt != OFSN_OK) {
        innerSt = readSt;
        return;
      }
      if (hasHtml) rawHtml.resize(htmlLen);
      if (hasPlain) rawPlain.resize(plainLen);
    }

    TextStorage sanitizedHtml;
    std::uint32_t strippedNodes = 0U;
    if (hasHtml) {
      // 双向白名单防线：读出的原生剪贴板 HTML 必须强制再经 Layer 0 ofsl_html_sanitizer 清洗。
      const ofsn_status_t sanSt = sanitizeHtmlIntoText(
          rawHtml.data(), rawHtml.size(), opts, &sanitizedHtml, &strippedNodes);
      if (sanSt != OFSN_OK) {
        innerSt = sanSt;
        return;
      }
    }

    CanonicalJsonValue result = CanonicalJsonValue::emptyObject();
    result.setMember("html", hasHtml
                                 ? CanonicalJsonValue::text(sanitizedHtml.data(), sanitizedHtml.size())
                                 : CanonicalJsonValue{});
    result.setMember("plainTextFallback", hasPlain
                                              ? CanonicalJsonValue::text(rawPlain.data(), rawPlain.size())
                                              : CanonicalJsonValue{});
    result.setMember("sanitized", CanonicalJsonValue::boolean(true));
    result.setMember("source", CanonicalJsonValue::signedInteger(source));
    result.setMember("strippedNodes", CanonicalJsonValue::unsignedInteger(strippedNodes));

    TextStorage encoded;
    if (!ofsl::ofstd::tryEncodeCanonicalJsonText(
            result, encoded,
            JsonBudget{kHardMaxClipboardHtmlBytes * 2ULL + 4096ULL,
                       kHardMaxClipboardHtmlBytes * 2ULL + 4096ULL, 16U, 1024U})) {
      innerSt = OFSN_APP_SHELL_ERR_PAYLOAD_TOO_LARGE;
      return;
    }
    innerSt = copyBytesOut(encoded.data(), encoded.size(), out_buf, out_cap, out_len);
  });
  return exSt != OFSN_OK ? exSt : innerSt;
}

}  // namespace ofsl::app_shell
