import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildEmitContext } from '../../scripts/generator/lib/emit-context.mjs';
import { buildPermissionCatalog } from '../../scripts/generator/lib/permission-catalog.mjs';
import { listActiveModuleNames, loadModulesRegistry } from '../../scripts/generator/load-sdk-targets.mjs';
import { copyPermissionCatalogs, permissionCatalogEntries, readPermissionCatalogBytes } from '../../scripts/sdk/permission-catalog-delivery.mjs';
import { resolveNativeRuntimeCatalog } from '../../scripts/generator/lib/native-runtime-catalog.mjs';
import * as runtimeCatalog from '../../scripts/generator/lib/native-runtime-catalog.mjs';

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const fixtureRoot = resolve(rootDir, 'temp/p49-development-20261023/catalog-delivery');

function withFixture(action) {
  mkdirSync(fixtureRoot, { recursive: true });
  writeFileSync(resolve(fixtureRoot, 'README.md'), 'Plan0049 权限目录交付定向测试临时目录；不是真实构建或发布证据。\n');
  const root = mkdtempSync(resolve(fixtureRoot, 'catalog-test-'));
  const generatedRoot = resolve(root, 'generated');
  const packageRoot = resolve(root, 'package');
  mkdirSync(generatedRoot);
  mkdirSync(packageRoot);
  try { action({ root, generatedRoot, packageRoot }); }
  finally { rmSync(root, { recursive: true, force: true }); }
}

function generateFixture(entry, generatedRoot) {
  const registry = loadModulesRegistry({ rootDir });
  const failures = [];
  const contexts = entry.units.map((moduleName) => {
    const descriptor = registry.modules[moduleName];
    const idl = JSON.parse(readFileSync(resolve(rootDir, descriptor.idl), 'utf8'));
    return buildEmitContext({ idl, requestedModuleName: moduleName, sdkSurface: descriptor.sdkSurface,
      coreBinding: descriptor.coreBinding, sdkTargetIds: [] }, failures);
  });
  assert.deepEqual(failures, []);
  const bytes = Buffer.from(`${JSON.stringify(buildPermissionCatalog(contexts))}\n`);
  const path = resolve(generatedRoot, entry.path);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, bytes);
  return bytes;
}

test('交付权限目录保持原 Generator 字节，拒绝缺失、旧格式、失鲜和多余集合', () => {
  withFixture(({ generatedRoot, packageRoot }) => {
    const options = { rootDir, generatedRoot, packageRoot, moduleNames: ['crypto'] };
    const [entry] = permissionCatalogEntries(options);
    assert.throws(() => copyPermissionCatalogs(options), /ENOENT/);
    const bytes = generateFixture(entry, generatedRoot);
    assert.deepEqual(copyPermissionCatalogs(options), ['metadata/permission-catalog/crypto.json']);
    assert.deepEqual(readFileSync(resolve(packageRoot, entry.path)), bytes);
    copyPermissionCatalogs(options);
    const source = resolve(generatedRoot, entry.path);
    for (const invalid of ['{}\n', `${bytes.toString('utf8')}\n`, bytes.toString('utf8').replace('"crypto"', '"filesystem"')]) {
      writeFileSync(source, invalid);
      assert.throws(() => readPermissionCatalogBytes({ ...options, entry }), /字节不一致/);
    }
    writeFileSync(source, bytes);
    writeFileSync(resolve(packageRoot, 'metadata/permission-catalog/filesystem.json'), bytes);
    assert.throws(() => copyPermissionCatalogs(options), /非本集合文件/);
  });
});

test('OFSTD 包仅包含其 unit 与 profile，错集合拒绝且 staged 不产生受管目录', () => {
  const registry = loadModulesRegistry({ rootDir });
  const moduleNames = registry.sdkCompositions.ofstd.contractUnits;
  const entries = permissionCatalogEntries({ rootDir, moduleNames, compositionName: 'ofstd' });
  assert.deepEqual(entries.map(({ name }) => name).sort(), [...moduleNames, 'ofstd'].sort());
  assert.equal(entries.some(({ name }) => name === 'crypto'), false);
  assert.throws(() => permissionCatalogEntries({ rootDir, moduleNames: ['foundation'], compositionName: 'ofstd' }), /集合不一致/);
  const active = new Set(listActiveModuleNames([], { rootDir }));
  const staged = Object.keys(registry.modules).find((name) => !active.has(name));
  assert.ok(staged);
  assert.deepEqual(permissionCatalogEntries({ rootDir, moduleNames: [staged] }), []);
  withFixture(({ generatedRoot, packageRoot }) => {
    const options = { rootDir, generatedRoot, packageRoot, moduleNames: [staged] };
    assert.deepEqual(copyPermissionCatalogs(options), []);
    mkdirSync(resolve(packageRoot, 'metadata/permission-catalog'), { recursive: true });
    writeFileSync(resolve(packageRoot, 'metadata/permission-catalog/crypto.json'), '{}\n');
    assert.throws(() => copyPermissionCatalogs(options), /非本集合文件/);
  });
});

test('Native目录只由实际静态Runtime事实要求，精确集合字节缺失或失鲜拒绝', () => {
  withFixture(({ root, generatedRoot, packageRoot }) => {
    const nativeRoot = resolve(root, 'native');
    const units = ['crypto', 'filesystem'];
    const library = { id: 'filesystem', units: ['filesystem'], linkage: 'static' };
    const path = resolve(nativeRoot, 'filesystem/ofsl_filesystem_static.link.json');
    mkdirSync(dirname(path), { recursive: true });
    const closure = { format: 'ofsl.native-static-link.v1', library: library.id, units: library.units,
      archives: [{ target: 'ofsl_runtime', path: 'dependencies/ofsl_runtime/ofsl_runtime.lib' }], systemLibraries: [], physicalRuntime: { target: 'ofsl_runtime', units,
        policyCatalog: 'metadata/permission-catalog/native-runtime.json' } };
    const options = { rootDir, generatedRoot, packageRoot, moduleNames: ['filesystem'], nativeRoot, libraries: [library] };
    const save = () => writeFileSync(path, `${JSON.stringify(closure)}\n`);
    save();
    const entries = permissionCatalogEntries(options);
    assert.deepEqual(entries.map(({ name }) => name), ['filesystem', 'native-runtime']);
    generateFixture(entries[0], generatedRoot);
    assert.throws(() => copyPermissionCatalogs(options), /ENOENT/);
    generateFixture(entries[1], generatedRoot);
    assert.deepEqual(copyPermissionCatalogs(options), entries.map(({ path }) => path));
    closure.physicalRuntime.units = ['filesystem', 'crypto']; save();
    assert.throws(() => permissionCatalogEntries(options), /Runtime.*集合/);
    closure.physicalRuntime.units = ['crypto']; save();
    assert.throws(() => permissionCatalogEntries(options), /Runtime.*集合/);
    closure.physicalRuntime.units = units;
    closure.physicalRuntime.policyCatalog = '../native-runtime.json'; save();
    assert.throws(() => permissionCatalogEntries(options), /Runtime.*路径/);
    closure.physicalRuntime.policyCatalog = null; save();
    assert.throws(() => permissionCatalogEntries(options), /active.*目录/);
    delete closure.physicalRuntime; save();
    assert.throws(() => permissionCatalogEntries(options), /physicalRuntime/);
  });
});

test('生产Native目录选择精确物理集合，拒绝复用不同集合，staged保持不支持', () => {
  withFixture(({ generatedRoot }) => {
    const entry = { name: 'native-runtime', units: ['crypto', 'filesystem'], path: 'metadata/permission-catalog/native-runtime.json' };
    assert.throws(() => resolveNativeRuntimeCatalog({ generatedRoot, units: entry.units }), /目录缺失/);
    const selected = resolveNativeRuntimeCatalog({ generatedRoot, units: entry.units, allowRuntimeAggregate: true });
    assert.equal(selected, resolve(generatedRoot, entry.path));
    assert.deepEqual(readPermissionCatalogBytes({ rootDir, generatedRoot, entry }), readFileSync(selected));
    assert.throws(() => resolveNativeRuntimeCatalog({ generatedRoot, units: ['filesystem', 'logger'], allowRuntimeAggregate: true }), /不同集合或失鲜/);
    const registry = loadModulesRegistry({ rootDir });
    const active = new Set(listActiveModuleNames([], { rootDir }));
    const staged = Object.keys(registry.modules).find((name) => !active.has(name));
    assert.equal(resolveNativeRuntimeCatalog({ generatedRoot, units: ['filesystem', staged], allowRuntimeAggregate: true }), '-unsupported');
  });
});

test('配置批次按真实请求身份返回精确目录，module 不借用 runtime 聚合权限', () => {
  assert.equal(typeof runtimeCatalog.resolveNativeRuntimeCatalogBatch, 'function');
  withFixture(({ generatedRoot }) => {
    for (const name of ['crypto', 'filesystem']) generateFixture({ units: [name], path: `metadata/permission-catalog/${name}.json` }, generatedRoot);
    const requests = [
      { id: 'physical_runtime', mode: 'runtime', units: ['filesystem', 'crypto', 'crypto'] },
      { id: 'filesystem_owner', mode: 'module', units: ['filesystem'] },
      { id: 'crypto_owner', mode: 'module', units: ['crypto'] },
      { id: 'other_crypto_owner', mode: 'module', units: ['crypto'] },
    ];
    const results = runtimeCatalog.resolveNativeRuntimeCatalogBatch({ generatedRoot, requests });
    assert.deepEqual(results, requests.map(({ id, mode, units }) => ({ id, mode, units: [...new Set(units)].sort(),
      path: resolve(generatedRoot, `metadata/permission-catalog/${mode === 'runtime' ? 'native-runtime' : units[0]}.json`) })));
    assert.throws(() => runtimeCatalog.resolveNativeRuntimeCatalogBatch({ generatedRoot, requests: [requests[0],
      { id: 'module_without_catalog', mode: 'module', units: ['crypto', 'filesystem'] }] }), /目录缺失/);
    assert.throws(() => runtimeCatalog.resolveNativeRuntimeCatalogBatch({ generatedRoot, requests: [requests[0],
      { id: 'conflicting_runtime', mode: 'runtime', units: ['filesystem', 'logger'] }] }), /不同集合或失鲜/);
    assert.throws(() => runtimeCatalog.resolveNativeRuntimeCatalogBatch({ generatedRoot, requests: [requests[1], requests[1]] }), /身份/);
  });
});

test('配置批次非首项缺失、失鲜或未知单元仍硬失败，staged 不占用 active 结果', () => {
  assert.equal(typeof runtimeCatalog.resolveNativeRuntimeCatalogBatch, 'function');
  withFixture(({ generatedRoot }) => {
    const request = (id, units) => ({ id, mode: 'module', units });
    const first = request('first', ['crypto']);
    const second = request('second', ['filesystem']);
    generateFixture({ units: ['crypto'], path: 'metadata/permission-catalog/crypto.json' }, generatedRoot);
    assert.throws(() => runtimeCatalog.resolveNativeRuntimeCatalogBatch({ generatedRoot, requests: [first, second] }), /目录缺失/);
    const entry = { units: ['filesystem'], path: 'metadata/permission-catalog/filesystem.json' };
    const bytes = generateFixture(entry, generatedRoot);
    writeFileSync(resolve(generatedRoot, entry.path), `${bytes.toString('utf8')}\n`);
    assert.throws(() => runtimeCatalog.resolveNativeRuntimeCatalogBatch({ generatedRoot, requests: [first, second] }), /失鲜/);
    assert.throws(() => runtimeCatalog.resolveNativeRuntimeCatalogBatch({ generatedRoot,
      requests: [first, request('unknown', ['not_a_module'])] }), /未知单元/);
    const active = new Set(listActiveModuleNames([], { rootDir }));
    const staged = Object.keys(loadModulesRegistry({ rootDir }).modules).find((name) => !active.has(name));
    assert.deepEqual(runtimeCatalog.resolveNativeRuntimeCatalogBatch({ generatedRoot,
      requests: [first, request('staged', [staged])] }).map(({ id, path }) => ({ id, path })),
    [{ id: 'first', path: resolve(generatedRoot, 'metadata/permission-catalog/crypto.json') }, { id: 'staged', path: '-unsupported' }]);
  });
});
