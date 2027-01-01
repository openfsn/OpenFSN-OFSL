// @aiep ofsl-plan-0005-filesystem-original-chain-cross-platform#feature/filesystem-core
#include <FilesystemIo.hpp>
#include <FilesystemMeta.hpp>
#include <FilesystemWatch.hpp>
#include <ofsn_policy.h>
#include <algorithm>
#include <array>
#include <chrono>
#include <cstdio>
#include <filesystem>
#include <fstream>
#include <iterator>
#include <stdexcept>
#include <string>
#include <string_view>
#include <thread>
#include <utility>
#include <vector>

namespace {
using Token = std::array<uint8_t, 32>;
namespace sdk = openfsn::filesystem_io;
namespace meta_sdk = openfsn::filesystem_meta;
namespace watch_sdk = openfsn::filesystem_watch;
std::size_t assertionCount = 0;
std::size_t readonlyDeniedCount = 0;
std::size_t symlinkHostBlockedCount = 0;
std::size_t symlinkSuccessAssertionsSkipped = 0;
void check(bool value, const char* message) { ++assertionCount; if (!value) throw std::runtime_error(message); }
void ok(ofsn_status_t status) { check(status == OFSN_OK, "公开授权ABI返回成功"); }
const uint8_t* bytes(const std::string& value) { return reinterpret_cast<const uint8_t*>(value.data()); }
openfsn::String toOfsnString(const std::string& value) { return openfsn::String(value.data(), value.size()); }
template <typename T>
T requireOk(openfsn::Result<T>&& res, const char* label) {
  if (!res.ok()) {
    throw std::runtime_error(std::string(label) + ": code=" + std::to_string(res.code())
        + " (" + res.name() + ")");
  }
  if constexpr (!std::is_void_v<T>) return std::move(res.value());
}
void requireOk(const openfsn::Status& status, const char* label) {
  if (!status.ok()) {
    throw std::runtime_error(std::string(label) + ": code=" + std::to_string(status.code())
        + " (" + status.name() + ")");
  }
}
enum class PublicApi : std::size_t { Lstat, RmRecursive, Mkdtemp, Symlink, Readlink, Realpath, Chmod, Utimes, WatchOpen, WatchPoll, WatchNext, WatchClose };
constexpr std::array<const char*, 12> publicApiNames{
    "Metadata.lstat", "Path.rmRecursive", "Directory.mkdtemp", "Link.symlink", "Link.readlink",
    "Path.realpath", "Metadata.chmod", "Metadata.utimes", "Watch.open", "Watch.poll", "Watch.next", "Watch.close"};
std::array<bool, publicApiNames.size()> publicApiReached{};
void reached(PublicApi api) {
  const auto index = static_cast<std::size_t>(api);
  publicApiReached[index] = true;
  std::printf("真实到达公开方法：%s\n", publicApiNames[index]);
}
std::vector<std::string> childNames(const std::filesystem::path& directory) {
  std::vector<std::string> result;
  for (const auto& entry : std::filesystem::directory_iterator(directory))
    result.push_back(entry.path().filename().generic_string());
  std::sort(result.begin(), result.end());
  return result;
}
std::string readFileText(const std::filesystem::path& path) {
  std::ifstream input(path, std::ios::binary);
  return std::string(std::istreambuf_iterator<char>(input), std::istreambuf_iterator<char>());
}
template<class Action> void fileError(ofsn_status_t expected, const char* expectedModule, Action action) {
  const auto res = action();
  if (res.ok()) throw std::runtime_error("预期公开SDK返回文件错误");
  if (res.code() != expected) {
    std::fprintf(stderr, "公开错误码预期%d，实际%d（%s）\n", expected, res.code(), res.name());
  }
  check(res.code() == expected && std::string_view(res.error().module) == expectedModule,
        "公开SDK原样保留模块和错误码");
  check(std::string_view(res.name()) == ofsn_status_name_get(expected)
        && std::string_view(res.message()) == ofsn_status_message_get(expected),
        "公开SDK诊断来自同实例Runtime");
}
std::string field(const std::string& json, const std::string& name) {
  const auto prefix = '"' + name + "\":\"";
  const auto begin = json.find(prefix); check(begin != std::string::npos, "query包含所需字段");
  const auto offset = begin + prefix.size(), end = json.find('"', offset);
  check(end != std::string::npos, "query字段终止"); return json.substr(offset, end - offset);
}
}
int main(int argc, char** argv) {
  Token authority{};
  const char* stage = "输入检查与可信 authority";
  try {
    check(argc == 3, "需要独立根目录和同候选compatibilityId");
    const std::string root = std::filesystem::path(argv[1]).generic_string();
    check(root.find('"') == std::string::npos, "夹具根目录可编码"); std::filesystem::create_directory(root);
#ifdef _WIN32
    constexpr auto providerId = "windows-native-file-v1";
#elif defined(__linux__) && !defined(__ANDROID__) && !defined(__EMSCRIPTEN__)
    constexpr auto providerId = "linux-native-file-v1";
#elif defined(__APPLE__) && !defined(__EMSCRIPTEN__)
    constexpr auto providerId = "macos-native-file-v1";
#else
    constexpr auto providerId = "unsupported";
#endif
    const std::string config = "{\"schemaVersion\":\"1\",\"targetId\":\"public-filesystem\",\"limits\":{},\"providerId\":\"" + std::string(providerId) + "\",\"roots\":[{\"rootId\":\"root\",\"resourceDomain\":\"filesystem\",\"uriRoot\":\"datafile://root\",\"nativePath\":\"" + root + "\"}],\"initialization\":{\"mode\":\"new_volatile_epoch\"}}";
    uint64_t length = 0; ok(ofsn_trusted_application_authority_create_v1(bytes(config),config.size(),authority.data(),32,&length));
    std::array<uint8_t,4096> output{}; ok(ofsn_policy_query_v1(authority.data(),32,output.data(),output.size(),&length));
    const std::string query(reinterpret_cast<char*>(output.data()),static_cast<size_t>(length));
    const auto epoch = field(query,"policyEpoch"), manager = field(query,"managerEpoch");
    const auto now = static_cast<uint64_t>(std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::system_clock::now().time_since_epoch()).count());
    const std::string expiry = std::to_string(now+300000);
    const std::string principal = "\"issuer\":\"issuer\",\"audience\":\"audience\",\"applicationId\":\"app\",\"subjectId\":\"subject\",\"tenantId\":null";
    const std::string actions = "[\"filesystem.close\",\"filesystem.delete\",\"filesystem.link\",\"filesystem.metadata\",\"filesystem.read\",\"filesystem.stat\",\"filesystem.watch\",\"filesystem.write\"]";
    const std::string group = "33333333-3333-3333-3333-333333333333";
    const std::string snapshot = "{\"schemaVersion\":\"1\",\"targetId\":\"public-filesystem\",\"policyEpoch\":\""+epoch+"\",\"revision\":\"2\",\"catalog\":{\"schemaVersion\":\"1\",\"compatibilityId\":\""+argv[2]+"\"},\"groups\":[{\"id\":\""+group+"\",\"revision\":\"1\",\"displayName\":\"公开SDK验收\",\"description\":\"\",\"actions\":"+actions+"}],\"bindings\":[{\"id\":\"44444444-4444-4444-4444-444444444444\",\"revision\":\"1\",\"principal\":{"+principal+",\"session\":{\"mode\":\"exact\",\"sessionId\":\"session\"}},\"groupId\":\""+group+"\",\"resource\":{\"kind\":\"filesystem\",\"resourceDomain\":\"filesystem\",\"rootId\":\"root\",\"uri\":\"datafile://root\",\"scopeKind\":\"subtree\"},\"effect\":\"allow\",\"validUntilMs\":\""+expiry+"\"}],\"retiredIds\":{\"groups\":[],\"bindings\":[]}}";
    const std::string publication = "{\"schemaVersion\":\"1\",\"targetId\":\"public-filesystem\",\"policyEpoch\":\""+epoch+"\",\"managerEpoch\":\""+manager+"\",\"candidateId\":\"66666666-6666-6666-6666-666666666666\",\"operationId\":\""+manager+":1\",\"operationSequence\":\"1\",\"expectedRevision\":\"1\",\"snapshot\":"+snapshot+'}';
    ok(ofsn_policy_publish_v1(authority.data(),32,bytes(publication),publication.size(),output.data(),output.size(),&length));
    Token owner{},grant{};
    const std::string identity = "{\"schemaVersion\":\"1\",\"principal\":{"+principal+",\"sessionId\":\"session\",\"authenticatedAtMs\":\""+std::to_string(now-100)+"\",\"validUntilMs\":\""+expiry+"\"},\"resourceDomain\":\"filesystem\",\"maximumContexts\":\"8\"}";
    ok(ofsn_resource_owner_create_managed_v1(authority.data(),32,bytes(identity),identity.size(),owner.data(),32,&length));
    uint64_t generation = 0;
    ok(ofsn_grant_issue_v1(authority.data(),32,owner.data(),32,"datafile://root",15,OFSN_GRANT_SCOPE_SUBTREE,bytes(actions),actions.size(),now+60000,grant.data(),32,&length,&generation));
    ofsn_context_t* context = nullptr; ok(ofsn_verified_context_bind_v1(authority.data(),32,owner.data(),32,grant.data(),32,generation,&context));
    {
      const openfsn::OfslContext wrapped(context);
      const openfsn::ByteSpan ownerSpan(owner.data(), owner.size());
      const sdk::SyncPathRequest request{"datafile://root/public.bin"};
      const meta_sdk::SyncPathRequest metaRequest{"datafile://root/public.bin"};
      check(!requireOk(meta_sdk::File::existsSync(wrapped, ownerSpan, metaRequest), "existsSync missing"), "公开SDK missing=false");
      const openfsn::Bytes data{'a','b','c','d','e','f'};
      check(requireOk(sdk::File::writeSync(wrapped, ownerSpan, request, data), "writeSync") == 6, "公开SDK整文件count");
      check(requireOk(sdk::File::readSync(wrapped, ownerSpan, request), "readSync") == data
            && requireOk(meta_sdk::File::existsSync(wrapped, ownerSpan, metaRequest), "existsSync"),
            "公开SDK整文件内容及exists");
      fileError(OFSN_FILESYSTEM_IO_ERR_OPEN_NOT_FOUND, "filesystem_io", [&] { return sdk::File::readSync(wrapped, ownerSpan, {"datafile://root/missing.bin"}); });
      fileError(OFSN_FILESYSTEM_IO_ERR_OPEN_NOT_FOUND, "filesystem_io", [&] { return sdk::File::openSync(wrapped, ownerSpan, {"datafile://root/missing.bin","r"}); });
      fileError(OFSN_FILESYSTEM_IO_ERR_OPEN_PARENT_NOT_DIRECTORY, "filesystem_io", [&] { return sdk::File::readSync(wrapped, ownerSpan, {"datafile://root/public.bin/child"}); });
      std::filesystem::create_directory(std::filesystem::path(root) / "directory");
      fileError(OFSN_FILESYSTEM_IO_ERR_READ_IS_DIRECTORY, "filesystem_io", [&] { return sdk::File::readSync(wrapped, ownerSpan, {"datafile://root/directory"}); });
      fileError(OFSN_FILESYSTEM_IO_ERR_OPEN_IS_DIRECTORY, "filesystem_io", [&] { return sdk::File::openSync(wrapped, ownerSpan, {"datafile://root/directory","w"}); });
      auto directory = requireOk(sdk::File::openSync(wrapped, ownerSpan, {"datafile://root/directory","r"}), "openSync dir");
      fileError(OFSN_FILESYSTEM_IO_ERR_READ_IS_DIRECTORY, "filesystem_io", [&] { return directory.readSync(wrapped, 0, 1, 1, openfsn::nullopt); });
      requireOk(directory.close(wrapped), "directory close 1");
      requireOk(directory.close(wrapped), "directory close 2");
      auto readonly = requireOk(sdk::File::openSync(wrapped, ownerSpan, {request.uri, "r"}), "openSync r");
      fileError(OFSN_ERR_INVALID_ARG, "filesystem_io", [&] { return readonly.writeSync(wrapped, data, 0, 1, 1, openfsn::Optional<uint64_t>(0U)); });
      fileError(OFSN_FILESYSTEM_IO_ERR_WRITE_BAD_DESCRIPTOR, "filesystem_io", [&] { return readonly.writeSync(wrapped, data, 0, 1, data.size(), openfsn::Optional<uint64_t>(0U)); });
      requireOk(readonly.close(wrapped), "readonly close 1");
      requireOk(readonly.close(wrapped), "readonly close 2");
      fileError(OFSN_ERR_NOT_INITIALIZED, "filesystem_io", [&] { return readonly.readSync(wrapped, 0, 1, 1, openfsn::nullopt); });
      auto handle = requireOk(sdk::File::openSync(wrapped, ownerSpan, {request.uri, "w"}), "openSync w");
      check(requireOk(handle.writeSync(wrapped, data, 0, 6, 6, openfsn::Optional<uint64_t>(0U)), "handle write") == 6, "公开SDK handle写");
      check(requireOk(handle.readSync(wrapped, 0, 2, 2, openfsn::nullopt), "handle read 1") == openfsn::Bytes({'a','b'}), "公开SDK cursor读");
      const openfsn::Bytes patch{'X','Y'};
      check(requireOk(handle.writeSync(wrapped, patch, 0, 2, 2, openfsn::Optional<uint64_t>(0U)), "handle abs write") == 2, "公开SDK绝对写");
      check(requireOk(handle.readSync(wrapped, 0, 2, 2, openfsn::nullopt), "handle read 2") == openfsn::Bytes({'c','d'}), "公开SDK position不改cursor");
      requireOk(handle.close(wrapped), "handle close");
      check(requireOk(sdk::File::readSync(wrapped, ownerSpan, request), "readSync final") == openfsn::Bytes({'X','Y','c','d','e','f'}), "公开SDK真实Native最终内容");

      stage = "Phase 3 递归删除与临时目录 API";
      const auto phase3Path = std::filesystem::path(root) / "phase3";
      std::filesystem::create_directories(phase3Path / "tree" / "nested");
      {
        std::ofstream nested(phase3Path / "tree" / "nested" / "leaf.txt", std::ios::binary);
        nested << "recursive";
        check(static_cast<bool>(nested), "递归删除夹具写入成功");
      }
      stage = "Metadata.lstat 递归删除根目录探测";
      const auto recursiveRootStat = requireOk(
          meta_sdk::Metadata::lstat(wrapped, ownerSpan, {"datafile://root/phase3/tree"}), "lstat tree");
      check(recursiveRootStat.kind == "directory", "递归删除根目录元数据");
      reached(PublicApi::Lstat);
      stage = "Path.rmRecursive 实际目录树删除";
      requireOk(sdk::Path::rmRecursive(wrapped, ownerSpan, {"datafile://root/phase3/tree"}), "rmRecursive tree");
      check(!std::filesystem::exists(phase3Path / "tree"), "rmRecursive 删除目录树");
      reached(PublicApi::RmRecursive);

      stage = "Directory.mkdtemp 受管根临时目录创建";
      const auto temporaryUri = requireOk(
          sdk::Directory::mkdtemp(wrapped, ownerSpan, {"datafile://root/phase3/temp-XXXXXX"}), "mkdtemp");
      const std::string_view temporaryUriView(temporaryUri.data(), temporaryUri.size());
      const std::string_view temporaryPrefix = "datafile://root/phase3/temp-";
      check(temporaryUriView.compare(0, temporaryPrefix.size(), temporaryPrefix) == 0,
            "mkdtemp 返回沙箱内规范 URI");
      const std::string temporaryRelative(temporaryUriView.substr(std::string_view("datafile://root/").size()));
      check(std::filesystem::is_directory(std::filesystem::path(root) / temporaryRelative),
            "mkdtemp 在受管根内创建目录");
      reached(PublicApi::Mkdtemp);

      const openfsn::String phase3TargetUri("datafile://root/phase3/target.txt");
      const openfsn::String phase3LinkUri("datafile://root/phase3/link.txt");
      const openfsn::Bytes phase3Payload{'p','h','a','s','e','3'};
      check(requireOk(sdk::File::writeSync(wrapped, ownerSpan, {phase3TargetUri}, phase3Payload), "writeSync phase3") == phase3Payload.size(),
            "Phase 3 元数据目标写入");
      const auto targetStat = requireOk(meta_sdk::Metadata::lstat(wrapped, ownerSpan, {phase3TargetUri}), "lstat target");
      check(targetStat.kind == "file" && targetStat.size == static_cast<std::int64_t>(phase3Payload.size()),
            "lstat 返回目标文件元数据");
      fileError(OFSN_ERR_INVALID_ARG, "filesystem_meta", [&] { return meta_sdk::Link::readlink(wrapped, ownerSpan, {phase3TargetUri}); });
      reached(PublicApi::Readlink);
      check(requireOk(meta_sdk::Path::realpath(wrapped, ownerSpan, {phase3TargetUri}), "realpath target") == phase3TargetUri,
            "realpath 保留受管根内普通文件 URI");
      reached(PublicApi::Realpath);

      requireOk(meta_sdk::Metadata::chmod(wrapped, ownerSpan, {phase3TargetUri, 0644U}), "chmod");
      reached(PublicApi::Chmod);
      requireOk(meta_sdk::Metadata::utimes(wrapped, ownerSpan, {phase3TargetUri, 1000, 2000}), "utimes");
      reached(PublicApi::Utimes);

      stage = "watch 拉取与消费队列 API";
      const std::string watchUriStd = "datafile://root/phase3/watch";
      const openfsn::String watchUri = toOfsnString(watchUriStd);
      std::filesystem::create_directories(phase3Path / "watch" / "nested");
      auto watcher = requireOk(watch_sdk::Watch::open(wrapped, ownerSpan, {watchUri, true}), "Watch::open");
      reached(PublicApi::WatchOpen);
      struct WatchCloser final {
        watch_sdk::WatchHandle* handle;
        ~WatchCloser() noexcept {
          if (!handle) return;
          static_cast<void>(watch_sdk::Watch::close(*handle));
        }
      } watchCloser{&watcher};
      fileError(OFSN_FILESYSTEM_WATCH_ERR_OPEN_PARENT_NOT_DIRECTORY, "filesystem_watch",
          [&] { return watch_sdk::Watch::open(wrapped, ownerSpan, {phase3TargetUri, false}); });
      const auto initialBatch = requireOk(watch_sdk::Watch::poll(wrapped, ownerSpan, watcher), "Watch::poll initial");
      reached(PublicApi::WatchPoll);
      check(initialBatch.events.empty() && !initialBatch.overflowed,
            "watchPoll 在无事件时返回空批次");
      const auto watchFile = toOfsnString(watchUriStd + "/nested/first.txt");
      check(requireOk(sdk::File::writeSync(wrapped, ownerSpan, {watchFile}, openfsn::Bytes{'1'}), "writeSync watchFile") == 1,
            "watchNext 嵌套目录事件夹具写入");
      const auto next = requireOk(watch_sdk::Watch::next(wrapped, ownerSpan, watcher, 2000), "Watch::next");
      reached(PublicApi::WatchNext);
      check(!next.events.empty(), "watchNext 在时限内返回事件");
      for (const auto& evt : next.events) {
        const std::string_view evtPath(evt.path.data(), evt.path.size());
        check(evtPath.find('\\') == std::string_view::npos, "watch 事件子路径不得包含反斜杠");
      }
      const auto drained = requireOk(watch_sdk::Watch::poll(wrapped, ownerSpan, watcher), "Watch::poll drained");
      check(drained.events.empty(), "watchNext 消费后队列不得残留已返回事件");
      const auto watchFile2 = toOfsnString(watchUriStd + "/second.txt");
      check(requireOk(sdk::File::writeSync(wrapped, ownerSpan, {watchFile2}, openfsn::Bytes{'2'}), "writeSync watchFile2") == 1,
            "watchPoll 消费夹具写入");
      bool polledNonEmpty = false;
      for (int attempt = 0; attempt < 40; ++attempt) {
        const auto batch = requireOk(watch_sdk::Watch::poll(wrapped, ownerSpan, watcher), "Watch::poll loop");
        if (!batch.events.empty()) {
          polledNonEmpty = true;
          break;
        }
        std::this_thread::sleep_for(std::chrono::milliseconds(25));
      }
      check(polledNonEmpty, "watchPoll 返回新写入事件");
      check(requireOk(watch_sdk::Watch::poll(wrapped, ownerSpan, watcher), "Watch::poll empty").events.empty(),
            "watchPoll 必须消费并移除已返回事件");
      requireOk(watch_sdk::Watch::close(watcher), "Watch::close");
      reached(PublicApi::WatchClose);
      watchCloser.handle = nullptr;

      stage = "只读 grant 的写操作拒绝与副作用检查";
      const std::string readOnlyActions = "[\"filesystem.read\"]";
      Token readOnlyGrant{};
      std::uint64_t readOnlyGeneration = 0;
      ok(ofsn_grant_issue_v1(authority.data(), 32, owner.data(), 32, "datafile://root", 15,
                             OFSN_GRANT_SCOPE_SUBTREE, bytes(readOnlyActions), readOnlyActions.size(),
                             now + 60000, readOnlyGrant.data(), 32, &length, &readOnlyGeneration));
      ofsn_context_t* readOnlyContext = nullptr;
      ok(ofsn_verified_context_bind_v1(authority.data(), 32, owner.data(), 32,
                                       readOnlyGrant.data(), 32, readOnlyGeneration, &readOnlyContext));
      {
        const openfsn::OfslContext readOnly(readOnlyContext);
        std::filesystem::create_directories(phase3Path / "readonly-tree");
        const auto deniedTree = phase3Path / "readonly-tree";
        {
          std::ofstream sentinel(deniedTree / "sentinel.txt", std::ios::binary);
          sentinel << "preserved";
          check(static_cast<bool>(sentinel), "只读递归删除哨兵写入成功");
        }
        fileError(OFSN_ERR_PERMISSION_DENIED, "filesystem_io",
            [&] { return sdk::Path::rmRecursive(readOnly, ownerSpan, {"datafile://root/phase3/readonly-tree"}); });
        check(std::filesystem::is_directory(deniedTree)
                  && readFileText(deniedTree / "sentinel.txt") == "preserved",
              "只读grant拒绝rmRecursive且保留目录与内容");
        ++readonlyDeniedCount;

        const auto childrenBeforeMkdtemp = childNames(phase3Path);
        fileError(OFSN_ERR_PERMISSION_DENIED, "filesystem_io",
            [&] { return sdk::Directory::mkdtemp(readOnly, ownerSpan, {"datafile://root/phase3/denied-XXXXXX"}); });
        check(childNames(phase3Path) == childrenBeforeMkdtemp, "只读grant拒绝mkdtemp且未新建目录");
        ++readonlyDeniedCount;

        const auto deniedLink = phase3Path / "denied-link.txt";
        fileError(OFSN_ERR_PERMISSION_DENIED, "filesystem_io", [&] {
          return sdk::Link::symlink(readOnly, ownerSpan,
              {phase3TargetUri, "datafile://root/phase3/denied-link.txt", openfsn::Optional<bool>{false}});
        });
        check(!std::filesystem::exists(deniedLink), "只读grant拒绝symlink且未创建链接");
        ++readonlyDeniedCount;

        const auto targetPermissions = std::filesystem::status(phase3Path / "target.txt").permissions();
        fileError(OFSN_ERR_PERMISSION_DENIED, "filesystem_meta",
            [&] { return meta_sdk::Metadata::chmod(readOnly, ownerSpan, {phase3TargetUri, 0600U}); });
        check(std::filesystem::status(phase3Path / "target.txt").permissions() == targetPermissions,
              "只读grant拒绝chmod且权限未改变");
        ++readonlyDeniedCount;

        const auto targetWriteTime = std::filesystem::last_write_time(phase3Path / "target.txt");
        fileError(OFSN_ERR_PERMISSION_DENIED, "filesystem_meta",
            [&] { return meta_sdk::Metadata::utimes(readOnly, ownerSpan, {phase3TargetUri, 1000, 2000}); });
        check(std::filesystem::last_write_time(phase3Path / "target.txt") == targetWriteTime,
              "只读grant拒绝utimes且时间戳未改变");
        ++readonlyDeniedCount;
        check(readonlyDeniedCount == 5, "只读grant五项操作均实际拒绝且验证副作用");
      }
      ok(ofsn_verified_context_destroy_v1(owner.data(), 32, &readOnlyContext));

      stage = "Phase 3 Link.symlink";
      reached(PublicApi::Symlink);
      bool symlinkCreated = false;
      const auto symlinkRes = sdk::Link::symlink(wrapped, ownerSpan,
          {phase3TargetUri, phase3LinkUri, openfsn::Optional<bool>{false}});
      if (symlinkRes.ok()) {
        symlinkCreated = true;
      } else {
#ifdef _WIN32
        if (symlinkRes.code() != OFSN_FILESYSTEM_IO_ERR_OPEN_OPERATION_NOT_PERMITTED
            && symlinkRes.code() != OFSN_FILESYSTEM_IO_ERR_OPEN_ACCESS_DENIED) {
          throw std::runtime_error(std::string("Link::symlink 失败: code=")
              + std::to_string(symlinkRes.code()) + " (" + symlinkRes.name() + ")");
        }
        ++symlinkHostBlockedCount;
        symlinkSuccessAssertionsSkipped = 4;
        check(!std::filesystem::exists(phase3Path / "link.txt"),
              "Windows宿主拒绝符号链接时没有留下目录项");
#else
        throw std::runtime_error(std::string("Link::symlink 失败: code=")
            + std::to_string(symlinkRes.code()) + " (" + symlinkRes.name() + ")");
#endif
      }
      if (symlinkCreated) {
        const auto linkStat = requireOk(meta_sdk::Metadata::lstat(wrapped, ownerSpan, {phase3LinkUri}), "lstat link");
        check(linkStat.kind == "symlink", "lstat 不跟随符号链接");
        check(requireOk(meta_sdk::Link::readlink(wrapped, ownerSpan, {phase3LinkUri}), "readlink") == phase3TargetUri,
              "readlink 返回沙箱 URI 目标");
        check(requireOk(meta_sdk::Path::realpath(wrapped, ownerSpan, {phase3LinkUri}), "realpath link") == phase3TargetUri,
              "realpath 解析沙箱内链接目标");
        requireOk(sdk::Path::rmRecursive(wrapped, ownerSpan, {phase3LinkUri}), "rmRecursive link");
        check(std::filesystem::exists(phase3Path / "target.txt")
                  && !std::filesystem::exists(phase3Path / "link.txt"),
              "rmRecursive 仅删除链接本体并保留目标");
      }
    }
    ok(ofsn_verified_context_destroy_v1(owner.data(),32,&context)); ok(ofsn_resource_owner_shutdown_v1(owner.data(),32));
    ok(ofsn_host_authority_shutdown_v1(authority.data(),32));
    for (std::size_t index = 0; index < publicApiReached.size(); ++index)
      check(publicApiReached[index], "十二个新增公开API均已到达");
    check(readonlyDeniedCount == 5, "只读grant五项副作用断言均已到达");
#ifdef _WIN32
    std::puts("公开C++ SDK十二API在本轮Windows Native DLL均已调用：XYcdef");
    std::printf("真实断言数：%zu\n", assertionCount);
    std::printf("只读grant实际拒绝且无副作用数：%zu\n", readonlyDeniedCount);
    std::printf("符号链接宿主权限阻断数：%zu\n", symlinkHostBlockedCount);
    std::printf("符号链接成功路径未覆盖断言数：%zu\n", symlinkSuccessAssertionsSkipped);
#else
    std::puts("公开C++ SDK十二API经物化Linux共享库执行通过：XYcdef");
    std::printf("真实断言数：%zu\n", assertionCount);
#endif
    if (symlinkHostBlockedCount != 0) return 2;
    return 0;
  } catch (const std::exception& error) {
    std::fprintf(stderr,"失败（%s，已完成%zu项断言）：%s\n",stage,assertionCount,error.what());
    if (authority[0]) ofsn_host_authority_shutdown_v1(authority.data(),32); return 1;
  }
}
