#include "Memory.hpp"
#include "host.hpp"

int main(int argc, char** argv) {
  if (argc == 2 && std::string_view(argv[1]) == "--list-json") { ofstd_example_host::printCaseList("OFSTD-MEMORY-001", "memory", "Bytes 固定填充"); return 0; }
  using ofstd_example_host::CaseResult;
  const auto outputRes = openfsn::memory::Bytes::fill(4, 0xab);
  if (!outputRes.ok()) {
    const auto err = outputRes.error();
    const CaseResult result{"OFSTD-MEMORY-001", "memory", "FAIL", "Bytes 固定填充", "{}", ofstd_example_host::PublicErrorCode{err.code, err.name()}};
    ofstd_example_host::printResult(result); return ofstd_example_host::resultExitCode(result);
  }
  const openfsn::Bytes expected{0xab, 0xab, 0xab, 0xab};
  const CaseResult result{"OFSTD-MEMORY-001", "memory", outputRes.value() == expected ? "PASS" : "FAIL", "Bytes 固定填充", R"({"bytesHex":"abababab"})", std::nullopt};
  ofstd_example_host::printResult(result); return ofstd_example_host::resultExitCode(result);
}
