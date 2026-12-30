import assert from 'node:assert/strict';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

import { mkRepoTempDir } from '../framework/temp-root.mjs';
import * as runtimeFixture from './directStringRealRuntimeFixture.mjs';

const repoRoot = resolve(import.meta.dirname, '..', '..');
const fixtureSource = readFileSync(new URL('./directStringRealRuntimeFixture.mjs', import.meta.url), 'utf8');

const scenarios = [
  'direct-string-empty',
  'direct-string-unicode-nul',
  'bytes-b2s-retry',
  'json-unicode',
  'optional-probe-absent',
  'optional-final-absent',
];

test('portable loader contract 必须覆盖三平台动态库名、环境与 rpath', () => {
  assert.equal(typeof runtimeFixture.runtimeLibraryFileName, 'function');
  assert.equal(runtimeFixture.runtimeLibraryFileName('fixture', 'win32'), 'fixture.dll');
  assert.equal(runtimeFixture.runtimeLibraryFileName('fixture', 'linux'), 'libfixture.so');
  assert.equal(runtimeFixture.runtimeLibraryFileName('fixture', 'darwin'), 'libfixture.dylib');

  assert.deepEqual(runtimeFixture.runtimeLoaderEnvironment('C:\\runtime', { PATH: 'base' }, 'win32'), {
    PATH: 'C:\\runtime;base',
  });
  assert.deepEqual(runtimeFixture.runtimeLoaderEnvironment('/runtime', { LD_LIBRARY_PATH: '/base' }, 'linux'), {
    LD_LIBRARY_PATH: '/runtime:/base',
  });
  assert.deepEqual(runtimeFixture.runtimeLoaderEnvironment('/runtime', { DYLD_LIBRARY_PATH: '/base' }, 'darwin'), {
    DYLD_LIBRARY_PATH: '/runtime:/base',
  });
  assert.equal(runtimeFixture.nativeRuntimeRpath('win32'), '');
  assert.equal(runtimeFixture.nativeRuntimeRpath('linux'), '$ORIGIN');
  assert.equal(runtimeFixture.nativeRuntimeRpath('darwin'), '@loader_path');
  assert.match(fixtureSource, /runtimeLoaderEnvironment\(runtime, process\.env, process\.platform\)/);
  assert.match(fixtureSource, /nativeRuntimeRpath\(process\.platform\)/);
});

test('process ownership contract 必须让 POSIX 子进程独立成组并安全终止整树', () => {
  assert.deepEqual(runtimeFixture.spawnProcessOptions('linux', '/tmp', { A: '1' }), {
    cwd: '/tmp',
    env: { A: '1' },
    shell: false,
    windowsHide: true,
    detached: true,
  });
  assert.equal(runtimeFixture.spawnProcessOptions('win32', 'C:\\tmp', {}).detached, false);
  assert.equal(runtimeFixture.processGroupKillTarget(42, 'linux', 100), -42);
  assert.equal(runtimeFixture.processGroupKillTarget(42, 'win32', 100), 42);
  assert.throws(() => runtimeFixture.processGroupKillTarget(0, 'linux', 100), /unsafe process id/i);
  assert.throws(() => runtimeFixture.processGroupKillTarget(100, 'linux', 100), /unsafe process id/i);
  assert.match(fixtureSource, /spawn\(launchCommand, launchArgs, spawnProcessOptions\(process\.platform, cwd, env\)\)/);
  assert.match(fixtureSource, /processGroupKillTarget\(child\.pid, process\.platform\)/);
});

test('receipt contract 必须验证 child 实际字段并仅由 outer 增补层级与claim ceiling', () => {
  const childReceipt = {
    target: 'cpp',
    facade: true,
    scenarios,
    calls: 12,
    outstandingAllocations: 0,
  };
  assert.deepEqual(runtimeFixture.normalizeRuntimeReceipt('cpp', 'generated-cpp-sdk/native-exe', childReceipt), {
    ...childReceipt,
    layer: 'generated-cpp-sdk/native-exe',
    claimCeiling: 'generated-sdk-test-fixture-integration',
  });
  assert.throws(
    () => runtimeFixture.normalizeRuntimeReceipt('cpp', 'generated-cpp-sdk/native-exe', { ...childReceipt, calls: 11 }),
    /exact C ABI call count/i,
  );
  assert.throws(
    () => runtimeFixture.normalizeRuntimeReceipt('cpp', 'generated-cpp-sdk/native-exe', { ...childReceipt, scenarios: scenarios.slice(0, -1) }),
    /scenario receipt/i,
  );
});

test('POSIX timeout 必须终止真实 parent 和 grandchild 整棵进程树', {
  skip: process.platform === 'win32' ? 'Windows 使用 taskkill /t；本例只验证 POSIX 负 PID process group' : false,
  timeout: 10_000,
}, async () => {
  assert.equal(
    typeof runtimeFixture.runProcessTreeTimeoutFixture,
    'function',
    'fixture 必须导出复用实际 runProcess/terminateProcessTree 的最小 test seam',
  );
  const tempDir = mkRepoTempDir(repoRoot, ['tests', 'direct-string-six-target'], 'process-tree');
  const script = resolve(tempDir, 'parent.sh');
  const parentPidFile = resolve(tempDir, 'parent.pid');
  const childPidFile = resolve(tempDir, 'child.pid');
  let parentPid = null;
  let childPid = null;
  try {
    writeFileSync(script, `#!/usr/bin/env bash
set -eu
printf '%s\\n' "$$" > "$1"
(
  printf '%s\\n' "$BASHPID" > "$2"
  while :; do sleep 5; done
) &
while :; do sleep 5; done
`, 'utf8');
    const result = await runtimeFixture.runProcessTreeTimeoutFixture(
      '/usr/bin/bash',
      [script, parentPidFile, childPidFile],
      { cwd: tempDir, deadline: Date.now() + 750 },
    );
    assert.equal(result.timedOut, true, '短 deadline 必须真实触发 terminateProcessTree');
    assert.equal(existsSync(parentPidFile), true, 'parent 必须先写入 PID');
    assert.equal(existsSync(childPidFile), true, 'grandchild 必须先写入 PID');
    parentPid = readFixturePid(parentPidFile);
    childPid = readFixturePid(childPidFile);
    runtimeFixture.processGroupKillTarget(parentPid, process.platform, process.pid);
    runtimeFixture.processGroupKillTarget(childPid, process.platform, process.pid);
    assert.notEqual(childPid, parentPid, 'grandchild PID 不得等于 parent PID');
    await waitForPidsGone([parentPid, childPid], 3_000);
  } finally {
    if (parentPid !== null && isPidAlive(parentPid)) {
      const target = runtimeFixture.processGroupKillTarget(parentPid, process.platform, process.pid);
      try { process.kill(target, 'SIGKILL'); } catch (error) {
        if (error?.code !== 'ESRCH') throw error;
      }
    }
    rmSync(tempDir, { recursive: true, force: true });
    assert.equal(existsSync(tempDir), false, 'POSIX 进程树 fixture 必须清理本轮唯一 temp 目录');
  }
});

function readFixturePid(path) {
  const pid = Number.parseInt(readFileSync(path, 'utf8').trim(), 10);
  assert.equal(Number.isSafeInteger(pid) && pid > 1, true, `unsafe fixture pid: ${pid}`);
  assert.notEqual(pid, process.pid, 'fixture PID 不得等于当前 Node PID');
  return pid;
}

async function waitForPidsGone(pids, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (pids.some(isPidAlive) && Date.now() < deadline) {
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 25));
  }
  for (const pid of pids) assert.equal(isPidAlive(pid), false, `PID ${pid} 必须 ESRCH/不存在`);
}

function isPidAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if (error?.code === 'ESRCH') return false;
    if (error?.code === 'EPERM') return true;
    throw error;
  }
}
