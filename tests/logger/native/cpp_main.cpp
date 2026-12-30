// logger Native focused 驱动：覆盖 LoggerSession 10 方法、512 槽环、4 KB 截断、<= 10 KB DiagnosticBundle、Span、并发与 ROTATING_SLOT PAL。
#include "Logger.hpp"
#include "ofsn_context.h"
#include "ofsn_runtime_debug.h"
#include "ofsn_logger.h"

#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <filesystem>
#include <iostream>
#include <map>
#include <optional>
#include <string>
#include <thread>
#include <vector>

using openfsn::logger::LogEventEntry;
using openfsn::logger::LogLevel;
using openfsn::logger::LogRecord;
using openfsn::logger::LoggerSession;
using openfsn::logger::LoggerSessionOptions;
using openfsn::logger::OfslContext;
using openfsn::logger::OFSLError;
using openfsn::logger::SinkProfileConfig;
using openfsn::logger::SinkProfileKind;

namespace {

bool check(bool condition, const char* message) {
  if (condition) {
    std::printf("OK: %s\n", message);
    return true;
  }
  std::printf("FAIL: %s\n", message);
  return false;
}

ofsn_context_t* makeContext(const char* permissionsJson) {
  ofsn_context_t* raw = nullptr;
  const auto status = ofsn_context_create_from_json(
      reinterpret_cast<const std::uint8_t*>(permissionsJson),
      std::strlen(permissionsJson),
      &raw);
  if (status != OFSN_OK) return nullptr;
  return raw;
}

void setEnvVar(const char* name, const char* value) {
#if defined(_WIN32)
  _putenv_s(name, value == nullptr ? "" : value);
#else
  if (value == nullptr) unsetenv(name);
  else setenv(name, value, 1);
#endif
}

}  // namespace

int main() {
  int failures = 0;

  ofsn_context_t* rwAdminRaw = makeContext("[\"logger.write\",\"logger.read\",\"logger.admin\"]");
  if (!check(rwAdminRaw != nullptr, "create logger context")) {
    return 1;
  }
  OfslContext auth(rwAdminRaw);

  // 1. 创建非法 minLevel 应返回 -5001
  {
    bool invalidCreateRejected = false;
    try {
      auto bad = LoggerSession::create(LoggerSessionOptions{
          "bad-service",
          static_cast<LogLevel>(99),
          16U,
      });
      bad.dispose();
    } catch (const OFSLError& err) {
      invalidCreateRejected = (err.code == OFSN_LOGGER_ERR_INVALID_LEVEL);
    }
    failures += check(invalidCreateRejected, "create rejects invalid minLevel (-5001)") ? 0 : 1;
  }

  // 2. 创建正常会话并验证 emit / beginSpan / endSpan / 4 KB 截断 / queryRecent / dumpDiagnostics
  {
    auto session = LoggerSession::create(LoggerSessionOptions{
        "native-logger-smoke",
        LogLevel::DEBUG,
        512U,
    });

    const std::string spanId = session.beginSpan(auth, "native-op");
    failures += check(!spanId.empty(), "beginSpan returns non-empty spanId") ? 0 : 1;

    session.emit(auth, LogRecord{
        LogLevel::INFO,
        "hello native",
        spanId,
        std::map<std::string, std::string>{{"trace", "42"}, {"api_token", "fixture-secret"}},
    });

    // 验证 > 4096 字节消息截断为 <= 4096 字节并标记 truncated=true
    const std::string hugeMessage(5000U, 'X');
    session.emit(auth, LogRecord{
        LogLevel::WARN,
        hugeMessage,
        std::nullopt,
        std::nullopt,
    });

    // 验证 minLevel 过滤与非法级别 -5001
    bool invalidLevelRejected = false;
    try {
      session.emit(auth, LogRecord{
          static_cast<LogLevel>(7),
          "bad level",
          std::nullopt,
          std::nullopt,
      });
    } catch (const OFSLError& err) {
      invalidLevelRejected = (err.code == OFSN_LOGGER_ERR_INVALID_LEVEL);
    }
    failures += check(invalidLevelRejected, "emit rejects invalid level (-5001)") ? 0 : 1;

    session.endSpan(auth, spanId, true);

    // 重复关闭或未知 spanId 应返回 -5002
    bool duplicateSpanRejected = false;
    try {
      session.endSpan(auth, spanId, true);
    } catch (const OFSLError& err) {
      duplicateSpanRejected = (err.code == OFSN_LOGGER_ERR_INVALID_SPAN);
    }
    failures += check(duplicateSpanRejected, "endSpan rejects already closed span (-5002)") ? 0 : 1;

    bool unknownSpanRejected = false;
    try {
      session.endSpan(auth, "sp-00000000deadbeef", false);
    } catch (const OFSLError& err) {
      unknownSpanRejected = (err.code == OFSN_LOGGER_ERR_INVALID_SPAN);
    }
    failures += check(unknownSpanRejected, "endSpan rejects unknown span (-5002)") ? 0 : 1;

    const auto recent = session.queryRecent(auth, 10U);
    failures += check(recent.size() == 2U, "queryRecent returns 2 entries") ? 0 : 1;
    if (recent.size() == 2U) {
      failures += check(recent[0].seq < recent[1].seq, "queryRecent ordered ascending by seq") ? 0 : 1;
      failures += check(recent[0].message == "hello native" && !recent[0].truncated, "first entry intact") ? 0 : 1;
      failures += check(recent[0].spanId.has_value() && *recent[0].spanId == spanId, "first entry preserves spanId") ? 0 : 1;
      failures += check(recent[1].message.size() == 4096U && recent[1].truncated, "second entry truncated to 4096 B") ? 0 : 1;
    }

    // 写入一条 Layer 0 故障环记录并校验 DiagnosticBundle <= 10 KB 且包含故障环信息
    ofsn_debug_record_fault(OFSN_ERR_INVALID_ARG, OFSN_DEBUG_LEVEL_ERROR, OFSN_DEBUG_FAULT_RUNTIME,
                            "native-fault-probe", "cpp_main.cpp", 150U, "main");
    const std::string bundle = session.dumpDiagnostics(auth);
    failures += check(!bundle.empty() && bundle.size() <= 10240U, "dumpDiagnostics <= 10 KB") ? 0 : 1;
    failures += check(bundle.find("\"schemaVersion\":\"ofsl-diagnostic-bundle@1\"") != std::string::npos,
                      "dumpDiagnostics includes schemaVersion") ? 0 : 1;
    failures += check(bundle.find("native-fault-probe") != std::string::npos,
                      "dumpDiagnostics includes Layer 0 fault ring entry") ? 0 : 1;

    // 路径穿越拒绝测试
    for (const char* badSlot : {"../escape", "a/b", "a\\b", "C:drive", ""}) {
      bool rejected = false;
      try {
        session.bindSinkProfile(auth, SinkProfileConfig{
            SinkProfileKind::ROTATING_SLOT,
            badSlot,
            4096U,
            2U,
        });
      } catch (const OFSLError& err) {
        rejected = (err.code == OFSN_ERR_INVALID_ARG);
      }
      failures += check(rejected, "bindSinkProfile rejects path traversal / empty slotId") ? 0 : 1;
    }

    session.flush(auth);
    session.dispose();
  }

  // 3. 512 槽环形覆盖 + 大容量诊断裁剪 <= 10 KB + 并发线程安全
  {
    auto ringSession = LoggerSession::create(LoggerSessionOptions{
        "ring-overflow",
        LogLevel::DEBUG,
        512U,
    });

    std::vector<std::thread> workers;
    for (int t = 0; t < 4; ++t) {
      workers.emplace_back([&ringSession, &auth, t]() {
        for (int i = 0; i < 160; ++i) {
          ringSession.emit(auth, LogRecord{
              LogLevel::INFO,
              "worker-" + std::to_string(t) + "-msg-" + std::to_string(i) + "-" + std::string(200U, 'Z'),
              std::nullopt,
              std::nullopt,
          });
        }
      });
    }
    for (auto& w : workers) w.join();

    const auto recentAll = ringSession.queryRecent(auth, 1000U);
    failures += check(recentAll.size() == 512U, "512-slot ring retains exactly 512 latest entries") ? 0 : 1;
    const std::string cappedBundle = ringSession.dumpDiagnostics(auth);
    failures += check(cappedBundle.size() <= 10240U, "large session dumpDiagnostics strictly <= 10 KB") ? 0 : 1;
    ringSession.dispose();
  }

  // 4. Native ROTATING_SLOT 经 libuv async executor 写入与轮转验证
  {
    const auto tempSlotRoot = std::filesystem::current_path() / "temp" / "logger-native-slot-smoke";
    std::error_code ec;
    std::filesystem::remove_all(tempSlotRoot, ec);
    std::filesystem::create_directories(tempSlotRoot, ec);
    setEnvVar("OFSL_LOGGER_SLOT_ROOT", tempSlotRoot.string().c_str());

    {
      auto slotSession = LoggerSession::create(LoggerSessionOptions{
          "rotating-service",
          LogLevel::INFO,
          64U,
      });
      slotSession.bindSinkProfile(auth, SinkProfileConfig{
          SinkProfileKind::ROTATING_SLOT,
          "audit-slot",
          256U,
          3U,
      });
      for (int i = 0; i < 12; ++i) {
        slotSession.emit(auth, LogRecord{
            LogLevel::INFO,
            "rotating-line-" + std::to_string(i) + "-payload-1234567890",
            std::nullopt,
            std::nullopt,
        });
      }
      slotSession.flush(auth);
      slotSession.dispose();
    }

    const auto slotDir = tempSlotRoot / "audit-slot";
    const bool hasSlot0 = std::filesystem::exists(slotDir / "slot.0.log");
    const bool hasSlot1 = std::filesystem::exists(slotDir / "slot.1.log");
    failures += check(hasSlot0 && hasSlot1, "libuv ROTATING_SLOT creates and rotates slot files") ? 0 : 1;

    setEnvVar("OFSL_LOGGER_SLOT_ROOT", nullptr);
    std::filesystem::remove_all(tempSlotRoot, ec);
  }

  // 5. ownerCleanup 清理未显式 dispose 的残留会话
  {
    auto leaked = LoggerSession::create(LoggerSessionOptions{"cleanup-check", LogLevel::INFO, 16U});
    leaked.emit(auth, LogRecord{LogLevel::INFO, "before cleanup", std::nullopt, std::nullopt});
    failures += check(ofsn_logger_owner_cleanup() == OFSN_OK, "ofsn_logger_owner_cleanup succeeds") ? 0 : 1;
    leaked.dispose();
  }

  ofsn_context_destroy(rwAdminRaw);
  std::printf(failures == 0 ? "ALL LOGGER CHECKS PASSED\n" : "LOGGER CHECKS FAILED (%d)\n", failures);
  return failures == 0 ? 0 : 1;
}
