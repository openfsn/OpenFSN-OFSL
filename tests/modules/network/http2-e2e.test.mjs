// @aiep ofsl-network-plan-0012-v2-17-awslc-llhttp-quic#feature/network-v217-unified-pal
// network_http 真实 HTTP/2 客户端端到端回归测试：覆盖强制 H2、Auto ALPN、强制 H1.1、h2c、同边界多路复用、流式读取、重定向、H1.1 诚实回退与 Browser Fetch HTTP3=4 枚举校验。

import assert from 'node:assert/strict';
import { existsSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';

import {
  buildNetworkNative,
  networkNativeExecutable,
  networkNativeTestTimeout,
  outputOf,
} from './native-cmake.mjs';
import { runCommandResult } from '../../framework/run-command.mjs';
import { cleanupRepoTempDir, mkRepoTempDir } from '../../framework/temp-root.mjs';
import { generateTestPkiBundle } from '../../network_quic/testCerts.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

function startHttp2TestServersWorker(workerData) {
  const workerSource = `
    import { createSecureServer, createServer as createH2cServer } from 'node:http2';
    import { createServer as createHttpsServer } from 'node:https';
    import { parentPort, workerData } from 'node:worker_threads';

    const stats = {
      h2Requests: 0,
      h1OnDualRequests: 0,
      h2cRequests: 0,
      h1OnlyRequests: 0,
      slowSessionIds: [],
      maxConcurrentSlowStreams: 0,
    };

    let nextSessionId = 1;
    let activeSlowStreams = 0;
    const sessionIds = new WeakMap();

    function getSessionId(session) {
      let id = sessionIds.get(session);
      if (id === undefined) {
        id = String(nextSessionId++);
        sessionIds.set(session, id);
      }
      return id;
    }

    function makeStreamChunk(chunkIndex, chunkBytes) {
      const buf = Buffer.allocUnsafe(chunkBytes);
      const base = chunkIndex * chunkBytes;
      for (let i = 0; i < chunkBytes; i += 1) {
        buf[i] = 65 + ((base + i) % 26);
      }
      return buf;
    }

    const tlsH2Server = createSecureServer({
      key: workerData.serverKeyPem,
      cert: workerData.serverCertPem,
      allowHTTP1: true,
      minVersion: 'TLSv1.2',
    }, (req, res) => {
      const isH2 = req.httpVersionMajor === 2;
      if (isH2) stats.h2Requests += 1;
      else stats.h1OnDualRequests += 1;

      const parsedUrl = new URL(req.url || '/', 'https://localhost');
      const pathname = parsedUrl.pathname;
      const reqEcho = typeof req.headers['x-req-echo'] === 'string' ? req.headers['x-req-echo'] : '';
      const sessionId = isH2 && req.stream?.session ? getSessionId(req.stream.session) : 'h1';
      const streamId = isH2 && req.stream ? String(req.stream.id) : '0';

      if (pathname === '/h2-echo') {
        res.writeHead(200, {
          'content-type': 'text/plain',
          'x-proto': isH2 ? 'h2' : 'http1_1',
          'x-server-http-version': req.httpVersion,
          'x-session-id': sessionId,
          'x-stream-id': streamId,
          'x-req-echo': reqEcho,
        });
        res.end(isH2 ? 'h2-tls-ok' : 'h1-tls-ok');
        return;
      }

      if (pathname === '/h2-slow') {
        const id = parsedUrl.searchParams.get('id') ?? '0';
        stats.slowSessionIds.push(sessionId);
        activeSlowStreams += 1;
        if (activeSlowStreams > stats.maxConcurrentSlowStreams) {
          stats.maxConcurrentSlowStreams = activeSlowStreams;
        }
        setTimeout(() => {
          activeSlowStreams -= 1;
          res.writeHead(200, {
            'content-type': 'text/plain',
            'x-proto': isH2 ? 'h2' : 'http1_1',
            'x-server-http-version': req.httpVersion,
            'x-session-id': sessionId,
            'x-stream-id': streamId,
          });
          res.end('slow-' + id);
        }, 120);
        return;
      }

      if (pathname === '/h2-stream') {
        const chunkBytes = 32 * 1024;
        res.writeHead(200, {
          'content-type': 'application/octet-stream',
          'x-proto': isH2 ? 'h2' : 'http1_1',
          'x-stream-chunks': '4',
          'x-custom-integrity': 'ofsl-h2-stream',
        });
        let chunkIndex = 0;
        const pushNext = () => {
          if (chunkIndex >= 4) {
            res.end();
            return;
          }
          res.write(makeStreamChunk(chunkIndex, chunkBytes));
          chunkIndex += 1;
          setTimeout(pushNext, 15);
        };
        pushNext();
        return;
      }

      if (pathname === '/h2-post') {
        const chunks = [];
        req.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
        req.on('end', () => {
          const payload = Buffer.concat(chunks);
          const tag = typeof req.headers['x-upload-tag'] === 'string' ? req.headers['x-upload-tag'] : '';
          res.writeHead(200, {
            'content-type': 'application/octet-stream',
            'x-proto': isH2 ? 'h2' : 'http1_1',
            'x-upload-tag': tag,
          });
          res.end(payload);
        });
        return;
      }

      if (pathname === '/h2-redirect') {
        res.writeHead(302, {
          'location': '/h2-redirect-target',
          'x-hop': 'hop1',
          'content-type': 'text/plain',
        });
        res.end('intermediate-redirect-body');
        return;
      }

      if (pathname === '/h2-redirect-target') {
        res.writeHead(200, {
          'content-type': 'text/plain',
          'x-final': 'h2-yes',
          'x-proto': isH2 ? 'h2' : 'http1_1',
        });
        res.end('h2-redirect-final');
        return;
      }

      res.writeHead(404, { 'content-type': 'text/plain' });
      res.end('not-found');
    });

    const h2cServer = createH2cServer((req, res) => {
      stats.h2cRequests += 1;
      res.writeHead(200, {
        'content-type': 'text/plain',
        'x-proto': 'h2c',
        'x-server-http-version': req.httpVersion,
      });
      res.end('h2c-prior-ok');
    });

    const tlsH1Server = createHttpsServer({
      key: workerData.serverKeyPem,
      cert: workerData.serverCertPem,
      minVersion: 'TLSv1.2',
    }, (_req, res) => {
      stats.h1OnlyRequests += 1;
      res.writeHead(200, {
        'content-type': 'text/plain',
        'connection': 'close',
      });
      res.end('h1-only-ok');
    });

    for (const s of [tlsH2Server, h2cServer, tlsH1Server]) {
      s.on('error', () => {});
      s.on('sessionError', () => {});
      s.on('tlsClientError', () => {});
    }

    await Promise.all([
      new Promise((res) => tlsH2Server.listen(0, '127.0.0.1', res)),
      new Promise((res) => h2cServer.listen(0, '127.0.0.1', res)),
      new Promise((res) => tlsH1Server.listen(0, '127.0.0.1', res)),
    ]);

    parentPort.postMessage({
      type: 'ready',
      tlsH2Port: tlsH2Server.address().port,
      h2cPort: h2cServer.address().port,
      tlsH1Port: tlsH1Server.address().port,
    });

    parentPort.on('message', (msg) => {
      if (msg === 'stats') {
        parentPort.postMessage({ type: 'stats', stats });
      } else if (msg === 'stop') {
        tlsH2Server.close();
        h2cServer.close();
        tlsH1Server.close();
        process.exit(0);
      }
    });
  `;
  const worker = new Worker(workerSource, { eval: true, workerData });
  return {
    worker,
    ready: new Promise((resolveReady, rejectReady) => {
      const onMessage = (msg) => {
        if (msg?.type === 'ready') {
          worker.off('message', onMessage);
          resolveReady(msg);
        }
      };
      worker.on('message', onMessage);
      worker.once('error', rejectReady);
    }),
    getStats: () => new Promise((resolveStats, rejectStats) => {
      const onMessage = (msg) => {
        if (msg?.type === 'stats') {
          worker.off('message', onMessage);
          resolveStats(msg.stats);
        }
      };
      worker.on('message', onMessage);
      worker.once('error', rejectStats);
      worker.postMessage('stats');
    }),
  };
}

test('network_http 真实 HTTP/2 客户端端到端验证（TLS ALPN/强制 H2/H1.1/h2c/多路复用/流式/重定向/回退）', {
  timeout: networkNativeTestTimeout(60_000),
}, async () => {
  const build = buildNetworkNative('network_http');
  assert.equal(build.status, 0, `network_http Native 构建失败：\n${outputOf(build)}`);
  const httpExe = networkNativeExecutable('network_http', 'cpp_test');
  assert.ok(existsSync(httpExe), `缺少 HTTP 测试可执行文件：${httpExe}`);

  const certDir = mkRepoTempDir(repoRoot, ['http2-e2e'], 'cert');
  const pki = generateTestPkiBundle();
  const { worker, ready, getStats } = startHttp2TestServersWorker({
    serverCertPem: pki.serverCertPem,
    serverKeyPem: pki.serverKeyPem,
  });

  try {
    const { tlsH2Port, h2cPort, tlsH1Port } = await ready;
    const caPath = resolve(certDir, 'ca.pem');
    writeFileSync(caPath, pki.caPem, 'utf8');

    const run = runCommandResult(
      httpExe,
      [
        '--http2-e2e',
        String(tlsH2Port),
        String(h2cPort),
        String(tlsH1Port),
        caPath,
      ],
      { cwd: repoRoot, windowsHide: true, timeout: 45_000, maxBuffer: 4 * 1024 * 1024 },
    );
    assert.equal(run.status, 0, `HTTP/2 E2E harness 执行失败：\n${outputOf(run)}`);
    const stdout = run.stdout ?? '';
    for (const marker of [
      'HTTP2_E2E_FORCED_TLS_PASS',
      'HTTP2_E2E_AUTO_ALPN_PASS',
      'HTTP2_E2E_FORCED_H1_PASS',
      'HTTP2_E2E_H2C_PRIOR_PASS',
      'HTTP2_E2E_MULTIPLEX_PASS',
      'HTTP2_E2E_STREAM_AND_POST_PASS',
      'HTTP2_E2E_REDIRECT_PASS',
      'HTTP2_E2E_FALLBACK_H1_HONEST_PASS',
      'NETWORK_HTTP2_NATIVE_E2E_GREEN',
    ]) {
      assert.match(stdout, new RegExp(marker), `缺少验收标记：${marker}`);
    }

    const stats = await getStats();
    assert.ok(stats.h2Requests >= 10, `服务端观测到真实 HTTP/2 请求数量不足：${stats.h2Requests}`);
    assert.ok(stats.h1OnDualRequests >= 1, `双协议服务端未观测到强制 HTTP/1.1 请求：${stats.h1OnDualRequests}`);
    assert.ok(stats.h2cRequests >= 1, `h2c 服务端未观测到先验知识 HTTP/2 请求：${stats.h2cRequests}`);
    assert.ok(stats.h1OnlyRequests >= 1, `纯 HTTP/1.1 服务端未观测到回退请求：${stats.h1OnlyRequests}`);
    assert.equal(stats.slowSessionIds.length, 4, '并发多路复用应收到 4 个慢请求');
    assert.equal(
      new Set(stats.slowSessionIds).size,
      1,
      `同安全边界 4 路并发请求应共享唯一 HTTP/2 session，实际 session 列表=${JSON.stringify(stats.slowSessionIds)}`,
    );
    assert.ok(
      stats.maxConcurrentSlowStreams >= 2,
      `服务端未观测到单条 HTTP/2 连接并发多流，maxConcurrentSlowStreams=${stats.maxConcurrentSlowStreams}`,
    );
  } finally {
    worker.postMessage('stop');
    await worker.terminate();
    cleanupRepoTempDir(repoRoot, certDir);
  }
});

test('browserNetworkHttpHelpers parseOpts 正确识别 HTTP3=4 枚举并按浏览器能力边界返回 NOT_SUPPORTED(-5)', async () => {
  const { parseOpts, VERSION_AUTO, VERSION_H1, VERSION_H2, VERSION_H3 } = await import(
    '@openfsn/ofsl-runtime/browserNetworkHttpHelpers.js'
  );
  assert.equal(VERSION_AUTO, 1);
  assert.equal(VERSION_H1, 2);
  assert.equal(VERSION_H2, 3);
  assert.equal(VERSION_H3, 4);

  const autoOpts = parseOpts({ version: VERSION_AUTO }, false, 16 * 1024 * 1024);
  assert.equal(autoOpts.provider, 3);

  for (const locked of [VERSION_H1, VERSION_H2, VERSION_H3]) {
    assert.throws(
      () => parseOpts({ version: locked }, false, 16 * 1024 * 1024),
      (error) => error?.code === -5 && error?.name === 'OFSN_ERR_NOT_SUPPORTED',
      `浏览器 Fetch Provider 对合法锁定版本 ${locked} 必须返回 OFSN_ERR_NOT_SUPPORTED(-5)`,
    );
  }

  for (const invalid of [0, 5, 99]) {
    assert.throws(
      () => parseOpts({ version: invalid }, false, 16 * 1024 * 1024),
      (error) => error?.code === -2 && error?.name === 'OFSN_ERR_INVALID_ARG',
      `浏览器 Fetch Provider 对非法版本枚举 ${invalid} 必须返回 OFSN_ERR_INVALID_ARG(-2)`,
    );
  }
});
