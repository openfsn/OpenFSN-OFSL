#!/usr/bin/env node
// SDK 目标注册表加载层：从 sdk-targets.json + modules.json + idlc-schema-map 展开模块 emit 模板清单。
// 单一职责：只读注册表与 map，输出 [templatePath, outputPath][]；不渲染、不校验 IDL 语义。
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { readJson, repoRoot } from '../lib/ofsl-contract-utils.mjs';

const SDK_TARGETS_PATH = 'ofsl/registry/sdk-targets.json';
const MODULES_PATH = 'ofsl/registry/modules.json';
const SCHEMA_MAP_PATH = 'generator/src/idlc-schema-map.json';
export const DEFAULT_ACTIVE_PROFILE_NAMES = Object.freeze(loadModulesRegistry().activeProfiles);

export function loadSdkTargetsRegistry(options = {}) {
  return readRegistry(SDK_TARGETS_PATH, options.rootDir);
}

export function loadModulesRegistry(options = {}) {
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    throw new Error('modules registry options 必须为 object');
  }
  if (Object.hasOwn(options, 'registry')) {
    if (Object.hasOwn(options, 'rootDir')) {
      throw new Error('modules registry 不得同时提供 rootDir 与 registry');
    }
    return assertInjectedModulesRegistry(options.registry);
  }
  return readRegistry(MODULES_PATH, options.rootDir);
}

export function loadIdlcSchemaMap() {
  return readJson(SCHEMA_MAP_PATH);
}

function readRegistry(relativePath, rootDir) {
  if (!rootDir) return readJson(relativePath);
  return JSON.parse(readFileSync(resolve(rootDir, relativePath), 'utf8'));
}

function assertInjectedModulesRegistry(registry) {
  if (!registry || typeof registry !== 'object' || Array.isArray(registry)) {
    throw new Error('显式 modules registry 必须为 object');
  }
  if (!registry.modules || typeof registry.modules !== 'object' || Array.isArray(registry.modules)
      || !registry.sdkCompositions || typeof registry.sdkCompositions !== 'object' || Array.isArray(registry.sdkCompositions)) {
    throw new Error('显式 modules registry 必须包含 modules 与 sdkCompositions object');
  }
  const activeProfiles = registry.activeProfiles;
  if (!Array.isArray(activeProfiles) || activeProfiles.length === 0
      || activeProfiles.some((name) => typeof name !== 'string' || name.trim().length === 0)
      || new Set(activeProfiles).size !== activeProfiles.length) {
    throw new Error('显式 modules registry activeProfiles 必须是非空、唯一的名称数组');
  }
  for (const profileName of activeProfiles) {
    const hasComposition = Object.hasOwn(registry.sdkCompositions, profileName);
    if (!hasComposition && !Object.hasOwn(registry.modules, profileName)) {
      throw new Error(`显式 modules registry active profile 未知：${profileName}`);
    }
    const profile = hasComposition
      ? registry.sdkCompositions[profileName]
      : registry.modules[profileName];
    if (profile?.staged === true) {
      throw new Error(`activeProfiles: staged profile ${profileName} cannot be active by default`);
    }
    if (!hasComposition) continue;
    const units = registry.sdkCompositions[profileName]?.contractUnits;
    if (!Array.isArray(units) || units.length === 0
        || units.some((unit) => typeof unit !== 'string' || unit.trim().length === 0)
        || new Set(units).size !== units.length) {
      throw new Error(`显式 modules registry active composition ${profileName} 的 contractUnits 无效`);
    }
    for (const unit of units) {
      if (!Object.hasOwn(registry.modules, unit)) {
        throw new Error(`显式 modules registry active composition ${profileName} 包含未知 contractUnit：${unit}`);
      }
    }
  }
  return registry;
}

/**
 * 将 idlc-schema-map 的 output 占位符替换为模块实际路径。
 * @param {string} outputTemplate
 * @param {string} moduleName
 * @param {string} sdkSurface
 */
export function resolveOutputPath(outputTemplate, moduleName, sdkSurface) {
  const modulePascal = toPascalCase(moduleName);
  return outputTemplate
    .replaceAll('<SdkSurface>', sdkSurface)
    .replaceAll('<Module>', modulePascal)
    .replaceAll('<module>', moduleName);
}

/**
 * 为指定模块展开 emit 模板列表（alwaysEmit + 启用的 sdkTargets）。
 * @param {{ moduleName: string, sdkTargetIds?: string[], failures?: string[] }} options
 * @returns {Array<[string, string]>}
 */
export function expandTemplatesForModule(options) {
  const { moduleName, failures = [] } = options;
  const isTestFixture = options.deliveryProfile === 'test_fixture';
  const sdkTargets = loadSdkTargetsRegistry();
  const schemaMap = loadIdlcSchemaMap();
  const mapByPath = new Map((schemaMap.templates ?? []).map((entry) => [entry.path, entry]));
  const profile = isTestFixture ? null : resolveModuleProfile(moduleName, failures, options);
  const sdkSurface = options.sdkSurface ?? profile?.sdkSurface;
  if (!sdkSurface) {
    failures.push(`modules.${moduleName}.sdkSurface: missing from ${MODULES_PATH}`);
  }

  const targetIds = options.sdkTargetIds ?? resolveModuleSdkTargetIds(moduleName, failures, options);
  const isFoundation = !isTestFixture && profile?.contractKind === 'foundation';
  const groupNames = [
    ...(isFoundation
      ? (sdkTargets.foundationAlwaysEmitTemplateGroups ?? [])
      : (sdkTargets.alwaysEmitTemplateGroups ?? [])),
    ...targetIds.map((targetId) => {
      const target = findTargetById(sdkTargets, targetId);
      if (!target) {
        failures.push(`sdk-target ${targetId}: not found in ${SDK_TARGETS_PATH}`);
        return null;
      }
      return isFoundation ? target.foundationTemplateGroup : target.templateGroup;
    }).filter(Boolean),
  ];

  const seen = new Set();
  /** @type {Array<[string, string]>} */
  const templates = [];

  for (const groupName of groupNames) {
    const paths = sdkTargets.templateGroups?.[groupName];
    if (!paths) {
      failures.push(`templateGroups.${groupName}: missing in ${SDK_TARGETS_PATH}`);
      continue;
    }
    for (const templatePath of paths) {
      if (seen.has(templatePath)) {
        continue;
      }
      seen.add(templatePath);
      const mapEntry = mapByPath.get(templatePath);
      if (!mapEntry) {
        failures.push(`${templatePath}: missing from ${SCHEMA_MAP_PATH}`);
        continue;
      }
      if (!existsSync(`${repoRoot}/${templatePath}`)) {
        failures.push(`${templatePath}: template file does not exist`);
        continue;
      }
      templates.push([templatePath, resolveOutputPath(mapEntry.output, moduleName, sdkSurface)]);
    }
  }

  return templates;
}

/**
 * @param {string} moduleName
 * @param {string[]} [failures]
 */
export function resolveModuleProfile(moduleName, failures = [], options = {}) {
  const modules = loadModulesRegistry(options);
  const profile = modules.modules?.[moduleName];
  if (!profile) {
    failures.push(`modules.${moduleName}: missing from ${MODULES_PATH}`);
    return null;
  }
  return profile;
}

/**
 * 解析模块归属的底层原生/WASM binaryUnit（未显式声明时回退为 unitId 自身）。
 * @param {string} moduleName
 * @param {{ rootDir?: string, registry?: object }} [options]
 * @returns {string}
 */
export function resolveModuleBinaryUnit(moduleName, options = {}) {
  const registry = loadModulesRegistry(options);
  const profile = registry.modules?.[moduleName];
  const binaryUnit = profile?.binaryUnit;
  return typeof binaryUnit === 'string' && binaryUnit.length > 0 ? binaryUnit : moduleName;
}

/**
 * 列出归属于同一 binaryUnit 的全部已登记契约单元名称（字典序稳定排序）。
 * @param {string} binaryUnit
 * @param {{ rootDir?: string, registry?: object }} [options]
 * @returns {string[]}
 */
export function listUnitsByBinaryUnit(binaryUnit, options = {}) {
  const registry = loadModulesRegistry(options);
  const units = [];
  for (const unitName of Object.keys(registry.modules ?? {})) {
    if (resolveModuleBinaryUnit(unitName, { registry }) === binaryUnit) {
      units.push(unitName);
    }
  }
  return units.sort();
}

export function resolveModuleSdkDependencyUnits(moduleNames, options = {}) {
  const registry = loadModulesRegistry(options);
  const consumers = new Set(moduleNames);
  return [...new Set((registry.familyValueBindings ?? [])
    .filter((binding) => consumers.has(binding.consumerUnit))
    .map((binding) => binding.ownerUnit))]
    .sort();
}

/**
 * 解析 registry 中的显式 SDK composition，供 build/pack/materialize 共享同一身份。
 * @param {string} compositionName
 * @param {string[]} [failures]
 * @param {{ rootDir?: string }} [options]
 */
export function resolveSdkComposition(compositionName, failures = [], options = {}) {
  const registry = loadModulesRegistry(options);
  const composition = registry.sdkCompositions?.[compositionName];
  if (!composition) {
    failures.push(`sdkCompositions.${compositionName}: missing from ${MODULES_PATH}`);
    return null;
  }
  const units = composition.contractUnits ?? [];
  if (!Array.isArray(units) || units.length === 0) {
    failures.push(`sdkCompositions.${compositionName}.contractUnits: composition must be non-empty`);
  }
  for (const unitName of units) {
    if (!registry.modules?.[unitName]) failures.push(`sdkCompositions.${compositionName}.contractUnits: unknown module ${unitName}`);
  }
  if (composition.staged === true && !composition.packageName) {
    failures.push(`sdkCompositions.${compositionName}.packageName: staged composition requires package identity`);
  }
  return { name: compositionName, ...composition };
}

/**
 * @param {string} moduleName
 * @param {string[]} [failures]
 * @param {{ rootDir?: string }} [options]
 */
export function resolveModuleSdkTargetIds(moduleName, failures = [], options = {}) {
  const profile = resolveModuleProfile(moduleName, failures, options);
  return profile?.sdkTargets ?? [];
}

/**
 * @param {string} moduleName
 * @param {string[]} [failures]
 */
export function resolveModuleCoreBinding(moduleName, failures = []) {
  const profile = resolveModuleProfile(moduleName, failures);
  const coreBinding = profile?.coreBinding;
  if (coreBinding !== 'generated_core_anchor') {
    failures.push(`modules.${moduleName}.coreBinding: current IDL generation requires generated_core_anchor; received ${coreBinding ?? 'missing'}`);
    return null;
  }
  return coreBinding;
}

/**
 * @param {string} moduleName
 * @param {string[]} [failures]
 */
export function resolveModuleSdkSurface(moduleName, failures = [], options = {}) {
  const profile = resolveModuleProfile(moduleName, failures, options);
  if (!profile?.sdkSurface) {
    failures.push(`modules.${moduleName}.sdkSurface: missing from ${MODULES_PATH}`);
    return null;
  }
  return profile.sdkSurface;
}

/**
 * @param {string} moduleName
 * @param {string[]} [failures]
 * @param {{ rootDir?: string }} [options]
 */
export function resolveModuleIdlPath(moduleName, failures = [], options = {}) {
  const profile = resolveModuleProfile(moduleName, failures, options);
  return profile?.idl ?? null;
}

/**
 * @param {ReturnType<typeof loadSdkTargetsRegistry>} registry
 * @param {string} targetId
 */
export function findTargetById(registry, targetId) {
  return (registry.targets ?? []).find((target) => target.id === targetId) ?? null;
}

/**
 * @param {ReturnType<typeof loadSdkTargetsRegistry>} registry
 * @param {string} matrixAdapter
 */
export function findTargetByMatrixAdapter(registry, matrixAdapter) {
  return (registry.targets ?? []).find((target) => target.matrixAdapter === matrixAdapter) ?? null;
}

/**
 * @returns {string[]}
 */
export function listModuleNames(options = {}) {
  return Object.keys(loadModulesRegistry(options).modules ?? {}).sort();
}

/** all-modules scope excludes historical IDL schema entries. */
export function listCurrentIdlModuleNames() {
  const modules = loadModulesRegistry().modules ?? {};
  return Object.entries(modules)
    .filter(([, profile]) => {
      if (typeof profile?.idl !== 'string') return false;
      const idl = readJson(profile.idl);
      return ['2.0.0', '2.1.0'].includes(idl.idlVersion);
    })
    .map(([moduleName]) => moduleName)
    .sort();
}

/**
 * active profile 名称在此集中，Generator 与 profile build 共享它，避免默认交付范围漂移。
 */
export function listActiveModuleNames(failures = [], options = {}) {
  const registry = loadModulesRegistry(options);
  const names = new Set();
  for (const profileName of listActiveProfileNames(options)) {
    const composition = registry.sdkCompositions?.[profileName];
    if (composition) {
      const units = composition.contractUnits ?? [];
      if (!Array.isArray(units) || units.length === 0) {
        failures.push(`sdkCompositions.${profileName}.contractUnits: active composition must be non-empty`);
        continue;
      }
      for (const moduleName of units) {
        if (!registry.modules?.[moduleName]) {
          failures.push(`sdkCompositions.${profileName}.contractUnits: unknown active module ${moduleName}`);
          continue;
        }
        names.add(moduleName);
      }
      continue;
    }
    if (!registry.modules?.[profileName]) {
      failures.push(`active profile ${profileName}: missing from ${MODULES_PATH}`);
      continue;
    }
    names.add(profileName);
  }
  return [...names].sort();
}

/**
 * 读取唯一 registry 的默认 profile 列表，避免调用方维护第二份 active 集合。
 * @param {{ rootDir?: string }} [options]
 */
export function listActiveProfileNames(options = {}) {
  const activeProfiles = loadModulesRegistry(options).activeProfiles;
  return Array.isArray(activeProfiles) ? [...activeProfiles] : [];
}

function toPascalCase(value) {
  return value.split('_').map((part) => `${part[0].toUpperCase()}${part.slice(1)}`).join('');
}
