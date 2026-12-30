import assert from 'node:assert/strict';

export async function prepareStressSdkFactories({ specs, prepareSdk, globalDeadline, createState, boundedCall }) {
  const state = createState('wasm/准备', globalDeadline);
  const factories = new Map();
  for (const spec of specs) {
    assertPreparationRemaining(globalDeadline);
    const factory = await boundedCall(state, spec.id, () => prepareSdk(spec), {
      timeoutMs: globalDeadline - Date.now(),
    });
    assertPreparationRemaining(globalDeadline);
    assert.equal(typeof factory, 'function', `${spec.id} 准备结果必须是创建工厂`);
    factories.set(spec.id, factory);
  }
  return factories;
}

function assertPreparationRemaining(globalDeadline) {
  if (!Number.isFinite(globalDeadline) || Date.now() >= globalDeadline) {
    throw new Error('STRESS_TIMEOUT SDK 准备超过原全局 deadline');
  }
}

export async function verifyInProcessTimeoutCleanup({
  repoRoot,
  config,
  createState,
  boundedCall,
  createSdk,
  prepareSdk = async () => createSdk,
  globalDeadline = Date.now() + config.globalDeadlineMs,
  mkRepoTempDir,
  cleanupRepoTempDir,
  existsSync,
}) {
  const tempDir = mkRepoTempDir(repoRoot, ['tests', 'ofstd', 'stress'], 'in-process-timeout');
  let state = null;
  let timeoutObserved = false;
  let sdkDestroyed = false;
  let sdk = null;
  try {
    assertPreparationRemaining(globalDeadline);
    const createPrepared = await prepareSdk({ tempDir });
    assertPreparationRemaining(globalDeadline);
    state = createState('in-process-timeout', Math.min(globalDeadline, Date.now() + 5_000));
    sdk = await boundedCall(state, 'fixture/sdk-create', () => createPrepared({ tempDir }));
    try {
      await boundedCall(state, 'fixture/abortable-call', (signal) => new Promise((resolveValue, reject) => {
        signal.addEventListener('abort', () => {
          boundedCall(state, 'fixture/abort-destroy', () => sdk.destroy()).then(() => {
            sdkDestroyed = true;
            resolveValue('cancelled');
          }, reject);
        }, { once: true });
      }), { timeoutMs: 10 });
    } catch (error) {
      assert.match(String(error?.message), /^STRESS_TIMEOUT /, 'in-process timeout 必须保留 timeout receipt');
      timeoutObserved = true;
    }
    assert.equal(state.inFlight, 0, 'in-process timeout 后底层 operation 必须已结束');
    await boundedCall(state, 'fixture/sdk-destroy', () => {
      assert.equal(sdkDestroyed, true, '取消必须真实完成 SDK destroy');
    });
  } finally {
    try {
      if (sdk !== null && !sdkDestroyed) await boundedCall(state, 'fixture/finally-destroy', () => sdk.destroy());
    } finally {
      cleanupRepoTempDir(repoRoot, tempDir);
      assert.equal(existsSync(tempDir), false, 'in-process timeout temp 必须回收');
    }
  }
  assert.equal(timeoutObserved, true, 'in-process timeout 必须被观测');
  assert.equal(sdkDestroyed, true, 'in-process timeout 后必须完成 sdk destroy');
  return 'in-process-timeout:abort-wait-destroy-cleanup-verified';
}

export async function runTimedLane(label, callback, globalDeadline, config) {
  const remaining = Math.min(
    config.laneTimeoutMs,
    Number.isFinite(globalDeadline) ? globalDeadline - Date.now() : config.laneTimeoutMs,
  );
  if (remaining <= 0) throw new Error(`STRESS_TIMEOUT wasm/${label} lane 超过 global deadline`);
  let timer;
  const controller = new AbortController();
  const operation = Promise.resolve().then(() => callback(globalDeadline, controller.signal));
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`STRESS_TIMEOUT wasm/${label} lane timeout`)), remaining);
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
        settlementTimer = setTimeout(() => resolveValue(false), config.timeoutCleanupGraceMs);
      }),
    ]);
    clearTimeout(settlementTimer);
    if (!settled) throw new Error(`${error.message}; lane operation 未在取消 grace 内结束，cleanup fail-closed`);
    throw error;
  } finally {
    clearTimeout(timer);
  }
}
