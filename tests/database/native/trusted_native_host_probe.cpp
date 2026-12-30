#include "trusted_native_host_probe.hpp"

#ifdef _WIN32

#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <Windows.h>
#include <sddl.h>
#include <userenv.h>

#include <soci/connection-parameters.h>
#include <soci/session.h>
#include <soci/sqlite3/soci-sqlite3.h>
#include <soci/transaction.h>

#include <algorithm>
#include <array>
#include <cctype>
#include <cstddef>
#include <cstdint>
#include <filesystem>
#include <fstream>
#include <initializer_list>
#include <iostream>
#include <stdexcept>
#include <string>
#include <string_view>
#include <system_error>
#include <utility>
#include <vector>

#ifndef OFSL_DATABASE_PROJECT_ROOT
#error OFSL_DATABASE_PROJECT_ROOT must identify the current checkout
#endif

namespace {
namespace fs = std::filesystem;

constexpr DWORD kGuestDeniedPrefix = 0x00010000;
constexpr DWORD kGuestIdentityFailure = 0x00020000;
constexpr DWORD kGuestSentinelOpenPrefix = 0x00030000;
constexpr DWORD kGuestSentinelReadPrefix = 0x00040000;
constexpr DWORD kGuestSentinelMismatch = 0x00050001;
constexpr DWORD kGuestTargetOpenPrefix = 0x00060000;
constexpr DWORD kGuestTargetReadPrefix = 0x00070000;
constexpr DWORD kGuestTargetOpened = 0x00080001;
constexpr DWORD kGuestDenied = kGuestDeniedPrefix | ERROR_ACCESS_DENIED;
constexpr DWORD kGuestWaitMs = 30000;
constexpr DWORD kGuestTerminateWaitMs = 5000;
constexpr char kSentinel[] = "OFSL trusted native host probe sentinel v1\n";

struct ProbeFailure final : std::runtime_error {
  ProbeFailure(std::string stage, DWORD code, std::string detail)
      : std::runtime_error(std::move(detail)), stage(std::move(stage)), code(code) {}
  std::string stage;
  DWORD code;
};

struct CleanupState final {
  bool safeToClean = true;
};

void report(std::string_view stage, bool success, DWORD code, std::string_view detail) {
  std::cerr << "[database-trusted-host-probe] 阶段=" << stage
            << " 结果=" << (success ? "通过" : "失败")
            << " win32=" << code << " 详情=" << detail << std::endl;
}

[[noreturn]] void fail(std::string stage, DWORD code, std::string detail) {
  throw ProbeFailure(std::move(stage), code, std::move(detail));
}

class ScopedHandle final {
 public:
  explicit ScopedHandle(HANDLE value = nullptr) : value_(value) {}
  ~ScopedHandle() { reset(); }
  ScopedHandle(const ScopedHandle&) = delete;
  ScopedHandle& operator=(const ScopedHandle&) = delete;
  HANDLE get() const { return value_; }
  HANDLE release() { const auto value = value_; value_ = nullptr; return value; }
  void reset(HANDLE value = nullptr) {
    if (value_ && value_ != INVALID_HANDLE_VALUE) CloseHandle(value_);
    value_ = value;
  }
 private:
  HANDLE value_;
};

class ScopedLocalMemory final {
 public:
  explicit ScopedLocalMemory(HLOCAL value = nullptr) : value_(value) {}
  ~ScopedLocalMemory() { if (value_) LocalFree(value_); }
  ScopedLocalMemory(const ScopedLocalMemory&) = delete;
  ScopedLocalMemory& operator=(const ScopedLocalMemory&) = delete;
  HLOCAL get() const { return value_; }
 private:
  HLOCAL value_;
};

class ProbeRoot final {
 public:
  explicit ProbeRoot(CleanupState& cleanup) : cleanup_(cleanup) {}
  ~ProbeRoot() { (void)remove(); }

  void create(const fs::path& path) {
    path_ = path;
    if (!CreateDirectoryW(path_.c_str(), nullptr))
      fail("创建本轮测试根", GetLastError(), "测试根已存在或 Windows 拒绝创建；未触碰既有目录");
    created_ = true;
  }

  const fs::path& path() const { return path_; }

  bool remove() {
    if (!created_) return true;
    if (!cleanup_.safeToClean) {
      report("测试根清理", false, ERROR_TIMEOUT, "guest 进程未能确认退出，保留本轮目录");
      created_ = false;
      return false;
    }
    DWORD error = ERROR_SUCCESS;
    try {
      const fs::path projectRoot = fs::canonical(fs::path(OFSL_DATABASE_PROJECT_ROOT));
      const fs::path tempRoot = projectRoot / L"temp";
      if (!directoryExistsWithoutReparse(tempRoot, error))
        fail("测试根清理", error, "项目 temp 边界无法确认，保留本轮目录");
      std::error_code canonicalError;
      if (fs::canonical(path_.parent_path(), canonicalError) != tempRoot || canonicalError)
        fail("测试根清理", ERROR_ACCESS_DENIED, "解析后的父目录不再是项目 temp，保留本轮目录");
      if (!directoryExistsWithoutReparse(path_, error)) {
        if (error == ERROR_FILE_NOT_FOUND || error == ERROR_PATH_NOT_FOUND) {
          created_ = false;
          report("测试根清理", true, ERROR_SUCCESS, "本轮测试根已不存在");
          return true;
        }
        fail("测试根清理", error, "本轮测试根无法安全核验，保留目录");
      }
      const fs::path allowed = path_ / L"allowed";
      const fs::path protectedDirectory = path_ / L"protected";
      const auto directoryExistsOrMissing = [&](const fs::path& directory, bool& exists) {
        if (directoryExistsWithoutReparse(directory, error)) {
          exists = true;
          return true;
        }
        if (error == ERROR_FILE_NOT_FOUND || error == ERROR_PATH_NOT_FOUND) {
          exists = false;
          return true;
        }
        return false;
      };
      bool allowedExists = false;
      bool protectedExists = false;
      if (!entriesAreKnown(path_, {L"guest.exe", L"allowed", L"protected"}, error)
          || !directoryExistsOrMissing(allowed, allowedExists)
          || !directoryExistsOrMissing(protectedDirectory, protectedExists)
          || (allowedExists && !entriesAreKnown(allowed, {L"sentinel.bin"}, error))
          || (protectedExists && !entriesAreKnown(protectedDirectory,
              {L"database.sqlite3", L"database.sqlite3-journal", L"database.sqlite3-wal",
                  L"database.sqlite3-shm"}, error)))
        fail("测试根清理", error, "测试根包含未知内容或路径，保留整个目录");

      const std::array<fs::path, 6> files{
          path_ / L"guest.exe", allowed / L"sentinel.bin", protectedDirectory / L"database.sqlite3",
          protectedDirectory / L"database.sqlite3-journal", protectedDirectory / L"database.sqlite3-wal",
          protectedDirectory / L"database.sqlite3-shm"};
      for (const auto& file : files) {
        if (!deleteKnownFile(file, error))
          fail("测试根清理", error, "删除本轮已知文件失败，保留剩余内容");
      }
      if (!removeKnownDirectory(allowed, error) || !removeKnownDirectory(protectedDirectory, error)
          || !removeKnownDirectory(path_, error))
        fail("测试根清理", error, "仅删除已核验为空的本轮目录失败；未递归删除未知内容");
      created_ = false;
      report("测试根清理", true, ERROR_SUCCESS, "已逐项删除本轮固定文件并移除空目录");
      return true;
    } catch (const ProbeFailure& failure) {
      created_ = false;
      report(failure.stage, false, failure.code, failure.what());
      return false;
    } catch (const std::exception& failure) {
      created_ = false;
      report("测试根清理", false, ERROR_GEN_FAILURE, failure.what());
      return false;
    }
  }

 private:
  static bool directoryExistsWithoutReparse(const fs::path& path, DWORD& error) {
    const DWORD attributes = GetFileAttributesW(path.c_str());
    if (attributes == INVALID_FILE_ATTRIBUTES) {
      error = GetLastError();
      return false;
    }
    if ((attributes & FILE_ATTRIBUTE_REPARSE_POINT) != 0) {
      error = ERROR_REPARSE_TAG_INVALID;
      return false;
    }
    if ((attributes & FILE_ATTRIBUTE_DIRECTORY) == 0) {
      error = ERROR_DIRECTORY;
      return false;
    }
    error = ERROR_SUCCESS;
    return true;
  }

  static bool entriesAreKnown(const fs::path& directory,
      std::initializer_list<std::wstring_view> allowedNames, DWORD& error) {
    const fs::path pattern = directory / L"*";
    WIN32_FIND_DATAW entry{};
    HANDLE rawSearch = FindFirstFileW(pattern.c_str(), &entry);
    if (rawSearch == INVALID_HANDLE_VALUE) {
      error = GetLastError();
      return error == ERROR_FILE_NOT_FOUND;
    }
    bool known = true;
    do {
      const std::wstring_view name(entry.cFileName);
      if (name == L"." || name == L"..") continue;
      if ((entry.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT) != 0) {
        error = ERROR_REPARSE_TAG_INVALID;
        known = false;
        break;
      }
      if (std::find(allowedNames.begin(), allowedNames.end(), name) == allowedNames.end()) {
        error = ERROR_ACCESS_DENIED;
        known = false;
        break;
      }
    } while (FindNextFileW(rawSearch, &entry));
    if (known) {
      error = GetLastError();
      known = error == ERROR_NO_MORE_FILES;
    }
    FindClose(rawSearch);
    if (known) error = ERROR_SUCCESS;
    return known;
  }

  static bool deleteKnownFile(const fs::path& path, DWORD& error) {
    const DWORD attributes = GetFileAttributesW(path.c_str());
    if (attributes == INVALID_FILE_ATTRIBUTES) {
      error = GetLastError();
      return error == ERROR_FILE_NOT_FOUND || error == ERROR_PATH_NOT_FOUND;
    }
    if ((attributes & (FILE_ATTRIBUTE_REPARSE_POINT | FILE_ATTRIBUTE_DIRECTORY)) != 0) {
      error = ERROR_REPARSE_TAG_INVALID;
      return false;
    }
    if (!DeleteFileW(path.c_str())) {
      error = GetLastError();
      return false;
    }
    error = ERROR_SUCCESS;
    return true;
  }

  static bool removeKnownDirectory(const fs::path& path, DWORD& error) {
    const DWORD attributes = GetFileAttributesW(path.c_str());
    if (attributes == INVALID_FILE_ATTRIBUTES) {
      error = GetLastError();
      return error == ERROR_FILE_NOT_FOUND || error == ERROR_PATH_NOT_FOUND;
    }
    if ((attributes & FILE_ATTRIBUTE_REPARSE_POINT) != 0
        || (attributes & FILE_ATTRIBUTE_DIRECTORY) == 0) {
      error = (attributes & FILE_ATTRIBUTE_REPARSE_POINT) != 0
          ? ERROR_REPARSE_TAG_INVALID : ERROR_DIRECTORY;
      return false;
    }
    if (!RemoveDirectoryW(path.c_str())) {
      error = GetLastError();
      return false;
    }
    error = ERROR_SUCCESS;
    return true;
  }

  CleanupState& cleanup_;
  fs::path path_;
  bool created_ = false;
};

class AppContainerProfile final {
 public:
  explicit AppContainerProfile(CleanupState& cleanup) : cleanup_(cleanup) {}
  ~AppContainerProfile() { (void)remove(); }

  void create(std::wstring name) {
    name_ = std::move(name);
    PSID sid = nullptr;
    const HRESULT result = CreateAppContainerProfile(name_.c_str(), L"OFSL 测试宿主隔离探针",
        L"仅用于显式 opt-in 的 database Native 测试探针", nullptr, 0, &sid);
    if (result != S_OK) {
      if (sid) FreeSid(sid);
      fail("创建当前用户测试 AppContainer profile", static_cast<DWORD>(result),
          "CreateAppContainerProfile 未返回 S_OK；不尝试删除既有 profile");
    }
    created_ = true;
    sid_ = sid;
    if (!sid_) fail("读取新 profile SID", ERROR_INVALID_SID, "CreateAppContainerProfile 未返回 SID");
    report("创建当前用户测试 AppContainer profile", true, ERROR_SUCCESS, "只请求本轮唯一 profile，capability 数为零");
  }

  PSID sid() const { return sid_; }

  bool remove() {
    if (!created_) {
      if (sid_) { FreeSid(sid_); sid_ = nullptr; }
      return true;
    }
    if (!cleanup_.safeToClean) {
      report("删除测试 AppContainer profile", false, ERROR_TIMEOUT, "guest 进程未能确认退出，保留本轮 profile");
      if (sid_) { FreeSid(sid_); sid_ = nullptr; }
      created_ = false;
      return false;
    }
    const HRESULT firstResult = DeleteAppContainerProfile(name_.c_str());
    const HRESULT result = FAILED(firstResult)
        ? DeleteAppContainerProfile(name_.c_str()) : firstResult;
    created_ = false;
    if (FAILED(result)) {
      const std::string profileName(name_.begin(), name_.end());
      const std::string detail = "DeleteAppContainerProfile 两次调用仍失败；本轮合成 profile="
          + profileName + "; first_hresult="
          + std::to_string(static_cast<std::uint32_t>(firstResult)) + "; final_hresult="
          + std::to_string(static_cast<std::uint32_t>(result));
      report("删除测试 AppContainer profile", false, static_cast<DWORD>(result), detail);
      if (sid_) { FreeSid(sid_); sid_ = nullptr; }
      return false;
    }
    created_ = false;
    if (sid_) { FreeSid(sid_); sid_ = nullptr; }
    report("删除测试 AppContainer profile", true, ERROR_SUCCESS, "仅删除本轮 Create 返回 S_OK 的 profile");
    return true;
  }

 private:
  CleanupState& cleanup_;
  std::wstring name_;
  PSID sid_ = nullptr;
  bool created_ = false;
};

std::wstring sidString(PSID sid) {
  LPWSTR text = nullptr;
  if (!ConvertSidToStringSidW(sid, &text))
    fail("格式化 ACL SID", GetLastError(), "ConvertSidToStringSidW 失败");
  ScopedLocalMemory memory(text);
  return text;
}

std::wstring currentUserSidString() {
  HANDLE rawToken = nullptr;
  if (!OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &rawToken))
    fail("读取当前用户 SID", GetLastError(), "OpenProcessToken 失败");
  ScopedHandle token(rawToken);
  DWORD size = 0;
  (void)GetTokenInformation(token.get(), TokenUser, nullptr, 0, &size);
  if (GetLastError() != ERROR_INSUFFICIENT_BUFFER || size == 0)
    fail("读取当前用户 SID", GetLastError(), "TokenUser 缓冲区长度查询失败");
  std::vector<std::byte> buffer(size);
  if (!GetTokenInformation(token.get(), TokenUser, buffer.data(), size, &size))
    fail("读取当前用户 SID", GetLastError(), "GetTokenInformation(TokenUser) 失败");
  const auto* user = reinterpret_cast<const TOKEN_USER*>(buffer.data());
  return sidString(user->User.Sid);
}

void setDirectoryDacl(const fs::path& path, std::wstring_view sddl) {
  PSECURITY_DESCRIPTOR rawDescriptor = nullptr;
  const std::wstring text(sddl);
  if (!ConvertStringSecurityDescriptorToSecurityDescriptorW(text.c_str(), SDDL_REVISION_1,
      &rawDescriptor, nullptr))
    fail("设置测试根 ACL", GetLastError(), "解析本轮测试 DACL 失败");
  ScopedLocalMemory descriptor(rawDescriptor);
  if (!SetFileSecurityW(path.c_str(), DACL_SECURITY_INFORMATION | PROTECTED_DACL_SECURITY_INFORMATION,
      reinterpret_cast<PSECURITY_DESCRIPTOR>(descriptor.get())))
    fail("设置测试根 ACL", GetLastError(), "SetFileSecurityW 失败；ACL 范围仅限本轮测试根");
}

void verifyNoReparsePoint(const fs::path& path) {
  const DWORD attributes = GetFileAttributesW(path.c_str());
  if (attributes == INVALID_FILE_ATTRIBUTES)
    fail("核对测试路径", GetLastError(), "GetFileAttributesW 失败");
  if ((attributes & FILE_ATTRIBUTE_REPARSE_POINT) != 0)
    fail("核对测试路径", ERROR_REPARSE_TAG_INVALID, "拒绝重解析点");
}

void requireRegularFile(const fs::path& path, std::string_view stage) {
  const DWORD attributes = GetFileAttributesW(path.c_str());
  if (attributes == INVALID_FILE_ATTRIBUTES)
    fail(std::string(stage), GetLastError(), "测试文件不可见");
  if ((attributes & FILE_ATTRIBUTE_REPARSE_POINT) != 0)
    fail(std::string(stage), ERROR_REPARSE_TAG_INVALID, "拒绝重解析点");
  if ((attributes & FILE_ATTRIBUTE_DIRECTORY) != 0)
    fail(std::string(stage), ERROR_DIRECTORY, "目标不是普通文件");
}

void makeDirectory(const fs::path& path) {
  if (!CreateDirectoryW(path.c_str(), nullptr))
    fail("创建测试子目录", GetLastError(), "本轮唯一测试根下的子目录创建失败");
  verifyNoReparsePoint(path);
}

std::wstring currentExecutablePath() {
  std::vector<wchar_t> buffer(32768);
  const DWORD length = GetModuleFileNameW(nullptr, buffer.data(), static_cast<DWORD>(buffer.size()));
  if (length == 0 || length >= buffer.size())
    fail("定位测试宿主可执行文件", GetLastError(), "GetModuleFileNameW 失败或路径超长");
  return std::wstring(buffer.data(), length);
}

bool readFirstByte(const fs::path& path, BYTE& value, DWORD& error) {
  ScopedHandle file(CreateFileW(path.c_str(), GENERIC_READ,
      FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, nullptr, OPEN_EXISTING,
      FILE_FLAG_OPEN_REPARSE_POINT, nullptr));
  if (!file.get() || file.get() == INVALID_HANDLE_VALUE) {
    error = GetLastError();
    return false;
  }
  DWORD read = 0;
  if (!ReadFile(file.get(), &value, 1, &read, nullptr)) {
    error = GetLastError();
    return false;
  }
  if (read != 1) {
    error = ERROR_HANDLE_EOF;
    return false;
  }
  error = ERROR_SUCCESS;
  return true;
}

std::string targetLabel(std::string_view target) {
  if (target == "main") return "主数据库";
  if (target == "journal") return "回滚日志";
  if (target == "wal") return "WAL 文件";
  if (target == "shm") return "WAL 共享内存文件";
  fail("guest 参数", ERROR_INVALID_PARAMETER, "目标只能是固定的 database、journal、wal 或 shm");
}

fs::path targetPath(const fs::path& root, std::string_view target) {
  const auto protectedDirectory = root / L"protected";
  if (target == "main") return protectedDirectory / L"database.sqlite3";
  if (target == "journal") return protectedDirectory / L"database.sqlite3-journal";
  if (target == "wal") return protectedDirectory / L"database.sqlite3-wal";
  if (target == "shm") return protectedDirectory / L"database.sqlite3-shm";
  fail("guest 参数", ERROR_INVALID_PARAMETER, "拒绝非固定文件名");
}

DWORD guestRead(const fs::path& root, std::string_view target) {
  HANDLE rawToken = nullptr;
  if (!OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &rawToken))
    return kGuestIdentityFailure | (GetLastError() & 0xffff);
  ScopedHandle token(rawToken);
  BOOL isAppContainer = FALSE;
  DWORD returned = 0;
  if (!GetTokenInformation(token.get(), TokenIsAppContainer, &isAppContainer,
      sizeof(isAppContainer), &returned) || !isAppContainer)
    return kGuestIdentityFailure | (GetLastError() & 0xffff);
  DWORD identitySize = 0;
  (void)GetTokenInformation(token.get(), TokenAppContainerSid, nullptr, 0, &identitySize);
  if (GetLastError() != ERROR_INSUFFICIENT_BUFFER || identitySize == 0)
    return kGuestIdentityFailure | (GetLastError() & 0xffff);
  std::vector<std::byte> identityBuffer(identitySize);
  if (!GetTokenInformation(token.get(), TokenAppContainerSid, identityBuffer.data(), identitySize, &returned))
    return kGuestIdentityFailure | (GetLastError() & 0xffff);
  const auto* identity = reinterpret_cast<const TOKEN_APPCONTAINER_INFORMATION*>(identityBuffer.data());
  if (!identity->TokenAppContainer) return kGuestIdentityFailure;

  const fs::path sentinelPath = root / L"allowed" / L"sentinel.bin";
  ScopedHandle sentinel(CreateFileW(sentinelPath.c_str(), GENERIC_READ,
      FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, nullptr, OPEN_EXISTING,
      FILE_FLAG_OPEN_REPARSE_POINT, nullptr));
  if (!sentinel.get() || sentinel.get() == INVALID_HANDLE_VALUE)
    return kGuestSentinelOpenPrefix | (GetLastError() & 0xffff);
  std::array<char, sizeof(kSentinel)> contents{};
  DWORD read = 0;
  if (!ReadFile(sentinel.get(), contents.data(), static_cast<DWORD>(contents.size() - 1), &read, nullptr))
    return kGuestSentinelReadPrefix | (GetLastError() & 0xffff);
  if (read != sizeof(kSentinel) - 1 || std::string_view(contents.data(), read) != kSentinel)
    return kGuestSentinelMismatch;

  const fs::path path = targetPath(root, target);
  DWORD error = 0;
  ScopedHandle file(CreateFileW(path.c_str(), GENERIC_READ,
      FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, nullptr, OPEN_EXISTING,
      FILE_FLAG_OPEN_REPARSE_POINT, nullptr));
  if (!file.get() || file.get() == INVALID_HANDLE_VALUE) {
    error = GetLastError();
    if (error == ERROR_ACCESS_DENIED) return kGuestDeniedPrefix | error;
    return kGuestTargetOpenPrefix | (error & 0xffff);
  }
  BYTE value = 0;
  if (!ReadFile(file.get(), &value, 1, &read, nullptr))
    return kGuestTargetReadPrefix | (GetLastError() & 0xffff);
  if (read != 1) return kGuestTargetReadPrefix | ERROR_HANDLE_EOF;
  return kGuestTargetOpened;
}

bool verifyAppContainerToken(HANDLE process, PSID expectedSid, DWORD& error) {
  HANDLE rawToken = nullptr;
  if (!OpenProcessToken(process, TOKEN_QUERY, &rawToken)) {
    error = GetLastError();
    return false;
  }
  ScopedHandle token(rawToken);
  BOOL isAppContainer = FALSE;
  DWORD returned = 0;
  if (!GetTokenInformation(token.get(), TokenIsAppContainer, &isAppContainer,
      sizeof(isAppContainer), &returned)) {
    error = GetLastError();
    return false;
  }
  if (!isAppContainer) {
    error = ERROR_BAD_TOKEN_TYPE;
    return false;
  }
  DWORD size = 0;
  (void)GetTokenInformation(token.get(), TokenAppContainerSid, nullptr, 0, &size);
  if (GetLastError() != ERROR_INSUFFICIENT_BUFFER || size == 0) {
    error = GetLastError();
    return false;
  }
  std::vector<std::byte> buffer(size);
  if (!GetTokenInformation(token.get(), TokenAppContainerSid, buffer.data(), size, &size)) {
    error = GetLastError();
    return false;
  }
  const auto* appContainer = reinterpret_cast<const TOKEN_APPCONTAINER_INFORMATION*>(buffer.data());
  if (!appContainer->TokenAppContainer || !EqualSid(appContainer->TokenAppContainer, expectedSid)) {
    error = ERROR_INVALID_SID;
    return false;
  }
  error = ERROR_SUCCESS;
  return true;
}

std::wstring quoteWindowsArgument(std::wstring_view argument) {
  std::wstring result(1, L'"');
  std::size_t slashes = 0;
  for (const wchar_t character : argument) {
    if (character == L'\\') { ++slashes; continue; }
    if (character == L'"') {
      result.append(slashes * 2 + 1, L'\\');
      result.push_back(L'"');
      slashes = 0;
      continue;
    }
    result.append(slashes, L'\\');
    slashes = 0;
    result.push_back(character);
  }
  result.append(slashes * 2, L'\\');
  result.push_back(L'"');
  return result;
}

DWORD runGuestProcess(const fs::path& root, std::string_view target, PSID packageSid,
    CleanupState& cleanup) {
  const fs::path executable = root / L"guest.exe";
  std::wstring commandLine = quoteWindowsArgument(executable.native());
  commandLine += L" --trusted-host-probe-guest ";
  commandLine += std::wstring(target.begin(), target.end());
  std::vector<wchar_t> mutableCommand(commandLine.begin(), commandLine.end());
  mutableCommand.push_back(L'\0');

  SIZE_T attributeSize = 0;
  (void)InitializeProcThreadAttributeList(nullptr, 1, 0, &attributeSize);
  if (GetLastError() != ERROR_INSUFFICIENT_BUFFER || attributeSize == 0)
    fail("初始化 AppContainer 启动属性", GetLastError(), "InitializeProcThreadAttributeList 长度查询失败");
  std::vector<std::byte> attributeBuffer(attributeSize);
  auto* attributes = reinterpret_cast<LPPROC_THREAD_ATTRIBUTE_LIST>(attributeBuffer.data());
  if (!InitializeProcThreadAttributeList(attributes, 1, 0, &attributeSize))
    fail("初始化 AppContainer 启动属性", GetLastError(), "InitializeProcThreadAttributeList 失败");
  struct AttributeCleanup final {
    LPPROC_THREAD_ATTRIBUTE_LIST value;
    ~AttributeCleanup() { DeleteProcThreadAttributeList(value); }
  } attributeCleanup{attributes};

  SECURITY_CAPABILITIES securityCapabilities{};
  securityCapabilities.AppContainerSid = packageSid;
  securityCapabilities.Capabilities = nullptr;
  securityCapabilities.CapabilityCount = 0;
  securityCapabilities.Reserved = 0;
  if (!UpdateProcThreadAttribute(attributes, 0, PROC_THREAD_ATTRIBUTE_SECURITY_CAPABILITIES,
      &securityCapabilities, sizeof(securityCapabilities), nullptr, nullptr))
    fail("配置 AppContainer 启动属性", GetLastError(), "UpdateProcThreadAttribute 失败");

  STARTUPINFOEXW startup{};
  startup.StartupInfo.cb = sizeof(startup);
  startup.lpAttributeList = attributes;
  PROCESS_INFORMATION processInfo{};
  const std::wstring executableText = executable.native();
  if (!CreateProcessW(executableText.c_str(), mutableCommand.data(), nullptr, nullptr, FALSE,
      EXTENDED_STARTUPINFO_PRESENT | CREATE_SUSPENDED | CREATE_NO_WINDOW, nullptr,
      root.c_str(), &startup.StartupInfo, &processInfo))
    fail("启动 AppContainer guest", GetLastError(), "CreateProcessW 失败；不把启动失败记为隔离拒绝");
  ScopedHandle process(processInfo.hProcess);
  ScopedHandle thread(processInfo.hThread);

  DWORD error = 0;
  if (!verifyAppContainerToken(process.get(), packageSid, error)) {
    if (!TerminateProcess(process.get(), error)) cleanup.safeToClean = false;
    const DWORD stopped = WaitForSingleObject(process.get(), kGuestTerminateWaitMs);
    if (stopped != WAIT_OBJECT_0) cleanup.safeToClean = false;
    fail("核验 guest token", error, "guest 必须在 Resume 前具有本轮 profile 的 AppContainer package SID");
  }
  report("核验 guest token", true, ERROR_SUCCESS, "TokenIsAppContainer=true 且 package SID 匹配本轮 profile");
  const DWORD resumeCount = ResumeThread(thread.get());
  if (resumeCount == static_cast<DWORD>(-1)) {
    error = GetLastError();
    if (!TerminateProcess(process.get(), error)) cleanup.safeToClean = false;
    if (WaitForSingleObject(process.get(), kGuestTerminateWaitMs) != WAIT_OBJECT_0)
      cleanup.safeToClean = false;
    fail("恢复 AppContainer guest", error, "ResumeThread 失败");
  }
  if (resumeCount != 1) {
    if (!TerminateProcess(process.get(), ERROR_INVALID_STATE)) cleanup.safeToClean = false;
    if (WaitForSingleObject(process.get(), kGuestTerminateWaitMs) != WAIT_OBJECT_0)
      cleanup.safeToClean = false;
    fail("恢复 AppContainer guest", ERROR_INVALID_STATE, "初始挂起计数与预期不符");
  }

  const DWORD wait = WaitForSingleObject(process.get(), kGuestWaitMs);
  if (wait == WAIT_TIMEOUT) {
    if (!TerminateProcess(process.get(), ERROR_TIMEOUT)) cleanup.safeToClean = false;
    if (WaitForSingleObject(process.get(), kGuestTerminateWaitMs) != WAIT_OBJECT_0)
      cleanup.safeToClean = false;
    fail("等待 AppContainer guest", ERROR_TIMEOUT, cleanup.safeToClean
        ? "guest 超时后已终止" : "guest 超时且无法确认退出，保留 profile 与测试根");
  }
  if (wait != WAIT_OBJECT_0)
  {
    error = GetLastError();
    if (!TerminateProcess(process.get(), error)) cleanup.safeToClean = false;
    if (WaitForSingleObject(process.get(), kGuestTerminateWaitMs) != WAIT_OBJECT_0)
      cleanup.safeToClean = false;
    fail("等待 AppContainer guest", error, cleanup.safeToClean
        ? "等待失败后已终止 guest；不把未知结果记为拒绝"
        : "等待失败且无法确认 guest 退出，保留 profile 与测试根");
  }
  DWORD exitCode = 0;
  if (!GetExitCodeProcess(process.get(), &exitCode))
    fail("读取 AppContainer guest 结果", GetLastError(), "GetExitCodeProcess 失败");
  return exitCode;
}

void probeFile(const fs::path& root, std::string_view target, PSID packageSid,
    CleanupState& cleanup, std::string_view stage) {
  const auto path = targetPath(root, target);
  verifyNoReparsePoint(path);
  BYTE value = 0;
  DWORD error = 0;
  if (!readFirstByte(path, value, error))
    fail(std::string(stage), error, "同阶段宿主无法以相同只读请求打开并读出目标；拒绝将共享锁或文件缺失当作隔离证据");
  report(stage, true, ERROR_SUCCESS, "trusted host 先以相同 GENERIC_READ 请求读出 1 字节并关闭句柄");

  const DWORD result = runGuestProcess(root, target, packageSid, cleanup);
  if (result != kGuestDenied)
    fail(std::string(stage), result & 0xffff, result == kGuestTargetOpened
        ? "guest 成功读取目标，ACL 拒绝断言失败"
        : "guest 未返回预期 ERROR_ACCESS_DENIED；正控或目标打开失败不得视为通过");
  report(stage, true, ERROR_ACCESS_DENIED, "guest 正控成功且 Windows 拒绝对当前文件的只读打开");
}

void requireNoSidecars(const fs::path& databasePath, std::string_view stage) {
  constexpr std::array<std::wstring_view, 3> suffixes{L"-journal", L"-wal", L"-shm"};
  for (const auto suffix : suffixes) {
    const auto path = fs::path(databasePath.native() + std::wstring(suffix));
    const DWORD attributes = GetFileAttributesW(path.c_str());
    if (attributes != INVALID_FILE_ATTRIBUTES)
      fail(std::string(stage), ERROR_FILE_EXISTS, "关闭后仍有 SQLite 伴随文件");
    const DWORD code = GetLastError();
    if (code != ERROR_FILE_NOT_FOUND && code != ERROR_PATH_NOT_FOUND)
      fail(std::string(stage), code, "关闭后无法核验 SQLite 伴随文件状态");
  }
  report(stage, true, ERROR_SUCCESS, "journal、WAL 与 SHM 均已由 SQLite 关闭路径清理");
}

void setJournalMode(soci::session& connection, std::string_view expected) {
  std::string actual;
  const std::string pragma = "PRAGMA journal_mode=" + std::string(expected);
  connection << pragma, soci::into(actual);
  std::transform(actual.begin(), actual.end(), actual.begin(), [](unsigned char value) {
    return static_cast<char>(std::tolower(value));
  });
  if (actual != expected)
    fail("切换 SQLite 日志模式", ERROR_INVALID_DATA, "stock SOCI 返回的 SQLite journal_mode 与请求不一致");
}

soci::connection_parameters parametersFor(const fs::path& path, bool noCreate) {
  soci::connection_parameters parameters(soci::sqlite3, "");
  parameters.set_option("dbname", path.string());
  if (noCreate) parameters.set_option("nocreate", "true");
  return parameters;
}

void executeCount(soci::session& connection, std::string_view query, int expected,
    std::string_view stage) {
  int actual = -1;
  connection << std::string(query), soci::into(actual);
  if (actual != expected)
    fail(std::string(stage), ERROR_INVALID_DATA, "stock SOCI 读回的提交或回滚结果不符合预期");
}

void runRound(const fs::path& root, const fs::path& databasePath, std::string_view mode,
    PSID packageSid, CleanupState& cleanup) {
  const bool wal = mode == "WAL";
  const std::string prefix = wal ? "WAL 阶段" : "回滚日志阶段";
  const std::string committedRow = wal ? "wal-commit-row" : "delete-commit-row";
  soci::session connection(parametersFor(databasePath, true));
  report(prefix + " stock SOCI nocreate", true, ERROR_SUCCESS,
      "SOCI 已对预先存在的数据库成功打开，未启用 create");
  setJournalMode(connection, wal ? "wal" : "delete");
  {
    soci::transaction transaction(connection);
    connection << "INSERT INTO trusted_host_probe (id) VALUES ('" + committedRow + "')";
    transaction.commit();
  }
  report(prefix + " 提交", true, ERROR_SUCCESS, "stock SOCI transaction::commit 已持久化本模式专属行");
  {
    soci::transaction transaction(connection);
    connection << "INSERT INTO trusted_host_probe (id) VALUES ('rollback-row')";
    const auto probe = [&](std::string_view file) {
      const auto path = targetPath(root, file);
      requireRegularFile(path, prefix);
      probeFile(root, file, packageSid, cleanup, prefix + " " + targetLabel(file));
    };
    probe("main");
    if (wal) {
      probe("wal");
      probe("shm");
    } else {
      probe("journal");
    }
    transaction.rollback();
  }
  executeCount(connection, "SELECT COUNT(*) FROM trusted_host_probe WHERE id='rollback-row'", 0,
      prefix + " 回滚读回");
  report(prefix + " 回滚读回", true, ERROR_SUCCESS, "未提交行不存在");
  connection.close();
  requireNoSidecars(databasePath, prefix + " 关闭清理");
}

bool validRunId(std::string_view value) {
  return !value.empty() && value.size() <= 32 && std::all_of(value.begin(), value.end(), [](char ch) {
    return (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z')
        || (ch >= '0' && ch <= '9') || ch == '-' || ch == '_';
  });
}

void createSentinel(const fs::path& path) {
  std::ofstream output(path, std::ios::binary | std::ios::trunc);
  output.write(kSentinel, sizeof(kSentinel) - 1);
  output.close();
  if (!output) fail("创建正控 sentinel", ERROR_WRITE_FAULT, "写入本轮测试正控文件失败");
}

void seedDatabase(const fs::path& databasePath) {
  soci::session connection(parametersFor(databasePath, false));
  connection << "CREATE TABLE trusted_host_probe (id TEXT PRIMARY KEY NOT NULL)";
  connection << "INSERT INTO trusted_host_probe (id) VALUES ('baseline-row')";
  connection.close();
  requireRegularFile(databasePath, "预置 SQLite 测试库");
  report("预置 SQLite 测试库", true, ERROR_SUCCESS, "仅在本轮 protected 目录创建合成数据");
}

void verifyReopen(const fs::path& databasePath) {
  {
    soci::session connection(parametersFor(databasePath, true));
    executeCount(connection, "SELECT COUNT(*) FROM trusted_host_probe WHERE id='baseline-row'", 1,
        "关闭后重开读回");
    executeCount(connection, "SELECT COUNT(*) FROM trusted_host_probe WHERE id='rollback-row'", 0,
        "关闭后重开读回");
    executeCount(connection, "SELECT COUNT(*) FROM trusted_host_probe WHERE id='delete-commit-row'", 1,
        "关闭后重开读回");
    executeCount(connection, "SELECT COUNT(*) FROM trusted_host_probe WHERE id='wal-commit-row'", 1,
        "关闭后重开读回");
    connection.close();
  }
  requireNoSidecars(databasePath, "重开读回后关闭清理");
  report("关闭后重开读回", true, ERROR_SUCCESS, "基线及 DELETE/WAL 各自提交行存在，回滚行不存在");
}

std::wstring profileNameFor(std::string_view runId) {
  return L"OpenFSN-DatabaseProbe-" + std::wstring(runId.begin(), runId.end());
}

}  // namespace

int runTrustedNativeHostProbe(const char* runIdText) {
  CleanupState cleanup;
  ProbeRoot root(cleanup);
  AppContainerProfile profile(cleanup);
  int result = 1;
  try {
    if (!runIdText || !validRunId(runIdText))
      fail("CLI 参数", ERROR_INVALID_PARAMETER, "run-id 仅支持 1–32 个 ASCII 字母、数字、短横线或下划线");
    const fs::path projectRoot = fs::canonical(fs::path(OFSL_DATABASE_PROJECT_ROOT));
    const fs::path tempRoot = projectRoot / L"temp";
    verifyNoReparsePoint(tempRoot);
    if (!fs::is_directory(tempRoot))
      fail("核对项目 temp", ERROR_PATH_NOT_FOUND, "项目 temp 不存在或不是普通目录");
    const std::string_view runId(runIdText);
    const std::wstring runIdWide(runId.begin(), runId.end());
    const fs::path testRoot = tempRoot / (L"native-database-host-probe-" + runIdWide);
    root.create(testRoot);

    profile.create(profileNameFor(runIdText));
    const std::wstring userSid = currentUserSidString();
    const std::wstring packageSid = sidString(profile.sid());
    setDirectoryDacl(root.path(), L"D:P(A;OICI;FA;;;" + userSid + L")(A;OICI;GRGX;;;" + packageSid + L")");

    const fs::path protectedDirectory = root.path() / L"protected";
    const fs::path allowedDirectory = root.path() / L"allowed";
    makeDirectory(protectedDirectory);
    makeDirectory(allowedDirectory);
    setDirectoryDacl(protectedDirectory, L"D:P(A;OICI;FA;;;" + userSid + L")(A;;GX;;;"
        + packageSid + L")(D;OICIIO;GR;;;" + packageSid + L")");
    setDirectoryDacl(allowedDirectory, L"D:P(A;OICI;FA;;;" + userSid + L")(A;OICI;GR;;;"
        + packageSid + L")");
    createSentinel(allowedDirectory / L"sentinel.bin");

    const fs::path guestExecutable = root.path() / L"guest.exe";
    fs::copy_file(currentExecutablePath(), guestExecutable, fs::copy_options::none);
    verifyNoReparsePoint(guestExecutable);
    report("测试 ACL 与同 exe guest 准备", true, ERROR_SUCCESS,
        "ACL 只应用于本轮 temp 根；protected 文件拒绝 package SID 读取，allowed sentinel 允许读取");

    const fs::path databasePath = protectedDirectory / L"database.sqlite3";
    seedDatabase(databasePath);
    verifyNoReparsePoint(databasePath);
    runRound(root.path(), databasePath, "DELETE", profile.sid(), cleanup);
    runRound(root.path(), databasePath, "WAL", profile.sid(), cleanup);
    verifyReopen(databasePath);
    result = 0;
  } catch (const ProbeFailure& error) {
    report(error.stage, false, error.code, error.what());
  } catch (const soci::soci_error& error) {
    report("stock SOCI/SQLite", false, ERROR_GEN_FAILURE, error.what());
  } catch (const std::exception& error) {
    report("探针执行", false, ERROR_GEN_FAILURE, error.what());
  }
  if (!profile.remove()) result = 1;
  if (!root.remove()) result = 1;
  return result;
}

int runTrustedNativeHostProbeGuest(const char* targetName) {
  try {
    if (!targetName) return static_cast<int>(kGuestIdentityFailure);
    const fs::path executable(currentExecutablePath());
    const fs::path root = executable.parent_path();
    const DWORD result = guestRead(root, targetName);
    return static_cast<int>(result);
  } catch (...) {
    return static_cast<int>(kGuestIdentityFailure | (GetLastError() & 0xffff));
  }
}

#endif
