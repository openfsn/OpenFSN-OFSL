#include "Time.hpp"
#include "host.hpp"

int main(int argc, char** argv) {
  if (argc == 2 && std::string_view(argv[1]) == "--list-json") { ofstd_example_host::printCaseList("OFSTD-TIME-001", "time", "Duration 负纳秒规范化"); return 0; }
  using ofstd_example_host::CaseResult;
  const auto valueRes = openfsn::time::Duration::normalize({1, -1});
  if (!valueRes.ok()) {
    const auto err = valueRes.error();
    const CaseResult result{"OFSTD-TIME-001", "time", "FAIL", "Duration 负纳秒规范化", "{}", ofstd_example_host::PublicErrorCode{err.code, err.name()}};
    ofstd_example_host::printResult(result); return ofstd_example_host::resultExitCode(result);
  }
  const auto clockRes = openfsn::time::Clock::info(openfsn::time::ClockKind::MONOTONIC);
  if (!clockRes.ok()) {
    const auto err = clockRes.error();
    const CaseResult result{"OFSTD-TIME-001", "time", "FAIL", "Duration 负纳秒规范化", "{}", ofstd_example_host::PublicErrorCode{err.code, err.name()}};
    ofstd_example_host::printResult(result); return ofstd_example_host::resultExitCode(result);
  }
  const auto& value = valueRes.value();
  const bool passed = value.seconds == 0 && value.nanoseconds == 999999999;
  const CaseResult result{"OFSTD-TIME-001", "time", passed ? "PASS" : "FAIL", "Duration 负纳秒规范化", R"({"seconds":"0","nanoseconds":999999999})", std::nullopt};
  ofstd_example_host::printResult(result); return ofstd_example_host::resultExitCode(result);
}
