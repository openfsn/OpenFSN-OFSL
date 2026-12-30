// @aiep ofsl-network-v2-6-family-integration-plan#implementation/sdk-materialize-selection
// 解析 SDK 物化范围，确保 profile、模块集合与 composition registry 保持同源。
import { repoRoot } from './sdk-packages.mjs';
import {
  listModuleNames,
  loadModulesRegistry,
} from '../generator/load-sdk-targets.mjs';

const materializeDeliverySurfaces = new Set(['full', 'native-cpp', 'wasm-ts']);

export function resolveMaterializeDeliverySurface(deliverySurface = 'full') {
  const resolved = deliverySurface ?? 'full';
  if (!materializeDeliverySurfaces.has(resolved)) {
    throw new Error(`materialize deliverySurface 不受支持：${resolved}`);
  }
  return resolved;
}

export function assertWasmTsMaterializeRequest({ deliverySurface, skipBuild, releaseVersion, moduleNames, profileName }) {
  if (deliverySurface !== 'wasm-ts') return;
  if (skipBuild !== true) throw new Error('wasm-ts 投影只允许 skipBuild: true');
  if (releaseVersion !== undefined) throw new Error('wasm-ts 投影禁止 releaseVersion');
  if (moduleNames.length !== 1 || profileName !== moduleNames[0]) {
    throw new Error('wasm-ts 投影只接受单一 contract unit 与同名 profile');
  }
}

export function resolvePackModuleArg({
  moduleNames,
  profileName = null,
  allModuleNames = listModuleNames(),
}) {
  if (profileName) return ` --module ${profileName}`;
  const selected = new Set(moduleNames);
  if (selected.size === allModuleNames.length && allModuleNames.every((moduleName) => selected.has(moduleName))) {
    return '';
  }
  if (moduleNames.length === 0) throw new Error('materialize 至少需要一个模块');
  return ` --module ${moduleNames[0]}`;
}

export function resolveMaterializeSelection({ moduleNames, profileName = null, rootDir = repoRoot }) {
  const registry = loadModulesRegistry({ rootDir });
  if (!Array.isArray(moduleNames) || moduleNames.length === 0) {
    throw new Error('materialize 至少需要一个模块');
  }
  const uniqueNames = new Set(moduleNames);
  if (uniqueNames.size !== moduleNames.length) {
    throw new Error('materialize 模块列表包含重复项');
  }
  for (const moduleName of moduleNames) {
    if (!/^[a-z][a-z0-9_]*$/.test(moduleName) || !registry.modules?.[moduleName]) {
      throw new Error(`materialize 包含未知或不安全模块：${moduleName}`);
    }
  }

  const matches = (expected) => expected.length === uniqueNames.size
    && expected.every((moduleName) => uniqueNames.has(moduleName));
  if (profileName) {
    const expected = registry.sdkCompositions?.[profileName]?.contractUnits
      ?? (registry.modules?.[profileName] ? [profileName] : null);
    if (!expected || !matches(expected)) {
      throw new Error(`materialize profile 与模块集合不一致：${profileName}`);
    }
    return profileName;
  }
  for (const [compositionName, composition] of Object.entries(registry.sdkCompositions ?? {})) {
    if (matches(composition.contractUnits ?? [])) return compositionName;
  }
  return moduleNames.length === 1 ? moduleNames[0] : null;
}

export function shouldMaterializeNetworkCppComposition(profileName, rootDir = repoRoot) {
  if (!profileName) return false;
  const registry = loadModulesRegistry({ rootDir });
  const units = registry.sdkCompositions?.[profileName]?.contractUnits;
  return Array.isArray(units)
    && units.length > 0
    && units.every((moduleName) => registry.modules?.[moduleName]?.family === 'network');
}

export function resolveConsumerManifestModuleNames({
  activeModuleNames,
  materializedModuleNames: _materializedModuleNames,
  profileName: _profileName = null,
}) {
  return [...activeModuleNames];
}

export function consumerCompositionName(profileName, rootDir = repoRoot) {
  if (!profileName) return null;
  const composition = loadModulesRegistry({ rootDir }).sdkCompositions?.[profileName];
  return composition?.identity?.packageName || composition?.packageName ? profileName : null;
}
