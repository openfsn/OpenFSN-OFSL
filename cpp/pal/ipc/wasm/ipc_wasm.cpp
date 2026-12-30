// @aiep ofsl-plan-0014-v222-async-model-and-stdlib-core#feature/wave1d-net-fs-tty-ipc-primitives
// IPC WASM PAL：浏览器沙箱禁止原生命名管道、UDS 与系统共享内存，全部接口返回 OFSN_ERR_NOT_SUPPORTED (-5)。

#include "../ipc_pal.hpp"

namespace ofsl::pal::ipc {

ofsn_status_t listenEndpoint(const char* name, std::uint64_t nameLen, ofsn_ipc_server_t** outServer) noexcept {
  (void)name;
  (void)nameLen;
  if (outServer != nullptr) *outServer = nullptr;
  return OFSN_ERR_NOT_SUPPORTED;
}

ofsn_status_t acceptConnection(ofsn_ipc_server_t* server, std::uint32_t timeoutMs, ofsn_ipc_connection_t** outConn) noexcept {
  (void)server;
  (void)timeoutMs;
  if (outConn != nullptr) *outConn = nullptr;
  return OFSN_ERR_NOT_SUPPORTED;
}

ofsn_status_t connectEndpoint(const char* name, std::uint64_t nameLen, std::uint32_t timeoutMs, ofsn_ipc_connection_t** outConn) noexcept {
  (void)name;
  (void)nameLen;
  (void)timeoutMs;
  if (outConn != nullptr) *outConn = nullptr;
  return OFSN_ERR_NOT_SUPPORTED;
}

ofsn_status_t getPeerCredentials(ofsn_ipc_connection_t* conn, PalPeerCredentials* outCreds) noexcept {
  (void)conn;
  if (outCreds != nullptr) *outCreds = PalPeerCredentials{};
  return OFSN_ERR_NOT_SUPPORTED;
}

ofsn_status_t sendMessage(ofsn_ipc_connection_t* conn, const std::uint8_t* payload, std::uint64_t payloadLen, std::uint64_t* outWritten) noexcept {
  (void)conn;
  (void)payload;
  (void)payloadLen;
  if (outWritten != nullptr) *outWritten = 0U;
  return OFSN_ERR_NOT_SUPPORTED;
}

ofsn_status_t recvMessage(ofsn_ipc_connection_t* conn, std::uint64_t maxBytes, std::uint32_t timeoutMs, std::uint8_t* outBuf, std::uint64_t outCap, std::uint64_t* outLen) noexcept {
  (void)conn;
  (void)maxBytes;
  (void)timeoutMs;
  (void)outBuf;
  (void)outCap;
  if (outLen != nullptr) *outLen = 0U;
  return OFSN_ERR_NOT_SUPPORTED;
}

ofsn_status_t closeConnection(ofsn_ipc_connection_t* conn) noexcept {
  (void)conn;
  return OFSN_ERR_NOT_SUPPORTED;
}

ofsn_status_t closeServer(ofsn_ipc_server_t* server) noexcept {
  (void)server;
  return OFSN_ERR_NOT_SUPPORTED;
}

ofsn_status_t shmCreate(const char* name, std::uint64_t nameLen, std::uint64_t sizeBytes, ofsn_ipc_shm_t** outShm) noexcept {
  (void)name;
  (void)nameLen;
  (void)sizeBytes;
  if (outShm != nullptr) *outShm = nullptr;
  return OFSN_ERR_NOT_SUPPORTED;
}

ofsn_status_t shmOpen(const char* name, std::uint64_t nameLen, ofsn_ipc_shm_t** outShm) noexcept {
  (void)name;
  (void)nameLen;
  if (outShm != nullptr) *outShm = nullptr;
  return OFSN_ERR_NOT_SUPPORTED;
}

ofsn_status_t shmRead(ofsn_ipc_shm_t* shm, std::uint64_t offset, std::uint64_t length, std::uint8_t* outBuf, std::uint64_t outCap, std::uint64_t* outLen) noexcept {
  (void)shm;
  (void)offset;
  (void)length;
  (void)outBuf;
  (void)outCap;
  if (outLen != nullptr) *outLen = 0U;
  return OFSN_ERR_NOT_SUPPORTED;
}

ofsn_status_t shmWrite(ofsn_ipc_shm_t* shm, std::uint64_t offset, const std::uint8_t* data, std::uint64_t dataLen, std::uint64_t* outWritten) noexcept {
  (void)shm;
  (void)offset;
  (void)data;
  (void)dataLen;
  if (outWritten != nullptr) *outWritten = 0U;
  return OFSN_ERR_NOT_SUPPORTED;
}

ofsn_status_t shmClose(ofsn_ipc_shm_t* shm) noexcept {
  (void)shm;
  return OFSN_ERR_NOT_SUPPORTED;
}

// WASM 实例 teardown 清理空句柄表必须幂等成功，避免 runtime 卸载模块时误报 -5。
ofsn_status_t ownerCleanup() noexcept {
  return OFSN_OK;
}

}  // namespace ofsl::pal::ipc
