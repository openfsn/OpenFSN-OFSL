#ifndef OPENFSN_OFSL_CPP_CORE_ATOMIC_ATOMIC_CORE_H_
#define OPENFSN_OFSL_CPP_CORE_ATOMIC_ATOMIC_CORE_H_

// @aiep ofsl-ofstd-v0-6-0-atomic-synchronization-plan#feature/atomic
// 原子核心接口由 C++ Core 单一实现维护，保持跨宿主语义一致。

#include "../../runtime/ofsn_status.h"

#include <atomic>
#include <cstdint>
#include <map>
#include <memory>
#include <mutex>

namespace ofsl::atomic {

class AtomicCore final {
public:
  std::uint64_t valueCreate(std::int32_t type, std::uint64_t initialValue);
  void valueDestroy(std::uint64_t value);

  std::int32_t load(std::uint64_t value, std::int32_t order, std::uint64_t* output) noexcept;
  std::int32_t store(std::uint64_t value, std::uint64_t newValue, std::int32_t order) noexcept;
  std::int32_t exchange(std::uint64_t value, std::uint64_t newValue, std::int32_t order,
                        std::uint64_t* output) noexcept;
  std::int32_t compareExchange(std::uint64_t value, std::uint64_t expected, std::uint64_t desired,
                               std::int32_t successOrder, std::int32_t failureOrder,
                               std::uint64_t* observed, std::int32_t* exchanged) noexcept;
  std::int32_t fetchCalculate(std::uint64_t value, std::int32_t operation, std::uint64_t operand,
                              std::int32_t order, std::uint64_t* output) noexcept;

private:
  struct State final {
    State(std::int32_t typeValue, std::uint64_t initialValue) : type(typeValue), bits(initialValue) {}
    std::int32_t type;
    std::atomic<std::uint64_t> bits;
  };

  std::shared_ptr<State> find(std::uint64_t value) noexcept;
  std::uint64_t nextHandle();

  std::mutex registryMutex_;
  std::uint64_t nextHandle_ = 1;
  std::map<std::uint64_t, std::shared_ptr<State>> values_;
};

std::int32_t valueLoad(AtomicCore* context, std::uint64_t value, std::int32_t order,
                       std::uint64_t* output) noexcept;
std::int32_t valueStore(AtomicCore* context, std::uint64_t value, std::uint64_t newValue,
                        std::int32_t order) noexcept;
std::int32_t valueExchange(AtomicCore* context, std::uint64_t value, std::uint64_t newValue,
                           std::int32_t order, std::uint64_t* output) noexcept;
std::int32_t valueCompareExchange(AtomicCore* context, std::uint64_t value, std::uint64_t expected,
                                  std::uint64_t desired, std::int32_t successOrder,
                                  std::int32_t failureOrder, std::uint64_t* observed,
                                  std::int32_t* exchanged) noexcept;
std::int32_t valueFetchCalculate(AtomicCore* context, std::uint64_t value, std::int32_t operation,
                                 std::uint64_t operand, std::int32_t order,
                                 std::uint64_t* output) noexcept;

ofsn_status_t ownerCleanup() noexcept;

}  // namespace ofsl::atomic

#endif
