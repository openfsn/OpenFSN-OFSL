#include "Binary.hpp"
#include "host.hpp"

int main(int argc, char** argv) {
  if (argc == 2 && std::string_view(argv[1]) == "--list-json") { ofstd_example_host::printCaseList("OFSTD-BINARY-001", "binary", "UINT16 大端序写入"); return 0; }
  using ofstd_example_host::CaseResult;
  const auto encodedRes = openfsn::binary::BinaryWriter::writeNumeric(openfsn::binary::BinaryType::UINT16, 0x1234, openfsn::binary::ByteOrder::BIG_ENDIAN);
  if (!encodedRes.ok()) {
    const auto err = encodedRes.error();
    const CaseResult result{"OFSTD-BINARY-001", "binary", "FAIL", "UINT16 大端序写入", "{}", ofstd_example_host::PublicErrorCode{err.code, err.name()}};
    ofstd_example_host::printResult(result); return ofstd_example_host::resultExitCode(result);
  }
  const auto decodedRes = openfsn::binary::BinaryReader::readNumeric(encodedRes.value().view(), 0, openfsn::binary::BinaryType::UINT16, openfsn::binary::ByteOrder::BIG_ENDIAN);
  if (!decodedRes.ok()) {
    const auto err = decodedRes.error();
    const CaseResult result{"OFSTD-BINARY-001", "binary", "FAIL", "UINT16 大端序写入", "{}", ofstd_example_host::PublicErrorCode{err.code, err.name()}};
    ofstd_example_host::printResult(result); return ofstd_example_host::resultExitCode(result);
  }
  const CaseResult result{"OFSTD-BINARY-001", "binary", decodedRes.value().payload == 0x1234 ? "PASS" : "FAIL", "UINT16 大端序写入", R"({"bytesHex":"1234"})", std::nullopt};
  ofstd_example_host::printResult(result); return ofstd_example_host::resultExitCode(result);
}
