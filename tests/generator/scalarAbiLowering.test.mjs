import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  buildCAbiParam,
  buildCAbiReturn,
  buildEmitContext,
  resolveAbiKind,
} from '../../scripts/generator/lib/emit-context.mjs';
import { PRIMITIVE_TYPE_DESCRIPTORS } from '../../scripts/compiler/lib/type-registry.mjs';
import { buildNamedTypeModels, derivePublicTypes } from '../../scripts/generator/lib/logical-type-model.mjs';

const targets = ['ts', 'cpp_sdk'];
const scalarCases = {
  bool: { c: 'int32_t', publicTypes: { ts: 'boolean', cpp_sdk: 'bool' } },
  int8: { c: 'int8_t', publicTypes: { ts: 'number', cpp_sdk: 'std::int8_t' } },
  uint8: { c: 'uint8_t', publicTypes: { ts: 'number', cpp_sdk: 'std::uint8_t' } },
  int16: { c: 'int16_t', publicTypes: { ts: 'number', cpp_sdk: 'std::int16_t' } },
  uint16: { c: 'uint16_t', publicTypes: { ts: 'number', cpp_sdk: 'std::uint16_t' } },
  int32: { c: 'int32_t', publicTypes: { ts: 'number', cpp_sdk: 'std::int32_t' } },
  uint32: { c: 'uint32_t', publicTypes: { ts: 'number', cpp_sdk: 'std::uint32_t' } },
  int64: { c: 'int64_t', publicTypes: { ts: 'bigint', cpp_sdk: 'std::int64_t' } },
  uint64: { c: 'uint64_t', publicTypes: { ts: 'bigint', cpp_sdk: 'std::uint64_t' } },
  float32: { c: 'float', publicTypes: { ts: 'number', cpp_sdk: 'float' } },
  float64: { c: 'double', publicTypes: { ts: 'number', cpp_sdk: 'double' } },
};

test('共享公开类型模型拒绝 frozen SDK target', () => {
  for (const target of ['node', 'php', 'java', 'python']) {
    assert.throws(
      () => derivePublicTypes({ type: 'int32' }, {}, [target]),
      new RegExp(`unsupported public SDK target ${target}`),
    );
  }
});

test('14 个 primitive 仍由唯一注册表拥有，scalar 闭包固定为 bool+10 numeric', () => {
  assert.equal(PRIMITIVE_TYPE_DESCRIPTORS.length, 14);
  assert.deepEqual(
    PRIMITIVE_TYPE_DESCRIPTORS.filter((descriptor) => descriptor.wireClass === 'scalar').map((descriptor) => descriptor.name),
    Object.keys(scalarCases),
  );
  assert.deepEqual(
    PRIMITIVE_TYPE_DESCRIPTORS.filter((descriptor) => descriptor.wireClass !== 'scalar').map((descriptor) => descriptor.name),
    ['void', 'string', 'bytes'],
  );
});

for (const [typeName, expected] of Object.entries(scalarCases)) {
  test(`${typeName} 由共享模型精确 lowering 为 C input 与 active target carrier`, () => {
    const failures = [];
    const param = buildCAbiParam(
      { name: 'value', type: { type: typeName } },
      { failures, position: 'params', sdkTargetIds: targets, types: {} },
    );

    assert.deepEqual(failures, []);
    assert.equal(resolveAbiKind({ type: typeName }), 'scalar');
    assert.deepEqual(param.cDecls, [`${expected.c} value`]);
    assert.deepEqual(param.publicTypes, expected.publicTypes);
  });

  test(`${typeName} 显式 out 由同一模型投影为精确 C pointer`, () => {
    const failures = [];
    const param = buildCAbiParam(
      { name: 'value', direction: 'out', type: { type: typeName } },
      { failures, position: 'params', sdkTargetIds: targets, types: {} },
    );

    assert.deepEqual(failures, []);
    assert.equal(param.direction, 'out');
    assert.deepEqual(param.cDecls, [`${expected.c}* out_value`]);
    assert.deepEqual(param.publicTypes, expected.publicTypes);
  });

  test(`${typeName} 普通与 optional return 共用同一 scalar descriptor 和固定 out slot 顺序`, () => {
    const failures = [];
    const common = { failures, path: `returns.${typeName}`, sdkTargetIds: targets, types: {} };
    const direct = buildCAbiReturn({ type: typeName }, common);
    const optional = buildCAbiReturn({ type: 'optional', item: { type: typeName } }, common);

    assert.deepEqual(failures, []);
    assert.equal(direct.abiKind, 'scalar');
    assert.equal(optional.abiKind, 'scalar');
    assert.equal(optional.isOptionalReturn, true);
    assert.deepEqual(direct.cDecls, [`${expected.c}* out_value`]);
    assert.deepEqual(optional.cDecls, [`${expected.c}* out_value`, 'int32_t* out_present']);
    assert.equal(optional.scalarDescriptor, direct.scalarDescriptor);
  });
}

test('named enum 模型固定 int32 typedef、OFSN 常量与 active target 名称', () => {
  const failures = [];
  const models = buildNamedTypeModels({
    RoundingMode: {
      kind: 'enum',
      values: [
        { name: 'TRUNCATE', value: 1 },
        { name: 'HALF_EVEN', value: 2 },
      ],
    },
  }, targets, failures, { cPrefix: 'ofsn_numeric', constantPrefix: 'OFSN_NUMERIC' });

  assert.deepEqual(failures, []);
  assert.equal(models.RoundingMode.cType, 'ofsn_numeric_rounding_mode_t');
  assert.deepEqual(models.RoundingMode.cValues, [
    { name: 'TRUNCATE', value: 1, cName: 'OFSN_NUMERIC_ROUNDING_MODE_TRUNCATE' },
    { name: 'HALF_EVEN', value: 2, cName: 'OFSN_NUMERIC_ROUNDING_MODE_HALF_EVEN' },
  ]);
  assert.deepEqual(models.RoundingMode.targetNames, {
    ts: 'RoundingMode',
    cpp_sdk: 'RoundingMode',
  });
});

test('named enum input/out 共用 int32 typedef carrier 且不退化为 JSON', () => {
  const types = {
    RoundingMode: {
      kind: 'enum',
      values: [
        { name: 'TRUNCATE', value: 1 },
        { name: 'HALF_EVEN', value: 2 },
      ],
    },
  };
  const failures = [];
  const common = {
    cPrefix: 'ofsn_numeric',
    failures,
    position: 'params',
    sdkTargetIds: targets,
    types,
  };
  const input = buildCAbiParam({ name: 'mode', type: { type: 'RoundingMode' } }, common);
  const output = buildCAbiParam({ name: 'mode', direction: 'out', type: { type: 'RoundingMode' } }, common);

  assert.deepEqual(failures, []);
  assert.equal(resolveAbiKind({ type: 'RoundingMode' }, { types }), 'scalar');
  assert.deepEqual(input.cDecls, ['ofsn_numeric_rounding_mode_t mode']);
  assert.deepEqual(output.cDecls, ['ofsn_numeric_rounding_mode_t* out_mode']);
  assert.deepEqual(input.publicTypes, {
    ts: 'RoundingMode',
    cpp_sdk: 'RoundingMode',
  });
  assert.deepEqual(output.publicTypes, input.publicTypes);
});

test('named enum 普通与 optional return 固定 value→present 双 slot 且复用同一 enum model', () => {
  const types = {
    RoundingMode: {
      kind: 'enum',
      values: [
        { name: 'TRUNCATE', value: 1 },
        { name: 'HALF_EVEN', value: 2 },
      ],
    },
  };
  const failures = [];
  const common = {
    cPrefix: 'ofsn_numeric',
    constantPrefix: 'OFSN_NUMERIC',
    failures,
    path: 'returns.mode',
    sdkTargetIds: targets,
    types,
  };
  const direct = buildCAbiReturn({ type: 'RoundingMode' }, common);
  const optional = buildCAbiReturn({ type: 'optional', item: { type: 'RoundingMode' } }, common);

  assert.deepEqual(failures, []);
  assert.equal(direct.abiKind, 'scalar');
  assert.equal(optional.abiKind, 'scalar');
  assert.deepEqual(direct.cDecls, ['ofsn_numeric_rounding_mode_t* out_value']);
  assert.deepEqual(optional.cDecls, ['ofsn_numeric_rounding_mode_t* out_value', 'int32_t* out_present']);
  assert.deepEqual(optional.enumModel.cValues, direct.enumModel.cValues);
  assert.deepEqual(optional.publicTypes, {
    ts: 'RoundingMode | null',
    cpp_sdk: 'std::optional<RoundingMode>',
  });
});

test('service-owned 显式 out 不隐式注入 owner，C 顺序固定 context→in→out', () => {
  const failures = [];
  const context = buildEmitContext({
    idl: createScalarOutIdl(),
    requestedModuleName: 'numeric',
    sdkSurface: 'Numeric',
    sdkTargetIds: targets,
    coreBinding: 'generated_core_anchor',
    deliveryProfile: 'test_fixture',
  }, failures);

  assert.deepEqual(failures, []);
  const fn = context.functions[0];
  assert.equal(
    fn.cAbi.prototype,
    'ofsn_status_t ofsn_numeric_decomposition_convert(const ofsn_context_t* context, int64_t value, int32_t* out_sign, uint64_t* out_magnitude);',
  );
  assert.equal(fn.cAbi.cName, 'ofsn_numeric_decomposition_convert');
  assert.equal(fn.cAbi.requiresAuth, true);
  assert.deepEqual(fn.cAbi.params.map((param) => param.name), ['value']);
  assert.deepEqual(fn.cAbi.explicitOutParams.map((param) => param.name), ['sign', 'magnitude']);
  const tsOwnerFunction = context.tsSdkOwnerParts
    .flatMap((part) => part.functions)
    .find((candidate) => candidate.name === fn.name);
  assert.ok(tsOwnerFunction, 'V2 TypeScript owner shard 必须保留显式 out 方法投影');
  assert.equal(tsOwnerFunction.sdkSignatureModel.tsParamList, 'context: OfslContext, value: bigint');
  assert.equal(fn.cAbi.sdk.cppParamList, 'const ofsl::numeric::OfslContext& context, std::int64_t value');
  assert.deepEqual(fn.cAbi.sdk.resultModel, {
    name: 'DecomposeResult',
    fields: [
      {
        name: 'sign',
        logicalType: { type: 'int32' },
        publicTypes: derivePublicTypes({ type: 'int32' }, {}, targets),
      },
      {
        name: 'magnitude',
        logicalType: { type: 'uint64' },
        publicTypes: derivePublicTypes({ type: 'uint64' }, {}, targets),
      },
    ],
  });
});

function createScalarOutIdl() {
  return {
    idlVersion: '2.0.0',
    module: 'numeric',
    namespace: 'ofsl.numeric',
    types: {},
    errors: { values: [] },
    services: {
      Numeric: {
        functions: {
          decompose: {
            params: [
              { name: 'value', type: { type: 'int64' } },
              { name: 'sign', direction: 'out', type: { type: 'int32' } },
              { name: 'magnitude', direction: 'out', type: { type: 'uint64' } },
            ],
            returns: { type: 'void' },
            errors: [],
            action: 'move',
            exposure: 'portable_api',
            publicOwner: 'numeric.Numeric',
            publicSubject: 'numeric_decomposition',
            publicVerb: 'convert',
            publicMethod: 'decompose',
            cSymbol: 'ofsn_numeric_decomposition_convert',
            generatedCoreAnchor: 'ofsl::numeric::decompose',
            attributes: { async: false, requires: ['numeric.decompose'] },
          },
        },
      },
    },
  };
}
