// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2d-platform-split-and-6d
// v2.20.0 app_shell ShellOpen URI 白名单校验与零信任受管授权 Core（零 STL findings、零异常）。

#include "app_shell_core.h"

#include "../../c_api/ofsn_app_shell.h"
#include "../../pal/app_shell/app_shell_provider.hpp"
#include "../../runtime/ofsn_authority_internal.hpp"
#include "../../runtime/ofsn_status.h"
#include "../../runtime/ofsn_utf8.h"

#include <cstddef>
#include <cstdint>
#include <cstring>

namespace ofsl::app_shell {
namespace {

using ofsl::runtime::is_valid_utf8;

constexpr std::size_t kMaxShellUri = 4096u;

// 拒绝 mailto: 查询串中的 attach= / attachment= 参数（含大小写与 %XX ASCII 编码）。
bool hasForbiddenMailtoQueryParam(const char* uri, std::size_t afterColon, std::size_t uriLen) noexcept {
  std::size_t q = afterColon;
  while (q < uriLen && uri[q] != '?' && uri[q] != '#') ++q;
  if (q >= uriLen || uri[q] != '?') return false;
  std::size_t pos = q + 1u;
  while (pos < uriLen && uri[pos] != '#') {
    std::size_t keyEnd = pos;
    while (keyEnd < uriLen && uri[keyEnd] != '=' && uri[keyEnd] != '&' && uri[keyEnd] != ';' && uri[keyEnd] != '#') {
      ++keyEnd;
    }
    if (keyEnd < uriLen && uri[keyEnd] == '=') {
      char decodedKey[16]{};
      std::size_t dkLen = 0;
      bool tooLong = false;
      for (std::size_t k = pos; k < keyEnd; ++k) {
        unsigned char ch = static_cast<unsigned char>(uri[k]);
        if (ch == '%' && k + 2u < keyEnd) {
          const auto hexVal = [](char c) noexcept -> int {
            if (c >= '0' && c <= '9') return c - '0';
            if (c >= 'a' && c <= 'f') return c - 'a' + 10;
            if (c >= 'A' && c <= 'F') return c - 'A' + 10;
            return -1;
          };
          const int hi = hexVal(uri[k + 1u]);
          const int lo = hexVal(uri[k + 2u]);
          if (hi >= 0 && lo >= 0) {
            ch = static_cast<unsigned char>((hi << 4) | lo);
            k += 2u;
          }
        }
        if (ch >= 'A' && ch <= 'Z') ch = static_cast<unsigned char>(ch + ('a' - 'A'));
        if (dkLen >= sizeof(decodedKey) - 1u) { tooLong = true; break; }
        decodedKey[dkLen++] = static_cast<char>(ch);
      }
      if (!tooLong) {
        decodedKey[dkLen] = '\0';
        if (std::strcmp(decodedKey, "attach") == 0 || std::strcmp(decodedKey, "attachment") == 0) {
          return true;
        }
      }
    }
    while (pos < uriLen && uri[pos] != '&' && uri[pos] != ';' && uri[pos] != '#') ++pos;
    if (pos < uriLen && (uri[pos] == '&' || uri[pos] == ';')) ++pos;
  }
  return false;
}

bool hasUnsafeShellUriSequences(const char* uri, std::size_t uLen) noexcept {
  for (std::size_t i = 0; i < uLen; ++i) {
    const unsigned char c = static_cast<unsigned char>(uri[i]);
    if (c <= 0x20u || c == 0x7fu || c == '"' || c == '\\' || c == '<' || c == '>' || c == '`') {
      return true;
    }
    // 拦截 Unicode C1 控制字符 (U+0080..U+009F -> UTF-8 0xC2 0x80..0x9F)。
    if (c == 0xC2u && i + 1u < uLen) {
      const unsigned char b1 = static_cast<unsigned char>(uri[i + 1u]);
      if (b1 >= 0x80u && b1 <= 0x9Fu) return true;
    }
    // 拦截 BiDi 双向覆盖与隔离控制字符 (U+202A..U+202E, U+2066..U+2069)。
    if (c == 0xE2u && i + 2u < uLen) {
      const unsigned char b1 = static_cast<unsigned char>(uri[i + 1u]);
      const unsigned char b2 = static_cast<unsigned char>(uri[i + 2u]);
      if (b1 == 0x80u && b2 >= 0xAAu && b2 <= 0xAEu) return true;
      if (b1 == 0x81u && b2 >= 0xA6u && b2 <= 0xA9u) return true;
    }
  }
  return false;
}

}  // namespace

ofsn_status_t shellOpenUri(const ofsn_context_t* auth, const char* uri, std::uint64_t uri_len) noexcept {
  if (uri == nullptr && uri_len != 0) return OFSN_ERR_NULL_PTR;
  if (uri_len == 0) return OFSN_APP_SHELL_ERR_URI_SCHEME_DENIED;
  if (uri_len > kMaxShellUri) return OFSN_APP_SHELL_ERR_PAYLOAD_TOO_LARGE;

  const auto uLen = static_cast<std::size_t>(uri_len);
  if (!is_valid_utf8(reinterpret_cast<const std::uint8_t*>(uri), uLen)
      || hasUnsafeShellUriSequences(uri, uLen)) {
    return OFSN_APP_SHELL_ERR_URI_SCHEME_DENIED;
  }

  std::size_t colon = 0;
  while (colon < uLen && uri[colon] != ':') ++colon;
  if (colon == 0 || colon >= uLen || uri[0] < 'a' || uri[0] > 'z') return OFSN_APP_SHELL_ERR_URI_SCHEME_DENIED;
  for (std::size_t i = 1; i < colon; ++i) {
    const char c = uri[i];
    if (!((c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '+' || c == '.' || c == '-')) {
      return OFSN_APP_SHELL_ERR_URI_SCHEME_DENIED;
    }
  }

  const bool isHttps = colon == 5u && std::memcmp(uri, "https", 5u) == 0;
  const bool isHttp = colon == 4u && std::memcmp(uri, "http", 4u) == 0;
  const bool isMailto = colon == 6u && std::memcmp(uri, "mailto", 6u) == 0;
  if (!isHttps && !isHttp && !isMailto) return OFSN_APP_SHELL_ERR_URI_SCHEME_DENIED;

  const std::size_t afterColon = colon + 1u;
  if (isHttps || isHttp) {
    if (afterColon + 2u >= uLen || uri[afterColon] != '/' || uri[afterColon + 1u] != '/') {
      return OFSN_APP_SHELL_ERR_URI_SCHEME_DENIED;
    }
    const char authFirst = uri[afterColon + 2u];
    if (authFirst == '/' || authFirst == '?' || authFirst == '#' || authFirst == '@') {
      return OFSN_APP_SHELL_ERR_URI_SCHEME_DENIED;
    }
  } else {
    if (afterColon >= uLen || uri[afterColon] == '/' || hasForbiddenMailtoQueryParam(uri, afterColon, uLen)) {
      return OFSN_APP_SHELL_ERR_URI_SCHEME_DENIED;
    }
  }

  constexpr const char* kShellPrefix = "shell://ofsl/";
  constexpr std::size_t kShellPrefixLen = 13u;
  char managedUri[32]{};
  std::memcpy(managedUri, kShellPrefix, kShellPrefixLen);
  std::memcpy(managedUri + kShellPrefixLen, uri, colon);
  const ofsn_status_t authStatus = ofsl::runtime::verifyPlatformManagedOperation(
      auth, "app_shell.shell.open", 20, managedUri, static_cast<std::uint64_t>(kShellPrefixLen + colon));
  if (authStatus != OFSN_OK) return authStatus;

  return pal::openPlatformShellUri(uri, uLen);
}

}  // namespace ofsl::app_shell
