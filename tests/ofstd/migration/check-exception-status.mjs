import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const inventory = loadInventory();
const expectedCounts = new Map([
  ['M-Crypto', 20],
  ['M-DeterministicRandom', 10],
  ['M-Execution', 16],
  ['M-Language', 2],
  ['M-Numeric', 2],
  ['M-Runtime', 6],
  ['M-Synchronization', 4],
]);
const scope = JSON.parse(readText('tests/ofstd/migration/exception-status-scope.json'));
const actualCounts = new Map();
for (const entry of inventory) {
  actualCounts.set(entry.owner, (actualCounts.get(entry.owner) ?? 0) + 1);
}
assert.deepEqual(Object.fromEntries(actualCounts), Object.fromEntries(expectedCounts), 'exception/status inventory owner/count 漂移');
assert.deepEqual(scope.migratedOwners, [
  'M-DeterministicRandom',
  'M-Execution',
  'M-Numeric',
  'M-Runtime',
  'M-Synchronization',
], 'exception/status migrated owner 漂移');
assert.deepEqual(Object.keys(scope.residualOwners).sort(), [
  'M-Crypto',
  'M-Language',
  'M-Runtime',
].sort(), 'exception/status residual owner 漂移');

const mapper = readText(scope.canonicalMapper);
assert.match(mapper, /statusFromException/);
assert.match(mapper, /OFSN_ERR_RESOURCE_EXHAUSTED/);
assert.match(mapper, /OFSN_ERR_INVALID_ARG/);
assert.match(mapper, /OFSN_ERR_BUSY/);
assert.match(mapper, /OFSN_ERR_NOT_SUPPORTED/);
assert.match(mapper, /CallbackStatusError/);
assert.match(mapper, /OFSN_ERR_INTERNAL/);
assert.doesNotMatch(mapper, /OFSN_ERR_[A-Z0-9_]+\s+-\d+/, 'exception/status 不得新增错误码真源');

for (const owner of scope.migratedOwners) {
  const paths = [...new Set(inventory.filter((entry) => entry.owner === owner).map((entry) => entry.path))];
  assert.ok(paths.some((relativePath) => /statusFromException/.test(readText(relativePath))), `${owner} 未接入唯一 status mapper`);
}
for (const [owner, residual] of Object.entries(scope.residualOwners)) {
  assert.ok(actualCounts.has(owner), `${owner} 缺少 residual inventory`);
  assert.match(readText(residual.path), new RegExp(residual.pattern), `${owner} residual adapter 锚点漂移`);
}

const allMigratedPaths = [...new Set(scope.migratedOwners.flatMap((owner) => inventory
  .filter((entry) => entry.owner === owner)
  .map((entry) => entry.path)))];
const mapperCalls = allMigratedPaths.reduce((count, relativePath) => (
  count + (readText(relativePath).match(/statusFromException/g) ?? []).length
), 0);
assert.ok(mapperCalls >= scope.minimumMapperCalls, '普通 Core/PAL status mapper 调用数不足');

console.log(`[OFSTD v0.9 exception/status] inventory=${inventory.length} migratedOwners=${scope.migratedOwners.length} residualOwners=${Object.keys(scope.residualOwners).length} mapperCalls=${mapperCalls}`);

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
    .filter((entry) => entry.capability === 'exception-status');
}
