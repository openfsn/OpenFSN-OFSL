/* 由 OFSL Generator 自动生成的 network_capability 模块 C API 公开头；请勿手改，改契约请走 .ofsl.ts → IR → IDL。 */
/* Generated C API header for network_capability. */
#ifndef OFSN_NETWORK_CAPABILITY_H
#define OFSN_NETWORK_CAPABILITY_H

#include "ofsn_runtime.h"

#ifdef __cplusplus
extern "C" {
#endif




typedef int32_t ofsn_network_capability_ip_family_t;
#define OFSN_NETWORK_CAPABILITY_IP_FAMILY_IPV4 (1)
#define OFSN_NETWORK_CAPABILITY_IP_FAMILY_IPV6 (2)


typedef int32_t ofsn_network_capability_network_provider_mode_t;
#define OFSN_NETWORK_CAPABILITY_NETWORK_PROVIDER_MODE_AUTO (1)
#define OFSN_NETWORK_CAPABILITY_NETWORK_PROVIDER_MODE_NATIVE (2)
#define OFSN_NETWORK_CAPABILITY_NETWORK_PROVIDER_MODE_BROWSER (3)
#define OFSN_NETWORK_CAPABILITY_NETWORK_PROVIDER_MODE_HOST_BRIDGE (4)
#define OFSN_NETWORK_CAPABILITY_NETWORK_PROVIDER_MODE_DIRECT (5)
#define OFSN_NETWORK_CAPABILITY_NETWORK_PROVIDER_MODE_WEBTRANSPORT_GATEWAY (6)
#define OFSN_NETWORK_CAPABILITY_NETWORK_PROVIDER_MODE_WEBSOCKET_GATEWAY (7)


typedef int32_t ofsn_network_capability_network_resource_state_t;
#define OFSN_NETWORK_CAPABILITY_NETWORK_RESOURCE_STATE_OPEN (1)
#define OFSN_NETWORK_CAPABILITY_NETWORK_RESOURCE_STATE_DISPOSED (2)
#define OFSN_NETWORK_CAPABILITY_NETWORK_RESOURCE_STATE_FAILED (3)


typedef int32_t ofsn_network_capability_network_transport_semantics_t;
#define OFSN_NETWORK_CAPABILITY_NETWORK_TRANSPORT_SEMANTICS_NATIVE (1)
#define OFSN_NETWORK_CAPABILITY_NETWORK_TRANSPORT_SEMANTICS_REMOTE_STREAM (2)
#define OFSN_NETWORK_CAPABILITY_NETWORK_TRANSPORT_SEMANTICS_REMOTE_DATAGRAM (3)
#define OFSN_NETWORK_CAPABILITY_NETWORK_TRANSPORT_SEMANTICS_RELIABLE_TUNNEL (4)



typedef int32_t ofsn_network_capability_network_message_kind_t;
#define OFSN_NETWORK_CAPABILITY_NETWORK_MESSAGE_TEXT (1)
#define OFSN_NETWORK_CAPABILITY_NETWORK_MESSAGE_BINARY (2)
typedef struct ofsn_network_capability_network_message_wire {
  ofsn_network_capability_network_message_kind_t kind;
  const uint8_t* payload;
  uint64_t payload_len;
} ofsn_network_capability_network_message_wire_t;


#define OFSN_NETWORK_CAPABILITY_ERR_INVALID_ARG (-3001)

#define OFSN_NETWORK_CAPABILITY_ERR_PERMISSION_DENIED (-3002)

#define OFSN_NETWORK_CAPABILITY_ERR_INTERNAL (-3003)




typedef struct ofsn_network_capability_info_operation_t ofsn_network_capability_info_operation_t;
typedef enum ofsn_network_capability_operation_state_t {
  OFSN_NETWORK_CAPABILITY_OPERATION_PENDING = 0,
  OFSN_NETWORK_CAPABILITY_OPERATION_READY = 1,
  OFSN_NETWORK_CAPABILITY_OPERATION_FAILED = 2,
  OFSN_NETWORK_CAPABILITY_OPERATION_CANCELLED = 3,
  OFSN_NETWORK_CAPABILITY_OPERATION_CONSUMED = 4,
} ofsn_network_capability_operation_state_t;
ofsn_status_t ofsn_network_capability_info(const ofsn_context_t* context, ofsn_network_capability_info_operation_t** out_operation);
ofsn_status_t ofsn_network_capability_info_operation_poll(ofsn_network_capability_info_operation_t* operation, ofsn_network_capability_operation_state_t* out_state);
ofsn_status_t ofsn_network_capability_info_operation_take_json(ofsn_network_capability_info_operation_t* operation, uint8_t* output, uint64_t output_capacity, uint64_t* output_length);
ofsn_status_t ofsn_network_capability_info_operation_cancel(ofsn_network_capability_info_operation_t* operation);
ofsn_status_t ofsn_network_capability_info_operation_destroy(ofsn_network_capability_info_operation_t* operation);


#ifdef __cplusplus
}
#endif

#endif /* OFSN_NETWORK_CAPABILITY_H */
