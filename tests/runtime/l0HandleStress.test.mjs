// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave1c-security-baseline-and-fixes
// L0 GenerationalHandleTable 句柄表压测入口：编译并执行 l0_handle_stress_test.cpp（110 万单线程 + 120 万 8 线程，验证 0 UAF / 0 ABA）。
import assert from 'node:assert/strict';
import { dirname, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { runNativeFixture } from '../../scripts/native/run-with-vcvars.mjs';
import { cleanupRepoTempDir, mkRepoTempDir } from '../framework/temp-root.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const stressSourcePath = resolve(repoRoot, 'tests/runtime/native/l0_handle_stress_test.cpp');

test('L0 GenerationalHandleTable 230 万次单线程与多线程压测保持 0 UAF / 0 ABA', () => {
  const tempDir = mkRepoTempDir(repoRoot, ['tests'], 'l0-handle-stress');
  try {
    const executable = resolve(
      tempDir,
      process.platform === 'win32' ? 'l0_handle_stress_test.exe' : 'l0_handle_stress_test',
    );
    const result = runNativeFixture({
      cwd: tempDir,
      sources: [stressSourcePath],
      includeDirectories: [repoRoot, resolve(repoRoot, 'cpp/runtime')],
      output: executable,
      linkLibraries: [],
      runArguments: [],
      label: 'L0 handle stress fixture',
      timeout: 120_000,
    });
    assert.equal(
      result.compile.status,
      0,
      `l0_handle_stress_test 编译失败:\n${result.compile.stdout ?? ''}\n${result.compile.stderr ?? ''}`,
    );
    assert.ok(result.run, 'l0_handle_stress_test 编译成功后必须执行产物');
    assert.equal(
      result.run.status,
      0,
      `l0_handle_stress_test 运行失败:\n${result.run.stdout ?? ''}\n${result.run.stderr ?? ''}`,
    );
    const output = `${result.run.stdout ?? ''}${result.run.stderr ?? ''}`;
    assert.match(output, /l0_handle_stress_test PASS/u);
    assert.match(output, /0 UAF \/ 0 ABA/u);
  } finally {
    cleanupRepoTempDir(repoRoot, tempDir);
  }
});
