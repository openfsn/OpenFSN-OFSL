// @aiep ofsl-plan-0017-v225-media-and-release-closure#feature/v225-wave1c-cache-observability
// cache 与 observability 模块真实 Web/WASM + TS SDK 端到端 P5 同向量验收测试：
// 加载已物化 Web SDK 产物，验证 cache 租户隔离、容量硬顶、LRU/TTL 驱逐与 ownerCleanup，
// 以及 observability Metrics 基数硬顶与脱敏、Stacktrace 截断/路径/ASLR 隐藏、W3C Trace Context 与 ownerCleanup。
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { loadOfslWasm, OFSLError } from '@openfsn/ofsl-runtime';

import { readRepositoryVersion } from '../../scripts/lib/ofsl-contract-utils.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const repositoryVersion = readRepositoryVersion({ sourceRoot: repoRoot });
const webModulesRoot = resolve(repoRoot, `dist/web/dev-${repositoryVersion}/openfsn_modules/openfsn`);
const utf8Encoder = new TextEncoder();

const OFSN_ERR_NOT_INITIALIZED = -4;
const OFSN_ERR_RESOURCE_EXHAUSTED = -6;
const OFSN_ERR_PERMISSION_DENIED = -9;
const OFSN_CACHE_ERR_OPTIONS_INVALID = -71002;
const OFSN_OBSERVABILITY_ERR_INVALID_LABEL = -72003;
const OFSN_OBSERVABILITY_ERR_INVALID_VALUE = -72004;
const OFSN_OBSERVABILITY_ERR_INVALID_TRACE_HEADER = -72005;

function resolveWebModuleUrl(relativePath) {
  const fullPath = resolve(webModulesRoot, relativePath);
  assert.ok(existsSync(fullPath), `缺少已物化 Web SDK/WASM 产物：${fullPath}`);
  return pathToFileURL(fullPath);
}

async function importWebSdk(relativePath) {
  return import(resolveWebModuleUrl(relativePath).href);
}

async function expectOfslError(promise, expectedCode, label) {
  await assert.rejects(
    promise,
    (error) => {
      assert.ok(error instanceof OFSLError, `${label} 必须抛出 OFSLError，实际：${String(error)}`);
      assert.equal(
        error.code,
        expectedCode,
        `${label} 错误码不匹配（预期 ${expectedCode}，实际 ${error.code}：${error.message}）`,
      );
      return true;
    },
    `${label} 未按预期拒绝`,
  );
}

function invokeOwnerCleanup(wasmMod, symbol) {
  const fn = wasmMod.getExport(symbol);
  assert.equal(typeof fn, 'function', `WASM 缺少 ownerCleanup 导出：${symbol}`);
  const callArgs = fn.length > 0 ? new Array(fn.length).fill(0) : [];
  assert.equal(fn(...callArgs), 0, `${symbol} 首次调用必须返回 OFSN_OK (0)`);
  assert.equal(fn(...callArgs), 0, `${symbol} 二次调用必须幂等返回 OFSN_OK (0)`);
}

function sleepMs(ms) {
  return new Promise((resolveTimer) => {
    setTimeout(resolveTimer, ms);
  });
}

test('用例 1：cache WASM + TS SDK 租户隔离、容量硬顶、LRU/TTL 驱逐与 ownerCleanup P5 同向量', {
  timeout: 60_000,
}, async () => {
  const { CacheRef } = await importWebSdk('ofsl-cache/js/Cache.js');
  const cacheWasm = await loadOfslWasm('cache', {
    binaryUnit: 'ofsl_cache',
    defaultModuleUrl: resolveWebModuleUrl('ofsl-cache/wasm/ofsl_cache.wasm.js'),
  });

  const contexts = [];
  const createCtx = async (perms) => {
    const ctx = await cacheWasm.createContext(perms);
    contexts.push(ctx);
    return ctx;
  };

  try {
    const emptyCtx = await createCtx([]);
    const onlyAccessCtx = await createCtx(['cache.access']);
    const aliceRtACtx = await createCtx(['cache.access', 'cache.tenant.alice', 'cache.runtime.rt-a']);
    const aliceRtBCtx = await createCtx(['cache.access', 'cache.tenant.alice', 'cache.runtime.rt-b']);
    const bobRtACtx = await createCtx(['cache.access', 'cache.tenant.bob', 'cache.runtime.rt-a']);
    const aliceNoRtCtx = await createCtx(['cache.access', 'cache.tenant.alice']);

    const baseOpts = {
      namespaceId: 'wasm-iso',
      principalId: 'alice',
      runtimeId: 'rt-a',
      maxEntries: null,
      maxBytes: null,
      defaultTtlMs: null,
    };

    // 1.1 缺权、缺租户或运行时作用域及跨主体打开必须拒止 -9（B-2 彻底废除 Opt-In）。
    await expectOfslError(CacheRef.open(emptyCtx, baseOpts), OFSN_ERR_PERMISSION_DENIED, '无权限 open');
    await expectOfslError(CacheRef.open(onlyAccessCtx, baseOpts), OFSN_ERR_PERMISSION_DENIED, '缺 tenant/runtime scope open');
    await expectOfslError(CacheRef.open(aliceNoRtCtx, baseOpts), OFSN_ERR_PERMISSION_DENIED, 'B-2 缺 runtime scope open 必拒');
    await expectOfslError(CacheRef.open(bobRtACtx, baseOpts), OFSN_ERR_PERMISSION_DENIED, '跨 principalId open');
    await expectOfslError(CacheRef.open(aliceRtBCtx, baseOpts), OFSN_ERR_PERMISSION_DENIED, '跨 runtimeId open');

    // 1.2 容量硬上限超限拒 RESOURCE_EXHAUSTED (-6)，零容量拒 OPTIONS_INVALID (-71002)。
    await expectOfslError(
      CacheRef.open(aliceRtACtx, { ...baseOpts, maxEntries: 10001 }),
      OFSN_ERR_RESOURCE_EXHAUSTED,
      'maxEntries > 10000 超硬限',
    );
    await expectOfslError(
      CacheRef.open(aliceRtACtx, { ...baseOpts, maxBytes: 67108865n }),
      OFSN_ERR_RESOURCE_EXHAUSTED,
      'maxBytes > 64 MiB 超硬限',
    );
    await expectOfslError(
      CacheRef.open(aliceRtACtx, { ...baseOpts, maxEntries: 0 }),
      OFSN_CACHE_ERR_OPTIONS_INVALID,
      'maxEntries == 0 非法配置',
    );

    // 1.3 跨 principalId / runtimeId 强租户隔离与 B-3 越权 close 拒止。
    const isoCache = await CacheRef.open(aliceRtACtx, { ...baseOpts, maxEntries: 4, maxBytes: 16n });
    await isoCache.set(aliceRtACtx, 'secret', utf8Encoder.encode('top-secret'), null);

    // 单条 keyLen+valueLen 超出实例 maxBytes 拒 RESOURCE_EXHAUSTED (-6)。
    await expectOfslError(
      isoCache.set(aliceRtACtx, 'oversize', new Uint8Array(17).fill(0xab), null),
      OFSN_ERR_RESOURCE_EXHAUSTED,
      '单条超实例 maxBytes',
    );

    await expectOfslError(isoCache.get(bobRtACtx, 'secret'), OFSN_ERR_PERMISSION_DENIED, '跨 principalId get');
    await expectOfslError(isoCache.get(aliceRtBCtx, 'secret'), OFSN_ERR_PERMISSION_DENIED, '跨 runtimeId get');
    await expectOfslError(
      isoCache.set(bobRtACtx, 'secret', utf8Encoder.encode('hijack'), null),
      OFSN_ERR_PERMISSION_DENIED,
      '跨 principalId set',
    );
    await expectOfslError(isoCache.has(aliceRtBCtx, 'secret'), OFSN_ERR_PERMISSION_DENIED, '跨 runtimeId has');
    await expectOfslError(isoCache.remove(bobRtACtx, 'secret'), OFSN_ERR_PERMISSION_DENIED, '跨 principalId remove');
    await expectOfslError(isoCache.clear(aliceRtBCtx), OFSN_ERR_PERMISSION_DENIED, '跨 runtimeId clear');
    await expectOfslError(isoCache.stats(bobRtACtx), OFSN_ERR_PERMISSION_DENIED, '跨 principalId stats');
    await expectOfslError(isoCache.close(bobRtACtx), OFSN_ERR_PERMISSION_DENIED, 'B-3 租户 B 越权 close 拒止');
    await expectOfslError(isoCache.close(aliceRtBCtx), OFSN_ERR_PERMISSION_DENIED, 'B-3 跨 runtimeId 越权 close 拒止');
    const stillAlive = await isoCache.get(aliceRtACtx, 'secret');
    assert.equal(stillAlive.found, true, 'B-3 越权 close 被拒后原句柄依然完好可读');
    await isoCache.close(aliceRtACtx);

    // 1.4 O(1) LRU 驱逐、M-1 keyLen 计费、remove、clear、TTL 惰性过期、m-4 过期 remove 与 close 幂等。
    const lruCache = await CacheRef.open(aliceRtACtx, {
      namespaceId: 'wasm-lru',
      principalId: 'alice',
      runtimeId: 'rt-a',
      maxEntries: 3,
      maxBytes: 1024n,
      defaultTtlMs: null,
    });
    await lruCache.set(aliceRtACtx, 'k1', utf8Encoder.encode('val1'), null);
    await lruCache.set(aliceRtACtx, 'k2', utf8Encoder.encode('val2'), null);
    await lruCache.set(aliceRtACtx, 'k3', utf8Encoder.encode('val3'), null);

    // 命中 k1 将其升为 MRU，使 k2 成为 LRU 尾部。
    const hit1 = await lruCache.get(aliceRtACtx, 'k1');
    assert.equal(hit1.found, true);
    assert.equal(hit1.valueBase64, Buffer.from('val1').toString('base64'));
    assert.equal(hit1.sizeBytes, 4n);
    assert.equal(hit1.remainingTtlMs, null);

    // 写入第 4 条 k4 触发驱逐 k2。
    await lruCache.set(aliceRtACtx, 'k4', utf8Encoder.encode('val4'), null);
    assert.equal(await lruCache.has(aliceRtACtx, 'k2'), false, 'LRU 必须精确驱逐 k2');
    assert.equal(await lruCache.has(aliceRtACtx, 'k1'), true, '热点 k1 必须保留');

    const statsAfterEvict = await lruCache.stats(aliceRtACtx);
    assert.equal(statsAfterEvict.entries, 3n);
    // M-1：计入 keyLen + valueLen -> 3 * (2 + 4) = 18 B
    assert.equal(statsAfterEvict.usedBytes, 18n);
    assert.equal(statsAfterEvict.maxEntries, 3n);
    assert.equal(statsAfterEvict.maxBytes, 1024n);
    assert.equal(statsAfterEvict.hits, 1n);
    assert.equal(statsAfterEvict.evictions, 1n);

    assert.equal(await lruCache.remove(aliceRtACtx, 'k3'), true, '首次移除 k3 返回 true');
    assert.equal(await lruCache.remove(aliceRtACtx, 'k3'), false, '重复移除 k3 返回 false');

    await lruCache.clear(aliceRtACtx);
    const statsAfterClear = await lruCache.stats(aliceRtACtx);
    assert.equal(statsAfterClear.entries, 0n);
    assert.equal(statsAfterClear.usedBytes, 0n);

    // TTL 过期验证 + m-4 过期 remove 返回 false 并递增 expiredEvictions。
    await lruCache.set(aliceRtACtx, 'ttlKey', utf8Encoder.encode('ephemeral'), 40n);
    const beforeExp = await lruCache.get(aliceRtACtx, 'ttlKey');
    assert.equal(beforeExp.found, true, 'TTL 到期前必须命中');
    assert.notEqual(beforeExp.remainingTtlMs, null, 'TTL 条目必须返回 remainingTtlMs');
    await sleepMs(80);
    const afterExp = await lruCache.get(aliceRtACtx, 'ttlKey');
    assert.equal(afterExp.found, false, 'TTL 到期后必须惰性驱逐未命中');
    await lruCache.set(aliceRtACtx, 'ttlRem', utf8Encoder.encode('ephemeral'), 35n);
    await sleepMs(75);
    assert.equal(await lruCache.remove(aliceRtACtx, 'ttlRem'), false, 'm-4 remove 过期条目必须返回 false');
    const statsAfterExp = await lruCache.stats(aliceRtACtx);
    assert.equal(statsAfterExp.expiredEvictions, 2n, '统计必须记录 expiredEvictions=2');

    await lruCache.close(aliceRtACtx);
    await lruCache.close(aliceRtACtx);
    await expectOfslError(lruCache.has(aliceRtACtx, 'k1'), OFSN_ERR_NOT_INITIALIZED, 'close 后旧句柄失效');

    // 1.5 B-1 多活跃句柄下调用 ownerCleanup() === 0 回收残留句柄且幂等。
    const leakedCaches = [];
    for (let i = 0; i < 4; i += 1) {
      const c = await CacheRef.open(aliceRtACtx, baseOpts);
      await c.set(aliceRtACtx, `leak-${i}`, utf8Encoder.encode('data'), null);
      leakedCaches.push(c);
    }
    invokeOwnerCleanup(cacheWasm, 'ofsn_cache_owner_cleanup');
    for (const leaked of leakedCaches) {
      await expectOfslError(
        leaked.get(aliceRtACtx, 'leak-0'),
        OFSN_ERR_NOT_INITIALIZED,
        'ownerCleanup 后残留 CacheRef 句柄必须失效',
      );
    }
  } finally {
    for (const ctx of contexts) {
      await ctx.destroy();
    }
  }
});

test('用例 2：observability WASM + TS SDK Metrics 基数硬顶与脱敏、Stacktrace 脱敏、W3C Trace Context 与 ownerCleanup', {
  timeout: 60_000,
}, async () => {
  const { MetricsRegistryRef, Observability } = await importWebSdk('ofsl-observability/js/Observability.js');
  const obsWasm = await loadOfslWasm('observability', {
    binaryUnit: 'ofsl_observability',
    defaultModuleUrl: resolveWebModuleUrl('ofsl-observability/wasm/ofsl_observability.wasm.js'),
  });

  // 2.1 MetricsRegistryRef：maxLabelCardinality 硬顶、负值拒止、CRLF/ANSI/凭据脱敏与 exportMetrics。
  await expectOfslError(
    MetricsRegistryRef.createRegistry({ namespaceId: 'svc', maxLabelCardinality: 1025, maxSeries: null }),
    OFSN_ERR_RESOURCE_EXHAUSTED,
    'maxLabelCardinality > 1024 拒 RESOURCE_EXHAUSTED',
  );

  const reg = await MetricsRegistryRef.createRegistry({
    namespaceId: 'svc',
    maxLabelCardinality: 1024,
    maxSeries: null,
  });

  for (let i = 0; i < 1024; i += 1) {
    await reg.recordCounter('http_requests_total', 1.0, [{ key: 'bucket_id', value: `v_${i}` }]);
  }
  await expectOfslError(
    reg.recordCounter('http_requests_total', 1.0, [{ key: 'bucket_id', value: 'v_1024' }]),
    OFSN_ERR_RESOURCE_EXHAUSTED,
    '第 1025 个标签基数超限拒 RESOURCE_EXHAUSTED',
  );
  // 既有标签组合继续累加仍成功。
  await reg.recordCounter('http_requests_total', 2.5, [{ key: 'bucket_id', value: 'v_0' }]);

  // 负 counter 拒止。
  await expectOfslError(
    reg.recordCounter('http_requests_total', -0.5, null),
    OFSN_OBSERVABILITY_ERR_INVALID_VALUE,
    '负 counter 拒止',
  );

  // M-4：拒 __ 前缀与 Histogram 拒 le 保留键。
  await expectOfslError(
    reg.recordCounter('http_requests_total', 1.0, [{ key: '__name__', value: 'evil' }]),
    OFSN_OBSERVABILITY_ERR_INVALID_LABEL,
    'M-4 拒绝 __ 前缀标签键',
  );
  await expectOfslError(
    reg.recordHistogram('latency_sec', 0.25, [{ key: 'le', value: '0.5' }]),
    OFSN_OBSERVABILITY_ERR_INVALID_LABEL,
    'M-4 Histogram 拒绝 le 保留键',
  );

  // CRLF / ANSI / C1 / BiDi / B-4 凭据脱敏 + Gauge/Histogram 导出。
  await reg.recordGauge('active_sessions', 42.0, [
    { key: 'route', value: '/login\r\n# TYPE evil counter\u001b[31m\u009b31m\u202e Authorization: Bearer sk_live_SECRET123 password = MyPass123 access_token=atk_999' },
  ]);
  await reg.recordHistogram('latency_sec', 0.25, null);
  await reg.recordHistogram('latency_sec', 1.5, null);

  const exported = await reg.exportMetrics();
  assert.equal(exported.includes('\r'), false, 'exportMetrics 严禁含 CR');
  assert.equal(exported.includes('\u001b'), false, 'exportMetrics 严禁含 ANSI ESC');
  assert.equal(exported.includes('\u009b'), false, 'M-3 exportMetrics 严禁含 C1 CSI');
  assert.equal(exported.includes('\u202e'), false, 'M-3 exportMetrics 严禁含 BiDi RLO');
  assert.equal(exported.includes('sk_live_SECRET123'), false, 'B-4 exportMetrics 必须脱敏 Authorization Bearer 令牌');
  assert.ok(exported.includes('Authorization: Bearer <redacted>'), 'B-4 exportMetrics 保留方案名并替换真实令牌');
  assert.equal(exported.includes('MyPass123'), false, 'exportMetrics 必须脱敏 password');
  assert.equal(exported.includes('atk_999'), false, 'B-4 exportMetrics 必须脱敏复合键 access_token');
  assert.ok(exported.includes('<redacted>'), 'exportMetrics 必须包含 <redacted> 脱敏标记');
  assert.ok(exported.includes('svc_active_sessions{'), 'exportMetrics 必须包含 namespace 前缀');
  assert.ok(exported.includes('svc_latency_sec_count 2\n'), 'exportMetrics 必须包含 Histogram count=2');

  await reg.destroyRegistry();
  await reg.destroyRegistry();
  await expectOfslError(reg.exportMetrics(), OFSN_ERR_NOT_INITIALIZED, 'destroyRegistry 后旧句柄失效');

  // 2.2 Stacktrace 64 帧硬顶截断、Windows(含空格用户名)/UNC/POSIX 脱敏、ASLR <redacted-addr>、B-4 凭据全模式与 4096B 单帧上限。
  const rawLines = [
    'Error: panic Authorization: Bearer sk_live_SECRET123 {"password": "JsonSecret9", "api_key": "sk-json-123"} x-api-key: xak_666 \u001b[31m\u202eboom\u001b[0m',
    '    at parse (C:\\Users\\John Doe\\projects\\ofsl\\core.cpp:42) [0x7ff6a1234560]',
    '    at remote (\\\\corp-fs01\\finance-secret\\src\\pay.cpp:88) (/home/bob/work/server.cpp:99) +0x00007fff98765432',
    '    at dispatch (/Users/carol/dev/app.cpp:17) Bearer eyJ_secret_token api_key=ak_prod_999',
    `    at huge_frame ${'中'.repeat(1600)}`,
  ];
  for (let i = 5; i < 80; i += 1) {
    rawLines.push(`    at frame_${i} (mod.cpp:${i}) 0x00abcdef`);
  }
  const rawStack = `${rawLines.join('\n')}\n`;

  await expectOfslError(
    Observability.sanitizeStacktrace(rawStack, {
      maxFrames: 65,
      redactAddresses: true,
      redactUserPaths: true,
      redactSecrets: true,
    }),
    OFSN_ERR_RESOURCE_EXHAUSTED,
    'maxFrames > 64 拒 RESOURCE_EXHAUSTED',
  );

  const sanitized = await Observability.sanitizeStacktrace(rawStack, null);
  assert.equal(sanitized.frames.length, 64, '默认截断硬顶必须为 64 帧');
  assert.equal(sanitized.totalFrames, 80);
  assert.equal(sanitized.droppedFrames, 16);
  assert.equal(sanitized.truncated, true);
  assert.ok(sanitized.redactedAddressCount >= 3);
  assert.ok(sanitized.redactedPathCount >= 4);
  assert.ok(sanitized.redactedSecretCount >= 6);
  assert.ok(utf8Encoder.encode(sanitized.frames[4]).byteLength <= 4096, 'M-5 单帧字节长度必须 <= 4096 B');

  const joinedFrames = sanitized.frames.join('\n');
  for (const forbidden of [
    'John', 'Doe', 'corp-fs01', 'finance-secret', 'bob', 'carol',
    '0x7ff6a1234560', '0x00007fff98765432', '0x00abcdef',
    'sk_live_SECRET123', 'JsonSecret9', 'sk-json-123', 'xak_666',
    'eyJ_secret_token', 'ak_prod_999',
    '\u001b', '\u202e',
  ]) {
    assert.equal(joinedFrames.includes(forbidden), false, `脱敏堆栈严禁残留：${forbidden}`);
  }
  assert.ok(joinedFrames.includes('<user-home>'), '脱敏堆栈必须含 <user-home>');
  assert.ok(joinedFrames.includes('<unc-path>'), 'M-5 脱敏堆栈必须含 <unc-path>');
  assert.ok(joinedFrames.includes('<redacted-addr>'), '脱敏堆栈必须含 <redacted-addr>');
  assert.ok(joinedFrames.includes('Authorization: Bearer <redacted>'), 'B-4 脱敏堆栈保留方案名并替换真实令牌');

  // 2.3 W3C Trace Context traceparent / tracestate 正负全用例。
  const validTp = '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01';
  const tpInfo = await Observability.parseTraceParent(validTp);
  assert.deepEqual(tpInfo, {
    version: '00',
    traceId: '4bf92f3577b34da6a3ce929d0e0e4736',
    parentId: '00f067aa0ba902b7',
    traceFlags: '01',
    sampled: true,
  });

  const formattedSampled = await Observability.formatTraceParent(
    '4bf92f3577b34da6a3ce929d0e0e4736',
    '00f067aa0ba902b7',
    true,
  );
  assert.equal(formattedSampled, validTp);
  const formattedUnsampled = await Observability.formatTraceParent(
    '4bf92f3577b34da6a3ce929d0e0e4736',
    '00f067aa0ba902b7',
    false,
  );
  assert.equal(formattedUnsampled, '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-00');

  const badTraceParents = [
    '00-00000000000000000000000000000000-00f067aa0ba902b7-01',
    '00-4bf92f3577b34da6a3ce929d0e0e4736-0000000000000000-01',
    'ff-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01',
    '01-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01',
    '00-4BF92F3577B34DA6A3CE929D0E0E4736-00f067aa0ba902b7-01',
    '00-4bf92f3577b34da6a3ce929d0e0e473g-00f067aa0ba902b7-01',
    '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01\r\n',
    ' 00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01',
  ];
  for (const bad of badTraceParents) {
    await expectOfslError(
      Observability.parseTraceParent(bad),
      OFSN_OBSERVABILITY_ERR_INVALID_TRACE_HEADER,
      `非法 traceparent 必拒 (${JSON.stringify(bad)})`,
    );
  }

  const tsGood = await Observability.sanitizeTraceState(
    'rojo=00f067aa0ba902b7, tenant1@congo=t61rcWkgMzE, auth_token=my_secret_99, basic_hdr=v1, api-key=v2, user_jwt=v3, session_cookie=v4',
  );
  assert.equal(tsGood.droppedCount, 5);
  assert.equal(tsGood.header, 'rojo=00f067aa0ba902b7,tenant1@congo=t61rcWkgMzE');
  assert.equal(tsGood.entries.length, 2);
  assert.equal(JSON.stringify(tsGood).includes('my_secret_99'), false);

  const ts33 = Array.from({ length: 33 }, (_, i) => `k${i}=v`).join(',');
  const badTraceStates = [
    ['CRLF 注入', 'rojo=1\r\nX-Injected: yes'],
    ['ANSI 注入', 'rojo=\u001b[31m1'],
    ['>32 项', ts33],
    ['>512 B', `a=${'x'.repeat(520)}`],
    ['重复键', 'rojo=1,rojo=2'],
    ['大写非法键', 'INVALID=1'],
  ];
  for (const [label, badState] of badTraceStates) {
    await expectOfslError(
      Observability.sanitizeTraceState(badState),
      OFSN_OBSERVABILITY_ERR_INVALID_TRACE_HEADER,
      `非法 tracestate 必拒 (${label})`,
    );
  }

  // 2.4 B-1 多活跃句柄下 ownerCleanup() === 0 回收残留 MetricsRegistryRef 句柄且幂等。
  const leakedRegs = [];
  for (let i = 0; i < 4; i += 1) {
    const r = await MetricsRegistryRef.createRegistry(null);
    await r.recordCounter(`leaked_hits_${i}`, 1.0, null);
    leakedRegs.push(r);
  }
  invokeOwnerCleanup(obsWasm, 'ofsn_observability_owner_cleanup');
  for (const leakedReg of leakedRegs) {
    await expectOfslError(
      leakedReg.exportMetrics(),
      OFSN_ERR_NOT_INITIALIZED,
      'ownerCleanup 后残留 MetricsRegistryRef 句柄必须失效',
    );
  }
});

test('用例 3（M-6 / SEC-19）：真实 WASM32 模块导出 ofsn_calloc 32 位乘法溢出安全返回 nullptr (0)', {
  timeout: 60_000,
}, async () => {
  const modules = [
    await loadOfslWasm('cache', {
      binaryUnit: 'ofsl_cache',
      defaultModuleUrl: resolveWebModuleUrl('ofsl-cache/wasm/ofsl_cache.wasm.js'),
    }),
    await loadOfslWasm('observability', {
      binaryUnit: 'ofsl_observability',
      defaultModuleUrl: resolveWebModuleUrl('ofsl-observability/wasm/ofsl_observability.wasm.js'),
    }),
  ];

  for (const wasmMod of modules) {
    const ofsnCalloc = wasmMod.getExport('ofsn_calloc');
    const ofsnFree = wasmMod.getExport('ofsn_free');
    assert.equal(typeof ofsnCalloc, 'function', `${wasmMod.moduleName} WASM 必须真实导出 ofsn_calloc`);
    assert.equal(typeof ofsnFree, 'function', `${wasmMod.moduleName} WASM 必须真实导出 ofsn_free`);

    // 真实 WASM32（sizeof(size_t)==4）下 0x40000001 * 4 = 0x1_0000_0004、0x10000 * 0x10000 = 0x1_0000_0000，
    // 均必须由 RuntimeAllocator::allocateZeroed 拦截并安全返回 0（nullptr）。
    assert.equal(Number(ofsnCalloc(0x40000001n, 4n)), 0, `${wasmMod.moduleName} WASM32 ofsn_calloc(0x40000001, 4) 必返 0`);
    assert.equal(Number(ofsnCalloc(0x10000n, 0x10000n)), 0, `${wasmMod.moduleName} WASM32 ofsn_calloc(0x10000, 0x10000) 必返 0`);
    assert.equal(Number(ofsnCalloc(0xffffffffn, 0xffffffffn)), 0, `${wasmMod.moduleName} WASM32 ofsn_calloc 64 位溢出必返 0`);

    // 正例：合法小分配返回非 0 指针且零初始化，并经 ofsn_free 正确释放。
    const validPtr = Number(ofsnCalloc(4n, 16n));
    assert.ok(validPtr > 0, `${wasmMod.moduleName} WASM32 ofsn_calloc(4, 16) 必须返回有效非零指针`);
    ofsnFree(validPtr);
  }
});
