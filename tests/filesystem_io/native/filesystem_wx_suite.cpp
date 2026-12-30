// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2b-filesystem-split-no-ext
// Windows 原生 filesystem_io syncOpen("wx") 全链路实测：经正式 C ABI 与受管权限策略核验排他创建与已存在拒绝。
#ifdef _WIN32
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#endif

#include <ofsn_filesystem_io.h>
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

namespace {
using Token = std::array<uint8_t, 32>;

void check(bool condition, const char* message) {
  if (!condition) throw std::runtime_error(message);
}

void checkStatus(ofsn_status_t actual, ofsn_status_t expected, const char* message) {
  if (actual != expected) {
    std::fprintf(stderr, "%s: actual=%d (%s) expected=%d (%s)\n",
        message, actual, ofsn_status_name_get(actual), expected, ofsn_status_name_get(expected));
    throw std::runtime_error(message);
  }
}

const uint8_t* bytes(const std::string& text) {
  return reinterpret_cast<const uint8_t*>(text.data());
}

std::string readFileText(const std::filesystem::path& path) {
  std::ifstream input(path, std::ios::binary);
  check(input.is_open(), "读取文件失败");
  return std::string(std::istreambuf_iterator<char>(input), std::istreambuf_iterator<char>());
}

std::string jsonField(const std::string& json, const std::string& name) {
  const auto prefix = '"' + name + "\":\"";
  const auto begin = json.find(prefix);
  check(begin != std::string::npos, "JSON 缺少所需字段");
  const auto offset = begin + prefix.size();
  const auto end = json.find('"', offset);
  check(end != std::string::npos, "JSON 字段未闭合");
  return json.substr(offset, end - offset);
}
}  // namespace

int main(int argc, char** argv) {
  Token authority{};
  try {
    check(argc == 3, "需要传入原生测试根目录和 filesystem_io 权限目录路径");
    const std::filesystem::path root(argv[1]);
    std::filesystem::create_directories(root);
    const std::string compatId = jsonField(readFileText(argv[2]), "compatibilityId");

    const std::string config = "{\"schemaVersion\":\"1\",\"targetId\":\"filesystem-wx-test\",\"limits\":{\"managedBytesPerRuntime\":\"16777216\"},\"providerId\":\"windows-native-file-v1\",\"roots\":[{\"rootId\":\"root\",\"resourceDomain\":\"filesystem\",\"uriRoot\":\"datafile://root\",\"nativePath\":\""
        + root.generic_string() + "\"}],\"initialization\":{\"mode\":\"new_volatile_epoch\"}}";
    uint64_t length = 0;
    checkStatus(ofsn_trusted_application_authority_create_v1(bytes(config), config.size(), authority.data(), 32, &length),
        OFSN_OK, "创建 authority");

    std::array<uint8_t, 4096> output{};
    checkStatus(ofsn_policy_query_v1(authority.data(), 32, output.data(), output.size(), &length), OFSN_OK, "查询纪元");
    const std::string query(reinterpret_cast<const char*>(output.data()), static_cast<size_t>(length));
    const std::string epoch = jsonField(query, "policyEpoch");
    const std::string manager = jsonField(query, "managerEpoch");

    const auto nowMs = static_cast<uint64_t>(
        std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::system_clock::now().time_since_epoch()).count());
    const std::string expiry = std::to_string(nowMs + 300000ULL);
    const std::string principal = "\"issuer\":\"issuer\",\"audience\":\"audience\",\"applicationId\":\"app\",\"subjectId\":\"subject\",\"tenantId\":null";
    const std::string fullActions = "[\"filesystem.close\",\"filesystem.read\",\"filesystem.stat\",\"filesystem.write\"]";
    const std::string readOnlyActions = "[\"filesystem.read\",\"filesystem.stat\"]";
    const std::string groupId = "33333333-3333-3333-3333-333333333333";
    const std::string snapshot = "{\"schemaVersion\":\"1\",\"targetId\":\"filesystem-wx-test\",\"policyEpoch\":\""
        + epoch + "\",\"revision\":\"2\",\"catalog\":{\"schemaVersion\":\"1\",\"compatibilityId\":\"" + compatId
        + "\"},\"groups\":[{\"id\":\"" + groupId + "\",\"revision\":\"1\",\"displayName\":\"WX测试\",\"description\":\"\",\"actions\":"
        + fullActions + "}],\"bindings\":[{\"id\":\"44444444-4444-4444-4444-444444444444\",\"revision\":\"1\",\"principal\":{"
        + principal + ",\"session\":{\"mode\":\"exact\",\"sessionId\":\"session\"}},\"groupId\":\"" + groupId
        + "\",\"resource\":{\"kind\":\"filesystem\",\"resourceDomain\":\"filesystem\",\"rootId\":\"root\",\"uri\":\"datafile://root\",\"scopeKind\":\"subtree\"},\"effect\":\"allow\",\"validUntilMs\":\""
        + expiry + "\"}],\"retiredIds\":{\"groups\":[],\"bindings\":[]}}";
    const std::string publication = "{\"schemaVersion\":\"1\",\"targetId\":\"filesystem-wx-test\",\"policyEpoch\":\""
        + epoch + "\",\"managerEpoch\":\"" + manager + "\",\"candidateId\":\"66666666-6666-6666-6666-666666666666\",\"operationId\":\""
        + manager + ":1\",\"operationSequence\":\"1\",\"expectedRevision\":\"1\",\"snapshot\":" + snapshot + "}";
    checkStatus(ofsn_policy_publish_v1(authority.data(), 32, bytes(publication), publication.size(), output.data(), output.size(), &length),
        OFSN_OK, "发布策略");

    Token owner{}, grant{};
    const std::string identity = "{\"schemaVersion\":\"1\",\"principal\":{" + principal
        + ",\"sessionId\":\"session\",\"authenticatedAtMs\":\"" + std::to_string(nowMs - 100ULL)
        + "\",\"validUntilMs\":\"" + expiry + "\"},\"resourceDomain\":\"filesystem\",\"maximumContexts\":\"8\"}";
    checkStatus(ofsn_resource_owner_create_managed_v1(authority.data(), 32, bytes(identity), identity.size(), owner.data(), 32, &length),
        OFSN_OK, "创建 owner");

    uint64_t generation = 0;
    checkStatus(ofsn_grant_issue_v1(authority.data(), 32, owner.data(), 32, "datafile://root", 15,
        OFSN_GRANT_SCOPE_SUBTREE, bytes(fullActions), fullActions.size(), nowMs + 60000ULL,
        grant.data(), 32, &length, &generation), OFSN_OK, "签发读写 grant");
    ofsn_context_t* rwCtx = nullptr;
    checkStatus(ofsn_verified_context_bind_v1(authority.data(), 32, owner.data(), 32, grant.data(), 32, generation, &rwCtx),
        OFSN_OK, "绑定读写 context");

    const std::string wxReq = "{\"mode\":\"wx\",\"uri\":\"datafile://root/exclusive.txt\"}";
    std::array<uint8_t, 256> companion{};
    uint64_t companionLen = 0;
    ofsn_file_t* file = nullptr;
    checkStatus(ofsn_file_sync_open(rwCtx, owner.data(), 32, bytes(wxReq), wxReq.size(),
        companion.data(), companion.size(), &companionLen, &file),
        OFSN_OK, "wx 首次排他创建必须成功");
    const std::string payload = "exclusive-wx-data";
    const std::string nullPos = "null";
    uint64_t written = 0;
    checkStatus(ofsn_file_handle_write(rwCtx, owner.data(), 32, file, companion.data(), companionLen,
        bytes(payload), payload.size(), 0, payload.size(), payload.size(),
        bytes(nullPos), nullPos.size(), &written),
        OFSN_OK, "wx 句柄写入");
    checkStatus(written == payload.size() ? OFSN_OK : OFSN_ERR_INVALID_ARG, OFSN_OK, "wx 写入字节数核验");
    checkStatus(ofsn_file_handle_close(rwCtx, owner.data(), 32, file, companion.data(), companionLen),
        OFSN_OK, "wx 关闭句柄");

    ofsn_file_t* dupFile = nullptr;
    std::array<uint8_t, 256> dupCompanion{};
    uint64_t dupCompanionLen = 0;
    checkStatus(ofsn_file_sync_open(rwCtx, owner.data(), 32, bytes(wxReq), wxReq.size(),
        dupCompanion.data(), dupCompanion.size(), &dupCompanionLen, &dupFile),
        OFSN_FILESYSTEM_IO_ERR_OPEN_ALREADY_EXISTS, "wx 对已存在文件必须返回 OPEN_ALREADY_EXISTS");
    check(dupFile == nullptr, "wx 拒绝时不得返回句柄");
    check(readFileText(root / "exclusive.txt") == payload, "wx 失败后原文件内容不得被截断或改写");

    // 缺少 filesystem.write 权限时 wx 必须被零信任策略拒绝
    Token roGrant{};
    uint64_t roGen = 0;
    checkStatus(ofsn_grant_issue_v1(authority.data(), 32, owner.data(), 32, "datafile://root", 15,
        OFSN_GRANT_SCOPE_SUBTREE, bytes(readOnlyActions), readOnlyActions.size(), nowMs + 60000ULL,
        roGrant.data(), 32, &length, &roGen), OFSN_OK, "签发只读 grant");
    ofsn_context_t* roCtx = nullptr;
    checkStatus(ofsn_verified_context_bind_v1(authority.data(), 32, owner.data(), 32, roGrant.data(), 32, roGen, &roCtx),
        OFSN_OK, "绑定只读 context");
    const std::string wxNewReq = "{\"mode\":\"wx\",\"uri\":\"datafile://root/denied.txt\"}";
    ofsn_file_t* deniedFile = nullptr;
    std::array<uint8_t, 256> deniedCompanion{};
    uint64_t deniedCompanionLen = 0;
    checkStatus(ofsn_file_sync_open(roCtx, owner.data(), 32, bytes(wxNewReq), wxNewReq.size(),
        deniedCompanion.data(), deniedCompanion.size(), &deniedCompanionLen, &deniedFile),
        OFSN_ERR_PERMISSION_DENIED, "缺少 filesystem.write 时 wx 必须被拒绝");

    (void)ofsn_host_authority_shutdown_v1(authority.data(), 32);
    std::printf("Windows Native filesystem_io syncOpen(wx) 排他新建实测通过\n");
    return 0;
  } catch (const std::exception& ex) {
    if (authority[0] || authority[1]) (void)ofsn_host_authority_shutdown_v1(authority.data(), 32);
    std::fprintf(stderr, "filesystem_wx_suite 失败：%s\n", ex.what());
    return 1;
  }
}
