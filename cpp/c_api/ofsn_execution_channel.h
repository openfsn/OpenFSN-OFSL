/* 由 OFSL Generator 自动生成的 execution_channel 模块 C API 公开头；请勿手改，改契约请走 .ofsl.ts → IR → IDL。 */
/* Generated C API header for execution_channel. */
#ifndef OFSN_EXECUTION_CHANNEL_H
#define OFSN_EXECUTION_CHANNEL_H

#include "ofsn_runtime.h"

#ifdef __cplusplus
extern "C" {
#endif


typedef struct ofsn_channel ofsn_channel_t;





ofsn_status_t ofsn_channel_create(uint64_t capacity, uint64_t max_payload_bytes, ofsn_channel_t** out_handle);

ofsn_status_t ofsn_channel_destroy(ofsn_channel_t* channel);

ofsn_status_t ofsn_channel_close(ofsn_channel_t* channel);

ofsn_status_t ofsn_channel_write(ofsn_channel_t* channel, int32_t kind, uint64_t scalar_payload, const uint8_t* bytes_payload, uint64_t bytes_payload_len, int64_t timeout_seconds, int32_t timeout_nanoseconds);

ofsn_status_t ofsn_channel_read(ofsn_channel_t* channel, int64_t timeout_seconds, int32_t timeout_nanoseconds, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_channel_subscription_create(ofsn_channel_t* channel, uint64_t* out_value);

ofsn_status_t ofsn_channel_subscription_destroy(ofsn_channel_t* channel, uint64_t subscriber_id);

ofsn_status_t ofsn_channel_broadcast_notify(ofsn_channel_t* channel, int32_t kind, uint64_t scalar_payload, const uint8_t* bytes_payload, uint64_t bytes_payload_len, uint64_t* out_value);

ofsn_status_t ofsn_channel_broadcast_read(ofsn_channel_t* channel, uint64_t subscriber_id, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_channel_broadcast_message_read(ofsn_channel_t* channel, uint64_t subscriber_id, int64_t timeout_seconds, int32_t timeout_nanoseconds, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_execution_channel_owner_cleanup(void);



#ifdef __cplusplus
}
#endif

#endif /* OFSN_EXECUTION_CHANNEL_H */
