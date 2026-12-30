// @aiep ofsl-plan-0014-v222-async-model-and-stdlib-core#feature/wave1d-net-fs-tty-ipc-primitives
// IPC Windows PAL：Named Pipe（FILE_FLAG_FIRST_PIPE_INSTANCE + PIPE_REJECT_REMOTE_CLIENTS + 私有 DACL + PID 鉴权）与 Local 共享内存。

#include "../ipc_pal.hpp"

#if defined(_WIN32)
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#include <aclapi.h>

#include <atomic>
#include <chrono>
#include <condition_variable>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <memory>
#include <mutex>
#include <new>
#include <string>
#include <vector>

namespace ofsl::pal::ipc {
namespace {

constexpr std::size_t kMaxHandlesPerTable = 1024U;
constexpr DWORD kPipeBufferBytes = 65536U;
constexpr std::uint64_t kShmHeaderBytes = 8U;

// 构造仅允许当前登录用户完全控制的私有 SECURITY_ATTRIBUTES，拒绝跨用户/低权限访问。
struct PrivateSecurityDescriptor final {
  SECURITY_ATTRIBUTES attrs{};
  SECURITY_DESCRIPTOR sd{};
  PACL dacl = nullptr;
  std::vector<std::uint8_t> tokenBuf;
  bool valid = false;

  PrivateSecurityDescriptor() noexcept {
    HANDLE token = nullptr;
    try {
      if (OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &token) == 0) return;
      DWORD needed = 0U;
      (void)GetTokenInformation(token, TokenUser, nullptr, 0U, &needed);
      if (needed == 0U) {
        CloseHandle(token);
        return;
      }
      tokenBuf.resize(needed);
      if (GetTokenInformation(token, TokenUser, tokenBuf.data(), needed, &needed) == 0) {
        CloseHandle(token);
        return;
      }
      CloseHandle(token);
      token = nullptr;

      auto* user = reinterpret_cast<TOKEN_USER*>(tokenBuf.data());
      EXPLICIT_ACCESSW ea{};
      ea.grfAccessPermissions = GENERIC_ALL;
      ea.grfAccessMode = SET_ACCESS;
      ea.grfInheritance = NO_INHERITANCE;
      ea.Trustee.TrusteeForm = TRUSTEE_IS_SID;
      ea.Trustee.TrusteeType = TRUSTEE_IS_USER;
      ea.Trustee.ptstrName = static_cast<LPWSTR>(user->User.Sid);

      if (SetEntriesInAclW(1U, &ea, nullptr, &dacl) != ERROR_SUCCESS || dacl == nullptr) {
        return;
      }
      if (InitializeSecurityDescriptor(&sd, SECURITY_DESCRIPTOR_REVISION) == 0
          || SetSecurityDescriptorDacl(&sd, TRUE, dacl, FALSE) == 0) {
        return;
      }
      attrs.nLength = sizeof(SECURITY_ATTRIBUTES);
      attrs.lpSecurityDescriptor = &sd;
      attrs.bInheritHandle = FALSE;
      valid = true;
    } catch (...) {
      if (token != nullptr) CloseHandle(token);
      valid = false;
    }
  }

  ~PrivateSecurityDescriptor() noexcept {
    if (dacl != nullptr) {
      LocalFree(dacl);
      dacl = nullptr;
    }
  }
};

[[nodiscard]] std::wstring makeWidePrefixedName(const wchar_t* prefix, const char* name, std::uint64_t len) {
  std::wstring out(prefix);
  out.reserve(out.size() + static_cast<std::size_t>(len));
  for (std::uint64_t i = 0; i < len; ++i) {
    out.push_back(static_cast<wchar_t>(static_cast<unsigned char>(name[i])));
  }
  return out;
}

[[nodiscard]] HANDLE createPipeInstance(const std::wstring& pipeName, bool firstInstance, DWORD* outErr) noexcept {
  PrivateSecurityDescriptor sec;
  if (!sec.valid) {
    if (outErr != nullptr) *outErr = ERROR_ACCESS_DENIED;
    return INVALID_HANDLE_VALUE;
  }
  DWORD openMode = PIPE_ACCESS_DUPLEX | FILE_FLAG_OVERLAPPED;
  if (firstInstance) openMode |= FILE_FLAG_FIRST_PIPE_INSTANCE;
  const DWORD pipeMode = PIPE_TYPE_BYTE | PIPE_READMODE_BYTE | PIPE_WAIT | PIPE_REJECT_REMOTE_CLIENTS;
  HANDLE h = CreateNamedPipeW(
      pipeName.c_str(),
      openMode,
      pipeMode,
      PIPE_UNLIMITED_INSTANCES,
      kPipeBufferBytes,
      kPipeBufferBytes,
      0U,
      &sec.attrs);
  if (h == INVALID_HANDLE_VALUE && outErr != nullptr) {
    *outErr = GetLastError();
  }
  return h;
}

// 统一异步命名管道定长读写（支持 cancelEvent 毫秒级打断唤醒与剩余超时收敛）。
[[nodiscard]] ofsn_status_t overlappedTransferExact(
    bool isWrite,
    HANDLE hPipe,
    HANDLE cancelEv,
    const std::atomic<bool>& closing,
    void* buf,
    std::size_t length,
    std::uint32_t timeoutMs,
    std::size_t* outTransferred) noexcept {
  if (outTransferred != nullptr) *outTransferred = 0U;
  if (length == 0U) return OFSN_OK;
  HANDLE ev = CreateEventW(nullptr, TRUE, FALSE, nullptr);
  if (ev == nullptr) return OFSN_IPC_ERR_IO_ERROR;

  const auto deadline = std::chrono::steady_clock::now() + std::chrono::milliseconds(timeoutMs);
  std::size_t offset = 0U;
  ofsn_status_t result = OFSN_OK;
  auto* rawBytes = static_cast<std::uint8_t*>(buf);

  while (offset < length) {
    if (closing.load(std::memory_order_acquire)) {
      result = OFSN_ERR_NOT_INITIALIZED;
      break;
    }
    ResetEvent(ev);
    OVERLAPPED ov{};
    ov.hEvent = ev;
    const std::size_t rem = length - offset;
    const DWORD chunk = (rem > 65536U) ? 65536U : static_cast<DWORD>(rem);
    DWORD xfer = 0U;
    const BOOL ok = isWrite
        ? WriteFile(hPipe, rawBytes + offset, chunk, &xfer, &ov)
        : ReadFile(hPipe, rawBytes + offset, chunk, &xfer, &ov);
    if (!ok) {
      if (GetLastError() != ERROR_IO_PENDING) {
        result = closing.load(std::memory_order_acquire) ? OFSN_ERR_NOT_INITIALIZED : OFSN_IPC_ERR_IO_ERROR;
        break;
      }
      const auto now = std::chrono::steady_clock::now();
      if (now >= deadline) {
        CancelIoEx(hPipe, &ov);
        DWORD dummy = 0U;
        (void)GetOverlappedResult(hPipe, &ov, &dummy, TRUE);
        result = closing.load(std::memory_order_acquire) ? OFSN_ERR_NOT_INITIALIZED : OFSN_IPC_ERR_TIMEOUT;
        break;
      }
      const auto remMs = std::chrono::duration_cast<std::chrono::milliseconds>(deadline - now).count();
      const DWORD waitMs = (remMs <= 0) ? 1U : static_cast<DWORD>(remMs);
      HANDLE waitHandles[2]{ev, cancelEv};
      const DWORD waited = WaitForMultipleObjects(cancelEv != nullptr ? 2U : 1U, waitHandles, FALSE, waitMs);
      if (waited == WAIT_OBJECT_0 + 1U) {
        CancelIoEx(hPipe, &ov);
        DWORD dummy = 0U;
        (void)GetOverlappedResult(hPipe, &ov, &dummy, TRUE);
        result = OFSN_ERR_NOT_INITIALIZED;
        break;
      }
      if (waited == WAIT_TIMEOUT) {
        CancelIoEx(hPipe, &ov);
        if (GetOverlappedResult(hPipe, &ov, &xfer, TRUE) == 0 || xfer == 0U) {
          result = closing.load(std::memory_order_acquire) ? OFSN_ERR_NOT_INITIALIZED : OFSN_IPC_ERR_TIMEOUT;
          break;
        }
      } else if (waited != WAIT_OBJECT_0 || GetOverlappedResult(hPipe, &ov, &xfer, FALSE) == 0) {
        result = closing.load(std::memory_order_acquire) ? OFSN_ERR_NOT_INITIALIZED : OFSN_IPC_ERR_IO_ERROR;
        break;
      }
    }
    if (xfer == 0U) {
      result = closing.load(std::memory_order_acquire) ? OFSN_ERR_NOT_INITIALIZED : OFSN_IPC_ERR_IO_ERROR;
      break;
    }
    offset += xfer;
  }

  if (outTransferred != nullptr) *outTransferred = offset;
  CloseHandle(ev);
  return result;
}

struct ServerRecord final {
  std::mutex mutex;
  std::condition_variable cv;
  std::wstring pipeName;
  HANDLE pendingPipe = INVALID_HANDLE_VALUE;
  HANDLE cancelEvent = nullptr;
  std::atomic<bool> closing{false};
  std::uint32_t inFlight = 0U;
  bool acceptBusy = false;

  void requestClose() noexcept {
    {
      std::lock_guard<std::mutex> lock(mutex);
      closing.store(true, std::memory_order_release);
      if (cancelEvent != nullptr) (void)SetEvent(cancelEvent);
      if (pendingPipe != INVALID_HANDLE_VALUE) {
        (void)CancelIoEx(pendingPipe, nullptr);
        if (inFlight == 0U) {
          CloseHandle(pendingPipe);
          pendingPipe = INVALID_HANDLE_VALUE;
        }
      }
    }
    cv.notify_all();
  }

  ~ServerRecord() noexcept {
    requestClose();
    if (pendingPipe != INVALID_HANDLE_VALUE) {
      CloseHandle(pendingPipe);
      pendingPipe = INVALID_HANDLE_VALUE;
    }
    if (cancelEvent != nullptr) {
      CloseHandle(cancelEvent);
      cancelEvent = nullptr;
    }
  }
};

struct ConnectionRecord final {
  std::mutex mutex;
  std::condition_variable cv;
  HANDLE pipe = INVALID_HANDLE_VALUE;
  HANDLE cancelEvent = nullptr;
  bool isServerSide = false;
  PalPeerCredentials creds{};
  std::vector<std::uint8_t> pendingFrame;
  bool hasPendingFrame = false;
  std::atomic<bool> closing{false};
  std::uint32_t inFlight = 0U;
  bool readBusy = false;
  bool writeBusy = false;

  void closePipeLocked() noexcept {
    if (pipe != INVALID_HANDLE_VALUE) {
      (void)CancelIoEx(pipe, nullptr);
      if (isServerSide) {
        (void)DisconnectNamedPipe(pipe);
      }
      CloseHandle(pipe);
      pipe = INVALID_HANDLE_VALUE;
    }
  }

  void requestClose() noexcept {
    {
      std::lock_guard<std::mutex> lock(mutex);
      closing.store(true, std::memory_order_release);
      if (cancelEvent != nullptr) (void)SetEvent(cancelEvent);
      if (pipe != INVALID_HANDLE_VALUE) {
        (void)CancelIoEx(pipe, nullptr);
        if (inFlight == 0U) {
          closePipeLocked();
        }
      }
      pendingFrame.clear();
      hasPendingFrame = false;
    }
    cv.notify_all();
  }

  struct FlightGuard final {
    ConnectionRecord* rec;
    bool ConnectionRecord::* busyFlag;
    ~FlightGuard() noexcept {
      {
        std::lock_guard<std::mutex> lock(rec->mutex);
        rec->*busyFlag = false;
        if (rec->inFlight > 0U) --rec->inFlight;
        if (rec->closing.load(std::memory_order_acquire) && rec->inFlight == 0U) {
          rec->closePipeLocked();
        }
      }
      rec->cv.notify_all();
    }
  };

  ~ConnectionRecord() noexcept {
    requestClose();
    closePipeLocked();
    if (cancelEvent != nullptr) {
      CloseHandle(cancelEvent);
      cancelEvent = nullptr;
    }
  }
};

struct ShmRecord final {
  std::mutex mutex;
  HANDLE mapHandle = nullptr;
  std::uint8_t* viewPtr = nullptr;
  std::uint64_t payloadSize = 0U;
  bool closed = false;

  void closeResources() noexcept {
    if (closed) return;
    closed = true;
    if (viewPtr != nullptr) {
      UnmapViewOfFile(viewPtr);
      viewPtr = nullptr;
    }
    if (mapHandle != nullptr) {
      CloseHandle(mapHandle);
      mapHandle = nullptr;
    }
    payloadSize = 0U;
  }

  void requestClose() noexcept {
    std::lock_guard<std::mutex> lock(mutex);
    closeResources();
  }

  ~ShmRecord() noexcept { closeResources(); }
};

constexpr std::uint32_t kMaxGeneration = (sizeof(std::uintptr_t) >= 8U) ? 0xffffffffU : 0xffffU;

template <typename RecordT, typename HandleT>
class HandleRegistry final {
public:
  struct Slot final {
    std::uint32_t generation = 1U;
    std::shared_ptr<RecordT> record;
  };

  ofsn_status_t insert(std::shared_ptr<RecordT> rec, HandleT** outHandle) {
    std::lock_guard<std::mutex> lock(mutex_);
    for (std::size_t i = 0; i < slots_.size(); ++i) {
      if (!slots_[i].record) {
        slots_[i].record = std::move(rec);
        *outHandle = encode(static_cast<std::uint32_t>(i), slots_[i].generation);
        return OFSN_OK;
      }
    }
    if (slots_.size() >= kMaxHandlesPerTable) return OFSN_IPC_ERR_LIMIT_EXCEEDED;
    const auto idx = static_cast<std::uint32_t>(slots_.size());
    slots_.push_back(Slot{1U, std::move(rec)});
    *outHandle = encode(idx, 1U);
    return OFSN_OK;
  }

  std::shared_ptr<RecordT> lookup(HandleT* handle) noexcept {
    std::uint32_t idx = 0U;
    std::uint32_t gen = 0U;
    if (!decode(handle, &idx, &gen)) return {};
    std::lock_guard<std::mutex> lock(mutex_);
    if (idx >= slots_.size() || slots_[idx].generation != gen || !slots_[idx].record) return {};
    return slots_[idx].record;
  }

  void eraseAndClose(HandleT* handle) noexcept {
    std::uint32_t idx = 0U;
    std::uint32_t gen = 0U;
    if (!decode(handle, &idx, &gen)) return;
    std::shared_ptr<RecordT> target;
    {
      std::lock_guard<std::mutex> lock(mutex_);
      if (idx < slots_.size() && slots_[idx].generation == gen && slots_[idx].record) {
        target = std::move(slots_[idx].record);
        slots_[idx].generation = (slots_[idx].generation >= kMaxGeneration) ? 1U : (slots_[idx].generation + 1U);
      }
    }
    if (target) {
      target->requestClose();
    }
  }

  void clearAll() noexcept {
    // 零堆分配逐槽摘除并立即触发非阻塞唤醒关闭，免疫 noexcept OOM 与 30s 互锁假死。
    for (;;) {
      std::shared_ptr<RecordT> target;
      {
        std::lock_guard<std::mutex> lock(mutex_);
        for (auto& slot : slots_) {
          if (slot.record) {
            target = std::move(slot.record);
            slot.generation = (slot.generation >= kMaxGeneration) ? 1U : (slot.generation + 1U);
            break;
          }
        }
      }
      if (!target) break;
      target->requestClose();
    }
  }

private:
  static HandleT* encode(std::uint32_t idx, std::uint32_t gen) noexcept {
    if constexpr (sizeof(std::uintptr_t) >= 8U) {
      const std::uintptr_t raw = (static_cast<std::uintptr_t>(gen) << 32U)
          | static_cast<std::uintptr_t>(idx + 1U);
      return reinterpret_cast<HandleT*>(raw);
    } else {
      const std::uintptr_t raw = (static_cast<std::uintptr_t>(gen & 0xffffU) << 16U)
          | static_cast<std::uintptr_t>((idx + 1U) & 0xffffU);
      return reinterpret_cast<HandleT*>(raw);
    }
  }

  static bool decode(HandleT* handle, std::uint32_t* idx, std::uint32_t* gen) noexcept {
    const auto raw = reinterpret_cast<std::uintptr_t>(handle);
    if (raw == 0U) return false;
    std::uint32_t low = 0U;
    std::uint32_t high = 0U;
    if constexpr (sizeof(std::uintptr_t) >= 8U) {
      low = static_cast<std::uint32_t>(raw & 0xffffffffULL);
      high = static_cast<std::uint32_t>((raw >> 32U) & 0xffffffffULL);
    } else {
      low = static_cast<std::uint32_t>(raw & 0xffffU);
      high = static_cast<std::uint32_t>((raw >> 16U) & 0xffffU);
    }
    if (low == 0U || high == 0U) return false;
    *idx = low - 1U;
    *gen = high;
    return true;
  }

  std::mutex mutex_;
  std::vector<Slot> slots_;
};

HandleRegistry<ServerRecord, ofsn_ipc_server_t>& serverRegistry() {
  static HandleRegistry<ServerRecord, ofsn_ipc_server_t> reg;
  return reg;
}

HandleRegistry<ConnectionRecord, ofsn_ipc_connection_t>& connectionRegistry() {
  static HandleRegistry<ConnectionRecord, ofsn_ipc_connection_t> reg;
  return reg;
}

HandleRegistry<ShmRecord, ofsn_ipc_shm_t>& shmRegistry() {
  static HandleRegistry<ShmRecord, ofsn_ipc_shm_t> reg;
  return reg;
}

}  // namespace

ofsn_status_t listenEndpoint(
    const char* name,
    std::uint64_t nameLen,
    ofsn_ipc_server_t** outServer) noexcept {
  if (outServer == nullptr) return OFSN_ERR_NULL_PTR;
  *outServer = nullptr;
  try {
    const std::wstring pipeName = makeWidePrefixedName(L"\\\\.\\pipe\\ofsl-ipc-", name, nameLen);
    DWORD err = 0U;
    HANDLE hPipe = createPipeInstance(pipeName, true, &err);
    if (hPipe == INVALID_HANDLE_VALUE) {
      if (err == ERROR_ACCESS_DENIED || err == ERROR_ALREADY_EXISTS || err == ERROR_PIPE_BUSY) {
        return OFSN_IPC_ERR_ENDPOINT_EXISTS;
      }
      return OFSN_IPC_ERR_IO_ERROR;
    }
    HANDLE cancelEv = CreateEventW(nullptr, TRUE, FALSE, nullptr);
    if (cancelEv == nullptr) {
      CloseHandle(hPipe);
      return OFSN_IPC_ERR_IO_ERROR;
    }
    auto rec = std::make_shared<ServerRecord>();
    rec->pipeName = pipeName;
    rec->pendingPipe = hPipe;
    rec->cancelEvent = cancelEv;
    return serverRegistry().insert(std::move(rec), outServer);
  } catch (const std::bad_alloc&) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (...) {
    return OFSN_IPC_ERR_IO_ERROR;
  }
}

ofsn_status_t acceptConnection(
    ofsn_ipc_server_t* server,
    std::uint32_t timeoutMs,
    ofsn_ipc_connection_t** outConn) noexcept {
  if (outConn == nullptr) return OFSN_ERR_NULL_PTR;
  *outConn = nullptr;
  auto srv = serverRegistry().lookup(server);
  if (!srv) return OFSN_ERR_NOT_INITIALIZED;

  try {
    HANDLE pipe = INVALID_HANDLE_VALUE;
    HANDLE cancelEv = nullptr;
    std::wstring pipeNameCopy;
    {
      std::unique_lock<std::mutex> lock(srv->mutex);
      srv->cv.wait(lock, [&] {
        return !srv->acceptBusy || srv->closing.load(std::memory_order_acquire);
      });
      if (srv->closing.load(std::memory_order_acquire) || srv->pendingPipe == INVALID_HANDLE_VALUE) {
        return OFSN_ERR_NOT_INITIALIZED;
      }
      srv->acceptBusy = true;
      ++srv->inFlight;
      pipe = srv->pendingPipe;
      cancelEv = srv->cancelEvent;
      pipeNameCopy = srv->pipeName;
    }

    // RAII 守卫保证任意提前退出路径均在短临界区释放 inFlight；若已关闭且为最后退出的线程，负责关闭底层句柄。
    bool flightReleased = false;
    struct AcceptFlightGuard final {
      ServerRecord* rec;
      bool& released;
      ~AcceptFlightGuard() noexcept {
        if (released) return;
        {
          std::lock_guard<std::mutex> lock(rec->mutex);
          rec->acceptBusy = false;
          if (rec->inFlight > 0U) --rec->inFlight;
          if (rec->closing.load(std::memory_order_acquire) && rec->inFlight == 0U
              && rec->pendingPipe != INVALID_HANDLE_VALUE) {
            CloseHandle(rec->pendingPipe);
            rec->pendingPipe = INVALID_HANDLE_VALUE;
          }
        }
        rec->cv.notify_all();
      }
    } flightGuard{srv.get(), flightReleased};

    HANDLE ev = CreateEventW(nullptr, TRUE, FALSE, nullptr);
    if (ev == nullptr) return OFSN_IPC_ERR_IO_ERROR;
    OVERLAPPED ov{};
    ov.hEvent = ev;

    BOOL connected = ConnectNamedPipe(pipe, &ov);
    ofsn_status_t waitStatus = OFSN_OK;
    if (!connected) {
      const DWORD err = GetLastError();
      if (err == ERROR_PIPE_CONNECTED) {
        connected = TRUE;
      } else if (err == ERROR_IO_PENDING) {
        const DWORD waitMs = (timeoutMs == 0U) ? 30000U : timeoutMs;
        HANDLE waitHandles[2]{ev, cancelEv};
        const DWORD count = (cancelEv != nullptr) ? 2U : 1U;
        const DWORD waited = WaitForMultipleObjects(count, waitHandles, FALSE, waitMs);
        if (waited == WAIT_OBJECT_0 + 1U) {
          CancelIoEx(pipe, &ov);
          DWORD dummy = 0U;
          (void)GetOverlappedResult(pipe, &ov, &dummy, TRUE);
          waitStatus = OFSN_ERR_NOT_INITIALIZED;
        } else if (waited == WAIT_TIMEOUT) {
          CancelIoEx(pipe, &ov);
          DWORD dummy = 0U;
          if (GetOverlappedResult(pipe, &ov, &dummy, TRUE) != 0) {
            connected = TRUE;
          } else {
            waitStatus = srv->closing.load(std::memory_order_acquire)
                ? OFSN_ERR_NOT_INITIALIZED
                : OFSN_IPC_ERR_TIMEOUT;
          }
        } else if (waited == WAIT_OBJECT_0) {
          DWORD dummy = 0U;
          if (GetOverlappedResult(pipe, &ov, &dummy, FALSE) != 0) {
            connected = TRUE;
          } else {
            waitStatus = srv->closing.load(std::memory_order_acquire)
                ? OFSN_ERR_NOT_INITIALIZED
                : OFSN_IPC_ERR_IO_ERROR;
          }
        } else {
          waitStatus = OFSN_IPC_ERR_IO_ERROR;
        }
      } else {
        waitStatus = srv->closing.load(std::memory_order_acquire)
            ? OFSN_ERR_NOT_INITIALIZED
            : OFSN_IPC_ERR_IO_ERROR;
      }
    }
    CloseHandle(ev);
    if (!connected) return waitStatus != OFSN_OK ? waitStatus : OFSN_IPC_ERR_IO_ERROR;

    DWORD nextErr = 0U;
    HANDLE nextPipe = srv->closing.load(std::memory_order_acquire)
        ? INVALID_HANDLE_VALUE
        : createPipeInstance(pipeNameCopy, false, &nextErr);

    bool rejectedOnClose = false;
    {
      std::lock_guard<std::mutex> lock(srv->mutex);
      srv->acceptBusy = false;
      if (srv->inFlight > 0U) --srv->inFlight;
      if (srv->closing.load(std::memory_order_acquire)) {
        rejectedOnClose = true;
        srv->pendingPipe = INVALID_HANDLE_VALUE;
      } else {
        srv->pendingPipe = nextPipe;
        nextPipe = INVALID_HANDLE_VALUE;
      }
      flightReleased = true;
    }
    srv->cv.notify_all();

    if (nextPipe != INVALID_HANDLE_VALUE) CloseHandle(nextPipe);
    if (rejectedOnClose) {
      DisconnectNamedPipe(pipe);
      CloseHandle(pipe);
      return OFSN_ERR_NOT_INITIALIZED;
    }

    ULONG clientPid = 0U;
    if (GetNamedPipeClientProcessId(pipe, &clientPid) == 0 || clientPid == 0U) {
      DisconnectNamedPipe(pipe);
      CloseHandle(pipe);
      return OFSN_IPC_ERR_PEER_AUTH_FAILED;
    }

    HANDLE connCancelEv = CreateEventW(nullptr, TRUE, FALSE, nullptr);
    if (connCancelEv == nullptr) {
      DisconnectNamedPipe(pipe);
      CloseHandle(pipe);
      return OFSN_IPC_ERR_IO_ERROR;
    }

    auto conn = std::make_shared<ConnectionRecord>();
    conn->pipe = pipe;
    conn->cancelEvent = connCancelEv;
    conn->isServerSide = true;
    conn->creds.pid = static_cast<std::uint64_t>(clientPid);
    conn->creds.uid = 0U;
    conn->creds.gid = 0U;
    conn->creds.authenticated = true;
    return connectionRegistry().insert(std::move(conn), outConn);
  } catch (const std::bad_alloc&) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (...) {
    return OFSN_IPC_ERR_IO_ERROR;
  }
}

ofsn_status_t connectEndpoint(
    const char* name,
    std::uint64_t nameLen,
    std::uint32_t timeoutMs,
    ofsn_ipc_connection_t** outConn) noexcept {
  if (outConn == nullptr) return OFSN_ERR_NULL_PTR;
  *outConn = nullptr;
  try {
    const std::wstring pipeName = makeWidePrefixedName(L"\\\\.\\pipe\\ofsl-ipc-", name, nameLen);
    const std::uint32_t effectiveTimeout = (timeoutMs == 0U) ? 30000U : timeoutMs;
    const auto deadline = std::chrono::steady_clock::now() + std::chrono::milliseconds(effectiveTimeout);

    HANDLE hPipe = INVALID_HANDLE_VALUE;
    for (;;) {
      hPipe = CreateFileW(
          pipeName.c_str(),
          GENERIC_READ | GENERIC_WRITE,
          0U,
          nullptr,
          OPEN_EXISTING,
          FILE_FLAG_OVERLAPPED | SECURITY_SQOS_PRESENT | SECURITY_IDENTIFICATION,
          nullptr);
      if (hPipe != INVALID_HANDLE_VALUE) break;
      const DWORD err = GetLastError();
      if (err != ERROR_PIPE_BUSY) {
        return OFSN_IPC_ERR_IO_ERROR;
      }
      const auto now = std::chrono::steady_clock::now();
      if (now >= deadline) return OFSN_IPC_ERR_TIMEOUT;
      const auto remMs = std::chrono::duration_cast<std::chrono::milliseconds>(deadline - now).count();
      const DWORD waitMs = (remMs <= 0) ? 1U : static_cast<DWORD>(remMs);
      if (WaitNamedPipeW(pipeName.c_str(), waitMs) == 0) {
        if (GetLastError() == ERROR_SEM_TIMEOUT) return OFSN_IPC_ERR_TIMEOUT;
      }
    }

    ULONG serverPid = 0U;
    if (GetNamedPipeServerProcessId(hPipe, &serverPid) == 0 || serverPid == 0U) {
      CloseHandle(hPipe);
      return OFSN_IPC_ERR_PEER_AUTH_FAILED;
    }

    HANDLE connCancelEv = CreateEventW(nullptr, TRUE, FALSE, nullptr);
    if (connCancelEv == nullptr) {
      CloseHandle(hPipe);
      return OFSN_IPC_ERR_IO_ERROR;
    }
    auto conn = std::make_shared<ConnectionRecord>();
    conn->pipe = hPipe;
    conn->cancelEvent = connCancelEv;
    conn->isServerSide = false;
    conn->creds.pid = static_cast<std::uint64_t>(serverPid);
    conn->creds.uid = 0U;
    conn->creds.gid = 0U;
    conn->creds.authenticated = true;
    return connectionRegistry().insert(std::move(conn), outConn);
  } catch (const std::bad_alloc&) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (...) {
    return OFSN_IPC_ERR_IO_ERROR;
  }
}

ofsn_status_t getPeerCredentials(
    ofsn_ipc_connection_t* conn,
    PalPeerCredentials* outCreds) noexcept {
  if (outCreds == nullptr) return OFSN_ERR_NULL_PTR;
  auto rec = connectionRegistry().lookup(conn);
  if (!rec) return OFSN_ERR_NOT_INITIALIZED;
  std::lock_guard<std::mutex> lock(rec->mutex);
  if (rec->closing.load(std::memory_order_acquire)) return OFSN_ERR_NOT_INITIALIZED;
  *outCreds = rec->creds;
  return rec->creds.authenticated ? OFSN_OK : OFSN_IPC_ERR_PEER_AUTH_FAILED;
}

ofsn_status_t sendMessage(
    ofsn_ipc_connection_t* conn,
    const std::uint8_t* payload,
    std::uint64_t payloadLen,
    std::uint64_t* outWritten) noexcept {
  if (outWritten == nullptr) return OFSN_ERR_NULL_PTR;
  *outWritten = 0U;
  if (payloadLen > kIpcMaxMessageBytes) return OFSN_IPC_ERR_LIMIT_EXCEEDED;
  auto rec = connectionRegistry().lookup(conn);
  if (!rec) return OFSN_ERR_NOT_INITIALIZED;

  HANDLE hPipe = INVALID_HANDLE_VALUE;
  HANDLE cancelEv = nullptr;
  {
    std::unique_lock<std::mutex> lock(rec->mutex);
    rec->cv.wait(lock, [&] {
      return !rec->writeBusy || rec->closing.load(std::memory_order_acquire);
    });
    if (rec->closing.load(std::memory_order_acquire) || rec->pipe == INVALID_HANDLE_VALUE) {
      return OFSN_ERR_NOT_INITIALIZED;
    }
    rec->writeBusy = true;
    ++rec->inFlight;
    hPipe = rec->pipe;
    cancelEv = rec->cancelEvent;
  }

  ConnectionRecord::FlightGuard writeGuard{rec.get(), &ConnectionRecord::writeBusy};

  const auto frameLen = static_cast<std::uint32_t>(payloadLen);
  std::uint8_t header[4]{
      static_cast<std::uint8_t>(frameLen & 0xffU),
      static_cast<std::uint8_t>((frameLen >> 8U) & 0xffU),
      static_cast<std::uint8_t>((frameLen >> 16U) & 0xffU),
      static_cast<std::uint8_t>((frameLen >> 24U) & 0xffU),
  };
  ofsn_status_t st = overlappedTransferExact(true, hPipe, cancelEv, rec->closing, header, sizeof(header), 30000U, nullptr);
  if (st != OFSN_OK) return st;
  if (payloadLen > 0U) {
    st = overlappedTransferExact(
        true, hPipe, cancelEv, rec->closing, const_cast<std::uint8_t*>(payload), static_cast<std::size_t>(payloadLen), 30000U, nullptr);
    if (st != OFSN_OK) return st;
  }
  *outWritten = payloadLen;
  return OFSN_OK;
}

ofsn_status_t recvMessage(
    ofsn_ipc_connection_t* conn,
    std::uint64_t maxBytes,
    std::uint32_t timeoutMs,
    std::uint8_t* outBuf,
    std::uint64_t outCap,
    std::uint64_t* outLen) noexcept {
  if (outLen == nullptr || (outBuf == nullptr && outCap != 0U)) return OFSN_ERR_NULL_PTR;
  *outLen = 0U;
  const std::uint64_t effectiveMax = (maxBytes == 0U || maxBytes > kIpcMaxMessageBytes)
      ? kIpcMaxMessageBytes
      : maxBytes;
  auto rec = connectionRegistry().lookup(conn);
  if (!rec) return OFSN_ERR_NOT_INITIALIZED;

  try {
    HANDLE hPipe = INVALID_HANDLE_VALUE;
    HANDLE cancelEv = nullptr;
    {
      std::unique_lock<std::mutex> lock(rec->mutex);
      rec->cv.wait(lock, [&] {
        return !rec->readBusy || rec->closing.load(std::memory_order_acquire);
      });
      if (rec->closing.load(std::memory_order_acquire) || rec->pipe == INVALID_HANDLE_VALUE) {
        return OFSN_ERR_NOT_INITIALIZED;
      }
      if (rec->hasPendingFrame) {
        const auto frameSize = static_cast<std::uint64_t>(rec->pendingFrame.size());
        if (frameSize > effectiveMax) {
          return OFSN_IPC_ERR_LIMIT_EXCEEDED;
        }
        *outLen = frameSize;
        if (outBuf == nullptr && outCap == 0U) return OFSN_OK;
        if (outBuf == nullptr) return OFSN_ERR_NULL_PTR;
        if (outCap < frameSize) return OFSN_ERR_BUFFER_TOO_SMALL;
        if (frameSize > 0U) {
          std::memcpy(outBuf, rec->pendingFrame.data(), static_cast<std::size_t>(frameSize));
        }
        rec->pendingFrame.clear();
        rec->hasPendingFrame = false;
        return OFSN_OK;
      }
      rec->readBusy = true;
      ++rec->inFlight;
      hPipe = rec->pipe;
      cancelEv = rec->cancelEvent;
    }

    ConnectionRecord::FlightGuard readGuard{rec.get(), &ConnectionRecord::readBusy};

    const std::uint32_t effectiveTimeout = (timeoutMs == 0U) ? 30000U : timeoutMs;
    std::uint8_t header[4]{};
    std::size_t hdrRead = 0U;
    ofsn_status_t st = overlappedTransferExact(
        false, hPipe, cancelEv, rec->closing, header, sizeof(header), effectiveTimeout, &hdrRead);
    if (st != OFSN_OK) {
      if (hdrRead > 0U || st == OFSN_IPC_ERR_IO_ERROR) {
        rec->requestClose();
      }
      return st;
    }
    const std::uint32_t frameLen = static_cast<std::uint32_t>(header[0])
        | (static_cast<std::uint32_t>(header[1]) << 8U)
        | (static_cast<std::uint32_t>(header[2]) << 16U)
        | (static_cast<std::uint32_t>(header[3]) << 24U);
    if (frameLen > effectiveMax || frameLen > kIpcMaxMessageBytes) {
      // 帧长超限已消耗 4 字节帧头，流边界失步；立即置连接为关闭态防止后续把旧帧体当成新帧头。
      rec->requestClose();
      return OFSN_IPC_ERR_LIMIT_EXCEEDED;
    }

    std::vector<std::uint8_t> localFrame;
    try {
      localFrame.resize(frameLen);
    } catch (const std::bad_alloc&) {
      rec->requestClose();
      return OFSN_ERR_RESOURCE_EXHAUSTED;
    }
    if (frameLen > 0U) {
      st = overlappedTransferExact(
          false, hPipe, cancelEv, rec->closing, localFrame.data(), frameLen, effectiveTimeout, nullptr);
      if (st != OFSN_OK) {
        rec->requestClose();
        return st;
      }
    }

    const auto frameSize = static_cast<std::uint64_t>(localFrame.size());
    if (rec->closing.load(std::memory_order_acquire)) {
      return OFSN_ERR_NOT_INITIALIZED;
    }
    *outLen = frameSize;
    if (outBuf == nullptr && outCap == 0U) {
      std::lock_guard<std::mutex> lock(rec->mutex);
      if (rec->closing.load(std::memory_order_acquire)) return OFSN_ERR_NOT_INITIALIZED;
      rec->pendingFrame = std::move(localFrame);
      rec->hasPendingFrame = true;
      return OFSN_OK;
    }
    if (outBuf == nullptr) return OFSN_ERR_NULL_PTR;
    if (outCap < frameSize) {
      std::lock_guard<std::mutex> lock(rec->mutex);
      if (rec->closing.load(std::memory_order_acquire)) return OFSN_ERR_NOT_INITIALIZED;
      rec->pendingFrame = std::move(localFrame);
      rec->hasPendingFrame = true;
      return OFSN_ERR_BUFFER_TOO_SMALL;
    }
    if (frameSize > 0U) {
      std::memcpy(outBuf, localFrame.data(), static_cast<std::size_t>(frameSize));
    }
    return OFSN_OK;
  } catch (const std::bad_alloc&) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (...) {
    return OFSN_IPC_ERR_IO_ERROR;
  }
}

ofsn_status_t closeConnection(ofsn_ipc_connection_t* conn) noexcept {
  connectionRegistry().eraseAndClose(conn);
  return OFSN_OK;
}

ofsn_status_t closeServer(ofsn_ipc_server_t* server) noexcept {
  serverRegistry().eraseAndClose(server);
  return OFSN_OK;
}

ofsn_status_t shmCreate(
    const char* name,
    std::uint64_t nameLen,
    std::uint64_t sizeBytes,
    ofsn_ipc_shm_t** outShm) noexcept {
  if (outShm == nullptr) return OFSN_ERR_NULL_PTR;
  *outShm = nullptr;
  if (sizeBytes == 0U || sizeBytes > kIpcMaxShmBytes) return OFSN_IPC_ERR_LIMIT_EXCEEDED;
  try {
    PrivateSecurityDescriptor sec;
    if (!sec.valid) return OFSN_IPC_ERR_IO_ERROR;
    const std::wstring shmName = makeWidePrefixedName(L"Local\\ofsl-shm-", name, nameLen);
    const std::uint64_t totalBytes = sizeBytes + kShmHeaderBytes;
    const auto highSize = static_cast<DWORD>((totalBytes >> 32U) & 0xffffffffULL);
    const auto lowSize = static_cast<DWORD>(totalBytes & 0xffffffffULL);

    HANDLE hMap = CreateFileMappingW(
        INVALID_HANDLE_VALUE, &sec.attrs, PAGE_READWRITE, highSize, lowSize, shmName.c_str());
    if (hMap == nullptr) return OFSN_IPC_ERR_IO_ERROR;
    if (GetLastError() == ERROR_ALREADY_EXISTS) {
      CloseHandle(hMap);
      return OFSN_IPC_ERR_ENDPOINT_EXISTS;
    }

    void* view = MapViewOfFile(hMap, FILE_MAP_ALL_ACCESS, 0U, 0U, static_cast<SIZE_T>(totalBytes));
    if (view == nullptr) {
      CloseHandle(hMap);
      return OFSN_IPC_ERR_IO_ERROR;
    }
    auto* bytes = static_cast<std::uint8_t*>(view);
    std::memset(bytes, 0, static_cast<std::size_t>(totalBytes));
    std::memcpy(bytes, &sizeBytes, sizeof(sizeBytes));

    auto rec = std::make_shared<ShmRecord>();
    rec->mapHandle = hMap;
    rec->viewPtr = bytes;
    rec->payloadSize = sizeBytes;
    return shmRegistry().insert(std::move(rec), outShm);
  } catch (const std::bad_alloc&) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (...) {
    return OFSN_IPC_ERR_IO_ERROR;
  }
}

ofsn_status_t shmOpen(
    const char* name,
    std::uint64_t nameLen,
    ofsn_ipc_shm_t** outShm) noexcept {
  if (outShm == nullptr) return OFSN_ERR_NULL_PTR;
  *outShm = nullptr;
  try {
    const std::wstring shmName = makeWidePrefixedName(L"Local\\ofsl-shm-", name, nameLen);
    HANDLE hMap = OpenFileMappingW(FILE_MAP_ALL_ACCESS, FALSE, shmName.c_str());
    if (hMap == nullptr) return OFSN_IPC_ERR_IO_ERROR;

    void* hdrView = MapViewOfFile(hMap, FILE_MAP_READ, 0U, 0U, static_cast<SIZE_T>(kShmHeaderBytes));
    if (hdrView == nullptr) {
      CloseHandle(hMap);
      return OFSN_IPC_ERR_IO_ERROR;
    }
    std::uint64_t storedSize = 0U;
    std::memcpy(&storedSize, hdrView, sizeof(storedSize));
    UnmapViewOfFile(hdrView);
    if (storedSize == 0U || storedSize > kIpcMaxShmBytes) {
      CloseHandle(hMap);
      return OFSN_IPC_ERR_LIMIT_EXCEEDED;
    }

    const std::uint64_t totalBytes = storedSize + kShmHeaderBytes;
    void* fullView = MapViewOfFile(hMap, FILE_MAP_ALL_ACCESS, 0U, 0U, static_cast<SIZE_T>(totalBytes));
    if (fullView == nullptr) {
      CloseHandle(hMap);
      return OFSN_IPC_ERR_IO_ERROR;
    }
    auto rec = std::make_shared<ShmRecord>();
    rec->mapHandle = hMap;
    rec->viewPtr = static_cast<std::uint8_t*>(fullView);
    rec->payloadSize = storedSize;
    return shmRegistry().insert(std::move(rec), outShm);
  } catch (const std::bad_alloc&) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (...) {
    return OFSN_IPC_ERR_IO_ERROR;
  }
}

ofsn_status_t shmRead(
    ofsn_ipc_shm_t* shm,
    std::uint64_t offset,
    std::uint64_t length,
    std::uint8_t* outBuf,
    std::uint64_t outCap,
    std::uint64_t* outLen) noexcept {
  if (outLen == nullptr || (outBuf == nullptr && outCap != 0U)) return OFSN_ERR_NULL_PTR;
  *outLen = 0U;
  auto rec = shmRegistry().lookup(shm);
  if (!rec) return OFSN_ERR_NOT_INITIALIZED;
  std::lock_guard<std::mutex> lock(rec->mutex);
  if (rec->closed || rec->viewPtr == nullptr) return OFSN_ERR_NOT_INITIALIZED;
  if (offset > rec->payloadSize || length > rec->payloadSize - offset) {
    return OFSN_IPC_ERR_LIMIT_EXCEEDED;
  }
  *outLen = length;
  if (outBuf == nullptr && outCap == 0U) return OFSN_OK;
  if (outBuf == nullptr) return OFSN_ERR_NULL_PTR;
  if (outCap < length) return OFSN_ERR_BUFFER_TOO_SMALL;
  if (length > 0U) {
    std::memcpy(outBuf, rec->viewPtr + kShmHeaderBytes + offset, static_cast<std::size_t>(length));
  }
  return OFSN_OK;
}

ofsn_status_t shmWrite(
    ofsn_ipc_shm_t* shm,
    std::uint64_t offset,
    const std::uint8_t* data,
    std::uint64_t dataLen,
    std::uint64_t* outWritten) noexcept {
  if (outWritten == nullptr) return OFSN_ERR_NULL_PTR;
  *outWritten = 0U;
  if (data == nullptr && dataLen != 0U) return OFSN_ERR_NULL_PTR;
  auto rec = shmRegistry().lookup(shm);
  if (!rec) return OFSN_ERR_NOT_INITIALIZED;
  std::lock_guard<std::mutex> lock(rec->mutex);
  if (rec->closed || rec->viewPtr == nullptr) return OFSN_ERR_NOT_INITIALIZED;
  if (offset > rec->payloadSize || dataLen > rec->payloadSize - offset) {
    return OFSN_IPC_ERR_LIMIT_EXCEEDED;
  }
  if (dataLen > 0U) {
    std::memcpy(rec->viewPtr + kShmHeaderBytes + offset, data, static_cast<std::size_t>(dataLen));
  }
  *outWritten = dataLen;
  return OFSN_OK;
}

ofsn_status_t shmClose(ofsn_ipc_shm_t* shm) noexcept {
  shmRegistry().eraseAndClose(shm);
  return OFSN_OK;
}

ofsn_status_t ownerCleanup() noexcept {
  connectionRegistry().clearAll();
  serverRegistry().clearAll();
  shmRegistry().clearAll();
  return OFSN_OK;
}

}  // namespace ofsl::pal::ipc

#endif  // defined(_WIN32)
