import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdir, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { loadOfslWasm } from '@openfsn/ofsl-runtime';

const root = new URL('../../temp/p48-assets-20261021/runtime/diagnostics/', import.meta.url);
await mkdir(root, { recursive: true });
const bytes = Uint8Array.of(0, 97, 115, 109, 1, 0, 0, 0);
function identity(unit) {
  return { unit, packageName: '@openfsn/ofsl-test', packageVersion: '2.0.0-beta.1+test', inputDigest: 'a'.repeat(64),
    wasmSha256: createHash('sha256').update(bytes).digest('hex'), wasmBytes: bytes.length, expectedCAbi: '1.0.0' };
}
function diagnostic(stage, code, check = () => {}) {
  return (error) => {
    assert.equal(error.stage, stage); assert.equal(error.code, code);
    assert.equal(typeof error.moduleName, 'string');
    assert.ok(Object.hasOwn(error, 'cause')); assert.equal(typeof error.reason, 'string');
    assert.ok(!error.message.includes('CAUSE_SECRET'));
    assert.ok(!error.message.includes('QUERY_SECRET'));
    assert.ok(!String(error.url).includes('QUERY_SECRET'));
    check(error); return true;
  };
}

test('解析、import、factory 错误保留原 cause，脱敏展示且不补发 fetch', async (t) => {
  let requests = 0;
  t.mock.method(globalThis, 'fetch', async () => { requests++; throw new Error('不允许诊断请求'); });
  await assert.rejects(loadOfslWasm('diag_resolve', { moduleUrl: 'http://[' }),
    diagnostic('resolve', 'OFSL_WASM_RESOLVE_FAILED', (error) => {
      assert.equal(error.url, null); assert.equal(error.reason, 'unknown'); assert.ok(error.cause instanceof TypeError);
    }));
  await assert.rejects(loadOfslWasm('diag_import', { moduleUrl: 'https://USER_SECRET:PASS_SECRET@example.invalid/no.mjs?QUERY_SECRET#FRAG_SECRET' }),
    diagnostic('import', 'OFSL_WASM_IMPORT_FAILED', (error) => {
      assert.equal(error.url, 'https://example.invalid/no.mjs');
      assert.equal(error.status, undefined); assert.equal(error.mime, undefined);
    }));
  const cause = new Error('CAUSE_SECRET');
  await assert.rejects(loadOfslWasm('diag_factory', { moduleUrl: new URL('factory.mjs?QUERY_SECRET', root), moduleFactory: () => { throw cause; } }),
    diagnostic('factory', 'OFSL_WASM_FACTORY_FAILED', (error) => {
      assert.equal(error.cause, cause); assert.equal(error.reason, 'unknown');
      assert.equal(error.status, undefined);
    }));
  assert.equal(requests, 0);
});

test('WASM HTTP 诊断只使用实际 Response 的 status/mime，失败恰好一次 fetch', async (t) => {
  let requests = 0;
  t.mock.method(globalThis, 'fetch', async () => { requests++; return new Response('missing', { status: 404, headers: { 'content-type': 'text/plain' } }); });
  await assert.rejects(loadOfslWasm('diag_http', { moduleUrl: 'https://example.invalid/diag_http.mjs?QUERY_SECRET', assetIdentity: identity('diag_http') }),
    diagnostic('wasm-read', 'OFSL_WASM_READ_FAILED', (error) => {
      assert.equal(error.status, 404); assert.equal(error.mime, 'text/plain'); assert.equal(error.reason, 'http-status');
    }));
  assert.equal(requests, 1);
});

test('HTTP 真实字节通过校验后才 import；读取异常无状态推测', async (t) => {
  let requests = 0;
  t.mock.method(globalThis, 'fetch', async () => { requests++; return new Response(bytes, { headers: { 'content-type': 'application/wasm' } }); });
  await assert.rejects(loadOfslWasm('diag_http_valid', { moduleUrl: 'https://example.invalid/diag_http_valid.mjs', assetIdentity: identity('diag_http_valid') }),
    diagnostic('import', 'OFSL_WASM_IMPORT_FAILED', (error) => { assert.equal(error.status, undefined); }));
  assert.equal(requests, 1);
  const cause = new Error('CAUSE_SECRET');
  t.mock.method(globalThis, 'fetch', async () => { requests++; throw cause; });
  await assert.rejects(loadOfslWasm('diag_network', { moduleUrl: 'https://example.invalid/diag_network.mjs', assetIdentity: identity('diag_network') }),
    diagnostic('wasm-read', 'OFSL_WASM_READ_FAILED', (error) => {
      assert.equal(error.cause, cause); assert.equal(error.reason, 'unknown'); assert.equal(error.status, undefined);
    }));
  assert.equal(requests, 2);
});

test('Node file 读取/完整性/ABI 失败阶段明确且业务未执行', async () => {
  await assert.rejects(loadOfslWasm('diag_missing', { moduleUrl: new URL('diag_missing.mjs', root), assetIdentity: identity('diag_missing') }),
    diagnostic('wasm-read', 'OFSL_WASM_READ_FAILED', (error) => { assert.equal(error.status, undefined); }));
  await writeFile(new URL('diag_length.wasm', root), Uint8Array.of(0));
  await assert.rejects(loadOfslWasm('diag_length', { moduleUrl: new URL('diag_length.mjs', root), assetIdentity: identity('diag_length') }),
    diagnostic('integrity', 'OFSL_WASM_INTEGRITY_FAILED', (error) => { assert.equal(error.reason, 'length-mismatch'); }));
  await writeFile(new URL('diag_abi.wasm', root), bytes);
  await writeFile(new URL('diag_abi.mjs', root), 'export default () => ({ HEAPU8: new Uint8Array(64) });\n');
  await assert.rejects(loadOfslWasm('diag_abi', { moduleUrl: new URL('diag_abi.mjs', root), assetIdentity: identity('diag_abi') }),
    diagnostic('abi', 'OFSL_WASM_ABI_FAILED'));
});
