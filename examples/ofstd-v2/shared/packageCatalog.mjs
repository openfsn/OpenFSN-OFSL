import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

class PackageCatalogError extends Error {}

function readJson(filePath, label) {
  if (!existsSync(filePath)) throw new PackageCatalogError(`缺少${label}：${filePath}`);
  try {
    return JSON.parse(readFileSync(filePath, 'utf8'));
  } catch (error) {
    throw new PackageCatalogError(`${label}不是有效 JSON：${error instanceof Error ? error.message : String(error)}`);
  }
}

function packageRowForUnit(packages, unit) {
  const candidates = packages.filter((row) => row?.kind === 'npm' && row.module === unit);
  const row = candidates.find((candidate) => unit === 'foundation'
    ? !candidate.target
    : candidate.target === 'ts');
  if (!row) throw new PackageCatalogError(`consumer manifest 缺少 unit package：${unit}`);
  if (!row.artifact?.exists || typeof row.artifact.path !== 'string') {
    throw new PackageCatalogError(`正式 artifact 不可用：${row.name}`);
  }
  return row;
}

function supportRow(packages) {
  const row = packages.find((candidate) => candidate?.kind === 'npm'
    && !candidate.module
    && candidate.name?.split('/').at(-1) === 'ofsl-runtime');
  if (!row?.artifact?.exists || typeof row.artifact.path !== 'string') {
    throw new PackageCatalogError('consumer manifest 缺少 runtime artifact');
  }
  return row;
}

export function readPackageCatalog(rootDir) {
  const root = resolve(rootDir);
  const registry = readJson(resolve(root, 'ofsl/registry/modules.json'), '模块 registry');
  const manifest = readJson(resolve(root, 'dist/sdk/consumer/consumer-manifest.json'), 'consumer manifest');
  const units = registry.sdkCompositions?.ofstd?.contractUnits;
  if (!Array.isArray(units) || units.length === 0) {
    throw new PackageCatalogError('registry 缺少 OFSTD contractUnits');
  }
  if (!Array.isArray(manifest.packages)) throw new PackageCatalogError('consumer manifest 缺少 packages');
  const modules = registry.modules ?? {};
  const packages = units.map((unit) => {
    const row = packageRowForUnit(manifest.packages, unit);
    const packageName = row.name;
    const shortName = packageName.split('/').at(-1);
    if (!shortName) throw new PackageCatalogError(`package 名称无效：${packageName}`);
    const module = modules[unit] ?? manifest.modules?.find((candidate) => candidate.id === unit);
    return {
      unit,
      packageName,
      shortName,
      surface: module?.sdkSurface ?? null,
      version: row.version,
      artifact: resolve(root, row.artifact.path),
      packageDirectory: resolve(root, 'examples/ofstd-v2/packages/@openfsn', shortName),
    };
  });
  return {
    root,
    units: packages,
    runtime: (() => {
      const row = supportRow(manifest.packages);
      return { name: row.name, version: row.version, artifact: resolve(root, row.artifact.path) };
    })(),
  };
}

export { PackageCatalogError };
