#include "execution_core.h"

// @aiep ofsl-ofstd-v2-0-0-breaking-public-surface-upgrade-plan#feature/ofstd-wave2
// @aiep ofsl-ofstd-v2-0-0-breaking-public-surface-upgrade-plan#feature/ofstd-green
// WHY：唯一 ExecutionOwner registry 保留跨类型 wrapper/tombstone，并以同一 envelope 收敛判活与依赖。
#include "../../c_api/ofsn_execution.h"
#include "../../runtime/ofsn_callback_bridge.hpp"
#include "../../runtime/ofsn_exception_status.h"
#include "../../runtime/ofsn_l0_security.hpp"

#include <array>
#include <condition_variable>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <limits>
#include <mutex>
#include <new>
#include <optional>
#include <stdexcept>
#include <utility>
#include <vector>

struct ExecutionOpaqueHandle;

namespace ofsl::execution {

class ExecutionRegistry final {
public:
  using Table = ofsl::runtime::l0::GenerationalHandleTable<::ExecutionOpaqueHandle*, 16U>;

  ~ExecutionRegistry();

  std::mutex mutex;
  std::condition_variable condition;
  ::ExecutionOpaqueHandle* head = nullptr;
  ::ExecutionOpaqueHandle* tail = nullptr;
  // 经 L0 分层代际句柄表分发句柄，销毁即摘除并释放堆节点，彻底消除 tombstone 泄漏与 ABA。
  Table table{
      ofsl::runtime::l0::resolveHandleLimit(ofsl::runtime::l0::HandleLimitProfile::LightweightDefault),
      Table::maxPlatformPointerGeneration()};
  std::uint64_t activeOperations = 0;
  std::uint64_t waiterOperations = 0;
  bool active = true;
  bool destroying = false;
  bool cleaningUp = false;
};

class ExecutionOwner final : public CallbackInvoker {
public:
  ExecutionOwner();
  ~ExecutionOwner();
  ExecutionCore& core() noexcept;
  ExecutionRegistry& registry() noexcept;
  WorkResult invoke(std::uint64_t callbackToken, std::int32_t kind,
                    std::uint64_t scalarPayload,
                    const std::vector<std::uint8_t>& bytesPayload) override;

private:
  ExecutionCore core_;
  ExecutionRegistry registry_;
};

struct ExecutionHandleLifecycle final {
  ExecutionOwner* owner;
  ExecutionCore* core;
  std::uint64_t id = 0;
  std::uint64_t token = 0;
  std::uint64_t activeOperations = 0;
  std::uint64_t waiterOperations = 0;
  std::uint64_t dependentCount = 0;
  std::array<::ExecutionOpaqueHandle*, 3> dependencies{};
  std::size_t dependencySize = 0;
  bool active = false;
  bool closing = false;

  ExecutionHandleLifecycle(ExecutionOwner* ownerValue,
                           ExecutionCore* coreValue) noexcept
      : owner(ownerValue), core(coreValue) {}
};

}  // namespace ofsl::execution

struct ExecutionOpaqueHandle {
  ofsl::execution::ExecutionHandleLifecycle lifecycle;
  ExecutionOpaqueHandle* previous = nullptr;
  ExecutionOpaqueHandle* next = nullptr;

  ExecutionOpaqueHandle(ofsl::execution::ExecutionOwner* owner,
                        ofsl::execution::ExecutionCore* core) noexcept
      : lifecycle(owner, core) {}
  virtual ~ExecutionOpaqueHandle() = default;
  virtual const void* typeTag() const noexcept = 0;
  virtual ofsn_status_t closeCore(
      ofsl::execution::ExecutionCore& core, std::uint64_t id) noexcept = 0;
};

template <typename T>
inline const void* executionTypeTag() noexcept {
  static const char tag = 0;
  return &tag;
}

struct ofsn_callback final : ExecutionOpaqueHandle {
  using CallbackOwner = ofsl::runtime::CallbackOwner<
      ofsn_execution_work_callback_fn,
      ofsn_execution_work_callback_release_fn>;
  std::optional<CallbackOwner> callback;

  ofsn_callback(ofsl::execution::ExecutionOwner* ownerValue,
                ofsl::execution::ExecutionCore* coreValue,
                ofsn_execution_work_callback_fn function,
                ofsn_execution_work_callback_release_fn release,
                void* userData) noexcept
      : ExecutionOpaqueHandle(ownerValue, coreValue),
        callback(std::in_place, function, release, userData) {}

  const void* typeTag() const noexcept override {
    return executionTypeTag<ofsn_callback>();
  }

  ofsn_status_t closeCore(
      ofsl::execution::ExecutionCore& core, std::uint64_t id) noexcept override {
    return ofsl::runtime::invokeWithExceptionStatus(
        [&] { core.callbackUnregister(id); });
  }
};

struct ofsn_cancellation_token final : ExecutionOpaqueHandle {
  using ExecutionOpaqueHandle::ExecutionOpaqueHandle;
  const void* typeTag() const noexcept override {
    return executionTypeTag<ofsn_cancellation_token>();
  }
  ofsn_status_t closeCore(
      ofsl::execution::ExecutionCore& core, std::uint64_t id) noexcept override {
    return ofsl::runtime::invokeWithExceptionStatus(
        [&] { core.cancellationTokenDestroy(id); });
  }
};

struct ofsn_executor final : ExecutionOpaqueHandle {
  using ExecutionOpaqueHandle::ExecutionOpaqueHandle;
  const void* typeTag() const noexcept override {
    return executionTypeTag<ofsn_executor>();
  }
  ofsn_status_t closeCore(
      ofsl::execution::ExecutionCore& core, std::uint64_t id) noexcept override {
    return ofsl::runtime::invokeWithExceptionStatus(
        [&] { core.executorDestroy(id); });
  }
};

struct ofsn_task final : ExecutionOpaqueHandle {
  using ExecutionOpaqueHandle::ExecutionOpaqueHandle;
  const void* typeTag() const noexcept override {
    return executionTypeTag<ofsn_task>();
  }
  ofsn_status_t closeCore(
      ofsl::execution::ExecutionCore& core, std::uint64_t id) noexcept override {
    return ofsl::runtime::invokeWithExceptionStatus(
        [&] { core.taskDestroy(id); });
  }
};

struct ofsn_future final : ExecutionOpaqueHandle {
  using ExecutionOpaqueHandle::ExecutionOpaqueHandle;
  const void* typeTag() const noexcept override {
    return executionTypeTag<ofsn_future>();
  }
  ofsn_status_t closeCore(
      ofsl::execution::ExecutionCore& core, std::uint64_t id) noexcept override {
    return ofsl::runtime::invokeWithExceptionStatus(
        [&] { core.futureDestroy(id); });
  }
};

struct ofsn_thread final : ExecutionOpaqueHandle {
  using ExecutionOpaqueHandle::ExecutionOpaqueHandle;
  const void* typeTag() const noexcept override {
    return executionTypeTag<ofsn_thread>();
  }
  ofsn_status_t closeCore(
      ofsl::execution::ExecutionCore& core, std::uint64_t id) noexcept override {
    return ofsl::runtime::invokeWithExceptionStatus(
        [&] { core.threadDestroy(id); });
  }
};

namespace ofsl::execution {

ExecutionRegistry::~ExecutionRegistry() {
  active = false;
  while (tail != nullptr) {
    auto* current = tail;
    tail = tail->previous;
    if (current->lifecycle.token != 0) {
      table.release(current->lifecycle.token);
      current->lifecycle.token = 0;
    }
    delete current;
  }
  head = nullptr;
}

ofsn_status_t generatedCanonicalEncodeWorkResult(
    const WorkResult& input, std::uint8_t* output, std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept;

namespace {

using Bytes = std::vector<std::uint8_t>;

ExecutionOwner& generatedOwner() noexcept {
  static ExecutionOwner owner;
  return owner;
}

template <typename Handle>
Handle* encodeExecutionToken(const std::uint64_t token) noexcept {
  return reinterpret_cast<Handle*>(static_cast<std::uintptr_t>(token));
}

template <typename Handle>
std::uint64_t decodeExecutionToken(const Handle* rawHandle) noexcept {
  return static_cast<std::uint64_t>(reinterpret_cast<std::uintptr_t>(rawHandle));
}

template <typename Handle>
ExecutionOpaqueHandle* findRegisteredHandle(
    ExecutionRegistry& registry, const Handle* rawHandle) noexcept {
  auto** slot = registry.table.borrow(decodeExecutionToken(rawHandle));
  if (slot == nullptr || *slot == nullptr) return nullptr;
  if ((*slot)->typeTag() != executionTypeTag<Handle>()) return nullptr;
  return *slot;
}

void unlinkRegisteredHandle(
    ExecutionRegistry& registry, ExecutionOpaqueHandle* base) noexcept {
  if (base->previous != nullptr) base->previous->next = base->next;
  else registry.head = base->next;
  if (base->next != nullptr) base->next->previous = base->previous;
  else registry.tail = base->previous;
  base->previous = nullptr;
  base->next = nullptr;
}

class OwnerLease final {
public:
  explicit OwnerLease(bool waiter = false) noexcept : waiter_(waiter) {
    owner_ = &generatedOwner();
    auto& registry = owner_->registry();
    std::lock_guard<std::mutex> lock(registry.mutex);
    if (!registry.active) return;
    ++registry.activeOperations;
    if (waiter_) ++registry.waiterOperations;
    status_ = OFSN_OK;
  }

  OwnerLease(const OwnerLease&) = delete;
  OwnerLease& operator=(const OwnerLease&) = delete;

  ~OwnerLease() {
    if (status_ != OFSN_OK) return;
    auto& registry = owner_->registry();
    std::lock_guard<std::mutex> lock(registry.mutex);
    if (waiter_) --registry.waiterOperations;
    --registry.activeOperations;
    if (registry.activeOperations == 0 && registry.waiterOperations == 0) {
      registry.condition.notify_all();
    }
  }

  ofsn_status_t status() const noexcept { return status_; }
  ExecutionOwner* owner() const noexcept { return owner_; }

private:
  ExecutionOwner* owner_ = nullptr;
  ofsn_status_t status_ = OFSN_ERR_NOT_INITIALIZED;
  bool waiter_ = false;
};

template <typename Handle>
class HandleLease final {
public:
  explicit HandleLease(Handle* handle, bool waiter = false) noexcept
      : handle_(handle), waiter_(waiter) {
    if (handle_ == nullptr) {
      status_ = OFSN_ERR_NOT_INITIALIZED;
      return;
    }
    auto& owner = generatedOwner();
    auto& registry = owner.registry();
    std::lock_guard<std::mutex> lock(registry.mutex);
    base_ = findRegisteredHandle(registry, handle_);
    if (base_ == nullptr) {
      status_ = OFSN_ERR_NOT_INITIALIZED;
      return;
    }
    auto& lifecycle = base_->lifecycle;
    if (!registry.active || !lifecycle.active || lifecycle.owner != &owner
        || lifecycle.core != &owner.core() || lifecycle.id == 0) {
      status_ = OFSN_ERR_NOT_INITIALIZED;
      return;
    }
    if (lifecycle.closing) {
      status_ = OFSN_ERR_BUSY;
      return;
    }
    ++lifecycle.activeOperations;
    ++registry.activeOperations;
    if (waiter_) {
      ++lifecycle.waiterOperations;
      ++registry.waiterOperations;
    }
    owner_ = lifecycle.owner;
    core_ = lifecycle.core;
    id_ = lifecycle.id;
    status_ = OFSN_OK;
  }

  HandleLease(const HandleLease&) = delete;
  HandleLease& operator=(const HandleLease&) = delete;

  ~HandleLease() {
    if (status_ != OFSN_OK) return;
    auto& registry = owner_->registry();
    std::lock_guard<std::mutex> lock(registry.mutex);
    auto& lifecycle = base_->lifecycle;
    if (waiter_) {
      --lifecycle.waiterOperations;
      --registry.waiterOperations;
    }
    --lifecycle.activeOperations;
    --registry.activeOperations;
    if (registry.activeOperations == 0 && registry.waiterOperations == 0) {
      registry.condition.notify_all();
    }
  }

  ofsn_status_t status() const noexcept { return status_; }
  ExecutionOwner* owner() const noexcept { return owner_; }
  ExecutionCore* core() const noexcept { return core_; }
  std::uint64_t id() const noexcept { return id_; }
  ExecutionOpaqueHandle* base() const noexcept { return base_; }

private:
  Handle* handle_ = nullptr;
  ExecutionOpaqueHandle* base_ = nullptr;
  ExecutionOwner* owner_ = nullptr;
  ExecutionCore* core_ = nullptr;
  std::uint64_t id_ = 0;
  ofsn_status_t status_ = OFSN_ERR_NOT_INITIALIZED;
  bool waiter_ = false;
};

std::uint64_t retainHandle(
    ExecutionOwner& owner, ExecutionOpaqueHandle* handle, std::uint64_t id,
    const std::array<ExecutionOpaqueHandle*, 3>& dependencies,
    std::size_t dependencySize) noexcept {
  auto& registry = owner.registry();
  std::lock_guard<std::mutex> lock(registry.mutex);
  if (!registry.active) return 0;
  const std::uint64_t token = registry.table.allocate(handle);
  if (token == 0) return 0;
  handle->lifecycle.id = id;
  handle->lifecycle.token = token;
  handle->lifecycle.active = true;
  handle->lifecycle.dependencies = dependencies;
  handle->lifecycle.dependencySize = dependencySize;
  for (std::size_t index = 0; index < dependencySize; ++index) {
    ++dependencies[index]->lifecycle.dependentCount;
  }
  if (registry.tail == nullptr) {
    registry.head = handle;
  } else {
    registry.tail->next = handle;
    handle->previous = registry.tail;
  }
  registry.tail = handle;
  return token;
}

template <typename Handle, typename Create>
ofsn_status_t createHandle(
    Handle** output, Create&& create,
    const std::array<ExecutionOpaqueHandle*, 3>& dependencies = {},
    std::size_t dependencySize = 0) noexcept {
  if (output == nullptr) return OFSN_ERR_NULL_PTR;
  *output = nullptr;
  OwnerLease ownerLease;
  if (ownerLease.status() != OFSN_OK) return ownerLease.status();
  auto& owner = *ownerLease.owner();
  auto* handle = new (std::nothrow) Handle(&owner, &owner.core());
  if (handle == nullptr) return OFSN_ERR_RESOURCE_EXHAUSTED;
  std::uint64_t id = 0;
  const auto status = ofsl::runtime::invokeWithExceptionStatus(
      [&] { id = create(owner.core()); });
  if (status != OFSN_OK) {
    delete handle;
    return status;
  }
  const std::uint64_t token = retainHandle(owner, handle, id, dependencies, dependencySize);
  if (token == 0) {
    static_cast<void>(handle->closeCore(owner.core(), id));
    delete handle;
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  }
  *output = encodeExecutionToken<Handle>(token);
  return OFSN_OK;
}

template <typename Handle>
void releaseClosedPayload(Handle*) noexcept {}

inline void releaseClosedPayload(ofsn_callback_t* callback) noexcept {
  callback->callback.reset();
}

template <typename Handle>
ofsn_status_t destroyHandle(Handle* handle) noexcept {
  if (handle == nullptr) return OFSN_ERR_NULL_PTR;
  OwnerLease ownerLease;
  if (ownerLease.status() != OFSN_OK) return ownerLease.status();
  auto& owner = *ownerLease.owner();
  auto& registry = owner.registry();
  ExecutionOpaqueHandle* base = nullptr;
  ExecutionCore* core = nullptr;
  std::uint64_t id = 0;
  {
    std::lock_guard<std::mutex> lock(registry.mutex);
    base = findRegisteredHandle(registry, handle);
    if (!registry.active || base == nullptr || !base->lifecycle.active
        || base->lifecycle.owner != &owner
        || base->lifecycle.core != &owner.core()
        || base->lifecycle.id == 0) {
      return OFSN_ERR_NOT_INITIALIZED;
    }
    auto& lifecycle = base->lifecycle;
    if (lifecycle.closing || lifecycle.activeOperations != 0
        || lifecycle.waiterOperations != 0 || lifecycle.dependentCount != 0) {
      return OFSN_ERR_BUSY;
    }
    lifecycle.closing = true;
    core = lifecycle.core;
    id = lifecycle.id;
  }
  const auto status = base->closeCore(*core, id);
  if (status != OFSN_OK) {
    std::lock_guard<std::mutex> lock(registry.mutex);
    base->lifecycle.closing = false;
    return status;
  }
  {
    std::lock_guard<std::mutex> lock(registry.mutex);
    auto& lifecycle = base->lifecycle;
    lifecycle.active = false;
    lifecycle.closing = false;
    lifecycle.id = 0;
    for (std::size_t index = 0; index < lifecycle.dependencySize; ++index) {
      auto* dependency = lifecycle.dependencies[index];
      if (dependency->lifecycle.dependentCount != 0) {
        --dependency->lifecycle.dependentCount;
      }
      lifecycle.dependencies[index] = nullptr;
    }
    lifecycle.dependencySize = 0;
    unlinkRegisteredHandle(registry, base);
    if (lifecycle.token != 0) {
      registry.table.release(lifecycle.token);
      lifecycle.token = 0;
    }
  }
  releaseClosedPayload(static_cast<Handle*>(base));
  delete base;
  return OFSN_OK;
}

Bytes copyBytes(const std::uint8_t* input, std::uint64_t length) {
  if (input == nullptr && length != 0) throw std::invalid_argument("bytes");
  if (length > static_cast<std::uint64_t>(std::numeric_limits<std::size_t>::max())) {
    throw std::bad_alloc();
  }
  if (length == 0) return {};
  return Bytes(input, input + static_cast<std::size_t>(length));
}

template <typename Left, typename Right>
bool sameOwner(const HandleLease<Left>& left,
               const HandleLease<Right>& right) noexcept {
  return left.status() == OFSN_OK && right.status() == OFSN_OK
      && left.owner() == right.owner() && left.core() == right.core();
}

struct CallbackOutput final {
  std::uint8_t* bytes = nullptr;
  ~CallbackOutput() { ofsn_free(bytes); }
};

template <typename Prepare, typename Encode, typename Commit>
ofsn_status_t takeEncoded(
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength,
    Prepare&& prepare, Encode&& encode, Commit&& commit) noexcept {
  if (requiredLength == nullptr) return OFSN_ERR_NULL_PTR;
  std::uint64_t token = 0;
  const auto prepared = prepare(&token);
  if (prepared.first != OFSN_OK) return prepared.first;
  std::uint64_t encodedLength = 0;
  const auto probed = encode(prepared.second, nullptr, 0, &encodedLength);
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
  if (encodedLength > static_cast<std::uint64_t>(
          std::vector<std::uint8_t>().max_size())) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  }

  std::vector<std::uint8_t> encodedBytes;
  try {
    encodedBytes.resize(static_cast<std::size_t>(encodedLength));
  } catch (const std::bad_alloc&) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (const std::length_error&) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  }
  std::uint64_t temporaryLength = encodedLength;
  const auto encoded = encode(
      prepared.second, encodedBytes.data(), encodedBytes.size(),
      &temporaryLength);
  if (encoded != OFSN_OK) return encoded;
  if (temporaryLength != encodedLength) return OFSN_ERR_INTERNAL;
  const auto committed = commit(token);
  if (committed != OFSN_OK) return committed;
  if (encodedLength != 0) {
    std::memcpy(output, encodedBytes.data(), encodedBytes.size());
  }
  *requiredLength = temporaryLength;
  return OFSN_OK;
}

}  // namespace

ExecutionOwner::ExecutionOwner() : core_(*this) {}

ExecutionOwner::~ExecutionOwner() {
  {
    std::unique_lock<std::mutex> lock(registry_.mutex);
    registry_.destroying = true;
    registry_.active = false;
    registry_.condition.wait(lock, [&] { return !registry_.cleaningUp; });
  }
  core_.beginShutdown();
  {
    std::unique_lock<std::mutex> lock(registry_.mutex);
    registry_.condition.wait(lock, [&] {
      return registry_.activeOperations == 0
          && registry_.waiterOperations == 0;
    });
  }

  ofsn_status_t firstStatus = OFSN_OK;
  for (auto* current = registry_.tail; current != nullptr;
       current = current->previous) {
    if (!current->lifecycle.active || current->lifecycle.id == 0) continue;
    const auto status = current->closeCore(core_, current->lifecycle.id);
    if (status != OFSN_OK && firstStatus == OFSN_OK) firstStatus = status;
    current->lifecycle.active = false;
    current->lifecycle.closing = false;
    current->lifecycle.id = 0;
  }

  auto* current = registry_.tail;
  registry_.head = nullptr;
  registry_.tail = nullptr;
  while (current != nullptr) {
    auto* previous = current->previous;
    if (current->lifecycle.token != 0) {
      registry_.table.release(current->lifecycle.token);
      current->lifecycle.token = 0;
    }
    delete current;
    current = previous;
  }
  (void)firstStatus;
}

ExecutionCore& ExecutionOwner::core() noexcept {
  return core_;
}

ExecutionRegistry& ExecutionOwner::registry() noexcept {
  return registry_;
}

WorkResult ExecutionOwner::invoke(
    std::uint64_t callbackToken, std::int32_t kind,
    std::uint64_t scalarPayload, const Bytes& bytesPayload) {
  auto* handle = reinterpret_cast<ofsn_callback_t*>(
      static_cast<std::uintptr_t>(callbackToken));
  HandleLease lease(handle);
  if (lease.status() != OFSN_OK) throw std::invalid_argument("callback");
  auto* callbackHandle = static_cast<ofsn_callback_t*>(lease.base());
  if (callbackHandle == nullptr || !callbackHandle->callback.has_value()) {
    throw std::invalid_argument("callback");
  }
  const auto function = callbackHandle->callback->function();
  if (function == nullptr) throw std::invalid_argument("callback");
  std::int32_t outputKind = 0;
  std::uint64_t outputScalarPayload = 0;
  CallbackOutput output;
  std::uint64_t outputLength = 0;
  const auto status = function(
      callbackHandle->callback->userData(), kind, scalarPayload,
      bytesPayload.empty() ? nullptr : bytesPayload.data(), bytesPayload.size(),
      &outputKind, &outputScalarPayload, &output.bytes, &outputLength);
  if (status != OFSN_OK) throw ofsl::runtime::CallbackStatusError(status);
  if (output.bytes == nullptr && outputLength != 0) {
    throw std::invalid_argument("callback output");
  }
  return WorkResult{
      outputKind, outputScalarPayload, copyBytes(output.bytes, outputLength)};
}

ofsn_status_t callbackRegister(
    ofsn_execution_work_callback_fn callback,
    ofsn_execution_work_callback_release_fn callbackRelease,
    void* callbackUserData, ofsn_callback_t** output) noexcept {
  if (output == nullptr) return OFSN_ERR_NULL_PTR;
  *output = nullptr;
  if (callback == nullptr) return OFSN_ERR_INVALID_ARG;
  OwnerLease ownerLease;
  if (ownerLease.status() != OFSN_OK) return ownerLease.status();
  auto& owner = *ownerLease.owner();
  auto* handle = new (std::nothrow) ofsn_callback_t(
      &owner, &owner.core(), callback, callbackRelease, callbackUserData);
  if (handle == nullptr) return OFSN_ERR_RESOURCE_EXHAUSTED;
  // 固化 C ABI 所有权契约：仅返回 OFSN_OK 时由 Core 接管 release；任何失败路径先 disarm 再释放句柄。
  const auto discardUnownedHandle = [](ofsn_callback_t* rawHandle) noexcept {
    if (rawHandle == nullptr) return;
    if (rawHandle->callback) rawHandle->callback->disarm();
    delete rawHandle;
  };
  auto& registry = owner.registry();
  std::uint64_t token = 0;
  {
    std::lock_guard<std::mutex> lock(registry.mutex);
    if (!registry.active) {
      discardUnownedHandle(handle);
      return OFSN_ERR_NOT_INITIALIZED;
    }
    token = registry.table.allocate(handle);
    if (token == 0) {
      discardUnownedHandle(handle);
      return OFSN_ERR_RESOURCE_EXHAUSTED;
    }
    handle->lifecycle.token = token;
  }
  std::uint64_t id = 0;
  const auto status = ofsl::runtime::invokeWithExceptionStatus([&] {
    id = owner.core().callbackRegister(token);
  });
  if (status != OFSN_OK) {
    {
      std::lock_guard<std::mutex> lock(registry.mutex);
      registry.table.release(token);
    }
    discardUnownedHandle(handle);
    return status;
  }
  {
    std::lock_guard<std::mutex> lock(registry.mutex);
    if (!registry.active) {
      registry.table.release(token);
      handle->lifecycle.token = 0;
    } else {
      handle->lifecycle.id = id;
      handle->lifecycle.active = true;
      if (registry.tail == nullptr) registry.head = handle;
      else {
        registry.tail->next = handle;
        handle->previous = registry.tail;
      }
      registry.tail = handle;
      *output = encodeExecutionToken<ofsn_callback_t>(token);
      return OFSN_OK;
    }
  }
  static_cast<void>(handle->closeCore(owner.core(), id));
  discardUnownedHandle(handle);
  return OFSN_ERR_NOT_INITIALIZED;
}

ofsn_status_t callbackUnregister(ofsn_callback_t* callback) noexcept {
  return destroyHandle(callback);
}

ofsn_status_t cancellationTokenCreate(ofsn_cancellation_token_t** output) noexcept {
  return createHandle(output, [](ExecutionCore& core) {
    return core.cancellationTokenCreate();
  });
}

ofsn_status_t cancellationTokenDestroy(ofsn_cancellation_token_t* token) noexcept {
  return destroyHandle(token);
}

ofsn_status_t cancellationTokenRequest(ofsn_cancellation_token_t* token) noexcept {
  HandleLease lease(token);
  if (lease.status() != OFSN_OK) return lease.status();
  return ofsl::execution::cancellationTokenRequest(lease.core(), lease.id());
}

ofsn_status_t cancellationTokenIsRequested(
    ofsn_cancellation_token_t* token, std::int32_t* output) noexcept {
  HandleLease lease(token);
  if (lease.status() != OFSN_OK) return lease.status();
  return ofsl::execution::cancellationTokenIsRequested(
      lease.core(), lease.id(), output);
}

ofsn_status_t cancellationTokenWait(
    ofsn_cancellation_token_t* token, std::int64_t timeoutSeconds,
    std::int32_t timeoutNanoseconds) noexcept {
  HandleLease lease(token, true);
  if (lease.status() != OFSN_OK) return lease.status();
  return ofsl::execution::cancellationTokenWait(
      lease.core(), lease.id(), timeoutSeconds, timeoutNanoseconds);
}

ofsn_status_t executorCreate(
    std::uint64_t capacity, std::uint32_t workerCount,
    ofsn_executor_t** output) noexcept {
  return createHandle(output, [&](ExecutionCore& core) {
    return core.executorCreate(capacity, workerCount);
  });
}

ofsn_status_t executorDestroy(ofsn_executor_t* executor) noexcept {
  return destroyHandle(executor);
}

ofsn_status_t taskSubmit(
    ofsn_executor_t* executor, ofsn_callback_t* callback,
    ofsn_cancellation_token_t* token, std::int32_t kind,
    std::uint64_t scalarPayload, const std::uint8_t* bytesPayload,
    std::uint64_t bytesPayloadLength, ofsn_task_t** output) noexcept {
  if (executor == nullptr || callback == nullptr || token == nullptr) {
    return OFSN_ERR_NOT_INITIALIZED;
  }
  HandleLease executorLease(executor);
  HandleLease callbackLease(callback);
  HandleLease tokenLease(token);
  if (executorLease.status() != OFSN_OK) return executorLease.status();
  if (callbackLease.status() != OFSN_OK) return callbackLease.status();
  if (tokenLease.status() != OFSN_OK) return tokenLease.status();
  if (!sameOwner(executorLease, callbackLease)
      || !sameOwner(executorLease, tokenLease)) {
    return OFSN_ERR_NOT_INITIALIZED;
  }
  const std::array<ExecutionOpaqueHandle*, 3> dependencies{
      executorLease.base(), callbackLease.base(), tokenLease.base()};
  return createHandle(output, [&](ExecutionCore& core) {
    return core.taskSubmit(
        executorLease.id(), callbackLease.id(), tokenLease.id(), kind, scalarPayload,
        copyBytes(bytesPayload, bytesPayloadLength));
  }, dependencies, dependencies.size());
}

ofsn_status_t executorRunOne(
    ofsn_executor_t* executor, std::int32_t* output) noexcept {
  HandleLease lease(executor);
  if (lease.status() != OFSN_OK) return lease.status();
  return ofsl::execution::executorRunOne(lease.core(), lease.id(), output);
}

ofsn_status_t executorShutdown(ofsn_executor_t* executor) noexcept {
  HandleLease lease(executor);
  if (lease.status() != OFSN_OK) return lease.status();
  return ofsl::execution::executorShutdown(lease.core(), lease.id());
}

ofsn_status_t taskDestroy(ofsn_task_t* task) noexcept {
  return destroyHandle(task);
}

ofsn_status_t taskGetState(
    ofsn_task_t* task, ofsn_execution_task_state_t* output) noexcept {
  HandleLease lease(task);
  if (lease.status() != OFSN_OK) return lease.status();
  return ofsl::execution::taskGetState(lease.core(), lease.id(), output);
}

ofsn_status_t taskRequestCancellation(ofsn_task_t* task) noexcept {
  HandleLease lease(task);
  if (lease.status() != OFSN_OK) return lease.status();
  return ofsl::execution::taskRequestCancellation(lease.core(), lease.id());
}

ofsn_status_t taskGetFuture(
    ofsn_task_t* task, ofsn_future_t** output) noexcept {
  HandleLease lease(task);
  if (lease.status() != OFSN_OK) return lease.status();
  const std::array<ExecutionOpaqueHandle*, 3> dependencies{
      lease.base(), nullptr, nullptr};
  return createHandle(output, [&](ExecutionCore& core) {
    return core.taskGetFuture(lease.id());
  }, dependencies, 1);
}

ofsn_status_t futureDestroy(ofsn_future_t* future) noexcept {
  return destroyHandle(future);
}

ofsn_status_t futureWait(
    ofsn_future_t* future, std::int64_t timeoutSeconds,
    std::int32_t timeoutNanoseconds) noexcept {
  HandleLease lease(future, true);
  if (lease.status() != OFSN_OK) return lease.status();
  return ofsl::execution::futureWait(
      lease.core(), lease.id(), timeoutSeconds, timeoutNanoseconds);
}

ofsn_status_t futureGetState(
    ofsn_future_t* future, ofsn_execution_task_state_t* output) noexcept {
  HandleLease lease(future);
  if (lease.status() != OFSN_OK) return lease.status();
  return ofsl::execution::futureGetState(lease.core(), lease.id(), output);
}

ofsn_status_t futureTakeResult(
    ofsn_future_t* future, std::uint8_t* output, std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  HandleLease lease(future);
  if (lease.status() != OFSN_OK) return lease.status();
  return takeEncoded(
      output, capacity, requiredLength,
      [&](std::uint64_t* token) {
        WorkResult result{};
        const auto status = ofsl::execution::futureTakeResult(
            lease.core(), lease.id(), &result, token);
        return std::pair<ofsn_status_t, WorkResult>{status, std::move(result)};
      },
      generatedCanonicalEncodeWorkResult,
      [&](std::uint64_t token) {
        return futureTakeResultCommit(lease.core(), lease.id(), token);
      });
}

ofsn_status_t threadCreate(
    ofsn_callback_t* callback, std::int32_t kind,
    std::uint64_t scalarPayload, const std::uint8_t* bytesPayload,
    std::uint64_t bytesPayloadLength, ofsn_thread_t** output) noexcept {
  HandleLease lease(callback);
  if (lease.status() != OFSN_OK) return lease.status();
  const std::array<ExecutionOpaqueHandle*, 3> dependencies{
      lease.base(), nullptr, nullptr};
  return createHandle(output, [&](ExecutionCore& core) {
    return core.threadCreate(
        lease.id(), kind, scalarPayload,
        copyBytes(bytesPayload, bytesPayloadLength));
  }, dependencies, 1);
}

ofsn_status_t threadDestroy(ofsn_thread_t* thread) noexcept {
  return destroyHandle(thread);
}

ofsn_status_t threadJoin(
    ofsn_thread_t* thread, std::uint8_t* output, std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  HandleLease lease(thread, true);
  if (lease.status() != OFSN_OK) return lease.status();
  return takeEncoded(
      output, capacity, requiredLength,
      [&](std::uint64_t* token) {
        WorkResult result{};
        const auto status = ofsl::execution::threadJoin(
            lease.core(), lease.id(), &result, token);
        return std::pair<ofsn_status_t, WorkResult>{status, std::move(result)};
      },
      generatedCanonicalEncodeWorkResult,
      [&](std::uint64_t token) {
        return threadJoinCommit(lease.core(), lease.id(), token);
      });
}

ofsn_status_t threadDetach(ofsn_thread_t* thread) noexcept {
  HandleLease lease(thread);
  if (lease.status() != OFSN_OK) return lease.status();
  return ofsl::execution::threadDetach(lease.core(), lease.id());
}

ofsn_status_t threadGetState(
    ofsn_thread_t* thread, ofsn_execution_thread_state_t* output) noexcept {
  HandleLease lease(thread);
  if (lease.status() != OFSN_OK) return lease.status();
  return ofsl::execution::threadGetState(lease.core(), lease.id(), output);
}

ofsn_status_t threadGetIdentifier(
    ofsn_thread_t* thread, std::uint64_t* output) noexcept {
  HandleLease lease(thread);
  if (lease.status() != OFSN_OK) return lease.status();
  return ofsl::execution::threadGetIdentifier(lease.core(), lease.id(), output);
}

ofsn_status_t getCurrentThreadIdentifier(std::uint64_t* output) noexcept {
  OwnerLease lease;
  if (lease.status() != OFSN_OK) return lease.status();
  return ofsl::execution::getCurrentThreadIdentifier(
      &lease.owner()->core(), output);
}

ofsn_status_t yieldThread() noexcept {
  OwnerLease lease;
  if (lease.status() != OFSN_OK) return lease.status();
  return ofsl::execution::yieldThread(&lease.owner()->core());
}

ofsn_status_t sleep(
    std::int64_t seconds, std::int32_t nanoseconds) noexcept {
  OwnerLease lease(true);
  if (lease.status() != OFSN_OK) return lease.status();
  return ofsl::execution::sleep(
      &lease.owner()->core(), seconds, nanoseconds);
}

ofsn_status_t getHardwareConcurrency(std::uint32_t* output) noexcept {
  OwnerLease lease;
  if (lease.status() != OFSN_OK) return lease.status();
  return ofsl::execution::getHardwareConcurrency(
      &lease.owner()->core(), output);
}

ofsn_status_t capabilityQuery(
    std::uint32_t capability, std::uint64_t* outputVersion,
    std::int32_t* outputSupported) noexcept {
  OwnerLease lease;
  if (lease.status() != OFSN_OK) return lease.status();
  return ofsl::execution::capabilityQuery(
      &lease.owner()->core(), capability, outputVersion, outputSupported);
}

// 清理本实例持有的全部执行器、任务、线程与回调资源；清理后恢复为可继续创建新句柄的状态。
ofsn_status_t ownerCleanup() noexcept {
  auto& owner = generatedOwner();
  auto& registry = owner.registry();
  std::unique_lock<std::mutex> lock(registry.mutex);
  if (registry.destroying) {
    registry.condition.wait(lock, [&registry] {
      return registry.activeOperations == 0
          && registry.waiterOperations == 0
          && registry.tail == nullptr;
    });
    return OFSN_OK;
  }
  if (registry.cleaningUp) {
    registry.condition.wait(lock, [&registry] {
      return !registry.cleaningUp || registry.destroying;
    });
    if (registry.destroying) {
      registry.condition.wait(lock, [&registry] {
        return registry.activeOperations == 0
            && registry.waiterOperations == 0
            && registry.tail == nullptr;
      });
    }
    return OFSN_OK;
  }
  registry.cleaningUp = true;
  registry.active = false;
  lock.unlock();
  owner.core().beginShutdown();
  lock.lock();
  registry.condition.wait(lock, [&registry] {
    return registry.activeOperations == 0 && registry.waiterOperations == 0;
  });
  while (registry.tail != nullptr) {
    auto* current = registry.tail;
    registry.tail = current->previous;
    if (registry.tail == nullptr) registry.head = nullptr;
    else registry.tail->next = nullptr;
    current->previous = nullptr;
    current->next = nullptr;
    if (current->lifecycle.active && current->lifecycle.id != 0) {
      lock.unlock();
      static_cast<void>(current->closeCore(owner.core(), current->lifecycle.id));
      lock.lock();
      current->lifecycle.active = false;
      current->lifecycle.closing = false;
      current->lifecycle.id = 0;
    }
    if (current->lifecycle.token != 0) {
      registry.table.release(current->lifecycle.token);
      current->lifecycle.token = 0;
    }
    delete current;
  }
  if (!registry.destroying) {
    lock.unlock();
    owner.core().finishCleanup();
    lock.lock();
    if (!registry.destroying) {
      registry.active = true;
    }
  }
  cancelIdCleanupAll();
  registry.cleaningUp = false;
  registry.condition.notify_all();
  return OFSN_OK;
}

ofsn_status_t generatedCanonicalEncodeStreamBudgetInfo(
    const StreamBudgetInfo& input, std::uint8_t* output, std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept;

ofsn_status_t streamDefaultBudget(
    std::int32_t isWasm, std::uint8_t* outBuf, std::uint64_t outCap,
    std::uint64_t* outLen) noexcept {
  if (outLen == nullptr) return OFSN_ERR_NULL_PTR;
  if (outBuf == nullptr && outCap != 0U) return OFSN_ERR_NULL_PTR;
  StreamBudgetInfo budget{};
  const ofsn_status_t status = ofsl::execution::streamDefaultBudgetInfo(isWasm, &budget);
  if (status != OFSN_OK) return status;
  return generatedCanonicalEncodeStreamBudgetInfo(budget, outBuf, outCap, outLen);
}

}  // namespace ofsl::execution
