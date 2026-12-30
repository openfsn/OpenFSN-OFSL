import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';

import { runNativeFixture } from '../../scripts/native/run-with-vcvars.mjs';

const repoRoot = resolve(import.meta.dirname, '..', '..');
const fixturePath = resolve(repoRoot, 'tests/id_snowflake/id_snowflake_core_test.cpp');
const corePath = resolve(repoRoot, 'cpp/core/id_snowflake/id_snowflake_core.cpp');
const anchorPath = resolve(repoRoot, 'cpp/core/id_snowflake/id_snowflake_generated_core_anchor.cpp');
const randomPath = resolve(repoRoot, 'cpp/runtime/ofsn_runtime.cpp');

function compileAndRun() {
  const tempDir = mkdtempSync(resolve(repoRoot, 'temp/id-snowflake-core-'));
  const executablePath = resolve(tempDir, process.platform === 'win32' ? 'id-snowflake-core.exe' : 'id-snowflake-core');
  try {
    const result = runNativeFixture({
      cwd: repoRoot,
      sources: [fixturePath, corePath, anchorPath, randomPath],
      includeDirectories: [resolve(repoRoot, 'cpp')],
      libraries: process.platform === 'win32' ? ['bcrypt.lib'] : [],
      output: executablePath,
      label: 'id_snowflake Core fixture',
      compileTimeout: 60_000,
      runTimeout: 30_000,
    });
    assert.equal(result.compile.status, 0, [result.compile.error?.message, result.compile.stdout, result.compile.stderr].filter(Boolean).join('\n'));
    assert.ok(result.run, 'Core fixture 编译成功后必须返回运行结果');
    assert.equal(result.run.status, 0, [result.run.error?.message, result.run.stdout, result.run.stderr].filter(Boolean).join('\n'));
    return result.run.stdout;
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
}

test('G2 Snowflake64 Core 红绿测试夹具', () => {
  const output = compileAndRun().trim();
  assert.match(output, /^ID_SNOWFLAKE_CORE checks=\d+ failures=0$/u);
});
