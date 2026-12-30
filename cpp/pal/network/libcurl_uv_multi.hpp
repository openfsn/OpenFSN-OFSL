#ifndef OPENFSN_OFSL_CPP_PAL_NETWORK_LIBCURL_UV_MULTI_HPP_
#define OPENFSN_OFSL_CPP_PAL_NETWORK_LIBCURL_UV_MULTI_HPP_

// libcurl multi 只能由 libuv 的 socket/timer 回调驱动，避免回退到阻塞 easy API。

#if defined(_WIN32)
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#ifndef NOMINMAX
#define NOMINMAX
#endif
#endif

#include "network_native_runtime.hpp"
#include "network_provider.hpp"
#include "../../runtime/ofsn_context_internal.hpp"

#include <curl/curl.h>
#include <curl/multi.h>
#include <uv.h>

#include <algorithm>
#include <atomic>
#include <chrono>
#include <climits>
#include <condition_variable>
#include <cstdint>
#include <functional>
#include <memory>
#include <mutex>
#include <optional>
#include <string>
#include <unordered_map>
#include <utility>
#include <vector>

namespace ofsl::network::pal {

class LibcurlUvMultiTestAccess;

[[nodiscard]] inline long boundedLibcurlTimeoutMs(std::uint32_t timeoutMs) noexcept {
  constexpr auto maximum = static_cast<std::uint64_t>(LONG_MAX);
  const auto requested = static_cast<std::uint64_t>(timeoutMs);
  return static_cast<long>(requested > maximum ? maximum : requested);
}

inline void ensureLibcurlGlobalInitialization() {
  static std::once_flag once;
  static CURLcode status = CURLE_OK;
  std::call_once(once, [] {
    status = curl_global_init(CURL_GLOBAL_DEFAULT);
  });
  if (status != CURLE_OK) {
    throw NetworkProviderError(OFSN_ERR_INTERNAL, "libcurl 全局初始化失败");
  }
}

class LibcurlUvMulti final {
private:
  friend class LibcurlUvMultiTestAccess;

  struct SocketWaitState final {
    uv_poll_t poll{};
    std::mutex mutex;
    std::condition_variable changed;
    bool ready = false;
    bool open = false;
    bool closed = false;
    int status = 0;
  };

public:
  LibcurlUvMulti() : runtimeLease_(networkNativeRuntime().acquire()) {
    ensureLibcurlGlobalInitialization();
    try {
      runtimeLease_.invoke([this](uv_loop_t& loop) {
      loop_ = &loop;
      if (uv_timer_init(loop_, &timer_) != 0) {
        throw NetworkProviderError(OFSN_ERR_RESOURCE_EXHAUSTED, "libuv timer 初始化失败");
      }
      timer_.data = this;
      timerInitialized_ = true;
      if (uv_async_init(loop_, &wakeup_, &LibcurlUvMulti::onWakeup) != 0) {
        closeLoopHandles();
        throw NetworkProviderError(OFSN_ERR_RESOURCE_EXHAUSTED, "libuv async 初始化失败");
      }
      wakeup_.data = this;
      asyncInitialized_ = true;
      multi_ = curl_multi_init();
      if (multi_ == nullptr) {
        closeLoopHandles();
        throw NetworkProviderError(OFSN_ERR_RESOURCE_EXHAUSTED, "libcurl multi 初始化失败");
      }
      if (curl_multi_setopt(multi_, CURLMOPT_SOCKETFUNCTION, &LibcurlUvMulti::onSocket) != CURLM_OK
          || curl_multi_setopt(multi_, CURLMOPT_SOCKETDATA, this) != CURLM_OK
          || curl_multi_setopt(multi_, CURLMOPT_TIMERFUNCTION, &LibcurlUvMulti::onTimer) != CURLM_OK
          || curl_multi_setopt(multi_, CURLMOPT_TIMERDATA, this) != CURLM_OK
          || curl_multi_setopt(multi_, CURLMOPT_PIPELINING,
                               static_cast<long>(CURLPIPE_MULTIPLEX)) != CURLM_OK) {
        curl_multi_cleanup(multi_);
        multi_ = nullptr;
        closeLoopHandles();
        throw NetworkProviderError(OFSN_ERR_INTERNAL, "libcurl multi callback 配置失败");
      }
      });
    } catch (...) {
      waitForClosedHandles();
      throw;
    }
  }

  LibcurlUvMulti(const LibcurlUvMulti&) = delete;
  LibcurlUvMulti& operator=(const LibcurlUvMulti&) = delete;

  ~LibcurlUvMulti() noexcept {
    try {
      runtimeLease_.invokeCleanup([this](uv_loop_t&) {
        if (multi_ != nullptr) {
          for (const auto easy : attached_) (void)curl_multi_remove_handle(multi_, easy);
          attached_.clear();
          completions_.clear();
          (void)curl_multi_cleanup(multi_);
          multi_ = nullptr;
        }
        closeLoopHandles();
      });
      waitForClosedHandles();
    } catch (...) {
      // 析构路径不能让异常跨资源析构边界；lease 仍会执行最后一轮受控 shutdown。
    }
  }

  template <typename Function>
  auto invoke(Function&& function)
      -> std::invoke_result_t<std::decay_t<Function>&, CURLM*> {
    return runtimeLease_.invoke([this, callable = std::forward<Function>(function)](uv_loop_t&) mutable
        -> std::invoke_result_t<std::decay_t<Function>&, CURLM*> {
      return std::invoke(callable, multi_);
    });
  }

  void wakeup() noexcept {
    if (loop_ != nullptr && asyncInitialized_
        && !uv_is_closing(reinterpret_cast<uv_handle_t*>(&wakeup_))) {
      (void)uv_async_send(&wakeup_);
    }
  }

  void add(CURL* easy) {
    runtimeLease_.invoke([this, easy](uv_loop_t&) { addOnLoop(easy); });
  }

  void remove(CURL* easy) noexcept {
    try {
      runtimeLease_.invoke([this, easy](uv_loop_t&) { removeOnLoop(easy); });
    } catch (...) {
      // 释放中的 runtime 已拒绝新任务时，最后一个 lease 会统一关闭仍登记的 handle。
    }
  }

  void waitUntil(const std::function<bool()>& ready,
                 std::uint32_t timeoutMs,
                 const std::function<void()>& validate) {
    const auto deadline = std::chrono::steady_clock::now()
        + std::chrono::milliseconds(timeoutMs);
    for (;;) {
      std::uint64_t observedGeneration = 0U;
      {
        std::lock_guard lock(changedMutex_);
        observedGeneration = changeGeneration_;
      }
      if (ready()) {
        throwIfCallbackFailed();
        return;
      }
      validate();
      throwIfCallbackFailed();
      if (std::chrono::steady_clock::now() >= deadline) {
        throw NetworkProviderError(OFSN_ERR_TIMEOUT, "Native 网络 operation 超时");
      }
      runBeforeWaitForTest();
      std::unique_lock lock(changedMutex_);
      changed_.wait_until(lock, deadline, [this, observedGeneration] {
        return changeGeneration_ != observedGeneration;
      });
    }
  }

  void action(curl_socket_t socket, int events) {
    runtimeLease_.invoke([this, socket, events](uv_loop_t&) { actionOnLoop(socket, events); });
  }

  [[nodiscard]] int runningHandles() const noexcept {
    return runningHandles_.load(std::memory_order_acquire);
  }

  [[nodiscard]] std::optional<CURLcode> takeCompletion(CURL* easy) {
    return runtimeLease_.invoke([this, easy](uv_loop_t&) -> std::optional<CURLcode> {
      drainCompletionsOnLoop();
      const auto iterator = completions_.find(easy);
      if (iterator == completions_.end()) return std::nullopt;
      const auto result = iterator->second;
      completions_.erase(iterator);
      return result;
    });
  }

  void waitForSocket(curl_socket_t socket,
                     int events,
                     std::uint32_t timeoutMs,
                     const std::function<void()>& validate) {
    auto state = std::make_shared<SocketWaitState>();
    try {
      runtimeLease_.invoke([this, socket, events, state](uv_loop_t&) {
        if (uv_poll_init_socket(loop_, &state->poll, static_cast<uv_os_sock_t>(socket)) != 0) {
          throw NetworkProviderError(OFSN_ERR_INTERNAL, "libuv WebSocket socket 初始化失败");
        }
        state->poll.data = state.get();
        state->open = true;
        if (uv_poll_start(&state->poll, events, &LibcurlUvMulti::onSocketWait) != 0) {
          uv_close(reinterpret_cast<uv_handle_t*>(&state->poll), &LibcurlUvMulti::onSocketWaitClosed);
          throw NetworkProviderError(OFSN_ERR_INTERNAL, "libuv WebSocket socket 等待失败");
        }
      });
      const auto deadline = std::chrono::steady_clock::now()
          + std::chrono::milliseconds(timeoutMs);
      std::unique_lock lock(state->mutex);
      while (!state->ready) {
        validate();
        if (std::chrono::steady_clock::now() >= deadline) {
          throw NetworkProviderError(OFSN_ERR_TIMEOUT, "Native 网络 operation 超时");
        }
        state->changed.wait_until(lock, deadline);
      }
    } catch (...) {
      closeSocketWait(state);
      throw;
    }
    closeSocketWait(state);
    if (state->status < 0) {
      throw NetworkProviderError(OFSN_ERR_INTERNAL, "libuv WebSocket socket 事件失败");
    }
  }

private:
  void addOnLoop(CURL* easy) {
    if (easy == nullptr || multi_ == nullptr) {
      throw NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "libcurl multi 不可用");
    }
    const auto result = curl_multi_add_handle(multi_, easy);
    if (result != CURLM_OK) {
      throw NetworkProviderError(OFSN_ERR_INTERNAL, "libcurl transfer 注册失败");
    }
    attached_.push_back(easy);
    actionOnLoop(CURL_SOCKET_TIMEOUT, 0);
  }

  void removeOnLoop(CURL* easy) noexcept {
    if (easy == nullptr || multi_ == nullptr) return;
    (void)curl_multi_remove_handle(multi_, easy);
    completions_.erase(easy);
    const auto iterator = std::find(attached_.begin(), attached_.end(), easy);
    if (iterator != attached_.end()) attached_.erase(iterator);
  }

  void actionOnLoop(curl_socket_t socket, int events) {
    if (multi_ == nullptr) {
      throw NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "libcurl multi 不可用");
    }
    int running = 0;
    const auto result = curl_multi_socket_action(multi_, socket, events, &running);
    if (result != CURLM_OK) {
      throw NetworkProviderError(OFSN_ERR_INTERNAL, "libcurl multi socket 驱动失败");
    }
    runningHandles_ = running;
    drainCompletionsOnLoop();
    throwIfCallbackFailed();
  }

  void drainCompletionsOnLoop() noexcept {
    if (multi_ == nullptr) return;
    int remaining = 0;
    while (auto* message = curl_multi_info_read(multi_, &remaining)) {
      if (message->msg == CURLMSG_DONE && message->easy_handle != nullptr) {
        completions_.insert_or_assign(message->easy_handle, message->data.result);
      }
    }
  }
  struct Watcher final {
    uv_poll_t poll{};
    LibcurlUvMulti* owner = nullptr;
    curl_socket_t socket = CURL_SOCKET_BAD;
  };

  struct DeadlineState final {
    bool expired = false;
  };

  static int onSocket(CURL*, curl_socket_t socket, int what, void* user, void*) noexcept {
    auto* self = static_cast<LibcurlUvMulti*>(user);
    if (self == nullptr) return -1;
    return self->configureSocket(socket, what);
  }

  static int onTimer(CURLM*, long timeoutMs, void* user) noexcept {
    auto* self = static_cast<LibcurlUvMulti*>(user);
    if (self == nullptr) return -1;
    if (timeoutMs < 0) {
      uv_timer_stop(&self->timer_);
      return 0;
    }
    if (uv_timer_start(&self->timer_, &LibcurlUvMulti::onMultiTimer,
                       static_cast<std::uint64_t>(timeoutMs), 0) != 0) {
      self->markCallbackFailed();
      return -1;
    }
    return 0;
  }

  static void onMultiTimer(uv_timer_t* timer) noexcept {
    auto* self = static_cast<LibcurlUvMulti*>(timer->data);
    if (self == nullptr || self->multi_ == nullptr) return;
    self->actionNoThrow(CURL_SOCKET_TIMEOUT, 0);
  }

  static void onPoll(uv_poll_t* poll, int status, int events) noexcept {
    auto* watcher = static_cast<Watcher*>(poll->data);
    if (watcher == nullptr || watcher->owner == nullptr) return;
    int curlEvents = status < 0 ? CURL_CSELECT_ERR : 0;
    if ((events & UV_READABLE) != 0) curlEvents |= CURL_CSELECT_IN;
    if ((events & UV_WRITABLE) != 0) curlEvents |= CURL_CSELECT_OUT;
    watcher->owner->actionNoThrow(watcher->socket, curlEvents);
  }

  static void onWakeup(uv_async_t* wakeup) noexcept {
    auto* self = static_cast<LibcurlUvMulti*>(wakeup->data);
    if (self != nullptr) {
      self->advanceChangeGeneration();
      self->runWakeupProcessedForTest();
    }
  }

  static void onSocketWait(uv_poll_t* poll, int status, int) noexcept {
    auto* state = static_cast<SocketWaitState*>(poll->data);
    if (state == nullptr) return;
    std::lock_guard lock(state->mutex);
    state->status = status;
    state->ready = true;
    state->changed.notify_all();
  }

  static void onSocketWaitClosed(uv_handle_t* handle) noexcept {
    auto* state = static_cast<SocketWaitState*>(handle->data);
    if (state == nullptr) return;
    std::lock_guard lock(state->mutex);
    state->closed = true;
    state->changed.notify_all();
  }

  int configureSocket(curl_socket_t socket, int what) noexcept {
    if (what == CURL_POLL_REMOVE) {
      const auto iterator = watchers_.find(socket);
      if (iterator != watchers_.end()) retireWatcher(iterator);
      return 0;
    }
    auto iterator = watchers_.find(socket);
    if (iterator == watchers_.end()) {
      auto watcher = std::make_unique<Watcher>();
      watcher->owner = this;
      watcher->socket = socket;
      watcher->poll.data = watcher.get();
      if (uv_poll_init_socket(loop_, &watcher->poll, static_cast<uv_os_sock_t>(socket)) != 0) {
        markCallbackFailed();
        return -1;
      }
      iterator = watchers_.emplace(socket, std::move(watcher)).first;
    }
    int events = 0;
    if (what == CURL_POLL_IN || what == CURL_POLL_INOUT) events |= UV_READABLE;
    if (what == CURL_POLL_OUT || what == CURL_POLL_INOUT) events |= UV_WRITABLE;
    if (uv_poll_start(&iterator->second->poll, events, &LibcurlUvMulti::onPoll) != 0) {
      markCallbackFailed();
      return -1;
    }
    return 0;
  }

  void retireWatcher(std::unordered_map<curl_socket_t, std::unique_ptr<Watcher>>::iterator iterator) noexcept {
    auto watcher = std::move(iterator->second);
    watchers_.erase(iterator);
    uv_poll_stop(&watcher->poll);
    if (!uv_is_closing(reinterpret_cast<uv_handle_t*>(&watcher->poll))) {
      pendingCloseHandles_.fetch_add(1U, std::memory_order_relaxed);
      uv_close(reinterpret_cast<uv_handle_t*>(&watcher->poll), &LibcurlUvMulti::onWatcherClosed);
    }
    retired_.push_back(std::move(watcher));
  }

  void actionNoThrow(curl_socket_t socket, int events) noexcept {
    if (multi_ == nullptr) return;
    int running = 0;
    if (curl_multi_socket_action(multi_, socket, events, &running) != CURLM_OK) {
      markCallbackFailed();
      return;
    }
    runningHandles_ = running;
    drainCompletionsOnLoop();
    advanceChangeGeneration();
  }

  void markCallbackFailed() noexcept {
    callbackFailed_.store(true, std::memory_order_release);
    advanceChangeGeneration();
  }

  void advanceChangeGeneration() noexcept {
    {
      std::lock_guard lock(changedMutex_);
      ++changeGeneration_;
    }
    changed_.notify_all();
  }

  void runBeforeWaitForTest() {
    if (beforeWaitForTest_) beforeWaitForTest_();
  }

  void runWakeupProcessedForTest() noexcept {
    try {
      if (wakeupProcessedForTest_) wakeupProcessedForTest_();
    } catch (...) {
      // Native fixture 的观测器不得影响 libuv callback。
    }
  }

  void closeSocketWait(const std::shared_ptr<SocketWaitState>& state) noexcept {
    if (!state->open) return;
    try {
      runtimeLease_.invokeCleanup([state](uv_loop_t&) {
        if (!uv_is_closing(reinterpret_cast<uv_handle_t*>(&state->poll))) {
          uv_poll_stop(&state->poll);
          uv_close(reinterpret_cast<uv_handle_t*>(&state->poll), &LibcurlUvMulti::onSocketWaitClosed);
        }
      });
      std::unique_lock lock(state->mutex);
      state->changed.wait(lock, [&state] { return state->closed; });
    } catch (...) {
      // runtime 停止时由最后一个 lease 负责关闭剩余 watcher；此处不得抛出覆盖原始 operation 错误。
    }
  }

  void throwIfCallbackFailed() const {
    if (callbackFailed_) {
      throw NetworkProviderError(OFSN_ERR_INTERNAL, "libcurl/libuv callback 驱动失败");
    }
  }

  static void onWatcherClosed(uv_handle_t* handle) noexcept {
    auto* watcher = static_cast<Watcher*>(handle->data);
    if (watcher != nullptr && watcher->owner != nullptr) watcher->owner->finishHandleClose();
  }

  static void onOwnedHandleClosed(uv_handle_t* handle) noexcept {
    auto* self = static_cast<LibcurlUvMulti*>(handle->data);
    if (self != nullptr) self->finishHandleClose();
  }

  void finishHandleClose() noexcept {
    runBeforeFinishCloseForTest();
    std::uint32_t pendingBefore = 0U;
    {
      std::lock_guard lock(closeMutex_);
      pendingBefore = pendingCloseHandles_.fetch_sub(1U, std::memory_order_release);
    }
    if (pendingBefore == 1U) runCloseCompletedForTest();
    closeChanged_.notify_all();
  }

  void closeLoopHandles() noexcept {
    if (loop_ == nullptr) return;
    if (timerInitialized_) {
      uv_timer_stop(&timer_);
      if (!uv_is_closing(reinterpret_cast<uv_handle_t*>(&timer_))) {
        pendingCloseHandles_.fetch_add(1U, std::memory_order_relaxed);
        uv_close(reinterpret_cast<uv_handle_t*>(&timer_), &LibcurlUvMulti::onOwnedHandleClosed);
      }
      timerInitialized_ = false;
    }
    if (asyncInitialized_ && !uv_is_closing(reinterpret_cast<uv_handle_t*>(&wakeup_))) {
      pendingCloseHandles_.fetch_add(1U, std::memory_order_relaxed);
      uv_close(reinterpret_cast<uv_handle_t*>(&wakeup_), &LibcurlUvMulti::onOwnedHandleClosed);
      asyncInitialized_ = false;
    }
    for (auto iterator = watchers_.begin(); iterator != watchers_.end();) {
      auto current = iterator++;
      retireWatcher(current);
    }
    loop_ = nullptr;
  }

  void waitForClosedHandles() noexcept {
    std::unique_lock lock(closeMutex_);
    while (pendingCloseHandles_.load(std::memory_order_acquire) != 0U) {
      if (beforeCloseWaitForTest_) {
        lock.unlock();
        beforeCloseWaitForTest_();
        lock.lock();
        if (pendingCloseHandles_.load(std::memory_order_acquire) == 0U) break;
      }
      closeChanged_.wait(lock);
    }
    retired_.clear();
  }

  void runCloseCompletedForTest() noexcept {
    try {
      if (closeCompletedForTest_) closeCompletedForTest_();
    } catch (...) {
      // Native fixture 的观测器不得影响 libuv close callback。
    }
  }

  void runBeforeFinishCloseForTest() noexcept {
    try {
      if (beforeFinishCloseForTest_) beforeFinishCloseForTest_();
    } catch (...) {
      // Native fixture 的观测器不得影响 libuv close callback。
    }
  }

  NetworkNativeRuntime::Lease runtimeLease_;
  uv_loop_t* loop_ = nullptr;
  uv_timer_t timer_{};
  uv_async_t wakeup_{};
  CURLM* multi_ = nullptr;
  std::unordered_map<curl_socket_t, std::unique_ptr<Watcher>> watchers_;
  std::vector<std::unique_ptr<Watcher>> retired_;
  std::vector<CURL*> attached_;
  std::unordered_map<CURL*, CURLcode> completions_;
  bool timerInitialized_ = false;
  bool asyncInitialized_ = false;
  std::atomic<bool> callbackFailed_{false};
  std::atomic<int> runningHandles_{0};
  std::atomic<std::uint32_t> pendingCloseHandles_{0};
  std::mutex changedMutex_;
  std::condition_variable changed_;
  std::uint64_t changeGeneration_ = 0U;
  std::function<void()> beforeWaitForTest_;
  std::function<void()> wakeupProcessedForTest_;
  std::function<void()> beforeCloseWaitForTest_;
  std::function<void()> closeCompletedForTest_;
  std::function<void()> beforeFinishCloseForTest_;
  std::mutex closeMutex_;
  std::condition_variable closeChanged_;
};

struct LibcurlConnectionCacheKey final {
  std::string origin;
  std::string credentialIdentity;
  std::string proxyIdentity;
  std::shared_ptr<const ofsl::runtime::ContextCacheIdentity> contextIdentity;
  std::string trustIdentity;
  std::string routingAndTlsIdentity;

  [[nodiscard]] bool operator==(const LibcurlConnectionCacheKey&) const noexcept = default;
};

// 返回仅在共享 runtime DLL 中实现的 multi；同 key 共享连接池，不同安全边界绝不复用连接。
[[nodiscard]] std::shared_ptr<LibcurlUvMulti> acquireRuntimeLibcurlMulti(
    LibcurlConnectionCacheKey key);

}  // namespace ofsl::network::pal

#endif  // OPENFSN_OFSL_CPP_PAL_NETWORK_LIBCURL_UV_MULTI_HPP_
