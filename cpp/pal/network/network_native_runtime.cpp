// @aiep ofsl-network-production-capability-expansion-plan#feature/runtime
#include "network_native_runtime.hpp"
#include "network_native_runtime_test_access.hpp"
#include "libcurl_uv_multi_test_access.hpp"

#include "libcurl_uv_multi.hpp"

#include <atomic>
#include <chrono>
#include <condition_variable>
#include <exception>
#include <memory>
#include <mutex>
#include <new>
#include <stdexcept>
#include <thread>
#include <unordered_map>
#include <utility>

// 本网络共享二进制单元（ofsl_network_native_runtime）通过内嵌模式复用唯一 ofsn_async_executor，
// 严守单二进制单元唯一 uv_loop_t（P9），且避免在 Windows WINDOWS_EXPORT_ALL_SYMBOLS 下与业务模块符号冲突。
#define OFSL_ASYNC_EXECUTOR_INTERNAL_EMBED 1
#if !defined(OFSL_RUNTIME_USE_LIBUV)
#define OFSL_RUNTIME_USE_LIBUV 1
#endif
#include "../../runtime/ofsn_async_executor.cpp"

extern "C" {

std::uint32_t ofsn_network_runtime_abi_major() noexcept {
  return ofsl::network::pal::kNetworkRuntimeAbiMajor;
}

const char* ofsn_network_runtime_build_id() noexcept {
  return OFSL_NETWORK_RUNTIME_BUILD_ID;
}

}  // extern "C"

namespace ofsl::network::pal {
namespace {

struct LibcurlConnectionCacheKeyHash final {
  [[nodiscard]] std::size_t operator()(const LibcurlConnectionCacheKey& key) const noexcept {
    std::size_t value = 0U;
    const auto combine = [&value](const std::string& part) {
      const auto hash = std::hash<std::string>{}(part);
      value ^= hash + 0x9e3779b9U + (value << 6U) + (value >> 2U);
    };
    combine(key.origin);
    combine(key.credentialIdentity);
    combine(key.proxyIdentity);
    value ^= std::hash<const void*>{}(key.contextIdentity.get()) + 0x9e3779b9U + (value << 6U) + (value >> 2U);
    combine(key.trustIdentity);
    combine(key.routingAndTlsIdentity);
    return value;
  }
};

struct LibcurlMultiCache final {
  struct Entry final {
    std::shared_ptr<LibcurlUvMulti> bridge;
    std::chrono::steady_clock::time_point expiresAt;
  };

  std::shared_ptr<ofsl::runtime::ContextCacheInvalidationState> invalidationState =
      std::make_shared<ofsl::runtime::ContextCacheInvalidationState>();
  std::mutex mutex;
  std::condition_variable changed;
  std::unordered_map<LibcurlConnectionCacheKey, Entry, LibcurlConnectionCacheKeyHash> entries;
  std::jthread reaper;
  bool reaperRunning = false;
  bool reaperStopping = false;

  LibcurlMultiCache() {
    invalidationState->owner = this;
    invalidationState->callback = &LibcurlMultiCache::onContextInvalidated;
  }

  ~LibcurlMultiCache() {
    {
      std::lock_guard lock(invalidationState->mutex);
      invalidationState->owner = nullptr;
      invalidationState->callback = nullptr;
    }
    std::jthread reaperToJoin;
    std::vector<std::shared_ptr<LibcurlUvMulti>> retired;
    {
      std::lock_guard lock(mutex);
      if (reaper.joinable()) {
        reaper.request_stop();
        changed.notify_all();
        reaperToJoin = std::move(reaper);
      }
      retired.reserve(entries.size());
      for (auto& [_, entry] : entries) retired.push_back(std::move(entry.bridge));
      entries.clear();
    }
    if (reaperToJoin.joinable()) reaperToJoin.join();
    retired.clear();
  }

  void reap(std::stop_token stop) {
    std::unique_lock lock(mutex);
    while (!stop.stop_requested()) {
      if (entries.empty()) {
        reaperRunning = false;
        return;
      }
      auto next = entries.begin()->second.expiresAt;
      for (const auto& [_, entry] : entries) next = (std::min)(next, entry.expiresAt);
      changed.wait_until(lock, next, [&] { return stop.stop_requested(); });
      if (stop.stop_requested()) break;
      const auto now = std::chrono::steady_clock::now();
      std::vector<std::shared_ptr<LibcurlUvMulti>> retired;
      for (auto iterator = entries.begin(); iterator != entries.end();) {
        const auto identityExpired = iterator->first.contextIdentity != nullptr
            && !ofsl::runtime::contextCacheIdentityAlive(iterator->first.contextIdentity);
        if (iterator->second.expiresAt > now && !identityExpired) {
          ++iterator;
          continue;
        }
        if (iterator->second.bridge.use_count() > 1L) {
          iterator->second.expiresAt = now + std::chrono::seconds(15);
          ++iterator;
          continue;
        }
        retired.push_back(std::move(iterator->second.bridge));
        iterator = entries.erase(iterator);
      }
      lock.unlock();
      retired.clear();
      lock.lock();
    }
    reaperRunning = false;
  }

  static void onContextInvalidated(
      void* owner,
      const ofsl::runtime::ContextCacheIdentity* identity) noexcept {
    if (owner != nullptr) {
      static_cast<LibcurlMultiCache*>(owner)->invalidate(identity);
    }
  }

  void invalidate(const ofsl::runtime::ContextCacheIdentity* identity) noexcept {
    if (identity == nullptr) return;
    std::vector<std::shared_ptr<LibcurlUvMulti>> retired;
    std::jthread reaperToJoin;
    {
      std::lock_guard lock(mutex);
      const auto now = std::chrono::steady_clock::now();
      for (auto iterator = entries.begin(); iterator != entries.end();) {
        if (iterator->first.contextIdentity.get() != identity) {
          ++iterator;
          continue;
        }
        if (iterator->second.bridge.use_count() > 1L) {
          iterator->second.expiresAt = now;
          ++iterator;
          continue;
        }
        retired.push_back(std::move(iterator->second.bridge));
        iterator = entries.erase(iterator);
      }
      if (entries.empty() && reaper.joinable()
          && reaper.get_id() != std::this_thread::get_id()) {
        reaper.request_stop();
        reaperStopping = true;
        changed.notify_all();
        reaperToJoin = std::move(reaper);
      } else {
        changed.notify_all();
      }
    }
    retired.clear();
    if (reaperToJoin.joinable()) {
      reaperToJoin.join();
      std::lock_guard lock(mutex);
      reaperStopping = false;
      changed.notify_all();
    }
  }
};

[[nodiscard]] std::shared_ptr<LibcurlUvMulti> makeRuntimeBridgeLease(
    const std::shared_ptr<LibcurlUvMulti>& bridge,
    const std::shared_ptr<ofsl::runtime::ContextCacheInvalidationState>& invalidationState,
    const std::shared_ptr<const ofsl::runtime::ContextCacheIdentity>& identity) {
  auto ownedBridge = bridge;
  return std::shared_ptr<LibcurlUvMulti>(
      bridge.get(),
      [ownedBridge = std::move(ownedBridge),
       weakState = std::weak_ptr<ofsl::runtime::ContextCacheInvalidationState>(invalidationState),
       identity](LibcurlUvMulti*) mutable noexcept {
        ownedBridge.reset();
        if (ofsl::runtime::contextCacheIdentityAlive(identity)) return;
        const auto state = weakState.lock();
        if (!state) return;
        std::lock_guard lock(state->mutex);
        if (state->owner != nullptr && state->callback != nullptr) {
          state->callback(state->owner, identity.get());
        }
      });
}

[[nodiscard]] LibcurlMultiCache& libcurlMultiCache() noexcept {
  // WHY：runtime 独占有界 idle cache；淘汰线程只释放 bridge，所有 libuv/curl 关闭仍回到 owner loop。
  (void)networkNativeRuntime();
  static LibcurlMultiCache cache;
  return cache;
}

}  // namespace

std::shared_ptr<LibcurlUvMulti> acquireRuntimeLibcurlMulti(LibcurlConnectionCacheKey key) {
  auto& cache = libcurlMultiCache();
  std::jthread reaperToJoin;
  std::unique_lock lock(cache.mutex);
  for (;;) {
    cache.changed.wait(lock, [&] { return !cache.reaperStopping; });
    if (!cache.reaper.joinable() || cache.reaperRunning) break;
    cache.reaperStopping = true;
    reaperToJoin = std::move(cache.reaper);
    lock.unlock();
    reaperToJoin.join();
    lock.lock();
    cache.reaperStopping = false;
    cache.changed.notify_all();
  }
  if (!cache.reaper.joinable()) {
    cache.reaperRunning = true;
    cache.reaper = std::jthread([&cache](std::stop_token stop) { cache.reap(stop); });
  }
  if (key.contextIdentity) {
    ofsl::runtime::bindContextCacheInvalidation(key.contextIdentity, cache.invalidationState);
  }
  const auto identity = key.contextIdentity;
  const auto now = std::chrono::steady_clock::now();
  constexpr auto idleLifetime = std::chrono::seconds(15);
  if (const auto iterator = cache.entries.find(key); iterator != cache.entries.end()) {
    iterator->second.expiresAt = now + idleLifetime;
    cache.changed.notify_all();
    return makeRuntimeBridgeLease(iterator->second.bridge, cache.invalidationState, key.contextIdentity);
  }
  constexpr std::size_t maximumEntries = 32U;
  if (cache.entries.size() >= maximumEntries) {
    auto oldest = cache.entries.end();
    for (auto iterator = cache.entries.begin(); iterator != cache.entries.end(); ++iterator) {
      if (iterator->second.bridge.use_count() != 1L) continue;
      if (oldest == cache.entries.end() || iterator->second.expiresAt < oldest->second.expiresAt) {
        oldest = iterator;
      }
    }
    if (oldest == cache.entries.end()) {
      throw NetworkProviderError(OFSN_ERR_RESOURCE_EXHAUSTED,
                                 "Native Network libcurl connection cache 已达到受管上限");
    }
    cache.entries.erase(oldest);
  }
  auto bridge = std::make_shared<LibcurlUvMulti>();
  cache.entries.insert_or_assign(std::move(key), LibcurlMultiCache::Entry{bridge, now + idleLifetime});
  cache.changed.notify_all();
  return makeRuntimeBridgeLease(bridge, cache.invalidationState, identity);
}

NetworkNativeRuntime::~NetworkNativeRuntime() noexcept {
  // 底层事件循环由本单元常驻 ofsn_async_executor 托管，避免 Windows DLL_PROCESS_DETACH Loader Lock 死锁。
  std::lock_guard lock(mutex_);
  accepting_ = false;
  stopping_ = false;
  loopInitialized_ = false;
  loopCloseStatus_ = 0;
}

NetworkNativeRuntime& NetworkNativeRuntime::instance() noexcept {
  // WHY：仅维护 Lease 计数与任务边界；底层唯一 uv_loop_t 归属本单元 ofsn_async_executor。
  static NetworkNativeRuntime runtime;
  return runtime;
}

NetworkNativeRuntimeTestState networkNativeRuntimeTestStateForTest() noexcept {
  auto state = networkNativeRuntime().testStateForTest();
  auto& cache = libcurlMultiCache();
  std::lock_guard lock(cache.mutex);
  state.cacheEntries = cache.entries.size();
  state.reaperRunning = cache.reaperRunning || cache.reaperStopping;
  return state;
}

class LibcurlUvMultiTestAccess final {
public:
  static void installWaitHooks(
      LibcurlUvMulti& multi,
      std::function<void()> beforeWait,
      std::function<void()> wakeupProcessed) {
    multi.beforeWaitForTest_ = std::move(beforeWait);
    multi.wakeupProcessedForTest_ = std::move(wakeupProcessed);
  }

  static void clearHooks(LibcurlUvMulti& multi) {
    multi.runtimeLease_.invoke([&multi](uv_loop_t&) {
      multi.beforeWaitForTest_ = {};
      multi.wakeupProcessedForTest_ = {};
      multi.beforeCloseWaitForTest_ = {};
      multi.closeCompletedForTest_ = {};
      multi.beforeFinishCloseForTest_ = {};
    });
  }

  static void installCloseHooks(
      LibcurlUvMulti& multi,
      std::function<void()> beforeFinishClose,
      std::function<void()> beforeCloseWait,
      std::function<void()> closeCompleted) {
    multi.beforeFinishCloseForTest_ = std::move(beforeFinishClose);
    multi.beforeCloseWaitForTest_ = std::move(beforeCloseWait);
    multi.closeCompletedForTest_ = std::move(closeCompleted);
  }

  static void rescueCloseWaiter(LibcurlUvMulti& multi) noexcept {
    multi.closeChanged_.notify_all();
  }
};

void verifyLibcurlUvMultiWakeupForTest() {
  LibcurlUvMulti multi;
  std::mutex mutex;
  std::condition_variable changed;
  bool beforeWait = false;
  bool releaseWaiter = false;
  bool wakeupProcessed = false;
  bool waiterCompleted = false;
  LibcurlUvMultiTestAccess::installWaitHooks(
      multi,
      [&] {
        std::unique_lock lock(mutex);
        beforeWait = true;
        changed.notify_all();
        changed.wait(lock, [&] { return releaseWaiter; });
      },
      [&] {
        std::lock_guard lock(mutex);
        wakeupProcessed = true;
        changed.notify_all();
      });

  std::atomic<bool> ready{false};
  std::exception_ptr failure;
  std::thread waiter([&] {
    try {
      multi.waitUntil(
          [&] { return ready.load(std::memory_order_acquire); },
          2000U,
          [] {});
    } catch (...) {
      failure = std::current_exception();
    }
    std::lock_guard lock(mutex);
    waiterCompleted = true;
    changed.notify_all();
  });

  {
    std::unique_lock lock(mutex);
    if (!changed.wait_for(lock, std::chrono::seconds(1), [&] { return beforeWait; })) {
      releaseWaiter = true;
      changed.notify_all();
      lock.unlock();
      waiter.join();
      LibcurlUvMultiTestAccess::clearHooks(multi);
      throw NetworkProviderError(OFSN_ERR_INTERNAL, "libcurl/libuv fixture 未到达等待窗口");
    }
  }
  ready.store(true, std::memory_order_release);
  multi.wakeup();
  {
    std::unique_lock lock(mutex);
    if (!changed.wait_for(lock, std::chrono::seconds(1), [&] { return wakeupProcessed; })) {
      releaseWaiter = true;
      changed.notify_all();
      lock.unlock();
      waiter.join();
      LibcurlUvMultiTestAccess::clearHooks(multi);
      throw NetworkProviderError(OFSN_ERR_INTERNAL, "libcurl/libuv async wakeup 未进入真实 loop callback");
    }
    releaseWaiter = true;
    changed.notify_all();
  }

  bool completedWithinBudget = false;
  {
    std::unique_lock lock(mutex);
    completedWithinBudget = changed.wait_for(
        lock, std::chrono::milliseconds(200), [&] { return waiterCompleted; });
  }
  if (!completedWithinBudget) multi.wakeup();
  waiter.join();
  LibcurlUvMultiTestAccess::clearHooks(multi);
  if (!completedWithinBudget) {
    throw NetworkProviderError(OFSN_ERR_TIMEOUT, "libcurl/libuv wakeup 在等待窗口内丢失");
  }
  if (failure) std::rethrow_exception(failure);
}

void verifyLibcurlUvMultiCloseWaitForTest() {
  auto multi = std::make_unique<LibcurlUvMulti>();
  auto* rawMulti = multi.get();
  std::mutex mutex;
  std::condition_variable changed;
  bool beforeCloseWait = false;
  bool releaseCloser = false;
  bool closeCallbackBlocked = false;
  bool releaseCloseCallbacks = false;
  bool closeCallbacksCompleted = false;
  bool closeCompleted = false;
  LibcurlUvMultiTestAccess::installCloseHooks(
      *rawMulti,
      [&] {
        std::unique_lock lock(mutex);
        closeCallbackBlocked = true;
        changed.notify_all();
        changed.wait(lock, [&] { return releaseCloseCallbacks; });
      },
      [&] {
        std::unique_lock lock(mutex);
        beforeCloseWait = true;
        changed.notify_all();
        changed.wait(lock, [&] { return releaseCloser; });
      },
      [&] {
        std::lock_guard lock(mutex);
        closeCallbacksCompleted = true;
        changed.notify_all();
      });

  std::thread closer([&] {
    multi.reset();
    std::lock_guard lock(mutex);
    closeCompleted = true;
    changed.notify_all();
  });

  {
    std::unique_lock lock(mutex);
    if (!changed.wait_for(lock, std::chrono::seconds(1), [&] {
          return closeCallbackBlocked && beforeCloseWait;
        })) {
      releaseCloser = true;
      releaseCloseCallbacks = true;
      changed.notify_all();
      lock.unlock();
      closer.join();
      throw NetworkProviderError(OFSN_ERR_INTERNAL, "libcurl/libuv close fixture 未同时冻结 callback 与 waiter");
    }
    releaseCloseCallbacks = true;
    changed.notify_all();
    if (!changed.wait_for(lock, std::chrono::seconds(1), [&] { return closeCallbacksCompleted; })) {
      releaseCloser = true;
      changed.notify_all();
      lock.unlock();
      closer.join();
      throw NetworkProviderError(OFSN_ERR_INTERNAL, "libcurl/libuv close callback 未排空");
    }
    releaseCloser = true;
    changed.notify_all();
  }

  bool completedWithinBudget = false;
  {
    std::unique_lock lock(mutex);
    completedWithinBudget = changed.wait_for(
        lock, std::chrono::milliseconds(200), [&] { return closeCompleted; });
  }
  if (!completedWithinBudget) LibcurlUvMultiTestAccess::rescueCloseWaiter(*rawMulti);
  closer.join();
  if (!completedWithinBudget) {
    throw NetworkProviderError(OFSN_ERR_TIMEOUT, "libcurl/libuv close wakeup 在等待窗口内丢失");
  }
}

NetworkNativeRuntime::Lease NetworkNativeRuntime::acquire() {
  std::unique_lock lock(mutex_);
  changed_.wait(lock, [this] { return !stopping_; });
  if (!loopInitialized_) {
    lock.unlock();
    void* const loopPtr = ofsl::runtime::embedded::asyncExecutorLoop();
    lock.lock();
    changed_.wait(lock, [this] { return !stopping_; });
    if (loopPtr == nullptr) {
      throw NetworkProviderError(OFSN_ERR_INTERNAL, "Native Network runtime 启动失败");
    }
    loopInitialized_ = true;
    accepting_ = true;
    loopCloseStatus_ = UV_EBUSY;
  }
  if (!accepting_) {
    throw NetworkProviderError(OFSN_ERR_INTERNAL, "Native Network runtime 启动失败");
  }
  activeLeases_.fetch_add(1, std::memory_order_acq_rel);
  return Lease(this);
}

uv_loop_t* NetworkNativeRuntime::currentLoop() const noexcept {
  return static_cast<uv_loop_t*>(ofsl::runtime::embedded::asyncExecutorLoop());
}

NetworkNativeRuntime::Lease::Lease(Lease&& other) noexcept : owner_(other.owner_) {
  other.owner_ = nullptr;
}

NetworkNativeRuntime::Lease& NetworkNativeRuntime::Lease::operator=(Lease&& other) noexcept {
  if (this == &other) return *this;
  if (owner_ != nullptr) owner_->release();
  owner_ = other.owner_;
  other.owner_ = nullptr;
  return *this;
}

NetworkNativeRuntime::Lease::~Lease() noexcept {
  if (owner_ != nullptr) owner_->release();
}

bool NetworkNativeRuntime::Lease::isLoopThread() const noexcept {
  return owner_ != nullptr && owner_->isLoopThread();
}

void NetworkNativeRuntime::Lease::dispatch(std::function<void(uv_loop_t&)> task) const {
  if (owner_ == nullptr) {
    throw NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "Native Network runtime lease 已释放");
  }
  owner_->dispatch(std::move(task));
}

bool NetworkNativeRuntime::isLoopThread() const noexcept {
  return ofsl::runtime::embedded::isAsyncExecutorLoopThread();
}

NetworkNativeRuntimeTestState NetworkNativeRuntime::testStateForTest() const noexcept {
  std::lock_guard lock(mutex_);
  return {
      activeLeases_.load(std::memory_order_acquire),
      loopCloseStatus_,
      loopInitialized_,
      accepting_,
      stopping_,
  };
}

void NetworkNativeRuntime::invokeSync(SyncCallback callback, void* userData, bool cleanup) {
  if (callback == nullptr) {
    throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "Native Network runtime dispatch task 为空");
  }
  {
    std::lock_guard lock(mutex_);
    if (!cleanup && (!accepting_ || stopping_)) {
      throw NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "Native Network runtime 已停止接收任务");
    }
    if (cleanup && !loopInitialized_ && activeLeases_.load(std::memory_order_acquire) == 0U) {
      throw NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "Native Network runtime 已停止接收任务");
    }
    if (!cleanup && queuedTasks_ >= kMaximumQueuedTasks) {
      throw NetworkProviderError(OFSN_ERR_RESOURCE_EXHAUSTED, "Native Network runtime dispatch 队列已满");
    }
    ++queuedTasks_;
  }
  struct SyncFrame final {
    SyncCallback callback;
    void* userData;
  } frame{callback, userData};
  const ofsn_status_t status = ofsl::runtime::embedded::runOnAsyncExecutorLoop(
      [](void* opaqueLoop, void* rawFrame) noexcept {
        auto* f = static_cast<SyncFrame*>(rawFrame);
        auto* loop = static_cast<uv_loop_t*>(opaqueLoop);
        if (f != nullptr && loop != nullptr && f->callback != nullptr) {
          f->callback(*loop, f->userData);
        }
      },
      &frame);
  {
    std::lock_guard lock(mutex_);
    if (queuedTasks_ > 0U) --queuedTasks_;
    if (queuedTasks_ == 0U) changed_.notify_all();
  }
  if (status != OFSN_OK) {
    throw NetworkProviderError(status, "Native Network runtime 无法唤醒 loop");
  }
}

void NetworkNativeRuntime::dispatch(Task task) {
  if (!task) throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "Native Network runtime dispatch task 为空");
  {
    std::lock_guard lock(mutex_);
    if (!accepting_ || stopping_) {
      throw NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "Native Network runtime 已停止接收任务");
    }
    if (queuedTasks_ >= kMaximumQueuedTasks) {
      throw NetworkProviderError(OFSN_ERR_RESOURCE_EXHAUSTED, "Native Network runtime dispatch 队列已满");
    }
    ++queuedTasks_;
  }
  struct DispatchedTask final {
    NetworkNativeRuntime* owner;
    Task task;
  };
  auto* item = new (std::nothrow) DispatchedTask{this, std::move(task)};
  if (item == nullptr) {
    std::lock_guard lock(mutex_);
    if (queuedTasks_ > 0U) --queuedTasks_;
    if (queuedTasks_ == 0U) changed_.notify_all();
    throw NetworkProviderError(OFSN_ERR_RESOURCE_EXHAUSTED, "Native Network runtime dispatch 内存耗尽");
  }
  const ofsn_status_t status = ofsl::runtime::embedded::dispatchToAsyncExecutorLoop(
      [](void* opaqueLoop, void* rawItem) noexcept {
        auto* node = static_cast<DispatchedTask*>(rawItem);
        auto* loop = static_cast<uv_loop_t*>(opaqueLoop);
        if (node == nullptr) return;
        try {
          if (loop != nullptr && node->task) node->task(*loop);
        } catch (...) {
          // 异步回调不能跨 C ABI 传播异常。
        }
        NetworkNativeRuntime* const owner = node->owner;
        delete node;
        if (owner != nullptr) {
          std::lock_guard lock(owner->mutex_);
          if (owner->queuedTasks_ > 0U) --owner->queuedTasks_;
          if (owner->queuedTasks_ == 0U) owner->changed_.notify_all();
        }
      },
      item);
  if (status != OFSN_OK) {
    delete item;
    std::lock_guard lock(mutex_);
    if (queuedTasks_ > 0U) --queuedTasks_;
    if (queuedTasks_ == 0U) changed_.notify_all();
    throw NetworkProviderError(OFSN_ERR_INTERNAL, "Native Network runtime 无法唤醒 loop");
  }
}

void NetworkNativeRuntime::release() noexcept {
  {
    std::lock_guard lock(mutex_);
    const auto previous = activeLeases_.fetch_sub(1, std::memory_order_acq_rel);
    if (previous == 0U) {
      activeLeases_.store(0, std::memory_order_release);
      return;
    }
    if (previous != 1U) return;
    accepting_ = false;
    stopping_ = true;
  }
  const auto finishTeardown = [](NetworkNativeRuntime* self) noexcept {
    std::lock_guard lock(self->mutex_);
    if (self->activeLeases_.load(std::memory_order_acquire) == 0U) {
      self->loopInitialized_ = false;
      self->accepting_ = false;
      self->stopping_ = false;
      self->loopCloseStatus_ = 0;
    }
    self->changed_.notify_all();
  };
  if (ofsl::runtime::embedded::isAsyncExecutorLoopThread()) {
    // WHY：loop 线程不能同步阻塞等待自身，改由 FIFO 尾随任务在既有排空后更新租约空闲态。
    const ofsn_status_t st = ofsl::runtime::embedded::dispatchToAsyncExecutorLoop(
        [](void*, void* rawSelf) noexcept {
          auto* self = static_cast<NetworkNativeRuntime*>(rawSelf);
          if (self == nullptr) return;
          std::lock_guard lock(self->mutex_);
          if (self->activeLeases_.load(std::memory_order_acquire) == 0U) {
            self->loopInitialized_ = false;
            self->accepting_ = false;
            self->stopping_ = false;
            self->loopCloseStatus_ = 0;
          }
          self->changed_.notify_all();
        },
        this);
    if (st != OFSN_OK) finishTeardown(this);
    return;
  }
  // 经事件循环 FIFO 屏障排空所有此前投递的异步任务，保证零残余回调后置位空闲态。
  (void)ofsl::runtime::embedded::runOnAsyncExecutorLoop([](void*, void*) noexcept {}, nullptr);
  finishTeardown(this);
}

}  // namespace ofsl::network::pal
