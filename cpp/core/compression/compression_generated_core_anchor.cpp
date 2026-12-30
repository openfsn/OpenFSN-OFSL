// @aiep ofsl-compression-plan-0001-v2-12-zlib-module#feature/compression-core-and-vectors
// WHY：该锚点适配器只桥接唯一 compression Core 实现，不承载第二套压缩语义。
#include "compression_core.h"

#include <cstdint>

namespace ofsl::compression {

ofsn_status_t zlibOwnerCleanup() noexcept {
  return zlibOwnerCleanupCore();
}

ofsn_status_t gzipEncode(
    const std::uint8_t* input,
    std::uint64_t input_len,
    std::int32_t level,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  return gzipEncodeCore(input, input_len, level, out_buf, out_cap, out_len);
}

ofsn_status_t gzipDecode(
    const std::uint8_t* input,
    std::uint64_t input_len,
    std::uint64_t max_output_bytes,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  return gzipDecodeCore(input, input_len, max_output_bytes, out_buf, out_cap, out_len);
}

ofsn_status_t deflateEncode(
    const std::uint8_t* input,
    std::uint64_t input_len,
    std::int32_t level,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  return deflateEncodeCore(input, input_len, level, out_buf, out_cap, out_len);
}

ofsn_status_t deflateDecode(
    const std::uint8_t* input,
    std::uint64_t input_len,
    std::uint64_t max_output_bytes,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  return deflateDecodeCore(input, input_len, max_output_bytes, out_buf, out_cap, out_len);
}

ofsn_status_t zlibStreamCreate(
    ofsn_compression_zlib_mode_t mode,
    std::int32_t level,
    std::uint64_t max_output_bytes,
    ofsn_zlib_stream_t** out_handle) noexcept {
  return zlibStreamCreateCore(mode, level, max_output_bytes, out_handle);
}

ofsn_status_t zlibStreamWrite(
    ofsn_zlib_stream_t* stream,
    const std::uint8_t* chunk,
    std::uint64_t chunk_len) noexcept {
  return zlibStreamWriteCore(stream, chunk, chunk_len);
}

ofsn_status_t zlibStreamFlush(ofsn_zlib_stream_t* stream) noexcept {
  return zlibStreamFlushCore(stream);
}

ofsn_status_t zlibStreamRead(
    ofsn_zlib_stream_t* stream,
    std::uint64_t max_output_bytes,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  return zlibStreamReadCore(stream, max_output_bytes, out_buf, out_cap, out_len);
}

ofsn_status_t zlibStreamComplete(ofsn_zlib_stream_t* stream) noexcept {
  return zlibStreamCompleteCore(stream);
}

ofsn_status_t zlibStreamReset(ofsn_zlib_stream_t* stream) noexcept {
  return zlibStreamResetCore(stream);
}

ofsn_status_t zlibStreamDestroy(ofsn_zlib_stream_t* stream) noexcept {
  return zlibStreamDestroyCore(stream);
}

ofsn_status_t zlibEncode(
    const std::uint8_t* input,
    std::uint64_t input_len,
    std::int32_t level,
    const std::uint8_t* dictionary,
    std::uint64_t dictionary_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  return zlibEncodeCore(input, input_len, level, dictionary, dictionary_len, out_buf, out_cap, out_len);
}

ofsn_status_t zlibDecode(
    const std::uint8_t* input,
    std::uint64_t input_len,
    std::uint64_t max_output_bytes,
    const std::uint8_t* dictionary,
    std::uint64_t dictionary_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  return zlibDecodeCore(input, input_len, max_output_bytes, dictionary, dictionary_len, out_buf, out_cap, out_len);
}

ofsn_status_t zlibStreamCreateBounded(
    ofsn_compression_zlib_mode_t mode,
    std::int32_t level,
    std::uint64_t max_buffered_bytes,
    std::uint64_t max_output_bytes,
    const std::uint8_t* cancel_id,
    std::uint64_t cancel_id_len,
    ofsn_zlib_stream_t** out_handle) noexcept {
  return zlibStreamCreateBoundedCore(
      mode, level, max_buffered_bytes, max_output_bytes, cancel_id, cancel_id_len, out_handle);
}

ofsn_status_t zlibStreamCancel(
    ofsn_zlib_stream_t* stream,
    const std::uint8_t* cancel_id,
    std::uint64_t cancel_id_len) noexcept {
  return zlibStreamCancelCore(stream, cancel_id, cancel_id_len);
}

}  // namespace ofsl::compression
