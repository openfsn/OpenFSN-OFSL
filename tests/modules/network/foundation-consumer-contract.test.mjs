import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import {
  loadNetworkVectors,
  validateConsumerExampleOutput,
  validateProviderProbeOutput,
} from '../../../scripts/examples/network-v2/run-foundation-consumers.mjs';

const vectors = loadNetworkVectors();
const foundationCases = vectors.cases.filter((item) => item.unit === vectors.unit);

function baseExample(cases, overrides = {}) {
  const passed = cases.filter((item) => item.status === 'pass').length;
  const failed = cases.filter((item) => item.status === 'fail').length;
  return {
    schemaVersion: 'ofsl-network-example@1',
    package: '@openfsn/ofsl-network',
    unit: 'network_capability',
    version: '2.1.0',
    runtime: 'fixture',
    provider: { requested: 'native', resolved: 'native' },
    cases,
    passed,
    failed,
    status: failed > 0 ? 'fail' : 'pass',
    ...overrides,
  };
}

test('Network vectors 固定覆盖 success、permission denied、provider unavailable', () => {
  assert.deepEqual(foundationCases.map((item) => item.id), [
    'NET-CAP-INFO-001',
    'NET-CAP-PERMISSION-DENIED-001',
    'NET-CAP-PROVIDER-UNAVAILABLE-001',
  ]);
  assert.deepEqual(foundationCases.map((item) => item.kind), [
    'success',
    'permission-denied',
    'provider-unavailable',
  ]);
});

test('foundation consumer 只消费 owner unit，忽略扩展 manifest 中的聊天 scenario', () => {
  assert.ok(vectors.cases.some((item) => item.scenario === 'network_chat'));
  assert.ok(foundationCases.every((item) => item.unit === vectors.unit));
  assert.ok(foundationCases.length < vectors.cases.length);
});

test('consumer validator 拒绝只有 schema/package/unit 的伪输出', () => {
  assert.throws(
    () => validateConsumerExampleOutput({
      schemaVersion: 'ofsl-network-example@1',
      package: '@openfsn/ofsl-network',
      unit: 'network_capability',
    }, 'fixture', vectors),
    /示例输出缺少必需字段|cases|passed|failed|status/,
  );
});

test('consumer validator 要求 permission denied 必须来自捕获的错误字段', () => {
  const output = baseExample([
    {
      id: 'NET-CAP-INFO-001',
      status: 'pass',
      outcome: 'success',
      evidence: { snapshotCount: 1, unitFound: true },
    },
    { id: 'NET-CAP-PERMISSION-DENIED-001', status: 'pass', outcome: 'error' },
  ]);
  assert.throws(
    () => validateConsumerExampleOutput(output, 'typescript', vectors),
    /捕获错误|errorCode|错误/,
  );
});

test('consumer validator 接受由真实调用结果组成的最小 fixture', () => {
  const output = baseExample([
    {
      id: 'NET-CAP-INFO-001',
      status: 'pass',
      outcome: 'success',
      evidence: { snapshotCount: 1, unitFound: true },
    },
    {
      id: 'NET-CAP-PERMISSION-DENIED-001',
      status: 'pass',
      outcome: 'error',
      errorCode: { code: -9, name: 'OFSN_ERR_PERMISSION_DENIED' },
    },
  ]);
  assert.doesNotThrow(() => validateConsumerExampleOutput(output, 'typescript', vectors));
});

test('provider validator 要求 unavailable case 的错误码来自 resolver/factory 捕获结果', () => {
  const output = {
    status: 'pass',
    selected: {
      resolved: 'native',
      identity: { mode: 'native' },
    },
    denied: { error: { code: -9, name: 'OFSN_ERR_PERMISSION_DENIED' } },
    cases: [{
      id: 'NET-CAP-PROVIDER-UNAVAILABLE-001',
      status: 'pass',
      outcome: 'error',
      errorCode: { code: -5, name: 'OFSN_ERR_NOT_SUPPORTED' },
    }],
  };
  assert.doesNotThrow(() => validateProviderProbeOutput(output, vectors));
  assert.throws(
    () => validateProviderProbeOutput({ ...output, cases: [{ ...output.cases[0], errorCode: { code: -9, name: 'OFSN_ERR_PERMISSION_DENIED' } }] }, vectors),
    /NET-CAP-PROVIDER-UNAVAILABLE-001|错误码/,
  );
});

test('vectors 文件必须是可读 JSON 且不携带凭据', () => {
  const source = readFileSync(new URL('./vectors/network-v2-vectors.json', import.meta.url), 'utf8');
  assert.doesNotThrow(() => JSON.parse(source));
  assert.doesNotMatch(source, /(?:api[_-]?key|access[_-]?token|secret|password)\s*:/iu);
});
