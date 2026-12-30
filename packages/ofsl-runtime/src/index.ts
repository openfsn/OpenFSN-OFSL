// @openfsn/ofsl-runtime：WASM 路径专用 TS/JS 运行时（只做跨边界内存与 C ABI 编排，P4/P6/H3）。

export { configureOfslRuntime } from './moduleLoading.js';
export {
  OFSLError,
  OfslContext,
  OfslWasmModule,
  loadOfslWasm,
} from './wasmRuntimeFacade.js';
export { OFSL_SECURITY_LIMITS } from './securityLimits.js';
export type { OfslSecurityLimitKey, OfslSecurityLimitEntry } from './securityLimits.js';
export {
  OFSN_DEBUG_MODE_PROD_SILENT,
  OFSN_DEBUG_MODE_DIAGNOSTIC,
  OFSN_DEBUG_MODE_VERBOSE,
  OFSN_DEBUG_FLAG_CONSOLE_STDOUT,
  OFSN_DEBUG_FLAG_FAULT_RING,
  OFSN_DEBUG_FLAG_STDERR_DIAGNOSTICS,
  configureDiagnosticBus,
  getDiagnosticBusConfig,
  registerDiagnosticInstance,
  unregisterDiagnosticInstance,
  collectDiagnosticFaults,
  resetDiagnosticBus,
} from './diagnosticBus.js';
export type {
  OfslDiagnosticMode,
  OfslDiagnosticLevel,
  OfslDiagnosticFaultKind,
  OfslDiagnosticBusConfig,
  OfslDiagnosticFaultRecord,
  OfslDiagnosticInstanceSnapshot,
  OfslTaggedDiagnosticFault,
  OfslDiagnosticInstanceReport,
  OfslAggregatedDiagnosticSnapshot,
  OfslDiagnosticSinkFn,
  OfslDiagnosticInstanceHook,
  RegisterDiagnosticInstanceOptions,
  UnregisterDiagnosticInstanceOptions,
  ConfigureDiagnosticBusOptions,
} from './diagnosticBus.js';
export { MemoryArena } from './memoryArena.js';
export { parseStrictJson } from './strictJson.js';
export type { StrictJsonOptions } from './strictJson.js';
export { encodeOfslCanonicalJson, decodeOfslCanonicalJson } from './canonicalJson.js';
export type {
  OfslPrimitiveTypeName,
  OfslLogicalTypeRef,
  OfslNamedType,
  OfslAliasType,
  OfslStructType,
  OfslEnumType,
  OfslCanonicalJsonLimits,
  OfslCanonicalJsonOptions,
} from './canonicalJson.js';
export {
  DeferredCompletionStore,
  DeferredOperationState,
  DeferredStatus,
} from './deferredCompletion.js';
export type {
  DeferredRequestToken,
  DeferredWaiterToken,
  DeferredCallbackScope,
  DeferredCompletionStoreOptions,
  DeferredBeginResult,
  DeferredRequestTakeResult,
  DeferredPollResult,
  DeferredTakeResult,
} from './deferredCompletion.js';
export {
  NETWORK_PROVIDER_MODES,
  NETWORK_PROVIDER_UNITS,
  NetworkProviderMode,
  NetworkProviderError,
  NetworkProviderResolver,
  NetworkUnitProvider,
  NetworkProviderFactory,
  createNetworkProviderResolver,
  createNetworkProviderFactory,
} from './network-provider.js';
export type {
  NetworkProviderModeName,
  NetworkUnitId,
  NetworkPlatform,
  NetworkProviderAttempt,
  NetworkProviderIdentity,
  NetworkServerRouteDiagnostic,
  NetworkProviderDecision,
  NetworkProviderErrorInfo,
  NetworkProviderAuthorization,
  NetworkProviderAvailability,
  NetworkProviderResolverOptions,
  NetworkPlatformInput,
  NetworkCapabilitySnapshot,
} from './network-provider.js';
export { createBrowserNetworkHttpModuleFactory } from './browser-network-http.js';
export { createBrowserNetworkWebSocketModuleFactory } from './browser-network-websocket.js';
export { createBrowserNetworkServerModuleFactory } from './browser-network-server.js';
export { createBrowserPlatformDeferredDispatcher } from './browserPlatformProvider.js';
export type {
  BrowserPlatformClipboardAdapter,
  BrowserPlatformNotificationAdapter,
  BrowserPlatformProviderOptions,
} from './browserPlatformProvider.js';
export {
  BROWSER_VOLATILE_FS_PROVIDER_ID,
  OFSL_GRANT_SCOPE_EXACT,
  OFSL_GRANT_SCOPE_SUBTREE,
  DEFAULT_BROWSER_FILESYSTEM_ACTIONS,
  OfslBrowserFilesystemAuthority,
  createBrowserFilesystemAuthority,
} from './browserFilesystemAuthorization.js';
export type {
  BrowserGrantScopeKind,
  BrowserFilesystemRootConfig,
  BrowserFilesystemAuthorityOptions,
  BrowserAuthorizationPrincipal,
  BrowserPolicyState,
  BrowserPolicyPublishOptions,
  BrowserManagedOwnerOptions,
  BrowserGrantIssueOptions,
  BrowserGrantResult,
  BrowserFilesystemSessionOptions,
  BrowserFilesystemAuthorizedSession,
} from './browserFilesystemAuthorization.js';
export {
  BROWSER_OPFS_FS_PROVIDER_ID,
  BROWSER_OPFS_EPOCH_MODE,
  BROWSER_OPFS_WASM_BINARY_UNIT,
  BROWSER_OPFS_WASM_JS_FILENAME,
  BROWSER_OPFS_WASM_FILENAME,
  resolveBrowserOpfsWasmAsset,
  resolveBrowserOpfsWasmUrl,
  loadBrowserOpfsWasm,
  installBrowserOpfsBrokerLifecycle,
  createBrowserOpfsBrokerHost,
  openBrowserOpfsBrokerHost,
  createBrowserOpfsWorkerBridge,
} from './browserOpfsWorkerHost.js';
export type {
  BrowserOpfsWasmAssetResolverLike,
  BrowserOpfsWasmResolutionOptions,
  BrowserOpfsWasmAssetResolution,
  LoadBrowserOpfsWasmOptions,
  OpenBrowserOpfsBrokerHostOptions,
  BrowserOpfsBrokerLifecycleBridge,
  BrowserOpfsBrokerLifecycleOptions,
  BrowserOpfsBrokerHostOptions,
  BrowserOpfsRpcRequest,
  BrowserOpfsRpcResponse,
  BrowserOpfsBrokerHost,
  BrowserOpfsWorkerEndpoint,
  BrowserOpfsWorkerBridgeOptions,
  BrowserOpfsWorkerBridge,
} from './browserOpfsWorkerHost.js';
export type { OfslWasmAssetIdentity } from './wasmAssetIdentity.js';
export type { OfslWasmLoadStage, OfslWasmLoadCode, OfslWasmLoadError } from './loadDiagnostics.js';
export type {
  OfslHandle,
  OfslWasmScalar,
  OfslWasmCallInput,
  OfslWasmResultKind,
  OfslWasmScalarOutput,
  OfslWasmCallOptions,
  OfslDeferredRequestTakeResult,
  OfslDeferredDispatcher,
  OfslWasmCallResult,
  OfslPermissionInput,
  JsonValue,
  LoadOfslWasmOptions,
  ConfigureOfslRuntimeOptions,
  BrowserNetworkHttpModuleFactoryOptions,
  BrowserNetworkWebSocketModuleFactoryOptions,
  BrowserNetworkServerModuleFactoryOptions,
} from './runtimeTypes.js';
