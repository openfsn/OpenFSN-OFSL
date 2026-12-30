import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const inventory = loadInventory();
const expectedCounts = new Map([
  ['M-Collections', 16],
  ['M-Composite', 36],
  ['M-Crypto', 18],
  ['M-Execution', 6],
  ['M-Filesystem', 68],
  ['M-Language', 28],
  ['M-Numeric', 17],
  ['M-Ofstd', 7],
  ['M-Runtime', 15],
  ['M-Synchronization', 5],
]);
const actualCounts = new Map();
for (const entry of inventory) actualCounts.set(entry.owner, (actualCounts.get(entry.owner) ?? 0) + 1);
assert.deepEqual(Object.fromEntries(actualCounts), Object.fromEntries(expectedCounts), 'string-text inventory owner/count 漂移');

const residualAnchors = new Map([
  ['M-Collections', ['cpp/core/collections/collections_core.cpp', /quoteJsonBytes|decodeJsonString/]],
  ['M-Composite', ['cpp/core/composite/composite_core.cpp', /CompositeCore::extractField/]],
  ['M-Crypto', ['cpp/core/crypto/crypto_internal.cpp', /Botan::/]],
  ['M-Execution', ['cpp/core/execution/execution_core.cpp', /resultJson/]],
  ['M-Filesystem', ['cpp/core/filesystem/filesystem_core.cpp', /validateControlledUri/]],
  ['M-Language', ['cpp/core/language/language_core.cpp', /LanguageCore::toUtf8/]],
  ['M-Numeric', ['cpp/core/numeric/numeric_core.cpp', /validateDecimalGrammar/]],
  ['M-Ofstd', ['cpp/core/ofstd/ofstd_canonical_json.h', /CanonicalJsonValidator/]],
  ['M-Synchronization', ['cpp/core/synchronization/synchronization_core.cpp', /queueResultJson/]],
]);
for (const [owner, [relativePath, anchor]] of residualAnchors) {
  assert.ok(actualCounts.has(owner), `${owner} 缺少 string-text inventory`);
  assert.match(readText(relativePath), anchor, `${owner} residual owner 锚点漂移`);
}

const runtimeUtf8 = readText('cpp/runtime/ofsn_utf8.h');
assert.match(runtimeUtf8, /#include "\.\.\/core\/ofstd\/ofstd_utf8\.h"/, 'Runtime 必须复用 OFSTD UTF-8 真源');
assert.match(runtimeUtf8, /ofsl::ofstd::decodeUtf8CodePoint/, 'Runtime 必须调用 OFSTD UTF-8 解码');
assert.doesNotMatch(runtimeUtf8, /const std::uint8_t byte0|is_continuation|byte0 >= 0xC2U/, 'Runtime 不得保留第二套 UTF-8 解码规则');

console.log(`[OFSTD v0.9 string/text] inventory=${inventory.length} runtimeUtf8=ofstd residualOwners=${residualAnchors.size}`);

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
    .filter((entry) => entry.capability === 'string-text');
}
