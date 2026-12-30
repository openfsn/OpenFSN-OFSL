import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

import {
  assertVersionSourceTemplates,
  assertConsumerManifestMaterialized,
  assertConsumerManifestVersions as checkConsumerManifestVersions,
  assertSdkDeliveryManifest,
  assertVersionEntries,
  collectVersionState,
  collectVersionEntries,
  CONSUMER_MANIFEST_SCHEMA_VERSION,
  resolveExpectedVersion,
  resolveVersionSyncProfile,
} from '../../scripts/quality/check-version-sync.mjs';
import * as versionSync from '../../scripts/quality/check-version-sync.mjs';
import { collectModulePackDescriptors } from '../../scripts/sdk/sdk-packages.mjs';
import { buildConsumerManifest } from '../../scripts/sdk/build-consumer-manifest.mjs';
import { expectedReleaseVersion } from '../../scripts/release/module-profiles.mjs';
import { repoRoot } from '../../scripts/sdk/sdk-packages.mjs';
import { readRepositoryVersion } from '../../scripts/lib/ofsl-contract-utils.mjs';
import { loadOfslPackageConfig } from '../../scripts/lib/ofsl-package-config.mjs';
import { syncNpmMetadata } from '../../scripts/config/sync-npm-metadata.mjs';
import { renderTemplate } from '../../scripts/generator/lib/template-renderer.mjs';
import { cleanupRepoTempDir, mkRepoTempDir } from '../framework/temp-root.mjs';
import { loadOfslPackagePlan, findOfslPackage, ofslNpmDependencies } from '../../scripts/lib/ofsl-package-plan-loader.mjs';

const rootPackage = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
const productConfig = JSON.parse(readFileSync(new URL('../../openfsn.package.json', import.meta.url), 'utf8'));

function fixturePackagePlan(version = '1.0.0', overrides = {}) {
  const config = structuredClone(productConfig);
  config.version = version;
  config.extensions['openfsn.ofsl'].options.packages = overrides;
  return loadOfslPackagePlan({ config, supportPackages: {
    runtime: { name: '@openfsn/ofsl-runtime', version },
    'consumer-kit': { name: '@openfsn/ofsl-consumer-kit', version },
  } });
}

function assertConsumerManifestVersions(manifest, version, options = {}) {
  return checkConsumerManifestVersions(manifest, version, { packagePlan: fixturePackagePlan(version), ...options });
}

function createRuntimeVersionSources({ productVersion, abiVersion, ofstdVersion, templateAbiVersion }) {
  const versionDefines = (prefix, version) => {
    const [major, minor, patch] = version.split('.');
    return `#define ${prefix}_MAJOR ${major}\n#define ${prefix}_MINOR ${minor}\n#define ${prefix}_PATCH ${patch}`;
  };
  const template = [
    versionDefines('OFSN_ABI_VERSION', templateAbiVersion),
    '#define OFSN_OFSTD_VERSION_MAJOR <%= repoVersionMajor %>',
    '#define OFSN_OFSTD_VERSION_MINOR <%= repoVersionMinor %>',
    '#define OFSN_OFSTD_VERSION_PATCH <%= repoVersionPatch %>',
  ].join('\n');
  const header = [
    versionDefines('OFSN_ABI_VERSION', abiVersion),
    versionDefines('OFSN_OFSTD_VERSION', ofstdVersion),
  ].join('\n');
  return new Map([
    ['openfsn.package.json', `${JSON.stringify({ version: productVersion }, null, 2)}\n`],
    ['generator/templates/foundation/abi.h.ejs', template],
    ['cpp/runtime/ofsn_abi.h', header],
  ]);
}

function writeProductConfig(rootDir, version) {
  writeFileSync(resolve(rootDir, 'openfsn.package.json'), `${JSON.stringify({ ...productConfig, version }, null, 2)}\n`, 'utf8');
}

function assertProductConfigFailure(action, message) {
  assert.throws(action, (error) => /openfsn\.package\.json|version|SemVer/u.test(
    `${error.message}\n${JSON.stringify(error.diagnostics ?? [])}`,
  ), message);
}

test('根 openfsn.package.json 是唯一 OFSL release version owner', () => {
  const repositoryVersion = readRepositoryVersion();
  assert.equal(productConfig.version, repositoryVersion);
  assert.equal(rootPackage.version, repositoryVersion);

  const state = collectVersionState();
  const sourceEntries = state.entries.filter((entry) => entry.path.startsWith('packages/'));
  const rootEntry = state.entries.find((entry) => entry.path === 'package.json');
  assert.equal(rootEntry?.version, repositoryVersion);

  const runtime = sourceEntries.find((entry) => entry.path === 'packages/ofsl-runtime/package.json');
  const consumerKit = sourceEntries.find((entry) => entry.path === 'packages/ofsl-consumer-kit/package.json');
  const codegenKit = sourceEntries.find((entry) => entry.path === 'packages/codegen-kit/package.json');
  assert.equal(runtime?.version, JSON.parse(readFileSync(resolve(repoRoot, runtime.path), 'utf8')).version);
  assert.equal(consumerKit?.version, JSON.parse(readFileSync(resolve(repoRoot, consumerKit.path), 'utf8')).version);
  assert.equal(consumerKit?.versionDomain, 'component');
  assert.equal(codegenKit?.versionDomain, 'component');
  assert.equal(codegenKit?.version, JSON.parse(readFileSync(resolve(repoRoot, codegenKit.path), 'utf8')).version);
  assert.doesNotThrow(() => assertVersionEntries(
    sourceEntries.filter((entry) => entry.versionDomain === 'release'),
    repositoryVersion,
  ));
  assert.doesNotThrow(() => assertVersionSourceTemplates());
});

test('OFSTD package manifest 传播独立包版本和 runtime 受控范围', () => {
  const repoVersion = '2.3.4-rc.1+build.9';
  const failures = [];
  const rendered = renderTemplate('generator/templates/foundation/package.json.ejs', {
    repoVersion,
    packageVersion: '3.1.0',
    tsSdkRuntimeDependencyRange: '^1.2.0',
    foundationSdkOwners: [],
    packageLicense: 'Apache-2.0',
    packageLicenseJson: JSON.stringify('Apache-2.0'),
    packageApiExportTargetJson: JSON.stringify('./api/index.js'),
    packageApiFilesEntryJson: JSON.stringify('api/'),
  }, failures);

  assert.deepEqual(failures, []);
  const manifest = JSON.parse(rendered);
  assert.equal(manifest.version, '3.1.0');
  assert.equal(manifest.dependencies['@openfsn/ofsl-runtime'], '^1.2.0');
  assert.doesNotThrow(() => assertVersionSourceTemplates());
});

test('版本门禁按唯一包计划精确验独立 unit/composition/support 及依赖范围', () => {
  const packagePlan = fixturePackagePlan('2.0.0', {
    'support:runtime': { version: '1.2.3' },
    'support:consumer-kit': { version: '4.0.0' },
    'unit:numeric': { version: '3.0.0', dependencies: {
      'support:runtime': { range: '^1.2.0', kinds: ['runtime'] },
    } },
    'composition:ofstd': { version: '5.0.0', dependencies: {
      'support:runtime': { range: '~1.2.0', kinds: ['runtime'] },
    } },
  });
  const entries = ['support:runtime', 'support:consumer-kit', 'unit:numeric', 'composition:ofstd'].map((id) => {
    const descriptor = findOfslPackage(packagePlan, id);
    return { path: `candidate/${id}/package.json`, name: descriptor.name, expectedName: descriptor.name,
      target: id === 'support:consumer-kit' ? 'consumer-kit' : null,
      version: descriptor.version, dependencies: ofslNpmDependencies(packagePlan, descriptor) };
  });
  assert.doesNotThrow(() => assertVersionEntries(entries, '2.0.0', { packagePlan }));
  assert.doesNotThrow(() => checkConsumerManifestVersions({
    schemaVersion: CONSUMER_MANIFEST_SCHEMA_VERSION, packages: entries,
  }, '2.0.0', { packagePlan }));
  for (const [field, value, pattern] of [
    ['version', '2.0.0', /version 2\.0\.0 does not match 3\.0\.0/u],
    ['dependencies', { '@openfsn/ofsl-runtime': '2.0.0' }, /runtime dependency/u],
    ['name', '@openfsn/ofsl-crypto', /name/u],
  ]) {
    assert.throws(() => assertVersionEntries(entries.map((entry, index) => index === 2
      ? { ...entry, [field]: value } : entry), '2.0.0', { packagePlan }), pattern);
  }
  assert.throws(() => checkConsumerManifestVersions({
    schemaVersion: CONSUMER_MANIFEST_SCHEMA_VERSION,
    packages: entries.map((entry, index) => index === 3 ? { ...entry, version: '2.0.0' } : entry),
  }, '2.0.0', { packagePlan }), /version 2\.0\.0 does not match 5\.0\.0/u);
});

test('模板门禁拒绝将包版本或依赖范围退回 suite 常量', () => {
  for (const [path, from, to] of [
    ['generator/templates/ts_sdk/package.json.ejs', '<%= packageVersion %>', '<%= repoVersion %>'],
    ['generator/templates/ts_sdk/package.json.ejs', '<%= dependency.range %>', '<%= repoVersion %>'],
    ['generator/templates/foundation/package.json.ejs', '<%= tsSdkRuntimeDependencyRange %>', '2.0.0'],
    ['generator/templates/foundation/package.json.ejs', '<%= packageVersion %>', '<%= repoVersion %>'],
    ['generator/templates/foundation/abi.h.ejs', '<%= repoVersionMajor %>', '2'],
  ]) {
    assert.throws(() => assertVersionSourceTemplates({ readText: (current) => {
      const source = readFileSync(resolve(repoRoot, current), 'utf8');
      return current === path ? source.replace(from, to) : source;
    } }), /SDK 版本传播源校验失败/u);
  }
});

test('source 支持包保持自身版本且候选精确验 effective override', (t) => {
  const fixtureRoot = mkRepoTempDir(repoRoot, ['version-effective-override'], `case-${process.pid}`);
  t.after(() => cleanupRepoTempDir(repoRoot, fixtureRoot));
  const writeManifest = (path, value) => {
    mkdirSync(resolve(fixtureRoot, path, '..'), { recursive: true });
    writeFileSync(resolve(fixtureRoot, path), `${JSON.stringify(value)}\n`, 'utf8');
  };
  writeManifest('package.json', { ...rootPackage, version: '2.0.0' });
  writeManifest('packages/codegen-kit/package.json', { name: '@openfsn/codegen-kit', version: '0.8.0' });
  writeManifest('packages/ofsl-runtime/package.json', { name: '@openfsn/ofsl-runtime', version: '0.9.0' });
  writeManifest('packages/ofsl-consumer-kit/package.json', { name: '@openfsn/ofsl-consumer-kit', version: '0.7.0' });
  const packagePlan = fixturePackagePlan('2.0.0', {
    'support:runtime': { version: '1.2.3' },
    'unit:numeric': { version: '3.0.0', dependencies: {
      'support:runtime': { range: '~1.2.0', kinds: ['runtime'] },
    } },
  });
  const deliveryRoot = resolve(fixtureRoot, 'candidate');
  const candidatePath = 'candidate/modules/numeric/ts/package.json';
  const descriptor = findOfslPackage(packagePlan, 'unit:numeric');
  const candidate = { name: descriptor.name, version: descriptor.version,
    dependencies: ofslNpmDependencies(packagePlan, descriptor) };
  writeManifest(candidatePath, candidate);
  const collect = () => collectVersionState({ sourceRoot: fixtureRoot, moduleName: 'numeric', deliveryRoot, packagePlan });
  const state = collect();
  assert.equal(state.entries.find((entry) => entry.name === '@openfsn/ofsl-runtime').version, '0.9.0');
  assert.doesNotThrow(() => assertVersionEntries(state.entries, '2.0.0', { packagePlan }));
  assert.throws(() => assertVersionEntries(state.entries.map((entry) => entry.path === 'package.json'
    ? { ...entry, version: '9.0.0' } : entry), '2.0.0', { packagePlan }), /package\.json version 9\.0\.0 does not match 2\.0\.0/u);
  writeManifest(candidatePath, { ...candidate, dependencies: { '@openfsn/ofsl-runtime': '1.2.3' } });
  assert.throws(() => assertVersionEntries(collect().entries, '2.0.0', { packagePlan }), /runtime dependency 1\.2\.3 does not match ~1\.2\.0/u);
});

test('产品配置的 OFSL profiles 是唯一活动 registry 的非空无重复子集', () => {
  assert.doesNotThrow(() => versionSync.assertProductConfigRegistryBindings({ sourceRoot: repoRoot }));
  const subsetConfig = structuredClone(productConfig);
  subsetConfig.extensions['openfsn.ofsl'].options.profiles = ['crypto'];
  assert.doesNotThrow(() => versionSync.assertProductConfigRegistryBindings({ sourceRoot: repoRoot, config: subsetConfig }));
  const inactiveConfig = structuredClone(subsetConfig);
  inactiveConfig.extensions['openfsn.ofsl'].options.profiles = ['nonexistent_inactive_profile'];
  assert.throws(
    () => versionSync.assertProductConfigRegistryBindings({ sourceRoot: repoRoot, config: inactiveConfig }),
    /profiles 必须是.*子集/u,
  );
  const duplicateConfig = structuredClone(subsetConfig);
  duplicateConfig.extensions['openfsn.ofsl'].options.profiles = ['crypto', 'crypto'];
  assert.throws(
    () => versionSync.assertProductConfigRegistryBindings({ sourceRoot: repoRoot, config: duplicateConfig }),
    /profiles 必须是.*子集/u,
  );
});

test('产品 buildDependencies 精确匹配工具包自身版本域', () => {
  assert.deepEqual(
    versionSync.assertBuildDependencyVersions({ sourceRoot: repoRoot, config: productConfig }),
    ['@openfsn/codegen-kit', '@openfsn/package-config'],
  );
  const driftingConfig = structuredClone(productConfig);
  driftingConfig.buildDependencies['@openfsn/package-config'] = '^1.0.0';
  assert.throws(
    () => versionSync.assertBuildDependencyVersions({ sourceRoot: repoRoot, config: driftingConfig }),
    /buildDependencies\.@openfsn\/package-config 必须精确等于/u,
  );
});

test('npm metadata 单向同步并保留 root workspace 身份与独立工具包版本', (t) => {
  const fixtureRoot = mkRepoTempDir(repoRoot, ['version-metadata-sync'], `case-${process.pid}`);
  t.after(() => cleanupRepoTempDir(repoRoot, fixtureRoot));
  const version = '2.3.4-rc.1+build.9';
  writeProductConfig(fixtureRoot, version);
  mkdirSync(resolve(fixtureRoot, 'packages/ofsl-runtime'), { recursive: true });
  mkdirSync(resolve(fixtureRoot, 'packages/ofsl-consumer-kit'), { recursive: true });
  mkdirSync(resolve(fixtureRoot, 'packages/codegen-kit'), { recursive: true });
  mkdirSync(resolve(fixtureRoot, 'packages/package-config'), { recursive: true });

  const rootManifest = structuredClone(rootPackage);
  rootManifest.version = '9.9.9';
  rootManifest.description = '旧描述';
  rootManifest.license = 'MIT';
  rootManifest.author = '旧作者';
  rootManifest.repository = '旧仓库';
  rootManifest.homepage = 'https://old.example';
  rootManifest.bugs = { url: 'https://old.example/issues' };
  rootManifest.keywords = ['old'];
  const preservedRootFields = Object.fromEntries(
    ['name', 'private', 'scripts', 'dependencies', 'workspaces', 'packageManager']
      .map((key) => [key, structuredClone(rootManifest[key])]),
  );
  const writeManifest = (path, value) => writeFileSync(
    resolve(fixtureRoot, path), `${JSON.stringify(value, null, 2)}\n`, 'utf8',
  );
  writeManifest('package.json', rootManifest);
  writeManifest('packages/ofsl-runtime/package.json', { name: '@openfsn/ofsl-runtime', version: '9.9.9' });
  writeManifest('packages/ofsl-consumer-kit/package.json', { name: '@openfsn/ofsl-consumer-kit', version: '9.9.9' });
  writeManifest('packages/codegen-kit/package.json', { name: '@openfsn/codegen-kit', version: '0.8.0' });
  writeManifest('packages/package-config/package.json', { name: '@openfsn/package-config', version: '1.0.0' });

  const staleBytes = readFileSync(resolve(fixtureRoot, 'package.json'));
  assert.throws(() => syncNpmMetadata({ sourceRoot: fixtureRoot, checkOnly: true }), /尚未从 openfsn\.package\.json 同步/u);
  assert.deepEqual(readFileSync(resolve(fixtureRoot, 'package.json')), staleBytes);
  assert.deepEqual(syncNpmMetadata({ sourceRoot: fixtureRoot }), [
    'package.json',
  ]);

  const syncedRoot = JSON.parse(readFileSync(resolve(fixtureRoot, 'package.json'), 'utf8'));
  assert.equal(syncedRoot.version, version);
  assert.equal(syncedRoot.description, productConfig.description);
  assert.equal(syncedRoot.license, productConfig.license);
  assert.deepEqual(syncedRoot.author, { name: productConfig.author, email: productConfig.authorEmail });
  assert.deepEqual(syncedRoot.repository, { type: 'git', url: productConfig.repositoryURL });
  assert.equal(syncedRoot.homepage, productConfig.homepageURL);
  assert.deepEqual(syncedRoot.bugs, { url: productConfig.bugsURL });
  assert.deepEqual(syncedRoot.keywords, productConfig.keywords);
  for (const [key, value] of Object.entries(preservedRootFields)) {
    assert.deepEqual(syncedRoot[key], value, `${key} 必须保持 npm workspace 身份`);
  }
  assert.equal(JSON.parse(readFileSync(resolve(fixtureRoot, 'packages/ofsl-runtime/package.json'), 'utf8')).version, '9.9.9');
  assert.equal(JSON.parse(readFileSync(resolve(fixtureRoot, 'packages/ofsl-consumer-kit/package.json'), 'utf8')).version, '9.9.9');
  assert.equal(JSON.parse(readFileSync(resolve(fixtureRoot, 'packages/codegen-kit/package.json'), 'utf8')).version, '0.8.0');
  assert.equal(JSON.parse(readFileSync(resolve(fixtureRoot, 'packages/package-config/package.json'), 'utf8')).version, '1.0.0');
  assert.deepEqual(syncNpmMetadata({ sourceRoot: fixtureRoot, checkOnly: true }), []);
  const beforeInvalid = readFileSync(resolve(fixtureRoot, 'package.json'));
  writeManifest('packages/ofsl-runtime/package.json', { name: '@openfsn/ofsl-runtime', version: '01.2.3' });
  assert.throws(() => syncNpmMetadata({ sourceRoot: fixtureRoot }), /ofsl-runtime.*严格 SemVer/u);
  assert.deepEqual(readFileSync(resolve(fixtureRoot, 'package.json')), beforeInvalid);
});

test('版本 reader 从显式 SourceRoot 的产品配置读取严格 SemVer', (t) => {
  const fixtureRoot = resolve(repoRoot, 'temp', `repository-version-valid-${process.pid}`);
  mkdirSync(fixtureRoot, { recursive: true });
  t.after(() => rmSync(fixtureRoot, { recursive: true, force: true }));
  writeProductConfig(fixtureRoot, '2.3.4-rc.1+build.9');
  writeFileSync(resolve(fixtureRoot, 'VERSION'), '99.0.0\n', 'utf8');

  assert.equal(readRepositoryVersion({ sourceRoot: fixtureRoot }), '2.3.4-rc.1+build.9');
  assert.equal(readRepositoryVersion({ rootDir: fixtureRoot }), '2.3.4-rc.1+build.9');
  assert.throws(
    () => readRepositoryVersion({ sourceRoot: fixtureRoot, rootDir: repoRoot }),
    /sourceRoot 与兼容参数 rootDir/u,
  );
});

test('OFSL adapter 拒绝 registry 路径穿越且有效最小 SourceRoot 不要求复制 registry', (t) => {
  const fixtureRoot = mkRepoTempDir(repoRoot, ['ofsl-package-config'], `case-${process.pid}`);
  t.after(() => cleanupRepoTempDir(repoRoot, fixtureRoot));
  writeProductConfig(fixtureRoot, '3.4.5');
  assert.equal(readRepositoryVersion({ sourceRoot: fixtureRoot }), '3.4.5');

  const invalidConfig = structuredClone(productConfig);
  invalidConfig.extensions['openfsn.ofsl'].options.moduleRegistry = '../modules.json';
  writeFileSync(
    resolve(fixtureRoot, 'openfsn.package.json'),
    `${JSON.stringify(invalidConfig, null, 2)}\n`,
    'utf8',
  );
  assert.throws(() => loadOfslPackageConfig({ sourceRoot: fixtureRoot }), (error) => (
    error.diagnostics.some((item) => (
      item.code === 'OFSL_PACKAGE_EXTENSION_INVALID'
      && item.path === 'extensions.openfsn.ofsl.options.moduleRegistry'
    ))
  ));
});

test('版本 reader 拒绝缺失、BOM、非法 JSON 与非法 SemVer，且不回退 VERSION', (t) => {
  const fixtureRoot = resolve(repoRoot, 'temp', `repository-version-invalid-${process.pid}`);
  mkdirSync(fixtureRoot, { recursive: true });
  t.after(() => rmSync(fixtureRoot, { recursive: true, force: true }));

  writeFileSync(resolve(fixtureRoot, 'VERSION'), '99.0.0\n', 'utf8');
  assertProductConfigFailure(() => readRepositoryVersion({ sourceRoot: fixtureRoot }), '缺少产品配置时不得回退旧 VERSION');
  for (const [name, bytes] of [
    ['bom', Buffer.from([0xef, 0xbb, 0xbf, ...Buffer.from(JSON.stringify(productConfig), 'utf8')])],
    ['invalid-json', Buffer.from('{ invalid }\n', 'utf8')],
    ['missing-version', Buffer.from('{"name":"@openfsn/ofsl"}\n', 'utf8')],
    ['invalid-semver', Buffer.from('{"version":"01.0.0"}\n', 'utf8')],
    ['invalid-prerelease', Buffer.from('{"version":"1.0.0-01"}\n', 'utf8')],
    ['invalid-utf8', Buffer.from([0xc3, 0x28, 0x0a])],
  ]) {
    writeFileSync(resolve(fixtureRoot, 'openfsn.package.json'), bytes);
    assertProductConfigFailure(
      () => readRepositoryVersion({ sourceRoot: fixtureRoot }),
      name,
    );
  }
});

test('版本同步默认从产品配置读取且显式 CLI 版本优先', () => {
  assert.equal(resolveExpectedVersion([]), readRepositoryVersion());
  assert.equal(resolveExpectedVersion(['--version', '1.1.0']), '1.1.0');
  assert.equal(resolveExpectedVersion(['--version=1.2.3']), '1.2.3');
  assert.throws(() => resolveExpectedVersion(['--version']), /缺少 SemVer/u);
  assert.throws(() => resolveExpectedVersion(['--version=']), /需要有效 SemVer/u);
  assert.throws(() => resolveExpectedVersion(['--version', '01.0.0']), /无效.*SemVer/u);
});

test('默认 source version gate 不读取任意 dist package 或 consumer manifest', () => {
  const state = collectVersionState();
  assert.ok(state.entries.length > 0);
  assert.ok(state.entries.every((entry) => !entry.path.startsWith('dist/')));
  assert.deepEqual(state.missingPaths, []);
});

test('strict materialization 必须显式指定当前 candidate delivery root', () => {
  assert.throws(
    () => collectVersionState({ moduleName: 'ofstd', requireMaterialized: true }),
    /--delivery-root/,
  );
});

test('OFSTD release profile 从产品配置读取 product version', () => {
  assert.equal(expectedReleaseVersion('ofstd'), readRepositoryVersion());
});

test('当前生成能力版本与产品版本对齐，ABI 版本仍由 ABI 模板独立控制', () => {
  const versions = versionSync.assertRuntimeVersionContract();
  assert.equal(versions.productVersion, readRepositoryVersion());
  assert.equal(versions.capabilityVersion, readRepositoryVersion());
  assert.match(versions.abiVersion, /^\d+\.\d+\.\d+$/);
});

test('运行时版本检查器应暴露产品、ABI、能力三个独立版本域', () => {
  assert.equal(typeof versionSync.assertRuntimeVersionContract, 'function');
});

test('产品升到 1.1.0 时能力宏必须同步，而 ABI 兼容版本可保持 1.0.0', () => {
  const sources = createRuntimeVersionSources({
    productVersion: '1.1.0',
    abiVersion: '1.0.0',
    ofstdVersion: '1.1.0',
    templateAbiVersion: '1.0.0',
  });
  const readVersion = () => JSON.parse(sources.get('openfsn.package.json')).version;

  assert.deepEqual(
    versionSync.assertRuntimeVersionContract({ readText: (path) => sources.get(path), readVersion }),
    { productVersion: '1.1.0', abiVersion: '1.0.0', capabilityVersion: '1.1.0' },
  );
});

test('产品配置与生成 ABI 头文件的 OFSTD 版本漂移必须失败', () => {
  const sources = createRuntimeVersionSources({
    productVersion: '1.1.0',
    abiVersion: '1.0.0',
    ofstdVersion: '1.0.0',
    templateAbiVersion: '1.0.0',
  });
  const readVersion = () => JSON.parse(sources.get('openfsn.package.json')).version;

  assert.throws(
    () => versionSync.assertRuntimeVersionContract({ readText: (path) => sources.get(path), readVersion }),
    /OFSN_OFSTD_VERSION.*1\.0\.0.*1\.1\.0/,
  );
});

test('生成 ABI 头文件的 ABI 版本必须与唯一模板保持一致', () => {
  const sources = createRuntimeVersionSources({
    productVersion: '1.0.0',
    abiVersion: '1.1.0',
    ofstdVersion: '1.0.0',
    templateAbiVersion: '1.0.0',
  });

  assert.throws(
    () => versionSync.assertRuntimeVersionContract({ readText: (path) => sources.get(path) }),
    /OFSN_ABI_VERSION.*generator template/,
  );
});

test('候选包偏离有效包计划版本必须失败并指出路径', () => {
  assert.throws(
    () => assertVersionEntries([
      { path: 'candidate/runtime/package.json', name: '@openfsn/ofsl-runtime', version: '0.2.0' },
    ], '0.1.0', { packagePlan: fixturePackagePlan('0.1.0') }),
    /candidate\/runtime\/package\.json version 0\.2\.0/,
  );
});

test('TS SDK 的 runtime 依赖版本漂移必须失败', () => {
  assert.throws(
    () => assertVersionEntries([
      {
        path: 'dist/ts/crypto/package.json',
        name: '@openfsn/ofsl-crypto',
        version: '0.1.0',
        dependencies: { '@openfsn/ofsl-runtime': '0.2.0' },
      },
    ], '0.1.0', { packagePlan: fixturePackagePlan('0.1.0') }),
    /dist\/ts\/crypto\/package\.json runtime dependency 0\.2\.0 does not match 0\.1\.0/,
  );
});

test('consumer manifest 的公开包版本漂移必须失败', () => {
  assert.throws(
    () => assertConsumerManifestVersions({
      schemaVersion: CONSUMER_MANIFEST_SCHEMA_VERSION,
      packages: [
        { name: '@openfsn/ofsl-runtime', version: '0.1.0' },
        { name: '@openfsn/ofsl-consumer-kit', target: 'consumer-kit', version: '0.1.0' },
        { name: '@openfsn/ofstd', target: 'ts', version: '0.2.0' },
      ],
    }, '0.1.0'),
    /@openfsn\/ofstd version 0\.2\.0 does not match 0\.1\.0/,
  );
});

test('active consumer manifest 的 package/schema 版本同步应通过', () => {
  assert.doesNotThrow(() => assertConsumerManifestVersions({
    schemaVersion: CONSUMER_MANIFEST_SCHEMA_VERSION,
    packages: [
      { name: '@openfsn/ofsl-runtime', target: null, version: '1.0.0' },
        { name: '@openfsn/ofsl-consumer-kit', target: 'consumer-kit', version: '1.0.0' },
      { name: '@openfsn/ofstd', target: 'ts', version: '1.0.0' },
    ],
    targets: [{ id: 'ts' }],
  }, '1.0.0'));
});

test('consumer manifest 的 schema 域和已退役 target 必须失败关闭', () => {
  assert.throws(
    () => assertConsumerManifestVersions({
      schemaVersion: '1.0.0',
      packages: [
        { name: '@openfsn/ofsl-runtime', version: '1.0.0' },
      { name: '@openfsn/ofsl-consumer-kit', target: 'consumer-kit', version: '1.0.0' },
        { name: '@openfsn/ofsl-crypto-node', target: 'node', version: '1.0.0' },
      ],
      targets: [{ id: 'node' }],
    }, '1.0.0'),
    /schemaVersion[\s\S]*独立域[\s\S]*未注册 SDK target/,
  );
});

test('active package version 收集不应把 frozen Node/PHP/Java/Python 纳入默认门禁', () => {
  const state = collectVersionState();
  assert.deepEqual(
    state.missingPaths.filter((path) => /dist\/(node|php|java|python)\//.test(path)),
    [],
  );
  assert.equal(collectVersionEntries().length, state.entries.length);
});

test('strict materialization 缺少候选 consumer manifest 必须 fail-closed', () => {
  assert.throws(
    () => assertConsumerManifestMaterialized(false, true, 'temp/candidate/consumer/consumer-manifest.json'),
    /严格版本同步要求当前候选 consumer manifest 已物化：temp\/candidate\/consumer\/consumer-manifest\.json/,
  );
  assert.doesNotThrow(() => assertConsumerManifestMaterialized(false, false));
});

test('strict materialization 对显式 candidate root 精确收集所选 profile package', () => {
  const deliveryRoot = resolve(repoRoot, 'temp', `version-sync-candidate-${process.pid}`);
  const sourceExists = (absolutePath) => absolutePath.startsWith(resolve(repoRoot, 'packages'))
    || absolutePath === resolve(repoRoot, 'package.json')
    || existsSync(absolutePath);
  const hideCandidatePackages = (absolutePath) => sourceExists(absolutePath)
    && !absolutePath.replaceAll('\\', '/').includes('/temp/version-sync-candidate-');
  assert.throws(
    () => collectVersionState({
      moduleName: 'ofstd',
      deliveryRoot,
      requireMaterialized: true,
      pathExists: hideCandidatePackages,
    }),
    /版本同步所需 active SDK package 尚未物化：[\s\S]*temp\/version-sync-candidate-/u,
  );
});

test('ofstd candidate package 收集不读取默认 dist/ts 或 profile 外 package', () => {
  const profile = resolveVersionSyncProfile('ofstd');
  assert.ok(profile.moduleNames.includes('foundation'));
  assert.ok(profile.moduleNames.length > 1);
  const deliveryRoot = resolve(repoRoot, 'temp', `version-sync-candidate-scope-${process.pid}`);
  const state = collectVersionState({
    moduleName: 'ofstd',
    deliveryRoot,
    pathExists: (absolutePath) => !absolutePath.startsWith(deliveryRoot) && existsSync(absolutePath),
  });
  assert.equal(
    state.entries.some((entry) => entry.path.startsWith('dist/')),
    false,
  );
  assert.ok(state.missingPaths.length > 0);
  assert.ok(state.missingPaths.every((path) => path.includes('version-sync-candidate-scope-')));
  assert.equal(state.missingPaths.some((path) => path.includes('/crypto/')), false);
});

test('SDK delivery manifest 必须精确绑定版本、profile 与所选模块', () => {
  const deliveryRoot = resolve(repoRoot, 'temp', `version-sync-manifest-${process.pid}`);
  mkdirSync(deliveryRoot, { recursive: true });
  const profile = resolveVersionSyncProfile('ofstd');
  const manifestPath = resolve(deliveryRoot, 'manifest.json');
  try {
    writeFileSync(manifestPath, `${JSON.stringify({
      releaseVersion: '2.9.0',
      selection: { profile: 'id', modules: ['id_snowflake'] },
    })}\n`, 'utf8');
    assert.throws(
      () => assertSdkDeliveryManifest(deliveryRoot, '1.0.0', 'ofstd', profile),
      /releaseVersion 2\.9\.0 does not match 1\.0\.0/u,
    );
    writeFileSync(manifestPath, `${JSON.stringify({
      releaseVersion: '1.0.0',
      selection: { profile: 'ofstd', modules: [...profile.moduleNames] },
    })}\n`, 'utf8');
    assert.doesNotThrow(() => assertSdkDeliveryManifest(deliveryRoot, '1.0.0', 'ofstd', profile));
    writeFileSync(manifestPath, `${JSON.stringify({
      releaseVersion: '1.0.0',
      selection: { profile: 'ofstd', modules: ['foundation'] },
    })}\n`, 'utf8');
    assert.throws(
      () => assertSdkDeliveryManifest(deliveryRoot, '1.0.0', 'ofstd', profile),
      /selection\.modules 必须精确匹配/u,
    );
  } finally {
    rmSync(deliveryRoot, { recursive: true, force: true });
  }
});

test('ofstd consumer manifest 必须精确覆盖 materialized 全量 publishable package 交付', () => {
  const profile = resolveVersionSyncProfile('ofstd');
  const packagePlan = fixturePackagePlan('1.0.0');
  const composition = findOfslPackage(packagePlan, 'composition:ofstd');
  const publishableUnitIds = composition.units
    .map((unit) => `unit:${unit}`)
    .filter((id) => packagePlan.packages[id].publish);
  const packageIds = [
    'support:runtime',
    'support:consumer-kit',
    composition.id,
    ...publishableUnitIds,
  ];
  const manifest = {
    schemaVersion: CONSUMER_MANIFEST_SCHEMA_VERSION,
    modules: profile.moduleNames.map((id) => ({ id, sdkTargets: [...profile.sdkTargetIds] })),
    targets: profile.sdkTargetIds.map((id) => ({ id })),
    packages: packageIds.map((id) => {
      const descriptor = findOfslPackage(packagePlan, id);
      return {
        name: descriptor.name,
        module: id.startsWith('support:') ? null : descriptor.units[0],
        target: id === 'support:runtime' ? null : id === 'support:consumer-kit' ? 'consumer-kit' : 'ts',
        version: descriptor.version,
        dependencies: ofslNpmDependencies(packagePlan, descriptor),
        artifact: `_artifacts/${descriptor.name.replace('@openfsn/', '')}-${descriptor.version}.tgz`,
      };
    }),
  };
  assert.equal(manifest.packages.length, 3 + publishableUnitIds.length);
  assert.ok(manifest.packages.length >= 16, `预期 ofstd 交付包数量 >= 16，实际：${manifest.packages.length}`);
  assert.doesNotThrow(() => assertConsumerManifestVersions(manifest, '1.0.0', { moduleName: 'ofstd', packagePlan }));

  const missingUnitName = findOfslPackage(packagePlan, 'unit:numeric').name;
  assert.throws(() => assertConsumerManifestVersions({
    ...manifest,
    packages: manifest.packages.filter((pkg) => pkg.name !== missingUnitName),
  }, '1.0.0', { moduleName: 'ofstd', packagePlan }), /缺少所选交付 package/u);

  const extraDescriptor = findOfslPackage(packagePlan, 'unit:crypto_primitives');
  assert.throws(() => assertConsumerManifestVersions({
    ...manifest,
    packages: [...manifest.packages, {
      name: extraDescriptor.name,
      module: extraDescriptor.units[0],
      target: 'ts',
      version: extraDescriptor.version,
      dependencies: ofslNpmDependencies(packagePlan, extraDescriptor),
      artifact: `_artifacts/${extraDescriptor.name.replace('@openfsn/', '')}-${extraDescriptor.version}.tgz`,
    }],
  }, '1.0.0', { moduleName: 'ofstd', packagePlan }), /包不属于所选交付/u);

  assert.throws(() => assertConsumerManifestVersions({
    ...manifest,
    packages: manifest.packages.map((pkg) => pkg.name === composition.name ? { ...pkg, module: 'ofstd' } : pkg),
  }, '1.0.0', { moduleName: 'ofstd', packagePlan }), /package module\/target 不匹配/u);

  const foundationIdentity = findOfslPackage(packagePlan, 'unit:foundation').name;
  assert.throws(() => assertConsumerManifestVersions({
    ...manifest,
    packages: manifest.packages.map((pkg) => pkg.name === composition.name ? { ...pkg, name: foundationIdentity } : pkg),
  }, '1.0.0', { moduleName: 'ofstd', packagePlan }), /缺少所选交付 package/u);

  for (const [packages, pattern] of [
    [manifest.packages.filter((pkg) => pkg.name !== '@openfsn/ofsl-runtime'), /缺少基础 package/u],
    [[...manifest.packages, manifest.packages[2]], /包身份重复/u],
    [manifest.packages.map((pkg) => pkg.name === composition.name ? { ...pkg, version: '9.0.0' } : pkg), /version 9\.0\.0 does not match/u],
  ]) assert.throws(() => assertConsumerManifestVersions({ ...manifest, packages }, '1.0.0', { moduleName: 'ofstd', packagePlan }), pattern);
  assert.throws(() => assertConsumerManifestVersions({ ...manifest, targets: [] }, '1.0.0', { moduleName: 'ofstd', packagePlan }), /targets 必须精确匹配/u);
});

for (const moduleName of ['logger', 'uri', 'config']) {
  test(`${moduleName} 单模块 profile 的 active TS package 同时作为 composition root`, () => {
    const profile = resolveVersionSyncProfile(moduleName);
    const rootPackageName = collectModulePackDescriptors(moduleName)
      .find((descriptor) => descriptor.kind === 'npm')?.pkg.name;
    const manifest = {
      schemaVersion: CONSUMER_MANIFEST_SCHEMA_VERSION,
      modules: [{ id: moduleName, sdkTargets: [...profile.sdkTargetIds] }],
      targets: profile.sdkTargetIds.map((id) => ({ id })),
      packages: [
        { name: '@openfsn/ofsl-runtime', module: null, target: null, version: '1.0.0' },
        { name: '@openfsn/ofsl-consumer-kit', module: null, target: 'consumer-kit', version: '1.0.0' },
        { name: rootPackageName, module: moduleName, target: 'ts', version: '1.0.0' },
      ],
    };
    assert.doesNotThrow(() => assertConsumerManifestVersions(manifest, '1.0.0', { moduleName }));
  });
}

test('ofstd consumer manifest 缺 composition root package 必须失败', () => {
  const profile = resolveVersionSyncProfile('ofstd');
  const rootModuleName = profile.moduleNames[0];
  const rootPackageName = collectModulePackDescriptors(rootModuleName)
    .find((descriptor) => descriptor.kind === 'npm')?.pkg.name;
  const manifest = {
    schemaVersion: CONSUMER_MANIFEST_SCHEMA_VERSION,
    modules: profile.moduleNames.map((id) => ({ id, sdkTargets: [...profile.sdkTargetIds] })),
    targets: profile.sdkTargetIds.map((id) => ({ id })),
    packages: [
      { name: '@openfsn/ofsl-runtime', module: null, target: null, version: '1.0.0' },
      { name: '@openfsn/ofsl-consumer-kit', module: null, target: 'consumer-kit', version: '1.0.0' },
    ],
  };
  const missingEntry = {
    ...manifest,
    packages: manifest.packages.filter((pkg) => pkg.name !== rootPackageName),
  };
  assert.throws(
    () => assertConsumerManifestVersions(missingEntry, '1.0.0', { moduleName: 'ofstd' }),
    /ofstd profile 缺少所选交付 package：@openfsn\/ofstd\/ts/,
  );
});

test('ofstd consumer manifest 缺任一 unit 覆盖必须失败', () => {
  const profile = resolveVersionSyncProfile('ofstd');
  const rootModuleName = profile.moduleNames[0];
  const rootPackageName = collectModulePackDescriptors(rootModuleName)
    .find((descriptor) => descriptor.kind === 'npm')?.pkg.name;
  const missingUnit = profile.moduleNames.find((moduleName) => moduleName !== rootModuleName);
  const manifest = {
    schemaVersion: CONSUMER_MANIFEST_SCHEMA_VERSION,
    modules: profile.moduleNames.filter((id) => id !== missingUnit).map((id) => ({ id, sdkTargets: [...profile.sdkTargetIds] })),
    targets: profile.sdkTargetIds.map((id) => ({ id })),
    packages: [
      { name: '@openfsn/ofsl-runtime', module: null, target: null, version: '1.0.0' },
      { name: '@openfsn/ofsl-consumer-kit', module: null, target: 'consumer-kit', version: '1.0.0' },
      { name: rootPackageName, module: 'ofstd', target: 'ts', version: '1.0.0' },
    ],
  };
  assert.throws(
    () => assertConsumerManifestVersions(manifest, '1.0.0', { moduleName: 'ofstd' }),
    /ofstd profile consumer manifest modules 必须精确匹配所选 contractUnits/u,
  );
});

for (const moduleName of ['crypto', 'filesystem', 'id', 'network', 'network_http', 'network_websocket', 'network_server']) {
  test(moduleName + ' composition producer 的单包 manifest 必须通过严格读回并拒绝污染', () => {
    const tempDir = mkRepoTempDir(repoRoot, ['version-sync'], moduleName + '-composition');
    const profile = resolveVersionSyncProfile(moduleName);
    const packagePlan = fixturePackagePlan('2.8.0');
    const descriptor = findOfslPackage(packagePlan, 'composition:' + moduleName);
    const sdkManifestPath = resolve(tempDir, 'manifest.json');
    writeFileSync(resolve(tempDir, 'README.md'), '本目录仅供 composition producer 与版本门禁回归使用。\n', 'utf8');
    writeFileSync(sdkManifestPath, JSON.stringify({ modules: profile.moduleNames, files: [] }) + '\n', 'utf8');
    try {
      const manifest = buildConsumerManifest({ sdkManifestPath, moduleNames: profile.moduleNames,
        compositionName: moduleName, packagePlan });
      assert.equal(manifest.packages.length, 3);
      assert.equal(manifest.packages[2].name, descriptor.name);
      assert.equal(manifest.packages[2].module, moduleName);
      const options = { moduleName, packagePlan };
      assert.doesNotThrow(() => assertConsumerManifestVersions(manifest, '2.8.0', options));
      const replaceComposition = (fields) => manifest.packages.map((pkg) => (
        pkg.name === descriptor.name ? { ...pkg, ...fields } : pkg
      ));
      const otherPackage = findOfslPackage(packagePlan, 'composition:ofstd');
      for (const [packages, pattern] of [
        [manifest.packages.slice(0, 2), /缺少所选交付 package/u],
        [[...manifest.packages, { name: otherPackage.name, version: otherPackage.version, module: 'foundation', target: 'ts' }], /包不属于所选交付/u],
        [replaceComposition({ module: 'wrong_unit' }), /package module\/target 不匹配/u],
        [replaceComposition({ target: 'cpp_sdk' }), /package module\/target 不匹配/u],
        [replaceComposition({ version: '2.7.0' }), /version 2\.7\.0 does not match/u],
      ]) assert.throws(() => assertConsumerManifestVersions({ ...manifest, packages }, '2.8.0', options), pattern);
      if (descriptor.units[0] !== moduleName) {
        assert.throws(() => assertConsumerManifestVersions({ ...manifest,
          packages: replaceComposition({ module: descriptor.units[0] }),
        }, '2.8.0', options), /package module\/target 不匹配/u);
      }
    } finally {
      cleanupRepoTempDir(repoRoot, tempDir);
    }
  });
}
