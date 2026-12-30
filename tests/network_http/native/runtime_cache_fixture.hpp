#pragma once

#include <chrono>
#include <cstddef>
#include <cstdint>
#include <iostream>
#include <memory>
#include <stdexcept>
#include <thread>
#include <vector>

void verifyRuntimeCacheCapacity(const http::HTTPCore& core, std::uint16_t port) {
  const auto baseline = pal::networkNativeRuntimeTestStateForTest();
  auto* survivorContext = makeContext("[\"network.http.open\"]");
  auto* retiredContext = makeContext("[\"network.http.open\"]");
  auto options = http::HTTPOpenOptions{};
  options.timeoutMs = 2000;
  options.rejectPrivateIp = false;
  auto survivorExchange = core.open(
      survivorContext, fixtureRequest(port, "/runtime-cache-survivor"), options);
  auto retiredExchange = core.open(
      retiredContext, fixtureRequest(port, "/runtime-cache-retired"), options);
  const auto opened = pal::networkNativeRuntimeTestStateForTest();
  if (opened.cacheEntries != baseline.cacheEntries + 2U) {
    throw std::runtime_error("Runtime cache context open 未创建两个独立 entry");
  }
  ofsn_context_destroy(retiredContext);
  const auto afterDestroy = pal::networkNativeRuntimeTestStateForTest();
  if (afterDestroy.cacheEntries != opened.cacheEntries) {
    throw std::runtime_error("active exchange 随 context destroy 错误释放 cache entry");
  }
  retiredExchange->dispose();
  const auto retained = pal::networkNativeRuntimeTestStateForTest();
  if (retained.cacheEntries != baseline.cacheEntries + 1U) {
    throw std::runtime_error("其他 context 的 cache entry 未保持独立");
  }
  survivorExchange->dispose();
  ofsn_context_destroy(survivorContext);
  const auto deadline = std::chrono::steady_clock::now() + std::chrono::seconds(2);
  auto restored = pal::networkNativeRuntimeTestStateForTest();
  while (restored.cacheEntries != baseline.cacheEntries
         && std::chrono::steady_clock::now() < deadline) {
    std::this_thread::sleep_for(std::chrono::milliseconds(10));
    restored = pal::networkNativeRuntimeTestStateForTest();
  }
  if (restored.cacheEntries != baseline.cacheEntries) {
    throw std::runtime_error("context destroy 后 dispose 未恢复 cache baseline");
  }

  std::vector<ofsn_context_t*> contexts;
  std::vector<std::unique_ptr<http::HTTPExchangeCore>> exchanges;
  contexts.reserve(33U);
  exchanges.reserve(32U);
  for (std::size_t index = 0; index < 32U; ++index) {
    auto* context = makeContext("[\"network.http.open\"]");
    contexts.push_back(context);
    exchanges.push_back(core.open(context, fixtureRequest(port, "/runtime-cache"), options));
  }
  bool exhausted = false;
  auto* overflowContext = makeContext("[\"network.http.open\"]");
  try {
    (void)core.open(overflowContext, fixtureRequest(port, "/runtime-cache"), options);
  } catch (const pal::NetworkProviderError& error) {
    exhausted = error.status() == OFSN_ERR_RESOURCE_EXHAUSTED;
  }
  ofsn_context_destroy(overflowContext);
  if (!exhausted) throw std::runtime_error("Runtime cache 第 33 个活跃 key 未拒绝");
  for (const auto& exchange : exchanges) exchange->dispose();
  exchanges.clear();
  for (auto* context : contexts) ofsn_context_destroy(context);
  contexts.clear();
  const auto capacityDeadline = std::chrono::steady_clock::now() + std::chrono::seconds(20);
  auto runtimeState = pal::networkNativeRuntimeTestStateForTest();
  while ((runtimeState.activeLeases != 0U
          || runtimeState.loopInitialized
          || runtimeState.accepting
          || runtimeState.stopping
          || runtimeState.loopCloseStatus != 0
          || runtimeState.cacheEntries != 0U
          || runtimeState.reaperRunning)
         && std::chrono::steady_clock::now() < capacityDeadline) {
    std::this_thread::sleep_for(std::chrono::milliseconds(10));
    runtimeState = pal::networkNativeRuntimeTestStateForTest();
  }
  std::cout << "NET-RUNTIME-RESOURCE-ZERO OBSERVED activeLeases=" << runtimeState.activeLeases
            << " loopInitialized=" << runtimeState.loopInitialized
            << " accepting=" << runtimeState.accepting
            << " stopping=" << runtimeState.stopping
            << " loopCloseStatus=" << runtimeState.loopCloseStatus
            << " cacheEntries=" << runtimeState.cacheEntries
            << " reaperRunning=" << runtimeState.reaperRunning << std::endl;
  if (runtimeState.activeLeases != 0U
      || runtimeState.loopInitialized
      || runtimeState.accepting
      || runtimeState.stopping
      || runtimeState.loopCloseStatus != 0
      || runtimeState.cacheEntries != 0U
      || runtimeState.reaperRunning) {
    throw std::runtime_error("Runtime cache 到期后未完成 loop/handle 关闭");
  }
}
