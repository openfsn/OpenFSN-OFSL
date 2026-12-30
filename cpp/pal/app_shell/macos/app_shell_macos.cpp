// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2d-platform-split-and-6d
// macOS app_shell PAL 实现：pbpaste/pbcopy 剪贴板、osascript 隔离参数通知与 /usr/bin/open 外部 URI 唤起。

#include "../app_shell_provider.hpp"
#include "../../../c_api/ofsn_app_shell.h"

#include <cerrno>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <ctime>
#include <new>
#include <string>

#if defined(__APPLE__) && defined(__MACH__)
#include <fcntl.h>
#include <poll.h>
#include <signal.h>
#include <sys/types.h>
#include <sys/wait.h>
#include <unistd.h>
#endif

namespace ofsl::app_shell::pal {
namespace {

constexpr std::size_t kMaxClipboardBytes = 4u * 1024u * 1024u;
constexpr std::size_t kMaxNotifTitleBytes = 256u;
constexpr std::size_t kMaxNotifBodyBytes = 4096u;
constexpr std::size_t kMaxNotifSubtitleBytes = 256u;
constexpr std::size_t kMaxNotifTagBytes = 128u;
constexpr std::size_t kMaxShellUriBytes = 4096u;

bool hasControlChars(const char* ptr, std::size_t len) noexcept {
  for (std::size_t i = 0; i < len; ++i) {
    const unsigned char c = static_cast<unsigned char>(ptr[i]);
    if (c < 0x20u || c == 0x7fu) return true;
  }
  return false;
}

bool startsWithAsciiCI(const char* s, std::size_t len, const char* p, std::size_t pLen) noexcept {
  if (len < pLen) return false;
  for (std::size_t i = 0; i < pLen; ++i) {
    char a = s[i];
    char b = p[i];
    if (a >= 'A' && a <= 'Z') a = static_cast<char>(a + ('a' - 'A'));
    if (b >= 'A' && b <= 'Z') b = static_cast<char>(b + ('a' - 'A'));
    if (a != b) return false;
  }
  return true;
}

bool isAllowedShellUri(const char* uri, std::size_t uriLen) noexcept {
  if (uri == nullptr || uriLen == 0 || hasControlChars(uri, uriLen)) return false;
  if (startsWithAsciiCI(uri, uriLen, "https://", 8)) return uriLen > 8;
  if (startsWithAsciiCI(uri, uriLen, "http://", 7)) return uriLen > 7;
  if (startsWithAsciiCI(uri, uriLen, "mailto:", 7)) return uriLen > 7;
  return false;
}

#if defined(__APPLE__) && defined(__MACH__)

bool hasEmbeddedNul(const char* ptr, std::size_t len) noexcept {
  return len > 0 && ptr != nullptr && std::memchr(ptr, '\0', len) != nullptr;
}

std::int64_t monotonicMs() noexcept {
  struct timespec ts{};
  if (::clock_gettime(CLOCK_MONOTONIC, &ts) != 0) return 0;
  return static_cast<std::int64_t>(ts.tv_sec) * 1000
      + static_cast<std::int64_t>(ts.tv_nsec) / 1000000;
}

void closeIfOpen(int& fd) noexcept {
  if (fd >= 0) { ::close(fd); fd = -1; }
}

bool createCloexecPipe(int fds[2]) noexcept {
  if (::pipe(fds) != 0) return false;
  if (::fcntl(fds[0], F_SETFD, FD_CLOEXEC) != 0 || ::fcntl(fds[1], F_SETFD, FD_CLOEXEC) != 0) {
    closeIfOpen(fds[0]); closeIfOpen(fds[1]);
    return false;
  }
  return true;
}

void setNonBlocking(int fd) noexcept {
  const int flags = ::fcntl(fd, F_GETFL, 0);
  if (flags >= 0) ::fcntl(fd, F_SETFL, flags | O_NONBLOCK);
}

class ScopedSigpipeMask final {
public:
  ScopedSigpipeMask() noexcept {
    sigset_t set;
    sigemptyset(&set);
    sigaddset(&set, SIGPIPE);
    sigemptyset(&oldSet_);
    if (::pthread_sigmask(SIG_BLOCK, &set, &oldSet_) == 0) {
      active_ = true;
      wasBlocked_ = (sigismember(&oldSet_, SIGPIPE) == 1);
    }
  }
  ~ScopedSigpipeMask() noexcept {
    if (!active_) return;
    if (!wasBlocked_) {
      sigset_t pending;
      sigemptyset(&pending);
      if (::sigpending(&pending) == 0 && sigismember(&pending, SIGPIPE) == 1) {
        sigset_t set;
        sigemptyset(&set);
        sigaddset(&set, SIGPIPE);
        int sig = 0;
        ::sigwait(&set, &sig);
      }
    }
    ::pthread_sigmask(SIG_SETMASK, &oldSet_, nullptr);
  }
  ScopedSigpipeMask(const ScopedSigpipeMask&) = delete;
  ScopedSigpipeMask& operator=(const ScopedSigpipeMask&) = delete;

private:
  bool active_ = false;
  bool wasBlocked_ = false;
  sigset_t oldSet_{};
};

struct SubprocessResult final {
  bool execFailed = false;
  int exitCode = -1;
  bool timedOut = false;
  bool tooLarge = false;
  std::string stdoutData;
};

SubprocessResult runSubprocess(
    const char* const argv[],
    bool useStdinPipe,
    const std::uint8_t* stdinData,
    std::size_t stdinLen,
    bool captureStdout,
    std::size_t maxStdoutBytes,
    int timeoutMs) {
  SubprocessResult res;
  int errPipe[2] = {-1, -1};
  int inPipe[2] = {-1, -1};
  int outPipe[2] = {-1, -1};

  if (!createCloexecPipe(errPipe)
      || (useStdinPipe && !createCloexecPipe(inPipe))
      || (captureStdout && !createCloexecPipe(outPipe))) {
    closeIfOpen(errPipe[0]); closeIfOpen(errPipe[1]);
    closeIfOpen(inPipe[0]); closeIfOpen(inPipe[1]);
    closeIfOpen(outPipe[0]); closeIfOpen(outPipe[1]);
    res.execFailed = true;
    return res;
  }

  const pid_t pid = ::fork();
  if (pid < 0) {
    closeIfOpen(errPipe[0]); closeIfOpen(errPipe[1]);
    closeIfOpen(inPipe[0]); closeIfOpen(inPipe[1]);
    closeIfOpen(outPipe[0]); closeIfOpen(outPipe[1]);
    res.execFailed = true;
    return res;
  }

  if (pid == 0) {
    if (errPipe[0] >= 0) ::close(errPipe[0]);
    if (inPipe[1] >= 0) ::close(inPipe[1]);
    if (outPipe[0] >= 0) ::close(outPipe[0]);
    const int devNull = ::open("/dev/null", O_RDWR);
    if (useStdinPipe) {
      if (::dup2(inPipe[0], STDIN_FILENO) < 0) ::_exit(127);
      if (inPipe[0] != STDIN_FILENO) ::close(inPipe[0]);
      else ::fcntl(STDIN_FILENO, F_SETFD, 0);
    } else if (devNull >= 0) {
      ::dup2(devNull, STDIN_FILENO);
    }
    if (captureStdout) {
      if (::dup2(outPipe[1], STDOUT_FILENO) < 0) ::_exit(127);
      if (outPipe[1] != STDOUT_FILENO) ::close(outPipe[1]);
      else ::fcntl(STDOUT_FILENO, F_SETFD, 0);
    } else if (devNull >= 0) {
      ::dup2(devNull, STDOUT_FILENO);
    }
    if (devNull >= 0) {
      ::dup2(devNull, STDERR_FILENO);
      if (devNull > STDERR_FILENO) ::close(devNull);
    }
    ::execvp(argv[0], const_cast<char* const*>(argv));
    const int err = errno;
    const ssize_t unused = ::write(errPipe[1], &err, sizeof(err));
    static_cast<void>(unused);
    ::_exit(127);
  }

  closeIfOpen(errPipe[1]); closeIfOpen(inPipe[0]); closeIfOpen(outPipe[1]);

  int execErr = 0;
  std::size_t errGot = 0;
  while (errGot < sizeof(execErr)) {
    const ssize_t n = ::read(errPipe[0], reinterpret_cast<char*>(&execErr) + errGot, sizeof(execErr) - errGot);
    if (n > 0) errGot += static_cast<std::size_t>(n);
    else if (n == 0 || errno != EINTR) break;
  }
  closeIfOpen(errPipe[0]);
  if (errGot == sizeof(execErr) && execErr != 0) {
    closeIfOpen(inPipe[1]); closeIfOpen(outPipe[0]);
    int st = 0;
    while (::waitpid(pid, &st, 0) < 0 && errno == EINTR) {}
    res.execFailed = true;
    return res;
  }

  const std::int64_t deadline = monotonicMs() + timeoutMs;
  if (useStdinPipe) {
    ScopedSigpipeMask sigMask;
    setNonBlocking(inPipe[1]);
    std::size_t off = 0;
    while (off < stdinLen) {
      const std::int64_t rem = deadline - monotonicMs();
      if (rem <= 0) { res.timedOut = true; break; }
      struct pollfd pfd{inPipe[1], POLLOUT, 0};
      const int pr = ::poll(&pfd, 1, static_cast<int>(rem));
      if (pr < 0) { if (errno == EINTR) continue; break; }
      if (pr == 0) { res.timedOut = true; break; }
      const ssize_t w = ::write(inPipe[1], stdinData + off, stdinLen - off);
      if (w > 0) off += static_cast<std::size_t>(w);
      else if (w < 0 && errno != EINTR && errno != EAGAIN && errno != EWOULDBLOCK) break;
    }
    closeIfOpen(inPipe[1]);
  }

  if (captureStdout) {
    setNonBlocking(outPipe[0]);
    char buf[16384]{};
    for (bool eof = false; !eof;) {
      const std::int64_t rem = deadline - monotonicMs();
      if (rem <= 0) { res.timedOut = true; break; }
      struct pollfd pfd{outPipe[0], POLLIN, 0};
      const int pr = ::poll(&pfd, 1, static_cast<int>(rem));
      if (pr < 0) { if (errno == EINTR) continue; break; }
      if (pr == 0) { res.timedOut = true; break; }
      for (;;) {
        const ssize_t r = ::read(outPipe[0], buf, sizeof(buf));
        if (r > 0) {
          const auto got = static_cast<std::size_t>(r);
          if (res.stdoutData.size() + got > maxStdoutBytes) { res.tooLarge = true; eof = true; break; }
          res.stdoutData.append(buf, got);
        } else if (r == 0) { eof = true; break; }
        else if (errno == EINTR) continue;
        else if (errno == EAGAIN || errno == EWOULDBLOCK) break;
        else { eof = true; break; }
      }
    }
    closeIfOpen(outPipe[0]);
  }

  int status = 0;
  bool reaped = false;
  if (!res.tooLarge && !res.timedOut) {
    for (;;) {
      const pid_t w = ::waitpid(pid, &status, WNOHANG);
      if (w == pid || (w < 0 && errno != EINTR)) { reaped = true; break; }
      const std::int64_t rem = deadline - monotonicMs();
      if (rem <= 0) { res.timedOut = true; break; }
      ::poll(nullptr, 0, rem > 10 ? 10 : static_cast<int>(rem));
    }
  }
  if (!reaped) {
    ::kill(pid, SIGKILL);
    while (::waitpid(pid, &status, 0) < 0 && errno == EINTR) {}
  } else if (WIFEXITED(status)) {
    res.exitCode = WEXITSTATUS(status);
  }
  return res;
}

bool launchDetachedSubprocess(const char* const argv[], int timeoutMs) noexcept {
  int errP[2] = {-1, -1};
  if (!createCloexecPipe(errP)) return false;
  const pid_t midPid = ::fork();
  if (midPid < 0) {
    closeIfOpen(errP[0]);
    closeIfOpen(errP[1]);
    return false;
  }
  if (midPid == 0) {
    ::close(errP[0]);
    const pid_t grandPid = ::fork();
    if (grandPid < 0) {
      const int err = errno;
      const ssize_t unused = ::write(errP[1], &err, sizeof(err));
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
    ::execvp(argv[0], const_cast<char* const*>(argv));
    const int err = errno;
    const ssize_t unused = ::write(errP[1], &err, sizeof(err));
    static_cast<void>(unused);
    ::_exit(127);
  }
  closeIfOpen(errP[1]);
  int midSt = 0;
  while (::waitpid(midPid, &midSt, 0) < 0 && errno == EINTR) {}

  setNonBlocking(errP[0]);
  const std::int64_t deadline = monotonicMs() + timeoutMs;
  int execErr = 0;
  std::size_t errGot = 0;
  bool gotEof = false;
  while (errGot < sizeof(execErr)) {
    const std::int64_t rem = deadline - monotonicMs();
    if (rem <= 0) break;
    struct pollfd pfd{errP[0], POLLIN, 0};
    const int pr = ::poll(&pfd, 1, static_cast<int>(rem));
    if (pr < 0) {
      if (errno == EINTR) continue;
      break;
    }
    if (pr == 0) break;
    const ssize_t n = ::read(
        errP[0],
        reinterpret_cast<char*>(&execErr) + errGot,
        sizeof(execErr) - errGot);
    if (n > 0) errGot += static_cast<std::size_t>(n);
    else if (n == 0) { gotEof = true; break; }
    else if (errno != EINTR && errno != EAGAIN && errno != EWOULDBLOCK) break;
  }
  closeIfOpen(errP[0]);
  const bool midOk = WIFEXITED(midSt) && WEXITSTATUS(midSt) == 0;
  return midOk && gotEof && errGot == 0;
}

ofsn_status_t readMacClipboardImpl(
    bool* outHas, std::uint8_t* outBuf, std::size_t outCap, std::size_t* outLen) {
  if (outHas == nullptr || outLen == nullptr) return OFSN_ERR_NULL_PTR;
  if (outBuf == nullptr && outCap != 0) return OFSN_ERR_NULL_PTR;
  *outHas = false;
  *outLen = 0;
  const char* const argv[] = {"/usr/bin/pbpaste", nullptr};
  const SubprocessResult res = runSubprocess(argv, false, nullptr, 0, true, kMaxClipboardBytes, 2500);
  if (res.tooLarge) return OFSN_APP_SHELL_ERR_PAYLOAD_TOO_LARGE;
  if (res.execFailed || res.timedOut || res.exitCode != 0) return OFSN_APP_SHELL_ERR_CLIPBOARD_UNAVAILABLE;
  if (res.stdoutData.empty()) return OFSN_OK;
  *outHas = true;
  *outLen = res.stdoutData.size();
  if (outBuf == nullptr || outCap < res.stdoutData.size()) return OFSN_ERR_BUFFER_TOO_SMALL;
  std::memcpy(outBuf, res.stdoutData.data(), res.stdoutData.size());
  return OFSN_OK;
}

ofsn_status_t writeMacClipboardImpl(const std::uint8_t* data, std::size_t dataLen) {
  if (data == nullptr && dataLen != 0) return OFSN_ERR_NULL_PTR;
  if (dataLen > kMaxClipboardBytes) return OFSN_APP_SHELL_ERR_PAYLOAD_TOO_LARGE;
  const char* const argv[] = {"/usr/bin/pbcopy", nullptr};
  const SubprocessResult res = runSubprocess(argv, true, data, dataLen, false, 0, 2500);
  if (res.execFailed || res.timedOut || res.exitCode != 0) return OFSN_APP_SHELL_ERR_CLIPBOARD_UNAVAILABLE;
  return OFSN_OK;
}

#endif  // defined(__APPLE__) && defined(__MACH__)

}  // namespace

ofsn_status_t readPlatformClipboardText(
    bool* outHasText, char* outBuf, std::size_t outCap, std::size_t* outLen) noexcept {
#if defined(__APPLE__) && defined(__MACH__)
  try {
    return readMacClipboardImpl(outHasText, reinterpret_cast<std::uint8_t*>(outBuf), outCap, outLen);
  } catch (const std::bad_alloc&) { return OFSN_ERR_RESOURCE_EXHAUSTED; }
  catch (...) { return OFSN_ERR_INTERNAL; }
#else
  if (outHasText != nullptr) *outHasText = false;
  if (outLen != nullptr) *outLen = 0;
  static_cast<void>(outBuf); static_cast<void>(outCap);
  return OFSN_ERR_NOT_SUPPORTED;
#endif
}

ofsn_status_t writePlatformClipboardText(const char* text, std::size_t textLen) noexcept {
#if defined(__APPLE__) && defined(__MACH__)
  try {
    return writeMacClipboardImpl(reinterpret_cast<const std::uint8_t*>(text), textLen);
  } catch (const std::bad_alloc&) { return OFSN_ERR_RESOURCE_EXHAUSTED; }
  catch (...) { return OFSN_ERR_INTERNAL; }
#else
  static_cast<void>(text); static_cast<void>(textLen);
  return OFSN_ERR_NOT_SUPPORTED;
#endif
}

ofsn_status_t readPlatformClipboardBytes(
    bool* outHasData, std::uint8_t* outBuf, std::size_t outCap, std::size_t* outLen) noexcept {
#if defined(__APPLE__) && defined(__MACH__)
  try {
    return readMacClipboardImpl(outHasData, outBuf, outCap, outLen);
  } catch (const std::bad_alloc&) { return OFSN_ERR_RESOURCE_EXHAUSTED; }
  catch (...) { return OFSN_ERR_INTERNAL; }
#else
  if (outHasData != nullptr) *outHasData = false;
  if (outLen != nullptr) *outLen = 0;
  static_cast<void>(outBuf); static_cast<void>(outCap);
  return OFSN_ERR_NOT_SUPPORTED;
#endif
}

ofsn_status_t writePlatformClipboardBytes(const std::uint8_t* data, std::size_t dataLen) noexcept {
#if defined(__APPLE__) && defined(__MACH__)
  try {
    return writeMacClipboardImpl(data, dataLen);
  } catch (const std::bad_alloc&) { return OFSN_ERR_RESOURCE_EXHAUSTED; }
  catch (...) { return OFSN_ERR_INTERNAL; }
#else
  static_cast<void>(data); static_cast<void>(dataLen);
  return OFSN_ERR_NOT_SUPPORTED;
#endif
}

ofsn_status_t sendPlatformNotification(
    const char* title, std::size_t titleLen, const char* body, std::size_t bodyLen,
    const char* subtitle, std::size_t subtitleLen, const char* tag, std::size_t tagLen,
    bool silent, std::int32_t* outSource, bool* outDelivered,
    char* outIdBuf, std::size_t outIdCap, std::size_t* outIdLen) noexcept {
  if (outSource == nullptr || outDelivered == nullptr || outIdLen == nullptr) return OFSN_ERR_NULL_PTR;
  *outSource = static_cast<std::int32_t>(AppShellSource::MACOS);
  *outDelivered = false;
  *outIdLen = 0;
  if ((title == nullptr && titleLen != 0) || (body == nullptr && bodyLen != 0)
      || (subtitle == nullptr && subtitleLen != 0) || (tag == nullptr && tagLen != 0)
      || (outIdBuf == nullptr && outIdCap != 0)) {
    return OFSN_ERR_NULL_PTR;
  }
#if defined(__APPLE__) && defined(__MACH__)
  try {
    if (titleLen > kMaxNotifTitleBytes || bodyLen > kMaxNotifBodyBytes
        || subtitleLen > kMaxNotifSubtitleBytes || tagLen > kMaxNotifTagBytes) {
      return OFSN_APP_SHELL_ERR_PAYLOAD_TOO_LARGE;
    }
    if (hasEmbeddedNul(title, titleLen) || hasEmbeddedNul(body, bodyLen)
        || hasEmbeddedNul(subtitle, subtitleLen) || hasEmbeddedNul(tag, tagLen)) {
      return OFSN_ERR_INVALID_ARG;
    }
    const std::string titleStr(title != nullptr ? title : "", titleLen);
    const std::string bodyStr(body != nullptr ? body : "", bodyLen);
    const std::string subtitleStr(subtitle != nullptr ? subtitle : "", subtitleLen);
    const char* const argv[] = {
        "/usr/bin/osascript",
        "-e", "on run argv",
        "-e", "display notification (item 2 of argv) with title (item 1 of argv) subtitle (item 3 of argv)",
        "-e", "end run",
        "--", titleStr.c_str(), bodyStr.c_str(), subtitleStr.c_str(), nullptr};
    static_cast<void>(silent);
    const SubprocessResult res = runSubprocess(argv, false, nullptr, 0, false, 0, 3000);
    if (!res.execFailed && !res.timedOut && res.exitCode == 0) {
      *outDelivered = true;
      return OFSN_OK;
    }
    return OFSN_APP_SHELL_ERR_NOTIFICATION_UNAVAILABLE;
  } catch (const std::bad_alloc&) { return OFSN_ERR_RESOURCE_EXHAUSTED; }
  catch (...) { return OFSN_ERR_INTERNAL; }
#else
  static_cast<void>(silent);
  return OFSN_ERR_NOT_SUPPORTED;
#endif
}

ofsn_status_t openPlatformShellUri(const char* uri, std::size_t uriLen) noexcept {
  if (uri == nullptr && uriLen != 0) return OFSN_ERR_NULL_PTR;
  if (uriLen > kMaxShellUriBytes) return OFSN_APP_SHELL_ERR_PAYLOAD_TOO_LARGE;
  if (uriLen == 0 || !isAllowedShellUri(uri, uriLen)) return OFSN_APP_SHELL_ERR_URI_SCHEME_DENIED;
#if defined(__APPLE__) && defined(__MACH__)
  try {
    const std::string uriStr(uri, uriLen);
    const char* const argv[] = {"/usr/bin/open", "--", uriStr.c_str(), nullptr};
    return launchDetachedSubprocess(argv, 3000) ? OFSN_OK : OFSN_APP_SHELL_ERR_LAUNCH_FAILED;
  } catch (const std::bad_alloc&) { return OFSN_ERR_RESOURCE_EXHAUSTED; }
  catch (...) { return OFSN_ERR_INTERNAL; }
#else
  return OFSN_ERR_NOT_SUPPORTED;
#endif
}

bool isPlatformForegroundFocused() noexcept {
#if defined(__APPLE__) && defined(__MACH__)
  if (::isatty(STDIN_FILENO) != 0) {
    const pid_t fgPgrp = ::tcgetpgrp(STDIN_FILENO);
    return fgPgrp > 0 && fgPgrp == ::getpgrp();
  }
  return false;
#else
  return false;
#endif
}

ofsn_status_t listPlatformClipboardFormats(
    bool* outHasText, bool* outHasHtml, bool* outHasBytes,
    bool* outHasImagePng, bool* outHasUriList, bool* outHasOther) noexcept {
  if (!outHasText || !outHasHtml || !outHasBytes || !outHasImagePng || !outHasUriList || !outHasOther) {
    return OFSN_ERR_NULL_PTR;
  }
  *outHasText = false; *outHasHtml = false; *outHasBytes = false;
  *outHasImagePng = false; *outHasUriList = false; *outHasOther = false;
#if defined(__APPLE__) && defined(__MACH__)
  try {
    const char* const argv[] = {"/usr/bin/pbpaste", nullptr};
    const SubprocessResult res = runSubprocess(argv, false, nullptr, 0, true, 65536U, 2500);
    if (res.execFailed || res.timedOut) return OFSN_APP_SHELL_ERR_CLIPBOARD_UNAVAILABLE;
    if (res.exitCode == 0 && !res.stdoutData.empty()) {
      *outHasText = true;
      if (res.stdoutData.find('<') != std::string::npos && res.stdoutData.find('>') != std::string::npos) {
        *outHasHtml = true;
      }
    }
    return OFSN_OK;
  } catch (...) { return OFSN_ERR_RESOURCE_EXHAUSTED; }
#else
  return OFSN_ERR_NOT_SUPPORTED;
#endif
}

ofsn_status_t writePlatformClipboardHtml(
    const char* sanitizedHtml, std::size_t htmlLen,
    const char* plainText, std::size_t plainTextLen, bool hasPlainText,
    bool* outWrotePlainTextFallback) noexcept {
  if (outWrotePlainTextFallback != nullptr) *outWrotePlainTextFallback = false;
  if ((sanitizedHtml == nullptr && htmlLen != 0U) || (hasPlainText && plainText == nullptr && plainTextLen != 0U)) {
    return OFSN_ERR_NULL_PTR;
  }
  if (htmlLen > kMaxClipboardBytes || (hasPlainText && plainTextLen > kMaxClipboardBytes)) {
    return OFSN_APP_SHELL_ERR_PAYLOAD_TOO_LARGE;
  }
#if defined(__APPLE__) && defined(__MACH__)
  try {
    // pbcopy 仅写入 HTML 主负载，未独立写入纯文本回退，故诚实保持 outWrotePlainTextFallback=false。
    return writeMacClipboardImpl(reinterpret_cast<const std::uint8_t*>(sanitizedHtml), htmlLen);
  } catch (const std::bad_alloc&) { return OFSN_ERR_RESOURCE_EXHAUSTED; }
  catch (...) { return OFSN_ERR_INTERNAL; }
#else
  return OFSN_ERR_NOT_SUPPORTED;
#endif
}

ofsn_status_t readPlatformClipboardHtml(
    bool* outHasHtml, char* outHtmlBuf, std::size_t outHtmlCap, std::size_t* outHtmlLen,
    bool* outHasPlainText, char* outPlainBuf, std::size_t outPlainCap, std::size_t* outPlainLen,
    std::int32_t* outSource) noexcept {
  if (!outHasHtml || !outHtmlLen || !outHasPlainText || !outPlainLen || !outSource) {
    return OFSN_ERR_NULL_PTR;
  }
  *outHasHtml = false; *outHtmlLen = 0U;
  *outHasPlainText = false; *outPlainLen = 0U;
  *outSource = static_cast<std::int32_t>(AppShellSource::MACOS);
#if defined(__APPLE__) && defined(__MACH__)
  try {
    const ofsn_status_t st = readMacClipboardImpl(
        outHasHtml, reinterpret_cast<std::uint8_t*>(outHtmlBuf), outHtmlCap, outHtmlLen);
    if ((st == OFSN_OK || st == OFSN_ERR_BUFFER_TOO_SMALL) && *outHasHtml) {
      *outHasPlainText = true;
      *outPlainLen = *outHtmlLen;
      const bool plainTooSmall = (*outPlainLen > 0U && (outPlainBuf == nullptr || outPlainCap < *outPlainLen));
      if (st == OFSN_ERR_BUFFER_TOO_SMALL || plainTooSmall) {
        return OFSN_ERR_BUFFER_TOO_SMALL;
      }
      if (*outPlainLen > 0U && outHtmlBuf != nullptr) {
        std::memcpy(outPlainBuf, outHtmlBuf, *outPlainLen);
      }
    }
    return st;
  } catch (const std::bad_alloc&) { return OFSN_ERR_RESOURCE_EXHAUSTED; }
  catch (...) { return OFSN_ERR_INTERNAL; }
#else
  static_cast<void>(outHtmlBuf); static_cast<void>(outHtmlCap);
  static_cast<void>(outPlainBuf); static_cast<void>(outPlainCap);
  return OFSN_ERR_NOT_SUPPORTED;
#endif
}

}  // namespace ofsl::app_shell::pal
