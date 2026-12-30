import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { applyOptionalSkipPatterns, runOfslCiExecution } from '../../scripts/ci/ofsl-ci.mjs';
import { ciExecutionReference, createCiExecutionRecorder, readCiExecutionCoverage } from '../../scripts/ci/ofsl-ci-evidence.mjs';
import { resolveNodeBundledNpmCli } from '../../scripts/lib/node-bundled-npm.mjs';

const parent = resolve('temp/p42-resume-incremental-20261017');
mkdirSync(parent, { recursive: true });
if (!existsSync(resolve(parent, 'README.md'))) writeFileSync(resolve(parent, 'README.md'), 'Plan0042 I3 原 CI 复用集成的独占夹具及定向验证日志。\n');
const hash = (value) => createHash('sha256').update(value).digest('hex');

test('真实 npm 包装下静态 stage 合法复用，prefix 或 globalconfig 改变仍由原 runner 实跑', async () => {
  const { createCiIdentityCapture, normalizeCiBehaviorEnvironment } = await import('../../scripts/ci/ofsl-ci-identity.mjs');
  const owned = resolve('temp/p42-resume-ci-npm-prefix-20261017');
  mkdirSync(owned, { recursive: true });
  if (!existsSync(resolve(owned, 'README.md'))) writeFileSync(resolve(owned, 'README.md'), 'Plan0042 正常 npm prefix 身份回归的独占夹具，子目录测试结束即清理。\n');
  const root = mkdtempSync(resolve(owned, 'reuse-'));
  try {
    const npmCli = resolveNodeBundledNpmCli();
    const userconfig = resolve(root, 'user.npmrc');
    const globalconfig = resolve(root, 'global.npmrc');
    writeFileSync(userconfig, 'audit=false\n');
    writeFileSync(globalconfig, 'fund=false\n');
    writeFileSync(resolve(root, 'package.json'), JSON.stringify({ scripts: { environment: 'node environment.mjs', typecheck: 'node smoke.mjs' } }));
    writeFileSync(resolve(root, 'environment.mjs'), 'console.log(JSON.stringify(process.env));\n');
    writeFileSync(resolve(root, 'smoke.mjs'), 'console.log("实际 npm 静态门禁成功");\n');
    const inherited = Object.fromEntries(Object.entries(process.env).filter(([name]) => /^(?:path|comspec|systemroot|windir|temp|tmp|appdata|localappdata)$/iu.test(name)));
    Object.assign(inherited, { USERPROFILE: root, HOME: root, npm_config_userconfig: userconfig, npm_config_globalconfig: globalconfig });
    const wrapped = spawnSync(process.execPath, [npmCli, 'run', '--silent', 'environment'], { cwd: root, env: inherited, encoding: 'utf8' });
    assert.equal(wrapped.status, 0, wrapped.stderr);
    const actual = JSON.parse(wrapped.stdout);
    assert.ok(actual.npm_config_prefix, '使用实际 npm 注入的 prefix');
    const stage = { name: 'typecheck', command: process.execPath, args: [npmCli, 'run', 'typecheck'], cwd: root };
    const execute = (env = actual, reuseEvidencePath) => {
      const environment = normalizeCiBehaviorEnvironment({ sourceRoot: root, environment: env, npmCli }).environment;
      const capture = createCiIdentityCapture({ sourceRoot: root, profile: 'focused', stages: ['typecheck'], environment });
      return runOfslCiExecution({ profile: 'focused', stages: [stage], cwd: root, env: environment, failFast: true }, {
        sourceRoot: root, evidenceParent: root, replayOutput: false, ...capture, reuseEvidencePath,
      });
    };
    const read = (result) => JSON.parse(readFileSync(result.evidencePath));
    const first = execute();
    assert.equal(first.ok, true);
    assert.equal(read(first).stages[0].identity.tools.complete, true);
    const second = execute(actual, first.evidencePath);
    assert.deepEqual(read(second).verifiedReusedStages, ['typecheck']);
    assert.deepEqual(read(second).executedStages, []);
    const changedPrefix = execute({ ...actual, npm_config_prefix: resolve(root, 'other-prefix') }, first.evidencePath);
    assert.deepEqual(read(changedPrefix).executedStages, ['typecheck']);
    assert.deepEqual(read(changedPrefix).verifiedReusedStages, []);
    writeFileSync(globalconfig, 'fund=true\n');
    const changedConfig = execute(actual, first.evidencePath);
    assert.equal(changedConfig.ok, true);
    assert.deepEqual(read(changedConfig).executedStages, ['typecheck']);
    assert.deepEqual(read(changedConfig).verifiedReusedStages, []);
    const unsafe = execute({ ...actual, 'npm_config_script-shell': process.env.ComSpec ?? process.env.COMSPEC }, first.evidencePath);
    assert.equal(unsafe.ok, true);
    assert.equal(read(unsafe).stages[0].identity.tools.complete, false);
    assert.deepEqual(read(unsafe).executedStages, ['typecheck']);
    assert.deepEqual(read(unsafe).verifiedReusedStages, []);
  } finally { rmSync(root, { recursive: true }); }
});

test('npm 默认 userconfig 按 stage HOME 读取，真实配置字节变化拒旧成功复用', async () => {
  const { createCiIdentityCapture, normalizeCiBehaviorEnvironment } = await import('../../scripts/ci/ofsl-ci-identity.mjs');
  const owned = resolve('temp/p42-resume-ci-npm-config-closure-fix-20261017');
  mkdirSync(owned, { recursive: true });
  if (!existsSync(resolve(owned, 'README.md'))) writeFileSync(resolve(owned, 'README.md'), 'Plan0042 npm 配置闭包回归的独占临时夹具及原始日志。\n');
  const root = mkdtempSync(resolve(owned, 'home-reuse-'));
  try {
    const npmCli = resolveNodeBundledNpmCli();
    const home = resolve(root, 'actual-home');
    const userprofile = resolve(root, 'other-profile');
    for (const directory of [home, userprofile]) mkdirSync(directory);
    const userconfig = resolve(home, '.npmrc');
    writeFileSync(userconfig, 'fund=false\n');
    writeFileSync(resolve(root, 'package.json'), JSON.stringify({ scripts: { environment: 'node environment.mjs', typecheck: 'node smoke.mjs' } }));
    writeFileSync(resolve(root, 'environment.mjs'), 'console.log(JSON.stringify(process.env));\n');
    writeFileSync(resolve(root, 'smoke.mjs'), 'console.log("默认 userconfig 下实际成功");\n');
    const inherited = Object.fromEntries(Object.entries(process.env).filter(([name]) => /^(?:path|comspec|systemroot|windir|temp|tmp|appdata|localappdata)$/iu.test(name)));
    Object.assign(inherited, { HOME: home, USERPROFILE: userprofile });
    const wrapped = spawnSync(process.execPath, [npmCli, 'run', '--silent', 'environment'], { cwd: root, env: inherited, encoding: 'utf8', shell: false });
    assert.equal(wrapped.status, 0, wrapped.stderr);
    const actual = JSON.parse(wrapped.stdout);
    for (const key of Object.keys(actual)) if (/^npm_config_userconfig$/iu.test(key)) delete actual[key];
    const stage = { name: 'typecheck', command: process.execPath, args: [npmCli, 'run', 'typecheck'], cwd: root };
    const environment = normalizeCiBehaviorEnvironment({ sourceRoot: root, environment: actual, npmCli }).environment;
    const capture = createCiIdentityCapture({ sourceRoot: root, profile: 'focused', stages: ['typecheck'], environment: { ...inherited, HOME: userprofile } });
    const execute = (reuseEvidencePath) => runOfslCiExecution({ profile: 'focused', stages: [{ ...stage, env: environment }],
      cwd: root, env: inherited, failFast: true }, { sourceRoot: root, evidenceParent: root, replayOutput: false, ...capture, reuseEvidencePath });
    const read = (result) => JSON.parse(readFileSync(result.evidencePath));
    const actualFund = () => {
      const result = spawnSync(process.execPath, [npmCli, 'config', 'get', 'fund'], { cwd: root, env: environment, encoding: 'utf8', shell: false });
      assert.equal(result.status, 0, result.stderr);
      return result.stdout.trim();
    };
    assert.equal(actualFund(), 'false');
    const first = execute();
    assert.equal(first.ok, true);
    assert.equal(read(first).stages[0].identity.tools.complete, true);
    assert.deepEqual(read(execute(first.evidencePath)).verifiedReusedStages, ['typecheck']);
    writeFileSync(userconfig, 'fund=true\n');
    assert.equal(actualFund(), 'true', '同一 stage 环境下 npm 确实读取发生变化的 HOME/.npmrc');
    const changed = execute(first.evidencePath);
    assert.equal(changed.ok, true);
    assert.deepEqual(read(changed).verifiedReusedStages, []);
    assert.deepEqual(read(changed).executedStages, ['typecheck']);
    assert.equal(read(changed).stages[0].identity.tools.files[userconfig.replaceAll('\\', '/')], hash(readFileSync(userconfig)));
  } finally { rmSync(root, { recursive: true }); }
});

function fixture(run) {
  const root = mkdtempSync(resolve(parent, 'fixture-'));
  writeFileSync(resolve(root, 'input.txt'), '输入\n');
  writeFileSync(resolve(root, 'README.md'), '本夹具由 ci-reuse-integration.test.mjs 独占，结束时清理。\n');
  const stage = { name: 'behavior', command: process.execPath,
    args: ['--eval', 'console.log("实际行为成功")'] };
  const captureIdentity = () => ({
    inputs: { complete: true, files: { 'input.txt': hash(readFileSync(resolve(root, 'input.txt'))) } },
    dependencies: { complete: true, units: [] },
    tools: { complete: true, files: { node: hash('tool') } },
    config: { complete: true, files: {} }, environment: { digest: hash('env') },
    outputs: { complete: true, root, files: {} },
  });
  const execute = (extra = {}, options = {}) => runOfslCiExecution({ profile: 'focused', stages: [stage],
    cwd: root, env: {}, failFast: true, ...options }, {
    sourceRoot: root, evidenceParent: root, replayOutput: false, captureIdentity,
    captureCases: (_stage, result) => [{ id: 'case-a', state: result.status === 0 ? 'passed' : 'failed' }],
    requiredCasesForStage: () => ['case-a'], ...extra,
  });
  try { run({ root, stage, execute, captureIdentity }); }
  finally { assert.ok(resolve(root).startsWith(`${parent}\\`) || resolve(root).startsWith(`${parent}/`)); rmSync(root, { recursive: true }); }
}

function assertAbortedAttempt(root, previousAttempts) {
  const attempts = readdirSync(root).filter((name) => name.startsWith('ci-execution-'));
  const created = attempts.filter((name) => !previousAttempts.has(name));
  assert.equal(created.length, 1, '异常调用必须只创建一个本次 evidence attempt');
  const attemptRoot = resolve(root, created[0]);
  assert.deepEqual(readdirSync(attemptRoot), ['README.md'], '异常 attempt 只能保留归属说明');
  return attemptRoot;
}

test('原 runner 在每 stage 前读完整成功文件与 raw，列明实跑和核验复用', () => fixture(({ execute }) => {
  const first = execute();
  assert.equal(first.ok, true);
  const second = execute({ reuseEvidencePath: first.evidencePath });
  const record = JSON.parse(readFileSync(second.evidencePath, 'utf8'));
  assert.deepEqual(record.executedStages, []);
  assert.deepEqual(record.verifiedReusedStages, ['behavior']);
  assert.deepEqual(record.notExecuted, []);
  assert.equal(record.stages[0].kind, 'verified-reused');
  assert.equal(second.results[0].executionKind, 'verified-reused');
  assert.equal(record.stages[0].reusedFrom.executionPath, first.evidencePath);
}));

test('成功 stage 在直接进程退出时冻结正式 raw，detached 后代晚写不能改变字节身份或 replay', () => fixture(({ root, execute }) => {
  const marker = resolve(root, 'detached-success.done');
  const grandchildProgram = `setTimeout(() => process.stdout.write('late\\n', () => require('node:fs').writeFileSync(${JSON.stringify(marker)}, 'done\\n')), 700)`;
  const childProgram = `
    const { spawn } = require('node:child_process');
    const child = spawn(process.execPath, ['--eval', ${JSON.stringify(grandchildProgram)}], {
      detached: true,
      stdio: ['ignore', 1, 2],
      windowsHide: true,
    });
    child.unref();
    process.stdout.write('early\\n');
  `;
  const stage = { name: 'behavior', command: process.execPath, args: ['--eval', childProgram] };
  const replayed = [];
  const write = process.stdout.write;
  let result;
  process.stdout.write = (chunk, encoding, callback) => {
    replayed.push(Buffer.isBuffer(chunk) ? Buffer.from(chunk) : Buffer.from(chunk, typeof encoding === 'string' ? encoding : undefined));
    if (typeof encoding === 'function') encoding();
    if (typeof callback === 'function') callback();
    return true;
  };
  try { result = execute({ replayOutput: true }, { stages: [stage] }); }
  finally { process.stdout.write = write; }
  assert.equal(result.ok, true);
  const record = JSON.parse(readFileSync(result.evidencePath, 'utf8'));
  const formalPath = resolve(result.evidenceRoot, record.stages[0].raw.stdout.path);
  const uponReturn = readFileSync(formalPath);
  const deadline = Date.now() + 5000;
  while (!existsSync(marker) && Date.now() < deadline) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25);
  assert.equal(existsSync(marker), true, 'detached 后代应完成晚写');
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
  const afterDescendant = readFileSync(formalPath);
  assert.equal(uponReturn.toString('utf8'), 'early\n');
  assert.deepEqual(afterDescendant, uponReturn);
  assert.equal(afterDescendant.length, record.stages[0].raw.stdout.bytes);
  assert.equal(hash(afterDescendant), record.stages[0].raw.stdout.sha256);
  assert.equal(Buffer.concat(replayed).includes(Buffer.from('early\n')), true);
  assert.equal(Buffer.concat(replayed).includes(Buffer.from('late\n')), false);
}));

test('原 runner 的 timeout 冻结有界 raw，隔离后代晚写且不掩盖 124', () => fixture(({ root, execute, captureIdentity }) => {
  const grandchildProgram = 'setTimeout(() => process.stdout.write("late\\n"), 700)';
  const childProgram = `
    const { spawn } = require('node:child_process');
    const child = spawn(process.execPath, ['--eval', ${JSON.stringify(grandchildProgram)}], {
      detached: true,
      stdio: ['ignore', 1, 2],
      windowsHide: true,
    });
    child.unref();
    process.stdout.write('early\\n');
    setTimeout(() => {}, 10000);
  `;
  const stage = { name: 'behavior', command: process.execPath, args: ['--eval', childProgram] };
  const result = execute({
    captureIdentity: (_stage, phase) => {
      if (phase === 'after') Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000);
      return captureIdentity();
    },
    captureCases: (_stage, stageResult, { raw, evidenceRoot }) => {
      const bytes = readFileSync(resolve(evidenceRoot, raw.stdout.path));
      assert.equal(hash(bytes), raw.stdout.sha256, 'case 采集必须复用冻结后的完整 raw 身份');
      assert.equal(bytes.toString('utf8'), 'early\n');
      return [{ id: 'case-a', state: stageResult.status === 0 ? 'passed' : 'failed' }];
    },
  }, { stages: [stage], stageTimeoutMs: () => 400 });
  const record = JSON.parse(readFileSync(result.evidencePath, 'utf8'));
  assert.equal(result.ok, false);
  assert.equal(record.stages[0].exitCode, 124);
  assert.equal(record.stages[0].raw.stdout.bytes, Buffer.byteLength('early\n'));
  const formalBytes = readFileSync(resolve(result.evidenceRoot, record.stages[0].raw.stdout.path));
  assert.equal(formalBytes.toString('utf8'), 'early\n');
  assert.equal(hash(formalBytes), record.stages[0].raw.stdout.sha256);
}));

for (const callbackName of ['onStageStart', 'onStageEnd']) {
  test(`公开 wrapper 在外部 ${callbackName} 异常时保留原错误并清理本次 attempt`, () => fixture(({ root, execute }) => {
    const previousAttempts = new Set(readdirSync(root).filter((name) => name.startsWith('ci-execution-')));
    const original = new Error(`外部 ${callbackName} 原始异常`);
    assert.throws(() => execute({}, { [callbackName]: () => { throw original; } }), (error) => error === original);
    assertAbortedAttempt(root, previousAttempts);
    const retried = execute();
    assert.equal(retried.ok, true, '异常 attempt 不得污染后续独立执行');
    assert.equal(existsSync(retried.evidencePath), true);
  }));
}

test('stage 记录异常保留原错误并清理未完成 raw，active 状态不阻塞后续 stage', () => fixture(({ root, stage, captureIdentity }) => {
  const recorder = createCiExecutionRecorder({ sourceRoot: root, profile: 'focused', requiredStages: ['behavior'],
    cwd: root, evidenceParent: root, environment: {}, replayOutput: false, captureIdentity,
    captureCases: () => { throw new Error('case 采集原始异常'); } });
  recorder.onStageStart(stage);
  const child = spawnSync(stage.command, stage.args, { cwd: root, env: {}, stdio: recorder.stdio });
  assert.equal(child.status, 0);
  assert.throws(() => recorder.onStageEnd({ ...stage, status: child.status, elapsedMs: 1 }),
    (error) => error?.message === 'case 采集原始异常');
  assert.deepEqual(readdirSync(recorder.root).filter((name) => name.endsWith('.raw')), []);
  assert.doesNotThrow(() => recorder.onStageStart(stage));
  recorder.finish({ ok: false, elapsedMs: 1 });
  assert.deepEqual(readdirSync(recorder.root).filter((name) => name.endsWith('.raw')), []);
}));

test('affected partial真实执行保留scope且正式reader拒绝覆盖缩减', () => fixture(({ root, execute }) => {
  const result = execute({ executionScope: { kind: 'affected-partial', fullRequiredStages: ['behavior', 'other'], units: ['logger'] } });
  const value = JSON.parse(readFileSync(result.evidencePath, 'utf8'));
  assert.deepEqual(value.executedStages, ['behavior']);
  assert.equal(value.executionScope.kind, 'affected-partial');
  assert.throws(() => readCiExecutionCoverage({ sourceRoot: root,
    reference: ciExecutionReference({ sourceRoot: root, evidencePath: result.evidencePath }),
    requiredStages: ['behavior'], requiredCases: ['case-a'] }), /partial/u);
}));

test('原成功执行缺少或漂移前后身份时拒复用并实际执行', () => fixture(({ execute }) => {
  const original = execute();
  const value = JSON.parse(readFileSync(original.evidencePath, 'utf8'));
  for (const [index, change] of [
    (record) => { delete record.identityStability; },
    (record) => { record.identityStability.complete = false; },
    (record) => { record.identityStability.before = hash('other'); },
    (record) => { record.identityStability.after = hash('other'); },
    (record) => { record.identity.environment.digest = hash('other'); },
  ].entries()) {
    const changed = structuredClone(value);
    change(changed.stages[0]);
    const path = resolve(original.evidenceRoot, `unstable-${index}.json`);
    writeFileSync(path, `${JSON.stringify(changed)}\n`);
    const result = execute({ reuseEvidencePath: path });
    const current = JSON.parse(readFileSync(result.evidencePath, 'utf8'));
    assert.deepEqual(current.executedStages, ['behavior'], String(index));
    assert.deepEqual(current.verifiedReusedStages, [], String(index));
  }
}));

test('输入及所有必要身份变化、旧 raw 缺失/篡改、失败和缺 metadata 均实际执行', () => fixture(({ root, execute, captureIdentity }) => {
  const first = execute();
  for (const field of ['inputs', 'dependencies', 'tools', 'config', 'environment', 'outputs']) {
    const result = execute({ reuseEvidencePath: first.evidencePath, captureIdentity: () => {
      const value = captureIdentity(); value[field].changed = true; return value;
    } });
    assert.deepEqual(JSON.parse(readFileSync(result.evidencePath)).executedStages, ['behavior'], field);
  }
  const proof = JSON.parse(readFileSync(first.evidencePath));
  writeFileSync(resolve(first.evidenceRoot, proof.stages[0].raw.stdout.path), '篡改\n');
  const changed = execute({ reuseEvidencePath: first.evidencePath });
  assert.deepEqual(JSON.parse(readFileSync(changed.evidencePath)).executedStages, ['behavior']);
  const incomplete = execute({ captureIdentity: () => { const value = captureIdentity(); delete value.tools; return value; } });
  assert.deepEqual(JSON.parse(readFileSync(execute({ reuseEvidencePath: incomplete.evidencePath }).evidencePath)).executedStages, ['behavior']);
  assert.equal(existsSync(resolve(root, 'input.txt')), true);
}));

test('复用不改变 fail-fast：后续失败仍停止且不伪造未到达覆盖', () => fixture(({ stage, execute }) => {
  const first = execute();
  const result = execute({ reuseEvidencePath: first.evidencePath }, { stages: [stage,
    { name: 'failed', command: process.execPath, args: ['--eval', 'process.exit(7)'] },
    { name: 'not-reached', command: process.execPath, args: ['--eval', 'process.exit(0)'] }],
  });
  const record = JSON.parse(readFileSync(result.evidencePath));
  assert.equal(result.ok, false);
  assert.deepEqual(record.verifiedReusedStages, ['behavior']);
  assert.deepEqual(record.executedStages, ['failed']);
  assert.deepEqual(record.notExecuted, ['not-reached']);
  assert.equal(result.results.at(-1).status, 7);
}));

test('拒绝内存自报、逃逸或无当前绑定的跨 cwd/root 复用', () => fixture(({ root, execute }) => {
  const first = execute();
  assert.throws(() => execute({ reuseEvidencePath: { stages: [] } }), /路径/u);
  assert.throws(() => execute({ reuseEvidencePath: resolve(root, '..', 'outside.json') }), /路径|范围/u);
  const next = execute({ reuseEvidencePath: first.evidencePath }, { cwd: parent });
  assert.deepEqual(JSON.parse(readFileSync(next.evidencePath)).executedStages, ['behavior']);
}));

test('原文件 reader 重新核 raw/exact覆盖；未知最终输出保留partial且不降低已知输入', () => fixture(({ root, stage, execute, captureIdentity }) => {
  const partialCapture = () => { const value = captureIdentity(); value.outputs.complete = false; return value; };
  const result = execute({ captureIdentity: partialCapture });
  const reference = ciExecutionReference({ sourceRoot: root, evidencePath: result.evidencePath });
  const current = { ...stage, cwd: root, identity: partialCapture() };
  current.identity.outputs.files = { '合法后继产物': hash('later') };
  const read = (extra = {}) => readCiExecutionCoverage({ sourceRoot: root, reference,
    requiredStages: ['behavior'], requiredCases: ['case-a'], currentStages: [current], ...extra });
  assert.deepEqual(read().partialOutputStages, ['behavior']);
  assert.throws(() => read({ requiredCases: [] }), /exact-set/u);
  current.identity.inputs.files['input.txt'] = hash('已漂移');
  assert.throws(() => read(), /inputs/u);
  current.identity = partialCapture();
  const proof = JSON.parse(readFileSync(result.evidencePath));
  writeFileSync(resolve(result.evidenceRoot, proof.stages[0].raw.stderr.path), '篡改\n');
  assert.throws(() => read(), /raw/u);
}));

test('复用拒链接、原执行文件漂移与失败总体；fresh stage 始终实跑', () => fixture(({ root, stage, execute }) => {
  const first = execute();
  const link = resolve(root, 'evidence-link');
  symlinkSync(first.evidenceRoot, link, 'junction');
  assert.throws(() => execute({ reuseEvidencePath: resolve(link, 'execution.json') }), /链接/u);
  rmSync(link);
  const fresh = execute({ reuseEvidencePath: first.evidencePath }, { stages: [{ ...stage, fresh: true }] });
  assert.deepEqual(JSON.parse(readFileSync(fresh.evidencePath)).executedStages, ['behavior']);
  const proof = JSON.parse(readFileSync(first.evidencePath));
  proof.ok = false;
  writeFileSync(first.evidencePath, `${JSON.stringify(proof)}\n`);
  const retried = execute({ reuseEvidencePath: first.evidencePath });
  assert.deepEqual(JSON.parse(readFileSync(retried.evidencePath)).executedStages, ['behavior']);
}));

test('fresh CI 可选skip准确列partial，旧skip不能reuse且required case仍拒', () => fixture(({ root, stage, execute }) => {
  const stages = [{ ...stage, args: ['--eval', 'console.log("# skipped 1")'] }];
  const result = execute({ captureCases: () => [] }, { stages });
  const reference = ciExecutionReference({ sourceRoot: root, evidencePath: result.evidencePath });
  const coverage = readCiExecutionCoverage({ sourceRoot: root, reference, requiredStages: ['behavior'] });
  assert.deepEqual(coverage.executedStages, ['behavior']);
  assert.deepEqual(coverage.optionalSkippedStages, ['behavior']);
  assert.throws(() => readCiExecutionCoverage({ sourceRoot: root, reference, requiredStages: ['behavior'],
    expectedBinding: { sourceRoot: root, outputRoot: root, candidateId: 'other-candidate', mode: 'release' } }), /绑定/u);
  assert.throws(() => readCiExecutionCoverage({ sourceRoot: root, reference, requiredStages: ['behavior'], requiredCases: ['case-a'] }), /case/u);
  const repeated = execute({ reuseEvidencePath: result.evidencePath, captureCases: () => [] }, { stages });
  assert.deepEqual(JSON.parse(readFileSync(repeated.evidencePath)).verifiedReusedStages, []);
}));

test('可选skip必须由当前stage原合同许可，required case不能借用该许可', () => fixture(({ root, stage, execute, captureIdentity }) => {
  const stageWithSkip = { ...stage, args: ['--eval', 'console.log("ok 1 - 可选环境 # SKIP EPERM\\n# skipped 1")'] };
  const binding = { sourceRoot: root, candidateId: 'optional' };
  const result = execute({ captureCases: () => [], executionBinding: binding }, { stages: [stageWithSkip] });
  const reference = ciExecutionReference({ sourceRoot: root, evidencePath: result.evidencePath });
  const read = (current, requiredCases = []) => readCiExecutionCoverage({ sourceRoot: root, reference, requiredStages: ['behavior'],
    requiredCases, expectedBinding: binding, currentStages: [current] });
  const current = { ...stageWithSkip, cwd: root, identity: captureIdentity() };
  assert.equal(read(current).executionComplete, false);
  const allowed = { ...current, optionalSkipPatterns: ['# SKIP EPERM'] };
  assert.equal(read(allowed).executionComplete, true);
  assert.deepEqual(read(allowed).optionalSkippedStages, ['behavior']);
  assert.equal(read(allowed).partial, true);
  assert.throws(() => read(allowed, ['case-a']), /case/u);
  const required = execute({ executionBinding: binding }, { stages: [stageWithSkip] });
  assert.throws(() => readCiExecutionCoverage({ sourceRoot: root,
    reference: ciExecutionReference({ sourceRoot: root, evidencePath: required.evidencePath }),
    requiredStages: ['behavior'], requiredCases: ['case-a'], expectedBinding: binding, currentStages: [allowed] }), /跳过/u);
}));

test('Linux package-metadata 的 Windows 专属跳过按原始 raw 严格读回', () => fixture(({ root, stage, execute, captureIdentity }) => {
  const skips = [
    'ok 31 - owned path 在 Windows 必须拒绝跨盘 target # SKIP',
    'ok 77 - Windows 全局 TypeScript 与 Playwright 可从 Path 大小写发现 npm 包 # SKIP 此解析规则只适用于 Windows 环境变量',
    'ok 78 - Windows Path/PATH 统一为唯一子进程键并保留原路径且不改父环境 # SKIP 此子进程环境规则只适用于 Windows',
    'ok 94 - vcvars 环境捕获完整保留父环境和多行值 # SKIP',
    'ok 95 - 捕获失败不泄漏 vcvars 输出且普通 runner 行为保持不变 # SKIP',
    'ok 96 - Native会话本轮fresh一次，capture及命令子进程复用且保留父环境 # SKIP',
    'ok 97 - Native会话拒绝伪绑定、工具路径、关键环境和原字节漂移 # SKIP',
    'ok 98 - Native会话显式preload经stdin传递，真实启动base环境不被改写 # SKIP',
  ];
  const owner = { name: 'check:package-metadata' };
  applyOptionalSkipPatterns([owner]);
  const binding = { sourceRoot: root, candidateId: 'linux-package-optional' };
  const withSkips = (lines) => ({ ...stage, name: owner.name,
    args: ['--eval', 'console.log(' + JSON.stringify(lines.join('\n') + '\n# skipped ' + lines.length) + ')'] });
  const read = (result, current) => readCiExecutionCoverage({ sourceRoot: root,
    reference: ciExecutionReference({ sourceRoot: root, evidencePath: result.evidencePath }),
    requiredStages: [owner.name], requiredCases: [], expectedBinding: binding, currentStages: [{
      ...current, cwd: root, identity: captureIdentity(), optionalSkipPatterns: owner.optionalSkipPatterns,
    }] });
  const current = withSkips(skips);
  const result = execute({ captureCases: () => [], executionBinding: binding }, { stages: [current] });
  const coverage = read(result, current);
  assert.equal(coverage.executionComplete, process.platform === 'linux');
  assert.equal(coverage.partial, true);
  assert.deepEqual(coverage.optionalSkippedStages, [owner.name]);
  for (const line of skips) {
    assert.equal(owner.optionalSkipPatterns.some((pattern) => new RegExp(pattern, 'u').test(line)),
      process.platform === 'linux', line);
  }
  if (process.platform !== 'linux') return;
  const mutations = skips.flatMap((line, index) => [
    skips.map((entry, position) => position === index ? line.replace(' # SKIP', ' 其他测试 # SKIP') : entry),
    skips.map((entry, position) => position === index ? line + ' 其他原因' : entry),
  ]);
  mutations.push([...skips, 'ok 99 - 未知测试 # SKIP EPERM']);
  for (const lines of mutations) {
    const unknown = withSkips(lines);
    const rejected = execute({ captureCases: () => [], executionBinding: binding }, { stages: [unknown] });
    assert.equal(read(rejected, unknown).executionComplete, false, lines.join('\n'));
  }
}));

for (const [stageName, actualSkip] of [
  ['check:generator-template-contracts', 'ok 43 - 生成C++关闭原样抛出首错，声明错误永久失活且重复close不下穿 # SKIP 本夹具编译Windows生成方法，其他宿主另验'],
  ['test:ofstd-evidence-blockers', 'ok 1 - 清树持续失败时预算夹具仍回收本次创建的根进程 # SKIP'],
  ['test:ofstd-evidence-blockers', 'ok 2 - Windows首次清树status=1不能因根退出而降低残余未知 # SKIP'],
  ['test:sdk-owner-parts', 'ok 3 - network C++ composition 的 runtime copy helper 通过真实 CMake 构建复制 DLL # SKIP runtime DLL copy helper 只在 Windows 目标上执行真实复制验证'],
]) test(`Linux 其余 Windows 专属跳过按原始 raw 严格读回：${actualSkip.split(' #')[0]}`, () => fixture(({ root, stage, execute, captureIdentity }) => {
  const owner = { name: stageName };
  applyOptionalSkipPatterns([owner]);
  const binding = { sourceRoot: root, candidateId: 'linux-windows-only-optional' };
  const withSkips = (lines) => ({ ...stage, name: stageName,
    args: ['--eval', `console.log(${JSON.stringify(`${lines.join('\n')}\n# skipped ${lines.length}`)})`] });
  const read = (result, current, patterns = owner.optionalSkipPatterns) => readCiExecutionCoverage({ sourceRoot: root,
    reference: ciExecutionReference({ sourceRoot: root, evidencePath: result.evidencePath }),
    requiredStages: [stageName], requiredCases: [], expectedBinding: binding, currentStages: [{
      ...current, cwd: root, identity: captureIdentity(), optionalSkipPatterns: patterns,
    }] });
  const current = withSkips([actualSkip]);
  const result = execute({ captureCases: () => [], executionBinding: binding }, { stages: [current] });
  const coverage = read(result, current);
  assert.equal(coverage.executionComplete, process.platform === 'linux');
  assert.equal(coverage.partial, true);
  assert.deepEqual(coverage.optionalSkippedStages, [stageName]);
  for (const platform of ['win32', 'darwin']) {
    const otherOwner = { name: stageName };
    const descriptor = Object.getOwnPropertyDescriptor(process, 'platform');
    try {
      Object.defineProperty(process, 'platform', { ...descriptor, value: platform });
      applyOptionalSkipPatterns([otherOwner]);
    } finally {
      Object.defineProperty(process, 'platform', descriptor);
    }
    assert.equal(read(result, current, otherOwner.optionalSkipPatterns).executionComplete, false, platform);
  }
  for (const lines of [
    [actualSkip.replace(' # SKIP', ' 其他测试 # SKIP')],
    [`${actualSkip} 其他原因`],
    [actualSkip, 'ok 99 - 未知测试 # SKIP 未找到 cmake'],
  ]) {
    const unknown = withSkips(lines);
    const rejected = execute({ captureCases: () => [], executionBinding: binding }, { stages: [unknown] });
    assert.equal(read(rejected, unknown).executionComplete, false, lines.join('\n'));
  }
}));

for (const [stageName, actualSkip, otherReason] of [
  ['check:package-metadata', 'ok 30 - load 拒绝指向外部配置真源的文件 symlink # SKIP 当前环境不允许创建文件 symlink：EPERM', '：EPERM'],
  ['check:package-metadata', '    ok 4 - staged TS package.json symlink 必须 NO-GO # SKIP 当前环境无法创建 staged TS package.json symlink：EPERM', '：EPERM'],
  ['check:package-metadata', '    ok 5 - staged package.json symlink 必须 NO-GO # SKIP 当前环境无法创建 staged package.json symlink：EPERM', '：EPERM'],
  ['check:generator-template-contracts', 'ok 4 - 生成 C++ 头经真实编译器验证 named result 与 Foundation 四字段错误 # SKIP 未指定 OFSL_FOUNDATION_CXX；真实 Native 候选验收由主代理统一执行', '未指定 OFSL_FOUNDATION_CXX'],
]) test(`生产可选skip登记仅接受原测试已声明的精确环境消息：${actualSkip.split(' #')[0].trim()}`, () => fixture(({ root, stage, execute, captureIdentity }) => {
  const owner = { name: stageName };
  applyOptionalSkipPatterns([owner]);
  const binding = { sourceRoot: root, candidateId: 'metadata-optional' };
  const withSkip = (line) => ({ ...stage, name: owner.name,
    args: ['--eval', `console.log(${JSON.stringify(`${line}\n# skipped 1`)})`] });
  const read = (result, current, requiredCases = []) => readCiExecutionCoverage({ sourceRoot: root,
    reference: ciExecutionReference({ sourceRoot: root, evidencePath: result.evidencePath }),
    requiredStages: [owner.name], requiredCases, expectedBinding: binding, currentStages: [{
      ...current, cwd: root, identity: captureIdentity(), optionalSkipPatterns: owner.optionalSkipPatterns,
    }] });
  const current = withSkip(actualSkip);
  const result = execute({ captureCases: () => [], executionBinding: binding }, { stages: [current] });
  const record = JSON.parse(readFileSync(result.evidencePath));
  assert.equal(record.stages[0].state, 'skipped');
  assert.equal(record.stages[0].skipped, true);
  const coverage = read(result, current);
  assert.equal(coverage.executionComplete, true);
  assert.equal(coverage.partial, true);
  assert.deepEqual(coverage.optionalSkippedStages, [owner.name]);
  for (const line of [actualSkip.replace(' # SKIP', ' 其他测试 # SKIP'), actualSkip.replace(otherReason, '：EIO'),
    `${actualSkip} 其他原因`, `${actualSkip}\nok 31 - 未知测试 # SKIP 未知环境`,
    ...(stageName === 'check:package-metadata' ? [`${actualSkip}\nok 31 - 未知测试 # SKIP EPERM`] : [])]) {
    const unknown = withSkip(line);
    const rejected = execute({ captureCases: () => [], executionBinding: binding }, { stages: [unknown] });
    assert.equal(read(rejected, unknown).executionComplete, false, line);
  }
  const required = execute({ executionBinding: binding }, { stages: [current] });
  assert.throws(() => read(required, current, ['case-a']), /跳过/u);
  const repeated = execute({ reuseEvidencePath: result.evidencePath, captureCases: () => [], executionBinding: binding },
    { stages: [current] });
  assert.deepEqual(JSON.parse(readFileSync(repeated.evidencePath)).verifiedReusedStages, []);
  assert.deepEqual(JSON.parse(readFileSync(repeated.evidencePath)).executedStages, [owner.name]);
}));

test('Source迁移仅在显式原件边界及完整行为身份下复用，当前绑定仍fresh', async () => {
  const { createCiIdentityCapture } = await import('../../scripts/ci/ofsl-ci-identity.mjs');
  const roots = ['source-a-', 'source-b-'].map((prefix) => mkdtempSync(resolve(parent, prefix)));
  try {
    for (const root of roots) {
      writeFileSync(resolve(root, 'package.json'), '{}\n');
      writeFileSync(resolve(root, 'smoke.mjs'), 'console.log("实际成功");\n');
    }
    const execute = (index, extra = {}, environment = {}) => {
      const root = roots[index];
      const stage = { name: 'smoke', command: process.execPath, args: [resolve(root, 'smoke.mjs')], cwd: root };
      const capture = createCiIdentityCapture({ sourceRoot: root, profile: 'focused', stages: [stage], environment });
      return runOfslCiExecution({ profile: 'focused', stages: [stage], cwd: root, env: environment, failFast: true }, {
        sourceRoot: root, evidenceParent: root, ...capture, executionBinding: { sourceRoot: root, candidateId: `c${index}` },
        replayOutput: false, ...extra,
      });
    };
    const first = execute(0);
    assert.throws(() => execute(1, { reuseEvidencePath: first.evidencePath }), /路径|范围/u);
    assert.throws(() => execute(1, { reuseEvidencePath: first.evidencePath, evidenceBoundaryRoot: roots[1] }), /路径|范围/u);
    const second = execute(1, { reuseEvidencePath: first.evidencePath, evidenceBoundaryRoot: parent });
    const record = JSON.parse(readFileSync(second.evidencePath));
    assert.deepEqual(record.verifiedReusedStages, ['smoke']);
    assert.equal(record.executionBinding.candidateId, 'c1');
    const reference = ciExecutionReference({ sourceRoot: roots[1], evidencePath: second.evidencePath });
    const read = () => readCiExecutionCoverage({ sourceRoot: roots[1], evidenceBoundaryRoot: parent,
      reference, requiredStages: ['smoke'], expectedBinding: { sourceRoot: roots[1], candidateId: 'c1' } });
    assert.deepEqual(read().verifiedReusedStages, ['smoke']);
    const changed = execute(1, { reuseEvidencePath: first.evidencePath, evidenceBoundaryRoot: parent }, { UNKNOWN: '变化' });
    assert.deepEqual(JSON.parse(readFileSync(changed.evidencePath)).executedStages, ['smoke']);
    const original = JSON.parse(readFileSync(first.evidencePath));
    writeFileSync(resolve(first.evidenceRoot, original.stages[0].raw.stdout.path), '原件篡改');
    assert.throws(read, /raw/u);
    const retried = execute(1, { reuseEvidencePath: first.evidencePath, evidenceBoundaryRoot: parent });
    assert.deepEqual(JSON.parse(readFileSync(retried.evidencePath)).executedStages, ['smoke']);
    rmSync(first.evidencePath);
    const missing = execute(1, { reuseEvidencePath: first.evidencePath, evidenceBoundaryRoot: parent });
    assert.deepEqual(JSON.parse(readFileSync(missing.evidencePath)).executedStages, ['smoke']);
  } finally { for (const root of roots) rmSync(root, { recursive: true }); }
});

test('fresh真实执行与复用闭包分别核验，未知依赖不补complete且前后漂移拒完整', () => fixture(({ root, stage, execute, captureIdentity }) => {
  const binding = { sourceRoot: root, outputRoot: root, candidateId: 'fresh-case' };
  const partial = () => {
    const identity = captureIdentity();
    identity.dependencies.complete = false;
    identity.outputs.complete = false;
    return identity;
  };
  const result = execute({ captureIdentity: partial, executionBinding: binding });
  const read = (reference, current = partial(), extra = {}) => readCiExecutionCoverage({ sourceRoot: root, reference,
    requiredStages: ['behavior'], requiredCases: ['case-a'], expectedBinding: binding,
    currentStages: [{ ...stage, cwd: root, identity: current }], ...extra });
  const reference = ciExecutionReference({ sourceRoot: root, evidencePath: result.evidencePath });
  const checked = read(reference);
  assert.equal(checked.executionComplete, true);
  assert.equal(checked.partial, true);
  assert.equal(checked.executionMetadataComplete, false);
  assert.equal(checked.reuseMetadataComplete, false);
  assert.deepEqual(checked.reuseIncompleteStages, ['behavior']);
  assert.equal(read(reference, partial(), { currentStages: undefined }).executionComplete, false);
  const changed = partial(); changed.environment.digest = hash('changed');
  assert.throws(() => read(reference, changed), /environment/u);
  const unstable = execute({ executionBinding: binding, captureIdentity: (_stage, phase) => {
    const identity = partial(); if (phase === 'after') identity.environment.digest = hash('during'); return identity;
  } });
  const unstableRecord = JSON.parse(readFileSync(unstable.evidencePath));
  assert.equal(unstableRecord.stages[0].identityStability.complete, false);
  const unstableRead = read(ciExecutionReference({ sourceRoot: root, evidencePath: unstable.evidencePath }),
    unstableRecord.stages[0].identity);
  assert.equal(unstableRead.executionComplete, false);
  const legacy = JSON.parse(readFileSync(result.evidencePath));
  delete legacy.stages[0].identityStability;
  writeFileSync(result.evidencePath, `${JSON.stringify(legacy)}\n`);
  assert.equal(read(ciExecutionReference({ sourceRoot: root, evidencePath: result.evidencePath })).executionComplete, false);
}));
