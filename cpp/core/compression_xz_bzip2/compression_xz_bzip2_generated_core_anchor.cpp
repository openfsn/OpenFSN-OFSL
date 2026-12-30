// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2c-ofstd-db-compression-split
// WHY：该锚点适配器只桥接唯一 compression_xz_bzip2 Core 实现，不承载第二套压缩语义。
#include "compression_xz_bzip2_core.h"

#include <cstdint>

namespace ofsl::compression_xz_bzip2 {

ofsn_status_t bzip2Encode(
    const std::uint8_t* input, std::uint64_t input_len, std::int32_t block_size100k,
    std::uint8_t* out_buf, std::uint64_t out_cap, std::uint64_t* out_len) noexcept {
  return bzip2EncodeCore(input, input_len, block_size100k, out_buf, out_cap, out_len);
}

ofsn_status_t bzip2Decode(
    const std::uint8_t* input, std::uint64_t input_len, std::uint64_t max_output_bytes,
    std::uint8_t* out_buf, std::uint64_t out_cap, std::uint64_t* out_len) noexcept {
  return bzip2DecodeCore(input, input_len, max_output_bytes, out_buf, out_cap, out_len);
}

ofsn_status_t xzEncode(
    const std::uint8_t* input, std::uint64_t input_len, std::uint32_t preset,
    std::uint8_t* out_buf, std::uint64_t out_cap, std::uint64_t* out_len) noexcept {
  return xzEncodeCore(input, input_len, preset, out_buf, out_cap, out_len);
}

ofsn_status_t xzDecode(
    const std::uint8_t* input, std::uint64_t input_len, std::uint64_t max_output_bytes,
    std::uint64_t mem_limit_bytes, std::uint8_t* out_buf, std::uint64_t out_cap, std::uint64_t* out_len) noexcept {
  return xzDecodeCore(input, input_len, max_output_bytes, mem_limit_bytes, out_buf, out_cap, out_len);
}

ofsn_status_t brotliEncode(
    const std::uint8_t* input, std::uint64_t input_len, std::int32_t quality, std::int32_t lgwin,
    std::uint8_t* out_buf, std::uint64_t out_cap, std::uint64_t* out_len) noexcept {
  return brotliEncodeCore(input, input_len, quality, lgwin, out_buf, out_cap, out_len);
}

ofsn_status_t brotliDecode(
    const std::uint8_t* input, std::uint64_t input_len, std::uint64_t max_output_bytes,
    std::uint8_t* out_buf, std::uint64_t out_cap, std::uint64_t* out_len) noexcept {
  return brotliDecodeCore(input, input_len, max_output_bytes, out_buf, out_cap, out_len);
}

ofsn_status_t zstdEncode(
    const std::uint8_t* input, std::uint64_t input_len, std::int32_t level,
    const std::uint8_t* dictionary, std::uint64_t dictionary_len,
    std::uint8_t* out_buf, std::uint64_t out_cap, std::uint64_t* out_len) noexcept {
  return zstdEncodeCore(input, input_len, level, dictionary, dictionary_len, out_buf, out_cap, out_len);
}

ofsn_status_t zstdDecode(
    const std::uint8_t* input, std::uint64_t input_len, std::uint64_t max_output_bytes,
    const std::uint8_t* dictionary, std::uint64_t dictionary_len,
    std::uint8_t* out_buf, std::uint64_t out_cap, std::uint64_t* out_len) noexcept {
  return zstdDecodeCore(input, input_len, max_output_bytes, dictionary, dictionary_len, out_buf, out_cap, out_len);
}

ofsn_status_t codecStreamOpen(
    ofsn_compression_xz_bzip2_codec_stream_algorithm_t algorithm,
    ofsn_compression_xz_bzip2_codec_stream_mode_t mode,
    std::int32_t level,
    std::uint64_t max_buffered_bytes,
    std::uint64_t max_output_bytes,
    const std::uint8_t* cancel_id,
    std::uint64_t cancel_id_len,
    ofsn_codec_stream_t** out_handle) noexcept {
  return codecStreamOpenCore(
      algorithm, mode, level, max_buffered_bytes, max_output_bytes, cancel_id, cancel_id_len, out_handle);
}

ofsn_status_t codecStreamWrite(
    ofsn_codec_stream_t* stream,
    const std::uint8_t* chunk,
    std::uint64_t chunk_len,
    std::uint64_t* out_value) noexcept {
  return codecStreamWriteCore(stream, chunk, chunk_len, out_value);
}

ofsn_status_t codecStreamRead(
    ofsn_codec_stream_t* stream,
    std::uint64_t max_chunk_bytes,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  return codecStreamReadCore(stream, max_chunk_bytes, out_buf, out_cap, out_len);
}

ofsn_status_t codecStreamFinish(
    ofsn_codec_stream_t* stream,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  return codecStreamFinishCore(stream, out_buf, out_cap, out_len);
}

ofsn_status_t codecStreamClose(ofsn_codec_stream_t* stream) noexcept {
  return codecStreamCloseCore(stream);
}

ofsn_status_t codecStreamOwnerCleanup() noexcept {
  return codecStreamOwnerCleanupCore();
}

}  // namespace ofsl::compression_xz_bzip2
