import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const inventory = loadInventory();
const expectedCounts = new Map([
  ['M-Crypto', 28],
  ['M-Language', 3],
  ['M-Logger', 8],
  ['M-Storage', 4],
]);
const actualCounts = new Map();
for (const entry of inventory) actualCounts.set(entry.owner, (actualCounts.get(entry.owner) ?? 0) + 1);
assert.deepEqual(Object.fromEntries(actualCounts), Object.fromEntries(expectedCounts), 'binary helper inventory owner/count 漂移');

const scope = JSON.parse(readText('tests/ofstd/migration/binary-helper-scope.json'));
assert.equal(scope.schemaVersion, 1, 'binary helper scope schema 版本错误');
assert.deepEqual([...scope.migratedOwners].sort(), [...expectedCounts.keys()].sort(), 'binary helper migrated owner 不闭合');
assert.deepEqual(scope.residualOwners, {}, 'binary helper 不得遗留未分类 owner');

const wrapper = readText('cpp/core/ofstd/ofstd_binary.h');
assert.match(wrapper, /ofsl::binary::readNumeric/, 'OFSTD binary read wrapper 缺失');
assert.match(wrapper, /ofsl::binary::writeNumeric/, 'OFSTD binary write wrapper 缺失');
assert.match(wrapper, /OFSN_BINARY_TYPE_UINT32/, 'binary wrapper 未固定 uint32 类型');
assert.match(wrapper, /OFSN_BINARY_BYTE_ORDER_BIG_ENDIAN/, 'binary wrapper 未固定 big-endian');

const targetFiles = [
  'cpp/core/crypto/crypto_asymmetric.cpp',
  'cpp/core/crypto/crypto_hmac.cpp',
  'cpp/core/crypto/crypto_internal.cpp',
  'cpp/core/crypto/crypto_kdf.cpp',
  'cpp/core/crypto/crypto_symmetric.cpp',
  'cpp/core/crypto/crypto_utility.cpp',
  'cpp/core/language/language_core.cpp',
  'cpp/core/logger/logger_core.cpp',
  'cpp/core/storage/storage_core.cpp',
];
for (const relativePath of targetFiles) {
  const source = readText(relativePath);
  assert.doesNotMatch(source, /std::uint32_t\s+(?:readU32Be|(?:LanguageCore|LoggerCore|StorageCore)::readU32Be)\s*\(/, `${relativePath} 仍定义 readU32Be`);
  assert.doesNotMatch(source, /\bvoid\s+(?:appendU32Be|(?:LanguageCore|LoggerCore|StorageCore)::appendU32Be)\s*\(/, `${relativePath} 仍定义 appendU32Be`);
  assert.doesNotMatch(source, /(?:internal::|LanguageCore::|LoggerCore::|StorageCore::)(?:readU32Be|appendU32Be)\s*\(/, `${relativePath} 仍调用旧 binary helper`);
}

const cmake = readText('cmake/ofsl-module.cmake');
assert.match(cmake, /cpp\/core\/binary\/binary_core\.cpp/, 'Native/WASM 未复用 Binary Core 源');
assert.match(readText('tests/modules/ofstd/vectors/binary.json'), /read-uint32-little-endian/, 'binary golden vector 缺失');
assert.match(readText('tests/ofstd/native/binary_core_test.cpp'), /0x1234/, 'binary native golden bytes 缺失');

console.log(`[OFSTD v0.9 binary] inventory=${inventory.length} migratedOwners=${scope.migratedOwners.length} residualOwners=0 duplicateHelpers=0`);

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
    .filter((entry) => entry.capability === 'binary-helper');
}
