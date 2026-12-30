import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, request } from 'node:http';
import { resolve } from 'node:path';
import test from 'node:test';
import { createOfslOutputLayoutEnvironment, resolveOfslOutputLayout } from '../../scripts/lib/ofsl-output-layout.mjs';
import { calculatePackageTreeSha256, PLAYWRIGHT_ENV_KEYS } from '../../scripts/examples/playwright-toolchain.mjs';
import { cleanupRepoTempDir, mkRepoTempDir } from '../framework/temp-root.mjs';
import { runTestProcess } from '../framework/run-test-process.mjs';
import { createCryptoBrowserRequestHandler, resolveCryptoBrowserAssets, resolveCryptoBrowserPlaywright } from './cryptoWasmBrowserSupport.mjs';
import { findOfslPackage, loadOfslPackagePlan } from '../../scripts/lib/ofsl-package-plan-loader.mjs';
import { npmArtifactFileName } from '../../scripts/sdk/sdk-packages.mjs';

const source = readFileSync(resolve(import.meta.dirname, 'check-crypto-wasm-chromium.mjs'), 'utf8');
const sdkConsumer = readFileSync(resolve(import.meta.dirname, '../crypto/check-crypto-wasm.mjs'), 'utf8');
const cApiFixture = readFileSync(resolve(import.meta.dirname, '../crypto/browser/wasm-smoke.html'), 'utf8');
const cApiRunner = readFileSync(resolve(import.meta.dirname, '../crypto/check-crypto-wasm-browser.mjs'), 'utf8');
const configTypedSdkFixture = readFileSync(resolve(import.meta.dirname, '../config/browser/wasm-typed-sdk.html'), 'utf8');
const uriTypedSdkFixture = readFileSync(resolve(import.meta.dirname, '../uri/browser/wasm-typed-sdk.html'), 'utf8');
const repoRoot = resolve(import.meta.dirname, '../..');

test('独立 browser checker 默认读取 Web 目标并尊重显式组合绑定', () => {
  const standalone = resolveCryptoBrowserAssets({ sourceRoot: repoRoot, environment: {} });
  const web = resolveOfslOutputLayout({ sourceRoot: repoRoot, outputTarget: 'web' });
  assert.equal(standalone.wasmRoot, resolve(web.paths.generated, 'wasm/ofsl_crypto'));
  const layout = resolveOfslOutputLayout({ sourceRoot: repoRoot, outputTarget: 'windows-x64' });
  const combined = resolveCryptoBrowserAssets({ sourceRoot: repoRoot,
    environment: createOfslOutputLayoutEnvironment(layout, {}) });
  assert.equal(combined.wasmRoot, resolve(layout.paths.generated, 'wasm/ofsl_crypto'));
});

test('Chromium 消费者逐包使用原计划版本查找归档', () => {
  const plan = loadOfslPackagePlan({ rootDir: repoRoot });
  const runtime = findOfslPackage(plan, 'support:runtime');
  const crypto = findOfslPackage(plan, 'composition:crypto');
  const directory = mkRepoTempDir(repoRoot, ['tests', 'browser'], 'crypto-package-plan');
  writeFileSync(resolve(directory, 'README.md'), '本目录仅验证浏览器 gate 查找归档，测试结束后清理。\n');
  try {
    const invoke = () => runTestProcess(process.execPath, [resolve(repoRoot, 'tests/browser/check-crypto-wasm-chromium.mjs'),
      '--version', plan.suiteVersion, '--artifact-root', directory], {
      cwd: repoRoot, env: { ...process.env, CHROME_PATH: process.execPath }, encoding: 'utf8', timeout: 20000,
    });
    const first = invoke();
    assert.equal(first.status, 1);
    assert.ok(first.stderr.includes(npmArtifactFileName(runtime.name, runtime.version)), first.stderr);
    writeFileSync(resolve(directory, npmArtifactFileName(runtime.name, runtime.version)), 'fixture');
    const second = invoke();
    assert.equal(second.status, 1);
    assert.ok(second.stderr.includes(npmArtifactFileName(crypto.name, crypto.version)), second.stderr);
  } finally { cleanupRepoTempDir(repoRoot, directory); }
});

async function withBrowserOutput(run) {
  const directory = mkRepoTempDir(repoRoot, ['tests', 'browser'], 'crypto-layout-contract');
  writeFileSync(resolve(directory, 'README.md'), '本目录属于 crypto 浏览器布局回归，仅包含本轮输出夹具，测试结束后清理。\n');
  const layout = resolveOfslOutputLayout({ sourceRoot: repoRoot, outputBaseRoot: directory, mode: 'development' });
  const wasmRoot = resolve(layout.paths.generated, 'wasm/ofsl_crypto');
  const exportsRoot = resolve(layout.paths.generated, 'wasm/crypto_primitives');
  mkdirSync(wasmRoot, { recursive: true });
  mkdirSync(exportsRoot, { recursive: true });
  const environment = createOfslOutputLayoutEnvironment(layout);
  delete environment.NODE_TEST_CONTEXT;
  for (const key of PLAYWRIGHT_ENV_KEYS) delete environment[key];
  const invoke = (extra = {}) => runTestProcess(process.execPath, [resolve(repoRoot, 'tests/crypto/check-crypto-wasm-browser.mjs')], {
    cwd: repoRoot, env: { ...environment, ...extra }, encoding: 'utf8', timeout: 20000, maxBuffer: 1024 * 1024,
  });
  try { return await run({ directory, wasmRoot, exportsRoot, invoke, environment }); }
  finally { cleanupRepoTempDir(repoRoot, directory); }
}

test('C ABI browser runner 必须读取已绑定 generated 资产，而不是静默跳过', () => withBrowserOutput(({ wasmRoot, exportsRoot, invoke }) => {
  writeFileSync(resolve(wasmRoot, 'ofsl_crypto.js'), 'ofsn_crypto_create');
  writeFileSync(resolve(wasmRoot, 'ofsl_crypto.wasm'), new Uint8Array([0]));
  writeFileSync(resolve(exportsRoot, 'exports.cmake'), '"_ofsn_sha256"');
  const result = invoke();
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.match(result.stdout + result.stderr, /不得携带 retired lifecycle export/u);
}));

test('C ABI browser runner 缺资产时精确报告唯一绑定目录', () => withBrowserOutput(({ wasmRoot, exportsRoot, invoke }) => {
  const result = invoke();
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /# SKIP/u);
  for (const fullPath of [
    resolve(wasmRoot, 'ofsl_crypto.js'),
    resolve(wasmRoot, 'ofsl_crypto.wasm'),
    resolve(exportsRoot, 'exports.cmake'),
  ]) {
    assert.ok(result.stdout.includes(fullPath.replaceAll('\\', '\\\\')), result.stdout);
  }
}));

test('C ABI browser runner 显式无效布局绑定必须失败', () => withBrowserOutput(({ invoke }) => {
  const result = invoke({ OPENFSN_OFSL_OUTPUT_LAYOUT: '{' });
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.match(result.stdout + result.stderr, /输出布局绑定不是有效 JSON/u);
}));

test('C ABI browser runner 显式无效 Playwright 身份不得转为 tier-2 skip', () => withBrowserOutput(({ wasmRoot, exportsRoot, invoke }) => {
  writeFileSync(resolve(wasmRoot, 'ofsl_crypto.js'), 'ofsn_sha256');
  writeFileSync(resolve(wasmRoot, 'ofsl_crypto.wasm'), new Uint8Array([0]));
  writeFileSync(resolve(exportsRoot, 'exports.cmake'), '"_ofsn_sha256"');
  const result = invoke({ OPENFSN_PLAYWRIGHT_ROOT: wasmRoot });
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.match(result.stdout + result.stderr, /Playwright 身份字段不完整/u);
}));

test('C ABI browser runner 无 Playwright 环境时保留 CI 认可的可选 skip 理由', () => {
  const sourceRoot = mkRepoTempDir(repoRoot, ['tests', 'browser'], 'crypto-no-playwright-contract');
  writeFileSync(resolve(sourceRoot, 'README.md'), '本目录属于 crypto 浏览器无环境回归，作为空 sourceRoot，测试结束后清理。\n');
  try {
    let reason;
    const result = resolveCryptoBrowserPlaywright({
      sourceRoot,
      environment: {},
      onUnavailable: (message) => { reason = message; },
    });
    assert.equal(result, null);
    assert.match(reason, /没有可用的 Playwright 环境/u);
    assert.match(`# SKIP ${reason}`, /#\s*SKIP.*(?:Playwright 未安装|browser runtime 未执行)/u,
      '无环境 skip 必须匹配 test:crypto-wasm-browser 的既有 CI optionalSkipPatterns');
  } finally {
    cleanupRepoTempDir(repoRoot, sourceRoot);
  }
});

test('显式 Playwright cache binding 缺少目标浏览器 executable 时必须失败而不 skip', () => withBrowserOutput(({ directory }) => {
  const sourceRoot = resolve(directory, 'playwright-source');
  const cacheRoot = resolve(directory, 'browser-cache');
  const packageRoot = resolve(sourceRoot, 'temp/tools/playwright-1.62.1/node_modules/playwright');
  mkdirSync(cacheRoot, { recursive: true });
  mkdirSync(packageRoot, { recursive: true });
  writeFileSync(resolve(sourceRoot, 'README.md'), '本目录提供无浏览器 executable 的 Playwright resolver 回归夹具，测试结束后清理。\n');
  writeFileSync(resolve(packageRoot, 'package.json'), JSON.stringify({ name: 'playwright', version: '1.62.1', main: 'index.js' }));
  writeFileSync(resolve(packageRoot, 'index.js'), [
    "const path = require('node:path');",
    "exports.chromium = { executablePath: () => path.resolve(process.env.PLAYWRIGHT_BROWSERS_PATH, 'chromium-1234', 'chrome.exe') };",
    '',
  ].join('\n'));

  let unavailable;
  const missingBrowser = () => resolveCryptoBrowserPlaywright({
    sourceRoot,
    browser: 'chromium',
    environment: { PLAYWRIGHT_BROWSERS_PATH: cacheRoot },
    onUnavailable: (message) => { unavailable = message; },
  });
  assert.throws(missingBrowser, /chromium 浏览器缓存可执行文件不存在/u);
  assert.equal(unavailable, undefined, '显式 PLAYWRIGHT_BROWSERS_PATH 损坏不得降级成 skip');

  const packageBinding = {
    OPENFSN_PLAYWRIGHT_SOURCE: 'SOURCE_TEMP',
    OPENFSN_PLAYWRIGHT_ROOT: packageRoot,
    OPENFSN_PLAYWRIGHT_VERSION: '1.62.1',
    OPENFSN_PLAYWRIGHT_TREE_SHA256: calculatePackageTreeSha256(packageRoot),
    OPENFSN_PLAYWRIGHT_CACHE_ROOT: cacheRoot,
  };
  assert.throws(() => resolveCryptoBrowserPlaywright({
    sourceRoot,
    browser: 'chromium',
    environment: packageBinding,
    onUnavailable: (message) => { unavailable = message; },
  }), /chromium 浏览器缓存可执行文件不存在/u);
  assert.equal(unavailable, undefined, '带完整身份的显式 cache binding 损坏不得降级成 skip');

  assert.equal(resolveCryptoBrowserPlaywright({ sourceRoot, browser: 'chromium', environment: {},
    onUnavailable: (message) => { unavailable = message; } }), null);
  assert.match(unavailable, /browser runtime 未执行|没有可用的 Playwright 环境/u,
    '未显式绑定的工具缺失仍应保留可选 skip');
}));

test('C ABI browser HTTP 只映射绑定资产，旧 root 不能回退且编码/反斜杠遍历被拒绝', () => withBrowserOutput(async ({ directory, wasmRoot, environment }) => {
  const sourceRoot = resolve(directory, 'source');
  const legacyRoot = resolve(sourceRoot, 'dist/wasm/ofsl_crypto');
  const runtimeRoot = resolve(sourceRoot, 'packages/ofsl-runtime/dist');
  mkdirSync(legacyRoot, { recursive: true });
  mkdirSync(runtimeRoot, { recursive: true });
  writeFileSync(resolve(legacyRoot, 'ofsl_crypto.js'), '旧目录不得读取');
  writeFileSync(resolve(legacyRoot, 'ofsl_crypto.wasm'), '旧 WASM 不得读取');
  writeFileSync(resolve(runtimeRoot, 'index.js'), '当前 Runtime');
  writeFileSync(resolve(sourceRoot, 'secret.txt'), '不得暴露的源码');
  writeFileSync(resolve(wasmRoot, 'ofsl_crypto.js'), '唯一绑定产物');
  const assets = resolveCryptoBrowserAssets({ sourceRoot: repoRoot, environment });
  const server = createServer(createCryptoBrowserRequestHandler({ sourceRoot, assets }));
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const get = (path) => new Promise((done, reject) => {
    request({ hostname: '127.0.0.1', port: server.address().port, path }, (response) => {
      let body = '';
      response.setEncoding('utf8').on('data', (chunk) => { body += chunk; });
      response.on('end', () => done({ status: response.statusCode, body }));
    }).on('error', reject).end();
  });
  try {
    assert.deepEqual(await get('/dist/wasm/ofsl_crypto/ofsl_crypto.js'), { status: 200, body: '唯一绑定产物' });
    assert.deepEqual(await get('/dist/wasm/ofsl_crypto/ofsl_crypto.wasm'), { status: 404, body: '未找到' });
    assert.deepEqual(await get('/packages/ofsl-runtime/dist/index.js'), { status: 200, body: '当前 Runtime' });
    assert.equal((await get('/secret.txt')).status, 404);
    for (const path of [
      '/packages/ofsl-runtime/dist/../secret.txt',
      '/packages/ofsl-runtime/dist/%2e%2e/secret.txt',
      '/packages/ofsl-runtime/dist/%252e%252e/secret.txt',
      '/packages/ofsl-runtime/dist/%2f..%2fsecret.txt',
      '/packages/ofsl-runtime/dist/..\\secret.txt',
      '/packages/ofsl-runtime/dist/%5c..%5csecret.txt',
    ]) assert.equal((await get(path)).status, 403, path);
    assert.equal((await get('/%invalid')).status, 400);
  } finally {
    server.closeAllConnections?.();
    await new Promise((done) => server.close(done));
  }
}));

test('Chromium smoke 的安装目录与 profile 只使用本仓受管 temp', () => {
  assert.match(source, /import \{ cleanupRepoTempDir, mkRepoTempDir \} from '\.\.\/framework\/temp-root\.mjs'/u);
  assert.match(source, /mkRepoTempDir\(repoRoot, \['tests', 'browser'\], 'ofsl-crypto-wasm-chromium'\)/u);
  assert.match(source, /writeFileSync\(resolve\(tempDir, 'README\.md'\)/u);
  assert.match(source, /const userDataDir = resolve\(tempDir, 'chrome-profile'\)/u);
  assert.match(source, /cleanupRepoTempDir\(repoRoot, tempDir\)/u);
  assert.doesNotMatch(source, /node:os|tmpdir\(|mkdtempSync|rmSync/u);
});

test('Crypto Chromium smoke 只消费 canonical SHA256.digest 与同实例授权上下文', () => {
  assert.match(source, /\{ SHA256 \}/);
  assert.match(source, /const moduleUrl = new URL\('\/node_modules\/@openfsn\/ofsl-crypto\/ofsl_crypto\.wasm\.js', location\.origin\)/);
  assert.match(source, /loadOfslWasm\('crypto_primitives', \{ binaryUnit: 'ofsl_crypto', moduleUrl \}\)/);
  assert.match(source, /const auth = await wasm\.createContext\(\['crypto_primitives\.sha256'\]\)/);
  assert.match(source, /SHA256\.digest\(auth, new TextEncoder\(\)\.encode\('abc'\)\)/);
  assert.match(source, /await auth\.destroy\(\)/);
  assert.doesNotMatch(source, /SHA256\.sha256\(|SHA256\.digest\(new TextEncoder/);
  assert.match(source, /ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad/);
  assert.doesNotMatch(source, /\{ Crypto \}|Crypto\.create\(|sdk\.encrypt\(|sdk\.decrypt\(/);
  assert.match(sdkConsumer, /resolve\(primDelivery\.sdkRoot, 'node_modules\/@openfsn\/ofsl-runtime\/dist\/index\.js'\)/);
  assert.match(sdkConsumer, /pathToFileURL\(primDelivery\.wasmEntrypoint\)/);
  assert.match(sdkConsumer, /owner\.digest\(auth,/);
  assert.doesNotMatch(sdkConsumer, /owner\.sha256\(/);
});

test('真实 C ABI 浏览器 fixture 以同实例 context 覆盖 canonical SHA256 二阶段输出与旧导出缺席', () => {
  for (const symbol of ['ofsn_status_message_get', 'ofsn_version_get', 'ofsn_capability_query']) {
    assert.equal(cApiFixture.includes(`"${symbol}"`), true, `浏览器 fixture 必须检查当前 Runtime export：${symbol}`);
  }
  assert.doesNotMatch(cApiFixture, /"ofsn_status_get"|"ofsn_abi_get"|"ofsn_abi_capability_get"/u,
    '浏览器 fixture 不得继续查询已改名的 Foundation C exports');
  assert.match(cApiFixture, /const auth = await wasm\.createContext\(\["crypto_primitives\.sha256"\]\)/u,
    '浏览器 fixture 必须使用当前 crypto WASM 实例创建 sha256 context');
  assert.match(cApiFixture, /wasm\.callNoHandle\("ofsn_sha256",\s*\[auth,/u,
    '浏览器 fixture 必须通过 Runtime 携带同实例 context 调用 canonical ofsn_sha256');
  assert.match(cApiFixture, /await auth\.destroy\(\)/u,
    '浏览器 fixture 必须销毁使用过的 context');
  assert.match(cApiFixture, /OFSN_ERR_BUFFER_TOO_SMALL/u,
    '浏览器 fixture 必须验证短缓冲区状态');
  assert.match(cApiFixture, /const probeStatus = await callSha256\(\s*wasm, auth,/u,
    '浏览器 fixture 必须通过同一 ABI 执行容量探测');
  assert.match(cApiFixture, /const shortStatus = await callSha256\(\s*wasm, auth,/u,
    '浏览器 fixture 必须通过同一 ABI 检查短缓冲区');
  assert.match(cApiFixture, /const retryStatus = await callSha256\(\s*wasm, auth,/u,
    '浏览器 fixture 必须用已报告容量重试同一 ABI');
  assert.match(cApiFixture, /ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad/u,
    '浏览器 fixture 必须验证 SHA-256 abc 权威向量');
  assert.match(cApiFixture, /e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855/u,
    '浏览器 fixture 必须验证 SHA-256 空输入权威向量');
  assert.doesNotMatch(cApiFixture, /wasm\.exports\.ofsn_(?:sha256_with_auth|crypto_sha256)\b/u,
    '浏览器 fixture 不得调用或依赖旧 SHA symbol');
  assert.match(cApiRunner, /ofsn_sha256_with_auth/u,
    '浏览器 runner 必须负向检查旧 auth SHA export');
  assert.match(cApiRunner, /ofsn_crypto_sha256/u,
    '浏览器 runner 必须负向检查旧模块前缀 SHA export');
  assert.match(cApiFixture,
    /retiredSymbols\.every\(\(symbol\) => !hasWasmExport\(wasm\.instance, symbol\)\)/u,
    '旧 export 必须通过实例 export 表安全地做 absence 检查');
});

test('Config/URI 浏览器 gate 保留 Crypto 默认入口并使用原向量与生成 TS/JS public owner', () => {
  assert.match(cApiRunner, /invocation\.modules\.length === 0/u,
    '未传 browser module 时仍应执行原 Crypto Chromium gate');
  assert.match(cApiRunner, /--browser-modules/u,
    'Config/URI 浏览器 gate 必须通过显式模块参数启用');
  for (const browser of ['chromium', 'firefox', 'webkit']) {
    assert.ok(cApiRunner.includes(`"${browser}"`), `Config/URI 应逐一尝试 ${browser}`);
  }
  assert.match(cApiRunner, /prepareWasmSdkDelivery/u,
    'browser typed SDK 必须复用现有 JS 派生与 materialize helper');
  assert.match(cApiRunner, /assertWasmArtifactFreshness/u,
    '浏览器消费前必须核对本轮 generated WASM 身份');
  assert.match(cApiRunner, /formalReceipt: null/u,
    'development helper 运行结果不得伪装成正式 receipt');
  assert.match(cApiRunner, /packageIsolationAccepted: false/u,
    'typed SDK 临时运行不得冒称通过 source-free package consumer');
  assert.match(cApiRunner, /summarizePublicCalls\(results\)/u,
    '真实 SDK 调用的值与错误结果必须留有 focused 诊断');
  assert.match(cApiRunner, /await runtime\.loadOfslWasm\(moduleName, \{ moduleUrl \}\)/u,
    'Browser SDK 调用前必须加载将由 public owner 默认 URL 复用的同一 WASM 实例');
  assert.match(cApiRunner, /fn\.publicOwner/u);
  assert.match(cApiRunner, /fn\.publicMethod/u);
  assert.match(cApiRunner, /assertExpect\(actual, step\.expect/u,
    'Browser 结果必须继续使用原 matrix expectation helper');
  assert.match(configTypedSdkFixture, /\/__sdk\/config\/node_modules\/@openfsn\/ofsl-runtime/u);
  assert.match(uriTypedSdkFixture, /\/__sdk\/uri\/node_modules\/@openfsn\/ofsl-runtime/u);
  assert.match(cApiRunner, /tests\/modules\/\$\{moduleName\}\/vectors\/core\.json/u,
    'Browser 应读取原 core.json，不另建向量集');
});

test('typed SDK HTTP route 只提供当前delivery包文件并拒绝遍历', () => withBrowserOutput(async ({ directory, environment }) => {
  const sdkRoot = resolve(directory, 'typed-sdk/config');
  const filesystemRoot = resolve(directory, 'typed-sdk/filesystem');
  mkdirSync(sdkRoot, { recursive: true });
  mkdirSync(filesystemRoot, { recursive: true });
  writeFileSync(resolve(sdkRoot, 'Config.js'), 'export class Config {}');
  writeFileSync(resolve(filesystemRoot, 'Filesystem.js'), 'export class Filesystem {}');
  const typedSdkDeliveries = new Map([
    ['config', { sdkRoot }],
    ['filesystem', { sdkRoot: filesystemRoot }],
  ]);
  const assets = resolveCryptoBrowserAssets({ sourceRoot: repoRoot, environment });
  const server = createServer(createCryptoBrowserRequestHandler({ sourceRoot: repoRoot, assets, typedSdkDeliveries }));
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const get = (path) => new Promise((done, reject) => {
    request({ hostname: '127.0.0.1', port: server.address().port, path }, (response) => {
      let body = '';
      response.setEncoding('utf8').on('data', (chunk) => { body += chunk; });
      response.on('end', () => done({ status: response.statusCode, body }));
    }).on('error', reject).end();
  });
  try {
    assert.deepEqual(await get('/__sdk/config/Config.js'), { status: 200, body: 'export class Config {}' });
    assert.deepEqual(await get('/__sdk/filesystem/Filesystem.js'),
      { status: 200, body: 'export class Filesystem {}' });
    assert.deepEqual(await get('/__sdk/uri/URI.js'), { status: 404, body: '未找到' });
    for (const path of ['/__sdk/config/../Config.js', '/__sdk/config/%2e%2e/Config.js']) {
      assert.equal((await get(path)).status, 403, path);
    }
  } finally {
    server.closeAllConnections?.();
    await new Promise((done) => server.close(done));
  }
}));
