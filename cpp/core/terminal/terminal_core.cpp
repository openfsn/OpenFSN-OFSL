// @aiep ofsl-plan-0014-v222-async-model-and-stdlib-core#feature/wave1d-net-fs-tty-ipc-primitives
// terminal 核心：防终端转义逃逸净化状态机（剥离 OSC 52/8/0/2、DCS/APC/PM/SOS、非 SGR CSI 与 C0/C1 控制字符）与 PAL 桥接。

#include "terminal_core.h"

#include "../ofstd/ofstd_storage.h"
#include "../../pal/terminal/terminal_pal.hpp"
#include "../../runtime/ofsn_exception_status.h"
#include "../../runtime/ofsn_security_limits.h"

#include <cstddef>
#include <cstdint>
#include <cstring>

namespace ofsl::terminal {

ofsn_status_t generatedCanonicalEncodeTerminalSize(
    const TerminalSize& input,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept;

namespace {

using ofsl::ofstd::TextStorage;

constexpr std::uint64_t kMaxTerminalOutputBytes = OFSN_LIMIT_PROCESS_MAX_OUTPUT_BYTES_HARD_MAX;
constexpr std::uint32_t kDefaultSecretMaxBytes = 256U;
constexpr std::uint32_t kHardSecretMaxBytes = 4096U;
constexpr std::size_t kMaxSafeSgrParams = 32U;

[[nodiscard]] bool isSafeSgrCsi(const char* text, std::size_t len, std::size_t escPos, std::size_t* outEndPos) noexcept {
  // 合法安全 SGR 格式：\x1b[ [0-9;]{0,32} m
  if (escPos + 2U >= len || text[escPos] != 0x1b || text[escPos + 1U] != '[') return false;
  std::size_t pos = escPos + 2U;
  std::size_t paramLen = 0U;
  while (pos < len) {
    const unsigned char c = static_cast<unsigned char>(text[pos]);
    if (c >= 0x30U && c <= 0x3fU) {
      ++pos;
      ++paramLen;
      continue;
    }
    break;
  }
  const std::size_t paramEnd = pos;
  while (pos < len) {
    const unsigned char c = static_cast<unsigned char>(text[pos]);
    if (c >= 0x20U && c <= 0x2fU) {
      ++pos;
      continue;
    }
    break;
  }
  const std::size_t interEnd = pos;
  if (pos >= len) {
    *outEndPos = len;
    return false;
  }
  const unsigned char finalByte = static_cast<unsigned char>(text[pos]);
  if (finalByte >= 0x40U && finalByte <= 0x7eU) {
    *outEndPos = pos + 1U;
  } else {
    *outEndPos = pos;
    return false;
  }

  // 仅放行无中间字节、参数仅含 [0-9;] 且终止字节为 'm' 的 SGR 序列。
  if (finalByte != 'm' || interEnd != paramEnd || paramLen > kMaxSafeSgrParams) {
    return false;
  }
  for (std::size_t i = escPos + 2U; i < paramEnd; ++i) {
    const char ch = text[i];
    if (!((ch >= '0' && ch <= '9') || ch == ';')) return false;
  }
  return true;
}

// 跳过 OSC/DCS/SOS/PM/APC 字符串控制序列直至 BEL (0x07) 或 ST (\x1b\\) 或输入末尾。
[[nodiscard]] std::size_t skipStringControlSequence(
    const char* text,
    std::size_t len,
    std::size_t bodyStart,
    bool allowBelTerminator) noexcept {
  std::size_t pos = bodyStart;
  while (pos < len) {
    const unsigned char c = static_cast<unsigned char>(text[pos]);
    if (allowBelTerminator && c == 0x07U) {
      return pos + 1U;
    }
    if (c == 0x1bU) {
      if (pos + 1U < len && text[pos + 1U] == '\\') {
        return pos + 2U;
      }
      // 遇到新的孤立 ESC，中止当前未闭合序列并从此处继续净化。
      return pos;
    }
    // UTF-8 C1 ST (U+009C = 0xC2 0x9C)
    if (c == 0xc2U && pos + 1U < len && static_cast<unsigned char>(text[pos + 1U]) == 0x9cU) {
      return pos + 2U;
    }
    ++pos;
  }
  return len;
}

void sanitizeTerminalText(const char* text, std::size_t len, TextStorage* out) {
  out->clear();
  out->reserve(len);
  std::size_t pos = 0U;
  while (pos < len) {
    const unsigned char c = static_cast<unsigned char>(text[pos]);
    // 保留安全空白与可打印 ASCII。
    if (c == '\t' || c == '\n' || c == '\r' || (c >= 0x20U && c <= 0x7eU)) {
      out->push_back(static_cast<char>(c));
      ++pos;
      continue;
    }
    // 拦截 8-bit UTF-8 C1 控制码（U+0080..U+009F = 0xC2 0x80..0x9F），防 8-bit OSC/CSI/DCS 绕过。
    if (c == 0xc2U && pos + 1U < len) {
      const unsigned char next = static_cast<unsigned char>(text[pos + 1U]);
      if (next >= 0x80U && next <= 0x9fU) {
        if (next == 0x9dU || next == 0x90U || next == 0x98U || next == 0x9eU || next == 0x9fU) {
          // 8-bit OSC / DCS / SOS / PM / APC
          pos = skipStringControlSequence(text, len, pos + 2U, next == 0x9dU);
        } else if (next == 0x9bU) {
          // 8-bit CSI：剥离整个 CSI 序列
          pos += 2U;
          while (pos < len && static_cast<unsigned char>(text[pos]) >= 0x20U
              && static_cast<unsigned char>(text[pos]) <= 0x3fU) {
            ++pos;
          }
          if (pos < len && static_cast<unsigned char>(text[pos]) >= 0x40U
              && static_cast<unsigned char>(text[pos]) <= 0x7eU) {
            ++pos;
          }
        } else {
          pos += 2U;
        }
        continue;
      }
    }
    // 其他非 ASCII 合法 UTF-8 字节直接透传（入口胶水已校验 UTF-8 合法性）。
    if (c >= 0x80U) {
      out->push_back(static_cast<char>(c));
      ++pos;
      continue;
    }
    // 处理 7-bit ESC 转义序列。
    if (c == 0x1bU) {
      if (pos + 1U >= len) {
        ++pos;
        continue;
      }
      const unsigned char next = static_cast<unsigned char>(text[pos + 1U]);
      if (next == '[') {
        std::size_t csiEnd = pos + 2U;
        if (isSafeSgrCsi(text, len, pos, &csiEnd)) {
          out->append(text + pos, csiEnd - pos);
        }
        pos = csiEnd;
        continue;
      }
      if (next == ']') {
        // OSC（含 OSC 52 剪贴板写入、OSC 8 伪造超链接、OSC 0/1/2 窗口标题注入）整段剥离。
        pos = skipStringControlSequence(text, len, pos + 2U, true);
        continue;
      }
      if (next == 'P' || next == 'X' || next == '^' || next == '_') {
        // DCS / SOS / PM / APC 整段剥离。
        pos = skipStringControlSequence(text, len, pos + 2U, false);
        continue;
      }
      if (next >= 0x20U && next <= 0x2fU) {
        // nF ESC 序列（如字符集切换 \x1b(0）
        pos += 2U;
        while (pos < len && static_cast<unsigned char>(text[pos]) >= 0x20U
            && static_cast<unsigned char>(text[pos]) <= 0x2fU) {
          ++pos;
        }
        if (pos < len && static_cast<unsigned char>(text[pos]) >= 0x30U
            && static_cast<unsigned char>(text[pos]) <= 0x7eU) {
          ++pos;
        }
        continue;
      }
      // 双字节 ESC 序列（如 \x1bc RIS 重置终端）整段剥离。
      pos += 2U;
      continue;
    }
    // 其余 C0 控制字符与 DEL (0x7F) 全部剥离。
    ++pos;
  }
}

}  // namespace

ofsn_status_t isTty(std::uint32_t stream_kind, std::int32_t* out_value) noexcept {
  return ofsl::pal::terminal::isTty(stream_kind, out_value);
}

ofsn_status_t getSize(
    const ofsn_context_t* context,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  (void)context;
  if (out_len == nullptr || (out_buf == nullptr && out_cap != 0U)) return OFSN_ERR_NULL_PTR;
  ofsl::pal::terminal::PalTerminalSize palSize{};
  const ofsn_status_t st = ofsl::pal::terminal::getSize(&palSize);
  if (st != OFSN_OK) return st;
  TerminalSize info{};
  info.columns = palSize.columns;
  info.rows = palSize.rows;
  info.isTty = palSize.isTty;
  return generatedCanonicalEncodeTerminalSize(info, out_buf, out_cap, out_len);
}

ofsn_status_t setRawMode(
    const ofsn_context_t* context,
    std::int32_t enabled,
    std::int32_t* out_value) noexcept {
  (void)context;
  return ofsl::pal::terminal::setRawMode(enabled != 0, out_value);
}

ofsn_status_t sanitizeOutput(
    const char* text,
    std::uint64_t text_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  if (out_len == nullptr || (out_buf == nullptr && out_cap != 0U)) return OFSN_ERR_NULL_PTR;
  if (text == nullptr && text_len != 0U) return OFSN_ERR_NULL_PTR;
  if (text_len > kMaxTerminalOutputBytes) return OFSN_TERMINAL_ERR_LIMIT_EXCEEDED;

  ofsn_status_t status = OFSN_ERR_INTERNAL;
  const ofsn_status_t exc = ofsl::runtime::invokeWithExceptionStatus([&] {
    TextStorage sanitized;
    sanitizeTerminalText(text == nullptr ? "" : text, static_cast<std::size_t>(text_len), &sanitized);
    *out_len = static_cast<std::uint64_t>(sanitized.size());
    if (out_buf == nullptr && out_cap == 0U) {
      status = OFSN_OK;
      return;
    }
    if (out_buf == nullptr) {
      status = OFSN_ERR_NULL_PTR;
      return;
    }
    if (out_cap < sanitized.size()) {
      status = OFSN_ERR_BUFFER_TOO_SMALL;
      return;
    }
    if (!sanitized.empty()) {
      std::memcpy(out_buf, sanitized.data(), sanitized.size());
    }
    status = OFSN_OK;
  });
  return exc == OFSN_OK ? status : exc;
}

ofsn_status_t writeSanitized(
    const ofsn_context_t* context,
    const char* text,
    std::uint64_t text_len,
    std::uint64_t* out_value) noexcept {
  (void)context;
  if (out_value == nullptr) return OFSN_ERR_NULL_PTR;
  *out_value = 0U;
  if (text == nullptr && text_len != 0U) return OFSN_ERR_NULL_PTR;
  if (text_len > kMaxTerminalOutputBytes) return OFSN_TERMINAL_ERR_LIMIT_EXCEEDED;

  ofsn_status_t status = OFSN_ERR_INTERNAL;
  const ofsn_status_t exc = ofsl::runtime::invokeWithExceptionStatus([&] {
    TextStorage sanitized;
    sanitizeTerminalText(text == nullptr ? "" : text, static_cast<std::size_t>(text_len), &sanitized);
    status = ofsl::pal::terminal::writeStdout(
        sanitized.data(), static_cast<std::uint64_t>(sanitized.size()), out_value);
  });
  return exc == OFSN_OK ? status : exc;
}

ofsn_status_t readSecretLine(
    const ofsn_context_t* context,
    std::uint32_t max_bytes,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  (void)context;
  if (out_len == nullptr || (out_buf == nullptr && out_cap != 0U)) return OFSN_ERR_NULL_PTR;
  if (max_bytes > kHardSecretMaxBytes) return OFSN_TERMINAL_ERR_LIMIT_EXCEEDED;
  const std::uint32_t effectiveMax = (max_bytes == 0U) ? kDefaultSecretMaxBytes : max_bytes;
  return ofsl::pal::terminal::readSecretLine(effectiveMax, out_buf, out_cap, out_len);
}

}  // namespace ofsl::terminal
