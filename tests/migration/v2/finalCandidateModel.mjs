import assert from 'node:assert/strict';

import { sha256OfCanonicalJson } from '../../../scripts/release/lib/release-utils.mjs';
import {
  validateCandidateManifest,
  validateContractTransition,
  validateContractReceipt,
} from './contractReceiptModel.mjs';
import {
  validateOfstdReceipt,
} from './ofstdReceiptModel.mjs';
import {
  validateModulesReceipt,
} from './modulesReceiptModel.mjs';
import { validateModuleDeletionAllowlist } from './moduleDeletionAllowlist.mjs';
import { validateProfileClosureEvidence } from './profileClosure.mjs';

const DIGEST = /^[0-9a-f]{64}$/u;
const COMMIT = /^[0-9a-f]{40}$/u;
const READY_SCHEMA = 'ofsl-v2-cutover-ready-receipt-1';
const APPLIED_SCHEMA = 'ofsl-v2-cutover-applied-receipt-1';
const MANIFEST_SCHEMA = 'ofsl-v2-migration-candidate-manifest-1';
const MANIFEST_PATH = 'reports/migrations/v2/candidate-manifest.json';
const VERSION = '2.0.0';
const AGAINST_VERSION = '0.8.0';
const PROFILE_ORDER = Object.freeze(['crypto', 'filesystem', 'logger', 'ofstd']);

export const CUTOVER_READY_RECEIPT_PATH = 'reports/migrations/v2/cutover-ready-receipt.json';
export const CUTOVER_RECEIPT_PATH = 'reports/migrations/v2/cutover-receipt.json';
export const REQUIRED_FINAL_PROFILES = PROFILE_ORDER;

/**
 * 签发前置审计回执；只组装内存对象，不读取或写入文件。
 */
export function createCutoverReadyReceipt(inputs) {
  const context = validatePreCutoverInputs(inputs);
  const coverage = buildReadyCoverage(context);
  const receipt = {
    schemaVersion: READY_SCHEMA,
    receiptName: 'CUTOVER_READY',
    status: 'cutover-ready',
    migrationRunId: context.candidate.migrationRunId,
    releaseVersion: VERSION,
    cutoverDigest: null,
    candidateManifest: {
      path: MANIFEST_PATH,
      manifestDigest: context.candidate.manifestDigest,
      manifestRevision: context.candidate.manifestRevision,
    },
    previousManifestDigest: context.candidate.manifestDigest,
    contractReceipt: receiptRef('reports/migrations/v2/contract-receipt.json', context.contractReceipt),
    ofstdReceipt: receiptRef('reports/migrations/v2/ofstd-receipt.json', context.ofstdReceipt),
    moduleReceipt: receiptRef('reports/migrations/v2/modules-receipt.json', context.modulesReceipt),
    deletionAllowlist: {
      path: 'reports/migrations/v2/modules-deletion-allowlist.json',
      allowlistDigest: context.deletionAllowlist.allowlistDigest,
      entryCount: context.deletionAllowlist.summary.declarationCount,
    },
    profileClosure: {
      path: 'reports/migrations/v2/profile-closure.json',
      closureDigest: context.profileClosure.closureDigest,
    },
    targetDecisions: pickTargetDigest(context.targetDecisions),
    requiredProfiles: context.requiredProfiles.map(({ profile }) => profile),
    coverage,
    coverageDigest: sha256OfCanonicalJson(coverage),
  };
  return withDigest(receipt);
}

export function validateCutoverReadyReceipt(receipt, inputs) {
  assert.equal(receipt?.schemaVersion, READY_SCHEMA, 'CUTOVER_READY schemaVersion 无效');
  assert.equal(receipt?.receiptName, 'CUTOVER_READY', 'CUTOVER_READY receipt 名称无效');
  assert.equal(receipt?.status, 'cutover-ready', 'CUTOVER_READY status 无效');
  assert.equal(receipt?.releaseVersion, VERSION, 'CUTOVER_READY version 必须为2.0.0');
  assert.equal(receipt?.cutoverDigest, null, 'CUTOVER_READY 不得提前绑定 cutoverDigest');
  assertDigest(receipt?.receiptDigest, 'CUTOVER_READY receiptDigest');
  assert.equal(receipt.receiptDigest, sha256OfCanonicalJson(withoutField(receipt, 'receiptDigest')),
    'CUTOVER_READY receiptDigest 漂移');
  const context = validatePreCutoverInputs(inputs);
  assert.equal(receipt.migrationRunId, context.candidate.migrationRunId, 'CUTOVER_READY migrationRunId 漂移');
  assert.equal(receipt.previousManifestDigest, context.candidate.manifestDigest,
    'CUTOVER_READY predecessor digest 漂移');
  assert.deepEqual(receipt.candidateManifest, {
    path: MANIFEST_PATH,
    manifestDigest: context.candidate.manifestDigest,
    manifestRevision: context.candidate.manifestRevision,
  }, 'CUTOVER_READY candidate manifest binding 漂移');
  assert.deepEqual(receipt.requiredProfiles, context.requiredProfiles.map(({ profile }) => profile),
    'CUTOVER_READY requiredProfiles 漂移');
  assert.deepEqual(receipt.coverage, buildReadyCoverage(context), 'CUTOVER_READY coverage 漂移');
  assert.equal(receipt.coverageDigest, sha256OfCanonicalJson(receipt.coverage), 'CUTOVER_READY coverageDigest 漂移');
  return receipt;
}

/**
 * 在同一 migration run 上追加 CUTOVER_APPLIED，并同时冻结 clean candidate 输入。
 * 该函数只返回新 manifest 与其 cutover receipt，不执行实际删除、cutover 或构建。
 */
export function createCutoverAppliedManifest({
  candidate,
  cutoverReadyReceipt,
  contractReceipt,
  ofstdReceipt,
  modulesReceipt,
  deletionAllowlist,
  profileClosure,
  targetDecisions,
  oldSurfaceNegative,
  postCutoverSourceTreeDigest,
  cutoverDigest,
  sourceCommit,
  toolchain,
  candidateId,
  root = process.cwd(),
  sourceRoot = root,
  version = VERSION,
  allowHistoricalEvidence = false,
  allowHistoricalPerformance = true,
}) {
  assert.equal(version, VERSION, 'CUTOVER_APPLIED version 必须为2.0.0');
  const readyInputs = {
    candidate,
    contractReceipt,
    ofstdReceipt,
    modulesReceipt,
    deletionAllowlist,
    profileClosure,
    targetDecisions,
    root,
    sourceRoot,
    allowHistoricalEvidence,
    allowHistoricalPerformance,
  };
  validateCutoverReadyReceipt(cutoverReadyReceipt, readyInputs);
  assertDigest(postCutoverSourceTreeDigest, 'postCutoverSourceTreeDigest');
  assertDigest(cutoverDigest, 'cutoverDigest');
  assert.match(sourceCommit ?? '', COMMIT, 'sourceCommit 无效');
  assert.notEqual(sourceCommit, '0'.repeat(40), 'sourceCommit 不得为零 commit');
  assertNonEmptyId(candidateId, 'candidateId');
  const normalizedToolchain = requireToolchain(toolchain);
  const requiredProfiles = canonicalizeRequiredProfiles(candidate.requiredProfiles);
  const oldSurface = validateOldSurfaceNegative(oldSurfaceNegative, candidate);
  const cutoverReceipt = createCutoverReceipt({
    candidate,
    cutoverReadyReceipt,
    postCutoverSourceTreeDigest,
    cutoverDigest,
    sourceCommit,
    toolchain: normalizedToolchain,
    candidateId,
    version,
    requiredProfiles,
    oldSurface,
  });
  const candidateInputs = {
    candidateId,
    postCutoverSourceTreeDigest,
    cutoverDigest,
    version,
    againstVersion: AGAINST_VERSION,
    toolchain: normalizedToolchain,
    requiredProfiles,
    receiptCoverageDigestMap: {
      caseAllocation: candidate.receiptCoverageDigestMap.caseAllocation,
    },
  };
  const { manifestDigest: _previousDigest, ...candidateWithoutDigest } = candidate;
  const next = {
    ...candidateWithoutDigest,
    schemaVersion: MANIFEST_SCHEMA,
    status: 'cutover-applied',
    manifestRevision: candidate.manifestRevision + 1,
    previousManifestDigest: candidate.manifestDigest,
    releaseVersion: version,
    version,
    againstVersion: AGAINST_VERSION,
    sourceTreeDigest: postCutoverSourceTreeDigest,
    sourceCommit,
    cutoverDigest,
    candidateId,
    candidateInputs,
    requiredProfiles,
    toolchain: normalizedToolchain,
    toolchainVersions: normalizedToolchain,
    dirtyState: { boundToCommit: true, sourceCommit },
    receiptCoverageDigestMap: {
      ...candidate.receiptCoverageDigestMap,
      cutover: cutoverReceipt.coverageDigest,
      final: null,
    },
    receipts: {
      ...candidate.receipts,
      cutoverReadyReceipt: {
        path: CUTOVER_READY_RECEIPT_PATH,
        receiptDigest: cutoverReadyReceipt.receiptDigest,
      },
      cutoverReceipt: {
        path: CUTOVER_RECEIPT_PATH,
        receiptDigest: cutoverReceipt.receiptDigest,
        coverageDigest: cutoverReceipt.coverageDigest,
        oldSurfaceNegativeDigest: cutoverReceipt.oldSurfaceNegativeDigest,
        oldSurfaceNegativeExpectedCount: cutoverReceipt.oldSurfaceNegativeExpectedCount,
      },
    },
  };
  return { ...next, manifestDigest: sha256OfCanonicalJson(next) };
}

export const transitionCandidateToCutoverApplied = createCutoverAppliedManifest;

export function validateCutoverAppliedManifest({
  manifest,
  predecessor,
  cutoverReadyReceipt,
  oldSurfaceNegative,
}) {
  validateCandidateParentIdentity(manifest, predecessor);
  assert.equal(manifest?.schemaVersion, MANIFEST_SCHEMA, 'CUTOVER_APPLIED manifest schemaVersion 无效');
  assert.equal(manifest?.status, 'cutover-applied', 'CUTOVER_APPLIED manifest status 无效');
  assert.ok(predecessor && typeof predecessor === 'object', 'CUTOVER_APPLIED 缺少 predecessor');
  assert.equal(manifest.manifestRevision, predecessor.manifestRevision + 1,
    'CUTOVER_APPLIED revision 必须为 predecessor+1');
  assert.equal(manifest.previousManifestDigest, predecessor.manifestDigest,
    'CUTOVER_APPLIED previousManifestDigest 漂移');
  assert.equal(manifest.manifestDigest, sha256OfCanonicalJson(withoutField(manifest, 'manifestDigest')),
    'CUTOVER_APPLIED manifestDigest 漂移');
  assert.equal(manifest.candidateId, manifest.candidateInputs?.candidateId, 'candidateId 未冻结到 candidateInputs');
  assertNonEmptyId(manifest.candidateId, 'candidateId');
  assertDigest(manifest.sourceTreeDigest, 'CUTOVER_APPLIED sourceTreeDigest');
  assertDigest(manifest.cutoverDigest, 'CUTOVER_APPLIED cutoverDigest');
  assert.match(manifest.sourceCommit ?? '', COMMIT, 'CUTOVER_APPLIED sourceCommit 无效');
  assert.equal(manifest.sourceCommit, manifest.dirtyState?.sourceCommit, 'sourceCommit/dirtyState 漂移');
  assert.equal(manifest.dirtyState?.boundToCommit, true, 'CUTOVER_APPLIED 必须绑定 clean source commit');
  assert.equal(manifest.version, VERSION, 'CUTOVER_APPLIED version 必须为2.0.0');
  assert.equal(manifest.releaseVersion, VERSION, 'CUTOVER_APPLIED releaseVersion 必须为2.0.0');
  assert.equal(manifest.againstVersion, AGAINST_VERSION, 'CUTOVER_APPLIED baseline 必须冻结为0.8.0');
  assert.equal(manifest.candidateInputs.againstVersion, manifest.againstVersion,
    'candidateInputs baseline 与 manifest 漂移');
  assert.deepEqual(manifest.requiredProfiles.map(({ profile }) => profile), PROFILE_ORDER,
    'CUTOVER_APPLIED requiredProfiles 顺序漂移');
  assert.deepEqual(manifest.candidateInputs.requiredProfiles, manifest.requiredProfiles,
    'candidateInputs.requiredProfiles 未冻结 manifest 输入');
  assert.equal(manifest.candidateInputs.postCutoverSourceTreeDigest, manifest.sourceTreeDigest,
    'candidateInputs postCutoverSourceTreeDigest 漂移');
  assert.equal(manifest.candidateInputs.cutoverDigest, manifest.cutoverDigest,
    'candidateInputs cutoverDigest 漂移');
  assert.equal(manifest.candidateInputs.version, VERSION, 'candidateInputs version 漂移');
  assert.deepEqual(manifest.candidateInputs.toolchain, manifest.toolchain,
    'candidateInputs toolchain 漂移');
  assert.equal(manifest.candidateInputs.receiptCoverageDigestMap?.caseAllocation,
    manifest.receiptCoverageDigestMap.caseAllocation, 'candidateInputs case allocation 漂移');
  assert.equal(manifest.receipts?.cutoverReadyReceipt?.path, CUTOVER_READY_RECEIPT_PATH,
    'CUTOVER_READY receipt path 无效');
  assert.equal(manifest.receipts?.cutoverReadyReceipt?.receiptDigest, cutoverReadyReceipt?.receiptDigest,
    'CUTOVER_READY receipt digest 未绑定');
  const cutoverReceipt = manifest.receipts?.cutoverReceipt;
  assert.equal(cutoverReceipt?.path, CUTOVER_RECEIPT_PATH, 'CUTOVER_APPLIED receipt path 无效');
  assertDigest(cutoverReceipt?.receiptDigest, 'CUTOVER_APPLIED receipt digest');
  assert.equal(manifest.receiptCoverageDigestMap.cutover, cutoverReceipt.coverageDigest,
    'CUTOVER_APPLIED coverage map 漂移');
  if (oldSurfaceNegative !== undefined) {
    const oldSurface = validateOldSurfaceNegative(oldSurfaceNegative, predecessor);
    assert.equal(cutoverReceipt.oldSurfaceNegativeDigest, sha256OfCanonicalJson(oldSurface),
      'old-surface negative digest 漂移');
  }
  return manifest;
}

export function validateCandidateParentIdentity(manifest, predecessor = null) {
  if (predecessor !== null) {
    for (const key of ['parentCandidateId', 'parentManifestDigest']) {
      assert.equal(manifest?.[key], predecessor[key], `candidate ${key} 必须保持 predecessor 原值`);
    }
  }
  if (manifest?.parentCandidateId === null || manifest?.parentCandidateId === undefined) return;
  assert.match(manifest.parentCandidateId, /^ofsl-v2-[0-9a-f]{16}$/u, 'parentCandidateId 无效');
  assertDigest(manifest.parentManifestDigest, 'failed successor parentManifestDigest');
  if (manifest.candidateId !== null) assert.notEqual(manifest.candidateId, manifest.parentCandidateId,
    'failed successor 不得复用失败父 candidateId');
}

export const validateCutoverApplied = validateCutoverAppliedManifest;

function validatePreCutoverInputs({
  candidate,
  contractReceipt,
  ofstdReceipt,
  modulesReceipt,
  deletionAllowlist,
  profileClosure,
  targetDecisions,
  root = process.cwd(),
  sourceRoot = root,
  allowHistoricalEvidence = false,
  allowHistoricalPerformance = true,
}) {
  validateCandidateManifest(candidate, { allowHistoricalEvidence });
  assert.equal(candidate.status, 'modules-green', 'CUTOVER_READY 只能承接 modules-green');
  assert.equal(candidate.manifestRevision, 4, 'CUTOVER_READY 只能承接 manifest r4');
  assert.equal(candidate.candidateId, null, 'pre-cutover candidateId 必须为 null');
  assert.equal(candidate.sourceCommit, null, 'pre-cutover sourceCommit 必须为 null');
  assert.equal(candidate.cutoverDigest, null, 'pre-cutover cutoverDigest 必须为 null');
  assert.equal(candidate.candidateInputs, null, 'pre-cutover candidateInputs 必须为 null');
  const contractCandidate = ofstdReceipt?.previousManifestSnapshot;
  const ofstdCandidate = modulesReceipt?.previousManifestSnapshot;
  assert.ok(contractCandidate && ofstdCandidate, '三层 receipt predecessor snapshot 缺失');
  validateCandidateManifest(contractCandidate, { allowHistoricalEvidence });
  validateCandidateManifest(ofstdCandidate, { allowHistoricalEvidence });
  validateContractTransition({
    candidate: contractCandidate,
    receipt: contractReceipt,
    root,
    sourceRoot,
    allowHistoricalEvidence,
  });
  validateOfstdReceipt({ ...ofstdReceipt }, {
    candidate: contractCandidate,
    validateContractReceipt: false,
    root,
    sourceRoot,
    allowHistoricalEvidence,
    allowHistoricalPerformance,
  });
  validateModulesReceipt(modulesReceipt, {
    candidate: ofstdCandidate,
    validatePredecessor: false,
    root,
    sourceRoot,
    allowHistoricalEvidence,
    allowHistoricalPerformance,
  });
  assert.equal(contractReceipt?.migrationRunId, candidate.migrationRunId, 'contract receipt migrationRunId 漂移');
  assert.equal(ofstdReceipt?.migrationRunId, candidate.migrationRunId, 'OFSTD receipt migrationRunId 漂移');
  assert.equal(modulesReceipt?.migrationRunId, candidate.migrationRunId, 'modules receipt migrationRunId 漂移');
  assert.equal(contractCandidate.status, 'contract-green', 'OFSTD predecessor 必须为 contract-green');
  assert.equal(ofstdCandidate.status, 'ofstd-green', 'modules predecessor 必须为 ofstd-green');
  validateModuleDeletionAllowlist(deletionAllowlist, { current: false });
  validateProfileClosureEvidence(profileClosure);
  assert.equal(profileClosure.version, VERSION, 'profile closure version 必须为2.0.0');
  const requiredProfiles = canonicalizeRequiredProfiles(candidate.requiredProfiles);
  assert.deepEqual(new Set(profileClosure.profiles.map(({ profile }) => profile)), new Set(PROFILE_ORDER),
    'profile closure required profile 集合漂移');
  validateTargetDigestSummary(targetDecisions);
  assertDigest(candidate.receiptCoverageDigestMap?.caseAllocation, 'candidate case allocation coverage digest');
  return {
    candidate,
    contractReceipt,
    ofstdReceipt,
    modulesReceipt,
    deletionAllowlist,
    profileClosure,
    targetDecisions,
    requiredProfiles,
  };
}

function buildReadyCoverage(context) {
  return {
    migrationRunId: context.candidate.migrationRunId,
    requiredProfiles: context.requiredProfiles.map(({ profile }) => profile),
    contractReceiptDigest: context.contractReceipt.receiptDigest,
    contractCoverageDigest: context.contractReceipt.coverageDigest,
    ofstdReceiptDigest: context.ofstdReceipt.receiptDigest,
    ofstdCoverageDigest: context.ofstdReceipt.coverageDigest,
    modulesReceiptDigest: context.modulesReceipt.receiptDigest,
    modulesCoverageDigest: context.modulesReceipt.coverageDigest,
    caseAllocationCoverageDigest: context.candidate.receiptCoverageDigestMap.caseAllocation,
    deletionAllowlistDigest: context.deletionAllowlist.allowlistDigest,
    profileClosureDigest: context.profileClosure.closureDigest,
    targetDecisionIndexDigest: context.targetDecisions.indexDigest,
    targetDecisionAggregateDigest: context.targetDecisions.aggregateDigest,
  };
}

export function createCutoverReceipt({
  candidate,
  cutoverReadyReceipt,
  postCutoverSourceTreeDigest,
  cutoverDigest,
  sourceCommit,
  toolchain,
  candidateId,
  version,
  requiredProfiles,
  oldSurface,
}) {
  const coverage = {
    migrationRunId: candidate.migrationRunId,
    candidateId,
    version,
    sourceCommit,
    postCutoverSourceTreeDigest,
    cutoverDigest,
    toolchain,
    requiredProfiles: requiredProfiles.map(({ profile }) => profile),
    caseAllocationCoverageDigest: candidate.receiptCoverageDigestMap.caseAllocation,
    oldSurfaceNegativeDigest: sha256OfCanonicalJson(oldSurface),
    oldSurfaceNegativeExpectedCount: oldSurface.length,
  };
  return withDigest({
    schemaVersion: APPLIED_SCHEMA,
    receiptName: 'CUTOVER_APPLIED',
    status: 'cutover-applied',
    migrationRunId: candidate.migrationRunId,
    releaseVersion: version,
    candidateManifest: { path: MANIFEST_PATH, manifestDigest: candidate.manifestDigest, manifestRevision: candidate.manifestRevision },
    previousManifestDigest: candidate.manifestDigest,
    cutoverReadyReceiptDigest: cutoverReadyReceipt.receiptDigest,
    oldSurfaceNegativeDigest: sha256OfCanonicalJson(oldSurface),
    oldSurfaceNegativeExpectedCount: oldSurface.length,
    postCutoverSourceTreeDigest,
    cutoverDigest,
    sourceCommit,
    toolchain,
    candidateId,
    requiredProfiles: requiredProfiles.map(({ profile }) => profile),
    coverage,
    coverageDigest: sha256OfCanonicalJson(coverage),
  });
}

function validateTargetDigestSummary(value) {
  assert.ok(value && typeof value === 'object' && !Array.isArray(value), 'target decisions summary 缺失');
  assertDigest(value.indexDigest, 'target decisions indexDigest');
  assertDigest(value.aggregateDigest, 'target decisions aggregateDigest');
  assert.ok(Number.isInteger(value.rowCount) && value.rowCount > 0, 'target decisions rowCount 无效');
  assert.deepEqual(value.blockerReasons ?? [], [], 'target decisions 存在 blockerReasons');
  if (value.status !== undefined) assert.equal(value.status, 'cutover-ready', 'target decisions status 无效');
}

function canonicalizeRequiredProfiles(profiles) {
  assert.ok(Array.isArray(profiles), 'requiredProfiles 必须为数组');
  assert.deepEqual(new Set(profiles.map(({ profile }) => profile)), new Set(PROFILE_ORDER),
    'requiredProfiles 必须严格覆盖四个 required profile');
  assert.equal(profiles.length, PROFILE_ORDER.length, 'requiredProfiles 不得重复');
  const byName = new Map();
  for (const profile of profiles) {
    assert.ok(profile && typeof profile === 'object', 'requiredProfiles entry 无效');
    assert.ok(Array.isArray(profile.contractUnits) && profile.contractUnits.length > 0,
      `requiredProfiles ${profile.profile} 缺少 contractUnits`);
    assert.equal(byName.has(profile.profile), false, `requiredProfiles profile 重复：${profile.profile}`);
    byName.set(profile.profile, structuredClone(profile));
  }
  return PROFILE_ORDER.map((name) => byName.get(name));
}

function validateOldSurfaceNegative(entries, candidate) {
  assert.ok(Array.isArray(entries) && entries.length > 0, 'old surface negative 必须是非空数组');
  const paths = entries.map((entry) => entry?.path);
  assert.equal(new Set(paths).size, paths.length, 'old surface negative path 重复');
  assert.deepEqual(paths, [...paths].sort(), 'old surface negative path 未排序');
  for (const entry of entries) {
    assert.equal(entry?.absent, true, `old surface 仍存在：${entry?.path ?? '<unknown>'}`);
    assert.match(entry?.sha256 ?? '', DIGEST, `old surface negative sha256 无效：${entry?.path ?? '<unknown>'}`);
    assert.ok(Array.isArray(entry.legacyTokens) && entry.legacyTokens.length > 0,
      `old surface negative legacyTokens 缺失：${entry?.path ?? '<unknown>'}`);
  }
  const expectedCount = candidate?.generatorArtifacts?.expectedCount;
  if (Number.isInteger(expectedCount)) assert.equal(entries.length, expectedCount, 'old surface negative 数量漂移');
  return entries.map((entry) => structuredClone(entry));
}

function receiptRef(path, receipt) {
  return { path, receiptDigest: receipt.receiptDigest, coverageDigest: receipt.coverageDigest };
}

function pickTargetDigest(value) {
  return { path: value.path ?? 'tests/migration/v2/target-decisions.json', indexDigest: value.indexDigest, aggregateDigest: value.aggregateDigest, rowCount: value.rowCount };
}

function requireToolchain(value) {
  assert.ok(value && typeof value === 'object' && !Array.isArray(value), 'toolchain 必须为 object');
  const keys = Object.keys(value).sort();
  assert.ok(keys.length > 0, 'toolchain 不得为空');
  for (const key of keys) {
    assert.match(key, /^[A-Za-z][A-Za-z0-9_.-]*$/u, `toolchain key 无效：${key}`);
    assert.equal(typeof value[key], 'string', `toolchain ${key} 必须为字符串`);
    assert.ok(value[key].length > 0, `toolchain ${key} 不得为空`);
  }
  return Object.fromEntries(keys.map((key) => [key, value[key]]));
}

function assertDigest(value, label) { assert.match(value ?? '', DIGEST, `${label} 缺失或格式无效`); }
function assertNonEmptyId(value, label) {
  assert.equal(typeof value, 'string', `${label} 必须为字符串`);
  assert.ok(value.trim().length > 0 && !/\s/u.test(value), `${label} 必须为非空无空白字符串`);
}
function withDigest(value) { return { ...value, receiptDigest: sha256OfCanonicalJson(value) }; }
function withoutField(value, field) { const { [field]: _removed, ...rest } = value; return rest; }
