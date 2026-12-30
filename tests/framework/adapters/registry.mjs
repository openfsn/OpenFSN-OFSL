// 矩阵 Adapter 注册表：从 sdk-targets.json 的 matrixAdapter 动态构建 ADAPTER_LOADERS，禁止 runner 内联硬编码。
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadSdkTargetsRegistry } from '../../../scripts/generator/load-sdk-targets.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));

/**
 * @param {{ failOnMissing?: boolean }} [options]
 * @returns {Record<string, () => Promise<unknown>>}
 */
export function buildAdapterLoaders(options = {}) {
  const registry = loadSdkTargetsRegistry();
  /** @type {Record<string, () => Promise<unknown>>} */
  const loaders = {};

  for (const target of registry.targets ?? []) {
    const adapterId = target.matrixAdapter;
    if (!adapterId || loaders[adapterId]) {
      continue;
    }
    const adapterPath = resolve(__dirname, `${adapterId}.mjs`);
    if (!existsSync(adapterPath)) {
      if (options.failOnMissing) {
        throw new Error(`matrix adapter ${adapterId} missing file ${adapterPath}`);
      }
      continue;
    }
    const importPath = `./${adapterId}.mjs`;
    loaders[adapterId] = () => import(importPath);
  }

  return loaders;
}

/**
 * 解析模块 manifest tier 所需的 adapter id 是否均已注册。
 * @param {string[]} adapterIds
 * @param {Record<string, unknown>} loaders
 * @returns {string[]}
 */
export function listMissingAdapters(adapterIds, loaders) {
  return adapterIds.filter((adapterId) => !(adapterId in loaders));
}
