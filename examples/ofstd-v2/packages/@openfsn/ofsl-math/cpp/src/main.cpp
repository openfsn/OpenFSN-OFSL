#include "Math.hpp"
#include "host.hpp"
#include <exception>
int main(int argc, char** argv) {
  if (argc == 2 && std::string_view(argv[1]) == "--list-json") { ofstd_example_host::printCaseList("OFSTD-MATH-001", "math", "FLOAT64 平方根"); return 0; }
  using ofstd_example_host::CaseResult;
  try {
    const auto value = openfsn::math::Math::unary(openfsn::math::MathOperation::SQUARE_ROOT, openfsn::math::MathType::FLOAT64, 4616189618054758400ULL);
    const bool passed = value.payload == 4611686018427387904ULL;
    const CaseResult result{"OFSTD-MATH-001", "math", passed ? "PASS" : "FAIL", "FLOAT64 平方根", R"({"payload":"4611686018427387904"})", std::nullopt};
    ofstd_example_host::printResult(result); return ofstd_example_host::resultExitCode(result);
  } catch (const openfsn::math::OFSLError& error) {
    const CaseResult result{"OFSTD-MATH-001", "math", "FAIL", "FLOAT64 平方根", "{}", ofstd_example_host::PublicErrorCode{error.code, error.name}};
    ofstd_example_host::printResult(result); return ofstd_example_host::resultExitCode(result);
  } catch (const std::exception&) {
    const CaseResult result{"OFSTD-MATH-001", "math", "FAIL", "FLOAT64 平方根", "{}", std::nullopt};
    ofstd_example_host::printResult(result); return ofstd_example_host::resultExitCode(result);
  }
}
