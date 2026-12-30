import { loadErrorRegistry, loadModuleIdlFromManifest } from './load-idl.mjs';

// 仅投影已 Verify 的权限声明；selector 只消费本次调用的解码参数。
export function resolveAdapterPermissionRequirements(requires = [], namedArguments = {}) {
  const all = Array.isArray(requires) ? requires : requires?.all;
  if (!Array.isArray(all) || all.some((id) => typeof id !== 'string' || id.length === 0)) {
    throw new Error('adapter requires.all 必须是权限 ID 数组');
  }
  const selected = [...all];
  if (!Array.isArray(requires) && requires.select !== undefined) {
    const selector = requires.select;
    const argument = namedArguments?.[selector?.parameter];
    const matches = Array.isArray(selector?.cases)
      && argument !== null && typeof argument === 'object'
      && Object.hasOwn(argument, selector.field)
      ? selector.cases.filter((entry) => entry.value === argument[selector.field])
      : [];
    if (matches.length !== 1 || !Array.isArray(matches[0].all)
      || matches[0].all.some((id) => typeof id !== 'string' || id.length === 0)) {
      throw new Error('权限 selector 未匹配唯一分支');
    }
    selected.push(...matches[0].all);
  }
  return [...new Set(selected)];
}

/**
 * @typedef {{
 *   module: string,
 *   manifest: Record<string, unknown>,
 *   idlInfo: ReturnType<typeof loadModuleIdlFromManifest>,
 *   errorRegistry: ReturnType<typeof loadErrorRegistry>,
 *   tempDir: string,
 *   deadline?: number,
 *   persistentSequence?: boolean,
 * }} AdapterContext
 */

/**
 * 统一补齐 matrix adapter 的只读契约输入，避免直接调用点各自复制 IDL/registry 加载。
 * @param {{
 *   repoRoot: string,
 *   module: string,
 *   manifest: Record<string, unknown>,
 *   tempDir: string,
 *   idlInfo?: ReturnType<typeof loadModuleIdlFromManifest>,
 *   errorRegistry?: ReturnType<typeof loadErrorRegistry>,
 *   [key: string]: unknown,
 * }} input
 * @returns {AdapterContext & Record<string, unknown>}
 */
export function createAdapterContext(input) {
  const {
    repoRoot,
    module: moduleName,
    manifest,
    tempDir,
    idlInfo: providedIdlInfo,
    errorRegistry: providedErrorRegistry,
    ...extra
  } = input ?? {};
  if (typeof repoRoot !== 'string' || repoRoot.length === 0) {
    throw new Error('adapter context 缺少 repoRoot');
  }
  if (typeof moduleName !== 'string' || moduleName.length === 0) {
    throw new Error('adapter context 缺少 module');
  }
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
    throw new Error(`adapter context 缺少 manifest: ${moduleName}`);
  }
  if (typeof tempDir !== 'string' || tempDir.length === 0) {
    throw new Error(`adapter context 缺少 tempDir: ${moduleName}`);
  }

  const idlInfo = providedIdlInfo ?? loadModuleIdlFromManifest(repoRoot, manifest);
  if (idlInfo?.moduleName !== moduleName) {
    throw new Error(`adapter context module 与 IDL module 不一致: ${moduleName}/${idlInfo?.moduleName ?? '<missing>'}`);
  }
  const errorRegistry = providedErrorRegistry ?? loadErrorRegistry(repoRoot);
  return {
    ...extra,
    module: moduleName,
    manifest,
    idlInfo,
    errorRegistry,
    tempDir,
  };
}
