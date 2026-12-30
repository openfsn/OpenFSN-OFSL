#include "Numeric.hpp"
#include "host.hpp"

#include <exception>

int main(int argc, char** argv) {
  if (argc == 2 && std::string_view(argv[1]) == "--list-json") { ofstd_example_host::printCaseList("OFSTD-NUMERIC-001", "numeric", "INT32 加法"); return 0; }
  using ofstd_example_host::CaseResult;
  try {
    const auto value = openfsn::numeric::NumericArithmetic::binary(openfsn::numeric::NumericOperation::ADD, openfsn::numeric::NumericType::INT32, 2, openfsn::numeric::NumericType::INT32, 3);
    const CaseResult result{"OFSTD-NUMERIC-001", "numeric", "PASS", "INT32 加法", R"({"type":5,"payload":"5"})", std::nullopt};
    if (value.type != openfsn::numeric::NumericType::INT32 || value.payload != 5) return 1;
    ofstd_example_host::printResult(result);
    return ofstd_example_host::resultExitCode(result);
  } catch (const openfsn::numeric::OFSLError& error) {
    const CaseResult result{"OFSTD-NUMERIC-001", "numeric", "FAIL", "INT32 加法", "{}", ofstd_example_host::PublicErrorCode{error.code, error.name}};
    ofstd_example_host::printResult(result); return ofstd_example_host::resultExitCode(result);
  } catch (const std::exception&) {
    const CaseResult result{"OFSTD-NUMERIC-001", "numeric", "FAIL", "INT32 加法", "{}", std::nullopt};
    ofstd_example_host::printResult(result); return ofstd_example_host::resultExitCode(result);
  }
}
