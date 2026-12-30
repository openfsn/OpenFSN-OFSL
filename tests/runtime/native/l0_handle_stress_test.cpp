// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave1c-security-baseline-and-fixes
// L0 GenerationalHandleTable >=100 万次跨槽位复用+多线程并发压测，以及 Windows 保留设备名全变体覆盖测试。

#include "../../../cpp/runtime/ofsn_l0_security.hpp"

#include <atomic>
#include <cassert>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <mutex>
#include <thread>
#include <vector>

namespace {

using ofsl::runtime::l0::GenerationalHandleTable;
using ofsl::runtime::l0::HandleLimitProfile;
using ofsl::runtime::l0::is_windows_reserved_device_name;
using ofsl::runtime::l0::resolveHandleLimit;

struct StressPayload final {
  std::uint64_t serial = 0;
  std::uint64_t magic = 0xCAFEBABE12345678ULL;
};

void testWindowsReservedDeviceNames() {
  const char* const reserved[] = {
      "CON", "con", "Con", "PRN", "prn", "AUX", "aux", "NUL", "nul",
      "COM1", "com1", "COM9", "LPT1", "lpt5", "LPT9",
      "CON.txt", "nul.tar.gz", "LPT1.log", "com3.bin",
      "CON.", "CON ", "CON .txt", "aux.. ", "prn   .doc",
  };
  for (const char* name : reserved) {
    assert(is_windows_reserved_device_name(name, std::strlen(name)));
  }

  const char* const allowed[] = {
      "", "CONSOLE", "COM0", "LPT0", "COM10", "LPT10",
      "A.CON", "my_nul.txt", "file.prn", ".", "   ", "...",
  };
  for (const char* name : allowed) {
    assert(!is_windows_reserved_device_name(name, std::strlen(name)));
  }
  assert(!is_windows_reserved_device_name(nullptr, 0));
  assert(!is_windows_reserved_device_name(nullptr, 3));
}

void testSlotRetirementPreventsAba() {
  GenerationalHandleTable<StressPayload, 16U> table(1U, 3U);
  const std::uint64_t h1 = table.allocate(StressPayload{1U});
  const std::uint64_t h2 = table.allocate(StressPayload{2U});
  assert(h1 != 0U);
  assert(h2 == 0U);  // 单槽位容量上限
  assert(table.release(h1));
  assert(!table.release(h1));
  assert(table.borrow(h1) == nullptr);

  const std::uint64_t h3 = table.allocate(StressPayload{3U});
  assert(h3 != 0U);
  assert(h3 != h1);
  assert(table.borrow(h1) == nullptr);  // 代次已递增，旧句柄防 ABA
  assert(table.release(h3));

  const std::uint64_t h4 = table.allocate(StressPayload{4U});
  assert(h4 != 0U);
  assert(h4 != h1 && h4 != h3);
  assert(table.release(h4));

  // 第 3 代释放后槽位永久退役，不可再分配，彻底杜绝代次绕回 ABA
  assert(table.retiredCount() == 1U);
  assert(table.isSlotRetired(0U));
  assert(table.allocate(StressPayload{5U}) == 0U);
}

void testSingleThreadOneMillionReuses() {
  GenerationalHandleTable<StressPayload, 16U> table(
      resolveHandleLimit(HandleLimitProfile::OsIoDefault),
      GenerationalHandleTable<StressPayload, 16U>::maxPlatformPointerGeneration());

  constexpr std::uint64_t kIterations = 1'100'000ULL;
  constexpr std::size_t kBatch = 64U;
  std::vector<std::uint64_t> active(kBatch, 0U);
  std::vector<std::uint64_t> stale;
  stale.reserve(kBatch);

  std::uint64_t ops = 0U;
  while (ops < kIterations) {
    stale.clear();
    for (std::size_t i = 0U; i < kBatch; ++i) {
      const std::uint64_t h = table.allocate(StressPayload{ops + i + 1U});
      assert(h != 0U);
      auto* ptr = table.borrow(h);
      assert(ptr != nullptr && ptr->magic == 0xCAFEBABE12345678ULL && ptr->serial == ops + i + 1U);
      active[i] = h;
    }
    for (std::size_t i = 0U; i < kBatch; ++i) {
      assert(table.release(active[i]));
      assert(table.borrow(active[i]) == nullptr);
      stale.push_back(active[i]);
    }
    // 验证释放后立即重新分配同批槽位时，上一代旧句柄全部无法通过校验
    for (std::size_t i = 0U; i < kBatch; ++i) {
      const std::uint64_t nextH = table.allocate(StressPayload{ops + kBatch + i + 1U});
      assert(nextH != 0U);
      assert(nextH != stale[i]);
      assert(table.borrow(stale[i]) == nullptr);
      assert(table.release(nextH));
    }
    ops += kBatch * 2U;
  }
  assert(table.activeCount() == 0U);
  assert(table.retiredCount() == 0U);
}

void testMultiThreadContention() {
  constexpr std::size_t kWorkers = 8U;
  constexpr std::size_t kOpsPerWorker = 150'000U;  // 总计 1,200,000 次跨线程句柄操作
  std::mutex tableMutex;
  GenerationalHandleTable<StressPayload, 16U> table(
      resolveHandleLimit(HandleLimitProfile::LightweightDefault),
      GenerationalHandleTable<StressPayload, 16U>::maxPlatformPointerGeneration());

  std::atomic<std::uint64_t> serialGen{1U};
  std::atomic<std::uint64_t> completed{0U};

  std::vector<std::thread> threads;
  threads.reserve(kWorkers);
  for (std::size_t t = 0U; t < kWorkers; ++t) {
    threads.emplace_back([&]() {
      std::uint64_t previousStale = 0U;
      for (std::size_t i = 0U; i < kOpsPerWorker; ++i) {
        const std::uint64_t mySerial = serialGen.fetch_add(1U, std::memory_order_relaxed);
        std::uint64_t handle = 0U;
        {
          std::lock_guard<std::mutex> lock(tableMutex);
          if (previousStale != 0U) {
            assert(table.borrow(previousStale) == nullptr);
            assert(!table.release(previousStale));
          }
          handle = table.allocate(StressPayload{mySerial});
          assert(handle != 0U);
          auto* borrowed = table.borrow(handle);
          assert(borrowed != nullptr && borrowed->serial == mySerial && borrowed->magic == 0xCAFEBABE12345678ULL);
        }
        {
          std::lock_guard<std::mutex> lock(tableMutex);
          auto* borrowed = table.borrow(handle);
          assert(borrowed != nullptr && borrowed->serial == mySerial);
          assert(table.release(handle));
          assert(table.borrow(handle) == nullptr);
        }
        previousStale = handle;
        completed.fetch_add(1U, std::memory_order_relaxed);
      }
    });
  }
  for (auto& th : threads) th.join();
  assert(completed.load() == kWorkers * kOpsPerWorker);
  assert(table.activeCount() == 0U);
}

}  // namespace

int main() {
  testWindowsReservedDeviceNames();
  testSlotRetirementPreventsAba();
  testSingleThreadOneMillionReuses();
  testMultiThreadContention();
  std::printf("l0_handle_stress_test PASS (>=1.1M single-thread + 1.2M multi-thread 0 UAF / 0 ABA)\n");
  return 0;
}
