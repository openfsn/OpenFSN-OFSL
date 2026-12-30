// @aiep ofsl-plan-0014-v222-async-model-and-stdlib-core#feature/wave1d-net-fs-tty-ipc-primitives
// IPC POSIX PAL（Linux / macOS / Android / iOS）：0700 私有目录 UDS + 0600 权限 + SO_PEERCRED/LOCAL_PEERPID 对端认证 + 64 MiB 有界共享内存。

#include "../ipc_pal.hpp"

#if !defined(_WIN32) && !defined(__EMSCRIPTEN__)

#include <atomic>
#include <cerrno>
#include <chrono>
#include <condition_variable>
#include <cstddef>
#include <cstdint>
#include <cstdlib>
#include <cstring>
#include <fcntl.h>
#include <memory>
#include <mutex>
#include <new>
#include <poll.h>
#include <string>
#include <sys/mman.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <sys/un.h>
#include <unistd.h>
#include <vector>

#if defined(__APPLE__)
#include <sys/ucred.h>
#endif

namespace ofsl::pal::ipc {
namespace {

constexpr std::size_t kMaxHandlesPerTable = 1024U;
constexpr std::uint64_t kShmHeaderBytes = 8U;
constexpr std::uint32_t kMaxGeneration = (sizeof(std::uintptr_t) >= 8U) ? 0xffffffffU : 0xffffU;

std::atomic<std::uint64_t> gTmpSocketSeq{1U};

[[nodiscard]] bool setNonBlocking(int fd) noexcept;

void closeFd(int& fd) noexcept {
  if (fd >= 0) {
    ::close(fd);
    fd = -1;
  }
}

[[nodiscard]] bool createWakePipe(int* outReadFd, int* outWriteFd) noexcept {
  *outReadFd = -1;
  *outWriteFd = -1;
  int fds[2]{-1, -1};
  if (::pipe(fds) != 0) return false;
  (void)::fcntl(fds[0], F_SETFD, FD_CLOEXEC);
  (void)::fcntl(fds[1], F_SETFD, FD_CLOEXEC);
  if (!setNonBlocking(fds[0]) || !setNonBlocking(fds[1])) {
    ::close(fds[0]);
    ::close(fds[1]);
    return false;
  }
  *outReadFd = fds[0];
  *outWriteFd = fds[1];
  return true;
}

void signalWakeFd(int wakeWriteFd) noexcept {
  if (wakeWriteFd < 0) return;
  const std::uint8_t byte = 1U;
  for (;;) {
    const ssize_t rc = ::write(wakeWriteFd, &byte, 1U);
    if (rc < 0 && errno == EINTR) continue;
    break;
  }
}

[[nodiscard]] bool verifyPrivateDirectory(const std::string& dirPath) noexcept {
  struct stat st{};
  return ::lstat(dirPath.c_str(), &st) == 0 && !S_ISLNK(st.st_mode) && S_ISDIR(st.st_mode)
      && st.st_uid == ::geteuid() && (st.st_mode & 0077U) == 0U;
}

[[nodiscard]] bool resolvePrivateRuntimeDir(std::string* outDir) {
  outDir->clear();
  const char* xdg = std::getenv("XDG_RUNTIME_DIR");
  if (xdg != nullptr && xdg[0] == '/') {
    std::string candidate(xdg);
    if (verifyPrivateDirectory(candidate)) {
      *outDir = std::move(candidate);
      return true;
    }
  }
  const char* tmpEnv = std::getenv("TMPDIR");
  const std::string base = (tmpEnv != nullptr && tmpEnv[0] == '/') ? std::string(tmpEnv) : std::string("/tmp");
  std::string privDir = base;
  if (!privDir.empty() && privDir.back() == '/') privDir.pop_back();
  privDir.append("/ofsl-ipc-");
  privDir.append(std::to_string(static_cast<unsigned long>(geteuid())));

  if (mkdir(privDir.c_str(), 0700) != 0 && errno != EEXIST) {
    return false;
  }
  if (!verifyPrivateDirectory(privDir)) return false;
  *outDir = std::move(privDir);
  return true;
}

[[nodiscard]] bool buildUdsSocketPath(
    const char* name,
    std::uint64_t nameLen,
    std::string* outPath,
    std::string* outDir = nullptr) {
  std::string dir;
  if (!resolvePrivateRuntimeDir(&dir)) return false;
  std::string path = dir + "/ofsl-ipc-";
  path.append(name, static_cast<std::size_t>(nameLen));
  path.append(".sock");
  if (path.size() >= sizeof(sockaddr_un::sun_path)) return false;
  *outPath = std::move(path);
  if (outDir != nullptr) *outDir = std::move(dir);
  return true;
}

[[nodiscard]] bool setNonBlocking(int fd) noexcept {
  const int flags = fcntl(fd, F_GETFL, 0);
  if (flags < 0) return false;
  return fcntl(fd, F_SETFL, flags | O_NONBLOCK) == 0;
}

[[nodiscard]] bool fetchPeerCredentials(int fd, PalPeerCredentials* outCreds) noexcept {
  *outCreds = PalPeerCredentials{};
  const uid_t selfUid = geteuid();
#if defined(__linux__) || defined(__ANDROID__)
  struct ucred cred{};
  socklen_t len = sizeof(cred);
  if (getsockopt(fd, SOL_SOCKET, SO_PEERCRED, &cred, &len) != 0) return false;
  if (cred.uid != selfUid) return false;
  outCreds->pid = cred.pid > 0 ? static_cast<std::uint64_t>(cred.pid) : 0U;
  outCreds->uid = static_cast<std::uint64_t>(cred.uid);
  outCreds->gid = static_cast<std::uint64_t>(cred.gid);
  outCreds->authenticated = true;
  return true;
#elif defined(__APPLE__)
  uid_t euid = 0U;
  gid_t egid = 0U;
  if (getpeereid(fd, &euid, &egid) != 0 || euid != selfUid) return false;
  pid_t peerPid = 0;
  socklen_t pidLen = sizeof(peerPid);
#if defined(LOCAL_PEERPID)
  if (getsockopt(fd, SOL_LOCAL, LOCAL_PEERPID, &peerPid, &pidLen) != 0) {
    peerPid = 0;
  }
#endif
  outCreds->pid = peerPid > 0 ? static_cast<std::uint64_t>(peerPid) : 0U;
  outCreds->uid = static_cast<std::uint64_t>(euid);
  outCreds->gid = static_cast<std::uint64_t>(egid);
  outCreds->authenticated = true;
  return true;
#else
  (void)fd;
  (void)selfUid;
  return false;
#endif
}

[[nodiscard]] ofsn_status_t pollFdExact(
    int fd,
    int wakeReadFd,
    short events,
    std::chrono::steady_clock::time_point deadline,
    const std::atomic<bool>* closing) noexcept {
  for (;;) {
    if (closing != nullptr && closing->load(std::memory_order_acquire)) {
      return OFSN_ERR_NOT_INITIALIZED;
    }
    const auto now = std::chrono::steady_clock::now();
    if (now >= deadline) return OFSN_IPC_ERR_TIMEOUT;
    const auto remMs = std::chrono::duration_cast<std::chrono::milliseconds>(deadline - now).count();
    const int waitMs = (remMs <= 0) ? 1 : ((remMs > 1000) ? 1000 : static_cast<int>(remMs));
    struct pollfd pfds[2]{};
    pfds[0].fd = fd;
    pfds[0].events = events;
    nfds_t nfds = 1U;
    if (wakeReadFd >= 0) {
      pfds[1].fd = wakeReadFd;
      pfds[1].events = POLLIN;
      nfds = 2U;
    }
    const int rc = ::poll(pfds, nfds, waitMs);
    if (rc > 0) {
      if (nfds == 2U && (pfds[1].revents & (POLLIN | POLLHUP | POLLERR | POLLNVAL)) != 0) {
        return OFSN_ERR_NOT_INITIALIZED;
      }
      if (closing != nullptr && closing->load(std::memory_order_acquire)) {
        return OFSN_ERR_NOT_INITIALIZED;
      }
      return OFSN_OK;
    }
    if (rc == 0) continue;
    if (errno == EINTR) continue;
    return OFSN_IPC_ERR_IO_ERROR;
  }
}

void unlinkShmPath(bool usePosixShm, const std::string& target) noexcept {
  if (target.empty()) return;
#if !defined(__ANDROID__)
  if (usePosixShm) {
    (void)shm_unlink(target.c_str());
    return;
  }
#else
  (void)usePosixShm;
#endif
  (void)::unlink(target.c_str());
}

[[nodiscard]] int createNonBlockingUdsSocket() noexcept {
  const int s = ::socket(AF_UNIX, SOCK_STREAM, 0);
  if (s < 0) return -1;
  (void)::fcntl(s, F_SETFD, FD_CLOEXEC);
  if (!setNonBlocking(s)) {
    ::close(s);
    return -1;
  }
  return s;
}

// 统一 UDS 定长收发（支持 wakeReadFd 管道毫秒级打断唤醒与 EINTR/EAGAIN 重试）。
[[nodiscard]] ofsn_status_t transferExact(
    bool isWrite,
    int fd,
    int wakeReadFd,
    const std::atomic<bool>& closing,
    void* buf,
    std::size_t length,
    std::uint32_t timeoutMs,
    std::size_t* outTransferred) noexcept {
  if (outTransferred != nullptr) *outTransferred = 0U;
  const auto deadline = std::chrono::steady_clock::now() + std::chrono::milliseconds(timeoutMs);
  std::size_t offset = 0U;
  auto* raw = static_cast<std::uint8_t*>(buf);
#if defined(MSG_NOSIGNAL)
  const int sendFlags = MSG_NOSIGNAL;
#else
  const int sendFlags = 0;
#endif
  while (offset < length) {
    const ofsn_status_t pSt = pollFdExact(fd, wakeReadFd, isWrite ? POLLOUT : POLLIN, deadline, &closing);
    if (pSt != OFSN_OK) {
      if (outTransferred != nullptr) *outTransferred = offset;
      return pSt;
    }
    const ssize_t n = isWrite
        ? ::send(fd, raw + offset, length - offset, sendFlags)
        : ::recv(fd, raw + offset, length - offset, 0);
    if (n > 0) {
      offset += static_cast<std::size_t>(n);
      continue;
    }
    if (n < 0 && (errno == EINTR || errno == EAGAIN || errno == EWOULDBLOCK)) continue;
    if (outTransferred != nullptr) *outTransferred = offset;
    return closing.load(std::memory_order_acquire) ? OFSN_ERR_NOT_INITIALIZED : OFSN_IPC_ERR_IO_ERROR;
  }
  if (outTransferred != nullptr) *outTransferred = offset;
  return OFSN_OK;
}

struct ServerRecord final {
  std::mutex mutex;
  std::condition_variable cv;
  int fd = -1;
  int wakeReadFd = -1;
  int wakeWriteFd = -1;
  std::string socketPath;
  std::atomic<bool> closing{false};
  std::uint32_t inFlight = 0U;
  bool acceptBusy = false;

  void requestClose() noexcept {
    {
      std::lock_guard<std::mutex> lock(mutex);
      closing.store(true, std::memory_order_release);
      signalWakeFd(wakeWriteFd);
      if (!socketPath.empty()) {
        (void)::unlink(socketPath.c_str());
        socketPath.clear();
      }
      if (inFlight == 0U) closeFd(fd);
    }
    cv.notify_all();
  }

  ~ServerRecord() noexcept {
    requestClose();
    closeFd(fd);
    closeFd(wakeReadFd);
    closeFd(wakeWriteFd);
  }
};

struct ConnectionRecord final {
  std::mutex mutex;
  std::condition_variable cv;
  int fd = -1;
  int wakeReadFd = -1;
  int wakeWriteFd = -1;
  PalPeerCredentials creds{};
  std::vector<std::uint8_t> pendingFrame;
  bool hasPendingFrame = false;
  std::atomic<bool> closing{false};
  std::uint32_t inFlight = 0U;
  bool readBusy = false;
  bool writeBusy = false;

  void requestClose() noexcept {
    {
      std::lock_guard<std::mutex> lock(mutex);
      closing.store(true, std::memory_order_release);
      signalWakeFd(wakeWriteFd);
      if (inFlight == 0U) closeFd(fd);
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
        if (rec->closing.load(std::memory_order_acquire) && rec->inFlight == 0U) closeFd(rec->fd);
      }
      rec->cv.notify_all();
    }
  };

  ~ConnectionRecord() noexcept {
    requestClose();
    closeFd(fd);
    closeFd(wakeReadFd);
    closeFd(wakeWriteFd);
  }
};

struct ShmRecord final {
  std::mutex mutex;
  int fd = -1;
  std::uint8_t* viewPtr = nullptr;
  std::uint64_t payloadSize = 0U;
  std::uint64_t mappedBytes = 0U;
  std::string unlinkTarget;
  bool usePosixShmUnlink = false;
  bool isCreator = false;
  bool closed = false;

  void closeResources() noexcept {
    if (closed) return;
    closed = true;
    if (viewPtr != nullptr && mappedBytes > 0U) {
      (void)::munmap(viewPtr, static_cast<std::size_t>(mappedBytes));
      viewPtr = nullptr;
    }
    if (fd >= 0) {
      ::close(fd);
      fd = -1;
    }
    if (isCreator && !unlinkTarget.empty()) {
      unlinkShmPath(usePosixShmUnlink, unlinkTarget);
      unlinkTarget.clear();
    }
    payloadSize = 0U;
    mappedBytes = 0U;
  }

  void requestClose() noexcept {
    std::lock_guard<std::mutex> lock(mutex);
    closeResources();
  }

  ~ShmRecord() noexcept { closeResources(); }
};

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
    // 零堆分配逐槽摘除并立即触发非阻塞管道唤醒关闭，免疫 noexcept OOM 与 30s 互锁假死。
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
      return reinterpret_cast<HandleT*>(
          (static_cast<std::uintptr_t>(gen) << 32U) | static_cast<std::uintptr_t>(idx + 1U));
    } else {
      return reinterpret_cast<HandleT*>(
          (static_cast<std::uintptr_t>(gen & 0xffffU) << 16U) | static_cast<std::uintptr_t>((idx + 1U) & 0xffffU));
    }
  }

  static bool decode(HandleT* handle, std::uint32_t* idx, std::uint32_t* gen) noexcept {
    const auto raw = reinterpret_cast<std::uintptr_t>(handle);
    if (raw == 0U) return false;
    std::uint32_t low = 0U, high = 0U;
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

[[nodiscard]] bool resolveShmTarget(const char* name, std::uint64_t nameLen, std::string* outTarget, bool* outUsePosix) {
  const std::string suffix(name, static_cast<std::size_t>(nameLen));
#if !defined(__ANDROID__)
#if defined(__APPLE__)
  if (nameLen <= 20U) {
    *outTarget = "/ofsl-shm-" + suffix;
    *outUsePosix = true;
    return true;
  }
#else
  *outTarget = "/ofsl-shm-" + suffix;
  *outUsePosix = true;
  return true;
#endif
#endif
  std::string dir;
  if (!resolvePrivateRuntimeDir(&dir)) return false;
  *outTarget = dir + "/ofsl-shm-" + suffix;
  *outUsePosix = false;
  return true;
}

[[nodiscard]] bool bindAndListenUds(int fd, const std::string& path, int* outErr) noexcept {
  struct sockaddr_un addr{};
  addr.sun_family = AF_UNIX;
  std::memcpy(addr.sun_path, path.c_str(), path.size() + 1U);
  if (::bind(fd, reinterpret_cast<struct sockaddr*>(&addr), sizeof(addr)) != 0) {
    if (outErr != nullptr) *outErr = errno;
    return false;
  }
  if (::chmod(path.c_str(), 0600) != 0 || ::listen(fd, 16) != 0) {
    if (outErr != nullptr) *outErr = errno;
    (void)::unlink(path.c_str());
    return false;
  }
  return true;
}

[[nodiscard]] ofsn_status_t registerAuthenticatedConnection(int fd, ofsn_ipc_connection_t** outConn) {
  PalPeerCredentials creds{};
  if (!fetchPeerCredentials(fd, &creds)) {
    ::close(fd);
    return OFSN_IPC_ERR_PEER_AUTH_FAILED;
  }
  int wakeR = -1;
  int wakeW = -1;
  if (!createWakePipe(&wakeR, &wakeW)) {
    ::close(fd);
    return OFSN_IPC_ERR_IO_ERROR;
  }
  auto conn = std::make_shared<ConnectionRecord>();
  conn->fd = fd;
  conn->wakeReadFd = wakeR;
  conn->wakeWriteFd = wakeW;
  conn->creds = creds;
  return connectionRegistry().insert(std::move(conn), outConn);
}

[[nodiscard]] int openShmFd(const std::string& target, bool usePosixShm, bool createExcl) noexcept {
#if !defined(__ANDROID__)
  if (usePosixShm) {
    return shm_open(target.c_str(), createExcl ? (O_RDWR | O_CREAT | O_EXCL) : O_RDWR, 0600);
  }
#else
  (void)usePosixShm;
#endif
  return createExcl
      ? ::open(target.c_str(), O_RDWR | O_CREAT | O_EXCL | O_NOFOLLOW | O_CLOEXEC, 0600)
      : ::open(target.c_str(), O_RDWR | O_NOFOLLOW | O_CLOEXEC);
}

}  // namespace

ofsn_status_t listenEndpoint(
    const char* name,
    std::uint64_t nameLen,
    ofsn_ipc_server_t** outServer) noexcept {
  if (outServer == nullptr) return OFSN_ERR_NULL_PTR;
  *outServer = nullptr;
  try {
    std::string dir;
    std::string sockPath;
    if (!buildUdsSocketPath(name, nameLen, &sockPath, &dir)) return OFSN_IPC_ERR_NAME_INVALID;

    struct stat existSt{};
    if (::lstat(sockPath.c_str(), &existSt) == 0) {
      return OFSN_IPC_ERR_ENDPOINT_EXISTS;
    }

    // 严禁修改进程全局 umask：在 0700 私有目录内先 bind 临时路径 -> chmod(0600) -> listen -> 原子 link 至目标名防抢注。
    const std::string tmpPath = dir + "/.t" + std::to_string(static_cast<unsigned long>(::getpid()))
        + "_" + std::to_string(gTmpSocketSeq.fetch_add(1U, std::memory_order_relaxed));

    int fd = createNonBlockingUdsSocket();
    if (fd < 0) return OFSN_IPC_ERR_IO_ERROR;

    bool published = false;
    if (tmpPath.size() < sizeof(sockaddr_un::sun_path)) {
      if (bindAndListenUds(fd, tmpPath, nullptr)) {
        if (::link(tmpPath.c_str(), sockPath.c_str()) == 0) {
          (void)::unlink(tmpPath.c_str());
          published = true;
        } else {
          const int linkErr = errno;
          (void)::unlink(tmpPath.c_str());
          ::close(fd);
          if (linkErr == EEXIST) return OFSN_IPC_ERR_ENDPOINT_EXISTS;
          if (linkErr != EPERM && linkErr != EOPNOTSUPP && linkErr != EXDEV && linkErr != EMLINK) {
            return OFSN_IPC_ERR_IO_ERROR;
          }
          fd = createNonBlockingUdsSocket();
          if (fd < 0) return OFSN_IPC_ERR_IO_ERROR;
        }
      } else {
        ::close(fd);
        fd = createNonBlockingUdsSocket();
        if (fd < 0) return OFSN_IPC_ERR_IO_ERROR;
      }
    }

    if (!published) {
      int bindErr = 0;
      if (!bindAndListenUds(fd, sockPath, &bindErr)) {
        ::close(fd);
        return bindErr == EADDRINUSE ? OFSN_IPC_ERR_ENDPOINT_EXISTS : OFSN_IPC_ERR_IO_ERROR;
      }
    }

    int wakeReadFd = -1;
    int wakeWriteFd = -1;
    if (!createWakePipe(&wakeReadFd, &wakeWriteFd)) {
      ::close(fd);
      (void)::unlink(sockPath.c_str());
      return OFSN_IPC_ERR_IO_ERROR;
    }

    auto rec = std::make_shared<ServerRecord>();
    rec->fd = fd;
    rec->wakeReadFd = wakeReadFd;
    rec->wakeWriteFd = wakeWriteFd;
    rec->socketPath = std::move(sockPath);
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
    int listenFd = -1;
    int wakeReadFd = -1;
    {
      std::unique_lock<std::mutex> lock(srv->mutex);
      srv->cv.wait(lock, [&] {
        return !srv->acceptBusy || srv->closing.load(std::memory_order_acquire);
      });
      if (srv->closing.load(std::memory_order_acquire) || srv->fd < 0) {
        return OFSN_ERR_NOT_INITIALIZED;
      }
      srv->acceptBusy = true;
      ++srv->inFlight;
      listenFd = srv->fd;
      wakeReadFd = srv->wakeReadFd;
    }

    struct AcceptFlightGuard final {
      ServerRecord* rec;
      ~AcceptFlightGuard() noexcept {
        {
          std::lock_guard<std::mutex> lock(rec->mutex);
          rec->acceptBusy = false;
          if (rec->inFlight > 0U) --rec->inFlight;
          if (rec->closing.load(std::memory_order_acquire) && rec->inFlight == 0U && rec->fd >= 0) {
            ::close(rec->fd);
            rec->fd = -1;
          }
        }
        rec->cv.notify_all();
      }
    } flightGuard{srv.get()};

    const std::uint32_t effectiveTimeout = (timeoutMs == 0U) ? 30000U : timeoutMs;
    const auto deadline = std::chrono::steady_clock::now() + std::chrono::milliseconds(effectiveTimeout);

    int clientFd = -1;
    for (;;) {
      const ofsn_status_t pSt = pollFdExact(listenFd, wakeReadFd, POLLIN, deadline, &srv->closing);
      if (pSt != OFSN_OK) return pSt;

      clientFd = ::accept(listenFd, nullptr, nullptr);
      if (clientFd >= 0) break;
      if (errno == EINTR || errno == EAGAIN || errno == EWOULDBLOCK) continue;
      return srv->closing.load(std::memory_order_acquire) ? OFSN_ERR_NOT_INITIALIZED : OFSN_IPC_ERR_IO_ERROR;
    }

    (void)::fcntl(clientFd, F_SETFD, FD_CLOEXEC);
    if (!setNonBlocking(clientFd)) {
      ::close(clientFd);
      return OFSN_IPC_ERR_IO_ERROR;
    }
    return registerAuthenticatedConnection(clientFd, outConn);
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
    std::string sockPath;
    if (!buildUdsSocketPath(name, nameLen, &sockPath)) return OFSN_IPC_ERR_NAME_INVALID;

    const int fd = createNonBlockingUdsSocket();
    if (fd < 0) return OFSN_IPC_ERR_IO_ERROR;

    struct sockaddr_un addr{};
    addr.sun_family = AF_UNIX;
    std::memcpy(addr.sun_path, sockPath.c_str(), sockPath.size() + 1U);

    const std::uint32_t effectiveTimeout = (timeoutMs == 0U) ? 30000U : timeoutMs;
    const auto deadline = std::chrono::steady_clock::now() + std::chrono::milliseconds(effectiveTimeout);

    if (::connect(fd, reinterpret_cast<struct sockaddr*>(&addr), sizeof(addr)) != 0) {
      if (errno != EINPROGRESS && errno != EAGAIN) {
        ::close(fd);
        return OFSN_IPC_ERR_IO_ERROR;
      }
      const ofsn_status_t pSt = pollFdExact(fd, -1, POLLOUT, deadline, nullptr);
      if (pSt != OFSN_OK) {
        ::close(fd);
        return pSt;
      }
      int soErr = 0;
      socklen_t soLen = sizeof(soErr);
      if (::getsockopt(fd, SOL_SOCKET, SO_ERROR, &soErr, &soLen) != 0 || soErr != 0) {
        ::close(fd);
        return OFSN_IPC_ERR_IO_ERROR;
      }
    }

    return registerAuthenticatedConnection(fd, outConn);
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

  int fd = -1;
  int wakeReadFd = -1;
  {
    std::unique_lock<std::mutex> lock(rec->mutex);
    rec->cv.wait(lock, [&] {
      return !rec->writeBusy || rec->closing.load(std::memory_order_acquire);
    });
    if (rec->closing.load(std::memory_order_acquire) || rec->fd < 0) {
      return OFSN_ERR_NOT_INITIALIZED;
    }
    rec->writeBusy = true;
    ++rec->inFlight;
    fd = rec->fd;
    wakeReadFd = rec->wakeReadFd;
  }

  ConnectionRecord::FlightGuard writeGuard{rec.get(), &ConnectionRecord::writeBusy};

  const auto frameLen = static_cast<std::uint32_t>(payloadLen);
  std::uint8_t header[4]{
      static_cast<std::uint8_t>(frameLen & 0xffU),
      static_cast<std::uint8_t>((frameLen >> 8U) & 0xffU),
      static_cast<std::uint8_t>((frameLen >> 16U) & 0xffU),
      static_cast<std::uint8_t>((frameLen >> 24U) & 0xffU),
  };
  ofsn_status_t st = transferExact(true, fd, wakeReadFd, rec->closing, header, sizeof(header), 30000U, nullptr);
  if (st != OFSN_OK) return st;
  if (payloadLen > 0U) {
    st = transferExact(
        true, fd, wakeReadFd, rec->closing, const_cast<std::uint8_t*>(payload), static_cast<std::size_t>(payloadLen), 30000U, nullptr);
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
    int fd = -1;
    int wakeReadFd = -1;
    {
      std::unique_lock<std::mutex> lock(rec->mutex);
      rec->cv.wait(lock, [&] {
        return !rec->readBusy || rec->closing.load(std::memory_order_acquire);
      });
      if (rec->closing.load(std::memory_order_acquire) || rec->fd < 0) {
        return OFSN_ERR_NOT_INITIALIZED;
      }
      if (rec->hasPendingFrame) {
        const auto frameSize = static_cast<std::uint64_t>(rec->pendingFrame.size());
        if (frameSize > effectiveMax) return OFSN_IPC_ERR_LIMIT_EXCEEDED;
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
      fd = rec->fd;
      wakeReadFd = rec->wakeReadFd;
    }

    ConnectionRecord::FlightGuard readGuard{rec.get(), &ConnectionRecord::readBusy};

    const std::uint32_t effectiveTimeout = (timeoutMs == 0U) ? 30000U : timeoutMs;
    std::uint8_t header[4]{};
    std::size_t hdrRead = 0U;
    ofsn_status_t st = transferExact(false, fd, wakeReadFd, rec->closing, header, sizeof(header), effectiveTimeout, &hdrRead);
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
      st = transferExact(false, fd, wakeReadFd, rec->closing, localFrame.data(), frameLen, effectiveTimeout, nullptr);
      if (st != OFSN_OK) {
        rec->requestClose();
        return st;
      }
    }

    const auto frameSize = static_cast<std::uint64_t>(localFrame.size());
    if (rec->closing.load(std::memory_order_acquire)) return OFSN_ERR_NOT_INITIALIZED;
    *outLen = frameSize;
    if ((outBuf == nullptr && outCap == 0U) || (outBuf != nullptr && outCap < frameSize)) {
      std::lock_guard<std::mutex> lock(rec->mutex);
      if (rec->closing.load(std::memory_order_acquire)) return OFSN_ERR_NOT_INITIALIZED;
      rec->pendingFrame = std::move(localFrame);
      rec->hasPendingFrame = true;
      return (outBuf == nullptr) ? OFSN_OK : OFSN_ERR_BUFFER_TOO_SMALL;
    }
    if (outBuf == nullptr) return OFSN_ERR_NULL_PTR;
    if (frameSize > 0U) std::memcpy(outBuf, localFrame.data(), static_cast<std::size_t>(frameSize));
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
    std::string target;
    bool usePosixShm = false;
    if (!resolveShmTarget(name, nameLen, &target, &usePosixShm)) return OFSN_IPC_ERR_NAME_INVALID;

    auto rec = std::make_shared<ShmRecord>();
    const int fd = openShmFd(target, usePosixShm, true);
    if (fd < 0) return errno == EEXIST ? OFSN_IPC_ERR_ENDPOINT_EXISTS : OFSN_IPC_ERR_IO_ERROR;
    (void)::fcntl(fd, F_SETFD, FD_CLOEXEC);
    (void)::fchmod(fd, 0600);
    rec->fd = fd;
    rec->unlinkTarget = std::move(target);
    rec->usePosixShmUnlink = usePosixShm;
    rec->isCreator = true;

    const std::uint64_t totalBytes = sizeBytes + kShmHeaderBytes;
    if (::ftruncate(fd, static_cast<off_t>(totalBytes)) != 0) return OFSN_IPC_ERR_IO_ERROR;
    void* mapped = ::mmap(nullptr, static_cast<std::size_t>(totalBytes), PROT_READ | PROT_WRITE, MAP_SHARED, fd, 0);
    if (mapped == MAP_FAILED) return OFSN_IPC_ERR_IO_ERROR;

    auto* bytes = static_cast<std::uint8_t*>(mapped);
    rec->viewPtr = bytes;
    rec->payloadSize = sizeBytes;
    rec->mappedBytes = totalBytes;
    std::memset(bytes, 0, static_cast<std::size_t>(totalBytes));
    std::memcpy(bytes, &sizeBytes, sizeof(sizeBytes));
    return shmRegistry().insert(std::move(rec), outShm);
  } catch (const std::bad_alloc&) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (...) {
    return OFSN_IPC_ERR_IO_ERROR;
  }
}

ofsn_status_t shmOpen(const char* name, std::uint64_t nameLen, ofsn_ipc_shm_t** outShm) noexcept {
  if (outShm == nullptr) return OFSN_ERR_NULL_PTR;
  *outShm = nullptr;
  try {
    std::string target;
    bool usePosixShm = false;
    if (!resolveShmTarget(name, nameLen, &target, &usePosixShm)) return OFSN_IPC_ERR_NAME_INVALID;

    auto rec = std::make_shared<ShmRecord>();
    const int fd = openShmFd(target, usePosixShm, false);
    if (fd < 0) return OFSN_IPC_ERR_IO_ERROR;
    (void)::fcntl(fd, F_SETFD, FD_CLOEXEC);
    rec->fd = fd;

    struct stat st{};
    if (::fstat(fd, &st) != 0) return OFSN_IPC_ERR_IO_ERROR;
    // 强制校验共享内存句柄的常规文件类型、当前有效属主与 0077 零组/其他权限位，阻断跨用户投毒。
    if (!S_ISREG(st.st_mode) || st.st_uid != ::geteuid() || (st.st_mode & 0077U) != 0U) {
      return OFSN_IPC_ERR_PEER_AUTH_FAILED;
    }
    if (st.st_size <= static_cast<off_t>(kShmHeaderBytes)
        || static_cast<std::uint64_t>(st.st_size) > kIpcMaxShmBytes + kShmHeaderBytes) {
      return OFSN_IPC_ERR_LIMIT_EXCEEDED;
    }

    const auto totalBytes = static_cast<std::uint64_t>(st.st_size);
    void* mapped = ::mmap(nullptr, static_cast<std::size_t>(totalBytes), PROT_READ | PROT_WRITE, MAP_SHARED, fd, 0);
    if (mapped == MAP_FAILED) return OFSN_IPC_ERR_IO_ERROR;
    rec->viewPtr = static_cast<std::uint8_t*>(mapped);
    rec->mappedBytes = totalBytes;

    std::uint64_t storedSize = 0U;
    std::memcpy(&storedSize, rec->viewPtr, sizeof(storedSize));
    if (storedSize == 0U || storedSize > kIpcMaxShmBytes || storedSize + kShmHeaderBytes > totalBytes) {
      return OFSN_IPC_ERR_LIMIT_EXCEEDED;
    }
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

#endif
