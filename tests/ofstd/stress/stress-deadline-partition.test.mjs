import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, relative, resolve } from 'node:path';
import test from 'node:test';
import * as nativeStressRunner from './native-stress-runner.mjs';
import * as timeoutProbe from './timeout-probe.mjs';
import { boundedCall, createState } from './check-stress.mjs';
import { runChecked } from '../core/native-conformance-runner.mjs';
import { STRESS_CONFIG } from './stress-config.mjs';
import { requireCppSdkSourcePlan } from '../../../scripts/sdk/materialize-delivery-inventory.mjs';
import { cleanupRepoTempDir, mkRepoTempDir } from '../../framework/temp-root.mjs';
import { resolveOfslOutputLayout } from '../../../scripts/lib/ofsl-output-layout.mjs';

const stressSource = readFileSync(resolve('tests/ofstd/stress/check-stress.mjs'), 'utf8');
const nativeSource = readFileSync(resolve('tests/ofstd/stress/native-stress-runner.mjs'), 'utf8');

test('full stress 必须从准备开始共用唯一的 90000ms 总 deadline', () => {
  assert.equal(STRESS_CONFIG.globalDeadlineMs, 90_000, 'full stress 总预算必须维持 90000ms');
  assert.match(stressSource, /const fullRunDeadline = createDeadline\(STRESS_CONFIG\.globalDeadlineMs\);\s+const tempDir = mkRepoTempDir\(repoRoot, \['tests', 'ofstd', 'stress'\], 'run'\);/);
  const fullRunStart = stressSource.indexOf('const fullRunDeadline =');
  const fullRunEnd = stressSource.indexOf('summary = {', fullRunStart);
  assert.ok(fullRunStart >= 0 && fullRunEnd > fullRunStart, '必须定位正式 full stress 主链');
  const fullRunSource = stressSource.slice(fullRunStart, fullRunEnd);
  assert.match(stressSource, /globalDeadline: fullRunDeadline/);
  assert.match(stressSource, /const wasm = await runWasmStress\(fullRunDeadline, sdkFactories\);/);
  assert.match(stressSource, /const native = runNativeStress\(repoRoot, STRESS_CONFIG, fullRunDeadline, outputLayout\);/);
  assert.equal((fullRunSource.match(/createDeadline\(/gu) ?? []).length, 1, '正式 full stress 主链只能创建一次总 deadline');
});

test('Native stress groups 与 lifecycle 必须只消费传入的总 deadline', () => {
  assert.match(nativeSource, /const groups = withNativeStressStageTiming\('native\/stress\/artifact-preflight', deadline, \(\) => assertNativeArtifacts\(repoRoot, outputLayout\)\)/);
  assert.match(nativeSource, /withNativeStressBuild\(repoRoot, groups, deadline,/);
  assert.match(nativeSource, /builtGroups\.flatMap\(\(group\) => runNativeStressGroup\(repoRoot, config, group, deadline\)\)/);
  assert.match(nativeSource, /receipts\.push\(runNativeLifecycleStress\(repoRoot, deadline, outputLayout\)\)/);
  assert.doesNotMatch(nativeSource, /runNativeStressGroup\(repoRoot, config, group, createDeadline\(config\.globalDeadlineMs\)\)/);
  assert.doesNotMatch(nativeSource, /runNativeLifecycleStress\(repoRoot, createDeadline\(config\.globalDeadlineMs\)\)/);
});

test('Native 阶段计时使用单调时钟并在成功与失败后报告共享 deadline 余量', () => {
  let monotonic = 100;
  let wallClock = 50;
  const lines = [];
  const run = (label, operation) => nativeStressRunner.withNativeStressStageTiming(label, 100, operation, {
    monotonicNow: () => monotonic,
    wallNow: () => wallClock,
    write: (line) => lines.push(line),
  });

  assert.equal(run('native/stress-driver/resources/compile', () => {
    monotonic = 106;
    wallClock = 60;
    return 'compiled';
  }), 'compiled');

  const failure = new Error('native repetition timeout');
  assert.throws(() => run('native/stress-driver/resources/repetition-0', () => {
    monotonic = 115;
    wallClock = 97;
    throw failure;
  }), (error) => error === failure);

  assert.deepEqual(lines, [
    '[native/stress-driver/resources/compile] Native阶段开始 剩余总deadlineMs=50',
    '[native/stress-driver/resources/compile] Native阶段结束 elapsedMs=6 剩余总deadlineMs=40',
    '[native/stress-driver/resources/repetition-0] Native阶段开始 剩余总deadlineMs=40',
    '[native/stress-driver/resources/repetition-0] Native阶段结束 elapsedMs=9 剩余总deadlineMs=3',
  ]);
});

test('Native child 在 deadline 耗尽或过期时必须在 spawn 前失败', (t) => {
  const now = 30_000;
  const tempRoot = resolve('temp');
  assert.equal(existsSync(tempRoot), true, '仓库 temp 目录必须可用于隔离的 spawn 标记');
  t.mock.method(Date, 'now', () => now);

  for (const [suffix, deadline] of [['耗尽', now], ['过期', now - 1]]) {
    const marker = resolve(tempRoot, `stress-deadline-spawn-${process.pid}-${suffix}.txt`);
    assert.equal(existsSync(marker), false, '测试标记路径不得覆盖既有文件');
    const script = `require('node:fs').writeFileSync(${JSON.stringify(marker)}, '已启动')`;
    try {
      assert.throws(() => runChecked({
        executable: process.execPath,
        args: ['-e', script],
        cwd: resolve('.'),
        deadline,
        label: `Native deadline ${suffix}`,
        logOutput: false,
      }), new RegExp(`Native deadline ${suffix} 在总 deadline 前未开始`, 'u'));
      assert.equal(existsSync(marker), false, '已耗尽或过期的 deadline 不得启动子进程');
    } finally {
      if (existsSync(marker)) unlinkSync(marker);
    }
  }
});

test('准备耗时计入全局预算，probe 的操作窗口从准备完成后开始', async (t) => {
  const fixture = createProbeFixture(t);
  const result = await timeoutProbe.verifyInProcessTimeoutCleanup(fixture.options);
  assert.equal(result, 'in-process-timeout:abort-wait-destroy-cleanup-verified');
  assert.equal(fixture.clock.value, 6_000);
  assert.equal(fixture.states[0].deadline, 11_000);
  assert.deepEqual(fixture.calls.filter((label) => label.endsWith('sdk-create')), ['fixture/sdk-create']);
  assert.equal(fixture.created, 1);
  assert.equal(fixture.destroyed, 1);
  assert.equal(fixture.cleaned, true);
});

test('准备耗尽全局预算时不得创建 SDK 或返回成功结果', async (t) => {
  const fixture = createProbeFixture(t, { globalDeadline: 5_000 });
  await assert.rejects(timeoutProbe.verifyInProcessTimeoutCleanup(fixture.options), /STRESS_TIMEOUT.*准备/u);
  assert.equal(fixture.created, 0);
  assert.equal(fixture.cleaned, true);
});

test('准备失败必须传播，不能开始 probe 或创建 SDK', async (t) => {
  const fixture = createProbeFixture(t);
  fixture.options.prepareSdk = async () => { throw new Error('真实准备失败'); };
  await assert.rejects(timeoutProbe.verifyInProcessTimeoutCleanup(fixture.options), /真实准备失败/u);
  assert.equal(fixture.created, 0);
  assert.equal(fixture.calls.length, 0);
  assert.equal(fixture.cleaned, true);
});

test('实际 SDK 创建仍必须经过原 boundedCall', async (t) => {
  const fixture = createProbeFixture(t);
  const boundedCall = fixture.options.boundedCall;
  fixture.options.boundedCall = async (state, label, callback, options) => {
    if (label === 'fixture/sdk-create') throw new Error('STRESS_TIMEOUT SDK 创建');
    return boundedCall(state, label, callback, options);
  };
  await assert.rejects(timeoutProbe.verifyInProcessTimeoutCleanup(fixture.options), /STRESS_TIMEOUT SDK 创建/u);
  assert.equal(fixture.created, 0);
  assert.equal(fixture.cleaned, true);
});

test('一次准备只返回各模块工厂，预算不会在模块间重置', async (t) => {
  const fixture = createProbeFixture(t);
  const remaining = [];
  const factories = await timeoutProbe.prepareStressSdkFactories({
    specs: [{ id: 'memory' }, { id: 'collections' }],
    globalDeadline: 9_000,
    createState: fixture.options.createState,
    boundedCall: async (state, label, callback, options) => {
      remaining.push(options.timeoutMs);
      return fixture.options.boundedCall(state, label, callback, options);
    },
    prepareSdk: async ({ id }) => {
      fixture.clock.value += 3_000;
      return () => id;
    },
  });
  assert.deepEqual(remaining, [9_000, 6_000]);
  assert.deepEqual([...factories.keys()], ['memory', 'collections']);
  assert.equal(factories.get('memory')(), 'memory');
  assert.equal(fixture.states[0].deadline, 9_000);
});

test('同步准备越过全局截止点也必须失败，不能靠定时器调度漏验', async (t) => {
  const fixture = createProbeFixture(t);
  await assert.rejects(timeoutProbe.prepareStressSdkFactories({
    specs: [{ id: 'memory' }],
    globalDeadline: 9_000,
    createState: fixture.options.createState,
    boundedCall: fixture.options.boundedCall,
    prepareSdk: async () => {
      fixture.clock.value = 9_001;
      return () => '不得返回的工厂';
    },
  }), /STRESS_TIMEOUT.*准备/u);
});

test('原 boundedCall 真实完成 SDK create、取消、destroy 与回收', async () => {
  const calls = [];
  let cleaned = false;
  const result = await timeoutProbe.verifyInProcessTimeoutCleanup({
    repoRoot: resolve('.'),
    config: { globalDeadlineMs: 90_000 },
    globalDeadline: Date.now() + 90_000,
    createState,
    boundedCall,
    prepareSdk: async () => async () => {
      calls.push('create');
      return { destroy: async () => { calls.push('destroy'); } };
    },
    mkRepoTempDir: () => resolve('temp', 'stress-probe-focused'),
    cleanupRepoTempDir: () => { cleaned = true; },
    existsSync: () => !cleaned,
  });
  assert.equal(result, 'in-process-timeout:abort-wait-destroy-cleanup-verified');
  assert.deepEqual(calls, ['create', 'destroy']);
  assert.equal(cleaned, true);
});

test('原 boundedCall 的 SDK create 仍受固定两秒预算，不能准备后无限等待', async () => {
  const state = createState('focused', Date.now() + 5_000);
  await assert.rejects(boundedCall(state, 'sdk-create', () => new Promise((resolveValue) => {
    setTimeout(resolveValue, 2_050);
  })), /STRESS_TIMEOUT focused\/sdk-create 单调用 timeout/u);
  assert.equal(state.inFlight, 0);
});

test('原 boundedCall 下 destroy 失败不得产生 probe 成功结果', async () => {
  let cleaned = false;
  await assert.rejects(timeoutProbe.verifyInProcessTimeoutCleanup({
    repoRoot: resolve('.'),
    config: { globalDeadlineMs: 90_000 },
    globalDeadline: Date.now() + 90_000,
    createState,
    boundedCall,
    prepareSdk: async () => async () => ({ destroy: async () => { throw new Error('真实 destroy 失败'); } }),
    mkRepoTempDir: () => resolve('temp', 'stress-probe-focused'),
    cleanupRepoTempDir: () => { cleaned = true; },
    existsSync: () => !cleaned,
  }), /真实 destroy 失败/u);
  assert.equal(cleaned, true);
});

test('Native stress 只在 C++ SDK owner parts 齐全时链接唯一 source manifest', (t) => {
  assert.match(nativeSource, /requireCppSdkSourcePlan/u,
    'Native stress 必须复用 C++ SDK 唯一 owner source manifest');

  const moduleNames = ['memory_buffer', 'collections', 'synchronization', 'execution'];
  const registry = JSON.parse(readFileSync(resolve('ofsl/registry/modules.json'), 'utf8'));
  const fixtureRoot = mkRepoTempDir(resolve('.'), ['tests', 'ofstd', 'stress'], 'native-sdk-source-plan');
  t.after(() => cleanupRepoTempDir(resolve('.'), fixtureRoot));
  const fixtureLayout = resolveOfslOutputLayout({ sourceRoot: resolve('.'), outputBaseRoot: fixtureRoot });
  writeFileSync(resolve(fixtureRoot, 'README.md'), '# Native stress C++ SDK 源计划夹具\n\n由聚焦回归测试创建并在测试结束后清理。\n', 'utf8');

  const fixtureRegistry = {
    sdkCompositions: { ofstd: { contractUnits: moduleNames } },
    modules: {},
  };
  const plans = new Map();
  for (const moduleName of moduleNames) {
    const sdkSurface = registry.modules[moduleName].sdkSurface;
    const plan = requireCppSdkSourcePlan(moduleName, sdkSurface, resolve('.'));
    const manifest = JSON.parse(readFileSync(plan.manifestPath, 'utf8'));
    const sdkDirectory = resolve(fixtureLayout.paths.generated, 'cpp_sdk', moduleName);
    mkdirSync(sdkDirectory, { recursive: true });
    fixtureRegistry.modules[moduleName] = { sdkSurface };
    plans.set(moduleName, { plan, manifest, sdkDirectory });
    writeFileSync(resolve(sdkDirectory, `${sdkSurface}.sources.json`), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
    copyFileSync(plan.sourcePaths[0], resolve(sdkDirectory, basename(plan.sourcePaths[0])));
  }
  const registryPath = resolve(fixtureRoot, 'ofsl', 'registry', 'modules.json');
  mkdirSync(resolve(fixtureRoot, 'ofsl', 'registry'), { recursive: true });
  writeFileSync(registryPath, `${JSON.stringify(fixtureRegistry, null, 2)}\n`, 'utf8');

  assert.throws(
    () => nativeStressRunner.resolveNativeStressGroups(fixtureRoot, fixtureLayout),
    /part 缺失/u,
    'surface stub 单独存在时，manifest 中列出的 owner parts 缺失必须阻止 Native stress 链接',
  );

  for (const { plan, sdkDirectory } of plans.values()) {
    for (const source of [...plan.sourcePaths.slice(1), ...plan.privateSupportPaths]) {
      copyFileSync(source, resolve(sdkDirectory, basename(source)));
    }
  }

  const groups = nativeStressRunner.resolveNativeStressGroups(fixtureRoot, fixtureLayout);
  const expectedModulesByGroup = {
    resources: ['memory_buffer', 'collections', 'synchronization'],
    execution: ['memory_buffer', 'execution'],
  };
  for (const [groupId, groupModules] of Object.entries(expectedModulesByGroup)) {
    const group = groups.find((entry) => entry.id === groupId);
    assert.ok(group, `${groupId} Native stress group 必须存在`);
    const expectedSources = groupModules.flatMap((moduleName) => {
      const { manifest } = plans.get(moduleName);
      return manifest.sources.map((source) => `cpp_sdk/${moduleName}/${source}`);
    });
    const actualSources = group.sources
      .map((source) => relative(fixtureLayout.paths.generated, source).replaceAll('\\', '/'))
      .filter((source) => source.startsWith('cpp_sdk/'));
    assert.deepEqual(actualSources, expectedSources, `${groupId} 必须编译 manifest 列出的所有 SDK owner parts`);
    assert.deepEqual(
      group.includePaths.map((path) => relative(fixtureLayout.paths.generated, path).replaceAll('\\', '/')).filter((path) => path.startsWith('cpp_sdk/')),
      groupModules.map((moduleName) => `cpp_sdk/${moduleName}`),
      `${groupId} SDK include path 必须由 source manifest 目录派生`,
    );
  }
});

function createProbeFixture(t, { globalDeadline = 90_000 } = {}) {
  const fixture = { clock: { value: 0 }, states: [], calls: [], created: 0, destroyed: 0, cleaned: false };
  t.mock.method(Date, 'now', () => fixture.clock.value);
  const createSdk = () => {
    fixture.created += 1;
    return { destroy: async () => { fixture.destroyed += 1; } };
  };
  fixture.options = {
    repoRoot: resolve('.'),
    globalDeadline,
    config: { globalDeadlineMs: 90_000, callTimeoutMs: 2_000, timeoutCleanupGraceMs: 250 },
    createState: (label, deadline) => {
      const state = { label, deadline, inFlight: 0 };
      fixture.states.push(state);
      return state;
    },
    boundedCall: async (state, label, callback) => {
      assert.ok(Date.now() < state.deadline, '操作必须位于未延长的截止点之前');
      fixture.calls.push(label);
      const controller = new AbortController();
      const operation = callback(controller.signal);
      if (label === 'fixture/abortable-call') {
        controller.abort();
        await operation;
        throw new Error('STRESS_TIMEOUT 原取消探针');
      }
      return operation;
    },
    prepareSdk: async () => {
      fixture.clock.value += 6_000;
      return createSdk;
    },
    createSdk: () => { throw new Error('准备工厂尚未启用'); },
    mkRepoTempDir: () => resolve('temp', 'stress-probe-focused'),
    cleanupRepoTempDir: () => { fixture.cleaned = true; },
    existsSync: () => !fixture.cleaned,
  };
  return fixture;
}
