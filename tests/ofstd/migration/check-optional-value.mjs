import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const inventory = loadInventory();
const expectedCounts = new Map([
  ['M-Collections', 11],
  ['M-Composite', 2],
  ['M-Execution', 2],
  ['M-Filesystem', 2],
]);
const actualCounts = new Map();
for (const entry of inventory) actualCounts.set(entry.owner, (actualCounts.get(entry.owner) ?? 0) + 1);
assert.deepEqual(Object.fromEntries(actualCounts), Object.fromEntries(expectedCounts), 'optional/value inventory owner/count 漂移');

const scope = JSON.parse(readText('tests/ofstd/migration/optional-value-scope.json'));
assert.equal(scope.schemaVersion, 1, 'optional/value scope schema 版本错误');
assert.deepEqual(scope.migratedOwners, [], 'optional/value 不得伪造不存在的 OFSTD public Optional API 迁移');
assert.deepEqual(Object.keys(scope.residualOwners).sort(), [...expectedCounts.keys()].sort(), 'optional/value residual owner 不闭合');

const residualAnchors = new Map([
  ['M-Collections', ['cpp/core/collections/collections_core.h', /std::optional<std::uint64_t>/]],
  ['M-Composite', ['cpp/core/composite/composite_core.h', /std::optional<std::string>/]],
  ['M-Execution', ['cpp/core/execution/execution_core.cpp', /std::optional/]],
  ['M-Filesystem', ['cpp/core/filesystem/filesystem_core.cpp', /std::optional/]],
]);
for (const [owner, [relativePath, anchor]] of residualAnchors) {
  assert.match(readText(relativePath), anchor, `${owner} optional/value residual 锚点漂移`);
  assert.equal(scope.residualOwners[owner].migratable, false, `${owner} 不得在无等价 API 时伪迁移`);
}

const cAbiBody = readText('scripts/generator/lib/emit-context-c-abi-body.mjs');
assert.match(cAbiBody, /out_present/, 'C ABI optional presence contract 缺失');
assert.match(cAbiBody, /result\.has_value\(\)/, 'C ABI optional result 未保留 has_value 语义');
assert.match(readText('ofsl/schema/idl.v1.schema.json'), /"const": "optional"/, 'IDL optional schema 缺失');
assert.match(readText('cpp/c_api/ofsn_composite.h'), /out_present/, 'C ABI optional composite 输出缺失');
assert.match(readText('cpp/c_api/ofsn_collections.h'), /out_present/, 'C ABI optional collections 输出缺失');

console.log(`[OFSTD v0.9 optional/value] inventory=${inventory.length} migrated=0 residualOwners=${residualAnchors.size} publicOfstdOptionalApi=0`);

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
    .filter((entry) => entry.capability === 'optional-value');
}
