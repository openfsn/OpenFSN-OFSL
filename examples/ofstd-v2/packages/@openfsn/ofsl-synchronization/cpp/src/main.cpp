#include "Synchronization.hpp"
#include "host.hpp"
#include <array>
#include <cstdint>
#include <exception>
#include <vector>
int main(int argc, char** argv) {
  if (argc == 2 && std::string_view(argv[1]) == "--list-json") { ofstd_example_host::printCaseList("OFSTD-SYNCHRONIZATION-001", "synchronization", "BoundedQueue BYTES 往返"); return 0; }
  using ofstd_example_host::CaseResult;
  try {
    auto queue = openfsn::synchronization::BoundedQueue::create(openfsn::synchronization::QueueValueKind::BYTES, 1, 3);
    const std::array<std::uint8_t, 3> bytes{1, 2, 3};
    queue.push(42, bytes, 0, 0);
    const auto item = queue.pop(0, 0);
    queue.close(); queue.dispose();
    const bool passed = item.present && item.scalarPayload == 42 && item.bytesPayload == std::vector<std::uint8_t>{1, 2, 3};
    const CaseResult result{"OFSTD-SYNCHRONIZATION-001", "synchronization", passed ? "PASS" : "FAIL", "BoundedQueue BYTES 往返", R"({"scalar":"42","bytesHex":"010203","present":true})", std::nullopt};
    ofstd_example_host::printResult(result); return ofstd_example_host::resultExitCode(result);
  } catch (const openfsn::synchronization::OFSLError& error) {
    const CaseResult result{"OFSTD-SYNCHRONIZATION-001", "synchronization", "FAIL", "BoundedQueue BYTES 往返", "{}", ofstd_example_host::PublicErrorCode{error.code, error.name}};
    ofstd_example_host::printResult(result); return ofstd_example_host::resultExitCode(result);
  } catch (const std::exception&) {
    const CaseResult result{"OFSTD-SYNCHRONIZATION-001", "synchronization", "FAIL", "BoundedQueue BYTES 往返", "{}", std::nullopt};
    ofstd_example_host::printResult(result); return ofstd_example_host::resultExitCode(result);
  }
}
