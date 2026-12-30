#include "DeterministicRandom.hpp"
#include "host.hpp"
#include <exception>
#include <cstdint>
#include <vector>
int main(int argc, char** argv) {
  if (argc == 2 && std::string_view(argv[1]) == "--list-json") { ofstd_example_host::printCaseList("OFSTD-DETERMINISTIC-RANDOM-001", "deterministic_random", "MT19937-64 V1 固定种子 KAT"); return 0; }
  using ofstd_example_host::CaseResult;
  try {
    auto sequence = openfsn::deterministic_random::RandomSequence::create(5489, openfsn::deterministic_random::DeterministicRandomAlgorithm::MT19937_64_V1);
    const auto bytes = sequence.fillBytes(10);
    const auto next = sequence.next();
    sequence.dispose();
    const CaseResult result{"OFSTD-DETERMINISTIC-RANDOM-001", "deterministic_random", "PASS", "MT19937-64 V1 固定种子 KAT", R"({"bytesHex":"a6aef6f61c196dc91c0f","next":"13109570281517897720"})", std::nullopt};
    if (bytes != std::vector<std::uint8_t>{0xa6,0xae,0xf6,0xf6,0x1c,0x19,0x6d,0xc9,0x1c,0x0f} || next != 13109570281517897720ULL) return 1;
    ofstd_example_host::printResult(result); return ofstd_example_host::resultExitCode(result);
  } catch (const openfsn::deterministic_random::OFSLError& error) {
    const CaseResult result{"OFSTD-DETERMINISTIC-RANDOM-001", "deterministic_random", "FAIL", "MT19937-64 V1 固定种子 KAT", "{}", ofstd_example_host::PublicErrorCode{error.code, error.name}};
    ofstd_example_host::printResult(result); return ofstd_example_host::resultExitCode(result);
  } catch (const std::exception&) {
    const CaseResult result{"OFSTD-DETERMINISTIC-RANDOM-001", "deterministic_random", "FAIL", "MT19937-64 V1 固定种子 KAT", "{}", std::nullopt};
    ofstd_example_host::printResult(result); return ofstd_example_host::resultExitCode(result);
  }
}
