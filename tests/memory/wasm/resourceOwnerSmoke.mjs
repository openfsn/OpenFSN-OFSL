import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { createAdapterContext } from '../../framework/adapter-context.mjs';
import { loadDirectOwnerSdk } from '../../framework/adapters/wasm.mjs';
import { cleanupRepoTempDir, mkRepoTempDir } from '../../framework/temp-root.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const manifest = JSON.parse(readFileSync(resolve(repoRoot, 'tests/modules/ofstd/memory_buffer.matrix.manifest.json'), 'utf8'));
const tempDir = mkRepoTempDir(repoRoot, ['tests', 'memory'], 'resource-owner-smoke');
let buffer;

try {
  const { Buffer } = await loadDirectOwnerSdk(createAdapterContext({ repoRoot, module: 'memory_buffer', manifest, tempDir }));
  buffer = await Buffer.createCopy(new Uint8Array([1, 2, 3]), 4n);
  assert.deepEqual(await buffer.read(0n, 3n), new Uint8Array([1, 2, 3]));
  await buffer.append(new Uint8Array([4]));
  await assert.rejects(
    () => buffer.append(new Uint8Array([5])),
    (error) => error?.code === -6,
    '超过 maxSize 必须按资源耗尽 fail-closed',
  );
  assert.deepEqual(await buffer.read(0n, 4n), new Uint8Array([1, 2, 3, 4]));
  await buffer.dispose();
  await assert.rejects(
    () => buffer.size(),
    (error) => error?.code === -4,
    'Buffer dispose 后读取必须 fail-closed',
  );
  await buffer.dispose();
  await assert.rejects(
    () => buffer.read(0n, 1n),
    (error) => error?.code === -4,
    'Buffer 重复 dispose 幂等后继续读取仍必须 fail-closed',
  );
  buffer = null;
  console.log('OFSTD_RESOURCE_MEMORY_TS checks=read,capacity,use-after-dispose,double-dispose failures=0');
} finally {
  if (buffer) await buffer.dispose().catch(() => {});
  cleanupRepoTempDir(repoRoot, tempDir);
}
