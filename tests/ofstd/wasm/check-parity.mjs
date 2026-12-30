import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import {
  assertActiveTargetBoundary,
  buildLane,
  compareRecords,
  repoRoot,
  runCollectionsLane,
  runExecutionLane,
  runFoundationLane,
  runVectorLane,
} from '../native/conformance-corpus.mjs';
import { resolveRunnerLayout } from '../../framework/ofslRunnerLayout.mjs';
import { assertValidatedBuildReuse } from '../../../scripts/sdk/pack.mjs';
import { ofstdReleaseUnits } from '../../../scripts/release/module-profiles.mjs';

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  console.log(JSON.stringify(await runParity({
    build: process.argv.includes('--build'),
    reuseValidatedBuild: process.argv.includes('--reuse-validated-build'),
  }), null, 2));
}

export async function runParity({
  build = false,
  reuseValidatedBuild = false,
  deadline = Date.now() + 30 * 60 * 1000,
  outputLayout = null,
  runner = {},
} = {}) {
  const activeLayout = outputLayout ?? resolveRunnerLayout({ sourceRoot: repoRoot });
  if (reuseValidatedBuild) {
    assertValidatedBuildReuse({
      moduleNames: ofstdReleaseUnits(),
      compositionName: 'ofstd',
      outputBaseRoot: activeLayout.paths.outputBaseRoot,
      layout: activeLayout,
    });
  }
  const steps = { buildLane, runFoundationLane, assertWasmFoundationMemoryIsolation,
    runVectorLane, runCollectionsLane, runExecutionLane, assertActiveTargetBoundary, ...runner };
  outputLayout = activeLayout;
  const buildDurations = {};
  let wasmSdkBuildSession = null;
  if (build) {
    let startedAt = Date.now();
    steps.buildLane('cpp', { deadline, outputLayout });
    buildDurations.nativeMs = Date.now() - startedAt;
    startedAt = Date.now();
    steps.buildLane('wasm', { deadline, outputLayout,
      onWasmSdkBuilt: (session) => { wasmSdkBuildSession = session; } });
    buildDurations.wasmMs = Date.now() - startedAt;
  }
  const nativeFoundation = steps.runFoundationLane('cpp', { deadline, outputLayout });
  const wasmFoundation = steps.runFoundationLane('wasm', { deadline, outputLayout });
  assert.deepEqual(nativeFoundation, wasmFoundation, 'Foundation 版本/向量证据不一致');
  const foundationMemoryIsolation = await steps.assertWasmFoundationMemoryIsolation(outputLayout.paths.generated);

  const native = await steps.runVectorLane('cpp', { capture: true, deadline, outputLayout });
  const wasm = await steps.runVectorLane('wasm', { capture: true, deadline, outputLayout, wasmSdkBuildSession });
  const wasmSkipSet = new Set(wasm.skipped);
  const nativeComparableRecords = new Map(
    [...native.records].filter(([key]) => !wasmSkipSet.has(key)),
  );
  const parity = compareRecords(nativeComparableRecords, wasm.records);
  assert.deepEqual(native.counts, { total: 402, positive: 316, negative: 86, skipped: 0 }, 'Native corpus 计数漂移');
  assert.deepEqual(wasm.counts, { total: 402, positive: 316, negative: 86, skipped: 0 }, 'WASM corpus 计数漂移');
  assert.equal(nativeComparableRecords.size, 402, 'Native 可比较记录数漂移');
  assert.equal(wasm.records.size, 402, 'WASM 记录数漂移');
  assert.equal(parity.compared, 402, 'Native/WASM 共同比较数漂移');
  // 86 个负向向量中 deterministic_random/engine-uniform-and-uuid-stateful-kat 末步为 destroy-engine 成功，故终值 error 精确为 85。
  assert.equal(parity.errors, 85, 'Native/WASM 共同错误数漂移');
  assert.deepEqual(parity.wasmOnly, [], '已绑定 active method 不得保留 WASM-only 结果');
  assert.deepEqual(native.skipped, [], 'Native lane 不得保留 adapter-specific skip');
  assert.deepEqual(wasm.skipped, [], 'WASM lane 不得保留 adapter-specific skip');

  const nativeCollections = await steps.runCollectionsLane('cpp', { build: false, deadline, outputLayout });
  const wasmCollections = await steps.runCollectionsLane('wasm', { build: false, deadline, outputLayout, wasmSdkBuildSession });
  assert.deepEqual(nativeCollections, { checks: 16, suite: 'COLLECTIONS_TYPED_SDK' }, 'Native Collections receipt 漂移');
  assert.deepEqual(wasmCollections, { checks: 20, suite: 'COLLECTIONS_WASM_RUNTIME' }, 'WASM Collections receipt 漂移');
  const execution = await steps.runExecutionLane({ build: build || reuseValidatedBuild, deadline, outputLayout, wasmSdkBuildSession });
  const targets = steps.assertActiveTargetBoundary();

  return {
    lane: 'parity',
    buildDurations,
    foundation: nativeFoundation,
    foundationMemoryIsolation,
    vectors: {
      native: native.counts,
      wasm: wasm.counts,
      nativeSkipped: native.skipped,
      wasmSkipped: wasm.skipped,
      compared: parity.compared,
      errorParity: parity.errors,
    },
    collections: { native: nativeCollections, wasm: wasmCollections },
    execution,
    activeTargets: targets.active,
    frozenTargetsNotStartedByDefault: targets.frozen,
  };
}

async function assertWasmFoundationMemoryIsolation(generatedRoot) {
  const modulePath = resolve(generatedRoot, 'wasm/foundation/foundation.js');
  const createFoundationModule = (await import(pathToFileURL(modulePath).href)).default;
  const left = await createFoundationModule();
  const right = await createFoundationModule();
  let leftPointer = 0;
  let rightPointer = 0;
  try {
    leftPointer = left._ofsn_alloc(8n);
    rightPointer = right._ofsn_alloc(8n);
    assert.notEqual(leftPointer, 0, '左 WASM 实例分配失败');
    assert.notEqual(rightPointer, 0, '右 WASM 实例分配失败');
    assert.notStrictEqual(left.HEAPU8.buffer, right.HEAPU8.buffer, 'WASM 实例不得共享线性内存');
    left.HEAPU8.fill(0xa5, leftPointer, leftPointer + 8);
    assert.deepEqual(
      [...right.HEAPU8.slice(rightPointer, rightPointer + 8)],
      Array(8).fill(0),
      '一个 WASM 实例写入不得污染另一个实例',
    );
    return true;
  } finally {
    if (leftPointer !== 0) left._ofsn_free(leftPointer);
    if (rightPointer !== 0) right._ofsn_free(rightPointer);
  }
}
