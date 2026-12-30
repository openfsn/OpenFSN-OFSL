import assert from 'node:assert/strict';
import test, { mock } from 'node:test';
import { dirname, resolve } from 'node:path';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { createOfslOutputLayoutEnvironment, resolveOfslOutputLayout } from '../../../scripts/lib/ofsl-output-layout.mjs';
import { runExecutionLane, repoRoot } from '../native/conformance-corpus.mjs';
import { runWasmGate } from './check-wasm.mjs';
import { runExecutionBuildSteps } from '../../execution/checkRuntime.mjs';
import { runParity } from './check-parity.mjs';
import { collectModulePackDescriptors } from '../../../scripts/sdk/sdk-packages.mjs';
import { resolveModuleBinaryUnit } from '../../../scripts/generator/load-sdk-targets.mjs';
import { ofstdReleaseUnits } from '../../../scripts/release/module-profiles.mjs';
import { cleanupRepoTempDir, mkRepoTempDir } from '../../framework/temp-root.mjs';

const outputLayout = resolveOfslOutputLayout({
  sourceRoot: repoRoot,
  outputBaseRoot: resolve(repoRoot, 'temp'),
  mode: 'development',
});
const outputLayoutArgs = ['--output-root', outputLayout.paths.outputBaseRoot, '--mode', 'development',
  '--output-target', outputLayout.paths.outputTarget];

test('WASM 聚合门禁在累计超过旧截止后仍启动后一模块', async (t) => {
  let elapsed = 0;
  const initialNow = Date.now();
  t.mock.method(Date, 'now', () => initialNow + elapsed);
  const calls = [];
  const runner = createRunner(calls);
  for (const name of ['buildLane', 'runFoundationLane', 'runVectorLane', 'runCollectionsLane', 'runExecutionLane']) {
    const run = runner[name];
    runner[name] = (...args) => {
      assert.equal(args.at(-1).deadline, undefined, '聚合层不得传递累计截止');
      elapsed += 20 * 60 * 1000;
      return run(...args);
    };
  }
  await runWasmGate({ build: true, outputLayout, runner });
  assert.ok(elapsed > 30 * 60 * 1000);
  assert.ok(calls.some(([name]) => name === 'runExecutionLane'));
});

test('OFSTD release 真实 main 仅在验证复用后向 Parity 透传，guard 失败零 child 且不重试', () => {
  const fixture = createParityFixture();
  const { layout, owner } = fixture;
  const entry = resolve(repoRoot, 'tests/ofstd/release/check-wasm-artifacts.mjs');
  const harness = `
    import { mock } from 'node:test';
    import * as child from 'node:child_process';
    const utilsUrl = ${JSON.stringify(pathToFileURL(resolve(repoRoot, 'scripts/release/lib/release-utils.mjs')).href)};
    const utils = await import(utilsUrl);
    mock.module('node:child_process', { namedExports: { ...child, spawnSync(_command, args) {
      console.log('CHILD ' + JSON.stringify(args));
      return { status: args[0].endsWith('check-parity.mjs') ? 1 : 0, stdout: '{}', stderr: '受控 Parity 停止' };
    } } });
    mock.module(utilsUrl, { namedExports: { ...utils, gitWorktreeStatus: () => '', gitCommit: () => 'a'.repeat(40),
      writeCanonicalJson: () => '受控 receipt，不写盘' } });
    process.argv = [process.execPath, ${JSON.stringify(entry)}, '--version=2.0.0', '--module=ofstd',
      ...(process.env.PARITY_TEST_REUSE === 'true' ? ['--reuse-validated-build'] : [])];
    await import(${JSON.stringify(pathToFileURL(entry).href)});
  `;
  const run = (reuse, profile = 'ofstd') => {
    const result = spawnSync(process.execPath, ['--experimental-test-module-mocks', '--input-type=module', '-e', harness], {
      cwd: repoRoot, encoding: 'utf8', shell: false, timeout: 30_000,
      env: { ...createOfslOutputLayoutEnvironment(layout), OPENFSN_VALIDATED_BUILD_PROFILES: profile,
        PARITY_TEST_REUSE: String(reuse) },
    });
    assert.equal(result.error, undefined);
    assert.equal(result.status, 1, `${result.stdout}\n${result.stderr}`);
    return { output: `${result.stdout}\n${result.stderr}`, calls: result.stdout.split('\n')
      .filter((line) => line.startsWith('CHILD ')).map((line) => JSON.parse(line.slice(6))) };
  };
  try {
    const reused = run(true);
    assert.deepEqual(reused.calls, [
      ['tests/ofstd/wasm/check-wasm.mjs'], ['tests/ofstd/wasm/check-parity.mjs', '--reuse-validated-build'],
    ]);
    const independent = run(false);
    assert.equal(independent.calls.filter(([script]) => script === 'scripts/wasm/build-module-wasm.mjs').length, ofstdReleaseUnits().length);
    assert.deepEqual(independent.calls.at(-1), ['tests/ofstd/wasm/check-parity.mjs']);
    const missingProfile = run(true, '');
    assert.deepEqual(missingProfile.calls, []);
    assert.match(missingProfile.output, /同一 build:all DAG/);
    rmSync(owner);
    const missingOwner = run(true);
    assert.deepEqual(missingOwner.calls, []);
    assert.ok(missingOwner.output.includes(owner.replaceAll('\\', '\\\\')));
    assert.match(missingOwner.output, /完整 TypeScript SDK 编译产物/);
  } finally { cleanupRepoTempDir(repoRoot, fixture.root); }
});

test('Parity 显式复用保留 Memory owner，真实 Execution 调度跳过构建并继续双轨与 freshness', async () => {
  const fixture = createParityFixture();
  const previousProfile = process.env.OPENFSN_VALIDATED_BUILD_PROFILES;
  try {
    for (const mode of ['reuse', 'independent', 'build']) {
      const calls = [];
      const builds = [];
      const freshness = [];
      const runtimeAdapters = [];
      writeFileSync(fixture.owner, 'Memory owner 不得删除\n');
      process.env.OPENFSN_VALIDATED_BUILD_PROFILES = mode === 'reuse' ? 'ofstd' : '';
      const runner = createParityRunner(calls);
      runner.runExecutionLane = (options) => runExecutionLane({ ...options, runCommand(args) {
        assert.deepEqual(args, ['tests/execution/checkRuntime.mjs', ...(mode === 'independent' ? [] : ['--skip-build']),
          '--adapter=cpp,wasm', '--output-root', fixture.layout.paths.outputBaseRoot,
          '--mode', fixture.layout.paths.mode, '--output-target', fixture.layout.paths.outputTarget]);
        const adapters = args.find((arg) => arg.startsWith('--adapter=')).slice('--adapter='.length).split(',');
        runExecutionBuildSteps({ runNative: adapters.includes('cpp'), runWasm: adapters.includes('wasm'),
          skipBuild: args.includes('--skip-build'), outputLayout: options.outputLayout,
          checkWasmFreshness(unit) { freshness.push(unit); }, runCommand(buildArgs) {
            builds.push(buildArgs);
            if (buildArgs[0] === 'scripts/native/build-module-native.mjs') rmSync(fixture.owner);
          } });
        runtimeAdapters.push(...adapters);
        return 'EXECUTION_ACTIVE_SDK runtime=passed';
      } });
      const result = await runParity({ build: mode === 'build', reuseValidatedBuild: mode === 'reuse',
        outputLayout: fixture.layout, runner });
      assert.deepEqual(runtimeAdapters, ['cpp', 'wasm'], '复用不得跳过任何 Execution runtime adapter');
      assert.deepEqual(freshness, ['execution'], '复用仍必须检查 WASM freshness');
      assert.equal(builds.length, mode === 'independent' ? 3 : 0);
      assert.equal(existsSync(fixture.owner), mode !== 'independent', '重复 Native 构建会删除 Memory owner');
      if (mode !== 'independent') assert.equal(readFileSync(fixture.owner, 'utf8'), 'Memory owner 不得删除\n');
      assert.deepEqual(calls.filter(([name]) => name === 'buildLane').map(([, adapter]) => adapter),
        mode === 'build' ? ['cpp', 'wasm'] : []);
      assert.equal(calls.filter(([name]) => name === 'runFoundationLane').length, 2);
      assert.equal(calls.filter(([name]) => name === 'runVectorLane').length, 2);
      assert.equal(calls.filter(([name]) => name === 'runCollectionsLane').length, 2);
      assert.equal(calls.filter(([name]) => name === 'assertWasmFoundationMemoryIsolation').length, 1);
      assert.equal(result.vectors.compared, 402);
      assert.equal(result.vectors.errorParity, 85);
      assert.equal(result.execution, 1);
    }
  } finally {
    if (previousProfile === undefined) delete process.env.OPENFSN_VALIDATED_BUILD_PROFILES;
    else process.env.OPENFSN_VALIDATED_BUILD_PROFILES = previousProfile;
    cleanupRepoTempDir(repoRoot, fixture.root);
  }
});

test('Parity 复用真实 guard 拒绝缺同 DAG profile、布局错配和缺 Memory owner，零后续 lane', async () => {
  const fixture = createParityFixture();
  const previousProfile = process.env.OPENFSN_VALIDATED_BUILD_PROFILES;
  const calls = [];
  const runner = createParityRunner(calls);
  runner.runExecutionLane = () => { calls.push(['runExecutionLane']); return 1; };
  try {
    process.env.OPENFSN_VALIDATED_BUILD_PROFILES = '';
    await assert.rejects(runParity({ reuseValidatedBuild: true, outputLayout: fixture.layout, runner }), /同一 build:all DAG/);
    process.env.OPENFSN_VALIDATED_BUILD_PROFILES = 'ofstd';
    const otherLayout = resolveOfslOutputLayout({ sourceRoot: repoRoot,
      outputBaseRoot: resolve(fixture.root, 'wrong-layout'), mode: 'development' });
    await assert.rejects(runParity({ reuseValidatedBuild: true, outputLayout: otherLayout, runner }), /缺少已验证产物/);
    rmSync(fixture.owner);
    await assert.rejects(runParity({ reuseValidatedBuild: true, outputLayout: fixture.layout, runner }), (error) => {
      assert.match(error.message, /完整 TypeScript SDK 编译产物/);
      assert.ok(error.message.includes(fixture.owner));
      return true;
    });
    assert.deepEqual(calls, [], 'guard 拒绝后不得构建、运行 runtime 或回退重试');
  } finally {
    if (previousProfile === undefined) delete process.env.OPENFSN_VALIDATED_BUILD_PROFILES;
    else process.env.OPENFSN_VALIDATED_BUILD_PROFILES = previousProfile;
    cleanupRepoTempDir(repoRoot, fixture.root);
  }
});

function createParityFixture() {
  const root = mkRepoTempDir(repoRoot, ['tests', 'ofstd', 'wasm-orchestration'], 'parity-reuse');
  const layout = resolveOfslOutputLayout({ sourceRoot: repoRoot, outputBaseRoot: root, mode: 'development' });
  const put = (path, text = 'fixture\n') => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text); };
  put(resolve(root, 'README.md'), '本夹具验证 Parity 复用编排；仅含受控产物，结束时清理。\n');
  for (const unit of ofstdReleaseUnits()) {
    const binaryUnit = resolveModuleBinaryUnit(unit);
    mkdirSync(resolve(layout.paths.libraries, 'native', unit), { recursive: true });
    put(resolve(layout.paths.generated, 'wasm', binaryUnit, `${binaryUnit}.wasm`));
    for (const { pkg } of collectModulePackDescriptors(unit, { generatedRoot: layout.paths.generated })) {
      if (!pkg?.tsEntry) continue;
      put(resolve(pkg.dir, 'package.json'), '{}\n');
      for (const extension of ['.ts', '.js', '.d.ts']) put(resolve(pkg.dir, pkg.tsEntry.slice(0, -3) + extension));
    }
  }
  const owner = resolve(layout.paths.generated, 'ts/memory_buffer/owners/Buffer.js');
  for (const extension of ['.ts', '.js', '.d.ts']) put(owner.slice(0, -3) + extension);
  return { root, layout, owner };
}

function createParityRunner(calls) {
  return {
    buildLane(adapter, options) { calls.push(['buildLane', adapter, options]); },
    runFoundationLane(adapter) { calls.push(['runFoundationLane', adapter]); return { checks: 1 }; },
    assertWasmFoundationMemoryIsolation(root) { calls.push(['assertWasmFoundationMemoryIsolation', root]); return true; },
    runVectorLane(adapter) {
      calls.push(['runVectorLane', adapter]);
      return { records: new Map(Array.from({ length: 402 }, (_, index) => [String(index), index < 85
        ? { error: { code: -2 } } : { value: index }])),
      counts: { total: 402, positive: 316, negative: 86, skipped: 0 }, skipped: [] };
    },
    runCollectionsLane(adapter) { calls.push(['runCollectionsLane', adapter]); return adapter === 'cpp'
      ? { checks: 16, suite: 'COLLECTIONS_TYPED_SDK' } : { checks: 20, suite: 'COLLECTIONS_WASM_RUNTIME' }; },
    assertActiveTargetBoundary() { return { active: ['cpp_sdk', 'ts'], frozen: [] }; },
  };
}

test('OFSTD Execution 单轨：WASM 门禁尾部不重生成 Native Execution 与 Memory', async () => {
  for (const build of [false, true]) {
    const calls = [];
    const commands = [];
    const builds = [];
    const runner = createRunner(calls);
    runner.runExecutionLane = (options) => runExecutionLane({ ...options,
      runCommand(args) {
        commands.push(args);
        const adapter = args.find((arg) => arg.startsWith('--adapter='));
        const adapters = adapter ? adapter.slice('--adapter='.length).split(',') : ['cpp', 'wasm'];
        runExecutionBuildSteps({ runNative: adapters.includes('cpp'), runWasm: adapters.includes('wasm'),
          skipBuild: args.includes('--skip-build'), skipNativeBuild: args.includes('--skip-native-build'),
          skipWasmBuild: args.includes('--skip-wasm-build'), outputLayout,
          checkWasmFreshness() {}, runCommand(buildArgs) { builds.push(buildArgs); } });
        return 'EXECUTION_ACTIVE_SDK runtime=passed';
      },
    });
    await runWasmGate({ build, outputLayout, runner });
    assert.equal(commands.length, 1);
    assert.ok(commands[0].includes('--adapter=wasm'), 'WASM 门禁必须把单 adapter 传到真实 Execution 入口');
    assert.equal(builds.some((args) => args[0] === 'scripts/native/build-module-native.mjs'), false,
      'WASM TS producer 完成后不得通过 Native Execution 再生成 Memory');
    assert.equal(builds.some((args) => args[0] === 'scripts/wasm/build-module-wasm.mjs'), !build);
  }
});

test('OFSTD Execution 单轨：同进程 session 透传 adapter，Parity 默认仍执行双轨', async () => {
  if (typeof mock.module !== 'function') {
    const result = spawnSync(process.execPath, ['--experimental-test-module-mocks', '--test',
      '--test-name-pattern=OFSTD Execution 单轨：同进程 session', fileURLToPath(import.meta.url)], {
      cwd: repoRoot, encoding: 'utf8', shell: false, timeout: 30_000,
    });
    assert.equal(result.error, undefined);
    assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
    return;
  }
  const calls = [];
  const runtime = mock.module(new URL('../../execution/checkRuntime.mjs', import.meta.url).href, {
    namedExports: { async runExecutionRuntime(options) { calls.push(options); return 1; } },
  });
  try {
    const { runExecutionLane: runSessionLane } = await import('../native/conformance-corpus.mjs?execution-adapter-contract');
    const session = Object.freeze({});
    for (const adapters of [['wasm'], ['cpp'], undefined]) {
      const result = await runSessionLane({ build: true, outputLayout, wasmSdkBuildSession: session,
        deadline: 123456, ...(adapters ? { adapters } : {}) });
      assert.equal(result, 1);
      assert.deepEqual(calls.at(-1), { skipBuild: true, skipNativeBuild: false, skipWasmBuild: false,
        deadline: 123456, outputLayout, wasmSdkBuildSession: session,
        adapters: adapters ?? ['cpp', 'wasm'] });
    }
  } finally { runtime.restore(); }
});

test('完整 WASM 构建后 Collections 复用 composition 产物', async () => {
  const calls = [];
  const runner = createRunner(calls);

  const result = await runWasmGate({ build: true, outputLayout, runner });

  assert.deepEqual(calls.map(([name]) => name), [
    'buildLane',
    'runFoundationLane',
    'checkFoundationBinaryExportSurface',
    'runVectorLane',
    'runCollectionsLane',
    'runExecutionLane',
    'assertActiveTargetBoundary',
  ]);
  assert.equal(calls.filter(([name]) => name === 'buildLane').length, 1);
  assert.deepEqual(calls.find(([name]) => name === 'runCollectionsLane'), [
    'runCollectionsLane',
    'wasm',
    { build: false, outputLayout },
  ]);
  assert.deepEqual(calls.find(([name]) => name === 'runExecutionLane'), [
    'runExecutionLane',
    { adapters: ['wasm'], outputLayout, skipWasmBuild: true },
  ]);
  assert.equal(result.collections.checks, 20);
});

test('不请求完整构建时不启动构建且 Collections 不要求构建', async () => {
  const calls = [];

  await runWasmGate({ build: false, outputLayout, runner: createRunner(calls) });

  assert.equal(calls.some(([name]) => name === 'buildLane'), false);
  assert.deepEqual(calls.find(([name]) => name === 'runCollectionsLane'), [
    'runCollectionsLane',
    'wasm',
    { build: false, outputLayout },
  ]);
  assert.deepEqual(calls.find(([name]) => name === 'runExecutionLane'), [
    'runExecutionLane',
    { adapters: ['wasm'], outputLayout },
  ]);
});

test('composition 构建失败时不执行后续 WASM 阶段', async () => {
  const calls = [];
  const failure = new Error('composition build failed');
  const runner = createRunner(calls, { buildFailure: failure });

  await assert.rejects(
    runWasmGate({ build: true, outputLayout, runner }),
    (error) => error === failure,
  );
  assert.deepEqual(calls, [['buildLane', 'wasm', { outputLayout }]]);
});

test('Execution runner 只跳过已由 composition 完成的 WASM 构建', async () => {
  const calls = [];

  await runExecutionLane({
    skipWasmBuild: true,
    outputLayout,
    deadline: 24680,
    runCommand(args, options) {
      calls.push({ args, options });
      return 'EXECUTION_ACTIVE_SDK runtime=passed';
    },
  });

  assert.deepEqual(calls, [{
    args: ['tests/execution/checkRuntime.mjs', '--skip-wasm-build', '--adapter=cpp,wasm', ...outputLayoutArgs],
    options: { deadline: 24680, label: 'execution active runtime' },
  }]);
});

test('Execution runner 保留 Parity 已完成双轨构建后的全构建跳过语义', async () => {
  const calls = [];

  await runExecutionLane({
    build: true,
    skipWasmBuild: true,
    skipNativeBuild: true,
    outputLayout,
    deadline: 13579,
    runCommand(args, options) {
      calls.push({ args, options });
      return 'EXECUTION_ACTIVE_SDK runtime=passed';
    },
  });

  assert.deepEqual(calls, [{
    args: ['tests/execution/checkRuntime.mjs', '--skip-build', '--adapter=cpp,wasm', ...outputLayoutArgs],
    options: { deadline: 13579, label: 'execution active runtime' },
  }]);
});

test('Execution runner 独立传递 Native 与 WASM 构建复用参数及同一布局', async () => {
  const calls = [];
  for (const skipWasmBuild of [false, true]) {
    await runExecutionLane({
      skipNativeBuild: true,
      skipWasmBuild,
      outputLayout,
      deadline: 24680,
      runCommand(args, options) {
        calls.push({ args, options });
        return 'EXECUTION_ACTIVE_SDK runtime=passed';
      },
    });
  }
  assert.deepEqual(calls, [
    {
      args: ['tests/execution/checkRuntime.mjs', '--skip-native-build', '--adapter=cpp,wasm', ...outputLayoutArgs],
      options: { deadline: 24680, label: 'execution active runtime' },
    },
    {
      args: ['tests/execution/checkRuntime.mjs', '--skip-native-build', '--skip-wasm-build', '--adapter=cpp,wasm', ...outputLayoutArgs],
      options: { deadline: 24680, label: 'execution active runtime' },
    },
  ]);
});

function createRunner(calls, { buildFailure } = {}) {
  return {
    buildLane(adapter, options) {
      calls.push(['buildLane', adapter, options]);
      if (buildFailure) throw buildFailure;
    },
    runFoundationLane(adapter, options) {
      calls.push(['runFoundationLane', adapter, options]);
      return { checks: 1 };
    },
    checkFoundationBinaryExportSurface() {
      calls.push(['checkFoundationBinaryExportSurface']);
      return { checks: 1 };
    },
    async runVectorLane(adapter, options) {
      calls.push(['runVectorLane', adapter, options]);
      return { counts: { total: 1 }, skipped: [] };
    },
    async runCollectionsLane(adapter, options) {
      await Promise.resolve();
      calls.push(['runCollectionsLane', adapter, options]);
      return { checks: 20, suite: 'COLLECTIONS_WASM_RUNTIME' };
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
