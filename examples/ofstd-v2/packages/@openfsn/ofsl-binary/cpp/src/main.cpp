#include "Binary.hpp"
#include "host.hpp"
#include <array>
#include <exception>
#include <span>
int main(int argc, char** argv) {
  if (argc == 2 && std::string_view(argv[1]) == "--list-json") { ofstd_example_host::printCaseList("OFSTD-BINARY-001", "binary", "UINT16 大端序写入"); return 0; }
  using ofstd_example_host::CaseResult;
  try {
    const auto encoded = openfsn::binary::BinaryWriter::writeNumeric(openfsn::binary::BinaryType::UINT16, 0x1234, openfsn::binary::ByteOrder::BIG_ENDIAN);
    const auto decoded = openfsn::binary::BinaryReader::readNumeric(std::span<const std::uint8_t>(encoded), 0, openfsn::binary::BinaryType::UINT16, openfsn::binary::ByteOrder::BIG_ENDIAN);
    const CaseResult result{"OFSTD-BINARY-001", "binary", decoded.payload == 0x1234 ? "PASS" : "FAIL", "UINT16 大端序写入", R"({"bytesHex":"1234"})", std::nullopt};
    ofstd_example_host::printResult(result); return ofstd_example_host::resultExitCode(result);
  } catch (const openfsn::binary::OFSLError& error) {
    const CaseResult result{"OFSTD-BINARY-001", "binary", "FAIL", "UINT16 大端序写入", "{}", ofstd_example_host::PublicErrorCode{error.code, error.name}};
    ofstd_example_host::printResult(result); return ofstd_example_host::resultExitCode(result);
  } catch (const std::exception&) {
    const CaseResult result{"OFSTD-BINARY-001", "binary", "FAIL", "UINT16 大端序写入", "{}", std::nullopt};
    ofstd_example_host::printResult(result); return ofstd_example_host::resultExitCode(result);
  }
}
