#include "Collections.hpp"

#include <cstdint>
#include <cstdio>
#include <string_view>
#include <utility>

namespace {

struct Checks final {
  int count = 0;
  int failures = 0;

  void expect(bool condition) {
    ++count;
    if (!condition) ++failures;
  }

  template <typename Res>
  void expectStatus(const Res& result, ofsn_status_t expected) {
    ++count;
    if (result.ok() || result.code() != expected) ++failures;
  }
};

}  // 匿名命名空间

int runResourceNegative() {
  using namespace openfsn::collections;
  Checks checks;
  const openfsn::ByteSpan empty{};
  auto oneRes = Value::create(ValueKind::UINT32, 1, empty);
  checks.expect(oneRes.ok());
  auto dequeRes = Deque::create(ValueKind::UINT32, 1, 0);
  checks.expect(dequeRes.ok());
  if (oneRes.ok() && dequeRes.ok()) {
    const auto& one = oneRes.value();
    auto deque = std::move(dequeRes.value());
    checks.expect(deque.push(DequeEnd::BACK, one).ok());
    checks.expectStatus(deque.push(DequeEnd::BACK, one), OFSN_ERR_INVALID_ARG);

    auto survivor = std::move(deque);
    checks.expectStatus(deque.size(), OFSN_ERR_NOT_INITIALIZED);
    survivor.dispose();
    checks.expectStatus(survivor.size(), OFSN_ERR_NOT_INITIALIZED);
  }

  auto movedDequeRes = Deque::create(ValueKind::UINT32, 1, 0);
  checks.expect(movedDequeRes.ok());
  if (movedDequeRes.ok()) {
    auto movedDeque = std::move(movedDequeRes.value());
    auto movedSurvivor = std::move(movedDeque);
    checks.expectStatus(movedDeque.size(), OFSN_ERR_NOT_INITIALIZED);
    movedSurvivor.dispose();
    checks.expectStatus(movedSurvivor.size(), OFSN_ERR_NOT_INITIALIZED);
  }
  std::printf("COLLECTIONS_TYPED_NEGATIVE checks=%d failures=%d\n", checks.count, checks.failures);
  return checks.failures == 0 ? 0 : 1;
}

int main(int argc, char** argv) {
  if (argc >= 2 && std::string_view(argv[1]) == "--resource-negative") return runResourceNegative();
  using namespace openfsn::collections;
  Checks checks;
  const openfsn::ByteSpan empty{};
  auto oneRes = Value::create(ValueKind::UINT32, 1, empty);
  auto twoRes = Value::create(ValueKind::UINT32, 2, empty);
  checks.expect(oneRes.ok() && twoRes.ok());
  if (!oneRes.ok() || !twoRes.ok()) {
    std::printf("COLLECTIONS_TYPED_SDK checks=%d failures=%d\n", checks.count, checks.failures);
    return 1;
  }
  const auto& one = oneRes.value();
  const auto& two = twoRes.value();
  const auto cloneRes = Value::clone(one);
  checks.expect(cloneRes.ok());
  if (cloneRes.ok()) {
    const auto kindRes = Value::kind(cloneRes.value());
    const auto scalarRes = Value::scalar(cloneRes.value());
    checks.expect(kindRes.ok() && kindRes.value() == ValueKind::UINT32);
    checks.expect(scalarRes.ok() && scalarRes.value() == 1);
  }

  List input{};
  checks.expect(input.values.push(two) && input.values.push(one) && input.values.push(two));
  const auto sortedRes = List::sort(input, SortOrder::ASCENDING, 0, 3);
  checks.expect(sortedRes.ok());
  if (sortedRes.ok()) {
    const auto& sorted = sortedRes.value();
    checks.expect(input.values[0].scalarPayload == 2);
    checks.expect(sorted.values.size() == 3
        && sorted.values[0].scalarPayload == 1
        && sorted.values[1].scalarPayload == 2
        && sorted.values[2].scalarPayload == 2);
    const auto searchRes = List::binarySearch(sorted, two, SortOrder::ASCENDING, 0, 3);
    checks.expect(searchRes.ok() && searchRes.value().has_value() && *searchRes.value() == 1);
    const auto reversedRes = List::reverse(sorted, 0, 3);
    checks.expect(reversedRes.ok()
        && reversedRes.value().values.size() == 3
        && reversedRes.value().values[0].scalarPayload == 2
        && reversedRes.value().values[2].scalarPayload == 1);
    const auto rotatedRes = List::rotate(sorted, 0, 3, 1);
    checks.expect(rotatedRes.ok());
    if (rotatedRes.ok()) {
      const auto eqRes = List::equals(input, rotatedRes.value());
      checks.expect(eqRes.ok() && eqRes.value());
    }
  }

  auto dequeRes = Deque::create(ValueKind::UINT32, 2, 0);
  checks.expect(dequeRes.ok());
  if (dequeRes.ok()) {
    auto deque = std::move(dequeRes.value());
    auto sz0 = deque.size();
    checks.expect(sz0.ok() && sz0.value() == 0);
    auto peekEmpty = deque.peek(DequeEnd::FRONT);
    checks.expect(peekEmpty.ok() && !peekEmpty.value().has_value());
    checks.expect(deque.push(DequeEnd::BACK, one).ok());
    checks.expect(deque.push(DequeEnd::BACK, two).ok());
    auto sz2 = deque.size();
    checks.expect(sz2.ok() && sz2.value() == 2);
    auto peekFront = deque.peek(DequeEnd::FRONT);
    checks.expect(peekFront.ok() && peekFront.value().has_value() && peekFront.value()->scalarPayload == 1);
    auto popBack = deque.pop(DequeEnd::BACK);
    checks.expect(popBack.ok() && popBack.value().has_value() && popBack.value()->scalarPayload == 2);
    checks.expect(deque.clear().ok());
    auto szAfterClear = deque.size();
    checks.expect(szAfterClear.ok() && szAfterClear.value() == 0);
    deque.dispose();
    checks.expectStatus(deque.size(), OFSN_ERR_NOT_INITIALIZED);
  }

  auto movedRes = Deque::create(ValueKind::UINT32, 1, 0);
  checks.expect(movedRes.ok());
  if (movedRes.ok()) {
    auto moved = std::move(movedRes.value());
    auto survivor = std::move(moved);
    checks.expectStatus(moved.size(), OFSN_ERR_NOT_INITIALIZED);
    auto survSz = survivor.size();
    checks.expect(survSz.ok() && survSz.value() == 0);
    survivor.dispose();
  }
  std::printf("COLLECTIONS_TYPED_SDK checks=%d failures=%d\n", checks.count, checks.failures);
  return checks.failures == 0 ? 0 : 1;
}
