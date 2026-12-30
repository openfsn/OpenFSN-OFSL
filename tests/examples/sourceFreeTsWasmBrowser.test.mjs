import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

import {
  SourceFreeBrowserEnvironmentUnavailableError,
  classifyBrowserLaunchFailure,
  createBrowserImportMap,
  browserReceiptFromPreflight,
  inspectPlaywrightEnvironment,
  parseBrowserArguments,
} from '../../scripts/examples/run-source-free-ts-wasm-browser.mjs';

const root = resolve(import.meta.dirname, '../..');
const runnerPath = resolve(root, 'scripts/examples/run-source-free-ts-wasm-browser.mjs');

test('通用 source-free 浏览器 runner 只接受 required 三引擎', () => {
  for (const browser of ['chromium', 'firefox', 'webkit']) {
    const parsed = parseBrowserArguments([
      '--browser', browser,
      '--module', 'platform',
      '--package', '@openfsn/ofsl-platform',
      '--release-version', '2.1.0',
      '--example-dir', 'examples/platform-v2/typescript',
    ]);
    assert.equal(parsed.browser, browser);
    assert.equal(parsed.module, 'platform');
  }
  assert.throws(
    () => parseBrowserArguments([
      '--browser', '..\\outside',
      '--module', 'platform',
      '--package', '@openfsn/ofsl-platform',
      '--release-version', '2.1.0',
      '--example-dir', 'examples/platform-v2/typescript',
    ]),
    /browser/u,
  );
});

test('通用 source-free 浏览器 runner 复用正式 tgz 隔离消费入口且不含 platform 编排', () => {
  const source = readFileSync(runnerPath, 'utf8');
  assert.match(source, /runSourceFreeTsWasmModule/u);
  assert.match(source, /consumer-receipt\.json/u);
  assert.match(source, /PLAYWRIGHT_BROWSERS_PATH/u);
  assert.match(source, /createServer/u);
  assert.doesNotMatch(source, /@openfsn\/ofsl-platform|CPU\.list|Runtime\.info|P005/iu);
  assert.doesNotMatch(source, /npm\s+install|generate-from-idl|build-module-wasm|pack:sdk|materialize:sdk/u);
});

test('浏览器 import map 只映射隔离安装后的公开入口', () => {
  const runRoot = resolve(root, 'temp/examples/ts-wasm/run-fixture');
  const map = createBrowserImportMap(runRoot, {
    packages: {
      platform: {
        name: '@openfsn/ofsl-platform',
        entry: resolve(runRoot, 'node_modules/@openfsn/ofsl-platform/Platform.js'),
      },
      runtime: {
        name: '@openfsn/ofsl-runtime',
        entry: resolve(runRoot, 'node_modules/@openfsn/ofsl-runtime/dist/index.js'),
      },
    },
  });
  assert.deepEqual(map, {
    imports: {
      '@openfsn/ofsl-platform': '/node_modules/@openfsn/ofsl-platform/Platform.js',
      '@openfsn/ofsl-runtime': '/node_modules/@openfsn/ofsl-runtime/dist/index.js',
    },
  });
});

test('浏览器资产不存在必须标为环境不可用，不能伪装 pass/skip', () => {
  const missing = resolve(root, 'temp/tests/source-free-browser/missing');
  assert.throws(
    () => inspectPlaywrightEnvironment({
      browser: 'chromium',
      playwrightRoot: missing,
      browsersRoot: missing,
    }),
    (error) => error instanceof SourceFreeBrowserEnvironmentUnavailableError
      && /Playwright/u.test(error.message),
  );
  assert.equal(existsSync(missing), false);
});

test('Playwright 必须在加载前绑定共享浏览器资产目录', () => {
  const browsersRoot = process.env.PLAYWRIGHT_BROWSERS_PATH;
  assert.ok(browsersRoot, '必须配置 PLAYWRIGHT_BROWSERS_PATH');
  const normalizedBrowsersRoot = resolve(browsersRoot);
  const unboundBrowsersRoot = resolve(root, 'temp/tests/source-free-browser/missing');
  assert.equal(existsSync(unboundBrowsersRoot), false);
  process.env.PLAYWRIGHT_BROWSERS_PATH = unboundBrowsersRoot;
  try {
    const environment = inspectPlaywrightEnvironment({
      browser: 'chromium',
      browsersRoot: normalizedBrowsersRoot,
    });
    assert.equal(process.env.PLAYWRIGHT_BROWSERS_PATH, normalizedBrowsersRoot);
    assert.equal(environment.engine.executablePath(), environment.executablePath);
    assert.ok(environment.executablePath.startsWith(normalizedBrowsersRoot));
    assert.equal(existsSync(environment.executablePath), true);
  } finally {
    process.env.PLAYWRIGHT_BROWSERS_PATH = browsersRoot;
  }
});

test('浏览器尚未启动的 Playwright 失败归为 blocked，页面 case 失败仍为 fail', () => {
  const launchFailure = classifyBrowserLaunchFailure(
    new Error('browserType.launch: Timeout 30000ms exceeded. RenderCompositorSWGL failed mapping default framebuffer'),
    'firefox',
  );
  assert.ok(launchFailure instanceof SourceFreeBrowserEnvironmentUnavailableError);
  assert.match(launchFailure.message, /firefox/u);
  assert.equal(classifyBrowserLaunchFailure(new Error('浏览器 case 未返回 PASS JSON'), 'firefox'), null);
});

test('浏览器 receipt 继承预检的冻结候选与独立消费 artifacts 证据', () => {
  const sharedManifest = { digest: 'a'.repeat(64), files: [{ path: 'candidate.wasm', sha256: 'b'.repeat(64), bytes: 2 }] };
  const consumedArtifacts = { digest: 'c'.repeat(64), files: [] };
  const candidate = {
    module: 'platform',
    releaseVersion: '2.1.0',
    sourceTreeDigest: 'd'.repeat(64),
    artifactManifestDigest: sharedManifest.digest,
  };
  const receipt = browserReceiptFromPreflight({
    runRoot: resolve(root, 'temp/tests/source-free-browser/receipt-inheritance'),
    receipt: {
      source: { kind: 'formal-tgz', checkout: { digest: candidate.sourceTreeDigest } },
      module: 'platform',
      releaseVersion: '2.1.0',
      caseEntry: 'src/case.ts',
      status: 'blocked',
      reason: '浏览器预检 blocked',
      packages: {},
      wasm: null,
      wasmGlue: null,
      commands: [],
      artifactManifest: sharedManifest,
      consumedArtifacts,
      candidate,
      environment: {},
      target: { host: 'web' },
      command: { exitCode: 3 },
      exitCode: 3,
    },
  }, { browser: 'firefox' });
  assert.deepEqual(receipt.artifactManifest, sharedManifest);
  assert.deepEqual(receipt.consumedArtifacts, consumedArtifacts);
  assert.deepEqual(receipt.candidate, candidate);
  assert.equal(receipt.browser.engine, 'firefox');
});
