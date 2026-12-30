import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { isValidSemVer, repoRoot } from '../../lib/ofsl-contract-utils.mjs';
import { satisfiesSemVerRange } from '../../lib/ofsl-semver.mjs';
import { ofslNpmDependencies } from '../../lib/ofsl-package-plan-loader.mjs';

// 集中生成模块级元数据，避免主上下文组装器继续膨胀。
export function buildTsSdkPackageDependencies(familyValueBindings, generatedPackageName, packagePlan, descriptor) {
  if (packagePlan) return Object.entries(ofslNpmDependencies(packagePlan, descriptor)).map(([name, range], index, dependencies) => ({
    name, range, separator: index === dependencies.length - 1 ? '' : ',',
  }));
  const additionalDependencies = [...new Set(
    familyValueBindings
      .map((binding) => binding.tsModuleSpecifier)
      .filter((specifier) => specifier && specifier !== generatedPackageName),
  )].sort();
  return [
    '@openfsn/ofsl-runtime',
    ...additionalDependencies,
  ].map((name, index, dependencies) => ({
    name,
    separator: index === dependencies.length - 1 ? '' : ',',
  }));
}

export function resolveTsSdkTypeScriptVersion(packageManifest, failures) {
  const versionRange = packageManifest?.devDependencies?.typescript;
  const version = typeof versionRange === 'string' ? versionRange.replace(/^[~^]/u, '') : '';
  if (!isValidSemVer(version)) {
    failures.push('package.json devDependencies.typescript 必须是精确 SemVer 或 ^/~ SemVer 范围');
    return undefined;
  }
  return versionRange;
}

export function requireTsSdkTypeScriptVersionRange(packageRoot = repoRoot) {
  const manifestPath = resolve(packageRoot, 'package.json');
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  const failures = [];
  const range = resolveTsSdkTypeScriptVersion(manifest, failures);
  if (!range) throw new Error(failures.join('；'));
  return range;
}

export function satisfiesTsSdkTypeScriptRange(version, versionRange) {
  return satisfiesSemVerRange(version, versionRange);
}

export function isTsSdkTypeScriptVersionCompatible(version, packageRoot = repoRoot) {
  return satisfiesTsSdkTypeScriptRange(version, requireTsSdkTypeScriptVersionRange(packageRoot));
}

export function resolveWasmAssetMetadata(moduleName, modulesRegistry) {
  const configured = modulesRegistry?.modules?.[moduleName]?.binaryUnit;
  const wasmBinaryUnit = typeof configured === 'string' && configured.length > 0 ? configured : moduleName;
  return {
    wasmBinaryUnit,
    wasmAssetName: wasmBinaryUnit,
  };
}

export function listModuleCoreSourceFiles(moduleName, failures) {
  const coreDir = resolve(repoRoot, 'cpp/core', moduleName);
  if (!existsSync(coreDir)) {
    failures.push(`cpp/core/${moduleName}: C++ Core directory does not exist`);
    return [];
  }
  const sources = readdirSync(coreDir)
    .filter((entry) => entry.endsWith('.cpp'))
    .sort();
  if (sources.length === 0) {
    failures.push(`cpp/core/${moduleName}: no C++ Core .cpp sources found`);
  }
  return sources;
}

export function formatCoreSourceEntries(coreSourceFiles, moduleName) {
  if (coreSourceFiles.length === 0) {
    return '';
  }
  return `${coreSourceFiles.map((source) => `        "cpp/core/${moduleName}/${source}",`).join('\n')}\r`;
}
