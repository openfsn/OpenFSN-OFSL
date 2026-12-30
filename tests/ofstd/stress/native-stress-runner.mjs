import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { basename, extname, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';

import { cleanupRepoTempDir, mkRepoTempDir } from '../../framework/temp-root.mjs';
import { createDeadline, runChecked } from '../core/native-conformance-runner.mjs';
import { resolveNativeTools } from '../../../scripts/native/resolve-native-tools.mjs';
import { captureVcvarsEnvironment } from '../../../scripts/native/run-with-vcvars.mjs';
import { requireCppSdkSourcePlan } from '../../../scripts/sdk/materialize-delivery-inventory.mjs';
import { createOfslOutputLayoutEnvironment, resolveOfslLayoutPath } from '../../../scripts/lib/ofsl-output-layout.mjs';
import { resolveRunnerLayout } from '../../framework/ofslRunnerLayout.mjs';

const NATIVE_STRESS_GROUPS = Object.freeze([
  {
    id: 'resources',
    cppSdkModules: ['memory_buffer', 'collections', 'synchronization'],
    nativeSources: [
      'tests/ofstd/stress/native_stress_driver.cpp',
      'dist/cpp/memory_buffer/memory_buffer_c_api.cpp',
      'cpp/core/memory_buffer/memory_buffer_generated_core_anchor.cpp',
      'cpp/core/memory_buffer/memory_buffer_core.cpp',
      'dist/cpp/collections/collections_c_api.cpp',
      'cpp/core/collections/collections_generated_core_anchor.cpp',
      'cpp/core/collections/collections_core.cpp',
      'cpp/core/collections/collections_value_access.cpp',
      'dist/cpp/synchronization/synchronization_c_api.cpp',
      'cpp/core/synchronization/synchronization_generated_core_anchor.cpp',
      'cpp/core/synchronization/synchronization_core.cpp',
      'cpp/runtime/ofsn_context.cpp',
      'cpp/runtime/ofsn_runtime.cpp',
    ],
    includePaths: ['.', 'cpp/runtime', 'cpp/c_api', 'cpp/core/memory_buffer', 'cpp/core/collections', 'cpp/core/synchronization', 'dist/cpp/memory_buffer'],
    receiptPrefix: 'OFSTD_STRESS_NATIVE_RESOURCES',
    errorNames: ['OFSN_ERR_RESOURCE_EXHAUSTED', 'OFSN_ERR_NOT_INITIALIZED', 'OFSN_ERR_INVALID_ARG'],
  },
  {
    id: 'execution',
    cppSdkModules: ['memory_buffer', 'execution'],
    nativeSources: [
      'tests/ofstd/stress/native_execution_driver.cpp',
      'tests/ofstd/stress/native_execution_stress.cpp',
      'dist/cpp/memory_buffer/memory_buffer_c_api.cpp',
      'cpp/core/memory_buffer/memory_buffer_generated_core_anchor.cpp',
      'cpp/core/memory_buffer/memory_buffer_core.cpp',
      'dist/cpp/execution/execution_c_api.cpp',
      'cpp/core/execution/execution_generated_core_anchor.cpp',
      'cpp/core/execution/execution_core.cpp',
      'cpp/runtime/ofsn_context.cpp',
      'cpp/runtime/ofsn_runtime.cpp',
    ],
    includePaths: ['.', 'cpp/runtime', 'cpp/c_api', 'cpp/core/execution', 'dist/cpp/memory_buffer', 'cpp/core/memory_buffer'],
    receiptPrefix: 'OFSTD_STRESS_NATIVE_EXECUTION',
    errorNames: ['OFSN_ERR_INVALID_ARG'],
  },
]);

export function resolveNativeStressGroups(repoRoot, outputLayout = resolveRunnerLayout({ sourceRoot: repoRoot })) {
  const modulesRegistry = JSON.parse(readFileSync(resolve(repoRoot, 'ofsl/registry/modules.json'), 'utf8'));
  const ofstdUnits = modulesRegistry.sdkCompositions?.ofstd?.contractUnits;
  if (!Array.isArray(ofstdUnits)) throw new Error('modules.json 缺少 OFSTD contractUnits');

  return NATIVE_STRESS_GROUPS.map(({ cppSdkModules, nativeSources, ...group }) => {
    const plans = cppSdkModules.map((moduleName) => {
      if (!ofstdUnits.includes(moduleName)) {
        throw new Error(`${moduleName} 不属于 modules.json 的 OFSTD contractUnits`);
      }
      const sdkSurface = modulesRegistry.modules?.[moduleName]?.sdkSurface;
      if (typeof sdkSurface !== 'string' || sdkSurface.length === 0) {
        throw new Error(`${moduleName} 缺少 modules.json sdkSurface`);
      }
      return requireCppSdkSourcePlan(moduleName, sdkSurface, repoRoot, outputLayout.paths.generated);
    });

    return {
      ...group,
      sources: [
        ...nativeSources.map((source) => resolveRunnerPath(repoRoot, source, outputLayout)),
        ...plans.flatMap((plan) => plan.sourcePaths),
      ],
      includePaths: [
        ...group.includePaths.map((path) => resolveRunnerPath(repoRoot, path, outputLayout)),
        resolve(repoRoot, 'cpp/core/ofstd'),
        ...plans.map((plan) => plan.directory),
      ],
    };
  });
}

function expectedErrorCodes(repoRoot, errorNames) {
  const registry = JSON.parse(readFileSync(resolve(repoRoot, 'ofsl/registry/errors.json'), 'utf8'));
  const entries = new Map((registry.global ?? []).map((entry) => [entry.name, entry]));
  return errorNames.map((name) => {
    const entry = entries.get(name);
    assert.ok(entry, `${name} 必须直接来自 ofsl/registry/errors.json`);
    assert.equal(typeof entry.code, 'number', `${name} 的 registry code 必须是数字`);
    assert.equal(typeof entry.message, 'string', `${name} 的 registry message 必须存在`);
    return entry.code;
  }).sort((left, right) => left - right);
}

function deriveNativeLiveness({ completed, expectedCompleted, workerCompleted, durationMs, durationBudgetMs }) {
  const completedAll = completed === expectedCompleted;
  const workersCompleted = workerCompleted.length > 0
    && workerCompleted.every((value) => value === expectedCompleted / workerCompleted.length);
  return {
    deadlock: completedAll && durationMs <= durationBudgetMs ? 'bounded' : 'incomplete',
    livelock: completedAll ? 'progress' : completed > 0 ? 'partial-progress' : 'stalled',
    starvation: workersCompleted ? 'none' : 'detected',
  };
}

function blockedError(summary) {
  const error = new Error(`STRESS_BLOCKED ${summary}`);
  error.code = 'STRESS_BLOCKED';
  return error;
}

export function withNativeStressStageTiming(label, deadline, operation, {
  monotonicNow = () => performance.now(),
  wallNow = () => Date.now(),
  write = (line) => process.stdout.write(`${line}\n`),
} = {}) {
  const startedAt = monotonicNow();
  write(`[${label}] Native阶段开始 剩余总deadlineMs=${Math.max(0, Math.floor(deadline - wallNow()))}`);
  try {
    return operation();
  } finally {
    const elapsedMs = Math.max(0, Math.round(monotonicNow() - startedAt));
    const remainingMs = Math.max(0, Math.floor(deadline - wallNow()));
    write(`[${label}] Native阶段结束 elapsedMs=${elapsedMs} 剩余总deadlineMs=${remainingMs}`);
  }
}

function assertNativeArtifacts(repoRoot, outputLayout) {
  let groups;
  try {
    groups = resolveNativeStressGroups(repoRoot, outputLayout);
  } catch (error) {
    throw blockedError(`Native C++ SDK source manifest 不可用: ${error?.message ?? error}`);
  }
  const missing = [...new Set(groups.flatMap((group) => group.sources))]
    .filter((sourcePath) => !existsSync(sourcePath));
  const tools = resolveNativeTools({ allowMissing: true });
  if (!tools.vcvars) throw blockedError(`Native C++ stress 工具链不可用: ${tools.failures.join('; ')}`);
  if (missing.length > 0) throw blockedError(`Native stress 源或生成 SDK 缺失: ${missing.join(', ')}`);
  return groups;
}

export function withNativeStressBuild(repoRoot, groups, deadline, consume, {
  run = runChecked,
  vcvars = resolveNativeTools({ allowMissing: true }).vcvars,
  captureEnvironment = captureVcvarsEnvironment,
} = {}) {
  const tempDir = mkRepoTempDir(repoRoot, ['tests', 'ofstd', 'stress'], 'native-stress-build');
  let nativeEnv;
  try {
    nativeEnv = withNativeStressStageTiming('native/stress/environment', deadline, () => {
      const remaining = deadline - Date.now();
      assert.ok(remaining > 0, 'Native stress 环境初始化在总 deadline 前未开始');
      return captureEnvironment({ vcvars, cwd: tempDir, env: process.env, timeout: remaining, temporaryDirectory: tempDir });
    });
    assert.ok(deadline > Date.now(), 'Native stress 环境初始化耗尽总 deadline');
    const sharedSources = groups[0].sources.filter((source) => groups.every((group) => group.sources.includes(source)));
    // Memory/Runtime 公共源只消费已核实的共有闭包；私有源保留各组原搜索顺序。
    const sharedIncludes = groups[0].includePaths.filter((path) => groups.every((group) => group.includePaths.includes(path)));
    const sharedSet = new Set(sharedSources);
    const lanes = [
      { id: 'shared', sources: sharedSources, includePaths: sharedIncludes },
      ...groups.map((group) => ({ ...group, sources: group.sources.filter((source) => !sharedSet.has(source)) })),
    ];
    const sharedObjects = new Map();
    const privateObjects = new Map();
    for (const lane of lanes) {
      const objects = new Map();
      const batches = [];
      for (const source of new Set(lane.sources)) {
        const objectName = `${basename(source, extname(source))}.obj`;
        // MSVC 的批量 /Fo 目录按 basename 落盘；同名源必须进入不同目录。
        let batch = batches.find((entry) => !entry.names.has(objectName.toLowerCase()));
        if (!batch) {
          batch = { directory: resolve(tempDir, `${lane.id}-${batches.length}`), sources: [], names: new Set() };
          batches.push(batch);
          mkdirSync(batch.directory);
        }
        batch.sources.push(source);
        batch.names.add(objectName.toLowerCase());
        objects.set(source, resolve(batch.directory, objectName));
      }
      for (const [index, batch] of batches.entries()) {
        runBuildCommand(`native/stress-driver/${lane.id}/compile-${index}`, [
          '/nologo', '/std:c++20', '/EHsc', '/utf-8', '/W4', '/WX', '/MP4', '/c',
          ...batch.sources,
          ...lane.includePaths.map((path) => `/I${path}`),
          `/Fo:${batch.directory}/`,
        ]);
      }
      for (const object of objects.values()) assert.ok(existsSync(object), `Native stress object 必须生成: ${object}`);
      if (lane.id === 'shared') {
        for (const [source, object] of objects) sharedObjects.set(source, object);
      } else {
        privateObjects.set(lane.id, objects);
      }
    }
    const builtGroups = groups.map((group) => {
      const executable = resolve(tempDir, `ofstd_stress_${group.id}.exe`);
      const objects = group.sources.map((source) => sharedObjects.get(source) ?? privateObjects.get(group.id).get(source));
      assert.equal(new Set(objects).size, group.sources.length, `${group.id} 必须只链接每个源的唯一对象`);
      runBuildCommand(`native/stress-driver/${group.id}/link`,
        ['/nologo', ...objects, `/Fe:${executable}`, '/link', 'bcrypt.lib']);
      assert.ok(existsSync(executable), `${group.id} Native stress executable 必须生成`);
      return { ...group, executable, cwd: tempDir };
    });
    return consume(builtGroups);
  } finally {
    cleanupRepoTempDir(repoRoot, tempDir);
    assert.equal(existsSync(tempDir), false, 'Native stress temp 必须回收');
  }

  function runBuildCommand(label, args) {
    return withNativeStressStageTiming(label, deadline, () => run({
      executable: 'cl.exe', args, cwd: tempDir, env: nativeEnv, deadline, label,
    }));
  }
}

function runNativeStressGroup(repoRoot, config, group, deadline) {
  const { executable, cwd: tempDir } = group;
  const receipts = [];
  for (let repetition = 0; repetition < config.nativeRepetitions; repetition += 1) {
    const result = withNativeStressStageTiming(`native/stress-driver/${group.id}/repetition-${repetition}`, deadline, () => runChecked({
      executable,
      args: [`--seed=${config.seed}`, `--workers=${config.workerCount}`, `--iterations=${config.operationBudget}`, `--duration-ms=${config.durationBudgetMs}`],
      cwd: tempDir,
      deadline,
      label: `native/stress-driver/${group.id}/repetition-${repetition}`,
    }));
    const output = `${result.stdout ?? ''}\n${result.stderr ?? ''}`;
    const receipt = output.match(new RegExp([
      `${group.receiptPrefix}`,
      ' seed=(\\d+)',
      ' workers=(\\d+)',
      ' iterations=(\\d+)',
      ' completed=(\\d+)',
      ' expectedCompleted=(\\d+)',
      ' durationMs=(\\d+)',
      ' failures=(\\d+)',
      ' live=(\\d+)',
      ' peak=(\\d+)',
      ' memoryCompleted=(\\d+(?:,\\d+)*)',
      ' collectionsCompleted=(\\d+(?:,\\d+)*)',
      ' workerCompleted=(\\d+(?:,\\d+)*)',
      ' errorCodes=(-?\\d+(?:,-?\\d+)*)',
      ' errorTuples=(\\w+)',
      ' deadlock=([\\w-]+)',
      ' livelock=([\\w-]+)',
      ' starvation=([\\w-]+)',
      ' cleanup=([\\w-]+)',
    ].join('')));
    assert.ok(receipt, `${group.id} Native stress receipt 必须闭合 completed/resource/error/liveness/cleanup`);
    assert.equal(Number(receipt[1]), config.seed);
    assert.equal(Number(receipt[2]), config.workerCount);
    assert.equal(Number(receipt[3]), config.operationBudget);
    const expectedCompleted = config.workerCount * config.operationBudget;
    const completed = Number(receipt[4]);
    const receiptExpectedCompleted = Number(receipt[5]);
    const durationMs = Number(receipt[6]);
    const failures = Number(receipt[7]);
    const live = Number(receipt[8]);
    const peak = Number(receipt[9]);
    const memoryCompleted = receipt[10].split(',').map(Number);
    const collectionsCompleted = receipt[11].split(',').map(Number);
    const workerCompleted = receipt[12].split(',').map(Number);
    const observedErrorCodes = receipt[13];
    const expectedCodes = expectedErrorCodes(repoRoot, group.errorNames);
    assert.equal(receiptExpectedCompleted, expectedCompleted, `${group.id} receipt expectedCompleted 必须是 workers×iterations`);
    assert.equal(completed, expectedCompleted, `${group.id} completed 必须真实达到 workers×iterations`);
    assert.equal(failures, 0, `${group.id} Native stress failures 必须为 0`);
    assert.equal(live, 0, `${group.id} Native stress 最终 live resource 必须为 0`);
    assert.ok(peak > 0, `${group.id} Native stress 必须观测到正的 peak resource`);
    if (group.id === 'resources') {
      assert.deepEqual(memoryCompleted, Array(config.workerCount).fill(config.operationBudget), `${group.id} Memory 每个 worker 必须完成完整预算`);
      assert.deepEqual(collectionsCompleted, Array(config.workerCount).fill(config.operationBudget), `${group.id} Collections 每个 worker 必须完成完整预算`);
    }
    assert.deepEqual(workerCompleted, Array(config.workerCount).fill(config.operationBudget), `${group.id} 每个 worker 必须完成完整预算`);
    assert.equal(observedErrorCodes, expectedCodes.join(','), `${group.id} errorCodes 必须与唯一错误 registry 对齐`);
    assert.equal(receipt[14], 'verified', `${group.id} error tuples 必须通过`);
    const liveness = deriveNativeLiveness({ completed, expectedCompleted, workerCompleted, durationMs, durationBudgetMs: config.durationBudgetMs });
    assert.equal(receipt[15], liveness.deadlock, `${group.id} deadlock 必须由 receipt 观测值推导`);
    assert.equal(receipt[16], liveness.livelock, `${group.id} livelock 必须由 receipt 观测值推导`);
    assert.equal(receipt[17], liveness.starvation, `${group.id} starvation 必须由 worker 观测值推导`);
    assert.equal(receipt[18], live === 0 ? 'verified' : 'leaked', `${group.id} cleanup 必须由 live resource 推导`);
    receipts.push(receipt[0]);
  }
  return receipts;
}

function runNativeLifecycleStress(repoRoot, deadline, outputLayout) {
  const result = withNativeStressStageTiming('native/synchronization/lifecycle-lock-condition', deadline, () => runChecked({
    executable: process.execPath,
    args: ['tests/ofstd/check-atomic-synchronization-lifecycle.mjs'],
    cwd: repoRoot,
    deadline,
    label: 'native/synchronization/lifecycle-lock-condition',
    env: createOfslOutputLayoutEnvironment(outputLayout),
  }));
  const output = `${result.stdout ?? ''}\n${result.stderr ?? ''}`;
  assert.match(output, /ATOMIC_SYNCHRONIZATION_LIFECYCLE checks=\d+ failures=0/);
  return 'synchronization-lifecycle:verified';
}

export function runNativeStress(repoRoot, config, deadline, outputLayout = resolveRunnerLayout({ sourceRoot: repoRoot })) {
  const groups = withNativeStressStageTiming('native/stress/artifact-preflight', deadline, () => assertNativeArtifacts(repoRoot, outputLayout));
  assert.ok(deadline > Date.now(), 'Native stress lane 必须在 bounded deadline 内启动');
  const receipts = withNativeStressBuild(repoRoot, groups, deadline,
    (builtGroups) => builtGroups.flatMap((group) => runNativeStressGroup(repoRoot, config, group, deadline)));
  receipts.push(runNativeLifecycleStress(repoRoot, deadline, outputLayout));
  const observedReceipts = receipts.filter((receipt) => receipt.startsWith('OFSTD_STRESS_NATIVE_'));
  const observedLiveness = observedReceipts.every((receipt) => /deadlock=bounded livelock=progress starvation=none/.test(receipt));
  return {
    repetitions: config.nativeRepetitions,
    receipts,
    cleanup: 'verified',
    liveness: observedLiveness ? 'native-observed-bounded-progress-no-starvation' : 'native-observed-liveness-failed',
  };
}

function resolveRunnerPath(repoRoot, path, outputLayout) {
  if (path.startsWith('dist/') || path.startsWith('build/')) return resolveOfslLayoutPath(outputLayout, path);
  return resolve(repoRoot, path);
}

export function verifyForcedTimeoutCleanup(repoRoot, globalDeadline) {
  const tempDir = mkRepoTempDir(repoRoot, ['tests', 'ofstd', 'stress'], 'forced-timeout');
  let timedOut = false;
  try {
    try {
      runChecked({
        executable: process.execPath,
        args: ['-e', 'setTimeout(() => {}, 2000)'],
        cwd: tempDir,
        deadline: Math.min(globalDeadline, createDeadline(250)),
        label: 'stress/forced-timeout-probe',
      });
    } catch (error) {
      timedOut = /timeout/i.test(String(error?.message ?? error));
    }
    assert.equal(timedOut, true, 'forced timeout probe 必须由子进程边界终止');
  } finally {
    cleanupRepoTempDir(repoRoot, tempDir);
  }
  assert.equal(existsSync(tempDir), false, 'forced timeout 后必须 cleanup 临时目录');
  return 'forced-timeout:cleanup-verified';
}
