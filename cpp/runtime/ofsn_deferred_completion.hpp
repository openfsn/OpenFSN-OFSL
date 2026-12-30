#ifndef OPENFSN_OFSL_CPP_RUNTIME_OFSN_DEFERRED_COMPLETION_HPP_
#define OPENFSN_OFSL_CPP_RUNTIME_OFSN_DEFERRED_COMPLETION_HPP_

#include "ofsn_callback_bridge.hpp"
#include "ofsn_exception_status.h"
#include "../core/ofstd/ofstd_storage.h"

#include <cstdint>
#include <cstddef>
#include <limits>
#include <memory>
#include <mutex>
#include <utility>

namespace ofsl::runtime {

enum class DeferredOperationState : std::uint8_t {
  pending,
  ready,
  failed,
  cancelled,
  consumed,
};

struct DeferredRequestToken final {
  std::uint64_t ownerToken = 0;
  std::uint64_t generation = 0;
  std::uint64_t requestToken = 0;
};

struct DeferredWaiterToken final {
  std::uint64_t ownerToken = 0;
  std::uint64_t generation = 0;
  std::uint64_t requestToken = 0;
  std::uint64_t waiterToken = 0;
};

struct CallbackScope final {
  std::uint64_t ownerToken = 0;
  std::uint64_t generation = 0;
  std::uint64_t requestToken = 0;
  std::uint64_t causalToken = 0;
};

#define OFSN_DEFERRED_CORE_INVOCATION_DEFINED 1

enum class DeferredCorePhase : std::uint8_t {
  synchronous,
  start,
  complete,
};

enum class DeferredCoreCarrierKind : std::uint8_t {
  bytes,
  scalar,
  resource,
};

struct DeferredCoreRawCarrier final {
  DeferredCoreCarrierKind kind = DeferredCoreCarrierKind::bytes;
  ofsl::ofstd::ValueStorage<std::uint8_t> value;
};

struct DeferredCoreInvocation final {
  DeferredCorePhase phase = DeferredCorePhase::synchronous;
  ofsl::ofstd::ValueStorage<DeferredCoreRawCarrier> inputs;
  ofsl::ofstd::ValueStorage<std::uint8_t> request;
  ofsl::ofstd::ValueStorage<std::uint8_t> response;
  ofsl::ofstd::ValueStorage<std::uint8_t> result;
  ofsl::ofstd::ValueStorage<std::uint8_t> continuation;
  std::shared_ptr<void> retainedOwner;
  ofsn_status_t responseStatus = OFSN_OK;
  bool resultPresent = true;
  bool pending = false;

  [[nodiscard]] ofsl::ofstd::TextStorage correlationKey() const {
    ofsl::ofstd::TextStorage key(1, '\x01');
    for (const auto& carrier : inputs) {
      key.push_back(static_cast<char>(carrier.kind));
      const auto length = static_cast<std::uint64_t>(carrier.value.size());
      for (std::uint32_t shift = 0; shift < 64; shift += 8) {
        key.push_back(static_cast<char>((length >> shift) & 0xffU));
      }
      if (!carrier.value.empty()) {
        key.append(reinterpret_cast<const char*>(carrier.value.data()), carrier.value.size());
      }
    }
    return key;
  }
};

template <typename Payload>
struct DeferredCoreCompletionResult final {
  ofsn_status_t dispatchStatus = OFSN_OK;
  ofsn_status_t coreStatus = OFSN_OK;
  Payload value{};
};

inline ofsn_status_t appendDeferredCoreRawCarrier(
    DeferredCoreInvocation& invocation,
    DeferredCoreCarrierKind kind,
    const void* value,
    std::uint64_t length) noexcept {
  if (value == nullptr && length != 0) return OFSN_ERR_NULL_PTR;
  if (length > static_cast<std::uint64_t>(std::numeric_limits<std::size_t>::max())) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  }
  const ofsn_status_t status = invokeWithExceptionStatus([&] {
    DeferredCoreRawCarrier carrier{};
    carrier.kind = kind;
    if (length != 0) {
      const auto* bytes = static_cast<const std::uint8_t*>(value);
      carrier.value.assign(bytes, bytes + static_cast<std::size_t>(length));
    }
    invocation.inputs.push_back(std::move(carrier));
  });
  return status == OFSN_OK ? OFSN_OK : OFSN_ERR_RESOURCE_EXHAUSTED;
}

inline ofsn_status_t encodeDeferredCoreResult(
    const DeferredCoreInvocation& invocation,
    DeferredCoreCarrierKind kind,
    std::size_t expectedSize,
    bool optional,
    bool voidResult,
    ofsl::ofstd::ValueStorage<std::uint8_t>* output) noexcept {
  if (output == nullptr) return OFSN_ERR_NULL_PTR;
  if (!optional && !invocation.resultPresent) return OFSN_ERR_INTERNAL;
  if (voidResult && !invocation.result.empty()) return OFSN_ERR_INTERNAL;
  if (invocation.resultPresent && !voidResult
      && (kind == DeferredCoreCarrierKind::scalar || kind == DeferredCoreCarrierKind::resource)
      && invocation.result.size() != expectedSize) return OFSN_ERR_INTERNAL;
  if (invocation.resultPresent && kind == DeferredCoreCarrierKind::resource) {
    bool isNull = !invocation.result.empty();
    for (const auto byte : invocation.result) isNull = isNull && byte == 0;
    if (isNull) return OFSN_ERR_INTERNAL;
  }
  const ofsn_status_t status = invokeWithExceptionStatus([&] {
    output->clear();
    output->reserve(invocation.result.size() + (optional ? 1U : 0U));
    if (optional) output->push_back(invocation.resultPresent ? 1U : 0U);
    if (invocation.resultPresent && !voidResult) {
      output->insert(output->end(), invocation.result.begin(), invocation.result.end());
    }
  });
  return status == OFSN_OK ? OFSN_OK : OFSN_ERR_RESOURCE_EXHAUSTED;
}

inline std::uint64_t nextDeferredOwnerToken() noexcept {
  static std::mutex mutex;
  static std::uint64_t next = 1;
  std::lock_guard lock(mutex);
  if (next == 0 || next == std::numeric_limits<std::uint64_t>::max()) return 0;
  return next++;
}

template <typename Payload, typename Continuation = ofsl::ofstd::ValueStorage<std::uint8_t>>
class DeferredCompletionStore final {
public:
  // WHY：所有宿主共享同一代际与因果校验，迟到回调只能落到可验证的活动请求。
  using Callback = void (*)(const CallbackScope&, void*);
  using Release = void (*)(void*);

  struct BeginResult final {
    ofsn_status_t status = OFSN_ERR_INTERNAL;
    DeferredRequestToken request{};
    DeferredWaiterToken waiter{};
    bool created = false;
  };

  struct RequestTakeResult final {
    ofsn_status_t status = OFSN_ERR_INTERNAL;
    CallbackScope scope{};
    ofsl::ofstd::TextStorage key;
    ofsl::ofstd::ValueStorage<std::uint8_t> requestBytes;
  };

  struct PollResult final {
    ofsn_status_t status = OFSN_ERR_INTERNAL;
    DeferredOperationState state = DeferredOperationState::cancelled;
  };

  struct TakeResult final {
    ofsn_status_t status = OFSN_ERR_INTERNAL;
    DeferredOperationState state = DeferredOperationState::cancelled;
    ofsl::ofstd::Optional<Payload> value;
  };

  DeferredCompletionStore(
      std::uint64_t ownerToken,
      Release release = nullptr,
      void* userData = nullptr,
      std::uint64_t generation = 1) noexcept
      : ownerToken_(ownerToken), generation_(generation), release_(release), userData_(userData) {}

  DeferredCompletionStore(const DeferredCompletionStore&) = delete;
  DeferredCompletionStore& operator=(const DeferredCompletionStore&) = delete;

  ~DeferredCompletionStore() { (void)dispose(); }

  [[nodiscard]] ofsn_status_t setGeneration(std::uint64_t generation) {
    std::lock_guard lock(mutex_);
    if (disposed_ || generation == 0 || generation == generation_) return OFSN_ERR_INVALID_ARG;
    generation_ = generation;
    return OFSN_OK;
  }

  template <typename Key>
  [[nodiscard]] BeginResult begin(const Key& key, const CallbackScope* scope = nullptr) {
    return beginWithRequest(key, key, scope);
  }

  template <typename Key, typename Bytes>
  [[nodiscard]] BeginResult beginWithRequest(
      const Key& key,
      const Bytes& requestBytes,
      const CallbackScope* scope = nullptr,
      bool coreInitializationPending = false) {
    std::lock_guard lock(mutex_);
    if (disposed_) return {.status = OFSN_ERR_NOT_INITIALIZED};
    if (key.size() == 0) return {.status = OFSN_ERR_INVALID_ARG};
    if (scope != nullptr) {
      const Operation* operation = findScope(*scope);
      if (operation != nullptr && operation->state == DeferredOperationState::pending && operation->scopeLive) {
        return {.status = OFSN_ERR_BUSY};
      }
      return {.status = OFSN_ERR_INVALID_ARG};
    }

    for (auto& [requestToken, operation] : operations_) {
      (void)requestToken;
      if (sameKey(operation->key, key)
          && operation->request.generation == generation_
          && operation->state == DeferredOperationState::pending) {
        std::uint64_t waiterToken = 0;
        if (!nextToken(nextWaiterToken_, &waiterToken)) return {.status = OFSN_ERR_RESOURCE_EXHAUSTED};
        operation->waiters.insert(waiterToken);
        return makeBeginResult(*operation, waiterToken, false);
      }
    }

    auto operation = std::make_unique<Operation>();
    std::uint64_t requestToken = 0;
    std::uint64_t waiterToken = 0;
    if (!nextToken(nextRequestToken_, &requestToken)
        || !nextToken(nextWaiterToken_, &waiterToken)) {
      return {.status = OFSN_ERR_RESOURCE_EXHAUSTED};
    }
    operation->request = {
      .ownerToken = ownerToken_,
      .generation = generation_,
      .requestToken = requestToken,
    };
    operation->key.assign(key.data(), key.size());
    if (requestBytes.size() != 0) {
      operation->requestBytes.assign(requestBytes.data(), requestBytes.data() + requestBytes.size());
    }
    operation->coreInitialized = !coreInitializationPending;
    operation->owner = std::make_unique<CallbackOwner<Callback, Release>>(nullptr, release_, userData_);
    operation->waiters.insert(waiterToken);
    const auto requestId = operation->request.requestToken;
    auto [inserted, ok] = operations_.emplace(requestId, std::move(operation));
    (void)ok;
    return makeBeginResult(*inserted->second, waiterToken, true);
  }

  template <typename Bytes>
  [[nodiscard]] ofsn_status_t initializeCore(
      const DeferredRequestToken& request,
      bool pending,
      const Bytes& requestBytes,
      Continuation continuation,
      std::shared_ptr<void> retainedOwner,
      Payload immediateValue,
      ofsn_status_t immediateStatus = OFSN_OK) {
    std::unique_ptr<CallbackOwner<Callback, Release>> release;
    {
      std::lock_guard lock(mutex_);
      Operation* operation = findRequest(request);
      if (operation == nullptr
          || operation->state != DeferredOperationState::pending
          || operation->coreInitialized) {
        return OFSN_ERR_INVALID_ARG;
      }
      operation->requestBytes.clear();
      if (requestBytes.size() != 0) {
        operation->requestBytes.assign(requestBytes.data(), requestBytes.data() + requestBytes.size());
      }
      operation->continuation = std::move(continuation);
      operation->continuationReady = pending;
      operation->retainedOwner = std::move(retainedOwner);
      operation->coreInitialized = true;
      if (pending) return OFSN_OK;
      operation->value = std::move(immediateValue);
      operation->completionStatus = immediateStatus;
      operation->state = immediateStatus == OFSN_OK
          ? DeferredOperationState::ready
          : DeferredOperationState::failed;
      operation->scopeLive = false;
      operation->continuation = Continuation{};
      operation->retainedOwner.reset();
      release = std::move(operation->owner);
    }
    return OFSN_OK;
  }

  [[nodiscard]] ofsn_status_t failCoreInitialization(
      const DeferredRequestToken& request,
      ofsn_status_t failureStatus) {
    std::unique_ptr<CallbackOwner<Callback, Release>> release;
    {
      std::lock_guard lock(mutex_);
      Operation* operation = findRequest(request);
      if (operation == nullptr
          || operation->state != DeferredOperationState::pending
          || operation->coreInitialized) {
        return OFSN_ERR_INVALID_ARG;
      }
      operation->coreInitialized = true;
      operation->completionStatus = failureStatus;
      operation->state = DeferredOperationState::failed;
      operation->scopeLive = false;
      operation->continuationReady = false;
      operation->continuation = Continuation{};
      operation->retainedOwner.reset();
      release = std::move(operation->owner);
    }
    return OFSN_OK;
  }

  [[nodiscard]] RequestTakeResult requestTake(const DeferredRequestToken& request) {
    std::lock_guard lock(mutex_);
    Operation* operation = findRequest(request);
    if (operation == nullptr || operation->state != DeferredOperationState::pending) {
      return {.status = OFSN_ERR_INVALID_ARG};
    }
    if (!operation->coreInitialized) return {.status = OFSN_ERR_BUSY};
    if (operation->requestTaken && operation->scope.has_value()) {
      return {
        .status = OFSN_OK,
        .scope = *operation->scope,
        .key = operation->key,
        .requestBytes = operation->requestBytes,
      };
    }
    std::uint64_t causalToken = 0;
    if (!nextToken(nextCausalToken_, &causalToken)) return {.status = OFSN_ERR_RESOURCE_EXHAUSTED};
    operation->requestTaken = true;
    operation->scopeLive = true;
    operation->scope = CallbackScope{
      .ownerToken = operation->request.ownerToken,
      .generation = operation->request.generation,
      .requestToken = operation->request.requestToken,
      .causalToken = causalToken,
    };
    return {
      .status = OFSN_OK,
      .scope = *operation->scope,
      .key = operation->key,
      .requestBytes = operation->requestBytes,
    };
  }

  [[nodiscard]] ofsn_status_t complete(
      const CallbackScope& scope,
      Payload value,
      ofsn_status_t completionStatus = OFSN_OK) {
    std::unique_ptr<CallbackOwner<Callback, Release>> release;
    {
      std::lock_guard lock(mutex_);
      Operation* operation = findScope(scope);
      if (operation == nullptr
          || operation->state != DeferredOperationState::pending
          || !operation->scopeLive) {
        return OFSN_ERR_INVALID_ARG;
      }
      operation->value = std::move(value);
      operation->completionStatus = completionStatus;
      operation->state = completionStatus == OFSN_OK
          ? DeferredOperationState::ready
          : DeferredOperationState::failed;
      operation->scopeLive = false;
      release = std::move(operation->owner);
    }
    return OFSN_OK;
  }

  template <typename CoreCompletion>
  [[nodiscard]] ofsn_status_t completeCore(
      const CallbackScope& scope,
      CoreCompletion&& completeCoreInvocation) {
    std::unique_ptr<CallbackOwner<Callback, Release>> release;
    Continuation continuationSnapshot{};
    std::shared_ptr<void> retainedOwnerSnapshot;
    {
      std::lock_guard lock(mutex_);
      Operation* operation = findScope(scope);
      if (operation == nullptr
          || operation->state != DeferredOperationState::pending
          || !operation->scopeLive
          || !operation->coreInitialized
          || !operation->continuationReady) {
        return OFSN_ERR_INVALID_ARG;
      }
      if (operation->completionInProgress) return OFSN_ERR_BUSY;
      const ofsn_status_t snapshotStatus = invokeWithBadAllocStatus([&] {
        continuationSnapshot = operation->continuation;
      }, OFSN_ERR_RESOURCE_EXHAUSTED);
      if (snapshotStatus != OFSN_OK) return snapshotStatus;
      retainedOwnerSnapshot = operation->retainedOwner;
      operation->completionInProgress = true;
    }

    DeferredCoreCompletionResult<Payload> completion{};
    const ofsn_status_t dispatchExceptionStatus = invokeWithExceptionStatus([&] {
      completion = completeCoreInvocation(continuationSnapshot, retainedOwnerSnapshot);
    });
    if (dispatchExceptionStatus != OFSN_OK) {
      completion.dispatchStatus = dispatchExceptionStatus == OFSN_ERR_RESOURCE_EXHAUSTED
          ? OFSN_ERR_RESOURCE_EXHAUSTED
          : OFSN_ERR_INTERNAL;
    }

    {
      std::lock_guard lock(mutex_);
      Operation* operation = findScope(scope);
      if (operation == nullptr
          || operation->state != DeferredOperationState::pending
          || !operation->scopeLive
          || !operation->completionInProgress) {
        return OFSN_ERR_INVALID_ARG;
      }
      if (completion.dispatchStatus != OFSN_OK) {
        operation->completionInProgress = false;
        return completion.dispatchStatus;
      }
      const ofsn_status_t assignmentStatus = invokeWithExceptionStatus([&] {
        operation->value = std::move(completion.value);
      });
      if (assignmentStatus != OFSN_OK) {
        operation->completionInProgress = false;
        return assignmentStatus == OFSN_ERR_RESOURCE_EXHAUSTED
            ? OFSN_ERR_RESOURCE_EXHAUSTED
            : OFSN_ERR_INTERNAL;
      }
      operation->completionStatus = completion.coreStatus;
      operation->state = completion.coreStatus == OFSN_OK
          ? DeferredOperationState::ready
          : DeferredOperationState::failed;
      operation->scopeLive = false;
      operation->continuationReady = false;
      operation->completionInProgress = false;
      operation->continuation = Continuation{};
      operation->retainedOwner.reset();
      release = std::move(operation->owner);
    }
    return OFSN_OK;
  }

  [[nodiscard]] PollResult poll(const DeferredWaiterToken& waiter) const {
    std::lock_guard lock(mutex_);
    const Operation* operation = findWaiter(waiter);
    if (operation == nullptr) return {.status = OFSN_ERR_NOT_INITIALIZED};
    return {.status = OFSN_OK, .state = operation->state};
  }

  [[nodiscard]] TakeResult take(const DeferredWaiterToken& waiter) {
    std::lock_guard lock(mutex_);
    Operation* operation = findWaiter(waiter);
    if (operation == nullptr) return {.status = OFSN_ERR_NOT_INITIALIZED};
    if (operation->state != DeferredOperationState::ready
        && operation->state != DeferredOperationState::failed) {
      return {.status = OFSN_ERR_BUSY, .state = operation->state};
    }
    operation->waiters.erase(waiter.waiterToken);
    const auto resultState = operation->waiters.empty()
      ? DeferredOperationState::consumed
      : operation->state;
    TakeResult result{
      .status = operation->completionStatus,
      .state = resultState,
      .value = operation->waiters.empty() ? std::move(operation->value) : operation->value,
    };
    if (operation->waiters.empty()) {
      operation->state = DeferredOperationState::consumed;
      operations_.erase(operation->request.requestToken);
    }
    return result;
  }

  [[nodiscard]] ofsn_status_t cancel(const DeferredWaiterToken& waiter) {
    std::unique_ptr<CallbackOwner<Callback, Release>> release;
    {
      std::lock_guard lock(mutex_);
      Operation* operation = findWaiter(waiter);
      if (operation == nullptr) return OFSN_ERR_NOT_INITIALIZED;
      operation->waiters.erase(waiter.waiterToken);
      if (operation->waiters.empty()) {
        if (operation->state == DeferredOperationState::pending) operation->state = DeferredOperationState::cancelled;
        operation->scopeLive = false;
        release = std::move(operation->owner);
        operations_.erase(operation->request.requestToken);
      }
    }
    return OFSN_OK;
  }

  [[nodiscard]] ofsn_status_t destroy(const DeferredRequestToken& request) {
    std::unique_ptr<CallbackOwner<Callback, Release>> release;
    {
      std::lock_guard lock(mutex_);
      Operation* operation = findRequest(request);
      if (operation == nullptr) return OFSN_ERR_NOT_INITIALIZED;
      operation->scopeLive = false;
      release = std::move(operation->owner);
      operations_.erase(operation->request.requestToken);
    }
    return OFSN_OK;
  }

  [[nodiscard]] ofsn_status_t destroy(const DeferredWaiterToken& waiter) {
    std::unique_ptr<CallbackOwner<Callback, Release>> release;
    {
      std::lock_guard lock(mutex_);
      Operation* operation = findWaiter(waiter);
      if (operation == nullptr) return OFSN_ERR_NOT_INITIALIZED;
      operation->waiters.erase(waiter.waiterToken);
      if (!operation->waiters.empty()) return OFSN_OK;
      if (operation->state == DeferredOperationState::pending) {
        operation->state = DeferredOperationState::cancelled;
      }
      operation->scopeLive = false;
      release = std::move(operation->owner);
      operations_.erase(operation->request.requestToken);
    }
    return OFSN_OK;
  }

  [[nodiscard]] ofsn_status_t dispose() {
    ofsl::ofstd::ValueStorage<std::unique_ptr<CallbackOwner<Callback, Release>>> releases;
    {
      std::lock_guard lock(mutex_);
      if (disposed_) return OFSN_OK;
      disposed_ = true;
      collectOwners(releases);
      operations_.clear();
    }
    return OFSN_OK;
  }

private:
  struct Operation final {
    DeferredRequestToken request{};
    ofsl::ofstd::TextStorage key;
    ofsl::ofstd::ValueStorage<std::uint8_t> requestBytes;
    DeferredOperationState state = DeferredOperationState::pending;
    ofsn_status_t completionStatus = OFSN_OK;
    ofsl::ofstd::Optional<Payload> value;
    ofsl::ofstd::Optional<CallbackScope> scope;
    bool scopeLive = false;
    bool requestTaken = false;
    bool coreInitialized = true;
    bool continuationReady = false;
    bool completionInProgress = false;
    Continuation continuation{};
    std::shared_ptr<void> retainedOwner;
    std::unique_ptr<CallbackOwner<Callback, Release>> owner;
    ofsl::ofstd::UInt64Set waiters;
  };

  static bool nextToken(std::uint64_t& value, std::uint64_t* output) noexcept {
    if (output == nullptr || value == 0 || value == std::numeric_limits<std::uint64_t>::max()) return false;
    *output = value++;
    return true;
  }

  template <typename Key>
  static bool sameKey(const ofsl::ofstd::TextStorage& stored, const Key& key) noexcept {
    return stored.size() == key.size()
      && std::char_traits<char>::compare(stored.data(), key.data(), stored.size()) == 0;
  }

  [[nodiscard]] BeginResult makeBeginResult(
      const Operation& operation,
      std::uint64_t waiterToken,
      bool created) const noexcept {
    return {
      .status = OFSN_OK,
      .request = operation.request,
      .waiter = {
        .ownerToken = operation.request.ownerToken,
        .generation = operation.request.generation,
        .requestToken = operation.request.requestToken,
        .waiterToken = waiterToken,
      },
      .created = created,
    };
  }

  [[nodiscard]] Operation* findRequest(const DeferredRequestToken& request) noexcept {
    if (request.ownerToken != ownerToken_ || request.requestToken == 0) return nullptr;
    auto found = operations_.find(request.requestToken);
    if (found == operations_.end() || found->second->request.generation != request.generation) return nullptr;
    return found->second.get();
  }

  [[nodiscard]] const Operation* findRequest(const DeferredRequestToken& request) const noexcept {
    if (request.ownerToken != ownerToken_ || request.requestToken == 0) return nullptr;
    auto found = operations_.find(request.requestToken);
    if (found == operations_.end() || found->second->request.generation != request.generation) return nullptr;
    return found->second.get();
  }

  void collectOwners(ofsl::ofstd::ValueStorage<std::unique_ptr<CallbackOwner<Callback, Release>>>& releases) {
    for (auto& [requestToken, operation] : operations_) {
      (void)requestToken;
      operation->scopeLive = false;
      if (operation->owner) releases.push_back(std::move(operation->owner));
    }
  }

  [[nodiscard]] Operation* findScope(const CallbackScope& scope) noexcept {
    Operation* operation = findRequest({scope.ownerToken, scope.generation, scope.requestToken});
    if (operation == nullptr || !operation->scope.has_value() || operation->scope.value().causalToken != scope.causalToken) return nullptr;
    return operation;
  }

  [[nodiscard]] const Operation* findWaiter(const DeferredWaiterToken& waiter) const noexcept {
    const Operation* operation = findRequest({waiter.ownerToken, waiter.generation, waiter.requestToken});
    if (operation == nullptr || waiter.waiterToken == 0 || !operation->waiters.contains(waiter.waiterToken)) return nullptr;
    return operation;
  }

  [[nodiscard]] Operation* findWaiter(const DeferredWaiterToken& waiter) noexcept {
    Operation* operation = findRequest({waiter.ownerToken, waiter.generation, waiter.requestToken});
    if (operation == nullptr || waiter.waiterToken == 0 || !operation->waiters.contains(waiter.waiterToken)) return nullptr;
    return operation;
  }

  std::uint64_t ownerToken_ = 0;
  std::uint64_t generation_ = 1;
  Release release_ = nullptr;
  void* userData_ = nullptr;
  std::uint64_t nextRequestToken_ = 1;
  std::uint64_t nextWaiterToken_ = 1;
  std::uint64_t nextCausalToken_ = 1;
  bool disposed_ = false;
  ofsl::ofstd::UInt64Map<std::unique_ptr<Operation>> operations_;
  mutable std::mutex mutex_;
};

}  // namespace ofsl::runtime

#endif
