import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import ts from 'typescript';

import { canonicalizeIr } from '../../scripts/compiler/lib/canonicalize-ir.mjs';
import { emitIdl } from '../../scripts/compiler/lib/emit-idl.mjs';
import { emitIr } from '../../scripts/compiler/lib/emit-ir.mjs';
import { parseSource } from '../../scripts/compiler/lib/parse-source.mjs';
import { buildSemanticModel } from '../../scripts/compiler/lib/build-semantic-model.mjs';
import { resolveTypes } from '../../scripts/compiler/lib/resolve-types.mjs';
import { verifyIr } from '../../scripts/compiler/lib/verify-ir.mjs';
import { publishCompiledArtifacts } from '../../scripts/compiler/lib/publish-compiled-artifacts.mjs';
import { toRepoPath, validateJsonAgainstSchema } from '../../scripts/lib/ofsl-contract-utils.mjs';
import {
  compileCrypto,
  compileFixtureFailures,
  compileSource,
  compileSourceUnchecked,
  makeContractBody,
  makeSampleDsl,
  sourcePath,
} from './compileDslFixtures.mjs';

test('compile-dsl 产物可重建且可再次校验', () => {
  const { irText, idlText } = compileCrypto();

  assert.equal(readFileSync(new URL('../../ofsl/ir/crypto_primitives/crypto_primitives.ir.json', import.meta.url), 'utf8'), irText);
  assert.equal(readFileSync(new URL('../../ofsl/idl/crypto_primitives/crypto_primitives.json', import.meta.url), 'utf8'), idlText);
});

test('逻辑相同的 LF、CRLF 与 CR 契约源应产生相同 IR 与 IDL', () => {
  const lf = makeSampleDsl();
  const crlf = lf.replaceAll('\n', '\r\n');
  const cr = lf.replaceAll('\n', '\r');
  const expected = compileSource(lf);

  assert.deepEqual(compileSource(crlf), expected);
  assert.deepEqual(compileSource(cr), expected);
});

test('显式 v1 profile 仍可编译 synthetic contract fixture', () => {
  const source = makeSampleDsl('fixture');
  const result = compileSource(
    source,
    'ofsl/dsl/modules/fixture/fixture.ofsl.ts',
    'v1',
  );

  assert.equal(result.idl.idlVersion, '1.0.0');
  assert.equal(result.idl.module, 'fixture');
});

test('Composite 产品 DSL 不公开旧方法，synthetic V2 fixture 覆盖复合 lowering', () => {
  const compositePath = 'ofsl/dsl/modules/composite/composite.ofsl.ts';
  const productSource = readFileSync(new URL('../../ofsl/dsl/modules/composite/composite.ofsl.ts', import.meta.url), 'utf8');
  const product = compileSource(productSource, compositePath, 'v2');
  const registry = JSON.parse(readFileSync(new URL('../../ofsl/registry/modules.json', import.meta.url), 'utf8'));
  const fixturePath = 'ofsl/dsl/modules/composite_fixture/composite_fixture.ofsl.ts';
  const fixtureSource = readFileSync(new URL('./fixtures/composite-v2.synthetic.ofsl.ts', import.meta.url), 'utf8');
  const synthetic = compileSource(fixtureSource, fixturePath, 'v2');

  assert.equal(Object.hasOwn(registry.modules, 'composite_fixture'), false);
  assert.deepEqual(product.idl.types, {});
  const productFunctions = Object.values(product.idl.services.Composite.functions);
  assert.equal(productFunctions.length, 2);
  assert.equal(productFunctions.every((fn) => fn.action === 'delete' && fn.cSymbol === null), true);
  assert.deepEqual(Object.keys(synthetic.idl.services.CompositeFixture.functions).sort(), [
    'maybeProfile',
    'projectProfile',
  ]);
  assert.deepEqual(synthetic.idl.types.Profile.fields.map((field) => field.name).sort(), [
    'blob',
    'labels',
    'name',
    'note',
    'ratio',
    'scores',
    'tags',
  ]);
  assert.equal(synthetic.idl.services.CompositeFixture.functions.maybeProfile.returns.type, 'optional');
});

test('闭合 struct 标记须经单次 VerifyIR 投影到 V2.1 IDL，未标记类型保持原状', () => {
  const fixturePath = 'ofsl/dsl/modules/composite_fixture/composite_fixture.ofsl.ts';
  const original = readFileSync(new URL('./fixtures/composite-v2.synthetic.ofsl.ts', import.meta.url), 'utf8');
  const marked = original.replace('@ofsl.kind struct', '@ofsl.kind struct\n * @ofsl.reject_unknown_fields true')
    .replace('profile: Profile, tags:', 'tags:')
    .replace('maybeProfile(profile: Profile)', 'maybeProfile()');
  const baseline = compileSource(original, fixturePath, 'v2');
  const compiled = compileSourceUnchecked(marked, fixturePath, 'v2');
  assert.deepEqual(compiled.failures, []);
  const { ir, idl } = compiled;

  assert.equal(Object.hasOwn(baseline.ir.types.Profile, 'rejectUnknownFields'), false);
  assert.equal(Object.hasOwn(baseline.idl.types.Profile, 'rejectUnknownFields'), false);
  assert.equal(ir.types.Profile.rejectUnknownFields, true);
  assert.equal(idl.types.Profile.rejectUnknownFields, true);

  const invalid = structuredClone(ir);
  invalid.types.Profile.rejectUnknownFields = 'true';
  const failures = [];
  verifyIr(invalid, compiled.resolvedSemantic, failures, 'v2');
  assert.ok(failures.some((failure) => failure.includes('types.Profile.rejectUnknownFields')),
    'VerifyIR 必须拒绝非布尔的闭合 struct 标记');
});

test('database 受管普通异步保留入场时钟与闭合输入预算', () => {
  const path = 'ofsl/dsl/modules/database/database.ofsl.ts';
  const source = readFileSync(new URL('../../ofsl/dsl/modules/database/database.ofsl.ts', import.meta.url), 'utf8')
    .replaceAll('@ofsl.authorization_route legacy_literal', '@ofsl.authorization_route managed_r1');
  const result = compileSourceUnchecked(source, path, 'v2');
  assert.deepEqual(result.failures, []);
  const functions = result.idl.services.Database.functions;
  assert.equal(functions.open.attributes.capture_entry_time, true);
  assert.equal(functions.open.attributes.canonical_input_max_bytes, 1024);
  assert.equal(functions.query.attributes.authorizationRoute, 'managed_r1');
});

test('闭合 async 入参必须声明正整数 JSON 预算并经 IR 投影到 IDL', () => {
  const path = 'ofsl/dsl/modules/composite_fixture/composite_fixture.ofsl.ts';
  const original = readFileSync(new URL('./fixtures/composite-v2.synthetic.ofsl.ts', import.meta.url), 'utf8');
  const closed = original.replace('@ofsl.kind struct', '@ofsl.kind struct\n * @ofsl.reject_unknown_fields true');
  const asyncClosed = closed.replace('@ofsl.public_method projectProfile', '@ofsl.async true\n   * @ofsl.public_method projectProfile');
  // 同一闭合类型也用于另一个方法，取消该方法的入参以隔离待验证的函数合同。
  const isolated = asyncClosed.replace('abstract maybeProfile(profile: Profile): Profile | null;', 'abstract maybeProfile(): Profile | null;');
  const source = isolated.replace('@ofsl.async true', '@ofsl.async true\n   * @ofsl.canonical_input_max_bytes 1024');
  const compiled = compileSourceUnchecked(source, path, 'v2');
  assert.deepEqual(compiled.failures, []);
  assert.equal(compiled.ir.services.CompositeFixture.functions.projectProfile.attributes.canonical_input_max_bytes, 1024);
  assert.equal(compiled.idl.services.CompositeFixture.functions.projectProfile.attributes.canonical_input_max_bytes, 1024);
  assert.equal(Object.hasOwn(compiled.idl.services.CompositeFixture.functions.maybeProfile.attributes, 'canonical_input_max_bytes'), false);

  for (const invalid of [
    isolated,
    source.replace('   * @ofsl.generated_core_anchor ofsl::composite_fixture::projectProfile\n', ''),
    source.replace('@ofsl.async true', '@ofsl.async false'),
    source.replace('@ofsl.async true', '@ofsl.async false\n   * @ofsl.deferred true'),
    source.replace('canonical_input_max_bytes 1024', 'canonical_input_max_bytes 0'),
    source.replace('canonical_input_max_bytes 1024', 'canonical_input_max_bytes 1.5'),
    source.replace('canonical_input_max_bytes 1024', 'canonical_input_max_bytes 9007199254740992'),
    source.replace('canonical_input_max_bytes 1024', 'canonical_input_max_bytes 1024\n   * @ofsl.canonical_input_max_bytes 1024'),
  ]) {
    const result = compileSourceUnchecked(invalid, path, 'v2');
    assert.ok(result.failures.some((failure) => failure.includes('canonical_input_max_bytes')), result.failures.join('\n'));
  }

  for (const value of [0, -1, 1.5, '1024', Number.MAX_SAFE_INTEGER + 1]) {
    const invalid = structuredClone(compiled.ir);
    invalid.services.CompositeFixture.functions.projectProfile.attributes.canonical_input_max_bytes = value;
    const failures = [];
    verifyIr(invalid, compiled.resolvedSemantic, failures, 'v2');
    assert.ok(failures.some((failure) => failure.includes('canonical_input_max_bytes')), String(value));
  }
  for (const invalid of [
    (fn) => { delete fn.generatedCoreAnchor; },
    (fn) => { fn.asyncPublicMethod = 'projectProfileAsync'; },
  ]) {
    const ir = structuredClone(compiled.ir);
    invalid(ir.services.CompositeFixture.functions.projectProfile);
    const failures = [];
    verifyIr(ir, compiled.resolvedSemantic, failures, 'v2');
    assert.ok(failures.some((failure) => failure.includes('[VIR-023]') && failure.includes('canonical_input_max_bytes')), failures.join('\n'));
  }
});

test('入口计时仅投影到显式支持的 v2 async 方法', () => {
  const path = 'ofsl/dsl/modules/composite_fixture/composite_fixture.ofsl.ts';
  const original = readFileSync(new URL('./fixtures/composite-v2.synthetic.ofsl.ts', import.meta.url), 'utf8');
  const asyncSource = original.replace('@ofsl.public_method projectProfile', '@ofsl.async true\n   * @ofsl.public_method projectProfile');
  const source = asyncSource.replace('@ofsl.async true', '@ofsl.async true\n   * @ofsl.capture_entry_time true');
  const compiled = compileSourceUnchecked(source, path, 'v2');
  assert.deepEqual(compiled.failures, []);
  const fn = compiled.ir.services.CompositeFixture.functions.projectProfile;
  assert.equal(fn.attributes.capture_entry_time, true);
  assert.equal(compiled.idl.services.CompositeFixture.functions.projectProfile.attributes.capture_entry_time, true);
  assert.equal(Object.hasOwn(compileSource(asyncSource, path, 'v2').ir.services.CompositeFixture.functions.projectProfile.attributes, 'capture_entry_time'), false);
  for (const kind of ['ir', 'idl']) {
    const schema = JSON.parse(readFileSync(new URL(`../../ofsl/schema/${kind}.v2.1.schema.json`, import.meta.url), 'utf8'));
    assert.deepEqual(validateJsonAgainstSchema(compiled[kind], schema), []);
  }
  for (const invalid of [
    source.replace('@ofsl.async true', '@ofsl.async false'),
    source.replace('@ofsl.async true', '@ofsl.async true\n   * @ofsl.deferred true'),
    source.replace('   * @ofsl.generated_core_anchor ofsl::composite_fixture::projectProfile\n', ''),
    source.replace('capture_entry_time true', 'capture_entry_time false'),
    source.replace('capture_entry_time true', 'capture_entry_time true\n   * @ofsl.capture_entry_time true'),
  ]) {
    const result = compileSourceUnchecked(invalid, path, 'v2');
    assert.ok(result.failures.some((failure) => failure.includes('capture_entry_time')), result.failures.join('\n'));
  }
  for (const mutate of [
    (value) => { value.attributes.capture_entry_time = false; },
    (value) => { value.asyncPublicMethod = 'projectProfileAsync'; },
  ]) {
    const ir = structuredClone(compiled.ir);
    mutate(ir.services.CompositeFixture.functions.projectProfile);
    const failures = [];
    verifyIr(ir, compiled.resolvedSemantic, failures, 'v2');
    assert.ok(failures.some((failure) => failure.includes('capture_entry_time')), failures.join('\n'));
  }
  const legacy = compileSourceUnchecked(source, path, 'v1');
  assert.ok(legacy.failures.some((failure) => failure.includes('capture_entry_time')), legacy.failures.join('\n'));
});

test('Storage V2 DSL exposes a linearized resource with canonical lifecycle and missing-remove error', () => {
  const storagePath = 'ofsl/dsl/modules/storage/storage.ofsl.ts';
  const source = readFileSync(new URL('../../ofsl/dsl/modules/storage/storage.ofsl.ts', import.meta.url), 'utf8');
  const { idl } = compileSource(source, storagePath, 'v2');
  const service = idl.services.Storage;

  assert.doesNotMatch(source, /@ofsl\.ownership\s+store=/u,
    'resource 参数不声明 Compiler 不消费的 ownership 元数据');
  assert.deepEqual(
    Object.keys(service.functions).sort(),
    ['clear', 'create', 'dispose', 'exportSnapshot', 'get', 'importSnapshot', 'ownerCleanup', 'remove', 'set'],
  );
  assert.deepEqual(idl.types.StorageRef.lifecycle, { create: 'create', destroy: 'dispose', ownerCleanup: 'ownerCleanup' });
  for (const [name, verb] of Object.entries({ create: 'create', set: 'set', get: 'get', remove: 'remove', clear: 'clear' })) {
    const fn = service.functions[name];
    assert.equal(fn.cSymbol, `ofsn_storage_${verb}`);
    assert.equal(fn.publicOwner, 'storage.Storage');
    assert.deepEqual(fn.attributes.requires.all, [`storage.${name === 'create' ? 'init' : `secure_${name}`}`]);
  }
  const remove = service.functions.remove;
  assert.deepEqual(remove.errors, ['NOT_FOUND']);
  assert.equal(service.functions.dispose.cSymbol, 'ofsn_storage_destroy');
  assert.deepEqual(service.functions.dispose.attributes.requires.all, []);
  for (const name of ['set', 'get', 'remove', 'clear', 'dispose']) {
    const resourceParam = service.functions[name].params.find((param) => param.type.type === 'StorageRef');
    assert.ok(resourceParam, `${name} 必须接收 StorageRef`);
    assert.equal(Object.hasOwn(resourceParam.type, 'ownership'), false);
  }
});

test('任一编译单元失败时整批制品不得比较或写盘', () => {
  const compared = [];
  const written = [];
  const compiledUnits = [
    { artifacts: [{ path: 'ofsl/ir/valid/valid.ir.json', text: '{}\n' }] },
    { artifacts: [{ path: 'ofsl/ir/invalid/invalid.ir.json', text: '{}\n' }] },
  ];
  const failures = ['invalid enum'];

  for (const check of [false, true]) {
    publishCompiledArtifacts(compiledUnits, {
      failures,
      check,
      compareExisting: (path) => compared.push(path),
      writeText: (path) => written.push(path),
    });
  }

  assert.deepEqual(compared, []);
  assert.deepEqual(written, []);
});

test('AST 解析器应识别合法的默认 abstract service 与方法签名', () => {
  const sampleSourcePath = 'ofsl/dsl/modules/crypto_primitives/crypto_primitives.ofsl.ts';
  const source = makeSampleDsl();
  const failures = [];

  const parsedSource = parseSource(source, sampleSourcePath, failures);
  assert.deepEqual(failures, []);
  assert.equal(parsedSource.sourceFile.kind, ts.SyntaxKind.SourceFile);
  assert.equal(parsedSource.sourceFile.statements.length > 0, true);
  assert.equal(parsedSource.classDeclarations.defaultAbstract.length, 1);
  assert.equal(parsedSource.classDeclarations.abstract.length, 1);

  const semanticModel = buildSemanticModel(parsedSource, failures);
  assert.deepEqual(failures, []);
  assert.equal(semanticModel.module, 'crypto_primitives');
  assert.equal(semanticModel.serviceName, 'CryptoPrimitives');
  assert.equal(semanticModel.functions.length, 1);
  assert.equal(semanticModel.functions[0].name, 'hash');
  assert.equal(semanticModel.functions[0].returns, 'Uint8Array');
});

test('reserved Foundation ABI descriptor 必须由 DSL 确定性进入 IR 与 IDL', () => {
  const foundationSourcePath = 'ofsl/dsl/modules/foundation/foundation.ofsl.ts';
  const source = readFileSync(new URL('../../ofsl/dsl/modules/foundation/foundation.ofsl.ts', import.meta.url), 'utf8');
  const { ir, idl } = compileSource(source, foundationSourcePath, 'v2');

  assert.equal(ir.contract.kind, 'foundation');
  assert.deepEqual(ir.contract.globalSymbols.map((symbol) => symbol.name), [
    'ofsn_alloc',
    'ofsn_free',
    'ofsn_status_message',
    'ofsn_status_name',
    'ofsn_random_bytes',
    'ofsn_abi_get_version',
    'ofsn_abi_get_capability_version',
  ]);
  assert.deepEqual(idl.contract, ir.contract);
  assert.deepEqual(ir.contract.capabilities, [
    { available: true, id: 1, name: 'FOUNDATION' },
    { available: true, id: 2, name: 'MEMORY' },
    { available: true, id: 3, name: 'STATUS' },
    { available: true, id: 4, name: 'RANDOM' },
    { available: true, id: 5, name: 'TIME' },
    { available: true, id: 6, name: 'DETERMINISTIC_RANDOM' },
    { available: true, id: 7, name: 'ATOMIC' },
    { available: true, id: 8, name: 'SYNCHRONIZATION' },
    { available: true, id: 9, name: 'BLOCKING_WAIT' },
    { available: true, id: 10, name: 'EXECUTION' },
    { available: true, id: 11, name: 'HOST_CALLBACKS' },
    { available: true, id: 12, name: 'PARALLEL_THREADS' },
  ]);
  assert.equal(ir.services.Foundation.lifecycle.create, false);
  assert.equal(ir.services.Foundation.lifecycle.destroy, false);
  assert.deepEqual(ir.services.Foundation.functions, {});
});

test('Foundation IR/IDL 必须拒绝未获批全局符号及 descriptor 漂移', () => {
  const idl = JSON.parse(readFileSync(new URL('../../ofsl/idl/foundation/foundation.json', import.meta.url), 'utf8'));
  const ir = JSON.parse(readFileSync(new URL('../../ofsl/ir/foundation/foundation.ir.json', import.meta.url), 'utf8'));
  const idlSchema = JSON.parse(readFileSync(new URL('../../ofsl/schema/idl.v2.1.schema.json', import.meta.url), 'utf8'));
  const mutatedIdl = structuredClone(idl);
  mutatedIdl.contract.globalSymbols[0].name = 'ofsn_unapproved_global';

  assert.notEqual(validateJsonAgainstSchema(mutatedIdl, idlSchema).length, 0);

  const mutatedIr = structuredClone(ir);
  mutatedIr.contract.globalSymbols[0].name = 'ofsn_unapproved_global';
  const failures = [];
  verifyIr(mutatedIr, { contract: ir.contract, functions: [] }, failures, 'v2');
  assert.equal(failures.some((item) => item.includes('foundation globalSymbols must match the DSL descriptor')), true);

  const mutatedCapability = structuredClone(idl);
  mutatedCapability.contract.capabilities[0].id = 99;
  assert.notEqual(validateJsonAgainstSchema(mutatedCapability, idlSchema).length, 0);
});

test('非法: 存在两个抽象类时应 fail-fast', () => {
  const source = makeSampleDsl('crypto_primitives', ['hash', 'verify'], {
    extraClass: true,
  });
  const failures = [];

  const parsedSource = parseSource(source, sourcePath, failures);
  const semanticModel = buildSemanticModel(parsedSource, failures);

  assert.notEqual(failures.length, 0);
  assert.equal(semanticModel.module, 'crypto_primitives');
  assert.equal(
    failures.some((item) => item.includes('expected exactly one abstract class declaration')),
    true,
  );
});

test('非法: @ofsl.file.idlModule 与路径不一致时应 fail-fast', () => {
  const source = makeSampleDsl('storage');
  const failures = [];

  const parsedSource = parseSource(source, sourcePath, failures);
  parsedSource.sourcePath = sourcePath;
  buildSemanticModel(parsedSource, failures);

  assert.equal(
    failures.some((item) => item.includes('source path must be ofsl/dsl/modules/storage/storage.ofsl.ts')),
    true,
  );
});

test('非法: 非抽象方法会触发语义失败', () => {
  const source = makeSampleDsl('crypto_primitives', ['hash'], {
    includeNonAbstractMethod: true,
  });
  const failures = [];

  const parsedSource = parseSource(source, sourcePath, failures);
  buildSemanticModel(parsedSource, failures);

  assert.equal(failures.some((item) => item.includes('must be declared abstract')), true);
});

test('resolve-types 会归一 canonical primitive 类型并补齐 string/bytes ownership', () => {
  const source = `/**
 * @ofsl.file.module ofsl.crypto_primitives
 * @ofsl.file.idlModule crypto_primitives
 * @ofsl.file.version 1.0.0
 */
export default abstract class CryptoPrimitives {
  /**
   * @ofsl.requires crypto_primitives.convert
   */
  abstract convert(flag: boolean, score: float64, nonce: int64, label: string, payload: Uint8Array): string;
}
`;
  const failures = [];
  const parsedSource = parseSource(source, sourcePath, failures);
  const semanticModel = buildSemanticModel(parsedSource, failures);
  const resolvedSemantic = resolveTypes(semanticModel, failures);

  assert.deepEqual(failures, []);
  const params = resolvedSemantic.functions[0].params;
  assert.deepEqual(params.map((param) => param.type), [
    { type: 'bool' },
    { type: 'float64' },
    { type: 'int64' },
    { type: 'string', ownership: 'borrow' },
    { type: 'bytes', ownership: 'borrow' },
  ]);
  assert.deepEqual(resolvedSemantic.functions[0].returns, { type: 'string', ownership: 'caller' });
});

test('canonical fixed numeric token 会逐一归一到对应 primitive', () => {
  const source = makeContractBody(`abstract convert(
    i8: int8,
    u8: uint8,
    i16: int16,
    u16: uint16,
    i32: int32,
    u32: uint32,
    i64: int64,
    u64: uint64,
    f32: float32,
    f64: float64
  ): void;`);
  const { failures, resolvedSemantic } = compileSourceUnchecked(source);

  assert.deepEqual(failures, []);
  assert.deepEqual(
    resolvedSemantic.functions[0].params.map((param) => param.type.type),
    ['int8', 'uint8', 'int16', 'uint16', 'int32', 'uint32', 'int64', 'uint64', 'float32', 'float64'],
  );
});

for (const forbiddenType of ['number', 'bigint']) {
  test(`裸 ${forbiddenType} 必须 fail-fast，不得自动补义`, () => {
    const { failures } = compileSourceUnchecked(
      makeContractBody(`abstract convert(value: ${forbiddenType}): void;`),
    );
    assert.equal(
      failures.some((item) => item.includes(`bare ${forbiddenType} is forbidden; use a canonical fixed numeric token`)),
      true,
    );
  });
}

test('import alias 不得伪装成 canonical primitive token', () => {
  const source = makeContractBody(
    'abstract convert(value: int8): void;',
    "import type { RebrandedInteger as int8 } from './foreign-types';",
  );
  const { failures } = compileSourceUnchecked(source);

  assert.equal(
    failures.some((item) => item.includes('imports are forbidden in the canonical DSL source')),
    true,
  );
});

test('const enum 从 1 连续递增并投影为 IDL values array', () => {
  const source = makeContractBody(
    'abstract inspect(mode: RoundingMode): void;',
    `/** @ofsl.kind enum */
export const enum RoundingMode {
  TRUNCATE = 1,
  HALF_EVEN = 2,
}`,
  );
  const { failures, ir, idl } = compileSourceUnchecked(source);

  assert.deepEqual(failures, []);
  assert.deepEqual(ir.types.RoundingMode, {
    kind: 'enum',
    values: [
      { name: 'TRUNCATE', value: 1 },
      { name: 'HALF_EVEN', value: 2 },
    ],
  });
  assert.deepEqual(idl.types.RoundingMode, ir.types.RoundingMode);
});

for (const [name, declaration, expectedMessage] of [
  ['从 0 开始', 'ZERO = 0, ONE = 1', 'must start at 1'],
  ['存在跳号', 'ONE = 1, THREE = 3', 'must use contiguous values from 1'],
  ['超出 int32 正上界', 'TOO_LARGE = 2147483648', 'must not exceed 2147483647'],
  ['使用负数', 'NEGATIVE = -1', 'must use an explicit positive integer literal'],
  ['使用字符串', "TEXT = 'one'", 'must use an explicit positive integer literal'],
  ['使用计算表达式', 'COMPUTED = 1 + 0', 'must use an explicit positive integer literal'],
  ['使用成员别名', 'ONE = 1, ALIAS = ONE', 'must use an explicit positive integer literal'],
  ['缺少 initializer', 'MISSING', 'must use an explicit positive integer literal'],
]) {
  test(`非法 enum ${name}必须 fail-fast`, () => {
    const source = makeContractBody(
      'abstract inspect(mode: InvalidMode): void;',
      `/** @ofsl.kind enum */
export const enum InvalidMode {
  ${declaration}
}`,
    );
    const { failures } = compileSourceUnchecked(source);
    assert.equal(failures.some((item) => item.includes(expectedMessage)), true);
  });
}

test('仅 logger.LogLevel 可声明 enum_base 0', () => {
  const source = makeContractBody(
    'abstract inspect(mode: InvalidMode): void;',
    `/**
 * @ofsl.kind enum
 * @ofsl.enum_base 0
 */
export const enum InvalidMode {
  ZERO = 0,
  ONE = 1,
}`,
  );
  const { failures } = compileSourceUnchecked(source);
  assert.equal(failures.some((item) => item.includes('enum_base 0 is reserved for logger.LogLevel')), true);
});

test('@ofsl.out 只物化尾部 out 参数且保持未标记参数无 direction', () => {
  const source = makeContractBody(`/**
   * @ofsl.requires crypto_primitives.split
   * @ofsl.out quotient, remainder
   */
  abstract split(value: int64, quotient: int64, remainder: int64): void;`, '', { includeMethodDoc: false });
  const { failures, ir, idl } = compileSourceUnchecked(source);

  assert.deepEqual(failures, []);
  const params = ir.services.CryptoPrimitives.functions.split.params;
  assert.equal(Object.hasOwn(params[0], 'direction'), false);
  assert.deepEqual(params.slice(1).map((param) => param.direction), ['out', 'out']);
  assert.deepEqual(idl.services.CryptoPrimitives.functions.split.params, params);
});

for (const invalidCase of [
  {
    name: '引用未知参数',
    tags: '@ofsl.out missing',
    signature: 'abstract split(value: int64, result: int64): void;',
    expected: 'references unknown parameter missing',
  },
  {
    name: '同一标签重复参数',
    tags: '@ofsl.out result, result',
    signature: 'abstract split(value: int64, result: int64): void;',
    expected: 'must not repeat parameter result',
  },
  {
    name: '标签顺序与声明顺序不同',
    tags: '@ofsl.out right, left',
    signature: 'abstract split(value: int64, left: int64, right: int64): void;',
    expected: 'must follow parameter declaration order',
  },
  {
    name: 'out 不是连续尾部',
    tags: '@ofsl.out first',
    signature: 'abstract split(first: int64, second: int64): void;',
    expected: 'out parameters must form a contiguous tail',
  },
  {
    name: '出现多个标签',
    tags: '@ofsl.out left\n   * @ofsl.out right',
    signature: 'abstract split(value: int64, left: int64, right: int64): void;',
    expected: 'must declare at most one @ofsl.out tag',
  },
  {
    name: '与普通 return 混用',
    tags: '@ofsl.out result',
    signature: 'abstract split(value: int64, result: int64): int64;',
    expected: 'functions with out parameters must return void',
    preservesOutDirection: true,
  },
  {
    name: '携带 ownership',
    tags: '@ofsl.out result\n   * @ofsl.ownership result=borrow',
    signature: 'abstract split(value: int64, result: int64): void;',
    expected: 'out parameter result must not declare ownership',
  },
  {
    name: '携带 holds',
    tags: '@ofsl.out result\n   * @ofsl.holds result',
    signature: 'abstract split(value: int64, result: int64): void;',
    expected: 'out parameter result must not declare holds',
  },
  {
    name: '使用 bytes buffer',
    tags: '@ofsl.out result',
    signature: 'abstract split(value: int64, result: Uint8Array): void;',
    expected: 'out parameter result type bytes is not allowed',
  },
  {
    name: '使用复合类型',
    tags: '@ofsl.out result',
    declaration: 'export interface Parts { value: int64; }',
    signature: 'abstract split(value: int64, result: Parts): void;',
    expected: 'out parameter result type Parts is not allowed',
  },
  {
    name: '使用 resource',
    tags: '@ofsl.out result',
    declaration: `/**
 * @ofsl.kind resource
 * @ofsl.lifecycle create=open destroy=close
 */
export interface SessionHandle {}`,
    supportMethods: `/** @ofsl.requires crypto_primitives.open */
  abstract open(): SessionHandle;
  /** @ofsl.requires crypto_primitives.close */
  abstract close(handle: SessionHandle): void;`,
    signature: 'abstract split(value: int64, result: SessionHandle): void;',
    expected: 'out parameter result type SessionHandle is not allowed',
  },
]) {
  test(`非法 @ofsl.out：${invalidCase.name}`, () => {
    const method = `${invalidCase.supportMethods ? `${invalidCase.supportMethods}\n  ` : ''}/**
   * @ofsl.requires crypto_primitives.split
   * ${invalidCase.tags}
   */
  ${invalidCase.signature}`;
    const { failures, ir } = compileSourceUnchecked(
      makeContractBody(method, invalidCase.declaration ?? '', { includeMethodDoc: false }),
    );
    assert.equal(failures.some((item) => item.includes(invalidCase.expected)), true);
    const fn = ir.services.CryptoPrimitives.functions.split;
    if (invalidCase.preservesOutDirection) {
      assert.equal(fn.params.find((param) => param.name === 'result')?.direction, 'out');
    } else {
      assert.equal(fn.params.some((param) => Object.hasOwn(param, 'direction')), false);
    }
  });
}

test('resolve-types 支持受限复合类型并对 Promise fail-fast', () => {
  const source = `/**
 * @ofsl.file.module ofsl.crypto_primitives
 * @ofsl.file.idlModule crypto_primitives
 * @ofsl.file.version 1.0.0
 */
export default abstract class CryptoPrimitives {
  /**
   * @ofsl.requires crypto_primitives.unsupported
   */
  abstract unsupported(list: Uint8Array[], genericList: Array<Uint8Array>, table: Record<string, string>, promise: Promise<Uint8Array>): Promise<Uint8Array>;
}
`;
  const failures = [];
  const parsedSource = parseSource(source, sourcePath, failures);
  const semanticModel = buildSemanticModel(parsedSource, failures);
  const resolvedSemantic = resolveTypes(semanticModel, failures);

  assert.equal(failures.filter((item) => item.includes('unsupported TypeScript type')).length, 2);
  assert.deepEqual(
    resolvedSemantic.functions[0].params.map((param) => param.type),
    [
      { type: 'array', items: { type: 'bytes' } },
      { type: 'array', items: { type: 'bytes' } },
      {
        type: 'map',
        key: { type: 'string' },
        value: { type: 'string' },
      },
      { type: 'invalid' },
    ],
  );
  assert.deepEqual(resolvedSemantic.functions[0].returns, { type: 'invalid' });
});

test('ownership 与 holds 标签只驱动 VerifyIR，不泄漏为参数顶层字段', () => {
  const source = `/**
 * @ofsl.file.module ofsl.crypto_primitives
 * @ofsl.file.idlModule crypto_primitives
 * @ofsl.file.version 1.0.0
 */
export default abstract class CryptoPrimitives {
  /**
   * @ofsl.requires crypto_primitives.store
   * @ofsl.ownership payload=transfer
   * @ofsl.holds payload
   */
  abstract store(payload: Uint8Array): Uint8Array;
}
`;
  const failures = [];
  const parsedSource = parseSource(source, sourcePath, failures);
  const semanticModel = buildSemanticModel(parsedSource, failures);
  const resolvedSemantic = resolveTypes(semanticModel, failures);
  const ir = canonicalizeIr(emitIr(resolvedSemantic));

  verifyIr(ir, resolvedSemantic, failures);
  const idl = emitIdl(ir, failures);

  assert.deepEqual(failures, []);
  const param = ir.services.CryptoPrimitives.functions.store.params[0];
  assert.equal(param.type.ownership, 'transfer');
  assert.equal(Object.hasOwn(param, 'ownership'), false);
  assert.equal(JSON.stringify(idl).includes('holds'), false);
});

test('semantic/type pass 从 AST 定义来源发射 struct 与复合类型引用', () => {
  const source = `/**
 * @ofsl.file.module ofsl.crypto_primitives
 * @ofsl.file.idlModule crypto_primitives
 * @ofsl.file.version 1.0.0
 */
export interface DigestMeta {
  hex: string;
  labels: Record<string, string>;
  chunks: Uint8Array[];
  genericChunks: Array<Uint8Array>;
  note: string | null;
}

type DigestEnvelope = {
  meta: DigestMeta;
  payloads: ReadonlyArray<Uint8Array>;
};

type DigestSummary = {
  count: float64;
  meta: DigestMeta;
};

export default abstract class CryptoPrimitives {
  /**
   * @ofsl.requires crypto_primitives.summarize
   */
  abstract summarize(input: DigestEnvelope | null, labels: Record<string, DigestMeta>): DigestSummary | null;
}
`;
  const failures = [];
  const parsedSource = parseSource(source, sourcePath, failures);
  const semanticModel = buildSemanticModel(parsedSource, failures);
  const resolvedSemantic = resolveTypes(semanticModel, failures);
  const ir = canonicalizeIr(emitIr(resolvedSemantic));

  verifyIr(ir, resolvedSemantic, failures);

  assert.deepEqual(failures, []);
  assert.deepEqual(ir.types, {
    DigestEnvelope: {
      fields: [
        { name: 'meta', type: { type: 'DigestMeta' } },
        {
          name: 'payloads',
          type: {
            items: { type: 'bytes' },
            type: 'array',
          },
        },
      ],
      kind: 'struct',
    },
    DigestMeta: {
      fields: [
        { name: 'hex', type: { type: 'string' } },
        {
          name: 'labels',
          type: {
            key: { type: 'string' },
            type: 'map',
            value: { type: 'string' },
          },
        },
        {
          name: 'chunks',
          type: {
            items: { type: 'bytes' },
            type: 'array',
          },
        },
        {
          name: 'genericChunks',
          type: {
            items: { type: 'bytes' },
            type: 'array',
          },
        },
        {
          name: 'note',
          type: {
            item: { type: 'string' },
            type: 'optional',
          },
        },
      ],
      kind: 'struct',
    },
    DigestSummary: {
      fields: [
        { name: 'count', type: { type: 'float64' } },
        { name: 'meta', type: { type: 'DigestMeta' } },
      ],
      kind: 'struct',
    },
  });
  assert.deepEqual(ir.services.CryptoPrimitives.functions.summarize.params, [
    {
      name: 'input',
      type: {
        item: { type: 'DigestEnvelope' },
        type: 'optional',
      },
    },
    {
      name: 'labels',
      type: {
        key: { type: 'string' },
        type: 'map',
        value: { type: 'DigestMeta' },
      },
    },
  ]);
  assert.deepEqual(ir.services.CryptoPrimitives.functions.summarize.returns, {
    item: { type: 'DigestSummary' },
    type: 'optional',
  });
});

test('普通 data class 不得作为公开 DSL named struct', () => {
  const source = `/**
 * @ofsl.file.module ofsl.crypto_primitives
 * @ofsl.file.idlModule crypto_primitives
 * @ofsl.file.version 1.0.0
 */
class DigestSummary {
  count: number;
}

export default abstract class CryptoPrimitives {
  /**
   * @ofsl.requires crypto_primitives.describe
   */
  abstract describe(): string;
}
`;
  const failures = [];
  const parsedSource = parseSource(source, sourcePath, failures);
  const semanticModel = buildSemanticModel(parsedSource, failures);

  assert.equal(
    failures.some((item) => item.includes('普通 data class DigestSummary 不属于公开 DSL')),
    true,
  );
  assert.equal(semanticModel.types.some((typeDef) => typeDef.name === 'DigestSummary'), false);
});

test('unknown named type 在 Compiler 类型阶段 fail-fast', () => {
  const source = `/**
 * @ofsl.file.module ofsl.crypto_primitives
 * @ofsl.file.idlModule crypto_primitives
 * @ofsl.file.version 1.0.0
 */
export interface DigestMeta {
  hex: string;
}

export default abstract class CryptoPrimitives {
  /**
   * @ofsl.requires crypto_primitives.lookup
   */
  abstract lookup(meta: DigestMeta, missing: MissingInput): MissingOutput;
}
`;
  const failures = [];
  const parsedSource = parseSource(source, sourcePath, failures);
  const semanticModel = buildSemanticModel(parsedSource, failures);
  const resolvedSemantic = resolveTypes(semanticModel, failures);

  assert.equal(failures.filter((item) => item.includes('unknown named type')).length, 2);
  assert.deepEqual(resolvedSemantic.functions[0].params[1].type, { type: 'invalid' });
  assert.deepEqual(resolvedSemantic.functions[0].returns, { type: 'invalid' });
});

test('named type 只支持 struct 定义来源，optional 字段语法 fail-fast', () => {
  const source = `/**
 * @ofsl.file.module ofsl.crypto_primitives
 * @ofsl.file.idlModule crypto_primitives
 * @ofsl.file.version 1.0.0
 */
export interface DigestMeta {
  label?: string;
}

type DigestList = string[];

export default abstract class CryptoPrimitives {
  /**
   * @ofsl.requires crypto_primitives.describe
   */
  abstract describe(meta: DigestMeta): Uint8Array;
}
`;
  const failures = [];
  const parsedSource = parseSource(source, sourcePath, failures);
  const semanticModel = buildSemanticModel(parsedSource, failures);
  resolveTypes(semanticModel, failures);

  assert.equal(
    failures.some((item) => item.includes('optional property syntax is not allowed')),
    true,
  );
  assert.equal(
    failures.some((item) => item.includes('type alias DigestList must declare an object struct')),
    true,
  );
});

test('端到端 composite fixture 对一般 union、tuple、intersection、conditional 与 Promise 继续 fail-fast', () => {
  const failures = compileFixtureFailures('tests/fixtures/composite/fail-fast/unsupported-types.ofsl.ts');

  assert.equal(failures.filter((item) => item.includes('only T | null optional unions are part of the current DSL surface')).length, 1);
  assert.equal(failures.filter((item) => item.includes('tuple syntax is not part of the current DSL surface')).length, 1);
  assert.equal(failures.filter((item) => item.includes('intersection types are not part of the current DSL surface')).length, 1);
  assert.equal(failures.filter((item) => item.includes('conditional types are not part of the current DSL surface')).length, 1);
  assert.equal(failures.filter((item) => item.includes('Promise return types are not part of the current DSL surface')).length, 2);
});

test('端到端 composite fixture 对 nested resource composite 继续 fail-fast', () => {
  const failures = compileFixtureFailures('tests/fixtures/composite/fail-fast/resource-composite.ofsl.ts');

  assert.equal(
    failures.some((item) => item.includes('types.Envelope.fields[0].type.type cannot place resource SessionHandle inside composite or struct field')),
    true,
  );
  assert.equal(
    failures.some((item) => item.includes('types.Envelope.fields[1].type.items.type cannot place resource SessionHandle inside composite or struct field')),
    true,
  );
  assert.equal(
    failures.some((item) => item.includes('types.Envelope.fields[2].type.item.type cannot place resource SessionHandle inside composite or struct field')),
    true,
  );
});
