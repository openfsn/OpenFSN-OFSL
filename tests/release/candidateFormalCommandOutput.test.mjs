import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import test from 'node:test';

import { runFormalCommandGate } from '../../scripts/release/build-audit-report.mjs';
import { createFormalGateReceipt, validateFormalGateReceipt, writeFormalGateReceipt, readFormalGateReceipt } from '../../scripts/release/lib/formal-gate-receipt.mjs';
import { buildOfstdFormalProfile } from '../../scripts/release/lib/ofstd-formal-profile.mjs';
import { sha256OfCanonicalJson } from '../../scripts/release/lib/release-utils.mjs';
import { expectedWasmArtifactSpecs } from '../../scripts/release/lib/wasm-artifacts.mjs';
import { resolveOfslLayoutPath, resolveOfslOutputLayout } from '../../scripts/lib/ofsl-output-layout.mjs';
import { createWasmFunctionExports } from './wasmFixtures.mjs';
import * as preCommitAudit from '../../scripts/quality/run-pre-commit-audit.mjs';

test('暂存审计精确传递文件参数并保留完整审计和 gate 语义', () => {
  const files = ['src/另一个.ts', 'README.md', 'src/空 格 & (test).ts', 'src/另一个.ts'];
  assert.deepEqual(preCommitAudit.inferOnlyScopes(files), ['README.md', 'src/另一个.ts', 'src/空 格 & (test).ts']);
  const audit = preCommitAudit.buildAuditInvocation(['--audit'], files, 'win32');
  assert.deepEqual(audit, {
    command: 'aiaudit.exe', shell: false,
    args: ['audit', '--only', 'README.md', '--only', 'src/另一个.ts', '--only', 'src/空 格 & (test).ts'],
  });
  assert.deepEqual(preCommitAudit.buildAuditInvocation(['--audit'], [], 'linux'), {
    command: 'aiaudit', shell: false, args: ['audit'],
  });
  assert.deepEqual(preCommitAudit.buildAuditInvocation(['--audit', '--full'], files, 'win32').args, ['audit']);
  assert.deepEqual(preCommitAudit.buildAuditInvocation([], files, 'win32').args, ['gate', 'pre-commit']);
});

test('暂存文件列表包含删除并保留 Git 原始文件名', () => {
  assert.deepEqual(preCommitAudit.STAGED_DIFF_ARGS, ['diff', '--cached', '--name-only', '-z', '--diff-filter=ACDMR']);
  assert.deepEqual(preCommitAudit.parseStagedFiles('README.md\0docs/空 格 & (test).md\0已删除.md\0'), [
    'README.md', 'docs/空 格 & (test).md', '已删除.md',
  ]);
});

const repoRoot = resolve(import.meta.dirname, '../..');
const fixtureOwner = resolve(repoRoot, 'temp/p42-resume-ci-20261017/formal-command-output');
const version = '2.0.0';
const candidateId = 'formal-command-output-isolation';
const gateNames = ['wasm', 'sanitizer', 'stress', 'usage-gate'];

function write(path, bytes) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, bytes, { flag: 'wx' });
}

function git(root, args) {
  const result = spawnSync('git', args, { cwd: root, encoding: 'utf8', shell: false });
  assert.equal(result.status, 0, `synthetic Git 夹具失败：${result.stderr}`);
  return result.stdout.trim();
}

function withFixture(run) {
  mkdirSync(fixtureOwner, { recursive: true });
  if (!existsSync(resolve(fixtureOwner, 'README.md'))) {
    write(resolve(fixtureOwner, 'README.md'), '本目录归 formal command 输出边界测试所有；synthetic Git、模拟工具输出与 raw 只证明 writer/command hook 边界，不构成正式 Source、候选或 GO。\n');
  }
  const sourceRoot = mkdtempSync(resolve(fixtureOwner, 'fixture-'));
  try {
    write(resolve(sourceRoot, 'README.md'), '本目录是 formal command 输出边界测试 synthetic Git 夹具。\n');
    write(resolve(sourceRoot, '.gitignore'), '/temp/\n');
    for (const path of ['openfsn.package.json', 'ofsl/registry/modules.json', 'ofsl/registry/sdk-targets.json']) {
      write(resolve(sourceRoot, path), readFileSync(resolve(repoRoot, path)));
    }
    git(sourceRoot, ['init', '--quiet']);
    git(sourceRoot, ['add', '.']);
    git(sourceRoot, ['-c', 'user.name=Formal Command Fixture', '-c', 'user.email=fixture@example.invalid',
      '-c', 'core.hooksPath=/dev/null', 'commit', '--quiet', '-m', '测试夹具初始状态']);
    const sourceCommit = git(sourceRoot, ['rev-parse', 'HEAD']);
    const contexts = Object.fromEntries(['A', 'B'].map((name) => [name, {
      version, expectedCommit: sourceCommit,
      sourceBinding: { commit: sourceCommit, worktreeStatus: '' },
      layout: resolveOfslOutputLayout({ sourceRoot, outputBaseRoot: resolve(sourceRoot, 'temp', name),
        mode: 'release', candidateId }),
    }]));
    run({ sourceRoot, sourceCommit, ...contexts });
  } finally {
    const relation = relative(fixtureOwner, sourceRoot);
    assert.equal(isAbsolute(relation) || relation === '..' || relation.startsWith(`..${sep}`), false);
    rmSync(sourceRoot, { recursive: true, force: true });
  }
}

function formalPath(context, gateName) {
  return resolve(context.layout.paths.outputBaseRoot, 'reports/release', version, 'formal-gates', gateName, 'receipt.json');
}

test('formal CI命令缺Source/Output/candidate或授权边界即拒绝，重复参数不得借argv首项回退', () => withFixture(({ A }) => {
  const full = ['candidate-stage-readback', 'ci', '--source-root', A.layout.paths.sourceRoot,
    '--output-root', A.layout.paths.outputBaseRoot, '--candidate-id', candidateId,
    '--ci-evidence-boundary-root', A.layout.paths.sourceRoot];
  for (const name of ['--source-root', '--output-root', '--candidate-id', '--ci-evidence-boundary-root']) {
    const index = full.indexOf(name);
    const missing = full.filter((_value, position) => position !== index && position !== index + 1);
    for (const argv of [missing, [...full, name, full[index + 1]]]) {
      const receipt = createFormalGateReceipt({ gateName: 'crosslang', commit: A.expectedCommit,
        command: { argv }, exitCode: 0, stdout: 'synthetic command schema only', structuredResult: {}, sourceBinding: A.sourceBinding });
      assert.ok(validateFormalGateReceipt(receipt, { rootDir: A.layout.paths.sourceRoot, gateName: 'crosslang',
        expectedCommit: A.expectedCommit, environment: {} }).some((reason) => reason.includes(name)), name);
    }
  }
}));

function underlyingReceipt(context, gateName) {
  const receiptPath = resolve(context.layout.paths.outputBaseRoot, 'reports/test-tool-output', gateName, 'receipt.json');
  if (existsSync(receiptPath)) return receiptPath;
  if (gateName !== 'wasm') {
    writeFormalGateReceipt({ receiptPath, gateName, commit: context.expectedCommit,
      command: { argv: ['synthetic-tool-fixture', gateName] }, exitCode: 0,
      stdout: '模拟工具输出，非真实专项验收', structuredResult: { synthetic: true },
      sourceBinding: context.sourceBinding }, { rootDir: context.layout.paths.sourceRoot });
    return receiptPath;
  }
  const modules = JSON.parse(readFileSync(resolve(context.layout.paths.sourceRoot, 'ofsl/registry/modules.json')));
  const units = modules.sdkCompositions.ofstd.contractUnits;
  const activeTargets = modules.sdkCompositions.ofstd.sdkTargets;
  const targets = JSON.parse(readFileSync(resolve(context.layout.paths.sourceRoot, 'ofsl/registry/sdk-targets.json')));
  const frozenTargets = targets.targets.filter((target) => target.supportStatus === 'frozen').map((target) => target.id);
  const artifacts = expectedWasmArtifactSpecs({ units }).map((spec) => {
    const bytes = spec.role === 'wasm-binary' ? createWasmFunctionExports(['ofsn_alloc', 'ofsn_free'])
      : Buffer.from(spec.role === 'exports-cmake' ? 'set(OFSL_WASM_EXPORTS "_ofsn_alloc" "_ofsn_free")\n'
        : '// 模拟 glue，仅用于 receipt 写入边界测试。\n');
    write(resolveOfslLayoutPath(context.layout, spec.path), bytes);
    return { ...spec, sizeBytes: bytes.byteLength, sha256: createHash('sha256').update(bytes).digest('hex') };
  });
  const coverage = { foundation: 1, vectorCorpus: 1, collections: 1, execution: 1,
    multiWasmIsolation: 1, total: 4, skipped: {} };
  const browserEvidence = { status: 'passed', coverageLevel: 'full-vector', coverage };
  const receipt = {
    receiptType: 'wasm-artifacts-receipt', status: 'GO', laneStatus: 'HOST_WASM_RECEIPT', version,
    module: 'ofstd', canonicalModule: 'foundation', commit: context.expectedCommit, worktreeStatus: '',
    finalCommit: context.expectedCommit, finalWorktreeStatus: '', units, activeTargets,
    frozenTargetsNotStartedByDefault: frozenTargets,
    wasmCheck: { lane: 'wasm', activeTargets, frozenTargetsNotStartedByDefault: frozenTargets },
    parityCheck: { lane: 'parity', foundationMemoryIsolation: true, activeTargets,
      frozenTargetsNotStartedByDefault: frozenTargets },
    glue: units.map((unit) => ({ unit, factory: 'default', linearMemoryBytes: 65536 })),
    browser: { chromium: browserEvidence, firefox: browserEvidence,
      'safari-equivalent': { ...browserEvidence, engine: 'webkit', equivalentFor: 'safari' } },
    browserCoverageLevel: 'full-vector', browserCoverage: coverage, browserFullCapabilityStatus: 'passed',
    artifacts, exports: units.map((unit) => ({ unit, cmake: ['_ofsn_alloc', '_ofsn_free'],
      binary: ['ofsn_alloc', 'ofsn_free'] })),
  };
  write(receiptPath, `${JSON.stringify(receipt)}\n`);
  return receiptPath;
}

function commandGate(context, gateName, { marker = '首次', exitCode = 0, readback = true, receiptPath = null } = {}) {
  const gate = buildOfstdFormalProfile(version).find((item) => item.name === gateName);
  assert.equal(gate.requiresReceiptReadback, true);
  const selectedReceipt = readback ? receiptPath ?? underlyingReceipt(context, gateName) : null;
  const processLog = resolve(context.layout.paths.outputBaseRoot, 'reports/test-command-process', `${gateName}-${marker}.json`);
  const payload = { receipt: selectedReceipt, marker, processLog, exitCode };
  const code = [
    'const fs = require("node:fs"); const path = require("node:path");',
    `const payload = ${JSON.stringify(payload)};`,
    'const observed = { ...payload, pid: process.pid, cwd: process.cwd(), argv: process.argv, executable: process.execPath };',
    'fs.mkdirSync(path.dirname(payload.processLog), { recursive: true });',
    'fs.writeFileSync(payload.processLog, JSON.stringify(observed) + "\\n");',
    'console.log(JSON.stringify(observed)); process.exit(payload.exitCode);',
  ].join('\n');
  return { gate: { ...gate, steps: [{ command: process.execPath, path: '真实短 Node 模拟工具', args: ['-e', code] }] },
    processLog, code };
}

function runCommand(context, gateName, options) {
  const command = commandGate(context, gateName, options);
  const result = runFormalCommandGate(command.gate, context);
  const observed = JSON.parse(readFileSync(command.processLog));
  assert.equal(observed.cwd, context.layout.paths.sourceRoot, '真实命令 cwd 必须来自同一 layout Source');
  assert.ok(Number.isInteger(observed.pid) && observed.pid > 0);
  assert.equal(observed.executable.toLowerCase(), process.execPath.toLowerCase());
  if (process.env.OPENFSN_FORMAL_COMMAND_TEST_RAW === '1') {
    process.stdout.write(`${JSON.stringify({ executable: process.execPath,
      argv: [process.execPath, '-e', command.code], cwd: observed.cwd,
      pid: observed.pid, exitCode: observed.exitCode, stdout: JSON.stringify(observed),
      gateName, resultStatus: result.status,
      sourceFixedReceiptExists: existsSync(resolve(context.layout.paths.sourceRoot,
        'temp/ofstd-release', version, 'formal-gates', gateName, 'receipt.json')),
      outputReceiptExists: existsSync(formalPath(context, gateName)) })}\n`);
  }
  return { result, command, observed };
}

function readback(context, gateName, result) {
  const receiptPath = formalPath(context, gateName);
  assert.equal(existsSync(receiptPath), true, `${gateName} formal receipt 必须写当前 Output reports`);
  const raw = readFileSync(receiptPath);
  const receipt = JSON.parse(raw);
  assert.deepEqual(receipt, result.formalReceipt);
  assert.deepEqual(readFormalGateReceipt(receiptPath, { rootDir: context.layout.paths.sourceRoot,
    gateName, expectedCommit: context.expectedCommit }).reasons, []);
  return { raw, receipt, mtimeMs: statSync(receiptPath).mtimeMs };
}

function expectedStructuredResult(context, observed) {
  return {
    outputs: [JSON.stringify(observed).slice(-4000)],
    underlyingReceipt: JSON.parse(readFileSync(observed.receipt)),
    ...(context.layout.paths.mode === 'release' ? { candidateBinding: {
      sourceRoot: context.layout.paths.sourceRoot,
      outputBaseRoot: context.layout.paths.outputBaseRoot,
      candidateId: context.layout.paths.candidateId,
    } } : {}),
  };
}

test('四个真实 command gate 的 A/B formal receipts 分别落 Output，Source 固定路径不生成', () => withFixture(({ A, B, sourceRoot }) => {
  for (const gateName of gateNames) {
    const first = runCommand(A, gateName);
    assert.equal(first.result.status, 'passed', first.result.summary);
    const before = readback(A, gateName, first.result);
    assert.deepEqual(before.receipt.command.argv, [process.execPath, '-e', first.command.code]);
    assert.equal(before.receipt.exitCode, 0);
    assert.equal(before.receipt.stdoutDigest, sha256OfCanonicalJson(JSON.stringify(first.observed)));
    assert.equal(before.receipt.structuredResultDigest,
      sha256OfCanonicalJson(expectedStructuredResult(A, first.observed)));
    const second = runCommand(B, gateName);
    assert.equal(second.result.status, 'passed', second.result.summary);
    const after = readback(B, gateName, second.result);
    assert.equal(after.receipt.structuredResultDigest,
      sha256OfCanonicalJson(expectedStructuredResult(B, second.observed)));
    assert.notEqual(after.receipt.structuredResultDigest, before.receipt.structuredResultDigest,
      '结构化结果必须绑定当前 Output');
    assert.deepEqual(readFileSync(formalPath(A, gateName)), before.raw);
    assert.equal(statSync(formalPath(A, gateName)).mtimeMs, before.mtimeMs);
  }
  assert.equal(existsSync(resolve(sourceRoot, 'temp/ofstd-release', version)), false);
}));

test('同候选重复 command 的不同字节拒写，保全首份 receipt raw 与 mtime', () => withFixture(({ A }) => {
  const first = runCommand(A, 'stress');
  assert.equal(first.result.status, 'passed', first.result.summary);
  const before = readback(A, 'stress', first.result);
  const second = runCommand(A, 'stress', { marker: '不同输出' });
  assert.equal(second.result.status, 'blocked', second.result.summary);
  assert.equal(second.result.blocking.code, 'ARTIFACT_MISSING');
  assert.deepEqual(readFileSync(formalPath(A, 'stress')), before.raw);
  assert.equal(statSync(formalPath(A, 'stress')).mtimeMs, before.mtimeMs);
}));

test('复制 A receipt 到 B 或更换 candidate/layout 后不能借旧通过结果', () => withFixture(({ A, B }) => {
  const first = runCommand(A, 'usage-gate');
  assert.equal(first.result.status, 'passed', first.result.summary);
  const before = readback(A, 'usage-gate', first.result);
  write(formalPath(B, 'usage-gate'), before.raw);
  for (const context of [B, { ...A, layout: { ...A.layout,
    paths: { ...A.layout.paths, candidateId: '其他候选' } } }]) {
    const next = runCommand(context, 'usage-gate', { marker: '借旧候选' });
    assert.equal(next.result.status, 'blocked', '换 Output/candidate 不能读旧 receipt 当 passed');
  }
  assert.deepEqual(readFileSync(formalPath(A, 'usage-gate')), before.raw);
  assert.deepEqual(readFileSync(formalPath(B, 'usage-gate')), before.raw);
}));

test('换 Source 后不能把外部 Output 的 receipt 作为当前候选写入', () => withFixture(({ A, B, sourceRoot }) => {
  const first = runCommand(A, 'sanitizer');
  assert.equal(first.result.status, 'passed', first.result.summary);
  const before = readback(A, 'sanitizer', first.result);
  const otherSource = resolve(sourceRoot, 'temp/其他Source');
  mkdirSync(otherSource, { recursive: true });
  for (const path of ['ofsl/registry/modules.json', 'ofsl/registry/sdk-targets.json']) {
    write(resolve(otherSource, path), readFileSync(resolve(sourceRoot, path)));
  }
  const changed = { ...B, layout: { ...B.layout, paths: { ...B.layout.paths, sourceRoot: otherSource } } };
  const next = runCommand(changed, 'sanitizer', { marker: '其他Source',
    receiptPath: resolve(A.layout.paths.outputBaseRoot, 'reports/test-tool-output/sanitizer/receipt.json') });
  assert.equal(next.result.status, 'blocked', next.result.summary);
  assert.match(next.result.summary, /formal receipt 写入失败.*必须位于 repo temp\/reports/);
  assert.equal(existsSync(formalPath(B, 'sanitizer')), false);
  assert.deepEqual(readFileSync(formalPath(A, 'sanitizer')), before.raw);
  assert.equal(statSync(formalPath(A, 'sanitizer')).mtimeMs, before.mtimeMs);
}));

test('命令非零、缺 readback 或 underlying commit 错误均不写 passed receipt', () => withFixture(({ A }) => {
  assert.equal(runCommand(A, 'stress', { exitCode: 7 }).result.status, 'failed');
  assert.equal(existsSync(formalPath(A, 'stress')), false);
  assert.equal(runCommand(A, 'sanitizer', { readback: false }).result.status, 'blocked');
  assert.equal(existsSync(formalPath(A, 'sanitizer')), false);
  const badReceipt = resolve(A.layout.paths.outputBaseRoot, 'reports/test-tool-output/错误receipt.json');
  writeFormalGateReceipt({ receiptPath: badReceipt, gateName: 'usage-gate', commit: '1'.repeat(40),
    command: { argv: ['synthetic-tool-fixture'] }, exitCode: 0,
    sourceBinding: { commit: '1'.repeat(40), worktreeStatus: '' } }, { rootDir: A.layout.paths.sourceRoot });
  assert.equal(runCommand(A, 'usage-gate', { receiptPath: badReceipt }).result.status, 'blocked');
  assert.equal(existsSync(formalPath(A, 'usage-gate')), false);
}));

test('合法 development 布局保留原 Source temp workflow 与可重复写入行为', () => withFixture(({ A, sourceRoot }) => {
  const development = { ...A, layout: resolveOfslOutputLayout({ sourceRoot,
    outputBaseRoot: sourceRoot, mode: 'development' }) };
  const first = runCommand(development, 'stress');
  assert.equal(first.result.status, 'passed', first.result.summary);
  const originalPath = resolve(sourceRoot, 'temp/ofstd-release', version, 'formal-gates/stress/receipt.json');
  assert.equal(existsSync(originalPath), true);
  const before = readFileSync(originalPath);
  assert.equal(JSON.parse(before).structuredResultDigest,
    sha256OfCanonicalJson(expectedStructuredResult(development, first.observed)));
  const second = runCommand(development, 'stress', { marker: '原workflow再次执行' });
  assert.equal(second.result.status, 'passed', second.result.summary);
  assert.notDeepEqual(readFileSync(originalPath), before);
  assert.deepEqual(readFormalGateReceipt(originalPath, { rootDir: sourceRoot,
    gateName: 'stress', expectedCommit: A.expectedCommit }).reasons, []);
}));
