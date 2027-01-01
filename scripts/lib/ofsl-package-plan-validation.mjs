import { isStrictSemVer, isSupportedSemVerRange } from './ofsl-semver.mjs';
import { validateOfslDeliveryOptions } from './ofsl-delivery-components.mjs';

export const dependencyKinds = new Set(['sdk', 'runtime', 'static', 'dynamic', 'build', 'header']);
export const linkages = new Set(['shared', 'static', 'both']);
export const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
export const isQualifiedPackageId = (value) => typeof value === 'string'
  && /^(?:unit|composition):[a-z][a-z0-9_]*$|^support:(?:runtime|consumer-kit|network-runtime)$/u.test(value);
export const isLibraryId = (value) => typeof value === 'string'
  && /^[A-Za-z][A-Za-z0-9_-]*$/u.test(value)
  && !/^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/iu.test(value);

export function validateOfslPackageOptions(options) {
  const diagnostics = [];
  const error = (path, message) => diagnostics.push({ code: 'OFSL_PACKAGE_EXTENSION_INVALID', path, message });
  const keys = (value, allowed, path) => {
    for (const key of Object.keys(value)) {
      if (!allowed.includes(key)) error(`${path}.${key}`, '包含不支持的配置项');
    }
  };
  const qualified = (value, path) => {
    if (!isQualifiedPackageId(value)) error(path, '包标识必须为限定的 unit、composition 或已知 support 标识');
  };
  if (options.packages !== undefined) {
    if (!isRecord(options.packages)) error('options.packages', 'packages 必须是对象');
    else for (const [id, item] of Object.entries(options.packages)) {
      const path = `options.packages.${id}`;
      qualified(id, path);
      if (!isRecord(item)) { error(path, '包配置必须是对象'); continue; }
      keys(item, ['version', 'dependencies'], path);
      if (item.version !== undefined && !isStrictSemVer(item.version)) error(`${path}.version`, 'version 必须是严格 SemVer');
      if (item.dependencies === undefined) continue;
      if (!isRecord(item.dependencies)) { error(`${path}.dependencies`, 'dependencies 必须是对象'); continue; }
      for (const [dependencyId, edge] of Object.entries(item.dependencies)) {
        const edgePath = `${path}.dependencies.${dependencyId}`;
        qualified(dependencyId, edgePath);
        if (!isRecord(edge)) { error(edgePath, '依赖必须包含 range 和 kinds'); continue; }
        keys(edge, ['range', 'kinds'], edgePath);
        if (!isSupportedSemVerRange(edge.range)) error(`${edgePath}.range`, 'range 仅支持严格 SemVer 的精确、^ 或 ~ 范围');
        if (!Array.isArray(edge.kinds) || edge.kinds.length === 0
          || edge.kinds.some((kind) => !dependencyKinds.has(kind))
          || new Set(edge.kinds).size !== edge.kinds.length) error(`${edgePath}.kinds`, 'kinds 必须非空、唯一且属于 sdk/runtime/static/dynamic/build/header');
      }
    }
  }
  if (options.native !== undefined) {
    const path = 'options.native';
    const native = options.native;
    if (!isRecord(native)) error(path, 'native 必须是对象');
    else {
      keys(native, ['defaultLinkage', 'libraryGroups'], path);
      if (native.defaultLinkage !== undefined && !linkages.has(native.defaultLinkage)) error(`${path}.defaultLinkage`, 'defaultLinkage 必须为 shared/static/both');
      if (native.libraryGroups !== undefined && !Array.isArray(native.libraryGroups)) error(`${path}.libraryGroups`, 'libraryGroups 必须是数组');
      else for (const [index, group] of (native.libraryGroups ?? []).entries()) {
        const groupPath = `${path}.libraryGroups[${index}]`;
        if (!isRecord(group)) { error(groupPath, '库组必须是对象'); continue; }
        keys(group, ['id', 'packages', 'linkage'], groupPath);
        if (!isLibraryId(group.id)) error(`${groupPath}.id`, '库组 id 必须是安全的 Native 标识');
        if (group.linkage !== undefined && !linkages.has(group.linkage)) error(`${groupPath}.linkage`, 'linkage 必须为 shared/static/both');
        if (!Array.isArray(group.packages) || group.packages.length === 0) error(`${groupPath}.packages`, '库组 packages 必须是非空数组');
        else for (const id of group.packages) qualified(id, `${groupPath}.packages`);
      }
    }
  }
  return [...diagnostics, ...validateOfslDeliveryOptions(options.delivery)];
}
