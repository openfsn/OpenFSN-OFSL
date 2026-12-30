import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { loadOfslWasm } from '@openfsn/ofsl-runtime';

const WASM_BYTES = Uint8Array.of(0, 97, 115, 109, 1, 0, 0, 0);

function assetIdentity(unit) {
  return {
    unit,
    packageName: '@openfsn/ofsl-runtime-coverage',
    packageVersion: '2.0.0-beta.1+coverage',
    inputDigest: 'a'.repeat(64),
    wasmSha256: createHash('sha256').update(WASM_BYTES).digest('hex'),
    wasmBytes: WASM_BYTES.length,
    expectedCAbi: '1.0.0',
  };
}

function assertDiagnostic({ stage, code, reason, url, status, mime }) {
  return (error) => {
    assert.equal(error.stage, stage);
    assert.equal(error.code, code);
    assert.equal(error.reason, reason);
    assert.equal(error.url, url);
    assert.equal(error.status, status);
    assert.equal(error.mime, mime);
    assert.ok(error.cause instanceof Error);
    assert.ok(!error.message.includes('QUERY_SECRET'));
    assert.ok(!error.message.includes('FRAGMENT_SECRET'));
    return true;
  };
}

test('strict 用本次真实 HTTP Response 诊断完整性，失败缓存可重试且不额外发请求', async () => {
  let requests = 0;
  const requestUrls = [];
  let response = { status: 404, bytes: new TextEncoder().encode('missing'), mime: 'text/plain' };
  const server = createServer((request, reply) => {
    requests += 1;
    requestUrls.push(request.url);
    reply.writeHead(response.status, { 'content-type': response.mime });
    reply.end(response.bytes);
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  try {
    const unit = 'coverage_http';
    const origin = `http://127.0.0.1:${server.address().port}`;
    const moduleUrl = `${origin}/${unit}.mjs?QUERY_SECRET#FRAGMENT_SECRET`;
    const options = { moduleUrl, assetIdentity: assetIdentity(unit) };
    const wasmUrl = `${origin}/${unit}.wasm`;
    await assert.rejects(loadOfslWasm(unit, options), assertDiagnostic({
      stage: 'wasm-read', code: 'OFSL_WASM_READ_FAILED', reason: 'http-status',
      url: wasmUrl, status: 404, mime: 'text/plain',
    }));
    assert.equal(requests, 1, '诊断不得补发第二次请求');

    response = { status: 200, bytes: Uint8Array.of(0), mime: 'application/wasm' };
    await assert.rejects(loadOfslWasm(unit, options), assertDiagnostic({
      stage: 'integrity', code: 'OFSL_WASM_INTEGRITY_FAILED', reason: 'length-mismatch',
      url: wasmUrl, status: 200, mime: 'application/wasm',
    }));
    assert.equal(requests, 2);

    response = { status: 200, bytes: new Uint8Array(WASM_BYTES.length), mime: 'application/octet-stream' };
    await assert.rejects(loadOfslWasm(unit, options), assertDiagnostic({
      stage: 'integrity', code: 'OFSL_WASM_INTEGRITY_FAILED', reason: 'sha256-mismatch',
      url: wasmUrl, status: 200, mime: 'application/octet-stream',
    }));
    assert.equal(requests, 3);

    response.bytes = WASM_BYTES;
    // Node 拒绝 HTTP glue 导入；走到 import 证明修复后的同 URL 已重新读取并通过完整性验证。
    await assert.rejects(loadOfslWasm(unit, options), assertDiagnostic({
      stage: 'import', code: 'OFSL_WASM_IMPORT_FAILED', reason: 'unknown',
      url: `${origin}/${unit}.mjs`, status: undefined, mime: undefined,
    }));
    assert.equal(requests, 4, '每次失败 pending 必须剔除，不复用旧错误或额外读取');
    assert.deepEqual(requestUrls, Array(4).fill('/coverage_http.wasm'));
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});
