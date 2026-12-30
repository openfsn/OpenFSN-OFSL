import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const inventory = loadInventory();
const expectedCounts = new Map([
  ['M-Atomic', 1],
  ['M-Collections', 5],
  ['M-DeterministicRandom', 1],
  ['M-Execution', 8],
  ['M-Filesystem', 5],
  ['M-Language', 6],
  ['M-Memory', 1],
  ['M-Storage', 1],
  ['M-Synchronization', 11],
]);
const actualCounts = new Map();
for (const entry of inventory) actualCounts.set(entry.owner, (actualCounts.get(entry.owner) ?? 0) + 1);
assert.deepEqual(Object.fromEntries(actualCounts), Object.fromEntries(expectedCounts), 'map-set inventory owner/count 漂移');

const scope = JSON.parse(readText('tests/ofstd/migration/map-set-scope.json'));
assert.equal(scope.schemaVersion, 1, 'map-set scope schema 版本错误');
assert.deepEqual(scope.migratedOwners, [], 'map-set 不得伪造不存在的 OFSTD public map/set 迁移');
assert.deepEqual(Object.keys(scope.residualOwners).sort(), [...expectedCounts.keys()].sort(), 'map-set residual owner 不闭合');

const residualAnchors = new Map([
  ['M-Atomic', ['cpp/core/atomic/atomic_core.h', /values_/]],
  ['M-Collections', ['cpp/core/collections/collections_core.h', /maps_|sets_/]],
  ['M-DeterministicRandom', ['cpp/core/deterministic_random/deterministic_random_core.h', /engines_/]],
  ['M-Execution', ['cpp/core/execution/execution_core.cpp', /callbacks|futures/]],
  ['M-Filesystem', ['cpp/core/filesystem/filesystem_core.h', /files_|open_handles_/]],
  ['M-Language', ['cpp/core/language/language_core.h', /catalogs_/]],
  ['M-Memory', ['cpp/core/memory/memory_core.h', /buffers_/]],
  ['M-Storage', ['cpp/core/storage/storage_core.h', /store_/]],
  ['M-Synchronization', ['cpp/core/synchronization/synchronization_core.cpp', /std::map/]],
]);
for (const [owner, [relativePath, anchor]] of residualAnchors) {
  assert.match(readText(relativePath), anchor, `${owner} map-set residual 锚点漂移`);
  assert.equal(scope.residualOwners[owner].migratable, false, `${owner} 不得在无等价 API 时伪迁移`);
}

const memorySdk = readText('dist/cpp_sdk/memory/Memory.hpp');
assert.doesNotMatch(memorySdk, /\b(?:map|set)(?:Create|Insert|Erase|Find|Get|Put)\b/, 'Memory public SDK 意外出现 map/set API');

console.log(`[OFSTD v0.9 map/set] inventory=${inventory.length} migrated=0 residualOwners=${residualAnchors.size} publicOfstdMapApi=0`);

function readText(relativePath) {
  return readFileSync(resolve(repoRoot, relativePath), 'utf8');
}

function loadInventory() {
  const index = JSON.parse(readText('tests/ofstd/migration/inventory.json'));
  return index.parts.flatMap((partPath) => readText(partPath)
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => JSON.parse(line)))
    .filter((entry) => entry.capability === 'map-set');
}
