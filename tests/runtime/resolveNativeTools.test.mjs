import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  createNativeToolProbe,
  NATIVE_TOOL_PROBE_TIMEOUT_MS,
  resolveNativeTools,
} from '../../scripts/native/resolve-native-tools.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const resolverPath = resolve(repoRoot, 'scripts/native/resolve-native-tools.mjs');

function timedOutProbeResult() {
  const error = new Error('probe timed out');
  error.code = 'ETIMEDOUT';
  return { status: null, stdout: '', stderr: '', error };
}

test('Native 工具探测统一有限超时且超时 fail-closed', () => {
  const calls = [];
  const probe = createNativeToolProbe((command, argumentsList, options) => {
    calls.push({ command, argumentsList, options });
    return timedOutProbeResult();
  });

  const result = probe('slow-tool', ['--version']);
  assert.equal(result.status, 1);
  assert.equal(result.error?.code, 'ETIMEDOUT');
  assert.deepEqual(calls, [{
    command: 'slow-tool',
    argumentsList: ['--version'],
    options: {
      encoding: 'utf8',
      shell: false,
      timeout: NATIVE_TOOL_PROBE_TIMEOUT_MS,
      windowsHide: true,
    },
  }]);
});

test('Native resolver 将超时探测视为缺失并继续既有候选顺序', () => {
  const previousNode = process.env.OFSL_NODE;
  const calls = [];
  process.env.OFSL_NODE = 'deliberately-missing-probe';
  try {
    const tools = resolveNativeTools({
      allowMissing: true,
      activeOnly: true,
      spawnSyncImpl(command, argumentsList, options) {
        calls.push({ command, argumentsList, options });
        return timedOutProbeResult();
      },
    });
    assert.equal(tools.node, resolve(process.execPath));
    assert.ok(calls.some(({ argumentsList }) => argumentsList.includes('deliberately-missing-probe')));
    assert.equal(calls.every(({ options }) => (
      options.shell === false && options.timeout === NATIVE_TOOL_PROBE_TIMEOUT_MS
    )), true);
  } finally {
    if (previousNode === undefined) delete process.env.OFSL_NODE;
    else process.env.OFSL_NODE = previousNode;
  }
});

test('Native resolver 的四类探测均路由至唯一有限探测器', () => {
  const source = readFileSync(resolverPath, 'utf8');
  assert.doesNotMatch(source, /\bspawnSync\s*\(/u);
  for (const route of [
    'queryVswhereVcvars(runProbe, env, exists)',
    'function probePython(pythonPath, runProbe)',
    'function probePhp(phpPath, runProbe)',
    'function resolveExecutable(candidates, runProbe)',
  ]) {
    assert.ok(source.includes(route), route);
  }
});
