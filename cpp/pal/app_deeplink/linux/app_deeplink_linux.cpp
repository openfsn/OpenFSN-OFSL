// @aiep ofsl-plan-0016-v224-app-platform-capabilities#feature/v224-wave1b-app-content-bridge
// Linux 平台深链受控外部打开（无 shell execv xdg-open + 无头守卫）与 /proc/self/cmdline 脱敏启动深链 PAL 实现（零未授权 STL、零异常）。
#include "../app_deeplink_initial_link_common.hpp"
#include "../app_deeplink_pal.hpp"
#include "../../../c_api/ofsn_app_deeplink.h"

#include <cerrno>
#include <cstddef>
#include <cstdint>
#include <cstdlib>
#include <cstring>
#include <new>

#if defined(__linux__)
#include <fcntl.h>
#include <sys/types.h>
#include <sys/wait.h>
#include <unistd.h>
#endif

namespace ofsl::pal::app_deeplink {
namespace {

constexpr std::uint64_t kMaxUriBytes = 65536ULL;
constexpr std::size_t kMaxProcCmdlineBytes = 256U * 1024U;

#if defined(__linux__)

bool hasDesktopSession() noexcept {
  const char* d = std::getenv("DISPLAY");
  const char* w = std::getenv("WAYLAND_DISPLAY");
  return (d != nullptr && d[0] != '\0') || (w != nullptr && w[0] != '\0');
}

const char* resolveTrustedXdgOpen() noexcept {
  static constexpr const char* kPaths[] = {"/usr/bin/xdg-open", "/bin/xdg-open"};
  for (const char* p : kPaths) {
    if (::access(p, X_OK) == 0) return p;
  }
  return nullptr;
}

#endif

}  // namespace

ofsn_status_t open_external_uri(
    const char* sanitized_uri,
    std::uint64_t sanitized_uri_len) noexcept {
  if (sanitized_uri == nullptr && sanitized_uri_len != 0ULL) return OFSN_ERR_NULL_PTR;
  if (sanitized_uri_len == 0ULL) return OFSN_APP_DEEPLINK_ERR_INVALID_URI;
  if (sanitized_uri_len > kMaxUriBytes) return OFSN_APP_DEEPLINK_ERR_URI_TOO_LONG;
#if defined(__linux__)
  const auto len = static_cast<std::size_t>(sanitized_uri_len);
  // 防御性拒绝以 '-' 开头的参数，防范 xdg-open 选项注入。
  if (sanitized_uri[0] == '-') return OFSN_APP_DEEPLINK_ERR_INVALID_URI;
  for (std::size_t i = 0U; i < len; ++i) {
    const unsigned char c = static_cast<unsigned char>(sanitized_uri[i]);
    if (c <= 0x20U || c == 0x7FU || c == '"' || c == '\\' || c == '`') {
      return OFSN_APP_DEEPLINK_ERR_INVALID_URI;
    }
  }
  if (!hasDesktopSession()) return OFSN_APP_DEEPLINK_ERR_HEADLESS_SESSION;
  const char* xdgOpen = resolveTrustedXdgOpen();
  if (xdgOpen == nullptr) return OFSN_APP_DEEPLINK_ERR_OPEN_FAILED;

  char* uriCopy = new (std::nothrow) char[len + 1U];
  if (uriCopy == nullptr) return OFSN_ERR_RESOURCE_EXHAUSTED;
  std::memcpy(uriCopy, sanitized_uri, len);
  uriCopy[len] = '\0';

  int errPipe[2] = {-1, -1};
  if (::pipe2(errPipe, O_CLOEXEC) != 0) {
    delete[] uriCopy;
    return OFSN_APP_DEEPLINK_ERR_OPEN_FAILED;
  }
  const pid_t midPid = ::fork();
  if (midPid < 0) {
    ::close(errPipe[0]);
    ::close(errPipe[1]);
    delete[] uriCopy;
    return OFSN_APP_DEEPLINK_ERR_OPEN_FAILED;
  }
  if (midPid == 0) {
    ::close(errPipe[0]);
    const pid_t grandPid = ::fork();
    if (grandPid < 0) {
      const int e = errno;
      const ssize_t unused = ::write(errPipe[1], &e, sizeof(e));
      static_cast<void>(unused);
      ::_exit(127);
    }
    if (grandPid > 0) ::_exit(0);
    const int devNull = ::open("/dev/null", O_RDWR);
    if (devNull >= 0) {
      ::dup2(devNull, STDIN_FILENO);
      ::dup2(devNull, STDOUT_FILENO);
      ::dup2(devNull, STDERR_FILENO);
      if (devNull > STDERR_FILENO) ::close(devNull);
    }
    char* const argv[] = {const_cast<char*>(xdgOpen), uriCopy, nullptr};
    ::execv(xdgOpen, argv);
    const int e = errno;
    const ssize_t unused = ::write(errPipe[1], &e, sizeof(e));
    static_cast<void>(unused);
    ::_exit(127);
  }
  ::close(errPipe[1]);
  int st = 0;
  while (::waitpid(midPid, &st, 0) < 0 && errno == EINTR) {}
  int execErr = 0;
  ssize_t r = 0;
  do {
    r = ::read(errPipe[0], &execErr, sizeof(execErr));
  } while (r < 0 && errno == EINTR);
  ::close(errPipe[0]);
  delete[] uriCopy;
  return (WIFEXITED(st) && WEXITSTATUS(st) == 0 && r == 0)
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
#if defined(__linux__)
  const int fd = ::open("/proc/self/cmdline", O_RDONLY | O_CLOEXEC | O_NOFOLLOW);
  if (fd < 0) {
    return detail::encodeEmptyInitialLinkJson(out_buf, out_cap, out_len);
  }

  // 有界读取 /proc/self/cmdline，防止超大启动参数引起无界内存分配。
  char* rawBuf = new (std::nothrow) char[kMaxProcCmdlineBytes];
  if (rawBuf == nullptr) {
    ::close(fd);
    *out_len = 0ULL;
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  }

  std::size_t totalRead = 0U;
  bool truncated = false;
  while (totalRead < kMaxProcCmdlineBytes) {
    const ssize_t n = ::read(fd, rawBuf + totalRead, kMaxProcCmdlineBytes - totalRead);
    if (n < 0) {
      if (errno == EINTR) continue;
      break;
    }
    if (n == 0) break;
    totalRead += static_cast<std::size_t>(n);
  }
  if (totalRead == kMaxProcCmdlineBytes) {
    char probe = '\0';
    const ssize_t extra = ::read(fd, &probe, 1U);
    if (extra > 0) truncated = true;
  }
  ::close(fd);

  // 按 NUL 分隔遍历 argv，强制跳过 argv[0]。
  std::size_t pos = 0U;
  std::size_t argIndex = 0U;
  while (pos < totalRead) {
    std::size_t end = pos;
    while (end < totalRead && rawBuf[end] != '\0') ++end;
    const bool tokenHasTerminator = (end < totalRead && rawBuf[end] == '\0');
    const std::size_t tokLen = end - pos;

    if (argIndex >= 1U && tokLen > 0U && !(truncated && !tokenHasTerminator)) {
      ofsn_status_t matchStatus = OFSN_OK;
      if (detail::tryEncodeInitialLinkCandidateJson(
              rawBuf + pos, tokLen, out_buf, out_cap, out_len, &matchStatus)) {
        delete[] rawBuf;
        return matchStatus;
      }
    }
    ++argIndex;
    pos = tokenHasTerminator ? (end + 1U) : totalRead;
  }

  delete[] rawBuf;
#endif
  return detail::encodeEmptyInitialLinkJson(out_buf, out_cap, out_len);
}

}  // namespace ofsl::pal::app_deeplink
