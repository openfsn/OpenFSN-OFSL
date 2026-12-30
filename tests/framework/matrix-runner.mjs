// 矩阵测试主 Runner：读 manifest + vectors + IDL，经 node:test 编排 tier adapter。
import assert from 'node:assert/strict';
import { readFileSync, existsSync, lstatSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { basename, dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { test, after } from 'node:test';

import { loadModuleIdlFromManifest, loadErrorRegistry, assertMethodExists, validateExpectError } from './load-idl.mjs';
import { decodeInput } from './decode-input.mjs';
import { assertExpect, normalizeError } from './assert-expect.mjs';
import { buildAdapterLoaders, listMissingAdapters } from './adapters/registry.mjs';
import { createAdapterContext, resolveAdapterPermissionRequirements } from './adapter-context.mjs';
import { mkRepoTempDir, mkRepoTempDirIn } from './temp-root.mjs';
import { resolveRunnerLayout, runnerLayoutArguments } from './ofslRunnerLayout.mjs';
import { runWasmSdkBuildSession } from './wasm-sdk-build-session.mjs';
import { assertOwnedPath } from '../../scripts/fs/assert-owned-path.mjs';
import {
  assertRequiredEvidenceRows,
  normalizeExecutionTarget,
  readMatrixEvidenceRows,
  resolveMatrixCliExecutionTarget,
  vectorMatchesExecutionTarget,
} from '../../scripts/matrix/target-matrix.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
export const repoRoot = resolve(__dirname, '../..');
const DEFAULT_ERROR_REGISTRY = loadErrorRegistry(repoRoot);
const OFSN_ERR_PERMISSION_DENIED = DEFAULT_ERROR_REGISTRY.globalByName.get('OFSN_ERR_PERMISSION_DENIED');
if (!Number.isInteger(OFSN_ERR_PERMISSION_DENIED)) {
  throw new Error('ofsl/registry/errors.json 缺少全局错误码 OFSN_ERR_PERMISSION_DENIED');
}
const BUILD_SCRIPT_MAX_BUFFER = 16 * 1024 * 1024;

const REGISTRY_ADAPTER_LOADERS = buildAdapterLoaders();

/**
 * 解析 CLI 参数。
 * @param {string[]} argv
 */
export function parseMatrixCli(argv) {
  const positional = [];
  const flags = {};
  for (const arg of argv) {
    if (arg.startsWith('--')) {
      const eq = arg.indexOf('=');
      if (eq >= 0) {
        flags[arg.slice(2, eq)] = arg.slice(eq + 1);
      } else {
        flags[arg.slice(2)] = true;
      }
    } else {
      positional.push(arg);
    }
  }
  return { positional, flags };
}

/**
 * 运行模块矩阵测试（注册 node:test 用例）。
 * @param {string} moduleDir 绝对路径 tests/modules/<module>
 * @param {{ argv?: string[], exit?: boolean, manifestFile?: string, buildSdk?: boolean, assertArtifacts?: (context: { module: string, manifest: Record<string, unknown>, buildRequested: boolean }) => void, materializeInput?: (context: { moduleName: string, vector: Record<string, unknown>, step?: Record<string, unknown>, method: string, methodInfo: Record<string, unknown>, rawInput: unknown }) => unknown }} [options]
 * `assertArtifacts` 固定在可选 build 完成后、IDL 与 adapter 解析前执行，供模块入口 fail-closed。`materializeInput` 在输入解码前构造模块测试数据；其返回值仍由同一个 `decodeInput` 处理。
 */
export async function runModuleMatrix(moduleDir, options = {}) {
  const argv = options.argv ?? process.argv.slice(2);
  if (options.materializeInput !== undefined && typeof options.materializeInput !== 'function') {
    throw new TypeError('matrix materializeInput 必须是函数');
  }
  const { flags } = parseMatrixCli(argv);
  const rawAdapterDeadline = flags['adapter-deadline-ms'];
  const adapterDeadlineMs = rawAdapterDeadline === undefined ? undefined : Number(rawAdapterDeadline);
  if (rawAdapterDeadline !== undefined && (typeof rawAdapterDeadline !== 'string'
      || !Number.isSafeInteger(adapterDeadlineMs) || adapterDeadlineMs <= 0 || adapterDeadlineMs > 2147483647)) {
    throw new Error('--adapter-deadline-ms 须为 1..2147483647 范围内的正整数毫秒值');
  }
  const outputLayout = resolveRunnerLayout({ sourceRoot: repoRoot, args: argv });

  const manifestPath = resolve(moduleDir, options.manifestFile ?? 'matrix.manifest.json');
  assert.ok(existsSync(manifestPath), `缺少 manifest: ${manifestPath}`);
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  const moduleName = manifest.module;
  assert.equal(typeof moduleName, 'string');
  if (manifest.execution && adapterDeadlineMs !== undefined) {
    throw new Error('--adapter-deadline-ms 仅适用于使用 AdapterContext 的普通模块矩阵');
  }

  if (manifest.execution === 'ofstd') {
    // 子进程打破 aggregate 入口回引本 Runner 的 ESM top-level await 环，仍只执行唯一 check-matrix。
    const childArgs = argv[0] === basename(moduleDir) ? argv.slice(1) : argv;
    runNodeScript(
      'tests/modules/ofstd/check-matrix.mjs',
      childArgs,
    );
    return { execution: 'ofstd', status: 'pass' };
  }
  if (manifest.execution === 'crypto') {
    // crypto 组合矩阵委托至独立聚合入口，逐一运行拆分后的全部核心加密单元。
    const childArgs = argv[0] === basename(moduleDir) ? argv.slice(1) : argv;
    const result = runNodeScript(
      'tests/modules/crypto/check-matrix.mjs',
      childArgs,
    );
    if (result.stdout) process.stdout.write(result.stdout);
    return { execution: 'crypto', status: 'pass' };
  }

  if (flags.build && manifest.build) {
    // WASM adapter 首次使用时由正式 session producer 编译，避免 --build 再先编译一次。
    const deferWasmSdk = !manifest.execution && (!flags.adapter || flags.adapter === 'wasm')
      && [...(manifest.tier1 ?? []), ...(manifest.tier2 ?? [])].includes('wasm');
    runBuildSteps(manifest.build, moduleName, deferWasmSdk ? { ...options, buildSdk: false } : options, outputLayout);
  }
  if (manifest.execution === 'foundation') {
    runFoundationMatrix(moduleDir, manifest, flags);
    return { execution: 'foundation', status: 'pass' };
  }
  options.assertArtifacts?.({
    module: moduleName,
    manifest,
    buildRequested: Boolean(flags.build),
  });

  const idlInfo = loadModuleIdlFromManifest(repoRoot, manifest);
  assert.equal(idlInfo.moduleName, moduleName, 'manifest.module 与 IDL module 不一致');
  const declaredMaterializer = await loadManifestInputMaterializer(moduleDir, manifest);
  if (declaredMaterializer && options.materializeInput) {
    assert.equal(declaredMaterializer, options.materializeInput,
      'matrix module driver 的 materializeInput 必须与 manifest.inputMaterializer 指向同一导出');
  }
  const materializeInput = options.materializeInput ?? declaredMaterializer;
  const errorRegistry = loadErrorRegistry(repoRoot);
  const adapterLoaders = buildManifestAdapterLoaders(manifest);

  const suiteFilter = flags.suite ? String(flags.suite).split(',') : manifest.suites;
  const adapterFilter = flags.adapter ? [String(flags.adapter)] : null;
  const idFilter = flags.id ? String(flags.id) : null;
  const tagFilter = flags.tag ? String(flags.tag) : null;

  const tier1 = manifest.tier1 ?? [];
  const tier2 = manifest.tier2 ?? [];
  assert.ok(Array.isArray(tier1) && tier1.length > 0, 'matrix manifest 必须至少注册一个 tier1 adapter');
  assert.ok(Array.isArray(tier2), 'matrix manifest.tier2 必须是数组');
  assert.equal(new Set([...tier1, ...tier2]).size, tier1.length + tier2.length, 'matrix manifest adapter 不得重复注册');
  const requiredAdapters = [...new Set([...tier1, ...tier2])];
  const missingAdapters = listMissingAdapters(requiredAdapters, adapterLoaders);
  assert.equal(
    missingAdapters.length,
    0,
    `manifest 引用的 adapter 未在 sdk-targets 注册表或 localAdapters 中发现: ${missingAdapters.join(', ')}`,
  );
  const adaptersToRun = [
    ...tier1.map((name) => ({ name, tier: 1 })),
    ...tier2.map((name) => ({ name, tier: 2 })),
  ].filter(({ name }) => !adapterFilter || adapterFilter.includes(name));
  assert.ok(adaptersToRun.length > 0, `过滤后没有匹配的 matrix adapter: ${adapterFilter?.join(', ') ?? ''}`);
  assert.ok(Array.isArray(suiteFilter) && suiteFilter.length > 0, 'matrix suite 过滤结果不得为空');

  const loadedVectors = loadVectors(moduleDir, suiteFilter, idFilter, tagFilter);
  assert.ok(loadedVectors.length > 0, '过滤后没有匹配的 matrix vector');
  const deadlineVectors = Object.hasOwn(manifest, 'vectorAdapterDeadlinesMs')
    ? loadVectors(moduleDir, manifest.suites)
    : loadedVectors;
  const vectorAdapterDeadlines = resolveVectorAdapterDeadlines(manifest, deadlineVectors, requiredAdapters);
  const executionTarget = options.executionTarget
    ? normalizeExecutionTarget(options.executionTarget)
    : resolveMatrixCliExecutionTarget(flags);
  const validateRequiredEvidence = shouldValidateRequiredEvidence(flags, options);
  if (validateRequiredEvidence && manifest.requiredEvidenceRows !== undefined && options.evidenceRows !== undefined) {
    throw new Error('required evidence rows 禁止注入内存对象，必须通过受限 evidence-file 读回 receipt');
  }
  const evidenceFile = options.evidenceFile ?? flags['evidence-file'];
  const evidenceRows = options.evidenceRows
    ?? (evidenceFile ? readMatrixEvidenceRows(repoRoot, String(evidenceFile), { module: moduleName }) : []);
  const evidenceCounts = validateRequiredEvidence && manifest.requiredEvidenceRows !== undefined
    ? assertRequiredEvidenceRows(manifest.requiredEvidenceRows, evidenceRows)
    : { pass: 0, blocked: 0 };
  const matrixStatus = evidenceCounts.blocked > 0 ? 'blocked' : 'pass';
  let scheduledTestCount = 0;
  for (const vector of loadedVectors) {
    if (isSequenceVector(vector)) {
      for (const step of vector.steps) {
        assertMethodExists(idlInfo, step.method);
        if (step.expect?.error) {
          validateExpectError(moduleName, step.expect.error, idlInfo, errorRegistry);
        }
      }
    } else {
      assertMethodExists(idlInfo, vector.method);
      if (vector.expect?.error) {
        validateExpectError(moduleName, vector.expect.error, idlInfo, errorRegistry);
      }
    }
  }

  // 每个目标匹配的向量只物化一次，所有 adapter 共用同一输入和原有 decode/assert 路径。
  const vectors = typeof materializeInput === 'function'
    ? loadedVectors.map((vector) => (vectorMatchesExecutionTarget(vector, executionTarget)
      ? materializeVectorInputs(vector, moduleName, idlInfo, materializeInput)
      : vector))
    : loadedVectors;

  const coverageTempRoot = process.env.OFSL_COVERAGE_TEMP_ROOT?.trim();
  const tempDir = coverageTempRoot
    ? mkRepoTempDirIn(repoRoot, coverageTempRoot, `ofsl-matrix-${moduleName}`)
    : mkRepoTempDir(repoRoot, ['tests', 'matrix'], `ofsl-matrix-${moduleName}`);
  const ctx = createAdapterContext({
    repoRoot,
    module: moduleName,
    manifest,
    idlInfo,
    errorRegistry,
    tempDir,
    outputLayout,
    // 单次适配器阶段共用绝对截止；SQLite 等模块的业务时限由原向量控制。
    ...(adapterDeadlineMs === undefined ? {} : { deadline: Date.now() + adapterDeadlineMs }),
  });

  /** @type {Map<string, { createAdapter: Function, destroyAdapter: Function, handle?: unknown }>} */
  const adapterCache = new Map();
  /** @type {Map<string, Promise<{ createAdapter: Function, destroyAdapter: Function, handle?: unknown }>>} */
  const adapterPromises = new Map();

  let wasmSdkBuildSessionPromise;
  async function ensureWasmSdkBuildSession(adapterName) {
    if (adapterName !== 'wasm') return;
    // 同一 matrix 共享成功来源或原始失败，隔离生命周期不另启 producer。
    wasmSdkBuildSessionPromise ??= Promise.resolve().then(() => runWasmSdkBuildSession({ repoRoot, outputLayout,
      buildModule: moduleName, moduleNames: [moduleName],
      runCommand: ([script, ...args]) => runNodeScript(script, args),
    }));
    ctx.wasmSdkBuildSession = (await wasmSdkBuildSessionPromise).session;
  }

  async function getAdapter(adapterName) {
    if (adapterCache.has(adapterName)) {
      return adapterCache.get(adapterName);
    }
    if (!adapterPromises.has(adapterName)) {
      const pending = (async () => {
        const loader = adapterLoaders[adapterName];
        if (!loader) throw new Error(`未知 adapter: ${adapterName}`);
        const mod = await loader();
        await ensureWasmSdkBuildSession(adapterName);
        const handle = await mod.createAdapter(ctx);
        const entry = { ...mod, handle };
        adapterCache.set(adapterName, entry);
        return entry;
      })();
      adapterPromises.set(adapterName, pending);
    }
    return adapterPromises.get(adapterName);
  }

  async function createIsolatedAdapter(adapterName, { persistentSequence = false, deadlineOverrideMs } = {}) {
    const loader = adapterLoaders[adapterName];
    if (!loader) throw new Error(`未知 adapter: ${adapterName}`);
    const mod = await loader();
    await ensureWasmSdkBuildSession(adapterName);
    const isolatedTempDir = mkRepoTempDirIn(repoRoot, tempDir, `isolated-${adapterName}`);
    const deadline = resolveScopedAdapterDeadline(ctx.deadline, deadlineOverrideMs);
    const handle = await mod.createAdapter({
      ...ctx,
      ...(deadline === undefined ? {} : { deadline }),
      tempDir: isolatedTempDir,
      ...(persistentSequence ? { persistentSequence: true } : {}),
    });
    return { ...mod, handle };
  }

  after(async () => {
    for (const entry of adapterCache.values()) {
      if (entry.destroyAdapter && entry.handle) {
        await entry.destroyAdapter(entry.handle);
      }
    }
    // coverage owner 会在 c8 完成报告后统一删除工作根；此处必须保留已执行 SDK 源文件供 c8 解析。
    if (!coverageTempRoot) rmSync(tempDir, { recursive: true, force: true });
  });

  for (const vector of vectors) {
    if (!vectorMatchesExecutionTarget(vector, executionTarget)) continue;
    const skip = new Set(vector.skipAdapters ?? []);
    const methodInfo = idlInfo.methods.get(vector.method);

    for (const { name: adapterName, tier } of adaptersToRun) {
      if (skip.has(adapterName)) continue;
      if (vector.adapters && !vector.adapters.includes(adapterName)) continue;
      if (adapterFilter && !adapterFilter.includes(adapterName)) continue;

      scheduledTestCount += 1;

      const testName = `${moduleName}/${vector.id}/${adapterName}`;
      const testOptions = { tier: tier === 2 ? 'tier-2' : 'tier-1' };
      if (manifest.sequential) {
        testOptions.concurrency = false;
      }
      test(testName, testOptions, async () => {
        const decodedInput = isSequenceVector(vector)
          ? null
          : decodeInput(vector.input, methodInfo);
        const effectiveVector = isSequenceVector(vector)
          ? vector
          : withDefaultPermissionContext(vector, methodInfo, decodedInput);
        const statelessWasm = adapterName === 'wasm' && vector.stateless;
        const persistentCppSequence = adapterName === 'cpp' && isSequenceVector(vector);
        const deadlineOverrideMs = vectorAdapterDeadlines.get(vector.id)?.get(adapterName);
        const isolated = persistentCppSequence || (!statelessWasm
          && (vector.lifecycle?.destroyHandleBeforeCall || vector.lifecycle?.destroyHandleAfterSuccess));
        let adapterEntry;
        try {
          if (!statelessWasm) {
            adapterEntry = isolated
              ? await createIsolatedAdapter(adapterName, {
                persistentSequence: persistentCppSequence,
                deadlineOverrideMs,
              })
              : await getAdapter(adapterName);
          }

          let actual;
          if (adapterName === 'wasm' && vector.stateless) {
            const first = await createIsolatedAdapter(adapterName);
            let second;
            try {
              second = await createIsolatedAdapter(adapterName);
              assert.notEqual(first.handle, second.handle, `${testName}: WASM 独立实例不得共享 adapter 句柄`);
              const firstActual = await invokeAdapter(first, effectiveVector, decodedInput, moduleName);
              const secondActual = await invokeAdapter(second, effectiveVector, decodedInput, moduleName);
              assert.deepEqual(firstActual, secondActual, `${testName}: 两个独立 WASM 实例结果不一致`);
              actual = firstActual;
            } finally {
              if (second?.destroyAdapter && second.handle) await second.destroyAdapter(second.handle);
              if (first.destroyAdapter && first.handle) await first.destroyAdapter(first.handle);
            }
          } else {
            actual = isSequenceVector(vector)
              ? await executeMatrixSequence(vector, {
                moduleName,
                methodInfoFor: (method) => idlInfo.methods.get(method),
                invoke: (method, input, step) => invokeAdapter(adapterEntry, step, input, moduleName),
              })
              : await invokeAdapter(adapterEntry, effectiveVector, decodedInput, moduleName);
          }

          if (!isSequenceVector(vector)) {
            assertExpect(actual, effectiveVector.expect, {
              vectorId: effectiveVector.id,
              adapter: adapterName,
              method: effectiveVector.method,
            });
          }
        } finally {
          if (isolated && adapterEntry?.destroyAdapter && adapterEntry?.handle) {
            await adapterEntry.destroyAdapter(adapterEntry.handle);
          }
        }
      });
    }
  }

  assert.ok(scheduledTestCount > 0, '过滤后没有可执行的 matrix vector/adapter 配对');
  return { status: matrixStatus, evidence: evidenceCounts, vectorCount: vectors.length, scheduledTestCount, adapterCache };
}

function materializeVectorInputs(vector, moduleName, idlInfo, materializeInput) {
  if (isSequenceVector(vector)) {
    return {
      ...vector,
      steps: vector.steps.map((step) => ({
        ...step,
        input: materializeInput({
          moduleName,
          vector,
          step,
          method: step.method,
          methodInfo: idlInfo.methods.get(step.method),
          rawInput: step.input,
        }),
      })),
    };
  }
  return {
    ...vector,
    input: materializeInput({
      moduleName,
      vector,
      method: vector.method,
      methodInfo: idlInfo.methods.get(vector.method),
      rawInput: vector.input,
    }),
  };
}

export function matrixResultExitCode(result, flags = {}) {
  if (result?.status === 'pass' || (result?.status === 'blocked' && flags['allow-blocked-evidence'] === true)) return 0;
  if (result?.status === 'blocked') return 3;
  return 1;
}

export function shouldValidateRequiredEvidence(flags = {}, options = {}) {
  return Boolean(flags['final-aggregate'] || flags['evidence-file'] || options.finalAggregate || options.evidenceFile);
}

function runFoundationMatrix(moduleDir, manifest, flags) {
  const suiteFilter = flags.suite ? String(flags.suite).split(',') : manifest.suites;
  assert.ok(Array.isArray(suiteFilter) && suiteFilter.length > 0, 'OFSTD Foundation suite 过滤结果不得为空');
  assert.equal(suiteFilter.includes('foundation'), true, 'OFSTD Foundation matrix only supports suite=foundation');
  const vectors = loadVectors(moduleDir, suiteFilter, flags.id ? String(flags.id) : null, flags.tag ? String(flags.tag) : null);
  assert.equal(vectors.length > 0, true, 'OFSTD Foundation matrix 必须加载共享向量');
  runNodeScript('tests/modules/ofstd/check-matrix.mjs');
  const adapterFilter = flags.adapter ? [String(flags.adapter)] : null;
  const tier1 = manifest.tier1 ?? [];
  const tier2 = manifest.tier2 ?? [];
  assert.ok(Array.isArray(tier1) && tier1.length > 0, 'OFSTD Foundation 必须至少注册一个 tier1 adapter');
  assert.ok(Array.isArray(tier2), 'OFSTD Foundation tier2 必须是数组');
  const adapters = [
    ...tier1.map((name) => ({ name, tier: 1 })),
    ...tier2.map((name) => ({ name, tier: 2 })),
  ].filter(({ name }) => !adapterFilter || adapterFilter.includes(name));
  assert.ok(adapters.length > 0, `过滤后没有匹配的 OFSTD Foundation adapter: ${adapterFilter?.join(', ') ?? ''}`);

  let scheduledTestCount = 0;
  for (const vector of vectors) {
    const vectorAdapters = new Set(vector.adapters ?? adapters.map(({ name }) => name));
    for (const { name, tier } of adapters) {
      if (!vectorAdapters.has(name)) continue;
      scheduledTestCount += 1;
      test(`foundation / ${vector.id} / ${name} / tier-${tier}`, () => {
      const script = name === 'cpp' || name === 'wasm'
        ? 'tests/ofstd/check-foundation-runtime.mjs'
        : 'tests/ofstd/check-foundation-sdks.mjs';
        runNodeScript(script, [`--adapter=${name}`, `--id=${vector.id}`]);
      });
    }
  }
  assert.ok(scheduledTestCount > 0, '过滤后没有可执行的 OFSTD Foundation vector/adapter 配对');
}

function withDefaultPermissionContext(vector, methodInfo, decodedInput) {
  if (Object.hasOwn(vector, 'context')) {
    return vector;
  }
  const requires = resolveAdapterPermissionRequirements(methodInfo?.requires, decodedInput?.named);
  if (requires.length === 0 || vector.expect?.error?.code === OFSN_ERR_PERMISSION_DENIED) {
    return vector;
  }
  if (methodInfo?.authorizationRoute === 'managed_r1'
    || methodInfo?.permissionDefinitions?.some((definition) => requires.includes(definition.id)
      && definition.kind === 'verification_condition')) {
    throw new Error(`${vector.id}: 需要显式可信权限上下文`);
  }
  return {
    ...vector,
    context: {
      permissions: requires,
    },
  };
}

/**
 * 执行同一 adapter 实例上的多步骤向量，并在每步完成后保存可复用结果。
 * @param {Record<string, unknown>} vector
 * @param {{ moduleName: string, methodInfoFor: (method: string) => Record<string, unknown> | undefined, invoke: (method: string, input: unknown, step: Record<string, unknown>) => Promise<unknown> }} options
 */
export async function executeMatrixSequence(vector, options) {
  const steps = vector?.steps;
  assert.ok(Array.isArray(steps) && steps.length > 0, 'matrix sequence 必须包含非空 steps');
  /** @type {Map<string, { value: unknown, active: boolean }>} */
  const saved = new Map();
  let lastResult = null;

  for (const [index, step] of steps.entries()) {
    assert.ok(step && typeof step === 'object', `matrix sequence step[${index}] 必须是对象`);
    assert.ok(typeof step.id === 'string' && step.id.length > 0, `matrix sequence step[${index}].id 必须是非空字符串`);
    const method = step.method;
    const methodInfo = options.methodInfoFor(method);
    assert.ok(methodInfo, `matrix sequence step[${index}] 未知 method: ${method}`);
    const stepId = `${vector.id}/${step.id}`;
    const destroyedReferences = assertSequenceResourceReferences(step.input, methodInfo, method, stepId);
    const resolvedInput = resolveMatrixReferences(step.input, saved, stepId);
    const decodedInput = decodeInput(resolvedInput, methodInfo);
    const effectiveStep = withDefaultPermissionContext(
      { ...vector, ...step, id: stepId }, methodInfo, decodedInput,
    );
    try {
      lastResult = await options.invoke(method, decodedInput, effectiveStep);
    } catch (error) {
      lastResult = normalizeSequenceError(error, options.moduleName);
    }

    assertExpect(lastResult, step.expect, {
      vectorId: stepId,
      adapter: 'sequence',
      method,
    });

    if (!isErrorResult(lastResult)) {
      for (const name of destroyedReferences) {
        const binding = saved.get(name);
        if (binding) binding.active = false;
      }
    }

    if (step.saveAs !== undefined) {
      assert.ok(typeof step.saveAs === 'string' && step.saveAs.length > 0, `${stepId}: saveAs 必须是非空字符串`);
      assert.equal(saved.has(step.saveAs), false, `${stepId}: saveAs 不得覆盖已有引用 ${step.saveAs}`);
      assert.ok(!(lastResult && typeof lastResult === 'object' && 'error' in lastResult), `${stepId}: 错误结果不得 saveAs`);
      saved.set(step.saveAs, { value: lastResult, active: true });
    }
  }

  return lastResult;
}

export function isSequenceVector(vector) {
  return Array.isArray(vector?.steps);
}

function resolveMatrixReferences(value, saved, label) {
  if (Array.isArray(value)) return value.map((item) => resolveMatrixReferences(item, saved, label));
  if (value == null || typeof value !== 'object') return value;
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return value;

  const keys = Object.keys(value);
  if (Object.hasOwn(value, '$ref')) {
    if (keys.length !== 1) throw matrixSequenceError(`${label}: $ref 必须是只含 $ref 的对象`);
    const name = value.$ref;
    if (typeof name !== 'string' || name.length === 0) throw matrixSequenceError(`${label}: $ref 必须是非空字符串`);
    if (!saved.has(name)) throw matrixSequenceError(`${label}: 未知 matrix sequence 引用 ${name}`);
    const binding = saved.get(name);
    if (!binding.active) throw matrixSequenceError(`${label}: matrix sequence 引用 ${name} 已失效`);
    return binding.value;
  }
  return Object.fromEntries(keys.map((key) => [key, resolveMatrixReferences(value[key], saved, label)]));
}

function assertSequenceResourceReferences(input, methodInfo, method, label) {
  const args = input?.args;
  if (args == null || typeof args !== 'object' || Array.isArray(args)) return [];
  const names = methodInfo.params ?? [];
  const namedTypes = methodInfo.namedTypes ?? {};
  const destroyedReferences = new Set();
  for (let index = 0; index < names.length; index += 1) {
    const type = methodInfo.paramTypes?.[index];
    if (!isResourceType(type, namedTypes)) continue;
    const spec = args[names[index]];
    if (!isReferenceSpec(spec)) {
      throw matrixSequenceError(`${label}: resource 参数 ${names[index]} 必须通过 $ref 传递`);
    }
    const typeName = type?.type;
    if (namedTypes?.[typeName]?.lifecycle?.destroy === method) {
      destroyedReferences.add(spec.$ref);
    }
  }
  return [...destroyedReferences];
}

function isResourceType(type, namedTypes) {
  const typeName = type?.type;
  return typeof typeName === 'string' && namedTypes?.[typeName]?.kind === 'resource';
}

function isReferenceSpec(value) {
  return value != null
    && typeof value === 'object'
    && !Array.isArray(value)
    && Object.keys(value).length === 1
    && typeof value.$ref === 'string'
    && value.$ref.length > 0;
}

function matrixSequenceError(message) {
  const error = new Error(message);
  error.name = 'MatrixSequenceConfigurationError';
  return error;
}

function normalizeSequenceError(error, moduleName) {
  return normalizeError(error, moduleName);
}

function isErrorResult(value) {
  return value != null && typeof value === 'object' && Object.hasOwn(value, 'error');
}

export function normalizeInvokeResult(result) {
  if (result instanceof Uint8Array) {
    return result;
  }
  if (result instanceof ArrayBuffer) {
    return new Uint8Array(result);
  }
  if (ArrayBuffer.isView(result)) {
    return new Uint8Array(result.buffer, result.byteOffset, result.byteLength);
  }
  return result;
}

async function invokeAdapter(adapterEntry, vector, input, moduleName) {
  try {
    const result = await adapterEntry.handle.invoke(vector.method, input, vector);
    return normalizeInvokeResult(result);
  } catch (error) {
    return normalizeError(error, moduleName);
  }
}

export function buildManifestAdapterLoaders(manifest) {
  /** @type {Record<string, () => Promise<unknown>>} */
  const loaders = { ...REGISTRY_ADAPTER_LOADERS };
  for (const [adapterName, relPath] of Object.entries(manifest?.localAdapters ?? {})) {
    assert.equal(typeof relPath, 'string', `manifest.localAdapters.${adapterName} 必须是字符串路径`);
    assert.ok(!(adapterName in loaders), `manifest.localAdapters 不允许覆盖已注册 adapter: ${adapterName}`);
    const adapterPath = resolve(repoRoot, relPath);
    assert.ok(existsSync(adapterPath), `manifest.localAdapters 指向的 adapter 不存在: ${adapterPath}`);
    loaders[adapterName] = () => import(pathToFileURL(adapterPath).href);
  }
  return loaders;
}

async function loadManifestInputMaterializer(moduleDir, manifest) {
  if (!Object.hasOwn(manifest, 'inputMaterializer')) return undefined;
  const fileName = manifest.inputMaterializer;
  assert.equal(typeof fileName, 'string', 'manifest.inputMaterializer 必须是模块目录内的文件名');
  assert.match(fileName, /^[a-z][a-z0-9_-]*\.mjs$/u,
    'manifest.inputMaterializer 必须是安全的模块本地 .mjs 文件名');
  const materializerPath = resolve(moduleDir, fileName);
  assertOwnedPath({ baseRoot: moduleDir, target: materializerPath, label: 'matrix input materializer' });
  assert.ok(existsSync(materializerPath), `manifest.inputMaterializer 指向的文件不存在: ${materializerPath}`);
  const stat = lstatSync(materializerPath);
  assert.ok(stat.isFile() && !stat.isSymbolicLink(),
    `manifest.inputMaterializer 必须指向模块目录内的普通文件: ${materializerPath}`);
  const module = await import(pathToFileURL(materializerPath).href);
  assert.equal(typeof module.materializeInput, 'function',
    `manifest.inputMaterializer 必须导出 materializeInput: ${materializerPath}`);
  return module.materializeInput;
}

function loadVectors(moduleDir, suites, idFilter, tagFilter) {
  /** @type {Array<Record<string, unknown>>} */
  const all = [];
  const vectorIds = new Set();
  for (const suite of suites) {
    const path = resolve(moduleDir, 'vectors', `${suite}.json`);
    assert.ok(existsSync(path), `缺少向量文件: ${path}`);
    const items = JSON.parse(readFileSync(path, 'utf8'));
    assert.ok(Array.isArray(items), `${path} 必须是 JSON 数组`);
    for (const item of items) {
      assert.equal(typeof item?.id, 'string', `${path} vector.id 必须是字符串`);
      assert.ok(item.id.length > 0, `${path} vector.id 不得为空`);
      assert.ok(!vectorIds.has(item.id), `matrix vector.id 重复: ${item.id}`);
      vectorIds.add(item.id);
      if (idFilter && item.id !== idFilter) continue;
      if (tagFilter) {
        const tags = item.tags ?? [];
        if (!tags.includes(tagFilter)) continue;
      }
      all.push(item);
    }
  }
  return all;
}

export function resolveVectorAdapterDeadlines(manifest, vectors, availableAdapters) {
  const declared = manifest?.vectorAdapterDeadlinesMs;
  const resolved = new Map();
  if (declared === undefined) return resolved;
  if (manifest.module !== 'config') {
    throw new Error('vectorAdapterDeadlinesMs 目前仅允许 Config 矩阵');
  }
  if (!declared || typeof declared !== 'object' || Array.isArray(declared)) {
    throw new Error('matrix.vectorAdapterDeadlinesMs 必须是对象');
  }

  const vectorById = new Map(vectors.map((vector) => [vector.id, vector]));
  const declarations = Object.entries(declared);
  if (declarations.length !== 1) {
    throw new Error('Config vectorAdapterDeadlinesMs 必须只声明一个预算向量');
  }
  const [vectorId, adapterDeadlines] = declarations[0];
  const vector = vectorById.get(vectorId);
  if (!vector) throw new Error(`vectorAdapterDeadlinesMs 指向未知向量: ${vectorId}`);
  if (vectorId !== 'config-budget-boundaries' || !isSequenceVector(vector)) {
    throw new Error('Config deadline 只允许绑定 config-budget-boundaries sequence 向量');
  }
  if (!adapterDeadlines || typeof adapterDeadlines !== 'object' || Array.isArray(adapterDeadlines)) {
    throw new Error(`vectorAdapterDeadlinesMs.${vectorId} 必须是 adapter 对象`);
  }

  const adapterEntries = Object.entries(adapterDeadlines);
  if (adapterEntries.length !== 1) {
    throw new Error(`vectorAdapterDeadlinesMs.${vectorId} 必须只声明一个 adapter`);
  }
  const [adapterName, deadlineMs] = adapterEntries[0];
  if (!availableAdapters.includes(adapterName)) {
    throw new Error(`vectorAdapterDeadlinesMs.${vectorId} 引用了未注册 adapter: ${adapterName}`);
  }
  if (adapterName !== 'cpp') {
    throw new Error(`Config deadline 只允许绑定 config-budget-boundaries/cpp: ${adapterName}`);
  }
  if (!Number.isSafeInteger(deadlineMs) || deadlineMs < 501 || deadlineMs > 30000) {
    throw new Error(`Config C++ vector deadline 必须是 501..30000 毫秒整数: ${deadlineMs}`);
  }
  resolved.set(vectorId, new Map([[adapterName, deadlineMs]]));
  return resolved;
}

export function resolveScopedAdapterDeadline(absoluteDeadline, overrideMs, now = Date.now()) {
  if (overrideMs === undefined) return absoluteDeadline;
  if (!Number.isSafeInteger(overrideMs) || overrideMs < 501 || overrideMs > 30000) {
    throw new Error(`Config C++ vector deadline 必须是 501..30000 毫秒整数: ${overrideMs}`);
  }
  const scenarioDeadline = now + overrideMs;
  return Number.isFinite(absoluteDeadline)
    ? Math.min(absoluteDeadline, scenarioDeadline)
    : scenarioDeadline;
}

function runBuildSteps(build, moduleName, options, outputLayout) {
  const layoutArgs = runnerLayoutArguments(outputLayout.paths);
  if (build.wasm) {
    runNodeScript(build.wasm, ['--module', moduleName, ...layoutArgs]);
  }
  if (build.native) {
    runNodeScript(build.native, ['--module', moduleName, ...layoutArgs]);
  }
  if (options.buildSdk !== false) {
    runNodeScript('scripts/sdk/build-sdk.mjs', ['--module', moduleName, ...layoutArgs]);
  }
}

export function runNodeScript(relPath, extraArgs = []) {
  const script = resolve(repoRoot, relPath);
  assert.ok(existsSync(script), `build 脚本不存在: ${script}`);
  const result = spawnSync(process.execPath, [script, ...extraArgs], {
    cwd: repoRoot,
    encoding: 'utf8',
    shell: false,
    maxBuffer: BUILD_SCRIPT_MAX_BUFFER,
  });
  assert.equal(
    result.status,
    0,
    [
      `build ${relPath}`,
      result.error && `spawn ${result.error.code ?? 'ERROR'}: ${result.error.message}`,
      result.stdout?.trim(),
      result.stderr?.trim(),
    ].filter(Boolean).join('\n'),
  );
  return result;
}

// 直接作为入口：npm run test:matrix -- <module> [--flags]
const isMain = process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url;
if (isMain) {
  const { exitCode } = await runMatrixCli();
  process.exitCode = exitCode;
}

/**
 * 标准 matrix CLI 共用入口；`modulesRoot` 仅供仓内 focused test 指向临时模块树。
 * @param {string[]} [argv]
 * @param {{ modulesRoot?: string }} [options]
 */
export async function runMatrixCli(argv = process.argv.slice(2), options = {}) {
  const { positional, flags } = parseMatrixCli(argv);
  const moduleName = positional[0];
  if (!moduleName) {
    console.error('用法: npm run test:matrix -- <module> [--suite=smoke] [--adapter=wasm] [--host=windows|linux|macos|android|ios|web] [--browser=chromium|firefox|webkit] [--evidence-file=temp/...json|reports/...json] [--final-aggregate] [--allow-blocked-evidence] [--build]');
    return { exitCode: 1 };
  }
  assert.match(moduleName, /^[a-z][a-z0-9_]*$/u, `非法 matrix module 名: ${moduleName}`);
  const modulesRoot = resolve(options.modulesRoot ?? resolve(repoRoot, 'tests/modules'));
  const moduleDir = resolve(modulesRoot, moduleName);
  const manifestFile = flags['manifest-file'] ? String(flags['manifest-file']) : undefined;
  if (manifestFile && !/^[a-z0-9_]+\.matrix\.manifest\.json$/.test(manifestFile)) {
    throw new Error(`非法 matrix manifest 文件名: ${manifestFile}`);
  }
  const result = await runModuleMatrix(moduleDir, { manifestFile, argv });
  return { result, exitCode: matrixResultExitCode(result, flags) };
}
