import assert from 'node:assert/strict';

import { sha256OfCanonicalJson } from '../../../scripts/release/lib/release-utils.mjs';
import { repoRoot } from '../../../scripts/release/lib/release-utils.mjs';
import { readBuildCiCoverage } from '../../../scripts/build/build-all-report.mjs';
import { readMigrationCaseCoverage } from './migrationCaseEvidence.mjs';
import { validateCandidateParentIdentity } from './finalCandidateModel.mjs';

const DIGEST = /^[0-9a-f]{64}$/u;
const VERSION = '2.0.0';
export const FINAL_RECEIPT_PATH = 'reports/migrations/v2/final-receipt.json';

export function createFinalGreen({ manifest, buildReport, expectedStageNames, artifactDigestMap, sourceRoot = repoRoot,
  outputRoot = sourceRoot, evidenceBoundaryRoot = sourceRoot }) {
  validateCutoverManifest(manifest);
  validateBuildReport(buildReport, expectedStageNames);
  const ciCoverage = readBuildCiCoverage(buildReport, { sourceRoot, evidenceBoundaryRoot, expectedBinding: {
    sourceRoot, outputRoot, candidateId: manifest.candidateId, mode: 'release', historicalReadOnly: true,
  } });
  const migrationCases = readMigrationCaseCoverage({ manifest, buildReport, sourceRoot, outputRoot, evidenceBoundaryRoot });
  validateDigestMap(artifactDigestMap, 'artifactDigestMap');
  const buildReportDigest = sha256OfCanonicalJson(buildReport);
  const artifactAggregateDigest = sha256OfCanonicalJson(artifactDigestMap);
  const coverage = {
    candidateId: manifest.candidateId,
    migrationRunId: manifest.migrationRunId,
    sourceCommit: manifest.sourceCommit,
    sourceTreeDigest: manifest.sourceTreeDigest,
    cutoverDigest: manifest.cutoverDigest,
    requiredProfiles: manifest.requiredProfiles.map(({ profile }) => profile),
    stageNames: [...expectedStageNames],
    stageCount: expectedStageNames.length,
    ciExecution: ciCoverage,
    migrationCases,
    buildReportDigest,
    artifactAggregateDigest,
    artifactCount: Object.keys(artifactDigestMap).length,
  };
  const unsignedReceipt = {
    schemaVersion: 'ofsl-v2-final-green-receipt-1',
    receiptName: 'FINAL_GREEN',
    status: 'final-green',
    releaseVersion: VERSION,
    candidateId: manifest.candidateId,
    migrationRunId: manifest.migrationRunId,
    sourceCommit: manifest.sourceCommit,
    sourceTreeDigest: manifest.sourceTreeDigest,
    cutoverDigest: manifest.cutoverDigest,
    candidateManifest: {
      path: 'reports/migrations/v2/candidate-manifest.json',
      manifestDigest: manifest.manifestDigest,
      manifestRevision: manifest.manifestRevision,
    },
    buildReport: {
      path: `reports/build/build-all-${VERSION}.json`,
      digest: buildReportDigest,
      durationMs: buildReport.durationMs,
      stageCount: buildReport.stages.length,
    },
    artifacts: {
      digestMap: artifactDigestMap,
      aggregateDigest: artifactAggregateDigest,
      count: Object.keys(artifactDigestMap).length,
    },
    coverage,
    coverageDigest: sha256OfCanonicalJson(coverage),
  };
  const receipt = { ...unsignedReceipt, receiptDigest: sha256OfCanonicalJson(unsignedReceipt) };
  const { manifestDigest: _previousDigest, ...predecessor } = manifest;
  const unsignedManifest = {
    ...predecessor,
    status: 'final-green',
    manifestRevision: manifest.manifestRevision + 1,
    previousManifestDigest: manifest.manifestDigest,
    receiptCoverageDigestMap: {
      ...manifest.receiptCoverageDigestMap,
      final: receipt.coverageDigest,
    },
    receipts: {
      ...manifest.receipts,
      finalReceipt: {
        path: FINAL_RECEIPT_PATH,
        receiptDigest: receipt.receiptDigest,
        coverageDigest: receipt.coverageDigest,
      },
    },
    finalEvidence: {
      buildReportDigest,
      artifactAggregateDigest,
      stageCount: expectedStageNames.length,
      artifactCount: Object.keys(artifactDigestMap).length,
    },
  };
  const finalManifest = {
    ...unsignedManifest,
    manifestDigest: sha256OfCanonicalJson(unsignedManifest),
  };
  validateFinalGreen({ manifest: finalManifest, predecessor: manifest, receipt, buildReport, expectedStageNames,
    artifactDigestMap, sourceRoot, outputRoot, evidenceBoundaryRoot });
  return { manifest: finalManifest, receipt };
}

export function validateFinalGreen({ manifest, predecessor, receipt, buildReport, expectedStageNames, artifactDigestMap, sourceRoot = repoRoot,
  outputRoot = sourceRoot, evidenceBoundaryRoot = sourceRoot }) {
  validateCandidateParentIdentity(manifest, predecessor);
  validateCutoverManifest(predecessor);
  assert.equal(manifest?.status, 'final-green', 'final manifest status 必须为 final-green');
  assert.equal(manifest.manifestRevision, predecessor.manifestRevision + 1, 'final manifest revision 必须递增1');
  assert.equal(manifest.previousManifestDigest, predecessor.manifestDigest, 'final manifest predecessor 漂移');
  assert.equal(manifest.manifestDigest, sha256OfCanonicalJson(withoutField(manifest, 'manifestDigest')),
    'final manifest digest 漂移');
  assert.equal(receipt?.receiptName, 'FINAL_GREEN', 'final receipt 名称无效');
  assert.equal(receipt?.status, 'final-green', 'final receipt status 无效');
  assert.equal(receipt?.candidateId, predecessor.candidateId, 'final receipt candidateId 漂移');
  assert.equal(receipt?.receiptDigest, sha256OfCanonicalJson(withoutField(receipt, 'receiptDigest')),
    'final receipt digest 漂移');
  validateBuildReport(buildReport, expectedStageNames);
  const ciCoverage = readBuildCiCoverage(buildReport, { sourceRoot, evidenceBoundaryRoot, expectedBinding: {
    sourceRoot, outputRoot, candidateId: manifest.candidateId, mode: 'release', historicalReadOnly: true,
  } });
  const migrationCases = readMigrationCaseCoverage({ manifest: predecessor, buildReport, sourceRoot, outputRoot, evidenceBoundaryRoot });
  assert.deepEqual(receipt.coverage?.migrationCases, migrationCases, 'final 15 case覆盖与原receipt/raw/current身份不一致');
  assert.equal(receipt.coverageDigest, sha256OfCanonicalJson(receipt.coverage), 'final coverage摘要漂移');
  assert.deepEqual(receipt.coverage?.ciExecution, ciCoverage, 'final CI executed/reused 覆盖与原件不一致');
  validateDigestMap(artifactDigestMap, 'artifactDigestMap');
  assert.equal(receipt.buildReport.digest, sha256OfCanonicalJson(buildReport), 'final build report digest 漂移');
  assert.equal(receipt.artifacts.aggregateDigest, sha256OfCanonicalJson(artifactDigestMap),
    'final artifact aggregate digest 漂移');
  assert.equal(manifest.receipts.finalReceipt.receiptDigest, receipt.receiptDigest,
    'final manifest receipt digest 未绑定');
  assert.equal(manifest.receiptCoverageDigestMap.final, receipt.coverageDigest,
    'final manifest coverage digest 未绑定');
  return manifest;
}

function validateCutoverManifest(manifest) {
  validateCandidateParentIdentity(manifest);
  assert.equal(manifest?.status, 'cutover-applied', 'FINAL_GREEN 只能承接 cutover-applied candidate');
  assert.equal(manifest?.version, VERSION, 'candidate version 必须为2.0.0');
  assert.match(manifest?.manifestDigest ?? '', DIGEST, 'candidate manifestDigest 无效');
  assert.equal(manifest.manifestDigest, sha256OfCanonicalJson(withoutField(manifest, 'manifestDigest')),
    'candidate manifestDigest 漂移');
  assert.equal(manifest.dirtyState?.boundToCommit, true, 'candidate 未绑定 clean commit');
  assert.equal(manifest.receiptCoverageDigestMap?.final, null, 'candidate 已提前写 final coverage');
  assert.equal(manifest.receipts?.finalReceipt, null, 'candidate 已提前写 final receipt');
}

function validateBuildReport(report, expectedStageNames) {
  assert.equal(report?.version, VERSION, 'build report version 必须为2.0.0');
  assert.equal(report?.status, 'passed', 'build report status 必须为 passed');
  assert.equal(report?.error, null, 'build report 不得包含 error');
  assert.ok(Number.isInteger(report?.durationMs) && report.durationMs >= 0, 'build report durationMs 无效');
  assert.ok(Array.isArray(expectedStageNames) && expectedStageNames.length > 0, 'expectedStageNames 缺失');
  assert.deepEqual(report.stages?.map(({ name }) => name), expectedStageNames, 'build report stage DAG 漂移');
  assert.ok(report.stages.every(({ status }) => status === 'passed'), 'build report 存在未通过 stage');
  assert.equal(expectedStageNames.filter((name) => name === 'ci').length, 1, 'final DAG 必须只含一次 full CI');
  assert.equal(expectedStageNames.filter((name) => name === 'aiaudit').length, 1, 'final DAG 必须只含一次 AIAudit');
  assert.equal(expectedStageNames.at(-1), 'aiaudit', 'AIAudit 必须是 candidate DAG 最终 stage');
  assert.equal(expectedStageNames.filter((name) => name === 'emit:compiler').length, 1, 'final DAG 必须只含一次 compiler emit');
  assert.equal(expectedStageNames.filter((name) => name === 'emit:generator').length, 1, 'final DAG 必须只含一次 generator emit');
}

function validateDigestMap(value, label) {
  assert.ok(value && typeof value === 'object' && !Array.isArray(value), `${label} 必须为object`);
  assert.ok(Object.keys(value).length > 0, `${label} 不得为空`);
  for (const [path, digest] of Object.entries(value)) {
    assert.ok(path.length > 0 && !path.includes('\\'), `${label} path 无效：${path}`);
    assert.match(digest ?? '', DIGEST, `${label} digest 无效：${path}`);
  }
}

function withoutField(value, field) {
  const { [field]: _removed, ...rest } = value;
  return rest;
}
