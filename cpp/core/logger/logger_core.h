// @aiep ofsl-logger-plan-0002-diagnostic-and-log-kit#feature/logger0002-logger-v2-diagnostic
// logger 模块唯一 C++ Core 接口声明：严格零 STL findings，双轨共用唯一 LoggerSession 实现。
#ifndef OPENFSN_OFSL_CPP_CORE_LOGGER_LOGGER_CORE_H_
#define OPENFSN_OFSL_CPP_CORE_LOGGER_LOGGER_CORE_H_

#include "../../c_api/ofsn_logger.h"
#include "../ofstd/ofstd_storage.h"

#include <cstddef>
#include <cstdint>
#include <utility>

namespace ofsl::logger {

#ifdef ERROR
#undef ERROR
#endif
#ifdef WARN
#undef WARN
#endif
#ifdef INFO
#undef INFO
#endif
#ifdef DEBUG
#undef DEBUG
#endif
enum class LogLevel : std::int32_t {
  ERROR = 0,
  WARN = 1,
  INFO = 2,
  DEBUG = 3,
};

#ifdef MEMORY_RING
#undef MEMORY_RING
#endif
#ifdef STDOUT
#undef STDOUT
#endif
#ifdef ROTATING_SLOT
#undef ROTATING_SLOT
#endif
enum class SinkProfileKind : std::int32_t {
  MEMORY_RING = 1,
  STDOUT = 2,
  ROTATING_SLOT = 3,
};

// 轻量有序键值对容器，兼容 canonical JSON 胶水层映射接口且不直接引入受限 STL 符号。
struct LoggerContextMap final {
  using Entry = std::pair<ofsl::ofstd::TextStorage, ofsl::ofstd::TextStorage>;
  ofsl::ofstd::ValueStorage<Entry> entries;

  void emplace(
      const ofsl::ofstd::TextStorage& key,
      const ofsl::ofstd::TextStorage& value) {
    for (auto& existing : entries) {
      if (existing.first == key) {
        existing.second = value;
        return;
      }
    }
    entries.push_back(Entry{key, value});
  }

  std::size_t size() const noexcept { return entries.size(); }
  const Entry* begin() const noexcept { return entries.data(); }
  const Entry* end() const noexcept { return entries.data() + entries.size(); }
  Entry* begin() noexcept { return entries.data(); }
  Entry* end() noexcept { return entries.data() + entries.size(); }
};

struct LoggerSessionOptions final {
  ofsl::ofstd::TextStorage serviceName;
  LogLevel minLevel = LogLevel::INFO;
  std::uint32_t capacity = 512U;
};

struct LogRecord final {
  LogLevel level = LogLevel::INFO;
  ofsl::ofstd::TextStorage message;
  ofsl::ofstd::Optional<ofsl::ofstd::TextStorage> spanId;
  ofsl::ofstd::Optional<LoggerContextMap> context;
};

struct LogEventEntry final {
  std::uint64_t seq = 0U;
  std::uint64_t timestampNs = 0U;
  LogLevel level = LogLevel::INFO;
  ofsl::ofstd::TextStorage message;
  ofsl::ofstd::Optional<ofsl::ofstd::TextStorage> spanId;
  bool truncated = false;
};

struct SinkProfileConfig final {
  SinkProfileKind kind = SinkProfileKind::MEMORY_RING;
  ofsl::ofstd::TextStorage slotId;
  std::uint32_t maxFileBytes = 0U;
  std::uint32_t maxFiles = 0U;
};

// 由 IDL @ofsl.generated_core_anchor 绑定的 10 个唯一 Core 入口函数。
ofsn_status_t loggerOwnerCleanup() noexcept;

ofsn_status_t sessionCreate(
    const std::uint8_t* options,
    std::uint64_t options_len,
    ofsn_logger_session_t** out_handle) noexcept;

ofsn_status_t sessionDestroy(ofsn_logger_session_t* session) noexcept;

ofsn_status_t sessionFlush(
    const ofsn_context_t* context,
    ofsn_logger_session_t* session) noexcept;

ofsn_status_t sessionEmit(
    const ofsn_context_t* context,
    ofsn_logger_session_t* session,
    const std::uint8_t* record,
    std::uint64_t record_len) noexcept;

ofsn_status_t sessionBeginSpan(
    const ofsn_context_t* context,
    ofsn_logger_session_t* session,
    const char* name,
    std::uint64_t name_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

ofsn_status_t sessionEndSpan(
    const ofsn_context_t* context,
    ofsn_logger_session_t* session,
    const char* span_id,
    std::uint64_t span_id_len,
    std::int32_t ok) noexcept;

ofsn_status_t sessionDumpDiagnostics(
    const ofsn_context_t* context,
    ofsn_logger_session_t* session,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

ofsn_status_t sessionQueryRecent(
    const ofsn_context_t* context,
    ofsn_logger_session_t* session,
    std::uint32_t limit,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

ofsn_status_t sessionBindSinkProfile(
    const ofsn_context_t* context,
    ofsn_logger_session_t* session,
    const std::uint8_t* config,
    std::uint64_t config_len) noexcept;

// 供 Core 内部逻辑直接复用的会话状态门面操作（由 logger_core.cpp 实现）。
class LoggerCore final {
public:
  static ofsn_status_t ownerCleanup() noexcept;

  static ofsn_status_t createSession(
      const LoggerSessionOptions& options,
      ofsn_logger_session_t** outSession);

  static ofsn_status_t destroySession(ofsn_logger_session_t* session) noexcept;

  static ofsn_status_t flushSession(ofsn_logger_session_t* session) noexcept;

  static ofsn_status_t emitRecord(
      ofsn_logger_session_t* session,
      const LogRecord& record);

  static ofsn_status_t beginSpan(
      ofsn_logger_session_t* session,
      const char* name,
      std::uint64_t nameLength,
      std::uint8_t* outBuf,
      std::uint64_t outCap,
      std::uint64_t* outLen);

  static ofsn_status_t endSpan(
      ofsn_logger_session_t* session,
      const char* spanId,
      std::uint64_t spanIdLength,
      std::int32_t ok);

  static ofsn_status_t dumpDiagnostics(
      ofsn_logger_session_t* session,
      std::uint8_t* outBuf,
      std::uint64_t outCap,
      std::uint64_t* outLen);

  static ofsn_status_t queryRecent(
      ofsn_logger_session_t* session,
      std::uint32_t limit,
      ofsl::ofstd::ValueStorage<LogEventEntry>* outEntries);

  static ofsn_status_t bindSinkProfile(
      ofsn_logger_session_t* session,
      const SinkProfileConfig& config);
};

}  // namespace ofsl::logger

#endif  // OPENFSN_OFSL_CPP_CORE_LOGGER_LOGGER_CORE_H_
