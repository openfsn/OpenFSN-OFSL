// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2c-ofstd-db-compression-split
// execution_channel 内部状态、句柄生命周期租约与广播状态共享定义。
#ifndef OPENFSN_OFSL_CPP_CORE_EXECUTION_CHANNEL_INTERNAL_HPP_
#define OPENFSN_OFSL_CPP_CORE_EXECUTION_CHANNEL_INTERNAL_HPP_

#include "execution_channel_core.h"

#include "../../runtime/ofsn_exception_status.h"
#include "../../runtime/ofsn_status.h"
#include "../ofstd/ofstd_storage.h"

#include <atomic>
#include <chrono>
#include <condition_variable>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <deque>
#include <limits>
#include <memory>
#include <mutex>
#include <new>
#include <shared_mutex>
#include <utility>
#include <vector>

namespace ofsl::execution_channel {

inline constexpr std::size_t kMaxChannelSubscribers = 256;
inline constexpr std::size_t kMaxSubscriberQueueDepth = 4096;

using BroadcastBytes = ofsl::ofstd::ValueStorage<std::uint8_t>;

struct ChannelItem final {
  std::uint64_t deliveryToken = 0;
  std::int32_t kind = 0;
  std::uint64_t scalar = 0;
  std::vector<std::uint8_t> bytes;
};

struct BroadcastItem final {
  std::uint64_t deliveryToken = 0;
  std::int32_t kind = 0;
  std::uint64_t scalar = 0;
  BroadcastBytes bytes;
};

struct SubscriberState final {
  std::mutex mutex;
  std::condition_variable notEmpty;
  std::deque<BroadcastItem> queue;
  bool unsubscribed = false;
  bool closed = false;
  bool terminated = false;
};

struct ChannelBroadcastState final {
  std::shared_mutex subscribersMutex;
  ofsl::ofstd::UInt64Map<std::shared_ptr<SubscriberState>> subscribers;
  std::uint64_t nextSubscriberId = 1;
  std::atomic<std::uint64_t> nextDeliveryToken{1};
  bool closed = false;
  bool terminated = false;

  std::uint64_t allocateDeliveryToken() noexcept {
    std::uint64_t value = nextDeliveryToken.fetch_add(1, std::memory_order_relaxed);
    if (value == 0) {
      value = nextDeliveryToken.fetch_add(1, std::memory_order_relaxed);
    }
    return value;
  }
};

struct ChannelState final {
  std::mutex mutex;
  std::condition_variable notEmpty;
  std::condition_variable notFull;
  std::uint64_t capacity = 0;
  std::uint64_t maxPayloadBytes = 0;
  bool closed = false;
  bool terminated = false;
  std::deque<ChannelItem> items;
  std::shared_ptr<ChannelBroadcastState> broadcast;
};

}  // namespace ofsl::execution_channel

struct ofsn_channel final {
  std::shared_ptr<ofsl::execution_channel::ChannelState> state;
  std::uint64_t activeOperations = 0;
  std::uint64_t waiterOperations = 0;
  bool active = false;
  bool closing = false;
  ofsn_channel* previous = nullptr;
  ofsn_channel* next = nullptr;
};

namespace ofsl::execution_channel {

ofsn_status_t generatedCanonicalEncodeChannelTakeResult(
    const ChannelTakeResult& input, std::uint8_t* output, std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept;

struct ChannelRegistry final {
  std::mutex mutex;
  std::condition_variable condition;
  ofsn_channel* head = nullptr;
  ofsn_channel* tail = nullptr;
  std::uint64_t activeOperations = 0;
  std::uint64_t waiterOperations = 0;
  std::atomic<std::uint64_t> nextDeliveryToken{1};
  bool active = true;
  bool destroying = false;
  bool cleaningUp = false;

  ~ChannelRegistry() noexcept;
  std::uint64_t allocateDeliveryToken() noexcept {
    std::uint64_t value = nextDeliveryToken.fetch_add(1, std::memory_order_relaxed);
    if (value == 0) value = nextDeliveryToken.fetch_add(1, std::memory_order_relaxed);
    return value;
  }
};

ChannelRegistry& channelRegistry() noexcept;

class ChannelLease final {
public:
  explicit ChannelLease(ofsn_channel_t* handle, bool waiter = false) noexcept
      : handle_(handle), waiter_(waiter) {
    if (handle_ == nullptr) {
      status_ = OFSN_ERR_NOT_INITIALIZED;
      return;
    }
    auto& registry = channelRegistry();
    std::lock_guard<std::mutex> lock(registry.mutex);
    bool found = false;
    for (auto* cur = registry.head; cur != nullptr; cur = cur->next) {
      if (cur == handle_) { found = true; break; }
    }
    if (!found || !registry.active || !handle_->active || !handle_->state) {
      status_ = OFSN_ERR_NOT_INITIALIZED;
      return;
    }
    if (handle_->closing) {
      status_ = OFSN_ERR_BUSY;
      return;
    }
    ++handle_->activeOperations;
    ++registry.activeOperations;
    if (waiter_) {
      ++handle_->waiterOperations;
      ++registry.waiterOperations;
    }
    state_ = handle_->state;
    status_ = OFSN_OK;
  }

  ~ChannelLease() {
    if (status_ != OFSN_OK) return;
    auto& registry = channelRegistry();
    std::lock_guard<std::mutex> lock(registry.mutex);
    if (waiter_) {
      --handle_->waiterOperations;
      --registry.waiterOperations;
    }
    --handle_->activeOperations;
    --registry.activeOperations;
    if (registry.activeOperations == 0 && registry.waiterOperations == 0) {
      registry.condition.notify_all();
    }
  }

  ChannelLease(const ChannelLease&) = delete;
  ChannelLease& operator=(const ChannelLease&) = delete;

  ofsn_status_t status() const noexcept { return status_; }
  const std::shared_ptr<ChannelState>& state() const noexcept { return state_; }

private:
  ofsn_channel_t* handle_ = nullptr;
  std::shared_ptr<ChannelState> state_;
  ofsn_status_t status_ = OFSN_ERR_NOT_INITIALIZED;
  bool waiter_ = false;
};

inline bool parseTimeoutDuration(
    std::int64_t seconds, std::int32_t nanoseconds,
    std::chrono::nanoseconds* outTimeout) noexcept {
  if (outTimeout == nullptr || seconds < 0 || nanoseconds < 0 || nanoseconds >= 1'000'000'000) {
    return false;
  }
  constexpr std::int64_t kMaxSeconds = 3'153'600'000LL;
  if (seconds > kMaxSeconds) {
    *outTimeout = std::chrono::seconds(kMaxSeconds);
    return true;
  }
  *outTimeout = std::chrono::seconds(seconds) + std::chrono::nanoseconds(nanoseconds);
  return true;
}

template <typename Prepare, typename Commit>
inline ofsn_status_t takeEncodedChannelResult(
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength,
    Prepare&& prepare, Commit&& commit) noexcept {
  if (requiredLength == nullptr) return OFSN_ERR_NULL_PTR;
  ChannelTakeResult result{};
  std::uint64_t token = 0;
  const auto prepStatus = prepare(&result, &token);
  if (prepStatus != OFSN_OK) return prepStatus;
  std::uint64_t encodedLength = 0;
  const auto probed = generatedCanonicalEncodeChannelTakeResult(result, nullptr, 0, &encodedLength);
  if (probed != OFSN_OK) return probed;
  if (output == nullptr && capacity == 0) {
    *requiredLength = encodedLength;
    return OFSN_OK;
  }
  if (output == nullptr) return OFSN_ERR_NULL_PTR;
  if (capacity < encodedLength) {
    *requiredLength = encodedLength;
    return OFSN_ERR_BUFFER_TOO_SMALL;
  }
  if (encodedLength > static_cast<std::uint64_t>(std::vector<std::uint8_t>().max_size())) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  }
  std::vector<std::uint8_t> encodedBytes;
  try {
    encodedBytes.resize(static_cast<std::size_t>(encodedLength));
  } catch (...) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  }
  std::uint64_t tempLen = encodedLength;
  const auto encoded = generatedCanonicalEncodeChannelTakeResult(
      result, encodedBytes.data(), encodedBytes.size(), &tempLen);
  if (encoded != OFSN_OK) return encoded;
  if (tempLen != encodedLength) return OFSN_ERR_INTERNAL;
  const auto committed = commit(token);
  if (committed != OFSN_OK) return committed;
  if (encodedLength != 0) std::memcpy(output, encodedBytes.data(), encodedBytes.size());
  *requiredLength = tempLen;
  return OFSN_OK;
}

void markBroadcastClosed(const std::shared_ptr<ChannelBroadcastState>& broadcast) noexcept;
void markBroadcastTerminated(const std::shared_ptr<ChannelBroadcastState>& broadcast) noexcept;

}  // namespace ofsl::execution_channel

#endif
