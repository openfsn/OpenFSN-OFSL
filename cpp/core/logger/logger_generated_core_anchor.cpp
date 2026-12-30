// @aiep ofsl-cross-module-plan-0003-independent-modules-v2-0-0-breaking-upgrade#feature/logger-v2
// @aiep ofsl-cross-module-plan-0003-independent-modules-v2-0-0-breaking-upgrade#feature/module-green
// logger 模块唯一 generatedCoreAnchor 适配锚点（承接 ofsl-logger-plan-0002-diagnostic-and-log-kit）：
// 1. 绑定 IDL 声明的 10 个核心入口并经 ofsl::runtime::invokeWithExceptionStatus 收口；
// 2. 仅在此处将生成 canonical JSON 载体解码/编码并与 LoggerCore 衔接，零 STL findings。
#include "logger_core.h"

#include "../../c_api/ofsn_logger.h"
#include "../../runtime/ofsn_exception_status.h"

#include <cstdint>

namespace ofsl::logger {

ofsn_status_t generatedCanonicalDecodeLoggerSessionOptions(
    const std::uint8_t*, std::uint64_t, LoggerSessionOptions*) noexcept;
ofsn_status_t generatedCanonicalDecodeLogRecord(
    const std::uint8_t*, std::uint64_t, LogRecord*) noexcept;
ofsn_status_t generatedCanonicalDecodeSinkProfileConfig(
    const std::uint8_t*, std::uint64_t, SinkProfileConfig*) noexcept;
ofsn_status_t generatedCanonicalEncodeSessionQueryRecentResult(
    const ofsl::ofstd::ValueStorage<LogEventEntry>&,
    std::uint8_t*, std::uint64_t, std::uint64_t*) noexcept;

ofsn_status_t loggerOwnerCleanup() noexcept {
  ofsn_status_t innerStatus = OFSN_OK;
  const ofsn_status_t callStatus = ofsl::runtime::invokeWithExceptionStatus([&]() {
    innerStatus = LoggerCore::ownerCleanup();
  });
  return callStatus != OFSN_OK ? callStatus : innerStatus;
}

ofsn_status_t sessionCreate(
    const std::uint8_t* options,
    const std::uint64_t options_len,
    ofsn_logger_session_t** out_handle) noexcept {
  if (out_handle == nullptr) return OFSN_ERR_NULL_PTR;
  if (options == nullptr && options_len != 0U) return OFSN_ERR_NULL_PTR;

  ofsn_status_t innerStatus = OFSN_OK;
  const ofsn_status_t callStatus = ofsl::runtime::invokeWithExceptionStatus([&]() {
    LoggerSessionOptions typedOptions{};
    innerStatus = generatedCanonicalDecodeLoggerSessionOptions(options, options_len, &typedOptions);
    if (innerStatus != OFSN_OK) return;
    innerStatus = LoggerCore::createSession(typedOptions, out_handle);
  });
  return callStatus != OFSN_OK ? callStatus : innerStatus;
}

ofsn_status_t sessionDestroy(ofsn_logger_session_t* session) noexcept {
  ofsn_status_t innerStatus = OFSN_OK;
  const ofsn_status_t callStatus = ofsl::runtime::invokeWithExceptionStatus([&]() {
    innerStatus = LoggerCore::destroySession(session);
  });
  return callStatus != OFSN_OK ? callStatus : innerStatus;
}

ofsn_status_t sessionFlush(
    const ofsn_context_t* /*context*/,
    ofsn_logger_session_t* session) noexcept {
  ofsn_status_t innerStatus = OFSN_OK;
  const ofsn_status_t callStatus = ofsl::runtime::invokeWithExceptionStatus([&]() {
    innerStatus = LoggerCore::flushSession(session);
  });
  return callStatus != OFSN_OK ? callStatus : innerStatus;
}

ofsn_status_t sessionEmit(
    const ofsn_context_t* /*context*/,
    ofsn_logger_session_t* session,
    const std::uint8_t* record,
    const std::uint64_t record_len) noexcept {
  if (record == nullptr && record_len != 0U) return OFSN_ERR_NULL_PTR;

  ofsn_status_t innerStatus = OFSN_OK;
  const ofsn_status_t callStatus = ofsl::runtime::invokeWithExceptionStatus([&]() {
    LogRecord typedRecord{};
    innerStatus = generatedCanonicalDecodeLogRecord(record, record_len, &typedRecord);
    if (innerStatus != OFSN_OK) return;
    innerStatus = LoggerCore::emitRecord(session, typedRecord);
  });
  return callStatus != OFSN_OK ? callStatus : innerStatus;
}

ofsn_status_t sessionBeginSpan(
    const ofsn_context_t* /*context*/,
    ofsn_logger_session_t* session,
    const char* name,
    const std::uint64_t name_len,
    std::uint8_t* out_buf,
    const std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  ofsn_status_t innerStatus = OFSN_OK;
  const ofsn_status_t callStatus = ofsl::runtime::invokeWithExceptionStatus([&]() {
    innerStatus = LoggerCore::beginSpan(
        session, name, name_len, out_buf, out_cap, out_len);
  });
  return callStatus != OFSN_OK ? callStatus : innerStatus;
}

ofsn_status_t sessionEndSpan(
    const ofsn_context_t* /*context*/,
    ofsn_logger_session_t* session,
    const char* span_id,
    const std::uint64_t span_id_len,
    const std::int32_t ok) noexcept {
  ofsn_status_t innerStatus = OFSN_OK;
  const ofsn_status_t callStatus = ofsl::runtime::invokeWithExceptionStatus([&]() {
    innerStatus = LoggerCore::endSpan(session, span_id, span_id_len, ok);
  });
  return callStatus != OFSN_OK ? callStatus : innerStatus;
}

ofsn_status_t sessionDumpDiagnostics(
    const ofsn_context_t* /*context*/,
    ofsn_logger_session_t* session,
    std::uint8_t* out_buf,
    const std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  ofsn_status_t innerStatus = OFSN_OK;
  const ofsn_status_t callStatus = ofsl::runtime::invokeWithExceptionStatus([&]() {
    innerStatus = LoggerCore::dumpDiagnostics(session, out_buf, out_cap, out_len);
  });
  return callStatus != OFSN_OK ? callStatus : innerStatus;
}

ofsn_status_t sessionQueryRecent(
    const ofsn_context_t* /*context*/,
    ofsn_logger_session_t* session,
    const std::uint32_t limit,
    std::uint8_t* out_buf,
    const std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  if (out_len == nullptr) return OFSN_ERR_NULL_PTR;
  if (out_buf == nullptr && out_cap != 0U) return OFSN_ERR_NULL_PTR;

  ofsn_status_t innerStatus = OFSN_OK;
  const ofsn_status_t callStatus = ofsl::runtime::invokeWithExceptionStatus([&]() {
    ofsl::ofstd::ValueStorage<LogEventEntry> entries;
    innerStatus = LoggerCore::queryRecent(session, limit, &entries);
    if (innerStatus != OFSN_OK) return;
    innerStatus = generatedCanonicalEncodeSessionQueryRecentResult(
        entries, out_buf, out_cap, out_len);
  });
  return callStatus != OFSN_OK ? callStatus : innerStatus;
}

ofsn_status_t sessionBindSinkProfile(
    const ofsn_context_t* /*context*/,
    ofsn_logger_session_t* session,
    const std::uint8_t* config,
    const std::uint64_t config_len) noexcept {
  if (config == nullptr && config_len != 0U) return OFSN_ERR_NULL_PTR;

  ofsn_status_t innerStatus = OFSN_OK;
  const ofsn_status_t callStatus = ofsl::runtime::invokeWithExceptionStatus([&]() {
    SinkProfileConfig typedConfig{};
    innerStatus = generatedCanonicalDecodeSinkProfileConfig(config, config_len, &typedConfig);
    if (innerStatus != OFSN_OK) return;
    innerStatus = LoggerCore::bindSinkProfile(session, typedConfig);
  });
  return callStatus != OFSN_OK ? callStatus : innerStatus;
}

}  // namespace ofsl::logger
