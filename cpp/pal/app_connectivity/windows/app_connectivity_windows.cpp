// @aiep ofsl-plan-0016-v224-app-platform-capabilities#feature/v224-wave1a-app-state-permissions
// Windows 平台网络连通性探测（动态加载 iphlpapi.dll）与脱敏代理决议（WinHTTP + 环境变量回退，零未授权 STL、零异常）。
#include "../app_connectivity_pal.hpp"
#include "../app_connectivity_proxy_sanitize.hpp"

#include <cstddef>
#include <cstdint>
#include <cstdio>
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
#include <winsock2.h>
#include <ws2tcpip.h>
#include <iphlpapi.h>
#include <windows.h>
#endif

namespace ofsl::pal::app_connectivity {
namespace {

#if defined(_WIN32)

using GetAdaptersAddressesFn = ULONG(WINAPI*)(
    ULONG, ULONG, PVOID, PIP_ADAPTER_ADDRESSES, PULONG);

struct WinHttpCurrentUserIeProxyConfigLite final {
  BOOL fAutoDetect;
  LPWSTR lpszAutoConfigUrl;
  LPWSTR lpszProxy;
  LPWSTR lpszProxyBypass;
};

using WinHttpGetIEProxyConfigFn = BOOL(WINAPI*)(WinHttpCurrentUserIeProxyConfigLite*);

bool wideToUtf8Buf(const wchar_t* src, char* dst, std::size_t cap) noexcept {
  if (dst == nullptr || cap == 0U) return false;
  dst[0] = '\0';
  if (src == nullptr || src[0] == L'\0') return true;
  const int needed = WideCharToMultiByte(
      CP_UTF8, WC_ERR_INVALID_CHARS, src, -1, dst, static_cast<int>(cap), nullptr, nullptr);
  if (needed <= 0) {
    dst[0] = '\0';
    return false;
  }
  return true;
}

bool queryWinHttpIeProxy(
    char* outProxy,
    std::size_t proxyCap,
    char* outBypass,
    std::size_t bypassCap) noexcept {
  if (outProxy != nullptr && proxyCap > 0U) outProxy[0] = '\0';
  if (outBypass != nullptr && bypassCap > 0U) outBypass[0] = '\0';
  static WinHttpGetIEProxyConfigFn fn = []() noexcept -> WinHttpGetIEProxyConfigFn {
    HMODULE mod = LoadLibraryExW(L"winhttp.dll", nullptr, LOAD_LIBRARY_SEARCH_SYSTEM32);
    if (mod == nullptr) return nullptr;
    return reinterpret_cast<WinHttpGetIEProxyConfigFn>(
        GetProcAddress(mod, "WinHttpGetIEProxyConfigForCurrentUser"));
  }();
  if (fn == nullptr) return false;

  WinHttpCurrentUserIeProxyConfigLite cfg{};
  if (fn(&cfg) == FALSE) return false;

  bool hasProxy = false;
  if (cfg.lpszProxy != nullptr && cfg.lpszProxy[0] != L'\0') {
    if (outProxy != nullptr && wideToUtf8Buf(cfg.lpszProxy, outProxy, proxyCap)) {
      hasProxy = outProxy[0] != '\0';
    } else if (outProxy == nullptr) {
      hasProxy = true;
    }
  }
  if (cfg.lpszProxyBypass != nullptr && cfg.lpszProxyBypass[0] != L'\0' && outBypass != nullptr) {
    static_cast<void>(wideToUtf8Buf(cfg.lpszProxyBypass, outBypass, bypassCap));
  }

  if (cfg.lpszAutoConfigUrl != nullptr) {
    SecureZeroMemory(cfg.lpszAutoConfigUrl, std::wcslen(cfg.lpszAutoConfigUrl) * sizeof(wchar_t));
    GlobalFree(cfg.lpszAutoConfigUrl);
  }
  if (cfg.lpszProxy != nullptr) {
    SecureZeroMemory(cfg.lpszProxy, std::wcslen(cfg.lpszProxy) * sizeof(wchar_t));
    GlobalFree(cfg.lpszProxy);
  }
  if (cfg.lpszProxyBypass != nullptr) {
    SecureZeroMemory(cfg.lpszProxyBypass, std::wcslen(cfg.lpszProxyBypass) * sizeof(wchar_t));
    GlobalFree(cfg.lpszProxyBypass);
  }
  return hasProxy;
}

#endif

}  // namespace

ofsn_status_t query_network_status_json(
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  if (out_len == nullptr || (out_buf == nullptr && out_cap != 0ULL)) {
    return OFSN_ERR_NULL_PTR;
  }
#if defined(_WIN32)
  std::int32_t state = OFSN_APP_CONNECTIVITY_NETWORK_CONNECTIVITY_STATE_OFFLINE;
  std::int32_t transport = OFSN_APP_CONNECTIVITY_NETWORK_TRANSPORT_KIND_UNKNOWN;
  bool isMetered = false;
  bool hasLoopback = false;

  static GetAdaptersAddressesFn getAdapters = []() noexcept -> GetAdaptersAddressesFn {
    HMODULE mod = LoadLibraryExW(L"iphlpapi.dll", nullptr, LOAD_LIBRARY_SEARCH_SYSTEM32);
    if (mod == nullptr) return nullptr;
    return reinterpret_cast<GetAdaptersAddressesFn>(GetProcAddress(mod, "GetAdaptersAddresses"));
  }();

  if (getAdapters != nullptr) {
    ULONG bufLen = 16384U;
    std::uint8_t* rawBuf = new (std::nothrow) std::uint8_t[bufLen];
    if (rawBuf != nullptr) {
      ULONG rc = getAdapters(
          AF_UNSPEC, GAA_FLAG_SKIP_ANYCAST | GAA_FLAG_SKIP_MULTICAST | GAA_FLAG_SKIP_DNS_SERVER,
          nullptr, reinterpret_cast<PIP_ADAPTER_ADDRESSES>(rawBuf), &bufLen);
      if (rc == ERROR_BUFFER_OVERFLOW && bufLen <= 1024U * 1024U) {
        delete[] rawBuf;
        rawBuf = new (std::nothrow) std::uint8_t[bufLen];
        if (rawBuf != nullptr) {
          rc = getAdapters(
              AF_UNSPEC, GAA_FLAG_SKIP_ANYCAST | GAA_FLAG_SKIP_MULTICAST | GAA_FLAG_SKIP_DNS_SERVER,
              nullptr, reinterpret_cast<PIP_ADAPTER_ADDRESSES>(rawBuf), &bufLen);
        }
      }
      if (rc == ERROR_SUCCESS && rawBuf != nullptr) {
        for (auto* cur = reinterpret_cast<PIP_ADAPTER_ADDRESSES>(rawBuf); cur != nullptr; cur = cur->Next) {
          if (cur->OperStatus != IfOperStatusUp) continue;
          if (cur->IfType == IF_TYPE_SOFTWARE_LOOPBACK) {
            hasLoopback = true;
            continue;
          }
          if (cur->IfType == IF_TYPE_IEEE80211) {
            state = OFSN_APP_CONNECTIVITY_NETWORK_CONNECTIVITY_STATE_ONLINE;
            if (transport != OFSN_APP_CONNECTIVITY_NETWORK_TRANSPORT_KIND_ETHERNET) {
              transport = OFSN_APP_CONNECTIVITY_NETWORK_TRANSPORT_KIND_WIFI;
            }
          } else if (cur->IfType == IF_TYPE_ETHERNET_CSMACD || cur->IfType == 117U) {
            state = OFSN_APP_CONNECTIVITY_NETWORK_CONNECTIVITY_STATE_ONLINE;
            transport = OFSN_APP_CONNECTIVITY_NETWORK_TRANSPORT_KIND_ETHERNET;
          } else if (cur->IfType == 243U || cur->IfType == 244U) {
            state = OFSN_APP_CONNECTIVITY_NETWORK_CONNECTIVITY_STATE_METERED;
            if (transport == OFSN_APP_CONNECTIVITY_NETWORK_TRANSPORT_KIND_UNKNOWN) {
              transport = OFSN_APP_CONNECTIVITY_NETWORK_TRANSPORT_KIND_CELLULAR;
            }
            isMetered = true;
          } else if (state == OFSN_APP_CONNECTIVITY_NETWORK_CONNECTIVITY_STATE_OFFLINE) {
            state = OFSN_APP_CONNECTIVITY_NETWORK_CONNECTIVITY_STATE_ONLINE;
            transport = OFSN_APP_CONNECTIVITY_NETWORK_TRANSPORT_KIND_UNKNOWN;
          }
        }
      }
      delete[] rawBuf;
    }
  }
  if (state == OFSN_APP_CONNECTIVITY_NETWORK_CONNECTIVITY_STATE_OFFLINE && hasLoopback) {
    transport = OFSN_APP_CONNECTIVITY_NETWORK_TRANSPORT_KIND_LOOPBACK;
  }

  const bool hasProxy = queryWinHttpIeProxy(nullptr, 0U, nullptr, 0U) || has_any_env_proxy();

  char json[192]{};
  const int n = std::snprintf(
      json,
      sizeof(json),
      "{\"hasProxy\":%s,\"isMetered\":%s,\"state\":%d,\"transportKind\":%d}",
      hasProxy ? "true" : "false",
      isMetered ? "true" : "false",
      static_cast<int>(state),
      static_cast<int>(transport));
  if (n <= 0 || static_cast<std::size_t>(n) >= sizeof(json)) {
    return OFSN_APP_CONNECTIVITY_ERR_CONNECTIVITY_UNAVAILABLE;
  }
  return detail::copyJsonOut(json, static_cast<std::size_t>(n), out_buf, out_cap, out_len);
#else
  *out_len = 0ULL;
  return OFSN_ERR_NOT_SUPPORTED;
#endif
}

ofsn_status_t resolve_proxy_json(
    const char* target_url,
    std::uint64_t target_url_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  if (out_len == nullptr || (out_buf == nullptr && out_cap != 0ULL)) {
    return OFSN_ERR_NULL_PTR;
  }
#if defined(_WIN32)
  ParsedTargetUrl target{};
  const ofsn_status_t urlSt = validate_and_parse_target_url(target_url, target_url_len, &target);
  if (urlSt != OFSN_OK) {
    *out_len = 0ULL;
    return urlSt;
  }

  char winProxy[1024]{};
  char winBypass[1024]{};
  const bool hasWinProxy = queryWinHttpIeProxy(winProxy, sizeof(winProxy), winBypass, sizeof(winBypass));
  const char* envNoProxy = read_env_non_empty("NO_PROXY");
  if (envNoProxy == nullptr) envNoProxy = read_env_non_empty("no_proxy");

  const char* rawProxy = hasWinProxy ? winProxy : select_env_proxy_for_target(target.isSecure);
  const ofsn_status_t st = resolve_sanitized_proxy_json_from_raw(
      target, rawProxy, hasWinProxy ? winBypass : nullptr, envNoProxy, out_buf, out_cap, out_len);
  // 返回前立即清零可能包含代理凭据的栈上原始缓冲。
  SecureZeroMemory(winProxy, sizeof(winProxy));
  SecureZeroMemory(winBypass, sizeof(winBypass));
  return st;
#else
  static_cast<void>(target_url);
  static_cast<void>(target_url_len);
  *out_len = 0ULL;
  return OFSN_ERR_NOT_SUPPORTED;
#endif
}

}  // namespace ofsl::pal::app_connectivity
