import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { isDeepStrictEqual } from 'node:util';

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

const sourcePath = 'ofsl/dsl/modules/math/math.ofsl.ts';
const irPath = 'ofsl/ir/math/math.ir.json';
const idlPath = 'ofsl/idl/math/math.json';
const sourceUrl = new URL(`../../${sourcePath}`, import.meta.url);
const irUrl = new URL(`../../${irPath}`, import.meta.url);
const idlUrl = new URL(`../../${idlPath}`, import.meta.url);
const targetIds = ['ts', 'cpp_sdk'];

const canonicalFixture = `/**
 * @ofsl.file.module ofsl.math
 * @ofsl.file.idlModule math
 * @ofsl.file.version 0.2.0
 */

/** @ofsl.kind enum */
export const enum Type {
  FLOAT32 = 1,
  FLOAT64 = 2,
}

/** @ofsl.kind enum */
export const enum Operation {
  FLOOR = 1,
  CEILING = 2,
  TRUNCATE = 3,
  ROUND_TO_NEAREST_EVEN = 4,
  SQUARE_ROOT = 5,
}

export default abstract class Math {
  /** @ofsl.out payload */
  abstract unary(operation: Operation, type: Type, valuePayload: uint64, payload: uint64): void;
}
`;

const expectedEnums = {
  Type: {
    kind: 'enum',
    values: [
      { name: 'FLOAT32', value: 1 },
      { name: 'FLOAT64', value: 2 },
    ],
  },
  Operation: {
    kind: 'enum',
    values: [
      { name: 'FLOOR', value: 1 },
      { name: 'CEILING', value: 2 },
      { name: 'TRUNCATE', value: 3 },
      { name: 'ROUND_TO_NEAREST_EVEN', value: 4 },
      { name: 'SQUARE_ROOT', value: 5 },
    ],
  },
};

const expectedUnary = {
  attributes: { async: false, requires: [] },
  errors: [],
  params: [
    { name: 'operation', type: { type: 'Operation' } },
    { name: 'type', type: { type: 'Type' } },
    { name: 'valuePayload', type: { type: 'uint64' } },
    { name: 'payload', direction: 'out', type: { type: 'uint64' } },
  ],
  returns: { type: 'void' },
};

let cachedContract;

class MathPolicyError extends Error {
  constructor(path) {
    super(`[MATH-POLICY] ${path}`);
    this.name = 'MathPolicyError';
  }
}

test('canonical Math fixture 必须通过真实 Compiler 与精确 policy', () => {
  const compiled = compileMathStrict(canonicalFixture);
  assertMathLocalOwnerPolicy(compiled.parsedSource);
  assertMathPolicy(compiled.ir, compiled.idl);
  assert.equal(compiled.resolvedSemantic.serviceName, 'Math');
  assert.equal(compiled.parsedSource.classDeclarations.defaultAbstract.length, 1);
});

test('Compiler rejection mutation 必须返回非空且匹配的诊断', () => {
  const cases = [
    {
      name: 'import',
      source: `import { Type as NumericType } from '../numeric/numeric.ofsl';\n${canonicalFixture}`,
      diagnostic: /imports are forbidden in the canonical DSL source/,
    },
    {
      name: 'Numeric alias',
      source: replaceOnce(
        canonicalFixture,
        `/** @ofsl.kind enum */
export const enum Type {
  FLOAT32 = 1,
  FLOAT64 = 2,
}`,
        'export type Type = Numeric.Type;',
        'Numeric alias',
      ),
      diagnostic: /type alias Type must declare an object struct|unknown named type Type/,
    },
    {
      name: 'enum zero',
      source: replaceOnce(canonicalFixture, 'FLOAT32 = 1', 'FLOAT32 = 0', 'enum zero'),
      diagnostic: /enum Type must start at 1/,
    },
    {
      name: 'enum gap',
      source: replaceOnce(canonicalFixture, 'FLOAT64 = 2', 'FLOAT64 = 3', 'enum gap'),
      diagnostic: /enum Type must use contiguous values from 1/,
    },
    {
      name: 'Operation zero',
      source: replaceOnce(canonicalFixture, 'FLOOR = 1', 'FLOOR = 0', 'Operation zero'),
      diagnostic: /enum Operation must start at 1/,
    },
    {
      name: 'Operation gap',
      source: replaceOnce(canonicalFixture, 'CEILING = 2', 'CEILING = 3', 'Operation gap'),
      diagnostic: /enum Operation must use contiguous values from 1/,
    },
    {
      name: 'wrong out direction',
      source: replaceOnce(canonicalFixture, '@ofsl.out payload', '@ofsl.out valuePayload', 'wrong out direction'),
      diagnostic: /out parameters must form a contiguous tail/,
    },
    {
      name: 'out with nonvoid',
      source: replaceOnce(canonicalFixture, 'payload: uint64): void;', 'payload: uint64): uint64;', 'out with nonvoid'),
      diagnostic: /functions with out parameters must return void/,
    },
  ];

  for (const item of cases) {
    const result = compileMathUnchecked(item.source);
    assert.ok(result.failures.length > 0, `${item.name} 必须由 Compiler fail-fast`);
    assert.match(result.failures.join(' | '), item.diagnostic, `${item.name} 诊断必须匹配预期层`);
  }
});

test('SPEC 允许的 import type AST 形态必须由 Math 本地 owner policy 精确拒绝', () => {
  const source = `import type { Type as NumericType } from '../numeric/numeric.ofsl-types';\n${canonicalFixture}`;
  const parserFailures = [];
  const parsedSource = parseSource(source, sourcePath, parserFailures);
  assert.deepEqual(parsedSource.sourceFile.parseDiagnostics, [], 'import type 必须是 TypeScript Parser 可接受的声明形态');
  const importNode = parsedSource.sourceFile.statements[0];
  assert.equal(importNode.importClause?.isTypeOnly, true);
  assert.equal(importNode.moduleSpecifier?.text, '../numeric/numeric.ofsl-types');
  expectPolicyFailure(
    () => assertMathLocalOwnerPolicy(parsedSource),
    'SOURCE.imports[0]',
    'Math 本地 Type owner 不得依赖外部 import type',
  );
});

test('Compiler 可接受但 Math policy 禁止的 mutation 必须逐项被精确拒绝', () => {
  const sourceCases = [
    {
      name: 'Numeric 9/10 型域',
      expectedPath: 'IR.types.Type',
      source: replaceOnce(canonicalFixture, `export const enum Type {
  FLOAT32 = 1,
  FLOAT64 = 2,
}`, `export const enum Type {
  RESERVED_1 = 1,
  RESERVED_2 = 2,
  RESERVED_3 = 3,
  RESERVED_4 = 4,
  RESERVED_5 = 5,
  RESERVED_6 = 6,
  RESERVED_7 = 7,
  RESERVED_8 = 8,
  FLOAT32 = 9,
  FLOAT64 = 10,
}`, 'Numeric 9/10 型域'),
    },
    {
      name: '新增第三类型',
      expectedPath: 'IR.types.Type',
      source: replaceOnce(canonicalFixture, 'FLOAT64 = 2,', 'FLOAT64 = 2,\n  FLOAT128 = 3,', '新增第三类型'),
    },
    {
      name: 'POWER=6',
      expectedPath: 'IR.types.Operation',
      source: replaceOnce(canonicalFixture, 'SQUARE_ROOT = 5,', 'SQUARE_ROOT = 5,\n  POWER = 6,', 'POWER=6'),
    },
    {
      name: '额外 binary 方法',
      expectedPath: 'IR.services.Math.functions',
      source: replaceOnce(canonicalFixture, `  abstract unary(operation: Operation, type: Type, valuePayload: uint64, payload: uint64): void;
}`, `  abstract unary(operation: Operation, type: Type, valuePayload: uint64, payload: uint64): void;
  abstract binary(operation: Operation, type: Type, valuePayload: uint64): uint64;
}`, '额外 binary 方法'),
    },
    {
      name: 'input 改名为 payload 并碰撞 out payload',
      expectedPath: 'IR.services.Math.functions.unary.params',
      source: replaceOnce(canonicalFixture, 'valuePayload: uint64', 'payload: uint64', 'input payload 碰撞'),
    },
    {
      name: 'out 改名为 valuePayload 并碰撞 input valuePayload',
      expectedPath: 'IR.services.Math.functions.unary.params',
      source: replaceOnce(
        replaceOnce(canonicalFixture, '@ofsl.out payload', '@ofsl.out valuePayload', 'out valuePayload tag 碰撞'),
        'payload: uint64): void;',
        'valuePayload: uint64): void;',
        'out valuePayload 参数碰撞',
      ),
    },
    {
      name: '缺少 @ofsl.out',
      expectedPath: 'IR.services.Math.functions.unary.params',
      source: replaceOnce(canonicalFixture, '  /** @ofsl.out payload */\n', '', '缺少 @ofsl.out'),
    },
    {
      name: '模块错误码',
      expectedPath: 'IR.errors',
      source: replaceOnce(
        replaceOnce(canonicalFixture, ' * @ofsl.file.version 0.2.0', ' * @ofsl.file.version 0.2.0\n * @ofsl.error DOMAIN 1', '模块错误码'),
        '  /** @ofsl.out payload */', '  /**\n   * @ofsl.out payload\n   * @ofsl.throws DOMAIN\n   */', '方法 throws'),
    },
    {
      name: '权限声明',
      expectedPath: 'IR.services.Math.functions.unary.attributes',
      source: replaceOnce(canonicalFixture, '  /** @ofsl.out payload */', '  /**\n   * @ofsl.out payload\n   * @ofsl.requires math.unary\n   */', '权限声明'),
    },
    {
      name: '动态 JSON 参数',
      expectedPath: 'IR.services.Math.functions.unary.params',
      source: replaceOnce(canonicalFixture, 'valuePayload: uint64', 'valuePayload: Record<string, string>', '动态 JSON 参数'),
    },
  ];

  for (const item of sourceCases) {
    const result = compileMathUnchecked(item.source);
    assert.deepEqual(result.failures, [], `${item.name} 应由 Math policy 而非 Compiler 拒绝：${result.failures.join(' | ')}`);
    expectPolicyFailure(
      () => assertMathPolicy(result.ir, result.idl),
      item.expectedPath,
      `${item.name} 必须被精确 policy 字段拒绝`,
    );
  }

  const irOnly = compileMathStrict(canonicalFixture);
  irOnly.ir.services.Math.functions.unary.attributes.thread_safe = true;
  expectPolicyFailure(
    () => assertMathPolicy(irOnly.ir, irOnly.idl),
    'IR.services.Math.functions.unary.attributes',
    'IR-only thread_safe mutation 必须证明 IR 分支不可删除',
  );

  const idlOnly = compileMathStrict(canonicalFixture);
  idlOnly.idl.types.Operation.values.push({ name: 'POWER', value: 6 });
  expectPolicyFailure(
    () => assertMathPolicy(idlOnly.ir, idlOnly.idl),
    'IDL.types.Operation',
    'IDL-only Operation mutation 必须证明 IDL 分支不可删除',
  );
});

test('Compiler 生成的 Math V2 IDL 必须形成精确 C ABI 与 SDK 签名', () => {
  const { rebuiltIdl: idl } = loadContract();
  assert.equal(idl.idlVersion, '2.1.0', 'Generator fixture 必须由 Compiler 发射为当前 IDL');
  assertGeneratorProjection(idl, 'generated_core_anchor');
});

test('生产 Math DSL、IR 与 IDL 必须同时存在并由现有 Compiler 唯一重建', () => {
  const contract = loadContract();
  assert.deepEqual(contract.ir, contract.rebuiltIr);
  assert.deepEqual(contract.idl, contract.rebuiltIdl);
});

test('生产 Math metadata、唯一服务与精确 policy 必须同源', () => {
  const { source, parsedSource, resolvedSemantic, ir, idl } = loadContract();
  assert.match(source, /@ofsl\.file\.module ofsl\.math\b/);
  assert.match(source, /@ofsl\.file\.idlModule math\b/);
  assert.match(source, /@ofsl\.file\.version 2\.0\.0\b/);
  assert.equal(parsedSource.classDeclarations.defaultAbstract.length, 1);
  assert.equal(parsedSource.classDeclarations.abstract.length, 1);
  assert.equal(resolvedSemantic.serviceName, 'Math');
  assert.equal((source.match(/export default abstract class Math\b/g) ?? []).length, 1);
  assertMathV2Policy(ir, idl);
  assertWave1Allocation('math', [
    'math:type:Operation', 'math:type:Type', 'math:method:Math.unary',
  ], { root: outputRoot });
});

test('生产 Math IR provenance 与 IR/IDL 公开字段必须逐字段同源', () => {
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

test('生产 Math IDL 必须保持 generated Core anchor C ABI 与 active target 投影', () => {
  const { idl } = loadContract();
  assertGeneratorProjection(idl, 'generated_core_anchor');
});

function loadContract() {
  if (cachedContract) return cachedContract;
  const required = [
    [sourcePath, sourceUrl],
    [irPath, irUrl],
    [idlPath, idlUrl],
  ];
  const missing = required.filter(([, url]) => !existsSync(url)).map(([path]) => path);
  assert.deepEqual(missing, [], `Math 公共契约尚未落地：${missing.join(', ')}`);

  const source = canonicalizeTextEol(readFileSync(sourceUrl, 'utf8'));
  const irText = canonicalizeTextEol(readFileSync(irUrl, 'utf8'));
  const idlText = canonicalizeTextEol(readFileSync(idlUrl, 'utf8'));
  const ir = JSON.parse(irText);
  const idl = JSON.parse(idlText);
  const compiled = compileMathStrict(source, 'v2');
  cachedContract = {
    source,
    irText,
    idlText,
    ir,
    idl,
    rebuiltIr: compiled.ir,
    rebuiltIdl: compiled.idl,
    parsedSource: compiled.parsedSource,
    resolvedSemantic: compiled.resolvedSemantic,
  };
  return cachedContract;
}

function compileMathStrict(source, profile) {
  const result = compileMathUnchecked(source, profile);
  assert.deepEqual(result.failures, [], `Math DSL 必须通过现有 Compiler：${result.failures.join(' | ')}`);
  return result;
}

function compileMathUnchecked(sourceText, profile) {
  const source = canonicalizeTextEol(sourceText);
  const failures = [];
  const parsedSource = parseSource(source, sourcePath, failures);
  const semanticModel = buildSemanticModel(parsedSource, failures);
  const resolvedSemantic = resolveTypes(semanticModel, failures, profile);
  const ir = canonicalizeIr({
    ...emitIr({
      ...resolvedSemantic,
      _provenance: {
        _source: sourcePath,
        _dslHash: createHash('sha256').update(source).digest('hex'),
      },
    }, profile),
  });
  verifyIr(ir, resolvedSemantic, failures, profile);
  const idl = emitIdl(ir, failures, profile);
  return { source, failures, parsedSource, resolvedSemantic, ir, idl };
}

function assertMathPolicy(ir, idl) {
  assertContractMathPolicy(ir, 'IR');
  assertContractMathPolicy(idl, 'IDL');
  policy(ir.since === '0.2.0', 'IR.since');
  policy(idl.idlVersion === '1.0.0', 'IDL.idlVersion');
}

function assertMathV2Policy(ir, idl) {
  for (const contract of [ir, idl]) {
    assert.equal(contract.module, 'math');
    assert.equal(contract.namespace, 'ofsl.math');
    assert.deepEqual(contract.permissionDefinitions, []);
    assert.deepEqual(Object.keys(contract.types).sort(), ['ElementaryBinaryOperation', 'ElementaryUnaryOperation', 'Operation', 'Type']);
    assert.deepEqual(Object.keys(contract.services.Math.functions).sort(), ['elementaryBinary', 'elementaryUnary', 'unary']);
    assert.equal(contract.services.Math.functions.unary.action, 'move');
    assert.equal(contract.services.Math.functions.elementaryUnary.action, 'add');
    assert.equal(contract.services.Math.functions.elementaryBinary.action, 'add');
    for (const [name, fn] of Object.entries(contract.services.Math.functions)) {
      assert.equal(fn.generatedCoreAnchor, `ofsl::math::${name}`);
      assert.equal(fn.attributes.thread_safe, true);
      assert.deepEqual(fn.attributes.requires, { all: [] });
      assert.equal(fn.attributes.authorizationRoute, 'legacy_literal');
    }
  }
  assert.equal(ir.irVersion, '2.1');
  assert.equal(ir.since, '2.0.0');
  assert.equal(idl.idlVersion, '2.1.0');
}

function assertContractMathPolicy(contract, label) {
  policy(contract?.module === 'math', `${label}.module`);
  policy(contract?.namespace === 'ofsl.math', `${label}.namespace`);
  policyDeep(contract?.errors, { values: [] }, `${label}.errors`);
  policyDeep(contract?.types?.Type, expectedEnums.Type, `${label}.types.Type`);
  policyDeep(contract?.types?.Operation, expectedEnums.Operation, `${label}.types.Operation`);
  policyDeep(Object.keys(contract?.types ?? {}).sort(), ['Operation', 'Type'], `${label}.types`);
  policyDeep(Object.keys(contract?.services ?? {}), ['Math'], `${label}.services`);
  policyDeep(contract?.services?.Math?.lifecycle, { create: true, destroy: true }, `${label}.services.Math.lifecycle`);
  const functions = contract?.services?.Math?.functions;
  policyDeep(Object.keys(functions ?? {}), ['unary'], `${label}.services.Math.functions`);
  const unary = functions?.unary;
  policyDeep(unary?.attributes, expectedUnary.attributes, `${label}.services.Math.functions.unary.attributes`);
  policyDeep(unary?.errors, expectedUnary.errors, `${label}.services.Math.functions.unary.errors`);
  policyDeep(unary?.params, expectedUnary.params, `${label}.services.Math.functions.unary.params`);
  policyDeep(unary?.returns, expectedUnary.returns, `${label}.services.Math.functions.unary.returns`);
}

function assertMathLocalOwnerPolicy(parsedSource) {
  const imports = (parsedSource?.sourceFile?.statements ?? []).filter((statement) => statement.importClause);
  policy(imports.length === 0, 'SOURCE.imports[0]');
}

function policy(condition, path) {
  if (!condition) throw new MathPolicyError(path);
}

function policyDeep(actual, expected, path) {
  policy(isDeepStrictEqual(actual, expected), path);
}

function expectPolicyFailure(action, path, message) {
  assert.throws(action, (error) => (
    error instanceof MathPolicyError
    && error.name === 'MathPolicyError'
    && error.message === `[MATH-POLICY] ${path}`
  ), message);
}

function assertGeneratorProjection(idl, coreBinding) {
  const failures = [];
  const context = buildEmitContext({
    idl,
    requestedModuleName: 'math',
    sdkSurface: 'Math',
    sdkTargetIds: targetIds,
    deliveryProfile: 'test_fixture',
    ...(coreBinding ? { coreBinding } : {}),
  }, failures);

  assert.deepEqual(failures, []);
  assert.ok(context);
  assert.equal(context.moduleName, 'math');
  assert.equal(context.serviceName, 'Math');
  assert.deepEqual(context.sdkTargetIds, targetIds);
  assertNamedEnumModels(context);

  assert.equal(context.functions.length, 3);
  const unary = context.functions.find((fn) => fn.name === 'unary');
  assert.ok(unary, 'Math context 必须包含 unary 方法');
  assert.equal(unary.name, 'unary');
  assert.deepEqual(unary.cAbi.params.map(({ name }) => name), ['operation', 'type', 'valuePayload']);
  assert.deepEqual(unary.cAbi.explicitOutParams.map(({ name }) => name), ['payload']);
  assert.deepEqual(unary.cAbi.prototypeParams, [
    ...(coreBinding === 'generated_core_anchor' ? [] : ['ofsn_math_t* ctx']),
    'ofsn_math_operation_t operation',
    'ofsn_math_type_t type',
    'uint64_t value_payload',
    'uint64_t* out_payload',
  ]);
  assert.equal(unary.cAbi.requiresAuth, false);
  assert.equal(unary.cAbi.contextParameterIndex, null);
  assert.deepEqual(unary.cAbi.requires, []);
  const sdkUnary = context.publicOwnerModels.flatMap((owner) => owner.functions)
    .find((method) => method.name === 'unary');
  assert.ok(sdkUnary, 'V2 unary 必须进入公开 owner 投影');
  assert.equal(sdkUnary.method, 'unary');
  assert.deepEqual({
    tsParamList: sdkUnary.sdkSignatureModel.tsParamList,
    cppParamList: sdkUnary.sdkSignatureModel.cppParamList,
    tsReturnType: sdkUnary.sdkSignatureModel.tsReturnType,
    cppReturnType: sdkUnary.sdkSignatureModel.cppReturnType,
  }, {
    tsParamList: 'operation: MathOperation, type: MathType, valuePayload: bigint',
    cppParamList: '::openfsn::math::MathOperation operation, ::openfsn::math::MathType type, uint64_t valuePayload',
    tsReturnType: 'UnaryResult',
    cppReturnType: '::openfsn::Result<UnaryResult>',
  });

  const payloadField = {
    name: 'payload',
    logicalType: { type: 'uint64' },
    publicTypes: {
      ts: 'bigint', cpp_sdk: 'uint64_t',
    },
  };
  assert.deepEqual(Object.fromEntries(
    context.resultModelList.map((model) => [model.name, model]),
  ), {
    UnaryResult: { name: 'UnaryResult', fields: [payloadField] },
    ElementaryUnaryResult: { name: 'ElementaryUnaryResult', fields: [payloadField] },
    ElementaryBinaryResult: { name: 'ElementaryBinaryResult', fields: [payloadField] },
  });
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
    assert.equal(model.cType, `ofsn_math_${snakeName}_t`);
    assert.deepEqual(model.cValues, expected.values.map((value) => ({
      ...value,
      cName: `OFSN_MATH_${name.toUpperCase()}_${value.name}`,
    })));
    assert.deepEqual(model.targetNames, Object.fromEntries(targetIds.map((target) => [target, name])));
  }
}

function replaceOnce(source, before, after, label) {
  const parts = source.split(before);
  assert.equal(parts.length, 2, `${label} mutation 必须且只能命中一次`);
  return `${parts[0]}${after}${parts[1]}`;
}
