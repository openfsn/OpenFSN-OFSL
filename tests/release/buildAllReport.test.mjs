import assert from 'node:assert/strict';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import test from 'node:test';

import { recordBuildFailure, writeBuildReport } from '../../scripts/build/build-all-report.mjs';
import { CANDIDATE_DIRTY_STATE_ENV } from '../../scripts/build/candidate-dirty-state.mjs';
import { OFSL_OUTPUT_LAYOUT_BINDING_ENV, resolveOfslOutputLayout } from '../../scripts/lib/ofsl-output-layout.mjs';
import { runReleaseProcess } from '../../scripts/release/lib/release-utils.mjs';
import {
  REQUIRED_OFSTD_RELEASE_GATE_NAMES,
  releaseBindingAtRoot,
  sourceDeclarationAnchorPath,
  sourceTreeDigestAtCommit,
} from '../../scripts/release/lib/release-binding.mjs';

const repoRoot = resolve(import.meta.dirname, '..', '..');
const tempDirectory = resolve(repoRoot, 'temp/p42-resume-ci-20261017');
const tempRoot = resolve(tempDirectory, 'build-all-report-tests');
const version = '1.0.0';
const startedAt = new Date('2026-10-11T00:00:00.000Z');

function ensureTemporaryDirectory(path) {
  const relation = relative(repoRoot, path);
  assert.notEqual(relation, '');
  assert.equal(isAbsolute(relation), false);
  assert.equal(relation === '..' || relation.startsWith(`..${sep}`), false);
  let info;
  try {
    info = lstatSync(path);
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error;
    mkdirSync(path);
    info = lstatSync(path);
  }
  assert.equal(info.isDirectory(), true);
  assert.equal(info.isSymbolicLink(), false);
  assert.equal(realpathSync(path), path);
}

function createWorkspace(name) {
  const repoInfo = lstatSync(repoRoot);
  assert.equal(repoInfo.isDirectory(), true);
  assert.equal(repoInfo.isSymbolicLink(), false);
  assert.equal(realpathSync(repoRoot), repoRoot);
  ensureTemporaryDirectory(tempDirectory);
  ensureTemporaryDirectory(tempRoot);
  const root = mkdtempSync(resolve(tempRoot, `${name}-${process.pid}-`));
  writeFileSync(resolve(root, 'README.md'), '本目录由 buildAllReport.test.mjs 本用例创建，用于隔离报告与真实 Git 绑定测试。\n', 'utf8');
  const outputRoot = resolve(root, 'output');
  mkdirSync(outputRoot);
  writeFileSync(resolve(outputRoot, 'README.md'), '本目录仅接收本用例生成的 build-all 报告。\n', 'utf8');
  const sourceRoot = resolve(root, 'source');
  mkdirSync(sourceRoot);
  writeFileSync(resolve(sourceRoot, 'README.md'), '本目录仅作为本用例的隔离 Source Git 夹具。\n', 'utf8');
  const environment = Object.fromEntries([CANDIDATE_DIRTY_STATE_ENV, OFSL_OUTPUT_LAYOUT_BINDING_ENV]
    .map((key) => [key, process.env[key]]));
  return { root, outputRoot, sourceRoot, environment };
}

function removeWorkspace(root, environment) {
  for (const [key, value] of Object.entries(environment)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  const target = resolve(root);
  const relation = relative(tempRoot, target);
  assert.notEqual(relation, '');
  assert.equal(isAbsolute(relation), false);
  assert.equal(relation === '..' || relation.startsWith(`..${sep}`), false);
  assert.equal(lstatSync(target).isSymbolicLink(), false);
  assert.equal(realpathSync(target), target);
  rmSync(target, { recursive: true, force: true });
}

function runGit(root, args) {
  const result = runReleaseProcess('git', args, { cwd: root });
  assert.equal(result.status, 0, `${args.join(' ')}: ${result.stderr ?? ''}`);
  return String(result.stdout ?? '').trim();
}

function createSourceFixture(root, valid) {
  runGit(root, ['init', '-q']);
  runGit(root, ['config', 'user.email', 'codex@example.invalid']);
  runGit(root, ['config', 'user.name', 'Codex Test']);
  mkdirSync(resolve(root, 'src'));
  writeFileSync(resolve(root, 'src', 'source.mjs'), 'export const source = true;\n', 'utf8');
  const config = JSON.parse(readFileSync(resolve(repoRoot, 'openfsn.package.json'), 'utf8'));
  config.version = version;
  writeFileSync(resolve(root, 'openfsn.package.json'), `${JSON.stringify(config, null, 2)}\n`, 'utf8');
  runGit(root, ['add', '.']);
  runGit(root, ['commit', '-qm', 'source-base']);
  const sourceBase = runGit(root, ['rev-parse', 'HEAD']);
  const anchorPath = sourceDeclarationAnchorPath(version);
  const anchor = {
    version,
    sourceTree: valid ? sourceTreeDigestAtCommit(root, sourceBase, anchorPath) : '0'.repeat(64),
    sessionId: 'build-report-fixture',
    requiredGates: [...REQUIRED_OFSTD_RELEASE_GATE_NAMES],
  };
  const anchorAbsolutePath = resolve(root, anchorPath);
  mkdirSync(resolve(anchorAbsolutePath, '..'), { recursive: true });
  writeFileSync(anchorAbsolutePath, `${JSON.stringify(anchor, null, 2)}\n`, 'utf8');
  runGit(root, ['add', '.']);
  runGit(root, ['commit', '-qm', 'source-anchor']);
  return { root, sourceCommit: runGit(root, ['rev-parse', 'HEAD']) };
}

function reportContext(workspace, sourceFixture, status, error, stages = []) {
  const candidateId = 'report-fixture';
  const layout = resolveOfslOutputLayout({ sourceRoot: sourceFixture.root, outputBaseRoot: workspace.outputRoot,
    mode: 'release', candidateId, outputTarget: 'windows-x64' });
  const statePath = resolve(workspace.outputRoot, 'reports/build/candidate-dirty-state.json');
  mkdirSync(resolve(statePath, '..'), { recursive: true });
  writeFileSync(statePath, JSON.stringify({ candidateId, sourceCommit: sourceFixture.sourceCommit,
    sourceRoot: sourceFixture.root, outputBaseRoot: workspace.outputRoot, outputTarget: 'windows-x64',
    paths: [], passedStages: [] }));
  delete process.env[OFSL_OUTPUT_LAYOUT_BINDING_ENV];
  process.env[CANDIDATE_DIRTY_STATE_ENV] = statePath;
  return {
    status,
    error,
    args: { version, candidateManifest: { sourceCommit: sourceFixture.sourceCommit }, outputRoot: workspace.outputRoot },
    stages,
    startedAt,
    repoRoot: sourceFixture.root,
    layout,
    releaseBindingOptions: { rootDir: sourceFixture.root, commit: sourceFixture.sourceCommit },
  };
}

function reportPath(workspace) {
  return resolve(workspace.outputRoot, 'reports', 'build', `build-all-${version}.json`);
}

test('failed 报告保留原阶段错误，且把无效 Source binding 单列诊断', () => {
  const workspace = createWorkspace('failed-binding');
  try {
    const sourceFixture = createSourceFixture(workspace.sourceRoot, false);
    const originalError = new Error('P005 阶段原始失败：fixture 错误。');
    const stages = [
      { name: 'P005', status: 'failed', error: originalError.message },
      { name: '后续阶段', status: 'not_run' },
    ];

    writeBuildReport(reportContext(workspace, sourceFixture, 'failed', originalError, stages));

    const report = JSON.parse(readFileSync(reportPath(workspace), 'utf8'));
    assert.equal(report.status, 'failed');
    assert.deepEqual(report.error, { message: originalError.message });
    assert.deepEqual(report.stages, stages);
    assert.equal(Object.hasOwn(report, 'releaseBinding'), false);
    assert.match(report.releaseBindingDiagnostic.message, /sourceTree 与 source commit/u);
  } finally {
    removeWorkspace(workspace.root, workspace.environment);
  }
});

test('passed 报告遇到无效 Source binding 时抛错且不落盘', () => {
  const workspace = createWorkspace('passed-binding');
  try {
    const sourceFixture = createSourceFixture(workspace.sourceRoot, false);

    assert.throws(
      () => writeBuildReport(reportContext(workspace, sourceFixture, 'passed', null)),
      /sourceTree 与 source commit/u,
    );
    assert.equal(existsSync(reportPath(workspace)), false);
  } finally {
    removeWorkspace(workspace.root, workspace.environment);
  }
});

test('passed 报告沿用 Source commit binding 与 UTF-8 LF 序列化', () => {
  const workspace = createWorkspace('passed-valid-binding');
  try {
    const sourceFixture = createSourceFixture(workspace.sourceRoot, true);
    const expectedBinding = releaseBindingAtRoot(version, {
      rootDir: sourceFixture.root,
      commit: sourceFixture.sourceCommit,
    });
    const stages = [{ name: '阶段：P005', status: 'passed' }];

    writeBuildReport(reportContext(workspace, sourceFixture, 'passed', null, stages));

    const bytes = readFileSync(reportPath(workspace));
    const report = JSON.parse(bytes.toString('utf8'));
    assert.equal(report.status, 'passed');
    assert.equal(report.error, null);
    assert.equal(report.reports.build, 'reports/build/build-all-1.0.0.json');
    assert.deepEqual(report.releaseBinding, expectedBinding);
    assert.deepEqual(report.stages, stages);
    assert.equal(bytes.subarray(0, 3).equals(Buffer.from([0xef, 0xbb, 0xbf])), false);
    assert.equal(bytes.includes(0x0d), false);
    assert.equal(bytes.at(-1), 0x0a);
    assert.equal(bytes.includes(Buffer.from('阶段：P005', 'utf8')), true);
    assert.deepEqual(bytes, Buffer.from(`${JSON.stringify(report, null, 2)}\n`, 'utf8'));
  } finally {
    removeWorkspace(workspace.root, workspace.environment);
  }
});

test('failed 报告写入失败时仍先输出原阶段错误，再输出报告错误', () => {
  const workspace = createWorkspace('failed-report-write');
  try {
    const sourceFixture = createSourceFixture(workspace.sourceRoot, true);
    const originalError = new Error('P005 阶段原始错误必须保留。');
    const output = [];
    const path = reportPath(workspace);
    mkdirSync(path, { recursive: true });

    recordBuildFailure(
      originalError,
      () => writeBuildReport(reportContext(workspace, sourceFixture, 'failed', originalError)),
      (message) => output.push(message),
    );

    assert.equal(output[0], `[build:all] FAILED: ${originalError.message}`);
    assert.match(output[1], /^\[build:all\] 失败报告写入失败：/u);
    assert.match(output[1], /EISDIR/u);
    assert.equal(lstatSync(path).isDirectory(), true);
  } finally {
    removeWorkspace(workspace.root, workspace.environment);
  }
});
