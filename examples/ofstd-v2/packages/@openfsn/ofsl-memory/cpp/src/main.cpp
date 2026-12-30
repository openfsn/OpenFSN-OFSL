#include "Memory.hpp"
#include "host.hpp"
#include <exception>
int main(int argc, char** argv) {
  if (argc == 2 && std::string_view(argv[1]) == "--list-json") { ofstd_example_host::printCaseList("OFSTD-MEMORY-001", "memory", "Bytes 固定填充"); return 0; }
  using ofstd_example_host::CaseResult;
  try {
    const auto output = openfsn::memory::Bytes::fill(4, 0xab);
    const CaseResult result{"OFSTD-MEMORY-001", "memory", output == std::vector<std::uint8_t>{0xab, 0xab, 0xab, 0xab} ? "PASS" : "FAIL", "Bytes 固定填充", R"({"bytesHex":"abababab"})", std::nullopt};
    ofstd_example_host::printResult(result); return ofstd_example_host::resultExitCode(result);
  } catch (const openfsn::memory::OFSLError& error) {
    const CaseResult result{"OFSTD-MEMORY-001", "memory", "FAIL", "Bytes 固定填充", "{}", ofstd_example_host::PublicErrorCode{error.code, error.name}};
    ofstd_example_host::printResult(result); return ofstd_example_host::resultExitCode(result);
  } catch (const std::exception&) {
    const CaseResult result{"OFSTD-MEMORY-001", "memory", "FAIL", "Bytes 固定填充", "{}", std::nullopt};
    ofstd_example_host::printResult(result); return ofstd_example_host::resultExitCode(result);
  }
}
