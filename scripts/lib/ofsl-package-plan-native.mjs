import { isLibraryId, isRecord, linkages } from './ofsl-package-plan-validation.mjs';

const environmentKeys = ['runtime', 'platform', 'arch', 'compiler', 'crt', 'configuration'];
const windowsPlatforms = new Set(['windows', 'win32']);
const posixPlatforms = new Set(['linux', 'darwin', 'macos', 'android', 'ios', 'freebsd', 'openbsd', 'netbsd', 'aix', 'sunos']);

function completeFacts(facts) {
  return isRecord(facts)
    && environmentKeys.every((key) => typeof facts[key] === 'string' && facts[key].length > 0)
    && linkages.has(facts.linkage)
    && Array.isArray(facts.exports) && facts.exports.length > 0
    && facts.exports.every((item) => isRecord(item) && typeof item.symbol === 'string' && item.symbol.length > 0 && typeof item.owner === 'string' && item.owner.length > 0)
    && Array.isArray(facts.sourceOwners) && facts.sourceOwners.length > 0
    && Array.isArray(facts.sharedCore)
    && [...facts.sourceOwners, ...facts.sharedCore].every((item) => isRecord(item) && typeof item.source === 'string' && item.source.length > 0
      && typeof item.owner === 'string' && item.owner.length > 0);
}

export function resolveNativeLibraries({ options, modulesRegistry, packages, nativeFacts, error }) {
  const native = isRecord(options.native) ? options.native : {};
  const defaultLinkage = linkages.has(native.defaultLinkage) ? native.defaultLinkage : 'shared';
  const declarations = Array.isArray(native.libraryGroups) ? native.libraryGroups : [];
  const assigned = new Map();
  const groupIds = new Set();
  const libraries = [];
  const append = (id, units, linkage, explicit) => {
    const stages = new Set(units.map((unit) => packages[`unit:${unit}`].stage));
    if (stages.size > 1) error('OFSL_NATIVE_STAGE_CONFLICT', `native.libraryGroups.${id}`, 'active 与 staged unit 不得隐式合并为同一库');
    const unit = explicit ? undefined : modulesRegistry.modules[units[0]];
    const sharedTarget = explicit ? `ofsl_${id}` : `ofsl_${id}_shared`;
    const staticTarget = unit?.identity?.staticTarget ?? `ofsl_${id}_static`;
    libraries.push({ id, units, linkage, stage: stages.has('staged') ? 'staged' : 'active',
      targets: { ...(linkage !== 'static' ? { shared: sharedTarget } : {}), ...(linkage !== 'shared' ? { static: staticTarget } : {}) },
      consumerTargets: linkage === 'static' ? [] : [...new Set(units.flatMap((name) => [
        `ofsl_${name}_shared`, modulesRegistry.modules[name].identity?.sharedTarget,
      ])
        .filter((name) => typeof name === 'string' && name !== sharedTarget))],
      staticConsumerTargets: linkage === 'shared' ? [] : [...new Set(units.map((name) => `ofsl_${name}_static`)
        .filter((name) => name !== staticTarget))],
      memberVersions: Object.fromEntries(units.map((name) => [name, packages[`unit:${name}`].version])),
      verification: 'unverified', sourceOwners: [], sharedCore: [], exports: [], dependencies: [] });
  };
  for (const group of declarations) {
    if (!isRecord(group) || !isLibraryId(group.id) || !Array.isArray(group.packages) || group.packages.length === 0) continue;
    const groupKey = group.id.toLowerCase();
    if (groupIds.has(groupKey)) error('OFSL_NATIVE_TARGET_CONFLICT', `native.libraryGroups.${group.id}`, '库组 ID 在 Windows 大小写规则下不得重复');
    groupIds.add(groupKey);
    const units = [];
    for (const id of group.packages) {
      if (!Object.hasOwn(packages, id)) { error('OFSL_PACKAGE_ID_UNKNOWN', `native.libraryGroups.${group.id}`, `未知包：${id}`); continue; }
      const descriptor = packages[id];
      if (descriptor.kind === 'support') { error('OFSL_NATIVE_SUPPORT_PACKAGE', `native.libraryGroups.${group.id}`, '支持包没有 Native 能力，不得制造空库'); continue; }
      for (const unit of descriptor.units) {
        if (assigned.has(unit)) error('OFSL_NATIVE_UNIT_DUPLICATE', `native.libraryGroups.${group.id}`, `${unit} 已在 ${assigned.get(unit)} 声明，不得静默去重`);
        assigned.set(unit, group.id);
        units.push(unit);
      }
    }
    if (units.length > 0) append(group.id, units, linkages.has(group.linkage) ? group.linkage : defaultLinkage, true);
  }
  for (const unit of Object.keys(modulesRegistry.modules)) {
    if (!assigned.has(unit)) append(unit, [unit], defaultLinkage, false);
  }
  const names = new Map();
  const reservedTargets = nativeFacts?.reservedTargets ?? [];
  if (!Array.isArray(reservedTargets)) {
    error('OFSL_PACKAGE_PLAN_INPUT_INVALID', 'nativeFacts.reservedTargets', '原 CMake 保留 target 事实必须为数组');
  } else for (const record of reservedTargets) {
    if (!isRecord(record) || typeof record.target !== 'string' || record.target.length === 0
      || typeof record.owner !== 'string' || record.owner.length === 0) {
      error('OFSL_PACKAGE_PLAN_INPUT_INVALID', 'nativeFacts.reservedTargets', '保留 target 必须有明确名称与 owner');
      continue;
    }
    const key = record.target.toLowerCase();
    if (names.has(key) && names.get(key) !== record.owner) {
      error('OFSL_NATIVE_TARGET_CONFLICT', record.target, '原 CMake target 有不同 owner');
    }
    names.set(key, record.owner);
  }
  const libraryIds = new Set();
  for (const library of libraries) {
    const libraryKey = library.id.toLowerCase();
    if (libraryIds.has(libraryKey)) error('OFSL_NATIVE_TARGET_CONFLICT', library.id, '显式库组与默认库 ID 不得重名');
    libraryIds.add(libraryKey);
    for (const target of [...Object.values(library.targets), ...library.consumerTargets, ...library.staticConsumerTargets]) {
      const key = target.toLowerCase();
      if (!isLibraryId(target)) error('OFSL_NATIVE_TARGET_INVALID', library.id, 'Native target/path 不是安全标识');
      if (names.has(key)) error('OFSL_NATIVE_TARGET_CONFLICT', library.id, `${target} 与 ${names.get(key)} 产生 Windows 大小写 target/path 冲突`);
      names.set(key, library.id);
    }
    verifyLibrary(library, nativeFacts?.units ?? {}, packages, error);
  }
  return libraries;
}

function verifyLibrary(library, unitsFacts, packages, error) {
  library.dependencies = collectDependencies(library.units, packages);
  const facts = library.units.map((unit) => unitsFacts[unit]);
  const merging = library.units.length > 1;
  if (facts.some((fact) => isRecord(fact) && !windowsPlatforms.has(fact.platform) && !posixPlatforms.has(fact.platform))) {
    error('OFSL_NATIVE_FACTS_INCOMPLETE', `native.libraryGroups.${library.id}.platform`, '实际源路径去重必须有已知 Windows 或 POSIX 平台事实');
    return;
  }
  if (!facts.every(completeFacts)) {
    if (merging) error('OFSL_NATIVE_FACTS_INCOMPLETE', `native.libraryGroups.${library.id}`, '合库必须有各 unit 的 exports/sourceOwners/sharedCore/runtime/platform/arch/compiler/CRT/configuration/linkage 事实');
    return;
  }
  const environment = facts[0];
  for (const fact of facts) {
    for (const key of environmentKeys) if (fact[key] !== environment[key]) {
      error('OFSL_NATIVE_FACT_CONFLICT', `native.libraryGroups.${library.id}.${key}`, '同库成员实际构建环境不兼容');
    }
    if (fact.linkage !== 'both' && fact.linkage !== library.linkage) {
      error('OFSL_NATIVE_FACT_CONFLICT', `native.libraryGroups.${library.id}.linkage`, '实际 owner 不支持请求的 linkage');
    }
  }
  const sourceOwners = new Map();
  const symbols = new Map();
  for (const fact of facts) {
    for (const [field, records] of [['sourceOwners', fact.sourceOwners], ['sharedCore', fact.sharedCore]]) {
      for (const record of records) {
        const source = record.source.replaceAll('\\', '/');
        const key = windowsPlatforms.has(environment.platform) ? source.toLowerCase() : source;
        const previous = sourceOwners.get(key);
        if (previous && previous.owner !== record.owner) error('OFSL_NATIVE_SOURCE_OWNER_CONFLICT', library.id, `同一编译源具有不同 owner：${record.source}`);
        if (!previous) {
          sourceOwners.set(key, record);
          library[field].push(structuredClone(record));
        }
      }
    }
    for (const symbol of fact.exports) {
      const previous = symbols.get(symbol.symbol);
      if (previous && previous.owner !== symbol.owner) error('OFSL_NATIVE_EXPORT_CONFLICT', library.id, `不同 owner 提供相同强符号：${symbol.symbol}`);
      if (!previous) { symbols.set(symbol.symbol, symbol); library.exports.push(structuredClone(symbol)); }
    }
  }
  library.environment = Object.fromEntries(environmentKeys.map((key) => [key, environment[key]]));
  library.verification = 'facts-checked';
}

function collectDependencies(units, packages) {
  const dependencies = new Map();
  for (const unit of units) {
    for (const [id, edge] of Object.entries(packages[`unit:${unit}`].dependencies)) {
      if (id.startsWith('unit:') && units.includes(id.slice('unit:'.length))) continue;
      for (const kind of edge.kinds.filter((value) => value === 'static' || value === 'dynamic' || value === 'build')) {
        const key = `${id}:${kind}`;
        if (!dependencies.has(key)) dependencies.set(key, { id, kind, version: edge.version, consumers: [] });
        dependencies.get(key).consumers.push(unit);
      }
    }
  }
  return [...dependencies.values()];
}
