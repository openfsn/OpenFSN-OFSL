// @aiep ofsl-plan-0016-v224-app-platform-capabilities#feature/v224-wave1b-app-content-bridge
// Windows 平台深链受控外部打开（ShellExecuteExW 禁命令行注入）与启动参数脱敏深链 PAL 实现（零未授权 STL、零异常）。
#include "../app_deeplink_initial_link_common.hpp"
#include "../app_deeplink_pal.hpp"
#include "../../../c_api/ofsn_app_deeplink.h"

#include <cstddef>
#include <cstdint>
#include <cstring>
#include <cwchar>
#include <new>

#if defined(_WIN32)
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#include <shellapi.h>
#endif

namespace ofsl::pal::app_deeplink {
namespace {

constexpr std::uint64_t kMaxUriBytes = 65536ULL;

#if defined(_WIN32)

bool isInteractiveDesktopSession() noexcept {
  HWINSTA winsta = GetProcessWindowStation();
  if (winsta == nullptr) return false;
  USEROBJECTFLAGS flags{};
  DWORD needed = 0;
  if (GetUserObjectInformationW(winsta, UOI_FLAGS, &flags, sizeof(flags), &needed) == FALSE) {
    return false;
  }
  return (flags.dwFlags & WSF_VISIBLE) != 0U;
}

bool hasUnsafeLaunchBytes(const char* uri, std::size_t len) noexcept {
  if (uri == nullptr || len == 0U) return true;
  for (std::size_t i = 0U; i < len; ++i) {
    const unsigned char c = static_cast<unsigned char>(uri[i]);
    if (c <= 0x20U || c == 0x7FU || c == '"' || c == '\\' || c == '<' || c == '>' || c == '`') {
      return true;
    }
  }
  return false;
}

#endif

}  // namespace

ofsn_status_t open_external_uri(
    const char* sanitized_uri,
    std::uint64_t sanitized_uri_len) noexcept {
  if (sanitized_uri == nullptr && sanitized_uri_len != 0ULL) return OFSN_ERR_NULL_PTR;
  if (sanitized_uri_len == 0ULL) return OFSN_APP_DEEPLINK_ERR_INVALID_URI;
  if (sanitized_uri_len > kMaxUriBytes) return OFSN_APP_DEEPLINK_ERR_URI_TOO_LONG;
#if defined(_WIN32)
  const auto len = static_cast<std::size_t>(sanitized_uri_len);
  if (hasUnsafeLaunchBytes(sanitized_uri, len)) return OFSN_APP_DEEPLINK_ERR_INVALID_URI;
  if (!isInteractiveDesktopSession()) return OFSN_APP_DEEPLINK_ERR_HEADLESS_SESSION;

  const int needed = MultiByteToWideChar(
      CP_UTF8, MB_ERR_INVALID_CHARS, sanitized_uri, static_cast<int>(len), nullptr, 0);
  if (needed <= 0) return OFSN_APP_DEEPLINK_ERR_INVALID_URI;

  wchar_t* wideBuf = new (std::nothrow) wchar_t[static_cast<std::size_t>(needed) + 1U];
  if (wideBuf == nullptr) return OFSN_ERR_RESOURCE_EXHAUSTED;
  const int written = MultiByteToWideChar(
      CP_UTF8, MB_ERR_INVALID_CHARS, sanitized_uri, static_cast<int>(len), wideBuf, needed);
  if (written != needed) {
    delete[] wideBuf;
    return OFSN_APP_DEEPLINK_ERR_INVALID_URI;
  }
  wideBuf[needed] = L'\0';

  // 严禁拼接命令参数：lpParameters 固定 nullptr，只经 lpVerb="open" 交付已净化 URI。
  SHELLEXECUTEINFOW sei{};
  sei.cbSize = sizeof(sei);
  sei.fMask = SEE_MASK_NOASYNC | SEE_MASK_FLAG_NO_UI;
  sei.lpVerb = L"open";
  sei.lpFile = wideBuf;
  sei.lpParameters = nullptr;
  sei.nShow = SW_SHOWNORMAL;

  const BOOL ok = ShellExecuteExW(&sei);
  delete[] wideBuf;
  return ok != FALSE ? OFSN_OK : OFSN_APP_DEEPLINK_ERR_OPEN_FAILED;
#else
  return OFSN_ERR_NOT_SUPPORTED;
#endif
}

ofsn_status_t query_initial_link_json(
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  if (out_len == nullptr || (out_buf == nullptr && out_cap != 0ULL)) {
    return OFSN_ERR_NULL_PTR;
  }
#if defined(_WIN32)
  const LPWSTR cmdLine = GetCommandLineW();
  if (cmdLine == nullptr || cmdLine[0] == L'\0') {
    return detail::encodeEmptyInitialLinkJson(out_buf, out_cap, out_len);
  }
  int argc = 0;
  LPWSTR* argv = CommandLineToArgvW(cmdLine, &argc);
  if (argv == nullptr) {
    return detail::encodeEmptyInitialLinkJson(out_buf, out_cap, out_len);
  }

  for (int i = 1; i < argc; ++i) {
    const wchar_t* arg = argv[i];
    if (arg == nullptr || arg[0] == L'\0') continue;
    // 有界测长：每个 UTF-16 码元至少占 1 字节 UTF-8，超过 64 KiB 上限的参数直接跳过。
    std::size_t wideLen = 0U;
    while (wideLen <= static_cast<std::size_t>(detail::kMaxInitialLinkUriBytes) &&
           arg[wideLen] != L'\0') {
      ++wideLen;
    }
    if (wideLen == 0U ||
        static_cast<std::uint64_t>(wideLen) > detail::kMaxInitialLinkUriBytes) {
      continue;
    }

    const int utf8Needed = WideCharToMultiByte(
        CP_UTF8, WC_ERR_INVALID_CHARS, arg, static_cast<int>(wideLen), nullptr, 0, nullptr, nullptr);
    if (utf8Needed <= 0 ||
        static_cast<std::uint64_t>(utf8Needed) > detail::kMaxInitialLinkUriBytes) {
      continue;
    }

    const auto utf8Len = static_cast<std::size_t>(utf8Needed);
    char stackUtf8[2048]{};
    char* heapUtf8 = nullptr;
    char* utf8Buf = stackUtf8;
    if (utf8Len > sizeof(stackUtf8)) {
      heapUtf8 = new (std::nothrow) char[utf8Len];
      if (heapUtf8 == nullptr) {
        LocalFree(argv);
        *out_len = 0ULL;
        return OFSN_ERR_RESOURCE_EXHAUSTED;
      }
      utf8Buf = heapUtf8;
    }

    const int written = WideCharToMultiByte(
        CP_UTF8, WC_ERR_INVALID_CHARS, arg, static_cast<int>(wideLen),
        utf8Buf, utf8Needed, nullptr, nullptr);
    ofsn_status_t matchStatus = OFSN_OK;
    const bool matched =
        (written == utf8Needed) &&
        detail::tryEncodeInitialLinkCandidateJson(
            utf8Buf, utf8Len, out_buf, out_cap, out_len, &matchStatus);
    delete[] heapUtf8;
    if (matched) {
      LocalFree(argv);
      return matchStatus;
    }
  }

  LocalFree(argv);
#endif
  return detail::encodeEmptyInitialLinkJson(out_buf, out_cap, out_len);
}

}  // namespace ofsl::pal::app_deeplink
