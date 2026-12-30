// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2d-platform-split-and-6d
// Windows app_shell PAL 实现：剪贴板、系统托盘通知与受控 ShellExecuteW 外部 URI 唤起。

#include "../app_shell_provider.hpp"
#include "../../../c_api/ofsn_app_shell.h"

#include <atomic>
#include <cstddef>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <limits>
#include <string>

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

namespace ofsl::app_shell::pal {
namespace {

constexpr std::size_t kMaxClipboardBytes = 4u * 1024u * 1024u;
constexpr std::size_t kMaxShellUriBytes = 4096u;

#if defined(_WIN32)

bool utf8ToWide(const char* src, std::size_t len, std::wstring* out) {
  if (out == nullptr) return false;
  out->clear();
  if (len == 0) return true;
  if (src == nullptr || len > static_cast<std::size_t>((std::numeric_limits<int>::max)())) {
    return false;
  }
  const int needed = MultiByteToWideChar(
      CP_UTF8, MB_ERR_INVALID_CHARS, src, static_cast<int>(len), nullptr, 0);
  if (needed <= 0) return false;
  std::wstring wide(static_cast<std::size_t>(needed), L'\0');
  const int written = MultiByteToWideChar(
      CP_UTF8, MB_ERR_INVALID_CHARS, src, static_cast<int>(len), wide.data(), needed);
  if (written != needed) return false;
  out->swap(wide);
  return true;
}

bool wideToUtf8(const wchar_t* src, std::size_t len, std::string* out) {
  if (out == nullptr) return false;
  out->clear();
  if (len == 0) return true;
  if (src == nullptr || len > static_cast<std::size_t>((std::numeric_limits<int>::max)())) {
    return false;
  }
  const int needed = WideCharToMultiByte(
      CP_UTF8, WC_ERR_INVALID_CHARS, src, static_cast<int>(len), nullptr, 0, nullptr, nullptr);
  if (needed <= 0) return false;
  std::string utf8(static_cast<std::size_t>(needed), '\0');
  const int written = WideCharToMultiByte(
      CP_UTF8, WC_ERR_INVALID_CHARS, src, static_cast<int>(len),
      utf8.data(), needed, nullptr, nullptr);
  if (written != needed) return false;
  out->swap(utf8);
  return true;
}

bool isInteractiveDesktopSession() noexcept {
  HWINSTA winsta = GetProcessWindowStation();
  if (winsta == nullptr) return false;
  USEROBJECTFLAGS flags{};
  DWORD needed = 0;
  if (!GetUserObjectInformationW(winsta, UOI_FLAGS, &flags, sizeof(flags), &needed)) {
    return false;
  }
  return (flags.dwFlags & WSF_VISIBLE) != 0;
}

class ClipboardGuard final {
public:
  ClipboardGuard() noexcept = default;
  ~ClipboardGuard() noexcept {
    if (opened_) CloseClipboard();
  }
  ClipboardGuard(const ClipboardGuard&) = delete;
  ClipboardGuard& operator=(const ClipboardGuard&) = delete;

  bool open() noexcept {
    for (int attempt = 0; attempt < 5; ++attempt) {
      if (OpenClipboard(nullptr) != FALSE) {
        opened_ = true;
        return true;
      }
      Sleep(5);
    }
    return false;
  }

private:
  bool opened_ = false;
};

class GlobalLockGuard final {
public:
  explicit GlobalLockGuard(HGLOBAL handle) noexcept
      : handle_(handle), ptr_(handle != nullptr ? GlobalLock(handle) : nullptr) {}
  ~GlobalLockGuard() noexcept {
    if (ptr_ != nullptr) GlobalUnlock(handle_);
  }
  GlobalLockGuard(const GlobalLockGuard&) = delete;
  GlobalLockGuard& operator=(const GlobalLockGuard&) = delete;

  const void* data() const noexcept { return ptr_; }

private:
  HGLOBAL handle_ = nullptr;
  LPVOID ptr_ = nullptr;
};

bool isSafeHttpOrMailtoPrefix(const char* uri, std::size_t uriLen) noexcept {
  if (uri == nullptr || uriLen == 0 || uriLen > kMaxShellUriBytes) return false;
  for (std::size_t i = 0; i < uriLen; ++i) {
    const unsigned char c = static_cast<unsigned char>(uri[i]);
    if (c < 0x20u || c == 0x7fu) return false;
  }
  if (uriLen > 8 && std::memcmp(uri, "https://", 8) == 0) return true;
  if (uriLen > 7 && std::memcmp(uri, "http://", 7) == 0) return true;
  if (uriLen > 7 && std::memcmp(uri, "mailto:", 7) == 0) return true;
  return false;
}

#endif

}  // namespace

ofsn_status_t readPlatformClipboardText(
    bool* outHasText,
    char* outBuf,
    std::size_t outCap,
    std::size_t* outLen) noexcept {
  if (outHasText == nullptr || outLen == nullptr) return OFSN_ERR_NULL_PTR;
  *outHasText = false;
  *outLen = 0;
#if defined(_WIN32)
  if (!isInteractiveDesktopSession()) return OFSN_APP_SHELL_ERR_HEADLESS_SESSION;
  try {
    ClipboardGuard clipboard;
    if (!clipboard.open()) return OFSN_APP_SHELL_ERR_CLIPBOARD_UNAVAILABLE;
    if (IsClipboardFormatAvailable(CF_UNICODETEXT) == FALSE) {
      *outHasText = false;
      *outLen = 0;
      return OFSN_OK;
    }
    HANDLE handle = GetClipboardData(CF_UNICODETEXT);
    if (handle == nullptr) return OFSN_APP_SHELL_ERR_CLIPBOARD_UNAVAILABLE;
    const SIZE_T rawBytes = GlobalSize(handle);
    if (rawBytes < sizeof(wchar_t)) {
      *outHasText = true;
      *outLen = 0;
      return OFSN_OK;
    }
    GlobalLockGuard lock(handle);
    const auto* wtext = static_cast<const wchar_t*>(lock.data());
    if (wtext == nullptr) return OFSN_APP_SHELL_ERR_CLIPBOARD_UNAVAILABLE;
    const std::size_t maxChars = rawBytes / sizeof(wchar_t);
    std::size_t charCount = 0;
    while (charCount < maxChars && wtext[charCount] != L'\0') {
      ++charCount;
    }
    std::string utf8;
    if (!wideToUtf8(wtext, charCount, &utf8)) return OFSN_ERR_INTERNAL;
    if (utf8.size() > kMaxClipboardBytes) return OFSN_APP_SHELL_ERR_PAYLOAD_TOO_LARGE;
    *outHasText = true;
    *outLen = utf8.size();
    if (utf8.empty()) return OFSN_OK;
    if (outBuf == nullptr || outCap < utf8.size()) return OFSN_ERR_BUFFER_TOO_SMALL;
    std::memcpy(outBuf, utf8.data(), utf8.size());
    return OFSN_OK;
  } catch (...) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  }
#else
  (void)outBuf;
  (void)outCap;
  return OFSN_ERR_NOT_SUPPORTED;
#endif
}

ofsn_status_t writePlatformClipboardText(
    const char* text,
    std::size_t textLen) noexcept {
  if (text == nullptr && textLen != 0) return OFSN_ERR_NULL_PTR;
  if (textLen > kMaxClipboardBytes) return OFSN_APP_SHELL_ERR_PAYLOAD_TOO_LARGE;
#if defined(_WIN32)
  if (!isInteractiveDesktopSession()) return OFSN_APP_SHELL_ERR_HEADLESS_SESSION;
  try {
    std::wstring wide;
    if (!utf8ToWide(text, textLen, &wide)) return OFSN_ERR_INVALID_ARG;
    const std::size_t allocBytes = (wide.size() + 1) * sizeof(wchar_t);
    HGLOBAL hMem = GlobalAlloc(GMEM_MOVEABLE, allocBytes);
    if (hMem == nullptr) return OFSN_ERR_RESOURCE_EXHAUSTED;
    {
      LPVOID ptr = GlobalLock(hMem);
      if (ptr == nullptr) {
        GlobalFree(hMem);
        return OFSN_APP_SHELL_ERR_CLIPBOARD_UNAVAILABLE;
      }
      if (!wide.empty()) {
        std::memcpy(ptr, wide.data(), wide.size() * sizeof(wchar_t));
      }
      static_cast<wchar_t*>(ptr)[wide.size()] = L'\0';
      GlobalUnlock(hMem);
    }
    ClipboardGuard clipboard;
    if (!clipboard.open() || EmptyClipboard() == FALSE) {
      GlobalFree(hMem);
      return OFSN_APP_SHELL_ERR_CLIPBOARD_UNAVAILABLE;
    }
    if (SetClipboardData(CF_UNICODETEXT, hMem) == nullptr) {
      GlobalFree(hMem);
      return OFSN_APP_SHELL_ERR_CLIPBOARD_UNAVAILABLE;
    }
    return OFSN_OK;
  } catch (...) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  }
#else
  return OFSN_ERR_NOT_SUPPORTED;
#endif
}

ofsn_status_t readPlatformClipboardBytes(
    bool* outHasData,
    std::uint8_t* outBuf,
    std::size_t outCap,
    std::size_t* outLen) noexcept {
  if (outHasData == nullptr || outLen == nullptr) return OFSN_ERR_NULL_PTR;
  *outHasData = false;
  *outLen = 0;
#if defined(_WIN32)
  if (!isInteractiveDesktopSession()) return OFSN_APP_SHELL_ERR_HEADLESS_SESSION;
  const UINT format = RegisterClipboardFormatW(L"application/vnd.openfsn.ofsl.bytes");
  if (format == 0) return OFSN_APP_SHELL_ERR_CLIPBOARD_UNAVAILABLE;
  ClipboardGuard clipboard;
  if (!clipboard.open()) return OFSN_APP_SHELL_ERR_CLIPBOARD_UNAVAILABLE;
  if (IsClipboardFormatAvailable(format) == FALSE) {
    *outHasData = false;
    *outLen = 0;
    return OFSN_OK;
  }
  HANDLE handle = GetClipboardData(format);
  if (handle == nullptr) return OFSN_APP_SHELL_ERR_CLIPBOARD_UNAVAILABLE;
  const SIZE_T rawSize = GlobalSize(handle);
  if (rawSize < sizeof(std::uint32_t)) return OFSN_APP_SHELL_ERR_CLIPBOARD_UNAVAILABLE;
  GlobalLockGuard lock(handle);
  const auto* bytes = static_cast<const std::uint8_t*>(lock.data());
  if (bytes == nullptr) return OFSN_APP_SHELL_ERR_CLIPBOARD_UNAVAILABLE;
  std::uint32_t payloadLen = 0;
  std::memcpy(&payloadLen, bytes, sizeof(payloadLen));
  if (payloadLen > kMaxClipboardBytes) return OFSN_APP_SHELL_ERR_PAYLOAD_TOO_LARGE;
  if (static_cast<SIZE_T>(payloadLen) > rawSize - sizeof(std::uint32_t)) {
    return OFSN_APP_SHELL_ERR_CLIPBOARD_UNAVAILABLE;
  }
  *outHasData = true;
  *outLen = static_cast<std::size_t>(payloadLen);
  if (payloadLen == 0) return OFSN_OK;
  if (outBuf == nullptr || outCap < payloadLen) return OFSN_ERR_BUFFER_TOO_SMALL;
  std::memcpy(outBuf, bytes + sizeof(std::uint32_t), payloadLen);
  return OFSN_OK;
#else
  (void)outBuf;
  (void)outCap;
  return OFSN_ERR_NOT_SUPPORTED;
#endif
}

ofsn_status_t writePlatformClipboardBytes(
    const std::uint8_t* data,
    std::size_t dataLen) noexcept {
  if (data == nullptr && dataLen != 0) return OFSN_ERR_NULL_PTR;
  if (dataLen > kMaxClipboardBytes) return OFSN_APP_SHELL_ERR_PAYLOAD_TOO_LARGE;
#if defined(_WIN32)
  if (!isInteractiveDesktopSession()) return OFSN_APP_SHELL_ERR_HEADLESS_SESSION;
  const UINT format = RegisterClipboardFormatW(L"application/vnd.openfsn.ofsl.bytes");
  if (format == 0) return OFSN_APP_SHELL_ERR_CLIPBOARD_UNAVAILABLE;
  const std::size_t totalBytes = sizeof(std::uint32_t) + dataLen;
  HGLOBAL hMem = GlobalAlloc(GMEM_MOVEABLE, totalBytes);
  if (hMem == nullptr) return OFSN_ERR_RESOURCE_EXHAUSTED;
  {
    LPVOID ptr = GlobalLock(hMem);
    if (ptr == nullptr) {
      GlobalFree(hMem);
      return OFSN_APP_SHELL_ERR_CLIPBOARD_UNAVAILABLE;
    }
    const auto payloadLen = static_cast<std::uint32_t>(dataLen);
    std::memcpy(ptr, &payloadLen, sizeof(payloadLen));
    if (dataLen > 0) {
      std::memcpy(static_cast<std::uint8_t*>(ptr) + sizeof(payloadLen), data, dataLen);
    }
    GlobalUnlock(hMem);
  }
  ClipboardGuard clipboard;
  if (!clipboard.open() || EmptyClipboard() == FALSE) {
    GlobalFree(hMem);
    return OFSN_APP_SHELL_ERR_CLIPBOARD_UNAVAILABLE;
  }
  if (SetClipboardData(format, hMem) == nullptr) {
    GlobalFree(hMem);
    return OFSN_APP_SHELL_ERR_CLIPBOARD_UNAVAILABLE;
  }
  return OFSN_OK;
#else
  return OFSN_ERR_NOT_SUPPORTED;
#endif
}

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
    std::size_t* outIdLen) noexcept {
  if (outSource == nullptr || outDelivered == nullptr || outIdLen == nullptr) {
    return OFSN_ERR_NULL_PTR;
  }
  *outSource = static_cast<std::int32_t>(AppShellSource::WINDOWS);
  *outDelivered = false;
  *outIdLen = 0;
  (void)tag;
  (void)tagLen;
#if defined(_WIN32)
  if (!isInteractiveDesktopSession()) return OFSN_APP_SHELL_ERR_HEADLESS_SESSION;
  try {
    std::wstring wTitle;
    std::wstring wBody;
    std::wstring wSubtitle;
    if (!utf8ToWide(title, titleLen, &wTitle)) return OFSN_ERR_INVALID_ARG;
    if (!utf8ToWide(body, bodyLen, &wBody)) return OFSN_ERR_INVALID_ARG;
    if (subtitle != nullptr && subtitleLen > 0 && !utf8ToWide(subtitle, subtitleLen, &wSubtitle)) {
      return OFSN_ERR_INVALID_ARG;
    }

    HWND hwnd = CreateWindowExW(
        0, L"STATIC", L"OFSLNotifyWindow", 0, 0, 0, 0, 0,
        HWND_MESSAGE, nullptr, GetModuleHandleW(nullptr), nullptr);
    if (hwnd == nullptr) return OFSN_APP_SHELL_ERR_NOTIFICATION_UNAVAILABLE;

    struct WindowGuard final {
      HWND h = nullptr;
      ~WindowGuard() noexcept {
        if (h != nullptr) DestroyWindow(h);
      }
    } wndGuard{hwnd};

    static std::atomic<std::uint64_t> nextSeq{1};
    const std::uint64_t seq = nextSeq.fetch_add(1, std::memory_order_relaxed);

    NOTIFYICONDATAW nid{};
    nid.cbSize = sizeof(nid);
    nid.hWnd = hwnd;
    nid.uID = static_cast<UINT>(seq & 0xFFFFFFFFu);
    nid.uFlags = NIF_INFO | NIF_TIP;
    nid.dwInfoFlags = NIIF_INFO | (silent ? NIIF_NOSOUND : 0u);
    nid.uTimeout = 3000;

    const std::size_t tipCap = (sizeof(nid.szTip) / sizeof(wchar_t)) - 1;
    const std::size_t tipLen = wTitle.size() <= tipCap ? wTitle.size() : tipCap;
    if (tipLen > 0) std::memcpy(nid.szTip, wTitle.data(), tipLen * sizeof(wchar_t));
    nid.szTip[tipLen] = L'\0';

    const std::size_t titleCap = (sizeof(nid.szInfoTitle) / sizeof(wchar_t)) - 1;
    const std::size_t copyTitleLen = wTitle.size() <= titleCap ? wTitle.size() : titleCap;
    if (copyTitleLen > 0) std::memcpy(nid.szInfoTitle, wTitle.data(), copyTitleLen * sizeof(wchar_t));
    nid.szInfoTitle[copyTitleLen] = L'\0';

    std::wstring composedBody;
    if (!wSubtitle.empty()) {
      composedBody.append(wSubtitle);
      if (!wBody.empty()) composedBody.append(L": ");
    }
    composedBody.append(wBody);
    const std::size_t infoCap = (sizeof(nid.szInfo) / sizeof(wchar_t)) - 1;
    const std::size_t copyInfoLen = composedBody.size() <= infoCap ? composedBody.size() : infoCap;
    if (copyInfoLen > 0) std::memcpy(nid.szInfo, composedBody.data(), copyInfoLen * sizeof(wchar_t));
    nid.szInfo[copyInfoLen] = L'\0';

    if (Shell_NotifyIconW(NIM_ADD, &nid) == FALSE) {
      if (GetShellWindow() == nullptr && FindWindowW(L"Shell_TrayWnd", nullptr) == nullptr) {
        return OFSN_APP_SHELL_ERR_HEADLESS_SESSION;
      }
      return OFSN_APP_SHELL_ERR_NOTIFICATION_UNAVAILABLE;
    }
    Shell_NotifyIconW(NIM_DELETE, &nid);

    char idBuf[64]{};
    const int idWritten = std::snprintf(
        idBuf,
        sizeof(idBuf),
        "win-%lu-%llu",
        static_cast<unsigned long>(GetCurrentProcessId()),
        static_cast<unsigned long long>(seq));
    if (idWritten <= 0 || static_cast<std::size_t>(idWritten) >= sizeof(idBuf)) {
      return OFSN_ERR_INTERNAL;
    }
    const auto idLen = static_cast<std::size_t>(idWritten);
    *outDelivered = true;
    *outIdLen = idLen;
    if (outIdBuf != nullptr && outIdCap >= idLen) {
      std::memcpy(outIdBuf, idBuf, idLen);
    } else if (outIdCap < idLen) {
      return OFSN_ERR_BUFFER_TOO_SMALL;
    }
    return OFSN_OK;
  } catch (...) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  }
#else
  (void)title;
  (void)titleLen;
  (void)body;
  (void)bodyLen;
  (void)subtitle;
  (void)subtitleLen;
  (void)silent;
  (void)outIdBuf;
  (void)outIdCap;
  return OFSN_ERR_NOT_SUPPORTED;
#endif
}

ofsn_status_t openPlatformShellUri(
    const char* uri,
    std::size_t uriLen) noexcept {
  if (uri == nullptr) return OFSN_ERR_NULL_PTR;
  if (uriLen > kMaxShellUriBytes) return OFSN_APP_SHELL_ERR_PAYLOAD_TOO_LARGE;
#if defined(_WIN32)
  if (!isSafeHttpOrMailtoPrefix(uri, uriLen)) return OFSN_APP_SHELL_ERR_URI_SCHEME_DENIED;
  if (!isInteractiveDesktopSession()) return OFSN_APP_SHELL_ERR_HEADLESS_SESSION;
  try {
    std::wstring wUri;
    if (!utf8ToWide(uri, uriLen, &wUri)) return OFSN_ERR_INVALID_ARG;
    if (wUri.find(L'\0') != std::wstring::npos) return OFSN_APP_SHELL_ERR_URI_SCHEME_DENIED;
    const HINSTANCE res = ShellExecuteW(
        nullptr, L"open", wUri.c_str(), nullptr, nullptr, SW_SHOWNORMAL);
    if (reinterpret_cast<INT_PTR>(res) <= 32) {
      return OFSN_APP_SHELL_ERR_LAUNCH_FAILED;
    }
    return OFSN_OK;
  } catch (...) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  }
#else
  return OFSN_ERR_NOT_SUPPORTED;
#endif
}

bool isPlatformForegroundFocused() noexcept {
#if defined(_WIN32)
  HWND fgHwnd = GetForegroundWindow();
  if (fgHwnd == nullptr) return false;
  DWORD fgPid = 0;
  GetWindowThreadProcessId(fgHwnd, &fgPid);
  return fgPid == GetCurrentProcessId();
#else
  return false;
#endif
}

ofsn_status_t listPlatformClipboardFormats(
    bool* outHasText,
    bool* outHasHtml,
    bool* outHasBytes,
    bool* outHasImagePng,
    bool* outHasUriList,
    bool* outHasOther) noexcept {
  if (outHasText == nullptr || outHasHtml == nullptr || outHasBytes == nullptr ||
      outHasImagePng == nullptr || outHasUriList == nullptr || outHasOther == nullptr) {
    return OFSN_ERR_NULL_PTR;
  }
  *outHasText = false;
  *outHasHtml = false;
  *outHasBytes = false;
  *outHasImagePng = false;
  *outHasUriList = false;
  *outHasOther = false;
#if defined(_WIN32)
  if (!isInteractiveDesktopSession()) return OFSN_APP_SHELL_ERR_HEADLESS_SESSION;
  ClipboardGuard clipboard;
  if (!clipboard.open()) return OFSN_APP_SHELL_ERR_CLIPBOARD_UNAVAILABLE;

  const UINT cfHtml = RegisterClipboardFormatW(L"HTML Format");
  const UINT cfBytes = RegisterClipboardFormatW(L"application/vnd.openfsn.ofsl.bytes");
  const UINT cfPng = RegisterClipboardFormatW(L"PNG");

  *outHasText = IsClipboardFormatAvailable(CF_UNICODETEXT) != FALSE ||
                IsClipboardFormatAvailable(CF_TEXT) != FALSE;
  *outHasHtml = cfHtml != 0 && IsClipboardFormatAvailable(cfHtml) != FALSE;
  *outHasBytes = cfBytes != 0 && IsClipboardFormatAvailable(cfBytes) != FALSE;
  *outHasImagePng = cfPng != 0 && IsClipboardFormatAvailable(cfPng) != FALSE;
  *outHasUriList = IsClipboardFormatAvailable(CF_HDROP) != FALSE;

  UINT fmt = 0;
  while ((fmt = EnumClipboardFormats(fmt)) != 0) {
    const bool known = (fmt == CF_UNICODETEXT || fmt == CF_TEXT || fmt == CF_OEMTEXT ||
                        fmt == CF_LOCALE || fmt == CF_HDROP ||
                        (cfHtml != 0 && fmt == cfHtml) ||
                        (cfBytes != 0 && fmt == cfBytes) ||
                        (cfPng != 0 && fmt == cfPng));
    if (!known) {
      *outHasOther = true;
      break;
    }
  }
  return OFSN_OK;
#else
  return OFSN_ERR_NOT_SUPPORTED;
#endif
}

#if defined(_WIN32)
namespace {

bool parseCfHtmlOffset(const char* raw, std::size_t rawLen, const char* key, std::size_t* outOffset) noexcept {
  const std::size_t kLen = std::strlen(key);
  if (raw == nullptr || rawLen < kLen || outOffset == nullptr) return false;
  const std::size_t searchLimit = rawLen < 512U ? rawLen : 512U;
  for (std::size_t i = 0U; i + kLen <= searchLimit; ++i) {
    if (std::memcmp(raw + i, key, kLen) == 0) {
      std::size_t pos = i + kLen;
      while (pos < searchLimit && (raw[pos] == ' ' || raw[pos] == '\t')) ++pos;
      if (pos >= searchLimit || raw[pos] < '0' || raw[pos] > '9') return false;
      std::size_t val = 0U;
      while (pos < searchLimit && raw[pos] >= '0' && raw[pos] <= '9') {
        if (val > (kMaxClipboardBytes + 4096U)) return false;
        val = val * 10U + static_cast<std::size_t>(raw[pos] - '0');
        ++pos;
      }
      *outOffset = val;
      return true;
    }
  }
  return false;
}

bool extractCfHtmlFragment(const char* raw, std::size_t rawLen, const char** outPtr, std::size_t* outLen) noexcept {
  if (raw == nullptr || outPtr == nullptr || outLen == nullptr) return false;
  std::size_t startFrag = 0U;
  std::size_t endFrag = 0U;
  if (parseCfHtmlOffset(raw, rawLen, "StartFragment:", &startFrag) &&
      parseCfHtmlOffset(raw, rawLen, "EndFragment:", &endFrag) &&
      startFrag <= endFrag && endFrag <= rawLen) {
    *outPtr = raw + startFrag;
    *outLen = endFrag - startFrag;
    return true;
  }
  static constexpr char kStartMarker[] = "<!--StartFragment-->";
  static constexpr char kEndMarker[] = "<!--EndFragment-->";
  const std::size_t sLen = sizeof(kStartMarker) - 1U;
  const std::size_t eLen = sizeof(kEndMarker) - 1U;
  for (std::size_t i = 0U; i + sLen <= rawLen; ++i) {
    if (std::memcmp(raw + i, kStartMarker, sLen) == 0) {
      const std::size_t fragStart = i + sLen;
      for (std::size_t j = fragStart; j + eLen <= rawLen; ++j) {
        if (std::memcmp(raw + j, kEndMarker, eLen) == 0) {
          *outPtr = raw + fragStart;
          *outLen = j - fragStart;
          return true;
        }
      }
      break;
    }
  }
  std::size_t startHtml = 0U;
  std::size_t endHtml = 0U;
  if (parseCfHtmlOffset(raw, rawLen, "StartHTML:", &startHtml) &&
      parseCfHtmlOffset(raw, rawLen, "EndHTML:", &endHtml) &&
      startHtml <= endHtml && endHtml <= rawLen) {
    *outPtr = raw + startHtml;
    *outLen = endHtml - startHtml;
    return true;
  }
  *outPtr = raw;
  *outLen = rawLen;
  return true;
}

}  // namespace
#endif

ofsn_status_t writePlatformClipboardHtml(
    const char* sanitizedHtml,
    std::size_t htmlLen,
    const char* plainText,
    std::size_t plainTextLen,
    bool hasPlainText,
    bool* outWrotePlainTextFallback) noexcept {
  if (outWrotePlainTextFallback != nullptr) *outWrotePlainTextFallback = false;
  if (sanitizedHtml == nullptr && htmlLen != 0U) return OFSN_ERR_NULL_PTR;
  if (hasPlainText && plainText == nullptr && plainTextLen != 0U) return OFSN_ERR_NULL_PTR;
  if (htmlLen > kMaxClipboardBytes || (hasPlainText && plainTextLen > kMaxClipboardBytes)) {
    return OFSN_APP_SHELL_ERR_PAYLOAD_TOO_LARGE;
  }
#if defined(_WIN32)
  if (!isInteractiveDesktopSession()) return OFSN_APP_SHELL_ERR_HEADLESS_SESSION;
  const UINT cfHtml = RegisterClipboardFormatW(L"HTML Format");
  if (cfHtml == 0) return OFSN_APP_SHELL_ERR_CLIPBOARD_UNAVAILABLE;
  try {
    static constexpr char kPrefix[] = "<html>\r\n<body>\r\n<!--StartFragment-->";
    static constexpr char kSuffix[] = "<!--EndFragment-->\r\n</body>\r\n</html>";
    constexpr std::size_t kHeaderLen = 105U;
    constexpr std::size_t kPrefixLen = sizeof(kPrefix) - 1U;
    constexpr std::size_t kSuffixLen = sizeof(kSuffix) - 1U;
    const std::size_t startHtml = kHeaderLen;
    const std::size_t startFragment = kHeaderLen + kPrefixLen;
    const std::size_t endFragment = startFragment + htmlLen;
    const std::size_t endHtml = endFragment + kSuffixLen;

    char header[128]{};
    const int hdrWritten = std::snprintf(
        header,
        sizeof(header),
        "Version:0.9\r\nStartHTML:%010zu\r\nEndHTML:%010zu\r\nStartFragment:%010zu\r\nEndFragment:%010zu\r\n",
        startHtml, endHtml, startFragment, endFragment);
    if (hdrWritten != static_cast<int>(kHeaderLen)) return OFSN_ERR_INTERNAL;

    HGLOBAL hHtml = GlobalAlloc(GMEM_MOVEABLE, endHtml + 1U);
    if (hHtml == nullptr) return OFSN_ERR_RESOURCE_EXHAUSTED;
    {
      auto* dst = static_cast<char*>(GlobalLock(hHtml));
      if (dst == nullptr) {
        GlobalFree(hHtml);
        return OFSN_APP_SHELL_ERR_CLIPBOARD_UNAVAILABLE;
      }
      std::memcpy(dst, header, kHeaderLen);
      std::memcpy(dst + kHeaderLen, kPrefix, kPrefixLen);
      if (htmlLen > 0U) std::memcpy(dst + startFragment, sanitizedHtml, htmlLen);
      std::memcpy(dst + endFragment, kSuffix, kSuffixLen);
      dst[endHtml] = '\0';
      GlobalUnlock(hHtml);
    }

    HGLOBAL hText = nullptr;
    if (hasPlainText) {
      std::wstring wide;
      if (!utf8ToWide(plainText, plainTextLen, &wide)) {
        GlobalFree(hHtml);
        return OFSN_ERR_INVALID_ARG;
      }
      const std::size_t textBytes = (wide.size() + 1U) * sizeof(wchar_t);
      hText = GlobalAlloc(GMEM_MOVEABLE, textBytes);
      if (hText == nullptr) {
        GlobalFree(hHtml);
        return OFSN_ERR_RESOURCE_EXHAUSTED;
      }
      auto* wdst = static_cast<wchar_t*>(GlobalLock(hText));
      if (wdst == nullptr) {
        GlobalFree(hText);
        GlobalFree(hHtml);
        return OFSN_APP_SHELL_ERR_CLIPBOARD_UNAVAILABLE;
      }
      if (!wide.empty()) std::memcpy(wdst, wide.data(), wide.size() * sizeof(wchar_t));
      wdst[wide.size()] = L'\0';
      GlobalUnlock(hText);
    }

    ClipboardGuard clipboard;
    if (!clipboard.open() || EmptyClipboard() == FALSE) {
      if (hText != nullptr) GlobalFree(hText);
      GlobalFree(hHtml);
      return OFSN_APP_SHELL_ERR_CLIPBOARD_UNAVAILABLE;
    }
    if (SetClipboardData(cfHtml, hHtml) == nullptr) {
      if (hText != nullptr) GlobalFree(hText);
      GlobalFree(hHtml);
      return OFSN_APP_SHELL_ERR_CLIPBOARD_UNAVAILABLE;
    }
    if (hText != nullptr) {
      if (SetClipboardData(CF_UNICODETEXT, hText) == nullptr) {
        GlobalFree(hText);
        return OFSN_APP_SHELL_ERR_CLIPBOARD_UNAVAILABLE;
      }
      if (outWrotePlainTextFallback != nullptr) *outWrotePlainTextFallback = true;
    }
    return OFSN_OK;
  } catch (...) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  }
#else
  return OFSN_ERR_NOT_SUPPORTED;
#endif
}

ofsn_status_t readPlatformClipboardHtml(
    bool* outHasHtml,
    char* outHtmlBuf,
    std::size_t outHtmlCap,
    std::size_t* outHtmlLen,
    bool* outHasPlainText,
    char* outPlainBuf,
    std::size_t outPlainCap,
    std::size_t* outPlainLen,
    std::int32_t* outSource) noexcept {
  if (outHasHtml == nullptr || outHtmlLen == nullptr ||
      outHasPlainText == nullptr || outPlainLen == nullptr || outSource == nullptr) {
    return OFSN_ERR_NULL_PTR;
  }
  *outHasHtml = false;
  *outHtmlLen = 0U;
  *outHasPlainText = false;
  *outPlainLen = 0U;
  *outSource = static_cast<std::int32_t>(AppShellSource::WINDOWS);
#if defined(_WIN32)
  if (!isInteractiveDesktopSession()) return OFSN_APP_SHELL_ERR_HEADLESS_SESSION;
  try {
    const UINT cfHtml = RegisterClipboardFormatW(L"HTML Format");
    ClipboardGuard clipboard;
    if (!clipboard.open()) return OFSN_APP_SHELL_ERR_CLIPBOARD_UNAVAILABLE;

    std::string htmlFrag;
    if (cfHtml != 0 && IsClipboardFormatAvailable(cfHtml) != FALSE) {
      HANDLE handle = GetClipboardData(cfHtml);
      if (handle != nullptr) {
        const SIZE_T rawSize = GlobalSize(handle);
        if (rawSize > kMaxClipboardBytes + 4096U) return OFSN_APP_SHELL_ERR_PAYLOAD_TOO_LARGE;
        GlobalLockGuard lock(handle);
        const auto* raw = static_cast<const char*>(lock.data());
        if (raw != nullptr) {
          std::size_t actualLen = 0U;
          while (actualLen < rawSize && raw[actualLen] != '\0') ++actualLen;
          const char* fragPtr = nullptr;
          std::size_t fragLen = 0U;
          if (extractCfHtmlFragment(raw, actualLen, &fragPtr, &fragLen)) {
            if (fragLen > kMaxClipboardBytes) return OFSN_APP_SHELL_ERR_PAYLOAD_TOO_LARGE;
            htmlFrag.assign(fragPtr, fragLen);
            *outHasHtml = true;
            *outHtmlLen = fragLen;
          }
        }
      }
    }

    std::string plainUtf8;
    if (IsClipboardFormatAvailable(CF_UNICODETEXT) != FALSE) {
      HANDLE handle = GetClipboardData(CF_UNICODETEXT);
      if (handle != nullptr) {
        const SIZE_T rawBytes = GlobalSize(handle);
        // 转换 UTF-16 前先预拦截超限内存块，防范巨量 CF_UNICODETEXT 引发的内存峰值。
        if (rawBytes > kMaxClipboardBytes * 2U + 4U) {
          return OFSN_APP_SHELL_ERR_PAYLOAD_TOO_LARGE;
        }
        if (rawBytes >= sizeof(wchar_t)) {
          GlobalLockGuard lock(handle);
          const auto* wtext = static_cast<const wchar_t*>(lock.data());
          if (wtext != nullptr) {
            const std::size_t maxChars = rawBytes / sizeof(wchar_t);
            std::size_t charCount = 0U;
            while (charCount < maxChars && wtext[charCount] != L'\0') ++charCount;
            if (wideToUtf8(wtext, charCount, &plainUtf8)) {
              if (plainUtf8.size() > kMaxClipboardBytes) return OFSN_APP_SHELL_ERR_PAYLOAD_TOO_LARGE;
              *outHasPlainText = true;
              *outPlainLen = plainUtf8.size();
            }
          }
        }
      }
    }

    bool needMore = false;
    if (*outHasHtml && !htmlFrag.empty()) {
      if (outHtmlBuf == nullptr || outHtmlCap < htmlFrag.size()) {
        needMore = true;
      } else {
        std::memcpy(outHtmlBuf, htmlFrag.data(), htmlFrag.size());
      }
    }
    if (*outHasPlainText && !plainUtf8.empty()) {
      if (outPlainBuf == nullptr || outPlainCap < plainUtf8.size()) {
        needMore = true;
      } else {
        std::memcpy(outPlainBuf, plainUtf8.data(), plainUtf8.size());
      }
    }
    return needMore ? OFSN_ERR_BUFFER_TOO_SMALL : OFSN_OK;
  } catch (...) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  }
#else
  static_cast<void>(outHtmlBuf);
  static_cast<void>(outHtmlCap);
  static_cast<void>(outPlainBuf);
  static_cast<void>(outPlainCap);
  return OFSN_ERR_NOT_SUPPORTED;
#endif
}

}  // namespace ofsl::app_shell::pal
