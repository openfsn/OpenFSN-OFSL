#include "Debug.hpp"
#include "host.hpp"

#include <exception>

int main(int argc, char** argv) {
  if (argc == 2 && std::string_view(argv[1]) == "--list-json") {
    ofstd_example_host::printCaseList("OFSTD-DEBUG-001", "debug", "Console 输出与高精度计时");
    return 0;
  }
  using ofstd_example_host::CaseResult;
  try {
    const bool enabled = openfsn::debug::Console::isEnabled(openfsn::debug::ConsoleLevel::LOG);
    openfsn::debug::Console::log("ofsl-debug example");
    openfsn::debug::Console::time("ofsl-debug-timer");
    const auto elapsedLog = openfsn::debug::Console::timeLog("ofsl-debug-timer", "tick");
    const auto elapsedEnd = openfsn::debug::Console::timeEnd("ofsl-debug-timer");
    const bool timerOrdered = elapsedEnd >= elapsedLog;
    const bool passed = enabled && timerOrdered;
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
  } catch (const openfsn::debug::OFSLError& error) {
    const CaseResult result{
        "OFSTD-DEBUG-001",
        "debug",
        "FAIL",
        "Console 输出与高精度计时",
        "{}",
        ofstd_example_host::PublicErrorCode{error.code, error.name}};
    ofstd_example_host::printResult(result);
    return ofstd_example_host::resultExitCode(result);
  } catch (const std::exception&) {
    const CaseResult result{
        "OFSTD-DEBUG-001",
        "debug",
        "FAIL",
        "Console 输出与高精度计时",
        "{}",
        std::nullopt};
    ofstd_example_host::printResult(result);
    return ofstd_example_host::resultExitCode(result);
  }
}
