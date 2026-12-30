// @aiep ofsl-network-plan-0012-v2-17-awslc-llhttp-quic#feature/network-v217-quic-unit
#ifndef OPENFSN_OFSL_CPP_CORE_NETWORK_QUIC_NETWORK_QUIC_CORE_H_
#define OPENFSN_OFSL_CPP_CORE_NETWORK_QUIC_NETWORK_QUIC_CORE_H_

// network_quic Core 占位头：Stage 2A 对齐生成 C ABI 锚点，真实 RFC 9000/9001/9221 实现在 Stage 2B 填充。

#include "../../c_api/ofsn_network_quic.h"
#include "../../runtime/ofsn_context.h"
#include "network_quic_wire.inc"

#include <cstdint>

namespace ofsl::network_quic {

ofsn_status_t connect(
    const ofsn_context_t* context,
    const std::uint8_t* endpoint,
    std::uint64_t endpoint_len,
    const std::uint8_t* options,
    std::uint64_t options_len,
    ofsn_quic_connection_t** out_handle) noexcept;

ofsn_status_t listen(
    const ofsn_context_t* context,
    const std::uint8_t* options,
    std::uint64_t options_len,
    ofsn_quic_listener_t** out_handle) noexcept;

ofsn_status_t accept(
    const ofsn_context_t* context,
    ofsn_quic_listener_t* listener,
    const std::uint8_t* timeout_ms,
    std::uint64_t timeout_ms_len,
    ofsn_quic_connection_t** out_handle) noexcept;

ofsn_status_t getConnectionInfo(
    const ofsn_context_t* context,
    ofsn_quic_connection_t* connection,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

ofsn_status_t openStream(
    const ofsn_context_t* context,
    ofsn_quic_connection_t* connection,
    std::int32_t bidirectional,
    ofsn_quic_stream_t** out_handle) noexcept;

ofsn_status_t acceptStream(
    const ofsn_context_t* context,
    ofsn_quic_connection_t* connection,
    const std::uint8_t* timeout_ms,
    std::uint64_t timeout_ms_len,
    ofsn_quic_stream_t** out_handle) noexcept;

ofsn_status_t streamRead(
    const ofsn_context_t* context,
    ofsn_quic_stream_t* stream,
    std::uint32_t max_bytes,
    const std::uint8_t* timeout_ms,
    std::uint64_t timeout_ms_len,
    std::uint8_t* out_info,
    std::uint64_t out_info_capacity,
    std::uint64_t* out_info_length,
    std::uint8_t* out_payload,
    std::uint64_t out_payload_capacity,
    std::uint64_t* out_payload_length) noexcept;

ofsn_status_t streamWrite(
    const ofsn_context_t* context,
    ofsn_quic_stream_t* stream,
    const std::uint8_t* data,
    std::uint64_t data_len,
    std::int32_t fin,
    const std::uint8_t* timeout_ms,
    std::uint64_t timeout_ms_len,
    std::uint32_t* out_value) noexcept;

ofsn_status_t streamDispose(ofsn_quic_stream_t* stream) noexcept;

ofsn_status_t sendDatagram(
    const ofsn_context_t* context,
    ofsn_quic_connection_t* connection,
    const std::uint8_t* data,
    std::uint64_t data_len) noexcept;

ofsn_status_t receiveDatagram(
    const ofsn_context_t* context,
    ofsn_quic_connection_t* connection,
    const std::uint8_t* timeout_ms,
    std::uint64_t timeout_ms_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

ofsn_status_t connectionClose(
    const ofsn_context_t* context,
    ofsn_quic_connection_t* connection,
    std::uint64_t app_error_code,
    const std::uint8_t* reason,
    std::uint64_t reason_len) noexcept;

ofsn_status_t connectionDispose(ofsn_quic_connection_t* connection) noexcept;

ofsn_status_t listenerDispose(ofsn_quic_listener_t* listener) noexcept;

}  // namespace ofsl::network_quic

#endif  // OPENFSN_OFSL_CPP_CORE_NETWORK_QUIC_NETWORK_QUIC_CORE_H_
