#include "Numeric.hpp"
#include "host.hpp"

int main(int argc, char** argv) {
  if (argc == 2 && std::string_view(argv[1]) == "--list-json") { ofstd_example_host::printCaseList("OFSTD-NUMERIC-001", "numeric", "INT32 加法"); return 0; }
  using ofstd_example_host::CaseResult;
  const auto res = openfsn::numeric::NumericArithmetic::binary(openfsn::numeric::NumericOperation::ADD, openfsn::numeric::NumericType::INT32, 2, openfsn::numeric::NumericType::INT32, 3);
  if (!res.ok()) {
    const auto err = res.error();
    const CaseResult result{"OFSTD-NUMERIC-001", "numeric", "FAIL", "INT32 加法", "{}", ofstd_example_host::PublicErrorCode{err.code, err.name()}};
    ofstd_example_host::printResult(result); return ofstd_example_host::resultExitCode(result);
  }
  const auto& value = res.value();
  if (value.type != openfsn::numeric::NumericType::INT32 || value.payload != 5) return 1;
  const CaseResult result{"OFSTD-NUMERIC-001", "numeric", "PASS", "INT32 加法", R"({"type":5,"payload":"5"})", std::nullopt};
  ofstd_example_host::printResult(result);
  return ofstd_example_host::resultExitCode(result);
}
