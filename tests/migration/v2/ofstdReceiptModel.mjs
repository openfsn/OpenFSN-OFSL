import assert from 'node:assert/strict';

import { sha256OfCanonicalJson } from '../../../scripts/release/lib/release-utils.mjs';
import { validateLocalPerformanceEvidence } from './localPerformanceAcceptance.mjs';
import {
  CONTRACT_RECEIPT_PATH,
  validateCandidateManifest,
  validateContractTransition,
} from './contractReceiptModel.mjs';

export const OFSTD_RECEIPT_PATH = 'reports/migrations/v2/ofstd-receipt.json';

const DIGEST = /^[0-9a-f]{64}$/;

export function createOfstdReceipt({ candidate, contractReceipt, evidence, root = process.cwd(), sourceRoot = root }) {
  validateContractTransition({ candidate, receipt: contractReceipt, root, sourceRoot });
  validateEvidence(evidence, candidate, { root, sourceRoot, producerOutputRoot: root });

  const coverage = {
    contractUnitCount: evidence.bindings.unitCount,
    publicMethodCount: evidence.bindings.publicMethodCount,
    sharedVectorCount: evidence.bindings.sharedVectorCount,
    nativeVectorCount: evidence.bindings.nativeVectorCount,
    wasmVectorCount: evidence.bindings.wasmVectorCount,
    skippedVectorCount: evidence.bindings.skippedVectorCount,
    wave1TargetRowCount: evidence.wave1.targetRowCount,
    wave2TargetRowCount: evidence.wave2.targetRowCount,
    aggregateTargetRowCount: evidence.aggregate.targetRowCount,
    aggregateDeletedMethodCount: evidence.aggregate.deletedMethodCount,
    sourceCoverage: {
      pathCount: evidence.sourceCoverage.pathCount,
      digest: evidence.sourceCoverage.digest,
    },
  };
  const coverageDigest = sha256OfCanonicalJson(coverage);
  const semanticCoreEvidence = {
    schemaVersion: evidence.schemaVersion,
    scope: 'ofstd',
    sourceCoverageDigest: evidence.sourceCoverage.digest,
    wave1ResultDigest: evidence.wave1.resultDigest,
    wave2ResultDigest: evidence.wave2.resultDigest,
    aggregateResultDigest: evidence.aggregate.resultDigest,
    bindingResultDigest: evidence.bindings.resultDigest,
  };
  const receipt = {
    schemaVersion: 'ofsl-v2-ofstd-receipt-1',
    receiptName: 'OFSTD_GREEN',
    status: 'ofstd-green',
    migrationRunId: candidate.migrationRunId,
    candidateManifest: {
      path: 'reports/migrations/v2/candidate-manifest.json',
      manifestDigest: candidate.manifestDigest,
      manifestRevision: candidate.manifestRevision,
    },
    previousManifestDigest: candidate.manifestDigest,
    previousManifestSnapshot: candidate,
    contractReceipt: {
      path: CONTRACT_RECEIPT_PATH,
      receiptDigest: contractReceipt.receiptDigest,
      coverageDigest: contractReceipt.coverageDigest,
    },
    subReceipts: {
      wave1: evidence.wave1,
      wave2: evidence.wave2,
    },
    aggregateEvidence: evidence.aggregate,
    bindingEvidence: evidence.bindings,
    performanceEvidence: evidence.performance,
    ...(evidence.caseExecutionEvidence ? { caseExecutionEvidence: evidence.caseExecutionEvidence } : {}),
    coverage,
    coverageDigest,
    semanticCoreEvidence,
  };
  return { ...receipt, receiptDigest: sha256OfCanonicalJson(receipt) };
}

export function transitionCandidateToOfstdGreen({ candidate, receipt, root = process.cwd(), sourceRoot = root,
  allowHistoricalPerformance = false }) {
  validateOfstdReceipt(receipt, {
    candidate,
    contractReceipt: null,
    validateContractReceipt: false,
    root,
    sourceRoot,
    allowHistoricalPerformance,
  });
  const { manifestDigest: _previousDigest, ...candidateBody } = candidate;
  const requiredProfiles = candidate.requiredProfiles.map((profile) => (
    profile.profile === 'ofstd'
      ? {
        ...profile,
        stage: 'ofstd-green',
        result: 'semantic-core-accepted',
        digest: sha256OfCanonicalJson({
          contractDigest: profile.digest,
          ofstdCoverageDigest: receipt.coverageDigest,
        }),
      }
      : profile
  ));
  assert.equal(requiredProfiles.filter((profile) => profile.stage === 'ofstd-green').length, 1,
    'OFSTD transition 必须且只能推进 ofstd profile');
  const next = {
    ...candidateBody,
    status: 'ofstd-green',
    manifestRevision: candidate.manifestRevision + 1,
    previousManifestDigest: candidate.manifestDigest,
    requiredProfiles,
    receiptCoverageDigestMap: {
      ...candidate.receiptCoverageDigestMap,
      ofstd: receipt.coverageDigest,
    },
    receipts: {
      ...candidate.receipts,
      ofstdReceipt: {
        path: OFSTD_RECEIPT_PATH,
        receiptDigest: receipt.receiptDigest,
      },
    },
    semanticCoreEvidence: {
      ...receipt.semanticCoreEvidence,
      coverageDigest: receipt.coverageDigest,
      receiptDigest: receipt.receiptDigest,
      receiptPath: OFSTD_RECEIPT_PATH,
    },
  };
  return { ...next, manifestDigest: sha256OfCanonicalJson(next) };
}

export function validateOfstdReceipt(receipt, {
  candidate,
  contractReceipt,
  validateContractReceipt = true,
  root = process.cwd(),
  sourceRoot = root,
  allowHistoricalEvidence = false,
  allowHistoricalPerformance = false,
} = {}) {
  assert.equal(receipt?.schemaVersion, 'ofsl-v2-ofstd-receipt-1', 'OFSTD receipt schemaVersion 无效');
  assert.equal(receipt?.receiptName, 'OFSTD_GREEN', 'OFSTD receipt 名称无效');
  assert.equal(receipt?.status, 'ofstd-green', 'OFSTD receipt status 无效');
  assertDigest(receipt?.receiptDigest, 'OFSTD receipt digest');
  assert.equal(receipt.receiptDigest, sha256OfCanonicalJson(withoutField(receipt, 'receiptDigest')),
    'OFSTD receipt digest 漂移');
  assertDigest(receipt?.coverageDigest, 'OFSTD coverage digest');
  assert.equal(receipt.coverageDigest, sha256OfCanonicalJson(receipt.coverage), 'OFSTD coverage digest 漂移');
  assert.equal(receipt.subReceipts?.wave1?.receiptName, 'OFSTD_WAVE1_GREEN',
    'OFSTD receipt 缺少 OFSTD_WAVE1_GREEN');
  assert.equal(receipt.subReceipts?.wave2?.receiptName, 'OFSTD_WAVE2_GREEN',
    'OFSTD receipt 缺少 OFSTD_WAVE2_GREEN');
  validateEvidence({
    schemaVersion: receipt.semanticCoreEvidence?.schemaVersion,
    migrationRunId: receipt.migrationRunId,
    sourceCoverage: receipt.coverage?.sourceCoverage,
    wave1: receipt.subReceipts.wave1,
    wave2: receipt.subReceipts.wave2,
    aggregate: receipt.aggregateEvidence,
    bindings: receipt.bindingEvidence,
    performance: receipt.performanceEvidence,
    caseExecutionEvidence: receipt.caseExecutionEvidence,
  }, candidate, { allowHistoricalPerformance, root, sourceRoot });
  assert.equal(receipt.previousManifestDigest, candidate.manifestDigest,
    'OFSTD receipt predecessor digest 漂移');
  assert.deepEqual(receipt.previousManifestSnapshot, candidate,
    'OFSTD receipt predecessor snapshot 漂移');
  assert.equal(receipt.candidateManifest?.manifestRevision, 2, 'OFSTD receipt 只能承接 contract r2');
  assert.equal(receipt.candidateManifest?.manifestDigest, candidate.manifestDigest,
    'OFSTD receipt candidate digest 漂移');
  assert.equal(receipt.contractReceipt?.path, CONTRACT_RECEIPT_PATH, 'OFSTD receipt contract path 无效');
  assert.equal(receipt.contractReceipt?.receiptDigest, candidate.receipts.contractReceipt?.receiptDigest,
    'OFSTD receipt contract digest 未绑定 candidate r2');
  if (validateContractReceipt) {
    assert.ok(contractReceipt, 'OFSTD receipt 验证缺少 contract receipt');
    validateContractTransition({ candidate, receipt: contractReceipt, root, sourceRoot, allowHistoricalEvidence });
    assert.equal(receipt.contractReceipt.receiptDigest, contractReceipt.receiptDigest,
      'OFSTD receipt contract receipt digest 漂移');
    assert.equal(receipt.contractReceipt.coverageDigest, contractReceipt.coverageDigest,
      'OFSTD receipt contract coverage digest 漂移');
  }
}

export function validateOfstdTransition({
  candidate,
  receipt,
  contractReceipt,
  root = process.cwd(),
  sourceRoot = root,
  allowHistoricalEvidence = false,
  allowHistoricalPerformance = false,
}) {
  validateCandidateManifest(candidate, { allowHistoricalEvidence });
  assert.equal(candidate.status, 'ofstd-green', 'OFSTD transition current manifest 必须为 ofstd-green');
  validateOfstdReceipt(receipt, {
    candidate: receipt.previousManifestSnapshot,
    contractReceipt,
    root,
    sourceRoot,
    allowHistoricalEvidence,
    allowHistoricalPerformance,
  });
  assert.deepEqual(candidate, transitionCandidateToOfstdGreen({
    candidate: receipt.previousManifestSnapshot,
    receipt,
    root,
    sourceRoot,
    allowHistoricalPerformance,
  }), 'OFSTD transition 非 append-only r3');
}

function validateEvidence(evidence, candidate, { allowHistoricalPerformance = false,
  root = process.cwd(), sourceRoot = root, producerOutputRoot } = {}) {
  assert.equal(evidence?.schemaVersion, 'ofsl-ofstd-green-evidence-v1', 'OFSTD evidence schemaVersion 无效');
  assert.equal(evidence?.migrationRunId, candidate.migrationRunId, 'OFSTD evidence migrationRunId 漂移');
  assertDigest(evidence?.sourceCoverage?.digest, 'OFSTD source coverage digest');
  assert.ok(Number.isInteger(evidence.sourceCoverage.pathCount) && evidence.sourceCoverage.pathCount > 0,
    'OFSTD source coverage pathCount 无效');
  assertSubReceipt(evidence.wave1, 'OFSTD_WAVE1_GREEN', 'ofstd-wave1', 70);
  assertSubReceipt(evidence.wave2, 'OFSTD_WAVE2_GREEN', 'ofstd-wave2', 140);
  assert.equal(evidence.wave2.methodAnchorCount, 106, 'OFSTD Wave2 method anchor 必须为106');
  assert.equal(evidence.aggregate?.stage, 'ofstd-aggregate', 'OFSTD aggregate stage 无效');
  assert.equal(evidence.aggregate?.targetRowCount, 42, 'OFSTD aggregate target rows 必须为42');
  assert.equal(evidence.aggregate?.unitCount, 11, 'OFSTD aggregate units 必须为11');
  assert.equal(evidence.aggregate?.deletedMethodCount, 24, 'OFSTD aggregate delete methods 必须为24');
  assertDigest(evidence.aggregate?.resultDigest, 'OFSTD aggregate result digest');
  assert.equal(evidence.bindings?.stage, 'ofstd-bindings', 'OFSTD bindings stage 无效');
  assert.equal(evidence.bindings?.unitCount, 12, 'OFSTD bindings units 必须为12');
  assert.equal(evidence.bindings?.publicMethodCount, 220, 'OFSTD bindings public methods 必须为220');
  assert.equal(evidence.bindings?.sharedVectorCount, 112, 'OFSTD bindings shared vectors 必须为112');
  assert.equal(evidence.bindings?.nativeVectorCount, 102, 'OFSTD bindings Native vectors 必须为102');
  assert.equal(evidence.bindings?.wasmVectorCount, 102, 'OFSTD bindings WASM vectors 必须为102');
  assert.equal(evidence.bindings?.skippedVectorCount, 0, 'OFSTD bindings skipped vectors 必须为0');
  assertDigest(evidence.bindings?.resultDigest, 'OFSTD bindings result digest');
  if (allowHistoricalPerformance && evidence.performance === undefined) return;
  assert.ok(Number.isFinite(evidence.performance?.totalDurationMs) && evidence.performance.totalDurationMs >= 0,
    'OFSTD performance totalDurationMs 无效');
  assert.deepEqual(Object.keys(evidence.performance?.stageDurationsMs ?? {}).sort(),
    ['aggregate', 'bindings', 'wave1', 'wave2'], 'OFSTD performance stageDurationsMs 集合漂移');
  assert.deepEqual(Object.keys(evidence.performance?.stageModes ?? {}).sort(),
    ['aggregate', 'bindings', 'wave1', 'wave2'], 'OFSTD performance stageModes 集合漂移');
  for (const mode of Object.values(evidence.performance.stageModes)) {
    assert.ok(['executed', 'verified-reused'].includes(mode) || (allowHistoricalPerformance && mode === 'readback'),
      `OFSTD performance stage mode 无效：${mode}`);
  }
  validateLocalPerformanceEvidence({ scope: 'ofstd', performance: evidence.performance,
    candidate, currentResults: { bindings: evidence.bindings }, sourceRoot, outputRoot: root,
    caseExecutionEvidence: evidence.caseExecutionEvidence, producerOutputRoot });
}

function assertSubReceipt(receipt, receiptName, stage, targetRowCount) {
  assert.equal(receipt?.receiptName, receiptName, `OFSTD sub-receipt 缺少 ${receiptName}`);
  assert.equal(receipt?.stage, stage, `${receiptName} stage 无效`);
  assert.equal(receipt?.targetRowCount, targetRowCount, `${receiptName} target rows 漂移`);
  assertDigest(receipt?.resultDigest, `${receiptName} result digest`);
}

function assertDigest(value, label) {
  assert.match(value ?? '', DIGEST, `${label} 无效`);
}

function withoutField(value, field) {
  const { [field]: _omitted, ...rest } = value;
  return rest;
}
