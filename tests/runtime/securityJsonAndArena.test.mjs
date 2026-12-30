// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave1c-security-baseline-and-fixes
// FIX-14 与 FIX-17 安全回归测试：严格作用域 JSON 解析（超限/重复键/原型污染/孤立代理项）与 MemoryArena fail-closed。

import assert from 'node:assert/strict';
import test from 'node:test';
import {
  MemoryArena,
  OfslWasmModule,
  createBrowserNetworkHttpModuleFactory,
  createBrowserNetworkServerModuleFactory,
  createBrowserNetworkWebSocketModuleFactory,
  parseStrictJson,
  collectDiagnosticFaults,
  registerDiagnosticInstance,
  resetDiagnosticBus,
} from '../../packages/ofsl-runtime/dist/index.js';
import { acceptWebSocket } from '../../packages/ofsl-network-gateway/dist/websocket-server.js';

const encoder = new TextEncoder();

test('FIX-14 parseStrictJson 正常解析合法 string 与 Uint8Array 输入', () => {
  assert.deepEqual(parseStrictJson('{"ok":true,"items":[1,2,"😀"]}'), {
    ok: true,
    items: [1, 2, '😀'],
  });
  const utf8 = encoder.encode('{"nested":{"count":3}}');
  assert.deepEqual(parseStrictJson(utf8), { nested: { count: 3 } });
});

test('FIX-14 parseStrictJson 拒绝重复对象键', () => {
  assert.throws(() => parseStrictJson('{"a":1,"a":2}'), SyntaxError);
  assert.throws(() => parseStrictJson('{"outer":{"k":1,"k":2}}'), SyntaxError);
});

test('FIX-14 parseStrictJson 拒绝 __proto__ / constructor / prototype 原型污染键', () => {
  assert.throws(() => parseStrictJson('{"__proto__":{"polluted":true}}'), SyntaxError);
  assert.throws(() => parseStrictJson('{"nested":{"constructor":{"x":1}}}'), SyntaxError);
  assert.throws(() => parseStrictJson('[{"prototype":{}}]'), SyntaxError);
  assert.equal(({}).polluted, undefined);
});

test('FIX-14 parseStrictJson 拒绝超字节、超深与超节点数载荷', () => {
  // 超字节（默认 1 MiB 与自定义 maxBytes）
  const overCustomBytes = JSON.stringify({ text: 'x'.repeat(256) });
  assert.throws(() => parseStrictJson(overCustomBytes, { maxBytes: 128 }), RangeError);
  const overDefaultBytes = `{"blob":"${'a'.repeat(1048600)}"}`;
  assert.throws(() => parseStrictJson(overDefaultBytes), RangeError);
  assert.throws(() => parseStrictJson(new Uint8Array(1048577)), RangeError);

  // 超深度（默认 64 层）
  const deep65 = `${'['.repeat(65)}0${']'.repeat(65)}`;
  assert.throws(() => parseStrictJson(deep65), RangeError);

  // 超节点数（默认 65536 与自定义 maxNodes）
  assert.throws(() => parseStrictJson('[1,2,3,4]', { maxNodes: 4 }), RangeError);
  const nodes66k = `[${new Array(65536).fill('0').join(',')}]`;
  assert.throws(() => parseStrictJson(nodes66k), RangeError);
});

test('FIX-14 parseStrictJson 拒绝孤立 UTF-16 代理项与非法 UTF-8 字节', () => {
  assert.throws(() => parseStrictJson(`{"bad":"${String.fromCharCode(0xd800)}"}`), TypeError);
  assert.throws(() => parseStrictJson(`{"bad":"${String.fromCharCode(0xdc00)}"}`), TypeError);
  assert.throws(() => parseStrictJson('{"escaped":"\\ud800"}'), TypeError);
  assert.throws(() => parseStrictJson(new Uint8Array([0x7b, 0xff, 0x7d])), SyntaxError);
});

test('FIX-14 运行时各模块消费点均拦截原型污染与重复键', async () => {
  // 1) browser-network-http 权限/参数 JSON 解析
  const httpFactory = createBrowserNetworkHttpModuleFactory();
  const httpInstance = httpFactory();
  const httpModule = new OfslWasmModule('network_http', { instance: httpInstance });
  assert.throws(
    () => httpModule.exports.ofsn_context_create(encoder.encode('["network.http","__proto__"]')),
  );
  // 注入重复键上下文必须被拦截
  assert.throws(
    () => httpModule.exports.ofsn_context_create(encoder.encode('{"a":1,"a":2}')),
  );

  // 2) browser-network-websocket & browser-network-server
  const wsInstance = createBrowserNetworkWebSocketModuleFactory()();
  const wsModule = new OfslWasmModule('network_websocket', { instance: wsInstance });
  assert.throws(
    () => wsModule.exports.ofsn_context_create(encoder.encode('{"__proto__":[]}')),
  );
  const serverInstance = createBrowserNetworkServerModuleFactory({
    gatewayUrl: 'wss://gateway.invalid/v1/tunnel',
    token: 'test-token',
  })();
  const serverModule = new OfslWasmModule('network_server', { instance: serverInstance });
  assert.throws(
    () => serverModule.exports.ofsn_context_create(encoder.encode('{"a":1,"a":2}')),
  );

  // 3) diagnosticBus 快照解析拒绝原型污染与重复键（被隔离不污染宿主且不进入聚合结果）
  resetDiagnosticBus();
  const unregisterProto = registerDiagnosticInstance({
    moduleName: 'diag-proto',
    readFaults: () => '{"__proto__":{"polluted":true}}',
  });
  const unregisterDup = registerDiagnosticInstance({
    moduleName: 'diag-dup',
    readFaults: () => '{"faults":[],"faults":[]}',
  });
  const diagReport = collectDiagnosticFaults();
  assert.equal(diagReport.instances.length, 2);
  assert.match(String(diagReport.instances[0].error), /forbidden prototype pollution key __proto__/);
  assert.match(String(diagReport.instances[1].error), /duplicate object key faults/);
  assert.equal(({}).polluted, undefined);
  unregisterProto();
  unregisterDup();
  resetDiagnosticBus();

  // 4) ofsl-network-gateway WebSocket 控制帧解析拦截原型污染（触发 close(1002) 且不回调 onMessage）
  let onMessageCalled = false;
  let closedCalled = false;
  let endedClosePayload = null;
  const fakeSocket = {
    handlers: new Map(),
    on(event, fn) { this.handlers.set(event, fn); },
    write() {},
    end(chunk) { endedClosePayload = chunk; },
    destroy() {},
  };
  const conn = acceptWebSocket(
    {
      url: '/v1/tunnel',
      headers: {
        upgrade: 'websocket',
        'sec-websocket-version': '13',
        'sec-websocket-key': 'dGhlIHNhbXBsZSBub25jZQ==',
      },
    },
    fakeSocket,
    Buffer.alloc(0),
    {
      maxFrameBytes: 4096,
      onMessage() { onMessageCalled = true; },
      onClose() { closedCalled = true; },
    },
  );
  assert.ok(conn);
  const textPayload = Buffer.from('{"__proto__":{"admin":true}}', 'utf8');
  const maskedFrame = Buffer.alloc(6 + textPayload.length);
  maskedFrame[0] = 0x81;
  maskedFrame[1] = 0x80 | textPayload.length;
  maskedFrame.writeUInt32BE(0x12345678, 2);
  for (let i = 0; i < textPayload.length; i += 1) {
    maskedFrame[6 + i] = textPayload[i] ^ maskedFrame[2 + (i % 4)];
  }
  conn.receive(maskedFrame);
  assert.equal(onMessageCalled, false);
  assert.equal(closedCalled, true);
  assert.ok(Buffer.isBuffer(endedClosePayload) && endedClosePayload.length >= 4);
  assert.equal(endedClosePayload.readUInt16BE(2), 1002);
});

test('FIX-17 MemoryArena 在 heap.byteLength 缺失或非法时严格 fail-closed 抛 RangeError', () => {
  for (const invalidByteLength of [undefined, -1, Number.NaN, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
    const arena = new MemoryArena({
      moduleName: 'invalid-heap-mock',
      heapU8: {
        byteLength: invalidByteLength,
        set() {},
        slice() { return new Uint8Array(); },
      },
      dataView: new DataView(new ArrayBuffer(16)),
      getExport: () => () => 0,
      toError: () => new Error('unexpected'),
    });
    assert.throws(() => arena.write(0, new Uint8Array([1])), /Invalid WASM memory heap byteLength/);
    assert.throws(() => arena.read(0, 1), /Invalid WASM memory heap byteLength/);
    assert.throws(() => arena.readI32(0), /Invalid WASM memory heap byteLength/);
    assert.throws(() => arena.readU64(0), /Invalid WASM memory heap byteLength/);
    assert.throws(() => arena.readCString(0), /Invalid WASM memory heap byteLength/);
  }
});
