import assert from 'node:assert/strict';

import { sha256OfCanonicalJson } from '../../../scripts/release/lib/release-utils.mjs';

export function buildOfstdGreenEvidence({
  migrationRunId,
  sourceCoverage,
  wave1,
  wave2,
  aggregate,
  bindings,
}) {
  assert.match(migrationRunId ?? '', /^[0-9a-f]{64}$/u, 'OFSTD evidence migrationRunId 无效');
  assert.match(sourceCoverage?.digest ?? '', /^[0-9a-f]{64}$/u, 'OFSTD source coverage digest 无效');
  assert.ok(Number.isInteger(sourceCoverage?.pathCount) && sourceCoverage.pathCount > 0,
    'OFSTD source coverage pathCount 无效');
  const normalizedWave1 = normalizeWaveEvidence(wave1);
  const normalizedWave2 = normalizeWaveEvidence(wave2);
  const normalizedAggregate = normalizeWaveEvidence(aggregate);
  const normalizedBindings = normalizeBindingEvidence(bindings);
  assert.equal(normalizedWave1.stage, 'ofstd-wave1', '统一门禁 Wave1 stage 漂移');
  assert.equal(normalizedWave2.stage, 'ofstd-wave2', '统一门禁 Wave2 stage 漂移');
  assert.equal(normalizedAggregate.stage, 'ofstd-aggregate', '统一门禁 Aggregate stage 漂移');
  return {
    schemaVersion: 'ofsl-ofstd-green-evidence-v1',
    migrationRunId,
    sourceCoverage,
    wave1: normalizedWave1,
    wave2: normalizedWave2,
    aggregate: normalizedAggregate,
    bindings: normalizedBindings,
  };
}

export function normalizeWaveEvidence(summary) {
  assert.equal(summary?.schemaVersion, 'ofsl-ofstd-wave-receipt-v1', 'OFSTD Wave receipt schemaVersion 无效');
  assert.ok(['ofstd-wave1', 'ofstd-wave2', 'ofstd-aggregate'].includes(summary.stage),
    'OFSTD Wave stage 无效');
  assert.equal(summary.firstFailure, null, `${summary.stage} 存在 failure`);
  assert.equal((summary.handlers ?? []).flatMap((handler) => handler.failures ?? []).length, 0,
    `${summary.stage} 存在 RED failure`);
  for (const step of (summary.handlers ?? []).flatMap((handler) => handler.steps ?? [])) {
    assert.equal(step.status, 0, `${summary.stage} 子步骤退出码非零`);
    assert.equal(step.passed, true, `${summary.stage} 子步骤未通过`);
  }
  const targetRowCount = Object.values(summary.allocation?.targetRowCounts ?? {})
    .reduce((total, count) => total + count, 0);
  const base = {
    stage: summary.stage,
    targetRowCount,
    resultDigest: sha256OfCanonicalJson(withoutPerformanceMetadata(summary)),
  };
  if (summary.stage === 'ofstd-wave1') {
    assert.equal(targetRowCount, 70, 'OFSTD Wave1 target rows 必须为70');
    return { receiptName: 'OFSTD_WAVE1_GREEN', ...base };
  }
  if (summary.stage === 'ofstd-wave2') {
    assert.equal(targetRowCount, 140, 'OFSTD Wave2 target rows 必须为140');
    assert.equal(summary.allocation?.methodAnchorCounts?.total, 106,
      'OFSTD Wave2 method anchors 必须为106');
    return {
      receiptName: 'OFSTD_WAVE2_GREEN',
      ...base,
      methodAnchorCount: summary.allocation.methodAnchorCounts.total,
    };
  }
  assert.equal(targetRowCount, 42, 'OFSTD Aggregate target rows 必须为42');
  const aggregate = summary.allocation?.aggregate;
  assert.equal(aggregate?.rowCount, 42, 'OFSTD Aggregate allocation rowCount 必须为42');
  assert.equal(aggregate?.actionCounts?.delete, 24, 'OFSTD Aggregate delete methods 必须为24');
  assert.equal(Object.keys(aggregate?.unitCounts ?? {}).length, 11, 'OFSTD Aggregate units 必须为11');
  return {
    ...base,
    unitCount: Object.keys(aggregate.unitCounts).length,
    deletedMethodCount: aggregate.actionCounts.delete,
  };
}

export function normalizeBindingEvidence(receipt) {
  assert.equal(receipt?.schemaVersion, 'ofsl-ofstd-bindings-receipt-v2', 'OFSTD bindings receipt schemaVersion 无效');
  assert.equal(receipt?.stage, 'ofstd-bindings', 'OFSTD bindings stage 无效');
  assert.equal(receipt.failures?.length, 0, 'OFSTD bindings 存在 failure');
  assert.equal(receipt.activeUnits?.length, 12, 'OFSTD bindings units 必须为12');
  assert.equal(receipt.coverage?.publicMethods, 220, 'OFSTD bindings public methods 必须为220');
  for (const step of receipt.steps ?? []) {
    assert.equal(step.status, 0, `OFSTD bindings ${step.step} 退出码非零`);
    assert.equal(step.passed, true, `OFSTD bindings ${step.step} 未通过`);
  }
  const surface = stepStdout(receipt, 'typed-public-surface');
  const surfaceMatch = /OFSTD_BINDING_SURFACE units=(\d+) methods=(\d+) targets=(\d+) vectors=(\d+).*rawHandle=(\d+) stubs=(\d+) failures=(\d+)/u.exec(surface);
  assert.ok(surfaceMatch, 'OFSTD bindings surface receipt 无法解析');
  assert.deepEqual(surfaceMatch.slice(1).map(Number), [12, 220, 2, 112, 0, 0, 0],
    'OFSTD bindings surface 计数漂移');
  const cpp = stepStdout(receipt, 'cpp-sdk-native-core');
  assert.match(cpp, /OFSTD_CPP_SDK_BINDING units=12 typedCollections=5 checks=16 failures=0/u,
    'OFSTD C++ SDK binding receipt 漂移');
  const parity = JSON.parse(stepStdout(receipt, 'ts-sdk-wasm-parity'));
  const native = parity.vectors?.native;
  const wasm = parity.vectors?.wasm;
  assert.deepEqual(native, { total: 102, positive: 79, negative: 23, skipped: 0 },
    'OFSTD Native vector 计数漂移');
  assert.deepEqual(wasm, { total: 102, positive: 79, negative: 23, skipped: 0 },
    'OFSTD WASM vector 计数漂移');
  assert.deepEqual(parity.vectors?.nativeSkipped, [], 'OFSTD Native skipped vectors 必须为空');
  assert.deepEqual(parity.vectors?.wasmSkipped, [], 'OFSTD WASM skipped vectors 必须为空');
  assert.equal(parity.vectors?.compared, 102, 'OFSTD Native/WASM parity compared 必须为102');
  return {
    stage: receipt.stage,
    unitCount: receipt.activeUnits.length,
    publicMethodCount: receipt.coverage.publicMethods,
    sharedVectorCount: Number(surfaceMatch[4]),
    nativeVectorCount: native.total,
    wasmVectorCount: wasm.total,
    skippedVectorCount: native.skipped + wasm.skipped,
    resultDigest: sha256OfCanonicalJson(stableBindingReceipt(receipt)),
  };
}

function stableBindingReceipt(receipt) {
  const stable = withoutPerformanceMetadata(receipt);
  const parityStep = stable.steps?.find((step) => step.step === 'ts-sdk-wasm-parity');
  for (const step of stable.steps ?? []) {
    delete step.stderr;
    delete step.error;
  }
  if (parityStep?.stdout) {
    const parity = JSON.parse(parityStep.stdout);
    parityStep.stdout = JSON.stringify(withoutPerformanceMetadata(parity));
  }
  return stable;
}

function withoutPerformanceMetadata(value) {
  if (Array.isArray(value)) return value.map(withoutPerformanceMetadata);
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value)
    .filter(([key]) => !['durationMs', 'buildDurations', 'performance'].includes(key))
    .map(([key, item]) => [key, withoutPerformanceMetadata(item)]));
}

function stepStdout(receipt, stepName) {
  const step = receipt.steps?.find((candidate) => candidate.step === stepName);
  assert.ok(step, `OFSTD bindings 缺少 ${stepName}`);
  assert.equal(typeof step.stdout, 'string', `OFSTD bindings ${stepName} stdout 缺失`);
  return step.stdout;
}
