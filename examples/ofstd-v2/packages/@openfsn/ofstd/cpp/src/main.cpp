#include "Foundation.hpp"
#include "host.hpp"

#include <array>
#include <cstdint>
#include <exception>
#include <optional>
#include <string>

int main(int argc, char** argv) {
  if (argc == 2 && std::string_view(argv[1]) == "--list-json") { ofstd_example_host::printCaseList("OFSTD-FOUNDATION-001", "foundation", "固定长度安全随机填充"); return 0; }
  using ofstd_example_host::CaseResult;
  try {
    std::array<std::uint8_t, 24> output{};
    openfsn::foundation::SecureRandom::fill(output);
    std::optional<ofsn_status_t> invalidCode;
    std::string invalidName;
    try {
      static_cast<void>(openfsn::foundation::Capability::query(0));
    } catch (const openfsn::foundation::OFSLError& error) {
      invalidCode = error.code;
      invalidName = error.name;
    }
    const bool errorMatched = invalidCode.has_value()
        && *invalidCode == OFSN_ERR_INVALID_ARG
        && invalidName == "OFSN_ERR_INVALID_ARG";
    const CaseResult result{
        "OFSTD-FOUNDATION-001",
        "foundation",
        errorMatched ? "PASS" : "FAIL",
        "固定长度安全随机填充",
        errorMatched
            ? R"({"length":24,"errorCode":-2,"errorName":"OFSN_ERR_INVALID_ARG"})"
            : R"({"length":24})",
        std::nullopt};
    ofstd_example_host::printResult(result);
    return ofstd_example_host::resultExitCode(result);
  } catch (const openfsn::foundation::OFSLError& error) {
    const CaseResult result{"OFSTD-FOUNDATION-001", "foundation", "FAIL", "固定长度安全随机填充", "{}", ofstd_example_host::PublicErrorCode{error.code, error.name}};
    ofstd_example_host::printResult(result);
    return ofstd_example_host::resultExitCode(result);
  } catch (const std::exception&) {
    const CaseResult result{"OFSTD-FOUNDATION-001", "foundation", "FAIL", "固定长度安全随机填充", "{}", std::nullopt};
    ofstd_example_host::printResult(result);
    return ofstd_example_host::resultExitCode(result);
  }
}
