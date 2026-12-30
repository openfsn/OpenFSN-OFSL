// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2b-filesystem-split-no-ext
// Filesystem 目录监听核心：严格通过 Runtime OperationTicket 与 PAL Provider 执行，零 <uv.h> 耦合，支持 ownerCleanup。
#include "filesystem_watch_core.h"

#include "../../c_api/ofsn_filesystem_watch.h"
#include "../../pal/filesystem/filesystem_provider.hpp"
#include "../../runtime/ofsn_authority.h"
#include "../../runtime/ofsn_authority_internal.hpp"
#include "../../runtime/ofsn_exception_status.h"
#include "../../runtime/ofsn_l0_security.hpp"
#include "../../runtime/ofsn_status.h"

#include <array>
#include <atomic>
#include <cstring>
#include <limits>
#include <memory>
#include <mutex>
#include <utility>
#include <vector>

struct ofsn_watch final {
  // 句柄同时绑定签发 owner、Runtime 资源身份与 PAL watcher；调用方不能仅凭裸指针取得权限。
  std::array<std::uint8_t, OFSN_AUTHORITY_TOKEN_BYTES> owner{};
  std::array<std::uint8_t, OFSN_AUTHORITY_TOKEN_BYTES> resource{};
  std::uint64_t resourceLength = 0;
  std::uint64_t token = 0;
  std::size_t activeIndex = 0;
  ofsl::ofstd::TextStorage uri;
  std::shared_ptr<ofsl::pal::filesystem::Watcher> watcher;
  std::atomic<bool> closing{false};
};

namespace ofsl::filesystem_watch {
namespace runtime = ofsl::runtime;
namespace provider = ofsl::pal::filesystem;
using WatchState = ::ofsn_watch;

ofsn_status_t generatedCanonicalEncodeWatchBatch(
    const WatchBatch&, std::uint8_t*, std::uint64_t, std::uint64_t*) noexcept;

namespace {

constexpr std::uint64_t kMaximumWatchersPerOwner = 64;

template <typename Callback>
ofsn_status_t barrier(Callback&& callback) noexcept {
  ofsn_status_t result = OFSN_ERR_INTERNAL;
  const auto exceptionStatus = runtime::invokeWithExceptionStatus([&] { result = callback(); });
  return exceptionStatus == OFSN_OK ? result : exceptionStatus;
}

ofsn_status_t beginPathOperation(const ofsn_context_t* context, const std::uint8_t* owner,
    std::uint64_t ownerLength, const ofsl::ofstd::TextStorage& uri, const char* scope,
    runtime::OperationTicket* ticket, runtime::FileOperationTarget* target) noexcept {
  const auto status = runtime::beginOperation(owner, ownerLength, context,
      uri.data(), static_cast<std::uint64_t>(uri.size()),
      scope, static_cast<std::uint64_t>(std::strlen(scope)), ticket);
  return status == OFSN_OK ? ticket->fileTarget(target) : status;
}

ofsn_status_t encodeWatchBatch(const WatchBatch& value, std::uint8_t* output,
    std::uint64_t capacity, std::uint64_t* outputLength) noexcept {
  if (!outputLength || (!output && capacity)) return OFSN_ERR_NULL_PTR;
  std::uint64_t required = 0;
  const auto probed = generatedCanonicalEncodeWatchBatch(value, nullptr, 0, &required);
  if (probed != OFSN_OK) return probed;
  *outputLength = required;
  if (!output && capacity == 0) return OFSN_OK;
  if (!output) return OFSN_ERR_NULL_PTR;
  if (capacity < required) return OFSN_ERR_BUFFER_TOO_SMALL;
  return generatedCanonicalEncodeWatchBatch(value, output, capacity, outputLength);
}

WatchBatch copyWatchBatch(const provider::WatchBatch& source) {
  WatchBatch result;
  result.droppedCount = source.droppedCount > (std::numeric_limits<std::uint32_t>::max)()
      ? (std::numeric_limits<std::uint32_t>::max)()
      : static_cast<std::uint32_t>(source.droppedCount);
  result.overflowed = source.overflowed
      || source.droppedCount > (std::numeric_limits<std::uint32_t>::max)();
  result.events.reserve(source.events.size());
  for (const auto& event : source.events) {
    result.events.push_back({event.kind, event.path, event.timestampMs});
  }
  return result;
}

using WatchHandleTable = ofsl::runtime::l0::GenerationalHandleTable<std::shared_ptr<WatchState>, 16U>;

std::mutex& watchHandlesMutex() noexcept {
  static std::mutex mutex;
  return mutex;
}

WatchHandleTable& watchHandles() noexcept {
  static WatchHandleTable handles{
      ofsl::runtime::l0::resolveHandleLimit(ofsl::runtime::l0::HandleLimitProfile::OsIoDefault),
      WatchHandleTable::maxPlatformPointerGeneration()};
  return handles;
}

std::vector<std::uint64_t>& watchActiveTokens() noexcept {
  static std::vector<std::uint64_t> tokens;
  return tokens;
}

ofsn_watch_t* encodeWatchToken(const std::uint64_t token) noexcept {
  return reinterpret_cast<ofsn_watch_t*>(static_cast<std::uintptr_t>(token));
}

std::uint64_t decodeWatchToken(const ofsn_watch_t* handle) noexcept {
  return static_cast<std::uint64_t>(reinterpret_cast<std::uintptr_t>(handle));
}

void removeWatchTokenLocked(WatchState* state) noexcept {
  if (!state || state->token == 0) return;
  auto* slot = watchHandles().borrow(state->token);
  if (slot != nullptr && slot->get() == state) {
    auto& tokens = watchActiveTokens();
    const std::size_t index = state->activeIndex;
    if (index < tokens.size() && tokens[index] == state->token) {
      const std::size_t lastIndex = tokens.size() - 1U;
      if (index != lastIndex) {
        const std::uint64_t movedToken = tokens[lastIndex];
        tokens[index] = movedToken;
        if (auto* movedSlot = watchHandles().borrow(movedToken);
            movedSlot != nullptr && *movedSlot) {
          (*movedSlot)->activeIndex = index;
        }
      }
      tokens.pop_back();
    }
    watchHandles().release(state->token);
  }
  state->token = 0;
}

ofsn_status_t lookupWatch(ofsn_watch_t* handle, std::shared_ptr<WatchState>* outState) noexcept {
  if (!handle || !outState) return OFSN_ERR_NULL_PTR;
  if (*outState) return OFSN_ERR_BUSY;
  ofsn_status_t result = OFSN_ERR_INTERNAL;
  const auto exceptionStatus = runtime::invokeWithExceptionStatus([&] {
    std::lock_guard lock(watchHandlesMutex());
    const auto* slot = watchHandles().borrow(decodeWatchToken(handle));
    if (slot == nullptr || !(*slot)) {
      result = OFSN_ERR_NOT_INITIALIZED;
      return;
    }
    *outState = *slot;
    result = OFSN_OK;
  });
  return exceptionStatus == OFSN_OK ? result : exceptionStatus;
}

void eraseWatchFromTable(WatchState* state) noexcept {
  if (!state) return;
  (void)runtime::invokeWithExceptionStatus([&] {
    std::lock_guard lock(watchHandlesMutex());
    removeWatchTokenLocked(state);
  });
}

bool sameOwner(const WatchState& state, const std::uint8_t* owner,
    std::uint64_t ownerLength) noexcept {
  return owner != nullptr && ownerLength == state.owner.size()
      && std::memcmp(owner, state.owner.data(), state.owner.size()) == 0;
}

ofsn_status_t beginWatchOperation(const ofsn_context_t* context, const std::uint8_t* owner,
    std::uint64_t ownerLength, const std::shared_ptr<WatchState>& state,
    const char* scope, runtime::OperationTicket* ticket) noexcept {
  if (!sameOwner(*state, owner, ownerLength)) return OFSN_ERR_PERMISSION_DENIED;
  if (state->resourceLength != state->resource.size()) return OFSN_ERR_PERMISSION_DENIED;
  return runtime::beginOwnedResourceOperation(owner, ownerLength, context,
      state->resource.data(), state->resourceLength, runtime::ResourceKind::FilesystemWatch,
      state.get(), scope, ticket);
}

bool isCurrentWatch(void* payload, const WatchState* expected) noexcept {
  return payload != nullptr && payload == expected;
}

struct WatchPollCommit final {
  const WatchState* expected = nullptr;
  provider::WatchBatch* batch = nullptr;
  std::uint8_t* output = nullptr;
  std::uint64_t capacity = 0;
  std::uint64_t* outputLength = nullptr;
  bool consumeOnSuccess = false;
};

ofsn_status_t pollWatchCommit(void* payload, void* request) noexcept {
  auto* state = static_cast<WatchState*>(payload);
  auto* commit = static_cast<WatchPollCommit*>(request);
  if (!commit || !commit->batch || !isCurrentWatch(payload, commit->expected)
      || state->closing.load(std::memory_order_acquire) || !state->watcher) {
    return OFSN_ERR_NOT_INITIALIZED;
  }
  const auto polled = state->watcher->poll(commit->batch);
  if (polled != OFSN_OK || !commit->consumeOnSuccess) return polled;

  ofsn_status_t encodeStatus = OFSN_ERR_INTERNAL;
  const auto ex = runtime::invokeWithExceptionStatus([&] {
    const auto encodedBatch = copyWatchBatch(*commit->batch);
    encodeStatus = encodeWatchBatch(encodedBatch, commit->output, commit->capacity, commit->outputLength);
  });
  if (ex != OFSN_OK) return ex;
  if (encodeStatus != OFSN_OK) return encodeStatus;
  // 仅当事件批已成功序列化进调用方缓冲区后，才原子消费队列中的对应事件。
  return state->watcher->consume(*commit->batch);
}

struct WatchAcquireCommit final {
  const WatchState* expected = nullptr;
  std::shared_ptr<provider::Watcher>* watcher = nullptr;
};

ofsn_status_t acquireWatchCommit(void* payload, void* request) noexcept {
  auto* state = static_cast<WatchState*>(payload);
  auto* commit = static_cast<WatchAcquireCommit*>(request);
  if (!commit || !commit->watcher || !isCurrentWatch(payload, commit->expected)
      || state->closing.load(std::memory_order_acquire) || !state->watcher) {
    return OFSN_ERR_NOT_INITIALIZED;
  }
  *commit->watcher = state->watcher;
  return OFSN_OK;
}

struct WatchConsumeCommit final {
  const WatchState* expected = nullptr;
  provider::Watcher* watcher = nullptr;
  const provider::WatchBatch* batch = nullptr;
};

ofsn_status_t consumeWatchCommit(void* payload, void* request) noexcept {
  auto* state = static_cast<WatchState*>(payload);
  auto* commit = static_cast<WatchConsumeCommit*>(request);
  if (!commit || !commit->watcher || !commit->batch || !isCurrentWatch(payload, commit->expected)
      || state->closing.load(std::memory_order_acquire)) {
    return OFSN_ERR_NOT_INITIALIZED;
  }
  return commit->watcher->consume(*commit->batch);
}

struct WatchCloseCommit final {
  const WatchState* expected = nullptr;
  std::shared_ptr<provider::Watcher>* detachedWatcher = nullptr;
};

ofsn_status_t closeWatchCommit(void* payload, void* request) noexcept {
  auto* state = static_cast<WatchState*>(payload);
  auto* commit = static_cast<WatchCloseCommit*>(request);
  if (!commit || !commit->detachedWatcher || !isCurrentWatch(payload, commit->expected)) {
    return OFSN_ERR_NOT_INITIALIZED;
  }
  if (state->closing.exchange(true, std::memory_order_acq_rel)) return OFSN_ERR_BUSY;
  // 持有全局 authorityRegistry().mutex 期间仅摘除句柄表并转移 watcher 所有权，零阻塞等待。
  eraseWatchFromTable(state);
  *commit->detachedWatcher = std::move(state->watcher);
  return OFSN_OK;
}

void cleanupWatch(void* payload) noexcept {
  auto* state = static_cast<WatchState*>(payload);
  if (!state) return;
  std::shared_ptr<WatchState> keepAlive;
  (void)runtime::invokeWithExceptionStatus([&] {
    std::lock_guard lock(watchHandlesMutex());
    if (state->token != 0) {
      if (auto* slot = watchHandles().borrow(state->token); slot != nullptr && slot->get() == state) {
        keepAlive = *slot;
      }
      removeWatchTokenLocked(state);
    }
  });
  auto* active = keepAlive ? keepAlive.get() : state;
  active->closing.store(true, std::memory_order_release);
  // 若 watchClose 已移走 watcher，则由锁外同步关闭路径收尾；此处仅对未移交资源触发非阻塞 closeAsync。
  std::shared_ptr<provider::Watcher> watcher = std::move(active->watcher);
  if (watcher) watcher->closeAsync();
}

}  // namespace

ofsn_status_t ownerCleanup() noexcept {
  return barrier([]() -> ofsn_status_t {
    for (;;) {
      std::shared_ptr<WatchState> target;
      (void)runtime::invokeWithExceptionStatus([&] {
        std::lock_guard lock(watchHandlesMutex());
        for (const std::uint64_t token : watchActiveTokens()) {
          auto* slot = watchHandles().borrow(token);
          if (slot && *slot && !(*slot)->closing.exchange(true, std::memory_order_acq_rel)) {
            target = *slot;
            break;
          }
        }
      });
      if (!target) break;
      // 经 Runtime 唯一登记路径释放：cleanupWatch 会摘除 watchHandles 并关闭底层 watcher。
      (void)runtime::cleanupOwnedResource(
          target->owner.data(), target->owner.size(),
          target->resource.data(), target->resourceLength,
          runtime::ResourceKind::FilesystemWatch, target.get());
      eraseWatchFromTable(target.get());
    }
    return OFSN_OK;
  });
}

ofsn_status_t watchOpen(const ofsn_context_t* context, const std::uint8_t* owner,
    std::uint64_t ownerLength, const WatchOpenRequest& request,
    ofsn_watch_t** outputHandle) noexcept {
  if (!outputHandle) return OFSN_ERR_NULL_PTR;
  if (*outputHandle) return OFSN_ERR_BUSY;
  if (!owner || ownerLength != OFSN_AUTHORITY_TOKEN_BYTES) return OFSN_ERR_INVALID_ARG;
  return barrier([&] {
    runtime::OperationTicket ticket;
    runtime::FileOperationTarget target;
    auto status = beginPathOperation(context, owner, ownerLength, request.uri,
        "filesystem.watch", &ticket, &target);
    if (status != OFSN_OK) return status;

    auto state = std::make_shared<WatchState>();
    std::memcpy(state->owner.data(), owner, state->owner.size());
    state->uri = target.canonicalURI;
    runtime::ResourceReservation reservation;
    const auto payloadBytes = static_cast<std::uint64_t>(sizeof(WatchState) + state->uri.size());
    status = runtime::reserveTypedResource(owner, ownerLength, runtime::ResourceKind::FilesystemWatch,
        target.canonicalURI, target.rootId, kMaximumWatchersPerOwner, payloadBytes, &reservation);
    if (status != OFSN_OK) return status;

    status = target.provider->watchOpen(target.resourceDomain, target.rootId,
        target.canonicalURI, request.recursive, &state->watcher);
    if (status != OFSN_OK) return status;

    // 先将受管句柄登记进 L0 代际表，再通过 Runtime commitResource 发布资源所有权，消除裸指针 ABA 与僵尸泄漏。
    std::uint64_t allocatedToken = 0;
    const auto insertStatus = runtime::invokeWithExceptionStatus([&] {
      std::lock_guard lock(watchHandlesMutex());
      allocatedToken = watchHandles().allocate(state);
      if (allocatedToken != 0) {
        try {
          watchActiveTokens().push_back(allocatedToken);
        } catch (...) {
          watchHandles().release(allocatedToken);
          allocatedToken = 0;
          throw;
        }
        state->token = allocatedToken;
        state->activeIndex = watchActiveTokens().size() - 1U;
      }
    });
    if (insertStatus != OFSN_OK || allocatedToken == 0) {
      state->closing.store(true, std::memory_order_release);
      if (state->watcher) (void)state->watcher->close();
      return insertStatus != OFSN_OK ? insertStatus : OFSN_ERR_RESOURCE_EXHAUSTED;
    }

    status = ticket.commitResource([](void*) noexcept -> ofsn_status_t {
      return OFSN_OK;
    }, nullptr, reservation, state.get(), cleanupWatch, state->resource.data(),
        state->resource.size(), &state->resourceLength);
    if (status != OFSN_OK) {
      eraseWatchFromTable(state.get());
      state->closing.store(true, std::memory_order_release);
      if (state->watcher) (void)state->watcher->close();
      return status;
    }
    if (state->resourceLength != state->resource.size()) {
      (void)runtime::cleanupOwnedResource(owner, ownerLength, state->resource.data(),
          state->resourceLength, runtime::ResourceKind::FilesystemWatch, state.get());
      return OFSN_ERR_INTERNAL;
    }
    *outputHandle = encodeWatchToken(allocatedToken);
    return OFSN_OK;
  });
}

ofsn_status_t watchPoll(const ofsn_context_t* context, const std::uint8_t* owner,
    std::uint64_t ownerLength, ofsn_watch_t* handle, std::uint8_t* output,
    std::uint64_t capacity, std::uint64_t* outputLength) noexcept {
  if (!outputLength || (!output && capacity)) return OFSN_ERR_NULL_PTR;
  return barrier([&] {
    std::shared_ptr<WatchState> state;
    auto status = lookupWatch(handle, &state);
    if (status != OFSN_OK) return status;
    if (state->closing.load(std::memory_order_acquire)) return OFSN_ERR_NOT_INITIALIZED;

    runtime::OperationTicket ticket;
    status = beginWatchOperation(context, owner, ownerLength, state, "filesystem.watch", &ticket);
    if (status != OFSN_OK) return status;

    provider::WatchBatch providerBatch;
    const bool probeOnly = (output == nullptr && capacity == 0);
    WatchPollCommit commit{
        state.get(), &providerBatch, output, capacity, outputLength, !probeOnly};
    status = ticket.commitOwnedResource(&pollWatchCommit, &commit);
    if (status != OFSN_OK) return status;
    if (probeOnly) {
      return encodeWatchBatch(copyWatchBatch(providerBatch), nullptr, 0, outputLength);
    }
    return OFSN_OK;
  });
}

ofsn_status_t watchNext(const ofsn_context_t* context, const std::uint8_t* owner,
    std::uint64_t ownerLength, ofsn_watch_t* handle, std::uint32_t timeoutMs,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* outputLength) noexcept {
  if (!outputLength || (!output && capacity)) return OFSN_ERR_NULL_PTR;
  return barrier([&] {
    std::shared_ptr<WatchState> state;
    auto status = lookupWatch(handle, &state);
    if (status != OFSN_OK) return status;
    if (state->closing.load(std::memory_order_acquire)) return OFSN_ERR_NOT_INITIALIZED;

    runtime::OperationTicket ticket;
    status = beginWatchOperation(context, owner, ownerLength, state, "filesystem.watch", &ticket);
    if (status != OFSN_OK) return status;
    std::shared_ptr<provider::Watcher> watcher;
    WatchAcquireCommit acquire{state.get(), &watcher};
    status = ticket.commitOwnedResource(&acquireWatchCommit, &acquire);
    if (status != OFSN_OK) return status;

    provider::WatchBatch providerBatch;
    status = watcher->next(timeoutMs, &providerBatch);
    if (status != OFSN_OK) return status;
    if (state->closing.load(std::memory_order_acquire)) return OFSN_ERR_NOT_INITIALIZED;

    const auto value = copyWatchBatch(providerBatch);
    std::uint64_t required = 0;
    status = encodeWatchBatch(value, nullptr, 0, &required);
    if (status != OFSN_OK) return status;
    *outputLength = required;
    if (!output && capacity == 0) return OFSN_OK;
    if (!output) return OFSN_ERR_NULL_PTR;
    if (capacity < required) return OFSN_ERR_BUFFER_TOO_SMALL;

    // 阻塞等待返回后重新核验 grant 活性再消费事件队列，防止撤权后仍确认事件。
    runtime::OperationTicket recheck;
    status = beginWatchOperation(context, owner, ownerLength, state, "filesystem.watch", &recheck);
    if (status != OFSN_OK) return status;
    WatchConsumeCommit consume{state.get(), watcher.get(), &providerBatch};
    status = recheck.commitOwnedResource(&consumeWatchCommit, &consume);
    if (status != OFSN_OK) return status;
    return encodeWatchBatch(value, output, capacity, outputLength);
  });
}

// 依据 VIR-009：线性化销毁方法不设前置权限拦截，直接沿句柄绑定 owner/resource 注销并同步收尾 watcher。
ofsn_status_t watchClose(ofsn_watch_t* handle) noexcept {
  return barrier([&] {
    std::shared_ptr<WatchState> state;
    auto status = lookupWatch(handle, &state);
    if (status != OFSN_OK) return status;
    std::shared_ptr<provider::Watcher> detachedWatcher;
    WatchCloseCommit closeCommit{state.get(), &detachedWatcher};
    status = runtime::closeOwnedResource(
        state->owner.data(), state->owner.size(),
        state->resource.data(), state->resourceLength,
        runtime::ResourceKind::FilesystemWatch, state.get(),
        &closeWatchCommit, &closeCommit);
    // 已释放全局 authorityRegistry().mutex 后再锁外同步等待 uv_close，确保异常或失败路径无泄漏无 UAF。
    if (detachedWatcher) {
      const auto closeStatus = detachedWatcher->close();
      detachedWatcher.reset();
      if (status == OFSN_OK) status = closeStatus;
    }
    return status;
  });
}

}  // namespace ofsl::filesystem_watch
