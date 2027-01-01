#include "Execution.hpp"
#include "host.hpp"
#include <cstdint>

int main(int argc, char** argv) {
  if (argc == 2 && std::string_view(argv[1]) == "--list-json") { ofstd_example_host::printCaseList("OFSTD-EXECUTION-001", "execution", "Channel typed payload 往返"); return 0; }
  using ofstd_example_host::CaseResult;
  const auto failError = [](const openfsn::Error& err) {
    const CaseResult result{"OFSTD-EXECUTION-001", "execution", "FAIL", "Channel typed payload 往返", "{}", ofstd_example_host::PublicErrorCode{err.code, err.name()}};
    ofstd_example_host::printResult(result); return ofstd_example_host::resultExitCode(result);
  };
  auto channelRes = openfsn::execution::Channel::create(1, 3);
  if (!channelRes.ok()) return failError(channelRes.error());
  auto& channel = channelRes.value();
  const uint8_t bytes[] = {1, 2, 3};
  const auto putRes = channel.put(3, 5, openfsn::ByteSpan(bytes, sizeof(bytes)), 0, 0);
  if (!putRes.ok()) { channel.dispose(); return failError(putRes.error()); }
  const auto itemRes = channel.take(0, 0);
  const auto closeRes = channel.close();
  channel.dispose();
  if (!itemRes.ok()) return failError(itemRes.error());
  if (!closeRes.ok()) return failError(closeRes.error());
  const auto& item = itemRes.value();
  const openfsn::Bytes expected{1, 2, 3};
  const bool passed = item.present && item.kind == 3 && item.scalarPayload == 5 && item.bytesPayload == expected;
  const CaseResult result{"OFSTD-EXECUTION-001", "execution", passed ? "PASS" : "FAIL", "Channel typed payload 往返", R"({"kind":3,"scalar":"5","bytesHex":"010203","present":true})", std::nullopt};
  ofstd_example_host::printResult(result); return ofstd_example_host::resultExitCode(result);
}
