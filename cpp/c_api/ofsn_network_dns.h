/* 由 OFSL Generator 自动生成的 network_dns 模块 C API 公开头；请勿手改，改契约请走 .ofsl.ts → IR → IDL。 */
/* Generated C API header for network_dns. */
#ifndef OFSN_NETWORK_DNS_H
#define OFSN_NETWORK_DNS_H

#include "ofsn_runtime.h"

#ifdef __cplusplus
extern "C" {
#endif




typedef int32_t ofsn_network_dns_dns_address_family_t;
#define OFSN_NETWORK_DNS_DNS_ADDRESS_FAMILY_ANY (1)
#define OFSN_NETWORK_DNS_DNS_ADDRESS_FAMILY_IPV4 (2)
#define OFSN_NETWORK_DNS_DNS_ADDRESS_FAMILY_IPV6 (3)


typedef int32_t ofsn_network_dns_dns_record_type_t;
#define OFSN_NETWORK_DNS_DNS_RECORD_TYPE_CNAME (1)
#define OFSN_NETWORK_DNS_DNS_RECORD_TYPE_TXT (2)
#define OFSN_NETWORK_DNS_DNS_RECORD_TYPE_SRV (3)


typedef int32_t ofsn_network_dns_ip_family_wire_t;
#define OFSN_NETWORK_DNS_IP_FAMILY_WIRE_IPV4 (1)
#define OFSN_NETWORK_DNS_IP_FAMILY_WIRE_IPV6 (2)


typedef int32_t ofsn_network_dns_network_provider_mode_wire_t;
#define OFSN_NETWORK_DNS_NETWORK_PROVIDER_MODE_WIRE_AUTO (1)
#define OFSN_NETWORK_DNS_NETWORK_PROVIDER_MODE_WIRE_NATIVE (2)
#define OFSN_NETWORK_DNS_NETWORK_PROVIDER_MODE_WIRE_BROWSER (3)
#define OFSN_NETWORK_DNS_NETWORK_PROVIDER_MODE_WIRE_HOST_BRIDGE (4)
#define OFSN_NETWORK_DNS_NETWORK_PROVIDER_MODE_WIRE_DIRECT (5)
#define OFSN_NETWORK_DNS_NETWORK_PROVIDER_MODE_WIRE_WEBTRANSPORT_GATEWAY (6)
#define OFSN_NETWORK_DNS_NETWORK_PROVIDER_MODE_WIRE_WEBSOCKET_GATEWAY (7)


typedef int32_t ofsn_network_dns_network_transport_semantics_wire_t;
#define OFSN_NETWORK_DNS_NETWORK_TRANSPORT_SEMANTICS_WIRE_NATIVE (1)
#define OFSN_NETWORK_DNS_NETWORK_TRANSPORT_SEMANTICS_WIRE_REMOTE_STREAM (2)
#define OFSN_NETWORK_DNS_NETWORK_TRANSPORT_SEMANTICS_WIRE_REMOTE_DATAGRAM (3)
#define OFSN_NETWORK_DNS_NETWORK_TRANSPORT_SEMANTICS_WIRE_RELIABLE_TUNNEL (4)



#define OFSN_NETWORK_DNS_ERR_INVALID_ARG (-3001)

#define OFSN_NETWORK_DNS_ERR_NOT_SUPPORTED (-3002)

#define OFSN_NETWORK_DNS_ERR_TIMEOUT (-3003)

#define OFSN_NETWORK_DNS_ERR_PERMISSION_DENIED (-3004)

#define OFSN_NETWORK_DNS_ERR_INTERNAL (-3005)




typedef struct ofsn_dns_resolve_operation_t ofsn_dns_resolve_operation_t;
typedef enum ofsn_network_dns_operation_state_t {
  OFSN_NETWORK_DNS_OPERATION_PENDING = 0,
  OFSN_NETWORK_DNS_OPERATION_READY = 1,
  OFSN_NETWORK_DNS_OPERATION_FAILED = 2,
  OFSN_NETWORK_DNS_OPERATION_CANCELLED = 3,
  OFSN_NETWORK_DNS_OPERATION_CONSUMED = 4,
} ofsn_network_dns_operation_state_t;
ofsn_status_t ofsn_dns_resolve(const ofsn_context_t* context, const char* hostname, uint64_t hostname_len, const uint8_t* options, uint64_t options_len, ofsn_dns_resolve_operation_t** out_operation);
ofsn_status_t ofsn_dns_resolve_operation_poll(ofsn_dns_resolve_operation_t* operation, ofsn_network_dns_operation_state_t* out_state);
ofsn_status_t ofsn_dns_resolve_operation_take_json(ofsn_dns_resolve_operation_t* operation, uint8_t* output, uint64_t output_capacity, uint64_t* output_length);
ofsn_status_t ofsn_dns_resolve_operation_cancel(ofsn_dns_resolve_operation_t* operation);
ofsn_status_t ofsn_dns_resolve_operation_destroy(ofsn_dns_resolve_operation_t* operation);

typedef struct ofsn_dns_record_resolve_operation_t ofsn_dns_record_resolve_operation_t;
ofsn_status_t ofsn_dns_record_resolve(const ofsn_context_t* context, const char* hostname, uint64_t hostname_len, ofsn_network_dns_dns_record_type_t record_type, const uint8_t* options, uint64_t options_len, ofsn_dns_record_resolve_operation_t** out_operation);
ofsn_status_t ofsn_dns_record_resolve_operation_poll(ofsn_dns_record_resolve_operation_t* operation, ofsn_network_dns_operation_state_t* out_state);
ofsn_status_t ofsn_dns_record_resolve_operation_take_json(ofsn_dns_record_resolve_operation_t* operation, uint8_t* output, uint64_t output_capacity, uint64_t* output_length);
ofsn_status_t ofsn_dns_record_resolve_operation_cancel(ofsn_dns_record_resolve_operation_t* operation);
ofsn_status_t ofsn_dns_record_resolve_operation_destroy(ofsn_dns_record_resolve_operation_t* operation);


#ifdef __cplusplus
}
#endif

#endif /* OFSN_NETWORK_DNS_H */
