import assert from 'node:assert/strict';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import test from 'node:test';
import { resolve } from 'node:path';
import { createBuildPhaseTiming } from '../../scripts/build/build-phase-timing.mjs';
import { main as runNativeBuild } from '../../scripts/native/build-module-native.mjs';
import { resolveNativeArtifactTarget } from '../../scripts/native/native-artifact-specs.mjs';
import { main as runWasmBuild } from '../../scripts/wasm/build-module-wasm.mjs';

const taskRoot = resolve(import.meta.dirname, '../../temp/p49-r3-build-phase-timing-20261025');
mkdirSync(taskRoot, { recursive: true });
const taskReadme = resolve(taskRoot, 'README.md');
if (!existsSync(taskReadme)) {
  writeFileSync(taskReadme,
    '# Native 构建阶段计时测试\n\n归属：tests/native/buildPhaseTiming.test.mjs。\n用途：提供 OFSL 主构建入口所需的本地临时 output-root fixture。\n保留条件：由测试 owner 管理，按项目临时材料规则复用。\n',
    'utf8');
}

test('诊断默认关闭时不读时钟、不写输出且保留返回值和异常', () => {
  for (const flag of [undefined, '', '0', 'true']) {
    const timing = createBuildPhaseTiming({
      lane: 'native', environment: { OFSL_BUILD_PHASE_TIMING: flag },
      now() { assert.fail('关闭时不能读取时钟'); },
      write() { assert.fail('关闭时不能写诊断输出'); },
    });
    const value = {};
    assert.equal(timing.run('build', () => value), value);
    assert.throws(() => timing.run('build', () => { throw value; }), (error) => error === value);
  }
});

test('开启后按原操作顺序记录单调耗时且只输出有界字段', () => {
  const calls = [];
  const ticks = [1_000_000n, 3_500_000n, 8_000_000n, 11_000_000n];
  const timing = createBuildPhaseTiming({
    lane: 'wasm', environment: { OFSL_BUILD_PHASE_TIMING: '1', TOKEN: '不允许输出' },
    now: () => ticks.shift(), write: (line) => calls.push(line),
  });
  assert.equal(timing.run('check', () => { calls.push('检查'); return 7; }), 7);
  timing.run('build', () => calls.push('构建'));
  assert.deepEqual(calls, [
    '检查', '[OFSL build timing] lane=wasm phase=check status=passed durationMs=2.500\n',
    '构建', '[OFSL build timing] lane=wasm phase=build status=passed durationMs=3.000\n',
  ]);
  assert.equal(ticks.length, 0);
});

test('失败阶段记录后原样传播所有异常值且诊断写入失败不影响业务', () => {
  for (const failure of [new Error('原业务失败'), false, null]) {
    for (const brokenWrite of [false, true]) {
      const lines = [];
      let tick = 0n;
      const timing = createBuildPhaseTiming({
        lane: 'native', environment: { OFSL_BUILD_PHASE_TIMING: '1' },
        now: () => { tick += 2_000_000n; return tick; },
        write(line) { lines.push(line); if (brokenWrite) throw new Error('诊断写入失败'); },
      });
      let caught = Symbol('未抛出');
      try { timing.run('configure', () => { throw failure; }); } catch (error) { caught = error; }
      assert.equal(caught, failure);
      assert.deepEqual(lines, ['[OFSL build timing] lane=native phase=configure status=failed durationMs=2.000\n']);
      assert.equal(timing.run('build', () => 19), 19);
    }
  }
});

for (const lane of ['native', 'wasm']) {
  test(`${lane} 原 main 的阶段闭包顺序、生成和构建实参不随诊断开关改变`, () => {
    const disabled = runEntryFixture(lane, false);
    const enabled = runEntryFixture(lane, true);
    const phases = lane === 'native'
      ? ['tools', 'binding', 'generate', 'configure', 'build', 'materialize']
      : ['tools', 'check', 'configure', 'build', 'materialize'];
    assert.deepEqual(disabled.phases, phases);
    assert.deepEqual(enabled.phases, phases);
    assert.deepEqual(disabled.lines, []);
    assert.deepEqual(enabled.lines, phases.map((phase) =>
      `[OFSL build timing] lane=${lane} phase=${phase} status=passed durationMs=1.000\n`));
    assert.deepEqual(enabled.nodeCalls, disabled.nodeCalls);
    assert.deepEqual(enabled.buildCalls, disabled.buildCalls);
    assert.deepEqual(enabled.nodeCalls, [[[
      'scripts/generator/generate-from-idl.mjs', ...(lane === 'wasm' ? ['--check'] : []),
      '--module', 'foundation', '--out-dir', taskRoot, '--mode', 'development',
      '--output-target', lane === 'native' ? resolveNativeArtifactTarget().outputTarget : 'web',
    ], ...(lane === 'wasm' ? ['verify generated WASM inputs'] : [])]]);
    assert.equal(enabled.buildCalls.length, 1);
    const [command, args, ...rest] = enabled.buildCalls[0];
    assert.equal(command, 'fixture-cmake');
    assert.deepEqual(args, [
      '--build', lane === 'native' ? resolve(taskRoot, 'fixture-native-build') : args[1],
      '--target', lane === 'native' ? 'fixture_foundation_shared' : 'ofsl_foundation_wasm', '--parallel',
    ]);
    if (lane === 'wasm') assert.ok(args[1].startsWith(taskRoot));
    assert.deepEqual(rest, lane === 'native'
      ? [{ vcvars: 'fixture-vcvars' }, 'Ninja', 'build native CMake targets', { FIXTURE_ONLY: '1' }]
      : [{ FIXTURE_ONLY: '1' }, { vcvars: 'fixture-vcvars' }, 'Ninja', 'build wasm CMake target']);
  });

  test(`${lane} 原 main 的失败阶段记录后停止，保持 false/null 异常值`, () => {
    for (const failure of [false, null]) {
      const result = runEntryFixture(lane, true, { failure });
      assert.equal(result.caught, failure);
      assert.equal(result.phases.at(-1), 'build');
      assert.equal(result.lines.at(-1), `[OFSL build timing] lane=${lane} phase=build status=failed durationMs=1.000\n`);
      assert.equal(result.phases.includes('materialize'), false);
      assert.equal(result.nodeCalls.length, 1);
      assert.equal(result.buildCalls.length, 1);
    }
  });
}

test('POSIX Native configure 为 Ninja 与 Unix Makefiles 显式选择 Release', {
  skip: process.platform === 'win32',
}, () => {
  for (const { ninja, generator, suffix } of [
    {
      ninja: 'fixture-ninja', generator: 'Ninja',
      suffix: ['-G', 'Ninja', '-DCMAKE_MAKE_PROGRAM=fixture-ninja', '-DCMAKE_BUILD_TYPE=Release'],
    },
    {
      ninja: null, generator: 'Unix Makefiles',
      suffix: ['-G', 'Unix Makefiles', '-DCMAKE_BUILD_TYPE=Release'],
    },
  ]) {
    const result = runEntryFixture('native', false, {}, { executeConfigure: true, ninja });
    assert.equal(result.configureCalls.length, 1);
    const [command, args, nativeTools, configuredGenerator, label, environment] = result.configureCalls[0];
    assert.equal(command, 'fixture-cmake');
    assert.equal(configuredGenerator, generator);
    assert.equal(label, 'configure native CMake graph');
    assert.equal(nativeTools.vcvars, 'fixture-vcvars');
    assert.deepEqual(environment, { FIXTURE_ONLY: '1' });
    assert.deepEqual(args.slice(-suffix.length), suffix);
  }
});

function runEntryFixture(lane, enabled, failureOptions = {}, configureOptions = {}) {
  const phases = [];
  const lines = [];
  const nodeCalls = [];
  const buildCalls = [];
  let tick = 0n;
  const diagnostic = createBuildPhaseTiming({
    lane, environment: { OFSL_BUILD_PHASE_TIMING: enabled ? '1' : '0' },
    now() { assert.ok(enabled); tick += 1_000_000n; return tick; },
    write: (line) => lines.push(line),
  });
  const nativeTools = { vcvars: 'fixture-vcvars' };
  const environment = { FIXTURE_ONLY: '1' };
  const configureCalls = [];
  const cmakeTools = { cmake: 'fixture-cmake', ninja: configureOptions.ninja ?? null };
  const timing = {
    run(phase, operation) {
      phases.push(phase);
      assert.equal(typeof operation, 'function');
      return diagnostic.run(phase, () => {
        // 只拦截会探测工具、配置或物化的闭包；生成和构建闭包走原 main 注入点。
        if (phase === 'tools') return {
          cmakeTools, nativeTools,
          nativeCmakeToolchain: null, nativeConfiguration: null, nativeEnvironment: environment,
          emsdk: { env: environment }, generator: 'Ninja',
        };
        if (phase === 'binding') return {
          libraryPlan: { libraries: [{ units: ['foundation'], targets: { shared: 'fixture_foundation_shared' } }], cmakeArguments: [] },
          profiles: [{ sdkSurface: 'Foundation' }],
          nativeOutputRoots: { build: resolve(taskRoot, 'fixture-native-output') },
          buildPlan: { cmakeArguments: [] },
          sdkDependencyModules: [], force: false, enableNetworkNativeProviderMigration: false,
          nativeBuildDir: resolve(taskRoot, configureOptions.executeConfigure
            ? `fixture-native-build-${configureOptions.ninja ? 'ninja' : 'makefiles'}`
            : 'fixture-native-build'),
        };
        if (phase === 'configure' && !configureOptions.executeConfigure) {
          return { generator: 'Ninja', rebuildSharedNativeOutputs: false };
        }
        if (phase === 'materialize') return;
        return operation();
      });
    },
  };
  const options = {
    args: ['--module', 'foundation', '--output-root', taskRoot, '--mode', 'development'],
    timing,
    runNodeStep: (...args) => nodeCalls.push(args),
    runStep(...args) {
      const label = lane === 'native' ? args[4] : args[5];
      if (lane === 'native' && label === 'configure native CMake graph') configureCalls.push(args);
      else buildCalls.push(args);
      const buildLabel = lane === 'native' ? 'build native CMake targets' : 'build wasm CMake target';
      if (label === buildLabel && Object.hasOwn(failureOptions, 'failure')) throw failureOptions.failure;
    },
  };
  let caught;
  try { (lane === 'native' ? runNativeBuild : runWasmBuild)(options); } catch (error) { caught = error; }
  if (!Object.hasOwn(failureOptions, 'failure') && caught !== undefined) throw caught;
  return { phases, lines, nodeCalls, configureCalls, buildCalls, caught };
}
