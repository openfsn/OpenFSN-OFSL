import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// @aiep ofsl-ofstd-v0-1-0-foundation-ssot-plan#feature/foundation-conformance
// Foundation 特例仍必须消费单一共享向量；各宿主 smoke 只负责执行同一契约，不另写口径。
const moduleDir = dirname(fileURLToPath(import.meta.url));

export function checkFoundationContract() {
  const vectors = JSON.parse(readFileSync(resolve(moduleDir, 'vectors/foundation.json'), 'utf8'));
  const requiredIds = [
    'alloc-zero',
    'alloc-nonzero',
    'free-null',
    'status-known',
    'status-unknown',
    'random-zero',
    'random-nonzero',
    'abi-version',
    'capability-known',
    'capability-unknown',
  ];
  const vectorIds = vectors.map((vector) => vector.id);
  assert.equal(new Set(vectorIds).size, vectorIds.length, 'Foundation vector id 必须唯一');
  for (const id of requiredIds) {
    assert.ok(vectorIds.includes(id), `Foundation 缺少 vector: ${id}`);
  }
  assert.equal(vectors.find(({ id }) => id === 'abi-version')?.expect?.version, '$OFSN_ABI_VERSION');
  assert.equal(vectors.find(({ id }) => id === 'capability-known')?.expect?.version, '$OFSN_OFSTD_VERSION');

  const knownAdapters = new Set(['wasm', 'cpp']);
  for (const vector of vectors) {
    for (const adapter of vector.adapters ?? knownAdapters) {
      assert.equal(knownAdapters.has(adapter), true, `${vector.id} 引用了未知 adapter ${adapter}`);
    }
  }
  return vectors.length;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const count = checkFoundationContract();
  console.log(`[OFSTD Foundation vectors] ${count} shared positive/negative vectors passed`);
}
