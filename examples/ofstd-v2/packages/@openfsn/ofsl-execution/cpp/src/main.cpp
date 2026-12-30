#include "Execution.hpp"
#include "host.hpp"
#include <array>
#include <cstdint>
#include <exception>
#include <vector>
int main(int argc, char** argv) {
  if (argc == 2 && std::string_view(argv[1]) == "--list-json") { ofstd_example_host::printCaseList("OFSTD-EXECUTION-001", "execution", "Channel typed payload 往返"); return 0; }
  using ofstd_example_host::CaseResult;
  try {
    auto channel = openfsn::execution::Channel::create(1, 3);
    const std::array<std::uint8_t, 3> bytes{1, 2, 3};
    channel.put(3, 5, bytes, 0, 0);
    const auto item = channel.take(0, 0);
    channel.close(); channel.dispose();
    const bool passed = item.present && item.kind == 3 && item.scalarPayload == 5 && item.bytesPayload == std::vector<std::uint8_t>{1, 2, 3};
    const CaseResult result{"OFSTD-EXECUTION-001", "execution", passed ? "PASS" : "FAIL", "Channel typed payload 往返", R"({"kind":3,"scalar":"5","bytesHex":"010203","present":true})", std::nullopt};
    ofstd_example_host::printResult(result); return ofstd_example_host::resultExitCode(result);
  } catch (const openfsn::execution::OFSLError& error) {
    const CaseResult result{"OFSTD-EXECUTION-001", "execution", "FAIL", "Channel typed payload 往返", "{}", ofstd_example_host::PublicErrorCode{error.code, error.name}};
    ofstd_example_host::printResult(result); return ofstd_example_host::resultExitCode(result);
  } catch (const std::exception&) {
    const CaseResult result{"OFSTD-EXECUTION-001", "execution", "FAIL", "Channel typed payload 往返", "{}", std::nullopt};
    ofstd_example_host::printResult(result); return ofstd_example_host::resultExitCode(result);
  }
}
