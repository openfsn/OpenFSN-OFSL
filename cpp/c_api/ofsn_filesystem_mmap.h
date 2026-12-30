/* 由 OFSL Generator 自动生成的 filesystem_mmap 模块 C API 公开头；请勿手改，改契约请走 .ofsl.ts → IR → IDL。 */
/* Generated C API header for filesystem_mmap. */
#ifndef OFSN_FILESYSTEM_MMAP_H
#define OFSN_FILESYSTEM_MMAP_H

#include "ofsn_runtime.h"

#ifdef __cplusplus
extern "C" {
#endif


typedef struct ofsn_filesystem_mmap ofsn_filesystem_mmap_t;



#define OFSN_FILESYSTEM_MMAP_ERR_NOT_REGULAR_FILE (-54001)

#define OFSN_FILESYSTEM_MMAP_ERR_LIMIT_EXCEEDED (-54002)

#define OFSN_FILESYSTEM_MMAP_ERR_SIGBUS_FAULT (-54003)

#define OFSN_FILESYSTEM_MMAP_ERR_INVALID_OFFSET (-54004)

#define OFSN_FILESYSTEM_MMAP_ERR_IO_ERROR (-54005)



ofsn_status_t ofsn_filesystem_mmap_open(const ofsn_context_t* context, const char* path, uint64_t path_len, uint64_t max_bytes, ofsn_filesystem_mmap_t** out_handle);

ofsn_status_t ofsn_filesystem_mmap_length_get(const ofsn_context_t* context, ofsn_filesystem_mmap_t* mapping, uint64_t* out_value);

ofsn_status_t ofsn_filesystem_mmap_read(const ofsn_context_t* context, ofsn_filesystem_mmap_t* mapping, uint64_t offset, uint64_t length, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_filesystem_mmap_close(ofsn_filesystem_mmap_t* mapping);

ofsn_status_t ofsn_filesystem_mmap_owner_cleanup(void);



#ifdef __cplusplus
}
#endif

#endif /* OFSN_FILESYSTEM_MMAP_H */
