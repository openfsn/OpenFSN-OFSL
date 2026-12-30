const composedOfstdPackageName = '@openfsn/ofstd';

export function buildStagedPackageManifest(packageJson, packageKind, { apiPath = 'docs/api/base.api.json', unitProjection = false } = {}) {
  if (packageKind !== 'ts' && packageKind !== 'js') {
    throw new TypeError(`不支持的 staged package 类型：${packageKind}`);
  }
  validatePackageManifestTargets(packageJson);
  if (packageJson.name === composedOfstdPackageName && !unitProjection) {
    if (packageKind === 'ts') return packageJson;
    // @openfsn/ofstd 的 JS staged 包剥离 types/openfsn-src 与 .ts/.d.ts，保持 js/ 槽位纯净。
    const manifest = { ...packageJson };
    if (manifest.exports !== undefined) manifest.exports = transformExports(manifest.exports, packageKind);
    delete manifest.types;
    if (Array.isArray(manifest.files)) {
      manifest.files = [...new Set(manifest.files
        .map(normalizePackageFileEntry)
        .filter((entry) => !isTypeScriptSource(entry) && !isDeclarationFile(entry)))];
    }
    return manifest;
  }
  if (packageJson.name === composedOfstdPackageName && unitProjection) {
    // foundation 单元沿用包身份，但不宣称已物化其他 OFSTD 单元。
    packageJson = { ...packageJson,
      exports: Object.fromEntries(Object.entries(packageJson.exports ?? {}).filter(([, value]) => !hasCompositionUnitTarget(value))),
      files: packageJson.files?.filter((entry) => normalizePackageFileEntry(entry).replace(/\/$/u, '') !== 'units'),
    };
  }
  const apiDirectory = packageApiDirectory(apiPath);

  const manifest = { ...packageJson };
  if (packageKind === 'ts') {
    for (const field of ['main', 'types']) {
      if (manifest[field] !== undefined) manifest[field] = mapTsTarget(manifest[field], field);
    }
    if (manifest.exports !== undefined) {
      const apiExport = configuredApiExport(manifest.exports, apiPath);
      manifest.exports = transformExports(manifest.exports, packageKind);
      if (apiExport !== undefined) manifest.exports['./api'] = apiExport;
    }
    if (Array.isArray(manifest.files)) manifest.files = mapTsFileEntries(manifest.files, apiDirectory);
    return manifest;
  }

  if (manifest.exports !== undefined) manifest.exports = transformExports(manifest.exports, packageKind);
  delete manifest.types;
  if (Array.isArray(manifest.files)) {
    manifest.files = [...new Set(manifest.files
      .map(normalizePackageFileEntry)
      .filter((entry) => !isTypeScriptSource(entry) && !isDeclarationFile(entry)))];
  }
  return manifest;
}

function hasCompositionUnitTarget(value) {
  if (typeof value === 'string') return value.startsWith('./units/');
  return value && typeof value === 'object' && Object.values(value).some(hasCompositionUnitTarget);
}

function configuredApiExport(exportsMap, apiPath) {
  const target = exportsMap?.['./api'];
  if (target === undefined) return undefined;
  const expected = `./${apiPath}`;
  if (target !== expected) {
    throw new Error(`package.json exports["./api"] 必须与产品配置 api 一致：${expected}`);
  }
  return target;
}

function validatePackageManifestTargets(packageJson) {
  if (!packageJson || typeof packageJson !== 'object' || Array.isArray(packageJson)) {
    throw new TypeError('package.json 必须是对象');
  }
  for (const field of ['main', 'types']) {
    if (packageJson[field] !== undefined) normalizePackageTarget(packageJson[field], field);
  }
  if (packageJson.exports !== undefined) validateExports(packageJson.exports);
  if (packageJson.files !== undefined) {
    if (!Array.isArray(packageJson.files)) throw new TypeError('package.json files 必须是数组');
    for (const entry of packageJson.files) normalizePackageFileEntry(entry);
  }
}

function validateExports(value, label = 'exports') {
  if (typeof value === 'string') {
    normalizePackageTarget(value, label);
    return;
  }
  if (Array.isArray(value)) {
    if (value.length === 0) throw new Error(`${label} 不得为空`);
    value.forEach((entry, index) => validateExports(entry, `${label}[${index}]`));
    return;
  }
  if (!value || typeof value !== 'object') throw new TypeError(`${label} 必须是 package-relative target`);
  const entries = Object.entries(value);
  if (entries.length === 0) throw new Error(`${label} map 不得为空`);
  const subpathMap = classifyExportsMap(entries, label);
  for (const [key, entry] of entries) {
    if (subpathMap) validateSubpathKey(key, label);
    validateExports(entry, `${label}.${key}`);
  }
}

function mapTsFileEntries(entries, apiDirectory) {
  return [...new Set(entries.flatMap((entry) => {
    const relativePath = normalizePackageFileEntry(entry);
    if (relativePath === 'owners' || relativePath === 'owners/') return ['src/owners', 'dist/owners'];
    if (relativePath === apiDirectory || relativePath === `${apiDirectory}/`) return [relativePath];
    return [mapTsTarget(`./${relativePath}`, 'files').slice(2)];
  }))];
}

function packageApiDirectory(apiPath) {
  if (typeof apiPath !== 'string' || apiPath.length === 0 || apiPath.includes('\\')) {
    throw new TypeError('API 路径必须是包内相对 POSIX 路径');
  }
  const segments = apiPath.split('/');
  if (segments.some((segment) => (
    segment.length === 0 || segment === '.' || segment === '..' || segment.includes(':')
  ))) {
    throw new TypeError('API 路径必须是包内相对路径');
  }
  return segments.length > 1 ? segments.slice(0, -1).join('/') : apiPath;
}

function transformExports(value, packageKind) {
  if (typeof value === 'string') return packageKind === 'ts' ? mapTsTarget(value, 'exports') : value;
  if (Array.isArray(value)) return value.map((entry) => transformExports(entry, packageKind));
  const entries = Object.entries(value);
  const subpathMap = classifyExportsMap(entries, 'exports');
  const transformed = Object.fromEntries(entries
    .filter(([key]) => !(packageKind === 'js' && !subpathMap && (key === 'openfsn-src' || key === 'types')))
    .map(([key, entry]) => [key, transformExports(entry, packageKind)]));
  if (Object.keys(transformed).length === 0) {
    throw new Error(entries.some(([key]) => key === 'openfsn-src')
      ? 'JS exports 移除 openfsn-src 后不得为空'
      : 'JS exports 移除 types 后不得为空');
  }
  return transformed;
}

function classifyExportsMap(entries, label) {
  if (entries.length === 0) throw new Error(`${label} map 不得为空`);
  const flags = entries.map(([key]) => isSubpathKey(key));
  if (flags.some(Boolean) && flags.some((isSubpath) => !isSubpath)) {
    throw new Error(`${label} 不得混合 subpath 与 condition 键`);
  }
  return flags.every(Boolean);
}

function isSubpathKey(key) {
  return key === '.' || key.startsWith('./');
}

function validateSubpathKey(key, label) {
  if (key === '.') return;
  normalizePackageTarget(key, `${label} subpath`);
}

function mapTsTarget(target, field) {
  const relativeTarget = normalizePackageTarget(target, field);
  if (relativeTarget === 'package.json') return target;
  if (relativeTarget === 'metadata/permission-catalog' || relativeTarget.startsWith('metadata/permission-catalog/')) return target;
  const packageSide = isTypeScriptSource(relativeTarget) ? 'src' : 'dist';
  return `./${packageSide}/${relativeTarget}`;
}

function normalizePackageTarget(target, field) {
  if (typeof target !== 'string' || !target.startsWith('./') || target.includes('\\')) {
    throw new Error(`${field} 必须是 canonical package-relative 路径`);
  }
  const relativePath = target.slice(2);
  if (!relativePath || relativePath.includes(':') || relativePath.includes('?')
      || relativePath.includes('#') || relativePath.includes('\0')) {
    throw new Error(`${field} package-relative 路径非法`);
  }
  const segments = relativePath.split('/');
  if (segments.some((segment) => !segment || segment === '.' || segment === '..')) {
    throw new Error(`${field} package-relative 路径非法`);
  }
  return segments.join('/');
}

function normalizePackageFileEntry(entry) {
  if (typeof entry !== 'string' || entry.includes('\\')) {
    throw new Error('files 必须是 canonical package-relative 路径');
  }
  const withPrefix = entry.startsWith('./');
  const relativePath = withPrefix ? entry.slice(2) : entry;
  const allowTrailingSlash = relativePath.endsWith('/');
  const pathBody = allowTrailingSlash ? relativePath.slice(0, -1) : relativePath;
  if (!pathBody || pathBody.includes(':') || pathBody.includes('?')
      || pathBody.includes('#') || pathBody.includes('\0')) {
    throw new Error('files package-relative 路径非法');
  }
  const segments = pathBody.split('/');
  if (segments.some((segment) => !segment || segment === '.' || segment === '..' || segment.includes('*'))) {
    throw new Error('files package-relative 路径非法');
  }
  return `${segments.join('/')}${allowTrailingSlash ? '/' : ''}`;
}

function isTypeScriptSource(path) {
  return path.endsWith('.ts') && !path.endsWith('.d.ts');
}

function isDeclarationFile(path) {
  return path.endsWith('.d.ts');
}
