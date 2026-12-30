// 具备传统 5-module formal release 门禁资格的 canonical 模块集合唯一叶子 SSOT（无顶层外部依赖，避免循环引用）。
// 与全量 activeProfiles（来自 openfsn.package.json / ofsl/registry/modules.json）明确区分。
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const defaultRepoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');

/** 传统 5-module formal release profile 清单（与 commandGates.mjs 门禁编排一一对应）。 */
export const FORMAL_RELEASE_PROFILE_MODULES = Object.freeze([
  'crypto',
  'database',
  'filesystem',
  'foundation',
  'logger',
]);

/** 保持原导出名兼容既有治理门禁与单测（wave0GovernanceSsot / check-api-matrix / module-profiles）。 */
export const RELEASE_ELIGIBLE_MODULES = FORMAL_RELEASE_PROFILE_MODULES;

/**
 * 动态读取产品配置（openfsn.package.json）与注册表（ofsl/registry/modules.json）中的全量活跃 profile 列表，
 * 与传统 5-module formal profile 显式区分，避免硬编码模块清单漂移。
 */
export function resolveActiveReleaseProfiles({ rootDir = defaultRepoRoot } = {}) {
  const root = resolve(rootDir);
  const pkgPath = resolve(root, 'openfsn.package.json');
  const registryPath = resolve(root, 'ofsl/registry/modules.json');
  const registry = JSON.parse(readFileSync(registryPath, 'utf8'));
  const registryActive = Array.isArray(registry.activeProfiles) ? registry.activeProfiles : [];
  if (!existsSync(pkgPath)) {
    return Object.freeze([...registryActive]);
  }
  const config = JSON.parse(readFileSync(pkgPath, 'utf8'));
  const configured = config?.extensions?.['openfsn.ofsl']?.options?.profiles;
  if (Array.isArray(configured) && configured.length > 0) {
    const activeSet = new Set(registryActive);
    return Object.freeze(configured.filter((name) => activeSet.has(name)));
  }
  return Object.freeze([...registryActive]);
}
