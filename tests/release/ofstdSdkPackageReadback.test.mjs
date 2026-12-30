import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import test from 'node:test';

import { assertOwnedPath } from '../../scripts/fs/assert-owned-path.mjs';
import { loadModulesRegistry } from '../../scripts/generator/load-sdk-targets.mjs';
import { buildEmitContext } from '../../scripts/generator/lib/emit-context.mjs';
import { expandTemplates } from '../../scripts/generator/lib/expand-templates.mjs';
import { renderTemplate } from '../../scripts/generator/lib/template-renderer.mjs';
import { resolveOfslOutputLayout } from '../../scripts/lib/ofsl-output-layout.mjs';
import { validateDeliveryManifest, validateSdkPackageStage } from '../../scripts/release/lib/sdk-package-artifacts.mjs';
import { isNativeDeliveryAsset, nativeDeliveryTargetForPath } from '../../scripts/sdk/build-consumer-manifest.mjs';
import { expectedMaterializedPaths } from '../../scripts/sdk/materialize-delivery-inventory.mjs';
import { buildStagedPackageManifest } from '../../scripts/sdk/materialize-package-manifest.mjs';
import { walkDeliveryTree } from '../../scripts/sdk/materialize-delivery-scope.mjs';

const repoRoot = resolve(import.meta.dirname, '../..');

function writeJson(path, value) {
  mkdirSync(resolve(path, '..'), { recursive: true });
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

function createFixture(t, sourceVersion = null) {
  const fixtureRoot = mkdtempSync(resolve(repoRoot, 'temp', 'ofstd-sdk-readback-'));
  writeFileSync(resolve(fixtureRoot, 'README.md'), '归属：OFSL SDK readback 回归测试；仅存放本次独立夹具，测试结束清理。\n', { encoding: 'utf8', flag: 'wx' });
  t.after(() => {
    assertOwnedPath({ baseRoot: resolve(repoRoot, 'temp'), target: fixtureRoot, label: 'SDK readback 自有夹具' });
    rmSync(fixtureRoot, { recursive: true, force: true });
  });
  const sourceRoot = sourceVersion ? fixtureRoot : repoRoot;
  if (sourceVersion) {
    const config = JSON.parse(readFileSync(resolve(repoRoot, 'openfsn.package.json'), 'utf8'));
    config.version = sourceVersion;
    config.extensions['openfsn.ofsl'].options.native.libraryGroups = [];
    for (const key of ['runtime', 'consumer-kit']) {
      const id = `support:${key}`;
      const overrides = config.extensions['openfsn.ofsl'].options.packages;
      overrides[id] = { ...overrides[id], version: sourceVersion };
      const path = `packages/ofsl-${key}/package.json`;
      writeJson(resolve(sourceRoot, path), { ...JSON.parse(readFileSync(resolve(repoRoot, path), 'utf8')), version: sourceVersion });
    }
    writeJson(resolve(sourceRoot, 'openfsn.package.json'), config);
    for (const path of ['ofsl/registry/modules.json', 'ofsl/registry/sdk-targets.json']) {
      writeJson(resolve(sourceRoot, path), JSON.parse(readFileSync(resolve(repoRoot, path), 'utf8')));
    }
    cpSync(resolve(repoRoot, 'packages/ofsl-runtime/dist'), resolve(sourceRoot, 'packages/ofsl-runtime/dist'), { recursive: true });
  }
  return { fixtureRoot, sourceRoot, layout: resolveOfslOutputLayout({ sourceRoot, outputBaseRoot: fixtureRoot, mode: 'release', candidateId: `readback-${process.pid}` }) };
}

function writeDeliveryManifest(deliveryRoot, modules) {
  const files = [...walkDeliveryTree(deliveryRoot)]
    .filter((path) => relative(deliveryRoot, path) !== 'manifest.json')
    .map((path) => {
      const bytes = readFileSync(path);
      return { path: relative(deliveryRoot, path).replaceAll('\\', '/'), bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
    });
  writeJson(resolve(deliveryRoot, 'manifest.json'), { module: 'ofstd', modules, files });
}

function writeFoundationCppInputs(generatedRoot) {
  const module = loadModulesRegistry({ rootDir: repoRoot }).modules.foundation;
  const failures = [];
  const context = buildEmitContext({
    idl: JSON.parse(readFileSync(resolve(repoRoot, module.idl), 'utf8')),
    requestedModuleName: 'foundation', sdkSurface: module.sdkSurface,
    sdkTargetIds: module.sdkTargets, coreBinding: module.coreBinding, deliveryProfile: 'module',
  }, failures);
  const plans = expandTemplates({
    moduleName: 'foundation', sdkSurface: module.sdkSurface,
    sdkTargetIds: ['cpp_sdk'], deliveryProfile: 'module', failures,
  }).filter(([, outputPath]) => outputPath.startsWith('dist/cpp_sdk/foundation/') && outputPath.endsWith('.hpp'));
  // 元数据夹具保留真实模板 include 闭包，交付文件与归档字节仍为 synthetic。
  for (const [templatePath, outputPath] of plans) {
    const target = resolve(generatedRoot, outputPath.slice('dist/'.length));
    mkdirSync(resolve(target, '..'), { recursive: true });
    writeFileSync(target, `${renderTemplate(templatePath, context, failures).trim()}\n`, 'utf8');
  }
  assert.deepEqual(failures, [], 'Foundation C++ 夹具输入必须沿当前模板组渲染');
}

test('OFSTD package readback 校验物化组合包，不读取已恢复的 TS 临时组装输入', (t) => {
  const { sourceRoot, layout } = createFixture(t, '2.0.0');
  const configuration = { module: 'ofstd', contractUnits: ['foundation'], activeTargets: ['ts', 'cpp_sdk'] };
  const generatedPackageRoot = resolve(layout.paths.generated, 'ts', 'foundation');
  const metadata = {
    name: '@openfsn/ofstd', version: '2.0.0', type: 'module',
    exports: { '.': { types: './Foundation.d.ts', import: './Foundation.js' }, './numeric': './units/numeric/Numeric.js', './api': './docs/api/base.api.json' },
    files: ['Foundation.js', 'Foundation.d.ts', 'units/', 'docs/api'],
    dependencies: { '@openfsn/ofsl-runtime': '2.0.0' },
  };
  writeJson(resolve(generatedPackageRoot, 'package.json'), metadata);
  writeFileSync(resolve(generatedPackageRoot, 'Foundation.ts'), 'export class Foundation {}\n', 'utf8');
  writeFileSync(resolve(generatedPackageRoot, 'Foundation.js'), 'export class Foundation {}\n', 'utf8');
  writeFileSync(resolve(generatedPackageRoot, 'Foundation.d.ts'), 'export declare class Foundation {}\n', 'utf8');
  writeFoundationCppInputs(layout.paths.generated);
  const deliveryRoot = resolve(layout.paths.sdk, 'modules', 'ofstd');
  const required = expectedMaterializedPaths({ moduleNames: configuration.contractUnits, rootDir: sourceRoot, generatedRoot: layout.paths.generated });
  for (const path of required) {
    const target = resolve(deliveryRoot, path);
    mkdirSync(resolve(target, '..'), { recursive: true });
    writeFileSync(target, 'export const fixture = true;\n', 'utf8');
  }
  const materializedPackageRoot = resolve(deliveryRoot, 'modules', 'foundation', 'ts');
  writeJson(resolve(materializedPackageRoot, 'package.json'), metadata);
  writeJson(resolve(deliveryRoot, 'modules', 'foundation', 'js', 'package.json'), buildStagedPackageManifest(metadata, 'js'));
  writeJson(resolve(materializedPackageRoot, 'docs', 'api', 'base.api.json'), { version: '2.0.0' });
  const unitEntry = resolve(materializedPackageRoot, 'units', 'numeric', 'Numeric.js');
  mkdirSync(resolve(unitEntry, '..'), { recursive: true });
  writeFileSync(unitEntry, 'export class Numeric {}\n', 'utf8');
  writeFileSync(resolve(materializedPackageRoot, 'Foundation.js'), 'export class Foundation {}\n', 'utf8');
  writeFileSync(resolve(materializedPackageRoot, 'Foundation.d.ts'), 'export declare class Foundation {}\n', 'utf8');
  writeJson(resolve(deliveryRoot, 'consumer', 'consumer-manifest.json'), {
    targets: configuration.activeTargets,
    nativeAssets: required.filter((path) => isNativeDeliveryAsset(path, configuration.contractUnits)).map((path) => ({ path, target: nativeDeliveryTargetForPath(path) })),
  });
  writeDeliveryManifest(deliveryRoot, configuration.contractUnits);
  mkdirSync(layout.paths.packages, { recursive: true });
  const artifactPath = 'openfsn-ofstd-2.0.0.tgz';
  const artifactBytes = Buffer.from('元数据校验夹具，不代表真实发布归档。\n');
  writeFileSync(resolve(layout.paths.packages, artifactPath), artifactBytes);
  const spec = {
    name: metadata.name, target: 'ts', module: 'foundation', requiresRuntime: true,
    sourcePath: relative(sourceRoot, generatedPackageRoot).replaceAll('\\', '/'), artifactPath,
    artifact: { path: artifactPath, sha256: createHash('sha256').update(artifactBytes).digest('hex'), sizeBytes: artifactBytes.length },
  };
  assertOwnedPath({ baseRoot: layout.paths.generated, target: generatedPackageRoot, label: 'SDK readback 自有 TS 组装输入' });
  rmSync(generatedPackageRoot, { recursive: true });
  const inspect = (packageSpec = spec) => validateSdkPackageStage({ sourceRoot, artifactRoot: layout.paths.packages, deliveryRoot, expectedVersion: '2.0.0', configuration, packageSpecs: [packageSpec], layout });
  const result = inspect();
  assert.equal(result.status, 'GO', result.failures.join('\n'));
  rmSync(unitEntry);
  const missing = inspect();
  assert.equal(missing.status, 'NO-GO');
  assert.match(missing.failures.join('\n'), /exports 入口缺失.*units\/numeric\/Numeric\.js/u);
  writeFileSync(unitEntry, 'export class Numeric {}\n', 'utf8');
  writeFileSync(resolve(layout.paths.packages, artifactPath), '归档字节漂移\n', 'utf8');
  assert.match(inspect().failures.join('\n'), /artifact sha256 不匹配/u);
  for (const module of ['numeric', '../foundation', 'foundation\\outside']) {
    assert.match(inspect({ ...spec, module }).failures.join('\n'), /TS package module 未登记/u);
  }
});

test('delivery modules 精确绑定 contractUnits 顺序，并拒绝缺失、重复、额外和乱序', (t) => {
  const { fixtureRoot, layout } = createFixture(t);
  const deliveryRoot = resolve(fixtureRoot, 'delivery');
  const configuration = { module: 'ofstd', contractUnits: ['numeric', 'foundation'], activeTargets: ['ts', 'cpp_sdk'] };
  const inspect = (modules) => {
    writeJson(resolve(deliveryRoot, 'manifest.json'), { module: 'ofstd', modules, files: [] });
    return validateDeliveryManifest({ deliveryRoot, configuration, rootDir: repoRoot, layout }).filter((failure) => failure.startsWith('SDK delivery modules'));
  };
  assert.deepEqual(inspect(configuration.contractUnits), []);
  for (const modules of [['foundation'], ['numeric', 'foundation', 'numeric'], ['numeric', 'logger', 'foundation'], ['foundation', 'numeric']]) {
    assert.equal(inspect(modules).length, 1, `必须拒绝非规范模块列表：${JSON.stringify(modules)}`);
  }
});

test('delivery 仅接受所选单元正式 CMake 元数据准确路径，拒绝未知文件和逃逸', (t) => {
  const { fixtureRoot, layout } = createFixture(t);
  const deliveryRoot = resolve(fixtureRoot, 'cmake-classification');
  const configuration = { module: 'ofstd', contractUnits: ['foundation'], activeTargets: ['cpp_sdk'] };
  const accepted = ['OFSLConfig.cmake', 'OFSLConfigVersion.cmake', 'OFSLRuntimeDependencies.cmake']
    .map((file) => `modules/foundation/cpp/lib/cmake/OFSL/${file}`);
  for (const path of accepted) {
    const absolute = resolve(deliveryRoot, path);
    mkdirSync(resolve(absolute, '..'), { recursive: true });
    writeFileSync(absolute, '# 正式 CMake 元数据分类夹具\n', 'utf8');
  }
  writeDeliveryManifest(deliveryRoot, configuration.contractUnits);
  const inspect = () => validateDeliveryManifest({ deliveryRoot, configuration, rootDir: repoRoot, layout });
  assert.deepEqual(inspect().filter((failure) => failure.startsWith('delivery native 文件扩展未登记')), []);
  const path = 'modules/foundation/cpp/lib/cmake/OFSL/Unknown.cmake';
  writeFileSync(resolve(deliveryRoot, path), '# 未知元数据\n', 'utf8');
  writeDeliveryManifest(deliveryRoot, configuration.contractUnits);
  assert.equal(inspect().filter((failure) => failure === `delivery native 文件扩展未登记：${path}`).length, 1);
  const manifestPath = resolve(deliveryRoot, 'manifest.json');
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  for (const invalid of ['modules/foundation/cpp/lib/OFSLConfig.cmake', 'modules/numeric/cpp/lib/cmake/OFSL/OFSLConfig.cmake',
    'modules/foundation/cpp/lib/cmake/OFSL/../OFSLConfig.cmake']) {
    writeJson(manifestPath, { ...manifest, files: [{ path: invalid, bytes: 1, sha256: 'a'.repeat(64) }] });
    const errors = inspect();
    assert.ok(errors.some((failure) => failure === `delivery native 文件扩展未登记：${invalid}` || failure === `delivery file path 不安全：${invalid}`), errors.join('\n'));
  }
});
