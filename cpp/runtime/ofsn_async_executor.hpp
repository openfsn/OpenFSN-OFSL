// @aiep ofsl-batch4-fullstack-primitives-and-dag-gate-plan#feature/plan-draft
// @aiep ofsl-rfc-0046-runtime-debug-console-and-diagnostic-logger#feature/rfc0046-layer2-diagnostic-logger
// 通用异步操作运行时执行器：Native 复用 vendored libuv 常驻单例 uv_loop_t，不暴露 uv.h，零自研线程池。
#ifndef OPENFSN_OFSL_CPP_RUNTIME_OFSN_ASYNC_EXECUTOR_HPP_
#define OPENFSN_OFSL_CPP_RUNTIME_OFSN_ASYNC_EXECUTOR_HPP_

#include "ofsn_status.h"
#include <cstdint>

namespace ofsl::runtime {

using AsyncOperationWorkFn = void (*)(void* userData) noexcept;
using AsyncLoopTaskFn = void (*)(void* opaqueLoop, void* userData) noexcept;
using AsyncLoopHandleCleanupFn = void (*)(void* opaqueHandle, void* userData) noexcept;

// 将异步操作提交至 libuv 工作线程池后台执行；调用线程立即返回，不阻塞等待 I/O 完成。
[[nodiscard]] ofsn_status_t submitAsyncOperationWork(
    AsyncOperationWorkFn workFn, void* userData) noexcept;

// 返回当前二进制单元唯一常驻 uv_loop_t 的不透明指针（若尚未启动则惰性拉起）；WASM/非 libuv 路径返回 nullptr。
[[nodiscard]] void* asyncExecutorLoop() noexcept;

// asyncExecutorLoop() 的简洁别名，便于单元内 PAL/Core 统一获取所属事件循环。
[[nodiscard]] inline void* loop() noexcept {
  return asyncExecutorLoop();
}

// 判断当前线程是否为常驻 uv_loop_t 事件循环线程。
[[nodiscard]] bool isAsyncExecutorLoopThread() noexcept;

// 在唯一常驻 uv_loop_t 线程上串行执行回调并同步等待完成；若已在 loop 线程则就地执行以避免死锁。
[[nodiscard]] ofsn_status_t runOnAsyncExecutorLoop(
    AsyncLoopTaskFn taskFn, void* userData) noexcept;

// 异步投递回调到唯一常驻 uv_loop_t 线程串行执行；调用线程立即返回。
[[nodiscard]] ofsn_status_t dispatchToAsyncExecutorLoop(
    AsyncLoopTaskFn taskFn, void* userData) noexcept;

// 在唯一常驻 uv_loop_t 线程上启动句柄关闭（可选先执行 preCloseFn），返回供 waitForAsyncExecutorClose 使用的票据。
[[nodiscard]] ofsn_status_t beginCloseHandleOnAsyncExecutorLoop(
    void* opaqueHandle,
    AsyncLoopHandleCleanupFn preCloseFn,
    void* userData,
    std::uint64_t* outTicket) noexcept;

// 阻塞等待指定句柄的 uv_close 回调在 loop 线程完成并回收等待节点（不可在 loop 线程自身阻塞等待）。
[[nodiscard]] ofsn_status_t waitForAsyncExecutorClose(std::uint64_t ticket) noexcept;

// 组合入口：在 loop 线程执行可选停表/停监听清理与 uv_close，并同步等待 close 回调完成，防止 UAF。
[[nodiscard]] ofsn_status_t closeHandleOnAsyncExecutorLoop(
    void* opaqueHandle,
    AsyncLoopHandleCleanupFn preCloseFn = nullptr,
    void* userData = nullptr) noexcept;

}  // namespace ofsl::runtime

#endif  // OPENFSN_OFSL_CPP_RUNTIME_OFSN_ASYNC_EXECUTOR_HPP_
