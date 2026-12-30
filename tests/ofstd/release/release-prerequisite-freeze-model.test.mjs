import assert from 'node:assert/strict';
import test from 'node:test';

import {
  ALLOWED_METADATA_WRITE_SET,
  PLAN0032_V09_GO_CLOSEOUT_BASELINE,
  PLAN0033_REFRESH_PROOF_PATH_PATTERN,
  POST_MIGRATION_REPORT_PATH,
  PRE_FREEZE_PREPARATION_WRITE_SET,
  PRE_FREEZE_DIST_SDK_PATH_PATTERN,
  RELEASE_FREEZE_RECORD_PATH,
  createFreezeRecord,
  prepareFreezeRecord,
  validatePrerequisiteInputs,
  validateReleaseFreezeRecord,
} from './release-prerequisite-freeze-model.mjs';

const CANDIDATE = 'a'.repeat(40);
const CURRENT = 'b'.repeat(40);
const SOURCE = 'c'.repeat(40);
const POST_FREEZE_HEAD = 'd'.repeat(40);
const NEW_PLAN0033_PROOF = '.openfsn/aiaudit/doc-ops/docop_1787273653447_6e790ad5_docs-tooling-plan-0033-ofstd-v1-0-0-release-plan-md_refresh-proof.json';
const LATER_PLAN0033_PROOF = '.openfsn/aiaudit/doc-ops/docop_1787279999999_abcdef12_docs-tooling-plan-0033-ofstd-v1-0-0-release-plan-md_refresh-proof.json';
const OTHER_AIAUDIT_PROOF = '.openfsn/aiaudit/doc-ops/docop_1787279999999_abcdef12_docs-tooling-plan-0032-ofstd-v0-9-0-module-migration-gates-plan-md_refresh-proof.json';
const OTHER_AIAUDIT_DOC_OP = '.openfsn/aiaudit/doc-ops/docop_1787279999999_other-operation.json';
const REPORT = {
  schemaVersion: '1.0.0',
  module: 'ofstd',
  version: '0.9.0',
  candidateCommit: CANDIDATE,
  worktreeStatus: '',
  toolVersions: { node: '22.16.0', npm: '10.9.2' },
  commands: Array.from({ length: 55 }, (_, index) => ({
    id: `command-${index}`,
    status: 'passed',
    exitCode: 0,
    candidateCommit: CANDIDATE,
    observedCommit: CANDIDATE,
    worktreeStatus: '',
  })),
  result: { status: 'GO', passedCommands: Array.from({ length: 55 }, (_, index) => `command-${index}`) },
};

const CONTEXT = {
  plan32Text: '---\nstatus: closed\n---\n- test/v0-9-go: pass: local technical GO',
  plan33Text: '---\nstatus: active\n---',
  report: REPORT,
  currentCommit: CURRENT,
  liveWorktreeStatus: '',
  activeTargets: ['ts', 'cpp_sdk'],
  frozenTargets: ['node', 'php', 'java', 'python'],
  capabilities: [{ id: 1, name: 'FOUNDATION', available: true }],
  toolVersions: REPORT.toolVersions,
  changedFilesSinceV09Closeout: [],
  isAncestor: () => true,
};

test('release prerequisite freeze 的 v0.9 前置证据全部满足', () => {
  const result = validatePrerequisiteInputs(CONTEXT);
  assert.equal(result.status, 'GO');
  assert.deepEqual(result.activeTargets, CONTEXT.activeTargets);
  assert.deepEqual(result.frozenTargets, CONTEXT.frozenTargets);
});

test('默认 write 模式在既有 record 存在时必须 NO-GO', () => {
  const record = createFreezeRecord({
    currentCommit: CURRENT,
    report: REPORT,
    activeTargets: CONTEXT.activeTargets,
    frozenTargets: CONTEXT.frozenTargets,
    capabilities: CONTEXT.capabilities,
    toolVersions: CONTEXT.toolVersions,
  });
  const result = prepareFreezeRecord({
    mode: 'write',
    context: { ...CONTEXT, record },
  });
  assert.equal(result.status, 'NO-GO');
  assert.match(result.reasons.join('\n'), /freeze record 已存在/);
});

test('refresh 模式复用同一 record 并绑定当前 clean source checkpoint', () => {
  const record = createFreezeRecord({
    currentCommit: SOURCE,
    report: REPORT,
    activeTargets: CONTEXT.activeTargets,
    frozenTargets: CONTEXT.frozenTargets,
    capabilities: CONTEXT.capabilities,
    toolVersions: CONTEXT.toolVersions,
  });
  const result = prepareFreezeRecord({
    mode: 'refresh',
    context: {
      ...CONTEXT,
      record,
      currentCommit: CURRENT,
      changedFilesSinceV09Closeout: [
        'packages/codegen-kit/package.json',
        'packages/ofsl-consumer-kit/package.json',
        'packages/ofsl-runtime/package.json',
        'scripts/build/build-all.mjs',
        'scripts/quality/check-version-sync.mjs',
        'tests/release/buildAllFoundationStages.test.mjs',
        'tests/release/versionSync.test.mjs',
      ],
      changedFilesSinceV09CloseoutAtSource: [],
      changedFilesSinceFreeze: [],
      isAncestor: () => true,
    },
  });
  assert.equal(result.status, 'GO');
  assert.equal(result.recordPath, RELEASE_FREEZE_RECORD_PATH);
  assert.equal(result.record.sourceCommit, CURRENT);
});

test('refresh 不允许 dirty checkout 或非法 prerequisite', () => {
  const record = createFreezeRecord({
    currentCommit: SOURCE,
    report: REPORT,
    activeTargets: CONTEXT.activeTargets,
    frozenTargets: CONTEXT.frozenTargets,
    capabilities: CONTEXT.capabilities,
    toolVersions: CONTEXT.toolVersions,
  });
  const dirty = prepareFreezeRecord({
    mode: 'refresh',
    context: {
      ...CONTEXT,
      record,
      liveWorktreeStatus: ' M packages/ofsl-runtime/package.json',
      changedFilesSinceV09CloseoutAtSource: [],
      changedFilesSinceFreeze: [],
      isAncestor: () => true,
    },
  });
  assert.equal(dirty.status, 'NO-GO');
  assert.match(dirty.reasons.join('\n'), /当前 checkout 非 clean/);

  const invalidPrerequisite = prepareFreezeRecord({
    mode: 'refresh',
    context: {
      ...CONTEXT,
      record,
      plan33Text: '---\nstatus: closed\n---',
      changedFilesSinceV09CloseoutAtSource: [],
      changedFilesSinceFreeze: [],
      isAncestor: () => true,
    },
  });
  assert.equal(invalidPrerequisite.status, 'NO-GO');
  assert.match(invalidPrerequisite.reasons.join('\n'), /Plan0033/);
});

test('report 任一 command 未保持 candidate/observed clean binding 时 NO-GO', () => {
  const report = structuredClone(REPORT);
  report.commands[0].observedCommit = CURRENT;
  const result = validatePrerequisiteInputs({ ...CONTEXT, report });
  assert.equal(result.status, 'NO-GO');
  assert.match(result.reasons.join('\n'), /candidate\/observed/);
});

test('freeze record 必须绑定当前 HEAD、targets、tool versions 和完整 metadata write set', () => {
  const record = createFreezeRecord({
    currentCommit: CURRENT,
    report: REPORT,
    activeTargets: CONTEXT.activeTargets,
    frozenTargets: CONTEXT.frozenTargets,
    capabilities: CONTEXT.capabilities,
    toolVersions: CONTEXT.toolVersions,
    frozenAt: '2026-08-21T00:00:00.000Z',
  });
  const result = validateReleaseFreezeRecord({ ...CONTEXT, record });
  assert.equal(result.status, 'GO');
  assert.deepEqual(record.allowedMetadataWriteSet, ALLOWED_METADATA_WRITE_SET);
  assert.equal(record.allowedMetadataWriteSet.includes(PLAN0033_REFRESH_PROOF_PATH_PATTERN), true);
  assert.equal(PRE_FREEZE_PREPARATION_WRITE_SET.includes('docs/_tooling/plan/0032-ofstd-v0-9-0-module-migration-gates-plan.md'), false);
  for (const codePath of [
    'tests/ofstd/release/check-prerequisite-freeze.mjs',
    'tests/ofstd/release/release-prerequisite-freeze-model.mjs',
    'tests/ofstd/release/release-prerequisite-freeze-model.test.mjs',
  ]) {
    assert.equal(record.allowedMetadataWriteSet.includes(codePath), false, `${codePath} 不得进入 freeze 后 allowlist`);
    assert.equal(PRE_FREEZE_PREPARATION_WRITE_SET.includes(codePath), true, `${codePath} 必须属于 freeze 前准备变更`);
  }
});

test('pre-freeze diff 包含新的 Plan0033 refresh-proof 文件名时仍 GO', () => {
  const result = validatePrerequisiteInputs({
    ...CONTEXT,
    changedFilesSinceV09Closeout: [NEW_PLAN0033_PROOF],
  });
  assert.equal(result.status, 'GO');
});

test('pre-freeze preparation 允许 materialized dist/sdk 证据但不进入 post-freeze allowlist', () => {
  const result = validatePrerequisiteInputs({
    ...CONTEXT,
    changedFilesSinceV09Closeout: [
      'dist/sdk/consumer/consumer-manifest.json',
      'dist/sdk/manifest.json',
    ],
  });
  assert.equal(result.status, 'GO');
  assert.equal(PRE_FREEZE_PREPARATION_WRITE_SET.includes(PRE_FREEZE_DIST_SDK_PATH_PATTERN), true);
  assert.equal(ALLOWED_METADATA_WRITE_SET.includes(PRE_FREEZE_DIST_SDK_PATH_PATTERN), false);
});

test('pre-freeze preparation 允许 Plan0033 ABI、toolchain 和属性 metadata', () => {
  const legalPaths = [
    '.gitattributes',
    'cpp/runtime/ofsn_abi.h',
    'scripts/cmake/resolve-cmake-tools.mjs',
    'tests/cmake/ResolveCmakeTools.test.mjs',
  ];
  const result = validatePrerequisiteInputs({
    ...CONTEXT,
    changedFilesSinceV09Closeout: legalPaths,
  });
  assert.equal(result.status, 'GO');
  for (const path of legalPaths) {
    assert.equal(PRE_FREEZE_PREPARATION_WRITE_SET.includes(path), true, `${path} 必须属于 freeze 前准备变更`);
    assert.equal(ALLOWED_METADATA_WRITE_SET.includes(path), false, `${path} 不得进入 freeze 后 allowlist`);
  }
});

test('pre-freeze preparation 只允许 dist/sdk/**，其它 dist 路径必须 NO-GO', () => {
  for (const path of [
    'dist/ts/foundation/index.js',
    'dist/_artifacts/manifest.json',
    'dist/other-output.txt',
  ]) {
    const result = validatePrerequisiteInputs({
      ...CONTEXT,
      changedFilesSinceV09Closeout: [path],
    });
    assert.equal(result.status, 'NO-GO', path);
    assert.match(result.reasons.join('\n'), /metadata write set/);
  }
});

test('candidate 到 v0.9 closeout baseline 的历史 report 变更不计入 preparation diff', () => {
  const result = validatePrerequisiteInputs({
    ...CONTEXT,
    currentCommit: SOURCE,
    changedFilesSinceV09Closeout: ['docs/_tooling/plan/0033-ofstd-v1-0-0-release-plan.md'],
    isAncestor: () => true,
  });
  assert.equal(result.status, 'GO');
  assert.equal(PLAN0032_V09_GO_CLOSEOUT_BASELINE.length, 40);
});

test('v0.9 report 在 closeout baseline 之后变化时 NO-GO', () => {
  const result = validatePrerequisiteInputs({
    ...CONTEXT,
    currentCommit: SOURCE,
    changedFilesSinceV09Closeout: [POST_MIGRATION_REPORT_PATH],
    isAncestor: () => true,
  });
  assert.equal(result.status, 'NO-GO');
  assert.match(result.reasons.join('\n'), /v0\.9 report/);
});

test('v0.9 report candidate 不是 closeout baseline 的祖先时 NO-GO', () => {
  const result = validatePrerequisiteInputs({
    ...CONTEXT,
    currentCommit: SOURCE,
    changedFilesSinceV09Closeout: [],
    isAncestor: (candidate, current) => !(candidate === REPORT.candidateCommit && current === PLAN0032_V09_GO_CLOSEOUT_BASELINE),
  });
  assert.equal(result.status, 'NO-GO');
  assert.match(result.reasons.join('\n'), /candidateCommit 必须是 v0\.9 closeout baseline 的祖先/);
});

test('freeze source 不是 closeout baseline 的后继时 NO-GO', () => {
  const result = validatePrerequisiteInputs({
    ...CONTEXT,
    currentCommit: SOURCE,
    changedFilesSinceV09Closeout: [],
    isAncestor: (candidate, current) => !(candidate === PLAN0032_V09_GO_CLOSEOUT_BASELINE && current === SOURCE),
  });
  assert.equal(result.status, 'NO-GO');
  assert.match(result.reasons.join('\n'), /当前 HEAD 不是 v0\.9 closeout baseline 的后继/);
});

test('freeze 之后出现 metadata write set 之外的提交时 NO-GO', () => {
  const record = createFreezeRecord({
    currentCommit: CURRENT,
    report: REPORT,
    activeTargets: CONTEXT.activeTargets,
    frozenTargets: CONTEXT.frozenTargets,
    capabilities: CONTEXT.capabilities,
    toolVersions: CONTEXT.toolVersions,
    frozenAt: '2026-08-21T00:00:00.000Z',
  });
  const result = validateReleaseFreezeRecord({
    ...CONTEXT,
    record,
    currentCommit: 'c'.repeat(40),
    changedFilesSinceFreeze: ['cpp/core/numeric/numeric_core.cpp'],
  });
  assert.equal(result.status, 'NO-GO');
  assert.match(result.reasons.join('\n'), /metadata write set/);
});

test('version-sync source/config/test 变化不得被旧 freeze metadata allowlist 放行', () => {
  const record = createFreezeRecord({
    currentCommit: SOURCE,
    report: REPORT,
    activeTargets: CONTEXT.activeTargets,
    frozenTargets: CONTEXT.frozenTargets,
    capabilities: CONTEXT.capabilities,
    toolVersions: CONTEXT.toolVersions,
  });
  const result = validateReleaseFreezeRecord({
    ...CONTEXT,
    currentCommit: POST_FREEZE_HEAD,
    record,
    changedFilesSinceV09CloseoutAtSource: [],
    changedFilesSinceFreeze: ['packages/ofsl-runtime/package.json'],
    isAncestor: () => true,
  });
  assert.equal(result.status, 'NO-GO');
  assert.match(result.reasons.join('\n'), /metadata write set/);
});

test('source checkpoint 后仅提交 freeze metadata 时最终验证通过', () => {
  const record = createFreezeRecord({
    currentCommit: SOURCE,
    report: REPORT,
    activeTargets: CONTEXT.activeTargets,
    frozenTargets: CONTEXT.frozenTargets,
    capabilities: CONTEXT.capabilities,
    toolVersions: CONTEXT.toolVersions,
    frozenAt: '2026-08-21T00:00:00.000Z',
  });
  const result = validateReleaseFreezeRecord({
    ...CONTEXT,
    currentCommit: POST_FREEZE_HEAD,
    record,
    changedFilesSinceV09CloseoutAtSource: [
      'docs/_tooling/plan/0033-ofstd-v1-0-0-release-plan.md',
      'tests/ofstd/release/release-prerequisite-freeze-model.mjs',
    ],
    changedFilesSinceFreeze: [
      'reports/release/1.0.0/ofstd_release_freeze.json',
      'docs/_tooling/plan/0033-ofstd-v1-0-0-release-plan.md',
    ],
    isAncestor: () => true,
  });
  assert.equal(result.status, 'GO');
});

test('post-freeze diff 包含另一个 Plan0033 refresh-proof 文件名时仍 GO', () => {
  const record = createFreezeRecord({
    currentCommit: SOURCE,
    report: REPORT,
    activeTargets: CONTEXT.activeTargets,
    frozenTargets: CONTEXT.frozenTargets,
    capabilities: CONTEXT.capabilities,
    toolVersions: CONTEXT.toolVersions,
    frozenAt: '2026-08-21T00:00:00.000Z',
  });
  const result = validateReleaseFreezeRecord({
    ...CONTEXT,
    currentCommit: POST_FREEZE_HEAD,
    record,
    changedFilesSinceV09CloseoutAtSource: [],
    changedFilesSinceFreeze: [LATER_PLAN0033_PROOF],
    isAncestor: () => true,
  });
  assert.equal(result.status, 'GO');
});

test('非 Plan0033 proof 或其它 AIAudit doc-op 文件仍 NO-GO', () => {
  const preFreeze = validatePrerequisiteInputs({
    ...CONTEXT,
    changedFilesSinceV09Closeout: [OTHER_AIAUDIT_PROOF, OTHER_AIAUDIT_DOC_OP],
  });
  assert.equal(preFreeze.status, 'NO-GO');

  const record = createFreezeRecord({
    currentCommit: SOURCE,
    report: REPORT,
    activeTargets: CONTEXT.activeTargets,
    frozenTargets: CONTEXT.frozenTargets,
    capabilities: CONTEXT.capabilities,
    toolVersions: CONTEXT.toolVersions,
    frozenAt: '2026-08-21T00:00:00.000Z',
  });
  const postFreeze = validateReleaseFreezeRecord({
    ...CONTEXT,
    currentCommit: POST_FREEZE_HEAD,
    record,
    changedFilesSinceV09CloseoutAtSource: [],
    changedFilesSinceFreeze: [OTHER_AIAUDIT_PROOF, OTHER_AIAUDIT_DOC_OP],
    isAncestor: () => true,
  });
  assert.equal(postFreeze.status, 'NO-GO');
});

test('v0.9 GO report 被修改时 pre-freeze NO-GO', () => {
  const record = createFreezeRecord({
    currentCommit: SOURCE,
    report: REPORT,
    activeTargets: CONTEXT.activeTargets,
    frozenTargets: CONTEXT.frozenTargets,
    capabilities: CONTEXT.capabilities,
    toolVersions: CONTEXT.toolVersions,
    frozenAt: '2026-08-21T00:00:00.000Z',
  });
  const result = validateReleaseFreezeRecord({
    ...CONTEXT,
    currentCommit: SOURCE,
    record,
    changedFilesSinceV09CloseoutAtSource: ['reports/release/0.9.0/ofstd_post_migration_report.json'],
    isAncestor: () => true,
  });
  assert.equal(result.status, 'NO-GO');
  assert.match(result.reasons.join('\n'), /preparation diff/);
});

test('freeze source 早于 v0.9 report candidate 时 NO-GO', () => {
  const record = createFreezeRecord({
    currentCommit: '0'.repeat(40),
    report: REPORT,
    activeTargets: CONTEXT.activeTargets,
    frozenTargets: CONTEXT.frozenTargets,
    capabilities: CONTEXT.capabilities,
    toolVersions: CONTEXT.toolVersions,
    frozenAt: '2026-08-21T00:00:00.000Z',
  });
  const result = validateReleaseFreezeRecord({
    ...CONTEXT,
    currentCommit: POST_FREEZE_HEAD,
    record,
    changedFilesSinceV09CloseoutAtSource: [],
    changedFilesSinceFreeze: [],
    isAncestor: (candidate, current) => candidate !== CANDIDATE && current !== '0'.repeat(40),
  });
  assert.equal(result.status, 'NO-GO');
  assert.match(result.reasons.join('\n'), /candidateCommit 必须是 freeze record sourceCommit 的祖先/);
});
