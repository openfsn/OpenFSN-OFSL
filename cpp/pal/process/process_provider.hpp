// @aiep ofsl-process-plan-0001-v2-19-ofsbt-system-layer-parity#feature/v219-process-module
#ifndef OPENFSN_OFSL_CPP_PAL_PROCESS_PROCESS_PROVIDER_HPP_
#define OPENFSN_OFSL_CPP_PAL_PROCESS_PROCESS_PROVIDER_HPP_

// 子进程 PAL 抽象：Core 完成全部校验后才调用；PAL 只负责平台相关的受控创建与进程树收口。
#include "../../runtime/ofsn_status.h"

#include <cstdint>
#include <memory>
#include <string>
#include <vector>

namespace ofsl::process::pal {

struct SpawnRequest final {
  std::string executable;                 // 已校验的绝对路径（UTF-8）
  std::vector<std::string> arguments;     // 不含 argv[0]
  std::vector<std::string> environment;   // 已校验的 KEY=VALUE；绝不继承父环境
  std::string workingDirectory;           // 空串表示沿用宿主目录
  std::uint32_t outputLimitBytes = 0;     // 每个输出流的捕获上限
};

struct Status final {
  std::uint32_t processId = 0;
  std::uint64_t startTimeMs = 0;
  bool running = false;
  bool hasExitCode = false;
  std::int32_t exitCode = 0;
  bool terminatedByControl = false;
};

struct Output final {
  std::vector<std::uint8_t> out, err;
  bool outTruncated = false, errTruncated = false;
};

// 一个受控子进程；析构必须强制收口整个进程树并释放全部句柄。
class Process {
public:
  virtual ~Process() = default;
  virtual Status status() noexcept = 0;
  virtual Output readOutput(std::uint32_t maxBytes) = 0;
  virtual Status wait(std::uint32_t timeoutMs) noexcept = 0;
  virtual ofsn_status_t stop(std::uint32_t graceMs, Status* status) noexcept = 0;
  virtual ofsn_status_t kill(Status* status) noexcept = 0;
  // 在 ownerCleanup 等待租约释放前发起非阻塞终止，唤醒可能阻塞在 wait()/stop() 的线程；实现必须线程安全。
  virtual void requestAbort() noexcept {}
};

ofsn_status_t spawn(const SpawnRequest& request, std::unique_ptr<Process>* output) noexcept;
ofsn_status_t probe(std::uint32_t processId, bool* exists, std::uint64_t* startTimeMs) noexcept;

}  // namespace ofsl::process::pal

#endif
