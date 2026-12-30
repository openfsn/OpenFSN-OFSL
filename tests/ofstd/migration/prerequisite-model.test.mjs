import assert from 'node:assert/strict';
import test from 'node:test';

import {
  OFSTD_V08_RECOVERY_BASE,
  OFSTD_V08_RECOVERY_CANDIDATE,
  OFSTD_V09_PREIMAGE,
  validateRecoveryChain,
  validateV08Prerequisite,
} from './prerequisite-model.mjs';

const candidateCommit = OFSTD_V08_RECOVERY_CANDIDATE;

function passingInput() {
  const requiredLevels = ['L1', 'L2', 'L3', 'L4', 'L5', 'L6', 'L7'];
  const requiredGates = [
    'schema',
    'compiler',
    'generator',
    'registry',
    'foundation-package',
    'baseline',
    'foundation-matrix',
    'ofstd-sanitizer',
    'release-commit-binding',
  ];
  return {
    branch: 'main',
    candidateCommit,
    headCommit: candidateCommit,
    candidateDeltaPaths: [],
    dirtyPaths: [],
    planSource: '- test/v0-8-go: pass: formal GO',
    acceptanceReport: {
      version: '0.8.0',
      baseline: '0.8.0',
      candidateCommit,
      environment: {
        configuration: {
          module: 'ofstd',
          contractUnits: ['foundation'],
          activeTargets: ['ts', 'cpp_sdk'],
          activeAdapters: ['wasm', 'cpp'],
          tier1: ['wasm', 'cpp'],
          tier2: [],
          frozenTargets: ['node', 'php', 'java', 'python'],
        },
      },
      audit: {
        status: 'passed',
        blockingItems: [],
        gates: requiredGates.map((name) => ({ name, status: 'passed' })),
      },
      manifest: { version: '0.8.0', gitCommit: candidateCommit, artifactCount: 1 },
      releaseGate: { status: 'passed', exitCode: 0 },
      result: {
        status: 'GO',
        reasons: [],
        candidateCommit,
        currentCommit: candidateCommit,
        requiredLevels,
        passedLevels: requiredLevels,
        worktreeStatus: '',
      },
    },
    auditReport: {
      version: '0.8.0',
      status: 'passed',
      blockingItems: [],
      gates: requiredGates.map((name) => ({ name, status: 'passed' })),
    },
    artifactManifest: {
      version: '0.8.0',
      gitCommit: candidateCommit,
      artifacts: [{ path: 'dist/sdk/manifest.json' }],
    },
    registryConfiguration: {
      module: 'ofstd',
      contractUnits: ['foundation'],
      sdkTargets: ['ts', 'cpp_sdk'],
      matrix: { tier1: ['wasm', 'cpp'], tier2: [] },
      targetAdapters: { ts: 'wasm', cpp_sdk: 'cpp' },
      frozenTargets: ['node', 'php', 'java', 'python'],
    },
    recoveryChain: passingRecoveryChain(),
  };
}

test('完整 v0.8 GO 与仅 closeout/generated dirty 可解锁前置', () => {
  const input = passingInput();
  input.candidateDeltaPaths = [
    'docs/_tooling/plan/0031-ofstd-v0-8-0-full-api-acceptance-plan.md',
    'reports/release/0.8.0/audit_report.json',
  ];
  input.dirtyPaths = ['?? dist/sdk/manifest.json'];
  assert.equal(validateV08Prerequisite(input).status, 'ready');
});

test('formal report 非 GO 必须 fail-closed', () => {
  const input = passingInput();
  input.acceptanceReport.result.status = 'NO-GO';
  assert.throws(() => validateV08Prerequisite(input), /GO|NO-GO|前置/);
});

test('候选 commit 之外的 Core 变更必须 fail-closed', () => {
  const input = passingInput();
  input.recoveryChain.baseToCandidatePaths = ['cpp/core/crypto/crypto_core.cpp'];
  assert.throws(() => validateV08Prerequisite(input), /c2.*de7f83e1|corrective|cpp\/core/);
});

test('普通 Core dirty 必须 fail-closed，生成 delivery dirty 可接受', () => {
  const input = passingInput();
  input.dirtyPaths = [' M cpp/core/crypto/crypto_core.cpp'];
  assert.throws(() => validateV08Prerequisite(input), /dirty|工作区|变更/);
});

test('active target 映射到 frozen target 必须 fail-closed', () => {
  const input = passingInput();
  input.acceptanceReport.environment.configuration.activeTargets = ['node'];
  assert.throws(() => validateV08Prerequisite(input), /active|frozen|target|registry/);
});

test('required gate 缺失或失败必须 fail-closed', () => {
  const input = passingInput();
  input.acceptanceReport.audit.gates = input.acceptanceReport.audit.gates.slice(1);
  assert.throws(() => validateV08Prerequisite(input), /gate|缺失|required/);
});

test('v0.8 prerequisite 缺少 recovery chain 必须 fail-closed', () => {
  const input = passingInput();
  delete input.recoveryChain;
  assert.throws(() => validateV08Prerequisite(input), /recovery|chain|串行|c2|13b|eca/);
});

test('v0.8 recovery chain 只接受 c2 base、de7f GO 候选与 eca v0.9 preimage', () => {
  const input = passingInput();
  input.candidateCommit = OFSTD_V08_RECOVERY_CANDIDATE;
  input.acceptanceReport.candidateCommit = OFSTD_V08_RECOVERY_CANDIDATE;
  input.acceptanceReport.result.candidateCommit = OFSTD_V08_RECOVERY_CANDIDATE;
  input.acceptanceReport.result.currentCommit = OFSTD_V08_RECOVERY_CANDIDATE;
  input.artifactManifest.gitCommit = OFSTD_V08_RECOVERY_CANDIDATE;
  input.acceptanceReport.manifest.gitCommit = OFSTD_V08_RECOVERY_CANDIDATE;
  assert.equal(validateV08Prerequisite(input).candidateCommit, OFSTD_V08_RECOVERY_CANDIDATE);
});

test('v0.8 recovery GO candidate 不能回退到 c2 base', () => {
  const input = passingInput();
  input.candidateCommit = OFSTD_V08_RECOVERY_BASE;
  input.acceptanceReport.candidateCommit = input.candidateCommit;
  input.acceptanceReport.result.candidateCommit = input.candidateCommit;
  input.acceptanceReport.result.currentCommit = input.candidateCommit;
  input.artifactManifest.gitCommit = input.candidateCommit;
  input.acceptanceReport.manifest.gitCommit = input.candidateCommit;
  assert.throws(() => validateV08Prerequisite(input), /de7f83e1|legal recovery candidate/);
});

test('v0.8 recovery chain 必须拒绝 f33 v0.9 后继候选', () => {
  const input = passingInput();
  input.candidateCommit = 'f33aec1d9ecbc82547630b0c83f997b0b300d9ff';
  input.acceptanceReport.candidateCommit = input.candidateCommit;
  input.acceptanceReport.result.candidateCommit = input.candidateCommit;
  input.acceptanceReport.result.currentCommit = input.candidateCommit;
  input.artifactManifest.gitCommit = input.candidateCommit;
  input.acceptanceReport.manifest.gitCommit = input.candidateCommit;
  input.recoveryChain = passingRecoveryChain();
  assert.throws(() => validateV08Prerequisite(input), /recovery|v0\.8|c2|候选/);
});

test('v0.8 recovery closeout 必须绑定 5f2d01f6', () => {
  const chain = passingRecoveryChain();
  chain.recoveryCloseoutCommit = '13b9797fee6a8648f834a3055c527b0b43778d3d';
  assert.throws(() => validateRecoveryChain(chain), /5f2d01f6|recovery closeout/);
});

test('当前 checkout 必须包含 5f2d01f6 的 Plan0031 closeout 内容', () => {
  const chain = passingRecoveryChain();
  chain.currentCloseoutDeltaPaths = ['docs/_tooling/plan/0031-ofstd-v0-8-0-full-api-acceptance-plan.md'];
  assert.throws(() => validateRecoveryChain(chain), /当前 checkout|5f2d01f6|Plan0031/);
});

test('c2 到 13b 只能包含 Plan 0031 与 v0.8 receipt closeout', () => {
  const chain = passingRecoveryChain();
  chain.c2To13bPaths = ['cpp/core/crypto/crypto_core.cpp'];
  assert.throws(() => validateRecoveryChain(chain), /c2.*13b|closeout|cpp\/core/);
});

test('13b 到 eca 不得改变 OFSTD 语义面', () => {
  const chain = passingRecoveryChain();
  chain.thirteenToEcaPaths = ['cpp/core/storage/storage_core.cpp'];
  assert.throws(() => validateRecoveryChain(chain), /13b.*eca|preimage|storage_core/);
});

test('13b 到 eca 不得静默放行额外测试或文档路径', () => {
  const chain = passingRecoveryChain();
  chain.thirteenToEcaPaths = [
    ...chain.thirteenToEcaPaths,
    'tests/ofstd/migration/unreviewed-extra.test.mjs',
  ];
  assert.throws(() => validateRecoveryChain(chain), /unreviewed-extra/);
});

test('v0.8 legal candidate 不得包含 eca 或后续 v0.9 迁移', () => {
  const chain = passingRecoveryChain();
  chain.v09PreimageIsAncestorOfCandidate = true;
  assert.throws(() => validateRecoveryChain(chain), /v0\.9|eca|迁移/);
});

test('eca 是唯一 v0.9 preimage', () => {
  const chain = passingRecoveryChain();
  chain.v09PreimageCommit = '0'.repeat(40);
  assert.throws(() => validateRecoveryChain(chain), /preimage|eca|v0\.9/);
});

test('Plan 0032 启动 HEAD 必须位于 eca 之后', () => {
  const chain = passingRecoveryChain();
  chain.v09PreimageIsAncestorOfHead = false;
  assert.throws(() => validateRecoveryChain(chain), /HEAD|eca|preimage/);
});

test('recovery chain 必须证明 c2→13b→eca 祖先关系', () => {
  const chain = passingRecoveryChain();
  chain.c2IsAncestorOf13b = false;
  assert.throws(() => validateRecoveryChain(chain), /祖先|c2|13b/);
});

function passingRecoveryChain() {
  return {
    v08RecoveryBaseCommit: OFSTD_V08_RECOVERY_BASE,
    v08CandidateCommit: OFSTD_V08_RECOVERY_CANDIDATE,
    historicalCloseoutCommit: '13b9797fee6a8648f834a3055c527b0b43778d3d',
    recoveryCloseoutCommit: '5f2d01f6c4a7cf65a3899df1a62d704ca55897e6',
    v09PreimageCommit: OFSTD_V09_PREIMAGE,
    c2IsAncestorOf13b: true,
    thirteenIsAncestorOfEca: true,
    baseIsAncestorOfCandidate: true,
    candidateIsAncestorOfRecoveryCloseout: true,
    v09PreimageIsAncestorOfCandidate: false,
    v09PreimageIsAncestorOfHead: true,
    c2To13bPaths: [
      'docs/_tooling/plan/0031-ofstd-v0-8-0-full-api-acceptance-plan.md',
      'reports/release/0.8.0/artifact_manifest.json',
      'reports/release/0.8.0/audit_report.json',
      'reports/release/0.8.0/ofstd_acceptance_report.json',
    ],
    baseToCandidatePaths: [
      'docs/_tooling/plan/0031-ofstd-v0-8-0-full-api-acceptance-plan.md',
      'scripts/cmake/resolve-cmake-tools.mjs',
      'scripts/generator/lib/emit-context-resource-lifecycle.mjs',
      'scripts/release/build-audit-report.mjs',
      'scripts/release/lib/release-binding.mjs',
      'scripts/release/lib/release-utils.mjs',
      'tests/ofstd/contracts/surface-inventory/part-0001.jsonl',
      'tests/ofstd/stress/stress-deadline-partition.test.mjs',
    ],
    candidateToRecoveryCloseoutPaths: [
      'docs/_tooling/plan/0031-ofstd-v0-8-0-full-api-acceptance-plan.md',
      'docs/development/README.md',
      'docs/root/log/0000-index-log.md',
      'docs/root/progress/0000-index-progress.md',
      '.openfsn/aiaudit/doc-ops/docop_1787238666125_e268deb6_docs-tooling-plan-0031-ofstd-v0-8-0-full-api-acceptance-plan-md_refresh-proof.json',
    ],
    currentCloseoutDeltaPaths: [],
    thirteenToEcaPaths: [
      'docs/_tooling/plan/0031-ofstd-v0-8-0-full-api-acceptance-plan.md',
      'docs/_tooling/plan/0032-ofstd-v0-9-0-module-migration-gates-plan.md',
      'tests/ofstd/migration/prerequisite-model.mjs',
      'tests/fixtures/ofstd-migration/ordinary-core-negative.cpp',
    ],
  };
}
