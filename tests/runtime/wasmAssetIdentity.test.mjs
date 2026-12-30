import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdir, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { configureOfslRuntime, loadOfslWasm, OfslWasmModule } from '@openfsn/ofsl-runtime';

const root = new URL('../../temp/p48-assets-20261021/runtime/identity/', import.meta.url);
await mkdir(root, { recursive: true });
const bytes = Uint8Array.of(0, 97, 115, 109, 1, 0, 0, 0);
function identity(unit, changes = {}) {
  return { unit, packageName: '@openfsn/ofsl-test', packageVersion: '2.0.0', inputDigest: 'a'.repeat(64),
    wasmSha256: createHash('sha256').update(bytes).digest('hex'), wasmBytes: bytes.length, expectedCAbi: '65535.65535.4294967295', ...changes };
}
async function fixture(unit, body = '', abi = '18446744073709551615n', strictOnly = true) {
  const dir = new URL(`${unit}/`, root);
  await mkdir(dir, { recursive: true });
  await writeFile(new URL(`${unit}.wasm`, dir), bytes);
  const moduleUrl = new URL(`${unit}.mjs`, dir);
  await writeFile(moduleUrl, `export default (options) => {
    if (${strictOnly} && !options.wasmBinary) throw new Error('必须由 Runtime 传递已校验字节');
    const heap = new Uint8Array(256); const view = new DataView(heap.buffer);
    const result = { HEAPU8: heap, bytes: options.wasmBinary, freed: 0, cleaned: 0,
      ofsn_alloc: () => 16, ofsn_free: () => { result.freed++; },
      ofsn_version_get: (slot) => { view.setBigUint64(slot, ${abi}, true); return 0; },
      ofsn_${unit}_owner_cleanup: () => { result.cleaned++; return 0; } };
    ${body}
    return result;
  };\n`);
  return { moduleUrl, assetIdentity: identity(unit) };
}

test('strict 同字节加载、完整 uint64 ABI、配置继承、缓存及 teardown', async () => {
  const options = await fixture('strict_valid');
  configureOfslRuntime({ assetIdentities: { strict_valid: options.assetIdentity } });
  const wasm = await loadOfslWasm('strict_valid', { moduleUrl: options.moduleUrl });
  assert.deepEqual(wasm.instance.bytes, bytes);
  assert.equal(wasm.instance.freed, 1);
  assert.equal(await loadOfslWasm('strict_valid', options), wasm);
  await wasm.teardown();
  const replacement = await loadOfslWasm('strict_valid', options);
  assert.notEqual(replacement, wasm);
  assert.equal(wasm.instance.cleaned, 1);
  await replacement.teardown();
});

test('identity 格式、未知字段、unit 和 noCache 均不能绕过校验', async () => {
  const base = identity('strict_schema');
  const bad = [null, {}, { ...base, extra: true }, { ...base, unit: 'wrong' },
    { ...base, packageName: 'unscoped' }, { ...base, packageVersion: '01.2.3' },
    { ...base, inputDigest: 'A'.repeat(64) }, { ...base, wasmSha256: `sha256:${base.wasmSha256}` },
    { ...base, wasmBytes: Number.MAX_SAFE_INTEGER + 1 }, { ...base, wasmBytes: -1 },
    ...['01.0.0', '65536.0.0', '1.65536.0', '1.0.4294967296', '1.0.0-pre'].map((expectedCAbi) => ({ ...base, expectedCAbi }))];
  for (const key of Object.keys(base)) {
    const missing = { ...base }; delete missing[key]; bad.push(missing, { ...base, [key]: true });
  }
  for (const assetIdentity of bad) {
    let calls = 0;
    await assert.rejects(loadOfslWasm('strict_schema', { assetIdentity, noCache: true,
      moduleFactory: () => { calls++; return { HEAPU8: new Uint8Array(8) }; } }), { stage: 'resolve', code: 'OFSL_WASM_RESOLVE_FAILED' });
    assert.equal(calls, 0);
  }
});

test('配置批次原子、私有快照、显式覆盖与 null 删除', async () => {
  const options = await fixture('strict_config');
  const configured = { ...options.assetIdentity };
  configureOfslRuntime({ assetIdentities: { strict_config: configured } });
  configured.wasmSha256 = '0'.repeat(64);
  assert.throws(() => configureOfslRuntime({ assetIdentities: {
    strict_config: identity('strict_config', { wasmBytes: 0 }), strict_bad: null,
    invalid: identity('different'),
  } }));
  const inherited = await loadOfslWasm('strict_config', { moduleUrl: options.moduleUrl });
  assert.deepEqual(inherited.instance.bytes, bytes);
  await assert.rejects(loadOfslWasm('strict_config', { ...options, assetIdentity: null }), { stage: 'resolve' });
  const snapshot = { ...options.assetIdentity };
  const pending = loadOfslWasm('strict_config', { ...options, assetIdentity: snapshot, noCache: true });
  snapshot.wasmBytes = 0;
  assert.deepEqual((await pending).instance.bytes, bytes);
  configureOfslRuntime({ assetIdentities: undefined });
  assert.equal(await loadOfslWasm('strict_config', { moduleUrl: options.moduleUrl }), inherited);
  configureOfslRuntime({ assetIdentities: { strict_config: null } });
  const raw = { HEAPU8: new Uint8Array(8) };
  assert.equal((await loadOfslWasm('strict_config', { instance: raw })).instance, raw);
});

test('strict 拒绝外部 instance 和两种 factory，调用计数为零', async () => {
  const assetIdentity = identity('strict_external');
  let calls = 0;
  const factory = () => { calls++; return { HEAPU8: new Uint8Array(8) }; };
  for (const extra of [{ instance: { HEAPU8: new Uint8Array(8) } }, { moduleFactory: factory }]) {
    await assert.rejects(loadOfslWasm('strict_external', { assetIdentity, ...extra }), { stage: 'resolve' });
  }
  configureOfslRuntime({ moduleFactories: { strict_external: factory } });
  await assert.rejects(loadOfslWasm('strict_external', { assetIdentity }), { stage: 'resolve' });
  assert.equal(calls, 0);
});

test('长度和 hash 错误在 factory 前拒绝，失败 pending 删除后可以重试', async () => {
  const options = await fixture('strict_integrity', 'globalThis.__strictFactoryCount = (globalThis.__strictFactoryCount || 0) + 1;');
  for (const change of [{ wasmBytes: 1 }, { wasmSha256: '0'.repeat(64) }]) {
    await assert.rejects(loadOfslWasm('strict_integrity', { ...options, assetIdentity: { ...options.assetIdentity, ...change } }), { stage: 'integrity' });
  }
  assert.equal(globalThis.__strictFactoryCount, undefined);
  await writeFile(new URL('strict_integrity.wasm', options.moduleUrl), Uint8Array.of(9));
  await assert.rejects(loadOfslWasm('strict_integrity', options), { stage: 'integrity' });
  await writeFile(new URL('strict_integrity.wasm', options.moduleUrl), bytes);
  const wasm = await loadOfslWasm('strict_integrity', options);
  assert.equal(globalThis.__strictFactoryCount, 1);
  await wasm.teardown();
});

test('错 ABI 与缺符号清理本次 owner，ordinary raw owner 冲突不得关闭或晋升', async () => {
  const wrong = await fixture('strict_abi', 'globalThis.__strictAbi = result;', '9007199254740992n');
  wrong.assetIdentity.expectedCAbi = '32.0.1';
  await assert.rejects(loadOfslWasm('strict_abi', wrong), { stage: 'abi' });
  assert.equal(globalThis.__strictAbi.cleaned, 1);
  assert.equal(globalThis.__strictAbi.freed, 1);
  const missing = await fixture('strict_missing', 'delete result.ofsn_version_get; globalThis.__strictMissing = result;');
  await assert.rejects(loadOfslWasm('strict_missing', missing), { stage: 'abi' });
  assert.equal(globalThis.__strictMissing.cleaned, 1);
  const conflict = await fixture('strict_raw', 'return globalThis.__strictRaw;');
  const raw = { HEAPU8: new Uint8Array(256), cleaned: 0, ofsn_strict_raw_owner_cleanup() { this.cleaned++; return 0; } };
  globalThis.__strictRaw = raw;
  const owner = new OfslWasmModule('strict_raw', raw);
  await assert.rejects(loadOfslWasm('strict_raw', conflict), { stage: 'abi' });
  assert.equal(raw.cleaned, 0);
  assert.equal(owner.call(() => 42), 42);
});

test('strict/ordinary 与不同 identity 的缓存隔离，strict 并发共享一个 owner', async () => {
  const options = await fixture('strict_cache', '', '18446744073709551615n', false);
  const ordinary = await loadOfslWasm('strict_cache', { moduleUrl: options.moduleUrl });
  const [strict, shared] = await Promise.all([loadOfslWasm('strict_cache', options), loadOfslWasm('strict_cache', options)]);
  assert.equal(strict, shared);
  assert.notEqual(strict, ordinary);
  const otherIdentity = await loadOfslWasm('strict_cache', { ...options,
    assetIdentity: { ...options.assetIdentity, packageVersion: '2.0.1', inputDigest: 'b'.repeat(64) } });
  assert.notEqual(otherIdentity, strict);
  assert.equal(await loadOfslWasm('strict_cache', options), strict);
  await ordinary.teardown(); await strict.teardown(); await otherIdentity.teardown();
});

test('proof 冲突不重绑或关闭已有 owner，closing/closed 不能通过别名及 noCache 复活', async () => {
  const options = await fixture('strict_proof', 'globalThis.__strictProof ??= result; return globalThis.__strictProof;');
  const first = await loadOfslWasm('strict_proof', options);
  assert.equal(await loadOfslWasm('strict_proof', { ...options, noCache: true }), first);
  await assert.rejects(loadOfslWasm('strict_proof', { ...options, noCache: true,
    assetIdentity: { ...options.assetIdentity, packageVersion: '2.0.1' } }), { stage: 'abi' });
  const alias = new URL(options.moduleUrl); alias.search = '?alias=1';
  await assert.rejects(loadOfslWasm('strict_proof', { ...options, moduleUrl: alias }), { stage: 'abi' });
  assert.equal(first.instance.cleaned, 0);
  assert.equal(first.call(() => 42), 42);
  let release;
  const operation = first.call(() => new Promise((resolve) => { release = resolve; }));
  const closing = first.teardown();
  await assert.rejects(loadOfslWasm('strict_proof', { ...options, noCache: true }), { stage: 'abi' });
  release(7); assert.equal(await operation, 7); await closing;
  await assert.rejects(loadOfslWasm('strict_proof', { ...options, noCache: true }), { stage: 'abi' });
  assert.equal(first.instance.cleaned, 1);
});

test('ABI 查询触发 closing 时不得发布 proof 或返回成功的 strict owner', async () => {
  const options = await fixture('strict_abi_closing', `
    const version = result.ofsn_version_get;
    result.ofsn_version_get = (slot) => { globalThis.__strictCloseDuringAbi(result); return version(slot); };
    globalThis.__strictAbiClosing = result;
  `);
  globalThis.__strictCloseDuringAbi = (raw) => new OfslWasmModule('strict_abi_closing', raw).teardown();
  await assert.rejects(loadOfslWasm('strict_abi_closing', options), { stage: 'abi' });
  assert.equal(globalThis.__strictAbiClosing.cleaned, 1);
});
