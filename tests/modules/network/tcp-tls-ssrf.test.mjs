// @aiep ofsl-network-plan-0012-v2-17-awslc-llhttp-quic#feature/network-v217-unified-pal
// network_tcp Windows Native AWS-LC TLS/mTLS + 双 Pin + UDS + SSRF 真实端到端测试。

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

function startTlsAndPipeWorker(workerData) {
  const workerSource = `
    import { createServer as createNetServer } from 'node:net';
    import { createServer as createTlsServer } from 'node:tls';
    import { parentPort, workerData } from 'node:worker_threads';

    const tlsServer = createTlsServer({
      key: workerData.serverKeyPem,
      cert: workerData.serverCertPem,
      ca: workerData.caPem,
      requestCert: true,
      rejectUnauthorized: true,
      ALPNProtocols: ['ofsl/tcp'],
      minVersion: 'TLSv1.2',
    }, (socket) => {
      socket.on('error', () => {});
      let buf = '';
      socket.setEncoding('utf8');
      socket.on('data', (chunk) => {
        buf += chunk;
        if (buf.includes('ping-tls')) {
          socket.end('pong-tls');
        }
      });
    });
    tlsServer.on('connection', (s) => { s.on('error', () => {}); });

    const pipeServer = createNetServer((socket) => {
      socket.on('error', () => {});
      let buf = '';
      socket.setEncoding('utf8');
      socket.on('data', (chunk) => {
        buf += chunk;
        if (buf.includes('ping-uds')) {
          socket.end('pong-uds');
        }
      });
    });
    pipeServer.on('error', () => {});

    await new Promise((res) => tlsServer.listen(0, '127.0.0.1', res));
    tlsServer.on('tlsClientError', () => {});
    tlsServer.on('error', () => {});
    await new Promise((res) => pipeServer.listen(workerData.pipePath, res));
    parentPort.postMessage({ ready: true, tlsPort: tlsServer.address().port });
    parentPort.on('message', (msg) => {
      if (msg === 'stop') {
        tlsServer.close();
        pipeServer.close();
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

test('network_tcp Windows Native AWS-LC TLS/mTLS + Pinning + UDS + SSRF 端到端验证', {
  timeout: resolveNativeCmakeBuildTimeout() + 60_000,
}, async () => {
  const buildResult = runCommandResult(
    process.execPath,
    [
      resolve(repoRoot, 'scripts', 'native', 'build-module-native.mjs'),
      '--module', 'network_tcp',
      '--enable-network-native-provider-migration',
    ],
    {
      cwd: repoRoot,
      windowsHide: true,
      timeout: resolveNativeCmakeBuildTimeout(),
      maxBuffer: 16 * 1024 * 1024,
    },
  );
  assert.equal(buildResult.status, 0, `network_tcp Native 构建失败：\n${outputOf(buildResult)}`);

  const { paths } = resolveOfslOutputLayoutBinding({ sourceRoot: repoRoot });
  const exeName = process.platform === 'win32'
    ? 'network_tcp_resource_test.exe'
    : 'network_tcp_resource_test';
  const exePath = resolve(paths.libraries, 'native', 'network_tcp', exeName);
  assert.ok(existsSync(exePath), `缺少 TCP E2E 可执行文件：${exePath}`);

  const certDir = resolve(repoRoot, 'temp', `network-tcp-tls-e2e-${process.pid}`);
  mkdirSync(certDir, { recursive: true });
  const pki = generateTestPkiBundle();
  const pipePath = `\\\\.\\pipe\\ofsl_tcp_v217_${process.pid}_${Date.now()}`;
  const { worker, ready } = startTlsAndPipeWorker({
    caPem: pki.caPem,
    serverCertPem: pki.serverCertPem,
    serverKeyPem: pki.serverKeyPem,
    pipePath,
  });

  try {
    const { tlsPort } = await ready;
    const caPath = resolve(certDir, 'ca.pem');
    const clientCertPath = resolve(certDir, 'client-cert.pem');
    const clientKeyPath = resolve(certDir, 'client-key.pem');
    writeFileSync(caPath, pki.caPem, 'utf8');
    writeFileSync(clientCertPath, pki.clientCertPem, 'utf8');
    writeFileSync(clientKeyPath, pki.clientKeyPem, 'utf8');

    const runResult = runCommandResult(
      exePath,
      [
        '--tls-ssrf-uds',
        String(tlsPort),
        pipePath,
        caPath,
        clientCertPath,
        clientKeyPath,
        pki.serverCertSha256Hex,
        pki.serverSpkiSha256Base64,
      ],
      {
        cwd: repoRoot,
        windowsHide: true,
        timeout: 30_000,
        maxBuffer: 4 * 1024 * 1024,
      },
    );
    assert.equal(runResult.status, 0, `TCP TLS/UDS/SSRF 执行失败：\n${outputOf(runResult)}`);
    assert.match(runResult.stdout ?? '', /NETWORK_TCP_TLS_UDS_SSRF_GREEN/);
  } finally {
    worker.postMessage('stop');
    await worker.terminate();
    rmSync(certDir, { recursive: true, force: true });
  }
});
