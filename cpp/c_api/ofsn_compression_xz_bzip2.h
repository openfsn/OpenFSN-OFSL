/* 由 OFSL Generator 自动生成的 compression_xz_bzip2 模块 C API 公开头；请勿手改，改契约请走 .ofsl.ts → IR → IDL。 */
/* Generated C API header for compression_xz_bzip2. */
#ifndef OFSN_COMPRESSION_XZ_BZIP2_H
#define OFSN_COMPRESSION_XZ_BZIP2_H

#include "ofsn_runtime.h"

#ifdef __cplusplus
extern "C" {
#endif


typedef struct ofsn_codec_stream ofsn_codec_stream_t;


typedef int32_t ofsn_compression_xz_bzip2_codec_stream_algorithm_t;
#define OFSN_COMPRESSION_XZ_BZIP2_CODEC_STREAM_ALGORITHM_BZIP2 (1)
#define OFSN_COMPRESSION_XZ_BZIP2_CODEC_STREAM_ALGORITHM_XZ (2)
#define OFSN_COMPRESSION_XZ_BZIP2_CODEC_STREAM_ALGORITHM_BROTLI (3)
#define OFSN_COMPRESSION_XZ_BZIP2_CODEC_STREAM_ALGORITHM_ZSTD (4)


typedef int32_t ofsn_compression_xz_bzip2_codec_stream_mode_t;
#define OFSN_COMPRESSION_XZ_BZIP2_CODEC_STREAM_MODE_COMPRESS (1)
#define OFSN_COMPRESSION_XZ_BZIP2_CODEC_STREAM_MODE_DECOMPRESS (2)



#define OFSN_COMPRESSION_XZ_BZIP2_ERR_INVALID_DATA (-43001)

#define OFSN_COMPRESSION_XZ_BZIP2_ERR_OUTPUT_LIMIT_EXCEEDED (-43002)

#define OFSN_COMPRESSION_XZ_BZIP2_ERR_INVALID_STATE (-43003)



ofsn_status_t ofsn_compression_bzip2_encode(const uint8_t* input, uint64_t input_len, int32_t block_size100k, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_compression_bzip2_decode(const uint8_t* input, uint64_t input_len, uint64_t max_output_bytes, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_compression_xz_encode(const uint8_t* input, uint64_t input_len, uint32_t preset, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_compression_xz_decode(const uint8_t* input, uint64_t input_len, uint64_t max_output_bytes, uint64_t mem_limit_bytes, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_compression_brotli_encode(const uint8_t* input, uint64_t input_len, int32_t quality, int32_t lgwin, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_compression_brotli_decode(const uint8_t* input, uint64_t input_len, uint64_t max_output_bytes, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_compression_zstd_encode(const uint8_t* input, uint64_t input_len, int32_t level, const uint8_t* dictionary, uint64_t dictionary_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_compression_zstd_decode(const uint8_t* input, uint64_t input_len, uint64_t max_output_bytes, const uint8_t* dictionary, uint64_t dictionary_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_codec_stream_open(ofsn_compression_xz_bzip2_codec_stream_algorithm_t algorithm, ofsn_compression_xz_bzip2_codec_stream_mode_t mode, int32_t level, uint64_t max_buffered_bytes, uint64_t max_output_bytes, const uint8_t* cancel_id, uint64_t cancel_id_len, ofsn_codec_stream_t** out_handle);

ofsn_status_t ofsn_codec_stream_write(ofsn_codec_stream_t* stream, const uint8_t* chunk, uint64_t chunk_len, uint64_t* out_value);

ofsn_status_t ofsn_codec_stream_read(ofsn_codec_stream_t* stream, uint64_t max_chunk_bytes, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_codec_stream_complete(ofsn_codec_stream_t* stream, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_codec_stream_close(ofsn_codec_stream_t* stream);

ofsn_status_t ofsn_compression_xz_bzip2_owner_cleanup(void);



#ifdef __cplusplus
}
#endif

#endif /* OFSN_COMPRESSION_XZ_BZIP2_H */
