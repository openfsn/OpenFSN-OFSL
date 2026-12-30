#!/usr/bin/env node
// crypto 组合模块 Native 构建薄包装：从 modules.json 动态展开 crypto 全部合约单元并转发至 build-module-native.mjs。
import { spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadModulesRegistry } from '../generator/load-sdk-targets.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const cryptoUnits = loadModulesRegistry({ rootDir: root }).sdkCompositions?.crypto?.contractUnits ?? [];
if (cryptoUnits.length === 0) {
  throw new Error('ofsl/registry/modules.json 缺少 sdkCompositions.crypto.contractUnits');
}
const forwardArgs = ['scripts/native/build-module-native.mjs', '--modules', cryptoUnits.join(','), ...process.argv.slice(2)];

const result = spawnSync(process.execPath, forwardArgs, {
  cwd: root,
  encoding: 'utf8',
  shell: false,
  stdio: 'inherit',
});

process.exit(result.status ?? 1);
