import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const inventory = loadInventory();
const expectedCounts = new Map([
  ['M-Crypto', 11],
]);
const actualCounts = new Map();
for (const entry of inventory) actualCounts.set(entry.owner, (actualCounts.get(entry.owner) ?? 0) + 1);
assert.deepEqual(Object.fromEntries(actualCounts), Object.fromEntries(expectedCounts), 'span/view inventory owner/count 漂移');

const scope = JSON.parse(readText('tests/ofstd/migration/span-view-scope.json'));
assert.equal(scope.schemaVersion, 1, 'span/view scope schema 版本错误');
assert.deepEqual(scope.migratedOwners, [], '第三方 span 签名不得伪造为 OFSTD public view 迁移');
assert.deepEqual(Object.keys(scope.residualOwners), [...expectedCounts.keys()], 'span/view residual owner 不闭合');

const cryptoSources = new Map([
  ['cpp/core/crypto/crypto_asymmetric.cpp', [/std::span/, /#include <botan\//]],
  ['cpp/core/crypto/crypto_internal.h', [/std::span/, /#include <botan\/rng\.h>/]],
  ['cpp/core/crypto/crypto_internal.cpp', [/std::span/, /#include <botan\/kdf\.h>/]],
  ['cpp/core/crypto/crypto_kdf.cpp', [/std::span/, /#include <botan\/pwdhash\.h>/]],
]);
for (const [relativePath, anchors] of cryptoSources) {
  const source = readText(relativePath);
  for (const anchor of anchors) assert.match(source, anchor, `${relativePath} span/view adapter 锚点漂移`);
}
assert.equal(scope.residualOwners['M-Crypto'].migratable, false, 'M-Crypto 第三方 span 边界不得伪迁移');
assert.match(readText('dist/cpp_sdk/memory/Memory.hpp'), /std::span<const std::uint8_t>/, 'OFSTD C++ SDK ByteView 载体缺失');

console.log(`[OFSTD v0.9 span/view] inventory=${inventory.length} migrated=0 residualOwners=1 botanAdapter=${cryptoSources.size}`);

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
    .filter((entry) => entry.capability === 'span-view');
}
