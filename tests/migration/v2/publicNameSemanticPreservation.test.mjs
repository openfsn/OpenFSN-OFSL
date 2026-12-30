import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { canonicalizeIr } from '../../../scripts/compiler/lib/canonicalize-ir.mjs';
import { buildSemanticModel } from '../../../scripts/compiler/lib/build-semantic-model.mjs';
import { emitIdl } from '../../../scripts/compiler/lib/emit-idl.mjs';
import { emitIr } from '../../../scripts/compiler/lib/emit-ir.mjs';
import { parseSource } from '../../../scripts/compiler/lib/parse-source.mjs';
import { resolveTypes } from '../../../scripts/compiler/lib/resolve-types.mjs';
import { verifyIr } from '../../../scripts/compiler/lib/verify-ir.mjs';

const CRYPTO_UNITS = Object.freeze(['crypto_primitives', 'crypto_symmetric', 'crypto_asymmetric', 'crypto_stream']);
const FILESYSTEM_UNITS = Object.freeze(['filesystem_io', 'filesystem_meta', 'filesystem_watch', 'filesystem_lock']);
const EXPECTED_METHOD_COUNT = Object.freeze({
  crypto_primitives: 44,
  crypto_symmetric: 27,
  crypto_asymmetric: 26,
  crypto_stream: 13,
  filesystem_io: 30,
  filesystem_meta: 11,
  filesystem_watch: 5,
  filesystem_lock: 6,
});
const EXPECTED_ACTIVE_OWNER_COUNT = Object.freeze({
  crypto_primitives: 44,
  crypto_symmetric: 27,
  crypto_asymmetric: 26,
  crypto_stream: 13,
  filesystem_io: 30,
  filesystem_meta: 11,
  filesystem_watch: 5,
  filesystem_lock: 6,
});
const EXPECTED_SEMANTIC_SHA256 = Object.freeze({
  crypto_primitives: '064b042190fc434c55816e5ab89394e00a21b3b70f0eaa25a95cea174c8689b9',
  crypto_symmetric: '262b961d48c69009ef324177b75927d0ec6484d7e31b5c03484d6795d1b6c07d',
  crypto_asymmetric: '84b9f068b2d9535f7a0157b1c791fe059d7c5b12512817d9652086f2c45292b7',
  crypto_stream: '8d94b4832278adb3eea9875abeaaa1b7cfc601a73d7d683ff26fac5d9e1462b1',
  filesystem_io: 'ba4b5e8e16d2378e99821ff3cb2e021e79300919da941eb177888ac3a40323a9',
  filesystem_meta: 'e77e9566ae54963c6f514570b2c012d9daca2469ead6cc1da10a08b908496128',
  filesystem_watch: '0ee3d88a015f4051f9aee4452eb2decbceb5ce0bbfe35517c32eb8216e7cac70',
  filesystem_lock: 'd06b8c18906eed5bbead66266dc209d0084bb41be89b5a55186942fe35e6d1fb',
});
const SUBJECT_ONLY = '[]';
const EXPECTED_CRYPTO_PUBLIC_METHODS = Object.freeze({
  encrypt: Object.freeze([
    'aes128CcmEncrypt', 'aes128GcmEncrypt', 'aes128CbcEncrypt', 'aes192GcmEncrypt', 'aes192CbcEncrypt',
    'aes256GcmEncrypt', 'aes256CbcEncrypt', 'aes256CcmEncrypt', 'chacha20Poly1305Encrypt',
    'rsaOaepEncrypt', 'rsaPkcs1v15Encrypt', 'eciesEncrypt',
  ]),
  decrypt: Object.freeze([
    'aes128CcmDecrypt', 'aes128GcmDecrypt', 'aes128CbcDecrypt', 'aes192GcmDecrypt', 'aes192CbcDecrypt',
    'aes256GcmDecrypt', 'aes256CbcDecrypt', 'aes256CcmDecrypt', 'chacha20Poly1305Decrypt',
    'rsaOaepDecrypt', 'rsaPkcs1v15Decrypt', 'eciesDecrypt',
  ]),
  sign: Object.freeze(['rsaPkcs1v15Sign', 'rsaPssSign', 'ecdsaSign', 'ed25519Sign']),
  verify: Object.freeze(['rsaPkcs1v15Verify', 'rsaPssVerify', 'ecdsaVerify', 'ed25519Verify']),
  digest: Object.freeze([
    'sha256', 'sha1Legacy', 'sha224', 'sha384', 'sha512', 'md5Legacy', 'ripemd160Legacy',
    'fipsSha3224', 'fipsSha3256', 'fipsSha3384', 'fipsSha3512', 'keccak256',
  ]),
  mac: Object.freeze(['hmacSha256', 'hmacSha512', 'cmacAes128', 'cmacAes256', 'poly1305Mac']),
  derive: Object.freeze([
    'hkdfSha256', 'hkdfSha512', 'pbkdf2Sha256', 'pbkdf2Sha512', 'argon2idDerive',
    'ecdhDeriveSharedSecret', 'x25519DeriveSharedSecret',
  ]),
  derivePublic: Object.freeze(['ed25519PublicFromPrivate']),
  crypt: Object.freeze(['aes128CtrCrypt', 'aes256CtrCrypt', 'chacha20Crypt']),
  generate: Object.freeze(['rsaGenerateKeyPair', 'ecGenerateKeyPair', 'ed25519GenerateKeyPair', 'x25519GenerateKeyPair']),
  equal: Object.freeze(['constantTimeEqual']),
});
const EXPECTED_CRYPTO_NAMES = Object.freeze({
  argon2idDerive: { publicOwner: 'crypto.kdf.Argon2id', publicSubject: 'argon2id', publicVerb: 'derive', cSymbol: 'ofsn_argon2id_derive', publicMethod: 'derive' },
  ecdhDeriveSharedSecret: { publicOwner: 'crypto.asymmetric.ECDH', publicSubject: 'ecdh', publicVerb: 'derive', cSymbol: 'ofsn_ecdh_derive', publicMethod: 'derive' },
  x25519DeriveSharedSecret: { publicOwner: 'crypto.asymmetric.X25519', publicSubject: 'x25519', publicVerb: 'derive', cSymbol: 'ofsn_x25519_derive', publicMethod: 'derive' },
  ed25519PublicFromPrivate: { publicOwner: 'crypto.key.Ed25519Key', publicSubject: 'ed25519_public', publicVerb: 'derive', cSymbol: 'ofsn_ed25519_public_derive', publicMethod: 'derivePublic' },
  chacha20Crypt: { publicOwner: 'crypto.symmetric.ChaCha20', publicSubject: 'chacha20', publicVerb: 'crypt', cSymbol: 'ofsn_chacha20_crypt', publicMethod: 'crypt' },
  poly1305Mac: { publicOwner: 'crypto.mac.Poly1305', publicSubject: 'poly1305', publicVerb: 'mac', cSymbol: 'ofsn_poly1305_mac', publicMethod: 'mac' },
  ecGenerateKeyPair: { publicOwner: 'crypto.key.ECKey', publicSubject: 'ec_key', publicVerb: 'generate', cSymbol: 'ofsn_ec_key_generate', publicMethod: 'generate' },
  ed25519GenerateKeyPair: { publicOwner: 'crypto.key.Ed25519Key', publicSubject: 'ed25519_key', publicVerb: 'generate', cSymbol: 'ofsn_ed25519_key_generate', publicMethod: 'generate' },
  rsaGenerateKeyPair: { publicOwner: 'crypto.key.RSAKey', publicSubject: 'rsa_key', publicVerb: 'generate', cSymbol: 'ofsn_rsa_key_generate', publicMethod: 'generate' },
  x25519GenerateKeyPair: { publicOwner: 'crypto.key.X25519Key', publicSubject: 'x25519_key', publicVerb: 'generate', cSymbol: 'ofsn_x25519_key_generate', publicMethod: 'generate' },
  sha256: { publicOwner: 'crypto.hash.SHA256', publicSubject: 'sha256', publicVerb: SUBJECT_ONLY, cSymbol: 'ofsn_sha256', publicMethod: 'digest' },
  constantTimeEqual: { publicOwner: 'crypto.utils.ConstantTime', publicSubject: 'constant_time_equal', publicVerb: SUBJECT_ONLY, cSymbol: 'ofsn_constant_time_equal' },
});
const EXPECTED_FILESYSTEM_NAMES = Object.freeze({
  read: { publicOwner: 'filesystem.File', publicSubject: 'file', publicVerb: 'read', cSymbol: 'ofsn_file_read', publicMethod: 'read' },
  readFile: { publicOwner: 'filesystem.File', publicSubject: 'file_contents', publicVerb: 'read', cSymbol: 'ofsn_file_contents_read', publicMethod: 'readAll' },
  writeFile: { publicOwner: 'filesystem.File', publicSubject: 'file_contents', publicVerb: 'write', cSymbol: 'ofsn_file_contents_write', publicMethod: 'writeAll' },
});
const EXPECTED_OFSTD_METHOD_COUNT = Object.freeze({
  atomic: 8,
  synchronization: 38,
  deterministic_random: 10,
  collections: 20,
  memory_buffer: 22,
  text_codec: 25,
});
const EXPECTED_OFSTD_SEMANTIC_SHA256 = Object.freeze({
  atomic: '3ff6eeb2e035ad0a249603df339ab51217fa541a0e96f188464a04316d388e42',
  synchronization: '4492818fed3e599329a6d071d5839a5bbe546a9103409abc1c8a07b71cd10c71',
  deterministic_random: '38fb888d430e2929acc720207259efcf3e83cdc9bda6185160c3095ffd12bc6e',
  collections: '5a8af647b272ba3ee4087c4de2011d7e2b1d7a13cdfbcfefb0fc588d361251f0',
  memory_buffer: '90fbc04bbf2b2c135994a15fd7466c368edac0bd9f1390abbcfe73291d8d1ef5',
  text_codec: '9adf5dea22edcdf3c5a1edb97db16ff9caab14f48214100b71cec131ce1a0fb6',
});
const EXPECTED_OFSTD_NAMES = Object.freeze({
  atomic: {
    valueLoad: { action: 'move', publicOwner: 'atomic.AtomicValue', publicSubject: 'atomic_value', publicVerb: 'load', cSymbol: 'ofsn_atomic_value_load', publicMethod: 'load' },
    valueStore: { action: 'move', publicOwner: 'atomic.AtomicValue', publicSubject: 'atomic_value', publicVerb: 'store', cSymbol: 'ofsn_atomic_value_store', publicMethod: 'store' },
  },
  synchronization: {
    onceBegin: { action: 'move', publicOwner: 'synchronization.Once', publicSubject: 'once', publicVerb: 'begin', cSymbol: 'ofsn_once_begin', publicMethod: 'begin' },
    onceComplete: { action: 'move', publicOwner: 'synchronization.Once', publicSubject: 'once', publicVerb: 'complete', cSymbol: 'ofsn_once_complete', publicMethod: 'complete' },
    onceFail: { action: 'move', publicOwner: 'synchronization.Once', publicSubject: 'once', publicVerb: 'fail', cSymbol: 'ofsn_once_fail', publicMethod: 'fail' },
  },
  deterministic_random: {
    engineNextUint64: { action: 'move', publicOwner: 'deterministic_random.RandomSequence', publicSubject: 'random_sequence', publicVerb: 'next', cSymbol: 'ofsn_random_sequence_next', publicMethod: 'next' },
    randomGet: { action: 'add', publicOwner: 'deterministic_random.Random', publicSubject: 'random_uint64', publicVerb: 'derive', cSymbol: 'ofsn_random_uint64_derive', publicMethod: 'derive' },
  },
  collections: {
    listRotate: { action: 'move', publicOwner: 'collections.List', publicSubject: 'collections_list', publicVerb: 'rotate', cSymbol: 'ofsn_collections_list_rotate', publicMethod: 'rotate' },
    listEqual: { action: 'move', publicOwner: 'collections.List', publicSubject: 'collections_list', publicVerb: 'equal', cSymbol: 'ofsn_collections_list_equal', publicMethod: 'equals' },
  },
  memory_buffer: {
    bytesEqual: { action: 'move', publicOwner: 'memory_buffer.Bytes', publicSubject: 'memory_bytes', publicVerb: 'equal', cSymbol: 'ofsn_memory_bytes_equal', publicMethod: 'equals' },
  },
  text_codec: {
    utf8IsAscii: { action: 'move', publicOwner: 'text_codec.UTF8', publicSubject: 'memory_utf8', publicVerb: 'is_ascii', cSymbol: 'ofsn_memory_utf8_is_ascii', publicMethod: 'isAscii' },
  },
});

function compileLiveUnit(unit, verificationContext) {
  const sourcePath = `ofsl/dsl/modules/${unit}/${unit}.ofsl.ts`;
  const failures = [];
  const source = readFileSync(sourcePath, 'utf8');
  const parsed = parseSource(source, sourcePath, failures);
  const semantic = buildSemanticModel(parsed, failures);
  const resolved = resolveTypes(semantic, failures, 'v2');
  const ir = canonicalizeIr(emitIr(resolved, 'v2'));
  verifyIr(ir, resolved, failures, 'v2', verificationContext);
  const idl = emitIdl(ir, failures, 'v2');
  assert.deepEqual(failures, [], `${unit}: ${failures.join(' | ') || '[无]'}`);
  return { semantic: resolved, ir, idl };
}

function stableJson(value) {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  if (value && typeof value === 'object') {
    const keys = Object.keys(value).filter((key) => value[key] !== undefined).sort();
    return `{${keys.map((key) => `${JSON.stringify(key)}:${stableJson(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

function normalizedAttributes(attributes = {}) {
  const normalized = { ...attributes };
  if (Array.isArray(normalized.requires)) normalized.requires = { all: normalized.requires };
  return normalized;
}

function semanticDigest(methods) {
  const rows = methods.map((method) => ({
    name: method.name,
    params: method.params ?? [],
    returns: method.returns ?? null,
    errors: method.errors ?? [],
    holds: method.holds ?? [],
    resource_result: method.resource_result ?? null,
    attributes: normalizedAttributes(method.attributes),
  })).sort((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0));
  return createHash('sha256').update(stableJson(rows)).digest('hex');
}

function projectedFunction(unit, result, name) {
  const fn = result.semantic.functions.find((item) => item.name === name);
  assert.ok(fn, `${unit}.${name} 必须存在`);
  const irFn = result.ir.services[result.semantic.serviceName].functions[name];
  const idlFn = result.idl.services[result.semantic.serviceName].functions[name];
  return { fn, irFn, idlFn };
}

function assertFixedNames(unit, result, expected) {
  for (const [name, fields] of Object.entries(expected)) {
    const { fn, irFn, idlFn } = projectedFunction(unit, result, name);
    for (const [field, value] of Object.entries(fields)) {
      assert.equal(fn[field], value, `${unit}.${name}.${field}`);
      assert.equal(irFn[field], value, `${unit}.${name} IR ${field}`);
      assert.equal(idlFn[field], value, `${unit}.${name} IDL ${field}`);
    }
  }
}

test('crypto_* 与 filesystem_* 命名变更保持 split 单元的编译语义', () => {
  const verificationContext = { cSymbols: new Map() };
  const splitUnits = [...CRYPTO_UNITS, ...FILESYSTEM_UNITS];
  const compiled = Object.fromEntries(splitUnits.map((unit) => [unit, compileLiveUnit(unit, verificationContext)]));

  for (const unit of splitUnits) {
    const { semantic } = compiled[unit];
    assert.equal(semantic.functions.length, EXPECTED_METHOD_COUNT[unit], `${unit} 方法总数`);
    assert.equal(semanticDigest(semantic.functions), EXPECTED_SEMANTIC_SHA256[unit], `${unit} 参数、返回、错误、权限、ownership与resource签名`);
    const active = semantic.functions.filter((fn) => fn.publicOwner !== null);
    assert.equal(active.length, EXPECTED_ACTIVE_OWNER_COUNT[unit], `${unit} active owner-local API 数`);
    for (const fn of active) {
      const suffix = fn.publicVerb === SUBJECT_ONLY ? '' : `_${fn.publicVerb}`;
      const expected = `ofsn_${fn.publicSubject}${suffix}`;
      assert.equal(fn.cSymbol, expected, `${unit}.${fn.name} 的机械 C 名投影`);
      assert.equal(compiled[unit].ir.services[semantic.serviceName].functions[fn.name].cSymbol, expected);
      assert.equal(compiled[unit].idl.services[semantic.serviceName].functions[fn.name].cSymbol, expected);
    }
  }

  const findUnitForMethod = (units, methodName) => units.find((unit) =>
    compiled[unit].semantic.functions.some((fn) => fn.name === methodName));
  for (const [name, fields] of Object.entries(EXPECTED_CRYPTO_NAMES)) {
    const ownerUnit = findUnitForMethod(CRYPTO_UNITS, name);
    assert.ok(ownerUnit, `crypto.* 缺少 ${name}`);
    assertFixedNames(ownerUnit, compiled[ownerUnit], { [name]: fields });
  }
  for (const [name, fields] of Object.entries(EXPECTED_FILESYSTEM_NAMES)) {
    const ownerUnit = findUnitForMethod(FILESYSTEM_UNITS, name);
    assert.ok(ownerUnit, `filesystem.* 缺少 ${name}`);
    assertFixedNames(ownerUnit, compiled[ownerUnit], { [name]: fields });
  }

  const cryptoMethods = new Map(CRYPTO_UNITS.flatMap((unit) =>
    compiled[unit].semantic.functions.map((fn) => [fn.name, { unit, fn }])));
  let expectedPublicMethodCount = 0;
  for (const [publicMethod, sourceNames] of Object.entries(EXPECTED_CRYPTO_PUBLIC_METHODS)) {
    for (const sourceName of sourceNames) {
      expectedPublicMethodCount += 1;
      const entry = cryptoMethods.get(sourceName);
      assert.ok(entry, `Crypto.${sourceName} 必须存在`);
      const { unit, fn } = entry;
      assert.notEqual(fn.publicOwner, null, `Crypto.${sourceName} 必须是 active owner API`);
      assert.equal(fn.publicMethod, publicMethod, `Crypto.${sourceName} 的固定 owner-local 名称`);
      assert.equal(compiled[unit].ir.services[compiled[unit].semantic.serviceName].functions[sourceName].publicMethod, publicMethod);
      assert.equal(compiled[unit].idl.services[compiled[unit].semantic.serviceName].functions[sourceName].publicMethod, publicMethod);
    }
  }
  assert.equal(expectedPublicMethodCount, 65, '65 个 Crypto active owner API 都有独立固定目标名');
  assert.equal(new Set(Object.values(EXPECTED_CRYPTO_PUBLIC_METHODS).flat()).size, expectedPublicMethodCount, '固定 Crypto 名称表不得重复源方法');

  assert.deepEqual(projectedFunction('crypto_primitives', compiled.crypto_primitives, 'sha256').fn.attributes.requires, ['crypto_primitives.sha256']);
  const equal = projectedFunction('crypto_primitives', compiled.crypto_primitives, 'constantTimeEqual').fn;
  assert.equal(equal.returns.type, 'bytes');
  assert.equal(equal.returns.ownership, 'caller');
});

test('OFSTD C 符号改名保持 123 个方法语义并投影到 IDL', () => {
  const verificationContext = { cSymbols: new Map() };
  const units = Object.keys(EXPECTED_OFSTD_METHOD_COUNT);
  const compiled = Object.fromEntries(units.map((unit) => [unit, compileLiveUnit(unit, verificationContext)]));

  for (const unit of units) {
    const result = compiled[unit];
    const { semantic } = result;
    assert.equal(semantic.functions.length, EXPECTED_OFSTD_METHOD_COUNT[unit], `${unit} 方法总数`);
    assert.equal(semanticDigest(semantic.functions), EXPECTED_OFSTD_SEMANTIC_SHA256[unit], `${unit} 参数、返回、错误、ownership、权限与 resource 签名`);
    for (const [stage, methods] of Object.entries({
      semantic: semantic.functions,
      ir: Object.entries(result.ir.services[semantic.serviceName].functions).map(([name, fn]) => ({ name, ...fn })),
      idl: Object.entries(result.idl.services[semantic.serviceName].functions).map(([name, fn]) => ({ name, ...fn })),
    })) {
      assert.equal(semanticDigest(methods), EXPECTED_OFSTD_SEMANTIC_SHA256[unit], `${unit} ${stage} 签名保持`);
    }
    for (const fn of semantic.functions.filter((method) => method.publicOwner !== null)) {
      const suffix = fn.publicVerb === SUBJECT_ONLY ? '' : `_${fn.publicVerb}`;
      const expected = `ofsn_${fn.publicSubject}${suffix}`;
      assert.equal(fn.cSymbol, expected, `${unit}.${fn.name} 的机械 C 名投影`);
      assert.equal(result.ir.services[semantic.serviceName].functions[fn.name].cSymbol, expected);
      assert.equal(result.idl.services[semantic.serviceName].functions[fn.name].cSymbol, expected);
    }
    assertFixedNames(unit, result, EXPECTED_OFSTD_NAMES[unit]);
  }

  const { closedVerbs } = JSON.parse(readFileSync('ofsl/registry/v2-public-surface.json', 'utf8'));
  for (const verb of ['load', 'store', 'begin', 'complete', 'fail', 'next', 'equal', 'rotate', 'is_ascii', 'query', 'run_one']) {
    assert.ok(closedVerbs.includes(verb), `closedVerbs 必须登记 ${verb}`);
  }
});

test('Executor 的 run_one 改名保持资源参数、布尔结果和 owner-local runOne', () => {
  const result = compileLiveUnit('execution');
  assertFixedNames('execution', result, {
    executorRunOne: {
      action: 'move', publicOwner: 'execution.Executor', publicSubject: 'executor',
      publicVerb: 'run_one', cSymbol: 'ofsn_executor_run_one', publicMethod: 'runOne',
    },
  });
  const { fn, irFn, idlFn } = projectedFunction('execution', result, 'executorRunOne');
  for (const model of [fn, irFn, idlFn]) {
    assert.deepEqual(model.params, [{ name: 'executor', type: { type: 'Executor' } }]);
    assert.deepEqual(model.returns, { type: 'bool' });
    assert.deepEqual(model.errors ?? [], []);
    assert.equal(model.attributes.async, false);
    assert.deepEqual(model === fn ? model.attributes.requires : model.attributes.requires, model === fn ? [] : { all: [] });
    assert.equal(model.attributes.thread_safe, true);
    assert.equal(model.resource_result ?? null, null);
  }
});
