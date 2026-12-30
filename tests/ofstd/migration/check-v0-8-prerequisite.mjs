import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { findTargetById, loadModulesRegistry, loadSdkTargetsRegistry } from '../../../scripts/generator/load-sdk-targets.mjs';
import {
  OFSTD_V08_HISTORICAL_CLOSEOUT_COMMIT,
  OFSTD_V08_RECOVERY_CLOSEOUT_COMMIT,
  OFSTD_V08_RECOVERY_BASE,
  OFSTD_V08_RECOVERY_CANDIDATE,
  OFSTD_V09_PREIMAGE,
  validateV08Prerequisite,
} from './prerequisite-model.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const planPath = 'docs/_tooling/plan/0031-ofstd-v0-8-0-full-api-acceptance-plan.md';
const acceptancePath = 'reports/release/0.8.0/ofstd_acceptance_report.json';
const auditPath = 'reports/release/0.8.0/audit_report.json';
const manifestPath = 'reports/release/0.8.0/artifact_manifest.json';

const acceptanceReport = readJson(acceptancePath);
const candidateCommit = acceptanceReport.candidateCommit;
const headCommit = gitOutput(['rev-parse', 'HEAD']);
const branch = gitOutput(['branch', '--show-current']);
assertFullCommit(candidateCommit, 'formal report candidate');
assertFullCommit(headCommit, '当前 HEAD');

const modulesRegistry = loadModulesRegistry();
const sdkTargetsRegistry = loadSdkTargetsRegistry();
const composition = modulesRegistry.sdkCompositions?.ofstd;
assert.ok(composition, 'modules.json 缺少 sdkCompositions.ofstd');
const targetAdapters = Object.fromEntries((composition.sdkTargets ?? []).map((targetId) => {
  const target = findTargetById(sdkTargetsRegistry, targetId);
  assert.ok(target, `registry 缺少 active target：${targetId}`);
  return [targetId, target.matrixAdapter];
}));
const registryConfiguration = {
  module: 'ofstd',
  contractUnits: [...(composition.contractUnits ?? [])],
  sdkTargets: [...(composition.sdkTargets ?? [])],
  matrix: {
    tier1: [...(composition.matrix?.tier1 ?? [])],
    tier2: [...(composition.matrix?.tier2 ?? [])],
  },
  targetAdapters,
  frozenTargets: (sdkTargetsRegistry.targets ?? [])
    .filter((target) => target.supportStatus === 'frozen')
    .map((target) => target.id),
};

const result = validateV08Prerequisite({
  branch,
  candidateCommit,
  headCommit,
  dirtyPaths: gitLines(['status', '--porcelain=v1', '--untracked-files=all']),
  allowedDirtyPrefixes: [
    '.openfsn/aiaudit/doc-ops/',
    'dist/sdk/',
    'docs/_tooling/plan/',
    'docs/development/README.md',
    'docs/root/log/',
    'docs/root/progress/',
    'reports/release/0.8.0/',
    'tests/ofstd/migration/',
    'tests/fixtures/ofstd-migration/',
  ],
  recoveryChain: {
    v08RecoveryBaseCommit: OFSTD_V08_RECOVERY_BASE,
    v08CandidateCommit: OFSTD_V08_RECOVERY_CANDIDATE,
    historicalCloseoutCommit: OFSTD_V08_HISTORICAL_CLOSEOUT_COMMIT,
    recoveryCloseoutCommit: OFSTD_V08_RECOVERY_CLOSEOUT_COMMIT,
    v09PreimageCommit: OFSTD_V09_PREIMAGE,
    c2IsAncestorOf13b: gitStatus(['merge-base', '--is-ancestor', OFSTD_V08_RECOVERY_BASE, OFSTD_V08_HISTORICAL_CLOSEOUT_COMMIT]) === 0,
    thirteenIsAncestorOfEca: gitStatus(['merge-base', '--is-ancestor', OFSTD_V08_HISTORICAL_CLOSEOUT_COMMIT, OFSTD_V09_PREIMAGE]) === 0,
    baseIsAncestorOfCandidate: gitStatus(['merge-base', '--is-ancestor', OFSTD_V08_RECOVERY_BASE, OFSTD_V08_RECOVERY_CANDIDATE]) === 0,
    candidateIsAncestorOfRecoveryCloseout: gitStatus(['merge-base', '--is-ancestor', OFSTD_V08_RECOVERY_CANDIDATE, OFSTD_V08_RECOVERY_CLOSEOUT_COMMIT]) === 0,
    v09PreimageIsAncestorOfCandidate: gitStatus(['merge-base', '--is-ancestor', OFSTD_V09_PREIMAGE, OFSTD_V08_RECOVERY_CANDIDATE]) === 0,
    v09PreimageIsAncestorOfHead: gitStatus(['merge-base', '--is-ancestor', OFSTD_V09_PREIMAGE, headCommit]) === 0,
    c2To13bPaths: gitLines(['diff', '--name-only', OFSTD_V08_RECOVERY_BASE, OFSTD_V08_HISTORICAL_CLOSEOUT_COMMIT]),
    baseToCandidatePaths: gitLines(['diff', '--name-only', OFSTD_V08_RECOVERY_BASE, OFSTD_V08_RECOVERY_CANDIDATE]),
    candidateToRecoveryCloseoutPaths: gitLines(['diff', '--name-only', OFSTD_V08_RECOVERY_CANDIDATE, OFSTD_V08_RECOVERY_CLOSEOUT_COMMIT]),
    currentCloseoutDeltaPaths: gitLines([
      'diff',
      '--name-only',
      OFSTD_V08_RECOVERY_CLOSEOUT_COMMIT,
      '--',
      'docs/_tooling/plan/0031-ofstd-v0-8-0-full-api-acceptance-plan.md',
    ]),
    thirteenToEcaPaths: gitLines(['diff', '--name-only', OFSTD_V08_HISTORICAL_CLOSEOUT_COMMIT, OFSTD_V09_PREIMAGE]),
  },
  planSource: readText(planPath),
  acceptanceReport,
  auditReport: readJson(auditPath),
  artifactManifest: readJson(manifestPath),
  registryConfiguration,
});

console.log(`[OFSTD v0.9 prerequisite] ${result.status} candidate=${result.candidateCommit} head=${result.headCommit} active=${result.activeTargets.join(',')} frozen=${result.frozenTargets.join(',')}`);

function readJson(path) {
  return JSON.parse(readText(path));
}

function readText(path) {
  return readFileSync(resolve(repoRoot, path), 'utf8');
}

function gitOutput(args) {
  const result = spawnSync('git', args, { cwd: repoRoot, encoding: 'utf8', shell: false });
  assert.equal(result.status, 0, [result.stdout, result.stderr].filter(Boolean).join('\n'));
  return result.stdout.trim();
}

function gitLines(args) {
  const output = gitOutput(args);
  return output ? output.split(/\r?\n/).filter(Boolean) : [];
}

function gitStatus(args) {
  return spawnSync('git', args, { cwd: repoRoot, shell: false }).status;
}

function assertFullCommit(value, label) {
  assert.match(value, /^[0-9a-f]{40}$/, `${label} 必须是完整 SHA-1 commit`);
}
