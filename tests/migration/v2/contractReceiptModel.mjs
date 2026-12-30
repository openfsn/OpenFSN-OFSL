// 合同回执只在候选链追加；前序快照使 r2 可在脱离工作目录时独立复核。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { sha256OfCanonicalJson } from '../../../scripts/release/lib/release-utils.mjs';
import {
  CASE_ALLOCATION_GRAPH_DIGEST,
  CASE_ROW_COUNT,
  validateCaseAllocationEvidence,
} from './caseAllocationModel.mjs';
import {
  validateCanonicalContractTestEvidence,
  validateContractTestEvidenceSnapshot,
} from './contractReceiptEvidence.mjs';
import { compareCodeUnits, repoRoot, TARGET_DECISIONS_PATH, validateTargetIndexDocument } from './inventoryModel.mjs';
import { buildSourceTargetExpectation } from './sourceTargetExpectation.mjs';
import { historicalContractAuthorityAtRoot } from './historicalContractAuthority.mjs';
import { validateTargetReadback } from './targetReadbackModel.mjs';

export const CONTRACT_RECEIPT_PATH = 'reports/migrations/v2/contract-receipt.json';

const DIGEST = /^[0-9a-f]{64}$/;
const RECEIPT_KEYS = Object.freeze([
  'contractReceipt', 'cutoverReadyReceipt', 'cutoverReceipt', 'finalReceipt', 'moduleReceipt', 'ofstdReceipt',
]);

export function createContractReceipt({
  candidate, artifactIndex, observationIndex, readback, targetRows, cases, caseRows, testEvidence, root,
  sourceRoot = root,
}) {
  validatePendingCandidate(candidate);
  validateTargetReadback(readback, targetRows, { root });
  validateCaseAllocationEvidence({ index: cases, rows: caseRows });
  validateCanonicalContractTestEvidence(testEvidence, { root: sourceRoot });
  assertDigest(artifactIndex?.indexDigest, 'generator artifact indexDigest');
  assertDigest(observationIndex?.indexDigest, 'generator observation indexDigest');
  assertDigest(readback?.indexDigest, 'target readback indexDigest');
  assertDigest(readback?.readbackDigest, 'target readback digest');
  assertDigest(cases?.indexDigest, 'case allocation indexDigest');
  assertDigest(cases?.caseAllocationDigest, 'case allocation digest');
  assert.equal(candidate.generationRunId, artifactIndex.generationRunId, 'contract receipt generationRunId 未绑定 artifact index');
  assert.equal(candidate.generationRunId, observationIndex.generationRunId, 'contract receipt generationRunId 未绑定 observation index');
  assert.equal(candidate.generatorArtifacts.indexDigest, artifactIndex.indexDigest, 'contract receipt artifact index 漂移');
  assert.equal(candidate.targetReadback.indexDigest, readback.indexDigest, 'contract receipt readback index 漂移');
  assert.equal(candidate.targetReadback.readbackDigest, readback.readbackDigest, 'contract receipt readback digest 漂移');
  assert.deepEqual(candidate.targetReadback.generatedCoreAnchor, readback.generatedCoreAnchor,
    'contract receipt generatedCoreAnchor readback 汇总漂移');
  assert.equal(candidate.caseAllocation.indexDigest, cases.indexDigest, 'contract receipt case index 漂移');
  assert.equal(candidate.caseAllocation.caseAllocationDigest, cases.caseAllocationDigest, 'contract receipt case digest 漂移');
  assert.equal(candidate.caseAllocation.caseRowCount, CASE_ROW_COUNT, 'contract receipt case row count 漂移');
  assert.equal(candidate.caseAllocation.caseAllocationGraphDigest, CASE_ALLOCATION_GRAPH_DIGEST, 'contract receipt case graph 漂移');
  assert.equal(candidate.receiptCoverageDigestMap.caseAllocation, cases.caseAllocationDigest, 'contract receipt case coverage 漂移');
  assert.equal(candidate.generatorArtifacts.expectedCount, 26, 'contract receipt old surface evidence 必须为26');
  assert.equal(artifactIndex.oldSurfaceNegative?.length, 26, 'contract receipt artifact old surface evidence 必须为26');

  const coverage = {
    activeTargets: [...candidate.activeTargets],
    aggregateArtifactDigest: candidate.aggregateArtifactDigest,
    aggregateIdlDigest: candidate.aggregateIdlDigest,
    aggregateSourceDigest: candidate.aggregateSourceDigest,
    artifactIndexDigest: artifactIndex.indexDigest,
    caseAllocationAggregateDigest: cases.aggregateDigest,
    caseAllocationDigest: cases.caseAllocationDigest,
    caseAllocationGraphDigest: cases.caseAllocationGraphDigest,
    caseAllocationIndexDigest: cases.indexDigest,
    caseRowCount: cases.caseRowCount,
    generationRunId: candidate.generationRunId,
    observationIndexDigest: observationIndex.indexDigest,
    oldSurfaceNegativeDigest: candidate.generatorArtifacts.oldSurfaceNegativeDigest,
    oldSurfaceNegativeExpectedCount: candidate.generatorArtifacts.expectedCount,
    readbackDigest: readback.readbackDigest,
    readbackIndexDigest: readback.indexDigest,
    generatedCoreAnchor: readback.generatedCoreAnchor,
    sourceTreeDigest: candidate.sourceTreeDigest,
    targetDecisionIndexDigest: candidate.targetDecisions.indexDigest,
    targetRowCount: candidate.targetDecisions.rowCount,
    requiredUnitCount: Object.keys(candidate.idlDigestMap).length,
  };
  const receipt = {
    schemaVersion: 'ofsl-v2-contract-receipt-2',
    receiptName: 'CONTRACT_GREEN',
    status: 'contract-green',
    migrationRunId: candidate.migrationRunId,
    candidateManifest: {
      manifestDigest: candidate.manifestDigest,
      manifestRevision: candidate.manifestRevision,
      path: 'reports/migrations/v2/candidate-manifest.json',
    },
    previousManifestDigest: candidate.manifestDigest,
    previousManifestSnapshot: candidate,
    coverage,
    coverageDigest: sha256OfCanonicalJson(coverage),
    projectionCompileEvidence: {
      artifactIndexDigest: artifactIndex.indexDigest,
      observationIndexDigest: observationIndex.indexDigest,
      sourceTreeDigest: candidate.sourceTreeDigest,
      status: 'source-idl-cabi-sdk-wasm-readback-bound',
    },
    testEvidence,
    semanticCoreEvidence: null,
  };
  return { ...receipt, receiptDigest: sha256OfCanonicalJson(receipt) };
}

export function transitionCandidateToContractGreen({ candidate, receipt, sourceRoot, allowHistoricalEvidence = false }) {
  validatePendingCandidate(candidate, { allowHistoricalEvidence });
  validateContractReceipt(receipt, { candidate, sourceRoot, allowHistoricalEvidence });
  const { manifestDigest: _previousManifestDigest, ...candidateBody } = candidate;
  const requiredProfiles = candidate.requiredProfiles.map((profile) => ({
    ...profile,
    stage: 'contract-green',
    result: 'projection-accepted',
    digest: sha256OfCanonicalJson({ idlDigest: profile.digest, contractCoverageDigest: receipt.coverageDigest }),
  }));
  const next = {
    ...candidateBody,
    status: 'contract-green',
    manifestRevision: candidate.manifestRevision + 1,
    previousManifestDigest: candidate.manifestDigest,
    requiredProfiles,
    receiptCoverageDigestMap: { ...candidate.receiptCoverageDigestMap, contract: receipt.coverageDigest },
    receipts: {
      ...candidate.receipts,
      contractReceipt: { path: CONTRACT_RECEIPT_PATH, receiptDigest: receipt.receiptDigest },
    },
  };
  return { ...next, manifestDigest: sha256OfCanonicalJson(next) };
}

export function validateContractReceipt(receipt, {
  candidate = null,
  root,
  sourceRoot = root,
  allowHistoricalEvidence = false,
} = {}) {
  assert.equal(receipt?.schemaVersion, 'ofsl-v2-contract-receipt-2', 'contract receipt schemaVersion 无效');
  assert.equal(receipt?.receiptName, 'CONTRACT_GREEN', 'contract receipt 名称无效');
  assert.equal(receipt?.status, 'contract-green', 'contract receipt status 无效');
  assert.equal(receipt?.semanticCoreEvidence, null, 'Plan0036 前 contract receipt 不得填 semanticCoreEvidence');
  assertDigest(receipt?.previousManifestDigest, 'contract receipt previousManifestDigest');
  validatePendingCandidate(receipt?.previousManifestSnapshot, { allowHistoricalEvidence });
  assert.equal(receipt.previousManifestSnapshot.manifestDigest, receipt.previousManifestDigest,
    'contract receipt predecessor snapshot digest 漂移');
  assert.equal(receipt.candidateManifest?.manifestDigest, receipt.previousManifestDigest,
    'contract receipt candidate manifest predecessor 漂移');
  assert.equal(receipt.candidateManifest?.manifestRevision, 1, 'contract receipt predecessor revision 无效');
  assert.equal(receipt.candidateManifest?.path, 'reports/migrations/v2/candidate-manifest.json', 'contract receipt candidate path 无效');
  assertDigest(receipt?.coverageDigest, 'contract receipt coverageDigest');
  assertDigest(receipt?.receiptDigest, 'contract receipt receiptDigest');
  assert.equal(receipt.coverageDigest, sha256OfCanonicalJson(receipt.coverage), 'contract receipt coverageDigest 漂移');
  assert.equal(receipt.receiptDigest, sha256OfCanonicalJson(withoutField(receipt, 'receiptDigest')), 'contract receipt receiptDigest 漂移');
  validateContractTargetCoverage(receipt, { sourceRoot, allowHistoricalEvidence });
  assert.equal(receipt.coverage?.requiredUnitCount, 14, 'contract receipt active unit 必须为14');
  assert.equal(receipt.coverage?.oldSurfaceNegativeExpectedCount, 26, 'contract receipt old surface 必须为26');
  validateGeneratedCoreAnchorSummary(receipt.coverage?.generatedCoreAnchor, 'contract receipt coverage', {
    allowHistoricalAbsence: allowHistoricalEvidence,
  });
  if (!allowHistoricalEvidence) {
    assert.equal(receipt.coverage?.caseRowCount, CASE_ROW_COUNT, 'contract receipt case row count 必须与唯一 case graph 一致');
    assert.equal(receipt.coverage?.caseAllocationGraphDigest, CASE_ALLOCATION_GRAPH_DIGEST, 'contract receipt case graph digest 漂移');
  }
  assertDigest(receipt.coverage?.caseAllocationAggregateDigest, 'contract receipt case aggregate digest');
  assert.deepEqual(receipt.coverage?.activeTargets, ['cpp_sdk', 'ts'], 'contract receipt active target 漂移');
  if (allowHistoricalEvidence) validateContractTestEvidenceSnapshot(receipt.testEvidence, { sourceRoot });
  else validateCanonicalContractTestEvidence(receipt.testEvidence, { root: sourceRoot });
  if (!candidate) return;
  validatePendingCandidate(candidate, { allowHistoricalEvidence });
  assert.equal(receipt.coverage?.caseRowCount, candidate.caseAllocation?.caseRowCount,
    'contract receipt case row count 与 predecessor 漂移');
  assert.equal(receipt.coverage?.caseAllocationGraphDigest, candidate.caseAllocation?.caseAllocationGraphDigest,
    'contract receipt case graph 与 predecessor 漂移');
  assert.deepEqual(receipt.previousManifestSnapshot, candidate, 'contract receipt predecessor snapshot 不可独立复核');
  assert.equal(receipt.migrationRunId, candidate.migrationRunId, 'contract receipt migrationRunId 漂移');
  assert.equal(receipt.coverage?.generationRunId, candidate.generationRunId, 'contract receipt generationRunId 漂移');
  assert.equal(receipt.coverage?.sourceTreeDigest, candidate.sourceTreeDigest, 'contract receipt sourceTreeDigest 漂移');
  assert.equal(receipt.coverage?.artifactIndexDigest, candidate.generatorArtifacts?.indexDigest, 'contract receipt artifact digest 漂移');
  assert.equal(receipt.coverage?.readbackDigest, candidate.targetReadback?.readbackDigest, 'contract receipt readback digest 漂移');
  assert.deepEqual(receipt.coverage?.generatedCoreAnchor, candidate.targetReadback?.generatedCoreAnchor,
    'contract receipt generatedCoreAnchor 覆盖漂移');
  assert.equal(receipt.coverage?.caseAllocationDigest, candidate.caseAllocation?.caseAllocationDigest, 'contract receipt case digest 漂移');
  assert.equal(receipt.coverage?.caseAllocationAggregateDigest, candidate.caseAllocation?.aggregateDigest,
    'contract receipt case aggregate 漂移');
}

function validateContractTargetCoverage(receipt, { sourceRoot, allowHistoricalEvidence }) {
  const snapshot = receipt.previousManifestSnapshot;
  const target = snapshot.targetDecisions;
  assert.equal(target?.path, TARGET_DECISIONS_PATH, 'contract receipt target index path 漂移');
  assert.equal(receipt.coverage?.targetRowCount, target.rowCount, 'contract receipt target rowCount 与 predecessor 漂移');
  assert.equal(target.rowCount, snapshot.currentInventory?.rowCount, 'contract receipt target rowCount 与 current inventory 漂移');
  assert.equal(receipt.coverage?.targetDecisionIndexDigest, target.indexDigest, 'contract receipt target indexDigest 与 predecessor 漂移');
  const authorityRoot = resolve(sourceRoot ?? repoRoot);
  if (allowHistoricalEvidence && authorityRoot !== resolve(repoRoot)) {
    const { expectation } = historicalContractAuthorityAtRoot(authorityRoot);
    assert.equal(target.rowCount, expectation.rowCount, 'historical target rowCount 未绑定父 Source');
    assert.equal(target.aggregateDigest, sha256OfCanonicalJson(expectation.rows), 'historical target rows 未绑定父 Source 批准 exact-set');
    return;
  }
  if (allowHistoricalEvidence && target.rowCount === 351) {
    const index = JSON.parse(readFileSync(resolve(authorityRoot, TARGET_DECISIONS_PATH), 'utf8'));
    const records = index.parts.map((part) => {
      assert.match(part.path, /^target-decisions\/part-\d{3}\.jsonl$/u, 'historical target index shard path 非 canonical');
      return { path: part.path, text: readFileSync(resolve(authorityRoot, 'tests/migration/v2', part.path), 'utf8') };
    });
    validateTargetIndexDocument(index, records);
    assert.equal(index.rowCount, 351, 'historical target rowCount 必须为351');
    assert.equal(target.indexDigest, index.indexDigest, 'historical target indexDigest 漂移');
    assert.equal(target.aggregateDigest, index.aggregateDigest, 'historical target rows aggregateDigest 漂移');
    return;
  }
  const expectation = buildSourceTargetExpectation({ sourceRoot: authorityRoot });
  assert.equal(target.rowCount, expectation.rowCount, 'contract receipt target rowCount 未绑定当前 Source');
  assert.equal(target.aggregateDigest, sha256OfCanonicalJson(expectation.rows), 'contract receipt target rows 未绑定当前 Source exact-set');
}

export function validateContractTransition({ candidate, receipt, root, sourceRoot = root, allowHistoricalEvidence = false }) {
  validateCandidateManifest(candidate, { allowHistoricalEvidence });
  assert.equal(candidate.status, 'contract-green', 'contract transition current manifest 必须为 contract-green');
  validateContractReceipt(receipt, {
    candidate: receipt.previousManifestSnapshot,
    root,
    sourceRoot,
    allowHistoricalEvidence,
  });
  assert.equal(candidate.previousManifestDigest, receipt.previousManifestDigest, 'contract transition predecessor digest 漂移');
  assert.equal(candidate.receipts.contractReceipt?.receiptDigest, receipt.receiptDigest, 'contract transition receipt digest 漂移');
  assert.equal(candidate.receiptCoverageDigestMap.contract, receipt.coverageDigest, 'contract transition coverage digest 漂移');
  assert.deepEqual(candidate, transitionCandidateToContractGreen({
    candidate: receipt.previousManifestSnapshot,
    receipt,
    sourceRoot,
    allowHistoricalEvidence,
  }),
    'contract transition 非 append-only r2');
}

export function validateCandidateManifest(manifest, { allowHistoricalEvidence = false } = {}) {
  assert.equal(manifest?.schemaVersion, 'ofsl-v2-migration-candidate-manifest-1', 'candidate manifest schemaVersion 无效');
  assert.ok(['contract-candidate-pending-core', 'contract-green', 'ofstd-green', 'modules-green'].includes(manifest.status), 'candidate manifest status 无效');
  assert.equal(manifest.candidateId, null, 'cutover 前 candidateId 必须为 null');
  assert.equal(manifest.sourceCommit, null, 'dirty source tree 不得绑定 sourceCommit');
  assert.equal(manifest.cutoverDigest, null, 'cutover 前 cutoverDigest 必须为 null');
  assert.equal(manifest.candidateInputs, null, 'clean candidate 前 candidateInputs 必须为 null');
  if (Object.hasOwn(manifest, 'parentManifestDigest') && manifest.parentManifestDigest !== null) {
    assertDigest(manifest.parentManifestDigest, 'candidate parentManifestDigest');
  }
  assert.equal(manifest.generatorArtifacts?.expectedCount, 26, 'candidate old surface negative evidence 数量漂移');
  validateGeneratedCoreAnchorSummary(manifest.targetReadback?.generatedCoreAnchor, 'candidate targetReadback', {
    allowHistoricalAbsence: true,
  });
  assert.equal(manifest.manifestDigest, sha256OfCanonicalJson(withoutField(manifest, 'manifestDigest')), 'candidate manifest digest 漂移');
  const units = Object.keys(manifest.idlDigestMap);
  for (const mapName of ['sourceDigestMap', 'cabiDigestMap', 'sdkDigestMap', 'wasmDigestMap']) {
    assert.deepEqual(Object.keys(manifest[mapName]), units, `candidate ${mapName} unit 集合漂移`);
    assert.deepEqual(Object.keys(manifest[mapName]), [...Object.keys(manifest[mapName])].sort(compareCodeUnits), `candidate ${mapName} 必须严格排序`);
  }
  assert.deepEqual(Object.keys(manifest.receiptCoverageDigestMap), ['caseAllocation', 'contract', 'cutover', 'final', 'modules', 'ofstd']);
  assert.deepEqual(Object.keys(manifest.receipts).sort(compareCodeUnits), RECEIPT_KEYS);
  const profileUnits = [...new Set(manifest.requiredProfiles.flatMap((profile) => profile.contractUnits))].sort(compareCodeUnits);
  assert.deepEqual(profileUnits, units, 'candidate requiredProfiles unit 覆盖漂移');
  if (!allowHistoricalEvidence) {
    assert.equal(manifest.caseAllocation?.caseRowCount, CASE_ROW_COUNT, 'candidate case row count 漂移');
    assert.equal(manifest.caseAllocation?.caseAllocationGraphDigest, CASE_ALLOCATION_GRAPH_DIGEST, 'candidate case graph 漂移');
  }
  assertDigest(manifest.caseAllocation?.aggregateDigest, 'candidate case aggregate');
  if (manifest.status === 'contract-candidate-pending-core') {
    assert.equal(manifest.semanticCoreEvidence, null, 'Plan0036 前不得写 semanticCoreEvidence');
    assert.equal(manifest.manifestRevision, 1, 'pending-core manifest 必须是初始 revision');
    assert.equal(manifest.previousManifestDigest, null, 'pending-core manifest 不得带前序 digest');
    assert.equal(manifest.receipts.contractReceipt, null, 'pending-core manifest 不得提前写 contract receipt');
    assert.equal(manifest.receiptCoverageDigestMap.contract, null, 'pending-core manifest 不得提前写 contract coverage');
    return;
  }
  assertDigest(manifest.receiptCoverageDigestMap.contract, 'contract-green coverage digest');
  assert.equal(manifest.receipts.contractReceipt?.path, CONTRACT_RECEIPT_PATH, 'contract-green receipt path 无效');
  assertDigest(manifest.receipts.contractReceipt?.receiptDigest, 'contract-green receipt digest');
  if (manifest.status === 'contract-green') {
    assert.equal(manifest.semanticCoreEvidence, null, 'OFSTD_GREEN 前不得写 semanticCoreEvidence');
    assert.equal(manifest.manifestRevision, 2, 'contract-green manifest 必须是 receipt append revision');
    assertDigest(manifest.previousManifestDigest, 'contract-green previousManifestDigest');
    assert.equal(manifest.receipts.ofstdReceipt, null, 'contract-green manifest 不得提前写 OFSTD receipt');
    assert.equal(manifest.receiptCoverageDigestMap.ofstd, null, 'contract-green manifest 不得提前写 OFSTD coverage');
    return;
  }
  if (manifest.status === 'ofstd-green') {
    assert.equal(manifest.manifestRevision, 3, 'ofstd-green manifest 必须是 r3 append revision');
  } else {
    assert.equal(manifest.manifestRevision, 4, 'modules-green manifest 必须是 r4 append revision');
  }
  assertDigest(manifest.previousManifestDigest, 'ofstd-green previousManifestDigest');
  assertDigest(manifest.receiptCoverageDigestMap.ofstd, 'ofstd-green coverage digest');
  assert.equal(manifest.receipts.ofstdReceipt?.path, 'reports/migrations/v2/ofstd-receipt.json',
    'ofstd-green receipt path 无效');
  assertDigest(manifest.receipts.ofstdReceipt?.receiptDigest, 'ofstd-green receipt digest');
  const ofstdEvidence = manifest.status === 'modules-green'
    ? manifest.semanticCoreEvidence?.ofstd
    : manifest.semanticCoreEvidence;
  assert.equal(ofstdEvidence?.scope, 'ofstd', 'ofstd-green semanticCoreEvidence scope 无效');
  assert.equal(ofstdEvidence?.coverageDigest, manifest.receiptCoverageDigestMap.ofstd,
    'ofstd-green semanticCoreEvidence coverage 漂移');
  assert.equal(ofstdEvidence?.receiptDigest, manifest.receipts.ofstdReceipt.receiptDigest,
    'ofstd-green semanticCoreEvidence receipt 漂移');
  if (manifest.status === 'ofstd-green') {
    assert.equal(manifest.receipts.moduleReceipt, null, 'ofstd-green manifest 不得提前写 modules receipt');
    assert.equal(manifest.receiptCoverageDigestMap.modules, null, 'ofstd-green manifest 不得提前写 modules coverage');
    return;
  }
  assert.equal(manifest.semanticCoreEvidence?.schemaVersion, 'ofsl-v2-semantic-core-evidence-set-1',
    'modules-green semanticCoreEvidence set schemaVersion 无效');
  assert.equal(manifest.semanticCoreEvidence?.modules?.scope, 'modules',
    'modules-green semanticCoreEvidence scope 无效');
  assertDigest(manifest.receiptCoverageDigestMap.modules, 'modules-green coverage digest');
  assert.equal(manifest.semanticCoreEvidence.modules.coverageDigest, manifest.receiptCoverageDigestMap.modules,
    'modules-green semanticCoreEvidence coverage 漂移');
  assert.equal(manifest.receipts.moduleReceipt?.path, 'reports/migrations/v2/modules-receipt.json',
    'modules-green receipt path 无效');
  assertDigest(manifest.receipts.moduleReceipt?.receiptDigest, 'modules-green receipt digest');
  assert.equal(manifest.semanticCoreEvidence.modules.receiptDigest, manifest.receipts.moduleReceipt.receiptDigest,
    'modules-green semanticCoreEvidence receipt 漂移');
}

export function validateCandidateDigestChain({
  candidate, artifacts, readback, readbackRows, cases, caseRows, target = null, current = null, observations = null,
  root = repoRoot,
}) {
  validateCandidateManifest(candidate);
  assert.equal(artifacts.indexDigest, sha256OfCanonicalJson(withoutField(artifacts, 'indexDigest')), 'generator artifact indexDigest 漂移');
  assert.equal(candidate.generationRunId, artifacts.generationRunId, 'candidate generationRunId 未绑定 generator artifact index');
  assert.equal(candidate.generatorArtifacts?.indexDigest, artifacts.indexDigest, 'candidate generatorArtifacts.indexDigest 漂移');
  assert.equal(candidate.generatorArtifacts?.oldSurfaceNegativeDigest, sha256OfCanonicalJson(artifacts.oldSurfaceNegative ?? []),
    'candidate generatorArtifacts.oldSurfaceNegativeDigest 漂移');
  assert.equal(candidate.generatorArtifacts?.expectedCount, artifacts.oldSurfaceNegative?.length ?? 0,
    'candidate generatorArtifacts.expectedCount 漂移');
  assert.deepEqual(candidate.templateDigestMap, artifacts.templateDigestMap, 'candidate templateDigestMap 未绑定 generator artifact index');
  validateIndexedRows(readback, readbackRows, 'readbackDigest', 'target readback');
  validateIndexedRows(cases, caseRows, 'caseAllocationDigest', 'case allocation');
  validateCaseAllocationEvidence({ index: cases, rows: caseRows });
  assert.equal(candidate.targetReadback?.indexDigest, readback.indexDigest, 'candidate targetReadback.indexDigest 漂移');
  assert.equal(candidate.targetReadback?.readbackDigest, readback.readbackDigest, 'candidate targetReadback.readbackDigest 漂移');
  assert.deepEqual(candidate.targetReadback?.generatedCoreAnchor, readback.generatedCoreAnchor,
    'candidate targetReadback.generatedCoreAnchor 漂移');
  assert.equal(candidate.caseAllocation?.indexDigest, cases.indexDigest, 'candidate caseAllocation.indexDigest 漂移');
  assert.equal(candidate.caseAllocation?.caseAllocationDigest, cases.caseAllocationDigest, 'candidate caseAllocation.caseAllocationDigest 漂移');
  assert.equal(candidate.caseAllocation?.aggregateDigest, cases.aggregateDigest, 'candidate caseAllocation.aggregateDigest 漂移');
  assert.equal(candidate.receiptCoverageDigestMap?.caseAllocation, cases.caseAllocationDigest,
    'candidate receiptCoverageDigestMap.caseAllocation 漂移');
  assert.equal(candidate.aggregateSourceDigest, sha256OfCanonicalJson(candidate.sourceDigestMap), 'candidate aggregateSourceDigest 漂移');
  assert.equal(candidate.aggregateIdlDigest, sha256OfCanonicalJson(candidate.idlDigestMap), 'candidate aggregateIdlDigest 漂移');
  assert.equal(candidate.aggregateArtifactDigest, sha256OfCanonicalJson({
    cabiDigestMap: candidate.cabiDigestMap, sdkDigestMap: candidate.sdkDigestMap, wasmDigestMap: candidate.wasmDigestMap,
  }), 'candidate aggregateArtifactDigest 漂移');
  if (observations) {
    assert.equal(artifacts.sourceObservationIndexDigest, observations.index.indexDigest, 'generator artifact index 未绑定 source observation index');
    assert.equal(candidate.generationRunId, observations.generationRunId, 'candidate generationRunId 未绑定 source observation');
    assert.deepEqual(candidate.generatorDigestMap, observations.generatorDigestMap, 'candidate generatorDigestMap 未绑定 source observation');
    if (target) validateTargetReadback(readback, target.rows, { root, observationRows: observations.rows });
  }
  if (target && current) {
    const expectedSourceTreeDigest = sha256OfCanonicalJson({
      currentInventoryIndexDigest: current.indexDigest ?? null,
      targetDecisionIndexDigest: target.index.indexDigest,
      sourceDigestMap: candidate.sourceDigestMap,
      idlDigestMap: candidate.idlDigestMap,
      cabiDigestMap: candidate.cabiDigestMap,
      artifactIndexDigest: artifacts.indexDigest,
      oldSurfaceNegativeDigest: sha256OfCanonicalJson(artifacts.oldSurfaceNegative ?? []),
      sdkDigestMap: candidate.sdkDigestMap,
      wasmDigestMap: candidate.wasmDigestMap,
      generatorDigestMap: candidate.generatorDigestMap,
      templateDigestMap: candidate.templateDigestMap,
    });
    assert.equal(candidate.sourceTreeDigest, expectedSourceTreeDigest, 'candidate sourceTreeDigest 漂移');
  }
}

function validatePendingCandidate(candidate, { allowHistoricalEvidence = false } = {}) {
  validateCandidateManifest(candidate, { allowHistoricalEvidence });
  assert.equal(candidate.status, 'contract-candidate-pending-core', 'contract receipt 只能从 pending-core transition');
  assert.equal(candidate.semanticCoreEvidence, null, 'Plan0036 前不得写 semanticCoreEvidence');
}

function validateIndexedRows(index, rows, digestField, label) {
  assert.equal(index.rowCount, rows.length, `${label} rowCount 漂移`);
  assert.equal(index[digestField], sha256OfCanonicalJson(rows), `${label} ${digestField} 漂移`);
  assert.equal(index.indexDigest, sha256OfCanonicalJson(withoutField(index, 'indexDigest')), `${label} indexDigest 漂移`);
}

function assertDigest(value, label) {
  assert.match(value ?? '', DIGEST, `${label} 缺失或格式无效`);
}

function validateGeneratedCoreAnchorSummary(summary, label, { allowHistoricalAbsence = false } = {}) {
  if (summary === undefined) {
    assert.equal(allowHistoricalAbsence, true, `${label} generatedCoreAnchor 缺失`);
    return;
  }
  assert.equal(typeof summary, 'object', `${label} generatedCoreAnchor 缺失`);
  assert.equal(Number.isInteger(summary?.count) && summary.count >= 0, true,
    `${label} generatedCoreAnchor count 无效`);
  assert.equal(Array.isArray(summary?.units), true, `${label} generatedCoreAnchor units 无效`);
  assert.deepEqual(summary.units, [...new Set(summary.units)].sort(compareCodeUnits),
    `${label} generatedCoreAnchor units 必须严格排序且唯一`);
  assert.equal(summary.units.every((unit) => typeof unit === 'string' && unit.length > 0), true,
    `${label} generatedCoreAnchor unit 无效`);
  assertDigest(summary?.digest, `${label} generatedCoreAnchor digest`);
}

function withoutField(value, field) {
  const { [field]: _removed, ...rest } = value;
  return rest;
}
