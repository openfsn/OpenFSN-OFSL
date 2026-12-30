import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { createDeadline, runChecked } from '../core/native-conformance-runner.mjs';
import { cleanupRepoTempDir, mkRepoTempDir } from '../../framework/temp-root.mjs';
import { createOfslOutputLayoutEnvironment, resolveOfslLayoutPath } from '../../../scripts/lib/ofsl-output-layout.mjs';
import { resolveRunnerLayout } from '../../framework/ofslRunnerLayout.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const outputLayout = resolveRunnerLayout({ sourceRoot: repoRoot });
const layoutEnvironment = createOfslOutputLayoutEnvironment(outputLayout);
const deadline = createDeadline(30 * 60 * 1000);
const node = process.execPath;
const receipts = new Set();

runOfslChecked({
  executable: node,
  args: ['scripts/wasm/build-module-wasm.mjs', '--module', 'memory'],
  cwd: repoRoot,
  deadline,
  label: 'Memory WASM resource build',
});
runOfslChecked({
  executable: node,
  args: ['scripts/native/build-module-native.mjs', '--module', 'memory'],
  cwd: repoRoot,
  deadline,
  label: 'Memory Native resource build',
});
runOfslChecked({
  executable: node,
  args: ['scripts/sdk/build-sdk.mjs', '--module', 'memory'],
  cwd: repoRoot,
  deadline,
  label: 'Memory active SDK resource build',
});
runRuntime({
  executable: node,
  args: ['tests/memory/wasm/resourceOwnerSmoke.mjs'],
  cwd: repoRoot,
  deadline,
  label: 'Memory active canonical owner WASM resource',
  expected: [/OFSTD_RESOURCE_MEMORY_TS checks=read,capacity,use-after-dispose,double-dispose failures=0/],
  receipt: 'memory.ts',
});

const nativeMemoryExecutable = resolveOfslLayoutPath(outputLayout, `build/native/memory/${process.platform === 'win32'
  ? 'memory_resource_test.exe'
  : 'memory_resource_test'}`);
assert.ok(existsSync(nativeMemoryExecutable), `缺少 Memory Native resource executable: ${nativeMemoryExecutable}`);
runRuntime({
  executable: nativeMemoryExecutable,
  cwd: repoRoot,
  deadline,
  label: 'Memory Native resource scenario',
  expected: [/MEMORY_CPP_RESOURCE_SMOKE failures=0/],
  receipt: 'memory.native',
});

runRuntime({
  executable: node,
  args: ['tests/modules/ofstd/check-matrix.mjs', '--suite=collections', '--build'],
  cwd: repoRoot,
  deadline,
  label: 'Collections resource state machine',
  expected: [
    /COLLECTIONS_WASM_RUNTIME checks=20 failures=0/,
    /COLLECTIONS_TYPED_SDK checks=16 failures=0/,
  ],
  receipts: ['collections.wasm', 'collections.native'],
});
runRuntime({
  executable: node,
  args: ['tests/modules/ofstd/check-matrix.mjs', '--suite=synchronization', '--id=bounded-queue-stateful-kat'],
  cwd: repoRoot,
  deadline,
  label: 'Synchronization active WASM resource lifecycle',
  expected: [/synchronization\.matrix\.manifest\.json\/wasm passed cleanup=verified/],
  receipt: 'synchronization.wasm',
});
runRuntime({
  executable: node,
  args: ['tests/ofstd/check-atomic-synchronization-lifecycle.mjs'],
  cwd: repoRoot,
  deadline,
  label: 'Atomic/Synchronization lifecycle and destroy race',
  expected: [/ATOMIC_SYNCHRONIZATION_LIFECYCLE checks=\d+ failures=0/],
  receipt: 'synchronization.native',
});
runRuntime({
  executable: node,
  args: ['tests/execution/checkRuntime.mjs', '--adapter=cpp,wasm'],
  cwd: repoRoot,
  deadline,
  label: 'Execution wait/cancel/callback/thread resources',
  expected: [/EXECUTION_CPP checks=\d+ failures=0/, /WASM_TS_CALLBACK checks=13 failures=0/],
  receipts: ['execution.cpp', 'execution.wasm'],
});
runTimeoutCleanupProbe();
receipts.add('timeout.cleanup');

const expectedReceipts = [
  'memory.ts', 'memory.native', 'collections.wasm', 'collections.native',
  'synchronization.wasm', 'synchronization.native', 'execution.cpp', 'execution.wasm',
  'timeout.cleanup',
];
assert.deepEqual([...receipts].sort(), expectedReceipts.sort(), 'resource concurrency receipt 汇总不完整');

console.log(`OFSTD_RESOURCE_CONCURRENCY receipts=${receipts.size}/${expectedReceipts.length} failures=0 cleanup=verified deadline=verified`);

function runTimeoutCleanupProbe() {
  const tempDir = mkRepoTempDir(repoRoot, ['tests', 'ofstd', 'concurrency'], 'timeout-probe');
  try {
    assert.throws(
      () => runOfslChecked({
        executable: node,
        args: ['-e', 'setTimeout(() => {}, 60000)'],
        cwd: tempDir,
        deadline: Math.min(deadline, Date.now() + 250),
        label: 'resource concurrency forced-timeout probe',
      }),
      /timeout/i,
    );
  } finally {
    cleanupRepoTempDir(repoRoot, tempDir);
  }
  assert.equal(existsSync(tempDir), false, 'forced-timeout probe 临时目录未清理');
  console.log('OFSTD_RESOURCE_CONCURRENCY_TIMEOUT cleanup=verified');
}

function runRuntime({ expected, receipt, receipts: receiptList, ...spec }) {
  const result = runOfslChecked(spec);
  const output = `${result.stdout ?? ''}\n${result.stderr ?? ''}`;
  for (const pattern of expected) assert.match(output, pattern, `${spec.label} receipt 缺失`);
  for (const id of receiptList ?? [receipt]) receipts.add(id);
  return result;
}

function runOfslChecked(spec) {
  return runChecked({
    ...spec,
    env: { ...layoutEnvironment, ...(spec.env ?? {}) },
  });
}
