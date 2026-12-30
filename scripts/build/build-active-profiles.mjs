#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';

import { assertReleaseVersion } from '../release/lib/release-utils.mjs';
import { DEFAULT_ACTIVE_PROFILE_NAMES, loadModulesRegistry } from '../generator/load-sdk-targets.mjs';
import { expectedMaterializedPaths } from '../sdk/materialize-delivery.mjs';
import { npmArtifactFileName, resolveProjectNpmCacheEnvironment } from '../sdk/sdk-packages.mjs';
import { nativeBinaryArtifactSpecs, resolveNativeCppSdkMode } from '../native/native-artifact-specs.mjs';
import { loadOfslPackagePlan } from '../lib/ofsl-package-plan-loader.mjs';
import { getOfslNativeLibraryPlan, getOfslPackage } from '../lib/ofsl-package-plan.mjs';
import {
  createOfslOutputLayoutEnvironment,
  resolveOfslLayoutPath,
  resolveOfslOutputLayoutBinding,
} from '../lib/ofsl-output-layout.mjs';
import { assertOfslBuildPlatformSelection } from '../lib/ofslBuildPlatforms.mjs';
import { assertDatabaseWebValidationSelection } from '../sdk/component-delivery.mjs';
import { readDeliveryReceipt } from '../sdk/component-delivery-index.mjs';
import { ensureOrdinaryCandidateOwner } from './candidate-dirty-state.mjs';
import { permissionCatalogEntries, readPermissionCatalogBytes } from '../sdk/permission-catalog-delivery.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

export const DEFAULT_PROFILES = DEFAULT_ACTIVE_PROFILE_NAMES;

export function parseArgs(argv = process.argv.slice(2), { defaultProfiles = DEFAULT_PROFILES, registry = null } = {}) {
  const profiles = [];
  let releaseVersion = null;
  let help = false;
  let allProfiles = false;

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--all-profiles') {
      allProfiles = true;
      continue;
    }
    if (arg === '--help' || arg === '-h') {
      help = true;
      continue;
    }
    if (arg === '--output-root' || arg === '--mode' || arg === '--candidate-id' || arg === '--output-target') {
      const value = argv[++index];
      if (!value || value.startsWith('--')) throw new Error(`${arg} 需要值`);
      continue;
    }
    if (['--output-root=', '--mode=', '--candidate-id=', '--output-target='].some((prefix) => arg.startsWith(prefix))) {
      if (arg.endsWith('=')) throw new Error(`${arg.slice(0, arg.indexOf('='))} 需要值`);
      continue;
    }
    if (arg === '--release-version' || arg.startsWith('--release-version=')) {
      const raw = arg === '--release-version'
        ? argv[++index]
        : arg.slice('--release-version='.length);
      if (!raw || raw.startsWith('--')) {
        throw new Error('--release-version 需要有效的 semver');
      }
      releaseVersion = assertReleaseVersion(raw);
      continue;
    }
    if (arg === '--profile' || arg.startsWith('--profile=')) {
      const profile = arg === '--profile'
        ? argv[++index]
        : arg.slice('--profile='.length);
      if (!profile || profile.startsWith('--')) {
        throw new Error('--profile 需要 profile 名称');
      }
      profiles.push(profile);
      continue;
    }
    if (arg.startsWith('--')) {
      throw new Error(`未知参数: ${arg}`);
    }
    if (releaseVersion === null && profiles.length > 0 && isReleaseVersion(arg)) {
      releaseVersion = assertReleaseVersion(arg);
      continue;
    }
    profiles.push(arg);
  }

  if (allProfiles && profiles.length > 0) {
    throw new Error('--all-profiles 不能与显式 profile 混用');
  }
  return {
    profiles: allProfiles
      ? resolveAllProfileNames(registry ?? loadModulesRegistry())
      : dedupeProfiles(profiles.length > 0 ? profiles : defaultProfiles),
    releaseVersion,
    help,
  };
}

function resolveAllProfileNames(registry) {
  const compositionNames = Object.keys(registry.sdkCompositions ?? {});
  const coveredUnits = new Set();
  for (const profile of resolveProfiles(compositionNames, registry)) {
    for (const unit of profile.moduleNames) {
      if (coveredUnits.has(unit)) throw new Error(`全部 profile 包含重复 contractUnit：${unit}`);
      coveredUnits.add(unit);
    }
  }
  return [...compositionNames, ...Object.keys(registry.modules).filter((unit) => !coveredUnits.has(unit))];
}

function isReleaseVersion(value) {
  try {
    assertReleaseVersion(value);
    return true;
  } catch {
    return false;
  }
}

export function resolveProfiles(profileNames, registry = loadModulesRegistry()) {
  return profileNames.map((name) => {
    const composition = registry.sdkCompositions?.[name];
    if (composition) {
      const moduleNames = [...(composition.contractUnits ?? [])];
      if (moduleNames.length === 0) {
        throw new Error(`profile ${name} 缺少 contractUnits`);
      }
      if (new Set(moduleNames).size !== moduleNames.length) {
        throw new Error(`profile ${name} 包含重复 contractUnit`);
      }
      for (const moduleName of moduleNames) {
        if (!registry.modules?.[moduleName]) {
          throw new Error(`profile ${name} 包含未知 contractUnit: ${moduleName}`);
        }
      }
      return {
        name,
        kind: 'composition',
        moduleNames,
        ...(composition.family ? { family: composition.family } : {}),
        ...(composition.packageName ? { packageName: composition.packageName } : {}),
        ...(composition.identity ? { identity: composition.identity } : {}),
        ...(composition.staged !== undefined ? { staged: composition.staged } : {}),
      };
    }

    if (registry.modules?.[name]) {
      return {
        name,
        kind: 'module',
        moduleNames: [name],
        ...(registry.modules[name].family ? { family: registry.modules[name].family } : {}),
        ...(registry.modules[name].packageName ? { packageName: registry.modules[name].packageName } : {}),
      };
    }

    throw new Error(`未知 profile: ${name}`);
  });
}

export function buildProfileCommands(
  profileName,
  releaseVersion = null,
  rootDir = repoRoot,
  environment = process.env,
  suppliedLayout = null,
  { databaseWebValidation = false } = {},
) {
  const layout = suppliedLayout ?? resolveOfslOutputLayoutBinding({
    sourceRoot: rootDir,
    args: [],
    environment,
  });
  if (releaseVersion && releaseVersion !== layout.config.version) {
    throw new Error(`profile 构建版本 ${releaseVersion} 与 Source 配置 ${layout.config.version} 不一致`);
  }
  const childEnvironment = createOfslOutputLayoutEnvironment(
    layout,
    resolveProjectNpmCacheEnvironment(environment, rootDir),
  );
  const layoutArgs = [
    '--output-root', layout.paths.outputBaseRoot,
    '--mode', layout.paths.mode,
    '--output-target', layout.paths.outputTarget,
    ...(layout.paths.candidateId ? ['--candidate-id', layout.paths.candidateId] : []),
  ];
  const releaseArgs = releaseVersion ? ['--release-version', releaseVersion] : [];
  const options = {
    cwd: rootDir,
    stdio: 'inherit',
    shell: false,
    windowsHide: true,
    env: childEnvironment,
  };
  if (databaseWebValidation) {
    assertDatabaseWebValidationSelection({
      layout,
      selections: [{ moduleNames: [profileName], compositionName: null }],
      releaseVersion,
      sourceRoot: rootDir,
    });
  }
  const commands = [
    {
      name: 'pack',
      command: process.execPath,
      args: [packScriptFor(rootDir), '--module', profileName, ...layoutArgs, ...releaseArgs,
        ...(databaseWebValidation ? ['--database-web-validation'] : []), '--validation-snapshot'],
      options,
    },
  ];
  if (!databaseWebValidation) commands.push({
      name: 'materialize',
      command: process.execPath,
      args: [materializeScriptFor(rootDir), '--module', profileName, ...layoutArgs, ...releaseArgs,
        '--delivery-root', resolve(layout.paths.sdk, 'modules', profileName), '--skip-build'],
      options,
  });
  return commands;
}

export function runActiveProfiles({
  profiles = DEFAULT_PROFILES,
  releaseVersion = null,
  registry = loadModulesRegistry(),
  rootDir = repoRoot,
  environment = process.env,
  layout: suppliedLayout = null,
  spawnSyncImpl = spawnSync,
  validateProfileImpl = validateProfileArtifacts,
  log = console.log,
  validationSnapshot = false,
} = {}) {
  const layout = suppliedLayout ?? resolveOfslOutputLayoutBinding({
    sourceRoot: rootDir,
    args: [],
    environment,
  });
  const resolvedProfiles = resolveProfiles(profiles, registry);
  const databaseWebValidation = validationSnapshot && layout.paths.outputTarget === 'web';
  if (databaseWebValidation) {
    const [profile] = resolvedProfiles;
    if (resolvedProfiles.length !== 1 || !profile || profile.kind !== 'module' || profile.name !== 'database'
        || profile.moduleNames.length !== 1 || profile.moduleNames[0] !== 'database') {
      throw new Error('Web validation-snapshot 仅允许单一 staged database profile');
    }
    assertDatabaseWebValidationSelection({
      layout,
      selections: [{ moduleNames: profile.moduleNames, compositionName: null }],
      releaseVersion,
      registry,
      sourceRoot: rootDir,
    });
    assertOfslBuildPlatformSelection(layout, { requiredTargets: ['web'] });
  } else {
    assertOfslBuildPlatformSelection(layout, { completeDelivery: true });
  }
  if (releaseVersion && releaseVersion !== layout.config.version) {
    throw new Error(`profile 构建版本 ${releaseVersion} 与 Source 配置 ${layout.config.version} 不一致`);
  }
  ensureOrdinaryCandidateOwner(layout, { environment });
  const childEnvironment = createOfslOutputLayoutEnvironment(layout, environment);
  const statuses = [];
  let exitCode = 0;
  let halted = false;

  for (const profile of resolvedProfiles) {
    if (halted) {
      statuses.push({ name: profile.name, status: 'skipped' });
      log(`[active-profile] ${profile.name} status=skipped reason=previous-failure`);
      continue;
    }

    const status = { name: profile.name, status: 'passed', stages: [] };
    log(`[active-profile] ${profile.name} status=running`);
    for (const command of buildProfileCommands(profile.name, releaseVersion, rootDir, childEnvironment, layout,
      { databaseWebValidation })) {
      const result = spawnSyncImpl(command.command, command.args, command.options);
      const stageCode = Number.isInteger(result?.status) ? result.status : 1;
      if (result?.error || stageCode !== 0) {
        exitCode = stageCode === 0 ? 1 : stageCode;
        status.status = 'failed';
        status.failedStage = command.name;
        status.exitCode = exitCode;
        statuses.push(status);
        log(`[active-profile] ${profile.name} status=failed stage=${command.name} exitCode=${exitCode}`);
        halted = true;
        break;
      }
      status.stages.push(command.name);
    }
    if (status.status === 'passed') {
      try {
        validateProfileImpl(profile, { rootDir, releaseVersion, layout, databaseWebValidation });
      } catch (error) {
        exitCode = 1;
        status.status = 'failed';
        status.failedStage = 'readback';
        status.exitCode = exitCode;
        status.error = error.message;
        statuses.push(status);
        log(`[active-profile] ${profile.name} status=failed stage=readback exitCode=1 error=${error.message}`);
        halted = true;
        continue;
      }
      statuses.push(status);
      log(`[active-profile] ${profile.name} status=passed stages=${status.stages.join(',')}`);
    }
  }

  return { exitCode, statuses };
}

export function validateProfileArtifacts(profile, {
  rootDir = repoRoot,
  releaseVersion = null,
  layout: suppliedLayout = null,
  artifactRoot = null,
  databaseWebValidation = false,
} = {}) {
  const layout = suppliedLayout ?? resolveOfslOutputLayoutBinding({
    sourceRoot: rootDir,
    args: [],
    environment: process.env,
  });
  if (releaseVersion && releaseVersion !== layout.config.version) {
    throw new Error(`profile readback 版本 ${releaseVersion} 与 Source 配置 ${layout.config.version} 不一致`);
  }
  if (databaseWebValidation) {
    assertDatabaseWebValidationSelection({
      layout,
      selections: [{
        moduleNames: profile.moduleNames,
        compositionName: profile.kind === 'composition' ? profile.name : null,
      }],
      releaseVersion,
      sourceRoot: rootDir,
    });
    validateDatabaseWebComponentArtifacts(profile, { layout });
    return;
  }
  const deliveryRoot = resolve(layout.paths.sdk, 'modules', profile.name);
  const manifestPath = resolve(deliveryRoot, 'manifest.json');
  assertRegularNonEmptyFile(manifestPath, 'SDK manifest');
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  assertProfileManifestSelection(manifest, profile);
  const materializedModules = new Set(manifest.modules ?? []);
  const packagePlan = loadOfslPackagePlan({ rootDir, config: layout.config });
  const nativeRoot = resolve(layout.paths.libraries, 'native');
  for (const moduleName of profile.kind !== 'composition' && profile.name !== 'foundation' ? profile.moduleNames : []) {
    for (const entry of permissionCatalogEntries({ rootDir, moduleNames: [moduleName], nativeRoot, packagePlan })) {
      const bytes = readPermissionCatalogBytes({ rootDir, generatedRoot: layout.paths.generated, entry });
      for (const surface of ['c', 'cpp', 'ts', 'js']) {
        const path = resolve(deliveryRoot, 'modules', moduleName, surface, entry.path);
        assertRegularNonEmptyFile(path, 'SDK权限目录');
        if (!readFileSync(path).equals(bytes)) throw new Error(`SDK权限目录与原Generator字节不一致：${path}`);
      }
    }
  }
  for (const moduleName of profile.moduleNames) {
    if (!materializedModules.has(moduleName)) {
      throw new Error(`SDK manifest 缺少 profile 模块：${moduleName}`);
    }
  }
  for (const relativePath of expectedMaterializedPaths({
    moduleNames: profile.moduleNames,
    compositionName: profile.kind === 'composition' ? profile.name : null,
    profileName: profile.name,
    rootDir,
    sourceRoot: layout.paths.sourceRoot,
    generatedRoot: layout.paths.generated,
    deliveryRoot,
    nativeRoot: resolve(layout.paths.libraries, 'native'),
    packagePlan,
  })) {
    assertRegularNonEmptyFile(resolve(deliveryRoot, relativePath), `SDK 交付制品 ${relativePath}`);
  }
  for (const moduleName of profile.moduleNames) {
    const [library] = getOfslNativeLibraryPlan(packagePlan, [`unit:${moduleName}`]);
    for (const nativePath of requiredNativeArtifactPaths(moduleName, process.platform, process.arch,
      { family: profile.family, library, nativeRoot: resolve(layout.paths.libraries, 'native') })) {
      assertRegularNonEmptyFile(resolveOfslLayoutPath(layout, nativePath), `当前 Native 构建制品 ${nativePath}`);
    }
  }

  const artifactsRoot = artifactRoot === null ? layout.paths.packages : resolve(rootDir, artifactRoot);
  if (!existsSync(artifactsRoot)) throw new Error(`缺少 package artifacts: ${artifactsRoot}`);
  const packageId = profile.name === 'foundation'
    ? 'composition:ofstd'
    : `${profile.kind === 'composition' ? 'composition' : 'unit'}:${profile.name}`;
  const identity = getOfslPackage(packagePlan, packageId);
  const artifactName = npmArtifactFileName(identity.name, identity.version);
  if (!existsSync(resolve(artifactsRoot, artifactName))) {
    throw new Error(`缺少 profile NPM package：${artifactName}`);
  }
  const metadata = readNpmPackageMetadata(resolve(artifactsRoot, artifactName));
  if (metadata.name !== identity.name || metadata.version !== identity.version) {
    throw new Error(`profile NPM package 元数据不匹配：期望 ${identity.name}@${identity.version}，实际 ${metadata.name}@${metadata.version}`);
  }
}

function validateDatabaseWebComponentArtifacts(profile, { layout }) {
  if (profile.kind !== 'module' || profile.name !== 'database'
      || profile.moduleNames.length !== 1 || profile.moduleNames[0] !== 'database') {
    throw new Error('Database Web validation readback 仅允许单一 database profile');
  }
  const receiptPath = resolve(layout.paths.runRoot, 'delivery-receipt.json');
  const delivery = readDeliveryReceipt({ receiptPath });
  const { receipt, packages, slotRoot } = delivery;
  if (slotRoot !== layout.paths.runRoot || receipt.purpose !== 'database-web-validation'
      || receipt.stage !== 'development' || receipt.target !== 'web'
      || receipt.version !== layout.config.version || receipt.candidateId != null) {
    throw new Error('Database Web validation receipt 与当前 staged development 布局不一致');
  }
  const databasePackage = packages.find(({ row }) => row.name === '@openfsn/ofsl-database');
  if (!databasePackage) throw new Error('Database Web validation receipt 缺少 @openfsn/ofsl-database');
  const expectedRoot = resolve(layout.paths.modules, 'openfsn', 'ofsl-database');
  if (databasePackage.root !== expectedRoot) throw new Error('Database Web component root 与当前布局不一致');

  const webDirectories = Object.fromEntries(Object.entries(layout.config.directories.modules.web)
    .map(([name, path]) => [name, path.replaceAll('\\', '/')]));
  const typesDir = webDirectories.types ?? 'types';
  const packageManifest = JSON.parse(readFileSync(resolve(databasePackage.root, 'package.json'), 'utf8'));
  if (packageManifest.name !== '@openfsn/ofsl-database' || packageManifest.version !== layout.config.version) {
    throw new Error('Database Web NPM package 名称或版本与当前产品配置不一致');
  }
  if (!packageManifest.files?.includes(webDirectories.js)
      || !packageManifest.files?.includes(webDirectories.ts)
      || !packageManifest.files?.includes(typesDir)
      || !packageManifest.files?.includes(webDirectories.wasm)) {
    throw new Error('Database Web NPM package 未声明 JS/TS/types/WASM 目录');
  }
  if (databasePackage.manifest.sdks?.js?.entry !== `${webDirectories.js}/Database.js`) {
    throw new Error('Database Web component 清单缺少 JS SDK 入口');
  }
  if (databasePackage.manifest.sdks?.ts?.declarations !== `${typesDir}/default/Database.d.ts`) {
    throw new Error('Database Web component 清单缺少 TS declarations 入口');
  }
  const wasmUnit = databasePackage.manifest.sdks?.wasm?.units?.database;
  if (wasmUnit?.binary !== `${webDirectories.wasm}/database.wasm`
      || wasmUnit?.loader !== `${webDirectories.wasm}/database.wasm.js`) {
    throw new Error('Database Web component 清单缺少 database WASM 资产');
  }
  for (const path of [
    `${webDirectories.ts}/Database.ts`,
    `${webDirectories.ts}/owners/Database.ts`,
    `${webDirectories.js}/Database.js`,
    `${webDirectories.js}/owners/Database.js`,
    `${typesDir}/default/Database.d.ts`,
    `${typesDir}/default/owners/Database.d.ts`,
    `${typesDir}/web/Database.d.ts`,
    `${typesDir}/web/owners/Database.d.ts`,
    `${webDirectories.wasm}/database.wasm`,
    `${webDirectories.wasm}/database.js`,
    `${webDirectories.wasm}/database.wasm.js`,
    `${webDirectories.wasm}/sqlite3-opfs-async-proxy.js`,
  ]) {
    assertRegularNonEmptyFile(resolve(databasePackage.root, ...path.split('/')), `Database Web component 制品 ${path}`);
  }
  for (const forbidden of [
    `${webDirectories.js}/Database.d.ts`,
    `${webDirectories.js}/owners/Database.d.ts`,
  ]) {
    if (existsSync(resolve(databasePackage.root, ...forbidden.split('/')))) {
      throw new Error(`Database Web component js/ 槽位不得保留 .d.ts：${forbidden}`);
    }
  }
  const databaseLoader = readFileSync(resolve(databasePackage.root, ...`${webDirectories.wasm}/database.js`.split('/')));
  const wasmLoader = readFileSync(resolve(databasePackage.root, ...`${webDirectories.wasm}/database.wasm.js`.split('/')));
  if (!databaseLoader.equals(wasmLoader)) throw new Error('Database Web loader alias 与 manifest WASM loader 字节不一致');
}

export function assertProfileManifestSelection(manifest, profile) {
  const selectedModules = manifest?.selection?.modules;
  if (!Array.isArray(selectedModules)) throw new Error('SDK manifest 缺少 selection.modules 精确选择');
  if (manifest.selection.profile !== profile.name) {
    throw new Error(`SDK manifest selection.profile 与 profile 不一致：${String(manifest.selection.profile)} != ${profile.name}`);
  }
  const actual = [...new Set(selectedModules)];
  const expected = [...profile.moduleNames];
  const actualSet = new Set(actual);
  if (actual.length !== selectedModules.length
      || actual.length !== expected.length
      || expected.some((moduleName) => !actualSet.has(moduleName))) {
    throw new Error(`SDK manifest selection.modules 与 profile 精确集合不一致：${profile.name}`);
  }
}

export function assertRegularNonEmptyFile(filePath, label) {
  if (!existsSync(filePath)) throw new Error(`缺少${label}：${filePath}`);
  const stat = lstatSync(filePath);
  if (!stat.isFile()) throw new Error(`${label}必须是普通文件：${filePath}`);
  if (stat.size === 0) throw new Error(`${label}是空文件：${filePath}`);
  return stat;
}

export function requiredNativeArtifactPaths(
  moduleName,
  platform = process.platform,
  arch = process.arch,
  { cppSdkMode, family = null, library, nativeRoot, staticLinkClosure } = {},
) {
  return nativeBinaryArtifactSpecs({
    unit: moduleName,
    platform,
    arch,
    family,
    library, nativeRoot, staticLinkClosure,
    cppSdkMode: cppSdkMode ?? resolveNativeCppSdkMode({ unit: moduleName, family }),
  }).map((spec) => spec.path);
}

export function resolveProfilePackageIdentity(profile, releaseVersion = null) {
  const name = profile.packageName ?? (profile.name === 'ofstd' || profile.name === 'foundation'
    ? '@openfsn/ofstd'
    : `@openfsn/ofsl-${profile.name}`);
  return {
    name,
    artifactName: releaseVersion
      ? `${name.replace(/^@/, '').replace('/', '-')}-${releaseVersion}.tgz`
      : null,
  };
}

export function readNpmPackageMetadata(artifactPath) {
  assertRegularNonEmptyFile(artifactPath, 'NPM package artifact');
  let tar;
  try {
    tar = gunzipSync(readFileSync(artifactPath));
  } catch (error) {
    throw new Error(`无法读取 NPM tgz gzip archive：${artifactPath}：${error.message}`);
  }

  for (let offset = 0; offset + 512 <= tar.length;) {
    const header = tar.subarray(offset, offset + 512);
    if (header.every((byte) => byte === 0)) break;
    const name = readTarString(header, 0, 100);
    const sizeText = readTarString(header, 124, 12).trim();
    const size = Number.parseInt(sizeText, 8);
    if (!Number.isSafeInteger(size) || size < 0) {
      throw new Error(`NPM tgz tar entry size 无效：${artifactPath}`);
    }
    const contentStart = offset + 512;
    const contentEnd = contentStart + size;
    if (contentEnd > tar.length) throw new Error(`NPM tgz tar entry 越界：${artifactPath}`);
    if (name === 'package/package.json') {
      try {
        const metadata = JSON.parse(tar.subarray(contentStart, contentEnd).toString('utf8'));
        if (typeof metadata.name !== 'string' || typeof metadata.version !== 'string') {
          throw new Error('缺少 name/version');
        }
        return { name: metadata.name, version: metadata.version };
      } catch (error) {
        throw new Error(`NPM tgz package.json 无效：${artifactPath}：${error.message}`);
      }
    }
    offset = contentStart + Math.ceil(size / 512) * 512;
  }
  throw new Error(`NPM tgz 缺少 package/package.json：${artifactPath}`);
}

function readTarString(buffer, start, length) {
  const end = buffer.indexOf(0, start);
  return buffer.subarray(start, end >= start && end < start + length ? end : start + length).toString('utf8');
}

export async function main(argv = process.argv.slice(2)) {
  try {
    const validationSnapshot = argv.includes('--validation-snapshot');
    argv = argv.filter((arg) => arg !== '--validation-snapshot');
    const layout = argv.includes('--help') || argv.includes('-h')
      ? null
      : resolveOfslOutputLayoutBinding({ sourceRoot: repoRoot, args: argv, environment: process.env });
    const configuredProfiles = layout?.config.extensions?.['openfsn.ofsl']?.options?.profiles;
    const parsed = parseArgs(argv, {
      defaultProfiles: Array.isArray(configuredProfiles) ? configuredProfiles : DEFAULT_PROFILES,
    });
    if (parsed.help) {
      printHelp();
      return { exitCode: 0, statuses: [] };
    }
    if (validationSnapshot) {
      const result = runActiveProfiles({ ...parsed, layout, environment: process.env, validationSnapshot: true });
      process.exitCode = result.exitCode;
      return result;
    }
    if (argv.includes('--all-profiles')) {
      throw new Error('--all-profiles 含未准入组件的 profile，只能在独立的组合验收快照中使用');
    }
    if (parsed.releaseVersion && parsed.releaseVersion !== layout.config.version) {
      throw new Error(`profile 构建版本 ${parsed.releaseVersion} 与 Source 配置 ${layout.config.version} 不一致`);
    }
    const selections = resolveProfiles(parsed.profiles).map((profile) => ({
      moduleNames: profile.moduleNames,
      compositionName: profile.kind === 'composition' ? profile.name : null,
    }));
    const { packOne } = await import('../sdk/pack.mjs');
    const { packComponentDelivery } = await import('../sdk/component-delivery.mjs');
    return await packComponentDelivery({ layout, selections, packOne });
  } catch (error) {
    console.error(`[active-profile] status=failed error=${error.message}`);
    process.exitCode = 1;
    return { exitCode: 1, statuses: [], error };
  }
}

function dedupeProfiles(profiles) {
  return [...new Set(profiles)];
}

function packScriptFor(rootDir) {
  return resolve(rootDir, 'scripts/sdk/pack.mjs');
}

function materializeScriptFor(rootDir) {
  return resolve(rootDir, 'scripts/sdk/materialize-delivery.mjs');
}

function printHelp() {
  console.log('用法: node scripts/build/build-active-profiles.mjs [--output-target <target>] [--profile <profile> ...] [--release-version <semver>]');
  console.log(`默认 profile: ${DEFAULT_PROFILES.join(', ')}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  void main();
}
