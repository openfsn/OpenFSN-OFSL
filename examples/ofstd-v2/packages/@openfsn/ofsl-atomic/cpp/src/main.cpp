#include "Atomic.hpp"
#include "host.hpp"

int main(int argc, char** argv) {
  if (argc == 2 && std::string_view(argv[1]) == "--list-json") { ofstd_example_host::printCaseList("OFSTD-ATOMIC-001", "atomic", "UINT64 原子状态迁移"); return 0; }
  using ofstd_example_host::CaseResult;
  const auto failError = [](const openfsn::Error& err) {
    const CaseResult result{"OFSTD-ATOMIC-001", "atomic", "FAIL", "UINT64 原子状态迁移", "{}", ofstd_example_host::PublicErrorCode{err.code, err.name()}};
    ofstd_example_host::printResult(result); return ofstd_example_host::resultExitCode(result);
  };
  auto valueRes = openfsn::atomic::AtomicValue::create(openfsn::atomic::AtomicType::UINT64, 1);
  if (!valueRes.ok()) return failError(valueRes.error());
  auto& value = valueRes.value();
  const auto previousRes = value.fetch(openfsn::atomic::FetchOperation::ADD, 2, openfsn::atomic::MemoryOrder::SEQUENTIALLY_CONSISTENT);
  if (!previousRes.ok()) { value.dispose(); return failError(previousRes.error()); }
  const auto exchangedRes = value.compareExchange(3, 5, openfsn::atomic::MemoryOrder::SEQUENTIALLY_CONSISTENT, openfsn::atomic::MemoryOrder::SEQUENTIALLY_CONSISTENT);
  if (!exchangedRes.ok()) { value.dispose(); return failError(exchangedRes.error()); }
  const auto currentRes = value.load(openfsn::atomic::MemoryOrder::SEQUENTIALLY_CONSISTENT);
  value.dispose();
  if (!currentRes.ok()) return failError(currentRes.error());
  const auto& exchanged = exchangedRes.value();
  const bool passed = previousRes.value() == 1 && exchanged.observed == 3 && exchanged.exchanged && currentRes.value() == 5;
  const CaseResult result{"OFSTD-ATOMIC-001", "atomic", passed ? "PASS" : "FAIL", "UINT64 原子状态迁移", R"({"previous":"1","observed":"3","exchanged":true,"value":"5"})", std::nullopt};
  ofstd_example_host::printResult(result); return ofstd_example_host::resultExitCode(result);
}
