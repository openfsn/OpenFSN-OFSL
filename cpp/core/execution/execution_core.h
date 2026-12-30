#ifndef OPENFSN_OFSL_CPP_CORE_EXECUTION_EXECUTION_CORE_H_
#define OPENFSN_OFSL_CPP_CORE_EXECUTION_EXECUTION_CORE_H_

// Execution Core 是唯一任务状态机与线程语义实现，所有宿主仅通过生成绑定调用这里。

// @aiep ofsl-ofstd-v0-7-0-task-thread-plan#feature/callback-runtime
// @aiep ofsl-ofstd-v0-7-0-task-thread-plan#feature/task-cancellation
// @aiep ofsl-ofstd-v0-7-0-task-thread-plan#feature/channel
// @aiep ofsl-ofstd-v0-7-0-task-thread-plan#feature/thread

#include <cstdint>
#include <memory>
#include <vector>

namespace ofsl::execution {

struct WorkResult final {
  std::int32_t kind;
  std::uint64_t scalarPayload;
  std::vector<std::uint8_t> bytesPayload;
};

class CallbackInvoker {
public:
  virtual ~CallbackInvoker() = default;
  virtual WorkResult invoke(std::uint64_t callbackToken, std::int32_t kind,
                            std::uint64_t scalarPayload,
                            const std::vector<std::uint8_t>& bytesPayload) = 0;
};

class ExecutionCore final {
public:
  explicit ExecutionCore(CallbackInvoker& callbackInvoker);
  ~ExecutionCore();
  ExecutionCore(const ExecutionCore&) = delete;
  ExecutionCore& operator=(const ExecutionCore&) = delete;

  void beginShutdown() noexcept;
  std::uint64_t callbackRegister();
  std::uint64_t callbackRegister(std::uint64_t invocationToken);
  void callbackUnregister(std::uint64_t callback);
  std::uint64_t cancellationTokenCreate();
  void cancellationTokenDestroy(std::uint64_t token);
  std::uint64_t executorCreate(std::uint64_t capacity, std::uint32_t workerCount);
  void executorDestroy(std::uint64_t executor);
  std::uint64_t taskSubmit(std::uint64_t executor, std::uint64_t callback,
                           std::uint64_t token, std::int32_t kind,
                           std::uint64_t scalarPayload,
                           const std::vector<std::uint8_t>& bytesPayload);
  void taskDestroy(std::uint64_t task);
  std::uint64_t taskGetFuture(std::uint64_t task);
  void futureDestroy(std::uint64_t future);
  std::uint64_t threadCreate(std::uint64_t callback, std::int32_t kind, std::uint64_t scalarPayload,
                             const std::vector<std::uint8_t>& bytesPayload);
  void threadDestroy(std::uint64_t thread);
  void finishCleanup() noexcept;

  struct Impl;
  Impl& impl() noexcept;

private:
  std::unique_ptr<Impl> impl_;
};

std::int32_t cancellationTokenRequest(ExecutionCore*, std::uint64_t) noexcept;
std::int32_t cancellationTokenIsRequested(ExecutionCore*, std::uint64_t, std::int32_t*) noexcept;
std::int32_t cancellationTokenWait(ExecutionCore*, std::uint64_t, std::int64_t, std::int32_t) noexcept;
std::int32_t executorRunOne(ExecutionCore*, std::uint64_t, std::int32_t*) noexcept;
std::int32_t executorShutdown(ExecutionCore*, std::uint64_t) noexcept;
std::int32_t taskGetState(ExecutionCore*, std::uint64_t, std::int32_t*) noexcept;
std::int32_t taskRequestCancellation(ExecutionCore*, std::uint64_t) noexcept;
std::int32_t futureWait(ExecutionCore*, std::uint64_t, std::int64_t, std::int32_t) noexcept;
std::int32_t futureGetState(ExecutionCore*, std::uint64_t, std::int32_t*) noexcept;
std::int32_t futureTakeResult(ExecutionCore*, std::uint64_t, WorkResult*,
                              std::uint64_t*) noexcept;
std::int32_t futureTakeResultCommit(ExecutionCore*, std::uint64_t, std::uint64_t) noexcept;
std::int32_t threadJoin(ExecutionCore*, std::uint64_t, WorkResult*,
                        std::uint64_t*) noexcept;
std::int32_t threadJoinCommit(ExecutionCore*, std::uint64_t, std::uint64_t) noexcept;
std::int32_t threadDetach(ExecutionCore*, std::uint64_t) noexcept;
std::int32_t threadGetState(ExecutionCore*, std::uint64_t, std::int32_t*) noexcept;
std::int32_t threadGetIdentifier(ExecutionCore*, std::uint64_t, std::uint64_t*) noexcept;
std::int32_t getCurrentThreadIdentifier(ExecutionCore*, std::uint64_t*) noexcept;
std::int32_t yieldThread(ExecutionCore*) noexcept;
std::int32_t sleep(ExecutionCore*, std::int64_t, std::int32_t) noexcept;
std::int32_t getHardwareConcurrency(ExecutionCore*, std::uint32_t*) noexcept;
std::int32_t capabilityQuery(ExecutionCore*, std::uint32_t, std::uint64_t*, std::int32_t*) noexcept;

std::int32_t ownerCleanup() noexcept;

// RFC-0054 流式背压默认字节预算快照（Native 与 WASM 共用统一推荐值与硬顶）。
struct StreamBudgetInfo final {
  std::uint32_t defaultChunkBytes = 0U;
  std::uint32_t recommendedMaxChunkBytes = 0U;
  std::uint32_t maxBufferedBytes = 0U;
  std::uint32_t wasmHardMaxBufferedBytes = 0U;
  std::uint32_t hardSingleChunkMaxBytes = 0U;
};

std::int32_t cancelIdCreate(std::uint64_t* outTokenId) noexcept;
std::int32_t cancelIdTrigger(std::uint64_t tokenId, std::int32_t* outTriggered) noexcept;
std::int32_t cancelIdIsTriggered(std::uint64_t tokenId, std::int32_t* outTriggered) noexcept;
std::int32_t cancelIdRelease(std::uint64_t tokenId) noexcept;
void cancelIdCleanupAll() noexcept;
std::int32_t streamDefaultBudgetInfo(std::int32_t isWasm, StreamBudgetInfo* outBudget) noexcept;

}  // namespace ofsl::execution

#endif
