// @aiep ofsl-rfc-0046-runtime-debug-console-and-diagnostic-logger#feature/rfc0046-layer0-runtime-debug
// Layer 0 每模块实例独立诊断总线实现：零 STL、零堆分配、锁外回调、P6 两阶段故障读取。
#include "ofsn_debug_internal.hpp"
#include "ofsn_exception_status.h"

#include <cstdio>
#include <cstring>
#include <limits>

namespace {

thread_local bool g_debug_sink_emitting = false;

bool isAsciiAlnumDebug(const unsigned char ch) noexcept {
  return (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || (ch >= '0' && ch <= '9');
}

bool isHorizSpaceDebug(const unsigned char ch) noexcept {
  return ch == ' ' || ch == '\t';
}

bool isCredDelimDebug(const unsigned char ch) noexcept {
  return ch == ' ' || ch == '\t' || ch == ',' || ch == ';' || ch == '&'
      || ch == '"' || ch == '\'' || ch == ')' || ch == ']' || ch == '}';
}

bool matchAsciiCiAt(const char* text,
                    const size_t len,
                    const size_t pos,
                    const char* needle,
                    const size_t needleLen) noexcept {
  if (pos + needleLen > len) return false;
  for (size_t j = 0U; j < needleLen; ++j) {
    unsigned char ch = static_cast<unsigned char>(text[pos + j]);
    if (ch >= 'A' && ch <= 'Z') ch = static_cast<unsigned char>(ch + ('a' - 'A'));
    if (static_cast<char>(ch) != needle[j]) return false;
  }
  return true;
}

// 零 STL / 零堆分配：将原始字节流剥离 \r / \n 与 ANSI CSI/OSC 序列，写入定长缓冲。
size_t stripControlAndAnsiInto(const char* src,
                               const size_t srcLen,
                               char* dst,
                               const size_t dstCap) noexcept {
  if (src == nullptr || srcLen == 0U || dst == nullptr || dstCap == 0U) return 0U;
  size_t out = 0U;
  size_t i = 0U;
  while (i < srcLen && out < dstCap) {
    const unsigned char ch = static_cast<unsigned char>(src[i]);
    if (ch == '\r' || ch == '\n') {
      ++i;
      continue;
    }
    if (ch == 0x1BU) {
      if (i + 1U < srcLen && src[i + 1U] == '[') {
        i += 2U;
        while (i < srcLen) {
          const unsigned char csi = static_cast<unsigned char>(src[i]);
          ++i;
          if (csi >= 0x40U && csi <= 0x7EU) break;
        }
        continue;
      }
      if (i + 1U < srcLen && src[i + 1U] == ']') {
        i += 2U;
        while (i < srcLen) {
          if (src[i] == '\x07') {
            ++i;
            break;
          }
          if (src[i] == '\x1b' && i + 1U < srcLen && src[i + 1U] == '\\') {
            i += 2U;
            break;
          }
          ++i;
        }
        continue;
      }
      if (i + 1U < srcLen && static_cast<unsigned char>(src[i + 1U]) >= 0x40U
          && static_cast<unsigned char>(src[i + 1U]) <= 0x5FU) {
        i += 2U;
      } else {
        ++i;
      }
      continue;
    }
    if ((ch < 0x20U && ch != '\t') || ch == 0x7FU) {
      ++i;
      continue;
    }
    dst[out++] = src[i++];
  }
  return out;
}

void pushCharBounded(char* dst, const size_t dstCap, size_t& out, const char ch) noexcept {
  if (out < dstCap) dst[out++] = ch;
}

void pushStrBounded(char* dst, const size_t dstCap, size_t& out, const char* s, const size_t sLen) noexcept {
  for (size_t k = 0U; k < sLen && out < dstCap; ++k) {
    dst[out++] = s[k];
  }
}

size_t emitRedactedValueDebug(const char* text,
                              const size_t len,
                              const size_t valStart,
                              char* dst,
                              const size_t dstCap,
                              size_t& out) noexcept {
  static constexpr char kRedacted[] = "[REDACTED]";
  static constexpr size_t kRedactedLen = 10U;
  if (valStart >= len) return valStart;
  const char first = text[valStart];
  if (first == '"' || first == '\'') {
    size_t valEnd = valStart + 1U;
    while (valEnd < len) {
      if (text[valEnd] == '\\' && valEnd + 1U < len) {
        valEnd += 2U;
        continue;
      }
      if (text[valEnd] == first) break;
      ++valEnd;
    }
    if (valEnd < len && text[valEnd] == first) {
      if (valEnd > valStart + 1U) {
        pushCharBounded(dst, dstCap, out, first);
        pushStrBounded(dst, dstCap, out, kRedacted, kRedactedLen);
        pushCharBounded(dst, dstCap, out, first);
      } else {
        pushCharBounded(dst, dstCap, out, first);
        pushCharBounded(dst, dstCap, out, first);
      }
      return valEnd + 1U;
    }
    pushStrBounded(dst, dstCap, out, kRedacted, kRedactedLen);
    return len;
  }
  if (isCredDelimDebug(static_cast<unsigned char>(first))) return valStart;
  size_t valEnd = valStart;
  while (valEnd < len && !isCredDelimDebug(static_cast<unsigned char>(text[valEnd]))) {
    ++valEnd;
  }
  if (valEnd > valStart) {
    pushStrBounded(dst, dstCap, out, kRedacted, kRedactedLen);
  }
  return valEnd;
}

// 零 STL 双向净化：同时剥离控制符/ANSI 逃逸序列并脱敏行内凭据，输出到调用方栈缓冲。
size_t sanitizeDebugMessage(const char* src,
                            const size_t srcLen,
                            char* dst,
                            const size_t dstCap) noexcept {
  if (src == nullptr || srcLen == 0U || dst == nullptr || dstCap == 0U) return 0U;
  char stripped[4096]{};
  const size_t len = stripControlAndAnsiInto(src, srcLen, stripped, sizeof(stripped));
  if (len == 0U) return 0U;

  static constexpr const char* const kCredKeys[] = {
      "authorization", "api_key", "api-key", "apikey", "password", "passwd", "secret", "token"
  };
  static constexpr size_t kCredKeyLens[] = {
      13U, 7U, 7U, 6U, 8U, 6U, 6U, 5U
  };
  constexpr size_t kKeyCount = sizeof(kCredKeys) / sizeof(kCredKeys[0]);
  constexpr char kBearer[] = "bearer";
  constexpr size_t kBearerLen = 6U;

  size_t out = 0U;
  size_t i = 0U;
  while (i < len && out < dstCap) {
    const bool leftBoundary = (i == 0U) || !isAsciiAlnumDebug(static_cast<unsigned char>(stripped[i - 1U]));
    bool handled = false;
    if (leftBoundary) {
      if (matchAsciiCiAt(stripped, len, i, kBearer, kBearerLen)
          && i + kBearerLen < len
          && isHorizSpaceDebug(static_cast<unsigned char>(stripped[i + kBearerLen]))) {
        size_t wsEnd = i + kBearerLen;
        while (wsEnd < len && isHorizSpaceDebug(static_cast<unsigned char>(stripped[wsEnd]))) {
          ++wsEnd;
        }
        if (wsEnd < len && !isCredDelimDebug(static_cast<unsigned char>(stripped[wsEnd]))) {
          pushStrBounded(dst, dstCap, out, stripped + i, wsEnd - i);
          i = emitRedactedValueDebug(stripped, len, wsEnd, dst, dstCap, out);
          handled = true;
        }
      }
      if (!handled) {
        for (size_t k = 0U; k < kKeyCount; ++k) {
          const size_t keyLen = kCredKeyLens[k];
          if (!matchAsciiCiAt(stripped, len, i, kCredKeys[k], keyLen)) continue;
          size_t cursor = i + keyLen;
          if (cursor < len && (stripped[cursor] == '"' || stripped[cursor] == '\'')) ++cursor;
          while (cursor < len && isHorizSpaceDebug(static_cast<unsigned char>(stripped[cursor]))) ++cursor;
          if (cursor >= len || (stripped[cursor] != '=' && stripped[cursor] != ':')) continue;
          ++cursor;
          while (cursor < len && isHorizSpaceDebug(static_cast<unsigned char>(stripped[cursor]))) ++cursor;
          if (k == 0U
              && matchAsciiCiAt(stripped, len, cursor, kBearer, kBearerLen)
              && cursor + kBearerLen < len
              && isHorizSpaceDebug(static_cast<unsigned char>(stripped[cursor + kBearerLen]))) {
            size_t bearerWsEnd = cursor + kBearerLen;
            while (bearerWsEnd < len && isHorizSpaceDebug(static_cast<unsigned char>(stripped[bearerWsEnd]))) {
              ++bearerWsEnd;
            }
            if (bearerWsEnd < len && !isCredDelimDebug(static_cast<unsigned char>(stripped[bearerWsEnd]))) {
              pushStrBounded(dst, dstCap, out, stripped + i, bearerWsEnd - i);
              i = emitRedactedValueDebug(stripped, len, bearerWsEnd, dst, dstCap, out);
              handled = true;
              break;
            }
          }
          if (cursor < len) {
            const char vFirst = stripped[cursor];
            const bool hasNonEmpty = (vFirst == '"' || vFirst == '\'')
                ? (cursor + 1U < len && stripped[cursor + 1U] != vFirst)
                : !isCredDelimDebug(static_cast<unsigned char>(vFirst));
            if (hasNonEmpty) {
              pushStrBounded(dst, dstCap, out, stripped + i, cursor - i);
              i = emitRedactedValueDebug(stripped, len, cursor, dst, dstCap, out);
              handled = true;
              break;
            }
          }
        }
      }
    }
    if (!handled) {
      pushCharBounded(dst, dstCap, out, stripped[i]);
      ++i;
    }
  }
  return out;
}

const char* faultKindName(const uint8_t kind) noexcept {
  switch (kind) {
    case OFSN_DEBUG_FAULT_EXCEPTION:
      return "exception";
    case OFSN_DEBUG_FAULT_ASSERT:
      return "assert";
    case OFSN_DEBUG_FAULT_RUNTIME:
      return "runtime";
    case OFSN_DEBUG_FAULT_AUDIT:
      return "audit";
    default:
      return "none";
  }
}

// 纯缓冲追加器：同时支持 nullptr 探测长度模式与实际写入模式，避免双份逻辑漂移。
struct JsonBufferWriter final {
  uint8_t* buffer = nullptr;
  uint64_t capacity = 0U;
  uint64_t written = 0U;

  void writeByte(const char ch) noexcept {
    if (buffer != nullptr && written < capacity) {
      buffer[written] = static_cast<uint8_t>(ch);
    }
    ++written;
  }

  void writeRaw(const char* text) noexcept {
    if (text == nullptr) return;
    for (size_t i = 0U; text[i] != '\0'; ++i) {
      writeByte(text[i]);
    }
  }

  void writeU64(const uint64_t value) noexcept {
    char digits[32]{};
    const int count = std::snprintf(
        digits, sizeof(digits), "%llu", static_cast<unsigned long long>(value));
    if (count > 0) writeRaw(digits);
  }

  void writeI32(const int32_t value) noexcept {
    char digits[24]{};
    const int count = std::snprintf(digits, sizeof(digits), "%d", static_cast<int>(value));
    if (count > 0) writeRaw(digits);
  }

  static size_t validUtf8SeqLen(const char* text, const size_t pos) noexcept {
    const unsigned char b0 = static_cast<unsigned char>(text[pos]);
    if (b0 < 0x80U) return 1U;
    if (b0 >= 0xC2U && b0 <= 0xDFU) {
      const unsigned char b1 = static_cast<unsigned char>(text[pos + 1U]);
      return (b1 >= 0x80U && b1 <= 0xBFU) ? 2U : 0U;
    }
    if (b0 >= 0xE0U && b0 <= 0xEFU) {
      const unsigned char b1 = static_cast<unsigned char>(text[pos + 1U]);
      if (b1 == 0U) return 0U;
      const unsigned char b2 = static_cast<unsigned char>(text[pos + 2U]);
      const bool validB1 = (b0 == 0xE0U) ? (b1 >= 0xA0U && b1 <= 0xBFU)
          : (b0 == 0xEDU) ? (b1 >= 0x80U && b1 <= 0x9FU)
          : (b1 >= 0x80U && b1 <= 0xBFU);
      return (validB1 && b2 >= 0x80U && b2 <= 0xBFU) ? 3U : 0U;
    }
    if (b0 >= 0xF0U && b0 <= 0xF4U) {
      const unsigned char b1 = static_cast<unsigned char>(text[pos + 1U]);
      if (b1 == 0U) return 0U;
      const unsigned char b2 = static_cast<unsigned char>(text[pos + 2U]);
      if (b2 == 0U) return 0U;
      const unsigned char b3 = static_cast<unsigned char>(text[pos + 3U]);
      const bool validB1 = (b0 == 0xF0U) ? (b1 >= 0x90U && b1 <= 0xBFU)
          : (b0 == 0xF4U) ? (b1 >= 0x80U && b1 <= 0x8FU)
          : (b1 >= 0x80U && b1 <= 0xBFU);
      return (validB1 && b2 >= 0x80U && b2 <= 0xBFU && b3 >= 0x80U && b3 <= 0xBFU) ? 4U : 0U;
    }
    return 0U;
  }

  void writeJsonString(const char* text) noexcept {
    static constexpr char kHex[] = "0123456789abcdef";
    writeByte('"');
    if (text != nullptr) {
      size_t i = 0U;
      while (text[i] != '\0') {
        const unsigned char byte = static_cast<unsigned char>(text[i]);
        if (byte == '"' || byte == '\\') {
          writeByte('\\');
          writeByte(static_cast<char>(byte));
          ++i;
        } else if (byte == '\b') {
          writeRaw("\\b");
          ++i;
        } else if (byte == '\f') {
          writeRaw("\\f");
          ++i;
        } else if (byte == '\n') {
          writeRaw("\\n");
          ++i;
        } else if (byte == '\r') {
          writeRaw("\\r");
          ++i;
        } else if (byte == '\t') {
          writeRaw("\\t");
          ++i;
        } else if (byte < 0x20U) {
          writeRaw("\\u00");
          writeByte(kHex[(byte >> 4U) & 0x0FU]);
          writeByte(kHex[byte & 0x0FU]);
          ++i;
        } else if (byte < 0x80U) {
          writeByte(static_cast<char>(byte));
          ++i;
        } else {
          // 严格校验多字节 UTF-8 序列；异常文本中的非法/本地编码字节规范化为 '?'，避免阻断 Canonical JSON 解码。
          const size_t seqLen = validUtf8SeqLen(text, i);
          if (seqLen > 0U) {
            for (size_t k = 0U; k < seqLen; ++k) {
              writeByte(text[i + k]);
            }
            i += seqLen;
          } else {
            writeByte('?');
            ++i;
          }
        }
      }
    }
    writeByte('"');
  }
};

struct RingSnapshot final {
  uint32_t mode = 0U;
  int32_t console_stdout_enabled = 1;
  uint32_t matched_count = 0U;
  uint64_t dropped = 0U;
  uint64_t next_sequence = 1U;
};

// 单次加锁截取一致的故障环点时快照，确保输出的 count 与 faults 数组长度严格相等。
RingSnapshot snapshotRingSlots(
    ofsl::runtime::detail::FaultSlot* outSlots,
    const uint32_t outCapacity) noexcept {
  RingSnapshot snapshot{};
  auto& bus = ofsl::runtime::detail::g_diagnostic_bus;
  ofsl::runtime::detail::spinLockBus(bus.lock);
  snapshot.mode = bus.mode;
  snapshot.console_stdout_enabled = bus.console_stdout_enabled;
  snapshot.dropped = bus.dropped_count;
  snapshot.next_sequence = bus.next_sequence;
  uint32_t count = bus.fault_count;
  if (count > OFSN_DEBUG_FAULT_RING_CAPACITY) count = OFSN_DEBUG_FAULT_RING_CAPACITY;
  if (outSlots != nullptr && count > outCapacity) count = outCapacity;
  snapshot.matched_count = count;
  if (outSlots != nullptr) {
    for (uint32_t i = 0U; i < count; ++i) {
      const uint32_t idx = (bus.fault_head + i) % OFSN_DEBUG_FAULT_RING_CAPACITY;
      outSlots[i] = bus.slots[idx];
    }
  }
  ofsl::runtime::detail::spinUnlockBus(bus.lock);
  return snapshot;
}

void writeSlotJson(
    JsonBufferWriter& writer,
    const ofsl::runtime::detail::FaultSlot& slot) noexcept {
  // 按 UTF-8 严格字典序输出键，满足 OFSL Canonical JSON 校验契约。
  writer.writeRaw("{\"file\":");
  writer.writeJsonString(slot.file);
  writer.writeRaw(",\"function\":");
  writer.writeJsonString(slot.function);
  writer.writeRaw(",\"kind\":");
  writer.writeJsonString(faultKindName(slot.kind));
  writer.writeRaw(",\"level\":");
  writer.writeU64(slot.level);
  writer.writeRaw(",\"line\":");
  writer.writeU64(slot.line);
  writer.writeRaw(",\"sequence\":");
  writer.writeU64(slot.sequence);
  writer.writeRaw(",\"status\":");
  writer.writeI32(slot.status);
  writer.writeRaw(",\"summary\":");
  writer.writeJsonString(slot.summary);
  writer.writeRaw(",\"timestampNs\":");
  writer.writeU64(slot.timestamp_ns);
  writer.writeByte('}');
}

ofsn_status_t invokeSinkUnlocked(
    const ofsn_debug_sink_fn sink,
    void* const userdata,
    const int32_t level,
    const char* const message,
    const uint64_t messageLength) noexcept {
  if (sink == nullptr) return OFSN_OK;
  if (g_debug_sink_emitting) return OFSN_ERR_BUSY;
  g_debug_sink_emitting = true;
  const ofsn_status_t status = ofsl::runtime::invokeWithExceptionStatus([&] {
    sink(level, message == nullptr ? "" : message, messageLength, userdata);
  });
  g_debug_sink_emitting = false;
  return status;
}

}  // namespace

extern "C" ofsn_status_t ofsn_debug_configure(const ofsn_debug_config_t* config) {
  if (config == nullptr) return OFSN_ERR_NULL_PTR;
  if (config->struct_size != sizeof(ofsn_debug_config_t)) return OFSN_ERR_INVALID_ARG;
  if (config->mode > OFSN_DEBUG_MODE_VERBOSE) return OFSN_ERR_INVALID_ARG;
  if (config->min_level > OFSN_DEBUG_LEVEL_FATAL) return OFSN_ERR_INVALID_ARG;
  if (config->console_stdout_enabled != 0 && config->console_stdout_enabled != 1) {
    return OFSN_ERR_INVALID_ARG;
  }
  constexpr uint32_t kAllowedFlags = OFSN_DEBUG_FLAG_CONSOLE_STDOUT
      | OFSN_DEBUG_FLAG_FAULT_RING
      | OFSN_DEBUG_FLAG_STDERR_DIAGNOSTICS;
  if ((config->flags & ~kAllowedFlags) != 0U) return OFSN_ERR_INVALID_ARG;

  auto& bus = ofsl::runtime::detail::g_diagnostic_bus;
  ofsl::runtime::detail::spinLockBus(bus.lock);
  bus.mode = config->mode;
  bus.console_stdout_enabled = config->console_stdout_enabled;
  bus.min_level = config->min_level;
  bus.flags = config->flags;
  if (config->console_stdout_enabled != 0) {
    bus.flags |= OFSN_DEBUG_FLAG_CONSOLE_STDOUT;
  } else {
    bus.flags &= ~OFSN_DEBUG_FLAG_CONSOLE_STDOUT;
  }
  ofsl::runtime::detail::spinUnlockBus(bus.lock);
  return OFSN_OK;
}

extern "C" ofsn_status_t ofsn_debug_get_config(ofsn_debug_config_t* out_config) {
  if (out_config == nullptr) return OFSN_ERR_NULL_PTR;
  if (out_config->struct_size != 0U && out_config->struct_size != sizeof(ofsn_debug_config_t)) {
    return OFSN_ERR_INVALID_ARG;
  }
  auto& bus = ofsl::runtime::detail::g_diagnostic_bus;
  ofsl::runtime::detail::spinLockBus(bus.lock);
  out_config->struct_size = static_cast<uint32_t>(sizeof(ofsn_debug_config_t));
  out_config->mode = bus.mode;
  out_config->console_stdout_enabled = bus.console_stdout_enabled;
  out_config->min_level = bus.min_level;
  out_config->flags = bus.flags;
  ofsl::runtime::detail::spinUnlockBus(bus.lock);
  return OFSN_OK;
}

extern "C" ofsn_status_t ofsn_debug_set_sink(ofsn_debug_sink_fn sink, void* userdata) {
  ofsl::runtime::detail::setBusSink(sink, userdata);
  return OFSN_OK;
}

extern "C" ofsn_status_t ofsn_debug_emit(
    const int32_t level,
    const char* message,
    const uint64_t message_length) {
  if (message == nullptr && message_length != 0U) return OFSN_ERR_NULL_PTR;
  if (message_length > static_cast<uint64_t>(std::numeric_limits<size_t>::max())) {
    return OFSN_ERR_INVALID_ARG;
  }

  ofsn_debug_sink_fn sink = nullptr;
  void* userdata = nullptr;
  uint32_t mode = OFSN_DEBUG_MODE_PROD_SILENT;
  uint32_t minLevel = OFSN_DEBUG_LEVEL_WARN;
  uint32_t flags = 0U;
  ofsl::runtime::detail::snapshotBusSinkAndMode(&sink, &userdata, &mode, &minLevel, &flags);

  char cleanBuf[4096]{};
  const size_t cleanLen = (message != nullptr && message_length > 0U)
      ? sanitizeDebugMessage(message, static_cast<size_t>(message_length), cleanBuf, sizeof(cleanBuf) - 1U)
      : 0U;
  cleanBuf[cleanLen] = '\0';

  if (level >= OFSN_DEBUG_LEVEL_ERROR) {
    char boundedSummary[OFSN_DEBUG_SUMMARY_MAX_BYTES]{};
    ofsl::runtime::detail::copyBoundedBytes(
        boundedSummary, sizeof(boundedSummary), cleanBuf, cleanLen);
    ofsl::runtime::detail::recordFaultToBus(
        OFSN_ERR_INTERNAL,
        level,
        OFSN_DEBUG_FAULT_RUNTIME,
        boundedSummary,
        "",
        0U,
        "ofsn_debug_emit");
  }

  if (sink != nullptr) {
    return invokeSinkUnlocked(sink, userdata, level, cleanBuf, static_cast<uint64_t>(cleanLen));
  }

  if (mode >= OFSN_DEBUG_MODE_DIAGNOSTIC
      && (flags & OFSN_DEBUG_FLAG_STDERR_DIAGNOSTICS) != 0U
      && level >= static_cast<int32_t>(minLevel)) {
    if (cleanLen > 0U) {
      std::fwrite(cleanBuf, 1U, cleanLen, stderr);
      std::fputc('\n', stderr);
    }
  }
  return OFSN_OK;
}

extern "C" ofsn_status_t ofsn_debug_read_faults(
    uint8_t* buffer,
    const uint64_t buffer_capacity,
    uint64_t* out_length) {
  if (out_length == nullptr) return OFSN_ERR_NULL_PTR;
  if (buffer == nullptr && buffer_capacity != 0U) return OFSN_ERR_NULL_PTR;

  ofsl::runtime::detail::FaultSlot matchedSlots[OFSN_DEBUG_FAULT_RING_CAPACITY];
  const RingSnapshot snapshot = snapshotRingSlots(matchedSlots, OFSN_DEBUG_FAULT_RING_CAPACITY);
  JsonBufferWriter writer{buffer, buffer == nullptr ? 0U : buffer_capacity, 0U};
  // 按 UTF-8 严格字典序输出键，确保下游可直接经 Canonical JSON 解码消费。
  writer.writeRaw("{\"capacity\":");
  writer.writeU64(OFSN_DEBUG_FAULT_RING_CAPACITY);
  writer.writeRaw(",\"consoleStdoutEnabled\":");
  writer.writeRaw(snapshot.console_stdout_enabled != 0 ? "true" : "false");
  writer.writeRaw(",\"count\":");
  writer.writeU64(snapshot.matched_count);
  writer.writeRaw(",\"dropped\":");
  writer.writeU64(snapshot.dropped);
  writer.writeRaw(",\"faults\":[");

  for (uint32_t i = 0U; i < snapshot.matched_count; ++i) {
    if (i > 0U) writer.writeByte(',');
    writeSlotJson(writer, matchedSlots[i]);
  }
  writer.writeRaw("],\"mode\":");
  writer.writeU64(snapshot.mode);
  writer.writeRaw(",\"nextSequence\":");
  writer.writeU64(snapshot.next_sequence);
  writer.writeRaw(",\"schemaVersion\":1}");

  *out_length = writer.written;
  if (buffer == nullptr) return OFSN_OK;
  if (buffer_capacity < writer.written) return OFSN_ERR_BUFFER_TOO_SMALL;
  return OFSN_OK;
}

extern "C" ofsn_status_t ofsn_debug_console_write(
    const int32_t level,
    const char* message,
    const uint64_t message_length) {
  if (message == nullptr && message_length != 0U) return OFSN_ERR_NULL_PTR;
  if (message_length > static_cast<uint64_t>(std::numeric_limits<size_t>::max())) {
    return OFSN_ERR_INVALID_ARG;
  }

  auto& bus = ofsl::runtime::detail::g_diagnostic_bus;
  ofsl::runtime::detail::spinLockBus(bus.lock);
  const int32_t enabled = bus.console_stdout_enabled;
  const uint32_t flags = bus.flags;
  ofsl::runtime::detail::spinUnlockBus(bus.lock);

  if (enabled == 0 || (flags & OFSN_DEBUG_FLAG_CONSOLE_STDOUT) == 0U) {
    return OFSN_OK;
  }

  FILE* const stream = level >= OFSN_DEBUG_LEVEL_WARN ? stderr : stdout;
  if (message != nullptr && message_length > 0U) {
    char cleanBuf[4096]{};
    const size_t cleanLen = sanitizeDebugMessage(
        message, static_cast<size_t>(message_length), cleanBuf, sizeof(cleanBuf));
    if (cleanLen > 0U) {
      std::fwrite(cleanBuf, 1U, cleanLen, stream);
    }
  }
  std::fputc('\n', stream);
  return OFSN_OK;
}

extern "C" void ofsn_debug_record_fault(
    const int32_t status,
    const int32_t level,
    const uint32_t kind,
    const char* summary,
    const char* file,
    const uint32_t line,
    const char* function) {
  ofsl::runtime::detail::recordFaultToBus(status, level, kind, summary, file, line, function);
}

extern "C" void ofsn_debug_assert(
    const int32_t condition,
    const char* expression,
    const char* file,
    const uint32_t line,
    const char* function) {
  if (condition != 0) return;
  const char* const rawSummary =
      (expression != nullptr && expression[0] != '\0') ? expression : "assertion failed";
  char cleanSummary[OFSN_DEBUG_SUMMARY_MAX_BYTES]{};
  const size_t cleanSummaryLen = sanitizeDebugMessage(
      rawSummary, std::strlen(rawSummary), cleanSummary, sizeof(cleanSummary) - 1U);
  cleanSummary[cleanSummaryLen] = '\0';
  const char* const summary = cleanSummaryLen > 0U ? cleanSummary : "assertion failed";
  ofsl::runtime::detail::recordFaultToBus(
      OFSN_ERR_INTERNAL,
      OFSN_DEBUG_LEVEL_ERROR,
      OFSN_DEBUG_FAULT_ASSERT,
      summary,
      file,
      line,
      function);

  ofsn_debug_sink_fn sink = nullptr;
  void* userdata = nullptr;
  uint32_t mode = OFSN_DEBUG_MODE_PROD_SILENT;
  uint32_t minLevel = OFSN_DEBUG_LEVEL_WARN;
  uint32_t flags = 0U;
  ofsl::runtime::detail::snapshotBusSinkAndMode(&sink, &userdata, &mode, &minLevel, &flags);
  if (sink != nullptr) {
    (void)invokeSinkUnlocked(
        sink, userdata, OFSN_DEBUG_LEVEL_ERROR, summary, static_cast<uint64_t>(std::strlen(summary)));
  } else if (mode >= OFSN_DEBUG_MODE_DIAGNOSTIC
      && (flags & OFSN_DEBUG_FLAG_STDERR_DIAGNOSTICS) != 0U) {
    std::fprintf(stderr, "[OFSL ASSERT] %s (%s:%u)\n",
        summary, file == nullptr ? "" : file, static_cast<unsigned>(line));
  }
}
