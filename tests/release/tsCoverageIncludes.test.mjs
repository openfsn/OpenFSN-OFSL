import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import test from 'node:test';
import { tsCoverageIncludes } from '../../scripts/release/coverage-ts.mjs';

const repoRoot = resolve(import.meta.dirname, '../..');
const coverageRoot = resolve(repoRoot, 'temp/coverage-fixture/sdk-temp');
const c8Require = createRequire(createRequire(import.meta.url).resolve('c8/package.json'));
const TestExclude = c8Require('test-exclude');

function instrumented(path) {
  return new TestExclude({ cwd: repoRoot, include: tsCoverageIncludes(coverageRoot) }).shouldInstrument(resolve(repoRoot, path));
}

test('原 c8 筛选器必须计入 canonical Crypto barrel 与嵌套 owner', () => {
  const sdkRoot = resolve(coverageRoot, 'ofsl-matrix-crypto-abc/current-sdk');
  assert.equal(instrumented(resolve(sdkRoot, 'Crypto.js')), true);
  assert.equal(instrumented(resolve(sdkRoot, 'owners/hash/SHA256.js')), true);
});

test('原 Runtime HTTP/server/websocket 分母不得被路径修复排除', () => {
  for (const name of ['browser-network-http.js', 'browser-network-server.js', 'browser-network-websocket.js']) {
    assert.equal(instrumented(`packages/ofsl-runtime/dist/${name}`), true);
  }
});

test('历史 Crypto.mjs facade 和其他临时交付不构成当前 SDK 覆盖对象', () => {
  assert.equal(instrumented(resolve(coverageRoot, 'ofsl-crypto-wasm-sdk-abc/Crypto.mjs')), false);
  assert.equal(instrumented(resolve(coverageRoot, 'ofsl-matrix-other-abc/current-sdk/Other.js')), false);
  assert.equal(instrumented(resolve(coverageRoot, 'ofsl-matrix-crypto-abc/current-sdk/node_modules/other/index.js')), false);
});
