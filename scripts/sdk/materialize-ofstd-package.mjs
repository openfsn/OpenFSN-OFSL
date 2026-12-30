import { createHash } from 'node:crypto';
import { cpSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { withTemporaryOfstdPackageAssembly } from './assemble-ofstd-package.mjs';
import { writeAssembledOfstdPackageApiCatalog } from './materialize-package-api.mjs';
import { buildStagedPackageManifest } from './materialize-package-manifest.mjs';
import { resolveMaterializeSelection } from './materialize-selection.mjs';
import { loadModulesRegistry } from '../generator/load-sdk-targets.mjs';
import { loadOfslPackagePlan } from '../lib/ofsl-package-plan-loader.mjs';
import { getOfslPackage } from '../lib/ofsl-package-plan.mjs';

const stagedPackageRoots = ['modules/foundation/ts', 'modules/foundation/js'];

export function listFoundationTypeScriptArtifacts(generatedRoot, { deliveryRoot = null, deliverySurface = 'full', compositionName = null, sourceRoot, packagePlan = null } = {}) {
  const staged = deliveryRoot && deliverySurface !== 'wasm-ts' ? readStagedFoundationPackage(deliveryRoot) : null;
  const isUnit = compositionName === 'foundation' && staged !== null;
  const { packageRoot, manifest } = staged && !isUnit
    ? readStagedOfstdPackage(deliveryRoot)
    : staged ?? readOfstdPackage(generatedRoot);
  if (!Array.isArray(manifest.files) || manifest.files.length === 0) {
    throw new Error('OFSTD assembled package manifest 缺少 files');
  }
  const paths = manifest.files.map(normalizePackageRelativePath);
  const artifacts = [...new Set(paths.map((path) => {
    if (!isUnit) return path;
    const match = /^(src|dist)\/([^/]+)$/u.exec(path);
    if (!match) {
      if (!path.includes('/') && /\.(?:ts|js)$/u.test(path)) {
        throw new Error(`Foundation staged package 文件布局非法：${path}`);
      }
      return path;
    }
    const sourceOnly = match[2].endsWith('.ts') && !match[2].endsWith('.d.ts');
    if (/\.(?:ts|js)$/u.test(match[2]) && match[1] !== (sourceOnly ? 'src' : 'dist')) {
      throw new Error(`Foundation staged package 文件布局非法：${path}`);
    }
    return match[2];
  })
    .filter((path) => !path.includes('/') && /\.(?:ts|js)$/u.test(path) && !path.endsWith('.wasm.js')))].sort();
  if (isUnit) {
    const { packageRoot: jsRoot, manifest: jsManifest } = readStagedFoundationPackage(deliveryRoot, stagedPackageRoots[1]);
    const identity = getOfslPackage(packagePlan ?? loadOfslPackagePlan({ rootDir: sourceRoot }), 'composition:ofstd');
    for (const [root, metadata] of [[packageRoot, manifest], [jsRoot, jsManifest]]) {
      if (metadata.name !== identity.name || metadata.version !== identity.version) {
        throw new Error(`Foundation staged package 身份与包计划不一致：${root}`);
      }
    }
    const expectedJsManifest = projectFoundationJsManifest(manifest);
    const normalizeFiles = (value) => ({ ...value, files: value.files?.map(normalizePackageRelativePath) });
    if (!isEquivalentPackageManifest(normalizeFiles(jsManifest), normalizeFiles(expectedJsManifest))) {
      throw new Error('Foundation staged package manifest drift: modules/foundation/js/package.json');
    }
    const units = loadModulesRegistry({ rootDir: sourceRoot }).sdkCompositions?.ofstd?.contractUnits ?? [];
    for (const [root, metadata] of [[packageRoot, manifest], [jsRoot, jsManifest]]) {
      for (const target of collectExportTargets(metadata.exports)) requirePackagePath(root, target);
      for (const key of Object.keys(metadata.exports ?? {})) {
        if (units.some((unit) => unit !== 'foundation' && (key === `./${unit}` || key.startsWith(`./${unit}/`)))) {
          throw new Error(`Foundation 独立 package export 不得声明其他单元：${key}`);
        }
      }
    }
  }
  for (const artifact of artifacts) {
    if (deliveryRoot) {
      const sourceOnly = artifact.endsWith('.ts') && !artifact.endsWith('.d.ts');
      const declOnly = artifact.endsWith('.d.ts');
      requirePackagePath(deliverySurface === 'wasm-ts' || isUnit ? resolve(deliveryRoot, 'modules/foundation/ts') : packageRoot,
        `${sourceOnly ? 'src' : 'dist'}/${artifact}`);
      if (!sourceOnly && !declOnly && deliverySurface !== 'wasm-ts') requirePackagePath(deliveryRoot, `modules/foundation/js/${artifact}`);
    } else {
      assertOrdinaryFile(resolvePackagePath(packageRoot, artifact), `OFSTD TypeScript 根级产物：${artifact}`);
    }
  }
  return artifacts;
}

function projectFoundationJsManifest(tsManifest) {
  const apiTarget = tsManifest.exports?.['./api'];
  const apiPath = typeof apiTarget === 'string' && apiTarget.startsWith('./') ? apiTarget.slice(2) : 'docs/api/base.api.json';
  const apiDirectory = apiPath.slice(0, apiPath.lastIndexOf('/')) || apiPath;
  const unproject = (value) => {
    if (typeof value === 'string') return value === apiTarget ? value : value.replace(/^\.\/(?:src|dist)\//u, './');
    if (Array.isArray(value)) return value.map(unproject);
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, unproject(entry)]));
    return value;
  };
  const source = { ...tsManifest, exports: unproject(tsManifest.exports),
    files: [...new Set(tsManifest.files.map((path) => path === apiDirectory || path === `${apiDirectory}/`
      ? path : path.replace(/^(?:src|dist)\//u, '')))] };
  for (const field of ['main', 'types']) if (source[field] !== undefined) source[field] = unproject(source[field]);
  return buildStagedPackageManifest(source, 'js', { apiPath, unitProjection: true });
}

export async function withOfstdPackageMaterialization({
  profileName,
  deliverySurface,
  sourceRoot,
  deliveryRoot,
  moduleNames,
  generatedRoot = resolve(sourceRoot, 'dist'),
  layout,
  packagePlan,
  copySurfaces,
}) {
  if (profileName !== 'ofstd' || deliverySurface !== 'full') return copySurfaces();
  return await withTemporaryOfstdPackageAssembly({ rootDir: sourceRoot, generatedRoot,
    nativeRoot: resolve(layout.paths.libraries, 'native') }, () => {
    writeAssembledOfstdPackageApiCatalog({ generatedRoot, moduleNames, layout, packagePlan });
    copySurfaces();
    return materializeOfstdPackageAssets({ sourceRoot, generatedRoot, deliveryRoot, profileName, deliverySurface, moduleNames, apiPath: layout.config.api, skipJsApiCatalogCopy: true });
  });
}

export function expectedOfstdPackageMaterializedPaths({
  sourceRoot,
  profileName,
  moduleNames = [],
  deliverySurface,
  generatedRoot = resolve(sourceRoot, 'dist'),
  deliveryRoot = null,
}) {
  if (profileName !== 'ofstd' || deliverySurface !== 'full' || !moduleNames.includes('foundation')) return [];
  const canonicalPackage = deliveryRoot
    ? readStagedOfstdPackage(deliveryRoot)
    : readOfstdPackage(generatedRoot);
  const { manifest } = canonicalPackage;
  const packages = deliveryRoot
    ? readMaterializedOfstdPackages(deliveryRoot, manifest)
    : [canonicalPackage];
  const packageFiles = packages[0].expectedPackageFiles
    ?? collectManifestFiles(packages[0].packageRoot, manifest);
  const jsManifest = buildStagedPackageManifest(manifest, 'js');
  const apiTarget = typeof manifest.exports?.['./api'] === 'string' ? normalizePackageRelativePath(manifest.exports['./api']) : null;
  const apiPrefix = apiTarget && apiTarget.includes('/') ? `${apiTarget.slice(0, apiTarget.lastIndexOf('/'))}/` : null;
  const isApiCatalogFile = (path) => Boolean(apiPrefix && path.startsWith(apiPrefix));
  let jsExpectedFiles = packageFiles.filter((path) => !isTypeScriptOrDeclaration(path));
  const tsExportTargets = collectExportTargets(manifest.exports);
  const jsExportTargets = collectExportTargets(jsManifest.exports);
  for (const { packageRoot, stagedRelativeRoot, expectedPackageFiles } of packages) {
    const isJsRoot = stagedRelativeRoot === 'modules/foundation/js';
    const expectedManifest = isJsRoot ? jsManifest : manifest;
    const exportTargets = isJsRoot ? jsExportTargets : tsExportTargets;
    const stagedFiles = collectManifestFiles(packageRoot, expectedManifest);
    let expectedFiles = packageFiles;
    if (isJsRoot) {
      const expectedNonApi = packageFiles.filter((path) => !isTypeScriptOrDeclaration(path) && !isApiCatalogFile(path));
      const actualJsApi = stagedFiles.filter(isApiCatalogFile);
      expectedFiles = deliveryRoot
        ? [...expectedNonApi, ...actualJsApi].sort()
        : jsExpectedFiles;
      jsExpectedFiles = expectedFiles;
    }
    assertSamePackageFiles(expectedPackageFiles ?? expectedFiles, expectedFiles, `${stagedRelativeRoot} inventory`);
    assertSamePackageFiles(stagedFiles, expectedFiles, stagedRelativeRoot);
    for (const target of exportTargets) requirePackagePath(packageRoot, target);
  }

  return materializedPackagePaths(packageFiles, tsExportTargets, jsExpectedFiles, jsExportTargets);
}

function isTypeScriptOrDeclaration(path) {
  return path.endsWith('.ts');
}

function materializedPackagePaths(tsFiles, tsExportTargets, jsFiles = tsFiles.filter((p) => !isTypeScriptOrDeclaration(p)), jsExportTargets = tsExportTargets.filter((p) => !isTypeScriptOrDeclaration(p))) {
  return [...new Set([
    ...stagedPackageRoots.map((root) => `${root}/package.json`),
    ...[...new Set([...tsFiles, ...tsExportTargets])].map((path) => `modules/foundation/ts/${path}`),
    ...[...new Set([...jsFiles, ...jsExportTargets])].map((path) => `modules/foundation/js/${path}`),
  ])].sort();
}

export function materializeOfstdPackageAssets({ sourceRoot, generatedRoot = resolve(sourceRoot, 'dist'), deliveryRoot, profileName, deliverySurface, moduleNames, apiPath = null, skipJsApiCatalogCopy = false }) {
  resolveMaterializeSelection({ moduleNames, profileName, rootDir: sourceRoot });
  if (profileName !== 'ofstd' || deliverySurface !== 'full') {
    throw new Error('OFSTD staged package 只接受完整 canonical profile selection');
  }
  const { packageRoot, manifest } = readOfstdPackage(generatedRoot);
  const packageFiles = collectManifestFiles(packageRoot, manifest);
  const tsExportTargets = collectExportTargets(manifest.exports);
  for (const target of tsExportTargets) requirePackagePath(packageRoot, target);
  const jsManifest = buildStagedPackageManifest(manifest, 'js');
  const apiDirectory = apiPath ? (apiPath.includes('/') ? apiPath.slice(0, apiPath.lastIndexOf('/')) : apiPath) : null;
  const isDeferredJsApiPath = (path) => Boolean(skipJsApiCatalogCopy && apiDirectory && (path === apiDirectory || path.startsWith(`${apiDirectory}/`)));
  const jsPackageFiles = packageFiles.filter((path) => !isTypeScriptOrDeclaration(path) && !isDeferredJsApiPath(path));
  const jsExportTargets = collectExportTargets(jsManifest.exports).filter((path) => !isDeferredJsApiPath(path));

  for (const stagedRelativeRoot of stagedPackageRoots) {
    const stagedRoot = resolve(deliveryRoot, ...stagedRelativeRoot.split('/'));
    const isJsRoot = stagedRelativeRoot === 'modules/foundation/js';
    const expectedManifest = isJsRoot ? jsManifest : manifest;
    readStagedManifest(stagedRoot, expectedManifest, stagedRelativeRoot);
    for (const path of expectedManifest.files) {
      const normalizedPath = normalizePackageRelativePath(path);
      if (isJsRoot && (isTypeScriptOrDeclaration(normalizedPath) || isDeferredJsApiPath(normalizedPath))) continue;
      const source = resolvePackagePath(packageRoot, normalizedPath);
      const target = resolvePackagePath(stagedRoot, normalizedPath);
      mkdirSync(dirname(target), { recursive: true });
      cpSync(source, target, {
        recursive: true,
        ...(isJsRoot ? { filter: (src) => lstatSync(src).isDirectory() || !isTypeScriptOrDeclaration(src) } : {}),
      });
    }

    const expectedPaths = isJsRoot ? [...new Set([...jsPackageFiles, ...jsExportTargets])] : [...new Set([...packageFiles, ...tsExportTargets])];
    for (const path of expectedPaths) {
      if (!existsSync(resolvePackagePath(stagedRoot, path))) {
        throw new Error(`OFSTD staged package 缺少 manifest 路径：${stagedRelativeRoot}/${path}`);
      }
    }
  }

  const requiredPaths = materializedPackagePaths(packageFiles, tsExportTargets, jsPackageFiles, jsExportTargets);
  assertOfstdMaterializedPathsExist({ deliveryRoot, requiredPaths });
  return requiredPaths;
}

export function assertOfstdMaterializedPathsExist({ deliveryRoot, requiredPaths }) {
  if (!Array.isArray(requiredPaths) || requiredPaths.length === 0) {
    throw new Error('OFSTD staged package readback requiredPaths 不能为空');
  }
  for (const path of requiredPaths) {
    if (!existsSync(resolve(deliveryRoot, ...path.split('/')))) {
      throw new Error(`OFSTD staged package readback 缺少路径：${path}`);
    }
  }
}

function readOfstdPackage(generatedRoot) {
  const packageRoot = assertOrdinaryDirectoryChain(generatedRoot, ['ts', 'foundation'], {
    context: 'OFSTD generated package root',
    rootLabel: 'generatedRoot',
  });
  const packagePath = resolve(packageRoot, 'package.json');
  assertOrdinaryFile(packagePath, 'OFSTD assembled package manifest: generatedRoot/ts/foundation/package.json');
  return { packageRoot, manifest: JSON.parse(readFileSync(packagePath, 'utf8')) };
}

function readStagedFoundationPackage(deliveryRoot, stagedRelativeRoot = stagedPackageRoots[0]) {
  assertStagedPackageRoot(deliveryRoot, stagedRelativeRoot);
  const packageRoot = resolve(deliveryRoot, ...stagedRelativeRoot.split('/'));
  const manifestPath = resolve(packageRoot, 'package.json');
  assertOrdinaryFile(manifestPath, `OFSTD staged package manifest: ${stagedRelativeRoot}/package.json`);
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  return { packageRoot, manifest };
}

function readStagedOfstdPackage(deliveryRoot) {
  const { packageRoot, manifest } = readStagedFoundationPackage(deliveryRoot);
  const jsManifest = buildStagedPackageManifest(manifest, 'js');
  for (const counterpartRoot of stagedPackageRoots.slice(1)) {
    assertStagedPackageRoot(deliveryRoot, counterpartRoot);
    const expected = counterpartRoot === 'modules/foundation/js' ? jsManifest : manifest;
    readStagedManifest(resolve(deliveryRoot, ...counterpartRoot.split('/')), expected, counterpartRoot);
  }
  return { packageRoot, manifest };
}

function readMaterializedOfstdPackages(deliveryRoot, generatedManifest) {
  for (const stagedRelativeRoot of stagedPackageRoots) {
    assertStagedPackageRoot(deliveryRoot, stagedRelativeRoot);
  }
  const inventoryByRoot = readStagedPackageInventories(deliveryRoot, generatedManifest);
  const jsManifest = buildStagedPackageManifest(generatedManifest, 'js');
  return stagedPackageRoots.map((stagedRelativeRoot) => {
    const packageRoot = resolve(deliveryRoot, ...stagedRelativeRoot.split('/'));
    const expectedManifest = stagedRelativeRoot === 'modules/foundation/js' ? jsManifest : generatedManifest;
    return {
      packageRoot,
      manifest: readStagedManifest(packageRoot, expectedManifest, stagedRelativeRoot),
      stagedRelativeRoot,
      expectedPackageFiles: inventoryByRoot.get(stagedRelativeRoot),
    };
  });
}

function readStagedPackageInventories(deliveryRoot, packageManifest) {
  if (!Array.isArray(packageManifest.files) || packageManifest.files.length === 0) {
    throw new Error('OFSTD assembled package manifest 缺少 files');
  }
  const manifestPath = resolve(deliveryRoot, 'manifest.json');
  if (!existsSync(manifestPath)) throw new Error('OFSTD staged package delivery manifest missing: manifest.json');
  const deliveryManifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  if (!Array.isArray(deliveryManifest.files) || deliveryManifest.files.length === 0) {
    throw new Error('OFSTD staged package delivery manifest 缺少 exact files inventory');
  }
  const deliveryRecords = new Map();
  for (const record of deliveryManifest.files) {
    if (!record || typeof record !== 'object' || Array.isArray(record)) {
      throw new Error('OFSTD staged package delivery manifest record 必须是对象');
    }
    const path = normalizePackageRelativePath(record.path);
    if (deliveryRecords.has(path)) throw new Error(`OFSTD staged package delivery manifest 路径重复：${path}`);
    deliveryRecords.set(path, record);
    if (stagedPackageRoots.some((root) => path.startsWith(`${root}/`))) {
      validateStagedDeliveryRecord(deliveryRoot, path, record);
    }
  }
  const deliveryPaths = new Set(deliveryRecords.keys());
  const tsEntries = packageManifest.files.map((entry) => normalizePackageRelativePath(entry));
  const jsEntries = buildStagedPackageManifest(packageManifest, 'js').files.map((entry) => normalizePackageRelativePath(entry));
  return new Map(stagedPackageRoots.map((stagedRelativeRoot) => {
    const isJsRoot = stagedRelativeRoot === 'modules/foundation/js';
    const packageEntries = isJsRoot ? jsEntries : tsEntries;
    const prefix = `${stagedRelativeRoot}/`;
    if (!deliveryPaths.has(`${prefix}package.json`)) {
      throw new Error(`OFSTD staged package delivery inventory 缺少：${stagedRelativeRoot}/package.json`);
    }
    const packageFiles = [...deliveryPaths]
      .filter((path) => path.startsWith(prefix))
      .map((path) => path.slice(prefix.length))
      .filter((path) => path !== 'package.json'
        && (!isJsRoot || !isTypeScriptOrDeclaration(path))
        && packageEntries.some((entry) => path === entry || path.startsWith(`${entry}/`)))
      .sort();
    for (const entry of packageEntries) {
      if (!packageFiles.some((path) => path === entry || path.startsWith(`${entry}/`))) {
        throw new Error(`OFSTD staged package delivery inventory 缺少 files 路径：${stagedRelativeRoot}/${entry}`);
      }
    }
    return [stagedRelativeRoot, packageFiles];
  }));
}

function assertStagedPackageRoot(deliveryRoot, stagedRelativeRoot) {
  assertOrdinaryDirectoryChain(deliveryRoot, stagedRelativeRoot.split('/'), {
    context: 'OFSTD staged package root 祖先',
    rootLabel: 'deliveryRoot',
  });
}

function assertOrdinaryDirectoryChain(root, segments, { context, rootLabel }) {
  let current = resolve(root);
  for (const [index, segment] of [null, ...segments].entries()) {
    if (segment !== null) current = resolve(current, segment);
    const label = index === 0 ? rootLabel : `${rootLabel}/${segments.slice(0, index).join('/')}`;
    let stat;
    try {
      stat = lstatSync(current);
    } catch (error) {
      if (error?.code === 'ENOENT') throw new Error(`${context} missing: ${label}`);
      throw error;
    }
    if (!stat.isDirectory() || stat.isSymbolicLink()) {
      throw new Error(`${context}必须是普通目录且非 symlink/junction：${label}`);
    }
  }
  return current;
}

function assertOrdinaryFile(path, label) {
  let stat;
  try {
    stat = lstatSync(path);
  } catch (error) {
    if (error?.code === 'ENOENT') throw new Error(`${label} missing`);
    throw error;
  }
  if (!stat.isFile() || stat.isSymbolicLink()) {
    throw new Error(`${label} 必须是普通文件且非 symlink/junction`);
  }
}

function validateStagedDeliveryRecord(deliveryRoot, path, record) {
  if (!Number.isSafeInteger(record.bytes) || record.bytes < 0) {
    throw new Error(`OFSTD staged package delivery manifest bytes 非法：${path}`);
  }
  if (typeof record.sha256 !== 'string' || !/^[0-9a-f]{64}$/u.test(record.sha256)) {
    throw new Error(`OFSTD staged package delivery manifest sha256 非法：${path}`);
  }
  const artifactPath = resolvePackagePath(deliveryRoot, path);
  assertOrdinaryFile(artifactPath, `OFSTD staged package delivery artifact: ${path}`);
  const content = readFileSync(artifactPath);
  if (content.length !== record.bytes) {
    throw new Error(`OFSTD staged package delivery manifest bytes 漂移：${path}; expected=${record.bytes}; actual=${content.length}`);
  }
  const actualSha256 = createHash('sha256').update(content).digest('hex');
  if (actualSha256 !== record.sha256) {
    throw new Error(`OFSTD staged package delivery manifest sha256 漂移：${path}; expected=${record.sha256}; actual=${actualSha256}`);
  }
}

function assertSamePackageFiles(actual, expected, label) {
  if (JSON.stringify(actual) === JSON.stringify(expected)) return;
  const actualSet = new Set(actual);
  const expectedSet = new Set(expected);
  const missing = expected.filter((path) => !actualSet.has(path));
  const extra = actual.filter((path) => !expectedSet.has(path));
  throw new Error(`OFSTD staged package files drift: ${label}; missing=[${missing.join(', ')}]; extra=[${extra.join(', ')}]`);
}

function readStagedManifest(stagedRoot, canonicalManifest, stagedRelativeRoot) {
  const manifestPath = resolve(stagedRoot, 'package.json');
  assertOrdinaryFile(manifestPath, `OFSTD staged package manifest: ${stagedRelativeRoot}/package.json`);
  const stagedManifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  if (!isEquivalentPackageManifest(stagedManifest, canonicalManifest)) {
    throw new Error(`OFSTD staged package manifest drift: ${stagedRelativeRoot}/package.json`);
  }
  return stagedManifest;
}

function isEquivalentPackageManifest(actual, expected) {
  return isDeepStrictEqual(actual, expected)
    && ['exports', 'imports'].every((field) => JSON.stringify(actual[field]) === JSON.stringify(expected[field]));
}

function collectManifestFiles(packageRoot, manifest) {
  if (!Array.isArray(manifest.files) || manifest.files.length === 0) {
    throw new Error('OFSTD assembled package manifest 缺少 files');
  }
  const files = new Set();
  for (const entry of manifest.files) {
    const normalizedEntry = normalizePackageRelativePath(entry);
    collectPackageTree(packageRoot, resolvePackagePath(packageRoot, normalizedEntry), files);
  }
  return [...files].sort();
}

function collectPackageTree(packageRoot, path, files) {
  if (!existsSync(path)) throw new Error(`OFSTD assembled package 缺少 files 路径：${relative(packageRoot, path)}`);
  const stats = lstatSync(path);
  if (stats.isSymbolicLink()) throw new Error(`OFSTD assembled package 不允许 symlink：${relative(packageRoot, path)}`);
  if (stats.isDirectory()) {
    for (const entry of readdirSync(path).sort()) collectPackageTree(packageRoot, resolve(path, entry), files);
    return;
  }
  if (!stats.isFile()) throw new Error(`OFSTD assembled package 路径类型非法：${relative(packageRoot, path)}`);
  files.add(relative(packageRoot, path).split(sep).join('/'));
}

function collectExportTargets(exportsMap, targets = new Set()) {
  if (typeof exportsMap === 'string') {
    if (!exportsMap.startsWith('./')) throw new Error(`OFSTD package export 必须是相对路径：${exportsMap}`);
    targets.add(normalizePackageRelativePath(exportsMap));
  } else if (Array.isArray(exportsMap)) {
    for (const entry of exportsMap) collectExportTargets(entry, targets);
  } else if (exportsMap && typeof exportsMap === 'object') {
    for (const entry of Object.values(exportsMap)) collectExportTargets(entry, targets);
  }
  return [...targets].sort();
}

function requirePackagePath(packageRoot, path) {
  const normalizedPath = normalizePackageRelativePath(path);
  resolvePackagePath(packageRoot, normalizedPath);
  const segments = normalizedPath.split('/');
  let current = resolve(packageRoot);
  for (const [index, segment] of segments.entries()) {
    current = resolve(current, segment);
    if (!existsSync(current)) throw new Error(`OFSTD assembled package export missing: ${path}`);
    const stats = lstatSync(current);
    if (stats.isSymbolicLink()) {
      throw new Error(`OFSTD assembled package export 不允许 symlink/junction：${path}`);
    }
    const isTarget = index === segments.length - 1;
    if (!isTarget && !stats.isDirectory()) {
      throw new Error(`OFSTD assembled package export 父级必须是普通目录：${path}`);
    }
    if (isTarget && !stats.isFile()) {
      throw new Error(`OFSTD assembled package export 必须是普通文件：${path}`);
    }
  }
}

function resolvePackagePath(packageRoot, relativePath) {
  const normalizedPath = normalizePackageRelativePath(relativePath);
  const resolvedRoot = resolve(packageRoot);
  const candidate = resolve(resolvedRoot, ...normalizedPath.split('/'));
  const pathFromRoot = relative(resolvedRoot, candidate);
  if (!pathFromRoot || pathFromRoot.startsWith('..') || isAbsolute(pathFromRoot)) {
    throw new Error(`OFSTD package path escapes package root: ${relativePath}`);
  }
  return candidate;
}

function normalizePackageRelativePath(value) {
  if (typeof value !== 'string' || value.length === 0 || value.includes('\\') || isAbsolute(value)) {
    throw new Error(`OFSTD package path must be relative: ${value}`);
  }
  const normalized = value.startsWith('./') ? value.slice(2) : value;
  const segments = normalized.replace(/\/+$/u, '').split('/');
  if (segments.some((segment) => segment.length === 0 || segment === '.' || segment === '..')) {
    throw new Error(`OFSTD package path is invalid: ${value}`);
  }
  return segments.join('/');
}
