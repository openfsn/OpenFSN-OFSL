// 验证 SDK 打包脚本在 shell:false 下对 npm/npx 命令的实际可执行性，避免 Windows 下仅靠裸命令名触发 ENOENT。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { repoRoot, runShell } from '../../scripts/sdk/sdk-packages.mjs';

test('runShell can execute npm and npx version check without shell', () => {
  assert.doesNotThrow(() => {
    runShell('npm --version', repoRoot);
  }, 'npm --version 应在 shell:false 下可执行');

  assert.doesNotThrow(() => {
    runShell('npx --version', repoRoot);
  }, 'npx --version 应在 shell:false 下可执行');
});
