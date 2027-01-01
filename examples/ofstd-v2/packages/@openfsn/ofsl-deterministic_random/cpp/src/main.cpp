#include "DeterministicRandom.hpp"
#include "host.hpp"
#include <cstdint>

int main(int argc, char** argv) {
  if (argc == 2 && std::string_view(argv[1]) == "--list-json") { ofstd_example_host::printCaseList("OFSTD-DETERMINISTIC-RANDOM-001", "deterministic_random", "MT19937-64 V1 固定种子 KAT"); return 0; }
  using ofstd_example_host::CaseResult;
  const auto failError = [](const openfsn::Error& err) {
    const CaseResult result{"OFSTD-DETERMINISTIC-RANDOM-001", "deterministic_random", "FAIL", "MT19937-64 V1 固定种子 KAT", "{}", ofstd_example_host::PublicErrorCode{err.code, err.name()}};
    ofstd_example_host::printResult(result); return ofstd_example_host::resultExitCode(result);
  };
  auto sequenceRes = openfsn::deterministic_random::RandomSequence::create(5489, openfsn::deterministic_random::DeterministicRandomAlgorithm::MT19937_64_V1);
  if (!sequenceRes.ok()) return failError(sequenceRes.error());
  auto& sequence = sequenceRes.value();
  const auto bytesRes = sequence.fillBytes(10);
  if (!bytesRes.ok()) { sequence.dispose(); return failError(bytesRes.error()); }
  const auto nextRes = sequence.next();
  sequence.dispose();
  if (!nextRes.ok()) return failError(nextRes.error());
  const openfsn::Bytes expected{0xa6, 0xae, 0xf6, 0xf6, 0x1c, 0x19, 0x6d, 0xc9, 0x1c, 0x0f};
  if (bytesRes.value() != expected || nextRes.value() != 13109570281517897720ULL) return 1;
  const CaseResult result{"OFSTD-DETERMINISTIC-RANDOM-001", "deterministic_random", "PASS", "MT19937-64 V1 固定种子 KAT", R"({"bytesHex":"a6aef6f61c196dc91c0f","next":"13109570281517897720"})", std::nullopt};
  ofstd_example_host::printResult(result); return ofstd_example_host::resultExitCode(result);
}
