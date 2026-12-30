// @aiep ofsl-plan-0016-v224-app-platform-capabilities#feature/v224-wave1b-app-content-bridge
// WASM 平台深链外部打开降级（诚实返回 -5）与浏览器 location.href 安全脱敏初始深链 PAL 实现（零未授权 STL、零异常）。
#include "../app_deeplink_initial_link_common.hpp"
#include "../app_deeplink_pal.hpp"

#include <cstddef>
#include <cstdint>
#include <new>

#if defined(__EMSCRIPTEN__)
#include <emscripten/emscripten.h>

// 在浏览器环境中安全读取 globalThis.location.href 并编码为有界 UTF-8 字节序列；纯 Node 或超限返回 0/-1。
EM_JS(int, ofsl_wasm_read_initial_location_href, (char* outBuf, int outCap), {
  try {
    if (typeof globalThis === "undefined" || !globalThis.location) return 0;
    const href = globalThis.location.href;
    if (typeof href !== "string" || href.length === 0) return 0;
    if (typeof TextEncoder === "function") {
      const encoded = new TextEncoder().encode(href);
      if (encoded.length === 0 || encoded.length > outCap) return -1;
      HEAPU8.set(encoded, outBuf);
      return encoded.length;
    }
    if (typeof lengthBytesUTF8 === "function" && typeof stringToUTF8 === "function") {
      const byteLen = lengthBytesUTF8(href);
      if (byteLen <= 0 || byteLen >= outCap) return -1;
      stringToUTF8(href, outBuf, outCap);
      return byteLen;
    }
    return 0;
  } catch (_) {
    return 0;
  }
});
#endif

namespace ofsl::pal::app_deeplink {

ofsn_status_t open_external_uri(
    const char* sanitized_uri,
    std::uint64_t sanitized_uri_len) noexcept {
  static_cast<void>(sanitized_uri);
  static_cast<void>(sanitized_uri_len);
  return OFSN_ERR_NOT_SUPPORTED;
}

ofsn_status_t query_initial_link_json(
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  if (out_len == nullptr || (out_buf == nullptr && out_cap != 0ULL)) {
    return OFSN_ERR_NULL_PTR;
  }
#if defined(__EMSCRIPTEN__)
  constexpr std::size_t kReadCap = static_cast<std::size_t>(detail::kMaxInitialLinkUriBytes);
  char* hrefBuf = new (std::nothrow) char[kReadCap + 1U];
  if (hrefBuf == nullptr) {
    *out_len = 0ULL;
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  }
  const int n = ofsl_wasm_read_initial_location_href(hrefBuf, static_cast<int>(kReadCap));
  if (n > 0 && static_cast<std::size_t>(n) <= kReadCap) {
    ofsn_status_t matchStatus = OFSN_OK;
    if (detail::tryEncodeInitialLinkCandidateJson(
            hrefBuf, static_cast<std::size_t>(n), out_buf, out_cap, out_len, &matchStatus)) {
      delete[] hrefBuf;
      return matchStatus;
    }
  }
  delete[] hrefBuf;
#endif
  return detail::encodeEmptyInitialLinkJson(out_buf, out_cap, out_len);
}

}  // namespace ofsl::pal::app_deeplink
