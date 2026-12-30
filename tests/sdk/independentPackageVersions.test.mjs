import assert from 'node:assert/strict';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import test from 'node:test';
import { resolveOfslPackagePlan } from '../../scripts/lib/ofsl-package-plan.mjs';
import { npmArtifactFileName, withTemporaryCanonicalNpmPackageNames, withTemporaryPackageVersions } from '../../scripts/sdk/sdk-packages.mjs';
import { synchronizeTypeScriptSdkPackageDependencies } from '../../scripts/sdk/build-sdk.mjs';
import { buildEmitContext } from '../../scripts/generator/lib/emit-context.mjs';
import { renderTemplate } from '../../scripts/generator/lib/template-renderer.mjs';
import { loadOfslPackagePlan } from '../../scripts/lib/ofsl-package-plan-loader.mjs';
import { resolveOfslLayoutPath, resolveOfslOutputLayout } from '../../scripts/lib/ofsl-output-layout.mjs';
import { runMaterialize } from '../../scripts/sdk/materialize-delivery.mjs';
import { nativeBinaryArtifactSpecs } from '../../scripts/native/native-artifact-specs.mjs';
import { assembleSdkCompositionPackage } from '../../scripts/sdk/assemble-sdk-composition-package.mjs';
import { packOne } from '../../scripts/sdk/pack.mjs';
import { runGenerator } from '../../scripts/generator/generate-from-idl.mjs';
import { buildConsumerManifest } from '../../scripts/sdk/build-consumer-manifest.mjs';
import { buildPermissionCatalog } from '../../scripts/generator/lib/permission-catalog.mjs';

const root = resolve(import.meta.dirname, '../..');
const task = resolve(root, 'temp/p42-resume-sdk-package-name-fix-20261017');
const json = (path) => JSON.parse(readFileSync(resolve(root, path), 'utf8'));
const config = json('openfsn.package.json');
config.version = '9.0.0';
config.extensions['openfsn.ofsl'].options.native = { libraryGroups: [] };
config.extensions['openfsn.ofsl'].options.packages = {
  'unit:network_http': { version: '4.0.0', dependencies: { 'composition:network': { range: '^5.0.0', kinds: ['sdk'] } } },
  'unit:numeric': { version: '4.0.0' },
  'composition:network': { version: '5.0.0' },
  'composition:ofstd': { version: '7.0.0' }, 'unit:foundation': { version: '4.0.0' },
  'support:runtime': { version: '2.0.0' }, 'support:consumer-kit': { version: '3.0.0' },
};
const packagePlan = resolveOfslPackagePlan({ config, modulesRegistry: json('ofsl/registry/modules.json'),
  supportPackages: { runtime: json('packages/ofsl-runtime/package.json'), 'consumer-kit': json('packages/ofsl-consumer-kit/package.json') } });
assert.equal(packagePlan.valid, true, JSON.stringify(packagePlan.diagnostics));

function fixture(t) {
  const temp = resolve(root, 'temp');
  assert.equal(realpathSync(temp), temp);
  if (!existsSync(task)) {
    mkdirSync(task);
    writeFileSync(resolve(task, 'README.md'), '# Plan0042 I2 SDK 测试\n本任务独占夹具与 npm cache；测试只删除自身 mkdtemp 子目录。\n', { flag: 'wx' });
  }
  assert.ok(lstatSync(task).isDirectory() && !lstatSync(task).isSymbolicLink());
  assert.equal(realpathSync(task), task);
  const directory = mkdtempSync(resolve(task, 'versions-'));
  t.after(() => {
    assert.equal(realpathSync(task), task);
    assert.equal(realpathSync(directory), directory);
    rmSync(directory, { recursive: true });
  });
  return directory;
}

for (const fail of [false, true]) test(`临时 manifest 按包计划投影独立版本与依赖并恢复原 bytes（抛错=${fail}）`, (t) => {
  const directory = fixture(t);
  const path = resolve(directory, 'package.json');
  const bytes = Buffer.from('{\r\n  "name":"@openfsn/ofsl-network-http","version":"0.0.1","dependencies":{"@openfsn/ofsl-runtime":"0.0.1","@openfsn/ofsl-network":"0.0.1"}\r\n}\r\n');
  writeFileSync(path, bytes);
  const run = () => withTemporaryPackageVersions([{ name: '@openfsn/ofsl-network-http', dir: directory }], packagePlan, () => {
    const manifest = JSON.parse(readFileSync(path, 'utf8'));
    assert.equal(manifest.version, '4.0.0');
    assert.equal(manifest.dependencies['@openfsn/ofsl-runtime'], '2.0.0');
    assert.equal(manifest.dependencies['@openfsn/ofsl-network'], '^5.0.0');
    if (fail) throw new Error('事务调用方失败');
  });
  if (fail) assert.throws(run, /事务调用方失败/u); else run();
  assert.deepEqual(readFileSync(path), bytes);
});

test('buildSDK 保留 import 实际依赖范围，不把依赖版本覆盖为本包版本', (t) => {
  const directory = fixture(t);
  const path = resolve(directory, 'package.json');
  writeFileSync(path, JSON.stringify({ name: '@openfsn/ofsl-network-http', version: '4.0.0', dependencies: { '@openfsn/ofsl-network': '^5.0.0' } }));
  synchronizeTypeScriptSdkPackageDependencies({ directory, packagePlan, compilerOptions: { paths: { '@openfsn/ofsl-network': ['Common.ts'] } } });
  assert.equal(JSON.parse(readFileSync(path, 'utf8')).dependencies['@openfsn/ofsl-network'], '^5.0.0');
});

test('下划线 unit 名贯通 canonical 事务和归档名，结束后恢复原 bytes', (t) => {
  const directory = fixture(t);
  const path = resolve(directory, 'package.json');
  const bytes = Buffer.from('{\r\n  "name":"@openfsn/old-name","version":"4.0.0"\r\n}\r\n');
  writeFileSync(path, bytes);
  const name = '@openfsn/ofsl-deterministic_random';
  withTemporaryCanonicalNpmPackageNames([{ name, dir: directory }], () => {
    assert.equal(JSON.parse(readFileSync(path, 'utf8')).name, name);
    assert.equal(npmArtifactFileName(name, '4.0.0'), 'openfsn-ofsl-deterministic_random-4.0.0.tgz');
  });
  assert.deepEqual(readFileSync(path), bytes);
});

test('buildSDK 不得漏掉带下划线的实际 import，未声明依赖须拒绝且不改包', (t) => {
  const directory = fixture(t);
  const path = resolve(directory, 'package.json');
  const bytes = JSON.stringify({ name: '@openfsn/ofsl-numeric', version: '4.0.0' });
  writeFileSync(path, bytes);
  assert.throws(() => synchronizeTypeScriptSdkPackageDependencies({ directory, packagePlan, packageId: 'unit:numeric',
    compilerOptions: { paths: { '@openfsn/ofsl-deterministic_random': ['Random.ts'] } } }), /实际 TypeScript import 不在包计划依赖中/u);
  assert.equal(readFileSync(path, 'utf8'), bytes);
});

test('buildSDK 对真实 Generator 中间名使用显式 qualifiedID，保留原包名与 import range', (t) => {
  const directory = fixture(t);
  const path = resolve(directory, 'package.json');
  writeFileSync(path, JSON.stringify({ name: '@openfsn/ofsl-network_http', version: '1.0.0', dependencies: { '@openfsn/ofsl-network': '1.0.0' } }));
  synchronizeTypeScriptSdkPackageDependencies({ directory, packagePlan, packageId: 'unit:network_http', compilerOptions: { paths: { '@openfsn/ofsl-network': ['Network.ts'] } } });
  const manifest = JSON.parse(readFileSync(path, 'utf8'));
  assert.equal(manifest.name, '@openfsn/ofsl-network_http');
  assert.equal(manifest.version, '4.0.0');
  assert.equal(manifest.dependencies['@openfsn/ofsl-network'], '^5.0.0');
});

test('buildSDK 对没有 family import 的真实包也投影自身独立版本及 runtime 依赖', (t) => {
  const directory = fixture(t);
  const path = resolve(directory, 'package.json');
  writeFileSync(path, JSON.stringify({ name: '@openfsn/ofsl-numeric', version: '1.0.0', dependencies: { '@openfsn/ofsl-runtime': '1.0.0' } }));
  synchronizeTypeScriptSdkPackageDependencies({ directory, packagePlan, packageId: 'unit:numeric' });
  const manifest = JSON.parse(readFileSync(path, 'utf8'));
  assert.equal(manifest.version, '4.0.0');
  assert.equal(manifest.dependencies['@openfsn/ofsl-runtime'], '2.0.0');
});

test('Generator 的 SDK 版本采用同一计划，产品 ABI 版本保持 suite', () => {
  const failures = [];
  const context = buildEmitContext({ idl: json('ofsl/idl/network_http/network_http.json'), requestedModuleName: 'network_http',
    sdkSurface: 'HTTP', sdkTargetIds: ['ts'], coreBinding: 'generated_core_anchor', packagePlan }, failures);
  assert.deepEqual(failures, []);
  assert.equal(context.packageVersion, '4.0.0');
  assert.equal(context.runtimeVersion, '2.0.0');
  assert.equal(context.tsSdkPackageDependencies.find((edge) => edge.name === '@openfsn/ofsl-network').range, '^5.0.0');
  assert.equal(context.repoVersion, json('openfsn.package.json').version);
});

test('OFSTD 容器 manifest 采用 composition 版本，foundation Core 独立', () => {
  const failures = [];
  const context = buildEmitContext({ idl: json('ofsl/idl/foundation/foundation.json'), requestedModuleName: 'foundation',
    sdkSurface: 'Foundation', sdkTargetIds: ['ts'], coreBinding: 'generated_core_anchor', packagePlan }, failures);
  assert.deepEqual(failures, []);
  assert.equal(context.packageVersion, '7.0.0');
  assert.equal(packagePlan.packages['unit:foundation'].version, '4.0.0');
  assert.equal(packagePlan.publications.filter((item) => item.name === '@openfsn/ofstd').length, 1);
});

test('SDK 全计划预检失败在 Generator 任意产物写入前拒绝，Native export-only 不加载包计划', (t) => {
  const directory = fixture(t);
  const invalidPlan = { valid: false, diagnostics: [{ code: 'fixture-invalid' }] };
  const result = runGenerator({ moduleNames: ['numeric'], outputRoot: directory, packagePlan: invalidPlan });
  assert.ok(result.failures.some((message) => message.includes('预检')));
  assert.deepEqual(readdirSync(directory), []);
  const failures = [];
  const context = buildEmitContext({ idl: json('ofsl/idl/numeric/numeric.json'), requestedModuleName: 'numeric', sdkSurface: 'Numeric',
    sdkTargetIds: [], coreBinding: 'generated_core_anchor', packagePlan: invalidPlan }, failures);
  assert.deepEqual(failures, []);
  assert.ok(context.nativeExportSurface.symbols.length > 0);
  assert.equal(context.packageVersion, undefined);
});

test('consumer 入口拒绝 release suite 与 Source 包计划不一致', (t) => {
  const directory = fixture(t);
  const sdkManifestPath = resolve(directory, 'manifest.json');
  writeFileSync(sdkManifestPath, JSON.stringify({ modules: ['numeric'], files: [] }));
  assert.throws(() => buildConsumerManifest({ sdkManifestPath, moduleNames: ['numeric'], releaseVersion: '0.8.0' }), /版本.*不一致/u);
});

test('loader 在 Native 原 owner 事实到齐后判定真实 build/static 依赖，不提前误拒', () => {
  const localConfig = structuredClone(config);
  localConfig.extensions['openfsn.ofsl'].options.native = { libraryGroups: [] };
  localConfig.extensions['openfsn.ofsl'].options.packages['unit:crypto_primitives'] = {
    dependencies: { 'unit:foundation': { range: '4.0.0', kinds: ['build', 'static'] } },
  };
  let calls = 0;
  const plan = loadOfslPackagePlan({ rootDir: root, config: localConfig, nativeFactsFactory() {
    calls += 1;
    return { units: { crypto_primitives: {
      runtime: 'fixture-runtime', platform: 'win32', arch: 'x64', compiler: 'fixture-compiler', crt: 'MD', configuration: 'Release', linkage: 'both',
      exports: [{ symbol: 'fixture_crypto', owner: 'crypto_primitives' }], sourceOwners: [{ source: 'fixture/crypto_primitives.cpp', owner: 'crypto_primitives' }], sharedCore: [],
      dependencies: [{ id: 'unit:foundation', kinds: ['build', 'static'] }],
    } } };
  } });
  assert.equal(calls, 1);
  assert.equal(plan.packages['unit:crypto_primitives'].dependencies['unit:foundation'].range, '4.0.0');
  assert.deepEqual(plan.packages['unit:crypto_primitives'].dependencies['unit:foundation'].kinds, ['build', 'static']);
});

test('loader 默认独立库读取真实 crypto_primitives/binary Native 源事实并保留范围', () => {
  const localConfig = json('openfsn.package.json');
  localConfig.extensions['openfsn.ofsl'].options.native = { libraryGroups: [] };
  localConfig.extensions['openfsn.ofsl'].options.packages = {
    'unit:binary': { version: '2.0.0' },
    'unit:crypto_primitives': { dependencies: { 'unit:binary': { range: '^2.0.0', kinds: ['static', 'build'] } } },
  };
  const plan = loadOfslPackagePlan({ rootDir: root, config: localConfig });
  assert.equal(plan.valid, true);
  assert.deepEqual(plan.packages['unit:crypto_primitives'].dependencies['unit:binary'], {
    range: '^2.0.0', kinds: ['build', 'static'], version: '2.0.0',
  });
  const library = plan.nativeLibraries.find((item) => item.id === 'crypto_primitives');
  assert.equal(library.verification, 'facts-checked');
  assert.ok(library.sharedCore.some((item) => item.owner === 'binary' && item.source.endsWith('.cpp')));
  assert.equal(plan.nativeLibraries.find((item) => item.id === 'numeric').verification, 'unverified');
});

test('loader 仅向 Native owner 传配置 Native 边的来源 unit 与 composition 成员', () => {
  const localConfig = json('openfsn.package.json');
  localConfig.extensions['openfsn.ofsl'].options.native = { libraryGroups: [] };
  localConfig.extensions['openfsn.ofsl'].options.packages = {
    'unit:crypto_primitives': { dependencies: { 'unit:binary': { range: '^2.0.0', kinds: ['static', 'build'] } } },
    'composition:network': { dependencies: { 'unit:binary': { range: '^2.0.0', kinds: ['dynamic'] } } },
    'unit:numeric': { dependencies: { 'support:runtime': { range: json('packages/ofsl-runtime/package.json').version, kinds: ['runtime'] } } },
  };
  let calls = 0;
  assert.throws(() => loadOfslPackagePlan({ rootDir: root, config: localConfig, nativeFactsFactory(input) {
    calls += 1;
    assert.deepEqual(input.moduleNames, ['crypto_primitives', ...json('ofsl/registry/modules.json').sdkCompositions.network.contractUnits]);
    return {};
  } }), /OFSL_PACKAGE_DEPENDENCY_EDGE_UNKNOWN/u);
  assert.equal(calls, 1);
});

test('loader 对 Native 来源未知 unit 在 owner 调用前拒绝，注入 facts 优先且不放宽未知边', () => {
  const localConfig = json('openfsn.package.json');
  localConfig.extensions['openfsn.ofsl'].options.native = { libraryGroups: [] };
  localConfig.extensions['openfsn.ofsl'].options.packages = {
    'unit:unknown_fixture': { dependencies: { 'unit:binary': { range: '2.0.0', kinds: ['static'] } } },
  };
  let calls = 0;
  const nativeFactsFactory = () => { calls += 1; return {}; };
  assert.throws(() => loadOfslPackagePlan({ rootDir: root, config: localConfig, nativeFactsFactory }), /OFSL_PACKAGE_ID_UNKNOWN/u);
  localConfig.extensions['openfsn.ofsl'].options.packages = {
    'unit:crypto_primitives': { dependencies: { 'unit:numeric': { range: '2.0.0', kinds: ['static'] } } },
  };
  assert.throws(() => loadOfslPackagePlan({ rootDir: root, config: localConfig, nativeFacts: {}, nativeFactsFactory }), /OFSL_PACKAGE_DEPENDENCY_EDGE_UNKNOWN/u);
  assert.equal(calls, 0);
});

test('loader 的最终 Native 预检仍拒绝不兼容 range 与无事实 kind', () => {
  const localConfig = json('openfsn.package.json');
  localConfig.extensions['openfsn.ofsl'].options.native = { libraryGroups: [] };
  const nativeFacts = { units: { crypto_primitives: { dependencies: [{ id: 'unit:binary', kinds: ['static', 'build'] }] } } };
  for (const [range, kinds, expected] of [
    ['^99.0.0', ['static'], /OFSL_PACKAGE_DEPENDENCY_INCOMPATIBLE/u],
    ['2.0.0', ['dynamic'], /OFSL_PACKAGE_DEPENDENCY_KIND_UNKNOWN/u],
  ]) {
    localConfig.extensions['openfsn.ofsl'].options.packages = {
      'unit:binary': { version: '2.0.0' },
      'unit:crypto_primitives': { dependencies: { 'unit:binary': { range, kinds } } },
    };
    assert.throws(() => loadOfslPackagePlan({ rootDir: root, config: localConfig, nativeFacts }), expected);
  }
});

function write(path, content) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, typeof content === 'string' ? content : `${JSON.stringify(content, null, 2)}\n`);
}

test('composition 成员异版本合法，最终 facade 使用独立版本且保留各 unit WASM', (t) => {
  const directory = fixture(t);
  const localConfig = structuredClone(config);
  localConfig.extensions['openfsn.ofsl'].options.native = { libraryGroups: [] };
  const registry = json('ofsl/registry/modules.json');
  const units = registry.sdkCompositions.network.contractUnits;
  for (const [index, unit] of units.entries()) localConfig.extensions['openfsn.ofsl'].options.packages[`unit:${unit}`] = { version: `${index + 10}.0.0` };
  write(resolve(directory, 'openfsn.package.json'), localConfig);
  write(resolve(directory, 'ofsl/registry/modules.json'), registry);
  for (const key of ['runtime', 'consumer-kit']) write(resolve(directory, `packages/ofsl-${key}/package.json`), json(`packages/ofsl-${key}/package.json`));
  const plan = loadOfslPackagePlan({ rootDir: directory });
  const generatedRoot = resolve(directory, 'generated');
  const networkCatalogContexts = [];
  for (const unit of units) {
    const idl = json(`ofsl/idl/${unit}/${unit}.json`);
    write(resolve(directory, `ofsl/idl/${unit}/${unit}.json`), idl);
    const catalogFailures = [];
    const unitContext = buildEmitContext({ idl, requestedModuleName: unit, sdkSurface: registry.modules[unit].sdkSurface,
      coreBinding: registry.modules[unit].coreBinding, sdkTargetIds: [] }, catalogFailures);
    assert.deepEqual(catalogFailures, []);
    networkCatalogContexts.push(unitContext);
    write(resolve(generatedRoot, `metadata/permission-catalog/${unit}.json`), `${JSON.stringify(buildPermissionCatalog([unitContext]))}\n`);
    const surface = registry.modules[unit].sdkSurface;
    for (const suffix of ['.js', '.d.ts', 'Types.js', 'Types.d.ts']) write(resolve(generatedRoot, `ts/${unit}/${surface}${suffix}`), 'export {};\n');
    mkdirSync(resolve(generatedRoot, `ts/${unit}/owners`));
    write(resolve(generatedRoot, `ts/${unit}/package.json`), { name: `@openfsn/ofsl-${unit}`, version: plan.packages[`unit:${unit}`].version, dependencies: { '@openfsn/ofsl-runtime': '2.0.0' } });
    write(resolve(generatedRoot, `wasm/${unit}/${unit}.js`), `export const unit = '${unit}';\n`);
    write(resolve(generatedRoot, `wasm/${unit}/${unit}.wasm`), `独立 WASM 夹具 ${unit}`);
  }
  write(resolve(generatedRoot, 'metadata/permission-catalog/network.json'), `${JSON.stringify(buildPermissionCatalog(networkCatalogContexts))}\n`);
  const descriptor = assembleSdkCompositionPackage({ rootDir: directory, generatedRoot, compositionName: 'network', packagePlan: plan });
  const manifest = JSON.parse(readFileSync(resolve(descriptor.dir, 'package.json'), 'utf8'));
  assert.equal(manifest.version, '5.0.0');
  assert.equal(manifest.dependencies['@openfsn/ofsl-runtime'], '2.0.0');
  for (const unit of units) assert.equal(readFileSync(resolve(descriptor.dir, `units/${unit}/${unit}.wasm`), 'utf8'), `独立 WASM 夹具 ${unit}`);
});

test('suite9/unit4/runtime2/consumer3 经过模板、真实 pack、materialize 与 consumer 保持独立', async (t) => {
  const directory = fixture(t);
  const localConfig = structuredClone(config);
  localConfig.extensions['openfsn.ofsl'].options.native = { libraryGroups: [] };
  localConfig.extensions['openfsn.ofsl'].options.packages = {
    'unit:numeric': { version: '4.0.0', dependencies: { 'support:runtime': { range: '^2.0.0', kinds: ['runtime'] } } },
    'support:runtime': { version: '2.0.0' }, 'support:consumer-kit': { version: '3.0.0' },
  };
  localConfig.extensions['openfsn.ofsl'].options.profiles = ['numeric'];
  const registry = json('ofsl/registry/modules.json');
  registry.activeProfiles = ['numeric'];
  registry.modules = { numeric: { ...registry.modules.numeric, sdkTargets: ['ts'] } };
  registry.sdkCompositions = {};
  registry.familyValueBindings = [];
  const numericIdl = json('ofsl/idl/numeric/numeric.json');
  write(resolve(directory, 'openfsn.package.json'), localConfig);
  write(resolve(directory, 'ofsl/registry/modules.json'), registry);
  write(resolve(directory, 'ofsl/registry/sdk-targets.json'), json('ofsl/registry/sdk-targets.json'));
  write(resolve(directory, 'ofsl/idl/numeric/numeric.json'), numericIdl);
  for (const key of ['runtime', 'consumer-kit']) write(resolve(directory, `packages/ofsl-${key}/package.json`), json(`packages/ofsl-${key}/package.json`));
  write(resolve(directory, 'packages/ofsl-runtime/dist/index.js'), 'export const fixture = true;\n');
  const plan = loadOfslPackagePlan({ rootDir: directory });
  const layout = resolveOfslOutputLayout({ sourceRoot: directory, outputBaseRoot: directory });
  const failures = [];
  const context = buildEmitContext({ idl: numericIdl, requestedModuleName: 'numeric', sdkSurface: 'Numeric',
    sdkTargetIds: ['ts'], coreBinding: 'generated_core_anchor', packageLicense: localConfig.license, packagePlan: plan }, failures);
  write(resolve(layout.paths.generated, 'metadata/permission-catalog/numeric.json'), `${JSON.stringify(buildPermissionCatalog([context]))}\n`);
  const manifest = JSON.parse(renderTemplate('generator/templates/ts_sdk/package.json.ejs', context, failures));
  assert.deepEqual(failures, []);
  assert.equal(manifest.version, '4.0.0');
  assert.equal(manifest.dependencies['@openfsn/ofsl-runtime'], '^2.0.0');
  // 此夹具只验版本传递；WASM/Core/API 行为由原真实交付门禁负责。
  delete manifest.exports['./api'];
  const packageRoot = resolve(layout.paths.generated, 'ts/numeric');
  write(resolve(packageRoot, 'package.json'), manifest);
  for (const name of ['Numeric.ts', 'Numeric.js', 'Numeric.d.ts', 'NumericTypes.ts', 'NumericTypes.js', 'NumericTypes.d.ts']) write(resolve(packageRoot, name), 'export {};\n');
  for (const logical of ['cpp/c_api/ofsn_numeric.h', ...['ofsn_alloc', 'ofsn_authority', 'ofsn_context', 'ofsn_runtime_debug', 'ofsn_policy', 'ofsn_random', 'ofsn_runtime', 'ofsn_security_limits', 'ofsn_status'].map((name) => `cpp/runtime/${name}.h`),
    'dist/wasm/numeric/numeric.wasm', 'dist/wasm/numeric/numeric.js', 'dist/wasm/numeric/exports.cmake',
    ...nativeBinaryArtifactSpecs({ unit: 'numeric', cppSdkMode: 'none' }).map((item) => item.path)]) {
    write(resolveOfslLayoutPath(layout, logical), `版本链路夹具 ${logical}\n`);
  }
  mkdirSync(layout.paths.packages, { recursive: true });
  const packages = [{ name: '@openfsn/ofsl-numeric', dir: packageRoot }, ...['runtime', 'consumer-kit'].map((key) => ({ name: `@openfsn/ofsl-${key}`, dir: resolve(directory, `packages/ofsl-${key}`) }))];
  withTemporaryPackageVersions(packages, plan, () => {
    for (const pkg of packages) packOne(pkg, 'npm', layout.paths.packages, { stagingRoot: task });
  });
  const sourceText = readFileSync(resolve(packageRoot, 'package.json'));
  await runMaterialize({ skipBuild: true, sourceRoot: directory, outputRoot: directory, moduleNames: ['numeric'],
    releaseVersion: '9.0.0', packagePlan: plan, allowMissingPackageApiForTests: true });
  for (const surface of ['ts', 'js']) {
    const staged = JSON.parse(readFileSync(resolve(layout.paths.sdk, `modules/numeric/${surface}/package.json`), 'utf8'));
    assert.equal(staged.version, '4.0.0');
    assert.equal(staged.dependencies['@openfsn/ofsl-runtime'], '^2.0.0');
  }
  assert.equal(JSON.parse(readFileSync(resolve(layout.paths.sdk, 'modules/numeric/ts/runtime/package.json'), 'utf8')).version, '2.0.0');
  const consumer = JSON.parse(readFileSync(resolve(layout.paths.sdk, 'consumer/consumer-manifest.json'), 'utf8'));
  for (const pkg of consumer.packages) {
    const expected = pkg.name === '@openfsn/ofsl-numeric' ? '4.0.0' : pkg.name === '@openfsn/ofsl-runtime' ? '2.0.0' : '3.0.0';
    assert.equal(pkg.version, expected);
    assert.equal(pkg.artifact.exists, true);
    assert.ok(pkg.artifact.path.endsWith(`-${expected}.tgz`));
  }
  assert.deepEqual(readFileSync(resolve(packageRoot, 'package.json')), sourceText);
});
