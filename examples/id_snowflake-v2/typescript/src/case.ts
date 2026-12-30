import { configureOfslRuntime } from '@openfsn/ofsl-runtime';
import { IDSnowflake } from '@openfsn/ofsl-id';

const CASE_ID = 'ID-SNOWFLAKE-PARITY-TS-001';
const UNIT = 'id_snowflake';
const EPOCH_MS = 1735689600000n;
const INITIAL_TIMESTAMP_MS = 1735689660000n;
const ROLLBACK_TIMESTAMP_MS = 1735689659999n;
const RECOVERY_TIMESTAMP_MS = 1735689660001n;
const FIXED_ID = 251658653696n;
const FIXED_NEXT_ID = 251658653697n;
const SEQUENCE_4095_ID = 251658657791n;
const RECOVERY_ID = 251662848000n;
const HIGH_ID = 9223372036854775807n;
const HIGH_TIMESTAMP_MS = 3934712855551n;
const U64_MAX = 18446744073709551615n;
const DATACENTER_ID = 3;
const WORKER_ID = 5;

type StableError = { code: number | string; name: string };
type ScenarioEvidence = { id: string; pass: true; error: StableError | null };

function ensure(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function errorCode(error: unknown): StableError | null {
  if (typeof error !== 'object' || error === null || !('code' in error)) return null;
  const value = error as { code: unknown; name?: unknown };
  if (typeof value.code !== 'number' && typeof value.code !== 'string') return null;
  return { code: value.code, name: typeof value.name === 'string' ? value.name : 'OFSLError' };
}

async function expectError(
  action: () => Promise<unknown>,
  expectedCode: number,
  expectedName: string,
): Promise<StableError> {
  try {
    await action();
  } catch (error) {
    const actual = errorCode(error);
    ensure(actual?.code === expectedCode, '错误码不一致');
    ensure(actual.name === expectedName, '错误名称不一致');
    return actual;
  }
  throw new Error('预期错误未抛出');
}

function ensureState(
  state: Awaited<ReturnType<IDSnowflake['exportState']>>,
  lastTimestampMs: bigint,
  lastSequence: number,
  initialized = true,
) {
  ensure(state.schemaVersion === 1, 'Snowflake64State schemaVersion 非法');
  ensure(state.epochMs === EPOCH_MS, 'Snowflake64State epochMs 非法');
  ensure(state.datacenterId === DATACENTER_ID && state.workerId === WORKER_ID,
    'Snowflake64State 节点非法');
  ensure(state.initialized === initialized, 'Snowflake64State initialized 非法');
  ensure(state.lastTimestampMs === lastTimestampMs, 'Snowflake64State lastTimestampMs 非法');
  ensure(state.lastSequence === lastSequence, 'Snowflake64State lastSequence 非法');
  ensure(typeof state.epochMs === 'bigint' && typeof state.lastTimestampMs === 'bigint',
    'Snowflake64State u64 必须保持 bigint');
}

export async function runCase(wasmUrl: string | URL) {
  const resources = new Set<IDSnowflake>();
  const scenarios: ScenarioEvidence[] = [];
  try {
    configureOfslRuntime({ moduleUrls: { [UNIT]: wasmUrl } });

    const generator = await IDSnowflake.create(EPOCH_MS, DATACENTER_ID, WORKER_ID, null);
    resources.add(generator);
    const firstId = await generator.next(INITIAL_TIMESTAMP_MS);
    const secondId = await generator.next(INITIAL_TIMESTAMP_MS);
    ensure(firstId === FIXED_ID && secondId === FIXED_NEXT_ID, '固定场景 ID 不确定');
    ensure(typeof firstId === 'bigint' && typeof secondId === 'bigint', 'ID 必须保持 bigint');
    const activeState = await generator.exportState();
    ensureState(activeState, INITIAL_TIMESTAMP_MS, 1);
    const firstParts = await IDSnowflake.parse(firstId, EPOCH_MS);
    ensure(firstParts.timestampMs === INITIAL_TIMESTAMP_MS
      && firstParts.datacenterId === DATACENTER_ID
      && firstParts.workerId === WORKER_ID
      && firstParts.sequence === 0,
    '固定场景 parse 结果非法');

    const restored = await IDSnowflake.create(EPOCH_MS, DATACENTER_ID, WORKER_ID, activeState);
    resources.add(restored);
    ensure(await restored.next(RECOVERY_TIMESTAMP_MS) === RECOVERY_ID, '恢复场景 ID 不确定');
    ensureState(await restored.exportState(), RECOVERY_TIMESTAMP_MS, 0);
    await generator.dispose();
    resources.delete(generator);
    const releasedError = await expectError(
      () => generator.exportState(), -4, 'OFSN_ERR_NOT_INITIALIZED');
    await restored.dispose();
    resources.delete(restored);
    scenarios.push({ id: 'fixed-create-next-parse-export-restore', pass: true, error: null });
    scenarios.push({ id: 'disposed-resource-is-not-initialized', pass: true, error: releasedError });

    const highParts = await IDSnowflake.parse(HIGH_ID, EPOCH_MS);
    ensure(highParts.timestampMs === HIGH_TIMESTAMP_MS
      && highParts.datacenterId === 31
      && highParts.workerId === 31
      && highParts.sequence === 4095,
    '高位 u64 parse 结果非法');
    ensure(typeof highParts.timestampMs === 'bigint', '高位 timestampMs 必须保持 bigint');
    scenarios.push({ id: 'high-u64-parse-without-number-loss', pass: true, error: null });

    const boundary = await IDSnowflake.create(EPOCH_MS, DATACENTER_ID, WORKER_ID, null);
    resources.add(boundary);
    const boundaryError = await expectError(
      () => boundary.next(EPOCH_MS - 1n), -2, 'OFSN_ERR_INVALID_ARG');
    await expectError(() => boundary.next(U64_MAX), -2, 'OFSN_ERR_INVALID_ARG');
    ensureState(await boundary.exportState(), 0n, 0, false);
    await boundary.dispose();
    resources.delete(boundary);
    scenarios.push({ id: 'timestamp-boundaries-fail-closed', pass: true, error: boundaryError });

    const exhausted = await IDSnowflake.create(EPOCH_MS, DATACENTER_ID, WORKER_ID, {
      schemaVersion: 1,
      epochMs: EPOCH_MS,
      datacenterId: DATACENTER_ID,
      workerId: WORKER_ID,
      initialized: true,
      lastTimestampMs: INITIAL_TIMESTAMP_MS,
      lastSequence: 4094,
    });
    resources.add(exhausted);
    ensure(await exhausted.next(INITIAL_TIMESTAMP_MS) === SEQUENCE_4095_ID,
      '序列 4095 ID 不确定');
    ensureState(await exhausted.exportState(), INITIAL_TIMESTAMP_MS, 4095);
    const exhaustedError = await expectError(
      () => exhausted.next(INITIAL_TIMESTAMP_MS), -6, 'OFSN_ERR_RESOURCE_EXHAUSTED');
    ensureState(await exhausted.exportState(), INITIAL_TIMESTAMP_MS, 4095);
    ensure(await exhausted.next(RECOVERY_TIMESTAMP_MS) === RECOVERY_ID, '耗尽后恢复 ID 不确定');
    await exhausted.dispose();
    resources.delete(exhausted);
    scenarios.push({
      id: 'sequence-4094-4095-exhaustion-state-recovery',
      pass: true,
      error: exhaustedError,
    });

    const rollback = await IDSnowflake.create(EPOCH_MS, DATACENTER_ID, WORKER_ID, null);
    resources.add(rollback);
    ensure(await rollback.next(INITIAL_TIMESTAMP_MS) === FIXED_ID, '回拨场景初始 ID 不确定');
    const rollbackError = await expectError(
      () => rollback.next(ROLLBACK_TIMESTAMP_MS), -7, 'OFSN_ERR_BUSY');
    ensureState(await rollback.exportState(), INITIAL_TIMESTAMP_MS, 0);
    ensure(await rollback.next(RECOVERY_TIMESTAMP_MS) === RECOVERY_ID, '回拨后恢复 ID 不确定');
    await rollback.dispose();
    resources.delete(rollback);
    scenarios.push({
      id: 'rollback-error-state-unchanged-valid-time-recovery',
      pass: true,
      error: rollbackError,
    });

    return {
      schemaVersion: 'ofsl.source-free-ts-wasm.example@1',
      package: '@openfsn/ofsl-id',
      unit: UNIT,
      runtime: 'ts-wasm',
      caseId: CASE_ID,
      status: 'pass' as const,
      resourcesReleased: resources.size === 0,
      numericTransport: 'bigint',
      scenarios,
      errorCode: null,
    };
  } catch (error) {
    return {
      schemaVersion: 'ofsl.source-free-ts-wasm.example@1',
      package: '@openfsn/ofsl-id',
      unit: UNIT,
      runtime: 'ts-wasm',
      caseId: CASE_ID,
      status: 'fail' as const,
      resourcesReleased: resources.size === 0,
      numericTransport: 'bigint',
      scenarios,
      errorCode: errorCode(error),
    };
  } finally {
    await Promise.all([...resources].map((resource) => resource.dispose().catch(() => undefined)));
  }
}
