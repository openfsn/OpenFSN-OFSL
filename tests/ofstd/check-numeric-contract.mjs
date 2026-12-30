import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

import { canonicalizeIr } from '../../scripts/compiler/lib/canonicalize-ir.mjs';
import { canonicalizeTextEol } from '../../scripts/compiler/lib/canonicalize-text-eol.mjs';
import { emitIdl } from '../../scripts/compiler/lib/emit-idl.mjs';
import { emitIr } from '../../scripts/compiler/lib/emit-ir.mjs';
import { parseSource } from '../../scripts/compiler/lib/parse-source.mjs';
import { buildSemanticModel } from '../../scripts/compiler/lib/build-semantic-model.mjs';
import { resolveTypes } from '../../scripts/compiler/lib/resolve-types.mjs';
import { verifyIr } from '../../scripts/compiler/lib/verify-ir.mjs';
import { buildEmitContext } from '../../scripts/generator/lib/emit-context.mjs';
import { assertWave1Allocation, outputRootFromArgs } from './v2/assert-wave1-allocation.mjs';

const outputRoot = outputRootFromArgs(process.argv.slice(2));

const sourcePath = 'ofsl/dsl/modules/numeric/numeric.ofsl.ts';
const irPath = 'ofsl/ir/numeric/numeric.ir.json';
const idlPath = 'ofsl/idl/numeric/numeric.json';
const planPath = 'docs/_tooling/plan/0025-ofstd-v0-2-0-numeric-math-binary-plan.md';
const sourceUrl = new URL(`../../${sourcePath}`, import.meta.url);
const irUrl = new URL(`../../${irPath}`, import.meta.url);
const idlUrl = new URL(`../../${idlPath}`, import.meta.url);
const planUrl = new URL(`../../${planPath}`, import.meta.url);
const targetIds = ['ts', 'cpp_sdk'];

const expectedEnums = {
  Type: {
    kind: 'enum',
    values: [
      { name: 'INT8', value: 1 },
      { name: 'UINT8', value: 2 },
      { name: 'INT16', value: 3 },
      { name: 'UINT16', value: 4 },
      { name: 'INT32', value: 5 },
      { name: 'UINT32', value: 6 },
      { name: 'INT64', value: 7 },
      { name: 'UINT64', value: 8 },
      { name: 'FLOAT32', value: 9 },
      { name: 'FLOAT64', value: 10 },
    ],
  },
  Operation: {
    kind: 'enum',
    values: [
      { name: 'ADD', value: 1 },
      { name: 'SUBTRACT', value: 2 },
      { name: 'MULTIPLY', value: 3 },
      { name: 'DIVIDE', value: 4 },
      { name: 'MODULO', value: 5 },
      { name: 'NEGATE', value: 6 },
      { name: 'ABSOLUTE', value: 7 },
      { name: 'MINIMUM', value: 8 },
      { name: 'MAXIMUM', value: 9 },
    ],
  },
  Notation: {
    kind: 'enum',
    values: [
      { name: 'SHORTEST', value: 1 },
      { name: 'FIXED', value: 2 },
      { name: 'SCIENTIFIC', value: 3 },
    ],
  },
};

const input = (name, type) => ({ name, type: { type } });
const output = (name, type) => ({ name, direction: 'out', type: { type } });
const method = (params, returns) => ({
  attributes: { async: false, requires: { all: [] } },
  errors: [],
  params,
  returns,
});

const expectedFunctions = {
  convert: method([
    input('sourceType', 'Type'),
    input('sourcePayload', 'uint64'),
    input('targetType', 'Type'),
    output('payload', 'uint64'),
  ], { type: 'void' }),
  parse: method([
    { name: 'text', type: { ownership: 'borrow', type: 'string' } },
    input('targetType', 'Type'),
    input('radix', 'uint32'),
    output('payload', 'uint64'),
  ], { type: 'void' }),
  format: method([
    input('type', 'Type'),
    input('payload', 'uint64'),
    input('radix', 'uint32'),
    input('notation', 'Notation'),
    input('precision', 'uint32'),
  ], { ownership: 'caller', type: 'string' }),
  unary: method([
    input('operation', 'Operation'),
    input('type', 'Type'),
    input('valuePayload', 'uint64'),
    output('payload', 'uint64'),
  ], { type: 'void' }),
  binary: method([
    input('operation', 'Operation'),
    input('leftType', 'Type'),
    input('leftPayload', 'uint64'),
    input('rightType', 'Type'),
    input('rightPayload', 'uint64'),
    output('type', 'Type'),
    output('payload', 'uint64'),
  ], { type: 'void' }),
  compare: method([
    input('leftType', 'Type'),
    input('leftPayload', 'uint64'),
    input('rightType', 'Type'),
    input('rightPayload', 'uint64'),
    output('order', 'int32'),
  ], { type: 'void' }),
  clamp: method([
    input('type', 'Type'),
    input('valuePayload', 'uint64'),
    input('minimumPayload', 'uint64'),
    input('maximumPayload', 'uint64'),
    output('payload', 'uint64'),
  ], { type: 'void' }),
};

let cachedContract;

test('numeric DSL、IR 与 IDL 必须同时存在并由现有 Compiler 唯一重建', () => {
  const contract = loadContract();
  assert.deepEqual(contract.ir, contract.rebuiltIr);
  assert.deepEqual(contract.idl, contract.rebuiltIdl);
});

test('numeric DSL metadata 必须固定且只声明唯一 default abstract Numeric', () => {
  const { source, parsedSource, resolvedSemantic, ir, idl } = loadContract();
  assert.match(source, /@ofsl\.file\.module ofsl\.numeric\b/);
  assert.match(source, /@ofsl\.file\.idlModule numeric\b/);
  assert.match(source, /@ofsl\.file\.version 2\.0\.0\b/);
  assert.equal(parsedSource.classDeclarations.defaultAbstract.length, 1);
  assert.equal(parsedSource.classDeclarations.abstract.length, 1);
  assert.equal(resolvedSemantic.serviceName, 'Numeric');
  assert.equal((source.match(/export default abstract class Numeric\b/g) ?? []).length, 1);
  assert.equal(ir.module, 'numeric');
  assert.equal(ir.namespace, 'ofsl.numeric');
  assert.equal(ir.irVersion, '2.1');
  assert.deepEqual(ir.permissionDefinitions, []);
  assert.equal(ir.since, '2.0.0');
  assert.equal(idl.module, 'numeric');
  assert.equal(idl.namespace, 'ofsl.numeric');
  assert.equal(idl.idlVersion, '2.1.0');
  assert.deepEqual(idl.permissionDefinitions, []);
});

test('Type、Operation、Notation 必须保持精确编号与 only-add 闭集', () => {
  const { source, ir, idl } = loadContract();
  assertConstEnumDeclarations(source);
  const downgraded = source.replace('export const enum Type', 'export enum Type');
  assert.notEqual(downgraded, source, 'mutation 必须真实降级 Type 声明');
  assert.throws(() => assertConstEnumDeclarations(downgraded), /Type 必须唯一声明为 export const enum/);
  assert.deepEqual(projectEnumTypes(ir.types), expectedEnums);
  assert.deepEqual(projectEnumTypes(idl.types), expectedEnums);
});

test('七方法必须保持精确参数名、顺序、direction 与返回类型', () => {
  const { ir, idl } = loadContract();
  assert.deepEqual(projectFunctions(ir.services.Numeric.functions), expectedFunctions);
  assert.deepEqual(projectFunctions(idl.services.Numeric.functions), expectedFunctions);
  assert.deepEqual(ir.services.Numeric.lifecycle, { create: true, destroy: true });
  assert.deepEqual(idl.services.Numeric.lifecycle, { create: true, destroy: true });
});

test('IR provenance 与 IR/IDL 公开字段必须逐字段同源', () => {
  const { source, ir, idl, rebuiltIr, rebuiltIdl } = loadContract();
  assert.deepEqual(ir, rebuiltIr);
  assert.deepEqual(idl, rebuiltIdl);
  assert.deepEqual(ir._provenance, {
    _dslHash: createHash('sha256').update(source).digest('hex'),
    _source: sourcePath,
  });
  for (const key of ['module', 'namespace', 'encoding', 'errors', 'types', 'services']) {
    assert.deepEqual(idl[key], ir[key], `${key} 必须从同一 IR 机械投影`);
  }
  assert.equal(Object.hasOwn(idl, '_provenance'), false);
});

test('Generator 必须从 numeric v2 IDL 形成 generated Core anchor C ABI 与 active target result model', () => {
  const { idl } = loadContract();
  const failures = [];
  const context = buildEmitContext({
    idl,
    requestedModuleName: 'numeric',
    sdkSurface: 'Numeric',
    sdkTargetIds: targetIds,
    deliveryProfile: 'test_fixture',
    coreBinding: 'generated_core_anchor',
  }, failures);

  assert.deepEqual(failures, []);
  assert.ok(context);
  assert.equal(context.moduleName, 'numeric');
  assert.equal(context.serviceName, 'Numeric');
  assert.deepEqual(context.sdkTargetIds, targetIds);
  assertNamedEnumModels(context);

  const functions = Object.fromEntries(context.functions.map((fn) => [fn.name, fn]));
  const expectedPrototypeParams = {
    convert: ['ofsn_numeric_type_t source_type', 'uint64_t source_payload', 'ofsn_numeric_type_t target_type', 'uint64_t* out_payload'],
    parse: ['const char* text', 'uint64_t text_len', 'ofsn_numeric_type_t target_type', 'uint32_t radix', 'uint64_t* out_payload'],
    format: ['ofsn_numeric_type_t type', 'uint64_t payload', 'uint32_t radix', 'ofsn_numeric_notation_t notation', 'uint32_t precision', 'uint8_t* out_buf', 'uint64_t out_cap', 'uint64_t* out_len'],
    unary: ['ofsn_numeric_operation_t operation', 'ofsn_numeric_type_t type', 'uint64_t value_payload', 'uint64_t* out_payload'],
    binary: ['ofsn_numeric_operation_t operation', 'ofsn_numeric_type_t left_type', 'uint64_t left_payload', 'ofsn_numeric_type_t right_type', 'uint64_t right_payload', 'ofsn_numeric_type_t* out_type', 'uint64_t* out_payload'],
    compare: ['ofsn_numeric_type_t left_type', 'uint64_t left_payload', 'ofsn_numeric_type_t right_type', 'uint64_t right_payload', 'int32_t* out_order'],
    clamp: ['ofsn_numeric_type_t type', 'uint64_t value_payload', 'uint64_t minimum_payload', 'uint64_t maximum_payload', 'uint64_t* out_payload'],
  };
  for (const [name, params] of Object.entries(expectedPrototypeParams)) {
    assert.deepEqual(functions[name].cAbi.prototypeParams, params, `${name} C ABI 参数必须精确匹配`);
    assert.equal(functions[name].cAbi.requiresAuth, false, `${name} 不得要求权限上下文`);
    assert.equal(functions[name].cAbi.contextParameterIndex, null, `${name} 不得生成隐式上下文参数`);
    assert.deepEqual(functions[name].cAbi.requires, [], `${name} 权限集合必须精确为空`);
  }
  assert.deepEqual(functions.parse.cAbi.params[0].cDecls, ['const char* text', 'uint64_t text_len']);
  assert.deepEqual(functions.format.cAbi.returns.cDecls, ['uint8_t* out_buf', 'uint64_t out_cap', 'uint64_t* out_len']);

  const resultModels = Object.fromEntries(
    context.resultModelList.map((model) => [model.name, model]),
  );
  assert.deepEqual(resultModels, expectedResultModels());
  assert.equal(functions.format.cAbi.sdk.resultModel, null);
  const sdkFunctions = context.publicOwnerModels.flatMap((owner) => owner.functions);
  for (const fn of Object.values(functions)) {
    const sdkFunction = sdkFunctions.find((item) => item.name === fn.name);
    assert.ok(sdkFunction, `${fn.name} 必须进入 V2 公开 owner 投影`);
    assert.equal(sdkFunction.method, fn.publicMethod);
    for (const outParam of fn.cAbi.explicitOutParams) {
      assert.doesNotMatch(sdkFunction.sdkSignatureModel.tsParamList, new RegExp(`\\b${outParam.name}\\b`), `${fn.name}/tsParamList 必须隐藏 ${outParam.name}`);
      assert.doesNotMatch(sdkFunction.sdkSignatureModel.cppParamList, new RegExp(`\\b${outParam.name}\\b`), `${fn.name}/cppParamList 必须隐藏 ${outParam.name}`);
    }
  }
});

test('numeric v2 契约必须保持 retained metadata、无权限与确定性线程安全语义', () => {
  const { source, ir, idl } = loadContract();
  assert.deepEqual(ir.errors.values, []);
  assert.deepEqual(idl.errors.values, []);
  assert.deepEqual(Object.keys(idl.services.Numeric.functions).sort(), ['binary', 'clamp', 'compare', 'convert', 'format', 'parse', 'unary']);
  assert.equal(/export\s+const\s+(?!enum\b)/.test(source), false, '普通 numeric 常量没有 DSL owner');
  assert.equal(/\b(?:Value|JSON)\b/.test(Object.keys(idl.types).join(' ')), false);
  for (const fn of Object.values(idl.services.Numeric.functions)) {
    assert.deepEqual(fn.errors, []);
    assert.deepEqual(fn.attributes.requires, { all: [] });
    assert.equal(fn.attributes.authorizationRoute, 'legacy_literal');
    assert.equal(fn.action, 'move');
    assert.equal(fn.exposure, 'portable_api');
    assert.equal(fn.attributes.thread_safe, true);
  }
  assertWave1Allocation('numeric', [
    ...Object.keys(idl.types).map((name) => `numeric:type:${name}`),
    ...Object.keys(idl.services.Numeric.functions).map((name) => `numeric:method:Numeric.${name}`),
  ], { root: outputRoot });
});

test('numeric absence gate 只约束 contract stage，later stage 受管放行且未知值 fail-closed', () => {
  const stage = readManagedStage();
  if (!/^active\/numeric-contract-(?:red|green)$/.test(stage)) {
    assert.match(
      stage,
      /^(?:active\/(?:numeric-(?:core-red|core-green|generated-delivery|conformance)|math-(?:contract-red|contract-green|core-red|core-green|generated-delivery|conformance)|binary-(?:contract-red|contract-green|core-red|core-green|generated-delivery|conformance)|version-acceptance)|completed)$/,
      `Plan 0025 未知 stage 必须 fail-closed：${stage}`,
    );
    return;
  }
  const registry = JSON.parse(readFileSync(new URL('../../ofsl/registry/modules.json', import.meta.url), 'utf8'));
  assert.equal(Object.hasOwn(registry.modules, 'numeric'), false);
  assert.equal(registry.sdkCompositions.ofstd.contractUnits.includes('numeric'), false);
  assert.equal(existsSync(new URL('../../cpp/c_api/ofsn_numeric.h', import.meta.url)), false);
});

function readManagedStage() {
  const plan = canonicalizeTextEol(readFileSync(planUrl, 'utf8'));
  const section = plan.split(/^### stage \[阶段\]\s*$/m)[1]?.split(/^### /m)[0] ?? '';
  const matches = [...section.matchAll(/^((?:active\/[a-z0-9-]+)|completed)[；;]/gm)];
  assert.equal(matches.length, 1, `${planPath} 必须且只能声明一个可识别 stage`);
  return matches[0][1];
}

function loadContract() {
  if (cachedContract) return cachedContract;
  const required = [
    [sourcePath, sourceUrl],
    [irPath, irUrl],
    [idlPath, idlUrl],
  ];
  const missing = required.filter(([, url]) => !existsSync(url)).map(([path]) => path);
  assert.deepEqual(missing, [], `Numeric 公共契约尚未落地：${missing.join(', ')}`);

  const source = canonicalizeTextEol(readFileSync(sourceUrl, 'utf8'));
  const irText = canonicalizeTextEol(readFileSync(irUrl, 'utf8'));
  const idlText = canonicalizeTextEol(readFileSync(idlUrl, 'utf8'));
  const ir = JSON.parse(irText);
  const idl = JSON.parse(idlText);
  const compiled = compileNumeric(source, 'v2');
  cachedContract = { source, irText, idlText, ir, idl, ...compiled };
  return cachedContract;
}

function compileNumeric(source, profile) {
  const failures = [];
  const parsedSource = parseSource(source, sourcePath, failures);
  const semanticModel = buildSemanticModel(parsedSource, failures);
  const resolvedSemantic = resolveTypes(semanticModel, failures, profile);
  const rebuiltIr = canonicalizeIr({
    ...emitIr({
      ...resolvedSemantic,
      _provenance: {
        _source: sourcePath,
        _dslHash: createHash('sha256').update(source).digest('hex'),
      },
    }, profile),
  });
  verifyIr(rebuiltIr, resolvedSemantic, failures, profile);
  const rebuiltIdl = emitIdl(rebuiltIr, failures, profile);
  assert.deepEqual(failures, [], `Numeric DSL 必须通过现有 Compiler：${failures.join(' | ')}`);
  return { parsedSource, resolvedSemantic, rebuiltIr, rebuiltIdl };
}

function assertNamedEnumModels(context) {
  for (const [name, expected] of Object.entries(expectedEnums)) {
    const model = context.namedTypeModels[name];
    const snakeName = name.replace(/[A-Z]/g, (letter, index) => `${index === 0 ? '' : '_'}${letter.toLowerCase()}`);
    const carriers = context.functions.flatMap((fn) => [
      ...fn.cAbi.params,
      ...fn.cAbi.explicitOutParams,
      fn.cAbi.returns,
    ]).filter((candidate) => candidate?.logicalType?.type === name);
    assert.ok(carriers.length > 0, `${name} 必须通过真实 C ABI carrier 使用`);
    for (const carrier of carriers) {
      assert.equal(carrier.abiKind, 'scalar');
      assert.equal(carrier.enumModel.cType, model.cType);
      assert.equal(carrier.scalarDescriptor.cType, model.cType);
      assert.equal(carrier.scalarDescriptor.width, 32);
      assert.equal(carrier.scalarDescriptor.signed, true);
      assert.equal(carrier.scalarDescriptor.float, false);
    }
    assert.equal(model.cType, `ofsn_numeric_${snakeName}_t`);
    assert.deepEqual(model.cValues, expected.values.map((value) => ({
      ...value,
      cName: `OFSN_NUMERIC_${name.toUpperCase()}_${value.name}`,
    })));
    assert.deepEqual(model.targetNames, Object.fromEntries(targetIds.map((target) => [target, name])));
  }
}

function assertConstEnumDeclarations(source) {
  for (const name of Object.keys(expectedEnums)) {
    const declarations = [...source.matchAll(
      new RegExp(`\\bexport\\s+(?:(const)\\s+)?(enum|interface|type)\\s+${name}\\b`, 'g'),
    )];
    assert.equal(declarations.length, 1, `${name} 必须唯一声明为 export const enum`);
    assert.equal(declarations[0][1], 'const', `${name} 必须唯一声明为 export const enum`);
    assert.equal(declarations[0][2], 'enum', `${name} 必须唯一声明为 export const enum`);
  }
}

function expectedResultModels() {
  const uint64 = {
    ts: 'bigint', cpp_sdk: 'std::uint64_t',
  };
  const int32 = {
    ts: 'number', cpp_sdk: 'std::int32_t',
  };
  const enumType = Object.fromEntries(targetIds.map((target) => [target, 'Type']));
  const result = (name, fields) => ({ name, fields });
  const payload = (name) => result(name, [{ name: 'payload', logicalType: { type: 'uint64' }, publicTypes: uint64 }]);
  return {
    BinaryResult: result('BinaryResult', [
      { name: 'type', logicalType: { type: 'Type' }, publicTypes: enumType },
      { name: 'payload', logicalType: { type: 'uint64' }, publicTypes: uint64 },
    ]),
    ClampResult: payload('ClampResult'),
    CompareResult: result('CompareResult', [{ name: 'order', logicalType: { type: 'int32' }, publicTypes: int32 }]),
    ConvertResult: payload('ConvertResult'),
    ParseResult: payload('ParseResult'),
    UnaryResult: payload('UnaryResult'),
  };
}

function projectEnumTypes(types) {
  return Object.fromEntries(Object.entries(types).map(([name, type]) => [name, {
    kind: type.kind,
    values: type.values,
  }]));
}

function projectFunctions(functions) {
  return Object.fromEntries(Object.entries(functions).map(([name, fn]) => [name, {
    attributes: { async: fn.attributes.async, requires: fn.attributes.requires },
    errors: fn.errors,
    params: fn.params,
    returns: fn.returns,
  }]));
}
