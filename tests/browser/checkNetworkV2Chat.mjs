#!/usr/bin/env node
import { createHash, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ChatAssetBlockedError,
  closeChatAssetServer,
  compileWebClient,
  createChatAssetServer,
  installArtifacts,
  listenChatAssetServer,
} from '../../scripts/examples/network-v2/chat-asset-server.mjs';
import { resolveNetworkV2ReleaseVersion } from '../../scripts/examples/network-v2/run-consumers.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const supportedEngines = new Set(['chromium', 'firefox', 'webkit']);
const chatAssetBoundary = Object.freeze(['/chat/health', '/chat/message', '/chat/ws']);

class BrowserBlockedError extends Error {}

function parseArguments(args = process.argv.slice(2)) {
  const value = (name) => {
    const prefix = `--${name}=`;
    const inline = args.find((arg) => arg.startsWith(prefix));
    if (inline) return inline.slice(prefix.length);
    const index = args.indexOf(`--${name}`);
    return index >= 0 ? args[index + 1] : undefined;
  };
  return {
    releaseVersion: resolveNetworkV2ReleaseVersion(args),
    browser: value('browser') ?? 'chromium',
    httpEndpoint: value('http-endpoint') ?? process.env.OFSL_CHAT_HTTP_ENDPOINT,
    wsEndpoint: value('ws-endpoint') ?? process.env.OFSL_CHAT_WS_ENDPOINT,
    vectorId: value('vector-id'),
    vectorJson: value('vector-json'),
    broadcastReceiverVectorJson: value('broadcast-receiver-vector-json'),
    httpWasmUrl: value('http-wasm-url'),
    wsWasmUrl: value('ws-wasm-url'),
    ciJson: args.includes('--ci-json'),
  };
}

function browserResult(reason, releaseVersion, extra = {}) {
  return {
    schemaVersion: 'ofsl-network-example@1',
    package: '@openfsn/ofsl-network-http+@openfsn/ofsl-network-websocket',
    unit: 'network_chat',
    version: releaseVersion,
    runtime: 'browser-ts-wasm',
    provider: { requested: 'standard-web-browser', resolved: 'standard-web-browser' },
    status: 'blocked',
    reason,
    ...extra,
  };
}

function hashFile(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

function readVectors(vectorJson) {
  const source = vectorJson ? JSON.parse(vectorJson) : JSON.parse(readFileSync(resolve(root, 'tests/modules/network/vectors/network-v2-vectors.json'), 'utf8'));
  const cases = source.cases?.filter((item) => item.scenario === 'network_chat' && item.requiredPlatforms?.includes('web-ts-wasm')) ?? [];
  if (!cases.length) throw new BrowserBlockedError('聊天向量 manifest 缺少 web-ts-wasm 的 NET-CHAT-* case');
  return { source, cases };
}

function selectVector(cases, vectorId) {
  const selected = vectorId ? cases.find((item) => item.id === vectorId) : cases.find((item) => item.id === 'NET-CHAT-WS-MSG-ACK-CHAT-001') ?? cases[0];
  if (!selected) throw new BrowserBlockedError(`未找到 Web 聊天向量：${vectorId}`);
  return selected;
}

function validateEndpoint(value, protocol) {
  if (typeof value !== 'string' || !value) return false;
  try {
    return new URL(value).protocol === protocol;
  } catch {
    return false;
  }
}

export async function runNetworkV2ChatBrowser(options = {}) {
  const releaseVersion = resolveNetworkV2ReleaseVersion(options.releaseVersion === undefined ? [] : ['--release-version', options.releaseVersion]);
  if (options.httpWasmUrl !== undefined || options.wsWasmUrl !== undefined) throw new Error('正式消费者 WASM 地址不可覆写');
  const blockedResult = (reason, extra = {}) => browserResult(reason, releaseVersion, extra);
  const browserName = options.browser ?? 'chromium';
  if (!supportedEngines.has(browserName)) return blockedResult(`不支持 browser engine：${browserName}`);
  const httpEndpoint = options.httpEndpoint ?? process.env.OFSL_CHAT_HTTP_ENDPOINT;
  const wsEndpoint = options.wsEndpoint ?? process.env.OFSL_CHAT_WS_ENDPOINT;
  if (!validateEndpoint(httpEndpoint, 'http:') && !validateEndpoint(httpEndpoint, 'https:')) {
    return blockedResult('缺少有效 Native Server HTTP endpoint；asset server 不提供 /chat/*');
  }
  if (!validateEndpoint(wsEndpoint, 'ws:') && !validateEndpoint(wsEndpoint, 'wss:')) {
    return blockedResult('缺少有效 Native Server WebSocket endpoint；asset server 不提供 /chat/*');
  }
  const playwrightRoot = resolve(root, 'temp/tools/playwright-1.62.1');
  const browsersRoot = process.env.PLAYWRIGHT_BROWSERS_PATH
    ? resolve(process.env.PLAYWRIGHT_BROWSERS_PATH)
    : '';
  const playwrightPackage = resolve(playwrightRoot, 'node_modules/playwright/package.json');
  if (!existsSync(playwrightPackage) || !browsersRoot || !existsSync(browsersRoot)) {
    return blockedResult('缺少项目内 Playwright 或 PLAYWRIGHT_BROWSERS_PATH 指向的共享浏览器资产');
  }
  let vectors;
  try {
    vectors = readVectors(options.vectorJson);
  } catch (error) {
    return blockedResult(error instanceof Error ? error.message : String(error));
  }
  let vector;
  try {
    vector = selectVector(vectors.cases, options.vectorId);
  } catch (error) {
    return blockedResult(error instanceof Error ? error.message : String(error));
  }
  const runRoot = resolve(root, 'temp', 'tests', 'network-v2-chat', browserName, `${Date.now()}-${process.pid}-${randomUUID()}`);
  mkdirSync(runRoot, { recursive: true });
  let asset;
  let browser;
  try {
    const installed = installArtifacts(runRoot, releaseVersion);
    const compiled = compileWebClient(runRoot, installed.sandbox, releaseVersion);
    asset = createChatAssetServer({ runRoot, installed, compiled });
    const { origin } = await listenChatAssetServer(asset.server, 0);
    process.env.PLAYWRIGHT_BROWSERS_PATH = browsersRoot;
    const require = createRequire(resolve(playwrightRoot, 'package.json'));
    const playwright = require('playwright');
    const engine = playwright[browserName];
    if (!engine) throw new BrowserBlockedError(`Playwright 未提供 ${browserName}`);
    const launchOptions = browserName === 'firefox'
      ? {
          headless: true,
          timeout: 30_000,
          env: { ...process.env, MOZ_HEADLESS: '1', MOZ_WEBRENDER: '0', MOZ_DISABLE_GPU_ACCELERATION: '1' },
          firefoxUserPrefs: { 'gfx.webrender.all': false, 'gfx.webrender.force-disabled': true, 'layers.acceleration.disabled': true, 'webgl.disabled': true },
        }
      : { headless: true, timeout: 30_000 };
    try {
      browser = await engine.launch(launchOptions);
    } catch (error) {
      throw new BrowserBlockedError(`无法启动 ${browserName} 浏览器：${error instanceof Error ? error.message : String(error)}`);
    }
    if (options.broadcastReceiverVector && options.broadcastReceiverVector.id !== vector.id) {
      throw new BrowserBlockedError('broadcast receiver vector 必须与 sender 使用同一 case id/room');
    }
    const page = await browser.newPage();
    const consoleMessages = [];
    const pageErrors = [];
    const requests = [];
    const receiverPage = options.broadcastReceiverVector ? await browser.newPage() : null;
    const receiverConsoleMessages = [];
    const receiverPageErrors = [];
    const receiverRequests = [];
    const attachTelemetry = (target, telemetry) => {
      target.on('console', (message) => telemetry.consoleMessages.push({ type: message.type(), text: message.text() }));
      target.on('pageerror', (error) => telemetry.pageErrors.push(String(error)));
      target.on('request', (request) => telemetry.requests.push(request.url()));
    };
    attachTelemetry(page, { consoleMessages, pageErrors, requests });
    if (receiverPage) attachTelemetry(receiverPage, {
      consoleMessages: receiverConsoleMessages,
      pageErrors: receiverPageErrors,
      requests: receiverRequests,
    });
    const queryFor = (pageVector) => new URLSearchParams({
      autoRun: '1',
      httpEndpoint,
      wsEndpoint,
      httpWasmUrl: `${origin}/assets/network_http/network_http.wasm.js`,
      wsWasmUrl: `${origin}/assets/network_websocket/network_websocket.wasm.js`,
      vector: JSON.stringify(pageVector),
    });
    const pageTimeout = Math.max(30_000, vector.timeoutMs ?? 10_000, options.broadcastReceiverVector?.timeoutMs ?? 10_000);
    const waitForResult = (target) => target.waitForFunction(() => globalThis.__OFSL_CHAT_RESULT__ !== undefined, undefined, { timeout: pageTimeout })
      .then(() => target.evaluate(() => globalThis.__OFSL_CHAT_RESULT__));
    let receiverResult;
    let receiverResultPromise;
    if (receiverPage) {
      await receiverPage.goto(`${origin}/index.html?${queryFor(options.broadcastReceiverVector).toString()}`, { waitUntil: 'domcontentloaded', timeout: pageTimeout });
      await receiverPage.waitForFunction(() => globalThis.__OFSL_CHAT_JOINED__ === true, undefined, { timeout: pageTimeout });
      receiverResultPromise = waitForResult(receiverPage);
    }
    await page.goto(`${origin}/index.html?${queryFor(vector).toString()}`, { waitUntil: 'domcontentloaded', timeout: pageTimeout });
    const resultPromise = waitForResult(page);
    const result = await resultPromise;
    if (receiverResultPromise) receiverResult = await receiverResultPromise;
    if (asset.violations.length > 0) {
      return blockedResult('asset server 收到聊天端点请求，违反外部 Native Server 边界', { vectorId: vector.id, assetServer: { origin, violations: asset.violations } });
    }
    let status = result?.status === 'pass' ? 'pass' : result?.status === 'blocked' ? 'blocked' : 'fail';
    const browserEvidence = {
      engine: browserName,
      playwright: JSON.parse(readFileSync(playwrightPackage, 'utf8')).version,
      origin,
      requests,
      consoleMessages,
      pageErrors,
    };
    if (receiverResult) {
      const senderFrames = result?.cases?.[0]?.evidence?.frames ?? [];
      const receiverFrames = receiverResult?.cases?.[0]?.evidence?.frames ?? [];
      const senderAck = vector.broadcast?.senderFrames?.every((frame) => senderFrames.includes(frame)) === true;
      const receiverChat = vector.broadcast?.receiverFrames?.every((frame) => receiverFrames.includes(frame)) === true;
      const senderPass = result?.status === 'pass' && senderAck;
      const receiverPass = receiverResult.status === 'pass' && receiverChat;
      status = senderPass && receiverPass ? 'pass' : result?.status === 'blocked' || receiverResult.status === 'blocked' ? 'blocked' : 'fail';
      browserEvidence.clients = {
        sender: { requests, consoleMessages, pageErrors },
        receiver: { requests: receiverRequests, consoleMessages: receiverConsoleMessages, pageErrors: receiverPageErrors },
      };
      return {
        ...result,
        status,
        cases: [...(result?.cases ?? []), ...(receiverResult?.cases ?? [])],
        passed: (result?.passed ?? 0) + (receiverResult?.passed ?? 0),
        failed: (result?.failed ?? 0) + (receiverResult?.failed ?? 0),
        vectorId: vector.id,
        vectorDigest: hashFile(resolve(root, 'tests/modules/network/vectors/network-v2-vectors.json')),
        broadcast: { sender: result, receiver: receiverResult, senderAck, receiverChat },
        browser: browserEvidence,
        assetServer: { origin, assetOnly: true, rejectedChatRoutes: chatAssetBoundary },
        artifacts: installed.artifacts,
        runRoot,
      };
    }
    return {
      ...result,
      status,
      vectorId: vector.id,
      vectorDigest: hashFile(resolve(root, 'tests/modules/network/vectors/network-v2-vectors.json')),
      browser: { engine: browserName, playwright: JSON.parse(readFileSync(playwrightPackage, 'utf8')).version, origin, requests, consoleMessages, pageErrors },
      assetServer: { origin, assetOnly: true, rejectedChatRoutes: chatAssetBoundary },
      artifacts: installed.artifacts,
      runRoot,
    };
  } catch (error) {
    if (error instanceof BrowserBlockedError || error instanceof ChatAssetBlockedError) return blockedResult(error.message, { vectorId: vector.id, runRoot });
    return {
      ...blockedResult(error instanceof Error ? error.message : String(error), { vectorId: vector.id, runRoot }),
      status: 'fail',
    };
  } finally {
    await browser?.close().catch(() => undefined);
    await closeChatAssetServer(asset?.server);
  }
}

async function main(args = process.argv.slice(2)) {
  let output;
  try {
    const parsed = parseArguments(args);
    const broadcastReceiverVector = parsed.broadcastReceiverVectorJson
      ? JSON.parse(parsed.broadcastReceiverVectorJson)
      : undefined;
    output = await runNetworkV2ChatBrowser({ ...parsed, broadcastReceiverVector });
  } catch (error) {
    output = browserResult(error instanceof Error ? error.message : String(error), null, { status: 'fail' });
  }
  process.stdout.write(`${JSON.stringify(output)}\n`);
  return output.status === 'pass' ? 0 : output.status === 'blocked' ? 3 : 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = await main();
