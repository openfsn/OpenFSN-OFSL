// @aiep ofsl-plan-0014-v222-async-model-and-stdlib-core#feature/wave1d-net-fs-tty-ipc-primitives
#ifndef OPENFSN_OFSL_CPP_PAL_IPC_IPC_PAL_HPP_
#define OPENFSN_OFSL_CPP_PAL_IPC_IPC_PAL_HPP_

// IPC 平台抽象层接口：统一承载 Windows Named Pipe / POSIX UDS 对端鉴权通信与有界共享内存（<= 64 MiB）。

#include "../../c_api/ofsn_ipc.h"

#include <cstdint>

namespace ofsl::pal::ipc {

inline constexpr std::uint64_t kIpcMaxMessageBytes = 16ULL * 1024ULL * 1024ULL;
inline constexpr std::uint64_t kIpcMaxShmBytes = 64ULL * 1024ULL * 1024ULL;

struct PalPeerCredentials final {
  std::uint64_t pid = 0U;
  std::uint64_t uid = 0U;
  std::uint64_t gid = 0U;
  bool authenticated = false;
};

ofsn_status_t listenEndpoint(
    const char* name,
    std::uint64_t nameLen,
    ofsn_ipc_server_t** outServer) noexcept;

ofsn_status_t acceptConnection(
    ofsn_ipc_server_t* server,
    std::uint32_t timeoutMs,
    ofsn_ipc_connection_t** outConn) noexcept;

ofsn_status_t connectEndpoint(
    const char* name,
    std::uint64_t nameLen,
    std::uint32_t timeoutMs,
    ofsn_ipc_connection_t** outConn) noexcept;

ofsn_status_t getPeerCredentials(
    ofsn_ipc_connection_t* conn,
    PalPeerCredentials* outCreds) noexcept;

ofsn_status_t sendMessage(
    ofsn_ipc_connection_t* conn,
    const std::uint8_t* payload,
    std::uint64_t payloadLen,
    std::uint64_t* outWritten) noexcept;

ofsn_status_t recvMessage(
    ofsn_ipc_connection_t* conn,
    std::uint64_t maxBytes,
    std::uint32_t timeoutMs,
    std::uint8_t* outBuf,
    std::uint64_t outCap,
    std::uint64_t* outLen) noexcept;

ofsn_status_t closeConnection(ofsn_ipc_connection_t* conn) noexcept;
ofsn_status_t closeServer(ofsn_ipc_server_t* server) noexcept;

ofsn_status_t shmCreate(
    const char* name,
    std::uint64_t nameLen,
    std::uint64_t sizeBytes,
    ofsn_ipc_shm_t** outShm) noexcept;

ofsn_status_t shmOpen(
    const char* name,
    std::uint64_t nameLen,
    ofsn_ipc_shm_t** outShm) noexcept;

ofsn_status_t shmRead(
    ofsn_ipc_shm_t* shm,
    std::uint64_t offset,
    std::uint64_t length,
    std::uint8_t* outBuf,
    std::uint64_t outCap,
    std::uint64_t* outLen) noexcept;

ofsn_status_t shmWrite(
    ofsn_ipc_shm_t* shm,
    std::uint64_t offset,
    const std::uint8_t* data,
    std::uint64_t dataLen,
    std::uint64_t* outWritten) noexcept;

ofsn_status_t shmClose(ofsn_ipc_shm_t* shm) noexcept;
ofsn_status_t ownerCleanup() noexcept;

}  // namespace ofsl::pal::ipc

#endif  // OPENFSN_OFSL_CPP_PAL_IPC_IPC_PAL_HPP_
