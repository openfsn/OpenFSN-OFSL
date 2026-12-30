#!/usr/bin/env node
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { scanUsage } from '../../tests/ofstd/migration/harness-model.mjs';
import { OFSTD_FULL_STAGE_NAMES } from '../ci/ofsl-ci.mjs';
import { assertCandidateStagePassed } from '../build/candidate-dirty-state.mjs';
import { gitCommit, gitWorktreeStatus } from '../release/lib/release-utils.mjs';
import { writeFormalGateReceipt } from '../release/lib/formal-gate-receipt.mjs';
import { readRepositoryVersion } from '../lib/ofsl-contract-utils.mjs';

export const OFSTD_USAGE_VERSION = '0.9.0';
export const OFSTD_USAGE_CATEGORIES = [
  'stl-include',
  'vector-bytes',
  'string-text',
  'map-set',
  'optional-value',
  'span-view',
  'binary-helper',
  'exception-status',
];

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const SOURCE_ROOTS = ['cpp/core', 'cpp/runtime'];
const SOURCE_EXTENSIONS = new Set(['.c', '.cc', '.cpp', '.cxx', '.h', '.hh', '.hpp', '.hxx']);

export function runUsageGate({ files, allowlist }) {
  assert.ok(Array.isArray(files), 'usage gate files 必须是数组');
  assert.ok(Array.isArray(allowlist), 'usage gate allowlist 必须是数组');
  return scanUsage(files, { allowlist, includeStlIncludes: true });
}

function categoriesOfEntry(entry) {
  if (entry?.categoryLines && typeof entry.categoryLines === 'object' && !Array.isArray(entry.categoryLines)) {
    return Object.keys(entry.categoryLines);
  }
  return Array.isArray(entry?.categories) ? entry.categories : [];
}

function assertAscendingPositiveLines(lines, label) {
  assert.ok(Array.isArray(lines) && lines.length > 0, `allowlist lines 缺失：${label}`);
  assert.equal(lines.every((line) => Number.isInteger(line) && line > 0), true, `allowlist lines 无效：${label}`);
  assert.equal(new Set(lines).size, lines.length, `allowlist lines 重复：${label}`);
  assert.deepEqual([...lines].sort((left, right) => left - right), lines, `allowlist lines 必须升序：${label}`);
}

export function findStaleUsageAllowlistEntries({ findings, allowlist }) {
  const findingKeys = new Set(findings.map(({ path, category }) => `${path}|${category}`));
  return allowlist.flatMap((entry) => categoriesOfEntry(entry)
    .map((category) => `${entry.path}|${category}`)
    .filter((key) => !findingKeys.has(key)));
}

export function validateUsageAllowlist(manifest, options = {}) {
  const reviewVersion = options.reviewVersion ?? OFSTD_USAGE_VERSION;
  const knownPaths = options.knownPaths;
  const expectedOwners = options.expectedOwners;
  assert.equal(manifest?.schemaVersion, '1.0.0', 'OFSTD usage allowlist schemaVersion 无效');
  assert.equal(manifest.gate, 'ofstd-stl-usage', 'OFSTD usage allowlist gate 无效');
  assert.ok(Array.isArray(manifest.entries), 'OFSTD usage allowlist entries 必须是数组');
  assert.ok(isVersionAtLeast(manifest.reviewByVersion, reviewVersion), 'OFSTD usage allowlist reviewByVersion 已过期');

  const seen = new Set();
  for (const entry of manifest.entries) {
    assert.ok(isControlledSourcePath(entry?.path), `allowlist path 越界：${entry?.path}`);
    if (knownPaths) assert.equal(knownPaths.has(entry.path), true, `allowlist path 未被当前 source roots 发现：${entry.path}`);
    assert.match(entry.owner ?? '', /^M-[A-Za-z][A-Za-z0-9-]*$/, `allowlist owner 无效：${entry?.path}`);
    if (expectedOwners?.has(entry.path)) assert.equal(entry.owner, expectedOwners.get(entry.path), `allowlist owner 与 source ownership 不一致：${entry.path}`);
    assert.equal(typeof entry.reason, 'string', `allowlist reason 缺失：${entry?.path}`);
    assert.ok(entry.reason.trim().length > 0, `allowlist reason 不能为空：${entry?.path}`);
    assert.ok(isVersionAtLeast(entry.reviewByVersion, reviewVersion), `allowlist entry reviewByVersion 已过期：${entry.path}`);
    if (entry.categoryLines !== undefined) {
      assert.equal(entry.categories, undefined, `allowlist 不得混用 categoryLines 与 categories：${entry.path}`);
      assert.equal(entry.lines, undefined, `allowlist 不得混用 categoryLines 与 lines：${entry.path}`);
      assert.ok(entry.categoryLines && typeof entry.categoryLines === 'object' && !Array.isArray(entry.categoryLines),
        `allowlist categoryLines 必须是对象：${entry.path}`);
      const categories = Object.keys(entry.categoryLines);
      assert.ok(categories.length > 0, `allowlist categoryLines 不能为空：${entry.path}`);
      for (const category of categories) {
        assert.ok(OFSTD_USAGE_CATEGORIES.includes(category), `allowlist 存在未知类别：${entry.path}|${category}`);
        assertAscendingPositiveLines(entry.categoryLines[category], `${entry.path}|${category}`);
        const key = `${entry.path}|${category}`;
        assert.equal(seen.has(key), false, `allowlist path/category 重复：${key}`);
        seen.add(key);
      }
    } else {
      assert.ok(Array.isArray(entry.categories) && entry.categories.length > 0, `allowlist categories 缺失：${entry?.path}`);
      assert.equal(new Set(entry.categories).size, entry.categories.length, `allowlist categories 重复：${entry.path}`);
      assert.ok(entry.categories.every((category) => OFSTD_USAGE_CATEGORIES.includes(category)), `allowlist 存在未知类别：${entry.path}`);
      assertAscendingPositiveLines(entry.lines, entry.path);
      for (const category of entry.categories) {
        const key = `${entry.path}|${category}`;
        assert.equal(seen.has(key), false, `allowlist path/category 重复：${key}`);
        seen.add(key);
      }
    }
  }

  return { status: 'valid', entryCount: manifest.entries.length, categoryCount: seen.size };
}

export function collectUsageSourceFiles(repoRoot = REPO_ROOT) {
  const files = [];
  for (const root of SOURCE_ROOTS) walk(resolve(repoRoot, root), repoRoot, files);
  const modules = JSON.parse(readFileSync(resolve(repoRoot, 'ofsl/registry/modules.json'), 'utf8')).modules ?? {};
  const stagedPrefixes = Object.entries(modules)
    .filter(([, profile]) => profile?.stage === 'staged')
    .map(([moduleName]) => `cpp/core/${moduleName}/`);
  // WHY：v0.9 usage gate 约束 active Core；staged 单元在激活时会自动重新进入阻断扫描。
  return files
    .filter((file) => !stagedPrefixes.some((prefix) => file.path.startsWith(prefix)))
    .sort((left, right) => left.path.localeCompare(right.path));
}

function loadExpectedOwners() {
  const inventory = JSON.parse(readFileSync(resolve(REPO_ROOT, 'tests/ofstd/migration/inventory.json'), 'utf8'));
  const owners = new Map();
  for (const writeSet of inventory.writeSets ?? []) {
    for (const path of writeSet.paths ?? []) owners.set(path, writeSet.owner);
  }
  for (const path of collectUsageSourceFiles().map((file) => file.path)) {
    if (path.startsWith('cpp/runtime/')) owners.set(path, owners.get(path) ?? 'M-Runtime');
  }
  return owners;
}

function walk(directory, repoRoot, files) {
  for (const entry of readdirSync(directory, { withFileTypes: true }).sort((left, right) => left.name.localeCompare(right.name))) {
    const absolutePath = resolve(directory, entry.name);
    if (entry.isDirectory()) {
      if (['build', 'dist', 'node_modules', 'temp', 'third_party', 'vendor'].includes(entry.name)) continue;
      walk(absolutePath, repoRoot, files);
      continue;
    }
    if (!SOURCE_EXTENSIONS.has(extensionOf(entry.name))) continue;
    files.push({
      path: relative(repoRoot, absolutePath).split(sep).join('/'),
      text: readFileSync(absolutePath, 'utf8'),
    });
  }
}

function extensionOf(name) {
  const index = name.lastIndexOf('.');
  return index === -1 ? '' : name.slice(index).toLowerCase();
}

function isControlledSourcePath(path) {
  return typeof path === 'string'
    && /^(?:cpp\/core|cpp\/runtime)\/[A-Za-z0-9._/-]+$/.test(path)
    && !path.includes('..')
    && !path.startsWith('cpp/core/ofstd/');
}

function isVersionAtLeast(candidate, required) {
  const left = parseVersion(candidate);
  const right = parseVersion(required);
  if (!left || !right) return false;
  for (let index = 0; index < left.length; index += 1) {
    if (left[index] !== right[index]) return left[index] > right[index];
  }
  return true;
}

function parseVersion(value) {
  if (typeof value !== 'string') return null;
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(value);
  return match ? match.slice(1).map(Number) : null;
}

export function loadUsageAllowlistManifest(configPath = resolve(REPO_ROOT, 'config/ofstd-stl-allowlist.json')) {
  const manifest = JSON.parse(readFileSync(configPath, 'utf8'));
  const mergedEntries = [...(manifest.entries ?? [])];
  if (manifest.entryShards !== undefined) {
    assert.ok(Array.isArray(manifest.entryShards), 'OFSTD usage allowlist entryShards 必须是数组');
    const seenShards = new Set();
    for (const shardRelPath of manifest.entryShards) {
      assert.equal(typeof shardRelPath, 'string', 'allowlist shard 路径必须是字符串');
      assert.match(shardRelPath, /^config\/[A-Za-z0-9._-]+\.json$/, `allowlist shard 路径越界：${shardRelPath}`);
      assert.equal(seenShards.has(shardRelPath), false, `allowlist shard 重复：${shardRelPath}`);
      seenShards.add(shardRelPath);
      const shard = JSON.parse(readFileSync(resolve(REPO_ROOT, shardRelPath), 'utf8'));
      assert.equal(shard?.schemaVersion, '1.0.0', `allowlist shard schemaVersion 无效：${shardRelPath}`);
      assert.equal(shard?.gate, 'ofstd-stl-usage', `allowlist shard gate 无效：${shardRelPath}`);
      if (shard?.reviewByVersion !== undefined) {
        assert.ok(parseVersion(shard.reviewByVersion), `allowlist shard reviewByVersion 无效：${shardRelPath}`);
      }
      assert.ok(Array.isArray(shard.entries), `allowlist shard entries 必须是数组：${shardRelPath}`);
      mergedEntries.push(...shard.entries);
    }
  }
  return { ...manifest, entries: mergedEntries };
}

export function main() {
  const configPath = resolve(REPO_ROOT, 'config/ofstd-stl-allowlist.json');
  const manifest = loadUsageAllowlistManifest(configPath);
  const files = collectUsageSourceFiles();
  validateUsageAllowlist(manifest, {
    reviewVersion: OFSTD_USAGE_VERSION,
    knownPaths: new Set(files.map((file) => file.path)),
    expectedOwners: loadExpectedOwners(),
  });
  const baseline = runUsageGate({ files, allowlist: [] });
  const result = runUsageGate({ files, allowlist: manifest.entries });
  const staleEntries = findStaleUsageAllowlistEntries({ findings: baseline.findings, allowlist: manifest.entries });
  for (const key of staleEntries) {
    console.error(`[OFSTD v0.9 usage] 过期 allowlist ${key}`);
  }
  if (result.findings.length > 0 || staleEntries.length > 0) {
    for (const finding of result.findings.slice(0, 50)) {
      console.error(`[OFSTD v0.9 usage] 未授权命中 ${finding.path}:${finding.line} ${finding.category}`);
    }
    console.error(`[OFSTD v0.9 usage] FAIL scannedFiles=${files.length} allowlistEntries=${manifest.entries.length} findings=${result.findings.length} staleEntries=${staleEntries.length}`);
    process.exitCode = 1;
    return;
  }
  console.log(`[OFSTD v0.9 usage] PASS scannedFiles=${files.length} baselineFindings=${baseline.findings.length} allowlistEntries=${manifest.entries.length} findings=0`);
  if (process.argv.includes('--formal')) {
    const sourceCommit = gitCommit();
    const versionIndex = process.argv.indexOf('--version');
    const version = versionIndex >= 0 ? process.argv[versionIndex + 1] : readRepositoryVersion();
    const candidateReadback = readCandidateUsageGate(sourceCommit);
    if (candidateReadback) {
      const receiptPath = writeFormalGateReceipt({
        receiptPath: `temp/ofstd-release/${version}/formal-gates/usage-gate/receipt.json`,
        gateName: 'usage-gate',
        commit: sourceCommit,
        command: { argv: process.argv.slice(1) },
        exitCode: 0,
        stdout: `candidate stage readback ci=${candidateReadback.ci.stageName}`,
        structuredResult: {
          usage: result,
          ci: candidateReadback.ci,
          audit: candidateReadback.audit,
        },
        sourceBinding: { commit: sourceCommit, worktreeStatus: '' },
      }).path;
      console.log(`[OFSTD formal usage-gate] receipt=${receiptPath} ci=readback audit=source-checkout-gate`);
      return;
    }
    const ci = runNpm(['run', 'ci']);
    const audit = runNpm(['run', 'audit']);
    const ciMissingStages = OFSTD_FULL_STAGE_NAMES.filter((stage) => !ci.stdout.includes(`[OFSL ci] ✓ ${stage}`));
    const finalCommit = gitCommit();
    if (ci.status !== 0 || audit.status !== 0 || ciMissingStages.length > 0 || finalCommit !== sourceCommit) {
      console.error(`[OFSTD formal usage-gate] CI/AIAudit failed: ci=${ci.status} audit=${audit.status}`);
      if (ciMissingStages.length > 0) console.error(`[OFSTD formal usage-gate] CI 缺少 OFSTD stages: ${ciMissingStages.join(', ')}`);
      if (finalCommit !== sourceCommit) console.error('[OFSTD formal usage-gate] CI/AIAudit 改变了 source commit。');
      process.exitCode = 1;
      return;
    }
    if (gitWorktreeStatus() !== '') {
      console.error('[OFSTD formal usage-gate] CI/AIAudit 后 source checkout 非 clean，禁止写 receipt。');
      process.exitCode = 1;
      return;
    }
    const commit = gitCommit();
    const receiptPath = writeFormalGateReceipt({
      receiptPath: `temp/ofstd-release/${version}/formal-gates/usage-gate/receipt.json`,
      gateName: 'usage-gate',
      commit,
      command: { argv: process.argv.slice(1) },
      exitCode: 0,
      stdout: `${ci.stdout}\n${audit.stdout}`,
      structuredResult: {
        usage: result,
        ci: { status: ci.status, sourceCommit, finalCommit, stages: OFSTD_FULL_STAGE_NAMES, missingStages: ciMissingStages },
        audit: { status: audit.status, sourceCommit, finalCommit },
      },
      sourceBinding: { commit, worktreeStatus: '' },
    }).path;
    console.log(`[OFSTD formal usage-gate] receipt=${receiptPath} ci=GO audit=GO`);
  }
}

function readCandidateUsageGate(sourceCommit) {
  try {
    const ci = assertCandidateStagePassed({ rootDir: REPO_ROOT, stageName: 'ci' });
    if (ci.sourceCommit !== sourceCommit) return null;
    return {
      ci,
      audit: {
        status: 'not-run-in-candidate',
        reason: 'candidate usage-gate reads ci stage only; source checkout audit remains hook/final gate',
      },
    };
  } catch {
    return null;
  }
}

function runNpm(args) {
  const command = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const result = spawnSync(command, args, { cwd: REPO_ROOT, encoding: 'utf8', shell: false });
  return { status: result.status ?? 1, stdout: `${result.stdout ?? ''}${result.stderr ?? ''}`.slice(-8000) };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
