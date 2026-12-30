/* 由 OFSL Generator 自动生成的 network_http 模块 C API 公开头；请勿手改，改契约请走 .ofsl.ts → IR → IDL。 */
/* Generated C API header for network_http. */
#ifndef OFSN_NETWORK_HTTP_H
#define OFSN_NETWORK_HTTP_H

#include "ofsn_runtime.h"

#ifdef __cplusplus
extern "C" {
#endif


typedef struct ofsn_http_cookie_jar ofsn_http_cookie_jar_t;
typedef struct ofsn_http_exchange ofsn_http_exchange_t;


typedef int32_t ofsn_network_http_http_body_kind_t;
#define OFSN_NETWORK_HTTP_HTTP_BODY_KIND_NONE (1)
#define OFSN_NETWORK_HTTP_HTTP_BODY_KIND_BYTES (2)
#define OFSN_NETWORK_HTTP_HTTP_BODY_KIND_MULTIPART (3)


typedef int32_t ofsn_network_http_http_cookie_same_site_t;
#define OFSN_NETWORK_HTTP_HTTP_COOKIE_SAME_SITE_STRICT (1)
#define OFSN_NETWORK_HTTP_HTTP_COOKIE_SAME_SITE_LAX (2)
#define OFSN_NETWORK_HTTP_HTTP_COOKIE_SAME_SITE_NONE (3)


typedef int32_t ofsn_network_http_http_redirect_mode_t;
#define OFSN_NETWORK_HTTP_HTTP_REDIRECT_MODE_MANUAL (1)
#define OFSN_NETWORK_HTTP_HTTP_REDIRECT_MODE_FOLLOW (2)


typedef int32_t ofsn_network_http_http_version_t;
#define OFSN_NETWORK_HTTP_HTTP_VERSION_HTTP1_1 (1)
#define OFSN_NETWORK_HTTP_HTTP_VERSION_HTTP2 (2)


typedef int32_t ofsn_network_http_http_version_preference_t;
#define OFSN_NETWORK_HTTP_HTTP_VERSION_PREFERENCE_AUTO (1)
#define OFSN_NETWORK_HTTP_HTTP_VERSION_PREFERENCE_HTTP1_1 (2)
#define OFSN_NETWORK_HTTP_HTTP_VERSION_PREFERENCE_HTTP2 (3)
#define OFSN_NETWORK_HTTP_HTTP_VERSION_PREFERENCE_HTTP3 (4)


typedef int32_t ofsn_network_http_network_provider_mode_wire_t;
#define OFSN_NETWORK_HTTP_NETWORK_PROVIDER_MODE_WIRE_AUTO (1)
#define OFSN_NETWORK_HTTP_NETWORK_PROVIDER_MODE_WIRE_NATIVE (2)
#define OFSN_NETWORK_HTTP_NETWORK_PROVIDER_MODE_WIRE_BROWSER (3)
#define OFSN_NETWORK_HTTP_NETWORK_PROVIDER_MODE_WIRE_HOST_BRIDGE (4)
#define OFSN_NETWORK_HTTP_NETWORK_PROVIDER_MODE_WIRE_DIRECT (5)
#define OFSN_NETWORK_HTTP_NETWORK_PROVIDER_MODE_WIRE_WEBTRANSPORT_GATEWAY (6)
#define OFSN_NETWORK_HTTP_NETWORK_PROVIDER_MODE_WIRE_WEBSOCKET_GATEWAY (7)


typedef int32_t ofsn_network_http_network_transport_semantics_wire_t;
#define OFSN_NETWORK_HTTP_NETWORK_TRANSPORT_SEMANTICS_WIRE_NATIVE (1)
#define OFSN_NETWORK_HTTP_NETWORK_TRANSPORT_SEMANTICS_WIRE_REMOTE_STREAM (2)
#define OFSN_NETWORK_HTTP_NETWORK_TRANSPORT_SEMANTICS_WIRE_REMOTE_DATAGRAM (3)
#define OFSN_NETWORK_HTTP_NETWORK_TRANSPORT_SEMANTICS_WIRE_RELIABLE_TUNNEL (4)



#define OFSN_NETWORK_HTTP_ERR_INVALID_ARG (-3001)

#define OFSN_NETWORK_HTTP_ERR_NOT_INITIALIZED (-3002)

#define OFSN_NETWORK_HTTP_ERR_NOT_SUPPORTED (-3003)

#define OFSN_NETWORK_HTTP_ERR_RESOURCE_EXHAUSTED (-3004)

#define OFSN_NETWORK_HTTP_ERR_BUSY (-3005)

#define OFSN_NETWORK_HTTP_ERR_TIMEOUT (-3006)

#define OFSN_NETWORK_HTTP_ERR_PERMISSION_DENIED (-3007)

#define OFSN_NETWORK_HTTP_ERR_INTERNAL (-3008)



ofsn_status_t ofsn_http_exchange_info(const ofsn_context_t* context, ofsn_http_exchange_t* exchange, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_http_exchange_cancel(const ofsn_context_t* context, ofsn_http_exchange_t* exchange);

ofsn_status_t ofsn_http_exchange_destroy(ofsn_http_exchange_t* exchange);

ofsn_status_t ofsn_http_url_parse(const char* input, uint64_t input_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_http_url_format(const uint8_t* parts, uint64_t parts_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_http_url_query_parse(const char* query, uint64_t query_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_http_url_query_format(const uint8_t* entries, uint64_t entries_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_http_exchange_progress_info(const ofsn_context_t* context, ofsn_http_exchange_t* exchange, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_http_cookie_jar_open(const ofsn_context_t* context, ofsn_http_cookie_jar_t** out_handle);

ofsn_status_t ofsn_http_cookie_jar_write(const ofsn_context_t* context, ofsn_http_cookie_jar_t* jar, const char* url, uint64_t url_len, const uint8_t* cookie, uint64_t cookie_len);

ofsn_status_t ofsn_http_cookie_jar_read(const ofsn_context_t* context, ofsn_http_cookie_jar_t* jar, const char* url, uint64_t url_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_http_cookie_jar_reset_write(const ofsn_context_t* context, ofsn_http_cookie_jar_t* jar);

ofsn_status_t ofsn_http_cookie_jar_destroy(ofsn_http_cookie_jar_t* jar);

ofsn_status_t ofsn_http_mime_extension_resolve(const char* extension_or_name, uint64_t extension_or_name_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_http_mime_bytes_inspect(const uint8_t* header_bytes, uint64_t header_bytes_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_http_mime_content_type_validate(const char* content_type, uint64_t content_type_len, int32_t* out_value);

ofsn_status_t ofsn_http_multipart_payload_parse(const uint8_t* body, uint64_t body_len, const char* boundary, uint64_t boundary_len, uint32_t max_parts, uint64_t max_part_bytes, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_http_multipart_payload_encode(const uint8_t* parts, uint64_t parts_len, const char* boundary, uint64_t boundary_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);


typedef struct ofsn_http_execute_operation_t ofsn_http_execute_operation_t;
typedef enum ofsn_network_http_operation_state_t {
  OFSN_NETWORK_HTTP_OPERATION_PENDING = 0,
  OFSN_NETWORK_HTTP_OPERATION_READY = 1,
  OFSN_NETWORK_HTTP_OPERATION_FAILED = 2,
  OFSN_NETWORK_HTTP_OPERATION_CANCELLED = 3,
  OFSN_NETWORK_HTTP_OPERATION_CONSUMED = 4,
} ofsn_network_http_operation_state_t;
ofsn_status_t ofsn_http_execute(const ofsn_context_t* context, const uint8_t* request, uint64_t request_len, const uint8_t* request_body, uint64_t request_body_len, const uint8_t* options, uint64_t options_len, ofsn_http_execute_operation_t** out_operation);
ofsn_status_t ofsn_http_execute_operation_poll(ofsn_http_execute_operation_t* operation, ofsn_network_http_operation_state_t* out_state);
ofsn_status_t ofsn_http_execute_operation_take_head_json(ofsn_http_execute_operation_t* operation, uint8_t* output, uint64_t output_capacity, uint64_t* output_length);
ofsn_status_t ofsn_http_execute_operation_take_body_bytes(ofsn_http_execute_operation_t* operation, uint8_t* output, uint64_t output_capacity, uint64_t* output_length);
ofsn_status_t ofsn_http_execute_operation_cancel(ofsn_http_execute_operation_t* operation);
ofsn_status_t ofsn_http_execute_operation_destroy(ofsn_http_execute_operation_t* operation);

typedef struct ofsn_http_open_operation_t ofsn_http_open_operation_t;
ofsn_status_t ofsn_http_open(const ofsn_context_t* context, const uint8_t* request, uint64_t request_len, const uint8_t* options, uint64_t options_len, ofsn_http_open_operation_t** out_operation);
ofsn_status_t ofsn_http_open_operation_poll(ofsn_http_open_operation_t* operation, ofsn_network_http_operation_state_t* out_state);
ofsn_status_t ofsn_http_open_operation_take_exchange(ofsn_http_open_operation_t* operation, ofsn_http_exchange_t** out_resource);
ofsn_status_t ofsn_http_open_operation_cancel(ofsn_http_open_operation_t* operation);
ofsn_status_t ofsn_http_open_operation_destroy(ofsn_http_open_operation_t* operation);

typedef struct ofsn_http_exchange_write_operation_t ofsn_http_exchange_write_operation_t;
ofsn_status_t ofsn_http_exchange_write(const ofsn_context_t* context, ofsn_http_exchange_t* exchange, const uint8_t* chunk, uint64_t chunk_len, int32_t end, const uint8_t* options, uint64_t options_len, ofsn_http_exchange_write_operation_t** out_operation);
ofsn_status_t ofsn_http_exchange_write_operation_poll(ofsn_http_exchange_write_operation_t* operation, ofsn_network_http_operation_state_t* out_state);
ofsn_status_t ofsn_http_exchange_write_operation_take_scalar(ofsn_http_exchange_write_operation_t* operation, uint64_t* out_value);
ofsn_status_t ofsn_http_exchange_write_operation_cancel(ofsn_http_exchange_write_operation_t* operation);
ofsn_status_t ofsn_http_exchange_write_operation_destroy(ofsn_http_exchange_write_operation_t* operation);

typedef struct ofsn_http_exchange_read_operation_t ofsn_http_exchange_read_operation_t;
ofsn_status_t ofsn_http_exchange_read(const ofsn_context_t* context, ofsn_http_exchange_t* exchange, uint32_t max_bytes, const uint8_t* options, uint64_t options_len, ofsn_http_exchange_read_operation_t** out_operation);
ofsn_status_t ofsn_http_exchange_read_operation_poll(ofsn_http_exchange_read_operation_t* operation, ofsn_network_http_operation_state_t* out_state);
ofsn_status_t ofsn_http_exchange_read_operation_take_info_json(ofsn_http_exchange_read_operation_t* operation, uint8_t* output, uint64_t output_capacity, uint64_t* output_length);
ofsn_status_t ofsn_http_exchange_read_operation_take_body_bytes(ofsn_http_exchange_read_operation_t* operation, uint8_t* output, uint64_t output_capacity, uint64_t* output_length);
ofsn_status_t ofsn_http_exchange_read_operation_cancel(ofsn_http_exchange_read_operation_t* operation);
ofsn_status_t ofsn_http_exchange_read_operation_destroy(ofsn_http_exchange_read_operation_t* operation);

typedef struct ofsn_http_proxy_execute_operation_t ofsn_http_proxy_execute_operation_t;
ofsn_status_t ofsn_http_proxy_execute(const ofsn_context_t* context, const uint8_t* request, uint64_t request_len, const uint8_t* request_body, uint64_t request_body_len, const uint8_t* options, uint64_t options_len, ofsn_http_proxy_execute_operation_t** out_operation);
ofsn_status_t ofsn_http_proxy_execute_operation_poll(ofsn_http_proxy_execute_operation_t* operation, ofsn_network_http_operation_state_t* out_state);
ofsn_status_t ofsn_http_proxy_execute_operation_take_info_json(ofsn_http_proxy_execute_operation_t* operation, uint8_t* output, uint64_t output_capacity, uint64_t* output_length);
ofsn_status_t ofsn_http_proxy_execute_operation_take_payload_bytes(ofsn_http_proxy_execute_operation_t* operation, uint8_t* output, uint64_t output_capacity, uint64_t* output_length);
ofsn_status_t ofsn_http_proxy_execute_operation_cancel(ofsn_http_proxy_execute_operation_t* operation);
ofsn_status_t ofsn_http_proxy_execute_operation_destroy(ofsn_http_proxy_execute_operation_t* operation);

typedef struct ofsn_http_multipart_execute_operation_t ofsn_http_multipart_execute_operation_t;
ofsn_status_t ofsn_http_multipart_execute(const ofsn_context_t* context, const uint8_t* request, uint64_t request_len, const uint8_t* fields, uint64_t fields_len, const uint8_t* options, uint64_t options_len, ofsn_http_multipart_execute_operation_t** out_operation);
ofsn_status_t ofsn_http_multipart_execute_operation_poll(ofsn_http_multipart_execute_operation_t* operation, ofsn_network_http_operation_state_t* out_state);
ofsn_status_t ofsn_http_multipart_execute_operation_take_info_json(ofsn_http_multipart_execute_operation_t* operation, uint8_t* output, uint64_t output_capacity, uint64_t* output_length);
ofsn_status_t ofsn_http_multipart_execute_operation_take_payload_bytes(ofsn_http_multipart_execute_operation_t* operation, uint8_t* output, uint64_t output_capacity, uint64_t* output_length);
ofsn_status_t ofsn_http_multipart_execute_operation_cancel(ofsn_http_multipart_execute_operation_t* operation);
ofsn_status_t ofsn_http_multipart_execute_operation_destroy(ofsn_http_multipart_execute_operation_t* operation);

typedef struct ofsn_http_cookie_jar_execute_operation_t ofsn_http_cookie_jar_execute_operation_t;
ofsn_status_t ofsn_http_cookie_jar_execute(const ofsn_context_t* context, ofsn_http_cookie_jar_t* jar, const uint8_t* request, uint64_t request_len, const uint8_t* request_body, uint64_t request_body_len, const uint8_t* options, uint64_t options_len, ofsn_http_cookie_jar_execute_operation_t** out_operation);
ofsn_status_t ofsn_http_cookie_jar_execute_operation_poll(ofsn_http_cookie_jar_execute_operation_t* operation, ofsn_network_http_operation_state_t* out_state);
ofsn_status_t ofsn_http_cookie_jar_execute_operation_take_info_json(ofsn_http_cookie_jar_execute_operation_t* operation, uint8_t* output, uint64_t output_capacity, uint64_t* output_length);
ofsn_status_t ofsn_http_cookie_jar_execute_operation_take_payload_bytes(ofsn_http_cookie_jar_execute_operation_t* operation, uint8_t* output, uint64_t output_capacity, uint64_t* output_length);
ofsn_status_t ofsn_http_cookie_jar_execute_operation_cancel(ofsn_http_cookie_jar_execute_operation_t* operation);
ofsn_status_t ofsn_http_cookie_jar_execute_operation_destroy(ofsn_http_cookie_jar_execute_operation_t* operation);


#ifdef __cplusplus
}
#endif

#endif /* OFSN_NETWORK_HTTP_H */
