#include "../../framework/native/json_line_driver.h"
#include "../../../cpp/core/binary/binary_core.h"

#include <cstdint>
#include <iostream>
#include <string>

namespace jl = ofsl::test::jsonline;

namespace {

const std::uint8_t* dataOrNull(const std::vector<std::uint8_t>& value) {
  return value.empty() ? nullptr : value.data();
}

std::string dispatch(ofsl::binary::BinaryCore& core, const jl::Request& request) {
  if (request.method == "readNumeric") {
    const auto& input = jl::asBytes(request.arg("input"));
    std::uint64_t payload = jl::kU64Sentinel;
    std::uint64_t nextOffset = jl::kU64Sentinel;
    const auto status = ofsl::binary::readNumeric(&core, dataOrNull(input), input.size(),
        jl::asU64(request.arg("offset")), jl::asI32(request.arg("type")),
        jl::asI32(request.arg("byteOrder")), &payload, &nextOffset);
    if (status != OFSN_OK) {
      const auto preserved = payload == jl::kU64Sentinel && nextOffset == jl::kU64Sentinel;
      return jl::errorResponse("binary", preserved ? status : OFSN_ERR_INTERNAL);
    }
    return jl::successJson(jl::object({
        {"payload", jl::JsonValue::u64(payload)},
        {"nextOffset", jl::JsonValue::u64(nextOffset)},
    }));
  }
  if (request.method == "writeNumeric") {
    const auto result = jl::invokeTwoPhase([&](std::uint8_t* out, std::uint64_t cap, std::uint64_t* length) {
      return ofsl::binary::writeNumeric(&core, jl::asI32(request.arg("type")),
          jl::asU64(request.arg("payload")), jl::asI32(request.arg("byteOrder")), out, cap, length);
    });
    if (result.status != OFSN_OK) return jl::errorResponse("binary", result.status,
        result.contractFailure ? "binary writeNumeric two-phase contract failure" : std::string_view{});
    return jl::successBytes(result.bytes);
  }
  if (request.method == "inspectLengthPrefixedBytes") {
    const auto& input = jl::asBytes(request.arg("input"));
    std::uint64_t payloadOffset = jl::kU64Sentinel;
    std::uint64_t payloadLength = jl::kU64Sentinel;
    std::uint64_t nextOffset = jl::kU64Sentinel;
    const auto status = ofsl::binary::inspectLengthPrefixedBytes(&core, dataOrNull(input), input.size(),
        jl::asU64(request.arg("offset")), jl::asI32(request.arg("lengthType")),
        jl::asI32(request.arg("byteOrder")), &payloadOffset, &payloadLength, &nextOffset);
    if (status != OFSN_OK) {
      const auto preserved = payloadOffset == jl::kU64Sentinel
          && payloadLength == jl::kU64Sentinel && nextOffset == jl::kU64Sentinel;
      return jl::errorResponse("binary", preserved ? status : OFSN_ERR_INTERNAL);
    }
    return jl::successJson(jl::object({
        {"payloadOffset", jl::JsonValue::u64(payloadOffset)},
        {"payloadLength", jl::JsonValue::u64(payloadLength)},
        {"nextOffset", jl::JsonValue::u64(nextOffset)},
    }));
  }
  if (request.method == "readLengthPrefixedBytes") {
    const auto& input = jl::asBytes(request.arg("input"));
    const auto result = jl::invokeTwoPhase([&](std::uint8_t* out, std::uint64_t cap, std::uint64_t* length) {
      return ofsl::binary::readLengthPrefixedBytes(&core, dataOrNull(input), input.size(),
          jl::asU64(request.arg("offset")), jl::asI32(request.arg("lengthType")),
          jl::asI32(request.arg("byteOrder")), out, cap, length);
    });
    if (result.status != OFSN_OK) return jl::errorResponse("binary", result.status,
        result.contractFailure ? "binary readLengthPrefixedBytes two-phase contract failure" : std::string_view{});
    return jl::successBytes(result.bytes);
  }
  if (request.method == "writeLengthPrefixedBytes") {
    const auto& input = jl::asBytes(request.arg("input"));
    const auto result = jl::invokeTwoPhase([&](std::uint8_t* out, std::uint64_t cap, std::uint64_t* length) {
      return ofsl::binary::writeLengthPrefixedBytes(&core, dataOrNull(input), input.size(),
          jl::asI32(request.arg("lengthType")), jl::asI32(request.arg("byteOrder")), out, cap, length);
    });
    if (result.status != OFSN_OK) return jl::errorResponse("binary", result.status,
        result.contractFailure ? "binary writeLengthPrefixedBytes two-phase contract failure" : std::string_view{});
    return jl::successBytes(result.bytes);
  }
  if (request.method == "gzipCompress") {
    const auto& input = jl::asBytes(request.arg("input"));
    const auto level = jl::asI32(request.arg("level"));
    const auto result = jl::invokeTwoPhase([&](std::uint8_t* out, std::uint64_t cap, std::uint64_t* length) {
      return ofsl::binary::gzipCompress(&core, dataOrNull(input), input.size(), level, out, cap, length);
    });
    if (result.status != OFSN_OK) return jl::errorResponse("binary", result.status,
        result.contractFailure ? "binary gzipCompress two-phase contract failure" : std::string_view{});
    return jl::successBytes(result.bytes);
  }
  if (request.method == "gzipDecompress") {
    const auto& input = jl::asBytes(request.arg("input"));
    const auto maxOutputBytes = jl::asU64(request.arg("maxOutputBytes"));
    const auto result = jl::invokeTwoPhase([&](std::uint8_t* out, std::uint64_t cap, std::uint64_t* length) {
      return ofsl::binary::gzipDecompress(&core, dataOrNull(input), input.size(), maxOutputBytes, out, cap, length);
    });
    if (result.status != OFSN_OK) return jl::errorResponse("binary", result.status,
        result.contractFailure ? "binary gzipDecompress two-phase contract failure" : std::string_view{});
    return jl::successBytes(result.bytes);
  }
  if (request.method == "deflateCompress") {
    const auto& input = jl::asBytes(request.arg("input"));
    const auto level = jl::asI32(request.arg("level"));
    const auto result = jl::invokeTwoPhase([&](std::uint8_t* out, std::uint64_t cap, std::uint64_t* length) {
      return ofsl::binary::deflateCompress(&core, dataOrNull(input), input.size(), level, out, cap, length);
    });
    if (result.status != OFSN_OK) return jl::errorResponse("binary", result.status,
        result.contractFailure ? "binary deflateCompress two-phase contract failure" : std::string_view{});
    return jl::successBytes(result.bytes);
  }
  if (request.method == "deflateDecompress") {
    const auto& input = jl::asBytes(request.arg("input"));
    const auto maxOutputBytes = jl::asU64(request.arg("maxOutputBytes"));
    const auto result = jl::invokeTwoPhase([&](std::uint8_t* out, std::uint64_t cap, std::uint64_t* length) {
      return ofsl::binary::deflateDecompress(&core, dataOrNull(input), input.size(), maxOutputBytes, out, cap, length);
    });
    if (result.status != OFSN_OK) return jl::errorResponse("binary", result.status,
        result.contractFailure ? "binary deflateDecompress two-phase contract failure" : std::string_view{});
    return jl::successBytes(result.bytes);
  }
  if (request.method == "crc32" || request.method == "adler32") {
    const auto& input = jl::asBytes(request.arg("input"));
    const auto seed = jl::asU32(request.arg("seed"));
    std::uint32_t value = 0U;
    const auto status = request.method == "crc32"
        ? ofsl::binary::crc32(&core, dataOrNull(input), input.size(), seed, &value)
        : ofsl::binary::adler32(&core, dataOrNull(input), input.size(), seed, &value);
    if (status != OFSN_OK) return jl::errorResponse("binary", status);
    return jl::successJson(jl::JsonValue::number(std::to_string(value)));
  }
  return jl::errorResponse("binary", OFSN_ERR_INVALID_ARG, "unknown method");
}

int runMatrix() {
  ofsl::binary::BinaryCore core;
  std::string line;
  while (std::getline(std::cin, line)) {
    if (line.empty()) continue;
    try {
      jl::emitLine(dispatch(core, jl::parseRequest(line)));
    } catch (...) {
      jl::emitLine(jl::errorFromCurrentException("binary"));
    }
  }
  return 0;
}

}

int main(int argc, char** argv) {
  if (argc >= 2 && std::string_view(argv[1]) == "--matrix") return runMatrix();
  return 2;
}
