import assert from 'node:assert/strict';
import { existsSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { relative, resolve, sep } from 'node:path';

import { sortKeysDeep } from '../../../scripts/release/lib/release-utils.mjs';
import {
  CONTRACT_RECEIPT_PATH,
  validateCandidateManifest,
  validateContractTransition,
} from './contractReceiptModel.mjs';
import {
  OFSTD_RECEIPT_PATH,
  validateOfstdTransition,
} from './ofstdReceiptModel.mjs';
import { inspectFailedCandidateSuccessor } from './failedCandidateSuccessor.mjs';

export const CANDIDATE_MANIFEST_PATH = 'reports/migrations/v2/candidate-manifest.json';

// WHY：候选写入前的 revision 分类属于 transition，不得由 materializer 另行判断 current 状态。
export function inspectCandidateMaterializationStart({
  root,
  sourceRoot = root,
  currentGenerationRunId,
  currentContractTestEvidenceDigest = null,
  restartReason,
  failedParentRoot = null,
}) {
  if (failedParentRoot !== null) {
    assert.equal(restartReason, null, 'failed successor 不得混用 protected-input restart');
    return inspectFailedCandidateSuccessor({ root, sourceRoot, failedParentRoot });
  }
  const manifestPath = resolve(root, CANDIDATE_MANIFEST_PATH);
  assertContained(root, manifestPath);
  if (!existsSync(manifestPath)) {
    assert.equal(restartReason, null, '不存在 current manifest 时不得声明 protected-input restart');
    return Object.freeze({ kind: 'initial-r1', parentManifestDigest: null });
  }
  const currentManifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  validateCandidateManifest(currentManifest, { allowHistoricalEvidence: restartReason === 'protected-input-change' });
  if (currentManifest.status === 'contract-candidate-pending-core') {
    assert.equal(currentManifest.parentCandidateId ?? null, null,
      'failed successor pending-R1 禁止省略 failedParentRoot 重复物化或清空亲缘');
    assert.equal(restartReason, null, 'pending-core current manifest 不接受 protected-input restart');
    return Object.freeze({ kind: 'replace-pending-r1', parentManifestDigest: null });
  }
  return prepareProtectedInputCandidateRestart({
    root,
    currentManifest,
    currentGenerationRunId,
    currentContractTestEvidenceDigest,
    restartReason,
    sourceRoot,
  });
}

export function prepareProtectedInputCandidateRestart({
  root,
  currentManifest,
  currentGenerationRunId,
  currentContractTestEvidenceDigest = null,
  restartReason,
  sourceRoot = root,
}) {
  assert.equal(restartReason, 'protected-input-change', 'candidate restart 必须显式声明 protected-input-change');
  validateCandidateManifest(currentManifest, { allowHistoricalEvidence: true });
  assert.ok(['contract-green', 'ofstd-green'].includes(currentManifest.status),
    'protected-input restart 只允许从完整 contract r2 或 OFSTD r3 开始');
  const isOfstdGreen = currentManifest.status === 'ofstd-green';
  assert.equal(currentManifest.manifestRevision, isOfstdGreen ? 3 : 2,
    `protected-input restart 的 ${currentManifest.status} revision 无效`);
  assert.equal(currentManifest.candidateId, null, '已分配 candidateId 的链不得回退到 pending-core');
  assert.match(currentGenerationRunId ?? '', /^[0-9a-f]{64}$/, 'current Generator run 无效');
  if (currentContractTestEvidenceDigest !== null) {
    assert.match(currentContractTestEvidenceDigest, /^[0-9a-f]{64}$/, 'current contract test evidence digest 无效');
  }

  const receiptPath = resolve(root, CONTRACT_RECEIPT_PATH);
  const supersededReceiptPath = `${receiptPath}.superseded-${currentManifest.manifestDigest}`;
  assertContained(root, receiptPath);
  assertContained(root, supersededReceiptPath);
  assert.equal(existsSync(receiptPath), true, '完整 r2 缺少 contract receipt，拒绝 restart');
  assert.equal(existsSync(supersededReceiptPath), false, '已存在同一 r2 的 superseded receipt，拒绝覆盖');
  const receipt = JSON.parse(readFileSync(receiptPath, 'utf8'));
  assert.ok(isCompleteReceipt(receipt), 'protected-input restart 只接受完整 r2 receipt');
  let contractCandidate = currentManifest;
  let ofstdReceiptPath = null;
  let supersededOfstdReceiptPath = null;
  if (isOfstdGreen) {
    ofstdReceiptPath = resolve(root, OFSTD_RECEIPT_PATH);
    supersededOfstdReceiptPath = `${ofstdReceiptPath}.superseded-${currentManifest.manifestDigest}`;
    assertContained(root, ofstdReceiptPath);
    assertContained(root, supersededOfstdReceiptPath);
    assert.equal(existsSync(ofstdReceiptPath), true, '完整 OFSTD r3 缺少 OFSTD receipt，拒绝 restart');
    assert.equal(existsSync(supersededOfstdReceiptPath), false,
      '已存在同一 OFSTD r3 的 superseded receipt，拒绝覆盖');
    const ofstdReceipt = JSON.parse(readFileSync(ofstdReceiptPath, 'utf8'));
    validateOfstdTransition({
      candidate: currentManifest,
      receipt: ofstdReceipt,
      contractReceipt: receipt,
      root,
      sourceRoot,
      allowHistoricalEvidence: true,
      allowHistoricalPerformance: true,
    });
    contractCandidate = ofstdReceipt.previousManifestSnapshot;
  } else {
    assert.equal(currentManifest.semanticCoreEvidence, null, 'contract r2 不得携带 Core evidence');
  }
  validateContractTransition({ candidate: contractCandidate, receipt, root, sourceRoot, allowHistoricalEvidence: true });
  const generatorRunChanged = currentManifest.generationRunId !== currentGenerationRunId;
  const storedContractTestEvidenceDigest = receipt.testEvidence?.recordDigest ?? null;
  const contractTestEvidenceChanged = currentContractTestEvidenceDigest !== null
    && storedContractTestEvidenceDigest !== currentContractTestEvidenceDigest;
  assert.equal(generatorRunChanged || contractTestEvidenceChanged, true,
    'protected-input restart 必须由新的 Generator run 或 canonical test evidence digest 触发');
  return Object.freeze({
    kind: 'protected-input-restart',
    parentManifestDigest: currentManifest.manifestDigest,
    receiptPath,
    supersededReceiptPath,
    ofstdReceiptPath,
    supersededOfstdReceiptPath,
  });
}

export function writeProtectedInputCandidateRestart({ root, pendingCandidate, transition }) {
  assert.equal(transition?.kind, 'protected-input-restart', 'protected-input restart transition 无效');
  validateCandidateManifest(pendingCandidate);
  assert.equal(pendingCandidate.status, 'contract-candidate-pending-core', 'restart 输出必须是 pending-core');
  assert.equal(pendingCandidate.manifestRevision, 1, 'restart 输出必须重建 r1');
  assert.equal(pendingCandidate.previousManifestDigest, null, 'restart r1 不得伪造同链 predecessor');
  assert.equal(pendingCandidate.parentManifestDigest, transition.parentManifestDigest,
    'restart r1 必须以 parentManifestDigest 指向失效 r2');
  const manifestPath = resolve(root, CANDIDATE_MANIFEST_PATH);
  assertContained(root, manifestPath);
  const current = JSON.parse(readFileSync(manifestPath, 'utf8'));
  assert.equal(current.manifestDigest, transition.parentManifestDigest, 'restart 前 current r2 已漂移');
  const receiptMoves = [
    [transition.receiptPath, transition.supersededReceiptPath],
    ...(transition.ofstdReceiptPath === null
      ? []
      : [[transition.ofstdReceiptPath, transition.supersededOfstdReceiptPath]]),
  ];
  for (const [source] of receiptMoves) assert.equal(existsSync(source), true, 'restart 前 receipt 已缺失');
  const moved = [];
  try {
    for (const [source, destination] of receiptMoves) {
      renameSync(source, destination);
      moved.push([source, destination]);
    }
    writeAtomically(root, manifestPath, canonicalText(pendingCandidate));
  } catch (error) {
    for (const [source, destination] of moved.reverse()) {
      if (!existsSync(source) && existsSync(destination)) renameSync(destination, source);
    }
    throw error;
  }
}

export function inspectContractTransition({
  root,
  sourceRoot = root,
  currentManifest,
  pendingCandidate,
  replacementReceipt,
  repairLegacy = false,
}) {
  const receiptPath = resolve(root, CONTRACT_RECEIPT_PATH);
  assertContained(root, receiptPath);
  if (currentManifest.status === 'contract-candidate-pending-core') {
    assert.equal(repairLegacy, false, 'pending-core manifest 不接受 legacy repair 参数');
    validateCandidateManifest(currentManifest);
    assert.deepEqual(currentManifest, pendingCandidate, 'contract transition pending-core 输入与当前链不一致');
    assert.equal(existsSync(receiptPath), false, 'pending-core manifest 不得已有 contract receipt');
    return Object.freeze({ kind: 'create' });
  }

  assert.equal(currentManifest.status, 'contract-green', 'contract transition 当前 manifest 状态无效');
  assert.equal(currentManifest.manifestRevision, 2, 'contract transition 只允许 r2 receipt');
  assert.equal(existsSync(receiptPath), true, 'contract-green manifest 缺少 receipt，拒绝覆盖');
  const existingReceipt = JSON.parse(readFileSync(receiptPath, 'utf8'));
  if (isCompleteReceipt(existingReceipt)) {
    assert.equal(repairLegacy, false, '完整 r2 receipt 不接受 legacy repair 参数');
    validateContractTransition({ candidate: currentManifest, receipt: existingReceipt, root, sourceRoot });
    assert.deepEqual(existingReceipt.previousManifestSnapshot, pendingCandidate,
      '已签 r2 的 predecessor snapshot 与当前 r1 不一致');
    assert.deepEqual(existingReceipt, replacementReceipt,
      '已签 r2 的 evidence/digest/source 已变化；拒绝同 revision 覆盖');
    return Object.freeze({ kind: 'already-current', candidate: currentManifest, receipt: existingReceipt });
  }

  assert.notEqual(existingReceipt?.schemaVersion, 'ofsl-v2-contract-receipt-2',
    'schema2 receipt 缺少 predecessor snapshot，拒绝 legacy repair');
  assert.equal(repairLegacy, true,
    'legacy receipt 仅允许显式 --repair-legacy-contract-receipt 原位修复');
  assert.equal(existingReceipt?.schemaVersion, 'ofsl-v2-contract-receipt-1',
    'legacy repair 仅接受 schema ofsl-v2-contract-receipt-1');
  assert.equal(Object.hasOwn(existingReceipt ?? {}, 'previousManifestSnapshot'), false,
    'legacy repair receipt 不得携带 predecessor snapshot');
  assertLegacyRepairable({ currentManifest, pendingCandidate, existingReceipt });
  return Object.freeze({ kind: 'repair-legacy' });
}

export function writeContractTransition({ root, receipt, manifest, transition }) {
  assert.notEqual(transition?.kind, 'already-current', '完整 r2 不得再次写入');
  const receiptText = canonicalText(receipt);
  const manifestText = canonicalText(manifest);
  assert.ok(Buffer.byteLength(receiptText, 'utf8') < 40_000, 'contract receipt 超过40K');
  assert.ok(Buffer.byteLength(manifestText, 'utf8') < 40_000, 'contract manifest 超过40K');
  const receiptPath = resolve(root, CONTRACT_RECEIPT_PATH);
  const manifestPath = resolve(root, CANDIDATE_MANIFEST_PATH);
  assertContained(root, receiptPath);
  assertContained(root, manifestPath);
  writeAtomically(root, receiptPath, receiptText);
  writeAtomically(root, manifestPath, manifestText);
}

// WHY：受控重建只服务本地未提交 r2 修复，不能成为正常 CLI 的同 revision 覆盖入口。
export function prepareContractReceiptPrecommitRebuild({ root }) {
  const manifestPath = resolve(root, CANDIDATE_MANIFEST_PATH);
  const receiptPath = resolve(root, CONTRACT_RECEIPT_PATH);
  const parkedReceiptPath = `${receiptPath}.precommit-rebuild`;
  assertContained(root, manifestPath);
  assertContained(root, receiptPath);
  assertContained(root, parkedReceiptPath);
  assert.equal(existsSync(parkedReceiptPath), false, '遗留 precommit receipt 暂存文件，拒绝覆盖');
  const currentManifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  const receipt = JSON.parse(readFileSync(receiptPath, 'utf8'));
  assert.ok(isCompleteReceipt(receipt), '仅完整 r2 receipt 可受控回退');
  validateContractTransition({
    candidate: currentManifest,
    receipt,
    root,
    allowHistoricalEvidence: true,
  });
  const pendingCandidate = receipt.previousManifestSnapshot;
  validateCandidateManifest(pendingCandidate);
  assert.equal(pendingCandidate.status, 'contract-candidate-pending-core', 'precommit predecessor 必须为 pending-core/r1');
  assert.equal(pendingCandidate.manifestRevision, 1, 'precommit predecessor 必须为 r1');
  for (const [label, value] of [
    ['current sourceCommit', currentManifest.sourceCommit],
    ['current candidateId', currentManifest.candidateId],
    ['r1 sourceCommit', pendingCandidate.sourceCommit],
    ['r1 candidateId', pendingCandidate.candidateId],
  ]) assert.equal(value, null, `${label} 非 null，拒绝本地受控回退`);

  const pendingText = canonicalText(pendingCandidate);
  try {
    renameSync(receiptPath, parkedReceiptPath);
    writeAtomically(root, manifestPath, pendingText);
    unlinkSync(parkedReceiptPath);
  } catch (error) {
    if (!existsSync(receiptPath) && existsSync(parkedReceiptPath)) renameSync(parkedReceiptPath, receiptPath);
    throw error;
  }
  return Object.freeze({
    restoredManifestDigest: pendingCandidate.manifestDigest,
    replacedReceiptDigest: receipt.receiptDigest,
  });
}

function isCompleteReceipt(receipt) {
  return receipt?.schemaVersion === 'ofsl-v2-contract-receipt-2'
    && Object.hasOwn(receipt, 'previousManifestSnapshot');
}

function assertLegacyRepairable({ currentManifest, pendingCandidate, existingReceipt }) {
  validateCandidateManifest(currentManifest);
  assert.equal(currentManifest.semanticCoreEvidence, null, '已有 Core evidence 的 receipt 不得被恢复性修复');
  assert.equal(currentManifest.candidateId, null, '已分配 candidateId 的 receipt 不得被恢复性修复');
  for (const key of [
    'generationRunId', 'sourceTreeDigest', 'aggregateArtifactDigest', 'aggregateIdlDigest', 'aggregateSourceDigest',
  ]) assert.equal(currentManifest[key], pendingCandidate[key], `旧 r2 上游输入漂移：${key}`);
  assert.deepEqual(currentManifest.targetDecisions, pendingCandidate.targetDecisions, '旧 r2 target 输入漂移');
  assert.deepEqual(currentManifest.targetReadback, pendingCandidate.targetReadback, '旧 r2 readback 输入漂移');
  assert.equal(currentManifest.caseAllocation?.path, pendingCandidate.caseAllocation.path,
    '旧 r2 case allocation 路径漂移');
  assert.equal(existingReceipt?.schemaVersion, 'ofsl-v2-contract-receipt-1',
    '仅 schema1 且缺 predecessor snapshot 的 legacy receipt 可修复');
  assert.equal(Object.hasOwn(existingReceipt ?? {}, 'previousManifestSnapshot'), false,
    '仅 schema1 且缺 predecessor snapshot 的 legacy receipt 可修复');
}

function canonicalText(value) {
  return `${JSON.stringify(sortKeysDeep(value), null, 2)}\n`;
}

function writeAtomically(root, path, text) {
  const staged = `${path}.pending`;
  assertContained(root, staged);
  if (existsSync(staged)) unlinkSync(staged);
  writeFileSync(staged, text, 'utf8');
  renameSync(staged, path);
}

function assertContained(root, path) {
  const relation = relative(resolve(root), resolve(path));
  assert.ok(relation === '' || (relation !== '..' && !relation.startsWith(`..${sep}`)), `candidate path 越界：${path}`);
}
