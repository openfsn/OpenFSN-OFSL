import assert from 'node:assert/strict';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { cleanupRepoTempDir, mkRepoTempDir, mkRepoTempDirIn } from '../../framework/temp-root.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const tempRoot = resolve(repoRoot, 'temp');
const helperPath = resolve(repoRoot, 'tests/framework/temp-root.mjs');

test('production：受管临时子目录必须可被一次性清理', () => {
  const tempDir = mkRepoTempDir(repoRoot, ['tests', 'ofstd', 'core-capi-cleanup'], 'focused');
  writeFileSync(resolve(tempDir, 'evidence.txt'), 'cleanup', 'utf8');

  cleanupRepoTempDir(repoRoot, tempDir);

  assert.equal(existsSync(tempDir), false);
});

test('negative：repo/temp 根目录、仓库根目录和仓库外路径必须 fail-closed', () => {
  assert.throws(() => cleanupRepoTempDir(repoRoot, tempRoot), /非根子目录/);
  assert.throws(() => cleanupRepoTempDir(repoRoot, repoRoot), /非根子目录/);
  assert.throws(() => cleanupRepoTempDir(repoRoot, resolve(repoRoot, '..')), /非根子目录/);
});

test('coverage：显式临时父目录仍必须受 repo/temp 边界约束', () => {
  const parent = resolve(tempRoot, 'tests', 'coverage-owner');
  const tempDir = mkRepoTempDirIn(repoRoot, parent, 'matrix');
  assert.equal(existsSync(tempDir), true);
  cleanupRepoTempDir(repoRoot, tempDir);

  assert.throws(() => mkRepoTempDirIn(repoRoot, tempRoot, 'matrix'), /非根子目录/);
  assert.throws(() => mkRepoTempDirIn(repoRoot, resolve(repoRoot, '..'), 'matrix'), /非根子目录/);
});

test('policy：Windows 原生文件释放重试必须有界且不创建后台清理进程', () => {
  const source = readFileSync(helperPath, 'utf8');

  assert.match(source, /maxRetries:\s*[1-9]\d*/);
  assert.match(source, /retryDelay:\s*[1-9]\d*/);
  assert.doesNotMatch(source, /detached|\.unref\(|setTimeout\(/);
});

test('resilience：瞬时 EBUSY 使用指数退避并最终完成清理', () => {
  const tempDir = mkRepoTempDir(repoRoot, ['tests', 'ofstd', 'core-capi-cleanup'], 'retry');
  let attempts = 0;
  const delays = [];
  const transientError = Object.assign(new Error('文件仍被原生工具占用'), { code: 'EBUSY' });

  cleanupRepoTempDir(repoRoot, tempDir, {
    remove(target, options) {
      attempts += 1;
      assert.equal(options.maxRetries, 1);
      if (attempts < 4) throw transientError;
      rmSync(target, options);
    },
    sleep: (milliseconds) => delays.push(milliseconds),
    now: () => 0,
  });

  assert.equal(attempts, 4);
  assert.deepEqual(delays, [200, 400, 800]);
  assert.equal(existsSync(tempDir), false);
});

test('resilience：持续瞬时错误在有限尝试后重新抛出', () => {
  const tempDir = mkRepoTempDir(repoRoot, ['tests', 'ofstd', 'core-capi-cleanup'], 'bounded');
  let attempts = 0;
  const delays = [];
  const transientError = Object.assign(new Error('文件仍被原生工具占用'), { code: 'EBUSY' });

  assert.throws(() => cleanupRepoTempDir(repoRoot, tempDir, {
    remove() {
      attempts += 1;
      throw transientError;
    },
    sleep: (milliseconds) => delays.push(milliseconds),
    now: () => 0,
  }), (error) => error === transientError);

  assert.equal(attempts, 9);
  assert.equal(delays.length, 8);
  rmSync(tempDir, { recursive: true, force: true });
});
