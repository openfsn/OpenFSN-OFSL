import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { createAdapterContext } from '../../framework/adapter-context.mjs';
import { loadDirectOwnerSdk } from '../../framework/adapters/wasm.mjs';
import { cleanupRepoTempDir, mkRepoTempDir } from '../../framework/temp-root.mjs';
import { runGenerator } from '../../../scripts/generator/generate-from-idl.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const manifest = JSON.parse(readFileSync(
  resolve(repoRoot, 'tests/modules/ofstd/synchronization.matrix.manifest.json'),
  'utf8',
));
const renderTempDir = mkRepoTempDir(repoRoot, ['tests', 'synchronization'], 'resource-owner-render');
// WHY：使用两个独立 WASM 实例证明资源 owner token 不能跨线性内存复用。
const primaryTempDir = mkRepoTempDir(repoRoot, ['tests', 'synchronization'], 'resource-owner-primary');
const foreignTempDir = mkRepoTempDir(repoRoot, ['tests', 'synchronization'], 'resource-owner-foreign');
const render = runGenerator({ moduleName: 'synchronization', outputRoot: renderTempDir });
assert.deepEqual(render.failures, [], 'synchronization controlled owner render must succeed');
const sdkSourceRoot = resolve(renderTempDir, 'dist/ts/synchronization');
let condition;
let mutex;
let foreignMutex;
let accidentalCrossCondition;

try {
  const { Condition, Mutex } = await loadDirectOwnerSdk(createAdapterContext({
    repoRoot,
    module: 'synchronization',
    manifest,
    tempDir: primaryTempDir,
    sdkSourceRoot,
  }));
  const { Mutex: ForeignMutex } = await loadDirectOwnerSdk(createAdapterContext({
    repoRoot,
    module: 'synchronization',
    manifest,
    tempDir: foreignTempDir,
    sdkSourceRoot,
  }));

  mutex = await Mutex.create();
  condition = await Condition.create(mutex);
  foreignMutex = await ForeignMutex.create();
  try {
    accidentalCrossCondition = await Condition.create(foreignMutex);
    assert.fail('Condition.create must reject a Mutex from another WASM instance');
  } catch (error) {
    if (error instanceof assert.AssertionError) throw error;
    assert.equal(error?.code, -4, 'cross-instance Mutex must map to OFSN_ERR_NOT_INITIALIZED');
  }
  console.log('OFSTD_RESOURCE_SYNCHRONIZATION_TS checks=same-instance,cross-instance failures=0');
} finally {
  if (accidentalCrossCondition) await accidentalCrossCondition.dispose().catch(() => {});
  if (condition) await condition.dispose().catch(() => {});
  if (mutex) await mutex.dispose().catch(() => {});
  if (foreignMutex) await foreignMutex.dispose().catch(() => {});
  cleanupRepoTempDir(repoRoot, primaryTempDir);
  cleanupRepoTempDir(repoRoot, foreignTempDir);
  cleanupRepoTempDir(repoRoot, renderTempDir);
}
