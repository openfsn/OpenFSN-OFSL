import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { relative, resolve } from 'node:path';

import { resolveOfslLayoutPath } from '../../../scripts/lib/ofsl-output-layout.mjs';
import { findOfslPackage } from '../../../scripts/lib/ofsl-package-plan-loader.mjs';
import { npmArtifactFileName } from '../../../scripts/sdk/sdk-packages.mjs';
import { assertIndependentInstallManifest } from '../../build/check-independent-install.mjs';
import { readNpmPackageMetadata } from '../../../scripts/release/lib/npm-package-metadata.mjs';
import { normalizeWasmExportName, parseWasmBinaryExports, parseWasmExports, sortKeysDeep } from '../../../scripts/release/lib/release-utils.mjs';
import { normalizeSnapshotPath, REQUIRED_SNAPSHOT_SCOPE } from './reproducible-build-model.mjs';

const SNAPSHOT_HASH_PATTERN = /^[0-9a-f]{64}$/;

const ROOTS = Object.freeze({
  ir: ['ofsl/ir'], idl: ['ofsl/idl'], headers: ['cpp/c_api', 'cpp/runtime'],
  glue: ['dist/wasm'], sdk: ['dist/ts', 'dist/cpp_sdk', 'dist/sdk'],
  exports: ['dist/wasm'], artifacts: ['dist/_artifacts'],
});

function ordinaryPath(path) {
  const stat = lstatSync(path);
  const actual = resolve(realpathSync.native(path));
  const expected = resolve(path);
  const matches = process.platform === 'win32' ? actual.toLowerCase() === expected.toLowerCase() : actual === expected;
  if (stat.isSymbolicLink() || !matches) {
    throw new Error(`snapshot 路径不得是链接：${path}`);
  }
  return stat;
}

function walkFiles(root, callback) {
  if (!existsSync(root)) return;
  if (!ordinaryPath(root).isDirectory()) throw new Error(`snapshot root 不是目录：${root}`);
  for (const entry of readdirSync(root, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const path = resolve(root, entry.name);
    const stat = ordinaryPath(path);
    if (stat.isDirectory()) walkFiles(path, callback);
    else if (stat.isFile()) callback(path);
    else throw new Error(`snapshot 路径不是普通文件：${path}`);
  }
}

function included(scope, path) {
  const lower = path.toLowerCase();
  const extension = lower.endsWith('.d.ts') ? '.d.ts' : lower.slice(lower.lastIndexOf('.'));
  if (scope === 'ir' || scope === 'idl') return extension === '.json';
  if (scope === 'headers') return ['.h', '.hpp', '.inc'].includes(extension);
  if (scope === 'glue') return extension === '.js';
  if (scope === 'exports') return extension === '.wasm' || lower.endsWith('exports.cmake') || extension === '.json';
  return scope === 'sdk' || (scope === 'artifacts' && lower.endsWith('.tgz'));
}

function hashFile(path, logicalPath, profile) {
  let bytes = readFileSync(path);
  const prefix = `dist/sdk/modules/${profile}/`;
  const subpath = logicalPath.startsWith(prefix) ? logicalPath.slice(prefix.length) : null;
  if (['manifest.json', 'consumer/consumer-manifest.json', 'consumer/native-assets.json'].includes(subpath)) {
    let value;
    try { value = JSON.parse(bytes.toString('utf8')); } catch (error) {
      throw new Error(`manifest 不是有效 JSON，禁止 normalization：${logicalPath}：${error.message}`);
    }
    delete value.generatedAt;
    if (subpath === 'manifest.json' && Array.isArray(value.files)) {
      for (const file of value.files) {
        if (['manifest.json', 'consumer/consumer-manifest.json', 'consumer/native-assets.json'].includes(file.path)) {
          file.sha256 = '__generated-metadata-reference__';
        }
      }
    }
    if (subpath === 'consumer/consumer-manifest.json') {
      for (const asset of value.assets ?? []) if (asset.path === 'manifest.json') asset.sha256 = '__generated-metadata-reference__';
    }
    bytes = Buffer.from(`${JSON.stringify(sortKeysDeep(value))}\n`, 'utf8');
  }
  return createHash('sha256').update(bytes).digest('hex');
}

function packageIdentities(sourceRoot, packagePlan, profile) {
  const own = JSON.parse(readFileSync(resolve(sourceRoot, 'packages/codegen-kit/package.json'), 'utf8'));
  if (own.name !== '@openfsn/codegen-kit' || typeof own.version !== 'string' || !own.version) {
    throw new Error('codegen-kit Source 包身份无效');
  }
  return [own, ...['support:runtime', 'support:consumer-kit', `composition:${profile}`]
    .map((id) => findOfslPackage(packagePlan, id))];
}

function unitDirectories(path) {
  if (!existsSync(path)) return [];
  if (!ordinaryPath(path).isDirectory()) throw new Error(`unit 根不是目录：${path}`);
  return readdirSync(path, { withFileTypes: true }).filter((entry) => {
    ordinaryPath(resolve(path, entry.name));
    return entry.isDirectory();
  }).map((entry) => entry.name).sort();
}

export function collectSnapshot(sourceRoot, { layout, packagePlan, releaseUnits, profile = 'ofstd' } = {}) {
  if (!layout || resolve(layout.paths.sourceRoot) !== resolve(sourceRoot) || layout.paths.mode !== 'release'
      || layout.paths.version !== packagePlan?.suiteVersion) throw new Error('snapshot Source、release layout 与包计划不一致');
  const files = [];
  const seen = new Set();
  const reasons = [];
  for (const scope of REQUIRED_SNAPSHOT_SCOPE) for (const logicalRoot of ROOTS[scope]) {
    const root = resolveOfslLayoutPath(layout, logicalRoot);
    try {
      walkFiles(root, (path) => {
        const suffix = relative(root, path).replaceAll('\\', '/');
        const logicalPath = `${logicalRoot}/${suffix}`;
        if (!included(scope, logicalPath) || seen.has(logicalPath)) return;
        seen.add(logicalPath);
        files.push({ scope, path: logicalPath, sha256: hashFile(path, logicalPath, profile) });
      });
    } catch (error) { reasons.push(`${scope} snapshot 失败：${error.message}`); }
  }
  const unitRoots = ['dist/wasm', 'dist/ts', 'dist/cpp_sdk', `dist/sdk/modules/${profile}/modules`];
  const unitSets = [];
  for (const logicalRoot of unitRoots) {
    try {
      const units = unitDirectories(resolveOfslLayoutPath(layout, logicalRoot));
      unitSets.push(units);
      const check = compareReleaseUnitSets(units, releaseUnits);
      if (check.status !== 'GO') reasons.push(`${logicalRoot} contract unit 集合不符：${check.reasons.join('；')}`);
    } catch (error) { reasons.push(`${logicalRoot} unit 采集失败：${error.message}`); }
  }
  for (const name of ['manifest.json', 'consumer/consumer-manifest.json', 'consumer/native-assets.json']) {
    const logicalPath = `dist/sdk/modules/${profile}/${name}`;
    if (!seen.has(logicalPath)) reasons.push(`缺少必需交付文件：${logicalPath}`);
  }
  for (const identity of packageIdentities(sourceRoot, packagePlan, profile)) {
    const name = npmArtifactFileName(identity.name, identity.version);
    const logicalPath = `dist/_artifacts/${name}`;
    const physical = resolveOfslLayoutPath(layout, logicalPath);
    if (!seen.has(logicalPath)) { reasons.push(`缺少必需交付文件：${logicalPath}`); continue; }
    try {
      const manifest = readNpmPackageMetadata(physical).manifest;
      if (identity.name === '@openfsn/codegen-kit') {
        if (manifest.name !== identity.name || manifest.version !== identity.version
            || JSON.stringify(sortKeysDeep(manifest.dependencies ?? {})) !== JSON.stringify(sortKeysDeep(identity.dependencies ?? {}))) {
          throw new Error('codegen-kit 包身份或依赖与 Source 不一致');
        }
      } else assertIndependentInstallManifest(manifest, packagePlan, identity.name);
    } catch (error) { reasons.push(`package ${identity.name} 身份校验失败：${error.message}`); }
  }
  files.sort((a, b) => a.path.localeCompare(b.path));
  return { snapshot: { scope: [...REQUIRED_SNAPSHOT_SCOPE], files, units: unitSets[0] ?? [] }, reasons };
}

export function compareWasmExportSurface(moduleName, declared, actual) {
  const declaredList = [...new Set(declared)].sort();
  const actualList = [...new Set(actual)].sort();
  const declaredOnly = declaredList.filter((name) => !actualList.includes(name));
  const actualOnly = actualList.filter((name) => !declaredList.includes(name));
  const reason = declaredOnly.length || actualOnly.length
    ? `WASM exports.cmake 与 binary 不一致：module=${moduleName} declared=${declaredList.length} actual=${actualList.length} declaredOnly=${declaredOnly.join(',') || 'none'} actualOnly=${actualOnly.join(',') || 'none'}` : null;
  return { status: reason === null ? 'GO' : 'NO-GO', declared: declaredList, actual: actualList, declaredOnly, actualOnly, reason };
}

export function collectWasmExportSurface(sourceRoot, { layout, releaseUnits } = {}) {
  if (!layout || resolve(layout.paths.sourceRoot) !== resolve(sourceRoot)) throw new Error('WASM Source 与 layout 不一致');
  const root = resolveOfslLayoutPath(layout, 'dist/wasm');
  const surface = {};
  const reasons = [];
  let units;
  try { units = unitDirectories(root); } catch (error) { return { surface, reasons: [error.message] }; }
  const check = compareReleaseUnitSets(units, releaseUnits);
  if (check.status !== 'GO') reasons.push(`WASM contract unit 集合不符：${check.reasons.join('；')}`);
  for (const unit of units) {
    const exportsPath = resolve(root, unit, 'exports.cmake');
    const wasmPath = resolve(root, unit, `${unit}.wasm`);
    if (!existsSync(exportsPath) || !existsSync(wasmPath)) { reasons.push(`WASM exports 配对缺失：${unit}`); continue; }
    try {
      if (!ordinaryPath(exportsPath).isFile() || !ordinaryPath(wasmPath).isFile()) throw new Error('exports 输入不是普通文件');
      const declared = parseWasmExports(readFileSync(exportsPath, 'utf8')).map(normalizeWasmExportName);
      const actual = parseWasmBinaryExports(readFileSync(wasmPath)).map(normalizeWasmExportName);
      const comparison = compareWasmExportSurface(unit, declared, actual);
      surface[unit] = { declared: comparison.declared, actual: comparison.actual };
      if (comparison.reason) reasons.push(comparison.reason);
    } catch (error) { reasons.push(`WASM exports 解析失败：${unit}：${error.message}`); }
  }
  if (Object.keys(surface).length === 0) reasons.push('没有可比较的 WASM exports surface');
  return { surface, reasons };
}

export function compareReleaseUnitSets(actual, expected) {
  const reasons = [];
  if (!Array.isArray(actual) || !Array.isArray(expected)) {
    return { status: 'NO-GO', reasons: ['release unit 集合必须是数组'], missing: [], unexpected: [] };
  }
  const actualSet = new Set(actual);
  const expectedSet = new Set(expected);
  if (actual.some((unit) => typeof unit !== 'string' || unit.trim().length === 0 || unit !== unit.trim())) {
    reasons.push('snapshot/output release unit 必须是无空白的非空字符串');
  }
  if (expected.some((unit) => typeof unit !== 'string' || unit.trim().length === 0 || unit !== unit.trim())) {
    reasons.push('profile release unit 必须是无空白的非空字符串');
  }
  if (actualSet.size !== actual.length) reasons.push('snapshot/output release unit 不得重复');
  if (expectedSet.size !== expected.length) reasons.push('profile release unit 不得重复');
  const missing = [...expectedSet].filter((unit) => !actualSet.has(unit)).sort();
  const unexpected = [...actualSet].filter((unit) => !expectedSet.has(unit)).sort();
  if (missing.length > 0) reasons.push(`snapshot/output 缺少 release unit：${missing.join(', ')}`);
  if (unexpected.length > 0) reasons.push(`snapshot/output 多出 release unit：${unexpected.join(', ')}`);
  return {
    status: reasons.length === 0 ? 'GO' : 'NO-GO',
    reasons,
    missing,
    unexpected,
  };
}

function validateSnapshot(snapshot, label, requiredScope, requiredUnits) {
  const reasons = [];
  const expectedScope = Array.isArray(requiredScope) ? requiredScope : [];
  if (!snapshot || typeof snapshot !== 'object') {
    return { reasons: [`${label} snapshot 缺失或不是对象`], files: [], paths: [] };
  }
  if (!Array.isArray(snapshot.scope)) {
    reasons.push(`${label} snapshot scope 必须是数组`);
  }
  const declaredScope = Array.isArray(snapshot.scope) ? snapshot.scope : [];
  const declaredScopeSet = new Set(declaredScope);
  if (declaredScopeSet.size !== declaredScope.length) reasons.push(`${label} snapshot scope 不得重复`);
  const unknownScope = declaredScope.filter((scope) => !expectedScope.includes(scope));
  if (unknownScope.length > 0) reasons.push(`${label} snapshot scope 未登记：${unknownScope.join(', ')}`);
  const missingScope = expectedScope.filter((scope) => !declaredScopeSet.has(scope));
  if (missingScope.length > 0) reasons.push(`${label} snapshot 缺少必需 scope：${missingScope.join(', ')}`);
  if (Array.isArray(requiredUnits)) {
    const unitResult = compareReleaseUnitSets(snapshot.units, requiredUnits);
    reasons.push(...unitResult.reasons.map((reason) => `${label} ${reason}`));
  }
  if (!Array.isArray(snapshot.files) || snapshot.files.length === 0) {
    reasons.push(`${label} snapshot files 不能为空`);
    return { reasons, files: [], paths: [] };
  }

  const files = [];
  const paths = [];
  const seenPaths = new Set();
  const fileScopes = new Set();
  for (const file of snapshot.files) {
    if (!file || typeof file !== 'object') {
      reasons.push(`${label} snapshot file 必须是对象`);
      continue;
    }
    if (typeof file.scope !== 'string' || !expectedScope.includes(file.scope)) {
      reasons.push(`${label} snapshot file scope 无效：${file.scope ?? 'missing'}`);
    } else {
      fileScopes.add(file.scope);
      if (!declaredScopeSet.has(file.scope)) reasons.push(`${label} snapshot file scope 未在 scope 声明：${file.scope}`);
    }
    let path;
    try {
      path = normalizeSnapshotPath(file.path);
    } catch (error) {
      reasons.push(`${label} snapshot path 无效：${error.message}`);
      continue;
    }
    if (seenPaths.has(path)) reasons.push(`${label} snapshot path 重复：${path}`);
    seenPaths.add(path);
    if (!SNAPSHOT_HASH_PATTERN.test(file.sha256 ?? '')) {
      reasons.push(`${label} snapshot SHA-256 无效：${path}`);
    }
    files.push({ scope: file.scope, path, sha256: file.sha256 });
    paths.push(path);
  }
  const missingFileScope = expectedScope.filter((scope) => !fileScopes.has(scope));
  if (missingFileScope.length > 0) reasons.push(`${label} snapshot files 缺少必需 scope：${missingFileScope.join(', ')}`);
  return { reasons, files, paths };
}

export function compareLaneSnapshots(
  left,
  right,
  { requiredSnapshotScope = REQUIRED_SNAPSHOT_SCOPE, requiredUnits = null } = {},
) {
  const leftResult = validateSnapshot(left, 'lane-a', requiredSnapshotScope, requiredUnits);
  const rightResult = validateSnapshot(right, 'lane-b', requiredSnapshotScope, requiredUnits);
  const reasons = [...leftResult.reasons, ...rightResult.reasons];
  const leftByPath = new Map(leftResult.files.map((file) => [file.path, file]));
  const rightByPath = new Map(rightResult.files.map((file) => [file.path, file]));
  if (leftResult.reasons.length === 0 && rightResult.reasons.length === 0) {
    const missing = [...leftByPath.keys()].filter((path) => !rightByPath.has(path));
    const unexpected = [...rightByPath.keys()].filter((path) => !leftByPath.has(path));
    if (missing.length > 0) reasons.push(`snapshot 路径集合不一致，lane-b 缺少：${missing.join(', ')}`);
    if (unexpected.length > 0) reasons.push(`snapshot 路径集合不一致，lane-b 多出：${unexpected.join(', ')}`);
    for (const path of [...leftByPath.keys()].filter((item) => rightByPath.has(item))) {
      if (leftByPath.get(path).sha256 !== rightByPath.get(path).sha256) {
        reasons.push(`snapshot SHA-256 不一致：${path}`);
      }
    }
  }
  return {
    status: reasons.length === 0 ? 'GO' : 'NO-GO',
    reasons,
    paths: leftResult.paths,
  };
}
