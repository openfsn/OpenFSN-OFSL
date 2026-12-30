// @aiep ofsl-plan-0014-v222-async-model-and-stdlib-core#feature/wave1d-net-fs-tty-ipc-primitives
// Terminal Windows PAL：使用 Console API 实现 TTY 探测、尺寸、原始模式自动恢复、安全输出与无回显口令读取。

#include "../terminal_pal.hpp"

#if defined(_WIN32)
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>

#include <cstdlib>
#include <cstring>
#include <mutex>
#include <new>
#include <vector>

namespace ofsl::pal::terminal {
namespace {

struct RawModeState final {
  std::mutex mutex;
  bool saved = false;
  bool rawActive = false;
  DWORD originalMode = 0U;
  bool atexitRegistered = false;
};

RawModeState& rawModeState() {
  static RawModeState state;
  return state;
}

void restoreConsoleModeOnExit() noexcept {
  auto& st = rawModeState();
  std::lock_guard<std::mutex> lock(st.mutex);
  if (st.saved && st.rawActive) {
    HANDLE hIn = GetStdHandle(STD_INPUT_HANDLE);
    if (hIn != INVALID_HANDLE_VALUE && hIn != nullptr) {
      (void)SetConsoleMode(hIn, st.originalMode);
    }
    st.rawActive = false;
  }
}

[[nodiscard]] HANDLE resolveStdHandle(std::uint32_t streamKind) noexcept {
  switch (streamKind) {
    case 0U: return GetStdHandle(STD_INPUT_HANDLE);
    case 1U: return GetStdHandle(STD_OUTPUT_HANDLE);
    case 2U: return GetStdHandle(STD_ERROR_HANDLE);
    default: return INVALID_HANDLE_VALUE;
  }
}

[[nodiscard]] bool handleIsConsoleTty(HANDLE h) noexcept {
  if (h == INVALID_HANDLE_VALUE || h == nullptr) return false;
  if (GetFileType(h) != FILE_TYPE_CHAR) return false;
  DWORD mode = 0U;
  return GetConsoleMode(h, &mode) != 0;
}

void secureZero(void* ptr, std::size_t len) noexcept {
  if (ptr != nullptr && len > 0U) {
    SecureZeroMemory(ptr, len);
  }
}

}  // namespace

ofsn_status_t isTty(std::uint32_t streamKind, std::int32_t* outValue) noexcept {
  if (outValue == nullptr) return OFSN_ERR_NULL_PTR;
  if (streamKind > 2U) return OFSN_ERR_INVALID_ARG;
  *outValue = handleIsConsoleTty(resolveStdHandle(streamKind)) ? 1 : 0;
  return OFSN_OK;
}

ofsn_status_t getSize(PalTerminalSize* outSize) noexcept {
  if (outSize == nullptr) return OFSN_ERR_NULL_PTR;
  *outSize = PalTerminalSize{};
  HANDLE hOut = GetStdHandle(STD_OUTPUT_HANDLE);
  if (!handleIsConsoleTty(hOut)) {
    return OFSN_TERMINAL_ERR_NOT_A_TTY;
  }
  CONSOLE_SCREEN_BUFFER_INFO csbi{};
  if (GetConsoleScreenBufferInfo(hOut, &csbi) == 0) {
    return OFSN_TERMINAL_ERR_IO_ERROR;
  }
  const int cols = static_cast<int>(csbi.srWindow.Right) - static_cast<int>(csbi.srWindow.Left) + 1;
  const int rows = static_cast<int>(csbi.srWindow.Bottom) - static_cast<int>(csbi.srWindow.Top) + 1;
  outSize->columns = cols > 0 ? static_cast<std::uint32_t>(cols) : 0U;
  outSize->rows = rows > 0 ? static_cast<std::uint32_t>(rows) : 0U;
  outSize->isTty = true;
  return OFSN_OK;
}

ofsn_status_t setRawMode(bool enabled, std::int32_t* outPreviousOrCurrent) noexcept {
  if (outPreviousOrCurrent == nullptr) return OFSN_ERR_NULL_PTR;
  *outPreviousOrCurrent = 0;

  HANDLE hIn = GetStdHandle(STD_INPUT_HANDLE);
  if (!handleIsConsoleTty(hIn)) {
    return OFSN_TERMINAL_ERR_NOT_A_TTY;
  }

  auto& st = rawModeState();
  std::lock_guard<std::mutex> lock(st.mutex);
  DWORD currentMode = 0U;
  if (GetConsoleMode(hIn, &currentMode) == 0) {
    return OFSN_TERMINAL_ERR_IO_ERROR;
  }
  if (!st.saved) {
    st.originalMode = currentMode;
    st.saved = true;
    if (!st.atexitRegistered) {
      std::atexit(&restoreConsoleModeOnExit);
      st.atexitRegistered = true;
    }
  }

  if (enabled) {
    const DWORD rawMode = st.originalMode
        & ~static_cast<DWORD>(ENABLE_ECHO_INPUT | ENABLE_LINE_INPUT | ENABLE_PROCESSED_INPUT);
    if (SetConsoleMode(hIn, rawMode) == 0) {
      return OFSN_TERMINAL_ERR_IO_ERROR;
    }
    st.rawActive = true;
    *outPreviousOrCurrent = 1;
  } else {
    if (SetConsoleMode(hIn, st.originalMode) == 0) {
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

  HANDLE hOut = GetStdHandle(STD_OUTPUT_HANDLE);
  if (hOut == INVALID_HANDLE_VALUE || hOut == nullptr) {
    return OFSN_TERMINAL_ERR_IO_ERROR;
  }

  if (handleIsConsoleTty(hOut)) {
    try {
      const int needed = MultiByteToWideChar(
          CP_UTF8, 0U, text, static_cast<int>(textLen), nullptr, 0);
      if (needed <= 0) return OFSN_TERMINAL_ERR_IO_ERROR;
      std::vector<wchar_t> wide(static_cast<std::size_t>(needed));
      const int converted = MultiByteToWideChar(
          CP_UTF8, 0U, text, static_cast<int>(textLen), wide.data(), needed);
      if (converted != needed) return OFSN_TERMINAL_ERR_IO_ERROR;
      DWORD writtenChars = 0U;
      if (WriteConsoleW(hOut, wide.data(), static_cast<DWORD>(wide.size()), &writtenChars, nullptr) == 0) {
        return OFSN_TERMINAL_ERR_IO_ERROR;
      }
      *outWritten = textLen;
      return OFSN_OK;
    } catch (const std::bad_alloc&) {
      return OFSN_ERR_RESOURCE_EXHAUSTED;
    } catch (...) {
      return OFSN_TERMINAL_ERR_IO_ERROR;
    }
  }

  std::uint64_t total = 0U;
  while (total < textLen) {
    const std::uint64_t rem = textLen - total;
    const DWORD chunk = (rem > 65536ULL) ? 65536U : static_cast<DWORD>(rem);
    DWORD written = 0U;
    if (WriteFile(hOut, text + total, chunk, &written, nullptr) == 0) {
      return OFSN_TERMINAL_ERR_IO_ERROR;
    }
    if (written == 0U) break;
    total += written;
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

  HANDLE hIn = GetStdHandle(STD_INPUT_HANDLE);
  if (!handleIsConsoleTty(hIn)) {
    return OFSN_TERMINAL_ERR_NOT_A_TTY;
  }
  if (outBuf == nullptr && outCap == 0U) {
    *outLen = maxBytes;
    return OFSN_OK;
  }

  DWORD oldMode = 0U;
  if (GetConsoleMode(hIn, &oldMode) == 0) {
    return OFSN_TERMINAL_ERR_IO_ERROR;
  }
  struct ConsoleModeGuard final {
    HANDLE handle;
    DWORD mode;
    ~ConsoleModeGuard() noexcept {
      if (handle != INVALID_HANDLE_VALUE && handle != nullptr) {
        (void)SetConsoleMode(handle, mode);
      }
    }
  } modeGuard{hIn, oldMode};

  const DWORD noEchoMode = (oldMode & ~static_cast<DWORD>(ENABLE_ECHO_INPUT)) | ENABLE_LINE_INPUT;
  if (SetConsoleMode(hIn, noEchoMode) == 0) {
    return OFSN_TERMINAL_ERR_IO_ERROR;
  }

  try {
    std::vector<wchar_t> wideBuf(static_cast<std::size_t>(maxBytes) + 2U, L'\0');
    std::vector<char> utf8Buf;
    struct ZeroGuard final {
      std::vector<wchar_t>& w;
      std::vector<char>& u;
      ~ZeroGuard() noexcept {
        if (!w.empty()) secureZero(w.data(), w.size() * sizeof(wchar_t));
        if (!u.empty()) secureZero(u.data(), u.size());
      }
    } zeroGuard{wideBuf, utf8Buf};

    const DWORD bufCap = static_cast<DWORD>(wideBuf.size());
    DWORD charsRead = 0U;
    if (ReadConsoleW(hIn, wideBuf.data(), bufCap, &charsRead, nullptr) == 0) {
      return OFSN_TERMINAL_ERR_IO_ERROR;
    }

    bool sawNewline = false;
    for (DWORD i = 0U; i < charsRead; ++i) {
      if (wideBuf[i] == L'\n') {
        sawNewline = true;
        break;
      }
    }
    if (!sawNewline && charsRead == bufCap) {
      // 超出缓冲区长度：在恢复回显前持续静默读取并丢弃至换行或 EOF，防止口令尾部回显或泄入下条命令。
      wchar_t drainBuf[256]{};
      struct DrainGuard final {
        wchar_t* ptr;
        std::size_t bytes;
        ~DrainGuard() noexcept { secureZero(ptr, bytes); }
      } drainGuard{drainBuf, sizeof(drainBuf)};
      constexpr DWORD kDrainCap = static_cast<DWORD>(sizeof(drainBuf) / sizeof(drainBuf[0]));
      for (;;) {
        DWORD drained = 0U;
        if (ReadConsoleW(hIn, drainBuf, kDrainCap, &drained, nullptr) == 0 || drained == 0U) {
          break;
        }
        bool done = (drained < kDrainCap);
        for (DWORD i = 0U; i < drained; ++i) {
          if (drainBuf[i] == L'\n' || drainBuf[i] == L'\r') {
            if (drainBuf[i] == L'\n') {
              done = true;
              break;
            }
          }
        }
        secureZero(drainBuf, sizeof(drainBuf));
        if (done) break;
      }
      return OFSN_TERMINAL_ERR_LIMIT_EXCEEDED;
    }

    while (charsRead > 0U && (wideBuf[charsRead - 1U] == L'\n' || wideBuf[charsRead - 1U] == L'\r')) {
      --charsRead;
    }

    if (charsRead == 0U) {
      *outLen = 0U;
      return OFSN_OK;
    }

    const int utf8Len = WideCharToMultiByte(
        CP_UTF8, 0U, wideBuf.data(), static_cast<int>(charsRead), nullptr, 0, nullptr, nullptr);
    if (utf8Len <= 0) return OFSN_TERMINAL_ERR_IO_ERROR;
    if (static_cast<std::uint32_t>(utf8Len) > maxBytes) {
      return OFSN_TERMINAL_ERR_LIMIT_EXCEEDED;
    }
    utf8Buf.resize(static_cast<std::size_t>(utf8Len));
    const int converted = WideCharToMultiByte(
        CP_UTF8, 0U, wideBuf.data(), static_cast<int>(charsRead), utf8Buf.data(), utf8Len, nullptr, nullptr);
    if (converted != utf8Len) return OFSN_TERMINAL_ERR_IO_ERROR;

    *outLen = static_cast<std::uint64_t>(utf8Buf.size());
    if (outBuf == nullptr) return OFSN_ERR_NULL_PTR;
    if (outCap < utf8Buf.size()) return OFSN_ERR_BUFFER_TOO_SMALL;
    std::memcpy(outBuf, utf8Buf.data(), utf8Buf.size());
    return OFSN_OK;
  } catch (const std::bad_alloc&) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (...) {
    return OFSN_TERMINAL_ERR_IO_ERROR;
  }
}

}  // namespace ofsl::pal::terminal

#endif  // defined(_WIN32)
