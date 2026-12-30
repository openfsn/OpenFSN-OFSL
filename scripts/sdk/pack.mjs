#!/usr/bin/env node
// SDK 打包总编排：按 modules.json 启用的 pack kind 迭代，不手写模块列表。
import { existsSync, linkSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, relative, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  artifactsDir,
  collectModulePackDescriptors,
  consumerKitPackage,
  listModuleNames,
  npmArtifactFileName,
  parseArtifactRoot,
  parseModuleFilter,
  parseOutputLayout,
  parseReleaseVersion,
  requestedSdkComposition,
  repoRoot,
  resolveProjectNpmCacheEnvironment,
  resolvePackDescriptors,
  runtimePackage,
  runShell,
  withTemporaryCanonicalNpmPackageNames,
  withTemporaryPackageVersions,
} from './sdk-packages.mjs';
import { cleanGenerated } from '../clean/clean-generated.mjs';
import { preparePackageApiEmitContexts } from '../generator/generate-from-idl.mjs';
import {
  listActiveModuleNames,
  resolveModuleBinaryUnit,
  resolveModuleSdkDependencyUnits,
} from '../generator/load-sdk-targets.mjs';
import { assertOfstdAbiSurface, withTemporaryOfstdPackageAssembly } from './assemble-ofstd-package.mjs';
import { withTemporarySdkCompositionPackageAssembly } from './assemble-sdk-composition-package.mjs';
import { assertOfslBuildPlatformSelection } from '../lib/ofslBuildPlatforms.mjs';
import { isValidSemVer } from '../lib/ofsl-contract-utils.mjs';
import { writePackageApiCatalog } from './package-api-catalog.mjs';
import { assertOwnedPath } from '../fs/assert-owned-path.mjs';
import { loadOfslPackagePlan } from '../lib/ofsl-package-plan-loader.mjs';
import { getOfslNativeLibraryPlan } from '../lib/ofsl-package-plan.mjs';
import { isOfslNpmPackageName } from '../lib/ofsl-package-identity.mjs';
import { copyPermissionCatalogs, permissionCatalogDirectory } from './permission-catalog-delivery.mjs';
import { assertCandidateWritable, ensureOrdinaryCandidateOwner } from '../build/candidate-dirty-state.mjs';

export { resolvePackDescriptors } from './sdk-packages.mjs';

export async function main(args = process.argv.slice(2)) {
  const databaseNativeValidation = args.includes('--database-native-validation');
  const validationSnapshot = args.includes('--validation-snapshot');
  const databaseWebValidation = args.includes('--database-web-validation');
  if (databaseWebValidation && (databaseNativeValidation || !validationSnapshot)) {
    throw new Error('--database-web-validation 仅供 Web validation-snapshot 内部使用');
  }
  const versionedSource = args.some((arg) => arg === '--from-build' || arg.startsWith('--from-build=')
    || arg === '--from-candidate' || arg.startsWith('--from-candidate='));
  if (!databaseNativeValidation && validationSnapshot && versionedSource) {
    throw new Error('--validation-snapshot 不能与 --from-build/--from-candidate 混用');
  }
  if (!databaseNativeValidation && validationSnapshot) {
    return packValidationSnapshot(args.filter((arg) => arg !== '--validation-snapshot' && arg !== '--database-web-validation'),
      { databaseWebValidation });
  }
  if (!databaseNativeValidation && args.some((arg) => arg === '--from-build' || arg.startsWith('--from-build='))) {
    const { deliverBuiltVersion } = await import('./versioned-delivery-build.mjs');
    return deliverBuiltVersion(args, { packOne });
  }
  if (!databaseNativeValidation && args.some((arg) => arg === '--from-candidate' || arg.startsWith('--from-candidate='))) {
    const { deliverFrozenCandidate, parseCandidateArgs } = await import('./versioned-delivery.mjs');
    const candidateRoot = resolve(repoRoot, parseCandidateArgs(args));
    const candidateParent = dirname(candidateRoot);
    const isHistoricalSlot = basename(dirname(candidateParent)) === 'candidates' && isValidSemVer(basename(candidateParent));
    if (basename(candidateRoot).startsWith('rc-') && !isHistoricalSlot) {
      const { sealComponentCandidate } = await import('./component-delivery.mjs');
      return sealComponentCandidate(candidateRoot, { sourceRoot: repoRoot });
    }
    return deliverFrozenCandidate(args, { packOne });
  }
  assertSupportedPackArgs(args.filter((arg) => arg !== '--database-native-validation'));
  const layout = parseOutputLayout(args);
  const releaseVersion = parseReleaseVersion(args);
  if (releaseVersion && releaseVersion !== layout.config.version) {
    throw new Error(`SDK pack 版本 ${releaseVersion} 与 Source 配置 ${layout.config.version} 不一致`);
  }
  if (args.some((arg) => arg === '--artifact-root' || arg.startsWith('--artifact-root='))) {
    throw new Error('组件归档根由产品配置和目标槽决定，不能单独覆盖 artifact 根');
  }
  if (args.some((arg) => arg === '--reuse-validated-build' || arg === '--skip-clean')) {
    throw new Error('组件打包使用当前单目标输入，组合校验快照参数仅供受管门禁');
  }
  const { packComponentDelivery } = await import('./component-delivery.mjs');
  const moduleNames = parseModuleFilter(args);
  let selections = [{ moduleNames, compositionName: requestedSdkComposition(args) }];
  if (isCompleteModuleSelection(moduleNames, listModuleNames())) {
    if (args.includes('--all-modules')) {
      const failures = [];
      const activeUnits = listActiveModuleNames(failures);
      if (failures.length) throw new Error(failures.join('；'));
      selections = [{ moduleNames: activeUnits }];
    } else {
      const { resolveProfiles } = await import('../build/build-active-profiles.mjs');
      selections = resolveProfiles(layout.config.extensions['openfsn.ofsl'].options.profiles).map((profile) => ({
        moduleNames: profile.moduleNames, compositionName: profile.kind === 'composition' ? profile.name : null,
      }));
    }
  }
  return packComponentDelivery({ layout, packOne, selections, databaseNativeValidation });
}

async function packValidationSnapshot(args, { databaseWebValidation = false } = {}) {
  assertSupportedPackArgs(args);
  const layout = parseOutputLayout(args);
  const moduleNames = parseModuleFilter(args);
  const compositionName = requestedSdkComposition(args);
  const releaseVersion = parseReleaseVersion(args);
  if (layout.paths.outputTarget === 'web') {
    if (!databaseWebValidation) {
      assertOfslBuildPlatformSelection(layout, { completeDelivery: true });
      throw new Error('Web validation-snapshot 仅允许 build:profiles 的 database Web validation 入口');
    }
    const selections = [{ moduleNames, compositionName }];
    const { assertDatabaseWebValidationSelection, packComponentDelivery } = await import('./component-delivery.mjs');
    assertDatabaseWebValidationSelection({ layout, selections, releaseVersion });
    return packComponentDelivery({ layout, selections, packOne, databaseWebValidation: true });
  }
  if (databaseWebValidation) throw new Error('database Web validation-snapshot 必须使用 web target');
  if (existsSync(resolve(layout.paths.runRoot, 'delivery-receipt.json'))) {
    throw new Error('组合验收快照不得覆盖组件交付槽，须使用独立输出根');
  }
  const packagePlan = loadOfslPackagePlan({ config: layout.config });
  assertOfslBuildPlatformSelection(layout, { completeDelivery: true });
  assertCandidateWritable(layout);
  const outputRoot = layout.paths.outputBaseRoot;
  const outputArtifactsDir = parseArtifactRoot(args);
  if (relative(layout.paths.packages, outputArtifactsDir) !== '') {
    throw new Error('生产 pack 只能写入当前布局的 artifact 根');
  }
  const reuseValidatedBuild = args.includes('--reuse-validated-build');
  const skipClean = args.includes('--skip-clean');
  if (releaseVersion && releaseVersion !== layout.config.version) {
    throw new Error(`SDK pack 版本 ${releaseVersion} 与 Source 配置 ${layout.config.version} 不一致`);
  }
  const layoutArgs = [
    '--output-root', outputRoot,
    '--mode', layout.paths.mode,
    '--output-target', layout.paths.outputTarget,
    ...(layout.paths.candidateId ? ['--candidate-id', layout.paths.candidateId] : []),
  ];
  const layoutArgsText = formatArguments(layoutArgs);
  assertOwnedPath({ baseRoot: repoRoot, target: outputArtifactsDir, label: 'SDK candidate artifact root' });
  const ordinaryOwner = ensureOrdinaryCandidateOwner(layout);
  const moduleArg = isCompleteModuleSelection(moduleNames, listModuleNames())
    ? ''
    : compositionName ? ` --module ${compositionName}` : ` --module ${moduleNames[0]}`;
  if (reuseValidatedBuild) {
    assertValidatedBuildReuse({ moduleNames, compositionName, outputBaseRoot: outputRoot, layout });
    console.log(`[OFSL sdk] 复用同一 build:all DAG 已验证产物：${compositionName ?? moduleNames.join(',')}`);
  } else if (!skipClean && !ordinaryOwner) {
    const removed = cleanGenerated({
      moduleNames,
      rootDir: outputRoot,
      sourceRoot: repoRoot,
      mode: layout.paths.mode,
      candidateId: layout.paths.candidateId,
      outputTarget: layout.paths.outputTarget,
    });
    console.log(`[OFSL sdk] 清理生成产物完成（${removed.length} 项）`);
  }

  if (!reuseValidatedBuild) {
    const generationModules = resolvePackGenerationModules(moduleNames);
    const generatorArgs = ['--modules', generationModules.join(','), '--out-dir', outputRoot,
      '--mode', layout.paths.mode, '--output-target', layout.paths.outputTarget,
      ...(layout.paths.candidateId ? ['--candidate-id', layout.paths.candidateId] : [])];
    runPackShell(`node scripts/generator/generate-from-idl.mjs ${formatArguments(generatorArgs)}`, repoRoot);
    if (compositionName === 'ofstd') assertOfstdAbiSurface({
      rootDir: repoRoot,
      generatedRoot: layout.paths.generated,
    });
    for (const moduleName of moduleNames) {
      runPackShell(`node scripts/wasm/build-module-wasm.mjs --module ${moduleName} ${layoutArgsText}`, repoRoot);
    }
    for (const library of getOfslNativeLibraryPlan(packagePlan, moduleNames.map((name) => `unit:${name}`))) {
      runPackShell(`node scripts/native/build-module-native.mjs ${formatArguments([...nativeBuildArgumentsFor(library.units), ...layoutArgs])}`, repoRoot);
    }
  }
  runPackShell(`node scripts/sdk/copy-native-sources.mjs${moduleArg} ${layoutArgsText}`, repoRoot);
  if (!reuseValidatedBuild) runPackShell(`node scripts/sdk/build-sdk.mjs${moduleArg} ${layoutArgsText}${releaseVersion ? ` --release-version ${releaseVersion}` : ''}`, repoRoot);

  const packPackages = () => {
    assertOwnedPath({ baseRoot: repoRoot, target: outputArtifactsDir, label: 'SDK candidate artifact root' });
    mkdirSync(outputArtifactsDir, { recursive: true });
    assertOwnedPath({ baseRoot: repoRoot, target: outputArtifactsDir, label: 'SDK candidate artifact root' });
    const descriptors = resolvePackDescriptors({
      moduleNames,
      compositionName,
      rootDir: repoRoot,
      generatedRoot: layout.paths.generated,
    });
    const packages = [runtimePackage, consumerKitPackage, ...descriptors.map((descriptor) => descriptor.pkg)];
    withTemporaryCanonicalNpmPackageNames(packages, () => {
      withTemporaryPackageVersions(packages, packagePlan, () => {
        packOne(runtimePackage, 'npm', outputArtifactsDir);
        packOne(consumerKitPackage, 'npm', outputArtifactsDir);

        for (const descriptor of descriptors) {
          writePackPackageApiCatalog({ descriptor, compositionName, moduleNames, layout, packagePlan });
        }
        for (const descriptor of descriptors) {
          packDescriptor(descriptor, outputArtifactsDir);
        }
      });
    });
  };

  if (compositionName === 'ofstd') {
    await withTemporaryOfstdPackageAssembly({ rootDir: repoRoot, generatedRoot: layout.paths.generated,
      nativeRoot: resolve(layout.paths.libraries, 'native') }, () => {
      runPackShell(`node scripts/sdk/build-sdk.mjs --module ofstd ${layoutArgsText}${releaseVersion ? ` --release-version ${releaseVersion}` : ''}`, repoRoot);
      packPackages();
    });
  } else if (compositionName && moduleNames.length > 1) {
    withTemporarySdkCompositionPackageAssembly({
      rootDir: repoRoot,
      generatedRoot: layout.paths.generated,
      compositionName,
      packagePlan,
      nativeRoot: resolve(layout.paths.libraries, 'native'),
    }, () => packPackages());
  } else {
    packPackages();
  }

  console.log(`[OFSL sdk] 打包完成，制品输出目录：${outputArtifactsDir}`);
}

export function resolvePackGenerationModules(moduleNames, options = {}) {
  return [...new Set([...moduleNames, ...resolveModuleSdkDependencyUnits(moduleNames, options)])];
}

export function resolveNpmPackEnvironment(environment = process.env, rootDir = repoRoot) {
  return resolveProjectNpmCacheEnvironment(environment, rootDir);
}

function runPackShell(commandLine, cwd) {
  return runShell(commandLine, cwd, { environment: resolveNpmPackEnvironment() });
}

function writePackPackageApiCatalog({ descriptor, compositionName, moduleNames, layout, packagePlan }) {
  const packageModuleNames = descriptor.pkg.contractUnits
    ?? (compositionName === 'ofstd' && descriptor.pkg.moduleName === 'foundation'
      ? moduleNames
      : [descriptor.pkg.moduleName]);
  if (packageModuleNames.some((moduleName) => typeof moduleName !== 'string')) {
    throw new Error(`SDK package 缺少真实契约模块身份：${descriptor.pkg.name}`);
  }
  const emitContexts = preparePackageApiEmitContexts(packageModuleNames, {
    outputRoot: layout.paths.outputBaseRoot,
    mode: layout.paths.mode,
    candidateId: layout.paths.candidateId,
    outputTarget: layout.paths.outputTarget,
    packageLicense: layout.config.license,
    apiPath: layout.config.api,
    packagePlan,
  });
  const units = emitContexts.map(({ moduleName, sdkSurface }) => ({ moduleName, sdkSurface }));
  const bindings = descriptor.pkg.contractUnits
    ? compositionPackageApiBindings(units)
    : descriptor.pkg.moduleName === 'foundation'
      ? ofstdPackageApiBindings(units)
      : singleModulePackageApiBindings(units[0]);
  const options = {
    packageRoot: descriptor.pkg.dir,
    surfaceKind: 'package',
    emitContexts,
    bindings,
    apiPath: layout.config.api,
    wasmAssets: true,
    wasmAssetSource: { sourceRoot: layout.paths.sourceRoot, generatedRoot: layout.paths.generated, packagePlan },
  };
  if (emitContexts.length === 1) {
    options.moduleName = emitContexts[0].moduleName;
    options.sdkSurface = emitContexts[0].sdkSurface;
  }
  writePackageApiCatalog(options);
  const catalogPaths = copyPermissionCatalogs({ rootDir: repoRoot, generatedRoot: layout.paths.generated,
    packageRoot: descriptor.pkg.dir, moduleNames: packageModuleNames,
    nativeRoot: resolve(layout.paths.libraries, 'native'), packagePlan,
    compositionName: descriptor.pkg.contractUnits ? compositionName
      : compositionName === 'ofstd' && descriptor.pkg.moduleName === 'foundation' ? 'ofstd' : null });
  if (catalogPaths.length) {
    const manifestPath = resolve(descriptor.pkg.dir, 'package.json');
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
    manifest.files = [...new Set([...(manifest.files ?? []), permissionCatalogDirectory])];
    writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  }
}

function singleModulePackageApiBindings({ moduleName, sdkSurface }) {
  const binaryUnit = resolveModuleBinaryUnit(moduleName);
  const bindings = unitSdkPackageApiBindings({ moduleName, sdkSurface, root: '' });
  bindings.push({
    id: `wasm:${moduleName}`,
    format: 'wasm',
    entry: `${binaryUnit}.wasm`,
    moduleName,
  });
  return bindings;
}

function compositionPackageApiBindings(units) {
  const bindings = [];
  for (const unit of units) {
    const binaryUnit = resolveModuleBinaryUnit(unit.moduleName);
    const root = `units/${unit.moduleName}`;
    bindings.push(...unitSdkPackageApiBindings(unit, root));
    bindings.push({
      id: `wasm:${unit.moduleName}`,
      format: 'wasm',
      entry: `${root}/${binaryUnit}.wasm`,
      moduleName: unit.moduleName,
    });
  }
  return bindings;
}

function ofstdPackageApiBindings(units) {
  const bindings = [];
  for (const unit of units) {
    const binaryUnit = resolveModuleBinaryUnit(unit.moduleName);
    if (unit.moduleName === 'foundation') {
      bindings.push({
        id: 'ts:foundation',
        language: 'typescript',
        format: 'declarations',
        entry: 'Foundation.d.ts',
        declaration: 'Foundation.d.ts',
        projection: 'sdk',
        moduleName: 'foundation',
      }, {
        id: 'js:foundation',
        language: 'javascript',
        format: 'esm',
        entry: 'Foundation.js',
        declaration: 'Foundation.d.ts',
        projection: 'sdk',
        moduleName: 'foundation',
      }, {
        id: 'wasm:foundation',
        format: 'wasm',
        entry: `${binaryUnit}.wasm`,
        moduleName: 'foundation',
      });
      continue;
    }
    bindings.push(...unitSdkPackageApiBindings(unit, `units/${unit.moduleName}`));
    bindings.push({
      id: `wasm:${unit.moduleName}`,
      format: 'wasm',
      entry: `units/${unit.moduleName}/${binaryUnit}.wasm`,
      moduleName: unit.moduleName,
    });
  }
  return bindings;
}

function unitSdkPackageApiBindings({ moduleName, sdkSurface }, root) {
  const prefix = root ? `${root}/` : '';
  return [
    {
      id: `ts:${moduleName}`,
      language: 'typescript',
      format: 'declarations',
      entry: `${prefix}${sdkSurface}.d.ts`,
      declaration: `${prefix}${sdkSurface}.d.ts`,
      projection: 'sdk',
      moduleName,
    },
    {
      id: `js:${moduleName}`,
      language: 'javascript',
      format: 'esm',
      entry: `${prefix}${sdkSurface}.js`,
      declaration: `${prefix}${sdkSurface}.d.ts`,
      projection: 'sdk',
      moduleName,
    },
    {
      id: `ts:types:${moduleName}`,
      language: 'typescript',
      format: 'declarations',
      entry: `${prefix}${sdkSurface}Types.d.ts`,
      declaration: `${prefix}${sdkSurface}Types.d.ts`,
      projection: 'types',
      moduleName,
    },
    {
      id: `js:types:${moduleName}`,
      language: 'javascript',
      format: 'esm',
      entry: `${prefix}${sdkSurface}Types.js`,
      declaration: `${prefix}${sdkSurface}Types.d.ts`,
      projection: 'types',
      moduleName,
    },
  ];
}

function formatArguments(args) {
  const values = new Set(['--output-root', '--candidate-id']);
  return args.map((value, index) => (
    values.has(args[index - 1]) || /\s/u.test(value)
      ? `"${String(value).replaceAll('"', '\\"')}"`
      : value
  )).join(' ');
}

export function assertValidatedBuildReuse({
  moduleNames,
  compositionName = null,
  environment = process.env,
  rootDir = repoRoot,
  outputBaseRoot = rootDir,
  layout = null,
}) {
  const profile = compositionName ?? moduleNames[0];
  const validated = new Set((environment.OPENFSN_VALIDATED_BUILD_PROFILES ?? '').split(',').filter(Boolean));
  if (!validated.has(profile)) throw new Error(`pack 复用被拒绝：profile ${profile} 尚未在同一 build:all DAG 验证`);
  const outputPaths = layout?.paths ?? parseOutputLayout([
    '--output-root', outputBaseRoot,
  ]).paths;
  for (const moduleName of moduleNames) {
    const binaryUnit = resolveModuleBinaryUnit(moduleName);
    const required = [
      resolve(outputPaths.libraries, 'native', moduleName),
      resolve(outputPaths.generated, 'wasm', binaryUnit, `${binaryUnit}.wasm`),
    ];
    for (const path of required) {
      if (!existsSync(path)) throw new Error(`pack 复用缺少已验证产物：${path}`);
    }
    const descriptors = collectModulePackDescriptors(moduleName, {
      rootDir: repoRoot,
      registryRoot: repoRoot,
      generatedRoot: outputPaths.generated,
    });
    const tsPackages = descriptors.filter(({ kind, pkg }) => (
      kind === 'npm' && typeof pkg?.tsEntry === 'string'
    ));
    if (tsPackages.length === 0) {
      throw new Error('pack 复用缺少受管 TypeScript SDK descriptor：' + moduleName);
    }
    for (const { pkg } of tsPackages) {
      assertReusableTypeScriptPackageInputs(pkg, outputPaths.generated);
    }
  }
}

function assertReusableTypeScriptPackageInputs(pkg, generatedRoot) {
  const packageRoot = resolve(pkg.dir);
  const packageLabel = 'TypeScript SDK 包 ' + (pkg.name ?? pkg.moduleName);
  assertOwnedPath({ baseRoot: generatedRoot, target: packageRoot, label: packageLabel });
  if (!existsSync(packageRoot) || !lstatSync(packageRoot).isDirectory()) {
    throw new Error('pack 复用缺少 TypeScript SDK 包目录：' + packageRoot);
  }

  const packageManifest = resolve(packageRoot, 'package.json');
  assertOwnedPath({ baseRoot: packageRoot, target: packageManifest, label: packageLabel + ' 清单' });
  if (!isNonEmptyRegularFile(packageManifest)) {
    throw new Error('pack 复用缺少 TypeScript SDK 包清单文件：' + packageManifest);
  }

  if (typeof pkg.tsEntry !== 'string' || !pkg.tsEntry.endsWith('.ts')) {
    throw new Error('pack 复用的 TypeScript SDK 描述符缺少 .ts 入口：' + packageLabel);
  }
  const entryPath = resolve(packageRoot, pkg.tsEntry);
  assertOwnedPath({ baseRoot: packageRoot, target: entryPath, label: packageLabel + ' 入口' });
  if (!isNonEmptyRegularFile(entryPath)) {
    throw new Error('pack 复用缺少 TypeScript SDK 源入口：' + entryPath);
  }

  const sourcePaths = collectTypeScriptSdkSourcePaths(packageRoot, packageLabel);
  if (!sourcePaths.includes(entryPath)) {
    throw new Error('pack 复用的 TypeScript SDK 入口不在受管编译输入中：' + entryPath);
  }
  for (const sourcePath of sourcePaths) {
    if (!isNonEmptyRegularFile(sourcePath)) {
      throw new Error('pack 复用缺少 TypeScript SDK 编译源文件：' + sourcePath);
    }
    const stem = sourcePath.slice(0, -'.ts'.length);
    for (const extension of ['.js', '.d.ts']) {
      const outputPath = stem + extension;
      assertOwnedPath({ baseRoot: packageRoot, target: outputPath, label: packageLabel + ' 编译产物' });
      if (!isNonEmptyRegularFile(outputPath)) {
        throw new Error('pack 复用缺少完整 TypeScript SDK 编译产物：' + outputPath);
      }
    }
  }
}

function collectTypeScriptSdkSourcePaths(packageRoot, packageLabel) {
  const sourcePaths = [];
  const pendingDirectories = [packageRoot];
  while (pendingDirectories.length > 0) {
    const directory = pendingDirectories.pop();
    const entries = readdirSync(directory, { withFileTypes: true }).sort((left, right) => (
      left.name < right.name ? -1 : left.name > right.name ? 1 : 0
    ));
    for (const entry of entries) {
      if (entry.name === 'node_modules') continue;
      const entryPath = resolve(directory, entry.name);
      assertOwnedPath({
        baseRoot: packageRoot,
        target: entryPath,
        label: packageLabel + ' 输入 ' + entry.name,
      });
      if (entry.isDirectory()) {
        pendingDirectories.push(entryPath);
      } else if (
        entry.isFile()
        && entry.name.endsWith('.ts')
        && !entry.name.endsWith('.d.ts')
      ) {
        sourcePaths.push(entryPath);
      }
    }
  }
  return sourcePaths.sort();
}

function isNonEmptyRegularFile(path) {
  return existsSync(path) && lstatSync(path).isFile() && lstatSync(path).size > 0;
}

export function cleanOwnedPackageArtifacts(packages, { rootDir = artifactsDir, releaseVersion } = {}) {
  if (!releaseVersion) throw new Error('清理 package artifact 必须指定 release-version');
  parseReleaseVersion(['--release-version', releaseVersion]);
  if (!existsSync(rootDir)) return;
  assertOwnedPath({ baseRoot: dirname(rootDir), target: rootDir, label: 'package artifacts root' });
  for (const pkg of packages) {
    const prefix = `${pkg.name.replace(/^@/, '').replace('/', '-')}-`;
    const exactArtifact = `${prefix}${releaseVersion}.tgz`;
    for (const name of readdirSync(rootDir)) {
      if (name !== exactArtifact) continue;
      const artifactPath = resolve(rootDir, name);
      assertOwnedPath({ baseRoot: rootDir, target: artifactPath, label: name });
      // 同一 name@version 是不可变发布身份；保留旧入口的边界核对，不再删除原件。
    }
  }
}

export function isCompleteModuleSelection(selectedNames, allModuleNames) {
  const selected = new Set(selectedNames);
  return selected.size === allModuleNames.length
    && allModuleNames.every((moduleName) => selected.has(moduleName));
}

export function nativeBuildArgumentsFor(moduleName) {
  const units = Array.isArray(moduleName) ? moduleName : [moduleName];
  const argumentsForBuild = units.length === 1 ? ['--module', units[0]] : ['--modules', units.join(',')];
  if (units.some((unit) => unit.startsWith('network_'))) argumentsForBuild.push('--enable-network-native-provider-migration');
  return argumentsForBuild;
}

function assertSupportedPackArgs(args) {
  const flags = new Set(['--all-modules', '--reuse-validated-build', '--skip-clean']);
  const values = new Set(['--module', '--release-version', '--output-root', '--mode', '--candidate-id', '--output-target', '--artifact-root']);
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (flags.has(arg) || [...values].some((value) => arg.startsWith(`${value}=`))) continue;
    if (values.has(arg)) {
      index += 1;
      continue;
    }
    if (arg.startsWith('--')) throw new Error(`不支持的 pack 参数：${arg}`);
  }
}

function packDescriptor(descriptor, outputArtifactsDir) {
  switch (descriptor.kind) {
    case 'npm':
      packOne(descriptor.pkg, 'npm', outputArtifactsDir);
      return;
    default:
      console.log(`[OFSL sdk] 未知 pack kind ${descriptor.kind}，已跳过`);
  }
}

export function packOne(pkg, kind, outputArtifactsDir, options = {}) {
  console.log(`[OFSL sdk] 打包 ${pkg.name} (${kind}) …`);
  const stagingRoot = resolve(options.stagingRoot ?? resolve(repoRoot, 'temp/sdk-pack'));
  assertOwnedPath({ baseRoot: resolve(repoRoot, 'temp'), target: stagingRoot, label: 'SDK pack 暂存根' });
  mkdirSync(stagingRoot, { recursive: true });
  assertOwnedPath({ baseRoot: resolve(repoRoot, 'temp'), target: stagingRoot, label: 'SDK pack 暂存根' });
  const staging = mkdtempSync(resolve(stagingRoot, 'pack-'));
  writeFileSync(resolve(staging, 'README.md'), '# SDK pack 暂存\n此独占目录用于 npm pack 与本次 npm cache，完成后仅清理此目录。\n');
  try {
    const metadata = JSON.parse(readFileSync(resolve(pkg.dir, 'package.json'), 'utf8'));
    if (metadata.name !== pkg.name || !isOfslNpmPackageName(metadata.name)) throw new Error(`SDK pack 发布身份不一致：${pkg.name}`);
    const archiveName = npmArtifactFileName(metadata.name, metadata.version);
    const environment = { ...resolveNpmPackEnvironment(options.environment ?? process.env), NPM_CONFIG_CACHE: resolve(staging, 'npm-cache') };
    runShell(`npm pack --offline --pack-destination "${staging}"`, pkg.dir, { environment });
    const stagedArchive = resolve(staging, archiveName);
    const archives = readdirSync(staging).filter((name) => name.endsWith('.tgz'));
    if (archives.length !== 1 || archives[0] !== archiveName) throw new Error(`npm pack 未产出唯一预期归档：${archiveName}`);
    return publishSdkArchive(stagedArchive, resolve(outputArtifactsDir, archiveName), { artifactRoot: outputArtifactsDir, stagingRoot: staging, ...options });
  } finally {
    assertOwnedPath({ baseRoot: stagingRoot, target: staging, label: 'SDK pack 独占暂存清理' });
    rmSync(staging, { recursive: true });
  }
}

export function publishSdkArchive(stagedPath, targetPath, { artifactRoot, stagingRoot, linkFile = linkSync } = {}) {
  const source = resolve(stagedPath);
  const target = resolve(targetPath);
  assertOwnedPath({ baseRoot: stagingRoot, target: source, label: 'SDK 暂存归档' });
  assertOwnedPath({ baseRoot: artifactRoot, target, label: 'SDK 不可变归档' });
  if (!lstatSync(source).isFile() || !basename(target).endsWith('.tgz')) throw new Error(`SDK pack 必须发布普通 tgz：${source}`);
  const compareExisting = () => {
    assertOwnedPath({ baseRoot: artifactRoot, target, label: 'SDK 已有归档' });
    if (!lstatSync(target).isFile()) throw new Error(`SDK 已有归档不是普通文件：${target}`);
    if (!readFileSync(source).equals(readFileSync(target))) throw new Error(`拒绝覆盖同 name@version 字节不同的 SDK 归档：${target}`);
    return target;
  };
  if (existsSync(target)) return compareExisting();
  try {
    linkFile(source, target);
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    return compareExisting();
  }
  unlinkSync(source);
  return target;
}

if (process.argv[1]?.endsWith('pack.mjs')) {
  await main();
}
