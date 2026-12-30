// @aiep ofsl-ofstd-v0-5-0-time-random-plan#feature/secure-random-reuse

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

import { buildSemanticModel } from '../../scripts/compiler/lib/build-semantic-model.mjs';
import { canonicalizeIr } from '../../scripts/compiler/lib/canonicalize-ir.mjs';
import { emitIdl } from '../../scripts/compiler/lib/emit-idl.mjs';
import { emitIr } from '../../scripts/compiler/lib/emit-ir.mjs';
import { parseSource } from '../../scripts/compiler/lib/parse-source.mjs';
import { resolveTypes } from '../../scripts/compiler/lib/resolve-types.mjs';
import { verifyIr } from '../../scripts/compiler/lib/verify-ir.mjs';
import { buildEmitContext } from '../../scripts/generator/lib/emit-context.mjs';
import { assertWave1Allocation, outputRootFromArgs } from './v2/assert-wave1-allocation.mjs';

const outputRoot = outputRootFromArgs(process.argv.slice(2));

const root = new URL('../../', import.meta.url);
const targetIds = ['ts', 'cpp_sdk'];
const unitPaths = {
  time: {
    source: 'ofsl/dsl/modules/time/time.ofsl.ts',
    ir: 'ofsl/ir/time/time.ir.json',
    idl: 'ofsl/idl/time/time.json',
    surface: 'Time',
  },
  deterministic_random: {
    source: 'ofsl/dsl/modules/deterministic_random/deterministic_random.ofsl.ts',
    ir: 'ofsl/ir/deterministic_random/deterministic_random.ir.json',
    idl: 'ofsl/idl/deterministic_random/deterministic_random.json',
    surface: 'DeterministicRandom',
  },
};

test('Time 与 DeterministicRandom 必须由 DSL 唯一重建 IR/IDL', () => {
  const verificationContext = { cSymbols: new Map() };
  for (const [moduleName, paths] of Object.entries(unitPaths)) {
    assert.deepEqual(
      [paths.source, paths.ir, paths.idl].filter((path) => !existsSync(new URL(path, root))),
      [],
      `${moduleName} 主链制品尚未实现`,
    );
    const source = readFileSync(new URL(paths.source, root), 'utf8').replaceAll('\r\n', '\n');
    const failures = [];
    const parsed = parseSource(source, paths.source, failures);
    const semantic = resolveTypes(buildSemanticModel(parsed, failures), failures, 'v2');
    const ir = canonicalizeIr(emitIr({
      ...semantic,
      _provenance: { _source: paths.source, _dslHash: createHash('sha256').update(source).digest('hex') },
    }, 'v2'));
    verifyIr(ir, semantic, failures, 'v2', verificationContext);
    const idl = emitIdl(ir, failures, 'v2');
    assert.deepEqual(failures, []);
    assertCanonicalJsonRebuild(paths.ir, ir);
    assertCanonicalJsonRebuild(paths.idl, idl);
  }
});

test('Time 字段、公开方法与 JSON C ABI 边界必须精确冻结', () => {
  const idl = loadJson(unitPaths.time.idl);
  assert.deepEqual(idl.types.ClockKind.values, [
    { name: 'WALL', value: 1 }, { name: 'MONOTONIC', value: 2 },
  ]);
  assert.deepEqual(idl.types.TimeUnit.values, [
    { name: 'SECOND', value: 1 }, { name: 'MILLISECOND', value: 2 },
    { name: 'MICROSECOND', value: 3 }, { name: 'NANOSECOND', value: 4 },
  ]);
  assert.deepEqual(idl.types.TimeRounding.values, [
    { name: 'TOWARD_ZERO', value: 1 }, { name: 'FLOOR', value: 2 },
    { name: 'CEILING', value: 3 }, { name: 'EXACT', value: 4 },
  ]);
  const functions = idl.services.Time.functions;
  assert.deepEqual(Object.keys(functions), [
    'durationNormalize', 'durationCompare', 'durationAdd', 'durationSubtract', 'durationConvert',
    'instantCompare', 'instantAddDuration', 'instantSubtractDuration', 'instantDifference',
    'clockGetTime', 'clockGetInfo',
  ]);
  for (const fn of Object.values(functions)) {
    assert.equal(fn.attributes.thread_safe, true);
  }
  const context = emitContext('time', idl);
  assert.equal(context.coreBinding, 'generated_core_anchor');
  const prototypes = Object.fromEntries(context.functions.map((fn) => [fn.name, fn.cAbi.prototypeParams]));
  assert.deepEqual(prototypes.clockGetTime, [
    'ofsn_time_clock_kind_t kind', 'uint8_t* out_buf', 'uint64_t out_cap', 'uint64_t* out_len',
  ]);
  assert.deepEqual(prototypes.clockGetInfo, [
    'ofsn_time_clock_kind_t kind', 'uint8_t* out_buf', 'uint64_t out_cap', 'uint64_t* out_len',
  ]);
  const generatedBodies = context.functions.map((fn) => fn.cAbi.glueBody).join('\n');
  assert.match(generatedBodies, /ofsn_duration_normalize/);
  assert.match(generatedBodies, /ofsl::time::durationNormalize\(value, value_len, out_buf, out_cap, out_len\)/);
  assert.doesNotMatch(generatedBodies, /OFSN_ERR_NOT_IMPLEMENTED|ctx->core|ofsn_time_t\* ctx|ofstd_/);
  assertWave1Allocation('time', [
    'time:type:ClockKind', 'time:type:TimeRounding', 'time:type:TimeUnit',
    ...Object.keys(functions).map((name) => `time:method:Time.${name}`),
  ], { root: outputRoot });
});

test('RandomSequence 公开唯一 owner，Engine 仅保留物理 resource identity', () => {
  const idl = loadJson(unitPaths.deterministic_random.idl);
  assert.deepEqual(idl.types.DeterministicRandomAlgorithm.values, [
    { name: 'MT19937_64_V1', value: 1 },
  ]);
  assert.equal(idl.types.Engine.kind, 'resource');
  assert.equal(idl.types.Engine.publicOwner, 'deterministic_random.RandomSequence');
  assert.equal(idl.types.Engine.resourceCapability, 'linearized');
  assert.deepEqual(idl.types.Engine.lifecycle, { create: 'engineCreate', destroy: 'engineDestroy' });
  const functions = idl.services.DeterministicRandom.functions;
  assert.deepEqual(Object.keys(functions), [
    'engineCreate', 'engineDestroy', 'engineFillBytes', 'engineNextUint64', 'engineGetAlgorithm', 'randomGet',
  ]);
  assert.deepEqual(functions.engineCreate.resource_result, { relation: 'independent', dependencies: [] });
  assert.equal(functions.randomGet.attributes.thread_safe, true);
  for (const [name, fn] of Object.entries(functions)) {
    if (name !== 'randomGet') assert.equal(fn.attributes.thread_safe, false);
  }
  assert.deepEqual(
    Object.fromEntries(Object.entries(functions).map(([name, fn]) => [name, fn.cSymbol])),
    {
      engineCreate: 'ofsn_random_sequence_create', engineDestroy: 'ofsn_random_sequence_destroy',
      engineFillBytes: 'ofsn_random_sequence_fill', engineNextUint64: 'ofsn_random_sequence_next',
      engineGetAlgorithm: 'ofsn_random_sequence_algorithm_get', randomGet: 'ofsn_random_uint64_derive',
    },
  );
  const context = emitContext('deterministic_random', idl);
  assert.equal(context.coreBinding, 'generated_core_anchor');
  assert.equal(context.resourceModels.length, 1);
  assert.equal(context.resourceModels[0].name, 'Engine');
  const generated = context.functions.map((fn) => fn.cAbi.glueBody).join('\n');
  assert.match(generated, /ofsn_random_sequence_create/);
  assert.match(generated, /ofsl::deterministic_random::randomGet\(seed, out_value\)/);
  assert.doesNotMatch(generated, /resource_(?:table|map)|ofstd_|random_device|ofsn_random_bytes/);
});

test('Foundation capability、模块 registry 与 OFSTD composition 必须 add-only', () => {
  const foundation = loadJson('ofsl/idl/foundation/foundation.json');
  assert.deepEqual(foundation.contract.capabilities, [
    { name: 'FOUNDATION', id: 1, available: true },
    { name: 'MEMORY', id: 2, available: true },
    { name: 'STATUS', id: 3, available: true },
    { name: 'RANDOM', id: 4, available: true },
    { name: 'TIME', id: 5, available: true },
    { name: 'DETERMINISTIC_RANDOM', id: 6, available: true },
    { name: 'ATOMIC', id: 7, available: true },
    { name: 'SYNCHRONIZATION', id: 8, available: true },
    { name: 'BLOCKING_WAIT', id: 9, available: true },
    { name: 'EXECUTION', id: 10, available: true },
    { name: 'HOST_CALLBACKS', id: 11, available: true },
    { name: 'PARALLEL_THREADS', id: 12, available: true },
  ]);
  const randomGlobal = foundation.contract.globalSymbols.find((symbol) => symbol.name === 'ofsn_random_bytes');
  assert.ok(randomGlobal);
  assert.equal(randomGlobal.v2.publicOwner, 'foundation.SecureRandom');
  assert.equal(randomGlobal.v2.cSymbol, 'ofsn_random_fill');
  assert.equal(randomGlobal.v2.publicMethod, 'fill');

  const registry = loadJson('ofsl/registry/modules.json');
  for (const [name, binding] of [['time', 'generated_core_anchor'], ['deterministic_random', 'generated_core_anchor']]) {
    assert.ok(registry.modules[name]);
    assert.deepEqual(registry.modules[name].sdkTargets, targetIds);
    assert.equal(registry.modules[name].coreBinding ?? 'method_value', binding);
  }
  const expectedOfstdUnits = [
    'foundation', 'numeric', 'math', 'binary', 'memory_buffer', 'text_codec', 'collections',
    'time', 'deterministic_random', 'atomic', 'synchronization', 'execution', 'debug',
  ];
  const ofstdUnits = registry.sdkCompositions.ofstd.contractUnits;
  assert.deepEqual(ofstdUnits, expectedOfstdUnits);
  assert.equal(new Set(ofstdUnits).size, expectedOfstdUnits.length);
  assert.deepEqual(registry.sdkCompositions.ofstd.sdkTargets, targetIds);

  const abi = readFileSync(new URL('cpp/runtime/ofsn_abi.h', root), 'utf8');
  assert.match(abi, /#define OFSN_CAPABILITY_TIME UINT32_C\(5\)/);
  assert.match(abi, /#define OFSN_CAPABILITY_DETERMINISTIC_RANDOM UINT32_C\(6\)/);
  assert.doesNotMatch(abi, /OFSN_CAPABILITY_(?:WALL|MONOTONIC|SECURE_RANDOM)/);
});

test('Time Native 向量驱动保持 v2 JSON 载体与签名 Duration/Instant Core 边界', () => {
  const vectors = loadJson('tests/modules/ofstd/vectors/time.json');
  assert.deepEqual(vectors.find((vector) => vector.id === 'duration-normalize-negative-nanosecond'), {
    id: 'duration-normalize-negative-nanosecond',
    method: 'durationNormalize',
    input: { args: { value: { seconds: { $ofslI64: '1' }, nanoseconds: -1 } } },
    expect: { value: { seconds: { $ofslI64: '0' }, nanoseconds: 999999999 } },
    tags: ['duration', 'normalization'],
  });
  const driver = readFileSync(new URL('tests/time/native/cpp_main.cpp', root), 'utf8');
  assert.match(driver, /#include "(?:\.\.\/)+cpp\/core\/time\/time_core\.h"/);
  assert.match(driver, /std::int32_t durationNanoseconds\(const jl::JsonValue& duration\)/);
  assert.match(driver, /jl::asI32\(jl::requireField\(duration, "nanoseconds"\)\)/);
  assert.match(driver, /ofsl::time::durationNormalize\(\s*&core, durationSeconds\(value\), durationNanoseconds\(value\)/);
  assert.match(driver, /ofsl::time::durationCompare\(\s*&core, durationSeconds\(left\), durationNanoseconds\(left\)/);
  assert.match(driver, /ofsl::time::durationAdd\(\s*&core, durationSeconds\(left\), durationNanoseconds\(left\)/);
  assert.match(driver, /ofsl::time::instantCompare\(\s*&core,/);
  assert.doesNotMatch(driver, /\bofsn_time_/);
});

function emitContext(moduleName, idl) {
  const failures = [];
  const registry = loadJson('ofsl/registry/modules.json');
  const context = buildEmitContext({
    idl,
    requestedModuleName: moduleName,
    sdkSurface: unitPaths[moduleName].surface,
    sdkTargetIds: targetIds,
    deliveryProfile: 'test_fixture',
    coreBinding: registry.modules[moduleName].coreBinding,
  }, failures);
  assert.deepEqual(failures, []);
  return context;
}

function loadJson(path) {
  assert.ok(existsSync(new URL(path, root)), `${path} 尚未实现`);
  return JSON.parse(readFileSync(new URL(path, root), 'utf8'));
}

function assertCanonicalJsonRebuild(path, rebuilt) {
  const materialized = loadJson(path);
  assert.deepEqual(materialized, rebuilt);
  assert.equal(canonicalJsonDigest(materialized), canonicalJsonDigest(rebuilt));
}

function canonicalJsonDigest(value) {
  return createHash('sha256').update(`${JSON.stringify(sortJsonKeys(value))}\n`).digest('hex');
}

function sortJsonKeys(value) {
  if (Array.isArray(value)) return value.map(sortJsonKeys);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value).sort().map((key) => [key, sortJsonKeys(value[key])]),
    );
  }
  return value;
}
