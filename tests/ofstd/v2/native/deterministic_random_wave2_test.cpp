#include "ofsn_deterministic_random.h"
#include "ofsn_status.h"

#include <cstdint>
#include <iostream>
#include <vector>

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

void testEngineLifecycleTombstone(State& state) {
  ofsn_random_sequence_t* first = nullptr;
  state.expect(ofsn_random_sequence_create(
                   7,
                   OFSN_DETERMINISTIC_RANDOM_DETERMINISTIC_RANDOM_ALGORITHM_MT19937_64_V1,
                   &first) == OFSN_OK
                   && first != nullptr,
               "RandomSequence lifecycle 应创建首个 Engine resource");
  if (first == nullptr) return;
  auto* const stale = first;
  state.expect(ofsn_random_sequence_destroy(first) == OFSN_OK,
               "RandomSequence lifecycle 首次 destroy 应成功");
  state.expect(ofsn_random_sequence_destroy(stale) == OFSN_ERR_NOT_INITIALIZED,
               "RandomSequence lifecycle 重复 destroy 应稳定返回 NOT_INITIALIZED");
  std::uint64_t staleWord = UINT64_MAX;
  state.expect(ofsn_random_sequence_next(stale, &staleWord) == OFSN_ERR_NOT_INITIALIZED
                   && staleWord == UINT64_MAX,
               "RandomSequence lifecycle 已destroy业务调用应拒绝且保持 out sentinel");

  ofsn_random_sequence_t* replacement = nullptr;
  state.expect(ofsn_random_sequence_create(
                   5489,
                   OFSN_DETERMINISTIC_RANDOM_DETERMINISTIC_RANDOM_ALGORITHM_MT19937_64_V1,
                   &replacement) == OFSN_OK
                   && replacement != nullptr,
               "RandomSequence lifecycle 地址 churn 后应创建新 Engine resource");
  if (replacement == nullptr) return;
  staleWord = UINT64_MAX;
  state.expect(ofsn_random_sequence_next(stale, &staleWord) == OFSN_ERR_NOT_INITIALIZED
                   && staleWord == UINT64_MAX,
               "RandomSequence lifecycle 新资源不得复活旧 raw handle");
  std::uint64_t replacementWord = 0;
  state.expect(ofsn_random_sequence_next(replacement, &replacementWord) == OFSN_OK
                   && replacementWord == UINT64_C(14514284786278117030),
               "RandomSequence lifecycle 新 handle 应保持正常 KAT 语义");
  state.expect(ofsn_random_sequence_destroy(replacement) == OFSN_OK,
               "RandomSequence lifecycle 新 handle 应可正常 destroy");
}

}  // 匿名命名空间

int main() {
  State state;
  ofsn_random_sequence_t* sequence = nullptr;
  state.expect(ofsn_random_sequence_create(
                   5489,
                   OFSN_DETERMINISTIC_RANDOM_DETERMINISTIC_RANDOM_ALGORITHM_MT19937_64_V1,
                   &sequence) == OFSN_OK
                   && sequence != nullptr,
               "RandomSequence.create 应创建唯一 Engine resource");
  if (sequence == nullptr) return 1;

  ofsn_deterministic_random_deterministic_random_algorithm_t algorithm = 0;
  state.expect(ofsn_random_sequence_algorithm_get(sequence, &algorithm) == OFSN_OK
                   && algorithm
                       == OFSN_DETERMINISTIC_RANDOM_DETERMINISTIC_RANDOM_ALGORITHM_MT19937_64_V1,
               "RandomSequence.algorithm 应返回冻结算法版本");

  std::uint64_t word = 0;
  state.expect(ofsn_random_sequence_next(sequence, &word) == OFSN_OK
                   && word == UINT64_C(14514284786278117030),
               "RandomSequence.next 应匹配 seed 5489 KAT");

  std::uint64_t required = 0;
  state.expect(ofsn_random_sequence_fill(sequence, 10, nullptr, 0, &required) == OFSN_OK
                   && required == 10,
               "RandomSequence.fill probe 应返回 required length");
  std::vector<std::uint8_t> output(required);
  state.expect(ofsn_random_sequence_fill(
                   sequence, 10, output.data(), output.size() - 1, &required)
                   == OFSN_ERR_BUFFER_TOO_SMALL,
               "RandomSequence.fill undersized 应返回 BUFFER_TOO_SMALL");
  state.expect(ofsn_random_sequence_fill(
                   sequence, 10, output.data(), output.size(), &required) == OFSN_OK
                   && required == output.size(),
               "RandomSequence.fill 第二阶段应写入固定长度");
  state.expect(ofsn_random_sequence_destroy(sequence) == OFSN_OK,
               "RandomSequence.destroy 应释放 Engine resource");
  testEngineLifecycleTombstone(state);

  std::cout << "OFSTD_WAVE2_NATIVE unit=deterministic_random checks=" << state.checks
            << " failures=" << state.failures << '\n';
  return state.failures == 0 ? 0 : 1;
}
