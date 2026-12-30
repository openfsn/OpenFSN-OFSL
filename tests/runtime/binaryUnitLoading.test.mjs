// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave1-binary-unit-model
// binaryUnit 多契约单元单实例缓存、资产身份校验、隔离边界与安全限额导出单测。

import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import {
  OFSL_SECURITY_LIMITS,
  OfslWasmModule,
  configureOfslRuntime,
  loadOfslWasm,
} from '@openfsn/ofsl-runtime';

const tempBase = new URL('../../temp/', import.meta.url);
await mkdir(tempBase, { recursive: true });
const fixtureRoot = await mkdtemp(fileURLToPath(new URL('binary-unit-test-', tempBase)));

after(async () => {
  await rm(fixtureRoot, { recursive: true, force: true });
});

const WASM_BYTES = Uint8Array.of(0, 97, 115, 109, 1, 0, 0, 0);
const WASM_SHA256 = createHash('sha256').update(WASM_BYTES).digest('hex');

function makeIdentity(unit, overrides = {}) {
  return {
    unit,
    packageName: '@openfsn/ofsl-crypto',
    packageVersion: '2.20.0',
    inputDigest: 'b'.repeat(64),
    wasmSha256: WASM_SHA256,
    wasmBytes: WASM_BYTES.length,
    expectedCAbi: '2.0.0',
    ...overrides,
  };
}

async function createBinaryUnitFixture(dirName, binaryUnit, counterKey) {
  const dir = `${fixtureRoot}/${dirName}`;
  await mkdir(dir, { recursive: true });
  await writeFile(`${dir}/${binaryUnit}.wasm`, WASM_BYTES);
  const modulePath = `${dir}/${binaryUnit}.mjs`;
  await writeFile(modulePath, `export default (options) => {
  globalThis[${JSON.stringify(counterKey)}] = (globalThis[${JSON.stringify(counterKey)}] || 0) + 1;
  const heap = new Uint8Array(256);
  const view = new DataView(heap.buffer);
  const result = {
    HEAPU8: heap,
    wasmBinary: options.wasmBinary,
    freed: 0,
    cleaned: 0,
    ofsn_alloc: () => 16,
    ofsn_free: () => { result.freed += 1; },
    ofsn_version_get: (slot) => { view.setBigUint64(slot, (2n << 48n), true); return 0; },
    ofsn_${binaryUnit}_owner_cleanup: () => { result.cleaned += 1; return 0; },
  };
  return result;
};
`);
  return new URL(`file:///${modulePath.replace(/\\/gu, '/')}`);
}

test('同一 binaryUnit 下多契约单元并发与串行加载共享单实例并支持 OfslWasmModule 复用', async () => {
  const counterKey = '__ofslBinaryUnitNonStrictCount';
  delete globalThis[counterKey];
  const moduleUrl = await createBinaryUnitFixture('non-strict', 'ofsl_crypto', counterKey);

  const [first, second] = await Promise.all([
    loadOfslWasm('crypto_primitives', { moduleUrl, binaryUnit: 'ofsl_crypto' }),
    loadOfslWasm('crypto_symmetric', { moduleUrl, binaryUnit: 'ofsl_crypto' }),
  ]);
  const third = await loadOfslWasm('crypto_asymmetric', { moduleUrl, binaryUnit: 'ofsl_crypto' });

  assert.equal(globalThis[counterKey], 1);
  assert.equal(first, second);
  assert.equal(first, third);
  assert.equal(first.binaryUnit, 'ofsl_crypto');

  const wrapped = new OfslWasmModule('crypto_stream', first.instance, 'ofsl_crypto');
  assert.equal(wrapped, first);

  await first.teardown();
  assert.equal(first.instance.cleaned, 1);
});

test('wasmAssetIdentity 支持合法 binaryUnit 定位共享 .wasm 并拒绝未知字段与非法值', async () => {
  const counterKey = '__ofslBinaryUnitStrictCount';
  delete globalThis[counterKey];
  const moduleUrl = await createBinaryUnitFixture('strict', 'ofsl_crypto', counterKey);

  const idPrimitives = makeIdentity('crypto_primitives', { binaryUnit: 'ofsl_crypto' });
  const idSymmetric = makeIdentity('crypto_symmetric', { binaryUnit: 'ofsl_crypto' });

  const [first, second] = await Promise.all([
    loadOfslWasm('crypto_primitives', { moduleUrl, assetIdentity: idPrimitives }),
    loadOfslWasm('crypto_symmetric', { moduleUrl, assetIdentity: idSymmetric }),
  ]);
  const third = await loadOfslWasm('crypto_stream', {
    moduleUrl,
    binaryUnit: 'ofsl_crypto',
    assetIdentity: makeIdentity('crypto_stream', { binaryUnit: 'ofsl_crypto' }),
  });

  assert.equal(globalThis[counterKey], 1);
  assert.equal(first, second);
  assert.equal(first, third);
  assert.deepEqual(first.instance.wasmBinary, WASM_BYTES);
  await first.teardown();
  assert.equal(first.instance.cleaned, 1);

  const base = makeIdentity('strict_unit', { binaryUnit: 'ofsl_crypto' });
  const badIdentities = [
    { ...base, unknownField: 1 },
    { ...base, binaryUnit: '' },
    { ...base, binaryUnit: undefined },
    { ...base, binaryUnit: null },
    { ...base, binaryUnit: 123 },
    { ...base, binaryUnit: 'OfslCrypto' },
    { ...base, binaryUnit: '1ofsl_crypto' },
    { ...base, binaryUnit: 'ofsl-crypto' },
    { ...base, binaryUnit: 'a'.repeat(65) },
  ];
  for (const assetIdentity of badIdentities) {
    await assert.rejects(
      loadOfslWasm('strict_unit', { moduleUrl, assetIdentity, noCache: true }),
      (error) => error instanceof TypeError && error.stage === 'resolve' && error.code === 'OFSL_WASM_RESOLVE_FAILED',
    );
  }
});

test('负测：options.binaryUnit 与 identity.binaryUnit 冲突、strict 伪造共享与跨 binaryUnit 复用均被拒绝', async () => {
  const counterKey = '__ofslBinaryUnitNegativeCount';
  delete globalThis[counterKey];
  const moduleUrl = await createBinaryUnitFixture('negative', 'ofsl_crypto', counterKey);

  await assert.rejects(
    loadOfslWasm('crypto_primitives', {
      moduleUrl,
      binaryUnit: 'other_unit',
      assetIdentity: makeIdentity('crypto_primitives', { binaryUnit: 'ofsl_crypto' }),
    }),
    (error) => error instanceof TypeError && error.stage === 'resolve' && error.code === 'OFSL_WASM_RESOLVE_FAILED',
  );
  assert.equal(globalThis[counterKey], undefined);

  for (const badBinaryUnit of ['', null, 'BadUnit', '1abc', 'a'.repeat(65)]) {
    await assert.rejects(
      loadOfslWasm('crypto_primitives', { moduleUrl, binaryUnit: badBinaryUnit }),
      (error) => error instanceof TypeError && error.stage === 'resolve' && error.code === 'OFSL_WASM_RESOLVE_FAILED',
    );
  }

  // strict 下 identity 未声明 binaryUnit 时，不信任 options.binaryUnit 伪造跨单元共享。
  const soloUrl = await createBinaryUnitFixture('strict-solo', 'solo_a', '__ofslSoloCount');
  delete globalThis.__ofslSoloCount;
  const soloId = makeIdentity('solo_a');
  const soloWasm = await loadOfslWasm('solo_a', {
    moduleUrl: soloUrl,
    binaryUnit: 'shared_fake',
    assetIdentity: soloId,
  });
  assert.equal(soloWasm.binaryUnit, 'solo_a');
  await soloWasm.teardown();

  // 跨不同 binaryUnit 复用同一底层 WASM 实例必须被拒绝。
  const sharedInstance = {
    HEAPU8: new Uint8Array(64),
    ofsn_ofsl_crypto_owner_cleanup: () => 0,
  };
  const cryptoWasm = new OfslWasmModule('crypto_primitives', sharedInstance, 'ofsl_crypto');
  assert.throws(
    () => new OfslWasmModule('filesystem_io', sharedInstance, 'ofsl_filesystem'),
    TypeError,
  );
  await assert.rejects(
    loadOfslWasm('filesystem_io', { instance: sharedInstance, binaryUnit: 'ofsl_filesystem' }),
    TypeError,
  );
  await cryptoWasm.teardown();
  configureOfslRuntime({});
});

test('@openfsn/ofsl-runtime 导出冻结的 OFSL_SECURITY_LIMITS 且包含核心安全限额键', () => {
  assert.equal(Object.isFrozen(OFSL_SECURITY_LIMITS), true);
  assert.equal(Object.isFrozen(OFSL_SECURITY_LIMITS.managedUriMaxBytes), true);
  assert.equal(Object.isFrozen(OFSL_SECURITY_LIMITS.allocSingleMaxBytes), true);
  assert.equal(OFSL_SECURITY_LIMITS.managedUriMaxBytes.default, 4096);
  assert.equal(OFSL_SECURITY_LIMITS.managedUriMaxBytes.hardMax, 16384);
  assert.equal(OFSL_SECURITY_LIMITS.allocSingleMaxBytes.default, 268435456);
  assert.equal(OFSL_SECURITY_LIMITS.allocSingleMaxBytes.hardMax.wasm32, 268435456);
  assert.equal(OFSL_SECURITY_LIMITS.allocSingleMaxBytes.hardMax.native, 1073741824);
  assert.throws(() => {
    OFSL_SECURITY_LIMITS.managedUriMaxBytes = null;
  }, TypeError);
});
