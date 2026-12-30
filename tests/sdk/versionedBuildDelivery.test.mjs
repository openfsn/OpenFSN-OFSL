import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { deliverBuiltVersion, inspectBuiltVersion } from '../../scripts/sdk/versioned-delivery-build.mjs';
import { jsonBytes, regularFiles, sha256 } from '../../scripts/sdk/versioned-delivery-candidate.mjs';
import { collectSdkDeliveryPlatforms, runTar } from '../../scripts/sdk/versioned-delivery.mjs';
import { packOne } from '../../scripts/sdk/pack.mjs';
import { createOfslOutputLayoutEnvironment, OFSL_OUTPUT_LAYOUT_BINDING_ENV, resolveOfslOutputLayout } from '../../scripts/lib/ofsl-output-layout.mjs';
import { loadPackageApi } from '@openfsn/package-config/api';
import { locateFormalArtifacts, runSourceFreeTsWasmModule } from '../../scripts/examples/run-source-free-ts-wasm-module.mjs';
import { readMaterializedSdkManifest, resolveNetworkPackageArtifacts } from '../../scripts/examples/network-v2/run-consumers.mjs';
import { resolveGatewayOfslArtifacts, runServerGatewayConsumers } from '../../scripts/examples/network-v2/run-server-gateway-consumers.mjs';
import { findOfslPackage, loadOfslPackagePlan } from '../../scripts/lib/ofsl-package-plan-loader.mjs';
import { resolvePackDescriptors } from '../../scripts/sdk/sdk-packages.mjs';

import { fixture as sourceFixture, root, writeDeliveryAssets } from './support/versionedBuildDeliveryFixture.mjs';

function fixture(...args) {
  const value = sourceFixture(...args);
  const configPath = resolve(value.owner, 'openfsn.package.json');
  const config = JSON.parse(readFileSync(configPath));
  const options = config.extensions['openfsn.ofsl'].options;
  options.native = { ...options.native, libraryGroups: [] };
  value.put(configPath, config);
  return value;
}

test('交付平台标签来自实际 Native 与 WASM 资产，保留二者并去重', () => {
  const sdkBytes = new Map(['ofstd', 'network'].map((profile) => [
    `${profile}/consumer/consumer-manifest.json`, jsonBytes({ nativeAssets: [
      { platform: 'windows', arch: 'x64' }, { platform: 'wasm32', arch: 'wasm32' },
    ] }),
  ]));
  assert.deepEqual(collectSdkDeliveryPlatforms({ profiles: ['ofstd', 'network'], sdkBytes }),
    ['wasm32-wasm32', 'windows-x64']);
});

test('真实 pack CLI 在缺失本机构建时预检拒绝，不因模块循环停在顶层 await', () => {
  const result = spawnSync(process.execPath, ['scripts/sdk/pack.mjs',
    '--from-build', 'temp/build-delivery-not-present/dist/windows-x64/development/2.8.0',
    '--ci-execution', 'temp/build-delivery-not-present/execution.json'],
  { cwd: root, shell: false, timeout: 30_000, encoding: 'utf8', windowsHide: true });
  assert.equal(result.error, undefined);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /本机构建.*不存在/u);
  assert.doesNotMatch(result.stderr, /unsettled top-level await/u);
  assert.equal(existsSync(resolve(root, 'temp/build-delivery-not-present')), false);
});

test('已有 composition 缺 API export 时只投影公共 metadata，原归档与资产身份不变', async (t) => {
  const f = fixture(t, 'network');
  const name = '@openfsn/ofsl-network';
  const packageRoot = resolve(f.owner, 'package-staging/ofsl-network/package');
  const path = resolve(packageRoot, 'package.json');
  const manifest = JSON.parse(readFileSync(path));
  delete manifest.exports['./api'];
  manifest.openfsn = { assetIdentity: { sourceCommit: 'old-asset-source', receipt: 'old-asset-receipt' } };
  f.put(path, manifest);
  f.repack(name);
  const archive = resolve(f.archiveRoot, 'openfsn-ofsl-network-2.8.0.tgz');
  const before = readFileSync(archive);
  const payload = new Map(regularFiles(packageRoot).filter((file) => file !== 'package.json')
    .map((file) => [file, readFileSync(resolve(packageRoot, file))]));
  const result = await deliverBuiltVersion(f.args, f.options);
  const row = result.receipt.packages.find((pkg) => pkg.name === name);
  assert.equal(row.sourceSha256, sha256(before));
  assert.notEqual(row.sha256, row.sourceSha256);
  assert.deepEqual(readFileSync(archive), before);
  for (const other of result.receipt.packages.filter((pkg) => pkg.name !== name)) assert.equal(other.sha256, other.sourceSha256);
  const unpack = resolve(f.owner, 'delivered-readback');
  mkdirSync(unpack);
  runTar(['-xzf', resolve(result.destination, row.path), '-C', unpack], f.owner);
  const delivered = resolve(unpack, 'package');
  const metadata = JSON.parse(readFileSync(resolve(delivered, 'package.json')));
  assert.equal(metadata.exports['./api'], './docs/api/base.api.json');
  assert.deepEqual(metadata.openfsn.assetIdentity, manifest.openfsn.assetIdentity);
  const api = loadPackageApi({ packageRoot: delivered, apiPath: metadata.exports['./api'].slice(2) });
  assert.equal(api.catalog.package.name, name);
  assert.equal(api.catalog.package.version, '2.8.0');
  assert.equal(api.symbols[0].id, 'public.value');
  // 包自引用走真实 Node exports 解析，不安装或链接任何包。
  const resolution = spawnSync(process.execPath, ['--input-type=module', '-e',
    `console.log(import.meta.resolve('${name}/api'))`], { cwd: delivered, shell: false, encoding: 'utf8', windowsHide: true });
  assert.equal(resolution.status, 0, resolution.stderr);
  assert.equal(resolution.stdout.trim(), pathToFileURL(resolve(delivered, 'docs/api/base.api.json')).href);
  assert.deepEqual(regularFiles(delivered).filter((file) => file !== 'package.json'), [...payload.keys()]);
  for (const [file, bytes] of payload) assert.deepEqual(readFileSync(resolve(delivered, file)), bytes);
  const consumer = JSON.parse(readFileSync(resolve(result.destination, 'sdk/modules/network/consumer/consumer-manifest.json')));
  assert.equal(consumer.packages.find((pkg) => pkg.name === name).artifact.sha256, row.sha256);
  assert.ok(result.receipt.metadataChanges.some((change) => change.reason === 'public-api-export'));
});

for (const change of ['错误export', '缺catalog', '错误catalog身份', '缺binding入口', '缺fragment']) {
  test(`composition metadata 投影拒绝${change}且不创建正式目录`, async (t) => {
    const f = fixture(t, 'network');
    const packageRoot = resolve(f.owner, 'package-staging/ofsl-network/package');
    const path = resolve(packageRoot, 'package.json');
    const metadata = JSON.parse(readFileSync(path));
    delete metadata.exports['./api'];
    if (change === '错误export') metadata.exports['./api'] = './wrong.json';
    f.put(path, metadata);
    if (change === '缺catalog') rmSync(resolve(packageRoot, 'docs/api/base.api.json'));
    if (change === '错误catalog身份') {
      const catalog = JSON.parse(readFileSync(resolve(packageRoot, 'docs/api/base.api.json')));
      catalog.package.name = '@openfsn/foreign';
      f.put(resolve(packageRoot, 'docs/api/base.api.json'), catalog);
    }
    if (change === '缺binding入口') rmSync(resolve(packageRoot, 'entry.js'));
    if (change === '缺fragment') rmSync(resolve(packageRoot, 'docs/api/fragments/part-0001.api.json'));
    f.repack('@openfsn/ofsl-network');
    await assert.rejects(deliverBuiltVersion(f.args, f.options), change === '错误export' ? /API export/u : /API catalog 无效/u);
    assert.equal(existsSync(f.releasesRoot), false);
  });
}

test('metadata 重包期间非 metadata payload 篡改被原逐成员字节比较拒绝', async (t) => {
  const f = fixture(t, 'network');
  const path = resolve(f.owner, 'package-staging/ofsl-network/package/package.json');
  const metadata = JSON.parse(readFileSync(path));
  delete metadata.exports['./api'];
  f.put(path, metadata);
  f.repack('@openfsn/ofsl-network');
  f.options.packOne = (pkg, ...args) => {
    f.put(resolve(pkg.dir, 'entry.js'), 'export const value = 99;\n');
    return packOne(pkg, ...args);
  };
  await assert.rejects(deliverBuiltVersion(f.args, f.options), /payload 字节变化/u);
  assert.equal(existsSync(f.releasesRoot), false);
});

test('OFSTD 12 单元及完整消费包闭包交付保留原字节、重定位入口并拒绝覆盖；夹具不证明 full CI', async (t) => {
  const f = fixture(t, 'ofstd');
  const sourceRegistry = JSON.parse(readFileSync(resolve(root, 'ofsl/registry/modules.json')));
  const expectedUnits = sourceRegistry.sdkCompositions.ofstd.contractUnits;
  assert.ok(expectedUnits.includes('debug'), 'OFSTD 交付合同必须包含 debug');
  const packagePlan = loadOfslPackagePlan({ rootDir: f.owner });
  const modulePackages = resolvePackDescriptors({ moduleNames: expectedUnits, compositionName: 'ofstd',
    rootDir: f.owner, generatedRoot: resolve(f.owner, 'generated') })
    .map(({ pkg }) => findOfslPackage(packagePlan, pkg.name).name);
  const supportPackages = ['support:runtime', 'support:consumer-kit']
    .map((id) => findOfslPackage(packagePlan, id).name);
  const expectedPackages = [...modulePackages, ...supportPackages].sort();
  const before = new Map(regularFiles(f.runRoot).map((path) => [path, sha256(readFileSync(resolve(f.runRoot, path)))]));
  const result = await deliverBuiltVersion(f.args, f.options);
  assert.equal(result.receipt.status, 'local-build-delivery');
  assert.equal(result.receipt.ciCoverage.executionMetadataComplete, false);
  assert.deepEqual(result.receipt.contractUnits, expectedUnits, 'receipt 必须精确闭合 modules.json 的 OFSTD contractUnits');
  assert.deepEqual(result.receipt.packages.map(({ name }) => name).sort(), expectedPackages,
    'receipt 必须精确闭合模块包与实际包计划的 support 包');
  for (const row of result.receipt.packages) assert.equal(row.sourceSha256, row.sha256);
  for (const [path, hash] of before) assert.equal(sha256(readFileSync(resolve(f.runRoot, path))), hash);
  const consumer = JSON.parse(readFileSync(resolve(result.destination, 'sdk/modules/ofstd/consumer/consumer-manifest.json')));
  assert.deepEqual(consumer.modules.map(({ id }) => id), expectedUnits, 'consumer 必须声明精确的 12 单元合同');
  assert.deepEqual(consumer.packages.map(({ name }) => name).sort(), expectedPackages,
    'consumer 必须引用包计划要求的精确消费包闭包');
  const receiptPackages = new Map(result.receipt.packages.map((pkg) => [pkg.name, pkg]));
  for (const pkg of consumer.packages) {
    const artifact = resolve(result.destination, 'sdk/modules/ofstd', pkg.artifact.path);
    assert.ok(existsSync(artifact), `${pkg.name} 归档必须在交付目录内闭合`);
    const receiptPackage = receiptPackages.get(pkg.name);
    assert.ok(receiptPackage, `${pkg.name} 必须由交付 receipt 记录`);
    assert.equal(pkg.version, receiptPackage.version, `${pkg.name} consumer/receipt 版本必须一致`);
    assert.equal(sha256(readFileSync(artifact)), receiptPackage.sha256, `${pkg.name} consumer 归档必须匹配 receipt 摘要`);
  }
  assert.deepEqual(readFileSync(resolve(result.destination, 'sdk/modules/ofstd/modules/foundation/ts/entry.js')),
    readFileSync(resolve(f.sdk, 'modules/foundation/ts/entry.js')));
  const receiptBytes = readFileSync(resolve(result.destination, 'delivery-receipt.json'));
  await assert.rejects(deliverBuiltVersion(f.args, f.options), /禁止覆盖/u);
  assert.deepEqual(readFileSync(resolve(result.destination, 'delivery-receipt.json')), receiptBytes);
});

test('本机构建交付拒绝复用已存在的空 release 目录', async (t) => {
  const f = fixture(t);
  const destination = resolve(f.releasesRoot, '2.8.0');
  mkdirSync(destination, { recursive: true });
  await assert.rejects(deliverBuiltVersion(f.args, f.options), /禁止覆盖/u);
  assert.deepEqual(regularFiles(destination), []);
});

test('独立 support 版本贯穿真实归档、consumer 和交付 receipt，保留既有资产身份与 payload', async (t) => {
  const f = fixture(t, 'network', { suite: '2.8.2', support: '2.8.1' });
  const supportName = '@openfsn/ofsl-runtime';
  const supportManifestPath = resolve(f.owner, 'package-staging/ofsl-runtime/package/package.json');
  const supportMetadata = JSON.parse(readFileSync(supportManifestPath));
  supportMetadata.openfsn = { assetIdentity: { sourceCommit: 'old-asset-source', receipt: 'old-asset-receipt' } };
  f.put(supportManifestPath, supportMetadata);
  f.repack(supportName);
  const original = new Map(regularFiles(f.archiveRoot).map((name) => [name, readFileSync(resolve(f.archiveRoot, name))]));
  const result = await deliverBuiltVersion(f.args, f.options);
  assert.equal(result.receipt.version, '2.8.2');
  const consumer = JSON.parse(readFileSync(resolve(result.destination, 'sdk/modules/network/consumer/consumer-manifest.json')));
  assert.equal(JSON.parse(readFileSync(resolve(result.destination, 'sdk/modules/network/manifest.json'))).releaseVersion, '2.8.2');
  for (const row of result.receipt.packages) {
    const expected = row.name === '@openfsn/ofsl-network' ? '2.8.2' : '2.8.1';
    assert.equal(row.version, expected);
    assert.ok(row.path.endsWith(`-${expected}.tgz`));
    assert.equal(consumer.packages.find((pkg) => pkg.name === row.name).version, expected);
    assert.deepEqual(readFileSync(resolve(result.destination, row.path)), original.get(row.path.split('/').at(-1)));
  }
  const unpack = resolve(f.owner, 'support-readback');
  mkdirSync(unpack);
  runTar(['-xzf', resolve(result.destination, 'packages/openfsn-ofsl-runtime-2.8.1.tgz'), '-C', unpack], f.owner);
  assert.deepEqual(JSON.parse(readFileSync(resolve(unpack, 'package/package.json'))), supportMetadata);
  assert.deepEqual(readFileSync(resolve(unpack, 'package/entry.js')),
    readFileSync(resolve(f.owner, 'package-staging/ofsl-runtime/package/entry.js')));
});

for (const change of ['缺少 runtime', '错误 runtime', 'file 依赖', 'link 依赖', 'workspace 依赖', '相对路径依赖', '绝对路径依赖']) {
  test(`构建分发预检拒绝归档${change}且不创建 release`, async (t) => {
    const f = fixture(t, 'network', { suite: '2.8.2', support: '2.8.1' });
    const path = resolve(f.owner, 'package-staging/ofsl-network/package/package.json');
    const metadata = JSON.parse(readFileSync(path));
    if (change === '缺少 runtime') delete metadata.dependencies['@openfsn/ofsl-runtime'];
    if (change === '错误 runtime') metadata.dependencies['@openfsn/ofsl-runtime'] = '2.8.2';
    if (change === 'file 依赖') metadata.dependencies.extra = 'file:../outside';
    if (change === 'link 依赖') metadata.dependencies.extra = 'link:../outside';
    if (change === 'workspace 依赖') metadata.dependencies.extra = 'workspace:*';
    if (change === '相对路径依赖') metadata.optionalDependencies = { extra: '../outside' };
    if (change === '绝对路径依赖') metadata.devDependencies = { extra: 'C:\\outside' };
    f.put(path, metadata);
    f.repack('@openfsn/ofsl-network');
    await assert.rejects(deliverBuiltVersion(f.args, f.options), /依赖/u);
    assert.equal(existsSync(resolve(f.releasesRoot, '2.8.2')), false);
  });
}

for (const field of ['dependencies', 'optionalDependencies', 'peerDependencies', 'devDependencies']) {
  test(`构建分发预检拒绝归档 ${field} 中的 OFSL alias 且不创建 release`, async (t) => {
    const f = fixture(t, 'network', { suite: '2.8.2', support: '2.8.1' });
    const path = resolve(f.owner, 'package-staging/ofsl-network/package/package.json');
    const metadata = JSON.parse(readFileSync(path));
    metadata[field] = { ...metadata[field], extra: 'npm:@openfsn/ofsl-unknown@2.8.1' };
    f.put(path, metadata);
    f.repack('@openfsn/ofsl-network');
    await assert.rejects(deliverBuiltVersion(f.args, f.options), /依赖/u);
    assert.equal(existsSync(resolve(f.releasesRoot, '2.8.2')), false);
  });
}

test('构建分发预检接受并保留归档中的合法外部 npm alias', (t) => {
  const f = fixture(t, 'network', { suite: '2.8.2', support: '2.8.1' });
  const path = resolve(f.owner, 'package-staging/ofsl-network/package/package.json');
  const metadata = JSON.parse(readFileSync(path));
  metadata.dependencies.extra = 'npm:lodash@^4.17.0';
  f.put(path, metadata);
  f.repack('@openfsn/ofsl-network');
  const built = inspectBuiltVersion(f.args, f.options);
  assert.equal(built.packages.find((pkg) => pkg.name === '@openfsn/ofsl-network').manifest.dependencies.extra, 'npm:lodash@^4.17.0');
});

test('固定历史交付按原 writer receipt 与 consumer manifest 定位独立归档', async (t) => {
  const f = fixture(t, 'crypto', { suite: '2.8.1', support: '2.8.1' });
  const packageRoot = resolve(f.owner, 'package-staging/ofsl-crypto/package');
  f.put(resolve(packageRoot, 'crypto.wasm'), Buffer.from('0061736d010000000105016000017f0302010007070103616e7300000a06010400412a0b', 'hex'));
  f.put(resolve(packageRoot, 'crypto.wasm.js'),
    'import { readFile } from "node:fs/promises"; export async function run() { const wasm = await WebAssembly.instantiate(await readFile(new URL("./crypto.wasm", import.meta.url))); return wasm.instance.exports.ans(); }\n');
  f.repack('@openfsn/ofsl-crypto');
  const delivered = await deliverBuiltVersion(f.args, f.options);
  const options = { module: 'crypto', packageName: '@openfsn/ofsl-crypto', releaseVersion: '2.8.1',
    artifactDir: resolve(delivered.destination, 'packages') };
  const actual = locateFormalArtifacts(options);
  assert.equal(actual.module, resolve(options.artifactDir, 'openfsn-ofsl-crypto-2.8.1.tgz'));
  assert.equal(actual.runtime, resolve(options.artifactDir, 'openfsn-ofsl-runtime-2.8.1.tgz'));
  assert.equal(actual.moduleIdentity.version, '2.8.1');
  assert.equal(actual.runtimeIdentity.version, '2.8.1');
  const exampleDir = resolve(f.owner, 'example');
  f.put(resolve(exampleDir, 'tsconfig.json'), { compilerOptions: { target: 'ES2022', module: 'NodeNext',
    moduleResolution: 'NodeNext', outDir: 'build', strict: true, types: [] }, include: ['src'] });
  f.put(resolve(exampleDir, 'src/case.ts'),
    'export async function runCase(url: URL) { const m = await import(url.href); return { status: await m.run() === 42 ? "pass" : "fail" }; }\n');
  const consumed = await runSourceFreeTsWasmModule({ ...options, exampleDir, wasmFile: 'crypto.wasm',
    caseEntry: 'src/case.ts', caseExport: 'runCase' });
  t.after(() => rmSync(consumed.runRoot, { recursive: true, force: true }));
  assert.equal(consumed.receipt.status, 'pass', consumed.receipt.reason);
  assert.equal(consumed.result.status, 'pass');
  assert.equal(JSON.parse(readFileSync(resolve(consumed.runRoot, 'node_modules/@openfsn/ofsl-crypto/package.json'))).version, '2.8.1');
  assert.equal(JSON.parse(readFileSync(resolve(consumed.runRoot, 'node_modules/@openfsn/ofsl-runtime/package.json'))).version, '2.8.1');
  const receiptPath = resolve(delivered.destination, 'delivery-receipt.json');
  const consumerPath = resolve(delivered.destination, 'sdk/modules/crypto/consumer/consumer-manifest.json');
  const sdkMetadataPath = resolve(delivered.destination, 'sdk/modules/crypto/modules/crypto_primitives/ts/package.json');
  const archivePath = actual.module;
  const snapshots = [receiptPath, consumerPath, sdkMetadataPath, archivePath].map((path) => [path, readFileSync(path)]);
  for (const change of ['缺 receipt', 'receipt 版本', '归档路径越界', 'consumer 路径越界', '归档摘要', 'SDK metadata 污染', '归档依赖']) {
    await t.test(change, () => {
      const receipt = JSON.parse(readFileSync(receiptPath));
      if (change === '缺 receipt') rmSync(receiptPath);
      if (change === 'receipt 版本') { receipt.version = '2.8.2'; f.put(receiptPath, receipt); }
      if (change === '归档路径越界') {
        receipt.packages.find((pkg) => pkg.name === '@openfsn/ofsl-crypto').path = '../outside.tgz';
        f.put(receiptPath, receipt);
      }
      if (change === 'consumer 路径越界') {
        const consumer = JSON.parse(readFileSync(consumerPath));
        consumer.packages.find((pkg) => pkg.name === '@openfsn/ofsl-crypto').artifact.path = '../../../../outside.tgz';
        const bytes = jsonBytes(consumer);
        f.put(consumerPath, bytes);
        const file = receipt.files.find((entry) => entry.path === 'sdk/modules/crypto/consumer/consumer-manifest.json');
        Object.assign(file, { bytes: bytes.length, sha256: sha256(bytes) });
        f.put(receiptPath, receipt);
      }
      if (change === '归档摘要') f.put(archivePath, '被篡改的归档');
      if (change === 'SDK metadata 污染') {
        const metadata = JSON.parse(readFileSync(sdkMetadataPath));
        metadata.dependencies['@openfsn/ofsl-runtime'] = '2.8.2';
        const bytes = jsonBytes(metadata);
        f.put(sdkMetadataPath, bytes);
        const file = receipt.files.find((entry) => entry.path === 'sdk/modules/crypto/modules/crypto_primitives/ts/package.json');
        Object.assign(file, { bytes: bytes.length, sha256: sha256(bytes) });
        f.put(receiptPath, receipt);
      }
      if (change === '归档依赖') {
        const metadataPath = resolve(f.owner, 'package-staging/ofsl-crypto/package/package.json');
        const metadata = JSON.parse(readFileSync(metadataPath));
        metadata.dependencies['@openfsn/ofsl-runtime'] = '2.8.2';
        f.put(metadataPath, metadata);
        f.repack('@openfsn/ofsl-crypto');
        const bytes = readFileSync(resolve(f.archiveRoot, 'openfsn-ofsl-crypto-2.8.1.tgz'));
        f.put(archivePath, bytes);
        const row = receipt.packages.find((pkg) => pkg.name === '@openfsn/ofsl-crypto');
        row.sha256 = sha256(bytes);
        const file = receipt.files.find((entry) => entry.path === row.path);
        Object.assign(file, { bytes: bytes.length, sha256: row.sha256 });
        const consumer = JSON.parse(readFileSync(consumerPath));
        consumer.packages.find((pkg) => pkg.name === row.name).artifact.sha256 = row.sha256;
        const consumerBytes = jsonBytes(consumer);
        f.put(consumerPath, consumerBytes);
        const consumerFile = receipt.files.find((entry) => entry.path === 'sdk/modules/crypto/consumer/consumer-manifest.json');
        Object.assign(consumerFile, { bytes: consumerBytes.length, sha256: sha256(consumerBytes) });
        f.put(receiptPath, receipt);
      }
      try { assert.throws(() => locateFormalArtifacts(options), /receipt|版本|路径|摘要|依赖/iu); }
      finally { for (const [path, bytes] of snapshots) f.put(path, bytes); }
    });
  }
});

test('固定同 suite 交付按原 receipt 使用其独立 support 版本', async (t) => {
  const f = fixture(t, 'crypto', { suite: '2.8.2', support: '2.8.0' });
  const delivered = await deliverBuiltVersion(f.args, f.options);
  const result = locateFormalArtifacts({ module: 'crypto', packageName: '@openfsn/ofsl-crypto', releaseVersion: '2.8.2',
    artifactDir: resolve(delivered.destination, 'packages') });
  assert.equal(result.moduleIdentity.version, '2.8.2');
  assert.equal(result.runtimeIdentity.version, '2.8.0');
});

test('Network 固定交付跨 profile 解析已声明依赖并传入原 server Gateway 入口', async (t) => {
  const f = fixture(t, 'network', { suite: '2.8.1', support: '2.8.1' });
  // 历史 Network composition 的 consumer 清单不含 package metadataPath。
  rmSync(resolve(f.sdk, 'modules/network_capability/ts/package.json'));
  f.refreshManifest();
  const configPath = resolve(f.owner, 'openfsn.package.json');
  const config = JSON.parse(readFileSync(configPath));
  config.extensions['openfsn.ofsl'].options.profiles.push('network_server');
  f.put(configPath, config);
  const registryPath = resolve(f.owner, 'ofsl/registry/modules.json');
  const registry = JSON.parse(readFileSync(registryPath));
  const original = JSON.parse(readFileSync(resolve(root, 'ofsl/registry/modules.json')));
  registry.modules.network_server = original.modules.network_server;
  registry.sdkCompositions.network_server = original.sdkCompositions.network_server;
  registry.activeProfiles.push('network_server');
  registry.familyValueBindings = original.familyValueBindings.filter((binding) =>
    Object.hasOwn(registry.modules, binding.consumerUnit) && Object.hasOwn(registry.modules, binding.ownerUnit));
  f.put(registryPath, registry);
  const name = '@openfsn/ofsl-network-server';
  const metadata = { name, version: '2.8.1', type: 'module', exports: { '.': './entry.js', './api': './docs/api/base.api.json' },
    dependencies: { '@openfsn/ofsl-runtime': '2.8.1', '@openfsn/ofsl-network': '2.8.1' } };
  const packageRoot = resolve(f.owner, 'package-staging/ofsl-network-server/package');
  f.put(resolve(packageRoot, 'package.json'), metadata);
  f.put(resolve(packageRoot, 'entry.js'), 'export const value = 42;\n');
  f.put(resolve(packageRoot, 'docs/api/base.api.json'), { schemaVersion: 1, package: { name, version: '2.8.1' },
    bindings: [{ id: 'js', language: 'javascript', format: 'module', entry: 'entry.js' }], symbols: [], includes: [] });
  f.repack(name);
  const sdk = resolve(f.runRoot, 'sdk/modules/network_server');
  f.put(resolve(sdk, 'modules/network_server/ts/package.json'), metadata);
  f.put(resolve(sdk, 'modules/network_server/ts/entry.js'), 'export const value = 42;\n');
  f.put(resolve(sdk, 'compositions/network_server/cpp/composition.json'),
    { sharedNetworkRuntime: { library: 'ofsl_network_native_runtime_v1.dll', sha256: 'a'.repeat(64) } });
  const assets = writeDeliveryAssets(f.put, sdk, 'network_server');
  f.put(resolve(sdk, 'consumer/consumer-manifest.json'), { schemaVersion: 'ofsl-consumer-manifest@1',
    assetRoot: '..', modules: [{ id: 'network_server' }],
    packages: [name, '@openfsn/ofsl-runtime', '@openfsn/ofsl-consumer-kit'].map((packageName) => ({
      name: packageName, version: '2.8.1', artifact: { exists: true, path: relative(f.owner,
        resolve(f.archiveRoot, `${packageName.slice(1).replace('/', '-')}-2.8.1.tgz`)).replaceAll('\\', '/') } })),
    routes: [], nativeAssets: assets, source: { sdkManifest: relative(f.owner, resolve(sdk, 'manifest.json')).replaceAll('\\', '/') }, assets });
  f.put(resolve(sdk, 'consumer/native-assets.json'), { schemaVersion: 'ofsl-native-assets@1', sourceConsumerManifest: 'consumer-manifest.json', assets });
  f.put(resolve(sdk, 'manifest.json'), { releaseVersion: '2.8.1', modules: ['network_server'],
    selection: { profile: 'network_server', modules: ['network_server'] },
    files: regularFiles(sdk).filter((path) => path !== 'manifest.json').map((path) => {
      const bytes = readFileSync(resolve(sdk, path));
      return { path, bytes: bytes.length, sha256: sha256(bytes) };
    }) });
  const delivered = await deliverBuiltVersion(f.args, f.options);
  const artifactDir = resolve(delivered.destination, 'packages');
  const names = [name, '@openfsn/ofsl-network', '@openfsn/ofsl-runtime'];
  const selected = resolveNetworkPackageArtifacts('2.8.1', names, { artifactDir, module: 'network_server' });
  assert.deepEqual(selected.map(({ identity }) => [identity.name, identity.version]), names.map((item) => [item, '2.8.1']));
  const native = readMaterializedSdkManifest('2.8.1', ['network_server'], { fixedProfile: selected.sdkProfile });
  assert.equal(native.compositions.network_server.path, resolve(delivered.destination, 'sdk/modules/network_server/compositions/network_server/cpp'));
  assert.deepEqual(resolveGatewayOfslArtifacts('2.8.1', undefined, artifactDir).map(({ artifact }) => artifact), selected.map(({ artifact }) => artifact));
  let entered = false;
  const output = await runServerGatewayConsumers(['--ts-only', '--release-version', '2.8.1', '--artifact-dir', artifactDir], {
    fixturePreflight: () => { entered = true; return { status: 'blocked', reason: '夹具到达预检边界' }; },
  });
  const lane = output.server.results[0];
  try {
    assert.equal(entered, true, JSON.stringify(output));
    assert.equal(output.status, 'blocked');
    assert.match(lane.reason, /夹具到达预检边界/u);
  } finally { rmSync(lane.runRoot, { recursive: true, force: true }); }
  const nativeManifest = selected.sdkProfile.path;
  const originalManifest = readFileSync(nativeManifest);
  f.put(nativeManifest, Buffer.concat([originalManifest, Buffer.from(' ')]));
  try {
    assert.throws(() => readMaterializedSdkManifest('2.8.1', ['network_server'], { fixedProfile: selected.sdkProfile }), /manifest 摘要漂移/u);
  } finally { f.put(nativeManifest, originalManifest); }
  const composition = resolve(native.compositions.network_server.path, 'composition.json');
  f.put(composition, '{}');
  assert.throws(() => readMaterializedSdkManifest('2.8.1', ['network_server'], { fixedProfile: selected.sdkProfile }), /摘要漂移/u);
});

for (const change of ['consumer', '归档']) {
  test(`独立 support ${change}版本篡改必须拒绝且不创建 release`, async (t) => {
    const f = fixture(t, 'network', { suite: '2.8.2', support: '2.8.1' });
    if (change === 'consumer') {
      const path = resolve(f.sdk, 'consumer/consumer-manifest.json');
      const consumer = JSON.parse(readFileSync(path));
      consumer.packages.find((pkg) => pkg.name === '@openfsn/ofsl-runtime').version = '2.8.2';
      f.put(path, consumer);
      f.refreshManifest();
    } else {
      const path = resolve(f.owner, 'package-staging/ofsl-runtime/package/package.json');
      f.put(path, { ...JSON.parse(readFileSync(path)), version: '2.8.2' });
      f.repack('@openfsn/ofsl-runtime');
    }
    await assert.rejects(deliverBuiltVersion(f.args, f.options), /consumer 包版本|归档版本不一致/u);
    assert.equal(existsSync(f.releasesRoot), false);
  });
}

test('OFSTD fresh checker 真实子命令接受独立版本并拒绝 consumer 版本及归档路径篡改', (t) => {
  const f = fixture(t, 'ofstd', { suite: '2.8.2', support: '2.8.1', separateOutput: false });
  const manifestPath = resolve(f.sdk, 'consumer/consumer-manifest.json');
  const manifest = JSON.parse(readFileSync(manifestPath));
  const registryPath = resolve(f.owner, 'ofsl/registry/modules.json');
  const registry = JSON.parse(readFileSync(registryPath));
  const assets = [['core_c_api', 'c'], ['cpp_sdk', 'cpp'], ['ts', 'wasm']].map(([target, directory]) => {
    const path = `modules/foundation/${directory}/asset`;
    const bytes = Buffer.from(`fixture ${directory}\n`);
    f.put(resolve(f.sdk, path), bytes);
    return { target, path, bytes: bytes.length, sha256: sha256(bytes) };
  });
  Object.assign(manifest, { schemaVersion: 'ofsl-consumer-manifest@1', assetRoot: '..',
    targets: [{ id: 'ts' }, { id: 'cpp_sdk' }],
    modules: registry.sdkCompositions.ofstd.contractUnits.map((id) => ({ id })),
    routes: ['c', 'cpp', 'wasm'].map((target) => ({ target, status: 'available' })), nativeAssets: assets });
  for (const pkg of manifest.packages) pkg.artifact = { exists: true,
    path: relative(f.owner, resolve(f.archiveRoot, `${pkg.name.slice(1).replace('/', '-')}-${pkg.version}.tgz`)).replaceAll('\\', '/') };
  f.put(resolve(f.sdk, 'consumer/native-assets.json'), { schemaVersion: 'ofsl-native-assets@1', assets });
  const run = (sdk = f.sdk, archives = f.archiveRoot, sourceRoot = f.owner, version = '2.8.2',
    environment = process.env, bindingRoot = sourceRoot) => {
    const boundRoot = resolve(root, bindingRoot ?? '.');
    const outputBaseRoot = boundRoot === f.owner ? f.outputBaseRoot : boundRoot;
    const layout = resolveOfslOutputLayout({ sourceRoot: boundRoot, outputBaseRoot, mode: 'development', outputTarget: 'windows-x64' });
    return spawnSync(process.execPath, [
      'tests/ofstd/consumer/check-fresh-offline.mjs', ...(sourceRoot === null ? [] : ['--source-root', sourceRoot]),
      ...(version === null ? [] : ['--release-version', version]), '--delivery-root', sdk,
      ...(archives === null ? [] : ['--artifact-root', archives])],
    { cwd: root, env: createOfslOutputLayoutEnvironment(layout, environment), shell: false,
      encoding: 'utf8', windowsHide: true, timeout: 30_000 });
  };
  const unboundEnvironment = { ...process.env };
  delete unboundEnvironment[OFSL_OUTPUT_LAYOUT_BINDING_ENV];
  const ciEnvironment = createOfslOutputLayoutEnvironment(
    resolveOfslOutputLayout({ sourceRoot: root, mode: 'development' }), unboundEnvironment);
  f.put(manifestPath, manifest);
  for (const result of [run(), run(f.sdk, null, f.owner, null),
    run(f.sdk, null, f.owner, null, unboundEnvironment), run(f.sdk, null, f.owner, null, ciEnvironment),
    run(relative(f.owner, f.sdk), relative(f.owner, f.archiveRoot))]) {
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /manifest pass/u);
  }
  const wrongBinding = run(f.sdk, null, f.owner, null, ciEnvironment, root);
  assert.notEqual(wrongBinding.status, 0);
  assert.match(wrongBinding.stderr, /OFSL SourceRoot 与输出布局绑定不一致/u);
  for (const result of [run(f.sdk, f.archiveRoot, root), run(f.sdk, f.archiveRoot, null), run(f.sdk, f.archiveRoot, f.owner, '2.8.3')]) {
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /套件版本必须绑定 source 包计划/u);
  }
  const wrongRegistry = structuredClone(registry);
  wrongRegistry.sdkCompositions.ofstd.contractUnits.pop();
  f.put(registryPath, wrongRegistry);
  const rejectedRegistry = run();
  assert.notEqual(rejectedRegistry.status, 0);
  assert.match(rejectedRegistry.stderr, /OFSTD registry 必须维持 14 个 active contract units/u);
  f.put(registryPath, registry);
  const fixedRoot = resolve(f.releasesRoot, '2.8.2');
  const fixedSdk = resolve(fixedRoot, 'sdk/modules/ofstd');
  const fixedArchives = resolve(fixedRoot, 'packages');
  for (const pkg of manifest.packages) {
    const archive = pkg.artifact.path.split('/').at(-1);
    f.put(resolve(fixedArchives, archive), readFileSync(resolve(f.archiveRoot, archive)));
    pkg.artifact.path = `../../../packages/${archive}`;
  }
  for (const asset of assets) f.put(resolve(fixedSdk, asset.path), readFileSync(resolve(f.sdk, asset.path)));
  f.put(resolve(fixedSdk, 'consumer/consumer-manifest.json'), manifest);
  f.put(resolve(fixedSdk, 'consumer/native-assets.json'), { schemaVersion: 'ofsl-native-assets@1', assets });
  const relocated = run(fixedSdk, fixedArchives);
  assert.equal(relocated.status, 0, relocated.stderr);
  for (const pkg of manifest.packages) pkg.artifact.path = relative(f.owner, resolve(f.archiveRoot, pkg.artifact.path.split('/').at(-1))).replaceAll('\\', '/');
  const runtime = manifest.packages.find((pkg) => pkg.name === '@openfsn/ofsl-runtime');
  runtime.version = '2.8.2';
  f.put(manifestPath, manifest);
  const rejectedVersion = run();
  assert.notEqual(rejectedVersion.status, 0);
  assert.match(rejectedVersion.stderr, /@openfsn\/ofsl-runtime 版本必须绑定包计划/u);
  runtime.version = '2.8.1';
  runtime.artifact.path = relative(f.owner, resolve(f.archiveRoot, 'openfsn-ofstd-2.8.2.tgz')).replaceAll('\\', '/');
  f.put(manifestPath, manifest);
  const rejectedPath = run();
  assert.notEqual(rejectedPath.status, 0);
  assert.match(rejectedPath.stderr, /制品路径/u);
  const otherArchive = resolve(f.owner, 'other/openfsn-ofsl-runtime-2.8.1.tgz');
  f.put(otherArchive, readFileSync(resolve(f.archiveRoot, 'openfsn-ofsl-runtime-2.8.1.tgz')));
  runtime.artifact.path = relative(f.owner, otherArchive).replaceAll('\\', '/');
  f.put(manifestPath, manifest);
  const rejectedRoot = run();
  assert.notEqual(rejectedRoot.status, 0);
  assert.match(rejectedRoot.stderr, /不属于本次制品根/u);

  const config = JSON.parse(readFileSync(resolve(f.owner, 'openfsn.package.json')));
  config.extensions['openfsn.ofsl'].options.native = {
    libraryGroups: [{ id: 'merged', packages: ['unit:foundation', 'unit:numeric'] }],
  };
  const marker = resolve(f.owner, 'native-source-ran.txt');
  f.put(resolve(f.owner, 'cmake/ofsl-native-plan.cmake'), `file(WRITE "${marker.replaceAll('\\', '/')}" "executed")\n`);
  f.put(resolve(f.owner, 'openfsn.package.json'), config);
  const rejectedFacts = run();
  assert.notEqual(rejectedFacts.status, 0);
  assert.match(rejectedFacts.stderr, /OFSL_NATIVE_FACTS_INCOMPLETE/u);
  assert.equal(existsSync(marker), false);
});

for (const change of ['缺profile', '缺包', '错版本', '归档错版本', 'API无效', 'SDK漂移', '新增SDK文件', 'raw漂移', 'CI不完整', '旧CI复用']) {
  test(`构建分发预检拒绝${change}，正式目录无写入`, async (t) => {
    const f = fixture(t);
    if (change === '缺profile') rmSync(f.sdk, { recursive: true });
    if (change === '缺包') rmSync(resolve(f.archiveRoot, 'openfsn-ofsl-crypto-2.8.0.tgz'));
    if (change === '归档错版本') {
      const path = resolve(f.owner, 'package-staging/ofsl-crypto/package/package.json');
      f.put(path, { ...JSON.parse(readFileSync(path)), version: '2.0.0' });
      f.repack('@openfsn/ofsl-crypto');
    }
    if (change === 'API无效') {
      f.put(resolve(f.owner, 'package-staging/ofsl-crypto/package/docs/api/base.api.json'), { schemaVersion: 999 });
      f.repack('@openfsn/ofsl-crypto');
    }
    if (change === '错版本') {
      const consumerPath = resolve(f.sdk, 'consumer/consumer-manifest.json');
      const consumer = JSON.parse(readFileSync(consumerPath));
      consumer.packages[0].version = '2.0.0';
      f.put(consumerPath, consumer);
      f.refreshManifest();
    }
    if (change === 'SDK漂移') f.put(resolve(f.sdk, 'modules/crypto_primitives/ts/entry.js'), '漂移');
    if (change === '新增SDK文件') f.put(resolve(f.sdk, 'unexpected.js'), '新增');
    if (change === 'raw漂移') f.put(resolve(dirname(f.executionPath), 'fixture.stdout.raw'), '漂移');
    if (change === 'CI不完整') f.options.verifyCi = () => ({ executionComplete: false });
    if (change === '旧CI复用') f.options.verifyCi = () => ({ executionComplete: true,
      requiredStages: ['old'], executedStages: [], verifiedReusedStages: ['old'] });
    const expectedError = { 缺profile: /profile 集合/u, 缺包: /消费包精确集合/u, 错版本: /consumer 包版本/u,
      归档错版本: /归档版本不一致/u, API无效: /API catalog 无效/u,
      SDK漂移: /SDK 文件大小漂移/u, 新增SDK文件: /SDK 文件集合漂移/u, raw漂移: /CI raw 大小漂移/u,
      CI不完整: /full CI 未完整执行/u, 旧CI复用: /不能复用旧 CI/u }[change];
    await assert.rejects(deliverBuiltVersion(f.args, f.options), expectedError);
    assert.equal(existsSync(f.releasesRoot), false);
  });
}

test('构建分发拒绝链接输入及混合参数，原生产 verifier 不接受夹具 execution', async (t) => {
  const f = fixture(t);
  const linked = resolve(f.owner, 'linked');
  symlinkSync(f.runRoot, linked, process.platform === 'win32' ? 'junction' : 'dir');
  assert.throws(() => inspectBuiltVersion(['--from-build', linked, '--ci-execution', f.executionPath], f.options), /symlink\/Junction/u);
  await assert.rejects(deliverBuiltVersion([...f.args, '--from-candidate', 'old'], f.options), /禁止混用/u);
  f.put(resolve(f.owner, 'package.json'), { scripts: {} });
  assert.throws(() => inspectBuiltVersion(f.args, { rootDir: f.owner, environment: f.options.environment, validateProfile() {} }),
    /CI 当前 Source\/Output\/candidate 绑定不一致/u);
  assert.equal(existsSync(f.releasesRoot), false);
});
