#!/usr/bin/env node
// 浏览器 OPFS 受管文件系统 CI 验收入口（复用于 full CI）：
// 1. 必跑 Node 侧 OPFS 负测与静态链接验证（不依赖浏览器环境）；
// 2. 沿用与 test:crypto-wasm-browser 完全一致的 Playwright Chromium 受管发现规则：
//    本机具备可用 Chromium 时真实执行双 origin 浏览器验收；显式绑定无效立即失败；未安装时输出规范可选跳过标记。
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { runReleaseProcess } from '../release/lib/release-utils.mjs';
import { resolveCryptoBrowserPlaywright } from '../../tests/browser/cryptoWasmBrowserSupport.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

/** Node 侧 OPFS 负测与 WasmFS 链接验证入口（全环境必跑）。 */
export const OPFS_NODE_TEST = 'tests/filesystem/opfsNegativeAndFallback.test.mjs';

/** 真实 Playwright Chromium 双 origin OPFS 验收入口。 */
export const OPFS_BROWSER_TEST = 'tests/filesystem/web/opfsManagedFilesystem.test.mjs';

function runNodeTestFile(relativeTestPath) {
  const result = runReleaseProcess(process.execPath, ['--test', relativeTestPath], {
    cwd: repoRoot,
    env: process.env,
    stdio: 'inherit',
    windowsHide: true,
  });
  if (result.error) {
    throw result.error;
  }
  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
}

function main() {
  // 1. 始终运行 Node 侧负测与静态 WasmFS OPFS 链接证明。
  runNodeTestFile(OPFS_NODE_TEST);

  // 2. 与 test:crypto-wasm-browser 使用同一 Playwright Chromium 解析器，保证显式绑定 fail-closed 且可用时必真跑。
  let unavailableMessage = null;
  const playwright = resolveCryptoBrowserPlaywright({
    sourceRoot: repoRoot,
    browser: 'chromium',
    onUnavailable(message) {
      unavailableMessage = message;
    },
  });
  if (!playwright) {
    console.log(`ok 1 - ${OPFS_BROWSER_TEST} # SKIP ${unavailableMessage ?? 'browser runtime 未执行'}`);
    console.log('# skipped 1');
    return;
  }

  runNodeTestFile(OPFS_BROWSER_TEST);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
