#!/usr/bin/env node
// pre-commit / 手动审计包装：立即输出进度，避免 Windows 下 aiaudit PKG 冷启动长时间无 stdout 被误判为卡死。
// 默认走 `aiaudit gate pre-commit`（与官方 hook 语义一致）；`--audit` 走 `aiaudit audit` 供提交前自检。
import { spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
export const STAGED_DIFF_ARGS = Object.freeze(['diff', '--cached', '--name-only', '-z', '--diff-filter=ACDMR']);

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main();

function main() {
  const started = Date.now();
  const useAudit = process.argv.includes('--audit');

  const command = process.platform === 'win32' ? 'aiaudit.exe' : 'aiaudit';
  if (!commandExists(command)) {
    stderr("AIAudit: 未找到可执行文件 'aiaudit'。请先运行 'aiaudit install --global' 安装到 PATH，再重试。");
    process.exit(1);
  }

  const staged = listStagedFiles();
  if (staged.length === 0 && !useAudit) {
    stderr('[OFSL audit] 无暂存变更，跳过 pre-commit 审计');
    process.exit(0);
  }

  const preview = staged.slice(0, 3).join(', ');
  const suffix = staged.length > 3 ? ` … 等 ${staged.length} 个` : '';
  stderr(`[OFSL audit] 暂存 ${staged.length} 个文件${suffix ? `（${preview}${suffix}）` : ''}`);
  stderr('[OFSL audit] 启动 AIAudit…（PKG 冷启动约 10–30s，完成前可能暂无明细输出）');

  const invocation = buildAuditInvocation(process.argv, staged, process.platform);
  if (useAudit && invocation.args.length > 1) {
    stderr(`[OFSL audit] 按 ${staged.length} 个暂存文件精确审计`);
  }
  const result = spawnSync(invocation.command, invocation.args, {
    cwd: repoRoot,
    stdio: 'inherit',
    shell: invocation.shell,
  });

  const elapsed = ((Date.now() - started) / 1000).toFixed(1);
  if (result.status === 0) {
    stderr(`[OFSL audit] 通过（${elapsed}s）`);
  } else {
    stderr(`[OFSL audit] 未通过 exit=${result.status ?? 1}（${elapsed}s）`);
  }
  process.exit(result.status ?? 1);
}

export function buildAuditInvocation(argv, staged, platform) {
  const args = argv.includes('--audit') ? ['audit'] : ['gate', 'pre-commit'];
  if (argv.includes('--audit') && !argv.includes('--full')) {
    for (const file of inferOnlyScopes(staged)) args.push('--only', file);
  }
  return { command: platform === 'win32' ? 'aiaudit.exe' : 'aiaudit', shell: false, args };
}

export function inferOnlyScopes(staged) {
  return [...new Set(staged)].sort();
}

function listStagedFiles() {
  const result = spawnSync('git', STAGED_DIFF_ARGS, {
    cwd: repoRoot,
    encoding: 'utf8',
    shell: false,
  });
  if (result.status !== 0) {
    stderr('[OFSL audit] 无法读取 git 暂存区');
    process.exit(result.status ?? 1);
  }
  return parseStagedFiles(result.stdout ?? '');
}

export function parseStagedFiles(output) {
  return output.split('\0').filter(Boolean);
}

function commandExists(name) {
  const probe = process.platform === 'win32' ? 'where.exe' : 'which';
  const probeArgs = [name];
  const result = spawnSync(probe, probeArgs, {
    encoding: 'utf8',
    shell: false,
  });
  return result.status === 0;
}

function stderr(message) {
  process.stderr.write(`${message}\n`);
}
