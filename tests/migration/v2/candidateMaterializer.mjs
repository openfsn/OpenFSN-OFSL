// F 阶段唯一候选归并：target 只在迁移层校验 Generator 的 source observation，Generator 本身永不读取 target corpus。
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { validateMaterializationRoots } from '../../../scripts/fs/materialization-roots.mjs';
import { isSubjectOnlyPublicVerb } from '../../../scripts/compiler/lib/v2-public-surface-registry.mjs';
import { sha256OfCanonicalJson, sortKeysDeep } from '../../../scripts/release/lib/release-utils.mjs';
import {
  TARGET_PROJECTION_KEYS,
  TARGET_READBACK_DECISION_KEYS,
  TARGET_READBACK_RESOURCE_KEYS,
  TARGET_READBACK_TYPE_KEYS,
  TARGET_DECISIONS_PATH,
  compareCodeUnits,
  expectedTargetReadbackPublicMethod,
  repoRoot,
  validateTargetIndexDocument,
} from './inventoryModel.mjs';
import {
  validateGeneratedOldSurfaceNegative,
  validateReportedOldSurfaceNegative,
} from './oldSurfaceNegativeModel.mjs';
import {
  TARGET_READBACK_SCHEMA,
  indexSourceObservations,
  readCanonicalTargetReadback,
  sourceObservationForTarget,
  summarizeGeneratedCoreAnchors,
  validateTargetReadback,
} from './targetReadbackModel.mjs';
import { readGenerationObservationCorpus } from '../../../scripts/generator/lib/generation-observation.mjs';
import {
  CASE_ALLOCATION_GRAPH_DIGEST,
  CASE_ROW_COUNT,
  caseAllocationFor,
  validateCaseAllocationEvidence,
} from './caseAllocationModel.mjs';
import { readCanonicalContractTestEvidence, recordContractCaseReadback } from './contractReceiptEvidence.mjs';
import {
  buildSourceTargetExpectation,
  validateSourceCurrentInventoryIndex,
  validateSourceTargetIndex,
} from './sourceTargetExpectation.mjs';
import {
  CONTRACT_RECEIPT_PATH,
  createContractReceipt,
  transitionCandidateToContractGreen,
  validateCandidateDigestChain,
  validateCandidateManifest,
  validateContractReceipt,
  validateContractTransition,
} from './contractReceiptModel.mjs';
import {
  CANDIDATE_MANIFEST_PATH,
  inspectCandidateMaterializationStart,
  inspectContractTransition,
  prepareContractReceiptPrecommitRebuild,
  writeProtectedInputCandidateRestart,
  writeContractTransition,
} from './contractReceiptTransition.mjs';
import { archiveFailedCandidateParent, assertFailedSuccessorWritePaths, validateFailedSuccessorInputs } from './failedCandidateSuccessor.mjs';

export {
  materializeRows,
  prepareContractReceiptPrecommitRebuild,
  validateCandidateDigestChain,
};

const REPORT_ROOT = 'reports/migrations/v2';
const ARTIFACT_INDEX = `${REPORT_ROOT}/generator-artifacts.json`;
const CANDIDATE_MANIFEST = CANDIDATE_MANIFEST_PATH;
const CURRENT_INVENTORY_INDEX = 'tests/migration/v2/current-inventory.json';
const MAX_SHARD_BYTES = 39_000;

export function materializeMigrationCandidate({ root = repoRoot, sourceRoot = root, restartReason = null, failedParentRoot = null } = {}) {
  validateMaterializationRoots(root, sourceRoot);
  root = resolve(root);
  sourceRoot = resolve(sourceRoot);
  const sourceExpectation = buildSourceTargetExpectation({ sourceRoot });
  const target = readTargetRows(root);
  validateSourceTargetIndex(target, sourceExpectation);
  const current = readJson(root, CURRENT_INVENTORY_INDEX);
  validateSourceCurrentInventoryIndex(current, sourceExpectation, readIndexedRows(root, current));
  const oldSurfaceNegative = validateGeneratedOldSurfaceNegative({ root, sourceRoot });
  const observations = readGenerationObservationCorpus({ root });
  const contractTestEvidence = restartReason === null && failedParentRoot === null
    ? null : readCanonicalContractTestEvidence({ root: sourceRoot });
  const transition = inspectCandidateMaterializationStart({
    root,
    sourceRoot,
    currentGenerationRunId: observations.generationRunId,
    currentContractTestEvidenceDigest: contractTestEvidence?.recordDigest ?? null,
    restartReason,
    failedParentRoot,
  });
  const deferredWrites = failedParentRoot === null ? null : [];
  const sourceObservations = indexSourceObservations(observations.rows);
  const readbackRows = target.rows.map((row) => materializeReadbackRow(row, sourceObservations, observations.moduleDigestByName));
  const generatedCoreAnchor = summarizeGeneratedCoreAnchors(readbackRows);
  const readback = materializeRows(readbackRows, {
    deferredWrites,
    root,
    indexPath: `${REPORT_ROOT}/target-readback.json`,
    shardDirectory: `${REPORT_ROOT}/target-readback`,
    schemaVersion: TARGET_READBACK_SCHEMA,
    indexFields: { scope: 'generator-source-verified-target-readback', status: 'pending-core', generatedCoreAnchor },
    digestField: 'readbackDigest',
    validate: ({ index, rows }) => validateTargetReadback({ ...index, rows }, target.rows, {
      root,
      observationRows: observations.rows,
      sourceExpectation,
    }),
  });

  const caseRows = allocateCases(target.rows);
  const cases = materializeRows(caseRows, {
    deferredWrites,
    root,
    indexPath: `${REPORT_ROOT}/case-allocation.json`,
    shardDirectory: `${REPORT_ROOT}/case-allocation`,
    schemaVersion: 'ofsl-v2-case-allocation-1',
    indexFields: {
      scope: 'target-decision-case-allocation',
      caseRowCount: CASE_ROW_COUNT,
      caseAllocationGraphDigest: CASE_ALLOCATION_GRAPH_DIGEST,
    },
    digestField: 'caseAllocationDigest',
    rowKey: 'caseId',
    validate: ({ index, rows }) => validateCaseAllocationEvidence({ index, rows }),
  });

  const manifestInputs = {
    root, sourceRoot, target, current, observations, readback, readbackRows, cases, caseRows, oldSurfaceNegative,
  };
  const candidate = materializeCandidateManifest(manifestInputs, { write: false,
    parentManifestDigest: transition.parentManifestDigest ?? null,
    parentCandidateId: transition.parentCandidateId ?? null,
    deferDigestChainValidation: deferredWrites !== null });
  if (deferredWrites !== null) {
    validateFailedSuccessorInputs({ candidate, transition, currentContractTestEvidence: contractTestEvidence });
    assertFailedSuccessorWritePaths(root);
    for (const write of deferredWrites) write();
    validateCandidateDigestChain({ candidate, artifacts: readJson(root, ARTIFACT_INDEX), ...manifestInputs });
    archiveFailedCandidateParent({ transition });
  }
  if (transition.kind === 'protected-input-restart') {
    writeProtectedInputCandidateRestart({ root, pendingCandidate: candidate, transition });
  } else {
    replacePendingCandidateManifest(root, `${JSON.stringify(sortKeysDeep(candidate), null, 2)}\n`);
  }
  return { target, observations, readback, cases, candidate };
}

export function materializeContractReceipt({ root = repoRoot, sourceRoot = root, repairLegacy = false } = {}) {
  validateMaterializationRoots(root, sourceRoot);
  root = resolve(root);
  sourceRoot = resolve(sourceRoot);
  const sourceExpectation = buildSourceTargetExpectation({ sourceRoot });
  const target = readTargetRows(root);
  validateSourceTargetIndex(target, sourceExpectation);
  const current = readJson(root, CURRENT_INVENTORY_INDEX);
  validateSourceCurrentInventoryIndex(current, sourceExpectation, readIndexedRows(root, current));
  const currentManifest = readJson(root, CANDIDATE_MANIFEST);
  const mode = classifyContractReceiptWrite({ root, currentManifest, repairLegacy });
  const {
    artifactIndex,
    caseRows,
    cases,
    observations,
    oldSurfaceNegative,
    readback,
    readbackRows,
  } = readContractReceiptInputs({ root, target, current, sourceExpectation });
  const pendingCandidate = materializeCandidateManifest({
    root,
    sourceRoot,
    target,
    current,
    observations,
    readback,
    readbackRows,
    cases,
    caseRows,
    oldSurfaceNegative,
  }, { write: false, parentManifestDigest: currentManifest.parentManifestDigest ?? null,
    parentCandidateId: currentManifest.parentCandidateId ?? null });
  // receipt 只能在写入前复用 targetReadbackModel 完整逐行语义校验，禁止另建简化 validator。
  validateTargetReadback(readback, target.rows, { root, observationRows: observations.rows, sourceExpectation });
  validateCaseAllocationEvidence({ index: cases, rows: caseRows });
  const unsignedReceipt = createContractReceipt({
    candidate: pendingCandidate,
    artifactIndex,
    observationIndex: observations.index,
    readback,
    targetRows: target.rows,
    cases,
    caseRows,
    testEvidence: readCanonicalContractTestEvidence({ root: sourceRoot }),
    root,
    sourceRoot,
  });
  if (mode === 'current-r2') {
    const existing = readJson(root, CONTRACT_RECEIPT_PATH);
    const { caseExecutionEvidence: _cases, receiptDigest: _digest, ...existingBody } = existing;
    const { receiptDigest: _unsignedDigest, ...unsignedBody } = unsignedReceipt;
    assert.deepEqual(existingBody, unsignedBody, '完整current-r2原证据已变化，拒绝同revision覆盖');
    const transition = inspectContractTransition({ root, sourceRoot, currentManifest, pendingCandidate,
      replacementReceipt: existing, repairLegacy });
    return { candidate: transition.candidate, receipt: transition.receipt, alreadyCurrent: true };
  }
  const contractReadback = recordContractCaseReadback({ candidate: pendingCandidate, root, sourceRoot,
    target, current, readback, readbackRows, cases, caseRows, observations, sourceExpectation });
  const { receiptDigest: _priorReceiptDigest, ...receiptBody } = unsignedReceipt;
  const receiptWithCases = { ...receiptBody, caseExecutionEvidence: { contract: contractReadback.evidence } };
  const receipt = { ...receiptWithCases, receiptDigest: sha256OfCanonicalJson(receiptWithCases) };
  const transitioned = transitionCandidateToContractGreen({ candidate: pendingCandidate, receipt, sourceRoot });
  validateCandidateManifest(transitioned);
  validateContractReceipt(receipt, { candidate: pendingCandidate, root, sourceRoot });
  validateContractTransition({ candidate: transitioned, receipt, root, sourceRoot });
  const transition = inspectContractTransition({
    root,
    sourceRoot,
    currentManifest,
    pendingCandidate,
    replacementReceipt: receipt,
    repairLegacy,
  });
  if (transition.kind === 'already-current') {
    return { candidate: transition.candidate, receipt: transition.receipt, alreadyCurrent: true };
  }
  assert.notEqual(mode, 'current-r2', 'current-r2 验证不得进入写盘分支');
  writeContractTransition({ root, receipt, manifest: transitioned, transition });
  return { candidate: transitioned, receipt };
}

function classifyContractReceiptWrite({ root, currentManifest, repairLegacy }) {
  validateCandidateManifest(currentManifest);
  if (currentManifest.status === 'contract-candidate-pending-core') {
    assert.equal(repairLegacy, false, 'pending-core manifest 不接受 legacy repair 参数');
    return 'create';
  }
  assert.equal(currentManifest.status, 'contract-green', 'contract transition 当前 manifest 状态无效');
  const receiptPath = resolve(root, CONTRACT_RECEIPT_PATH);
  assertContained(root, receiptPath);
  assert.equal(existsSync(receiptPath), true, 'contract-green manifest 缺少 receipt，拒绝覆盖');
  const receipt = readJson(root, CONTRACT_RECEIPT_PATH);
  if (receipt?.schemaVersion === 'ofsl-v2-contract-receipt-2') {
    assert.equal(repairLegacy, false, '完整或 schema2 malformed r2 receipt 不接受 legacy repair 参数');
    assert.equal(Object.hasOwn(receipt, 'previousManifestSnapshot'), true,
      'schema2 receipt 缺少 predecessor snapshot，拒绝 legacy repair');
    return 'current-r2';
  }
  assert.equal(receipt?.schemaVersion, 'ofsl-v2-contract-receipt-1',
    'legacy repair 仅接受 schema ofsl-v2-contract-receipt-1');
  assert.equal(Object.hasOwn(receipt, 'previousManifestSnapshot'), false,
    'legacy repair receipt 不得携带 predecessor snapshot');
  assert.equal(repairLegacy, true, '旧 r1 receipt 仅允许显式 --repair-legacy-contract-receipt 原位修复');
  return 'repair-legacy';
}

function readContractReceiptInputs({ root, target, current, sourceExpectation }) {
  const observations = readGenerationObservationCorpus({ root });
  const { artifactIndex } = readGeneratorArtifactIndex(root, observations);
  const oldSurfaceNegative = validateReportedOldSurfaceNegative({ root });
  const canonicalReadback = readCanonicalTargetReadback({ root, observationCorpus: observations });
  const readback = canonicalReadback.document;
  const readbackRows = canonicalReadback.rows;
  validateTargetReadback(readback, target.rows, { root, observationRows: observations.rows, sourceExpectation });
  const cases = readJson(root, `${REPORT_ROOT}/case-allocation.json`);
  const caseRows = readIndexedRows(root, cases);
  validateCaseAllocationEvidence({ index: cases, rows: caseRows });
  assert.deepEqual(caseRows, allocateCases(target.rows), 'case allocation 与当前 target 图漂移');
  return {
    artifactIndex,
    caseRows,
    cases,
    current,
    observations,
    oldSurfaceNegative,
    readback,
    readbackRows,
    target,
  };
}

function materializeReadbackRow(target, sourceObservations, moduleDigestByName) {
  const observed = sourceObservationForTarget(target, sourceObservations);
  assert.equal(observed.kind, target.kind, `source observation kind 漂移：${target.rowId}`);
  for (const key of ['action', 'exposure', 'publicOwner', 'publicSubject', 'publicVerb', 'threadSafe', 'requires']) {
    // null 是历史 migration row 的未冻结占位；只将显式冻结值与 live DSL source observation 对账。
    if (target[key] !== null && target[key] !== undefined) {
      const actual = key === 'publicVerb' ? normalizePublicVerb(observed[key]) : observed[key];
      assert.deepEqual(actual, target[key], `source observation 字段漂移：${target.rowId}.${key}`);
    }
  }
  if (target.kind === 'method') {
    assertTypeContractEquivalent(observed.inputs, target.inputs, observed.typeAliases, `source observation inputs 漂移：${target.rowId}`);
    assertTypeContractEquivalent(observed.output, target.output, observed.typeAliases, `source observation output 漂移：${target.rowId}`);
    if (target.resourceResult !== undefined) {
      assert.deepEqual(observed.resourceResult, target.resourceResult, `source observation resourceResult 漂移：${target.rowId}`);
    }
  }
  if (target.action === 'delete') {
    assert.equal(observed.deletedPublicAbsent, true, `delete source observation 必须无公开投影：${target.rowId}`);
  }
  for (const key of ['cSymbol', 'cppNamespace', 'cppClass', 'cppMethod', 'tsExport', 'wasmExport', 'packageExport']) {
    if (target[key] !== null) assert.deepEqual(observed[key], target[key], `source observation projection 漂移：${target.rowId}.${key}`);
  }
  if (target.cHeader !== null) assert.deepEqual(observed.cHeader, target.cHeader, `source observation cHeader 漂移：${target.rowId}`);
  assert.equal(observed.publicMethod ?? null, expectedTargetReadbackPublicMethod(target),
    `source observation publicMethod 漂移：${target.rowId}`);
  assertCSignatureEquivalent(observed, target);
  const sourceModule = target.contractUnit;
  const decisionKeys = [...TARGET_READBACK_DECISION_KEYS, ...TARGET_READBACK_TYPE_KEYS, ...TARGET_READBACK_RESOURCE_KEYS];
  const row = { rowId: target.rowId, status: 'pending-core' };
  for (const key of decisionKeys) row[key] = target[key] ?? null;
  // readback 是冻结 target 的公共投影；source observation 已在上方逐项验证，物理 source 名不应泄漏为旧 Engine 等公开类型。
  for (const key of TARGET_PROJECTION_KEYS) row[key] = target[key] ?? observed[key] ?? null;
  row.publicMethod = observed.publicMethod ?? null;
  row.generatedCoreAnchor = observed.generatedCoreAnchor ?? null;
  row.sourceEvidence = {
    sourceRowId: observed.sourceRowId,
    targetDeclarationId: observed.targetDeclarationId,
    moduleObservationDigest: moduleDigestByName[sourceModule] ?? null,
    generatedCoreAnchor: row.generatedCoreAnchor,
    directResourceTypes: observed.directResourceTypes ?? [],
    observedTypeMetadata: target.kind === 'type' ? {
      resourceCapability: observed.resourceCapability ?? null,
      threadSafe: observed.threadSafe ?? null,
    } : null,
  };
  return row;
}

function assertCSignatureEquivalent(observed, target) {
  if (target.cSignature === null) return;
  if (typeof target.cSignature === 'string') {
    assert.equal(observed.cAbiSignatureText, target.cSignature, `source observation cSignature 漂移：${target.rowId}`);
    return;
  }
  if ('permissionVariant' in target.cSignature) {
    assert.equal(observed.cSignature?.permissionVariant, target.cSignature.permissionVariant, `source observation permissionVariant 漂移：${target.rowId}`);
    if ('symbol' in target.cSignature) assert.equal(observed.cSymbol, target.cSignature.symbol, `source observation cSignature symbol 漂移：${target.rowId}`);
    return;
  }
  assert.equal(target.cSignature.return, 'ofsn_status_t', `target cSignature return 非法：${target.rowId}`);
  assertTypeContractEquivalent(observed.inputs, target.cSignature.parameters, observed.typeAliases, `source observation cSignature parameters 漂移：${target.rowId}`);
  assertTypeContractEquivalent(observed.output, target.cSignature.result, observed.typeAliases, `source observation cSignature result 漂移：${target.rowId}`);
}

function normalizePublicVerb(value) {
  return isSubjectOnlyPublicVerb(value) ? [] : value;
}

function assertTypeContractEquivalent(actual, expected, aliases, message) {
  assert.equal(typeContractEquivalent(actual, expected, aliases ?? {}), true, message);
}

function typeContractEquivalent(actual, expected, aliases) {
  if (actual === expected) return true;
  if (actual === null || expected === null || typeof actual !== 'object' || typeof expected !== 'object') return false;
  if (Array.isArray(actual) || Array.isArray(expected)) {
    return Array.isArray(actual) && Array.isArray(expected)
      && actual.length === expected.length
      && actual.every((value, index) => typeContractEquivalent(value, expected[index], aliases));
  }
  const actualKeys = Object.keys(stripImplicitOwnership(actual)).sort(compareCodeUnits);
  const expectedKeys = Object.keys(stripImplicitOwnership(expected)).sort(compareCodeUnits);
  if (actualKeys.length !== expectedKeys.length || actualKeys.some((key, index) => key !== expectedKeys[index])) return false;
  return actualKeys.every((key) => {
    const normalizedActual = stripImplicitOwnership(actual);
    const normalizedExpected = stripImplicitOwnership(expected);
    if (key !== 'type') return typeContractEquivalent(normalizedActual[key], normalizedExpected[key], aliases);
    const sourceType = normalizedActual.type;
    const expectedType = normalizedExpected.type;
    if (sourceType === expectedType) return true;
    if (sourceType && expectedType && typeof sourceType === 'object' && typeof expectedType === 'object') {
      return typeContractEquivalent(sourceType, expectedType, aliases);
    }
    return typeof sourceType === 'string'
      && typeof expectedType === 'string'
      && Array.isArray(aliases[sourceType])
      && aliases[sourceType].includes(expectedType);
  });
}

function stripImplicitOwnership(value) {
  // target v2 rows 冻结类型形状；live IDL 对 direct resource 边界补齐默认 borrow/transfer/caller，不得把该机械补齐误判为签名漂移。
  if (!value || typeof value !== 'object' || Array.isArray(value) || !['borrow', 'caller', 'transfer'].includes(value.ownership)) return value;
  const { ownership: _ownership, ...rest } = value;
  return rest;
}

function allocateCases(targetRows) {
  const allocation = new Map();
  for (const row of targetRows) {
    for (const caseId of row.caseIds ?? []) {
      const existing = allocation.get(caseId);
      const proposed = caseAllocationFor(caseId);
      if (existing) {
        existing.targetRowIds.push(row.rowId);
        continue;
      }
      allocation.set(caseId, {
        caseId,
        ...proposed,
        targetRowIds: [row.rowId],
      });
    }
  }
  return [...allocation.values()]
    .map((row) => ({ ...row, targetRowIds: row.targetRowIds.sort(compareCodeUnits) }))
    .sort((left, right) => compareCodeUnits(left.caseId, right.caseId));
}

function materializeCandidateManifest({ root, sourceRoot = root, target, current, observations, readback, readbackRows, cases, caseRows, oldSurfaceNegative }, { write = true, parentManifestDigest = null, parentCandidateId = null, deferDigestChainValidation = false } = {}) {
  const sourceDigestMap = sourceUnitDigestMap(sourceRoot, target.rows);
  const idlDigestMap = sortedDigestMap(Object.fromEntries(observations.modules.map((module) => [module.module, module.idlDigest])));
  const {
    artifactIndex,
    artifactIndexDigest,
    cabiDigestMap,
    oldSurfaceNegativeDigest,
    sdkDigestMap,
    templateDigestMap,
    wasmDigestMap,
  } = readGeneratorArtifactIndex(root, observations);
  const requiredProfiles = readRequiredProfiles(sourceRoot, current);
  const activeUnits = [...new Set(requiredProfiles.flatMap((profile) => profile.contractUnits))].sort(compareCodeUnits);
  assert.deepEqual(Object.keys(cabiDigestMap), activeUnits, 'generator C ABI artifact unit 集合漂移');
  assert.deepEqual(Object.keys(sdkDigestMap), activeUnits, 'generator SDK artifact unit 集合漂移');
  assert.deepEqual(Object.keys(wasmDigestMap), activeUnits, 'generator WASM artifact unit 集合漂移');
  const sourceTreeDigest = sha256OfCanonicalJson({
    currentInventoryIndexDigest: current.indexDigest ?? null,
    targetDecisionIndexDigest: target.index.indexDigest,
    sourceDigestMap,
    idlDigestMap,
    cabiDigestMap,
    artifactIndexDigest,
    oldSurfaceNegativeDigest,
    sdkDigestMap,
    wasmDigestMap,
    generatorDigestMap: observations.generatorDigestMap,
    templateDigestMap,
  });
  const aggregateArtifactDigest = sha256OfCanonicalJson({ cabiDigestMap, sdkDigestMap, wasmDigestMap });
  const receiptCoverageDigestMap = {
    caseAllocation: cases.caseAllocationDigest,
    contract: null,
    cutover: null,
    final: null,
    modules: null,
    ofstd: null,
  };
  const migrationRunId = selectMigrationRunId(null, {
    artifactIndexDigest,
    generationRunId: observations.generationRunId,
    sourceTreeDigest,
    targetDecisionIndexDigest: target.index.indexDigest,
    readbackDigest: readback.readbackDigest,
    caseAllocationDigest: cases.caseAllocationDigest,
  });
  const manifest = {
    schemaVersion: 'ofsl-v2-migration-candidate-manifest-1',
    status: 'contract-candidate-pending-core',
    manifestRevision: 1,
    previousManifestDigest: null,
    candidateId: null,
    parentCandidateId,
    parentManifestDigest,
    sourceCommit: null,
    baseSourceCommit: current.source?.sourceCommit ?? null,
    sourceTreeDigest,
    cutoverDigest: null,
    migrationRunId,
    generationRunId: observations.generationRunId,
    releaseVersion: readReleaseVersion(sourceRoot),
    targetDecisions: {
      path: TARGET_DECISIONS_PATH,
      aggregateDigest: target.index.aggregateDigest,
      indexDigest: target.index.indexDigest,
      rowCount: target.rows.length,
    },
    currentInventory: {
      path: CURRENT_INVENTORY_INDEX,
      indexDigest: current.indexDigest ?? null,
      rowsDigest: current.aggregate?.rowsDigest ?? null,
      rowCount: current.aggregate?.rowCount ?? null,
    },
    sourceDigestMap,
    idlDigestMap,
    cabiDigestMap,
    sdkDigestMap,
    wasmDigestMap,
    aggregateSourceDigest: sha256OfCanonicalJson(sourceDigestMap),
    aggregateIdlDigest: sha256OfCanonicalJson(idlDigestMap),
    aggregateArtifactDigest,
    generatorDigestMap: observations.generatorDigestMap,
    templateDigestMap,
    requiredProfiles: profileStages(requiredProfiles, idlDigestMap, cabiDigestMap, sdkDigestMap, wasmDigestMap),
    ...targetSets(sourceRoot),
    targetReadback: {
      path: `${REPORT_ROOT}/target-readback.json`,
      readbackDigest: readback.readbackDigest,
      indexDigest: readback.indexDigest,
      generatedCoreAnchor: readback.generatedCoreAnchor,
    },
    generatorArtifacts: {
      path: ARTIFACT_INDEX,
      indexDigest: artifactIndexDigest,
      oldSurfaceNegativeDigest,
      expectedCount: oldSurfaceNegative.expectedCount,
    },
    caseAllocation: {
      path: `${REPORT_ROOT}/case-allocation.json`,
      aggregateDigest: cases.aggregateDigest,
      caseAllocationDigest: cases.caseAllocationDigest,
      caseAllocationGraphDigest: cases.caseAllocationGraphDigest,
      caseRowCount: cases.caseRowCount,
      indexDigest: cases.indexDigest,
    },
    receiptCoverageDigestMap,
    receipts: {
      contractReceipt: null,
      cutoverReadyReceipt: null,
      cutoverReceipt: null,
      finalReceipt: null,
      moduleReceipt: null,
      ofstdReceipt: null,
    },
    candidateInputs: null,
    semanticCoreEvidence: null,
    dirtyState: { boundToCommit: false, sourceCommit: null },
    toolchainVersions: { node: process.version },
  };
  const materialized = { ...manifest, manifestDigest: sha256OfCanonicalJson(manifest) };
  validateCandidateManifest(materialized);
  if (!deferDigestChainValidation) validateCandidateDigestChain({
    candidate: materialized,
    artifacts: artifactIndex,
    readback,
    readbackRows,
    cases,
    caseRows,
    target,
    current,
    observations,
    root,
  });
  const text = `${JSON.stringify(sortKeysDeep(materialized), null, 2)}\n`;
  assert.ok(Buffer.byteLength(text, 'utf8') < 40_000, 'candidate manifest 超过40K');
  if (write) replacePendingCandidateManifest(root, text);
  return materialized;
}

function replacePendingCandidateManifest(root, text) {
  const reportDirectory = resolve(root, REPORT_ROOT);
  const manifestPath = resolve(root, CANDIDATE_MANIFEST);
  const stagedPath = resolve(reportDirectory, '.candidate-manifest.pending.json');
  assertContained(root, reportDirectory);
  assertContained(root, manifestPath);
  assertContained(root, stagedPath);
  if (existsSync(manifestPath)) assertReplaceablePendingManifest(manifestPath);
  if (existsSync(stagedPath)) unlinkSync(stagedPath);
  writeFileSync(stagedPath, text, 'utf8');
  renameSync(stagedPath, manifestPath);
}

function assertReplaceablePendingManifest(path) {
  const previous = JSON.parse(readFileSync(path, 'utf8'));
  const { manifestDigest, ...withoutDigest } = previous;
  assert.equal(manifestDigest, sha256OfCanonicalJson(withoutDigest), 'existing candidate manifest digest 漂移');
  assert.equal(previous.status, 'contract-candidate-pending-core', '只有 pending-core managed manifest 可被本批恢复性物化替换');
  assert.equal(previous.candidateId, null, '已分配 candidateId 的 manifest 不得被恢复性物化覆盖');
  assert.equal(previous.semanticCoreEvidence, null, '已绑定 Core evidence 的 manifest 不得被恢复性物化覆盖');
}

function sourceUnitDigestMap(sourceRoot, rows) {
  const pathsByUnit = new Map();
  for (const row of rows) {
    const paths = pathsByUnit.get(row.contractUnit) ?? new Set();
    paths.add(row.sourcePath);
    pathsByUnit.set(row.contractUnit, paths);
  }
  return sortedDigestMap(Object.fromEntries([...pathsByUnit.entries()].map(([unit, paths]) => {
    const pathDigests = Object.fromEntries([...paths].sort(compareCodeUnits).map((path) => [path, sha256(readFileSync(resolve(sourceRoot, path), 'utf8'))]));
    return [unit, sha256OfCanonicalJson(sortedDigestMap(pathDigests))];
  })));
}

function readReleaseVersion(sourceRoot) {
  return readJson(sourceRoot, 'packages/ofsl-runtime/package.json').version;
}

function readRequiredProfiles(sourceRoot, current) {
  const registry = readJson(sourceRoot, 'ofsl/registry/modules.json');
  const profiles = Object.keys(current.summary?.profiles ?? {}).sort(compareCodeUnits);
  return profiles
    .map((profile) => {
      const composition = registry.sdkCompositions?.[profile];
      const contractUnits = composition?.contractUnits ?? (registry.modules?.[profile] ? [profile] : null);
      assert.ok(contractUnits, `current inventory profile 未在唯一 module registry 注册：${profile}`);
      return { profile, contractUnits: [...contractUnits].sort(compareCodeUnits) };
    })
    .sort((left, right) => compareCodeUnits(left.profile, right.profile));
}

function profileStages(requiredProfiles, idlDigestMap, cabiDigestMap, sdkDigestMap, wasmDigestMap) {
  return requiredProfiles.map(({ profile, contractUnits }) => {
    const unitDigests = Object.fromEntries(contractUnits.map((unit) => [unit, {
      cabiDigest: cabiDigestMap[unit],
      idlDigest: idlDigestMap[unit],
      sdkDigest: sdkDigestMap[unit],
      wasmDigest: wasmDigestMap[unit],
    }]));
    return {
      profile,
      contractUnits,
      stage: 'idl-frozen',
      result: 'pending-core',
      reuse: false,
      digest: sha256OfCanonicalJson(unitDigests),
    };
  });
}

function targetSets(sourceRoot) {
  const registry = readJson(sourceRoot, 'ofsl/registry/sdk-targets.json');
  const targets = registry.targets ?? [];
  return {
    activeTargets: targets.filter((target) => target.supportStatus === 'active').map((target) => target.id).sort(compareCodeUnits),
    frozenTargets: targets.filter((target) => target.supportStatus === 'frozen').map((target) => target.id).sort(compareCodeUnits),
  };
}

function selectMigrationRunId(previous, inputs) {
  const reusable = previous?.receiptCoverageDigestMap?.caseAllocation === inputs.caseAllocationDigest
    && previous?.targetDecisions?.indexDigest === inputs.targetDecisionIndexDigest
    && previous?.targetReadback?.readbackDigest === inputs.readbackDigest;
  return reusable ? previous.migrationRunId : sha256OfCanonicalJson({ schemaVersion: 'ofsl-v2-migration-run-1', ...inputs });
}

function sortedDigestMap(map) {
  return Object.fromEntries(Object.entries(map).sort(([left], [right]) => compareCodeUnits(left, right)));
}

function materializeRows(rows, {
  root,
  indexPath,
  shardDirectory,
  schemaVersion,
  indexFields,
  digestField,
  rowKey = 'rowId',
  validate = null,
  deferredWrites = null,
}) {
  const ordered = [...rows].sort((left, right) => compareCodeUnits(left[rowKey], right[rowKey]));
  const groups = chunkRows(ordered);
  const stagedParts = groups.map((group, index) => {
    const path = `${shardDirectory}/part-${String(index).padStart(3, '0')}.jsonl`;
    const text = `${group.map((row) => JSON.stringify(sortKeysDeep(row))).join('\n')}\n`;
    const bytes = Buffer.from(text, 'utf8');
    assert.ok(bytes.length < 40_000, `${indexPath} shard 超过40K：${path}=${bytes.length}`);
    return { path, text, rowCount: group.length, sizeBytes: bytes.length, sha256: sha256(bytes) };
  });
  const aggregateDigest = sha256OfCanonicalJson(ordered);
  const parts = stagedParts.map(({ text: _text, ...part }) => part);
  const index = { schemaVersion, ...indexFields, parts, rowCount: ordered.length, aggregateDigest, [digestField]: aggregateDigest };
  const materialized = { ...index, indexDigest: sha256OfCanonicalJson(index) };
  const text = `${JSON.stringify(sortKeysDeep(materialized), null, 2)}\n`;
  assert.ok(Buffer.byteLength(text, 'utf8') < 40_000, `${indexPath} 超过40K`);
  validateMaterializedRows({ ordered, parts: stagedParts, index: materialized, indexPath, shardDirectory, rowKey });
  if (validate) validate({ index: materialized, rows: ordered });

  const write = () => {
    const absoluteDirectory = resolve(root, shardDirectory);
    assertContained(root, absoluteDirectory);
    mkdirSync(absoluteDirectory, { recursive: true });
    for (const entry of readdirSync(absoluteDirectory)) {
      if (/^part-\d{3}\.jsonl$/.test(entry)) unlinkSync(resolve(absoluteDirectory, entry));
    }
    for (const part of stagedParts) writeFileSync(resolve(root, part.path), part.text, 'utf8');
    writeFileSync(resolve(root, indexPath), text, 'utf8');
  };
  if (deferredWrites === null) write();
  else deferredWrites.push(write);
  return materialized;
}

function validateMaterializedRows({ ordered, parts, index, indexPath, shardDirectory, rowKey }) {
  assert.deepEqual(ordered.map((row) => row[rowKey]), [...ordered.map((row) => row[rowKey])].sort(compareCodeUnits), `${indexPath} ${rowKey} 排序漂移`);
  assert.equal(new Set(ordered.map((row) => row[rowKey])).size, ordered.length, `${indexPath} ${rowKey} 重复`);
  assert.equal(index.rowCount, ordered.length, `${indexPath} rowCount 漂移`);
  assert.equal(index.aggregateDigest, sha256OfCanonicalJson(ordered), `${indexPath} aggregateDigest 漂移`);
  const { indexDigest, ...withoutIndexDigest } = index;
  assert.equal(indexDigest, sha256OfCanonicalJson(withoutIndexDigest), `${indexPath} indexDigest 漂移`);
  const paths = new Set();
  for (const part of parts) {
    assert.equal(paths.has(part.path), false, `${indexPath} shard path 重复：${part.path}`);
    paths.add(part.path);
    assert.ok(part.path.startsWith(`${shardDirectory}/part-`), `${indexPath} shard path 非 canonical：${part.path}`);
    const bytes = Buffer.from(part.text, 'utf8');
    assert.ok(bytes.length < 40_000, `${indexPath} shard 超过40K：${part.path}`);
    assert.equal(part.sizeBytes, bytes.length, `${indexPath} shard size 漂移：${part.path}`);
    assert.equal(part.sha256, sha256(bytes), `${indexPath} shard digest 漂移：${part.path}`);
  }
}

function chunkRows(rows) {
  const groups = [];
  let current = [];
  let bytes = 0;
  for (const row of rows) {
    const rowBytes = Buffer.byteLength(`${JSON.stringify(sortKeysDeep(row))}\n`, 'utf8');
    assert.ok(rowBytes < 40_000, `candidate row 超过40K：${row.rowId ?? row.caseId}`);
    if (current.length > 0 && bytes + rowBytes > MAX_SHARD_BYTES) {
      groups.push(current);
      current = [];
      bytes = 0;
    }
    current.push(row);
    bytes += rowBytes;
  }
  if (current.length) groups.push(current);
  return groups;
}

function readTargetRows(root) {
  const index = readJson(root, TARGET_DECISIONS_PATH);
  const records = index.parts.map((part) => ({ path: part.path, text: readFileSync(resolve(root, 'tests/migration/v2', part.path), 'utf8') }));
  return { index, rows: validateTargetIndexDocument(index, records) };
}

function readIndexedRows(root, index) {
  assert.ok(Array.isArray(index?.parts) && index.parts.length > 0, 'receipt indexed evidence 缺少 parts');
  return index.parts.flatMap((part) => {
    const path = resolve(root, part.path);
    assertContained(root, path);
    const bytes = readFileSync(path);
    assert.equal(bytes.length, part.sizeBytes, `receipt indexed evidence shard size 漂移：${part.path}`);
    assert.equal(sha256(bytes), part.sha256, `receipt indexed evidence shard digest 漂移：${part.path}`);
    return bytes.toString('utf8').split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line));
  });
}

function readGeneratorArtifactIndex(root, observations) {
  const index = readJson(root, ARTIFACT_INDEX);
  assert.equal(index.schemaVersion, 'ofsl-v2-generator-artifact-index-1', 'generator artifact index schemaVersion 无效');
  assert.equal(index.generationRunId, observations.generationRunId, 'generator artifact index generationRunId 漂移');
  assert.equal(index.sourceObservationIndexDigest, observations.index.indexDigest, 'generator artifact index source observation 漂移');
  const { indexDigest, ...withoutDigest } = index;
  assert.equal(indexDigest, sha256OfCanonicalJson(withoutDigest), 'generator artifact index digest 漂移');
  const modules = [...(index.modules ?? [])].sort((left, right) => compareCodeUnits(left.module, right.module));
  assert.equal(new Set(modules.map((module) => module.module)).size, modules.length, 'generator artifact index module 重复');
  assert.deepEqual(Object.keys(index.templateDigestMap ?? {}), Object.keys(index.templateDigestMap ?? {}).sort(compareCodeUnits),
    'generator artifact index templateDigestMap 必须严格排序');
  assert.equal(Object.keys(index.templateDigestMap ?? {}).length > 0, true,
    'generator artifact index 必须绑定完整模板集合');
  return {
    artifactIndex: index,
    artifactIndexDigest: index.indexDigest,
    cabiDigestMap: sortedDigestMap(Object.fromEntries(modules.map((module) => [module.module, module.cabiDigest]))),
    oldSurfaceNegativeDigest: sha256OfCanonicalJson(index.oldSurfaceNegative ?? []),
    sdkDigestMap: sortedDigestMap(Object.fromEntries(modules.map((module) => [module.module, module.sdkDigest]))),
    templateDigestMap: sortedDigestMap(index.templateDigestMap ?? {}),
    wasmDigestMap: sortedDigestMap(Object.fromEntries(modules.map((module) => [module.module, module.wasmDigest]))),
  };
}

function readJson(root, path) {
  return JSON.parse(readFileSync(resolve(root, path), 'utf8'));
}

function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

function assertContained(root, path) {
  const relation = relative(resolve(root), resolve(path));
  assert.ok(relation === '' || (relation !== '..' && !relation.startsWith(`..${sep}`)), `candidate path 越界：${path}`);
}

function runCli() {
  const wantsContractReceipt = process.argv.includes('--contract-receipt');
  const repairLegacy = process.argv.includes('--repair-legacy-contract-receipt');
  if (!wantsContractReceipt && !repairLegacy) return;
  assert.equal(wantsContractReceipt, true, '--repair-legacy-contract-receipt 必须与 --contract-receipt 同时使用');
  const unknown = process.argv.slice(2).filter((argument) => ![
    '--contract-receipt',
    '--repair-legacy-contract-receipt',
  ].includes(argument));
  assert.equal(unknown.length, 0, `candidate materializer 参数无效：${unknown.join(',')}`);
  const { candidate, receipt, alreadyCurrent = false } = materializeContractReceipt({ repairLegacy });
  console.log(JSON.stringify({
    status: candidate.status,
    alreadyCurrent,
    migrationRunId: candidate.migrationRunId,
    manifestDigest: candidate.manifestDigest,
    receiptDigest: receipt.receiptDigest,
  }, null, 2));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    runCli();
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
