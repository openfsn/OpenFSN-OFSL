// @aiep ofsl-plan-0005-filesystem-original-chain-cross-platform#feature/filesystem-core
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
#include <ofsn_filesystem_meta.h>
#include "cpp/runtime/ofsn_policy.h"
#include "cpp/runtime/ofsn_policy_json.hpp"
#include "cpp/runtime/ofsn_authority_internal.hpp"
#include "cpp/pal/filesystem/filesystem_provider.hpp"
#include <array>
#include <atomic>
#include <condition_variable>
#include <mutex>
#include <thread>
#include <chrono>
#include <cstdio>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <limits>
#include <stdexcept>
#include <string>
#include <vector>
#if defined(_WIN32) || (defined(__linux__) && !defined(__ANDROID__) && !defined(__EMSCRIPTEN__))
#define OFSL_TEST_NATIVE_FILE 1
#endif

namespace {
using Token = std::array<uint8_t,32>;
namespace json = ofsl::runtime::policy;
const std::string groupId = "33333333-3333-3333-3333-333333333333";
const std::string bindingId = "44444444-4444-4444-4444-444444444444";
const std::string candidateId = "66666666-6666-6666-6666-666666666666";
const std::string uri = "datafile://root/file.bin";
const std::string actions = "[\"filesystem.close\",\"filesystem.read\",\"filesystem.stat\",\"filesystem.write\"]";
void check(bool value, const char* message) { if (!value) throw std::runtime_error(message); }
void status(ofsn_status_t actual, ofsn_status_t expected, const char* message) {
  if (actual != expected) { std::fprintf(stderr,"%s: %d != %d\n",message,actual,expected); throw std::runtime_error(message); }
}
const uint8_t* bytes(const std::string& value) { return reinterpret_cast<const uint8_t*>(value.data()); }
uint64_t now() { return static_cast<uint64_t>(std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::system_clock::now().time_since_epoch()).count()); }
json::Json parse(const uint8_t* data, uint64_t length) { return json::parse(data,length,1048576,32,16777216); }
std::string principal(bool selector = false) {
  return "{\"issuer\":\"issuer\",\"audience\":\"audience\",\"applicationId\":\"app\",\"subjectId\":\"subject\",\"tenantId\":null,"
      + (selector ? std::string("\"session\":{\"mode\":\"exact\",\"sessionId\":\"session\"}")
      : "\"sessionId\":\"session\",\"authenticatedAtMs\":" + json::quote(std::to_string(now()-100))
        + ",\"validUntilMs\":" + json::quote(std::to_string(now()+3500000))) + '}';
}
struct Fixture final {
  Token authority{}, owner{}, grant{};
  ofsn_context_t* context = nullptr;
  std::string native, epoch, manager, catalog, rootUri, grantUri;
  explicit Fixture(std::string root, const std::string& catalogPath, std::string selectedRoot = "datafile://root",
      std::string deniedUri = {}, std::string selectedGrant = {}, std::string initialScopes = actions)
      : native(std::move(root)), rootUri(std::move(selectedRoot)),
        grantUri(selectedGrant.empty() ? rootUri : std::move(selectedGrant)) {
#if defined(OFSL_TEST_NATIVE_FILE)
    std::filesystem::create_directory(native);
#endif
    std::ifstream stream(catalogPath,std::ios::binary); std::string content((std::istreambuf_iterator<char>(stream)),{});
    check(!content.empty(),"读取同编译目录的权限目录");
    catalog = json::parse(bytes(content),content.size(),1048576,32,16777216,true).at("compatibilityId").string();
    const auto rootConfig = std::string("{\"rootId\":\"root\",\"resourceDomain\":\"filesystem\",\"uriRoot\":") + json::quote(rootUri)
#if defined(OFSL_TEST_NATIVE_FILE)
        + ",\"nativePath\":" + json::quote(native)
#endif
        + '}';
    const auto providerId =
#ifdef _WIN32
        "windows-native-file-v1";
#elif defined(__linux__) && !defined(__ANDROID__) && !defined(__EMSCRIPTEN__)
        "linux-native-file-v1";
#else
        "browser-volatile-fs-v1";
#endif
    const auto config = "{\"schemaVersion\":\"1\",\"targetId\":\"filesystem-test\",\"limits\":{\"managedBytesPerRuntime\":\"16777216\"},\"providerId\":"
        + json::quote(providerId) + ",\"roots\":[" + rootConfig + "],\"initialization\":{\"mode\":\"new_volatile_epoch\"}}";
    uint64_t length = 0;
    status(ofsn_trusted_application_authority_create_v1(bytes(config),config.size(),authority.data(),32,&length),OFSN_OK,"正式可信应用创建");
    std::array<uint8_t,4096> output{};
    status(ofsn_policy_query_v1(authority.data(),32,output.data(),output.size(),&length),OFSN_OK,"空策略query");
    const auto query = parse(output.data(),length); epoch = query.at("policyEpoch").string(); manager = query.at("managerEpoch").string();
    const auto group = "{\"id\":" + json::quote(groupId) + ",\"revision\":\"1\",\"displayName\":\"文件测试\",\"description\":\"\",\"actions\":" + actions + '}';
    const auto binding = "{\"id\":" + json::quote(bindingId) + ",\"revision\":\"1\",\"principal\":" + principal(true)
        + ",\"groupId\":" + json::quote(groupId) + ",\"resource\":{\"kind\":\"filesystem\",\"resourceDomain\":\"filesystem\",\"rootId\":\"root\",\"uri\":" + json::quote(rootUri) + ",\"scopeKind\":\"subtree\"},\"effect\":\"allow\",\"validUntilMs\":" + json::quote(std::to_string(now()+3500000)) + '}';
    const auto deny = deniedUri.empty() ? std::string{} : ",{\"id\":\"55555555-5555-5555-5555-555555555555\",\"revision\":\"1\",\"principal\":" + principal(true)
        + ",\"groupId\":" + json::quote(groupId) + ",\"resource\":{\"kind\":\"filesystem\",\"resourceDomain\":\"filesystem\",\"rootId\":\"root\",\"uri\":" + json::quote(deniedUri)
        + ",\"scopeKind\":\"exact\"},\"effect\":\"deny\",\"validUntilMs\":\"0\"}";
    const auto snapshot = "{\"schemaVersion\":\"1\",\"targetId\":\"filesystem-test\",\"policyEpoch\":" + json::quote(epoch)
        + ",\"revision\":\"2\",\"catalog\":{\"schemaVersion\":\"1\",\"compatibilityId\":" + json::quote(catalog)
        + "},\"groups\":[" + group + "],\"bindings\":[" + binding + deny + "],\"retiredIds\":{\"groups\":[],\"bindings\":[]}}";
    const auto publication = "{\"schemaVersion\":\"1\",\"targetId\":\"filesystem-test\",\"policyEpoch\":" + json::quote(epoch)
        + ",\"managerEpoch\":" + json::quote(manager) + ",\"candidateId\":" + json::quote(candidateId)
        + ",\"operationId\":" + json::quote(manager+":1") + ",\"operationSequence\":\"1\",\"expectedRevision\":\"1\",\"snapshot\":" + snapshot + '}';
    status(ofsn_policy_publish_v1(authority.data(),32,bytes(publication),publication.size(),output.data(),output.size(),&length),OFSN_OK,"显式发布allow");
    const auto identity = "{\"schemaVersion\":\"1\",\"principal\":" + principal() + ",\"resourceDomain\":\"filesystem\",\"maximumContexts\":\"8\"}";
    status(ofsn_resource_owner_create_managed_v1(authority.data(),32,bytes(identity),identity.size(),owner.data(),32,&length),OFSN_OK,"正式owner创建");
    bind(initialScopes);
  }
  void bind(const std::string& scopes) {
    uint64_t length = 0, generation = 0;
    status(ofsn_grant_issue_v1(authority.data(),32,owner.data(),32,grantUri.data(),grantUri.size(),
        grantUri == rootUri ? OFSN_GRANT_SCOPE_SUBTREE : OFSN_GRANT_SCOPE_EXACT,
        bytes(scopes),scopes.size(),now()+300000,grant.data(),32,&length,&generation),OFSN_OK,"正式grant签发");
    status(ofsn_verified_context_bind_v1(authority.data(),32,owner.data(),32,grant.data(),32,generation,&context),OFSN_OK,"正式Context绑定");
  }
  ~Fixture() { if (authority[0] || authority[1]) ofsn_host_authority_shutdown_v1(authority.data(),32); }
  std::string request(std::string path = uri, std::string mode = {}) const {
    return "{" + (mode.empty() ? std::string{} : "\"mode\":" + json::quote(mode) + ',')
      + "\"uri\":" + json::quote(path) + '}';
  }
  std::string read() const {
    const auto request = this->request(); std::array<uint8_t,128> output{}; uint64_t length = 777;
    status(ofsn_file_sync_read(context,owner.data(),32,bytes(request),request.size(),output.data(),output.size(),&length),OFSN_OK,"整文件真实读取");
    return std::string(reinterpret_cast<char*>(output.data()),static_cast<size_t>(length));
  }
};
#if defined(OFSL_TEST_NATIVE_FILE)
struct RealFileCommit final {
  std::unique_ptr<ofsl::pal::filesystem::PreparedOpen> prepared;
  std::unique_ptr<ofsl::pal::filesystem::File> file;
  std::mutex mutex;
  std::condition_variable condition;
  bool block = false, entered = false, released = false;
  std::atomic<unsigned> calls{0};
};
ofsn_status_t commitRealFile(void* raw) {
  auto& state = *static_cast<RealFileCommit*>(raw);
  ++state.calls;
  if (state.block) {
    std::unique_lock lock(state.mutex);
    state.entered = true; state.condition.notify_all();
    if (!state.condition.wait_for(lock, std::chrono::seconds(5), [&] { return state.released; })) return OFSN_ERR_TIMEOUT;
  }
  return state.prepared->commit(&state.file);
}
void fileFenceVectors(const std::string& root, const std::string& catalogPath) {
  namespace runtime = ofsl::runtime;
  auto prepare = [](Fixture& fixture, runtime::OperationTicket* ticket, RealFileCommit* commit) {
    status(runtime::beginOperation(fixture.owner.data(), 32, fixture.context, uri, "filesystem.write", ticket),
        OFSN_OK, "真实文件竞争begin");
    runtime::FileOperationTarget target;
    status(ticket->fileTarget(&target), OFSN_OK, "真实文件竞争目标");
    status(target.provider->prepareOpen(target.resourceDomain, target.rootId, target.canonicalURI, true, &commit->prepared),
        OFSN_OK, "真实文件竞争prepare");
    check(std::filesystem::file_size(fixture.native + "/file.bin") == 8, "prepare不得截断真实原件");
  };
  {
    Fixture fixture(root + "-revoke-first", catalogPath);
    std::ofstream(fixture.native + "/file.bin", std::ios::binary) << "original";
    runtime::OperationTicket ticket; RealFileCommit commit; prepare(fixture, &ticket, &commit);
    uint64_t generation = 0;
    status(ofsn_grant_revoke_v1(fixture.authority.data(), 32, fixture.grant.data(), 32, 1, &generation),
        OFSN_OK, "真实文件撤销先赢");
    status(ticket.commit(commitRealFile, &commit), OFSN_ERR_PERMISSION_DENIED, "撤销后拒绝真实提交");
    check(commit.calls == 0 && !commit.file && std::filesystem::file_size(fixture.native + "/file.bin") == 8,
        "撤销赢零提交且真实文件不变");
  }
  {
    Fixture fixture(root + "-commit-first", catalogPath);
    std::ofstream(fixture.native + "/file.bin", std::ios::binary) << "original";
    runtime::OperationTicket ticket; RealFileCommit commit; commit.block = true; prepare(fixture, &ticket, &commit);
    ofsn_status_t committed = OFSN_ERR_INTERNAL, revoked = OFSN_ERR_INTERNAL;
    uint64_t generation = 0;
    std::thread committer([&] { committed = ticket.commit(commitRealFile, &commit); });
    bool entered = false;
    {
      std::unique_lock lock(commit.mutex);
      entered = commit.condition.wait_for(lock, std::chrono::seconds(5), [&] { return commit.entered; });
    }
    if (!entered) {
      { std::lock_guard lock(commit.mutex); commit.released = true; }
      commit.condition.notify_all(); committer.join();
      check(false, "真实文件commit未进入fence");
    }
    std::atomic<bool> revokeStarted{false}, revokeFinished{false};
    std::thread revoker([&] {
      revokeStarted = true;
      revoked = ofsn_grant_revoke_v1(fixture.authority.data(), 32, fixture.grant.data(), 32, 1, &generation);
      revokeFinished = true;
    });
    const auto deadline = std::chrono::steady_clock::now() + std::chrono::seconds(5);
    while (!revokeStarted && std::chrono::steady_clock::now() < deadline) std::this_thread::yield();
    std::this_thread::sleep_for(std::chrono::milliseconds(20));
    const bool waited = revokeStarted && !revokeFinished;
    { std::lock_guard lock(commit.mutex); commit.released = true; }
    commit.condition.notify_all(); committer.join(); revoker.join();
    check(waited, "真实Provider提交期间撤销必须等待同一fence");
    status(committed, OFSN_OK, "真实文件commit先赢");
    status(revoked, OFSN_OK, "真实文件提交后撤销");
    check(commit.calls == 1 && commit.file && std::filesystem::file_size(fixture.native + "/file.bin") == 0,
        "commit赢恰好一次真实截断并发布句柄");
  }
}
#endif
void publicFileErrorVectors(const std::string& root, const std::string& catalogPath) {
  Fixture fixture(root + "-public-errors",catalogPath);
  const auto source = fixture.request();
  const std::string content = "abc";
  uint64_t count = 777;
  status(ofsn_file_sync_write(fixture.context,fixture.owner.data(),32,bytes(source),source.size(),
      bytes(content),content.size(),&count),OFSN_OK,"公开错误向量建立真实文件");
  auto error = [&](ofsn_status_t actual, const char* expected, const char* message) {
    const auto* name = ofsn_status_name_get(actual);
    if (!name || std::strcmp(name,expected) != 0) {
      std::fprintf(stderr,"%s: code=%d name=%s expected=%s\n",message,actual,name ? name : "null",expected);
      throw std::runtime_error(message);
    }
  };
  std::array<uint8_t,16> output{};
  for (const auto& [path,expected] : std::vector<std::pair<std::string,const char*>>{
      {"datafile://root/missing","OFSN_FILESYSTEM_IO_ERR_OPEN_NOT_FOUND"},
      {"datafile://root/absent/child","OFSN_FILESYSTEM_IO_ERR_OPEN_NOT_FOUND"},
      {"datafile://root/file.bin/child","OFSN_FILESYSTEM_IO_ERR_OPEN_PARENT_NOT_DIRECTORY"}}) {
    const auto request = fixture.request(path);
    output.fill(0xa5); uint64_t length = 777;
    error(ofsn_file_sync_read(fixture.context,fixture.owner.data(),32,bytes(request),request.size(),
        output.data(),output.size(),&length),expected,"路径失败须保留规范化操作与原因");
    check(length == 777 && output[0] == 0xa5,"路径失败不发布长度或敏感字节");
    int32_t exists = -1;
    status(ofsn_file_sync_exists(fixture.context,fixture.owner.data(),32,bytes(request),request.size(),&exists),
        OFSN_OK,"不存在及非目录父路径的exists不抛出");
    check(exists == 0,"不可达文件exists为false");
  }
#ifdef _WIN32
  const auto restrictedPath = std::filesystem::path(fixture.native) / "file.bin";
  const auto attributes = GetFileAttributesW(restrictedPath.c_str());
  check(attributes != INVALID_FILE_ATTRIBUTES,"读取本夹具文件属性");
  {
    // 本夹具只读属性触发真实OS拒绝，析构恢复原属性。
    struct RestoreAttributes {
      std::filesystem::path path; DWORD flags;
      ~RestoreAttributes() { SetFileAttributesW(path.c_str(),flags); }
    } restore{restrictedPath,attributes};
    check(SetFileAttributesW(restrictedPath.c_str(),attributes | FILE_ATTRIBUTE_READONLY) != 0,"布置真实只读文件");
    count = 777;
    status(ofsn_file_sync_write(fixture.context,fixture.owner.data(),32,bytes(source),source.size(),
        bytes(content),content.size(),&count),OFSN_FILESYSTEM_IO_ERR_OPEN_ACCESS_DENIED,"OS访问拒绝不能折叠成OFSL授权拒绝");
    check(count == 777 && fixture.read() == content,"OS拒绝不发布count且不截断原文件");
  }
  check(GetFileAttributesW(restrictedPath.c_str()) == attributes,"本夹具文件属性已恢复");
#endif
#if defined(OFSL_TEST_NATIVE_FILE)
  std::filesystem::create_directory(fixture.native + "/directory");
  const auto directory = fixture.request("datafile://root/directory");
  output.fill(0xa5); uint64_t length = 777;
  error(ofsn_file_sync_read(fixture.context,fixture.owner.data(),32,bytes(directory),directory.size(),
      output.data(),output.size(),&length),"OFSN_FILESYSTEM_IO_ERR_READ_IS_DIRECTORY","目录整读失败定位read");
  check(length == 777 && output[0] == 0xa5,"目录整读不发布输出");
  const auto directoryWrite = fixture.request("datafile://root/directory","w");
  Token directoryToken{}; directoryToken.fill(0xa5); ofsn_file_t* directoryHandle = nullptr;
  error(ofsn_file_sync_open(fixture.context,fixture.owner.data(),32,bytes(directoryWrite),directoryWrite.size(),
      directoryToken.data(),32,&length,&directoryHandle),"OFSN_FILESYSTEM_IO_ERR_OPEN_IS_DIRECTORY","目录写打开须在截断前拒绝");
  check(!directoryHandle && directoryToken[0] == 0xa5 && length == 777,"目录写打开拒绝零资源输出");
  check(std::filesystem::is_directory(fixture.native + "/directory"),"目录写打开失败不改变类型");
  const auto directoryRead = fixture.request("datafile://root/directory","r");
  status(ofsn_file_sync_open(fixture.context,fixture.owner.data(),32,bytes(directoryRead),directoryRead.size(),
      directoryToken.data(),32,&length,&directoryHandle),OFSN_OK,"目录只读打开保持受管资源");
  const std::string directoryPosition = "null";
  length = 777;
  error(ofsn_file_handle_read(fixture.context,fixture.owner.data(),32,directoryHandle,directoryToken.data(),32,
      0,1,1,bytes(directoryPosition),directoryPosition.size(),output.data(),output.size(),&length),
      "OFSN_FILESYSTEM_IO_ERR_READ_IS_DIRECTORY","目录句柄不得读取目录内容");
  check(length == 777 && output[0] == 0xa5,"目录句柄读失败无输出");
  status(ofsn_file_handle_close(fixture.context,fixture.owner.data(),32,directoryHandle,directoryToken.data(),32),
      OFSN_OK,"目录只读句柄可关闭");
#endif
  const auto request = fixture.request(uri,"r");
  Token token{}; ofsn_file_t* handle = nullptr; uint64_t tokenLength = 0;
  status(ofsn_file_sync_open(fixture.context,fixture.owner.data(),32,bytes(request),request.size(),token.data(),32,
      &tokenLength,&handle),OFSN_OK,"只读真实文件打开");
  const std::string position = "null";
  count = 777;
  error(ofsn_file_handle_write(fixture.context,fixture.owner.data(),32,handle,token.data(),32,bytes(content),3,
      0,1,3,bytes(position),position.size(),&count),"OFSN_FILESYSTEM_IO_ERR_WRITE_BAD_DESCRIPTOR","只读描述符写入保留write原因");
  check(count == 777 && fixture.read() == content,"只读描述符写失败无有效count且原文件不变");
  status(ofsn_file_handle_close(fixture.context,fixture.owner.data(),32,handle,token.data(),32),OFSN_OK,"错误后正常关闭");
  output.fill(0xa5); uint64_t rejectedLength = 777;
  status(ofsn_file_handle_read(fixture.context,fixture.owner.data(),32,handle,token.data(),32,0,1,1,
      bytes(position),position.size(),output.data(),output.size(),&rejectedLength),OFSN_ERR_PERMISSION_DENIED,
      "已关闭token仍沿安全拒绝且不猜译OS错误");
  check(rejectedLength == 777 && output[0] == 0xa5,"已关闭资源拒绝零输出");
}
#ifdef _WIN32
class WindowsByteLock final {
  HANDLE handle = INVALID_HANDLE_VALUE;
  OVERLAPPED range{};
  bool locked = false;
public:
  explicit WindowsByteLock(const std::filesystem::path& path) {
    handle = CreateFileW(path.c_str(),GENERIC_READ | GENERIC_WRITE,
        FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,nullptr,OPEN_EXISTING,FILE_ATTRIBUTE_NORMAL,nullptr);
    check(handle != INVALID_HANDLE_VALUE,"打开本轮六字节文件的独立共享句柄");
  }
  WindowsByteLock(const WindowsByteLock&) = delete;
  WindowsByteLock& operator=(const WindowsByteLock&) = delete;
  ~WindowsByteLock() {
    if (locked) UnlockFileEx(handle,0,1,0,&range);
    if (handle != INVALID_HANDLE_VALUE) CloseHandle(handle);
  }
  void lock() {
    check(LockFileEx(handle,LOCKFILE_EXCLUSIVE_LOCK | LOCKFILE_FAIL_IMMEDIATELY,0,1,0,&range) != 0,"真实独占锁定首字节");
    locked = true;
  }
  void unlock() {
    check(UnlockFileEx(handle,0,1,0,&range) != 0,"解除本轮独占字节锁");
    locked = false;
  }
};
#endif
void systemIoFailureVectors(const std::string& root, const std::string& catalogPath) {
#ifdef _WIN32
  for (const bool failingWrite : {false,true}) {
    Fixture f(root + (failingWrite ? "-write-io-failure" : "-read-io-failure"),catalogPath);
    const std::string content = "abcdef", nullPosition = "null", positionZero = "\"0\"";
    const auto request = f.request(uri,"w"); Token companion{}; ofsn_file_t* handle = nullptr;
    uint64_t length = 777, count = 777;
    status(ofsn_file_sync_open(f.context,f.owner.data(),32,bytes(request),request.size(),companion.data(),32,&length,&handle),
        OFSN_OK,"系统I/O失败向量使用正式可读写句柄");
    std::array<uint8_t,16> output{}; output.fill(0xa5); const auto untouched = output;
    auto read = [&](ofsn_file_t* selected, const Token& token, const std::string& position, uint64_t requested = 1) {
      return ofsn_file_handle_read(f.context,f.owner.data(),32,selected,token.data(),32,0,requested,requested,
          bytes(position),position.size(),output.data(),output.size(),&length);
    };
    auto write = [&](ofsn_file_t* selected, const Token& token, const std::string& position, uint64_t requested = 1) {
      return ofsn_file_handle_write(f.context,f.owner.data(),32,selected,token.data(),32,bytes(content),content.size(),0,requested,
          content.size(),bytes(position),position.size(),&count);
    };
    status(write(handle,companion,positionZero,content.size()),OFSN_OK,"失败前正式句柄成功写入六字节");
    check(count == content.size(),"失败前write count有效");
    status(read(handle,companion,positionZero,content.size()),OFSN_OK,"失败前正式句柄成功读取");
    check(length == content.size() && std::memcmp(output.data(),content.data(),content.size()) == 0,"失败前read真实字节一致");
    WindowsByteLock locked(std::filesystem::path(f.native) / "file.bin"); locked.lock();
    output = untouched; length = 777; count = 777;
    if (failingWrite) status(write(handle,companion,nullPosition),OFSN_FILESYSTEM_IO_ERR_WRITE_BUSY,"独占字节锁触发真实系统write失败");
    else status(read(handle,companion,nullPosition),OFSN_FILESYSTEM_IO_ERR_READ_BUSY,"独占字节锁触发真实系统read失败");
    check(length == 777 && count == 777 && output == untouched,"系统I/O失败不得发布成功count或读取字节");
    locked.unlock();
    for (const auto& position : {positionZero,nullPosition}) {
      output = untouched; length = 777; count = 777;
      status(read(handle,companion,position),OFSN_ERR_PERMISSION_DENIED,"解锁后位置未知句柄仍拒绝显式或cursor读取");
      check(length == 777 && output == untouched,"位置未知读取拒绝保持输出哨兵");
      status(write(handle,companion,position),OFSN_ERR_PERMISSION_DENIED,"解锁后位置未知句柄仍拒绝显式或cursor写入");
      check(count == 777,"位置未知写入拒绝无有效count");
    }
    check(f.read() == content,"单字节锁失败及后续拒绝未改本向量六字节文件");
    Token freshCompanion{}; ofsn_file_t* fresh = nullptr;
    const auto freshRequest = f.request(uri,failingWrite ? "w" : "r");
    status(ofsn_file_sync_open(f.context,f.owner.data(),32,bytes(freshRequest),freshRequest.size(),freshCompanion.data(),32,&length,&fresh),
        OFSN_OK,"同文件新句柄不继承旧句柄的位置未知状态");
    if (failingWrite) {
      status(write(fresh,freshCompanion,nullPosition,content.size()),OFSN_OK,"同文件新句柄正常write");
      check(count == content.size(),"新句柄write返回真实count");
    }
    status(read(fresh,freshCompanion,positionZero,content.size()),OFSN_OK,"同文件新句柄正常read");
    check(length == content.size() && std::memcmp(output.data(),content.data(),content.size()) == 0,"新句柄正常I/O仅恢复新对象");
    status(ofsn_file_handle_close(f.context,f.owner.data(),32,fresh,freshCompanion.data(),32),OFSN_OK,"关闭新句柄");
    if (failingWrite) {
      uint64_t generation = 0;
      status(ofsn_grant_revoke_v1(f.authority.data(),32,f.grant.data(),32,1,&generation),OFSN_OK,"失败句柄纯cleanup前撤销grant");
      status(ofsn_file_handle_close(f.context,f.owner.data(),32,handle,companion.data(),32),OFSN_ERR_PERMISSION_DENIED,"失败句柄撤权后鉴权close仍拒绝");
      auto staleCompanion = companion;
      status(ofsn_resource_cleanup_v1(f.owner.data(),32,companion.data(),32),OFSN_OK,"系统write失败后仍可撤权纯cleanup");
      check(companion == Token{},"纯cleanup清零已回收companion");
      status(ofsn_resource_cleanup_v1(f.owner.data(),32,staleCompanion.data(),32),OFSN_ERR_PERMISSION_DENIED,"纯cleanup后旧companion不可复用");
      std::puts("Windows真实系统write失败、无有效count、位置未知停止读写及纯cleanup向量通过");
    } else {
      status(ofsn_file_handle_close(f.context,f.owner.data(),32,handle,companion.data(),32),OFSN_OK,"系统read失败后保留鉴权close");
      output = untouched; length = 777;
      status(read(handle,companion,positionZero),OFSN_ERR_PERMISSION_DENIED,"失败句柄close后不可复用");
      check(length == 777 && output == untouched,"close后拒绝保持输出哨兵");
      std::puts("Windows真实系统read失败、无有效count、位置未知停止读写及鉴权close向量通过");
    }
  }
#else
  (void)root; (void)catalogPath;
#endif
}
void fileBoundaryVectors(const std::string& root, const std::string& catalogPath) {
#ifdef _WIN32
  {
    Fixture alias(root + "-case",catalogPath,"datafile://root","datafile://root/Secret.bin","datafile://root/secret.bin");
    std::ofstream(alias.native + "/Secret.bin",std::ios::binary) << "sentinel";
    const auto request = alias.request("datafile://root/secret.bin");
    std::array<uint8_t,16> output{}; output.fill(0xa5); uint64_t length = 777, count = 777;
    status(ofsn_file_sync_read(alias.context,alias.owner.data(),32,bytes(request),request.size(),output.data(),output.size(),&length),
        OFSN_ERR_PERMISSION_DENIED,"deny精确长名不得用大小写alias读取");
    check(length == 777 && output[0] == 0xa5,"alias读取拒绝不输出敏感字节");
    const std::string content = "changed";
    status(ofsn_file_sync_write(alias.context,alias.owner.data(),32,bytes(request),request.size(),bytes(content),content.size(),&count),
        OFSN_ERR_PERMISSION_DENIED,"deny精确长名不得用大小写alias写入");
    check(count == 777,"alias写入拒绝无有效count");
    for (const auto& mode : {std::string("r"),std::string("w")}) {
      Token token{}; token.fill(0xa5); ofsn_file_t* handle = nullptr; length = 777;
      const auto open = alias.request("datafile://root/secret.bin",mode);
      status(ofsn_file_sync_open(alias.context,alias.owner.data(),32,bytes(open),open.size(),token.data(),32,&length,&handle),
          OFSN_ERR_PERMISSION_DENIED,"alias不得发布File handle");
      check(!handle && token[0] == 0xa5 && length == 777,"alias拒绝零handle零companion输出");
    }
    int32_t exists = -1;
    status(ofsn_file_sync_exists(alias.context,alias.owner.data(),32,bytes(request),request.size(),&exists),OFSN_OK,"alias exists权限映射");
    check(exists == 0,"alias exists不得泄露被deny对象");
    std::ifstream disk(alias.native + "/Secret.bin",std::ios::binary);
    check(std::string((std::istreambuf_iterator<char>(disk)),{}) == "sentinel","alias拒绝后真实磁盘字节不变");
  }
#endif
#if defined(OFSL_TEST_NATIVE_FILE)
  {
    Fixture app(root + "-appfile",catalogPath,"appfile://root",{},{},"[\"filesystem.read\"]");
    std::ofstream(app.native + "/file.bin",std::ios::binary) << "application";
    const auto request = app.request("appfile://root/file.bin");
    std::array<uint8_t,16> output{}; uint64_t length = 777, count = 777;
    status(ofsn_file_sync_read(app.context,app.owner.data(),32,bytes(request),request.size(),output.data(),output.size(),&length),OFSN_OK,"appfile正式read保留");
    check(length == 11 && std::memcmp(output.data(),"application",11) == 0,"appfile真实字节读取");
    const std::string writeScope = "[\"filesystem.write\"]"; Token grant{}; grant.fill(0xa5); uint64_t generation = 777; length = 777;
    status(ofsn_grant_issue_v1(app.authority.data(),32,app.owner.data(),32,app.rootUri.data(),app.rootUri.size(),OFSN_GRANT_SCOPE_SUBTREE,
        bytes(writeScope),writeScope.size(),now()+300000,grant.data(),32,&length,&generation),OFSN_ERR_PERMISSION_DENIED,"真实appfile策略不得签write grant");
    check(grant[0] == 0xa5 && length == 777 && generation == 777,"appfile grant拒绝零输出");
    status(ofsn_file_sync_write(app.context,app.owner.data(),32,bytes(request),request.size(),nullptr,0,&count),OFSN_ERR_PERMISSION_DENIED,"appfile真实syncWrite拒绝");
    check(count == 777,"appfile拒绝无有效count");
    const auto open = app.request("appfile://root/file.bin","w"); Token token{}; token.fill(0xa5); ofsn_file_t* handle = nullptr;
    status(ofsn_file_sync_open(app.context,app.owner.data(),32,bytes(open),open.size(),token.data(),32,&length,&handle),OFSN_ERR_PERMISSION_DENIED,"appfile真实syncOpen w拒绝");
    check(!handle && token[0] == 0xa5 && length == 777,"appfile拒绝无handle输出");
    std::ifstream disk(app.native + "/file.bin",std::ios::binary);
    check(std::string((std::istreambuf_iterator<char>(disk)),{}) == "application","appfile拒绝后真实磁盘字节不变");
  }
#else
  (void)root; (void)catalogPath;
#endif
}
}
int main(int argc,char** argv) {
  try {
    check(argc == 3,"需要本轮根目录和同候选catalog路径"); fileBoundaryVectors(argv[1],argv[2]);
    publicFileErrorVectors(argv[1],argv[2]);
#if defined(OFSL_TEST_NATIVE_FILE)
    fileFenceVectors(argv[1],argv[2]);
#endif
    systemIoFailureVectors(argv[1],argv[2]); Fixture f(argv[1],argv[2]);
    const auto path = f.request(); uint64_t count = 777, length = 777; int32_t exists = -1;
    status(ofsn_file_sync_exists(f.context,f.owner.data(),32,bytes(path),path.size(),&exists),OFSN_OK,"missing exists"); check(exists == 0,"missing返回false");
    status(ofsn_file_sync_write(f.context,f.owner.data(),32,bytes(path),path.size(),nullptr,0,&count),OFSN_OK,"零字节整文件写"); check(count == 0 && f.read().empty(),"零字节写应产生真实空文件");
    const std::string content = "abcdef";
    status(ofsn_file_sync_write(f.context,f.owner.data(),32,bytes(path),path.size(),bytes(content),content.size(),&count),OFSN_OK,"整文件write"); check(count == 6 && f.read() == content,"真实写入内容及count");
    status(ofsn_file_sync_write(f.context,f.owner.data(),32,bytes(path),path.size(),bytes(content),(std::numeric_limits<uint64_t>::max)(),&count),OFSN_ERR_INVALID_ARG,"过大参数在truncate之前拒绝"); check(f.read() == content,"参数拒绝不得truncate");
    status(ofsn_file_sync_exists(f.context,f.owner.data(),32,bytes(path),path.size(),&exists),OFSN_OK,"真实exists"); check(exists == 1,"已写文件存在");
    const auto originalGrant = f.grant; auto* originalContext = f.context;
    f.bind("[\"filesystem.read\"]");
    const auto onlyReadRequest = f.request(uri,"r"); Token onlyReadToken{}; ofsn_file_t* onlyReadHandle = nullptr;
    status(ofsn_file_sync_open(f.context,f.owner.data(),32,bytes(onlyReadRequest),onlyReadRequest.size(),onlyReadToken.data(),32,&length,&onlyReadHandle),OFSN_OK,"r仅需read授权");
    const auto deniedWriteRequest = f.request(uri,"w");
    status(ofsn_file_sync_open(f.context,f.owner.data(),32,bytes(deniedWriteRequest),deniedWriteRequest.size(),onlyReadToken.data(),32,&length,&onlyReadHandle),OFSN_ERR_PERMISSION_DENIED,"r授权不得打开w");
    status(ofsn_resource_cleanup_v1(f.owner.data(),32,onlyReadToken.data(),32),OFSN_OK,"无close授权仍可纯cleanup");
    status(ofsn_verified_context_destroy_v1(f.owner.data(),32,&f.context),OFSN_OK,"销毁只读Context");
    f.grant = originalGrant; f.context = originalContext; check(f.read() == content,"mode拒绝不得truncate");
    status(ofsn_file_sync_read(f.context,f.owner.data(),32,bytes(path),path.size(),nullptr,0,&length),OFSN_OK,"整文件probe"); check(length == 6,"probe精确大小");
    std::array<uint8_t,16> output{}; output.fill(0xa5);
    status(ofsn_file_sync_read(f.context,f.owner.data(),32,bytes(path),path.size(),output.data(),1,&length),OFSN_ERR_BUFFER_TOO_SMALL,"短输出"); check(length == 6 && output[0] == 0xa5,"短输出不读敏感bytes");
    const auto openRequest = f.request(uri,"r"); Token companion{}; ofsn_file_t* handle = nullptr;
    status(ofsn_file_sync_open(f.context,f.owner.data(),32,bytes(openRequest),openRequest.size(),companion.data(),31,&length,&handle),OFSN_ERR_BUFFER_TOO_SMALL,"open短companion"); check(handle == nullptr && length == 32,"短companion不得占slot");
    status(ofsn_file_sync_open(f.context,f.owner.data(),32,bytes(openRequest),openRequest.size(),companion.data(),32,&length,&handle),OFSN_OK,"r open");
    const std::string nullPosition = "null", positionZero = "\"0\"";
    auto read = [&](uint64_t requested, const std::string& position, uint64_t capacity = 16) {
      return ofsn_file_handle_read(f.context,f.owner.data(),32,handle,companion.data(),32,0,requested,requested,bytes(position),position.size(),output.data(),capacity,&length);
    };
    auto incorrectOwner = f.owner; incorrectOwner[0] ^= 1;
    status(ofsn_file_handle_read(f.context,incorrectOwner.data(),32,handle,companion.data(),32,0,1,1,
        bytes(nullPosition),nullPosition.size(),output.data(),16,&length),OFSN_ERR_PERMISSION_DENIED,"跨owner拒绝");
    ofsn_context_t* rebound = nullptr;
    status(ofsn_verified_context_bind_v1(f.authority.data(),32,f.owner.data(),32,f.grant.data(),32,1,&rebound),OFSN_OK,"同grant创建新Context");
    status(ofsn_file_handle_read(rebound,f.owner.data(),32,handle,companion.data(),32,0,1,1,
        bytes(nullPosition),nullPosition.size(),output.data(),16,&length),OFSN_ERR_PERMISSION_DENIED,"handle不得跨Context");
    status(ofsn_verified_context_destroy_v1(f.owner.data(),32,&rebound),OFSN_OK,"释放新Context");
    {
      constexpr uint64_t overBudget = 32u * 1024u * 1024u;
      std::vector<uint8_t> guestBuffer(static_cast<size_t>(overBudget),0xa5); length = 777;
      status(ofsn_file_handle_read(f.context,f.owner.data(),32,handle,companion.data(),32,0,overBudget,overBudget,
          bytes(nullPosition),nullPosition.size(),guestBuffer.data(),overBudget,&length),OFSN_ERR_RESOURCE_EXHAUSTED,"Core staging须计原Runtime预算");
      check(length == 777 && guestBuffer[0] == 0xa5,"预算拒绝无输出无敏感read");
    }
    status(read(2,nullPosition,1),OFSN_ERR_BUFFER_TOO_SMALL,"handle短buffer");
    status(read(2,nullPosition),OFSN_OK,"cursor首次读取"); check(length == 2 && std::memcmp(output.data(),"ab",2) == 0,"短buffer不得推进cursor");
    status(read(1,positionZero),OFSN_OK,"绝对读取"); check(length == 1 && output[0] == 'a',"position绝对寻址");
    status(read(2,nullPosition),OFSN_OK,"cursor继续读取"); check(length == 2 && std::memcmp(output.data(),"cd",2) == 0,"position不得改cursor");
    status(read(8,nullPosition),OFSN_OK,"短读到EOF"); check(length == 2 && std::memcmp(output.data(),"ef",2) == 0,"短读准确count");
    status(read(2,nullPosition),OFSN_OK,"EOF"); check(length == 0,"EOF零count");
    status(read(0,nullPosition),OFSN_OK,"零字节handle读"); check(length == 0,"零字节读取count");
    count = 777;
    status(ofsn_file_handle_write(f.context,f.owner.data(),32,handle,companion.data(),32,bytes(content),6,0,1,6,bytes(positionZero),positionZero.size(),&count),OFSN_FILESYSTEM_IO_ERR_WRITE_BAD_DESCRIPTOR,"r handle不能write"); check(count == 777,"拒绝无有效count");
    Token forged = companion; forged[0] ^= 1;
    status(ofsn_file_handle_close(f.context,f.owner.data(),32,handle,forged.data(),32),OFSN_ERR_PERMISSION_DENIED,"错误companion拒绝close");
#if defined(OFSL_TEST_NATIVE_FILE)
    std::filesystem::rename(f.native+"/file.bin",f.native+"/moved.bin"); std::ofstream(f.native+"/file.bin") << "replacement";
    status(read(6,positionZero),OFSN_OK,"rename保持对象"); check(length == 6 && std::memcmp(output.data(),"abcdef",6) == 0,"handle不得重开替换URI");
#endif
    status(ofsn_file_handle_close(f.context,f.owner.data(),32,handle,companion.data(),32),OFSN_OK,"鉴权close");
    status(read(1,positionZero),OFSN_ERR_PERMISSION_DENIED,"close后拒绝stale handle");
    const auto writeRequest = f.request(uri,"w");
    const auto beforeWrite = f.read();
    for (unsigned i = 0; i < 129; ++i) {
      status(ofsn_file_sync_open(f.context,f.owner.data(),32,bytes(writeRequest),writeRequest.size(),companion.data(),31,&length,&handle),OFSN_ERR_BUFFER_TOO_SMALL,"重复probe不得预留slot或truncate");
    }
    check(f.read() == beforeWrite,"w probe不得truncate");
    status(ofsn_file_sync_open(f.context,f.owner.data(),32,bytes(writeRequest),writeRequest.size(),companion.data(),32,&length,&handle),OFSN_OK,"w open truncate"); check(f.read().empty(),"成功w必须truncate");
    status(ofsn_file_handle_write(f.context,f.owner.data(),32,handle,companion.data(),32,bytes(content),6,1,3,6,bytes(nullPosition),nullPosition.size(),&count),OFSN_OK,"buffer offset写"); check(count == 3 && f.read() == "bcd","offset为caller buffer偏移");
    status(ofsn_file_handle_write(f.context,f.owner.data(),32,handle,companion.data(),32,bytes(content),6,6,1,6,bytes(nullPosition),nullPosition.size(),&count),OFSN_ERR_INVALID_ARG,"buffer范围拒绝"); check(f.read() == "bcd","范围拒绝零写入");
    std::vector<Token> retained(127);
    for (auto& token : retained) {
      ofsn_file_t* extra = nullptr;
      status(ofsn_file_sync_open(f.context,f.owner.data(),32,bytes(openRequest),openRequest.size(),token.data(),32,&length,&extra),OFSN_OK,"每owner128资源额度");
    }
    Token overflow{}; overflow.fill(0xa5); ofsn_file_t* extra = nullptr; length = 777;
    status(ofsn_file_sync_open(f.context,f.owner.data(),32,bytes(writeRequest),writeRequest.size(),overflow.data(),32,&length,&extra),OFSN_ERR_RESOURCE_EXHAUSTED,"第129个资源在truncate前拒绝");
    check(!extra && overflow[0] == 0xa5 && length == 777 && f.read() == "bcd","quota拒绝零输出零业务副作用");
    for (auto& token : retained) status(ofsn_resource_cleanup_v1(f.owner.data(),32,token.data(),32),OFSN_OK,"纯cleanup回收quota");
    uint64_t generation = 0; status(ofsn_grant_revoke_v1(f.authority.data(),32,f.grant.data(),32,1,&generation),OFSN_OK,"撤销grant");
    count = 777;
    status(ofsn_file_handle_write(f.context,f.owner.data(),32,handle,companion.data(),32,bytes(content),6,0,1,6,bytes(nullPosition),nullPosition.size(),&count),OFSN_ERR_PERMISSION_DENIED,"撤权后write拒绝"); check(count == 777,"撤权拒绝count保持");
    status(ofsn_file_handle_close(f.context,f.owner.data(),32,handle,companion.data(),32),OFSN_ERR_PERMISSION_DENIED,"撤权后敏感close拒绝");
    exists = -1; status(ofsn_file_sync_exists(f.context,f.owner.data(),32,bytes(path),path.size(),&exists),OFSN_OK,"显式exists权限拒绝映射"); check(exists == 0,"denied exists返回false");
    status(ofsn_resource_cleanup_v1(f.owner.data(),32,companion.data(),32),OFSN_OK,"撤权后纯cleanup");
    status(ofsn_verified_context_destroy_v1(f.owner.data(),32,&f.context),OFSN_OK,"撤权后清理Context");
    std::puts("七同步API正式生成C ABI与真实Provider向量通过"); return 0;
  } catch (const std::exception& error) { std::fprintf(stderr,"失败：%s\n",error.what()); return 1; }
}
