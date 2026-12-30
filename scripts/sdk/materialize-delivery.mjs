#!/usr/bin/env node
// SDK 交付目录物化：把 Generator / Native / WASM / pack 产物整理成标准 SDK 可引用目录。
// 单一职责：只搬运当前仓库已生成的 SDK、头文件、源码和库文件，不在交付目录中重写测试逻辑。
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { findOfslPackage, loadOfslPackagePlan } from '../lib/ofsl-package-plan-loader.mjs';
import { validateMaterializationRoots } from '../fs/materialization-roots.mjs';
import { assertCandidateWritable, ensureOrdinaryCandidateOwner } from '../build/candidate-dirty-state.mjs';
import { writeConsumerDelivery } from './build-consumer-manifest.mjs';
import {
  assertOrdinaryCandidateDeliveryRoot,
  assertSafeDeliveryRoot,
  captureMaterializedNativeAssets as captureNativeAssets,
  clearSelectedMaterializedSurfaces,
  createAfterWriteHook,
  preserveSelectedDeliverySurfaces,
  restoreMissingMaterializedNativeAssets as restoreNativeAssets,
  walkDeliveryTree as walk,
} from './materialize-delivery-scope.mjs';
import {
  artifactsDir,
  parseArtifactRoot,
  parseModuleFilter,
  parseReleaseVersion,
  repoRoot,
  requestedSdkComposition,
  runShell,
} from './sdk-packages.mjs';
import {
  assertOfslMutableEvidencePath,
  resolveOfslOutputLayout,
  resolveOfslOutputLayoutBinding,
} from '../lib/ofsl-output-layout.mjs';
import { assertOfslBuildPlatformSelection, currentOfslNativePlatform } from '../lib/ofslBuildPlatforms.mjs';
import { listModuleNames, loadModulesRegistry, resolveModuleBinaryUnit } from '../generator/load-sdk-targets.mjs';
import { materializeSdkCompositionCpp } from './materialize-sdk-composition.mjs';
import { materializeCompositionCmakeConfig } from './materialize-cmake-config.mjs';
import { withOfstdPackageMaterialization } from './materialize-ofstd-package.mjs';
import { writeMaterializedPackageApiCatalogs } from './materialize-package-api.mjs';
import { copyModuleSurfaces, hydrateOwnerArtifacts } from './materialize-delivery-surfaces.mjs';
import { expectedMaterializedPaths } from './materialize-delivery-inventory.mjs';
import {
  assertWasmTsMaterializeRequest,
  consumerCompositionName,
  resolveConsumerManifestModuleNames,
  resolveMaterializeDeliverySurface,
  resolveMaterializeSelection,
  resolvePackModuleArg,
  shouldMaterializeNetworkCppComposition,
} from './materialize-selection.mjs';

export function captureMaterializedNativeAssets(root, moduleNames = activeModuleNames) {
  return captureNativeAssets(root, moduleNames);
}

export function restoreMissingMaterializedNativeAssets(root, assets, moduleNames = activeModuleNames) {
  return restoreNativeAssets(root, assets, moduleNames);
}

export {
  resolveConsumerManifestModuleNames,
  resolveMaterializeDeliverySurface,
  resolveMaterializeSelection,
  resolvePackModuleArg,
  shouldMaterializeNetworkCppComposition,
} from './materialize-selection.mjs';
export { expectedMaterializedPaths };

const defaultLayout = resolveOfslOutputLayout({ sourceRoot: repoRoot, outputBaseRoot: repoRoot });
const deliveryRoot = defaultLayout.paths.sdk;
const legacyModuleName = 'crypto';
let activeModuleNames = listModuleNames();
let activeDeliveryRoot = deliveryRoot;
let activeSourceRoot = repoRoot;
let activeArtifactsRoot = artifactsDir;
let activeLayout = defaultLayout;
let activeDeliverySurface = 'full';
let activePackagePlan = null;

export async function runMaterialize(options = {}) {
  assertKnownMaterializeOptions(options);
  const afterWrite = createAfterWriteHook(options.afterWrite);
  const skipBuild = options.skipBuild ?? false;
  activeDeliverySurface = resolveMaterializeDeliverySurface(options.deliverySurface);
  activeSourceRoot = resolve(options.sourceRoot ?? repoRoot);
  const outputBaseRoot = resolve(options.outputRoot ?? repoRoot);
  activeLayout = resolveOfslOutputLayout({
    sourceRoot: activeSourceRoot,
    outputBaseRoot,
    mode: options.mode,
    candidateId: options.candidateId,
    outputTarget: options.outputTarget,
  });
  activePackagePlan = options.packagePlan ?? loadOfslPackagePlan({ rootDir: activeSourceRoot, config: activeLayout.config });
  findOfslPackage(activePackagePlan, 'support:runtime');
  validateMaterializationRoots(activeLayout.paths.outputBaseRoot, activeSourceRoot);
  assertOfslBuildPlatformSelection(activeLayout, {
    completeDelivery: activeDeliverySurface === 'full',
    requiredTargets: activeDeliverySurface === 'native-cpp' ? [currentOfslNativePlatform()]
      : activeDeliverySurface === 'wasm-ts' ? ['web'] : [],
  });
  activeArtifactsRoot = options.artifactRoot == null
    ? activeLayout.paths.packages
    : parseArtifactRoot(['--artifact-root', options.artifactRoot], { rootDir: activeSourceRoot });
  activeModuleNames = options.moduleNames ?? parseModuleFilter(process.argv.slice(2), { rootDir: activeSourceRoot });
  assertWasmTsMaterializeRequest({ deliverySurface: activeDeliverySurface, skipBuild,
    releaseVersion: options.releaseVersion, moduleNames: activeModuleNames,
    profileName: options.profileName ?? activeModuleNames[0] });
  const requestedProfile = resolveMaterializeSelection({
    moduleNames: activeModuleNames,
    profileName: options.profileName ?? requestedSdkComposition(process.argv.slice(2), { rootDir: activeSourceRoot }),
    rootDir: activeSourceRoot,
  });
  activeDeliveryRoot = resolve(options.deliveryRoot ?? activeLayout.paths.sdk);
  assertSafeDeliveryRoot(activeDeliveryRoot, {
    deliverySurface: activeDeliverySurface,
    configuredRoot: activeLayout.paths.sdk,
  });
  const candidateRelative = relative(activeLayout.paths.sdk, activeDeliveryRoot);
  if (!candidateRelative.startsWith('..') && !/^[A-Za-z]:/u.test(candidateRelative)) assertCandidateWritable(activeLayout);
  else assertOfslMutableEvidencePath({ sourceRoot: activeSourceRoot, path: activeDeliveryRoot });
  assertOrdinaryCandidateDeliveryRoot(activeLayout, activeDeliveryRoot, requestedProfile, activeDeliverySurface);
  const materializeVersion = options.releaseVersion ?? null;
  if (materializeVersion && materializeVersion !== activeLayout.config.version) {
    throw new Error(`SDK materialize 版本 ${materializeVersion} 与 Source 配置 ${activeLayout.config.version} 不一致`);
  }
  const existingManifestPath = resolve(activeDeliveryRoot, 'manifest.json');
  const existingManifestText = existsSync(existingManifestPath) ? readFileSync(existingManifestPath, 'utf8') : null;
  if (activeDeliverySurface === 'wasm-ts' && existingManifestText === null
      && existsSync(activeDeliveryRoot) && readdirSync(activeDeliveryRoot).length > 0) {
    throw new Error('wasm-ts 投影拒绝覆盖缺少同源 manifest 的现有非空目录');
  }
  const releaseVersion = materializeVersion;
  if (existingManifestText !== null) {
    assertDeliveryManifestIdentity({
      manifestText: existingManifestText,
      deliveryRoot: activeDeliveryRoot,
      moduleNames: activeModuleNames,
      profileName: requestedProfile,
      releaseVersion,
    });
  }
  if (!skipBuild && relative(activeLayout.paths.packages, activeArtifactsRoot) !== '') {
    throw new Error('生产 pack 只能写入当前布局的 artifact 根');
  }
  if (!candidateRelative.startsWith('..') && !/^[A-Za-z]:/u.test(candidateRelative)) ensureOrdinaryCandidateOwner(activeLayout);
  mkdirSync(activeDeliveryRoot, { recursive: true });
  // 同一 version 的受管交付快照保留首次物化时间，避免重复生成仅因时钟变化写脏 checkout。
  const generatedAt = resolveMaterializedGeneratedAt(
    existingManifestText,
    options.generatedAt ?? new Date().toISOString(),
    releaseVersion,
  );
  const preservedNativeAssets = activeDeliverySurface === 'wasm-ts' ? new Map()
    : captureMaterializedNativeAssets(activeDeliveryRoot, activeModuleNames);
  if (!skipBuild && activeDeliverySurface === 'full') {
    const moduleArg = resolvePackModuleArg({
      moduleNames: activeModuleNames,
      profileName: requestedProfile,
      allModuleNames: listModuleNames({ rootDir: activeSourceRoot }),
    });
    const outputArgs = buildMaterializePackArguments(activeLayout, activeArtifactsRoot);
    runShell(`node scripts/sdk/pack.mjs --validation-snapshot${moduleArg}${releaseVersion ? ` --release-version ${releaseVersion}` : ''} ${formatShellArguments(outputArgs)}`, repoRoot);
  }

  const scopedSnapshot = preserveSelectedDeliverySurfaces({
    deliveryRoot: activeDeliveryRoot,
    moduleNames: activeModuleNames,
    compositionName: requestedProfile,
    deliverySurface: activeDeliverySurface,
  });
  try {
    clearSelectedMaterializedSurfaces({
      deliveryRoot: activeDeliveryRoot,
      moduleNames: activeModuleNames,
      compositionName: requestedProfile,
      deliverySurface: activeDeliverySurface,
    });

    await withOfstdPackageMaterialization({
      profileName: requestedProfile,
      deliverySurface: activeDeliverySurface,
      sourceRoot: activeSourceRoot,
      generatedRoot: activeLayout.paths.generated,
      deliveryRoot: activeDeliveryRoot,
      moduleNames: activeModuleNames,
      layout: activeLayout,
      packagePlan: activePackagePlan,
      copySurfaces: () => copyModuleSurfaces({
        moduleNames: activeModuleNames,
        sourceRoot: activeSourceRoot,
        layout: activeLayout,
        deliverySurface: activeDeliverySurface,
        deliveryRoot: activeDeliveryRoot,
        packagePlan: activePackagePlan,
      }),
    });
    if (activeDeliverySurface !== 'native-cpp') {
      hydrateOwnerArtifacts({
        moduleNames: activeModuleNames,
        sourceRoot: activeSourceRoot,
        layout: activeLayout,
        deliverySurface: activeDeliverySurface,
        deliveryRoot: activeDeliveryRoot,
        packagePlan: activePackagePlan,
      });
    }
    restoreMissingMaterializedNativeAssets(activeDeliveryRoot, preservedNativeAssets, activeModuleNames);
    if (activeDeliverySurface === 'full' && requestedProfile === 'ofstd') {
      materializeCompositionCmakeConfig({ deliveryRoot: activeDeliveryRoot, compositionName: requestedProfile,
        packagePlan: activePackagePlan });
    }
    if (activeDeliverySurface === 'full' && shouldMaterializeNetworkCppComposition(requestedProfile, activeSourceRoot)) {
      materializeSdkCompositionCpp({
        rootDir: activeSourceRoot,
        generatedRoot: activeLayout.paths.generated,
        nativeRoot: resolve(activeLayout.paths.libraries, 'native'),
        deliveryRoot: activeDeliveryRoot,
        compositionName: requestedProfile,
        packagePlan: activePackagePlan,
      });
    }
    writeMaterializedPackageApiCatalogs({
      sourceRoot: activeSourceRoot,
      generatedRoot: activeLayout.paths.generated,
      deliveryRoot: activeDeliveryRoot,
      deliverySurface: activeDeliverySurface,
      moduleNames: activeModuleNames,
      profileName: requestedProfile,
      outputBaseRoot: activeLayout.paths.outputBaseRoot,
      mode: activeLayout.paths.mode,
      candidateId: activeLayout.paths.candidateId,
      outputTarget: activeLayout.paths.outputTarget,
      packageLicense: activeLayout.config.license,
      apiPath: activeLayout.config.api,
      packagePlan: activePackagePlan,
      allowMissingPackageApiForTests: options.allowMissingPackageApiForTests === true,
    });
    writeReadme();
    writeManifest(generatedAt, releaseVersion, requestedProfile);
    afterWrite('manifest');
    if (activeDeliverySurface === 'full') {
      writeConsumerDelivery({
        sdkManifestPath: resolve(activeDeliveryRoot, 'manifest.json'),
        consumerDir: resolve(activeDeliveryRoot, 'consumer'),
        moduleNames: resolveConsumerManifestModuleNames({
          activeModuleNames,
          materializedModuleNames: listMaterializedModules(requestedProfile),
          profileName: requestedProfile,
        }),
        compositionName: consumerCompositionName(requestedProfile, activeSourceRoot),
        selectionName: requestedProfile,
        releaseVersion,
        packagePlan: activePackagePlan,
        sourceRoot: activeSourceRoot,
        outputLayout: {
          sourceRoot: activeLayout.paths.sourceRoot,
          outputBaseRoot: activeLayout.paths.outputBaseRoot,
          mode: activeLayout.paths.mode,
          candidateId: activeLayout.paths.candidateId,
          outputTarget: activeLayout.paths.outputTarget,
        },
        ...(options.artifactRoot == null ? {} : { artifactRoot: activeArtifactsRoot }),
        generatedAt,
      });
      afterWrite('consumer');
      writeManifest(generatedAt, releaseVersion, requestedProfile);
      afterWrite('manifest-final');
    }
    scopedSnapshot.commit();
  } catch (error) {
    scopedSnapshot.restore();
    throw error;
  }

}

export function buildMaterializePackArguments(layout, artifactRoot) {
  return [
    '--output-root', layout.paths.outputBaseRoot,
    '--mode', layout.paths.mode,
    '--output-target', layout.paths.outputTarget,
    ...(layout.paths.candidateId ? ['--candidate-id', layout.paths.candidateId] : []),
    ...(resolve(artifactRoot) === resolve(layout.paths.packages) ? [] : ['--artifact-root', artifactRoot]),
  ];
}

async function main() {
  const args = process.argv.slice(2);
  if (!args.some((arg) => ['--skip-build', '--artifact-root', '--delivery-root'].some((option) =>
    arg === option || arg.startsWith(`${option}=`)))) {
    return (await import('./pack.mjs')).main(args);
  }
  assertSupportedMaterializeArgs(args);
  const binding = resolveOfslOutputLayoutBinding({
    sourceRoot: repoRoot,
    args,
    environment: process.env,
  });
  await runMaterialize({
    skipBuild: args.includes('--skip-build'),
    releaseVersion: parseReleaseVersion(args),
    outputRoot: binding.paths.outputBaseRoot,
    mode: binding.paths.mode,
    candidateId: binding.paths.candidateId,
    outputTarget: binding.paths.outputTarget,
    ...(parseDeliveryRoot(args) ? { deliveryRoot: parseDeliveryRoot(args) } : {}),
    ...(args.some(arg => arg === '--artifact-root' || arg.startsWith('--artifact-root='))
      ? { artifactRoot: parseArtifactRoot(args) } : {}),
  });
  console.log(`[OFSL sdk] SDK 交付目录已生成：${toRepo(activeDeliveryRoot)}`);
}

export function parseDeliveryRoot(args = []) {
  const index = args.findIndex((arg) => arg === '--delivery-root' || arg.startsWith('--delivery-root='));
  if (index < 0) return null;
  const value = args[index] === '--delivery-root'
    ? args[index + 1]
    : args[index].slice('--delivery-root='.length);
  if (!value || value.startsWith('--')) throw new Error('--delivery-root 需要明确的 SDK delivery 目录');
  return resolve(repoRoot, value);
}

function readOption(args, option) {
  const indexes = args.flatMap((arg, index) => arg === option || arg.startsWith(`${option}=`) ? [index] : []);
  if (indexes.length > 1) throw new Error(`${option} 只能指定一次`);
  if (indexes.length === 0) return null;
  const index = indexes[0];
  const value = args[index] === option ? args[index + 1] : args[index].slice(`${option}=`.length);
  if (!value || value.startsWith('--')) throw new Error(`${option} 需要值`);
  return value;
}

function formatShellArguments(args) {
  return args.map((value) => `"${String(value).replaceAll('"', '\\"')}"`).join(' ');
}

function assertKnownMaterializeOptions(options) {
  const allowed = new Set([
    'afterWrite', 'artifactRoot', 'deliveryRoot', 'deliverySurface', 'generatedAt',
    'moduleNames', 'outputRoot', 'mode', 'candidateId', 'outputTarget', 'profileName', 'releaseVersion', 'skipBuild', 'sourceRoot',
    'allowMissingPackageApiForTests', 'packagePlan',
  ]);
  const unknown = Object.keys(options).filter((name) => !allowed.has(name));
  if (unknown.length > 0) throw new Error(`未知 materialize option：${unknown.sort().join(', ')}`);
  if (options.allowMissingPackageApiForTests !== undefined
      && options.allowMissingPackageApiForTests !== true) {
    throw new TypeError('allowMissingPackageApiForTests 只接受显式 true');
  }
  if (options.allowMissingPackageApiForTests === true && !process.env.NODE_TEST_CONTEXT) {
    throw new Error('allowMissingPackageApiForTests 仅允许 Node 测试 fixture 使用');
  }
}

function assertSupportedMaterializeArgs(args) {
  const flags = new Set(['--all-modules', '--skip-build']);
  const values = new Set(['--artifact-root', '--delivery-root', '--module', '--release-version', '--output-root', '--mode', '--candidate-id', '--output-target']);
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (flags.has(arg) || [...values].some((value) => arg.startsWith(`${value}=`))) continue;
    if (values.has(arg)) {
      index += 1;
      continue;
    }
    if (arg.startsWith('--')) throw new Error(`不支持的 materialize 参数：${arg}`);
  }
}

function assertDeliveryManifestIdentity({ manifestText, deliveryRoot: root, moduleNames, profileName, releaseVersion }) {
  const manifestPath = resolve(root, 'manifest.json');
  let manifest;
  try {
    manifest = JSON.parse(manifestText);
  } catch (error) {
    throw new Error(`现有 SDK delivery manifest identity 不匹配：无法解析 ${toRepo(manifestPath)}`, { cause: error });
  }
  const existingModules = manifest.selection?.modules;
  const sameModules = Array.isArray(existingModules)
    && existingModules.length === moduleNames.length
    && moduleNames.every((moduleName, index) => existingModules[index] === moduleName);
  const sameProfile = manifest.selection?.profile === profileName;
  const sameVersion = (manifest.releaseVersion ?? null) === releaseVersion;
  if (!sameModules || !sameProfile || !sameVersion
      || (manifest.deliverySurface !== undefined && manifest.deliverySurface !== activeDeliverySurface)
      || (activeDeliverySurface === 'wasm-ts' && manifest.deliverySurface !== 'wasm-ts')) {
    throw new Error([
      '现有 SDK delivery manifest identity 不匹配，拒绝覆盖',
      `路径=${toRepo(manifestPath)}`,
      `现有=${JSON.stringify({ profile: manifest.selection?.profile ?? null, modules: existingModules ?? null, releaseVersion: manifest.releaseVersion ?? null, deliverySurface: manifest.deliverySurface ?? 'full' })}`,
      `请求=${JSON.stringify({ profile: profileName, modules: moduleNames, releaseVersion, deliverySurface: activeDeliverySurface })}`,
    ].join('；'));
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await main();
}

function listMaterializedModules(profileName) {
  const registryNames = listModuleNames({ rootDir: activeSourceRoot });
  const registrySet = new Set(registryNames);
  const selectedSet = new Set(activeModuleNames);
  const existingNames = listExistingMaterializedModuleDirectories();
  const unknownNames = existingNames.filter((name) => !registrySet.has(name));
  if (unknownNames.length > 0) {
    throw new Error(`SDK 交付目录存在未注册模块：${unknownNames.sort().join(', ')}`);
  }
  const existingSet = new Set(existingNames);
  const found = [];
  for (const name of registryNames.filter((name) => existingSet.has(name))) {
    let requiredPaths;
    try {
      requiredPaths = expectedMaterializedPaths({
        deliveryRoot: activeDeliveryRoot,
        packagePlan: activePackagePlan,
        moduleNames: [name],
        profileName,
        rootDir: activeSourceRoot,
        sourceRoot: activeSourceRoot,
        generatedRoot: activeLayout.paths.generated,
        deliverySurface: activeDeliverySurface,
        nativeRoot: resolve(activeLayout.paths.libraries, 'native'),
      });
    } catch (error) {
      if (!selectedSet.has(name)) continue;
      throw error;
    }
    const missing = requiredPaths.filter((path) => !existsSync(resolve(activeDeliveryRoot, path)));
    if (missing.length > 0) {
      if (!selectedSet.has(name)) continue;
      throw new Error(`SDK 交付模块 ${name} 不完整：${missing.join(', ')}`);
    }
    found.push(name);
  }
  return found;
}

function listExistingMaterializedModuleDirectories() {
  const modulesRoot = resolve(activeDeliveryRoot, 'modules');
  if (!existsSync(modulesRoot)) return [];
  return readdirSync(modulesRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name);
}

function writeReadme() {
  if (activeDeliverySurface === 'wasm-ts') {
    writeFileSync(resolve(activeDeliveryRoot, 'README.md'), '# OFSL WASM TypeScript 临时消费投影\n\n仅含单一 contract unit 的 TS、Runtime 与 WASM 消费资产；不是完整 SDK 或 OFSTD 组合交付物。\n', 'utf8');
    return;
  }
  if (activeDeliverySurface === 'native-cpp') {
    const text = '# OFSL Native C++ 投影\n\n此目录是临时 native-cpp 投影，不是完整 SDK 交付物。目录仅包含模块 C/C++ 头文件、manifest 列出的 wrapper source，以及当前宿主的预编译 Native artifact。\n';
    writeFileSync(resolve(activeDeliveryRoot, 'README.md'), text, 'utf8');
    return;
  }
  const text = '# OFSL SDK 组合验收快照\n\n'
    + '`modules/` 存放单模块 SDK，`compositions/` 存放组合 SDK，`consumer/` 存放消费和 Native 资产清单。\n'
    + 'npm 归档位置以 `manifest.json` 的 `artifactsDir` 为准。\n';
  writeFileSync(resolve(activeDeliveryRoot, 'README.md'), text, 'utf8');
}

function writeManifest(generatedAt, releaseVersion, requestedProfile) {
  const materializedModuleNames = listMaterializedModules(requestedProfile);
  const materializedModuleSet = new Set(materializedModuleNames);
  let manifestModuleNames = materializedModuleNames;
  if (requestedProfile === 'ofstd') {
    const contractUnits = loadModulesRegistry({ rootDir: activeSourceRoot }).sdkCompositions?.ofstd?.contractUnits;
    if (!Array.isArray(contractUnits)) throw new Error('modules.json 缺少 OFSTD contractUnits');
    manifestModuleNames = contractUnits.filter((moduleName) => materializedModuleSet.has(moduleName));
  }
  const files = [];
  for (const path of walk(activeDeliveryRoot)) {
    const stat = statSync(path);
    if (!stat.isFile()) continue;
    const relativePath = relative(activeDeliveryRoot, path).replaceAll('\\', '/');
    // manifest 不能把自身纳入摘要，否则会形成无法满足的自引用 hash。
    if (relativePath === 'manifest.json') continue;
    const moduleMatch = relativePath.match(/^modules\/([^/]+)\//u);
    if (moduleMatch && !materializedModuleSet.has(moduleMatch[1])) continue;
    files.push({
      path: relativePath,
      bytes: stat.size,
      sha256: sha256(path),
    });
  }
  files.sort((a, b) => a.path.localeCompare(b.path));
  const deliveryModule = materializedModuleNames.length === 1
    ? materializedModuleNames[0]
    : materializedModuleNames.includes('foundation')
      ? 'ofstd'
      : legacyModuleName;
  const binaryUnits = Object.fromEntries(
    manifestModuleNames
      .map((moduleName) => [moduleName, resolveModuleBinaryUnit(moduleName, { rootDir: activeSourceRoot })])
      .filter(([moduleName, binaryUnit]) => binaryUnit !== moduleName),
  );
  writeFileSync(resolve(activeDeliveryRoot, 'manifest.json'), `${JSON.stringify({
    module: deliveryModule,
    modules: manifestModuleNames,
    ...(Object.keys(binaryUnits).length > 0 ? { binaryUnits } : {}),
    selection: {
      modules: [...activeModuleNames],
      profile: requestedProfile,
    },
    ...(activeDeliverySurface !== 'full' ? { deliverySurface: activeDeliverySurface } : {}),
    ...(releaseVersion ? { releaseVersion } : {}),
    generatedAt,
    ...(activeDeliverySurface === 'full'
      ? { artifactsDir: relative(activeDeliveryRoot, activeArtifactsRoot).replaceAll('\\', '/') }
      : {}),
    files,
  }, null, 2)}\n`, 'utf8');
}

export function resolveMaterializedGeneratedAt(existingManifestText, fallback, releaseVersion = null) {
  try {
    const existingManifest = JSON.parse(existingManifestText ?? '');
    if (releaseVersion && existingManifest.releaseVersion !== releaseVersion) return fallback;
    const generatedAt = existingManifest.generatedAt;
    if (typeof generatedAt === 'string' && !Number.isNaN(Date.parse(generatedAt))) return generatedAt;
  } catch {
    // 缺失或损坏的旧 manifest 不得阻止首次确定性物化。
  }
  return fallback;
}

function sha256(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

function toRepo(path) {
  return relative(repoRoot, path).replaceAll('\\', '/');
}
