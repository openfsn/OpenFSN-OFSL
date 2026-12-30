import assert from 'node:assert/strict';
import { runOfstdFuzz } from '../../../scripts/release/ofstd-fuzz.mjs';
import { runOfstdSanitizerGate, sanitizerModules } from '../../../scripts/release/sanitizerOfstdCpp.mjs';
import { gitCommit, gitWorktreeStatus } from '../../../scripts/release/lib/release-utils.mjs';
import { writeFormalGateReceipt } from '../../../scripts/release/lib/formal-gate-receipt.mjs';

assert.ok(sanitizerModules.includes('execution'), '统一 OFSTD sanitizer 必须覆盖 active execution');

const fuzzMissingToolchain = await runOfstdFuzz({
  sanitizer: 'asan-ubsan',
  toolchainOverride: { available: false, missing: ['测试 em++'] },
});
assert.equal(fuzzMissingToolchain.status, 'blocked');
assert.notEqual(fuzzMissingToolchain.status, 'passed');

const missingToolchain = await runOfstdSanitizerGate({
  toolchainOverride: { available: false, missing: ['测试 em++'] },
});
assert.equal(missingToolchain.status, 'blocked');
assert.notEqual(missingToolchain.status, 'passed');
assert.match(missingToolchain.blocking.code, /ENVIRONMENT_BLOCKED/);
const invalidDeadline = await runOfstdSanitizerGate({ deadlineMs: 0 });
assert.equal(invalidDeadline.status, 'blocked');
assert.notEqual(invalidDeadline.status, 'passed');

if (process.argv.includes('--contract-only')) {
  console.log('OFSTD_SANITIZER_CONTRACT fuzz-asan=required fuzz-ubsan=required asan=required ubsan=required tsan=blocked-on-missing-or-timeout deadline=required');
  process.exit(0);
}

const fuzz = await runOfstdFuzz({ sanitizer: 'asan-ubsan' });
console.log(`[ofstd:sanitizer:fuzz] ${fuzz.status}: ${fuzz.summary}`);
if (fuzz.status !== 'passed') process.exit(1);

const result = await runOfstdSanitizerGate();
console.log(`[ofstd:sanitizer] ${result.status}: ${result.summary}`);
if (result.status !== 'passed') process.exit(1);
if (gitWorktreeStatus() === '') {
  const commit = gitCommit();
  const receiptPath = writeFormalGateReceipt({
    receiptPath: `temp/ofstd-release/${parseVersionArg()}/formal-gates/sanitizer/receipt.json`,
    gateName: 'sanitizer',
    commit,
    command: { argv: process.argv.slice(1) },
    exitCode: 0,
    stdout: `${fuzz.summary}\n${result.summary}`,
    structuredResult: { fuzz, sanitizer: result },
    sourceBinding: { commit, worktreeStatus: '' },
  }).path;
  console.log(`[ofstd:sanitizer] receipt=${receiptPath}`);
}

function parseVersionArg() {
  const index = process.argv.indexOf('--version');
  return index >= 0 ? process.argv[index + 1] : '1.0.0';
}
