#!/usr/bin/env node
// 独立安装黑盒测试：只安装 active TypeScript/WASM 包，验证包外解析与最小公开入口。
import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { assertIndependentInstallSmokeOutput, buildIndependentInstallSmoke } from './independent-install-smoke-model.mjs';
import { npmArtifactFileName, parseArtifactRoot } from '../../scripts/sdk/sdk-packages.mjs';
import { findOfslPackage, loadOfslPackagePlan, ofslNpmDependencies } from '../../scripts/lib/ofsl-package-plan-loader.mjs';
import { readNpmPackageMetadata } from '../../scripts/release/lib/npm-package-metadata.mjs';
import {
  assertPnpmNodeModulesIsolated,
  resolvePnpmPackageManager,
  runPnpmOfflineInstall,
  validatePnpmOfflineArchiveDependencies,
} from '../framework/pnpmOfficial.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();

function main() {
  const args = process.argv.slice(2);
  const version = readArg('--version');
  const moduleName = readArg('--module') ?? 'crypto';
  const tempParent = resolve(repoRoot, 'temp');
  const artifactRoot = parseArtifactRoot(args);
  const packagePlan = loadOfslPackagePlan({ rootDir: repoRoot });
  if (!version) throw new Error('用法：node tests/build/check-independent-install.mjs --version <semver> [--module crypto|database|filesystem|logger|ofstd]');
  const artifacts = buildIndependentInstallArtifacts(moduleName, { version, artifactRoot, packagePlan });
  assertTempPath(tempParent);
  assertNoLinkedPath(tempParent);
  mkdirSync(tempParent, { recursive: true });
  assertNoLinkedPath(tempParent);
  const tempDir = resolve(tempParent, `ofsl-independent-install-${process.pid}-${Date.now()}`);
  assertTempPath(tempDir);
  mkdirSync(tempDir);
  assertNoLinkedPath(tempDir);
  try {
    writeFileSync(resolve(tempDir, 'README.md'), '# OFSL 独立安装 smoke\n本目录由 check-independent-install.mjs 创建；pnpm 仅从 sandbox 内的受管 tgz 离线安装并执行公开 SDK/WASM 语义。\n', 'utf8');
    const stagedArtifacts = stageIndependentInstallArtifacts(artifacts, tempDir, packagePlan);
    const consumerManifest = buildIndependentInstallPackageJson(stagedArtifacts, resolvePnpmPackageManager(repoRoot));
    writeFileSync(resolve(tempDir, 'package.json'), `${JSON.stringify(consumerManifest, null, 2)}\n`, 'utf8');
    assertOfflineArchiveDependencies(consumerManifest, tempDir);
    const installResult = runPnpmOfflineInstall({ targetDirectory: tempDir, startDirectory: repoRoot });
    if (installResult.error || installResult.status !== 0) {
      throw new Error([`独立安装严格 offline pnpm 命令失败：${installResult.error?.message ?? installResult.status}`, installResult.stdout, installResult.stderr].filter(Boolean).join('\n'));
    }
    assertIsolation(Object.keys(artifacts), tempDir);
    for (const name of Object.keys(artifacts)) {
      const installed = JSON.parse(readFileSync(resolve(tempDir, 'node_modules', name, 'package.json'), 'utf8'));
      assertIndependentInstallManifest(installed, packagePlan, name);
    }
    writeFileSync(resolve(tempDir, 'smoke.mjs'), buildIndependentInstallSmoke(moduleName), 'utf8');
    const smokeResult = run(process.execPath, ['smoke.mjs'], tempDir);
    assertIndependentInstallSmokeOutput(moduleName, smokeResult);
    process.stdout.write(smokeResult.stdout);
  } finally {
    if (!process.env.OFSL_KEEP_INSTALL_SMOKE) rmSync(tempDir, { recursive: true, force: true });
  }
  function readArg(name) { return readArgFrom(args, name); }
}

export function buildIndependentInstallArtifacts(name, { version, artifactRoot, packagePlan }) {
  if (version !== packagePlan?.suiteVersion) throw new Error('独立安装 smoke 套件版本与原包计划不匹配');
  if (!['crypto', 'database', 'filesystem', 'logger', 'ofstd'].includes(name)) throw new Error(`不支持的独立安装 smoke profile：${name}`);
  const profilePackage = name === 'ofstd' ? '@openfsn/ofstd' : `@openfsn/ofsl-${name}`;
  return Object.fromEntries(['@openfsn/ofsl-runtime', profilePackage].map((packageName) => {
    const descriptor = findOfslPackage(packagePlan, packageName);
    return [packageName, resolve(artifactRoot, npmArtifactFileName(descriptor.name, descriptor.version))];
  }));
}

export function assertIndependentInstallManifest(manifest, packagePlan, name) {
  const descriptor = findOfslPackage(packagePlan, name);
  assert.equal(manifest.name, descriptor.name, '安装归档/包内 name 与包计划不符');
  assert.equal(manifest.version, descriptor.version, '安装归档/包内 version 与包计划不符');
  const dependencies = Object.fromEntries(Object.entries(manifest.dependencies ?? {})
    .filter(([dependency]) => dependency.startsWith('@openfsn/ofsl-') || dependency === '@openfsn/ofstd'));
  assert.deepEqual(dependencies, ofslNpmDependencies(packagePlan, descriptor), '安装归档/包内依赖 ranges 与包计划不符');
}

export function buildIndependentInstallPackageJson(stagedArtifacts, packageManager = null) {
  const dependencies = Object.fromEntries(Object.entries(stagedArtifacts)
    .map(([name, path]) => [name, `file:./artifacts/${basename(path)}`]));
  return {
    name: 'ofsl-independent-install-consumer',
    private: true,
    type: 'module',
    ...(packageManager ? { packageManager } : {}),
    dependencies,
    pnpm: { overrides: { ...dependencies } },
  };
}

export function assertOfflineArchiveDependencies(manifest, consumerRoot) {
  return validatePnpmOfflineArchiveDependencies({ consumerRoot, manifest });
}

function stageIndependentInstallArtifacts(artifacts, tempDir, packagePlan) {
  const artifactRoot = resolve(tempDir, 'artifacts');
  mkdirSync(artifactRoot);
  const staged = {};
  for (const [name, source] of Object.entries(artifacts)) {
    if (!existsSync(source)) throw new Error(`${name} 归档缺失：${source}`);
    const sourceStat = lstatSync(source);
    if (!sourceStat.isFile() || sourceStat.isSymbolicLink()) throw new Error(`${name} 归档必须是普通文件：${source}`);
    assertIndependentInstallManifest(readNpmPackageMetadata(source).manifest, packagePlan, name);
    const target = resolve(artifactRoot, basename(source));
    copyFileSync(source, target);
    const targetStat = lstatSync(target);
    if (!targetStat.isFile() || targetStat.isSymbolicLink()) throw new Error(`${name} sandbox 归档必须是普通文件：${target}`);
    assertInsidePath(tempDir, target, `${name} staged archive`);
    staged[name] = target;
  }
  return staged;
}

function run(command, commandArgs, tempDir) {
  const result = spawnSync(command, commandArgs, {
    cwd: tempDir,
    encoding: 'utf8',
    shell: false,
  });
  if (result.status !== 0) {
    throw new Error([
      `独立安装严格 offline 命令失败：${command} ${commandArgs.join(' ')}`,
      result.stdout,
      result.stderr,
    ].filter(Boolean).join('\n'));
  }
  return result;
}

function assertIsolation(packageNames, tempDir) {
  const nodeModulesRoot = realpathSync(resolve(tempDir, 'node_modules'));
  assertPnpmNodeModulesIsolated(tempDir);
  for (const packageName of packageNames) {
    const packageRoot = realpathSync(resolve(nodeModulesRoot, packageName));
    assertInsidePath(nodeModulesRoot, packageRoot, `${packageName} installed package`);
    for (const file of walk(packageRoot)) {
      const text = readFileSync(file, 'utf8').toLowerCase();
      if (text.includes(repoRoot.toLowerCase()) || text.includes(repoRoot.replaceAll('\\', '/').toLowerCase())) {
        throw new Error(`${packageName} 泄漏 workspace 路径: ${file}`);
      }
    }
  }
}

function* walk(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = resolve(dir, entry.name);
    if (entry.isDirectory()) yield* walk(path);
    else if (/\.(?:c|cc|cpp|h|hpp|js|json|mjs|ts)$/.test(entry.name)) yield path;
  }
}

function assertTempPath(path) {
  const relativePath = relative(resolve(repoRoot, 'temp'), resolve(path));
  if (relativePath === '..' || relativePath.startsWith(`..${sep}`) || isAbsolute(relativePath)) {
    throw new Error(`拒绝操作 temp 根之外的路径：${path}`);
  }
}

function assertNoLinkedPath(path) {
  const tempRoot = resolve(repoRoot, 'temp');
  if (!existsSync(tempRoot)) return;
  const relativePath = relative(tempRoot, resolve(path));
  let current = tempRoot;
  if (lstatSync(tempRoot).isSymbolicLink()) throw new Error(`拒绝沿 temp 链接写入：${tempRoot}`);
  for (const segment of relativePath.split(/[\\/]/u).filter(Boolean)) {
    current = resolve(current, segment);
    if (!existsSync(current)) continue;
    if (lstatSync(current).isSymbolicLink()) throw new Error(`拒绝沿 temp 链接写入：${current}`);
  }
}

function assertInsidePath(root, path, label) {
  const relativePath = relative(realpathSync(root), realpathSync(path));
  if (relativePath === '..' || relativePath.startsWith(`..${sep}`) || isAbsolute(relativePath)) {
    throw new Error(`${label} 解析越界：${path}`);
  }
}

function readArgFrom(args, name) {
  const index = args.findIndex((arg) => arg === name || arg.startsWith(`${name}=`));
  if (index < 0) return null;
  return args[index] === name ? args[index + 1] : args[index].slice(name.length + 1);
}
