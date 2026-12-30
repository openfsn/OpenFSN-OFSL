// @aiep ofsl-ofstd-v0-7-0-task-thread-plan#feature/callback-runtime
// @aiep ofsl-ofstd-v0-7-0-task-thread-plan#feature/task-cancellation
// @aiep ofsl-ofstd-v0-7-0-task-thread-plan#feature/channel
// @aiep ofsl-ofstd-v0-7-0-task-thread-plan#feature/thread

// 资源标识只在本 Core 内流转，公开生命周期统一由 RFC-0015 registry envelope 管理。

#include "execution_core.h"
#include "ofsn_cancel_id_registry.hpp"
#include "ofsn_callback_bridge.hpp"
#include "ofsn_exception_status.h"
#include "ofsn_runtime.h"
#include "ofsn_runtime_errors.h"
#include "ofsn_worker_provider.hpp"

#include <algorithm>
#include <atomic>
#include <chrono>
#include <condition_variable>
#include <deque>
#include <map>
#include <mutex>
#include <optional>
#include <stdexcept>
#include <thread>
#include <utility>

namespace ofsl::execution {
namespace {

constexpr std::int32_t kTaskCreated = 1;
constexpr std::int32_t kTaskQueued = 2;
constexpr std::int32_t kTaskRunning = 3;
constexpr std::int32_t kTaskCompleted = 4;
constexpr std::int32_t kTaskFailed = 5;
constexpr std::int32_t kTaskCancelled = 6;
constexpr std::int32_t kThreadNew = 1;
constexpr std::int32_t kThreadRunning = 2;
constexpr std::int32_t kThreadCompleted = 3;
constexpr std::int32_t kThreadJoined = 4;
constexpr std::int32_t kThreadDetached = 5;
using Nanoseconds = std::chrono::nanoseconds;

struct CallbackState final {
  explicit CallbackState(std::uint64_t value) : invocationToken(value) {}
  std::uint64_t invocationToken;
};
struct CancellationState final {
  std::mutex mutex;
  std::condition_variable condition;
  std::atomic_bool requested = false;
};
struct ExecutorState;
struct TaskStateData final {
  std::mutex mutex;
  std::condition_variable condition;
  std::shared_ptr<CallbackState> callback;
  std::shared_ptr<CancellationState> cancellation;
  std::shared_ptr<ExecutorState> executor;
  std::int32_t kind = 0;
  std::uint64_t scalar = 0;
  std::vector<std::uint8_t> bytes;
  std::optional<WorkResult> result;
  std::int32_t state = kTaskCreated;
  ofsn_status_t failure = OFSN_OK;
  bool resultTaken = false;
};
struct ExecutorState final {
  std::mutex mutex;
  std::condition_variable condition;
  std::uint64_t capacity = 0;
  bool shutdown = false;
  bool terminated = false;
  std::deque<std::shared_ptr<TaskStateData>> queue;
  std::vector<std::thread> workers;
};
struct FutureState final { explicit FutureState(std::shared_ptr<TaskStateData> value) : task(std::move(value)) {} std::shared_ptr<TaskStateData> task; };
struct ThreadStateData final {
  std::mutex mutex;
  std::condition_variable condition;
  std::thread worker;
  std::shared_ptr<CallbackState> callback;
  std::optional<WorkResult> result;
  ofsn_status_t failure = OFSN_OK;
  std::int32_t state = kThreadNew;
  std::uint64_t identifier = 0;
  bool inFlight = true;
  bool joinReserved = false;
  bool joinPerformed = false;
};

bool duration(std::int64_t seconds, std::int32_t nanoseconds, Nanoseconds* output) noexcept {
  if (output == nullptr || seconds < 0 || nanoseconds < 0 || nanoseconds >= 1000000000) return false;
  *output = std::chrono::seconds(seconds) + Nanoseconds(nanoseconds);
  return true;
}

std::uint64_t threadIdentifier(std::thread::id id) noexcept {
  auto value = static_cast<std::uint64_t>(std::hash<std::thread::id>{}(id));
  return value == 0 ? 1 : value;
}

bool terminal(std::int32_t state) noexcept {
  return state == kTaskCompleted || state == kTaskFailed || state == kTaskCancelled;
}

void executeTask(CallbackInvoker& callbackInvoker, const std::shared_ptr<TaskStateData>& task) noexcept {
  {
    std::lock_guard<std::mutex> lock(task->mutex);
    if (task->cancellation->requested.load()) {
      task->state = kTaskCancelled;
      task->condition.notify_all();
      return;
    }
    task->state = kTaskRunning;
  }
  try {
    auto result = callbackInvoker.invoke(
        task->callback->invocationToken, task->kind, task->scalar, task->bytes);
    std::lock_guard<std::mutex> lock(task->mutex);
    if (task->cancellation->requested.load()) task->state = kTaskCancelled;
    else { task->result = std::move(result); task->state = kTaskCompleted; }
  } catch (...) {
    std::lock_guard<std::mutex> lock(task->mutex);
    task->failure = ofsl::runtime::statusFromException(std::current_exception());
    task->state = kTaskFailed;
  }
  task->condition.notify_all();
}

template <typename T>
std::shared_ptr<T> find(std::mutex& mutex, std::map<std::uint64_t, std::shared_ptr<T>>& values,
                        std::uint64_t token) noexcept {
  std::lock_guard<std::mutex> lock(mutex);
  const auto it = values.find(token);
  return it == values.end() ? nullptr : it->second;
}

}  // namespace

struct ExecutionCore::Impl final {
  explicit Impl(CallbackInvoker& value) : callbackInvoker(value) {}
  CallbackInvoker& callbackInvoker;
  std::mutex registry;
  std::mutex shutdownMutex;
  std::condition_variable shutdownCondition;
  std::atomic_bool shuttingDown = false;
  bool shutdownComplete = false;
  std::uint64_t next = 1;
  std::map<std::uint64_t, std::shared_ptr<CallbackState>> callbacks;
  std::map<std::uint64_t, std::shared_ptr<CancellationState>> cancellations;
  std::map<std::uint64_t, std::shared_ptr<ExecutorState>> executors;
  std::map<std::uint64_t, std::shared_ptr<TaskStateData>> tasks;
  std::map<std::uint64_t, std::shared_ptr<FutureState>> futures;
  std::map<std::uint64_t, std::shared_ptr<ThreadStateData>> threads;

  std::uint64_t allocate() { return next++; }
};

ExecutionCore::ExecutionCore(CallbackInvoker& callbackInvoker)
    : impl_(std::make_unique<Impl>(callbackInvoker)) {}
ExecutionCore::~ExecutionCore() { beginShutdown(); }
ExecutionCore::Impl& ExecutionCore::impl() noexcept { return *impl_; }

void ExecutionCore::beginShutdown() noexcept {
  bool expected = false;
  if (!impl_->shuttingDown.compare_exchange_strong(expected, true)) {
    std::unique_lock<std::mutex> lock(impl_->shutdownMutex);
    impl_->shutdownCondition.wait(lock, [&] {
      return impl_->shutdownComplete;
    });
    return;
  }
  std::vector<std::shared_ptr<ExecutorState>> executors;
  std::vector<std::shared_ptr<ThreadStateData>> threads;
  std::vector<std::shared_ptr<TaskStateData>> tasks;
  std::vector<std::shared_ptr<CancellationState>> cancellations;
  {
    std::lock_guard<std::mutex> lock(impl_->registry);
    for (auto& [_, value] : impl_->executors) executors.push_back(value);
    for (auto& [_, value] : impl_->threads) threads.push_back(value);
    for (auto& [_, value] : impl_->tasks) tasks.push_back(value);
    for (auto& [_, value] : impl_->cancellations) cancellations.push_back(value);
  }
  for (auto& executor : executors) {
    { std::lock_guard<std::mutex> lock(executor->mutex); executor->shutdown = true; executor->terminated = true; }
    executor->condition.notify_all();
    for (auto& worker : executor->workers) if (worker.joinable()) worker.join();
  }
  for (auto& task : tasks) task->condition.notify_all();
  for (auto& cancellation : cancellations) cancellation->condition.notify_all();
  for (auto& state : threads) {
    std::thread worker;
    {
      std::lock_guard<std::mutex> lock(state->mutex);
      if (state->worker.joinable()) worker = std::move(state->worker);
    }
    if (worker.joinable()) worker.join();
    std::unique_lock<std::mutex> lock(state->mutex);
    state->condition.wait(lock, [&state]() noexcept { return !state->inFlight; });
  }
  {
    std::lock_guard<std::mutex> lock(impl_->registry);
    impl_->futures.clear();
    impl_->tasks.clear();
    impl_->threads.clear();
    impl_->executors.clear();
    impl_->cancellations.clear();
    impl_->callbacks.clear();
  }
  {
    std::lock_guard<std::mutex> lock(impl_->shutdownMutex);
    impl_->shutdownComplete = true;
  }
  impl_->shutdownCondition.notify_all();
}

std::uint64_t ExecutionCore::callbackRegister() {
  return callbackRegister(0);
}

std::uint64_t ExecutionCore::callbackRegister(std::uint64_t invocationToken) {
  if (impl_->shuttingDown.load()) throw std::invalid_argument("invalid callback");
  std::lock_guard<std::mutex> lock(impl_->registry);
  const auto id = impl_->allocate();
  impl_->callbacks.emplace(
      id, std::make_shared<CallbackState>(invocationToken == 0 ? id : invocationToken));
  return id;
}

void ExecutionCore::callbackUnregister(std::uint64_t id) {
  std::lock_guard<std::mutex> lock(impl_->registry);
  const auto it = impl_->callbacks.find(id);
  if (it == impl_->callbacks.end()) throw std::invalid_argument("callback");
  if (it->second.use_count() != 1) throw ofsl::runtime::BusyError();
  impl_->callbacks.erase(it);
}

std::uint64_t ExecutionCore::cancellationTokenCreate() {
  if (impl_->shuttingDown.load()) throw std::invalid_argument("shutdown");
  std::lock_guard<std::mutex> lock(impl_->registry);
  const auto id = impl_->allocate();
  impl_->cancellations.emplace(id, std::make_shared<CancellationState>());
  return id;
}

void ExecutionCore::cancellationTokenDestroy(std::uint64_t id) {
  std::lock_guard<std::mutex> lock(impl_->registry);
  const auto it = impl_->cancellations.find(id);
  if (it == impl_->cancellations.end()) throw std::invalid_argument("token");
  if (it->second.use_count() != 1) throw ofsl::runtime::BusyError();
  impl_->cancellations.erase(it);
}

std::uint64_t ExecutionCore::executorCreate(std::uint64_t capacity, std::uint32_t workerCount) {
  if (capacity == 0 || impl_->shuttingDown.load()) throw std::invalid_argument("capacity");
  if (workerCount != 0 && !ofsl::runtime::WorkerProvider::supported()) {
    throw ofsl::runtime::NotSupportedError();
  }
  auto state=std::make_shared<ExecutorState>(); state->capacity=capacity;
  std::uint64_t id; { std::lock_guard<std::mutex> lock(impl_->registry); id=impl_->allocate(); impl_->executors.emplace(id,state); }
  for(std::uint32_t i=0;i<workerCount;++i) state->workers.emplace_back(ofsl::runtime::WorkerProvider::create([this,state]{ for(;;){ std::shared_ptr<TaskStateData> task; { std::unique_lock<std::mutex> lock(state->mutex); state->condition.wait(lock,[&]{return state->shutdown||!state->queue.empty();}); if(state->shutdown&&state->queue.empty()) return; task=state->queue.front(); state->queue.pop_front(); } executeTask(impl_->callbackInvoker,task); state->condition.notify_all(); } }));
  return id;
}
void ExecutionCore::executorDestroy(std::uint64_t id) {
  auto state = find(impl_->registry, impl_->executors, id);
  if (!state) throw std::invalid_argument("executor");
  {
    std::lock_guard<std::mutex> lock(state->mutex);
    if (!state->shutdown || !state->queue.empty()) throw ofsl::runtime::BusyError();
  }
  for (auto& worker : state->workers) {
    if (worker.joinable()) worker.join();
  }
  std::lock_guard<std::mutex> lock(impl_->registry);
  if (state.use_count() != 2) throw ofsl::runtime::BusyError();
  if (impl_->executors.erase(id) != 1) throw std::invalid_argument("executor");
}

std::uint64_t ExecutionCore::taskSubmit(
    std::uint64_t executorId, std::uint64_t callbackId, std::uint64_t tokenId,
    std::int32_t kind, std::uint64_t scalar,
    const std::vector<std::uint8_t>& bytes) {
  std::shared_ptr<ExecutorState> executor;
  std::shared_ptr<CallbackState> callback;
  std::shared_ptr<CancellationState> cancellation;
  auto task = std::make_shared<TaskStateData>();
  std::uint64_t id = 0;
  {
    std::lock_guard<std::mutex> lock(impl_->registry);
    const auto executorIt = impl_->executors.find(executorId);
    const auto callbackIt = impl_->callbacks.find(callbackId);
    const auto cancellationIt = impl_->cancellations.find(tokenId);
    if (executorIt == impl_->executors.end() || callbackIt == impl_->callbacks.end()
        || cancellationIt == impl_->cancellations.end() || impl_->shuttingDown.load()) {
      throw std::invalid_argument("submit");
    }
    executor = executorIt->second;
    callback = callbackIt->second;
    cancellation = cancellationIt->second;
    task->callback = callback;
    task->cancellation = cancellation;
    task->executor = executor;
    task->kind = kind;
    task->scalar = scalar;
    task->bytes = bytes;
    task->state = kTaskQueued;
    id = impl_->allocate();
    impl_->tasks.emplace(id, task);
  }
  try {
    std::lock_guard<std::mutex> lock(executor->mutex);
    if (executor->shutdown) throw std::invalid_argument("shutdown");
    if (executor->queue.size() >= executor->capacity) throw ofsl::runtime::BusyError();
    executor->queue.push_back(task);
  } catch (...) {
    std::lock_guard<std::mutex> lock(impl_->registry);
    impl_->tasks.erase(id);
    throw;
  }
  executor->condition.notify_one();
  return id;
}

void ExecutionCore::taskDestroy(std::uint64_t id) {
  std::lock_guard<std::mutex> registryLock(impl_->registry);
  const auto it = impl_->tasks.find(id);
  if (it == impl_->tasks.end()) throw std::invalid_argument("task");
  std::lock_guard<std::mutex> taskLock(it->second->mutex);
  if (!terminal(it->second->state) || it->second.use_count() != 1) {
    throw ofsl::runtime::BusyError();
  }
  impl_->tasks.erase(it);
}

std::uint64_t ExecutionCore::taskGetFuture(std::uint64_t id) {
  std::lock_guard<std::mutex> lock(impl_->registry);
  const auto task = impl_->tasks.find(id);
  if (task == impl_->tasks.end()) throw std::invalid_argument("task");
  const auto future = impl_->allocate();
  impl_->futures.emplace(future, std::make_shared<FutureState>(task->second));
  return future;
}
void ExecutionCore::futureDestroy(std::uint64_t id){std::lock_guard<std::mutex> lock(impl_->registry);if(impl_->futures.erase(id)!=1)throw std::invalid_argument("future");}

std::uint64_t ExecutionCore::threadCreate(std::uint64_t callbackId,std::int32_t kind,std::uint64_t scalar,const std::vector<std::uint8_t>& bytes){
  if (!ofsl::runtime::WorkerProvider::supported()) throw ofsl::runtime::NotSupportedError();
  auto callback=find(impl_->registry,impl_->callbacks,callbackId);
  if(!callback||impl_->shuttingDown.load())throw std::invalid_argument("thread");
  auto state=std::make_shared<ThreadStateData>();
  state->callback=callback;
  std::uint64_t id=0;
  {std::lock_guard<std::mutex> lock(impl_->registry);id=impl_->allocate();impl_->threads.emplace(id,state);}
  try {
    state->worker=ofsl::runtime::WorkerProvider::create([this,state,kind,scalar,bytes]{
      {
        std::lock_guard<std::mutex> lock(state->mutex);
        state->identifier=threadIdentifier(std::this_thread::get_id());
        if(state->state!=kThreadDetached)state->state=kThreadRunning;
      }
      try {
        auto result=impl_->callbackInvoker.invoke(
            state->callback->invocationToken,kind,scalar,bytes);
        std::lock_guard<std::mutex> lock(state->mutex);
        state->result=std::move(result);
        if(state->state!=kThreadDetached)state->state=kThreadCompleted;
        state->inFlight=false;
      } catch(...) {
        std::lock_guard<std::mutex> lock(state->mutex);
        state->failure=ofsl::runtime::statusFromException(std::current_exception());
        if(state->state!=kThreadDetached)state->state=kThreadCompleted;
        state->inFlight=false;
      }
      state->condition.notify_all();
    });
    {
      std::lock_guard<std::mutex> lock(state->mutex);
      if (state->identifier == 0) {
        state->identifier = threadIdentifier(state->worker.get_id());
      }
    }
  } catch(...) {
    std::lock_guard<std::mutex> lock(impl_->registry);impl_->threads.erase(id);throw;
  }
  return id;
}
void ExecutionCore::threadDestroy(std::uint64_t id) {
  auto state = find(impl_->registry, impl_->threads, id);
  if (!state) throw std::invalid_argument("thread");
  {
    std::unique_lock<std::mutex> lock(state->mutex);
    if (state->state == kThreadDetached) {
      // WHY：detach 只转移 join ownership；resource destroy 仍须收口其后台 worker。
      if (state->inFlight
          && state->identifier == threadIdentifier(std::this_thread::get_id())) {
        throw ofsl::runtime::BusyError();
      }
      state->condition.wait(lock, [&state]() noexcept { return !state->inFlight; });
    } else if (state->state != kThreadJoined) {
      throw ofsl::runtime::BusyError();
    }
    state->callback.reset();
  }
  std::lock_guard<std::mutex> lock(impl_->registry);
  if (impl_->threads.erase(id) != 1) throw std::invalid_argument("thread");
}

std::int32_t cancellationTokenRequest(ExecutionCore* core,std::uint64_t id) noexcept{auto state=find(core->impl().registry,core->impl().cancellations,id);if(!state)return OFSN_ERR_NOT_INITIALIZED;state->requested=true;state->condition.notify_all();return OFSN_OK;}
std::int32_t cancellationTokenIsRequested(ExecutionCore* core,std::uint64_t id,std::int32_t* out) noexcept{if(!out)return OFSN_ERR_NULL_PTR;auto state=find(core->impl().registry,core->impl().cancellations,id);if(!state)return OFSN_ERR_NOT_INITIALIZED;*out=state->requested?1:0;return OFSN_OK;}
std::int32_t cancellationTokenWait(ExecutionCore* core,std::uint64_t id,std::int64_t seconds,std::int32_t nanos) noexcept{Nanoseconds timeout;if(!duration(seconds,nanos,&timeout))return OFSN_ERR_INVALID_ARG;auto state=find(core->impl().registry,core->impl().cancellations,id);if(!state)return OFSN_ERR_NOT_INITIALIZED;std::unique_lock<std::mutex> lock(state->mutex);if(!state->condition.wait_for(lock,timeout,[&]{return state->requested.load()||core->impl().shuttingDown.load();}))return OFSN_ERR_TIMEOUT;return core->impl().shuttingDown.load()?OFSN_ERR_NOT_INITIALIZED:OFSN_OK;}
std::int32_t executorRunOne(ExecutionCore* core,std::uint64_t id,std::int32_t* out) noexcept{if(!out)return OFSN_ERR_NULL_PTR;auto state=find(core->impl().registry,core->impl().executors,id);if(!state)return OFSN_ERR_NOT_INITIALIZED;std::shared_ptr<TaskStateData> task;{std::lock_guard<std::mutex> lock(state->mutex);if(state->terminated)return OFSN_ERR_NOT_INITIALIZED;if(state->queue.empty()){*out=0;return OFSN_OK;}task=state->queue.front();state->queue.pop_front();}executeTask(core->impl().callbackInvoker,task);state->condition.notify_all();*out=1;return OFSN_OK;}
std::int32_t executorShutdown(ExecutionCore* core,std::uint64_t id) noexcept{auto state=find(core->impl().registry,core->impl().executors,id);if(!state)return OFSN_ERR_NOT_INITIALIZED;{std::lock_guard<std::mutex> lock(state->mutex);state->shutdown=true;}state->condition.notify_all();for(auto& worker:state->workers)if(worker.joinable())worker.join();return OFSN_OK;}
std::int32_t taskGetState(ExecutionCore* core,std::uint64_t id,std::int32_t* out) noexcept{if(!out)return OFSN_ERR_NULL_PTR;auto task=find(core->impl().registry,core->impl().tasks,id);if(!task)return OFSN_ERR_NOT_INITIALIZED;std::lock_guard<std::mutex> lock(task->mutex);*out=task->state;return OFSN_OK;}
std::int32_t taskRequestCancellation(ExecutionCore* core, std::uint64_t id) noexcept {
  auto task = find(core->impl().registry, core->impl().tasks, id);
  if (!task) return OFSN_ERR_NOT_INITIALIZED;
  task->cancellation->requested = true;
  task->cancellation->condition.notify_all();
  bool removedFromQueue = false;
  if (const auto& executor = task->executor) {
    std::lock_guard<std::mutex> lock(executor->mutex);
    const auto queued = std::find(executor->queue.begin(), executor->queue.end(), task);
    if (queued != executor->queue.end()) {
      executor->queue.erase(queued);
      removedFromQueue = true;
    }
  }
  if (removedFromQueue) {
    std::lock_guard<std::mutex> lock(task->mutex);
    task->state = kTaskCancelled;
    task->condition.notify_all();
  }
  return OFSN_OK;
}
std::int32_t futureWait(ExecutionCore* core,std::uint64_t id,std::int64_t seconds,std::int32_t nanos) noexcept{Nanoseconds timeout;if(!duration(seconds,nanos,&timeout))return OFSN_ERR_INVALID_ARG;auto future=find(core->impl().registry,core->impl().futures,id);if(!future)return OFSN_ERR_NOT_INITIALIZED;std::unique_lock<std::mutex> lock(future->task->mutex);if(!future->task->condition.wait_for(lock,timeout,[&]{return terminal(future->task->state)||core->impl().shuttingDown.load();}))return OFSN_ERR_TIMEOUT;return core->impl().shuttingDown.load()?OFSN_ERR_NOT_INITIALIZED:OFSN_OK;}
std::int32_t futureGetState(ExecutionCore* core,std::uint64_t id,std::int32_t* out) noexcept{if(!out)return OFSN_ERR_NULL_PTR;auto future=find(core->impl().registry,core->impl().futures,id);if(!future)return OFSN_ERR_NOT_INITIALIZED;std::lock_guard<std::mutex> lock(future->task->mutex);*out=future->task->state;return OFSN_OK;}
std::int32_t futureTakeResult(ExecutionCore* core,std::uint64_t id,WorkResult* out,std::uint64_t* token) noexcept{try{if(!out||!token)return OFSN_ERR_NULL_PTR;auto future=find(core->impl().registry,core->impl().futures,id);if(!future)return OFSN_ERR_NOT_INITIALIZED;std::lock_guard<std::mutex> lock(future->task->mutex);if(future->task->state==kTaskFailed)return future->task->failure;if(future->task->state!=kTaskCompleted||!future->task->result||future->task->resultTaken)return OFSN_ERR_NOT_INITIALIZED;*out=*future->task->result;*token=id;return OFSN_OK;}catch(...){return ofsl::runtime::statusFromException(std::current_exception());}}
std::int32_t futureTakeResultCommit(ExecutionCore* core,std::uint64_t id,std::uint64_t token) noexcept{if(token==0||token!=id)return OFSN_ERR_INVALID_ARG;auto future=find(core->impl().registry,core->impl().futures,id);if(!future)return OFSN_ERR_NOT_INITIALIZED;std::lock_guard<std::mutex> lock(future->task->mutex);if(future->task->state!=kTaskCompleted||!future->task->result||future->task->resultTaken)return OFSN_ERR_BUSY;future->task->resultTaken=true;return OFSN_OK;}
std::int32_t threadJoin(ExecutionCore* core,std::uint64_t id,WorkResult* out,std::uint64_t* token) noexcept{
  try {
    if(!out||!token)return OFSN_ERR_NULL_PTR;
    auto state=find(core->impl().registry,core->impl().threads,id);
    if(!state)return OFSN_ERR_NOT_INITIALIZED;
    std::thread worker;
    {
      std::unique_lock<std::mutex> lock(state->mutex);
      if(state->state==kThreadDetached||state->state==kThreadJoined)return OFSN_ERR_NOT_INITIALIZED;
      if(state->joinReserved){
        state->condition.wait(lock,[&]{return !state->joinReserved;});
        if(state->state==kThreadDetached||state->state==kThreadJoined)return OFSN_ERR_NOT_INITIALIZED;
      }
      if(!state->joinPerformed){
        if(!state->worker.joinable())return OFSN_ERR_NOT_INITIALIZED;
        if(state->worker.get_id()==std::this_thread::get_id())return OFSN_ERR_BUSY;
        state->joinReserved=true;
        worker=std::move(state->worker);
      }
    }
    try {
      if(worker.joinable())worker.join();
    } catch(...) {
      std::lock_guard<std::mutex> lock(state->mutex);
      if(worker.joinable())state->worker=std::move(worker);
      state->joinReserved=false;
      state->condition.notify_all();
      throw;
    }
    std::unique_lock<std::mutex> lock(state->mutex);
    if(state->joinReserved){
      state->joinReserved=false;
      state->joinPerformed=true;
      state->condition.notify_all();
    }
    if(state->failure!=OFSN_OK){state->state=kThreadJoined;return state->failure;}
    if(!state->result){state->state=kThreadJoined;return OFSN_ERR_INTERNAL;}
    *out=*state->result;
    *token=id;
    return OFSN_OK;
  }catch(...){return ofsl::runtime::statusFromException(std::current_exception());}
}
std::int32_t threadJoinCommit(ExecutionCore* core,std::uint64_t id,std::uint64_t token) noexcept{if(token==0||token!=id)return OFSN_ERR_INVALID_ARG;auto state=find(core->impl().registry,core->impl().threads,id);if(!state)return OFSN_ERR_NOT_INITIALIZED;std::lock_guard<std::mutex> lock(state->mutex);if(!state->joinPerformed||state->state==kThreadJoined||state->state==kThreadDetached||!state->result)return OFSN_ERR_BUSY;state->state=kThreadJoined;return OFSN_OK;}
std::int32_t threadDetach(ExecutionCore* core,std::uint64_t id) noexcept{
  try {
    auto state=find(core->impl().registry,core->impl().threads,id);
    if(!state)return OFSN_ERR_NOT_INITIALIZED;
    std::thread worker;
    {
      std::lock_guard<std::mutex> lock(state->mutex);
      if(state->joinReserved||state->joinPerformed||!state->worker.joinable()||state->state==kThreadJoined||state->state==kThreadDetached)return OFSN_ERR_NOT_INITIALIZED;
      worker=std::move(state->worker);
      state->state=kThreadDetached;
    }
    worker.detach();
    return OFSN_OK;
  }catch(...){return ofsl::runtime::statusFromException(std::current_exception());}
}
std::int32_t threadGetState(ExecutionCore* core,std::uint64_t id,std::int32_t* out) noexcept{if(!out)return OFSN_ERR_NULL_PTR;auto state=find(core->impl().registry,core->impl().threads,id);if(!state)return OFSN_ERR_NOT_INITIALIZED;std::lock_guard<std::mutex> lock(state->mutex);*out=state->state;return OFSN_OK;}
std::int32_t threadGetIdentifier(ExecutionCore* core,std::uint64_t id,std::uint64_t* out) noexcept{if(!out)return OFSN_ERR_NULL_PTR;auto state=find(core->impl().registry,core->impl().threads,id);if(!state)return OFSN_ERR_NOT_INITIALIZED;std::lock_guard<std::mutex> lock(state->mutex);*out=state->identifier;return OFSN_OK;}
std::int32_t getCurrentThreadIdentifier(ExecutionCore*,std::uint64_t* out) noexcept{if(!out)return OFSN_ERR_NULL_PTR;*out=threadIdentifier(std::this_thread::get_id());return OFSN_OK;}
std::int32_t yieldThread(ExecutionCore*) noexcept{std::this_thread::yield();return OFSN_OK;}
std::int32_t sleep(ExecutionCore*,std::int64_t seconds,std::int32_t nanos) noexcept{Nanoseconds value;if(!duration(seconds,nanos,&value))return OFSN_ERR_INVALID_ARG;std::this_thread::sleep_for(value);return OFSN_OK;}
std::int32_t getHardwareConcurrency(ExecutionCore*,std::uint32_t* out) noexcept{if(!out)return OFSN_ERR_NULL_PTR;*out=std::thread::hardware_concurrency();return OFSN_OK;}
std::int32_t capabilityQuery(ExecutionCore*,std::uint32_t capability,std::uint64_t* version,std::int32_t* supported) noexcept{
  if(!version||!supported)return OFSN_ERR_NULL_PTR;
  if(capability<9||capability>12)return OFSN_ERR_INVALID_ARG;
  *version=(UINT64_C(0)<<32U)|(UINT64_C(7)<<16U);
  *supported=(capability==12&&!ofsl::runtime::WorkerProvider::supported())?0:1;
  return OFSN_OK;
}

void ExecutionCore::finishCleanup() noexcept {
  std::lock_guard<std::mutex> lock(impl_->shutdownMutex);
  impl_->shuttingDown.store(false, std::memory_order_release);
  impl_->shutdownComplete = false;
  impl_->shutdownCondition.notify_all();
}

std::int32_t cancelIdCreate(std::uint64_t* outTokenId) noexcept {
  return ofsl::runtime::cancelIdCreate(outTokenId);
}

std::int32_t cancelIdTrigger(std::uint64_t tokenId, std::int32_t* outTriggered) noexcept {
  return ofsl::runtime::cancelIdTrigger(tokenId, outTriggered);
}

std::int32_t cancelIdIsTriggered(std::uint64_t tokenId, std::int32_t* outTriggered) noexcept {
  return ofsl::runtime::cancelIdIsTriggeredLocal(tokenId, outTriggered);
}

std::int32_t cancelIdRelease(std::uint64_t tokenId) noexcept {
  return ofsl::runtime::cancelIdRelease(tokenId);
}

void cancelIdCleanupAll() noexcept {
  ofsl::runtime::cancelIdCleanupAll();
}

std::int32_t streamDefaultBudgetInfo(std::int32_t isWasm, StreamBudgetInfo* outBudget) noexcept {
  static_cast<void>(isWasm);
  if (outBudget == nullptr) return OFSN_ERR_NULL_PTR;
  outBudget->defaultChunkBytes = 65536U;
  outBudget->recommendedMaxChunkBytes = 1048576U;
  outBudget->maxBufferedBytes = 4194304U;
  outBudget->wasmHardMaxBufferedBytes = 16777216U;
  outBudget->hardSingleChunkMaxBytes = 67108864U;
  return OFSN_OK;
}

}  // namespace ofsl::execution
