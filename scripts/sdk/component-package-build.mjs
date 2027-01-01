// 独立 Web / Native 组件的构建与暂存组装；正式槽由调用方发布。
import { existsSync, lstatSync, mkdirSync, readdirSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { assertOwnedPath } from '../fs/assert-owned-path.mjs';
import { listActiveModuleNames, listUnitsByBinaryUnit, loadModulesRegistry, resolveModuleBinaryUnit, resolveModuleSdkDependencyUnits } from '../generator/load-sdk-targets.mjs';
import { resolveCurrentBuildBinding } from '../cmake/current-build-cache.mjs';
import { assertOfslBuildPlatformSelection, currentOfslNativePlatform } from '../lib/ofslBuildPlatforms.mjs';
import { createOfslOutputLayoutEnvironment } from '../lib/ofsl-output-layout.mjs';
import { getOfslNativeLibraryPlan } from '../lib/ofsl-package-plan.mjs';
import { findOfslPackage, loadOfslPackagePlan } from '../lib/ofsl-package-plan-loader.mjs';
import { requiresSharedNetworkRuntime, resolveNativeArtifactTarget } from '../native/native-artifact-specs.mjs';
import { loadNativeLibraryPlan, resolveNativeGeneratedInputModules } from '../native/native-library-plan.mjs';
import { runReleaseProcess } from '../release/lib/release-utils.mjs';
import { moduleListIncludesFilesystemOpfs, npmArtifactFileName } from './sdk-packages.mjs';
import { projectWebComponent, projectWebSupport } from './component-package-web.mjs';
import { projectNativeComponent, projectNativeSupport } from './component-package-native.mjs';
import {
  attachBrowserOpfsWasmVariant, componentFiles, copyComponentFile, createNativeArchive, identityOf,
  slash, slotPath, verifyNativeArchive, verifyNpmArchive, writeCompressionThirdPartyNotices,
  writeJson, writeRegexpThirdPartyNotices,
} from './component-package-utils.mjs';

const ADMITTED_MULTI_UNIT_COMPOSITIONS = new Map([
  ['network', { family: 'network' }],
  ['network_http', { family: 'network' }],
  ['network_quic', { family: 'network' }],
  ['network_server', { family: 'network' }],
  ['network_websocket', { family: 'network' }],
  ['crypto', { family: 'crypto' }],
  ['filesystem', { family: 'filesystem' }],
  ['format', { family: 'format' }],
  ['hardware', { family: 'platform' }],
  ['app_shell', { family: 'platform' }],
  ['secret_store', { family: 'platform' }],
]);
const ADMITTED_COMPACT_COMPOSITIONS = new Set(['crypto', 'filesystem', 'format', 'hardware', 'app_shell', 'secret_store']);

export function resolveAdmittedComponentCompositions({ registry, outputTarget, nativeTarget, packagePlan } = {}) {
  const compositions = registry?.sdkCompositions ?? {};
  const admitted = new Set();
  if (Array.isArray(compositions.ofstd?.contractUnits) && compositions.ofstd.contractUnits.length > 0) {
    admitted.add('ofstd');
  }

  const isRegisteredTarget = outputTarget === 'web'
    || (typeof outputTarget === 'string' && outputTarget === nativeTarget?.outputTarget);
  if (!isRegisteredTarget) return admitted;
  for (const [name, rule] of ADMITTED_MULTI_UNIT_COMPOSITIONS) {
    const composition = compositions[name];
    if (composition?.family === rule.family && composition?.identity?.family === rule.family
        && Array.isArray(composition.contractUnits) && composition.contractUnits.length > 0) {
      admitted.add(name);
    }
  }

  // 单单元组合若只为已准入 unit 包提供同一发布身份的别名，可复用该包而不增加交付身份。
  const activeFailures = [];
  const activeUnits = new Set(listActiveModuleNames(activeFailures, { registry }));
  const activeProfiles = new Set(Array.isArray(registry.activeProfiles) ? registry.activeProfiles : []);
  const plannedPackages = packagePlan?.packages;
  if (activeFailures.length === 0 && plannedPackages && typeof plannedPackages === 'object') {
    for (const [name, composition] of Object.entries(compositions)) {
      const units = composition?.contractUnits;
      if (!Array.isArray(units) || units.length !== 1) continue;
      const [unit] = units;
      const unitFamily = registry.modules?.[unit]?.family;
      const compositionPackageId = `composition:${name}`;
      const unitPackageId = `unit:${unit}`;
      if (!activeProfiles.has(name) || !activeUnits.has(unit)
          || !composition.family || composition.identity?.kind !== 'sdk_composition'
          || composition.identity?.name !== name || composition.identity?.family !== composition.family
          || (unitFamily && composition.family !== unitFamily)
          || !Object.hasOwn(plannedPackages, compositionPackageId) || !Object.hasOwn(plannedPackages, unitPackageId)) continue;

      const compositionPackage = findOfslPackage(packagePlan, compositionPackageId);
      const unitPackage = findOfslPackage(packagePlan, unitPackageId);
      const packageName = composition.identity?.packageName ?? composition.packageName;
      if (compositionPackage !== unitPackage || compositionPackage.stage !== 'active'
          || compositionPackage.units.length !== 1 || compositionPackage.units[0] !== unit
          || compositionPackage.name !== packageName) continue;
      admitted.add(name);
    }
  }
  return admitted;
}

export function validateComponentSelection({
  layout,
  moduleNames,
  compositionName = null,
  registry = null,
  packagePlan = null,
  activeUnits = null,
  admittedCompositions = null,
  reuseValidatedBuild = false,
  skipTrackBuild = false,
  databaseNativeValidation = false,
  databaseWebValidation = false,
} = {}) {
  const { sourceRoot, outputTarget } = layout.paths;
  if (!Array.isArray(moduleNames) || !moduleNames.length || new Set(moduleNames).size !== moduleNames.length) {
    throw new Error('组件交付必须提供非空、不重复的模块集合');
  }
  const isWeb = outputTarget === 'web';
  const nativeTarget = resolveNativeArtifactTarget();
  if (!isWeb && outputTarget !== nativeTarget.outputTarget) throw new Error(`Native 组件只能构建当前宿主：${outputTarget}`);
  assertOfslBuildPlatformSelection(layout, { requiredTargets: [isWeb ? 'web' : currentOfslNativePlatform()] });
  const loadedRegistry = registry ?? loadModulesRegistry({ rootDir: sourceRoot });
  if (databaseWebValidation) {
    if (databaseNativeValidation || !isWeb || compositionName || reuseValidatedBuild || skipTrackBuild
        || layout.paths.mode !== 'development' || layout.paths.candidateId != null
        || moduleNames.length !== 1 || moduleNames[0] !== 'database'
        || loadedRegistry.modules.database?.stage !== 'staged') {
      throw new Error('Database Web validation 只接受新构建的 staged database 单组件 development Web 目标');
    }
    assertOwnedPath({ baseRoot: resolve(sourceRoot, 'temp'), target: layout.paths.outputBaseRoot,
      label: 'Database Web validation output root' });
  } else if (databaseNativeValidation) {
    if (isWeb || compositionName || reuseValidatedBuild || skipTrackBuild
        || layout.paths.mode !== 'release' || !layout.paths.candidateId
        || moduleNames.length !== 1 || moduleNames[0] !== 'database'
        || loadedRegistry.modules.database?.stage !== 'staged') {
      throw new Error('SQLite Native 验证只接受新构建的 staged database 单组件候选');
    }
  } else {
    let active = activeUnits;
    if (!active) {
      const failures = [];
      active = new Set(listActiveModuleNames(failures, registry ? { registry: loadedRegistry } : { rootDir: sourceRoot }));
      if (failures.length) {
        throw new Error(`组件交付只接受当前 active 单元：${failures.join('；')}`);
      }
    }
    if (moduleNames.some((unit) => !active.has(unit))) {
      throw new Error(`组件交付只接受当前 active 单元：${moduleNames.filter((unit) => !active.has(unit)).join(',')}`);
    }
  }
  const loadedPlan = packagePlan ?? loadOfslPackagePlan({ rootDir: sourceRoot, config: layout.config, modulesRegistry: loadedRegistry });
  const admitted = admittedCompositions ?? resolveAdmittedComponentCompositions({
    registry: loadedRegistry, outputTarget, nativeTarget, packagePlan: loadedPlan,
  });
  if (compositionName && !admitted.has(compositionName)) throw new Error(`组件组合尚未准入：${compositionName}`);
  if (compositionName) {
    const expectedUnits = loadedRegistry.sdkCompositions[compositionName].contractUnits;
    if (moduleNames.length !== expectedUnits.length || expectedUnits.some((unit) => !moduleNames.includes(unit))) {
      throw new Error(`${compositionName} 组件必须包含完整且精确的注册表单元集合`);
    }
  }
  return { isWeb, nativeTarget, registry: loadedRegistry, packagePlan: loadedPlan };
}

export async function buildComponentPackages({ layout, moduleNames, compositionName = null, stagingRoot,
  packOne, reuseValidatedBuild = false, skipTrackBuild = false, packagedSignatures = null,
  registry: suppliedRegistry = null, packagePlan: suppliedPackagePlan = null, activeUnits = null,
  admittedCompositions = null, runCommand = runNodeCommand, nativeLibraryPlanFactory = loadNativeLibraryPlan,
  databaseNativeValidation = false, databaseWebValidation = false } = {}) {
  if (!layout?.paths?.modules || !layout.paths.packages || !layout.config?.directories?.modules) {
    throw new Error('组件交付需要当前配置的输出布局');
  }
  if (typeof packOne !== 'function' || typeof runCommand !== 'function' || typeof reuseValidatedBuild !== 'boolean'
      || typeof skipTrackBuild !== 'boolean' || (packagedSignatures !== null && !(packagedSignatures instanceof Map))
      || typeof databaseNativeValidation !== 'boolean' || typeof databaseWebValidation !== 'boolean') {
    throw new TypeError('组件交付缺少 packOne、构建入口或有效复用标志');
  }
  const { sourceRoot, runRoot, outputTarget } = layout.paths;
  const root = resolve(stagingRoot);
  assertOwnedPath({ baseRoot: resolve(sourceRoot, 'temp'), target: root, label: '组件交付独占暂存' });
  const stat = lstatSync(root);
  if (!stat.isDirectory() || stat.isSymbolicLink() || readdirSync(root).length) throw new Error('组件交付暂存必须是空的普通目录');
  const { isWeb, nativeTarget, registry, packagePlan } = validateComponentSelection({
    layout, moduleNames, compositionName, registry: suppliedRegistry, packagePlan: suppliedPackagePlan,
    activeUnits, admittedCompositions, reuseValidatedBuild, skipTrackBuild, databaseNativeValidation, databaseWebValidation,
  });
  const ofstdUnits = registry.sdkCompositions.ofstd.contractUnits;
  const networkUnits = registry.sdkCompositions.network?.contractUnits ?? [];
  const completeOfstd = ofstdUnits.every((unit) => moduleNames.includes(unit));
  const completeNetwork = networkUnits.length > 0 && networkUnits.every((unit) => moduleNames.includes(unit));
  const extraNativeHeaderUnits = isWeb ? [] : collectNativeHeaderDependencyUnits({ moduleNames, packagePlan });

  const plannedEntries = [];
  if (ADMITTED_COMPACT_COMPOSITIONS.has(compositionName)) {
    plannedEntries.push([findOfslPackage(packagePlan, `composition:${compositionName}`), [...moduleNames], compositionName, false]);
  } else {
    for (const unit of moduleNames) {
      if (unit === 'foundation') {
        plannedEntries.push([findOfslPackage(packagePlan, 'composition:ofstd'), completeOfstd ? [...ofstdUnits] : ['foundation'],
          completeOfstd ? 'ofstd' : 'foundation', false]);
      } else plannedEntries.push([findOfslPackage(packagePlan, `unit:${unit}`), [unit], unit, false]);
    }
  }
  if (isWeb && completeNetwork) {
    // Web 侧 network 族单单元包的 SDK/类型表面依赖 @openfsn/ofsl-network，须一并交付组合包保证固定槽依赖闭合。
    plannedEntries.push([findOfslPackage(packagePlan, 'composition:network'), [...networkUnits], 'network', false]);
  }
  if (isWeb) for (const id of ['support:runtime', 'support:consumer-kit']) {
    plannedEntries.push([findOfslPackage(packagePlan, id), [], id.slice(8), true]);
  }
  if (!isWeb) {
    // 自动补全 Native Header-Only 依赖的跨单元头文件包（如 7 个网络包依赖的 unit:network_capability），确保单 profile 打包自洽。
    for (const depUnit of extraNativeHeaderUnits) {
      plannedEntries.push([findOfslPackage(packagePlan, `unit:${depUnit}`), [depUnit], depUnit, false]);
    }
  }
  if (!isWeb && moduleNames.some((unit) => requiresSharedNetworkRuntime(unit))) {
    plannedEntries.push([findOfslPackage(packagePlan, 'support:network-runtime'), [], 'network-runtime', true]);
  }

  const builtSignatures = new Map();
  const normalizeSignature = (units, profile, support) => ({
    profile,
    units: [...new Set(units)].sort(),
    support: Boolean(support),
  });
  const signaturesEqual = (left, right) => left.profile === right.profile
    && left.support === right.support
    && left.units.length === right.units.length
    && left.units.every((unit, index) => unit === right.units[index]);
  const assertSignatureMatches = (identity, existing, signature) => {
    if (!signaturesEqual(existing, signature)) {
      throw new Error(`同槽组件身份冲突：${identity.name}（已有 profile=${existing.profile} units=[${existing.units.join(',')}]；当前 profile=${signature.profile} units=[${signature.units.join(',')}]）`);
    }
  };
  const checkSignatureSkip = (identity, units, profile, support) => {
    const signature = normalizeSignature(units, profile, support);
    const existing = builtSignatures.get(identity.name) ?? packagedSignatures?.get(identity.name);
    if (existing) {
      assertSignatureMatches(identity, existing, signature);
      return { skip: true, signature };
    }
    return { skip: false, signature };
  };
  const plannedSignatures = new Map();
  for (const [identity, units, profile, support] of plannedEntries) {
    const { signature } = checkSignatureSkip(identity, units, profile, support);
    const localExisting = plannedSignatures.get(identity.name);
    if (localExisting) assertSignatureMatches(identity, localExisting, signature);
    plannedSignatures.set(identity.name, signature);
  }

  const modulesPath = slash(relative(runRoot, layout.paths.modules));
  const archivesPath = slash(relative(runRoot, layout.paths.packages));
  const modulesRoot = slotPath(root, modulesPath);
  const archivesRoot = slotPath(root, archivesPath);
  mkdirSync(modulesRoot, { recursive: true });
  mkdirSync(archivesRoot, { recursive: true });
  const deferredStaticBuild = createDeferredNativeStaticBuilder({
    layout, moduleNames, extraNativeHeaderUnits, packagePlan, reuseValidatedBuild, skipTrackBuild,
    isWeb, runCommand, databaseNativeValidation,
  });
  if (!reuseValidatedBuild && !skipTrackBuild) {
    buildTrack({ layout, moduleNames, extraNativeHeaderUnits, registry, packagePlan, isWeb, runCommand,
      compositionName, databaseNativeValidation, databaseWebValidation, nativeLibraryPlanFactory,
      skipStaticLibraries: deferredStaticBuild.hasMultipleStaticLibraries });
  }
  const resolveNativeIdentity = () => {
    if (isWeb) return null;
    const binding = resolveCurrentBuildBinding({ layout, lane: 'native' });
    return {
      platform: nativeTarget.platform, arch: nativeTarget.arch,
      ...(binding.configuration ? { compiler: binding.configuration.toolchain, crt: binding.configuration.runtimeLibrary,
        configuration: binding.configuration.configuration } : {
        compiler: binding.toolchainIdentity.compilers?.[1]?.version ?? 'unknown', configuration: 'Release' }),
    };
  };
  let cachedNativeIdentity = null;
  const packages = [];
  const add = (identity, units, profile, support = false) => {
    // 多 profile 统一单树打包时仅当身份与签名三元组完全一致才跳过重复打包校验。
    const { skip, signature } = checkSignatureSkip(identity, units, profile, support);
    if (skip) return;
    const rebuiltStatic = deferredStaticBuild.ensureForUnits(units);
    if (!cachedNativeIdentity || rebuiltStatic) cachedNativeIdentity = resolveNativeIdentity();
    const nativeIdentity = cachedNativeIdentity;
    const packagePath = `${modulesPath}/${identity.name.slice(1)}`;
    const packageRoot = slotPath(root, packagePath);
    mkdirSync(dirname(packageRoot), { recursive: true });
    mkdirSync(packageRoot, { recursive: false });
    copyComponentFile(resolve(sourceRoot, 'LICENSE'), packageRoot, 'LICENSE');
    if (!support && units.includes('regexp')) {
      writeRegexpThirdPartyNotices(sourceRoot, packageRoot);
    } else if (!support && units.includes('compression')) {
      writeCompressionThirdPartyNotices(sourceRoot, packageRoot);
    } else {
      const thirdPartyNotices = resolve(sourceRoot, 'THIRD_PARTY_NOTICES');
      if (existsSync(thirdPartyNotices)) copyComponentFile(thirdPartyNotices, packageRoot, 'THIRD_PARTY_NOTICES');
    }
    const options = { layout, packagePlan, registry, identity, units, profile, packageRoot, nativeIdentity, databaseNativeValidation };
    const projected = support
      ? (isWeb ? projectWebSupport(options) : projectNativeSupport(options))
      : isWeb ? projectWebComponent(options) : projectNativeComponent(options);
    if (isWeb && !support && moduleListIncludesFilesystemOpfs(units, { registry })) {
      attachBrowserOpfsWasmVariant({ layout, registry, packageRoot, projected, identity, units });
    }
    const manifest = { schemaVersion: 1, kind: 'component-package', name: identity.name, version: identity.version,
      target: outputTarget, profile, ...projected, files: componentFiles(packageRoot) };
    writeJson(packageRoot, 'openfsn.package.json', manifest);
    const archiveName = isWeb ? npmArtifactFileName(identity.name, identity.version)
      : `${identity.name.slice(1).replace('/', '-')}-${identity.version}-${outputTarget}.zip`;
    const archive = slotPath(archivesRoot, archiveName);
    if (isWeb) {
      packOne({ name: identity.name, dir: packageRoot }, 'npm', archivesRoot, { stagingRoot: root });
      verifyNpmArchive(archive, packageRoot, manifest);
    } else {
      const cmake = createNativeArchive(packageRoot, archive);
      verifyNativeArchive(archive, cmake, manifest);
    }
    builtSignatures.set(identity.name, signature);
    packages.push({ name: identity.name, version: identity.version, root: packagePath,
      manifest: { path: `${packagePath}/openfsn.package.json`, ...identityOf(resolve(packageRoot, 'openfsn.package.json')) },
      archive: { path: `${archivesPath}/${archiveName}`, ...identityOf(archive) } });
  };
  for (const [identity, units, profile, support] of plannedEntries) add(identity, units, profile, support);
  return { packages, signatures: builtSignatures };
}

export function collectNativeHeaderDependencyUnits({ moduleNames, packagePlan }) {
  const included = new Set(moduleNames);
  const extraUnits = new Set();
  for (const unit of moduleNames) {
    const descriptor = packagePlan.packages[`unit:${unit}`];
    for (const [depId, edge] of Object.entries(descriptor?.dependencies ?? {})) {
      if (!depId.startsWith('unit:') || !edge.kinds.includes('header')) continue;
      const depUnit = depId.slice('unit:'.length);
      if (!included.has(depUnit)) extraUnits.add(depUnit);
    }
  }
  return [...extraUnits].sort();
}

export function nativeBuildInvocationsForComponentDelivery({ moduleNames, libraries, compositionName = null } = {}) {
  let groups;
  if (compositionName === 'ofstd' || ADMITTED_COMPACT_COMPOSITIONS.has(compositionName)) {
    // 多单元组合包在同一次 CMake 图中构建全部成员，避免重复配置和编译共享依赖。
    const plannedUnits = libraries.flatMap((library) => library.units ?? []);
    const plannedSet = new Set(plannedUnits);
    if (plannedUnits.length !== plannedSet.size || plannedSet.size !== moduleNames.length
        || moduleNames.some((unit) => !plannedSet.has(unit))) {
      throw new Error(`${compositionName} Native library plan must cover each selected unit exactly once`);
    }
    groups = [moduleNames];
  } else {
    groups = libraries.map((library) => library.units);
  }
  return groups.map((units) => {
    const args = units.length === 1 ? ['--module', units[0]] : ['--modules', units.join(',')];
    if (units.some((unit) => unit.startsWith('network_'))) args.push('--enable-network-native-provider-migration');
    return { moduleNames: units, args };
  });
}

export function resolveTrackGenerationUnits({
  sourceRoot,
  config = null,
  registry,
  packagePlan,
  moduleNames,
  extraNativeHeaderUnits = [],
  isWeb,
  nativeLibraryPlanFactory = loadNativeLibraryPlan,
}) {
  if (isWeb) {
    const wasmUnits = [];
    const seen = new Set();
    for (const moduleName of moduleNames) {
      const binaryUnit = resolveModuleBinaryUnit(moduleName, { registry });
      const members = listUnitsByBinaryUnit(binaryUnit, { rootDir: sourceRoot });
      for (const item of members.length > 1 ? members : [moduleName]) {
        if (!seen.has(item)) {
          seen.add(item);
          wasmUnits.push(item);
        }
      }
    }
    const needsMemoryBuffer = wasmUnits.some((unit) => ['collections', 'synchronization', 'execution'].includes(unit));
    const generationUnits = [...new Set([
      ...wasmUnits,
      ...resolveModuleSdkDependencyUnits(wasmUnits, { rootDir: sourceRoot }),
      ...(needsMemoryBuffer ? ['memory_buffer'] : []),
    ])];
    return {
      wasmUnits,
      physicalUnits: wasmUnits,
      generationUnits,
      libraries: [],
      primaryLibraries: [],
      extraLibraries: [],
      sharedLibraries: [],
      staticLibraries: [],
    };
  }

  const primaryLibraries = getOfslNativeLibraryPlan(packagePlan, moduleNames.map((unit) => `unit:${unit}`));
  const extraLibraries = extraNativeHeaderUnits.length === 0
    ? []
    : getOfslNativeLibraryPlan(packagePlan, extraNativeHeaderUnits.map((unit) => `unit:${unit}`))
        .filter((library) => !primaryLibraries.includes(library));
  const libraries = [...primaryLibraries, ...extraLibraries];
  const physicalUnits = [...new Set([...moduleNames, ...extraNativeHeaderUnits, ...libraries.flatMap((item) => item.units)])];
  // 按真实 Native 建图事实补充 generatedInputModules，确保跳过重复生成前覆盖 memory_buffer 等内部源依赖。
  const resolvedPlan = typeof nativeLibraryPlanFactory === 'function'
    ? nativeLibraryPlanFactory({ rootDir: sourceRoot, ...(config ? { config } : {}), modulesRegistry: registry, moduleNames: physicalUnits })
    : null;
  const factLibraries = resolvedPlan?.libraries ?? libraries;
  const generatedInputModules = resolveNativeGeneratedInputModules(factLibraries, packagePlan.packages);
  const memoryUnits = physicalUnits.some((unit) => ['collections', 'synchronization', 'execution'].includes(unit))
    ? ['memory_buffer']
    : [];
  const generationUnits = [...new Set([
    ...physicalUnits,
    ...generatedInputModules,
    ...memoryUnits,
    ...resolveModuleSdkDependencyUnits(physicalUnits, { rootDir: sourceRoot }),
  ])];
  return {
    wasmUnits: [],
    physicalUnits,
    generationUnits,
    libraries,
    primaryLibraries,
    extraLibraries,
    sharedLibraries: libraries.filter((library) => library.linkage === 'shared'),
    staticLibraries: libraries.filter((library) => library.linkage !== 'shared'),
  };
}

function buildTrackEnvironment(layout, { databaseNativeValidation, databaseWebValidation }) {
  const environment = createOfslOutputLayoutEnvironment(layout);
  delete environment.OPENFSN_OFSL_DATABASE_VALIDATION_PURPOSE;
  if (databaseNativeValidation) environment.OPENFSN_OFSL_DATABASE_VALIDATION_PURPOSE = 'database-native-validation';
  else if (databaseWebValidation) environment.OPENFSN_OFSL_DATABASE_VALIDATION_PURPOSE = 'database-web-validation';
  return environment;
}

function createDeferredNativeStaticBuilder({
  layout,
  moduleNames,
  extraNativeHeaderUnits,
  packagePlan,
  reuseValidatedBuild,
  skipTrackBuild,
  isWeb,
  runCommand,
  databaseNativeValidation,
}) {
  if (reuseValidatedBuild || isWeb) {
    return { hasMultipleStaticLibraries: false, ensureForUnits: () => false };
  }
  const libraries = getOfslNativeLibraryPlan(packagePlan, [...moduleNames, ...extraNativeHeaderUnits].map((unit) => `unit:${unit}`));
  const staticLibraries = libraries.filter((library) => library.linkage !== 'shared');
  const shouldDefer = skipTrackBuild || staticLibraries.length > 1;
  if (!shouldDefer || staticLibraries.length === 0) {
    return { hasMultipleStaticLibraries: staticLibraries.length > 1, ensureForUnits: () => false };
  }
  const builtIds = new Set();
  const { sourceRoot, outputBaseRoot, mode, candidateId, outputTarget } = layout.paths;
  const common = ['--output-root', outputBaseRoot, '--mode', mode, '--output-target', outputTarget,
    ...(candidateId ? ['--candidate-id', candidateId] : [])];
  const environment = buildTrackEnvironment(layout, { databaseNativeValidation, databaseWebValidation: false });
  return {
    hasMultipleStaticLibraries: staticLibraries.length > 1,
    // 紧邻对应组件包装配前构建含静态库闭包的 Native 目标，确保共享的 ofsl_runtime.lib 与其精确单元一致。
    ensureForUnits(units) {
      if (!Array.isArray(units) || units.length === 0) return false;
      const unitSet = new Set(units);
      let rebuilt = false;
      for (const library of staticLibraries) {
        if (builtIds.has(library.id) || !library.units.some((unit) => unitSet.has(unit))) continue;
        const args = library.units.length === 1 ? ['--module', library.units[0]] : ['--modules', library.units.join(',')];
        if (library.units.some((unit) => unit.startsWith('network_'))) args.push('--enable-network-native-provider-migration');
        runCommand('scripts/native/build-module-native.mjs', [...args, '--delivery-only', '--skip-generate', ...common],
          { sourceRoot, environment });
        builtIds.add(library.id);
        rebuilt = true;
      }
      return rebuilt;
    },
  };
}

function buildTrack({ layout, moduleNames, extraNativeHeaderUnits = [], registry, packagePlan, isWeb, runCommand, compositionName,
  databaseNativeValidation, databaseWebValidation, nativeLibraryPlanFactory, skipStaticLibraries = false }) {
  const { sourceRoot, outputBaseRoot, mode, candidateId, outputTarget } = layout.paths;
  const trackPlan = resolveTrackGenerationUnits({
    sourceRoot, config: layout.config, registry, packagePlan, moduleNames, extraNativeHeaderUnits, isWeb, nativeLibraryPlanFactory,
  });
  const common = ['--output-root', outputBaseRoot, '--mode', mode, '--output-target', outputTarget,
    ...(candidateId ? ['--candidate-id', candidateId] : [])];
  const environment = buildTrackEnvironment(layout, { databaseNativeValidation, databaseWebValidation });
  const genSelection = trackPlan.generationUnits.length === 1
    ? ['--module', trackPlan.generationUnits[0]]
    : ['--modules', trackPlan.generationUnits.join(',')];
  runCommand('scripts/generator/generate-from-idl.mjs', [...genSelection, '--out-dir', outputBaseRoot, ...common.slice(2)],
    { sourceRoot, environment });
  if (isWeb) {
    runCommand('scripts/wasm/build-module-wasm.mjs',
      [moduleNames.length === 1 ? '--module' : '--modules', moduleNames.join(','), '--skip-generate', ...common],
      { sourceRoot, environment });
    if (moduleListIncludesFilesystemOpfs(moduleNames, { rootDir: sourceRoot, registry })) {
      // RFC-0049 双产物变体：独立构建 pthread+WasmFS OPFS 变体，绝不污染默认非 pthread 产物。
      runCommand('scripts/wasm/build-module-wasm.mjs', ['--module', 'filesystem_io', '--filesystem-opfs', '--skip-generate', ...common],
        { sourceRoot, environment });
    }
    runCommand('scripts/sdk/build-sdk.mjs', [moduleNames.length === 1 ? '--module' : '--modules', moduleNames.join(','), ...common],
      { sourceRoot, environment });
    return;
  }
  let invocations;
  if (skipStaticLibraries || (trackPlan.sharedLibraries.length > 0 && trackPlan.staticLibraries.length > 0)) {
    const sharedUnits = [...new Set(trackPlan.sharedLibraries.flatMap((library) => library.units))];
    invocations = [
      ...(sharedUnits.length > 0 ? [{
        args: [
          sharedUnits.length === 1 ? '--module' : '--modules', sharedUnits.join(','),
          ...(sharedUnits.some((unit) => unit.startsWith('network_')) ? ['--enable-network-native-provider-migration'] : []),
        ],
      }] : []),
      ...(skipStaticLibraries ? [] : trackPlan.staticLibraries.map((library) => ({
        args: [
          library.units.length === 1 ? '--module' : '--modules', library.units.join(','),
          ...(library.units.some((unit) => unit.startsWith('network_')) ? ['--enable-network-native-provider-migration'] : []),
        ],
      }))),
    ];
  } else {
    invocations = [
      ...nativeBuildInvocationsForComponentDelivery({ moduleNames, libraries: trackPlan.primaryLibraries, compositionName }),
      ...(trackPlan.extraLibraries.length > 0
        ? nativeBuildInvocationsForComponentDelivery({ moduleNames: extraNativeHeaderUnits, libraries: trackPlan.extraLibraries, compositionName: null })
        : []),
    ];
  }
  for (const invocation of invocations) {
    runCommand('scripts/native/build-module-native.mjs', [...invocation.args, '--delivery-only', '--skip-generate', ...common],
      { sourceRoot, environment });
  }
}

export function runNodeCommand(script, args, { sourceRoot, environment }) {
  const result = runReleaseProcess(process.execPath, [resolve(sourceRoot, script), ...args],
    { cwd: sourceRoot, env: environment, stdio: 'inherit', windowsHide: true });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`组件构建失败：${script}（exit ${result.status}）`);
}
