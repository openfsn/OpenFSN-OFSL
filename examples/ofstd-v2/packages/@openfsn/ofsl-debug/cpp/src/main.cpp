#include "Debug.hpp"
#include "host.hpp"

int main(int argc, char** argv) {
  if (argc == 2 && std::string_view(argv[1]) == "--list-json") {
    ofstd_example_host::printCaseList("OFSTD-DEBUG-001", "debug", "Console 输出与高精度计时");
    return 0;
  }
  using ofstd_example_host::CaseResult;
  const auto failError = [](const openfsn::Error& err) {
    const CaseResult result{
        "OFSTD-DEBUG-001",
        "debug",
        "FAIL",
        "Console 输出与高精度计时",
        "{}",
        ofstd_example_host::PublicErrorCode{err.code, err.name()}};
    ofstd_example_host::printResult(result);
    return ofstd_example_host::resultExitCode(result);
  };
  const auto enabledRes = openfsn::debug::Console::isEnabled(openfsn::debug::ConsoleLevel::LOG);
  if (!enabledRes.ok()) return failError(enabledRes.error());
  const auto logRes = openfsn::debug::Console::log("ofsl-debug example");
  if (!logRes.ok()) return failError(logRes.error());
  const auto timeRes = openfsn::debug::Console::time("ofsl-debug-timer");
  if (!timeRes.ok()) return failError(timeRes.error());
  const auto elapsedLogRes = openfsn::debug::Console::timeLog("ofsl-debug-timer", "tick");
  if (!elapsedLogRes.ok()) return failError(elapsedLogRes.error());
  const auto elapsedEndRes = openfsn::debug::Console::timeEnd("ofsl-debug-timer");
  if (!elapsedEndRes.ok()) return failError(elapsedEndRes.error());
  const bool timerOrdered = elapsedEndRes.value() >= elapsedLogRes.value();
  const bool passed = enabledRes.value() && timerOrdered;
  const CaseResult result{
      "OFSTD-DEBUG-001",
      "debug",
      passed ? "PASS" : "FAIL",
      "Console 输出与高精度计时",
      passed
          ? R"({"enabled":true,"timerOrdered":true})"
          : R"({"enabled":false,"timerOrdered":false})",
      std::nullopt};
  ofstd_example_host::printResult(result);
  return ofstd_example_host::resultExitCode(result);
}
