import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import test from 'node:test';
import { isDeepStrictEqual } from 'node:util';

import { repoRoot } from '../../../scripts/release/lib/release-utils.mjs';
import { runNativeSurfaceSmoke } from './check-fresh-offline-consumers.mjs';
import { resolveNativeConsumerPlatform } from './native-consumer-plan.mjs';
import { resolveNativeConsumerToolchain } from './native-consumer-toolchain.mjs';

const nativeHostOptions = {
  skip: resolveNativeConsumerPlatform() ? false : '当前宿主不在受管 Native consumer 平台范围内',
};

let fixtureToolchain;
let fixtureToolchainInput;
function resolveFixtureToolchain({ platform, cwd, env }) {
  const input = { platform, env };
  if (fixtureToolchainInput === undefined) {
    fixtureToolchain = resolveNativeConsumerToolchain({ platform, cwd, env });
    fixtureToolchainInput = input;
  } else {
    assert.equal(isDeepStrictEqual(input, fixtureToolchainInput), true, '仅相同平台和清洁环境可复用本文件的真实工具链夹具');
  }
  return fixtureToolchain;
}

function createSandbox(t) {
  const fixtureRoot = mkdtempSync(resolve(repoRoot, 'temp', 'native-consumer-build-path-'));
  writeFileSync(resolve(fixtureRoot, 'README.md'), '本目录用于 Native consumer 构建路径和失败输出回归，测试结束后清理。\n', 'utf8');
  t.after(() => rmSync(fixtureRoot, { recursive: true, force: true }));
  const sandboxRoot = resolve(fixtureRoot, 's'.repeat(Math.max(1, 116 - fixtureRoot.length - 1)));
  mkdirSync(sandboxRoot, { recursive: true });
  return sandboxRoot;
}

function runFailureSmoke(sandboxRoot, spawn) {
  return runNativeSurfaceSmoke({
    deliveryRoot: resolve(sandboxRoot, 'delivery'),
    configuration: { contractUnits: [] },
    surfaces: ['c', 'cpp'],
    sandboxRoot,
    spawn,
    resolveToolchain: resolveFixtureToolchain,
  });
}

test('Native consumer 在既有深 sandbox 内使用紧凑 binary 子目录', nativeHostOptions, (t) => {
  const sandboxRoot = createSandbox(t);
  let configure;
  const result = runFailureSmoke(sandboxRoot, (command, args) => {
    configure = { command, args };
    return { status: 1, stdout: '', stderr: '受控 configure 失败' };
  });
  const buildRoot = configure.args[configure.args.indexOf('-B') + 1];
  assert.equal(buildRoot, resolve(sandboxRoot, basename(buildRoot)), 'binary 目录必须仍在同一 sandbox 内');
  assert.ok(basename(buildRoot).length <= 2, '深 sandbox 的 MSBuild try-compile 需要紧凑 binary 路径');
  assert.equal(result.evidence.reason, 'cmake-configure');
  assert.deepEqual(result.surfaceStatuses, {});
});

for (const phase of ['configure', 'build']) {
  test(`Native consumer ${phase} 失败保留原 stdout/stderr 并阻止消费者执行`, nativeHostOptions, (t) => {
    const sandboxRoot = createSandbox(t);
    const calls = [];
    const result = runFailureSmoke(sandboxRoot, (command, args) => {
      calls.push({ command, args });
      if (phase === 'build' && args[0] !== '--build') return { status: 0, stdout: '', stderr: '' };
      return { status: 1, stdout: 'MSB6003 原始 stdout\n', stderr: 'DirectoryNotFoundException 原始 stderr\n' };
    });
    assert.equal(calls.length, phase === 'configure' ? 1 : 2, '失败后不得执行 Native consumer');
    assert.ok(calls.every(({ command }) => command === 'cmake'));
    assert.equal(result.evidence.status, 'blocked');
    assert.equal(result.evidence.reason, `cmake-${phase}`);
    assert.deepEqual(result.surfaceStatuses, {});
    assert.match(result.failures[0], /blocked\/failed：1/u);
    assert.ok(result.failures[0].includes('MSB6003 原始 stdout\n'));
    assert.ok(result.failures[0].includes('DirectoryNotFoundException 原始 stderr\n'));
  });
}
