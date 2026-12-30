// @aiep ofsl-plan-0016-v224-app-platform-capabilities#feature/v224-wave1b-app-content-bridge
// macOS 平台深链受控外部打开（无 shell /usr/bin/open）与 _NSGetArgv 脱敏启动深链 PAL 实现（零未授权 STL、零异常）。
#include "../app_deeplink_initial_link_common.hpp"
#include "../app_deeplink_pal.hpp"
#include "../../../c_api/ofsn_app_deeplink.h"

#include <cerrno>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <new>

#if defined(__APPLE__) && defined(__MACH__)
#include <crt_externs.h>
#include <fcntl.h>
#include <sys/types.h>
#include <sys/wait.h>
#include <unistd.h>
#endif

namespace ofsl::pal::app_deeplink {
namespace {

constexpr std::uint64_t kMaxUriBytes = 65536ULL;

}  // namespace

ofsn_status_t open_external_uri(
    const char* sanitized_uri,
    std::uint64_t sanitized_uri_len) noexcept {
  if (sanitized_uri == nullptr && sanitized_uri_len != 0ULL) return OFSN_ERR_NULL_PTR;
  if (sanitized_uri_len == 0ULL) return OFSN_APP_DEEPLINK_ERR_INVALID_URI;
  if (sanitized_uri_len > kMaxUriBytes) return OFSN_APP_DEEPLINK_ERR_URI_TOO_LONG;
#if defined(__APPLE__) && defined(__MACH__)
  const auto len = static_cast<std::size_t>(sanitized_uri_len);
  // 防御性拒绝前导 '-' 及危险控制字符，防范命令行选项注入。
  if (sanitized_uri[0] == '-') return OFSN_APP_DEEPLINK_ERR_INVALID_URI;
  for (std::size_t i = 0U; i < len; ++i) {
    const unsigned char c = static_cast<unsigned char>(sanitized_uri[i]);
    if (c <= 0x20U || c == 0x7FU || c == '"' || c == '\\' || c == '`') {
      return OFSN_APP_DEEPLINK_ERR_INVALID_URI;
    }
  }
  char* uriCopy = new (std::nothrow) char[len + 1U];
  if (uriCopy == nullptr) return OFSN_ERR_RESOURCE_EXHAUSTED;
  std::memcpy(uriCopy, sanitized_uri, len);
  uriCopy[len] = '\0';

  const pid_t pid = ::fork();
  if (pid < 0) {
    delete[] uriCopy;
    return OFSN_APP_DEEPLINK_ERR_OPEN_FAILED;
  }
  if (pid == 0) {
    const int devNull = ::open("/dev/null", O_RDWR);
    if (devNull >= 0) {
      ::dup2(devNull, STDIN_FILENO);
      ::dup2(devNull, STDOUT_FILENO);
      ::dup2(devNull, STDERR_FILENO);
      if (devNull > STDERR_FILENO) ::close(devNull);
    }
    char* const argv[] = {
        const_cast<char*>("/usr/bin/open"),
        const_cast<char*>("--"),
        uriCopy,
        nullptr,
    };
    ::execv("/usr/bin/open", argv);
    ::_exit(127);
  }
  int st = 0;
  while (::waitpid(pid, &st, 0) < 0 && errno == EINTR) {}
  delete[] uriCopy;
  return (WIFEXITED(st) && WEXITSTATUS(st) == 0)
             ? OFSN_OK
             : OFSN_APP_DEEPLINK_ERR_OPEN_FAILED;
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
#if defined(__APPLE__) && defined(__MACH__)
  int* argcPtr = _NSGetArgc();
  char*** argvPtr = _NSGetArgv();
  if (argcPtr != nullptr && argvPtr != nullptr && *argvPtr != nullptr && *argcPtr > 1) {
    const int argc = *argcPtr;
    char** argv = *argvPtr;
    for (int i = 1; i < argc; ++i) {
      const char* arg = argv[i];
      if (arg == nullptr || arg[0] == '\0') continue;
      // 有界测长，避免对超长参数做无界扫描。
      std::size_t argLen = 0U;
      while (argLen <= static_cast<std::size_t>(detail::kMaxInitialLinkUriBytes) &&
             arg[argLen] != '\0') {
        ++argLen;
      }
      if (argLen == 0U ||
          static_cast<std::uint64_t>(argLen) > detail::kMaxInitialLinkUriBytes) {
        continue;
      }
      ofsn_status_t matchStatus = OFSN_OK;
      if (detail::tryEncodeInitialLinkCandidateJson(
              arg, argLen, out_buf, out_cap, out_len, &matchStatus)) {
        return matchStatus;
      }
    }
  }
#endif
  return detail::encodeEmptyInitialLinkJson(out_buf, out_cap, out_len);
}

}  // namespace ofsl::pal::app_deeplink
