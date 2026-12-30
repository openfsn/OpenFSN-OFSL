// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave1c-security-baseline-and-fixes
// FIX-13 安全回归测试：校验 Logger Core 与 ofsn_debug_emit 的 CRLF/ANSI CSI/OSC 剥离及行内凭据双向脱敏。

#include "logger_core.h"
#include "ofsn_debug_internal.hpp"
#include "ofsn_runtime_debug.h"

#include <cstdint>
#include <cstdio>
#include <cstring>
#include <string>

namespace {

int gFailures = 0;

void expect(bool cond, const char* msg) {
  if (!cond) {
    std::printf("FAIL[logger_security]: %s\n", msg);
    ++gFailures;
  }
}

}  // namespace

int main() {
  std::setvbuf(stdout, nullptr, _IONBF, 0);

  // 1. FIX-13: Logger Core 剥离 \r/\n 与 ANSI CSI/OSC 并双向脱敏行内凭据
  {
    ofsn_logger_session_t* session = nullptr;
    ofsl::logger::LoggerSessionOptions opts{};
    opts.serviceName = ofsl::ofstd::TextStorage("sec-audit");
    opts.minLevel = ofsl::logger::LogLevel::DEBUG;
    opts.capacity = 16U;
    expect(ofsl::logger::LoggerCore::createSession(opts, &session) == OFSN_OK && session != nullptr,
           "创建 logger 会话");

    ofsl::logger::LogRecord rec{};
    rec.level = ofsl::logger::LogLevel::WARN;
    rec.message = ofsl::ofstd::TextStorage(
        "evt\r\n\x1b[31mred\x1b[0m \x1b]0;title\x07"
        "Authorization: Bearer tok_live_123 secret=s_val token=t_val password=p_val api_key=k_val");
    ofsl::logger::LoggerContextMap ctxMap;
    ctxMap.emplace(
        ofsl::ofstd::TextStorage("note"),
        ofsl::ofstd::TextStorage("Bearer bare_tok_99 \n\x1b[32mgreen\x1b[0m"));
    rec.context = std::move(ctxMap);
    expect(ofsl::logger::LoggerCore::emitRecord(session, rec) == OFSN_OK,
           "logger emitRecord 包含注入与凭据的日志记录");

    ofsl::ofstd::ValueStorage<ofsl::logger::LogEventEntry> entries;
    expect(ofsl::logger::LoggerCore::queryRecent(session, 4U, &entries) == OFSN_OK && entries.size() == 1U,
           "queryRecent 读取 1 条记录");
    if (entries.size() == 1U) {
      const std::string msg(entries[0].message.data(), entries[0].message.size());
      expect(msg.find('\r') == std::string::npos
                 && msg.find('\n') == std::string::npos
                 && msg.find('\x1b') == std::string::npos
                 && msg.find("tok_live_123") == std::string::npos
                 && msg.find("s_val") == std::string::npos
                 && msg.find("t_val") == std::string::npos
                 && msg.find("p_val") == std::string::npos
                 && msg.find("k_val") == std::string::npos
                 && msg.find("[REDACTED]") != std::string::npos
                 && msg.find("red") != std::string::npos,
             "queryRecent 消息体必须已剥离 CRLF/ANSI 并脱敏全部行内凭据");
    }

    std::uint64_t diagLen = 0;
    expect(ofsl::logger::LoggerCore::dumpDiagnostics(session, nullptr, 0U, &diagLen) == OFSN_OK && diagLen > 0U,
           "dumpDiagnostics 探测长度");
    std::string diagBuf(static_cast<std::size_t>(diagLen), '\0');
    expect(ofsl::logger::LoggerCore::dumpDiagnostics(
               session, reinterpret_cast<std::uint8_t*>(diagBuf.data()), diagBuf.size(), &diagLen)
               == OFSN_OK,
           "dumpDiagnostics 读取内容");
    diagBuf.resize(static_cast<std::size_t>(diagLen));

    expect(diagBuf.find("bare_tok_99") == std::string::npos
               && diagBuf.find("green") != std::string::npos
               && diagBuf.find("[REDACTED]") != std::string::npos,
           "dumpDiagnostics context 值也必须完成脱敏与净化");

    expect(ofsl::logger::LoggerCore::destroySession(session) == OFSN_OK, "销毁 logger 会话");
  }

  // 2. FIX-13: ofsn_debug_emit 零 STL 路径同样剥离 CRLF/ANSI 与双向脱敏行内凭据
  {
    std::string capturedDebug;
    const auto sinkCapture = [](std::int32_t, const char* msg, std::uint64_t len, void* ud) {
      auto* out = static_cast<std::string*>(ud);
      if (msg != nullptr && len > 0U) out->assign(msg, static_cast<std::size_t>(len));
    };
    expect(ofsn_debug_set_sink(sinkCapture, &capturedDebug) == OFSN_OK, "注册 debug sink");
    const char rawDbg[] = "\r\n\x1b[33mwarn\x1b[0m\x1b]2;x\x07 Authorization: Bearer dbg_tok secret=dbg_sec";
    expect(ofsn_debug_emit(OFSN_DEBUG_LEVEL_WARN, rawDbg, std::strlen(rawDbg)) == OFSN_OK,
           "调用 ofsn_debug_emit");
    expect(ofsn_debug_set_sink(nullptr, nullptr) == OFSN_OK, "清除 debug sink");

    expect(capturedDebug.find('\r') == std::string::npos
               && capturedDebug.find('\n') == std::string::npos
               && capturedDebug.find('\x1b') == std::string::npos
               && capturedDebug.find("dbg_tok") == std::string::npos
               && capturedDebug.find("dbg_sec") == std::string::npos
               && capturedDebug.find("[REDACTED]") != std::string::npos
               && capturedDebug.find("warn") != std::string::npos,
           "ofsn_debug_emit 必须剥离 CRLF/ANSI 并双向脱敏 Bearer/secret=");
  }

  std::printf(gFailures == 0 ? "LOGGER SECURITY TESTS PASSED\n" : "LOGGER SECURITY TESTS FAILED (%d)\n", gFailures);
  return gFailures == 0 ? 0 : 1;
}
