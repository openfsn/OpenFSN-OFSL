#!/usr/bin/env node
// OFSTD 聚合包只搬运各契约单元的已生成 SDK/二进制，不复制或改写任何 Core 语义。
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildEmitContext } from '../generator/lib/emit-context.mjs';
import {
  collectCHeaderSymbolsFromSource,
  parseNativeExportDefinition,
} from '../generator/lib/emit-context-native-exports.mjs';
import { createGeneratedCSymbolRegistry } from '../generator/lib/emit-context-v2-projection.mjs';
import { loadModulesRegistry, resolveModuleBinaryUnit } from '../generator/load-sdk-targets.mjs';
import { parseWasmExports } from '../release/lib/release-utils.mjs';
import { resolveOfslOutputLayout } from '../lib/ofsl-output-layout.mjs';
import { copyPermissionCatalogs, permissionCatalogDirectory } from './permission-catalog-delivery.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

export function assembleOfstdPackage(options = {}) {
  const unknownOptions = Object.keys(options).filter((name) => !['rootDir', 'generatedRoot', 'nativeRoot'].includes(name));
  if (unknownOptions.length > 0) throw new Error(`未知 OFSTD assembly option：${unknownOptions.sort().join(', ')}`);
  const rootDir = resolve(options.rootDir ?? repoRoot);
  const generatedRoot = resolve(options.generatedRoot ?? resolve(rootDir, 'dist'));
  const registry = loadModulesRegistry({ rootDir });
  const units = registry.sdkCompositions?.ofstd?.contractUnits ?? [];
  assertOfstdAbiSurface({ rootDir, generatedRoot, registry });
  assertGeneratedFoundationEntry(rootDir, generatedRoot);
  assembleActiveUnits(registry, units, rootDir, generatedRoot);
  copyFoundationWasmEntry(rootDir, generatedRoot);
  copyPermissionCatalogs({ rootDir, generatedRoot, packageRoot: resolve(generatedRoot, 'ts/foundation'),
    moduleNames: units, compositionName: 'ofstd', nativeRoot: options.nativeRoot });
  finalizeOfstdPackageMetadata(rootDir, {
    generatedRoot,
    compositionUnits: units
      .filter((moduleName) => moduleName !== 'foundation')
      .map((moduleName) => ({
        moduleName,
        binaryUnit: resolveModuleBinaryUnit(moduleName, { registry }),
        sdkSurface: requireSdkSurface(registry, moduleName),
      })),
  });
  console.log(`[OFSL sdk] OFSTD active composition assembled from ${units.join(', ')}`);
}

export async function withTemporaryOfstdPackageAssembly(options = {}, callback) {
  const rootDir = resolve(options.rootDir ?? repoRoot);
  const generatedRoot = resolve(options.generatedRoot ?? resolve(rootDir, 'dist'));
  const packageRoot = resolve(generatedRoot, 'ts', 'foundation');
  const tempRoot = resolve(rootDir, 'temp');
  mkdirSync(tempRoot, { recursive: true });
  const snapshotRoot = mkdtempSync(resolve(tempRoot, 'ofstd-package-assembly-rollback-'));
  const snapshotPackageRoot = resolve(snapshotRoot, 'foundation');
  const hadPackageRoot = existsSync(packageRoot);
  if (hadPackageRoot) cpSync(packageRoot, snapshotPackageRoot, { recursive: true });
  try {
    assembleOfstdPackage({ ...options, rootDir });
    return await callback();
  } finally {
    rmSync(packageRoot, { recursive: true, force: true });
    if (hadPackageRoot) {
      mkdirSync(dirname(packageRoot), { recursive: true });
      cpSync(snapshotPackageRoot, packageRoot, { recursive: true });
    }
    rmSync(snapshotRoot, { recursive: true, force: true });
  }
}

function assertGeneratedFoundationEntry(rootDir, generatedRoot) {
  const entryPath = resolve(generatedRoot, 'ts', 'foundation', 'Foundation.ts');
  if (!existsSync(entryPath)) throw new Error(`OFSTD package entry missing: dist/ts/foundation/Foundation.ts`);
  const source = readFileSync(entryPath, 'utf8');
  if (/\bexport class Foundation\b/u.test(source)) {
    throw new Error('OFSTD package entry contains a non-generated Foundation facade');
  }
}

export function assertOfstdAbiSurface({ rootDir = repoRoot, generatedRoot = resolve(rootDir, 'dist'), registry = loadModulesRegistry({ rootDir }) } = {}) {
  const units = registry.sdkCompositions?.ofstd?.contractUnits;
  if (!Array.isArray(units) || units.length === 0 || !units.includes('foundation')) {
    throw new Error('OFSTD composition missing foundation contract units');
  }
  if (new Set(units).size !== units.length) throw new Error('OFSTD composition contains duplicate contract units');

  const generatedCSymbols = createGeneratedCSymbolRegistry();
  const surfaces = new Map();
  try {
    for (const moduleName of units) {
      const profile = registry.modules?.[moduleName];
      if (!profile?.idl || !profile.sdkSurface || !Array.isArray(profile.sdkTargets)) {
        throw new Error(`OFSTD contract unit registry entry is incomplete: ${moduleName}`);
      }
      const idl = JSON.parse(readText(rootDir, profile.idl));
      const failures = [];
      const context = buildEmitContext({
        idl,
        requestedModuleName: moduleName,
        sdkSurface: profile.sdkSurface,
        sdkTargetIds: profile.sdkTargets,
        coreBinding: profile.coreBinding ?? 'method_value',
        generatedCSymbols,
      }, failures);
      if (!context || failures.length > 0) {
        throw new Error(`OFSTD ${moduleName} IDL export surface is invalid: ${failures.join('; ')}`);
      }
      const surface = context.nativeExportSurface;
      assertNoDuplicateSymbols(surface.symbols, `OFSTD ${moduleName} expected export surface`);
      surfaces.set(moduleName, { context, surface });
    }

    assertFoundationHeaders(rootDir, surfaces.get('foundation').context);
    for (const moduleName of units) {
      const { surface } = surfaces.get(moduleName);
      if (moduleName !== 'foundation') {
        const headerPath = `cpp/c_api/ofsn_${moduleName}.h`;
        const headerSymbols = collectCHeaderSymbolsFromSource(readText(rootDir, headerPath), headerPath);
        assertSameSymbols(`OFSTD ${moduleName} C header`, headerSymbols, surface.moduleSymbols);

        for (const [header, symbols] of [
          ['context', surface.contextSymbols], ['authority', surface.authoritySymbols],
        ]) {
          const headerPath = `cpp/runtime/ofsn_${header}.h`;
          const headerSymbols = collectCHeaderSymbolsFromSource(readText(rootDir, headerPath), headerPath);
          if (header === 'authority') {
            const policyPath = 'cpp/runtime/ofsn_policy.h';
            headerSymbols.push(...collectCHeaderSymbolsFromSource(readText(rootDir, policyPath), policyPath));
          }
          assertSameSymbols(`OFSTD shared ${header} C header`, headerSymbols, symbols);
        }
      }

      const defPath = `dist/cpp/${moduleName}/ofsn_${moduleName}.def`;
      const defSymbols = parseNativeExportDefinition(readGeneratedText(rootDir, generatedRoot, defPath), defPath);
      assertSameSymbols(`OFSTD ${moduleName} Native DEF`, defSymbols, surface.symbols);

      const wasmPath = `dist/wasm/${moduleName}/exports.cmake`;
      const wasmTokens = parseWasmExports(readGeneratedText(rootDir, generatedRoot, wasmPath));
      const expectedWasmTokens = surface.symbols.map((symbol) => `_${symbol}`);
      assertSameSymbols(`OFSTD ${moduleName} WASM exports`, wasmTokens, expectedWasmTokens);
    }
  } finally {
    generatedCSymbols.clear();
  }
}

function assertFoundationHeaders(rootDir, foundationContext) {
  assertNoDuplicateSymbols(
    foundationContext.foundationSymbols.map((symbol) => symbol.cName),
    'OFSTD foundation IDL',
  );
  const expectedByHeader = new Map();
  for (const symbol of foundationContext.foundationSymbols) {
    const header = symbol.header;
    if (typeof header !== 'string' || !/^[a-z][a-z0-9_]*$/u.test(header)) {
      throw new Error(`OFSTD foundation IDL has invalid C header owner: ${header ?? '[missing]'}`);
    }
    const symbols = expectedByHeader.get(header) ?? [];
    symbols.push(symbol.cName);
    expectedByHeader.set(header, symbols);
  }
  if (expectedByHeader.size === 0) throw new Error('OFSTD foundation IDL has no shared runtime symbols');
  for (const [header, expectedSymbols] of expectedByHeader) {
    const path = `cpp/runtime/ofsn_${header}.h`;
    const actualSymbols = collectCHeaderSymbolsFromSource(readText(rootDir, path), path);
    const expectedHeaderSymbols = header === 'alloc'
      ? [...expectedSymbols, 'ofsn_malloc', 'ofsn_calloc', 'ofsn_realloc']
      : expectedSymbols;
    assertSameSymbols(`OFSTD foundation ${header} C header`, actualSymbols, expectedHeaderSymbols);
  }
}

function assertNoDuplicateSymbols(symbols, label) {
  const seen = new Set();
  for (const symbol of symbols) {
    if (seen.has(symbol)) throw new Error(`${label} contains duplicate C symbol: ${symbol}`);
    seen.add(symbol);
  }
}

function assertSameSymbols(label, actual, expected) {
  if (actual.length === expected.length && actual.every((symbol, index) => symbol === expected[index])) return;
  throw new Error(`${label} symbol drift: expected [${expected.join(', ')}], received [${actual.join(', ')}]`);
}

function readText(rootDir, relativePath) {
  return readFileSync(resolve(rootDir, relativePath), 'utf8');
}

function assembleActiveUnits(registry, units, rootDir, generatedRoot) {
  const targetRoot = resolve(generatedRoot, 'ts', 'foundation', 'units');
  rmSync(targetRoot, { recursive: true, force: true });
  for (const moduleName of units.filter((name) => name !== 'foundation')) {
    const sdkSurface = requireSdkSurface(registry, moduleName);
    for (const name of [`${sdkSurface}.js`, `${sdkSurface}.d.ts`, `${sdkSurface}Types.js`, `${sdkSurface}Types.d.ts`]) {
      copyRequired(rootDir, generatedRoot, `dist/ts/${moduleName}/${name}`, `dist/ts/foundation/units/${moduleName}/${name}`);
    }
    const binaryUnit = resolveModuleBinaryUnit(moduleName, { registry });
    copySdkOwnerClosure(rootDir, moduleName, sdkSurface, generatedRoot);
    copyRequired(rootDir, generatedRoot, `dist/wasm/${binaryUnit}/${binaryUnit}.js`, `dist/ts/foundation/units/${moduleName}/${binaryUnit}.wasm.js`);
    copyRequired(rootDir, generatedRoot, `dist/wasm/${binaryUnit}/${binaryUnit}.wasm`, `dist/ts/foundation/units/${moduleName}/${binaryUnit}.wasm`);
  }
}

function copySdkOwnerClosure(rootDir, moduleName, sdkSurface, generatedRoot) {
  const sourceRoot = resolve(generatedRoot, 'ts', moduleName);
  const ownersSource = resolve(sourceRoot, 'owners');
  if (!existsSync(ownersSource)) {
    const entryFiles = [`${sdkSurface}.js`, `${sdkSurface}.d.ts`]
      .map((name) => resolve(sourceRoot, name))
      .filter((entryPath) => existsSync(entryPath));
    if (entryFiles.some((entryPath) => readFileSync(entryPath, 'utf8').includes('./owners/'))) {
      throw new Error(`OFSTD composition source missing: dist/ts/${moduleName}/owners`);
    }
    return;
  }
  copyRequired(rootDir, generatedRoot, `dist/ts/${moduleName}/owners`, `dist/ts/foundation/units/${moduleName}/owners`);
}

export function copyFoundationWasmEntry(rootDir, generatedRoot = resolve(rootDir, 'dist')) {
  copyRequired(rootDir, generatedRoot, 'dist/wasm/foundation/foundation.wasm', 'dist/ts/foundation/foundation.wasm');
  copyRequired(rootDir, generatedRoot, 'dist/wasm/foundation/foundation.js', 'dist/ts/foundation/foundation.wasm.js');
}

export function finalizeOfstdPackageMetadata(rootDir = repoRoot, options = {}) {
  const generatedRoot = resolve(options.generatedRoot ?? resolve(rootDir, 'dist'));
  const packageRoot = resolve(generatedRoot, 'ts', 'foundation');
  const packagePath = resolve(packageRoot, 'package.json');
  const packageJson = JSON.parse(readFileSync(packagePath, 'utf8'));
  for (const relativePath of ['foundation.wasm', 'foundation.wasm.js', 'units']) {
    if (!existsSync(resolve(packageRoot, relativePath))) {
      throw new Error(`OFSTD package source missing: dist/ts/foundation/${relativePath}`);
    }
  }
  packageJson.exports = {
    ...packageJson.exports,
    './wasm': './foundation.wasm.js',
  };
  for (const unit of options.compositionUnits ?? []) {
    if (!unit?.moduleName || !unit?.sdkSurface) {
      throw new Error('OFSTD composition unit 缺少 moduleName 或 sdkSurface');
    }
    packageJson.exports[`./${unit.moduleName}`] = {
      types: `./units/${unit.moduleName}/${unit.sdkSurface}.d.ts`,
      import: `./units/${unit.moduleName}/${unit.sdkSurface}.js`,
    };
    packageJson.exports[`./${unit.moduleName}/types`] = {
      types: `./units/${unit.moduleName}/${unit.sdkSurface}Types.d.ts`,
      import: `./units/${unit.moduleName}/${unit.sdkSurface}Types.js`,
    };
    const wasmBinaryUnit = unit.binaryUnit ?? unit.moduleName;
    packageJson.exports[`./${unit.moduleName}/wasm`] = `./units/${unit.moduleName}/${wasmBinaryUnit}.wasm.js`;
  }
  packageJson.files = [...new Set([
    ...(Array.isArray(packageJson.files) ? packageJson.files : []),
    'foundation.wasm',
    'foundation.wasm.js',
    'units/',
    permissionCatalogDirectory,
  ])];
  writeFileSync(packagePath, `${JSON.stringify(packageJson, null, 2)}\n`, 'utf8');
}

function requireSdkSurface(registry, moduleName) {
  const sdkSurface = registry.modules?.[moduleName]?.sdkSurface;
  if (!sdkSurface) throw new Error(`OFSTD contract unit ${moduleName} missing sdkSurface`);
  return sdkSurface;
}

function copyRequired(rootDir, generatedRoot, from, to, optional = false) {
  const source = resolveGeneratedPath(rootDir, generatedRoot, from);
  if (!existsSync(source)) {
    if (optional) return;
    throw new Error(`OFSTD composition source missing: ${from}`);
  }
  const target = resolveGeneratedPath(rootDir, generatedRoot, to);
  mkdirSync(dirname(target), { recursive: true });
  cpSync(source, target, { recursive: true });
}

function readGeneratedText(rootDir, generatedRoot, relativePath) {
  return readFileSync(resolveGeneratedPath(rootDir, generatedRoot, relativePath), 'utf8');
}

function resolveGeneratedPath(rootDir, generatedRoot, relativePath) {
  return relativePath.startsWith('dist/')
    ? resolve(generatedRoot, relativePath.slice('dist/'.length))
    : resolve(rootDir, relativePath);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (process.argv.length > 2) throw new Error('OFSTD assembly 不接受额外参数');
  assembleOfstdPackage({
    generatedRoot: resolveOfslOutputLayout({ sourceRoot: repoRoot, outputBaseRoot: repoRoot }).paths.generated,
  });
}
