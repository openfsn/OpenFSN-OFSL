// @aiep ofsl-tooling-plan-0052-v3-header-only-cpp-sdk-api-v2-and-native-closure#feature/native-c-abi-packaging-closure
// Native 组件只物化当前宿主的纯 C ABI 已构建库、零 STL Header-Only 公开头与 CMake 链接闭包。
import { basename, resolve } from 'node:path';
import { preparePackageApiEmitContexts } from '../generator/generate-from-idl.mjs';
import { getOfslNativeLibraryPlan } from '../lib/ofsl-package-plan.mjs';
import { resolveOfslLayoutPath } from '../lib/ofsl-output-layout.mjs';
import { nativeBinaryArtifactSpecs, networkRuntimeArtifactSpecs, resolveNativeArtifactTarget } from '../native/native-artifact-specs.mjs';
import { readNativeStaticLinkClosure } from '../native/native-static-link-closure.mjs';
import { listCppSdkOwnerHeaderClosure } from './materialize-delivery-inventory.mjs';
import {
  formatCompositionCmakeConfigName,
  materializeCompactCompositionCmakeConfig,
  materializeNetworkRuntimeCmakeConfig,
  materializeUnitCmakeConfig,
} from './materialize-cmake-config.mjs';
import { copyPermissionCatalogs } from './permission-catalog-delivery.mjs';
import { writePackageApiCatalog } from './package-api-catalog.mjs';
import { resolveApiMatrix, verifyMatrixCatalog } from '../quality/check-api-matrix.mjs';
import { copyComponentFile, exactDependencies } from './component-package-utils.mjs';

const runtimeHeaders = ['ofsn_alloc.h', 'ofsn_abi.h', 'ofsn_authority.h', 'ofsn_context.h', 'ofsn_runtime_debug.h',
  'ofsn_policy.h', 'ofsn_runtime.h', 'ofsn_random.h', 'ofsn_status.h'];
const cppRuntimeHeaders = ['ofsn_cpp_sdk_base.hpp', 'ofsn_cpp_json.hpp'];

// 纯 C ABI 动态库交付不绑定静态 CRT；仅含 static-library 资产时保留构建 CRT 标识。
function resolveComponentAbi(nativeIdentity, assets) {
  if (!nativeIdentity) return null;
  const hasStaticLibrary = [...assets.values()].some((asset) => asset.role === 'static-library');
  const { crt, ...base } = nativeIdentity;
  return {
    ...base,
    boundary: 'c-abi',
    ...(hasStaticLibrary && crt ? { crt } : {}),
  };
}

export function projectNativeComponent({ layout, packagePlan, registry, identity, units, profile, packageRoot, nativeIdentity, databaseNativeValidation = false }) {
  const { sourceRoot, generated, libraries, outputBaseRoot, mode, candidateId, outputTarget } = layout.paths;
  const dirs = Object.fromEntries(Object.entries(layout.config.directories.modules.native)
    .map(([key, path]) => [key, path.replaceAll('\\', '/')]));
  const apiPath = layout.config.api.replaceAll('\\', '/');
  const nativeRoot = resolve(libraries, 'native');
  const cHeaders = new Set();
  const cppHeaders = new Set();
  const assets = new Map();
  const bindings = [];
  const configNames = [];
  const isCompactComposition = profile === 'ofstd' || units.length > 1;
  const compositionConfigName = isCompactComposition ? formatCompositionCmakeConfigName(profile) : null;
  for (const header of runtimeHeaders) copyComponentFile(resolve(sourceRoot, 'cpp/runtime', header), packageRoot, `${dirs.include}/${header}`);
  for (const header of cppRuntimeHeaders) {
    const path = `${dirs.include}/${header}`;
    copyComponentFile(resolve(sourceRoot, 'cpp/runtime', header), packageRoot, path);
    cppHeaders.add(path);
  }
  for (const unit of units) {
    const descriptor = registry.modules[unit];
    const surface = descriptor?.sdkSurface;
    if (!surface) throw new Error(`Native 组件缺少 SDK surface：${unit}`);
    const unitC = unit === 'foundation' ? ['ofsn_abi.h', 'ofsn_alloc.h', 'ofsn_random.h', 'ofsn_status.h'] : [`ofsn_${unit}.h`];
    for (const header of unitC) {
      const source = unit === 'foundation' ? resolve(sourceRoot, 'cpp/runtime', header)
        : resolveOfslLayoutPath(layout, `cpp/c_api/${header}`);
      const path = `${dirs.include}/${header}`;
      copyComponentFile(source, packageRoot, path);
      cHeaders.add(path);
      bindings.push({ id: `c:${unit}:${header}`, language: 'c', format: 'header', entry: path, moduleName: unit });
    }
    const ownerHeaders = listCppSdkOwnerHeaderClosure(unit, surface, generated, sourceRoot)
      .filter((header) => header !== 'OFSLError.hpp');
    const publicHeaders = unit === 'foundation'
      ? [`${surface}.hpp`, 'SecureRandom.hpp', 'Version.hpp', 'Capability.hpp', 'Status.hpp']
      : [`${surface}.hpp`, `${surface}Types.hpp`];
    for (const header of new Set([...publicHeaders, ...ownerHeaders])) {
      const path = `${dirs.include}/${header}`;
      copyComponentFile(resolve(generated, 'cpp_sdk', unit, ...header.split('/')), packageRoot, path);
      cppHeaders.add(path);
    }
    for (const header of publicHeaders) bindings.push({ id: `cpp:${unit}:${header}`, language: 'cpp',
      format: 'header', entry: `${dirs.include}/${header}`, moduleName: unit });
    const [library] = getOfslNativeLibraryPlan(packagePlan, [`unit:${unit}`]);
    const closure = library.linkage === 'shared' ? null : readNativeStaticLinkClosure({ nativeRoot, library });
    for (const spec of nativeBinaryArtifactSpecs({ unit, family: descriptor.family, library, nativeRoot,
      includeNetworkRuntime: false,
      ...(closure ? { staticLinkClosure: closure } : {}) })) {
      const path = `${dirs[spec.deliveryKind]}/${basename(spec.path)}`;
      copyComponentFile(resolveOfslLayoutPath(layout, spec.path), packageRoot, path);
      const previous = assets.get(path);
      if (previous && previous.role !== spec.role) throw new Error(`Native 资产角色冲突：${path}`);
      assets.set(path, { path, role: spec.role });
    }
    const rawName = `OFSL${surface}`;
    const name = isCompactComposition && rawName === compositionConfigName ? `${rawName}Unit` : rawName;
    if (configNames.includes(name)) throw new Error(`Native CMake 名称冲突：${name}`);
    configNames.push(name);
    materializeUnitCmakeConfig({ scopeRoot: packageRoot, unit, packagePlan, registry, family: descriptor.family,
      sourceRoot, component: { name, directories: dirs, closure } });
  }
  const cmake = isCompactComposition
    ? materializeCompactCompositionCmakeConfig({ scopeRoot: packageRoot, compositionName: profile, packagePlan, units, configNames })
    : `${configNames[0]}Config.cmake`;
  const contexts = preparePackageApiEmitContexts(units, { outputRoot: outputBaseRoot, mode, candidateId,
    outputTarget, packageLicense: layout.config.license, apiPath, packagePlan });
  const api = writePackageApiCatalog({ packageRoot, surfaceKind: 'module-delivery', packageIdentity: { name: identity.name, version: identity.version },
    emitContexts: contexts, bindings, ...(units.length === 1 ? { moduleName: units[0], sdkSurface: registry.modules[units[0]].sdkSurface } : {}),
    apiPath });
  verifyMatrixCatalog(resolveApiMatrix(), api, units);
  copyPermissionCatalogs({ rootDir: sourceRoot, generatedRoot: generated, packageRoot, moduleNames: units,
    compositionName: isCompactComposition ? profile : null, nativeRoot, packagePlan,
    validationLayout: databaseNativeValidation && mode === 'release' && Boolean(candidateId)
      && outputTarget !== 'web' && profile === 'database' && units.length === 1 && units[0] === 'database' ? layout : null });
  return { abi: resolveComponentAbi(nativeIdentity, assets), dependencies: exactDependencies(packagePlan, identity), sdks: {
    c: { headers: [...cHeaders].sort() }, cpp: { headers: [...cppHeaders].sort() },
    cmake: { config: cmake, targets: [...new Set([...units.map((unit) => `OFSL::${unit}`), ...(isCompactComposition ? [`OFSL::${profile}`] : [])])] },
    native: { assets: [...assets.values()].sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0) },
  } };
}

// 独立构建 @openfsn/ofsl-network-runtime Native 支持组件，仅交付共享运行库与 CMake 包配置。
export function projectNativeSupport({ layout, packagePlan, identity, packageRoot, nativeIdentity }) {
  if (identity.id !== 'support:network-runtime') {
    throw new Error(`未知 Native 支持组件：${identity.id}`);
  }
  const dirs = Object.fromEntries(Object.entries(layout.config.directories.modules.native)
    .map(([key, path]) => [key, path.replaceAll('\\', '/')]));
  const target = resolveNativeArtifactTarget();
  const assets = new Map();
  for (const spec of networkRuntimeArtifactSpecs({ platform: target.platform, arch: target.arch })) {
    const path = `${dirs[spec.deliveryKind]}/${basename(spec.path)}`;
    copyComponentFile(resolveOfslLayoutPath(layout, spec.path), packageRoot, path);
    const previous = assets.get(path);
    if (previous && previous.role !== spec.role) throw new Error(`Native 资产角色冲突：${path}`);
    assets.set(path, { path, role: spec.role });
  }
  materializeNetworkRuntimeCmakeConfig({
    scopeRoot: packageRoot,
    packagePlan,
    platform: target.platform,
    arch: target.arch,
    directories: dirs,
  });
  return {
    abi: resolveComponentAbi(nativeIdentity, assets),
    dependencies: exactDependencies(packagePlan, identity),
    sdks: {
      cmake: {
        config: 'OFSLNetworkRuntimeConfig.cmake',
        targets: ['ofsl_network_native_runtime', 'OFSL::network_runtime'],
      },
      native: {
        assets: [...assets.values()].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)),
      },
    },
  };
}
