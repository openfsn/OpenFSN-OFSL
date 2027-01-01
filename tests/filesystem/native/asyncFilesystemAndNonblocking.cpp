// @aiep ofsl-batch4d-async-io-nonblocking-dual-route
// Batch 4D 综合 Native 验收夹具：
// 1. 经 asyncNonblockingHttpFixture.hpp 验证通用 @ofsl.async 真正 PENDING 并发与 A1' HTTP 0039 合同；
// 2. 验证方案 B filesystem Managed R1 + Legacy URI 异步读写双路由（PAL 安全打开 + uv_fs_read/write/close）、
//    重解析点/Junction 逃逸拒绝、超容量 requestedLength EOF 短读、目录 length=0 拒绝与 appfile 只读拒绝。
#if defined(_WIN32)
#define NOMINMAX
#define WIN32_LEAN_AND_MEAN
#include <winsock2.h>
#include <ws2tcpip.h>
#include <windows.h>
#else
#include <arpa/inet.h>
#include <netinet/in.h>
#include <sys/socket.h>
#include <unistd.h>
#endif

#include <FilesystemIo.hpp>
#include <ofsn_filesystem_io.h>
#include <ofsn_policy.h>

#include "asyncNonblockingHttpFixture.hpp"

#include <array>
#include <chrono>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <filesystem>
#include <fstream>
#include <stdexcept>
#include <string>
#include <vector>

#if __has_include(<Config.hpp>)
#include <Config.hpp>
#define OFSL_CONFIG_NATIVE_FILE_CONSUMER_AVAILABLE 1
#endif

#if defined(OFSL_CONFIG_NATIVE_FILE_CONSUMER_AVAILABLE)
namespace ofsl_config_native_consumer {
void runAllowedReadAndReplacementCases(
    const openfsn::OfslContext& filesystemContext,
    const std::array<std::uint8_t, 32>& owner,
    openfsn::config::Config& config,
    const std::filesystem::path& managedRoot);
void runDeniedReadCase(
    const openfsn::OfslContext& filesystemContext,
    const std::array<std::uint8_t, 32>& owner,
    openfsn::config::Config& config);
}  // namespace ofsl_config_native_consumer
#endif

namespace {
using namespace batch4d_fixture;
using Token = std::array<std::uint8_t, 32>;
namespace sdk = openfsn::filesystem_io;

#if defined(OFSL_CONFIG_NATIVE_FILE_CONSUMER_AVAILABLE)
namespace configConsumer = ofsl_config_native_consumer;
#endif

std::string jsonField(const std::string& json, const std::string& name) {
  const auto prefix = '"' + name + "\":\"";
  const auto begin = json.find(prefix);
  check(begin != std::string::npos, "JSON 缺少字段：" + name);
  const auto offset = begin + prefix.size();
  const auto end = json.find('"', offset);
  check(end != std::string::npos, "JSON 字段未终止：" + name);
  return json.substr(offset, end - offset);
}

// 在给定沙箱根下创建指向外部目录的重解析点（Windows Junction / Linux symlink），用于验证逃逸拒绝。
void createEscapeLink(const std::filesystem::path& linkPath, const std::filesystem::path& targetDir) {
#if defined(_WIN32)
  const std::string cmd = "cmd /c mklink /J \"" + linkPath.string() + "\" \"" + targetDir.string() + "\" >nul 2>&1";
  const int rc = std::system(cmd.c_str());
  check(rc == 0, "创建 Windows Junction 测试夹具失败：" + linkPath.string());
#else
  std::filesystem::create_directory_symlink(targetDir, linkPath);
#endif
}

void runFilesystemAsyncDualRouteTests(const std::string& managedRootDir,
                                      const std::string& legacyRootDir,
                                      const std::string& compatibilityId) {
  const std::filesystem::path managedPath(managedRootDir);
  const std::filesystem::path legacyPath(legacyRootDir);
  const std::filesystem::path outsideDir = managedPath.parent_path() / "outside-secret-dir";
  std::filesystem::create_directories(managedPath);
  std::filesystem::create_directories(legacyPath);
  std::filesystem::create_directories(outsideDir);
  {
    std::ofstream secret(outsideDir / "secret.txt", std::ios::binary);
    secret << "TOP-SECRET-OUTSIDE";
  }

  // 在 Managed R1 根与 Legacy 受控根内各自埋入指向外部目录的 Junction / symlink。
  const std::filesystem::path managedEscapeLink = managedPath / "escape_link";
  const std::filesystem::path legacyEscapeLink = legacyPath / "escape_link";
  createEscapeLink(managedEscapeLink, outsideDir);
  createEscapeLink(legacyEscapeLink, outsideDir);

  // ---------------- Part A：Managed R1 路由（C ABI + C++ SDK） ----------------
  Token authority{};
#ifdef _WIN32
  constexpr auto providerId = "windows-native-file-v1";
#elif defined(__linux__) && !defined(__ANDROID__) && !defined(__EMSCRIPTEN__)
  constexpr auto providerId = "linux-native-file-v1";
#else
  constexpr auto providerId = "unsupported";
#endif
  const std::string rootGeneric = managedPath.generic_string();
  const std::string config = "{\"schemaVersion\":\"1\",\"targetId\":\"batch4d-async-fs\",\"limits\":{},\"providerId\":\""
      + std::string(providerId)
      + "\",\"roots\":[{\"rootId\":\"root\",\"resourceDomain\":\"filesystem\",\"uriRoot\":\"datafile://root\",\"nativePath\":\""
      + rootGeneric + "\"}],\"initialization\":{\"mode\":\"new_volatile_epoch\"}}";
  std::uint64_t length = 0;
  check(ofsn_trusted_application_authority_create_v1(asBytes(config), config.size(), authority.data(), 32, &length) == OFSN_OK,
        "authority 创建失败");
  std::array<std::uint8_t, 4096> output{};
  check(ofsn_policy_query_v1(authority.data(), 32, output.data(), output.size(), &length) == OFSN_OK, "policy query 失败");
  const std::string query(reinterpret_cast<char*>(output.data()), static_cast<std::size_t>(length));
  const auto epoch = jsonField(query, "policyEpoch");
  const auto manager = jsonField(query, "managerEpoch");
  const auto now = static_cast<std::uint64_t>(
      std::chrono::duration_cast<std::chrono::milliseconds>(
          std::chrono::system_clock::now().time_since_epoch()).count());
  const std::string expiry = std::to_string(now + 300000);
  const std::string principal =
      "\"issuer\":\"issuer\",\"audience\":\"audience\",\"applicationId\":\"app\",\"subjectId\":\"subject\",\"tenantId\":null";
  const std::string actions = "[\"filesystem.close\",\"filesystem.read\",\"filesystem.stat\",\"filesystem.write\"]";
  const std::string group = "33333333-3333-3333-3333-333333333333";
  const std::string snapshot = "{\"schemaVersion\":\"1\",\"targetId\":\"batch4d-async-fs\",\"policyEpoch\":\""
      + epoch + "\",\"revision\":\"2\",\"catalog\":{\"schemaVersion\":\"1\",\"compatibilityId\":\""
      + compatibilityId + "\"},\"groups\":[{\"id\":\"" + group
      + "\",\"revision\":\"1\",\"displayName\":\"Batch4D\",\"description\":\"\",\"actions\":" + actions
      + "}],\"bindings\":[{\"id\":\"44444444-4444-4444-4444-444444444444\",\"revision\":\"1\",\"principal\":{"
      + principal + ",\"session\":{\"mode\":\"exact\",\"sessionId\":\"session\"}},\"groupId\":\"" + group
      + "\",\"resource\":{\"kind\":\"filesystem\",\"resourceDomain\":\"filesystem\",\"rootId\":\"root\",\"uri\":\"datafile://root\",\"scopeKind\":\"subtree\"},\"effect\":\"allow\",\"validUntilMs\":\""
      + expiry + "\"}],\"retiredIds\":{\"groups\":[],\"bindings\":[]}}";
  const std::string publication = "{\"schemaVersion\":\"1\",\"targetId\":\"batch4d-async-fs\",\"policyEpoch\":\""
      + epoch + "\",\"managerEpoch\":\"" + manager
      + "\",\"candidateId\":\"66666666-6666-6666-6666-666666666666\",\"operationId\":\"" + manager
      + ":1\",\"operationSequence\":\"1\",\"expectedRevision\":\"1\",\"snapshot\":" + snapshot + '}';
  check(ofsn_policy_publish_v1(authority.data(), 32, asBytes(publication), publication.size(),
                               output.data(), output.size(), &length) == OFSN_OK, "policy publish 失败");
  Token owner{}, grant{};
  const std::string identity = "{\"schemaVersion\":\"1\",\"principal\":{" + principal
      + ",\"sessionId\":\"session\",\"authenticatedAtMs\":\"" + std::to_string(now - 100)
      + "\",\"validUntilMs\":\"" + expiry + "\"},\"resourceDomain\":\"filesystem\",\"maximumContexts\":\"8\"}";
  check(ofsn_resource_owner_create_managed_v1(authority.data(), 32, asBytes(identity), identity.size(),
                                              owner.data(), 32, &length) == OFSN_OK, "owner 创建失败");
  std::uint64_t generation = 0;
  check(ofsn_grant_issue_v1(authority.data(), 32, owner.data(), 32, "datafile://root", 15,
                            OFSN_GRANT_SCOPE_SUBTREE, asBytes(actions), actions.size(),
                            now + 60000, grant.data(), 32, &length, &generation) == OFSN_OK, "grant 签发失败");
  ofsn_context_t* managedContext = nullptr;
  check(ofsn_verified_context_bind_v1(authority.data(), 32, owner.data(), 32, grant.data(), 32,
                                      generation, &managedContext) == OFSN_OK && managedContext != nullptr,
        "verified context 绑定失败");

  {
    auto requireSdkOk = [](auto&& res, const char* label) {
      check(res.ok(), std::string(label) + " 失败 code=" + std::to_string(res.code()));
      return std::move(res.value());
    };
    const openfsn::OfslContext wrapped(managedContext);
    const openfsn::ByteSpan ownerSpan(owner.data(), owner.size());
#if defined(OFSL_CONFIG_NATIVE_FILE_CONSUMER_AVAILABLE)
    auto fileBackedConfig = requireSdkOk(openfsn::config::Config::create(), "Config::create");
    configConsumer::runAllowedReadAndReplacementCases(
        wrapped, owner, fileBackedConfig, managedPath);
#endif

    // 1) 偏移读写 + truncate=false + 定长读 + EOF 短读（含 requestedLength=2 MiB > 1 MiB 内部缓冲）+ 越界零字节
    const openfsn::Bytes initial{'0', '1', '2', '3', '4', '5', '6', '7', '8', '9'};
    check(requireSdkOk(sdk::File::writeAsync(wrapped, ownerSpan, {"datafile://root/offset.bin", 0, true}, initial), "Managed 初始写") == 10, "Managed 初始写失败");
    const openfsn::Bytes patch{'A', 'B', 'C'};
    check(requireSdkOk(sdk::File::writeAsync(wrapped, ownerSpan, {"datafile://root/offset.bin", 4, false}, patch), "Managed 偏移覆写") == 3, "Managed 偏移覆写失败");
    const auto full = requireSdkOk(sdk::File::readAsync(wrapped, ownerSpan, {"datafile://root/offset.bin", 0, openfsn::nullopt}), "Managed 全读");
    check(full == openfsn::Bytes({'0', '1', '2', '3', 'A', 'B', 'C', '7', '8', '9'}), "Managed 偏移覆写内容不符");
    check(requireSdkOk(sdk::File::readAsync(wrapped, ownerSpan, {"datafile://root/offset.bin", 2, openfsn::Optional<uint64_t>(5U)}), "Managed 定长读")
          == openfsn::Bytes({'2', '3', 'A', 'B', 'C'}), "Managed 定长读不符");
    check(requireSdkOk(sdk::File::readAsync(wrapped, ownerSpan, {"datafile://root/offset.bin", 7, openfsn::Optional<uint64_t>(100U)}), "Managed EOF 短读")
          == openfsn::Bytes({'7', '8', '9'}), "Managed EOF 短读不符");
    // 请求 2 MiB（> 1 MiB 输出缓冲）读取 10 字节文件必须返回 10 字节 EOF 短读，不得误报 RESOURCE_EXHAUSTED。
    check(requireSdkOk(sdk::File::readAsync(wrapped, ownerSpan, {"datafile://root/offset.bin", 0, openfsn::Optional<uint64_t>(2ULL * 1024ULL * 1024ULL)}), "Managed 超缓冲 EOF")
          == full, "Managed 超缓冲 length 对小文件必须完成 EOF 短读");
    check(requireSdkOk(sdk::File::readAsync(wrapped, ownerSpan, {"datafile://root/offset.bin", 1000, openfsn::Optional<uint64_t>(10U)}), "Managed 越界读").empty(), "Managed 越界读必须为空");

    // 2) 大块数据（260 KiB）+ 6 路并发异步 C ABI 读写（验证释放全局仲裁锁后并发执行正常）
    constexpr std::size_t kBigBytes = 260U * 1024U + 37U;
    std::vector<std::uint8_t> bigPayload(kBigBytes);
    for (std::size_t i = 0; i < kBigBytes; ++i) bigPayload[i] = static_cast<std::uint8_t>((i * 131U + 17U) & 0xffU);
    constexpr int kParallel = 6;
    std::array<ofsn_file_async_write_operation_t*, kParallel> writeOps{};
    for (int i = 0; i < kParallel; ++i) {
      const std::string reqJson = "{\"offset\":\"0\",\"truncate\":true,\"uri\":\"datafile://root/big_" + std::to_string(i) + ".bin\"}";
      check(ofsn_file_async_write(managedContext, owner.data(), owner.size(),
                                  asBytes(reqJson), reqJson.size(),
                                  bigPayload.data(), bigPayload.size(), &writeOps[i]) == OFSN_OK, "并发写 start 失败");
    }
    for (int i = 0; i < kParallel; ++i) {
      ofsn_filesystem_operation_state_t st = OFSN_FILESYSTEM_OPERATION_PENDING;
      check(pollUntilTerminal(writeOps[i], ofsn_file_async_write_operation_poll,
                              OFSN_FILESYSTEM_OPERATION_PENDING, &st) == OFSN_OK
            && st == OFSN_FILESYSTEM_OPERATION_READY, "并发大块 write 未就绪");
      std::uint64_t count = 0;
      check(ofsn_file_async_write_operation_take_scalar(writeOps[i], &count) == OFSN_OK && count == kBigBytes, "并发写字节数不符");
      check(ofsn_file_async_write_operation_destroy(writeOps[i]) == OFSN_OK, "并发写 destroy 失败");
    }
    std::array<ofsn_file_async_read_operation_t*, kParallel> readOps{};
    for (int i = 0; i < kParallel; ++i) {
      const std::string reqJson = "{\"length\":null,\"offset\":\"0\",\"uri\":\"datafile://root/big_" + std::to_string(i) + ".bin\"}";
      check(ofsn_file_async_read(managedContext, owner.data(), owner.size(),
                                 asBytes(reqJson), reqJson.size(), &readOps[i]) == OFSN_OK, "并发读 start 失败");
    }
    for (int i = 0; i < kParallel; ++i) {
      ofsn_filesystem_operation_state_t st = OFSN_FILESYSTEM_OPERATION_PENDING;
      check(pollUntilTerminal(readOps[i], ofsn_file_async_read_operation_poll,
                              OFSN_FILESYSTEM_OPERATION_PENDING, &st) == OFSN_OK
            && st == OFSN_FILESYSTEM_OPERATION_READY, "并发大块 read 未就绪");
      std::uint64_t outLen = 0;
      check(ofsn_file_async_read_operation_take_bytes(readOps[i], nullptr, 0, &outLen) == OFSN_OK && outLen == kBigBytes, "并发读长度不符");
      std::vector<std::uint8_t> readBack(static_cast<std::size_t>(outLen));
      check(ofsn_file_async_read_operation_take_bytes(readOps[i], readBack.data(), readBack.size(), &outLen) == OFSN_OK, "并发读拷贝失败");
      check(readBack == bigPayload, "并发大块 read 内容校验失败");
      check(ofsn_file_async_read_operation_destroy(readOps[i]) == OFSN_OK, "并发读 destroy 失败");
    }

    // 3) 负例：缺失文件、目录（含 length=0）拒绝、重解析点/Junction 读写逃逸拒绝、撤权拒绝
    auto expectFsError = [](ofsn_status_t expected, auto action, const char* label) {
      const auto res = action();
      check(!res.ok(), std::string(label) + " 未返回预期错误");
      check(res.code() == expected, std::string(label) + " 错误码预期=" + std::to_string(expected)
            + " 实际=" + std::to_string(res.code()));
    };
    expectFsError(OFSN_FILESYSTEM_IO_ERR_OPEN_NOT_FOUND, [&] {
      return sdk::File::readAsync(wrapped, ownerSpan, {"datafile://root/nonexistent.bin", 0, openfsn::nullopt});
    }, "Managed 缺失文件");

    std::filesystem::create_directory(managedPath / "subdir");
    expectFsError(OFSN_FILESYSTEM_IO_ERR_READ_IS_DIRECTORY, [&] {
      return sdk::File::readAsync(wrapped, ownerSpan, {"datafile://root/subdir", 0, openfsn::nullopt});
    }, "Managed 目录读拒绝");
    expectFsError(OFSN_FILESYSTEM_IO_ERR_READ_IS_DIRECTORY, [&] {
      return sdk::File::readAsync(wrapped, ownerSpan, {"datafile://root/subdir", 0, openfsn::Optional<uint64_t>(0U)});
    }, "Managed 目录 length=0 读拒绝");
    expectFsError(OFSN_ERR_PERMISSION_DENIED, [&] {
      return sdk::File::readAsync(wrapped, ownerSpan, {"datafile://root/escape_link/secret.txt", 0, openfsn::nullopt});
    }, "Managed Junction/symlink 读逃逸拒绝");
    expectFsError(OFSN_ERR_PERMISSION_DENIED, [&] {
      const openfsn::Bytes evil{'x'};
      return sdk::File::writeAsync(wrapped, ownerSpan, {"datafile://root/escape_link/pwn.txt", 0, true}, evil);
    }, "Managed Junction/symlink 写逃逸拒绝");

    std::uint64_t revokedGen = 0;
    check(ofsn_grant_revoke_v1(authority.data(), 32, grant.data(), 32, generation, &revokedGen) == OFSN_OK, "撤权失败");
    expectFsError(OFSN_ERR_PERMISSION_DENIED, [&] {
      return sdk::File::readAsync(wrapped, ownerSpan, {"datafile://root/offset.bin", 0, openfsn::nullopt});
    }, "Managed 撤权后拒绝");
#if defined(OFSL_CONFIG_NATIVE_FILE_CONSUMER_AVAILABLE)
    configConsumer::runDeniedReadCase(wrapped, owner, fileBackedConfig);
    std::printf("[PASS] CONFIG-FILESYSTEM-MANAGED-READ-ALLOW-DENY-PARSE-BUDGET-ATOMIC\n");
#endif

    std::printf("[PASS] FILESYSTEM-MANAGED-R1-ASYNC-DUAL-OFFSET-BIG-CONCURRENT-REPARSE-ERRORS\n");
  }

  check(ofsn_verified_context_destroy_v1(owner.data(), 32, &managedContext) == OFSN_OK, "context 清理失败");
  check(ofsn_resource_owner_shutdown_v1(owner.data(), 32) == OFSN_OK, "owner 清理失败");
  check(ofsn_host_authority_shutdown_v1(authority.data(), 32) == OFSN_OK, "authority 清理失败");

  // ---------------- Part B：Legacy URI 路由（osfile://provider-smoke PAL 安全打开 + datafile 内存） ----------------
  {
    auto requireSdkOk = [](auto&& res, const char* label) {
      check(res.ok(), std::string(label) + " 失败 code=" + std::to_string(res.code()));
      return std::move(res.value());
    };
    auto* legacyAllowed = makeLegacyContextForModule(
        "ofsl_filesystem.dll",
        "[\"filesystem.grant_valid\",\"filesystem.read\",\"filesystem.write\","
        "\"filesystem.scheme.datafile\",\"filesystem.scheme.appfile\",\"filesystem.scheme.osfile\","
        "\"filesystem.grant.datafile.read:datafile://app/private\","
        "\"filesystem.grant.datafile.write:datafile://app/private\","
        "\"filesystem.grant.appfile.write:appfile://app/readonly\","
        "\"filesystem.grant.osfile.read:osfile://provider-smoke;revoked=0;expiresAtMs=4102444800000\","
        "\"filesystem.grant.osfile.write:osfile://provider-smoke;revoked=0;expiresAtMs=4102444800000\"]",
        nullptr);
    auto* legacyDenied = makeLegacyContextForModule("ofsl_filesystem.dll", "[\"filesystem.grant_valid\"]", nullptr);
    const openfsn::OfslContext wrappedAllowed(legacyAllowed);
    const openfsn::OfslContext wrappedDenied(legacyDenied);

    const openfsn::String osUri("osfile://provider-smoke/data/legacy.bin");
    const openfsn::Bytes init{'H', 'e', 'l', 'l', 'o', '_', 'W', 'o', 'r', 'l', 'd'};
    check(requireSdkOk(sdk::File::writeAllAsync(wrappedAllowed, {osUri, 0, true}, init), "Legacy osfile 写入") == init.size(), "Legacy osfile 写入失败");
    const openfsn::Bytes patch{'O', 'F', 'S', 'L', '!'};
    check(requireSdkOk(sdk::File::writeAllAsync(wrappedAllowed, {osUri, 6, false}, patch), "Legacy osfile 偏移写") == patch.size(), "Legacy osfile 偏移写失败");
    const auto full = requireSdkOk(sdk::File::readAllAsync(wrappedAllowed, {osUri, 0, openfsn::nullopt}), "Legacy osfile 全读");
    check(std::string(full.begin(), full.end()) == "Hello_OFSL!", "Legacy osfile 全读不符");
    const auto shortRead = requireSdkOk(sdk::File::readAllAsync(wrappedAllowed, {osUri, 8, openfsn::Optional<uint64_t>(50U)}), "Legacy osfile 短读");
    check(std::string(shortRead.begin(), shortRead.end()) == "SL!", "Legacy osfile EOF 短读不符");
    check(requireSdkOk(sdk::File::readAllAsync(wrappedAllowed, {osUri, 0, openfsn::Optional<uint64_t>(2ULL * 1024ULL * 1024ULL)}), "Legacy osfile 超缓冲 EOF") == full,
          "Legacy osfile 超缓冲 length 必须完成 EOF 短读");
    check(requireSdkOk(sdk::File::readAllAsync(wrappedAllowed, {osUri, 999, openfsn::Optional<uint64_t>(10U)}), "Legacy osfile 越界读").empty(), "Legacy osfile 越界读必须为空");

    // osfile 大块（260 KiB）
    openfsn::Bytes big;
    big.resize(260U * 1024U + 19U);
    for (std::size_t i = 0; i < big.size(); ++i) big[i] = static_cast<std::uint8_t>((i * 73U + 5U) & 0xffU);
    const openfsn::String osBigUri("osfile://provider-smoke/data/big.bin");
    check(requireSdkOk(sdk::File::writeAllAsync(wrappedAllowed, {osBigUri, 0, true}, big), "Legacy osfile 大块写") == big.size(), "Legacy osfile 大块写失败");
    check(requireSdkOk(sdk::File::readAllAsync(wrappedAllowed, {osBigUri, 0, openfsn::nullopt}), "Legacy osfile 大块读") == big, "Legacy osfile 大块读不符");

    // Legacy osfile Junction/symlink 中间目录逃逸必须被 PAL 句柄链拦截返回 PERMISSION_DENIED
    auto expectLegacyCode = [](ofsn_status_t expected, auto action, const char* label) {
      const auto res = action();
      check(!res.ok(), std::string(label) + " 未返回预期错误");
      check(res.code() == expected, std::string(label) + " 预期=" + std::to_string(expected)
            + " 实际=" + std::to_string(res.code()));
    };
    expectLegacyCode(OFSN_ERR_PERMISSION_DENIED, [&] {
      return sdk::File::readAllAsync(wrappedAllowed, {"osfile://provider-smoke/escape_link/secret.txt", 0, openfsn::nullopt});
    }, "Legacy osfile Junction/symlink 读逃逸拒绝");
    expectLegacyCode(OFSN_ERR_PERMISSION_DENIED, [&] {
      const openfsn::Bytes evil{'x'};
      return sdk::File::writeAllAsync(wrappedAllowed, {"osfile://provider-smoke/escape_link/pwn.txt", 0, true}, evil);
    }, "Legacy osfile Junction/symlink 写逃逸拒绝");
    expectLegacyCode(OFSN_ERR_PERMISSION_DENIED, [&] {
      const openfsn::Bytes data{'r'};
      return sdk::File::writeAllAsync(wrappedAllowed, {"appfile://app/readonly/test.txt", 0, true}, data);
    }, "Legacy appfile 只读 scheme 写入拒绝");

    // 内存 URI datafile://app/private 偏移读写 + 超缓冲 EOF 短读 + 缺文件 + 权限拒绝
    const openfsn::String memUri("datafile://app/private/mem-async.bin");
    const openfsn::Bytes memInit{'a', 'b', 'c', 'd', 'e'};
    const openfsn::Bytes memPatch{'X', 'Y'};
    check(requireSdkOk(sdk::File::writeAllAsync(wrappedAllowed, {memUri, 0, true}, memInit), "Legacy 内存写") == 5, "Legacy 内存写失败");
    check(requireSdkOk(sdk::File::writeAllAsync(wrappedAllowed, {memUri, 2, false}, memPatch), "Legacy 内存偏移写") == 2, "Legacy 内存偏移写失败");
    check(requireSdkOk(sdk::File::readAllAsync(wrappedAllowed, {memUri, 1, openfsn::Optional<uint64_t>(3U)}), "Legacy 内存定长读") == openfsn::Bytes({'b', 'X', 'Y'}), "Legacy 内存定长读不符");
    check(requireSdkOk(sdk::File::readAllAsync(wrappedAllowed, {memUri, 0, openfsn::Optional<uint64_t>(2ULL * 1024ULL * 1024ULL)}), "Legacy 内存超缓冲 EOF")
          == openfsn::Bytes({'a', 'b', 'X', 'Y', 'e'}), "Legacy 内存超缓冲 length EOF 短读不符");
    check(requireSdkOk(sdk::File::readAllAsync(wrappedAllowed, {memUri, 50, openfsn::Optional<uint64_t>(5U)}), "Legacy 内存越界读").empty(), "Legacy 内存越界读必须为空");

    const auto missingRes = sdk::File::readAllAsync(wrappedAllowed, {"osfile://provider-smoke/data/no-such-file.bin", 0, openfsn::nullopt});
    check(!missingRes.ok()
          && (missingRes.code() == OFSN_FILESYSTEM_IO_ERR_NOT_FOUND
              || missingRes.code() == OFSN_FILESYSTEM_IO_ERR_OPEN_NOT_FOUND),
          "Legacy 缺失文件必须报错");

    expectLegacyCode(OFSN_ERR_PERMISSION_DENIED, [&] {
      return sdk::File::readAllAsync(wrappedDenied, {osUri, 0, openfsn::nullopt});
    }, "Legacy 缺权限拒绝");

    ofsn_context_destroy(legacyAllowed);
    ofsn_context_destroy(legacyDenied);
    std::printf("[PASS] FILESYSTEM-LEGACY-URI-ASYNC-OSFILE-REPARSE-AND-MEMORY\n");
  }
}

}  // namespace

int main(int argc, char** argv) {
  try {
    check(argc == 4, "用法：asyncFilesystemAndNonblocking <managedRoot> <legacyRoot> <compatibilityId>");
    SocketRuntime sockets;
    runGenericAsyncAndHttpContractTests();
    runFilesystemAsyncDualRouteTests(argv[1], argv[2], argv[3]);
    std::puts("BATCH4D_NATIVE_ALL_GREEN");
    return 0;
  } catch (const std::exception& error) {
    std::fprintf(stderr, "BATCH4D_NATIVE_FAILED: %s\n", error.what());
    return 1;
  }
}
