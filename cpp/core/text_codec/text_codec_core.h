// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2c-ofstd-db-compression-split
#ifndef OPENFSN_OFSL_CPP_CORE_TEXT_CODEC_TEXT_CODEC_CORE_H_
#define OPENFSN_OFSL_CPP_CORE_TEXT_CODEC_TEXT_CODEC_CORE_H_

#include <cstdint>
#include <vector>

namespace ofsl::text_codec {

struct Utf8DecodedResult final {
  std::uint64_t packed;
};

class TextCodecCore final {
public:
  void utf8Validate(const std::vector<std::uint8_t>& input, std::uint32_t flags) const;
  bool utf8IsAscii(const std::vector<std::uint8_t>& input) const;
  std::uint64_t utf8GetCodePointCount(const std::vector<std::uint8_t>& input) const;
  Utf8DecodedResult utf8DecodeNext(const std::vector<std::uint8_t>& input, std::uint64_t offset) const;
  std::vector<std::uint8_t> utf8EncodeCodePoint(std::uint32_t codePoint) const;
  std::int32_t utf8Compare(const std::vector<std::uint8_t>& left,
                           const std::vector<std::uint8_t>& right) const;

  std::vector<std::uint8_t> encodingEncode(std::int32_t encoding,
                                           const std::vector<std::uint8_t>& input) const;
  std::vector<std::uint8_t> encodingDecode(std::int32_t encoding,
                                           const std::vector<std::uint8_t>& input) const;
};

std::int32_t utf8Validate(
    const std::uint8_t* input, std::uint64_t inputLength, std::uint32_t flags) noexcept;
std::int32_t utf8IsAscii(
    const std::uint8_t* input, std::uint64_t inputLength, std::int32_t* value) noexcept;
std::int32_t utf8GetCodePointCount(
    const std::uint8_t* input, std::uint64_t inputLength, std::uint64_t* value) noexcept;
std::int32_t utf8DecodeNext(
    const std::uint8_t* input, std::uint64_t inputLength,
    std::uint64_t offset, std::uint64_t* packed) noexcept;
std::int32_t utf8EncodeCodePoint(
    std::uint32_t codePoint,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;
std::int32_t utf8Compare(
    const std::uint8_t* left, std::uint64_t leftLength,
    const std::uint8_t* right, std::uint64_t rightLength,
    std::int32_t* value) noexcept;
std::int32_t encodingEncode(
    std::int32_t encoding, const std::uint8_t* input, std::uint64_t inputLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;
std::int32_t encodingDecode(
    std::int32_t encoding, const std::uint8_t* input, std::uint64_t inputLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;

// Unicode 字符串操作（由 Layer 0 ofsl_libunicode 支撑）。
std::int32_t stringNormalize(
    const char* text, std::uint64_t textLength, std::int32_t form,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;
std::int32_t stringConvertCase(
    const char* text, std::uint64_t textLength, std::int32_t mode,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;
std::int32_t stringTrim(
    const char* text, std::uint64_t textLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;
std::int32_t stringEqualsIgnoreCase(
    const char* left, std::uint64_t leftLength,
    const char* right, std::uint64_t rightLength, std::int32_t* value) noexcept;
std::int32_t stringCompareIgnoreCase(
    const char* left, std::uint64_t leftLength,
    const char* right, std::uint64_t rightLength, std::int32_t* value) noexcept;
std::int32_t utf8HasCodePointProperty(
    std::uint32_t codePoint, std::int32_t property, std::int32_t* value) noexcept;
std::int32_t stringToCodePoints(
    const char* text, std::uint64_t textLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;
std::int32_t stringFromCodePoints(
    const std::uint8_t* codePoints, std::uint64_t codePointsLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;

void textDecoderCleanupAll() noexcept;
std::int32_t ownerCleanup() noexcept;

}  // namespace ofsl::text_codec

struct ofsn_memory_text_decoder_stream;

namespace ofsl::text_codec {

// TextCodec 与流式解码器（由 Layer 0 ofsl_lexbor_encoding 支撑）。
std::int32_t textCodecDecode(
    const char* label, std::uint64_t labelLength,
    const std::uint8_t* input, std::uint64_t inputLength,
    std::int32_t fatal, std::int32_t ignoreBom,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;
std::int32_t textCodecEncode(
    const char* label, std::uint64_t labelLength,
    const char* text, std::uint64_t textLength,
    std::int32_t fatal,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;
std::int32_t textCodecResolveLabel(
    const char* label, std::uint64_t labelLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;
std::int32_t textCodecListLabels(
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;
std::int32_t textDecoderCreate(
    const char* label, std::uint64_t labelLength,
    std::int32_t fatal, std::int32_t ignoreBom,
    ofsn_memory_text_decoder_stream** outHandle) noexcept;
std::int32_t textDecoderDestroy(ofsn_memory_text_decoder_stream* decoder) noexcept;
std::int32_t textDecoderDecodeChunk(
    ofsn_memory_text_decoder_stream* decoder,
    const std::uint8_t* chunk, std::uint64_t chunkLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;
std::int32_t textDecoderFlush(
    ofsn_memory_text_decoder_stream* decoder,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;

// RFC 4648 Base32 / Base32hex 与 RFC 3986 Percent-Encoding 增量核心入口。
std::int32_t base32Encode(
    const std::uint8_t* input, std::uint64_t inputLength,
    std::int32_t useHexAlphabet, std::int32_t pad,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;
std::int32_t base32Decode(
    const char* encoded, std::uint64_t encodedLength,
    std::int32_t useHexAlphabet,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;
std::int32_t percentEncode(
    const char* input, std::uint64_t inputLength,
    std::int32_t componentMode,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;
std::int32_t percentDecode(
    const char* encoded, std::uint64_t encodedLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;

// RFC-0054 有界背压与协作取消的 TextDecoderStream / TextEncoderStream 核心入口。
std::int32_t decoderStreamCreateBounded(
    const char* label, std::uint64_t label_len,
    std::int32_t fatal, std::int32_t ignore_bom,
    std::uint64_t max_buffered_bytes,
    const std::uint8_t* cancel_id, std::uint64_t cancel_id_len,
    ofsn_memory_text_decoder_stream** out_handle) noexcept;

void textEncoderCleanupAll() noexcept;

}  // namespace ofsl::text_codec

#include <atomic>

struct ofsn_memory_text_encoder_stream;

namespace ofsl::text_codec {

// 注册与触发 TextEncoderStream 全量回收钩子，避免仅编 UTF-8 基础核心的目标产生未解析链接依赖。
inline std::atomic<void (*)() noexcept>& textEncoderCleanupHookSlot() noexcept {
  static std::atomic<void (*)() noexcept> slot{nullptr};
  return slot;
}

inline void registerTextEncoderCleanupHook(void (*const fn)() noexcept) noexcept {
  textEncoderCleanupHookSlot().store(fn, std::memory_order_release);
}

inline void invokeTextEncoderCleanupAll() noexcept {
  if (auto* const fn = textEncoderCleanupHookSlot().load(std::memory_order_acquire); fn != nullptr) {
    fn();
  }
}

std::int32_t encoderStreamCreate(
    const char* label, std::uint64_t label_len,
    std::int32_t fatal, std::uint64_t max_buffered_bytes,
    const std::uint8_t* cancel_id, std::uint64_t cancel_id_len,
    ofsn_memory_text_encoder_stream** out_handle) noexcept;
std::int32_t encoderStreamEncodeChunk(
    ofsn_memory_text_encoder_stream* encoder,
    const char* text_chunk, std::uint64_t text_chunk_len,
    std::uint8_t* out_buf, std::uint64_t out_cap, std::uint64_t* out_len) noexcept;
std::int32_t encoderStreamFlush(
    ofsn_memory_text_encoder_stream* encoder,
    std::uint8_t* out_buf, std::uint64_t out_cap, std::uint64_t* out_len) noexcept;
std::int32_t encoderStreamDestroy(ofsn_memory_text_encoder_stream* encoder) noexcept;

}  // namespace ofsl::text_codec

#endif
