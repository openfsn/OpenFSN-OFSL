import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';

import { runNativeFixture } from '../../../scripts/native/run-with-vcvars.mjs';

const repoRoot = resolve(import.meta.dirname, '..', '..', '..');
const testSource = resolve(repoRoot, 'tests/language/native/language_core_v2_test.cpp');
const coreSource = resolve(repoRoot, 'cpp/core/language/language_core.cpp');

if (process.platform !== 'win32') {
  throw new Error('Language Core v2 focused gate requires Windows MSVC');
}

const tempDir = mkdtempSync(resolve(repoRoot, 'temp/language-core-v2-'));
const executable = resolve(tempDir, 'language-core-v2.exe');
try {
  const result = runNativeFixture({
    cwd: repoRoot,
    sources: [testSource, coreSource],
    includeDirectories: [resolve(repoRoot, 'cpp/core/language')],
    output: executable,
    label: 'Language Core v2 focused test',
    compileTimeout: 60_000,
    runTimeout: 30_000,
  });
  assert.equal(result.compile.status, 0,
    [result.compile.error?.message, result.compile.stdout, result.compile.stderr].filter(Boolean).join('\n'));
  assert.ok(result.run, 'Language Core v2 编译成功后必须返回运行结果');
  assert.equal(result.run.status, 0,
    [result.run.error?.message, result.run.stdout, result.run.stderr].filter(Boolean).join('\n'));
  if (result.run.stdout) process.stdout.write(result.run.stdout);
  if (result.run.stderr) process.stderr.write(result.run.stderr);
} finally {
  rmSync(tempDir, { recursive: true, force: true });
}
