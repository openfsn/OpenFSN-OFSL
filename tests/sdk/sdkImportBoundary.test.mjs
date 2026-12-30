import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { runTestProcess } from '../framework/run-test-process.mjs';

const repoRoot = fileURLToPath(new URL('../../', import.meta.url));
const workerPath = fileURLToPath(new URL('./support/sdkImportBoundaryWorker.mjs', import.meta.url));

for (const entry of ['build-sdk.mjs', 'sdk-packages.mjs']) {
  test(`${entry} 仅导入元数据入口时不加载编译器`, () => {
    const result = runTestProcess(process.execPath, [workerPath, entry], {
      cwd: repoRoot,
      encoding: 'utf8',
      shell: false,
      windowsHide: true,
      timeout: 30_000,
    });
    assert.ifError(result.error);
    assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  });
}
