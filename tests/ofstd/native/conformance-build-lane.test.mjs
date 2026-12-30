import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { closeSync, lstatSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';

import { loadModulesRegistry } from '../../../scripts/generator/load-sdk-targets.mjs';
import { compileTypeScriptSdkPackage, resolveSdkBuildModuleNames } from '../../../scripts/sdk/build-sdk.mjs';
import { runGenerator } from '../../../scripts/generator/generate-from-idl.mjs';
import { resolveOfslOutputLayout } from '../../../scripts/lib/ofsl-output-layout.mjs';
import { buildLane, repoRoot, runExecutionLane, runNodeCommand, runVectorLane } from './conformance-corpus.mjs';
import { cleanupRepoTempDir, mkRepoTempDir } from '../../framework/temp-root.mjs';
import { runNativeGate } from './check-native.mjs';
import { runExecutionBuildSteps } from '../../execution/checkRuntime.mjs';

const ofstdUnits = loadModulesRegistry().sdkCompositions.ofstd.contractUnits;
const expectedOfstdUnits = [
  'foundation', 'numeric', 'math', 'binary', 'memory_buffer', 'text_codec', 'collections', 'time', 'deterministic_random',
  'atomic', 'synchronization', 'execution', 'debug', 'text_utils',
];
const outputLayout = resolveOfslOutputLayout({
  sourceRoot: repoRoot,
  outputBaseRoot: resolve(repoRoot, 'temp'),
  mode: 'development',
});
const outputLayoutArgs = [
  '--output-root', outputLayout.paths.outputBaseRoot,
  '--mode', outputLayout.paths.mode,
  '--output-target', outputLayout.paths.outputTarget,
];

test('OFSTD 构建大输出完整落盘且保留 JSON 与运行时收据', (t) => {
  const fixture = mkRepoTempDir(repoRoot, ['tests', 'ofstd'], 'ofob');
  writeFileSync(resolve(fixture, 'README.md'), 'OFSTD 构建大输出回归夹具与子进程原始输出。\n');
  const logs = [];
  let passed = false;
  t.after(() => {
    if (passed) {
      for (const log of logs) cleanupRepoTempDir(repoRoot, log);
      cleanupRepoTempDir(repoRoot, fixture);
    }
    else t.diagnostic(`失败原件保留于 ${fixture}`);
  });
  const corpusUrl = new URL('./conformance-corpus.mjs', import.meta.url).href;
  const nativeGateUrl = new URL('./check-native.mjs', import.meta.url).href;
  const byteCount = 1_200_000;
  const producer = (exitCode) => `
    const { writeSync } = require('node:fs');
    for (const [fd, byte] of [[1, 'O'], [2, 'E']]) {
      const bytes = Buffer.concat([Buffer.alloc(${byteCount}, byte), Buffer.from('END-' + fd)]);
      for (let offset = 0; offset < bytes.length;) offset += writeSync(fd, bytes, offset, bytes.length - offset);
    }
    process.exitCode = ${exitCode};
  `;
  const expectedOut = Buffer.concat([Buffer.alloc(byteCount, 'O'), Buffer.from('END-1')]);
  const expectedErr = Buffer.concat([Buffer.alloc(byteCount, 'E'), Buffer.from('END-2')]);
  const runFixture = (name, source, expectedStdout = expectedOut, expectedStderr = expectedErr) => {
    const stdoutPath = resolve(fixture, `${name}.stdout`);
    const stderrPath = resolve(fixture, `${name}.stderr`);
    const stdoutFd = openSync(stdoutPath, 'wx');
    const stderrFd = openSync(stderrPath, 'wx');
    let result;
    try {
      result = spawnSync(process.execPath, ['--input-type=module', '-e', source], {
        cwd: repoRoot, shell: false, stdio: ['ignore', stdoutFd, stderrFd],
      });
    } finally {
      closeSync(stdoutFd);
      closeSync(stderrFd);
    }
    const stdout = readFileSync(stdoutPath, 'utf8');
    const stderr = readFileSync(stderrPath);
    assert.equal(result.error, undefined);
    assert.equal(result.status, 0, `${name} exit=${result.status}: ${stderr.toString('utf8').slice(-1000)}`);
    assert.ok(stderr.length < 8192, `${name} 父进程 stderr 不应聚合构建日志`);
    const diagnostic = stderr.toString('utf8').trim();
    const log = JSON.parse(diagnostic.slice(diagnostic.indexOf('{')));
    const logDir = dirname(log.stdout);
    assert.equal(dirname(log.stderr), logDir);
    assert.equal(dirname(logDir), resolve(repoRoot, 'temp', 'tests', 'ofstd'));
    logs.push(logDir);
    assert.equal(Buffer.compare(readFileSync(log.stdout), expectedStdout), 0, `${name} stdout 原始日志不完整`);
    assert.equal(Buffer.compare(readFileSync(log.stderr), expectedStderr), 0, `${name} stderr 原始日志不完整`);
    return { value: JSON.parse(stdout), log };
  };
  const { value: success } = runFixture('success', `
    import { buildLane, runNodeCommand } from ${JSON.stringify(corpusUrl)};
    import { runNativeGate } from ${JSON.stringify(nativeGateUrl)};
    const result = await runNativeGate({ build: true, runner: {
      buildLane(adapter, options) { return buildLane(adapter, { ...options,
        runCommand(args, commandOptions) { return runNodeCommand(['-e', ${JSON.stringify(producer(0))}], commandOptions); },
      }); },
      runFoundationLane() { return { vectors: 10 }; },
      runVectorLane() { return { counts: { total: 102, skipped: 0 } }; },
      runCollectionsLane() { return { checks: 18, suite: 'COLLECTIONS_TYPED_SDK' }; },
      runExecutionLane() { return 1; },
      assertActiveTargetBoundary() { return { active: ['cpp_sdk', 'ts'], frozen: [] }; },
    } });
    process.stdout.write(JSON.stringify(result));
  `);
  assert.deepEqual(success, {
    lane: 'native', foundation: { vectors: 10 }, vectors: { total: 102, skipped: 0 },
    collections: { checks: 18, suite: 'COLLECTIONS_TYPED_SDK' }, execution: 1,
    activeTargets: ['cpp_sdk', 'ts'], frozenTargetsNotStartedByDefault: [],
  });
  const { value: failure, log: failureLog } = runFixture('failure', `
    import { buildLane, runNodeCommand } from ${JSON.stringify(corpusUrl)};
    const calls = [];
    try {
      buildLane('wasm', { runCommand(args, options) {
        calls.push(args[0]);
        return runNodeCommand(['-e', ${JSON.stringify(producer(9))}], options);
      } });
      process.stdout.write(JSON.stringify({ calls, message: '未拒绝构建失败' }));
    } catch (error) {
      process.stdout.write(JSON.stringify({ calls, message: error.message }));
    }
  `);
  assert.deepEqual(failure.calls, ['scripts/wasm/build-module-wasm.mjs']);
  assert.match(failure.message, /wasm OFSTD composition build exit=9/u);
  assert.ok(failure.message.includes(failureLog.stdout));
  assert.ok(failure.message.includes(failureLog.stderr));
  const { value: timeout, log: timeoutLog } = runFixture('timeout', `
    import { buildLane, runNodeCommand } from ${JSON.stringify(corpusUrl)};
    try {
      buildLane('cpp', { deadline: Date.now() + 1000, runCommand(args, options) {
        return runNodeCommand(['-e', 'setTimeout(() => {}, 10000)'], options);
      } });
      process.stdout.write(JSON.stringify({ message: '未拒绝构建超时' }));
    } catch (error) {
      process.stdout.write(JSON.stringify({ message: error.message, cause: error.cause?.code }));
    }
  `, Buffer.alloc(0), Buffer.alloc(0));
  assert.match(timeout.message, /ETIMEDOUT/u);
  assert.equal(timeout.cause, 'ETIMEDOUT');
  assert.ok(timeout.message.includes(timeoutLog.stdout));
  assert.ok(timeout.message.includes(timeoutLog.stderr));
  const receipt = runNodeCommand(['-e', `
    process.stdout.write('COLLECTIONS_TYPED_SDK checks=18 failures=0\\n');
    process.stderr.write('COLLECTIONS_RUNTIME_MATRIX adapters=cpp failures=0\\n');
  `], { label: 'collections runtime' });
  assert.equal(receipt, 'COLLECTIONS_TYPED_SDK checks=18 failures=0\n\nCOLLECTIONS_RUNTIME_MATRIX adapters=cpp failures=0');
  passed = true;
});

test('Native 聚合门禁不会把前一模块耗时计入后一模块预算', async (t) => {
  let elapsed = 0;
  const initialNow = Date.now();
  t.mock.method(Date, 'now', () => initialNow + elapsed);
  const calls = [];
  const runner = createNativeRunner(calls);
  for (const name of ['buildLane', 'runFoundationLane', 'runVectorLane', 'runCollectionsLane', 'runExecutionLane']) {
    const run = runner[name];
    runner[name] = (...args) => {
      const options = args.at(-1);
      assert.equal(options.deadline, undefined, '聚合层不得传递累计截止');
      elapsed += 20 * 60 * 1000;
      return run(...args);
    };
  }
  await runNativeGate({ build: true, outputLayout, runner });
  assert.ok(elapsed > 30 * 60 * 1000);
  assert.equal(calls.at(-2)[0], 'runExecutionLane');
});

test('多模块 WASM 与 SDK producer 不继承 composition 累计预算', (t) => {
  let elapsed = 0;
  const initialNow = Date.now();
  t.mock.method(Date, 'now', () => initialNow + elapsed);
  const started = [];
  buildLane('wasm', { outputLayout, runCommand(args, options) {
    assert.equal(options.deadline, null);
    started.push(args[0]);
    elapsed += 20 * 60 * 1000;
    return '';
  } });
  assert.deepEqual(started, ['scripts/wasm/build-module-wasm.mjs', 'scripts/sdk/build-sdk.mjs']);
  assert.ok(elapsed > 30 * 60 * 1000);
});

test('OFSTD Execution 单轨：Native 门禁尾部不启动 WASM 编译且保留 C++ 运行', async () => {
  const calls = [];
  const commands = [];
  const builds = [];
  const runner = createNativeRunner(calls);
  runner.runExecutionLane = (options) => runExecutionLane({ ...options,
    runCommand(args) {
      commands.push(args);
      const adapter = args.find((arg) => arg.startsWith('--adapter='));
      const adapters = adapter ? adapter.slice('--adapter='.length).split(',') : ['cpp', 'wasm'];
      assert.equal(adapters.includes('cpp'), true, 'Native Execution 必须仍运行 C++');
      runExecutionBuildSteps({ runNative: adapters.includes('cpp'), runWasm: adapters.includes('wasm'),
        skipBuild: args.includes('--skip-build'), skipNativeBuild: args.includes('--skip-native-build'),
        skipWasmBuild: args.includes('--skip-wasm-build'), outputLayout,
        checkWasmFreshness() {}, runCommand(buildArgs) { builds.push(buildArgs); } });
      return 'EXECUTION_ACTIVE_SDK runtime=passed';
    },
  });
  await runNativeGate({ build: true, outputLayout, runner });
  assert.equal(commands.length, 1);
  assert.ok(commands[0].includes('--adapter=cpp'), 'Native 门禁必须把单 adapter 传到真实 Execution 入口');
  assert.ok(commands[0].includes('--skip-native-build'), '继续复用本轮 composition Native 构建');
  assert.deepEqual(builds.map((args) => args[0]), ['scripts/sdk/build-sdk.mjs']);
});

test('OFSTD Execution 单轨：独立与 Parity CLI 默认双轨，单 adapter 不丢布局和 deadline', async () => {
  for (const adapters of [undefined, ['cpp'], ['wasm']]) {
    const calls = [];
    await runExecutionLane({ build: true, outputLayout, deadline: 123456,
      ...(adapters ? { adapters } : {}), runCommand(args, options) {
        calls.push({ args, options });
        return 'EXECUTION_ACTIVE_SDK runtime=passed';
      } });
    assert.deepEqual(calls, [{ args: ['tests/execution/checkRuntime.mjs', '--skip-build',
      `--adapter=${(adapters ?? ['cpp', 'wasm']).join(',')}`, ...outputLayoutArgs],
    options: { deadline: 123456, label: 'execution active runtime' } }]);
  }
});

test('build:sdk --module ofstd 解析为 registry 声明的 contract units', () => {
  assert.deepEqual(ofstdUnits, expectedOfstdUnits);
  assert.deepEqual(resolveSdkBuildModuleNames(['--module', 'ofstd']), expectedOfstdUnits);
});

test('WASM OFSTD lane 先构建 WASM，再编译 registry composition 的 TS SDK', () => {
  const deadline = 1;
  const calls = [];

  assert.doesNotThrow(() => buildLane('wasm', {
    deadline,
    outputLayout,
    runCommand(args, options) {
      calls.push({ args, options });
      return '';
    },
  }));

  assert.deepEqual(calls.map(({ args }) => args), [
    ['scripts/wasm/build-module-wasm.mjs', '--modules', ofstdUnits.join(','), ...outputLayoutArgs],
    ['scripts/sdk/build-sdk.mjs', '--module', 'ofstd', ...outputLayoutArgs],
  ]);
  assert.deepEqual(calls.map(({ options }) => options.deadline), [deadline, deadline]);
  assert.deepEqual(calls.map(({ options }) => options.logBuild), [true, true]);
});

test('WASM 构建失败时不启动 TypeScript SDK 编译', () => {
  const calls = [];

  assert.throws(() => buildLane('wasm', {
    deadline: 1,
    outputLayout,
    runCommand(args) {
      calls.push(args);
      throw new Error('WASM 构建 RED');
    },
  }), /WASM 构建 RED/u);

  assert.deepEqual(calls, [
    ['scripts/wasm/build-module-wasm.mjs', '--modules', ofstdUnits.join(','), ...outputLayoutArgs],
  ]);
});

test('TypeScript SDK 编译失败时传播错误并停止 lane', () => {
  const calls = [];

  assert.throws(() => buildLane('wasm', {
    deadline: 1,
    outputLayout,
    runCommand(args) {
      calls.push(args);
      if (args[0] === 'scripts/sdk/build-sdk.mjs') throw new Error('TypeScript SDK 编译 RED');
      return '';
    },
  }), /TypeScript SDK 编译 RED/u);

  assert.deepEqual(calls, [
    ['scripts/wasm/build-module-wasm.mjs', '--modules', ofstdUnits.join(','), ...outputLayoutArgs],
    ['scripts/sdk/build-sdk.mjs', '--module', 'ofstd', ...outputLayoutArgs],
  ]);
});

test('Native OFSTD lane 不启动 TypeScript SDK 编译', () => {
  const deadline = 1;
  const calls = [];

  assert.doesNotThrow(() => buildLane('cpp', {
    deadline,
    outputLayout,
    runCommand(args, options) {
      calls.push({ args, options });
      return '';
    },
  }));

  assert.deepEqual(calls, [{
    args: ['scripts/native/build-module-native.mjs', '--modules', ofstdUnits.join(','), ...outputLayoutArgs],
    options: { deadline, label: 'cpp OFSTD composition build', logBuild: true },
  }]);
});

test('单次 WASM vector lane 传递同一编译闭包并独立编译两个真实 unit，后续 lane 重新创建', async (t) => {
  const taskRoot = resolve(repoRoot, 'temp/p49-development-20261023/resumed-sdk-batch-r65');
  mkdirSync(taskRoot, { recursive: true });
  const fixture = mkdtempSync(resolve(taskRoot, 'lane-compiler-'));
  writeFileSync(resolve(fixture, 'README.md'), '仅验证 lane 编译传递、两个真实 unit 的独立产物与字节；不执行 WASM 行为向量。\n');
  t.after(() => cleanupRepoTempDir(repoRoot, fixture));
  const modules = ['numeric', 'math'];
  const fixtureLayout = resolveOfslOutputLayout({ sourceRoot: repoRoot, outputBaseRoot: fixture });
  const generatedRoot = fixtureLayout.paths.generated;
  const generation = runGenerator({ moduleNames: modules, outputRoot: fixture, generatedRoot });
  assert.deepEqual(generation.failures, []);
  const baselineStarted = performance.now();
  const baseline = modules.map((moduleName) => {
    const outputRoot = resolve(fixture, 'baseline', moduleName);
    compileTypeScriptSdkPackage({ sourceRoot: resolve(generatedRoot, 'ts', moduleName), outputRoot, root: repoRoot, generatedRoot });
    return snapshotCompiledSdk(outputRoot);
  });
  t.diagnostic(`两 unit 无 batch 编译耗时=${Math.round(performance.now() - baselineStarted)}ms，仅供定位`);
  const stop = new Error('编译传递专项到此结束，不执行向量');
  let firstCompiler;
  const deliveries = [];
  await assert.rejects(runVectorLane('wasm', {
    outputLayout: fixtureLayout,
    adapterLoaders: { wasm: async () => ({
      async createAdapter(ctx) {
        firstCompiler = ctx.compileTypeScriptSdkPackage;
        assert.equal(typeof firstCompiler, 'function', 'WASM lane 必须向 context 传递本次编译闭包');
        const batchStarted = performance.now();
        for (const [index, moduleName] of modules.entries()) {
          const outputRoot = resolve(fixture, 'batch', moduleName);
          const delivery = firstCompiler({ sourceRoot: resolve(generatedRoot, 'ts', moduleName), outputRoot, root: repoRoot });
          assert.deepEqual(snapshotCompiledSdk(outputRoot), baseline[index]);
          assert.ok(delivery.artifactPlan.ownerParts.length > 0);
          assert.equal(delivery.artifactPlan.unit, moduleName);
          deliveries.push(delivery);
        }
        t.diagnostic(`两 unit 同 lane batch 编译耗时=${Math.round(performance.now() - batchStarted)}ms，仅供定位`);
        throw stop;
      },
    }) },
  }), (error) => error === stop);
  assert.equal(deliveries.length, modules.length);
  assert.notEqual(deliveries[0].outputRoot, deliveries[1].outputRoot);
  assert.notEqual(deliveries[0].artifactPlan, deliveries[1].artifactPlan);
  await assert.rejects(runVectorLane('wasm', {
    adapterLoaders: { wasm: async () => ({ createAdapter(ctx) {
      assert.equal(typeof ctx.compileTypeScriptSdkPackage, 'function');
      assert.notEqual(ctx.compileTypeScriptSdkPackage, firstCompiler, '编译闭包不得跨 lane 复用');
      throw stop;
    } }) },
  }), (error) => error === stop);
});

test('Native vector lane 不创建或传递 TypeScript 编译闭包', async () => {
  const stop = new Error('Native context 核对结束');
  await assert.rejects(runVectorLane('cpp', {
    adapterLoaders: { cpp: async () => ({ createAdapter(ctx) {
      assert.equal(ctx.compileTypeScriptSdkPackage, undefined);
      throw stop;
    } }) },
  }), (error) => error === stop);
});

function snapshotCompiledSdk(directory) {
  const files = new Map();
  const visit = (current) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      if (entry.name === 'node_modules') continue;
      const path = resolve(current, entry.name);
      assert.equal(lstatSync(path).isSymbolicLink(), false, `编译产物不得是链接：${path}`);
      if (entry.isDirectory()) visit(path);
      else if (/\.(?:js|d\.ts)$/u.test(entry.name)) {
        const content = readFileSync(path);
        assert.equal(content.toString('utf8').replaceAll('\\', '/').toLowerCase()
          .includes(repoRoot.replaceAll('\\', '/').toLowerCase()), false, `编译产物泄漏 checkout：${path}`);
        files.set(relative(directory, path), content);
      }
    }
  };
  visit(directory);
  assert.ok(files.size > 0);
  return files;
}

test('Native composition 成功后完整运行各阶段且仅复用已完成的 Native 构建', async () => {
  const calls = [];
  const result = await runNativeGate({ build: true, outputLayout, runner: createNativeRunner(calls) });

  assert.deepEqual(calls, [
    ['buildLane', 'cpp', { outputLayout }],
    ['runFoundationLane', 'cpp', { outputLayout }],
    ['runVectorLane', 'cpp', { outputLayout }],
    ['runCollectionsLane', 'cpp', { build: false, outputLayout }],
    ['runExecutionLane', { adapters: ['cpp'], outputLayout, skipNativeBuild: true }],
    ['assertActiveTargetBoundary'],
  ]);
  assert.deepEqual(result, {
    lane: 'native',
    foundation: { vectors: 10 },
    vectors: { total: 102, skipped: 0 },
    collections: { checks: 18, suite: 'COLLECTIONS_TYPED_SDK' },
    execution: 1,
    activeTargets: ['cpp_sdk', 'ts'],
    frozenTargetsNotStartedByDefault: [],
  });
});

test('Native composition 构建失败时原错误传播且不进入运行或复用阶段', async () => {
  const calls = [];
  const failure = new Error('Native composition 构建失败');
  await assert.rejects(
    runNativeGate({ build: true, outputLayout, runner: createNativeRunner(calls, failure) }),
    (error) => error === failure,
  );
  assert.deepEqual(calls, [['buildLane', 'cpp', { outputLayout }]]);
});

test('Native 门禁未请求 build 时拒绝旧产物且不调用任何阶段', async () => {
  const calls = [];
  await assert.rejects(
    runNativeGate({ outputLayout, runner: createNativeRunner(calls) }),
    /Native OFSTD 门禁必须传入 --build/u,
  );
  assert.deepEqual(calls, []);
});

function createNativeRunner(calls, buildFailure) {
  return {
    buildLane(adapter, options) {
      calls.push(['buildLane', adapter, options]);
      if (buildFailure) throw buildFailure;
    },
    runFoundationLane(adapter, options) {
      calls.push(['runFoundationLane', adapter, options]);
      return { vectors: 10 };
    },
    async runVectorLane(adapter, options) {
      calls.push(['runVectorLane', adapter, options]);
      return { counts: { total: 102, skipped: 0 } };
    },
    async runCollectionsLane(adapter, options) {
      await Promise.resolve();
      calls.push(['runCollectionsLane', adapter, options]);
      return { checks: 18, suite: 'COLLECTIONS_TYPED_SDK' };
    },
    async runExecutionLane(options) {
      await Promise.resolve();
      calls.push(['runExecutionLane', options]);
      return 1;
    },
    assertActiveTargetBoundary() {
      calls.push(['assertActiveTargetBoundary']);
      return { active: ['cpp_sdk', 'ts'], frozen: [] };
    },
  };
}
