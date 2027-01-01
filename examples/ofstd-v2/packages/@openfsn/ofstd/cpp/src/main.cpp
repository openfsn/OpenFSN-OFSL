#include "Foundation.hpp"
#include "host.hpp"

#include <cstdint>
#include <string_view>

int main(int argc, char** argv) {
  if (argc == 2 && std::string_view(argv[1]) == "--list-json") { ofstd_example_host::printCaseList("OFSTD-FOUNDATION-001", "foundation", "固定长度安全随机填充"); return 0; }
  using ofstd_example_host::CaseResult;
  uint8_t output[24]{};
  const auto fillRes = openfsn::foundation::SecureRandom::fill(output, sizeof(output));
  if (!fillRes.ok()) {
    const auto err = fillRes.error();
    const CaseResult result{"OFSTD-FOUNDATION-001", "foundation", "FAIL", "固定长度安全随机填充", "{}", ofstd_example_host::PublicErrorCode{err.code, err.name()}};
    ofstd_example_host::printResult(result);
    return ofstd_example_host::resultExitCode(result);
  }
  const auto capRes = openfsn::foundation::Capability::query(0);
  const bool errorMatched = !capRes.ok()
      && capRes.code() == OFSN_ERR_INVALID_ARG
      && std::string_view(capRes.name()) == "OFSN_ERR_INVALID_ARG";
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
}
