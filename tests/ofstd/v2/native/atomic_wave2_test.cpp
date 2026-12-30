#include "ofsn_atomic.h"
#include "ofsn_status.h"

#include <cstdint>
#include <iostream>

namespace {

struct State final {
  std::uint64_t checks = 0;
  std::uint64_t failures = 0;

  void expect(bool condition, const char* message) {
    ++checks;
    if (condition) return;
    ++failures;
    std::cerr << "FAIL " << message << '\n';
  }
};

}  // 匿名命名空间

int main() {
  State state;
  ofsn_atomic_value_t* value = nullptr;
  state.expect(ofsn_atomic_value_create(OFSN_ATOMIC_TYPE_UINT64, 1, &value) == OFSN_OK
                   && value != nullptr,
               "AtomicValue.create 应创建 linearized resource");
  if (value == nullptr) return 1;

  std::uint64_t observed = 0;
  state.expect(ofsn_atomic_value_load(
                   value, OFSN_ATOMIC_MEMORY_ORDER_SEQUENTIALLY_CONSISTENT, &observed) == OFSN_OK
                   && observed == 1,
               "AtomicValue.load 应读取初始值");
  state.expect(ofsn_atomic_value_store(
                   value, 3, OFSN_ATOMIC_MEMORY_ORDER_RELEASE) == OFSN_OK,
               "AtomicValue.store 应写入值");
  state.expect(ofsn_atomic_value_exchange_execute(
                   value, 5, OFSN_ATOMIC_MEMORY_ORDER_ACQUIRE_RELEASE, &observed) == OFSN_OK
                   && observed == 3,
               "AtomicValue.exchange 应返回旧值");

  std::int32_t exchanged = 0;
  state.expect(ofsn_atomic_value_compare_exchange_execute(
                   value, 5, 7,
                   OFSN_ATOMIC_MEMORY_ORDER_SEQUENTIALLY_CONSISTENT,
                   OFSN_ATOMIC_MEMORY_ORDER_ACQUIRE,
                   &observed, &exchanged) == OFSN_OK
                   && exchanged == 1 && observed == 5,
               "AtomicValue.compareExchange 应线性化成功分支");
  state.expect(ofsn_atomic_value_fetch_operation_execute(
                   value, OFSN_ATOMIC_FETCH_OPERATION_ADD, 2,
                   OFSN_ATOMIC_MEMORY_ORDER_SEQUENTIALLY_CONSISTENT,
                   &observed) == OFSN_OK
                   && observed == 7,
               "AtomicValue.fetchOperation 应返回旧值");
  state.expect(ofsn_atomic_value_load(
                   value, OFSN_ATOMIC_MEMORY_ORDER_ACQUIRE, &observed) == OFSN_OK
                   && observed == 9,
               "AtomicValue.fetchOperation 应提交新值");
  state.expect(ofsn_atomic_value_destroy(value) == OFSN_OK,
               "AtomicValue.destroy 应释放 resource");

  std::cout << "OFSTD_WAVE2_NATIVE unit=atomic checks=" << state.checks
            << " failures=" << state.failures << '\n';
  return state.failures == 0 ? 0 : 1;
}
