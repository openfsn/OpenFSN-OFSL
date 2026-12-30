#!/usr/bin/env node
// 生成产物清理入口：只删除仓库内可重建的输出目录，避免旧 dist/build/reports 残留污染后续生成。
import { existsSync, rmSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertOwnedPath } from '../fs/assert-owned-path.mjs';
import { listModuleNames } from '../generator/load-sdk-targets.mjs';
import {
  resolveOfslOutputLayout,
  resolveOfslOutputLayoutBinding,
} from '../lib/ofsl-output-layout.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const defaultScopedTargets = ['c', 'cpp_sdk', 'ts', 'wasm', 'native'];
const scopedTargetEntries = {
  c: (moduleName) => [`dist/cpp/${moduleName}`],
  cpp_sdk: (moduleName) => [`dist/cpp_sdk/${moduleName}`],
  ts: (moduleName) => [`dist/ts/${moduleName}`],
  wasm: (moduleName) => [`dist/wasm/${moduleName}`],
  native: (moduleName) => [`build/native/${moduleName}`],
};

export function resolveGeneratedEntries(options = {}) {
  assertKnownOptions(options, ['moduleNames', 'targets'], 'scoped clean');
  const { moduleNames = [], targets } = options;
  const selectedModules = normalizeNames(moduleNames, 'moduleNames');
  if (selectedModules.length === 0) {
    throw new Error('scoped clean 必须提供至少一个 moduleName');
  }
  const selectedTargets = normalizeNames(
    targets ?? defaultScopedTargets,
    'targets',
  );
  for (const target of selectedTargets) {
    if (!scopedTargetEntries[target]) {
      throw new Error(`未知 scoped clean target：${target}`);
    }
  }
  return [...new Set(
    selectedModules.flatMap((moduleName) => selectedTargets.flatMap((target) => scopedTargetEntries[target](moduleName))),
  )].sort();
}

export function cleanGenerated(options = {}) {
  assertKnownOptions(options, ['dryRun', 'rootDir', 'sourceRoot', 'mode', 'candidateId', 'outputTarget', 'moduleNames', 'targets'], 'clean');
  const dryRun = options.dryRun ?? false;
  const rootDir = resolve(options.rootDir ?? repoRoot);
  const isScoped = options.moduleNames !== undefined || options.targets !== undefined;
  assertSafeRootDir(rootDir);
  const layout = resolveOfslOutputLayout({
    sourceRoot: options.sourceRoot ?? repoRoot,
    outputBaseRoot: rootDir,
    mode: options.mode,
    candidateId: options.candidateId,
    outputTarget: options.outputTarget,
  }).paths;
  if (layout.mode === 'release') {
    const candidateRoots = [layout.generated, layout.sdk, layout.libraries, layout.packages];
    const existing = candidateRoots.filter((target) => existsSync(target));
    if (existing.length > 0) {
      throw new Error(`candidate 输出根必须全新且未消费；拒绝覆盖：${existing.join(', ')}`);
    }
    return [];
  }
  const entries = isScoped
    ? resolveGeneratedEntries({ moduleNames: options.moduleNames, targets: options.targets })
      .map((entry) => resolveScopedCleanTarget(entry, layout))
    : [layout.generated, layout.sdk, layout.libraries, layout.packages];
  const removed = [];
  for (const target of entries) {
    const label = relative(rootDir, target).replaceAll('\\', '/');
    assertOwnedPath({ baseRoot: rootDir, target, label });
    if (!existsSync(target)) {
      continue;
    }
    removed.push(label);
    if (!dryRun) {
      rmSync(target, { recursive: true, force: true });
    }
  }
  return removed;
}

function resolveScopedCleanTarget(entry, layout) {
  const [prefix, category, moduleName] = entry.replaceAll('\\', '/').split('/');
  if (prefix === 'dist' && category === 'cpp') return resolve(layout.generated, 'cpp', moduleName);
  if (prefix === 'dist' && category === 'cpp_sdk') return resolve(layout.generated, 'cpp_sdk', moduleName);
  if (prefix === 'dist' && category === 'ts') return resolve(layout.generated, 'ts', moduleName);
  if (prefix === 'dist' && category === 'wasm') return resolve(layout.generated, 'wasm', moduleName);
  if (prefix === 'build' && category === 'native') return resolve(layout.libraries, 'native', moduleName);
  throw new Error(`clean 目标不属于当前版本化输出布局：${entry}`);
}

function assertKnownOptions(options, allowedOptions, label) {
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError(`${label} options 必须是对象`);
  }
  const allowed = new Set(allowedOptions);
  const unknown = Object.keys(options).filter((name) => !allowed.has(name));
  if (unknown.length > 0) throw new Error(`未知 ${label} option：${unknown.sort().join(', ')}`);
}

function main() {
  const args = process.argv.slice(2);
  const moduleNames = readOptionValues(args, '--module');
  const targets = readOptionValues(args, '--target');
  const allModules = args.includes('--all-modules');
  const dryRun = args.includes('--dry-run');
  const binding = resolveOfslOutputLayoutBinding({ sourceRoot: repoRoot, args, environment: process.env,
    defaultOutputTarget: targets.length === 1 && targets[0] === 'native' ? undefined : 'web' });
  const rootDir = binding.paths.outputBaseRoot;
  const mode = binding.paths.mode;
  const candidateId = binding.paths.candidateId;
  if (allModules && moduleNames.length > 0) {
    throw new Error('--all-modules 与 --module 不能同时使用');
  }
  if (targets.length > 0 && moduleNames.length === 0 && !allModules) {
    throw new Error('--target 必须与 --module 一起使用');
  }
  const selectedModules = allModules ? listModuleNames() : moduleNames;
  const removed = cleanGenerated({
    dryRun,
    rootDir,
    sourceRoot: repoRoot,
    mode,
    candidateId,
    outputTarget: binding.paths.outputTarget,
    ...(selectedModules.length > 0 ? { moduleNames: selectedModules, targets: targets.length > 0 ? targets : undefined } : {}),
  });
  const verb = dryRun ? 'would remove' : 'removed';
  if (removed.length === 0) {
    console.log('[OFSL clean] no generated outputs found');
    return;
  }
  for (const item of removed) {
    console.log(`[OFSL clean] ${verb} ${item}`);
  }
}

function assertSafeRootDir(rootDir) {
  if (rootDir === repoRoot) return;
  const relativePath = relative(repoRoot, rootDir).replaceAll('\\', '/');
  if (relativePath !== 'temp' && !relativePath.startsWith('temp/')) {
    throw new Error(`自定义 clean root 必须位于 temp/**：${relativePath || '.'}`);
  }
  assertOwnedPath({ baseRoot: repoRoot, target: rootDir, label: relativePath });
}

function toRepoPath(target, rootDir) {
  return relative(rootDir, target).replaceAll('\\', '/');
}

function normalizeNames(values, label) {
  if (!Array.isArray(values)) {
    throw new Error(`${label} 必须是数组`);
  }
  const normalized = [...new Set(values.map((value) => String(value).trim()).filter(Boolean))];
  for (const value of normalized) {
    if (value === '.' || value === '..' || value.includes('/') || value.includes('\\')) {
      throw new Error(`${label} 包含不安全路径片段：${value}`);
    }
  }
  return normalized;
}

function readOptionValues(args, option) {
  const values = [];
  for (let index = 0; index < args.length; index += 1) {
    if (args[index] !== option) continue;
    const value = args[index + 1];
    if (!value || value.startsWith('--')) {
      throw new Error(`${option} 缺少值`);
    }
    values.push(...value.split(',').map((item) => item.trim()).filter(Boolean));
    index += 1;
  }
  return values;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main();
}
