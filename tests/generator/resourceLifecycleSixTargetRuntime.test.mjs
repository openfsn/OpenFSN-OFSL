import assert from 'node:assert/strict';
import test, { after } from 'node:test';

import {
  RESOURCE_LIFECYCLE_RUNTIME_TARGETS,
  cleanupResourceLifecycleRuntimeFixture,
  runResourceLifecycleRuntimeTarget,
} from './resourceLifecycleSixTargetRuntimeFixture.mjs';

after(async () => cleanupResourceLifecycleRuntimeFixture());

const expectedLayers = Object.freeze({
  cpp: 'generated-cpp-sdk/native-exe',
  wasm: 'generated-ts-sdk/real-emscripten-wasm',
});
const expectedFinalizers = Object.freeze({
  cpp: 'raii-silent',
  wasm: 'none-explicit-close',
});

for (const target of RESOURCE_LIFECYCLE_RUNTIME_TARGETS) {
  test(`${target} 必须通过 generated SDK facade 真实执行 owner/resource lifecycle smoke`, {
    timeout: 180_000,
  }, async () => {
    const receipt = await runResourceLifecycleRuntimeTarget(target);
    assert.equal(receipt.target, target);
    assert.equal(receipt.layer, expectedLayers[target]);
    assert.equal(receipt.claimCeiling, 'generated-sdk-lifecycle-test-fixture-integration');
    assert.deepEqual(receipt.scenarios, [
      'resource-first-idempotent',
      'resource-close-failure-retry',
      'wrong-owner-local-reject',
      'owner-first-dead-zero-downcall',
      'owner-close-first-error-dead',
      'finalizer-boundary',
    ]);
    assert.equal(receipt.finalizer, expectedFinalizers[target]);
    assert.equal(receipt.facade, true, 'lane 必须调用 generated SDK facade，不能只调 binding');
  });
}
