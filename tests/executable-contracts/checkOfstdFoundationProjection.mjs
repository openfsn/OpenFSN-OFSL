// Foundation 的 v2 C ABI 与 SDK 投影必须覆盖同一份 DSL/IDL descriptor，禁止旧物理全局名泄漏到新公开面。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { resolveOfslLayoutPath } from '../../scripts/lib/ofsl-output-layout.mjs';
import { readJson } from '../../scripts/lib/ofsl-contract-utils.mjs';
import { resolveRunnerLayout } from '../framework/ofslRunnerLayout.mjs';

const sourceRoot = fileURLToPath(new URL('../..', import.meta.url));
const outputLayout = resolveRunnerLayout({ sourceRoot });
const readOutputArtifact = (path) => readFileSync(resolveOfslLayoutPath(outputLayout, path), 'utf8');

const idl = readJson('ofsl/idl/foundation/foundation.json');
const symbols = idl.contract.globalSymbols;
const targetRows = readTargetRows();
const authorizedCNameRenames = new Map([
  ['ofsn_abi_get', 'ofsn_version_get'],
  ['ofsn_abi_capability_get', 'ofsn_capability_query'],
  ['ofsn_status_get', 'ofsn_status_message_get'],
]);
const observedCNameRenames = [];
const nativeRuntimeCNames = new Map([
  ['ofsn_alloc', 'ofsn_alloc'],
  ['ofsn_free', 'ofsn_free'],
]);
const headerPaths = new Map(['alloc', 'status', 'random', 'abi'].map((header) => [header, `cpp/runtime/ofsn_${header}.h`]));
const headerSources = new Map([...headerPaths].map(([header, path]) => [header, readFileSync(path, 'utf8')]));

for (const symbol of symbols) {
  const cName = projectedCName(symbol);
  const currentV2CName = symbol.v2?.cSymbol ?? null;
  const target = targetRows.get(`foundation:global:${symbol.name}`);
  assert.ok(target, `${symbol.name} 缺少冻结 target row`);
  assert.equal(target.action, symbol.v2?.action, `${symbol.name} target action 漂移`);
  assert.equal(target.exposure, symbol.v2?.exposure, `${symbol.name} target exposure 漂移`);
  const frozenCName = target.cSymbol;
  if (authorizedCNameRenames.has(frozenCName)) {
    const expectedCName = authorizedCNameRenames.get(frozenCName);
    assert.equal(currentV2CName, expectedCName, `${symbol.name} 必须匹配本轮明确授权的 C 名改动`);
    observedCNameRenames.push([frozenCName, currentV2CName]);
    for (const [header, source] of headerSources) {
      assert.equal(new RegExp(`\\b${frozenCName}\\s*\\(`).test(source), false, `${symbol.name} 不得保留冻结旧 C name ${frozenCName}`);
    }
  } else {
    assert.equal(frozenCName, currentV2CName, `${symbol.name} target C projection 漂移`);
  }
  assert.equal(headerPaths.has(symbol.header), true, `${symbol.name} 引用了未知 C header ${symbol.header}`);
  const declaration = `${cType(symbol.result)} ${cName}(${symbol.params.length === 0
    ? 'void'
    : symbol.params.map((param) => `${cType(param)}${pointerSuffix(param)} ${toSnakeCase(param.name)}`).join(', ')})`;
  assert.equal(headerSources.get(symbol.header).includes(`${declaration};`), true, `${symbol.name} 的 C 声明未按 v2 IDL 精确投影`);
  for (const [header, source] of headerSources) {
    assert.equal(new RegExp(`\\b${cName}\\s*\\(`).test(source), header === symbol.header, `${symbol.name} 的 v2 C header 归属漂移`);
    if (cName !== symbol.name) assert.equal(new RegExp(`\\b${symbol.name}\\s*\\(`).test(source), false, `${symbol.name} 不得以旧物理 C name 泄漏到 v2 header`);
  }
}
assert.deepEqual(observedCNameRenames.sort(([left], [right]) => left.localeCompare(right)),
  [...authorizedCNameRenames].sort(([left], [right]) => left.localeCompare(right)),
  '冻结 target 与当前 IDL 之间只允许这三项已授权 C 名迁移');

const exportsSource = readOutputArtifact('dist/wasm/foundation/exports.cmake');
const exported = [...exportsSource.matchAll(/"_(ofsn_[a-z0-9_]+)"/g)].map((match) => match[1]);
assert.deepEqual(exported, symbols.map(projectedCName), 'WASM exports 必须与 v2 Foundation global projection 同序闭合');
assert.doesNotMatch(exportsSource, /"_free"/, 'v2 Foundation 不得导出 Emscripten runtime free');

const sdkSymbols = symbols.filter((symbol) => typeof symbol.v2?.publicMethod === 'string');
assert.deepEqual(sdkSymbols.map(({ v2 }) => ({ owner: v2.publicOwner, method: v2.publicMethod, cSymbol: v2.cSymbol })), [
  { owner: 'foundation.Status', method: 'message', cSymbol: 'ofsn_status_message_get' },
  { owner: 'foundation.Status', method: 'name', cSymbol: 'ofsn_status_name_get' },
  { owner: 'foundation.SecureRandom', method: 'fill', cSymbol: 'ofsn_random_fill' },
  { owner: 'foundation.Version', method: 'get', cSymbol: 'ofsn_version_get' },
  { owner: 'foundation.Capability', method: 'query', cSymbol: 'ofsn_capability_query' },
], 'Foundation active SDK 必须精确公开已批准的五项方法及独立 owner');
const facades = [
  ['dist/ts/foundation/Foundation.ts', 'ts', 'ts'],
  ['dist/cpp_sdk/foundation/Foundation.hpp', 'cpp_sdk', 'hpp'],
];
const ownerSources = new Map();
for (const symbol of sdkSymbols) {
  const className = symbol.v2.publicOwner.split('.').at(-1);
  for (const [facadePath, target, extension] of facades) {
    const ownerPath = `dist/${target}/foundation/${className}.${extension}`;
    const facade = readOutputArtifact(facadePath);
    const ownerSource = readOutputArtifact(ownerPath);
    ownerSources.set(ownerPath, ownerSource);
    const classPattern = target === 'ts' ? `export class ${className}\\b` : `class ${className} final`;
    const methodPattern = target === 'ts'
      ? `static async ${symbol.v2.publicMethod}\\s*\\(`
      : `static [^;]+\\b${symbol.v2.publicMethod}\\s*\\(`;
    if (target === 'ts') assert.ok(facade.includes(`export { ${className} } from './${className}';`), `${facadePath} 必须精确重导出 ${className} owner`);
    else assert.ok(facade.includes(`#include "${className}.hpp"`), `${facadePath} 必须包含 ${className} owner 头`);
    assert.match(ownerSource, new RegExp(classPattern), `${ownerPath} 缺少 ${className}`);
    assert.match(ownerSource, new RegExp(methodPattern), `${ownerPath} 缺少 ${className}.${symbol.v2.publicMethod}`);
    assert.match(ownerSource, new RegExp(`\\b${symbol.v2.cSymbol}\\b`), `${ownerPath} 缺少 ${symbol.v2.cSymbol} 投影`);
  }
}
for (const [, target, extension] of facades) {
  const versionPath = `dist/${target}/foundation/Version.${extension}`;
  const capabilityPath = `dist/${target}/foundation/Capability.${extension}`;
  assert.doesNotMatch(ownerSources.get(versionPath), /\bquery\s*\(|\bofsn_capability_query\b/, `${versionPath} 不得混入 Capability.query`);
  assert.doesNotMatch(ownerSources.get(capabilityPath), /\bget\s*\(|\bofsn_version_get\b/, `${capabilityPath} 不得混入 Version.get`);
}
for (const legacySdkName of ['abiVersion', 'capabilityVersion', 'randomBytes', 'statusMessage', 'statusName']) {
  for (const [facadePath] of facades) {
    assert.doesNotMatch(readOutputArtifact(facadePath), new RegExp(`\\b${legacySdkName}\\s*\\(`), `${facadePath} 不得保留旧 SDK ${legacySdkName}`);
  }
  for (const [ownerPath, ownerSource] of ownerSources) {
    assert.doesNotMatch(ownerSource, new RegExp(`\\b${legacySdkName}\\s*\\(`), `${ownerPath} 不得调用或定义旧 SDK ${legacySdkName}`);
  }
}

for (const capability of idl.contract.capabilities) {
  const macro = `OFSN_CAPABILITY_${capability.name}`;
  assert.match(readFileSync('cpp/runtime/ofsn_abi.h', 'utf8'), new RegExp(`#define ${macro} `));
  assert.match(readFileSync('cpp/runtime/ofsn_capabilities.inc', 'utf8'), new RegExp(`case ${macro}:`));
}

const statusHeader = headerSources.get('status');
const globalErrorCases = readFileSync('cpp/runtime/ofsn_status_global_errors.inc', 'utf8');
const errorRegistry = readJson('ofsl/registry/errors.json');
assert.deepEqual(errorRegistry.global, idl.contract.globalErrors, '错误注册表 global 必须精确投影 Foundation IDL');
for (const error of idl.contract.globalErrors) {
  assert.equal(statusHeader.includes(`#define ${error.name} ${error.code}`), true, `${error.name} 未投影到 status header`);
  assert.equal(globalErrorCases.includes(`case ${error.name}: return "${error.message}";`), true, `${error.name} 消息未投影到 Runtime`);
  assert.equal(globalErrorCases.includes(`case ${error.name}: return "${error.name}";`), true, `${error.name} 名称未投影到 Runtime`);
}

function projectedCName(symbol) {
  if (symbol.v2?.exposure === 'native_runtime_abi') {
    assert.equal(nativeRuntimeCNames.has(symbol.name), true, `${symbol.name} 不是已批准的原生运行时 ABI`);
    assert.deepEqual(symbol.v2, {
      action: 'move', cSymbol: null, exposure: 'native_runtime_abi',
      publicOwner: 'runtime.allocator.Allocator', publicSubject: null, publicVerb: null,
    }, `${symbol.name} 必须精确保持原生 allocator 描述且不公开 SDK 方法`);
    return nativeRuntimeCNames.get(symbol.name);
  }
  assert.equal(symbol.v2?.exposure, 'portable_api', `${symbol.name} 必须明确声明 portable API 投影`);
  assert.equal(typeof symbol.v2?.cSymbol, 'string', `${symbol.name} 必须明确声明现行 v2 C symbol`);
  assert.match(symbol.v2.cSymbol, /^ofsn_[a-z0-9_]+$/, `${symbol.name} 的现行 v2 C symbol 必须非空且合法`);
  return symbol.v2.cSymbol;
}

function readTargetRows() {
  const index = readJson('tests/migration/v2/target-decisions.json');
  return new Map(index.parts
    .flatMap(({ path }) => readFileSync(`tests/migration/v2/${path}`, 'utf8').split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line)))
    .map((row) => [row.rowId, row]));
}

function cType(value) {
  if (value.type === 'pointer') return `${value.pointee === 'uint8' ? 'uint8_t' : 'void'}*`;
  return {
    void: 'void',
    status: 'ofsn_status_t',
    cstring: 'const char*',
    int32: 'int32_t',
    uint32: 'uint32_t',
    uint64: 'uint64_t',
    uint8: 'uint8_t',
    version: 'ofsn_version_t',
    capability: 'ofsn_capability_t',
  }[value.type];
}

function pointerSuffix(value) {
  if (value.type === 'pointer') return '';
  return value.ownership === 'borrow' ? '*' : '';
}

function toSnakeCase(value) {
  return value.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase();
}

console.log('[OFSTD Foundation projection] IDL → target → v2 C ABI/WASM/active SDK closure passed');
