// @aiep ofsl-ofstd-v0-2-0-numeric-math-binary-plan#numeric-conformance-delivery
// @aiep ofsl-ofstd-v0-5-0-time-random-plan#feature/conformance
// @aiep ofsl-ofstd-v0-6-0-atomic-synchronization-plan#feature/conformance
// @aiep ofsl-ofstd-v0-7-0-task-thread-plan#feature/conformance
import assert from 'node:assert/strict';
import { runTestProcess } from '../../framework/run-test-process.mjs';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { parseMatrixCli } from '../../framework/matrix-runner.mjs';
import { checkFoundationContract } from './check-foundation.mjs';
import { runFoundationVectors } from '../../ofstd/core/native-conformance-runner.mjs';
import { createOfslOutputLayoutEnvironment } from '../../../scripts/lib/ofsl-output-layout.mjs';
import { resolveRunnerLayout, runnerLayoutArguments } from '../../framework/ofslRunnerLayout.mjs';
import {
  findTargetById,
  loadModulesRegistry,
  loadSdkTargetsRegistry,
} from '../../../scripts/generator/load-sdk-targets.mjs';

const moduleDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(moduleDir, '../../..');
const unitTimeoutMs = 30 * 60 * 1000;

export async function runOfstdMatrix(argv = process.argv.slice(2), {
  runSuite = (entry, options) => entry.handler(options),
} = {}) {
  const runtimeUnits = resolveOfstdRuntimeUnits();
  const sdkMatrix = resolveOfstdSdkMatrix();
  const suites = runtimeUnits.map((entry) => entry.suite);
  const { flags } = parseMatrixCli(argv);
  const outputLayout = resolveRunnerLayout({ sourceRoot: repoRoot, args: argv });
  const layoutEnvironment = createOfslOutputLayoutEnvironment(outputLayout);
  const selectedAdapters = selectActiveAdapters(sdkMatrix, flags);
  const requested = flags.suite ? String(flags.suite).split(',') : suites;
  assert.ok(requested.length > 0, 'OFSTD suite 过滤结果不得为空');
  assert.deepEqual([...new Set(requested)], requested, 'OFSTD suite 不得重复');
  for (const suite of requested) {
    assert.ok(suites.includes(suite), `未知 OFSTD suite: ${suite}`);
  }

  const selected = runtimeUnits.filter((entry) => requested.includes(entry.suite)
    && suiteMatchesGlobalFilters(entry, flags, sdkMatrix.adapters));
  assert.ok(selected.length > 0, 'OFSTD 全局过滤结果不得为空');

  const forwardedArgv = forwardMatrixArgs(argv);
  for (const entry of selected) {
    await runSuite(entry, {
      ...entry,
      argv: forwardedArgv,
      adapters: selectedAdapters,
      outputLayout,
      layoutEnvironment,
    });
  }

  console.log(`[OFSTD SDK runtime matrix] activeTargets=${sdkMatrix.targetIds.join(',')} adapters=${selectedAdapters.join(',')} frozenTargets=${sdkMatrix.frozenTargetIds.join(',')} defaultStarted=none cleanup=verified`);
}

function resolveOfstdSdkMatrix() {
  const modules = loadModulesRegistry();
  const sdkTargets = loadSdkTargetsRegistry();
  const ofstd = modules.sdkCompositions?.ofstd;
  assert.ok(ofstd, 'modules.json 必须登记 sdkCompositions.ofstd');
  assert.ok(Array.isArray(ofstd.sdkTargets) && ofstd.sdkTargets.length > 0, 'OFSTD sdkTargets 不得为空');

  const activeTargets = ofstd.sdkTargets.map((targetId) => {
    const target = findTargetById(sdkTargets, targetId);
    assert.ok(target, `OFSTD sdkTargets 引用了未知 target: ${targetId}`);
    assert.equal(target.supportStatus, 'active', `OFSTD 默认矩阵不得启动非 active target: ${targetId}`);
    assert.equal(typeof target.matrixAdapter, 'string', `OFSTD active target 缺少 matrixAdapter: ${targetId}`);
    return target;
  });
  const adapters = activeTargets.map((target) => target.matrixAdapter);
  assert.equal(new Set(adapters).size, adapters.length, 'OFSTD active target 不得共享同一 matrix adapter');

  const frozenTargets = (sdkTargets.targets ?? []).filter((target) => target.supportStatus === 'frozen');
  const frozenAdapters = frozenTargets.map((target) => target.matrixAdapter).filter(Boolean);
  assert.equal(
    adapters.some((adapter) => frozenAdapters.includes(adapter)),
    false,
    'OFSTD active 与 frozen target 不得复用同一默认 adapter',
  );
  return {
    targetIds: activeTargets.map((target) => target.id),
    adapters,
    frozenTargetIds: frozenTargets.map((target) => target.id),
  };
}

function selectActiveAdapters(sdkMatrix, flags) {
  if (!flags.adapter) return sdkMatrix.adapters;
  const requested = String(flags.adapter);
  assert.ok(sdkMatrix.adapters.includes(requested), `OFSTD matrix adapter 必须对应 active target: ${requested}`);
  return [requested];
}

function runFoundationRuntimeMatrix({ argv, adapters, outputLayout, layoutEnvironment }) {
  if (argv.includes('--build')) {
    runFoundationWasmBuild(outputLayout, layoutEnvironment);
  }
  const count = checkFoundationContract();
  console.log(`[OFSTD Foundation vectors] ${count} shared positive/negative vectors passed`);
  const vectors = JSON.parse(readFileSync(new URL('./vectors/foundation.json', import.meta.url), 'utf8'))
    .filter((vector) => matchesVectorFilters(vector, argv));
  assert.ok(vectors.length > 0, 'Foundation runtime matrix 过滤后没有 vector');
  for (const adapter of adapters) {
    assert.ok(
      vectors.some((vector) => (vector.adapters ?? adapters).includes(adapter)),
      `Foundation vectors 未覆盖 active matrix adapter: ${adapter}`,
    );
  }
  if (adapters.includes('cpp')) {
    runFoundationVectors(repoRoot, vectors, Date.now() + unitTimeoutMs, { generatedRoot: outputLayout.paths.generated });
    for (const vector of vectors) console.log(`[OFSTD SDK runtime] foundation/${vector.id}/cpp passed`);
  }
  for (const vector of vectors) {
    for (const adapter of adapters) {
      if (adapter === 'cpp') continue;
      if (!(vector.adapters ?? adapters).includes(adapter)) continue;
      const before = snapshotTempEntries([''], 'ofstd-foundation-native-x86');
      try {
        const result = runTestProcess(process.execPath, [
          'tests/ofstd/check-foundation-runtime.mjs',
          `--adapter=${adapter}`,
          `--id=${vector.id}`,
          ...runnerLayoutArguments(outputLayout.paths),
        ], {
          cwd: repoRoot,
          encoding: 'utf8',
          shell: false,
          timeout: unitTimeoutMs,
          env: layoutEnvironment,
        });
        const output = `${result.stdout ?? ''}${result.stderr ?? ''}`.trim();
        if (output) console.log(output);
        if (result.error) throw result.error;
        assert.equal(result.status, 0, `Foundation ${vector.id}/${adapter} runtime exit=${result.status}`);
        console.log(`[OFSTD SDK runtime] foundation/${vector.id}/${adapter} passed`);
      } finally {
        assertNoNewTempEntries(before, [''], 'ofstd-foundation-native-x86', `foundation/${vector.id}/${adapter}`);
      }
    }
  }
}

function runFoundationWasmBuild(outputLayout, layoutEnvironment) {
  const result = runTestProcess(process.execPath, [
    'scripts/wasm/build-module-wasm.mjs', '--module', 'foundation',
    ...runnerLayoutArguments(outputLayout.paths),
  ], {
    cwd: repoRoot,
    encoding: 'utf8',
    shell: false,
    env: layoutEnvironment,
  });
  const output = `${result.stdout ?? ''}${result.stderr ?? ''}`.trim();
  if (output) console.log(output);
  if (result.error) throw result.error;
  assert.equal(result.status, 0, `Foundation WASM build exit=${result.status}`);
}

function runExecutionRuntimeMatrix({ argv, adapters, outputLayout, layoutEnvironment }) {
  for (const adapter of adapters) {
    const before = snapshotTempEntries([''], 'execution-runtime-');
    try {
      const result = runTestProcess(process.execPath, [
        'tests/execution/checkRuntime.mjs',
        ...argv,
        ...runnerLayoutArguments(outputLayout.paths),
        `--adapter=${adapter}`,
      ], {
        cwd: resolve(moduleDir, '../../..'),
        stdio: ['ignore', 'inherit', 'inherit'],
        shell: false,
        timeout: unitTimeoutMs,
        env: layoutEnvironment,
      });
      if (result.error) throw result.error;
      assert.equal(result.status, 0, `Execution runtime matrix/${adapter} exit=${result.status}`);
    } finally {
      assertNoNewTempEntries(before, [''], 'execution-runtime-', `execution/${adapter}`);
    }
  }
}

function runIsolatedSuiteMatrix({ manifestFile, argv, adapters, outputLayout, layoutEnvironment }) {
  let scheduledAdapters = 0;
  for (const adapter of adapters) {
    if (!adapterHasSelectedVector(manifestFile, argv, adapter)) continue;
    scheduledAdapters += 1;
    const before = snapshotTempEntries(['tests', 'matrix'], 'ofsl-matrix-');
    try {
      const result = runTestProcess(process.execPath, [
        'tests/framework/matrix-runner.mjs',
        'ofstd',
        `--manifest-file=${manifestFile}`,
        ...argv,
        ...runnerLayoutArguments(outputLayout.paths),
        `--adapter=${adapter}`,
      ], {
        cwd: repoRoot,
        encoding: 'utf8',
        shell: false,
        timeout: unitTimeoutMs,
        env: layoutEnvironment,
      });
      const output = `${result.stdout ?? ''}${result.stderr ?? ''}`.trim();
      if (output) console.log(output);
      if (result.error) throw result.error;
      assert.equal(result.status, 0, `${manifestFile}/${adapter} matrix exit=${result.status}`);
      console.log(`[OFSTD SDK runtime] ${manifestFile}/${adapter} passed cleanup=verified`);
    } finally {
      assertNoNewTempEntries(before, ['tests', 'matrix'], 'ofsl-matrix-', `${manifestFile}/${adapter}`);
    }
  }
  assert.ok(scheduledAdapters > 0, `${manifestFile}: 过滤后没有可执行的 active adapter/vector 配对`);
}

function runDebugRuntimeMatrix({ manifestFile, argv, adapters, outputLayout, layoutEnvironment }) {
  let scheduledAdapters = 0;
  for (const adapter of adapters) {
    if (!adapterHasSelectedVector(manifestFile, argv, adapter)) continue;
    scheduledAdapters += 1;
    const before = snapshotTempEntries(['tests', 'debug'], 'debug-runtime-');
    try {
      const result = adapter === 'cpp'
        ? runTestProcess(process.execPath, [
          'tests/debug/checkRuntime.mjs',
          ...argv,
          ...runnerLayoutArguments(outputLayout.paths),
          '--adapter=cpp',
        ], {
          cwd: repoRoot,
          encoding: 'utf8',
          shell: false,
          timeout: unitTimeoutMs,
          env: layoutEnvironment,
        })
        : runTestProcess(process.execPath, [
          'tests/framework/matrix-runner.mjs',
          'ofstd',
          `--manifest-file=${manifestFile}`,
          ...argv,
          ...runnerLayoutArguments(outputLayout.paths),
          `--adapter=${adapter}`,
        ], {
          cwd: repoRoot,
          encoding: 'utf8',
          shell: false,
          timeout: unitTimeoutMs,
          env: layoutEnvironment,
        });
      const output = `${result.stdout ?? ''}${result.stderr ?? ''}`.trim();
      if (output) console.log(output);
      if (result.error) throw result.error;
      assert.equal(result.status, 0, `Debug runtime matrix/${adapter} exit=${result.status}`);
    } finally {
      assertNoNewTempEntries(before, ['tests', 'debug'], 'debug-runtime-', `debug/${adapter}`);
    }
  }
  assert.ok(scheduledAdapters > 0, `${manifestFile}: 过滤后没有可执行的 active adapter/vector 配对`);
}

function forwardMatrixArgs(argv) {
  const forwarded = [];
  const pairOptions = new Set(['--output-root', '--mode', '--candidate-id', '--output-target', '--suite', '--manifest-file', '--adapter']);
  const excluded = new Set(['--output-root', '--mode', '--candidate-id', '--output-target', '--suite', '--manifest-file', '--adapter']);
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    const separator = argument.indexOf('=');
    const option = separator < 0 ? argument : argument.slice(0, separator);
    if (excluded.has(option)) {
      if (separator < 0 && pairOptions.has(option)) index += 1;
      continue;
    }
    if (argument.startsWith('--')) forwarded.push(argument);
  }
  return forwarded;
}

export function resolveOfstdSuiteManifest(suite) {
  return resolveOfstdRuntimeUnits().find((entry) => entry.suite === suite)?.manifestFile
    ?? assert.fail(`OFSTD suite 缺少 modules.json contract unit 映射: ${suite}`);
}

export function resolveOfstdRuntimeUnits(
  registry = loadModulesRegistry(),
  aggregate = JSON.parse(readFileSync(new URL('./matrix.manifest.json', import.meta.url), 'utf8')),
) {
  const ofstd = registry.sdkCompositions?.ofstd;
  assert.ok(ofstd, 'modules.json 必须登记 sdkCompositions.ofstd');
  assert.ok(Array.isArray(ofstd.contractUnits) && ofstd.contractUnits.length > 0, 'OFSTD contractUnits 不得为空');

  const entries = ofstd.contractUnits.map((moduleName) => {
    const profile = registry.modules?.[moduleName];
    assert.ok(profile, `OFSTD contract unit 缺少 modules.json module profile: ${moduleName}`);
    const moduleSuites = profile.matrix?.suites;
    assert.ok(Array.isArray(moduleSuites) && moduleSuites.length === 1, `OFSTD module profile suite 必须唯一: ${moduleName}`);
    const suite = moduleSuites[0];
    assert.equal(typeof suite, 'string', `OFSTD module profile suite 必须是字符串: ${moduleName}`);
    const manifestFile = moduleName === 'foundation' ? 'matrix.manifest.json' : `${moduleName}.matrix.manifest.json`;
    const handler = moduleName === 'foundation'
      ? runFoundationRuntimeMatrix
      : moduleName === 'collections'
        ? runCollectionsRuntimeMatrix
        : moduleName === 'execution'
          ? runExecutionRuntimeMatrix
        : moduleName === 'debug'
          ? runDebugRuntimeMatrix
          : runIsolatedSuiteMatrix;
    return { moduleName, suite, manifestFile, handler };
  });

  const suites = entries.map((entry) => entry.suite);
  assert.equal(new Set(suites).size, suites.length, 'OFSTD contract unit suite 不得重复');
  assert.deepEqual(ofstd.matrix?.suites, suites, 'modules.json matrix suites 必须是 contractUnits 的派生一致性字段');
  assert.deepEqual(aggregate?.suites, suites, 'OFSTD aggregate manifest 必须与 modules.json contractUnits 一致');
  return entries;
}

function runCollectionsRuntimeMatrix({ argv, adapters, outputLayout, layoutEnvironment }) {
  for (const adapter of adapters) {
    const before = snapshotTempEntries(['tests', 'collections'], 'runtime-matrix-');
    try {
      const result = runTestProcess(process.execPath, [
        'tests/collections/checkRuntimeMatrix.mjs',
        ...argv,
        ...runnerLayoutArguments(outputLayout.paths),
        `--adapter=${adapter}`,
      ], {
        cwd: repoRoot,
        encoding: 'utf8',
        shell: false,
        timeout: unitTimeoutMs,
        env: layoutEnvironment,
      });
      const output = `${result.stdout ?? ''}${result.stderr ?? ''}`.trim();
      if (output) console.log(output);
      if (result.error) throw result.error;
      assert.equal(result.status, 0, `Collections runtime matrix/${adapter} exit=${result.status}`);
    } finally {
      assertNoNewTempEntries(before, ['tests', 'collections'], 'runtime-matrix-', `collections/${adapter}`);
    }
  }
}

function matchesVectorFilters(vector, argv) {
  const id = argv.find((arg) => arg.startsWith('--id='))?.slice('--id='.length);
  const tag = argv.find((arg) => arg.startsWith('--tag='))?.slice('--tag='.length);
  return (!id || vector.id === id) && (!tag || vector.tags?.includes(tag));
}

function adapterHasSelectedVector(manifestFile, argv, adapter) {
  const manifest = JSON.parse(readFileSync(new URL(`./${manifestFile}`, import.meta.url), 'utf8'));
  const vectorPath = resolve(moduleDir, 'vectors', `${manifest.module}.json`);
  if (!existsSync(vectorPath)) return true;
  const vectors = JSON.parse(readFileSync(vectorPath, 'utf8'));
  return vectors
    .filter((vector) => matchesVectorFilters(vector, argv))
    .some((vector) => !(vector.skipAdapters ?? []).includes(adapter)
      && (!vector.adapters || vector.adapters.includes(adapter)));
}

function snapshotTempEntries(segments, prefix) {
  const parent = resolve(repoRoot, 'temp', ...segments);
  if (!existsSync(parent)) return new Set();
  return new Set(readdirSync(parent).filter((entry) => entry.startsWith(prefix)));
}

function assertNoNewTempEntries(before, segments, prefix, label) {
  const after = snapshotTempEntries(segments, prefix);
  const leaked = [...after].filter((entry) => !before.has(entry));
  assert.deepEqual(leaked, [], `${label}: runtime temp cleanup failed: ${leaked.join(', ')}`);
}

function suiteMatchesGlobalFilters(entry, flags, activeAdapters) {
  const { suite, manifestFile } = entry;
  const hasVectorFilter = Boolean(flags.id || flags.tag);
  const hasAdapterFilter = Boolean(flags.adapter);
  if (!hasVectorFilter && !hasAdapterFilter) return true;

  const manifest = suite === 'foundation'
    ? { tier1: activeAdapters, tier2: [] }
    : JSON.parse(readFileSync(new URL(`./${manifestFile}`, import.meta.url), 'utf8'));
  if (hasAdapterFilter && ![...(manifest.tier1 ?? []), ...(manifest.tier2 ?? [])].includes(String(flags.adapter))) {
    return false;
  }
  if (!hasVectorFilter) return true;

  if (suite === 'foundation') {
    const vectors = JSON.parse(readFileSync(new URL('./vectors/foundation.json', import.meta.url), 'utf8'));
    return vectors.some((vector) => matchesVectorFilters(vector, [
      ...(flags.id ? [`--id=${flags.id}`] : []),
      ...(flags.tag ? [`--tag=${flags.tag}`] : []),
    ]));
  }

  if (suite === 'collections') {
    if (flags.id && String(flags.id) !== 'resource-runtime') return false;
    if (flags.tag && !['resource', 'stateful', 'collections'].includes(String(flags.tag))) return false;
    return true;
  }
  if (suite === 'execution') {
    if (flags.id && String(flags.id) !== 'runtime-smoke') return false;
    if (flags.tag && !['execution', 'runtime', 'stateful'].includes(String(flags.tag))) return false;
    return true;
  }

  const vectors = JSON.parse(readFileSync(new URL(`./vectors/${suite}.json`, import.meta.url), 'utf8'));
  return vectors.some((vector) => {
    if (flags.id && vector.id !== String(flags.id)) return false;
    if (flags.tag && !vector.tags?.includes(String(flags.tag))) return false;
    return true;
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await runOfstdMatrix();
}
