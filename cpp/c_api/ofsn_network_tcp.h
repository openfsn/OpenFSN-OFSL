/* 由 OFSL Generator 自动生成的 network_tcp 模块 C API 公开头；请勿手改，改契约请走 .ofsl.ts → IR → IDL。 */
/* Generated C API header for network_tcp. */
#ifndef OFSN_NETWORK_TCP_H
#define OFSN_NETWORK_TCP_H

#include "ofsn_runtime.h"

#ifdef __cplusplus
extern "C" {
#endif


typedef struct ofsn_tcp_socket ofsn_tcp_socket_t;


typedef int32_t ofsn_network_tcp_ip_family_wire_t;
#define OFSN_NETWORK_TCP_IP_FAMILY_WIRE_IPV4 (1)
#define OFSN_NETWORK_TCP_IP_FAMILY_WIRE_IPV6 (2)


typedef int32_t ofsn_network_tcp_network_provider_mode_wire_t;
#define OFSN_NETWORK_TCP_NETWORK_PROVIDER_MODE_WIRE_AUTO (1)
#define OFSN_NETWORK_TCP_NETWORK_PROVIDER_MODE_WIRE_NATIVE (2)
#define OFSN_NETWORK_TCP_NETWORK_PROVIDER_MODE_WIRE_BROWSER (3)
#define OFSN_NETWORK_TCP_NETWORK_PROVIDER_MODE_WIRE_HOST_BRIDGE (4)
#define OFSN_NETWORK_TCP_NETWORK_PROVIDER_MODE_WIRE_DIRECT (5)
#define OFSN_NETWORK_TCP_NETWORK_PROVIDER_MODE_WIRE_WEBTRANSPORT_GATEWAY (6)
#define OFSN_NETWORK_TCP_NETWORK_PROVIDER_MODE_WIRE_WEBSOCKET_GATEWAY (7)


typedef int32_t ofsn_network_tcp_network_resource_state_wire_t;
#define OFSN_NETWORK_TCP_NETWORK_RESOURCE_STATE_WIRE_OPEN (1)
#define OFSN_NETWORK_TCP_NETWORK_RESOURCE_STATE_WIRE_DISPOSED (2)
#define OFSN_NETWORK_TCP_NETWORK_RESOURCE_STATE_WIRE_FAILED (3)


typedef int32_t ofsn_network_tcp_network_transport_semantics_wire_t;
#define OFSN_NETWORK_TCP_NETWORK_TRANSPORT_SEMANTICS_WIRE_NATIVE (1)
#define OFSN_NETWORK_TCP_NETWORK_TRANSPORT_SEMANTICS_WIRE_REMOTE_STREAM (2)
#define OFSN_NETWORK_TCP_NETWORK_TRANSPORT_SEMANTICS_WIRE_REMOTE_DATAGRAM (3)
#define OFSN_NETWORK_TCP_NETWORK_TRANSPORT_SEMANTICS_WIRE_RELIABLE_TUNNEL (4)



#define OFSN_NETWORK_TCP_ERR_INVALID_ARG (-3001)

#define OFSN_NETWORK_TCP_ERR_NOT_INITIALIZED (-3002)

#define OFSN_NETWORK_TCP_ERR_NOT_SUPPORTED (-3003)

#define OFSN_NETWORK_TCP_ERR_RESOURCE_EXHAUSTED (-3004)

#define OFSN_NETWORK_TCP_ERR_BUSY (-3005)

#define OFSN_NETWORK_TCP_ERR_TIMEOUT (-3006)

#define OFSN_NETWORK_TCP_ERR_PERMISSION_DENIED (-3007)

#define OFSN_NETWORK_TCP_ERR_INTERNAL (-3008)



ofsn_status_t ofsn_tcp_socket_info(const ofsn_context_t* context, ofsn_tcp_socket_t* socket, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_tcp_socket_destroy(ofsn_tcp_socket_t* socket);

ofsn_status_t ofsn_tcp_socket_configure(const ofsn_context_t* context, ofsn_tcp_socket_t* socket, const uint8_t* options, uint64_t options_len);


typedef struct ofsn_tcp_connect_operation_t ofsn_tcp_connect_operation_t;
typedef enum ofsn_network_tcp_operation_state_t {
  OFSN_NETWORK_TCP_OPERATION_PENDING = 0,
  OFSN_NETWORK_TCP_OPERATION_READY = 1,
  OFSN_NETWORK_TCP_OPERATION_FAILED = 2,
  OFSN_NETWORK_TCP_OPERATION_CANCELLED = 3,
  OFSN_NETWORK_TCP_OPERATION_CONSUMED = 4,
} ofsn_network_tcp_operation_state_t;
ofsn_status_t ofsn_tcp_connect(const ofsn_context_t* context, const uint8_t* endpoint, uint64_t endpoint_len, const uint8_t* options, uint64_t options_len, ofsn_tcp_connect_operation_t** out_operation);
ofsn_status_t ofsn_tcp_connect_operation_poll(ofsn_tcp_connect_operation_t* operation, ofsn_network_tcp_operation_state_t* out_state);
ofsn_status_t ofsn_tcp_connect_operation_take_socket(ofsn_tcp_connect_operation_t* operation, ofsn_tcp_socket_t** out_resource);
ofsn_status_t ofsn_tcp_connect_operation_cancel(ofsn_tcp_connect_operation_t* operation);
ofsn_status_t ofsn_tcp_connect_operation_destroy(ofsn_tcp_connect_operation_t* operation);

typedef struct ofsn_tcp_socket_read_operation_t ofsn_tcp_socket_read_operation_t;
ofsn_status_t ofsn_tcp_socket_read(const ofsn_context_t* context, ofsn_tcp_socket_t* socket, uint32_t max_bytes, const uint8_t* options, uint64_t options_len, ofsn_tcp_socket_read_operation_t** out_operation);
ofsn_status_t ofsn_tcp_socket_read_operation_poll(ofsn_tcp_socket_read_operation_t* operation, ofsn_network_tcp_operation_state_t* out_state);
ofsn_status_t ofsn_tcp_socket_read_operation_take_bytes(ofsn_tcp_socket_read_operation_t* operation, uint8_t* output, uint64_t output_capacity, uint64_t* output_length);
ofsn_status_t ofsn_tcp_socket_read_operation_cancel(ofsn_tcp_socket_read_operation_t* operation);
ofsn_status_t ofsn_tcp_socket_read_operation_destroy(ofsn_tcp_socket_read_operation_t* operation);

typedef struct ofsn_tcp_socket_write_operation_t ofsn_tcp_socket_write_operation_t;
ofsn_status_t ofsn_tcp_socket_write(const ofsn_context_t* context, ofsn_tcp_socket_t* socket, const uint8_t* data, uint64_t data_len, const uint8_t* options, uint64_t options_len, ofsn_tcp_socket_write_operation_t** out_operation);
ofsn_status_t ofsn_tcp_socket_write_operation_poll(ofsn_tcp_socket_write_operation_t* operation, ofsn_network_tcp_operation_state_t* out_state);
ofsn_status_t ofsn_tcp_socket_write_operation_take_scalar(ofsn_tcp_socket_write_operation_t* operation, uint64_t* out_value);
ofsn_status_t ofsn_tcp_socket_write_operation_cancel(ofsn_tcp_socket_write_operation_t* operation);
ofsn_status_t ofsn_tcp_socket_write_operation_destroy(ofsn_tcp_socket_write_operation_t* operation);

typedef struct ofsn_tcp_local_profile_connect_operation_t ofsn_tcp_local_profile_connect_operation_t;
ofsn_status_t ofsn_tcp_local_profile_connect(const ofsn_context_t* context, const uint8_t* profile, uint64_t profile_len, ofsn_tcp_local_profile_connect_operation_t** out_operation);
ofsn_status_t ofsn_tcp_local_profile_connect_operation_poll(ofsn_tcp_local_profile_connect_operation_t* operation, ofsn_network_tcp_operation_state_t* out_state);
ofsn_status_t ofsn_tcp_local_profile_connect_operation_take_socket(ofsn_tcp_local_profile_connect_operation_t* operation, ofsn_tcp_socket_t** out_resource);
ofsn_status_t ofsn_tcp_local_profile_connect_operation_cancel(ofsn_tcp_local_profile_connect_operation_t* operation);
ofsn_status_t ofsn_tcp_local_profile_connect_operation_destroy(ofsn_tcp_local_profile_connect_operation_t* operation);


#ifdef __cplusplus
}
#endif

#endif /* OFSN_NETWORK_TCP_H */
