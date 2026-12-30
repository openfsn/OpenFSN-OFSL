#pragma once

#include <chrono>
#include <atomic>
#include <new>
#include <thread>

// 专用 Native 测试进程中，仅在当前线程的单次 operation 分配处等待。
struct AbiEntryAllocationGate final {
  inline static thread_local AbiEntryAllocationGate* active = nullptr;
  void* pointer = nullptr;
  std::atomic<bool> hit{false};
  bool waitCompleted = false;
  std::chrono::milliseconds waitFor{110};
  std::chrono::steady_clock::time_point resumed{};
};

void* operator new(std::size_t size, const std::nothrow_t&) noexcept {
  try {
    void* pointer = ::operator new(size);
    if (auto* gate = AbiEntryAllocationGate::active) {
      AbiEntryAllocationGate::active = nullptr;
      gate->pointer = pointer;
      gate->hit = true;
      const auto started = std::chrono::steady_clock::now();
      std::this_thread::sleep_for(gate->waitFor);
      gate->resumed = std::chrono::steady_clock::now();
      gate->waitCompleted = gate->resumed - started >= gate->waitFor;
    }
    return pointer;
  } catch (...) { return nullptr; }
}

// 通用 database 异步操作轮询等待辅助函数（适配 Native libuv 真正 PENDING 非阻塞）。
template <typename Operation, typename Poll>
ofsn_status_t waitDatabaseOperation(Operation* operation, Poll poll,
    ofsn_database_operation_state_t* outState = nullptr) {
  auto state = OFSN_DATABASE_OPERATION_PENDING;
  if (!operation) {
    if (outState) *outState = state;
    return OFSN_ERR_INTERNAL;
  }
  const auto spinUntil = std::chrono::steady_clock::now() + std::chrono::milliseconds(2);
  for (;;) {
    const auto status = poll(operation, &state);
    if (status != OFSN_OK || state != OFSN_DATABASE_OPERATION_PENDING) {
      if (outState) *outState = state;
      return status;
    }
    if (std::chrono::steady_clock::now() < spinUntil) std::this_thread::yield();
    else std::this_thread::sleep_for(std::chrono::milliseconds(1));
  }
}

// 验证失败 operation 保留原始业务错误，且 take 不写入输出。
template <typename Operation, typename Start, typename Poll, typename Take, typename Destroy>
std::string observeAbiEntryFailure(Start start, Poll poll, Take take, Destroy destroy) {
  Operation* operation = nullptr;
  AbiEntryAllocationGate gate;
  AbiEntryAllocationGate::active = &gate;
  const auto entry = start(&operation);
  AbiEntryAllocationGate::active = nullptr;
  const bool target = gate.pointer && gate.pointer == operation;
  auto state = OFSN_DATABASE_OPERATION_PENDING;
  const auto polled = operation ? waitDatabaseOperation(operation, poll, &state) : OFSN_ERR_INTERNAL;
  std::array<std::uint8_t, 128> bytes;
  bytes.fill(0xA5);
  constexpr std::uint64_t sentinel = 0xFEDCBA9876543210ULL;
  auto length = sentinel;
  const auto taken = operation ? take(operation, bytes.data(), bytes.size(), &length) : OFSN_ERR_INTERNAL;
  const bool untouched = std::all_of(bytes.begin(), bytes.end(), [](std::uint8_t b) { return b == 0xA5; });
  const auto destroyed = operation ? destroy(operation) : OFSN_ERR_INTERNAL;
  const auto boolean = [](bool value) { return value ? "true" : "false"; };
  return std::string("{\"gateHit\":") + boolean(gate.hit) + ",\"targetAllocation\":" + boolean(target)
      + ",\"waitCompleted\":" + boolean(gate.waitCompleted) + ",\"entryStatus\":" + std::to_string(entry)
      + ",\"pollStatus\":" + std::to_string(polled) + ",\"failedState\":"
      + boolean(state == OFSN_DATABASE_OPERATION_FAILED) + ",\"takeStatus\":" + std::to_string(taken)
      + ",\"outputUntouched\":" + boolean(untouched) + ",\"lengthUntouched\":" + boolean(length == sentinel)
      + ",\"destroyStatus\":" + std::to_string(destroyed) + '}';
}
