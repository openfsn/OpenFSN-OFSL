#!/usr/bin/env node
// 源码与测试去迭代小版本号静态门禁：拦截自有目录中夹带迭代小版本号（如 v213/v217/v218/v219/v2_18）的文件名。

import { existsSync, lstatSync, readdirSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertNoFailures, repoRoot } from '../lib/ofsl-contract-utils.mjs';

/** 扫描的一级源码与测试目录。 */
export const SCAN_ROOTS = Object.freeze([
  'cpp',
  'ofsl',
  'scripts',
  'tests',
  'cmake',
  'packages',
]);

/** 递归遍历时跳过的生成物、第三方源码与临时目录。 */
export const EXCLUDED_DIR_NAMES = Object.freeze(new Set([
  'third_party',
  'dist',
  'build',
  'node_modules',
  'temp',
  '.git',
]));

/** 合法的协议/Schema 与历史迁移脚本白名单路径。 */
export const ALLOWED_VERSIONED_PREFIXES = Object.freeze([
  'ofsl/schema/',
]);

export const ALLOWED_VERSIONED_EXACT_PATHS = Object.freeze(new Set([
  'tests/ofstd/migration/check-v0-8-prerequisite.mjs',
]));

/** 匹配迭代小版本号：如 v213 / v217 / v2_18 / v2.17 以及驼峰形式 V218 / V219。 */
const SNAKE_OR_DOT_VERSION_PATTERN = /(?:^|[_-])v\d{2,}|v\d+[_.]\d+/i;
const CAMEL_VERSION_PATTERN = /[a-z]V\d{2,}/;

/**
 * 判断仓库相对路径是否在允许携带版本号的白名单中（Schema 协议版本与历史迁移检查）。
 */
export function isExemptedVersionedPath(relativePath) {
  const normalized = relativePath.replaceAll('\\', '/');
  if (ALLOWED_VERSIONED_EXACT_PATHS.has(normalized)) {
    return true;
  }
  return ALLOWED_VERSIONED_PREFIXES.some((prefix) => normalized.startsWith(prefix))
    && normalized.endsWith('.schema.json');
}

/**
 * 判断文件名是否夹带禁止的产品迭代小版本号。
 */
export function hasDisallowedVersionInFileName(relativePath) {
  if (isExemptedVersionedPath(relativePath)) {
    return false;
  }
  const name = basename(relativePath);
  return SNAKE_OR_DOT_VERSION_PATTERN.test(name) || CAMEL_VERSION_PATTERN.test(name);
}

function collectFiles(rootDir, relativePrefix, outFiles) {
  if (!existsSync(rootDir)) {
    return;
  }
  for (const entry of readdirSync(rootDir, { withFileTypes: true })) {
    if (EXCLUDED_DIR_NAMES.has(entry.name)) {
      continue;
    }
    const fullPath = join(rootDir, entry.name);
    const relPath = relativePrefix ? `${relativePrefix}/${entry.name}` : entry.name;
    const stat = lstatSync(fullPath);
    if (stat.isSymbolicLink()) {
      continue;
    }
    if (stat.isDirectory()) {
      collectFiles(fullPath, relPath, outFiles);
    } else if (stat.isFile()) {
      outFiles.push(relPath);
    }
  }
}

/**
 * 扫描目标目录并返回所有违规的文件路径列表。
 */
export function findVersionedSourceNames(root = repoRoot) {
  const scannedFiles = [];
  for (const scanRoot of SCAN_ROOTS) {
    collectFiles(resolve(root, scanRoot), scanRoot, scannedFiles);
  }
  const violations = scannedFiles.filter((relPath) => hasDisallowedVersionInFileName(relPath)).sort();
  return { scannedCount: scannedFiles.length, violations };
}

function main() {
  const { scannedCount, violations } = findVersionedSourceNames(repoRoot);
  const failures = violations.map(
    (relPath) => `${relPath}: 禁止在自有源码/测试/脚本文件名中夹带迭代小版本号（应按能力/职责域命名）`,
  );
  assertNoFailures(
    failures,
    `去迭代小版本号门禁：已扫描 ${scannedCount} 个源码与测试文件，未发现夹带迭代小版本号的文件名`,
  );
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
