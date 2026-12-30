import assert from 'node:assert/strict';
import test, { after } from 'node:test';

import {
  DIRECT_STRING_RUNTIME_TARGETS,
  cleanupDirectStringRuntimeFixture,
  runDirectStringRuntimeTarget,
} from './directStringRealRuntimeFixture.mjs';

after(async () => cleanupDirectStringRuntimeFixture());

const expectedLayers = Object.freeze({
  cpp: 'generated-cpp-sdk/native-exe',
  wasm: 'generated-ts-sdk/real-emscripten-wasm',
});

for (const target of DIRECT_STRING_RUNTIME_TARGETS) {
  test(`${target} 必须通过生成 SDK facade 真实执行 direct-string/shared typed-buffer fixture`, {
    timeout: 180_000,
  }, async () => {
    const receipt = await runDirectStringRuntimeTarget(target);

    assert.equal(receipt.target, target);
    assert.equal(receipt.layer, expectedLayers[target]);
    assert.equal(receipt.claimCeiling, 'generated-sdk-test-fixture-integration');
    assert.deepEqual(receipt.scenarios, [
      'direct-string-empty',
      'direct-string-unicode-nul',
      'bytes-b2s-retry',
      'json-unicode',
      'optional-probe-absent',
      'optional-final-absent',
    ]);
    assert.equal(receipt.calls, 12, 'receipt 必须给出精确的实际 C ABI 调用计数');
    assert.equal(receipt.outstandingAllocations, 0, '每个 lane 结束时跨边界分配必须归零');
    assert.equal(receipt.facade, true, 'lane 必须调用生成 SDK facade，不能只调 binding');
  });
}
