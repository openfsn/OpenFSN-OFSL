import assert from 'node:assert/strict';
import { test } from 'node:test';

import { NETWORK_FAMILY_LANES, runFamilyConsumers } from '../../../scripts/examples/network-v2/run-family-consumers.mjs';
import {
  runConsumerCmake,
  selectConsumerExecutable,
} from '../../../scripts/examples/network-v2/run-consumers.mjs';

// WHY：家族验收必须固定七条 lane 和 Server/Gateway 专用入口，不能用单条 transport 结果冒充 Family GREEN。

test('Network family runner 精确编排七条 lane，并把 Server 绑定 Gateway 部署验收', async () => {
  const calls = [];
  const result = await runFamilyConsumers(['--all', '--ts-only', '--ci-json', '--release-version', '2.8.0'], {
    runLane(lane, args) {
      calls.push({ lane, args });
      return { status: 'pass', results: [{ lane, status: 'pass' }] };
    },
    runServerGateway(args) {
      calls.push({ lane: 'server-gateway', args });
      return { status: 'pass', server: { status: 'pass' }, gateway: { status: 'pass' } };
    },
  });
  assert.deepEqual(NETWORK_FAMILY_LANES, ['capability', 'dns', 'tcp', 'udp', 'http', 'websocket', 'server']);
  assert.deepEqual(calls.map((call) => call.lane), ['capability', 'dns', 'tcp', 'udp', 'http', 'websocket', 'server-gateway']);
  assert.ok(calls.every((call) => !call.args.includes('--all') && call.args.includes('--ts-only') && call.args.includes('--ci-json')));
  assert.equal(result.status, 'pass');
  assert.equal(result.lanes.length, 7);
  assert.equal(result.lanes.at(-1).gateway.status, 'pass');
});

test('Network family runner 对 fail 优先、blocked 次优并保持严格 claim ceiling', async () => {
  const blocked = await runFamilyConsumers(['--release-version', '2.8.0'], {
    runLane: (lane) => ({ status: lane === 'udp' ? 'blocked' : 'pass' }),
    runServerGateway: () => ({ status: 'pass' }),
    runFamilyCpp: () => ({ status: 'pass' }),
  });
  assert.equal(blocked.status, 'blocked');
  const failed = await runFamilyConsumers(['--release-version', '2.8.0'], {
    runLane: (lane) => ({ status: lane === 'http' ? 'fail' : 'pass' }),
    runServerGateway: () => ({ status: 'blocked' }),
    runFamilyCpp: () => ({ status: 'pass' }),
  });
  assert.equal(failed.status, 'fail');
});

test('Network family runner 解包单 lane runConsumers 结果以保留消费证据', async () => {
  const result = await runFamilyConsumers(['--ts-only', '--release-version', '2.8.0'], {
    startFixtures: async () => ({ close: async () => {} }),
    runLane: async (lane) => ({
      status: 'pass',
      results: [{
        lane,
        status: 'pass',
        runRoot: `temp/network-v2/consumers/${lane}`,
        ts: { status: 'pass', wasm: `${lane}.wasm`, glue: `${lane}.mjs` },
      }],
    }),
    runServerGateway: async () => ({ status: 'pass', server: { status: 'pass' }, gateway: { status: 'pass' } }),
  });
  assert.deepEqual(result.lanes[0], {
    lane: 'capability',
    status: 'pass',
    runRoot: 'temp/network-v2/consumers/capability',
    ts: { status: 'pass', wasm: 'capability.wasm', glue: 'capability.mjs' },
  });
});

test('Network family runner 必须把四 target family EXE 纳入最终状态', async () => {
  const result = await runFamilyConsumers(['--ci-json', '--release-version', '2.8.0'], {
    runLane: () => ({ status: 'pass' }),
    runServerGateway: () => ({ status: 'pass' }),
    runFamilyCpp: () => ({ status: 'pass', result: { linkedTargets: 4, linkedUnits: 7 } }),
  });
  assert.equal(result.status, 'pass');
  assert.deepEqual(result.familyCpp.result, { linkedTargets: 4, linkedUnits: 7 });
});

test('Linux x86_64 consumer 直接调用 CMake 且接受无扩展名 EXE', () => {
  const calls = [];
  const result = runConsumerCmake({
    vcvars: null,
    args: ['--build', '/tmp/network-build'],
    cwd: '/tmp',
    platform: 'linux',
    runCommand(command, args, cwd) {
      calls.push({ command, args, cwd });
      return { status: 0, stdout: 'ok', stderr: '', error: null };
    },
  });
  assert.equal(result.status, 0);
  assert.deepEqual(calls, [{ command: 'cmake', args: ['--build', '/tmp/network-build'], cwd: '/tmp' }]);
  assert.equal(selectConsumerExecutable([
    '/tmp/network-build/ofsl_network_family_example',
  ], 'ofsl_network_family_example'), '/tmp/network-build/ofsl_network_family_example');
});
