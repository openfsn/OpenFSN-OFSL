#!/usr/bin/env node
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { configureBrowserTempEnvironment } from './networkV2StandardWebHarness.mjs';
import { resolveOfslLayoutPath, resolveOfslOutputLayoutBinding } from '../../scripts/lib/ofsl-output-layout.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
configureBrowserTempEnvironment(root, 'firefox');

const playwrightRoot = resolve(root, 'temp', 'tools', 'playwright-1.62.1');
const browsersRoot = process.env.PLAYWRIGHT_BROWSERS_PATH
  ? resolve(process.env.PLAYWRIGHT_BROWSERS_PATH)
  : '';
const packagePath = resolve(playwrightRoot, 'node_modules', 'playwright', 'package.json');
const layout = resolveOfslOutputLayoutBinding({ sourceRoot: root, args: process.argv.slice(2),
  environment: process.env, defaultOutputTarget: 'windows-x64' });
assert.equal(layout.paths.outputTarget, 'windows-x64', 'Firefox TLS Native fixture 必须绑定 Windows x64 目标');
const executablePath = resolveOfslLayoutPath(layout, 'build/native/network_server/network_server_cpp_test.exe');
const fixtureRoot = resolve(root, 'tests', 'network_tls', 'fixtures');
const certificatePath = resolve(fixtureRoot, 'localhost.test-only.cert.fixture');
const privateKeyPath = resolve(fixtureRoot, 'localhost.test-only.key.der.fixture');
const mismatchedPrivateKeyPath = resolve(fixtureRoot, 'mismatched.test-only.key.der.fixture');
const trustBundlePath = resolve(fixtureRoot, 'ofsl-test-ca.cert.fixture');
const expiredCertificatePath = resolve(fixtureRoot, 'localhost.expired.test-only.cert.fixture');

for (const path of [packagePath, executablePath, certificatePath, privateKeyPath,
  mismatchedPrivateKeyPath, trustBundlePath, expiredCertificatePath]) {
  assert.ok(existsSync(path), `Firefox TLS 验收依赖缺失：${path}`);
}
assert.ok(browsersRoot && existsSync(browsersRoot), 'PLAYWRIGHT_BROWSERS_PATH 指向的共享浏览器资产缺失');

const tempRoot = resolve(root, 'temp');
const policyRoot = await mkdtemp(resolve(tempRoot, 'network-firefox-tls-'));
const policyPath = resolve(policyRoot, 'policies.json');
await writeFile(policyPath, `${JSON.stringify({
  policies: {
    Certificates: {
      Install: [trustBundlePath],
    },
  },
}, null, 2)}\n`, 'utf8');

process.env.PLAYWRIGHT_BROWSERS_PATH = browsersRoot;
const require = createRequire(resolve(playwrightRoot, 'package.json'));
const { firefox } = require('playwright');
const server = spawn(executablePath, [
  '--browser-tls-fixture',
  certificatePath,
  privateKeyPath,
  mismatchedPrivateKeyPath,
  trustBundlePath,
  expiredCertificatePath,
], {
  cwd: root,
  env: process.env,
  stdio: ['ignore', 'pipe', 'pipe'],
  windowsHide: true,
});

let stdout = '';
let stderr = '';
server.stdout.setEncoding('utf8');
server.stderr.setEncoding('utf8');
server.stdout.on('data', (chunk) => { stdout += chunk; });
server.stderr.on('data', (chunk) => { stderr += chunk; });
const serverExit = new Promise((resolveExit) => {
  server.once('exit', (code, signal) => resolveExit({ code, signal }));
});

let browser;
try {
  const ports = await waitForReady();
  browser = await firefox.launch({
    headless: true,
    timeout: 30_000,
    env: {
      ...process.env,
      PLAYWRIGHT_FIREFOX_POLICIES_JSON: policyPath,
      MOZ_HEADLESS: '1',
      MOZ_HEADLESS_WIDTH: '1280',
      MOZ_HEADLESS_HEIGHT: '720',
      MOZ_WEBRENDER: '0',
      MOZ_DISABLE_GPU_ACCELERATION: '1',
    },
    firefoxUserPrefs: {
      'gfx.webrender.all': false,
      'gfx.webrender.force-disabled': true,
      'gfx.webrender.software': false,
      'layers.acceleration.disabled': true,
      'layers.acceleration.force-enabled': false,
      'webgl.disabled': true,
    },
  });
  const page = await browser.newPage();
  const response = await page.goto(`https://localhost:${ports.httpsPort}/`, {
    waitUntil: 'domcontentloaded',
    timeout: 30_000,
  });
  assert.equal(response?.status(), 200);
  assert.equal(await page.textContent('body'), 'browser-https');
  const websocketBody = await page.evaluate(({ wssPort }) => new Promise((resolveBody, reject) => {
    const socket = new WebSocket(`wss://localhost:${wssPort}/secure`);
    const timeout = setTimeout(() => reject(new Error('Firefox WSS 等待超时')), 10_000);
    socket.addEventListener('open', () => socket.send('browser-wss'));
    socket.addEventListener('message', (event) => {
      clearTimeout(timeout);
      resolveBody(event.data);
      socket.close();
    });
    socket.addEventListener('error', () => {
      clearTimeout(timeout);
      reject(new Error('Firefox WSS 握手失败'));
    });
  }), ports);
  assert.equal(websocketBody, 'browser-wss-ok');
  await browser.close();
  browser = undefined;
  const exit = await Promise.race([
    serverExit,
    new Promise((_, reject) => setTimeout(() => reject(new Error('Native TLS fixture 停止超时')), 15_000)),
  ]);
  assert.deepEqual(exit, { code: 0, signal: null }, `Native TLS fixture 失败：\n${stdout}\n${stderr}`);
  assert.match(stdout, /OFSL_BROWSER_TLS_SERVER_GREEN/);
  process.stdout.write(`${JSON.stringify({
    status: 'passed',
    engine: 'firefox',
    trust: 'custom-ca-policy',
    bypassedCertificateErrors: false,
    result: { https: 'browser-https', wss: websocketBody },
  })}\n`);
} finally {
  await browser?.close();
  if (server.exitCode === null && server.signalCode === null) server.kill();
  await rm(policyRoot, { recursive: true, force: true });
}

function waitForReady() {
  return new Promise((resolveReady, reject) => {
    const timeout = setTimeout(() => reject(new Error(`Native TLS fixture 启动超时：\n${stdout}\n${stderr}`)), 30_000);
    const inspect = () => {
      const match = stdout.match(/OFSL_BROWSER_TLS_READY (\{[^\r\n]+\})/);
      if (!match) return;
      clearTimeout(timeout);
      resolveReady(JSON.parse(match[1]));
    };
    server.stdout.on('data', inspect);
    server.once('exit', (code, signal) => {
      clearTimeout(timeout);
      reject(new Error(`Native TLS fixture 提前退出（code=${code}, signal=${signal}）：\n${stdout}\n${stderr}`));
    });
    inspect();
  });
}
