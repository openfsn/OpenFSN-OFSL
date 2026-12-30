#include <atomic>
#include <cstdint>
#include <cstring>
#include <limits>
#include <new>
#include <stdexcept>
#include <string>
#include <thread>
#include <vector>

#include "cpp/runtime/ofsn_alloc.h"
#include "cpp/runtime/ofsn_async_executor.hpp"
#include "cpp/runtime/ofsn_clock_provider.h"
#include "cpp/runtime/ofsn_context.h"
#include "cpp/runtime/ofsn_debug_internal.hpp"
#include "cpp/runtime/ofsn_exception_status.h"
#include "cpp/runtime/ofsn_internal_sha256.hpp"
#include "cpp/runtime/ofsn_l0_security.hpp"
#include "cpp/runtime/ofsn_runtime_debug.h"

using OfsnLogSink = void (*)(std::int32_t level, const char* message, std::uint64_t messageLength, void* userdata);

extern "C" {
void ofsn_log_set_sink(OfsnLogSink sink, void* userdata);
void ofsn_log_emit(std::int32_t level, const char* message, std::uint64_t messageLength);
}

namespace {

struct Checks final {
  int failures = 0;

  void expect(const bool value) {
    if (!value) ++failures;
  }
};

struct Capture final {
  std::atomic<int> calls{0};
  std::atomic<bool> matches{true};
  const std::string* expected = nullptr;
  std::int32_t level = 0;
};

void capture(std::int32_t level, const char* message, std::uint64_t messageLength, void* userdata) {
  auto& state = *static_cast<Capture*>(userdata);
  const bool matches = state.expected != nullptr
      && level == state.level
      && messageLength == state.expected->size()
      && std::memcmp(message, state.expected->data(), state.expected->size()) == 0;
  if (!matches) state.matches.store(false);
  state.calls.fetch_add(1);
}

struct ReentrantCapture final {
  std::atomic<int> calls{0};
};

void reentrantCapture(std::int32_t, const char*, std::uint64_t, void* userdata) {
  auto& state = *static_cast<ReentrantCapture*>(userdata);
  state.calls.fetch_add(1);
  ofsn_log_emit(2, "nested", 6);
}

struct ReplacingCapture final {
  std::atomic<int> calls{0};
};

void replacingCapture(std::int32_t, const char*, std::uint64_t, void* userdata) {
  auto& state = *static_cast<ReplacingCapture*>(userdata);
  state.calls.fetch_add(1);
  ofsn_log_set_sink(nullptr, nullptr);
}

void throwingCapture(std::int32_t, const char*, std::uint64_t, void*) {
  throw 1;
}

void verifyAllocator(Checks& checks) {
  checks.expect(ofsn_malloc(0) == nullptr);
  checks.expect(ofsn_calloc(0, 1) == nullptr);
  checks.expect(ofsn_calloc(1, 0) == nullptr);
  checks.expect(ofsn_calloc(std::numeric_limits<std::uint64_t>::max(), 2) == nullptr);
  ofsn_free(nullptr);

  auto* zeroed = static_cast<std::uint8_t*>(ofsn_calloc(8, 2));
  checks.expect(zeroed != nullptr);
  if (zeroed != nullptr) {
    for (std::size_t index = 0; index < 16; ++index) checks.expect(zeroed[index] == 0);
  }
  ofsn_free(zeroed);
  ofsn_free(zeroed);

  auto* bytes = static_cast<std::uint8_t*>(ofsn_malloc(8));
  checks.expect(bytes != nullptr);
  if (bytes != nullptr) {
    for (std::size_t index = 0; index < 8; ++index) bytes[index] = static_cast<std::uint8_t>(index + 1);
    void* failed = ofsn_realloc(bytes, std::numeric_limits<std::uint64_t>::max());
    checks.expect(failed == nullptr);
    auto* resized = static_cast<std::uint8_t*>(ofsn_realloc(bytes, 32));
    checks.expect(resized != nullptr);
    if (resized != nullptr) {
      for (std::size_t index = 0; index < 8; ++index) checks.expect(resized[index] == index + 1);
    }
    ofsn_free(resized);
  }

  auto* recreated = static_cast<std::uint8_t*>(ofsn_realloc(nullptr, 4));
  checks.expect(recreated != nullptr);
  ofsn_free(recreated);
  ofsn_free(reinterpret_cast<void*>(static_cast<std::uintptr_t>(1)));
  checks.expect(ofsn_realloc(reinterpret_cast<void*>(static_cast<std::uintptr_t>(1)), 4) == nullptr);

  // FIX-04：栈上宿主指针与超限单次分配（OFSN_LIMIT_ALLOC_SINGLE_MAX_BYTES_HARD_MAX + 1）必须安全拒绝。
  std::uint8_t hostStackBuffer[16]{};
  ofsn_free(hostStackBuffer);
  checks.expect(ofsn_realloc(hostStackBuffer, 32) == nullptr);
  checks.expect(ofsn_malloc(OFSN_LIMIT_ALLOC_SINGLE_MAX_BYTES_HARD_MAX + 1ULL) == nullptr);
  checks.expect(ofsn_calloc(2ULL, (OFSN_LIMIT_ALLOC_SINGLE_MAX_BYTES_HARD_MAX / 2ULL) + 1ULL) == nullptr);

  // FIX-04：触发 O(1) 槽表多次 2 倍扩容与 Tombstone 复用、realloc 地址迁移后追踪一致性。
  std::vector<void*> tracked;
  tracked.reserve(200);
  for (std::size_t i = 0; i < 200; ++i) {
    void* p = ofsn_malloc(16U + (i % 32U));
    checks.expect(p != nullptr);
    tracked.push_back(p);
  }
  for (std::size_t i = 0; i < tracked.size(); i += 2) {
    ofsn_free(tracked[i]);
    ofsn_free(tracked[i]);  // double-free 必须安全忽略
    tracked[i] = nullptr;
  }
  for (std::size_t i = 1; i < tracked.size(); i += 2) {
    void* grown = ofsn_realloc(tracked[i], 4096U);
    checks.expect(grown != nullptr);
    tracked[i] = grown;
  }
  for (std::size_t i = 0; i < 64; ++i) {
    void* reused = ofsn_malloc(24U);
    checks.expect(reused != nullptr);
    ofsn_free(reused);
  }
  for (void* p : tracked) {
    ofsn_free(p);
  }
}

void verifyL0SecurityAndSha256(Checks& checks) {
  namespace l0 = ofsl::runtime::l0;
  std::uint64_t u64 = 0U;
  checks.expect(l0::checked_add_u64(10U, 20U, &u64) && u64 == 30U);
  checks.expect(!l0::checked_add_u64((std::numeric_limits<std::uint64_t>::max)(), 1U, &u64));
  checks.expect(l0::checked_sub_u64(20U, 5U, &u64) && u64 == 15U);
  checks.expect(!l0::checked_sub_u64(5U, 6U, &u64));
  checks.expect(l0::checked_mul_u64(0U, (std::numeric_limits<std::uint64_t>::max)(), &u64) && u64 == 0U);
  checks.expect(!l0::checked_mul_u64((std::numeric_limits<std::uint64_t>::max)(), 2U, &u64));
  std::size_t sz = 0U;
  checks.expect(l0::checked_mul_size(64U, 128U, &sz) && sz == 8192U);
  checks.expect(!l0::checked_mul_size((std::numeric_limits<std::size_t>::max)(), 2U, &sz));

  const char left[4] = {'a', 'b', 'c', 'd'};
  const char rightSame[4] = {'a', 'b', 'c', 'd'};
  const char rightDiff[4] = {'a', 'b', 'c', 'e'};
  checks.expect(l0::ct_equal(left, rightSame, 4U));
  checks.expect(!l0::ct_equal(left, rightDiff, 4U));
  checks.expect(l0::ct_equal(nullptr, nullptr, 0U));
  checks.expect(!l0::ct_equal(left, nullptr, 4U));

  std::uint8_t secretBuf[16]{};
  for (std::size_t i = 0; i < sizeof(secretBuf); ++i) secretBuf[i] = static_cast<std::uint8_t>(i + 1U);
  l0::secure_zero(secretBuf, sizeof(secretBuf));
  for (std::size_t i = 0; i < sizeof(secretBuf); ++i) checks.expect(secretBuf[i] == 0U);

  // 分层代际句柄表：验证 0 非法、UAF/ABA 防护与代次耗尽槽位永久退役。
  l0::GenerationalHandleTable<int, 16> table(2U, 3U);
  checks.expect(table.borrow(0U) == nullptr);
  checks.expect(!table.release(0U));
  const std::uint64_t h1 = table.allocate(101);
  checks.expect(h1 != 0U && (h1 & 0xFFFFU) == 1U && (h1 >> 16U) == 1U);
  checks.expect(table.borrow(h1) != nullptr && *table.borrow(h1) == 101);
  checks.expect(table.release(h1));
  checks.expect(table.borrow(h1) == nullptr);
  checks.expect(!table.release(h1));  // double-free 拒绝

  const std::uint64_t h2 = table.allocate(202);
  checks.expect((h2 & 0xFFFFU) == 1U && (h2 >> 16U) == 2U);
  checks.expect(table.borrow(h1) == nullptr);  // 旧代次拒绝（ABA 防护）
  checks.expect(table.release(h2));

  const std::uint64_t h3 = table.allocate(303);
  checks.expect((h3 & 0xFFFFU) == 1U && (h3 >> 16U) == 3U);
  checks.expect(table.release(h3));  // 达到 maxGeneration=3，槽 0 永久退役
  checks.expect(table.isSlotRetired(0U));
  checks.expect(table.retiredCount() == 1U);

  const std::uint64_t hSlot1 = table.allocate(404);
  checks.expect((hSlot1 & 0xFFFFU) == 2U && (hSlot1 >> 16U) == 1U);
  checks.expect(table.allocate(505) == 0U);  // 槽 0 退役且槽 1 占用，已满返回 0
  checks.expect(table.release(hSlot1));

  // FIPS 180-4 SHA-256 标准向量验证（含空串、单块、多块与增量 update）。
  char hex[65]{};
  {
    ofsl::runtime::InternalSha256 sha;
    sha.finalHex(hex);
    checks.expect(std::strcmp(hex, "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855") == 0);
  }
  {
    ofsl::runtime::InternalSha256 sha;
    const char* msg = "abc";
    sha.update(reinterpret_cast<const std::uint8_t*>(msg), 3U);
    sha.finalHex(hex);
    checks.expect(std::strcmp(hex, "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad") == 0);
  }
  {
    ofsl::runtime::InternalSha256 sha;
    const char* msg = "abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq";
    for (std::size_t i = 0; i < std::strlen(msg); ++i) {
      sha.update(reinterpret_cast<const std::uint8_t*>(msg + i), 1U);
    }
    sha.finalHex(hex);
    checks.expect(std::strcmp(hex, "248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1") == 0);
  }

  // FIX-06：ofsn_context 代际句柄表 UAF/ABA 与伪造指针安全拒绝（绝不解引用外部裸指针）。
  const char* permsJson = "[\"storage.read\"]";
  ofsn_context_t* ctx1 = nullptr;
  checks.expect(ofsn_context_create_from_json(
      reinterpret_cast<const std::uint8_t*>(permsJson), std::strlen(permsJson), &ctx1) == OFSN_OK);
  checks.expect(ctx1 != nullptr);
  std::int32_t allowed = -1;
  checks.expect(ofsn_context_has_permission(ctx1, "storage.read", 12U, &allowed) == OFSN_OK && allowed == 1);
  checks.expect(ofsn_context_destroy(ctx1) == OFSN_OK);
  checks.expect(ofsn_context_destroy(ctx1) == OFSN_ERR_PERMISSION_DENIED);
  checks.expect(ofsn_context_has_permission(ctx1, "storage.read", 12U, &allowed) == OFSN_ERR_PERMISSION_DENIED);

  ofsn_context_t* ctx2 = nullptr;
  checks.expect(ofsn_context_create_from_json(
      reinterpret_cast<const std::uint8_t*>(permsJson), std::strlen(permsJson), &ctx2) == OFSN_OK);
  checks.expect(ctx2 != nullptr && ctx2 != ctx1);  // 新代次绝不与已释放句柄碰撞
  checks.expect(ofsn_context_has_permission(ctx1, "storage.read", 12U, &allowed) == OFSN_ERR_PERMISSION_DENIED);
  checks.expect(ofsn_context_has_permission(ctx2, "storage.read", 12U, &allowed) == OFSN_OK && allowed == 1);
  checks.expect(ofsn_context_destroy(ctx2) == OFSN_OK);

  std::uint8_t fakeContextBuf[64]{};
  auto* forgedPtr = reinterpret_cast<ofsn_context_t*>(fakeContextBuf);
  checks.expect(ofsn_context_has_permission(forgedPtr, "storage.read", 12U, &allowed) == OFSN_ERR_PERMISSION_DENIED);
  checks.expect(ofsn_context_destroy(forgedPtr) == OFSN_ERR_PERMISSION_DENIED);
}

void verifyAllocatorConcurrency(Checks& checks) {
  std::atomic<int> successful{0};
  std::vector<std::thread> workers;
  for (int worker = 0; worker < 4; ++worker) {
    workers.emplace_back([&successful]() {
      for (int iteration = 0; iteration < 32; ++iteration) {
        void* pointer = ofsn_malloc(16);
        if (pointer == nullptr) continue;
        pointer = ofsn_realloc(pointer, 24);
        if (pointer == nullptr) continue;
        ofsn_free(pointer);
        successful.fetch_add(1);
      }
    });
  }
  for (auto& worker : workers) worker.join();
  checks.expect(successful.load() == 128);
}

void verifyLogSink(Checks& checks, const std::string& record) {
  Capture captureState{.expected = &record, .level = 2};
  ofsn_log_set_sink(nullptr, nullptr);
  ofsn_log_emit(2, record.data(), record.size());
  checks.expect(captureState.calls.load() == 0);

  ofsn_log_set_sink(capture, &captureState);
  ofsn_log_emit(2, nullptr, 1);
  checks.expect(captureState.calls.load() == 0);
  ofsn_log_emit(2, record.data(), record.size());
  checks.expect(captureState.calls.load() == 1 && captureState.matches.load());

  const std::string empty;
  captureState.expected = &empty;
  captureState.level = 3;
  captureState.calls.store(0);
  captureState.matches.store(true);
  ofsn_log_emit(3, nullptr, 0);
  checks.expect(captureState.calls.load() == 1 && captureState.matches.load());

  ReentrantCapture reentrant;
  ofsn_log_set_sink(reentrantCapture, &reentrant);
  ofsn_log_emit(2, "outer", 5);
  checks.expect(reentrant.calls.load() == 1);

  ReplacingCapture replacing;
  ofsn_log_set_sink(replacingCapture, &replacing);
  ofsn_log_emit(2, "replace", 7);
  ofsn_log_emit(2, "detached", 8);
  checks.expect(replacing.calls.load() == 1);

  ofsn_log_set_sink(throwingCapture, nullptr);
  ofsn_log_emit(2, "failure", 7);

  const std::string concurrent = "concurrent";
  Capture concurrentState{.expected = &concurrent, .level = 1};
  ofsn_log_set_sink(capture, &concurrentState);
  std::vector<std::thread> workers;
  for (int worker = 0; worker < 4; ++worker) {
    workers.emplace_back([&concurrent]() {
      for (int iteration = 0; iteration < 32; ++iteration) {
        ofsn_log_emit(1, concurrent.data(), concurrent.size());
      }
    });
  }
  for (auto& worker : workers) worker.join();
  checks.expect(concurrentState.calls.load() == 128 && concurrentState.matches.load());
  ofsn_log_set_sink(nullptr, nullptr);
}

void verifyClockMapper(Checks& checks) {
  std::int64_t seconds = 0;
  std::int32_t nanoseconds = -1;
  checks.expect(ofsn_pal_clock_get_time(1, &seconds, &nanoseconds) == OFSN_OK);
  checks.expect(nanoseconds >= 0 && nanoseconds < 1'000'000'000);
  checks.expect(ofsn_pal_clock_get_time(2, &seconds, &nanoseconds) == OFSN_OK);
  checks.expect(nanoseconds >= 0 && nanoseconds < 1'000'000'000);
  checks.expect(ofsn_pal_clock_get_time(0, &seconds, &nanoseconds) == OFSN_ERR_INVALID_ARG);
  checks.expect(ofsn_pal_clock_get_time(1, nullptr, &nanoseconds) == OFSN_ERR_NULL_PTR);
  checks.expect(ofsl::runtime::invokeWithExceptionStatus([] {}) == OFSN_OK);
  checks.expect(ofsl::runtime::invokeWithExceptionStatus([] { throw std::bad_alloc(); }) == OFSN_ERR_RESOURCE_EXHAUSTED);
  checks.expect(ofsl::runtime::invokeWithExceptionStatus([] { throw std::runtime_error("fixture"); }) == OFSN_ERR_INTERNAL);
}

std::string readFaultsSnapshot(Checks& checks) {
  std::uint64_t required = 0;
  checks.expect(ofsn_debug_read_faults(nullptr, 0, &required) == OFSN_OK);
  checks.expect(required > 0);
  std::vector<std::uint8_t> buffer(static_cast<std::size_t>(required));
  if (!buffer.empty()) {
    std::uint64_t smallLen = 0;
    if (required > 1) {
      checks.expect(ofsn_debug_read_faults(buffer.data(), 1, &smallLen) == OFSN_ERR_BUFFER_TOO_SMALL);
      checks.expect(smallLen == required);
    }
    std::uint64_t actual = 0;
    checks.expect(ofsn_debug_read_faults(buffer.data(), buffer.size(), &actual) == OFSN_OK);
    checks.expect(actual == required);
  }
  return std::string(reinterpret_cast<const char*>(buffer.data()), buffer.size());
}

void verifyDebugBusAndO1(Checks& checks, const std::string& record) {
  // 默认状态：诊断总线 PROD_SILENT，Console 标准输出 Provider 默认启用。
  ofsn_debug_config_t initial{};
  checks.expect(ofsn_debug_get_config(&initial) == OFSN_OK);
  checks.expect(initial.mode == OFSN_DEBUG_MODE_PROD_SILENT);
  checks.expect(initial.console_stdout_enabled == 1);

  // 配置校验：非法结构体尺寸、模式、标志必须拒绝。
  checks.expect(ofsn_debug_configure(nullptr) == OFSN_ERR_NULL_PTR);
  ofsn_debug_config_t invalid = initial;
  invalid.struct_size = 1;
  checks.expect(ofsn_debug_configure(&invalid) == OFSN_ERR_INVALID_ARG);
  invalid = initial;
  invalid.mode = 99;
  checks.expect(ofsn_debug_configure(&invalid) == OFSN_ERR_INVALID_ARG);
  invalid = initial;
  invalid.flags = 0x80000000U;
  checks.expect(ofsn_debug_configure(&invalid) == OFSN_ERR_INVALID_ARG);

  // ofsn_debug_set_sink 与 ofsn_log_emit 互通，锁外回调且可重入。
  Capture bridgeCapture{.expected = &record, .level = 2};
  checks.expect(ofsn_debug_set_sink(capture, &bridgeCapture) == OFSN_OK);
  checks.expect(ofsn_debug_emit(2, record.data(), record.size()) == OFSN_OK);
  ofsn_log_emit(2, record.data(), record.size());
  checks.expect(bridgeCapture.calls.load() == 2 && bridgeCapture.matches.load());
  checks.expect(ofsn_debug_set_sink(nullptr, nullptr) == OFSN_OK);

  // O1 全 3 入口自动捕获异常详情与位置。
  checks.expect(ofsl::runtime::invokeWithExceptionStatus(
      [] { throw std::invalid_argument("o1-invalid-arg"); }) == OFSN_ERR_INVALID_ARG);
  checks.expect(ofsl::runtime::invokeWithBadAllocStatus(
      [] { throw std::bad_alloc(); }, OFSN_ERR_BUSY) == OFSN_ERR_BUSY);
  checks.expect(ofsl::runtime::statusFromException(
      std::make_exception_ptr(std::runtime_error("o1-status-from-exception"))) == OFSN_ERR_INTERNAL);
  checks.expect(ofsl::runtime::statusFromException(nullptr) == OFSN_ERR_INTERNAL);

  ofsn_debug_assert(1, "should_not_record", __FILE__, static_cast<std::uint32_t>(__LINE__), "verifyDebugBusAndO1");
  ofsn_debug_assert(0, "o1_assert_expr", __FILE__, static_cast<std::uint32_t>(__LINE__), "verifyDebugBusAndO1");

  const std::string snapshot = readFaultsSnapshot(checks);
  checks.expect(snapshot.find("\"mode\":0") != std::string::npos);
  checks.expect(snapshot.find("\"consoleStdoutEnabled\":true") != std::string::npos);
  checks.expect(snapshot.find("\"capacity\":64") != std::string::npos);
  checks.expect(snapshot.find("o1-invalid-arg") != std::string::npos);
  checks.expect(snapshot.find("o1-status-from-exception") != std::string::npos);
  checks.expect(snapshot.find("o1_assert_expr") != std::string::npos);
  checks.expect(snapshot.find("should_not_record") == std::string::npos);

  // 64 槽环满溢出丢弃最旧槽位但保持容量上限 64。
  for (int i = 0; i < 70; ++i) {
    ofsn_debug_record_fault(OFSN_ERR_INTERNAL, OFSN_DEBUG_LEVEL_ERROR, OFSN_DEBUG_FAULT_RUNTIME,
        "ring-overflow", "batch_d.cpp", static_cast<std::uint32_t>(i + 1), "verifyDebugBusAndO1");
  }
  const std::string overflowSnapshot = readFaultsSnapshot(checks);
  checks.expect(overflowSnapshot.find("\"count\":64") != std::string::npos);
  checks.expect(overflowSnapshot.find("\"dropped\":") != std::string::npos);
  checks.expect(overflowSnapshot.find("\"dropped\":0") == std::string::npos);

  // 无 libuv 定义时 ofsn_async_executor 扩展接口优雅返回 OFSN_ERR_NOT_SUPPORTED。
  checks.expect(!ofsl::runtime::isAsyncExecutorLoopThread());
  checks.expect(ofsl::runtime::runOnAsyncExecutorLoop([](void*, void*) noexcept {}, nullptr) == OFSN_ERR_NOT_SUPPORTED);
  checks.expect(ofsl::runtime::dispatchToAsyncExecutorLoop([](void*, void*) noexcept {}, nullptr) == OFSN_ERR_NOT_SUPPORTED);
  std::uint64_t ticket = 99;
  checks.expect(ofsl::runtime::beginCloseHandleOnAsyncExecutorLoop(nullptr, nullptr, nullptr, &ticket) == OFSN_ERR_NOT_SUPPORTED);
  checks.expect(ticket == 0);
  checks.expect(ofsl::runtime::waitForAsyncExecutorClose(1) == OFSN_ERR_NOT_SUPPORTED);
  checks.expect(ofsl::runtime::closeHandleOnAsyncExecutorLoop(nullptr, nullptr, nullptr) == OFSN_ERR_NOT_SUPPORTED);
}

}  // namespace

int main(int argc, char** argv) {
  if (argc != 2) return 2;
  Checks checks;
  const std::string record = argv[1];
  verifyAllocator(checks);
  verifyAllocatorConcurrency(checks);
  verifyL0SecurityAndSha256(checks);
  verifyLogSink(checks, record);
  verifyClockMapper(checks);
  verifyDebugBusAndO1(checks, record);
  return checks.failures == 0 ? 0 : 1;
}
