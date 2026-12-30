/* 由 OFSL Generator 自动生成的 compression 模块 C API 公开头；请勿手改，改契约请走 .ofsl.ts → IR → IDL。 */
/* Generated C API header for compression. */
#ifndef OFSN_COMPRESSION_H
#define OFSN_COMPRESSION_H

#include "ofsn_runtime.h"

#ifdef __cplusplus
extern "C" {
#endif


typedef struct ofsn_zlib_stream ofsn_zlib_stream_t;


typedef int32_t ofsn_compression_zlib_mode_t;
#define OFSN_COMPRESSION_ZLIB_MODE_GZIP_COMPRESS (1)
#define OFSN_COMPRESSION_ZLIB_MODE_GZIP_DECOMPRESS (2)
#define OFSN_COMPRESSION_ZLIB_MODE_DEFLATE_COMPRESS (3)
#define OFSN_COMPRESSION_ZLIB_MODE_DEFLATE_DECOMPRESS (4)
#define OFSN_COMPRESSION_ZLIB_MODE_ZLIB_COMPRESS (5)
#define OFSN_COMPRESSION_ZLIB_MODE_ZLIB_DECOMPRESS (6)



#define OFSN_COMPRESSION_ERR_INVALID_DATA (-24001)

#define OFSN_COMPRESSION_ERR_OUTPUT_LIMIT_EXCEEDED (-24002)

#define OFSN_COMPRESSION_ERR_INVALID_STATE (-24003)



ofsn_status_t ofsn_compression_owner_cleanup(void);

ofsn_status_t ofsn_compression_gzip_encode(const uint8_t* input, uint64_t input_len, int32_t level, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_compression_gzip_decode(const uint8_t* input, uint64_t input_len, uint64_t max_output_bytes, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_compression_deflate_encode(const uint8_t* input, uint64_t input_len, int32_t level, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_compression_deflate_decode(const uint8_t* input, uint64_t input_len, uint64_t max_output_bytes, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_zlib_stream_create(ofsn_compression_zlib_mode_t mode, int32_t level, uint64_t max_output_bytes, ofsn_zlib_stream_t** out_handle);

ofsn_status_t ofsn_zlib_stream_write(ofsn_zlib_stream_t* stream, const uint8_t* chunk, uint64_t chunk_len);

ofsn_status_t ofsn_zlib_stream_flush(ofsn_zlib_stream_t* stream);

ofsn_status_t ofsn_zlib_stream_read(ofsn_zlib_stream_t* stream, uint64_t max_output_bytes, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_zlib_stream_complete(ofsn_zlib_stream_t* stream);

ofsn_status_t ofsn_zlib_stream_reset(ofsn_zlib_stream_t* stream);

ofsn_status_t ofsn_zlib_stream_destroy(ofsn_zlib_stream_t* stream);

ofsn_status_t ofsn_compression_zlib_encode(const uint8_t* input, uint64_t input_len, int32_t level, const uint8_t* dictionary, uint64_t dictionary_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_compression_zlib_decode(const uint8_t* input, uint64_t input_len, uint64_t max_output_bytes, const uint8_t* dictionary, uint64_t dictionary_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_zlib_stream_bounded_create(ofsn_compression_zlib_mode_t mode, int32_t level, uint64_t max_buffered_bytes, uint64_t max_output_bytes, const uint8_t* cancel_id, uint64_t cancel_id_len, ofsn_zlib_stream_t** out_handle);

ofsn_status_t ofsn_zlib_stream_cancel(ofsn_zlib_stream_t* stream, const uint8_t* cancel_id, uint64_t cancel_id_len);



#ifdef __cplusplus
}
#endif

#endif /* OFSN_COMPRESSION_H */
