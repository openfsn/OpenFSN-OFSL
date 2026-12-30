import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { relative, resolve, sep } from 'node:path';

import { expectedMaterializedPaths } from '../../../scripts/sdk/materialize-delivery.mjs';
import { repoRoot } from '../../../scripts/release/lib/release-utils.mjs';
import {
  assertInside,
  assertNoExternalDependencyPaths,
  assertPnpmNodeModulesLinksInside,
  collectExportPaths,
  isPackageRelativePath,
  scanFreshTree,
} from './fresh-offline-consumers-io.mjs';

const PACKAGE_RUNTIME = '@openfsn/ofsl-runtime';

export function inspectInstalledPackages({ sandboxRoot, packageSpecs, version, rootDir = repoRoot }) {
  const packages = [];
  const paths = [];
  const scan = [];
  const targets = {};
  assertPnpmNodeModulesLinksInside(sandboxRoot);
  for (const spec of packageSpecs) {
    const packageRoot = resolve(sandboxRoot, 'node_modules', ...spec.name.split('/'));
    if (!existsSync(packageRoot)) throw new Error(`fresh consumer 缺少安装包：${spec.name}`);
    assertInside(resolve(sandboxRoot, 'node_modules'), packageRoot, `${spec.name} package root`);
    const resolvedPackageRoot = realpathSync(packageRoot);
    const packageJson = readJson(resolve(packageRoot, 'package.json'));
    if (packageJson.name !== spec.name) throw new Error(`${spec.name} 安装包 name 未绑定受验 spec：${packageJson.name}`);
    const packageVersion = spec.version ?? version;
    if (packageJson.version !== packageVersion) throw new Error(`${spec.name} 安装包版本未绑定受验 spec version：${packageVersion}`);
    const expectedDependencies = spec.dependencies ?? (spec.requiresRuntime ? { [PACKAGE_RUNTIME]: version } : {});
    for (const [name, range] of Object.entries(expectedDependencies)) {
      if (packageJson.dependencies?.[name] !== range) throw new Error(`${spec.name} 安装包 dependency 未绑定受验范围：${name}@${range}`);
    }
    for (const name of Object.keys(packageJson.dependencies ?? {})) {
      if ((name.startsWith('@openfsn/ofsl-') || name === '@openfsn/ofstd') && !Object.hasOwn(expectedDependencies, name)) throw new Error(`${spec.name} 安装包包含计划外 OFSL dependency：${name}`);
    }
    const packageScan = scanFreshTree(resolvedPackageRoot, `installed-package:${spec.name}`, rootDir, {
      allowInternalSymlinksRoot: resolve(sandboxRoot, 'node_modules'),
    });
    scan.push(packageScan);
    assertNoExternalDependencyPaths(packageJson, spec.name);
    paths.push(relative(sandboxRoot, packageRoot).replaceAll(sep, '/'));
    const exportPaths = collectExportPaths(packageJson.exports);
    const entry = packageJson.main ?? exportPaths.find((path) => path.endsWith('.js')) ?? null;
    const types = packageJson.types ?? exportPaths.find((path) => path.endsWith('.d.ts')) ?? null;
    for (const path of [entry, ...exportPaths]) {
      if (!path || !isPackageRelativePath(path) || !existsSync(resolve(packageRoot, path))) throw new Error(`${spec.name} entry/exports 缺失或越界：${path}`);
    }
    if (types && (!isPackageRelativePath(types) || !existsSync(resolve(packageRoot, types)))) throw new Error(`${spec.name} types 缺失或越界：${types}`);
    packages.push({
      name: spec.name,
      module: spec.module ?? null,
      target: spec.target,
      version: packageJson.version,
      entry,
      types,
      typesRequired: Boolean(spec.module) || spec.name === '@openfsn/ofsl-runtime',
      requiresRuntime: Boolean(spec.requiresRuntime),
      runtimeDependency: packageJson.dependencies?.[PACKAGE_RUNTIME] ?? null,
      dependencies: Object.fromEntries(Object.entries(packageJson.dependencies ?? {}).filter(([name]) => name.startsWith('@openfsn/ofsl-') || name === '@openfsn/ofstd')),
    });
    if (spec.module && spec.target) targets[spec.target] = 'passed';
  }
  return { packages, paths, scan, targets };
}

export function validateDeliverySurfaces({ deliveryRoot, configuration, rootDir = repoRoot, generatedRoot = null }) {
  const failures = [];
  const requiredPaths = expectedMaterializedPaths({
    moduleNames: configuration.contractUnits,
    rootDir,
    ...(generatedRoot ? { generatedRoot } : {}),
  });
  const surfaces = [...new Set(requiredPaths.map((path) => /^modules\/[^/]+\/([^/]+)\//.exec(path)?.[1]).filter(Boolean))].sort();
  const paths = [];
  for (const surface of surfaces) {
    const entries = requiredPaths.filter((path) => path.includes(`/${surface}/`));
    if (entries.length === 0) failures.push(`active delivery surface 无 registry 路径：${surface}`);
    for (const entry of entries) {
      const absolutePath = resolve(deliveryRoot, entry);
      if (!existsSync(absolutePath)) failures.push(`delivery surface 文件缺失：${entry}`);
      else {
        try {
          assertInside(deliveryRoot, absolutePath, 'delivery surface');
        } catch (error) {
          failures.push(error.message);
        }
      }
      paths.push(relative(resolve(deliveryRoot, '..'), absolutePath).replaceAll(sep, '/'));
    }
  }
  const manifestFiles = readJson(resolve(deliveryRoot, 'manifest.json')).files ?? [];
  const manifestSet = new Set(manifestFiles.map((item) => item.path));
  for (const entry of requiredPaths) if (!manifestSet.has(entry)) failures.push(`delivery surface 未登记：${entry}`);
  return { failures: [...new Set(failures)], surfaces, paths };
}

function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}
