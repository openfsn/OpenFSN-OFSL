import assert from 'node:assert/strict';
import { closeSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

import {
  loadModulesRegistry,
  loadSdkTargetsRegistry,
} from '../../../scripts/generator/load-sdk-targets.mjs';
import {
  assertMethodExists,
  loadErrorRegistry,
  loadModuleIdlFromManifest,
  validateExpectError,
} from '../../framework/load-idl.mjs';
import { buildAdapterLoaders } from '../../framework/adapters/registry.mjs';
import { createAdapterContext } from '../../framework/adapter-context.mjs';
import { decodeInput } from '../../framework/decode-input.mjs';
import { assertExpect, normalizeError } from '../../framework/assert-expect.mjs';
import { executeMatrixSequence, isSequenceVector, normalizeInvokeResult } from '../../framework/matrix-runner.mjs';
import { cleanupRepoTempDir, mkRepoTempDir } from '../../framework/temp-root.mjs';
import { foundationRuntimeVersions, foundationVectors } from '../foundation-vectors.mjs';
import { runFoundationVectors } from '../core/native-conformance-runner.mjs';
import { resolveRunnerLayout, runnerLayoutArguments } from '../../framework/ofslRunnerLayout.mjs';
import { runCollectionsRuntimeMatrix } from '../../collections/checkRuntimeMatrix.mjs';
import { runExecutionRuntime } from '../../execution/checkRuntime.mjs';
import { runWasmSdkBuildSession } from '../../framework/wasm-sdk-build-session.mjs';
import {
  compileTypeScriptSdkPackage,
  createPreferredTypeScriptEnvironment,
  createTypeScriptCompilationBatch,
  loadManagedTypeScript,
} from '../../../scripts/sdk/build-sdk.mjs';

export const repoRoot = resolve(import.meta.dirname, '../../..');
const ofstdDir = resolve(repoRoot, 'tests/modules/ofstd');
const defaultDeadlineMs = 30 * 60 * 1000;

const ofstdUnitFixtures = {
  foundation: { manifest: 'matrix.manifest.json', vectors: 'vectors/foundation.json', mode: 'foundation' },
  numeric: { manifest: 'numeric.matrix.manifest.json', vectors: 'vectors/numeric.json', mode: 'vectors' },
  math: { manifest: 'math.matrix.manifest.json', vectors: 'vectors/math.json', mode: 'vectors' },
  binary: { manifest: 'binary.matrix.manifest.json', vectors: 'vectors/binary.json', mode: 'vectors' },
  memory_buffer: { manifest: 'memory_buffer.matrix.manifest.json', vectors: 'vectors/memory_buffer.json', mode: 'vectors' },
  text_codec: { manifest: 'text_codec.matrix.manifest.json', vectors: 'vectors/text_codec.json', mode: 'vectors' },
  collections: { manifest: 'collections.matrix.manifest.json', mode: 'collections' },
  time: { manifest: 'time.matrix.manifest.json', vectors: 'vectors/time.json', mode: 'vectors' },
  deterministic_random: {
    manifest: 'deterministic_random.matrix.manifest.json',
    vectors: 'vectors/deterministic-random.json',
    mode: 'vectors',
  },
  atomic: { manifest: 'atomic.matrix.manifest.json', vectors: 'vectors/atomic.json', mode: 'vectors' },
  synchronization: {
    manifest: 'synchronization.matrix.manifest.json',
    vectors: 'vectors/synchronization.json',
    mode: 'vectors',
  },
  execution: { manifest: 'execution.matrix.manifest.json', mode: 'execution' },
  debug: { manifest: 'debug.matrix.manifest.json', vectors: 'vectors/debug.json', mode: 'vectors' },
  text_utils: { manifest: 'text_utils.matrix.manifest.json', vectors: 'vectors/text_utils.json', mode: 'vectors' },
};
const registeredOfstdUnits = loadModulesRegistry().sdkCompositions.ofstd.contractUnits;
const missingOfstdFixtures = registeredOfstdUnits.filter((unit) => !Object.hasOwn(ofstdUnitFixtures, unit));
const staleOfstdFixtures = Object.keys(ofstdUnitFixtures).filter((unit) => !registeredOfstdUnits.includes(unit));
if (missingOfstdFixtures.length || staleOfstdFixtures.length) {
  throw new Error(`OFSTD conformance fixtures must match registry; missing=${missingOfstdFixtures.join(',')} stale=${staleOfstdFixtures.join(',')}`);
}
export const OFSTD_UNITS = Object.freeze(registeredOfstdUnits.map((name) => ({ name, ...ofstdUnitFixtures[name] })));

const vectorUnits = OFSTD_UNITS.filter((unit) => unit.mode === 'vectors');
const buildUnits = OFSTD_UNITS;

export function loadUnitManifest(unit) {
  const manifest = readJson(resolve(ofstdDir, unit.manifest));
  const registry = loadModulesRegistry();
  const sdkSurface = registry.modules?.[unit.name]?.sdkSurface;
  assert.equal(typeof sdkSurface, 'string', `${unit.name} 缺少 registry sdkSurface`);
  return { ...manifest, sdkSurface, sequential: true };
}

export function loadUnitVectors(unit) {
  assert.ok(unit.vectors, `${unit.name} 没有 vectors 路径`);
  const vectors = readJson(resolve(ofstdDir, unit.vectors));
  assert.ok(Array.isArray(vectors), `${unit.name} vectors 必须是数组`);
  return vectors;
}

export function runNodeCommand(args, { deadline, label, logBuild = false }) {
  assert.ok(deadline == null || deadline > Date.now(), `${label} 超过单执行单元 deadline`);
  const descriptors = [];
  let logs;
  let result;
  try {
    if (logBuild) {
      const logDir = mkRepoTempDir(repoRoot, ['tests', 'ofstd'], 'build-log');
      writeFileSync(resolve(logDir, 'README.md'), 'OFSTD 本次构建的原始输出，保留供验收和故障定位。\n', { flag: 'wx' });
      logs = { stdout: resolve(logDir, 'stdout.raw'), stderr: resolve(logDir, 'stderr.raw') };
      descriptors.push(openSync(logs.stdout, 'wx'));
      descriptors.push(openSync(logs.stderr, 'wx'));
      process.stderr.write(`${label} 构建日志 ${JSON.stringify(logs)}\n`);
    }
    const remaining = deadline == null ? undefined : deadline - Date.now();
    assert.ok(remaining === undefined || remaining > 0, `${label} 超过单执行单元 deadline`);
    result = spawnSync(process.execPath, args, {
      cwd: repoRoot,
      encoding: 'utf8',
      shell: false,
      timeout: remaining,
      stdio: logs ? ['ignore', ...descriptors] : 'pipe',
    });
  } finally {
    for (const fd of descriptors) closeSync(fd);
  }
  const output = [result.stdout, result.stderr].filter(Boolean).join('\n').trim();
  const logInfo = logs ? `\n构建日志：stdout=${logs.stdout}\nstderr=${logs.stderr}` : '';
  if (result.error) throw new Error(`${label} 启动失败: ${result.error.message}${logInfo}`, { cause: result.error });
  assert.equal(result.status, 0, `${label} exit=${result.status}${result.signal ? ` signal=${result.signal}` : ''}${output ? `\n${output}` : ''}${logInfo}`);
  return output;
}

export function buildLane(adapter, {
  deadline = null,
  runCommand = runNodeCommand,
  outputLayout = resolveRunnerLayout({ sourceRoot: repoRoot }),
  onWasmSdkBuilt = null,
} = {}) {
  const script = adapter === 'wasm'
    ? 'scripts/wasm/build-module-wasm.mjs'
    : 'scripts/native/build-module-native.mjs';
  const commands = [{
    args: [script, '--modules', buildUnits.map((unit) => unit.name).join(','), ...runnerLayoutArguments(outputLayout.paths)],
    label: `${adapter} OFSTD composition build`,
  }];
  if (adapter === 'wasm') {
    commands.push({
      args: ['scripts/sdk/build-sdk.mjs', '--module', 'ofstd', ...runnerLayoutArguments(outputLayout.paths)],
      label: 'wasm OFSTD TypeScript SDK build',
    });
  }

  let output = '';
  const runBuildCommand = (args, options) => runCommand(args, { ...options, logBuild: true });
  for (const { args, label } of commands) {
    if (onWasmSdkBuilt && args[0] === 'scripts/sdk/build-sdk.mjs') {
      const built = runWasmSdkBuildSession({ repoRoot, outputLayout, buildModule: 'ofstd',
        moduleNames: buildUnits.map((unit) => unit.name), runCommand: runBuildCommand, deadline });
      output = built.output;
      onWasmSdkBuilt(built.session);
      continue;
    }
    output = runBuildCommand(args, { deadline, label });
  }
  return output;
}

export async function runVectorLane(adapter, {
  capture = false,
  deadline = null,
  outputLayout = resolveRunnerLayout({ sourceRoot: repoRoot }),
  adapterLoaders = buildAdapterLoaders({ failOnMissing: true }),
  wasmSdkBuildSession = null,
} = {}) {
  const loader = adapterLoaders[adapter];
  assert.equal(typeof loader, 'function', `registry 未提供 ${adapter} adapter`);
  let compileSdk;
  if (adapter === 'wasm' && !wasmSdkBuildSession) {
    const { toolchain } = createPreferredTypeScriptEnvironment({ root: repoRoot, environment: process.env });
    const typescriptApi = loadManagedTypeScript(toolchain.typescriptRoot);
    const compilationBatch = createTypeScriptCompilationBatch({ typescriptApi });
    compileSdk = (options) => compileTypeScriptSdkPackage({
      generatedRoot: outputLayout.paths.generated,
      ...options,
      toolchain,
      typescriptApi,
      compilationBatch,
    });
  }
  const errorRegistry = loadErrorRegistry(repoRoot);
  const records = new Map();
  const counts = { total: 0, positive: 0, negative: 0, skipped: 0 };
  const skipped = [];

  for (const unit of vectorUnits) {
    const manifest = loadUnitManifest(unit);
    const idlInfo = loadModuleIdlFromManifest(repoRoot, manifest);
    const vectors = loadUnitVectors(unit);
    const tempDir = mkRepoTempDir(repoRoot, ['tests', 'ofstd', adapter], `${unit.name}-${process.pid}`);
    let adapterModule;
    let adapterHandle;
    try {
      adapterModule = await loader();
      adapterHandle = await adapterModule.createAdapter(createAdapterContext({
        repoRoot,
        module: unit.name,
        manifest,
        idlInfo,
        errorRegistry,
        tempDir,
        deadline: deadline ?? Date.now() + defaultDeadlineMs,
        outputLayout,
        ...(compileSdk ? { compileTypeScriptSdkPackage: compileSdk } : {}),
        ...(wasmSdkBuildSession ? { wasmSdkBuildSession } : {}),
      }));
      for (const vector of vectors) {
        if (Array.isArray(vector.skipAdapters) && vector.skipAdapters.includes(adapter)) {
          counts.skipped += 1;
          skipped.push(`${unit.name}/${vector.id}`);
          continue;
        }
        if (isWasmOnlyNegative(vector, adapter)) {
          counts.skipped += 1;
          skipped.push(`${unit.name}/${vector.id}`);
          continue;
        }
        if (isSequenceVector(vector)) {
          for (const step of vector.steps) {
            assertMethodExists(idlInfo, step.method);
            if (step.expect?.error) validateExpectError(unit.name, step.expect.error, idlInfo, errorRegistry);
          }
          // C++ sequence 向量必须启用独立 persistentSequence 会话，避免跨向量句柄与状态污染。
          let sequenceTempDir = null;
          let sequenceHandle = null;
          try {
            if (adapter === 'cpp') {
              sequenceTempDir = mkRepoTempDir(repoRoot, ['tests', 'ofstd', adapter], `${unit.name}-seq-${process.pid}`);
              sequenceHandle = await adapterModule.createAdapter(createAdapterContext({
                repoRoot,
                module: unit.name,
                manifest,
                idlInfo,
                errorRegistry,
                tempDir: sequenceTempDir,
                deadline: deadline ?? Date.now() + defaultDeadlineMs,
                outputLayout,
                persistentSequence: true,
              }));
            }
            const activeHandle = sequenceHandle ?? adapterHandle;
            const actual = await executeMatrixSequence(vector, {
              moduleName: unit.name,
              methodInfoFor: (method) => idlInfo.methods.get(method),
              invoke: async (method, stepInput, effectiveStep) => {
                const result = await activeHandle.invoke(method, stepInput, effectiveStep);
                return normalizeInvokeResult(result);
              },
            });
            const key = `${unit.name}/${vector.id}`;
            if (capture) records.set(key, normalizeParityRecord(actual, vector.steps.at(-1)?.expect));
            counts.total += 1;
            if (vector.steps.some((step) => step.expect?.error)) counts.negative += 1;
            else counts.positive += 1;
          } finally {
            try {
              if (sequenceHandle && adapterModule) await adapterModule.destroyAdapter(sequenceHandle);
            } finally {
              if (sequenceTempDir) cleanupRepoTempDir(repoRoot, sequenceTempDir);
            }
          }
          continue;
        }
        const methodInfo = idlInfo.methods.get(vector.method);
        assertMethodExists(idlInfo, vector.method);
        if (vector.expect?.error) validateExpectError(unit.name, vector.expect.error, idlInfo, errorRegistry);
        const input = decodeInput(vector.input, methodInfo);
        let actual;
        try {
          actual = await adapterHandle.invoke(vector.method, input, vector);
        } catch (error) {
          actual = normalizeError(error, unit.name);
        }
        assertExpect(actual, vector.expect, {
          vectorId: vector.id,
          adapter,
          method: vector.method,
        });
        const key = `${unit.name}/${vector.id}`;
        if (capture) records.set(key, normalizeParityRecord(actual, vector.expect));
        counts.total += 1;
        if (vector.expect?.error) counts.negative += 1;
        else counts.positive += 1;
      }
    } finally {
      try {
        if (adapterHandle && adapterModule) await adapterModule.destroyAdapter(adapterHandle);
      } finally {
        cleanupRepoTempDir(repoRoot, tempDir);
      }
    }
  }

  return { counts, records, skipped };
}

export function runFoundationLane(adapter, {
  deadline = Date.now() + defaultDeadlineMs,
  outputLayout = resolveRunnerLayout({ sourceRoot: repoRoot }),
} = {}) {
  const vectors = foundationVectors;
  const versions = assertFoundationVersionCorpus(vectors);
  if (adapter === 'cpp') {
    runFoundationVectors(repoRoot, vectors, deadline, { generatedRoot: outputLayout.paths.generated });
    return { vectors: vectors.length, ...versions };
  }
  for (const vector of vectors) {
    runNodeCommand(
      [
        'tests/ofstd/check-foundation-runtime.mjs',
        `--adapter=${adapter}`,
        `--id=${vector.id}`,
        ...runnerLayoutArguments(outputLayout.paths),
      ],
      { deadline, label: `${adapter} foundation ${vector.id}` },
    );
  }
  return { vectors: vectors.length, ...versions };
}

export function assertFoundationVersionCorpus(vectors = foundationVectors) {
  const abiVersion = BigInt(foundationRuntimeVersions.abi.encoded);
  const ofstdVersion = BigInt(foundationRuntimeVersions.ofstd.encoded);
  const abiVector = vectors.find((vector) => vector.id === 'abi-version');
  const capabilityVector = vectors.find((vector) => vector.id === 'capability-known');
  assert.equal(BigInt(abiVector?.expect?.version), abiVersion, 'Foundation ABI corpus 与唯一 ABI 版本源漂移');
  assert.equal(BigInt(capabilityVector?.expect?.version), ofstdVersion, 'Foundation capability corpus 与唯一 OFSTD 版本源漂移');
  return { abiVersion: abiVersion.toString(), ofstdVersion: ofstdVersion.toString() };
}

export async function runCollectionsLane(adapter, {
  build = false,
  deadline = Date.now() + defaultDeadlineMs,
  outputLayout = resolveRunnerLayout({ sourceRoot: repoRoot }),
  wasmSdkBuildSession = null,
} = {}) {
  if (wasmSdkBuildSession && adapter === 'wasm') {
    const results = await runCollectionsRuntimeMatrix({ selected: [adapter], buildRequested: build,
      deadline, outputLayout, wasmSdkBuildSession });
    assert.deepEqual(results, [{ checks: 20, suite: 'COLLECTIONS_WASM_RUNTIME' }]);
    return results[0];
  }
  const args = ['tests/collections/checkRuntimeMatrix.mjs', `--adapter=${adapter}`];
  if (build) args.push('--build');
  args.push(...runnerLayoutArguments(outputLayout.paths));
  const output = runNodeCommand(args, { deadline, label: `${adapter} collections runtime` });
  const match = output.match(new RegExp(`(COLLECTIONS_${adapter.toUpperCase()}_RUNTIME) checks=(\\d+) failures=0`))
    ?? output.match(/(COLLECTIONS_TYPED_SDK) checks=(\d+) failures=0/);
  const matrix = output.match(new RegExp(`COLLECTIONS_RUNTIME_MATRIX adapters=${adapter} failures=0`));
  assert.ok(match, `${adapter} collections runtime 未输出 canonical receipt`);
  assert.ok(matrix, `${adapter} collections matrix 未输出 failures=0 receipt`);
  return { checks: Number(match[2]), suite: match[1] };
}

export async function runExecutionLane({
  build = false,
  skipNativeBuild = false,
  skipWasmBuild = false,
  adapters = ['cpp', 'wasm'],
  deadline = Date.now() + defaultDeadlineMs,
  runCommand = runNodeCommand,
  outputLayout = resolveRunnerLayout({ sourceRoot: repoRoot }),
  wasmSdkBuildSession = null,
} = {}) {
  if (wasmSdkBuildSession) {
    const result = await runExecutionRuntime({ skipBuild: build, skipNativeBuild, skipWasmBuild,
      adapters, deadline, outputLayout, wasmSdkBuildSession });
    assert.equal(result, 1);
    return result;
  }
  const args = ['tests/execution/checkRuntime.mjs'];
  if (build) args.push('--skip-build');
  else {
    if (skipNativeBuild) args.push('--skip-native-build');
    if (skipWasmBuild) args.push('--skip-wasm-build');
  }
  args.push(`--adapter=${adapters.join(',')}`);
  args.push(...runnerLayoutArguments(outputLayout.paths));
  const output = runCommand(args, { deadline, label: 'execution active runtime' });
  assert.match(output, /EXECUTION_ACTIVE_SDK runtime=passed/);
  return 1;
}

export function assertActiveTargetBoundary() {
  const registry = loadSdkTargetsRegistry();
  const active = (registry.targets ?? [])
    .filter((target) => target.supportStatus === 'active')
    .map((target) => target.id)
    .sort();
  const frozen = (registry.targets ?? [])
    .filter((target) => target.supportStatus === 'frozen')
    .map((target) => target.id)
    .sort();
  assert.deepEqual(active, ['cpp_sdk', 'ts'], 'active target 必须只包含 TS/C++');
  assert.deepEqual(frozen, [], 'frozen target 注册表漂移');
  return { active, frozen };
}

export function compareRecords(nativeRecords, wasmRecords) {
  const nativeKeys = [...nativeRecords.keys()].sort();
  const wasmKeys = [...wasmRecords.keys()].sort();
  for (const key of nativeKeys) assert.ok(wasmRecords.has(key), `WASM 缺少共同向量: ${key}`);
  let compared = 0;
  let errors = 0;
  for (const key of nativeKeys) {
    const native = nativeRecords.get(key);
    const wasm = wasmRecords.get(key);
    assert.deepEqual(wasm, native, `Native/WASM 结果不一致: ${key}`);
    compared += 1;
    if (native?.error) errors += 1;
  }
  return {
    compared,
    errors,
    wasmOnly: wasmKeys.filter((key) => !nativeRecords.has(key)),
  };
}

function normalizeParityRecord(actual, expect) {
  if (actual && typeof actual === 'object' && 'error' in actual) return actual;
  const matcher = expect?.json;
  // 仅当契约明确采用 $regex/$type 匹配器（如真实单调时钟耗时）且已通过 assertExpect 时，按契约形状对齐比较。
  if (matcher && typeof matcher === 'object' && !Array.isArray(matcher)
      && (Object.hasOwn(matcher, '$regex') || Object.hasOwn(matcher, '$type'))) {
    return { $matchedContract: matcher, $actualType: actual === null ? 'null' : typeof actual };
  }
  return actual;
}

function isWasmOnlyNegative(vector, adapter) {
  return adapter === 'cpp'
    && vector.tags?.includes('wasm')
    && vector.expect?.error?.code === -5;
}

function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}
