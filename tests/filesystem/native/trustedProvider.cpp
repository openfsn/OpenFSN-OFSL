// @aiep ofsl-runtime-authorization-system-development-plan#feature/host
#include "cpp/pal/filesystem/filesystem_provider.hpp"
#include "cpp/c_api/ofsn_filesystem_io.h"
#include "cpp/runtime/ofsn_policy_host.hpp"
#include "cpp/core/filesystem_io/filesystem_io_sync_io.hpp"
#include <cstdio>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <stdexcept>
#include <vector>
#include <cstddef>
#if defined(_WIN32) || (defined(__linux__) && !defined(__ANDROID__) && !defined(__EMSCRIPTEN__))
#define OFSL_TEST_NATIVE_FILE 1
#endif
#if defined(__linux__) && !defined(__ANDROID__) && !defined(__EMSCRIPTEN__)
#define OFSL_TEST_LINUX_FILE 1
#endif
#if defined(__EMSCRIPTEN__)
#include <emscripten/emscripten.h>
// 仅测试TCB布置易失文件目录；不向生产模块导出FS或私有路径。
EM_JS(int, seedTestDirectory, (), {
  const roots = FS.readdir('/').filter(name => name.startsWith('.ofsl-private-filesystem-'));
  if (roots.length !== 1) return -1;
  FS.mkdir('/' + roots[0] + '/directory'); return 0;
});
#endif
#ifdef _WIN32
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <winioctl.h>
#endif
using namespace ofsl::pal::filesystem;
namespace {
void check(bool value, const char* message) { if (!value) throw std::runtime_error(message); }
void status(ofsn_status_t value, ofsn_status_t expected, const char* message) {
  if (value != expected) { std::fprintf(stderr, "%s: %d != %d\n", message, value, expected); throw std::runtime_error(message); }
}
// 受控文件边界只模拟稀有关闭失败；正常系统关闭仍由下方真实Provider向量验证。
class ClosingFile final : public File {
public:
  ofsn_status_t io = OFSN_OK, closing = OFSN_OK;
  int transfers = 0, closes = 0;
  ofsn_status_t close() noexcept override { ++closes; return closing; }
  ofsn_status_t size(uint64_t*) noexcept override { return OFSN_OK; }
  ofsn_status_t read(uint8_t* data,uint64_t,std::optional<uint64_t>,uint64_t* count) noexcept override {
    ++transfers; *data = 'x'; *count = 1; return io;
  }
  ofsn_status_t write(const uint8_t*,uint64_t,std::optional<uint64_t>,uint64_t* count) noexcept override {
    ++transfers; *count = 1; return io;
  }
};
void wholeFileCloseFailures() {
  for (const bool writing : {false,true}) for (const bool ioFails : {false,true}) {
    ClosingFile file;
    file.io = ioFails ? (writing ? OFSN_FILESYSTEM_IO_ERR_WRITE_IO : OFSN_FILESYSTEM_IO_ERR_READ_IO) : OFSN_OK;
    file.closing = OFSN_FILESYSTEM_IO_ERR_CLOSE_IO;
    uint8_t buffer = 0; uint64_t count = 999;
    const auto result = writing ? ofsl::filesystem_io::detail::writeAndClose(file,&buffer,1,&count)
        : ofsl::filesystem_io::detail::readAndClose(file,&buffer,1,&count);
    status(result,ioFails ? file.io : OFSN_FILESYSTEM_IO_ERR_CLOSE_IO,"整文件保留首错或最终关闭错误");
    check(count == 999 && file.transfers == 1 && file.closes == 1,"失败不发布计数，关闭恰好一次");
  }
}
void appfileBoundary(const char* providerId, const std::string& native) {
  std::shared_ptr<Provider> application;
  status(prepareProvider(providerId, {{"app", "domain", "appfile://root", native}}, &application), OFSN_OK, "appfile根初始化");
  std::unique_ptr<PreparedOpen> pending;
  status(application->prepareOpen("domain", "app", "appfile://root/existing.bin", true, &pending),
      OFSN_ERR_PERMISSION_DENIED, "appfile不得准备写入或truncate");
  check(!pending, "appfile拒绝不得发布prepared对象");
#if defined(OFSL_TEST_NATIVE_FILE)
  check(std::filesystem::file_size(native + "/existing.bin") == 8, "appfile拒绝保留真实原件");
  status(application->prepareOpen("domain", "app", "appfile://root/existing.bin", false, &pending), OFSN_OK, "appfile合法读取准备");
  std::unique_ptr<File> file; status(pending->commit(&file), OFSN_OK, "appfile合法读取提交");
  uint8_t output[8]{}; uint64_t count = 777;
  status(file->read(output, 8, 0, &count), OFSN_OK, "appfile读取真实原件");
  check(count == 8 && std::memcmp(output, "original", 8) == 0, "appfile读取字节保留");
#endif
}
#ifdef _WIN32
void exactNameBoundary(const std::shared_ptr<Provider>& provider, const std::string& native) {
  std::filesystem::create_directory(native + "/Vault");
  std::ofstream(native + "/Vault/Secret.bin", std::ios::binary) << "sentinel";
  std::ofstream(std::filesystem::path(native) / L"\u00c4Secret.bin", std::ios::binary) << "unicode";
  std::filesystem::create_directory(std::filesystem::path(native) / L"\u00c4Vault");
  std::ofstream(std::filesystem::path(native) / L"\u00c4Vault" / L"Secret.bin", std::ios::binary) << "unicode-directory";
  auto denied = [&](const std::string& relative) {
    std::unique_ptr<PreparedOpen> pending;
    for (bool writable : {false, true}) {
      status(provider->prepareOpen("domain", "root", "datafile://root/" + relative, writable, &pending),
          OFSN_ERR_PERMISSION_DENIED, "URI别名不得打开同一真实对象");
      check(!pending, "URI别名拒绝不发布对象");
    }
    std::unique_ptr<PreparedMetadata> query; Metadata metadata{true,777,true};
    status(provider->prepareMetadata("domain", "root", "datafile://root/" + relative, &query), OFSN_OK, "别名元数据准备");
    status(query->commit(&metadata), OFSN_ERR_PERMISSION_DENIED, "URI别名不得查询同一真实对象");
    check(metadata.exists && metadata.byteLength == 777 && metadata.directory, "别名元数据拒绝保持输出");
    check(std::filesystem::file_size(native + "/Vault/Secret.bin") == 8, "拒绝别名不得truncate");
  };
  denied("Vault/secret.bin"); denied("vault/Secret.bin"); denied("\xc3\xa4Secret.bin");
  denied("\xc3\xa4Vault/Secret.bin");
  std::unique_ptr<PreparedOpen> pending; std::unique_ptr<File> file;
  status(provider->prepareOpen("domain", "root", "datafile://root/Vault/Secret.bin", false, &pending), OFSN_OK, "精确长名保留读取");
  status(pending->commit(&file), OFSN_OK, "精确长名提交");
  uint8_t output[8]{}; uint64_t count = 777;
  status(file->read(output,8,0,&count), OFSN_OK, "精确长名读取");
  check(count == 8 && std::memcmp(output,"sentinel",8) == 0, "精确长名真实字节");
  const auto longPath = std::filesystem::path(native) / L"LongSecretFilename.bin";
  std::ofstream(longPath,std::ios::binary) << "short-name";
  wchar_t shortPath[32768]{};
  const auto length = GetShortPathNameW(longPath.c_str(), shortPath, 32768);
  if (length > 0 && length < 32768 && std::filesystem::path(shortPath).filename() != longPath.filename()) {
    denied(std::filesystem::path(shortPath).filename().string());
    check(std::filesystem::file_size(longPath) == 10, "短名拒绝不得truncate");
    std::puts("真实8.3短名别名拒绝向量通过");
  } else std::puts("本卷未提供真实8.3别名，短名动态向量未验证");
  pending.reset(); file.reset();
  status(provider->prepareOpen("domain","root","datafile://root/Race.bin",true,&pending),OFSN_OK,"missing文件先prepare");
  std::ofstream(native + "/race.bin",std::ios::binary) << "race-sentinel";
  status(pending->commit(&file),OFSN_ERR_PERMISSION_DENIED,"commit前出现别名必须在truncate前拒绝");
  check(!file && std::filesystem::file_size(native + "/race.bin") == 13,"race拒绝不发布且不truncate");
}
void junction(const std::filesystem::path& path, const std::filesystem::path& target) {
  struct MountPoint { ULONG tag; USHORT length, reserved, subOffset, subLength, printOffset, printLength; wchar_t text[8192]; };
  MountPoint data{}; data.tag = IO_REPARSE_TAG_MOUNT_POINT;
  const auto substitute = L"\\??\\" + target.wstring(); const auto printable = target.wstring();
  check(substitute.size() + printable.size() + 2 < 8192, "junction目标长度");
  data.subLength = static_cast<USHORT>(substitute.size() * sizeof(wchar_t));
  data.printOffset = data.subLength + sizeof(wchar_t); data.printLength = static_cast<USHORT>(printable.size() * sizeof(wchar_t));
  std::memcpy(data.text, substitute.c_str(), data.subLength);
  std::memcpy(reinterpret_cast<uint8_t*>(data.text) + data.printOffset, printable.c_str(), data.printLength);
  data.length = static_cast<USHORT>(8 + data.printOffset + data.printLength + sizeof(wchar_t));
  std::filesystem::create_directory(path);
  const auto handle = CreateFileW(path.c_str(), GENERIC_WRITE, 0, nullptr, OPEN_EXISTING,
      FILE_FLAG_OPEN_REPARSE_POINT | FILE_FLAG_BACKUP_SEMANTICS, nullptr);
  check(handle != INVALID_HANDLE_VALUE, "打开junction对象");
  DWORD count = 0; const auto ok = DeviceIoControl(handle, FSCTL_SET_REPARSE_POINT, &data,
      static_cast<DWORD>(data.length + 8), nullptr, 0, &count, nullptr);
  CloseHandle(handle); check(ok != 0, "建立真实junction");
}
void createRawWindowsSymlink(const std::filesystem::path& linkPath,
    const std::wstring& rawTarget, bool directory, bool* privilegeBlocked) {
  if (privilegeBlocked) *privilegeBlocked = false;
  const DWORD flags = (directory ? SYMBOLIC_LINK_FLAG_DIRECTORY : 0U)
      | SYMBOLIC_LINK_FLAG_ALLOW_UNPRIVILEGED_CREATE;
  if (CreateSymbolicLinkW(linkPath.c_str(), rawTarget.c_str(), flags) != 0) return;
  const DWORD err = GetLastError();
  if (err == ERROR_PRIVILEGE_NOT_HELD && privilegeBlocked) {
    *privilegeBlocked = true;
    return;
  }
  throw std::runtime_error("建立测试符号链接失败");
}
void windowsPhase3Vectors(const std::shared_ptr<Provider>& provider, const std::string& native) {
  // 1. mkdtemp / lstat / rmRecursive / chmod / utimes（全句柄锚定无 TOCTOU）。
  std::filesystem::create_directories(native + "/p3/tree/sub");
  std::ofstream(native + "/p3/tree/sub/file.txt", std::ios::binary) << "p3-data";
  Metadata meta{};
  status(provider->lstat("domain", "root", "datafile://root/p3/tree/sub/file.txt", &meta), OFSN_OK, "Windows lstat 文件");
  check(meta.exists && !meta.directory && !meta.symlink && meta.byteLength == 7, "Windows lstat 文件字段");
  std::string tempUri;
  status(provider->mkdtemp("domain", "root", "datafile://root/p3/tmp-XXXXXX", &tempUri), OFSN_OK, "Windows mkdtemp");
  check(tempUri.rfind("datafile://root/p3/tmp-", 0) == 0, "Windows mkdtemp 规范 URI");
  {
    const std::filesystem::path mkdtempDir = std::filesystem::path(native) / "p3" / tempUri.substr(std::strlen("datafile://root/p3/"));
    DWORD sdBytes = 0;
    GetFileSecurityW(mkdtempDir.c_str(), DACL_SECURITY_INFORMATION, nullptr, 0, &sdBytes);
    check(sdBytes > 0, "mkdtemp 目录安全描述符可查询");
    std::vector<uint8_t> sdBuf(sdBytes);
    check(GetFileSecurityW(mkdtempDir.c_str(), DACL_SECURITY_INFORMATION, sdBuf.data(), sdBytes, &sdBytes) != 0,
        "读取 mkdtemp 目录 DACL");
    SECURITY_DESCRIPTOR_CONTROL ctrl = 0;
    DWORD rev = 0;
    check(GetSecurityDescriptorControl(sdBuf.data(), &ctrl, &rev) != 0, "查询安全描述符控制位");
    check((ctrl & SE_DACL_PROTECTED) != 0, "mkdtemp 目录必须启用 Protected DACL 阻断父目录权限继承");
  }
  {
    std::unique_ptr<PreparedOpen> reservedOpen;
    for (const char* badUri : {"datafile://root/CON", "datafile://root/con.txt", "datafile://root/p3/NUL.",
                               "datafile://root/p3/LPT1.log", "datafile://root/p3/aux .bin"}) {
      status(provider->prepareOpen("domain", "root", badUri, true, &reservedOpen),
          OFSN_ERR_INVALID_ARG, "Windows 保留设备名必须被 validUri 阻断");
    }
    std::string reservedTmp;
    status(provider->mkdtemp("domain", "root", "datafile://root/COM1.tmp-XXXXXX", &reservedTmp),
        OFSN_ERR_INVALID_ARG, "mkdtemp 同样阻断 Windows 保留设备名");
    status(provider->prepareOpen("domain", "root", "datafile://root/p3/tree/sub/file.txt", false, &reservedOpen),
        OFSN_OK, "准备单次 I/O 配额验证文件");
    std::unique_ptr<File> limitFile;
    status(reservedOpen->commit(&limitFile), OFSN_OK, "打开单次 I/O 配额验证文件");
    uint8_t oneByte = 0;
    uint64_t ioCount = 0;
    const uint64_t overLimit = 64ULL * 1024ULL * 1024ULL + 1ULL;
    status(limitFile->read(&oneByte, overLimit, 0, &ioCount), OFSN_ERR_INVALID_ARG, "单次 read 超 64 MiB 拒绝");
    status(limitFile->write(&oneByte, overLimit, 0, &ioCount), OFSN_ERR_INVALID_ARG, "单次 write 超 64 MiB 拒绝");
    status(limitFile->close(), OFSN_OK, "关闭单次 I/O 配额验证文件");
  }
  status(provider->chmod("domain", "root", "datafile://root/p3/tree/sub/file.txt", 0444U), OFSN_OK, "Windows chmod 只读");
  status(provider->chmod("domain", "root", "datafile://root/p3/tree/sub/file.txt", 0644U), OFSN_OK, "Windows chmod 恢复可写");
  status(provider->utimes("domain", "root", "datafile://root/p3/tree/sub/file.txt", 1000000LL, 2000000LL), OFSN_OK, "Windows utimes");
  // junction 目录遇 rmRecursive：仅删重解析点本体，绝不删除 junction 目标目录内文件！
  std::filesystem::create_directory(native + "/p3/jtarget");
  std::ofstream(native + "/p3/jtarget/keep.txt", std::ios::binary) << "must-stay";
  junction(std::filesystem::path(native + "/p3/tree/jlink"), std::filesystem::path(native + "/p3/jtarget"));
  status(provider->rmRecursive("domain", "root", "datafile://root/p3/tree/jlink/keep.txt"),
      OFSN_ERR_PERMISSION_DENIED, "Windows rmRecursive 不得穿透重解析点删除目标内文件");
  check(std::filesystem::exists(native + "/p3/jtarget/keep.txt"), "穿透拒绝后外部目标文件必须完整保留");
  status(provider->rmRecursive("domain", "root", "datafile://root/p3/tree"), OFSN_OK, "Windows rmRecursive 遇重解析点仅删本体");
  check(!std::filesystem::exists(native + "/p3/tree")
      && std::filesystem::exists(native + "/p3/jtarget/keep.txt"), "rmRecursive 不得穿透 junction 删除目标");

  // 2. readlink 严格拒绝根相对（\Windows\...）、UNC（\\server\share\...）与设备逃逸。
  std::ofstream(native + "/p3/real.txt", std::ios::binary) << "anchor";
  bool blocked = false;
  createRawWindowsSymlink(std::filesystem::path(native + "/p3/rootrel.lnk"), L"\\Windows\\System32\\cmd.exe", false, &blocked);
  if (!blocked) {
    std::string out;
    status(provider->readlink("domain", "root", "datafile://root/p3/rootrel.lnk", &out),
        OFSN_ERR_PERMISSION_DENIED, "readlink 拒绝前导反斜杠根相对路径逃逸");
    check(out.empty(), "readlink 拒绝不得伪装返回沙箱 URI");
    createRawWindowsSymlink(std::filesystem::path(native + "/p3/unc.lnk"), L"\\\\server\\share\\secret.txt", false, &blocked);
    if (!blocked) {
      status(provider->readlink("domain", "root", "datafile://root/p3/unc.lnk", &out),
          OFSN_ERR_PERMISSION_DENIED, "readlink 拒绝 UNC 路径逃逸");
    }
    createRawWindowsSymlink(std::filesystem::path(native + "/p3/valid.lnk"), L"real.txt", false, &blocked);
    if (!blocked) {
      status(provider->lstat("domain", "root", "datafile://root/p3/valid.lnk", &meta), OFSN_OK, "Windows lstat 符号链接");
      check(meta.exists && meta.symlink, "Windows lstat 识别 symlink");
      status(provider->readlink("domain", "root", "datafile://root/p3/valid.lnk", &out), OFSN_OK, "Windows readlink 沙箱目标");
      check(out == "datafile://root/p3/real.txt", "Windows readlink 规范 URI");
      out.clear();
      status(provider->realpath("domain", "root", "datafile://root/p3/valid.lnk", &out), OFSN_OK, "Windows realpath 沙箱目标");
      check(out == "datafile://root/p3/real.txt", "Windows realpath 规范 URI");
      status(provider->rmRecursive("domain", "root", "datafile://root/p3/valid.lnk"), OFSN_OK, "Windows rmRecursive 仅删链接");
      check(std::filesystem::exists(native + "/p3/real.txt"), "Windows rmRecursive 删链接保留目标");
    }
  }
#if defined(OFSL_FILESYSTEM_USE_LIBUV) && OFSL_FILESYSTEM_USE_LIBUV
  std::shared_ptr<Watcher> watcher;
  status(provider->watchOpen("domain", "root", "datafile://root/p3/real.txt", false, &watcher),
      OFSN_FILESYSTEM_IO_ERR_OPEN_PARENT_NOT_DIRECTORY, "watchOpen 对非目录文件返回 NOT_DIRECTORY");
#endif
}
#endif
#if defined(OFSL_TEST_LINUX_FILE)
void linuxBoundary(const std::shared_ptr<Provider>& provider, const std::string& native) {
  std::unique_ptr<PreparedOpen> pending;
  std::unique_ptr<File> file;
  std::unique_ptr<PreparedMetadata> query;
  Metadata metadata{true, 777, true};
  for (const std::string& bad : std::vector<std::string>{"", "relative", "/a//b", "/a/./b", "/a/../b", "/a/", "/a\\b", std::string("/a\0b", 4), std::string("/\xff", 2)}) {
    std::shared_ptr<Provider> rejected;
    status(prepareProvider("linux-native-file-v1", {{"root","domain","datafile://root",bad}}, &rejected),
        OFSN_ERR_INVALID_ARG, "非法Native路径拒绝");
    check(!rejected, "非法Native路径不得发布Provider");
  }
  std::filesystem::create_hard_link(native + "/new.bin", native + "/linked.bin");
  status(provider->prepareOpen("domain", "root", "datafile://root/linked.bin", true, &pending),
      OFSN_ERR_PERMISSION_DENIED, "Linux硬链接打开拒绝");
  status(provider->prepareMetadata("domain", "root", "datafile://root/linked.bin", &query), OFSN_OK, "硬链接元数据准备");
  status(query->commit(&metadata), OFSN_ERR_PERMISSION_DENIED, "硬链接元数据拒绝");
  check(metadata.exists && metadata.byteLength == 777 && metadata.directory, "拒绝不得改元数据输出");
  query.reset();
  check(std::filesystem::file_size(native + "/new.bin") == 5, "硬链接拒绝不得截断原对象");
  std::filesystem::create_symlink("new.bin", native + "/symlink");
  status(provider->prepareOpen("domain", "root", "datafile://root/symlink", true, &pending),
      OFSN_ERR_PERMISSION_DENIED, "符号链接拒绝");
  status(provider->prepareMetadata("domain", "root", "datafile://root/symlink", &query), OFSN_OK, "符号链接元数据准备");
  status(query->commit(&metadata), OFSN_ERR_PERMISSION_DENIED, "符号链接元数据拒绝");
  query.reset();
  std::filesystem::create_symlink("/proc/self/fd", native + "/magic");
  status(provider->prepareOpen("domain", "root", "datafile://root/magic/0", false, &pending),
      OFSN_ERR_PERMISSION_DENIED, "magiclink路径拒绝");
  check(std::filesystem::is_directory(native + "/cross"), "测试必须提供真实子挂载");
  status(provider->prepareOpen("domain", "root", "datafile://root/cross/escape.bin", true, &pending),
      OFSN_ERR_PERMISSION_DENIED, "子挂载穿越拒绝");
  check(!std::filesystem::exists(native + "/cross/escape.bin"), "跨挂载拒绝无创建");

  std::filesystem::create_directory(native + "/swap");
  std::ofstream(native + "/swap/file.bin", std::ios::binary) << "original";
  status(provider->prepareOpen("domain", "root", "datafile://root/swap/file.bin", true, &pending), OFSN_OK, "交换前准备");
  std::filesystem::rename(native + "/swap", native + "/swap-old");
  std::filesystem::create_directory(native + "/swap");
  std::ofstream(native + "/swap/file.bin", std::ios::binary) << "replacement";
  status(pending->commit(&file), OFSN_OK, "交换后提交绑定对象");
  check(std::filesystem::file_size(native + "/swap-old/file.bin") == 0, "只截断原对象");
  check(std::filesystem::file_size(native + "/swap/file.bin") == 11, "替换对象不得截断");
  file.reset(); pending.reset();

  status(provider->prepareOpen("domain", "root", "datafile://root/race.bin", true, &pending), OFSN_OK, "缺失对象准备");
  std::ofstream(native + "/race.bin", std::ios::binary) << "replacement";
  status(pending->commit(&file), OFSN_FILESYSTEM_IO_ERR_OPEN_ALREADY_EXISTS, "缺失后同名出现不得截断");
  check(!file && std::filesystem::file_size(native + "/race.bin") == 11, "竞争拒绝保持替换文件");
  pending.reset();

  std::filesystem::rename(native, native + "-moved");
  std::filesystem::create_directory(native);
  status(provider->prepareOpen("domain", "root", "datafile://root/pinned.bin", true, &pending), OFSN_OK, "Linux根对象锚定");
  status(pending->commit(&file), OFSN_OK, "替换根后使用原对象");
  check(!std::filesystem::exists(native + "/pinned.bin") && std::filesystem::exists(native + "-moved/pinned.bin"),
      "根替换不得重定向");
  file.reset(); pending.reset();

  const auto capacity = std::filesystem::space(native + "-moved");
  const auto freeBytes = capacity.free;
  check(freeBytes > 0 && freeBytes <= 32u * 1024u * 1024u, "短写向量需要有界容量真实文件系统");
  std::vector<uint8_t> fill(static_cast<size_t>(freeBytes + 4096), 0x5a);
  status(provider->prepareOpen("domain", "root", "datafile://root/full.bin", true, &pending), OFSN_OK, "准备短写文件");
  status(pending->commit(&file), OFSN_OK, "打开短写文件");
  uint64_t count = 777;
  status(file->write(fill.data(), fill.size(), std::nullopt, &count), OFSN_OK, "真实短写返回成功及count");
  const auto diskSize = std::filesystem::file_size(native + "-moved/full.bin");
  if (!(count > 0 && count < fill.size() && diskSize == count)) {
    std::fprintf(stderr, "短写观测: free=%llu available=%llu request=%llu count=%llu size=%llu\n",
        static_cast<unsigned long long>(capacity.free), static_cast<unsigned long long>(capacity.available),
        static_cast<unsigned long long>(fill.size()), static_cast<unsigned long long>(count),
        static_cast<unsigned long long>(diskSize));
  }
  check(count > 0 && count < fill.size() && diskSize == count,
      "短写count与实际文件一致");
  count = 777;
  status(file->write(fill.data(), 1, std::nullopt, &count), OFSN_FILESYSTEM_IO_ERR_WRITE_NO_SPACE, "真实磁盘满错误");
  check(count == 777, "OS写入失败不发布count");
  uint8_t output = 0xa5;
  status(file->read(&output, 1, 0, &count), OFSN_ERR_PERMISSION_DENIED, "OS失败后未知位置停止读写");
  check(output == 0xa5 && count == 777, "未知位置拒绝保持输出");
  status(file->close(), OFSN_OK, "失败句柄仍可关闭");

  // Linux Phase 3 全功能验证：lstat / mkdtemp / symlink / readlink / realpath / chmod / utimes / rmRecursive。
  std::filesystem::create_directories(native + "-moved/lp3/keepdir");
  std::ofstream(native + "-moved/lp3/keepdir/origin.txt", std::ios::binary) << "linux-p3";
  status(provider->symlink("domain", "root", "datafile://root/lp3/sym.txt",
      "datafile://root/lp3/keepdir/origin.txt", std::optional<bool>{false}), OFSN_OK, "Linux PAL symlink");
  Metadata lm{};
  status(provider->lstat("domain", "root", "datafile://root/lp3/sym.txt", &lm), OFSN_OK, "Linux PAL lstat symlink");
  check(lm.exists && lm.symlink, "Linux PAL lstat 识别符号链接");
  std::string linkOut;
  status(provider->readlink("domain", "root", "datafile://root/lp3/sym.txt", &linkOut), OFSN_OK, "Linux PAL readlink");
  check(linkOut == "datafile://root/lp3/keepdir/origin.txt", "Linux PAL readlink 返回沙箱 URI");
  linkOut.clear();
  status(provider->realpath("domain", "root", "datafile://root/lp3/sym.txt", &linkOut), OFSN_OK, "Linux PAL realpath");
  check(linkOut == "datafile://root/lp3/keepdir/origin.txt", "Linux PAL realpath 解析沙箱 URI");
  status(provider->chmod("domain", "root", "datafile://root/lp3/keepdir/origin.txt", 0600U), OFSN_OK, "Linux PAL chmod");
  status(provider->utimes("domain", "root", "datafile://root/lp3/keepdir/origin.txt", 1000000LL, 2000000LL), OFSN_OK, "Linux PAL utimes");
  std::string tmpOut;
  status(provider->mkdtemp("domain", "root", "datafile://root/lp3/tmp-XXXXXX", &tmpOut), OFSN_OK, "Linux PAL mkdtemp");
  check(tmpOut.rfind("datafile://root/lp3/tmp-", 0) == 0, "Linux PAL mkdtemp 规范 URI");
  // rmRecursive 删 symlink 仅删链接本身，绝不删 target。
  status(provider->rmRecursive("domain", "root", "datafile://root/lp3/sym.txt"), OFSN_OK, "Linux PAL rmRecursive 仅删链接");
  check(std::filesystem::exists(native + "-moved/lp3/keepdir/origin.txt"), "Linux rmRecursive 保留符号链接目标");
  // 逃逸链接拒绝：
  std::filesystem::create_symlink("/etc/passwd", native + "-moved/lp3/escape.lnk");
  linkOut.clear();
  status(provider->readlink("domain", "root", "datafile://root/lp3/escape.lnk", &linkOut),
      OFSN_ERR_PERMISSION_DENIED, "Linux readlink 拒绝根外绝对符号链接");
  status(provider->realpath("domain", "root", "datafile://root/lp3/escape.lnk", &linkOut),
      OFSN_ERR_PERMISSION_DENIED, "Linux realpath 拒绝根外符号链接");
}
#endif
}
int main(int argc, char** argv) {
  wholeFileCloseFailures();
  try {
    (void)argc; (void)argv;
    std::string native;
#if defined(OFSL_TEST_NATIVE_FILE)
    check(argc == 2 || argc == 3, "缺少测试根"); native = argv[1];
    std::filesystem::create_directory(native);
    std::ofstream(native + "/existing.bin", std::ios::binary) << "original";
#endif
    const RootConfig config{"root", "domain", "datafile://root", native};
    namespace policy = ofsl::runtime::policy;
    const auto validRootJson = "{\"rootId\":\"root\",\"resourceDomain\":\"domain\",\"uriRoot\":\"datafile://root\""
#if defined(OFSL_TEST_NATIVE_FILE)
        + std::string(",\"nativePath\":") + policy::quote(native)
#else
        + std::string()
#endif
        + "}";
    const auto invalidJson = "[" + validRootJson + "," + validRootJson + "]";
    auto invalidRoots = policy::parse(reinterpret_cast<const uint8_t*>(invalidJson.data()), invalidJson.size(), 1048576, 16, 8388608);
    policy::PreparedHost invalidHost;
    status(policy::prepareTrustedApplicationHost(
#ifdef _WIN32
        "windows-native-file-v1",
#elif defined(OFSL_TEST_LINUX_FILE)
        "linux-native-file-v1",
#else
        "browser-volatile-fs-v1",
#endif
        invalidRoots, &invalidHost),
#if defined(OFSL_TEST_NATIVE_FILE)
        OFSN_ERR_INVALID_ARG, "宿主重复root严格拒绝");
#else
        OFSN_ERR_NOT_SUPPORTED, "Node缺少真实Browser生命周期，可信宿主拒绝准入");
    std::shared_ptr<Provider> invalidProvider;
    status(prepareProvider("browser-volatile-fs-v1",{config,config},&invalidProvider),OFSN_ERR_INVALID_ARG,"内部真实Provider重复root严格拒绝");
    check(!invalidProvider,"重复root不得发布内部Provider");
#endif
    check(!invalidHost.provider && invalidHost.roots.empty(), "失败不得发布Provider");
    std::shared_ptr<Provider> provider;
#ifdef _WIN32
    constexpr auto providerId = "windows-native-file-v1";
#elif defined(OFSL_TEST_LINUX_FILE)
    constexpr auto providerId = "linux-native-file-v1";
#else
    constexpr auto providerId = "browser-volatile-fs-v1";
#endif
#if defined(OFSL_TEST_LINUX_FILE)
    if (argc == 3) {
      auto unsupported = config; unsupported.nativePath = argv[2];
      std::shared_ptr<Provider> rejected;
      status(prepareProvider(providerId, {unsupported}, &rejected), OFSN_ERR_NOT_SUPPORTED, "不受支持的文件系统不得准入");
      check(!rejected, "不支持文件系统不得发布Provider");
    }
#endif
    const auto validJson = "[" + validRootJson + "]";
    auto validRoots = policy::parse(reinterpret_cast<const uint8_t*>(validJson.data()), validJson.size(), 1048576, 16, 8388608);
    policy::PreparedHost host;
    status(policy::prepareTrustedApplicationHost(providerId, validRoots, &host),
#if defined(OFSL_TEST_NATIVE_FILE)
        OFSN_OK, "真实可信Native宿主初始化");
    provider = host.provider;
    check(host.roots.size() == 1 && host.roots[0].rootId == config.rootId && host.roots[0].subtree, "宿主根事实投影");
#else
        OFSN_ERR_NOT_SUPPORTED, "Node不得冒充真实Browser可信宿主");
    check(!host.provider && host.roots.empty(),"缺Browser生命周期不得发布可信宿主");
    status(prepareProvider(providerId,{config},&provider),OFSN_OK,"仅内部真实MEMFS Provider初始化");
#endif
#ifdef _WIN32
    if (argc == 3 && std::string(argv[2]) == "case") { exactNameBoundary(provider,native); return 0; }
#endif
    appfileBoundary(providerId,native);
#if defined(OFSL_TEST_NATIVE_FILE)
    std::filesystem::create_directory(native + "/directory");
#else
    check(seedTestDirectory() == 0, "仅测试TCB布置MEMFS目录");
#endif
    {
      std::unique_ptr<PreparedOpen> directoryOpen; std::unique_ptr<File> directory;
      status(provider->prepareOpen("domain","root","datafile://root/directory",false,&directoryOpen),OFSN_OK,"双轨只读目录准备");
      status(directoryOpen->commit(&directory),OFSN_OK,"双轨只读目录打开");
      uint8_t byte = 0x5a; uint64_t count = 999;
      status(directory->read(&byte,1,0,&count),OFSN_FILESYSTEM_IO_ERR_READ_IS_DIRECTORY,"双轨目录读取错误");
      check(byte == 0x5a && count == 999,"目录拒绝保持输出");
      status(directory->close(),OFSN_OK,"双轨目录真实关闭");
      directory.reset(); directoryOpen.reset();
      status(provider->prepareOpen("domain","root","datafile://root/directory",true,&directoryOpen),OFSN_FILESYSTEM_IO_ERR_OPEN_IS_DIRECTORY,"双轨目录写打开在截断前拒绝");
      check(!directoryOpen,"目录写拒绝不发布文件对象");
    }
#ifdef _WIN32
    exactNameBoundary(provider,native);
#endif
    std::unique_ptr<PreparedOpen> pending;
    status(provider->prepareOpen("domain", "root", "datafile://root/new.bin", true, &pending), OFSN_OK, "准备新文件");
#if defined(OFSL_TEST_NATIVE_FILE)
    check(!std::filesystem::exists(native + "/new.bin"), "prepare不得create");
#endif
    std::unique_ptr<File> file;
    status(pending->commit(&file), OFSN_OK, "提交新文件");
    pending.reset();
    const uint8_t input[] = {'a','b','c','d'};
    uint64_t count = 999;
    status(file->write(input, sizeof(input), std::nullopt, &count), OFSN_OK, "cursor写入"); check(count == 4, "实际写count");
    const uint8_t replacement = 'Z';
    status(file->write(&replacement, 1, 1, &count), OFSN_OK, "定位写入");
    status(file->write(&replacement, 1, std::nullopt, &count), OFSN_OK, "定位不得改变cursor");
    uint8_t output[8]{};
    status(file->read(output, sizeof(output), 0, &count), OFSN_OK, "真实短读");
    check(count == 5 && std::memcmp(output, "aZcdZ", 5) == 0, "真实内容及短读count");
    uint64_t byteLength = 999;
    status(file->size(&byteLength), OFSN_OK, "真实handle元数据大小");
    check(byteLength == 5, "size必须返回真实对象大小");
    std::unique_ptr<PreparedMetadata> metadataQuery;
    status(provider->prepareMetadata("domain", "root", "datafile://root/new.bin", &metadataQuery), OFSN_OK, "准备元数据查询");
    Metadata metadata;
    status(metadataQuery->commit(&metadata), OFSN_OK, "提交真实元数据查询");
    check(metadata.exists && !metadata.directory && metadata.byteLength == 5, "元数据必须来自真实文件");
    metadataQuery.reset();
    status(provider->prepareMetadata("domain", "root", "datafile://root/absent.bin", &metadataQuery), OFSN_OK, "准备missing查询");
    status(metadataQuery->commit(&metadata), OFSN_OK, "missing正常返回"); check(!metadata.exists, "missing不得假报存在");
    metadataQuery.reset();
    status(file->read(output, sizeof(output), std::nullopt, &count), OFSN_OK, "cursor仍在写后位置"); check(count == 0, "EOF count");
#if defined(OFSL_TEST_NATIVE_FILE)
    std::filesystem::rename(native + "/new.bin", native + "/renamed.bin");
    std::ofstream(native + "/new.bin", std::ios::binary) << "replacement";
    status(file->read(output, sizeof(output), 0, &count), OFSN_OK, "rename保留已开对象能力");
    check(count == 5 && std::memcmp(output, "aZcdZ", 5) == 0, "旧handle不得被同URI替换重定向");
    status(file->size(&byteLength), OFSN_OK, "rename后size仍绑定同一对象"); check(byteLength == 5, "size不得重开原URI替换对象");
    std::filesystem::remove(native + "/new.bin");
    std::filesystem::rename(native + "/renamed.bin", native + "/new.bin");
#else
    std::shared_ptr<Provider> independent;
    status(prepareProvider(providerId, {config}, &independent), OFSN_OK, "独占第二易失根");
    std::unique_ptr<PreparedOpen> other;
    status(independent->prepareOpen("domain", "root", "datafile://root/new.bin", false, &other), OFSN_FILESYSTEM_IO_ERR_OPEN_NOT_FOUND, "易失Provider不得串根数据");
#endif
    status(file->read(nullptr, 1, 0, &count), OFSN_ERR_NULL_PTR, "空指针拒绝");
    status(provider->prepareOpen("other", "root", "datafile://root/new.bin", false, &pending), OFSN_ERR_PERMISSION_DENIED, "跨域拒绝");
    status(provider->prepareOpen("domain", "root", "datafile://root/../escape", true, &pending), OFSN_ERR_INVALID_ARG, "路径穿越拒绝");
    file.reset(); pending.reset();
    status(provider->prepareOpen("domain", "root", "datafile://root/new.bin", false, &pending), OFSN_OK, "重开已有文件");
    status(pending->commit(&file), OFSN_OK, "读句柄提交");
    status(file->write(input, 1, 0, &count), OFSN_FILESYSTEM_IO_ERR_WRITE_BAD_DESCRIPTOR, "只读句柄禁止写");
    status(file->close(), OFSN_OK, "显式关闭真实系统句柄");
    status(file->close(), OFSN_FILESYSTEM_IO_ERR_CLOSE_BAD_DESCRIPTOR, "Provider不重复关闭已交还句柄");
    count = 999;
    status(file->read(output, sizeof(output), 0, &count), OFSN_ERR_PERMISSION_DENIED, "关闭后不能再做系统I/O");
    check(count == 999, "关闭后的拒绝保持输出");
    file.reset(); pending.reset();
#if defined(OFSL_TEST_NATIVE_FILE)
    status(provider->prepareOpen("domain", "root", "datafile://root/existing.bin", true, &pending), OFSN_OK, "准备truncate");
    check(std::filesystem::file_size(native + "/existing.bin") == 8, "prepare不得truncate");
    status(pending->commit(&file), OFSN_OK, "提交truncate");
    check(std::filesystem::file_size(native + "/existing.bin") == 0, "实际truncate");
    file.reset(); pending.reset();
#endif
#ifdef _WIN32
    check(CreateHardLinkW(std::filesystem::path(native + "/linked.bin").c_str(), std::filesystem::path(native + "/new.bin").c_str(), nullptr) != 0, "建立真实硬链接");
    status(provider->prepareOpen("domain", "root", "datafile://root/linked.bin", true, &pending), OFSN_ERR_PERMISSION_DENIED, "硬链接拒绝");
    status(provider->prepareMetadata("domain", "root", "datafile://root/linked.bin", &metadataQuery), OFSN_OK, "硬链接metadata准备");
    status(metadataQuery->commit(&metadata), OFSN_ERR_PERMISSION_DENIED, "硬链接不得吞错映missing"); metadataQuery.reset();
    check(std::filesystem::file_size(native + "/new.bin") == 5, "拒绝硬链接不得truncate");
    std::filesystem::create_directory(native + "/directory");
    junction(std::filesystem::path(native + "/junction"), std::filesystem::path(native + "/directory"));
    status(provider->prepareMetadata("domain", "root", "datafile://root/directory", &metadataQuery), OFSN_OK, "目录metadata准备");
    status(metadataQuery->commit(&metadata), OFSN_OK, "真实目录metadata"); check(metadata.exists && metadata.directory, "目录exists必须可观察"); metadataQuery.reset();
    status(provider->prepareMetadata("domain", "root", "datafile://root/junction", &metadataQuery), OFSN_OK, "junction metadata准备");
    status(metadataQuery->commit(&metadata), OFSN_ERR_PERMISSION_DENIED, "junction不得吞错映missing"); metadataQuery.reset();
    status(provider->prepareOpen("domain", "root", "datafile://root/junction/file.bin", true, &pending), OFSN_ERR_PERMISSION_DENIED, "重解析点拒绝");
    std::filesystem::rename(native, native + "-moved");
    std::filesystem::create_directory(native);
    status(provider->prepareOpen("domain", "root", "datafile://root/pinned.bin", true, &pending), OFSN_OK, "root对象锚定");
    status(pending->commit(&file), OFSN_OK, "替换root后仍使用原对象");
    check(!std::filesystem::exists(native + "/pinned.bin") && std::filesystem::exists(native + "-moved/pinned.bin"), "不得被同路径root替换重定向");
    windowsPhase3Vectors(provider, native + "-moved");
#endif
#if defined(__EMSCRIPTEN__)
    // WASM PAL web=degraded 验证：支持 lstat / mkdtemp / rmRecursive，其余 6 项返回 -5 (OFSN_ERR_NOT_SUPPORTED)。
    {
      Metadata wm{};
      status(provider->lstat("domain", "root", "datafile://root/new.bin", &wm), OFSN_OK, "WASM PAL lstat 文件");
      check(wm.exists && !wm.directory && !wm.symlink && wm.byteLength == 5, "WASM lstat 文件大小");
      std::string wtmp;
      status(provider->mkdtemp("domain", "root", "datafile://root/wtmp-XXXXXX", &wtmp), OFSN_OK, "WASM PAL mkdtemp");
      check(wtmp.rfind("datafile://root/wtmp-", 0) == 0, "WASM PAL mkdtemp 规范 URI");
      status(provider->lstat("domain", "root", wtmp, &wm), OFSN_OK, "WASM PAL lstat 临时目录");
      check(wm.exists && wm.directory, "WASM mkdtemp 目录真实存在");
      status(provider->rmRecursive("domain", "root", wtmp), OFSN_OK, "WASM PAL rmRecursive");
      status(provider->lstat("domain", "root", wtmp, &wm), OFSN_FILESYSTEM_IO_ERR_STAT_NOT_FOUND, "WASM rmRecursive 删除完成");
      std::string outStr;
      std::shared_ptr<Watcher> wWatcher;
      status(provider->symlink("domain", "root", "datafile://root/a", "datafile://root/new.bin", false), OFSN_ERR_NOT_SUPPORTED, "WASM symlink 返回 -5");
      status(provider->readlink("domain", "root", "datafile://root/new.bin", &outStr), OFSN_ERR_NOT_SUPPORTED, "WASM readlink 返回 -5");
      status(provider->realpath("domain", "root", "datafile://root/new.bin", &outStr), OFSN_ERR_NOT_SUPPORTED, "WASM realpath 返回 -5");
      status(provider->chmod("domain", "root", "datafile://root/new.bin", 0644U), OFSN_ERR_NOT_SUPPORTED, "WASM chmod 返回 -5");
      status(provider->utimes("domain", "root", "datafile://root/new.bin", 1, 2), OFSN_ERR_NOT_SUPPORTED, "WASM utimes 返回 -5");
      status(provider->watchOpen("domain", "root", "datafile://root/directory", false, &wWatcher), OFSN_ERR_NOT_SUPPORTED, "WASM watchOpen 返回 -5");
    }
#endif
#if defined(OFSL_TEST_LINUX_FILE)
    linuxBoundary(provider, native);
#endif
    std::puts("真实Provider定向向量通过"); return 0;
  } catch (const std::exception& e) { std::fprintf(stderr, "失败：%s\n", e.what()); return 1; }
}
