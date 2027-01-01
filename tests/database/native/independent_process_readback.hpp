#ifndef OFSL_TEST_DATABASE_INDEPENDENT_PROCESS_READBACK_HPP
#define OFSL_TEST_DATABASE_INDEPENDENT_PROCESS_READBACK_HPP

#include "matrix_support.hpp"
#include "Database.hpp"

#include <array>
#include <cstdint>
#include <fstream>
#include <iterator>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#if defined(_WIN32) || (defined(__linux__) && !defined(__ANDROID__))
#if defined(__linux__) && !defined(__ANDROID__)
#include <cerrno>
#include <chrono>
#include <csignal>
#include <cstring>
#include <sys/wait.h>
#include <thread>
#include <unistd.h>
#endif
namespace database_matrix {
namespace independent_process_detail {
using namespace openfsn::database;

constexpr std::int64_t kRecordId = 73;
constexpr std::int64_t kRecordValue = 9007199254740995LL;
#ifdef _WIN32
constexpr DWORD kChildTimeoutMs = 30000;
constexpr DWORD kChildTerminationWaitMs = 5000;
#else
constexpr int kChildTimeoutMs = 30000;
constexpr int kChildTerminationWaitMs = 5000;
#endif

std::string encodeHex(std::string_view value) {
  static constexpr char digits[] = "0123456789abcdef";
  std::string result;
  result.reserve(value.size() * 2);
  for (const unsigned char byte : value) {
    result.push_back(digits[byte >> 4U]);
    result.push_back(digits[byte & 0x0fU]);
  }
  return result;
}

std::string decodeHex(std::string_view value) {
  if (value.empty() || value.size() % 2 != 0) throw std::invalid_argument("跨进程路径编码无效");
  std::string result;
  result.reserve(value.size() / 2);
  for (std::size_t i = 0; i < value.size(); i += 2) {
    const auto high = hexDigit(value[i]);
    const auto low = hexDigit(value[i + 1]);
    result.push_back(static_cast<char>((high << 4U) | low));
  }
  return result;
}

DatabaseValue int64Value(std::int64_t value) {
  DatabaseValue result{};
  result.tag = ValueTag::INT64;
  result.int64Value = value;
  return result;
}

EntityId entityId(std::int64_t value) {
  EntityId result{};
  result.key.set("id", int64Value(value));
  return result;
}

template <typename T>
T requireSdkOk(openfsn::Result<T>&& res, const char* label) {
  if (!res.ok()) {
    throw std::runtime_error(std::string(label) + ": status=" + std::to_string(res.code())
        + " (" + res.name() + ")");
  }
  if constexpr (!std::is_void_v<T>) return std::move(res.value());
}

void requireSdkOk(const openfsn::Status& status, const char* label) {
  if (!status.ok()) {
    throw std::runtime_error(std::string(label) + ": status=" + std::to_string(status.code())
        + " (" + status.name() + ")");
  }
}

void expectRecord(const openfsn::Optional<EntityRow>& row) {
  if (!row.has_value() || row->fields.size() != 2) throw std::runtime_error("独立进程读回记录缺失或字段数不符");
  for (const auto& [field, expected] : std::array<std::pair<const char*, std::int64_t>, 2>{
      std::pair{"id", kRecordId}, std::pair{"value", kRecordValue}}) {
    const auto* found = row->fields.find(field);
    if (found == nullptr || found->tag != ValueTag::INT64
        || !found->int64Value.has_value() || *found->int64Value != expected)
      throw std::runtime_error(std::string("独立进程读回整数不匹配：") + field);
  }
}

void runDatabaseChild(std::string_view mode, const fs::path& database) {
  if (mode != "write" && mode != "read") throw std::invalid_argument("跨进程数据库模式无效");
  Fixture fixture(1, database, mode == "write");
  const auto openRequest = parse(R"({"context":{"permissions":["database.open"]}})");
  const auto transactionRequest = parse(R"({"context":{"permissions":["database.transaction"]}})");
  const auto executeRequest = parse(R"({"context":{"permissions":["database.execute"]}})");
  const auto queryRequest = parse(R"({"context":{"permissions":["database.query"]}})");
  Context openContext(fixture, openRequest, "database.open");
  Context transactionContext(fixture, transactionRequest, "database.transaction");
  Context executeContext(fixture, executeRequest, "database.execute");
  Context queryContext(fixture, queryRequest, "database.query");
  const OfslContext openAuth(openContext.value);
  const OfslContext transactionAuth(transactionContext.value);
  const OfslContext executeAuth(executeContext.value);
  const OfslContext queryAuth(queryContext.value);
  auto session = requireSdkOk(Database::open(openAuth, "matrix", openfsn::nullopt), "Database::open");
  auto repository = requireSdkOk(session.getRepository(openAuth, "records"), "Session::getRepository");

  if (mode == "write") {
    requireSdkOk(session.begin(transactionAuth), "Session::begin");
    EntityRecord record;
    record.set("id", int64Value(kRecordId));
    record.set("value", int64Value(kRecordValue));
    const auto receipt = requireSdkOk(repository.insert(executeAuth, record), "Repository::insert");
    if (receipt.outcome != OperationOutcome::COMPLETED
        || receipt.commitState != CommitState::UNCOMMITTED
        || !receipt.affectedRows.has_value() || *receipt.affectedRows != 1)
      throw std::runtime_error("跨进程写入事务回执不符");
    requireSdkOk(session.commit(transactionAuth), "Session::commit");
    expectRecord(requireSdkOk(repository.find(queryAuth, entityId(kRecordId)), "Repository::find after commit"));
  } else {
    expectRecord(requireSdkOk(repository.find(queryAuth, entityId(kRecordId)), "Repository::find read"));
  }

  repository.dispose();
  session.dispose();
}

void writeFailure(const fs::path& logPath, const char* message) noexcept {
  try {
    std::ofstream log(logPath, std::ios::binary | std::ios::trunc);
    log << message;
  } catch (...) {}
}

#ifdef _WIN32
std::wstring quoteWindowsArgument(std::wstring_view argument) {
  std::wstring result = L"\"";
  std::size_t slashes = 0;
  for (const wchar_t character : argument) {
    if (character == L'\\') {
      ++slashes;
    } else if (character == L'\"') {
      result.append(slashes * 2 + 1, L'\\');
      result.push_back(L'\"');
      slashes = 0;
    } else {
      result.append(slashes, L'\\');
      result.push_back(character);
      slashes = 0;
    }
  }
  result.append(slashes * 2, L'\\');
  result.push_back(L'\"');
  return result;
}

std::wstring currentExecutablePath() {
  std::vector<wchar_t> buffer(32768);
  const auto length = GetModuleFileNameW(nullptr, buffer.data(), static_cast<DWORD>(buffer.size()));
  if (length == 0 || length >= buffer.size()) throw std::runtime_error("无法解析 Native 矩阵驱动路径");
  return {buffer.data(), length};
}
#endif

std::string readFailureLog(const fs::path& path) {
  std::ifstream input(path, std::ios::binary);
  if (!input) return {};
  return {std::istreambuf_iterator<char>(input), std::istreambuf_iterator<char>()};
}

#ifdef _WIN32
void runChildProcess(std::wstring_view executable, std::string_view mode,
    const fs::path& database, const fs::path& logPath, bool& preserveArtifacts) {
  const auto databaseHex = encodeHex(pathUtf8(database));
  const auto logHex = encodeHex(pathUtf8(logPath));
  std::wstring commandLine = quoteWindowsArgument(executable);
  commandLine += L" --database-process-readback-";
  commandLine += mode == "write" ? L"write " : L"read ";
  for (const auto character : databaseHex) commandLine.push_back(static_cast<wchar_t>(character));
  commandLine.push_back(L' ');
  for (const auto character : logHex) commandLine.push_back(static_cast<wchar_t>(character));
  std::vector<wchar_t> mutableCommand(commandLine.begin(), commandLine.end());
  mutableCommand.push_back(L'\0');

  struct JobObjectHandle final {
    HANDLE value{};
    ~JobObjectHandle() {
      if (value) CloseHandle(value);
    }
  } job{CreateJobObjectW(nullptr, nullptr)};
  if (!job.value) throw std::runtime_error("无法创建跨进程 Job Object，Win32=" + std::to_string(GetLastError()));
  JOBOBJECT_EXTENDED_LIMIT_INFORMATION jobLimits{};
  jobLimits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
  if (!SetInformationJobObject(job.value, JobObjectExtendedLimitInformation, &jobLimits, sizeof(jobLimits)))
    throw std::runtime_error("无法配置跨进程 Job Object，Win32=" + std::to_string(GetLastError()));

  STARTUPINFOW startup{};
  startup.cb = sizeof(startup);
  PROCESS_INFORMATION process{};
  const std::wstring image(executable);
  if (!CreateProcessW(image.c_str(), mutableCommand.data(), nullptr, nullptr, FALSE,
      CREATE_NO_WINDOW | CREATE_SUSPENDED, nullptr, nullptr, &startup, &process)) {
    throw std::runtime_error("跨进程 " + std::string(mode) + " 启动失败，Win32=" + std::to_string(GetLastError()));
  }
  struct ProcessHandles final {
    PROCESS_INFORMATION& value;
    HANDLE job{};
    ~ProcessHandles() {
      if (job) CloseHandle(job);
      if (value.hThread) CloseHandle(value.hThread);
      if (value.hProcess) CloseHandle(value.hProcess);
    }
    bool terminateAndWait(DWORD exitCode) noexcept {
      bool jobClosed = true;
      if (job) {
        (void)TerminateJobObject(job, exitCode);
        jobClosed = CloseHandle(job) != FALSE;
        if (jobClosed) job = nullptr;
      }
      if (!value.hProcess) return jobClosed;
      DWORD wait = WaitForSingleObject(value.hProcess, kChildTerminationWaitMs);
      if (wait != WAIT_OBJECT_0) {
        if (!TerminateProcess(value.hProcess, exitCode) && GetLastError() != ERROR_ACCESS_DENIED)
          return false;
        wait = WaitForSingleObject(value.hProcess, kChildTerminationWaitMs);
      }
      return jobClosed && wait == WAIT_OBJECT_0;
    }
  } handles{process, job.value};
  job.value = nullptr;

  if (!AssignProcessToJobObject(handles.job, process.hProcess)) {
    const auto error = GetLastError();
    if (!handles.terminateAndWait(ERROR_PROCESS_ABORTED)) preserveArtifacts = true;
    throw std::runtime_error("跨进程 " + std::string(mode) + " 加入 Job Object 失败，Win32=" + std::to_string(error));
  }
  if (ResumeThread(process.hThread) == static_cast<DWORD>(-1)) {
    const auto error = GetLastError();
    if (!handles.terminateAndWait(ERROR_PROCESS_ABORTED)) preserveArtifacts = true;
    throw std::runtime_error("跨进程 " + std::string(mode) + " 恢复启动失败，Win32=" + std::to_string(error));
  }

  const auto wait = WaitForSingleObject(process.hProcess, kChildTimeoutMs);
  if (wait == WAIT_TIMEOUT) {
    if (!handles.terminateAndWait(ERROR_TIMEOUT)) {
      preserveArtifacts = true;
      throw std::runtime_error("跨进程 " + std::string(mode) + " 超过 30 秒，且无法确认子进程已退出；数据库文件保留");
    }
    throw std::runtime_error("跨进程 " + std::string(mode) + " 超过 30 秒，已终止子进程");
  }
  if (wait != WAIT_OBJECT_0) {
    const auto error = GetLastError();
    if (!handles.terminateAndWait(ERROR_PROCESS_ABORTED)) {
      preserveArtifacts = true;
      throw std::runtime_error("等待跨进程 " + std::string(mode) + " 失败，且无法确认子进程已退出；数据库文件保留");
    }
    throw std::runtime_error("等待跨进程 " + std::string(mode) + " 失败，Win32=" + std::to_string(error));
  }
  DWORD exitCode = 0;
  if (!GetExitCodeProcess(process.hProcess, &exitCode))
    throw std::runtime_error("无法读取跨进程 " + std::string(mode) + " 退出码");
  if (exitCode != 0) {
    const auto details = readFailureLog(logPath);
    throw std::runtime_error("跨进程 " + std::string(mode) + " 失败，退出码=" + std::to_string(exitCode)
        + (details.empty() ? std::string{} : ", " + details));
  }
}
#else
std::string currentExecutablePath() {
  std::vector<char> buffer(4096);
  for (;;) {
    const ssize_t length = ::readlink("/proc/self/exe", buffer.data(), buffer.size());
    if (length < 0) throw std::runtime_error(std::string("无法解析 Linux 矩阵驱动路径：") + std::strerror(errno));
    if (static_cast<std::size_t>(length) < buffer.size()) {
      return std::string(buffer.data(), static_cast<std::size_t>(length));
    }
    buffer.resize(buffer.size() * 2);
  }
}

void runChildProcess(std::string_view executable, std::string_view mode,
    const fs::path& database, const fs::path& logPath, bool& preserveArtifacts) {
  const std::string exePath(executable);
  const std::string flag = std::string("--database-process-readback-") + (mode == "write" ? "write" : "read");
  const std::string databaseHex = encodeHex(pathUtf8(database));
  const std::string logHex = encodeHex(pathUtf8(logPath));
  const pid_t child = ::fork();
  if (child < 0) {
    throw std::runtime_error("跨进程 " + std::string(mode) + " fork 失败：" + std::strerror(errno));
  }
  if (child == 0) {
    ::execl(exePath.c_str(), exePath.c_str(), flag.c_str(), databaseHex.c_str(), logHex.c_str(), static_cast<char*>(nullptr));
    ::_exit(127);
  }
  const auto deadline = std::chrono::steady_clock::now() + std::chrono::milliseconds(kChildTimeoutMs);
  int status = 0;
  for (;;) {
    const pid_t waited = ::waitpid(child, &status, WNOHANG);
    if (waited == child) break;
    if (waited < 0) {
      if (errno == EINTR) continue;
      (void)::kill(child, SIGKILL);
      (void)::waitpid(child, &status, 0);
      preserveArtifacts = true;
      throw std::runtime_error("等待跨进程 " + std::string(mode) + " 失败：" + std::strerror(errno));
    }
    if (std::chrono::steady_clock::now() >= deadline) {
      (void)::kill(child, SIGKILL);
      const auto killDeadline = std::chrono::steady_clock::now() + std::chrono::milliseconds(kChildTerminationWaitMs);
      bool reaped = false;
      while (std::chrono::steady_clock::now() < killDeadline) {
        if (::waitpid(child, &status, WNOHANG) == child) { reaped = true; break; }
        std::this_thread::sleep_for(std::chrono::milliseconds(10));
      }
      if (!reaped) {
        preserveArtifacts = true;
        throw std::runtime_error("跨进程 " + std::string(mode) + " 超过 30 秒，且无法确认子进程已退出；数据库文件保留");
      }
      throw std::runtime_error("跨进程 " + std::string(mode) + " 超过 30 秒，已终止子进程");
    }
    std::this_thread::sleep_for(std::chrono::milliseconds(5));
  }
  if (!WIFEXITED(status) || WEXITSTATUS(status) != 0) {
    const auto details = readFailureLog(logPath);
    const int code = WIFEXITED(status) ? WEXITSTATUS(status) : -WTERMSIG(status);
    throw std::runtime_error("跨进程 " + std::string(mode) + " 失败，退出码=" + std::to_string(code)
        + (details.empty() ? std::string{} : ", " + details));
  }
}
#endif

void removeIfPresent(const fs::path& path) {
  std::error_code error;
  (void)fs::remove(path, error);
  if (error || fs::exists(path)) throw std::runtime_error("无法清理跨进程测试临时文件：" + pathUtf8(path));
}

struct ArtifactCleanup final {
  fs::path database;
  fs::path log;
  bool preserveOnFailure{};
  ~ArtifactCleanup() {
    if (preserveOnFailure) return;
    std::error_code ignored;
    fs::remove(log, ignored);
    for (const auto suffix : {"", "-journal", "-wal", "-shm"})
      fs::remove(fs::path(database.native() + fs::path(suffix).native()), ignored);
  }
  void finish() {
    removeIfPresent(log);
    for (const auto suffix : {"", "-journal", "-wal", "-shm"})
      removeIfPresent(fs::path(database.native() + fs::path(suffix).native()));
  }
};
}  // namespace independent_process_detail

inline int runIndependentProcessReadbackChild(std::string_view mode,
    std::string_view databaseHex, std::string_view logHex) noexcept {
  using namespace independent_process_detail;
  fs::path logPath;
  try {
    const auto dbRaw = decodeHex(databaseHex);
    const auto logRaw = decodeHex(logHex);
    const fs::path databasePath(std::u8string(reinterpret_cast<const char8_t*>(dbRaw.data()), dbRaw.size()));
    logPath = fs::path(std::u8string(reinterpret_cast<const char8_t*>(logRaw.data()), logRaw.size()));
    runDatabaseChild(mode, databasePath);
    return 0;
  } catch (const std::exception& failure) {
    if (!logPath.empty()) writeFailure(logPath, failure.what());
    return 1;
  } catch (...) {
    if (!logPath.empty()) writeFailure(logPath, "跨进程验证发生非标准异常");
    return 1;
  }
}

inline void verifyIndependentProcessReadback(const Fixture& fixture) {
  using namespace independent_process_detail;
  const auto database = fixture.root / "independent-process.sqlite3";
  const auto log = fixture.root / "independent-process.log";
  if (fs::exists(database) || fs::exists(log)) throw std::runtime_error("跨进程测试拒绝复用旧文件");
  ArtifactCleanup cleanup{database, log};
  const auto executable = currentExecutablePath();
  runChildProcess(executable, "write", database, log, cleanup.preserveOnFailure);
  if (!fs::is_regular_file(database)) throw std::runtime_error("写入进程未生成数据库文件");
  runChildProcess(executable, "read", database, log, cleanup.preserveOnFailure);
  cleanup.finish();
}
}  // namespace database_matrix
#endif

#endif
