// @aiep ofsl-ofstd-v0-6-0-atomic-synchronization-plan#feature/atomic
// 原子核心只承载 OFSL 基础语义，不在此层编排业务流程。

#include "atomic_core.h"

#include "ofsn_runtime.h"

#include <limits>
#include <stdexcept>

namespace ofsl::atomic {
namespace {

constexpr std::int32_t kBoolean = 1;
constexpr std::int32_t kInt32 = 2;
constexpr std::int32_t kUInt32 = 3;
constexpr std::int32_t kInt64 = 4;
constexpr std::int32_t kUInt64 = 5;
constexpr std::int32_t kRelaxed = 1;
constexpr std::int32_t kAcquire = 2;
constexpr std::int32_t kRelease = 3;
constexpr std::int32_t kAcquireRelease = 4;
constexpr std::int32_t kSequentiallyConsistent = 5;

bool validType(std::int32_t type) noexcept {
  return type >= kBoolean && type <= kUInt64;
}

std::uint64_t typeMask(std::int32_t type) noexcept {
  return type == kInt32 || type == kUInt32 ? UINT64_C(0xffffffff) : UINT64_MAX;
}

bool validValue(std::int32_t type, std::uint64_t value) noexcept {
  if (type == kBoolean) return value <= 1;
  return (value & ~typeMask(type)) == 0;
}

bool validOrder(std::int32_t order) noexcept {
  return order >= kRelaxed && order <= kSequentiallyConsistent;
}

std::memory_order memoryOrder(std::int32_t order) noexcept {
  switch (order) {
    case kRelaxed: return std::memory_order_relaxed;
    case kAcquire: return std::memory_order_acquire;
    case kRelease: return std::memory_order_release;
    case kAcquireRelease: return std::memory_order_acq_rel;
    default: return std::memory_order_seq_cst;
  }
}

bool validLoadOrder(std::int32_t order) noexcept {
  return validOrder(order) && order != kRelease && order != kAcquireRelease;
}

bool validStoreOrder(std::int32_t order) noexcept {
  return validOrder(order) && order != kAcquire && order != kAcquireRelease;
}

bool validFailureOrder(std::int32_t success, std::int32_t failure) noexcept {
  if (!validOrder(success) || !validLoadOrder(failure)) return false;
  if (failure == kRelaxed) return true;
  if (failure == kAcquire) {
    return success == kAcquire || success == kAcquireRelease
        || success == kSequentiallyConsistent;
  }
  return failure == kSequentiallyConsistent && success == kSequentiallyConsistent;
}

std::uint64_t normalized(std::int32_t type, std::uint64_t value) noexcept {
  return value & typeMask(type);
}

}  // namespace

std::uint64_t AtomicCore::valueCreate(std::int32_t type, std::uint64_t initialValue) {
  if (!validType(type) || !validValue(type, initialValue)) throw std::invalid_argument("invalid atomic value");
  std::lock_guard<std::mutex> lock(registryMutex_);
  const auto handle = nextHandle();
  values_.emplace(handle, std::make_shared<State>(type, normalized(type, initialValue)));
  return handle;
}

void AtomicCore::valueDestroy(std::uint64_t value) {
  std::lock_guard<std::mutex> lock(registryMutex_);
  if (values_.erase(value) != 1) throw std::invalid_argument("unknown atomic value");
}

std::shared_ptr<AtomicCore::State> AtomicCore::find(std::uint64_t value) noexcept {
  std::lock_guard<std::mutex> lock(registryMutex_);
  const auto found = values_.find(value);
  return found == values_.end() ? nullptr : found->second;
}

std::uint64_t AtomicCore::nextHandle() {
  for (std::uint64_t attempts = 0; attempts < std::numeric_limits<std::uint64_t>::max(); ++attempts) {
    const auto candidate = nextHandle_++;
    if (nextHandle_ == 0) nextHandle_ = 1;
    if (candidate != 0 && !values_.contains(candidate)) return candidate;
  }
  throw std::bad_alloc();
}

std::int32_t AtomicCore::load(std::uint64_t value, std::int32_t order, std::uint64_t* output) noexcept {
  if (output == nullptr) return OFSN_ERR_NULL_PTR;
  if (!validLoadOrder(order)) return OFSN_ERR_INVALID_ARG;
  const auto state = find(value);
  if (!state) return OFSN_ERR_NOT_INITIALIZED;
  *output = normalized(state->type, state->bits.load(memoryOrder(order)));
  return OFSN_OK;
}

std::int32_t AtomicCore::store(std::uint64_t value, std::uint64_t newValue, std::int32_t order) noexcept {
  if (!validStoreOrder(order)) return OFSN_ERR_INVALID_ARG;
  const auto state = find(value);
  if (!state) return OFSN_ERR_NOT_INITIALIZED;
  if (!validValue(state->type, newValue)) return OFSN_ERR_INVALID_ARG;
  state->bits.store(normalized(state->type, newValue), memoryOrder(order));
  return OFSN_OK;
}

std::int32_t AtomicCore::exchange(std::uint64_t value, std::uint64_t newValue, std::int32_t order,
                                  std::uint64_t* output) noexcept {
  if (output == nullptr) return OFSN_ERR_NULL_PTR;
  if (!validOrder(order)) return OFSN_ERR_INVALID_ARG;
  const auto state = find(value);
  if (!state) return OFSN_ERR_NOT_INITIALIZED;
  if (!validValue(state->type, newValue)) return OFSN_ERR_INVALID_ARG;
  *output = normalized(state->type, state->bits.exchange(normalized(state->type, newValue), memoryOrder(order)));
  return OFSN_OK;
}

std::int32_t AtomicCore::compareExchange(std::uint64_t value, std::uint64_t expected, std::uint64_t desired,
                                         std::int32_t successOrder, std::int32_t failureOrder,
                                         std::uint64_t* observed, std::int32_t* exchanged) noexcept {
  if (observed == nullptr || exchanged == nullptr) return OFSN_ERR_NULL_PTR;
  if (!validFailureOrder(successOrder, failureOrder)) return OFSN_ERR_INVALID_ARG;
  const auto state = find(value);
  if (!state) return OFSN_ERR_NOT_INITIALIZED;
  if (!validValue(state->type, expected) || !validValue(state->type, desired)) return OFSN_ERR_INVALID_ARG;
  auto candidate = normalized(state->type, expected);
  const bool success = state->bits.compare_exchange_strong(
      candidate, normalized(state->type, desired), memoryOrder(successOrder), memoryOrder(failureOrder));
  *observed = normalized(state->type, candidate);
  *exchanged = success ? 1 : 0;
  return OFSN_OK;
}

std::int32_t AtomicCore::fetchCalculate(std::uint64_t value, std::int32_t operation, std::uint64_t operand,
                                        std::int32_t order, std::uint64_t* output) noexcept {
  if (output == nullptr) return OFSN_ERR_NULL_PTR;
  if (!validOrder(order) || operation < 1 || operation > 5) return OFSN_ERR_INVALID_ARG;
  const auto state = find(value);
  if (!state) return OFSN_ERR_NOT_INITIALIZED;
  if (state->type == kBoolean || !validValue(state->type, operand)) return OFSN_ERR_INVALID_ARG;
  auto current = state->bits.load(std::memory_order_relaxed);
  for (;;) {
    std::uint64_t next = 0;
    switch (operation) {
      case 1: next = current + operand; break;
      case 2: next = current - operand; break;
      case 3: next = current & operand; break;
      case 4: next = current | operand; break;
      default: next = current ^ operand; break;
    }
    next = normalized(state->type, next);
    auto observed = current;
    if (state->bits.compare_exchange_weak(observed, next, memoryOrder(order), std::memory_order_relaxed)) {
      *output = normalized(state->type, current);
      return OFSN_OK;
    }
    current = observed;
  }
}

std::int32_t valueLoad(AtomicCore* context, std::uint64_t value, std::int32_t order,
                       std::uint64_t* output) noexcept {
  return context == nullptr ? OFSN_ERR_NOT_INITIALIZED : context->load(value, order, output);
}
std::int32_t valueStore(AtomicCore* context, std::uint64_t value, std::uint64_t newValue,
                        std::int32_t order) noexcept {
  return context == nullptr ? OFSN_ERR_NOT_INITIALIZED : context->store(value, newValue, order);
}
std::int32_t valueExchange(AtomicCore* context, std::uint64_t value, std::uint64_t newValue,
                           std::int32_t order, std::uint64_t* output) noexcept {
  return context == nullptr ? OFSN_ERR_NOT_INITIALIZED : context->exchange(value, newValue, order, output);
}
std::int32_t valueCompareExchange(AtomicCore* context, std::uint64_t value, std::uint64_t expected,
                                  std::uint64_t desired, std::int32_t successOrder,
                                  std::int32_t failureOrder, std::uint64_t* observed,
                                  std::int32_t* exchanged) noexcept {
  return context == nullptr ? OFSN_ERR_NOT_INITIALIZED
                            : context->compareExchange(value, expected, desired, successOrder, failureOrder,
                                                       observed, exchanged);
}
std::int32_t valueFetchCalculate(AtomicCore* context, std::uint64_t value, std::int32_t operation,
                                 std::uint64_t operand, std::int32_t order,
                                 std::uint64_t* output) noexcept {
  return context == nullptr ? OFSN_ERR_NOT_INITIALIZED
                            : context->fetchCalculate(value, operation, operand, order, output);
}

}  // namespace ofsl::atomic
