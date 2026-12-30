import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { resolveOfslOutputLayout } from '../../scripts/lib/ofsl-output-layout.mjs';
import { loadOfslPackagePlan } from '../../scripts/lib/ofsl-package-plan-loader.mjs';
import * as nativeRunnerSupport from './nativeRunnerSupport.mjs';
import {
  NativeCommandError,
  parseNativeRunnerArgs,
  runNativeCommand,
  runNativePlan,
} from './nativeRunnerSupport.mjs';

function runLinuxCryptoFixture(missingArtifact = null) {
  const runner = resolve(dirname(fileURLToPath(import.meta.url)), 'check-crypto-native.mjs');
  const preload = `
    import fs from 'node:fs';
    import childProcess from 'node:child_process';
    import { syncBuiltinESMExports } from 'node:module';
    if (process.argv[1]?.endsWith('check-crypto-native.mjs')) {
      Object.defineProperty(process, 'platform', { value: 'linux' });
      process.argv.push('--run-only');
      const names = new Set([
        'crypto_primitives_baseline_test', 'ofsl_crypto_primitives_demo', 'crypto_stream_resource_test',
        'libofsl_crypto_primitives.so', 'libofsl_crypto_primitives_cpp_sdk_static.a',
        'libofsl_crypto_symmetric.so', 'libofsl_crypto_symmetric_cpp_sdk_static.a',
        'libofsl_crypto_asymmetric.so', 'libofsl_crypto_asymmetric_cpp_sdk_static.a',
        'libofsl_crypto_stream.so', 'libofsl_crypto_stream_cpp_sdk_static.a',
      ]);
      const filename = (path) => String(path).replaceAll('\\\\', '/').split('/').at(-1);
      const originalReadFileSync = fs.readFileSync;
      fs.readFileSync = (path, ...rest) => {
        const content = originalReadFileSync(path, ...rest);
        const text = typeof content === 'string' ? content : (Buffer.isBuffer(content) ? content.toString('utf8') : null);
        if (text && text.includes('"openfsn.ofsl"') && text.includes('"libraryGroups"')) {
          const parsed = JSON.parse(text);
          if (parsed?.extensions?.['openfsn.ofsl']?.options?.native) {
            parsed.extensions['openfsn.ofsl'].options.native.libraryGroups = [];
          }
          const updated = JSON.stringify(parsed);
          return typeof content === 'string' ? updated : Buffer.from(updated, 'utf8');
        }
        return content;
      };
      const originalExists = fs.existsSync;
      fs.existsSync = (path) => {
        const name = filename(path);
        if (name === 'libofsl_crypto_primitives_static.a') return false;
        if (names.has(name)) return name !== ${JSON.stringify(missingArtifact)};
        return originalExists(path);
      };
      childProcess.spawnSync = (command) => {
        const name = filename(command);
        if (['crypto_primitives_baseline_test', 'ofsl_crypto_primitives_demo', 'crypto_stream_resource_test'].includes(name)) {
          process.stdout.write('FIXTURE_RUN=' + name + '\\n');
          return { status: 0, stdout: 'CRYPTO_CORE_BASELINE=passed\\nCRYPTO_V2_SDK_PENDING_COMPILE=passed\\nCORE_BASELINE=passed\\nV2_SDK_PENDING_COMPILE=passed\\nHASH_STREAM_SDK=passed\\n', stderr: '' };
        }
        throw new Error('夹具拒绝意外子进程：' + command);
      };
      syncBuiltinESMExports();
    }
  `;
  const preloadUrl = `data:text/javascript;base64,${Buffer.from(preload).toString('base64')}`;
  const environment = { ...process.env };
  delete environment.NODE_TEST_CONTEXT;
  return spawnSync(process.execPath, [
    '--import', preloadUrl, '--test', '--test-name-pattern=crypto active C\\+\\+ Native 产物可构建并执行', runner,
  ], { encoding: 'utf8', env: environment });
}

test('Linux shared Crypto 只要求声明的产物，缺库时在执行前失败', () => {
  const available = runLinuxCryptoFixture();
  const output = `${available.stdout}\n${available.stderr}`;
  assert.equal(available.status, 0, output);
  assert.deepEqual([...output.matchAll(/FIXTURE_RUN=([^\s]+)/gu)].map((match) => match[1]),
    ['crypto_primitives_baseline_test', 'ofsl_crypto_primitives_demo', 'crypto_stream_resource_test'], output);
  for (const missing of ['libofsl_crypto_primitives.so', 'libofsl_crypto_primitives_cpp_sdk_static.a', 'libofsl_crypto_stream.so']) {
    const result = runLinuxCryptoFixture(missing);
    const diagnostic = `${result.stdout}\n${result.stderr}`;
    assert.notEqual(result.status, 0, diagnostic);
    assert.ok(diagnostic.includes(missing), diagnostic);
    assert.doesNotMatch(diagnostic, /FIXTURE_RUN=/u);
  }
});

test('显式 static 和 both Crypto 清单保留 Core 及真实静态依赖', () => {
  const sourceRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
  const layout = resolveOfslOutputLayout({ sourceRoot });
  const nativeRoot = resolve(layout.paths.libraries, 'native');
  const makeClosure = (unit) => ({
    format: 'ofsl.native-static-link.v1', library: unit, units: [unit],
    archives: [{ target: 'ofsl_runtime', path: 'dependencies/ofsl_runtime/libofsl_runtime.a' },
      { target: 'ofsl_botan', path: 'dependencies/ofsl_botan/botan.lib' }],
    systemLibraries: [],
  });
  for (const linkage of ['static', 'both']) {
    const config = structuredClone(layout.config);
    config.extensions['openfsn.ofsl'].options.native = { defaultLinkage: linkage };
    const packagePlan = loadOfslPackagePlan({ rootDir: sourceRoot, config });
    const artifacts = nativeRunnerSupport.resolveCryptoNativeArtifacts({
      layout, packagePlan, platform: 'linux', arch: 'x64', staticLinkClosure: makeClosure,
    });
    const required = [
      resolve(nativeRoot, 'crypto_primitives/libofsl_crypto_primitives_static.a'),
      resolve(nativeRoot, 'crypto_primitives/ofsl_crypto_primitives_static.link.json'),
      resolve(nativeRoot, 'dependencies/ofsl_runtime/libofsl_runtime.a'),
      resolve(nativeRoot, 'dependencies/ofsl_botan/botan.lib'),
      resolve(nativeRoot, 'crypto_primitives/libofsl_crypto_primitives_cpp_sdk_static.a'),
      resolve(nativeRoot, 'crypto_stream/libofsl_crypto_stream_static.a'),
    ];
    if (linkage === 'both') required.push(resolve(nativeRoot, 'crypto_primitives/libofsl_crypto_primitives.so'));
    else assert.equal(artifacts.includes(resolve(nativeRoot, 'crypto_primitives/libofsl_crypto_primitives.so')), false);
    assert.deepEqual(artifacts.slice(0, 2), [
      resolve(nativeRoot, 'crypto_primitives/crypto_primitives_baseline_test'),
      resolve(nativeRoot, 'crypto_primitives/ofsl_crypto_primitives_demo'),
    ]);
    for (const missing of required) {
      assert.ok(artifacts.includes(missing), `缺少声明产物：${missing}`);
      let processCalls = 0;
      assert.throws(() => runNativePlan({
        flags: { runOnly: true }, artifacts, exists: (path) => path !== missing,
        runProcess() { processCalls += 1; },
      }), /缺少 active Native 产物/u);
      assert.equal(processCalls, 0, `缺少 ${missing} 时不得启动子进程`);
    }
  }
});

test('Native runner 构建后才读取清单，并先检查再执行', () => {
  const events = [];
  const result = runNativePlan({
    flags: { runOnly: false, force: true },
    build(force) { events.push(`build:${force}`); },
    artifacts() { events.push('artifacts'); return ['baseline', 'demo', 'shared']; },
    resourceArtifact: 'resource',
    exists(path) { events.push(`check:${path}`); return true; },
    runProcess(command, _args, phase) { events.push(`run:${command}:${phase}`); return command; },
  });
  assert.deepEqual(events, [
    'build:true', 'artifacts', 'check:baseline', 'check:demo', 'check:shared', 'check:resource',
    'run:baseline:baseline', 'run:demo:demo', 'run:resource:baseline',
  ]);
  assert.deepEqual(result, { baseline: 'baseline', demo: 'demo', resource: 'resource' });
});

test('Native runner 参数解析会实际控制 force 与 run-only', () => {
  assert.deepEqual(parseNativeRunnerArgs(['--force', '--run-only']), { force: true, runOnly: true });
  assert.deepEqual(parseNativeRunnerArgs([]), { force: false, runOnly: false });
  assert.throws(() => parseNativeRunnerArgs(['--unknown']), /不支持的 Native 测试参数/u);

  let forceBuild;
  runNativePlan({
    flags: parseNativeRunnerArgs(['--force']),
    build(force) { forceBuild = force; },
    artifacts: ['baseline.exe', 'demo.exe'],
    exists: () => true,
    runProcess: () => '',
  });
  assert.equal(forceBuild, true);
});

test('--run-only 不构建，仍运行既有 Native 产物', () => {
  let buildCalls = 0;
  const processCalls = [];
  const result = runNativePlan({
    flags: parseNativeRunnerArgs(['--run-only']),
    build() { buildCalls += 1; },
    artifacts: ['baseline.exe', 'demo.exe'],
    exists: () => true,
    runProcess(command, args, phase) {
      processCalls.push({ command, args, phase });
      return phase;
    },
  });

  assert.equal(buildCalls, 0);
  assert.deepEqual(processCalls, [
    { command: 'baseline.exe', args: [], phase: 'baseline' },
    { command: 'demo.exe', args: ['--ci'], phase: 'demo' },
  ]);
  assert.deepEqual(result, { baseline: 'baseline', demo: 'demo' });
});

test('缺少 Native exe 时在启动任何子进程前快速失败', () => {
  let processCalls = 0;
  assert.throws(() => runNativePlan({
    flags: parseNativeRunnerArgs(['--run-only']),
    build() { assert.fail('run-only 不得构建'); },
    artifacts: ['missing.exe', 'demo.exe'],
    exists: (path) => path !== 'missing.exe',
    runProcess() { processCalls += 1; },
  }), /缺少 active Native 产物：missing\.exe/u);
  assert.equal(processCalls, 0);
});

test('Native 原计划执行显式要求的 resource SDK 产物并传播实际失败', () => {
  const calls = [];
  const options = {
    flags: parseNativeRunnerArgs(['--run-only']),
    build() { assert.fail('run-only 不得构建'); },
    artifacts: ['baseline.exe', 'demo.exe'],
    resourceArtifact: 'crypto_resource_test.exe',
    exists: () => true,
    runProcess(command, args, phase) { calls.push({ command, args, phase }); return command; },
  };
  assert.deepEqual(runNativePlan(options), { baseline: 'baseline.exe', demo: 'demo.exe', resource: 'crypto_resource_test.exe' });
  assert.deepEqual(calls, [
    { command: 'baseline.exe', args: [], phase: 'baseline' },
    { command: 'demo.exe', args: ['--ci'], phase: 'demo' },
    { command: 'crypto_resource_test.exe', args: [], phase: 'baseline' },
  ]);
  let processes = 0;
  assert.throws(() => runNativePlan({ ...options,
    exists: (path) => path !== options.resourceArtifact,
    runProcess() { processes += 1; },
  }), /缺少 active Native 产物：crypto_resource_test\.exe/u);
  assert.equal(processes, 0, '缺少resource产物必须在baseline启动前失败');
  const resourceFailure = new Error('resource真实执行失败');
  assert.throws(() => runNativePlan({ ...options, runProcess(command) {
    if (command === options.resourceArtifact) throw resourceFailure;
    return command;
  } }), (error) => error === resourceFailure);
});

test('子进程超时会被识别并输出结构化且有界诊断', () => {
  let spawnOptions;
  const longOutput = 'x'.repeat(5000);
  assert.throws(() => runNativeCommand('fake.exe', ['--ci'], 'demo', {
    cwd: 'fixture',
    timeoutMs: 25,
    spawn(_command, _args, options) {
      spawnOptions = options;
      return {
        status: null,
        signal: 'SIGTERM',
        error: Object.assign(new Error('Native command timed out'), { code: 'ETIMEDOUT' }),
        stdout: longOutput,
        stderr: 'timeout stderr',
      };
    },
  }), (error) => {
    assert.ok(error instanceof NativeCommandError);
    assert.equal(error.diagnostic.phase, 'demo');
    assert.equal(error.diagnostic.command, 'fake.exe');
    assert.deepEqual(error.diagnostic.args, ['--ci']);
    assert.equal(error.diagnostic.exitCode, null);
    assert.equal(error.diagnostic.signal, 'SIGTERM');
    assert.equal(error.diagnostic.timeout, true);
    assert.equal(error.diagnostic.timeoutMs, 25);
    assert.equal(error.diagnostic.stdout.length < longOutput.length, true);
    assert.equal(error.diagnostic.stderr, 'timeout stderr');
    assert.equal(error.diagnostic.error.code, 'ETIMEDOUT');
    assert.match(error.message, /"timeout":true/u);
    return true;
  });
  assert.equal(spawnOptions.timeout, 25);
  assert.equal(spawnOptions.killSignal, 'SIGTERM');
  assert.equal(spawnOptions.shell, false);
});
