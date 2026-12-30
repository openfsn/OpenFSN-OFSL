#!/usr/bin/env node
// WHY：offline smoke 是 crypto+filesystem 联合 demo，必须在同一 gate 内重新生成两者制品并联合物化，避免消费残留产物。
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { repoRoot, runShell } from '../../scripts/sdk/sdk-packages.mjs';
import { runMaterialize } from '../../scripts/sdk/materialize-delivery.mjs';

export const filesystemOfflineSmokeTarget = resolve(
  repoRoot,
  'temp',
  'filesystem-offline-smoke-release-gate',
);

export async function runFilesystemOfflineReleaseSmoke() {
  assertTempTarget(filesystemOfflineSmokeTarget);
  runShell('node scripts/sdk/pack.mjs --module crypto --validation-snapshot', repoRoot);
  // WHY：第二个模块必须保留第一个模块的 tgz，联合 smoke 不得依赖清理前的偶然残留。
  runShell('node scripts/sdk/pack.mjs --module filesystem --skip-clean --validation-snapshot', repoRoot);
  await runMaterialize({ skipBuild: true, moduleNames: ['crypto', 'filesystem'] });
  runShell(
    `node scripts/sdk/repro-offline-smoke.mjs --target "${filesystemOfflineSmokeTarget.replaceAll('\\', '/')}" --skip-build`,
    repoRoot,
  );
  if (!existsSync(resolve(filesystemOfflineSmokeTarget, 'node_modules'))) {
    throw new Error(`offline smoke 未完成真实 npm install：${filesystemOfflineSmokeTarget}`);
  }
  return filesystemOfflineSmokeTarget;
}

function assertTempTarget(target) {
  const tempRoot = resolve(repoRoot, 'temp');
  const prefix = `${tempRoot}${process.platform === 'win32' ? '\\' : '/'}`.toLowerCase();
  const normalized = resolve(target).toLowerCase();
  if (!normalized.startsWith(prefix) || normalized === tempRoot.toLowerCase()) {
    throw new Error(`offline smoke 目标必须位于项目 temp 根下：${target}`);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    console.log(`[filesystem-offline-release] target=${filesystemOfflineSmokeTarget}`);
    await runFilesystemOfflineReleaseSmoke();
    console.log('[filesystem-offline-release] PASS');
  } catch (error) {
    console.error(error?.stack ?? error);
    process.exitCode = 1;
  }
}
