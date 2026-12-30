// @aiep ofsl-logger-plan-0002-diagnostic-and-log-kit#feature/logger0002-logger-v2-diagnostic
// logger 模块唯一 C++ Core 实现：
// 1. 512 槽 Flight Recorder 环形缓冲（单条载荷 <= 4 KB UTF-8 安全截断、覆盖不阻塞、线程安全）；
// 2. Span 追踪（单调 spanId、OFSN_LOGGER_ERR_INVALID_SPAN）；
// 3. 零 OS 路径逻辑槽位校验与 PAL 调度；全部遵守零 STL findings 与无异常边界规则。
#include "logger_internal.hpp"

#include "../ofstd/ofstd_canonical_json_try.h"
#include "../../runtime/ofsn_utf8.h"

#include <chrono>
#include <cstddef>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <ctime>
#include <mutex>
#include <new>
#include <thread>
#include <utility>

namespace ofsl::logger {
namespace {

bool isRegisteredSessionLocked(const ofsn_logger_session_t* session) noexcept {
  if (session == nullptr) return false;
  for (const ofsn_logger_session_t* cur = detail::g_session_registry.head;
       cur != nullptr; cur = cur->regNext) {
    if (cur == session) return true;
  }
  return false;
}

void unlinkSessionLocked(ofsn_logger_session_t* session) noexcept {
  if (session->regPrev != nullptr) {
    session->regPrev->regNext = session->regNext;
  } else if (detail::g_session_registry.head == session) {
    detail::g_session_registry.head = session->regNext;
  }
  if (session->regNext != nullptr) {
    session->regNext->regPrev = session->regPrev;
  } else if (detail::g_session_registry.tail == session) {
    detail::g_session_registry.tail = session->regPrev;
  }
  session->regPrev = nullptr;
  session->regNext = nullptr;
}

void waitInflightDrained(ofsn_logger_session_t* session) noexcept {
  for (;;) {
    {
      detail::RegistryLockGuard guard(detail::g_session_registry.lock);
      if (session->inflightOps == 0U) return;
    }
    // 让出 CPU 时间片以避免析构等待在单核或高负载下空转占用 100% 核心。
    std::this_thread::yield();
  }
}

void destroySessionObject(ofsn_logger_session_t* session) noexcept {
  if (session == nullptr) return;
  if (session->palSink != nullptr) {
    (void)ofsl::pal::logger::palFlushSink(session->palSink);
    ofsl::pal::logger::palDestroySink(session->palSink);
    session->palSink = nullptr;
  }
  delete session;
}

bool isValidLogLevel(const LogLevel level) noexcept {
  const auto raw = static_cast<std::int32_t>(level);
  return raw >= static_cast<std::int32_t>(LogLevel::ERROR)
      && raw <= static_cast<std::int32_t>(LogLevel::DEBUG);
}

const char* levelToUpperTag(const LogLevel level) noexcept {
  switch (level) {
    case LogLevel::ERROR: return "ERROR";
    case LogLevel::WARN: return "WARN";
    case LogLevel::INFO: return "INFO";
    case LogLevel::DEBUG: return "DEBUG";
    default: return "INFO";
  }
}

bool containsAsciiCaseInsensitive(const char* text, const std::size_t len, const char* needle) noexcept {
  if (text == nullptr || needle == nullptr) return false;
  const std::size_t needleLen = std::strlen(needle);
  if (needleLen == 0U || len < needleLen) return false;
  for (std::size_t i = 0U; i + needleLen <= len; ++i) {
    bool matched = true;
    for (std::size_t j = 0U; j < needleLen; ++j) {
      unsigned char ch = static_cast<unsigned char>(text[i + j]);
      if (ch >= 'A' && ch <= 'Z') ch = static_cast<unsigned char>(ch + ('a' - 'A'));
      if (static_cast<char>(ch) != needle[j]) {
        matched = false;
        break;
      }
    }
    if (matched) return true;
  }
  return false;
}

bool isAsciiAlnum(const unsigned char ch) noexcept {
  return (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || (ch >= '0' && ch <= '9');
}

bool isHorizontalSpace(const unsigned char ch) noexcept {
  return ch == ' ' || ch == '\t';
}

bool isCredentialDelimiter(const unsigned char ch) noexcept {
  return ch == ' ' || ch == '\t' || ch == ',' || ch == ';' || ch == '&'
      || ch == '"' || ch == '\'' || ch == ')' || ch == ']' || ch == '}';
}

bool matchAsciiCaseInsensitiveAt(const char* text,
                                 const std::size_t len,
                                 const std::size_t pos,
                                 const char* needle,
                                 const std::size_t needleLen) noexcept {
  if (pos + needleLen > len) return false;
  for (std::size_t j = 0U; j < needleLen; ++j) {
    unsigned char ch = static_cast<unsigned char>(text[pos + j]);
    if (ch >= 'A' && ch <= 'Z') ch = static_cast<unsigned char>(ch + ('a' - 'A'));
    if (static_cast<char>(ch) != needle[j]) return false;
  }
  return true;
}

// 第一步：剥离 \r / \n、ANSI CSI (\x1b[...) / OSC (\x1b]...) 与其它危险控制字符，防止终端或日志注入。
void stripControlAndAnsi(const char* src, const std::size_t srcLen, ofsl::ofstd::TextStorage& out) {
  out.clear();
  if (src == nullptr || srcLen == 0U) return;
  out.reserve(srcLen);
  std::size_t i = 0U;
  while (i < srcLen) {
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
    out.push_back(src[i]);
    ++i;
  }
}

void appendSlice(ofsl::ofstd::TextStorage& out,
                 const char* text,
                 const std::size_t begin,
                 const std::size_t end) {
  for (std::size_t idx = begin; idx < end; ++idx) {
    out.push_back(text[idx]);
  }
}

// 消费并脱敏紧随分隔符或 Bearer 前缀之后的非空凭据值，支持引号包裹与边界界定。
std::size_t emitRedactedValue(const char* text,
                              const std::size_t len,
                              const std::size_t valStart,
                              ofsl::ofstd::TextStorage& out) {
  if (valStart >= len) return valStart;
  const char first = text[valStart];
  if (first == '"' || first == '\'') {
    std::size_t valEnd = valStart + 1U;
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
        out.push_back(first);
        out.append("[REDACTED]");
        out.push_back(first);
      } else {
        out.push_back(first);
        out.push_back(first);
      }
      return valEnd + 1U;
    }
    out.append("[REDACTED]");
    return len;
  }
  if (isCredentialDelimiter(static_cast<unsigned char>(first))) {
    return valStart;
  }
  std::size_t valEnd = valStart;
  while (valEnd < len && !isCredentialDelimiter(static_cast<unsigned char>(text[valEnd]))) {
    ++valEnd;
  }
  if (valEnd > valStart) {
    out.append("[REDACTED]");
  }
  return valEnd;
}

// 第二步：对剥离控制字符后的消息进行行内凭据双向脱敏（支持键值对与独立 Bearer 令牌）。
void sanitizeAndRedactInlineSecrets(const char* src,
                                    const std::size_t srcLen,
                                    ofsl::ofstd::TextStorage& out) {
  ofsl::ofstd::TextStorage stripped;
  stripControlAndAnsi(src, srcLen, stripped);
  out.clear();
  if (stripped.empty()) return;

  static constexpr const char* const kCredKeys[] = {
      "authorization", "api_key", "api-key", "apikey", "password", "passwd", "secret", "token"
  };
  static constexpr std::size_t kCredKeyLens[] = {
      13U, 7U, 7U, 6U, 8U, 6U, 6U, 5U
  };
  constexpr std::size_t kKeyCount = sizeof(kCredKeys) / sizeof(kCredKeys[0]);
  constexpr char kBearer[] = "bearer";
  constexpr std::size_t kBearerLen = 6U;

  const char* const text = stripped.data();
  const std::size_t len = stripped.size();
  out.reserve(len + 16U);

  std::size_t i = 0U;
  while (i < len) {
    const bool leftBoundary = (i == 0U) || !isAsciiAlnum(static_cast<unsigned char>(text[i - 1U]));
    bool handled = false;

    if (leftBoundary) {
      // 1) 独立 "Bearer <token>" 模式（含空格且非空值）
      if (matchAsciiCaseInsensitiveAt(text, len, i, kBearer, kBearerLen)
          && i + kBearerLen < len
          && isHorizontalSpace(static_cast<unsigned char>(text[i + kBearerLen]))) {
        std::size_t wsEnd = i + kBearerLen;
        while (wsEnd < len && isHorizontalSpace(static_cast<unsigned char>(text[wsEnd]))) {
          ++wsEnd;
        }
        if (wsEnd < len && !isCredentialDelimiter(static_cast<unsigned char>(text[wsEnd]))) {
          appendSlice(out, text, i, wsEnd);
          i = emitRedactedValue(text, len, wsEnd, out);
          handled = true;
        }
      }

      // 2) 敏感键后接可选引号与 "="/" :" 的 KV/Header/JSON 模式
      if (!handled) {
        for (std::size_t k = 0U; k < kKeyCount; ++k) {
          const std::size_t keyLen = kCredKeyLens[k];
          if (!matchAsciiCaseInsensitiveAt(text, len, i, kCredKeys[k], keyLen)) continue;
          std::size_t cursor = i + keyLen;
          if (cursor < len && (text[cursor] == '"' || text[cursor] == '\'')) {
            ++cursor;
          }
          while (cursor < len && isHorizontalSpace(static_cast<unsigned char>(text[cursor]))) {
            ++cursor;
          }
          if (cursor >= len || (text[cursor] != '=' && text[cursor] != ':')) continue;
          ++cursor;
          while (cursor < len && isHorizontalSpace(static_cast<unsigned char>(text[cursor]))) {
            ++cursor;
          }
          if (k == 0U
              && matchAsciiCaseInsensitiveAt(text, len, cursor, kBearer, kBearerLen)
              && cursor + kBearerLen < len
              && isHorizontalSpace(static_cast<unsigned char>(text[cursor + kBearerLen]))) {
            std::size_t bearerWsEnd = cursor + kBearerLen;
            while (bearerWsEnd < len && isHorizontalSpace(static_cast<unsigned char>(text[bearerWsEnd]))) {
              ++bearerWsEnd;
            }
            if (bearerWsEnd < len && !isCredentialDelimiter(static_cast<unsigned char>(text[bearerWsEnd]))) {
              appendSlice(out, text, i, bearerWsEnd);
              i = emitRedactedValue(text, len, bearerWsEnd, out);
              handled = true;
              break;
            }
          }
          if (cursor < len) {
            const char vFirst = text[cursor];
            const bool hasNonEmpty = (vFirst == '"' || vFirst == '\'')
                ? (cursor + 1U < len && text[cursor + 1U] != vFirst)
                : !isCredentialDelimiter(static_cast<unsigned char>(vFirst));
            if (hasNonEmpty) {
              appendSlice(out, text, i, cursor);
              i = emitRedactedValue(text, len, cursor, out);
              handled = true;
              break;
            }
          }
        }
      }
    }

    if (!handled) {
      out.push_back(text[i]);
      ++i;
    }
  }
}

bool hasSensitiveContextKey(const ofsl::ofstd::TextStorage& key) noexcept {
  const char* data = key.data();
  const std::size_t len = key.size();
  return containsAsciiCaseInsensitive(data, len, "secret")
      || containsAsciiCaseInsensitive(data, len, "token")
      || containsAsciiCaseInsensitive(data, len, "password")
      || containsAsciiCaseInsensitive(data, len, "authorization")
      || containsAsciiCaseInsensitive(data, len, "apikey")
      || containsAsciiCaseInsensitive(data, len, "api_key")
      || containsAsciiCaseInsensitive(data, len, "api-key");
}

bool isValidLogicalSlotId(const SinkProfileKind kind, const ofsl::ofstd::TextStorage& slotId) noexcept {
  if (slotId.size() > detail::kMaxSlotIdBytes) return false;
  if (slotId.empty()) {
    return kind != SinkProfileKind::ROTATING_SLOT;
  }
  if (slotId == "." || slotId == "..") return false;
  if (containsAsciiCaseInsensitive(slotId.data(), slotId.size(), "..")) return false;
  for (std::size_t i = 0U; i < slotId.size(); ++i) {
    const unsigned char ch = static_cast<unsigned char>(slotId[i]);
    if (ch < 0x20U || ch == 0x7fU || ch == '/' || ch == '\\' || ch == ':') {
      return false;
    }
    const bool allowed = (ch >= 'a' && ch <= 'z')
        || (ch >= 'A' && ch <= 'Z')
        || (ch >= '0' && ch <= '9')
        || ch == '.' || ch == '_' || ch == '-';
    if (!allowed) return false;
  }
  return true;
}

void formatSpanId(const std::uint64_t seq, char* outBuf, const std::size_t outCap) noexcept {
  if (outBuf == nullptr || outCap < detail::kSpanIdFixedLength + 1U) return;
  std::snprintf(outBuf, outCap, "sp-%016llx", static_cast<unsigned long long>(seq));
}

bool formatPalLine(
    const std::uint64_t seq,
    const std::uint64_t wallMs,
    const LogLevel level,
    const ofsl::ofstd::Optional<ofsl::ofstd::TextStorage>& boundedSpanId,
    const ofsl::ofstd::TextStorage& message,
    const ofsl::ofstd::Optional<LoggerContextMap>& redactedContext,
    ofsl::ofstd::TextStorage& outLine) {
  char ts[32]{};
  detail::formatIso8601Utc(wallMs, ts, sizeof(ts));
  auto obj = ofsl::ofstd::CanonicalJsonValue::emptyObject();
  obj.setMember("seq", ofsl::ofstd::CanonicalJsonValue::unsignedInteger(seq));
  obj.setMember("timestamp", ofsl::ofstd::CanonicalJsonValue::text(ts));
  obj.setMember("level", ofsl::ofstd::CanonicalJsonValue::text(levelToUpperTag(level)));
  if (boundedSpanId.has_value() && !boundedSpanId->empty()) {
    obj.setMember("spanId", ofsl::ofstd::CanonicalJsonValue::text(boundedSpanId->data(), boundedSpanId->size()));
  }
  obj.setMember("message", ofsl::ofstd::CanonicalJsonValue::text(message.data(), message.size()));
  if (redactedContext.has_value() && redactedContext->size() > 0U) {
    auto ctxObj = ofsl::ofstd::CanonicalJsonValue::emptyObject();
    for (const auto& entry : *redactedContext) {
      ctxObj.setMember(
          entry.first.data(),
          entry.first.size(),
          ofsl::ofstd::CanonicalJsonValue::text(entry.second.data(), entry.second.size()));
    }
    obj.setMember("context", std::move(ctxObj));
  }
  return ofsl::ofstd::tryEncodeCanonicalJsonText(obj, outLine) && !outLine.empty();
}

}  // namespace

namespace detail {

SessionLease::SessionLease(ofsn_logger_session_t* session) noexcept : session_(nullptr) {
  if (session == nullptr) return;
  RegistryLockGuard guard(g_session_registry.lock);
  if (isRegisteredSessionLocked(session) && !session->closing) {
    ++session->inflightOps;
    session_ = session;
  }
}

SessionLease::~SessionLease() noexcept {
  if (session_ != nullptr) {
    RegistryLockGuard guard(g_session_registry.lock);
    if (session_->inflightOps > 0U) {
      --session_->inflightOps;
    }
  }
}

std::uint64_t readMonotonicNs() noexcept {
  const auto ns = std::chrono::duration_cast<std::chrono::nanoseconds>(
      std::chrono::steady_clock::now().time_since_epoch()).count();
  return ns < 0 ? 0ULL : static_cast<std::uint64_t>(ns);
}

std::uint64_t readWallMs() noexcept {
  const auto ms = std::chrono::duration_cast<std::chrono::milliseconds>(
      std::chrono::system_clock::now().time_since_epoch()).count();
  return ms < 0 ? 0ULL : static_cast<std::uint64_t>(ms);
}

void formatIso8601Utc(const std::uint64_t wallMs, char* outBuf, const std::size_t outCap) noexcept {
  if (outBuf == nullptr || outCap < 25U) return;
  const std::time_t secs = static_cast<std::time_t>(wallMs / 1000ULL);
  const unsigned millis = static_cast<unsigned>(wallMs % 1000ULL);
  std::tm utcTm{};
#if defined(_WIN32)
  if (gmtime_s(&utcTm, &secs) != 0) {
    std::snprintf(outBuf, outCap, "1970-01-01T00:00:00.000Z");
    return;
  }
#else
  if (gmtime_r(&secs, &utcTm) == nullptr) {
    std::snprintf(outBuf, outCap, "1970-01-01T00:00:00.000Z");
    return;
  }
#endif
  std::snprintf(
      outBuf, outCap, "%04d-%02d-%02dT%02d:%02d:%02d.%03uZ",
      utcTm.tm_year + 1900,
      utcTm.tm_mon + 1,
      utcTm.tm_mday,
      utcTm.tm_hour,
      utcTm.tm_min,
      utcTm.tm_sec,
      millis);
}

const char* levelToBundleString(const LogLevel level) noexcept {
  switch (level) {
    case LogLevel::ERROR: return "error";
    case LogLevel::WARN: return "warn";
    case LogLevel::INFO: return "info";
    case LogLevel::DEBUG: return "debug";
    default: return "info";
  }
}

const char* sinkKindName(const SinkProfileKind kind) noexcept {
  switch (kind) {
    case SinkProfileKind::MEMORY_RING: return "MEMORY_RING";
    case SinkProfileKind::STDOUT: return "STDOUT";
    case SinkProfileKind::ROTATING_SLOT: return "ROTATING_SLOT";
    default: return "MEMORY_RING";
  }
}

void truncateUtf8Bounded(
    const char* src,
    const std::size_t srcLen,
    const std::size_t maxBytes,
    ofsl::ofstd::TextStorage& outText,
    bool& outTruncated) {
  if (src == nullptr || srcLen == 0U) {
    outText.clear();
    outTruncated = false;
    return;
  }
  if (srcLen <= maxBytes) {
    outText.assign(src, srcLen);
    outTruncated = false;
    return;
  }
  std::size_t cut = maxBytes;
  while (cut > 0U && (static_cast<unsigned char>(src[cut]) & 0xC0U) == 0x80U) {
    --cut;
  }
  outText.assign(src, cut);
  outTruncated = true;
}

}  // namespace detail

ofsn_status_t LoggerCore::ownerCleanup() noexcept {
  for (;;) {
    ofsn_logger_session_t* victim = nullptr;
    {
      detail::RegistryLockGuard guard(detail::g_session_registry.lock);
      victim = detail::g_session_registry.head;
      if (victim == nullptr) break;
      victim->closing = true;
      unlinkSessionLocked(victim);
    }
    waitInflightDrained(victim);
    destroySessionObject(victim);
  }
  return OFSN_OK;
}

ofsn_status_t LoggerCore::createSession(
    const LoggerSessionOptions& options,
    ofsn_logger_session_t** outSession) {
  if (outSession == nullptr) return OFSN_ERR_NULL_PTR;
  *outSession = nullptr;
  if (!isValidLogLevel(options.minLevel)) return OFSN_LOGGER_ERR_INVALID_LEVEL;
  if (!ofsl::runtime::is_valid_utf8(
          reinterpret_cast<const std::uint8_t*>(options.serviceName.data()),
          options.serviceName.size())) {
    return OFSN_ERR_INVALID_ARG;
  }

  // 异常安全守卫：在正式纳入全局注册表前，若后续分配抛出 std::bad_alloc 则自动回收 PAL 与会话内存。
  struct SessionCreateGuard final {
    ofsl::pal::logger::LoggerPalSink* palSink = nullptr;
    ofsn_logger_session* session = nullptr;
    bool committed = false;

    ~SessionCreateGuard() noexcept {
      if (committed) return;
      if (session != nullptr) {
        destroySessionObject(session);
        return;
      }
      if (palSink != nullptr) {
        ofsl::pal::logger::palDestroySink(palSink);
      }
    }
  } guard;

  const ofsn_status_t palStatus = ofsl::pal::logger::palCreateSink(&guard.palSink);
  if (palStatus != OFSN_OK) return palStatus;

  guard.session = new (std::nothrow) ofsn_logger_session{};
  if (guard.session == nullptr) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  }

  guard.session->palSink = guard.palSink;
  guard.palSink = nullptr;

  std::uint32_t cap = options.capacity == 0U ? detail::kDefaultRingCapacity : options.capacity;
  if (cap > detail::kMaxRingCapacity) cap = detail::kMaxRingCapacity;

  ofsn_logger_session* const session = guard.session;
  if (options.serviceName.empty()) {
    session->serviceName = "logger-session";
  } else {
    bool dummyTrunc = false;
    detail::truncateUtf8Bounded(
        options.serviceName.data(), options.serviceName.size(), detail::kMaxServiceNameBytes,
        session->serviceName, dummyTrunc);
  }
  session->minLevel = options.minLevel;
  session->capacity = cap;
  session->ring.resize(cap);
  session->sinkKind = SinkProfileKind::MEMORY_RING;

  {
    detail::RegistryLockGuard regGuard(detail::g_session_registry.lock);
    session->regPrev = detail::g_session_registry.tail;
    session->regNext = nullptr;
    if (detail::g_session_registry.tail != nullptr) {
      detail::g_session_registry.tail->regNext = session;
    } else {
      detail::g_session_registry.head = session;
    }
    detail::g_session_registry.tail = session;
    guard.committed = true;
  }

  *outSession = session;
  return OFSN_OK;
}

ofsn_status_t LoggerCore::destroySession(ofsn_logger_session_t* session) noexcept {
  if (session == nullptr) return OFSN_ERR_NOT_INITIALIZED;
  {
    detail::RegistryLockGuard guard(detail::g_session_registry.lock);
    if (!isRegisteredSessionLocked(session) || session->closing) {
      return OFSN_ERR_NOT_INITIALIZED;
    }
    session->closing = true;
    unlinkSessionLocked(session);
  }
  waitInflightDrained(session);
  destroySessionObject(session);
  return OFSN_OK;
}

ofsn_status_t LoggerCore::flushSession(ofsn_logger_session_t* session) noexcept {
  detail::SessionLease lease(session);
  if (lease.get() == nullptr) return OFSN_ERR_NOT_INITIALIZED;

  ofsl::pal::logger::LoggerPalSink* palSink = nullptr;
  {
    std::lock_guard<std::mutex> lock(lease.get()->mutex);
    palSink = lease.get()->palSink;
  }
  if (palSink == nullptr) return OFSN_ERR_NOT_INITIALIZED;
  return ofsl::pal::logger::palFlushSink(palSink);
}

ofsn_status_t LoggerCore::emitRecord(
    ofsn_logger_session_t* session,
    const LogRecord& record) {
  detail::SessionLease lease(session);
  if (lease.get() == nullptr) return OFSN_ERR_NOT_INITIALIZED;

  if (!isValidLogLevel(record.level)) return OFSN_LOGGER_ERR_INVALID_LEVEL;
  if (!ofsl::runtime::is_valid_utf8(
          reinterpret_cast<const std::uint8_t*>(record.message.data()),
          record.message.size())) {
    return OFSN_ERR_INVALID_ARG;
  }
  if (record.spanId.has_value()) {
    if (!ofsl::runtime::is_valid_utf8(
            reinterpret_cast<const std::uint8_t*>(record.spanId->data()),
            record.spanId->size())) {
      return OFSN_ERR_INVALID_ARG;
    }
  }

  if (record.context.has_value()) {
    for (const auto& kv : *record.context) {
      if (!ofsl::runtime::is_valid_utf8(
              reinterpret_cast<const std::uint8_t*>(kv.first.data()),
              kv.first.size())
          || !ofsl::runtime::is_valid_utf8(
              reinterpret_cast<const std::uint8_t*>(kv.second.data()),
              kv.second.size())) {
        return OFSN_ERR_INVALID_ARG;
      }
    }
  }

  ofsl::ofstd::TextStorage sanitizedMessage;
  sanitizeAndRedactInlineSecrets(record.message.data(), record.message.size(), sanitizedMessage);
  ofsl::ofstd::TextStorage boundedMessage;
  bool truncated = false;
  detail::truncateUtf8Bounded(
      sanitizedMessage.data(), sanitizedMessage.size(), detail::kMaxEventPayloadBytes,
      boundedMessage, truncated);

  ofsl::ofstd::Optional<ofsl::ofstd::TextStorage> boundedSpanId;
  if (record.spanId.has_value() && !record.spanId->empty()) {
    ofsl::ofstd::TextStorage sanitizedSpan;
    stripControlAndAnsi(record.spanId->data(), record.spanId->size(), sanitizedSpan);
    ofsl::ofstd::TextStorage cleanSpan;
    bool spanTrunc = false;
    detail::truncateUtf8Bounded(
        sanitizedSpan.data(), sanitizedSpan.size(), 64U, cleanSpan, spanTrunc);
    if (spanTrunc) truncated = true;
    boundedSpanId = std::move(cleanSpan);
  }

  ofsl::ofstd::Optional<LoggerContextMap> redactedContext;
  if (record.context.has_value()) {
    LoggerContextMap cleanMap;
    std::size_t count = 0U;
    for (const auto& kv : *record.context) {
      if (count >= 16U) {
        truncated = true;
        break;
      }
      ofsl::ofstd::TextStorage cleanKey;
      ofsl::ofstd::TextStorage cleanVal;
      bool kt = false;
      bool vt = false;
      // 必须先基于原始完整键名检测敏感凭据，避免截断后绕过脱敏。
      const bool sensitive = hasSensitiveContextKey(kv.first);
      ofsl::ofstd::TextStorage strippedKey;
      stripControlAndAnsi(kv.first.data(), kv.first.size(), strippedKey);
      detail::truncateUtf8Bounded(strippedKey.data(), strippedKey.size(), 64U, cleanKey, kt);
      if (sensitive) {
        cleanVal = "[REDACTED]";
      } else {
        ofsl::ofstd::TextStorage sanitizedVal;
        sanitizeAndRedactInlineSecrets(kv.second.data(), kv.second.size(), sanitizedVal);
        detail::truncateUtf8Bounded(sanitizedVal.data(), sanitizedVal.size(), 256U, cleanVal, vt);
        if (vt) truncated = true;
      }
      if (kt) truncated = true;
      cleanMap.emplace(cleanKey, cleanVal);
      ++count;
    }
    redactedContext = std::move(cleanMap);
  }

  const std::uint64_t nowNs = detail::readMonotonicNs();
  const std::uint64_t wallMs = detail::readWallMs();
  std::uint64_t assignedSeq = 0U;
  ofsl::pal::logger::LoggerPalSink* palSink = nullptr;
  bool shouldEmitToPal = false;

  {
    std::lock_guard<std::mutex> lock(lease.get()->mutex);
    auto& state = *lease.get();
    if (static_cast<std::int32_t>(record.level) > static_cast<std::int32_t>(state.minLevel)) {
      return OFSN_OK;
    }
    if (state.ring.empty()) return OFSN_ERR_NOT_INITIALIZED;

    std::uint32_t writeIndex = 0U;
    if (state.ringCount < state.capacity) {
      writeIndex = (state.ringHead + state.ringCount) % state.capacity;
      ++state.ringCount;
    } else {
      writeIndex = state.ringHead;
      state.ringHead = (state.ringHead + 1U) % state.capacity;
      ++state.droppedCount;
    }

    assignedSeq = state.nextEventSeq++;
    ++state.emittedCount;
    auto& slot = state.ring[writeIndex];
    slot.used = true;
    slot.seq = assignedSeq;
    slot.timestampNs = nowNs;
    slot.wallMs = wallMs;
    slot.level = record.level;
    slot.truncated = truncated;
    slot.message = boundedMessage;
    slot.spanId = boundedSpanId;
    slot.context = redactedContext;

    palSink = state.palSink;
    shouldEmitToPal = (palSink != nullptr && state.sinkKind != SinkProfileKind::MEMORY_RING);
  }

  if (shouldEmitToPal) {
    ofsl::ofstd::TextStorage palLine;
    if (!formatPalLine(
            assignedSeq, wallMs, record.level, boundedSpanId, boundedMessage, redactedContext, palLine)) {
      return OFSN_ERR_INTERNAL;
    }
    return ofsl::pal::logger::palEmitLine(
        palSink, static_cast<std::int32_t>(record.level), palLine.data(), palLine.size());
  }
  return OFSN_OK;
}

ofsn_status_t LoggerCore::beginSpan(
    ofsn_logger_session_t* session,
    const char* name,
    const std::uint64_t nameLength,
    std::uint8_t* outBuf,
    const std::uint64_t outCap,
    std::uint64_t* outLen) {
  if (outLen == nullptr) return OFSN_ERR_NULL_PTR;
  if (outBuf == nullptr && outCap != 0U) return OFSN_ERR_NULL_PTR;
  if (name == nullptr && nameLength != 0U) return OFSN_ERR_NULL_PTR;

  detail::SessionLease lease(session);
  if (lease.get() == nullptr) return OFSN_ERR_NOT_INITIALIZED;

  if (nameLength == 0U || !ofsl::runtime::is_valid_utf8(reinterpret_cast<const std::uint8_t*>(name), nameLength)) {
    return OFSN_ERR_INVALID_ARG;
  }

  // 先响应 P6 两阶段长度探测，避免探测阶段提前分配幽灵 span。
  *outLen = static_cast<std::uint64_t>(detail::kSpanIdFixedLength);
  if (outBuf == nullptr) return OFSN_OK;
  if (outCap < static_cast<std::uint64_t>(detail::kSpanIdFixedLength)) return OFSN_ERR_BUFFER_TOO_SMALL;

  ofsl::ofstd::TextStorage cleanName;
  bool dummyTrunc = false;
  detail::truncateUtf8Bounded(
      name, static_cast<std::size_t>(nameLength), detail::kMaxSpanNameBytes, cleanName, dummyTrunc);

  const std::uint64_t nowNs = detail::readMonotonicNs();
  const std::uint64_t wallMs = detail::readWallMs();
  char spanIdBuf[24]{};

  {
    std::lock_guard<std::mutex> lock(lease.get()->mutex);
    auto& state = *lease.get();
    const std::uint64_t seq = state.nextSpanSeq++;
    formatSpanId(seq, spanIdBuf, sizeof(spanIdBuf));

    ofsn_logger_session::SpanSlot* targetSlot = nullptr;
    if (state.spans.size() < detail::kMaxSpanTableSize) {
      state.spans.push_back(ofsn_logger_session::SpanSlot{});
      targetSlot = &state.spans.back();
    } else {
      // 优先淘汰最旧的已关闭 span；若全部活跃则覆盖最旧槽位保证有界内存。
      std::size_t closedIdx = state.spans.size();
      std::size_t oldestIdx = 0U;
      for (std::size_t i = 0U; i < state.spans.size(); ++i) {
        if (state.spans[i].closed && closedIdx == state.spans.size()) {
          closedIdx = i;
        }
        if (state.spans[i].seq < state.spans[oldestIdx].seq) {
          oldestIdx = i;
        }
      }
      const std::size_t replaceIdx = closedIdx < state.spans.size() ? closedIdx : oldestIdx;
      if (!state.spans[replaceIdx].closed && state.activeSpanCount > 0U) {
        --state.activeSpanCount;
      }
      targetSlot = &state.spans[replaceIdx];
    }

    targetSlot->used = true;
    targetSlot->closed = false;
    targetSlot->ok = true;
    targetSlot->seq = seq;
    targetSlot->startNs = nowNs;
    targetSlot->startMs = wallMs;
    targetSlot->durationNs = 0U;
    std::memcpy(targetSlot->spanId, spanIdBuf, detail::kSpanIdFixedLength + 1U);
    targetSlot->name = std::move(cleanName);
    ++state.activeSpanCount;
  }

  std::memcpy(outBuf, spanIdBuf, detail::kSpanIdFixedLength);
  return OFSN_OK;
}

ofsn_status_t LoggerCore::endSpan(
    ofsn_logger_session_t* session,
    const char* spanId,
    const std::uint64_t spanIdLength,
    const std::int32_t ok) {
  if (spanId == nullptr && spanIdLength != 0U) return OFSN_ERR_NULL_PTR;

  detail::SessionLease lease(session);
  if (lease.get() == nullptr) return OFSN_ERR_NOT_INITIALIZED;

  if (spanIdLength == 0U || spanIdLength > 64U) {
    return OFSN_LOGGER_ERR_INVALID_SPAN;
  }

  const std::uint64_t nowNs = detail::readMonotonicNs();
  std::lock_guard<std::mutex> lock(lease.get()->mutex);
  auto& state = *lease.get();

  for (auto& slot : state.spans) {
    if (!slot.used) continue;
    if (std::strlen(slot.spanId) == static_cast<std::size_t>(spanIdLength)
        && std::memcmp(slot.spanId, spanId, static_cast<std::size_t>(spanIdLength)) == 0) {
      if (slot.closed) {
        return OFSN_LOGGER_ERR_INVALID_SPAN;
      }
      slot.closed = true;
      slot.ok = (ok != 0);
      slot.durationNs = nowNs >= slot.startNs ? (nowNs - slot.startNs) : 0ULL;
      if (state.activeSpanCount > 0U) --state.activeSpanCount;
      ++state.completedSpanCount;
      return OFSN_OK;
    }
  }
  return OFSN_LOGGER_ERR_INVALID_SPAN;
}

ofsn_status_t LoggerCore::queryRecent(
    ofsn_logger_session_t* session,
    const std::uint32_t limit,
    ofsl::ofstd::ValueStorage<LogEventEntry>* outEntries) {
  if (outEntries == nullptr) return OFSN_ERR_NULL_PTR;
  outEntries->clear();

  detail::SessionLease lease(session);
  if (lease.get() == nullptr) return OFSN_ERR_NOT_INITIALIZED;

  if (limit == 0U) return OFSN_OK;

  std::lock_guard<std::mutex> lock(lease.get()->mutex);
  auto& state = *lease.get();
  const std::uint32_t count = state.ringCount;
  const std::uint32_t take = limit < count ? limit : count;
  const std::uint32_t skip = count - take;

  outEntries->reserve(take);
  for (std::uint32_t i = 0U; i < take; ++i) {
    const std::uint32_t idx = (state.ringHead + skip + i) % state.capacity;
    const auto& slot = state.ring[idx];
    if (!slot.used) continue;
    LogEventEntry entry;
    entry.seq = slot.seq;
    entry.timestampNs = slot.timestampNs;
    entry.level = slot.level;
    entry.message = slot.message;
    entry.spanId = slot.spanId;
    entry.truncated = slot.truncated;
    outEntries->push_back(std::move(entry));
  }
  return OFSN_OK;
}

ofsn_status_t LoggerCore::bindSinkProfile(
    ofsn_logger_session_t* session,
    const SinkProfileConfig& config) {
  detail::SessionLease lease(session);
  if (lease.get() == nullptr) return OFSN_ERR_NOT_INITIALIZED;

  if (config.kind != SinkProfileKind::MEMORY_RING
      && config.kind != SinkProfileKind::STDOUT
      && config.kind != SinkProfileKind::ROTATING_SLOT) {
    return OFSN_ERR_INVALID_ARG;
  }
  if (!ofsl::runtime::is_valid_utf8(
          reinterpret_cast<const std::uint8_t*>(config.slotId.data()),
          config.slotId.size())) {
    return OFSN_ERR_INVALID_ARG;
  }
  if (!isValidLogicalSlotId(config.kind, config.slotId)) {
    return OFSN_ERR_INVALID_ARG;
  }

  ofsl::pal::logger::PalSinkConfig palCfg{};
  palCfg.kind = static_cast<ofsl::pal::logger::PalSinkKind>(static_cast<std::int32_t>(config.kind));
  palCfg.slotId = config.slotId.data();
  palCfg.slotIdLength = config.slotId.size();
  palCfg.maxFileBytes = config.maxFileBytes;
  palCfg.maxFiles = config.maxFiles;

  std::lock_guard<std::mutex> lock(lease.get()->mutex);
  auto& state = *lease.get();
  if (state.palSink == nullptr) return OFSN_ERR_NOT_INITIALIZED;

  const ofsn_status_t status = ofsl::pal::logger::palBindSinkProfile(state.palSink, palCfg);
  if (status != OFSN_OK) {
    return status;
  }

  state.sinkKind = config.kind;
  state.sinkSlotId = config.slotId;
  return OFSN_OK;
}

}  // namespace ofsl::logger
