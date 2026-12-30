// @aiep ofsl-process-plan-0001-v2-19-ofsbt-system-layer-parity#feature/v219-process-module
// Windows 受控子进程：严格句柄白名单、每进程 Job Object（KILL_ON_JOB_CLOSE）、显式环境、有界输出。
#include "../process_provider.hpp"

#include <algorithm>
#include <atomic>
#include <chrono>
#include <mutex>
#include <string>
#include <string_view>
#include <thread>
#include <type_traits>
#include <vector>

#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>

namespace ofsl::process::pal {
namespace {

bool toWide(const std::string& utf8, std::wstring* out) {
  out->clear();
  if (utf8.empty()) return true;
  const int needed = MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, utf8.data(), static_cast<int>(utf8.size()), nullptr, 0);
  if (needed <= 0) return false;
  out->resize(static_cast<std::size_t>(needed));
  return MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, utf8.data(), static_cast<int>(utf8.size()), out->data(), needed) == needed;
}

// 按 CommandLineToArgvW 规则为单个参数追加引号转义。
void appendQuoted(std::wstring* line, const std::wstring& arg) {
  if (!arg.empty() && arg.find_first_of(L" \t\r\n\v\"") == std::wstring::npos) { line->append(arg); return; }
  line->push_back(L'"');
  for (std::size_t i = 0;; ++i) {
    std::size_t backslashes = 0;
    while (i < arg.size() && arg[i] == L'\\') { ++backslashes; ++i; }
    if (i == arg.size()) { line->append(backslashes * 2, L'\\'); break; }
    if (arg[i] == L'"') { line->append(backslashes * 2 + 1, L'\\'); line->push_back(L'"'); }
    else { line->append(backslashes, L'\\'); line->push_back(arg[i]); }
  }
  line->push_back(L'"');
}

std::uint64_t fileTimeToUnixMs(const FILETIME& ft) {
  ULARGE_INTEGER value;
  value.LowPart = ft.dwLowDateTime;
  value.HighPart = ft.dwHighDateTime;
  constexpr std::uint64_t kEpochDelta = 116444736000000000ULL;
  return value.QuadPart > kEpochDelta ? (value.QuadPart - kEpochDelta) / 10000ULL : 0ULL;
}

class WinProcess final : public Process {
public:
  WinProcess(HANDLE process, HANDLE job, HANDLE outRead, HANDLE errRead, DWORD pid, std::uint64_t startMs,
      std::uint32_t limit, bool sharesConsole)
      : process_(process), job_(job), outRead_(outRead), errRead_(errRead), pid_(pid), startMs_(startMs), limit_(limit),
        sharesConsole_(sharesConsole) {
    outThread_ = std::thread([this] { drain(outRead_, &out_, &outTruncated_, &outDone_); });
    errThread_ = std::thread([this] { drain(errRead_, &err_, &errTruncated_, &errDone_); });
  }

  ~WinProcess() override {
    stopping_.store(true);
    if (job_) TerminateJobObject(job_, 1);  // 强制收口整个进程树
    if (process_) WaitForSingleObject(process_, 5000);
    auto joinReader = [this](std::thread& thread, const std::atomic<bool>& done) {
      if (!thread.joinable()) return;
      if constexpr (std::is_same_v<std::thread::native_handle_type, HANDLE>) {
        const HANDLE threadHandle = thread.native_handle();
        for (int attempt = 0; attempt < 50 && !done.load(); ++attempt) {
          if (WaitForSingleObject(threadHandle, 20) == WAIT_OBJECT_0) break;
          CancelSynchronousIo(threadHandle);
        }
      }
      thread.join();
    };
    // 必须先 join 全部管道读线程，最后才能关闭读端句柄，防止阻塞死锁或句柄号复用损坏。
    joinReader(outThread_, outDone_);
    joinReader(errThread_, errDone_);
    if (outRead_) CloseHandle(outRead_);
    if (errRead_) CloseHandle(errRead_);
    if (job_) CloseHandle(job_);
    if (process_) CloseHandle(process_);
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
    WaitForSingleObject(process_, timeoutMs);
    return snapshot();
  }

  ofsn_status_t stop(std::uint32_t graceMs, Status* status) noexcept override {
    if (snapshot().running) {
      if (sharesConsole_) GenerateConsoleCtrlEvent(CTRL_BREAK_EVENT, pid_);  // 仅对共享控制台的进程组生效
      WaitForSingleObject(process_, graceMs);
    }
    const auto result = snapshot().running ? kill(status) : OFSN_OK;
    if (result == OFSN_OK && status) *status = snapshot();
    return result;
  }

  ofsn_status_t kill(Status* status) noexcept override {
    if (snapshot().running) {
      controlled_.store(true);
      if (!TerminateJobObject(job_, 1)) return OFSN_ERR_INTERNAL;
      WaitForSingleObject(process_, 5000);
    }
    if (status) *status = snapshot();
    return OFSN_OK;
  }

  void requestAbort() noexcept override {
    if (job_) TerminateJobObject(job_, 1);
  }

private:
  Status snapshot() noexcept {
    Status st;
    st.processId = static_cast<std::uint32_t>(pid_);
    st.startTimeMs = startMs_;
    st.terminatedByControl = controlled_.load();
    DWORD code = 0;
    if (WaitForSingleObject(process_, 0) == WAIT_TIMEOUT) { st.running = true; return st; }
    if (GetExitCodeProcess(process_, &code)) { st.hasExitCode = true; st.exitCode = static_cast<std::int32_t>(code); }
    return st;
  }

  void drain(HANDLE handle, std::vector<std::uint8_t>* sink, bool* truncated, std::atomic<bool>* done) {
    struct DoneGuard {
      std::atomic<bool>* flag;
      ~DoneGuard() { flag->store(true); }
    } doneGuard{done};
    std::vector<std::uint8_t> buffer(4096);
    while (!stopping_.load()) {
      DWORD got = 0;
      if (!ReadFile(handle, buffer.data(), static_cast<DWORD>(buffer.size()), &got, nullptr) || got == 0) break;
      std::lock_guard<std::mutex> lock(mutex_);
      const std::size_t room = sink->size() < limit_ ? limit_ - sink->size() : 0;
      const std::size_t keep = std::min<std::size_t>(room, got);
      sink->insert(sink->end(), buffer.begin(), buffer.begin() + static_cast<std::ptrdiff_t>(keep));
      if (keep < got) *truncated = true;
    }
  }

  HANDLE process_, job_, outRead_, errRead_;
  DWORD pid_;
  std::uint64_t startMs_;
  std::uint32_t limit_;
  bool sharesConsole_;
  std::mutex mutex_;
  std::vector<std::uint8_t> out_, err_;
  bool outTruncated_ = false, errTruncated_ = false;
  std::atomic<bool> controlled_{false};
  std::atomic<bool> stopping_{false};
  std::atomic<bool> outDone_{false};
  std::atomic<bool> errDone_{false};
  std::thread outThread_, errThread_;
};

struct HandleGuard {
  HANDLE value = nullptr;
  ~HandleGuard() { reset(); }
  void reset() { if (value && value != INVALID_HANDLE_VALUE) CloseHandle(value); value = nullptr; }
  HANDLE release() { HANDLE h = value; value = nullptr; return h; }
};

bool isDeniedExecutableName(std::wstring_view path) noexcept {
  const auto cut = path.find_last_of(L"\\/");
  std::wstring name(cut == std::wstring_view::npos ? path : path.substr(cut + 1));
  for (wchar_t& ch : name) {
    if (ch >= L'A' && ch <= L'Z') ch = static_cast<wchar_t>(ch - L'A' + L'a');
  }
  for (const wchar_t* suffix : {L".exe", L".com", L".bat", L".cmd", L".ps1", L".vbs", L".js", L".msc"}) {
    const std::wstring_view tail(suffix);
    if (name.size() > tail.size() && name.compare(name.size() - tail.size(), tail.size(), tail) == 0) {
      if (tail == L".exe" || tail == L".com") {
        name.resize(name.size() - tail.size());
        break;
      }
      return true;
    }
  }
  static constexpr std::wstring_view kBlocked[] = {
      L"cmd", L"powershell", L"pwsh", L"wscript", L"cscript", L"mshta", L"rundll32", L"regsvr32",
      L"sh", L"bash", L"dash", L"zsh", L"ksh", L"csh", L"tcsh", L"fish", L"env", L"busybox",
  };
  return std::any_of(std::begin(kBlocked), std::end(kBlocked), [&](std::wstring_view item) { return name == item; });
}

ofsn_status_t validateWindowsExecutablePath(const std::wstring& exe) {
  if (exe.size() < 4 || exe[1] != L':' || (exe[2] != L'\\' && exe[2] != L'/')) return OFSN_ERR_INVALID_ARG;
  // 逐级检查路径前缀，拒绝中间目录 Junction / 目录符号链接等重解析点
  std::size_t pos = 3;
  while (pos < exe.size()) {
    const auto sep = exe.find_first_of(L"\\/", pos);
    if (sep == std::wstring::npos) break;
    if (sep > pos) {
      const std::wstring prefix = exe.substr(0, sep);
      const DWORD dirAttrs = GetFileAttributesW(prefix.c_str());
      if (dirAttrs == INVALID_FILE_ATTRIBUTES || (dirAttrs & FILE_ATTRIBUTE_REPARSE_POINT)
          || !(dirAttrs & FILE_ATTRIBUTE_DIRECTORY)) {
        return OFSN_ERR_INVALID_ARG;
      }
    }
    pos = sep + 1;
  }

  const DWORD attrs = GetFileAttributesW(exe.c_str());
  if (attrs == INVALID_FILE_ATTRIBUTES || (attrs & (FILE_ATTRIBUTE_DIRECTORY | FILE_ATTRIBUTE_REPARSE_POINT))) {
    return OFSN_ERR_INVALID_ARG;
  }

  HandleGuard fileHandle;
  fileHandle.value = CreateFileW(exe.c_str(), FILE_READ_ATTRIBUTES,
      FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, nullptr, OPEN_EXISTING,
      FILE_FLAG_OPEN_REPARSE_POINT, nullptr);
  if (fileHandle.value == INVALID_HANDLE_VALUE) {
    fileHandle.value = nullptr;
    return OFSN_ERR_INVALID_ARG;
  }
  BY_HANDLE_FILE_INFORMATION fileInfo{};
  if (!GetFileInformationByHandle(fileHandle.value, &fileInfo)
      || (fileInfo.dwFileAttributes & (FILE_ATTRIBUTE_DIRECTORY | FILE_ATTRIBUTE_REPARSE_POINT))) {
    return OFSN_ERR_INVALID_ARG;
  }
  const DWORD needed = GetFinalPathNameByHandleW(fileHandle.value, nullptr, 0, FILE_NAME_NORMALIZED);
  if (needed == 0) return OFSN_ERR_INVALID_ARG;
  std::wstring finalPath(static_cast<std::size_t>(needed), L'\0');
  const DWORD written = GetFinalPathNameByHandleW(fileHandle.value, finalPath.data(), needed, FILE_NAME_NORMALIZED);
  if (written == 0 || written >= needed) return OFSN_ERR_INVALID_ARG;
  finalPath.resize(static_cast<std::size_t>(written));
  if (isDeniedExecutableName(finalPath)) return OFSN_ERR_INVALID_ARG;
  return OFSN_OK;
}

}  // namespace

ofsn_status_t spawn(const SpawnRequest& request, std::unique_ptr<Process>* output) noexcept {
  if (!output) return OFSN_ERR_NULL_PTR;
  output->reset();
  try {
    std::wstring exe, cwd;
    if (!toWide(request.executable, &exe) || !toWide(request.workingDirectory, &cwd)) return OFSN_ERR_INVALID_ARG;
    const ofsn_status_t exeCheckStatus = validateWindowsExecutablePath(exe);
    if (exeCheckStatus != OFSN_OK) return exeCheckStatus;

    std::wstring commandLine;
    appendQuoted(&commandLine, exe);
    for (const auto& arg : request.arguments) {
      std::wstring wide;
      if (!toWide(arg, &wide)) return OFSN_ERR_INVALID_ARG;
      commandLine.push_back(L' ');
      appendQuoted(&commandLine, wide);
    }
    std::vector<std::wstring> env;
    for (const auto& item : request.environment) {
      std::wstring wide;
      if (!toWide(item, &wide)) return OFSN_ERR_INVALID_ARG;
      env.push_back(std::move(wide));
    }
    std::sort(env.begin(), env.end(), [](const std::wstring& a, const std::wstring& b) {
      return CompareStringOrdinal(a.c_str(), -1, b.c_str(), -1, TRUE) == CSTR_LESS_THAN;
    });
    std::wstring envBlock;
    for (const auto& item : env) { envBlock += item; envBlock.push_back(L'\0'); }
    envBlock.push_back(L'\0');
    if (env.empty()) envBlock.push_back(L'\0');

    SECURITY_ATTRIBUTES inheritable{sizeof(SECURITY_ATTRIBUTES), nullptr, TRUE};
    HandleGuard outRead, outWrite, errRead, errWrite, nul;
    if (!CreatePipe(&outRead.value, &outWrite.value, &inheritable, 0) || !CreatePipe(&errRead.value, &errWrite.value, &inheritable, 0))
      return OFSN_ERR_INTERNAL;
    SetHandleInformation(outRead.value, HANDLE_FLAG_INHERIT, 0);
    SetHandleInformation(errRead.value, HANDLE_FLAG_INHERIT, 0);
    nul.value = CreateFileW(L"NUL", GENERIC_READ, FILE_SHARE_READ | FILE_SHARE_WRITE, &inheritable, OPEN_EXISTING, 0, nullptr);
    if (nul.value == INVALID_HANDLE_VALUE) { nul.value = nullptr; return OFSN_ERR_INTERNAL; }

    // 句柄白名单：子进程只继承 stdin/stdout/stderr 三个句柄，宿主其余可继承句柄一律不泄漏。
    HANDLE inherited[3] = {nul.value, outWrite.value, errWrite.value};
    SIZE_T listBytes = 0;
    InitializeProcThreadAttributeList(nullptr, 1, 0, &listBytes);
    std::vector<std::uint8_t> listStorage(listBytes);
    auto* attributeList = reinterpret_cast<LPPROC_THREAD_ATTRIBUTE_LIST>(listStorage.data());
    if (!InitializeProcThreadAttributeList(attributeList, 1, 0, &listBytes)) return OFSN_ERR_INTERNAL;
    struct ListGuard { LPPROC_THREAD_ATTRIBUTE_LIST list; ~ListGuard() { DeleteProcThreadAttributeList(list); } } listGuard{attributeList};
    if (!UpdateProcThreadAttribute(attributeList, 0, PROC_THREAD_ATTRIBUTE_HANDLE_LIST, inherited, sizeof inherited, nullptr, nullptr))
      return OFSN_ERR_INTERNAL;

    STARTUPINFOEXW startup{};
    startup.StartupInfo.cb = sizeof(startup);
    startup.StartupInfo.dwFlags = STARTF_USESTDHANDLES;
    startup.StartupInfo.hStdInput = nul.value;
    startup.StartupInfo.hStdOutput = outWrite.value;
    startup.StartupInfo.hStdError = errWrite.value;
    startup.lpAttributeList = attributeList;

    const bool sharesConsole = GetConsoleWindow() != nullptr;
    DWORD flags = EXTENDED_STARTUPINFO_PRESENT | CREATE_SUSPENDED | CREATE_NEW_PROCESS_GROUP | CREATE_UNICODE_ENVIRONMENT;
    if (!sharesConsole) flags |= CREATE_NO_WINDOW;
    PROCESS_INFORMATION info{};
    if (!CreateProcessW(exe.c_str(), commandLine.data(), nullptr, nullptr, TRUE, flags, envBlock.data(),
            cwd.empty() ? nullptr : cwd.c_str(), &startup.StartupInfo, &info))
      return OFSN_ERR_INTERNAL;
    HandleGuard processHandle{info.hProcess}, threadHandle{info.hThread};

    HandleGuard job;
    job.value = CreateJobObjectW(nullptr, nullptr);
    JOBOBJECT_EXTENDED_LIMIT_INFORMATION limits{};
    limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
    if (!job.value || !SetInformationJobObject(job.value, JobObjectExtendedLimitInformation, &limits, sizeof limits)
        || !AssignProcessToJobObject(job.value, info.hProcess)) {
      TerminateProcess(info.hProcess, 1);
      return OFSN_ERR_INTERNAL;
    }
    if (ResumeThread(info.hThread) == static_cast<DWORD>(-1)) { TerminateProcess(info.hProcess, 1); return OFSN_ERR_INTERNAL; }

    FILETIME created{}, exited{}, kernel{}, user{};
    GetProcessTimes(info.hProcess, &created, &exited, &kernel, &user);
    // 父端关闭子端写入句柄，读取线程才能在子进程树退出后收到 EOF。
    outWrite.reset();
    errWrite.reset();
    nul.reset();
    auto process = std::make_unique<WinProcess>(processHandle.release(), job.release(), outRead.release(), errRead.release(),
        info.dwProcessId, fileTimeToUnixMs(created), request.outputLimitBytes, sharesConsole);
    *output = std::move(process);
    return OFSN_OK;
  } catch (const std::bad_alloc&) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (...) {
    return OFSN_ERR_INTERNAL;
  }
}

ofsn_status_t probe(std::uint32_t processId, bool* exists, std::uint64_t* startTimeMs) noexcept {
  if (!exists || !startTimeMs) return OFSN_ERR_NULL_PTR;
  *exists = false;
  *startTimeMs = 0;
  HANDLE handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION | SYNCHRONIZE, FALSE, processId);
  if (!handle) return GetLastError() == ERROR_INVALID_PARAMETER ? OFSN_OK : OFSN_ERR_PERMISSION_DENIED;
  HandleGuard guard{handle};
  if (WaitForSingleObject(handle, 0) == WAIT_TIMEOUT) {
    FILETIME created{}, exited{}, kernel{}, user{};
    if (GetProcessTimes(handle, &created, &exited, &kernel, &user)) {
      *exists = true;
      *startTimeMs = fileTimeToUnixMs(created);
    }
  }
  return OFSN_OK;
}

}  // namespace ofsl::process::pal
