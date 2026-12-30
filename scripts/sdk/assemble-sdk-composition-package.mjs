#!/usr/bin/env node
// SDK composition 只组装已生成包装层与 WASM 制品，禁止复制 Core 或形成第二实现真源。
import {
  copyFileSync,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { loadModulesRegistry, resolveModuleBinaryUnit } from '../generator/load-sdk-targets.mjs';
import { resolveOfslOutputLayout } from '../lib/ofsl-output-layout.mjs';
import { sdkCompositionTsPackage } from './sdk-packages.mjs';
import { copyPermissionCatalogs, permissionCatalogDirectory } from './permission-catalog-delivery.mjs';
import { findOfslPackage, loadOfslPackagePlan, ofslNpmDependencies } from '../lib/ofsl-package-plan-loader.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

// 既有组合包只允许补齐同一配置派生的公共入口；已有错误值必须拒绝。
export function deriveSdkCompositionPackageMetadata(bytes, { apiPath }) {
  const manifest = JSON.parse(bytes);
  const exports = compositionApiExports(manifest.exports, apiPath);
  if (Object.hasOwn(manifest.exports, './api')) return bytes;
  return Buffer.from(`${JSON.stringify({ ...manifest, exports }, null, 2)}\n`);
}

function compositionApiExports(exports, apiPath) {
  packageApiFilesEntry(apiPath);
  if (!exports || typeof exports !== 'object' || Array.isArray(exports)) {
    throw new TypeError('composition API export 必须来自显式 exports 映射');
  }
  const expected = `./${apiPath}`;
  if (Object.hasOwn(exports, './api') && exports['./api'] !== expected) {
    throw new TypeError('composition API export 与唯一 apiPath 配置不一致');
  }
  return { ...exports, './api': expected };
}

export function assembleSdkCompositionPackage(options = {}) {
  const rootDir = resolve(options.rootDir ?? repoRoot);
  const generatedRoot = resolve(options.generatedRoot ?? resolve(rootDir, 'dist'));
  const packageLayout = resolveOfslOutputLayout({
    sourceRoot: rootDir,
    outputBaseRoot: resolve(options.outputBaseRoot ?? rootDir),
    mode: options.mode,
    candidateId: options.candidateId,
  });
  const compositionName = requireSafeName(options.compositionName);
  const registry = loadModulesRegistry({ rootDir });
  const composition = requireComposition(registry, compositionName);
  const packagePlan = options.packagePlan ?? loadOfslPackagePlan({ rootDir, config: packageLayout.config, modulesRegistry: registry });
  const packageDescriptor = findOfslPackage(packagePlan, `composition:${compositionName}`);
  const descriptor = sdkCompositionTsPackage(compositionName, {
    rootDir,
    registryRoot: rootDir,
    generatedRoot,
  });
  const units = composition.contractUnits.map((moduleName) => ({
    moduleName: requireSafeName(moduleName),
    binaryUnit: resolveModuleBinaryUnit(requireSafeName(moduleName), { rootDir }),
    sdkSurface: requireSdkSurface(registry, moduleName),
  }));
  if (units.length === 0) throw new Error(`SDK composition ${compositionName} 不得为空`);

  const sourceMetadata = units.map((unit) => readUnitMetadata(generatedRoot, unit.moduleName));
  for (const [index, metadata] of sourceMetadata.entries()) {
    const unit = findOfslPackage(packagePlan, `unit:${units[index].moduleName}`);
    if (metadata.version !== unit.version) throw new Error(`SDK composition 成员版本与包计划不符：${unit.id}`);
    if (metadata.runtimeVersion !== ofslNpmDependencies(packagePlan, unit)['@openfsn/ofsl-runtime']) {
      throw new Error(`SDK composition 成员 runtime 依赖与包计划不符：${unit.id}`);
    }
  }
  const version = packageDescriptor.version;
  const dependencies = ofslNpmDependencies(packagePlan, packageDescriptor);
  validateUnitInputs(generatedRoot, units);

  const tempParent = resolve(rootDir, 'temp');
  mkdirSync(tempParent, { recursive: true });
  const transactionRoot = mkdtempSync(resolve(tempParent, `${compositionName}-composition-assembly-`));
  const stagedRoot = resolve(transactionRoot, compositionName);
  try {
    stageComposition({
      rootDir,
      generatedRoot,
      nativeRoot: options.nativeRoot,
      packagePlan,
      stagedRoot,
      compositionName,
      composition,
      descriptor,
      units,
      version,
      dependencies,
      packageLicense: packageLayout.config.license,
      apiPath: packageLayout.config.api,
    });
    replacePackageRoot(descriptor.dir, stagedRoot, transactionRoot);
  } finally {
    rmSync(transactionRoot, { recursive: true, force: true });
  }
  return descriptor;
}

export function withTemporarySdkCompositionPackageAssembly(options = {}, callback) {
  if (typeof callback !== 'function') throw new TypeError('composition assembly callback 必须是函数');
  const rootDir = resolve(options.rootDir ?? repoRoot);
  const generatedRoot = resolve(options.generatedRoot ?? resolve(rootDir, 'dist'));
  const compositionName = requireSafeName(options.compositionName);
  const descriptor = sdkCompositionTsPackage(compositionName, {
    rootDir,
    registryRoot: rootDir,
    generatedRoot,
  });
  const tempParent = resolve(rootDir, 'temp');
  mkdirSync(tempParent, { recursive: true });
  const snapshotRoot = mkdtempSync(resolve(tempParent, `${compositionName}-composition-rollback-`));
  const snapshotPackageRoot = resolve(snapshotRoot, compositionName);
  const hadPackage = existsSync(descriptor.dir);
  if (hadPackage) {
    assertDirectoryNotLink(descriptor.dir, `composition target ${compositionName}`);
    cpSync(descriptor.dir, snapshotPackageRoot, { recursive: true, dereference: false });
  }
  try {
    const assembled = assembleSdkCompositionPackage({ ...options, rootDir, generatedRoot, compositionName });
    return callback(assembled);
  } finally {
    rmSync(descriptor.dir, { recursive: true, force: true });
    if (hadPackage) {
      mkdirSync(dirname(descriptor.dir), { recursive: true });
      renameSync(snapshotPackageRoot, descriptor.dir);
    }
    rmSync(snapshotRoot, { recursive: true, force: true });
  }
}

function stageComposition({
  rootDir,
  generatedRoot,
  nativeRoot,
  packagePlan,
  stagedRoot,
  compositionName,
  composition,
  descriptor,
  units,
  version,
  dependencies,
  packageLicense,
  apiPath,
}) {
  mkdirSync(stagedRoot, { recursive: true });
  for (const unit of units) {
    const unitTarget = resolve(stagedRoot, 'units', unit.moduleName);
    copySdkSurface(generatedRoot, unit, unitTarget);
    copyOwnerClosure(generatedRoot, unit.moduleName, unitTarget);
    copyRequiredFile(
        generatedRoot,
        `dist/wasm/${unit.binaryUnit}/${unit.binaryUnit}.js`,
        resolve(unitTarget, `${unit.binaryUnit}.wasm.js`));
    copyRequiredFile(
        generatedRoot,
        `dist/wasm/${unit.binaryUnit}/${unit.binaryUnit}.wasm`,
        resolve(unitTarget, `${unit.binaryUnit}.wasm`));
  }

  const rootUnit = units.find((unit) => unit.sdkSurface === composition.sdkSurface) ?? units[0];
  const catalogPaths = copyPermissionCatalogs({ rootDir, generatedRoot, packageRoot: stagedRoot,
    moduleNames: units.map(({ moduleName }) => moduleName), compositionName, nativeRoot, packagePlan });
  const packageJson = buildPackageJson({
    compositionName,
    composition,
    descriptor,
    units,
    rootUnit,
    version,
    dependencies,
    packageLicense,
    apiPath,
  });
  if (catalogPaths.length) packageJson.files.push(permissionCatalogDirectory);
  writeFileSync(resolve(stagedRoot, 'package.json'), `${JSON.stringify(packageJson, null, 2)}\n`, 'utf8');
}

function buildPackageJson({
  compositionName,
  composition,
  descriptor,
  units,
  rootUnit,
  version,
  dependencies,
  packageLicense,
  apiPath,
}) {
  const exports = {
    '.': exportPair(`./units/${rootUnit.moduleName}/${rootUnit.sdkSurface}`),
    [`./${rootUnit.sdkSurface}`]: exportPair(`./units/${rootUnit.moduleName}/${rootUnit.sdkSurface}`),
    [`./${rootUnit.sdkSurface}Types`]: exportPair(`./units/${rootUnit.moduleName}/${rootUnit.sdkSurface}Types`),
  };
  for (const unit of units) {
    exports[`./${unit.sdkSurface}`] = exportPair(`./units/${unit.moduleName}/${unit.sdkSurface}`);
    exports[`./${unit.sdkSurface}Types`] = exportPair(`./units/${unit.moduleName}/${unit.sdkSurface}Types`);
    exports[`./${unit.moduleName}/wasm`] = `./units/${unit.moduleName}/${unit.binaryUnit}.wasm.js`;
  }
  exports['./package.json'] = './package.json';
  return {
    name: descriptor.name,
    version,
    description: `由 OFSL 已生成契约单元组装的 ${compositionName} SDK composition；Core 仍由各单元独立持有。`,
    license: packageLicense,
    type: 'module',
    sideEffects: false,
    openfsn: {
      kind: 'lib',
      owner: 'ofsl',
      visibility: 'public',
      composition: compositionName,
      contractUnits: units.map((unit) => unit.moduleName),
      identity: composition.identity ?? null,
    },
    exports: compositionApiExports(exports, apiPath),
    files: ['units/', packageApiFilesEntry(apiPath)],
    dependencies,
  };
}

function packageApiFilesEntry(apiPath) {
  if (typeof apiPath !== 'string' || apiPath.length === 0 || apiPath.includes('\\')) {
    throw new TypeError('API 路径必须是包内相对 POSIX 路径');
  }
  const segments = apiPath.split('/');
  if (segments.some((segment) => (
    segment.length === 0 || segment === '.' || segment === '..' || segment.includes(':')
  ))) {
    throw new TypeError('API 路径必须是包内相对 POSIX 路径');
  }
  return segments.length > 1 ? segments.slice(0, -1).join('/') : apiPath;
}

function exportPair(prefix) {
  return { types: `${prefix}.d.ts`, default: `${prefix}.js` };
}

function copySdkSurface(generatedRoot, unit, targetRoot) {
  for (const suffix of ['.js', '.d.ts', 'Types.js', 'Types.d.ts']) {
    copyRequiredFile(
        generatedRoot,
        `dist/ts/${unit.moduleName}/${unit.sdkSurface}${suffix}`,
        resolve(targetRoot, `${unit.sdkSurface}${suffix}`));
  }
}

function copyOwnerClosure(generatedRoot, moduleName, targetRoot) {
  const ownersRoot = resolve(generatedRoot, 'ts', moduleName, 'owners');
  assertDirectoryNotLink(ownersRoot, `${moduleName} owners`);
  const targetOwners = resolve(targetRoot, 'owners');
  for (const entry of readdirSync(ownersRoot, { withFileTypes: true })) {
    const source = resolve(ownersRoot, entry.name);
    assertPathNotLink(source, `${moduleName} owner ${entry.name}`);
    if (entry.isDirectory()) throw new Error(`composition owner closure 不允许嵌套目录：${moduleName}/${entry.name}`);
    if (!entry.isFile() || (!entry.name.endsWith('.js') && !entry.name.endsWith('.d.ts'))) continue;
    mkdirSync(targetOwners, { recursive: true });
    copyFileSync(source, resolve(targetOwners, entry.name));
  }
}

function validateUnitInputs(generatedRoot, units) {
  for (const unit of units) {
    const packageRoot = resolve(generatedRoot, 'ts', unit.moduleName);
    const wasmRoot = resolve(generatedRoot, 'wasm', unit.binaryUnit);
    assertDirectoryNotLink(packageRoot, `${unit.moduleName} TS package`);
    assertDirectoryNotLink(wasmRoot, `${unit.binaryUnit} WASM package`);
    for (const suffix of ['.js', '.d.ts', 'Types.js', 'Types.d.ts']) {
      assertRegularFile(
          resolve(packageRoot, `${unit.sdkSurface}${suffix}`),
          `${unit.moduleName}/${unit.sdkSurface}${suffix}`);
    }
    assertDirectoryNotLink(resolve(packageRoot, 'owners'), `${unit.moduleName} owners`);
    assertRegularFile(resolve(wasmRoot, `${unit.binaryUnit}.js`), `${unit.binaryUnit}.wasm.js`);
    assertRegularFile(resolve(wasmRoot, `${unit.binaryUnit}.wasm`), `${unit.binaryUnit}.wasm`);
  }
}

function readUnitMetadata(generatedRoot, moduleName) {
  const packagePath = resolve(generatedRoot, 'ts', moduleName, 'package.json');
  assertRegularFile(packagePath, `${moduleName} package.json`);
  const packageJson = JSON.parse(readFileSync(packagePath, 'utf8'));
  if (typeof packageJson.version !== 'string' || packageJson.version === '') {
    throw new Error(`composition unit ${moduleName} 缺少 version`);
  }
  const runtimeVersion = packageJson.dependencies?.['@openfsn/ofsl-runtime'];
  if (typeof runtimeVersion !== 'string' || runtimeVersion === '') {
    throw new Error(`composition unit ${moduleName} 缺少 @openfsn/ofsl-runtime dependency`);
  }
  return { version: packageJson.version, runtimeVersion };
}

function copyRequiredFile(generatedRoot, from, target) {
  const source = from.startsWith('dist/')
    ? resolve(generatedRoot, from.slice('dist/'.length))
    : resolve(generatedRoot, from);
  assertRegularFile(source, from);
  mkdirSync(dirname(target), { recursive: true });
  copyFileSync(source, target);
}

function replacePackageRoot(packageRoot, stagedRoot, transactionRoot) {
  const backupRoot = resolve(transactionRoot, 'previous');
  const hadPackage = existsSync(packageRoot);
  if (hadPackage) {
    assertDirectoryNotLink(packageRoot, 'composition target');
    renameSync(packageRoot, backupRoot);
  }
  try {
    mkdirSync(dirname(packageRoot), { recursive: true });
    renameSync(stagedRoot, packageRoot);
  } catch (error) {
    rmSync(packageRoot, { recursive: true, force: true });
    if (hadPackage && existsSync(backupRoot)) renameSync(backupRoot, packageRoot);
    throw error;
  }
}

function assertDirectoryNotLink(path, label) {
  if (!existsSync(path)) throw new Error(`composition source missing: ${label}`);
  const stat = lstatSync(path);
  if (stat.isSymbolicLink()) throw new Error(`composition source 禁止 Junction/symlink/link：${label}`);
  if (!stat.isDirectory()) throw new Error(`composition source 必须是目录：${label}`);
}

function assertRegularFile(path, label) {
  if (!existsSync(path)) throw new Error(`composition source missing: ${label}`);
  const stat = lstatSync(path);
  if (stat.isSymbolicLink()) throw new Error(`composition source 禁止 Junction/symlink/link：${label}`);
  if (!stat.isFile()) throw new Error(`composition source 必须是普通文件：${label}`);
}

function assertPathNotLink(path, label) {
  if (lstatSync(path).isSymbolicLink()) {
    throw new Error(`composition source 禁止 Junction/symlink/link：${label}`);
  }
}

function requireComposition(registry, compositionName) {
  const composition = registry.sdkCompositions?.[compositionName];
  if (!composition || !Array.isArray(composition.contractUnits)) {
    throw new Error(`未知 SDK composition：${compositionName}`);
  }
  const packageName = composition.identity?.packageName ?? composition.packageName;
  if (typeof packageName !== 'string' || !/^@openfsn\/[a-z0-9-]+$/u.test(packageName)) {
    throw new Error(`SDK composition ${compositionName} 缺少 canonical packageName`);
  }
  return composition;
}

function requireSdkSurface(registry, moduleName) {
  const sdkSurface = registry.modules?.[moduleName]?.sdkSurface;
  if (typeof sdkSurface !== 'string' || !/^[A-Z][A-Za-z0-9]*$/u.test(sdkSurface)) {
    throw new Error(`SDK composition unit ${moduleName} 缺少 sdkSurface`);
  }
  return sdkSurface;
}

function requireSafeName(value) {
  if (typeof value !== 'string' || !/^[a-z][a-z0-9_]*$/u.test(value)) {
    throw new Error(`非法 SDK composition/module name：${value ?? 'missing'}`);
  }
  return value;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const index = process.argv.findIndex((value) => value === '--composition');
  assembleSdkCompositionPackage({
    compositionName: process.argv[index + 1],
    generatedRoot: resolveOfslOutputLayout({ sourceRoot: repoRoot, outputBaseRoot: repoRoot }).paths.generated,
  });
}
