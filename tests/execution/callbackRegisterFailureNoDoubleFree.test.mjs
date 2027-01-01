// @aiep ofsl-tooling-plan-0052-v3-header-only-cpp-sdk-api-v2-and-native-closure#feature/header-only-zero-stl-cpp-sdk
// 验证 execution::Callback::register_ 在正常调用、owner_cleanup 排空期间与句柄槽满失败路径下的 C ABI 所有权契约，
// 确保无 Double-Free UB、lambda 析构精确为 1 次、失败时用户 release 不触发且 P6 ofsn_alloc == ofsn_free（零泄漏）。
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';

import { resolveOfslOutputLayout } from '../../scripts/lib/ofsl-output-layout.mjs';
import { resolveNativeTools } from '../../scripts/native/resolve-native-tools.mjs';
import { captureVcvarsEnvironment } from '../../scripts/native/run-with-vcvars.mjs';
import { runReleaseProcess } from '../../scripts/release/lib/release-utils.mjs';
import { cleanupRepoTempDir, mkRepoTempDir } from '../framework/temp-root.mjs';

const repoRoot = resolve(import.meta.dirname, '../..');
let cachedMsvcEnv = null;

function resolveExecutionTargetSources() {
  const target = process.platform === 'win32' ? 'windows-x64' : 'linux-x64';
  const layout = resolveOfslOutputLayout({ sourceRoot: repoRoot, outputTarget: target });
  const genRoot = layout.paths.generated;
  const sdkDir = resolve(genRoot, 'cpp_sdk/execution');
  const capiCpp = resolve(genRoot, 'cpp/execution/execution_c_api.cpp');
  const anchorCpp = resolve(repoRoot, 'cpp/core/execution/execution_generated_core_anchor.cpp');
  const coreCpp = resolve(repoRoot, 'cpp/core/execution/execution_core.cpp');
  const runtimeCpp = resolve(repoRoot, 'cpp/runtime/ofsn_runtime.cpp');
  const debugCpp = resolve(repoRoot, 'cpp/runtime/ofsn_debug.cpp');
  const cancelIdCpp = resolve(repoRoot, 'cpp/runtime/ofsn_cancel_id_registry.cpp');
  for (const required of [
    resolve(sdkDir, 'Execution.hpp'),
    resolve(sdkDir, 'owners/Callback.hpp'),
    capiCpp,
    anchorCpp,
    coreCpp,
    runtimeCpp,
    debugCpp,
    cancelIdCpp,
  ]) {
    assert.ok(existsSync(required), `缺少执行链路输入文件：${required}`);
  }
  return { sdkDir, capiCpp, anchorCpp, coreCpp, runtimeCpp, debugCpp, cancelIdCpp };
}

function resolvePosixCompiler() {
  for (const candidate of ['clang++', 'g++', 'c++']) {
    const probe = runReleaseProcess(candidate, ['--version'], { windowsHide: true });
    if (!probe.error && probe.status === 0) return candidate;
  }
  throw new Error('未找到可用 C++20 编译器');
}

function compileAndRunDriver(workspace, driverCpp, sources) {
  const includeDirs = [
    sources.sdkDir,
    resolve(repoRoot, 'cpp/runtime'),
    resolve(repoRoot, 'cpp/c_api'),
    resolve(repoRoot, 'cpp/core/execution'),
    resolve(repoRoot, 'cpp/core/ofstd'),
    repoRoot,
  ];
  const objDir = resolve(workspace, 'obj');
  mkdirSync(objDir, { recursive: true });
  const exePath = resolve(workspace, process.platform === 'win32' ? 'callback_no_double_free.exe' : 'callback_no_double_free');

  if (process.platform === 'win32') {
    if (cachedMsvcEnv === null) {
      const tools = resolveNativeTools();
      cachedMsvcEnv = captureVcvarsEnvironment({
        vcvars: tools.vcvars,
        cwd: workspace,
        temporaryDirectory: workspace,
        timeout: 120_000,
      });
    }
    const incFlags = includeDirs.map((dir) => `/I${dir}`);
    const driverObj = resolve(objDir, 'driver.obj');
    const runtimeObj = resolve(objDir, 'ofsn_runtime.obj');
    const runCl = (args, label) => {
      const res = runReleaseProcess('cl.exe', args, { cwd: workspace, env: cachedMsvcEnv, timeout: 120_000, windowsHide: true });
      if (res.error) throw res.error;
      assert.equal(res.status, 0, `${label} 失败：\n${res.stdout}\n${res.stderr}`);
    };
    runCl(['/nologo', '/std:c++20', '/EHs-c-', '/D_HAS_EXCEPTIONS=0', '/utf-8', '/W4', '/WX', '/c', ...incFlags, `/Fo:${driverObj}`, driverCpp], 'Header-Only 消费端 /EHs-c- /W4 /WX 编译');
    runCl(['/nologo', '/std:c++20', '/EHsc', '/utf-8', '/W4', '/c', '/Dofsn_alloc=ofsn_runtime_alloc_real', '/Dofsn_free=ofsn_runtime_free_real', ...incFlags, `/Fo:${runtimeObj}`, sources.runtimeCpp], 'ofsn_runtime.cpp 编译');
    const coreSources = [sources.anchorCpp, sources.coreCpp, sources.capiCpp, sources.debugCpp, sources.cancelIdCpp];
    const coreObjDir = resolve(objDir, 'core');
    mkdirSync(coreObjDir, { recursive: true });
    runCl(['/nologo', '/MP4', '/std:c++20', '/EHsc', '/utf-8', '/W4', '/c', ...incFlags, `/Fo:${coreObjDir}\\`, ...coreSources], 'Core/Runtime TUs 编译');
    const coreObjs = [
      resolve(coreObjDir, 'execution_generated_core_anchor.obj'),
      resolve(coreObjDir, 'execution_core.obj'),
      resolve(coreObjDir, 'execution_c_api.obj'),
      resolve(coreObjDir, 'ofsn_debug.obj'),
      resolve(coreObjDir, 'ofsn_cancel_id_registry.obj'),
    ];
    runCl(['/nologo', driverObj, runtimeObj, ...coreObjs, `/Fe:${exePath}`, '/link', 'bcrypt.lib'], '链接 execution 回归可执行文件');
    const run = runReleaseProcess(exePath, [], { cwd: workspace, env: cachedMsvcEnv, timeout: 60_000, windowsHide: true });
    if (run.error) throw run.error;
    return run;
  }

  const compiler = resolvePosixCompiler();
  const incFlags = includeDirs.flatMap((dir) => ['-I', dir]);
  const driverObj = resolve(objDir, 'driver.o');
  const runtimeObj = resolve(objDir, 'ofsn_runtime.o');
  const runGxx = (args, label) => {
    const res = runReleaseProcess(compiler, args, { cwd: workspace, timeout: 120_000, windowsHide: true });
    if (res.error) throw res.error;
    assert.equal(res.status, 0, `${label} 失败：\n${res.stdout}\n${res.stderr}`);
  };
  runGxx(['-std=c++20', '-fno-exceptions', '-Wall', '-Wextra', '-Werror', '-c', ...incFlags, '-o', driverObj, driverCpp], 'Header-Only 消费端 -fno-exceptions 编译');
  runGxx(['-std=c++20', '-pthread', '-Dofsn_alloc=ofsn_runtime_alloc_real', '-Dofsn_free=ofsn_runtime_free_real', '-c', ...incFlags, '-o', runtimeObj, sources.runtimeCpp], 'ofsn_runtime.cpp 编译');
  const coreObjs = [sources.anchorCpp, sources.coreCpp, sources.capiCpp, sources.debugCpp, sources.cancelIdCpp].map((src, idx) => {
    const obj = resolve(objDir, `core_${idx}.o`);
    runGxx(['-std=c++20', '-pthread', '-c', ...incFlags, '-o', obj, src], `Core/Runtime TU ${idx} 编译`);
    return obj;
  });
  runGxx(['-pthread', driverObj, runtimeObj, ...coreObjs, '-o', exePath], '链接 execution 回归可执行文件');
  const run = runReleaseProcess(exePath, [], { cwd: workspace, timeout: 60_000, windowsHide: true });
  if (run.error) throw run.error;
  return run;
}

function buildDriverCpp() {
  return `// execution::Callback::register_ 失败路径零 Double-Free 与 P6 分配器平衡回归测试（/EHs-c- /W4 /WX）。
#include "Execution.hpp"
#include "ofsn_callback_bridge.hpp"
#include <atomic>
#include <stdio.h>
#include <stdlib.h>
#if defined(_WIN32)
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#else
#include <pthread.h>
#endif

extern "C" {
void* ofsn_runtime_alloc_real(uint64_t size);
void ofsn_runtime_free_real(void* ptr);
}

namespace {

// 零异常 P6 分配追踪器：记录全部活跃指针，精准捕获重复释放与非法释放，同时委托真实 ofsn_runtime.cpp 执行。
struct AllocTracker final {
  static constexpr size_t kCap = 2048U;
  std::atomic_flag lock = ATOMIC_FLAG_INIT;
  void* live[kCap]{};
  size_t liveCount = 0U;
  size_t allocCount = 0U;
  size_t freeCount = 0U;
  size_t doubleOrInvalidFree = 0U;

  void acquire() noexcept { while (lock.test_and_set(std::memory_order_acquire)) {} }
  void release() noexcept { lock.clear(std::memory_order_release); }
  void resetCounts() noexcept { acquire(); allocCount = 0U; freeCount = 0U; doubleOrInvalidFree = 0U; release(); }
} g_tracker;

void* trackedAlloc(uint64_t size) noexcept {
  void* ptr = ofsn_runtime_alloc_real(size);
  if (ptr == nullptr) return nullptr;
  g_tracker.acquire();
  ++g_tracker.allocCount;
  bool stored = false;
  for (size_t i = 0U; i < AllocTracker::kCap; ++i) {
    if (g_tracker.live[i] == nullptr) {
      g_tracker.live[i] = ptr;
      ++g_tracker.liveCount;
      stored = true;
      break;
    }
  }
  g_tracker.release();
  if (!stored) {
    fprintf(stderr, "AllocTracker 容量耗尽\\n");
    abort();
  }
  return ptr;
}

void trackedFree(void* ptr) noexcept {
  if (ptr == nullptr) {
    ofsn_runtime_free_real(nullptr);
    return;
  }
  g_tracker.acquire();
  ++g_tracker.freeCount;
  bool found = false;
  for (size_t i = 0U; i < AllocTracker::kCap; ++i) {
    if (g_tracker.live[i] == ptr) {
      g_tracker.live[i] = nullptr;
      --g_tracker.liveCount;
      found = true;
      break;
    }
  }
  if (!found) {
    ++g_tracker.doubleOrInvalidFree;
    fprintf(stderr, "检测到 double-free 或非法释放 ptr=%p\\n", ptr);
  }
  g_tracker.release();
  ofsn_runtime_free_real(ptr);
}

}  // namespace

extern "C" void* ofsn_alloc(uint64_t size) { return trackedAlloc(size); }
extern "C" void ofsn_free(void* ptr) { trackedFree(ptr); }

#define CHECK(cond) do { if (!(cond)) { fprintf(stderr, "CHECK FAILED L%d: %s\\n", __LINE__, #cond); return 1; } } while (0)

namespace {

using namespace openfsn;
using namespace openfsn::execution;

struct UserCtx final {
  std::atomic<int> invokeCount{0};
  std::atomic<int> releaseCount{0};
};

ofsn_status_t workFnPtr(void* ud, int32_t kind, uint64_t scalar, ByteSpan bytes, WorkResult* out) noexcept {
  if (ud == nullptr || out == nullptr) return OFSN_ERR_NULL_PTR;
  auto* ctx = static_cast<UserCtx*>(ud);
  ctx->invokeCount.fetch_add(1, std::memory_order_relaxed);
  out->kind = kind;
  out->scalarPayload = scalar + 1U;
  out->bytesPayload = Bytes::fromSpan(bytes);
  if (!out->bytesPayload.valid()) return OFSN_ERR_RESOURCE_EXHAUSTED;
  (void)out->bytesPayload.push(9U);
  return OFSN_OK;
}

void userRelease(void* ud) noexcept {
  if (ud != nullptr) static_cast<UserCtx*>(ud)->releaseCount.fetch_add(1, std::memory_order_relaxed);
}

struct TrackedFunctor final {
  int* dtorCount = nullptr;
  std::atomic<int>* callCount = nullptr;
  bool owns = true;

  TrackedFunctor(int* dtor, std::atomic<int>* calls) noexcept : dtorCount(dtor), callCount(calls), owns(true) {}
  TrackedFunctor(const TrackedFunctor& o) noexcept : dtorCount(o.dtorCount), callCount(o.callCount), owns(o.owns) {}
  TrackedFunctor(TrackedFunctor&& o) noexcept : dtorCount(o.dtorCount), callCount(o.callCount), owns(o.owns) { o.owns = false; }
  TrackedFunctor& operator=(const TrackedFunctor&) = delete;
  TrackedFunctor& operator=(TrackedFunctor&&) = delete;
  ~TrackedFunctor() noexcept {
    if (owns && dtorCount != nullptr) ++(*dtorCount);
  }

  WorkResult operator()(int32_t kind, uint64_t scalar, ByteSpan bytes) const noexcept {
    if (callCount != nullptr) callCount->fetch_add(1, std::memory_order_relaxed);
    Bytes copy = Bytes::fromSpan(bytes);
    (void)copy.push(5U);
    return WorkResult{kind + 1, scalar + 2U, detail::mv(copy)};
  }
};

struct CleanupThreadArgs final {
  std::atomic<bool> finished{false};
  ofsn_status_t status = OFSN_ERR_INTERNAL;
};

#if defined(_WIN32)
DWORD WINAPI runCleanupWorker(LPVOID arg) noexcept {
  auto* a = static_cast<CleanupThreadArgs*>(arg);
  a->status = ofsn_execution_owner_cleanup();
  a->finished.store(true, std::memory_order_release);
  return 0;
}
#else
void* runCleanupWorker(void* arg) noexcept {
  auto* a = static_cast<CleanupThreadArgs*>(arg);
  a->status = ofsn_execution_owner_cleanup();
  a->finished.store(true, std::memory_order_release);
  return nullptr;
}
#endif

int testDirectCallbackOwnerDisarm() noexcept {
  UserCtx ctx{};
  {
    using Owner = ofsl::runtime::CallbackOwner<ofsn_execution_work_callback_fn, ofsn_execution_work_callback_release_fn>;
    Owner a(nullptr, userRelease, &ctx);
    a.disarm();
    Owner b(detail::mv(a));
    Owner c(nullptr, userRelease, &ctx);
    c.disarm();
    c = detail::mv(b);
  }
  CHECK(ctx.releaseCount.load() == 0);
  {
    using Owner = ofsl::runtime::CallbackOwner<ofsn_execution_work_callback_fn, ofsn_execution_work_callback_release_fn>;
    Owner a(nullptr, userRelease, &ctx);
    Owner b(detail::mv(a));
  }
  CHECK(ctx.releaseCount.load() == 1);
  return 0;
}

int testNormalRegisterInvokeDispose() noexcept {
  g_tracker.resetCounts();
  UserCtx fnCtx{};
  int lambdaDtor = 0;
  std::atomic<int> lambdaCalls{0};
  {
    auto cbFn = Callback::register_(workFnPtr, &fnCtx, userRelease);
    CHECK(cbFn.ok());
    auto cbLam = Callback::register_(TrackedFunctor(&lambdaDtor, &lambdaCalls));
    CHECK(cbLam.ok());
    auto ex = Executor::create(4U, 0U);
    auto tok = CancellationToken::create();
    CHECK(ex.ok() && tok.ok());

    const uint8_t raw[3] = {1U, 2U, 3U};
    auto t1 = Task::submit(*ex, *cbFn, *tok, 7, 41U, ByteSpan(raw));
    auto t2 = Task::submit(*ex, *cbLam, *tok, 10, 20U, ByteSpan(raw));
    CHECK(t1.ok() && t2.ok());
    auto f1 = Future::create(*t1);
    auto f2 = Future::create(*t2);
    CHECK(f1.ok() && f2.ok());
    CHECK(ex->runOne().value() && ex->runOne().value());

    auto r1 = f1->takeResult();
    auto r2 = f2->takeResult();
    CHECK(r1.ok() && r1->kind == 7 && r1->scalarPayload == 42U && r1->bytesPayload == Bytes({1U, 2U, 3U, 9U}));
    CHECK(r2.ok() && r2->kind == 11 && r2->scalarPayload == 22U && r2->bytesPayload == Bytes({1U, 2U, 3U, 5U}));

    f2->dispose(); f1->dispose(); t2->dispose(); t1->dispose(); tok->dispose();
    CHECK(ex->close().ok()); ex->dispose();
    cbFn->dispose(); cbLam->dispose();
  }
  CHECK(fnCtx.invokeCount.load() == 1 && fnCtx.releaseCount.load() == 1);
  CHECK(lambdaCalls.load() == 1 && lambdaDtor == 1);
  CHECK(g_tracker.doubleOrInvalidFree == 0U && g_tracker.liveCount == 0U && g_tracker.allocCount == g_tracker.freeCount);
  return 0;
}

int testOwnerCleanupAndWindowFailures() noexcept {
  g_tracker.resetCounts();
  UserCtx holdCtx{};
  std::atomic<bool> workerEntered{false};
  std::atomic<bool> releaseWorker{false};
  auto blocker = [&](int32_t kind, uint64_t scalar, ByteSpan) noexcept -> WorkResult {
    workerEntered.store(true, std::memory_order_release);
    while (!releaseWorker.load(std::memory_order_acquire)) detail::pollYield(100U);
    return WorkResult{kind, scalar, Bytes{}};
  };
  {
    auto cbHold = Callback::register_(workFnPtr, &holdCtx, userRelease);
    auto cbBlock = Callback::register_(detail::mv(blocker));
    CHECK(cbHold.ok() && cbBlock.ok());
    auto th = Thread::create(*cbBlock, 1, 2U, ByteSpan{});
    CHECK(th.ok());
    while (!workerEntered.load(std::memory_order_acquire)) detail::pollYield(100U);

    CleanupThreadArgs args{};
#if defined(_WIN32)
    HANDLE worker = CreateThread(nullptr, 0U, runCleanupWorker, &args, 0U, nullptr);
    CHECK(worker != nullptr);
#else
    pthread_t worker{};
    CHECK(pthread_create(&worker, nullptr, runCleanupWorker, &args) == 0);
#endif
    while (CancellationToken::create().ok()) detail::pollYield(100U);

    // owner_cleanup 使 registry.active=false 后调用两个重载：均返回非 OFSN_OK、用户 release==0、lambda 析构==1。
    UserCtx failCtx{};
    auto failFn = Callback::register_(workFnPtr, &failCtx, userRelease);
    CHECK(!failFn.ok() && failFn.code() != OFSN_OK && failCtx.releaseCount.load() == 0);

    int failDtor = 0;
    std::atomic<int> failCalls{0};
    {
      TrackedFunctor f(&failDtor, &failCalls);
      auto failLam = Callback::register_(detail::mv(f));
      CHECK(!failLam.ok() && failLam.code() != OFSN_OK);
    }
    CHECK(failDtor == 1 && failCalls.load() == 0);

    releaseWorker.store(true, std::memory_order_release);
#if defined(_WIN32)
    WaitForSingleObject(worker, INFINITE);
    CloseHandle(worker);
#else
    pthread_join(worker, nullptr);
#endif
    CHECK(args.finished.load() && args.status == OFSN_OK);
    CHECK(holdCtx.releaseCount.load() == 1);
  }
  CHECK(g_tracker.doubleOrInvalidFree == 0U && g_tracker.liveCount == 0U && g_tracker.allocCount == g_tracker.freeCount);
  return 0;
}

int testSlotExhaustionFailureNoDoubleFree() noexcept {
  g_tracker.resetCounts();
  constexpr size_t kTableCapacity = 65535U;
  auto* tokens = static_cast<ofsn_cancellation_token_t**>(calloc(kTableCapacity, sizeof(ofsn_cancellation_token_t*)));
  CHECK(tokens != nullptr);
  size_t created = 0U;
  for (; created < kTableCapacity; ++created) {
    if (ofsn_cancellation_token_create(&tokens[created]) != OFSN_OK) break;
  }
  CHECK(created == kTableCapacity);

  // 槽满路径确定性命中 callbackRegister 内部 new ofsn_callback_t -> allocate()==0 -> disarm()+delete handle。
  UserCtx failCtx{};
  for (int i = 0; i < 4; ++i) {
    auto rFn = Callback::register_(workFnPtr, &failCtx, userRelease);
    CHECK(!rFn.ok() && rFn.code() == OFSN_ERR_RESOURCE_EXHAUSTED);
    CHECK(failCtx.releaseCount.load() == 0);

    int lamDtor = 0;
    std::atomic<int> lamCalls{0};
    {
      TrackedFunctor f(&lamDtor, &lamCalls);
      auto rLam = Callback::register_(detail::mv(f));
      CHECK(!rLam.ok() && rLam.code() == OFSN_ERR_RESOURCE_EXHAUSTED);
    }
    CHECK(lamDtor == 1 && lamCalls.load() == 0);
  }

  CHECK(ofsn_execution_owner_cleanup() == OFSN_OK);
  free(tokens);

  // 回收槽位后恢复可注册且无泄漏，并验证空回调指针安全拒绝。
  UserCtx nullCtx{};
  auto nullCb = Callback::register_(static_cast<WorkCallback>(nullptr), &nullCtx, userRelease);
  CHECK(!nullCb.ok() && nullCb.code() == OFSN_ERR_NULL_PTR && nullCtx.releaseCount.load() == 0);
  UserCtx recoverCtx{};
  {
    auto okCb = Callback::register_(workFnPtr, &recoverCtx, userRelease);
    CHECK(okCb.ok());
    okCb->dispose();
  }
  CHECK(recoverCtx.releaseCount.load() == 1);
  CHECK(g_tracker.doubleOrInvalidFree == 0U && g_tracker.liveCount == 0U && g_tracker.allocCount == g_tracker.freeCount);
  return 0;
}

}  // namespace

int main() {
  if (testDirectCallbackOwnerDisarm() != 0) return 1;
  if (testNormalRegisterInvokeDispose() != 0) return 2;
  if (testOwnerCleanupAndWindowFailures() != 0) return 3;
  if (testSlotExhaustionFailureNoDoubleFree() != 0) return 4;
  printf("CALLBACK_REGISTER_FAILURE_NO_DOUBLE_FREE_OK\\n");
  return 0;
}
`;
}

test('execution::Callback::register_ 失败路径零 Double-Free、lambda 析构恰好 1 次且 P6 零泄漏', { timeout: 180_000 }, () => {
  const selfSize = statSync(resolve(repoRoot, 'tests/execution/callbackRegisterFailureNoDoubleFree.test.mjs')).size;
  assert.ok(selfSize <= 20 * 1024, `测试文件大小 ${selfSize} 超过 20 KB`);
  const selfRaw = readFileSync(resolve(repoRoot, 'tests/execution/callbackRegisterFailureNoDoubleFree.test.mjs'));
  assert.equal(selfRaw[0] === 0xef && selfRaw[1] === 0xbb && selfRaw[2] === 0xbf, false, '禁止 UTF-8 BOM');
  assert.equal(selfRaw.toString('utf8').includes('\r\n'), false, '必须使用 LF 换行');

  const sources = resolveExecutionTargetSources();
  const workspace = mkRepoTempDir(repoRoot, ['tests', 'callback-register-failure-no-double-free'], 'native');
  try {
    writeFileSync(resolve(workspace, 'README.md'), '归属：callbackRegisterFailureNoDoubleFree.test.mjs；用途：P0-1 失败路径无 Double-Free 回归编译与运行；结束自动清理。\n', 'utf8');
    const driverCpp = resolve(workspace, 'driver.cpp');
    writeFileSync(driverCpp, buildDriverCpp(), 'utf8');
    const run = compileAndRunDriver(workspace, driverCpp, sources);
    assert.equal(run.status, 0, `execution 回归程序退出异常 (${run.status})：\n${run.stdout}\n${run.stderr}`);
    assert.match(run.stdout, /CALLBACK_REGISTER_FAILURE_NO_DOUBLE_FREE_OK/u);
  } finally {
    cleanupRepoTempDir(repoRoot, workspace);
  }
});
