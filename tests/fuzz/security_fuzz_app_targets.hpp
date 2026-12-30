// @aiep ofsl-plan-0016-v224-app-platform-capabilities#feature/v224-wave2-six-platform-acceptance
// 应用内容与深链 Fuzz 目标头：扩展双轨安全语料回归至 21 个解析器（新增 clipboard_html 与 deeplink）。
#ifndef OPENFSN_OFSL_TESTS_FUZZ_SECURITY_FUZZ_APP_TARGETS_HPP_
#define OPENFSN_OFSL_TESTS_FUZZ_SECURITY_FUZZ_APP_TARGETS_HPP_

#include "app_deeplink_core.h"
#include "html_sanitizer.hpp"

#include <algorithm>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <string>
#include <string_view>
#include <vector>

namespace ofsl::fuzz_app {

inline constexpr std::size_t kClipboardHtmlMaxBytes = 4U * 1024U * 1024U;
inline constexpr std::size_t kDeeplinkMaxBytes = 65536U;

inline void absorbVal(std::uint64_t& d, std::uint64_t v) noexcept {
  d ^= v;
  d *= UINT64_C(1099511628211);
}

inline void absorbStatus(std::uint64_t& d, ofsn_status_t st) noexcept {
  absorbVal(d, static_cast<std::uint64_t>(static_cast<std::int64_t>(st)));
}

inline bool containsAsciiIcase(std::string_view hay, std::string_view needle) noexcept {
  if (needle.empty() || hay.size() < needle.size()) return false;
  const auto lo = [](char c) noexcept -> char {
    return (c >= 'A' && c <= 'Z') ? static_cast<char>(c + 32) : c;
  };
  for (std::size_t i = 0U; i + needle.size() <= hay.size(); ++i) {
    bool ok = true;
    for (std::size_t j = 0U; j < needle.size(); ++j) {
      if (lo(hay[i + j]) != lo(needle[j])) { ok = false; break; }
    }
    if (ok) return true;
  }
  return false;
}

// 判定输入是否匹配危险黑名单深链 Scheme（忽略前导空白/控制符与大小写）。
inline bool startsWithDangerousScheme(std::string_view raw) noexcept {
  std::size_t pos = 0U;
  while (pos < raw.size() && static_cast<unsigned char>(raw[pos]) <= 0x20U) ++pos;
  std::string head;
  head.reserve(24U);
  while (pos < raw.size() && head.size() < 24U) {
    const unsigned char c = static_cast<unsigned char>(raw[pos++]);
    if (c < 0x20U) continue;
    const char ch = (c >= 'A' && c <= 'Z') ? static_cast<char>(c + 32) : static_cast<char>(c);
    head.push_back(ch);
    if (ch == ':') break;
  }
  static constexpr std::string_view kDenied[] = {
      "javascript:", "vbscript:", "data:", "file:", "blob:", "about:",
      "ms-msdt:", "search-ms:", "shell:", "cmd:", "powershell:",
  };
  for (const std::string_view bad : kDenied) {
    if (head == bad) return true;
  }
  return false;
}

// 20. 剪贴板 HTML 净化解析器（SEC-09）：复用 Layer 0 ofsl::html_sanitizer::sanitize_html，强制 4 MiB 上限与严格幂等。
inline bool runClipboardHtmlSample(
    const std::vector<std::uint8_t>& in,
    bool over,
    std::uint64_t& d) {
  if (in.size() > kClipboardHtmlMaxBytes) {
    absorbVal(d, 0xDEAD0020ULL);
    return true;
  }
  ofsl::html_sanitizer::SanitizeConfig cfg{};
  cfg.allow_links = true;
  cfg.allow_images = false;
  cfg.allow_tables = true;
  cfg.allow_formatting = true;
  cfg.max_output_bytes = kClipboardHtmlMaxBytes;

  const char* raw = reinterpret_cast<const char*>(in.data());
  std::size_t outLen = 0U;
  ofsl::html_sanitizer::SanitizeStats stats{};
  std::string out1(std::min<std::size_t>(std::max<std::size_t>(in.size() * 2U + 256U, 4096U), kClipboardHtmlMaxBytes), '\0');
  ofsn_status_t st = ofsl::html_sanitizer::sanitize_html(
      raw, in.size(), cfg, out1.data(), out1.size(), &outLen, &stats);
  if (st == OFSN_ERR_BUFFER_TOO_SMALL && outLen > 0U && outLen <= kClipboardHtmlMaxBytes) {
    out1.resize(outLen);
    st = ofsl::html_sanitizer::sanitize_html(raw, in.size(), cfg, out1.data(), out1.size(), &outLen, &stats);
  }
  absorbStatus(d, st);
  absorbVal(d, outLen);
  absorbVal(d, stats.violation_flags);
  if (over && st == OFSN_OK) {
    std::fprintf(stderr, "CLIPBOARD_HTML_OVERSIZE_NOT_REJECTED len=%llu\n",
        static_cast<unsigned long long>(in.size()));
    return false;
  }
  if (st == OFSN_OK) {
    if (outLen > kClipboardHtmlMaxBytes || outLen > out1.size()) {
      std::fprintf(stderr, "CLIPBOARD_HTML_OUTPUT_EXCEEDS_LIMIT outLen=%llu\n",
          static_cast<unsigned long long>(outLen));
      return false;
    }
    out1.resize(outLen);
    // 强断言幂等性：sanitize(sanitize(x)) == sanitize(x)。
    std::string out2(std::min<std::size_t>(std::max<std::size_t>(out1.size() * 2U + 256U, 4096U), kClipboardHtmlMaxBytes), '\0');
    std::size_t outLen2 = 0U;
    ofsl::html_sanitizer::SanitizeStats stats2{};
    ofsn_status_t st2 = ofsl::html_sanitizer::sanitize_html(
        out1.data(), out1.size(), cfg, out2.data(), out2.size(), &outLen2, &stats2);
    if (st2 == OFSN_ERR_BUFFER_TOO_SMALL && outLen2 > 0U && outLen2 <= kClipboardHtmlMaxBytes) {
      out2.resize(outLen2);
      st2 = ofsl::html_sanitizer::sanitize_html(
          out1.data(), out1.size(), cfg, out2.data(), out2.size(), &outLen2, &stats2);
    }
    absorbStatus(d, st2);
    if (st2 != OFSN_OK || outLen2 != out1.size() || std::memcmp(out2.data(), out1.data(), outLen2) != 0) {
      std::fprintf(stderr, "CLIPBOARD_HTML_NOT_IDEMPOTENT st2=%d len1=%llu len2=%llu\n",
          static_cast<int>(st2), static_cast<unsigned long long>(out1.size()),
          static_cast<unsigned long long>(outLen2));
      return false;
    }
    if (containsAsciiIcase(out1, "<script") || containsAsciiIcase(out1, "javascript:")
        || containsAsciiIcase(out1, "vbscript:")) {
      std::fprintf(stderr, "CLIPBOARD_HTML_UNSAFE_RESIDUAL_DETECTED\n");
      return false;
    }
  }
  return true;
}

// 21. 应用深链白名单校验解析器（SEC-29）：调用 ofsl::app_deeplink::validateUri，强制 64 KiB 上限与黑名单 Scheme 拒止。
inline bool runDeeplinkSample(
    const std::vector<std::uint8_t>& in,
    bool over,
    std::uint64_t& d) {
  const char* raw = reinterpret_cast<const char*>(in.data());
  std::vector<std::uint8_t> outBuf(8192U);
  std::uint64_t outLen = 0U;
  ofsn_status_t st = ofsl::app_deeplink::validateUri(
      raw, static_cast<std::uint64_t>(in.size()), nullptr, 0U, outBuf.data(), outBuf.size(), &outLen);
  if (st == OFSN_ERR_BUFFER_TOO_SMALL && outLen > 0U && outLen <= 131072U) {
    outBuf.resize(static_cast<std::size_t>(outLen));
    st = ofsl::app_deeplink::validateUri(
        raw, static_cast<std::uint64_t>(in.size()), nullptr, 0U, outBuf.data(), outBuf.size(), &outLen);
  }
  absorbStatus(d, st);
  absorbVal(d, outLen);

  const std::string_view outJson = (st == OFSN_OK && outLen <= outBuf.size())
      ? std::string_view(reinterpret_cast<const char*>(outBuf.data()), static_cast<std::size_t>(outLen))
      : std::string_view{};
  const bool markedValid = (st == OFSN_OK && outJson.find("\"valid\":true") != std::string_view::npos);

  if (over && (in.size() <= kDeeplinkMaxBytes || markedValid)) {
    std::fprintf(stderr, "DEEPLINK_OVERSIZE_NOT_REJECTED len=%llu st=%d\n",
        static_cast<unsigned long long>(in.size()), static_cast<int>(st));
    return false;
  }
  const std::string_view inView(raw, in.size());
  if (startsWithDangerousScheme(inView) && markedValid) {
    std::fprintf(stderr, "DEEPLINK_DANGEROUS_SCHEME_NOT_REJECTED\n");
    return false;
  }
  return true;
}

inline bool buildSyntheticOversizeApp(
    std::string_view parser,
    std::size_t size,
    std::vector<std::uint8_t>& out) {
  if (parser == "clipboard_html") {
    const std::size_t total = std::max<std::size_t>(size, kClipboardHtmlMaxBytes) + 1U;
    out.assign(total, 'a');
    static constexpr char kPrefix[] = "<div><script>alert(1)</script><p>";
    std::memcpy(out.data(), kPrefix, sizeof(kPrefix) - 1U);
    return true;
  }
  if (parser == "deeplink") {
    const std::size_t total = std::max<std::size_t>(size, kDeeplinkMaxBytes) + 1U;
    out.assign(total, 'a');
    static constexpr char kPrefix[] = "https://example.com/open?payload=";
    std::memcpy(out.data(), kPrefix, sizeof(kPrefix) - 1U);
    return true;
  }
  return false;
}

}  // namespace ofsl::fuzz_app

#endif  // OPENFSN_OFSL_TESTS_FUZZ_SECURITY_FUZZ_APP_TARGETS_HPP_
