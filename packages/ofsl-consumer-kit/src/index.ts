// OFSL 消费端核心工具库：提供 consumer manifest 解析、能力解析、SDK 路由选择与 Native 资产 SHA-256 校验拷贝。
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  statSync,
} from 'node:fs';
import {
  dirname,
  isAbsolute,
  relative,
  resolve,
} from 'node:path';
import { fileURLToPath } from 'node:url';

const manifestPathKey = Symbol('ofslConsumerManifestPath');
const manifestBaseDirKey = Symbol('ofslConsumerManifestBaseDir');

const okStatuses = new Set(['available', 'enabled', 'ok', 'pass', 'ready', 'real']);
const blockedStatuses = new Set(['blocked', 'disabled', 'fail', 'failed', 'missing', 'unavailable']);
const nativeTargets = new Set(['c', 'cpp', 'cpp_sdk', 'native']);
const wasmTargets = new Set(['js', 'ts', 'wasm', 'web']);

export interface HostProfileSpec {
  targets: string[];
  kinds: string[];
  requiresNative: boolean;
}

export interface ManifestRouteInput {
  capabilityId?: string | null;
  host?: string | null;
  profile?: string | null;
  hostProfile?: string | null;
  target?: string | null;
  sdkTarget?: string | null;
  routeTarget?: string | null;
  name?: string | null;
  kind?: string | null;
  routeKind?: string | null;
  packageName?: string | null;
  package?: string | null;
  entry?: string | null;
  import?: string | null;
  main?: string | null;
  status?: string | null;
  state?: string | null;
  availability?: string | null;
  reason?: string | null;
  assets?: unknown[];
  assetPaths?: unknown[];
  nativeAssets?: unknown[];
  diagnostics?: unknown[];
  [key: string]: unknown;
}

export interface NormalizedRoute extends ManifestRouteInput {
  source: string;
  capabilityId: string | null;
  host: string | null;
  target: string | null;
  kind: string | null;
  packageName: string | null;
  entry: string | null;
  status: string;
  assets: unknown[];
}

export interface ManifestCapability {
  id?: string;
  capabilityId?: string;
  name?: string;
  module?: string;
  status?: string;
  reason?: string;
  routes?: ManifestRouteInput[];
  targets?: Record<string, Record<string, unknown> | string>;
  diagnostics?: unknown[];
  [key: string]: unknown;
}

export interface NativeAssetInput {
  path?: string;
  file?: string;
  relativePath?: string;
  sha256?: string;
  hash?: string | { sha256?: string };
  platform?: string;
  arch?: string;
  [key: string]: unknown;
}

export interface NormalizedAsset extends NativeAssetInput {
  path: string;
  sha256: string | undefined;
}

export interface ConsumerManifest {
  schemaVersion?: string;
  format?: string;
  modules?: unknown[];
  targets?: unknown[];
  packages?: ManifestRouteInput[];
  routes?: ManifestRouteInput[];
  capabilities?: ManifestCapability[];
  consumerHints?: Record<string, { route?: ManifestRouteInput; routes?: ManifestRouteInput[] }>;
  nativeAssets?: NativeAssetInput[];
  assets?: NativeAssetInput[];
  files?: NativeAssetInput[];
  artifactManifest?: { files?: NativeAssetInput[] };
  assetRoot?: string;
  sdkRoot?: string;
  root?: string;
  [manifestPathKey]?: string;
  [manifestBaseDirKey]?: string;
  [key: string]: unknown;
}

export interface LoadManifestOptions {
  cwd?: string;
  path?: string | null;
}

export interface ResolvedCapabilityResult {
  id: string;
  status: string;
  reason?: string;
  diagnostics: unknown[];
  [key: string]: unknown;
}

export interface SelectSdkRouteOptions extends LoadManifestOptions {
  host?: string;
  profile?: string;
  hostProfile?: string;
  capabilityId?: string;
  capability?: string;
}

export interface SdkRouteSelection {
  status: 'available' | 'blocked' | 'unavailable';
  host: string;
  capabilityId: string | null;
  target?: string | null;
  kind?: string | null;
  packageName?: string | null;
  entry?: string | null;
  assets?: unknown[];
  route?: NormalizedRoute;
  reason?: string;
  diagnostics: unknown[];
}

export interface VerifyNativeAssetsOptions extends LoadManifestOptions {
  assetRoot?: string;
  root?: string;
  fromRoot?: string;
  assets?: NativeAssetInput[];
}

export interface VerifiedAssetEntry {
  path: string;
  status: 'pass' | 'invalid' | 'missing' | 'mismatch';
  expectedSha256: string | undefined;
  actualSha256: string | null;
  bytes: number;
  reason: string | null;
}

export interface VerifyNativeAssetsResult {
  status: 'pass' | 'fail';
  root: string;
  checked: number;
  passed: number;
  failed: number;
  assets: VerifiedAssetEntry[];
  diagnostics: string[];
}

export interface CopyNativeAssetsOptions extends VerifyNativeAssetsOptions {
  targetDir?: string;
  outDir?: string;
  to?: string;
}

export interface CopiedAssetEntry {
  path: string;
  source: string;
  target: string;
  sha256: string | null;
  bytes: number;
}

export interface CopyNativeAssetsResult {
  status: 'copied' | 'blocked';
  targetRoot: string;
  copied: CopiedAssetEntry[];
  verification: VerifyNativeAssetsResult;
  diagnostics: string[];
}

const hostProfiles = new Map<string, HostProfileSpec>([
  ['node', {
    targets: ['wasm', 'ts', 'js', 'web'],
    kinds: ['wasm', 'web'],
    requiresNative: false,
  }],
  ['ofsui', {
    targets: ['cpp', 'cpp_sdk', 'c', 'native'],
    kinds: ['native', 'cpp', 'c'],
    requiresNative: true,
  }],
  ['windows', {
    targets: ['cpp', 'cpp_sdk', 'c', 'native'],
    kinds: ['native', 'cpp', 'c'],
    requiresNative: true,
  }],
  ['browser', {
    targets: ['wasm', 'ts', 'js', 'web'],
    kinds: ['wasm', 'web'],
    requiresNative: false,
  }],
  ['web', {
    targets: ['wasm', 'ts', 'js', 'web'],
    kinds: ['wasm', 'web'],
    requiresNative: false,
  }],
]);

/**
 * 读取并规范化 consumer manifest（支持对象、文件路径或 URL）。
 */
export function loadConsumerManifest(
  source: ConsumerManifest | string | URL,
  options: LoadManifestOptions = {},
): ConsumerManifest {
  if (source && typeof source === 'object' && !(source instanceof URL)) {
    return attachManifestSource(source, options.path ?? null);
  }

  const manifestPath = source instanceof URL
    ? fileURLToPath(source)
    : resolve(options.cwd ?? process.cwd(), String(source ?? options.path ?? 'ofsl-consumer-manifest.json'));
  const manifest = readJsonFile<ConsumerManifest>(manifestPath, 'consumer manifest');
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
    throw new TypeError(`consumer manifest 必须是 JSON object：${manifestPath}`);
  }
  return attachManifestSource(manifest, manifestPath);
}

/**
 * 读取包含 files[] 清单的 artifact manifest。
 */
export function readArtifactManifest(
  source: string | URL,
  options: LoadManifestOptions = {},
): ConsumerManifest {
  const artifactPath = source instanceof URL
    ? fileURLToPath(source)
    : resolve(options.cwd ?? process.cwd(), String(source ?? options.path ?? 'manifest.json'));
  const manifest = readJsonFile<ConsumerManifest>(artifactPath, 'artifact manifest');
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
    throw new TypeError(`artifact manifest 必须是 JSON object：${artifactPath}`);
  }
  if (!Array.isArray(manifest.files)) {
    throw new TypeError(`artifact manifest 缺少 files[]：${artifactPath}`);
  }
  return attachManifestSource(manifest, artifactPath);
}

/**
 * 从 manifest 中查询指定 capability 的状态与诊断信息。
 */
export function resolveCapability(
  manifestInput: ConsumerManifest | string | URL,
  capabilityId: string,
  options: LoadManifestOptions & { capabilityId?: string } = {},
): ResolvedCapabilityResult {
  const manifest = loadConsumerManifest(manifestInput, options);
  const id = String(capabilityId ?? options.capabilityId ?? '').trim();
  if (!id) {
    throw new TypeError('capabilityId 不能为空');
  }

  const capability = listCapabilities(manifest).find((entry) => capabilityMatches(entry, id));
  if (!capability) {
    return {
      id,
      status: 'unavailable',
      reason: `manifest 未声明能力：${id}`,
      diagnostics: [`capability ${id} is not declared`],
    };
  }

  return {
    ...capability,
    id: capability.id ?? capability.capabilityId ?? capability.name ?? id,
    status: normalizeStatus(capability.status ?? 'available'),
    diagnostics: asArray(capability.diagnostics),
  };
}

/**
 * 根据宿主 profile 与可选能力 ID 选择 SDK 路由，严格禁止 Native profile 静默降级至 WASM。
 */
export function selectSdkRoute(
  manifestInput: ConsumerManifest | string | URL,
  options: SelectSdkRouteOptions = {},
): SdkRouteSelection {
  const manifest = loadConsumerManifest(manifestInput, options);
  const host = normalizeHost(options.host ?? options.profile ?? options.hostProfile ?? 'node');
  const profile = resolveHostProfile(host);
  const capabilityTarget = options.capabilityId ?? options.capability;
  const capability = capabilityTarget
    ? resolveCapability(manifest, capabilityTarget)
    : null;

  if (capability && isBlockedStatus(capability.status)) {
    return {
      status: capability.status === 'blocked' ? 'blocked' : 'unavailable',
      host,
      capabilityId: capability.id,
      reason: capability.reason ?? `能力 ${capability.id} 当前不可用`,
      diagnostics: capability.diagnostics ?? [],
    };
  }

  const routes = collectRoutes(manifest, capability);
  const candidates = routes
    .filter((route) => routeMatchesProfile(route, host, profile))
    .sort((left, right) => routeProfileScore(right, host, profile) - routeProfileScore(left, host, profile));
  const selected = candidates.find((route) => isOkStatus(route.status))
    ?? candidates[0]
    ?? null;

  if (!selected) {
    const hasWasmCandidate = routes.some(isWasmRoute);
    const reason = profile.requiresNative
      ? `host profile ${host} 需要 Native route，但 manifest 未声明可用 Native route`
      : `host profile ${host} 未匹配到 SDK route`;
    const diagnostics = hasWasmCandidate && profile.requiresNative
      ? [`检测到 WASM route，但 ${host} 需要 Native，未自动降级`]
      : [];
    return {
      status: profile.requiresNative ? 'blocked' : 'unavailable',
      host,
      capabilityId: capability?.id ?? null,
      reason,
      diagnostics,
    };
  }

  if (profile.requiresNative && isWasmRoute(selected)) {
    return {
      status: 'blocked',
      host,
      capabilityId: capability?.id ?? selected.capabilityId ?? null,
      target: selected.target,
      kind: selected.kind,
      reason: `host profile ${host} 需要 Native route，禁止静默降级到 WASM`,
      diagnostics: ['native-route-no-wasm-fallback'],
    };
  }

  const selectedStatus = normalizeStatus(selected.status ?? capability?.status ?? 'available');
  if (!isOkStatus(selectedStatus)) {
    return {
      status: selectedStatus === 'blocked' ? 'blocked' : 'unavailable',
      host,
      capabilityId: capability?.id ?? selected.capabilityId ?? null,
      target: selected.target,
      kind: selected.kind,
      packageName: selected.packageName,
      entry: selected.entry,
      assets: selected.assets,
      reason: selected.reason ?? capability?.reason ?? `SDK route ${selected.target ?? selected.kind} 当前不可用`,
      diagnostics: [
        ...asArray(capability?.diagnostics),
        ...asArray(selected.diagnostics),
      ],
    };
  }

  return {
    status: 'available',
    host,
    capabilityId: capability?.id ?? selected.capabilityId ?? null,
    target: selected.target,
    kind: selected.kind,
    packageName: selected.packageName,
    entry: selected.entry,
    assets: selected.assets,
    route: selected,
    diagnostics: [
      ...asArray(capability?.diagnostics),
      ...asArray(selected.diagnostics),
    ],
  };
}

/**
 * 校验 manifest 声明的 Native 资产文件存在性与 SHA-256 摘要。
 */
export function verifyNativeAssets(
  manifestInput: ConsumerManifest | NativeAssetInput[] | string | URL,
  options: VerifyNativeAssetsOptions = {},
): VerifyNativeAssetsResult {
  const manifest = Array.isArray(manifestInput)
    ? { nativeAssets: manifestInput }
    : loadConsumerManifest(manifestInput, options);
  const assetRoot = resolveAssetRoot(manifest, options);
  const assets = normalizeAssetList(manifest, options);
  const results = assets.map((asset) => verifyOneAsset(asset, assetRoot));
  const failed = results.filter((asset) => asset.status !== 'pass');

  return {
    status: failed.length === 0 ? 'pass' : 'fail',
    root: assetRoot,
    checked: results.length,
    passed: results.length - failed.length,
    failed: failed.length,
    assets: results,
    diagnostics: failed.map((asset) => `${asset.path}: ${asset.reason ?? ''}`),
  };
}

/**
 * 在完整 SHA-256 校验通过后，将 Native 资产复制到目标目录。
 */
export function copyNativeAssets(
  manifestInput: ConsumerManifest | string | URL,
  options: CopyNativeAssetsOptions = {},
): CopyNativeAssetsResult {
  const manifest = loadConsumerManifest(manifestInput, options);
  const targetDirInput = String(options.targetDir ?? options.outDir ?? options.to ?? '');
  if (!targetDirInput.trim()) {
    throw new TypeError('copyNativeAssets 需要 targetDir / outDir / to');
  }
  const targetRoot = resolve(options.cwd ?? process.cwd(), targetDirInput);

  // 复制前必须先按 manifest 校验 hash，避免把缺失或污染资产带入消费项目。
  const verification = verifyNativeAssets(manifest, options);
  if (verification.status !== 'pass') {
    return {
      status: 'blocked',
      targetRoot,
      copied: [],
      verification,
      diagnostics: ['native-assets-hash-check-failed', ...verification.diagnostics],
    };
  }

  mkdirSync(targetRoot, { recursive: true });
  const copied: CopiedAssetEntry[] = [];
  for (const asset of verification.assets) {
    const source = resolveAssetPath(verification.root, asset.path);
    const target = resolveCopyTarget(targetRoot, asset.path);
    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(source, target);
    copied.push({
      path: asset.path,
      source,
      target,
      sha256: asset.actualSha256,
      bytes: asset.bytes,
    });
  }

  return {
    status: 'copied',
    targetRoot,
    copied,
    verification,
    diagnostics: [],
  };
}

/**
 * 格式化能力状态摘要文本用于日志与诊断输出。
 */
export function formatCapabilityStatus(capabilityInput?: ManifestCapability | ResolvedCapabilityResult | null): string {
  const capability = capabilityInput ?? {};
  const id = capability.id ?? capability.capabilityId ?? capability.name ?? '<unknown>';
  const status = normalizeStatus(capability.status ?? 'unavailable');
  const reason = capability.reason ? ` - ${capability.reason}` : '';
  return `${id}: ${status}${reason}`;
}

function readJsonFile<T>(path: string, label: string): T {
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as T;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`读取 ${label} 失败：${path}\n${message}`);
  }
}

function attachManifestSource(manifest: ConsumerManifest, path: string | null): ConsumerManifest {
  if (!path) return manifest;
  Object.defineProperty(manifest, manifestPathKey, {
    value: path,
    enumerable: false,
    configurable: true,
  });
  Object.defineProperty(manifest, manifestBaseDirKey, {
    value: dirname(path),
    enumerable: false,
    configurable: true,
  });
  return manifest;
}

function listCapabilities(manifest: ConsumerManifest): ManifestCapability[] {
  return Array.isArray(manifest.capabilities) ? manifest.capabilities : [];
}

function capabilityMatches(capability: ManifestCapability, id: string): boolean {
  return [
    capability.id,
    capability.capabilityId,
    capability.name,
    capability.module && capability.name ? `${capability.module}.${capability.name}` : null,
  ].filter(Boolean).some((value) => String(value) === id);
}

function collectRoutes(manifest: ConsumerManifest, capability: ResolvedCapabilityResult | null): NormalizedRoute[] {
  const routes: NormalizedRoute[] = [];
  for (const route of asArray(capability?.routes as ManifestRouteInput[] | undefined)) {
    routes.push(normalizeRoute(route, 'capability.routes', capability));
  }
  for (const route of asArray(manifest.routes)) {
    routes.push(normalizeRoute(route, 'manifest.routes', capability));
  }
  for (const route of routesFromTargets(capability?.targets as ManifestCapability['targets'], capability)) {
    routes.push(route);
  }
  for (const route of routesFromPackages(manifest.packages, capability)) {
    routes.push(route);
  }
  for (const route of routesFromConsumerHints(manifest.consumerHints, capability)) {
    routes.push(route);
  }
  return routes;
}

function routesFromTargets(
  targets: ManifestCapability['targets'],
  capability: ResolvedCapabilityResult | null,
): NormalizedRoute[] {
  if (!targets || typeof targets !== 'object') return [];
  return Object.entries(targets).map(([target, descriptor]) => {
    const descriptorObj = descriptor && typeof descriptor === 'object' ? descriptor : {};
    const statusValue = descriptor && typeof descriptor === 'object'
      ? (descriptor.status ?? descriptor.state ?? 'available')
      : (descriptor ?? 'available');
    return normalizeRoute({
      ...descriptorObj,
      target,
      status: String(statusValue),
    }, 'capability.targets', capability);
  });
}

function routesFromPackages(
  packages: ManifestRouteInput[] | undefined,
  capability: ResolvedCapabilityResult | null,
): NormalizedRoute[] {
  return asArray(packages).map((pkg) => normalizeRoute({
    ...pkg,
    target: pkg.target ?? pkg.sdkTarget ?? pkg.routeTarget,
    kind: pkg.kind ?? pkg.routeKind,
    packageName: pkg.packageName ?? pkg.name,
  }, 'manifest.packages', capability));
}

function routesFromConsumerHints(
  consumerHints: ConsumerManifest['consumerHints'],
  capability: ResolvedCapabilityResult | null,
): NormalizedRoute[] {
  if (!consumerHints || typeof consumerHints !== 'object') return [];
  const routes: NormalizedRoute[] = [];
  for (const [host, hint] of Object.entries(consumerHints)) {
    for (const route of asArray(hint?.routes ?? hint?.route)) {
      routes.push(normalizeRoute({
        host,
        ...route,
      }, 'manifest.consumerHints', capability));
    }
  }
  return routes;
}

function normalizeRoute(
  route: ManifestRouteInput,
  source: string,
  capability: ResolvedCapabilityResult | null,
): NormalizedRoute {
  const target = route.target ?? route.sdkTarget ?? route.name ?? null;
  const kind = route.kind ?? route.routeKind ?? inferRouteKind(target);
  return {
    ...route,
    source,
    capabilityId: route.capabilityId ?? capability?.id ?? null,
    host: route.host ?? route.profile ?? route.hostProfile ?? null,
    target,
    kind,
    packageName: route.packageName ?? route.package ?? null,
    entry: route.entry ?? route.import ?? route.main ?? null,
    status: normalizeStatus(route.status ?? route.state ?? route.availability ?? 'available'),
    assets: asArray(route.assets ?? route.assetPaths ?? route.nativeAssets),
  };
}

function routeMatchesProfile(route: NormalizedRoute, host: string, profile: HostProfileSpec): boolean {
  if (route.host && normalizeHost(route.host) !== host) return false;
  const target = normalizeTarget(route.target);
  const kind = normalizeTarget(route.kind);
  return profile.targets.includes(target) || profile.kinds.includes(kind);
}

function routeProfileScore(route: NormalizedRoute, host: string, profile: HostProfileSpec): number {
  let score = 0;
  if (route.host && normalizeHost(route.host) === host) score += 8;
  const target = normalizeTarget(route.target);
  const kind = normalizeTarget(route.kind);
  if (profile.targets.includes(target)) score += 4;
  if (profile.kinds.includes(kind)) score += 2;
  return score;
}

function isWasmRoute(route: NormalizedRoute): boolean {
  return wasmTargets.has(normalizeTarget(route.target)) || wasmTargets.has(normalizeTarget(route.kind));
}

function inferRouteKind(target: string | null): string | null {
  const normalizedTarget = normalizeTarget(target);
  if (normalizedTarget === 'cpp_sdk' || normalizedTarget === 'cpp' || normalizedTarget === 'c') return 'native';
  if (normalizedTarget === 'wasm' || normalizedTarget === 'ts' || normalizedTarget === 'js') return 'wasm';
  return normalizedTarget || null;
}

function normalizeAssetList(manifest: ConsumerManifest, options: VerifyNativeAssetsOptions): NormalizedAsset[] {
  const assets = options.assets
    ?? manifest.nativeAssets
    ?? manifest.assets
    ?? manifest.files
    ?? manifest.artifactManifest?.files
    ?? [];
  if (!Array.isArray(assets)) {
    throw new TypeError('manifest asset list 必须是数组');
  }
  return assets.map(normalizeAsset);
}

function normalizeAsset(asset: NativeAssetInput): NormalizedAsset {
  if (!asset || typeof asset !== 'object') {
    throw new TypeError('asset entry 必须是 object');
  }
  const path = asset.path ?? asset.file ?? asset.relativePath;
  const sha256 = typeof asset.hash === 'object' && asset.hash !== null
    ? (asset.sha256 ?? asset.hash.sha256)
    : (asset.sha256 ?? asset.hash);
  if (!path || typeof path !== 'string') {
    throw new TypeError('asset entry 缺少 path');
  }
  return {
    ...asset,
    path: normalizeAssetRelPath(path),
    sha256,
  };
}

function verifyOneAsset(asset: NormalizedAsset, assetRoot: string): VerifiedAssetEntry {
  const path = asset.path;
  const expectedSha256 = asset.sha256;
  let absolutePath: string;
  try {
    absolutePath = resolveAssetPath(assetRoot, path);
  } catch (error) {
    return {
      path,
      status: 'invalid',
      expectedSha256,
      actualSha256: null,
      bytes: 0,
      reason: error instanceof Error ? error.message : String(error),
    };
  }

  if (!expectedSha256 || typeof expectedSha256 !== 'string') {
    return {
      path,
      status: 'invalid',
      expectedSha256,
      actualSha256: null,
      bytes: 0,
      reason: 'manifest 缺少 sha256，无法校验资产',
    };
  }
  if (!existsSync(absolutePath)) {
    return {
      path,
      status: 'missing',
      expectedSha256,
      actualSha256: null,
      bytes: 0,
      reason: `资产不存在：${absolutePath}`,
    };
  }

  const stat = statSync(absolutePath);
  if (!stat.isFile()) {
    return {
      path,
      status: 'invalid',
      expectedSha256,
      actualSha256: null,
      bytes: stat.size,
      reason: `资产不是文件：${absolutePath}`,
    };
  }

  const actualSha256 = sha256File(absolutePath);
  if (actualSha256 !== expectedSha256) {
    return {
      path,
      status: 'mismatch',
      expectedSha256,
      actualSha256,
      bytes: stat.size,
      reason: 'sha256 不匹配',
    };
  }

  return {
    path,
    status: 'pass',
    expectedSha256,
    actualSha256,
    bytes: stat.size,
    reason: null,
  };
}

function resolveAssetRoot(manifest: ConsumerManifest, options: VerifyNativeAssetsOptions): string {
  const explicitRoot = options.assetRoot ?? options.root ?? options.fromRoot;
  if (explicitRoot) {
    return resolve(options.cwd ?? process.cwd(), String(explicitRoot));
  }
  const manifestRoot = manifest.assetRoot ?? manifest.sdkRoot ?? manifest.root;
  if (manifestRoot) {
    return resolve(manifest[manifestBaseDirKey] ?? options.cwd ?? process.cwd(), String(manifestRoot));
  }
  return manifest[manifestBaseDirKey] ?? resolve(options.cwd ?? process.cwd());
}

function resolveAssetPath(root: string, relPath: string): string {
  if (isAbsolute(relPath)) {
    throw new Error(`asset path 必须是相对路径：${relPath}`);
  }
  const target = resolve(root, relPath);
  assertInside(root, target, 'asset path');
  return target;
}

function resolveCopyTarget(root: string, relPath: string): string {
  if (isAbsolute(relPath)) {
    throw new Error(`copy target path 必须来自相对 asset path：${relPath}`);
  }
  const target = resolve(root, relPath);
  assertInside(root, target, 'copy target');
  return target;
}

function normalizeAssetRelPath(path: string): string {
  const normalized = path.replaceAll('\\', '/');
  if (normalized.split('/').some((part) => part === '..')) {
    throw new Error(`asset path 禁止包含 ..：${path}`);
  }
  return normalized;
}

function assertInside(root: string, target: string, label: string): void {
  const rel = relative(resolve(root), resolve(target));
  if (rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))) {
    return;
  }
  throw new Error(`${label} 越界：${target}`);
}

function sha256File(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

function resolveHostProfile(host: string): HostProfileSpec {
  return hostProfiles.get(host) ?? {
    targets: [host],
    kinds: [host],
    requiresNative: nativeTargets.has(host),
  };
}

function normalizeHost(host: string | null | undefined): string {
  return normalizeTarget(host || 'node');
}

function normalizeTarget(target: string | null | undefined): string {
  return String(target ?? '').trim().toLowerCase().replaceAll('-', '_');
}

function normalizeStatus(status: string | null | undefined): string {
  const normalized = String(status ?? 'unavailable').trim().toLowerCase();
  if (okStatuses.has(normalized)) return normalized;
  if (blockedStatuses.has(normalized)) return normalized === 'blocked' ? 'blocked' : 'unavailable';
  if (normalized === 'mock' || normalized === 'not-required') return normalized;
  return normalized || 'unavailable';
}

function isOkStatus(status: string): boolean {
  return okStatuses.has(normalizeStatus(status));
}

function isBlockedStatus(status: string): boolean {
  const normalized = normalizeStatus(status);
  return normalized === 'blocked' || normalized === 'unavailable';
}

function asArray<T>(value: T | T[] | undefined | null): T[] {
  if (value === undefined || value === null) return [];
  return Array.isArray(value) ? value : [value];
}
