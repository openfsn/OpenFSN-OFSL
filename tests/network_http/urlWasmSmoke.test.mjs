// @aiep ofsl-batch4-fullstack-primitives-and-dag-gate-plan#feature/plan-draft
// network_http WASM 双轨实测：经统一 WASM delivered SDK 装配路径加载 HTTPURL，验证与 Native 行为一致。

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { createAdapterContext } from '../framework/adapter-context.mjs';
import { createAdapter, destroyAdapter } from '../framework/adapters/wasm.mjs';
import { resolveRunnerLayout } from '../framework/ofslRunnerLayout.mjs';
import { cleanupAfterNativeUnload } from '../framework/run-command.mjs';
import { mkRepoTempDirIn } from '../framework/temp-root.mjs';

const repoRoot = resolve(fileURLToPath(new URL('../../', import.meta.url)));
const outputLayout = resolveRunnerLayout({ sourceRoot: repoRoot, defaultOutputTarget: 'web' });
const manifest = JSON.parse(
  readFileSync(resolve(repoRoot, 'tests/modules/network_http/matrix.manifest.json'), 'utf8'),
);

async function withNetworkHttpWasmSdk(fn) {
  const tempDir = mkRepoTempDirIn(repoRoot, resolve(repoRoot, 'temp/tests/network_http'), 'url-wasm');
  const ctx = createAdapterContext({
    repoRoot,
    deadline: Date.now() + 5 * 60 * 1000,
    module: 'network_http',
    manifest,
    tempDir,
    outputLayout,
  });
  const adapter = await createAdapter(ctx);
  try {
    return await fn(adapter._sdk);
  } finally {
    await destroyAdapter(adapter);
    cleanupAfterNativeUnload({ tempDir, cwd: repoRoot });
  }
}

test('WASM HTTPURL.parse 与 HTTPURL.format 满足 RFC 3986 规范化与幂等闭环', async () => {
  await withNetworkHttpWasmSdk(async (sdk) => {
    const parsed = await sdk.urlParse('HTTPS://EXAMPLE.COM:443/a/b/../c/./d?k=1&b=two#sec');
    assert.deepEqual(parsed, {
      scheme: 'https',
      username: null,
      password: null,
      host: 'example.com',
      port: null,
      path: '/a/c/d',
      query: 'k=1&b=two',
      fragment: 'sec',
    });

    const formatted = await sdk.urlFormat(parsed);
    assert.equal(formatted, 'https://example.com/a/c/d?k=1&b=two#sec');

    const ipv6 = await sdk.urlParse('https://[::1]:8443/v1/chat?room=1#top');
    assert.equal(ipv6.host, '[::1]');
    assert.equal(ipv6.port, 8443);
    assert.equal(await sdk.urlFormat(ipv6), 'https://[::1]:8443/v1/chat?room=1#top');

    const rootDefault = await sdk.urlParse('http://example.com:80');
    assert.equal(rootDefault.path, '/');
    assert.equal(rootDefault.port, null);
    assert.equal(await sdk.urlFormat(rootDefault), 'http://example.com/');

    // P1 回归：末尾空段不得折叠，与 RFC 3986 §5.2.4 与 libcurl CURLU 对齐
    assert.equal((await sdk.urlParse('https://example.com//')).path, '//');
    assert.equal((await sdk.urlParse('https://example.com/a//')).path, '/a//');
    assert.equal((await sdk.urlParse('https://example.com/a//.')).path, '/a//');

    await assert.rejects(() => sdk.urlParse('https://example.com:0/bad'), /INVALID_ARG|-2/u);
    await assert.rejects(() => sdk.urlParse('https://[:::]'), /INVALID_ARG|-2/u);
    await assert.rejects(() => sdk.urlParse('https://[a:]/path'), /INVALID_ARG|-2/u);
    await assert.rejects(() => sdk.urlParse('https://example.com/bad\r\nHeader:1'), /INVALID_ARG|-2/u);
    await assert.rejects(() => sdk.urlParse('https://example.com/' + 'a'.repeat(70000)), /RESOURCE_EXHAUSTED|-6/u);
  });
});

test('WASM HTTPURL.parseQuery 与 HTTPURL.formatQuery 支持 UTF-8、多值与安全拒绝', async () => {
  await withNetworkHttpWasmSdk(async (sdk) => {
    const entries = await sdk.urlQueryParse('?q=hello+world&tag=c%2B%2B&tag=%E4%B8%AD%E6%96%87&flag');
    assert.deepEqual(entries, [
      { key: 'q', value: 'hello world' },
      { key: 'tag', value: 'c++' },
      { key: 'tag', value: '中文' },
      { key: 'flag', value: '' },
    ]);

    const encoded = await sdk.urlQueryFormat(entries);
    assert.equal(encoded, 'q=hello%20world&tag=c%2B%2B&tag=%E4%B8%AD%E6%96%87&flag=');

    await assert.rejects(() => sdk.urlQueryParse('a=%FF%FE'), /INVALID_ARG|-2/u);
    await assert.rejects(() => sdk.urlQueryParse('a=%2'), /INVALID_ARG|-2/u);
    await assert.rejects(() => sdk.urlQueryParse('q=%00'), /INVALID_ARG|-2/u);

    const expandedValue = '\u0001'.repeat(44000);
    const expandedEntries = await sdk.urlQueryParse(`q=${expandedValue}`);
    assert.deepEqual(expandedEntries, [{ key: 'q', value: expandedValue }]);
  });
});
