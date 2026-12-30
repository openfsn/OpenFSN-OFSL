import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync, writeSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

import * as nativeEnvironment from '../../scripts/native/run-with-vcvars.mjs';
import { createCiIdentityCapture } from '../../scripts/ci/ofsl-ci-identity.mjs';
import { ciExecutionReference, createCiExecutionRecorder, readCiExecutionCoverage } from '../../scripts/ci/ofsl-ci-evidence.mjs';
import { cleanupRepoTempDir, mkRepoTempDir } from '../framework/temp-root.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

test('vcvars 环境捕获完整保留父环境和多行值', { skip: process.platform !== 'win32' }, (t) => {
  const tempDir = createFixture(t, 'vcvars-environment');
  const vcvars = join(tempDir, 'vcvars-success.cmd');
  writeFileSync(vcvars, [
    '@echo off',
    'set "OFSL_VCVARS_CAPTURE_ADDED=toolchain=value"',
    'exit /b 0',
    '',
  ].join('\r\n'), 'ascii');

  const inherited = {
    ...process.env,
    OFSL_TEST_CAPTURE_MULTILINE: '第一行=左\n第二行=右',
    VSCMD_SKIP_SENDTELEMETRY: '0',
    OFSL_TEST_CAPTURE_UNICODE: 'OFSL-环境-雪=值',
    OFSL_TEST_CAPTURE_MARKER_COLLISION: '前缀__OFSL_VCVARS_ENVIRONMENT_V1__后缀',
    OFSL_LLVM_BIN: 'D:\\toolchain\\llvm=22.1.8',
    OPENFSN_OFSL_OUTPUT_LAYOUT: 'mode=development\noutput=候选路径',
  };
  const captured = captureEnvironment({ vcvars, cwd: tempDir, env: inherited, temporaryDirectory: tempDir });

  for (const [name, value] of Object.entries(inherited)) {
    assert.ok(captured[name] === value, `捕获结果必须逐值保留父环境变量 ${name}`);
  }
  assert.equal(captured.OFSL_VCVARS_CAPTURE_ADDED, 'toolchain=value');

  const ordinaryResult = nativeEnvironment.runWithVcvars({
    vcvars,
    cwd: tempDir,
    commands: ['if not "%VSCMD_SKIP_SENDTELEMETRY%"=="1" exit /b 7', 'echo OFSL_DEFAULT_VCVARS_RUNNER_RETURN'],
    env: Object.fromEntries(Object.entries(process.env).filter(([name]) => name.toUpperCase() !== 'VSCMD_SKIP_SENDTELEMETRY')),
    temporaryDirectory: tempDir,
  });
  assert.equal(ordinaryResult.status, 0);
  assert.match(ordinaryResult.stdout, /OFSL_DEFAULT_VCVARS_RUNNER_RETURN/u);
});

test('捕获失败不泄漏 vcvars 输出且普通 runner 行为保持不变', { skip: process.platform !== 'win32' }, (t) => {
  const tempDir = createFixture(t, 'vcvars-environment-failure');
  const vcvars = join(tempDir, 'vcvars-failure.cmd');
  const sentinel = 'SYNTHETIC_VCVARS_ENVIRONMENT_SENTINEL';
  writeFileSync(vcvars, [
    '@echo off',
    `echo ${sentinel}`,
    `echo ${sentinel} 1>&2`,
    'exit /b 9',
    '',
  ].join('\r\n'), 'ascii');

  assert.throws(
    () => captureEnvironment({ vcvars, cwd: tempDir, temporaryDirectory: tempDir }),
    (error) => {
      assert.doesNotMatch(error.message, new RegExp(sentinel));
      return /vcvars 环境捕获失败/u.test(error.message);
    },
  );
  assert.throws(
    () => nativeEnvironment.runWithVcvars({
      vcvars,
      cwd: tempDir,
      commands: ['exit /b 9'],
      temporaryDirectory: tempDir,
    }),
    (error) => {
      assert.match(error.message, new RegExp(sentinel));
      return true;
    },
  );
});

function captureEnvironment(options) {
  assert.equal(
    typeof nativeEnvironment.captureVcvarsEnvironment,
    'function',
    '共享 native owner 必须提供受控环境捕获入口',
  );
  return nativeEnvironment.captureVcvarsEnvironment(options);
}

function createFixture(t, prefix) {
  const tempDir = mkRepoTempDir(repoRoot, ['native'], prefix);
  writeFileSync(join(tempDir, 'README.md'), '本目录由 vcvars 环境捕获合同测试创建，测试结束后删除。\n', 'utf8');
  t.after(() => cleanupRepoTempDir(repoRoot, tempDir));
  return tempDir;
}


const sessionKey = 'OPENFSN_NATIVE_VCVARS_SESSION';

test('Native会话本轮fresh一次，capture及命令子进程复用且保留父环境', { skip: process.platform !== 'win32' }, (t) => {
  const fixture = createSessionFixture(t);
  const inherited = { ...process.env, OFSL_SESSION_PARENT_VALUE: '雪=左\n右', VSCMD_VER: '伪造旧标记', [sessionKey]: '旧packet必须忽略' };
  const environment = initializeSession({ ...fixture, env: inherited });
  assert.equal(initializations(fixture), 1);
  assert.equal(environment.OFSL_SESSION_PARENT_VALUE, inherited.OFSL_SESSION_PARENT_VALUE);
  assert.equal(environment.VSCMD_ARG_TGT_ARCH, 'x64');
  const captured = captureEnvironment({ ...fixture, env: environment });
  assert.deepEqual(captured, environment);
  const command = nativeEnvironment.runWithVcvars({ ...fixture, env: environment, commands: ['echo SESSION_REUSED'], timeout: 30_000 });
  assert.match(command.stdout, /SESSION_REUSED/u);
  const moduleUrl = new URL('../../scripts/native/run-with-vcvars.mjs', import.meta.url).href;
  const child = spawnSync(process.execPath, ['--input-type=module', '-e',
    'import { captureVcvarsEnvironment } from ' + JSON.stringify(moduleUrl) + ';'
      + 'const e=captureVcvarsEnvironment({vcvars:process.argv[1],cwd:process.argv[2],env:process.env});'
      + 'if(e.OFSL_SESSION_PARENT_VALUE!=="雪=左\\n右")process.exit(7);console.log("CHILD_SESSION_REUSED");', fixture.vcvars, fixture.cwd],
  { env: environment, cwd: fixture.cwd, encoding: 'utf8', shell: false, timeout: 30_000, windowsHide: true });
  assert.equal(child.status, 0, child.stderr);
  assert.match(child.stdout, /CHILD_SESSION_REUSED/u);

  const grandchild = spawnSync(process.execPath, ['--input-type=module', '-e',
    'import {spawnSync} from "node:child_process";const r=spawnSync(process.execPath,["--input-type=module","-e",'
      + JSON.stringify('import {captureVcvarsEnvironment} from ' + JSON.stringify(moduleUrl)
        + ';try{captureVcvarsEnvironment({vcvars:process.argv[1],cwd:process.argv[2]});process.exit(8)}catch(e){if(!/Native.*会话/u.test(e.message))process.exit(9)}')
      + ',...process.argv.slice(1)],{env:process.env,encoding:"utf8",shell:false,timeout:30000});process.exit(r.status??10);', fixture.vcvars, fixture.cwd],
  { env: environment, cwd: fixture.cwd, encoding: 'utf8', shell: false, timeout: 30_000, windowsHide: true });
  assert.equal(grandchild.status, 0, 'session不能作为跨任意孙进程的缓存复用');
  assert.equal(initializations(fixture), 1, 'capture/compile及直接Node子进程不得再次初始化');
  const fresh = initializeSession({ ...fixture, env: environment });
  assert.equal(initializations(fixture), 2, '每个wave owner必须fresh，不借继承session');
  assert.notEqual(JSON.parse(fresh[sessionKey]).sessionId, JSON.parse(environment[sessionKey]).sessionId);
});

test('Native会话拒绝伪绑定、工具路径、关键环境和原字节漂移', { skip: process.platform !== 'win32' }, (t) => {
  const fixture = createSessionFixture(t);
  const environment = initializeSession(fixture);
  for (const changes of [
    { [sessionKey]: 'cache-ready' }, { [sessionKey]: '' }, { [sessionKey]: '{}' },
    { [sessionKey]: JSON.stringify({ ...JSON.parse(environment[sessionKey]), ownerPid: 0 }) },
    { VSCMD_ARG_TGT_ARCH: 'x86' }, { VSCMD_ARG_HOST_ARCH: 'x86' },
    { VCToolsVersion: '14.99.99999' }, { WindowsSDKVersion: 'other-sdk' },
    { WindowsSdkDir: fixture.cwd }, { UniversalCRTSdkDir: fixture.cwd }, { UCRTVersion: 'other-crt' },
    { INCLUDE: 'other-include' }, { LIB: 'other-lib' }, { LIBPATH: 'other-libpath' },
    { PATH: process.env.PATH }, { CL: '/DOTHER=1' },
  ]) {
    assert.throws(() => captureEnvironment({ ...fixture, env: { ...environment, ...changes } }), /Native.*会话/u);
  }
  assert.throws(() => captureEnvironment({ ...fixture, vcvars: fixture.vcvars.replace('vcvars64', 'other'), env: environment }), /Native.*会话/u);
  for (const path of [fixture.vcvars, fixture.compiler, fixture.linker]) {
    const original = readFileSync(path);
    writeFileSync(path, Buffer.concat([original, Buffer.from('\r\nrem drift\r\n')]));
    assert.throws(() => captureEnvironment({ ...fixture, env: environment }), /Native.*会话/u);
    writeFileSync(path, original);
  }
  const sentinel = 'SYNTHETIC_NATIVE_SESSION_SECRET_SENTINEL';
  assert.throws(() => nativeEnvironment.createNativeVcvarsSessionTransfer({
    environment: { ...environment, [sessionKey]: sentinel }, baseEnvironment: process.env,
  }), (error) => {
    assert.doesNotMatch(error.message, new RegExp(sentinel));
    return /Native.*会话/u.test(error.message);
  });
  assert.equal(initializations(fixture), 1, '失配必须拒绝，不能隐式重建绕过漂移');
});

function initializeSession(options) {
  assert.equal(typeof nativeEnvironment.initializeNativeVcvarsSession, 'function', 'Native owner必须提供显式本轮fresh会话入口');
  return nativeEnvironment.initializeNativeVcvarsSession(options);
}

function initializations(fixture) {
  return readFileSync(fixture.counter, 'utf8').trim().split(/\r?\n/u).length;
}

function createSessionFixture(t) {
  const cwd = createFixture(t, 'vcvars-session');
  const vsRoot = join(cwd, 'VS');
  const vcRoot = join(vsRoot, 'VC');
  const toolsetRoot = join(vcRoot, 'Tools', 'MSVC', '14.44.35207');
  const bin = join(toolsetRoot, 'bin', 'Hostx64', 'x64');
  const sdkRoot = join(cwd, 'SDK');
  const sdkVersion = '10.0.22000.0';
  const vcvars = join(vcRoot, 'Auxiliary', 'Build', 'vcvars64.cmd');
  const counter = join(cwd, 'initializations.txt');
  const include = [join(toolsetRoot, 'include'), join(sdkRoot, 'Include', sdkVersion, 'ucrt')];
  const lib = [join(toolsetRoot, 'lib', 'x64'), join(sdkRoot, 'Lib', sdkVersion, 'ucrt', 'x64')];
  for (const directory of [dirname(vcvars), bin, ...include, ...lib]) mkdirSync(directory, { recursive: true });
  const compiler = join(bin, 'cl.exe');
  const linker = join(bin, 'link.exe');
  writeFileSync(compiler, 'synthetic-cl-raw', 'ascii');
  writeFileSync(linker, 'synthetic-link-raw', 'ascii');
  const fields = { VSINSTALLDIR: vsRoot + '\\', VCINSTALLDIR: vcRoot + '\\', VCToolsInstallDir: toolsetRoot + '\\',
    VCToolsVersion: '14.44.35207', VSCMD_VER: '17.14.31', VSCMD_ARG_TGT_ARCH: 'x64', VSCMD_ARG_HOST_ARCH: 'x64',
    WindowsSdkDir: sdkRoot + '\\', WindowsSDKVersion: sdkVersion + '\\', UniversalCRTSdkDir: sdkRoot + '\\', UCRTVersion: sdkVersion,
    INCLUDE: include.join(';'), LIB: lib.join(';'), LIBPATH: lib[0] };
  writeFileSync(vcvars, ['@echo off', 'echo initialized>>"' + counter + '"',
    ...Object.entries(fields).map(([key, value]) => 'set "' + key + '=' + value + '"'),
    'set "PATH=' + bin + ';%PATH%"', 'exit /b 0', ''].join('\r\n'), 'ascii');
  return { vcvars, cwd, temporaryDirectory: cwd, counter, compiler, linker };
}


test('Native会话显式preload经stdin传递，真实启动base环境不被改写', { skip: process.platform !== 'win32' }, (t) => {
  const fixture = createSessionFixture(t);
  const baseEnvironment = { ...process.env, OFSL_PRELOAD_PARENT: '雪=左右' };
  const environment = initializeSession({ ...fixture, env: baseEnvironment });
  assert.equal(typeof nativeEnvironment.createNativeVcvarsSessionTransfer, 'function', 'owner须提供受控stdin会话传输');
  const transfer = nativeEnvironment.createNativeVcvarsSessionTransfer({ environment, baseEnvironment });
  const script = join(fixture.cwd, 'preload-child.mjs');
  const moduleUrl = new URL('../../scripts/native/run-with-vcvars.mjs', import.meta.url).href;
  writeFileSync(script, 'import {captureVcvarsEnvironment,runWithVcvars} from ' + JSON.stringify(moduleUrl) + ';\n'
    + 'const before=JSON.stringify(process.env);const e=captureVcvarsEnvironment({vcvars:process.argv[2],cwd:process.argv[3]});'
    + 'if(JSON.stringify(process.env)!==before||Object.hasOwn(process.env,"' + sessionKey + '")||e.OFSL_PRELOAD_PARENT!=="雪=左右")process.exit(7);'
    + 'const r=runWithVcvars({vcvars:process.argv[2],cwd:process.argv[3],commands:["echo PRELOAD_NATIVE_SESSION_REUSED"]});console.log(r.stdout);', 'utf8');
  const stage = { name: 'native-session-preload', command: process.execPath, cwd: repoRoot,
    args: ['--import', './scripts/native/run-with-vcvars.mjs', script, fixture.vcvars, fixture.cwd] };
  const capture = createCiIdentityCapture({ sourceRoot: repoRoot, profile: 'native-session-fixture', stages: [stage], environment: baseEnvironment });
  const expectedBinding = { sourceRoot: repoRoot, outputRoot: fixture.cwd, mode: 'development', candidateId: null };
  const recorder = createCiExecutionRecorder({ sourceRoot: repoRoot, profile: 'native-session-fixture', requiredStages: [stage.name],
    environment: baseEnvironment, ...capture, evidenceParent: join(fixture.cwd, 'ci-evidence'), executionBinding: expectedBinding, replayOutput: false });
  recorder.onStageStart(stage);
  const child = spawnSync(process.execPath, stage.args,
    { cwd: repoRoot, env: baseEnvironment, input: JSON.stringify(transfer), encoding: 'utf8', shell: false, timeout: 30_000, windowsHide: true });
  writeSync(recorder.stdio[1], child.stdout ?? '');
  writeSync(recorder.stdio[2], child.stderr ?? '');
  recorder.onStageEnd({ ...stage, status: child.status, elapsedMs: 0, timeoutMs: 30_000 });
  const recorded = recorder.finish({ ok: child.status === 0, elapsedMs: 0 });
  const reference = ciExecutionReference({ sourceRoot: repoRoot, evidencePath: recorded.evidencePath });
  const readback = (environment) => readCiExecutionCoverage({ sourceRoot: repoRoot, reference, requiredStages: [stage.name],
    currentStages: [{ ...stage, identity: createCiIdentityCapture({ sourceRoot: repoRoot, profile: 'native-session-fixture', stages: [stage],
      environment }).captureIdentity(stage) }], expectedBinding });
  const coverage = readback(baseEnvironment);
  assert.equal(coverage.executionComplete, true, '原executed reader必须严格读回真实同base环境');
  assert.equal(coverage.reuseMetadataComplete, false, '定向执行不得冒充生产工具元数据完整');
  assert.equal(coverage.partial, true);
  assert.throws(() => readback({ ...baseEnvironment, OFSL_PRELOAD_PARENT: 'changed-base' }), /environment/u,
    '非关键base环境也必须进入原完整identity摘要');
  console.log(JSON.stringify({ nativeSessionReader: 'executed-readback-passed', executionComplete: coverage.executionComplete,
    reuseMetadataComplete: coverage.reuseMetadataComplete, partial: coverage.partial }));
  assert.equal(child.status, 0, child.stderr);
  assert.match(child.stdout, /PRELOAD_NATIVE_SESSION_REUSED/u);
  assert.equal(initializations(fixture), 1, 'stdin派生会话不得二次初始化');
  for (const input of ['', '{}', 'not-json', 'x'.repeat(512 * 1024 + 1), JSON.stringify({ ...transfer, schemaVersion: 0 })]) {
    const bad = spawnSync(process.execPath, ['--import', './scripts/native/run-with-vcvars.mjs', script, fixture.vcvars, fixture.cwd],
      { cwd: repoRoot, env: baseEnvironment, input, encoding: 'utf8', shell: false, timeout: 30_000, windowsHide: true });
    assert.notEqual(bad.status, 0, '空缺或无效stdin包必须拒绝');
    assert.match(bad.stderr, /Native.*会话/u);
    assert.doesNotMatch(bad.stderr, /雪=左右/u, '拒绝日志不得输出环境原文');
  }
});
