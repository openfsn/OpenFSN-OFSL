import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';

import { validateJsonAgainstSchema } from '../../scripts/lib/ofsl-contract-utils.mjs';
import {
  loadConformanceSchemas,
  loadConformanceSnapshot,
  validateOfstdConformanceSnapshot,
} from '../modules/ofstd/check-conformance-contract.mjs';

const u64 = (value) => ({ $ofslU64: String(value) });
const bytes = (hex) => ({ $ofslBytesHex: hex });
const param = (name, type, direction) => ({ name, type: { type }, ...(direction ? { direction } : {}) });
const fn = (params, returns = 'void') => ({ params, returns: { type: returns } });
const success = (id, method, args, value, tags, boundary) => ({
  id,
  method,
  input: { args },
  expect: value?.$bytes ? { bytes: bytes(value.$bytes) } : { value },
  tags: tags ?? [method.replace(/[A-Z]/g, (char) => `-${char.toLowerCase()}`)],
  ...(boundary ? { boundary } : {}),
});
const error = (id, method, args, module, tags = [method, 'error']) => ({
  id,
  method,
  input: { args },
  expect: { error: { code: -2, name: 'OFSN_ERR_INVALID_ARG', module } },
  tags,
  boundary: { sentinel: true },
});

export function createCompliantFixture() {
  const snapshot = loadConformanceSnapshot();
  const common = {
    tier1: ['wasm', 'cpp'],
    tier2: [],
    build: {
      wasm: 'scripts/wasm/build-module-wasm.mjs',
      native: 'scripts/native/build-module-native.mjs',
    },
  };
  const units = structuredClone(snapshot.units);
  units.numeric = createNumericUnit(common, units.numeric.idl.types);
  units.math = createMathUnit(common, units.math.idl.types);
  units.binary = createBinaryUnit(common, units.binary.idl.types);
  return {
    catalog: snapshot.catalog,
    schemas: loadConformanceSchemas(),
    errors: snapshot.errors,
    aggregate: structuredClone(snapshot.aggregate),
    units,
  };
}

function createManifest(name, common) {
  return {
    module: name,
    idl: `ofsl/idl/${name}/${name}.json`,
    sdkSurface: `${name[0].toUpperCase()}${name.slice(1)}`,
    tier1: common.tier1,
    tier2: common.tier2,
    suites: [name],
    sequential: true,
    stateful: false,
    vectorCoverage: 'complete',
    build: common.build,
  };
}

function createNumericUnit(common, types) {
  const functions = {
    convert: fn([param('sourceType', 'Type'), param('sourcePayload', 'uint64'), param('targetType', 'Type'), param('payload', 'uint64', 'out')]),
    parse: fn([param('text', 'string'), param('targetType', 'Type'), param('radix', 'uint32'), param('payload', 'uint64', 'out')]),
    format: fn([param('type', 'Type'), param('payload', 'uint64'), param('radix', 'uint32'), param('notation', 'Notation'), param('precision', 'uint32')], 'string'),
    unary: fn([param('operation', 'Operation'), param('type', 'Type'), param('valuePayload', 'uint64'), param('payload', 'uint64', 'out')]),
    binary: fn([param('operation', 'Operation'), param('leftType', 'Type'), param('leftPayload', 'uint64'), param('rightType', 'Type'), param('rightPayload', 'uint64'), param('type', 'Type', 'out'), param('payload', 'uint64', 'out')]),
    compare: fn([param('leftType', 'Type'), param('leftPayload', 'uint64'), param('rightType', 'Type'), param('rightPayload', 'uint64'), param('order', 'int32', 'out')]),
    clamp: fn([param('type', 'Type'), param('valuePayload', 'uint64'), param('minimumPayload', 'uint64'), param('maximumPayload', 'uint64'), param('payload', 'uint64', 'out')]),
  };
  const formatArgs = { type: 5, payload: u64(123), radix: 10, notation: 1, precision: 0 };
  const vectors = [
    success('convert', 'convert', { sourceType: 5, sourcePayload: u64(1), targetType: 6 }, { payload: u64(1) }),
    success('convert-second', 'convert', { sourceType: 6, sourcePayload: u64(2), targetType: 5 }, { payload: u64(2) }),
    success('parse', 'parse', { text: '1', targetType: 5, radix: 10 }, { payload: u64(1) }),
    ...threePhase('format-many', 'format', formatArgs, '123', 3, ['format', 'many']),
    success('unary', 'unary', { operation: 6, type: 5, valuePayload: u64(1) }, { payload: u64('18446744073709551615') }),
    success('compare', 'compare', { leftType: 5, leftPayload: u64(1), rightType: 5, rightPayload: u64(2) }, { order: -1 }),
    success('clamp', 'clamp', { type: 5, valuePayload: u64(1), minimumPayload: u64(0), maximumPayload: u64(2) }, { payload: u64(1) }),
  ];
  for (let operation = 1; operation <= 9; operation += 1) {
    const args = { operation, leftType: 5, leftPayload: u64(2), rightType: 5, rightPayload: u64(1) };
    vectors.push([6, 7].includes(operation)
      ? error(`binary-op-${operation}`, 'binary', args, 'numeric', ['binary', 'unsupported'])
      : success(`binary-op-${operation}`, 'binary', args, { type: 5, payload: u64(1) }, ['binary', 'supported']));
  }
  return {
    manifest: createManifest('numeric', common),
    idl: { types, services: { Numeric: { functions } } },
    vectors,
  };
}

function createMathUnit(common, types) {
  const unary = fn([param('operation', 'Operation'), param('type', 'Type'), param('valuePayload', 'uint64'), param('payload', 'uint64', 'out')]);
  const vectors = [];
  for (let operation = 1; operation <= 5; operation += 1) {
    for (const type of [1, 2]) {
      vectors.push(success(`math-${operation}-${type}`, 'unary', { operation, type, valuePayload: u64(0) }, { payload: u64(0) }, ['math']));
    }
  }
  vectors.push(error('math-error', 'unary', { operation: 99, type: 1, valuePayload: u64(0) }, 'math'));
  return {
    manifest: createManifest('math', common),
    idl: { types, services: { Math: { functions: { unary } } } },
    vectors,
  };
}

function createBinaryUnit(common, types) {
  const functions = {
    readNumeric: fn([param('input', 'bytes'), param('offset', 'uint64'), param('type', 'Type'), param('byteOrder', 'ByteOrder'), param('payload', 'uint64', 'out'), param('nextOffset', 'uint64', 'out')]),
    writeNumeric: fn([param('type', 'Type'), param('payload', 'uint64'), param('byteOrder', 'ByteOrder')], 'bytes'),
    inspectLengthPrefixedBytes: fn([param('input', 'bytes'), param('offset', 'uint64'), param('lengthType', 'Type'), param('byteOrder', 'ByteOrder'), param('payloadOffset', 'uint64', 'out'), param('payloadLength', 'uint64', 'out'), param('nextOffset', 'uint64', 'out')]),
    readLengthPrefixedBytes: fn([param('input', 'bytes'), param('offset', 'uint64'), param('lengthType', 'Type'), param('byteOrder', 'ByteOrder')], 'bytes'),
    writeLengthPrefixedBytes: fn([param('input', 'bytes'), param('lengthType', 'Type'), param('byteOrder', 'ByteOrder')], 'bytes'),
  };
  return {
    manifest: createManifest('binary', common),
    idl: { types, services: { Binary: { functions } } },
    vectors: [
      success('read-numeric', 'readNumeric', { input: bytes('01'), offset: u64(0), type: 2, byteOrder: 1 }, { payload: u64(1), nextOffset: u64(1) }),
      success('inspect', 'inspectLengthPrefixedBytes', { input: bytes('00'), offset: u64(0), lengthType: 2, byteOrder: 1 }, { payloadOffset: u64(1), payloadLength: u64(0), nextOffset: u64(1) }),
      ...threePhaseBytes('write-numeric', 'writeNumeric', { type: 2, payload: u64(1), byteOrder: 1 }, '01'),
      ...threePhaseBytes('read-prefixed', 'readLengthPrefixedBytes', { input: bytes('01aa'), offset: u64(0), lengthType: 2, byteOrder: 1 }, 'aa'),
      ...threePhaseBytes('write-prefixed', 'writeLengthPrefixedBytes', { input: bytes('aa'), lengthType: 2, byteOrder: 1 }, '01aa'),
    ],
  };
}

function threePhase(scenario, method, args, value, required, tags) {
  return phaseSpecs(required).map(({ phase, capacity, status, outputUnchanged }) => success(
    `${scenario}-${phase}`,
    method,
    structuredClone(args),
    value,
    tags,
    { cardinality: required === 1 ? 'one' : 'many', twoPhase: { scenario, phase, capacity: u64(capacity), cAbi: { status, required: u64(required), outputUnchanged } } },
  ));
}

function threePhaseBytes(scenario, method, args, hex) {
  const required = hex.length / 2;
  return phaseSpecs(required).map(({ phase, capacity, status, outputUnchanged }) => success(
    `${scenario}-${phase}`,
    method,
    structuredClone(args),
    { $bytes: hex },
    [method.toLowerCase(), 'buffer'],
    { cardinality: required === 0 ? 'zero' : required === 1 ? 'one' : 'many', twoPhase: { scenario, phase, capacity: u64(capacity), cAbi: { status, required: u64(required), outputUnchanged } } },
  ));
}

function phaseSpecs(required) {
  return [
    { phase: 'probe', capacity: 0, status: { code: 0, name: 'OFSN_OK' }, outputUnchanged: true },
    { phase: 'exact', capacity: required, status: { code: 0, name: 'OFSN_OK' }, outputUnchanged: false },
    { phase: 'undersized', capacity: Math.max(0, required - 1), status: { code: -3, name: 'OFSN_ERR_BUFFER_TOO_SMALL' }, outputUnchanged: true },
  ];
}

function expectExactFinding(mutate, expected) {
  const fixture = createCompliantFixture();
  assert.deepEqual(failureCodes(fixture), [], 'mutation 前 fixture 必须 compliant');
  mutate(fixture);
  assert.deepEqual(failureCodes(fixture), [expected]);
}

function failureCodes(snapshot) {
  return validateOfstdConformanceSnapshot(snapshot).failures.map((failure) => failure.code);
}

function configureNamedTypeDepth(fixture, depth) {
  const types = fixture.units.time.idl.types;
  for (let index = 0; index < depth; index += 1) {
    types[`Deep${index}`] = {
      kind: 'struct',
      fields: [{
        name: 'next',
        type: { type: index + 1 === depth ? 'int32' : `Deep${index + 1}` },
      }],
    };
  }

  const contract = fixture.units.time.idl.services.Time.functions.durationNormalize;
  contract.params[0].type = { type: 'Deep0' };
  const vector = fixture.units.time.vectors.find((item) => item.id === 'duration-normalize-negative-nanosecond');
  let value = 1;
  for (let index = depth - 1; index >= 0; index -= 1) value = { next: value };
  vector.input.args.value = value;
}

test('纯内存 fixture 基准 findings 为空', () => {
  assert.deepEqual(failureCodes(createCompliantFixture()), []);
});

test('命名 struct 输入必须拒绝缺失字段', () => expectExactFinding(
  (fixture) => {
    const vector = fixture.units.time.vectors.find((item) => item.id === 'duration-normalize-negative-nanosecond');
    delete vector.input.args.value.nanoseconds;
  },
  'vectors:time:duration-normalize-negative-nanosecond:input-type:value',
));

test('命名 struct 输入必须拒绝额外字段', () => expectExactFinding(
  (fixture) => {
    const vector = fixture.units.time.vectors.find((item) => item.id === 'duration-normalize-negative-nanosecond');
    vector.input.args.value.extra = 0;
  },
  'vectors:time:duration-normalize-negative-nanosecond:input-type:value',
));

test('命名 struct 返回值必须递归校验字段类型', () => expectExactFinding(
  (fixture) => {
    const vector = fixture.units.time.vectors.find((item) => item.id === 'duration-normalize-negative-nanosecond');
    vector.expect.value.nanoseconds = '999999999';
  },
  'vectors:time:duration-normalize-negative-nanosecond:result-kind',
));

test('命名 struct out 参数必须递归校验字段类型', () => {
  const fixture = createCompliantFixture();
  const contract = fixture.units.time.idl.services.Time.functions.durationCompare;
  contract.params.push({ name: 'normalized', type: { type: 'Duration' }, direction: 'out' });
  contract.returns = { type: 'void' };
  const vector = fixture.units.time.vectors.find((item) => item.id === 'duration-compare-equal-canonical-values');
  vector.expect.value = {
    normalized: { seconds: { $ofslI64: '2' }, nanoseconds: 5 },
  };
  assert.deepEqual(failureCodes(fixture), []);

  vector.expect.value.normalized.seconds = { $ofslI64: '9223372036854775808' };
  assert.deepEqual(failureCodes(fixture), [
    'vectors:time:duration-compare-equal-canonical-values:result-type:normalized',
  ]);
});

test('closed enum 必须拒绝未声明的数值', () => expectExactFinding(
  (fixture) => {
    const vector = fixture.units.time.vectors.find((item) => item.id === 'instant-wall-domain-equal');
    vector.input.args.left.kind = 99;
  },
  'vectors:time:instant-wall-domain-equal:input-type:left',
));

test('命名 struct 必须递归拒绝越界 int64 tag', () => expectExactFinding(
  (fixture) => {
    const vector = fixture.units.time.vectors.find((item) => item.id === 'duration-compare-equal-canonical-values');
    vector.input.args.left.seconds = { $ofslI64: '9223372036854775808' };
  },
  'vectors:time:duration-compare-equal-canonical-values:input-type:left',
));

test('命名 struct 必须递归拒绝越界 uint64 tag', () => expectExactFinding(
  (fixture) => {
    const vector = fixture.units.time.vectors.find((item) => item.id === 'instant-wall-domain-equal');
    vector.input.args.left.domainHi = { $ofslU64: '18446744073709551616' };
  },
  'vectors:time:instant-wall-domain-equal:input-type:left',
));

test('循环命名类型必须 fail-closed', () => expectExactFinding(
  (fixture) => {
    fixture.units.time.idl.types.Cyclic = {
      kind: 'struct',
      fields: [{ name: 'next', type: { type: 'Cyclic' } }],
    };
    const contract = fixture.units.time.idl.services.Time.functions.durationNormalize;
    contract.params[0].type = { type: 'Cyclic' };
    const vector = fixture.units.time.vectors.find((item) => item.id === 'duration-normalize-negative-nanosecond');
    vector.input.args.value = { next: {} };
  },
  'vectors:time:duration-normalize-negative-nanosecond:input-type:value',
));

test('命名类型递归深度必须有界且超界 fail-closed', () => {
  const withinLimit = createCompliantFixture();
  configureNamedTypeDepth(withinLimit, 32);
  assert.deepEqual(failureCodes(withinLimit), []);

  const overLimit = createCompliantFixture();
  configureNamedTypeDepth(overLimit, 33);
  assert.deepEqual(failureCodes(overLimit), [
    'vectors:time:duration-normalize-negative-nanosecond:input-type:value',
  ]);
});

test('mutation 精确拒绝空向量集', () => expectExactFinding(
  (fixture) => { fixture.units.numeric.vectors = []; },
  'vectors:numeric:empty',
));

test('mutation 精确拒绝重复 id', () => expectExactFinding(
  (fixture) => { fixture.units.numeric.vectors[1].id = fixture.units.numeric.vectors[0].id; },
  'vectors:numeric:duplicate-id:convert',
));

test('mutation 精确拒绝未知方法', () => expectExactFinding(
  (fixture) => { fixture.units.numeric.vectors.find((vector) => vector.id === 'convert').method = 'unknownMethod'; },
  'vectors:numeric:unknown-method:unknownMethod',
));

test('mutation 精确拒绝方法缺口', () => expectExactFinding(
  (fixture) => { fixture.units.binary.vectors = fixture.units.binary.vectors.filter((vector) => vector.method !== 'inspectLengthPrefixedBytes'); },
  'vectors:binary:missing-method:inspectLengthPrefixedBytes',
));

test('mutation 精确拒绝 operation 缺口', () => expectExactFinding(
  (fixture) => { fixture.units.numeric.vectors = fixture.units.numeric.vectors.filter((vector) => vector.id !== 'binary-op-9'); },
  'vectors:numeric:missing-operation:9',
));

test('mutation 精确拒绝裸大整数', () => expectExactFinding(
  (fixture) => { fixture.units.numeric.vectors[0].input.args.sourcePayload = 9007199254740992; },
  'vectors:numeric:convert:naked-large-integer',
));

test('mutation 精确拒绝非法 typed tag', () => expectExactFinding(
  (fixture) => { fixture.units.numeric.vectors[0].input.args.sourcePayload = { $ofslU65: '1' }; },
  'vectors:numeric:convert:invalid-tag:$ofslU65',
));

test('mutation 精确拒绝 expect union', () => expectExactFinding(
  (fixture) => { fixture.units.binary.vectors[0].expect.bytes = bytes('01'); },
  'vectors:binary:read-numeric:expect-union',
));

test('mutation 精确拒绝错误缺少 sentinel', () => expectExactFinding(
  (fixture) => { delete fixture.units.math.vectors.find((vector) => vector.id === 'math-error').boundary.sentinel; },
  'vectors:math:math-error:missing-sentinel',
));

test('mutation 精确拒绝成功 result key 漂移', () => expectExactFinding(
  (fixture) => { fixture.units.binary.vectors[0].expect.value.offset = fixture.units.binary.vectors[0].expect.value.nextOffset; },
  'vectors:binary:read-numeric:result-keys',
));

test('mutation 精确拒绝成功 result type 漂移', () => expectExactFinding(
  (fixture) => { fixture.units.numeric.vectors[0].expect.value.payload = 1; },
  'vectors:numeric:convert:result-type:payload',
));

test('mutation 精确拒绝标量伪 cardinality', () => expectExactFinding(
  (fixture) => { fixture.units.math.vectors[0].boundary = { cardinality: 'one' }; },
  'vectors:math:math-1-1:cardinality-non-buffer',
));

test('mutation 精确拒绝 two-phase 三相缺口', () => expectExactFinding(
  (fixture) => { fixture.units.numeric.vectors = fixture.units.numeric.vectors.filter((vector) => vector.id !== 'format-many-undersized'); },
  'vectors:numeric:two-phase:format:format-many:phase-set',
));

test('mutation 精确拒绝 two-phase status 错误', () => expectExactFinding(
  (fixture) => {
    fixture.units.numeric.vectors.find((vector) => vector.id === 'format-many-undersized').boundary.twoPhase.cAbi.status = { code: 0, name: 'OFSN_OK' };
  },
  'vectors:numeric:two-phase:format:format-many:status',
));

test('mutation 精确拒绝 skipAdapters', () => expectExactFinding(
  (fixture) => { fixture.units.numeric.vectors[0].skipAdapters = ['node']; },
  'vectors:numeric:convert:adapter-bypass',
));

test('mutation 精确拒绝 manifest tier 漂移', () => expectExactFinding(
  (fixture) => { fixture.units.math.manifest.tier1 = ['wasm']; },
  'manifest:math:tier1',
));

test('mutation 精确拒绝重新引入 frozen Node adapter', () => expectExactFinding(
  (fixture) => { fixture.units.binary.manifest.adapters = { node: { packageDir: 'dist/node/binary' } }; },
  'manifest:binary:shape',
));

test('mutation 精确拒绝 manifest 交叉错配', () => {
  const fixture = createCompliantFixture();
  assert.deepEqual(failureCodes(fixture), []);
  assert.deepEqual(validateJsonAgainstSchema(fixture.units.numeric.manifest, fixture.schemas.manifest), []);
  fixture.units.numeric.manifest.idl = 'ofsl/idl/math/math.json';
  assert.deepEqual(failureCodes(fixture), ['manifest:numeric:idl']);
  const schemaCode = validateJsonAgainstSchema(fixture.units.numeric.manifest, fixture.schemas.manifest).length > 0
    ? ['manifest:numeric:schema-correlation']
    : [];
  assert.deepEqual(schemaCode, ['manifest:numeric:schema-correlation']);
});

test('生产快照独立契约闭合', () => {
  assert.deepEqual(failureCodes(loadConformanceSnapshot()), []);
});

test('生产 OFSTD matrix manifest 不得保留 frozen Node adapter', () => {
  const snapshot = loadConformanceSnapshot();
  for (const [unitName, unit] of Object.entries(snapshot.units)) {
    assert.equal(
      Object.hasOwn(unit.manifest.adapters ?? {}, 'node'),
      false,
      `${unitName} live matrix manifest 不得声明 Node SDK adapter`,
    );
  }
});

test('OFSTD module profile 缺少 vectorCoverage 必须被 modules schema 拒绝', () => {
  const registry = JSON.parse(readFileSync(resolve('ofsl/registry/modules.json'), 'utf8'));
  const schema = JSON.parse(readFileSync(resolve('ofsl/schema/modules.v1.schema.json'), 'utf8'));
  const fixture = structuredClone(registry);
  delete fixture.modules.time.matrix.vectorCoverage;
  assert.notDeepEqual(validateJsonAgainstSchema(fixture, schema), []);
});

test('OFSTD composition profile 缺少 vectorCoverage 必须被 modules schema 拒绝', () => {
  const registry = JSON.parse(readFileSync(resolve('ofsl/registry/modules.json'), 'utf8'));
  const schema = JSON.parse(readFileSync(resolve('ofsl/schema/modules.v1.schema.json'), 'utf8'));
  const fixture = structuredClone(registry);
  delete fixture.sdkCompositions.ofstd.matrix.vectorCoverage;
  assert.notDeepEqual(validateJsonAgainstSchema(fixture, schema), []);
});

test('OFSTD matrix manifest 缺少 vectorCoverage 必须 fail-closed', () => {
  const manifest = JSON.parse(readFileSync(resolve('tests/modules/ofstd/time.matrix.manifest.json'), 'utf8'));
  const schema = JSON.parse(readFileSync(resolve('ofsl/schema/matrix-manifest.v1.schema.json'), 'utf8'));
  delete manifest.vectorCoverage;
  assert.notDeepEqual(validateJsonAgainstSchema(manifest, schema), []);
});
