// @aiep ofsl-runtime-authorization-system-development-plan#feature/host
#include "ofsn_policy_host.hpp"
#include "ofsn_linux_d05_activation_internal.hpp"
#if defined(__linux__)
#include "ofsn_authority_state.hpp"
#include "ofsn_utf8.h"
#include <algorithm>
#include <exception>
#include <filesystem>
#include <limits>
#include <time.h>
#include <utility>
#endif
#include <set>
#include <new>
#if defined(__EMSCRIPTEN__)
#include <emscripten.h>
#include <mutex>
#endif
namespace ofsl::runtime::policy {
#if defined(__EMSCRIPTEN__)
namespace { EM_JS(int, verifiedBrowserClock, (int opfsOnly), {
  try {
    const pageHost = typeof window === 'object' && typeof document === 'object';
    const workerHost = typeof DedicatedWorkerGlobalScope === 'function'
      && typeof self === 'object' && self instanceof DedicatedWorkerGlobalScope;
    if ((!pageHost && !workerHost) || typeof navigator !== 'object'
        || typeof performance !== 'object' || typeof performance.now !== 'function') return 0;
    if (workerHost) {
      const bridge = opfsOnly ? Module['ofslOpfsBrokerLifecycle'] : (Module['ofslDatabaseWorkerLifecycle'] || Module['ofslOpfsBrokerLifecycle']);
      if (!bridge || bridge.bound !== true || bridge.suspended !== false || bridge.revoked === true
          || typeof bridge.subscribe !== 'function') return 0;
    }
    const ua = typeof navigator.userAgent === 'string' ? navigator.userAgent : "";
    const platform = typeof navigator.platform === 'string' ? navigator.platform : "";
    const desktopHost = (platform === 'Win32' && /Windows NT/.test(ua))
      || ((platform === 'Linux x86_64' || platform === 'Linux aarch64' || platform === 'Linux i686')
          && /Linux/.test(ua) && !/Android/.test(ua));
    if (!desktopHost || !Number.isFinite(performance.now())) return 0;
    // 准入已核实的 Windows/Linux 桌面 Chromium/Chrome、Microsoft Edge 与 Firefox 主流版本，拒绝未核实浏览器与版本漂移。
    if (new RegExp("(?:^|[ ])(?:OPR|SamsungBrowser|SeaMonkey)/", "i").test(ua)) return 0;
    if (new RegExp("(?:^|[ ])Edg(?:A|iOS|e)?/").test(ua)) {
      const edgeMatch = new RegExp("(?:^|[ ])Edg/([0-9]+)[.][0-9]+[.][0-9]+[.][0-9]+(?:[ ]|$)").exec(ua);
      return edgeMatch && Number(edgeMatch[1]) >= 120 ? 1 : 0;
    }
    const chromiumMatch = new RegExp("(?:^|[ ])(?:HeadlessChrome|Chrome|Chromium)/([0-9]+)[.][0-9]+[.][0-9]+[.][0-9]+(?:[ ]|$)").exec(ua);
    if (chromiumMatch) return Number(chromiumMatch[1]) >= 120 ? 1 : 0;
    const firefoxMatch = new RegExp("(?:^|[ ])Gecko/[0-9]+(?:[ ][^ ]+)*[ ]Firefox/([0-9]+)[.][0-9]+(?:[ ]|$)").exec(ua);
    if (firefoxMatch) return Number(firefoxMatch[1]) >= 120 ? 1 : 0;
    return 0;
  } catch (error) {
    return 0;
  }
});
EM_JS(void, installPolicyLifecycle, (uintptr_t callback), {
  let suspended = false;
  const suspend = (event) => {
    if (event.type !== 'visibilitychange' || document.hidden) wasmTable.get(callback)();
  };
  const workerHost = typeof DedicatedWorkerGlobalScope === 'function'
    && typeof self === 'object' && self instanceof DedicatedWorkerGlobalScope;
  const revoke = (event) => {
    if (event && event.type === 'visibilitychange' && !document.hidden) return;
    if (suspended) return;
    suspended = true;
    wasmTable.get(callback)();
  };
  // 闭包只负责订阅生命周期；真正失活由原C++ authority fence完成。
  if (workerHost) {
    const bridge = Module['ofslDatabaseWorkerLifecycle'] || Module['ofslOpfsBrokerLifecycle'];
    if (!bridge || bridge.bound !== true || bridge.suspended !== false || bridge.revoked === true) return;
    Module['ofslPolicyLifecycle'] = revoke;
    Module['ofslPolicyLifecycleCleanup'] = bridge.subscribe(revoke);
    return;
  }
  Module['ofslPolicyLifecycle'] = suspend;
  document.addEventListener('visibilitychange', suspend);
  document.addEventListener('freeze', suspend);
  window.addEventListener('pagehide', suspend);
});
EM_JS(void, removePolicyLifecycle, (), {
  const suspend = Module['ofslPolicyLifecycle'];
  if (!suspend) return;
  const cleanup = Module['ofslPolicyLifecycleCleanup'];
  if (typeof cleanup === 'function') cleanup();
  if (typeof document === 'object' && typeof window === 'object') {
    document.removeEventListener('visibilitychange', suspend);
    document.removeEventListener('freeze', suspend);
    window.removeEventListener('pagehide', suspend);
  }
  delete Module['ofslPolicyLifecycleCleanup'];
  delete Module['ofslPolicyLifecycle'];
});
void suspendPolicies() { invalidateManagedAuthoritiesForSuspend(); }
struct BrowserLifecycle final {
  BrowserLifecycle() { installPolicyLifecycle(reinterpret_cast<uintptr_t>(&suspendPolicies)); }
  ~BrowserLifecycle() { removePolicyLifecycle(); }
};
std::shared_ptr<void> browserLifecycle() {
  static std::mutex m; static std::weak_ptr<BrowserLifecycle> current;
  std::lock_guard lock(m); auto lifecycle = current.lock();
  if (!lifecycle) { lifecycle = std::make_shared<BrowserLifecycle>(); current = lifecycle; }
  return lifecycle;
}
}
#endif

static bool validRootIdBytes(const char* value, uint64_t length) noexcept {
  if (value == nullptr || length == 0 || length > 64 || value[0] < 'a' || value[0] > 'z') return false;
  for (uint64_t index = 1; index < length; ++index) {
    const auto character = static_cast<unsigned char>(value[index]);
    if ((character < 'a' || character > 'z') && (character < '0' || character > '9')
        && character != '_' && character != '-') return false;
  }
  return true;
}

// 准备真实根与有限宿主租约；JSON字段不构成身份或隔离证明。
ofsn_status_t prepareTrustedApplicationHost(std::string_view providerId, const Json& roots,
    PreparedHost* result) noexcept {
  if (!result) return OFSN_ERR_NULL_PTR;
  if (result->provider || !result->roots.empty()) return OFSN_ERR_BUSY;
  try {
    if (roots.kind != Json::Kind::Array || roots.array.empty() || roots.array.size() > 64) fail();
    const bool windows = providerId == "windows-native-file-v1";
    const bool browser = providerId == "browser-volatile-fs-v1";
    const bool linuxNative = providerId == "linux-native-file-v1";
    const bool macosNative = providerId == "macos-native-file-v1";
    if (!windows && !browser && !linuxNative && !macosNative) fail(OFSN_ERR_NOT_SUPPORTED);
#if defined(__linux__) && !defined(__ANDROID__) && !defined(__EMSCRIPTEN__) && defined(CLOCK_BOOTTIME)
    if (linuxNative) {
      timespec now{};
      if (clock_gettime(CLOCK_BOOTTIME, &now) != 0 || now.tv_sec < 0 || now.tv_nsec < 0
          || now.tv_nsec >= 1000000000 || (now.tv_sec == 0 && now.tv_nsec < 1000000)) fail(OFSN_ERR_NOT_SUPPORTED);
    }
#else
    if (linuxNative) fail(OFSN_ERR_NOT_SUPPORTED);
#endif
#if !defined(__APPLE__) || defined(__EMSCRIPTEN__)
    if (macosNative) fail(OFSN_ERR_NOT_SUPPORTED);
#endif
#if defined(__EMSCRIPTEN__)
    if (!browser || !verifiedBrowserClock(0)) fail(OFSN_ERR_NOT_SUPPORTED);
#endif
    PreparedHost prepared; std::vector<pal::filesystem::RootConfig> configs; std::set<std::string> ids;
    for (const auto& item : roots.array) {
      const bool isPlatform = item.at("resourceDomain").string() == "platform";
      if (!isPlatform && (windows || linuxNative || macosNative)) item.shape({"rootId","resourceDomain","uriRoot","nativePath"}); else item.shape({"rootId","resourceDomain","uriRoot"});
      pal::filesystem::RootConfig config;
      config.rootId = item.at("rootId").string(); config.resourceDomain = item.at("resourceDomain").string();
      config.uriRoot = item.at("uriRoot").string();
      if (!validRootIdBytes(config.rootId.data(), config.rootId.size())
          || !ids.insert(config.rootId).second) fail();
      if (config.resourceDomain.empty() || config.resourceDomain.size() > 4096 || config.uriRoot.size() > 16384
          || (isPlatform ? !isPlatformManagedRootUri(config.uriRoot.data(), config.uriRoot.size()) : !pal::filesystem::validUri(config.uriRoot))) fail();
      for (unsigned char c : config.resourceDomain) if (c < 0x20 || c == 0x7f) fail();
      if (!isPlatform && (windows || linuxNative || macosNative)) {
        config.nativePath = item.at("nativePath").string();
        if (config.nativePath.empty() || config.nativePath.size() > 16384 || config.nativePath.find('\0') != std::string::npos) fail();
      }
      prepared.roots.push_back({config.resourceDomain, config.rootId, config.uriRoot, true});
      if (!isPlatform) configs.push_back(std::move(config));
    }
    if (!configs.empty()) { const auto status = pal::filesystem::prepareProvider(providerId, configs, &prepared.provider);
      if (status != OFSN_OK) return status; }
    prepared.rootConfigs = std::move(configs);
#if defined(_WIN32)
    prepared.trustedTime = true;
#elif defined(__EMSCRIPTEN__)
    prepared.trustedTime = true;
    prepared.lifecycle = browserLifecycle();
#elif defined(__APPLE__) && !defined(__EMSCRIPTEN__)
    prepared.trustedTime = macosNative;
#elif defined(__linux__) && !defined(__ANDROID__) && defined(CLOCK_BOOTTIME)
    prepared.trustedTime = linuxNative;
#endif
    *result = std::move(prepared); return OFSN_OK;
  } catch (const Failure& failure) { return failure.status; }
  catch (const std::bad_alloc&) { return OFSN_ERR_RESOURCE_EXHAUSTED; }
  catch (...) { return OFSN_ERR_INTERNAL; }
}
}

using namespace ofsl::runtime;
using namespace ofsl::runtime::policy;

#if defined(OFSN_LINUX_D05_PLATFORM_ENABLED)
namespace ofsl::runtime::linux_d05 {
namespace {

template<class Action> ofsn_status_t activationBoundary(Action&& action) noexcept {
  if (authorityCallbackActive) return OFSN_ERR_BUSY;
  policy::AuditDrain auditDrain;
  try { return action(); }
  catch (const Failure& failure) { return failure.status; }
  catch (...) { return statusFromException(std::current_exception()); }
}

bool hasTrustedBootClock() noexcept {
#if defined(CLOCK_BOOTTIME)
  timespec now{};
  return clock_gettime(CLOCK_BOOTTIME, &now) == 0 && now.tv_sec >= 0 && now.tv_nsec >= 0
      && now.tv_nsec < 1000000000 && (now.tv_sec != 0 || now.tv_nsec >= 1000000);
#else
  return false;
#endif
}

bool pathIsStrictDescendant(const std::filesystem::path& child,
    const std::filesystem::path& parent) noexcept {
  auto childPart = child.begin();
  auto parentPart = parent.begin();
  for (; parentPart != parent.end(); ++parentPart, ++childPart)
    if (childPart == child.end() || *childPart != *parentPart) return false;
  return childPart != child.end();
}

}  // namespace

struct PreparedGuest::State final {
  std::shared_ptr<AuthorityState> authority;
  policy::ActivationLease activation;
  ofsl::ofstd::TextStorage rootNativePath;
  PreparedDatabaseInfo databaseInfo;
};

PreparedGuest::PreparedGuest() noexcept = default;
PreparedGuest::PreparedGuest(std::unique_ptr<State> state) noexcept : state_(std::move(state)) {}
PreparedGuest::PreparedGuest(PreparedGuest&& other) noexcept = default;
PreparedGuest& PreparedGuest::operator=(PreparedGuest&& other) noexcept = default;
PreparedGuest::~PreparedGuest() = default;

const PreparedDatabaseInfo& PreparedGuest::database() const noexcept {
  static const PreparedDatabaseInfo empty{};
  return state_ ? state_->databaseInfo : empty;
}

ofsn_status_t prepareProtectedGuest(ProtectedReadyProof&& proof, PreparedGuest* out) noexcept {
  if (out) *out = PreparedGuest{};
  if (proof.consumed_) return OFSN_ERR_PERMISSION_DENIED;
  proof.consumed_ = true;
  auto configBytes = std::move(proof.configBytes_);
  if (!out) return OFSN_ERR_NULL_PTR;
  if (configBytes.empty()) return OFSN_ERR_INVALID_ARG;
  if (configBytes.size() > kMaximumActivationConfigBytes) return OFSN_ERR_RESOURCE_EXHAUSTED;

  return activationBoundary([&] {
    policy::ActivationLease activation;
    auto status = policy::reserveAuthorityActivation(activation); if (status != OFSN_OK) return status;
    const auto value = parse(reinterpret_cast<const uint8_t*>(configBytes.data()),configBytes.size(),
        kMaximumActivationConfigBytes,32,Limits{}.policyWorkingBytes);
    value.shape({"schemaVersion","targetId","limits","roots","initialization","databaseMappings"});
    if (value.at("schemaVersion").string() != "1") fail();
    if (value.at("targetId").string() != kD05TargetId) return OFSN_ERR_NOT_SUPPORTED;
    const auto& initialization = value.at("initialization"); initialization.shape({"mode"});
    if (initialization.at("mode").string() != "new_volatile_epoch") return OFSN_ERR_NOT_SUPPORTED;

    auto authority = std::make_shared<AuthorityState>(); authority->managed = std::make_shared<ManagedState>();
    auto& managed = *authority->managed;
    managed.limits = parseLimits(value.at("limits"));
    managed.targetId = ofsl::ofstd::TextStorage(kD05TargetId);

    const auto& roots = value.at("roots");
    if (roots.kind != Json::Kind::Array || roots.array.size() != 1) fail();
    const auto& root = roots.array.front();
    root.shape({"rootId","resourceDomain","uriRoot","nativePath"});
    const auto& rootId = root.at("rootId").string();
    const auto& resourceDomain = root.at("resourceDomain").string();
    const auto& rootUri = root.at("uriRoot").string();
    const auto& rootNativePath = root.at("nativePath").string();
    if (!policy::validRootIdBytes(rootId.data(), rootId.size())
        || resourceDomain.size() > managed.limits.identityBytes
        || !validIdentityText(resourceDomain.data(),resourceDomain.size())
        || rootUri.size() > managed.limits.uriBytes || !canonicalResourceURI(rootUri)
        || !ofsl::pal::filesystem::validUri(rootUri)) fail();
    const auto rootSegments = static_cast<uint64_t>(std::count(rootUri.begin(),rootUri.end(),'/'));
    if (!rootSegments || rootSegments - 1 > managed.limits.selectorPathSegments)
      return OFSN_ERR_RESOURCE_EXHAUSTED;
    if (rootNativePath.empty() || rootNativePath.size() > 16384
        || rootNativePath.find('\0') != ofsl::ofstd::TextStorage::npos
        || !is_valid_utf8(reinterpret_cast<const uint8_t*>(rootNativePath.data()),rootNativePath.size())) fail();
    const auto base = std::filesystem::path{std::u8string(rootNativePath.begin(),rootNativePath.end())};
    if (!base.is_absolute()) fail();
    for (const auto& part : base) if (part == "." || part == "..") fail();
    const auto normalizedBase = base.lexically_normal();
    if (base.native() != normalizedBase.native()) fail();
    // 该selector只用于数据库授权范围；D05不创建filesystem Provider，也不启用filesystem动作。
    managed.roots.push_back(FileSelector{resourceDomain,rootId,rootUri,true});

    policy::loadD05PolicyCatalog(managed);
    bool hasDatabaseAction = false;
    for (auto& [id,definition] : managed.definitions) {
      (void)id;
      if (definition.unit == "database" && !definition.verification && definition.managedAction)
        hasDatabaseAction = true;
      else if (definition.unit != "database") definition.managedAction = false;
    }
    if (!hasDatabaseAction) return OFSN_ERR_NOT_SUPPORTED;

    const auto& mappings = value.at("databaseMappings");
    if (mappings.kind != Json::Kind::Array || mappings.array.size() != 1) fail();
    const auto& item = mappings.array.front();
    item.shape({"logicalDatabaseId","resourceDomain","rootId","uri","accessMode","backend","schemaVersion","catalog"});
    DatabaseMapping mapping{};
    mapping.logicalId = item.at("logicalDatabaseId").string();
    mapping.resourceDomain = item.at("resourceDomain").string();
    mapping.rootId = item.at("rootId").string();
    mapping.uri = item.at("uri").string();
    const auto& accessMode = item.at("accessMode").string();
    if (accessMode == "READ_WRITE") mapping.writable = true;
    else if (accessMode != "READ_ONLY") fail();
    if (item.at("backend").string() != "sqlite") return OFSN_ERR_NOT_SUPPORTED;
    const auto schemaVersion = item.at("schemaVersion").number();
    if (!schemaVersion || schemaVersion > (std::numeric_limits<std::uint32_t>::max)()) fail();
    mapping.schemaVersion = static_cast<std::uint32_t>(schemaVersion);
    mapping.catalog = parseDatabaseCatalog(item.at("catalog"),managed.limits,mapping.schemaVersion);
    mapping.catalogBytes = mapping.catalog->retainedBytes;
    if (mapping.logicalId.empty() || mapping.logicalId.size() > 64
        || !validIdentityText(mapping.logicalId.data(),mapping.logicalId.size())
        || mapping.resourceDomain != resourceDomain || mapping.rootId != rootId
        || mapping.resourceDomain.size() > managed.limits.identityBytes
        || mapping.uri.size() > managed.limits.uriBytes || !canonicalResourceURI(mapping.uri)
        || !ofsl::pal::filesystem::validUri(mapping.uri)) fail();
    if (mapping.uri.size() <= rootUri.size() || mapping.uri.compare(0,rootUri.size(),rootUri) != 0
        || mapping.uri[rootUri.size()] != '/') fail();
    const auto uriSegments = static_cast<uint64_t>(std::count(mapping.uri.begin(),mapping.uri.end(),'/'));
    if (!uriSegments || uriSegments - 1 > managed.limits.selectorPathSegments)
      return OFSN_ERR_RESOURCE_EXHAUSTED;

    const auto relativeText = mapping.uri.substr(rootUri.size()+1);
    const auto relative = std::filesystem::path{std::u8string(relativeText.begin(),relativeText.end())};
    if (relative.empty() || relative.is_absolute()) fail();
    for (const auto& part : relative) if (part == "." || part == "..") fail();
    const auto path = (normalizedBase / relative).lexically_normal();
    if (!pathIsStrictDescendant(path,normalizedBase)) fail();
    // 这里只做受保护配置的URI到路径词法映射；H须在activate前按R07核验root、主库、sidecar和mount。
    const auto encodedPath = path.u8string();
    mapping.nativePath.assign(reinterpret_cast<const char*>(encodedPath.data()),encodedPath.size());
    if (mapping.nativePath.empty() || mapping.nativePath.size() > 16384) fail();
    managed.databaseMappings.push_back(std::move(mapping));

    if (!hasTrustedBootClock()) return OFSN_ERR_NOT_SUPPORTED;
    managed.trustedTime = true;
    uint64_t wall = 0, elapsed = 0;
    if (!trustedNow(managed,&wall,&elapsed)) return OFSN_ERR_NOT_SUPPORTED;
    managed.policyEpoch = policy::createD05RandomUuid();
    managed.managerEpoch = policy::createD05RandomUuid();
    managed.runtimeDomainId = policy::createD05RandomUuid();
    auto initial = std::make_shared<Snapshot>();
    initial->targetId = managed.targetId;
    initial->policyEpoch = managed.policyEpoch;
    initial->compatibilityId = managed.compatibilityId;
    initial->revision = 1;
    managed.snapshot = std::move(initial);
    requireAudit(managed);

    auto pending = std::make_unique<PreparedGuest::State>();
    pending->authority = std::move(authority);
    pending->rootNativePath = rootNativePath;
    pending->activation = std::move(activation);
    const auto& storedMapping = managed.databaseMappings.front();
    pending->databaseInfo = PreparedDatabaseInfo{
      storedMapping.logicalId,storedMapping.resourceDomain,storedMapping.rootId,managed.roots.front().uri,
      storedMapping.uri,pending->rootNativePath,storedMapping.nativePath,storedMapping.schemaVersion,storedMapping.writable,
      managed.limits.maxSessionTtlMs,managed.limits.maxGrantTtlMs,managed.limits.contextsPerOwner};
    *out = PreparedGuest(std::move(pending));
    return OFSN_OK;
  });
}

ofsn_status_t activateProtectedGuest(PreparedGuest&& prepared, ActivationResult* out) noexcept {
  if (out) *out = ActivationResult{};
  auto state = std::move(prepared.state_);
  if (!out) return OFSN_ERR_NULL_PTR;
  if (!state || !state->authority || !state->authority->managed) return OFSN_ERR_PERMISSION_DENIED;
  return activationBoundary([&] {
    const auto authority = state->authority;
    const auto& managed = *authority->managed;
    if (authority->fileProvider || authority->hostLifecycle || managed.roots.size() != 1
        || managed.databaseMappings.size() != 1 || !managed.snapshot || managed.snapshot->revision != 1
        || !managed.snapshot->groups.empty() || !managed.snapshot->bindings.empty())
      return OFSN_ERR_INTERNAL;
    if (managed.compatibilityId.size() != out->compatibilityId.size()
        || std::any_of(managed.compatibilityId.begin(),managed.compatibilityId.end(),[](char c) {
          return !((c >= '0' && c <= '9') || (c >= 'a' && c <= 'f'));
        })) return OFSN_ERR_INTERNAL;
    ActivationResult result{};
    std::copy(managed.compatibilityId.begin(),managed.compatibilityId.end(),result.compatibilityId.begin());
    const auto status = policy::registerAuthority(authority,state->activation,result.authority.data());
    if (status != OFSN_OK) return status;
    *out = result;
    state.reset();
    return OFSN_OK;
  });
}

}  // namespace ofsl::runtime::linux_d05
#endif

#include "ofsn_authority_state.hpp"
#include "ofsn_internal_sha256.hpp"
#include <array>
#include <atomic>
#include <cstring>
#include <mutex>

namespace ofsl::runtime::policy {
namespace {

#if defined(__EMSCRIPTEN__) && defined(OFSL_WASMFS_OPFS_ENABLED) && defined(__EMSCRIPTEN_PTHREADS__)
// 校验 OPFS Broker Dedicated Worker、SyncAccessHandle 与非同源 guestOrigin（绝不被 database bridge 遮蔽）。
EM_JS(int, verifiedBrowserOpfsBrokerHost, (const char* expectedOrigin, uint64_t expectedLen), {
  if (typeof DedicatedWorkerGlobalScope !== 'function' || typeof self !== 'object'
      || !(self instanceof DedicatedWorkerGlobalScope) || self.crossOriginIsolated !== true) return 0;
  if (typeof navigator !== 'object' || !navigator || !navigator.storage
      || typeof navigator.storage.getDirectory !== 'function') return 0;
  if (typeof FileSystemFileHandle !== 'function' || !FileSystemFileHandle.prototype
      || typeof FileSystemFileHandle.prototype.createSyncAccessHandle !== 'function') return 0;
  if (typeof self.location !== 'object' || !self.location || typeof self.location.origin !== 'string'
      || self.location.origin.length === 0 || self.location.origin === 'null') return 0;
  const bridge = Module && Module['ofslOpfsBrokerLifecycle'];
  if (!bridge || bridge.bound !== true || bridge.suspended !== false || bridge.revoked === true
      || bridge.isolatedBrokerOrigin !== true || typeof bridge.subscribe !== 'function'
      || typeof bridge.brokerOrigin !== 'string') return 0;
  const expected = UTF8ToString(expectedOrigin, Number(expectedLen));
  if (expected !== self.location.origin || bridge.brokerOrigin !== self.location.origin) return 0;
  if (typeof bridge.guestOrigin !== 'string' || bridge.guestOrigin.length === 0
      || bridge.guestOrigin === 'null' || bridge.guestOrigin === self.location.origin) return 0;
  return 1;
});
// 按 authority 独立向 ofslOpfsBrokerLifecycle 注册退订句柄，杜绝全局单例与一次性 suspended 闭包。
EM_JS(int, subscribeOpfsBrokerLifecycle, (uint32_t subId, uintptr_t callback), {
  const bridge = Module && Module['ofslOpfsBrokerLifecycle'];
  if (!bridge || bridge.bound !== true || bridge.suspended !== false || bridge.revoked === true
      || typeof bridge.subscribe !== 'function') return 0;
  const map = Module['ofslOpfsLifecycleCleanups'] || (Module['ofslOpfsLifecycleCleanups'] = new Map());
  let fired = false;
  const onRevoke = () => {
    if (fired) return;
    fired = true;
    map.delete(subId);
    wasmTable.get(callback)(subId);
  };
  const unsub = bridge.subscribe(onRevoke);
  if (fired) return 0;
  map.set(subId, typeof unsub === 'function' ? unsub : null);
  return 1;
});
EM_JS(void, unsubscribeOpfsBrokerLifecycle, (uint32_t subId), {
  const map = Module && Module['ofslOpfsLifecycleCleanups'];
  if (!map || !map.has(subId)) return;
  const unsub = map.get(subId);
  map.delete(subId);
  if (typeof unsub === 'function') unsub();
});
#endif

struct BoundedText final {
  char buf[257]{};
  size_t len = 0U;
  void assign(const char* src, size_t n) noexcept {
    len = n <= 256U ? n : 256U;
    if (len > 0U && src) std::memcpy(buf, src, len);
    buf[len] = '\0';
  }
  const char* data() const noexcept { return buf; }
  size_t size() const noexcept { return len; }
};

struct OpfsEpochIdentity final {
  BoundedText brokerOrigin, authorityInstanceId, issuer, audience, applicationId, subjectId, tenantId;
  bool nullTenant = true;
};

bool hasExactJsonKeys(const Json& node, const char* const* req, size_t reqN,
    const char* const* opt, size_t optN) noexcept {
  if (node.kind != Json::Kind::Object) return false;
  for (size_t i = 0; i < reqN; ++i) if (!node.find(req[i])) return false;
  for (const auto& entry : node.object) {
    bool ok = false;
    for (size_t i = 0; i < reqN && !ok; ++i) ok = (entry.first == req[i]);
    for (size_t i = 0; i < optN && !ok; ++i) ok = (entry.first == opt[i]);
    if (!ok) return false;
  }
  return true;
}

bool validOriginText(const char* data, size_t len) noexcept {
  if (!data || len < 10U || len > 256U) return false;
  size_t off = 0U;
  if (len > 8U && std::memcmp(data, "https://", 8U) == 0) off = 8U;
  else if (len > 17U && (std::memcmp(data, "http://127.0.0.1:", 17U) == 0
      || std::memcmp(data, "http://localhost:", 17U) == 0)) off = 7U;
  else return false;
  for (size_t i = off; i < len; ++i) {
    const auto c = static_cast<unsigned char>(data[i]);
    if (c <= 0x20U || c == 0x7FU || c == '/' || c == '?' || c == '#' || c == '\\') return false;
  }
  return true;
}

bool validAuthorityInstanceText(const char* data, size_t len) noexcept {
  if (!data || len < 8U || len > 128U) return false;
  for (size_t i = 0; i < len; ++i) {
    const auto c = static_cast<unsigned char>(data[i]);
    if (c <= 0x20U || c >= 0x7FU) return false;
  }
  return true;
}

bool extractReqIdField(const Json& obj, const char* key, BoundedText* out) noexcept {
  const auto* f = obj.find(key);
  if (!f || f->kind != Json::Kind::String || f->text.empty() || f->text.size() > 256U
      || !validIdentityText(f->text.data(), f->text.size())) return false;
  out->assign(f->text.data(), f->text.size());
  return true;
}

bool parseOpfsEpochInit(const Json& init, OpfsEpochIdentity* out) noexcept {
  static constexpr const char* kInitReq[] = {"mode", "brokerOrigin", "authorityInstanceId", "principalIdentity"};
  if (!hasExactJsonKeys(init, kInitReq, 4U, nullptr, 0U)) return false;
  const auto* mode = init.find("mode");
  const auto* origin = init.find("brokerOrigin");
  const auto* inst = init.find("authorityInstanceId");
  const auto* p = init.find("principalIdentity");
  if (!mode || mode->kind != Json::Kind::String || mode->text != "persistent_opfs_epoch") return false;
  if (!origin || origin->kind != Json::Kind::String || !validOriginText(origin->text.data(), origin->text.size())) return false;
  if (!inst || inst->kind != Json::Kind::String || !validAuthorityInstanceText(inst->text.data(), inst->text.size())) return false;
  static constexpr const char* kPReq[] = {"issuer", "audience", "applicationId", "subjectId"};
  static constexpr const char* kPOpt[] = {"tenantId"};
  if (!p || !hasExactJsonKeys(*p, kPReq, 4U, kPOpt, 1U)) return false;

  OpfsEpochIdentity parsed;
  parsed.brokerOrigin.assign(origin->text.data(), origin->text.size());
  parsed.authorityInstanceId.assign(inst->text.data(), inst->text.size());
  if (!extractReqIdField(*p, "issuer", &parsed.issuer) || !extractReqIdField(*p, "audience", &parsed.audience)
      || !extractReqIdField(*p, "applicationId", &parsed.applicationId)
      || !extractReqIdField(*p, "subjectId", &parsed.subjectId)) return false;
  if (const auto* t = p->find("tenantId")) {
    if (t->kind == Json::Kind::Null) {
      parsed.nullTenant = true;
    } else if (t->kind == Json::Kind::String && !t->text.empty() && t->text.size() <= 256U
        && validIdentityText(t->text.data(), t->text.size())) {
      parsed.nullTenant = false;
      parsed.tenantId.assign(t->text.data(), t->text.size());
    } else {
      return false;
    }
  }
  if (out) *out = std::move(parsed);
  return true;
}

#if defined(__EMSCRIPTEN__) && defined(OFSL_WASMFS_OPFS_ENABLED) && defined(__EMSCRIPTEN_PTHREADS__)
void hashField(InternalSha256& h, const char* data, size_t len) noexcept {
  const auto n = static_cast<uint32_t>(len);
  const std::array<uint8_t, 4> pre{static_cast<uint8_t>(n >> 24U), static_cast<uint8_t>(n >> 16U),
      static_cast<uint8_t>(n >> 8U), static_cast<uint8_t>(n & 0xFFU)};
  h.update(pre.data(), pre.size());
  if (len > 0U) h.update(reinterpret_cast<const uint8_t*>(data), len);
}

void deriveOpfsPersistentNamespace(const OpfsEpochIdentity& id, const char* targetId,
    const char* domain, size_t domainLen, const char* rootId, size_t rootLen, char outNs[68]) noexcept {
  InternalSha256 h;
  static constexpr char kTag[] = "ofsl-opfs-ns-v1";
  hashField(h, kTag, sizeof(kTag) - 1U);
  hashField(h, id.brokerOrigin.data(), id.brokerOrigin.size());
  hashField(h, targetId, std::strlen(targetId));
  hashField(h, id.issuer.data(), id.issuer.size());
  hashField(h, id.audience.data(), id.audience.size());
  hashField(h, id.applicationId.data(), id.applicationId.size());
  hashField(h, id.subjectId.data(), id.subjectId.size());
  if (id.nullTenant) { static constexpr char kNull = '\0'; hashField(h, &kNull, 1U); }
  else hashField(h, id.tenantId.data(), id.tenantId.size());
  hashField(h, domain, domainLen);
  hashField(h, rootId, rootLen);
  outNs[0] = 'n'; outNs[1] = 's'; outNs[2] = '-';
  h.finalHex(outNs + 3);
}

struct OpfsAuthorityHolder;
struct OpfsHolderSlot final { uint32_t subId = 0U; OpfsAuthorityHolder* holder = nullptr; };
struct OpfsHostRegistry final {
  static constexpr size_t kMaxSeenEpochs = 4096U;
  static constexpr size_t kMaxActiveHolders = 64U;
  std::mutex mutex;
  uint32_t nextSubId = 1U;
  std::array<std::array<uint8_t, 32>, kMaxSeenEpochs> seenEpochs{};
  size_t seenCount = 0U;
  std::array<OpfsHolderSlot, kMaxActiveHolders> activeHolders{};
};

OpfsHostRegistry& opfsHostRegistry() noexcept { static OpfsHostRegistry inst; return inst; }

std::array<uint8_t, 32> digestEpochId(const BoundedText& origin, const BoundedText& instId) noexcept {
  InternalSha256 h;
  hashField(h, origin.data(), origin.size());
  hashField(h, instId.data(), instId.size());
  std::array<uint8_t, 32> out{};
  h.final(out.data());
  return out;
}

bool isEpochReplayedLocked(const OpfsHostRegistry& reg, const std::array<uint8_t, 32>& d) noexcept {
  for (size_t i = 0; i < reg.seenCount; ++i) if (reg.seenEpochs[i] == d) return true;
  return false;
}

struct OpfsAuthorityHolder final {
  OpfsEpochIdentity identity;
  std::atomic<bool> revoked{false};
  uint32_t subId = 0U;
  bool registered = false;
  explicit OpfsAuthorityHolder(OpfsEpochIdentity id) noexcept : identity(std::move(id)) {}
  ~OpfsAuthorityHolder() noexcept {
    uint32_t unsubId = 0U;
    if (registered) {
      auto& reg = opfsHostRegistry();
      std::lock_guard lock(reg.mutex);
      for (auto& slot : reg.activeHolders) {
        if (slot.holder == this) { unsubId = slot.subId; slot.holder = nullptr; slot.subId = 0U; break; }
      }
      if (unsubId == 0U) unsubId = subId;
    }
    if (unsubId != 0U) unsubscribeOpfsBrokerLifecycle(unsubId);
  }
};

// 精准按 authority/epoch 吊销，仅失活对应订阅的 authority 及其 owners/grants/句柄，不误伤并发活跃 epoch。
void onOpfsBrokerRevoke(uint32_t subId) noexcept {
  const void* targetKey = nullptr;
  {
    auto& reg = opfsHostRegistry();
    std::lock_guard lock(reg.mutex);
    for (auto& slot : reg.activeHolders) {
      if (slot.holder != nullptr && slot.subId == subId) {
        slot.holder->revoked.store(true, std::memory_order_release);
        slot.subId = 0U;
        targetKey = slot.holder;
        break;
      }
    }
  }
  if (!targetKey || authorityCallbackActive) return;
  auto& registry = authorityRegistry();
  std::lock_guard lock(registry.mutex);
  for (const auto& entry : registry.tokens) {
    if (entry.second.kind != TokenKind::Authority || !entry.second.authority
        || !entry.second.authority->managed
        || entry.second.authority->hostLifecycle.get() != targetKey) continue;
    const auto& authority = entry.second.authority;
    authority->closing = true;
    authority->managed->clockFailed = true;
    for (const auto& owner : authority->owners) deactivateOwner(owner);
    break;
  }
}

template<class Text> bool eqBounded(const Text& a, const BoundedText& b) noexcept {
  return a.size() == b.size() && (b.size() == 0U || std::memcmp(a.data(), b.data(), b.size()) == 0);
}
#endif

}  // namespace

ofsn_status_t validateHostEpochInit(const char* providerId, const Json& initialization) noexcept {
  if (!providerId) return OFSN_ERR_INVALID_ARG;
  if (std::strcmp(providerId, "browser-opfs-fs-v1") == 0) {
    if (!parseOpfsEpochInit(initialization, nullptr)) return OFSN_ERR_NOT_SUPPORTED;
#if defined(__EMSCRIPTEN__) && defined(OFSL_WASMFS_OPFS_ENABLED) && defined(__EMSCRIPTEN_PTHREADS__)
    return OFSN_OK;
#else
    return OFSN_ERR_NOT_SUPPORTED;
#endif
  }
  static constexpr const char* kVolatileReq[] = {"mode"};
  if (!hasExactJsonKeys(initialization, kVolatileReq, 1U, nullptr, 0U)) return OFSN_ERR_INVALID_ARG;
  const auto* mode = initialization.find("mode");
  if (!mode || mode->kind != Json::Kind::String) return OFSN_ERR_INVALID_ARG;
  return mode->text == "new_volatile_epoch" ? OFSN_OK : OFSN_ERR_NOT_SUPPORTED;
}

ofsn_status_t prepareTrustedHostEpoch(const char* providerId, const char* targetId,
    const Json& initialization, const Json& roots, PreparedHost* result) noexcept {
  if (!providerId || !targetId || !result) return OFSN_ERR_NULL_PTR;
  if (std::strcmp(providerId, "browser-opfs-fs-v1") != 0) {
    return prepareTrustedApplicationHost(providerId, roots, result);
  }
  if (result->provider || !result->roots.empty()) return OFSN_ERR_BUSY;
#if !defined(__EMSCRIPTEN__) || !defined(OFSL_WASMFS_OPFS_ENABLED) || !defined(__EMSCRIPTEN_PTHREADS__)
  (void)initialization; (void)roots;
  return OFSN_ERR_NOT_SUPPORTED;
#else
  OpfsEpochIdentity identity;
  if (!parseOpfsEpochInit(initialization, &identity) || !verifiedBrowserClock(1)
      || !verifiedBrowserOpfsBrokerHost(identity.brokerOrigin.data(), identity.brokerOrigin.size())) {
    return OFSN_ERR_NOT_SUPPORTED;
  }
  if (roots.kind != Json::Kind::Array || roots.array.empty() || roots.array.size() > 64U) return OFSN_ERR_INVALID_ARG;
  const auto epochDigest = digestEpochId(identity.brokerOrigin, identity.authorityInstanceId);
  {
    auto& reg = opfsHostRegistry();
    std::lock_guard lock(reg.mutex);
    if (isEpochReplayedLocked(reg, epochDigest)) return OFSN_ERR_PERMISSION_DENIED;
    if (reg.seenCount >= OpfsHostRegistry::kMaxSeenEpochs) return OFSN_ERR_RESOURCE_EXHAUSTED;
  }

  PreparedHost prepared;
  static constexpr const char* kRootReq[] = {"rootId", "resourceDomain", "uriRoot"};
  for (const auto& item : roots.array) {
    if (!hasExactJsonKeys(item, kRootReq, 3U, nullptr, 0U)) return OFSN_ERR_INVALID_ARG;
    const auto* rNode = item.find("rootId");
    const auto* dNode = item.find("resourceDomain");
    const auto* uNode = item.find("uriRoot");
    if (!rNode || !dNode || !uNode || rNode->kind != Json::Kind::String
        || dNode->kind != Json::Kind::String || uNode->kind != Json::Kind::String) return OFSN_ERR_INVALID_ARG;
    const auto& rootId = rNode->text;
    const auto& domain = dNode->text;
    const auto& uriRoot = uNode->text;
    if (!validRootIdBytes(rootId.data(), rootId.size())) return OFSN_ERR_INVALID_ARG;
    for (const auto& ex : prepared.roots) if (ex.rootId == rootId) return OFSN_ERR_INVALID_ARG;
    const bool isPlatform = (domain == "platform");
    if (domain.empty() || domain.size() > 4096U || uriRoot.size() > 16384U
        || (isPlatform ? !isPlatformManagedRootUri(uriRoot.data(), uriRoot.size())
            : !pal::filesystem::validUri(uriRoot))) return OFSN_ERR_INVALID_ARG;
    for (unsigned char c : domain) if (c < 0x20U || c == 0x7FU) return OFSN_ERR_INVALID_ARG;
    prepared.roots.push_back({domain, rootId, uriRoot, true});
    if (!isPlatform) {
      pal::filesystem::RootConfig cfg;
      cfg.rootId = rootId; cfg.resourceDomain = domain; cfg.uriRoot = uriRoot;
      char derivedNs[68]{};
      deriveOpfsPersistentNamespace(identity, targetId, domain.data(), domain.size(),
          rootId.data(), rootId.size(), derivedNs);
      cfg.persistentNamespace.assign(derivedNs, 67U);
      prepared.rootConfigs.push_back(std::move(cfg));
    }
  }

  if (!prepared.rootConfigs.empty()) {
    const auto status = pal::filesystem::prepareProvider("browser-opfs-fs-v1", prepared.rootConfigs, &prepared.provider);
    if (status != OFSN_OK) return status;
  }

  auto holder = std::make_shared<OpfsAuthorityHolder>(std::move(identity));
  uint32_t subId = 0U;
  {
    auto& reg = opfsHostRegistry();
    std::lock_guard lock(reg.mutex);
    if (isEpochReplayedLocked(reg, epochDigest)) return OFSN_ERR_PERMISSION_DENIED;
    if (reg.seenCount >= OpfsHostRegistry::kMaxSeenEpochs) return OFSN_ERR_RESOURCE_EXHAUSTED;
    bool slotted = false;
    for (auto& slot : reg.activeHolders) {
      if (slot.holder == nullptr) {
        subId = reg.nextSubId++; if (subId == 0U) subId = reg.nextSubId++;
        slot.holder = holder.get(); slot.subId = subId;
        holder->subId = subId; holder->registered = true; slotted = true;
        break;
      }
    }
    if (!slotted) return OFSN_ERR_RESOURCE_EXHAUSTED;
  }
  if (!subscribeOpfsBrokerLifecycle(subId, reinterpret_cast<uintptr_t>(&onOpfsBrokerRevoke))
      || holder->revoked.load(std::memory_order_acquire)) return OFSN_ERR_NOT_SUPPORTED;
  {
    auto& reg = opfsHostRegistry();
    std::lock_guard lock(reg.mutex);
    if (isEpochReplayedLocked(reg, epochDigest)) return OFSN_ERR_PERMISSION_DENIED;
    if (reg.seenCount >= OpfsHostRegistry::kMaxSeenEpochs) return OFSN_ERR_RESOURCE_EXHAUSTED;
    reg.seenEpochs[reg.seenCount++] = epochDigest;
  }
  prepared.trustedTime = true;
  prepared.lifecycle = std::move(holder);
  *result = std::move(prepared);
  return OFSN_OK;
#endif
}

bool verifyHostOwnerIdentity(const void* hostLifecycle, const Principal& principal) noexcept {
#if !defined(__EMSCRIPTEN__) || !defined(OFSL_WASMFS_OPFS_ENABLED) || !defined(__EMSCRIPTEN_PTHREADS__)
  (void)hostLifecycle; (void)principal;
  return true;
#else
  if (!hostLifecycle) return true;
  auto& reg = opfsHostRegistry();
  std::lock_guard lock(reg.mutex);
  const OpfsAuthorityHolder* found = nullptr;
  for (const auto& slot : reg.activeHolders) if (slot.holder == hostLifecycle) { found = slot.holder; break; }
  if (!found) return true;
  if (found->revoked.load(std::memory_order_acquire)) return false;
  const auto& id = found->identity;
  return eqBounded(principal.issuer, id.issuer) && eqBounded(principal.audience, id.audience)
      && eqBounded(principal.applicationId, id.applicationId) && eqBounded(principal.subjectId, id.subjectId)
      && principal.nullTenant == id.nullTenant
      && (principal.nullTenant || eqBounded(principal.tenantId, id.tenantId));
#endif
}

}  // namespace ofsl::runtime::policy
