// @aiep ofsl-batch4-fullstack-primitives-and-dag-gate-plan#feature/plan-draft
// 通用异步操作执行器实现：Native 经 vendored libuv 常驻单例 loop 串行调度与安全 uv_close，服务 RFC-0046 异步诊断与上层 PAL，零 STL findings。

#include "ofsn_async_executor.hpp"

#if defined(OFSL_RUNTIME_USE_LIBUV) && OFSL_RUNTIME_USE_LIBUV && !defined(__EMSCRIPTEN__)

#include <condition_variable>
#include <cstdint>
#include <mutex>
#include <new>
#include <uv.h>
#if !defined(_WIN32)
#include <signal.h>
#endif

#if defined(OFSL_ASYNC_EXECUTOR_INTERNAL_EMBED)
namespace ofsl::runtime::embedded {
#else
namespace ofsl::runtime {
#endif
namespace {

struct WorkNode final {
  uv_work_t req{};
  AsyncOperationWorkFn workFn = nullptr;
  void* userData = nullptr;
  WorkNode* next = nullptr;
};

struct LoopTaskNode final {
  AsyncLoopTaskFn taskFn = nullptr;
  void* userData = nullptr;
  bool synchronous = false;
  bool isCloseTask = false;
  bool done = false;
  ofsn_status_t status = OFSN_OK;
  LoopTaskNode* next = nullptr;
};

struct ActiveHandleClose;

struct CloseWaitNode final {
  std::uint64_t ticket = 0U;
  uv_handle_t* handle = nullptr;
  AsyncLoopHandleCleanupFn preCloseFn = nullptr;
  void* userData = nullptr;
  ActiveHandleClose* preallocActive = nullptr;
  bool closed = false;
  bool loopDone = false;
  bool waiterTaken = false;
  ofsn_status_t status = OFSN_OK;
  CloseWaitNode* ticketNext = nullptr;
  CloseWaitNode* groupNext = nullptr;
};

struct ActiveHandleClose final {
  uv_handle_t* handle = nullptr;
  CloseWaitNode* waitersHead = nullptr;
  CloseWaitNode* waitersTail = nullptr;
  ActiveHandleClose* next = nullptr;
};

class LibuvAsyncExecutor final {
public:
  LibuvAsyncExecutor() noexcept = default;
  ~LibuvAsyncExecutor() noexcept = default;
  LibuvAsyncExecutor(const LibuvAsyncExecutor&) = delete;
  LibuvAsyncExecutor& operator=(const LibuvAsyncExecutor&) = delete;

  bool isLoopThread() noexcept {
    std::lock_guard<std::mutex> lock(mutex_);
    return isLoopThreadLocked();
  }

  void* opaqueLoop() noexcept {
    std::lock_guard<std::mutex> lock(mutex_);
    if (stopped_) return nullptr;
    if (ensureStartedLocked() != OFSN_OK) return nullptr;
    return &loop_;
  }

  ofsn_status_t submit(AsyncOperationWorkFn workFn, void* userData) noexcept {
    if (workFn == nullptr) return OFSN_ERR_NULL_PTR;
    auto* node = new (std::nothrow) WorkNode{};
    if (node == nullptr) return OFSN_ERR_RESOURCE_EXHAUSTED;
    node->workFn = workFn;
    node->userData = userData;
    node->req.data = this;

    std::lock_guard<std::mutex> lock(mutex_);
    if (stopped_) {
      delete node;
      return OFSN_ERR_NOT_INITIALIZED;
    }
    const ofsn_status_t startStatus = ensureStartedLocked();
    if (startStatus != OFSN_OK) {
      delete node;
      return startStatus;
    }

    appendWorkLocked(node);
    inflight_ += 1U;

    if (uv_async_send(&wakeup_) != 0) {
      removeWorkLocked(node);
      if (inflight_ > 0U) inflight_ -= 1U;
      delete node;
      return OFSN_ERR_INTERNAL;
    }
    return OFSN_OK;
  }

  ofsn_status_t runOnLoop(AsyncLoopTaskFn taskFn, void* userData) noexcept {
    if (taskFn == nullptr) return OFSN_ERR_NULL_PTR;

    LoopTaskNode node{};
    node.taskFn = taskFn;
    node.userData = userData;
    node.synchronous = true;

    std::unique_lock<std::mutex> lock(mutex_);
    if (stopped_) return OFSN_ERR_NOT_INITIALIZED;
    const ofsn_status_t startStatus = ensureStartedLocked();
    if (startStatus != OFSN_OK) return startStatus;

    if (isLoopThreadLocked()) {
      lock.unlock();
      taskFn(&loop_, userData);
      return OFSN_OK;
    }

    appendTaskLocked(&node);
    if (uv_async_send(&wakeup_) != 0) {
      removeTaskLocked(&node);
      return OFSN_ERR_INTERNAL;
    }

    cv_.wait(lock, [&] { return node.done || stopped_; });
    if (!node.done) {
      removeTaskLocked(&node);
      return OFSN_ERR_NOT_INITIALIZED;
    }
    return node.status;
  }

  ofsn_status_t dispatchToLoop(AsyncLoopTaskFn taskFn, void* userData) noexcept {
    if (taskFn == nullptr) return OFSN_ERR_NULL_PTR;
    auto* node = new (std::nothrow) LoopTaskNode{};
    if (node == nullptr) return OFSN_ERR_RESOURCE_EXHAUSTED;
    node->taskFn = taskFn;
    node->userData = userData;
    node->synchronous = false;

    std::lock_guard<std::mutex> lock(mutex_);
    if (stopped_) {
      delete node;
      return OFSN_ERR_NOT_INITIALIZED;
    }
    const ofsn_status_t startStatus = ensureStartedLocked();
    if (startStatus != OFSN_OK) {
      delete node;
      return startStatus;
    }

    appendTaskLocked(node);
    if (uv_async_send(&wakeup_) != 0) {
      removeTaskLocked(node);
      delete node;
      return OFSN_ERR_INTERNAL;
    }
    return OFSN_OK;
  }

  ofsn_status_t beginCloseHandle(
      void* opaqueHandle,
      AsyncLoopHandleCleanupFn preCloseFn,
      void* userData,
      std::uint64_t* outTicket) noexcept {
    if (opaqueHandle == nullptr || outTicket == nullptr) return OFSN_ERR_NULL_PTR;
    *outTicket = 0U;

    auto* closeNode = new (std::nothrow) CloseWaitNode{};
    if (closeNode == nullptr) return OFSN_ERR_RESOURCE_EXHAUSTED;
    auto* preallocActive = new (std::nothrow) ActiveHandleClose{};
    if (preallocActive == nullptr) {
      delete closeNode;
      return OFSN_ERR_RESOURCE_EXHAUSTED;
    }
    closeNode->handle = static_cast<uv_handle_t*>(opaqueHandle);
    closeNode->preCloseFn = preCloseFn;
    closeNode->userData = userData;
    closeNode->preallocActive = preallocActive;

    auto* taskNode = new (std::nothrow) LoopTaskNode{};
    if (taskNode == nullptr) {
      delete preallocActive;
      delete closeNode;
      return OFSN_ERR_RESOURCE_EXHAUSTED;
    }
    taskNode->taskFn = &LibuvAsyncExecutor::executeBeginCloseOnLoop;
    taskNode->userData = closeNode;
    taskNode->synchronous = false;
    taskNode->isCloseTask = true;

    std::unique_lock<std::mutex> lock(mutex_);
    if (stopped_) {
      delete taskNode;
      delete preallocActive;
      delete closeNode;
      return OFSN_ERR_NOT_INITIALIZED;
    }
    const ofsn_status_t startStatus = ensureStartedLocked();
    if (startStatus != OFSN_OK) {
      delete taskNode;
      delete preallocActive;
      delete closeNode;
      return startStatus;
    }

    const std::uint64_t ticket = nextCloseTicket_++;
    if (nextCloseTicket_ == 0U) nextCloseTicket_ = 1U;
    closeNode->ticket = ticket;
    // 仅登记 ticket 查找链；绝不在调用线程预先挂入 closeHead_，避免被早期同地址 uv_close 回调误唤醒触发 UAF。
    closeNode->ticketNext = ticketHead_;
    ticketHead_ = closeNode;

    if (isLoopThreadLocked()) {
      delete taskNode;
      lock.unlock();
      performCloseOnLoop(closeNode);
      *outTicket = ticket;
      return OFSN_OK;
    }

    appendTaskLocked(taskNode);
    if (uv_async_send(&wakeup_) != 0) {
      removeTaskLocked(taskNode);
      removeTicketNodeLocked(closeNode);
      delete taskNode;
      delete preallocActive;
      delete closeNode;
      return OFSN_ERR_INTERNAL;
    }
    *outTicket = ticket;
    return OFSN_OK;
  }

  ofsn_status_t waitForClose(const std::uint64_t ticket) noexcept {
    if (ticket == 0U) return OFSN_ERR_INVALID_ARG;
    std::unique_lock<std::mutex> lock(mutex_);
    CloseWaitNode* target = findTicketNodeLocked(ticket);
    if (target == nullptr || target->waiterTaken) return OFSN_ERR_INVALID_ARG;

    if (isLoopThreadLocked() && !target->closed) {
      // loop 线程自身不能阻塞等待下一次 uv_run 迭代触发 uv_close 回调，否则必然死锁。
      return OFSN_ERR_BUSY;
    }

    cv_.wait(lock, [&] { return target->closed || stopped_; });
    const bool closed = target->closed;
    const ofsn_status_t status = closed ? target->status : OFSN_ERR_NOT_INITIALIZED;
    target->waiterTaken = true;
    // 仅当 loop 线程侧也已完成所有权移交时才释放节点，彻底杜绝尚在队列中节点被提前释放导致 UAF。
    if (target->loopDone) {
      removeTicketNodeLocked(target);
      delete target;
    }
    return status;
  }

  ofsn_status_t closeHandleSync(
      void* opaqueHandle,
      AsyncLoopHandleCleanupFn preCloseFn,
      void* userData) noexcept {
    if (opaqueHandle == nullptr) return OFSN_ERR_NULL_PTR;
    if (isLoopThread()) return OFSN_ERR_BUSY;
    std::uint64_t ticket = 0U;
    const ofsn_status_t beginStatus = beginCloseHandle(opaqueHandle, preCloseFn, userData, &ticket);
    if (beginStatus != OFSN_OK) return beginStatus;
    return waitForClose(ticket);
  }

private:
  bool isLoopThreadLocked() const noexcept {
    if (!initialized_) return false;
    const uv_thread_t current = uv_thread_self();
    return uv_thread_equal(&current, &thread_) != 0;
  }

  void appendWorkLocked(WorkNode* node) noexcept {
    node->next = nullptr;
    if (pendingTail_ != nullptr) {
      pendingTail_->next = node;
    } else {
      pendingHead_ = node;
    }
    pendingTail_ = node;
  }

  void removeWorkLocked(WorkNode* node) noexcept {
    if (pendingHead_ == node) {
      pendingHead_ = node->next;
      if (pendingHead_ == nullptr) pendingTail_ = nullptr;
      return;
    }
    WorkNode* prev = pendingHead_;
    while (prev != nullptr && prev->next != node) prev = prev->next;
    if (prev != nullptr) {
      prev->next = node->next;
      if (pendingTail_ == node) pendingTail_ = prev;
    }
  }

  void appendTaskLocked(LoopTaskNode* node) noexcept {
    node->next = nullptr;
    if (taskTail_ != nullptr) {
      taskTail_->next = node;
    } else {
      taskHead_ = node;
    }
    taskTail_ = node;
  }

  void removeTaskLocked(LoopTaskNode* node) noexcept {
    if (taskHead_ == node) {
      taskHead_ = node->next;
      if (taskHead_ == nullptr) taskTail_ = nullptr;
      return;
    }
    LoopTaskNode* prev = taskHead_;
    while (prev != nullptr && prev->next != node) prev = prev->next;
    if (prev != nullptr) {
      prev->next = node->next;
      if (taskTail_ == node) taskTail_ = prev;
    }
  }

  CloseWaitNode* findTicketNodeLocked(const std::uint64_t ticket) const noexcept {
    CloseWaitNode* current = ticketHead_;
    while (current != nullptr) {
      if (current->ticket == ticket) return current;
      current = current->ticketNext;
    }
    return nullptr;
  }

  void removeTicketNodeLocked(CloseWaitNode* target) noexcept {
    CloseWaitNode* prev = nullptr;
    CloseWaitNode* current = ticketHead_;
    while (current != nullptr) {
      if (current == target) {
        if (prev == nullptr) ticketHead_ = current->ticketNext;
        else prev->ticketNext = current->ticketNext;
        current->ticketNext = nullptr;
        return;
      }
      prev = current;
      current = current->ticketNext;
    }
  }

  void completeCloseWaitNodeLocked(CloseWaitNode* node, const ofsn_status_t status) noexcept {
    if (node == nullptr) return;
    if (node->preallocActive != nullptr) {
      delete node->preallocActive;
      node->preallocActive = nullptr;
    }
    node->status = status;
    node->closed = true;
    node->loopDone = true;
    if (node->waiterTaken) {
      removeTicketNodeLocked(node);
      delete node;
    }
  }

  ActiveHandleClose* findActiveCloseOnLoop(uv_handle_t* handle) const noexcept {
    ActiveHandleClose* current = closeHead_;
    while (current != nullptr) {
      if (current->handle == handle) return current;
      current = current->next;
    }
    return nullptr;
  }

  ActiveHandleClose* detachActiveCloseOnLoop(uv_handle_t* handle) noexcept {
    ActiveHandleClose* prev = nullptr;
    ActiveHandleClose* current = closeHead_;
    while (current != nullptr) {
      if (current->handle == handle) {
        if (prev == nullptr) closeHead_ = current->next;
        else prev->next = current->next;
        current->next = nullptr;
        return current;
      }
      prev = current;
      current = current->next;
    }
    return nullptr;
  }

  ofsn_status_t ensureStartedLocked() noexcept {
    if (initialized_) return OFSN_OK;
    if (uv_loop_init(&loop_) != 0) return OFSN_ERR_INTERNAL;
    if (uv_async_init(&loop_, &wakeup_, &LibuvAsyncExecutor::onWakeup) != 0) {
      (void)uv_loop_close(&loop_);
      return OFSN_ERR_INTERNAL;
    }
    wakeup_.data = this;
    if (uv_thread_create(&thread_, &LibuvAsyncExecutor::runLoop, this) != 0) {
      uv_close(reinterpret_cast<uv_handle_t*>(&wakeup_), nullptr);
      (void)uv_run(&loop_, UV_RUN_DEFAULT);
      (void)uv_loop_close(&loop_);
      return OFSN_ERR_RESOURCE_EXHAUSTED;
    }
    initialized_ = true;
    stopped_ = false;
    return OFSN_OK;
  }

  static void runLoop(void* arg) noexcept {
#if !defined(_WIN32) && defined(SIGPIPE)
    // 仅在事件循环线程屏蔽 SIGPIPE，不篡改宿主全局信号处理器，防止对端关闭触发进程终止。
    sigset_t sigpipeSet{};
    sigemptyset(&sigpipeSet);
    sigaddset(&sigpipeSet, SIGPIPE);
    (void)pthread_sigmask(SIG_BLOCK, &sigpipeSet, nullptr);
#endif
    auto* self = static_cast<LibuvAsyncExecutor*>(arg);
    (void)uv_run(&self->loop_, UV_RUN_DEFAULT);
    std::lock_guard<std::mutex> lock(self->mutex_);
    self->stopped_ = true;
    while (self->taskHead_ != nullptr) {
      LoopTaskNode* node = self->taskHead_;
      self->taskHead_ = node->next;
      node->next = nullptr;
      if (node->synchronous) {
        node->status = OFSN_ERR_NOT_INITIALIZED;
        node->done = true;
      } else {
        if (node->isCloseTask && node->userData != nullptr) {
          self->completeCloseWaitNodeLocked(
              static_cast<CloseWaitNode*>(node->userData), OFSN_ERR_NOT_INITIALIZED);
        }
        delete node;
      }
    }
    self->taskTail_ = nullptr;
    while (self->closeHead_ != nullptr) {
      ActiveHandleClose* active = self->closeHead_;
      self->closeHead_ = active->next;
      active->next = nullptr;
      CloseWaitNode* waiter = active->waitersHead;
      while (waiter != nullptr) {
        CloseWaitNode* nextWaiter = waiter->groupNext;
        waiter->groupNext = nullptr;
        self->completeCloseWaitNodeLocked(waiter, OFSN_ERR_NOT_INITIALIZED);
        waiter = nextWaiter;
      }
      delete active;
    }
    self->cv_.notify_all();
  }

  static void onWakeup(uv_async_t* handle) noexcept {
    auto* self = static_cast<LibuvAsyncExecutor*>(handle->data);
    if (self != nullptr) self->drainOnLoop();
  }

  static void onWork(uv_work_t* req) noexcept {
    auto* node = reinterpret_cast<WorkNode*>(req);
    if (node != nullptr && node->workFn != nullptr) {
      node->workFn(node->userData);
    }
  }

  static void onAfterWork(uv_work_t* req, int /*status*/) noexcept {
    auto* node = reinterpret_cast<WorkNode*>(req);
    auto* self = static_cast<LibuvAsyncExecutor*>(req->data);
    delete node;
    if (self == nullptr) return;
    std::lock_guard<std::mutex> lock(self->mutex_);
    if (self->inflight_ > 0U) self->inflight_ -= 1U;
  }

  static void executeBeginCloseOnLoop(void* /*opaqueLoop*/, void* userData) noexcept;
  static void onHandleClosed(uv_handle_t* handle) noexcept;

  void performCloseOnLoop(CloseWaitNode* closeNode) noexcept {
    if (closeNode == nullptr) return;
    if (closeNode->handle == nullptr) {
      std::lock_guard<std::mutex> lock(mutex_);
      completeCloseWaitNodeLocked(closeNode, OFSN_ERR_INVALID_ARG);
      cv_.notify_all();
      return;
    }

    // 同一 handle 若已有活跃关闭记录，则幂等挂接到同一次关闭完成事件，绝不重复调用 uv_close。
    if (ActiveHandleClose* existing = findActiveCloseOnLoop(closeNode->handle); existing != nullptr) {
      delete closeNode->preallocActive;
      closeNode->preallocActive = nullptr;
      closeNode->groupNext = nullptr;
      if (existing->waitersTail != nullptr) {
        existing->waitersTail->groupNext = closeNode;
      } else {
        existing->waitersHead = closeNode;
      }
      existing->waitersTail = closeNode;
      return;
    }

    if (uv_is_closing(closeNode->handle) != 0) {
      std::lock_guard<std::mutex> lock(mutex_);
      completeCloseWaitNodeLocked(closeNode, OFSN_ERR_BUSY);
      cv_.notify_all();
      return;
    }

    if (closeNode->preCloseFn != nullptr) {
      closeNode->preCloseFn(closeNode->handle, closeNode->userData);
    }

    if (uv_is_closing(closeNode->handle) != 0) {
      std::lock_guard<std::mutex> lock(mutex_);
      completeCloseWaitNodeLocked(closeNode, OFSN_ERR_BUSY);
      cv_.notify_all();
      return;
    }

    // 仅在实际发起 uv_close 前由 loop 线程将唯一活跃关闭记录挂入 closeHead_。
    ActiveHandleClose* active = closeNode->preallocActive;
    closeNode->preallocActive = nullptr;
    active->handle = closeNode->handle;
    active->waitersHead = closeNode;
    active->waitersTail = closeNode;
    closeNode->groupNext = nullptr;
    active->next = closeHead_;
    closeHead_ = active;

    uv_close(active->handle, &LibuvAsyncExecutor::onHandleClosed);
  }

  void notifyHandleClosed(uv_handle_t* handle) noexcept {
    // 仅按 loop 线程实际挂入 closeHead_ 的唯一活跃关闭记录精确摘除并通知其等待者，不模糊匹配其他排队节点。
    ActiveHandleClose* active = detachActiveCloseOnLoop(handle);
    if (active == nullptr) return;
    {
      std::lock_guard<std::mutex> lock(mutex_);
      CloseWaitNode* current = active->waitersHead;
      while (current != nullptr) {
        CloseWaitNode* next = current->groupNext;
        current->groupNext = nullptr;
        completeCloseWaitNodeLocked(current, OFSN_OK);
        current = next;
      }
      cv_.notify_all();
    }
    delete active;
  }

  void drainOnLoop() noexcept {
    for (;;) {
      WorkNode* workBatch = nullptr;
      LoopTaskNode* taskBatch = nullptr;
      {
        std::lock_guard<std::mutex> lock(mutex_);
        workBatch = pendingHead_;
        pendingHead_ = nullptr;
        pendingTail_ = nullptr;
        taskBatch = taskHead_;
        taskHead_ = nullptr;
        taskTail_ = nullptr;
      }
      if (workBatch == nullptr && taskBatch == nullptr) break;

      while (taskBatch != nullptr) {
        LoopTaskNode* current = taskBatch;
        taskBatch = current->next;
        current->next = nullptr;
        if (current->taskFn != nullptr) {
          current->taskFn(&loop_, current->userData);
        }
        if (current->synchronous) {
          std::lock_guard<std::mutex> lock(mutex_);
          current->status = OFSN_OK;
          current->done = true;
          cv_.notify_all();
        } else {
          delete current;
        }
      }

      while (workBatch != nullptr) {
        WorkNode* current = workBatch;
        workBatch = current->next;
        current->next = nullptr;
        if (uv_queue_work(&loop_, &current->req, &LibuvAsyncExecutor::onWork,
                          &LibuvAsyncExecutor::onAfterWork) != 0) {
          // 极端防御：仅当 uv_queue_work 拒绝时直接在 loop 线程收尾，不丢弃回调也不泄漏节点。
          if (current->workFn != nullptr) current->workFn(current->userData);
          delete current;
          std::lock_guard<std::mutex> lock(mutex_);
          if (inflight_ > 0U) inflight_ -= 1U;
        }
      }
    }
  }

  std::mutex mutex_;
  std::condition_variable cv_;
  uv_loop_t loop_{};
  uv_async_t wakeup_{};
  uv_thread_t thread_{};
  bool initialized_ = false;
  bool stopped_ = false;
  std::uint64_t inflight_ = 0U;
  std::uint64_t nextCloseTicket_ = 1U;
  WorkNode* pendingHead_ = nullptr;
  WorkNode* pendingTail_ = nullptr;
  LoopTaskNode* taskHead_ = nullptr;
  LoopTaskNode* taskTail_ = nullptr;
  CloseWaitNode* ticketHead_ = nullptr;
  ActiveHandleClose* closeHead_ = nullptr;
};

// 进程/模块实例级常驻单例：不注册静态析构，避免 Windows DLL_PROCESS_DETACH Loader Lock 内 uv_thread_join 死锁。
LibuvAsyncExecutor* executorSingleton() noexcept {
  static LibuvAsyncExecutor* const instance = new (std::nothrow) LibuvAsyncExecutor();
  return instance;
}

void LibuvAsyncExecutor::executeBeginCloseOnLoop(void* /*opaqueLoop*/, void* userData) noexcept {
  auto* closeNode = static_cast<CloseWaitNode*>(userData);
  LibuvAsyncExecutor* executor = executorSingleton();
  if (executor != nullptr) {
    executor->performCloseOnLoop(closeNode);
  }
}

void LibuvAsyncExecutor::onHandleClosed(uv_handle_t* handle) noexcept {
  LibuvAsyncExecutor* executor = executorSingleton();
  if (executor != nullptr) {
    executor->notifyHandleClosed(handle);
  }
}

}  // namespace

#if defined(OFSL_ASYNC_EXECUTOR_INTERNAL_EMBED)
namespace {
#endif

ofsn_status_t submitAsyncOperationWork(
    AsyncOperationWorkFn workFn, void* userData) noexcept {
  LibuvAsyncExecutor* executor = executorSingleton();
  if (executor == nullptr) return OFSN_ERR_RESOURCE_EXHAUSTED;
  return executor->submit(workFn, userData);
}

void* asyncExecutorLoop() noexcept {
  LibuvAsyncExecutor* executor = executorSingleton();
  if (executor == nullptr) return nullptr;
  return executor->opaqueLoop();
}

bool isAsyncExecutorLoopThread() noexcept {
  LibuvAsyncExecutor* executor = executorSingleton();
  return executor != nullptr && executor->isLoopThread();
}

ofsn_status_t runOnAsyncExecutorLoop(
    AsyncLoopTaskFn taskFn, void* userData) noexcept {
  LibuvAsyncExecutor* executor = executorSingleton();
  if (executor == nullptr) return OFSN_ERR_RESOURCE_EXHAUSTED;
  return executor->runOnLoop(taskFn, userData);
}

ofsn_status_t dispatchToAsyncExecutorLoop(
    AsyncLoopTaskFn taskFn, void* userData) noexcept {
  LibuvAsyncExecutor* executor = executorSingleton();
  if (executor == nullptr) return OFSN_ERR_RESOURCE_EXHAUSTED;
  return executor->dispatchToLoop(taskFn, userData);
}

ofsn_status_t beginCloseHandleOnAsyncExecutorLoop(
    void* opaqueHandle,
    AsyncLoopHandleCleanupFn preCloseFn,
    void* userData,
    std::uint64_t* outTicket) noexcept {
  LibuvAsyncExecutor* executor = executorSingleton();
  if (executor == nullptr) return OFSN_ERR_RESOURCE_EXHAUSTED;
  return executor->beginCloseHandle(opaqueHandle, preCloseFn, userData, outTicket);
}

ofsn_status_t waitForAsyncExecutorClose(const std::uint64_t ticket) noexcept {
  LibuvAsyncExecutor* executor = executorSingleton();
  if (executor == nullptr) return OFSN_ERR_RESOURCE_EXHAUSTED;
  return executor->waitForClose(ticket);
}

ofsn_status_t closeHandleOnAsyncExecutorLoop(
    void* opaqueHandle,
    AsyncLoopHandleCleanupFn preCloseFn,
    void* userData) noexcept {
  LibuvAsyncExecutor* executor = executorSingleton();
  if (executor == nullptr) return OFSN_ERR_RESOURCE_EXHAUSTED;
  return executor->closeHandleSync(opaqueHandle, preCloseFn, userData);
}

#if defined(OFSL_ASYNC_EXECUTOR_INTERNAL_EMBED)
}  // namespace
}  // namespace ofsl::runtime::embedded
#else
}  // namespace ofsl::runtime
#endif

#else

#if defined(OFSL_ASYNC_EXECUTOR_INTERNAL_EMBED)
namespace ofsl::runtime::embedded {
namespace {
#else
namespace ofsl::runtime {
#endif

ofsn_status_t submitAsyncOperationWork(
    AsyncOperationWorkFn /*workFn*/, void* /*userData*/) noexcept {
  return OFSN_ERR_NOT_SUPPORTED;
}

void* asyncExecutorLoop() noexcept {
  return nullptr;
}

bool isAsyncExecutorLoopThread() noexcept {
  return false;
}

ofsn_status_t runOnAsyncExecutorLoop(
    AsyncLoopTaskFn /*taskFn*/, void* /*userData*/) noexcept {
  return OFSN_ERR_NOT_SUPPORTED;
}

ofsn_status_t dispatchToAsyncExecutorLoop(
    AsyncLoopTaskFn /*taskFn*/, void* /*userData*/) noexcept {
  return OFSN_ERR_NOT_SUPPORTED;
}

ofsn_status_t beginCloseHandleOnAsyncExecutorLoop(
    void* /*opaqueHandle*/,
    AsyncLoopHandleCleanupFn /*preCloseFn*/,
    void* /*userData*/,
    std::uint64_t* outTicket) noexcept {
  if (outTicket != nullptr) *outTicket = 0U;
  return OFSN_ERR_NOT_SUPPORTED;
}

ofsn_status_t waitForAsyncExecutorClose(std::uint64_t /*ticket*/) noexcept {
  return OFSN_ERR_NOT_SUPPORTED;
}

ofsn_status_t closeHandleOnAsyncExecutorLoop(
    void* /*opaqueHandle*/,
    AsyncLoopHandleCleanupFn /*preCloseFn*/,
    void* /*userData*/) noexcept {
  return OFSN_ERR_NOT_SUPPORTED;
}

#if defined(OFSL_ASYNC_EXECUTOR_INTERNAL_EMBED)
}  // namespace
}  // namespace ofsl::runtime::embedded
#else
}  // namespace ofsl::runtime
#endif

#endif
