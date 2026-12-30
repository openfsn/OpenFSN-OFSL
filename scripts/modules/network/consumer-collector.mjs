import { readRepositoryVersion } from '../../lib/ofsl-contract-utils.mjs';

export function collectNetworkConsumerEvidence({ provider, typescript, cpp, version = readRepositoryVersion() }) {
  const cases = [
    { id: 'provider-spi', status: provider?.status === 'pass' ? 'pass' : 'fail' },
    { id: 'typescript-wasm-capability', status: typescript?.status ?? 'blocked' },
    { id: 'cpp-capability-example', status: cpp?.status ?? 'blocked' },
  ];
  const passed = cases.filter((item) => item.status === 'pass').length;
  const failed = cases.filter((item) => item.status === 'fail').length;
  const blocked = cases.filter((item) => item.status === 'blocked').length;
  return {
    schemaVersion: 'ofsl-network-example@1',
    package: '@openfsn/ofsl-network',
    unit: 'network_capability',
    version,
    runtime: 'consumer-runner',
    provider: provider?.selected?.identity ?? null,
    cases,
    passed,
    failed,
    blocked,
    status: failed > 0 ? 'fail' : blocked > 0 ? 'blocked' : 'pass',
    projections: {
      providerProbe: provider?.status ?? 'blocked',
      typescript: typescript?.status ?? 'blocked',
      cpp: cpp?.status ?? 'blocked',
    },
  };
}
// 汇总 Network 消费者结果时保留逐项证据与失败边界。
