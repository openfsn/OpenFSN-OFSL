import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';

import { buildSemanticModel } from '../../../scripts/compiler/lib/build-semantic-model.mjs';
import { canonicalizeIr } from '../../../scripts/compiler/lib/canonicalize-ir.mjs';
import { emitIdl } from '../../../scripts/compiler/lib/emit-idl.mjs';
import { emitIr } from '../../../scripts/compiler/lib/emit-ir.mjs';
import { parseSource } from '../../../scripts/compiler/lib/parse-source.mjs';
import { resolveTypes } from '../../../scripts/compiler/lib/resolve-types.mjs';
import { resolveTypeProfile, resolveUniformTypeProfileByIdlVersions } from '../../../scripts/compiler/lib/type-registry.mjs';
import { verifyIr } from '../../../scripts/compiler/lib/verify-ir.mjs';
import { buildEmitContext } from '../../../scripts/generator/lib/emit-context.mjs';
import { ACTIVE_PROFILES, repoRoot } from './inventoryModel.mjs';
import { OLD_SURFACE_EXPECTED, summarizeOldSurfaceEvidence } from './oldSurfaceNegativeModel.mjs';

const METADATA_FIELDS = ['action', 'exposure', 'publicOwner', 'publicSubject', 'publicVerb', 'cSymbol'];
const APPROVED_CURRENT_PUBLIC_RENAMES = Object.freeze({
  ofsn_executor_execute: Object.freeze({ publicSubject: 'executor', publicVerb: 'run_one', cSymbol: 'ofsn_executor_run_one' }),
  ofsn_atomic_value_get: Object.freeze({ publicSubject: 'atomic_value', publicVerb: 'load', cSymbol: 'ofsn_atomic_value_load' }),
  ofsn_atomic_value_set: Object.freeze({ publicSubject: 'atomic_value', publicVerb: 'store', cSymbol: 'ofsn_atomic_value_store' }),
  ofsn_once_execute: Object.freeze({ publicSubject: 'once', publicVerb: 'begin', cSymbol: 'ofsn_once_begin' }),
  ofsn_once_notify: Object.freeze({ publicSubject: 'once', publicVerb: 'complete', cSymbol: 'ofsn_once_complete' }),
  ofsn_once_reset: Object.freeze({ publicSubject: 'once', publicVerb: 'fail', cSymbol: 'ofsn_once_fail' }),
  ofsn_random_sequence_get: Object.freeze({ publicSubject: 'random_sequence', publicVerb: 'next', cSymbol: 'ofsn_random_sequence_next' }),
  ofsn_random_get: Object.freeze({ publicSubject: 'random_uint64', publicVerb: 'derive', cSymbol: 'ofsn_random_uint64_derive' }),
  ofsn_collections_list_rotation_move: Object.freeze({ publicSubject: 'collections_list', publicVerb: 'rotate', cSymbol: 'ofsn_collections_list_rotate' }),
  ofsn_collections_list_equality_compare: Object.freeze({ publicSubject: 'collections_list', publicVerb: 'equal', cSymbol: 'ofsn_collections_list_equal' }),
  ofsn_memory_bytes_equality_compare: Object.freeze({ publicSubject: 'memory_bytes', publicVerb: 'equal', cSymbol: 'ofsn_memory_bytes_equal' }),
  ofsn_memory_utf8_ascii_get: Object.freeze({ publicSubject: 'memory_utf8', publicVerb: 'is_ascii', cSymbol: 'ofsn_memory_utf8_is_ascii', publicOwner: 'memory.UTF8' }),
  ofsn_argon2id: Object.freeze({ publicVerb: 'derive', cSymbol: 'ofsn_argon2id_derive' }),
  ofsn_chacha20: Object.freeze({ publicVerb: 'crypt', cSymbol: 'ofsn_chacha20_crypt' }),
  ofsn_constant_time_equal_compare: Object.freeze({ publicVerb: '[]', cSymbol: 'ofsn_constant_time_equal' }),
  ofsn_ec_key_create: Object.freeze({ publicVerb: 'generate', cSymbol: 'ofsn_ec_key_generate' }),
  ofsn_ecdh: Object.freeze({ publicVerb: 'derive', cSymbol: 'ofsn_ecdh_derive' }),
  ofsn_ed25519_key_create: Object.freeze({ publicVerb: 'generate', cSymbol: 'ofsn_ed25519_key_generate' }),
  ofsn_ed25519_public_get: Object.freeze({ publicVerb: 'derive', cSymbol: 'ofsn_ed25519_public_derive' }),
  ofsn_poly1305: Object.freeze({ publicVerb: 'mac', cSymbol: 'ofsn_poly1305_mac' }),
  ofsn_rsa_key_create: Object.freeze({ publicVerb: 'generate', cSymbol: 'ofsn_rsa_key_generate' }),
  ofsn_x25519: Object.freeze({ publicVerb: 'derive', cSymbol: 'ofsn_x25519_derive' }),
  ofsn_x25519_key_create: Object.freeze({ publicVerb: 'generate', cSymbol: 'ofsn_x25519_key_generate' }),
  ofsn_file_write: Object.freeze({ publicSubject: 'file_contents', cSymbol: 'ofsn_file_contents_write' }),
  ofsn_memory_utf8_compare: Object.freeze({ publicOwner: 'memory.UTF8' }),
  ofsn_memory_utf8_decode: Object.freeze({ publicOwner: 'memory.UTF8' }),
  ofsn_memory_utf8_encode: Object.freeze({ publicOwner: 'memory.UTF8' }),
  ofsn_memory_utf8_code_point_count_get: Object.freeze({ publicOwner: 'memory.UTF8' }),
  ofsn_memory_utf8_validate: Object.freeze({ publicOwner: 'memory.UTF8' }),
});
const APPROVED_CURRENT_PUBLIC_OWNER_RENAMES = Object.freeze({
  'memory:type:Utf8': Object.freeze({ previous: 'memory.Utf8Options', current: 'memory.UTF8Options' }),
});
const APPROVED_FOUNDATION_PUBLIC_C_SYMBOL_RENAMES = Object.freeze({
  ofsn_abi_get: Object.freeze({ rowId: 'foundation:global:ofsn_abi_get_version', publicOwner: 'foundation.Version', publicSubject: 'version', publicVerb: 'get', cSymbol: 'ofsn_version_get' }),
  ofsn_abi_capability_get: Object.freeze({ rowId: 'foundation:global:ofsn_abi_get_capability_version', publicOwner: 'foundation.Capability', publicSubject: 'capability', publicVerb: 'query', cSymbol: 'ofsn_capability_query' }),
  ofsn_status_get: Object.freeze({ rowId: 'foundation:global:ofsn_status_message', publicSubject: 'status_message', publicVerb: 'get', cSymbol: 'ofsn_status_message_get' }),
});
const MODULE_REGISTRY = JSON.parse(readFileSync(resolve(repoRoot, 'ofsl/registry/modules.json'), 'utf8'));
const NATIVE_RUNTIME_FOUNDATION_GLOBALS = Object.freeze(['ofsn_alloc', 'ofsn_free']);
const ACTIVE_UNITS = Object.freeze([
  ...ACTIVE_PROFILES.ofstd,
  ...ACTIVE_PROFILES.crypto,
  ...ACTIVE_PROFILES.filesystem,
  ...ACTIVE_PROFILES.logger,
].sort());

test('Batch E 一次性冻结全部 active DSL 的 v2 public metadata 与类型投影', () => {
  const targets = targetRows();
  const targetMethods = new Map(targets.filter((row) => row.kind === 'method').map((row) => [targetKey(row), row]));
  const targetTypes = new Map(targets.filter((row) => row.kind === 'type').map((row) => [targetKey(row), row]));
  const targetGlobals = new Map(targets.filter((row) => row.kind === 'global').map((row) => [row.rowId, row]));
  const verificationContext = { cSymbols: new Map() };

  for (const unit of ACTIVE_UNITS) {
    const result = compileLiveUnit(unit, verificationContext);
    assert.deepEqual(result.failures, [], `${unit}: ${result.failures.join(' | ') || '[无]'}`);
    const service = result.ir.services[result.semantic.serviceName];

    for (const fn of result.semantic.functions) {
      const target = targetMethods.get(`${unit}:method:${targetDeclarationId(unit, result.semantic.serviceName, fn.name)}`);
      assert.ok(target, `${unit}.${fn.name} 缺少冻结 target method`);
      const approvedRename = APPROVED_CURRENT_PUBLIC_RENAMES[target.cSymbol];
      const expectedMetadata = Object.fromEntries(METADATA_FIELDS.map((field) => [
        field,
        approvedRename?.[field] ?? (field === 'publicVerb' ? canonicalPublicVerb(target[field]) : target[field]),
      ]));
      for (const field of METADATA_FIELDS) assert.equal(fn[field], expectedMetadata[field], `${target.rowId}.${field}`);
      assert.deepEqual(fn.attributes.requires, target.requires, `${target.rowId}.requires`);
      assert.equal(fn.attributes.thread_safe, target.threadSafe ?? false, `${target.rowId}.threadSafe`);
      assert.deepEqual(
        Object.fromEntries(METADATA_FIELDS.map((field) => [field, service.functions[fn.name][field]])),
        expectedMetadata,
        `${target.rowId} IR public projection`,
      );
      assert.deepEqual(service.functions[fn.name].attributes, fn.attributes, `${target.rowId} IR attributes`);
      assert.deepEqual(result.idl.services[result.semantic.serviceName].functions[fn.name].attributes, fn.attributes, `${target.rowId} IDL attributes`);
      assert.deepEqual(result.idl.services[result.semantic.serviceName].functions[fn.name].resource_result ?? null, fn.resource_result ?? null, `${target.rowId} IDL resource result`);
    }

    for (const [typeName, type] of Object.entries(result.semantic.types)) {
      const target = targetTypes.get(`${unit}:type:${typeName}`);
      if (!target) continue;
      assert.equal(type.exposure, target.exposure, `${target.rowId}.exposure`);
      assert.equal(type.action, target.action, `${target.rowId}.action`);
      const ownerRename = APPROVED_CURRENT_PUBLIC_OWNER_RENAMES[target.rowId];
      if (ownerRename) assert.equal(target.publicOwner, ownerRename.previous, `${target.rowId} 冻结 owner`);
      assert.equal(type.publicOwner, ownerRename?.current ?? target.publicOwner, `${target.rowId}.publicOwner`);
      if (target.resourceCapability !== null) assert.equal(type.resourceCapability, target.resourceCapability, `${target.rowId}.resourceCapability`);
      if (target.threadSafe !== null) assert.equal(type.threadSafe, target.threadSafe, `${target.rowId}.threadSafe`);
      if (unit === 'collections' && ['Value', 'List', 'Map', 'Set'].includes(typeName)) {
        assert.equal(type.threadSafe ?? null, null, `${target.rowId}.host-owned threadSafe`);
      }
    }

    if (unit === 'foundation') {
      for (const symbol of result.semantic.contract.globalSymbols) {
        const target = targetGlobals.get(`foundation:global:${symbol.name}`);
        assert.ok(target, `foundation.${symbol.name} 缺少冻结 target global`);
        assert.equal(symbol.v2.action, target.action, `${target.rowId}.action`);
        assert.equal(symbol.v2.exposure, target.exposure, `${target.rowId}.exposure`);
        const approvedRename = APPROVED_FOUNDATION_PUBLIC_C_SYMBOL_RENAMES[target.cSymbol];
        assert.equal(symbol.v2.publicOwner, approvedRename?.publicOwner ?? target.publicOwner, `${target.rowId}.publicOwner`);
        if (target.cSymbol !== null) {
          assert.deepEqual(
            [symbol.v2.publicSubject, symbol.v2.publicVerb, symbol.v2.cSymbol],
            [
              approvedRename?.publicSubject ?? target.publicSubject,
              approvedRename?.publicVerb ?? canonicalPublicVerb(target.publicVerb),
              approvedRename?.cSymbol ?? target.cSymbol,
            ],
            `${target.rowId} 当前 Foundation C 投影`,
          );
        }
        if (NATIVE_RUNTIME_FOUNDATION_GLOBALS.includes(symbol.name)) {
          assert.equal(symbol.v2.exposure, 'native_runtime_abi', `${symbol.name} 不得扩为 portable API`);
          assert.deepEqual(
            [symbol.v2.publicSubject, symbol.v2.publicVerb, symbol.v2.cSymbol],
            [null, null, null],
            `${symbol.name} 不得伪造 v2 public C surface`,
          );
        }
      }
    }
  }
});

test('Batch E Foundation 三个公开 C 名映射保持冻结行并验证当前 descriptor', () => {
  const targets = new Map(targetRows().map((row) => [row.rowId, row]));
  const symbols = new Map(compileLiveUnit('foundation').semantic.contract.globalSymbols.map((symbol) => [symbol.name, symbol]));

  for (const [oldSymbol, expected] of Object.entries(APPROVED_FOUNDATION_PUBLIC_C_SYMBOL_RENAMES)) {
    const target = targets.get(expected.rowId);
    const current = symbols.get(expected.rowId.slice('foundation:global:'.length));
    assert.ok(target, `缺少冻结 Foundation target：${expected.rowId}`);
    assert.equal(target.cSymbol, oldSymbol, `${expected.rowId} 历史 C 名保持原字节事实`);
    assert.ok(current, `缺少当前 Foundation descriptor：${expected.rowId}`);
    assert.equal(current.v2.publicOwner, expected.publicOwner ?? target.publicOwner, `${expected.rowId} 当前公开 owner`);
    assert.deepEqual(
      [current.v2.publicSubject, current.v2.publicVerb, current.v2.cSymbol],
      [expected.publicSubject, expected.publicVerb, expected.cSymbol],
      `${expected.rowId} 当前公开 C 名`,
    );
  }
});

test('Batch E Time、Random 与 Logger 的 breaking v2 表面一次性闭合', () => {
  const time = compileLiveUnit('time').semantic;
  const random = compileLiveUnit('deterministic_random').semantic;
  const logger = compileLiveUnit('logger').semantic;
  const byName = (model) => new Map(model.functions.map((fn) => [fn.name, fn]));

  assert.deepEqual(Object.keys(time.types).filter((name) => ['Duration', 'Instant', 'ClockInfo'].includes(name)).sort(), ['ClockInfo', 'Duration', 'Instant']);
  assert.deepEqual(byName(time).get('durationNormalize').params.map((param) => param.name), ['value']);
  assert.deepEqual(byName(time).get('durationNormalize').returns, { type: 'Duration' });
  assert.deepEqual(byName(time).get('clockGetTime').params.map((param) => param.name), ['kind']);
  assert.deepEqual(byName(time).get('clockGetTime').returns, { type: 'Instant' });

  const create = byName(random).get('engineCreate');
  assert.deepEqual(create.params.map((param) => param.name), ['seed', 'algorithm']);
  assert.equal(create.publicOwner, 'deterministic_random.RandomSequence');
  assert.equal(byName(random).get('engineGetAlgorithm').publicSubject, 'random_sequence_algorithm');
  assert.equal(byName(random).get('engineGetAlgorithm').publicVerb, 'get');
  assert.deepEqual(byName(random).get('randomGet').params.map((param) => param.name), ['seed']);
  assert.equal(byName(random).get('randomGet').publicOwner, 'deterministic_random.Random');
  assert.equal(byName(random).get('randomGet').action, 'add');
  assert.equal(byName(random).get('randomGet').cSymbol, 'ofsn_random_uint64_derive');
  const randomSource = readFileSync(resolve(repoRoot, 'ofsl/dsl/modules/deterministic_random/deterministic_random.ofsl.ts'), 'utf8');
  assert.match(randomSource, /MT19937_64_V1/);
  assert.match(randomSource, /14514284786278117030/);
  assert.match(randomSource, /不具备密码学安全性/);

  const level = logger.types.LogLevel;
  const record = logger.types.LogRecord;
  assert.deepEqual(level.values.map((value) => [value.name, value.value]), [['ERROR', 0], ['WARN', 1], ['INFO', 2], ['DEBUG', 3]]);
  assert.deepEqual(record.fields.map((field) => field.name), ['level', 'message', 'spanId', 'context']);
  assert.deepEqual(byName(logger).get('sessionCreate').returns, { type: 'LoggerSession' });
  assert.equal(byName(logger).get('sessionCreate').action, 'add');
  assert.deepEqual(byName(logger).get('sessionEmit').params[1].type, { type: 'LogRecord' });
});

test('Batch E Generator 只规划冻结 v2 public surface，并为 Time named JSON 保留 generated_core_anchor 边界', () => {
  const cryptoIdl = liveIdl('crypto_symmetric');
  const cryptoFailures = [];
  const crypto = buildEmitContext({
    idl: cryptoIdl,
    requestedModuleName: 'crypto_symmetric',
    sdkSurface: 'CryptoSymmetric',
    sdkTargetIds: ['ts', 'cpp_sdk'],
    deliveryProfile: 'test_fixture',
    coreBinding: MODULE_REGISTRY.modules.crypto_symmetric.coreBinding,
  }, cryptoFailures);
  assert.deepEqual(cryptoFailures, []);
  assert.equal(crypto.functions.length, 27);

  const timeFailures = [];
  const time = buildEmitContext({
    idl: liveIdl('time'),
    requestedModuleName: 'time',
    sdkSurface: 'Time',
    sdkTargetIds: ['ts', 'cpp_sdk'],
    deliveryProfile: 'test_fixture',
    coreBinding: MODULE_REGISTRY.modules.time.coreBinding,
  }, timeFailures);
  assert.deepEqual(timeFailures, []);
  const jsonInputs = time.functions.flatMap((fn) => fn.cAbi.params
    .filter((param) => param.abiKind === 'utf8_json')
    .map((param) => ({ fn, param })));
  assert.equal(jsonInputs.length > 0, true);
  for (const { fn, param } of jsonInputs) {
    assert.deepEqual(param.cDecls, [`const uint8_t* ${param.cName}`, `uint64_t ${param.cName}_len`]);
    assert.match(fn.cAbi.glueBody, new RegExp(`ofsl::time::${fn.name}\\([^\\n]*${param.cName}, ${param.cName}_len`));
    assert.doesNotMatch(fn.cAbi.glueBody, /ctx->core/, `${fn.name} 的 v2 C ABI 不得隐式注入 context`);
  }
});

test('Batch E Foundation descriptor 变异必须脱离 semantic source 并由唯一 VerifyIR 拒绝', () => {
  const result = compileLiveUnit('foundation');
  const drifts = [
    ['signature', (symbols) => { symbols[0].result.type = 'uint32'; }],
    ['status', (symbols) => { symbols.find((symbol) => symbol.name === 'ofsn_random_bytes').result.type = 'void'; }],
    ['public metadata', (symbols) => { symbols.find((symbol) => symbol.name === 'ofsn_random_bytes').v2.publicOwner = 'foundation.Random'; }],
  ];
  for (const [name, mutate] of drifts) {
    const mutated = structuredClone(result.ir);
    mutate(mutated.contract.globalSymbols);
    const failures = [];
    verifyIr(mutated, result.semantic, failures, 'v2');
    assert.equal(
      failures.includes('[VIR-004] foundation globalSymbols must match the DSL descriptor exactly'),
      true,
      `${name}: ${failures.join(' | ') || '[无]'}`,
    );
  }

  const unapproved = structuredClone(result.ir);
  unapproved.contract.globalSymbols[0].name = 'ofsn_unapproved_global';
  const unapprovedFailures = [];
  verifyIr(unapproved, result.semantic, unapprovedFailures, 'v2');
  assert.equal(
    unapprovedFailures.some((item) => item.includes('is not an accepted foundation global symbol')),
    true,
    unapprovedFailures.join(' | ') || '[无]',
  );
});

test('Batch E v2 profile 只复用唯一 Compiler 入口与 active registry 范围', () => {
  const canonicalIdlVersions = ACTIVE_UNITS.map((unit) => (
    JSON.parse(readFileSync(resolve(repoRoot, `ofsl/idl/${unit}/${unit}.json`), 'utf8')).idlVersion
  ));
  assert.equal(resolveTypeProfile().name, 'v1');
  assert.equal(resolveUniformTypeProfileByIdlVersions(canonicalIdlVersions).name, 'v2');
  assert.equal(resolveTypeProfile('v1').name, 'v1');
  assert.equal(resolveTypeProfile('v2').name, 'v2');
  assert.throws(
    () => resolveUniformTypeProfileByIdlVersions(['1.0.0', '2.0.0']),
    /canonical IDL artifacts must use one explicit type profile/,
  );
});

test('Batch E 将 20 模块、40 条旧 C/WASM context surface 精确递延至 Batch F', () => {
  const units = [
    'atomic', 'binary', 'collections', 'crypto_asymmetric', 'crypto_primitives', 'crypto_stream',
    'crypto_symmetric', 'deterministic_random', 'execution', 'filesystem_io', 'filesystem_lock',
    'filesystem_meta', 'filesystem_watch', 'logger', 'math', 'memory_buffer', 'numeric',
    'synchronization', 'text_codec', 'time',
  ];
  const expectedPaths = units.flatMap((unit) => [
    `cpp/c_api/ofsn_${unit}.h`,
    `dist/wasm/${unit}/exports.cmake`,
  ]);
  assert.equal(OLD_SURFACE_EXPECTED.length, 40);
  assert.equal(new Set(OLD_SURFACE_EXPECTED.map(({ path }) => path)).size, 40);
  assert.deepEqual(OLD_SURFACE_EXPECTED.map(({ path }) => path), expectedPaths);
  for (const entry of OLD_SURFACE_EXPECTED) assert.equal(entry.legacyTokens.length > 0, true, entry.path);
  assert.deepEqual(summarizeOldSurfaceEvidence(), {
    count: 0,
    expectedCount: expectedPaths.length,
    paths: [],
  });
});

function compileLiveUnit(unit, verificationContext) {
  const sourcePath = `ofsl/dsl/modules/${unit}/${unit}.ofsl.ts`;
  const failures = [];
  const source = readFileSync(resolve(repoRoot, sourcePath), 'utf8');
  const parsed = parseSource(source, sourcePath, failures);
  const semantic = buildSemanticModel(parsed, failures);
  const resolved = resolveTypes(semantic, failures, 'v2');
  const ir = canonicalizeIr(emitIr(resolved, 'v2'));
  verifyIr(ir, resolved, failures, 'v2', verificationContext);
  const idl = emitIdl(ir, failures, 'v2');
  return { semantic: resolved, ir, idl, failures };
}

function liveIdl(unit) {
  return JSON.parse(readFileSync(resolve(repoRoot, `ofsl/idl/${unit}/${unit}.json`), 'utf8'));
}

function targetKey(row) {
  return `${row.contractUnit}:${row.kind}:${row.declarationId}`;
}

function canonicalPublicVerb(value) {
  return Array.isArray(value) && value.length === 0 ? '[]' : value;
}

function targetDeclarationId(unit, serviceName, functionName) {
  if (unit === 'deterministic_random' && functionName === 'randomGet') return 'Random.get';
  return `${serviceName}.${functionName}`;
}

function targetRows() {
  const directory = resolve(repoRoot, 'tests/migration/v2/target-decisions');
  return readdirSync(directory)
    .filter((name) => name.endsWith('.jsonl'))
    .sort()
    .flatMap((name) => readFileSync(resolve(directory, name), 'utf8').split(/\r?\n/).filter(Boolean).map(JSON.parse))
    .filter((row) => row.status === 'decision-reviewed');
}
