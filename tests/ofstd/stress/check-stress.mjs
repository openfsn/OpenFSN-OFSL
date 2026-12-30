import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { cleanupRepoTempDir, mkRepoTempDir } from '../../framework/temp-root.mjs';
import { createAdapterContext } from '../../framework/adapter-context.mjs';
import { createDeadline } from '../core/native-conformance-runner.mjs';
import { runNativeStress, verifyForcedTimeoutCleanup } from './native-stress-runner.mjs';
import { prepareStressSdkFactories, runTimedLane, verifyInProcessTimeoutCleanup } from './timeout-probe.mjs';
import { assertStressContract, assertWasmArtifacts, blockedError } from './wasm-contract.mjs';
import { gitCommit, gitWorktreeStatus } from '../../../scripts/release/lib/release-utils.mjs';
import { writeFormalGateReceipt } from '../../../scripts/release/lib/formal-gate-receipt.mjs';
import { resolveOfslLayoutPath } from '../../../scripts/lib/ofsl-output-layout.mjs';
import { resolveRunnerLayout } from '../../framework/ofslRunnerLayout.mjs';
import {
  FOUNDATION_WASM,
  STRESS_CONFIG,
  WASM_SDKS,
  createRng,
  workerSeed,
} from './stress-config.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const outputLayout = resolveRunnerLayout({ sourceRoot: repoRoot });
const ERROR_REGISTRY = JSON.parse(readFileSync(resolve(repoRoot, 'ofsl/registry/errors.json'), 'utf8'));
const GLOBAL_ERROR_TUPLES = new Map(ERROR_REGISTRY.global.map((entry) => [entry.code, entry]));

export function createState(label, deadline) {
  return {
    label,
    startedAt: Date.now(),
    deadline,
    calls: 0,
    completedIterations: Array(STRESS_CONFIG.workerCount).fill(0),
    currentLive: Object.create(null),
    peakLive: Object.create(null),
    liveTotal: 0,
    peakLiveTotal: 0,
    inFlight: 0,
    opened: 0,
    closed: 0,
    expectedErrors: 0,
    capacityFailures: 0,
    backpressureTimeouts: 0,
    unsupported: 0,
    lastProgressAt: Date.now(),
    maxProgressGapMs: 0,
    workEndedAt: null,
    peakProcessRssBytes: process.memoryUsage().rss,
  };
}

function assertRemaining(state, label) {
  if (Date.now() >= state.deadline) {
    throw new Error(`STRESS_TIMEOUT ${state.label}/${label} 超过有界 deadline`);
  }
}

function assertErrorTuple(error, code, label, { strictMessage = true } = {}) {
  const expected = GLOBAL_ERROR_TUPLES.get(code);
  assert.ok(expected, `${label} 的错误码 ${code} 必须来自全局 error registry`);
  assert.equal(Number(error?.code), code, `${label} 错误码不一致`);
  assert.equal(error?.name, expected.name, `${label} 错误名不一致`);
  if (strictMessage) assert.equal(error?.message, expected.message, `${label} 错误消息不一致`);
}

export async function boundedCall(state, label, callback, { timeoutMs: timeoutOverrideMs = null } = {}) {
  assertRemaining(state, label);
  state.peakProcessRssBytes = Math.max(state.peakProcessRssBytes, process.memoryUsage().rss);
  state.calls += 1;
  const remaining = Math.max(1, state.deadline - Date.now());
  const timeoutMs = Math.min(timeoutOverrideMs ?? STRESS_CONFIG.callTimeoutMs, remaining);
  let timer;
  const controller = new AbortController();
  state.inFlight += 1;
  const operation = Promise.resolve().then(() => callback(controller.signal)).finally(() => {
    state.inFlight -= 1;
  });
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`STRESS_TIMEOUT ${state.label}/${label} 单调用 timeout`)), timeoutMs);
  });
  try {
    return await Promise.race([operation, timeout]);
  } catch (error) {
    if (!String(error?.message ?? '').startsWith('STRESS_TIMEOUT')) throw error;
    controller.abort();
    let settlementTimer;
    const settled = await Promise.race([
      operation.then(() => true, () => true),
      new Promise((resolveValue) => {
        settlementTimer = setTimeout(() => resolveValue(false), STRESS_CONFIG.timeoutCleanupGraceMs);
      }),
    ]);
    clearTimeout(settlementTimer);
    if (!settled) throw new Error(`${error.message}; underlying operation 未在取消 grace 内结束，cleanup fail-closed`);
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

async function expectError(state, label, code, callback) {
  try {
    await boundedCall(state, label, callback);
  } catch (error) {
    if (Number(error?.code) !== code) throw new Error(`${state.label}/${label} 预期错误码 ${code}，实际 ${error?.code}: ${error?.message ?? error}`);
    assertErrorTuple(error, code, `${state.label}/${label}`);
    state.expectedErrors += 1;
    if (code === -6 || /capacity|allocation-bound/.test(label)) state.capacityFailures += 1;
    if (code === -8) state.backpressureTimeouts += 1;
    return;
  }
  throw new Error(`${state.label}/${label} 未返回预期错误码 ${code}`);
}

function trackResource(state, resources, kind, handle) {
  const record = { kind, handle, closed: false };
  resources.push(record);
  state.opened += 1;
  state.liveTotal += 1;
  state.currentLive[kind] = (state.currentLive[kind] ?? 0) + 1;
  state.peakLive[kind] = Math.max(state.peakLive[kind] ?? 0, state.currentLive[kind]);
  state.peakLiveTotal = Math.max(state.peakLiveTotal, state.liveTotal);
  return record;
}

async function closeTracked(state, record, label) {
  if (record.closed) return;
  const close = typeof record.handle.close === 'function'
    ? () => record.handle.close()
    : () => record.handle.dispose();
  try {
    await boundedCall(state, `${label}.close`, close);
  } catch (error) {
    throw new Error(`${state.label}/${label} close 失败: ${error?.stack ?? error}`);
  }
  record.closed = true;
  state.closed += 1;
  state.liveTotal -= 1;
  state.currentLive[record.kind] -= 1;
}

async function expectDoubleDestroy(state, record, label, destroyAgain = () => (
  typeof record.handle.close === 'function' ? record.handle.close() : record.handle.dispose()
)) {
  assert.equal(record.closed, true, `${state.label}/${label} 必须在首次 destroy 后执行`);
  try {
    await boundedCall(state, label, destroyAgain);
  } catch (error) {
    assertErrorTuple(error, -4, `${state.label}/${label}`, { strictMessage: false });
    state.expectedErrors += 1;
    return;
  }
  throw new Error(`${state.label}/${label} 重复 destroy 未失败关闭`);
}

async function expectIdempotentDestroy(state, record, label, destroyAgain = () => (
  typeof record.handle.close === 'function' ? record.handle.close() : record.handle.dispose()
)) {
  assert.equal(record.closed, true, `${state.label}/${label} 必须在首次 destroy 后执行`);
  try {
    await boundedCall(state, label, destroyAgain);
  } catch (error) {
    throw new Error(`${state.label}/${label} 重复 destroy 不得抛出: ${error?.stack ?? error}`);
  }
}

async function expectOwnerRepeatDestroy(state, record, label, destroyAgain = () => (
  typeof record.handle.close === 'function' ? record.handle.close() : record.handle.dispose()
)) {
  assert.equal(record.closed, true, `${state.label}/${label} 必须在首次 destroy 后执行`);
  try {
    await boundedCall(state, label, destroyAgain);
  } catch (error) {
    assertErrorTuple(error, -4, `${state.label}/${label}`, { strictMessage: false });
    state.expectedErrors += 1;
  }
}

async function runWorkers({ label, createSdk, work, globalDeadline, allowUnsupported = false }) {
  const durationDeadline = Date.now() + STRESS_CONFIG.durationBudgetMs;
  const deadline = Math.min(
    createDeadline(STRESS_CONFIG.laneTimeoutMs),
    durationDeadline,
    Number.isFinite(globalDeadline) ? globalDeadline : Number.POSITIVE_INFINITY,
  );
  const state = createState(label, deadline);
  const workers = Array.from({ length: STRESS_CONFIG.workerCount }, (_, worker) => worker);
  const sharedTempDir = mkRepoTempDir(repoRoot, ['tests', 'ofstd', 'stress'], `${label.replaceAll('/', '-')}-shared`);
  writeFileSync(resolve(sharedTempDir, 'package.json'), '{"type":"module"}\n', 'utf8');
  let sdk = null;
  let outerFailure = null;
  let results = [];
  try {
    sdk = await boundedCall(state, `${label}/shared-instance/create`, () => createSdk({ worker: 0, tempDir: sharedTempDir }));
    state.startedAt = Date.now();
    state.lastProgressAt = state.startedAt;
    results = await Promise.allSettled(workers.map(async (worker) => {
      const resources = [];
      let failure = null;
      try {
        const rng = createRng(workerSeed(worker));
        for (let iteration = 0; iteration < STRESS_CONFIG.operationBudget; iteration += 1) {
          await work({ sdk, worker, iteration, rng, resources, state, sharedInstance: true });
          state.completedIterations[worker] += 1;
          const now = Date.now();
          state.maxProgressGapMs = Math.max(state.maxProgressGapMs, now - state.lastProgressAt);
          state.lastProgressAt = now;
          state.peakProcessRssBytes = Math.max(state.peakProcessRssBytes, process.memoryUsage().rss);
          await new Promise((resolveValue) => setImmediate(resolveValue));
        }
      } catch (error) {
        failure = new Error(`${label}/worker-${worker}/iteration-${state.completedIterations[worker]} 失败: ${error?.stack ?? error}`);
      } finally {
        for (const record of [...resources].reverse()) {
          try {
            await closeTracked(state, record, `${label}/worker-${worker}/${record.kind}`);
          } catch (error) {
            failure ??= new Error(`${label}/worker-${worker}/${record.kind} cleanup 失败: ${error?.stack ?? error}`);
          }
        }
      }
      if (failure) throw failure;
    }));
    state.workEndedAt = Date.now();
  } catch (error) {
    outerFailure = error;
  } finally {
    if (state.inFlight !== 0) {
      outerFailure ??= new Error(`${label} cleanup deferred: ${state.inFlight} 个有界调用仍在执行`);
    } else if (sdk !== null) {
      try {
        state.deadline = Math.max(
          state.deadline,
          Math.min(
            createDeadline(STRESS_CONFIG.callTimeoutMs),
            Number.isFinite(globalDeadline) ? globalDeadline : createDeadline(STRESS_CONFIG.callTimeoutMs),
          ),
        );
        await boundedCall(state, `${label}/shared-instance/destroy`, () => sdk.destroy());
      } catch (error) {
        outerFailure ??= new Error(`${label}/shared-instance cleanup 失败: ${error?.stack ?? error}`);
      }
    }
    if (state.inFlight === 0) {
      try {
        cleanupRepoTempDir(repoRoot, sharedTempDir);
        assert.equal(existsSync(sharedTempDir), false, `${label} shared temp 必须回收`);
    } catch (error) {
      outerFailure ??= new Error(`${label}/shared temp cleanup 失败: ${error?.stack ?? error}`);
      }
    }
  }

  if (outerFailure) throw outerFailure;
  const rejected = results.find((result) => result.status === 'rejected');
  if (rejected) throw rejected.reason;
  assert.deepEqual(state.completedIterations, Array(STRESS_CONFIG.workerCount).fill(STRESS_CONFIG.operationBudget), `${label} worker 进度不完整`);
  assert.equal(state.liveTotal, 0, `${label} live resource 必须归零`);
  assert.equal(state.opened, state.closed, `${label} resource open/close 不平衡`);
  assert.ok(state.calls > 0, `${label} 必须有真实调用`);
  if (state.unsupported > 0) assert.equal(allowUnsupported, true, `${label} 未声明的 capability unsupported=${state.unsupported}`);
  if (allowUnsupported) assert.ok(state.unsupported > 0, `${label} 必须验证 capability fail-closed 或执行支持路径`);
  assert.ok(state.expectedErrors > 0, `${label} 必须观测到规定负例`);
  assert.ok(state.lastProgressAt <= state.deadline, `${label} progress 超过 deadline`);
  assert.ok(state.maxProgressGapMs <= STRESS_CONFIG.progressGapBudgetMs, `${label} progress gap 超过预算`);
  const durationElapsedMs = (state.workEndedAt ?? Date.now()) - state.startedAt;
  assert.ok(durationElapsedMs <= STRESS_CONFIG.durationBudgetMs + 100, `${label} 超过 duration budget`);
  return {
    label,
    workers: STRESS_CONFIG.workerCount,
    iterations: STRESS_CONFIG.workerCount * STRESS_CONFIG.operationBudget,
    calls: state.calls,
    peakLive: state.peakLive,
    peakLiveTotal: state.peakLiveTotal,
    expectedErrors: state.expectedErrors,
    capacityFailures: state.capacityFailures,
    backpressureTimeouts: state.backpressureTimeouts,
    unsupported: state.unsupported,
    capabilityFailClosed: state.unsupported > 0,
    sharedInstance: true,
    durationElapsedMs,
    maxProgressGapMs: state.maxProgressGapMs,
    peakProcessRssBytes: state.peakProcessRssBytes,
    liveness: {
      deadlock: state.maxProgressGapMs <= STRESS_CONFIG.progressGapBudgetMs ? 'bounded-no-timeout' : 'progress-gap-exceeded',
      livelock: state.maxProgressGapMs <= STRESS_CONFIG.progressGapBudgetMs ? 'progress-observed' : 'progress-gap-exceeded',
      starvation: state.completedIterations.every((value) => value === STRESS_CONFIG.operationBudget)
        ? 'all-workers-completed'
        : 'worker-incomplete',
    },
    cleanup: 'verified',
  };
}

async function prepareWasmSdk(spec, tempDir) {
  const sourcePath = resolveStressArtifact(spec.source);
  const wasmPath = resolveStressArtifact(spec.wasm);
  assert.ok(existsSync(sourcePath), `${spec.id} TS SDK source 缺失: ${sourcePath}`);
  assert.ok(existsSync(wasmPath), `${spec.id} WASM glue 缺失: ${wasmPath}`);
  const wasmAdapter = await import('../../framework/adapters/wasm.mjs');
  const manifest = JSON.parse(readFileSync(resolve(repoRoot, `tests/modules/ofstd/${spec.id}.matrix.manifest.json`), 'utf8'));
  const createAdapter = await wasmAdapter.prepareAdapter(createAdapterContext({
    repoRoot,
    module: spec.id,
    manifest,
    tempDir,
    outputLayout,
  }));
  return async () => {
    const handle = await createAdapter();
    assert.equal(typeof handle?._sdk?.destroy, 'function', `${spec.id} WASM adapter 缺少 destroy`);
    return handle._sdk;
  };
}

async function queryWasmCapability(capability) {
  const wasmModule = await import(pathToFileURL(resolveStressArtifact(FOUNDATION_WASM.wasm)).href);
  const wasm = await wasmModule.default({
    locateFile: (file) => pathToFileURL(resolveStressArtifact(FOUNDATION_WASM.directory, file)).href,
  });
  const pointer = wasm._ofsn_alloc(12n);
  if (pointer === 0) throw new Error('ofsn_capability_query allocation failed');
  try {
    const status = wasm._ofsn_capability_query(capability, pointer, pointer + 8);
    assert.equal(status, 0, `ofsn_capability_query(${capability}) must succeed`);
    const view = new DataView(wasm.HEAPU8.buffer);
    return {
      version: view.getBigUint64(pointer, true),
      supported: view.getInt32(pointer + 8, true) !== 0,
    };
  } finally {
    wasm._ofsn_free(pointer);
  }
}

async function runMemoryStress(globalDeadline, sdkFactories) {
  const spec = WASM_SDKS.find(({ id }) => id === 'memory_buffer');
  return runWorkers({
    label: 'wasm/memory_buffer',
    globalDeadline,
    createSdk: sdkFactories.get(spec.id),
    work: async ({ sdk, iteration, rng, resources, state }) => {
      const length = rng() % 5;
      const payload = Uint8Array.from({ length }, () => rng() & 0xff);
      const buffer = await boundedCall(state, 'bufferCreateCopy', () => sdk.bufferCreateCopy(payload, BigInt(STRESS_CONFIG.resourceLimits.bufferMaxSize)));
      const record = trackResource(state, resources, 'buffer', buffer);
      assert.equal(await boundedCall(state, 'bufferGetSize', () => sdk.bufferGetSize(buffer)), BigInt(length));
      await boundedCall(state, 'bufferClear', () => sdk.bufferClear(buffer));
      await expectError(state, 'bufferAppend/capacity', -6, () => sdk.bufferAppend(
        buffer,
        new Uint8Array(STRESS_CONFIG.resourceLimits.bufferMaxSize + 1),
      ));
      await expectError(state, 'bufferReserve/max-size', -2, () => sdk.bufferReserve(
        buffer,
        BigInt(STRESS_CONFIG.resourceLimits.bufferMaxSize + 1),
      ));
      await expectError(state, 'bufferResize/max-size', -2, () => sdk.bufferResize(
        buffer,
        BigInt(STRESS_CONFIG.resourceLimits.bufferMaxSize + 1),
        0,
      ));
      if (iteration % 8 === 0) {
        await expectError(state, 'bufferCreate/allocation-bound', -6, () => sdk.bufferCreate(2n ** 64n - 1n));
      }
      const rawHandle = buffer.liveHandle;
      const wasmOwner = buffer.wasm;
      await closeTracked(state, record, 'buffer');
      await expectDoubleDestroy(
        state,
        record,
        'buffer-double-destroy',
        () => wasmOwner.destroyHandle('ofsn_memory_buffer_destroy', rawHandle),
      );
    },
  });
}

async function runCollectionsStress(globalDeadline, sdkFactories) {
  const spec = WASM_SDKS.find(({ id }) => id === 'collections');
  const { ValueKind, DequeEnd } = await import(pathToFileURL(
    resolveStressArtifact('dist/ts/collections/CollectionsTypes.js'),
  ).href);
  return runWorkers({
    label: 'wasm/collections',
    globalDeadline,
    createSdk: sdkFactories.get(spec.id),
    work: async ({ sdk, worker, iteration, resources, state }) => {
      const value = await boundedCall(state, 'valueCreate', () => sdk.valueCreate(ValueKind.UINT32, BigInt(iteration), new Uint8Array()));
      const second = await boundedCall(state, 'valueCreate/second', () => sdk.valueCreate(ValueKind.UINT32, BigInt(iteration + 1), new Uint8Array()));
      const deque = await boundedCall(state, 'dequeCreate', () => sdk.dequeCreate(
        ValueKind.UINT32,
        BigInt(STRESS_CONFIG.resourceLimits.collectionMaxEntries),
        0n,
      ));
      const dequeRecord = trackResource(state, resources, 'deque', deque);
      await boundedCall(state, 'dequePush/one', () => sdk.dequePush(deque, DequeEnd.BACK, value));
      await boundedCall(state, 'dequePush/two', () => sdk.dequePush(deque, DequeEnd.FRONT, second));
      await expectError(state, 'dequePush/capacity', -2, () => sdk.dequePush(deque, DequeEnd.BACK, value));
      const popped = await boundedCall(state, 'dequePop', () => sdk.dequePop(deque, DequeEnd.FRONT));
      assert.ok(popped !== null, 'deque pop 必须返回值');
      const rawHandle = deque.liveHandle;
      const wasmOwner = deque.wasm;
      await closeTracked(state, dequeRecord, 'deque');
      await expectDoubleDestroy(
        state,
        dequeRecord,
        'deque-double-destroy',
        () => wasmOwner.destroyHandle('ofsn_collections_deque_destroy', rawHandle),
      );
    },
  });
}

async function runOptionalSynchronizationResource({ sdk, state, resources, kind, create, close, work, expectedUnsupported }) {
  let resource;
  try {
    resource = await boundedCall(state, `${kind}/create`, create);
  } catch (error) {
    if (Number(error?.code) === -5) {
      assertErrorTuple(error, -5, `${state.label}/${kind}/create`);
      assert.equal(expectedUnsupported, true, `${kind} capability 已声明支持却返回 NOT_SUPPORTED`);
      state.unsupported += 1;
      state.expectedErrors += 1;
      return;
    }
    throw error;
  }
  if (expectedUnsupported) state.unsupported += 1;
  const record = trackResource(state, resources, kind, resource);
  try {
    await work(resource);
  } finally {
    await closeTracked(state, record, kind);
    await expectOwnerRepeatDestroy(state, record, `${kind}/double-destroy`);
  }
}

async function runSynchronizationStress(globalDeadline, sdkFactories) {
  const spec = WASM_SDKS.find(({ id }) => id === 'synchronization');
  const { EventResetMode } = await import(pathToFileURL(
    resolveStressArtifact('dist/ts/synchronization/SynchronizationTypes.js'),
  ).href);
  let capabilityPromise = null;
  const queryCapability = (state) => {
    capabilityPromise ??= boundedCall(state, 'capabilityQuery/synchronization', () => queryWasmCapability(8));
    return capabilityPromise;
  };
  const result = await runWorkers({
    label: 'wasm/synchronization',
    globalDeadline,
    allowUnsupported: true,
    createSdk: sdkFactories.get(spec.id),
    work: async ({ sdk, resources, state }) => {
      const capability = await queryCapability(state);
      assert.equal(capability.version > 0n, true, 'synchronization capability version 必须存在');
      const expectedUnsupported = capability.supported === false;
      await runOptionalSynchronizationResource({
        sdk,
        state,
        resources,
        kind: 'mutex',
        create: () => sdk.mutexCreate(),
        close: (resource) => sdk.mutexDestroy(resource),
        expectedUnsupported,
        work: async (mutex) => {
          assert.equal(await boundedCall(state, 'mutexTryLock', () => sdk.mutexTryLock(mutex, 0n, 0)), true);
          await boundedCall(state, 'mutexUnlock', () => sdk.mutexUnlock(mutex));
          await boundedCall(state, 'mutexLock', () => sdk.mutexLock(mutex));
          await boundedCall(state, 'mutexUnlock/second', () => sdk.mutexUnlock(mutex));
        },
      });
      await runOptionalSynchronizationResource({
        sdk,
        state,
        resources,
        kind: 'semaphore',
        create: () => sdk.semaphoreCreate(1n, 1n),
        close: (resource) => sdk.semaphoreDestroy(resource),
        expectedUnsupported,
        work: async (semaphore) => {
          await boundedCall(state, 'semaphoreAcquire', () => sdk.semaphoreAcquire(semaphore));
          assert.equal(await boundedCall(state, 'semaphoreTryAcquire', () => sdk.semaphoreTryAcquire(semaphore, 0n, 0)), false);
          await boundedCall(state, 'semaphoreRelease', () => sdk.semaphoreRelease(semaphore, 1n));
        },
      });
      await runOptionalSynchronizationResource({
        sdk,
        state,
        resources,
        kind: 'event',
        create: () => sdk.eventCreate(EventResetMode.MANUAL, false),
        close: (resource) => sdk.eventDestroy(resource),
        expectedUnsupported,
        work: async (event) => {
          await expectError(state, 'eventWait/timeout', -8, () => sdk.eventWait(event, 0n, 0));
          await boundedCall(state, 'eventSignal', () => sdk.eventSignal(event));
          await boundedCall(state, 'eventWait/signaled', () => sdk.eventWait(event, 0n, 0));
          await boundedCall(state, 'eventReset', () => sdk.eventReset(event));
        },
      });
      await runOptionalSynchronizationResource({
        sdk,
        state,
        resources,
        kind: 'bounded-queue',
        create: () => sdk.boundedQueueCreate(15, BigInt(STRESS_CONFIG.resourceLimits.queueCapacity), BigInt(STRESS_CONFIG.resourceLimits.maxPayloadBytes)),
        close: (resource) => sdk.boundedQueueDestroy(resource),
        expectedUnsupported,
        work: async (queue) => {
          await boundedCall(state, 'boundedQueuePut/one', () => sdk.boundedQueuePut(queue, 1n, Uint8Array.of(1), 0n, 0));
          await boundedCall(state, 'boundedQueuePut/two', () => sdk.boundedQueuePut(queue, 2n, Uint8Array.of(2), 0n, 0));
          await expectError(state, 'boundedQueuePut/backpressure', -8, () => sdk.boundedQueuePut(queue, 3n, Uint8Array.of(3), 0n, 0));
          const first = await boundedCall(state, 'boundedQueueTake/one', () => sdk.boundedQueueTake(queue, 0n, 0));
          assert.equal(first.present, true);
          const second = await boundedCall(state, 'boundedQueueTake/two', () => sdk.boundedQueueTake(queue, 0n, 0));
          assert.equal(second.present, true);
          await boundedCall(state, 'boundedQueueClose', () => sdk.boundedQueueClose(queue));
        },
      });
    },
  });
  const capability = await capabilityPromise;
  if (capability.supported) assert.equal(result.unsupported, 0, '已声明支持的 synchronization 不得出现 unsupported');
  else assert.equal(result.capabilityFailClosed, true, '已声明不支持的 synchronization 必须全部 fail-closed');
  return {
    ...result,
    capability: {
      id: 8,
      version: capability.version.toString(),
      supported: capability.supported,
      failClosed: capability.supported || result.capabilityFailClosed,
    },
  };
}

async function runExecutionStress(globalDeadline, sdkFactories) {
  const spec = WASM_SDKS.find(({ id }) => id === 'execution');
  const { TaskState } = await import(pathToFileURL(resolveStressArtifact('dist/ts/execution/ExecutionTypes.js')).href);
  return runWorkers({
    label: 'wasm/execution',
    globalDeadline,
    createSdk: sdkFactories.get(spec.id),
    work: async ({ sdk, iteration, resources, state }) => {
      const callback = await boundedCall(state, 'callbackRegister', () => sdk.callbackRegister((kind, scalarPayload, bytesPayload) => ({
        kind: kind + 1,
        scalarPayload: scalarPayload + 1n,
        bytesPayload: Uint8Array.from(bytesPayload),
      })));
      const callbackRecord = trackResource(state, resources, 'callback', callback);
      const executor = await boundedCall(state, 'executorCreate', () => sdk.executorCreate(
        BigInt(STRESS_CONFIG.resourceLimits.executorCapacity),
        0,
      ));
      const executorRecord = trackResource(state, resources, 'executor', executor);
      const tasks = [];
      try {
        for (let slot = 0; slot < STRESS_CONFIG.resourceLimits.executorCapacity; slot += 1) {
          const token = await boundedCall(state, `cancellationTokenCreate/${slot}`, () => sdk.cancellationTokenCreate());
          const tokenRecord = trackResource(state, resources, 'cancellation-token', token);
          const task = await boundedCall(state, `taskSubmit/${slot}`, () => sdk.taskSubmit(
            executor,
            callback,
            token,
            iteration + slot,
            BigInt(iteration),
            Uint8Array.of(iteration & 0xff),
          ));
          const taskRecord = trackResource(state, resources, 'task', task);
          const future = await boundedCall(state, `taskGetFuture/${slot}`, () => sdk.taskGetFuture(task));
          const futureRecord = trackResource(state, resources, 'future', future);
          tasks.push({ task, taskRecord, future, futureRecord, token, tokenRecord, slot });
        }
        await expectError(state, 'taskSubmit/backpressure', -7, () => sdk.taskSubmit(
          executor,
          callback,
          tasks[0].token,
          99,
          99n,
          Uint8Array.of(9),
        ));
        if (iteration % 3 === 0) {
          await boundedCall(state, 'taskRequestCancellation', () => sdk.taskRequestCancellation(tasks[0].task));
        }
        for (const entry of tasks) {
          assert.equal(typeof await boundedCall(state, `executorRunOne/${entry.slot}`, () => sdk.executorRunOne(executor)), 'boolean');
          const stateAfterRun = await boundedCall(state, `taskGetState/${entry.slot}/after-run`, () => sdk.taskGetState(entry.task));
          assert.ok(stateAfterRun >= 4, `${state.label}/task/${entry.slot} executorRunOne 后必须 terminal，实际 state=${stateAfterRun}`);
          await boundedCall(state, `futureWait/${entry.slot}`, () => sdk.futureWait(entry.future, 0n, 50_000_000));
          const taskState = await boundedCall(state, `taskGetState/${entry.slot}`, () => sdk.taskGetState(entry.task));
          const futureState = await boundedCall(state, `futureGetState/${entry.slot}`, () => sdk.futureGetState(entry.future));
          if (entry.slot === 0 && iteration % 3 === 0) {
            assert.equal(taskState, TaskState.CANCELLED);
            assert.equal(futureState, TaskState.CANCELLED);
          } else {
            assert.equal(taskState, TaskState.COMPLETED);
            assert.equal(futureState, TaskState.COMPLETED);
            const result = await boundedCall(state, `futureTakeResult/${entry.slot}`, () => sdk.futureTakeResult(entry.future));
            assert.equal(result.kind, iteration + entry.slot + 1);
            assert.equal(result.scalarPayload, BigInt(iteration + 1));
          }
          await closeTracked(state, entry.futureRecord, `future/${entry.slot}`);
          await expectOwnerRepeatDestroy(state, entry.futureRecord, `future/${entry.slot}/double-destroy`);
          try {
            await closeTracked(state, entry.taskRecord, `task/${entry.slot}`);
          } catch (error) {
            let observedState = 'unreadable';
            try {
              observedState = String(await boundedCall(state, `taskGetState/${entry.slot}/diagnostic`, () => sdk.taskGetState(entry.task)));
            } catch (diagnosticError) {
              observedState = `diagnostic-failed:${diagnosticError?.message ?? diagnosticError}`;
            }
            throw new Error(`${state.label}/task/${entry.slot} close state=${observedState}: ${error?.stack ?? error}`);
          }
          await expectOwnerRepeatDestroy(state, entry.taskRecord, `task/${entry.slot}/double-destroy`);
          await closeTracked(state, entry.tokenRecord, `cancellation-token/${entry.slot}`);
          await expectOwnerRepeatDestroy(state, entry.tokenRecord, `cancellation-token/${entry.slot}/double-destroy`);
        }

        await expectError(state, 'threadCreate/capability', -5, () => sdk.threadCreate(
          callback,
          10,
          10n,
          Uint8Array.of(1),
        ));
      } finally {
        for (let sweep = 0; sweep <= tasks.length; sweep += 1) {
          const pending = [];
          for (const entry of tasks) {
            if (entry.taskRecord.closed) continue;
            const taskState = await boundedCall(state, `taskGetState/${entry.slot}/cleanup-${sweep}`, () => sdk.taskGetState(entry.task));
            if (taskState < 4) pending.push(entry);
          }
          if (pending.length === 0) break;
          assert.equal(await boundedCall(state, `executorRunOne/cleanup-${sweep}`, () => sdk.executorRunOne(executor)), true);
        }
        for (const entry of tasks.reverse()) {
          if (entry.taskRecord.closed) continue;
          const drainedState = await boundedCall(state, `taskGetState/${entry.slot}/cleanup-drained`, () => sdk.taskGetState(entry.task));
          assert.ok(drainedState >= 4, `${state.label}/task/${entry.slot} cleanup 必须排空到 terminal，实际 state=${drainedState}`);
          await closeTracked(state, entry.futureRecord, `future/${entry.slot}/cleanup`);
          await expectOwnerRepeatDestroy(state, entry.futureRecord, `future/${entry.slot}/cleanup-double-destroy`);
          try {
            await closeTracked(state, entry.taskRecord, `task/${entry.slot}/cleanup`);
          } catch (error) {
            let observedState = 'unreadable';
            try {
              observedState = String(await boundedCall(state, `taskGetState/${entry.slot}/cleanup-diagnostic`, () => sdk.taskGetState(entry.task)));
            } catch (diagnosticError) {
              observedState = `diagnostic-failed:${diagnosticError?.message ?? diagnosticError}`;
            }
            throw new Error(`${state.label}/task/${entry.slot} cleanup close state=${observedState}: ${error?.stack ?? error}`);
          }
          await expectOwnerRepeatDestroy(state, entry.taskRecord, `task/${entry.slot}/cleanup-double-destroy`);
          await closeTracked(state, entry.tokenRecord, `cancellation-token/${entry.slot}/cleanup`);
          await expectOwnerRepeatDestroy(state, entry.tokenRecord, `cancellation-token/${entry.slot}/cleanup-double-destroy`);
        }
        await boundedCall(state, 'executorShutdown', () => sdk.executorShutdown(executor));
        await closeTracked(state, executorRecord, 'executor');
        await expectOwnerRepeatDestroy(state, executorRecord, 'executor-double-destroy');
        await closeTracked(state, callbackRecord, 'callback');
        await expectOwnerRepeatDestroy(state, callbackRecord, 'callback-double-destroy');
      }
    },
  });
}

async function runWasmStress(globalDeadline, sdkFactories) {
  assertWasmArtifacts(repoRoot, resolvedWasmSdks(), resolvedFoundationWasm());
  return {
    memory: await runTimedLane('memory', () => runMemoryStress(globalDeadline, sdkFactories), globalDeadline, STRESS_CONFIG),
    collections: await runTimedLane('collections', () => runCollectionsStress(globalDeadline, sdkFactories), globalDeadline, STRESS_CONFIG),
    synchronization: await runTimedLane('synchronization', () => runSynchronizationStress(globalDeadline, sdkFactories), globalDeadline, STRESS_CONFIG),
    execution: await runTimedLane('execution', () => runExecutionStress(globalDeadline, sdkFactories), globalDeadline, STRESS_CONFIG),
  };
}

async function main() {
  assertStressContract(STRESS_CONFIG);
  if (process.argv.includes('--contract-only')) {
    console.log('OFSTD_STRESS_CONTRACT seed=31031 workers=4 iterations=64 durationBudgetMs=6000 callTimeoutMs=2000 timeoutCleanupGraceMs=250 progressGapBudgetMs=2000 laneTimeoutMs=15000 globalDeadlineMs=90000 resourceLimits=bounded cleanup=required');
    return;
  }

  if (process.argv.includes('--negative-unsupported')) {
    try {
      throw blockedError('fixture capability unsupported=1');
    } catch (error) {
      assert.equal(error?.code, 'STRESS_BLOCKED', 'unsupported fixture 必须使用统一阻塞码');
      assert.match(String(error?.message), /^STRESS_BLOCKED /, 'unsupported fixture 必须 fail-closed');
      console.error(`[OFSTD_STRESS_NEGATIVE] ${error.message}`);
      process.exitCode = 2;
      return;
    }
  }

  if (process.argv.includes('--native-only')) {
    const nativeDeadline = createDeadline(STRESS_CONFIG.globalDeadlineMs);
    const timeoutCleanup = verifyForcedTimeoutCleanup(repoRoot, nativeDeadline);
    const native = runNativeStress(repoRoot, STRESS_CONFIG, nativeDeadline, outputLayout);
    console.log(JSON.stringify({ native, timeoutCleanup }, null, 2));
    return;
  }

  const fullRunDeadline = createDeadline(STRESS_CONFIG.globalDeadlineMs);
  const tempDir = mkRepoTempDir(repoRoot, ['tests', 'ofstd', 'stress'], 'run');
  let summary = null;
  let failure = null;
  let cleanupVerified = false;
  try {
    const sdkFactories = await prepareStressSdkFactories({
      specs: WASM_SDKS,
      globalDeadline: fullRunDeadline,
      createState,
      boundedCall,
      prepareSdk: (spec) => prepareWasmSdk(spec, resolve(tempDir, spec.id)),
    });
    const inProcessTimeoutCleanup = await verifyInProcessTimeoutCleanup({
      repoRoot,
      config: STRESS_CONFIG,
      createState,
      boundedCall,
      prepareSdk: async () => sdkFactories.get('memory_buffer'),
      globalDeadline: fullRunDeadline,
      mkRepoTempDir,
      cleanupRepoTempDir,
      existsSync,
    });
    const timeoutCleanup = verifyForcedTimeoutCleanup(repoRoot, fullRunDeadline);
    assertWasmArtifacts(repoRoot, resolvedWasmSdks(), resolvedFoundationWasm());
    const wasm = await runWasmStress(fullRunDeadline, sdkFactories);
    const native = runNativeStress(repoRoot, STRESS_CONFIG, fullRunDeadline, outputLayout);
    summary = {
      version: STRESS_CONFIG.version,
      seed: STRESS_CONFIG.seed,
      workers: STRESS_CONFIG.workerCount,
      operationBudget: STRESS_CONFIG.operationBudget,
      durationBudgetMs: STRESS_CONFIG.durationBudgetMs,
      callTimeoutMs: STRESS_CONFIG.callTimeoutMs,
      progressGapBudgetMs: STRESS_CONFIG.progressGapBudgetMs,
      laneTimeoutMs: STRESS_CONFIG.laneTimeoutMs,
      globalDeadlineMs: STRESS_CONFIG.globalDeadlineMs,
      resourceLimits: STRESS_CONFIG.resourceLimits,
      inProcessTimeoutCleanup,
      wasm,
      native,
      timeoutCleanup,
    };
  } catch (error) {
    failure = error;
  } finally {
    try {
      cleanupRepoTempDir(repoRoot, tempDir);
      cleanupVerified = !existsSync(tempDir);
    } catch (error) {
      failure ??= error;
    }
  }

  if (!cleanupVerified) failure ??= new Error(`STRESS_CLEANUP_FAILED temp root 未回收: ${tempDir}`);
  if (failure) {
    console.error(`[OFSTD_STRESS] ${failure?.stack ?? failure}`);
    process.exitCode = String(failure?.message ?? failure).startsWith('STRESS_BLOCKED') ? 2 : 1;
    return;
  }
  console.log(JSON.stringify({ ...summary, cleanup: 'verified' }, null, 2));
  console.log(`OFSTD_STRESS seed=${summary.seed} workers=${summary.workers} iterations=${summary.operationBudget} cleanup=verified liveness=bounded-observable failures=0`);
  if (gitWorktreeStatus() === '') {
    const commit = gitCommit();
    const receiptPath = writeFormalGateReceipt({
      receiptPath: `temp/ofstd-release/${parseVersionArg()}/formal-gates/stress/receipt.json`,
      gateName: 'stress',
      commit,
      command: { argv: process.argv.slice(1) },
      exitCode: 0,
      stdout: JSON.stringify(summary),
      structuredResult: summary,
      sourceBinding: { commit, worktreeStatus: '' },
    }).path;
    console.log(`OFSTD_STRESS receipt=${receiptPath}`);
  }
}

function resolveStressArtifact(logicalPath, ...rest) {
  const path = rest.length === 0 ? logicalPath : `${logicalPath.replaceAll('\\', '/')}/${rest.join('/')}`;
  if (path.startsWith('dist/') || path.startsWith('build/')) return resolveOfslLayoutPath(outputLayout, path);
  return resolve(repoRoot, path);
}

function resolvedWasmSdks() {
  return WASM_SDKS.map((spec) => ({
    ...spec,
    source: resolveStressArtifact(spec.source),
    wasm: resolveStressArtifact(spec.wasm),
  }));
}

function resolvedFoundationWasm() {
  return {
    ...FOUNDATION_WASM,
    source: resolveStressArtifact(FOUNDATION_WASM.source),
    wasm: resolveStressArtifact(FOUNDATION_WASM.wasm),
    directory: resolveStressArtifact(FOUNDATION_WASM.directory),
  };
}

function parseVersionArg() {
  const index = process.argv.indexOf('--version');
  return index >= 0 ? process.argv[index + 1] : '1.0.0';
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
