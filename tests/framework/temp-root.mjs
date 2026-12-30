import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { isAbsolute, relative, resolve, sep } from 'node:path';

const CLEANUP_MAX_ATTEMPTS = 9;
const CLEANUP_BASE_DELAY_MS = 200;
const CLEANUP_MAX_DELAY_MS = 2_000;
const CLEANUP_TOTAL_TIMEOUT_MS = 15_000;
const TRANSIENT_CLEANUP_ERRORS = new Set(['EBUSY', 'EACCES', 'EPERM', 'ENOTEMPTY']);

/**
 * 在仓库 temp/** 下创建本轮测试专用临时目录。
 * @param {string} repoRoot
 * @param {string[]} segments
 * @param {string} prefix
 */
export function mkRepoTempDir(repoRoot, segments, prefix) {
  const parent = resolve(repoRoot, 'temp', ...segments);
  return mkRepoTempDirIn(repoRoot, parent, prefix);
}

export function mkRepoTempDirIn(repoRoot, parent, prefix) {
  assertRepoTempChild(repoRoot, parent, '受管临时目录父级');
  mkdirSync(parent, { recursive: true });
  return mkdtempSync(resolve(parent, `${prefix}-`));
}

export function cleanupRepoTempDir(repoRoot, tempDir, dependencies = {}) {
  const target = resolve(tempDir);
  assertRepoTempChild(repoRoot, target, '受管清理目标');

  const remove = dependencies.remove ?? rmSync;
  const sleep = dependencies.sleep ?? sleepSync;
  const now = dependencies.now ?? Date.now;
  const deadline = now() + CLEANUP_TOTAL_TIMEOUT_MS;
  let attempt = 0;

  while (true) {
    try {
      // Windows 原生工具退出后可能短暂保留句柄；底层和外层都采用有界重试。
      remove(target, { recursive: true, force: true, maxRetries: 1, retryDelay: 100 });
      return;
    } catch (error) {
      if (!TRANSIENT_CLEANUP_ERRORS.has(error?.code)) throw error;
      attempt += 1;
      const remaining = deadline - now();
      if (attempt >= CLEANUP_MAX_ATTEMPTS || remaining <= 0) throw error;
      const delay = Math.min(
        CLEANUP_BASE_DELAY_MS * (2 ** (attempt - 1)),
        CLEANUP_MAX_DELAY_MS,
        remaining,
      );
      sleep(delay);
    }
  }
}

function assertRepoTempChild(repoRoot, target, label) {
  const tempRoot = resolve(repoRoot, 'temp');
  const resolvedTarget = resolve(target);
  const relativeTarget = relative(tempRoot, resolvedTarget);
  if (
    relativeTarget === ''
    || relativeTarget === '..'
    || relativeTarget.startsWith(`..${sep}`)
    || isAbsolute(relativeTarget)
  ) {
    throw new Error(`${label}必须是 repo/temp 的非根子目录：${resolvedTarget}`);
  }
}

function sleepSync(milliseconds) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, milliseconds);
}
