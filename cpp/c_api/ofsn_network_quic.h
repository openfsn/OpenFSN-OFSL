/* 由 OFSL Generator 自动生成的 network_quic 模块 C API 公开头；请勿手改，改契约请走 .ofsl.ts → IR → IDL。 */
/* Generated C API header for network_quic. */
#ifndef OFSN_NETWORK_QUIC_H
#define OFSN_NETWORK_QUIC_H

#include "ofsn_runtime.h"

#ifdef __cplusplus
extern "C" {
#endif


typedef struct ofsn_quic_connection ofsn_quic_connection_t;
typedef struct ofsn_quic_listener ofsn_quic_listener_t;
typedef struct ofsn_quic_stream ofsn_quic_stream_t;


typedef int32_t ofsn_network_quic_ip_family_wire_t;
#define OFSN_NETWORK_QUIC_IP_FAMILY_WIRE_IPV4 (1)
#define OFSN_NETWORK_QUIC_IP_FAMILY_WIRE_IPV6 (2)


typedef int32_t ofsn_network_quic_network_provider_mode_wire_t;
#define OFSN_NETWORK_QUIC_NETWORK_PROVIDER_MODE_WIRE_AUTO (1)
#define OFSN_NETWORK_QUIC_NETWORK_PROVIDER_MODE_WIRE_NATIVE (2)
#define OFSN_NETWORK_QUIC_NETWORK_PROVIDER_MODE_WIRE_BROWSER (3)
#define OFSN_NETWORK_QUIC_NETWORK_PROVIDER_MODE_WIRE_HOST_BRIDGE (4)
#define OFSN_NETWORK_QUIC_NETWORK_PROVIDER_MODE_WIRE_DIRECT (5)
#define OFSN_NETWORK_QUIC_NETWORK_PROVIDER_MODE_WIRE_WEBTRANSPORT_GATEWAY (6)
#define OFSN_NETWORK_QUIC_NETWORK_PROVIDER_MODE_WIRE_WEBSOCKET_GATEWAY (7)


typedef int32_t ofsn_network_quic_network_resource_state_wire_t;
#define OFSN_NETWORK_QUIC_NETWORK_RESOURCE_STATE_WIRE_OPEN (1)
#define OFSN_NETWORK_QUIC_NETWORK_RESOURCE_STATE_WIRE_DISPOSED (2)
#define OFSN_NETWORK_QUIC_NETWORK_RESOURCE_STATE_WIRE_FAILED (3)


typedef int32_t ofsn_network_quic_network_transport_semantics_wire_t;
#define OFSN_NETWORK_QUIC_NETWORK_TRANSPORT_SEMANTICS_WIRE_NATIVE (1)
#define OFSN_NETWORK_QUIC_NETWORK_TRANSPORT_SEMANTICS_WIRE_REMOTE_STREAM (2)
#define OFSN_NETWORK_QUIC_NETWORK_TRANSPORT_SEMANTICS_WIRE_REMOTE_DATAGRAM (3)
#define OFSN_NETWORK_QUIC_NETWORK_TRANSPORT_SEMANTICS_WIRE_RELIABLE_TUNNEL (4)



#define OFSN_NETWORK_QUIC_ERR_INVALID_ARG (-3001)

#define OFSN_NETWORK_QUIC_ERR_NOT_INITIALIZED (-3002)

#define OFSN_NETWORK_QUIC_ERR_NOT_SUPPORTED (-3003)

#define OFSN_NETWORK_QUIC_ERR_RESOURCE_EXHAUSTED (-3004)

#define OFSN_NETWORK_QUIC_ERR_BUSY (-3005)

#define OFSN_NETWORK_QUIC_ERR_TIMEOUT (-3006)

#define OFSN_NETWORK_QUIC_ERR_PERMISSION_DENIED (-3007)

#define OFSN_NETWORK_QUIC_ERR_INTERNAL (-3008)



ofsn_status_t ofsn_quic_connection_info(const ofsn_context_t* context, ofsn_quic_connection_t* connection, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_quic_stream_destroy(ofsn_quic_stream_t* stream);

ofsn_status_t ofsn_quic_datagram_write(const ofsn_context_t* context, ofsn_quic_connection_t* connection, const uint8_t* data, uint64_t data_len);

ofsn_status_t ofsn_quic_connection_destroy(ofsn_quic_connection_t* connection);

ofsn_status_t ofsn_quic_listener_destroy(ofsn_quic_listener_t* listener);


typedef struct ofsn_quic_connect_operation_t ofsn_quic_connect_operation_t;
typedef enum ofsn_network_quic_operation_state_t {
  OFSN_NETWORK_QUIC_OPERATION_PENDING = 0,
  OFSN_NETWORK_QUIC_OPERATION_READY = 1,
  OFSN_NETWORK_QUIC_OPERATION_FAILED = 2,
  OFSN_NETWORK_QUIC_OPERATION_CANCELLED = 3,
  OFSN_NETWORK_QUIC_OPERATION_CONSUMED = 4,
} ofsn_network_quic_operation_state_t;
ofsn_status_t ofsn_quic_connect(const ofsn_context_t* context, const uint8_t* endpoint, uint64_t endpoint_len, const uint8_t* options, uint64_t options_len, ofsn_quic_connect_operation_t** out_operation);
ofsn_status_t ofsn_quic_connect_operation_poll(ofsn_quic_connect_operation_t* operation, ofsn_network_quic_operation_state_t* out_state);
ofsn_status_t ofsn_quic_connect_operation_take_connection(ofsn_quic_connect_operation_t* operation, ofsn_quic_connection_t** out_resource);
ofsn_status_t ofsn_quic_connect_operation_cancel(ofsn_quic_connect_operation_t* operation);
ofsn_status_t ofsn_quic_connect_operation_destroy(ofsn_quic_connect_operation_t* operation);

typedef struct ofsn_quic_listen_operation_t ofsn_quic_listen_operation_t;
ofsn_status_t ofsn_quic_listen(const ofsn_context_t* context, const uint8_t* options, uint64_t options_len, ofsn_quic_listen_operation_t** out_operation);
ofsn_status_t ofsn_quic_listen_operation_poll(ofsn_quic_listen_operation_t* operation, ofsn_network_quic_operation_state_t* out_state);
ofsn_status_t ofsn_quic_listen_operation_take_listener(ofsn_quic_listen_operation_t* operation, ofsn_quic_listener_t** out_resource);
ofsn_status_t ofsn_quic_listen_operation_cancel(ofsn_quic_listen_operation_t* operation);
ofsn_status_t ofsn_quic_listen_operation_destroy(ofsn_quic_listen_operation_t* operation);

typedef struct ofsn_quic_listener_accept_operation_t ofsn_quic_listener_accept_operation_t;
ofsn_status_t ofsn_quic_listener_accept(const ofsn_context_t* context, ofsn_quic_listener_t* listener, const uint8_t* timeout_ms, uint64_t timeout_ms_len, ofsn_quic_listener_accept_operation_t** out_operation);
ofsn_status_t ofsn_quic_listener_accept_operation_poll(ofsn_quic_listener_accept_operation_t* operation, ofsn_network_quic_operation_state_t* out_state);
ofsn_status_t ofsn_quic_listener_accept_operation_take_connection(ofsn_quic_listener_accept_operation_t* operation, ofsn_quic_connection_t** out_resource);
ofsn_status_t ofsn_quic_listener_accept_operation_cancel(ofsn_quic_listener_accept_operation_t* operation);
ofsn_status_t ofsn_quic_listener_accept_operation_destroy(ofsn_quic_listener_accept_operation_t* operation);

typedef struct ofsn_quic_stream_open_operation_t ofsn_quic_stream_open_operation_t;
ofsn_status_t ofsn_quic_stream_open(const ofsn_context_t* context, ofsn_quic_connection_t* connection, int32_t bidirectional, ofsn_quic_stream_open_operation_t** out_operation);
ofsn_status_t ofsn_quic_stream_open_operation_poll(ofsn_quic_stream_open_operation_t* operation, ofsn_network_quic_operation_state_t* out_state);
ofsn_status_t ofsn_quic_stream_open_operation_take_stream(ofsn_quic_stream_open_operation_t* operation, ofsn_quic_stream_t** out_resource);
ofsn_status_t ofsn_quic_stream_open_operation_cancel(ofsn_quic_stream_open_operation_t* operation);
ofsn_status_t ofsn_quic_stream_open_operation_destroy(ofsn_quic_stream_open_operation_t* operation);

typedef struct ofsn_quic_stream_accept_operation_t ofsn_quic_stream_accept_operation_t;
ofsn_status_t ofsn_quic_stream_accept(const ofsn_context_t* context, ofsn_quic_connection_t* connection, const uint8_t* timeout_ms, uint64_t timeout_ms_len, ofsn_quic_stream_accept_operation_t** out_operation);
ofsn_status_t ofsn_quic_stream_accept_operation_poll(ofsn_quic_stream_accept_operation_t* operation, ofsn_network_quic_operation_state_t* out_state);
ofsn_status_t ofsn_quic_stream_accept_operation_take_stream(ofsn_quic_stream_accept_operation_t* operation, ofsn_quic_stream_t** out_resource);
ofsn_status_t ofsn_quic_stream_accept_operation_cancel(ofsn_quic_stream_accept_operation_t* operation);
ofsn_status_t ofsn_quic_stream_accept_operation_destroy(ofsn_quic_stream_accept_operation_t* operation);

typedef struct ofsn_quic_stream_read_operation_t ofsn_quic_stream_read_operation_t;
ofsn_status_t ofsn_quic_stream_read(const ofsn_context_t* context, ofsn_quic_stream_t* stream, uint32_t max_bytes, const uint8_t* timeout_ms, uint64_t timeout_ms_len, ofsn_quic_stream_read_operation_t** out_operation);
ofsn_status_t ofsn_quic_stream_read_operation_poll(ofsn_quic_stream_read_operation_t* operation, ofsn_network_quic_operation_state_t* out_state);
ofsn_status_t ofsn_quic_stream_read_operation_take_info_json(ofsn_quic_stream_read_operation_t* operation, uint8_t* output, uint64_t output_capacity, uint64_t* output_length);
ofsn_status_t ofsn_quic_stream_read_operation_take_payload_bytes(ofsn_quic_stream_read_operation_t* operation, uint8_t* output, uint64_t output_capacity, uint64_t* output_length);
ofsn_status_t ofsn_quic_stream_read_operation_cancel(ofsn_quic_stream_read_operation_t* operation);
ofsn_status_t ofsn_quic_stream_read_operation_destroy(ofsn_quic_stream_read_operation_t* operation);

typedef struct ofsn_quic_stream_write_operation_t ofsn_quic_stream_write_operation_t;
ofsn_status_t ofsn_quic_stream_write(const ofsn_context_t* context, ofsn_quic_stream_t* stream, const uint8_t* data, uint64_t data_len, int32_t fin, const uint8_t* timeout_ms, uint64_t timeout_ms_len, ofsn_quic_stream_write_operation_t** out_operation);
ofsn_status_t ofsn_quic_stream_write_operation_poll(ofsn_quic_stream_write_operation_t* operation, ofsn_network_quic_operation_state_t* out_state);
ofsn_status_t ofsn_quic_stream_write_operation_take_scalar(ofsn_quic_stream_write_operation_t* operation, uint32_t* out_value);
ofsn_status_t ofsn_quic_stream_write_operation_cancel(ofsn_quic_stream_write_operation_t* operation);
ofsn_status_t ofsn_quic_stream_write_operation_destroy(ofsn_quic_stream_write_operation_t* operation);

typedef struct ofsn_quic_datagram_read_operation_t ofsn_quic_datagram_read_operation_t;
ofsn_status_t ofsn_quic_datagram_read(const ofsn_context_t* context, ofsn_quic_connection_t* connection, const uint8_t* timeout_ms, uint64_t timeout_ms_len, ofsn_quic_datagram_read_operation_t** out_operation);
ofsn_status_t ofsn_quic_datagram_read_operation_poll(ofsn_quic_datagram_read_operation_t* operation, ofsn_network_quic_operation_state_t* out_state);
ofsn_status_t ofsn_quic_datagram_read_operation_take_bytes(ofsn_quic_datagram_read_operation_t* operation, uint8_t* output, uint64_t output_capacity, uint64_t* output_length);
ofsn_status_t ofsn_quic_datagram_read_operation_cancel(ofsn_quic_datagram_read_operation_t* operation);
ofsn_status_t ofsn_quic_datagram_read_operation_destroy(ofsn_quic_datagram_read_operation_t* operation);

typedef struct ofsn_quic_connection_close_operation_t ofsn_quic_connection_close_operation_t;
ofsn_status_t ofsn_quic_connection_close(const ofsn_context_t* context, ofsn_quic_connection_t* connection, uint64_t app_error_code, const uint8_t* reason, uint64_t reason_len, ofsn_quic_connection_close_operation_t** out_operation);
ofsn_status_t ofsn_quic_connection_close_operation_poll(ofsn_quic_connection_close_operation_t* operation, ofsn_network_quic_operation_state_t* out_state);
ofsn_status_t ofsn_quic_connection_close_operation_take(ofsn_quic_connection_close_operation_t* operation);
ofsn_status_t ofsn_quic_connection_close_operation_cancel(ofsn_quic_connection_close_operation_t* operation);
ofsn_status_t ofsn_quic_connection_close_operation_destroy(ofsn_quic_connection_close_operation_t* operation);


#ifdef __cplusplus
}
#endif

#endif /* OFSN_NETWORK_QUIC_H */
