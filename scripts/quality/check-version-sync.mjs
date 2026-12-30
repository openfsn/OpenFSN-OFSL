#!/usr/bin/env node
// 版本同步门禁：覆盖 OFSC 会直接消费的基础包及 registry 启用的 npm SDK 交付包。
import { existsSync, readFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  findTargetById,
  loadModulesRegistry,
  loadSdkTargetsRegistry,
  resolveModuleSdkTargetIds,
} from '../generator/load-sdk-targets.mjs';
import { isValidSemVer, readRepositoryVersion } from '../lib/ofsl-contract-utils.mjs';
import { loadOfslPackageConfig, OFSL_PACKAGE_EXTENSION_ID } from '../lib/ofsl-package-config.mjs';
import { findOfslPackage, loadOfslPackagePlan, ofslNpmDependencies } from '../lib/ofsl-package-plan-loader.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const CONSUMER_MANIFEST_SCHEMA_VERSION = 'ofsl-consumer-manifest@1';
const RELEASE_BOUND_SOURCE_PACKAGE_PATHS = [
  'package.json',
  'packages/codegen-kit/package.json',
  'packages/ofsl-consumer-kit/package.json',
  'packages/ofsl-runtime/package.json',
];
const COMPONENT_SOURCE_PACKAGE_PATHS = new Set(RELEASE_BOUND_SOURCE_PACKAGE_PATHS.filter((path) => path.startsWith('packages/')));
const BUILD_DEPENDENCY_PACKAGE_PATHS = new Map([
  ['@openfsn/codegen-kit', 'packages/codegen-kit/package.json'],
  ['@openfsn/package-config', 'packages/package-config/package.json'],
]);
export const CONSUMER_MANIFEST_PATH = 'consumer/consumer-manifest.json';
const VERSIONED_PACKAGE_TEMPLATE_PATHS = [
  {
    path: 'generator/templates/ts_sdk/package.json.ejs',
    markers: ['"version": "<%= packageVersion %>"', '"<%= dependency.name %>": "<%= dependency.range %>"'],
  },
  {
    path: 'generator/templates/foundation/package.json.ejs',
    markers: ['"version": "<%= packageVersion %>"', '"@openfsn/ofsl-runtime": "<%= tsSdkRuntimeDependencyRange %>"'],
  },
  {
    path: 'generator/templates/foundation/abi.h.ejs',
    markers: [
      '#define OFSN_OFSTD_VERSION_MAJOR <%= repoVersionMajor %>',
      '#define OFSN_OFSTD_VERSION_MINOR <%= repoVersionMinor %>',
      '#define OFSN_OFSTD_VERSION_PATCH <%= repoVersionPatch %>',
    ],
  },
];

export function resolveVersionSyncProfile(moduleName, modulesRegistry = loadModulesRegistry()) {
  if (!moduleName) {
    return null;
  }
  const profile = modulesRegistry.sdkCompositions?.[moduleName] ?? modulesRegistry.modules?.[moduleName];
  if (!profile) {
    throw new Error(`version-sync 不支持未知 module/profile：${moduleName}`);
  }
  const moduleNames = [...(profile.contractUnits ?? [moduleName])];
  if (moduleNames.length === 0) {
    throw new Error(`module/profile ${moduleName} 未声明 contractUnits`);
  }
  const sdkTargetIds = [...new Set(profile.sdkTargets ?? moduleNames.flatMap((name) => (
    modulesRegistry.modules?.[name]?.sdkTargets ?? []
  )))];
  return { name: moduleName, profile, moduleNames, sdkTargetIds };
}

export function collectVersionState(options = {}) {
  const sourceRoot = resolve(options.sourceRoot ?? repoRoot);
  const requireMaterialized = options.requireMaterialized ?? false;
  const pathExists = options.pathExists ?? existsSync;
  const profile = resolveVersionSyncProfile(options.moduleName, options.modulesRegistry);
  const deliveryRoot = options.deliveryRoot ? resolve(options.deliveryRoot) : null;
  if (requireMaterialized && !deliveryRoot) {
    throw new Error('严格版本同步必须显式指定当前候选根：--delivery-root <dir>');
  }
  if (requireMaterialized && !profile) {
    throw new Error('严格版本同步必须显式指定 --module 与对应的 --delivery-root');
  }
  const paths = [...RELEASE_BOUND_SOURCE_PACKAGE_PATHS];
  const sdkTargetsRegistry = options.sdkTargetsRegistry ?? loadSdkTargetsRegistry();
  const candidatePaths = [];
  if (deliveryRoot && profile) {
    for (const moduleName of profile.moduleNames) {
      for (const targetId of profile.sdkTargetIds) {
        const target = findTargetById(sdkTargetsRegistry, targetId);
        if (target?.supportStatus !== 'active' || target.pack?.kind !== 'npm') continue;
        const absolutePath = resolve(deliveryRoot, 'modules', moduleName, target.distSegment, 'package.json');
        const relativePath = relative(repoRoot, absolutePath).replaceAll('\\', '/');
        candidatePaths.push({ path: relativePath.startsWith('../') ? absolutePath : relativePath, absolutePath,
          packageId: moduleName === 'foundation' ? 'composition:ofstd' : `unit:${moduleName}` });
      }
    }
  }

  const missingPaths = [];
  const sourceEntries = [...new Set(paths)].sort().flatMap((path) => {
    const absolute = resolve(sourceRoot, path);
    if (!pathExists(absolute)) {
      if (path.startsWith('packages/')) {
        throw new Error(`版本同步所需 source package 不存在：${path}`);
      }
      return [];
    }
    const pkg = JSON.parse(readFileSync(absolute, 'utf8'));
    return [{
      path,
      name: pkg.name,
      expectedName: path === 'package.json' ? pkg.name : `@openfsn/${path.split('/')[1]}`,
      version: pkg.version,
      dependencies: pkg.dependencies,
      runtimeDependencyVersion: pkg.dependencies?.['@openfsn/ofsl-runtime'],
      versionDomain: COMPONENT_SOURCE_PACKAGE_PATHS.has(path) ? 'component' : 'release',
    }];
  });

  const packagePlan = options.packagePlan ?? loadOfslPackagePlan({ rootDir: sourceRoot });
  const candidateEntries = candidatePaths.flatMap(({ path, absolutePath, packageId }) => {
    if (!pathExists(absolutePath)) {
      missingPaths.push(path);
      return [];
    }
    const pkg = JSON.parse(readFileSync(absolutePath, 'utf8'));
    return [{
      path,
      name: pkg.name,
      expectedName: findOfslPackage(packagePlan, packageId).name,
      version: pkg.version,
      dependencies: pkg.dependencies ?? {},
      runtimeDependencyVersion: pkg.dependencies?.['@openfsn/ofsl-runtime'],
      versionDomain: 'release',
    }];
  });

  if (requireMaterialized && missingPaths.length > 0) {
    throw new Error(`版本同步所需 active SDK package 尚未物化：\n${missingPaths.join('\n')}`);
  }
  return { entries: [...sourceEntries, ...candidateEntries], missingPaths, profile, deliveryRoot, packagePlan };
}

export function collectVersionEntries(options = {}) {
  return collectVersionState(options).entries;
}

export function assertVersionEntries(entries, expectedVersion, options = {}) {
  const packagePlan = options.packagePlan ?? loadOfslPackagePlan();
  const failures = [];
  for (const entry of entries) {
    const label = entry.path ?? entry.name ?? '<unnamed>';
    if (entry.expectedName && entry.name !== entry.expectedName) {
      failures.push(`${label} name ${entry.name ?? '<missing>'} does not match ${entry.expectedName}`);
      continue;
    }
    if (!isValidSemVer(entry.version)) failures.push(`${label} version 必须是严格 SemVer`);
    // 源支持包保留自身版本；候选投影才使用配置 override，不冒充已打包产物。
    if (entry.versionDomain === 'component') continue;
    let descriptor;
    if (entry.path !== 'package.json') {
      try { descriptor = findOfslPackage(packagePlan, entry.expectedName ?? entry.name); }
      catch (error) { failures.push(`${label}: ${error.message}`); continue; }
    }
    const version = descriptor?.version ?? expectedVersion;
    if (entry.version !== version) failures.push(`${label} version ${entry.version ?? '<missing>'} does not match ${version}`);
    if (!descriptor) continue;
    const expectedDependencies = ofslNpmDependencies(packagePlan, descriptor);
    const actualDependencies = entry.dependencies ?? {};
    for (const name of new Set([...Object.keys(expectedDependencies), ...Object.keys(actualDependencies)
      .filter((key) => key.startsWith('@openfsn/ofsl-') || key === '@openfsn/ofstd')])) {
      if (actualDependencies[name] !== expectedDependencies[name]) {
        const kind = name === '@openfsn/ofsl-runtime' ? 'runtime dependency' : `dependency ${name}`;
        failures.push(`${label} ${kind} ${actualDependencies[name] ?? '<missing>'} does not match ${expectedDependencies[name] ?? '<absent>'}`);
      }
    }
  }
  if (failures.length > 0) {
    throw new Error(`版本同步失败：\n${failures.join('\n')}`);
  }
}

export function assertProductConfigRegistryBindings(options = {}) {
  const sourceRoot = resolve(options.sourceRoot ?? repoRoot);
  const config = options.config ?? loadOfslPackageConfig({ sourceRoot }).config;
  const modulesRegistry = options.modulesRegistry ?? loadModulesRegistry({ rootDir: sourceRoot });
  const sdkTargetsRegistry = options.sdkTargetsRegistry ?? loadSdkTargetsRegistry({ rootDir: sourceRoot });
  const extension = config.extensions?.[OFSL_PACKAGE_EXTENSION_ID];
  const settings = extension?.options;
  if (settings?.moduleRegistry !== 'ofsl/registry/modules.json'
      || settings?.sdkTargetRegistry !== 'ofsl/registry/sdk-targets.json') {
    throw new Error('openfsn.package.json 的 OFSL registry 路径必须指向现有权威 registry');
  }
  const activeProfiles = new Set(modulesRegistry.activeProfiles ?? []);
  if (!Array.isArray(settings.profiles) || settings.profiles.length === 0
      || new Set(settings.profiles).size !== settings.profiles.length
      || settings.profiles.some((profileName) => !activeProfiles.has(profileName))) {
    throw new Error('openfsn.package.json 的 OFSL profiles 必须是 modules registry activeProfiles 的非空无重复子集');
  }
  for (const profileName of settings.profiles) {
    const profile = resolveVersionSyncProfile(profileName, modulesRegistry);
    for (const targetId of profile.sdkTargetIds) {
      const target = findTargetById(sdkTargetsRegistry, targetId);
      if (target?.supportStatus !== 'active') {
        throw new Error(`OFSL profile ${profileName} 引用非 active SDK target：${targetId}`);
      }
    }
  }
  return { config, modulesRegistry, sdkTargetsRegistry };
}

export function assertBuildDependencyVersions(options = {}) {
  const sourceRoot = resolve(options.sourceRoot ?? repoRoot);
  const config = options.config ?? loadOfslPackageConfig({ sourceRoot }).config;
  const readPackage = options.readPackage ?? ((path) => (
    JSON.parse(readFileSync(resolve(sourceRoot, path), 'utf8'))
  ));
  const failures = [];
  for (const [name, path] of BUILD_DEPENDENCY_PACKAGE_PATHS) {
    let pkg;
    try {
      pkg = readPackage(path);
    } catch (error) {
      failures.push(`${path} 无法读取：${error.message}`);
      continue;
    }
    if (!isValidSemVer(pkg?.version)) {
      failures.push(`${path} 缺少有效 package version`);
      continue;
    }
    if (config.buildDependencies?.[name] !== pkg.version) {
      failures.push(`openfsn.package.json buildDependencies.${name} 必须精确等于 ${path} version ${pkg.version}`);
    }
  }
  if (failures.length > 0) {
    throw new Error(`产品构建依赖元数据不同步：\n${failures.join('\n')}`);
  }
  return [...BUILD_DEPENDENCY_PACKAGE_PATHS.keys()];
}

export function assertConsumerManifestVersions(manifest, expectedVersion, options = {}) {
  if (!Array.isArray(manifest?.packages)) {
    throw new Error('consumer manifest 缺少 packages[]');
  }
  const schemaFailures = [];
  if (manifest.schemaVersion !== CONSUMER_MANIFEST_SCHEMA_VERSION) {
    schemaFailures.push(`consumer manifest schemaVersion 必须保持独立域 ${CONSUMER_MANIFEST_SCHEMA_VERSION}`);
  }
  const packagePlan = options.packagePlan ?? loadOfslPackagePlan();
  const failures = [];
  const packageNames = new Set();
  for (const pkg of manifest.packages) {
    try {
      if (packageNames.has(pkg.name)) failures.push(`consumer manifest 包身份重复：${pkg.name}`);
      packageNames.add(pkg.name);
      const descriptor = findOfslPackage(packagePlan, pkg.name);
      if (pkg.version !== descriptor.version) {
        failures.push(`${pkg.name} version ${pkg.version ?? '<missing>'} does not match ${descriptor.version}`);
      }
      if (pkg.dependencies !== undefined) assertVersionEntries([pkg], expectedVersion, { packagePlan });
    } catch (error) { failures.push(error.message); }
  }
  const supportPackages = [
    [findOfslPackage(packagePlan, 'support:runtime'), null],
    [findOfslPackage(packagePlan, 'support:consumer-kit'), 'consumer-kit'],
  ];
  for (const [descriptor, expectedTarget] of supportPackages) {
    const packageName = descriptor.name;
    if (!manifest.packages.some((pkg) => pkg.name === packageName)) {
      failures.push(`consumer manifest 缺少基础 package：${packageName}`);
    }
    const support = manifest.packages.find((pkg) => pkg.name === packageName);
    if (support && (support.module != null || (support.target ?? null) !== expectedTarget)) {
      failures.push(`consumer manifest 基础 package module/target 不匹配：${packageName}`);
    }
  }
  const sdkTargetsRegistry = options.sdkTargetsRegistry ?? loadSdkTargetsRegistry();
  const activeTargetIds = new Set((sdkTargetsRegistry.targets ?? [])
    .filter((target) => target.supportStatus === 'active')
    .map((target) => target.id));
  const unregisteredPackages = manifest.packages
    .filter((pkg) => pkg.target != null && pkg.target !== 'consumer-kit' && !activeTargetIds.has(pkg.target))
    .map((pkg) => `${pkg.name ?? '<unnamed>'} target ${pkg.target}`);
  const unregisteredManifestTargets = (manifest.targets ?? [])
    .filter((target) => !activeTargetIds.has(target.id))
    .map((target) => target.id);
  if (unregisteredPackages.length > 0 || unregisteredManifestTargets.length > 0) {
    failures.push(`consumer manifest 不得包含未注册 SDK target：${[...unregisteredPackages, ...unregisteredManifestTargets].join(', ')}`);
  }
  if (options.moduleName) {
    const profile = resolveVersionSyncProfile(options.moduleName, options.modulesRegistry);
    const manifestModuleList = Array.isArray(manifest.modules) ? manifest.modules : [];
    const manifestTargetIds = (manifest.targets ?? []).map((target) => target.id);
    if (manifestTargetIds.length !== profile.sdkTargetIds.length
        || new Set(manifestTargetIds).size !== manifestTargetIds.length
        || profile.sdkTargetIds.some((targetId) => !manifestTargetIds.includes(targetId))) {
      failures.push(`${options.moduleName} profile targets 必须精确匹配所选 active targets`);
    }
    const manifestModuleIds = manifestModuleList.map((module) => module?.id);
    if (manifestModuleIds.length !== profile.moduleNames.length
        || profile.moduleNames.some((moduleName, index) => manifestModuleIds[index] !== moduleName)) {
      failures.push(`${options.moduleName} profile consumer manifest modules 必须精确匹配所选 contractUnits`);
    }
    const manifestModules = new Map(
      manifestModuleList
        .filter((module) => typeof module?.id === 'string')
        .map((module) => [module.id, module]),
    );
    if (!Array.isArray(manifest.modules)) {
      failures.push(`${options.moduleName} profile 缺少 modules[]`);
    }
    for (const moduleName of profile.moduleNames) {
      const moduleEntry = manifestModules.get(moduleName);
      if (!moduleEntry) {
        failures.push(`${options.moduleName} profile 缺少 module entry：${moduleName}`);
        continue;
      }
      const moduleTargets = moduleEntry.sdkTargets ?? [];
      const declaredTargets = new Set(moduleTargets);
      if (moduleTargets.length !== profile.sdkTargetIds.length
          || declaredTargets.size !== moduleTargets.length
          || moduleTargets.some((targetId) => !profile.sdkTargetIds.includes(targetId))) {
        failures.push(`${options.moduleName} profile module ${moduleName} targets 必须精确匹配所选 active targets`);
      }
      for (const targetId of profile.sdkTargetIds) {
        if (!declaredTargets.has(targetId)) {
          failures.push(`${options.moduleName} profile module ${moduleName} 缺少 active target：${targetId}`);
        }
      }
    }
    const activeNpmTargetIds = profile.sdkTargetIds.filter((targetId) => {
      const target = findTargetById(sdkTargetsRegistry, targetId);
      return target?.supportStatus === 'active' && target.pack?.kind === 'npm';
    });
    const descriptor = findOfslPackage(packagePlan, packagePlan.packages[`composition:${options.moduleName}`]
      ? `composition:${options.moduleName}` : `unit:${options.moduleName}`);
    if (descriptor.units.length !== profile.moduleNames.length
        || descriptor.units.some((unit, index) => unit !== profile.moduleNames[index])) {
      failures.push(`${options.moduleName} profile 包计划 units 必须精确匹配所选 contractUnits`);
    }
    // 与 materialize 的 consumerCompositionName 合同一致：具名 composition 只交付聚合包。
    const isCompositionPackage = Boolean(profile.profile.identity?.packageName || profile.profile.packageName);
    const selectedPackageIds = isCompositionPackage ? [descriptor.id] : [...new Set([
      descriptor.id,
      ...descriptor.units
        .map((unit) => `unit:${unit}`)
        .filter((id) => packagePlan.packages[id]?.publish),
    ])];
    const expectedPackages = new Map(supportPackages.map(([support, target]) => [
      support.name,
      { module: null, target },
    ]));
    for (const targetId of activeNpmTargetIds) {
      for (const packageId of selectedPackageIds) {
        const selected = findOfslPackage(packagePlan, packageId);
        expectedPackages.set(selected.name, { module: isCompositionPackage ? profile.name : selected.units[0], target: targetId });
      }
    }
    for (const pkg of manifest.packages) {
      const expected = expectedPackages.get(pkg.name);
      if (!expected) {
        failures.push(`${options.moduleName} profile 包不属于所选交付：${pkg.name}`);
      } else if ((pkg.module ?? null) !== expected.module || (pkg.target ?? null) !== expected.target) {
        failures.push(`${options.moduleName} profile package module/target 不匹配：${pkg.name}`);
      }
    }
    for (const [packageName, expected] of expectedPackages) {
      if (!manifest.packages.some((pkg) => pkg.name === packageName
        && (pkg.module ?? null) === expected.module && (pkg.target ?? null) === expected.target)) {
        failures.push(`${options.moduleName} profile 缺少所选交付 package：${packageName}/${expected.target ?? 'support'}`);
      }
    }
  }
  const allFailures = [...schemaFailures, ...failures];
  if (allFailures.length > 0) {
    throw new Error(`consumer manifest 版本同步失败：\n${allFailures.join('\n')}`);
  }
  return manifest.packages.length;
}

export function assertVersionSourceTemplates(options = {}) {
  const readText = options.readText ?? ((path) => readFileSync(resolve(repoRoot, path), 'utf8'));
  const failures = [];
  for (const template of VERSIONED_PACKAGE_TEMPLATE_PATHS) {
    const text = readText(template.path);
    for (const marker of template.markers) {
      if (!text.includes(marker)) {
        failures.push(`${template.path}: 缺少唯一版本合同传播标记 ${marker}`);
      }
    }
  }
  if (failures.length > 0) {
    throw new Error(`SDK 版本传播源校验失败：\n${failures.join('\n')}`);
  }
}

function readVersionTuple(source, prefix, sourcePath) {
  const parts = ['MAJOR', 'MINOR', 'PATCH'].map((part) => {
    const marker = `#define ${prefix}_${part}`;
    const match = source.match(new RegExp(`^\\s*#define\\s+${prefix}_${part}\\s+(\\d+)\\s*$`, 'm'));
    if (!match) {
      throw new Error(`${sourcePath}: 缺少数值版本宏 ${marker}`);
    }
    return Number(match[1]);
  });
  return parts.join('.');
}

function parseNumericSemver(version, sourcePath) {
  const match = typeof version === 'string'
    ? version.match(/^(\d+)\.(\d+)\.(\d+)(?:[-+][A-Za-z0-9.-]+)?$/)
    : null;
  if (!match) {
    throw new Error(`${sourcePath}: 无效 SemVer ${version ?? '<missing>'}`);
  }
  return `${match[1]}.${match[2]}.${match[3]}`;
}

export function assertRuntimeVersionContract(options = {}) {
  const readText = options.readText ?? ((path) => readFileSync(resolve(repoRoot, path), 'utf8'));
  const productConfigPath = 'openfsn.package.json';
  const abiTemplatePath = 'generator/templates/foundation/abi.h.ejs';
  const abiHeaderPath = 'cpp/runtime/ofsn_abi.h';
  const productVersion = options.readVersion?.() ?? readRepositoryVersion();
  const numericProductVersion = parseNumericSemver(productVersion, productConfigPath);
  const abiTemplate = readText(abiTemplatePath);
  const abiHeader = readText(abiHeaderPath);

  for (const [part, marker] of [
    ['MAJOR', '<%= repoVersionMajor %>'],
    ['MINOR', '<%= repoVersionMinor %>'],
    ['PATCH', '<%= repoVersionPatch %>'],
  ]) {
    const expected = `#define OFSN_OFSTD_VERSION_${part} ${marker}`;
    if (!abiTemplate.includes(expected)) {
      throw new Error(`${abiTemplatePath}: OFSN_OFSTD_VERSION_${part} 必须由产品配置版本生成`);
    }
  }

  const abiVersion = readVersionTuple(abiHeader, 'OFSN_ABI_VERSION', abiHeaderPath);
  const templateAbiVersion = readVersionTuple(abiTemplate, 'OFSN_ABI_VERSION', abiTemplatePath);
  if (abiVersion !== templateAbiVersion) {
    throw new Error(
      `OFSN_ABI_VERSION ${abiVersion} in ${abiHeaderPath} does not match generator template ${templateAbiVersion}`,
    );
  }

  const capabilityVersion = readVersionTuple(abiHeader, 'OFSN_OFSTD_VERSION', abiHeaderPath);
  if (capabilityVersion !== numericProductVersion) {
    throw new Error(
      `OFSN_OFSTD_VERSION ${capabilityVersion} in ${abiHeaderPath} does not match product config version ${numericProductVersion}`,
    );
  }

  return { productVersion, abiVersion, capabilityVersion };
}

export function assertConsumerManifestMaterialized(isMaterialized, requireMaterialized = false, manifestPath = CONSUMER_MANIFEST_PATH) {
  if (requireMaterialized && !isMaterialized) {
    throw new Error(`严格版本同步要求当前候选 consumer manifest 已物化：${manifestPath}`);
  }
}

function checkConsumerManifest(expectedVersion, options = {}) {
  const requireMaterialized = options.requireMaterialized ?? false;
  const deliveryRoot = options.deliveryRoot ? resolve(options.deliveryRoot) : null;
  if (!deliveryRoot) return 0;
  const manifestRelativePath = `${CONSUMER_MANIFEST_PATH}`;
  const absolute = resolve(deliveryRoot, manifestRelativePath);
  const displayPath = relative(repoRoot, absolute).replaceAll('\\', '/');
  const isMaterialized = existsSync(absolute);
  assertConsumerManifestMaterialized(isMaterialized, requireMaterialized, displayPath);
  if (!isMaterialized) return 0;
  const manifest = JSON.parse(readFileSync(absolute, 'utf8'));
  return assertConsumerManifestVersions(manifest, expectedVersion, options);
}

export function assertSdkDeliveryManifest(deliveryRoot, expectedVersion, moduleName, profile) {
  const manifestPath = resolve(deliveryRoot, 'manifest.json');
  if (!existsSync(manifestPath)) {
    throw new Error(`严格版本同步要求当前候选 SDK manifest 已物化：${relative(repoRoot, manifestPath).replaceAll('\\', '/')}`);
  }
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  if (manifest.releaseVersion !== expectedVersion) {
    throw new Error(`当前候选 SDK manifest releaseVersion ${manifest.releaseVersion ?? '<missing>'} does not match ${expectedVersion}`);
  }
  const selectedModules = manifest.selection?.modules;
  if (!Array.isArray(selectedModules)
      || selectedModules.length !== profile.moduleNames.length
      || profile.moduleNames.some((name, index) => selectedModules[index] !== name)) {
    throw new Error(`当前候选 SDK manifest selection.modules 必须精确匹配 --module ${moduleName}`);
  }
  if (manifest.selection?.profile !== moduleName) {
    throw new Error(`当前候选 SDK manifest selection.profile ${manifest.selection?.profile ?? '<missing>'} does not match ${moduleName}`);
  }
}

function parseModuleName(args) {
  const index = args.findIndex((arg) => arg === '--module' || arg.startsWith('--module='));
  if (index === -1) {
    return null;
  }
  const arg = args[index];
  const moduleName = arg === '--module'
    ? args[index + 1]
    : arg.slice('--module='.length);
  if (!moduleName || moduleName.startsWith('--')) {
    throw new Error('缺少 --module 后的 module/profile 名称');
  }
  return resolveVersionSyncProfile(moduleName).name;
}

function parseExpectedVersion(args) {
  const inline = args.find((arg) => arg.startsWith('--version='));
  if (inline !== undefined) {
    const value = inline.slice('--version='.length);
    if (!value) throw new Error('--version 需要有效 SemVer 值');
    return value;
  }
  const index = args.indexOf('--version');
  if (index < 0) return null;
  const value = args[index + 1];
  if (!value || value.startsWith('--')) throw new Error('--version 缺少 SemVer 值');
  return value;
}

function parseDeliveryRoot(args) {
  const index = args.findIndex((arg) => arg === '--delivery-root' || arg.startsWith('--delivery-root='));
  if (index < 0) return null;
  const value = args[index] === '--delivery-root'
    ? args[index + 1]
    : args[index].slice('--delivery-root='.length);
  if (!value || value.startsWith('--')) throw new Error('--delivery-root 需要当前候选目录');
  return resolve(repoRoot, value);
}

export function resolveExpectedVersion(args) {
  const requestedVersion = parseExpectedVersion(args);
  if (requestedVersion !== null) {
    if (!isValidSemVer(requestedVersion)) {
      throw new Error(`无效 release SemVer：${requestedVersion}`);
    }
    return requestedVersion;
  }
  return readRepositoryVersion();
}

function main() {
  const args = process.argv.slice(2);
  const requireMaterialized = args.includes('--require-materialized');
  const moduleName = parseModuleName(args);
  const deliveryRoot = parseDeliveryRoot(args);
  const state = collectVersionState({ moduleName, requireMaterialized, deliveryRoot });
  const entries = state.entries;
  const { config, modulesRegistry, sdkTargetsRegistry } = assertProductConfigRegistryBindings({ sourceRoot: repoRoot });
  assertBuildDependencyVersions({ sourceRoot: repoRoot, config });
  const expectedVersion = resolveExpectedVersion(args);
  const releaseEntries = entries.filter((entry) => entry.versionDomain !== 'component');
  const componentEntries = entries.filter((entry) => entry.versionDomain === 'component');
  assertVersionEntries(entries, expectedVersion, { packagePlan: state.packagePlan });
  assertVersionSourceTemplates();
  assertRuntimeVersionContract();
  if (requireMaterialized) assertSdkDeliveryManifest(deliveryRoot, expectedVersion, moduleName, state.profile);
  const manifestPackageCount = checkConsumerManifest(expectedVersion, {
    requireMaterialized,
    moduleName,
    deliveryRoot,
    modulesRegistry,
    sdkTargetsRegistry,
    packagePlan: state.packagePlan,
  });
  if (requireMaterialized && state.missingPaths.length > 0) {
    throw new Error(`版本同步所需 active SDK package 尚未物化：\n${state.missingPaths.join('\n')}`);
  }
  const manifestSummary = manifestPackageCount > 0
    ? `；consumer manifest ${manifestPackageCount} 个 package 同步`
    : `；active SDK package ${state.missingPaths.length} 个、consumer manifest 尚未物化`;
  const scopeSummary = moduleName ? ` module=${moduleName}` : '';
  const componentSummary = componentEntries.length > 0
    ? `；${componentEntries.length} 个源组件保留自身版本域`
    : '';
  console.log(`[check:version-sync]${scopeSummary} ${releaseEntries.length} 个 source/materialized package 已按套件 ${expectedVersion} 与独立包计划校验${componentSummary}${manifestSummary}`);
}

if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (error) {
    console.error(`[check:version-sync] ${error.message}`);
    process.exit(1);
  }
}
