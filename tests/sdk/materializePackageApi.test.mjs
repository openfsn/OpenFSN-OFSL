import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { relative, resolve, sep } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';

import { loadPackageApi } from '@openfsn/package-config/api';
import { loadModulesRegistry, resolveModuleBinaryUnit } from '../../scripts/generator/load-sdk-targets.mjs';
import { findOfslPackage, loadOfslPackagePlan } from '../../scripts/lib/ofsl-package-plan-loader.mjs';
import { resolveOfslOutputLayout, resolveOfslLayoutPath } from '../../scripts/lib/ofsl-output-layout.mjs';
import { nativeBinaryArtifactSpecs, resolveNativeCppSdkMode } from '../../scripts/native/native-artifact-specs.mjs';
import { runMaterialize } from '../../scripts/sdk/materialize-delivery.mjs';
import { writeConsumerDelivery } from '../../scripts/sdk/build-consumer-manifest.mjs';
import { writeMaterializedPackageApiCatalogs } from '../../scripts/sdk/materialize-package-api.mjs';
import { writePackageWasmAssetResolver } from '../../scripts/sdk/materialize-package-assets.mjs';
import { validateSdkPackageStage } from '../../scripts/release/lib/sdk-package-artifacts.mjs';
import { ofstdReleaseConfigurationAtRoot } from '../../scripts/release/lib/release-binding.mjs';
import { writeWasmArtifactReceipt } from '../../scripts/wasm/wasm-artifact-freshness.mjs';
import { assertMaterializedFoundation } from './support/foundationCatalogAssertions.mjs';
import { copyCompiledOfstdFixture, sharedCompileFixtureTempRoot } from './support/ofstdCompiledFixture.mjs';

const repoRoot = resolve(import.meta.dirname, '../..');
const tempRoot = sharedCompileFixtureTempRoot;
mkdirSync(tempRoot, { recursive: true });
assert.equal(lstatSync(tempRoot).isSymbolicLink(), false);
try {
  writeFileSync(resolve(tempRoot, 'README.md'), 'Plan0042 catalog 测试独占目录；保留 RED/GREEN 原始日志，仅清理本轮夹具子目录。\n', { flag: 'wx' });
} catch (error) {
  if (error.code !== 'EEXIST') throw error;
}
const fixtureRoot = mkdtempSync(resolve(tempRoot, 'materialize-package-api-'));
writeFileSync(resolve(fixtureRoot, 'README.md'), '中文说明：本目录是 materializePackageApi 测试的独占临时夹具，测试结束后由本测试清理。\n', 'utf8');

function writePackage(surface, apiTarget) {
  const root = resolve(fixtureRoot, 'sdk', 'modules', 'numeric', surface);
  mkdirSync(root, { recursive: true });
  const exports = {
    '.': { types: './Numeric.d.ts', default: './Numeric.js' },
  };
  if (apiTarget !== undefined) exports['./api'] = apiTarget;
  writeFileSync(resolve(root, 'package.json'), `${JSON.stringify({
    name: `@openfsn/ofsl-numeric-${surface}`,
    version: '2.0.0',
    exports,
  }, null, 2)}\n`, 'utf8');
}

function assertNoFixtureLinks(root) {
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    const path = resolve(root, entry.name);
    assert.equal(entry.isSymbolicLink(), false, `fixture 不得含 symlink/Junction：${path}`);
    if (entry.isDirectory()) assertNoFixtureLinks(path);
  }
}

test.after(() => {
  assert.ok(fixtureRoot.startsWith(`${tempRoot}${sep}`), 'fixture 必须位于本仓 temp/**');
  assert.equal(lstatSync(fixtureRoot).isSymbolicLink(), false, 'fixture 根必须是普通目录');
  assertNoFixtureLinks(fixtureRoot);
  rmSync(fixtureRoot, { recursive: true, force: false });
});

test('full materialize 遇到缺少配置 API export 的 TS/JS 包必须失败', () => {
  writePackage('ts');
  writePackage('js');

  assert.throws(() => writeMaterializedPackageApiCatalogs({
    deliveryRoot: resolve(fixtureRoot, 'sdk'),
    deliverySurface: 'full',
    moduleNames: ['numeric'],
    profileName: 'numeric',
    outputBaseRoot: repoRoot,
    packageLicense: 'Apache-2.0',
    apiPath: 'docs/api/base.api.json',
  }), /API export 缺失/u);
});

test('full materialize 拒绝任一 SDK surface 的 API export 偏离 Source 配置', () => {
  writePackage('ts', './docs/api/base.api.json');
  writePackage('js', './docs/api/other.json');

  assert.throws(() => writeMaterializedPackageApiCatalogs({
    deliveryRoot: resolve(fixtureRoot, 'sdk'),
    deliverySurface: 'full',
    moduleNames: ['numeric'],
    profileName: 'numeric',
    outputBaseRoot: repoRoot,
    packageLicense: 'Apache-2.0',
    apiPath: 'docs/api/base.api.json',
  }), /API export/u);
});

test('正式 WASM 资产仍拒绝包计划未声明的内部名称', () => {
  writePackage('ts', './docs/api/base.api.json');
  assert.throws(() => writePackageWasmAssetResolver({
    packageRoot: resolve(fixtureRoot, 'sdk/modules/numeric/ts'),
    bindings: [],
    wasmAssetSource: {
      sourceRoot: repoRoot,
      generatedRoot: resolve(repoRoot, 'dist'),
      packagePlan: loadOfslPackagePlan({ rootDir: repoRoot }),
    },
  }), /OFSL 包计划没有发布身份：@openfsn\/ofsl-numeric-ts/u);
});

function snapshotFiles(root) {
  const files = [];
  const visit = (directory) => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = resolve(directory, entry.name);
      if (entry.isDirectory()) visit(path);
      else if (entry.isFile()) files.push([relative(root, path).replaceAll('\\', '/'), readFileSync(path)]);
    }
  };
  visit(root);
  return files.sort(([left], [right]) => left.localeCompare(right));
}

function writeLayoutFile(layout, logicalPath, content) {
  const path = resolveOfslLayoutPath(layout, logicalPath);
  mkdirSync(resolve(path, '..'), { recursive: true });
  writeFileSync(path, content);
}

function publicApiSymbols(symbols) {
  return symbols.map(({ id, kind, name, owner, summary }) => ({
    id,
    kind,
    name,
    ...(owner === undefined ? {} : { owner }),
    ...(summary === undefined ? {} : { summary }),
  })).sort((left, right) => left.id.localeCompare(right.id));
}

function collectPackageExportTargets(value, targets = new Set()) {
  if (typeof value === 'string') {
    if (value.startsWith('./')) targets.add(value.slice(2));
  } else if (Array.isArray(value)) {
    for (const entry of value) collectPackageExportTargets(entry, targets);
  } else if (value && typeof value === 'object') {
    for (const entry of Object.values(value)) collectPackageExportTargets(entry, targets);
  }
  return targets;
}

function collectPackageManifestTargets(packageJson) {
  const targets = new Set();
  for (const field of ['main', 'types']) {
    const target = packageJson[field];
    if (typeof target === 'string') targets.add(target.replace(/^\.\//u, ''));
  }
  for (const target of collectPackageExportTargets(packageJson.exports)) targets.add(target);
  for (const target of packageJson.files ?? []) targets.add(target.replace(/^\.\//u, ''));
  return targets;
}

test('OFSTD assembly 后按包计划物化 TS/JS 公开身份、完整 files 和一致 API catalog', async () => {
  const outputRoot = resolve(fixtureRoot, 'output');
  mkdirSync(outputRoot, { recursive: true });
  const layout = resolveOfslOutputLayout({
    sourceRoot: repoRoot,
    outputBaseRoot: outputRoot,
    mode: 'development',
  });
  mkdirSync(layout.paths.packages, { recursive: true });

  const registry = loadModulesRegistry({ rootDir: repoRoot });
  const moduleNames = registry.sdkCompositions.ofstd.contractUnits;
  const generated = copyCompiledOfstdFixture(layout, moduleNames);
  assert.deepEqual(generated.failures, [], 'OFSTD API 回归必须先通过真实 Generator 输入与模板');
  assert.equal(generated.jobs.length, moduleNames.length);
  assert.deepEqual(generated.jobs.map(({ moduleName }) => moduleName).sort(), [...moduleNames].sort());
  for (const surface of ['cpp', 'cpp_sdk', 'ts', 'wasm']) {
    assert.deepEqual(readdirSync(resolve(layout.paths.generated, surface)).sort(), [...moduleNames].sort(), `${surface} 物化输入只能包含完整 OFSTD 11 units`);
  }

  for (const moduleName of moduleNames) {
    const wasmUnit = resolveModuleBinaryUnit(moduleName, { registry });
    const wasmPath = resolveOfslLayoutPath(layout, `dist/wasm/${wasmUnit}/${wasmUnit}.wasm`);
    if (!existsSync(wasmPath)) {
      writeLayoutFile(layout, `dist/wasm/${wasmUnit}/${wasmUnit}.wasm`, Buffer.from([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0]));
    }
    const wasmGluePath = resolveOfslLayoutPath(layout, `dist/wasm/${wasmUnit}/${wasmUnit}.js`);
    if (!existsSync(wasmGluePath)) {
      writeLayoutFile(
        layout,
        `dist/wasm/${wasmUnit}/${wasmUnit}.js`,
        Buffer.from('export default function createFixtureWasm() { throw new Error("本测试载体不执行 WASM"); }\n', 'utf8'),
      );
    }
    // 本测试只验证物化元数据，receipt 绑定新建合成载体，不证明真实 WASM 可执行。
    writeWasmArtifactReceipt(moduleName, repoRoot, { generatedRoot: layout.paths.generated });
    const family = registry.modules[moduleName].family;
    const cppSdkMode = resolveNativeCppSdkMode({ unit: moduleName, family });
    const specs = [
      ...nativeBinaryArtifactSpecs({ unit: moduleName, cppSdkMode: 'none' }),
      ...nativeBinaryArtifactSpecs({ unit: moduleName, family, cppSdkMode }),
    ];
    for (const spec of specs) {
      const artifactPath = resolveOfslLayoutPath(layout, spec.path);
      if (!existsSync(artifactPath)) writeLayoutFile(layout, spec.path, Buffer.from('仅用于物化测试的 Native 载体\n', 'utf8'));
    }
  }

  const generatedPackageRoot = resolve(layout.paths.generated, 'ts', 'foundation');
  const generatedPackageSnapshot = snapshotFiles(generatedPackageRoot);
  const generatedPackageManifest = JSON.parse(readFileSync(resolve(generatedPackageRoot, 'package.json'), 'utf8'));
  const internalPackagePath = resolve(layout.paths.generated, 'ts/numeric/package.json');
  const internalPackageManifest = {
    ...JSON.parse(readFileSync(internalPackagePath, 'utf8')),
    name: '@openfsn/ofsl-numeric_internal',
    version: '0.0.0',
  };
  writeFileSync(internalPackagePath, `${JSON.stringify(internalPackageManifest, null, 2)}\n`, 'utf8');
  const internalPackageBytes = readFileSync(internalPackagePath);
  const packagePlan = loadOfslPackagePlan({ rootDir: repoRoot, config: layout.config });
  const apiDirectory = layout.config.api.split('/').slice(0, -1).join('/');
  const apiDirectoryParts = apiDirectory.split('/');
  assert.ok(generatedPackageManifest.files.includes(apiDirectory));
  assert.equal(existsSync(resolve(generatedPackageRoot, ...apiDirectoryParts)), false);
  assert.equal(existsSync(resolve(generatedPackageRoot, 'units')), false);

  try {
    await runMaterialize({
      moduleNames,
      profileName: 'ofstd',
      sourceRoot: repoRoot,
      outputRoot,
      mode: layout.paths.mode,
      skipBuild: true,
      generatedAt: '2026-10-13T00:00:00.000Z',
    });
  } finally {
    assert.deepEqual(
      snapshotFiles(generatedPackageRoot),
      generatedPackageSnapshot,
      '临时 OFSTD assembly 无论物化成功或失败都必须恢复 Generator package 原字节',
    );
    assert.deepEqual(readFileSync(internalPackagePath), internalPackageBytes, '公开包身份投影不得改写内部 metadata 字节');
  }

  const deliveryRoot = layout.paths.sdk;
  for (const moduleName of moduleNames) {
    const plannedPackage = findOfslPackage(packagePlan, moduleName === 'foundation' ? 'composition:ofstd' : `unit:${moduleName}`);
    for (const surface of ['ts', 'js']) {
      const metadata = JSON.parse(readFileSync(resolve(deliveryRoot, 'modules', moduleName, surface, 'package.json'), 'utf8'));
      assert.equal(metadata.name, plannedPackage.name, `${moduleName}/${surface} 公开名称必须来自包计划`);
      assert.equal(metadata.version, plannedPackage.version, `${moduleName}/${surface} 公开版本必须来自同一包计划`);
      assert.notEqual(metadata.name, internalPackageManifest.name, '内部 metadata 名称不得泄漏到公开 package.json');
    }
  }
  const artifactPath = `openfsn-ofstd-${findOfslPackage(packagePlan, 'composition:ofstd').version}.tgz`;
  const artifactBytes = Buffer.from('仅用于 SDK 元数据及摘要检查的归档载体，不用于安装。\n');
  writeFileSync(resolve(layout.paths.packages, artifactPath), artifactBytes);
  const sdkReadback = validateSdkPackageStage({
    sourceRoot: repoRoot, artifactRoot: layout.paths.packages, deliveryRoot, expectedVersion: layout.config.version,
    configuration: ofstdReleaseConfigurationAtRoot(repoRoot), layout,
    packageSpecs: [{
      name: '@openfsn/ofstd', target: 'ts', module: 'foundation', requiresRuntime: true,
      sourcePath: relative(repoRoot, generatedPackageRoot).replaceAll('\\', '/'), artifactPath,
      artifact: { path: artifactPath, sha256: createHash('sha256').update(artifactBytes).digest('hex'), sizeBytes: artifactBytes.length },
    }],
  });
  assert.equal(sdkReadback.status, 'GO', sdkReadback.failures.join('\n'));
  const tsPackageRoot = resolve(deliveryRoot, 'modules', 'foundation', 'ts');
  const jsPackageRoot = resolve(deliveryRoot, 'modules', 'foundation', 'js');
  const abiHeader = readFileSync(resolve(repoRoot, 'cpp/runtime/ofsn_abi.h'), 'utf8');
  const expectedCAbi = ['MAJOR', 'MINOR', 'PATCH'].map((part) => {
    const match = abiHeader.match(new RegExp(`^#define\\s+OFSN_ABI_VERSION_${part}\\s+(\\d+)\\s*$`, 'mu'));
    assert.ok(match, `ABI 头缺少 ${part} 版本宏`);
    return match[1];
  }).join('.');
  for (const packageRoot of [tsPackageRoot, jsPackageRoot]) {
    const metadata = JSON.parse(readFileSync(resolve(packageRoot, 'package.json'), 'utf8'));
    const assetModule = await import(pathToFileURL(resolve(packageRoot, metadata.exports['./assets'].default)).href);
    for (const moduleName of moduleNames) {
      const wasmUnit = resolveModuleBinaryUnit(moduleName, { registry });
      const sourceWasm = readFileSync(resolve(layout.paths.generated, 'wasm', wasmUnit, `${wasmUnit}.wasm`));
      const receipt = JSON.parse(readFileSync(resolve(layout.paths.generated, 'wasm', wasmUnit, 'wasm-input-receipt.json'), 'utf8'));
      const asset = assetModule.resolveWasmAsset(moduleName);
      assert.deepEqual(readFileSync(asset.wasmUrl), sourceWasm, `${moduleName} Assets 必须定位本次合成载体`);
      assert.deepEqual(asset.assetIdentity, {
        unit: moduleName,
        packageName: metadata.name,
        packageVersion: metadata.version,
        inputDigest: receipt.inputDigest,
        wasmSha256: createHash('sha256').update(sourceWasm).digest('hex'),
        wasmBytes: sourceWasm.byteLength,
        expectedCAbi,
        ...(wasmUnit !== moduleName ? { binaryUnit: wasmUnit } : {}),
      }, `${moduleName} Assets 身份字段必须投影本次夹具 receipt、包身份、ABI 与可选 binaryUnit`);
    }
  }
  const tsApi = loadPackageApi({ packageRoot: tsPackageRoot, apiPath: layout.config.api });
  const jsApi = loadPackageApi({ packageRoot: jsPackageRoot, apiPath: layout.config.api });
  assert.ok(tsApi.symbols.length > 0, 'TypeScript package API catalog 必须含真实公开符号');
  const tsJsVisibleSymbols = tsApi.symbols.filter((symbol) => symbol.bindings?.some((binding) => binding.id.startsWith('js:') || binding.id.startsWith('wasm:')));
  assert.deepEqual(publicApiSymbols(tsJsVisibleSymbols), publicApiSymbols(jsApi.symbols));
  const publicUnits = new Set(tsApi.symbols.map(({ id }) => {
    const match = id.match(/^ofsl:([^:]+):/u);
    assert.ok(match, `公开 API 符号缺少模块身份：${id}`);
    return match[1];
  }));
  assert.deepEqual([...publicUnits].sort(), [...moduleNames].sort(), 'API catalog 必须覆盖 OFSTD registry 声明的全部 contract unit');

  assertMaterializedFoundation({ tsApi, jsApi, deliveryRoot, tsPackageRoot, jsPackageRoot, apiPath: layout.config.api });

  const deliveryManifest = JSON.parse(readFileSync(resolve(deliveryRoot, 'manifest.json'), 'utf8'));
  assert.deepEqual(deliveryManifest.modules, moduleNames, 'OFSTD delivery modules 必须保持 registry contractUnits 的精确顺序');
  const deliveredPaths = new Set(deliveryManifest.files.map(({ path }) => path));
  assert.equal(deliveryManifest.selection.profile, 'ofstd');
  for (const surface of ['ts', 'js']) {
    for (const moduleName of moduleNames) {
      const packageRoot = resolve(deliveryRoot, 'modules', moduleName, surface);
      const packageJson = JSON.parse(readFileSync(resolve(packageRoot, 'package.json'), 'utf8'));
      for (const target of collectPackageManifestTargets(packageJson)) {
        const path = `modules/${moduleName}/${surface}/${target}`;
        assert.equal(existsSync(resolve(packageRoot, ...target.split('/'))), true, path);
        if (moduleName === 'foundation' && packageJson.name === '@openfsn/ofstd') {
          const directoryTarget = path.replace(/\/+$/u, '');
          assert.equal(deliveredPaths.has(path) || [...deliveredPaths].some((file) => file.startsWith(`${directoryTarget}/`)), true, `manifest 未登记 OFSTD package target：${path}`);
        }
      }
    }
  }
  const stagedUnitWasm = [...deliveredPaths].filter((path) => path.startsWith('modules/foundation/ts/units/') && path.endsWith('.wasm'));
  assert.equal(stagedUnitWasm.length, moduleNames.length - 1);
  for (const [surface, api] of [['ts', tsApi], ['js', jsApi]]) {
    const apiPaths = [
      layout.config.api,
      ...(api.catalog.includes ?? []).map(({ file }) => `${apiDirectory}/${file}`),
    ];
    for (const path of apiPaths) {
      assert.equal(existsSync(resolve(deliveryRoot, 'modules', 'foundation', surface, ...path.split('/'))), true, path);
      assert.ok(deliveredPaths.has(`modules/foundation/${surface}/${path}`), `交付 manifest 未登记 API 文件：${surface}/${path}`);
    }
  }
  for (const moduleName of moduleNames) {
    const unitRoot = resolve(fixtureRoot, 'wasm-ts', moduleName);
    await runMaterialize({ sourceRoot: repoRoot, outputRoot, mode: layout.paths.mode,
      moduleNames: [moduleName], profileName: moduleName, skipBuild: true,
      deliverySurface: 'wasm-ts', deliveryRoot: unitRoot });
    const tsRoot = resolve(unitRoot, 'modules', moduleName, 'ts');
    const metadata = JSON.parse(readFileSync(resolve(tsRoot, 'package.json'), 'utf8'));
    assert.equal(metadata.name, findOfslPackage(packagePlan,
      moduleName === 'foundation' ? 'composition:ofstd' : `unit:${moduleName}`).name);
    for (const target of collectPackageExportTargets(metadata.exports)) {
      assert.equal(existsSync(resolve(tsRoot, target)), true, `${moduleName} 投影 export 不可定位：${target}`);
    }
    assert.deepEqual(readFileSync(resolve(tsRoot, `metadata/permission-catalog/${moduleName}.json`)),
      readFileSync(resolve(layout.paths.generated, `metadata/permission-catalog/${moduleName}.json`)));
    if (moduleName === 'foundation') {
      assert.equal([...collectPackageExportTargets(metadata.exports)].some((path) => path.includes('/units/')), false,
        'foundation 单元投影不得宣称未物化的 OFSTD 组合入口');
    }
    const api = loadPackageApi({ packageRoot: tsRoot, apiPath: layout.config.api, packageMetadata: metadata });
    assert.ok(api.symbols.length > 0, `${moduleName} 投影必须保留真实 API symbols`);
    assert.equal(api.catalog.bindings.some(({ language }) => language === 'c' || language === 'cpp'), false);
    assert.equal(api.catalog.bindings.some(({ format }) => format === 'wasm'), true);
    const manifestPath = resolve(unitRoot, 'manifest.json');
    const unitManifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
    assert.equal(unitManifest.deliverySurface, 'wasm-ts');
    assert.deepEqual(unitManifest.selection, { modules: [moduleName], profile: moduleName });
    assert.equal(existsSync(resolve(unitRoot, 'consumer')), false);
    assert.throws(() => writeConsumerDelivery({ sdkManifestPath: manifestPath,
      consumerDir: resolve(unitRoot, 'consumer'), moduleNames: [moduleName], sourceRoot: repoRoot,
      packagePlan }), /只接受 full/u);
  }
  assert.deepEqual(snapshotFiles(generatedPackageRoot), generatedPackageSnapshot,
    '单 unit 投影不得改写 foundation producer 原始 package 或其他生成字节');
  assert.deepEqual(readFileSync(internalPackagePath), internalPackageBytes,
    '单 unit 投影不得改写其他 producer package 原字节');
});
