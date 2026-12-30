#include "Atomic.hpp"
#include "host.hpp"
#include <exception>
int main(int argc, char** argv) {
  if (argc == 2 && std::string_view(argv[1]) == "--list-json") { ofstd_example_host::printCaseList("OFSTD-ATOMIC-001", "atomic", "UINT64 原子状态迁移"); return 0; }
  using ofstd_example_host::CaseResult;
  try {
    auto value = openfsn::atomic::AtomicValue::create(openfsn::atomic::AtomicType::UINT64, 1);
    const auto previous = value.fetch(openfsn::atomic::FetchOperation::ADD, 2, openfsn::atomic::MemoryOrder::SEQUENTIALLY_CONSISTENT);
    const auto exchanged = value.compareExchange(3, 5, openfsn::atomic::MemoryOrder::SEQUENTIALLY_CONSISTENT, openfsn::atomic::MemoryOrder::SEQUENTIALLY_CONSISTENT);
    const auto current = value.load(openfsn::atomic::MemoryOrder::SEQUENTIALLY_CONSISTENT);
    value.dispose();
    const bool passed = previous == 1 && exchanged.observed == 3 && exchanged.exchanged && current == 5;
    const CaseResult result{"OFSTD-ATOMIC-001", "atomic", passed ? "PASS" : "FAIL", "UINT64 原子状态迁移", R"({"previous":"1","observed":"3","exchanged":true,"value":"5"})", std::nullopt};
    ofstd_example_host::printResult(result); return ofstd_example_host::resultExitCode(result);
  } catch (const openfsn::atomic::OFSLError& error) {
    const CaseResult result{"OFSTD-ATOMIC-001", "atomic", "FAIL", "UINT64 原子状态迁移", "{}", ofstd_example_host::PublicErrorCode{error.code, error.name}};
    ofstd_example_host::printResult(result); return ofstd_example_host::resultExitCode(result);
  } catch (const std::exception&) {
    const CaseResult result{"OFSTD-ATOMIC-001", "atomic", "FAIL", "UINT64 原子状态迁移", "{}", std::nullopt};
    ofstd_example_host::printResult(result); return ofstd_example_host::resultExitCode(result);
  }
}
