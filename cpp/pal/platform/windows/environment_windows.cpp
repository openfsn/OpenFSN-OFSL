// @aiep ofsl-batch4-fullstack-primitives-and-dag-gate-plan#feature/plan-draft
// Windows 环境变量只读 PAL：通过 GetEnvironmentVariableW 完成 UTF-8 <-> UTF-16W 转换。

#include "../environment_provider.hpp"

#include <cstring>
#include <string>

#if defined(_WIN32)
#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#endif

namespace ofsl::platform::pal {

ofsn_status_t readPlatformEnvironmentVariable(
    const char* name,
    std::size_t nameLen,
    std::int32_t* outSource,
    bool* outExists,
    char* outValue,
    std::size_t outCapacity,
    std::size_t* outValueLen) noexcept {
  if (outSource == nullptr || outExists == nullptr || outValueLen == nullptr) {
    return OFSN_ERR_NULL_PTR;
  }
  *outSource = static_cast<std::int32_t>(CapabilitySource::WINDOWS);
  *outExists = false;
  *outValueLen = 0;
#if defined(_WIN32)
  if (name == nullptr || nameLen == 0 || nameLen > 256) return OFSN_ERR_INVALID_ARG;
  try {
    const int wideNameLen = MultiByteToWideChar(
        CP_UTF8, MB_ERR_INVALID_CHARS, name, static_cast<int>(nameLen), nullptr, 0);
    if (wideNameLen <= 0) return OFSN_ERR_INVALID_ARG;
    std::wstring wideName(static_cast<std::size_t>(wideNameLen), L'\0');
    MultiByteToWideChar(
        CP_UTF8, MB_ERR_INVALID_CHARS, name, static_cast<int>(nameLen), wideName.data(), wideNameLen);

    SetLastError(ERROR_SUCCESS);
    const DWORD required = GetEnvironmentVariableW(wideName.c_str(), nullptr, 0);
    const DWORD err = GetLastError();
    if (required == 0) {
      if (err == ERROR_ENVVAR_NOT_FOUND) {
        *outExists = false;
        return OFSN_OK;
      }
      if (err == ERROR_SUCCESS) {
        *outExists = true;
        *outValueLen = 0;
        return OFSN_OK;
      }
      return OFSN_ERR_INTERNAL;
    }
    if (required > 65536u) return OFSN_ERR_RESOURCE_EXHAUSTED;
    std::wstring wideVal(static_cast<std::size_t>(required), L'\0');
    SetLastError(ERROR_SUCCESS);
    const DWORD actual = GetEnvironmentVariableW(wideName.c_str(), wideVal.data(), required);
    if (actual == 0 && GetLastError() == ERROR_ENVVAR_NOT_FOUND) {
      *outExists = false;
      return OFSN_OK;
    }
    if (actual >= required) return OFSN_ERR_INTERNAL;
    wideVal.resize(static_cast<std::size_t>(actual));
    *outExists = true;
    if (wideVal.empty()) {
      *outValueLen = 0;
      return OFSN_OK;
    }
    const int utf8Len = WideCharToMultiByte(
        CP_UTF8, WC_ERR_INVALID_CHARS, wideVal.data(), static_cast<int>(wideVal.size()),
        nullptr, 0, nullptr, nullptr);
    if (utf8Len <= 0) return OFSN_ERR_INTERNAL;
    const auto needed = static_cast<std::size_t>(utf8Len);
    *outValueLen = needed;
    if (outValue == nullptr || outCapacity < needed) return OFSN_ERR_BUFFER_TOO_SMALL;
    const int written = WideCharToMultiByte(
        CP_UTF8, WC_ERR_INVALID_CHARS, wideVal.data(), static_cast<int>(wideVal.size()),
        outValue, utf8Len, nullptr, nullptr);
    if (written != utf8Len) return OFSN_ERR_INTERNAL;
    return OFSN_OK;
  } catch (...) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  }
#else
  (void)name;
  (void)nameLen;
  (void)outValue;
  (void)outCapacity;
  return OFSN_ERR_NOT_SUPPORTED;
#endif
}

}  // namespace ofsl::platform::pal

#include "signals_runtime_pal.hpp"
