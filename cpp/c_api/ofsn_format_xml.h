/* 由 OFSL Generator 自动生成的 format_xml 模块 C API 公开头；请勿手改，改契约请走 .ofsl.ts → IR → IDL。 */
/* Generated C API header for format_xml. */
#ifndef OFSN_FORMAT_XML_H
#define OFSN_FORMAT_XML_H

#include "ofsn_runtime.h"

#ifdef __cplusplus
extern "C" {
#endif





#define OFSN_FORMAT_XML_ERR_XML_DTD_FORBIDDEN (-57001)

#define OFSN_FORMAT_XML_ERR_XML_DEPTH_EXCEEDED (-57002)

#define OFSN_FORMAT_XML_ERR_XML_NODE_LIMIT_EXCEEDED (-57003)

#define OFSN_FORMAT_XML_ERR_XML_SYNTAX_ERROR (-57004)

#define OFSN_FORMAT_XML_ERR_XML_INVALID_OPTIONS (-57005)



ofsn_status_t ofsn_format_xml_parse(const char* input, uint64_t input_len, const uint8_t* options, uint64_t options_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_format_xml_format(const char* document_json, uint64_t document_json_len, const uint8_t* options, uint64_t options_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_format_xml_validate(const char* input, uint64_t input_len, const uint8_t* options, uint64_t options_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_format_xml_text_query(const char* input, uint64_t input_len, const char* element_path, uint64_t element_path_len, const uint8_t* options, uint64_t options_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);



#ifdef __cplusplus
}
#endif

#endif /* OFSN_FORMAT_XML_H */
