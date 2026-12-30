// @aiep ofsl-plan-0016-v224-app-platform-capabilities#feature/v224-browser-opfs-provider
// 浏览器 OPFS 持久文件系统 PAL 实现片段（由 filesystem_provider_wasm.cpp 包含）。
// 严格遵循 RFC-0049：仅复用 Emscripten WasmFS OPFS backend，仅允许在可信 Broker 独立 origin
// Dedicated Worker 内挂载，缺失安全隔离或 OPFS 能力时 fail-closed 返回 OFSN_ERR_NOT_SUPPORTED，
// 严禁静默回退至 MEMFS。

#if defined(OFSL_WASMFS_OPFS_ENABLED) && defined(__EMSCRIPTEN_PTHREADS__)
EM_JS(int, ofsl_probe_browser_opfs_worker_env, (), {
  // 校验 Dedicated Worker 上下文、强隔离 crossOriginIsolated、OPFS SyncAccessHandle 与 Broker 桥接。
  if (typeof DedicatedWorkerGlobalScope !== 'function' || typeof self !== 'object'
      || !(self instanceof DedicatedWorkerGlobalScope)) {
    return 0;
  }
  if (self.crossOriginIsolated !== true) return 0;
  if (typeof navigator !== 'object' || navigator === null
      || typeof navigator.storage !== 'object' || navigator.storage === null
      || typeof navigator.storage.getDirectory !== 'function') {
    return 0;
  }
  if (typeof FileSystemFileHandle !== 'function'
      || typeof FileSystemFileHandle.prototype !== 'object'
      || FileSystemFileHandle.prototype === null
      || typeof FileSystemFileHandle.prototype.createSyncAccessHandle !== 'function') {
    return 0;
  }
  if (typeof self.location !== 'object' || self.location === null
      || typeof self.location.origin !== 'string'
      || self.location.origin.length === 0 || self.location.origin === 'null') {
    return 0;
  }
  const bridge = Module && Module['ofslOpfsBrokerLifecycle'];
  if (!bridge || bridge.bound !== true || bridge.suspended !== false
      || bridge.revoked === true || bridge.isolatedBrokerOrigin !== true
      || typeof bridge.brokerOrigin !== 'string' || bridge.brokerOrigin !== self.location.origin) {
    return 0;
  }
  if (typeof bridge.guestOrigin !== 'string' || bridge.guestOrigin.length === 0
      || bridge.guestOrigin === 'null' || bridge.guestOrigin === self.location.origin) {
    return 0;
  }
  return 1;
});
#endif

namespace ofsl::pal::filesystem {
namespace {

constexpr const char* kOpfsSingletonMountPath = "/.ofsl-opfs-root";

bool isValidOpfsPersistentNamespace(std::string_view ns) noexcept {
  // 命名空间必须由宿主策略层按 SHA-256 派生，格式固定为 "ns-" + 64 位小写十六进制。
  if (ns.size() != 67U) return false;
  if (ns[0] != 'n' || ns[1] != 's' || ns[2] != '-') return false;
  for (size_t i = 3U; i < ns.size(); ++i) {
    const char c = ns[i];
    if (!((c >= '0' && c <= '9') || (c >= 'a' && c <= 'f'))) return false;
  }
  return true;
}

ofsn_status_t mountVolatileWasmDirectory(const std::string& mountPath) noexcept {
#if defined(OFSL_WASMFS_OPFS_ENABLED)
  backend_t memBackend = wasmfs_create_memory_backend();
  if (!memBackend) return OFSN_ERR_INTERNAL;
  if (wasmfs_create_directory(mountPath.c_str(), 0700, memBackend) != 0) {
    return OFSN_ERR_INTERNAL;
  }
  return OFSN_OK;
#else
  return ofsl_mount_private_memfs(mountPath.c_str()) == 0 ? OFSN_OK : OFSN_ERR_INTERNAL;
#endif
}

ofsn_status_t validateOpfsRootConfig(const RootConfig& config) noexcept {
  if (!config.nativePath.empty()) return OFSN_ERR_INVALID_ARG;
  if (!isValidOpfsPersistentNamespace(config.persistentNamespace)) {
    return OFSN_ERR_NOT_SUPPORTED;
  }
#if defined(OFSL_WASMFS_OPFS_ENABLED) && defined(__EMSCRIPTEN_PTHREADS__)
  if (!ofsl_probe_browser_opfs_worker_env()) return OFSN_ERR_NOT_SUPPORTED;
  return OFSN_OK;
#else
  return OFSN_ERR_NOT_SUPPORTED;
#endif
}

ofsn_status_t prepareOpfsPersistentRoot(const RootConfig& config,
    std::shared_ptr<Root>* result) noexcept {
  if (!result) return OFSN_ERR_NULL_PTR;
  const auto validStatus = validateOpfsRootConfig(config);
  if (validStatus != OFSN_OK) return validStatus;
#if defined(OFSL_WASMFS_OPFS_ENABLED) && defined(__EMSCRIPTEN_PTHREADS__)
  try {
    static std::mutex opfsMountMutex;
    static bool opfsRootMounted = false;
    {
      std::lock_guard lock(opfsMountMutex);
      if (!opfsRootMounted) {
        backend_t opfsBackend = wasmfs_create_opfs_backend();
        if (!opfsBackend) return OFSN_ERR_NOT_SUPPORTED;
        if (wasmfs_create_directory(kOpfsSingletonMountPath, 0700, opfsBackend) != 0) {
          return OFSN_ERR_NOT_SUPPORTED;
        }
        opfsRootMounted = true;
      }
    }

    Descriptor baseDir(::open(kOpfsSingletonMountPath,
        O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC));
    if (baseDir.value < 0) return OFSN_ERR_NOT_SUPPORTED;
    struct stat baseInfo{};
    const auto baseStatus = identity(baseDir.value, true, &baseInfo);
    if (baseStatus != OFSN_OK) return OFSN_ERR_NOT_SUPPORTED;

    const char* nsName = config.persistentNamespace.c_str();
    if (::mkdirat(baseDir.value, nsName, 0700) != 0 && errno != EEXIST) {
      return failure(ErrorOperation::Open);
    }
    Descriptor nsDir(::openat(baseDir.value, nsName,
        O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC));
    if (nsDir.value < 0) return failure(ErrorOperation::Open);

    auto root = std::make_shared<WasmRoot>();
    root->persistent = true;
    root->descriptor = std::move(nsDir);
    const auto nsStatus = identity(root->descriptor.value, true, &root->original);
    if (nsStatus != OFSN_OK) return nsStatus;
    *result = std::move(root);
    return OFSN_OK;
  } catch (const std::bad_alloc&) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (...) {
    return OFSN_ERR_INTERNAL;
  }
#else
  (void)result;
  return OFSN_ERR_NOT_SUPPORTED;
#endif
}

}  // namespace
}  // namespace ofsl::pal::filesystem
