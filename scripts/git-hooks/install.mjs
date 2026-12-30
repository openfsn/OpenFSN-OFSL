#!/usr/bin/env node
// 将 scripts/git-hooks/pre-commit 安装到 .git/hooks/pre-commit（覆盖 aiaudit gate install 的裸调版本）。
import { chmodSync, copyFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const hookSrc = join(repoRoot, 'scripts/git-hooks/pre-commit');
const gitDir = join(repoRoot, '.git');
const hookDest = join(gitDir, 'hooks/pre-commit');

if (!existsSync(gitDir)) {
  console.error('[OFSL hooks] 当前目录不是 git 仓库');
  process.exit(1);
}
if (!existsSync(hookSrc)) {
  console.error(`[OFSL hooks] 缺少模板：${hookSrc}`);
  process.exit(1);
}

copyFileSync(hookSrc, hookDest);
try {
  chmodSync(hookDest, 0o755);
} catch {
  // Windows 上 chmod 可能 noop，忽略
}
console.log('[OFSL hooks] 已安装 pre-commit → node scripts/quality/run-pre-commit-audit.mjs');
