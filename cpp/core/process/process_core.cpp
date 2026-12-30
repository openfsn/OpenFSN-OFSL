// @aiep ofsl-process-plan-0001-v2-19-ofsbt-system-layer-parity#feature/v219-process-module
// 受控子进程 Core：全部参数先在此完成白名单校验，通过后才进入平台 PAL；句柄由槽位注册表持有。
#include "process_core.h"

#include "../../c_api/ofsn_process.h"
#include "../../pal/process/process_provider.hpp"
#include "../../runtime/ofsn_exception_status.h"
#include "../../runtime/ofsn_security_limits.h"
#include "../../runtime/ofsn_status.h"

#include <algorithm>
#include <array>
#include <cctype>
#include <chrono>
#include <condition_variable>
#include <memory>
#include <mutex>
#include <string>
#include <string_view>
#include <vector>

namespace ofsl::process {

ofsn_status_t generatedCanonicalEncodeProcessStatus(const ProcessStatus&, std::uint8_t*, std::uint64_t, std::uint64_t*) noexcept;
ofsn_status_t generatedCanonicalEncodeProcessOutput(const ProcessOutput&, std::uint8_t*, std::uint64_t, std::uint64_t*) noexcept;
ofsn_status_t generatedCanonicalEncodeProcessProbe(const ProcessProbe&, std::uint8_t*, std::uint64_t, std::uint64_t*) noexcept;

namespace {

constexpr std::size_t kMaxProcesses =
    static_cast<std::size_t>(OFSN_LIMIT_PROCESS_MAX_CONCURRENT_DEFAULT);
constexpr std::size_t kMaxPath = 4096, kMaxItems = 64, kMaxItemBytes = 8192;
constexpr std::uint32_t kDefaultOutputBytes =
    static_cast<std::uint32_t>(OFSN_LIMIT_PROCESS_MAX_OUTPUT_BYTES_DEFAULT);
constexpr std::uint32_t kMaxOutputBytes =
    static_cast<std::uint32_t>(OFSN_LIMIT_PROCESS_MAX_OUTPUT_BYTES_HARD_MAX);
constexpr std::uint32_t kMaxWaitMs = 60000;
constexpr std::uint64_t kMaxSpawnRequestBytes = 524288ULL;
constexpr std::size_t kWinCommandLineLimitUnits = 32767U;

struct Slot final {
  std::uintptr_t identity = 0;
  std::unique_ptr<pal::Process> process;
  std::optional<pal::Output> pending;  // 编码因缓冲区不足失败时暂存已取出的输出，下次调用优先返回
  bool busy = false;
  bool closing = false;
};

std::mutex cleanupMutex;
std::mutex registryMutex;
std::condition_variable registryCv;
std::array<Slot, kMaxProcesses> slots;
std::uintptr_t generation = 0;

Slot* findSlot(ofsn_process_t* handle) noexcept {
  const auto identity = reinterpret_cast<std::uintptr_t>(handle);
  if (!identity) return nullptr;
  auto& slot = slots[(identity - 1) % slots.size()];
  return slot.identity == identity && slot.process ? &slot : nullptr;
}

// 取得句柄租约：串行化同一句柄上的并发调用，期间不持有注册表锁。
class Lease final {
public:
  explicit Lease(ofsn_process_t* handle) {
    std::lock_guard<std::mutex> lock(registryMutex);
    auto* slot = findSlot(handle);
    if (!slot || slot->closing) { status_ = OFSN_ERR_NOT_INITIALIZED; return; }
    if (slot->busy) { status_ = OFSN_ERR_BUSY; return; }
    slot->busy = true;
    slot_ = slot;
    identity_ = slot->identity;
    status_ = OFSN_OK;
  }
  ~Lease() {
    if (!slot_) return;
    bool released = false;
    {
      std::lock_guard<std::mutex> lock(registryMutex);
      if (slot_->identity == identity_) {
        slot_->busy = false;
        released = true;
      }
    }
    if (released) registryCv.notify_all();
  }
  Lease(const Lease&) = delete;
  Lease& operator=(const Lease&) = delete;
  ofsn_status_t status() const noexcept { return status_; }
  Slot& slot() const noexcept { return *slot_; }
private:
  Slot* slot_ = nullptr;
  std::uintptr_t identity_ = 0;
  ofsn_status_t status_ = OFSN_ERR_NOT_INITIALIZED;
};

bool controlFree(std::string_view text) noexcept {
  return std::none_of(text.begin(), text.end(), [](char c) {
    const auto u = static_cast<unsigned char>(c);
    return u < 0x20 || u == 0x7f;
  });
}

// 对齐 Node.js 直接 argv 语义：args 元素与 env 值允许 \n / \r / \t，严禁 NUL 与其余控制字符。
bool argValueControlFree(std::string_view text) noexcept {
  return std::none_of(text.begin(), text.end(), [](char c) {
    const auto u = static_cast<unsigned char>(c);
    return (u < 0x20 && u != '\n' && u != '\r' && u != '\t') || u == 0x7f;
  });
}

bool utf8ToUtf16Units(std::string_view text, std::size_t* outUnits) noexcept {
  std::size_t units = 0;
  std::size_t i = 0;
  while (i < text.size()) {
    const auto b0 = static_cast<unsigned char>(text[i]);
    if (b0 < 0x80U) {
      ++units;
      ++i;
      continue;
    }
    std::uint32_t cp = 0;
    std::size_t seq = 0;
    if ((b0 & 0xE0U) == 0xC0U) { cp = b0 & 0x1FU; seq = 2; }
    else if ((b0 & 0xF0U) == 0xE0U) { cp = b0 & 0x0FU; seq = 3; }
    else if ((b0 & 0xF8U) == 0xF0U) { cp = b0 & 0x07U; seq = 4; }
    else return false;
    if (i + seq > text.size()) return false;
    for (std::size_t j = 1; j < seq; ++j) {
      const auto bx = static_cast<unsigned char>(text[i + j]);
      if ((bx & 0xC0U) != 0x80U) return false;
      cp = (cp << 6) | (bx & 0x3FU);
    }
    if ((seq == 2 && cp < 0x80U) || (seq == 3 && cp < 0x800U) || (seq == 4 && cp < 0x10000U)) return false;
    if (cp > 0x10FFFFU || (cp >= 0xD800U && cp <= 0xDFFFU)) return false;
    units += cp >= 0x10000U ? 2U : 1U;
    i += seq;
  }
  *outUnits = units;
  return true;
}

bool quotedArgUtf16Units(std::string_view text, std::size_t* outUnits) noexcept {
  std::size_t rawUnits = 0;
  if (!utf8ToUtf16Units(text, &rawUnits)) return false;
  const bool needsQuote = text.empty() || text.find_first_of(" \t\r\n\v\"") != std::string_view::npos;
  if (!needsQuote) {
    *outUnits = rawUnits;
    return true;
  }
  std::size_t extra = 2U;  // 首尾双引号
  std::size_t i = 0;
  while (i < text.size()) {
    std::size_t backslashes = 0;
    while (i < text.size() && text[i] == '\\') { ++backslashes; ++i; }
    if (i == text.size()) { extra += backslashes; break; }
    if (text[i] == '"') extra += backslashes + 1U;
    ++i;
  }
  *outUnits = rawUnits + extra;
  return true;
}

bool withinWindowsCommandLineLimit(const pal::SpawnRequest& request) noexcept {
#if defined(_WIN32)
  std::size_t total = 0;
  if (!quotedArgUtf16Units(request.executable, &total)) return false;
  for (const auto& arg : request.arguments) {
    std::size_t part = 0;
    if (!quotedArgUtf16Units(arg, &part)) return false;
    if (total + 1U + part >= kWinCommandLineLimitUnits) return false;
    total += 1U + part;
  }
  return total < kWinCommandLineLimitUnits;
#else
  (void)request;
  return true;
#endif
}

std::string lowerAscii(std::string_view text) {
  std::string out(text);
  std::transform(out.begin(), out.end(), out.begin(), [](unsigned char c) { return static_cast<char>(std::tolower(c)); });
  return out;
}

// 绝对路径：禁止 .. / . 段、通配与重定向字符、UNC、设备命名空间、盘符后冒号（NTFS ADS）以及尾点/尾空格段。
bool absolutePath(std::string_view path) noexcept {
  if (path.empty() || path.size() > kMaxPath || !controlFree(path)) return false;
  if (path.find_first_of("*?<>|\"") != std::string_view::npos) return false;
  const bool drive = path.size() >= 3 && std::isalpha(static_cast<unsigned char>(path[0])) && path[1] == ':'
      && (path[2] == '\\' || path[2] == '/');
  const bool posix = path.front() == '/' && (path.size() < 2 || path[1] != '/');
  if (!drive && !posix) return false;
  // 盘符（X:\ 或 X:/）之后禁止再出现 ':'，拦截 NTFS ADS（如 cmd.exe::$DATA）
  if (drive && path.find(':', 2) != std::string_view::npos) return false;
  std::size_t start = drive ? 3 : 1;
  while (start <= path.size()) {
    const auto end = path.find_first_of("\\/", start);
    const auto segment = path.substr(start, end == std::string_view::npos ? std::string_view::npos : end - start);
    if (segment == ".." || segment == ".") return false;
    // 禁止路径中任意段以 '.' 或空格 ' ' 结尾，拦截 Win32 规范化绕过（如 cmd.exe. / cmd.exe ）
    if (!segment.empty() && (segment.back() == '.' || segment.back() == ' ')) return false;
    if (end == std::string_view::npos) break;
    start = end + 1;
  }
  return true;
}

// 通用命令解释器与脚本宿主不得作为受控子进程入口。
bool deniedExecutable(std::string_view path) {
  const auto cut = path.find_last_of("\\/");
  std::string name = lowerAscii(cut == std::string_view::npos ? path : path.substr(cut + 1));
  for (const char* suffix : {".exe", ".com", ".bat", ".cmd", ".ps1", ".vbs", ".js", ".msc"}) {
    const std::string tail(suffix);
    if (name.size() > tail.size() && name.compare(name.size() - tail.size(), tail.size(), tail) == 0) {
      if (tail == ".exe" || tail == ".com") { name.resize(name.size() - tail.size()); break; }
      return true;  // 脚本类文件一律拒绝
    }
  }
  static const char* const blocked[] = {"cmd", "powershell", "pwsh", "wscript", "cscript", "mshta", "rundll32", "regsvr32",
      "sh", "bash", "dash", "zsh", "ksh", "csh", "tcsh", "fish", "env", "busybox"};
  return std::any_of(std::begin(blocked), std::end(blocked), [&](const char* item) { return name == item; });
}

bool validEnvKey(std::string_view key, std::vector<std::string>* seenLowerKeys) {
  if (key.empty() || key.size() > 128 || !controlFree(key)) return false;
  if (!(std::isalpha(static_cast<unsigned char>(key[0])) || key[0] == '_')) return false;
  if (!std::all_of(key.begin(), key.end(), [](unsigned char c) { return std::isalnum(c) || c == '_'; })) return false;
  const auto lower = lowerAscii(key);
  if (lower.rfind("ld_", 0) == 0 || lower.rfind("dyld_", 0) == 0) return false;
  // 全面阻断影响可执行查找、动态链接、TLS/密码模块配置、Shell 与解释器启动劫持的危险环境变量
  static constexpr const char* const kBlockedEnvKeys[] = {
      "path", "pathext", "openssl_conf", "openssl_engines", "sslkeylogfile",
      "ifs", "env", "bash_env", "shellopts", "ps4", "cdpath", "globignore",
      "node_options", "node_extra_ca_certs", "java_tool_options", "jdk_java_options",
      "pythonpath", "pythonstartup", "pythonhome", "perl5opt", "perl5lib",
      "rubyopt", "rubylib", "dotnet_startup_hooks", "gconv_path", "locpath",
      "nlspath", "hostaliases", "localdomain", "res_options", "tmpdir"
  };
  if (std::any_of(std::begin(kBlockedEnvKeys), std::end(kBlockedEnvKeys),
                  [&](const char* blocked) { return lower == blocked; })) {
    return false;
  }
  if (std::find(seenLowerKeys->begin(), seenLowerKeys->end(), lower) != seenLowerKeys->end()) return false;
  seenLowerKeys->push_back(lower);
  return true;
}

ofsn_status_t mapSpawnStatus(ofsn_status_t status) noexcept {
  if (status == OFSN_ERR_INVALID_ARG) return OFSN_PROCESS_ERR_EXECUTABLE_DENIED;
  if (status == OFSN_ERR_INTERNAL) return OFSN_PROCESS_ERR_SPAWN_FAILED;
  return status;
}

ProcessStatus toStatus(const pal::Status& in) {
  ProcessStatus out;
  out.processId = in.processId;
  out.startTimeMs = in.startTimeMs;
  out.running = in.running;
  out.terminatedByControl = in.terminatedByControl;
  if (in.hasExitCode) out.exitCode = in.exitCode;
  return out;
}

template <typename Callback>
ofsn_status_t guarded(Callback&& callback) noexcept {
  ofsn_status_t result = OFSN_ERR_INTERNAL;
  const auto status = runtime::invokeWithExceptionStatus([&] { result = callback(); });
  return status == OFSN_OK ? result : status;
}

bool outputArgsOk(std::uint8_t* out, std::uint64_t cap, std::uint64_t* len) noexcept { return len && (out || !cap); }

}  // namespace

ofsn_status_t ownerCleanup() noexcept {
  std::lock_guard<std::mutex> cleanupLock(cleanupMutex);
  std::vector<std::unique_ptr<pal::Process>> retired;
  {
    std::unique_lock<std::mutex> lock(registryMutex);
    for (;;) {
      std::vector<pal::Process*> busyProcesses;
      for (auto& slot : slots) {
        if (slot.identity != 0 || slot.process) {
          slot.closing = true;
          if (slot.busy && slot.process) busyProcesses.push_back(slot.process.get());
        }
      }
      if (busyProcesses.empty()) break;
      lock.unlock();
      // 锁外发送非破坏性终止信号唤醒阻塞中的 wait()/stop()；cleanupMutex 与 closing=true 保证 slot.process 不会被释放。
      for (pal::Process* proc : busyProcesses) proc->requestAbort();
      lock.lock();
      registryCv.wait(lock, [] {
        return std::none_of(slots.begin(), slots.end(), [](const Slot& slot) { return slot.busy; });
      });
    }
    for (auto& slot : slots) {
      if (slot.process) retired.push_back(std::move(slot.process));
      slot = Slot{};
    }
  }
  retired.clear();  // 锁外析构，强制收口各自进程树
  return OFSN_OK;
}

ofsn_status_t spawn(std::chrono::steady_clock::time_point, const ofsn_context_t*,
    const ofsl::ofstd::CanonicalJsonValue& requestValue, std::uint64_t requestLength,
    ofsn_process_t** outHandle) noexcept {
  if (!outHandle) return OFSN_ERR_NULL_PTR;
  *outHandle = nullptr;
  if (requestLength > kMaxSpawnRequestBytes) return OFSN_ERR_RESOURCE_EXHAUSTED;
  return guarded([&]() -> ofsn_status_t {
    using JsonKind = ofsl::ofstd::CanonicalJsonValue::Kind;
    if (requestValue.kind != JsonKind::object || requestValue.members.size() != 5U) return OFSN_ERR_INVALID_ARG;
    const auto* executableNode = requestValue.findMember("executable");
    const auto* argsNode = requestValue.findMember("args");
    const auto* envNode = requestValue.findMember("env");
    const auto* workingDirNode = requestValue.findMember("workingDirectory");
    const auto* outputLimitNode = requestValue.findMember("outputLimitBytes");
    if (!executableNode || executableNode->kind != JsonKind::string
        || !argsNode || argsNode->kind != JsonKind::array
        || !envNode || envNode->kind != JsonKind::object
        || !workingDirNode
        || !outputLimitNode) {
      return OFSN_ERR_INVALID_ARG;
    }
    if (workingDirNode->kind != JsonKind::null_value && workingDirNode->kind != JsonKind::string) {
      return OFSN_ERR_INVALID_ARG;
    }
    std::uint64_t outputLimitRaw = 0;
    if (outputLimitNode->kind == JsonKind::unsigned_integer) {
      outputLimitRaw = outputLimitNode->unsignedValue;
    } else if (outputLimitNode->kind == JsonKind::signed_integer && outputLimitNode->signedValue >= 0) {
      outputLimitRaw = static_cast<std::uint64_t>(outputLimitNode->signedValue);
    } else {
      return OFSN_ERR_INVALID_ARG;
    }
    if (outputLimitRaw > kMaxOutputBytes) return OFSN_ERR_INVALID_ARG;

    pal::SpawnRequest request;
    if (executableNode->stringValue.empty() || executableNode->stringValue.size() > kMaxPath) {
      return OFSN_ERR_INVALID_ARG;
    }
    request.executable = executableNode->stringValue;
    if (workingDirNode->kind == JsonKind::string) {
      if (workingDirNode->stringValue.size() > kMaxPath) return OFSN_ERR_INVALID_ARG;
      request.workingDirectory = workingDirNode->stringValue;
    }
    if (!absolutePath(request.executable) || (!request.workingDirectory.empty() && !absolutePath(request.workingDirectory))) {
      return OFSN_ERR_INVALID_ARG;
    }
    if (deniedExecutable(request.executable)) return OFSN_PROCESS_ERR_EXECUTABLE_DENIED;

    if (argsNode->elements.size() > kMaxItems) return OFSN_ERR_INVALID_ARG;
    request.arguments.reserve(argsNode->elements.size());
    for (const auto& item : argsNode->elements) {
      if (item.kind != JsonKind::string || item.stringValue.size() > kMaxItemBytes
          || !argValueControlFree(item.stringValue)) {
        return OFSN_ERR_INVALID_ARG;
      }
      request.arguments.push_back(item.stringValue);
    }

    if (envNode->members.size() > kMaxItems) return OFSN_ERR_INVALID_ARG;
    request.environment.reserve(envNode->members.size());
    std::vector<std::string> seenEnvKeys;
    seenEnvKeys.reserve(envNode->members.size());
    for (const auto& entry : envNode->members) {
      if (entry.second.kind != JsonKind::string || !validEnvKey(entry.first, &seenEnvKeys)) {
        return OFSN_ERR_INVALID_ARG;
      }
      if (entry.second.stringValue.size() > kMaxItemBytes || !argValueControlFree(entry.second.stringValue)) {
        return OFSN_ERR_INVALID_ARG;
      }
      request.environment.push_back(entry.first + "=" + entry.second.stringValue);
    }

    if (!withinWindowsCommandLineLimit(request)) return OFSN_ERR_INVALID_ARG;
    request.outputLimitBytes = outputLimitRaw ? static_cast<std::uint32_t>(outputLimitRaw) : kDefaultOutputBytes;

    {
      std::lock_guard<std::mutex> lock(registryMutex);
      if (std::none_of(slots.begin(), slots.end(),
              [](const Slot& slot) { return slot.identity == 0 && !slot.busy && !slot.closing; }))
        return OFSN_PROCESS_ERR_PROCESS_LIMIT;
    }
    std::unique_ptr<pal::Process> process;
    const auto status = pal::spawn(request, &process);
    if (status != OFSN_OK) return mapSpawnStatus(status);
    std::lock_guard<std::mutex> lock(registryMutex);
    for (std::size_t i = 0; i < slots.size(); ++i) {
      if (slots[i].identity != 0 || slots[i].busy || slots[i].closing) continue;
      slots[i] = Slot{};
      slots[i].process = std::move(process);
      slots[i].identity = (++generation) * slots.size() + i + 1;
      *outHandle = reinterpret_cast<ofsn_process_t*>(slots[i].identity);
      return OFSN_OK;
    }
    return OFSN_PROCESS_ERR_PROCESS_LIMIT;  // 并发抢占：process 离开作用域即收口
  });
}

ofsn_status_t status(const ofsn_context_t*, ofsn_process_t* handle, std::uint8_t* out, std::uint64_t cap,
    std::uint64_t* len) noexcept {
  if (!outputArgsOk(out, cap, len)) return OFSN_ERR_NULL_PTR;
  *len = 0;
  return guarded([&]() -> ofsn_status_t {
    Lease lease(handle);
    if (lease.status() != OFSN_OK) return lease.status();
    return generatedCanonicalEncodeProcessStatus(toStatus(lease.slot().process->status()), out, cap, len);
  });
}

ofsn_status_t readOutput(const ofsn_context_t*, ofsn_process_t* handle, std::uint32_t maxBytes, std::uint8_t* out,
    std::uint64_t cap, std::uint64_t* len) noexcept {
  if (!outputArgsOk(out, cap, len)) return OFSN_ERR_NULL_PTR;
  *len = 0;
  return guarded([&]() -> ofsn_status_t {
    if (maxBytes == 0 || maxBytes > kMaxOutputBytes) return OFSN_ERR_INVALID_ARG;
    Lease lease(handle);
    if (lease.status() != OFSN_OK) return lease.status();
    auto& slot = lease.slot();
    if (!slot.pending) slot.pending = slot.process->readOutput(maxBytes);
    ProcessOutput output;
    output.standardOutput = slot.pending->out;
    output.standardError = slot.pending->err;
    output.standardOutputTruncated = slot.pending->outTruncated;
    output.standardErrorTruncated = slot.pending->errTruncated;
    const auto status = generatedCanonicalEncodeProcessOutput(output, out, cap, len);
    const bool lengthQuery = (out == nullptr && cap == 0);
    // 仅在长度探测（out==nullptr && cap==0）或缓冲区不足时保留 pending，供后续正式读取复用。
    if (status != OFSN_ERR_BUFFER_TOO_SMALL && !(status == OFSN_OK && lengthQuery)) slot.pending.reset();
    return status;
  });
}

ofsn_status_t wait(const ofsn_context_t*, ofsn_process_t* handle, std::uint32_t timeoutMs, std::uint8_t* out,
    std::uint64_t cap, std::uint64_t* len) noexcept {
  if (!outputArgsOk(out, cap, len)) return OFSN_ERR_NULL_PTR;
  *len = 0;
  return guarded([&]() -> ofsn_status_t {
    if (timeoutMs > kMaxWaitMs) return OFSN_ERR_INVALID_ARG;
    Lease lease(handle);
    if (lease.status() != OFSN_OK) return lease.status();
    return generatedCanonicalEncodeProcessStatus(toStatus(lease.slot().process->wait(timeoutMs)), out, cap, len);
  });
}

ofsn_status_t stop(const ofsn_context_t*, ofsn_process_t* handle, std::uint32_t graceMs, std::uint8_t* out,
    std::uint64_t cap, std::uint64_t* len) noexcept {
  if (!outputArgsOk(out, cap, len)) return OFSN_ERR_NULL_PTR;
  *len = 0;
  return guarded([&]() -> ofsn_status_t {
    if (graceMs > kMaxWaitMs) return OFSN_ERR_INVALID_ARG;
    Lease lease(handle);
    if (lease.status() != OFSN_OK) return lease.status();
    pal::Status status;
    const auto result = lease.slot().process->stop(graceMs, &status);
    if (result != OFSN_OK) return OFSN_PROCESS_ERR_CONTROL_FAILED;
    return generatedCanonicalEncodeProcessStatus(toStatus(status), out, cap, len);
  });
}

ofsn_status_t kill(const ofsn_context_t*, ofsn_process_t* handle, std::uint8_t* out, std::uint64_t cap,
    std::uint64_t* len) noexcept {
  if (!outputArgsOk(out, cap, len)) return OFSN_ERR_NULL_PTR;
  *len = 0;
  return guarded([&]() -> ofsn_status_t {
    Lease lease(handle);
    if (lease.status() != OFSN_OK) return lease.status();
    pal::Status status;
    const auto result = lease.slot().process->kill(&status);
    if (result != OFSN_OK) return OFSN_PROCESS_ERR_CONTROL_FAILED;
    return generatedCanonicalEncodeProcessStatus(toStatus(status), out, cap, len);
  });
}

ofsn_status_t dispose(ofsn_process_t* handle) noexcept {
  if (!handle) return OFSN_ERR_NULL_PTR;
  std::unique_ptr<pal::Process> retired;
  {
    std::lock_guard<std::mutex> lock(registryMutex);
    auto* slot = findSlot(handle);
    if (!slot) return OFSN_OK;  // 幂等
    if (slot->busy || slot->closing) return OFSN_ERR_BUSY;
    retired = std::move(slot->process);
    *slot = Slot{};
  }
  retired.reset();  // 析构强制收口进程树
  return OFSN_OK;
}

ofsn_status_t probe(const ofsn_context_t*, std::uint32_t processId, std::uint8_t* out, std::uint64_t cap,
    std::uint64_t* len) noexcept {
  if (!outputArgsOk(out, cap, len)) return OFSN_ERR_NULL_PTR;
  *len = 0;
  return guarded([&]() -> ofsn_status_t {
    if (processId == 0) return OFSN_ERR_INVALID_ARG;
    ProcessProbe result;
    bool exists = false;
    std::uint64_t startMs = 0;
    const auto status = pal::probe(processId, &exists, &startMs);
    if (status != OFSN_OK) return status;
    result.exists = exists;
    if (exists) result.startTimeMs = startMs;
    return generatedCanonicalEncodeProcessProbe(result, out, cap, len);
  });
}

}  // namespace ofsl::process
