// 独立 Web / Native 组件的构建与暂存组装；正式槽由调用方发布。
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { basename, dirname, relative, resolve } from 'node:path';
import { crc32, deflateRawSync } from 'node:zlib';
import { assertOwnedPath } from '../fs/assert-owned-path.mjs';
import { listActiveModuleNames, loadModulesRegistry, resolveModuleBinaryUnit, resolveModuleSdkDependencyUnits } from '../generator/load-sdk-targets.mjs';
import { resolveCmakeTools } from '../cmake/resolve-cmake-tools.mjs';
import { resolveCurrentBuildBinding } from '../cmake/current-build-cache.mjs';
import { assertOfslBuildPlatformSelection, currentOfslNativePlatform } from '../lib/ofslBuildPlatforms.mjs';
import { createOfslOutputLayoutEnvironment } from '../lib/ofsl-output-layout.mjs';
import { getOfslNativeLibraryPlan } from '../lib/ofsl-package-plan.mjs';
import { findOfslPackage, loadOfslPackagePlan } from '../lib/ofsl-package-plan-loader.mjs';
import { requiresSharedNetworkRuntime, resolveNativeArtifactTarget } from '../native/native-artifact-specs.mjs';
import { readNpmPackageMetadata } from '../release/lib/npm-package-metadata.mjs';
import { runReleaseProcess } from '../release/lib/release-utils.mjs';
import {
  FILESYSTEM_BINARY_UNIT,
  FILESYSTEM_OPFS_WASM_BINARY_UNIT,
  moduleListIncludesFilesystemOpfs,
  npmArtifactFileName,
} from './sdk-packages.mjs';
import { projectWebComponent, projectWebSupport } from './component-package-web.mjs';
import { projectNativeComponent, projectNativeSupport } from './component-package-native.mjs';
import { componentFiles, copyComponentFile, identityOf, readJson, slash, slotPath, writeComponentFile, writeJson } from './component-package-utils.mjs';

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

export async function buildComponentPackages({ layout, moduleNames, compositionName = null, stagingRoot,
  packOne, reuseValidatedBuild = false, runCommand = runNodeCommand, databaseNativeValidation = false,
  databaseWebValidation = false } = {}) {
  if (!layout?.paths?.modules || !layout.paths.packages || !layout.config?.directories?.modules) {
    throw new Error('组件交付需要当前配置的输出布局');
  }
  if (!Array.isArray(moduleNames) || !moduleNames.length || new Set(moduleNames).size !== moduleNames.length) {
    throw new Error('组件交付必须提供非空、不重复的模块集合');
  }
  if (typeof packOne !== 'function' || typeof runCommand !== 'function' || typeof reuseValidatedBuild !== 'boolean'
      || typeof databaseNativeValidation !== 'boolean' || typeof databaseWebValidation !== 'boolean') {
    throw new TypeError('组件交付缺少 packOne、构建入口或有效复用标志');
  }
  const { sourceRoot, runRoot, outputTarget } = layout.paths;
  const root = resolve(stagingRoot);
  assertOwnedPath({ baseRoot: resolve(sourceRoot, 'temp'), target: root, label: '组件交付独占暂存' });
  const stat = lstatSync(root);
  if (!stat.isDirectory() || stat.isSymbolicLink() || readdirSync(root).length) throw new Error('组件交付暂存必须是空的普通目录');
  const isWeb = outputTarget === 'web';
  const nativeTarget = resolveNativeArtifactTarget();
  if (!isWeb && outputTarget !== nativeTarget.outputTarget) throw new Error(`Native 组件只能构建当前宿主：${outputTarget}`);
  assertOfslBuildPlatformSelection(layout, { requiredTargets: [isWeb ? 'web' : currentOfslNativePlatform()] });
  const registry = loadModulesRegistry({ rootDir: sourceRoot });
  if (databaseWebValidation) {
    if (databaseNativeValidation || !isWeb || compositionName || reuseValidatedBuild || layout.paths.mode !== 'development'
        || layout.paths.candidateId != null || moduleNames.length !== 1 || moduleNames[0] !== 'database'
        || registry.modules.database?.stage !== 'staged') {
      throw new Error('Database Web validation 只接受新构建的 staged database 单组件 development Web 目标');
    }
    assertOwnedPath({ baseRoot: resolve(sourceRoot, 'temp'), target: layout.paths.outputBaseRoot,
      label: 'Database Web validation output root' });
  } else if (databaseNativeValidation) {
    if (isWeb || compositionName || reuseValidatedBuild || layout.paths.mode !== 'release' || !layout.paths.candidateId
      || moduleNames.length !== 1 || moduleNames[0] !== 'database' || registry.modules.database?.stage !== 'staged') {
      throw new Error('SQLite Native 验证只接受新构建的 staged database 单组件候选');
    }
  } else {
    const failures = [];
    const active = new Set(listActiveModuleNames(failures, { rootDir: sourceRoot }));
    if (failures.length || moduleNames.some((unit) => !active.has(unit))) {
      throw new Error(`组件交付只接受当前 active 单元：${failures.join('；')}`);
    }
  }
  const packagePlan = loadOfslPackagePlan({ rootDir: sourceRoot, config: layout.config, modulesRegistry: registry });
  const admittedCompositions = resolveAdmittedComponentCompositions({ registry, outputTarget, nativeTarget, packagePlan });
  if (compositionName && !admittedCompositions.has(compositionName)) throw new Error(`组件组合尚未准入：${compositionName}`);
  const ofstdUnits = registry.sdkCompositions.ofstd.contractUnits;
  const networkUnits = registry.sdkCompositions.network?.contractUnits ?? [];
  if (compositionName) {
    const expectedUnits = registry.sdkCompositions[compositionName].contractUnits;
    if (moduleNames.length !== expectedUnits.length || expectedUnits.some((unit) => !moduleNames.includes(unit))) {
      throw new Error(`${compositionName} 组件必须包含完整且精确的注册表单元集合`);
    }
  }
  const completeOfstd = ofstdUnits.every((unit) => moduleNames.includes(unit));
  const completeNetwork = networkUnits.length > 0 && networkUnits.every((unit) => moduleNames.includes(unit));
  const modulesPath = slash(relative(runRoot, layout.paths.modules));
  const archivesPath = slash(relative(runRoot, layout.paths.packages));
  const modulesRoot = slotPath(root, modulesPath);
  const archivesRoot = slotPath(root, archivesPath);
  mkdirSync(modulesRoot, { recursive: true });
  mkdirSync(archivesRoot, { recursive: true });
  const extraNativeHeaderUnits = isWeb ? [] : collectNativeHeaderDependencyUnits({ moduleNames, packagePlan });
  if (!reuseValidatedBuild) buildTrack({ layout, moduleNames, extraNativeHeaderUnits, packagePlan, isWeb, runCommand,
    compositionName, databaseNativeValidation, databaseWebValidation });
  const binding = isWeb ? null : resolveCurrentBuildBinding({ layout, lane: 'native' });
  const nativeIdentity = binding ? {
    platform: nativeTarget.platform, arch: nativeTarget.arch,
    ...(binding.configuration ? { compiler: binding.configuration.toolchain, crt: binding.configuration.runtimeLibrary,
      configuration: binding.configuration.configuration } : {
      compiler: binding.toolchainIdentity.compilers?.[1]?.version ?? 'unknown', configuration: 'Release' }),
  } : null;
  const packages = [];
  const add = (identity, units, profile, support = false) => {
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
    packages.push({ name: identity.name, version: identity.version, root: packagePath,
      manifest: { path: `${packagePath}/openfsn.package.json`, ...identityOf(resolve(packageRoot, 'openfsn.package.json')) },
      archive: { path: `${archivesPath}/${archiveName}`, ...identityOf(archive) } });
  };
  if (ADMITTED_COMPACT_COMPOSITIONS.has(compositionName)) {
    add(findOfslPackage(packagePlan, `composition:${compositionName}`), [...moduleNames], compositionName);
  } else {
    for (const unit of moduleNames) {
      if (unit === 'foundation') {
        add(findOfslPackage(packagePlan, 'composition:ofstd'), completeOfstd ? [...ofstdUnits] : ['foundation'],
          completeOfstd ? 'ofstd' : 'foundation');
      } else add(findOfslPackage(packagePlan, `unit:${unit}`), [unit], unit);
    }
  }
  if (isWeb && completeNetwork) {
    // Web 侧 network 族单单元包的 SDK/类型表面依赖 @openfsn/ofsl-network，须一并交付组合包保证固定槽依赖闭合。
    add(findOfslPackage(packagePlan, 'composition:network'), [...networkUnits], 'network');
  }
  if (isWeb) for (const id of ['support:runtime', 'support:consumer-kit']) add(findOfslPackage(packagePlan, id), [], id.slice(8), true);
  if (!isWeb) {
    // 自动补全 Native Header-Only 依赖的跨单元头文件包（如 7 个网络包依赖的 unit:network_capability），确保单 profile 打包自洽。
    for (const depUnit of extraNativeHeaderUnits) {
      add(findOfslPackage(packagePlan, `unit:${depUnit}`), [depUnit], depUnit);
    }
  }
  if (!isWeb && moduleNames.some((unit) => requiresSharedNetworkRuntime(unit))) {
    add(findOfslPackage(packagePlan, 'support:network-runtime'), [], 'network-runtime', true);
  }
  return { packages };
}

function collectNativeHeaderDependencyUnits({ moduleNames, packagePlan }) {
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

function buildTrack({ layout, moduleNames, extraNativeHeaderUnits = [], packagePlan, isWeb, runCommand, compositionName,
  databaseNativeValidation, databaseWebValidation }) {
  const { sourceRoot, outputBaseRoot, mode, candidateId, outputTarget } = layout.paths;
  const primaryLibraries = isWeb ? [] : getOfslNativeLibraryPlan(packagePlan, moduleNames.map((unit) => `unit:${unit}`));
  const extraLibraries = isWeb || extraNativeHeaderUnits.length === 0
    ? []
    : getOfslNativeLibraryPlan(packagePlan, extraNativeHeaderUnits.map((unit) => `unit:${unit}`))
        .filter((library) => !primaryLibraries.includes(library));
  const libraries = [...primaryLibraries, ...extraLibraries];
  const physicalUnits = [...new Set([...moduleNames, ...extraNativeHeaderUnits, ...libraries.flatMap((item) => item.units)])];
  const generationUnits = [...new Set([...physicalUnits, ...resolveModuleSdkDependencyUnits(physicalUnits, { rootDir: sourceRoot })])];
  const common = ['--output-root', outputBaseRoot, '--mode', mode, '--output-target', outputTarget,
    ...(candidateId ? ['--candidate-id', candidateId] : [])];
  const environment = createOfslOutputLayoutEnvironment(layout);
  delete environment.OPENFSN_OFSL_DATABASE_VALIDATION_PURPOSE;
  if (databaseNativeValidation) environment.OPENFSN_OFSL_DATABASE_VALIDATION_PURPOSE = 'database-native-validation';
  else if (databaseWebValidation) environment.OPENFSN_OFSL_DATABASE_VALIDATION_PURPOSE = 'database-web-validation';
  runCommand('scripts/generator/generate-from-idl.mjs', ['--modules', generationUnits.join(','),
    '--out-dir', outputBaseRoot, ...common.slice(2)], { sourceRoot, environment });
  if (isWeb) {
    runCommand('scripts/wasm/build-module-wasm.mjs', ['--modules', moduleNames.join(','), ...common], { sourceRoot, environment });
    if (moduleListIncludesFilesystemOpfs(moduleNames, { rootDir: sourceRoot })) {
      // RFC-0049 双产物变体：独立构建 pthread+WasmFS OPFS 变体，绝不污染默认非 pthread 产物。
      runCommand('scripts/wasm/build-module-wasm.mjs', ['--module', 'filesystem_io', '--filesystem-opfs', ...common], { sourceRoot, environment });
    }
    for (const unit of moduleNames) runCommand('scripts/sdk/build-sdk.mjs', ['--module', unit, ...common], { sourceRoot, environment });
    return;
  }
  const invocations = [
    ...nativeBuildInvocationsForComponentDelivery({ moduleNames, libraries: primaryLibraries, compositionName }),
    ...(extraLibraries.length > 0
      ? nativeBuildInvocationsForComponentDelivery({ moduleNames: extraNativeHeaderUnits, libraries: extraLibraries, compositionName: null })
      : []),
  ];
  for (const invocation of invocations) {
    runCommand('scripts/native/build-module-native.mjs', [...invocation.args, ...common], { sourceRoot, environment });
  }
}

function runNodeCommand(script, args, { sourceRoot, environment }) {
  const result = runReleaseProcess(process.execPath, [resolve(sourceRoot, script), ...args],
    { cwd: sourceRoot, env: environment, stdio: 'inherit', windowsHide: true });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`组件构建失败：${script}（exit ${result.status}）`);
}

const DETERMINISTIC_ZIP_DOS_TIME = 0;
const DETERMINISTIC_ZIP_DOS_DATE = ((2026 - 1980) << 9) | (1 << 5) | 1;

function collectSortedPackageFiles(packageRoot) {
  const entries = [];
  const visit = (directory) => {
    for (const name of readdirSync(directory).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))) {
      const fullPath = resolve(directory, name);
      const stat = lstatSync(fullPath);
      if (stat.isSymbolicLink()) throw new Error(`Native ZIP 拒绝符号链接：${fullPath}`);
      if (stat.isDirectory()) visit(fullPath);
      else if (stat.isFile()) entries.push(slash(relative(packageRoot, fullPath)));
      else throw new Error(`Native ZIP 拒绝特殊文件：${fullPath}`);
    }
  };
  visit(packageRoot);
  return entries.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

// 使用固定 DOS 时间戳与排序文件列表生成确定性 ZIP，避免 cmake -E tar 写入 NTFS ctime 导致跨 profile 合并冲突。
function buildDeterministicZip(packageRoot) {
  const paths = collectSortedPackageFiles(packageRoot);
  if (paths.length > 0xffff) throw new Error('Native ZIP 文件数超过标准 ZIP 上限');
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  for (const relPath of paths) {
    const data = readFileSync(resolve(packageRoot, ...relPath.split('/')));
    if (data.length > 0xffffffff) throw new Error(`Native ZIP 单文件超过 4 GiB 上限：${relPath}`);
    const nameBuf = Buffer.from(relPath, 'utf8');
    const compressed = deflateRawSync(data, { level: 6 });
    const useDeflate = compressed.length < data.length;
    const payload = useDeflate ? compressed : data;
    const method = useDeflate ? 8 : 0;
    const crc = crc32(data) >>> 0;
    const isShared = /\.(?:dll|so(?:\.\d+)*|dylib)$/u.test(relPath);
    const mode = isShared ? 0o100755 : 0o100644;
    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0x0800, 6);
    localHeader.writeUInt16LE(method, 8);
    localHeader.writeUInt16LE(DETERMINISTIC_ZIP_DOS_TIME, 10);
    localHeader.writeUInt16LE(DETERMINISTIC_ZIP_DOS_DATE, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(payload.length, 18);
    localHeader.writeUInt32LE(data.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);
    localParts.push(localHeader, nameBuf, payload);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE((3 << 8) | 20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0x0800, 8);
    centralHeader.writeUInt16LE(method, 10);
    centralHeader.writeUInt16LE(DETERMINISTIC_ZIP_DOS_TIME, 12);
    centralHeader.writeUInt16LE(DETERMINISTIC_ZIP_DOS_DATE, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(payload.length, 20);
    centralHeader.writeUInt32LE(data.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE((mode << 16) >>> 0, 38);
    centralHeader.writeUInt32LE(offset, 42);
    centralParts.push(centralHeader, nameBuf);

    offset += localHeader.length + nameBuf.length + payload.length;
    if (offset > 0xffffffff) throw new Error('Native ZIP 总偏移超过 4 GiB 上限');
  }
  const centralBuffer = Buffer.concat(centralParts);
  const endRecord = Buffer.alloc(22);
  endRecord.writeUInt32LE(0x06054b50, 0);
  endRecord.writeUInt16LE(0, 4);
  endRecord.writeUInt16LE(0, 6);
  endRecord.writeUInt16LE(paths.length, 8);
  endRecord.writeUInt16LE(paths.length, 10);
  endRecord.writeUInt32LE(centralBuffer.length, 12);
  endRecord.writeUInt32LE(offset, 16);
  endRecord.writeUInt16LE(0, 20);
  return Buffer.concat([...localParts, centralBuffer, endRecord]);
}

function createNativeArchive(packageRoot, archive) {
  if (existsSync(archive)) throw new Error(`拒绝覆盖 Native ZIP：${archive}`);
  const { cmake } = resolveCmakeTools({ absolutePaths: true, allowRelativeOverrides: true });
  writeFileSync(archive, buildDeterministicZip(packageRoot), { flag: 'wx' });
  return cmake;
}

function verifyNpmArchive(archive, packageRoot, manifest) {
  const inspected = readNpmPackageMetadata(archive);
  assertExactFiles(inspected.files, manifest);
  for (const path of ['package.json', 'openfsn.package.json']) {
    if (!inspected.readFile(path).equals(readFileSync(resolve(packageRoot, path)))) {
      throw new Error(`npm 归档元数据与组件原字节不一致：${path}`);
    }
  }
}

function verifyNativeArchive(archive, cmake, manifest) {
  const list = (flag) => {
    const result = runReleaseProcess(cmake, ['-E', 'tar', flag, archive],
      { cwd: dirname(archive), timeout: 30_000, maxBuffer: 16 * 1024 * 1024, windowsHide: true });
    if (result.error || result.status !== 0) throw new Error(`Native ZIP 清单读取失败：${result.error?.message ?? result.stderr ?? result.status}`);
    return result.stdout.replace(/\r?\n$/u, '').split(/\r?\n/u);
  };
  const names = list('tf');
  const descriptions = list('tvf');
  if (names.length !== descriptions.length) throw new Error('Native ZIP 目录记录不一致');
  const seen = new Set();
  const files = [];
  for (const [index, raw] of names.entries()) {
    const type = descriptions[index][0];
    if (!['-', 'd'].includes(type)) throw new Error(`Native ZIP 拒绝链接或特殊文件：${raw}`);
    const path = raw.replace(/^\.\//u, '').replace(/\/$/u, '');
    if (!path && type === 'd') continue;
    if (!path || /[\\\u0000-\u001f<>:"|?*]/u.test(path)
        || path.split('/').some((part) => !part || part === '.' || part === '..')) throw new Error(`Native ZIP 路径非法：${raw}`);
    const key = path.toLowerCase();
    if (seen.has(key)) throw new Error(`Native ZIP 路径重复：${raw}`);
    seen.add(key);
    if (type === '-') files.push(path);
  }
  assertExactFiles(files, manifest);
}

function assertExactFiles(files, manifest) {
  const expected = [...manifest.files.map((item) => item.path), 'openfsn.package.json'].sort();
  const actual = [...files].sort();
  if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error('组件归档文件集合与清单不一致');
}

// 仅为 regexp 组件包附带 third_party/libregexp/LICENSE（MIT）与 libunicode-table.h 头部（Unicode License V3）完整声明，不改变其他模块行为。
function writeRegexpThirdPartyNotices(sourceRoot, packageRoot) {
  const mitLicensePath = resolve(sourceRoot, 'third_party/libregexp/LICENSE');
  const unicodeTablePath = resolve(sourceRoot, 'third_party/libregexp/libunicode-table.h');
  if (!existsSync(mitLicensePath) || !existsSync(unicodeTablePath)) {
    throw new Error('regexp 组件缺少 third_party/libregexp/LICENSE 或 libunicode-table.h 许可声明源');
  }
  const mitLicenseText = readFileSync(mitLicensePath, 'utf8').replace(/\r\n/gu, '\n').trimEnd();
  const tableHeaderText = readFileSync(unicodeTablePath, 'utf8').replace(/\r\n/gu, '\n');
  const unicodeMatch = tableHeaderText.match(/\/\*\s*\n(UNICODE LICENSE V3[\s\S]*?)\n\*\//u);
  if (!unicodeMatch) {
    throw new Error('third_party/libregexp/libunicode-table.h 缺少 UNICODE LICENSE V3 头部声明');
  }
  const unicodeLicenseText = unicodeMatch[1].trimEnd();
  const baseNoticesPath = resolve(sourceRoot, 'THIRD_PARTY_NOTICES');
  const sections = [];
  if (existsSync(baseNoticesPath)) {
    sections.push(readFileSync(baseNoticesPath, 'utf8').replace(/\r\n/gu, '\n').trimEnd());
  }
  sections.push(
    '---',
    '## regexp Engine Notices (`third_party/libregexp` — QuickJS-ng v0.18.0)',
    '### MIT License (`third_party/libregexp/LICENSE`)',
    mitLicenseText,
    '### Unicode License V3 (`third_party/libregexp/libunicode-table.h`)',
    unicodeLicenseText,
  );
  writeComponentFile(packageRoot, 'THIRD_PARTY_NOTICES', `${sections.join('\n\n')}\n`);
}

// 为 compression 组件包写入完整 5 个压缩依赖库许可声明（zlib、bzip2、liblzma 0BSD、Brotli MIT、Zstd BSD-3-Clause）。
function writeCompressionThirdPartyNotices(sourceRoot, packageRoot) {
  const specs = [
    {
      heading: '## compression Engine Notices: zlib 1.3.1 (`Zlib`)',
      file: 'third_party/zlib/LICENSE',
      title: '### zlib License (`third_party/zlib/LICENSE`)',
    },
    {
      heading: '## compression Engine Notices: bzip2 1.0.8 (`bzip2-1.0.6`)',
      file: 'third_party/bzip2/LICENSE',
      title: '### bzip2 License (`third_party/bzip2/LICENSE`)',
    },
    {
      heading: '## compression Engine Notices: XZ Utils liblzma subset 5.6.3 (`0BSD`)',
      file: 'third_party/xz/COPYING.0BSD',
      title: '### BSD Zero Clause License (`third_party/xz/COPYING.0BSD`)',
    },
    {
      heading: '## compression Engine Notices: Brotli v1.2.1 (`MIT`)',
      file: 'third_party/brotli/LICENSE',
      title: '### MIT License (`third_party/brotli/LICENSE`)',
    },
    {
      heading: '## compression Engine Notices: Zstandard v1.5.7 (`BSD-3-Clause`)',
      file: 'third_party/zstd/LICENSE',
      title: '### BSD-3-Clause License (`third_party/zstd/LICENSE`)',
    },
  ];
  const baseNoticesPath = resolve(sourceRoot, 'THIRD_PARTY_NOTICES');
  const sections = [];
  if (existsSync(baseNoticesPath)) {
    sections.push(readFileSync(baseNoticesPath, 'utf8').replace(/\r\n/gu, '\n').trimEnd());
  }
  for (const spec of specs) {
    const absPath = resolve(sourceRoot, spec.file);
    if (!existsSync(absPath)) {
      throw new Error(`compression 组件缺少第三方许可声明源：${spec.file}`);
    }
    const text = readFileSync(absPath, 'utf8').replace(/\r\n/gu, '\n').trimEnd();
    sections.push('---', spec.heading, spec.title, text);
  }
  writeComponentFile(packageRoot, 'THIRD_PARTY_NOTICES', `${sections.join('\n\n')}\n`);
}

// 为包含 ofsl_filesystem 的 Web 组件包附带独立 Browser OPFS WASM 变体（双产物交付）：
// 1. 保持默认 wasm/ofsl_filesystem.{wasm,wasm.js} 100% 非 pthread 零污染；
// 2. 拷贝并验证独立 wasm/ofsl_filesystem_opfs.{wasm,wasm.js}，重写 pthread Worker 自身脚本 URL 为 .wasm.js；
// 3. 同步导出 ./wasm/opfs、更新 js/Assets.js 与 types/{default,web}/Assets.d.ts，并在 sdks.wasm.variants 登记。
function attachBrowserOpfsWasmVariant({ layout, registry, packageRoot, projected, identity, units }) {
  const dirs = Object.fromEntries(Object.entries(layout.config.directories.modules.web)
    .map(([key, path]) => [key, path.replaceAll('\\', '/')]));
  const typesDir = dirs.types ?? 'types';
  const defaultTypesDir = `${typesDir}/default`;
  const webTypesDir = `${typesDir}/web`;
  const wasmSourceDir = resolve(layout.paths.generated, 'wasm', FILESYSTEM_BINARY_UNIT);
  const opfsSourceWasm = resolve(wasmSourceDir, `${FILESYSTEM_OPFS_WASM_BINARY_UNIT}.wasm`);
  const opfsSourceJs = resolve(wasmSourceDir, `${FILESYSTEM_OPFS_WASM_BINARY_UNIT}.js`);
  if (!existsSync(opfsSourceWasm) || !existsSync(opfsSourceJs)) {
    throw new Error(`缺少独立 Browser OPFS WASM 变体产物：${wasmSourceDir}`);
  }

  const defaultLoaderPath = slotPath(packageRoot, `${dirs.wasm}/${FILESYSTEM_BINARY_UNIT}.wasm.js`);
  const defaultLoaderSource = readFileSync(defaultLoaderPath, 'utf8');
  if (/var __wasmfs_opfs_init_root_directory|\bPThread\b/u.test(defaultLoaderSource)) {
    throw new Error('默认 ofsl_filesystem.wasm.js 不得包含 pthread 或 WasmFS OPFS 后端');
  }

  const opfsWasmBytes = readFileSync(opfsSourceWasm);
  if (!WebAssembly.validate(opfsWasmBytes)) {
    throw new Error(`Browser OPFS WASM 二进制校验失败：${opfsSourceWasm}`);
  }
  const opfsJsRaw = readFileSync(opfsSourceJs, 'utf8');
  for (const [pattern, label] of [
    [/ofsl_probe_browser_opfs_worker_env/u, 'OPFS Worker 安全探测桩'],
    [/_wasmfs_opfs_init_root_directory/u, 'WasmFS OPFS 根初始化入口'],
    [/\bPThread\b/u, 'Emscripten PThread 运行时'],
  ]) {
    if (!pattern.test(opfsJsRaw)) {
      throw new Error(`Browser OPFS WASM glue 缺少必需符号（${label}）：${opfsSourceJs}`);
    }
  }

  // Emscripten -pthread 生成的 Worker 路径默认指向输出文件名 .js；包内落地为 .wasm.js，必须同步重定向避免 404。
  const workerUrlPattern = /new URL\(\s*(['"])ofsl_filesystem_opfs\.js\1\s*,\s*import\.meta\.url\s*\)/gu;
  let workerUrlRewrites = 0;
  const relocatedOpfsJs = opfsJsRaw.replace(workerUrlPattern, (_match, quote) => {
    workerUrlRewrites += 1;
    return `new URL(${quote}${FILESYSTEM_OPFS_WASM_BINARY_UNIT}.wasm.js${quote}, import.meta.url)`;
  });
  if (workerUrlRewrites === 0) {
    throw new Error(`Browser OPFS WASM glue 未找到可重定向的 pthread Worker URL：${opfsSourceJs}`);
  }

  const opfsBinaryRel = `${dirs.wasm}/${FILESYSTEM_OPFS_WASM_BINARY_UNIT}.wasm`;
  const opfsLoaderRel = `${dirs.wasm}/${FILESYSTEM_OPFS_WASM_BINARY_UNIT}.wasm.js`;
  copyComponentFile(opfsSourceWasm, packageRoot, opfsBinaryRel);
  writeComponentFile(packageRoot, opfsLoaderRel, relocatedOpfsJs);

  const packageJsonPath = slotPath(packageRoot, 'package.json');
  const metadata = readJson(packageJsonPath);
  metadata.exports = {
    ...(metadata.exports ?? {}),
    './wasm/opfs': `./${opfsLoaderRel}`,
  };
  writeFileSync(packageJsonPath, `${JSON.stringify(metadata, null, 2)}\n`, 'utf8');

  const opfsUnits = units.filter((unit) => resolveModuleBinaryUnit(unit, { registry }) === FILESYSTEM_BINARY_UNIT);
  const opfsWasmSha256 = createHash('sha256').update(opfsWasmBytes).digest('hex');
  updateFilesystemPackageAssetsForOpfs({
    packageRoot,
    dirs,
    defaultTypesDir,
    webTypesDir,
    identity,
    opfsUnits,
    opfsBinaryRel,
    opfsLoaderRel,
    opfsWasmBytes: opfsWasmBytes.byteLength,
    opfsWasmSha256,
  });

  if (projected?.sdks?.wasm) {
    projected.sdks.wasm.variants = {
      ...(projected.sdks.wasm.variants ?? {}),
      opfs: {
        binary: opfsBinaryRel,
        loader: opfsLoaderRel,
        binaryUnit: FILESYSTEM_OPFS_WASM_BINARY_UNIT,
        units: opfsUnits,
      },
    };
  }
}

function updateFilesystemPackageAssetsForOpfs({
  packageRoot,
  dirs,
  defaultTypesDir,
  webTypesDir,
  identity,
  opfsUnits,
  opfsBinaryRel,
  opfsLoaderRel,
  opfsWasmBytes,
  opfsWasmSha256,
}) {
  const assetsJsPath = slotPath(packageRoot, `${dirs.js}/Assets.js`);
  const existingSource = readFileSync(assetsJsPath, 'utf8');
  const match = existingSource.match(/^const assets = (\{[\s\S]*?\n\});\nexport function resolveWasmAsset/mu);
  if (!match) {
    throw new Error(`无法解析现有 Assets.js 资产映射表：${assetsJsPath}`);
  }
  const assets = JSON.parse(match[1]);
  const primaryUnit = opfsUnits[0];
  const primaryDefaultIdentity = assets[primaryUnit]?.assetIdentity ?? null;
  const opfsModuleRelFromJs = `../${opfsLoaderRel}`;
  const opfsWasmRelFromJs = `../${opfsBinaryRel}`;
  const opfsAssetEntry = {
    moduleUrl: opfsModuleRelFromJs,
    wasmUrl: opfsWasmRelFromJs,
    baseModuleUrl: opfsLoaderRel,
    baseWasmUrl: opfsBinaryRel,
    ...(primaryDefaultIdentity ? {
      assetIdentity: {
        unit: primaryUnit,
        packageName: identity.name,
        packageVersion: identity.version,
        inputDigest: primaryDefaultIdentity.inputDigest,
        wasmSha256: opfsWasmSha256,
        wasmBytes: opfsWasmBytes,
        expectedCAbi: primaryDefaultIdentity.expectedCAbi,
        binaryUnit: FILESYSTEM_OPFS_WASM_BINARY_UNIT,
      },
    } : {}),
  };

  const nextSource = [
    '// 由 OFSL 正式包 binding 生成；路径始终相对本包，默认保持非 pthread，显式 variant="opfs" 返回独立 OPFS 变体。',
    `const assets = ${JSON.stringify(assets, null, 2)};`,
    `const opfsAsset = ${JSON.stringify(opfsAssetEntry, null, 2)};`,
    `const opfsUnits = new Set(${JSON.stringify(opfsUnits)});`,
    'function resolveAssetBaseUrl(assetBaseURL) {',
    '  if (assetBaseURL === undefined) return import.meta.url;',
    '  try {',
    '    const explicit = new URL(assetBaseURL);',
    '    if (!["file:", "http:", "https:"].includes(explicit.protocol) || !explicit.pathname.endsWith("/") || explicit.search || explicit.hash) throw new TypeError();',
    '    return explicit;',
    '  } catch {',
    '    throw Object.assign(new TypeError("OFSL assetBaseURL 必须是以 / 结尾且不含 query/hash 的绝对 URL"), { code: "OFSL_ASSET_BASE_URL_INVALID" });',
    '  }',
    '}',
    'export function resolveOpfsWasmAsset({ assetBaseURL } = {}) {',
    '  const base = resolveAssetBaseUrl(assetBaseURL);',
    '  const explicitBase = assetBaseURL !== undefined;',
    '  return {',
    '    moduleUrl: new URL(explicitBase ? opfsAsset.baseModuleUrl : opfsAsset.moduleUrl, base),',
    '    wasmUrl: new URL(explicitBase ? opfsAsset.baseWasmUrl : opfsAsset.wasmUrl, base),',
    '    ...(opfsAsset.assetIdentity ? { assetIdentity: Object.freeze({ ...opfsAsset.assetIdentity }) } : {}),',
    '  };',
    '}',
    'export function resolveWasmAsset(unit, { assetBaseURL, variant = "default" } = {}) {',
    '  if (typeof unit !== "string" || !Object.hasOwn(assets, unit)) {',
    '    throw Object.assign(new TypeError(`OFSL WASM 包不包含契约单元：${String(unit)}`), { code: "OFSL_ASSET_UNKNOWN_UNIT" });',
    '  }',
    '  if (variant !== "default" && variant !== "opfs") {',
    '    throw Object.assign(new TypeError(`OFSL WASM 变体不受支持：${String(variant)}`), { code: "OFSL_ASSET_UNKNOWN_VARIANT" });',
    '  }',
    '  if (variant === "opfs") {',
    '    if (!opfsUnits.has(unit)) {',
    '      throw Object.assign(new TypeError(`OFSL 契约单元不包含 OPFS 变体：${String(unit)}`), { code: "OFSL_ASSET_UNKNOWN_VARIANT" });',
    '    }',
    '    const resolved = resolveOpfsWasmAsset({ assetBaseURL });',
    '    return {',
    '      moduleUrl: resolved.moduleUrl,',
    '      wasmUrl: resolved.wasmUrl,',
    '      ...(resolved.assetIdentity ? { assetIdentity: Object.freeze({ ...resolved.assetIdentity, unit }) } : {}),',
    '    };',
    '  }',
    '  const base = resolveAssetBaseUrl(assetBaseURL);',
    '  const explicitBase = assetBaseURL !== undefined;',
    '  return { moduleUrl: new URL(explicitBase ? (assets[unit].baseModuleUrl ?? assets[unit].moduleUrl) : assets[unit].moduleUrl, base),',
    '    wasmUrl: new URL(explicitBase ? (assets[unit].baseWasmUrl ?? assets[unit].wasmUrl) : assets[unit].wasmUrl, base),',
    '    ...(assets[unit].assetIdentity ? { assetIdentity: Object.freeze({ ...assets[unit].assetIdentity }) } : {}) };',
    '}',
    '',
  ].join('\n');
  writeFileSync(assetsJsPath, nextSource, 'utf8');

  const nextDeclaration = [
    'export interface OfslWasmAssetIdentity { readonly unit: string; readonly packageName: string; readonly packageVersion: string; readonly inputDigest: string; readonly wasmSha256: string; readonly wasmBytes: number; readonly expectedCAbi: string; readonly binaryUnit?: string; }',
    "export type OfslWasmAssetVariant = 'default' | 'opfs';",
    'export interface WasmAssetOptions { assetBaseURL?: string | URL; variant?: OfslWasmAssetVariant; }',
    'export interface WasmAssetLocation { readonly moduleUrl: URL; readonly wasmUrl: URL; readonly assetIdentity: OfslWasmAssetIdentity; }',
    'export declare function resolveWasmAsset(unit: string, options?: WasmAssetOptions): WasmAssetLocation;',
    'export declare function resolveOpfsWasmAsset(options?: { assetBaseURL?: string | URL }): WasmAssetLocation;',
    '',
  ].join('\n');
  writeFileSync(slotPath(packageRoot, `${defaultTypesDir}/Assets.d.ts`), nextDeclaration, 'utf8');
  writeFileSync(slotPath(packageRoot, `${webTypesDir}/Assets.d.ts`), nextDeclaration, 'utf8');
}
