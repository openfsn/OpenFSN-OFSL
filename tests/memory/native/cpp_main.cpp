#include "../../framework/native/json_line_driver.h"
#include "../../../cpp/core/memory_buffer/memory_buffer_core.h"
#include "../../../cpp/core/text_codec/text_codec_core.h"
#include "ofsn_memory_buffer.h"
#include "ofsn_text_codec.h"

#include <cstdint>
#include <iostream>
#include <string>
#include <string_view>

namespace jl = ofsl::test::jsonline;

namespace {

constexpr std::string_view kTextDecoderResource = "TextDecoderStream";

template <typename Invoke>
jl::BytesResult invokeStatefulTwoPhase(Invoke&& invoke) {
  std::uint64_t required = jl::kU64Sentinel;
  auto status = invoke(nullptr, 0, &required);
  if (status != OFSN_OK && status != OFSN_ERR_BUFFER_TOO_SMALL) {
    return {status, {}, required != jl::kU64Sentinel};
  }
  if (required == jl::kU64Sentinel) return {OFSN_ERR_INTERNAL, {}, true};
  if (required > static_cast<std::uint64_t>(std::numeric_limits<std::size_t>::max())) {
    return {OFSN_ERR_RESOURCE_EXHAUSTED, {}, false};
  }
  if (required > 0) {
    std::vector<std::uint8_t> undersized(static_cast<std::size_t>(required), 0xa5U);
    const auto sentinel = undersized;
    std::uint64_t observed = jl::kU64Sentinel;
    const auto undersizedStatus = invoke(undersized.data(), required - 1, &observed);
    if (undersizedStatus != OFSN_ERR_BUFFER_TOO_SMALL || observed != required || undersized != sentinel) {
      return {OFSN_ERR_INTERNAL, {}, true};
    }
  }
  std::vector<std::uint8_t> output(static_cast<std::size_t>(required == 0 ? 1 : required));
  std::uint64_t actual = jl::kU64Sentinel;
  status = invoke(output.data(), required, &actual);
  if (status == OFSN_ERR_BUFFER_TOO_SMALL) {
    if (actual > static_cast<std::uint64_t>(std::numeric_limits<std::size_t>::max())) {
      return {OFSN_ERR_RESOURCE_EXHAUSTED, {}, false};
    }
    output.resize(static_cast<std::size_t>(actual == 0 ? 1 : actual));
    status = invoke(output.data(), actual, &actual);
  }
  if (status != OFSN_OK) return {status, {}, false};
  if (actual > required && actual > output.size()) return {OFSN_ERR_INTERNAL, {}, true};
  output.resize(static_cast<std::size_t>(actual));
  return {OFSN_OK, std::move(output), false};
}

std::string dispatch(
    ofsl::memory_buffer::MemoryBufferCore& bufferCore,
    ofsl::text_codec::TextCodecCore& textCore,
    const jl::Request& request,
    jl::ResourceStore& resources) {
  if (request.method == "bytesCopy") {
    return jl::successBytes(bufferCore.bytesCopy(jl::asBytes(request.arg("input"))));
  }
  if (request.method == "bytesMove") {
    return jl::successBytes(bufferCore.bytesMove(jl::asBytes(request.arg("input"))));
  }
  if (request.method == "bytesFill") {
    return jl::successBytes(bufferCore.bytesFill(jl::asU64(request.arg("length")),
        static_cast<std::uint32_t>(jl::asU64(request.arg("value")))));
  }
  if (request.method == "bytesSecureZero") {
    return jl::successBytes(bufferCore.bytesSecureZero(jl::asU64(request.arg("length"))));
  }
  if (request.method == "bytesCompare") {
    const auto& left = jl::asBytes(request.arg("left"));
    const auto& right = jl::asBytes(request.arg("right"));
    return jl::successJson(jl::JsonValue::number(std::to_string(bufferCore.bytesCompare(left, right))));
  }
  if (request.method == "utf8Compare") {
    const auto& left = jl::asBytes(request.arg("left"));
    const auto& right = jl::asBytes(request.arg("right"));
    return jl::successJson(jl::JsonValue::number(std::to_string(textCore.utf8Compare(left, right))));
  }
  if (request.method == "bytesEqual") {
    return jl::successJson(jl::JsonValue::booleanValue(bufferCore.bytesEqual(
        jl::asBytes(request.arg("left")), jl::asBytes(request.arg("right")))));
  }
  if (request.method == "utf8IsAscii") {
    return jl::successJson(jl::JsonValue::booleanValue(textCore.utf8IsAscii(jl::asBytes(request.arg("input")))));
  }
  if (request.method == "bytesFind") {
    const auto result = bufferCore.bytesFind(jl::asBytes(request.arg("input")), jl::asBytes(request.arg("needle")),
        jl::asU64(request.arg("startOffset")));
    return jl::successJson(jl::object({
        {"found", jl::JsonValue::booleanValue(result.found)},
        {"offset", jl::JsonValue::u64(result.offset)},
    }));
  }
  if (request.method == "utf8GetCodePointCount") {
    return jl::successJson(jl::JsonValue::u64(textCore.utf8GetCodePointCount(jl::asBytes(request.arg("input")))));
  }
  if (request.method == "utf8DecodeNext") {
    const auto result = textCore.utf8DecodeNext(jl::asBytes(request.arg("input")), jl::asU64(request.arg("offset")));
    return jl::successJson(jl::object({{"packed", jl::JsonValue::u64(result.packed)}}));
  }
  if (request.method == "utf8EncodeCodePoint") {
    return jl::successBytes(textCore.utf8EncodeCodePoint(static_cast<std::uint32_t>(jl::asU64(request.arg("codePoint")))));
  }
  if (request.method == "encodingEncode") {
    return jl::successBytes(textCore.encodingEncode(jl::asI32(request.arg("encoding")), jl::asBytes(request.arg("input"))));
  }
  if (request.method == "encodingDecode") {
    return jl::successBytes(textCore.encodingDecode(jl::asI32(request.arg("encoding")), jl::asBytes(request.arg("input"))));
  }
  if (request.method == "stringNormalize") {
    const auto text = jl::asString(request.arg("text"));
    const auto form = jl::asI32(request.arg("form"));
    const auto result = jl::invokeTwoPhase([&](std::uint8_t* out, std::uint64_t cap, std::uint64_t* length) {
      return ofsl::text_codec::stringNormalize(
          text.empty() ? nullptr : text.data(), static_cast<std::uint64_t>(text.size()), form, out, cap, length);
    });
    if (result.status != OFSN_OK) {
      return jl::errorResponse("text_codec", result.status,
          result.contractFailure ? "text_codec stringNormalize two-phase contract failure" : std::string_view{});
    }
    return jl::successJson(jl::JsonValue::string(std::string(result.bytes.begin(), result.bytes.end())));
  }
  if (request.method == "stringConvertCase") {
    const auto text = jl::asString(request.arg("text"));
    const auto mode = jl::asI32(request.arg("mode"));
    const auto result = jl::invokeTwoPhase([&](std::uint8_t* out, std::uint64_t cap, std::uint64_t* length) {
      return ofsl::text_codec::stringConvertCase(
          text.empty() ? nullptr : text.data(), static_cast<std::uint64_t>(text.size()), mode, out, cap, length);
    });
    if (result.status != OFSN_OK) {
      return jl::errorResponse("text_codec", result.status,
          result.contractFailure ? "text_codec stringConvertCase two-phase contract failure" : std::string_view{});
    }
    return jl::successJson(jl::JsonValue::string(std::string(result.bytes.begin(), result.bytes.end())));
  }
  if (request.method == "stringTrim") {
    const auto text = jl::asString(request.arg("text"));
    const auto result = jl::invokeTwoPhase([&](std::uint8_t* out, std::uint64_t cap, std::uint64_t* length) {
      return ofsl::text_codec::stringTrim(
          text.empty() ? nullptr : text.data(), static_cast<std::uint64_t>(text.size()), out, cap, length);
    });
    if (result.status != OFSN_OK) {
      return jl::errorResponse("text_codec", result.status,
          result.contractFailure ? "text_codec stringTrim two-phase contract failure" : std::string_view{});
    }
    return jl::successJson(jl::JsonValue::string(std::string(result.bytes.begin(), result.bytes.end())));
  }
  if (request.method == "stringEqualsIgnoreCase") {
    const auto left = jl::asString(request.arg("left"));
    const auto right = jl::asString(request.arg("right"));
    std::int32_t value = 0;
    const auto status = ofsl::text_codec::stringEqualsIgnoreCase(
        left.empty() ? nullptr : left.data(), static_cast<std::uint64_t>(left.size()),
        right.empty() ? nullptr : right.data(), static_cast<std::uint64_t>(right.size()), &value);
    if (status != OFSN_OK) return jl::errorResponse("text_codec", status);
    return jl::successJson(jl::JsonValue::booleanValue(value != 0));
  }
  if (request.method == "stringCompareIgnoreCase") {
    const auto left = jl::asString(request.arg("left"));
    const auto right = jl::asString(request.arg("right"));
    std::int32_t value = 0;
    const auto status = ofsl::text_codec::stringCompareIgnoreCase(
        left.empty() ? nullptr : left.data(), static_cast<std::uint64_t>(left.size()),
        right.empty() ? nullptr : right.data(), static_cast<std::uint64_t>(right.size()), &value);
    if (status != OFSN_OK) return jl::errorResponse("text_codec", status);
    return jl::successJson(jl::JsonValue::number(std::to_string(value)));
  }
  if (request.method == "utf8HasCodePointProperty") {
    std::int32_t value = 0;
    const auto status = ofsl::text_codec::utf8HasCodePointProperty(
        jl::asU32(request.arg("codePoint")), jl::asI32(request.arg("property")), &value);
    if (status != OFSN_OK) return jl::errorResponse("text_codec", status);
    return jl::successJson(jl::JsonValue::booleanValue(value != 0));
  }
  if (request.method == "stringToCodePoints") {
    const auto text = jl::asString(request.arg("text"));
    const auto result = jl::invokeTwoPhase([&](std::uint8_t* out, std::uint64_t cap, std::uint64_t* length) {
      return ofsl::text_codec::stringToCodePoints(
          text.empty() ? nullptr : text.data(), static_cast<std::uint64_t>(text.size()), out, cap, length);
    });
    if (result.status != OFSN_OK) {
      return jl::errorResponse("text_codec", result.status,
          result.contractFailure ? "text_codec stringToCodePoints two-phase contract failure" : std::string_view{});
    }
    return jl::successJson(jl::parseJsonValue(std::string(result.bytes.begin(), result.bytes.end())));
  }
  if (request.method == "stringFromCodePoints") {
    const auto doc = jl::toCanonicalJson(request.arg("codePoints"));
    const auto result = jl::invokeTwoPhase([&](std::uint8_t* out, std::uint64_t cap, std::uint64_t* length) {
      return ofsl::text_codec::stringFromCodePoints(
          reinterpret_cast<const std::uint8_t*>(doc.data()), static_cast<std::uint64_t>(doc.size()), out, cap, length);
    });
    if (result.status != OFSN_OK) {
      return jl::errorResponse("text_codec", result.status,
          result.contractFailure ? "text_codec stringFromCodePoints two-phase contract failure" : std::string_view{});
    }
    return jl::successJson(jl::JsonValue::string(std::string(result.bytes.begin(), result.bytes.end())));
  }
  if (request.method == "textCodecDecode") {
    const auto label = jl::asString(request.arg("label"));
    const auto& input = jl::asBytes(request.arg("input"));
    const auto fatal = jl::asBool(request.arg("fatal")) ? 1 : 0;
    const auto ignoreBom = jl::asBool(request.arg("ignoreBom")) ? 1 : 0;
    const auto result = jl::invokeTwoPhase([&](std::uint8_t* out, std::uint64_t cap, std::uint64_t* length) {
      return ofsn_memory_text_codec_decode(
          label.empty() ? nullptr : label.data(), static_cast<std::uint64_t>(label.size()),
          input.empty() ? nullptr : input.data(), static_cast<std::uint64_t>(input.size()),
          fatal, ignoreBom, out, cap, length);
    });
    if (result.status != OFSN_OK) {
      return jl::errorResponse("text_codec", result.status,
          result.contractFailure ? "text_codec textCodecDecode two-phase contract failure" : std::string_view{});
    }
    return jl::successJson(jl::JsonValue::string(std::string(result.bytes.begin(), result.bytes.end())));
  }
  if (request.method == "textCodecEncode") {
    const auto label = jl::asString(request.arg("label"));
    const auto text = jl::asString(request.arg("text"));
    const auto fatal = jl::asBool(request.arg("fatal")) ? 1 : 0;
    const auto result = jl::invokeTwoPhase([&](std::uint8_t* out, std::uint64_t cap, std::uint64_t* length) {
      return ofsn_memory_text_codec_encode(
          label.empty() ? nullptr : label.data(), static_cast<std::uint64_t>(label.size()),
          text.empty() ? nullptr : text.data(), static_cast<std::uint64_t>(text.size()),
          fatal, out, cap, length);
    });
    if (result.status != OFSN_OK) {
      return jl::errorResponse("text_codec", result.status,
          result.contractFailure ? "text_codec textCodecEncode two-phase contract failure" : std::string_view{});
    }
    return jl::successBytes(result.bytes);
  }
  if (request.method == "textCodecResolveLabel") {
    const auto label = jl::asString(request.arg("label"));
    const auto result = jl::invokeTwoPhase([&](std::uint8_t* out, std::uint64_t cap, std::uint64_t* length) {
      return ofsn_memory_text_codec_label_resolve(
          label.empty() ? nullptr : label.data(), static_cast<std::uint64_t>(label.size()),
          out, cap, length);
    });
    if (result.status != OFSN_OK) {
      return jl::errorResponse("text_codec", result.status,
          result.contractFailure ? "text_codec textCodecResolveLabel two-phase contract failure" : std::string_view{});
    }
    return jl::successJson(jl::JsonValue::string(std::string(result.bytes.begin(), result.bytes.end())));
  }
  if (request.method == "textCodecListLabels") {
    const auto result = jl::invokeTwoPhase([&](std::uint8_t* out, std::uint64_t cap, std::uint64_t* length) {
      return ofsn_memory_text_codec_label_list(out, cap, length);
    });
    if (result.status != OFSN_OK) {
      return jl::errorResponse("text_codec", result.status,
          result.contractFailure ? "text_codec textCodecListLabels two-phase contract failure" : std::string_view{});
    }
    return jl::successJson(jl::parseJsonValue(std::string(result.bytes.begin(), result.bytes.end())));
  }
  if (request.method == "textDecoderCreate") {
    const auto label = jl::asString(request.arg("label"));
    const auto fatal = jl::asBool(request.arg("fatal")) ? 1 : 0;
    const auto ignoreBom = jl::asBool(request.arg("ignoreBom")) ? 1 : 0;
    ofsn_memory_text_decoder_stream_t* handle = nullptr;
    const auto status = ofsn_memory_text_decoder_stream_create(
        label.empty() ? nullptr : label.data(), static_cast<std::uint64_t>(label.size()),
        fatal, ignoreBom, &handle);
    if (status != OFSN_OK) {
      if (handle != nullptr) static_cast<void>(ofsn_memory_text_decoder_stream_destroy(handle));
      return jl::errorResponse("text_codec", status);
    }
    const auto token = resources.insert(handle, kTextDecoderResource, [](ofsn_memory_text_decoder_stream_t* raw) {
      return ofsn_memory_text_decoder_stream_destroy(raw);
    });
    return jl::successJson(jl::resourceEnvelope(token));
  }
  if (request.method == "textDecoderDestroy") {
    auto* decoder = resources.lookupOrNull<ofsn_memory_text_decoder_stream_t>(
        request.arg("decoder"), kTextDecoderResource);
    const auto status = ofsn_memory_text_decoder_stream_destroy(decoder);
    if (status != OFSN_OK) return jl::errorResponse("text_codec", status);
    resources.consume(request.arg("decoder"), kTextDecoderResource);
    return jl::successJson(jl::JsonValue::null());
  }
  if (request.method == "textDecoderDecodeChunk") {
    auto* decoder = resources.lookupOrNull<ofsn_memory_text_decoder_stream_t>(
        request.arg("decoder"), kTextDecoderResource);
    const auto& chunk = jl::asBytes(request.arg("chunk"));
    const auto result = invokeStatefulTwoPhase([&](std::uint8_t* out, std::uint64_t cap, std::uint64_t* length) {
      return ofsn_memory_text_decoder_stream_decode(
          decoder, chunk.empty() ? nullptr : chunk.data(), static_cast<std::uint64_t>(chunk.size()),
          out, cap, length);
    });
    if (result.status != OFSN_OK) {
      return jl::errorResponse("text_codec", result.status,
          result.contractFailure ? "text_codec textDecoderDecodeChunk two-phase contract failure" : std::string_view{});
    }
    return jl::successJson(jl::JsonValue::string(std::string(result.bytes.begin(), result.bytes.end())));
  }
  if (request.method == "textDecoderFlush") {
    auto* decoder = resources.lookupOrNull<ofsn_memory_text_decoder_stream_t>(
        request.arg("decoder"), kTextDecoderResource);
    const auto result = invokeStatefulTwoPhase([&](std::uint8_t* out, std::uint64_t cap, std::uint64_t* length) {
      return ofsn_memory_text_decoder_stream_flush(decoder, out, cap, length);
    });
    if (result.status != OFSN_OK) {
      return jl::errorResponse("text_codec", result.status,
          result.contractFailure ? "text_codec textDecoderFlush two-phase contract failure" : std::string_view{});
    }
    return jl::successJson(jl::JsonValue::string(std::string(result.bytes.begin(), result.bytes.end())));
  }
  return jl::errorResponse("memory_buffer", OFSN_ERR_INVALID_ARG, "unknown method");
}

int runMatrix() {
  ofsl::memory_buffer::MemoryBufferCore bufferCore;
  ofsl::text_codec::TextCodecCore textCore;
  jl::ResourceStore resources;
  std::string line;
  while (std::getline(std::cin, line)) {
    if (line.empty()) continue;
    try {
      jl::emitLine(dispatch(bufferCore, textCore, jl::parseRequest(line), resources));
    } catch (...) {
      jl::emitLine(jl::errorFromCurrentException("text_codec"));
    }
  }
  return 0;
}

}  // namespace

int main(int argc, char** argv) {
  if (argc >= 2 && std::string_view(argv[1]) == "--matrix") return runMatrix();
  return 2;
}
