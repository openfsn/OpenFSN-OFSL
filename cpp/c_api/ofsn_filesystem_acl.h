/* 由 OFSL Generator 自动生成的 filesystem_acl 模块 C API 公开头；请勿手改，改契约请走 .ofsl.ts → IR → IDL。 */
/* Generated C API header for filesystem_acl. */
#ifndef OFSN_FILESYSTEM_ACL_H
#define OFSN_FILESYSTEM_ACL_H

#include "ofsn_runtime.h"

#ifdef __cplusplus
extern "C" {
#endif





#define OFSN_FILESYSTEM_ACL_ERR_NOT_FOUND (-37001)

#define OFSN_FILESYSTEM_ACL_ERR_ALREADY_EXISTS (-37002)

#define OFSN_FILESYSTEM_ACL_ERR_ACCESS_DENIED (-37003)

#define OFSN_FILESYSTEM_ACL_ERR_PRIVATE_ACCESS_DENIED (-37004)

#define OFSN_FILESYSTEM_ACL_ERR_IO_FAILED (-37008)



ofsn_status_t ofsn_temp_file_create(const ofsn_context_t* context, const uint8_t* owner, uint64_t owner_len, const uint8_t* request, uint64_t request_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_private_file_create(const ofsn_context_t* context, const uint8_t* owner, uint64_t owner_len, const uint8_t* request, uint64_t request_len, const uint8_t* data, uint64_t data_len);

ofsn_status_t ofsn_private_path_verify(const ofsn_context_t* context, const uint8_t* owner, uint64_t owner_len, const uint8_t* request, uint64_t request_len);



#ifdef __cplusplus
}
#endif

#endif /* OFSN_FILESYSTEM_ACL_H */
