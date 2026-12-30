#!/usr/bin/env node
import crypto from 'node:crypto';
import { createReadStream, existsSync, readFileSync } from 'node:fs';
import http from 'node:http';
import { dirname, extname, resolve, sep } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { configureBrowserTempEnvironment, createFixtureSocketLifecycle } from './networkV2StandardWebHarness.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const engineName = process.argv.find((arg) => arg.startsWith('--browser='))?.slice('--browser='.length) ?? 'chromium';
configureBrowserTempEnvironment(root, engineName);

const playwrightRoot = resolve(root, 'temp/tools/playwright-1.62.1');
const browsersRoot = process.env.PLAYWRIGHT_BROWSERS_PATH
  ? resolve(process.env.PLAYWRIGHT_BROWSERS_PATH)
  : '';
const packagePath = resolve(playwrightRoot, 'node_modules/playwright/package.json');
if (!existsSync(packagePath) || !browsersRoot || !existsSync(browsersRoot)) throw new Error('项目内 Playwright 或 PLAYWRIGHT_BROWSERS_PATH 指向的共享浏览器资产缺失');
process.env.PLAYWRIGHT_BROWSERS_PATH = browsersRoot;
const require = createRequire(resolve(playwrightRoot, 'package.json'));
const playwright = require('playwright');
const engine = playwright[engineName];
if (!engine) throw new Error(`Playwright 未提供 ${engineName}`);
const fixtureSockets = createFixtureSocketLifecycle();

const server = http.createServer((request, response) => {
  if (request.url === '/fixture/http') {
    response.writeHead(200, { 'content-type': 'text/plain', 'access-control-allow-origin': '*' });
    response.end('browser-http');
    return;
  }
  if (request.url === '/' || request.url === '/blank') {
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    response.end('<!doctype html><meta charset="utf-8"><title>OFSL Network V2</title>');
    return;
  }
  const pathname = decodeURIComponent(new URL(request.url, 'http://127.0.0.1').pathname).replace(/^\/+/, '');
  const path = resolve(root, pathname);
  if (!path.startsWith(`${root}${sep}`) || !existsSync(path)) {
    response.writeHead(404);
    response.end();
    return;
  }
  const type = extname(path) === '.js' ? 'text/javascript; charset=utf-8' : 'application/octet-stream';
  response.writeHead(200, { 'content-type': type, 'access-control-allow-origin': '*' });
  createReadStream(path).pipe(response);
});

server.on('upgrade', (request, socket) => {
  fixtureSockets.track(socket);
  if (request.url !== '/fixture/ws') {
    socket.destroy();
    return;
  }
  const key = request.headers['sec-websocket-key'];
  const accept = crypto.createHash('sha1').update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64');
  socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
  socket.on('data', (frame) => echoWebSocketFrame(socket, frame));
});

await new Promise((resolvePromise, reject) => {
  server.once('error', reject);
  server.listen(0, '127.0.0.1', resolvePromise);
});
const port = server.address().port;
const origin = `http://127.0.0.1:${port}`;
let browser;
let result;
try {
  const launchOptions = engineName === 'firefox'
    ? {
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
      }
    : { headless: true, timeout: 30_000 };
  browser = await engine.launch(launchOptions);
  const page = await browser.newPage();
  await page.goto(`${origin}/blank`);
  result = await page.evaluate(async ({ origin: base, port: fixturePort }) => {
    const runtime = await import(`${base}/packages/ofsl-runtime/dist/index.js`);
    const encoder = new TextEncoder();
    const decoder = new TextDecoder();
    const json = (value) => encoder.encode(JSON.stringify(value));

    const httpFactory = runtime.createBrowserNetworkHttpModuleFactory();
    const httpWasm = await runtime.loadOfslWasm('network_http', { moduleFactory: httpFactory, noCache: true });
    const httpAuth = await httpWasm.createContext(['network.http.execute']);
    const execute = await httpWasm.callNoHandle('ofsn_http_execute', [httpAuth,
      json({ body: null, headers: null, method: 'GET', url: `${base}/fixture/http` }),
      new Uint8Array(),
      json({ cookies: null, decompress: null, maxRedirects: null, maxResponseBytes: '1024', provider: 3, proxy: null, redirect: 2, timeoutMs: 3000, version: null }),
    ], { kind: 'resource' });
    await httpWasm.callNoHandle('ofsn_http_execute_operation_poll', [execute], { outputs: [{ name: 'state', kind: 'int32' }] });
    const httpHead = JSON.parse(decoder.decode(await httpWasm.callBytesVector('ofsn_http_execute_operation_take_head_json', execute, [])));
    const httpBody = decoder.decode(await httpWasm.callBytesVector('ofsn_http_execute_operation_take_body_bytes', execute, []));
    await httpWasm.destroyHandle('ofsn_http_execute_operation_destroy', execute);
    await httpAuth.destroy();

    const wsFactory = runtime.createBrowserNetworkWebSocketModuleFactory();
    const wsWasm = await runtime.loadOfslWasm('network_websocket', { moduleFactory: wsFactory, noCache: true });
    const wsAuth = await wsWasm.createContext(['network.websocket.connect', 'network.websocket.read', 'network.websocket.write', 'network.websocket.close']);
    const connect = await wsWasm.callNoHandle('ofsn_websocket_connect', [wsAuth,
      encoder.encode(`ws://127.0.0.1:${fixturePort}/fixture/ws`),
      json({ headers: null, maxMessageBytes: '1024', provider: 3, subprotocols: [], timeoutMs: 3000 }),
    ], { kind: 'resource' });
    await wsWasm.callNoHandle('ofsn_websocket_connect_operation_poll', [connect], { outputs: [{ name: 'state', kind: 'int32' }] });
    const connection = await wsWasm.callNoHandle('ofsn_websocket_connect_operation_take_connection', [connect], { kind: 'resource' });
    await wsWasm.destroyHandle('ofsn_websocket_connect_operation_destroy', connect);
    const write = await wsWasm.callNoHandle('ofsn_websocket_connection_write', [wsAuth,
      connection, json({ kind: 'text' }), encoder.encode('browser-ws'), json({ provider: 3, timeoutMs: 3000 }),
    ], { kind: 'resource' });
    await wsWasm.callNoHandle('ofsn_websocket_connection_write_operation_poll', [write], { outputs: [{ name: 'state', kind: 'int32' }] });
    await wsWasm.callNoHandle('ofsn_websocket_connection_write_operation_take', [write], 'void');
    await wsWasm.destroyHandle('ofsn_websocket_connection_write_operation_destroy', write);
    const read = await wsWasm.callNoHandle('ofsn_websocket_connection_read', [wsAuth, connection, json({ maxMessageBytes: '1024', timeoutMs: 3000 })], { kind: 'resource' });
    await wsWasm.callNoHandle('ofsn_websocket_connection_read_operation_poll', [read], { outputs: [{ name: 'state', kind: 'int32' }] });
    const wsBody = decoder.decode(await wsWasm.callBytesVector('ofsn_websocket_connection_read_operation_take_payload_bytes', read, []));
    await wsWasm.destroyHandle('ofsn_websocket_connection_read_operation_destroy', read);
    await wsWasm.destroyHandle('ofsn_websocket_connection_destroy', connection);
    await wsAuth.destroy();
    return { http: { status: httpHead.head.status, body: httpBody }, websocket: { body: wsBody } };
  }, { origin, port });
  if (result.http.status !== 200 || result.http.body !== 'browser-http' || result.websocket.body !== 'browser-ws') {
    throw new Error(`Network browser result 不符合预期：${JSON.stringify(result)}`);
  }
} finally {
  fixtureSockets.beginTeardown();
  try {
    await browser?.close();
  } finally {
    try {
      await fixtureSockets.finishTeardown();
    } finally {
      await new Promise((resolvePromise) => server.close(resolvePromise));
    }
  }
}
const packageVersion = JSON.parse(readFileSync(packagePath, 'utf8')).version;
process.stdout.write(`${JSON.stringify({ status: 'passed', engine: engineName, equivalentFor: engineName === 'webkit' ? 'safari' : undefined, playwright: packageVersion, result })}\n`);

function echoWebSocketFrame(socket, frame) {
  if (frame.length < 6) return;
  const opcode = frame[0] & 0x0f;
  let length = frame[1] & 0x7f;
  let offset = 2;
  if (length === 126) { length = frame.readUInt16BE(offset); offset += 2; }
  const mask = frame.subarray(offset, offset + 4);
  offset += 4;
  const payload = Buffer.from(frame.subarray(offset, offset + length));
  for (let index = 0; index < payload.length; index += 1) payload[index] ^= mask[index % 4];
  if (opcode === 8) {
    fixtureSockets.end(socket, Buffer.from([0x88, 0x00]));
    return;
  }
  socket.write(Buffer.concat([Buffer.from([0x80 | opcode, payload.length]), payload]));
}
