// @aiep ofsl-filesystem-plan-0006-v2-13-libuv-expansion#feature/plan0006-libuv-core-impl
// Native 平台共用的 libuv uv_fs_event_t 监听器：严格复用 ofsn_async_executor 单例 loop，消除循环引用与 UAF。
#pragma once

#include "filesystem_provider.hpp"
#include "filesystem_libuv.hpp"
#include "../../runtime/ofsn_async_executor.hpp"

#if defined(OFSL_FILESYSTEM_USE_LIBUV) && OFSL_FILESYSTEM_USE_LIBUV && !defined(__EMSCRIPTEN__)

#include <algorithm>
#include <chrono>
#include <condition_variable>
#include <deque>
#include <limits>
#include <memory>
#include <mutex>
#include <new>
#include <string>
#include <utility>

namespace ofsl::pal::filesystem::detail {

namespace runtime = ofsl::runtime;

class LibuvWatcher final : public Watcher, public std::enable_shared_from_this<LibuvWatcher> {
public:
  using VerifyStartFn = ofsn_status_t (*)(void* verifyCtx, uv_fs_event_t* handle) noexcept;

  LibuvWatcher() = default;

  ~LibuvWatcher() noexcept override {
    // 防御：若调用方未显式 close 即释放最后一个引用，且非 loop 线程，仍须同步注销 uv_fs_event_t 防止 UAF。
    bool needClose = false;
    {
      std::lock_guard lock(mutex_);
      needClose = initialized_ && !closed_;
      if (needClose) closing_ = true;
    }
    if (needClose && !runtime::isAsyncExecutorLoopThread()) {
      (void)runtime::closeHandleOnAsyncExecutorLoop(&handle_, &LibuvWatcher::stopForClose, this);
    }
  }

  static ofsn_status_t create(std::shared_ptr<void> rootAnchor, std::string relativeRoot,
      std::string watchPath, unsigned int uvFlags, VerifyStartFn verifyFn, void* verifyCtx,
      std::shared_ptr<Watcher>* result) noexcept {
    if (!result) return OFSN_ERR_NULL_PTR;
    if (*result) return OFSN_ERR_BUSY;
    try {
      auto watcher = std::make_shared<LibuvWatcher>();
      watcher->rootAnchor_ = std::move(rootAnchor);
      watcher->relativeRoot_ = std::move(relativeRoot);
      struct Start final {
        LibuvWatcher* watcher;
        const char* path;
        unsigned int flags;
        VerifyStartFn verifyFn;
        void* verifyCtx;
        int uvResult;
        ofsn_status_t verifyStatus;
      } start{watcher.get(), watchPath.c_str(), uvFlags, verifyFn, verifyCtx, 0, OFSN_OK};

      const auto loopStatus = runtime::runOnAsyncExecutorLoop([](void* loop, void* payload) noexcept {
        auto& state = *static_cast<Start*>(payload);
        auto* uvLoop = static_cast<uv_loop_t*>(loop);
        state.uvResult = uv_fs_event_init(uvLoop, &state.watcher->handle_);
        if (state.uvResult < 0) return;
        {
          std::lock_guard lock(state.watcher->mutex_);
          state.watcher->initialized_ = true;
        }
        state.watcher->handle_.data = state.watcher;
        state.uvResult = uv_fs_event_start(&state.watcher->handle_, &LibuvWatcher::onEvent,
            state.path, state.flags);
        if (state.uvResult == 0) {
          std::lock_guard lock(state.watcher->mutex_);
          state.watcher->started_ = true;
          if (state.verifyFn) {
            state.verifyStatus = state.verifyFn(state.verifyCtx, &state.watcher->handle_);
          }
        }
      }, &start);

      if (loopStatus != OFSN_OK) return loopStatus;
      if (start.uvResult < 0 || start.verifyStatus != OFSN_OK) {
        (void)watcher->close();
        return start.uvResult < 0
            ? mapLibuvError(start.uvResult, ErrorOperation::Open)
            : start.verifyStatus;
      }
      *result = std::move(watcher);
      return OFSN_OK;
    } catch (const std::bad_alloc&) {
      return OFSN_ERR_RESOURCE_EXHAUSTED;
    } catch (...) {
      return OFSN_ERR_INTERNAL;
    }
  }

  ofsn_status_t poll(WatchBatch* result) noexcept override {
    if (!result) return OFSN_ERR_NULL_PTR;
    try {
      std::lock_guard lock(mutex_);
      if (closed_ || closing_) return OFSN_ERR_NOT_INITIALIZED;
      if (terminalStatus_ != OFSN_OK) return terminalStatus_;
      copyBatchLocked(result);
      return OFSN_OK;
    } catch (const std::bad_alloc&) {
      return OFSN_ERR_RESOURCE_EXHAUSTED;
    } catch (...) {
      return OFSN_ERR_INTERNAL;
    }
  }

  ofsn_status_t next(uint32_t timeoutMs, WatchBatch* result) noexcept override {
    if (!result) return OFSN_ERR_NULL_PTR;
    try {
      std::unique_lock lock(mutex_);
      const auto ready = [&] {
        return !events_.empty() || droppedCount_ != 0U
            || closing_ || closed_ || terminalStatus_ != OFSN_OK;
      };
      if (!ready() && timeoutMs != 0U) {
        (void)condition_.wait_for(lock, std::chrono::milliseconds(timeoutMs), ready);
      }
      if (terminalStatus_ != OFSN_OK) return terminalStatus_;
      if (closing_ || closed_) return OFSN_ERR_NOT_INITIALIZED;
      copyBatchLocked(result);
      return OFSN_OK;
    } catch (const std::bad_alloc&) {
      return OFSN_ERR_RESOURCE_EXHAUSTED;
    } catch (...) {
      return OFSN_ERR_INTERNAL;
    }
  }

  ofsn_status_t consume(const WatchBatch& batch) noexcept override {
    std::lock_guard lock(mutex_);
    if (closed_ || closing_) return OFSN_ERR_NOT_INITIALIZED;
    if (batch.events.size() > events_.size() || batch.droppedCount > droppedCount_) {
      return OFSN_ERR_BUSY;
    }
    for (size_t i = 0; i < batch.events.size(); ++i) {
      const auto& actual = events_[i];
      const auto& expected = batch.events[i];
      if (actual.kind != expected.kind || actual.path != expected.path
          || actual.timestampMs != expected.timestampMs) {
        return OFSN_ERR_BUSY;
      }
    }
    for (size_t i = 0; i < batch.events.size(); ++i) events_.pop_front();
    droppedCount_ -= batch.droppedCount;
    overflowed_ = droppedCount_ != 0U;
    return OFSN_OK;
  }

  ofsn_status_t close() noexcept override {
    bool needUvClose = false;
    {
      std::lock_guard lock(mutex_);
      if (closed_) return OFSN_OK;
      if (closing_) return OFSN_ERR_BUSY;
      closing_ = true;
      needUvClose = initialized_;
      condition_.notify_all();
      if (!needUvClose) {
        closed_ = true;
        return OFSN_OK;
      }
    }
    const auto status = runtime::closeHandleOnAsyncExecutorLoop(
        &handle_, &LibuvWatcher::stopForClose, this);
    {
      std::lock_guard lock(mutex_);
      if (status == OFSN_OK) {
        closed_ = true;
      } else {
        closing_ = false;
      }
      condition_.notify_all();
    }
    return status;
  }

  void closeAsync() noexcept override {
    std::shared_ptr<LibuvWatcher> self;
    try { self = shared_from_this(); }
    catch (...) { return; }
    {
      std::lock_guard lock(mutex_);
      if (closed_ || closing_) return;
      closing_ = true;
      condition_.notify_all();
      if (!initialized_) {
        closed_ = true;
        return;
      }
    }
    // 仅由 AsyncClose 请求持有 shared_ptr，杜绝 selfHold_ 自引用环导致泄漏。
    auto* request = new (std::nothrow) AsyncClose{std::move(self)};
    if (!request) {
      std::lock_guard lock(mutex_);
      closing_ = false;
      condition_.notify_all();
      return;
    }
    const auto status = runtime::dispatchToAsyncExecutorLoop(
        &LibuvWatcher::closeAsyncOnLoop, request);
    if (status != OFSN_OK) {
      delete request;
      std::lock_guard lock(mutex_);
      closing_ = false;
      condition_.notify_all();
    }
  }

private:
  struct AsyncClose final { std::shared_ptr<LibuvWatcher> watcher; };
  static constexpr size_t kQueueCapacity = 1024U;

  std::shared_ptr<void> rootAnchor_;
  std::string relativeRoot_;
  uv_fs_event_t handle_{};
  mutable std::mutex mutex_;
  std::condition_variable condition_;
  std::deque<WatchEvent> events_;
  uint64_t droppedCount_ = 0;
  bool initialized_ = false;
  bool started_ = false;
  bool overflowed_ = false;
  bool closing_ = false;
  bool closed_ = false;
  ofsn_status_t terminalStatus_ = OFSN_OK;

  void copyBatchLocked(WatchBatch* result) const {
    result->events.assign(events_.begin(), events_.end());
    result->droppedCount = droppedCount_;
    result->overflowed = overflowed_;
  }

  void incrementDroppedLocked() noexcept {
    if (droppedCount_ != (std::numeric_limits<uint64_t>::max)()) ++droppedCount_;
    overflowed_ = true;
  }

  static void onEvent(uv_fs_event_t* handle, const char* filename, int events, int status) noexcept {
    auto* self = static_cast<LibuvWatcher*>(handle->data);
    if (!self) return;
    try {
      std::lock_guard lock(self->mutex_);
      if (self->closing_ || self->closed_) return;
      if (status < 0) {
        self->terminalStatus_ = mapLibuvError(status, ErrorOperation::Read);
        self->condition_.notify_all();
        return;
      }
      std::string name;
      if (filename && filename[0] != '\0') {
        name.assign(filename);
        // Windows 递归事件返回反斜杠子路径，先规范化为正斜杠再拼接校验。
        std::replace(name.begin(), name.end(), '\\', '/');
      }
      std::string path = self->relativeRoot_;
      if (!name.empty()) {
        if (!path.empty()) path.push_back('/');
        path.append(name);
      }
      if (!validUri(std::string("osfile://watch/") + path)) {
        self->incrementDroppedLocked();
        self->condition_.notify_all();
        return;
      }
      if (self->events_.size() >= kQueueCapacity) {
        self->incrementDroppedLocked();
        self->condition_.notify_all();
        return;
      }
      const char* kind = (events & UV_RENAME) != 0 ? "rename" : "change";
      const auto now = std::chrono::duration_cast<std::chrono::milliseconds>(
          std::chrono::system_clock::now().time_since_epoch()).count();
      self->events_.push_back({kind, std::move(path), static_cast<int64_t>(now)});
      self->condition_.notify_all();
    } catch (...) {
      std::lock_guard lock(self->mutex_);
      self->incrementDroppedLocked();
      self->condition_.notify_all();
    }
  }

  static void stopForClose(void* opaqueHandle, void* userData) noexcept {
    auto* self = static_cast<LibuvWatcher*>(userData);
    auto* handle = static_cast<uv_fs_event_t*>(opaqueHandle);
    if (!self || !handle) return;
    bool wasStarted = false;
    {
      std::lock_guard lock(self->mutex_);
      wasStarted = self->started_;
      self->started_ = false;
    }
    if (wasStarted) (void)uv_fs_event_stop(handle);
  }

  static void closeAsyncOnLoop(void* /*loop*/, void* userData) noexcept {
    std::unique_ptr<AsyncClose> request(static_cast<AsyncClose*>(userData));
    if (!request || !request->watcher) return;
    auto* self = request->watcher.get();
    bool wasStarted = false;
    {
      std::lock_guard lock(self->mutex_);
      wasStarted = self->started_;
      self->started_ = false;
    }
    if (wasStarted) (void)uv_fs_event_stop(&self->handle_);
    if (uv_is_closing(reinterpret_cast<uv_handle_t*>(&self->handle_)) != 0) return;
    self->handle_.data = request.release();
    uv_close(reinterpret_cast<uv_handle_t*>(&self->handle_), [](uv_handle_t* handle) noexcept {
      std::unique_ptr<AsyncClose> closedRequest(static_cast<AsyncClose*>(handle->data));
      if (closedRequest && closedRequest->watcher) {
        std::lock_guard lock(closedRequest->watcher->mutex_);
        closedRequest->watcher->closed_ = true;
        closedRequest->watcher->condition_.notify_all();
      }
    });
  }
};

}  // namespace ofsl::pal::filesystem::detail

#endif
