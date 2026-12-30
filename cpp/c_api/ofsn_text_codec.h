/* 由 OFSL Generator 自动生成的 text_codec 模块 C API 公开头；请勿手改，改契约请走 .ofsl.ts → IR → IDL。 */
/* Generated C API header for text_codec. */
#ifndef OFSN_TEXT_CODEC_H
#define OFSN_TEXT_CODEC_H

#include "ofsn_runtime.h"

#ifdef __cplusplus
extern "C" {
#endif


typedef struct ofsn_memory_text_decoder_stream ofsn_memory_text_decoder_stream_t;
typedef struct ofsn_memory_text_encoder_stream ofsn_memory_text_encoder_stream_t;


typedef int32_t ofsn_text_codec_case_conversion_mode_t;
#define OFSN_TEXT_CODEC_CASE_CONVERSION_MODE_LOWER (1)
#define OFSN_TEXT_CODEC_CASE_CONVERSION_MODE_UPPER (2)
#define OFSN_TEXT_CODEC_CASE_CONVERSION_MODE_CASE_FOLD (3)


typedef int32_t ofsn_text_codec_code_point_property_t;
#define OFSN_TEXT_CODEC_CODE_POINT_PROPERTY_WHITE_SPACE (1)
#define OFSN_TEXT_CODEC_CODE_POINT_PROPERTY_ID_START (2)
#define OFSN_TEXT_CODEC_CODE_POINT_PROPERTY_ID_CONTINUE (3)
#define OFSN_TEXT_CODEC_CODE_POINT_PROPERTY_CASED (4)
#define OFSN_TEXT_CODEC_CODE_POINT_PROPERTY_CASE_IGNORABLE (5)


typedef int32_t ofsn_text_codec_encoding_t;
#define OFSN_TEXT_CODEC_ENCODING_HEX_LOWERCASE (1)
#define OFSN_TEXT_CODEC_ENCODING_HEX_UPPERCASE (2)
#define OFSN_TEXT_CODEC_ENCODING_BASE64_STANDARD (3)
#define OFSN_TEXT_CODEC_ENCODING_BASE64_URL (4)


typedef int32_t ofsn_text_codec_unicode_normalization_form_t;
#define OFSN_TEXT_CODEC_UNICODE_NORMALIZATION_FORM_NFC (1)
#define OFSN_TEXT_CODEC_UNICODE_NORMALIZATION_FORM_NFD (2)
#define OFSN_TEXT_CODEC_UNICODE_NORMALIZATION_FORM_NFKC (3)
#define OFSN_TEXT_CODEC_UNICODE_NORMALIZATION_FORM_NFKD (4)


typedef int32_t ofsn_text_codec_utf8_t;
#define OFSN_TEXT_CODEC_UTF8_REJECT_NUL (1)





ofsn_status_t ofsn_memory_utf8_validate(const uint8_t* input, uint64_t input_len, uint32_t flags);

ofsn_status_t ofsn_memory_utf8_is_ascii(const uint8_t* input, uint64_t input_len, int32_t* out_value);

ofsn_status_t ofsn_memory_utf8_code_point_count_get(const uint8_t* input, uint64_t input_len, uint64_t* out_value);

ofsn_status_t ofsn_memory_utf8_decode(const uint8_t* input, uint64_t input_len, uint64_t offset, uint64_t* out_packed);

ofsn_status_t ofsn_memory_utf8_encode(uint32_t code_point, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_memory_utf8_compare(const uint8_t* left, uint64_t left_len, const uint8_t* right, uint64_t right_len, int32_t* out_value);

ofsn_status_t ofsn_memory_encoding_encode(ofsn_text_codec_encoding_t encoding, const uint8_t* input, uint64_t input_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_memory_encoding_decode(ofsn_text_codec_encoding_t encoding, const uint8_t* input, uint64_t input_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_string_unicode_normalize(const char* text, uint64_t text_len, ofsn_text_codec_unicode_normalization_form_t form, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_string_case_convert(const char* text, uint64_t text_len, ofsn_text_codec_case_conversion_mode_t mode, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_string_whitespace_trim(const char* text, uint64_t text_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_string_case_insensitive_equal(const char* left, uint64_t left_len, const char* right, uint64_t right_len, int32_t* out_value);

ofsn_status_t ofsn_string_case_insensitive_compare(const char* left, uint64_t left_len, const char* right, uint64_t right_len, int32_t* out_value);

ofsn_status_t ofsn_unicode_code_point_property_query(uint32_t code_point, ofsn_text_codec_code_point_property_t property, int32_t* out_value);

ofsn_status_t ofsn_string_code_points_decode(const char* text, uint64_t text_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_string_code_points_encode(const uint8_t* code_points, uint64_t code_points_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_memory_text_codec_decode(const char* label, uint64_t label_len, const uint8_t* input, uint64_t input_len, int32_t fatal, int32_t ignore_bom, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_memory_text_codec_encode(const char* label, uint64_t label_len, const char* text, uint64_t text_len, int32_t fatal, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_memory_text_codec_label_resolve(const char* label, uint64_t label_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_memory_text_codec_label_list(uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_memory_text_decoder_stream_create(const char* label, uint64_t label_len, int32_t fatal, int32_t ignore_bom, ofsn_memory_text_decoder_stream_t** out_handle);

ofsn_status_t ofsn_memory_text_decoder_stream_destroy(ofsn_memory_text_decoder_stream_t* decoder);

ofsn_status_t ofsn_memory_text_decoder_stream_decode(ofsn_memory_text_decoder_stream_t* decoder, const uint8_t* chunk, uint64_t chunk_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_memory_text_decoder_stream_flush(ofsn_memory_text_decoder_stream_t* decoder, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_text_codec_owner_cleanup(void);

ofsn_status_t ofsn_text_base32_encode(const uint8_t* input, uint64_t input_len, int32_t use_hex_alphabet, int32_t pad, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_text_base32_decode(const char* encoded, uint64_t encoded_len, int32_t use_hex_alphabet, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_text_percent_encode(const char* input, uint64_t input_len, int32_t component_mode, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_text_percent_decode(const char* encoded, uint64_t encoded_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_memory_text_decoder_stream_bounded_create(const char* label, uint64_t label_len, int32_t fatal, int32_t ignore_bom, uint64_t max_buffered_bytes, const uint8_t* cancel_id, uint64_t cancel_id_len, ofsn_memory_text_decoder_stream_t** out_handle);

ofsn_status_t ofsn_memory_text_encoder_stream_create(const char* label, uint64_t label_len, int32_t fatal, uint64_t max_buffered_bytes, const uint8_t* cancel_id, uint64_t cancel_id_len, ofsn_memory_text_encoder_stream_t** out_handle);

ofsn_status_t ofsn_memory_text_encoder_stream_encode(ofsn_memory_text_encoder_stream_t* encoder, const char* text_chunk, uint64_t text_chunk_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_memory_text_encoder_stream_flush(ofsn_memory_text_encoder_stream_t* encoder, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_memory_text_encoder_stream_destroy(ofsn_memory_text_encoder_stream_t* encoder);



#ifdef __cplusplus
}
#endif

#endif /* OFSN_TEXT_CODEC_H */
