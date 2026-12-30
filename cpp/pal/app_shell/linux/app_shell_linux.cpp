// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2d-platform-split-and-6d
// Linux app_shell PAL 实现：无 shell 可信固定绝对路径 fork/execv 剪贴板、dlopen(libnotify)/notify-send、可信 xdg-open 与无头守卫。

#include "../app_shell_provider.hpp"
#include "../../../c_api/ofsn_app_shell.h"

#include <cerrno>
#include <cstddef>
#include <cstdint>
#include <cstdlib>
#include <cstring>
#include <ctime>
#include <new>
#include <string>

#if defined(__linux__)
#include <dlfcn.h>
#include <fcntl.h>
#include <poll.h>
#include <signal.h>
#include <sys/types.h>
#include <sys/wait.h>
#include <unistd.h>
#endif

namespace ofsl::app_shell::pal {
namespace {

using std::int32_t;
using std::int64_t;
using std::size_t;
using std::uint8_t;

constexpr size_t kMaxClipboardBytes = 4u * 1024u * 1024u;
constexpr size_t kMaxNotifTitleBytes = 256u;
constexpr size_t kMaxNotifBodyBytes = 4096u;
constexpr size_t kMaxNotifSubtitleBytes = 256u;
constexpr size_t kMaxNotifTagBytes = 128u;
constexpr size_t kMaxShellUriBytes = 4096u;

#if defined(__linux__)

template <typename Fn>
ofsn_status_t guardCall(Fn&& fn) noexcept {
  try { return fn(); }
  catch (const std::bad_alloc&) { return OFSN_ERR_RESOURCE_EXHAUSTED; }
  catch (...) { return OFSN_ERR_INTERNAL; }
}

bool hasEmbeddedNul(const char* p, size_t n) noexcept {
  return n > 0 && p != nullptr && std::memchr(p, '\0', n) != nullptr;
}

bool hasControlChars(const char* p, size_t n) noexcept {
  for (size_t i = 0; i < n; ++i) {
    const auto c = static_cast<unsigned char>(p[i]);
    if (c < 0x20u || c == 0x7fu) return true;
  }
  return false;
}

bool startsWithAsciiCI(const char* s, size_t len, const char* p, size_t pLen) noexcept {
  if (len < pLen) return false;
  for (size_t i = 0; i < pLen; ++i) {
    char a = s[i], b = p[i];
    if (a >= 'A' && a <= 'Z') a = static_cast<char>(a + ('a' - 'A'));
    if (b >= 'A' && b <= 'Z') b = static_cast<char>(b + ('a' - 'A'));
    if (a != b) return false;
  }
  return true;
}

bool isAllowedShellUri(const char* uri, size_t uriLen) noexcept {
  if (uri == nullptr || uriLen == 0 || hasControlChars(uri, uriLen)) return false;
  if (startsWithAsciiCI(uri, uriLen, "https://", 8)) return uriLen > 8;
  if (startsWithAsciiCI(uri, uriLen, "http://", 7)) return uriLen > 7;
  if (startsWithAsciiCI(uri, uriLen, "mailto:", 7)) return uriLen > 7;
  return false;
}

bool nonEmptyEnv(const char* name) noexcept {
  const char* v = std::getenv(name);
  return v != nullptr && v[0] != '\0';
}

bool hasDesktopSession() noexcept {
  return nonEmptyEnv("DISPLAY") || nonEmptyEnv("WAYLAND_DISPLAY");
}

bool hasDbusSession() noexcept {
  return nonEmptyEnv("DBUS_SESSION_BUS_ADDRESS");
}

int64_t monotonicMs() noexcept {
  struct timespec ts{};
  if (::clock_gettime(CLOCK_MONOTONIC, &ts) != 0) return 0;
  return static_cast<int64_t>(ts.tv_sec) * 1000 + static_cast<int64_t>(ts.tv_nsec) / 1000000;
}

void closeFd(int& fd) noexcept { if (fd >= 0) { ::close(fd); fd = -1; } }
void closePipe(int p[2]) noexcept { closeFd(p[0]); closeFd(p[1]); }
void setNonBlocking(int fd) noexcept { const int f = ::fcntl(fd, F_GETFL, 0); if (f >= 0) ::fcntl(fd, F_SETFL, f | O_NONBLOCK); }

class ScopedSigpipeMask final {
public:
  ScopedSigpipeMask() noexcept {
    sigset_t set; sigemptyset(&set); sigaddset(&set, SIGPIPE); sigemptyset(&oldSet_);
    if (::pthread_sigmask(SIG_BLOCK, &set, &oldSet_) == 0) {
      active_ = true; wasBlocked_ = (sigismember(&oldSet_, SIGPIPE) == 1);
    }
  }
  ~ScopedSigpipeMask() noexcept {
    if (!active_) return;
    if (!wasBlocked_) {
      sigset_t set; sigemptyset(&set); sigaddset(&set, SIGPIPE); struct timespec zero{};
      while (::sigtimedwait(&set, nullptr, &zero) > 0) {}
    }
    ::pthread_sigmask(SIG_SETMASK, &oldSet_, nullptr);
  }
  ScopedSigpipeMask(const ScopedSigpipeMask&) = delete;
  ScopedSigpipeMask& operator=(const ScopedSigpipeMask&) = delete;
private:
  bool active_ = false, wasBlocked_ = false;
  sigset_t oldSet_{};
};

struct SubprocessResult final {
  bool execFailed = false, timedOut = false, tooLarge = false;
  int exitCode = -1;
  std::string stdoutData;
};

void writeExecErrnoAndExit(int errFd, int err) noexcept {
  const ssize_t unused = ::write(errFd, &err, sizeof(err));
  static_cast<void>(unused);
  ::_exit(127);
}

void redirectUnusedStdio(bool keepStdin, bool keepStdout) noexcept {
  const int devNull = ::open("/dev/null", O_RDWR);
  if (devNull < 0) return;
  if (!keepStdin) ::dup2(devNull, STDIN_FILENO);
  if (!keepStdout) ::dup2(devNull, STDOUT_FILENO);
  ::dup2(devNull, STDERR_FILENO);
  if (devNull > STDERR_FILENO) ::close(devNull);
}

int pollFdOnce(int fd, short events, int64_t deadlineMs) noexcept {
  const int64_t rem = deadlineMs - monotonicMs();
  if (rem <= 0) return 0;
  struct pollfd pfd{fd, events, 0};
  return ::poll(&pfd, 1, static_cast<int>(rem));
}

bool waitExecPipeEof(int errFd, int timeoutMs) noexcept {
  setNonBlocking(errFd);
  const int64_t deadline = monotonicMs() + timeoutMs;
  int execErr = 0; size_t errGot = 0; bool gotEof = false;
  while (errGot < sizeof(execErr)) {
    const int pr = pollFdOnce(errFd, POLLIN, deadline);
    if (pr < 0) { if (errno == EINTR) continue; break; }
    if (pr == 0) break;
    const ssize_t n = ::read(errFd, reinterpret_cast<char*>(&execErr) + errGot, sizeof(execErr) - errGot);
    if (n > 0) errGot += static_cast<size_t>(n);
    else if (n == 0) { gotEof = true; break; }
    else if (errno != EINTR && errno != EAGAIN && errno != EWOULDBLOCK) break;
  }
  return gotEof && errGot == 0;
}

const char* resolveTrustedBin(const char* usrBinPath, const char* binPath) noexcept {
  if (usrBinPath != nullptr && ::access(usrBinPath, X_OK) == 0) return usrBinPath;
  if (binPath != nullptr && ::access(binPath, X_OK) == 0) return binPath;
  return nullptr;
}

SubprocessResult runSubprocess(
    const char* const argv[], bool useStdin, const uint8_t* stdinData, size_t stdinLen,
    bool captureStdout, size_t maxStdoutBytes, int timeoutMs) {
  SubprocessResult res;
  // 严禁按 PATH 搜索执行，强制要求调用方传入已核验的固定绝对路径。
  if (argv == nullptr || argv[0] == nullptr || argv[0][0] != '/') {
    res.execFailed = true;
    return res;
  }
  int errP[2] = {-1, -1}, inP[2] = {-1, -1}, outP[2] = {-1, -1};
  if (::pipe2(errP, O_CLOEXEC) != 0 || (useStdin && ::pipe2(inP, O_CLOEXEC) != 0)
      || (captureStdout && ::pipe2(outP, O_CLOEXEC) != 0)) {
    closePipe(errP); closePipe(inP); closePipe(outP); res.execFailed = true; return res;
  }
  const pid_t pid = ::fork();
  if (pid < 0) { closePipe(errP); closePipe(inP); closePipe(outP); res.execFailed = true; return res; }
  if (pid == 0) {
    if (errP[0] >= 0) ::close(errP[0]);
    if (inP[1] >= 0) ::close(inP[1]);
    if (outP[0] >= 0) ::close(outP[0]);
    if (useStdin) {
      if (::dup2(inP[0], STDIN_FILENO) < 0) ::_exit(127);
      if (inP[0] != STDIN_FILENO) ::close(inP[0]); else ::fcntl(STDIN_FILENO, F_SETFD, 0);
    }
    if (captureStdout) {
      if (::dup2(outP[1], STDOUT_FILENO) < 0) ::_exit(127);
      if (outP[1] != STDOUT_FILENO) ::close(outP[1]); else ::fcntl(STDOUT_FILENO, F_SETFD, 0);
    }
    redirectUnusedStdio(useStdin, captureStdout);
    ::execv(argv[0], const_cast<char* const*>(argv));
    writeExecErrnoAndExit(errP[1], errno);
  }
  closeFd(errP[1]); closeFd(inP[0]); closeFd(outP[1]);
  const bool execOk = waitExecPipeEof(errP[0], timeoutMs);
  closeFd(errP[0]);
  if (!execOk) {
    closeFd(inP[1]); closeFd(outP[0]); int st = 0;
    while (::waitpid(pid, &st, 0) < 0 && errno == EINTR) {}
    res.execFailed = true; return res;
  }
  const int64_t deadline = monotonicMs() + timeoutMs;
  if (useStdin) {
    ScopedSigpipeMask sigMask; setNonBlocking(inP[1]);
    for (size_t off = 0; off < stdinLen;) {
      const int pr = pollFdOnce(inP[1], POLLOUT, deadline);
      if (pr <= 0) { if (pr < 0 && errno == EINTR) continue; if (pr == 0) res.timedOut = true; break; }
      const ssize_t w = ::write(inP[1], stdinData + off, stdinLen - off);
      if (w > 0) off += static_cast<size_t>(w);
      else if (w < 0 && errno != EINTR && errno != EAGAIN && errno != EWOULDBLOCK) break;
    }
    closeFd(inP[1]);
  }
  if (captureStdout) {
    setNonBlocking(outP[0]); char buf[16384]{};
    for (bool eof = false; !eof;) {
      const int pr = pollFdOnce(outP[0], POLLIN, deadline);
      if (pr <= 0) { if (pr < 0 && errno == EINTR) continue; if (pr == 0) res.timedOut = true; break; }
      for (;;) {
        const ssize_t r = ::read(outP[0], buf, sizeof(buf));
        if (r > 0) {
          const auto got = static_cast<size_t>(r);
          if (res.stdoutData.size() + got > maxStdoutBytes) { res.tooLarge = true; eof = true; break; }
          res.stdoutData.append(buf, got);
        } else if (r == 0) { eof = true; break; }
        else if (errno == EINTR) continue;
        else if (errno == EAGAIN || errno == EWOULDBLOCK) break;
        else { eof = true; break; }
      }
    }
    closeFd(outP[0]);
  }
  int status = 0; bool reaped = false;
  if (!res.tooLarge && !res.timedOut) {
    for (;;) {
      const pid_t w = ::waitpid(pid, &status, WNOHANG);
      if (w == pid || (w < 0 && errno != EINTR)) { reaped = true; break; }
      const int64_t rem = deadline - monotonicMs();
      if (rem <= 0) { res.timedOut = true; break; }
      ::poll(nullptr, 0, rem > 10 ? 10 : static_cast<int>(rem));
    }
  }
  if (!reaped) { ::kill(pid, SIGKILL); while (::waitpid(pid, &status, 0) < 0 && errno == EINTR) {} }
  else if (WIFEXITED(status)) { res.exitCode = WEXITSTATUS(status); }
  return res;
}

const char* resolveTrustedXdgOpenPath() noexcept {
  static constexpr const char* kTrustedXdgOpenPaths[] = {"/usr/bin/xdg-open", "/bin/xdg-open"};
  for (const char* path : kTrustedXdgOpenPaths) {
    if (::access(path, X_OK) == 0) return path;
  }
  return nullptr;
}

bool launchDetachedSubprocess(const char* const argv[], int timeoutMs) noexcept {
  int errP[2] = {-1, -1};
  if (::pipe2(errP, O_CLOEXEC) != 0) return false;
  const pid_t midPid = ::fork();
  if (midPid < 0) { closeFd(errP[0]); closeFd(errP[1]); return false; }
  if (midPid == 0) {
    ::close(errP[0]);
    const pid_t grandPid = ::fork();
    if (grandPid < 0) writeExecErrnoAndExit(errP[1], errno);
    if (grandPid > 0) ::_exit(0);
    redirectUnusedStdio(false, false);
    ::execv(argv[0], const_cast<char* const*>(argv));
    writeExecErrnoAndExit(errP[1], errno);
  }
  closeFd(errP[1]);
  int midSt = 0;
  while (::waitpid(midPid, &midSt, 0) < 0 && errno == EINTR) {}
  const bool execOk = waitExecPipeEof(errP[0], timeoutMs);
  closeFd(errP[0]);
  return WIFEXITED(midSt) && WEXITSTATUS(midSt) == 0 && execOk;
}

bool tryWriteCmd(const char* const argv[], bool useStdin, const std::uint8_t* data, std::size_t len) {
  const SubprocessResult res = runSubprocess(argv, useStdin, data, len, false, 0, 2500);
  return !res.execFailed && !res.timedOut && res.exitCode == 0;
}

ofsn_status_t tryReadWithArgs(
    const char* const argv1[], const char* const argv2[],
    bool* outHas, uint8_t* outBuf, size_t outCap, size_t* outLen, bool* outRan) {
  SubprocessResult res = runSubprocess(argv1, false, nullptr, 0, true, kMaxClipboardBytes, 2500);
  if (res.tooLarge) return OFSN_APP_SHELL_ERR_PAYLOAD_TOO_LARGE;
  if (res.execFailed || res.timedOut) return OFSN_APP_SHELL_ERR_CLIPBOARD_UNAVAILABLE;
  *outRan = true;
  if (res.exitCode != 0 && argv2) {
    res = runSubprocess(argv2, false, nullptr, 0, true, kMaxClipboardBytes, 2500);
    if (res.tooLarge) return OFSN_APP_SHELL_ERR_PAYLOAD_TOO_LARGE;
    if (res.execFailed || res.timedOut) return OFSN_OK;
  }
  if (res.exitCode != 0 || res.stdoutData.empty()) return OFSN_OK;
  *outHas = true; *outLen = res.stdoutData.size();
  if (!outBuf || outCap < res.stdoutData.size()) return OFSN_ERR_BUFFER_TOO_SMALL;
  std::memcpy(outBuf, res.stdoutData.data(), res.stdoutData.size());
  return OFSN_OK;
}

ofsn_status_t readClipboardImpl(
    bool textMode, bool* outHas, uint8_t* outBuf, size_t outCap, size_t* outLen) {
  if (!outHas || !outLen || (!outBuf && outCap != 0)) return OFSN_ERR_NULL_PTR;
  *outHas = false; *outLen = 0;
  if (!hasDesktopSession()) return OFSN_APP_SHELL_ERR_HEADLESS_SESSION;
  bool ran = false;
  if (nonEmptyEnv("WAYLAND_DISPLAY")) {
    if (const char* wlPaste = resolveTrustedBin("/usr/bin/wl-paste", "/bin/wl-paste")) {
      const char* const a1[] = {wlPaste, "--no-newline", "--type", textMode ? "text/plain;charset=utf-8" : "application/octet-stream", nullptr};
      const char* const a2[] = {wlPaste, "--no-newline", textMode ? "--type" : nullptr, textMode ? "text/plain" : nullptr, nullptr};
      const ofsn_status_t st = tryReadWithArgs(a1, a2, outHas, outBuf, outCap, outLen, &ran);
      if (ran || st == OFSN_APP_SHELL_ERR_PAYLOAD_TOO_LARGE) return st;
    }
  }
  if (nonEmptyEnv("DISPLAY")) {
    if (const char* xclip = resolveTrustedBin("/usr/bin/xclip", "/bin/xclip")) {
      const char* const a1[] = {xclip, "-selection", "clipboard", "-o", "-target", textMode ? "UTF8_STRING" : "application/octet-stream", nullptr};
      const char* const a2[] = {xclip, "-selection", "clipboard", "-o", textMode ? "-target" : nullptr, textMode ? "STRING" : nullptr, nullptr};
      const ofsn_status_t st = tryReadWithArgs(a1, a2, outHas, outBuf, outCap, outLen, &ran);
      if (ran || st == OFSN_APP_SHELL_ERR_PAYLOAD_TOO_LARGE) return st;
    }
    if (const char* xsel = resolveTrustedBin("/usr/bin/xsel", "/bin/xsel")) {
      const char* const xselArgs[] = {xsel, "--clipboard", "--output", nullptr};
      const ofsn_status_t st2 = tryReadWithArgs(xselArgs, nullptr, outHas, outBuf, outCap, outLen, &ran);
      if (ran || st2 == OFSN_APP_SHELL_ERR_PAYLOAD_TOO_LARGE) return st2;
    }
  }
  return OFSN_APP_SHELL_ERR_CLIPBOARD_UNAVAILABLE;
}

ofsn_status_t writeClipboardImpl(bool textMode, const uint8_t* data, size_t dataLen) {
  if (!data && dataLen != 0) return OFSN_ERR_NULL_PTR;
  if (!hasDesktopSession()) return OFSN_APP_SHELL_ERR_HEADLESS_SESSION;
  if (dataLen > kMaxClipboardBytes) return OFSN_APP_SHELL_ERR_PAYLOAD_TOO_LARGE;
  if (nonEmptyEnv("WAYLAND_DISPLAY")) {
    if (const char* wlCopy = resolveTrustedBin("/usr/bin/wl-copy", "/bin/wl-copy")) {
      const char* const clearA[] = {wlCopy, "--clear", nullptr};
      const char* const writeA[] = {wlCopy, "--type", textMode ? "text/plain;charset=utf-8" : "application/octet-stream", nullptr};
      if (dataLen == 0 ? tryWriteCmd(clearA, false, nullptr, 0) : tryWriteCmd(writeA, true, data, dataLen)) return OFSN_OK;
    }
  }
  if (nonEmptyEnv("DISPLAY")) {
    if (const char* xclip = resolveTrustedBin("/usr/bin/xclip", "/bin/xclip")) {
      const char* const xclipA[] = {xclip, "-selection", "clipboard", "-i", "-target", textMode ? "UTF8_STRING" : "application/octet-stream", nullptr};
      if (tryWriteCmd(xclipA, true, data, dataLen)) return OFSN_OK;
    }
    if (const char* xsel = resolveTrustedBin("/usr/bin/xsel", "/bin/xsel")) {
      const char* const xselClear[] = {xsel, "--clipboard", "--clear", nullptr};
      const char* const xselWrite[] = {xsel, "--clipboard", "--input", nullptr};
      if (dataLen == 0 ? tryWriteCmd(xselClear, false, nullptr, 0) : tryWriteCmd(xselWrite, true, data, dataLen)) return OFSN_OK;
    }
  }
  return OFSN_APP_SHELL_ERR_CLIPBOARD_UNAVAILABLE;
}

template <typename FnPtr>
void loadSym(void* handle, const char* name, FnPtr& out) noexcept {
  out = reinterpret_cast<FnPtr>(::dlsym(handle, name));
}

struct LibNotifyApi final {
  void* handle = nullptr;
  int (*notifyInit)(const char*) = nullptr;
  int (*notifyIsInitted)() = nullptr;
  void* (*notifNew)(const char*, const char*, const char*) = nullptr;
  void (*notifSetUrgency)(void*, int) = nullptr;
  int (*notifShow)(void*, void**) = nullptr;
  void (*gObjectUnref)(void*) = nullptr;
  void (*gErrorFree)(void*) = nullptr;
  bool ready = false;
};

const LibNotifyApi& getLibNotifyApi() noexcept {
  static LibNotifyApi api = []() noexcept {
    LibNotifyApi o;
    o.handle = ::dlopen("libnotify.so.4", RTLD_LAZY | RTLD_LOCAL);
    if (!o.handle) return o;
    loadSym(o.handle, "notify_init", o.notifyInit);
    loadSym(o.handle, "notify_is_initted", o.notifyIsInitted);
    loadSym(o.handle, "notify_notification_new", o.notifNew);
    loadSym(o.handle, "notify_notification_set_urgency", o.notifSetUrgency);
    loadSym(o.handle, "notify_notification_show", o.notifShow);
    loadSym(o.handle, "g_object_unref", o.gObjectUnref);
    loadSym(o.handle, "g_error_free", o.gErrorFree);
    o.ready = (o.notifyInit && o.notifyIsInitted && o.notifNew && o.notifShow && o.gObjectUnref);
    return o;
  }();
  return api;
}

#endif  // defined(__linux__)

}  // namespace

#if defined(__linux__)

ofsn_status_t readPlatformClipboardText(bool* outHasText, char* outBuf, size_t outCap, size_t* outLen) noexcept {
  return guardCall([&]() { return readClipboardImpl(true, outHasText, reinterpret_cast<uint8_t*>(outBuf), outCap, outLen); });
}

ofsn_status_t writePlatformClipboardText(const char* text, size_t textLen) noexcept {
  return guardCall([&]() { return writeClipboardImpl(true, reinterpret_cast<const uint8_t*>(text), textLen); });
}

ofsn_status_t readPlatformClipboardBytes(bool* outHasData, uint8_t* outBuf, size_t outCap, size_t* outLen) noexcept {
  return guardCall([&]() { return readClipboardImpl(false, outHasData, outBuf, outCap, outLen); });
}

ofsn_status_t writePlatformClipboardBytes(const uint8_t* data, size_t dataLen) noexcept {
  return guardCall([&]() { return writeClipboardImpl(false, data, dataLen); });
}

ofsn_status_t sendPlatformNotification(
    const char* title, size_t titleLen, const char* body, size_t bodyLen,
    const char* subtitle, size_t subtitleLen, const char* tag, size_t tagLen,
    bool silent, int32_t* outSource, bool* outDelivered,
    char* outIdBuf, size_t outIdCap, size_t* outIdLen) noexcept {
  if (!outSource || !outDelivered || !outIdLen) return OFSN_ERR_NULL_PTR;
  *outSource = static_cast<int32_t>(AppShellSource::LINUX);
  *outDelivered = false; *outIdLen = 0;
  if ((!title && titleLen) || (!body && bodyLen) || (!subtitle && subtitleLen)
      || (!tag && tagLen) || (!outIdBuf && outIdCap)) return OFSN_ERR_NULL_PTR;
  return guardCall([&]() -> ofsn_status_t {
    if (titleLen > kMaxNotifTitleBytes || bodyLen > kMaxNotifBodyBytes
        || subtitleLen > kMaxNotifSubtitleBytes || tagLen > kMaxNotifTagBytes) return OFSN_APP_SHELL_ERR_PAYLOAD_TOO_LARGE;
    if (hasEmbeddedNul(title, titleLen) || hasEmbeddedNul(body, bodyLen)
        || hasEmbeddedNul(subtitle, subtitleLen) || hasEmbeddedNul(tag, tagLen)) return OFSN_ERR_INVALID_ARG;
    if (!hasDesktopSession() || !hasDbusSession()) return OFSN_APP_SHELL_ERR_HEADLESS_SESSION;
    const std::string titleStr(title ? title : "", titleLen);
    std::string fullBody;
    if (subtitleLen > 0) { fullBody.append(subtitle, subtitleLen); if (bodyLen > 0) fullBody.push_back('\n'); }
    if (bodyLen > 0) fullBody.append(body, bodyLen);
    if (fullBody.size() > kMaxNotifBodyBytes) fullBody.resize(kMaxNotifBodyBytes);
    const LibNotifyApi& lib = getLibNotifyApi();
    if (lib.ready && (lib.notifyIsInitted() || lib.notifyInit("OpenFSN"))) {
      void* notif = lib.notifNew(titleStr.c_str(), fullBody.empty() ? nullptr : fullBody.c_str(), nullptr);
      if (notif) {
        if (silent && lib.notifSetUrgency) lib.notifSetUrgency(notif, 0);
        void* gerr = nullptr;
        const int shown = lib.notifShow(notif, &gerr);
        if (gerr && lib.gErrorFree) lib.gErrorFree(gerr);
        lib.gObjectUnref(notif);
        if (shown && !gerr) { *outDelivered = true; return OFSN_OK; }
      }
    }
    const char* urg = silent ? "low" : "normal";
    if (const char* notifySend = resolveTrustedBin("/usr/bin/notify-send", "/bin/notify-send")) {
      const char* const argv[] = {notifySend, "-a", "OpenFSN", "-u", urg, "--",
          titleStr.c_str(), fullBody.empty() ? nullptr : fullBody.c_str(), nullptr};
      const SubprocessResult res = runSubprocess(argv, false, nullptr, 0, false, 0, 3000);
      if (!res.execFailed && !res.timedOut && res.exitCode == 0) { *outDelivered = true; return OFSN_OK; }
    }
    return OFSN_APP_SHELL_ERR_NOTIFICATION_UNAVAILABLE;
  });
}

ofsn_status_t openPlatformShellUri(const char* uri, size_t uriLen) noexcept {
  if (uri == nullptr && uriLen != 0) return OFSN_ERR_NULL_PTR;
  if (uriLen > kMaxShellUriBytes) return OFSN_APP_SHELL_ERR_PAYLOAD_TOO_LARGE;
  if (uriLen == 0 || !isAllowedShellUri(uri, uriLen)) return OFSN_APP_SHELL_ERR_URI_SCHEME_DENIED;
  return guardCall([&]() -> ofsn_status_t {
    if (!hasDesktopSession()) return OFSN_APP_SHELL_ERR_HEADLESS_SESSION;
    const char* const xdgOpenPath = resolveTrustedXdgOpenPath();
    if (xdgOpenPath == nullptr) return OFSN_APP_SHELL_ERR_LAUNCH_FAILED;
    const std::string uriStr(uri, uriLen);
    const char* const argv[] = {xdgOpenPath, uriStr.c_str(), nullptr};
    return launchDetachedSubprocess(argv, 3000) ? OFSN_OK : OFSN_APP_SHELL_ERR_LAUNCH_FAILED;
  });
}

bool isPlatformForegroundFocused() noexcept {
  if (!hasDesktopSession()) return false;
  if (::isatty(STDIN_FILENO) != 0) {
    const pid_t fgPgrp = ::tcgetpgrp(STDIN_FILENO);
    return fgPgrp > 0 && fgPgrp == ::getpgrp();
  }
  return false;
}

ofsn_status_t listPlatformClipboardFormats(
    bool* outHasText, bool* outHasHtml, bool* outHasBytes,
    bool* outHasImagePng, bool* outHasUriList, bool* outHasOther) noexcept {
  if (!outHasText || !outHasHtml || !outHasBytes || !outHasImagePng || !outHasUriList || !outHasOther) {
    return OFSN_ERR_NULL_PTR;
  }
  *outHasText = false; *outHasHtml = false; *outHasBytes = false;
  *outHasImagePng = false; *outHasUriList = false; *outHasOther = false;
  return guardCall([&]() -> ofsn_status_t {
    if (!hasDesktopSession()) return OFSN_APP_SHELL_ERR_HEADLESS_SESSION;
    SubprocessResult res{};
    bool ran = false;
    if (nonEmptyEnv("WAYLAND_DISPLAY")) {
      if (const char* wlPaste = resolveTrustedBin("/usr/bin/wl-paste", "/bin/wl-paste")) {
        const char* const argv[] = {wlPaste, "--list-types", nullptr};
        res = runSubprocess(argv, false, nullptr, 0, true, 65536U, 2500);
        if (!res.execFailed && !res.timedOut) ran = true;
      }
    }
    if (!ran && nonEmptyEnv("DISPLAY")) {
      if (const char* xclip = resolveTrustedBin("/usr/bin/xclip", "/bin/xclip")) {
        const char* const argv[] = {xclip, "-selection", "clipboard", "-o", "-t", "TARGETS", nullptr};
        res = runSubprocess(argv, false, nullptr, 0, true, 65536U, 2500);
        if (!res.execFailed && !res.timedOut) ran = true;
      }
    }
    if (!ran) return OFSN_APP_SHELL_ERR_CLIPBOARD_UNAVAILABLE;
    if (res.exitCode != 0) return OFSN_OK;

    const std::string& out = res.stdoutData;
    std::size_t pos = 0U;
    while (pos < out.size()) {
      std::size_t nl = out.find('\n', pos);
      if (nl == std::string::npos) nl = out.size();
      std::size_t end = nl;
      while (end > pos && (out[end - 1U] == '\r' || out[end - 1U] == ' ')) --end;
      const std::size_t len = end - pos;
      if (len > 0U) {
        const char* tok = out.data() + pos;
        if (startsWithAsciiCI(tok, len, "text/html", 9U)) *outHasHtml = true;
        else if (startsWithAsciiCI(tok, len, "text/plain", 10U) ||
                 startsWithAsciiCI(tok, len, "UTF8_STRING", 11U) ||
                 startsWithAsciiCI(tok, len, "STRING", 6U)) *outHasText = true;
        else if (startsWithAsciiCI(tok, len, "application/octet-stream", 24U) ||
                 startsWithAsciiCI(tok, len, "application/vnd.openfsn.ofsl.bytes", 34U)) *outHasBytes = true;
        else if (startsWithAsciiCI(tok, len, "image/png", 9U)) *outHasImagePng = true;
        else if (startsWithAsciiCI(tok, len, "text/uri-list", 13U)) *outHasUriList = true;
        else *outHasOther = true;
      }
      pos = nl + 1U;
    }
    return OFSN_OK;
  });
}

ofsn_status_t writePlatformClipboardHtml(
    const char* sanitizedHtml, size_t htmlLen,
    const char* plainText, size_t plainTextLen, bool hasPlainText,
    bool* outWrotePlainTextFallback) noexcept {
  if (outWrotePlainTextFallback != nullptr) *outWrotePlainTextFallback = false;
  if ((sanitizedHtml == nullptr && htmlLen != 0U) || (hasPlainText && plainText == nullptr && plainTextLen != 0U)) {
    return OFSN_ERR_NULL_PTR;
  }
  if (htmlLen > kMaxClipboardBytes || (hasPlainText && plainTextLen > kMaxClipboardBytes)) {
    return OFSN_APP_SHELL_ERR_PAYLOAD_TOO_LARGE;
  }
  return guardCall([&]() -> ofsn_status_t {
    if (!hasDesktopSession()) return OFSN_APP_SHELL_ERR_HEADLESS_SESSION;
    const auto* htmlBytes = reinterpret_cast<const uint8_t*>(sanitizedHtml);
    // wl-copy / xclip 单次写入仅写入 text/html 目标，不额外写 text/plain，故诚实保持 outWrotePlainTextFallback=false。
    if (nonEmptyEnv("WAYLAND_DISPLAY")) {
      if (const char* wlCopy = resolveTrustedBin("/usr/bin/wl-copy", "/bin/wl-copy")) {
        const char* const argv[] = {wlCopy, "--type", "text/html", nullptr};
        if (tryWriteCmd(argv, true, htmlBytes, htmlLen)) return OFSN_OK;
      }
    }
    if (nonEmptyEnv("DISPLAY")) {
      if (const char* xclip = resolveTrustedBin("/usr/bin/xclip", "/bin/xclip")) {
        const char* const argv[] = {xclip, "-selection", "clipboard", "-i", "-target", "text/html", nullptr};
        if (tryWriteCmd(argv, true, htmlBytes, htmlLen)) return OFSN_OK;
      }
    }
    return OFSN_APP_SHELL_ERR_CLIPBOARD_UNAVAILABLE;
  });
}

ofsn_status_t readPlatformClipboardHtml(
    bool* outHasHtml, char* outHtmlBuf, size_t outHtmlCap, size_t* outHtmlLen,
    bool* outHasPlainText, char* outPlainBuf, size_t outPlainCap, size_t* outPlainLen,
    int32_t* outSource) noexcept {
  if (!outHasHtml || !outHtmlLen || !outHasPlainText || !outPlainLen || !outSource) {
    return OFSN_ERR_NULL_PTR;
  }
  *outHasHtml = false; *outHtmlLen = 0U;
  *outHasPlainText = false; *outPlainLen = 0U;
  *outSource = static_cast<int32_t>(AppShellSource::LINUX);
  return guardCall([&]() -> ofsn_status_t {
    if (!hasDesktopSession()) return OFSN_APP_SHELL_ERR_HEADLESS_SESSION;
    bool htmlRan = false;
    ofsn_status_t htmlSt = OFSN_APP_SHELL_ERR_CLIPBOARD_UNAVAILABLE;
    if (nonEmptyEnv("WAYLAND_DISPLAY")) {
      if (const char* wlPaste = resolveTrustedBin("/usr/bin/wl-paste", "/bin/wl-paste")) {
        const char* const a1[] = {wlPaste, "--no-newline", "--type", "text/html", nullptr};
        htmlSt = tryReadWithArgs(a1, nullptr, outHasHtml,
                                 reinterpret_cast<uint8_t*>(outHtmlBuf), outHtmlCap, outHtmlLen, &htmlRan);
      }
    }
    if (!htmlRan && nonEmptyEnv("DISPLAY")) {
      if (const char* xclip = resolveTrustedBin("/usr/bin/xclip", "/bin/xclip")) {
        const char* const a1[] = {xclip, "-selection", "clipboard", "-o", "-target", "text/html", nullptr};
        htmlSt = tryReadWithArgs(a1, nullptr, outHasHtml,
                                 reinterpret_cast<uint8_t*>(outHtmlBuf), outHtmlCap, outHtmlLen, &htmlRan);
      }
    }
    if (htmlSt == OFSN_APP_SHELL_ERR_PAYLOAD_TOO_LARGE) return htmlSt;
    if (!htmlRan) return OFSN_APP_SHELL_ERR_CLIPBOARD_UNAVAILABLE;

    const ofsn_status_t txtSt = readClipboardImpl(
        true, outHasPlainText, reinterpret_cast<uint8_t*>(outPlainBuf), outPlainCap, outPlainLen);
    if (txtSt == OFSN_APP_SHELL_ERR_PAYLOAD_TOO_LARGE) return txtSt;
    if (htmlSt == OFSN_ERR_BUFFER_TOO_SMALL || txtSt == OFSN_ERR_BUFFER_TOO_SMALL) {
      return OFSN_ERR_BUFFER_TOO_SMALL;
    }
    return OFSN_OK;
  });
}

#else

ofsn_status_t readPlatformClipboardText(bool* outHasText, char*, size_t, size_t* outLen) noexcept {
  if (outHasText) *outHasText = false; if (outLen) *outLen = 0;
  return OFSN_ERR_NOT_SUPPORTED;
}
ofsn_status_t writePlatformClipboardText(const char*, size_t) noexcept { return OFSN_ERR_NOT_SUPPORTED; }
ofsn_status_t readPlatformClipboardBytes(bool* outHasData, uint8_t*, size_t, size_t* outLen) noexcept {
  if (outHasData) *outHasData = false; if (outLen) *outLen = 0;
  return OFSN_ERR_NOT_SUPPORTED;
}
ofsn_status_t writePlatformClipboardBytes(const uint8_t*, size_t) noexcept { return OFSN_ERR_NOT_SUPPORTED; }
ofsn_status_t sendPlatformNotification(
    const char*, size_t, const char*, size_t, const char*, size_t, const char*, size_t,
    bool, int32_t* outSource, bool* outDelivered, char*, size_t, size_t* outIdLen) noexcept {
  if (outSource) *outSource = static_cast<int32_t>(AppShellSource::LINUX);
  if (outDelivered) *outDelivered = false; if (outIdLen) *outIdLen = 0;
  return OFSN_ERR_NOT_SUPPORTED;
}
ofsn_status_t openPlatformShellUri(const char*, size_t) noexcept { return OFSN_ERR_NOT_SUPPORTED; }
bool isPlatformForegroundFocused() noexcept { return false; }
ofsn_status_t listPlatformClipboardFormats(bool* a, bool* b, bool* c, bool* d, bool* e, bool* f) noexcept {
  if (a) *a = false; if (b) *b = false; if (c) *c = false;
  if (d) *d = false; if (e) *e = false; if (f) *f = false;
  return OFSN_ERR_NOT_SUPPORTED;
}
ofsn_status_t writePlatformClipboardHtml(
    const char*, size_t, const char*, size_t, bool, bool* outWrotePlainTextFallback) noexcept {
  if (outWrotePlainTextFallback != nullptr) *outWrotePlainTextFallback = false;
  return OFSN_ERR_NOT_SUPPORTED;
}
ofsn_status_t readPlatformClipboardHtml(
    bool* hh, char*, size_t, size_t* hl, bool* hp, char*, size_t, size_t* pl, int32_t* src) noexcept {
  if (hh) *hh = false; if (hl) *hl = 0; if (hp) *hp = false; if (pl) *pl = 0;
  if (src) *src = static_cast<int32_t>(AppShellSource::LINUX);
  return OFSN_ERR_NOT_SUPPORTED;
}

#endif  // defined(__linux__)

}  // namespace ofsl::app_shell::pal
