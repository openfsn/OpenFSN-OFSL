// @aiep ofsl-process-plan-0001-v2-19-ofsbt-system-layer-parity#feature/v219-process-module
// POSIX（Linux）受控子进程：posix_spawn + 独立进程组 + closefrom 句柄收口 + 显式环境 + 有界输出。
#include "../process_provider.hpp"

#include <algorithm>
#include <atomic>
#include <cerrno>
#include <chrono>
#include <condition_variable>
#include <csignal>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <fstream>
#include <limits>
#include <mutex>
#include <sstream>
#include <string>
#include <thread>
#include <vector>

#include <fcntl.h>
#include <poll.h>
#include <spawn.h>
#if defined(__linux__)
#include <sys/syscall.h>
#endif
#include <sys/types.h>
#include <sys/wait.h>
#include <unistd.h>

namespace ofsl::process::pal {
namespace {

#if defined(__linux__)
// 读取 /proc/<pid>/stat 的 starttime（时钟节拍）并换算为 Unix 毫秒；失败返回 false。
bool readStartTimeMs(pid_t pid, std::uint64_t* startMs, bool* zombie) {
  std::ifstream stat("/proc/" + std::to_string(pid) + "/stat");
  std::string line;
  if (!stat || !std::getline(stat, line)) return false;
  const auto close = line.rfind(')');
  if (close == std::string::npos || close + 2 >= line.size()) return false;
  std::istringstream fields(line.substr(close + 2));
  std::string field;
  std::uint64_t ticks = 0;
  for (int index = 3; fields >> field; ++index) {  // 字段 3 为状态，字段 22 为 starttime
    if (index == 3 && zombie) *zombie = field == "Z";
    if (index == 22) { ticks = std::strtoull(field.c_str(), nullptr, 10); break; }
  }
  std::ifstream global("/proc/stat");
  std::uint64_t bootSeconds = 0;
  while (std::getline(global, line)) {
    if (line.rfind("btime ", 0) == 0) { bootSeconds = std::strtoull(line.c_str() + 6, nullptr, 10); break; }
  }
  const long hz = sysconf(_SC_CLK_TCK);
  if (!bootSeconds || hz <= 0) return false;
  *startMs = bootSeconds * 1000ULL + ticks * 1000ULL / static_cast<std::uint64_t>(hz);
  return true;
}
#else
bool readStartTimeMs(pid_t, std::uint64_t*, bool*) { return false; }
#endif

class PosixProcess final : public Process {
public:
  PosixProcess(pid_t pid, int pidFd, int outFd, int errFd, std::uint64_t startMs, std::uint32_t limit) noexcept
      : pid_(pid), pidFd_(pidFd), outFd_(outFd), errFd_(errFd), startMs_(startMs), limit_(limit) {}

  // 启动后台输出与回退回收线程；异常时由 ~PosixProcess 统一终止进程、回收已启动线程并关闭全部 FD。
  void startThreads() {
    outThread_ = std::thread([this] { drain(outFd_, &out_, &outTruncated_); });
    errThread_ = std::thread([this] { drain(errFd_, &err_, &errTruncated_); });
    if (pidFd_ < 0) {
      // 不支持 pidfd_open 的内核或非 Linux 平台使用 waitid(WNOWAIT) + 锁内 waitpid 回收线程，零轮询且消除 PID 复用竞态。
      std::thread reaper([this] { reapBlockingFallback(); });
      {
        std::lock_guard<std::mutex> lock(waitMutex_);
        fallbackReaperActive_ = true;
      }
      reaperThread_ = std::move(reaper);
    }
  }

  ~PosixProcess() override {
    if (fallbackReaperActive_) {
      {
        std::lock_guard<std::mutex> lock(waitMutex_);
        if (!reaped_) ::kill(-pid_, SIGKILL);
      }
      if (reaperThread_.joinable()) reaperThread_.join();
    } else {
      std::lock_guard<std::mutex> lock(waitMutex_);
      if (!reaped_) {
        ::kill(-pid_, SIGKILL);  // 仅在尚未回收时收口整个进程组（含子孙进程）
        int raw = 0;
        while (::waitpid(pid_, &raw, 0) < 0 && errno == EINTR) {}
        reaped_ = true;
        exitCode_ = WIFEXITED(raw) ? WEXITSTATUS(raw) : 128 + (WIFSIGNALED(raw) ? WTERMSIG(raw) : 0);
      }
    }
    if (pidFd_ >= 0) {
      ::close(pidFd_);
      pidFd_ = -1;
    }
    if (outThread_.joinable()) outThread_.join();
    if (errThread_.joinable()) errThread_.join();
    if (outFd_ >= 0) { ::close(outFd_); outFd_ = -1; }
    if (errFd_ >= 0) { ::close(errFd_); errFd_ = -1; }
  }

  Status status() noexcept override { return snapshot(); }

  Output readOutput(std::uint32_t maxBytes) override {
    Output result;
    std::lock_guard<std::mutex> lock(mutex_);
    const auto take = [&](std::vector<std::uint8_t>& source, std::vector<std::uint8_t>* target, bool* truncated, bool* flag) {
      const std::size_t count = std::min<std::size_t>(source.size(), maxBytes);
      target->assign(source.begin(), source.begin() + static_cast<std::ptrdiff_t>(count));
      source.erase(source.begin(), source.begin() + static_cast<std::ptrdiff_t>(count));
      *truncated = *flag;
      if (source.empty()) *flag = false;
    };
    take(out_, &result.out, &result.outTruncated, &outTruncated_);
    take(err_, &result.err, &result.errTruncated, &errTruncated_);
    return result;
  }

  Status wait(std::uint32_t timeoutMs) noexcept override {
    auto st = snapshot();
    if (!st.running || timeoutMs == 0U) return st;
    const bool infinite = timeoutMs == (std::numeric_limits<std::uint32_t>::max)();
    if (fallbackReaperActive_) {
      std::unique_lock<std::mutex> lock(waitMutex_);
      if (infinite) {
        reapedCv_.wait(lock, [this]() noexcept { return reaped_; });
      } else {
        (void)reapedCv_.wait_for(lock, std::chrono::milliseconds(timeoutMs), [this]() noexcept { return reaped_; });
      }
      lock.unlock();
      return snapshot();
    }
    // Linux 主路径：事件驱动 poll(pidfd)，支持有限超时与无超时，零 sleep_for 轮询。
    const auto deadline = std::chrono::steady_clock::now() + std::chrono::milliseconds(timeoutMs);
    for (;;) {
      int pollTimeoutMs = -1;
      if (!infinite) {
        const auto remaining = std::chrono::duration_cast<std::chrono::milliseconds>(
            deadline - std::chrono::steady_clock::now()).count();
        if (remaining <= 0) return snapshot();
        const auto intMax = static_cast<long long>((std::numeric_limits<int>::max)());
        pollTimeoutMs = remaining > intMax ? (std::numeric_limits<int>::max)() : static_cast<int>(remaining);
      }
      struct pollfd pfd{};
      pfd.fd = pidFd_;
      pfd.events = POLLIN;
      const int rc = ::poll(&pfd, 1, pollTimeoutMs);
      if (rc < 0 && errno == EINTR) continue;
      st = snapshot();
      if (!st.running || rc <= 0 || (!infinite && std::chrono::steady_clock::now() >= deadline)) {
        return st;
      }
    }
  }

  ofsn_status_t stop(std::uint32_t graceMs, Status* status) noexcept override {
    if (snapshot().running) {
      {
        std::lock_guard<std::mutex> lock(waitMutex_);
        if (!reaped_) {
          controlled_.store(true);
          ::kill(-pid_, SIGTERM);
        }
      }
      wait(graceMs);
    }
    if (snapshot().running) return kill(status);
    {
      std::lock_guard<std::mutex> lock(waitMutex_);
      if (!reaped_) ::kill(-pid_, SIGKILL);  // 仅在未回收时清理可能残留的子孙进程，严禁对已回收 PID/PGID 发信号
    }
    if (status) *status = snapshot();
    return OFSN_OK;
  }

  ofsn_status_t kill(Status* status) noexcept override {
    bool didSignal = false;
    {
      std::lock_guard<std::mutex> lock(waitMutex_);
      if (!reaped_) {
        controlled_.store(true);
        ::kill(-pid_, SIGKILL);
        didSignal = true;
      }
    }
    if (didSignal) wait(5000);
    if (status) *status = snapshot();
    return OFSN_OK;
  }

  void requestAbort() noexcept override {
    std::lock_guard<std::mutex> lock(waitMutex_);
    if (!reaped_) ::kill(-pid_, SIGKILL);
  }

private:
  Status snapshot() noexcept {
    Status st;
    st.processId = static_cast<std::uint32_t>(pid_);
    st.startTimeMs = startMs_;
    st.terminatedByControl = controlled_.load();
    std::lock_guard<std::mutex> lock(waitMutex_);
    if (!reaped_) {
      if (fallbackReaperActive_) {
        st.running = true;
        return st;
      }
      int raw = 0;
      const pid_t result = ::waitpid(pid_, &raw, WNOHANG);
      if (result == 0) { st.running = true; return st; }
      reaped_ = true;
      exitCode_ = result == pid_ ? (WIFEXITED(raw) ? WEXITSTATUS(raw) : 128 + (WIFSIGNALED(raw) ? WTERMSIG(raw) : 0)) : -1;
    }
    st.hasExitCode = true;
    st.exitCode = exitCode_;
    return st;
  }

  void reapBlockingFallback() noexcept {
    // 先以 WNOWAIT 阻塞等待子进程进入僵尸态而不释放 PID，随后在 waitMutex_ 保护下先标记 reaped_ 再 waitpid 回收，
    // 彻底消除 waitpid 返回与 reaped_ 置位之间的 PID 复用误杀窗口。
    siginfo_t info{};
    int waitRc = -1;
    while ((waitRc = ::waitid(P_PID, static_cast<id_t>(pid_), &info, WEXITED | WNOWAIT)) < 0 && errno == EINTR) {}
    {
      std::lock_guard<std::mutex> lock(waitMutex_);
      if (!reaped_) {
        reaped_ = true;
        int raw = 0;
        pid_t result = -1;
        const int waitFlags = (waitRc == 0) ? 0 : WNOHANG;
        while ((result = ::waitpid(pid_, &raw, waitFlags)) < 0 && errno == EINTR) {}
        exitCode_ = result == pid_ ? (WIFEXITED(raw) ? WEXITSTATUS(raw) : 128 + (WIFSIGNALED(raw) ? WTERMSIG(raw) : 0)) : -1;
      }
    }
    reapedCv_.notify_all();
  }

  void drain(int fd, std::vector<std::uint8_t>* sink, bool* truncated) {
    std::vector<std::uint8_t> buffer(4096);
    for (;;) {
      const ssize_t got = ::read(fd, buffer.data(), buffer.size());
      if (got < 0 && errno == EINTR) continue;
      if (got <= 0) break;
      std::lock_guard<std::mutex> lock(mutex_);
      const std::size_t room = sink->size() < limit_ ? limit_ - sink->size() : 0;
      const std::size_t keep = std::min<std::size_t>(room, static_cast<std::size_t>(got));
      sink->insert(sink->end(), buffer.begin(), buffer.begin() + static_cast<std::ptrdiff_t>(keep));
      if (keep < static_cast<std::size_t>(got)) *truncated = true;
    }
  }

  pid_t pid_;
  int pidFd_, outFd_, errFd_;
  std::uint64_t startMs_;
  std::uint32_t limit_;
  std::mutex mutex_, waitMutex_;
  std::condition_variable reapedCv_;
  std::vector<std::uint8_t> out_, err_;
  bool outTruncated_ = false, errTruncated_ = false, reaped_ = false, fallbackReaperActive_ = false;
  int exitCode_ = 0;
  std::atomic<bool> controlled_{false};
  std::thread outThread_, errThread_, reaperThread_;
};

struct Fd {
  int value = -1;
  ~Fd() { reset(); }
  void reset() { if (value >= 0) ::close(value); value = -1; }
  int release() { const int v = value; value = -1; return v; }
};

struct ProcessGuard {
  pid_t pid = -1;
  ~ProcessGuard() {
    if (pid > 0) {
      ::kill(-pid, SIGKILL);
      int raw = 0;
      while (::waitpid(pid, &raw, 0) < 0 && errno == EINTR) {}
    }
  }
  void release() noexcept { pid = -1; }
};

}  // namespace

ofsn_status_t spawn(const SpawnRequest& request, std::unique_ptr<Process>* output) noexcept {
#if defined(__linux__)
  if (!output) return OFSN_ERR_NULL_PTR;
  output->reset();
  try {
    if (::access(request.executable.c_str(), X_OK) != 0) return OFSN_ERR_INVALID_ARG;
    int outPipe[2] = {-1, -1}, errPipe[2] = {-1, -1};
    if (::pipe2(outPipe, O_CLOEXEC) != 0) return OFSN_ERR_INTERNAL;
    Fd outRead{outPipe[0]}, outWrite{outPipe[1]};
    if (::pipe2(errPipe, O_CLOEXEC) != 0) return OFSN_ERR_INTERNAL;
    Fd errRead{errPipe[0]}, errWrite{errPipe[1]};
    Fd devNull;
    devNull.value = ::open("/dev/null", O_RDONLY | O_CLOEXEC);
    if (devNull.value < 0) return OFSN_ERR_INTERNAL;

    posix_spawn_file_actions_t actions;
    posix_spawnattr_t attributes;
    if (posix_spawn_file_actions_init(&actions) != 0) return OFSN_ERR_INTERNAL;
    if (posix_spawnattr_init(&attributes) != 0) { posix_spawn_file_actions_destroy(&actions); return OFSN_ERR_INTERNAL; }
    struct Cleanup { posix_spawn_file_actions_t* a; posix_spawnattr_t* t; ~Cleanup() { posix_spawn_file_actions_destroy(a); posix_spawnattr_destroy(t); } } cleanup{&actions, &attributes};
    posix_spawn_file_actions_adddup2(&actions, devNull.value, 0);
    posix_spawn_file_actions_adddup2(&actions, outWrite.value, 1);
    posix_spawn_file_actions_adddup2(&actions, errWrite.value, 2);
    posix_spawn_file_actions_addclosefrom_np(&actions, 3);  // 其余继承句柄一律关闭
    if (!request.workingDirectory.empty()) posix_spawn_file_actions_addchdir_np(&actions, request.workingDirectory.c_str());
    sigset_t empty, all;
    sigemptyset(&empty);
    sigfillset(&all);
    posix_spawnattr_setsigmask(&attributes, &empty);
    posix_spawnattr_setsigdefault(&attributes, &all);
    posix_spawnattr_setpgroup(&attributes, 0);
    posix_spawnattr_setflags(&attributes, POSIX_SPAWN_SETSIGMASK | POSIX_SPAWN_SETSIGDEF | POSIX_SPAWN_SETPGROUP);

    std::vector<char*> argv;
    std::vector<std::string> storage;
    storage.push_back(request.executable);
    storage.insert(storage.end(), request.arguments.begin(), request.arguments.end());
    for (auto& item : storage) argv.push_back(item.data());
    argv.push_back(nullptr);
    std::vector<std::string> envStorage = request.environment;
    std::vector<char*> envp;
    for (auto& item : envStorage) envp.push_back(item.data());
    envp.push_back(nullptr);

    pid_t pid = 0;
    const int rc = posix_spawn(&pid, request.executable.c_str(), &actions, &attributes, argv.data(), envp.data());
    if (rc != 0) return OFSN_ERR_INTERNAL;
    ProcessGuard procGuard{pid};
    int pidFd = -1;
#if defined(__linux__) && defined(SYS_pidfd_open)
    pidFd = static_cast<int>(::syscall(SYS_pidfd_open, pid, 0U));
#endif
    Fd pidFdGuard{pidFd};
    outWrite.reset();
    errWrite.reset();
    devNull.reset();
    std::uint64_t startMs = 0;
    bool zombie = false;
    readStartTimeMs(pid, &startMs, &zombie);
    auto process = std::make_unique<PosixProcess>(
        pid, pidFdGuard.value, outRead.value, errRead.value, startMs, request.outputLimitBytes);
    // 构造成功后再移交所有权并启动线程；若 startThreads 抛异常由 ~PosixProcess 完整回收。
    procGuard.release();
    pidFdGuard.release();
    outRead.release();
    errRead.release();
    process->startThreads();
    *output = std::move(process);
    return OFSN_OK;
  } catch (const std::bad_alloc&) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (...) {
    return OFSN_ERR_INTERNAL;
  }
#else
  (void)request;
  if (output) output->reset();
  return OFSN_ERR_NOT_SUPPORTED;
#endif
}

ofsn_status_t probe(std::uint32_t processId, bool* exists, std::uint64_t* startTimeMs) noexcept {
  if (!exists || !startTimeMs) return OFSN_ERR_NULL_PTR;
  *exists = false;
  *startTimeMs = 0;
#if defined(__linux__)
  bool zombie = false;
  std::uint64_t start = 0;
  if (!readStartTimeMs(static_cast<pid_t>(processId), &start, &zombie) || zombie) return OFSN_OK;
  *exists = true;
  *startTimeMs = start;
  return OFSN_OK;
#else
  return OFSN_ERR_NOT_SUPPORTED;
#endif
}

}  // namespace ofsl::process::pal
