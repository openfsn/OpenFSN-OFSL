// @aiep ofsl-network-plan-0012-v2-17-awslc-llhttp-quic#feature/network-v217-quic-unit
// network_quic Windows Native 真实端到端测试：验证 TLS 1.3、mTLS、双 Pin、Retry、双向/单向流、Datagram 与 SSRF。

import assert from 'node:assert/strict';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { resolveOfslOutputLayoutBinding } from '../../../scripts/lib/ofsl-output-layout.mjs';
import { resolveNativeCmakeBuildTimeout } from '../../../scripts/native/native-build-timeout.mjs';
import { runCommandResult } from '../../framework/run-command.mjs';
import { generateTestPkiBundle } from '../../network_quic/testCerts.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

function outputOf(result) {
  return `${result?.stdout ?? ''}\n${result?.stderr ?? ''}`;
}

test('network_quic Windows Native RFC 9000/9001/9221 端到端环回验收', {
  timeout: resolveNativeCmakeBuildTimeout() + 60_000,
}, () => {
  const buildResult = runCommandResult(
    process.execPath,
    [
      resolve(repoRoot, 'scripts', 'native', 'build-module-native.mjs'),
      '--module', 'network_quic',
      '--enable-network-native-provider-migration',
    ],
    {
      cwd: repoRoot,
      windowsHide: true,
      timeout: resolveNativeCmakeBuildTimeout(),
      maxBuffer: 16 * 1024 * 1024,
    },
  );
  assert.equal(buildResult.status, 0, `network_quic Native 构建失败：\n${outputOf(buildResult)}`);

  const { paths } = resolveOfslOutputLayoutBinding({ sourceRoot: repoRoot });
  const exeName = process.platform === 'win32'
    ? 'network_quic_resource_test.exe'
    : 'network_quic_resource_test';
  const exePath = resolve(paths.libraries, 'native', 'network_quic', exeName);
  assert.ok(existsSync(exePath), `缺少 QUIC E2E 可执行文件：${exePath}`);

  const certDir = resolve(repoRoot, 'temp', `network-quic-e2e-${process.pid}`);
  mkdirSync(certDir, { recursive: true });
  try {
    const pki = generateTestPkiBundle();
    const caPath = resolve(certDir, 'ca.pem');
    const serverCertPath = resolve(certDir, 'server-cert.pem');
    const serverKeyPath = resolve(certDir, 'server-key.pem');
    const clientCertPath = resolve(certDir, 'client-cert.pem');
    const clientKeyPath = resolve(certDir, 'client-key.pem');
    const badCaPath = resolve(certDir, 'bad-ca.pem');
    const badClientCertPath = resolve(certDir, 'bad-client-cert.pem');
    const badClientKeyPath = resolve(certDir, 'bad-client-key.pem');

    writeFileSync(caPath, pki.caPem, 'utf8');
    writeFileSync(serverCertPath, pki.serverCertPem, 'utf8');
    writeFileSync(serverKeyPath, pki.serverKeyPem, 'utf8');
    writeFileSync(clientCertPath, pki.clientCertPem, 'utf8');
    writeFileSync(clientKeyPath, pki.clientKeyPem, 'utf8');
    writeFileSync(badCaPath, pki.badCaPem, 'utf8');
    writeFileSync(badClientCertPath, pki.badClientCertPem, 'utf8');
    writeFileSync(badClientKeyPath, pki.badClientKeyPem, 'utf8');

    const runResult = runCommandResult(
      exePath,
      [
        caPath,
        serverCertPath,
        serverKeyPath,
        pki.serverCertSha256Hex,
        pki.serverSpkiSha256Base64,
        clientCertPath,
        clientKeyPath,
        pki.clientCertSha256Hex,
        pki.clientSpkiSha256Base64,
        badCaPath,
        badClientCertPath,
        badClientKeyPath,
      ],
      {
        cwd: repoRoot,
        windowsHide: true,
        timeout: 25_000,
        maxBuffer: 4 * 1024 * 1024,
      },
    );
    assert.equal(runResult.status, 0, `QUIC E2E 执行失败：\n${outputOf(runResult)}`);
    assert.match(runResult.stdout ?? '', /NETWORK_QUIC_E2E_GREEN/);
  } finally {
    rmSync(certDir, { recursive: true, force: true });
  }
});
