import { spawnSync } from 'node:child_process';

export function runTestProcess(command, args, options = {}) {
  // 统一禁用 shell，避免测试参数被平台 shell 二次解析。
  return spawnSync(command, args, {
    ...options,
    shell: false,
    windowsHide: true,
  });
}
