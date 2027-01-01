// WHY：v2 C++ SDK 必须由 logical type graph 决定声明顺序，不能依赖方法名或输入对象顺序。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { renderCppSdkHeaderPlans } from '../../scripts/generator/lib/cpp-sdk-sharding.mjs';
import { buildEmitContext } from '../../scripts/generator/lib/emit-context.mjs';
import {
  buildPublicOwnerModels,
  sortPublicOwnerModelsForCpp,
} from '../../scripts/generator/lib/emit-context-v2-projection.mjs';

const root = resolve(fileURLToPath(new URL('../../', import.meta.url)));
const registry = readJson('ofsl/registry/modules.json');

test('v2 C++ projection 将 Time named type 与方法签名按逻辑依赖排序', () => {
  const { context, header } = buildV2Module('time');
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
  assert.match(header, /static ::openfsn::Result<int64_t> convert\(const ::openfsn::time::Duration& value, ::openfsn::time::TimeUnit unit, ::openfsn::time::TimeRounding rounding\) noexcept;/);
  assert.match(header, /inline ::openfsn::Result<int64_t> Duration::convert\(const ::openfsn::time::Duration& value, ::openfsn::time::TimeUnit unit, ::openfsn::time::TimeRounding rounding\) noexcept/);
  assertCppOwnerModelsClosed(context, header);
});

test('v2 C++ SDK 共享单一 ::openfsn::CallbackScope，owner 头不得重复声明类定义', () => {
  const { context, header } = buildV2Module('time');
  const namespaces = new Set(context.cppSdkDeclarationModels.map((model) => model.cppNamespace));
  assert.ok(namespaces.size < context.cppSdkDeclarationModels.length, 'fixture 必须覆盖同一 namespace 的多个 owner');
  assert.equal(countOccurrences(header, 'class CallbackScope final'), 0,
    'v3 Header-Only owner 头不得重复内联 class CallbackScope final（由 ofsn_cpp_sdk_base.hpp 全局唯一声明）');
  const baseHeader = readFileSync(resolve(root, 'cpp/runtime/ofsn_cpp_sdk_base.hpp'), 'utf8');
  assert.equal(countOccurrences(baseHeader, 'class CallbackScope final'), 1,
    'ofsn_cpp_sdk_base.hpp 必须全局唯一声明 CallbackScope');
});

test('C++ owner 排序按 namespace 标记首个声明并保持拓扑稳定', () => {
  const models = sortPublicOwnerModelsForCpp([
    { owner: 'alpha.First', cppNamespace: 'alpha', cppTypeDependencies: [], className: 'First', typeKind: null, resource: false, functions: [], resultModels: [] },
    { owner: 'alpha.Second', cppNamespace: 'alpha', cppTypeDependencies: [], className: 'Second', typeKind: null, resource: false, functions: [], resultModels: [] },
    { owner: 'beta.Third', cppNamespace: 'beta', cppTypeDependencies: [], className: 'Third', typeKind: null, resource: false, functions: [], resultModels: [] },
  ]);
  assert.deepEqual(models.map((model) => model.declaresCallbackScope), [true, false, true]);
});

test('v2 C++ projection 对 active14 的 named/result model 保持唯一、已声明且声明/内联定义同签名', () => {
  const observation = readJson('reports/migrations/v2/generator-artifacts.json');
  const modules = [...observation.modules].map((entry) => entry.module).sort();
  assert.equal(modules.length, 14, 'active14 generator observation 范围漂移');
  for (const moduleName of modules) {
    const { context, header } = buildV2Module(moduleName);
    assertCppOwnerModelsClosed(context, header);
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
  assert.equal(reader.functions[0].sdkSignatureModel.cppReturnType, '::openfsn::Result<ReaderGetResult>');
  assert.doesNotMatch(reader.functions[0].sdkSignatureModel.cppParamList, /forbidden/);
});

test('v2 C++ SDK 模板仅把 IDL 路径登记为 READS_FIELDS', () => {
  const schemaMap = readJson('generator/src/idlc-schema-map.json');
  const expected = new Map([
    ['generator/templates/cpp_sdk/sdk.hpp.ejs', ['module', 'services.*.functions']],
    ['generator/templates/cpp_sdk/sdk-owner.hpp.ejs', ['module', 'types.*', 'services.*.functions']],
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
  const plans = renderCppSdkHeaderPlans({
    templatePath: 'generator/templates/cpp_sdk/sdk.hpp.ejs',
    relativeOutputPath: `dist/cpp_sdk/${moduleName}/${module.sdkSurface}.hpp`,
    outputPath: resolve(root, `dist/cpp_sdk/${moduleName}/${module.sdkSurface}.hpp`),
  }, context, failures);
  assert.deepEqual(failures, [], `${moduleName}: v2 C++ projection failures`);
  return { context, header: plans.map((item) => item.text).join('\n') };
}

function assertCppOwnerModelsClosed(context, header) {
  const modelOrder = new Map(context.cppSdkDeclarationModels.map((owner, index) => [owner.owner, index]));
  for (const owner of context.cppSdkDeclarationModels) {
    const declaration = owner.typeKind === 'enum'
      ? `enum class ${owner.className}`
      : owner.typeKind === 'struct'
        ? `struct ${owner.className}`
        : owner.typeKind === 'alias' || owner.typeKind === 'callback' || owner.typeKind === 'union'
          ? `using ${owner.className} = `
          : `class ${owner.className} final`;
    assert.equal(countOccurrences(header, declaration), 1, `${owner.owner}: logical named owner must declare exactly once`);
    for (const result of owner.resultModels) {
      assert.equal(countOccurrences(header, `struct ${result.cppName}`), 1,
        `${owner.owner}.${result.method}: result model must declare exactly once`);
    }
  }
  for (const owner of context.cppSdkDeclarationModels) {
    for (const dependency of owner.cppTypeDependencies) {
      assert.ok(modelOrder.get(dependency) < modelOrder.get(owner.owner),
        `${owner.owner}: dependency ${dependency} must be declared first`);
    }
    for (const fn of owner.functions.filter((candidate) => !candidate.sdkSignatureModel.isDestroy)) {
      const signature = fn.sdkSignatureModel;
      if (signature.isCallbackRegistration === true) {
        assert.ok(header.includes(`static ${signature.cppReturnType} ${fn.cppMethod}(`),
          `${owner.owner}.${fn.method}: callback registration header must match return type`);
        continue;
      }
      const inlineSignature = `inline ${signature.cppReturnType} ${owner.className}::${fn.cppMethod}(${signature.cppParamList}) noexcept`;
      assert.ok(header.includes(inlineSignature), `${owner.owner}.${fn.method}: inline definition must consume header signature model`);
      const headerSignature = `${signature.cppReturnType} ${fn.cppMethod}(${signature.cppParamList}) noexcept;`;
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
