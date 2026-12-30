import assert from 'node:assert/strict';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import test from 'node:test';

import { loadOfslPackageConfig } from '../../scripts/lib/ofsl-package-config.mjs';
import { resolveOfslPackagePlan } from '../../scripts/lib/ofsl-package-plan.mjs';
import { loadOfslPackagePlan, ofslPackagePlanInputs } from '../../scripts/lib/ofsl-package-plan-loader.mjs';
import { validateJsonAgainstSchema } from '../../scripts/lib/ofsl-contract-utils.mjs';

const root = resolve(import.meta.dirname, '../..');
const json = (path) => JSON.parse(readFileSync(resolve(root, path), 'utf8'));
const original = json('openfsn.package.json');
const registry = json('ofsl/registry/modules.json');
const schema = json('ofsl/schema/modules.v1.schema.json');
const supportPackages = Object.fromEntries(['runtime', 'consumer-kit'].map((id) => [id, json(`packages/ofsl-${id}/package.json`)]));

function configWith(delivery) {
  const config = structuredClone(original);
  config.extensions['openfsn.ofsl'].options.native = { defaultLinkage: 'shared', libraryGroups: [] };
  delete config.extensions['openfsn.ofsl'].options.delivery;
  if (delivery !== undefined) config.extensions['openfsn.ofsl'].options.delivery = delivery;
  return config;
}

function plan(delivery, modulesRegistry = registry) {
  return resolveOfslPackagePlan({ config: configWith(delivery), modulesRegistry, supportPackages });
}

function assertCode(result, suffix) {
  assert.equal(result.valid, false, JSON.stringify(result.diagnostics));
  assert.ok(result.diagnostics.some((item) => item.code === `OFSL_DELIVERY_${suffix}`), JSON.stringify(result.diagnostics));
}

function configFixture(config) {
  const tempRoot = resolve(root, 'temp');
  if (!existsSync(tempRoot)) mkdirSync(tempRoot);
  assert.equal(lstatSync(tempRoot).isSymbolicLink(), false);
  assert.equal(realpathSync(tempRoot), tempRoot);
  const parent = resolve(tempRoot, 'p48-metadata-20261021');
  if (!existsSync(parent)) {
    mkdirSync(parent);
    writeFileSync(resolve(parent, 'README.md'), 'Plan0048 G1/G2 元数据测试独占夹具；仅保存本轮可再生成的配置，测试逐项清理独占子目录。\n');
  }
  assert.equal(lstatSync(parent).isSymbolicLink(), false);
  assert.equal(realpathSync(parent), parent);
  const directory = mkdtempSync(resolve(parent, 'config-'));
  writeFileSync(resolve(directory, 'openfsn.package.json'), `${JSON.stringify(config)}\n`);
  return { directory, cleanup() {
    assert.ok(directory.startsWith(`${parent}${sep}`));
    assert.equal(realpathSync(directory), directory);
    rmSync(directory, { recursive: true });
  } };
}

test('默认组件为空且 installer none，与缺省旧配置的包和 Native 投影一致', () => {
  const implicit = plan();
  const explicit = plan({ components: [], installer: 'none' });
  assert.equal(explicit.valid, true, JSON.stringify(explicit.diagnostics));
  assert.deepEqual(explicit.delivery, { components: [], installer: 'none' });
  assert.deepEqual(implicit.delivery, explicit.delivery);
  assert.deepEqual(explicit.packages, implicit.packages);
  assert.deepEqual(explicit.nativeLibraries, implicit.nativeLibraries);
});

test('真实配置入口接受显式空组件，不静默忽略 delivery 拼写错误', () => {
  const fixture = configFixture(configWith({ components: [], installer: 'none' }));
  try {
    const loaded = loadOfslPackageConfig({ sourceRoot: fixture.directory });
    assert.deepEqual(loaded.config.extensions['openfsn.ofsl'].options.delivery, { components: [], installer: 'none' });
    const invalid = configWith({ components: [], installer: 'none', start: true });
    writeFileSync(resolve(fixture.directory, 'openfsn.package.json'), `${JSON.stringify(invalid)}\n`);
    assert.throws(() => loadOfslPackageConfig({ sourceRoot: fixture.directory }), (error) => (
      error.diagnostics?.some((item) => item.path.endsWith('delivery.start'))
    ));
  } finally {
    fixture.cleanup();
  }
});

test('模块 schema 接受公开 composition 的唯一空组件声明并拒绝未知字段', () => {
  const modules = structuredClone(registry);
  modules.sdkCompositions.ofstd.delivery = { optionalComponents: [] };
  assert.deepEqual(validateJsonAgainstSchema(modules, schema), []);
  modules.sdkCompositions.ofstd.delivery.autoStart = true;
  assert.ok(validateJsonAgainstSchema(modules, schema).some((item) => item.includes('autoStart')));
});

test('未知组件与重复选择在原包计划预检失败', () => {
  assertCode(plan({ components: ['composition:ofstd/cli'], installer: 'none' }), 'COMPONENT_UNKNOWN');
  assertCode(plan({ components: ['composition:ofstd/cli', 'composition:ofstd/cli'], installer: 'none' }), 'COMPONENT_DUPLICATE');
});

test('非限定组件、未知 delivery 字段和所有安装格式均 fail closed', () => {
  for (const delivery of [
    { components: ['cli'], installer: 'none' },
    { components: [], installer: 'none', autoStart: true },
    { components: [], installer: 'msi' },
    { components: [], installer: 'zip' },
    { components: [], installer: null },
    { components: 'composition:ofstd/cli', installer: 'none' },
  ]) assert.equal(plan(delivery).valid, false, JSON.stringify(delivery));
});

test('真实 registry 声明已晋升 active 的数据库服务，未准入前显式选择仍须拒绝', () => {
  const declarations = [];
  for (const [kind, entries] of [['unit', registry.modules], ['composition', registry.sdkCompositions]]) {
    for (const [name, entry] of Object.entries(entries)) {
      for (const component of entry.delivery?.optionalComponents ?? []) {
        declarations.push({ owner: `${kind}:${name}`, component });
      }
    }
  }
  assert.deepEqual(declarations, [{
    owner: 'unit:database',
    component: {
      id: 'trusted-server',
      kind: 'service',
      package: '@openfsn/ofsl-database-server',
      status: 'active',
      requires: [],
    },
  }]);
  assert.equal(registry.modules.database.stage, undefined);
  assertCode(plan({ components: ['unit:database/trusted-server'], installer: 'none' }), 'ACTIVE_NOT_ADMITTED');
});

function declaredComponents(components) {
  const modules = structuredClone(registry);
  modules.sdkCompositions.ofstd.delivery = { optionalComponents: components };
  return modules;
}

function declaration(additions = {}) {
  return { id: 'cli', kind: 'cli', package: '@openfsn/ofsl-test-cli', status: 'staged', requires: [], ...additions };
}

test('声明 staged 不获得发布资格，active 缺真实准入仍拒绝', () => {
  const selected = { components: ['composition:ofstd/cli'], installer: 'none' };
  assertCode(plan(selected, declaredComponents([declaration()])), 'COMPONENT_STAGED');
  assertCode(plan(selected, declaredComponents([declaration({ status: 'active' })])), 'ACTIVE_NOT_ADMITTED');
});

test('依赖必须显式选择，不自动补选或安装', () => {
  const modules = declaredComponents([
    declaration({ requires: ['composition:ofstd/helper'] }),
    declaration({ id: 'helper' }),
  ]);
  const selected = { components: ['composition:ofstd/cli'], installer: 'none' };
  assertCode(plan(selected, modules), 'DEPENDENCY_MISSING');
  assert.deepEqual(selected.components, ['composition:ofstd/cli']);
  assert.deepEqual(modules.sdkCompositions.ofstd.delivery.optionalComponents[0].requires, ['composition:ofstd/helper']);
});

test('组件声明严格校验重复 id、未知字段和不存在的依赖引用', () => {
  for (const components of [
    [declaration(), declaration()],
    [declaration({ autoStart: true })],
    [declaration({ requires: ['composition:ofstd/missing'] })],
    [declaration({ kind: 'daemon' })],
    [declaration({ requires: ['composition:ofstd/cli'] })],
  ]) assertCode(plan(undefined, declaredComponents(components)), 'DECLARATION_INVALID');
});

test('原 package plan loader 在 Native 构建事实读取前拒绝未准入组件', () => {
  let factsRead = false;
  assert.throws(() => loadOfslPackagePlan({
    config: configWith({ components: ['composition:ofstd/cli'], installer: 'none' }),
    modulesRegistry: declaredComponents([declaration()]),
    nativeFactsFactory: () => { factsRead = true; throw new Error('不得启动构建事实读取'); },
  }), /OFSL_DELIVERY_COMPONENT_STAGED/u);
  assert.equal(factsRead, false);
});

test('组件 schema 纳入原包计划输入闭包，依赖循环不能绕过预检', () => {
  assert.ok(ofslPackagePlanInputs().includes(resolve(root, 'ofsl/schema/modules.v1.schema.json')));
  assertCode(plan(undefined, declaredComponents([
    declaration({ requires: ['composition:ofstd/helper'] }),
    declaration({ id: 'helper', requires: ['composition:ofstd/cli'] }),
  ])), 'DECLARATION_INVALID');
});
