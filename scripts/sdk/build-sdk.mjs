#!/usr/bin/env node
// SDK TS 编译步：对各 SDK 包就地跑 tsc（按包内 tsconfig.json），把生成的 .ts 编译为 .js + .d.ts。
// 单一职责：只负责调用 tsc 产出 JS/d.ts；不拷源、不预编译原生、不打包。
// 论证：Generator 管线本身不含 TS 编译步，active TS package 需附带派生 .js + .d.ts 供 Node.js 运行时加载。
import { cpSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { isOfslNpmPackageName } from '../lib/ofsl-package-identity.mjs';
import { findOfslPackage, loadOfslPackagePlan, ofslNpmDependencies, projectOfslPackageManifest } from '../lib/ofsl-package-plan-loader.mjs';
import { parseModuleFilter, parseOutputLayout, parseReleaseVersion, repoRoot, tsPackage, runtimePackage } from './sdk-packages.mjs';
import { listActiveModuleNames, listModuleNames, loadModulesRegistry } from '../generator/load-sdk-targets.mjs';
import { validateV2TsSdkRuntimeArtifacts } from '../generator/lib/tsSdkRuntimeArtifacts.mjs';
import { buildV2PublicTypeBindings } from '../generator/lib/v2-public-type-bindings.mjs';
import { assertTypeScriptSdkPaths } from './typeScriptSdkPaths.mjs';
import { assertOfslBuildPlatformSelection } from '../lib/ofslBuildPlatforms.mjs';
import { assertCandidateWritable, ensureOrdinaryCandidateOwner } from '../build/candidate-dirty-state.mjs';
import { createTypeScriptCompilationBatch } from './typeScriptCompiler.mjs';

import {
  assertAbsolutePath,
  compileTypeScriptProject,
  createPreferredTypeScriptEnvironment,
  isPathInside,
  loadManagedTypeScript,
  samePath,
} from './build-sdk-toolchain.mjs';

export {
  CHECKOUT_LOCAL_TYPESCRIPT_SOURCE,
  SAME_REPOSITORY_SHARED_TYPESCRIPT_SOURCE,
  EXTERNAL_MANAGED_TOOL_SOURCE,
  PROJECT_DEPENDENCY_TYPESCRIPT_SOURCE,
  PNPM_WORKSPACE_TYPESCRIPT_SOURCE,
  DEPENDENCY_FIRST_TYPESCRIPT_SELECTION,
  FORMAL_GLOBAL_THEN_SOURCE_TEMP_TYPESCRIPT_SELECTION,
  MANAGED_TOOLS_ROOT_ENV_KEY,
  SOURCE_REPO_ROOT_ENV_KEY,
  TYPESCRIPT_SOURCE_ENV_KEY,
  GLOBAL_TYPESCRIPT_SOURCE,
  SOURCE_TEMP_TYPESCRIPT_SOURCE,
  TYPESCRIPT_EXTERNAL_ENV_KEYS,
  inspectTypeScriptTree,
  calculateTypeScriptTreeSha256,
  resolveTypeScriptToolchain,
  createPreferredTypeScriptEnvironment,
  resolveGlobalTypeScriptRoots,
  createManagedTypeScriptEnvironment,
  resolveLocalTypeScriptCompiler,
  resolveLocalTypeScriptRoot,
  resolvePnpmWorkspaceTypeScriptRoot,
  loadManagedTypeScript,
  compileTypeScriptProject,
} from './build-sdk-toolchain.mjs';

export { createTypeScriptCompilationBatch };



if (process.argv[1]?.endsWith('build-sdk.mjs')) {
  main();
}

function main() {
  const args = process.argv.slice(2);
  assertSupportedBuildArgs(args);
  const failures = [];
  const moduleNames = resolveSdkBuildModuleNames(args, failures);
  if (failures.length > 0) throw new Error(failures.join('；'));
  const layout = parseOutputLayout(args, { defaultOutputTarget: 'web' });
  const packagePlan = loadOfslPackagePlan({ config: layout.config });
  assertOfslBuildPlatformSelection(layout, { requiredTargets: ['web'] });
  const requestedVersion = parseReleaseVersion(args);
  if (requestedVersion && requestedVersion !== layout.config.version) {
    throw new Error(`SDK build 版本 ${requestedVersion} 与 Source 配置 ${layout.config.version} 不一致`);
  }
  assertCandidateWritable(layout);
  const selection = createPreferredTypeScriptEnvironment({ environment: process.env });
  const toolchain = selection.toolchain;
  const typescriptApi = loadManagedTypeScript(toolchain.typescriptRoot);
  const compilationBatch = createTypeScriptCompilationBatch({ typescriptApi });
  const packages = moduleNames.map((moduleName) => tsPackage(moduleName, {
    rootDir: repoRoot, registryRoot: repoRoot, generatedRoot: layout.paths.generated,
  }));
  if (layout.paths.mode === 'release') for (const pkg of packages) {
    assertTypeScriptSdkPaths({ root: repoRoot, source: pkg.dir, output: pkg.dir, entry: pkg.tsEntry, sameDirectory: true,
      runtimeSource: runtimePackage.dir, runtimeOwnerRoot: repoRoot });
  }
  ensureOrdinaryCandidateOwner(layout);
  for (const pkg of packages) buildPackage(pkg, toolchain, typescriptApi, layout.paths.generated, compilationBatch, packagePlan);
  console.log(`[OFSL sdk] active TS SDK 包 tsc 编译完成（.js + .d.ts 已就地产出）；typescriptSource=${toolchain.source} version=${toolchain.version ?? 'checkout-local'} hash=${toolchain.treeSha256 ?? 'not-recorded'} root=${toolchain.root ?? 'checkout'}`);
}

function assertSupportedBuildArgs(args) {
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === '--all-modules' || arg.startsWith('--module=') || arg.startsWith('--modules=')) continue;
    if (arg === '--module' || arg === '--modules') {
      index += 1;
      continue;
    }
    if (['--output-root', '--mode', '--candidate-id', '--output-target', '--release-version'].includes(arg)) {
      index += 1;
      continue;
    }
    if (['--output-root=', '--mode=', '--candidate-id=', '--output-target=', '--release-version='].some((prefix) => arg.startsWith(prefix))) continue;
    if (arg.startsWith('--')) throw new Error(`不支持的 SDK build 参数：${arg}`);
  }
}

export function resolveSdkBuildModuleNames(args = process.argv.slice(2), failures = []) {
  const hasAllModules = args.includes('--all-modules');
  const hasSingleModule = args.some((arg) => arg === '--module' || arg.startsWith('--module='));
  const modulesArgIndex = args.findIndex((arg) => arg === '--modules' || arg.startsWith('--modules='));
  const hasMultipleModules = modulesArgIndex !== -1;
  if ((hasAllModules ? 1 : 0) + (hasSingleModule ? 1 : 0) + (hasMultipleModules ? 1 : 0) > 1) {
    throw new Error('--module、--modules 与 --all-modules 不能同时使用');
  }
  if (hasAllModules) return listModuleNames();
  const registry = loadModulesRegistry();
  const compositions = registry.sdkCompositions ?? {};
  const modules = registry.modules ?? {};
  if (hasMultipleModules) {
    const arg = args[modulesArgIndex];
    const raw = arg === '--modules' ? args[modulesArgIndex + 1] : arg.slice('--modules='.length);
    if (!raw || raw.startsWith('--')) throw new Error('--modules 需要逗号分隔的模块名');
    if (args.some((entry, idx) => idx !== modulesArgIndex && (entry === '--modules' || entry.startsWith('--modules=')))) {
      throw new Error('--modules 只能指定一次');
    }
    const items = raw.split(',').filter(Boolean);
    if (items.length === 0) throw new Error('--modules 需要至少一个模块名');
    // 单进程批量模式支持逗号分隔模块或组合，并保留单一 TypeScript 标准库 AST 复用批次。
    const resolved = [];
    for (const item of items) {
      if (compositions[item]) resolved.push(...compositions[item].contractUnits);
      else if (modules[item]) resolved.push(item);
      else throw new Error(`unknown module for SDK packaging: ${item}`);
    }
    return [...new Set(resolved)];
  }
  const known = new Set([...Object.keys(modules), ...Object.keys(compositions)]);
  const hasExplicitSelection = hasSingleModule || args.some((arg) => known.has(arg));
  return hasExplicitSelection ? parseModuleFilter(args) : listActiveModuleNames(failures);
}

function buildPackage(pkg, toolchain, typescriptApi, generatedRoot = resolve(repoRoot, 'dist'), compilationBatch = null, packagePlan = null) {
  console.log(`[OFSL sdk] 编译 ${pkg.name} …`);
  compileTypeScriptSdkPackage({
    sourceRoot: pkg.dir,
    outputRoot: pkg.dir,
    entryTsFile: pkg.tsEntry,
    generatedRoot,
    toolchain,
    typescriptApi,
    compilationBatch,
    packagePlan,
    packageId: pkg.moduleName === 'foundation' ? 'composition:ofstd' : `unit:${pkg.moduleName}`,
  });
}

/**
 * 在受控目录内执行唯一 TypeScript SDK 派生链。
 *
 * 同根调用用于正式 `build:sdk`；不同根调用只允许把受管 TS 源暂存到
 * `temp/**` 内的新目录或空目录，供隔离场景复用相同 tsc 与 v2 owner 校验。
 */
export function compileTypeScriptSdkPackage({
  sourceRoot,
  outputRoot = sourceRoot,
  entryTsFile = null,
  root = repoRoot,
  generatedRoot = parseOutputLayout([], { rootDir: root }).paths.generated,
  toolchain = null,
  typescriptApi = null,
  compilationBatch = null,
  packagePlan = null,
  packageId = null,
} = {}) {
  if (packagePlan) findOfslPackage(packagePlan, 'support:runtime');
  assertSdkCompileRoot(root, sourceRoot, 'TypeScript SDK source root');
  assertSdkCompileRoot(root, outputRoot, 'TypeScript SDK output root');
  const sourceDirectory = resolve(sourceRoot);
  const outputDirectory = resolve(outputRoot);
  const sameDirectory = samePath(sourceDirectory, outputDirectory);
  if (!sameDirectory) {
    assertSdkTemporaryOutputRoot(root, outputDirectory);
    if (isPathInside(sourceDirectory, outputDirectory) || isPathInside(outputDirectory, sourceDirectory)) {
      throw new Error(`隔离 TypeScript SDK source/output root 不得嵌套：source=${sourceDirectory} output=${outputDirectory}`);
    }
  }
  const selectedEntry = entryTsFile ?? readSdkPackageEntry(sourceDirectory);
  assertTypeScriptSdkPaths({
    root: resolve(root), source: sourceDirectory, output: outputDirectory, entry: selectedEntry, sameDirectory,
    runtimeSource: runtimePackage.dir, runtimeOwnerRoot: repoRoot,
  });
  if (!sameDirectory) stageTypeScriptSdkSource(sourceDirectory, outputDirectory);
  const tsconfig = resolve(outputDirectory, 'tsconfig.json');
  removeCompiledEntry(outputDirectory, selectedEntry);
  stageRuntimeForTypeScriptCompile(outputDirectory);

  const selectedToolchain = toolchain
    ?? createPreferredTypeScriptEnvironment({ root, environment: process.env }).toolchain;
  const selectedTypeScriptApi = typescriptApi ?? loadManagedTypeScript(selectedToolchain.typescriptRoot);
  const compilerOptions = resolveTypeScriptSdkCompilerOptions({ root, sourceRoot: sourceDirectory, generatedRoot });
  synchronizeTypeScriptSdkPackageDependencies({ directory: outputDirectory, compilerOptions, packagePlan,
    packageId: packageId ?? (compilerOptions ? `unit:${basename(sourceDirectory)}` : null) });
  compileTypeScriptProject({
    tsconfigPath: tsconfig,
    typescriptRoot: selectedToolchain.typescriptRoot,
    typescriptApi: selectedTypeScriptApi,
    compilerOptions,
    compilationBatch,
  });
  const failures = [];
  const artifactPlan = validateV2TsSdkRuntimeArtifacts(outputDirectory, failures);
  if (failures.length > 0) throw new Error(failures.join('；'));
  return {
    sourceRoot: sourceDirectory,
    outputRoot: outputDirectory,
    artifactPlan,
  };
}

export function resolveTypeScriptSdkCompilerOptions({
  root = repoRoot,
  sourceRoot,
  generatedRoot = parseOutputLayout([], { rootDir: root }).paths.generated,
} = {}) {
  const moduleName = basename(resolve(sourceRoot));
  const registry = loadModulesRegistry();
  if (!registry.modules?.[moduleName]) return undefined;

  const failures = [];
  const bindings = buildV2PublicTypeBindings(registry, moduleName, failures).familyValueBindings;
  if (failures.length > 0) throw new Error(failures.join('；'));

  const paths = {};
  for (const binding of bindings) {
    if (!binding.tsModuleSpecifier || paths[binding.tsModuleSpecifier]) continue;
    const owner = registry.modules?.[binding.ownerUnit];
    if (!owner?.sdkSurface) {
      throw new Error(`familyValueBindings.${binding.wireType}: owner unit ${binding.ownerUnit} missing sdkSurface`);
    }
    const ownerEntry = resolve(generatedRoot, 'ts', binding.ownerUnit, `${owner.sdkSurface}.ts`);
    if (!existsSync(ownerEntry)) {
      throw new Error(`familyValueBindings.${binding.wireType}: missing owner TypeScript entry ${ownerEntry}`);
    }
    paths[binding.tsModuleSpecifier] = [ownerEntry.replaceAll('\\', '/')];
  }
  return Object.keys(paths).length > 0 ? { paths } : undefined;
}

export function synchronizeTypeScriptSdkPackageDependencies({ directory, compilerOptions, packagePlan, packageId } = {}) {
  const packageSpecifiers = Object.keys(compilerOptions?.paths ?? {})
    .filter(isOfslNpmPackageName);
  if (packageSpecifiers.length === 0 && !packagePlan && !packageId) return [];

  const packagePath = resolve(directory, 'package.json');
  const plan = packagePlan ?? loadOfslPackagePlan();
  const original = JSON.parse(readFileSync(packagePath, 'utf8'));
  const packageJson = projectOfslPackageManifest(original, plan, { packageId });
  if (typeof packageJson.version !== 'string' || packageJson.version.length === 0) {
    throw new Error(`TypeScript SDK package 缺少 version：${packagePath}`);
  }
  if (!packageJson.dependencies || typeof packageJson.dependencies !== 'object' || Array.isArray(packageJson.dependencies)) {
    packageJson.dependencies = {};
  }
  const dependencies = packageSpecifiers
    .filter((specifier) => specifier !== packageJson.name)
    .sort();
  const descriptor = findOfslPackage(plan, packageId ?? packageJson.name);
  const plannedDependencies = ofslNpmDependencies(plan, descriptor);
  for (const specifier of dependencies) {
    if (!Object.hasOwn(plannedDependencies, specifier)) throw new Error(`实际 TypeScript import 不在包计划依赖中：${packageJson.name} → ${specifier}`);
    packageJson.dependencies[specifier] = plannedDependencies[specifier];
  }
  if (JSON.stringify(original) !== JSON.stringify(packageJson)) writeFileSync(packagePath, `${JSON.stringify(packageJson, null, 2)}\n`, 'utf8');
  return dependencies;
}

function assertSdkCompileRoot(root, candidate, label) {
  assertAbsolutePath(candidate, label);
  const checkoutRoot = resolve(root);
  const path = resolve(candidate);
  if (!isPathInside(checkoutRoot, path)) {
    throw new Error(`${label} 必须位于当前 checkout：${path}`);
  }
}

function assertSdkTemporaryOutputRoot(root, outputRoot) {
  const tempRoot = resolve(root, 'temp');
  if (!isPathInside(tempRoot, outputRoot)) {
    throw new Error(`隔离 TypeScript SDK output root 必须位于 repo/temp：${outputRoot}`);
  }
}

function stageTypeScriptSdkSource(sourceRoot, outputRoot) {
  const sourceNodeModules = resolve(sourceRoot, 'node_modules');
  cpSync(sourceRoot, outputRoot, {
    recursive: true,
    filter: (path) => {
      const current = resolve(path);
      if (samePath(current, sourceNodeModules) || isPathInside(sourceNodeModules, current)) return false;
      const relativePath = relative(sourceRoot, current).replaceAll('\\', '/');
      return !/\.(?:js|d\.ts)(?:\.map)?$/u.test(relativePath);
    },
  });
}

function readSdkPackageEntry(directory) {
  const packagePath = resolve(directory, 'package.json');
  let packageJson;
  try {
    packageJson = JSON.parse(readFileSync(packagePath, 'utf8'));
  } catch (error) {
    throw new Error(`无法读取 TypeScript SDK package.json：${packagePath}：${error.message}`);
  }
  const entry = packageJson?.exports?.['.']?.['openfsn-src'];
  if (typeof entry !== 'string' || !entry.startsWith('./') || !entry.endsWith('.ts')) {
    throw new Error(`TypeScript SDK package 缺少受管入口：${packagePath}`);
  }
  return entry.slice(2);
}

function removeCompiledEntry(directory, entryTsFile) {
  const source = entryTsFile;
  if (!source?.endsWith('.ts')) return;
  const entryBase = source.slice(0, -'.ts'.length);
  const variants = new Set([entryBase, entryBase.toLowerCase()]);
  for (const base of variants) {
    rmSync(resolve(directory, `${base}.js`), { force: true });
    rmSync(resolve(directory, `${base}.d.ts`), { force: true });
  }
}

function stageRuntimeForTypeScriptCompile(directory) {
  const runtimeDest = resolve(directory, 'node_modules', '@openfsn', 'ofsl-runtime');
  const runtimeNodeModules = resolve(runtimePackage.dir, 'node_modules');
  rmSync(runtimeDest, { recursive: true, force: true });
  cpSync(runtimePackage.dir, runtimeDest, {
    recursive: true,
    filter: (source) => source !== runtimeNodeModules && !source.startsWith(`${runtimeNodeModules}${sep}`),
  });
}
