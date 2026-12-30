// @aiep ofsl-network-plan-0012-v2-17-awslc-llhttp-quic#feature/network-v217-quic-unit
// network_quic Core 入口：Native 走 libuv+ngtcp2+AWS-LC 实现，WASM 编译显式返回 OFSN_ERR_NOT_SUPPORTED。

#include "network_quic_core.h"

#if !defined(__EMSCRIPTEN__)

#include "network_quic_native.inc"

#else

namespace ofsl::network_quic {

ofsn_status_t connect(
    const ofsn_context_t*,
    const std::uint8_t*,
    std::uint64_t,
    const std::uint8_t*,
    std::uint64_t,
    ofsn_quic_connection_t** out_handle) noexcept {
  if (out_handle != nullptr) *out_handle = nullptr;
  return OFSN_ERR_NOT_SUPPORTED;
}

ofsn_status_t listen(
    const ofsn_context_t*,
    const std::uint8_t*,
    std::uint64_t,
    ofsn_quic_listener_t** out_handle) noexcept {
  if (out_handle != nullptr) *out_handle = nullptr;
  return OFSN_ERR_NOT_SUPPORTED;
}

ofsn_status_t accept(
    const ofsn_context_t*,
    ofsn_quic_listener_t*,
    const std::uint8_t*,
    std::uint64_t,
    ofsn_quic_connection_t** out_handle) noexcept {
  if (out_handle != nullptr) *out_handle = nullptr;
  return OFSN_ERR_NOT_SUPPORTED;
}

ofsn_status_t getConnectionInfo(
    const ofsn_context_t*,
    ofsn_quic_connection_t*,
    std::uint8_t*,
    std::uint64_t,
    std::uint64_t* out_len) noexcept {
  if (out_len != nullptr) *out_len = 0;
  return OFSN_ERR_NOT_SUPPORTED;
}

ofsn_status_t openStream(
    const ofsn_context_t*,
    ofsn_quic_connection_t*,
    std::int32_t,
    ofsn_quic_stream_t** out_handle) noexcept {
  if (out_handle != nullptr) *out_handle = nullptr;
  return OFSN_ERR_NOT_SUPPORTED;
}

ofsn_status_t acceptStream(
    const ofsn_context_t*,
    ofsn_quic_connection_t*,
    const std::uint8_t*,
    std::uint64_t,
    ofsn_quic_stream_t** out_handle) noexcept {
  if (out_handle != nullptr) *out_handle = nullptr;
  return OFSN_ERR_NOT_SUPPORTED;
}

ofsn_status_t streamRead(
    const ofsn_context_t*,
    ofsn_quic_stream_t*,
    std::uint32_t,
    const std::uint8_t*,
    std::uint64_t,
    std::uint8_t*,
    std::uint64_t,
    std::uint64_t* out_info_length,
    std::uint8_t*,
    std::uint64_t,
    std::uint64_t* out_payload_length) noexcept {
  if (out_info_length != nullptr) *out_info_length = 0;
  if (out_payload_length != nullptr) *out_payload_length = 0;
  return OFSN_ERR_NOT_SUPPORTED;
}

ofsn_status_t streamWrite(
    const ofsn_context_t*,
    ofsn_quic_stream_t*,
    const std::uint8_t*,
    std::uint64_t,
    std::int32_t,
    const std::uint8_t*,
    std::uint64_t,
    std::uint32_t* out_value) noexcept {
  if (out_value != nullptr) *out_value = 0;
  return OFSN_ERR_NOT_SUPPORTED;
}

ofsn_status_t streamDispose(ofsn_quic_stream_t*) noexcept {
  return OFSN_OK;
}

ofsn_status_t sendDatagram(
    const ofsn_context_t*,
    ofsn_quic_connection_t*,
    const std::uint8_t*,
    std::uint64_t) noexcept {
  return OFSN_ERR_NOT_SUPPORTED;
}

ofsn_status_t receiveDatagram(
    const ofsn_context_t*,
    ofsn_quic_connection_t*,
    const std::uint8_t*,
    std::uint64_t,
    std::uint8_t*,
    std::uint64_t,
    std::uint64_t* out_len) noexcept {
  if (out_len != nullptr) *out_len = 0;
  return OFSN_ERR_NOT_SUPPORTED;
}

ofsn_status_t connectionClose(
    const ofsn_context_t*,
    ofsn_quic_connection_t*,
    std::uint64_t,
    const std::uint8_t*,
    std::uint64_t) noexcept {
  return OFSN_ERR_NOT_SUPPORTED;
}

ofsn_status_t connectionDispose(ofsn_quic_connection_t*) noexcept {
  return OFSN_OK;
}

ofsn_status_t listenerDispose(ofsn_quic_listener_t*) noexcept {
  return OFSN_OK;
}

}  // namespace ofsl::network_quic

#endif
