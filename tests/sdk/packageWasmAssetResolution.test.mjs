import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { runTestProcess } from '../framework/run-test-process.mjs';
import { writePackageWasmAssetResolver } from '../../scripts/sdk/materialize-package-assets.mjs';
import { writePackageApiCatalog } from '../../scripts/sdk/package-api-catalog.mjs';
import { writeWasmArtifactReceipt } from '../../scripts/wasm/wasm-artifact-freshness.mjs';

const root = resolve(import.meta.dirname, '../../temp/p48-assets-20261021/package', `wasm-assets-${process.pid}`);
function write(path, text) {
  mkdirSync(resolve(root, path, '..'), { recursive: true });
  writeFileSync(resolve(root, path), text, 'utf8');
}
test.after(() => rmSync(root, { recursive: true, force: true }));
test('正式 API writer 的包资产选项发布公开 resolver', () => {
  write('README.md', '本目录是 Plan0048 包资源解析测试，结束后由本测试清理。\n');
  write('package.json', JSON.stringify({ name: '@openfsn/ofsl-fixture', version: '3.2.1', type: 'module',
    exports: { './api': './docs/api/base.api.json' }, files: ['numeric.wasm', 'numeric.wasm.js', 'docs/api'] }));
  write('numeric.wasm', Buffer.from([0, 97, 115, 109, 1, 0, 0, 0]));
  write('numeric.wasm.js', 'export default () => {};\n');
  const wasmAssetSource = writeIdentitySource('numeric', readFileSync(resolve(root, 'numeric.wasm')));
  writePackageApiCatalog({ packageRoot: root, surfaceKind: 'package',
    emitContexts: [{ moduleName: 'numeric', sdkSurface: 'Numeric', publicOwnerModels: [], foundationSymbols: [] }],
    bindings: [{ id: 'wasm:numeric', moduleName: 'numeric', format: 'wasm', entry: 'numeric.wasm' }], wasmAssets: true, wasmAssetSource });
  assert.deepEqual(JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8')).exports['./assets'],
    { types: './Assets.d.ts', default: './Assets.js' });
});

test('正式包身份由 receipt 和 packagePlan 交叉核对，拒绝缺来源、错误元数据及复制字节', async () => {
  write('package.json', JSON.stringify({ name: '@openfsn/ofsl-fixture', version: '3.2.1', type: 'module', exports: {}, files: [] }));
  write('numeric.wasm', 'wasm\n');
  write('numeric.wasm.js', 'export default () => {};\n');
  const bindings = [{ format: 'wasm', moduleName: 'numeric', entry: 'numeric.wasm' }];
  const wasmAssetSource = writeIdentitySource('numeric', 'wasm\n');
  writePackageWasmAssetResolver({ packageRoot: root, bindings, wasmAssetSource });
  const source = readFileSync(resolve(root, 'Assets.js'), 'utf8');
  const { resolveWasmAsset } = await import(`data:text/javascript,${encodeURIComponent(source)}`);
  const identity = resolveWasmAsset('numeric', { assetBaseURL: 'https://cdn.example/' }).assetIdentity;
  assert.equal(identity?.packageName, '@openfsn/ofsl-fixture');
  assert.equal(identity.packageVersion, '3.2.1');
  assert.equal(identity.expectedCAbi, '1.0.0');
  assert.equal(identity.wasmBytes, 5);
  assert.deepEqual(Object.keys(identity).sort(), ['expectedCAbi', 'inputDigest', 'packageName', 'packageVersion', 'unit', 'wasmBytes', 'wasmSha256'].sort());
  assert.throws(() => { identity.packageVersion = '9.9.9'; }, TypeError);
  writePackageWasmAssetResolver({ packageRoot: root, bindings, wasmAssetSource });
  assert.equal(readFileSync(resolve(root, 'Assets.js'), 'utf8'), source);
  write('numeric.wasm', 'wrong');
  assert.throws(() => writePackageWasmAssetResolver({ packageRoot: root, bindings, wasmAssetSource }), /复制字节/u);
  write('numeric.wasm', 'wasm\n');
  const metadata = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'));
  write('package.json', JSON.stringify({ ...metadata, version: '3.2.2' }));
  assert.throws(() => writePackageWasmAssetResolver({ packageRoot: root, bindings, wasmAssetSource }), /包计划.*版本/u);
  write('package.json', JSON.stringify(metadata));
  assert.throws(() => writePackageApiCatalog({ packageRoot: root, surfaceKind: 'package', wasmAssets: true,
    emitContexts: [{ moduleName: 'numeric', sdkSurface: 'Numeric', publicOwnerModels: [], foundationSymbols: [] }],
    bindings: [{ ...bindings[0], id: 'wasm:numeric' }] }), /真实来源/u);
});

function writeIdentitySource(unit, wasm) {
  const sourceRoot = resolve(root, 'source');
  const files = { 'README.md': '本目录为包资产身份测试的唯一源码夹具，结束后随测试目录清理。\n',
    'CMakeLists.txt': '', 'cmake/ofsl-module.cmake': '', 'cmake/ofsl-network-native-targets.cmake': '',
    'cmake/ofsl-native-module.cmake': '', 'cmake/wasm.cmake': '', 'ofsl/registry/modules.json': '{}',
    'cmake/ofsl-native-plan.cmake': '', 'cmake/ofsl-runtime-objects.cmake': '', 'cmake/ofsl-policy-catalog.cmake': '',
    'scripts/generator/lib/native-runtime-catalog.mjs': '',
    'ofsl/registry/sdk-targets.json': '{}', [`ofsl/idl/${unit}/${unit}.json`]: '{}',
    [`dist/wasm/${unit}/exports.cmake`]: '', [`dist/wasm/${unit}/${unit}.js`]: 'export default () => {};',
    [`dist/wasm/${unit}/${unit}.wasm`]: wasm,
    'cpp/runtime/ofsn_abi.h': '#define OFSN_ABI_VERSION_MAJOR 1\n#define OFSN_ABI_VERSION_MINOR 0\n#define OFSN_ABI_VERSION_PATCH 0\n',
    'cpp/runtime/ofsn_alloc.h': '', 'cpp/runtime/ofsn_authority.h': '', 'cpp/runtime/ofsn_context.h': '',
    'cpp/runtime/ofsn_policy.h': '', 'cpp/runtime/ofsn_random.h': '', 'cpp/runtime/ofsn_status.h': '' };
  for (const [path, value] of Object.entries(files)) write(`source/${path}`, value);
  writeWasmArtifactReceipt(unit, sourceRoot);
  return { sourceRoot, generatedRoot: resolve(sourceRoot, 'dist'),
    packagePlan: { valid: true, publications: [{ name: '@openfsn/ofsl-fixture', version: '3.2.1', units: [unit] }] } };
}
test('包公开 resolver 由 bindings 定位本版本资产，Node 不依赖 document，单一 baseURL 覆盖组合单元', () => {
  write('README.md', '本目录是 Plan0048 包资源解析测试，结束后由本测试清理。\n');
  write('package.json', JSON.stringify({ name: '@openfsn/ofsl-fixture', version: '3.2.1', type: 'module', exports: {}, files: [] }));
  const bindings = ['foundation', 'numeric'].map((moduleName) => ({ format: 'wasm', moduleName,
    entry: moduleName === 'foundation' ? 'foundation.wasm' : `units/${moduleName}/${moduleName}.wasm` }));
  for (const binding of bindings) {
    write(binding.entry, 'fixture');
    write(`${binding.entry}.js`, 'export default () => {};\n');
  }
  writePackageWasmAssetResolver({ packageRoot: root, bindings });
  write('probe.mjs', [
    "import assert from 'node:assert/strict';",
    "import { resolveWasmAsset } from '@openfsn/ofsl-fixture/assets';",
    "assert.equal(typeof document, 'undefined');",
    "const local = resolveWasmAsset('numeric');",
    "assert.equal(local.moduleUrl.href, new URL('./units/numeric/numeric.wasm.js', import.meta.url).href);",
    "assert.equal(local.wasmUrl.href, new URL('./units/numeric/numeric.wasm', import.meta.url).href);",
    "assert.equal(resolveWasmAsset('numeric', { assetBaseURL: 'https://cdn.example/sdk/3.2.1/' }).moduleUrl.href, 'https://cdn.example/sdk/3.2.1/units/numeric/numeric.wasm.js');",
    "assert.throws(() => resolveWasmAsset('../crypto'), { code: 'OFSL_ASSET_UNKNOWN_UNIT' });",
    "assert.throws(() => resolveWasmAsset('numeric', { assetBaseURL: './relative/' }), { code: 'OFSL_ASSET_BASE_URL_INVALID' });",
    "assert.throws(() => resolveWasmAsset('numeric', { assetBaseURL: 'https://cdn.example/base' }), { code: 'OFSL_ASSET_BASE_URL_INVALID' });",
  ].join('\n'));
  const child = runTestProcess(process.execPath, ['probe.mjs'], { cwd: root, encoding: 'utf8', timeout: 10_000, maxBuffer: 1024 * 1024 });
  assert.equal(child.status, 0, child.stdout + child.stderr);
  const before = readFileSync(resolve(root, 'Assets.js'), 'utf8');
  writePackageWasmAssetResolver({ packageRoot: root, bindings });
  assert.equal(readFileSync(resolve(root, 'Assets.js'), 'utf8'), before);
  rmSync(resolve(root, 'units/numeric/numeric.wasm.js'));
  assert.throws(() => writePackageWasmAssetResolver({ packageRoot: root, bindings }), /ENOENT|资产缺失/u);
});

test('已打包的 @openfsn/ofsl-filesystem Web 组件包同步交付默认非 pthread 与独立 OPFS 双产物资产', async () => {
  const { existsSync } = await import('node:fs');
  const { createHash } = await import('node:crypto');
  const { pathToFileURL } = await import('node:url');
  const { readRepositoryVersion } = await import('../../scripts/lib/ofsl-contract-utils.mjs');
  const repoRoot = resolve(import.meta.dirname, '../..');
  const version = readRepositoryVersion({ sourceRoot: repoRoot });
  const fsPkgRoot = resolve(repoRoot, 'dist/web', `dev-${version}`, 'openfsn_modules/openfsn/ofsl-filesystem');
  if (!existsSync(resolve(fsPkgRoot, 'package.json'))) return;

  const pkgJson = JSON.parse(readFileSync(resolve(fsPkgRoot, 'package.json'), 'utf8'));
  assert.equal(pkgJson.exports['./wasm/opfs'], './wasm/ofsl_filesystem_opfs.wasm.js');

  const manifest = JSON.parse(readFileSync(resolve(fsPkgRoot, 'openfsn.package.json'), 'utf8'));
  assert.equal(manifest.sdks.wasm.units.filesystem_io.binary, 'wasm/ofsl_filesystem.wasm');
  assert.equal(manifest.sdks.wasm.units.filesystem_io.loader, 'wasm/ofsl_filesystem.wasm.js');
  assert.equal(manifest.sdks.wasm.variants?.opfs?.binary, 'wasm/ofsl_filesystem_opfs.wasm');
  assert.equal(manifest.sdks.wasm.variants?.opfs?.loader, 'wasm/ofsl_filesystem_opfs.wasm.js');
  assert.equal(manifest.sdks.wasm.variants?.opfs?.binaryUnit, 'ofsl_filesystem_opfs');

  const { resolveWasmAsset, resolveOpfsWasmAsset } = await import(pathToFileURL(resolve(fsPkgRoot, 'js/Assets.js')).href);
  const defaultAsset = resolveWasmAsset('filesystem_io');
  assert.ok(defaultAsset.moduleUrl.href.endsWith('/wasm/ofsl_filesystem.wasm.js'));
  assert.ok(defaultAsset.wasmUrl.href.endsWith('/wasm/ofsl_filesystem.wasm'));
  assert.equal(defaultAsset.assetIdentity.binaryUnit, 'ofsl_filesystem');

  const opfsAsset = resolveWasmAsset('filesystem_io', { variant: 'opfs' });
  const directOpfs = resolveOpfsWasmAsset();
  assert.equal(opfsAsset.moduleUrl.href, directOpfs.moduleUrl.href);
  assert.equal(opfsAsset.wasmUrl.href, directOpfs.wasmUrl.href);
  assert.ok(opfsAsset.moduleUrl.href.endsWith('/wasm/ofsl_filesystem_opfs.wasm.js'));
  assert.ok(opfsAsset.wasmUrl.href.endsWith('/wasm/ofsl_filesystem_opfs.wasm'));
  assert.equal(opfsAsset.assetIdentity.binaryUnit, 'ofsl_filesystem_opfs');
  const opfsBytes = readFileSync(resolve(fsPkgRoot, 'wasm/ofsl_filesystem_opfs.wasm'));
  assert.equal(opfsAsset.assetIdentity.wasmBytes, opfsBytes.byteLength);
  assert.equal(opfsAsset.assetIdentity.wasmSha256, createHash('sha256').update(opfsBytes).digest('hex'));
  assert.throws(() => resolveWasmAsset('filesystem_io', { variant: 'unknown' }), { code: 'OFSL_ASSET_UNKNOWN_VARIANT' });
});
