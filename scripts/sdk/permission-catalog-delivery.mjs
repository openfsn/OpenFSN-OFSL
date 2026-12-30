// 权限目录交付只搬运原 Generator 的精确字节，不维护第二目录或摘要算法。
import { constants, copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { buildEmitContext } from '../generator/lib/emit-context.mjs';
import { buildPermissionCatalog } from '../generator/lib/permission-catalog.mjs';
import { listActiveModuleNames, loadModulesRegistry } from '../generator/load-sdk-targets.mjs';
import { assertOwnedPath } from '../fs/assert-owned-path.mjs';
import { readNativeStaticLinkClosure } from '../native/native-static-link-closure.mjs';
import { loadOfslPackagePlan } from '../lib/ofsl-package-plan-loader.mjs';
import { getOfslNativeLibraryPlan } from '../lib/ofsl-package-plan.mjs';
import { resolveNativeArtifactTarget } from '../native/native-artifact-specs.mjs';

export const permissionCatalogDirectory = 'metadata/permission-catalog';

export function permissionCatalogEntries({ rootDir, moduleNames, compositionName = null, nativeRoot = null, libraries = null, packagePlan = null, validationLayout = null }) {
  const registry = loadModulesRegistry({ rootDir });
  const failures = [];
  const active = new Set(listActiveModuleNames(failures, { rootDir }));
  if (failures.length) throw new Error(failures.join('\n'));
  if (validationLayout) {
    const paths = validationLayout.paths;
    if (!nativeRoot || compositionName || moduleNames.length !== 1 || moduleNames[0] !== 'database'
        || registry.modules.database?.stage !== 'staged' || paths?.mode !== 'release' || !paths.candidateId
        || paths.outputTarget !== resolveNativeArtifactTarget().outputTarget
        || resolve(paths.sourceRoot) !== resolve(rootDir) || resolve(paths.libraries, 'native') !== resolve(nativeRoot))
      throw new Error('database 验证目录仅允许绑定独立 Native staged 候选');
    active.add('database');
  }
  const entries = new Map(moduleNames.filter((name) => active.has(name)).map((name) => [name, [name]]));
  if (compositionName && registry.activeProfiles?.includes(compositionName)) {
    const units = registry.sdkCompositions?.[compositionName]?.contractUnits ?? [compositionName];
    if (units.length !== new Set(moduleNames).size || !units.every((unit) => moduleNames.includes(unit))) {
      throw new Error(`权限目录 profile 与交付单元集合不一致：${compositionName}`);
    }
    const catalogKey = units.length > 1 && Object.hasOwn(registry.modules ?? {}, compositionName)
      ? `composition-${compositionName}`
      : compositionName;
    entries.set(catalogKey, units);
  }
  let selectedRuntime = null;
  const nativeLibraries = nativeRoot ? libraries ?? getOfslNativeLibraryPlan(packagePlan ?? loadOfslPackagePlan({ rootDir }), moduleNames.map((name) => `unit:${name}`)) : [];
  for (const library of nativeLibraries.filter(({ linkage }) => linkage !== 'shared')) {
    const { physicalRuntime } = readNativeStaticLinkClosure({ nativeRoot, library, checkArchives: false });
    if (!physicalRuntime) throw new Error(`Native交付缺少physicalRuntime事实：${library.id}`);
    if (selectedRuntime && (selectedRuntime.target !== physicalRuntime.target
        || selectedRuntime.policyCatalog !== physicalRuntime.policyCatalog
        || JSON.stringify(selectedRuntime.units) !== JSON.stringify(physicalRuntime.units))) {
      throw new Error('Native交付physicalRuntime事实集合不一致');
    }
    selectedRuntime = physicalRuntime;
    if (physicalRuntime.units.some((unit) => !Object.hasOwn(registry.modules, unit))) throw new Error('Native Runtime目录包含未知集合');
    const managed = physicalRuntime.units.every((unit) => active.has(unit));
    if (!managed) {
      if (physicalRuntime.policyCatalog !== null) throw new Error('staged Native Runtime不得包含managed目录');
      continue;
    }
    if (physicalRuntime.policyCatalog === null) throw new Error('active Native Runtime缺少目录');
    const name = physicalRuntime.policyCatalog.slice(`${permissionCatalogDirectory}/`.length, -'.json'.length);
    const compositionLookupName = name.startsWith('composition-') ? name.slice('composition-'.length) : name;
    const expectedUnits = name === 'native-runtime' ? physicalRuntime.units
      : registry.sdkCompositions?.[compositionLookupName]?.contractUnits ?? (active.has(name) ? [name] : []);
    if (JSON.stringify([...expectedUnits].sort()) !== JSON.stringify(physicalRuntime.units)) throw new Error('Native Runtime目录名称与集合不一致');
    if (entries.has(name) && JSON.stringify([...entries.get(name)].sort()) !== JSON.stringify(physicalRuntime.units)) throw new Error('Native Runtime目录集合冲突');
    entries.set(name, physicalRuntime.units);
  }
  return [...entries].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
    .map(([name, units]) => ({ name, units, path: `${permissionCatalogDirectory}/${name}.json` }));
}

export function readPermissionCatalogBytes({ rootDir, generatedRoot, entry }) {
  assertCatalogRoot(generatedRoot);
  const registry = loadModulesRegistry({ rootDir });
  const failures = [];
  const contexts = entry.units.map((moduleName) => {
    const descriptor = registry.modules?.[moduleName];
    if (!descriptor?.idl) throw new Error(`权限目录缺少原 IDL owner：${moduleName}`);
    const idl = JSON.parse(readFileSync(resolve(rootDir, descriptor.idl), 'utf8'));
    return buildEmitContext({ idl, requestedModuleName: moduleName, sdkSurface: descriptor.sdkSurface,
      coreBinding: descriptor.coreBinding, sdkTargetIds: [] }, failures);
  });
  if (failures.length) throw new Error(failures.join('\n'));
  const expected = Buffer.from(`${JSON.stringify(buildPermissionCatalog(contexts))}\n`, 'utf8');
  const source = resolve(generatedRoot, entry.path);
  assertOwnedPath({ baseRoot: generatedRoot, target: source, label: '权限目录交付输入' });
  if (!lstatSync(source).isFile()) throw new Error(`权限目录必须是普通文件：${source}`);
  const bytes = readFileSync(source);
  if (!bytes.equals(expected)) throw new Error(`权限目录与当前 IDL 的原 Generator 字节不一致：${entry.name}`);
  return bytes;
}

export function copyPermissionCatalogs({ rootDir, generatedRoot, packageRoot, moduleNames, compositionName = null, nativeRoot = null, libraries = null, packagePlan = null, validationLayout = null }) {
  assertCatalogRoot(packageRoot);
  if (validationLayout && resolve(validationLayout.paths.generated) !== resolve(generatedRoot)) throw new Error('database 目录与验证候选输出不一致');
  const entries = permissionCatalogEntries({ rootDir, moduleNames, compositionName, nativeRoot, libraries, packagePlan, validationLayout });
  const expected = new Set(entries.map(({ name }) => `${name}.json`));
  const directory = resolve(packageRoot, permissionCatalogDirectory);
  assertOwnedPath({ baseRoot: packageRoot, target: directory, label: '包权限目录' });
  if (existsSync(directory)) {
    if (!lstatSync(directory).isDirectory()) throw new Error('包权限目录必须是普通目录');
    for (const name of readdirSync(directory)) {
      if (!expected.has(name)) throw new Error(`包权限目录包含非本集合文件：${name}`);
    }
  }
  const contents = entries.map((entry) => ({ entry, bytes: readPermissionCatalogBytes({ rootDir, generatedRoot, entry }) }));
  for (const { entry, bytes } of contents) {
    const target = resolve(packageRoot, entry.path);
    assertOwnedPath({ baseRoot: packageRoot, target, label: '包权限目录文件' });
    if (existsSync(target)) {
      if (!readFileSync(target).equals(bytes)) throw new Error(`包权限目录已存在失鲜字节：${entry.name}`);
      continue;
    }
    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(resolve(generatedRoot, entry.path), target, constants.COPYFILE_EXCL);
  }
  return entries.map(({ path }) => path);
}

function assertCatalogRoot(path) {
  const stat = lstatSync(path);
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error(`权限目录 owner 根必须是普通目录：${path}`);
}
