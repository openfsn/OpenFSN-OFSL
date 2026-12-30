#!/usr/bin/env node
// OFSTD post-publish 本地 readback：默认只读，先验证 F，再验证 tag、archive receipt、package 与 consumer receipts。
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { existsSync, lstatSync, readFileSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { archiveReceiptPath, freshReceiptArchivePath, resolveVerificationRoot, sdkReceiptArchivePath, verifyFinalReleaseBinding } from '../../../scripts/release/lib/release-binding.mjs';
import { validateOfstdArtifactManifest } from '../../../scripts/release/lib/ofstd-artifacts.mjs';
import { buildOfstdSdkPackagePlan, verifySdkReceiptReadback } from '../../../scripts/release/lib/sdk-package-artifacts.mjs';
import { RECEIPT_TYPES, receiptContractFailures } from '../../../scripts/release/lib/receipt-contract.mjs';
import { repoRoot, sortKeysDeep } from '../../../scripts/release/lib/release-utils.mjs';
import { verifyFreshOfflineConsumerReceipt } from './fresh-offline-consumers-receipt.mjs';
import {
  canonicalReceiptDigest,
  validateArchiveReceipt,
  validateConsumerSmokeReceipt,
  validatePackageTarballReadback,
  validatePostPublishEvidence,
} from './post-publish-model.mjs';

export const RELEASE_VERSION = '1.0.0';
export const RELEASE_TAG = `v${RELEASE_VERSION}`;

function parseArgs(argv = []) {
  let version = RELEASE_VERSION;
  let rootDir = repoRoot;
  let remote = false;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--help' || arg === '-h') return { help: true };
    if (arg === '--remote') remote = true;
    else if (arg === '--version') version = argv[++index] ?? null;
    else if (arg.startsWith('--version=')) version = arg.slice('--version='.length);
    else if (arg === '--root') rootDir = argv[++index] ?? null;
    else if (arg.startsWith('--root=')) rootDir = arg.slice('--root='.length);
    else throw new Error(`未知参数：${arg}`);
  }
  if (version !== RELEASE_VERSION) throw new Error(`唯一 post-publish 入口要求 --version ${RELEASE_VERSION}`);
  return { help: false, version, rootDir, remote };
}

function safeRoot(rootDir) {
  return resolveVerificationRoot(rootDir ?? repoRoot);
}

function runGit(rootDir, args) {
  const result = spawnSync('git', args, { cwd: rootDir, encoding: 'utf8', shell: false, stdio: 'pipe' });
  return { code: result.status, stdout: String(result.stdout ?? '').trim(), stderr: String(result.stderr ?? '').trim(), error: result.error?.message ?? null };
}

function safePath(rootDir, relativePath) {
  if (typeof relativePath !== 'string' || relativePath.length === 0 || relativePath.startsWith('/') || relativePath.startsWith('\\') || /^[A-Za-z]:[\\/]/.test(relativePath) || relativePath.split(/[\\/]/).includes('..')) return null;
  const root = resolve(rootDir);
  const absolute = resolve(root, relativePath);
  return absolute === root || absolute.startsWith(`${root}${sep}`) ? absolute : null;
}

function readRegular(rootDir, relativePath) {
  const absolute = safePath(rootDir, relativePath);
  if (!absolute) throw new Error(`受管路径非法：${relativePath}`);
  const relative = absolute.slice(resolve(rootDir).length).split(/[\\/]/).filter(Boolean);
  let current = resolve(rootDir);
  for (const segment of relative) {
    current = resolve(current, segment);
    const metadata = lstatSync(current);
    if (metadata.isSymbolicLink() || !metadata.isDirectory() && current !== absolute) throw new Error(`受管路径父级不是普通目录：${relativePath}`);
  }
  const metadata = lstatSync(absolute);
  if (!metadata.isFile()) throw new Error(`受管路径不是普通文件：${relativePath}`);
  const bytes = readFileSync(absolute);
  return { absolute, bytes, raw: bytes.toString('utf8'), sha256: createHash('sha256').update(bytes).digest('hex'), sizeBytes: bytes.length };
}

function readJson(rootDir, relativePath) {
  const file = readRegular(rootDir, relativePath);
  return { ...file, value: JSON.parse(file.raw) };
}

function readTag(rootDir, tag, gitRunner = runGit) {
  if (!/^v[0-9]+\.[0-9]+\.[0-9]+(?:[-+][A-Za-z0-9_.-]+)?$/.test(tag)) return { type: null, commit: null, name: tag };
  const type = gitRunner(rootDir, ['cat-file', '-t', `refs/tags/${tag}`]);
  const peeled = gitRunner(rootDir, ['rev-parse', '--verify', `refs/tags/${tag}^{}`]);
  return { name: tag, type: type.code === 0 ? type.stdout : null, commit: peeled.code === 0 ? peeled.stdout : null };
}

function readTarMember(gzipBytes, memberName) {
  const tar = gunzipSync(gzipBytes);
  for (let offset = 0; offset + 512 <= tar.length;) {
    const name = tar.toString('utf8', offset, offset + 100).replace(/\0.*$/, '');
    if (!name) break;
    const sizeText = tar.toString('utf8', offset + 124, offset + 136).replace(/\0.*$/, '').trim();
    const size = Number.parseInt(sizeText || '0', 8);
    const dataStart = offset + 512;
    if (name === memberName) return tar.toString('utf8', dataStart, dataStart + size);
    offset += 512 + Math.ceil(size / 512) * 512;
  }
  throw new Error(`tar 缺少成员：${memberName}`);
}

function readPackageArtifacts(rootDir, packageEntries, manifestByPath, reasons) {
  const actual = [];
  for (const entry of packageEntries ?? []) {
    try {
      if (!String(entry?.path ?? '').startsWith('dist/_artifacts/')) throw new Error('package tarball 必须位于 dist/_artifacts');
      const file = readRegular(rootDir, entry.path);
      const metadata = JSON.parse(readTarMember(file.bytes, 'package/package.json'));
      const manifestArtifact = manifestByPath.get(entry.path);
      if (!manifestArtifact) reasons.push(`package tarball 不在 artifact manifest：${entry.path}`);
      else {
        if (manifestArtifact.sha256 !== file.sha256) reasons.push(`package tarball 与 manifest sha256 不一致：${entry.path}`);
        if (manifestArtifact.sizeBytes !== file.sizeBytes) reasons.push(`package tarball 与 manifest sizeBytes 不一致：${entry.path}`);
      }
      actual.push({
        path: entry.path,
        name: metadata.name,
        version: metadata.version,
        metadata: { name: metadata.name, version: metadata.version },
        sha256: file.sha256,
        sizeBytes: file.sizeBytes,
      });
    } catch (error) {
      reasons.push(`package tarball readback 失败：${entry?.path ?? 'missing'}：${error.message}`);
    }
  }
  return actual;
}

function deriveExpectedPackageArtifacts(version, plan, packageArtifacts, manifestByPath, reasons) {
  const expectedByPath = new Map(packageArtifacts.map((artifact) => [artifact.path, artifact]));
  for (const spec of plan?.packageSpecs ?? []) {
    const path = `dist/_artifacts/${spec.artifactPath}`;
    const actual = expectedByPath.get(path);
    if (!actual) {
      reasons.push(`SDK package plan 预期 package 未在 artifact manifest：${path}`);
      continue;
    }
    if (actual.name !== spec.name || actual.version !== version) reasons.push(`SDK package descriptor metadata 不匹配：${path}`);
  }
  return [...expectedByPath.values()];
}

function readConsumerReceipt(rootDir, evidence, label, reasons) {
  try {
    const file = readJson(rootDir, evidence.path);
    const digest = canonicalReceiptDigest(file.value);
    if (digest !== evidence.sha256) reasons.push(`${label} receipt canonical digest 与 archive receipt 不一致`);
    return { ...file, digest, raw: file.raw };
  } catch (error) {
    reasons.push(`${label} receipt readback 失败：${error.message}`);
    return null;
  }
}

export function runPostPublishReadback({
  version = RELEASE_VERSION,
  rootDir = repoRoot,
  remote = false,
  remoteAdapter = null,
  finalVerifier = verifyFinalReleaseBinding,
  gitRunner = runGit,
} = {}) {
  const root = safeRoot(rootDir);
  const reasons = [];
  const final = finalVerifier({ version, rootDir: root });
  if (final.status !== 'GO') return { status: 'NO-GO', reasons: [`final archive binding NO-GO：${(final.reasons ?? []).join('；')}`], final };
  const archiveCommit = final.archiveCommit;
  const sourceCommit = final.sourceCommit;
  const tag = readTag(root, `v${version}`, gitRunner);
  let archiveFile;
  let archiveReceipt = null;
  try {
    archiveFile = readJson(root, archiveReceiptPath(version));
    archiveReceipt = archiveFile.value;
  } catch (error) {
    reasons.push(`archive receipt readback 失败：${error.message}`);
  }
  if (archiveReceipt) {
    reasons.push(...validateArchiveReceipt(archiveReceipt, { version, tag: `v${version}`, sourceCommit, archiveCommit, rawText: archiveFile.raw }));
  }
  let manifest = null;
  const manifestByPath = new Map();
  if (archiveReceipt) {
    try {
      const file = readJson(root, `reports/release/${version}/artifact_manifest.json`);
      manifest = file.value;
      for (const artifact of manifest.artifacts ?? []) manifestByPath.set(artifact.path, artifact);
      reasons.push(...validateOfstdArtifactManifest(manifest, { rootDir: root, verifyFiles: true }));
    } catch (error) {
      reasons.push(`artifact manifest readback 失败：${error.message}`);
    }
  }
  let sdkPlan = { status: 'NO-GO', failures: ['SDK package plan readback 未执行'], packageSpecs: [] };
  try {
    sdkPlan = buildOfstdSdkPackagePlan({ version, rootDir: root, artifactRoot: resolve(root, 'dist/_artifacts') });
    reasons.push(...sdkPlan.failures);
  } catch (error) {
    reasons.push(`SDK package plan readback 失败：${error.message}`);
  }
  const manifestPackageEntries = [...manifestByPath.values()].filter((item) => item?.kind === 'package' && String(item.path ?? '').startsWith('dist/_artifacts/'));
  const packageArtifacts = readPackageArtifacts(root, manifestPackageEntries, manifestByPath, reasons);
  const expectedPackageArtifacts = deriveExpectedPackageArtifacts(version, sdkPlan, packageArtifacts, manifestByPath, reasons);
  reasons.push(...validatePackageTarballReadback(packageArtifacts, { version, expected: expectedPackageArtifacts }));
  const sdkFile = readConsumerReceipt(root, { path: sdkReceiptArchivePath(version), sha256: archiveReceipt?.sdkReceiptDigest }, 'SDK', reasons);
  const freshFile = readConsumerReceipt(root, { path: freshReceiptArchivePath(version), sha256: archiveReceipt?.freshReceiptDigest }, 'fresh consumer', reasons);
  const sdkReceipt = sdkFile?.value ?? null;
  const freshReceipt = freshFile?.value ?? null;
  if (sdkReceipt) {
    reasons.push(...receiptContractFailures(sdkReceipt, { type: RECEIPT_TYPES.sdk, commit: sourceCommit }));
    reasons.push(...validateConsumerSmokeReceipt(sdkReceipt, { version, archiveCommit: sourceCommit, expectedDigest: sdkFile.digest, rawText: sdkFile.raw, receiptType: RECEIPT_TYPES.sdk }));
    reasons.push(...verifySdkReceiptReadback({ receipt: sdkReceipt, packageSpecs: sdkPlan.packageSpecs, artifactRoot: resolve(root, 'dist/_artifacts'), deliveryRoot: resolve(root, 'dist/sdk') }).failures);
  }
  if (freshReceipt) {
    reasons.push(...receiptContractFailures(freshReceipt, { type: RECEIPT_TYPES.fresh, commit: sourceCommit }));
    reasons.push(...validateConsumerSmokeReceipt(freshReceipt, { version, archiveCommit: sourceCommit, expectedDigest: freshFile.digest, rawText: freshFile.raw, receiptType: RECEIPT_TYPES.fresh }));
    reasons.push(...verifyFreshOfflineConsumerReceipt({ receipt: freshReceipt, expectedCommit: sourceCommit, root, artifactRoot: resolve(root, 'dist/_artifacts'), deliveryRoot: resolve(root, 'dist/sdk') }));
  }
  reasons.push(...validatePostPublishEvidence({
    version,
    tag,
    archiveCommit,
    sourceCommit,
    worktreeStatus: '',
    archiveReceipt,
    archiveReceiptRaw: archiveFile?.raw,
    packageArtifacts,
    expectedPackageArtifacts,
    archiveTree: final.archiveTree,
    requiredArchiveDigest: final.requiredArchiveDigest,
    releaseBinding: final.releaseBinding,
    sdkReceipt,
    sdkReceiptRaw: sdkFile?.raw,
    freshReceipt,
    freshReceiptRaw: freshFile?.raw,
    sdkReceiptDigest: sdkFile?.digest,
    freshReceiptDigest: freshFile?.digest,
    remote,
  }));
  if (remote) {
    if (typeof remoteAdapter !== 'function') reasons.push('remote=true 必须显式注入 remoteAdapter；本轮不执行网络检查');
    else {
      const remoteResult = remoteAdapter({ version, tag: tag.name, archiveCommit, sourceCommit });
      if (remoteResult?.status !== 'GO') reasons.push(`remote adapter readback NO-GO：${remoteResult?.reason ?? '未通过'}`);
    }
  }
  return { status: reasons.length === 0 ? 'GO' : 'NO-GO', reasons: [...new Set(reasons)], final, tag, readOnly: true, remoteExecuted: remote };
}

export function main(argv = process.argv.slice(2)) {
  try {
    const args = parseArgs(argv);
    if (args.help) {
      console.log('用法：node tests/ofstd/release/check-post-publish.mjs --version 1.0.0 [--remote]');
      return 0;
    }
    const result = runPostPublishReadback(args);
    const text = `${JSON.stringify(sortKeysDeep(result), null, 2)}\n`;
    if (result.status === 'GO') console.log(text);
    else console.error(text);
    return result.status === 'GO' ? 0 : 1;
  } catch (error) {
    console.error(`${JSON.stringify({ status: 'NO-GO', reasons: [error.message], readOnly: true }, null, 2)}\n`);
    return 1;
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) process.exitCode = main();
