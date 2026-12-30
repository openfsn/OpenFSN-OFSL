import assert from 'node:assert/strict';

export const OFSTD_V08_VERSION = '0.8.0';
export const OFSTD_V08_RECOVERY_BASE = 'c2f8c1c0ce2ddf14e8c78d281a78a76e47d8927f';
export const OFSTD_V08_RECOVERY_CANDIDATE = 'de7f83e1bdc00869e1a349356fb24f3ed51b7059';
export const OFSTD_V08_HISTORICAL_CLOSEOUT_COMMIT = '13b9797fee6a8648f834a3055c527b0b43778d3d';
export const OFSTD_V08_RECOVERY_CLOSEOUT_COMMIT = '5f2d01f6c4a7cf65a3899df1a62d704ca55897e6';
export const OFSTD_V09_PREIMAGE = 'eca89ca88ca517410a64cadd4e0379e2aa429fa5';
export const REQUIRED_LEVELS = ['L1', 'L2', 'L3', 'L4', 'L5', 'L6', 'L7'];
export const REQUIRED_RELEASE_GATES = [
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
export const ALLOWED_RECOVERY_CLOSEOUT_PATHS = new Set([
  'docs/_tooling/plan/0031-ofstd-v0-8-0-full-api-acceptance-plan.md',
  'reports/release/0.8.0/audit_report.json',
  'reports/release/0.8.0/artifact_manifest.json',
  'reports/release/0.8.0/ofstd_acceptance_report.json',
]);
export const ALLOWED_CANDIDATE_DELTA_PATHS = ALLOWED_RECOVERY_CLOSEOUT_PATHS;
export const ALLOWED_V08_RECOVERY_CANDIDATE_PATHS = new Set([
  '.openfsn/openfsn-docs.lock.json',
  'docs/_tooling/plan/0031-ofstd-v0-8-0-full-api-acceptance-plan.md',
  'docs/development/README.md',
  'docs/root/log/0000-index-log.md',
  'docs/root/progress/0000-index-progress.md',
  'ofsl/schema/audit-report.v1.schema.json',
  'scripts/cmake/resolve-cmake-tools.mjs',
  'scripts/generator/lib/emit-context-resource-lifecycle.mjs',
  'scripts/release/build-audit-report.mjs',
  'scripts/release/lib/release-binding.mjs',
  'scripts/release/lib/release-utils.mjs',
  'tests/cmake/ResolveCmakeTools.test.mjs',
  'tests/generator/resourceLifecycleLowering.test.mjs',
  'tests/ofstd/check-full-acceptance.mjs',
  'tests/ofstd/contracts/prerequisite-freeze.json',
  'tests/ofstd/contracts/surface-inventory.json',
  'tests/ofstd/stress/check-stress.mjs',
  'tests/ofstd/stress/native-stress-runner.mjs',
  'tests/ofstd/stress/stress-deadline-partition.test.mjs',
  'tests/release/ofstdEvidenceAggregation.test.mjs',
]);
export const ALLOWED_V08_RECOVERY_CANDIDATE_PREFIXES = [
  '.openfsn/aiaudit/doc-ops/',
  'tests/ofstd/contracts/surface-inventory/',
];
export const ALLOWED_V08_RECOVERY_CLOSEOUT_PATHS = new Set([
  'docs/_tooling/plan/0031-ofstd-v0-8-0-full-api-acceptance-plan.md',
  'docs/development/README.md',
  'docs/root/log/0000-index-log.md',
  'docs/root/progress/0000-index-progress.md',
]);
export const ALLOWED_V08_RECOVERY_CLOSEOUT_PREFIXES = ['.openfsn/aiaudit/doc-ops/'];
export const ALLOWED_V09_PREIMAGE_PATHS = new Set([
  'docs/_tooling/plan/0031-ofstd-v0-8-0-full-api-acceptance-plan.md',
  'docs/_tooling/plan/0032-ofstd-v0-9-0-module-migration-gates-plan.md',
  'tests/fixtures/ofstd-migration/ordinary-core-negative.cpp',
  'tests/fixtures/ofstd-migration/pal-adapter-allowed.cpp',
  'tests/fixtures/ofstd-migration/third-party-allowed.cpp',
  'tests/ofstd/migration/behavior-snapshot.json',
  'tests/ofstd/migration/check-harness.mjs',
  'tests/ofstd/migration/check-inventory.mjs',
  'tests/ofstd/migration/check-v0-8-prerequisite.mjs',
  'tests/ofstd/migration/generate-inventory.mjs',
  'tests/ofstd/migration/harness-manifest.json',
  'tests/ofstd/migration/harness-model.mjs',
  'tests/ofstd/migration/harness-model.test.mjs',
  'tests/ofstd/migration/inventory-model.mjs',
  'tests/ofstd/migration/inventory-model.test.mjs',
  'tests/ofstd/migration/inventory.json',
  'tests/ofstd/migration/inventory/part-001.jsonl',
  'tests/ofstd/migration/inventory/part-002.jsonl',
  'tests/ofstd/migration/inventory/part-003.jsonl',
  'tests/ofstd/migration/inventory/part-004.jsonl',
  'tests/ofstd/migration/inventory/part-005.jsonl',
  'tests/ofstd/migration/inventory/part-006.jsonl',
  'tests/ofstd/migration/inventory/part-007.jsonl',
  'tests/ofstd/migration/inventory/part-008.jsonl',
  'tests/ofstd/migration/inventory/part-009.jsonl',
  'tests/ofstd/migration/inventory/part-010.jsonl',
  'tests/ofstd/migration/inventory/part-011.jsonl',
  'tests/ofstd/migration/inventory/part-012.jsonl',
  'tests/ofstd/migration/inventory/part-013.jsonl',
  'tests/ofstd/migration/inventory/part-014.jsonl',
  'tests/ofstd/migration/inventory/part-015.jsonl',
  'tests/ofstd/migration/inventory/part-016.jsonl',
  'tests/ofstd/migration/inventory/part-017.jsonl',
  'tests/ofstd/migration/inventory/part-018.jsonl',
  'tests/ofstd/migration/inventory/part-019.jsonl',
  'tests/ofstd/migration/inventory/part-020.jsonl',
  'tests/ofstd/migration/inventory/part-021.jsonl',
  'tests/ofstd/migration/prerequisite-model.mjs',
  'tests/ofstd/migration/prerequisite-model.test.mjs',
  'tests/ofstd/migration/usage-report.json',
  'tests/ofstd/migration/usage-report/part-001.jsonl',
  'tests/ofstd/migration/usage-report/part-002.jsonl',
  'tests/ofstd/migration/usage-report/part-003.jsonl',
  'tests/ofstd/migration/usage-report/part-004.jsonl',
  'tests/ofstd/migration/usage-report/part-005.jsonl',
  'tests/ofstd/migration/usage-report/part-006.jsonl',
  'tests/ofstd/migration/usage-report/part-007.jsonl',
  'tests/ofstd/migration/usage-report/part-008.jsonl',
]);
export const DEFAULT_ALLOWED_DIRTY_PREFIXES = ['dist/sdk/'];

export function validateV08Prerequisite(input) {
  assert.equal(input.branch, 'main', 'Plan 0032 只能从 main 启动');
  assertFullCommit(input.candidateCommit, 'candidate commit');
  assertFullCommit(input.headCommit, '当前 HEAD');
  assert.notEqual(input.candidateCommit, '0'.repeat(40), 'candidate commit 不能是零占位');
  assert.equal(input.acceptanceReport.candidateCommit, input.candidateCommit, 'formal report candidate 与输入不一致');
  assert.equal(input.acceptanceReport.version, OFSTD_V08_VERSION, 'formal report 版本不一致');
  assert.equal(input.acceptanceReport.baseline, OFSTD_V08_VERSION, 'formal report baseline 不一致');
  assert.match(input.planSource, /- test\/v0-8-go:\s*pass:/, 'Plan 0031 缺少 formal v0.8 GO acceptance record');
  assert.equal(
    input.candidateCommit,
    OFSTD_V08_RECOVERY_CANDIDATE,
    'formal v0.8 GO candidate 必须绑定 legal recovery candidate de7f83e1',
  );

  const result = input.acceptanceReport.result;
  assert.equal(result.status, 'GO', 'v0.8 formal result 不是 GO');
  assert.deepEqual(result.reasons, [], 'v0.8 formal result 存在阻断原因');
  assert.deepEqual(result.requiredLevels, REQUIRED_LEVELS, 'v0.8 required levels 不完整');
  assert.deepEqual(result.passedLevels, REQUIRED_LEVELS, 'v0.8 passed levels 不完整');
  assert.equal(result.candidateCommit, input.candidateCommit, 'result candidate 与输入不一致');
  assert.equal(result.currentCommit, input.candidateCommit, 'formal evidence 未在候选 commit 生成');
  assert.equal(result.worktreeStatus, '', 'formal evidence 不是 clean worktree');

  validateReportAndManifest(input);
  validateRegistryBinding(input);
  assert.ok(input.recoveryChain, 'v0.8 prerequisite 必须提供 c2→13b→eca recovery chain');
  validateRecoveryChain(input.recoveryChain);
  assert.equal(
    input.candidateCommit,
    input.recoveryChain.v08CandidateCommit,
    'v0.8 recovery 候选必须绑定 legal recovery candidate',
  );
  validateDirtyPaths(input);

  return {
    status: 'ready',
    version: OFSTD_V08_VERSION,
    candidateCommit: input.candidateCommit,
    headCommit: input.headCommit,
    activeTargets: [...input.registryConfiguration.sdkTargets],
    frozenTargets: [...input.registryConfiguration.frozenTargets],
  };
}

export function validateRecoveryChain(input) {
  assert.equal(
    input.v08RecoveryBaseCommit,
    OFSTD_V08_RECOVERY_BASE,
    'v0.8 recovery base 必须是 c2f8c1c0，不能使用 f33 或 v0.9 后继提交',
  );
  assert.equal(
    input.v08CandidateCommit,
    OFSTD_V08_RECOVERY_CANDIDATE,
    'v0.8 recovery GO 候选必须是 de7f83e1 legal candidate',
  );
  assert.equal(input.historicalCloseoutCommit, OFSTD_V08_HISTORICAL_CLOSEOUT_COMMIT, 'v0.8 historical closeout commit 必须是 13b9797f');
  assert.equal(input.recoveryCloseoutCommit, OFSTD_V08_RECOVERY_CLOSEOUT_COMMIT, 'v0.8 recovery closeout commit 必须是 5f2d01f6');
  assert.equal(input.v09PreimageCommit, OFSTD_V09_PREIMAGE, '唯一 v0.9 preimage 必须是 eca89ca8');
  assert.equal(input.c2IsAncestorOf13b, true, 'recovery chain 必须证明 c2 是 13b 的祖先');
  assert.equal(input.thirteenIsAncestorOfEca, true, 'recovery chain 必须证明 13b 是 eca 的祖先');
  assert.equal(input.baseIsAncestorOfCandidate, true, 'recovery chain 必须证明 c2 是 de7f83e1 的祖先');
  assert.equal(input.candidateIsAncestorOfRecoveryCloseout, true, 'recovery chain 必须证明 de7f83e1 是 5f2d01f6 的祖先');
  assert.equal(
    input.v09PreimageIsAncestorOfCandidate,
    false,
    'v0.8 legal candidate 不得包含 eca 或后续 v0.9 迁移',
  );
  assert.equal(input.v09PreimageIsAncestorOfHead, true, 'Plan 0032 启动 HEAD 必须位于 eca v0.9 preimage 之后');

  const forbiddenCloseoutPaths = input.c2To13bPaths.filter((path) => !ALLOWED_RECOVERY_CLOSEOUT_PATHS.has(path));
  assert.deepEqual(
    forbiddenCloseoutPaths,
    [],
    `c2→13b 只能包含 Plan/receipt closeout，禁止路径：${forbiddenCloseoutPaths.join(', ')}`,
  );

  const forbiddenCandidatePaths = unexpectedPaths(
    input.baseToCandidatePaths,
    ALLOWED_V08_RECOVERY_CANDIDATE_PATHS,
    ALLOWED_V08_RECOVERY_CANDIDATE_PREFIXES,
  );
  assert.deepEqual(
    forbiddenCandidatePaths,
    [],
    `c2→de7f83e1 只能包含受管 v0.8 recovery corrective，禁止路径：${forbiddenCandidatePaths.join(', ')}`,
  );

  const forbiddenRecoveryCloseoutPaths = unexpectedPaths(
    input.candidateToRecoveryCloseoutPaths,
    ALLOWED_V08_RECOVERY_CLOSEOUT_PATHS,
    ALLOWED_V08_RECOVERY_CLOSEOUT_PREFIXES,
  );
  assert.deepEqual(
    forbiddenRecoveryCloseoutPaths,
    [],
    `de7f83e1→5f2d01f6 只能包含受管 v0.8 GO closeout 文档/proof，禁止路径：${forbiddenRecoveryCloseoutPaths.join(', ')}`,
  );
  assert.deepEqual(
    input.currentCloseoutDeltaPaths ?? [],
    [],
    `当前 checkout 未包含 5f2d01f6 的 Plan0031 closeout 内容：${(input.currentCloseoutDeltaPaths ?? []).join(', ')}`,
  );

  const unexpectedPreimagePaths = input.thirteenToEcaPaths.filter((path) => !ALLOWED_V09_PREIMAGE_PATHS.has(path));
  assert.deepEqual(
    unexpectedPreimagePaths,
    [],
    `13b→eca 只能包含受管 v0.9 preimage 文件，禁止路径：${unexpectedPreimagePaths.join(', ')}`,
  );

  return {
    status: 'ready',
    v08CandidateCommit: input.v08CandidateCommit,
    recoveryCloseoutCommit: input.recoveryCloseoutCommit,
    v09PreimageCommit: input.v09PreimageCommit,
  };
}

function validateReportAndManifest(input) {
  const report = input.acceptanceReport;
  const audit = input.auditReport;
  const manifest = input.artifactManifest;

  assert.equal(report.audit.status, 'passed', 'formal report audit 未通过');
  assert.equal(countBlockingItems(report.audit.blockingItems), 0, 'formal report audit 存在 blocking item');
  assert.equal(report.releaseGate.status, 'passed', 'formal release gate 未通过');
  assert.equal(report.releaseGate.exitCode, 0, 'formal release gate exit code 非零');

  assert.equal(audit.version, OFSTD_V08_VERSION, 'audit report 版本不一致');
  assert.equal(audit.status, 'passed', 'audit report 未通过');
  assert.deepEqual(audit.blockingItems, [], 'audit report 存在 blockingItems');
  assertGateSet(audit.gates, 'audit report');
  assertGateSet(report.audit.gates, 'formal report audit');

  assert.equal(manifest.version, OFSTD_V08_VERSION, 'artifact manifest 版本不一致');
  assert.equal(manifest.gitCommit, input.candidateCommit, 'artifact manifest 未绑定 candidate');
  assert.ok(Array.isArray(manifest.artifacts) && manifest.artifacts.length > 0, 'artifact manifest 为空');
  assert.equal(report.manifest.gitCommit, input.candidateCommit, 'formal manifest summary 未绑定 candidate');
  assert.equal(report.manifest.artifactCount, manifest.artifacts.length, 'formal manifest artifact count 不一致');
}

function validateRegistryBinding(input) {
  const configuration = input.acceptanceReport.environment?.configuration;
  const registry = input.registryConfiguration;
  assert.ok(configuration, 'formal report 缺少 registry configuration');
  assert.equal(configuration.module, registry.module, 'formal report module 与 registry 不一致');
  assert.deepEqual(configuration.contractUnits, registry.contractUnits, 'contractUnits 漂移');
  assert.deepEqual(configuration.activeTargets, registry.sdkTargets, 'active SDK targets 漂移');
  assert.deepEqual(configuration.tier1, registry.matrix.tier1, 'tier1 matrix 漂移');
  assert.deepEqual(configuration.tier2, registry.matrix.tier2, 'tier2 matrix 漂移');
  assert.deepEqual(
    configuration.activeAdapters,
    registry.sdkTargets.map((target) => registry.targetAdapters[target]),
    'active target adapter 映射漂移',
  );
  assert.deepEqual(configuration.frozenTargets, registry.frozenTargets, 'frozen target 集合漂移');
  assert.equal(
    configuration.activeTargets.some((target) => registry.frozenTargets.includes(target)),
    false,
    'frozen target 被误列为 active',
  );
}

function validateDirtyPaths(input) {
  const allowedPrefixes = input.allowedDirtyPrefixes ?? DEFAULT_ALLOWED_DIRTY_PREFIXES;
  const forbidden = input.dirtyPaths.filter((line) => {
    const path = parsePorcelainPath(line).replaceAll('\\', '/');
    return !allowedPrefixes.some((prefix) => path.startsWith(prefix));
  });
  assert.deepEqual(forbidden, [], `启动 checkout 存在未知 dirty：${forbidden.join(', ')}`);
}

function unexpectedPaths(paths = [], allowedPaths, allowedPrefixes = []) {
  return paths.filter((path) => {
    const normalized = path.replaceAll('\\', '/');
    return !allowedPaths.has(normalized) && !allowedPrefixes.some((prefix) => normalized.startsWith(prefix));
  });
}

function parsePorcelainPath(line) {
  const renameSeparator = ' -> ';
  const path = line.slice(2).trimStart();
  return path.includes(renameSeparator) ? path.split(renameSeparator).at(-1) : path;
}

function countBlockingItems(value) {
  if (Array.isArray(value)) return value.length;
  return value ?? 0;
}

function assertGateSet(gates, label) {
  assert.ok(Array.isArray(gates), `${label} 缺少 gates`);
  const names = gates.map((gate) => gate.name);
  assert.deepEqual(names, REQUIRED_RELEASE_GATES, `${label} required gate 集合不完整或顺序漂移`);
  assert.equal(gates.every((gate) => gate.status === 'passed'), true, `${label} 存在非 passed gate`);
}

function assertFullCommit(value, label) {
  assert.match(value, /^[0-9a-f]{40}$/, `${label} 必须是完整 SHA-1 commit`);
}
