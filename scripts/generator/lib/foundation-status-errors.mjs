// Foundation Runtime 状态表聚合：从模块注册表指向的 IDL 机械读取错误，不保留业务 .inc 依赖。
import { readJson } from '../../lib/ofsl-contract-utils.mjs';

// WHY：id 与 network 多单元家族在各独立库内对外仅返回全局 OFSN_ERR_*，不展开至 Foundation 单表；
// 显式白名单避免未来新增其他 family 时静默绕过 errors.json 校验。
const SHARED_FAMILY_GLOBAL_STATUS_FAMILIES = new Set(['id', 'network']);

export function buildFoundationStatusErrors(failures = [], { selectedCandidateModules = [] } = {}) {
  const modules = readJson('ofsl/registry/modules.json').modules ?? {};
  const errorRegistry = readJson('ofsl/registry/errors.json').modules ?? {};
  const candidateModules = new Set(selectedCandidateModules);
  const results = [];
  const seenCodes = new Map();

  for (const moduleName of Object.keys(modules).sort()) {
    const profile = modules[moduleName];
    if (profile?.contractKind === 'foundation'
        || (SHARED_FAMILY_GLOBAL_STATUS_FAMILIES.has(profile?.family) && !candidateModules.has(moduleName))
        || (profile?.stage === 'staged' && !candidateModules.has(moduleName))) continue;

    const base = errorRegistry[moduleName]?.base;
    if (!Number.isInteger(base)) {
      failures.push(`errors.json modules.${moduleName}.base: missing for Foundation status aggregate`);
      continue;
    }
    const idlPath = profile?.idl;
    if (typeof idlPath !== 'string' || idlPath.length === 0) {
      failures.push(`modules.${moduleName}.idl: missing for Foundation status aggregate`);
      continue;
    }
    const idl = readJson(idlPath);
    for (const error of idl.errors?.values ?? []) {
      if (typeof error?.name !== 'string' || !Number.isInteger(error?.value)) {
        failures.push(`${idlPath}.errors.values: invalid entry for Foundation status aggregate`);
        continue;
      }
      const cCode = `-${base + error.value}`;
      const cMacro = `OFSN_${moduleName.toUpperCase()}_ERR_${error.name}`;
      if (seenCodes.has(cCode)) {
        failures.push(`Foundation status aggregate code collision on ${cCode}: ${seenCodes.get(cCode)} vs ${cMacro}`);
        continue;
      }
      seenCodes.set(cCode, cMacro);
      results.push({
        cCode,
        cMacro,
        message: error.name.toLowerCase().replaceAll('_', ' '),
      });
    }
  }

  return results.sort((left, right) => Number(left.cCode) - Number(right.cCode));
}
