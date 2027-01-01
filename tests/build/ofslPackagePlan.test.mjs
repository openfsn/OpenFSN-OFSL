import assert from 'node:assert/strict';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

import { loadOfslPackageConfig } from '../../scripts/lib/ofsl-package-config.mjs';
import { getOfslNativeLibraryPlan, getOfslPackage, resolveOfslPackagePlan } from '../../scripts/lib/ofsl-package-plan.mjs';
import { ofslNpmDependencies } from '../../scripts/lib/ofsl-package-plan-loader.mjs';
import { satisfiesSemVerRange } from '../../scripts/lib/ofsl-semver.mjs';
import { satisfiesTsSdkTypeScriptRange } from '../../scripts/generator/lib/emit-context-module-metadata.mjs';
import { buildV2PublicTypeBindings } from '../../scripts/generator/lib/v2-public-type-bindings.mjs';

const root = resolve(import.meta.dirname, '../..');
const originalConfig = JSON.parse(readFileSync(resolve(root, 'openfsn.package.json'), 'utf8'));
const registry = JSON.parse(readFileSync(resolve(root, 'ofsl/registry/modules.json'), 'utf8'));
const supportPackages = Object.fromEntries(['runtime', 'consumer-kit'].map((id) => [id,
  JSON.parse(readFileSync(resolve(root, `packages/ofsl-${id}/package.json`), 'utf8')),
]));

function configWith(options = {}) {
  const config = structuredClone(originalConfig);
  config.extensions['openfsn.ofsl'].options.native = {
    defaultLinkage: originalConfig.extensions['openfsn.ofsl'].options.native?.defaultLinkage ?? 'shared',
    libraryGroups: [],
  };
  Object.assign(config.extensions['openfsn.ofsl'].options, options);
  return config;
}

function plan(options = {}, facts = {}) {
  return resolveOfslPackagePlan({ config: configWith(options), modulesRegistry: registry, supportPackages, ...facts });
}

function nativeUnit(id, additions = {}) {
  return {
    exports: [{ symbol: `ofsn_${id}`, owner: id }],
    sourceOwners: [{ source: `cpp/core/${id}/core.cpp`, owner: id }], sharedCore: [],
    runtime: 'ofsl-context', platform: 'windows', arch: 'x64', compiler: 'msvc-14.36', crt: 'MD',
    configuration: 'Release', linkage: 'both', dependencies: [], ...additions,
  };
}

function assertInvalid(result, code) {
  assert.equal(result.valid, false, JSON.stringify(result.diagnostics));
  assert.ok(result.diagnostics.some((item) => item.code === code), JSON.stringify(result.diagnostics));
  assert.throws(() => getOfslPackage(result, 'unit:crypto_primitives'), /预检/u);
  assert.throws(() => getOfslNativeLibraryPlan(result, ['unit:crypto_primitives']), /预检/u);
}

function createConfigFixture() {
  const tempRoot = resolve(root, 'temp');
  assert.ok(lstatSync(tempRoot).isDirectory() && !lstatSync(tempRoot).isSymbolicLink());
  assert.equal(realpathSync(tempRoot), resolve(realpathSync(root), 'temp'));
  const parent = resolve(tempRoot, 'p42-i2-config-fixes-20261017');
  if (!existsSync(parent)) {
    mkdirSync(parent);
    writeFileSync(resolve(parent, 'README.md'), '# Plan0042 I2 配置修复测试\n仅创建独占 fixture 子目录，保留父目录及既有内容。\n');
  }
  assert.ok(lstatSync(parent).isDirectory() && !lstatSync(parent).isSymbolicLink());
  assert.equal(realpathSync(parent), resolve(realpathSync(tempRoot), 'p42-i2-config-fixes-20261017'));
  const fixtureRoot = mkdtempSync(resolve(parent, 'fixture-'));
  return { fixtureRoot, cleanup() {
    assert.ok(lstatSync(tempRoot).isDirectory() && !lstatSync(tempRoot).isSymbolicLink());
    assert.ok(lstatSync(parent).isDirectory() && !lstatSync(parent).isSymbolicLink());
    assert.equal(realpathSync(tempRoot), resolve(realpathSync(root), 'temp'));
    assert.equal(realpathSync(parent), parent);
    assert.ok(lstatSync(fixtureRoot).isDirectory() && !lstatSync(fixtureRoot).isSymbolicLink());
    assert.equal(realpathSync(fixtureRoot), fixtureRoot);
    rmSync(fixtureRoot, { recursive: true });
  } };
}

test('OFSL 原配置入口接受独立包版本和 Native 库配置', () => {
  const { fixtureRoot, cleanup } = createConfigFixture();
  const config = structuredClone(originalConfig);
  Object.assign(config.extensions['openfsn.ofsl'].options, {
    packages: { 'unit:crypto_primitives': { version: '3.2.1' } },
    native: { defaultLinkage: 'both', libraryGroups: [] },
  });
  writeFileSync(resolve(fixtureRoot, 'openfsn.package.json'), `${JSON.stringify(config)}\n`);
  try {
    assert.doesNotThrow(() => loadOfslPackageConfig({ sourceRoot: fixtureRoot }));
  } finally {
    cleanup();
  }
});

test('包独立版本不随 suite 或工具版本同步，支持包来自原 owner manifest', () => {
  const config = configWith({ packages: { 'unit:crypto_primitives': { version: '4.1.2' } } });
  config.version = '9.0.0';
  const result = resolveOfslPackagePlan({ config, modulesRegistry: registry, supportPackages });
  assert.equal(result.valid, true, JSON.stringify(result.diagnostics));
  assert.equal(result.suiteVersion, '9.0.0');
  assert.equal(getOfslPackage(result, 'unit:crypto_primitives').version, '4.1.2');
  assert.equal(getOfslPackage(result, 'support:runtime').version, supportPackages.runtime.version);
  assert.equal(getOfslPackage(result, 'support:consumer-kit').version, supportPackages['consumer-kit'].version);
  assert.deepEqual(result.buildDependencies, originalConfig.buildDependencies);
  assert.equal(Object.isFrozen(result.packages['unit:crypto_primitives'].dependencies), true);
  assert.equal(result.verification.publication, 'unverified');
});

test('默认每 unit 独立库，composition 仅引用成员且 support 没有 Native 库', () => {
  const result = plan({ native: { libraryGroups: [] } });
  assert.equal(result.valid, true, JSON.stringify(result.diagnostics));
  assert.equal(result.nativeLibraries.length, Object.keys(registry.modules).length);
  assert.ok(result.nativeLibraries.every((item) => item.units.length === 1 && item.linkage === 'shared'));
  const members = getOfslNativeLibraryPlan(result, ['composition:ofstd']);
  assert.deepEqual(members.flatMap((item) => item.units), registry.sdkCompositions.ofstd.contractUnits);
  assert.deepEqual(getOfslNativeLibraryPlan(result, ['support:runtime']), []);
  assert.equal(getOfslPackage(result, 'composition:ofstd').name, '@openfsn/ofstd');
  assert.equal(getOfslPackage(result, 'unit:foundation').publish, false);
});

test('限定 ID 消除 unit/composition 同名歧义，single-unit 只保留一个发布描述符', () => {
  const result = plan();
  assert.equal(getOfslPackage(result, 'unit:network_http'), getOfslPackage(result, 'composition:network_http'));
  assert.equal(result.publications.filter((item) => item.name === '@openfsn/ofsl-network-http').length, 1);
  for (const id of ['crypto', 'unknown:crypto', 'unit:absent', 'support:codegen-kit']) {
    assertInvalid(plan({ packages: { [id]: { version: '1.0.0' } } }), 'OFSL_PACKAGE_ID_UNKNOWN');
  }
});

test('默认 Native 计划保留原 CMake shared target 和 registry 显式身份', () => {
  const result = plan();
  assert.equal(getOfslNativeLibraryPlan(result, ['unit:logger'])[0].targets.shared, 'ofsl_logger_shared');
  assert.equal(getOfslNativeLibraryPlan(result, ['unit:foundation'])[0].targets.shared, 'ofsl_foundation_shared');
  const networkLibrary = getOfslNativeLibraryPlan(result, ['unit:network_http'])[0];
  assert.equal(networkLibrary.targets.shared, 'ofsl_network_http_shared');
  assert.ok(networkLibrary.consumerTargets.includes(registry.modules.network_http.identity.sharedTarget));
});

test('合库保留的旧成员 consumer target 也必须预检冲突', () => {
  assertInvalid(plan({ native: { libraryGroups: [
    { id: 'a', packages: ['unit:logger'] },
    { id: 'logger_shared', packages: ['unit:numeric'] },
  ] } }), 'OFSL_NATIVE_TARGET_CONFLICT');
});

test('库组不得占用原 CMake owner 的 Runtime 或内部对象保留 target', () => {
  for (const id of ['runtime', 'logger_native_objects']) {
    assertInvalid(plan({ native: { libraryGroups: [{ id, packages: ['unit:logger'] }] } }, {
      nativeFacts: { reservedTargets: [{ target: `ofsl_${id}`, owner: '原 CMake owner' }] },
    }), 'OFSL_NATIVE_TARGET_CONFLICT');
  }
});

for (const id of ['unit:id_snowflake', 'composition:id']) {
  test(`single-unit facade ${id} 单边配置版本继承至同一发布身份和 Native 成员`, () => {
    const result = plan({ packages: { [id]: { version: '3.0.0' } } });
    assert.equal(result.valid, true, JSON.stringify(result.diagnostics));
    assert.equal(getOfslPackage(result, 'unit:id_snowflake'), getOfslPackage(result, 'composition:id'));
    assert.equal(getOfslPackage(result, 'unit:id_snowflake').version, '3.0.0');
    assert.deepEqual(getOfslNativeLibraryPlan(result, ['composition:id'])[0].memberVersions, { id_snowflake: '3.0.0' });
  });
}

test('single-unit facade 单边依赖配置共用 canonical，保留实际 kinds', () => {
  const result = plan({ packages: {
    'unit:network_http': { dependencies: { 'support:runtime': { range: '^2.0.0', kinds: ['runtime'] } } },
  } });
  assert.equal(result.valid, true, JSON.stringify(result.diagnostics));
  const canonical = getOfslPackage(result, 'composition:network_http');
  assert.equal(getOfslPackage(result, 'unit:network_http'), canonical);
  assert.deepEqual(canonical.dependencies['support:runtime'], { range: '^2.0.0', kinds: ['runtime', 'sdk'], version: '2.0.0' });
});

test('single-unit facade 双边显式版本或有效依赖不同必须拒绝', () => {
  assertInvalid(plan({ packages: {
    'unit:network_http': { version: '3.0.0' }, 'composition:network_http': { version: '4.0.0' },
  } }), 'OFSL_PUBLICATION_ALIAS_CONFLICT');
  assertInvalid(plan({ packages: {
    'unit:network_http': { dependencies: { 'support:runtime': { range: '^2.0.0', kinds: ['runtime'] } } },
    'composition:network_http': { dependencies: { 'support:runtime': { range: '~2.0.0', kinds: ['runtime'] } } },
  } }), 'OFSL_PUBLICATION_ALIAS_CONFLICT');
});

test('OFSTD composition 版本保持与 foundation 逻辑 Core 版本独立', () => {
  const result = plan({ packages: { 'unit:foundation': { version: '3.0.0' }, 'composition:ofstd': { version: '4.0.0' } } });
  assert.equal(result.valid, true, JSON.stringify(result.diagnostics));
  assert.equal(getOfslPackage(result, 'unit:foundation').version, '3.0.0');
  assert.equal(getOfslPackage(result, 'composition:ofstd').version, '4.0.0');
});

test('HTTP family SDK 依赖真实 Network composition，独立 Core 版本仍供 Native 使用', () => {
  const result = plan({ packages: {
    'composition:network_http': { version: '4.0.0', dependencies: {
      'composition:network': { range: '^5.0.0', kinds: ['sdk'] },
    } },
    'composition:network': { version: '5.0.0' },
    'unit:network_capability': { version: '7.0.0' },
  } }, { nativeFacts: { units: {
    network_http: nativeUnit('network_http', { dependencies: [{ id: 'unit:network_capability', kinds: ['static'] }] }),
  } } });
  assert.equal(result.valid, true, JSON.stringify(result.diagnostics));
  const http = getOfslPackage(result, 'composition:network_http');
  assert.equal(http.name, '@openfsn/ofsl-network-http');
  assert.equal(http.version, '4.0.0');
  assert.equal(getOfslPackage(result, 'unit:network_http'), http);
  assert.deepEqual(http.dependencies['composition:network'], { range: '^5.0.0', kinds: ['sdk'], version: '5.0.0' });
  const networkName = getOfslPackage(result, 'composition:network').name;
  assert.equal(networkName, '@openfsn/ofsl-network');
  const failures = [];
  const bindings = buildV2PublicTypeBindings(registry, 'network_http', failures);
  assert.deepEqual(failures, []);
  assert.ok(bindings.familyValueBindings.length > 0);
  assert.ok(bindings.familyValueBindings.every((binding) => binding.tsModuleSpecifier === networkName));
  assert.deepEqual(http.dependencies['unit:network_capability'], { range: '7.0.0', kinds: ['header', 'static'], version: '7.0.0' });
  assert.deepEqual(getOfslNativeLibraryPlan(result, ['unit:network_http'])[0].dependencies, [
    { id: 'support:network-runtime', kind: 'dynamic', version: result.suiteVersion, consumers: ['network_http'] },
    { id: 'unit:network_capability', kind: 'static', version: '7.0.0', consumers: ['network_http'] },
  ]);
});

test('support:network-runtime 与 unit:network_capability 仅对 7 个共享 runtime 网络单元生成 Native 闭合依赖且不进入 Web npm 依赖', () => {
  const result = plan();
  assert.equal(result.valid, true, JSON.stringify(result.diagnostics));
  const runtimePkg = getOfslPackage(result, 'support:network-runtime');
  const capabilityPkg = getOfslPackage(result, 'unit:network_capability');
  assert.equal(runtimePkg.name, '@openfsn/ofsl-network-runtime');
  assert.equal(runtimePkg.kind, 'support');
  assert.equal(runtimePkg.version, result.suiteVersion);
  assert.equal(capabilityPkg.name, '@openfsn/ofsl-network_capability');
  assert.deepEqual(getOfslNativeLibraryPlan(result, ['support:network-runtime']), []);
  for (const unit of ['network_dns', 'network_tcp', 'network_udp', 'network_http', 'network_websocket', 'network_server', 'network_quic']) {
    const unitPkg = getOfslPackage(result, `unit:${unit}`);
    assert.deepEqual(unitPkg.dependencies['support:network-runtime'], {
      range: runtimePkg.version, kinds: ['dynamic'], version: runtimePkg.version,
    });
    assert.deepEqual(unitPkg.dependencies['unit:network_capability'], {
      range: capabilityPkg.version, kinds: ['header'], version: capabilityPkg.version,
    });
    const npmDeps = ofslNpmDependencies(result, unitPkg);
    assert.equal(Object.hasOwn(npmDeps, '@openfsn/ofsl-network-runtime'), false);
    assert.equal(Object.hasOwn(npmDeps, '@openfsn/ofsl-network_capability'), false);
  }
  assert.deepEqual(getOfslPackage(result, 'composition:network').dependencies['support:network-runtime'], {
    range: runtimePkg.version, kinds: ['dynamic'], version: runtimePkg.version,
  });
  assert.equal(getOfslPackage(result, 'composition:network').dependencies['unit:network_capability'], undefined);
  for (const unit of ['network_capability', 'crypto_primitives']) {
    assert.equal(getOfslPackage(result, `unit:${unit}`).dependencies['support:network-runtime'], undefined);
    assert.equal(getOfslPackage(result, `unit:${unit}`).dependencies['unit:network_capability'], undefined);
  }
});

test('Network 内部 family 引用保留真实 npm 与 Native header 边，composition 不产生自依赖', () => {
  const result = plan({ packages: { 'composition:network': { version: '5.0.0' } } });
  assert.equal(result.valid, true, JSON.stringify(result.diagnostics));
  for (const unit of ['network_dns', 'network_tcp', 'network_udp']) {
    assert.deepEqual(getOfslPackage(result, `unit:${unit}`).dependencies['composition:network'], {
      range: '5.0.0', kinds: ['sdk'], version: '5.0.0',
    });
    assert.deepEqual(getOfslPackage(result, `unit:${unit}`).dependencies['unit:network_capability'], {
      range: result.suiteVersion, kinds: ['header'], version: result.suiteVersion,
    });
  }
  assert.equal(getOfslPackage(result, 'composition:network').dependencies['composition:network'], undefined);
  assert.equal(getOfslPackage(result, 'composition:network').dependencies['unit:network_capability'], undefined);
});

test('family SDK 拒绝在 header 边上伪造 sdk 种类或声明无事实边，且非 sdk_only 不生成依赖', () => {
  assertInvalid(plan({ packages: { 'composition:network_http': { dependencies: {
    'unit:network_capability': { range: '^3.0.0', kinds: ['sdk'] },
  } } } }), 'OFSL_PACKAGE_DEPENDENCY_KIND_UNKNOWN');
  assertInvalid(plan({ packages: { 'composition:network_http': { dependencies: {
    'unit:network_dns': { range: '^3.0.0', kinds: ['sdk'] },
  } } } }), 'OFSL_PACKAGE_DEPENDENCY_EDGE_UNKNOWN');
  const modulesRegistry = structuredClone(registry);
  modulesRegistry.familyValueBindings = [{ ...registry.familyValueBindings.find((binding) => binding.consumerUnit === 'network_http'), exposure: 'internal' }];
  const result = plan({}, { modulesRegistry });
  assert.equal(result.valid, true, JSON.stringify(result.diagnostics));
  assert.equal(getOfslPackage(result, 'composition:network_http').dependencies['composition:network'], undefined);
  assert.equal(getOfslPackage(result, 'composition:network_http').dependencies['unit:network_capability'], undefined);
});

test('family owner 单成员 composition alias 仍一致，缺少真实 composition 则拒绝', () => {
  const modulesRegistry = structuredClone(registry);
  modulesRegistry.sdkCompositions.network.contractUnits = ['network_capability'];
  const result = plan({ packages: { 'composition:network': { version: '5.0.0' } } }, { modulesRegistry });
  assert.equal(result.valid, true, JSON.stringify(result.diagnostics));
  assert.equal(getOfslPackage(result, 'unit:network_capability'), getOfslPackage(result, 'composition:network'));
  assert.deepEqual(getOfslPackage(result, 'composition:network_http').dependencies['composition:network'], {
    range: '5.0.0', kinds: ['sdk'], version: '5.0.0',
  });
  delete modulesRegistry.sdkCompositions.network;
  assertInvalid(plan({}, { modulesRegistry }), 'OFSL_PACKAGE_PLAN_INPUT_INVALID');
});

test('实际版本满足精确/^/~依赖，配置不得创建原事实不存在的边或链接种类', () => {
  const dependencies = { 'support:runtime': { range: '^2.0.0', kinds: ['sdk', 'runtime'] } };
  assert.equal(plan({ packages: { 'unit:crypto_primitives': { dependencies } } }).valid, true);
  dependencies['support:runtime'].range = '^3.0.0';
  assertInvalid(plan({ packages: { 'unit:crypto_primitives': { dependencies } } }), 'OFSL_PACKAGE_DEPENDENCY_INCOMPATIBLE');
  assertInvalid(plan({ packages: { 'unit:crypto_primitives': { dependencies: {
    'unit:filesystem_io': { range: '^2.0.0', kinds: ['static'] },
  } } } }), 'OFSL_PACKAGE_DEPENDENCY_EDGE_UNKNOWN');
  assertInvalid(plan({ packages: { 'unit:crypto_primitives': { dependencies: {
    'support:runtime': { range: '^2.0.0', kinds: ['static'] },
  } } } }), 'OFSL_PACKAGE_DEPENDENCY_KIND_UNKNOWN');
});

test('依赖范围和 kinds 的结构错误全部拒绝，不扩大工具覆盖', () => {
  for (const range of ['*', 'latest', 'workspace:*', 'file:../x', 'https://example.invalid', '1.02.3', '^1.2']) {
    assertInvalid(plan({ packages: { 'unit:crypto_primitives': { dependencies: {
      'support:runtime': { range, kinds: ['runtime'] },
    } } } }), 'OFSL_PACKAGE_EXTENSION_INVALID');
  }
  for (const kinds of [[], ['runtime', 'runtime'], ['optional']]) {
    assertInvalid(plan({ packages: { 'unit:crypto_primitives': { dependencies: {
      'support:runtime': { range: '2.0.0', kinds },
    } } } }), 'OFSL_PACKAGE_EXTENSION_INVALID');
  }
});

test('合法跨模块异 major 版本合库，保留静态/动态依赖语义与共享 owner 单次引用', () => {
  const sharedCore = [{ source: 'cpp/core/binary/shared.cpp', owner: 'binary' }];
  const nativeFacts = { units: {
    crypto_primitives: nativeUnit('crypto_primitives', { sharedCore, dependencies: [{ id: 'unit:binary', kinds: ['static'] }] }),
    logger: nativeUnit('logger', { sharedCore, dependencies: [{ id: 'unit:binary', kinds: ['dynamic'] }] }),
  } };
  const result = plan({ packages: {
    'unit:crypto_primitives': { version: '3.1.0' }, 'unit:logger': { version: '7.0.0' },
  }, native: { defaultLinkage: 'both', libraryGroups: [{ id: 'mixed', packages: ['unit:crypto_primitives', 'unit:logger'] }] } }, { nativeFacts });
  assert.equal(result.valid, true, JSON.stringify(result.diagnostics));
  const [library] = getOfslNativeLibraryPlan(result, ['unit:crypto_primitives']);
  assert.deepEqual(library.memberVersions, { crypto_primitives: '3.1.0', logger: '7.0.0' });
  assert.deepEqual(library.sharedCore, sharedCore);
  assert.deepEqual(library.dependencies.map(({ id, kind }) => [id, kind]), [['unit:binary', 'static'], ['unit:binary', 'dynamic']]);
  assert.equal(library.verification, 'facts-checked');
  assert.equal(result.verification.abi, 'unverified');
});

test('声明每个依赖均核实际版本，共享依赖互斥范围拒绝', () => {
  const nativeFacts = { units: {
    crypto_primitives: nativeUnit('crypto_primitives', { dependencies: [{ id: 'unit:binary', kinds: ['static'] }] }),
    logger: nativeUnit('logger', { dependencies: [{ id: 'unit:binary', kinds: ['static'] }] }),
  } };
  assertInvalid(plan({ packages: {
    'unit:crypto_primitives': { dependencies: { 'unit:binary': { range: '^2.0.0', kinds: ['static'] } } },
    'unit:logger': { dependencies: { 'unit:binary': { range: '^3.0.0', kinds: ['static'] } } },
  } }, { nativeFacts }), 'OFSL_PACKAGE_DEPENDENCY_INCOMPATIBLE');
});

test('Native Linux 同 owner 的大小写不同源各自保留', () => {
  const sourceOwners = [{ source: 'cpp/core/crypto_primitives/A.cpp', owner: 'crypto_primitives' }, { source: 'cpp/core/crypto_primitives/a.cpp', owner: 'crypto_primitives' }];
  const result = plan({}, { nativeFacts: { units: { crypto_primitives: nativeUnit('crypto_primitives', { platform: 'linux', sourceOwners }) } } });
  assert.equal(result.valid, true, JSON.stringify(result.diagnostics));
  const [library] = getOfslNativeLibraryPlan(result, ['unit:crypto_primitives']);
  assert.equal(library.verification, 'facts-checked');
  assert.deepEqual(library.sourceOwners, sourceOwners);
});

test('Native Windows 同 owner 同路径仅编译一次，不同 owner 仍拒绝', () => {
  const source = { source: 'cpp/core/binary/Shared.cpp', owner: 'binary' };
  const nativeFacts = { units: {
    crypto_primitives: nativeUnit('crypto_primitives', { sharedCore: [source] }),
    logger: nativeUnit('logger', { sharedCore: [{ ...source, source: 'cpp/core/binary/shared.cpp' }] }),
  } };
  const options = { native: { libraryGroups: [{ id: 'combined', packages: ['unit:crypto_primitives', 'unit:logger'] }] } };
  const result = plan(options, { nativeFacts });
  assert.equal(result.valid, true, JSON.stringify(result.diagnostics));
  assert.deepEqual(getOfslNativeLibraryPlan(result, ['unit:crypto_primitives'])[0].sharedCore, [source]);
  nativeFacts.units.logger.sharedCore[0].owner = 'logger';
  assertInvalid(plan(options, { nativeFacts }), 'OFSL_NATIVE_SOURCE_OWNER_CONFLICT');
});

test('Native 缺失或未知平台不得缩小源集并声称 facts-checked', () => {
  for (const platform of [undefined, 'unknown']) {
    const result = plan({}, { nativeFacts: { units: { crypto_primitives: nativeUnit('crypto_primitives', { platform }) } } });
    assertInvalid(result, 'OFSL_NATIVE_FACTS_INCOMPLETE');
    assert.equal(result.nativeLibraries.find((item) => item.id === 'crypto_primitives').verification, 'unverified');
  }
});

test('未选组同样完整预检，成员重叠、未知项及 Windows 大小写目标冲突零写', () => {
  const source = configWith({ native: { libraryGroups: [
    { id: 'first', packages: ['unit:crypto_primitives'] },
    { id: 'later', packages: ['composition:ofstd', 'unit:foundation'] },
    { id: 'FIRST', packages: ['unit:logger'] },
    { id: 'last', packages: ['unit:absent'] },
  ] } });
  const before = structuredClone(source);
  const result = resolveOfslPackagePlan({ config: source, modulesRegistry: registry, supportPackages });
  assertInvalid(result, 'OFSL_NATIVE_UNIT_DUPLICATE');
  assert.ok(result.diagnostics.some((item) => item.code === 'OFSL_NATIVE_TARGET_CONFLICT'));
  assert.ok(result.diagnostics.some((item) => item.code === 'OFSL_PACKAGE_ID_UNKNOWN'));
  assert.deepEqual(source, before);
});

test('合库未知 Native 事实、配置差异、不同 owner 的重复强符号必须 fail-closed', () => {
  const native = { libraryGroups: [{ id: 'mixed', packages: ['unit:crypto_primitives', 'unit:logger'] }] };
  assertInvalid(plan({ native }), 'OFSL_NATIVE_FACTS_INCOMPLETE');
  const nativeFacts = { units: { crypto_primitives: nativeUnit('crypto_primitives'), logger: nativeUnit('logger', { crt: 'MT' }) } };
  assertInvalid(plan({ native }, { nativeFacts }), 'OFSL_NATIVE_FACT_CONFLICT');
  nativeFacts.units.logger.crt = 'MD';
  nativeFacts.units.logger.exports = [{ symbol: 'ofsn_crypto_primitives', owner: 'logger' }];
  assertInvalid(plan({ native }, { nativeFacts }), 'OFSL_NATIVE_EXPORT_CONFLICT');
});

test('已发 name@version 身份或字节冲突拒绝，缺当前 bytes 只能报告未验证', () => {
  const key = `@openfsn/ofsl-crypto_primitives@${originalConfig.version}`;
  const publicationFacts = { published: { [key]: { identity: { entry: 'CryptoPrimitives.js' }, artifactDigest: 'old' } }, current: {
    'unit:crypto_primitives': { identity: { entry: 'Renamed.js' }, artifactDigest: 'new' },
  } };
  assertInvalid(plan({}, { publicationFacts }), 'OFSL_PUBLICATION_IMMUTABLE_CONFLICT');
  publicationFacts.current['unit:crypto_primitives'] = { identity: { entry: 'CryptoPrimitives.js' } };
  assert.equal(plan({}, { publicationFacts }).verification.publication, 'unverified');
});

test('共享 SemVer 判定与 Generator wrapper 等义，包括预发布与零 major', () => {
  for (const [version, range, expected] of [
    ['2.2.0', '^2.1.0', true], ['3.0.0', '^2.1.0', false], ['0.2.5', '^0.2.3', true],
    ['0.3.0', '^0.2.3', false], ['0.0.4', '^0.0.3', false], ['2.2.0', '~2.1.0', false],
    ['2.1.1-alpha.1', '^2.1.0', false], ['2.1.0-alpha.2', '^2.1.0-alpha.1', true],
    ['2.1.0+build.2', '2.1.0+build.1', true], ['2.1.0', 'workspace:*', false],
  ]) {
    assert.equal(satisfiesSemVerRange(version, range), expected, `${version} ${range}`);
    assert.equal(satisfiesTsSdkTypeScriptRange(version, range), expected);
  }
});

test('active/staged 不得混合合库，纯 staged 显式集合仍可构建', () => {
  const stagedRegistry = structuredClone(registry);
  stagedRegistry.modules.platform.stage = 'staged';
  stagedRegistry.modules.id_snowflake.stage = 'staged';
  const nativeFacts = { units: { crypto_primitives: nativeUnit('crypto_primitives'), platform: nativeUnit('platform'), id_snowflake: nativeUnit('id_snowflake') } };
  assertInvalid(plan({ native: { libraryGroups: [{ id: 'mixed', packages: ['unit:crypto_primitives', 'unit:platform'] }] } }, { nativeFacts, modulesRegistry: stagedRegistry }), 'OFSL_NATIVE_STAGE_CONFLICT');
  const result = plan({ native: { libraryGroups: [{ id: 'staged', packages: ['unit:platform', 'unit:id_snowflake'] }] } }, { nativeFacts, modulesRegistry: stagedRegistry });
  assert.equal(result.valid, true, JSON.stringify(result.diagnostics));
  const active = getOfslNativeLibraryPlan(result, ['unit:crypto_primitives'], { modulesRegistry: stagedRegistry });
  assert.ok(active.every((item) => item.stage === 'active'));
  assert.deepEqual(getOfslNativeLibraryPlan(result, ['unit:platform'])[0].units, ['platform', 'id_snowflake']);
});

test('重复组 ID 即使不同 linkage 也拒绝，不能靠不同 target 拼写逃逸', () => {
  assertInvalid(plan({ native: { libraryGroups: [
    { id: 'duplicate', packages: ['unit:crypto_primitives'], linkage: 'shared' },
    { id: 'DUPLICATE', packages: ['unit:logger'], linkage: 'static' },
  ] } }), 'OFSL_NATIVE_TARGET_CONFLICT');
  assertInvalid(plan({ native: { libraryGroups: [
    { id: 'crypto_primitives', packages: ['unit:logger'], linkage: 'static' },
  ] } }), 'OFSL_NATIVE_TARGET_CONFLICT');
});

test('共享 owner 的同类链接依赖只引用一次，保留两个真实 consumer', () => {
  const nativeFacts = { units: Object.fromEntries(['crypto_primitives', 'logger'].map((unit) => [unit,
    nativeUnit(unit, { dependencies: [{ id: 'unit:binary', kinds: ['static'] }] }),
  ])) };
  const result = plan({ native: { libraryGroups: [{ id: 'combined', packages: ['unit:crypto_primitives', 'unit:logger'] }] } }, { nativeFacts });
  assert.equal(result.valid, true, JSON.stringify(result.diagnostics));
  assert.deepEqual(getOfslNativeLibraryPlan(result, ['unit:crypto_primitives'])[0].dependencies, [
    { id: 'unit:binary', kind: 'static', version: originalConfig.version, consumers: ['crypto_primitives', 'logger'] },
  ]);
});

test('非法结构返回诊断且不冻结或修改调用者配置与 Native 事实', () => {
  const config = configWith({ packages: { 'unit:crypto_primitives': { version: { major: 3 } } } });
  const before = structuredClone(config);
  const result = resolveOfslPackagePlan({ config, modulesRegistry: registry, supportPackages });
  assertInvalid(result, 'OFSL_PACKAGE_EXTENSION_INVALID');
  assert.deepEqual(config, before);
  assert.equal(Object.isFrozen(config.extensions['openfsn.ofsl'].options.packages['unit:crypto_primitives'].version), false);
  const nativeFacts = { units: { crypto_primitives: nativeUnit('crypto_primitives', { dependencies: [null] }) } };
  assertInvalid(plan({}, { nativeFacts }), 'OFSL_PACKAGE_PLAN_INPUT_INVALID');
  assert.equal(Object.isFrozen(nativeFacts.units.crypto_primitives), false);
});
