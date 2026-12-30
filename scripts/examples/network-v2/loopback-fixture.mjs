import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createServer as createHttpServer } from 'node:http';
import { createServer as createTcpServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const LOOPBACK_FIXTURES = Object.freeze({
  tcp: Object.freeze({ lane: 'tcp', protocol: 'tcp', host: '127.0.0.1', port: 39001 }),
  http: Object.freeze({ lane: 'http', protocol: 'http', host: '127.0.0.1', port: 39003, path: '/hello' }),
  websocket: Object.freeze({ lane: 'websocket', protocol: 'websocket', host: '127.0.0.1', port: 39004, path: '/echo' }),
});

// WHY：主 runner 保持同步 exit-code 契约，探测放到同平台 Node 子进程，避免把整条 consumer DAG 改成异步。
const PROBE_SCRIPT = String.raw`
const net = require('node:net');
const http = require('node:http');
const fixture = JSON.parse(process.argv[1]);
const timeoutMs = 1200;
let finished = false;
function finish(ok, reason = '') {
  if (finished) return;
  finished = true;
  if (reason) process.stderr.write(reason);
  process.exitCode = ok ? 0 : 1;
  setImmediate(() => process.exit(ok ? 0 : 1));
}
function timeout(close) {
  const timer = setTimeout(() => {
    close();
    finish(false, 'loopback fixture 探测超时');
  }, timeoutMs);
  return () => clearTimeout(timer);
}
if (fixture.protocol === 'tcp') {
  const socket = net.createConnection({ host: fixture.host, port: fixture.port });
  const clearTimeout = timeout(() => socket.destroy());
  socket.once('connect', () => { clearTimeout(); socket.end(); finish(true); });
  socket.once('error', (error) => { clearTimeout(); socket.destroy(); finish(false, error.message); });
} else if (fixture.protocol === 'http') {
  const request = http.get({ host: fixture.host, port: fixture.port, path: fixture.path, headers: { connection: 'close' } }, (response) => {
    const clearTimeout = timeout(() => request.destroy());
    response.resume();
    response.once('end', () => {
      clearTimeout();
      const ok = response.statusCode >= 200 && response.statusCode < 400;
      finish(ok, ok ? '' : 'HTTP fixture 返回非预期状态');
    });
  });
  request.setTimeout(timeoutMs, () => request.destroy(new Error('HTTP fixture probe timeout')));
  request.once('error', (error) => finish(false, error.message));
} else if (fixture.protocol === 'websocket') {
  const socket = net.createConnection({ host: fixture.host, port: fixture.port });
  const clearTimeout = timeout(() => socket.destroy());
  socket.once('connect', () => {
    const key = Buffer.from('0123456789abcdef').toString('base64');
    socket.write([
      'GET ' + fixture.path + ' HTTP/1.1',
      'Host: ' + fixture.host + ':' + fixture.port,
      'Upgrade: websocket',
      'Connection: Upgrade',
      'Sec-WebSocket-Key: ' + key,
      'Sec-WebSocket-Version: 13',
      '',
      '',
    ].join('\r\n'));
  });
  socket.on('data', (chunk) => {
    const response = chunk.toString('utf8');
    if (/HTTP\/1\.1 101\s/u.test(response)) {
      clearTimeout();
      socket.destroy();
      finish(true);
    } else if (/\r\n\r\n/u.test(response)) {
      clearTimeout();
      socket.destroy();
      finish(false, 'WebSocket fixture 握手被拒绝');
    }
  });
  socket.once('error', (error) => { clearTimeout(); socket.destroy(); finish(false, error.message); });
} else {
  finish(false, '不支持的 loopback fixture 协议');
}
`;

export function loopbackFixtureForLane(laneName) {
  return LOOPBACK_FIXTURES[laneName] ?? null;
}

export function probeLoopbackFixture(fixture) {
  const result = spawnSync(process.execPath, ['-e', PROBE_SCRIPT, JSON.stringify(fixture)], {
    encoding: 'utf8',
    shell: false,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
    maxBuffer: 1024 * 1024,
  });
  if (result.error || result.status !== 0) {
    return { status: 'blocked', reason: result.stderr || result.error?.message || 'loopback fixture unavailable' };
  }
  return { status: 'pass', stdout: result.stdout || '', stderr: result.stderr || '' };
}

export function preflightLoopbackFixture(laneName, { probe = probeLoopbackFixture } = {}) {
  const fixture = loopbackFixtureForLane(laneName);
  if (!fixture) return { status: 'pass', fixture: null };
  const result = probe(fixture);
  if (result?.status === 'pass' || result?.available === true) return { status: 'pass', fixture, result };
  return {
    status: 'blocked',
    fixture,
    reason: `缺少 ${laneName} loopback fixture ${fixture.host}:${fixture.port}${fixture.path ?? ''}：${result?.reason ?? '不可用'}`,
    result,
  };
}

function trackConnections(server) {
  const sockets = new Set();
  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));
  });
  return () => {
    for (const socket of sockets) socket.destroy();
  };
}

function listen(server, fixture) {
  return new Promise((resolve, reject) => {
    const fail = (error) => {
      server.off('error', fail);
      reject(new Error(`${fixture.lane} loopback fixture 启动失败：${error.message}`));
    };
    server.once('error', fail);
    server.listen(fixture.port, fixture.host, () => {
      server.off('error', fail);
      resolve();
    });
  });
}

function closeServer(server, destroyConnections) {
  destroyConnections();
  return new Promise((resolve, reject) => {
    server.close((error) => {
      if (error && error.code !== 'ERR_SERVER_NOT_RUNNING') reject(error);
      else resolve();
    });
  });
}

function createWebSocketFrame(opcode, payload) {
  if (payload.length >= 65536) throw new Error('loopback WebSocket fixture 不支持超过 64K 的 frame');
  if (payload.length < 126) return Buffer.concat([Buffer.from([0x80 | opcode, payload.length]), payload]);
  const head = Buffer.alloc(4);
  head[0] = 0x80 | opcode;
  head[1] = 126;
  head.writeUInt16BE(payload.length, 2);
  return Buffer.concat([head, payload]);
}

function consumeWebSocketFrames(buffer, socket) {
  let offset = 0;
  while (offset + 2 <= buffer.length) {
    const first = buffer[offset];
    const second = buffer[offset + 1];
    const opcode = first & 0x0f;
    let payloadLength = second & 0x7f;
    let cursor = offset + 2;
    if (payloadLength === 126) {
      if (cursor + 2 > buffer.length) break;
      payloadLength = buffer.readUInt16BE(cursor);
      cursor += 2;
    } else if (payloadLength === 127) {
      socket.destroy(new Error('loopback WebSocket fixture 不支持 64-bit frame length'));
      return Buffer.alloc(0);
    }
    if ((second & 0x80) === 0 || cursor + 4 + payloadLength > buffer.length) break;
    const mask = buffer.subarray(cursor, cursor + 4);
    cursor += 4;
    const payload = Buffer.alloc(payloadLength);
    for (let index = 0; index < payloadLength; index += 1) payload[index] = buffer[cursor + index] ^ mask[index % 4];
    cursor += payloadLength;
    offset = cursor;
    if (opcode === 0x8) {
      socket.write(createWebSocketFrame(0x8, payload));
      socket.end();
      return Buffer.alloc(0);
    }
    if (opcode === 0x1 || opcode === 0x2) socket.write(createWebSocketFrame(opcode, payload));
  }
  return buffer.subarray(offset);
}

function createWebSocketFixture() {
  const server = createTcpServer((socket) => {
    let pending = Buffer.alloc(0);
    let upgraded = false;
    socket.on('data', (chunk) => {
      pending = Buffer.concat([pending, chunk]);
      if (!upgraded) {
        const boundary = pending.indexOf('\r\n\r\n');
        if (boundary < 0) return;
        const request = pending.subarray(0, boundary).toString('utf8');
        pending = pending.subarray(boundary + 4);
        const [requestLine, ...headerLines] = request.split('\r\n');
        const [method, target] = requestLine.split(' ');
        const headers = new Map(headerLines.map((line) => {
          const separator = line.indexOf(':');
          return [line.slice(0, separator).trim().toLowerCase(), line.slice(separator + 1).trim()];
        }));
        const key = headers.get('sec-websocket-key');
        if (method !== 'GET' || target !== LOOPBACK_FIXTURES.websocket.path || typeof key !== 'string') {
          socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
          return;
        }
        const accept = createHash('sha1').update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64');
        socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
        upgraded = true;
      }
      if (upgraded && pending.length > 0) pending = consumeWebSocketFrames(pending, socket);
    });
  });
  return { server, destroyConnections: trackConnections(server) };
}

async function startFixtureServers() {
  const tcp = { server: createTcpServer((socket) => socket.on('data', (chunk) => socket.write(chunk))) };
  tcp.destroyConnections = trackConnections(tcp.server);
  const http = {
    server: createHttpServer((request, response) => {
      if (request.url === LOOPBACK_FIXTURES.http.path && request.method === 'GET') {
        response.writeHead(200, { 'content-type': 'text/plain', connection: 'close' });
        response.end('ofsl-http-hello');
        return;
      }
      if (request.url === '/echo' && request.method === 'POST') {
        const chunks = [];
        request.on('data', (chunk) => chunks.push(chunk));
        request.once('end', () => {
          response.writeHead(200, { 'content-type': 'application/octet-stream', connection: 'close' });
          response.end(Buffer.concat(chunks));
        });
        return;
      }
      response.writeHead(404, { connection: 'close' });
      response.end();
    }),
  };
  http.destroyConnections = trackConnections(http.server);
  const websocket = createWebSocketFixture();
  const servers = [
    { fixture: LOOPBACK_FIXTURES.tcp, ...tcp },
    { fixture: LOOPBACK_FIXTURES.http, ...http },
    { fixture: LOOPBACK_FIXTURES.websocket, ...websocket },
  ];
  try {
    await Promise.all(servers.map(({ server, fixture }) => listen(server, fixture)));
  } catch (error) {
    await Promise.allSettled(servers.map(({ server, destroyConnections }) => closeServer(server, destroyConnections)));
    throw error;
  }
  return {
    fixtures: servers.map(({ fixture }) => fixture),
    close: async () => Promise.all(servers.map(({ server, destroyConnections }) => closeServer(server, destroyConnections))),
  };
}

function delay(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function waitForChildExit(child, timeoutMs) {
  return new Promise((resolve) => {
    if (child.exitCode !== null) {
      resolve();
      return;
    }
    const timer = setTimeout(resolve, timeoutMs);
    child.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

function existingFixtureReadiness(probe) {
  return Object.values(LOOPBACK_FIXTURES).every((fixture) => probe(fixture)?.status === 'pass');
}

// WHY：consumer runner 会同步执行 npm、tsc 与 CMake；fixture 必须独立进程才能在这些阻塞窗口继续响应请求。
export async function startLoopbackFixtureProcess({ probe = probeLoopbackFixture, spawnProcess = spawn } = {}) {
  if (existingFixtureReadiness(probe)) {
    return { fixtures: Object.values(LOOPBACK_FIXTURES), close: async () => undefined };
  }
  const script = fileURLToPath(import.meta.url);
  const child = spawnProcess(process.execPath, [script, '--serve'], {
    shell: false,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stderr = '';
  child.stderr?.on('data', (chunk) => { stderr += chunk.toString('utf8'); });
  const close = async () => {
    if (child.exitCode === null) child.kill();
    await waitForChildExit(child, 5000);
    if (child.exitCode === null) {
      child.kill('SIGKILL');
      await waitForChildExit(child, 1000);
    }
  };
  try {
    for (let attempt = 0; attempt < 40; attempt += 1) {
      if (child.exitCode !== null) {
        if (existingFixtureReadiness(probe)) return { fixtures: Object.values(LOOPBACK_FIXTURES), close: async () => undefined };
        throw new Error(stderr.trim() || `loopback fixture 子进程提前退出：${child.exitCode}`);
      }
      const ready = existingFixtureReadiness(probe);
      if (ready) return { fixtures: Object.values(LOOPBACK_FIXTURES), close };
      await delay(100);
    }
    throw new Error(stderr.trim() || 'loopback fixture 未在 4 秒内就绪');
  } catch (error) {
    await close();
    throw error;
  }
}

async function serveMain() {
  let fixture;
  try {
    fixture = await startFixtureServers();
    process.stdout.write('{"status":"ready"}\n');
    await new Promise((resolve) => {
      const stop = () => fixture.close().finally(resolve);
      process.once('SIGINT', stop);
      process.once('SIGTERM', stop);
    });
    return 0;
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    await fixture?.close().catch(() => undefined);
    return 1;
  }
}

if (process.argv[1] && path.resolve(fileURLToPath(import.meta.url)) === path.resolve(process.argv[1]) && process.argv.includes('--serve')) {
  process.exitCode = await serveMain();
}
