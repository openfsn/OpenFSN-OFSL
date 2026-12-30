#include "Collections.hpp"

#include <atomic>
#include <cstdint>
#include <cstdio>
#include <span>
#include <string>
#include <string_view>
#include <thread>
#include <utility>
#include <vector>

namespace {

struct Checks final {
  int count = 0;
  int failures = 0;

  void expect(bool condition) {
    ++count;
    if (!condition) ++failures;
  }

  template <typename Function>
  void expectStatus(Function&& function, ofsn_status_t expected) {
    ++count;
    try {
      function();
    } catch (const openfsn::collections::OFSLError& error) {
      if (error.code != expected) ++failures;
      return;
    } catch (...) {
      ++failures;
      return;
    }
    ++failures;
  }
};

}  // 匿名命名空间

int runResourceNegative() {
  using namespace openfsn::collections;
  Checks checks;
  try {
    const auto empty = std::span<const std::uint8_t>{};
    const auto one = Value::create(ValueKind::UINT32, 1, empty);
    auto deque = Deque::create(ValueKind::UINT32, 1, 0);
    deque.push(DequeEnd::BACK, one);
    checks.expectStatus([&] { deque.push(DequeEnd::BACK, one); }, OFSN_ERR_INVALID_ARG);

    auto survivor = std::move(deque);
    checks.expectStatus([&] { static_cast<void>(deque.size()); }, OFSN_ERR_NOT_INITIALIZED);
    survivor.dispose();
    checks.expectStatus([&] { static_cast<void>(survivor.size()); }, OFSN_ERR_NOT_INITIALIZED);

    auto movedDeque = Deque::create(ValueKind::UINT32, 1, 0);
    auto movedSurvivor = std::move(movedDeque);
    checks.expectStatus([&] { static_cast<void>(movedDeque.size()); }, OFSN_ERR_NOT_INITIALIZED);
    movedSurvivor.dispose();
    checks.expectStatus([&] { static_cast<void>(movedSurvivor.size()); }, OFSN_ERR_NOT_INITIALIZED);
  } catch (...) {
    ++checks.failures;
  }
  std::printf("COLLECTIONS_TYPED_NEGATIVE checks=%d failures=%d\n", checks.count, checks.failures);
  return checks.failures == 0 ? 0 : 1;
}

int main(int argc, char** argv) {
  if (argc >= 2 && std::string_view(argv[1]) == "--resource-negative") return runResourceNegative();
  using namespace openfsn::collections;
  Checks checks;
  try {
    const auto empty = std::span<const std::uint8_t>{};
    const auto one = Value::create(ValueKind::UINT32, 1, empty);
    const auto two = Value::create(ValueKind::UINT32, 2, empty);
    const auto clone = Value::clone(one);
    checks.expect(Value::kind(clone) == ValueKind::UINT32);
    checks.expect(Value::scalar(clone) == 1);

    const List input{{two, one, two}};
    const auto sorted = List::sort(input, SortOrder::ASCENDING, 0, 3);
    checks.expect(input.values[0].scalarPayload == 2);
    checks.expect(sorted.values[0].scalarPayload == 1
        && sorted.values[1].scalarPayload == 2
        && sorted.values[2].scalarPayload == 2);
    checks.expect(List::binarySearch(sorted, two, SortOrder::ASCENDING, 0, 3) == 1);
    const auto reversed = List::reverse(sorted, 0, 3);
    checks.expect(reversed.values[0].scalarPayload == 2
        && reversed.values[2].scalarPayload == 1);
    const auto rotated = List::rotate(sorted, 0, 3, 1);
    checks.expect(List::equals(input, rotated));

    auto deque = Deque::create(ValueKind::UINT32, 2, 0);
    checks.expect(deque.size() == 0);
    checks.expect(!deque.peek(DequeEnd::FRONT).has_value());
    deque.push(DequeEnd::BACK, one);
    deque.push(DequeEnd::BACK, two);
    checks.expect(deque.size() == 2);
    checks.expect(deque.peek(DequeEnd::FRONT)->scalarPayload == 1);
    checks.expect(deque.pop(DequeEnd::BACK)->scalarPayload == 2);
    deque.clear();
    checks.expect(deque.size() == 0);
    deque.dispose();
    checks.expectStatus([&] { static_cast<void>(deque.size()); }, OFSN_ERR_NOT_INITIALIZED);

    auto moved = Deque::create(ValueKind::UINT32, 1, 0);
    auto survivor = std::move(moved);
    checks.expectStatus([&] { static_cast<void>(moved.size()); }, OFSN_ERR_NOT_INITIALIZED);
    checks.expect(survivor.size() == 0);
    survivor.dispose();
  } catch (...) {
    ++checks.failures;
  }
  std::printf("COLLECTIONS_TYPED_SDK checks=%d failures=%d\n", checks.count, checks.failures);
  return checks.failures == 0 ? 0 : 1;
}
