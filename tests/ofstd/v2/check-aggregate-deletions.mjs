import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { extname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { cleanupRepoTempDir, mkRepoTempDir } from '../../framework/temp-root.mjs';
import { resolveOfslLayoutPath } from '../../../scripts/lib/ofsl-output-layout.mjs';
import { resolveRunnerLayout } from '../../framework/ofslRunnerLayout.mjs';
import { groupAggregateRows, loadAggregateAllocation } from './assert-aggregate-allocation.mjs';

const root = new URL('../../../', import.meta.url);
const repoRoot = fileURLToPath(root);
const outputLayout = resolveRunnerLayout({ sourceRoot: repoRoot });
const outputRoot = outputLayout.paths.outputBaseRoot;
const generatedRoot = outputLayout.paths.generated;
const { rows } = loadAggregateAllocation({ root: outputRoot });
const deleted = rows.filter((row) => row.action === 'delete');
assert.equal(deleted.length, 24, 'Aggregate 必须验收24个 Collections旧CRUD tombstone');
const sdkTextExtensions = new Set(['.c', '.cc', '.cpp', '.h', '.hpp', '.inl', '.js', '.ts']);

const dsl = readFileSync(new URL('ofsl/dsl/modules/collections/collections.ofsl.ts', root), 'utf8');
const ir = JSON.parse(readFileSync(new URL('ofsl/ir/collections/collections.ir.json', root), 'utf8'));
const idl = JSON.parse(readFileSync(new URL('ofsl/idl/collections/collections.json', root), 'utf8'));
const irFunctions = ir.services.Collections.functions;
const idlFunctions = idl.services.Collections.functions;
const dslFunctionNames = [...dsl.matchAll(/\babstract\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(/gu)]
  .map((match) => match[1]).sort();

assert.equal(dslFunctionNames.length, 43, 'Collections DSL 必须保持43个方法');
assert.deepEqual(Object.keys(irFunctions).sort(), dslFunctionNames,
  'Collections IR 必须完整保留DSL方法');
assert.deepEqual(Object.keys(idlFunctions).sort(), dslFunctionNames,
  'Collections IDL 必须完整保留DSL方法');
assert.equal(Object.values(irFunctions).filter((fn) => fn.action === 'delete').length, 24,
  'Collections IR 必须保持24个delete tombstone');
assert.equal(Object.values(idlFunctions).filter((fn) => fn.action === 'delete').length, 24,
  'Collections IDL 必须保持24个delete tombstone');
assert.equal(Object.values(idlFunctions).filter((fn) => fn.action !== 'delete').length, 19,
  'Collections IDL 必须保持19个公开方法');

const registry = JSON.parse(readFileSync(new URL('ofsl/registry/modules.json', root), 'utf8'));
const aggregateUnits = [...groupAggregateRows(rows)]
  .filter(([, group]) => group.some((row) => row.kind === 'container' && row.action === 'retain'))
  .map(([unit]) => unit)
  .sort();
assert.deepEqual([...registry.sdkCompositions.ofstd.contractUnits].sort(), aggregateUnits,
  'OFSTD composition 的11 units 必须由 Aggregate container rows闭合');

const moduleName = deleted[0].contractUnit;
assert.equal(deleted.every((row) => row.contractUnit === moduleName), true,
  'Aggregate delete rows 必须只属于单一 Collections unit');
const moduleRegistry = registry.modules[moduleName];
assert.ok(moduleRegistry, `modules registry 缺少 ${moduleName}`);
const activeSdkTargets = [...moduleRegistry.sdkTargets];
assertPublicSdkSourceTreeRules();
const cHeader = readFileSync(new URL(`cpp/c_api/ofsn_${moduleName}.h`, root), 'utf8');
const generatedCapi = readFileSync(resolveOfslLayoutPath(outputLayout, `dist/cpp/${moduleName}/${moduleName}_c_api.cpp`), 'utf8');
const wasmExports = readFileSync(resolveOfslLayoutPath(outputLayout, `dist/wasm/${moduleName}/exports.cmake`), 'utf8');
const sdkTrees = new Map(activeSdkTargets.map((target) => [
  target,
  readTextTree(join(generatedRoot, target, moduleName)),
]));

const deletedNames = deleted.map((row) => row.sourceSignature?.n).sort();
assert.deepEqual(Object.entries(idlFunctions)
  .filter(([, fn]) => fn.action === 'delete').map(([name]) => name).sort(), deletedNames,
  'Aggregate delete rows 必须与IDL tombstone集合完全相同');

for (const row of deleted) {
  const sourceName = row.sourceSignature?.n;
  assert.equal(typeof sourceName, 'string', `${row.rowId} 缺少冻结 source method name`);
  assertDslTombstone(dsl, sourceName, row.rowId);
  assertProjectionTombstone(irFunctions[sourceName], row.rowId, 'IR');
  assertProjectionTombstone(idlFunctions[sourceName], row.rowId, 'IDL');

  const oldSymbol = `ofsn_${moduleName}_${camelToSnake(sourceName)}`;
  for (const [label, text] of [
    ['C header', cHeader],
    ['generated C API', generatedCapi],
    ['WASM exports', wasmExports],
  ]) {
    assert.equal(text.includes(oldSymbol), false,
      `${row.rowId} 不得泄漏旧 ${label} symbol：${oldSymbol}`);
  }
  assert.equal(generatedCapi.includes(sourceName), false,
    `${row.rowId} 不得进入 generated C API glue`);
  assertSdkAbsence(sdkTrees, sourceName, row.rowId);
}

console.log(`OFSTD_AGGREGATE_DELETIONS tombstones=${deleted.length} public=19 units=${aggregateUnits.length} sdkTargets=${activeSdkTargets.length} failures=0`);

function assertDslTombstone(source, methodName, rowId) {
  const declaration = new RegExp(`\\babstract\\s+${escapeRegExp(methodName)}\\s*\\(`, 'u').exec(source);
  assert.ok(declaration, `${rowId} 必须保留DSL tombstone声明`);
  const metadataStart = source.lastIndexOf('/**', declaration.index);
  const metadataEnd = source.indexOf('*/', metadataStart);
  assert.notEqual(metadataStart, -1, `${rowId} 缺少DSL metadata`);
  assert.equal(metadataEnd < declaration.index && metadataEnd > metadataStart, true,
    `${rowId} 的DSL metadata必须直接约束声明`);
  const metadata = source.slice(metadataStart, metadataEnd + 2);
  for (const expected of [
    '@ofsl.action delete',
    '@ofsl.public_owner null',
    '@ofsl.public_subject null',
    '@ofsl.public_verb null',
    '@ofsl.c_symbol null',
    '@ofsl.public_method null',
  ]) {
    assert.equal(metadata.includes(expected), true, `${rowId} DSL tombstone缺少 ${expected}`);
  }
}

function assertProjectionTombstone(fn, rowId, layer) {
  assert.ok(fn, `${rowId} 必须保留${layer} tombstone`);
  assert.equal(fn.action, 'delete', `${rowId} ${layer} action必须为delete`);
  for (const field of ['cSymbol', 'publicMethod', 'publicOwner', 'publicSubject', 'publicVerb']) {
    assert.equal(fn[field], null, `${rowId} ${layer}.${field}必须为null`);
  }
}

function assertSdkAbsence(sdkTrees, sourceName, rowId) {
  const match = /^(value|list|map|set)([A-Z].*)$/u.exec(sourceName);
  assert.ok(match, `${rowId} 无法机械派生旧SDK owner/method`);
  const owner = `${match[1][0].toUpperCase()}${match[1].slice(1)}`;
  const method = `${match[2][0].toLowerCase()}${match[2].slice(1)}`;
  for (const [target, files] of sdkTrees) {
    const allText = [...files.values()].join('\n');
    assert.equal(new RegExp(`\\b${escapeRegExp(sourceName)}\\b`, 'u').test(allText), false,
      `${rowId} 不得以DSL名泄漏到 ${target} SDK`);
    if (target === 'ts') {
      const ownerEntry = [...files].find(([path]) => path === join('owners', `${owner}.ts`));
      assert.ok(ownerEntry, `${rowId} 缺少TS owner ${owner}`);
      assert.equal(new RegExp(`\\b${escapeRegExp(method)}\\s*\\(`, 'u').test(ownerEntry[1]), false,
        `${rowId} 不得泄漏TS ${owner}.${method}`);
    } else if (target === 'cpp_sdk') {
      const header = [...files].find(([path]) => path === join('owners', `${owner}.hpp`));
      assert.ok(header, `${rowId} 缺少C++ SDK owner ${owner}.hpp`);
      const ownerBlock = extractCppOwnerBlock(header[1], owner);
      assert.equal(new RegExp(`\\b${escapeRegExp(method)}\\s*\\(`, 'u').test(ownerBlock), false,
        `${rowId} 不得泄漏C++ ${owner}.${method}`);
      assert.equal(new RegExp(`\\b${escapeRegExp(owner)}::${escapeRegExp(method)}\\s*\\(`, 'u').test(allText), false,
        `${rowId} 不得泄漏C++ ${owner}::${method}`);
    } else {
      assert.fail(`${rowId} 的active SDK target ${target} 尚未接入删除面验收`);
    }
  }
}

function extractCppOwnerBlock(source, owner) {
  const declaration = new RegExp(`\\b(?:class|struct)\\s+${escapeRegExp(owner)}(?:\\s+final)?\\s*\\{`, 'u').exec(source);
  assert.ok(declaration, `C++ SDK 缺少owner ${owner}`);
  const bodyStart = source.indexOf('{', declaration.index);
  let depth = 0;
  for (let index = bodyStart; index < source.length; index += 1) {
    if (source[index] === '{') depth += 1;
    if (source[index] === '}') depth -= 1;
    if (depth === 0) return source.slice(declaration.index, index + 1);
  }
  assert.fail(`C++ SDK owner ${owner} 缺少闭合大括号`);
}

function readTextTree(directory, current = directory, files = new Map()) {
  for (const entry of readdirSync(current, { withFileTypes: true })) {
    const path = join(current, entry.name);
    if (entry.isDirectory()) {
      readTextTree(directory, path, files);
    } else if (entry.isFile() && sdkTextExtensions.has(extname(path).toLowerCase())) {
      if (!path.toLowerCase().endsWith('.wasm.js')) {
        assert.equal(statSync(path).size < 40_000, true, `${path} 超过40K`);
      }
      files.set(relative(directory, path), readFileSync(path, 'utf8'));
    }
  }
  return files;
}

function assertPublicSdkSourceTreeRules() {
  const fixtureRoot = mkRepoTempDir(repoRoot, ['tests', 'ofstd', 'v2', 'aggregate'], 'source-tree');
  const wasmPath = resolve(fixtureRoot, 'collections.wasm');
  const gluePath = resolve(fixtureRoot, 'collections.wasm.js');
  const wasmBytes = Buffer.alloc(735_725, 0xa5);
  const glueBytes = Buffer.alloc(735_725, 0x61);
  try {
    writeFileSync(resolve(fixtureRoot, 'README.md'), '本目录由 Aggregate 源文件筛选测试创建，可在本轮结束后清理。\n', 'utf8');
    writeFileSync(wasmPath, wasmBytes);
    writeFileSync(gluePath, glueBytes);
    writeFileSync(resolve(fixtureRoot, 'Public.ts'), Buffer.alloc(32_000, 0x61));
    writeFileSync(resolve(fixtureRoot, 'Public.js'), 'export const ready = true;\n', 'utf8');
    writeFileSync(resolve(fixtureRoot, 'Public.hpp'), 'class Public {};\n', 'utf8');

    const files = readTextTree(fixtureRoot);
    assert.equal(files.get('Public.ts')?.length, 32_000, '32K public TypeScript 源必须完整保留');
    assert.equal(files.has('Public.js'), true, '派生 public JavaScript 必须继续参与符号检查');
    assert.equal(files.has('Public.hpp'), true, 'C++ public header 必须继续参与符号检查');
    assert.equal(files.get('collections.wasm.js')?.length, glueBytes.length, 'WASM glue 保留文本扫描但不计 public 源大小');
    assert.equal(files.has('collections.wasm'), false, 'WASM 二进制不得进入文本源扫描');
    assert.deepEqual(readFileSync(wasmPath), wasmBytes, 'WASM 二进制扫描不得改写产物字节');
    assert.deepEqual(readFileSync(gluePath), glueBytes, 'WASM glue 扫描不得改写产物字节');

    const oversizedPublicPath = resolve(fixtureRoot, 'Oversized.ts');
    writeFileSync(oversizedPublicPath, Buffer.alloc(40_000, 0x61));
    assert.throws(() => readTextTree(fixtureRoot), /超过40K/u,
      '超过40K的 public TypeScript 源仍必须失败');
  } finally {
    cleanupRepoTempDir(repoRoot, fixtureRoot);
  }
}

function camelToSnake(value) {
  return value.replace(/([a-z0-9])([A-Z])/gu, '$1_$2').toLowerCase();
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}
