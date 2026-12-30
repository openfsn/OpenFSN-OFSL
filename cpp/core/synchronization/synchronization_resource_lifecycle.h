#ifndef OPENFSN_OFSL_CPP_CORE_SYNCHRONIZATION_RESOURCE_LIFECYCLE_H_
#define OPENFSN_OFSL_CPP_CORE_SYNCHRONIZATION_RESOURCE_LIFECYCLE_H_

// @aiep ofsl-ofstd-v2-0-0-breaking-public-surface-upgrade-plan#feature/ofstd-wave2

#include "synchronization_core.h"

#include "../../c_api/ofsn_synchronization.h"
#include "../../runtime/ofsn_exception_status.h"
#include "../../runtime/ofsn_l0_security.hpp"

#include <algorithm>
#include <condition_variable>
#include <cstddef>
#include <cstdint>
#include <memory>
#include <mutex>
#include <new>
#include <utility>
#include <vector>

namespace ofsl::synchronization::detail {

// WHY：同步资源共享同一 owner/envelope 生命周期，避免每种句柄形成独立 registry。
class SynchronizationOwner;

enum class ResourceEnvelopeState : std::uint8_t {
  active,
  closing,
  tombstone,
};

struct ResourceEnvelope final {
  SynchronizationOwner* owner = nullptr;
  void* wrapper = nullptr;
  const void* typeTag = nullptr;
  std::uint64_t token = 0;
  std::uint64_t payload = 0;
  ResourceEnvelopeState state = ResourceEnvelopeState::active;
  std::size_t dependentCount = 0;
  std::size_t activeOperations = 0;
  std::size_t waiterCount = 0;
  std::vector<ResourceEnvelope*> dependencies;
  ResourceEnvelope* previous = nullptr;
  ResourceEnvelope* next = nullptr;
  ofsn_status_t (*closePayload)(SynchronizationOwner&, std::uint64_t) noexcept = nullptr;
  void (*destroyWrapper)(void*) noexcept = nullptr;
};

template <typename Resource>
inline const void* resourceTypeTag() noexcept {
  static const char tag = 0;
  return &tag;
}

template <typename Resource>
inline Resource* encodeResourceToken(const std::uint64_t token) noexcept {
  return reinterpret_cast<Resource*>(static_cast<std::uintptr_t>(token));
}

template <typename Resource>
inline std::uint64_t decodeResourceToken(const Resource* handle) noexcept {
  return static_cast<std::uint64_t>(reinterpret_cast<std::uintptr_t>(handle));
}

struct ResourceHandle {
  SynchronizationOwner* owner = nullptr;
  ResourceEnvelope* envelope = nullptr;
  bool destroyed = false;
};

class SynchronizationOwner final {
public:
  using Table = ofsl::runtime::l0::GenerationalHandleTable<ResourceEnvelope*, 16U>;

  SynchronizationOwner() = default;
  ~SynchronizationOwner() {
    std::unique_lock<std::mutex> lock(registryMutex);
    destroying = true;
    registryChanged.wait(lock, [&] { return !cleaningUp; });
    lock.unlock();
    core.beginShutdown();
    lock.lock();
    registryChanged.wait(lock, [&] { return activeOperations == 0; });
    while (registryTail != nullptr) {
      auto* envelope = registryTail;
      registryTail = envelope->previous;
      if (registryTail == nullptr) registryHead = nullptr;
      else registryTail->next = nullptr;
      if (envelope->token != 0) {
        table.release(envelope->token);
        envelope->token = 0;
      }
      if (envelope->state == ResourceEnvelopeState::active
          && envelope->payload != 0 && envelope->closePayload != nullptr) {
        lock.unlock();
        static_cast<void>(envelope->closePayload(*this, envelope->payload));
        lock.lock();
      }
      if (envelope->destroyWrapper != nullptr) {
        envelope->destroyWrapper(envelope->wrapper);
      }
      delete envelope;
    }
  }

  SynchronizationOwner(const SynchronizationOwner&) = delete;
  SynchronizationOwner& operator=(const SynchronizationOwner&) = delete;

  SynchronizationCore core;
  std::mutex registryMutex;
  std::condition_variable registryChanged;
  std::size_t activeOperations = 0;
  bool destroying = false;
  bool cleaningUp = false;
  ResourceEnvelope* registryHead = nullptr;
  ResourceEnvelope* registryTail = nullptr;
  Table table{
      ofsl::runtime::l0::resolveHandleLimit(ofsl::runtime::l0::HandleLimitProfile::LightweightDefault),
      Table::maxPlatformPointerGeneration()};
};

struct OperationGuard final {
  SynchronizationOwner* owner = nullptr;
  std::vector<ResourceEnvelope*> envelopes;

  ~OperationGuard() {
    if (owner == nullptr) return;
    std::lock_guard<std::mutex> lock(owner->registryMutex);
    for (auto* envelope : envelopes) {
      if (envelope->activeOperations != 0) --envelope->activeOperations;
      if (envelope->waiterCount != 0) --envelope->waiterCount;
    }
    if (owner->activeOperations != 0) --owner->activeOperations;
    owner->registryChanged.notify_all();
  }

  OperationGuard(const OperationGuard&) = delete;
  OperationGuard& operator=(const OperationGuard&) = delete;
  OperationGuard() = default;
};

inline SynchronizationOwner& generatedOwner() noexcept {
  static SynchronizationOwner owner;
  return owner;
}

template <typename Resource>
inline ResourceEnvelope* findEnvelopeLocked(const Resource* handle,
                                            const SynchronizationOwner& owner) noexcept {
  if (handle == nullptr) return nullptr;
  auto* const* slot = owner.table.borrow(decodeResourceToken(handle));
  if (slot == nullptr || *slot == nullptr) return nullptr;
  ResourceEnvelope* const envelope = *slot;
  if (envelope->typeTag != resourceTypeTag<Resource>()
      || envelope->owner != &owner
      || envelope->state != ResourceEnvelopeState::active
      || envelope->payload == 0) {
    return nullptr;
  }
  return envelope;
}

template <typename... Handles>
ofsn_status_t acquireOperation(OperationGuard* guard, Handles*... handles) noexcept {
  if (guard == nullptr) return OFSN_ERR_INTERNAL;
  auto& owner = generatedOwner();
  std::lock_guard<std::mutex> lock(owner.registryMutex);
  if (owner.destroying || owner.cleaningUp) return OFSN_ERR_NOT_INITIALIZED;
  std::vector<ResourceEnvelope*> envelopes;
  try {
    bool allValid = true;
    const auto appendUnique = [&](auto* handle) {
      ResourceEnvelope* const envelope = findEnvelopeLocked(handle, owner);
      if (envelope == nullptr) {
        allValid = false;
        return;
      }
      if (std::find(envelopes.begin(), envelopes.end(), envelope) == envelopes.end()) {
        envelopes.push_back(envelope);
      }
    };
    (appendUnique(handles), ...);
    if (!allValid) return OFSN_ERR_NOT_INITIALIZED;
    guard->envelopes = envelopes;
  } catch (...) {
    return ofsl::runtime::statusFromException(std::current_exception());
  }
  ++owner.activeOperations;
  for (auto* envelope : guard->envelopes) {
    ++envelope->activeOperations;
    ++envelope->waiterCount;
  }
  guard->owner = &owner;
  return OFSN_OK;
}

inline ofsn_status_t acquireOwnerOperation(OperationGuard* guard) noexcept {
  if (guard == nullptr) return OFSN_ERR_INTERNAL;
  auto& owner = generatedOwner();
  std::lock_guard<std::mutex> lock(owner.registryMutex);
  if (owner.destroying || owner.cleaningUp) return OFSN_ERR_NOT_INITIALIZED;
  ++owner.activeOperations;
  guard->owner = &owner;
  return OFSN_OK;
}

template <typename Callback, typename... Handles>
ofsn_status_t withOperation(Callback&& callback, Handles*... handles) noexcept {
  OperationGuard guard;
  const auto status = acquireOperation(&guard, handles...);
  if (status != OFSN_OK) return status;
  try {
    return callback(generatedOwner().core, guard.envelopes);
  } catch (...) {
    return ofsl::runtime::statusFromException(std::current_exception());
  }
}

inline std::uint64_t publishEnvelope(SynchronizationOwner& owner,
                                       ResourceEnvelope* envelope) noexcept {
  std::lock_guard<std::mutex> lock(owner.registryMutex);
  const std::uint64_t token = owner.table.allocate(envelope);
  if (token == 0) return 0;
  envelope->token = token;
  for (auto* dependency : envelope->dependencies) ++dependency->dependentCount;
  envelope->previous = owner.registryTail;
  if (owner.registryTail == nullptr) owner.registryHead = envelope;
  else owner.registryTail->next = envelope;
  owner.registryTail = envelope;
  return token;
}

inline void unlinkEnvelopeLocked(SynchronizationOwner& owner,
                                 ResourceEnvelope* envelope) noexcept {
  if (envelope->previous != nullptr) envelope->previous->next = envelope->next;
  else owner.registryHead = envelope->next;
  if (envelope->next != nullptr) envelope->next->previous = envelope->previous;
  else owner.registryTail = envelope->previous;
  envelope->previous = nullptr;
  envelope->next = nullptr;
}

template <typename Resource, typename Create>
ofsn_status_t createResource(Resource** output, ResourceEnvelope* dependency,
                             Create&& create,
                             ofsn_status_t (*closePayload)(
                                 SynchronizationOwner&, std::uint64_t) noexcept) noexcept {
  if (output == nullptr) return OFSN_ERR_NULL_PTR;
  *output = nullptr;
  auto& owner = generatedOwner();
  std::unique_ptr<ResourceEnvelope> envelope;
  std::unique_ptr<Resource> wrapper;
  bool payloadOpen = false;
  try {
    envelope = std::make_unique<ResourceEnvelope>();
    wrapper = std::make_unique<Resource>();
    if (dependency != nullptr) envelope->dependencies.push_back(dependency);
    envelope->owner = &owner;
    envelope->wrapper = wrapper.get();
    envelope->typeTag = resourceTypeTag<Resource>();
    envelope->closePayload = closePayload;
    envelope->destroyWrapper = [](void* value) noexcept {
      delete static_cast<Resource*>(value);
    };
    wrapper->owner = &owner;
    wrapper->envelope = envelope.get();
    envelope->payload = create(owner.core);
    payloadOpen = true;
    const std::uint64_t token = publishEnvelope(owner, envelope.get());
    if (token == 0) {
      const auto rollbackStatus = closePayload(owner, envelope->payload);
      if (rollbackStatus != OFSN_OK) {
        wrapper.release();
        envelope.release();
      }
      return OFSN_ERR_RESOURCE_EXHAUSTED;
    }
    *output = encodeResourceToken<Resource>(token);
    wrapper.release();
    envelope.release();
    return OFSN_OK;
  } catch (...) {
    const auto status = ofsl::runtime::statusFromException(std::current_exception());
    if (payloadOpen) {
      const auto rollbackStatus = closePayload(owner, envelope->payload);
      if (rollbackStatus != OFSN_OK) {
        if (publishEnvelope(owner, envelope.get()) != 0) {
          wrapper.release();
          envelope.release();
        }
      }
    }
    return status;
  }
}

template <typename Resource>
ofsn_status_t destroyResource(Resource* resource) noexcept {
  auto& owner = generatedOwner();
  OperationGuard ownerGuard;
  auto status = acquireOwnerOperation(&ownerGuard);
  if (status != OFSN_OK) return status;
  ResourceEnvelope* envelope = nullptr;
  std::uint64_t token = 0;
  {
    std::lock_guard<std::mutex> lock(owner.registryMutex);
    envelope = findEnvelopeLocked(resource, owner);
    if (envelope == nullptr) return OFSN_ERR_NOT_INITIALIZED;
    if (envelope->dependentCount != 0 || envelope->activeOperations != 0
        || envelope->waiterCount != 0) {
      return OFSN_ERR_BUSY;
    }
    envelope->state = ResourceEnvelopeState::closing;
    token = envelope->token;
  }
  status = envelope->closePayload(owner, envelope->payload);
  void (*destroyWrapper)(void*) noexcept = nullptr;
  void* wrapper = nullptr;
  {
    std::lock_guard<std::mutex> lock(owner.registryMutex);
    if (status != OFSN_OK) {
      envelope->state = ResourceEnvelopeState::active;
      return status;
    }
    envelope->payload = 0;
    envelope->state = ResourceEnvelopeState::tombstone;
    for (auto* dependency : envelope->dependencies) {
      if (dependency->dependentCount != 0) --dependency->dependentCount;
    }
    envelope->dependencies.clear();
    unlinkEnvelopeLocked(owner, envelope);
    if (token != 0) {
      owner.table.release(token);
      envelope->token = 0;
    }
    destroyWrapper = envelope->destroyWrapper;
    wrapper = envelope->wrapper;
    envelope->wrapper = nullptr;
  }
  if (destroyWrapper != nullptr && wrapper != nullptr) {
    destroyWrapper(wrapper);
  }
  delete envelope;
  return OFSN_OK;
}

}  // namespace ofsl::synchronization::detail

struct ofsn_mutex final : ofsl::synchronization::detail::ResourceHandle {};
struct ofsn_read_write_lock final : ofsl::synchronization::detail::ResourceHandle {};
struct ofsn_condition final : ofsl::synchronization::detail::ResourceHandle {};
struct ofsn_semaphore final : ofsl::synchronization::detail::ResourceHandle {};
struct ofsn_event final : ofsl::synchronization::detail::ResourceHandle {};
struct ofsn_once final : ofsl::synchronization::detail::ResourceHandle {};
struct ofsn_bounded_queue final : ofsl::synchronization::detail::ResourceHandle {};

#endif
