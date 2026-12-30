import { readFileSync } from 'node:fs';
import { nativeStaticLinkMetadataName, readNativeStaticLinkClosure, validateNativeStaticLinkClosure } from './native-static-link-closure.mjs';

const TARGETS = new Map([
  ['linux:x64', Object.freeze({ platform: 'linux', arch: 'x64', outputTarget: 'linux-x64', releasePlatform: 'linux-x64', deliveryDirectory: 'linux-x64', sharedExtension: '.so' })],
  ['linux:arm64', Object.freeze({ platform: 'linux', arch: 'arm64', outputTarget: 'linux-arm64', releasePlatform: 'linux-aarch64', deliveryDirectory: 'linux-aarch64', sharedExtension: '.so' })],
  ['win32:x64', Object.freeze({ platform: 'win32', arch: 'x64', outputTarget: 'windows-x64', releasePlatform: 'win32-x64', deliveryDirectory: 'windows-x64', sharedExtension: '.dll' })],
  ['darwin:x64', Object.freeze({ platform: 'darwin', arch: 'x64', outputTarget: 'macos-x64', releasePlatform: 'darwin-x64', deliveryDirectory: 'macos-x86_64', sharedExtension: '.dylib' })],
  ['darwin:arm64', Object.freeze({ platform: 'darwin', arch: 'arm64', outputTarget: 'macos-arm64', releasePlatform: 'darwin-arm64', deliveryDirectory: 'macos-aarch64', sharedExtension: '.dylib' })],
]);

// RFC-0056 扩展交叉/移动 Native 输出目标定义（不改变宿主必过矩阵 NATIVE_RELEASE_PLATFORMS）。
const EXTENDED_TARGETS = new Map([
  ['android:arm64', Object.freeze({ platform: 'android', arch: 'arm64', outputTarget: 'android-arm64', releasePlatform: 'android-arm64', deliveryDirectory: 'android-arm64', sharedExtension: '.so' })],
  ['ios:arm64', Object.freeze({ platform: 'ios', arch: 'arm64', outputTarget: 'ios-arm64', releasePlatform: 'ios-arm64', deliveryDirectory: 'ios-arm64', sharedExtension: '.dylib' })],
]);

export const NATIVE_OUTPUT_TARGETS = Object.freeze([...TARGETS.values()].map(({ outputTarget }) => outputTarget));

export const EXTENDED_NATIVE_OUTPUT_TARGETS = Object.freeze([...EXTENDED_TARGETS.values()].map(({ outputTarget }) => outputTarget));

export const ALL_NATIVE_OUTPUT_TARGETS = Object.freeze([...NATIVE_OUTPUT_TARGETS, ...EXTENDED_NATIVE_OUTPUT_TARGETS]);

export const NATIVE_RELEASE_PLATFORMS = Object.freeze(
  [...TARGETS.values()].map(({ releasePlatform, platform, arch }) => (
    Object.freeze({ releasePlatform, platform, arch })
  )),
);

export const EXTENDED_NATIVE_RELEASE_PLATFORMS = Object.freeze(
  [...EXTENDED_TARGETS.values()].map(({ releasePlatform, platform, arch }) => (
    Object.freeze({ releasePlatform, platform, arch })
  )),
);

export const ALL_NATIVE_RELEASE_PLATFORMS = Object.freeze([
  ...NATIVE_RELEASE_PLATFORMS,
  ...EXTENDED_NATIVE_RELEASE_PLATFORMS,
]);

export function resolveNativeArtifactTarget(platform = process.platform, arch = process.arch, { includeExtended = false } = {}) {
  const target = TARGETS.get(`${platform}:${arch}`) ?? (includeExtended ? EXTENDED_TARGETS.get(`${platform}:${arch}`) : undefined);
  if (!target) {
    throw new Error(`不支持的 Native artifact 宿主：${platform}/${arch}`);
  }
  return { ...target };
}

export function resolveNativeConsumerTarget(platform, arch) {
  const target = [...TARGETS.values()].find((item) => item.arch === arch
    && (item.platform === 'win32' ? 'windows' : item.platform) === platform);
  if (!target) throw new Error(`不支持的 Native consumer 资产目标：${platform}/${arch}`);
  return { ...target };
}

export function resolveNativeCppSdkMode({ unit, family = null } = {}) {
  if (typeof unit !== 'string' || !/^[a-z][a-z0-9_]*$/u.test(unit)) {
    throw new Error('native artifact unit 必须是安全模块名');
  }
  if (unit === 'foundation') return 'none';
  if (family === 'network' || unit.startsWith('network_')) return 'embedded';
  return 'separate';
}

// 纯能力/纯值计算 Network 单元不链接共享 Native Network 运行时；其余 network_* 单元与 modules.json / CMake 保持同步。
const PURE_NETWORK_UNITS_WITHOUT_SHARED_RUNTIME = new Set([
  'network_capability',
  'network_cidr',
]);

function deriveNetworkSharedRuntimeUnits() {
  const registry = JSON.parse(readFileSync(new URL('../../ofsl/registry/modules.json', import.meta.url), 'utf8'));
  const units = Object.keys(registry.modules ?? {})
    .filter((unit) => unit.startsWith('network_') && !PURE_NETWORK_UNITS_WITHOUT_SHARED_RUNTIME.has(unit))
    .sort();
  return Object.freeze(new Set(units));
}

const NETWORK_SHARED_RUNTIME_UNITS = deriveNetworkSharedRuntimeUnits();

export function requiresSharedNetworkRuntime(unit) {
  return typeof unit === 'string' && NETWORK_SHARED_RUNTIME_UNITS.has(unit);
}

export const NETWORK_RUNTIME_ABI_MAJOR = 1;

// 共享 Network 运行时采用 ABI 主版本输出名（禁止夹带产品小版本号）；Linux 实体名直接对齐 DT_SONAME 以兼容无链接包校验。
export function networkRuntimeArtifactSpecs({
  unit = 'network_runtime',
  platform = process.platform,
  arch = process.arch,
  releasePlatform = null,
} = {}) {
  const target = resolveNativeArtifactTarget(platform, arch);
  const prefix = releasePlatform ? `dist/native/${releasePlatform}/` : '';
  const runtimeBase = `${prefix}build/native/network-providers`;
  if (platform === 'win32') {
    return [
      binarySpec(unit, target, `${runtimeBase}/ofsl_network_native_runtime_v${NETWORK_RUNTIME_ABI_MAJOR}.dll`, 'runtime-shared-library', 'bin'),
      binarySpec(unit, target, `${runtimeBase}/ofsl_network_native_runtime_v${NETWORK_RUNTIME_ABI_MAJOR}.lib`, 'runtime-import-library', 'lib'),
    ];
  }
  if (platform === 'linux') {
    const soname = `libofsl_network_native_runtime_v${NETWORK_RUNTIME_ABI_MAJOR}.so.${NETWORK_RUNTIME_ABI_MAJOR}`;
    return [
      { ...binarySpec(unit, target, `${runtimeBase}/${soname}`, 'runtime-shared-library', 'bin'), soname },
    ];
  }
  return [
    binarySpec(unit, target, `${runtimeBase}/libofsl_network_native_runtime_v${NETWORK_RUNTIME_ABI_MAJOR}${target.sharedExtension}`, 'runtime-shared-library', 'bin'),
  ];
}

export function nativeBinaryArtifactSpecs({
  unit,
  platform = process.platform,
  arch = process.arch,
  releasePlatform = null,
  family = null,
  cppSdkMode = resolveNativeCppSdkMode({ unit, family }),
  linkage = 'shared',
  library = null,
  nativeRoot = null,
  staticLinkClosure = null,
  includeNetworkRuntime = false,
} = {}) {
  if (typeof unit !== 'string' || !/^[a-z][a-z0-9_]*$/u.test(unit)) {
    throw new Error('native artifact unit 必须是安全模块名');
  }
  if (!['none', 'separate', 'embedded'].includes(cppSdkMode)) {
    throw new Error(`未知 C++ SDK Native artifact 模式：${cppSdkMode}`);
  }
  const target = resolveNativeArtifactTarget(platform, arch);
  linkage = library?.linkage ?? linkage;
  if (!['shared', 'static', 'both'].includes(linkage)) throw new Error(`未知 Native linkage：${linkage}`);
  const prefix = releasePlatform ? `dist/native/${releasePlatform}/` : '';
  const id = library?.id ?? unit;
  const base = `${prefix}build/native/${id}`;
  if (linkage !== 'shared' && nativeRoot) staticLinkClosure ??= readNativeStaticLinkClosure({ nativeRoot, library });
  if (library && linkage !== 'shared' && !staticLinkClosure) throw new Error(`Native 静态产物必须读取真实依赖元数据：${id}`);
  if (linkage !== 'shared' && staticLinkClosure) validateNativeStaticLinkClosure(staticLinkClosure, library);
  const specs = platform === 'win32'
    ? [
        ...(linkage !== 'static' ? [binarySpec(unit, target, `${base}/ofsl_${id}.dll`, 'shared-library', 'bin'),
          binarySpec(unit, target, `${base}/ofsl_${id}.lib`, 'import-library', 'lib')] : []),
        ...(linkage !== 'shared' ? [binarySpec(unit, target, `${base}/ofsl_${id}_static.lib`, 'static-library', 'lib')] : []),
      ]
    : [
        ...(linkage !== 'static' ? [binarySpec(unit, target, `${base}/libofsl_${id}${target.sharedExtension}`, 'shared-library', 'bin')] : []),
        ...(linkage !== 'shared' ? [binarySpec(unit, target, `${base}/libofsl_${id}_static.a`, 'static-library', 'lib')] : []),
      ];
  if (linkage !== 'shared' && staticLinkClosure) {
    specs.push(binarySpec(unit, target, `${base}/${nativeStaticLinkMetadataName(library)}`, 'static-link-metadata', 'lib'));
    for (const archive of staticLinkClosure.archives) {
      specs.push(binarySpec(unit, target, `${prefix}build/native/${archive.path}`, 'dependency-static-library', 'lib'));
    }
  } else if (linkage !== 'shared' && !(library?.units ?? [unit]).includes('foundation')) {
    specs.push(binarySpec(unit, target,
      `${prefix}build/native/runtime/${platform === 'win32' ? 'ofsl_runtime.lib' : 'libofsl_runtime.a'}`,
      'runtime-static-library', 'lib'));
  }
  if (includeNetworkRuntime && linkage !== 'static' && (library?.units ?? [unit]).some(requiresSharedNetworkRuntime)) {
    specs.push(...networkRuntimeArtifactSpecs({ unit, platform, arch, releasePlatform }));
  }
  if (cppSdkMode === 'separate') {
    specs.push(binarySpec(
      unit,
      target,
      `${prefix}build/native/${unit}/${platform === 'win32' ? `ofsl_${unit}_cpp_sdk_static.lib` : `libofsl_${unit}_cpp_sdk_static.a`}`,
      'cpp-sdk-static-library',
      'lib',
    ));
  }
  return specs;
}

export function nativeDemoArtifactSpec({
  unit,
  platform = process.platform,
  arch = process.arch,
  releasePlatform = null,
} = {}) {
  if (typeof unit !== 'string' || !/^[a-z][a-z0-9_]*$/u.test(unit)) {
    throw new Error('native demo artifact unit 必须是安全模块名');
  }
  const target = resolveNativeArtifactTarget(platform, arch);
  const prefix = releasePlatform ? `dist/native/${releasePlatform}/` : '';
  const filename = platform === 'win32' ? `ofsl_${unit}_demo.exe` : `ofsl_${unit}_demo`;
  return binarySpec(
    unit,
    target,
    `${prefix}build/native/${unit}/${filename}`,
    'demo-executable',
    'bin',
  );
}

export function materializedNativeArtifactPaths({
  unit,
  scope,
  platform = process.platform,
  arch = process.arch,
  family = null,
  cppSdkMode,
  linkage,
  library,
  nativeRoot,
  staticLinkClosure,
} = {}) {
  if (typeof scope !== 'string' || scope.length === 0) {
    throw new Error('materialized native artifact scope 必须是非空字符串');
  }
  return nativeBinaryArtifactSpecs({ unit, platform, arch, family, cppSdkMode, linkage, library, nativeRoot, staticLinkClosure }).map((spec) => (
    `${scope}/${spec.deliveryKind}/${spec.deliveryDirectory}/${spec.path.split('/').at(-1)}`
  ));
}

function binarySpec(unit, target, path, role, deliveryKind) {
  return {
    path,
    kind: 'native',
    module: unit,
    platform: target.platform,
    arch: target.arch,
    role,
    deliveryKind,
    deliveryDirectory: target.deliveryDirectory,
  };
}
