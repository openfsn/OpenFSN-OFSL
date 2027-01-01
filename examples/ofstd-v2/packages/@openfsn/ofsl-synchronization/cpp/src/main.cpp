#include "Synchronization.hpp"
#include "host.hpp"
#include <cstdint>

int main(int argc, char** argv) {
  if (argc == 2 && std::string_view(argv[1]) == "--list-json") { ofstd_example_host::printCaseList("OFSTD-SYNCHRONIZATION-001", "synchronization", "BoundedQueue BYTES 往返"); return 0; }
  using ofstd_example_host::CaseResult;
  const auto failError = [](const openfsn::Error& err) {
    const CaseResult result{"OFSTD-SYNCHRONIZATION-001", "synchronization", "FAIL", "BoundedQueue BYTES 往返", "{}", ofstd_example_host::PublicErrorCode{err.code, err.name()}};
    ofstd_example_host::printResult(result); return ofstd_example_host::resultExitCode(result);
  };
  auto queueRes = openfsn::synchronization::BoundedQueue::create(openfsn::synchronization::QueueValueKind::BYTES, 1, 3);
  if (!queueRes.ok()) return failError(queueRes.error());
  auto& queue = queueRes.value();
  const uint8_t bytes[] = {1, 2, 3};
  const auto pushRes = queue.push(42, openfsn::ByteSpan(bytes, sizeof(bytes)), 0, 0);
  if (!pushRes.ok()) { queue.dispose(); return failError(pushRes.error()); }
  const auto itemRes = queue.pop(0, 0);
  const auto closeRes = queue.close();
  queue.dispose();
  if (!itemRes.ok()) return failError(itemRes.error());
  if (!closeRes.ok()) return failError(closeRes.error());
  const auto& item = itemRes.value();
  const openfsn::Bytes expected{1, 2, 3};
  const bool passed = item.present && item.scalarPayload == 42 && item.bytesPayload == expected;
  const CaseResult result{"OFSTD-SYNCHRONIZATION-001", "synchronization", passed ? "PASS" : "FAIL", "BoundedQueue BYTES 往返", R"({"scalar":"42","bytesHex":"010203","present":true})", std::nullopt};
  ofstd_example_host::printResult(result); return ofstd_example_host::resultExitCode(result);
}
