// @aiep ofsl-plan-0014-v222-async-model-and-stdlib-core#feature/wave1d-net-fs-tty-ipc-primitives
// ipc 核心：统一严格校验端点名与共享内存名（[A-Za-z0-9._-]{1,64} 拒路径穿越），并桥接宿主 PAL 实现。

#include "ipc_core.h"

#include "../../pal/ipc/ipc_pal.hpp"

#include <cstddef>
#include <cstdint>

namespace ofsl::ipc {

ofsn_status_t generatedCanonicalEncodeIpcPeerCredentials(
    const IpcPeerCredentials& input,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept;

namespace {

[[nodiscard]] bool isValidIpcEndpointName(const char* name, std::uint64_t len) noexcept {
  if (name == nullptr || len == 0U || len > 64U) return false;
  if (len == 1U && name[0] == '.') return false;
  if (len == 2U && name[0] == '.' && name[1] == '.') return false;

  for (std::uint64_t i = 0; i < len; ++i) {
    const unsigned char c = static_cast<unsigned char>(name[i]);
    const bool ok = (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z')
        || (c >= '0' && c <= '9') || c == '.' || c == '_' || c == '-';
    if (!ok) return false;
    if (c == '.' && i + 1U < len && name[i + 1U] == '.') return false;
  }
  return true;
}

}  // namespace

ofsn_status_t listenEndpoint(
    const ofsn_context_t* context,
    const char* endpoint_name,
    std::uint64_t endpoint_name_len,
    ofsn_ipc_server_t** out_handle) noexcept {
  (void)context;
  if (out_handle == nullptr) return OFSN_ERR_NULL_PTR;
  *out_handle = nullptr;
#if defined(__EMSCRIPTEN__)
  (void)endpoint_name;
  (void)endpoint_name_len;
  return OFSN_ERR_NOT_SUPPORTED;
#else
  if (!isValidIpcEndpointName(endpoint_name, endpoint_name_len)) return OFSN_IPC_ERR_NAME_INVALID;
  return ofsl::pal::ipc::listenEndpoint(endpoint_name, endpoint_name_len, out_handle);
#endif
}

ofsn_status_t acceptConnection(
    const ofsn_context_t* context,
    ofsn_ipc_server_t* server,
    std::uint32_t timeout_ms,
    ofsn_ipc_connection_t** out_handle) noexcept {
  (void)context;
  return ofsl::pal::ipc::acceptConnection(server, timeout_ms, out_handle);
}

ofsn_status_t connectEndpoint(
    const ofsn_context_t* context,
    const char* endpoint_name,
    std::uint64_t endpoint_name_len,
    std::uint32_t timeout_ms,
    ofsn_ipc_connection_t** out_handle) noexcept {
  (void)context;
  if (out_handle == nullptr) return OFSN_ERR_NULL_PTR;
  *out_handle = nullptr;
#if defined(__EMSCRIPTEN__)
  (void)endpoint_name;
  (void)endpoint_name_len;
  (void)timeout_ms;
  return OFSN_ERR_NOT_SUPPORTED;
#else
  if (!isValidIpcEndpointName(endpoint_name, endpoint_name_len)) return OFSN_IPC_ERR_NAME_INVALID;
  return ofsl::pal::ipc::connectEndpoint(endpoint_name, endpoint_name_len, timeout_ms, out_handle);
#endif
}

ofsn_status_t getPeerCredentials(
    const ofsn_context_t* context,
    ofsn_ipc_connection_t* conn,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  (void)context;
  if (out_len == nullptr || (out_buf == nullptr && out_cap != 0U)) return OFSN_ERR_NULL_PTR;
  ofsl::pal::ipc::PalPeerCredentials palCreds{};
  const ofsn_status_t st = ofsl::pal::ipc::getPeerCredentials(conn, &palCreds);
  if (st != OFSN_OK) return st;
  IpcPeerCredentials creds{};
  creds.pid = palCreds.pid;
  creds.uid = palCreds.uid;
  creds.gid = palCreds.gid;
  creds.authenticated = palCreds.authenticated;
  return generatedCanonicalEncodeIpcPeerCredentials(creds, out_buf, out_cap, out_len);
}

ofsn_status_t sendMessage(
    const ofsn_context_t* context,
    ofsn_ipc_connection_t* conn,
    const std::uint8_t* payload,
    std::uint64_t payload_len,
    std::uint64_t* out_value) noexcept {
  (void)context;
  return ofsl::pal::ipc::sendMessage(conn, payload, payload_len, out_value);
}

ofsn_status_t recvMessage(
    const ofsn_context_t* context,
    ofsn_ipc_connection_t* conn,
    std::uint64_t max_bytes,
    std::uint32_t timeout_ms,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  (void)context;
  return ofsl::pal::ipc::recvMessage(conn, max_bytes, timeout_ms, out_buf, out_cap, out_len);
}

ofsn_status_t closeConnection(ofsn_ipc_connection_t* conn) noexcept {
  return ofsl::pal::ipc::closeConnection(conn);
}

ofsn_status_t closeServer(ofsn_ipc_server_t* server) noexcept {
  return ofsl::pal::ipc::closeServer(server);
}

ofsn_status_t shmCreate(
    const ofsn_context_t* context,
    const char* name,
    std::uint64_t name_len,
    std::uint64_t size_bytes,
    ofsn_ipc_shm_t** out_handle) noexcept {
  (void)context;
  if (out_handle == nullptr) return OFSN_ERR_NULL_PTR;
  *out_handle = nullptr;
#if defined(__EMSCRIPTEN__)
  (void)name;
  (void)name_len;
  (void)size_bytes;
  return OFSN_ERR_NOT_SUPPORTED;
#else
  if (!isValidIpcEndpointName(name, name_len)) return OFSN_IPC_ERR_NAME_INVALID;
  return ofsl::pal::ipc::shmCreate(name, name_len, size_bytes, out_handle);
#endif
}

ofsn_status_t shmOpen(
    const ofsn_context_t* context,
    const char* name,
    std::uint64_t name_len,
    ofsn_ipc_shm_t** out_handle) noexcept {
  (void)context;
  if (out_handle == nullptr) return OFSN_ERR_NULL_PTR;
  *out_handle = nullptr;
#if defined(__EMSCRIPTEN__)
  (void)name;
  (void)name_len;
  return OFSN_ERR_NOT_SUPPORTED;
#else
  if (!isValidIpcEndpointName(name, name_len)) return OFSN_IPC_ERR_NAME_INVALID;
  return ofsl::pal::ipc::shmOpen(name, name_len, out_handle);
#endif
}

ofsn_status_t shmRead(
    const ofsn_context_t* context,
    ofsn_ipc_shm_t* shm,
    std::uint64_t offset,
    std::uint64_t length,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  (void)context;
  return ofsl::pal::ipc::shmRead(shm, offset, length, out_buf, out_cap, out_len);
}

ofsn_status_t shmWrite(
    const ofsn_context_t* context,
    ofsn_ipc_shm_t* shm,
    std::uint64_t offset,
    const std::uint8_t* data,
    std::uint64_t data_len,
    std::uint64_t* out_value) noexcept {
  (void)context;
  return ofsl::pal::ipc::shmWrite(shm, offset, data, data_len, out_value);
}

ofsn_status_t shmClose(ofsn_ipc_shm_t* shm) noexcept {
  return ofsl::pal::ipc::shmClose(shm);
}

ofsn_status_t ipcOwnerCleanup() noexcept {
  return ofsl::pal::ipc::ownerCleanup();
}

}  // namespace ofsl::ipc
