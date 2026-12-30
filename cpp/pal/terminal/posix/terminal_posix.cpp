// @aiep ofsl-plan-0014-v222-async-model-and-stdlib-core#feature/wave1d-net-fs-tty-ipc-primitives
// Terminal POSIX PAL（Linux / macOS / Android / iOS）：isatty、TIOCGWINSZ、termios 原始模式恢复与无回显口令清零读取。

#include "../terminal_pal.hpp"

#if !defined(_WIN32) && !defined(__EMSCRIPTEN__)

#include <cerrno>
#include <cstdlib>
#include <cstring>
#include <mutex>
#include <new>
#include <sys/ioctl.h>
#include <termios.h>
#include <unistd.h>
#include <vector>

namespace ofsl::pal::terminal {
namespace {

struct RawModeState final {
  std::mutex mutex;
  bool saved = false;
  bool rawActive = false;
  struct termios original{};
  bool atexitRegistered = false;
};

RawModeState& rawModeState() {
  static RawModeState state;
  return state;
}

void restoreTermiosOnExit() noexcept {
  auto& st = rawModeState();
  std::lock_guard<std::mutex> lock(st.mutex);
  if (st.saved && st.rawActive) {
    (void)tcsetattr(STDIN_FILENO, TCSANOW, &st.original);
    st.rawActive = false;
  }
}

void secureZero(void* ptr, std::size_t len) noexcept {
  if (ptr == nullptr || len == 0U) return;
  volatile std::uint8_t* p = static_cast<volatile std::uint8_t*>(ptr);
  for (std::size_t i = 0; i < len; ++i) {
    p[i] = 0U;
  }
}

}  // namespace

ofsn_status_t isTty(std::uint32_t streamKind, std::int32_t* outValue) noexcept {
  if (outValue == nullptr) return OFSN_ERR_NULL_PTR;
  if (streamKind > 2U) return OFSN_ERR_INVALID_ARG;
  *outValue = (isatty(static_cast<int>(streamKind)) == 1) ? 1 : 0;
  return OFSN_OK;
}

ofsn_status_t getSize(PalTerminalSize* outSize) noexcept {
  if (outSize == nullptr) return OFSN_ERR_NULL_PTR;
  *outSize = PalTerminalSize{};
  if (isatty(STDOUT_FILENO) != 1) {
    return OFSN_TERMINAL_ERR_NOT_A_TTY;
  }
  struct winsize ws{};
  if (ioctl(STDOUT_FILENO, TIOCGWINSZ, &ws) != 0) {
    return OFSN_TERMINAL_ERR_IO_ERROR;
  }
  outSize->columns = static_cast<std::uint32_t>(ws.ws_col);
  outSize->rows = static_cast<std::uint32_t>(ws.ws_row);
  outSize->isTty = true;
  return OFSN_OK;
}

ofsn_status_t setRawMode(bool enabled, std::int32_t* outPreviousOrCurrent) noexcept {
  if (outPreviousOrCurrent == nullptr) return OFSN_ERR_NULL_PTR;
  *outPreviousOrCurrent = 0;
  if (isatty(STDIN_FILENO) != 1) {
    return OFSN_TERMINAL_ERR_NOT_A_TTY;
  }

  auto& st = rawModeState();
  std::lock_guard<std::mutex> lock(st.mutex);
  if (!st.saved) {
    if (tcgetattr(STDIN_FILENO, &st.original) != 0) {
      return OFSN_TERMINAL_ERR_IO_ERROR;
    }
    st.saved = true;
    if (!st.atexitRegistered) {
      std::atexit(&restoreTermiosOnExit);
      st.atexitRegistered = true;
    }
  }

  if (enabled) {
    struct termios raw = st.original;
    raw.c_iflag &= ~static_cast<tcflag_t>(IXON | ICRNL);
    raw.c_lflag &= ~static_cast<tcflag_t>(ECHO | ICANON | ISIG | IEXTEN);
    raw.c_cc[VMIN] = 1;
    raw.c_cc[VTIME] = 0;
    if (tcsetattr(STDIN_FILENO, TCSANOW, &raw) != 0) {
      return OFSN_TERMINAL_ERR_IO_ERROR;
    }
    st.rawActive = true;
    *outPreviousOrCurrent = 1;
  } else {
    if (tcsetattr(STDIN_FILENO, TCSANOW, &st.original) != 0) {
      return OFSN_TERMINAL_ERR_IO_ERROR;
    }
    st.rawActive = false;
    *outPreviousOrCurrent = 0;
  }
  return OFSN_OK;
}

ofsn_status_t writeStdout(const char* text, std::uint64_t textLen, std::uint64_t* outWritten) noexcept {
  if (outWritten == nullptr) return OFSN_ERR_NULL_PTR;
  *outWritten = 0U;
  if (text == nullptr && textLen != 0U) return OFSN_ERR_NULL_PTR;
  if (textLen == 0U) return OFSN_OK;

  std::uint64_t total = 0U;
  while (total < textLen) {
    const std::size_t chunk = static_cast<std::size_t>(
        (textLen - total > 65536ULL) ? 65536ULL : (textLen - total));
    const ssize_t n = write(STDOUT_FILENO, text + total, chunk);
    if (n > 0) {
      total += static_cast<std::uint64_t>(n);
      continue;
    }
    if (n < 0 && errno == EINTR) continue;
    return OFSN_TERMINAL_ERR_IO_ERROR;
  }
  *outWritten = total;
  return OFSN_OK;
}

ofsn_status_t readSecretLine(
    std::uint32_t maxBytes,
    std::uint8_t* outBuf,
    std::uint64_t outCap,
    std::uint64_t* outLen) noexcept {
  if (outLen == nullptr || (outBuf == nullptr && outCap != 0U)) return OFSN_ERR_NULL_PTR;
  *outLen = 0U;
  if (isatty(STDIN_FILENO) != 1) {
    return OFSN_TERMINAL_ERR_NOT_A_TTY;
  }
  if (outBuf == nullptr && outCap == 0U) {
    *outLen = maxBytes;
    return OFSN_OK;
  }

  struct termios oldTerm{};
  if (tcgetattr(STDIN_FILENO, &oldTerm) != 0) {
    return OFSN_TERMINAL_ERR_IO_ERROR;
  }
  struct TermiosGuard final {
    struct termios saved;
    ~TermiosGuard() noexcept {
      (void)tcsetattr(STDIN_FILENO, TCSANOW, &saved);
    }
  } termGuard{oldTerm};

  struct termios noEcho = oldTerm;
  noEcho.c_lflag &= ~static_cast<tcflag_t>(ECHO);
  noEcho.c_lflag |= static_cast<tcflag_t>(ICANON);
  if (tcsetattr(STDIN_FILENO, TCSANOW, &noEcho) != 0) {
    return OFSN_TERMINAL_ERR_IO_ERROR;
  }

  try {
    std::vector<std::uint8_t> secretBuf;
    secretBuf.reserve(maxBytes);
    struct ZeroGuard final {
      std::vector<std::uint8_t>& buf;
      ~ZeroGuard() noexcept {
        if (!buf.empty()) secureZero(buf.data(), buf.size());
      }
    } zeroGuard{secretBuf};

    bool exceeded = false;
    for (;;) {
      std::uint8_t byte = 0U;
      const ssize_t n = read(STDIN_FILENO, &byte, 1U);
      if (n < 0) {
        if (errno == EINTR) continue;
        return OFSN_TERMINAL_ERR_IO_ERROR;
      }
      if (n == 0 || byte == '\n') break;
      if (byte == '\r') continue;
      if (exceeded) {
        // 超出 maxBytes 后持续在无回显态静默丢弃剩余字节，直至行尾或 EOF，防止口令尾部回显。
        continue;
      }
      if (secretBuf.size() >= maxBytes) {
        exceeded = true;
        if (!secretBuf.empty()) {
          secureZero(secretBuf.data(), secretBuf.size());
          secretBuf.clear();
        }
        continue;
      }
      secretBuf.push_back(byte);
    }
    if (exceeded) {
      return OFSN_TERMINAL_ERR_LIMIT_EXCEEDED;
    }

    *outLen = static_cast<std::uint64_t>(secretBuf.size());
    if (outBuf == nullptr) return OFSN_ERR_NULL_PTR;
    if (outCap < secretBuf.size()) return OFSN_ERR_BUFFER_TOO_SMALL;
    if (!secretBuf.empty()) {
      std::memcpy(outBuf, secretBuf.data(), secretBuf.size());
    }
    return OFSN_OK;
  } catch (const std::bad_alloc&) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (...) {
    return OFSN_TERMINAL_ERR_IO_ERROR;
  }
}

}  // namespace ofsl::pal::terminal

#endif
