// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2c-ofstd-db-compression-split
// Channel 多订阅者广播唯一核心实现：有界队列（深 4096 / 订阅 256）与 std::shared_mutex 并发读写锁。
#include "execution_channel_internal.hpp"

namespace ofsl::execution_channel {
namespace {

std::shared_ptr<SubscriberState> findSubscriber(
    const std::shared_ptr<ChannelBroadcastState>& channelState,
    std::uint64_t subscriberId) noexcept {
  if (!channelState) return nullptr;
  std::shared_lock<std::shared_mutex> lock(channelState->subscribersMutex);
  if (channelState->terminated) return nullptr;
  const auto it = channelState->subscribers.find(subscriberId);
  return it == channelState->subscribers.end() ? nullptr : it->second;
}

void readChannelLimits(
    const std::shared_ptr<ChannelState>& state,
    std::uint64_t* maxPayloadBytes,
    bool* closed,
    bool* terminated) noexcept {
  std::lock_guard<std::mutex> lock(state->mutex);
  *maxPayloadBytes = state->maxPayloadBytes;
  *closed = state->closed;
  *terminated = state->terminated;
}

ofsn_status_t broadcastPollPrepare(
    const std::shared_ptr<ChannelState>& state,
    std::uint64_t subscriberId,
    ChannelTakeResult* outResult,
    std::uint64_t* outToken) noexcept {
  if (outResult == nullptr || outToken == nullptr) return OFSN_ERR_NULL_PTR;
  if (subscriberId == 0) return OFSN_ERR_INVALID_ARG;

  ofsn_status_t innerStatus = OFSN_OK;
  const auto exStatus = ofsl::runtime::invokeWithExceptionStatus([&] {
    std::uint64_t maxPayloadBytes = 0;
    bool closed = false;
    bool terminated = false;
    readChannelLimits(state, &maxPayloadBytes, &closed, &terminated);
    if (terminated) {
      innerStatus = OFSN_ERR_NOT_INITIALIZED;
      return;
    }
    auto sub = findSubscriber(state->broadcast, subscriberId);
    if (!sub) {
      innerStatus = OFSN_ERR_NOT_INITIALIZED;
      return;
    }
    std::lock_guard<std::mutex> subLock(sub->mutex);
    if (sub->terminated || sub->unsubscribed) {
      innerStatus = OFSN_ERR_NOT_INITIALIZED;
      return;
    }
    if (sub->queue.empty()) {
      *outResult = ChannelTakeResult{0, 0, {}, false};
      *outToken = 0;
      return;
    }
    const auto& front = sub->queue.front();
    *outResult = ChannelTakeResult{front.kind, front.scalar, front.bytes, true};
    *outToken = front.deliveryToken;
  });
  return exStatus != OFSN_OK ? exStatus : innerStatus;
}

ofsn_status_t broadcastTakePrepare(
    const std::shared_ptr<ChannelState>& state,
    std::uint64_t subscriberId,
    std::int64_t seconds,
    std::int32_t nanoseconds,
    ChannelTakeResult* outResult,
    std::uint64_t* outToken) noexcept {
  if (outResult == nullptr || outToken == nullptr) return OFSN_ERR_NULL_PTR;
  std::chrono::nanoseconds timeout{};
  if (!parseTimeoutDuration(seconds, nanoseconds, &timeout)) return OFSN_ERR_INVALID_ARG;
  if (subscriberId == 0) return OFSN_ERR_INVALID_ARG;

  ofsn_status_t innerStatus = OFSN_OK;
  const auto exStatus = ofsl::runtime::invokeWithExceptionStatus([&] {
    std::uint64_t maxPayloadBytes = 0;
    bool closed = false;
    bool terminated = false;
    readChannelLimits(state, &maxPayloadBytes, &closed, &terminated);
    if (terminated) {
      innerStatus = OFSN_ERR_NOT_INITIALIZED;
      return;
    }
    auto sub = findSubscriber(state->broadcast, subscriberId);
    if (!sub) {
      innerStatus = OFSN_ERR_NOT_INITIALIZED;
      return;
    }
    std::unique_lock<std::mutex> subLock(sub->mutex);
    if (closed) {
      sub->closed = true;
    }
    const bool ready = sub->notEmpty.wait_for(subLock, timeout, [&]() noexcept {
      return sub->terminated || sub->unsubscribed || sub->closed || !sub->queue.empty();
    });
    if (!ready) {
      innerStatus = OFSN_ERR_TIMEOUT;
      return;
    }
    if (sub->terminated || sub->unsubscribed) {
      innerStatus = OFSN_ERR_NOT_INITIALIZED;
      return;
    }
    if (sub->queue.empty()) {
      *outResult = ChannelTakeResult{0, 0, {}, false};
      *outToken = 0;
      return;
    }
    const auto& front = sub->queue.front();
    *outResult = ChannelTakeResult{front.kind, front.scalar, front.bytes, true};
    *outToken = front.deliveryToken;
  });
  return exStatus != OFSN_OK ? exStatus : innerStatus;
}

ofsn_status_t broadcastTakeCommit(
    const std::shared_ptr<ChannelState>& state,
    std::uint64_t subscriberId,
    std::uint64_t token) noexcept {
  if (token == 0) return OFSN_OK;
  if (subscriberId == 0) return OFSN_ERR_INVALID_ARG;

  ofsn_status_t innerStatus = OFSN_OK;
  const auto exStatus = ofsl::runtime::invokeWithExceptionStatus([&] {
    auto sub = findSubscriber(state->broadcast, subscriberId);
    if (!sub) {
      innerStatus = OFSN_ERR_NOT_INITIALIZED;
      return;
    }
    std::lock_guard<std::mutex> subLock(sub->mutex);
    if (sub->terminated || sub->unsubscribed) {
      innerStatus = OFSN_ERR_NOT_INITIALIZED;
      return;
    }
    if (sub->queue.empty() || sub->queue.front().deliveryToken != token) {
      innerStatus = OFSN_ERR_BUSY;
      return;
    }
    sub->queue.pop_front();
  });
  return exStatus != OFSN_OK ? exStatus : innerStatus;
}

}  // namespace

void markBroadcastClosed(const std::shared_ptr<ChannelBroadcastState>& channelState) noexcept {
  if (!channelState) return;
  std::shared_ptr<SubscriberState> snapshot[kMaxChannelSubscribers];
  std::size_t count = 0;
  {
    std::unique_lock<std::shared_mutex> lock(channelState->subscribersMutex);
    channelState->closed = true;
    for (const auto& entry : channelState->subscribers) {
      if (count < kMaxChannelSubscribers) {
        snapshot[count++] = entry.second;
      }
    }
  }
  for (std::size_t index = 0; index < count; ++index) {
    auto& sub = snapshot[index];
    {
      std::lock_guard<std::mutex> subLock(sub->mutex);
      sub->closed = true;
    }
    sub->notEmpty.notify_all();
  }
}

void markBroadcastTerminated(const std::shared_ptr<ChannelBroadcastState>& channelState) noexcept {
  if (!channelState) return;
  std::shared_ptr<SubscriberState> snapshot[kMaxChannelSubscribers];
  std::size_t count = 0;
  {
    std::unique_lock<std::shared_mutex> lock(channelState->subscribersMutex);
    channelState->terminated = true;
    for (const auto& entry : channelState->subscribers) {
      if (count < kMaxChannelSubscribers) {
        snapshot[count++] = entry.second;
      }
    }
    channelState->subscribers.clear();
  }
  for (std::size_t index = 0; index < count; ++index) {
    auto& sub = snapshot[index];
    {
      std::lock_guard<std::mutex> subLock(sub->mutex);
      sub->terminated = true;
      sub->queue.clear();
    }
    sub->notEmpty.notify_all();
  }
}

ofsn_status_t channelSubscribe(
    ofsn_channel_t* channel, std::uint64_t* output) noexcept {
  if (output == nullptr) return OFSN_ERR_NULL_PTR;
  *output = 0;
  ChannelLease lease(channel, true);
  if (lease.status() != OFSN_OK) return lease.status();
  const auto& state = lease.state();

  ofsn_status_t innerStatus = OFSN_OK;
  const auto exStatus = ofsl::runtime::invokeWithExceptionStatus([&] {
    std::uint64_t maxPayloadBytes = 0;
    bool closed = false;
    bool terminated = false;
    readChannelLimits(state, &maxPayloadBytes, &closed, &terminated);
    if (terminated) {
      innerStatus = OFSN_ERR_NOT_INITIALIZED;
      return;
    }
    if (closed) {
      innerStatus = OFSN_ERR_BUSY;
      return;
    }

    auto& channelState = state->broadcast;
    if (!channelState) {
      innerStatus = OFSN_ERR_NOT_INITIALIZED;
      return;
    }

    std::unique_lock<std::shared_mutex> lock(channelState->subscribersMutex);
    readChannelLimits(state, &maxPayloadBytes, &closed, &terminated);
    if (terminated || channelState->terminated) {
      innerStatus = OFSN_ERR_NOT_INITIALIZED;
      return;
    }
    if (closed || channelState->closed) {
      innerStatus = OFSN_ERR_BUSY;
      return;
    }
    if (channelState->subscribers.size() >= kMaxChannelSubscribers) {
      innerStatus = OFSN_ERR_RESOURCE_EXHAUSTED;
      return;
    }

    std::uint64_t candidateId = channelState->nextSubscriberId++;
    if (candidateId == 0) candidateId = channelState->nextSubscriberId++;
    while (channelState->subscribers.find(candidateId) != channelState->subscribers.end()) {
      candidateId = channelState->nextSubscriberId++;
      if (candidateId == 0) candidateId = channelState->nextSubscriberId++;
    }
    channelState->subscribers.emplace(candidateId, std::make_shared<SubscriberState>());
    *output = candidateId;
  });
  return exStatus != OFSN_OK ? exStatus : innerStatus;
}

ofsn_status_t channelUnsubscribe(
    ofsn_channel_t* channel, std::uint64_t subscriberId) noexcept {
  if (subscriberId == 0) return OFSN_ERR_INVALID_ARG;
  ChannelLease lease(channel);
  if (lease.status() != OFSN_OK) return lease.status();
  const auto& state = lease.state();

  ofsn_status_t innerStatus = OFSN_OK;
  const auto exStatus = ofsl::runtime::invokeWithExceptionStatus([&] {
    std::uint64_t maxPayloadBytes = 0;
    bool closed = false;
    bool terminated = false;
    readChannelLimits(state, &maxPayloadBytes, &closed, &terminated);
    if (terminated || !state->broadcast) {
      innerStatus = OFSN_ERR_NOT_INITIALIZED;
      return;
    }

    std::shared_ptr<SubscriberState> removed;
    {
      std::unique_lock<std::shared_mutex> lock(state->broadcast->subscribersMutex);
      if (state->broadcast->terminated) {
        innerStatus = OFSN_ERR_NOT_INITIALIZED;
        return;
      }
      const auto it = state->broadcast->subscribers.find(subscriberId);
      if (it == state->broadcast->subscribers.end()) {
        innerStatus = OFSN_ERR_NOT_INITIALIZED;
        return;
      }
      removed = std::move(it->second);
      state->broadcast->subscribers.erase(it);
    }
    {
      std::lock_guard<std::mutex> subLock(removed->mutex);
      removed->unsubscribed = true;
      removed->queue.clear();
    }
    removed->notEmpty.notify_all();
  });
  return exStatus != OFSN_OK ? exStatus : innerStatus;
}

ofsn_status_t channelPublish(
    ofsn_channel_t* channel, std::int32_t kind, std::uint64_t scalarPayload,
    const std::uint8_t* bytesPayload, std::uint64_t bytesPayloadLength,
    std::uint64_t* output) noexcept {
  if (output == nullptr) return OFSN_ERR_NULL_PTR;
  *output = 0;
  if (bytesPayload == nullptr && bytesPayloadLength != 0) return OFSN_ERR_NULL_PTR;
  if (bytesPayloadLength > static_cast<std::uint64_t>((std::numeric_limits<std::size_t>::max)())) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  }

  ChannelLease lease(channel);
  if (lease.status() != OFSN_OK) return lease.status();
  const auto& state = lease.state();

  ofsn_status_t innerStatus = OFSN_OK;
  std::uint64_t delivered = 0;
  const auto exStatus = ofsl::runtime::invokeWithExceptionStatus([&] {
    std::uint64_t maxPayloadBytes = 0;
    bool closed = false;
    bool terminated = false;
    readChannelLimits(state, &maxPayloadBytes, &closed, &terminated);
    if (terminated) {
      innerStatus = OFSN_ERR_NOT_INITIALIZED;
      return;
    }
    if (closed) {
      innerStatus = OFSN_ERR_BUSY;
      return;
    }
    if (bytesPayloadLength > maxPayloadBytes) {
      innerStatus = OFSN_ERR_RESOURCE_EXHAUSTED;
      return;
    }
    auto& channelState = state->broadcast;
    if (!channelState) return;

    std::shared_ptr<SubscriberState> targets[kMaxChannelSubscribers];
    std::size_t targetCount = 0;
    {
      std::shared_lock<std::shared_mutex> lock(channelState->subscribersMutex);
      if (channelState->terminated) {
        innerStatus = OFSN_ERR_NOT_INITIALIZED;
        return;
      }
      if (channelState->closed) {
        innerStatus = OFSN_ERR_BUSY;
        return;
      }
      for (const auto& entry : channelState->subscribers) {
        if (targetCount < kMaxChannelSubscribers) {
          targets[targetCount++] = entry.second;
        }
      }
    }
    if (targetCount == 0) return;

    BroadcastBytes sharedPayload;
    if (bytesPayloadLength != 0) {
      sharedPayload.assign(bytesPayload, bytesPayload + static_cast<std::size_t>(bytesPayloadLength));
    }
    for (std::size_t index = 0; index < targetCount; ++index) {
      const auto& sub = targets[index];
      const std::uint64_t token = channelState->allocateDeliveryToken();
      bool notify = false;
      {
        std::lock_guard<std::mutex> subLock(sub->mutex);
        if (!sub->unsubscribed && !sub->closed && !sub->terminated) {
          if (sub->queue.size() < kMaxSubscriberQueueDepth) {
            BroadcastItem item;
            item.deliveryToken = token;
            item.kind = kind;
            item.scalar = scalarPayload;
            if (index + 1 == targetCount) item.bytes = std::move(sharedPayload);
            else item.bytes = sharedPayload;
            sub->queue.push_back(std::move(item));
            ++delivered;
            notify = true;
          }
        }
      }
      if (notify) sub->notEmpty.notify_all();
    }
  });
  if (exStatus != OFSN_OK) {
    *output = 0;
    return exStatus;
  }
  if (innerStatus != OFSN_OK) {
    *output = 0;
    return innerStatus;
  }
  *output = delivered;
  return OFSN_OK;
}

ofsn_status_t channelPollSubscription(
    ofsn_channel_t* channel, std::uint64_t subscriberId,
    std::uint8_t* output, std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  ChannelLease lease(channel);
  if (lease.status() != OFSN_OK) return lease.status();
  return takeEncodedChannelResult(
      output, capacity, requiredLength,
      [&](ChannelTakeResult* out, std::uint64_t* token) {
        return broadcastPollPrepare(lease.state(), subscriberId, out, token);
      },
      [&](std::uint64_t token) {
        return broadcastTakeCommit(lease.state(), subscriberId, token);
      });
}

ofsn_status_t channelTakeSubscription(
    ofsn_channel_t* channel, std::uint64_t subscriberId,
    std::int64_t timeoutSeconds, std::int32_t timeoutNanoseconds,
    std::uint8_t* output, std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  ChannelLease lease(channel, true);
  if (lease.status() != OFSN_OK) return lease.status();
  return takeEncodedChannelResult(
      output, capacity, requiredLength,
      [&](ChannelTakeResult* out, std::uint64_t* token) {
        return broadcastTakePrepare(
            lease.state(), subscriberId, timeoutSeconds, timeoutNanoseconds, out, token);
      },
      [&](std::uint64_t token) {
        return broadcastTakeCommit(lease.state(), subscriberId, token);
      });
}

}  // namespace ofsl::execution_channel
