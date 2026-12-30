// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2c-ofstd-db-compression-split
// execution_channel 基础通道生命周期与读写实现（Native 与 WASM 双轨同源）。
#include "execution_channel_internal.hpp"

namespace ofsl::execution_channel {
namespace {

void terminateChannelState(const std::shared_ptr<ChannelState>& state) noexcept {
  if (!state) return;
  {
    std::lock_guard<std::mutex> lock(state->mutex);
    state->terminated = true;
  }
  state->notEmpty.notify_all();
  state->notFull.notify_all();
  markBroadcastTerminated(state->broadcast);
}

ofsn_status_t channelTakePrepare(
    const std::shared_ptr<ChannelState>& state,
    std::int64_t timeoutSeconds,
    std::int32_t timeoutNanoseconds,
    ChannelTakeResult* out,
    std::uint64_t* token) noexcept {
  if (!out || !token) return OFSN_ERR_NULL_PTR;
  std::chrono::nanoseconds timeout{};
  if (!parseTimeoutDuration(timeoutSeconds, timeoutNanoseconds, &timeout)) {
    return OFSN_ERR_INVALID_ARG;
  }
  ofsn_status_t innerStatus = OFSN_OK;
  const auto exStatus = ofsl::runtime::invokeWithExceptionStatus([&] {
    std::unique_lock<std::mutex> lock(state->mutex);
    if (!state->notEmpty.wait_for(lock, timeout, [&] {
      return state->terminated || state->closed || !state->items.empty();
    })) {
      innerStatus = OFSN_ERR_TIMEOUT;
      return;
    }
    if (state->terminated) {
      innerStatus = OFSN_ERR_NOT_INITIALIZED;
      return;
    }
    if (state->items.empty()) {
      *out = ChannelTakeResult{0, 0, {}, false};
      *token = 0;
      return;
    }
    const auto& item = state->items.front();
    *out = ChannelTakeResult{item.kind, item.scalar, item.bytes, true};
    *token = item.deliveryToken;
  });
  return exStatus != OFSN_OK ? exStatus : innerStatus;
}

ofsn_status_t channelTakeCommit(
    const std::shared_ptr<ChannelState>& state,
    std::uint64_t token) noexcept {
  if (token == 0) return OFSN_OK;
  std::unique_lock<std::mutex> lock(state->mutex);
  if (state->terminated) return OFSN_ERR_NOT_INITIALIZED;
  if (state->items.empty() || state->items.front().deliveryToken != token) {
    return OFSN_ERR_BUSY;
  }
  state->items.pop_front();
  lock.unlock();
  state->notFull.notify_one();
  return OFSN_OK;
}

}  // namespace

ChannelRegistry::~ChannelRegistry() noexcept {
  {
    std::unique_lock<std::mutex> lock(mutex);
    destroying = true;
    active = false;
    condition.wait(lock, [this] { return !cleaningUp; });
    for (auto* cur = tail; cur != nullptr; cur = cur->previous) {
      if (cur->active && cur->state) {
        terminateChannelState(cur->state);
      }
    }
    condition.wait(lock, [this] { return activeOperations == 0 && waiterOperations == 0; });
  }
  while (tail != nullptr) {
    auto* cur = tail;
    tail = cur->previous;
    delete cur;
  }
  head = nullptr;
}

ChannelRegistry& channelRegistry() noexcept {
  static ChannelRegistry registry;
  return registry;
}

ofsn_status_t channelCreate(
    std::uint64_t capacity, std::uint64_t maxPayloadBytes,
    ofsn_channel_t** output) noexcept {
  if (output == nullptr) return OFSN_ERR_NULL_PTR;
  *output = nullptr;
  if (capacity == 0 || maxPayloadBytes == 0) return OFSN_ERR_INVALID_ARG;

  auto& registry = channelRegistry();
  std::unique_ptr<ofsn_channel_t> handle(new (std::nothrow) ofsn_channel_t());
  if (!handle) return OFSN_ERR_RESOURCE_EXHAUSTED;

  const auto status = ofsl::runtime::invokeWithExceptionStatus([&] {
    auto state = std::make_shared<ChannelState>();
    state->capacity = capacity;
    state->maxPayloadBytes = maxPayloadBytes;
    state->broadcast = std::make_shared<ChannelBroadcastState>();
    handle->state = std::move(state);
  });
  if (status != OFSN_OK) return status;

  std::lock_guard<std::mutex> lock(registry.mutex);
  if (!registry.active || registry.destroying) return OFSN_ERR_NOT_INITIALIZED;
  handle->active = true;
  if (registry.tail == nullptr) {
    registry.head = handle.get();
  } else {
    registry.tail->next = handle.get();
    handle->previous = registry.tail;
  }
  registry.tail = handle.get();
  *output = handle.release();
  return OFSN_OK;
}

ofsn_status_t channelDestroy(ofsn_channel_t* channel) noexcept {
  if (channel == nullptr) return OFSN_ERR_NULL_PTR;
  auto& registry = channelRegistry();
  std::shared_ptr<ChannelState> state;
  {
    std::lock_guard<std::mutex> lock(registry.mutex);
    bool found = false;
    for (auto* cur = registry.head; cur != nullptr; cur = cur->next) {
      if (cur == channel) { found = true; break; }
    }
    if (!registry.active || !found || !channel->active || !channel->state) {
      return OFSN_ERR_NOT_INITIALIZED;
    }
    if (channel->closing || channel->activeOperations != 0 || channel->waiterOperations != 0) {
      return OFSN_ERR_BUSY;
    }
    channel->closing = true;
    state = channel->state;
  }

  bool canClose = false;
  {
    std::lock_guard<std::mutex> stateLock(state->mutex);
    canClose = state->closed || state->terminated;
  }
  if (!canClose) {
    std::lock_guard<std::mutex> lock(registry.mutex);
    channel->closing = false;
    return OFSN_ERR_BUSY;
  }

  markBroadcastTerminated(state->broadcast);
  {
    std::lock_guard<std::mutex> lock(registry.mutex);
    channel->active = false;
    channel->closing = false;
    channel->state.reset();
  }
  return OFSN_OK;
}

ofsn_status_t channelClose(ofsn_channel_t* channel) noexcept {
  ChannelLease lease(channel);
  if (lease.status() != OFSN_OK) return lease.status();
  const auto& state = lease.state();
  {
    std::lock_guard<std::mutex> lock(state->mutex);
    state->closed = true;
  }
  state->notEmpty.notify_all();
  state->notFull.notify_all();
  markBroadcastClosed(state->broadcast);
  return OFSN_OK;
}

ofsn_status_t channelPut(
    ofsn_channel_t* channel, std::int32_t kind, std::uint64_t scalarPayload,
    const std::uint8_t* bytesPayload, std::uint64_t bytesPayloadLength,
    std::int64_t timeoutSeconds, std::int32_t timeoutNanoseconds) noexcept {
  ChannelLease lease(channel, true);
  if (lease.status() != OFSN_OK) return lease.status();
  std::chrono::nanoseconds timeout{};
  if (!parseTimeoutDuration(timeoutSeconds, timeoutNanoseconds, &timeout)
      || (bytesPayload == nullptr && bytesPayloadLength != 0)) {
    return OFSN_ERR_INVALID_ARG;
  }
  const auto& state = lease.state();
  if (bytesPayloadLength > state->maxPayloadBytes) return OFSN_ERR_RESOURCE_EXHAUSTED;

  ofsn_status_t innerStatus = OFSN_OK;
  const auto exStatus = ofsl::runtime::invokeWithExceptionStatus([&] {
    std::unique_lock<std::mutex> lock(state->mutex);
    if (!state->notFull.wait_for(lock, timeout, [&] {
      return state->terminated || state->closed || state->items.size() < state->capacity;
    })) {
      innerStatus = OFSN_ERR_TIMEOUT;
      return;
    }
    if (state->terminated) {
      innerStatus = OFSN_ERR_NOT_INITIALIZED;
      return;
    }
    if (state->closed) {
      innerStatus = OFSN_ERR_BUSY;
      return;
    }
    ChannelItem item{channelRegistry().allocateDeliveryToken(), kind, scalarPayload, {}};
    if (bytesPayloadLength != 0) {
      item.bytes.assign(bytesPayload, bytesPayload + static_cast<std::size_t>(bytesPayloadLength));
    }
    state->items.push_back(std::move(item));
    lock.unlock();
    state->notEmpty.notify_one();
  });
  return exStatus != OFSN_OK ? exStatus : innerStatus;
}

ofsn_status_t channelTake(
    ofsn_channel_t* channel, std::int64_t timeoutSeconds,
    std::int32_t timeoutNanoseconds, std::uint8_t* output,
    std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  ChannelLease lease(channel, true);
  if (lease.status() != OFSN_OK) return lease.status();
  return takeEncodedChannelResult(
      output, capacity, requiredLength,
      [&](ChannelTakeResult* out, std::uint64_t* token) {
        return channelTakePrepare(
            lease.state(), timeoutSeconds, timeoutNanoseconds, out, token);
      },
      [&](std::uint64_t token) {
        return channelTakeCommit(lease.state(), token);
      });
}

// 清理本实例持有的全部 Channel 与广播订阅资源；清理后恢复为可继续创建新句柄的状态。
ofsn_status_t ownerCleanup() noexcept {
  auto& registry = channelRegistry();
  std::unique_lock<std::mutex> lock(registry.mutex);
  if (registry.destroying) {
    registry.condition.wait(lock, [&registry] {
      return registry.activeOperations == 0 && registry.waiterOperations == 0 && registry.tail == nullptr;
    });
    return OFSN_OK;
  }
  if (registry.cleaningUp) {
    registry.condition.wait(lock, [&registry] {
      return !registry.cleaningUp || registry.destroying;
    });
    if (registry.destroying) {
      registry.condition.wait(lock, [&registry] {
        return registry.activeOperations == 0 && registry.waiterOperations == 0 && registry.tail == nullptr;
      });
    }
    return OFSN_OK;
  }
  registry.cleaningUp = true;
  registry.active = false;
  for (auto* cur = registry.tail; cur != nullptr; cur = cur->previous) {
    if (cur->active && cur->state) {
      terminateChannelState(cur->state);
    }
  }
  registry.condition.wait(lock, [&registry] {
    return registry.activeOperations == 0 && registry.waiterOperations == 0;
  });
  while (registry.tail != nullptr) {
    auto* cur = registry.tail;
    registry.tail = cur->previous;
    if (registry.tail == nullptr) registry.head = nullptr;
    else registry.tail->next = nullptr;
    cur->previous = nullptr;
    cur->next = nullptr;
    delete cur;
  }
  if (!registry.destroying) {
    registry.active = true;
  }
  registry.cleaningUp = false;
  registry.condition.notify_all();
  return OFSN_OK;
}

}  // namespace ofsl::execution_channel
