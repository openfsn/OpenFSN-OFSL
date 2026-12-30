// @aiep ofsl-network-plan-0012-v2-17-awslc-llhttp-quic#feature/network-v217-verification
// 统一单事件循环 network_server Windows Native 全协议端到端验证：
// 覆盖同端口 HTTP/1.1 + Alt-Svc + HTTP/2 + HTTP/3(QUIC) + WSS、TCP mTLS、UDS、drain 排空与抗 DoS 负例。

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

test('统一单事件循环 network_server 同端口 H1/H2/H3/WSS、mTLS、UDS、drain 与抗 DoS 端到端验收', {
  timeout: resolveNativeCmakeBuildTimeout() + 60_000,
}, () => {
  const buildResult = runCommandResult(
    process.execPath,
    [
      resolve(repoRoot, 'scripts', 'native', 'build-module-native.mjs'),
      '--module', 'network_server',
      '--enable-network-native-provider-migration',
    ],
    {
      cwd: repoRoot,
      windowsHide: true,
      timeout: resolveNativeCmakeBuildTimeout(),
      maxBuffer: 16 * 1024 * 1024,
    },
  );
  assert.equal(buildResult.status, 0, `network_server Native 构建失败：\n${outputOf(buildResult)}`);

  const { paths } = resolveOfslOutputLayoutBinding({ sourceRoot: repoRoot });
  const exeName = process.platform === 'win32'
    ? 'network_server_cpp_test.exe'
    : 'network_server_cpp_test';
  const exePath = resolve(paths.libraries, 'native', 'network_server', exeName);
  assert.ok(existsSync(exePath), `缺少 network_server E2E 可执行文件：${exePath}`);

  const certDir = resolve(repoRoot, 'temp', `network-unified-server-e2e-${process.pid}`);
  mkdirSync(certDir, { recursive: true });
  try {
    const pki = generateTestPkiBundle();
    const caPath = resolve(certDir, 'ca.pem');
    const serverCertPath = resolve(certDir, 'server-cert.pem');
    const serverKeyPath = resolve(certDir, 'server-key.pem');
    const clientCertPath = resolve(certDir, 'client-cert.pem');
    const clientKeyPath = resolve(certDir, 'client-key.pem');
    const badClientCertPath = resolve(certDir, 'bad-client-cert.pem');
    const badClientKeyPath = resolve(certDir, 'bad-client-key.pem');

    writeFileSync(caPath, pki.caPem, 'utf8');
    writeFileSync(serverCertPath, pki.serverCertPem, 'utf8');
    writeFileSync(serverKeyPath, pki.serverKeyPem, 'utf8');
    writeFileSync(clientCertPath, pki.clientCertPem, 'utf8');
    writeFileSync(clientKeyPath, pki.clientKeyPem, 'utf8');
    writeFileSync(badClientCertPath, pki.badClientCertPem, 'utf8');
    writeFileSync(badClientKeyPath, pki.badClientKeyPem, 'utf8');

    const runResult = runCommandResult(
      exePath,
      [
        '--unified-e2e',
        caPath,
        serverCertPath,
        serverKeyPath,
        clientCertPath,
        clientKeyPath,
        badClientCertPath,
        badClientKeyPath,
      ],
      {
        cwd: repoRoot,
        windowsHide: true,
        timeout: 45_000,
        maxBuffer: 4 * 1024 * 1024,
      },
    );
    const stdout = runResult.stdout ?? '';
    assert.equal(runResult.status, 0, `unified-e2e 运行失败：\n${outputOf(runResult)}`);
    assert.match(stdout, /UNIFIED_SAME_PORT_HTTP1_ALT_SVC_GREEN/);
    assert.match(stdout, /UNIFIED_SAME_PORT_HTTP2_GREEN/);
    assert.match(stdout, /UNIFIED_SAME_PORT_HTTP3_GREEN/);
    assert.match(stdout, /UNIFIED_SAME_PORT_WSS_GREEN/);
    assert.match(stdout, /UNIFIED_TCP_MTLS_GREEN/);
    assert.match(stdout, /UNIFIED_UDS_GREEN/);
    assert.match(stdout, /UNIFIED_DRAIN_GREEN/);
    assert.match(stdout, /UNIFIED_ANTIDOS_GREEN/);
    assert.match(stdout, /UNIFIED_H1_BODY_SLOWLORIS_GREEN/);
    assert.match(stdout, /UNIFIED_H2_IMMEDIATE_RST_GREEN/);
    assert.match(stdout, /UNIFIED_H3_SSE_MULTI_EVENT_GREEN/);
    assert.match(stdout, /OFSL_UNIFIED_SERVER_E2E_GREEN/);
  } finally {
    rmSync(certDir, { recursive: true, force: true });
  }
});
