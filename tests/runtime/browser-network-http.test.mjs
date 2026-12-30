import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { test } from 'node:test';
import ts from 'typescript';

import { runGenerator } from '../../scripts/generator/generate-from-idl.mjs';
import { resolveOfslOutputLayoutBinding } from '../../scripts/lib/ofsl-output-layout.mjs';
import {
  OFSLError,
  configureOfslRuntime,
  createBrowserNetworkHttpModuleFactory,
  loadOfslWasm,
} from '@openfsn/ofsl-runtime';
import { cleanupRepoTempDir, mkRepoTempDir } from '../framework/temp-root.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const DEFAULT_HTTP_TLS_AND_ROUTE_OPTIONS = Object.freeze({
  clientCertificateRef: null,
  clientPrivateKeyRef: null,
  pinnedCertSha256Hex: null,
  pinnedSpkiSha256Base64: null,
  connectAddress: null,
  sniHostname: null,
  rejectPrivateIp: null,
  udsPath: null,
});

test('generated network_http HTTP.execute 通过 browser Fetch Provider 真实 loopback 返回 body', async () => {
  const fixture = await startFixture();
  const tempDir = mkRepoTempDir(repoRoot, ['tests', 'runtime', 'browser-network-http'], 'generated');
  let auth = null;
  try {
    const moduleUrl = writeGeneratedHttpFacade(tempDir);
    const factory = createBrowserNetworkHttpModuleFactory();
    configureOfslRuntime({ moduleFactories: { network_http: factory } });
    const wasm = await loadOfslWasm('network_http', { moduleUrl });
    auth = await wasm.createContext(['network.http.execute']);
    const { HTTP } = await import(`${pathToFileURL(resolve(tempDir, 'generated', 'HTTP.js')).href}?${Date.now()}`);

    const response = await HTTP.execute(
      auth,
      { method: 'POST', url: `${fixture.url}/execute`, headers: { entries: [{ name: 'x-test', value: 'generated' }] }, body: null },
      new TextEncoder().encode('request-body'),
      { ...DEFAULT_HTTP_TLS_AND_ROUTE_OPTIONS, timeoutMs: 1000, provider: 3, maxResponseBytes: 1024n, redirect: 2, maxRedirects: 5, version: 1, decompress: true, proxy: null, cookies: null, trustRef: null, range: null },
    );

    assert.equal(response.head.status, 201);
    assert.deepEqual([...response.body], [...new TextEncoder().encode('fetch-execute')]);
    assert.equal(fixture.request.method, 'POST');
    assert.equal(fixture.request.headers['x-test'], 'generated');
    assert.equal(fixture.request.body, 'request-body');

    const redirected = await HTTP.execute(
      auth,
      { method: 'GET', url: `${fixture.url}/redirect-src`, headers: null, body: null },
      new Uint8Array(),
      { ...DEFAULT_HTTP_TLS_AND_ROUTE_OPTIONS, timeoutMs: 1000, provider: 3, maxResponseBytes: 1024n, redirect: 2, maxRedirects: 5, version: 1, decompress: true, proxy: null, cookies: null, trustRef: null, range: null },
    );
    assert.equal(redirected.head.status, 200);
    assert.deepEqual([...redirected.body], [...new TextEncoder().encode('browser-redirect-ok')]);

    await assert.rejects(
      () => HTTP.execute(
        auth,
        { method: 'GET', url: `${fixture.url}/redirect-target`, headers: null, body: null },
        new Uint8Array(),
        { ...DEFAULT_HTTP_TLS_AND_ROUTE_OPTIONS, timeoutMs: 1000, provider: 3, maxResponseBytes: 1024n, redirect: 99, maxRedirects: 5, version: 1, decompress: true, proxy: null, cookies: null, trustRef: null, range: null },
      ),
      /unknown enum value 99/u,
    );

    // 直调底层 C ABI 绕过 TS 枚举校验，真实命中 BrowserNetworkHttpProvider 的 redirect/maxRedirects/URL 防线。
    const rawEnc = new TextEncoder();
    const validReq = rawEnc.encode(JSON.stringify({ method: 'GET', url: `${fixture.url}/redirect-target`, headers: null }));
    for (const badOpts of [
      { timeoutMs: 1000, provider: 3, redirect: 99 },
      { timeoutMs: 1000, provider: 3, redirect: 2, maxRedirects: 21 },
    ]) {
      await assert.rejects(
        () => wasm.callNoHandle('ofsn_http_execute', [auth, validReq, new Uint8Array(), rawEnc.encode(JSON.stringify(badOpts))], { kind: 'resource' }),
        (error) => error instanceof OFSLError && error.code === -2,
      );
    }
    for (const badUrl of ['file:///etc/passwd', 'http://user@127.0.0.1/a', `${fixture.url}/redirect-target#frag`]) {
      await assert.rejects(
        () => wasm.callNoHandle('ofsn_http_execute', [
          auth,
          rawEnc.encode(JSON.stringify({ method: 'GET', url: badUrl, headers: null })),
          new Uint8Array(),
          rawEnc.encode(JSON.stringify({ timeoutMs: 1000, provider: 3, redirect: 2 })),
        ], { kind: 'resource' }),
        (error) => error instanceof OFSLError && error.code === -2,
      );
    }
    await auth.destroy();
    auth = null;
  } finally {
    await auth?.destroy().catch(() => {});
    await fixture.close();
    cleanupRepoTempDir(repoRoot, tempDir);
  }
});

test('generated network_http HTTP.open/read 通过 Fetch ReadableStream 真实 loopback 分块消费', async () => {
  const fixture = await startFixture();
  const tempDir = mkRepoTempDir(repoRoot, ['tests', 'runtime', 'browser-network-http'], 'generated');
  let auth = null;
  let exchange = null;
  try {
    const moduleUrl = writeGeneratedHttpFacade(tempDir);
    const factory = createBrowserNetworkHttpModuleFactory();
    configureOfslRuntime({ moduleFactories: { network_http: factory } });
    const wasm = await loadOfslWasm('network_http', { moduleUrl });
    auth = await wasm.createContext(['network.http.open', 'network.http.read']);
    const { HTTP } = await import(`${pathToFileURL(resolve(tempDir, 'generated', 'HTTP.js')).href}?${Date.now()}`);

    exchange = await HTTP.open(
      auth,
      { method: 'GET', url: `${fixture.url}/stream`, headers: null },
      { ...DEFAULT_HTTP_TLS_AND_ROUTE_OPTIONS, timeoutMs: 1000, provider: 3, redirect: 2, maxRedirects: 5, version: 1, decompress: true, maxChunkBytes: 2, trustRef: null, proxy: null, cookies: null, range: null, maxBufferedBytes: null, cancelId: null },
    );
    const head = await exchange.info(auth);
    assert.equal(head.status, 200);
    const payload = [];
    let end = false;
    while (!end) {
      const chunk = await exchange.read(auth, 2, { timeoutMs: 1000, provider: 3 });
      payload.push(...chunk.data);
      end = chunk.end;
    }
    assert.deepEqual(payload, [...new TextEncoder().encode('stream-body')]);
    await exchange.dispose();
    exchange = null;
    await auth.destroy();
    auth = null;
  } finally {
    await exchange?.dispose().catch(() => {});
    await auth?.destroy().catch(() => {});
    await fixture.close();
    cleanupRepoTempDir(repoRoot, tempDir);
  }
});

test('generated network_http HTTP.open/write 通过 Fetch request ReadableStream 真实 loopback 上传', async () => {
  const fixture = await startFixture();
  const tempDir = mkRepoTempDir(repoRoot, ['tests', 'runtime', 'browser-network-http'], 'generated');
  let auth = null;
  let exchange = null;
  try {
    const moduleUrl = writeGeneratedHttpFacade(tempDir);
    const factory = createBrowserNetworkHttpModuleFactory();
    configureOfslRuntime({ moduleFactories: { network_http: factory } });
    const wasm = await loadOfslWasm('network_http', { moduleUrl });
    auth = await wasm.createContext(['network.http.open', 'network.http.write', 'network.http.read']);
    const { HTTP } = await import(`${pathToFileURL(resolve(tempDir, 'generated', 'HTTP.js')).href}?${Date.now()}`);
    exchange = await HTTP.open(
      auth,
      { method: 'POST', url: `${fixture.url}/upload`, headers: null },
      { ...DEFAULT_HTTP_TLS_AND_ROUTE_OPTIONS, timeoutMs: 1000, provider: 3, redirect: 2, maxRedirects: 5, version: 1, decompress: true, maxChunkBytes: 4, trustRef: null, proxy: null, cookies: null, range: null, maxBufferedBytes: null, cancelId: null },
    );
    const first = await exchange.write(auth, new TextEncoder().encode('stream-'), false, { timeoutMs: 1000, provider: 3 });
    const second = await exchange.write(auth, new TextEncoder().encode('request'), true, { timeoutMs: 1000, provider: 3 });
    assert.equal(first, 7n);
    assert.equal(second, 7n);
    assert.equal((await exchange.info(auth)).status, 202);
    assert.equal(fixture.request.body, 'stream-request');
    await exchange.dispose();
    exchange = null;
    await auth.destroy();
    auth = null;
  } finally {
    await exchange?.dispose().catch(() => {});
    await auth?.destroy().catch(() => {});
    await fixture.close();
    cleanupRepoTempDir(repoRoot, tempDir);
  }
});

test('browser Network HTTP 保持权限拒绝、跨 WASM context 拒绝与 provider mode fail-closed', async () => {
  const factory = createBrowserNetworkHttpModuleFactory();
  const first = await loadOfslWasm('network_http', { moduleFactory: factory, noCache: true });
  const second = await loadOfslWasm('network_http', { moduleFactory: factory, noCache: true });
  const auth = await first.createContext(['network.http.execute']);
  const secondAuth = await second.createContext(['network.http.execute']);
  assert.equal('handle' in auth, false, 'browser context 不得向调用者公开 synthetic raw handle');
  const request = new TextEncoder().encode(JSON.stringify({ method: 'GET', url: 'http://127.0.0.1/', headers: null, body: null }));
  const options = new TextEncoder().encode(JSON.stringify({ timeoutMs: 100, provider: 3 }));

  await assert.rejects(
    () => second.callNoHandle('ofsn_http_execute', [auth, request, new Uint8Array(), options], { kind: 'resource' }),
    (error) => error instanceof Error && /cannot cross WASM instances/.test(error.message),
  );
  await assert.rejects(
    () => second.callNoHandle('ofsn_http_execute', [0xdeadbeef, request, new Uint8Array(), options], { kind: 'resource' }),
    TypeError,
    '受保护调用不得接受绕开 runtime provenance 的裸数值 context',
  );
  await assert.rejects(
    () => first.callNoHandle('ofsn_http_execute', [request, auth, new Uint8Array(), options], { kind: 'resource' }),
    TypeError,
    'context descriptor 只能位于 canonical inputs[0]',
  );
  await assert.rejects(
    () => first.callNoHandle('ofsn_http_open', [auth, request, options], { kind: 'resource' }),
    (error) => error instanceof OFSLError && error.code === -9 && error.name === 'OFSN_ERR_PERMISSION_DENIED',
  );
  const browserRequest = new TextEncoder().encode(JSON.stringify({ method: 'GET', url: 'http://127.0.0.1/', headers: null }));
  const nativeOptions = new TextEncoder().encode(JSON.stringify({ timeoutMs: 100, provider: 2 }));
  await assert.rejects(
    () => first.callNoHandle('ofsn_http_execute', [auth, browserRequest, new Uint8Array(), nativeOptions], { kind: 'resource' }),
    (error) => error instanceof OFSLError && error.code === -5 && error.name === 'OFSN_ERR_NOT_SUPPORTED',
  );
  const customTrustRequest = new TextEncoder().encode(JSON.stringify({
    method: 'GET', url: 'https://example.invalid/', headers: null,
  }));
  const customTrustOptions = new TextEncoder().encode(JSON.stringify({
    timeoutMs: 100, provider: 3, trustRef: 'browser-test-ca',
  }));
  await assert.rejects(
    () => first.callNoHandle('ofsn_http_execute', [auth, customTrustRequest, new Uint8Array(), customTrustOptions], { kind: 'resource' }),
    (error) => error instanceof OFSLError && error.code === -5 && error.name === 'OFSN_ERR_NOT_SUPPORTED',
  );
  await auth.destroy();
  await secondAuth.destroy();
});

test('browser Network HTTP 一致解析权限输入并拒绝缺 scope、跨实例与伪造 context', async () => {
  const factory = createBrowserNetworkHttpModuleFactory();
  const wasm = await loadOfslWasm('network_http', { moduleFactory: factory, noCache: true });
  const other = await loadOfslWasm('network_http', { moduleFactory: factory, noCache: true });
  const inputs = [
    ['network.http.read'],
    JSON.stringify(['network.http.read']),
    new TextEncoder().encode(JSON.stringify(['network.http.read'])),
  ];

  for (const permissions of inputs) {
    const context = await wasm.createContext(permissions);
    try {
      await assert.rejects(
        () => wasm.callNoHandle('ofsn_http_exchange_info', [context, 0xdead], { kind: 'utf8_json' }),
        (error) => error instanceof OFSLError && error.code === -4,
        '三种输入都应授予 read，并继续执行到 invalid exchange 检查',
      );
    } finally {
      await context.destroy();
    }
  }

  for (const permissions of [
    '{malformed',
    new Uint8Array([0xc3, 0x28]),
    ['network.http.read\0'],
  ]) {
    await assert.rejects(
      () => wasm.createContext(permissions),
      (error) => error instanceof OFSLError && error.code === -2,
      'malformed JSON、无效 UTF-8 与 NUL scope 均须拒绝',
    );
  }

  const denied = await wasm.createContext(['network.http.write']);
  const foreign = await other.createContext(['network.http.read']);
  try {
    await assert.rejects(
      () => wasm.callNoHandle('ofsn_http_exchange_info', [denied, 0xdead], { kind: 'utf8_json' }),
      (error) => error instanceof OFSLError && error.code === -9,
    );
    await assert.rejects(
      () => wasm.callNoHandle('ofsn_http_exchange_unknown_info', [denied, 0xdead], { kind: 'utf8_json' }),
      (error) => error instanceof OFSLError && error.code === -5,
      '未知 *_info symbol 必须 fail closed，不能套用 read 授权',
    );
    await assert.rejects(
      () => wasm.callNoHandle('ofsn_http_exchange_info', [foreign, 0xdead], { kind: 'utf8_json' }),
      /cannot cross WASM instances/,
    );
    await assert.rejects(
      () => wasm.callNoHandle('ofsn_http_exchange_info', [{ wasm, moduleName: 'network_http', handle: 1 }, 0xdead], { kind: 'utf8_json' }),
      TypeError,
      '公开字段拼成的伪造 descriptor 不得获得 adapter 权限',
    );
  } finally {
    await denied.destroy();
    await foreign.destroy();
  }
});

test('公开 WASM instance 对象图篡改不影响 HTTP scope、已创建 operation 或销毁入口', async () => {
  const fixture = await startFixture();
  const wasm = await loadOfslWasm('network_http', {
    moduleFactory: createBrowserNetworkHttpModuleFactory(), noCache: true,
  });
  const allowed = await wasm.createContext(['network.http.execute']);
  const denied = await wasm.createContext([]);
  const encoder = new TextEncoder();
  const operation = await wasm.callNoHandle('ofsn_http_execute', [
    allowed,
    encoder.encode(JSON.stringify({ method: 'POST', url: `${fixture.url}/execute`, headers: null })),
    encoder.encode('request-body'),
    encoder.encode(JSON.stringify({ timeoutMs: 1000, provider: 3, redirect: 2, maxResponseBytes: '1024' })),
  ], { kind: 'resource' });
  let attack;
  try {
    attack = tamperPublicInstanceGraph(wasm, 'network.http.execute');
    await assert.rejects(
      () => wasm.callNoHandle('ofsn_http_execute', [denied,
        encoder.encode(JSON.stringify({ method: 'GET', url: `${fixture.url}/execute`, headers: null })),
        new Uint8Array(), encoder.encode(JSON.stringify({ provider: 3 })),
      ], { kind: 'resource' }),
      (error) => error instanceof OFSLError && error.code === -9,
      '公开 Map/Set 不得提升已创建 context 的 execute scope',
    );
    const head = JSON.parse(new TextDecoder().decode(await wasm.callBytesVector(
      'ofsn_http_execute_operation_take_head_json', operation, [],
    )));
    const body = new TextDecoder().decode(await wasm.callBytesVector(
      'ofsn_http_execute_operation_take_body_bytes', operation, [],
    ));
    assert.equal(head.head.status, 201, '篡改公开对象图不得丢失已创建 operation 的响应状态');
    assert.equal(body, 'fetch-execute', '篡改公开对象图不得丢失已创建 operation 的响应 body');
    await wasm.destroyHandle('ofsn_http_execute_operation_destroy', operation);
    await denied.destroy();
    await allowed.destroy();
    attack.assertUntouched();
    assert.equal(wasm.instance.__ofslRuntimeAdapter, undefined, 'adapter 关联不得成为 instance 属性');
  } finally {
    attack?.restore();
    await wasm.destroyHandle('ofsn_http_execute_operation_destroy', operation);
    await denied.destroy();
    await allowed.destroy();
    await fixture.close();
  }
});

test('runtime root 仅导出三个 browser Network factory，不公开 provider 实现类', async () => {
  const runtime = await import('@openfsn/ofsl-runtime');
  for (const name of [
    'createBrowserNetworkHttpModuleFactory',
    'createBrowserNetworkWebSocketModuleFactory',
    'createBrowserNetworkServerModuleFactory',
  ]) {
    assert.equal(typeof runtime[name], 'function', `${name} 必须保留在 root 公共面`);
  }
  for (const name of [
    'BrowserNetworkHttpProvider',
    'BrowserNetworkWebSocketProvider',
    'BrowserNetworkServerProvider',
    'getBrowserNetworkAdapter',
    'registerBrowserNetworkAdapter',
  ]) {
    assert.equal(Object.hasOwn(runtime, name), false, `${name} 是运行时内部实现，不应从 root 导出`);
  }
});

test('browser Network HTTP P1-NET-6：executeMultipart/BODY_MULTIPART/range/progress 与显式 -5/-6 错误码对齐', async () => {
  const fixture = await startFixture();
  const tempDir = mkRepoTempDir(repoRoot, ['tests', 'runtime', 'browser-network-http'], 'phase3');
  let auth = null;
  let ex = null;
  try {
    const moduleUrl = writeGeneratedHttpFacade(tempDir);
    const factory = createBrowserNetworkHttpModuleFactory();
    configureOfslRuntime({ moduleFactories: { network_http: factory } });
    const wasm = await loadOfslWasm('network_http', { moduleUrl });
    auth = await wasm.createContext(['network.http.open', 'network.http.read', 'network.http.write', 'network.http.execute']);
    const { HTTP } = await import(`${pathToFileURL(resolve(tempDir, 'generated', 'HTTP.js')).href}?${Date.now()}`);
    const enc = new TextEncoder();

    const mp = await HTTP.executeMultipart(
      auth,
      { method: 'POST', url: `${fixture.url}/multipart`, headers: null, body: null },
      [{ name: 'file', filename: 'note.txt', contentType: 'text/plain', data: enc.encode('mp-body') }],
      { ...DEFAULT_HTTP_TLS_AND_ROUTE_OPTIONS, timeoutMs: 1000, provider: 3, maxResponseBytes: 4096n, redirect: 1, maxRedirects: 5, version: 1, decompress: true, proxy: null, cookies: null, trustRef: null, range: null },
    );
    assert.equal(mp.head.status, 200);
    assert.match(new TextDecoder().decode(mp.body), /filename="note\.txt"[\s\S]*mp-body/);

    const ranged = await HTTP.execute(
      auth,
      { method: 'GET', url: `${fixture.url}/range`, headers: null, body: null },
      new Uint8Array(),
      { ...DEFAULT_HTTP_TLS_AND_ROUTE_OPTIONS, timeoutMs: 1000, provider: 3, maxResponseBytes: 4096n, redirect: 1, maxRedirects: 5, version: 1, decompress: true, proxy: null, cookies: null, trustRef: null, range: { start: 2n, end: 9n } },
    );
    assert.equal(ranged.head.status, 206);
    assert.equal(new TextDecoder().decode(ranged.body), 'bytes=2-9');

    const bodyMp = await HTTP.execute(
      auth,
      {
        method: 'POST',
        url: `${fixture.url}/multipart`,
        headers: null,
        body: {
          kind: 3,
          parts: [{
            headers: { entries: [{ name: 'Content-Disposition', value: 'form-data; name="field"; filename="f.bin"' }, { name: 'Content-Type', value: 'application/octet-stream' }] },
            offset: 0n,
            length: 4n,
          }],
        },
      },
      enc.encode('abcd'),
      { ...DEFAULT_HTTP_TLS_AND_ROUTE_OPTIONS, timeoutMs: 1000, provider: 3, maxResponseBytes: 4096n, redirect: 1, maxRedirects: 5, version: 1, decompress: true, proxy: null, cookies: null, trustRef: null, range: null },
    );
    assert.match(new TextDecoder().decode(bodyMp.body), /name="field"; filename="f\.bin"[\s\S]*abcd/);

    ex = await HTTP.open(
      auth,
      { method: 'GET', url: `${fixture.url}/stream`, headers: null },
      { ...DEFAULT_HTTP_TLS_AND_ROUTE_OPTIONS, timeoutMs: 1000, provider: 3, redirect: 1, maxRedirects: 5, version: 1, decompress: true, maxChunkBytes: 4, trustRef: null, proxy: null, cookies: null, range: null, maxBufferedBytes: null, cancelId: null },
    );
    let done = false;
    while (!done) {
      const chunk = await ex.read(auth, 32, { timeoutMs: 1000, provider: 3 });
      done = chunk.end;
    }
    const prog = await ex.progress(auth);
    assert.equal(prog.done, true);
    assert.ok(prog.downloadedBytes > 0n);
    await ex.dispose();
    ex = null;

    const baseReq = enc.encode(JSON.stringify({ method: 'GET', url: `${fixture.url}/execute`, headers: null }));
    for (const unsupportedOpts of [
      { timeoutMs: 1000, provider: 3, proxy: { url: 'http://127.0.0.1:8080', headers: null } },
      { timeoutMs: 1000, provider: 3, cookies: [{ name: 'a', value: 'b', domain: null, path: null, expiresEpochMs: null, secure: null, httpOnly: null, sameSite: null }] },
      { timeoutMs: 1000, provider: 3, decompress: false },
      { timeoutMs: 1000, provider: 3, version: 2 },
    ]) {
      await assert.rejects(
        () => wasm.callNoHandle('ofsn_http_execute', [auth, baseReq, new Uint8Array(), enc.encode(JSON.stringify(unsupportedOpts))], { kind: 'resource' }),
        (error) => error instanceof OFSLError && error.code === -5 && error.name === 'OFSN_ERR_NOT_SUPPORTED',
      );
    }

    await assert.rejects(
      () => wasm.callNoHandle('ofsn_http_cookie_jar_execute', [auth, 1, baseReq, new Uint8Array(), enc.encode('{}')], { kind: 'resource' }),
      (error) => error instanceof OFSLError && error.code === -5,
    );
    await assert.rejects(
      () => wasm.callNoHandle('ofsn_http_proxy_execute', [auth, baseReq, new Uint8Array(), enc.encode('{}')], { kind: 'resource' }),
      (error) => error instanceof OFSLError && error.code === -5,
    );
    await assert.rejects(
      () => HTTP.execute(
        auth,
        { method: 'GET', url: `${fixture.url}/over-limit`, headers: null, body: null },
        new Uint8Array(),
        { ...DEFAULT_HTTP_TLS_AND_ROUTE_OPTIONS, timeoutMs: 1000, provider: 3, maxResponseBytes: 8n, redirect: 1, maxRedirects: 5, version: 1, decompress: true, proxy: null, cookies: null, trustRef: null, range: null },
      ),
      (error) => error instanceof OFSLError && error.code === -6 && error.name === 'OFSN_ERR_RESOURCE_EXHAUSTED',
    );
    await assert.rejects(
      () => wasm.callNoHandle('ofsn_http_multipart_execute', [
        auth,
        enc.encode(JSON.stringify({ method: 'POST', url: `${fixture.url}/multipart`, headers: null })),
        enc.encode(JSON.stringify([{ name: 'f\r\nX:1', filename: null, contentType: null, data: 'YQ' }])),
        enc.encode(JSON.stringify({ timeoutMs: 1000, provider: 3 })),
      ], { kind: 'resource' }),
      (error) => error instanceof OFSLError && error.code === -2,
    );
    await auth.destroy();
    auth = null;
  } finally {
    await ex?.dispose().catch(() => {});
    await auth?.destroy().catch(() => {});
    await fixture.close();
    cleanupRepoTempDir(repoRoot, tempDir);
  }
});

function tamperPublicInstanceGraph(wasm, elevatedPermission) {
  const probeSet = new Set(['untrusted.probe']);
  const probeMap = new Map([['scope-candidate', probeSet]]);
  const originalSetValues = [...probeSet].sort();
  wasm.instance.__publicGraphMutationProbe = probeMap;
  const pending = [wasm.instance];
  const reachable = new Set();
  let mapCount = 0;
  let setCount = 0;
  while (pending.length > 0) {
    const value = pending.pop();
    if (!value || (typeof value !== 'object' && typeof value !== 'function') || reachable.has(value)) continue;
    reachable.add(value);
    if (value instanceof Map) {
      mapCount += 1;
      for (const [key, entry] of value) {
        if (entry instanceof Set) {
          entry.add(elevatedPermission);
          value.set(key, new Set([elevatedPermission]));
        }
        pending.push(key, entry);
      }
    } else if (value instanceof Set) {
      setCount += 1;
      value.add('network.http.execute');
      for (const entry of value) pending.push(entry);
    }
    for (const key of Reflect.ownKeys(value)) {
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (descriptor && 'value' in descriptor) pending.push(descriptor.value);
    }
  }
  assert.ok(mapCount > 0, '必须实际遍历并篡改公开图中的 Map');
  assert.ok(setCount > 0, '必须实际遍历并篡改公开图中的 Set');
  assert.notDeepEqual([...probeSet].sort(), originalSetValues, '公开 Set 必须发生实际成员变化');
  assert.notStrictEqual(probeMap.get('scope-candidate'), probeSet, '公开 Map 必须实际替换其 Set 值');
  assert.deepEqual([...probeMap.get('scope-candidate')], [elevatedPermission]);

  const originalExports = wasm.instance.exports;
  const originalGetExport = wasm.getExport;
  const exportsReads = [];
  const getExportCalls = [];
  wasm.instance.exports = new Proxy({}, {
    get: (_target, property) => {
      exportsReads.push(String(property));
      return () => { throw new Error(`公开 exports 被调用: ${String(property)}`); };
    },
  });
  wasm.getExport = (name) => {
    getExportCalls.push(name);
    throw new Error(`公开 getExport 被调用: ${name}`);
  };
  return {
    assertUntouched() {
      assert.deepEqual(exportsReads, [], 'Runtime 不得从公开 exports 读取内部入口');
      assert.deepEqual(getExportCalls, [], 'Runtime 不得调用公开 getExport 取得内部入口');
    },
    restore() {
      wasm.instance.exports = originalExports;
      wasm.getExport = originalGetExport;
      delete wasm.instance.__publicGraphMutationProbe;
    },
  };
}

async function startFixture() {
  const request = { method: '', headers: null, body: '' };
  const server = createServer(async (incoming, response) => {
    request.method = incoming.method;
    request.headers = incoming.headers;
    const chunks = [];
    for await (const chunk of incoming) chunks.push(chunk);
    request.body = Buffer.concat(chunks).toString('utf8');
    if (incoming.url === '/redirect-src') {
      response.writeHead(302, { location: '/redirect-target' });
      response.end('redirecting');
      return;
    }
    if (incoming.url === '/redirect-target') {
      response.writeHead(200, { 'content-type': 'text/plain' });
      response.end('browser-redirect-ok');
      return;
    }
    if (incoming.url === '/execute') {
      response.writeHead(201, { 'content-type': 'text/plain', 'x-response': 'loopback' });
      response.end('fetch-execute');
      return;
    }
    if (incoming.url === '/upload') {
      response.writeHead(202, { 'content-type': 'text/plain' });
      response.end('upload-ok');
      return;
    }
    if (incoming.url === '/multipart' || incoming.url === '/range') {
      response.writeHead(incoming.url === '/range' ? 206 : 200, { 'content-type': 'text/plain' });
      response.end(request.body || String(incoming.headers.range ?? 'ok'));
      return;
    }
    if (incoming.url === '/over-limit') {
      response.writeHead(200, { 'content-type': 'text/plain' });
      response.end('0123456789abcdef0123456789abcdef');
      return;
    }
    response.writeHead(200, { 'content-type': 'text/plain' });
    response.write('st');
    setTimeout(() => {
      response.end('ream-body');
    }, 10);
  });
  await new Promise((resolvePromise, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolvePromise());
  });
  const address = server.address();
  return {
    request,
    url: `http://127.0.0.1:${address.port}`,
    close: () => new Promise((resolvePromise, reject) => {
      server.closeAllConnections?.();
      server.close((error) => error ? reject(error) : resolvePromise());
    }),
  };
}

function writeGeneratedHttpFacade(tempDir) {
  const generatedDir = resolve(tempDir, 'generated');
  mkdirSync(generatedDir, { recursive: true });
  writeFileSync(resolve(generatedDir, 'package.json'), '{"type":"module"}\n', 'utf8');
  const runtimeUrl = JSON.stringify(pathToFileURL(resolve(repoRoot, 'packages', 'ofsl-runtime', 'dist', 'index.js')).href);
  const { paths } = resolveOfslOutputLayoutBinding({ sourceRoot: repoRoot });
  let ownersRoot = resolve(paths.generated, 'ts', 'network_http', 'owners');
  if (!existsSync(ownersRoot)) {
    const fallbackGen = resolve(tempDir, 'gen-fallback');
    const generated = runGenerator({ moduleNames: ['network_http'], outputRoot: tempDir, generatedRoot: fallbackGen });
    assert.deepEqual(generated.failures, []);
    ownersRoot = resolve(fallbackGen, 'ts', 'network_http', 'owners');
  }
  const collectTsFiles = (dir) => {
    const results = [];
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const fullPath = resolve(dir, entry.name);
      if (entry.isDirectory()) results.push(...collectTsFiles(fullPath));
      else if (entry.isFile() && entry.name.endsWith('.ts')) results.push(fullPath);
    }
    return results;
  };
  for (const tsPath of collectTsFiles(ownersRoot)) {
    const relJs = relative(ownersRoot, tsPath).replace(/\.ts$/, '.js');
    const jsPath = resolve(generatedDir, relJs);
    mkdirSync(dirname(jsPath), { recursive: true });
    const source = readFileSync(tsPath, 'utf8');
    const executableSource = source
      .replaceAll("'@openfsn/ofsl-runtime'", runtimeUrl)
      .replace(/(\bfrom\s+['"])(\.\.?\/[^'"]+?)(?<!\.js)(['"])/gu, '$1$2.js$3');
    const output = ts.transpileModule(executableSource, {
      compilerOptions: { module: ts.ModuleKind.ES2022, target: ts.ScriptTarget.ES2022 },
    }).outputText;
    writeFileSync(jsPath, output, 'utf8');
  }
  return pathToFileURL(resolve(tempDir, 'network_http.wasm.js')).href;
}
