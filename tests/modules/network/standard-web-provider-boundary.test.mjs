import assert from 'node:assert/strict';
import test from 'node:test';

import { createBrowserNetworkServerModuleFactory, loadOfslWasm } from '@openfsn/ofsl-runtime';
import { NetworkProviderResolver } from '@openfsn/ofsl-runtime/network-provider';

test('Standard Web local Server listener 稳定返回全局 OFSN_ERR_NOT_SUPPORTED (-5) 且不连接 Gateway', async () => {
  let connectionAttempts = 0;
  const factory = createBrowserNetworkServerModuleFactory({
    gatewayUrl: 'wss://gateway.invalid/ofsl-network',
    tokenProvider: async () => 'test-token',
    WebSocket: class {
      constructor() {
        connectionAttempts += 1;
      }
    },
  });
  const wasm = await loadOfslWasm('network_server', { moduleFactory: factory, noCache: true });
  const context = await wasm.createContext(['network.server.listen']);
  try {
    await assert.rejects(
      () => wasm.callNoHandle('ofsn_server_listen', [context, encode({ placement: 1 })], { kind: 'resource' }),
      (error) => error?.code === -5 && error?.name === 'OFSN_ERR_NOT_SUPPORTED',
    );
    assert.equal(connectionAttempts, 0, 'local placement 不得隐式创建或连接 Gateway');
  } finally {
    await context.destroy();
  }
});

test('Standard Web 的 local resolver 负例固定为全局 -5，不能回退至既有 Gateway', () => {
  const resolver = new NetworkProviderResolver({
    availability: { websocket_gateway: true, webtransport_gateway: true },
  });
  const decision = resolver.resolve('network_server', {
    kind: 'standard_web',
    placement: 'local',
  }, 'auto', {
    permissions: ['network.server.listen'],
    allowedModes: ['websocket_gateway', 'webtransport_gateway'],
  });
  assert.equal(decision.resolved, null);
  assert.deepEqual(decision.attempts, []);
  assert.deepEqual(decision.error, {
    code: -5,
    name: 'OFSN_ERR_NOT_SUPPORTED',
    retryable: false,
    detail: '请求的 Provider 不可用',
    module: 'network',
  });
});

function encode(value) {
  return new TextEncoder().encode(JSON.stringify(value));
}
