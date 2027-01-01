import { isStrictSemVer, satisfiesSemVerRange } from './ofsl-semver.mjs';
import { dependencyKinds, isQualifiedPackageId, isRecord, validateOfslPackageOptions } from './ofsl-package-plan-validation.mjs';
import { resolveNativeLibraries } from './ofsl-package-plan-native.mjs';
import { selectOfslSdkComposition } from './ofsl-package-identity.mjs';
import { resolveOfslDeliveryComponents } from './ofsl-delivery-components.mjs';
import { requiresSharedNetworkRuntime } from '../native/native-artifact-specs.mjs';

const supportNames = { runtime: '@openfsn/ofsl-runtime', 'consumer-kit': '@openfsn/ofsl-consumer-kit' };

function freeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const item of Object.values(value)) freeze(item);
    Object.freeze(value);
  }
  return value;
}

export function stableValue(value) {
  if (Array.isArray(value)) return value.map(stableValue);
  if (isRecord(value)) return Object.fromEntries(Object.keys(value).sort().map((key) => [key, stableValue(value[key])]));
  return value;
}

export function resolveOfslPackagePlan({ config, modulesRegistry, supportPackages = {}, nativeFacts = {}, publicationFacts } = {}) {
  const diagnostics = [];
  const error = (code, path, message) => diagnostics.push({ code, path, message });
  const options = structuredClone(config?.extensions?.['openfsn.ofsl']?.options);
  const suiteVersion = structuredClone(config?.version);
  if (!isRecord(options) || !isRecord(modulesRegistry?.modules) || !isRecord(modulesRegistry?.sdkCompositions)) {
    error('OFSL_PACKAGE_PLAN_INPUT_INVALID', '', '必须注入原 OFSL 配置、modules 和 sdkCompositions 注册表');
    return freeze({ valid: false, diagnostics, packages: {}, nativeLibraries: [], publications: [] });
  }
  if (!isStrictSemVer(config.version)) error('OFSL_PACKAGE_PLAN_INPUT_INVALID', 'version', '套件版本必须是严格 SemVer');
  diagnostics.push(...validateOfslPackageOptions(options));
  const overrides = isRecord(options.packages) ? options.packages : {};
  const packages = {};
  for (const [unit, item] of Object.entries(modulesRegistry.modules)) {
    const id = `unit:${unit}`;
    packages[id] = {
      id, kind: 'unit', unit, units: [unit], name: unit === 'foundation' ? null : `@openfsn/ofsl-${unit}`,
      version: overrides[id]?.version ?? suiteVersion, stage: item.stage === 'staged' ? 'staged' : 'active',
      publish: unit !== 'foundation', dependencies: {},
    };
  }
  for (const [name, item] of Object.entries(modulesRegistry.sdkCompositions)) {
    const id = `composition:${name}`;
    const units = item.contractUnits;
    if (!Array.isArray(units) || units.length === 0 || units.some((unit) => !packages[`unit:${unit}`])
      || new Set(units).size !== units.length) {
      error('OFSL_PACKAGE_PLAN_INPUT_INVALID', id, 'composition 必须引用原注册表中不重复的真实 unit');
      continue;
    }
    const packageName = item.identity?.packageName ?? item.packageName ?? (name === 'ofstd' ? '@openfsn/ofstd' : null);
    if (!packageName) error('OFSL_PACKAGE_PLAN_INPUT_INVALID', id, 'composition 缺少原 owner 的发布身份');
    packages[id] = {
      id, kind: 'composition', units: [...units], name: packageName, version: overrides[id]?.version ?? suiteVersion,
      stage: item.staged || units.some((unit) => packages[`unit:${unit}`].stage === 'staged') ? 'staged' : 'active',
      publish: true, dependencies: {},
    };
    if (units.length === 1) {
      packages[`unit:${units[0]}`].name = packageName;
    } else {
      // 多单元组合独占对外发布包名时，将与其同名的内部成员单元标记为非独立发布，避免发布身份冲突。
      for (const unit of units) {
        if (packages[`unit:${unit}`].name === packageName) {
          packages[`unit:${unit}`].publish = false;
        }
      }
    }
  }
  for (const [key, name] of Object.entries(supportNames)) {
    const id = `support:${key}`;
    const manifest = supportPackages[key];
    if (manifest?.name !== name || !isStrictSemVer(manifest.version)) {
      error('OFSL_SUPPORT_PACKAGE_FACTS_MISSING', id, '必须注入对应原 owner package.json 的名称与严格版本');
      continue;
    }
    packages[id] = { id, kind: 'support', units: [], name, version: overrides[id]?.version ?? manifest.version,
      stage: 'active', publish: true, dependencies: {} };
  }
  if (Object.keys(modulesRegistry.modules).some((unit) => requiresSharedNetworkRuntime(unit))) {
    const id = 'support:network-runtime';
    packages[id] = {
      id,
      kind: 'support',
      units: [],
      name: '@openfsn/ofsl-network-runtime',
      version: overrides[id]?.version ?? suiteVersion,
      stage: 'active',
      publish: true,
      dependencies: {},
    };
  }
  for (const id of Object.keys(overrides)) {
    if (!isQualifiedPackageId(id) || !Object.hasOwn(packages, id)) error('OFSL_PACKAGE_ID_UNKNOWN', `packages.${id}`, '未知或未限定的包标识');
  }

  // single-unit facade 与 unit 是同一发布身份；单边配置须在依赖和 Native 版本展开前继承。
  for (const descriptor of Object.values(packages).filter((item) => item.kind === 'composition' && item.units.length === 1)) {
    const unitId = `unit:${descriptor.units[0]}`;
    const unit = packages[unitId];
    for (const field of ['version', 'dependencies']) {
      const unitValue = overrides[unitId]?.[field];
      const facadeValue = overrides[descriptor.id]?.[field];
      if (unitValue !== undefined && facadeValue === undefined) {
        overrides[descriptor.id] = { ...overrides[descriptor.id], [field]: structuredClone(unitValue) };
      } else if (facadeValue !== undefined && unitValue === undefined) {
        overrides[unitId] = { ...overrides[unitId], [field]: structuredClone(facadeValue) };
      }
    }
    unit.version = overrides[unitId]?.version ?? suiteVersion;
    descriptor.version = overrides[descriptor.id]?.version ?? suiteVersion;
  }

  const resolvedDependencyKinds = new Set([...dependencyKinds, 'header']);
  const edges = Object.fromEntries(Object.keys(packages).map((id) => [id, {}]));
  const addEdge = (from, to, kinds, source) => {
    if (!packages[from] || !packages[to] || !Array.isArray(kinds) || kinds.length === 0
      || kinds.some((kind) => !resolvedDependencyKinds.has(kind))) {
      error('OFSL_PACKAGE_PLAN_INPUT_INVALID', source, '实际依赖事实必须引用真实包和明确 kinds');
      return;
    }
    edges[from][to] ??= new Set();
    for (const kind of kinds) edges[from][to].add(kind);
  };
  for (const unit of Object.keys(modulesRegistry.modules)) {
    addEdge(`unit:${unit}`, 'support:runtime', ['sdk', 'runtime'], 'Generator TS runtime dependency');
    if (requiresSharedNetworkRuntime(unit)) {
      addEdge(`unit:${unit}`, 'support:network-runtime', ['dynamic'], 'Shared Native Network runtime dependency');
    }
    const dependencies = nativeFacts?.units?.[unit]?.dependencies ?? [];
    if (!Array.isArray(dependencies)) error('OFSL_PACKAGE_PLAN_INPUT_INVALID', `nativeFacts.units.${unit}.dependencies`, '实际依赖事实必须是数组');
    else for (const edge of dependencies) {
      addEdge(`unit:${unit}`, edge?.id, edge?.kinds, `nativeFacts.units.${unit}.dependencies`);
    }
  }
  for (const binding of modulesRegistry.familyValueBindings ?? []) {
    if (binding.exposure !== 'sdk_only' || binding.ownerUnit === binding.consumerUnit) continue;
    const owner = selectOfslSdkComposition(modulesRegistry, binding.ownerUnit);
    addEdge(`unit:${binding.consumerUnit}`, owner?.id, ['sdk'], 'registry.familyValueBindings');
    // Native Header-Only 依赖跨单元公开值类型头，必须显式声明到 ownerUnit 包的 header 依赖边以闭合组件安装与 CMake 链路。
    addEdge(`unit:${binding.consumerUnit}`, `unit:${binding.ownerUnit}`, ['header'], 'registry.familyValueBindings');
  }
  for (const [key, manifest] of Object.entries(supportPackages)) {
    if (!supportNames[key]) continue;
    for (const dependencyName of Object.keys(manifest.dependencies ?? {})) {
      const dependency = Object.values(packages).find((item) => item.name === dependencyName);
      if (dependency) addEdge(`support:${key}`, dependency.id, ['runtime'], `supportPackages.${key}.dependencies`);
    }
  }
  for (const descriptor of Object.values(packages).filter((item) => item.kind === 'composition')) {
    const members = new Set(descriptor.units.map((unit) => `unit:${unit}`));
    for (const member of members) for (const [dependency, kinds] of Object.entries(edges[member])) {
      if (dependency !== descriptor.id && !members.has(dependency)) addEdge(descriptor.id, dependency, [...kinds], descriptor.id);
    }
  }
  for (const descriptor of Object.values(packages)) {
    const configuredDependencies = overrides[descriptor.id]?.dependencies;
    const dependencies = isRecord(configuredDependencies) ? configuredDependencies : {};
    for (const [id, edge] of Object.entries(edges[descriptor.id])) {
      descriptor.dependencies[id] = { range: packages[id].version, kinds: [...edge].sort(), version: packages[id].version };
    }
    for (const [id, edge] of Object.entries(dependencies)) {
      const path = `packages.${descriptor.id}.dependencies.${id}`;
      if (!packages[id]) { error('OFSL_PACKAGE_ID_UNKNOWN', path, '未知依赖包'); continue; }
      const actualKinds = edges[descriptor.id][id];
      if (!actualKinds) { error('OFSL_PACKAGE_DEPENDENCY_EDGE_UNKNOWN', path, '原 registry/family/Native owner 没有此依赖边，不能由配置新增'); continue; }
      if (!isRecord(edge) || !Array.isArray(edge.kinds)) continue;
      if (edge.kinds.some((kind) => !actualKinds.has(kind))) error('OFSL_PACKAGE_DEPENDENCY_KIND_UNKNOWN', path, '声明 kind 没有对应的实际依赖事实');
      if (!satisfiesSemVerRange(packages[id].version, edge.range)) error('OFSL_PACKAGE_DEPENDENCY_INCOMPATIBLE', path, '实际独立版本不满足依赖范围');
      // 配置可以约束范围，不能删除 owner 已证实的其他链接种类。
      descriptor.dependencies[id] = { range: edge.range, kinds: [...actualKinds].sort(), version: packages[id].version };
    }
  }

  const delivery = resolveOfslDeliveryComponents({ options, modulesRegistry, packages, error });
  const nativeLibraries = resolveNativeLibraries({ options, modulesRegistry, packages, nativeFacts, error });
  for (const descriptor of Object.values(packages).filter((item) => item.kind === 'composition' && item.units.length === 1)) {
    const unitId = `unit:${descriptor.units[0]}`;
    const unit = packages[unitId];
    if (unit.version !== descriptor.version
      || JSON.stringify(stableValue(unit.dependencies)) !== JSON.stringify(stableValue(descriptor.dependencies))) {
      error('OFSL_PUBLICATION_ALIAS_CONFLICT', descriptor.id, '同一 canonical 发布身份的 unit/facade 版本与有效依赖必须一致');
    }
    descriptor.aliases = [unitId, descriptor.id];
    packages[unitId] = descriptor;
  }
  const publications = [...new Set(Object.values(packages))].filter((item) => item.publish);
  const names = new Set();
  for (const descriptor of publications) {
    if (names.has(descriptor.name)) error('OFSL_PUBLICATION_IDENTITY_CONFLICT', descriptor.id, '不同描述符不能占用相同发布包名');
    names.add(descriptor.name);
  }
  const publication = verifyPublications(publications, publicationFacts, error);
  return freeze({ valid: diagnostics.length === 0, suiteVersion,
    buildDependencies: structuredClone(config.buildDependencies ?? {}), packages, publications, nativeLibraries, delivery, diagnostics,
    verification: { native: nativeLibraries.every((item) => item.verification === 'facts-checked') ? 'facts-checked' : 'unverified',
      publication, abi: 'unverified' } });
}

function verifyPublications(publications, facts, error) {
  let complete = Boolean(facts?.published && facts?.current);
  for (const descriptor of publications) {
    const key = `${descriptor.name}@${descriptor.version}`;
    const published = facts?.published?.[key];
    const current = facts?.current?.[descriptor.id];
    if (!published || !current?.identity || !current.artifactDigest || !published.identity || !published.artifactDigest) complete = false;
    if (!published || !current) continue;
    for (const field of ['identity', 'artifactDigest']) {
      if (published[field] !== undefined && current[field] !== undefined
        && JSON.stringify(stableValue(published[field])) !== JSON.stringify(stableValue(current[field]))) {
        error('OFSL_PUBLICATION_IMMUTABLE_CONFLICT', key, '已发布 name@version 的身份或制品字节不可覆盖');
      }
    }
    if (published.dependencies !== undefined
      && JSON.stringify(stableValue(published.dependencies)) !== JSON.stringify(stableValue(descriptor.dependencies))) {
      error('OFSL_PUBLICATION_IMMUTABLE_CONFLICT', key, '已发布 name@version 的有效依赖不可覆盖');
    }
  }
  return complete ? 'facts-checked' : 'unverified';
}

function assertValid(plan) {
  if (plan?.valid !== true) throw new Error('OFSL 包计划尚未通过全部预检，禁止投影消费');
}

export function getOfslPackage(plan, id) {
  assertValid(plan);
  if (!Object.hasOwn(plan.packages, id)) throw new Error(`未知 OFSL 限定包标识：${id}`);
  return plan.packages[id];
}

export function getOfslNativeLibraryPlan(plan, ids) {
  assertValid(plan);
  if (!Array.isArray(ids)) throw new TypeError('Native 投影必须提供限定包标识数组');
  const units = new Set(ids.flatMap((id) => getOfslPackage(plan, id).units));
  return Object.freeze(plan.nativeLibraries.filter((library) => library.units.some((unit) => units.has(unit))));
}
