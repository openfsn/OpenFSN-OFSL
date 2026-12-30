import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import { test } from 'node:test';

import {
  OFSLError,
  createBrowserNetworkWebSocketModuleFactory,
  loadOfslWasm,
} from '@openfsn/ofsl-runtime';

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const json = (value) => encoder.encode(JSON.stringify(value));

test('browser WebSocket Provider 通过标准 Web API 完成真实 loopback 文本往返、info 与 close', async () => {
  const fixture = await startWebSocketFixture();
  const factory = createBrowserNetworkWebSocketModuleFactory();
  const wasm = await loadOfslWasm('network_websocket', { moduleFactory: factory, noCache: true });
  const auth = await wasm.createContext([
    'network.websocket.connect', 'network.websocket.read', 'network.websocket.write', 'network.websocket.close',
  ]);
  const denied = await wasm.createContext(['network.websocket.read']);
  let attack;
  try {
    const connect = await wasm.callNoHandle('ofsn_websocket_connect', [auth,
      encoder.encode(fixture.url),
      json({ headers: null, maxMessageBytes: '1024', provider: 3, subprotocols: [], timeoutMs: 1000 }),
    ], { kind: 'resource' });
    await wasm.callNoHandle('ofsn_websocket_connect_operation_poll', [connect], { outputs: [{ name: 'state', kind: 'int32' }] });
    const connection = await wasm.callNoHandle('ofsn_websocket_connect_operation_take_connection', [connect], { kind: 'resource' });
    await wasm.destroyHandle('ofsn_websocket_connect_operation_destroy', connect);

    attack = tamperPublicInstanceGraph(wasm, 'network.websocket.write');
    await assert.rejects(
      () => wasm.callNoHandle('ofsn_websocket_connection_write', [denied,
        connection, json({ kind: 'text' }), encoder.encode('must-not-send'), json({ provider: 3, timeoutMs: 1000 }),
      ], { kind: 'resource' }),
      (error) => error instanceof OFSLError && error.code === -9,
      '公开 Map/Set 不得提升已创建 context 的 write scope',
    );

    const info = JSON.parse(decoder.decode(await wasm.callNoHandle(
      'ofsn_websocket_connection_info', [auth, connection], { kind: 'utf8_json' },
    )));
    assert.equal(info.state, 1);
    assert.equal(info.provider.mode, 3);

    const write = await wasm.callNoHandle('ofsn_websocket_connection_write', [auth,
      connection, json({ kind: 'text' }), encoder.encode('browser-echo'), json({ provider: 3, timeoutMs: 1000 }),
    ], { kind: 'resource' });
    await wasm.callNoHandle('ofsn_websocket_connection_write_operation_poll', [write], { outputs: [{ name: 'state', kind: 'int32' }] });
    await wasm.callNoHandle('ofsn_websocket_connection_write_operation_take', [write], 'void');
    await wasm.destroyHandle('ofsn_websocket_connection_write_operation_destroy', write);

    const read = await wasm.callNoHandle('ofsn_websocket_connection_read', [auth,
      connection, json({ maxMessageBytes: '1024', timeoutMs: 1000 }),
    ], { kind: 'resource' });
    await wasm.callNoHandle('ofsn_websocket_connection_read_operation_poll', [read], { outputs: [{ name: 'state', kind: 'int32' }] });
    assert.deepEqual(JSON.parse(decoder.decode(await wasm.callBytesVector(
      'ofsn_websocket_connection_read_operation_take_frame_info_json', read, [],
    ))), { kind: 'text' });
    assert.equal(decoder.decode(await wasm.callBytesVector(
      'ofsn_websocket_connection_read_operation_take_payload_bytes', read, [],
    )), 'browser-echo');
    await wasm.destroyHandle('ofsn_websocket_connection_read_operation_destroy', read);

    const close = await wasm.callNoHandle('ofsn_websocket_connection_close', [auth,
      connection, json(1000), json('done'),
    ], { kind: 'resource' });
    await wasm.callNoHandle('ofsn_websocket_connection_close_operation_poll', [close], { outputs: [{ name: 'state', kind: 'int32' }] });
    await wasm.callNoHandle('ofsn_websocket_connection_close_operation_take', [close], 'void');
    await wasm.destroyHandle('ofsn_websocket_connection_close_operation_destroy', close);
    await wasm.destroyHandle('ofsn_websocket_connection_destroy', connection);
    await auth.destroy();
    await denied.destroy();
    attack.assertUntouched();
  } finally {
    attack?.restore();
    await auth.destroy();
    await denied.destroy();
    await fixture.close();
  }
});

test('browser WebSocket Provider 保持权限、provider mode 与自定义 header fail-closed', async () => {
  const wasm = await loadOfslWasm('network_websocket', {
    moduleFactory: createBrowserNetworkWebSocketModuleFactory(), noCache: true,
  });
  const auth = await wasm.createContext([]);
  await assert.rejects(
    () => wasm.callNoHandle('ofsn_websocket_connect', [auth, encoder.encode('malformed')], { kind: 'resource' }),
    (error) => error instanceof OFSLError && error.code === -9,
    'scope 拒绝必须先于业务参数解析',
  );
  await assert.rejects(
    () => wasm.callNoHandle('ofsn_websocket_connect', [0xdeadbeef, encoder.encode('ws://127.0.0.1/'), json(null)], { kind: 'resource' }),
    TypeError,
    '受保护调用不得接受裸 numeric context',
  );
  const allowed = await wasm.createContext(['network.websocket.connect']);
  await assert.rejects(
    () => wasm.callNoHandle('ofsn_websocket_connect', [allowed,
      encoder.encode('ws://127.0.0.1/'), json({ provider: 2, headers: null, subprotocols: [] }),
    ], { kind: 'resource' }),
    (error) => error instanceof OFSLError && error.code === -5,
  );
  await assert.rejects(
    () => wasm.callNoHandle('ofsn_websocket_connect', [allowed,
      encoder.encode('ws://127.0.0.1/'), json({ provider: 3, headers: { entries: [{ name: 'x-test', value: 'blocked' }] }, subprotocols: [] }),
    ], { kind: 'resource' }),
    (error) => error instanceof OFSLError && error.code === -5,
  );
  await assert.rejects(
    () => wasm.callNoHandle('ofsn_websocket_connect', [allowed,
      encoder.encode('wss://example.invalid/'),
      json({ provider: 3, headers: null, subprotocols: [], trustRef: 'browser-test-ca' }),
    ], { kind: 'resource' }),
    (error) => error instanceof OFSLError && error.code === -5,
  );
  await auth.destroy();
  await allowed.destroy();
});

test('browser WebSocket 一致解析权限输入并拒绝缺 scope、跨实例与伪造 context', async () => {
  const factory = createBrowserNetworkWebSocketModuleFactory();
  const wasm = await loadOfslWasm('network_websocket', { moduleFactory: factory, noCache: true });
  const other = await loadOfslWasm('network_websocket', { moduleFactory: factory, noCache: true });
  const inputs = [
    ['network.websocket.read'],
    JSON.stringify(['network.websocket.read']),
    encoder.encode(JSON.stringify(['network.websocket.read'])),
  ];

  for (const permissions of inputs) {
    const context = await wasm.createContext(permissions);
    try {
      await assert.rejects(
        () => wasm.callNoHandle('ofsn_websocket_connection_info', [context, 0xdead], { kind: 'utf8_json' }),
        (error) => error instanceof OFSLError && error.code === -4,
        '三种输入都应授予 read，并继续执行到 invalid connection 检查',
      );
    } finally {
      await context.destroy();
    }
  }

  for (const permissions of [
    '{malformed',
    new Uint8Array([0xc3, 0x28]),
    ['network.websocket.read\0'],
  ]) {
    await assert.rejects(
      () => wasm.createContext(permissions),
      (error) => error instanceof OFSLError && error.code === -2,
      'malformed JSON、无效 UTF-8 与 NUL scope 均须拒绝',
    );
  }

  const denied = await wasm.createContext(['network.websocket.write']);
  const foreign = await other.createContext(['network.websocket.read']);
  try {
    await assert.rejects(
      () => wasm.callNoHandle('ofsn_websocket_connection_info', [denied, 0xdead], { kind: 'utf8_json' }),
      (error) => error instanceof OFSLError && error.code === -9,
    );
    await assert.rejects(
      () => wasm.callNoHandle('ofsn_websocket_connection_unknown_info', [denied, 0xdead], { kind: 'utf8_json' }),
      (error) => error instanceof OFSLError && error.code === -5,
      '未知 *_info symbol 必须 fail closed，不能套用 read 授权',
    );
    await assert.rejects(
      () => wasm.callNoHandle('ofsn_websocket_connection_info', [foreign, 0xdead], { kind: 'utf8_json' }),
      /cannot cross WASM instances/,
    );
    await assert.rejects(
      () => wasm.callNoHandle('ofsn_websocket_connection_info', [{ wasm, moduleName: 'network_websocket', handle: 1 }, 0xdead], { kind: 'utf8_json' }),
      TypeError,
      '公开字段拼成的伪造 descriptor 不得获得 adapter 权限',
    );
  } finally {
    await denied.destroy();
    await foreign.destroy();
  }
});

async function startWebSocketFixture() {
  const server = http.createServer();
  server.on('upgrade', (request, socket) => {
    const key = request.headers['sec-websocket-key'];
    const accept = crypto.createHash('sha1').update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64');
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    socket.on('data', (frame) => {
      const opcode = frame[0] & 0x0f;
      let length = frame[1] & 0x7f;
      let offset = 2;
      if (length === 126) { length = frame.readUInt16BE(offset); offset += 2; }
      const mask = frame.subarray(offset, offset + 4);
      offset += 4;
      const payload = Buffer.from(frame.subarray(offset, offset + length));
      for (let index = 0; index < payload.length; index += 1) payload[index] ^= mask[index % 4];
      if (opcode === 8) {
        socket.end(Buffer.from([0x88, 0x00]));
        return;
      }
      socket.write(Buffer.concat([Buffer.from([0x80 | opcode, payload.length]), payload]));
    });
  });
  await new Promise((resolvePromise, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolvePromise);
  });
  return {
    url: `ws://127.0.0.1:${server.address().port}/echo`,
    close: () => new Promise((resolvePromise, reject) => server.close((error) => error ? reject(error) : resolvePromise())),
  };
}

function tamperPublicInstanceGraph(wasm, elevatedPermission) {
  const probeSet = new Set(['untrusted.probe']);
  const probeMap = new Map([['scope-candidate', probeSet]]);
  const originalSetValues = [...probeSet].sort();
  wasm.instance.__publicGraphMutationProbe = probeMap;
  const pending = [wasm.instance];
  const reachable = new Set();
  let mapCount = 0;
  let setCount = 0;
  while (pending.length > 0) {
    const value = pending.pop();
    if (!value || (typeof value !== 'object' && typeof value !== 'function') || reachable.has(value)) continue;
    reachable.add(value);
    if (value instanceof Map) {
      mapCount += 1;
      for (const [key, entry] of value) {
        if (entry instanceof Set) {
          entry.add(elevatedPermission);
          value.set(key, new Set([elevatedPermission]));
        }
        pending.push(key, entry);
      }
    } else if (value instanceof Set) {
      setCount += 1;
      value.add('network.websocket.write');
      for (const entry of value) pending.push(entry);
    }
    for (const key of Reflect.ownKeys(value)) {
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (descriptor && 'value' in descriptor) pending.push(descriptor.value);
    }
  }
  assert.ok(mapCount > 0, '必须实际遍历并篡改公开图中的 Map');
  assert.ok(setCount > 0, '必须实际遍历并篡改公开图中的 Set');
  assert.notDeepEqual([...probeSet].sort(), originalSetValues, '公开 Set 必须发生实际成员变化');
  assert.notStrictEqual(probeMap.get('scope-candidate'), probeSet, '公开 Map 必须实际替换其 Set 值');
  assert.deepEqual([...probeMap.get('scope-candidate')], [elevatedPermission]);

  const originalExports = wasm.instance.exports;
  const originalGetExport = wasm.getExport;
  const exportsReads = [];
  const getExportCalls = [];
  wasm.instance.exports = new Proxy({}, {
    get: (_target, property) => {
      exportsReads.push(String(property));
      return () => { throw new Error(`公开 exports 被调用: ${String(property)}`); };
    },
  });
  wasm.getExport = (name) => {
    getExportCalls.push(name);
    throw new Error(`公开 getExport 被调用: ${name}`);
  };
  return {
    assertUntouched() {
      assert.deepEqual(exportsReads, [], 'Runtime 不得从公开 exports 读取内部入口');
      assert.deepEqual(getExportCalls, [], 'Runtime 不得调用公开 getExport 取得内部入口');
    },
    restore() {
      wasm.instance.exports = originalExports;
      wasm.getExport = originalGetExport;
      delete wasm.instance.__publicGraphMutationProbe;
    },
  };
}
