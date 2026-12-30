#!/usr/bin/env node
// @aiep ofsl-tooling-main-pipeline-implementation-hardening-plan#feature/ci-sdk-side-effect-free
// @aiep ofsl-tooling-main-pipeline-implementation-hardening-plan#ci-sdk-side-effect-free
// SDK 打包流水线的共享描述：从 modules.json + sdk-targets 推导各模块 pack 清单与目录镜像规则。
// 单一职责：只承载「打包哪些包 / 往包里拷哪些源 / 怎么跑外部命令」三类描述与工具，不实现具体构建步骤。
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  findTargetById,
  listModuleNames,
  loadModulesRegistry,
  loadSdkTargetsRegistry,
  resolveModuleSdkSurface,
  resolveModuleSdkTargetIds,
} from '../generator/load-sdk-targets.mjs';
import { assertReleaseVersion } from '../release/lib/release-utils.mjs';
import { validateMaterializationRoots } from '../fs/materialization-roots.mjs';
import { projectOfslPackageManifest } from '../lib/ofsl-package-plan-loader.mjs';
import { isOfslNpmPackageName } from '../lib/ofsl-package-identity.mjs';
import {
  resolveOfslOutputLayout,
  resolveOfslOutputLayoutBinding,
} from '../lib/ofsl-output-layout.mjs';

export const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const artifactsDir = artifactsDirectoryForRoot(repoRoot);
export function artifactsDirectoryForRoot(outputBaseRoot = repoRoot, options = {}) {
  return resolveOfslOutputLayout({
    sourceRoot: options.sourceRoot ?? repoRoot,
    outputBaseRoot,
    mode: options.mode,
    candidateId: options.candidateId,
    outputTarget: options.outputTarget,
  }).paths.packages;
}

export function parseOutputLayout(args = process.argv.slice(2), { rootDir = repoRoot, defaultOutputTarget } = {}) {
  const layout = resolveOfslOutputLayoutBinding({
    sourceRoot: rootDir,
    args,
    environment: process.env,
    defaultOutputTarget,
  });
  validateMaterializationRoots(layout.paths.outputBaseRoot, rootDir);
  return layout;
}
export const runtimePackage = {
  name: '@openfsn/ofsl-runtime',
  dir: resolve(repoRoot, 'packages', 'ofsl-runtime'),
};
export const consumerKitPackage = {
  name: '@openfsn/ofsl-consumer-kit',
  dir: resolve(repoRoot, 'packages', 'ofsl-consumer-kit'),
};

export function resolveProjectNpmCacheEnvironment(environment = process.env, rootDir = repoRoot) {
  const scopedEnvironment = Object.fromEntries(
    Object.entries(environment).filter(([name]) => name.toUpperCase() !== 'NPM_CONFIG_CACHE'),
  );
  return {
    ...scopedEnvironment,
    NPM_CONFIG_CACHE: resolve(rootDir, 'temp', 'npm-cache'),
  };
}

/** @deprecated 使用 listModuleNames()；保留别名避免旧脚本 import 断裂 */
export const sdkModules = listModuleNames();

export function parseModuleFilter(args = process.argv.slice(2), { rootDir = repoRoot } = {}) {
  const modules = listModuleNames({ rootDir });
  const compositions = loadModulesRegistry({ rootDir }).sdkCompositions ?? {};
  const compositionNames = Object.keys(compositions);
  const index = args.findIndex((arg) => arg === '--module' || arg.startsWith('--module='));
  if (index === -1) {
    const positional = args.find((arg) => modules.includes(arg) || compositionNames.includes(arg));
    if (positional) {
      return compositions[positional]?.contractUnits ?? [positional];
    }
    return modules;
  }
  const raw = args[index] === '--module'
    ? args[index + 1]
    : args[index].slice('--module='.length);
  if (!raw || raw.startsWith('--')) {
    throw new Error('missing module name after --module');
  }
  if (compositions[raw]) {
    return [...compositions[raw].contractUnits];
  }
  if (!modules.includes(raw)) {
    throw new Error(`unknown module for SDK packaging: ${raw}`);
  }
  return [raw];
}

export function requestedSdkComposition(args = process.argv.slice(2), { rootDir = repoRoot } = {}) {
  const compositions = loadModulesRegistry({ rootDir }).sdkCompositions ?? {};
  const index = args.findIndex((arg) => arg === '--module' || arg.startsWith('--module='));
  const raw = index === -1
    ? args.find((arg) => Object.hasOwn(compositions, arg))
    : args[index] === '--module' ? args[index + 1] : args[index].slice('--module='.length);
  return raw && Object.hasOwn(compositions, raw) ? raw : null;
}

export function parseReleaseVersion(args = process.argv.slice(2)) {
  const index = args.findIndex((arg) => arg === '--release-version' || arg.startsWith('--release-version='));
  if (index === -1) {
    return null;
  }
  const value = args[index] === '--release-version'
    ? args[index + 1]
    : args[index].slice('--release-version='.length);
  if (!value || value.startsWith('--')) {
    throw new Error('--release-version 需要有效的 semver');
  }
  return assertReleaseVersion(value);
}

export function parseOutputRoot(args = process.argv.slice(2), { rootDir = repoRoot } = {}) {
  const indexes = args.flatMap((arg, index) => arg === '--output-root' || arg.startsWith('--output-root=') ? [index] : []);
  if (indexes.length > 1) throw new Error('--output-root 只能指定一次');
  if (indexes.length === 0) return resolve(rootDir);
  const index = indexes[0];
  const value = args[index] === '--output-root' ? args[index + 1] : args[index].slice('--output-root='.length);
  if (!value || value.startsWith('--')) throw new Error('--output-root 需要目录路径');
  const outputRoot = resolve(rootDir, value);
  validateMaterializationRoots(outputRoot, rootDir);
  return outputRoot;
}

export function parseArtifactRoot(args = process.argv.slice(2), { rootDir = repoRoot } = {}) {
  const indexes = args.flatMap((arg, index) => arg === '--artifact-root' || arg.startsWith('--artifact-root=') ? [index] : []);
  if (indexes.length > 1) throw new Error('--artifact-root 只能指定一次');
  if (indexes.length === 0) return parseOutputLayout(args, { rootDir }).paths.packages;
  const index = indexes[0];
  const value = args[index] === '--artifact-root' ? args[index + 1] : args[index].slice('--artifact-root='.length);
  if (!value || value.startsWith('--')) throw new Error('--artifact-root 需要目录路径');
  const artifactRoot = resolve(rootDir, value);
  validateMaterializationRoots(artifactRoot, rootDir);
  return artifactRoot;
}

function readSingleOption(args, option) {
  const indexes = args.flatMap((arg, index) => arg === option || arg.startsWith(`${option}=`) ? [index] : []);
  if (indexes.length > 1) throw new Error(`${option} 只能指定一次`);
  if (indexes.length === 0) return null;
  const index = indexes[0];
  const value = args[index] === option ? args[index + 1] : args[index].slice(`${option}=`.length);
  if (!value || value.startsWith('--')) throw new Error(`${option} 需要值`);
  return value;
}

const packageJsonRestoreRetryDelaysMs = [50, 100, 200, 400, 800, 1000, 1000, 1000, 1000];
const packageJsonRestoreWaitSignal = new Int32Array(new SharedArrayBuffer(4));
let packageJsonTemporaryFileSequence = 0;

function normalizePackageJsonTransactionOptions(options = {}) {
  if (options === null || typeof options !== 'object') {
    throw new TypeError('package.json 临时事务选项必须是对象');
  }
  const writeFile = options.writeFile ?? writeFileSync;
  const renameFile = options.renameFile ?? renameSync;
  const removeFile = options.removeFile ?? rmSync;
  const sleep = options.sleep ?? waitForPackageJsonRestoreRetry;
  if (typeof writeFile !== 'function' || typeof renameFile !== 'function' || typeof removeFile !== 'function' || typeof sleep !== 'function') {
    throw new TypeError('package.json 临时事务需要 writeFile、renameFile、removeFile 与 sleep 函数');
  }
  return { writeFile, renameFile, removeFile, sleep };
}

function waitForPackageJsonRestoreRetry(milliseconds) {
  // 保持同步，避免改变既有同步 pack 临时事务的调用契约。
  Atomics.wait(packageJsonRestoreWaitSignal, 0, 0, milliseconds);
}

function isTransientPackageJsonRestoreError(error) {
  return ['EBUSY', 'EPERM', 'UNKNOWN'].includes(error?.code);
}

function formatPackageJsonRestoreAttemptError(error) {
  const code = typeof error?.code === 'string' ? `${error.code}: ` : '';
  return `${code}${error?.message ?? String(error)}`;
}

function nextTemporaryPackageJsonPath(packageJsonPath) {
  const suffix = `${process.pid}-${packageJsonTemporaryFileSequence++}`;
  return `${packageJsonPath}.ofsl-txn-${suffix}.tmp`;
}

function removeTemporaryPackageJsonFile(temporaryPath, transactionOptions) {
  const attempts = [];
  for (let attempt = 0; attempt <= packageJsonRestoreRetryDelaysMs.length; attempt += 1) {
    try {
      transactionOptions.removeFile(temporaryPath, { force: true });
      return;
    } catch (error) {
      if (error?.code === 'ENOENT') return;
      attempts.push(error);
      if (!isTransientPackageJsonRestoreError(error) || attempt === packageJsonRestoreRetryDelaysMs.length) break;
      transactionOptions.sleep(packageJsonRestoreRetryDelaysMs[attempt]);
    }
  }
  throw new Error(
    `package.json 临时文件清理失败：${temporaryPath}（${attempts.length} 次尝试：${attempts.map(formatPackageJsonRestoreAttemptError).join(' | ')}）`,
  );
}

function replacePackageJsonAtomically(packageJsonPath, text, transactionOptions) {
  const temporaryPath = nextTemporaryPackageJsonPath(packageJsonPath);
  let replacementFailure = null;
  try {
    transactionOptions.writeFile(temporaryPath, text, 'utf8');
    transactionOptions.renameFile(temporaryPath, packageJsonPath);
  } catch (error) {
    replacementFailure = error;
  }
  try {
    removeTemporaryPackageJsonFile(temporaryPath, transactionOptions);
  } catch (cleanupFailure) {
    if (replacementFailure) {
      const combinedFailure = new AggregateError(
        [replacementFailure, cleanupFailure],
        `package.json 原子替换与临时文件清理同时失败：${packageJsonPath}`,
      );
      combinedFailure.code = replacementFailure.code ?? cleanupFailure.code;
      throw combinedFailure;
    }
    throw cleanupFailure;
  }
  if (replacementFailure) throw replacementFailure;
}

function replacePackageJsonWithRetry(packageJsonPath, text, transactionOptions, phase) {
  const attempts = [];
  for (let attempt = 0; attempt <= packageJsonRestoreRetryDelaysMs.length; attempt += 1) {
    try {
      replacePackageJsonAtomically(packageJsonPath, text, transactionOptions);
      return;
    } catch (error) {
      attempts.push(error);
      if (!isTransientPackageJsonRestoreError(error) || attempt === packageJsonRestoreRetryDelaysMs.length) break;
      transactionOptions.sleep(packageJsonRestoreRetryDelaysMs[attempt]);
    }
  }
  throw new Error(
    `package.json ${phase}失败：${packageJsonPath}（${attempts.length} 次尝试：${attempts.map(formatPackageJsonRestoreAttemptError).join(' | ')}）`,
  );
}

export function restoreTemporaryPackageJsonSnapshots(snapshots, options = {}) {
  const transactionOptions = normalizePackageJsonTransactionOptions(options);
  const failures = [];
  for (const snapshot of snapshots) {
    try {
      replacePackageJsonWithRetry(snapshot.path, snapshot.text, transactionOptions, '恢复');
    } catch (error) {
      failures.push(error);
    }
  }
  if (failures.length > 0) {
    throw new AggregateError(
      failures,
      `SDK 临时 package.json 恢复失败：${failures.length} 个文件可能仍受污染`,
    );
  }
}

function runTemporaryPackageJsonTransaction(snapshots, callback, apply, options = {}) {
  const transactionOptions = normalizePackageJsonTransactionOptions(options);
  let result;
  let operationFailure = null;
  try {
    apply((packageJsonPath, text) => replacePackageJsonWithRetry(packageJsonPath, text, transactionOptions, '临时写入'));
    result = callback();
  } catch (error) {
    operationFailure = error;
  }

  let restoreFailure = null;
  try {
    restoreTemporaryPackageJsonSnapshots(snapshots, transactionOptions);
  } catch (error) {
    restoreFailure = error;
  }
  if (operationFailure && restoreFailure) {
    throw new AggregateError(
      [operationFailure, restoreFailure],
      'SDK 临时 package.json 事务失败，且恢复未完成；工作树可能仍受污染',
    );
  }
  if (restoreFailure) throw restoreFailure;
  if (operationFailure) throw operationFailure;
  return result;
}

export function withTemporaryPackageVersions(packages, packagePlan, callback, options = {}) {
  if (!packagePlan) {
    return callback();
  }
  const plan = packagePlan;
  const replacements = [];
  const snapshots = [];
  const seen = new Set();
  for (const pkg of packages) {
    const packageJsonPath = resolve(pkg.dir, 'package.json');
    if (seen.has(packageJsonPath) || !existsSync(packageJsonPath)) {
      continue;
    }
    seen.add(packageJsonPath);
    const text = readFileSync(packageJsonPath, 'utf8');
    const manifest = projectOfslPackageManifest(JSON.parse(text), plan, { packageId: pkg.packageId ?? pkg.name });
    snapshots.push({ path: packageJsonPath, text });
    replacements.push({ path: packageJsonPath, manifest });
  }

  return runTemporaryPackageJsonTransaction(snapshots, callback, (writeFile) => {
    for (const replacement of replacements) {
      writeFile(replacement.path, `${JSON.stringify(replacement.manifest, null, 2)}\n`, 'utf8');
    }
  }, options);
}

export function withTemporaryCanonicalNpmPackageNames(packages, callback, options = {}) {
  if (typeof callback !== 'function') throw new TypeError('package identity callback 必须是函数');
  const snapshots = [];
  const seen = new Set();
  for (const pkg of packages) {
    if (!isOfslNpmPackageName(pkg?.name)) continue;
    const packageJsonPath = resolve(pkg.dir, 'package.json');
    if (seen.has(packageJsonPath) || !existsSync(packageJsonPath)) continue;
    seen.add(packageJsonPath);
    const text = readFileSync(packageJsonPath, 'utf8');
    const packageJson = JSON.parse(text);
    if (packageJson.name === pkg.name) continue;
    snapshots.push({ path: packageJsonPath, text, packageJson, name: pkg.name });
  }

  return runTemporaryPackageJsonTransaction(snapshots, callback, (writeFile) => {
    for (const snapshot of snapshots) {
      snapshot.packageJson.name = snapshot.name;
      writeFile(snapshot.path, `${JSON.stringify(snapshot.packageJson, null, 2)}\n`, 'utf8');
    }
  }, options);
}

export function generatedCAbiGlueCopies(moduleName, rootDir = repoRoot) {
  const generatedDirectory = resolve(rootDir, 'dist', 'cpp', moduleName);
  const mainName = `${moduleName}_c_api.cpp`;
  const partPattern = new RegExp(`^${moduleName}_c_api\\.part-\\d{3}\\.cpp$`);
  const partNames = existsSync(generatedDirectory)
    ? readdirSync(generatedDirectory).filter((name) => partPattern.test(name)).sort()
    : [];
  return [mainName, ...partNames].map((name) => ({
    from: `dist/cpp/${moduleName}/${name}`,
    to: `cpp/gen/${moduleName}/${name}`,
  }));
}

export function tsPackage(moduleName, options = {}) {
  const sdkSurface = resolveModuleSdkSurface(moduleName, [], options);
  const rootDir = options.rootDir ?? repoRoot;
  const registryRoot = options.registryRoot ?? rootDir;
  const generatedRoot = options.generatedRoot ?? resolveOfslOutputLayout({
    sourceRoot: options.sourceRoot ?? repoRoot,
    outputBaseRoot: options.outputBaseRoot ?? rootDir,
    mode: options.mode,
    candidateId: options.candidateId,
  }).paths.generated;
  const registry = loadModulesRegistry({ rootDir: registryRoot });
  const singleUnitComposition = Object.values(registry.sdkCompositions ?? {}).find((composition) =>
    Array.isArray(composition.contractUnits)
    && composition.contractUnits.length === 1
    && composition.contractUnits[0] === moduleName);
  const canonicalPackageName = singleUnitComposition?.identity?.packageName
    ?? singleUnitComposition?.packageName;
  const binaryUnit = typeof registry?.modules?.[moduleName]?.binaryUnit === 'string' && registry.modules[moduleName].binaryUnit
    ? registry.modules[moduleName].binaryUnit
    : moduleName;
  return {
    kind: 'npm',
    moduleName,
    name: moduleName === 'foundation'
      ? '@openfsn/ofstd'
      : canonicalPackageName ?? `@openfsn/ofsl-${moduleName}`,
    dir: resolve(generatedRoot, 'ts', moduleName),
    tsEntry: `${sdkSurface}.ts`,
    installDeps: false,
    copies: [
      { from: `dist/wasm/${binaryUnit}/${binaryUnit}.wasm`, to: `${binaryUnit}.wasm` },
      { from: `dist/wasm/${binaryUnit}/${binaryUnit}.js`, to: `${binaryUnit}.wasm.js` },
    ],
  };
}

export function sdkCompositionTsPackage(compositionName, options = {}) {
  const rootDir = options.rootDir ?? repoRoot;
  const registryRoot = options.registryRoot ?? rootDir;
  const generatedRoot = options.generatedRoot ?? resolveOfslOutputLayout({
    sourceRoot: options.sourceRoot ?? repoRoot,
    outputBaseRoot: options.outputBaseRoot ?? rootDir,
    mode: options.mode,
    candidateId: options.candidateId,
  }).paths.generated;
  const registry = loadModulesRegistry({ rootDir: registryRoot });
  const composition = registry.sdkCompositions?.[compositionName];
  const packageName = composition?.identity?.packageName ?? composition?.packageName;
  if (!composition || !Array.isArray(composition.contractUnits) || composition.contractUnits.length === 0) {
    throw new Error(`unknown SDK composition package: ${compositionName}`);
  }
  if (typeof packageName !== 'string' || !/^@openfsn\/[a-z0-9-]+$/u.test(packageName)) {
    throw new Error(`SDK composition ${compositionName} missing canonical packageName`);
  }
  return {
    kind: 'npm',
    moduleName: compositionName,
    name: packageName,
    dir: resolve(generatedRoot, 'ts', compositionName),
    tsEntry: `${composition.sdkSurface}.js`,
    installDeps: false,
    compositionName,
    contractUnits: [...composition.contractUnits],
  };
}

export function npmArtifactFileName(packageName, version) {
  if (!isOfslNpmPackageName(packageName)) {
    throw new Error(`invalid OpenFSN npm package name: ${packageName}`);
  }
  assertReleaseVersion(version);
  return `${packageName.slice(1).replace('/', '-')}-${version}.tgz`;
}

/**
 * 按 modules.json 启用的 sdkTargets 展开 active pack 描述并去重。
 * @param {string} moduleName
 * @param {{ rootDir?: string, registryRoot?: string }} [options]
 * @returns {Array<{ kind: string, pkg: object }>}
 */
export function collectModulePackDescriptors(moduleName, options = {}) {
  const registry = loadSdkTargetsRegistry(options);
  const targetIds = resolveModuleSdkTargetIds(moduleName, [], options);
  /** @type {Array<{ kind: string, pkg: object }>} */
  const descriptors = [];
  const seen = new Set();

  for (const targetId of targetIds) {
    const target = findTargetById(registry, targetId);
    const kind = target?.pack?.kind;
    if (!kind || kind === 'none') {
      continue;
    }
    let pkg = null;
    if (kind === 'npm') {
      if (targetId === 'ts' || target.distSegment === 'ts') {
        pkg = tsPackage(moduleName, options);
      }
    }
    if (!pkg) {
      continue;
    }
    const key = `${kind}:${pkg.name}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    descriptors.push({ kind, pkg });
  }
  return descriptors;
}

export function resolvePackDescriptors({
  moduleNames,
  compositionName = null,
  rootDir = repoRoot,
  generatedRoot,
}) {
  if (compositionName && compositionName !== 'ofstd' && moduleNames.length > 1) {
    return [{
      kind: 'npm',
      pkg: sdkCompositionTsPackage(compositionName, { rootDir, registryRoot: rootDir, generatedRoot }),
    }];
  }
  return moduleNames.flatMap((moduleName) => collectModulePackDescriptors(moduleName, {
    rootDir,
    registryRoot: rootDir,
    generatedRoot,
  }));
}

export function runShell(commandLine, cwd, { environment = process.env } = {}) {
  const [rawCommand, ...rawArgs] = parseCommandLine(commandLine);
  const { command, args } = resolveCommandInvocation(rawCommand, rawArgs);
  const result = spawnSync(command, args, {
    cwd,
    env: environment,
    stdio: 'inherit',
    shell: false,
  });
  if (result.error) {
    throw new Error(`命令启动失败：${commandLine}\n${result.error.message}`);
  }
  if (result.status !== 0) {
    throw new Error(`命令失败（退出码 ${result.status}）：${commandLine}（cwd=${cwd}）`);
  }
}

export function commandExists(name) {
  if (name === 'npm') {
    return resolveNpmExecutable('npm') !== null;
  }
  if (name === 'npx') {
    return resolveNpmExecutable('npx') !== null;
  }
  const probe = process.platform === 'win32' ? 'where.exe' : 'which';
  const result = spawnSync(probe, [name], {
    encoding: 'utf8',
    shell: false,
  });
  return result.status === 0;
}

function parseCommandLine(commandLine) {
  if (typeof commandLine !== 'string' || commandLine.trim() === '') {
    throw new Error('命令不能为空');
  }

  const tokens = [];
  let current = '';
  let inQuote = '';

  for (let index = 0; index < commandLine.length; index += 1) {
    const char = commandLine[index];
    const previous = commandLine[index - 1];
    if ((char === '"' || char === "'") && previous !== '\\') {
      if (inQuote === '') {
        inQuote = char;
        continue;
      }
      if (inQuote === char) {
        inQuote = '';
        continue;
      }
    }
    if (!inQuote && /\s/.test(char)) {
      if (current !== '') {
        tokens.push(current);
        current = '';
      }
      continue;
    }
    current += char;
  }
  if (current !== '') {
    tokens.push(current);
  }
  if (inQuote !== '') {
    throw new Error(`命令包含未闭合的引号：${commandLine}`);
  }
  return tokens;
}

function resolveCommandInvocation(command, args) {
  const normalized = command.toLowerCase();
  if (normalized === 'npm') {
    const npmCli = resolveNpmCli();
    if (!npmCli) {
      throw new Error(`npm CLI 未找到，无法执行：${command}`);
    }
    if (npmCli.toLowerCase().endsWith('.js')) {
      return { command: process.execPath, args: [npmCli, ...args] };
    }
    return { command: npmCli, args };
  }
  if (normalized === 'npx') {
    const npxCli = resolveNpxCli();
    if (!npxCli) {
      throw new Error(`npx CLI 未找到，无法执行：${command}`);
    }
    if (npxCli.toLowerCase().endsWith('.js')) {
      return { command: process.execPath, args: [npxCli, ...args] };
    }
    return { command: npxCli, args };
  }
  return { command, args };
}

function resolveNpmCli() {
  return resolveNpmExecutable('npm');
}

function resolveNpxCli() {
  return resolveNpmExecutable('npx');
}

function resolveNpmExecutable(name) {
  if (name !== 'npm' && name !== 'npx') {
    return null;
  }
  const candidates = [
    process.env.npm_execpath,
    ...resolveNpmInstallCandidates(name),
    ...findExecutableCandidates(name),
  ];
  for (const candidate of candidates) {
    const resolved = resolveExecutablePath(name, candidate);
    if (resolved) {
      return resolved;
    }
  }
  return null;
}

function resolveExecutablePath(name, candidate) {
  if (!candidate || !existsSync(candidate)) {
    return null;
  }
  const normalized = candidate.replace(/\\/g, '/').toLowerCase();
  if (normalized.endsWith('.exe') || normalized.endsWith('.cmd') || normalized.endsWith('.bat')) {
    return candidate;
  }
  if (process.platform !== 'win32') {
    return candidate;
  }
  if (name === 'npm') {
    if (normalized.endsWith('npm-cli.js')) {
      return candidate;
    }
    const fromSibling = resolveSiblingCli(candidate, 'npm-cli.js');
    if (fromSibling) {
      return fromSibling;
    }
  }
  if (name === 'npx') {
    if (normalized.endsWith('npx-cli.js')) {
      return candidate;
    }
    if (normalized.endsWith('npm-cli.js')) {
      const npxFromNpmCli = candidate.replace(/npm-cli\.js$/i, 'npx-cli.js');
      if (existsSync(npxFromNpmCli)) {
        return npxFromNpmCli;
      }
    }
    const sibling = candidate.replace(/[^/\\]+$/, 'npx-cli.js');
    if (existsSync(sibling)) {
      return sibling;
    }
    const fromSibling = resolveSiblingCli(candidate, 'npx-cli.js');
    if (fromSibling) {
      return fromSibling;
    }
  }
  // 当 name 为 npm/npx 且候选是裸文件名时（例如 D:\\nodejs\\npm），尝试通过同目录 node_modules/npm/bin 映射。
  if (name === 'npm' || name === 'npx') {
    const mapped = resolveSiblingCli(candidate, `${name}-cli.js`);
    if (mapped) {
      return mapped;
    }
  }
  return null;
}

function resolveSiblingCli(candidate, cliFileName) {
  // 优先在同目录查 `node_modules/npm/bin/<cli>.js`，再回退上一级目录相同规则。
  const fromSameDir = join(dirname(candidate), 'node_modules', 'npm', 'bin', cliFileName);
  if (existsSync(fromSameDir)) {
    return fromSameDir;
  }
  const fromParentDir = join(dirname(dirname(candidate)), 'node_modules', 'npm', 'bin', cliFileName);
  if (existsSync(fromParentDir)) {
    return fromParentDir;
  }
  const directSibling = join(dirname(candidate), cliFileName);
  if (existsSync(directSibling)) {
    return directSibling;
  }
  return null;
}

function resolveNpmInstallCandidates(name) {
  const nodeDir = dirname(process.execPath);
  const candidates = [
    join(nodeDir, 'node_modules', 'npm', 'bin', `${name}-cli.js`),
    join(dirname(nodeDir), 'node_modules', 'npm', 'bin', `${name}-cli.js`),
  ];
  return candidates;
}

function findExecutableCandidates(name) {
  const probe = process.platform === 'win32' ? 'where.exe' : 'which';
  const result = spawnSync(probe, [name], {
    encoding: 'utf8',
    shell: false,
  });
  if (result.status !== 0 || !result.stdout) {
    return [];
  }
  return result.stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

export const FILESYSTEM_BINARY_UNIT = 'ofsl_filesystem';
export const FILESYSTEM_OPFS_WASM_BINARY_UNIT = 'ofsl_filesystem_opfs';

/** 判断模块集合是否包含需要交付 Browser OPFS 独立 WASM 变体的 ofsl_filesystem 二进制单元。 */
export function moduleListIncludesFilesystemOpfs(moduleNames, { rootDir = repoRoot, registry = null } = {}) {
  if (!Array.isArray(moduleNames) || moduleNames.length === 0) return false;
  const loaded = registry ?? loadModulesRegistry({ rootDir });
  return moduleNames.some((unit) => {
    const configured = loaded?.modules?.[unit]?.binaryUnit;
    return (typeof configured === 'string' && configured ? configured : unit) === FILESYSTEM_BINARY_UNIT;
  });
}

export function toPascalCase(value) {
  return value.split('_').map((part) => `${part[0].toUpperCase()}${part.slice(1)}`).join('');
}

export { listModuleNames };
