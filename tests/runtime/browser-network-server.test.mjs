import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  OFSLError,
  NetworkProviderError,
  createBrowserNetworkServerModuleFactory,
  loadOfslWasm,
} from '@openfsn/ofsl-runtime';

test('browser Server adapter 仅接受 canonical context descriptor 并先校验 scope', async () => {
  const factory = createBrowserNetworkServerModuleFactory({
    gatewayUrl: 'ws://127.0.0.1:1',
    tokenProvider: () => 'test-token',
  });
  const wasm = await loadOfslWasm('network_server', { moduleFactory: factory, noCache: true });
  const other = await loadOfslWasm('network_server', { moduleFactory: factory, noCache: true });
  const denied = await wasm.createContext([]);
  const allowed = await wasm.createContext(['network.server.read']);
  const foreign = await other.createContext(['network.server.read']);
  assert.equal('handle' in allowed, false, 'browser context 不得向调用者公开 synthetic raw handle');

  await assert.rejects(
    () => wasm.callNoHandle('ofsn_server_listen', [denied, new TextEncoder().encode('malformed')], { kind: 'resource' }),
    (error) => error instanceof OFSLError && error.code === -9 && assertListenRoute(error, null),
    '权限拒绝必须先于 Server 参数解析',
  );
  await assert.rejects(
    () => wasm.callNoHandle('ofsn_server_listener_info', [allowed, 0xdead], { kind: 'utf8_json' }),
    (error) => error instanceof OFSLError && error.code === -4,
    '同实例 context 通过 scope 后才进入 listener 查询',
  );
  await assert.rejects(
    () => wasm.callNoHandle('ofsn_server_listen', [foreign], { kind: 'resource' }),
    /cannot cross WASM instances/,
  );
  await assert.rejects(
    () => wasm.callNoHandle('ofsn_server_listen', [0xdeadbeef, new TextEncoder().encode('malformed')], { kind: 'resource' }),
    TypeError,
    '受保护调用不得接受裸 numeric context',
  );
});

test('browser Server 一致解析权限输入并拒绝缺 scope、跨实例与伪造 context', async () => {
  const factory = createBrowserNetworkServerModuleFactory({
    gatewayUrl: 'ws://127.0.0.1:1',
    tokenProvider: () => 'test-token',
  });
  const wasm = await loadOfslWasm('network_server', { moduleFactory: factory, noCache: true });
  const other = await loadOfslWasm('network_server', { moduleFactory: factory, noCache: true });
  const inputs = [
    ['network.server.read'],
    JSON.stringify(['network.server.read']),
    new TextEncoder().encode(JSON.stringify(['network.server.read'])),
  ];

  for (const permissions of inputs) {
    const context = await wasm.createContext(permissions);
    try {
      await assert.rejects(
        () => wasm.callNoHandle('ofsn_server_listener_info', [context, 0xdead], { kind: 'utf8_json' }),
        (error) => error instanceof OFSLError && error.code === -4,
        '三种输入都应授予 read，并继续执行到 invalid listener 检查',
      );
    } finally {
      await context.destroy();
    }
  }

  for (const permissions of [
    '{malformed',
    new Uint8Array([0xc3, 0x28]),
    ['network.server.read\0'],
  ]) {
    await assert.rejects(
      () => wasm.createContext(permissions),
      (error) => error instanceof OFSLError && error.code === -2,
      'malformed JSON、无效 UTF-8 与 NUL scope 均须拒绝',
    );
  }

  const denied = await wasm.createContext(['network.server.write']);
  const foreign = await other.createContext(['network.server.read']);
  try {
    await assert.rejects(
      () => wasm.callNoHandle('ofsn_server_listener_info', [denied, 0xdead], { kind: 'utf8_json' }),
      (error) => error instanceof OFSLError && error.code === -9,
    );
    await assert.rejects(
      () => wasm.callNoHandle('ofsn_server_listener_unknown_info', [denied, 0xdead], { kind: 'utf8_json' }),
      (error) => error instanceof OFSLError && error.code === -5,
      '未知 *_info symbol 必须 fail closed，不能套用 read 授权',
    );
    await assert.rejects(
      () => wasm.callNoHandle('ofsn_server_listener_info', [foreign, 0xdead], { kind: 'utf8_json' }),
      /cannot cross WASM instances/,
    );
    await assert.rejects(
      () => wasm.callNoHandle('ofsn_server_listener_info', [{ wasm, moduleName: 'network_server', handle: 1 }, 0xdead], { kind: 'utf8_json' }),
      TypeError,
      '公开字段拼成的伪造 descriptor 不得获得 adapter 权限',
    );
  } finally {
    await denied.destroy();
    await foreign.destroy();
  }
});

test('browser Server 的 null 与显式 auto 兼容，并读回 Gateway 的实际路由与 endpoint', async () => {
  const readyEndpoint = { host: '::1', port: 6432 };
  let autoInfo;
  for (const placement of [3, null, 2]) {
    const sockets = [];
    const wasm = await loadOfslWasm('network_server', {
      moduleFactory: createBrowserNetworkServerModuleFactory({
        WebSocket: createGatewaySocketFixture(sockets, readyEndpoint),
        gatewayUrl: 'wss://gateway.invalid/ofsl-network',
        tokenProvider: () => 'test-token',
      }),
      noCache: true,
    });
    const context = await wasm.createContext(['network.server.listen', 'network.server.read']);
    let operation;
    let listener;
    try {
      operation = await wasm.callNoHandle('ofsn_server_listen', [context, new TextEncoder().encode(JSON.stringify({
        protocol: 1,
        endpoint: { address: { family: 1, value: '127.0.0.1', scopeId: null }, port: 0 },
        placement,
        provider: 1,
      }))], { kind: 'resource' });
      const poll = await wasm.callNoHandle('ofsn_server_listen_operation_poll', [operation], {
        outputs: [{ name: 'state', kind: 'int32' }],
      });
      assert.equal(poll.state, 1, 'Gateway ready 后操作必须完成');
      listener = await wasm.callNoHandle('ofsn_server_listen_operation_take_listener', [operation], { kind: 'resource' });
      const info = JSON.parse(new TextDecoder().decode(await wasm.callNoHandle(
        'ofsn_server_listener_info', [context, listener], { kind: 'utf8_json' },
      )));
      assert.equal(sockets.length, 1, '有效远端路由只连接已配置的 Gateway');
      assert.equal(sockets[0].url, 'wss://gateway.invalid/ofsl-network');
      assert.deepEqual(sockets[0].sent.map((message) => message.type), ['authenticate', 'listen']);
      assert.deepEqual(sockets[0].sent[0], {
        type: 'authenticate', protocolVersion: 'ofsl-network-gateway/1', token: 'test-token',
      });
      assert.deepEqual(sockets[0].sent[1], {
        type: 'listen', requestId: 'listen-1', protocol: 'tcp', host: '127.0.0.1', port: 0,
      });
      assert.equal(info.requestedPlacement, placement === 2 ? 2 : 3, 'null 必须归一为 auto');
      assert.equal(info.actualPlacement, 2);
      assert.equal(info.provider.mode, 7);
      assert.equal(info.provider.name, 'ofsl-websocket-gateway');
      assert.equal(info.provider.transportSemantics, 4);
      assert.deepEqual(info.endpoint, {
        address: { family: 2, value: '::1', scopeId: null }, port: 6432,
      }, 'endpoint 必须来自 Gateway ready，而非原请求的地址与端口');
      assert.equal(info.state, 1);
      if (placement === 3) autoInfo = info;
      if (placement === null) assert.deepEqual(info, autoInfo, 'null 与显式 auto 的公开 listener 信息必须一致');
    } finally {
      if (listener !== undefined) await wasm.destroyHandle('ofsn_server_listener_destroy', listener);
      if (operation !== undefined) await wasm.destroyHandle('ofsn_server_listen_operation_destroy', operation);
      await context.destroy();
    }
  }
});

test('browser Server 的 null 不能绕过 listen scope，省略 placement 也不视为 null', async () => {
  const sockets = [];
  const wasm = await loadOfslWasm('network_server', {
    moduleFactory: createBrowserNetworkServerModuleFactory({
      WebSocket: createGatewaySocketFixture(sockets),
      gatewayUrl: 'wss://gateway.invalid/ofsl-network',
      tokenProvider: () => 'test-token',
    }),
    noCache: true,
  });
  for (const [permissions, placement, code] of [
    [['network.server.read'], null, -9],
    [['network.server.listen'], undefined, -2],
  ]) {
    const context = await wasm.createContext(permissions);
    try {
      await assert.rejects(
        () => wasm.callNoHandle('ofsn_server_listen', [context, new TextEncoder().encode(JSON.stringify({
          protocol: 1,
          endpoint: { address: { family: 1, value: '127.0.0.1', scopeId: null }, port: 0 },
          placement,
          provider: 1,
        }))], { kind: 'resource' }),
        (error) => error instanceof OFSLError && error.code === code,
      );
      assert.equal(sockets.length, 0, '授权或 placement 无效时必须在连接 Gateway 前拒绝');
    } finally {
      await context.destroy();
    }
  }
});

test('browser Server 的兼容路由仍要求预先配置 Gateway 地址和凭据来源', async () => {
  const sockets = [];
  for (const [options, message] of [
    [{ tokenProvider: () => 'test-token' }, 'gatewayUrl 必须是非空字符串'],
    [{ gatewayUrl: 'wss://gateway.invalid/ofsl-network' }, 'Gateway tokenProvider 必须存在'],
  ]) {
    await assert.rejects(
      () => loadOfslWasm('network_server', {
        moduleFactory: createBrowserNetworkServerModuleFactory({
          ...options,
          WebSocket: createGatewaySocketFixture(sockets),
        }),
        noCache: true,
      }),
      (error) => !('route' in error) && error.code === 'OFSL_WASM_FACTORY_FAILED' && error.stage === 'factory'
        && error.cause instanceof TypeError && error.cause.message === message,
    );
    assert.equal(sockets.length, 0, '缺少 Gateway 配置必须在实例建立和连接前拒绝');
  }
});

test('公开 WASM instance 对象图不能读取或篡改 browser adapter scope', async () => {
  const sockets = [];
  const GatewaySocketFixture = createGatewaySocketFixture(sockets);

  const wasm = await loadOfslWasm('network_server', {
    moduleFactory: createBrowserNetworkServerModuleFactory({
      WebSocket: GatewaySocketFixture,
      gatewayUrl: 'ws://127.0.0.1:1',
      tokenProvider: () => 'test-token',
    }),
    noCache: true,
  });
  const allowed = await wasm.createContext(['network.server.listen', 'network.server.read']);
  const denied = await wasm.createContext(['network.server.listen']);
  const encode = (value) => new TextEncoder().encode(JSON.stringify(value));
  const operation = await wasm.callNoHandle('ofsn_server_listen', [allowed, encode({
    protocol: 1,
    endpoint: { address: { family: 1, value: '127.0.0.1', scopeId: null }, port: 0 },
    placement: 2,
    provider: 7,
  })], { kind: 'resource' });
  await wasm.callNoHandle('ofsn_server_listen_operation_poll', [operation], { outputs: [{ name: 'state', kind: 'int32' }] });
  const listener = await wasm.callNoHandle('ofsn_server_listen_operation_take_listener', [operation], { kind: 'resource' });
  await wasm.destroyHandle('ofsn_server_listen_operation_destroy', operation);

  const poisonSet = new Set(['untrusted.probe']);
  const originalPoisonSetValues = [...poisonSet].sort();
  const poisonMap = new Map([['scope-candidate', poisonSet]]);
  wasm.instance.__publicGraphMutationProbe = poisonMap;
  const pending = [wasm.instance];
  const reachable = new Set();
  let reachableMapCount = 0;
  let reachableSetCount = 0;
  while (pending.length > 0) {
    const value = pending.pop();
    if (!value || (typeof value !== 'object' && typeof value !== 'function') || reachable.has(value)) continue;
    reachable.add(value);
    if (value instanceof Map) {
      reachableMapCount += 1;
      for (const [key, entry] of value) {
        if (entry instanceof Set) {
          entry.add('network.server.read');
          value.set(key, new Set(['network.server.read']));
        }
        pending.push(key, entry);
      }
    } else if (value instanceof Set) {
      reachableSetCount += 1;
      value.add('network.server.listen');
      for (const entry of value) pending.push(entry);
    }
    for (const key of Reflect.ownKeys(value)) {
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (descriptor && 'value' in descriptor) pending.push(descriptor.value);
    }
  }
  assert.ok(reachableMapCount > 0);
  assert.ok(reachableSetCount > 0);
  assert.notDeepEqual([...poisonSet].sort(), originalPoisonSetValues, '公开 Set 必须发生实际成员变化');
  assert.notStrictEqual(poisonMap.get('scope-candidate'), poisonSet, '公开 Map 必须实际替换其 Set 值');
  assert.deepEqual([...poisonMap.get('scope-candidate')], ['network.server.read']);

  const originalExports = wasm.instance.exports;
  const originalGetExport = wasm.getExport;
  const observedExportsReads = [];
  const observedExportLookups = [];
  wasm.instance.exports = new Proxy({}, {
    get: (_target, property) => {
      observedExportsReads.push(String(property));
      return () => { throw new Error(`公开 exports 被调用: ${String(property)}`); };
    },
  });
  wasm.getExport = (name) => {
    observedExportLookups.push(name);
    throw new Error(`公开 getExport 被调用: ${name}`);
  };

  try {
    await assert.rejects(
      () => wasm.callNoHandle('ofsn_server_listener_info', [denied, listener], { kind: 'utf8_json' }),
      (error) => error instanceof OFSLError && error.code === -9,
      '篡改公开 Map/Set 不得提升已创建 context 的 scope',
    );
    const info = JSON.parse(new TextDecoder().decode(await wasm.callNoHandle(
      'ofsn_server_listener_info', [allowed, listener], { kind: 'utf8_json' },
    )));
    assert.equal(info.state, 1, '已创建 listener 必须继续由 adapter 私有状态管理');
    await wasm.destroyHandle('ofsn_server_listener_destroy', listener);
    assert.ok(sockets[0].sent.some((message) => message.type === 'listener_close'));
    await denied.destroy();
    await allowed.destroy();
    assert.deepEqual(observedExportsReads, [], 'adapter 和 context 销毁不可读取公开 exports');
    assert.deepEqual(observedExportLookups, [], 'adapter 和 context 销毁不可调用公开 getExport');
    assert.equal(wasm.instance.__ofslRuntimeAdapter, undefined, 'adapter 关联不得成为 instance 属性');
  } finally {
    wasm.instance.exports = originalExports;
    wasm.getExport = originalGetExport;
    delete wasm.instance.__publicGraphMutationProbe;
    await denied.destroy();
    await allowed.destroy();
  }
});

test('listen 同步失败只报告已知请求 placement，其他操作不带 route', async () => {
  const harness = await createGatewayLifecycleHarness();
  try {
    for (const [placement, provider, requested, code] of [[1, 7, 1, -5], [2, 2, 2, -5], [3, 2, 3, -5], [null, 2, 3, -5], [99, 7, null, -2]]) {
      await assert.rejects(() => harness.start({ placement, provider }), (error) => {
        assert.ok(error instanceof OFSLError);
        assert.equal(error.code, code);
        assert.equal(error.module, 'network_server');
        return assertListenRoute(error, requested);
      });
    }
    await assert.rejects(() => harness.wasm.callNoHandle('ofsn_server_listener_info', [harness.context, 0xdead], { kind: 'utf8_json' }),
      (error) => error instanceof OFSLError && !('route' in error));
    assert.equal(harness.sockets.length, 0);
  } finally { await harness.context.destroy(); }
});

test('route 复制数值型 listenerInfo 载体并冻结嵌套值，不冻结 Error', async () => {
  assert.equal('createNetworkServerRouteDiagnostic' in await import('@openfsn/ofsl-runtime'), false);
  const route = {
    requestedPlacement: 3, actualPlacement: 2,
    provider: { mode: 7, name: 'ofsl-websocket-gateway', version: '2.5.0', capabilities: ['network.server.listen'], limitations: ['gateway-authorized'], transportSemantics: 4, token: '测试秘密' },
    endpoint: { address: { family: 1, value: '127.0.0.1', scopeId: null, gatewayUrl: 'wss://secret.invalid' }, port: 4321 },
    gatewayUrl: 'wss://secret.invalid', token: '测试秘密',
  };
  const error = new NetworkProviderError(-5, 'OFSN_ERR_NOT_SUPPORTED', '测试失败', route);
  const expected = { requestedPlacement: route.requestedPlacement, actualPlacement: route.actualPlacement,
    provider: { mode: 7, name: 'ofsl-websocket-gateway', version: '2.5.0', capabilities: ['network.server.listen'], limitations: ['gateway-authorized'], transportSemantics: 4 },
    endpoint: { address: { family: 1, value: '127.0.0.1', scopeId: null }, port: 4321 } };
  assert.deepEqual(error.route, expected);
  route.provider.capabilities.push('意外变化');
  route.endpoint.port = 1234;
  assert.deepEqual(error.route, expected);
  assert.ok(Object.isFrozen(error.route.provider.capabilities));
  assert.ok(Object.isFrozen(error.route.provider));
  assert.ok(Object.isFrozen(error.route.endpoint.address));
  assert.throws(() => { error.route.endpoint.address.value = '篡改'; }, TypeError);
  assert.throws(() => { error.route = {}; }, TypeError);
  assert.equal(Object.getOwnPropertyDescriptor(error, 'route').configurable, false);
  error.message = '可补充错误信息';
  assert.equal(Object.isFrozen(error), false);
  assert.equal(JSON.stringify(error.route).includes('secret'), false);
  assert.equal(JSON.stringify(error.route).includes('测试秘密'), false);
  assert.deepEqual(new NetworkProviderError(-5, 'OFSN_ERR_NOT_SUPPORTED', '测试失败', {
    requestedPlacement: null, actualPlacement: null, provider: { mode: 'websocket_gateway' }, endpoint: 'wss://secret.invalid',
  }).route, { requestedPlacement: null, actualPlacement: null, provider: null, endpoint: null });
});

test('并发 Gateway 失败为每个 listen 保留独立快照，poll/take 转换后仍只报告已知请求', async () => {
  const harness = await createGatewayLifecycleHarness({ ready: false });
  try {
    const operations = [await harness.start({ placement: 2 }), await harness.start({ placement: null })];
    await withinDeadline(harness.sockets[0].waitForSent('listen', 2));
    harness.sockets[0].emit('close', { code: 1006 });
    const errors = [];
    for (const [index, operation] of operations.entries()) {
      for (const read of [() => harness.poll(operation), () => harness.wasm.callNoHandle('ofsn_server_listen_operation_take_listener', [operation], { kind: 'resource' })]) {
        await assert.rejects(read, (error) => {
          assert.ok(error instanceof OFSLError);
          assert.equal(error.code, -5);
          assert.equal(error.name, 'OFSN_ERR_NOT_SUPPORTED');
          assert.equal(error.message, 'Gateway WebSocket 已关闭');
          errors.push(error);
          return assertListenRoute(error, index === 0 ? 2 : 3);
        });
      }
      await harness.wasm.destroyHandle('ofsn_server_listen_operation_destroy', operation);
    }
    assert.notStrictEqual(errors[0].route, errors[2].route);
    assert.notStrictEqual(errors[0], errors[2]);
  } finally { await harness.context.destroy(); }
});

test('并发 listen 在 Gateway 认证完成前不得发送业务消息', async () => {
  const harness = await createGatewayLifecycleHarness({ authenticate: false });
  const first = await harness.start();
  const second = await harness.start();
  assert.equal(harness.sockets.length, 1, '并发请求必须共享一次连接认证');
  assert.deepEqual(harness.sockets[0].sent.map((message) => message.type), ['authenticate']);
  harness.sockets[0].emit('message', { data: JSON.stringify({ type: 'authenticated' }) });
  await withinDeadline(Promise.all([harness.poll(first), harness.poll(second)]));
  assert.deepEqual(harness.sockets[0].sent.map((message) => message.type), ['authenticate', 'listen', 'listen']);
  await harness.context.destroy();
});

test('Gateway 认证拒绝必须结束操作，后续显式 listen 重新认证', async () => {
  const harness = await createGatewayLifecycleHarness({ authenticate: false });
  const first = await harness.start();
  const rejected = assert.rejects(() => withinDeadline(harness.poll(first)), (error) => error instanceof OFSLError && error.code === -9 && assertListenRoute(error, 2));
  harness.sockets[0].emit('close', { code: 1008, reason: 'unauthorized' });
  await rejected;
  const retry = await harness.start();
  assert.equal(harness.sockets.length, 2, '认证失败的连接不得复用');
  harness.sockets[1].emit('message', { data: JSON.stringify({ type: 'authenticated' }) });
  await withinDeadline(harness.poll(retry));
  assert.deepEqual(harness.sockets[0].sent.map((message) => message.type), ['authenticate']);
  await harness.context.destroy();
});

for (const event of ['close', 'error']) {
  test(`Gateway ${event} 必须拒绝全部在途 listen，迟到认证不得复活连接`, async () => {
    const harness = await createGatewayLifecycleHarness({ ready: false });
    const operations = [await harness.start(), await harness.start()];
    await withinDeadline(harness.sockets[0].waitForSent('listen', 2));
    const rejected = operations.map((operation) => assert.rejects(
      () => withinDeadline(harness.poll(operation)),
      (error) => error instanceof OFSLError && error.code === -5,
    ));
    harness.sockets[0].emit(event, { code: 1006 });
    await Promise.all(rejected);
    harness.sockets[0].emit('message', { data: JSON.stringify({ type: 'authenticated' }) });
    const retry = await harness.start();
    assert.equal(harness.sockets.length, 2, '失效连接不得因迟到消息重新使用');
    const [message] = await withinDeadline(harness.sockets[1].waitForSent('listen'));
    harness.sockets[1].emit('message', { data: JSON.stringify({
      type: 'listener_ready', requestId: message.requestId, listenerId: 'retry', endpoint: { host: '127.0.0.1', port: 4321 },
    }) });
    await withinDeadline(harness.poll(retry));
    await harness.context.destroy();
  });
}

for (const failure of [new Error('测试凭据不可用'), new DOMException('测试凭据不可用', 'NotAllowedError'), null]) {
  test(`Gateway tokenProvider ${failure === null ? '空值' : failure.constructor.name}异常结束认证并允许后续显式重试`, async () => {
    let calls = 0;
    const harness = await createGatewayLifecycleHarness({}, () => {
      if (++calls === 1) throw failure;
      return 'test-token';
    });
    const operation = await harness.start();
    await assert.rejects(() => withinDeadline(harness.poll(operation)), (error) => {
      if (failure === null) assert.ok(error instanceof OFSLError && error.code === -5);
      else {
        if (failure instanceof DOMException) assert.ok(error instanceof OFSLError, 'DOMException 必须按原始错误字段转换，不能被品牌检查异常覆盖');
        assert.equal(error.name, failure.name);
        assert.equal(error.message, failure.message);
        assert.equal(error.code, failure.code);
        assert.equal(error.module, failure instanceof DOMException ? 'network_server' : failure.module);
        assert.notStrictEqual(error, failure);
        assert.equal('route' in failure, false, '不得修改调用方或连接共享的 Error');
      }
      return assertListenRoute(error, 2);
    });
    const retry = await harness.start();
    await withinDeadline(harness.poll(retry));
    assert.equal(harness.sockets.length, 2);
    assert.equal(harness.sockets[0].closed, true, '认证异常须关闭旧 socket');
    await harness.context.destroy();
  });
}

test('Gateway 在途 listen 发送异常必须使连接失效并拒绝其他在途请求', async () => {
  const harness = await createGatewayLifecycleHarness({
    ready: false,
    onSend(message, socket) {
      if (message.type === 'listen' && socket.sent.filter((entry) => entry.type === 'listen').length === 2) throw new Error('测试发送失败');
    },
  });
  const first = await harness.start();
  const firstRejected = assert.rejects(() => withinDeadline(harness.poll(first)), /测试发送失败/);
  const second = await harness.start();
  await Promise.all([firstRejected, assert.rejects(() => withinDeadline(harness.poll(second)), /测试发送失败/)]);
  assert.equal(harness.sockets[0].closed, true);
  await harness.context.destroy();
});

for (const authenticate of [false, true]) {
  test(`Gateway 无效消息必须结束${authenticate ? '在途 listen' : '认证'}且不抛出事件回调异常`, async () => {
    const harness = await createGatewayLifecycleHarness({ authenticate, ready: false });
    const operation = await harness.start();
    const rejected = assert.rejects(() => withinDeadline(harness.poll(operation)), (error) => error instanceof OFSLError && error.code === -5);
    try { assert.doesNotThrow(() => harness.sockets[0].emit('message', { data: '{malformed' })); }
    finally { await rejected.catch(() => {}); }
    await rejected;
    assert.equal(harness.sockets[0].closed, true);
    await harness.context.destroy();
  });
}

for (const failure of [
  { name: '认证拒绝', behavior: { authenticate: false }, event: 'close', code: 1008, errorCode: -9, sent: 'authenticate' },
  { name: '在途 close', behavior: { ready: false }, event: 'close', code: 1006, errorCode: -5, sent: 'listen' },
  { name: '在途 error', behavior: { ready: false }, event: 'error', errorCode: -5, sent: 'listen' },
]) {
  for (const consume of ['poll', 'destroy']) {
    test(`Gateway ${failure.name} 后${consume === 'poll' ? '延迟 poll' : '直接销毁 operation'}不得产生未处理拒绝`, async () => {
      const harness = await createGatewayLifecycleHarness(failure.behavior);
      const operation = await harness.start();
      let destroyed = false;
      try {
        await withinDeadline(harness.sockets[0].waitForSent(failure.sent));
        harness.sockets[0].emit(failure.event, { code: failure.code });
        if (consume === 'destroy') {
          await harness.wasm.destroyHandle('ofsn_server_listen_operation_destroy', operation);
          destroyed = true;
        }
        // 等待完整事件轮，让 node:test 检查拒绝是否已被观察。
        await new Promise((resolve) => setImmediate(resolve));
        await new Promise((resolve) => setImmediate(resolve));
        for (let attempt = 0; attempt < 2; attempt += 1) {
          await assert.rejects(() => withinDeadline(harness.poll(operation)),
            (error) => error instanceof OFSLError && error.code === (destroyed ? -4 : failure.errorCode));
        }
      } finally {
        if (!destroyed) {
          await harness.poll(operation).catch(() => {});
          await harness.wasm.destroyHandle('ofsn_server_listen_operation_destroy', operation);
        }
        await harness.context.destroy();
      }
    });
  }
}

for (const resource of ['listener', 'session']) {
  for (const disconnected of [false, true]) {
    test(`Gateway ${disconnected ? '断链' : '连接有效'}时销毁 ${resource} 必须完成本地清理`, async () => {
      const harness = await createGatewayLifecycleHarness();
      const { wasm, context } = harness;
      const operation = await harness.start();
      await harness.poll(operation);
      const listener = await wasm.callNoHandle('ofsn_server_listen_operation_take_listener', [operation], { kind: 'resource' });
      const operations = [['ofsn_server_listen_operation_destroy', operation]];
      let session;
      try {
        if (resource === 'session') {
          harness.sockets[0].emit('message', { data: JSON.stringify({
            type: 'session_open', listenerId: 'listener-1', sessionId: 'session-1',
            peer: { host: '127.0.0.1', port: 5432 }, local: { host: '127.0.0.1', port: 4321 },
          }) });
          const accept = await wasm.callNoHandle('ofsn_server_listener_accept', [context, listener, new TextEncoder().encode('{}')], { kind: 'resource' });
          operations.push(['ofsn_server_listener_accept_operation_destroy', accept]);
          await wasm.callNoHandle('ofsn_server_listener_accept_operation_poll', [accept], { outputs: [{ name: 'state', kind: 'int32' }] });
          session = await wasm.callNoHandle('ofsn_server_listener_accept_operation_take_session', [accept], { kind: 'resource' });
        }
        const handle = resource === 'listener' ? listener : session;
        const destroy = `ofsn_server_${resource}_destroy`;
        const info = `ofsn_server_${resource}_info`;
        await wasm.callNoHandle(info, [context, handle], { kind: 'utf8_json' });
        if (disconnected) {
          harness.sockets[0].emit('close', { code: 1006 });
          await assert.rejects(() => wasm.destroyHandle(destroy, handle),
            (error) => error instanceof OFSLError && error.code === -5);
        } else {
          await wasm.destroyHandle(destroy, handle);
          assert.deepEqual(harness.sockets[0].sent.at(-1), resource === 'listener'
            ? { type: 'listener_close', listenerId: 'listener-1' }
            : { type: 'session_close', sessionId: 'session-1' });
        }
        await assert.doesNotReject(() => wasm.destroyHandle(destroy, handle), '重复销毁必须完成，不能再次发送远端消息');
        await assert.rejects(() => wasm.callNoHandle(info, [context, handle], { kind: 'utf8_json' }),
          (error) => error instanceof OFSLError && error.code === -4);
      } finally {
        if (session !== undefined) await wasm.destroyHandle('ofsn_server_session_destroy', session).catch(() => {});
        await wasm.destroyHandle('ofsn_server_listener_destroy', listener).catch(() => {});
        for (const [name, handle] of operations) await wasm.destroyHandle(name, handle);
        await context.destroy();
      }
    });
  }
}

async function createGatewayLifecycleHarness(behavior = {}, tokenProvider = () => 'test-token') {
  const sockets = [];
  const wasm = await loadOfslWasm('network_server', {
    moduleFactory: createBrowserNetworkServerModuleFactory({
      WebSocket: createGatewaySocketFixture(sockets, undefined, behavior),
      gatewayUrl: 'wss://gateway.invalid/ofsl-network', tokenProvider,
    }), noCache: true,
  });
  const context = await wasm.createContext(['network.server.listen', 'network.server.accept', 'network.server.read']);
  return {
    sockets, context, wasm,
    start: (overrides = {}) => wasm.callNoHandle('ofsn_server_listen', [context, new TextEncoder().encode(JSON.stringify({
      protocol: 1, endpoint: { address: { family: 1, value: '127.0.0.1', scopeId: null }, port: 0 }, placement: 2, provider: 7,
      ...overrides,
    }))], { kind: 'resource' }),
    poll: (operation) => wasm.callNoHandle('ofsn_server_listen_operation_poll', [operation], { outputs: [{ name: 'state', kind: 'int32' }] }),
  };
}

function assertListenRoute(error, requestedPlacement) {
  assert.deepEqual(error.route, { requestedPlacement, actualPlacement: null, provider: null, endpoint: null });
  assert.ok(Object.isFrozen(error.route));
  assert.throws(() => { error.route = {}; }, TypeError);
  return true;
}

async function withinDeadline(promise) {
  let timer;
  try {
    return await Promise.race([promise, new Promise((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error('Gateway 操作未在限定时间内结束')), 200);
    })]);
  } finally { clearTimeout(timer); }
}

function createGatewaySocketFixture(sockets, endpoint = { host: '127.0.0.1', port: 4321 }, behavior = {}) {
  return class GatewaySocketFixture {
    constructor(url) {
      this.url = url;
      this.listeners = new Map();
      this.sent = [];
      this.sentWaiters = [];
      sockets.push(this);
      queueMicrotask(() => this.emit('open'));
    }

    addEventListener(type, callback) {
      const callbacks = this.listeners.get(type) ?? [];
      callbacks.push(callback);
      this.listeners.set(type, callbacks);
    }

    send(value) {
      const message = JSON.parse(value);
      this.sent.push(message);
      behavior.onSend?.(message, this);
      for (const waiter of this.sentWaiters) waiter();
      queueMicrotask(() => {
        if (message.type === 'authenticate' && behavior.authenticate !== false) this.emit('message', { data: JSON.stringify({ type: 'authenticated' }) });
        if (message.type === 'listen' && behavior.ready !== false) this.emit('message', { data: JSON.stringify({
          type: 'listener_ready', requestId: message.requestId, listenerId: 'listener-1', endpoint,
        }) });
      });
    }

    emit(type, event = {}) {
      for (const callback of this.listeners.get(type) ?? []) callback(event);
    }

    waitForSent(type, count = 1) {
      return new Promise((resolve) => {
        const check = () => {
          const messages = this.sent.filter((message) => message.type === type);
          if (messages.length >= count) {
            this.sentWaiters = this.sentWaiters.filter((waiter) => waiter !== check);
            resolve(messages);
          }
        };
        this.sentWaiters.push(check);
        check();
      });
    }

    close() { this.closed = true; }
  };
}
