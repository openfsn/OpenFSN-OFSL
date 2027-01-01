// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2b-filesystem-split-no-ext
// Windows 原生 filesystem_io / filesystem_meta / filesystem_lock 协同全链路实测套件：
// 覆盖 writeAtomic（含 Protected DACL 校验与缺 private_acl 负向拒绝）、statEx、fsyncFile/fsyncDir、
// ftruncate、hardLink、cpRecursive（含 Junction 拒绝）、statfs、文件锁竞争与解锁、128 槽上限、撤权复验及 ownerCleanup。
#ifdef _WIN32
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#include <aclapi.h>
#include <winioctl.h>
#endif

#include <FilesystemIo.hpp>
#include <FilesystemLock.hpp>
#include <FilesystemMeta.hpp>
#include <ofsn_policy.h>

#include <array>
#include <chrono>
#include <cstdio>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <iterator>
#include <stdexcept>
#include <string>
#include <vector>

namespace {
namespace io = openfsn::filesystem_io;
namespace meta = openfsn::filesystem_meta;
namespace lock_sdk = openfsn::filesystem_lock;
using Token = std::array<uint8_t, 32>;

void check(bool condition, const char* message) {
  if (!condition) throw std::runtime_error(message);
}

void checkOk(ofsn_status_t status, const char* message) {
  if (status != OFSN_OK) {
    std::fprintf(stderr, "%s: status=%d (%s)\n", message, status, ofsn_status_name_get(status));
    throw std::runtime_error(message);
  }
}

template <class Action>
void expectError(ofsn_status_t expected, const char* label, Action action) {
  const auto res = action();
  if (res.ok()) {
    std::fprintf(stderr, "%s: 预期错误 %d，实际成功返回\n", label, expected);
    throw std::runtime_error(label);
  }
  if (res.code() != expected) {
    std::fprintf(stderr, "%s: 预期错误码 %d，实际 %d (%s)\n",
        label, expected, res.code(), res.name());
    throw std::runtime_error(label);
  }
}

template <typename T>
T requireOk(openfsn::Result<T>&& res, const char* label) {
  if (!res.ok()) {
    std::fprintf(stderr, "%s: 失败 code=%d (%s)\n", label, res.code(), res.name());
    throw std::runtime_error(label);
  }
  if constexpr (!std::is_void_v<T>) return std::move(res.value());
}

void requireOk(const openfsn::Status& status, const char* label) {
  if (!status.ok()) {
    std::fprintf(stderr, "%s: 失败 code=%d (%s)\n", label, status.code(), status.name());
    throw std::runtime_error(label);
  }
}

const uint8_t* bytes(const std::string& text) {
  return reinterpret_cast<const uint8_t*>(text.data());
}

openfsn::Bytes toBytes(const std::string& text) {
  return openfsn::Bytes::fromCopy(reinterpret_cast<const uint8_t*>(text.data()), text.size());
}

openfsn::String toOfsnString(const std::string& text) {
  return openfsn::String(text.data(), text.size());
}

std::string readFileText(const std::filesystem::path& path) {
  std::ifstream input(path, std::ios::binary);
  check(input.is_open(), "读取磁盘测试文件失败");
  return std::string(std::istreambuf_iterator<char>(input), std::istreambuf_iterator<char>());
}

std::string jsonField(const std::string& json, const std::string& name) {
  const auto prefix = '"' + name + "\":\"";
  const auto begin = json.find(prefix);
  check(begin != std::string::npos, "JSON 缺少所需字段");
  const auto offset = begin + prefix.size();
  const auto end = json.find('"', offset);
  check(end != std::string::npos, "JSON 字段未正确闭合");
  return json.substr(offset, end - offset);
}

#ifdef _WIN32
struct LocalFreeGuard final {
  HLOCAL ptr = nullptr;
  ~LocalFreeGuard() { if (ptr) LocalFree(ptr); }
};

void assertStrictPrivateWin32Acl(const std::filesystem::path& path) {
  PSID ownerSid = nullptr;
  PACL dacl = nullptr;
  PSECURITY_DESCRIPTOR sd = nullptr;
  const DWORD rc = GetNamedSecurityInfoW(path.c_str(), SE_FILE_OBJECT,
      OWNER_SECURITY_INFORMATION | DACL_SECURITY_INFORMATION,
      &ownerSid, nullptr, &dacl, nullptr, &sd);
  check(rc == ERROR_SUCCESS && sd != nullptr, "GetNamedSecurityInfoW 校验私有文件失败");
  LocalFreeGuard sdGuard{sd};

  SECURITY_DESCRIPTOR_CONTROL ctrl = 0;
  DWORD revision = 0;
  check(GetSecurityDescriptorControl(sd, &ctrl, &revision) != FALSE, "获取安全描述符控制位失败");
  check((ctrl & SE_DACL_PROTECTED) != 0, "私有文件 DACL 必须带有 SE_DACL_PROTECTED");
  check(dacl != nullptr, "私有文件 DACL 不能为空");

  HANDLE token = nullptr;
  check(OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &token) != FALSE, "打开进程令牌失败");
  DWORD tokLen = 0;
  GetTokenInformation(token, TokenUser, nullptr, 0, &tokLen);
  std::vector<uint8_t> tokBuf(tokLen, 0);
  check(GetTokenInformation(token, TokenUser, tokBuf.data(), tokLen, &tokLen) != FALSE, "读取用户 SID 失败");
  CloseHandle(token);
  PSID userSid = reinterpret_cast<const TOKEN_USER*>(tokBuf.data())->User.Sid;
  check(ownerSid != nullptr && EqualSid(ownerSid, userSid) != FALSE, "私有文件 Owner 必须是当前用户");
}

void createDirectoryJunction(const std::filesystem::path& linkPath, const std::filesystem::path& targetPath) {
  std::filesystem::create_directory(linkPath);
  const std::wstring targetAbs = std::filesystem::canonical(targetPath).wstring();
  const std::wstring substitute = L"\\??\\" + targetAbs;
  const USHORT subBytes = static_cast<USHORT>(substitute.size() * sizeof(wchar_t));
  const USHORT printBytes = static_cast<USHORT>(targetAbs.size() * sizeof(wchar_t));
  const USHORT dataLen = static_cast<USHORT>(8U + subBytes + sizeof(wchar_t) + printBytes + sizeof(wchar_t));

  struct ReparseHeader {
    DWORD ReparseTag;
    WORD ReparseDataLength;
    WORD Reserved;
    WORD SubstituteNameOffset;
    WORD SubstituteNameLength;
    WORD PrintNameOffset;
    WORD PrintNameLength;
    WCHAR PathBuffer[1];
  };

  std::vector<uint8_t> buf(8U + dataLen, 0U);
  auto* rdb = reinterpret_cast<ReparseHeader*>(buf.data());
  rdb->ReparseTag = IO_REPARSE_TAG_MOUNT_POINT;
  rdb->ReparseDataLength = dataLen;
  rdb->SubstituteNameOffset = 0;
  rdb->SubstituteNameLength = subBytes;
  rdb->PrintNameOffset = static_cast<WORD>(subBytes + sizeof(wchar_t));
  rdb->PrintNameLength = printBytes;
  std::memcpy(rdb->PathBuffer, substitute.data(), subBytes);
  std::memcpy(reinterpret_cast<uint8_t*>(rdb->PathBuffer) + rdb->PrintNameOffset, targetAbs.data(), printBytes);

  HANDLE hDir = CreateFileW(linkPath.c_str(), GENERIC_WRITE,
      FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
      nullptr, OPEN_EXISTING, FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT, nullptr);
  check(hDir != INVALID_HANDLE_VALUE, "打开 Junction 目录句柄失败");
  DWORD returned = 0;
  const BOOL okIo = DeviceIoControl(hDir, FSCTL_SET_REPARSE_POINT,
      buf.data(), static_cast<DWORD>(buf.size()), nullptr, 0, &returned, nullptr);
  CloseHandle(hDir);
  check(okIo != FALSE, "设置目录 Junction 重解析点失败");
}
#endif

struct AuthorityFixture final {
  Token authority{};
  Token owner{};
  Token grant{};
  uint64_t grantGeneration = 0;
  ofsn_context_t* context = nullptr;
  std::filesystem::path rootPath;
  std::string compatId;

  AuthorityFixture(std::filesystem::path root, const std::string& catalogPath,
      std::string targetId = "filesystem-io-test",
      std::string actions = "[\"filesystem.lock\",\"filesystem.metadata\",\"filesystem.private_acl\",\"filesystem.read\",\"filesystem.write\"]")
      : rootPath(std::move(root)) {
    std::filesystem::create_directories(rootPath);
    const std::string content = readFileText(catalogPath);
    compatId = jsonField(content, "compatibilityId");

    const std::string genericRoot = rootPath.generic_string();
    const std::string config = "{\"schemaVersion\":\"1\",\"targetId\":\"" + targetId
        + "\",\"limits\":{\"managedBytesPerRuntime\":\"16777216\"},\"providerId\":\"windows-native-file-v1\",\"roots\":[{\"rootId\":\"root\",\"resourceDomain\":\"filesystem\",\"uriRoot\":\"datafile://root\",\"nativePath\":\""
        + genericRoot + "\"}],\"initialization\":{\"mode\":\"new_volatile_epoch\"}}";
    uint64_t length = 0;
    checkOk(ofsn_trusted_application_authority_create_v1(bytes(config), config.size(), authority.data(), 32, &length),
        "创建可信应用 authority");

    std::array<uint8_t, 4096> output{};
    checkOk(ofsn_policy_query_v1(authority.data(), 32, output.data(), output.size(), &length), "查询策略纪元");
    const std::string query(reinterpret_cast<const char*>(output.data()), static_cast<size_t>(length));
    const std::string epoch = jsonField(query, "policyEpoch");
    const std::string manager = jsonField(query, "managerEpoch");

    const auto nowMs = static_cast<uint64_t>(
        std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::system_clock::now().time_since_epoch()).count());
    const std::string expiry = std::to_string(nowMs + 300000ULL);
    const std::string principal = "\"issuer\":\"issuer\",\"audience\":\"audience\",\"applicationId\":\"app\",\"subjectId\":\"subject\",\"tenantId\":null";
    const std::string groupId = "33333333-3333-3333-3333-333333333333";
    const std::string snapshot = "{\"schemaVersion\":\"1\",\"targetId\":\"" + targetId + "\",\"policyEpoch\":\""
        + epoch + "\",\"revision\":\"2\",\"catalog\":{\"schemaVersion\":\"1\",\"compatibilityId\":\"" + compatId
        + "\"},\"groups\":[{\"id\":\"" + groupId + "\",\"revision\":\"1\",\"displayName\":\"扩展文件测试\",\"description\":\"\",\"actions\":"
        + actions + "}],\"bindings\":[{\"id\":\"44444444-4444-4444-4444-444444444444\",\"revision\":\"1\",\"principal\":{"
        + principal + ",\"session\":{\"mode\":\"exact\",\"sessionId\":\"session\"}},\"groupId\":\"" + groupId
        + "\",\"resource\":{\"kind\":\"filesystem\",\"resourceDomain\":\"filesystem\",\"rootId\":\"root\",\"uri\":\"datafile://root\",\"scopeKind\":\"subtree\"},\"effect\":\"allow\",\"validUntilMs\":\""
        + expiry + "\"}],\"retiredIds\":{\"groups\":[],\"bindings\":[]}}";
    const std::string publication = "{\"schemaVersion\":\"1\",\"targetId\":\"" + targetId + "\",\"policyEpoch\":\""
        + epoch + "\",\"managerEpoch\":\"" + manager + "\",\"candidateId\":\"66666666-6666-6666-6666-666666666666\",\"operationId\":\""
        + manager + ":1\",\"operationSequence\":\"1\",\"expectedRevision\":\"1\",\"snapshot\":" + snapshot + "}";
    checkOk(ofsn_policy_publish_v1(authority.data(), 32, bytes(publication), publication.size(), output.data(), output.size(), &length),
        "发布 allow 策略");

    const std::string identity = "{\"schemaVersion\":\"1\",\"principal\":{" + principal
        + ",\"sessionId\":\"session\",\"authenticatedAtMs\":\"" + std::to_string(nowMs - 100ULL)
        + "\",\"validUntilMs\":\"" + expiry + "\"},\"resourceDomain\":\"filesystem\",\"maximumContexts\":\"8\"}";
    checkOk(ofsn_resource_owner_create_managed_v1(authority.data(), 32, bytes(identity), identity.size(), owner.data(), 32, &length),
        "创建受管 owner");

    checkOk(ofsn_grant_issue_v1(authority.data(), 32, owner.data(), 32, "datafile://root", 15,
        OFSN_GRANT_SCOPE_SUBTREE, bytes(actions), actions.size(), nowMs + 60000ULL,
        grant.data(), 32, &length, &grantGeneration), "签发 filesystem grant");
    checkOk(ofsn_verified_context_bind_v1(authority.data(), 32, owner.data(), 32, grant.data(), 32, grantGeneration, &context),
        "绑定已校验 context");
  }

  ~AuthorityFixture() {
    (void)ofsn_filesystem_lock_owner_cleanup();
    (void)ofsn_filesystem_io_owner_cleanup();
    if (authority[0] || authority[1]) {
      (void)ofsn_host_authority_shutdown_v1(authority.data(), 32);
    }
  }

  io::OfslContext ioCtx() const { return io::OfslContext(context); }
  meta::OfslContext metaCtx() const { return meta::OfslContext(context); }
  lock_sdk::OfslContext lockCtx() const { return lock_sdk::OfslContext(context); }
};

}  // namespace

int main(int argc, char** argv) {
  try {
    check(argc == 3, "需要传入原生测试根目录和 filesystem_io 权限目录路径");
    AuthorityFixture fixture(argv[1], argv[2]);
    const auto ioCtx = fixture.ioCtx();
    const auto metaCtx = fixture.metaCtx();
    const auto lockCtx = fixture.lockCtx();
    const openfsn::ByteSpan owner(fixture.owner.data(), fixture.owner.size());
    const auto& root = fixture.rootPath;

    // 1. 重解析点 / Junction 源目录复制拒绝
    std::filesystem::create_directory(root / "private");
    std::filesystem::create_directory(root / "real_dir");
    {
      std::ofstream out(root / "real_dir" / "inside.txt", std::ios::binary);
      out << "inside";
    }
    createDirectoryJunction(root / "junc_dir", root / "real_dir");
    expectError(OFSN_ERR_PERMISSION_DENIED, "cpRecursive 拒绝重解析点源目录", [&] {
      return io::Tree::cpRecursive(ioCtx, owner, {"datafile://root/junc_dir", "datafile://root/junc_copy", false});
    });

    // 2. writeAtomic（含 Protected DACL）、fileStatEx、fsyncFile、fsyncDir、ftruncate、hardLink
    const openfsn::String targetUri("datafile://root/work.bin");
    requireOk(io::File::writeAtomic(ioCtx, owner, {targetUri, false}, toBytes("0123456789ab")), "writeAtomic 初次");
    check(readFileText(root / "work.bin") == "0123456789ab", "writeAtomic 初次写入失败");
    requireOk(io::File::writeAtomic(ioCtx, owner, {targetUri, true}, toBytes("ABCDEFGHIJKL")), "writeAtomic 覆盖");
    check(readFileText(root / "work.bin") == "ABCDEFGHIJKL", "writeAtomic 原子覆盖失败");
    assertStrictPrivateWin32Acl(root / "work.bin");

    const openfsn::String nestedAtomicUri("datafile://root/private/nested_atomic.bin");
    requireOk(io::File::writeAtomic(ioCtx, owner, {nestedAtomicUri, false}, toBytes("nested-v1")), "子目录 writeAtomic v1");
    requireOk(io::File::writeAtomic(ioCtx, owner, {nestedAtomicUri, true}, toBytes("nested-v2")), "子目录 writeAtomic v2");
    check(readFileText(root / "private" / "nested_atomic.bin") == "nested-v2", "子目录 writeAtomic 原子覆盖失败");
    assertStrictPrivateWin32Acl(root / "private" / "nested_atomic.bin");

    const auto metaFile = requireOk(meta::Metadata::statEx(metaCtx, owner, {targetUri, false}), "statEx file");
    check(!metaFile.isDirectory && !metaFile.isSymlink, "fileStatEx 普通文件类型核验失败");
    check(metaFile.size == 12ULL && metaFile.nlink == 1ULL && metaFile.ino > 0ULL && metaFile.mtimeMs > 0LL,
        "fileStatEx 元信息字段核验失败");
    const auto metaDir = requireOk(meta::Metadata::statEx(metaCtx, owner, {"datafile://root/private", false}), "statEx dir");
    check(metaDir.isDirectory && !metaDir.isSymlink, "fileStatEx 目录核验失败");

    if (CreateSymbolicLinkW((root / "sym_work.bin").c_str(), (root / "work.bin").c_str(),
            SYMBOLIC_LINK_FLAG_ALLOW_UNPRIVILEGED_CREATE) != FALSE) {
      const auto symNoFollow = requireOk(meta::Metadata::statEx(metaCtx, owner, {"datafile://root/sym_work.bin", false}), "statEx sym nofollow");
      check(symNoFollow.isSymlink, "fileStatEx(followSymlinks=false) 必须识别 symlink");
      const auto symFollow = requireOk(meta::Metadata::statEx(metaCtx, owner, {"datafile://root/sym_work.bin", true}), "statEx sym follow");
      check(!symFollow.isSymlink && symFollow.size == 12ULL, "fileStatEx(followSymlinks=true) 必须解析目标");
    }

    requireOk(io::File::fsyncFile(ioCtx, owner, {targetUri}), "fsyncFile");
    requireOk(io::Directory::fsyncDir(ioCtx, owner, {"datafile://root/private"}), "fsyncDir private");
    requireOk(io::Directory::fsyncDir(ioCtx, owner, {"datafile://root"}), "fsyncDir root");

    requireOk(io::File::ftruncate(ioCtx, owner, {targetUri, 5ULL}), "ftruncate");
    check(readFileText(root / "work.bin") == "ABCDE", "ftruncate 截断内容失败");
    check(requireOk(meta::Metadata::statEx(metaCtx, owner, {targetUri, false}), "statEx after truncate").size == 5ULL, "ftruncate 截断尺寸失败");

    requireOk(io::Link::hardLink(ioCtx, owner, {targetUri, "datafile://root/work_link.bin"}), "hardLink");
    const auto linkedMeta = requireOk(meta::Metadata::statEx(metaCtx, owner, {"datafile://root/work_link.bin", false}), "statEx hardLink");
    check(linkedMeta.nlink == 2ULL && linkedMeta.ino == metaFile.ino && linkedMeta.dev == metaFile.dev,
        "hardLink 链接计数或 inode 不一致");
    requireOk(io::Link::hardLink(ioCtx, owner, {targetUri, "datafile://root/private/work_sub_link.bin"}), "hardLink sub");
    check(requireOk(meta::Metadata::statEx(metaCtx, owner, {"datafile://root/private/work_sub_link.bin", false}), "statEx sub hardLink").nlink == 3ULL,
        "跨子目录句柄态 hardLink 失败");
    expectError(OFSN_FILESYSTEM_IO_ERR_ALREADY_EXISTS, "hardLink 目标已存在必须拒绝", [&] {
      return io::Link::hardLink(ioCtx, owner, {targetUri, "datafile://root/work_link.bin"});
    });
    expectError(OFSN_FILESYSTEM_IO_ERR_IS_DIRECTORY, "hardLink 拒绝目录", [&] {
      return io::Link::hardLink(ioCtx, owner, {"datafile://root/private", "datafile://root/private_link"});
    });

    // 3. cpRecursive 与 statfs
    std::filesystem::create_directories(root / "src_tree" / "nested");
    {
      std::ofstream a(root / "src_tree" / "top.txt", std::ios::binary);
      a << "top-v1";
      std::ofstream b(root / "src_tree" / "nested" / "leaf.txt", std::ios::binary);
      b << "leaf-v1";
    }
    requireOk(io::Tree::cpRecursive(ioCtx, owner, {"datafile://root/src_tree", "datafile://root/dst_tree", false}), "cpRecursive");
    check(readFileText(root / "dst_tree" / "top.txt") == "top-v1", "cpRecursive 顶层文件复制失败");
    check(readFileText(root / "dst_tree" / "nested" / "leaf.txt") == "leaf-v1", "cpRecursive 嵌套文件复制失败");
    expectError(OFSN_FILESYSTEM_IO_ERR_ALREADY_EXISTS, "cpRecursive overwrite=false 冲突失败", [&] {
      return io::Tree::cpRecursive(ioCtx, owner, {"datafile://root/src_tree", "datafile://root/dst_tree", false});
    });
    {
      std::ofstream a(root / "src_tree" / "top.txt", std::ios::binary | std::ios::trunc);
      a << "top-v2";
    }
    requireOk(io::Tree::cpRecursive(ioCtx, owner, {"datafile://root/src_tree", "datafile://root/dst_tree", true}), "cpRecursive overwrite");
    check(readFileText(root / "dst_tree" / "top.txt") == "top-v2", "cpRecursive overwrite=true 覆盖失败");

    const auto fsStats = requireOk(meta::Volume::statfs(metaCtx, owner, {"datafile://root"}), "statfs root");
    check(fsStats.totalBytes > 0ULL && fsStats.freeBytes > 0ULL && fsStats.availableBytes > 0ULL
        && fsStats.blockSize > 0ULL && fsStats.totalBytes >= fsStats.freeBytes,
        "statfs 卷统计数值核验失败");
    const auto subDirStats = requireOk(meta::Volume::statfs(metaCtx, owner, {"datafile://root/private"}), "statfs private");
    check(subDirStats.totalBytes > 0ULL && subDirStats.blockSize > 0ULL, "子目录 statfs 核验失败");
    const auto fileStats = requireOk(meta::Volume::statfs(metaCtx, owner, {targetUri}), "statfs file");
    check(fileStats.totalBytes > 0ULL && fileStats.blockSize > 0ULL, "文件子路径 statfs 核验失败");

    // 4. LockHandle 独占锁竞争、句柄操作、解锁与撤权复验
    const openfsn::String lockUri("datafile://root/lockable.bin");
    requireOk(io::File::writeAtomic(ioCtx, owner, {lockUri, false}, toBytes("lock-data")), "writeAtomic lockable");
    auto h1 = requireOk(lock_sdk::LockHandle::openLockHandle(lockCtx, owner, {lockUri, true, true, true}), "openLockHandle h1");
    expectError(OFSN_FILESYSTEM_LOCK_ERR_LOCK_CONFLICT, "openLockHandle 非阻塞独占锁竞争冲突", [&] {
      return lock_sdk::LockHandle::openLockHandle(lockCtx, owner, {lockUri, true, true, true});
    });
    requireOk(h1.ftruncate(lockCtx, owner, 4ULL), "h1.ftruncate");
    requireOk(h1.fsync(lockCtx, owner), "h1.fsync");
    const auto hMeta = requireOk(h1.fstat(lockCtx, owner), "h1.fstat");
    check(hMeta.size == 4ULL, "handleFstat 返回截断后尺寸不一致");
    requireOk(h1.unlockAndClose(), "h1.unlockAndClose");
    expectError(OFSN_ERR_NOT_INITIALIZED, "重复 unlockAndClose 必须安全拒绝", [&] {
      return h1.unlockAndClose();
    });

    auto h2 = requireOk(lock_sdk::LockHandle::openLockHandle(lockCtx, owner, {lockUri, true, true, true}), "openLockHandle h2");
    uint64_t revokedGen = 0;
    checkOk(ofsn_grant_revoke_v1(fixture.authority.data(), 32, fixture.grant.data(), 32,
        fixture.grantGeneration, &revokedGen), "撤销 grant");
    expectError(OFSN_ERR_PERMISSION_DENIED, "撤权后 LockHandle 句柄操作必须被拒绝", [&] {
      return h2.fstat(lockCtx, owner);
    });
    requireOk(h2.unlockAndClose(), "h2.unlockAndClose");
    checkOk(ofsn_filesystem_lock_owner_cleanup(), "filesystem_lock ownerCleanup 清理");
    checkOk(ofsn_filesystem_io_owner_cleanup(), "filesystem_io ownerCleanup 清理");

    // 5. writeAtomic(privateAcl=true) 缺 filesystem.private_acl 权限负向拒绝测试
    {
      AuthorityFixture noPrivateAcl(root / "no_private_acl_root", argv[2], "filesystem-io-no-priv",
          "[\"filesystem.lock\",\"filesystem.metadata\",\"filesystem.read\",\"filesystem.write\"]");
      const auto noPrivCtx = noPrivateAcl.ioCtx();
      const openfsn::ByteSpan noPrivOwner(noPrivateAcl.owner.data(), noPrivateAcl.owner.size());
      const openfsn::String deniedUri("datafile://root/denied_priv.bin");
      expectError(OFSN_ERR_PERMISSION_DENIED, "无 private_acl 权限调用 writeAtomic(privateAcl=true) 必须被拒绝", [&] {
        return io::File::writeAtomic(noPrivCtx, noPrivOwner, {deniedUri, true}, toBytes("secret"));
      });
      check(!std::filesystem::exists(noPrivateAcl.rootPath / "denied_priv.bin"),
          "writeAtomic(privateAcl=true) 缺权拒绝不得落盘产生文件");
      requireOk(io::File::writeAtomic(noPrivCtx, noPrivOwner, {"datafile://root/normal.bin", false}, toBytes("ok-public")), "writeAtomic normal");
      check(readFileText(noPrivateAcl.rootPath / "normal.bin") == "ok-public",
          "无 private_acl 权限时 writeAtomic(privateAcl=false) 应正常成功");
    }

    // 6. 锁表满（128 槽跨 owner 耗尽）fail-closed 与 authority 先于 ownerCleanup 关闭的无 Double-Free 测试
    {
      AuthorityFixture ownerA(root / "lock_cap_a", argv[2], "filesystem-io-cap-a");
      AuthorityFixture ownerB(root / "lock_cap_b", argv[2], "filesystem-io-cap-b");
      const auto ioA = ownerA.ioCtx();
      const auto lockA = ownerA.lockCtx();
      const openfsn::ByteSpan spanA(ownerA.owner.data(), ownerA.owner.size());
      const auto ioB = ownerB.ioCtx();
      const auto lockB = ownerB.lockCtx();
      const openfsn::ByteSpan spanB(ownerB.owner.data(), ownerB.owner.size());

      std::vector<lock_sdk::LockHandle> heldA;
      std::vector<lock_sdk::LockHandle> heldB;
      heldA.reserve(64);
      heldB.reserve(64);
      for (int i = 0; i < 64; ++i) {
        const auto uriA = toOfsnString("datafile://root/lock_" + std::to_string(i) + ".bin");
        const auto uriB = toOfsnString("datafile://root/lock_" + std::to_string(i) + ".bin");
        requireOk(io::File::writeAtomic(ioA, spanA, {uriA, false}, toBytes("a")), "writeAtomic lockA");
        requireOk(io::File::writeAtomic(ioB, spanB, {uriB, false}, toBytes("b")), "writeAtomic lockB");
        heldA.push_back(requireOk(lock_sdk::LockHandle::openLockHandle(lockA, spanA, {uriA, true, true, true}), "openLockHandle A"));
        heldB.push_back(requireOk(lock_sdk::LockHandle::openLockHandle(lockB, spanB, {uriB, true, true, true}), "openLockHandle B"));
      }
      const openfsn::String overflowUri("datafile://root/overflow.bin");
      requireOk(io::File::writeAtomic(ioB, spanB, {overflowUri, false}, toBytes("overflow")), "writeAtomic overflow");
      expectError(OFSN_ERR_RESOURCE_EXHAUSTED, "全局锁表 128 槽满时必须 fail-closed 返回 OFSN_ERR_RESOURCE_EXHAUSTED", [&] {
        return lock_sdk::LockHandle::openLockHandle(lockB, spanB, {overflowUri, true, true, true});
      });
      requireOk(heldB.back().unlockAndClose(), "unlock B back");
      heldB.pop_back();
      auto recovered = requireOk(lock_sdk::LockHandle::openLockHandle(lockB, spanB, {overflowUri, true, true, true}), "openLockHandle recovered");
      requireOk(recovered.unlockAndClose(), "unlock recovered");
    }
    checkOk(ofsn_filesystem_lock_owner_cleanup(), "最终 filesystem_lock ownerCleanup 幂等清理");
    checkOk(ofsn_filesystem_io_owner_cleanup(), "最终 filesystem_io ownerCleanup 幂等清理");

    std::printf("Windows Native filesystem_io 拆分全链路实测通过\n");
    return 0;
  } catch (const std::exception& ex) {
    std::fprintf(stderr, "filesystem_io_windows_suite 失败：%s\n", ex.what());
    return 1;
  }
}
