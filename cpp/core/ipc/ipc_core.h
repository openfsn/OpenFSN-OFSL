// @aiep ofsl-plan-0014-v222-async-model-and-stdlib-core#feature/wave1d-net-fs-tty-ipc-primitives
#ifndef OPENFSN_OFSL_CPP_CORE_IPC_IPC_CORE_H_
#define OPENFSN_OFSL_CPP_CORE_IPC_IPC_CORE_H_

// ipc 本地进程间命名管道 / UDS 通信与有界共享内存核心声明。

#include "../../c_api/ofsn_ipc.h"

#include <cstdint>

namespace ofsl::ipc {

struct IpcPeerCredentials final {
  std::uint64_t pid = 0U;
  std::uint64_t uid = 0U;
  std::uint64_t gid = 0U;
  bool authenticated = false;
};

ofsn_status_t listenEndpoint(
    const ofsn_context_t* context,
    const char* endpoint_name,
    std::uint64_t endpoint_name_len,
    ofsn_ipc_server_t** out_handle) noexcept;

ofsn_status_t acceptConnection(
    const ofsn_context_t* context,
    ofsn_ipc_server_t* server,
    std::uint32_t timeout_ms,
    ofsn_ipc_connection_t** out_handle) noexcept;

ofsn_status_t connectEndpoint(
    const ofsn_context_t* context,
    const char* endpoint_name,
    std::uint64_t endpoint_name_len,
    std::uint32_t timeout_ms,
    ofsn_ipc_connection_t** out_handle) noexcept;

ofsn_status_t getPeerCredentials(
    const ofsn_context_t* context,
    ofsn_ipc_connection_t* conn,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

ofsn_status_t sendMessage(
    const ofsn_context_t* context,
    ofsn_ipc_connection_t* conn,
    const std::uint8_t* payload,
    std::uint64_t payload_len,
    std::uint64_t* out_value) noexcept;

ofsn_status_t recvMessage(
    const ofsn_context_t* context,
    ofsn_ipc_connection_t* conn,
    std::uint64_t max_bytes,
    std::uint32_t timeout_ms,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

ofsn_status_t closeConnection(ofsn_ipc_connection_t* conn) noexcept;

ofsn_status_t closeServer(ofsn_ipc_server_t* server) noexcept;

ofsn_status_t shmCreate(
    const ofsn_context_t* context,
    const char* name,
    std::uint64_t name_len,
    std::uint64_t size_bytes,
    ofsn_ipc_shm_t** out_handle) noexcept;

ofsn_status_t shmOpen(
    const ofsn_context_t* context,
    const char* name,
    std::uint64_t name_len,
    ofsn_ipc_shm_t** out_handle) noexcept;

ofsn_status_t shmRead(
    const ofsn_context_t* context,
    ofsn_ipc_shm_t* shm,
    std::uint64_t offset,
    std::uint64_t length,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

ofsn_status_t shmWrite(
    const ofsn_context_t* context,
    ofsn_ipc_shm_t* shm,
    std::uint64_t offset,
    const std::uint8_t* data,
    std::uint64_t data_len,
    std::uint64_t* out_value) noexcept;

ofsn_status_t shmClose(ofsn_ipc_shm_t* shm) noexcept;

ofsn_status_t ipcOwnerCleanup() noexcept;

}  // namespace ofsl::ipc

#endif  // OPENFSN_OFSL_CPP_CORE_IPC_IPC_CORE_H_
