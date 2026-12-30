// OFSTD post-publish readback 的唯一纯模型：只验证已读回的本地 receipt、tag 与制品观察值。
import { calculateReceiptDigest } from './receipt-contract.mjs';
import { validateArchiveReceiptBinding } from './release-binding.mjs';

const COMMIT_PATTERN = /^[0-9a-f]{40}$/;
const DIGEST_PATTERN = /^[0-9a-f]{64}$/;

function isCommit(value) {
  return COMMIT_PATTERN.test(value ?? '') && !/^0{40}$/.test(value);
}

function isDigest(value) {
  return DIGEST_PATTERN.test(value ?? '');
}

function addReason(reasons, reason) {
  if (!reasons.includes(reason)) reasons.push(reason);
}

function isSafeRelativePath(value) {
  return typeof value === 'string'
    && value.length > 0
    && !value.startsWith('/')
    && !/^[A-Za-z]:[\\/]/.test(value)
    && !value.split(/[\\/]/).includes('..');
}

export function canonicalReceiptDigest(receipt) {
  return calculateReceiptDigest(receipt);
}

export function validateCanonicalReceipt(receipt, { label = 'receipt', rawText, requireDigest = true } = {}) {
  const reasons = [];
  if (!receipt || typeof receipt !== 'object' || Array.isArray(receipt)) {
    return [`${label} 缺失或不是 JSON 对象`];
  }
  if (requireDigest && (!isDigest(receipt.receiptDigest) || receipt.receiptDigest !== canonicalReceiptDigest(receipt))) {
    addReason(reasons, `${label} receiptDigest 不是 canonical payload 摘要`);
  }
  return reasons;
}

export function validateArchiveReceipt(receipt, {
  version,
  sourceCommit,
  archiveTree,
  requiredArchiveDigest,
  releaseBinding,
  rawText,
} = {}) {
  const reasons = validateCanonicalReceipt(receipt, { label: 'archive receipt', rawText });
  reasons.push(...validateArchiveReceiptBinding(receipt, { version, sourceCommit, archiveTree, requiredArchiveDigest, releaseBinding }));
  return [...new Set(reasons)];
}

export function validatePackageTarballReadback(actualArtifacts, { version, expected = actualArtifacts } = {}) {
  const reasons = [];
  if (!Array.isArray(actualArtifacts) || actualArtifacts.length === 0) return ['package tarball readback 为空'];
  if (!Array.isArray(expected) || expected.length !== actualArtifacts.length) {
    addReason(reasons, 'package tarball readback 数量与 archive receipt 不一致');
  }
  const expectedByPath = new Map((expected ?? []).map((item) => [item?.path, item]));
  const seen = new Set();
  for (const artifact of actualArtifacts) {
    const path = artifact?.path;
    if (!isSafeRelativePath(path) || !path.endsWith('.tgz')) {
      addReason(reasons, `package tarball path 无效：${String(path)}`);
      continue;
    }
    if (seen.has(path)) addReason(reasons, `package tarball path 重复：${path}`);
    seen.add(path);
    const expectedArtifact = expectedByPath.get(path);
    if (!expectedArtifact) {
      addReason(reasons, `package tarball 未在 archive receipt 登记：${path}`);
      continue;
    }
    for (const field of ['sha256', 'sizeBytes', 'name', 'version']) {
      if (artifact[field] !== expectedArtifact[field]) addReason(reasons, `package tarball ${field} 与 archive receipt 不一致：${path}`);
    }
    if (!isDigest(artifact.sha256)) addReason(reasons, `package tarball sha256 无效：${path}`);
    if (!Number.isInteger(artifact.sizeBytes) || artifact.sizeBytes < 0) addReason(reasons, `package tarball sizeBytes 无效：${path}`);
    if (artifact.version !== version || artifact.metadata?.version !== version) addReason(reasons, `package tarball metadata version 不一致：${path}`);
    if (typeof artifact.name !== 'string' || artifact.metadata?.name !== artifact.name) addReason(reasons, `package tarball metadata name 不一致：${path}`);
  }
  for (const artifact of expected ?? []) if (!seen.has(artifact?.path)) addReason(reasons, `archive receipt package tarball 缺少 readback：${artifact?.path}`);
  return [...new Set(reasons)];
}

export function validateConsumerSmokeReceipt(receipt, {
  version,
  archiveCommit,
  expectedDigest,
  rawText,
  receiptType = 'consumer-smoke-receipt',
} = {}) {
  const reasons = validateCanonicalReceipt(receipt, { label: 'consumer smoke receipt', rawText, requireDigest: true });
  if (receipt?.receiptType !== receiptType) addReason(reasons, `consumer receiptType 不正确：期望 ${receiptType}`);
  if (receipt?.status !== 'GO') addReason(reasons, 'consumer smoke receipt status 必须为 GO');
  if (receipt?.version !== version) addReason(reasons, 'consumer smoke receipt version 不一致');
  const receiptCommit = receipt?.commit ?? receipt?.sourceCommit;
  if (receiptCommit !== archiveCommit) addReason(reasons, 'consumer receipt commit 未绑定 expected source/archive commit');
  if ((receipt?.worktreeStatus ?? receipt?.sourceWorktreeStatus ?? '') !== ''
    || (receipt?.finalWorktreeStatus ?? '') !== '') addReason(reasons, 'consumer receipt 必须绑定 clean source/archive');
  const canonicalDigest = canonicalReceiptDigest(receipt);
  if (expectedDigest && canonicalDigest !== expectedDigest) addReason(reasons, 'consumer smoke receipt digest 与 archive receipt 不一致');
  return [...new Set(reasons)];
}

export function validatePostPublishEvidence({
  version,
  tag,
  archiveCommit,
  sourceCommit,
  worktreeStatus,
  archiveReceipt,
  archiveReceiptRaw,
  archiveTree,
  requiredArchiveDigest,
  releaseBinding,
  packageArtifacts,
  expectedPackageArtifacts,
  sdkReceipt,
  sdkReceiptRaw,
  freshReceipt,
  freshReceiptRaw,
  sdkReceiptDigest,
  freshReceiptDigest,
  remote = false,
} = {}) {
  const reasons = [];
  if (remote) addReason(reasons, 'remote registry/deploy readback 未执行：本地 checker 需要保持默认只读');
  if (!tag || tag.type !== 'tag') addReason(reasons, '缺少 annotated tag');
  if (tag?.name !== `v${version}`) addReason(reasons, 'annotated tag version 不一致');
  if (tag?.commit !== archiveCommit) addReason(reasons, 'annotated tag commit 未指向 archive F');
  if (!isCommit(sourceCommit)) addReason(reasons, 'source S commit 无效');
  if (!isCommit(archiveCommit)) addReason(reasons, 'archive F commit 无效');
  if (sourceCommit === archiveCommit) addReason(reasons, 'source S 与 archive F 必须不同');
  if (worktreeStatus !== '') addReason(reasons, 'archive F checkout 必须 clean');
  reasons.push(...validateArchiveReceipt(archiveReceipt, {
    version,
    sourceCommit,
    archiveTree,
    requiredArchiveDigest,
    releaseBinding,
    rawText: archiveReceiptRaw,
  }));
  reasons.push(...validatePackageTarballReadback(packageArtifacts, {
    version,
    expected: expectedPackageArtifacts ?? archiveReceipt?.packages,
  }));
  reasons.push(...validateConsumerSmokeReceipt(sdkReceipt, {
    version,
    archiveCommit: sourceCommit,
    expectedDigest: sdkReceiptDigest ?? archiveReceipt?.sdkReceipt?.sha256,
    rawText: sdkReceiptRaw,
    receiptType: 'sdk-package-receipt',
  }));
  reasons.push(...validateConsumerSmokeReceipt(freshReceipt, {
    version,
    archiveCommit: sourceCommit,
    expectedDigest: freshReceiptDigest ?? archiveReceipt?.freshReceipt?.sha256,
    rawText: freshReceiptRaw,
    receiptType: 'fresh-offline-consumers-receipt',
  }));
  return [...new Set(reasons)];
}
