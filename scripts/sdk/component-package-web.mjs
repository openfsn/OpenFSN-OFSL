// 把 Generator 的 SDK 按组件目录投影为纯净三槽与双声明树，不改变源生成物或 Core。
import { existsSync, readFileSync } from 'node:fs';
import { posix, resolve } from 'node:path';
import { preparePackageApiEmitContexts } from '../generator/generate-from-idl.mjs';
import { resolveModuleBinaryUnit } from '../generator/load-sdk-targets.mjs';
import { projectOfslPackageManifest } from '../lib/ofsl-package-plan-loader.mjs';
import { copyPermissionCatalogs } from './permission-catalog-delivery.mjs';
import { writePackageApiCatalog } from './package-api-catalog.mjs';
import { resolveApiMatrix, verifyMatrixCatalog } from '../quality/check-api-matrix.mjs';
import { projectWebDeclarationTree } from './web-declaration-projection.mjs';
import { copyComponentFile, exactDependencies, readJson, walkComponentFiles, writeComponentFile, writeJson } from './component-package-utils.mjs';

export function projectWebComponent({ layout, packagePlan, registry, identity, units, profile, packageRoot }) {
  const { sourceRoot, generated, outputBaseRoot, mode, candidateId, outputTarget } = layout.paths;
  const dirs = Object.fromEntries(Object.entries(layout.config.directories.modules.web)
    .map(([key, path]) => [key, path.replaceAll('\\', '/')]));
  const typesDir = dirs.types ?? 'types';
  const defaultTypesDir = `${typesDir}/default`;
  const webTypesDir = `${typesDir}/web`;
  const apiPath = layout.config.api.replaceAll('\\', '/');
  const rootUnit = units[0];
  const rootSurface = registry.modules[rootUnit].sdkSurface;
  const original = readJson(resolve(generated, 'ts', rootUnit, 'package.json'));
  assertWebComponentManifestName(original.name, { rootUnit, identityName: identity.name });
  const metadata = { ...projectOfslPackageManifest(original, packagePlan, { packageId: identity.id }), name: identity.name };
  const destinations = new Map();
  const bindings = [];
  const wasm = {};
  const copiedBinaryUnits = new Set();
  for (const unit of units) {
    const surface = registry.modules[unit]?.sdkSurface;
    if (!surface) throw new Error(`Web 组件缺少 SDK surface：${unit}`);
    const binaryUnit = resolveModuleBinaryUnit(unit, { registry });
    const subdir = unit === rootUnit ? '' : `units/${unit}/`;
    const sourceDir = resolve(generated, 'ts', unit);
    const binary = `${dirs.wasm}/${binaryUnit}.wasm`;
    const loader = `${binary}.js`;
    for (const path of walkComponentFiles(sourceDir, new Set(['node_modules', 'docs', 'metadata']))) {
      if (path.endsWith('.wasm.js')) continue;
      const isDts = path.endsWith('.d.ts');
      const isJs = !isDts && path.endsWith('.js');
      const isTs = !isDts && path.endsWith('.ts');
      if (!isDts && !isJs && !isTs) continue;
      if (isDts) {
        copyComponentFile(resolve(sourceDir, ...path.split('/')), packageRoot, `${defaultTypesDir}/${subdir}${path}`);
        continue;
      }
      const destination = `${isJs ? dirs.js : dirs.ts}/${subdir}${path}`;
      const text = readFileSync(resolve(sourceDir, ...path.split('/')), 'utf8');
      writeComponentFile(packageRoot, destination, relocateWasmUrls(text, { sourcePath: path, destination, loader, unit, binaryUnit }));
    }
    if (!copiedBinaryUnits.has(binaryUnit)) {
      copyComponentFile(resolve(generated, 'wasm', binaryUnit, `${binaryUnit}.wasm`), packageRoot, binary);
      copyComponentFile(resolve(generated, 'wasm', binaryUnit, `${binaryUnit}.js`), packageRoot, loader);
      copiedBinaryUnits.add(binaryUnit);
    }
    if (unit === 'database') {
      // Runtime 固定请求 database.js；同目录别名保持 Emscripten 的 database.wasm 相对 URL 不变。
      copyComponentFile(resolve(generated, 'wasm', binaryUnit, `${binaryUnit}.js`), packageRoot, `${dirs.wasm}/${binaryUnit}.js`);
      copyComponentFile(resolve(sourceRoot, 'third_party/sqlite3/wasm/api/sqlite3-opfs-async-proxy.js'),
        packageRoot, `${dirs.wasm}/sqlite3-opfs-async-proxy.js`);
    }
    const hasTypes = existsSync(resolve(sourceDir, `${surface}Types.d.ts`))
      && existsSync(resolve(sourceDir, `${surface}Types.js`));
    const js = `${dirs.js}/${subdir}${surface}.js`;
    const ts = `${dirs.ts}/${subdir}${surface}.ts`;
    const declarations = `${defaultTypesDir}/${subdir}${surface}.d.ts`;
    destinations.set(unit, { js, ts, declarations, surface, subdir, hasTypes });
    wasm[unit] = { binary, loader };
    bindings.push(...scriptBindings(unit, surface, subdir, dirs, defaultTypesDir, webTypesDir, hasTypes));
    bindings.push({ id: `wasm:${unit}`, format: 'wasm', entry: binary, moduleName: unit });
  }

  // 从 types/default/ 确定性派生 types/web/（含 OfslWebUnsupported 品牌约束）。
  const unitIdls = units.map((unit) => {
    const idlPath = registry.modules[unit]?.idl;
    if (!idlPath) throw new Error(`Web 组件缺少 IDL 路径：${unit}`);
    return resolve(sourceRoot, idlPath);
  });
  projectWebDeclarationTree({
    defaultTypesDir: resolve(packageRoot, ...defaultTypesDir.split('/')),
    webTypesDir: resolve(packageRoot, ...webTypesDir.split('/')),
    unitIdls,
    rootUnit,
  });

  const transformExportEntry = (value) => {
    if (typeof value === 'string') {
      if (!value.startsWith('./')) throw new Error(`Web package export 必须为相对路径：${value}`);
      const path = value.slice(2);
      if (path === 'package.json' || path === apiPath) return value;
      if (path.endsWith('.wasm.js') || path.endsWith('.wasm')) return `./${dirs.wasm}/${path}`;
      if (path.endsWith('.d.ts')) return `./${defaultTypesDir}/${path}`;
      if (path.endsWith('.js')) return `./${dirs.js}/${path}`;
      if (path.endsWith('.ts')) return `./${dirs.ts}/${path}`;
      throw new Error(`Web package export 无法投影：${value}`);
    }
    if (Array.isArray(value)) return value.map(transformExportEntry);
    if (!value || typeof value !== 'object') throw new Error('Web package export 结构无效');
    const jsLeaf = typeof value.default === 'string' ? value.default : value.import;
    const dtsLeaf = typeof value.types === 'string' ? value.types : null;
    if (typeof jsLeaf === 'string' && jsLeaf.startsWith('./') && jsLeaf.endsWith('.js')
        && typeof dtsLeaf === 'string' && dtsLeaf.startsWith('./') && dtsLeaf.endsWith('.d.ts')) {
      const jsStem = jsLeaf.slice(2, -'.js'.length);
      const dtsStem = dtsLeaf.slice(2, -'.d.ts'.length);
      if (jsStem === dtsStem) {
        const srcLeaf = typeof value['openfsn-src'] === 'string' ? value['openfsn-src'] : null;
        const hasSrc = Boolean(srcLeaf && existsSync(resolve(packageRoot, dirs.ts, `${jsStem}.ts`)));
        return fourConditionExport(jsStem, { dirs, defaultTypesDir, webTypesDir, includeSrc: hasSrc });
      }
    }
    return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, transformExportEntry(entry)]));
  };
  metadata.exports = transformExportEntry(metadata.exports);
  if (units.length > 1) for (const unit of units.filter((name) => name !== rootUnit)) {
    const item = destinations.get(unit);
    const baseStem = `${item.subdir}${item.surface}`;
    metadata.exports[`./${unit}`] = fourConditionExport(baseStem, {
      dirs, defaultTypesDir, webTypesDir,
      includeSrc: existsSync(resolve(packageRoot, dirs.ts, `${baseStem}.ts`)),
    });
    if (item.hasTypes) {
      const typesStem = `${item.subdir}${item.surface}Types`;
      metadata.exports[`./${unit}/types`] = fourConditionExport(typesStem, {
        dirs, defaultTypesDir, webTypesDir,
        includeSrc: existsSync(resolve(packageRoot, dirs.ts, `${typesStem}.ts`)),
      });
    }
    metadata.exports[`./${unit}/wasm`] = `./${wasm[unit].loader}`;
  }
  metadata.exports['./api'] = `./${apiPath}`;
  const apiDirectory = posix.dirname(apiPath);
  const hasNotices = existsSync(resolve(packageRoot, 'THIRD_PARTY_NOTICES'));
  metadata.files = [...new Set([dirs.js, dirs.ts, typesDir, dirs.wasm, apiDirectory === '.' ? apiPath : apiDirectory,
    'metadata', 'openfsn.package.json', 'LICENSE', ...(hasNotices ? ['THIRD_PARTY_NOTICES'] : [])])];
  writeJson(packageRoot, 'package.json', metadata);
  const contexts = preparePackageApiEmitContexts(units, { outputRoot: outputBaseRoot, mode, candidateId,
    outputTarget, packageLicense: layout.config.license, apiPath, packagePlan });
  const api = writePackageApiCatalog({ packageRoot, surfaceKind: 'package', emitContexts: contexts, bindings,
    ...(units.length === 1 ? { moduleName: rootUnit, sdkSurface: rootSurface } : {}),
    apiPath, wasmAssets: true,
    wasmAssetPaths: { js: `${dirs.js}/Assets.js`, declarations: `${defaultTypesDir}/Assets.d.ts`, webDeclarations: `${webTypesDir}/Assets.d.ts` },
    wasmAssetSource: { sourceRoot, generatedRoot: generated, packagePlan } });
  verifyMatrixCatalog(resolveApiMatrix(), api, units);
  copyPermissionCatalogs({ rootDir: sourceRoot, generatedRoot: generated, packageRoot,
    moduleNames: units, compositionName: units.length > 1 ? profile : null, packagePlan });
  const entry = destinations.get(rootUnit);
  return { dependencies: exactDependencies(packagePlan, identity, { web: true }),
    sdks: { js: { entry: entry.js }, ts: { entry: entry.ts, declarations: entry.declarations }, wasm: { units: wasm } } };
}

function fourConditionExport(stem, { dirs, defaultTypesDir, webTypesDir, includeSrc = true }) {
  return {
    'ofsl-web': { types: `./${webTypesDir}/${stem}.d.ts`, default: `./${dirs.js}/${stem}.js` },
    browser: { types: `./${webTypesDir}/${stem}.d.ts`, default: `./${dirs.js}/${stem}.js` },
    ...(includeSrc ? { 'openfsn-src': `./${dirs.ts}/${stem}.ts` } : {}),
    default: { types: `./${defaultTypesDir}/${stem}.d.ts`, default: `./${dirs.js}/${stem}.js` },
  };
}

// 校验 Generator 原始 package.json 名称仅允许等于公开包名或该根单元的原始生成包名，防止错配其他模块产物。
export function assertWebComponentManifestName(originalName, { rootUnit, identityName }) {
  if (typeof originalName !== 'string' || !originalName
      || typeof rootUnit !== 'string' || !rootUnit
      || typeof identityName !== 'string' || !identityName) {
    throw new Error(`Web 组件身份无效：${String(originalName)} / ${String(identityName)}`);
  }
  const expectedGeneratedName = rootUnit === 'foundation' ? '@openfsn/ofstd' : `@openfsn/ofsl-${rootUnit}`;
  if (originalName !== identityName && originalName !== expectedGeneratedName) {
    throw new Error(`Web 组件身份不一致：${originalName} / ${identityName}`);
  }
}

// 只重定位 Generator 明确生成的 WASM URL（兼容 new URL 与 new globalThis.URL）；不改其他代码或推测宿主行为。
export function relocateWasmUrls(text, { sourcePath, destination, loader, unit, binaryUnit = unit }) {
  const expectedTarget = `${binaryUnit || unit}.wasm.js`;
  return text.replace(/(new (?:globalThis\.)?URL\(\s*)(['"])([^'"\r\n]+\.wasm\.js)\2(\s*,\s*import\.meta\.url\s*\))/gu,
    (match, start, quote, original, end) => {
      const sourceTarget = posix.normalize(posix.join(posix.dirname(sourcePath), original));
      if (sourceTarget !== expectedTarget) throw new Error(`生成 SDK WASM URL 不属于当前单元：${sourcePath} -> ${original}`);
      let target = posix.relative(posix.dirname(destination), loader);
      if (!target.startsWith('.')) target = `./${target}`;
      return `${start}${quote}${target}${quote}${end}`;
    });
}

function scriptBindings(unit, surface, subdir, dirs, defaultTypesDir, webTypesDir, hasTypes) {
  const bindings = [];
  for (const [suffix, projection] of hasTypes ? [['', 'sdk'], ['Types', 'types']] : [['', 'sdk']]) {
    const defaultDecl = `${defaultTypesDir}/${subdir}${surface}${suffix}.d.ts`;
    const webDecl = `${webTypesDir}/${subdir}${surface}${suffix}.d.ts`;
    const js = `${dirs.js}/${subdir}${surface}${suffix}.js`;
    bindings.push({ id: `ts:${projection}:${unit}`, language: 'typescript', format: 'declarations',
      entry: defaultDecl, declaration: defaultDecl, declarations: [defaultDecl, webDecl], projection, moduleName: unit });
    bindings.push({ id: `js:${projection}:${unit}`, language: 'javascript', format: 'esm',
      entry: js, declaration: defaultDecl, projection, moduleName: unit });
  }
  return bindings;
}

export function projectWebSupport({ layout, packagePlan, identity, packageRoot }) {
  const { sourceRoot } = layout.paths;
  const dirs = Object.fromEntries(Object.entries(layout.config.directories.modules.web)
    .map(([key, path]) => [key, path.replaceAll('\\', '/')]));
  const typesDir = dirs.types ?? 'types';
  const defaultTypesDir = `${typesDir}/default`;
  const webTypesDir = `${typesDir}/web`;
  const supportRoot = resolve(sourceRoot, 'packages', `ofsl-${identity.id.slice('support:'.length)}`);
  const original = readJson(resolve(supportRoot, 'package.json'));
  const metadata = projectOfslPackageManifest(original, packagePlan, { packageId: identity.id });
  const distDir = resolve(supportRoot, 'dist');
  let hasDts = false;
  const jsStems = new Set();
  const dtsStems = new Set();
  for (const path of walkComponentFiles(distDir)) {
    if (path.endsWith('.d.ts')) {
      hasDts = true;
      dtsStems.add(path.slice(0, -'.d.ts'.length));
      copyComponentFile(resolve(distDir, ...path.split('/')), packageRoot, `${defaultTypesDir}/${path}`);
      copyComponentFile(resolve(distDir, ...path.split('/')), packageRoot, `${webTypesDir}/${path}`);
    } else if (path.endsWith('.js')) {
      jsStems.add(path.slice(0, -'.js'.length));
      copyComponentFile(resolve(distDir, ...path.split('/')), packageRoot, `${dirs.js}/${path}`);
    } else {
      copyComponentFile(resolve(distDir, ...path.split('/')), packageRoot, `${dirs.js}/${path}`);
    }
  }
  const mapTarget = (value) => {
    if (typeof value === 'string') {
      if (!value.startsWith('./dist/')) throw new Error(`支持包入口无法投影：${value}`);
      const path = value.slice('./dist/'.length);
      if (path.endsWith('.d.ts')) return `./${defaultTypesDir}/${path}`;
      return `./${dirs.js}/${path}`;
    }
    if (Array.isArray(value)) return value.map(mapTarget);
    if (!value || typeof value !== 'object') throw new Error('支持包导出结构无效');
    const jsLeaf = typeof value.import === 'string' ? value.import : value.default;
    const dtsLeaf = typeof value.types === 'string' ? value.types : null;
    if (typeof jsLeaf === 'string' && jsLeaf.startsWith('./dist/') && jsLeaf.endsWith('.js')
        && typeof dtsLeaf === 'string' && dtsLeaf.startsWith('./dist/') && dtsLeaf.endsWith('.d.ts')) {
      const stem = jsLeaf.slice('./dist/'.length, -'.js'.length);
      if (stem === dtsLeaf.slice('./dist/'.length, -'.d.ts'.length)) {
        return fourConditionExport(stem, { dirs, defaultTypesDir, webTypesDir, includeSrc: false });
      }
    }
    return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, mapTarget(entry)]));
  };
  const projectSupportExports = (exportsMap) => {
    if (!exportsMap || typeof exportsMap !== 'object' || Array.isArray(exportsMap)) return mapTarget(exportsMap);
    const projected = {};
    for (const [key, entry] of Object.entries(exportsMap)) {
      if (!key.includes('*')) {
        projected[key] = mapTarget(entry);
        continue;
      }
      const replaceStem = (value, stem) => (typeof value === 'string' ? value.replaceAll('*', stem)
        : Array.isArray(value) ? value.map((item) => replaceStem(item, stem))
          : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, replaceStem(v, stem)]))
            : value);
      for (const stem of [...jsStems].sort()) {
        if (!dtsStems.has(stem)) continue;
        const expandedKey = key.replaceAll('*', stem);
        if (!Object.hasOwn(projected, expandedKey)) projected[expandedKey] = mapTarget(replaceStem(entry, stem));
      }
    }
    return projected;
  };
  metadata.exports = projectSupportExports(metadata.exports);
  if (metadata.bin) metadata.bin = mapTarget(metadata.bin);
  if (existsSync(resolve(supportRoot, 'README.md'))) copyComponentFile(resolve(supportRoot, 'README.md'), packageRoot, 'README.md');
  const hasNotices = existsSync(resolve(packageRoot, 'THIRD_PARTY_NOTICES'));
  metadata.files = [...new Set([dirs.js, ...(hasDts ? [typesDir] : []),
    ...(existsSync(resolve(supportRoot, 'README.md')) ? ['README.md'] : []),
    'openfsn.package.json', 'LICENSE', ...(hasNotices ? ['THIRD_PARTY_NOTICES'] : [])])];
  writeJson(packageRoot, 'package.json', metadata);
  const sdks = { js: { entry: `${dirs.js}/index.js` } };
  if (identity.id === 'support:runtime') sdks.ts = { declarations: `${defaultTypesDir}/index.d.ts` };
  return { dependencies: exactDependencies(packagePlan, identity, { web: true }), sdks };
}
