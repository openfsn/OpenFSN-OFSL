import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const filesystemHeader = readText('cpp/core/filesystem/filesystem_core.h');
const filesystemSource = readText('cpp/core/filesystem/filesystem_core.cpp');
const collectionsSource = readText('cpp/core/collections/collections_core.cpp');
const synchronizationSource = readText('cpp/core/synchronization/synchronization_core.cpp');
const executionSource = readText('cpp/core/execution/execution_core.cpp');
const cmakeModule = readText('cmake/ofsl-module.cmake');
const nativeCmakeModule = readText('cmake/ofsl-native-module.cmake');
const nativeCmakePlan = readText('cmake/ofsl-native-plan.cmake');
const inventory = loadInventory();

const filesystemVectorEntries = inventory.filter((entry) => (
  entry.capability === 'vector-bytes'
  && entry.path.startsWith('cpp/core/filesystem/')
));
assert.ok(filesystemVectorEntries.length > 0, 'filesystem lane 缺少冻结的 vector-bytes inventory');
assert.ok(filesystemVectorEntries.every((entry) => entry.owner === 'M-Filesystem'), 'filesystem lane owner 漂移');

assert.doesNotMatch(filesystemHeader, /#include\s+"Memory\.hpp"/, 'filesystem Core 不得依赖生成 Memory C++ SDK');
assert.doesNotMatch(filesystemHeader, /ofsl::memory::Memory\s+memory_/, 'filesystem Core 不得持有 Memory SDK owner');
assert.doesNotMatch(filesystemSource, /memory_\.encodingDecode\(/, 'filesystem bytes 已改由强类型请求承载，不得调用 Memory SDK');
assert.doesNotMatch(filesystemSource, /\bdecodeBase64\s*\(/, 'filesystem 不得保留重复 base64 helper');

assertCmakeMemoryIncludes(cmakeModule);
assertCmakeMemorySources({
  source: nativeCmakeModule,
  functionName: 'ofsl_add_wasm_module',
  appendTarget: '_module_sources',
  owner: 'WASM CMake source owner',
});
assertCmakeMemorySources({
  source: nativeCmakePlan,
  functionName: 'ofsl_collect_native_unit_sources',
  appendTarget: '_sources',
  owner: 'Native CMake source owner',
});

const collectionsVectorEntries = inventory.filter((entry) => (
  entry.capability === 'vector-bytes'
  && entry.path.startsWith('cpp/core/collections/')
));
assert.ok(collectionsVectorEntries.length > 0, 'collections lane 缺少冻结的 vector-bytes inventory');
assert.ok(collectionsVectorEntries.every((entry) => entry.owner === 'M-Collections'), 'collections lane owner 漂移');
assert.doesNotMatch(collectionsSource, /\b(?:encodeBase64|decodeBase64|base64Value|kBase64Alphabet)\b/, 'collections 不得保留重复 base64 helper');

const synchronizationVectorEntries = inventory.filter((entry) => (
  entry.capability === 'vector-bytes'
  && entry.path.startsWith('cpp/core/synchronization/')
));
assert.ok(synchronizationVectorEntries.length > 0, 'synchronization lane 缺少冻结的 vector-bytes inventory');
assert.ok(synchronizationVectorEntries.every((entry) => entry.owner === 'M-Synchronization'), 'synchronization lane owner 漂移');
assert.doesNotMatch(synchronizationSource, /\b(?:encodeBase64|kBase64Alphabet)\b/, 'synchronization 不得保留重复 base64 helper');

const executionVectorEntries = inventory.filter((entry) => (
  entry.capability === 'vector-bytes'
  && entry.path.startsWith('cpp/core/execution/')
));
assert.ok(executionVectorEntries.length > 0, 'execution lane 缺少冻结的 vector-bytes inventory');
assert.ok(executionVectorEntries.every((entry) => entry.owner === 'M-Execution'), 'execution lane owner 漂移');
assert.doesNotMatch(executionSource, /\b(?:std::string\s+base64|base64)\s*\(/, 'execution 不得保留重复 base64 helper');

console.log(`[OFSTD v0.9 vector/bytes] filesystem RED/GREEN contract entries=${filesystemVectorEntries.length}`);
console.log(`[OFSTD v0.9 vector/bytes] collections RED/GREEN contract entries=${collectionsVectorEntries.length}`);
console.log(`[OFSTD v0.9 vector/bytes] synchronization RED/GREEN contract entries=${synchronizationVectorEntries.length}`);
console.log(`[OFSTD v0.9 vector/bytes] execution RED/GREEN contract entries=${executionVectorEntries.length}`);

function readText(relativePath) {
  return readFileSync(resolve(repoRoot, relativePath), 'utf8');
}

function assertCmakeMemoryIncludes(source) {
  const owner = 'CMake include owner';
  const memoryBlock = findMemoryDependencyBlock(source, 'ofsl_apply_module_includes', 'cpp/core/memory', owner);
  assertMemoryConsumerCondition(memoryBlock.condition, owner);
  assert.match(memoryBlock.body, /cpp\/core\/memory/u, `${owner} 必须绑定 Memory Core include`);
  assert.match(memoryBlock.body, /cpp_sdk\/memory/u, `${owner} 必须绑定生成的 Memory C++ SDK include`);
}

function assertCmakeMemorySources({ source, functionName, appendTarget, owner }) {
  const memoryBlock = findMemoryDependencyBlock(source, functionName, 'ofsl_collect_ofstd_memory_sources', owner);
  assertMemoryConsumerCondition(memoryBlock.condition, owner);
  const collector = memoryBlock.body.match(/ofsl_collect_ofstd_memory_sources\s*\(\s*([A-Za-z_][A-Za-z0-9_]*)\s*\)/u);
  assert.ok(collector, `${owner} 必须调用 Memory source collector`);
  const collectedSources = collector[1];
  assert.match(
    memoryBlock.body,
    new RegExp(`list\\s*\\(\\s*APPEND\\s+${escapeRegExp(appendTarget)}\\s+\\$\\{${escapeRegExp(collectedSources)}\\}\\s*\\)`, 'u'),
    `${owner} 必须把 collector 输出追加到 ${appendTarget}`,
  );
}

function findMemoryDependencyBlock(source, functionName, marker, owner) {
  const functionBlock = extractCmakeFunctionBlock(source, functionName);
  const matches = extractCmakeIfBlocks(functionBlock).filter(({ body }) => body.includes(marker));
  assert.equal(matches.length, 1, `${owner} 必须在 ${functionName} 内唯一绑定 Memory 依赖`);
  return matches[0];
}

function extractCmakeFunctionBlock(source, functionName) {
  const startPattern = new RegExp(`\\bfunction\\s*\\(\\s*${escapeRegExp(functionName)}\\b`, 'u');
  const start = startPattern.exec(source);
  assert.ok(start, `缺少 CMake function：${functionName}`);
  const endPattern = /\bendfunction\s*(?:\([^)]*\))?/gu;
  endPattern.lastIndex = start.index + start[0].length;
  const end = endPattern.exec(source);
  assert.ok(end, `CMake function 未闭合：${functionName}`);
  return source.slice(start.index, end.index + end[0].length);
}

function extractCmakeIfBlocks(functionBlock) {
  const blocks = [];
  const stack = [];
  const directivePattern = /\b(if|endif)\s*\(([^)]*)\)/gu;
  for (const directive of functionBlock.matchAll(directivePattern)) {
    if (directive[1] === 'if') {
      stack.push({ condition: directive[2], bodyStart: directive.index + directive[0].length });
      continue;
    }
    const current = stack.pop();
    assert.ok(current, 'CMake function 出现未配对的 endif');
    blocks.push({
      condition: current.condition,
      body: functionBlock.slice(current.bodyStart, directive.index),
    });
  }
  assert.equal(stack.length, 0, 'CMake function 出现未闭合的 if');
  return blocks;
}

function assertMemoryConsumerCondition(condition, owner) {
  for (const consumer of ['collections', 'synchronization', 'execution']) {
    assert.match(
      condition,
      new RegExp(`["']?\\$\\{module_name\\}["']?\\s+STREQUAL\\s+["']${consumer}["']`, 'u'),
      `${owner} 必须保留 ${consumer} Memory consumer`,
    );
  }
  assert.doesNotMatch(condition, /STREQUAL\s+["']filesystem["']/u, `${owner} 不得把 filesystem 纳入 Memory consumer 条件`);
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function loadInventory() {
  const index = JSON.parse(readText('tests/ofstd/migration/inventory.json'));
  return index.parts.flatMap((partPath) => readText(partPath)
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => JSON.parse(line)));
}
