import assert from 'node:assert/strict';
import { validateLocalPerformanceEvidence } from './localPerformanceAcceptance.mjs';

import { sha256OfCanonicalJson } from '../../../scripts/release/lib/release-utils.mjs';
import { validateModuleDeletionAllowlist } from './moduleDeletionAllowlist.mjs';
import { validateOfstdTransition, OFSTD_RECEIPT_PATH } from './ofstdReceiptModel.mjs';
import { validateProfileClosureEvidence } from './profileClosure.mjs';
import { validateCandidateManifest } from './contractReceiptModel.mjs';
import { buildModulesProfileExpectations, createDeferredCurrentModulesProfileExpectations } from './modulesProfileExpectations.mjs';

export const MODULES_RECEIPT_PATH = 'reports/migrations/v2/modules-receipt.json';
const DIGEST = /^[0-9a-f]{64}$/;
export const MODULES_PROFILE_EXPECTATIONS = createDeferredCurrentModulesProfileExpectations();
export const MODULES_AGGREGATE_GROUPS = Object.freeze([
  { label: 'core-binding', args: ['--test', 'tests/crypto/cryptoV2CoreBinding.test.mjs',
    'tests/filesystem/filesystemV2CoreBinding.test.mjs', 'tests/logger/loggerV2CoreBinding.test.mjs'] },
  { label: 'owner-adapter', args: ['--test', 'tests/framework/adapters/wasm-owner-dispatch.test.mjs'] },
  { label: 'generator-regression', args: ['--test', 'tests/generator/v2CppCanonicalTypedAdapter.test.mjs',
    'tests/generator/v2TsNamedTypeMethodBody.test.mjs'] },
].map((group) => Object.freeze({ ...group, args: Object.freeze(group.args) })));

export function parseModulesAggregateTap(stdout) {
  assert.match(stdout, /^TAP version 13\r?$/mu, 'modules aggregate 缺少原 TAP header');
  const summary = Object.fromEntries(['tests', 'suites', 'pass', 'fail', 'cancelled', 'skipped', 'todo'].map((key) => {
    const matches = [...stdout.matchAll(new RegExp(`^# ${key} (\\d+)\\r?$`, 'gmu'))];
    assert.equal(matches.length, 1, `modules aggregate TAP ${key} 缺失或重复`);
    return [key, Number(matches[0][1])];
  }));
  const plans = [...stdout.matchAll(/^1\.\.(\d+)\r?$/gmu)];
  assert.equal(plans.length, 1, 'modules aggregate TAP plan 缺失或重复');
  const results = [...stdout.matchAll(/^(ok|not ok) (\d+)(?: - [^\r\n]*)?\r?$/gmu)];
  const topLevelTests = Number(plans[0][1]);
  assert.ok(topLevelTests > 0 && results.length === topLevelTests, 'modules aggregate TAP plan/结果不完整');
  assert.deepEqual(results.map((match) => Number(match[2])), results.map((_, index) => index + 1),
    'modules aggregate TAP result 顺序或编号漂移');
  const allResults = [...stdout.matchAll(/^\s*(?:ok|not ok) \d+(?: - [^\r\n]*)?\r?$/gmu)];
  assert.equal(allResults.length, summary.tests + summary.suites, 'modules aggregate TAP tests/suites 与结果数量不一致');
  assert.doesNotMatch(stdout, /^\s*not ok\b|^\s*(?:ok|not ok) .*#\s*(?:SKIP|TODO)\b/gmu,
    'modules aggregate TAP 存在失败或未执行项');
  return validateModulesAggregateTapSummary({ ...summary, topLevelTests });
}

function validateModulesAggregateTapSummary(summary) {
  assert.ok(Number.isSafeInteger(summary?.tests) && summary.tests > 0, 'modules aggregate TAP tests 无效或为空');
  assert.equal(summary.pass, summary.tests, 'modules aggregate TAP tests/pass 不一致');
  assert.ok(Number.isSafeInteger(summary.suites) && summary.suites >= 0, 'modules aggregate TAP suites 无效');
  assert.ok(Number.isSafeInteger(summary.topLevelTests) && summary.topLevelTests > 0
    && summary.topLevelTests <= summary.tests, 'modules aggregate TAP 顶层执行数量无效');
  for (const key of ['fail', 'cancelled', 'skipped', 'todo']) {
    assert.equal(summary[key], 0, `modules aggregate TAP ${key} 必须为0`);
  }
  return summary;
}

export function createModulesAggregateResult(tapSummaries) {
  assert.deepEqual(Object.keys(tapSummaries ?? {}).sort(), MODULES_AGGREGATE_GROUPS.map((group) => group.label).sort(),
    'modules aggregate TAP 分组 exact-set 漂移');
  for (const summary of Object.values(tapSummaries)) validateModulesAggregateTapSummary(summary);
  return { ownerAdapterTestCount: tapSummaries['owner-adapter'].tests,
    generatorRegressionTestCount: tapSummaries['generator-regression'].tests,
    generatorRegressionFileTestCount: tapSummaries['generator-regression'].tests,
    coreBindingTestCount: tapSummaries['core-binding'].tests, tapSummaries };
}

export function createModulesReceipt({
  candidate,
  ofstdReceipt,
  contractReceipt,
  evidence,
  deletionAllowlist,
  root = process.cwd(),
  sourceRoot = root,
  allowHistoricalPerformance = false,
}) {
  validateOfstdTransition({
    candidate,
    receipt: ofstdReceipt,
    contractReceipt,
    root,
    sourceRoot,
    allowHistoricalPerformance,
  });
  const expectations = buildModulesProfileExpectations({ sourceRoot, candidate });
  validateModulesEvidenceWithExpectations(evidence, candidate, expectations, { root, sourceRoot, producerOutputRoot: root });
  validateModuleDeletionAllowlist(deletionAllowlist, { root });
  assert.equal(evidence.deletionAllowlistDigest, deletionAllowlist.allowlistDigest,
    'modules evidence deletion allowlist digest 漂移');
  assert.equal(evidence.deletionAllowlistEntryCount, deletionAllowlist.summary.declarationCount,
    'modules evidence deletion allowlist count 漂移');

  const coverage = {
    activeMethodCount: Object.values(expectations).reduce((total, item) => total + item.activeMethodCount, 0),
    profiles: evidence.profiles,
    aggregate: evidence.aggregate,
    sourceCoverage: evidence.sourceCoverage,
    profileClosureDigest: evidence.profileClosure.closureDigest,
    deletionAllowlistDigest: deletionAllowlist.allowlistDigest,
    deletionAllowlistEntryCount: deletionAllowlist.summary.declarationCount,
    caseAllocationDigest: candidate.receiptCoverageDigestMap.caseAllocation,
  };
  const coverageDigest = sha256OfCanonicalJson(coverage);
  const semanticCoreEvidence = {
    schemaVersion: evidence.schemaVersion,
    scope: 'modules',
    sourceCoverageDigest: evidence.sourceCoverage.digest,
    aggregateResultDigest: evidence.aggregate.resultDigest,
    profileResultDigestMap: Object.fromEntries(
      evidence.profiles.map((profile) => [profile.profile, profile.resultDigest]),
    ),
  };
  const receipt = {
    schemaVersion: 'ofsl-v2-modules-receipt-1',
    receiptName: 'MODULES_GREEN',
    status: 'modules-green',
    migrationRunId: candidate.migrationRunId,
    candidateManifest: {
      path: 'reports/migrations/v2/candidate-manifest.json',
      manifestDigest: candidate.manifestDigest,
      manifestRevision: candidate.manifestRevision,
    },
    previousManifestDigest: candidate.manifestDigest,
    previousManifestSnapshot: candidate,
    ofstdReceipt: {
      path: OFSTD_RECEIPT_PATH,
      receiptDigest: ofstdReceipt.receiptDigest,
      coverageDigest: ofstdReceipt.coverageDigest,
    },
    deletionAllowlist: {
      path: 'reports/migrations/v2/modules-deletion-allowlist.json',
      allowlistDigest: deletionAllowlist.allowlistDigest,
      entryCount: deletionAllowlist.summary.declarationCount,
    },
    profileClosure: evidence.profileClosure,
    performanceEvidence: evidence.performance,
    ...(evidence.caseExecutionEvidence ? { caseExecutionEvidence: evidence.caseExecutionEvidence } : {}),
    coverage,
    coverageDigest,
    semanticCoreEvidence,
  };
  return { ...receipt, receiptDigest: sha256OfCanonicalJson(receipt) };
}

export function transitionCandidateToModulesGreen({ candidate, receipt, root = process.cwd(), sourceRoot = root,
  allowHistoricalEvidence = false, allowHistoricalPerformance = false }) {
  validateModulesReceipt(receipt, {
    candidate,
    validatePredecessor: false,
    root,
    sourceRoot,
    allowHistoricalEvidence,
    allowHistoricalPerformance,
  });
  const { manifestDigest: _previousDigest, ...candidateBody } = candidate;
  const profileDigestMap = Object.fromEntries(receipt.coverage.profiles.map((profile) => [profile.profile, profile.resultDigest]));
  const requiredProfiles = candidate.requiredProfiles.map((profile) => (
    Object.hasOwn(profileDigestMap, profile.profile)
      ? {
          ...profile,
          stage: 'modules-green',
          result: 'semantic-core-accepted',
          digest: sha256OfCanonicalJson({
            previousProfileDigest: profile.digest,
            moduleResultDigest: profileDigestMap[profile.profile],
            modulesCoverageDigest: receipt.coverageDigest,
          }),
        }
      : profile
  ));
  assert.deepEqual(requiredProfiles.filter((profile) => profile.stage === 'modules-green').map((profile) => profile.profile),
    ['crypto', 'filesystem', 'logger'], 'modules transition 必须且只能推进三个独立 profile');
  const next = {
    ...candidateBody,
    status: 'modules-green',
    manifestRevision: candidate.manifestRevision + 1,
    previousManifestDigest: candidate.manifestDigest,
    requiredProfiles,
    receiptCoverageDigestMap: {
      ...candidate.receiptCoverageDigestMap,
      modules: receipt.coverageDigest,
    },
    receipts: {
      ...candidate.receipts,
      moduleReceipt: { path: MODULES_RECEIPT_PATH, receiptDigest: receipt.receiptDigest },
    },
    semanticCoreEvidence: {
      schemaVersion: 'ofsl-v2-semantic-core-evidence-set-1',
      ofstd: candidate.semanticCoreEvidence,
      modules: {
        ...receipt.semanticCoreEvidence,
        coverageDigest: receipt.coverageDigest,
        receiptDigest: receipt.receiptDigest,
        receiptPath: MODULES_RECEIPT_PATH,
      },
    },
  };
  return { ...next, manifestDigest: sha256OfCanonicalJson(next) };
}

export function validateModulesReceipt(receipt, {
  candidate,
  ofstdReceipt = null,
  contractReceipt = null,
  root = process.cwd(),
  sourceRoot = root,
  validatePredecessor = true,
  allowHistoricalEvidence = false,
  allowHistoricalPerformance = false,
} = {}) {
  assert.equal(receipt?.schemaVersion, 'ofsl-v2-modules-receipt-1', 'modules receipt schemaVersion 无效');
  assert.equal(receipt?.receiptName, 'MODULES_GREEN', 'modules receipt 名称无效');
  assert.equal(receipt?.status, 'modules-green', 'modules receipt status 无效');
  assertDigest(receipt?.receiptDigest, 'modules receipt digest');
  assert.equal(receipt.receiptDigest, sha256OfCanonicalJson(withoutField(receipt, 'receiptDigest')),
    'modules receipt digest 漂移');
  assertDigest(receipt?.coverageDigest, 'modules coverage digest');
  assert.equal(receipt.coverageDigest, sha256OfCanonicalJson(receipt.coverage), 'modules coverage digest 漂移');
  const expectations = buildModulesProfileExpectations({ sourceRoot, allowHistoricalEvidence, candidate });
  validateModulesEvidenceWithExpectations({
    schemaVersion: receipt.semanticCoreEvidence?.schemaVersion,
    migrationRunId: receipt.migrationRunId,
    profiles: receipt.coverage?.profiles,
    aggregate: receipt.coverage?.aggregate,
    sourceCoverage: receipt.coverage?.sourceCoverage,
    profileClosure: receipt.profileClosure,
    deletionAllowlistDigest: receipt.deletionAllowlist?.allowlistDigest,
    deletionAllowlistEntryCount: receipt.deletionAllowlist?.entryCount,
    performance: receipt.performanceEvidence,
    caseExecutionEvidence: receipt.caseExecutionEvidence,
  }, candidate, expectations, { allowHistoricalPerformance, root, sourceRoot });
  assert.equal(receipt.coverage?.activeMethodCount,
    Object.values(expectations).reduce((total, item) => total + item.activeMethodCount, 0),
    'modules active ABI method count 未绑定 Source 声明');
  assert.equal(receipt.coverage?.caseAllocationDigest, candidate.receiptCoverageDigestMap.caseAllocation,
    'modules case allocation digest 漂移');
  assert.equal(receipt.previousManifestDigest, candidate.manifestDigest, 'modules receipt predecessor digest 漂移');
  assert.deepEqual(receipt.previousManifestSnapshot, candidate, 'modules receipt predecessor snapshot 漂移');
  assert.equal(receipt.candidateManifest?.manifestRevision, 3, 'modules receipt 只能承接 OFSTD r3');
  assert.equal(receipt.candidateManifest?.manifestDigest, candidate.manifestDigest, 'modules receipt candidate digest 漂移');
  assert.equal(receipt.ofstdReceipt?.path, OFSTD_RECEIPT_PATH, 'modules receipt OFSTD path 无效');
  assert.equal(receipt.ofstdReceipt?.receiptDigest, candidate.receipts.ofstdReceipt?.receiptDigest,
    'modules receipt OFSTD digest 未绑定 candidate r3');
  if (validatePredecessor) {
    assert.ok(ofstdReceipt && contractReceipt, 'modules receipt 验证缺少上游 receipts');
    validateOfstdTransition({
      candidate,
      receipt: ofstdReceipt,
      contractReceipt,
      root,
      sourceRoot,
      allowHistoricalEvidence,
      allowHistoricalPerformance,
    });
    assert.equal(receipt.ofstdReceipt.receiptDigest, ofstdReceipt.receiptDigest, 'modules receipt OFSTD receipt 漂移');
    assert.equal(receipt.ofstdReceipt.coverageDigest, ofstdReceipt.coverageDigest, 'modules receipt OFSTD coverage 漂移');
  }
}

export function validateModulesTransition({
  candidate,
  receipt,
  ofstdReceipt,
  contractReceipt,
  root = process.cwd(),
  sourceRoot = root,
  allowHistoricalEvidence = false,
  allowHistoricalPerformance = false,
}) {
  validateCandidateManifest(candidate, { allowHistoricalEvidence });
  assert.equal(candidate.status, 'modules-green', 'modules transition current manifest 必须为 modules-green');
  validateModulesReceipt(receipt, {
    candidate: receipt.previousManifestSnapshot,
    ofstdReceipt,
    contractReceipt,
    root,
    sourceRoot,
    allowHistoricalEvidence,
    allowHistoricalPerformance,
  });
  assert.deepEqual(candidate, transitionCandidateToModulesGreen({
    candidate: receipt.previousManifestSnapshot,
    receipt,
    root,
    sourceRoot,
    allowHistoricalEvidence,
    allowHistoricalPerformance,
  }), 'modules transition 非 append-only r4');
}

export function validateModulesEvidence(evidence, candidate, { sourceRoot, allowHistoricalEvidence = false,
  allowHistoricalPerformance = false, root = process.cwd() } = {}) {
  return validateModulesEvidenceWithExpectations(evidence, candidate,
    buildModulesProfileExpectations({ sourceRoot, allowHistoricalEvidence }), { allowHistoricalPerformance, root, sourceRoot });
}

function validateModulesEvidenceWithExpectations(evidence, candidate, expectations, { allowHistoricalPerformance = false,
  root = process.cwd(), sourceRoot = root, producerOutputRoot } = {}) {
  assert.equal(evidence?.schemaVersion, 'ofsl-modules-green-evidence-v1', 'modules evidence schemaVersion 无效');
  assert.equal(evidence?.migrationRunId, candidate.migrationRunId, 'modules evidence migrationRunId 漂移');
  assert.deepEqual(evidence.profiles?.map((profile) => profile.profile), ['crypto', 'filesystem', 'logger'],
    'modules evidence profile 集合或顺序漂移');
  for (const profile of evidence.profiles) {
    validateModulesCaseResultWithExpectations(`modules-${profile.profile}`, profile, expectations);
    assertDigest(profile.resultDigest, `modules evidence ${profile.profile} result digest`);
  }
  validateModulesCaseResult('modules-aggregate', evidence.aggregate);
  assertDigest(evidence.aggregate?.resultDigest, 'modules aggregate result digest');
  assert.ok(Number.isInteger(evidence.sourceCoverage?.pathCount) && evidence.sourceCoverage.pathCount > 0,
    'modules source coverage pathCount 无效');
  assertDigest(evidence.sourceCoverage?.digest, 'modules source coverage digest');
  validateProfileClosureEvidence(evidence.profileClosure);
  assertDigest(evidence.deletionAllowlistDigest, 'modules deletion allowlist digest');
  assert.equal(evidence.deletionAllowlistEntryCount, 94, 'modules deletion allowlist entry count 漂移');
  if (allowHistoricalPerformance && evidence.performance === undefined) return;
  assert.ok(Number.isFinite(evidence.performance?.totalDurationMs) && evidence.performance.totalDurationMs >= 0,
    'modules performance totalDurationMs 无效');
  assert.ok(Number.isFinite(evidence.performance?.budgetMs) && evidence.performance.budgetMs > 0,
    'modules performance budgetMs 无效');
  validateLocalPerformanceEvidence({ scope: 'modules', performance: evidence.performance,
    candidate, currentResults: { profiles: evidence.profiles }, sourceRoot, outputRoot: root,
    caseExecutionEvidence: evidence.caseExecutionEvidence, producerOutputRoot });
  if (!evidence.performance.baselineAccepted) assert.ok(evidence.performance.totalDurationMs <= evidence.performance.budgetMs,
    'modules performance 超出预算');
}

export function validateModulesCaseResult(owner, result, options) {
  return validateModulesCaseResultWithExpectations(owner, result,
    owner === 'modules-aggregate' ? null : buildModulesProfileExpectations(options));
}

function validateModulesCaseResultWithExpectations(owner, result, expectations) {
  if (owner === 'modules-aggregate') {
    const expected = createModulesAggregateResult(result?.tapSummaries);
    for (const [key, value] of Object.entries(expected)) assert.deepEqual(result?.[key], value,
      `modules aggregate ${key} 未绑定完整 TAP 实际计数`);
    return;
  }
  const profile = owner.slice('modules-'.length);
  const expected = expectations[profile];
  assert.ok(expected && owner === `modules-${profile}`, `modules evidence 未知owner：${owner}`);
  assert.equal(result?.profile, profile, `${owner} profile归属漂移`);
  for (const [key, value] of Object.entries(expected)) assert.equal(result[key], value, `${owner}.${key} 漂移`);
  assert.equal(result.skippedVectorCount, 0, `${owner} 存在 skipped vector`);
}

function assertDigest(value, label) {
  assert.match(value ?? '', DIGEST, `${label} 无效`);
}

function withoutField(value, field) {
  const { [field]: _removed, ...rest } = value;
  return rest;
}
