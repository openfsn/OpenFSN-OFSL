import {
  NetworkProviderFactory,
  NetworkProviderResolver,
} from '@openfsn/ofsl-runtime/network-provider';

export function runNetworkProviderProbe() {
  const resolver = new NetworkProviderResolver({
    availability: {
      native: true,
      browser: false,
      host_bridge: false,
      direct: false,
      webtransport_gateway: false,
      websocket_gateway: false,
    },
  });
  const authorization = { permissions: ['network.capability.read'] };
  const decision = resolver.resolve('network_capability', 'native', 'auto', authorization);
  const provider = new NetworkProviderFactory().create('network_capability', null, decision);
  const identity = provider.identity();
  const snapshot = provider.capabilities();
  provider.dispose();
  provider.dispose();

  const denied = resolver.resolve('network_capability', 'native', 'native', { permissions: [] });
  return {
    status: decision.resolved === 'native' && denied.error?.code === -9 ? 'pass' : 'fail',
    selected: {
      requested: decision.requested,
      resolved: decision.resolved,
      identity,
      capabilities: snapshot,
      attempts: decision.attempts,
    },
    denied: {
      requested: denied.requested,
      resolved: denied.resolved,
      attempts: denied.attempts,
      error: denied.error,
    },
  };
}
// 探测 Provider 能力时只报告已验证且已授权的宿主路径。
