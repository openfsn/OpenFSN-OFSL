// @aiep ofsl-network-plan-0012-v2-17-awslc-llhttp-quic#feature/network-v217-unified-pal
// HTTP/HTTPS 与 WebSocket/WSS AWS-LC TLS/mTLS + Pinning + connectAddress/sniHostname + SSRF 真实端到端测试。

import assert from 'node:assert/strict';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';

import { resolveOfslOutputLayoutBinding } from '../../../scripts/lib/ofsl-output-layout.mjs';
import { resolveNativeCmakeBuildTimeout } from '../../../scripts/native/native-build-timeout.mjs';
import { runCommandResult } from '../../framework/run-command.mjs';
import { generateTestPkiBundle } from '../../network_quic/testCerts.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

function outputOf(result) {
  return `${result?.stdout ?? ''}\n${result?.stderr ?? ''}`;
}

function startHttpsAndWssWorker(workerData) {
  const workerSource = `
    import { createHash } from 'node:crypto';
    import { createServer as createHttpsServer } from 'node:https';
    import { parentPort, workerData } from 'node:worker_threads';

    const server = createHttpsServer({
      key: workerData.serverKeyPem,
      cert: workerData.serverCertPem,
      ca: workerData.caPem,
      requestCert: true,
      rejectUnauthorized: true,
      minVersion: 'TLSv1.2',
    }, (req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/plain', 'Connection': 'close' });
      res.end('http-mtls-ok');
    });

    server.on('upgrade', (req, socket) => {
      socket.on('error', () => {});
      const key = req.headers['sec-websocket-key'];
      const accept = createHash('sha1')
        .update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11')
        .digest('base64');
      socket.write(
        'HTTP/1.1 101 Switching Protocols\\r\\n'
        + 'Upgrade: websocket\\r\\n'
        + 'Connection: Upgrade\\r\\n'
        + 'Sec-WebSocket-Accept: ' + accept + '\\r\\n\\r\\n'
      );
      let buf = Buffer.alloc(0);
      socket.on('data', (chunk) => {
        buf = Buffer.concat([buf, chunk]);
        while (buf.length >= 2) {
          const opcode = buf[0] & 0x0f;
          const masked = (buf[1] & 0x80) !== 0;
          let len = buf[1] & 0x7f;
          let offset = 2;
          if (len === 126) {
            if (buf.length < 4) return;
            len = buf.readUInt16BE(2);
            offset = 4;
          } else if (len === 127) {
            return;
          }
          const maskLen = masked ? 4 : 0;
          if (buf.length < offset + maskLen + len) return;
          const payload = Buffer.from(buf.subarray(offset + maskLen, offset + maskLen + len));
          if (masked) {
            const mask = buf.subarray(offset, offset + 4);
            for (let i = 0; i < payload.length; i += 1) payload[i] ^= mask[i & 3];
          }
          buf = buf.subarray(offset + maskLen + len);
          if (opcode === 0x8) {
            socket.end(Buffer.from([0x88, 0x00]));
            return;
          }
          if (opcode === 0x1 && payload.toString('utf8') === 'ws-ping') {
            const reply = Buffer.from('ws-pong', 'utf8');
            socket.write(Buffer.concat([Buffer.from([0x81, reply.length]), reply]));
          }
        }
      });
    });

    server.on('connection', (s) => s.on('error', () => {}));
    server.on('tlsClientError', () => {});
    server.on('error', () => {});
    await new Promise((res) => server.listen(0, '127.0.0.1', res));
    parentPort.postMessage({ ready: true, port: server.address().port });
    parentPort.on('message', (msg) => {
      if (msg === 'stop') {
        server.close();
        process.exit(0);
      }
    });
  `;
  const worker = new Worker(workerSource, { eval: true, workerData });
  return {
    worker,
    ready: new Promise((resolveReady, rejectReady) => {
      worker.once('message', (msg) => resolveReady(msg));
      worker.once('error', rejectReady);
    }),
  };
}

test('network_http 与 network_websocket AWS-LC TLS/mTLS + Pinning + connectAddress + SSRF 端到端验证', {
  timeout: resolveNativeCmakeBuildTimeout() * 2 + 60_000,
}, async () => {
  for (const mod of ['network_http', 'network_websocket']) {
    const build = runCommandResult(
      process.execPath,
      [
        resolve(repoRoot, 'scripts', 'native', 'build-module-native.mjs'),
        '--module', mod,
        '--enable-network-native-provider-migration',
      ],
      {
        cwd: repoRoot,
        windowsHide: true,
        timeout: resolveNativeCmakeBuildTimeout(),
        maxBuffer: 16 * 1024 * 1024,
      },
    );
    assert.equal(build.status, 0, `${mod} Native 构建失败：\n${outputOf(build)}`);
  }

  const { paths } = resolveOfslOutputLayoutBinding({ sourceRoot: repoRoot });
  const ext = process.platform === 'win32' ? '.exe' : '';
  const httpExe = resolve(paths.libraries, 'native', 'network_http', `network_http_cpp_test${ext}`);
  const wsExe = resolve(paths.libraries, 'native', 'network_websocket', `network_websocket_cpp_test${ext}`);
  assert.ok(existsSync(httpExe), `缺少 HTTP 测试可执行文件：${httpExe}`);
  assert.ok(existsSync(wsExe), `缺少 WebSocket 测试可执行文件：${wsExe}`);

  const certDir = resolve(repoRoot, 'temp', `network-http-ws-tls-e2e-${process.pid}`);
  mkdirSync(certDir, { recursive: true });
  const pki = generateTestPkiBundle();
  const { worker, ready } = startHttpsAndWssWorker({
    caPem: pki.caPem,
    serverCertPem: pki.serverCertPem,
    serverKeyPem: pki.serverKeyPem,
  });

  try {
    const { port } = await ready;
    const caPath = resolve(certDir, 'ca.pem');
    const clientCertPath = resolve(certDir, 'client-cert.pem');
    const clientKeyPath = resolve(certDir, 'client-key.pem');
    writeFileSync(caPath, pki.caPem, 'utf8');
    writeFileSync(clientCertPath, pki.clientCertPem, 'utf8');
    writeFileSync(clientKeyPath, pki.clientKeyPem, 'utf8');

    const httpRun = runCommandResult(
      httpExe,
      [
        '--tls-ssrf',
        String(port),
        caPath,
        clientCertPath,
        clientKeyPath,
        pki.serverCertSha256Hex,
        pki.serverSpkiSha256Base64,
      ],
      { cwd: repoRoot, windowsHide: true, timeout: 30_000, maxBuffer: 4 * 1024 * 1024 },
    );
    assert.equal(httpRun.status, 0, `HTTP TLS/SSRF 执行失败：\n${outputOf(httpRun)}`);
    assert.match(httpRun.stdout ?? '', /NETWORK_HTTP_V217_TLS_SSRF_GREEN/);

    const wsRun = runCommandResult(
      wsExe,
      [
        '--wss-tls-ssrf',
        String(port),
        caPath,
        clientCertPath,
        clientKeyPath,
        pki.serverCertSha256Hex,
        pki.serverSpkiSha256Base64,
      ],
      { cwd: repoRoot, windowsHide: true, timeout: 30_000, maxBuffer: 4 * 1024 * 1024 },
    );
    assert.equal(wsRun.status, 0, `WebSocket WSS/SSRF 执行失败：\n${outputOf(wsRun)}`);
    assert.match(wsRun.stdout ?? '', /NETWORK_WEBSOCKET_V217_TLS_SSRF_GREEN/);
  } finally {
    worker.postMessage('stop');
    await worker.terminate();
    rmSync(certDir, { recursive: true, force: true });
  }
});
