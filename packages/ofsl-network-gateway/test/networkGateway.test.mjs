import assert from 'node:assert/strict';
import { connect } from 'node:net';
import { test } from 'node:test';

import { createNetworkGateway, validateGatewayDestination } from '../dist/index.js';

const protocolVersion = 'ofsl-network-gateway/1';

function createFixtureConfig() {
  return {
    protocolVersion,
    managementEndpoint: { host: '127.0.0.1', port: 0 },
    dataEndpoints: [{ transport: 'websocket', host: '127.0.0.1', port: 0 }],
    auth: { secretRef: 'test/gateway-token' },
    listenerAllowlist: ['tcp', 'http', 'websocket'].map((protocol) => ({
      protocol,
      hosts: ['127.0.0.1'],
      ports: [0],
      allowLoopback: true,
    })),
    destinationRules: { allowedHosts: ['example.test'], allowedPorts: [443], denyPrivate: true },
    dnsPolicy: { recheck: true, denyPrivate: true },
    quota: { maxConnections: 4, maxListeners: 2, maxSessions: 4, maxFrameBytes: 65536, idleTimeoutMs: 5000 },
    policyRevision: 'test-policy-1',
  };
}

function createFixtureDependencies(audit = []) {
  return {
    secretProvider: {
      async resolve(reference) {
        assert.equal(reference, 'test/gateway-token');
        return 'fixture-token';
      },
    },
    auditSink: {
      record(event) {
        audit.push(event);
      },
    },
  };
}

test('Gateway 配置校验拒绝明文 secret、空 allowlist 与缺失配额', () => {
  assert.throws(() => createNetworkGateway({ ...createFixtureConfig(), auth: { token: 'forbidden' } }, createFixtureDependencies()), /secretRef/u);
  assert.throws(() => createNetworkGateway({ ...createFixtureConfig(), listenerAllowlist: [] }, createFixtureDependencies()), /allowlist/u);
  assert.throws(() => createNetworkGateway({ ...createFixtureConfig(), quota: { maxConnections: 1 } }, createFixtureDependencies()), /quota/u);
});

test('validateGatewayDestination 阻断私网、loopback、metadata 与未授权目标', async () => {
  const policy = createFixtureConfig();
  await assert.rejects(() => validateGatewayDestination(policy, '169.254.169.254', 443, ['169.254.169.254']), /目标地址/u);
  await assert.rejects(() => validateGatewayDestination(policy, 'example.test', 443, ['127.0.0.1']), /目标地址/u);
  await assert.rejects(() => validateGatewayDestination(policy, 'denied.test', 443, ['203.0.113.10']), /目标 host/u);
  await assert.rejects(() => validateGatewayDestination(policy, 'example.test', 80, ['203.0.113.10']), /目标 port/u);

  const valid = await validateGatewayDestination(policy, 'example.test', 443, ['203.0.113.10']);
  assert.equal(valid.host, 'example.test');
  assert.equal(valid.port, 443);
});

test('Gateway 提供脱敏 /health 与鉴权 WebSocket TCP tunnel', { timeout: 15_000 }, async (t) => {
  const audit = [];
  const gateway = createNetworkGateway(createFixtureConfig(), createFixtureDependencies(audit));
  t.after(async () => gateway.stop({ graceMs: 1000 }));
  const info = await gateway.start();
  assert.equal(info.protocolVersion, protocolVersion);
  assert.equal(JSON.stringify(info).includes('fixture-token'), false);

  const denied = await fetch(`${info.managementEndpoint}/health`);
  assert.equal(denied.status, 401);
  const health = await fetch(`${info.managementEndpoint}/health`, {
    headers: { authorization: 'Bearer fixture-token' },
  });
  assert.equal(health.status, 200);
  assert.equal((await health.json()).readiness, 'ready');

  const socket = new WebSocket(info.dataEndpoints[0]);
  const messages = [];
  socket.addEventListener('message', (event) => messages.push(JSON.parse(String(event.data))));
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true });
    socket.addEventListener('error', reject, { once: true });
  });
  socket.send(JSON.stringify({ type: 'authenticate', protocolVersion, token: 'fixture-token' }));
  await waitFor(messages, (msg) => msg.type === 'authenticated');
  socket.send(JSON.stringify({ type: 'listen', requestId: 'l-1', protocol: 'tcp', host: '127.0.0.1', port: 0 }));
  const ready = await waitFor(messages, (msg) => msg.type === 'listener_ready');

  const client = connect({ host: ready.endpoint.host, port: ready.endpoint.port });
  t.after(() => client.destroy());
  const opened = await waitFor(messages, (msg) => msg.type === 'session_open');
  client.write('ping-from-tcp');
  const inbound = await waitFor(messages, (msg) => msg.type === 'session_frame');
  assert.equal(Buffer.from(inbound.data, 'base64').toString('utf8'), 'ping-from-tcp');

  socket.send(JSON.stringify({
    type: 'session_data',
    sessionId: opened.sessionId,
    data: Buffer.from('pong-from-ws').toString('base64'),
    end: false,
  }));
  const reply = await new Promise((resolve, reject) => {
    client.once('data', resolve);
    client.once('error', reject);
  });
  assert.equal(reply.toString('utf8'), 'pong-from-ws');
  socket.close(1000, 'done');
  assert.ok(audit.some((event) => event.type === 'session_open'));
});

test('Gateway 支持 HTTP SSE 流式推送、协议头保护、1 MiB 上限与 ack 错误透传', { timeout: 15_000 }, async (t) => {
  const gateway = createNetworkGateway({
    ...createFixtureConfig(),
    quota: { maxConnections: 4, maxListeners: 2, maxSessions: 16, maxFrameBytes: 2 * 1024 * 1024, idleTimeoutMs: 5000 },
  }, createFixtureDependencies());
  t.after(async () => gateway.stop({ graceMs: 1000 }));
  const info = await gateway.start();

  const socket = new WebSocket(info.dataEndpoints[0]);
  const messages = [];
  socket.addEventListener('message', (event) => messages.push(JSON.parse(String(event.data))));
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true });
    socket.addEventListener('error', reject, { once: true });
  });
  socket.send(JSON.stringify({ type: 'authenticate', protocolVersion, token: 'fixture-token' }));
  await waitFor(messages, (msg) => msg.type === 'authenticated');
  socket.send(JSON.stringify({ type: 'listen', requestId: 'l-sse', protocol: 'http', host: '127.0.0.1', port: 0 }));
  const ready = await waitFor(messages, (msg) => msg.type === 'listener_ready' && msg.requestId === 'l-sse');

  const responsePromise = fetch(`http://${ready.endpoint.host}:${ready.endpoint.port}/sse`);
  const frameMsg = await waitFor(messages, (msg) => msg.type === 'session_frame' && msg.metadata?.kind === 'http_request');

  // 超过 1 MiB 的 SSE 事件应被拒绝并返回 statusCode = -6。
  socket.send(JSON.stringify({
    type: 'session_frame',
    requestId: 'sse-oversize',
    sessionId: frameMsg.sessionId,
    metadata: {
      kind: 'http_response',
      requestId: frameMsg.metadata.requestId,
      status: 200,
      headers: { entries: [{ name: 'content-type', value: 'text/plain' }, { name: 'x-gw', value: '1' }] },
      eventStream: true,
      end: false,
    },
    data: Buffer.alloc(1024 * 1024 + 1, 0x61).toString('base64'),
  }));
  const oversizeErr = await waitFor(messages, (msg) => msg.type === 'error' && msg.requestId === 'sse-oversize');
  assert.equal(oversizeErr.statusCode, -6);

  socket.send(JSON.stringify({
    type: 'session_frame',
    requestId: 'sse-1',
    sessionId: frameMsg.sessionId,
    metadata: {
      kind: 'http_response',
      requestId: frameMsg.metadata.requestId,
      status: 200,
      headers: { entries: [{ name: 'content-type', value: 'text/plain' }, { name: 'x-gw', value: '1' }] },
      eventStream: true,
      end: false,
    },
    data: Buffer.from('data: hello\n\n').toString('base64'),
  }));
  await waitFor(messages, (msg) => msg.type === 'session_frame_ack' && msg.requestId === 'sse-1');

  socket.send(JSON.stringify({
    type: 'session_frame',
    requestId: 'sse-2',
    sessionId: frameMsg.sessionId,
    metadata: {
      kind: 'http_response',
      requestId: frameMsg.metadata.requestId,
      status: 200,
      headers: { entries: [] },
      eventStream: true,
      end: true,
    },
    data: Buffer.from('data: bye\n\n').toString('base64'),
  }));
  await waitFor(messages, (msg) => msg.type === 'session_frame_ack' && msg.requestId === 'sse-2');

  const response = await responsePromise;
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'text/event-stream');
  assert.equal(response.headers.get('cache-control'), 'no-cache');
  assert.equal(response.headers.get('x-gw'), '1');
  assert.equal(await response.text(), 'data: hello\n\ndata: bye\n\n');
  socket.close(1000, 'done');
});

async function waitFor(messages, predicate) {
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    const found = messages.find(predicate);
    if (found) return found;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error('等待 Gateway 消息超时');
}
