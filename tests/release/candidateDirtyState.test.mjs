import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import test from 'node:test';

import {
  assertCandidateStagePassed, CANDIDATE_DIRTY_STATE_ENV, initializeCandidateDirtyState,
  isManagedCandidateOutput, normalizedCandidateWorktreeStatus, recordCandidateDirtyState,
  recordCandidateStagePassed, worktreeStatusPaths,
} from '../../scripts/build/candidate-dirty-state.mjs';
import {
  createOfslOutputLayoutEnvironment, resolveOfslOutputLayout,
} from '../../scripts/lib/ofsl-output-layout.mjs';
import { candidateFormalStageGate } from '../../scripts/release/lib/candidate-release-gates.mjs';
import { readFormalGateReceipt } from '../../scripts/release/lib/formal-gate-receipt.mjs';
import { releaseGitEnvironment } from '../../scripts/release/lib/release-git-environment.mjs';
import { OFSL_FULL_STAGE_NAMES, runOfslCiExecution } from '../../scripts/ci/ofsl-ci.mjs';
import { ciExecutionReference } from '../../scripts/ci/ofsl-ci-evidence.mjs';

const repoRoot = resolve(import.meta.dirname, '../..');
const fixtureOwner = resolve(repoRoot, 'temp/p42-resume-ci-20261017/candidate-layout');
const candidateId = 'candidate-output-isolation';
const version = '2.0.0';

function git(root, args) {
  const result = spawnSync('git', args, { cwd: root, env: releaseGitEnvironment(), encoding: 'utf8', shell: false });
  assert.equal(result.status, 0, `synthetic Git 夹具失败：${result.stderr}`);
  return result.stdout.trim();
}

function gitStatus(root, env = releaseGitEnvironment()) {
  const result = spawnSync('git', ['status', '--porcelain=v1', '--untracked-files=all'], {
    cwd: root, env, encoding: 'utf8', shell: false,
  });
  assert.equal(result.status, 0, `synthetic Git 状态读取失败：${result.stderr}`);
  return result.stdout.trimEnd();
}

function withEnvironment(values, run) {
  const previous = Object.fromEntries(Object.keys(values).map((key) => [key, process.env[key]]));
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  try {
    run();
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

function withUnchangedIndexes(roots, run) {
  const snapshots = roots.map((root) => {
    const path = resolve(root, '.git/index');
    return { path, bytes: readFileSync(path) };
  });
  try {
    run();
  } finally {
    for (const { path, bytes } of snapshots) assert.deepEqual(readFileSync(path), bytes, `${path} 索引不应变化`);
  }
}

function withFixture(run) {
  mkdirSync(fixtureOwner, { recursive: true });
  if (!existsSync(resolve(fixtureOwner, 'README.md'))) {
    writeFileSync(resolve(fixtureOwner, 'README.md'), '本目录归 candidate Output 隔离测试所有；synthetic Git 夹具不构成正式候选或门禁证据。\n');
  }
  const rootDir = mkdtempSync(resolve(fixtureOwner, 'fixture-'));
  try {
    writeFileSync(resolve(rootDir, 'README.md'), '本目录是 candidate Output 隔离测试的 synthetic Git 夹具。\n');
    writeFileSync(resolve(rootDir, '.gitignore'), '/temp/\n');
    writeFileSync(resolve(rootDir, 'openfsn.package.json'), readFileSync(resolve(repoRoot, 'openfsn.package.json')));
    writeFileSync(resolve(rootDir, 'tracked.txt'), '初始内容\n');
    git(rootDir, ['init', '--quiet']);
    git(rootDir, ['add', '.']);
    git(rootDir, ['-c', 'user.name=Candidate Fixture', '-c', 'user.email=fixture@example.invalid',
      '-c', 'core.hooksPath=/dev/null', 'commit', '--quiet', '-m', '测试夹具初始状态']);
    const sourceCommit = git(rootDir, ['rev-parse', 'HEAD']);
    const outputs = Object.fromEntries(['A', 'B'].map((name) => {
      const layout = resolveOfslOutputLayout({
        sourceRoot: rootDir, outputBaseRoot: resolve(rootDir, 'temp', name),
        mode: 'release', candidateId,
      });
      const environment = createOfslOutputLayoutEnvironment(layout, {});
      return [name, { rootDir, layout, environment, sourceCommit, candidateId }];
    }));
    run({ rootDir, sourceCommit, ...outputs });
  } finally {
    const relation = relative(fixtureOwner, rootDir);
    assert.equal(isAbsolute(relation) || relation === '..' || relation.startsWith(`..${sep}`), false);
    rmSync(rootDir, { recursive: true, force: true });
  }
}

function formal(context, stageName = 'ci') {
  return candidateFormalStageGate({ name: 'crosslang' }, {
    ...context, version, expectedCommit: context.sourceCommit, expectedCandidateId: candidateId,
    stageName, sourceBinding: { commit: context.sourceCommit, worktreeStatus: '' },
  });
}

function writeCiFixture(context) {
  const parent = resolve(context.rootDir, 'temp/p42-i3-ci-reuse-20261017');
  mkdirSync(parent, { recursive: true });
  writeFileSync(resolve(parent, 'README.md'), '本 synthetic candidate 独占原 CI raw 夹具。\n');
  const result = runOfslCiExecution({ profile: 'full', cwd: context.rootDir,
    stages: OFSL_FULL_STAGE_NAMES.map((name) => ({ name, command: process.execPath, args: ['--eval', 'console.log("阶段成功")'] })),
  }, { sourceRoot: context.rootDir, evidenceParent: parent, replayOutput: false, captureIdentity: () => ({}),
    executionBinding: { sourceRoot: context.rootDir, outputRoot: context.layout.paths.outputBaseRoot,
      candidateId, mode: 'release' } });
  const reference = ciExecutionReference({ sourceRoot: context.rootDir, evidencePath: result.evidencePath });
  const path = resolve(context.layout.paths.outputBaseRoot, 'reports/build/ci-execution-reference.json');
  mkdirSync(resolve(path, '..'), { recursive: true });
  writeFileSync(path, `${JSON.stringify(reference)}\n`);
}

function assertReportsPath(path, context) {
  const reports = resolve(context.layout.paths.outputBaseRoot, 'reports');
  const relation = relative(reports, path);
  assert.equal(isAbsolute(relation) || relation === '..' || relation.startsWith(`..${sep}`), false,
    '状态与 formal receipt 必须位于当前 Output reports 根');
}

test('candidate dirty allowlist 只接受受管生成根与精确迁移回执', () => {
  for (const path of [
    'dist/wasm/crypto/crypto.wasm', 'ofsl/idl/crypto/crypto.json',
    'reports/release/2.0.0/audit_report.json', 'reports/migrations/v2/candidate-manifest.json',
    'cpp/runtime/ofsn_abi.h',
  ]) assert.equal(isManagedCandidateOutput(path), true, path);
  for (const path of [
    'scripts/release/release-gate.mjs', 'cpp/core/crypto/crypto_core.cpp', 'package.json',
    'reports/migrations/v2/unexpected.json',
  ]) assert.equal(isManagedCandidateOutput(path), false, path);
});

test('candidate stage readback 只接受当前布局已登记的通过阶段', () => withFixture(({ A }) => {
  initializeCandidateDirtyState(A);
  assert.throws(() => assertCandidateStagePassed({ ...A, stageName: 'ci' }), /candidate stage 尚未通过：ci/);
  recordCandidateStagePassed({ ...A, stageName: 'ci' });
  const readback = assertCandidateStagePassed({ ...A, stageName: 'ci' });
  assert.equal(readback.sourceCommit, A.sourceCommit);
  assert.equal(readback.candidateId, candidateId);
}));

test('candidate worktree 只隐藏当前布局逐阶段登记的精确路径', () => withFixture(({ A }) => {
  const statePath = initializeCandidateDirtyState(A);
  const state = JSON.parse(readFileSync(statePath, 'utf8'));
  writeFileSync(statePath, `${JSON.stringify({ ...state, paths: ['dist/wasm/crypto/crypto.wasm'] })}\n`);
  assert.equal(normalizedCandidateWorktreeStatus([
    ' M dist/wasm/crypto/crypto.wasm', ' M scripts/release/release-gate.mjs',
  ].join('\n'), A), ' M scripts/release/release-gate.mjs');
}));

test('真实 Git dirty 路径登记后隐藏派生文件并拒绝源码改动', () => withFixture(({ A }) => {
  initializeCandidateDirtyState(A);
  mkdirSync(resolve(A.rootDir, 'ofsl/idl/crypto'), { recursive: true });
  writeFileSync(resolve(A.rootDir, 'ofsl/idl/crypto/crypto.json'), '{}\n');
  recordCandidateDirtyState(A);
  const status = () => spawnSync('git', ['status', '--porcelain=v1', '--untracked-files=all'], {
    cwd: A.rootDir, encoding: 'utf8', shell: false,
  });
  assert.equal(status().status, 0);
  assert.equal(normalizedCandidateWorktreeStatus(status().stdout, A), '');
  writeFileSync(resolve(A.rootDir, 'tracked.txt'), '真实源码改动\n');
  assert.equal(normalizedCandidateWorktreeStatus(status().stdout, A), ' M tracked.txt');
  assert.throws(() => recordCandidateDirtyState(A), /非派生路径/);
}));

test('有效 candidate 状态在外部 Git 仓库环境中仍绑定当前 Source', () => withFixture(({ A }) => {
  withFixture(({ A: foreign }) => {
    writeFileSync(resolve(foreign.rootDir, 'tracked.txt'), '外部仓库内容\n');
    git(foreign.rootDir, ['add', 'tracked.txt']);
    git(foreign.rootDir, ['-c', 'user.name=Candidate Fixture', '-c', 'user.email=fixture@example.invalid',
      '-c', 'core.hooksPath=/dev/null', 'commit', '--quiet', '-m', '外部仓库状态']);
    assert.notEqual(git(foreign.rootDir, ['rev-parse', 'HEAD']), A.sourceCommit);

    initializeCandidateDirtyState(A);
    mkdirSync(resolve(A.rootDir, 'ofsl/idl/crypto'), { recursive: true });
    writeFileSync(resolve(A.rootDir, 'ofsl/idl/crypto/crypto.json'), '{}\n');
    recordCandidateDirtyState(A);
    const status = gitStatus(A.rootDir);
    gitStatus(foreign.rootDir);
    assert.equal(status, '?? ofsl/idl/crypto/crypto.json');

    withUnchangedIndexes([A.rootDir, foreign.rootDir], () => withEnvironment({
      GIT_DIR: resolve(foreign.rootDir, '.git'),
      GIT_WORK_TREE: foreign.rootDir,
      GIT_INDEX_FILE: resolve(foreign.rootDir, '.git/index'),
      CODEX_THREAD_ID: 'candidate-thread-sentinel',
      OFSL_TEST_UNRELATED_ENV: '保留此变量',
    }, () => {
      const gitEnv = releaseGitEnvironment();
      assert.equal(gitEnv.CODEX_THREAD_ID, 'candidate-thread-sentinel');
      assert.equal(gitEnv.OFSL_TEST_UNRELATED_ENV, '保留此变量');
      assert.equal(gitEnv.GIT_NO_REPLACE_OBJECTS, '1');
      assert.equal(Object.hasOwn(gitEnv, 'GIT_DIR'), false);
      assert.equal(Object.hasOwn(gitEnv, 'GIT_WORK_TREE'), false);
      assert.equal(Object.hasOwn(gitEnv, 'GIT_INDEX_FILE'), false);
      assert.equal(normalizedCandidateWorktreeStatus(status, A), '');
      recordCandidateStagePassed({ ...A, stageName: 'ci' });
      assert.equal(assertCandidateStagePassed({ ...A, stageName: 'ci' }).sourceCommit, A.sourceCommit);
      recordCandidateDirtyState(A);
      assert.equal(process.env.GIT_DIR, resolve(foreign.rootDir, '.git'));
      assert.equal(process.env.CODEX_THREAD_ID, 'candidate-thread-sentinel');
    }));
  });
}));

test('外部 Git 索引不会改变候选状态登记及源码改动拒绝', () => withFixture(({ A }) => {
  withFixture(({ A: foreign }) => {
    writeFileSync(resolve(foreign.rootDir, 'tracked.txt'), '外部索引内容\n');
    git(foreign.rootDir, ['add', 'tracked.txt']);
    git(foreign.rootDir, ['-c', 'user.name=Candidate Fixture', '-c', 'user.email=fixture@example.invalid',
      '-c', 'core.hooksPath=/dev/null', 'commit', '--quiet', '-m', '外部索引状态']);
    initializeCandidateDirtyState(A);
    mkdirSync(resolve(A.rootDir, 'ofsl/idl/crypto'), { recursive: true });
    writeFileSync(resolve(A.rootDir, 'ofsl/idl/crypto/crypto.json'), '{}\n');
    gitStatus(A.rootDir);
    gitStatus(foreign.rootDir);

    withUnchangedIndexes([A.rootDir, foreign.rootDir], () => withEnvironment({
      GIT_INDEX_FILE: resolve(foreign.rootDir, '.git/index'),
    }, () => {
      assert.deepEqual(worktreeStatusPaths(A.rootDir), ['ofsl/idl/crypto/crypto.json']);
      recordCandidateDirtyState(A);
      assert.equal(normalizedCandidateWorktreeStatus(gitStatus(A.rootDir), A), '');
      writeFileSync(resolve(A.rootDir, 'tracked.txt'), '真实源码改动\n');
      assert.equal(normalizedCandidateWorktreeStatus(gitStatus(A.rootDir), A), ' M tracked.txt');
      assert.throws(() => recordCandidateDirtyState(A), /非派生路径/);
    }));
  });
}));

test('candidate Git 查询忽略本仓库的 replace 引用', () => withFixture(({ A }) => {
  initializeCandidateDirtyState(A);
  const emptyTree = git(A.rootDir, ['mktree']);
  const replacement = git(A.rootDir, ['-c', 'user.name=Candidate Fixture', '-c', 'user.email=fixture@example.invalid',
    'commit-tree', emptyTree, '-m', '替换对象']);
  git(A.rootDir, ['replace', A.sourceCommit, replacement]);
  const replaceEnvironment = releaseGitEnvironment();
  delete replaceEnvironment.GIT_NO_REPLACE_OBJECTS;
  assert.match(gitStatus(A.rootDir, replaceEnvironment), /^A  tracked\.txt$/mu);
  gitStatus(A.rootDir);

  withUnchangedIndexes([A.rootDir], () => withEnvironment({ GIT_NO_REPLACE_OBJECTS: undefined }, () => {
    assert.deepEqual(worktreeStatusPaths(A.rootDir), []);
    recordCandidateDirtyState(A);
    assert.equal(normalizedCandidateWorktreeStatus('', A), '');
  }));
}));

test('同 Source/版本/ID 的 A/B Output 状态独立且保全 A 阶段字节', () => withFixture(({ A, B }) => {
  const stateA = initializeCandidateDirtyState(A);
  assertReportsPath(stateA, A);
  recordCandidateStagePassed({ ...A, stageName: 'ci' });
  const before = readFileSync(stateA);
  const stateB = initializeCandidateDirtyState(B);
  assertReportsPath(stateB, B);
  assert.notEqual(stateB, stateA);
  assert.deepEqual(readFileSync(stateA), before);
  assert.throws(() => assertCandidateStagePassed({ ...B, stageName: 'ci' }), /尚未通过/);
  assert.equal(assertCandidateStagePassed({ ...A, stageName: 'ci' }).sourceCommit, A.sourceCommit);
  recordCandidateDirtyState(B);
  assert.deepEqual(readFileSync(stateA), before);
}));

test('重复初始化同一 Output 拒绝且不覆盖原有 passedStages 字节', () => withFixture(({ A }) => {
  const stateA = initializeCandidateDirtyState(A);
  recordCandidateStagePassed({ ...A, stageName: 'ci' });
  const before = readFileSync(stateA);
  assert.throws(() => initializeCandidateDirtyState(A));
  assert.deepEqual(readFileSync(stateA), before);
}));

test('state env 与 layout 混用时所有状态消费者拒绝借用 A 信用', () => withFixture(({ A, B }) => {
  const stateA = initializeCandidateDirtyState(A);
  initializeCandidateDirtyState(B);
  recordCandidateStagePassed({ ...A, stageName: 'ci' });
  const before = readFileSync(stateA);
  const mixed = { ...B, environment: { ...B.environment, [CANDIDATE_DIRTY_STATE_ENV]: stateA } };
  assert.throws(() => assertCandidateStagePassed({ ...mixed, stageName: 'ci' }));
  assert.throws(() => recordCandidateStagePassed({ ...mixed, stageName: 'forged' }));
  assert.throws(() => recordCandidateDirtyState(mixed));
  assert.throws(() => normalizedCandidateWorktreeStatus(' M dist/wasm/crypto/crypto.wasm', mixed));
  assert.throws(() => formal(mixed));
  assert.deepEqual(readFileSync(stateA), before);
}));

test('换 layout/Source 或缺少 release 布局绑定均拒绝读取已有状态', () => withFixture(({ A, B }) => {
  const stateA = initializeCandidateDirtyState(A);
  recordCandidateStagePassed({ ...A, stageName: 'ci' });
  const before = readFileSync(stateA);
  const wrongSource = resolve(A.rootDir, 'temp/wrong-source');
  mkdirSync(wrongSource, { recursive: true });
  assert.equal(git(wrongSource, ['rev-parse', 'HEAD']), A.sourceCommit);
  for (const [invalid, reason] of [
    [{ ...A, layout: B.layout }, /outputBaseRoot|Output layout/],
    [{ ...A, rootDir: wrongSource }, /sourceRoot|SourceRoot/],
    [{ rootDir: A.rootDir, environment: { [CANDIDATE_DIRTY_STATE_ENV]: stateA } }, /release layout/],
  ]) {
    assert.throws(() => assertCandidateStagePassed({ ...invalid, stageName: 'ci' }), reason);
    assert.throws(() => recordCandidateStagePassed({ ...invalid, stageName: 'forged' }), reason);
    assert.throws(() => recordCandidateDirtyState(invalid), reason);
    assert.throws(() => normalizedCandidateWorktreeStatus(' M dist/wasm/crypto/crypto.wasm', invalid), reason);
  }
  const absentState = resolve(B.layout.paths.outputBaseRoot, 'reports/build/candidate-dirty-state.json');
  assert.throws(() => normalizedCandidateWorktreeStatus(' M tracked.txt', {
    ...B, environment: { ...B.environment, [CANDIDATE_DIRTY_STATE_ENV]: absentState },
  }), /candidate dirty-state 文件不存在/);
  assert.deepEqual(readFileSync(stateA), before);
}));

test('初始化拒绝布局的错误 candidateId/sourceRoot 以及环境中的另一 Output', () => withFixture(({ A, B }) => {
  for (const invalid of [
    { ...A, candidateId: 'wrong-candidate' },
    { ...A, layout: { ...A.layout, paths: { ...A.layout.paths, sourceRoot: B.layout.paths.outputBaseRoot } } },
    { ...A, layout: B.layout },
  ]) assert.throws(() => initializeCandidateDirtyState(invalid));
  assert.equal(existsSync(resolve(A.layout.paths.outputBaseRoot, 'reports')), false);
}));

test('状态绑定字段缺失或被篡改即拒绝而不接受 legacy fallback', () => withFixture(({ A }) => {
  const statePath = initializeCandidateDirtyState(A);
  recordCandidateStagePassed({ ...A, stageName: 'ci' });
  const original = JSON.parse(readFileSync(statePath, 'utf8'));
  for (const key of ['sourceRoot', 'outputBaseRoot', 'candidateId', 'passedStages']) {
    const changed = { ...original };
    delete changed[key];
    writeFileSync(statePath, `${JSON.stringify(changed)}\n`);
    assert.throws(() => assertCandidateStagePassed({ ...A, stageName: 'ci' }),
      key === 'passedStages' ? /passedStages 无效/ : /sourceRoot\/outputBaseRoot\/candidateId/,
      `缺少 ${key} 应拒绝`);
  }
  for (const key of ['sourceRoot', 'outputBaseRoot']) {
    writeFileSync(statePath, `${JSON.stringify({ ...original, [key]: resolve(A.rootDir, 'temp/wrong') })}\n`);
    assert.throws(() => assertCandidateStagePassed({ ...A, stageName: 'ci' }), `错误 ${key} 应拒绝`);
  }
  for (const changed of [
    { ...original, candidateId: 'wrong-candidate' },
    { ...original, sourceCommit: '1'.repeat(40) },
  ]) {
    writeFileSync(statePath, `${JSON.stringify(changed)}\n`);
    assert.throws(() => assertCandidateStagePassed({ ...A, stageName: 'ci' }));
  }
}));

test('真实 formal writer 的 A/B receipt 落各自 Output 且 B 不能借 A stage', () => withFixture(({ A, B }) => {
  initializeCandidateDirtyState(A);
  recordCandidateStagePassed({ ...A, stageName: 'emit:generator' });
  const resultA = formal(A, 'emit:generator');
  const receiptA = resolve(A.layout.paths.outputBaseRoot, 'reports/release', version, 'formal-gates/crosslang/receipt.json');
  assertReportsPath(receiptA, A);
  const before = readFileSync(receiptA);
  assert.deepEqual(JSON.parse(before), resultA.formalReceipt);
  assert.deepEqual(readFormalGateReceipt(receiptA, {
    rootDir: A.rootDir, gateName: 'crosslang', expectedCommit: A.sourceCommit,
  }).reasons, []);
  assert.throws(() => formal(A, 'emit:generator'));
  assert.deepEqual(readFileSync(receiptA), before);
  initializeCandidateDirtyState(B);
  assert.throws(() => formal(B, 'emit:generator'), /尚未通过/);
  const receiptB = resolve(B.layout.paths.outputBaseRoot, 'reports/release', version, 'formal-gates/crosslang/receipt.json');
  assert.equal(existsSync(receiptB), false);
  recordCandidateStagePassed({ ...B, stageName: 'emit:generator' });
  const resultB = formal(B, 'emit:generator');
  assert.deepEqual(JSON.parse(readFileSync(receiptB)), resultB.formalReceipt);
  assert.deepEqual(readFormalGateReceipt(receiptB, {
    rootDir: B.rootDir, gateName: 'crosslang', expectedCommit: B.sourceCommit,
  }).reasons, []);
  assert.equal(resultA.formalReceipt.command.argv.includes(A.layout.paths.outputBaseRoot), true);
  assert.equal(resultB.formalReceipt.command.argv.includes(B.layout.paths.outputBaseRoot), true);
  assert.equal(resultA.formalReceipt.command.argv.includes(B.layout.paths.outputBaseRoot), false);
  assert.equal(resultB.formalReceipt.command.argv.includes(A.layout.paths.outputBaseRoot), false);
  assert.deepEqual(readFileSync(receiptA), before);
  assert.notEqual(resultA.formalReceipt.evidenceDigest, resultB.formalReceipt.evidenceDigest,
    '同 Source/ID 的 formal receipt 仍须绑定各自 Output');
}));

test('synthetic eval30绿摘要不能冒充真实full CI当前身份', () => withFixture(({ A }) => {
  initializeCandidateDirtyState(A);
  recordCandidateStagePassed({ ...A, stageName: 'ci' });
  writeCiFixture(A);
  assert.throws(() => formal(A), /package\.json|身份|CI/u);
  assert.equal(existsSync(resolve(A.layout.paths.outputBaseRoot,
    'reports/release', version, 'formal-gates/crosslang/receipt.json')), false);
}));
