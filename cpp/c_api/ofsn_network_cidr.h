/* 由 OFSL Generator 自动生成的 network_cidr 模块 C API 公开头；请勿手改，改契约请走 .ofsl.ts → IR → IDL。 */
/* Generated C API header for network_cidr. */
#ifndef OFSN_NETWORK_CIDR_H
#define OFSN_NETWORK_CIDR_H

#include "ofsn_runtime.h"

#ifdef __cplusplus
extern "C" {
#endif





#define OFSN_NETWORK_CIDR_ERR_INVALID_ARG (-3001)

#define OFSN_NETWORK_CIDR_ERR_INTERNAL (-3002)



ofsn_status_t ofsn_network_cidr_parse(const char* cidr_text, uint64_t cidr_text_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_network_cidr_address_query(const char* cidr_text, uint64_t cidr_text_len, const char* ip_address, uint64_t ip_address_len, int32_t* out_value);

ofsn_status_t ofsn_network_cidr_overlap_query(const char* left_cidr, uint64_t left_cidr_len, const char* right_cidr, uint64_t right_cidr_len, int32_t* out_value);

ofsn_status_t ofsn_network_cidr_block_list_validate(const uint8_t* rules, uint64_t rules_len, const char* ip_address, uint64_t ip_address_len, int32_t* out_value);



#ifdef __cplusplus
}
#endif

#endif /* OFSN_NETWORK_CIDR_H */
