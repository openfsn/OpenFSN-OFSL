import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  FUZZ_DRIVER_SOURCE,
  FUZZ_CPP_SOURCES,
  loadFuzzManifest,
  runOfstdFuzz,
  validateFuzzManifest,
} from '../../../scripts/release/ofstd-fuzz.mjs';

const manifest = loadFuzzManifest();
const tempParent = resolve(import.meta.dirname, '..', '..', '..', 'temp', 'tests', 'ofstd', 'fuzz');
const tempEntries = () => (existsSync(tempParent)
  ? readdirSync(tempParent, { withFileTypes: true }).map((entry) => entry.name).sort()
  : []);
assert.equal(manifest.seed, '31031');
assert.equal(manifest.iterationBudget, 96);
assert.equal(manifest.maxInputBytes, 256);
assert.ok(manifest.globalDeadlineMs >= 1000);
assert.ok(FUZZ_CPP_SOURCES.includes(FUZZ_DRIVER_SOURCE));

assert.throws(
  () => validateFuzzManifest({ ...manifest, iterationBudget: 0 }),
  '预算为 0 必须 fail-closed',
);
assert.throws(
  () => validateFuzzManifest({ ...manifest, seed: 'not-a-number' }),
  '非数字 seed 必须 fail-closed',
);
assert.equal((await runOfstdFuzz({ deadlineMs: 0 })).status, 'blocked');
assert.equal((await runOfstdFuzz({ deadlineMs: -1 })).status, 'blocked');

const missingToolchain = await runOfstdFuzz({ toolchainOverride: { available: false, missing: ['测试 em++'] } });
assert.equal(missingToolchain.status, 'blocked');
assert.notEqual(missingToolchain.status, 'passed');

const beforeTimeout = tempEntries();
const timeout = await runOfstdFuzz({ deadlineMs: 1, timeoutProbe: true });
assert.equal(timeout.status, 'blocked');
assert.notEqual(timeout.status, 'passed');
assert.match(timeout.summary, /真实子进程 timeout/);
assert.deepEqual(tempEntries(), beforeTimeout, 'forced timeout 后必须清理 fuzz 临时目录');

if (process.argv.includes('--contract-only')) {
  console.log('OFSTD_FUZZ_CONTRACT seed=31031 iterations=96 deterministic=required blocked=fail-closed timeout=fail-closed');
  process.exit(0);
}

const beforeSuccess = tempEntries();
const first = await runOfstdFuzz();
if (first.status !== 'passed') {
  console.error(`[ofstd:fuzz] ${first.status}: ${first.summary}`);
  process.exit(1);
}
const second = await runOfstdFuzz();
if (second.status !== 'passed') {
  console.error(`[ofstd:fuzz] ${second.status}: ${second.summary}`);
  process.exit(1);
}
assert.equal(first.receipt, second.receipt, '相同 seed/预算/corpus 必须得到相同 fuzz receipt');
assert.deepEqual(tempEntries(), beforeSuccess, '成功运行后必须清理 fuzz 临时目录');
console.log(`[ofstd:fuzz] passed: ${first.receipt} deterministic=passed`);
