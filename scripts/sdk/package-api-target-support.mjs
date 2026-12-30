// package-api catalog 6 维目标支持度透传与四条件 exports 目标收集辅助模块。
import { TARGET_SUPPORT_PLATFORMS } from '@openfsn/package-config/api';

/**
 * 规范化 targetSupport 对象，保留 package-api.v1.schema.json 允许的 6 维平台字段与对应 <dim>Reason。
 *
 * @param {unknown} raw
 * @returns {Record<string, string> | undefined}
 */
export function normalizeTargetSupport(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  if (typeof raw.web !== 'string' || raw.web.length === 0) return undefined;
  const normalized = { web: raw.web };
  for (const platform of TARGET_SUPPORT_PLATFORMS) {
    if (platform !== 'web' && typeof raw[platform] === 'string' && raw[platform].length > 0) {
      normalized[platform] = raw[platform];
    }
    const reasonKey = `${platform}Reason`;
    if (typeof raw[reasonKey] === 'string' && raw[reasonKey].trim().length > 0) {
      normalized[reasonKey] = raw[reasonKey];
    }
  }
  return normalized;
}

function sameTargetSupport(left, right) {
  if (!left || !right) return false;
  for (const platform of TARGET_SUPPORT_PLATFORMS) {
    if ((left[platform] ?? undefined) !== (right[platform] ?? undefined)) return false;
    const reasonKey = `${platform}Reason`;
    if ((left[reasonKey] ?? undefined) !== (right[reasonKey] ?? undefined)) return false;
  }
  return true;
}

/**
 * 从 emit context 对应的 IDL 读取服务级 targetSupport。
 *
 * @param {object} context
 * @returns {Record<string, string> | undefined}
 */
export function resolveServiceTargetSupport(context) {
  const services = context?.idl?.services;
  if (!services || typeof services !== 'object') return undefined;
  const service = (context.serviceName && services[context.serviceName])
    ?? Object.values(services)[0]
    ?? null;
  return normalizeTargetSupport(service?.attributes?.targetSupport);
}

/**
 * 从 emit context 对应的 IDL 读取方法级 targetSupport（方法级覆盖服务级）。
 *
 * @param {object} context
 * @param {object} fn
 * @returns {Record<string, string> | undefined}
 */
export function resolveMethodTargetSupport(context, fn) {
  const services = context?.idl?.services;
  if (!services || typeof services !== 'object') {
    return normalizeTargetSupport(fn?.targetSupport);
  }
  const service = (context.serviceName && services[context.serviceName])
    ?? Object.values(services)[0]
    ?? null;
  const idlFn = fn?.name ? service?.functions?.[fn.name] : null;
  return normalizeTargetSupport(
    idlFn?.attributes?.targetSupport
    ?? fn?.targetSupport
    ?? service?.attributes?.targetSupport,
  );
}

/**
 * 为 owner 类型符号解析 targetSupport：
 * 若 owner 下所有公开方法拥有一致的 targetSupport 则继承该值，否则回退服务级 targetSupport。
 *
 * @param {object} context
 * @param {object} owner
 * @returns {Record<string, string> | undefined}
 */
export function resolveOwnerTargetSupport(context, owner) {
  const methods = owner?.functions ?? [];
  if (methods.length > 0) {
    const resolved = methods.map((fn) => resolveMethodTargetSupport(context, fn));
    const first = resolved[0];
    if (first && resolved.every((item) => sameTargetSupport(item, first))) {
      return { ...first };
    }
  }
  return resolveServiceTargetSupport(context);
}

/**
 * 递归收集 package.json exports 中的全部相对导出目标，兼容四条件对象
 * （ofsl-web、browser、openfsn-src、default 含嵌套 { types, default }）与普通字符串/数组。
 *
 * @param {unknown} value
 * @param {string[]} [targets]
 * @returns {string[]}
 */
export function collectExportTargets(value, targets = []) {
  if (typeof value === 'string') {
    if (value.length > 0 && !targets.includes(value)) targets.push(value);
  } else if (Array.isArray(value)) {
    for (const item of value) collectExportTargets(item, targets);
  } else if (value && typeof value === 'object') {
    for (const item of Object.values(value)) collectExportTargets(item, targets);
  }
  return targets;
}

/**
 * 校验 package.json files 与 exports（兼容四条件嵌套对象）是否覆盖 catalog 与全部 TS/JS binding 入口。
 */
export function validatePackageFiles(packageMetadata, apiPath, bindings) {
  if (!packageMetadata || !Array.isArray(packageMetadata.files)) {
    throw new TypeError('package.json 必须显式声明 files 并包含 API catalog 与 binding 文件');
  }
  for (const path of [apiPath, ...bindings.flatMap((binding) => [binding.entry, binding.declaration].filter(Boolean))]) {
    if (!isCoveredByPackageFiles(packageMetadata.files, path)) {
      throw new TypeError(`package.json files 未包含包内 API 路径：${path}`);
    }
  }
  const targets = collectExportTargets(packageMetadata.exports);
  for (const binding of bindings) {
    if (!['typescript', 'javascript'].includes(binding.language)) continue;
    if (!targets.some((target) => exportTargetMatches(target, binding.entry))) {
      throw new TypeError(`binding.entry 未出现在 package.json exports：${binding.id}`);
    }
  }
}

export function exportTargetMatches(target, entry) {
  const normalizedTarget = target.startsWith('./') ? target.slice(2) : target;
  if (!normalizedTarget.includes('*')) return normalizedTarget === entry;
  const expression = new RegExp(`^${normalizedTarget.split('*').map(escapeRegExp).join('[^/]+')}$`, 'u');
  return expression.test(entry);
}

export function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}

function isCoveredByPackageFiles(files, target) {
  return files.some((file) => {
    if (typeof file !== 'string' || file.length === 0) return false;
    const normalized = file.replaceAll('\\', '/').replace(/^\.\//u, '');
    if (normalized === target || normalized.endsWith('/') && target.startsWith(normalized)) return true;
    if (!normalized.includes('*')) return target.startsWith(`${normalized}/`);
    return new RegExp(`^${normalized.split('*').map(escapeRegExp).join('[^/]*')}(?:/|$)`, 'u').test(target);
  });
}
