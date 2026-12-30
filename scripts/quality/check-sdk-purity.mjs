#!/usr/bin/env node
// SDK 三槽纯净性静态门禁（RFC-0042 红线 14 / RFC-0040）：
// 核心校验逻辑统一委托 @openfsn/ofsl-delivery-kit，本脚本仅保留 CLI 入口与当前版本槽目录发现。
import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateSdkPackagePurity } from '@openfsn/ofsl-delivery-kit';

import { assertNoFailures, readRepositoryVersion, repoRoot } from '../lib/ofsl-contract-utils.mjs';

export { validateSdkPackagePurity };

function resolveSafeDirectory(dirPath, label) {
  const abs = resolve(dirPath);
  const info = lstatSync(abs);
  if (info.isSymbolicLink() || !info.isDirectory()) {
    throw new TypeError(`${label} 必须是普通目录：${dirPath}`);
  }
  return realpathSync(abs);
}

/**
 * 发现待校验的 Web SDK 包目录。默认仅扫描 dist/ 下当前版本 dev-<ver> 与 rc-<ver>-* 槽位，
 * 绝不触碰 2.10.1 / 2.10.0 等历史固定槽。
 */
export function discoverSdkPackageRoots({ root = null, sourceRoot = repoRoot } = {}) {
  const discovered = [];
  if (root) {
    const resolved = resolveSafeDirectory(root, 'root');
    if (isWebSdkPackageRoot(resolved, sourceRoot)) {
      return [resolved];
    }
    collectPackageRootsInDirectory(resolved, sourceRoot, discovered);
    return discovered.sort();
  }

  const distRoot = resolve(sourceRoot, 'dist');
  if (!existsSync(distRoot)) return [];
  const version = readRepositoryVersion({ sourceRoot });
  const devSlot = `dev-${version}`;
  const rcPrefix = `rc-${version}-`;

  for (const targetEntry of readdirSync(distRoot, { withFileTypes: true })) {
    if (!targetEntry.isDirectory()) continue;
    const targetDir = join(distRoot, targetEntry.name);
    for (const slotEntry of readdirSync(targetDir, { withFileTypes: true })) {
      if (!slotEntry.isDirectory()) continue;
      if (slotEntry.name !== devSlot && !slotEntry.name.startsWith(rcPrefix)) continue;
      collectPackageRootsInDirectory(join(targetDir, slotEntry.name), sourceRoot, discovered);
    }
  }
  return [...new Set(discovered)].sort();
}

function readOptionalPackageJson(pkgJsonPath) {
  if (!existsSync(pkgJsonPath)) return null;
  try {
    return JSON.parse(readFileSync(pkgJsonPath, 'utf8'));
  } catch {
    return null;
  }
}

function isWebSdkPackageRoot(dirPath, sourceRoot) {
  if (resolve(dirPath) === resolve(sourceRoot)) return false;
  const pkgJsonPath = join(dirPath, 'package.json');
  if (!existsSync(pkgJsonPath)) return false;
  const pkgJson = readOptionalPackageJson(pkgJsonPath);
  if (pkgJson?.openfsn?.kind === 'tooling') return false;
  return existsSync(join(dirPath, 'ts'))
    || existsSync(join(dirPath, 'js'))
    || existsSync(join(dirPath, 'types'));
}

function collectPackageRootsInDirectory(dirPath, sourceRoot, results) {
  for (const entry of readdirSync(dirPath, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '.git') continue;
    const full = join(dirPath, entry.name);
    const info = lstatSync(full);
    if (info.isSymbolicLink() || !info.isDirectory()) continue;
    if (isWebSdkPackageRoot(full, sourceRoot)) {
      results.push(realpathSync(full));
      continue;
    }
    collectPackageRootsInDirectory(full, sourceRoot, results);
  }
}

function parseCliArgs(argv) {
  const roots = [];
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--root') {
      const value = argv[i + 1];
      if (!value) throw new Error('--root 必须提供目录路径');
      roots.push(value);
      i += 1;
    } else if (argv[i].startsWith('--root=')) {
      roots.push(argv[i].slice('--root='.length));
    } else {
      throw new Error(`未知参数：${argv[i]}`);
    }
  }
  return { roots };
}

function main() {
  const { roots } = parseCliArgs(process.argv.slice(2));
  const packageRoots = roots.length > 0
    ? roots.flatMap((root) => discoverSdkPackageRoots({ root, sourceRoot: repoRoot }))
    : discoverSdkPackageRoots({ sourceRoot: repoRoot });

  if (roots.length > 0 && packageRoots.length === 0) {
    assertNoFailures(['--root 指定目录下未发现任何 SDK 组件包'], '');
    return;
  }

  if (packageRoots.length === 0) {
    assertNoFailures(
      [],
      'SDK 纯净门禁：当前版本开发/候选槽尚无 Web 组件包产物（0 个包），跳过包校验（历史固定槽保持只读）',
    );
    return;
  }

  const failures = [];
  for (const pkgRoot of packageRoots) {
    const result = validateSdkPackagePurity(pkgRoot);
    if (!result.valid) {
      const label = relative(repoRoot, pkgRoot).split(sep).join('/') || pkgRoot;
      failures.push(...result.errors.map((err) => `[${label}] ${err}`));
    }
  }

  assertNoFailures(
    failures,
    `SDK 纯净门禁：已校验 ${packageRoots.length} 个 Web SDK 包，三槽与四条件 exports 全部通过`,
  );
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
