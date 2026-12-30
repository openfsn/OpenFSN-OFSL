import assert from 'node:assert/strict';
import test from 'node:test';

import { summarizeCompositeEvidence } from '../../scripts/release/build-audit-report.mjs';

test('composite active 产物未闭合时必须阻断', () => {
  const gates = summarizeCompositeEvidence({
    enabledTargets: ['ts', 'cpp_sdk'],
    tier1: ['wasm', 'cpp'],
    activeArtifactsReady: false,
  });
  assert.deepEqual(gates.map((gate) => gate.name), [
    'composite-active-product-artifacts',
    'composite-active-runtime',
  ]);
  assert.equal(gates[0].status, 'not_delivered');
  assert.equal(gates[0].blocking.code, 'ARTIFACT_MISSING');
});

test('active target 与 adapter 齐全仍不能替代 runtime 实跑', () => {
  const gates = summarizeCompositeEvidence({
    enabledTargets: ['ts', 'cpp_sdk'],
    tier1: ['wasm', 'cpp'],
    activeArtifactsReady: true,
  });
  assert.equal(gates[0].status, 'passed');
  assert.equal(gates[1].status, 'skipped');
  assert.equal(gates[1].blocking.code, 'TEST_MATRIX_FAILED');
});

test('active C++ Native 与 TS/WASM 实跑后 runtime gate 才通过', () => {
  const gates = summarizeCompositeEvidence({
    enabledTargets: ['ts', 'cpp_sdk'],
    tier1: ['wasm', 'cpp'],
    activeArtifactsReady: true,
    activeRuntimeRoundtripReady: true,
    activeRuntimeRoundtripSummary: 'matrix exit 0',
  });
  assert.equal(gates[0].status, 'passed');
  assert.equal(gates[1].status, 'passed');
  assert.match(gates[1].summary, /C\+\+ Native 与 TS\/WASM runtime 已实跑/);
});
