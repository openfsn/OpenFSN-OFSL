import assert from 'node:assert/strict';
import test from 'node:test';

import {
  buildOfstdGreenEvidence,
  normalizeBindingEvidence,
  normalizeWaveEvidence,
} from './ofstd-green-evidence.mjs';
import { parseOfstdStageEvidence } from './run-ofstd-green.mjs';
import {
  assertOfstdUnifiedGateBudget,
  OFSTD_UNIFIED_GATE_BUDGET_MS,
} from './ofstd-gate-performance.mjs';

test('统一门禁超过9分钟性能预算时必须在签发前失败', () => {
  assert.equal(OFSTD_UNIFIED_GATE_BUDGET_MS, 540_000);
  assert.doesNotThrow(() => assertOfstdUnifiedGateBudget(540_000));
  assert.throws(
    () => assertOfstdUnifiedGateBudget(540_001),
    /性能预算|540000/u,
  );
});

test('统一门禁必须把 Wave/Aggregate/Bindings 归一为 OFSTD_GREEN evidence', () => {
  const evidence = buildOfstdGreenEvidence({
    migrationRunId: 'a'.repeat(64),
    sourceCoverage: { pathCount: 80, digest: 'b'.repeat(64) },
    wave1: waveSummary('ofstd-wave1', { 'v2-ofstd-wave1-semantic': 69, 'v2-random-get-kat': 1 }),
    wave2: waveSummary('ofstd-wave2', { 'v2-ofstd-wave2-semantic': 140 }, {
      methodAnchorCounts: { total: 106, existing: { total: 12 }, newlyImplemented: 94 },
    }),
    aggregate: waveSummary('ofstd-aggregate', { 'v2-ofstd-aggregate-semantic': 42 }, {
      aggregate: {
        rowCount: 42,
        actionCounts: { delete: 24, move: 7, retain: 11 },
        unitCounts: Object.fromEntries(Array.from({ length: 11 }, (_, index) => [`unit-${index}`, {}])),
      },
    }),
    bindings: bindingReceipt(),
  });

  assert.equal(evidence.wave1.receiptName, 'OFSTD_WAVE1_GREEN');
  assert.equal(evidence.wave1.targetRowCount, 70);
  assert.equal(evidence.wave2.methodAnchorCount, 106);
  assert.equal(evidence.aggregate.deletedMethodCount, 24);
  assert.equal(evidence.bindings.publicMethodCount, 220);
  assert.equal(evidence.bindings.sharedVectorCount, 112);
  assert.equal(evidence.bindings.nativeVectorCount, 102);
  assert.equal(evidence.bindings.wasmVectorCount, 102);
  assert.equal(evidence.bindings.skippedVectorCount, 0);
});

test('任一 unified gate 子结果存在 failure 时必须拒绝归一', () => {
  const summary = waveSummary('ofstd-wave1', { 'v2-ofstd-wave1-semantic': 69, 'v2-random-get-kat': 1 });
  summary.firstFailure = { step: 'numeric-core' };
  assert.throws(() => normalizeWaveEvidence(summary), /failure|失败|RED/u);
});

test('Bindings parity 存在 skipped vector 时必须拒绝签发', () => {
  const receipt = bindingReceipt();
  receipt.steps[2].stdout = JSON.stringify({
    vectors: {
      native: { total: 102, positive: 79, negative: 23, skipped: 1 },
      wasm: { total: 102, positive: 79, negative: 23, skipped: 0 },
      nativeSkipped: ['atomic:skip'],
      wasmSkipped: [],
      compared: 101,
    },
  });
  assert.throws(() => normalizeBindingEvidence(receipt), /skipped|skip/u);
});

test('Bindings 拒绝使用旧 v1 混合日志收据', () => {
  const receipt = bindingReceipt();
  receipt.schemaVersion = 'ofsl-ofstd-bindings-receipt-v1';
  assert.throws(() => normalizeBindingEvidence(receipt), /schemaVersion/u);
});

test('Bindings 只解析完整 stdout JSON，stderr 诊断不污染 evidence digest', () => {
  const receipt = bindingReceipt();
  const parity = JSON.parse(receipt.steps[2].stdout);
  parity.diagnosticPadding = 'x'.repeat(13_000);
  receipt.steps[2].stdout = JSON.stringify(parity);
  receipt.steps[2].stderr = '[OFSL contract check] 诊断信息';
  const expected = normalizeBindingEvidence(receipt);

  receipt.steps[2].stderr = '另一条仅供诊断的 stderr';
  assert.equal(normalizeBindingEvidence(receipt).resultDigest, expected.resultDigest);
  assert.ok(receipt.steps[2].stdout.length > 12_000);
});

test('Bindings 不从混合日志中提取 JSON，且归一失败保留 stage/stdout/stderr', () => {
  const receipt = bindingReceipt();
  receipt.steps[2].stdout = `[OFSL contract check] 污染\n${receipt.steps[2].stdout}`;
  receipt.steps[2].stderr = '子进程 stderr 诊断';
  assert.throws(() => normalizeBindingEvidence(receipt), SyntaxError);

  assert.throws(() => parseOfstdStageEvidence('bindings', {
    status: 0,
    stdout: receipt.steps[2].stdout,
    stderr: receipt.steps[2].stderr,
  }), (error) => error.message.includes('bindings')
    && error.message.includes(receipt.steps[2].stdout)
    && error.message.includes(receipt.steps[2].stderr));
});

test('运行耗时只用于性能观察，不得污染确定性OFSTD evidence digest', () => {
  const waveLeft = waveSummary('ofstd-wave1', { 'v2-ofstd-wave1-semantic': 69, 'v2-random-get-kat': 1 });
  const waveRight = structuredClone(waveLeft);
  waveLeft.handlers[0].steps[0].durationMs = 10;
  waveRight.handlers[0].steps[0].durationMs = 999;
  assert.equal(normalizeWaveEvidence(waveLeft).resultDigest, normalizeWaveEvidence(waveRight).resultDigest);

  const bindingLeft = bindingReceipt();
  const bindingRight = structuredClone(bindingLeft);
  bindingLeft.steps[2].durationMs = 20;
  bindingRight.steps[2].durationMs = 888;
  const leftParity = JSON.parse(bindingLeft.steps[2].stdout);
  const rightParity = JSON.parse(bindingRight.steps[2].stdout);
  leftParity.buildDurations = { nativeMs: 10, wasmMs: 20 };
  rightParity.buildDurations = { nativeMs: 700, wasmMs: 900 };
  bindingLeft.steps[2].stdout = JSON.stringify(leftParity);
  bindingRight.steps[2].stdout = JSON.stringify(rightParity);
  bindingLeft.steps[2].stderr = '构建日志 A';
  bindingRight.steps[2].stderr = '构建日志 B';
  assert.equal(normalizeBindingEvidence(bindingLeft).resultDigest, normalizeBindingEvidence(bindingRight).resultDigest);
});

function waveSummary(stage, targetRowCounts, allocation = {}) {
  return {
    schemaVersion: 'ofsl-ofstd-wave-receipt-v1',
    stage,
    allocation: { targetRowCounts, ...allocation },
    handlers: [{ failures: [], steps: [{ status: 0, passed: true }] }],
    firstFailure: null,
  };
}

function bindingReceipt() {
  return {
    schemaVersion: 'ofsl-ofstd-bindings-receipt-v2',
    stage: 'ofstd-bindings',
    activeUnits: Array.from({ length: 12 }, (_, index) => `unit-${index}`),
    activeTargets: ['ts', 'cpp_sdk'],
    coverage: { publicMethods: 220 },
    failures: [],
    steps: [
      {
        step: 'typed-public-surface',
        status: 0,
        passed: true,
        stdout: 'OFSTD_BINDING_SURFACE units=12 methods=220 targets=2 vectors=112 legalNotSupported=0 wasmSmokes=10 smokeOwners=10 typed=1 rawHandle=0 stubs=0 failures=0',
        stderr: '',
      },
      {
        step: 'cpp-sdk-native-core',
        status: 0,
        passed: true,
        stdout: 'OFSTD_CPP_SDK_BINDING units=12 typedCollections=5 checks=16 failures=0',
        stderr: '',
      },
      {
        step: 'ts-sdk-wasm-parity',
        status: 0,
        passed: true,
        stdout: JSON.stringify({
          vectors: {
            native: { total: 102, positive: 79, negative: 23, skipped: 0 },
            wasm: { total: 102, positive: 79, negative: 23, skipped: 0 },
            nativeSkipped: [],
            wasmSkipped: [],
            compared: 102,
          },
        }),
        stderr: '',
      },
    ],
  };
}
