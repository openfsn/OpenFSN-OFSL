// WHY：v2 C++ SDK 必须由 logical type graph 决定声明顺序，不能依赖方法名或输入对象顺序。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { buildEmitContext } from '../../scripts/generator/lib/emit-context.mjs';
import {
  buildPublicOwnerModels,
  sortPublicOwnerModelsForCpp,
} from '../../scripts/generator/lib/emit-context-v2-projection.mjs';
import { renderTemplate } from '../../scripts/generator/lib/template-renderer.mjs';

const root = resolve(fileURLToPath(new URL('../../', import.meta.url)));
const registry = readJson('ofsl/registry/modules.json');

test('v2 C++ projection 将 Time named type 与方法签名按逻辑依赖排序', () => {
  const { context, header, source } = buildV2Module('time');
  assert.deepEqual(context.cppSdkDeclarationModels.map((model) => model.owner), [
    'time.TimeRounding',
    'time.TimeUnit',
    'time.Duration',
    'time.ClockInfo',
    'time.ClockKind',
    'time.Instant',
    'time.Clock',
  ]);
  assertBefore(header, 'enum class TimeUnit', 'struct Duration');
  assertBefore(header, 'enum class TimeRounding', 'struct Duration');
  assertBefore(header, 'struct Duration', 'struct ClockInfo');
  assertBefore(header, 'enum class ClockKind', 'struct Instant');
  assert.match(header, /static std::int64_t convert\(::openfsn::time::Duration value, ::openfsn::time::TimeUnit unit, ::openfsn::time::TimeRounding rounding\);/);
  assert.match(source, /std::int64_t Duration::convert\(::openfsn::time::Duration value, ::openfsn::time::TimeUnit unit, ::openfsn::time::TimeRounding rounding\)/);
  assertCppOwnerModelsClosed(context, header, source);
});

test('v2 C++ SDK 同一 namespace 的多个 owner 只声明一次 CallbackScope', () => {
  const { context, header } = buildV2Module('time');
  const namespaces = new Set(context.cppSdkDeclarationModels.map((model) => model.cppNamespace));
  assert.ok(namespaces.size < context.cppSdkDeclarationModels.length, 'fixture 必须覆盖同一 namespace 的多个 owner');
  assert.equal(countOccurrences(header, 'class CallbackScope final'), namespaces.size,
    '每个 C++ namespace 只能有一个 CallbackScope 声明');
});

test('C++ owner 排序按 namespace 标记 CallbackScope 首个声明并保持渲染唯一', () => {
  const models = sortPublicOwnerModelsForCpp([
    { owner: 'alpha.First', cppNamespace: 'alpha', cppTypeDependencies: [], className: 'First', typeKind: null, resource: false, functions: [], resultModels: [] },
    { owner: 'alpha.Second', cppNamespace: 'alpha', cppTypeDependencies: [], className: 'Second', typeKind: null, resource: false, functions: [], resultModels: [] },
    { owner: 'beta.Third', cppNamespace: 'beta', cppTypeDependencies: [], className: 'Third', typeKind: null, resource: false, functions: [], resultModels: [] },
  ]);
  assert.deepEqual(models.map((model) => model.declaresCallbackScope), [true, false, true]);

  const failures = [];
  const header = renderTemplate('generator/templates/cpp_sdk/sdk.hpp.ejs', {
    isV2: true,
    idl: { module: 'callback_scope_fixture' },
    moduleName: 'callback_scope_fixture',
    cppPublicTypeIncludes: [],
    cppFunctionalInclude: '',
    cppSpanInclude: '',
    cppVariantInclude: '',
    cppSdkDeclarationModels: models,
  }, failures);
  assert.deepEqual(failures, []);
  for (const namespace of ['alpha', 'beta']) {
    const blocks = [...header.matchAll(new RegExp(
      `namespace openfsn::${namespace} \\{([\\s\\S]*?)\\} // namespace openfsn::${namespace}`,
      'gu',
    ))];
    assert.equal(blocks.length, namespace === 'alpha' ? 2 : 1, `${namespace}: namespace block count`);
    assert.equal(blocks.reduce((total, [, block]) => total + countOccurrences(block, 'class CallbackScope final'), 0), 1,
      `${namespace}: CallbackScope 必须恰好声明一次`);
  }
});

test('v2 C++ projection 对 active14 的 named/result model 保持唯一、已声明且 header/source 同签名', () => {
  const observation = readJson('reports/migrations/v2/generator-artifacts.json');
  const modules = [...observation.modules].map((entry) => entry.module).sort();
  assert.equal(modules.length, 14, 'active14 generator observation 范围漂移');
  for (const moduleName of modules) {
    const { context, header, source } = buildV2Module(moduleName);
    assertCppOwnerModelsClosed(context, header, source);
  }
});

test('v2 C++ projection 的 result model 从 logical out 参数派生，不复用 C ABI SDK 形状', () => {
  const types = {
    Output: {
      name: 'Output', kind: 'struct', publicOwner: 'fixture.Output', fields: [],
    },
  };
  const models = buildPublicOwnerModels([{
    name: 'readerGet', publicMethod: 'get', publicOwner: 'fixture.Reader', publicSubject: 'reader', publicVerb: 'get',
    params: [
      { name: 'value', type: { type: 'Output' } },
      { name: 'result', direction: 'out', type: { type: 'uint64' } },
    ], returns: { type: 'void' },
    cAbi: {
      cName: 'ofsn_reader_get', resourceLifecycle: null,
      sdk: { cppParamList: 'const void* forbidden', cppReturnType: 'void' },
    },
  }], types);
  const reader = models.find((model) => model.owner === 'fixture.Reader');
  assert.equal(reader.resultModels[0].cppName, 'ReaderGetResult');
  assert.equal(reader.functions[0].sdkSignatureModel.cppReturnType, 'ReaderGetResult');
  assert.doesNotMatch(reader.functions[0].sdkSignatureModel.cppParamList, /forbidden/);
});

test('v2 C++ SDK 模板仅把 IDL 路径登记为 READS_FIELDS', () => {
  const schemaMap = readJson('generator/src/idlc-schema-map.json');
  const expected = new Map([
    ['generator/templates/cpp_sdk/sdk.hpp.ejs', ['module', 'services.*.functions']],
    ['generator/templates/cpp_sdk/sdk.cpp.ejs', ['module', 'services.*.functions']],
  ]);
  for (const [templatePath, expectedFields] of expected) {
    const template = schemaMap.templates.find((candidate) => candidate.path === templatePath);
    assert.deepEqual(template?.reads_fields, expectedFields, `${templatePath}: schema map must remain IDL-only`);
    const source = readFileSync(resolve(root, templatePath), 'utf8');
    const fields = parseReadsFields(source);
    assert.deepEqual(fields, expectedFields, `${templatePath}: header must not register emit-context fields`);
  }
});

function buildV2Module(moduleName) {
  const module = registry.modules[moduleName];
  assert.ok(module, `${moduleName}: missing registry entry`);
  const failures = [];
  const context = buildEmitContext({
    idl: readJson(`ofsl/idl/${moduleName}/${moduleName}.json`),
    requestedModuleName: moduleName,
    sdkSurface: module.sdkSurface,
    sdkTargetIds: module.sdkTargets,
    deliveryProfile: 'module',
    coreBinding: module.coreBinding,
  }, failures);
  const header = renderTemplate('generator/templates/cpp_sdk/sdk.hpp.ejs', context, failures);
  const source = renderTemplate('generator/templates/cpp_sdk/sdk.cpp.ejs', context, failures);
  assert.deepEqual(failures, [], `${moduleName}: v2 C++ projection failures`);
  return { context, header, source };
}

function assertCppOwnerModelsClosed(context, header, source) {
  const declarations = new Map();
  for (const owner of context.cppSdkDeclarationModels) {
    const declaration = owner.typeKind === 'enum'
      ? `enum class ${owner.className}`
      : owner.typeKind === 'struct'
        ? `struct ${owner.className}`
        : `class ${owner.className} final`;
    assert.equal(countOccurrences(header, declaration), 1, `${owner.owner}: logical named owner must declare exactly once`);
    declarations.set(owner.owner, header.indexOf(declaration));
    for (const result of owner.resultModels) {
      assert.equal(countOccurrences(header, `struct ${result.cppName}`), 1,
        `${owner.owner}.${result.method}: result model must declare exactly once`);
    }
  }
  for (const owner of context.cppSdkDeclarationModels) {
    for (const dependency of owner.cppTypeDependencies) {
      assert.ok(declarations.get(dependency) < declarations.get(owner.owner),
        `${owner.owner}: dependency ${dependency} must be declared first`);
    }
    for (const fn of owner.functions.filter((candidate) => !candidate.sdkSignatureModel.isDestroy)) {
      const signature = fn.sdkSignatureModel;
      const sourceSignature = `${signature.cppReturnType} ${owner.className}::${fn.cppMethod}(${signature.cppParamList})`;
      assert.ok(source.includes(sourceSignature), `${owner.owner}.${fn.method}: source must consume header signature model`);
      const headerSignature = `${signature.cppReturnType} ${fn.cppMethod}(${signature.cppParamList});`;
      assert.ok(header.includes(headerSignature), `${owner.owner}.${fn.method}: header must consume qualified signature model`);
    }
  }
}

function assertBefore(source, left, right) {
  assert.ok(source.indexOf(left) !== -1 && source.indexOf(right) !== -1 && source.indexOf(left) < source.indexOf(right),
    `${left} must precede ${right}`);
}

function countOccurrences(source, value) {
  return source.split(value).length - 1;
}

function parseReadsFields(source) {
  const match = source.match(/READS_FIELDS:\r?\n([\s\S]*?)%>/);
  assert.ok(match, 'template must declare READS_FIELDS');
  return [...match[1].matchAll(/^-\s+(.+)$/gm)].map((entry) => entry[1].trim());
}

function readJson(path) {
  return JSON.parse(readFileSync(resolve(root, path), 'utf8'));
}
