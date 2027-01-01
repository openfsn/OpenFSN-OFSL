#include "Collections.hpp"
#include "host.hpp"

int main(int argc, char** argv) {
  if (argc == 2 && std::string_view(argv[1]) == "--list-json") { ofstd_example_host::printCaseList("OFSTD-COLLECTIONS-001", "collections", "INT32 List 升序排序"); return 0; }
  using ofstd_example_host::CaseResult;
  openfsn::collections::List list;
  list.values.push({openfsn::collections::ValueKind::INT32, 2, {}});
  list.values.push({openfsn::collections::ValueKind::INT32, 1, {}});
  const auto sortedRes = openfsn::collections::List::sort(list, openfsn::collections::SortOrder::ASCENDING, 0, 2);
  if (!sortedRes.ok()) {
    const auto err = sortedRes.error();
    const CaseResult result{"OFSTD-COLLECTIONS-001", "collections", "FAIL", "INT32 List 升序排序", "{}", ofstd_example_host::PublicErrorCode{err.code, err.name()}};
    ofstd_example_host::printResult(result); return ofstd_example_host::resultExitCode(result);
  }
  const auto& sorted = sortedRes.value();
  const auto kindRes = openfsn::collections::Value::kind(sorted.values[0]);
  if (!kindRes.ok()) {
    const auto err = kindRes.error();
    const CaseResult result{"OFSTD-COLLECTIONS-001", "collections", "FAIL", "INT32 List 升序排序", "{}", ofstd_example_host::PublicErrorCode{err.code, err.name()}};
    ofstd_example_host::printResult(result); return ofstd_example_host::resultExitCode(result);
  }
  const bool passed = kindRes.value() == openfsn::collections::ValueKind::INT32 && sorted.values[0].scalarPayload == 1 && sorted.values[1].scalarPayload == 2;
  const CaseResult result{"OFSTD-COLLECTIONS-001", "collections", passed ? "PASS" : "FAIL", "INT32 List 升序排序", R"({"kind":7,"scalars":["1","2"]})", std::nullopt};
  ofstd_example_host::printResult(result); return ofstd_example_host::resultExitCode(result);
}
