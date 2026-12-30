#!/usr/bin/env node
// 在已 staged 的 archive files 上写入 canonical archive receipt；不自动 stage、commit 或 tag。
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

import {
  archiveReceiptPath,
  freshReceiptArchivePath,
  releaseBindingAtRoot,
  requiredArchiveDigestAtCommit,
  requiredArchiveDiffPaths,
  resolveVerificationRoot,
  sdkReceiptArchivePath,
  treeDigestAtCommit,
  validateArchiveReceiptBinding,
} from './lib/release-binding.mjs';
import { calculateReceiptDigest } from './lib/receipt-contract.mjs';
import { assertReleaseVersion, repoRoot, sortKeysDeep } from './lib/release-utils.mjs';
import { readRepositoryVersion } from '../lib/ofsl-contract-utils.mjs';
import { createCandidateArchiveBinding, readCandidateArchiveLayout, verifyArchiveDocOperationChains } from './lib/release-archive-layout.mjs';

function runGit(root, args) {
  const result = spawnSync('git', args, { cwd: root, encoding: 'utf8', shell: false, stdio: 'pipe' });
  return { code: result.status, stdout: String(result.stdout ?? '').trim(), stderr: String(result.stderr ?? '').trim(), error: result.error?.message ?? null };
}

function readJson(root, path) {
  return JSON.parse(readFileSync(resolve(root, path), 'utf8'));
}

function parseArgs(argv) {
  let version;
  let rootDir = repoRoot;
  let sessionId = null;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--version') version = argv[++index] ?? null;
    else if (arg.startsWith('--version=')) version = arg.slice('--version='.length);
    else if (arg === '--root') rootDir = argv[++index] ?? null;
    else if (arg.startsWith('--root=')) rootDir = arg.slice('--root='.length);
    else if (arg === '--session-id') sessionId = argv[++index] ?? null;
    else if (arg.startsWith('--session-id=')) sessionId = arg.slice('--session-id='.length);
    else if (arg === '--help' || arg === '-h') return { help: true };
    else throw new Error(`未知参数：${arg}`);
  }
  if (version === undefined) version = readRepositoryVersion();
  assertReleaseVersion(version);
  return { version, rootDir, sessionId };
}

export function createArchiveReceipt({ version = readRepositoryVersion(), rootDir = repoRoot, sessionId = randomUUID() } = {}) {
  assertReleaseVersion(version);
  const root = resolveVerificationRoot(rootDir);
  const receiptPath = archiveReceiptPath(version);
  if (existsSync(resolve(root, receiptPath))) throw new Error(`archive receipt 已存在，拒绝覆盖：${receiptPath}`);
  const head = runGit(root, ['rev-parse', '--verify', 'HEAD']);
  if (head.code !== 0) throw new Error('无法读取当前 Git HEAD');
  const sourceCommit = readJson(root, `reports/release/${version}/artifact_manifest.json`).gitCommit;
  if (!/^[0-9a-f]{40}$/.test(sourceCommit ?? '')) throw new Error('artifact manifest 缺少 source S');
  if (runGit(root, ['merge-base', '--is-ancestor', sourceCommit, head.stdout]).code !== 0) throw new Error('source S 不是当前 archive checkout 的祖先');
  const staged = runGit(root, ['diff', '--cached', '--name-only', '--diff-filter=ACMRT', sourceCommit]);
  if (staged.code !== 0) throw new Error('无法读取 staged archive diff');
  const stagedPaths = new Set(staged.stdout.split(/\r?\n/).filter(Boolean));
  if (stagedPaths.has(receiptPath)) throw new Error('archive receipt 不得预先 staged');
  for (const path of requiredArchiveDiffPaths(version).filter((item) => item !== receiptPath)) {
    if (!stagedPaths.has(path)) throw new Error(`archive required path 未 staged：${path}`);
  }
  const indexTree = runGit(root, ['write-tree']);
  if (indexTree.code !== 0) throw new Error('无法从当前 index 计算 archive tree');
  if (version === '2.0.0') verifyArchiveDocOperationChains({ rootDir: root, sourceCommit, archiveCommit: indexTree.stdout, paths: [...stagedPaths] });
  const archiveTree = treeDigestAtCommit(root, indexTree.stdout, [receiptPath]);
  const requiredArchiveDigest = requiredArchiveDigestAtCommit(root, indexTree.stdout, version);
  const releaseBinding = releaseBindingAtRoot(version, { rootDir: root, commit: sourceCommit });
  if (!releaseBinding) throw new Error('无法从 source S 读取 releaseBinding');
  const candidateArchive = version === '2.0.0' ? createCandidateArchiveBinding({ rootDir: root, version }) : null;
  const archiveContext = candidateArchive ? readCandidateArchiveLayout({ rootDir: root, version, sourceCommit,
    expectedSourceTree: releaseBinding.sourceTree, archiveBinding: candidateArchive, auditReport: readJson(root, `reports/release/${version}/audit_report.json`) }) : null;
  const sdkReceipt = readJson(root, candidateArchive?.inputs.sdkReceipt.path ?? sdkReceiptArchivePath(version));
  const freshReceipt = readJson(root, candidateArchive?.inputs.freshReceipt.path ?? freshReceiptArchivePath(version));
  const receipt = {
    receiptType: 'archive-receipt',
    status: 'GO',
    version,
    sourceCommit,
    archiveTree,
    releaseBinding,
    requiredArchiveDigest,
    sdkReceiptDigest: calculateReceiptDigest(sdkReceipt),
    freshReceiptDigest: calculateReceiptDigest(freshReceipt),
    ...(archiveContext ? { candidateArchive } : {}),
  };
  receipt.receiptDigest = calculateReceiptDigest(receipt);
  const failures = validateArchiveReceiptBinding(receipt, { version, sourceCommit, archiveTree, requiredArchiveDigest, releaseBinding });
  if (failures.length > 0) throw new Error(failures.join('；'));
  const absolute = resolve(root, receiptPath);
  mkdirSync(dirname(absolute), { recursive: true });
  writeFileSync(absolute, `${JSON.stringify(sortKeysDeep(receipt), null, 2)}\n`, 'utf8');
  const readback = JSON.parse(readFileSync(absolute, 'utf8'));
  if (calculateReceiptDigest(readback) !== readback.receiptDigest) throw new Error('archive receipt readback digest 不一致');
  return { status: 'CREATED', path: receiptPath, receipt, staged: false, committed: false, tagged: false };
}

export function main(argv = process.argv.slice(2)) {
  try {
    const args = parseArgs(argv);
    if (args.help) {
      console.log('用法：node scripts/release/create-archive-receipt.mjs --version <semver> [--root <path>] [--session-id <id>]');
      return 0;
    }
    console.log(`${JSON.stringify(sortKeysDeep(createArchiveReceipt(args)), null, 2)}\n`);
    return 0;
  } catch (error) {
    console.error(`${JSON.stringify({ status: 'NO-GO', reasons: [error.message], readOnly: false }, null, 2)}\n`);
    return 1;
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) process.exitCode = main();
