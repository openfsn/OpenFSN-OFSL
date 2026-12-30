import assert from 'node:assert/strict';
import { connect } from 'node:net';
import { test } from 'node:test';

import { createNetworkGateway, validateGatewayDestination } from '@openfsn/ofsl-network-gateway';
import { createBrowserNetworkServerModuleFactory, loadOfslWasm } from '@openfsn/ofsl-runtime';

// WHY：真实 loopback 同时验证部署基础设施与 Standard Web adapter，不以 mock 代替 Gateway receipt 前置证据。

const protocolVersion = 'ofsl-network-gateway/1';

function config() {
  return {
    protocolVersion,
    managementEndpoint: { host: '127.0.0.1', port: 0 },
    dataEndpoints: [{ transport: 'websocket', host: '127.0.0.1', port: 0 }],
    auth: { secretRef: 'test/gateway-token' },
    listenerAllowlist: ['tcp', 'http', 'websocket'].map((protocol) => ({ protocol, hosts: ['127.0.0.1'], ports: [0], allowLoopback: true })),
    destinationRules: { allowedHosts: ['example.test'], allowedPorts: [443], denyPrivate: true },
    dnsPolicy: { recheck: true, denyPrivate: true },
    quota: { maxConnections: 4, maxListeners: 2, maxSessions: 4, maxFrameBytes: 65536, idleTimeoutMs: 5000 },
    policyRevision: 'test-policy-1',
  };
}

function dependencies(audit = []) {
  return {
    secretProvider: { async resolve(reference) { assert.equal(reference, 'test/gateway-token'); return 'fixture-token'; } },
    auditSink: { record(event) { audit.push(event); } },
  };
}

test('Gateway 配置要求 secret reference、default-deny allowlist 与显式配额', () => {
  assert.throws(() => createNetworkGateway({ ...config(), auth: { token: 'forbidden' } }, dependencies()), /secretRef/u);
  assert.throws(() => createNetworkGateway({ ...config(), listenerAllowlist: [] }, dependencies()), /allowlist/u);
  assert.throws(() => createNetworkGateway({ ...config(), quota: { maxConnections: 1 } }, dependencies()), /quota/u);
});

test('Gateway destination policy 阻断 metadata、loopback、private 与 DNS rebinding', async () => {
  const policy = config();
  await assert.rejects(() => validateGatewayDestination(policy, '169.254.169.254', 443, ['169.254.169.254']), /目标地址/u);
  await assert.rejects(() => validateGatewayDestination(policy, 'example.test', 443, ['127.0.0.1']), /目标地址/u);
  await assert.rejects(() => validateGatewayDestination(policy, 'denied.test', 443, ['203.0.113.10']), /目标 host/u);
  await assert.rejects(() => validateGatewayDestination(policy, 'example.test', 80, ['203.0.113.10']), /目标 port/u);
});

test('Gateway 真实部署提供脱敏 health、鉴权 WebSocket tunnel 与 TCP listener/session', { timeout: 20_000 }, async (t) => {
  const audit = [];
  const gateway = createNetworkGateway(config(), dependencies(audit));
  t.after(async () => gateway.stop({ graceMs: 1000 }));
  const info = await gateway.start();
  assert.equal(info.protocolVersion, protocolVersion);
  assert.deepEqual(info.transports, ['websocket']);
  assert.equal(JSON.stringify(info).includes('fixture-token'), false);

  const denied = await fetch(`${info.managementEndpoint}/health`);
  assert.equal(denied.status, 401);
  const health = await fetch(`${info.managementEndpoint}/health`, { headers: { authorization: 'Bearer fixture-token' } });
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
  await waitFor(messages, (message) => message.type === 'authenticated');
  socket.send(JSON.stringify({ type: 'listen', requestId: 'listen-1', protocol: 'tcp', host: '127.0.0.1', port: 0 }));
  const ready = await waitFor(messages, (message) => message.type === 'listener_ready');

  const client = connect({ host: ready.endpoint.host, port: ready.endpoint.port });
  t.after(() => client.destroy());
  const opened = await waitFor(messages, (message) => message.type === 'session_open');
  client.write('from-native');
  const inbound = await waitFor(messages, (message) => message.type === 'session_frame');
  assert.deepEqual(inbound.metadata, { end: false, kind: 'tcp' });
  assert.equal(Buffer.from(inbound.data, 'base64').toString('utf8'), 'from-native');
  socket.send(JSON.stringify({ type: 'session_data', sessionId: opened.sessionId, data: Buffer.from('from-web').toString('base64'), end: false }));
  assert.equal((await onceData(client)).toString('utf8'), 'from-web');
  socket.send(JSON.stringify({ type: 'session_close', sessionId: opened.sessionId }));
  socket.send(JSON.stringify({ type: 'listener_close', listenerId: ready.listenerId }));
  socket.close(1000, 'done');

  assert.equal(audit.some((event) => JSON.stringify(event).includes('fixture-token')), false);
  assert.ok(audit.some((event) => event.type === 'session_open'));
});

test('Standard Web Server Provider 通过 Gateway 闭合 generated C ABI adapter 语义', { timeout: 20_000 }, async (t) => {
  const gateway = createNetworkGateway(config(), dependencies());
  t.after(async () => gateway.stop({ graceMs: 1000 }));
  const info = await gateway.start();
  const wasm = await loadGatewayRuntime(info.dataEndpoints[0]);
  const context = await wasm.createContext(['network.server.listen', 'network.server.accept', 'network.server.read', 'network.server.write', 'network.server.close']);
  t.after(() => context.destroy());

  const listenOperation = await wasm.callNoHandle('ofsn_server_listen', [context, utf8({
    protocol: 1,
    endpoint: { address: { family: 1, value: '127.0.0.1', scopeId: null }, port: 0 },
    placement: 2,
    tls: null,
    provider: 7,
    limits: { maxSessions: 4, maxFrameBytes: '65536', idleTimeoutMs: 5000, acceptTimeoutMs: 5000 },
  })], { kind: 'resource' });
  await wasm.callNoHandle('ofsn_server_listen_operation_poll', [listenOperation]);
  const listener = await wasm.callNoHandle('ofsn_server_listen_operation_take_listener', [listenOperation]);
  const listenerInfo = JSON.parse(decoder.decode(await wasm.callNoHandle('ofsn_server_listener_info', [context, listener], { kind: 'utf8_json' })));
  assert.equal(listenerInfo.actualPlacement, 2);
  assert.equal(listenerInfo.provider.mode, 7);

  const acceptOperation = await wasm.callNoHandle('ofsn_server_listener_accept', [context, listener, utf8({ timeoutMs: 5000, provider: 7 })], { kind: 'resource' });
  const client = connect({ host: listenerInfo.endpoint.address.value, port: listenerInfo.endpoint.port });
  t.after(() => client.destroy());
  await wasm.callNoHandle('ofsn_server_listener_accept_operation_poll', [acceptOperation]);
  const session = await wasm.callNoHandle('ofsn_server_listener_accept_operation_take_session', [acceptOperation]);
  client.write('provider-in');
  const readOperation = await wasm.callNoHandle('ofsn_server_session_read', [context, session, utf8({ maxBytes: 65536, timeoutMs: 5000 })], { kind: 'resource' });
  await wasm.callNoHandle('ofsn_server_session_read_operation_poll', [readOperation]);
  const metadata = JSON.parse(decoder.decode(await wasm.callBytesVector('ofsn_server_session_read_operation_take_frame_info_json', readOperation, [])));
  const payload = await wasm.callBytesVector('ofsn_server_session_read_operation_take_payload_bytes', readOperation, []);
  assert.deepEqual(metadata, { end: false, kind: 'tcp' });
  assert.equal(decoder.decode(payload), 'provider-in');

  const writeOperation = await wasm.callNoHandle('ofsn_server_session_write', [
    context, session, utf8({ end: false, kind: 'tcp' }), new TextEncoder().encode('provider-out'), utf8(null),
  ], { kind: 'resource' });
  await wasm.callNoHandle('ofsn_server_session_write_operation_poll', [writeOperation]);
  await wasm.callNoHandle('ofsn_server_session_write_operation_take', [writeOperation]);
  assert.equal((await onceData(client)).toString('utf8'), 'provider-out');
  await wasm.destroyHandle('ofsn_server_session_destroy', session);
  await wasm.destroyHandle('ofsn_server_listener_destroy', listener);
});

test('Standard Web Server Provider 通过 Gateway 传递 HTTP request/response frame', { timeout: 20_000 }, async (t) => {
  const gateway = createNetworkGateway(config(), dependencies());
  t.after(async () => gateway.stop({ graceMs: 1000 }));
  const info = await gateway.start();
  const wasm = await loadGatewayRuntime(info.dataEndpoints[0]);
  const context = await wasm.createContext(['network.server.listen', 'network.server.accept', 'network.server.read', 'network.server.write', 'network.server.close']);
  t.after(() => context.destroy());

  const listener = await listenThroughProvider(wasm, context, 2);
  const listenerInfo = JSON.parse(decoder.decode(await wasm.callNoHandle('ofsn_server_listener_info', [context, listener], { kind: 'utf8_json' })));
  const acceptOperation = await wasm.callNoHandle('ofsn_server_listener_accept', [context, listener, utf8({ timeoutMs: 5000, provider: 7 })], { kind: 'resource' });
  const responsePromise = fetch(`http://${listenerInfo.endpoint.address.value}:${listenerInfo.endpoint.port}/items?id=7`, {
    method: 'POST', headers: { 'x-ofsl-test': 'http-frame' }, body: 'request-body',
  });
  await wasm.callNoHandle('ofsn_server_listener_accept_operation_poll', [acceptOperation]);
  const session = await wasm.callNoHandle('ofsn_server_listener_accept_operation_take_session', [acceptOperation]);
  const frame = await readProviderFrame(wasm, context, session);
  assert.equal(frame.metadata.kind, 'http_request');
  assert.equal(frame.metadata.method, 'POST');
  assert.equal(frame.metadata.target, '/items?id=7');
  assert.equal(decoder.decode(frame.payload), 'request-body');
  assert.ok(frame.metadata.headers.entries.some((entry) => entry.name === 'x-ofsl-test' && entry.value === 'http-frame'));

  await writeProviderFrame(wasm, context, session, {
    kind: 'http_response', requestId: frame.metadata.requestId, status: 201,
    headers: { entries: [{ name: 'content-type', value: 'text/plain; charset=utf-8' }] }, end: true,
  }, new TextEncoder().encode('gateway-response'));
  const response = await responsePromise;
  assert.equal(response.status, 201);
  assert.equal(await response.text(), 'gateway-response');
  await wasm.destroyHandle('ofsn_server_session_destroy', session);
  await wasm.destroyHandle('ofsn_server_listener_destroy', listener);
});

test('Standard Web Server Provider 通过 Gateway 传递 WebSocket text frame 与 protocol close', { timeout: 20_000 }, async (t) => {
  const gateway = createNetworkGateway(config(), dependencies());
  t.after(async () => gateway.stop({ graceMs: 1000 }));
  const info = await gateway.start();
  const wasm = await loadGatewayRuntime(info.dataEndpoints[0]);
  const context = await wasm.createContext(['network.server.listen', 'network.server.accept', 'network.server.read', 'network.server.write', 'network.server.close']);
  t.after(() => context.destroy());

  const listener = await listenThroughProvider(wasm, context, 3);
  const listenerInfo = JSON.parse(decoder.decode(await wasm.callNoHandle('ofsn_server_listener_info', [context, listener], { kind: 'utf8_json' })));
  const acceptOperation = await wasm.callNoHandle('ofsn_server_listener_accept', [context, listener, utf8({ timeoutMs: 5000, provider: 7 })], { kind: 'resource' });
  const client = new WebSocket(`ws://${listenerInfo.endpoint.address.value}:${listenerInfo.endpoint.port}/socket`);
  t.after(() => client.close());
  await onceEvent(client, 'open');
  await wasm.callNoHandle('ofsn_server_listener_accept_operation_poll', [acceptOperation]);
  const session = await wasm.callNoHandle('ofsn_server_listener_accept_operation_take_session', [acceptOperation]);
  client.send('browser-message');
  const frame = await readProviderFrame(wasm, context, session);
  assert.deepEqual(frame.metadata, { kind: 'websocket', message: { kind: 'text' } });
  assert.equal(decoder.decode(frame.payload), 'browser-message');

  const reply = onceEvent(client, 'message');
  await writeProviderFrame(wasm, context, session, { kind: 'websocket', message: { kind: 'text' } }, new TextEncoder().encode('gateway-message'));
  assert.equal((await reply).data, 'gateway-message');
  const closeOperation = await wasm.callNoHandle('ofsn_server_session_close', [context, session, utf8(1000), utf8('done')], { kind: 'resource' });
  await wasm.callNoHandle('ofsn_server_session_close_operation_poll', [closeOperation]);
  await wasm.callNoHandle('ofsn_server_session_close_operation_take', [closeOperation]);
  await onceEvent(client, 'close');
  await wasm.destroyHandle('ofsn_server_session_destroy', session);
  await wasm.destroyHandle('ofsn_server_listener_destroy', listener);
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

function onceData(socket) {
  return new Promise((resolve, reject) => {
    socket.once('data', resolve);
    socket.once('error', reject);
  });
}

async function listenThroughProvider(wasm, context, protocol) {
  const operation = await wasm.callNoHandle('ofsn_server_listen', [context, utf8({
    protocol,
    endpoint: { address: { family: 1, value: '127.0.0.1', scopeId: null }, port: 0 },
    placement: 2, tls: null, provider: 7,
    limits: { maxSessions: 4, maxFrameBytes: '65536', idleTimeoutMs: 5000, acceptTimeoutMs: 5000 },
  })], { kind: 'resource' });
  await wasm.callNoHandle('ofsn_server_listen_operation_poll', [operation]);
  return wasm.callNoHandle('ofsn_server_listen_operation_take_listener', [operation]);
}

async function readProviderFrame(wasm, context, session) {
  const operation = await wasm.callNoHandle('ofsn_server_session_read', [context, session, utf8({ maxBytes: 65536, timeoutMs: 5000 })], { kind: 'resource' });
  await wasm.callNoHandle('ofsn_server_session_read_operation_poll', [operation]);
  return {
    metadata: JSON.parse(decoder.decode(await wasm.callBytesVector('ofsn_server_session_read_operation_take_frame_info_json', operation, []))),
    payload: await wasm.callBytesVector('ofsn_server_session_read_operation_take_payload_bytes', operation, []),
  };
}

async function writeProviderFrame(wasm, context, session, metadata, payload) {
  const operation = await wasm.callNoHandle('ofsn_server_session_write', [context, session, utf8(metadata), payload, utf8(null)], { kind: 'resource' });
  await wasm.callNoHandle('ofsn_server_session_write_operation_poll', [operation]);
  await wasm.callNoHandle('ofsn_server_session_write_operation_take', [operation]);
}

function loadGatewayRuntime(gatewayUrl) {
  return loadOfslWasm('network_server', {
    moduleFactory: createBrowserNetworkServerModuleFactory({
      gatewayUrl,
      tokenProvider: async () => 'fixture-token',
    }),
    noCache: true,
  });
}

function onceEvent(target, type) {
  return new Promise((resolve, reject) => {
    target.addEventListener(type, resolve, { once: true });
    target.addEventListener('error', reject, { once: true });
  });
}

const decoder = new TextDecoder();
function utf8(value) {
  return new TextEncoder().encode(JSON.stringify(value));
}
