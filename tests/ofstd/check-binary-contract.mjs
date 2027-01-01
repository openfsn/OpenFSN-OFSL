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
import { buildEmitContext, toSnakeCase } from '../../scripts/generator/lib/emit-context.mjs';
import { generatorPrimitiveDescriptor } from '../../scripts/generator/lib/primitive-type-projection.mjs';
import { assertWave1Allocation, outputRootFromArgs } from './v2/assert-wave1-allocation.mjs';

const outputRoot = outputRootFromArgs(process.argv.slice(2));

const sourcePath = 'ofsl/dsl/modules/binary/binary.ofsl.ts';
const irPath = 'ofsl/ir/binary/binary.ir.json';
const idlPath = 'ofsl/idl/binary/binary.json';
const planPath = 'docs/_tooling/plan/0025-ofstd-v0-2-0-numeric-math-binary-plan.md';
const sourceUrl = new URL(`../../${sourcePath}`, import.meta.url);
const irUrl = new URL(`../../${irPath}`, import.meta.url);
const idlUrl = new URL(`../../${idlPath}`, import.meta.url);
const planUrl = new URL(`../../${planPath}`, import.meta.url);
const targetIds = ['ts', 'cpp_sdk'];

const canonicalFixture = `/**
 * @ofsl.file.module ofsl.binary
 * @ofsl.file.idlModule binary
 * @ofsl.file.version 0.2.0
 */

/** @ofsl.kind enum */
export const enum Type {
  INT8 = 1,
  UINT8 = 2,
  INT16 = 3,
  UINT16 = 4,
  INT32 = 5,
  UINT32 = 6,
  INT64 = 7,
  UINT64 = 8,
  FLOAT32 = 9,
  FLOAT64 = 10,
}

/** @ofsl.kind enum */
export const enum ByteOrder {
  LITTLE_ENDIAN = 1,
  BIG_ENDIAN = 2,
}

export default abstract class Binary {
  /** @ofsl.out payload, nextOffset */
  abstract readNumeric(input: bytes, offset: uint64, type: Type, byteOrder: ByteOrder, payload: uint64, nextOffset: uint64): void;

  abstract writeNumeric(type: Type, payload: uint64, byteOrder: ByteOrder): bytes;

  /** @ofsl.out payloadOffset, payloadLength, nextOffset */
  abstract inspectLengthPrefixedBytes(input: bytes, offset: uint64, lengthType: Type, byteOrder: ByteOrder, payloadOffset: uint64, payloadLength: uint64, nextOffset: uint64): void;

  abstract readLengthPrefixedBytes(input: bytes, offset: uint64, lengthType: Type, byteOrder: ByteOrder): bytes;

  abstract writeLengthPrefixedBytes(input: bytes, lengthType: Type, byteOrder: ByteOrder): bytes;
}
`;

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
  ByteOrder: {
    kind: 'enum',
    values: [
      { name: 'LITTLE_ENDIAN', value: 1 },
      { name: 'BIG_ENDIAN', value: 2 },
    ],
  },
};

const input = (name, type) => ({ name, type: { type } });
const bytesInput = (name) => ({ name, type: { ownership: 'borrow', type: 'bytes' } });
const output = (name, type) => ({ name, direction: 'out', type: { type } });
const bytesReturn = { ownership: 'caller', type: 'bytes' };
const method = (params, returns) => ({
  attributes: { async: false, requires: [] },
  errors: [],
  params,
  returns,
});

const expectedFunctions = {
  readNumeric: method([
    bytesInput('input'),
    input('offset', 'uint64'),
    input('type', 'Type'),
    input('byteOrder', 'ByteOrder'),
    output('payload', 'uint64'),
    output('nextOffset', 'uint64'),
  ], { type: 'void' }),
  writeNumeric: method([
    input('type', 'Type'),
    input('payload', 'uint64'),
    input('byteOrder', 'ByteOrder'),
  ], bytesReturn),
  inspectLengthPrefixedBytes: method([
    bytesInput('input'),
    input('offset', 'uint64'),
    input('lengthType', 'Type'),
    input('byteOrder', 'ByteOrder'),
    output('payloadOffset', 'uint64'),
    output('payloadLength', 'uint64'),
    output('nextOffset', 'uint64'),
  ], { type: 'void' }),
  readLengthPrefixedBytes: method([
    bytesInput('input'),
    input('offset', 'uint64'),
    input('lengthType', 'Type'),
    input('byteOrder', 'ByteOrder'),
  ], bytesReturn),
  writeLengthPrefixedBytes: method([
    bytesInput('input'),
    input('lengthType', 'Type'),
    input('byteOrder', 'ByteOrder'),
  ], bytesReturn),
};

let cachedContract;

class BinaryPolicyError extends Error {
  constructor(path) {
    super(`[BINARY-POLICY] ${path}`);
    this.name = 'BinaryPolicyError';
  }
}

test('Binary canonical fixture 必须通过真实 Compiler、primitive closure 与精确 policy', () => {
  const compiled = compileBinaryStrict(canonicalFixture);
  assertBinaryLocalOwnerPolicy(compiled.parsedSource);
  assertBinaryPolicy(compiled.ir, compiled.idl);
  assert.equal(compiled.resolvedSemantic.serviceName, 'Binary');
  assert.equal(compiled.parsedSource.classDeclarations.defaultAbstract.length, 1);
});

test('Binary fixture mutation 必须覆盖 DSL 诊断、local tag 与 primitive closure', () => {
  const compilerCases = [
    {
      name: 'Numeric import',
      source: `import { Type as NumericType } from '../numeric/numeric.ofsl';\n${canonicalFixture}`,
      diagnostic: /imports are forbidden in the canonical DSL source/,
    },
    {
      name: 'Numeric alias',
      source: replaceOnce(canonicalFixture, 'export const enum Type {', 'export type Type = Numeric.Type;\n\n/** @ofsl.kind enum */\nexport const enum LocalType {', 'Numeric alias'),
      diagnostic: /type alias Type must declare an object struct|unknown named type Type/,
    },
    {
      name: 'Type zero',
      source: replaceOnce(canonicalFixture, 'INT8 = 1', 'INT8 = 0', 'Type zero'),
      diagnostic: /enum Type must start at 1/,
    },
    {
      name: 'Type gap',
      source: replaceOnce(canonicalFixture, 'UINT8 = 2', 'UINT8 = 3', 'Type gap'),
      diagnostic: /enum Type must use contiguous values from 1/,
    },
    {
      name: 'ByteOrder zero',
      source: replaceOnce(canonicalFixture, 'LITTLE_ENDIAN = 1', 'LITTLE_ENDIAN = 0', 'ByteOrder zero'),
      diagnostic: /enum ByteOrder must start at 1/,
    },
    {
      name: 'ByteOrder gap',
      source: replaceOnce(canonicalFixture, 'BIG_ENDIAN = 2,', 'BIG_ENDIAN = 3,', 'ByteOrder gap'),
      diagnostic: /enum ByteOrder must use contiguous values from 1/,
    },
    {
      name: 'out 非连续尾部',
      source: replaceOnce(canonicalFixture, 'payload: uint64, nextOffset: uint64', 'payload: uint64, typeAgain: Type, nextOffset: uint64', 'out 非连续尾部'),
      diagnostic: /out parameters must form a contiguous tail/,
    },
    {
      name: 'bytes return 混 out',
      source: replaceOnce(canonicalFixture, 'abstract writeNumeric(type: Type, payload: uint64, byteOrder: ByteOrder): bytes;', '/** @ofsl.out payloadOut */\n  abstract writeNumeric(type: Type, payload: uint64, byteOrder: ByteOrder, payloadOut: uint64): bytes;', 'bytes return 混 out'),
      diagnostic: /functions with out parameters must return void/,
    },
  ];
  for (const item of compilerCases) {
    const result = compileBinaryUnchecked(item.source);
    assert.ok(result.failures.length > 0, `${item.name} 必须由 Compiler fail-fast`);
    assert.match(result.failures.join(' | '), item.diagnostic, `${item.name} 诊断必须匹配预期层`);
  }

  const tagTypo = compileBinaryStrict(replaceOnce(canonicalFixture, 'INT8 = 1', 'SIGNED8 = 1', 'Type tag typo'));
  expectPolicyFailure(() => assertBinaryPolicy(tagTypo.ir, tagTypo.idl), 'IR.types.Type', 'tag 拼写必须由 Binary local owner 拒绝');

  const canonical = compileBinaryStrict(canonicalFixture);
  expectPolicyFailure(
    () => assertPrimitiveClosure(canonical.ir, (tag) => tag === 'INT8' ? 'uint8' : primitiveTokenFromTag(tag)),
    'IR.types.Type.values.INT8.primitive',
    'tag 到 primitive token 的机械映射漂移必须被拒绝',
  );
  expectPolicyFailure(
    () => assertPrimitiveClosure(canonical.ir, primitiveTokenFromTag, (token) => token === 'float64' ? undefined : generatorPrimitiveDescriptor(token)),
    'IR.types.Type.values.FLOAT64.descriptor',
    '唯一 primitive descriptor 缺项必须被拒绝',
  );
});

test('Binary policy mutation 必须拒绝枚举闭集、五方法、权限、资源、错误与并发漂移', () => {
  const canonical = compileBinaryStrict(canonicalFixture);
  const byteOrderExtra = compileBinaryStrict(replaceOnce(
    canonicalFixture,
    'BIG_ENDIAN = 2,',
    'BIG_ENDIAN = 2,\n  NETWORK_ENDIAN = 3,',
    'ByteOrder extra',
  ));
  expectPolicyFailure(
    () => assertBinaryPolicy(byteOrderExtra.ir, byteOrderExtra.idl),
    'IR.types.ByteOrder',
    '连续 only-add enum 必须先通过 Compiler，再由 Binary closed-set policy 拒绝',
  );
  const cases = [
    {
      name: 'Type duplicate',
      mutate: (contract) => contract.types.Type.values.push({ name: 'FLOAT64_ALIAS', value: 10 }),
      path: 'IR.types.Type',
    },
    {
      name: 'ByteOrder 编号漂移',
      mutate: (contract) => { contract.types.ByteOrder.values[1].value = 3; },
      path: 'IR.types.ByteOrder',
    },
    {
      name: '方法少一项',
      mutate: (contract) => { delete contract.services.Binary.functions.readNumeric; },
      path: 'IR.services.Binary.functions',
    },
    {
      name: '方法额外一项',
      mutate: (contract) => { contract.services.Binary.functions.readInt8 = method([], { type: 'void' }); },
      path: 'IR.services.Binary.functions',
    },
    {
      name: '参数改名',
      mutate: (contract) => { contract.services.Binary.functions.readNumeric.params[1].name = 'cursor'; },
      path: 'IR.services.Binary.functions.readNumeric.params',
    },
    {
      name: '参数类型漂移',
      mutate: (contract) => { contract.services.Binary.functions.readNumeric.params[1].type = { type: 'uint32' }; },
      path: 'IR.services.Binary.functions.readNumeric.params',
    },
    {
      name: 'out 非尾部',
      mutate: (contract) => { contract.services.Binary.functions.readNumeric.params[1].direction = 'out'; },
      path: 'IR.services.Binary.functions.readNumeric.params',
    },
    {
      name: 'bytes return 混 out',
      mutate: (contract) => { contract.services.Binary.functions.writeNumeric.params.push(output('payload', 'uint64')); },
      path: 'IR.services.Binary.functions.writeNumeric.params',
    },
    {
      name: '权限',
      mutate: (contract) => { contract.services.Binary.functions.readNumeric.attributes.requires = ['binary.read']; },
      path: 'IR.services.Binary.functions.readNumeric.attributes',
    },
    {
      name: 'resource',
      mutate: (contract) => { contract.services.Binary.functions.readNumeric.params[0].type = { type: 'resource' }; },
      path: 'IR.services.Binary.functions.readNumeric.params',
    },
    {
      name: '错误码',
      mutate: (contract) => { contract.errors.values.push({ name: 'DOMAIN', value: 1 }); },
      path: 'IR.errors',
    },
    {
      name: 'thread_safe true',
      mutate: (contract) => { contract.services.Binary.functions.readNumeric.attributes.thread_safe = true; },
      path: 'IR.services.Binary.functions.readNumeric.attributes',
    },
  ];
  for (const item of cases) {
    const ir = structuredClone(canonical.ir);
    const idl = structuredClone(canonical.idl);
    item.mutate(ir);
    expectPolicyFailure(() => assertBinaryPolicy(ir, idl), item.path, `${item.name} 必须被 IR policy 拒绝`);
  }

  const irOnly = compileBinaryStrict(canonicalFixture);
  irOnly.ir.services.Binary.functions.inspectLengthPrefixedBytes.params[4].name = 'offset';
  expectPolicyFailure(() => assertBinaryPolicy(irOnly.ir, irOnly.idl), 'IR.services.Binary.functions.inspectLengthPrefixedBytes.params', 'IR-only mutation 必须不可删除');

  const idlOnly = compileBinaryStrict(canonicalFixture);
  idlOnly.idl.types.ByteOrder.values.push({ name: 'NETWORK_ENDIAN', value: 3 });
  expectPolicyFailure(() => assertBinaryPolicy(idlOnly.ir, idlOnly.idl), 'IDL.types.ByteOrder', 'IDL-only mutation 必须不可删除');

  const identityCases = [
    {
      name: 'IR-only wrong module',
      mutate: (ir) => { ir.module = 'numeric'; },
      path: 'IR.module',
    },
    {
      name: 'IDL-only wrong namespace',
      mutate: (_ir, idl) => { idl.namespace = 'ofsl.numeric'; },
      path: 'IDL.namespace',
    },
    {
      name: 'IR-only wrong service unit',
      mutate: (ir) => { ir.services.NotBinary = ir.services.Binary; delete ir.services.Binary; },
      path: 'IR.services',
    },
    {
      name: 'IR-only wrong since',
      mutate: (ir) => { ir.since = '0.3.0'; },
      path: 'IR.since',
    },
    {
      name: 'IDL-only wrong idlVersion',
      mutate: (_ir, idl) => { idl.idlVersion = '2.0.0'; },
      path: 'IDL.idlVersion',
    },
    {
      name: 'IR-only wrong provenance source',
      mutate: (ir) => { ir._provenance._source = 'ofsl/dsl/modules/numeric/numeric.ofsl.ts'; },
      path: 'IR._provenance._source',
    },
  ];
  for (const item of identityCases) {
    const ir = structuredClone(canonical.ir);
    const idl = structuredClone(canonical.idl);
    item.mutate(ir, idl);
    expectPolicyFailure(
      () => assertIdentityAndProvenance(ir, idl, canonical.source),
      item.path,
      `${item.name} 必须由共用 identity/provenance checker 拒绝`,
    );
  }
  assert.doesNotThrow(() => assertIdentityAndProvenance(canonical.ir, canonical.idl, canonical.source));
});

test('Compiler 生成的 Binary V2 IDL 必须形成精确 C ABI 与 SDK 签名', () => {
  const { rebuiltIdl: idl } = loadContract();
  assert.equal(idl.idlVersion, '2.1.0', 'Generator fixture 必须由 Compiler 发射为当前 IDL');
  assertGeneratorProjection(idl, 'generated_core_anchor');
});

test('Binary 生产 DSL、IR 与 IDL 必须同时存在并由现有 Compiler 唯一重建', () => {
  const contract = loadContract();
  assert.deepEqual(contract.ir, contract.rebuiltIr);
  assert.deepEqual(contract.idl, contract.rebuiltIdl);
});

test('Binary 生产 metadata、唯一服务、local owner 与五方法必须同源', () => {
  const { source, parsedSource, resolvedSemantic, ir, idl } = loadContract();
  assert.match(source, /@ofsl\.file\.module ofsl\.binary\b/);
  assert.match(source, /@ofsl\.file\.idlModule binary\b/);
  assert.match(source, /@ofsl\.file\.version 2\.0\.0\b/);
  assert.equal(parsedSource.classDeclarations.defaultAbstract.length, 1);
  assert.equal(parsedSource.classDeclarations.abstract.length, 1);
  assert.equal(resolvedSemantic.serviceName, 'Binary');
  assert.equal((source.match(/export default abstract class Binary\b/g) ?? []).length, 1);
  assertBinaryLocalOwnerPolicy(parsedSource);
  assertBinaryV2Policy(ir, idl);
  assertWave1Allocation('binary', [
    'binary:type:ByteOrder', 'binary:type:Type',
    ...Object.entries(idl.services.Binary.functions)
      .filter(([, fn]) => fn.action === 'move')
      .map(([name]) => `binary:method:Binary.${name}`),
  ], { root: outputRoot });
});

test('Binary 生产 IR provenance、IDL 投影与 Generator context 必须逐字段同源', () => {
  const { source, ir, idl, rebuiltIr, rebuiltIdl } = loadContract();
  assert.deepEqual(ir, rebuiltIr);
  assert.deepEqual(idl, rebuiltIdl);
  assertV2IdentityAndProvenance(ir, idl, source);
  for (const key of ['module', 'namespace', 'encoding', 'errors', 'types', 'services']) {
    assert.deepEqual(idl[key], ir[key], `${key} 必须从同一 IR 机械投影`);
  }
  assertGeneratorProjection(idl, 'generated_core_anchor');
  assertGeneratorProjection(rebuiltIdl, 'generated_core_anchor');
});

test('Binary contract-red 阶段前置条件必须禁止提前注册、C header 与 Core', () => {
  const stage = readManagedStage();
  if (stage !== 'active/binary-contract-red') {
    assert.match(
      stage,
      /^(?:active\/binary-(?:core-red|core-green|generated-delivery|conformance)|active\/version-acceptance|completed)$/,
      `Plan 0025 未知 stage 必须 fail-closed：${stage}`,
    );
    return;
  }
  const registry = JSON.parse(readFileSync(new URL('../../ofsl/registry/modules.json', import.meta.url), 'utf8'));
  assert.equal(Object.hasOwn(registry.modules, 'binary'), false);
  assert.equal(registry.sdkCompositions.ofstd.contractUnits.includes('binary'), false);
  assert.equal(existsSync(new URL('../../cpp/c_api/ofsn_binary.h', import.meta.url)), false);
  assert.equal(existsSync(new URL('../../cpp/core/binary/binary_core.h', import.meta.url)), false);
  assert.equal(existsSync(new URL('../../cpp/core/binary/binary_core.cpp', import.meta.url)), false);
});

function loadContract() {
  if (cachedContract) return cachedContract;
  const required = [
    [sourcePath, sourceUrl],
    [irPath, irUrl],
    [idlPath, idlUrl],
  ];
  const missing = required.filter(([, url]) => !existsSync(url)).map(([path]) => path);
  assert.deepEqual(missing, [], `Binary 公共契约尚未落地：${missing.join(', ')}`);

  const source = canonicalizeTextEol(readFileSync(sourceUrl, 'utf8'));
  const irText = canonicalizeTextEol(readFileSync(irUrl, 'utf8'));
  const idlText = canonicalizeTextEol(readFileSync(idlUrl, 'utf8'));
  const ir = JSON.parse(irText);
  const idl = JSON.parse(idlText);
  const compiled = compileBinaryStrict(source, 'v2');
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

function compileBinaryStrict(source, profile) {
  const result = compileBinaryUnchecked(source, profile);
  assert.deepEqual(result.failures, [], `Binary DSL 必须通过现有 Compiler：${result.failures.join(' | ')}`);
  return result;
}

function compileBinaryUnchecked(sourceText, profile) {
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

function assertBinaryPolicy(ir, idl) {
  assertIdentityAndProvenance(ir, idl);
  assertContractBinaryPolicy(ir, 'IR');
  assertContractBinaryPolicy(idl, 'IDL');
  assertPrimitiveClosure(ir);
  assertPrimitiveClosure(idl);
}

function assertBinaryV2Policy(ir, idl) {
  const expectedV2Types = ['ByteOrder', 'Type', 'VarintDecodeResult', 'VarintSignedDecodeResult'];
  const expectedV2Functions = [
    ...Object.keys(expectedFunctions),
    'adler32', 'bitsReadUnsigned', 'bitsWriteUnsigned', 'crc32',
    'deflateCompress', 'deflateDecompress', 'gzipCompress', 'gzipDecompress',
    'varintDecodeSigned', 'varintDecodeUnsigned', 'varintEncodeSigned', 'varintEncodeUnsigned',
  ].sort();
  for (const contract of [ir, idl]) {
    assert.equal(contract.module, 'binary');
    assert.equal(contract.namespace, 'ofsl.binary');
    assert.deepEqual(contract.permissionDefinitions, []);
    assert.deepEqual(Object.keys(contract.types).sort(), expectedV2Types);
    assert.deepEqual(Object.keys(contract.services.Binary.functions).sort(), expectedV2Functions);
    for (const [name, fn] of Object.entries(contract.services.Binary.functions)) {
      assert.equal(fn.action, Object.hasOwn(expectedFunctions, name) ? 'move' : 'add');
      assert.equal(fn.exposure, 'portable_api');
      assert.equal(fn.attributes.thread_safe, true);
      assert.deepEqual(fn.attributes.requires, { all: [] });
      assert.equal(fn.attributes.authorizationRoute, 'legacy_literal');
      assert.match(fn.generatedCoreAnchor, /^ofsl::binary::/u);
    }
  }
  assert.equal(ir.irVersion, '2.1');
  assert.equal(ir.since, '2.0.0');
  assert.equal(idl.idlVersion, '2.1.0');
}

function assertContractBinaryPolicy(contract, label) {
  policyDeep(contract?.errors, { values: [] }, `${label}.errors`);
  policyDeep(contract?.types?.Type, expectedEnums.Type, `${label}.types.Type`);
  policyDeep(contract?.types?.ByteOrder, expectedEnums.ByteOrder, `${label}.types.ByteOrder`);
  policyDeep(Object.keys(contract?.types ?? {}).sort(), ['ByteOrder', 'Type'], `${label}.types`);
  policyDeep(contract?.services?.Binary?.lifecycle, { create: true, destroy: true }, `${label}.services.Binary.lifecycle`);
  const functions = contract?.services?.Binary?.functions;
  policyDeep(Object.keys(functions ?? {}).sort(), Object.keys(expectedFunctions).sort(), `${label}.services.Binary.functions`);
  for (const [name, expected] of Object.entries(expectedFunctions)) {
    const actual = functions?.[name];
    policyDeep(actual?.attributes, expected.attributes, `${label}.services.Binary.functions.${name}.attributes`);
    policyDeep(actual?.errors, expected.errors, `${label}.services.Binary.functions.${name}.errors`);
    policyDeep(actual?.params, expected.params, `${label}.services.Binary.functions.${name}.params`);
    policyDeep(actual?.returns, expected.returns, `${label}.services.Binary.functions.${name}.returns`);
  }
}

function assertIdentityAndProvenance(ir, idl, source) {
  assertContractIdentity(ir, 'IR');
  assertContractIdentity(idl, 'IDL');
  policy(ir?.since === '0.2.0', 'IR.since');
  policy(idl?.idlVersion === '1.0.0', 'IDL.idlVersion');
  policy(ir?._provenance?._source === sourcePath, 'IR._provenance._source');
  const expectedHash = source === undefined
    ? /^[a-f0-9]{64}$/.test(ir?._provenance?._dslHash ?? '')
    : ir?._provenance?._dslHash === createHash('sha256').update(source).digest('hex');
  policy(expectedHash, 'IR._provenance._dslHash');
  policy(!Object.hasOwn(idl ?? {}, '_provenance'), 'IDL._provenance');
}

function assertV2IdentityAndProvenance(ir, idl, source) {
  assert.equal(ir.module, 'binary');
  assert.equal(idl.module, 'binary');
  assert.equal(ir.namespace, 'ofsl.binary');
  assert.equal(idl.namespace, 'ofsl.binary');
  assert.equal(ir.irVersion, '2.1');
  assert.equal(ir.since, '2.0.0');
  assert.equal(idl.idlVersion, '2.1.0');
  assert.deepEqual(ir._provenance, {
    _source: sourcePath,
    _dslHash: createHash('sha256').update(source).digest('hex'),
  });
  assert.equal(Object.hasOwn(idl, '_provenance'), false);
}

function assertContractIdentity(contract, label) {
  policy(contract?.module === 'binary', `${label}.module`);
  policy(contract?.namespace === 'ofsl.binary', `${label}.namespace`);
  policyDeep(Object.keys(contract?.services ?? {}), ['Binary'], `${label}.services`);
}

function assertBinaryLocalOwnerPolicy(parsedSource) {
  const imports = (parsedSource?.sourceFile?.statements ?? []).filter((statement) => statement.importClause);
  policy(imports.length === 0, 'SOURCE.imports[0]');
}

function assertPrimitiveClosure(contract, derive = primitiveTokenFromTag, resolver = generatorPrimitiveDescriptor) {
  for (const item of contract?.types?.Type?.values ?? []) {
    const token = derive(item.name);
    policy(token === primitiveTokenFromTag(item.name), `IR.types.Type.values.${item.name}.primitive`);
    const descriptor = resolver(token);
    policy(descriptor?.name === token, `IR.types.Type.values.${item.name}.descriptor`);
  }
}

function primitiveTokenFromTag(tag) {
  return String(tag).toLowerCase();
}

function assertGeneratorProjection(idl, coreBinding) {
  const failures = [];
  const context = buildEmitContext({
    idl,
    requestedModuleName: 'binary',
    sdkSurface: 'Binary',
    sdkTargetIds: targetIds,
    deliveryProfile: 'test_fixture',
    ...(coreBinding ? { coreBinding } : {}),
  }, failures);
  assert.deepEqual(failures, []);
  assert.ok(context);
  assert.equal(context.moduleName, 'binary');
  assert.equal(context.serviceName, 'Binary');
  assert.deepEqual(context.sdkTargetIds, targetIds);
  assertNamedEnumModels(context);

  const functions = Object.fromEntries(context.functions.map((fn) => [fn.name, fn]));
  const sdkFunctions = context.publicOwnerModels.flatMap((owner) => owner.functions);
  assert.deepEqual(Object.keys(functions).sort(), Object.keys(idl.services.Binary.functions).sort());
  for (const coreName of Object.keys(expectedFunctions)) {
    assert.ok(Object.hasOwn(functions, coreName), `缺少核心 Binary 方法：${coreName}`);
  }
  const expectedPrototypes = {
    readNumeric: [
      'const uint8_t* input', 'uint64_t input_len', 'uint64_t offset',
      'ofsn_binary_type_t type', 'ofsn_binary_byte_order_t byte_order',
      'uint64_t* out_payload', 'uint64_t* out_next_offset',
    ],
    writeNumeric: [
      'ofsn_binary_type_t type', 'uint64_t payload',
      'ofsn_binary_byte_order_t byte_order', 'uint8_t* out_buf', 'uint64_t out_cap', 'uint64_t* out_len',
    ],
    inspectLengthPrefixedBytes: [
      'const uint8_t* input', 'uint64_t input_len', 'uint64_t offset',
      'ofsn_binary_type_t length_type', 'ofsn_binary_byte_order_t byte_order',
      'uint64_t* out_payload_offset', 'uint64_t* out_payload_length', 'uint64_t* out_next_offset',
    ],
    readLengthPrefixedBytes: [
      'const uint8_t* input', 'uint64_t input_len', 'uint64_t offset',
      'ofsn_binary_type_t length_type', 'ofsn_binary_byte_order_t byte_order',
      'uint8_t* out_buf', 'uint64_t out_cap', 'uint64_t* out_len',
    ],
    writeLengthPrefixedBytes: [
      'const uint8_t* input', 'uint64_t input_len',
      'ofsn_binary_type_t length_type', 'ofsn_binary_byte_order_t byte_order',
      'uint8_t* out_buf', 'uint64_t out_cap', 'uint64_t* out_len',
    ],
  };
  for (const [name, expected] of Object.entries(expectedFunctions)) {
    const fn = functions[name];
    assert.deepEqual(fn.cAbi.prototypeParams, expectedPrototypes[name], `${name} C ABI 参数必须精确`);
    assert.equal(fn.cAbi.requiresAuth, false, `${name} 不得要求权限上下文`);
    assert.equal(fn.cAbi.contextParameterIndex, null, `${name} 不得生成隐式上下文参数`);
    assert.deepEqual(fn.cAbi.requires, [], `${name} 权限集合必须精确为空`);
    const sdkFunction = sdkFunctions.find((item) => item.name === name);
    assert.ok(sdkFunction, `${name} 必须进入 V2 公开 owner 投影`);
    assert.equal(sdkFunction.method, fn.publicMethod, `${name} SDK 方法名必须来自 V2 owner 投影`);
    const signature = sdkFunction.sdkSignatureModel;
    const expectedInputs = expected.params.filter((param) => param.direction !== 'out');
    assert.deepEqual(fn.cAbi.params.map((param) => ({
      name: param.name,
      type: param.logicalType.type,
      abiKind: param.abiKind,
      publicTypes: param.publicTypes,
    })), expectedInputs.map((param) => ({
      name: param.name,
      type: param.type.type,
      abiKind: param.type.type === 'bytes' ? 'bytes' : 'scalar',
      publicTypes: publicTypesFor(param.type.type),
    })), `${name} public input name/type/order 必须同源`);
    assert.deepEqual(
      fn.cAbi.explicitOutParams.map((param) => ({ name: param.name, type: param.logicalType.type })),
      expected.params.filter((param) => param.direction === 'out').map((param) => ({ name: param.name, type: param.type.type })),
      `${name} typed out 顺序必须精确`,
    );
    assert.equal(signature.tsParamList, sdkInputList(expectedInputs, 'ts'), `${name}/ts public input signature 必须精确`);
    assert.equal(signature.cppParamList, sdkInputList(expectedInputs, 'cpp_sdk'), `${name}/cpp_sdk public input signature 必须精确`);
    assert.equal(signature.tsReturnType, sdkReturnType(name, expected, 'ts'), `${name}/ts public return 必须精确`);
    assert.equal(signature.cppReturnType, sdkReturnType(name, expected, 'cpp_sdk'), `${name}/cpp_sdk public return 必须精确`);
    for (const [key, paramList] of [
      ['tsParamList', signature.tsParamList],
      ['cppParamList', signature.cppParamList],
    ]) {
      for (const outParam of fn.cAbi.explicitOutParams) {
        assert.doesNotMatch(paramList, new RegExp(`\\b${outParam.name}\\b`), `${name}/${key} 不得泄漏显式 out`);
      }
    }
    if (expected.returns.type === 'bytes') {
      assert.equal(fn.cAbi.returns.abiKind, 'bytes');
      assert.deepEqual(fn.cAbi.returns.cDecls, ['uint8_t* out_buf', 'uint64_t out_cap', 'uint64_t* out_len']);
    } else {
      assert.equal(fn.cAbi.returns.abiKind, 'void');
      assert.deepEqual(fn.cAbi.returns.cDecls, []);
    }
  }
  assert.deepEqual(Object.fromEntries(context.resultModelList.map((model) => [model.name, model])), expectedResultModels());
}

function publicTypesFor(typeName) {
  if (Object.hasOwn(expectedEnums, typeName)) {
    return Object.fromEntries(targetIds.map((target) => [target, typeName]));
  }
  const descriptor = generatorPrimitiveDescriptor(typeName);
  assert.ok(descriptor, `${typeName} 必须由唯一 primitive descriptor 解析`);
  return Object.fromEntries(targetIds.map((target) => [target, descriptor.targets[target]]));
}

function sdkInputList(params, target) {
  return params.map((param) => {
    const type = sdkInputType(param.type.type, target);
    if (target === 'cpp_sdk') return `${type} ${param.name}`;
    return `${param.name}: ${type}`;
  }).join(', ');
}

function sdkInputType(typeName, target) {
  const enumNames = {
    Type: { ts: 'BinaryType', cpp_sdk: '::openfsn::binary::BinaryType' },
    ByteOrder: { ts: 'ByteOrder', cpp_sdk: '::openfsn::binary::ByteOrder' },
  };
  if (enumNames[typeName]) return enumNames[typeName][target];
  if (typeName !== 'bytes') return publicTypesFor(typeName)[target];
  return {
    ts: 'Uint8Array',
    cpp_sdk: '::openfsn::ByteSpan',
  }[target];
}

function sdkReturnType(name, expected, target) {
  const outCount = expected.params.filter((param) => param.direction === 'out').length;
  if (outCount > 0) {
    const structName = `${name[0].toUpperCase()}${name.slice(1)}Result`;
    return target === 'cpp_sdk' ? `::openfsn::Result<${structName}>` : structName;
  }
  if (expected.returns.type === 'bytes') {
    return {
      ts: 'Uint8Array',
      cpp_sdk: '::openfsn::Result<::openfsn::Bytes>',
    }[target];
  }
  const base = publicTypesFor(expected.returns.type)[target];
  return target === 'cpp_sdk' ? `::openfsn::Result<${base}>` : base;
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
    assert.equal(model.cType, `ofsn_binary_${snakeName}_t`);
    assert.deepEqual(model.cValues, expected.values.map((value) => ({
      ...value,
      cName: `OFSN_BINARY_${toSnakeCase(name).replace(/^_/, '').toUpperCase()}_${value.name}`,
    })));
    assert.deepEqual(model.targetNames, Object.fromEntries(targetIds.map((target) => [target, name])));
  }
}

function expectedResultModels() {
  const uint64 = publicTypesFor('uint64');
  const field = (name, logicalType, publicTypes) => ({ name, logicalType: { type: logicalType }, publicTypes });
  return {
    ReadNumericResult: {
      name: 'ReadNumericResult',
      fields: [field('payload', 'uint64', uint64), field('nextOffset', 'uint64', uint64)],
    },
    InspectLengthPrefixedBytesResult: {
      name: 'InspectLengthPrefixedBytesResult',
      fields: [
        field('payloadOffset', 'uint64', uint64),
        field('payloadLength', 'uint64', uint64),
        field('nextOffset', 'uint64', uint64),
      ],
    },
  };
}

function readManagedStage() {
  const plan = canonicalizeTextEol(readFileSync(planUrl, 'utf8'));
  const section = plan.split(/^### stage \[阶段\]\s*$/m)[1]?.split(/^### /m)[0] ?? '';
  const matches = [...section.matchAll(/^((?:active\/[a-z0-9-]+)|completed)[；;]/gm)];
  assert.equal(matches.length, 1, `${planPath} 必须且只能声明一个可识别 stage`);
  return matches[0][1];
}

function policy(condition, path) {
  if (!condition) throw new BinaryPolicyError(path);
}

function policyDeep(actual, expected, path) {
  policy(isDeepStrictEqual(actual, expected), path);
}

function expectPolicyFailure(action, path, message) {
  assert.throws(action, (error) => (
    error instanceof BinaryPolicyError
    && error.name === 'BinaryPolicyError'
    && error.message === `[BINARY-POLICY] ${path}`
  ), message);
}

function replaceOnce(source, before, after, label) {
  const parts = source.split(before);
  assert.equal(parts.length, 2, `${label} mutation 必须且只能命中一次`);
  return `${parts[0]}${after}${parts[1]}`;
}
