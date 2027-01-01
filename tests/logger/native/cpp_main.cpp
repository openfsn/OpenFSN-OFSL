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
#include <string>
#include <string_view>
#include <thread>
#include <utility>
#include <vector>

using openfsn::OfslContext;
using openfsn::logger::LogEventEntry;
using openfsn::logger::LogLevel;
using openfsn::logger::LogRecord;
using openfsn::logger::LoggerSession;
using openfsn::logger::LoggerSessionOptions;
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
    auto bad = LoggerSession::create(LoggerSessionOptions{
        "bad-service",
        static_cast<LogLevel>(99),
        16U,
    });
    const bool invalidCreateRejected = !bad.ok() && bad.code() == OFSN_LOGGER_ERR_INVALID_LEVEL;
    if (bad.ok()) bad.value().dispose();
    failures += check(invalidCreateRejected, "create rejects invalid minLevel (-5001)") ? 0 : 1;
  }

  // 2. 创建正常会话并验证 emit / beginSpan / endSpan / 4 KB 截断 / queryRecent / dumpDiagnostics
  {
    auto sessionRes = LoggerSession::create(LoggerSessionOptions{
        "native-logger-smoke",
        LogLevel::DEBUG,
        512U,
    });
    failures += check(sessionRes.ok(), "create logger session") ? 0 : 1;
    if (sessionRes.ok()) {
      auto session = std::move(sessionRes.value());

      const auto spanRes = session.beginSpan(auth, "native-op");
      failures += check(spanRes.ok() && !spanRes.value().empty(), "beginSpan returns non-empty spanId") ? 0 : 1;
      const openfsn::String spanId = spanRes.ok() ? spanRes.value() : openfsn::String{};

      openfsn::Map<openfsn::String> emitContext;
      emitContext.set("trace", "42");
      emitContext.set("api_token", "fixture-secret");
      failures += check(session.emit(auth, LogRecord{
          LogLevel::INFO,
          "hello native",
          openfsn::Optional<openfsn::String>(spanId),
          openfsn::Optional<openfsn::Map<openfsn::String>>(std::move(emitContext)),
      }).ok(), "emit hello native") ? 0 : 1;

      // 验证 > 4096 字节消息截断为 <= 4096 字节并标记 truncated=true
      const std::string hugeStd(5000U, 'X');
      failures += check(session.emit(auth, LogRecord{
          LogLevel::WARN,
          openfsn::String(hugeStd.data(), hugeStd.size()),
          openfsn::nullopt,
          openfsn::nullopt,
      }).ok(), "emit huge message") ? 0 : 1;

      // 验证 minLevel 过滤与非法级别 -5001
      const auto invalidLevelRes = session.emit(auth, LogRecord{
          static_cast<LogLevel>(7),
          "bad level",
          openfsn::nullopt,
          openfsn::nullopt,
      });
      failures += check(!invalidLevelRes.ok() && invalidLevelRes.code() == OFSN_LOGGER_ERR_INVALID_LEVEL,
                        "emit rejects invalid level (-5001)") ? 0 : 1;

      failures += check(session.endSpan(auth, spanId, true).ok(), "endSpan succeeds") ? 0 : 1;

      // 重复关闭或未知 spanId 应返回 -5002
      const auto duplicateSpanRes = session.endSpan(auth, spanId, true);
      failures += check(!duplicateSpanRes.ok() && duplicateSpanRes.code() == OFSN_LOGGER_ERR_INVALID_SPAN,
                        "endSpan rejects already closed span (-5002)") ? 0 : 1;

      const auto unknownSpanRes = session.endSpan(auth, "sp-00000000deadbeef", false);
      failures += check(!unknownSpanRes.ok() && unknownSpanRes.code() == OFSN_LOGGER_ERR_INVALID_SPAN,
                        "endSpan rejects unknown span (-5002)") ? 0 : 1;

      const auto recentRes = session.queryRecent(auth, 10U);
      failures += check(recentRes.ok() && recentRes.value().size() == 2U, "queryRecent returns 2 entries") ? 0 : 1;
      if (recentRes.ok() && recentRes.value().size() == 2U) {
        const auto& recent = recentRes.value();
        failures += check(recent[0].seq < recent[1].seq, "queryRecent ordered ascending by seq") ? 0 : 1;
        failures += check(recent[0].message == "hello native" && !recent[0].truncated, "first entry intact") ? 0 : 1;
        failures += check(recent[0].spanId.has_value() && *recent[0].spanId == spanId, "first entry preserves spanId") ? 0 : 1;
        failures += check(recent[1].message.size() == 4096U && recent[1].truncated, "second entry truncated to 4096 B") ? 0 : 1;
      }

      // 写入一条 Layer 0 故障环记录并校验 DiagnosticBundle <= 10 KB 且包含故障环信息
      ofsn_debug_record_fault(OFSN_ERR_INVALID_ARG, OFSN_DEBUG_LEVEL_ERROR, OFSN_DEBUG_FAULT_RUNTIME,
                              "native-fault-probe", "cpp_main.cpp", 150U, "main");
      const auto bundleRes = session.dumpDiagnostics(auth);
      failures += check(bundleRes.ok() && !bundleRes.value().empty() && bundleRes.value().size() <= 10240U,
                        "dumpDiagnostics <= 10 KB") ? 0 : 1;
      if (bundleRes.ok()) {
        const std::string_view bundleView(bundleRes.value().data(), bundleRes.value().size());
        failures += check(bundleView.find("\"schemaVersion\":\"ofsl-diagnostic-bundle@1\"") != std::string_view::npos,
                          "dumpDiagnostics includes schemaVersion") ? 0 : 1;
        failures += check(bundleView.find("native-fault-probe") != std::string_view::npos,
                          "dumpDiagnostics includes Layer 0 fault ring entry") ? 0 : 1;
      }

      // 路径穿越拒绝测试
      for (const char* badSlot : {"../escape", "a/b", "a\\b", "C:drive", ""}) {
        const auto badBindRes = session.bindSinkProfile(auth, SinkProfileConfig{
            SinkProfileKind::ROTATING_SLOT,
            badSlot,
            4096U,
            2U,
        });
        failures += check(!badBindRes.ok() && badBindRes.code() == OFSN_ERR_INVALID_ARG,
                          "bindSinkProfile rejects path traversal / empty slotId") ? 0 : 1;
      }

      failures += check(session.flush(auth).ok(), "flush succeeds") ? 0 : 1;
      session.dispose();
    }
  }

  // 3. 512 槽环形覆盖 + 大容量诊断裁剪 <= 10 KB + 并发线程安全
  {
    auto ringRes = LoggerSession::create(LoggerSessionOptions{
        "ring-overflow",
        LogLevel::DEBUG,
        512U,
    });
    failures += check(ringRes.ok(), "create ring-overflow session") ? 0 : 1;
    if (ringRes.ok()) {
      auto ringSession = std::move(ringRes.value());

      std::vector<std::thread> workers;
      for (int t = 0; t < 4; ++t) {
        workers.emplace_back([&ringSession, &auth, t]() {
          for (int i = 0; i < 160; ++i) {
            const std::string line =
                "worker-" + std::to_string(t) + "-msg-" + std::to_string(i) + "-" + std::string(200U, 'Z');
            static_cast<void>(ringSession.emit(auth, LogRecord{
                LogLevel::INFO,
                openfsn::String(line.data(), line.size()),
                openfsn::nullopt,
                openfsn::nullopt,
            }));
          }
        });
      }
      for (auto& w : workers) w.join();

      const auto recentAll = ringSession.queryRecent(auth, 1000U);
      failures += check(recentAll.ok() && recentAll.value().size() == 512U,
                        "512-slot ring retains exactly 512 latest entries") ? 0 : 1;
      const auto cappedBundle = ringSession.dumpDiagnostics(auth);
      failures += check(cappedBundle.ok() && cappedBundle.value().size() <= 10240U,
                        "large session dumpDiagnostics strictly <= 10 KB") ? 0 : 1;
      ringSession.dispose();
    }
  }

  // 4. Native ROTATING_SLOT 经 libuv async executor 写入与轮转验证
  {
    const auto tempSlotRoot = std::filesystem::current_path() / "temp" / "logger-native-slot-smoke";
    std::error_code ec;
    std::filesystem::remove_all(tempSlotRoot, ec);
    std::filesystem::create_directories(tempSlotRoot, ec);
    setEnvVar("OFSL_LOGGER_SLOT_ROOT", tempSlotRoot.string().c_str());

    {
      auto slotRes = LoggerSession::create(LoggerSessionOptions{
          "rotating-service",
          LogLevel::INFO,
          64U,
      });
      failures += check(slotRes.ok(), "create rotating-service session") ? 0 : 1;
      if (slotRes.ok()) {
        auto slotSession = std::move(slotRes.value());
        failures += check(slotSession.bindSinkProfile(auth, SinkProfileConfig{
            SinkProfileKind::ROTATING_SLOT,
            "audit-slot",
            256U,
            3U,
        }).ok(), "bind ROTATING_SLOT") ? 0 : 1;
        for (int i = 0; i < 12; ++i) {
          const std::string line = "rotating-line-" + std::to_string(i) + "-payload-1234567890";
          failures += check(slotSession.emit(auth, LogRecord{
              LogLevel::INFO,
              openfsn::String(line.data(), line.size()),
              openfsn::nullopt,
              openfsn::nullopt,
          }).ok(), "emit rotating line") ? 0 : 1;
        }
        failures += check(slotSession.flush(auth).ok(), "flush rotating slot") ? 0 : 1;
        slotSession.dispose();
      }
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
    auto leakedRes = LoggerSession::create(LoggerSessionOptions{"cleanup-check", LogLevel::INFO, 16U});
    failures += check(leakedRes.ok(), "create cleanup-check session") ? 0 : 1;
    if (leakedRes.ok()) {
      auto leaked = std::move(leakedRes.value());
      failures += check(leaked.emit(auth, LogRecord{LogLevel::INFO, "before cleanup", openfsn::nullopt, openfsn::nullopt}).ok(),
                        "emit before owner cleanup") ? 0 : 1;
      failures += check(ofsn_logger_owner_cleanup() == OFSN_OK, "ofsn_logger_owner_cleanup succeeds") ? 0 : 1;
      leaked.dispose();
    }
  }

  ofsn_context_destroy(rwAdminRaw);
  std::printf(failures == 0 ? "ALL LOGGER CHECKS PASSED\n" : "LOGGER CHECKS FAILED (%d)\n", failures);
  return failures == 0 ? 0 : 1;
}
