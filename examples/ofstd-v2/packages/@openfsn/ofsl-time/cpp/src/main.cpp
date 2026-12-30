#include "Time.hpp"
#include "host.hpp"
#include <exception>
int main(int argc, char** argv) {
  if (argc == 2 && std::string_view(argv[1]) == "--list-json") { ofstd_example_host::printCaseList("OFSTD-TIME-001", "time", "Duration 负纳秒规范化"); return 0; }
  using ofstd_example_host::CaseResult;
  try {
    const auto value = openfsn::time::Duration::normalize({1, -1});
    static_cast<void>(openfsn::time::Clock::info(openfsn::time::ClockKind::MONOTONIC));
    const bool passed = value.seconds == 0 && value.nanoseconds == 999999999;
    const CaseResult result{"OFSTD-TIME-001", "time", passed ? "PASS" : "FAIL", "Duration 负纳秒规范化", R"({"seconds":"0","nanoseconds":999999999})", std::nullopt};
    ofstd_example_host::printResult(result); return ofstd_example_host::resultExitCode(result);
  } catch (const openfsn::time::OFSLError& error) {
    const CaseResult result{"OFSTD-TIME-001", "time", "FAIL", "Duration 负纳秒规范化", "{}", ofstd_example_host::PublicErrorCode{error.code, error.name}};
    ofstd_example_host::printResult(result); return ofstd_example_host::resultExitCode(result);
  } catch (const std::exception&) {
    const CaseResult result{"OFSTD-TIME-001", "time", "FAIL", "Duration 负纳秒规范化", "{}", std::nullopt};
    ofstd_example_host::printResult(result); return ofstd_example_host::resultExitCode(result);
  }
}
