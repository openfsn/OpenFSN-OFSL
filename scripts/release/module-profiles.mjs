// @aiep ofsl-ofstd-v0-2-0-numeric-math-binary-plan#numeric-conformance-delivery
// @aiep ofsl-ofstd-v0-2-0-numeric-math-binary-plan#feature/numeric-conformance-delivery
// release 模块白名单：明确区分 activeProfiles（来自 modules.json）与 release 资格模块（来自 release-eligible-modules.mjs / commandGates.mjs）。
import { loadModulesRegistry } from '../generator/load-sdk-targets.mjs';
import { readRepositoryVersion } from '../lib/ofsl-contract-utils.mjs';
import { RELEASE_ELIGIBLE_MODULES } from './lib/release-eligible-modules.mjs';

export const DEFAULT_RELEASE_MODULE = 'crypto';

// `ofstd` 是对外聚合 profile 名；`foundation` 保留为现有 release 链的 canonical 实现名。
const RELEASE_MODULE_ALIASES = new Map([['ofstd', 'foundation']]);

function resolveProfileEntry(registry, profileName) {
  return registry.sdkCompositions?.[profileName] ?? registry.modules?.[profileName] ?? null;
}

function isProfileEntryStaged(profile) {
  return Boolean(profile && (profile.staged === true || profile.stage === 'staged'));
}

// 1) activeProfiles 层（来自 ofsl/registry/modules.json 唯一 SSOT）
export function listActiveProfiles(options = {}) {
  const activeProfiles = loadModulesRegistry(options).activeProfiles;
  return Array.isArray(activeProfiles) ? [...activeProfiles] : [];
}

export function isActiveProfile(profileName, options = {}) {
  const registry = loadModulesRegistry(options);
  const activeProfiles = Array.isArray(registry.activeProfiles) ? registry.activeProfiles : [];
  if (!activeProfiles.includes(profileName)) return false;
  const profile = resolveProfileEntry(registry, profileName);
  return Boolean(profile) && !isProfileEntryStaged(profile);
}

export function ofstdReleaseUnits(options = {}) {
  const units = loadModulesRegistry(options).sdkCompositions?.ofstd?.contractUnits ?? [];
  if (units.length === 0 || units[0] !== 'foundation') {
    throw new Error('sdkCompositions.ofstd.contractUnits 必须以 foundation 开头且非空');
  }
  return [...units];
}

// 2) release 资格模块层（来自 commandGates.mjs 唯一 SSOT，并校验必须在 activeProfiles 中且非 staged）
export function listReleaseEligibleModules(options = {}) {
  const registry = loadModulesRegistry(options);
  const activeProfiles = new Set(Array.isArray(registry.activeProfiles) ? registry.activeProfiles : []);
  return RELEASE_ELIGIBLE_MODULES.filter((canonicalModuleName) => {
    const profileName = canonicalModuleName === 'foundation' ? 'ofstd' : canonicalModuleName;
    const profile = resolveProfileEntry(registry, profileName);
    return Boolean(profile) && !isProfileEntryStaged(profile) && activeProfiles.has(profileName);
  });
}

export function isReleaseEligibleModule(moduleName, options = {}) {
  try {
    assertSupportedReleaseModule(moduleName, options);
    return true;
  } catch {
    return false;
  }
}

export function assertSupportedReleaseModule(moduleName, options = {}) {
  const canonicalModuleName = RELEASE_MODULE_ALIASES.get(moduleName) ?? moduleName;
  const registry = loadModulesRegistry(options);
  const profileName = canonicalModuleName === 'foundation' ? 'ofstd' : canonicalModuleName;
  const profile = resolveProfileEntry(registry, profileName);
  if (!profile) {
    throw new Error(`unsupported release module: ${moduleName}`);
  }
  const activeProfiles = new Set(Array.isArray(registry.activeProfiles) ? registry.activeProfiles : []);
  if (isProfileEntryStaged(profile) || !activeProfiles.has(profileName)) {
    throw new Error(`release module ${moduleName} is not active`);
  }
  if (!RELEASE_ELIGIBLE_MODULES.includes(canonicalModuleName)) {
    throw new Error(`unsupported release module: ${moduleName}`);
  }
  return canonicalModuleName;
}

export function parseReleaseModule(args) {
  const index = args.findIndex((arg) => arg === '--module' || arg.startsWith('--module='));
  if (index === -1) {
    return DEFAULT_RELEASE_MODULE;
  }
  const arg = args[index];
  const moduleName = arg === '--module'
    ? args[index + 1]
    : arg.slice('--module='.length);
  if (!moduleName || moduleName.startsWith('--')) {
    throw new Error('missing release module after --module');
  }
  return assertSupportedReleaseModule(moduleName);
}

// WHY：Foundation 产品版本来自 openfsn.package.json；ABI revision 仍由 ABI 自身版本域管理。
export function expectedReleaseVersion(moduleName) {
  const canonicalModuleName = assertSupportedReleaseModule(moduleName);
  if (canonicalModuleName !== 'foundation') return undefined;
  return readRepositoryVersion();
}
