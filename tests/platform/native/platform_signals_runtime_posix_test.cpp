// @aiep ofsl-process-plan-0001-v2-19-ofsbt-system-layer-parity#feature/v219-platform-signals
// Plan0010 P4.2：platform SignalWatch（含真实 POSIX SIGHUP/SIGINT 投递、SIGBREAK 拒绝）、OsRuntimeStats 与 Power.info Linux POSIX 实测。

#include "Platform.hpp"
#include "ofsn_context.h"
#include "ofsn_platform.h"

#include <atomic>
#include <chrono>
#include <csignal>
#include <cstdint>
#include <iostream>
#include <stdexcept>
#include <string>
#include <thread>
#include <unistd.h>
#include <vector>

namespace {

ofsn_context_t* createContext(const std::string& permissionsJson) {
  ofsn_context_t* context = nullptr;
  const ofsn_status_t status = ofsn_context_create_from_json(
      reinterpret_cast<const std::uint8_t*>(permissionsJson.data()),
      static_cast<std::uint64_t>(permissionsJson.size()),
      &context);
  if (status != OFSN_OK || context == nullptr) {
    throw std::runtime_error("ofsn_context_create_from_json 失败");
  }
  return context;
}

struct ContextGuard final {
  ofsn_context_t* raw = nullptr;
  explicit ContextGuard(const std::string& permissionsJson) : raw(createContext(permissionsJson)) {}
  ~ContextGuard() noexcept {
    if (raw != nullptr) {
      ofsn_context_destroy(raw);
      raw = nullptr;
    }
  }
  ContextGuard(const ContextGuard&) = delete;
  ContextGuard& operator=(const ContextGuard&) = delete;
  openfsn::platform::OfslContext sdk() const noexcept {
    return openfsn::platform::OfslContext(raw);
  }
};

void check(bool condition, const char* message) {
  if (!condition) {
    throw std::runtime_error(std::string("断言失败：") + message);
  }
}

void expectStatus(ofsn_status_t actual, ofsn_status_t expected, const char* label) {
  if (actual != expected) {
    throw std::runtime_error(
        std::string("状态码不匹配：") + label
        + " 期望=" + std::to_string(expected)
        + " 实际=" + std::to_string(actual));
  }
}

template <typename Fn>
void expectOfslError(Fn&& fn, ofsn_status_t expectedCode, const char* label) {
  try {
    fn();
  } catch (const openfsn::platform::OFSLError& error) {
    expectStatus(error.code, expectedCode, label);
    return;
  }
  throw std::runtime_error(std::string("未按预期抛出 OFSLError：") + label);
}

void testZeroTrustPermissions(
    const openfsn::platform::OfslContext& emptySdk,
    const openfsn::platform::OfslContext& sigOnlySdk) {
  ofsn_platform_signal_watch_t* rawWatch = nullptr;
  std::uint64_t outLen = 0;

  expectStatus(
      ofsn_platform_signal_watch_create(nullptr, 1U, &rawWatch),
      OFSN_ERR_PERMISSION_DENIED,
      "signal_watch_create nullptr context");
  check(rawWatch == nullptr, "失败时 out_handle 必须置空");

  expectStatus(
      ofsn_os_runtime_stat(nullptr, nullptr, 0U, &outLen),
      OFSN_ERR_PERMISSION_DENIED,
      "os_runtime_stat nullptr context");
  expectStatus(
      ofsn_power_info(nullptr, nullptr, 0U, &outLen),
      OFSN_ERR_PERMISSION_DENIED,
      "power_info nullptr context");

  expectOfslError(
      [&]() { (void)openfsn::platform::SignalWatch::open(emptySdk, 1U); },
      OFSN_ERR_PERMISSION_DENIED,
      "SignalWatch::open 无权限");
  expectOfslError(
      [&]() { (void)openfsn::platform::Runtime::osStats(emptySdk); },
      OFSN_ERR_PERMISSION_DENIED,
      "Runtime::osStats 无权限");
  expectOfslError(
      [&]() { (void)openfsn::platform::Power::info(emptySdk); },
      OFSN_ERR_PERMISSION_DENIED,
      "Power::info 无权限");

  expectOfslError(
      [&]() { (void)openfsn::platform::Runtime::osStats(sigOnlySdk); },
      OFSN_ERR_PERMISSION_DENIED,
      "Runtime::osStats 跨权限越权");
  expectOfslError(
      [&]() { (void)openfsn::platform::Power::info(sigOnlySdk); },
      OFSN_ERR_PERMISSION_DENIED,
      "Power::info 跨权限越权");
}

void testSignalWatchLifecyclePosix(
    const ContextGuard& sigGuard,
    const openfsn::platform::OfslContext& emptySdk) {
  const auto sigSdk = sigGuard.sdk();

  expectOfslError(
      [&]() { (void)openfsn::platform::SignalWatch::open(sigSdk, 0U); },
      OFSN_ERR_INVALID_ARG,
      "SignalWatch::open mask=0");
  expectOfslError(
      [&]() { (void)openfsn::platform::SignalWatch::open(sigSdk, 16U); },
      OFSN_ERR_INVALID_ARG,
      "SignalWatch::open mask=16");
  // Linux 下 SIGBREAK (8U) 不支持，必须返回 NOT_SUPPORTED
  expectOfslError(
      [&]() { (void)openfsn::platform::SignalWatch::open(sigSdk, 8U); },
      OFSN_ERR_NOT_SUPPORTED,
      "SignalWatch::open Linux SIGBREAK 不支持");

  // 合法 POSIX 掩码（SIGINT=1 | SIGTERM=2 | SIGHUP=4）
  auto watch = openfsn::platform::SignalWatch::open(sigSdk, 1U | 2U | 4U);
  check(watch.next(sigSdk, 0U) == 0, "无信号时 timeout=0 应返回 0");
  check(watch.next(sigSdk, 20U) == 0, "无信号时 timeout=20ms 应超时返回 0");

  // 真实投递 SIGHUP (4U) 到当前进程并由 SignalWatch::next 捕获
  check(::kill(::getpid(), SIGHUP) == 0, "发送 SIGHUP 测试信号失败");
  const std::int32_t caught = watch.next(sigSdk, 500U);
  check(caught == 4, "SignalWatch::next 应精确捕获 SIGHUP (4)");
  check(watch.next(sigSdk, 0U) == 0, "捕获后计数应消费完毕");

  expectOfslError(
      [&]() { (void)watch.next(emptySdk, 0U); },
      OFSN_ERR_PERMISSION_DENIED,
      "SignalWatch::next 无权限复验");
  expectOfslError(
      [&]() { (void)watch.next(sigSdk, 60001U); },
      OFSN_ERR_INVALID_ARG,
      "SignalWatch::next timeout 超出 60000ms 上限");

  watch.dispose();
  watch.dispose();
  expectOfslError(
      [&]() { (void)watch.next(sigSdk, 0U); },
      OFSN_ERR_NOT_INITIALIZED,
      "SignalWatch::next 在 dispose 后应报未初始化");

  ofsn_platform_signal_watch_t* w1 = nullptr;
  ofsn_platform_signal_watch_t* w2 = nullptr;
  expectStatus(ofsn_platform_signal_watch_create(sigGuard.raw, 1U | 2U, &w1), OFSN_OK, "创建残留句柄 w1");
  expectStatus(ofsn_platform_signal_watch_create(sigGuard.raw, 4U, &w2), OFSN_OK, "创建残留句柄 w2");
  check(w1 != nullptr && w2 != nullptr && w1 != w2, "两个 SignalWatch 句柄应有效且互异");

  std::int32_t sig = -1;
  expectStatus(ofsn_platform_signal_watch_next(sigGuard.raw, w1, 0U, &sig), OFSN_OK, "ownerCleanup 前 w1 应可轮询");
  check(sig == 0, "ownerCleanup 前无信号时 out_value 应为 0");

  expectStatus(ofsn_platform_owner_cleanup(), OFSN_OK, "执行 ofsn_platform_owner_cleanup");
  expectStatus(ofsn_platform_signal_watch_next(sigGuard.raw, w1, 0U, &sig), OFSN_ERR_NOT_INITIALIZED, "ownerCleanup 后 w1 必须失效");
  expectStatus(ofsn_platform_signal_watch_next(sigGuard.raw, w2, 0U, &sig), OFSN_ERR_NOT_INITIALIZED, "ownerCleanup 后 w2 必须失效");
  expectStatus(ofsn_platform_signal_watch_destroy(w1), OFSN_OK, "ownerCleanup 后幂等销毁 w1");
  expectStatus(ofsn_platform_signal_watch_destroy(w2), OFSN_OK, "ownerCleanup 后幂等销毁 w2");

  // 并发 busy 时执行 ownerCleanup 唤醒阻塞线程
  ofsn_platform_signal_watch_t* w3 = nullptr;
  expectStatus(ofsn_platform_signal_watch_create(sigGuard.raw, 1U | 4U, &w3), OFSN_OK, "创建并发等待测试句柄 w3");
  std::atomic<bool> nextEntered{false};
  ofsn_status_t busyNextStatus = OFSN_ERR_INTERNAL;
  std::int32_t busyNextSig = -1;
  std::thread busyThread([&] {
    nextEntered.store(true, std::memory_order_release);
    busyNextStatus = ofsn_platform_signal_watch_next(sigGuard.raw, w3, 500U, &busyNextSig);
  });
  while (!nextEntered.load(std::memory_order_acquire)) std::this_thread::yield();
  std::this_thread::sleep_for(std::chrono::milliseconds(20));
  expectStatus(ofsn_platform_owner_cleanup(), OFSN_OK, "并发 busy 时执行 ownerCleanup");
  busyThread.join();
  expectStatus(busyNextStatus, OFSN_OK, "busy 线程被 stopRequested 唤醒应正常返回");
  check(busyNextSig == 0, "stopRequested 提前唤醒应返回 0");
  expectStatus(ofsn_platform_signal_watch_next(sigGuard.raw, w3, 0U, &sig), OFSN_ERR_NOT_INITIALIZED, "ownerCleanup 回收后 w3 必须失效");

  auto w4 = openfsn::platform::SignalWatch::open(sigSdk, 1U | 4U);
  check(w4.next(sigSdk, 0U) == 0, "ownerCleanup 后仍可重新创建并轮询 SignalWatch");
  w4.dispose();
}

void testOsRuntimeStats(const ContextGuard& runtimeGuard) {
  const auto stats = openfsn::platform::Runtime::osStats(runtimeGuard.sdk());
  check(stats.uptimeSeconds > 0.0, "uptimeSeconds 必须大于 0");
  check(stats.loadAvg1 >= 0.0 && stats.loadAvg5 >= 0.0 && stats.loadAvg15 >= 0.0, "loadAvg 不得为负");
  check(!stats.hostname.empty(), "hostname 不得为空");
  check(stats.totalMemoryBytes > 0ULL, "totalMemoryBytes 必须大于 0");
  check(stats.freeMemoryBytes > 0ULL && stats.freeMemoryBytes <= stats.totalMemoryBytes,
      "freeMemoryBytes 必须位于 (0, totalMemoryBytes]");
  check(stats.cpuCount >= 1U, "cpuCount 必须至少为 1");
  check(stats.processId == static_cast<std::uint32_t>(::getpid()), "processId 必须与当前 POSIX PID 一致");
  check(stats.parentProcessId > 0U, "parentProcessId 必须大于 0");

  std::uint64_t requiredLen = 0;
  std::uint8_t tiny[1]{};
  expectStatus(ofsn_os_runtime_stat(runtimeGuard.raw, tiny, sizeof(tiny), &requiredLen),
      OFSN_ERR_BUFFER_TOO_SMALL, "os_runtime_stat 缓冲区不足应返回 BUFFER_TOO_SMALL");
  check(requiredLen > sizeof(tiny), "os_runtime_stat 应写入所需长度");

  std::vector<std::uint8_t> jsonBuf(static_cast<std::size_t>(requiredLen), 0);
  std::uint64_t actualLen = 0;
  expectStatus(ofsn_os_runtime_stat(runtimeGuard.raw, jsonBuf.data(), static_cast<std::uint64_t>(jsonBuf.size()), &actualLen),
      OFSN_OK, "os_runtime_stat 足额缓冲区应成功");
  check(actualLen == requiredLen, "os_runtime_stat 实际写入长度应与探测值一致");
}

void testPowerInfo(const ContextGuard& powerGuard) {
  const auto power = openfsn::platform::Power::info(powerGuard.sdk());
  check(power.powerSource == "ac" || power.powerSource == "battery" || power.powerSource == "unknown",
      "powerSource 必须属于枚举值 ac/battery/unknown");
  if (power.powerSource == "ac") {
    check(power.acOnline.has_value() && *power.acOnline, "ac 电源时 acOnline 必须为 true");
  } else if (power.powerSource == "battery") {
    check(power.acOnline.has_value() && !*power.acOnline, "battery 电源时 acOnline 必须为 false");
    check(power.batteryPresent, "battery 电源时 batteryPresent 必须为 true");
  }
  if (power.batteryPercent.has_value()) {
    check(power.batteryPresent, "存在 batteryPercent 时 batteryPresent 必须为 true");
    check(*power.batteryPercent <= 100U, "batteryPercent 必须位于 [0, 100]");
  }
  if (power.charging.has_value()) {
    check(power.batteryPresent, "存在 charging 时 batteryPresent 必须为 true");
  }

  std::uint64_t requiredLen = 0;
  std::uint8_t tiny[1]{};
  expectStatus(ofsn_power_info(powerGuard.raw, tiny, sizeof(tiny), &requiredLen),
      OFSN_ERR_BUFFER_TOO_SMALL, "power_info 缓冲区不足应返回 BUFFER_TOO_SMALL");
  check(requiredLen > sizeof(tiny), "power_info 应写入所需长度");

  std::vector<std::uint8_t> jsonBuf(static_cast<std::size_t>(requiredLen), 0);
  std::uint64_t actualLen = 0;
  expectStatus(ofsn_power_info(powerGuard.raw, jsonBuf.data(), static_cast<std::uint64_t>(jsonBuf.size()), &actualLen),
      OFSN_OK, "power_info 足额缓冲区应成功");
  check(actualLen == requiredLen, "power_info 实际写入长度应与探测值一致");
}

} // namespace

int main() {
  try {
    const ContextGuard emptyGuard("[]");
    const ContextGuard sigGuard("[\"platform.signal.watch\"]");
    const ContextGuard runtimeGuard("[\"platform.runtime.read\"]");
    const ContextGuard powerGuard("[\"platform.power.read\"]");
    const ContextGuard allGuard("[\"platform.signal.watch\",\"platform.runtime.read\",\"platform.power.read\"]");

    testZeroTrustPermissions(emptyGuard.sdk(), sigGuard.sdk());
    testSignalWatchLifecyclePosix(sigGuard, emptyGuard.sdk());
    testOsRuntimeStats(runtimeGuard);
    testPowerInfo(powerGuard);

    const auto stats = openfsn::platform::Runtime::osStats(allGuard.sdk());
    const auto power = openfsn::platform::Power::info(allGuard.sdk());
    std::cout
        << "PLATFORM_SIGNALS_RUNTIME_POWER_POSIX_OK"
        << " hostname=" << stats.hostname
        << " cpuCount=" << stats.cpuCount
        << " pid=" << stats.processId
        << " powerSource=" << power.powerSource
        << '\n';
    return 0;
  } catch (const std::exception& error) {
    std::cerr << error.what() << '\n';
    return 1;
  }
}
