// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2b-filesystem-split-no-ext
// Linux/POSIX 原生 filesystem_io / filesystem_meta / filesystem_lock 协同实测套件：覆盖 writeAtomic(0600)、
// fileStatEx、fsyncFile/fsyncDir、ftruncate、hardLink、cpRecursive、statfs（含 0000 回退）、LockHandle 与 ownerCleanup。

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
#include <sys/stat.h>
#include <unistd.h>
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

void assertStrictPosix0600(const std::filesystem::path& path) {
  struct stat st{};
  check(::lstat(path.c_str(), &st) == 0, "lstat 校验私有文件失败");
  check(S_ISREG(st.st_mode), "私有文件必须是普通文件");
  check(st.st_nlink == 1, "私有文件硬链接数必须为 1");
  check(st.st_uid == ::geteuid(), "私有文件 UID 必须是当前有效用户");
  check((st.st_mode & 0777U) == 0600U, "私有文件权限必须严格为 0600");
}

struct AuthorityFixture final {
  Token authority{};
  Token owner{};
  Token grant{};
  uint64_t grantGeneration = 0;
  ofsn_context_t* context = nullptr;
  std::filesystem::path rootPath;
  std::string compatId;

  AuthorityFixture(std::filesystem::path root, const std::string& catalogPath,
      std::string targetId = "filesystem-io-posix-test",
      std::string actions = "[\"filesystem.lock\",\"filesystem.metadata\",\"filesystem.private_acl\",\"filesystem.read\",\"filesystem.write\"]")
      : rootPath(std::move(root)) {
    std::filesystem::create_directories(rootPath);
    const std::string content = readFileText(catalogPath);
    compatId = jsonField(content, "compatibilityId");

    const std::string genericRoot = rootPath.generic_string();
    const std::string config = "{\"schemaVersion\":\"1\",\"targetId\":\"" + targetId
        + "\",\"limits\":{\"managedBytesPerRuntime\":\"16777216\"},\"providerId\":\"linux-native-file-v1\",\"roots\":[{\"rootId\":\"root\",\"resourceDomain\":\"filesystem\",\"uriRoot\":\"datafile://root\",\"nativePath\":\""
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
    check(argc == 3, "需要传入 ext4 原生测试根目录和 filesystem_io 权限目录路径");
    AuthorityFixture fixture(argv[1], argv[2]);
    const auto ioCtx = fixture.ioCtx();
    const auto metaCtx = fixture.metaCtx();
    const auto lockCtx = fixture.lockCtx();
    const openfsn::ByteSpan owner(fixture.owner.data(), fixture.owner.size());
    const auto& root = fixture.rootPath;

    // 1. 符号链接源目录复制拒绝
    std::filesystem::create_directory(root / "private");
    check(::chmod((root / "private").c_str(), 0700) == 0, "设置 private 目录权限 0700 失败");
    std::filesystem::create_directory(root / "real_dir");
    {
      std::ofstream out(root / "real_dir" / "inside.txt", std::ios::binary);
      out << "inside";
    }
    std::filesystem::create_directory_symlink(root / "real_dir", root / "sym_dir");
    expectError(OFSN_ERR_PERMISSION_DENIED, "cpRecursive 拒绝符号链接源目录", [&] {
      return io::Tree::cpRecursive(ioCtx, owner, {"datafile://root/sym_dir", "datafile://root/sym_copy", false});
    });

    // 2. writeAtomic（含 0600 私有权）、fileStatEx、fsyncFile/fsyncDir、ftruncate、hardLink
    const openfsn::String targetUri("datafile://root/work.bin");
    requireOk(io::File::writeAtomic(ioCtx, owner, {targetUri, false}, toBytes("0123456789ab")), "writeAtomic 初次");
    check(readFileText(root / "work.bin") == "0123456789ab", "writeAtomic 初次写入失败");
    requireOk(io::File::writeAtomic(ioCtx, owner, {targetUri, true}, toBytes("ABCDEFGHIJKL")), "writeAtomic 覆盖");
    check(readFileText(root / "work.bin") == "ABCDEFGHIJKL", "writeAtomic 原子覆盖失败");
    assertStrictPosix0600(root / "work.bin");

    const auto metaFile = requireOk(meta::Metadata::statEx(metaCtx, owner, {targetUri, false}), "statEx file");
    check(!metaFile.isDirectory && !metaFile.isSymlink, "fileStatEx 普通文件类型核验失败");
    check(metaFile.size == 12ULL && metaFile.nlink == 1ULL && metaFile.ino > 0ULL && metaFile.mtimeMs > 0LL,
        "fileStatEx 元信息字段核验失败");
    const auto metaDir = requireOk(meta::Metadata::statEx(metaCtx, owner, {"datafile://root/private", false}), "statEx dir");
    check(metaDir.isDirectory && !metaDir.isSymlink, "fileStatEx 目录核验失败");

    std::filesystem::create_symlink(root / "work.bin", root / "sym_work.bin");
    const auto symNoFollow = requireOk(meta::Metadata::statEx(metaCtx, owner, {"datafile://root/sym_work.bin", false}), "statEx sym nofollow");
    check(symNoFollow.isSymlink, "fileStatEx(followSymlinks=false) 必须识别 symlink");
    const auto symFollow = requireOk(meta::Metadata::statEx(metaCtx, owner, {"datafile://root/sym_work.bin", true}), "statEx sym follow");
    check(!symFollow.isSymlink && symFollow.size == 12ULL, "fileStatEx(followSymlinks=true) 必须解析目标");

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

    // 3. cpRecursive 与 statfs（含 0000 不可读文件安全回退）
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

    const auto fsStats = requireOk(meta::Volume::statfs(metaCtx, owner, {"datafile://root"}), "statfs root");
    check(fsStats.totalBytes > 0ULL && fsStats.freeBytes > 0ULL && fsStats.availableBytes > 0ULL
        && fsStats.blockSize > 0ULL && fsStats.totalBytes >= fsStats.freeBytes,
        "根目录 statfs 数值核验失败");
    const auto subDirStats = requireOk(meta::Volume::statfs(metaCtx, owner, {"datafile://root/private"}), "statfs private");
    check(subDirStats.totalBytes > 0ULL && subDirStats.blockSize > 0ULL, "子目录 statfs 不得报 EBADF");
    const auto fileStats = requireOk(meta::Volume::statfs(metaCtx, owner, {targetUri}), "statfs file");
    check(fileStats.totalBytes > 0ULL && fileStats.blockSize > 0ULL, "普通文件子路径 statfs 不得报 EBADF");

    const auto mode0000Disk = root / "mode_0000.bin";
    {
      std::ofstream out(mode0000Disk, std::ios::binary);
      out << "locked";
    }
    check(::chmod(mode0000Disk.c_str(), 0000) == 0, "设置 0000 文件权限失败");
    const auto mode0000Stats = requireOk(meta::Volume::statfs(metaCtx, owner, {"datafile://root/mode_0000.bin"}), "statfs mode0000");
    check(mode0000Stats.totalBytes > 0ULL && mode0000Stats.blockSize > 0ULL, "0000 不可读子文件 statfs 应安全回退父目录");
    (void)::chmod(mode0000Disk.c_str(), 0600);

    // 4. LockHandle 独占锁竞争与 ownerCleanup
    const openfsn::String lockUri("datafile://root/lockable.bin");
    requireOk(io::File::writeAtomic(ioCtx, owner, {lockUri, false}, toBytes("lock-data")), "writeAtomic lockable");
    auto h1 = requireOk(lock_sdk::LockHandle::openLockHandle(lockCtx, owner, {lockUri, true, true, true}), "openLockHandle h1");
    expectError(OFSN_FILESYSTEM_LOCK_ERR_LOCK_CONFLICT, "openLockHandle 非阻塞独占锁竞争冲突", [&] {
      return lock_sdk::LockHandle::openLockHandle(lockCtx, owner, {lockUri, true, true, true});
    });
    requireOk(h1.ftruncate(lockCtx, owner, 4ULL), "h1.ftruncate");
    requireOk(h1.fsync(lockCtx, owner), "h1.fsync");
    check(requireOk(h1.fstat(lockCtx, owner), "h1.fstat").size == 4ULL, "handleFstat 返回截断后尺寸不一致");
    requireOk(h1.unlockAndClose(), "h1.unlockAndClose");
    checkOk(ofsn_filesystem_lock_owner_cleanup(), "最终 filesystem_lock ownerCleanup 幂等清理");
    checkOk(ofsn_filesystem_io_owner_cleanup(), "最终 filesystem_io ownerCleanup 幂等清理");

    std::printf("LINUX_POSIX_FILESYSTEM_IO_OK\n");
    return 0;
  } catch (const std::exception& ex) {
    std::fprintf(stderr, "filesystem_io_posix_suite 失败：%s\n", ex.what());
    return 1;
  }
}
