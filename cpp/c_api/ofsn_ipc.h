/* 由 OFSL Generator 自动生成的 ipc 模块 C API 公开头；请勿手改，改契约请走 .ofsl.ts → IR → IDL。 */
/* Generated C API header for ipc. */
#ifndef OFSN_IPC_H
#define OFSN_IPC_H

#include "ofsn_runtime.h"

#ifdef __cplusplus
extern "C" {
#endif


typedef struct ofsn_ipc_connection ofsn_ipc_connection_t;
typedef struct ofsn_ipc_server ofsn_ipc_server_t;
typedef struct ofsn_ipc_shm ofsn_ipc_shm_t;



#define OFSN_IPC_ERR_NAME_INVALID (-49001)

#define OFSN_IPC_ERR_ENDPOINT_EXISTS (-49002)

#define OFSN_IPC_ERR_PEER_AUTH_FAILED (-49003)

#define OFSN_IPC_ERR_LIMIT_EXCEEDED (-49004)

#define OFSN_IPC_ERR_IO_ERROR (-49005)

#define OFSN_IPC_ERR_TIMEOUT (-49006)



ofsn_status_t ofsn_ipc_server_listen(const ofsn_context_t* context, const char* endpoint_name, uint64_t endpoint_name_len, ofsn_ipc_server_t** out_handle);

ofsn_status_t ofsn_ipc_connection_accept(const ofsn_context_t* context, ofsn_ipc_server_t* server, uint32_t timeout_ms, ofsn_ipc_connection_t** out_handle);

ofsn_status_t ofsn_ipc_connection_connect(const ofsn_context_t* context, const char* endpoint_name, uint64_t endpoint_name_len, uint32_t timeout_ms, ofsn_ipc_connection_t** out_handle);

ofsn_status_t ofsn_ipc_peer_credentials_get(const ofsn_context_t* context, ofsn_ipc_connection_t* conn, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_ipc_message_write(const ofsn_context_t* context, ofsn_ipc_connection_t* conn, const uint8_t* payload, uint64_t payload_len, uint64_t* out_value);

ofsn_status_t ofsn_ipc_message_read(const ofsn_context_t* context, ofsn_ipc_connection_t* conn, uint64_t max_bytes, uint32_t timeout_ms, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_ipc_connection_close(ofsn_ipc_connection_t* conn);

ofsn_status_t ofsn_ipc_server_close(ofsn_ipc_server_t* server);

ofsn_status_t ofsn_ipc_shm_create(const ofsn_context_t* context, const char* name, uint64_t name_len, uint64_t size_bytes, ofsn_ipc_shm_t** out_handle);

ofsn_status_t ofsn_ipc_shm_open(const ofsn_context_t* context, const char* name, uint64_t name_len, ofsn_ipc_shm_t** out_handle);

ofsn_status_t ofsn_ipc_shm_read(const ofsn_context_t* context, ofsn_ipc_shm_t* shm, uint64_t offset, uint64_t length, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_ipc_shm_write(const ofsn_context_t* context, ofsn_ipc_shm_t* shm, uint64_t offset, const uint8_t* data, uint64_t data_len, uint64_t* out_value);

ofsn_status_t ofsn_ipc_shm_close(ofsn_ipc_shm_t* shm);

ofsn_status_t ofsn_ipc_owner_cleanup(void);



#ifdef __cplusplus
}
#endif

#endif /* OFSN_IPC_H */
