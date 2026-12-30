import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const inventory = loadInventory();
const expectedCounts = new Map([
  ['M-Collections', 15],
  ['M-Composite', 10],
  ['M-Crypto', 219],
  ['M-DeterministicRandom', 3],
  ['M-Execution', 15],
  ['M-Filesystem', 38],
  ['M-Language', 15],
  ['M-Logger', 7],
  ['M-Memory', 62],
  ['M-Ofstd', 1],
  ['M-Storage', 24],
  ['M-Synchronization', 3],
  ['M-Runtime', 3],
]);
const migratedOwners = new Set(['M-Filesystem', 'M-Collections', 'M-Synchronization', 'M-Execution']);
const residualAnchors = new Map([
  ['M-Crypto', ['cpp/core/crypto/crypto_asymmetric.cpp', /Botan::/]],
  ['M-DeterministicRandom', ['cpp/core/deterministic_random/deterministic_random_core.h', /std::mt19937_64/]],
  ['M-Language', ['cpp/core/language/language_core.cpp', /LanguageCore::readField/]],
  ['M-Memory', ['cpp/core/memory/memory_core.cpp', /class MemoryCore|MemoryCore::encodingEncode/]],
  ['M-Ofstd', ['cpp/core/ofstd/ofstd_storage.h', /ByteStorage/]],
  ['M-Storage', ['cpp/core/storage/storage_core.cpp', /StorageCore::readKeyField/]],
  ['M-Runtime', ['cpp/runtime/ofsn_context.cpp', /parse_permissions_array/]],
  ['M-Composite', ['cpp/core/composite/composite_core.cpp', /CompositeCore::extractField/]],
]);

const actualCounts = new Map();
for (const entry of inventory) {
  actualCounts.set(entry.owner, (actualCounts.get(entry.owner) ?? 0) + 1);
}
assert.deepEqual(Object.fromEntries(actualCounts), Object.fromEntries(expectedCounts), 'vector-bytes inventory owner/count 漂移');

for (const owner of migratedOwners) {
  assert.ok(actualCounts.has(owner), `${owner} 缺少 vector-bytes inventory`);
}
for (const [owner, [relativePath, anchor]] of residualAnchors) {
  assert.ok(actualCounts.has(owner), `${owner} 缺少 residual inventory`);
  assert.match(readText(relativePath), anchor, `${owner} residual owner 锚点漂移`);
}

const duplicateHelper = /\b(?:std::string\s+base64|encodeBase64|decodeBase64|kBase64Alphabet)\s*\(/;
const ordinaryPaths = [...new Set(inventory
  .filter((entry) => !['M-Memory', 'M-Ofstd'].includes(entry.owner))
  .map((entry) => entry.path))];
const duplicateHelpers = ordinaryPaths.filter((relativePath) => duplicateHelper.test(readText(relativePath)));
assert.deepEqual(duplicateHelpers, [], '普通 Core/Runtime 仍存在重复 Base64 helper');

console.log(`[OFSTD v0.9 vector/bytes] scope migrated=${[...migratedOwners].join(',')} residual=${residualAnchors.size} duplicateBase64=0`);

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
    .filter((entry) => entry.capability === 'vector-bytes');
}
