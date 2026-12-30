#!/usr/bin/env node
import assert from 'node:assert/strict';
import { X509Certificate } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

import {
  networkNativeTestTimeout,
  outputOf,
  runNetworkNative,
} from './native-cmake.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const fixtureRoot = resolve(repoRoot, 'tests', 'network_tls', 'fixtures');
const certificatePath = resolve(fixtureRoot, 'localhost.test-only.cert.fixture');
const privateKeyPath = resolve(fixtureRoot, 'localhost.test-only.key.der.fixture');
const mismatchedPrivateKeyPath = resolve(fixtureRoot, 'mismatched.test-only.key.der.fixture');
const trustBundlePath = resolve(fixtureRoot, 'ofsl-test-ca.cert.fixture');
const expiredCertificatePath = resolve(fixtureRoot, 'localhost.expired.test-only.cert.fixture');
const nativeFixturePath = resolve(repoRoot, 'tests', 'network_server', 'native', 'cpp_main.cpp');
const nativeTLSScenariosPath = resolve(
  repoRoot, 'tests', 'network_server', 'native', 'network_server_tls_scenarios.h');

test('RFC-0022 测试证书固定 localhost 身份与过期负例', () => {
  const certificate = new X509Certificate(readFileSync(certificatePath));
  const expired = new X509Certificate(readFileSync(expiredCertificatePath));
  assert.match(certificate.subjectAltName, /DNS:localhost/);
  assert.ok(Date.parse(certificate.validFrom) <= Date.now());
  assert.ok(Date.parse(certificate.validTo) > Date.now());
  assert.ok(Date.parse(expired.validTo) < Date.now());
});

test('公开 C++ Server SDK 与公开 resolver 完成真实 HTTPS/WSS 可信正负例', {
  timeout: networkNativeTestTimeout(300_000),
}, () => {
  const source = [nativeFixturePath, nativeTLSScenariosPath]
    .map((path) => readFileSync(path, 'utf8'))
    .join('\n');
  assert.match(source, /openfsn::network_server::Server::listen/);
  assert.match(source, /ofsn_context_set_tls_material_resolver/);
  assert.match(source, /verifyHTTPS\(allowed\)/);
  assert.match(source, /verifyWSS\(allowed\)/);
  const result = runNetworkNative('network_server', [
    certificatePath,
    privateKeyPath,
    mismatchedPrivateKeyPath,
    trustBundlePath,
    expiredCertificatePath,
  ], { runTimeout: 120_000 });
  assert.equal(result.build.status, 0, `HTTPS/WSS Native 构建失败：\n${outputOf(result.build)}`);
  assert.ok(result.run, 'HTTPS/WSS Native harness 未运行');
  assert.equal(result.run.status, 0, `HTTPS/WSS Native harness 失败：\n${outputOf(result.run)}`);
  assert.match(result.run.stdout ?? '', /NETWORK_SERVER_NATIVE_HARNESS_GREEN/);
});
