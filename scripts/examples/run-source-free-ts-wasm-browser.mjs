#!/usr/bin/env node
import { createServer } from 'node:http';
import {
  createReadStream,
  existsSync,
  mkdirSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, extname, isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  ConsumerEnvironmentUnavailableError,
  classifyConsumerFailure,
} from '../evidence/consumer-receipt.mjs';
import {
  parseArguments,
  runSourceFreeTsWasmModule,
  stringifyJsonProjection,
} from './run-source-free-ts-wasm-module.mjs';
import { createPreferredPlaywrightEnvironment } from './playwright-toolchain.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const defaultPlaywrightRoot = resolve(root, 'temp/tools/playwright-1.62.1');
const defaultBrowsersRoot = process.env.PLAYWRIGHT_BROWSERS_PATH
  ? resolve(process.env.PLAYWRIGHT_BROWSERS_PATH)
  : undefined;
const supportedBrowsers = new Set(['chromium', 'firefox', 'webkit']);
const resultKey = '__OFSL_SOURCE_FREE_BROWSER__';

export class SourceFreeBrowserEnvironmentUnavailableError extends ConsumerEnvironmentUnavailableError {}

function readBrowserOption(args) {
  const matches = args.filter((value) => value === '--browser' || value.startsWith('--browser='));
  if (matches.length !== 1) throw new Error('必须且只能提供一次 --browser');
  const flag = matches[0];
  const index = args.indexOf(flag);
  const browser = flag.startsWith('--browser=') ? flag.slice('--browser='.length) : args[index + 1];
  if (!supportedBrowsers.has(browser)) throw new Error(`browser 必须是 chromium、firefox 或 webkit：${browser ?? ''}`);
  return browser;
}

export function parseBrowserArguments(args = process.argv.slice(2)) {
  return { ...parseArguments(args), browser: readBrowserOption(args) };
}

function webPathInside(runRoot, path, label) {
  const child = relative(resolve(runRoot), resolve(path));
  if (!child || child.startsWith('..') || isAbsolute(child)) throw new Error(`${label} 越过隔离目录`);
  return `/${child.replaceAll('\\', '/')}`;
}

export function createBrowserImportMap(runRoot, receipt) {
  const imports = {};
  for (const item of Object.values(receipt.packages ?? {})) {
    if (!item?.name || !item?.entry) throw new Error('浏览器 import map 缺少安装包公开入口');
    imports[item.name] = webPathInside(runRoot, item.entry, item.name);
  }
  return { imports };
}

export function inspectPlaywrightEnvironment({
  browser,
  playwrightRoot,
  playwrightPackageRoot,
  browsersRoot = defaultBrowsersRoot,
  environment = process.env,
  sourceRepoRoot = root,
}) {
  if (!supportedBrowsers.has(browser)) throw new Error(`不支持 browser engine：${browser}`);
  const packageRoot = playwrightPackageRoot ?? (playwrightRoot ? resolve(playwrightRoot, 'node_modules/playwright') : null);
  if (!browsersRoot || !existsSync(browsersRoot)) {
    throw new SourceFreeBrowserEnvironmentUnavailableError('Playwright 共享浏览器资产缺失：请检查 PLAYWRIGHT_BROWSERS_PATH');
  }
  let selected;
  try {
    const ownerTools = resolve(sourceRepoRoot, 'temp/tools');
    const packageRelation = packageRoot ? relative(ownerTools, resolve(packageRoot)) : '';
    const isSourcePackage = packageRoot && packageRelation !== '..'
      && !packageRelation.startsWith(`..${sep}`) && !isAbsolute(packageRelation);
    selected = createPreferredPlaywrightEnvironment({
      environment: { ...environment, PLAYWRIGHT_BROWSERS_PATH: resolve(browsersRoot) },
      sourceRepoRoot,
      browser,
      ...(packageRoot
        ? {
          globalRoots: isSourcePackage ? [] : [packageRoot],
          fallbackRoot: packageRoot,
        }
        : {}),
    });
  } catch (error) {
    throw new SourceFreeBrowserEnvironmentUnavailableError(`Playwright 或浏览器缓存不可用：${error instanceof Error ? error.message : String(error)}`);
  }
  process.env.PLAYWRIGHT_BROWSERS_PATH = selected.cacheRoot;
  let playwright;
  try {
    const require = createRequire(resolve(selected.packageRoot, 'package.json'));
    playwright = require(selected.packageRoot);
  } catch (error) {
    throw new SourceFreeBrowserEnvironmentUnavailableError(`Playwright 无法加载：${error instanceof Error ? error.message : String(error)}`);
  }
  const engine = playwright[browser];
  if (!engine) throw new SourceFreeBrowserEnvironmentUnavailableError(`Playwright 未提供 ${browser}`);
  const executablePath = engine.executablePath();
  if (!executablePath || !existsSync(executablePath)) {
    throw new SourceFreeBrowserEnvironmentUnavailableError(`${browser} 浏览器资产缺失：${executablePath || '未解析'}`);
  }
  return {
    playwright,
    engine,
    playwrightVersion: selected.version,
    playwrightSource: selected.source,
    playwrightPackageRoot: selected.packageRoot,
    playwrightTreeSha256: selected.treeSha256,
    executablePath: selected.executablePath,
    browsersRoot: selected.cacheRoot,
  };
}

function configureBrowserTempEnvironment(runRoot, browser, environment = process.env) {
  const tempRoot = resolve(runRoot, 'browser-temp', browser);
  mkdirSync(tempRoot, { recursive: true });
  environment.TEMP = tempRoot;
  environment.TMP = tempRoot;
  environment.TMPDIR = tempRoot;
  return tempRoot;
}

function contentType(path) {
  return new Map([
    ['.html', 'text/html; charset=utf-8'],
    ['.js', 'text/javascript; charset=utf-8'],
    ['.json', 'application/json; charset=utf-8'],
    ['.wasm', 'application/wasm'],
    ['.map', 'application/json; charset=utf-8'],
  ]).get(extname(path).toLowerCase()) ?? 'application/octet-stream';
}

function safeInlineJson(value) {
  return JSON.stringify(value).replaceAll('<', '\\u003c');
}

function browserPage(runRoot, receipt, options) {
  const importMap = createBrowserImportMap(runRoot, receipt);
  const casePath = options.caseEntry.replace(/\\/gu, '/').replace(/\.tsx?$/u, '.js');
  const compiledCase = casePath.startsWith('src/') ? `typescript/build/${casePath.slice('src/'.length)}` : `typescript/${casePath}`;
  const caseUrl = webPathInside(runRoot, resolve(runRoot, compiledCase), '编译后 case 入口');
  const wasmUrl = webPathInside(runRoot, receipt.wasmGlue, 'WASM glue');
  return `<!doctype html>
<meta charset="utf-8">
<title>OFSL source-free TS/WASM browser consumer</title>
<script type="importmap">${safeInlineJson(importMap)}</script>
<script type="module">
  const key = ${safeInlineJson(resultKey)};
  try {
    const caseModule = await import(${safeInlineJson(caseUrl)});
    const runCase = caseModule[${safeInlineJson(options.caseExport)}];
    if (typeof runCase !== 'function') throw new Error('case 未导出指定函数');
    const result = await runCase(new URL(${safeInlineJson(wasmUrl)}, location.href));
    globalThis[key] = { done: true, result };
  } catch (error) {
    globalThis[key] = { done: true, error: error instanceof Error ? error.stack ?? error.message : String(error) };
  }
</script>
`;
}

async function createStaticServer(runRoot, pageHtml) {
  const rootPrefix = `${resolve(runRoot)}${sep}`;
  const server = createServer((request, response) => {
    const pathname = decodeURIComponent(new URL(request.url ?? '/', 'http://127.0.0.1').pathname);
    if (pathname === '/' || pathname === '/__ofsl_browser__.html') {
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      response.end(pageHtml);
      return;
    }
    const path = resolve(runRoot, pathname.replace(/^\/+/, ''));
    if (!path.startsWith(rootPrefix) || !existsSync(path) || !statSync(path).isFile()) {
      response.writeHead(404);
      response.end();
      return;
    }
    response.writeHead(200, {
      'content-type': contentType(path),
      'cross-origin-opener-policy': 'same-origin',
      'cross-origin-resource-policy': 'same-origin',
    });
    createReadStream(path).pipe(response);
  });
  await new Promise((resolveReady, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolveReady);
  });
  return server;
}

function launchOptions(browser) {
  if (browser !== 'firefox') return { headless: true, timeout: 30_000 };
  return {
    headless: true,
    timeout: 30_000,
    env: {
      ...process.env,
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
  };
}

export function classifyBrowserLaunchFailure(error, browser) {
  const message = error instanceof Error ? error.message : String(error);
  if (!/browserType\.launch|executable doesn'?t exist|host system is missing dependencies|failed to launch/iu.test(message)) return null;
  return new SourceFreeBrowserEnvironmentUnavailableError(`${browser} 浏览器无法在当前环境启动：${message}`);
}

async function runBrowserCase(runRoot, receipt, options, environment) {
  const server = await createStaticServer(runRoot, browserPage(runRoot, receipt, options));
  const port = server.address().port;
  let browserInstance;
  try {
    try {
      browserInstance = await environment.engine.launch(launchOptions(options.browser));
    } catch (error) {
      throw classifyBrowserLaunchFailure(error, options.browser) ?? error;
    }
    const page = await browserInstance.newPage();
    await page.goto(`http://127.0.0.1:${port}/__ofsl_browser__.html`, { waitUntil: 'load' });
    await page.waitForFunction((key) => globalThis[key]?.done === true, resultKey, { timeout: 30_000 });
    const browserResult = await page.evaluate((key) => globalThis[key], resultKey);
    if (browserResult.error) throw new Error(`浏览器 case 失败：${browserResult.error}`);
    if (!browserResult.result || String(browserResult.result.status).toLowerCase() !== 'pass') {
      throw new Error('浏览器 case 未返回 PASS JSON');
    }
    const userAgent = await page.evaluate(() => navigator.userAgent);
    return {
      result: browserResult.result,
      browserVersion: browserInstance.version(),
      userAgent,
    };
  } finally {
    await browserInstance?.close();
    await new Promise((resolveClosed) => server.close(resolveClosed));
  }
}

export function browserReceiptFromPreflight(preflight, options) {
  const exitCode = preflight.receipt.status === 'blocked' ? 3 : 1;
  const receipt = {
    schemaVersion: 'ofsl-ts-wasm-browser-consumer@1',
    source: preflight.receipt.source,
    module: options.module,
    releaseVersion: options.releaseVersion,
    caseEntry: options.caseEntry,
    status: preflight.receipt.status === 'pass' ? 'fail' : preflight.receipt.status,
    reason: preflight.receipt.status === 'pass' ? undefined : preflight.receipt.reason,
    packages: preflight.receipt.packages,
    wasm: preflight.receipt.wasm,
    wasmGlue: preflight.receipt.wasmGlue,
    commands: [...(preflight.receipt.commands ?? [])],
    artifactManifest: preflight.receipt.artifactManifest,
    consumedArtifacts: preflight.receipt.consumedArtifacts,
    candidate: preflight.receipt.candidate,
    environment: preflight.receipt.environment,
    target: { host: 'web', browser: options.browser },
    browser: {
      engine: options.browser,
      equivalentFor: options.browser === 'webkit' ? 'safari' : null,
      playwrightVersion: null,
      playwrightSource: null,
      playwrightPackageRoot: null,
      playwrightTreeSha256: null,
      browserCacheRoot: null,
      browserVersion: null,
      executablePath: null,
      userAgent: null,
    },
    command: {
      executable: process.execPath,
      arguments: process.argv.slice(1),
      exitCode,
    },
    exitCode,
    preflight: {
      status: preflight.receipt.status,
      result: preflight.result,
    },
  };
  if (receipt.status !== 'pass') receipt.result = { status: receipt.status, reason: receipt.reason };
  return receipt;
}

export async function runSourceFreeTsWasmBrowser(options = {}) {
  const normalized = options.module ? options : parseBrowserArguments([]);
  const preflight = await runSourceFreeTsWasmModule(normalized);
  const receipt = browserReceiptFromPreflight(preflight, normalized);
  const receiptPath = resolve(preflight.runRoot, 'consumer-receipt.json');
  if (preflight.receipt.status === 'pass') {
    try {
      configureBrowserTempEnvironment(preflight.runRoot, normalized.browser);
      const browserEnvironment = inspectPlaywrightEnvironment(normalized);
      Object.assign(receipt.browser, {
        playwrightVersion: browserEnvironment.playwrightVersion,
        playwrightSource: browserEnvironment.playwrightSource,
        playwrightPackageRoot: browserEnvironment.playwrightPackageRoot,
        playwrightTreeSha256: browserEnvironment.playwrightTreeSha256,
        browserCacheRoot: browserEnvironment.browsersRoot,
        executablePath: browserEnvironment.executablePath,
      });
      const browserCommand = { name: 'browser-case', command: normalized.browser, args: [], exitCode: 1 };
      receipt.commands.push(browserCommand);
      const browserOutput = await runBrowserCase(preflight.runRoot, preflight.receipt, normalized, browserEnvironment);
      receipt.result = browserOutput.result;
      receipt.browser.browserVersion = browserOutput.browserVersion;
      receipt.browser.userAgent = browserOutput.userAgent;
      receipt.status = 'pass';
      receipt.command.exitCode = 0;
      receipt.exitCode = 0;
      browserCommand.exitCode = 0;
      delete receipt.reason;
    } catch (error) {
      receipt.status = classifyConsumerFailure(error);
      receipt.reason = error instanceof Error ? error.message : String(error);
      receipt.result = { status: receipt.status, reason: receipt.reason };
      receipt.command.exitCode = receipt.status === 'blocked' ? 3 : 1;
      receipt.exitCode = receipt.command.exitCode;
    }
  }
  writeFileSync(receiptPath, `${stringifyJsonProjection(receipt, 2)}\n`, 'utf8');
  return { ...normalized, runRoot: preflight.runRoot, receipt, result: receipt.result ?? null };
}

export async function main(args = process.argv.slice(2)) {
  try {
    const output = await runSourceFreeTsWasmBrowser(parseBrowserArguments(args));
    process.stdout.write(`${stringifyJsonProjection({
      status: output.receipt.status,
      browser: output.receipt.browser,
      result: output.result,
      runRoot: output.runRoot,
    })}\n`);
    return output.receipt.command.exitCode;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(`${message}\n`);
    return error instanceof ConsumerEnvironmentUnavailableError ? 3 : 1;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exit(await main());
