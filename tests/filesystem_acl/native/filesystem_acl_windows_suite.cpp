// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2b-filesystem-split-no-ext
// Windows 原生 filesystem_acl 全功能实测套件：覆盖 Protected DACL 私有文件创建、宽松 ACL、
// Junction 重解析点与多硬链接拒绝、以及 CSPRNG 独占临时文件 mkstemp。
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

#include <FilesystemAcl.hpp>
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

  std::vector<uint8_t> sysSid(SECURITY_MAX_SID_SIZE, 0);
  DWORD sysSize = SECURITY_MAX_SID_SIZE;
  check(CreateWellKnownSid(WinLocalSystemSid, nullptr, sysSid.data(), &sysSize) != FALSE, "构造 SYSTEM SID 失败");
  std::vector<uint8_t> admSid(SECURITY_MAX_SID_SIZE, 0);
  DWORD admSize = SECURITY_MAX_SID_SIZE;
  check(CreateWellKnownSid(WinBuiltinAdministratorsSid, nullptr, admSid.data(), &admSize) != FALSE, "构造 Administrators SID 失败");

  for (WORD i = 0; i < dacl->AceCount; ++i) {
    void* raw = nullptr;
    check(GetAce(dacl, i, &raw) != FALSE && raw != nullptr, "枚举 ACE 失败");
    const auto* header = static_cast<const ACE_HEADER*>(raw);
    if (header->AceType == ACCESS_DENIED_ACE_TYPE) continue;
    check(header->AceType == ACCESS_ALLOWED_ACE_TYPE, "发现非预期 ACE 类型");
    const auto* ace = static_cast<const ACCESS_ALLOWED_ACE*>(raw);
    PSID sid = const_cast<DWORD*>(&ace->SidStart);
    check(EqualSid(sid, userSid) || EqualSid(sid, sysSid.data()) || EqualSid(sid, admSid.data()),
        "私有文件 DACL 禁止包含当前用户/SYSTEM/Administrators 以外的主体");
  }
}

void grantUsersReadAcl(const std::filesystem::path& path) {
  std::vector<uint8_t> usersSid(SECURITY_MAX_SID_SIZE, 0);
  DWORD usersSize = SECURITY_MAX_SID_SIZE;
  check(CreateWellKnownSid(WinBuiltinUsersSid, nullptr, usersSid.data(), &usersSize) != FALSE, "构造 Users SID 失败");

  EXPLICIT_ACCESSW ea{};
  ea.grfAccessPermissions = GENERIC_READ;
  ea.grfAccessMode = GRANT_ACCESS;
  ea.grfInheritance = NO_INHERITANCE;
  ea.Trustee.TrusteeForm = TRUSTEE_IS_SID;
  ea.Trustee.TrusteeType = TRUSTEE_IS_WELL_KNOWN_GROUP;
  ea.Trustee.ptstrName = reinterpret_cast<LPWSTR>(usersSid.data());

  PACL oldDacl = nullptr;
  PSECURITY_DESCRIPTOR sd = nullptr;
  check(GetNamedSecurityInfoW(path.c_str(), SE_FILE_OBJECT, DACL_SECURITY_INFORMATION,
      nullptr, nullptr, &oldDacl, nullptr, &sd) == ERROR_SUCCESS, "读取原 DACL 失败");
  LocalFreeGuard sdGuard{sd};

  PACL newDacl = nullptr;
  check(SetEntriesInAclW(1, &ea, oldDacl, &newDacl) == ERROR_SUCCESS && newDacl != nullptr, "合并宽松 ACE 失败");
  LocalFreeGuard daclGuard{newDacl};
  check(SetNamedSecurityInfoW(const_cast<LPWSTR>(path.c_str()), SE_FILE_OBJECT,
      DACL_SECURITY_INFORMATION | PROTECTED_DACL_SECURITY_INFORMATION,
      nullptr, nullptr, newDacl, nullptr) == ERROR_SUCCESS, "写入宽松 ACL 失败");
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
      std::string targetId = "filesystem-acl-test",
      std::string actions = "[\"filesystem.private_acl\",\"filesystem.write\"]")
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
    check(argc == 3, "需要传入原生测试根目录和 filesystem_acl 权限目录路径");
    AuthorityFixture fixture(argv[1], argv[2]);
    const auto ctx = fixture.ctx();
    const openfsn::ByteSpan owner(fixture.owner.data(), fixture.owner.size());
    const auto& root = fixture.rootPath;

    // 1. Protected DACL 私有文件创建、重复拒绝与 Win32 ACL 原生校验
    std::filesystem::create_directory(root / "private");
    const openfsn::String secretUri("datafile://root/private/secret.txt");
    const auto secretDisk = root / "private" / "secret.txt";
    requireOk(sdk::PrivateFile::createPrivateFile(ctx, owner, {secretUri}, toBytes("secret-payload")),
        "createPrivateFile 写入");
    check(readFileText(secretDisk) == "secret-payload", "createPrivateFile 写入内容核验失败");
    requireOk(sdk::PrivateAccess::verifyPrivateAccess(ctx, owner, {secretUri}), "verifyPrivateAccess 私有文件");
    assertStrictPrivateWin32Acl(secretDisk);
    expectError(OFSN_FILESYSTEM_ACL_ERR_ALREADY_EXISTS, "createPrivateFile 排他重复创建", [&] {
      return sdk::PrivateFile::createPrivateFile(ctx, owner, {secretUri}, toBytes("dup"));
    });

    // 2. 宽松 ACL 拒绝校验
    const auto openAclDisk = root / "open_acl.txt";
    {
      std::ofstream out(openAclDisk, std::ios::binary);
      out << "exposed";
    }
    grantUsersReadAcl(openAclDisk);
    expectError(OFSN_FILESYSTEM_ACL_ERR_PRIVATE_ACCESS_DENIED, "verifyPrivateAccess 拒绝宽松 ACL", [&] {
      return sdk::PrivateAccess::verifyPrivateAccess(ctx, owner, {"datafile://root/open_acl.txt"});
    });

    // 3. 重解析点 / Junction（叶子与祖先目录）拒绝校验
    std::filesystem::create_directory(root / "real_dir");
    {
      std::ofstream out(root / "real_dir" / "inside.txt", std::ios::binary);
      out << "inside";
    }
    createDirectoryJunction(root / "junc_dir", root / "real_dir");
    expectError(OFSN_FILESYSTEM_ACL_ERR_PRIVATE_ACCESS_DENIED, "verifyPrivateAccess 拒绝 Junction 路径", [&] {
      return sdk::PrivateAccess::verifyPrivateAccess(ctx, owner, {"datafile://root/junc_dir"});
    });
    expectError(OFSN_FILESYSTEM_ACL_ERR_PRIVATE_ACCESS_DENIED, "verifyPrivateAccess 拒绝祖先 Junction 路径", [&] {
      return sdk::PrivateAccess::verifyPrivateAccess(ctx, owner, {"datafile://root/junc_dir/inside.txt"});
    });

#ifdef _WIN32
    // 4. 多硬链接文件拒绝校验
    const auto hardLinkTarget = root / "private" / "secret_link.txt";
    check(CreateHardLinkW(hardLinkTarget.c_str(), secretDisk.c_str(), nullptr) != FALSE, "创建硬链接测试夹具失败");
    expectError(OFSN_FILESYSTEM_ACL_ERR_PRIVATE_ACCESS_DENIED, "verifyPrivateAccess 拒绝多硬链接文件", [&] {
      return sdk::PrivateAccess::verifyPrivateAccess(ctx, owner, {secretUri});
    });
#endif

    // 5. CSPRNG 独占临时文件 mkstemp 与 Protected DACL 核验
    const auto tmpRes = requireOk(sdk::TempFile::mkstemp(ctx, owner, {"datafile://root/private/tmp-XXXXXX"}),
        "TempFile::mkstemp");
    const std::string tmpUriStr(tmpRes.uri.data(), tmpRes.uri.size());
    check(tmpUriStr.rfind("datafile://root/private/tmp-", 0) == 0, "mkstemp 返回 URI 前缀不匹配");
    requireOk(sdk::PrivateAccess::verifyPrivateAccess(ctx, owner, {tmpRes.uri}), "verifyPrivateAccess mkstemp");
    const std::string tmpLeaf = tmpUriStr.substr(std::string("datafile://root/private/").size());
    assertStrictPrivateWin32Acl(root / "private" / tmpLeaf);

    std::printf("Windows Native filesystem_acl 全链路实测通过\n");
    return 0;
  } catch (const std::exception& ex) {
    std::fprintf(stderr, "filesystem_acl_windows_suite 失败：%s\n", ex.what());
    return 1;
  }
}
