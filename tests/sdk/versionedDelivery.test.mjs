import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { main, packOne } from '../../scripts/sdk/pack.mjs';
import { createFormalGateReceipt } from '../../scripts/release/lib/formal-gate-receipt.mjs';
import { sha256OfCanonicalJson } from '../../scripts/release/lib/release-utils.mjs';
import { deliverFrozenCandidate, derivePackageMetadata, resolveSdkDeliveryTarget } from '../../scripts/sdk/versioned-delivery.mjs';
import { inspectFrozenCandidate, jsonBytes, regularFiles, sha256 } from '../../scripts/sdk/versioned-delivery-candidate.mjs';
import { resolveNativeArtifactTarget } from '../../scripts/native/native-artifact-specs.mjs';
import { historicalSourceConfig } from './support/versionedBuildDeliveryFixture.mjs';

const root = resolve(import.meta.dirname, '../..');
const taskRoot = resolve(root, 'temp/versioned-delivery-tests');
const digest = (value, key) => ({ ...value, [key]: sha256OfCanonicalJson(value) });

test('真实双轨资产按 registry 映射目标并拒绝路径或交付目标错配', () => {
  const webBytes = Buffer.from('web fixture');
  const nativeBytes = Buffer.from('native fixture');
  const web = { kind: 'wasm_module', platform: 'wasm32', arch: 'wasm32', path: 'modules/crypto/wasm/crypto.wasm',
    bytes: webBytes.length, sha256: sha256(webBytes) };
  for (const [platform, arch, directory, expectedTarget] of [
    ['windows', 'x64', 'windows-x64', 'windows-x64'],
    ['linux', 'arm64', 'linux-aarch64', 'linux-arm64'],
    ['darwin', 'arm64', 'macos-aarch64', 'macos-arm64'],
  ]) {
    const extension = platform === 'windows' ? '.dll' : platform === 'darwin' ? '.dylib' : '.so';
    const asset = { kind: 'native_dynamic_library', platform, arch, path: `modules/crypto/c/bin/${directory}/lib${extension}`,
      bytes: nativeBytes.length, sha256: sha256(nativeBytes) };
    const bytes = new Map([['crypto/consumer/consumer-manifest.json', JSON.stringify({ nativeAssets: [web, asset] })],
      [`crypto/${web.path}`, webBytes], [`crypto/${asset.path}`, nativeBytes]]);
    assert.equal(resolveSdkDeliveryTarget({ profiles: ['crypto'], sdkBytes: bytes, expectedTarget }), expectedTarget);
    assert.throws(() => resolveSdkDeliveryTarget({ profiles: ['crypto'], sdkBytes: bytes, expectedTarget: 'web-wasm32' }), /目标/u);
    asset.path = 'modules/crypto/c/bin/not-the-target/lib';
    const mismatch = new Map([['crypto/consumer/consumer-manifest.json', JSON.stringify({ nativeAssets: [web, asset] })],
      [`crypto/${web.path}`, webBytes], [`crypto/${asset.path}`, nativeBytes]]);
    assert.throws(() => resolveSdkDeliveryTarget({ profiles: ['crypto'], sdkBytes: mismatch }), /路径.*目标/u);
    bytes.set(`crypto/${web.path}`, Buffer.from('tampered'));
    assert.throws(() => resolveSdkDeliveryTarget({ profiles: ['crypto'], sdkBytes: bytes }), /资产.*字节/u);
  }
});

test('Linux 无扩展名 demo 仅按正式 Native 资产路径纳入', () => {
  const content = Buffer.from('fixture');
  const web = { kind: 'wasm_module', platform: 'wasm32', arch: 'wasm32', path: 'modules/crypto/wasm/crypto.wasm',
    bytes: content.length, sha256: sha256(content) };
  const demo = { kind: 'file', platform: 'linux', arch: 'x64', path: 'modules/crypto/c/bin/linux-x64/ofsl_crypto_demo',
    bytes: content.length, sha256: sha256(content) };
  const bytes = new Map([['crypto/consumer/consumer-manifest.json', JSON.stringify({ nativeAssets: [web, demo] })],
    [`crypto/${web.path}`, content], [`crypto/${demo.path}`, content]]);
  assert.equal(resolveSdkDeliveryTarget({ profiles: ['crypto'], sdkBytes: bytes }), 'linux-x64');
});

test('生产 pack 拒绝向历史固定 artifact-root 写入', (t) => {
  const sandbox = mkdtempSync(resolve(root, 'temp', 'pack-historical-guard-'));
  t.after(() => rmSync(sandbox, { recursive: true, force: true }));
  writeFileSync(resolve(sandbox, 'README.md'), '本目录验证旧交付根不可写。\n');
  const artifacts = resolve(sandbox, 'dist/releases/2.8.3/packages');
  mkdirSync(artifacts, { recursive: true });
  writeFileSync(resolve(artifacts, 'keep.tgz'), '原始内容');
  const environment = { ...process.env };
  delete environment.OPENFSN_OFSL_OUTPUT_LAYOUT;
  const result = spawnSync(process.execPath, ['scripts/sdk/pack.mjs', '--module', 'crypto', '--output-root', sandbox,
    '--mode', 'development', '--output-target', resolveNativeArtifactTarget().outputTarget, '--artifact-root', artifacts,
    '--reuse-validated-build'], { cwd: root, env: environment, encoding: 'utf8', shell: false, windowsHide: true });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /组件归档根由产品配置和目标槽决定，不能单独覆盖 artifact 根/u);
  assert.equal(readFileSync(resolve(artifacts, 'keep.tgz'), 'utf8'), '原始内容');
  assert.deepEqual(readdirSync(artifacts), ['keep.tgz']);
});

function fixture(t, metadataOverrides = {}, { separateSource = false } = {}) {
  mkdirSync(taskRoot, { recursive: true });
  if (!existsSync(resolve(taskRoot, 'README.md'))) writeFileSync(resolve(taskRoot, 'README.md'), '# 版本分发测试\n只清理本测试创建的独占子目录。\n', { flag: 'wx' });
  const owner = mkdtempSync(resolve(taskRoot, 'case-'));
  t.after(() => rmSync(owner, { recursive: true }));
  const sourceConfig = JSON.parse(readFileSync(resolve(root, 'openfsn.package.json')));
  const ownerConfig = separateSource ? sourceConfig : historicalSourceConfig(sourceConfig);
  writeFileSync(resolve(owner, 'openfsn.package.json'), jsonBytes({ ...ownerConfig, version: '2.0.0' }));
  const sourceOwner = separateSource ? resolve(owner, 'source') : owner;
  const outputRoot = separateSource ? resolve(sourceOwner, 'candidate-output') : owner;
  if (separateSource) {
    mkdirSync(sourceOwner, { recursive: true });
    writeFileSync(resolve(sourceOwner, 'openfsn.package.json'), jsonBytes({
      ...historicalSourceConfig(sourceConfig, { output: 'custom/output' }), version: '2.0.0',
    }));
  }
  const candidateRoot = resolve(outputRoot, separateSource
    ? 'custom/output/windows-x64/candidates/2.0.0/frozen-test' : 'dist/candidates/2.0.0/frozen-test');
  const reportRoot = resolve(outputRoot, 'reports/migrations/v2');
  const sdk = resolve(candidateRoot, 'sdk/modules/ofstd');
  const archive = resolve(candidateRoot, '_artifacts/openfsn-ofsl-crypto-2.0.0.tgz');
  const packageRoot = resolve(owner, 'package-staging/package');
  const put = (path, value) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, typeof value === 'object' && !Buffer.isBuffer(value) ? jsonBytes(value) : value); };
  const metadata = { name: '@openfsn/ofsl-crypto', version: '2.0.0', type: 'module', files: ['entry.js', 'core.wasm'], openfsn: { kind: 'lib', owner: 'ofsl', v2Status: 'contract-candidate-pending-core' }, ...metadataOverrides };
  put(resolve(packageRoot, 'package.json'), metadata);
  put(resolve(packageRoot, 'entry.js'), 'export const value = 42;\n');
  put(resolve(packageRoot, 'core.wasm'), Buffer.from([0, 97, 115, 109, 13, 10, 255]));
  mkdirSync(dirname(archive), { recursive: true });
  assert.equal(spawnSync('tar', ['-czf', archive, '-C', dirname(packageRoot), 'package/package.json', 'package/entry.js', 'package/core.wasm'], { shell: false, timeout: 30_000, maxBuffer: 8 * 1024 * 1024, windowsHide: true }).status, 0);
  put(resolve(sdk, 'modules/crypto/ts/package.json'), metadata);
  put(resolve(sdk, 'modules/crypto/ts/entry.js'), 'export const value = 42;\n');
  put(resolve(sdk, 'modules/crypto/wasm/core.wasm'), Buffer.from([0, 97, 115, 109, 13, 10, 255]));
  put(resolve(sdk, 'modules/crypto/bin/windows-x64/ofsl_crypto.dll'), Buffer.from('native fixture'));
  put(resolve(sdk, 'modules/crypto/c/include/core.h'), Buffer.from('// 原字节\r\n', 'utf8'));
  const asset = (path) => { const bytes = readFileSync(resolve(sdk, path)); return { path, bytes: bytes.length, sha256: sha256(bytes) }; };
  const wasmAsset = { ...asset('modules/crypto/wasm/core.wasm'), kind: 'wasm_module', platform: 'wasm32', arch: 'wasm32' };
  const nativeAsset = { ...asset('modules/crypto/bin/windows-x64/ofsl_crypto.dll'), kind: 'native_dynamic_library', platform: 'windows', arch: 'x64' };
  put(resolve(sdk, 'consumer/consumer-manifest.json'), { assetRoot: '..', source: { sdkManifest: 'temp/old/sdk/manifest.json' }, packages: [{ name: metadata.name, version: '2.0.0', directory: 'temp/old/generated', metadataPath: 'temp/old/generated/package.json', artifact: { path: 'temp/old/package.tgz' } }], routes: [{ target: 'ts', packageName: metadata.name, artifact: { path: 'temp/old/package.tgz' } }], assets: [wasmAsset, asset('modules/crypto/ts/package.json')], nativeAssets: [nativeAsset, wasmAsset], consumerHints: { ofsc: { manifestPath: 'temp/old/consumer.json' }, ofsui: { nativeAssetsPath: 'temp/old/native-assets.json' } } });
  put(resolve(sdk, 'consumer/native-assets.json'), { sourceConsumerManifest: 'temp/old/consumer.json', assets: [nativeAsset, wasmAsset] });
  const sdkFiles = regularFiles(sdk);
  put(resolve(sdk, 'manifest.json'), { releaseVersion: '2.0.0', artifactsDir: '../../../_artifacts', files: sdkFiles.map((path) => { const bytes = readFileSync(resolve(sdk, path)); return { path, bytes: bytes.length, sha256: sha256(bytes) }; }) });
  const artifacts = Object.fromEntries(regularFiles(sdk).map((path) => [`dist/sdk/modules/ofstd/${path}`, sha256(readFileSync(resolve(sdk, path)))]));
  artifacts['dist/_artifacts/openfsn-ofsl-crypto-2.0.0.tgz'] = sha256(readFileSync(archive));
  const identity = { candidateId: 'frozen-test', migrationRunId: '1'.repeat(64), sourceCommit: '2'.repeat(40), sourceTreeDigest: '3'.repeat(64), cutoverDigest: '4'.repeat(64) };
  const coverage = { ...identity };
  const final = digest({ receiptName: 'FINAL_GREEN', status: 'final-green', releaseVersion: '2.0.0', ...identity, coverage,
    candidateManifest: { path: 'reports/migrations/v2/candidate-manifest.json', manifestRevision: 5, manifestDigest: '5'.repeat(64) },
    coverageDigest: sha256OfCanonicalJson(coverage), artifacts: { digestMap: artifacts, aggregateDigest: sha256OfCanonicalJson(artifacts), count: Object.keys(artifacts).length } }, 'receiptDigest');
  const manifest = digest({ version: '2.0.0', releaseVersion: '2.0.0', status: 'final-green', ...identity, manifestRevision: 6,
    previousManifestDigest: '5'.repeat(64), requiredProfiles: [{ profile: 'ofstd' }], dirtyState: { boundToCommit: true, sourceCommit: identity.sourceCommit },
    receipts: { finalReceipt: { path: 'reports/migrations/v2/final-receipt.json', receiptDigest: final.receiptDigest, coverageDigest: final.coverageDigest } }, receiptCoverageDigestMap: { final: final.coverageDigest } }, 'manifestDigest');
  put(resolve(reportRoot, 'candidate-manifest.json'), manifest);
  put(resolve(reportRoot, 'final-receipt.json'), final);
  const ref = (name, value, key) => { const bytes = jsonBytes(value); return { path: `reports/migrations/v2/${name}`, sha256: sha256(bytes), sizeBytes: bytes.length, [key]: value[key] }; };
  const raw = createFormalGateReceipt({ gateName: 'candidate-final-raw-readback', commit: identity.sourceCommit, command: { argv: ['node', 'frozen-final-reader.mjs'] }, exitCode: 0,
    sourceBinding: { commit: identity.sourceCommit, releaseVersion: '2.0.0', ...identity, sourceRoot: sourceOwner,
      outputRoot: relative(sourceOwner, outputRoot).replaceAll('\\', '/') || '.',
      deliveryRoot: relative(sourceOwner, resolve(candidateRoot, 'sdk/modules/ofstd')).replaceAll('\\', '/'),
      finalManifest: { ...ref('candidate-manifest.json', manifest, 'manifestDigest'), manifestRevision: 6 }, finalReceipt: ref('final-receipt.json', final, 'receiptDigest') } });
  put(resolve(reportRoot, 'final-raw-receipt.json'), raw);
  return { owner, sourceOwner, outputRoot, candidateRoot, reportRoot, sdk, archive, packageRoot, put };
}

test('显式冻结候选交付入口在缺失候选时预检拒绝，不进入生成或清理', async () => {
  const missing = resolve('temp/versioned-delivery-not-present/dist/candidates/2.0.0/missing');
  await assert.rejects(main(['--from-candidate', missing]), /冻结候选.*不存在/u);
  assert.equal(existsSync(resolve('temp/versioned-delivery-not-present')), false);
});

test('自定义 candidates 输出根不将 Web 短槽识别为历史候选', async () => {
  const output = resolve('temp/versioned-delivery-not-present');
  const component = resolve(output, 'candidates/web/rc-2.8.3-0123456789abcdef');
  await assert.rejects(main(['--from-candidate', component]), { code: 'ENOENT' });
  const historical = resolve(output, 'dist/candidates/2.0.0/rc-preserved-id');
  await assert.rejects(main(['--from-candidate', historical]), /冻结候选.*不存在/u);
  assert.equal(existsSync(output), false);
});

test('冻结候选按原 Source 的多段输出配置读取，不依赖调用方当前配置', (t) => {
  const f = fixture(t, {}, { separateSource: true });
  const raw = readFileSync(resolve(f.reportRoot, 'final-raw-receipt.json'));
  const result = inspectFrozenCandidate(f.candidateRoot, { rootDir: f.owner });
  assert.equal(result.sourceRoot, f.sourceOwner);
  assert.equal(result.outputRoot, f.outputRoot);
  assert.equal(result.layout.paths.outputTarget, 'windows-x64');
  assert.equal(result.candidateRoot, f.candidateRoot);
  assert.deepEqual(readFileSync(resolve(f.reportRoot, 'final-raw-receipt.json')), raw);
});

test('冻结候选拒绝原 Source 输出配置漂移及多个匹配 raw 证据', (t) => {
  const changed = fixture(t, {}, { separateSource: true });
  const configPath = resolve(changed.sourceOwner, 'openfsn.package.json');
  const config = JSON.parse(readFileSync(configPath));
  config.directories.output = 'other/output';
  changed.put(configPath, config);
  assert.throws(() => inspectFrozenCandidate(changed.candidateRoot, { rootDir: changed.owner }), /产物根.*配置/u);

  const duplicate = fixture(t, {}, { separateSource: true });
  const rawPath = resolve(duplicate.reportRoot, 'final-raw-receipt.json');
  const originalBytes = readFileSync(rawPath);
  const original = JSON.parse(originalBytes);
  const binding = { ...original.sourceBinding, sourceRoot: duplicate.owner, outputRoot: '.',
    deliveryRoot: relative(duplicate.owner, resolve(duplicate.candidateRoot, 'sdk/modules/ofstd')).replaceAll('\\', '/') };
  duplicate.put(resolve(duplicate.owner, 'reports/migrations/v2/final-raw-receipt.json'), createFormalGateReceipt({
    gateName: 'candidate-final-raw-readback', commit: original.commit, command: original.command, exitCode: 0, sourceBinding: binding,
  }));
  assert.throws(() => inspectFrozenCandidate(duplicate.candidateRoot, { rootDir: duplicate.owner }), /唯一匹配/u);
  assert.deepEqual(readFileSync(rawPath), originalBytes);
});

test('冻结候选派生可迁移版本目录，原件、WASM和头文件字节保持不变', async (t) => {
  const f = fixture(t);
  const original = new Map(regularFiles(f.candidateRoot).map((path) => [path, sha256(readFileSync(resolve(f.candidateRoot, path)))]));
  const { destination, receipt } = await deliverFrozenCandidate(['--from-candidate', f.candidateRoot], { rootDir: f.owner, packOne });
  assert.equal(destination, resolve(f.owner, 'dist/windows-x64/releases/2.0.0'));
  assert.equal(receipt.outputTarget, 'windows-x64');
  assert.deepEqual(receipt.packages.map((row) => row.name), ['@openfsn/ofsl-crypto']);
  assert.equal(receipt.status, 'local-versioned-delivery');
  assert.equal(existsSync(resolve(destination, '.delivery-in-progress')), false);
  for (const [path, hash] of original) assert.equal(sha256(readFileSync(resolve(f.candidateRoot, path))), hash);
  for (const path of ['modules/crypto/c/include/core.h', 'modules/crypto/wasm/core.wasm']) assert.deepEqual(readFileSync(resolve(destination, 'sdk/modules/ofstd', path)), readFileSync(resolve(f.sdk, path)));
  const metadata = JSON.parse(readFileSync(resolve(destination, 'sdk/modules/ofstd/modules/crypto/ts/package.json')));
  assert.equal(metadata.openfsn.v2Status, undefined);
  assert.equal(metadata.openfsn.sdkLayout, 'owner-parts');
  const sdkRoot = resolve(destination, 'sdk/modules/ofstd');
  const consumerRoot = resolve(sdkRoot, 'consumer');
  const consumer = JSON.parse(readFileSync(resolve(consumerRoot, 'consumer-manifest.json')));
  const nativeAssets = JSON.parse(readFileSync(resolve(consumerRoot, 'native-assets.json')));
  assert.deepEqual(JSON.parse(readFileSync(resolve(f.sdk, 'consumer/consumer-manifest.json'))).consumerHints, { ofsc: { manifestPath: 'temp/old/consumer.json' }, ofsui: { nativeAssetsPath: 'temp/old/native-assets.json' } });
  assert.equal(Object.hasOwn(consumer, 'consumerHints'), false);
  assert.equal(consumer.source.sdkManifest, 'manifest.json');
  assert.equal(existsSync(resolve(sdkRoot, consumer.source.sdkManifest)), true);
  assert.equal(consumer.packages[0].directory, 'modules/crypto/ts');
  assert.equal(consumer.packages[0].metadataPath, 'modules/crypto/ts/package.json');
  assert.deepEqual(JSON.parse(readFileSync(resolve(sdkRoot, consumer.packages[0].metadataPath))), metadata);
  assert.equal(existsSync(resolve(sdkRoot, consumer.packages[0].artifact.path)), true);
  assert.deepEqual(consumer.routes[0].artifact, consumer.packages[0].artifact);
  assert.equal(resolve(consumerRoot, nativeAssets.sourceConsumerManifest), resolve(consumerRoot, 'consumer-manifest.json'));
  assert.deepEqual(nativeAssets.assets, consumer.nativeAssets);
  for (const asset of consumer.assets) {
    const bytes = readFileSync(resolve(sdkRoot, asset.path));
    assert.equal(asset.bytes, bytes.length);
    assert.equal(asset.sha256, sha256(bytes));
  }
  const moved = resolve(f.owner, 'moved-release');
  // 整体搬迁由此测试自己的文件复制模拟，不访问原 temp 或 Source。
  for (const path of regularFiles(destination)) f.put(resolve(moved, path), readFileSync(resolve(destination, path)));
  assert.equal(existsSync(resolve(moved, 'sdk/modules/ofstd', consumer.packages[0].artifact.path)), true);
  const before = sha256(readFileSync(resolve(destination, 'delivery-receipt.json')));
  await assert.rejects(deliverFrozenCandidate(['--from-candidate', f.candidateRoot], { rootDir: f.owner, packOne }), /禁止覆盖/u);
  assert.equal(sha256(readFileSync(resolve(destination, 'delivery-receipt.json'))), before);
});

for (const name of ['candidate-manifest.json', 'final-receipt.json', 'final-raw-receipt.json']) {
  test(`拒绝篡改冻结证据：${name}，且目标无写入`, (t) => {
    const f = fixture(t);
    const path = resolve(f.reportRoot, name);
    const value = JSON.parse(readFileSync(path));
    value.status = 'NO-GO';
    f.put(path, value);
    assert.throws(() => inspectFrozenCandidate(f.candidateRoot, { rootDir: f.owner }));
    assert.equal(existsSync(resolve(f.owner, 'dist/releases')), false);
  });
}

test('拒绝未绑定的新增SDK文件、payload篡改与链接', (t) => {
  const f = fixture(t);
  const extra = resolve(f.sdk, 'unexpected.js');
  f.put(extra, 'export const injected = true;\n');
  assert.throws(() => inspectFrozenCandidate(f.candidateRoot, { rootDir: f.owner }), /未由 FINAL 覆盖/u);
  rmSync(extra);
  f.put(resolve(f.sdk, 'modules/crypto/wasm/core.wasm'), '篡改');
  assert.throws(() => inspectFrozenCandidate(f.candidateRoot, { rootDir: f.owner }), /artifact 原字节不一致/u);
  const linked = resolve(f.owner, 'linked-candidate');
  symlinkSync(f.candidateRoot, linked, process.platform === 'win32' ? 'junction' : 'dir');
  assert.throws(() => inspectFrozenCandidate(linked, { rootDir: f.owner }), /symlink\/Junction/u);
});

test('拒绝缺失消费包并在创建正式目标前停止', (t) => {
  const f = fixture(t);
  rmSync(f.archive);
  assert.throws(() => inspectFrozenCandidate(f.candidateRoot, { rootDir: f.owner }), /ENOENT/u);
  assert.equal(existsSync(resolve(f.owner, 'dist/releases')), false);
});

for (const changed of ['final', 'manifest']) {
  test(`摘要重算也不能替换原证据引用路径：${changed}`, (t) => {
    const f = fixture(t);
    const finalPath = resolve(f.reportRoot, 'final-receipt.json');
    const manifestPath = resolve(f.reportRoot, 'candidate-manifest.json');
    const final = JSON.parse(readFileSync(finalPath));
    const manifest = JSON.parse(readFileSync(manifestPath));
    if (changed === 'final') final.candidateManifest.path = 'reports/other.json';
    else manifest.receipts.finalReceipt.path = 'reports/other.json';
    delete final.receiptDigest;
    final.receiptDigest = sha256OfCanonicalJson(final);
    manifest.receipts.finalReceipt.receiptDigest = final.receiptDigest;
    delete manifest.manifestDigest;
    manifest.manifestDigest = sha256OfCanonicalJson(manifest);
    f.put(finalPath, final);
    f.put(manifestPath, manifest);
    const original = JSON.parse(readFileSync(resolve(f.reportRoot, 'final-raw-receipt.json')));
    const binding = original.sourceBinding;
    for (const [key, value, digestKey] of [['finalManifest', manifest, 'manifestDigest'], ['finalReceipt', final, 'receiptDigest']]) {
      binding[key] = { ...binding[key], sha256: sha256(jsonBytes(value)), sizeBytes: jsonBytes(value).length, [digestKey]: value[digestKey] };
    }
    f.put(resolve(f.reportRoot, 'final-raw-receipt.json'), createFormalGateReceipt({
      gateName: 'candidate-final-raw-readback', commit: original.commit, command: original.command, exitCode: 0, sourceBinding: binding,
    }));
    assert.throws(() => inspectFrozenCandidate(f.candidateRoot, { rootDir: f.owner }), /reference path/u);
    assert.equal(existsSync(resolve(f.owner, 'dist/releases')), false);
  });
}

test('含打包lifecycle的候选在预检被拒绝且不执行脚本', (t) => {
  const f = fixture(t, { scripts: { prepack: 'node -e "require(\'fs\').writeFileSync(\'executed.txt\',\'unexpected\')"' } });
  assert.throws(() => inspectFrozenCandidate(f.candidateRoot, { rootDir: f.owner }), /禁止执行原包 lifecycle/u);
  assert.equal(existsSync(resolve(f.owner, 'dist/releases')), false);
  assert.equal(existsSync(resolve(f.packageRoot, 'executed.txt')), false);
});

test('候选交付参数不允许叠加构建或清理参数；元数据仅删除旧状态并声明布局', async () => {
  await assert.rejects(main(['--from-candidate', 'temp/missing', '--skip-clean']), /禁止混用/u);
  const before = { name: '@openfsn/ofsl-crypto', version: '2.0.0', openfsn: { owner: 'ofsl', v2Status: 'pending' }, exports: { '.': './entry.js' } };
  assert.deepEqual(JSON.parse(derivePackageMetadata(jsonBytes(before))), { ...before, openfsn: { owner: 'ofsl', sdkLayout: 'owner-parts' } });
});
