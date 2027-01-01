// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2b-filesystem-split-no-ext
// Linux/POSIX 原生 filesystem_acl 全功能实测套件：覆盖 0600 私有文件创建、宽松权限与扩展 ACL
// (system.posix_acl_access) 拒绝、符号链接拒绝、多硬链接拒绝与 mkstemp。

#include <FilesystemAcl.hpp>
#include <ofsn_policy.h>

#include <array>
#include <chrono>
#include <cstdio>
#include <cstring>
#include <fcntl.h>
#include <filesystem>
#include <fstream>
#include <iterator>
#include <stdexcept>
#include <string>
#include <sys/stat.h>
#include <sys/xattr.h>
#include <unistd.h>
#include <vector>

namespace {
namespace sdk = openfsn::filesystem_acl;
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
  check(::getxattr(path.c_str(), "system.posix_acl_access", nullptr, 0) < 0 && errno == ENODATA,
      "私有文件不得附带扩展 system.posix_acl_access");
}

void attachPosixExtendedAclXattr(const std::filesystem::path& path) {
  struct PosixAclEntry {
    uint16_t tag;
    uint16_t perm;
    uint32_t id;
  };
  struct PosixAclHeader {
    uint32_t version;
    PosixAclEntry entries[5];
  };
  static_assert(sizeof(PosixAclHeader) == 44, "POSIX ACL v2 xattr 布局必须为 44 字节");

  PosixAclHeader acl{};
  acl.version = 0x0002U;
  acl.entries[0] = {0x0001U, 6U, 0xFFFFFFFFU};
  acl.entries[1] = {0x0002U, 0U, 65534U};
  acl.entries[2] = {0x0004U, 0U, 0xFFFFFFFFU};
  acl.entries[3] = {0x0010U, 0U, 0xFFFFFFFFU};
  acl.entries[4] = {0x0020U, 0U, 0xFFFFFFFFU};

  const int fd = ::open(path.c_str(), O_RDONLY | O_NOFOLLOW | O_CLOEXEC);
  check(fd >= 0, "打开待注入 POSIX ACL 文件失败");
  const int rc = ::fsetxattr(fd, "system.posix_acl_access", &acl, sizeof(acl), 0);
  const int saved = errno;
  ::close(fd);
  if (rc != 0) {
    std::fprintf(stderr, "fsetxattr(system.posix_acl_access) 失败: errno=%d (%s)\n", saved, std::strerror(saved));
    throw std::runtime_error("注入 system.posix_acl_access 扩展 ACL 失败");
  }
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
      std::string targetId = "filesystem-acl-posix-test",
      std::string actions = "[\"filesystem.private_acl\",\"filesystem.write\"]")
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
        + "\"},\"groups\":[{\"id\":\"" + groupId + "\",\"revision\":\"1\",\"displayName\":\"私有ACL测试\",\"description\":\"\",\"actions\":"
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
        grant.data(), 32, &length, &grantGeneration), "签发 filesystem_acl grant");
    checkOk(ofsn_verified_context_bind_v1(authority.data(), 32, owner.data(), 32, grant.data(), 32, grantGeneration, &context),
        "绑定已校验 context");
  }

  ~AuthorityFixture() {
    if (authority[0] || authority[1]) {
      (void)ofsn_host_authority_shutdown_v1(authority.data(), 32);
    }
  }

  sdk::OfslContext ctx() const { return sdk::OfslContext(context); }
};

}  // namespace

int main(int argc, char** argv) {
  try {
    check(argc == 3, "需要传入 ext4 原生测试根目录和 filesystem_acl 权限目录路径");
    AuthorityFixture fixture(argv[1], argv[2]);
    const auto ctx = fixture.ctx();
    const openfsn::ByteSpan owner(fixture.owner.data(), fixture.owner.size());
    const auto& root = fixture.rootPath;

    // 1. POSIX 0600 私有文件创建、校验与排他重复拒绝
    std::filesystem::create_directory(root / "private");
    check(::chmod((root / "private").c_str(), 0700) == 0, "设置 private 目录权限 0700 失败");
    const openfsn::String secretUri("datafile://root/private/secret.txt");
    const auto secretDisk = root / "private" / "secret.txt";
    requireOk(sdk::PrivateFile::createPrivateFile(ctx, owner, {secretUri}, toBytes("secret-payload")),
        "createPrivateFile 写入");
    check(readFileText(secretDisk) == "secret-payload", "createPrivateFile 写入内容核验失败");
    requireOk(sdk::PrivateAccess::verifyPrivateAccess(ctx, owner, {secretUri}), "verifyPrivateAccess 私有文件");
    assertStrictPosix0600(secretDisk);
    expectError(OFSN_FILESYSTEM_ACL_ERR_ALREADY_EXISTS, "createPrivateFile 排他重复创建", [&] {
      return sdk::PrivateFile::createPrivateFile(ctx, owner, {secretUri}, toBytes("dup"));
    });

    // 2. 宽松 mode (0644) 拒绝校验
    const auto openModeDisk = root / "open_mode.txt";
    {
      std::ofstream out(openModeDisk, std::ios::binary);
      out << "exposed";
    }
    check(::chmod(openModeDisk.c_str(), 0644) == 0, "设置 open_mode.txt 权限 0644 失败");
    expectError(OFSN_FILESYSTEM_ACL_ERR_PRIVATE_ACCESS_DENIED, "verifyPrivateAccess 拒绝 0644 宽松权限", [&] {
      return sdk::PrivateAccess::verifyPrivateAccess(ctx, owner, {"datafile://root/open_mode.txt"});
    });

    // 3. 扩展 ACL (system.posix_acl_access) 负向拒绝校验
    const auto xattrAclDisk = root / "xattr_acl.txt";
    {
      std::ofstream out(xattrAclDisk, std::ios::binary);
      out << "xattr-acl";
    }
    check(::chmod(xattrAclDisk.c_str(), 0600) == 0, "设置 xattr_acl.txt 权限 0600 失败");
    attachPosixExtendedAclXattr(xattrAclDisk);
    struct stat xattrSt{};
    check(::lstat(xattrAclDisk.c_str(), &xattrSt) == 0 && (xattrSt.st_mode & 0077U) == 0U,
        "xattr_acl.txt 保持 0077 位为 0，确保仅由 system.posix_acl_access 触发拒绝");
    expectError(OFSN_FILESYSTEM_ACL_ERR_PRIVATE_ACCESS_DENIED, "verifyPrivateAccess 拒绝 system.posix_acl_access 扩展 ACL", [&] {
      return sdk::PrivateAccess::verifyPrivateAccess(ctx, owner, {"datafile://root/xattr_acl.txt"});
    });

    // 4. 符号链接与多硬链接拒绝校验
    std::filesystem::create_directory(root / "real_dir");
    {
      std::ofstream out(root / "real_dir" / "inside.txt", std::ios::binary);
      out << "inside";
    }
    std::filesystem::create_directory_symlink(root / "real_dir", root / "sym_dir");
    expectError(OFSN_FILESYSTEM_ACL_ERR_PRIVATE_ACCESS_DENIED, "verifyPrivateAccess 拒绝符号链接目录", [&] {
      return sdk::PrivateAccess::verifyPrivateAccess(ctx, owner, {"datafile://root/sym_dir"});
    });
    check(::link(secretDisk.c_str(), (root / "private" / "secret_link.txt").c_str()) == 0, "创建硬链接失败");
    expectError(OFSN_FILESYSTEM_ACL_ERR_PRIVATE_ACCESS_DENIED, "verifyPrivateAccess 拒绝多硬链接文件", [&] {
      return sdk::PrivateAccess::verifyPrivateAccess(ctx, owner, {secretUri});
    });

    // 5. mkstemp 与 0600 校验
    const auto tmpRes = requireOk(sdk::TempFile::mkstemp(ctx, owner, {"datafile://root/private/tmp-XXXXXX"}),
        "TempFile::mkstemp");
    const std::string tmpUriStr(tmpRes.uri.data(), tmpRes.uri.size());
    check(tmpUriStr.rfind("datafile://root/private/tmp-", 0) == 0, "mkstemp 返回 URI 前缀不匹配");
    requireOk(sdk::PrivateAccess::verifyPrivateAccess(ctx, owner, {tmpRes.uri}), "verifyPrivateAccess mkstemp");
    const std::string tmpLeaf = tmpUriStr.substr(std::string("datafile://root/private/").size());
    assertStrictPosix0600(root / "private" / tmpLeaf);

    std::printf("LINUX_POSIX_FILESYSTEM_ACL_OK\n");
    return 0;
  } catch (const std::exception& ex) {
    std::fprintf(stderr, "filesystem_acl_posix_suite 失败：%s\n", ex.what());
    return 1;
  }
}
