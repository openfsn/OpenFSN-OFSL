import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

import { assertOwnedPath } from '../../scripts/fs/assert-owned-path.mjs';
import { createSdkPackagePlan, packageArtifactFileName, validatePackageMetadata, validateSdkPackageStage } from '../../scripts/release/lib/sdk-package-artifacts.mjs';
import { loadOfslPackagePlan } from '../../scripts/lib/ofsl-package-plan-loader.mjs';
import { withTemporaryPackageVersions } from '../../scripts/sdk/sdk-packages.mjs';
import { packOne } from '../../scripts/sdk/pack.mjs';
import { inspectInstalledPackages } from '../ofstd/release/fresh-offline-consumers-inspection.mjs';
import { validateFreshOfflineObservation } from '../ofstd/release/fresh-offline-consumers-model.mjs';
import { calculateFreshOfflineReceiptDigests, verifyFreshOfflineConsumerReceipt } from '../ofstd/release/fresh-offline-consumers-receipt.mjs';

const repoRoot = resolve(import.meta.dirname, '../..');
const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));
function writeJson(path, value) {
  mkdirSync(resolve(path, '..'), { recursive: true });
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

function fixture(t) {
  const root = mkdtempSync(resolve(repoRoot, 'temp', 'independent-readback-'));
  writeFileSync(resolve(root, 'README.md'), '归属：I2 独立包 readback 回归夹具；仅本测试创建，结束时清理。\n', 'utf8');
  t.after(() => {
    assertOwnedPath({ baseRoot: resolve(repoRoot, 'temp'), target: root, label: '独立 readback 夹具' });
    rmSync(root, { recursive: true, force: true });
  });
  const config = readJson(resolve(repoRoot, 'openfsn.package.json'));
  config.version = '9.0.0';
  config.extensions['openfsn.ofsl'].options.native = { libraryGroups: [] };
  config.extensions['openfsn.ofsl'].options.packages = {
    'unit:numeric': { version: '4.0.0', dependencies: { 'support:runtime': { range: '^2.0.0', kinds: ['sdk', 'runtime'] } } },
    'composition:ofstd': { version: '5.0.0' },
  };
  writeJson(resolve(root, 'openfsn.package.json'), config);
  for (const name of ['modules', 'sdk-targets']) writeJson(resolve(root, `ofsl/registry/${name}.json`), readJson(resolve(repoRoot, `ofsl/registry/${name}.json`)));
  for (const [key, version] of [['runtime', '2.0.0'], ['consumer-kit', '3.0.0']]) {
    writeJson(resolve(root, `packages/ofsl-${key}/package.json`), { ...readJson(resolve(repoRoot, `packages/ofsl-${key}/package.json`)), version });
  }
  const artifactRoot = resolve(root, 'artifacts');
  mkdirSync(artifactRoot);
  const descriptors = [
    { kind: 'npm', pkg: { name: '@openfsn/ofstd', dir: resolve(root, 'generated/ts/foundation') }, moduleName: 'foundation', target: 'ts' },
    { kind: 'npm', pkg: { name: '@openfsn/ofsl-numeric', dir: resolve(root, 'generated/ts/numeric') }, moduleName: 'numeric', target: 'ts' },
  ];
  const configuration = { module: 'ofstd', contractUnits: ['foundation', 'numeric'], activeTargets: ['ts', 'cpp_sdk'] };
  const plan = () => createSdkPackagePlan({ version: '9.0.0', rootDir: root, configuration, artifactRoot, packageDescriptors: descriptors });
  for (const [name, version] of [['@openfsn/ofsl-runtime', '2.0.0'], ['@openfsn/ofsl-consumer-kit', '3.0.0'], ['@openfsn/ofstd', '5.0.0'], ['@openfsn/ofsl-numeric', '4.0.0']]) {
    writeFileSync(resolve(artifactRoot, packageArtifactFileName(name, version)), `归档夹具 ${name}@${version}\n`, 'utf8');
  }
  return { root, artifactRoot, plan };
}

function packageFixture(root, spec) {
  mkdirSync(root, { recursive: true });
  const manifest = {
    name: spec.name, version: spec.version, type: 'module',
    exports: { '.': { types: './Entry.d.ts', import: './Entry.js' } },
    dependencies: spec.dependencies,
  };
  writeJson(resolve(root, 'package.json'), manifest);
  writeFileSync(resolve(root, 'Entry.js'), 'export const value = 1;\n', 'utf8');
  writeFileSync(resolve(root, 'Entry.d.ts'), 'export declare const value: number;\n', 'utf8');
  return manifest;
}

for (const key of ['runtime', 'consumer-kit']) test(`支持包 ${key} override 3 真实打包后恢复源码2，正式 stage 读取归档版本`, (t) => {
  const { root } = fixture(t);
  const configPath = resolve(root, 'openfsn.package.json');
  const config = readJson(configPath);
  config.extensions['openfsn.ofsl'].options.packages = { [`support:${key}`]: { version: '3.0.0' } };
  writeJson(configPath, config);
  const pkg = { name: `@openfsn/ofsl-${key}`, dir: resolve(root, `packages/ofsl-${key}`) };
  const sourceManifest = packageFixture(pkg.dir, { name: pkg.name, version: '2.0.0', dependencies: {} });
  const originalBytes = readFileSync(resolve(pkg.dir, 'package.json'));
  const artifactRoot = resolve(root, 'support-artifacts');
  mkdirSync(artifactRoot);
  // 原 packOne 仅本地 offline pack；暂存和 npm cache 都限制在本夹具内。
  const pack = (destination) => packOne(pkg, 'npm', destination, { stagingRoot: resolve(root, 'pack-stage') });
  withTemporaryPackageVersions([pkg], loadOfslPackagePlan({ rootDir: root }), () => pack(artifactRoot));
  assert.deepEqual(readFileSync(resolve(pkg.dir, 'package.json')), originalBytes);
  const artifactPath = packageArtifactFileName(pkg.name, '3.0.0');
  const evidence = (directory, path = artifactPath) => {
    const bytes = readFileSync(resolve(directory, path));
    return { path, sha256: createHash('sha256').update(bytes).digest('hex'), sizeBytes: bytes.length };
  };
  const spec = { name: pkg.name, version: '3.0.0', dependencies: {}, target: key === 'runtime' ? null : 'consumer-kit', module: null,
    sourcePath: `packages/ofsl-${key}`, artifactPath, artifact: evidence(artifactRoot) };
  const deliveryRoot = resolve(root, 'support-delivery');
  mkdirSync(deliveryRoot);
  writeJson(resolve(deliveryRoot, 'manifest.json'), { module: 'ofstd', modules: [], files: [] });
  const inspect = (declared = spec, artifacts = artifactRoot) => validateSdkPackageStage({ sourceRoot: root, artifactRoot: artifacts, deliveryRoot,
    expectedVersion: '9.0.0', configuration: { module: 'ofstd', contractUnits: [], activeTargets: [] }, packageSpecs: [declared], consumerManifest: { targets: [], nativeAssets: [] } });
  const result = inspect();
  assert.equal(result.status, 'GO', result.failures.join('\n'));
  assert.match(inspect({ ...spec, artifact: { ...spec.artifact, sha256: '0'.repeat(64) } }).failures.join('\n'), /sha256/u);
  assert.match(inspect({ ...spec, artifactPath: '../outside.tgz' }).failures.join('\n'), /path/u);

  const tamperedRoot = resolve(root, 'tampered-artifacts');
  mkdirSync(tamperedRoot);
  writeJson(resolve(pkg.dir, 'package.json'), { ...sourceManifest, version: '8.0.0', exports: { '.': './Missing.js' } });
  pack(tamperedRoot);
  writeFileSync(resolve(pkg.dir, 'package.json'), originalBytes);
  const alteredName = packageArtifactFileName(pkg.name, '8.0.0');
  writeFileSync(resolve(tamperedRoot, artifactPath), readFileSync(resolve(tamperedRoot, alteredName)), { flag: 'wx' });
  const tamperedSpec = { ...spec, artifact: evidence(tamperedRoot) };
  const tamperedFailures = inspect(tamperedSpec, tamperedRoot).failures.join('\n');
  assert.match(tamperedFailures, /version/u);
  assert.match(tamperedFailures, /exports 入口缺失/u);
  const forgedSpec = { ...spec, version: '8.0.0', artifactPath: alteredName, artifact: evidence(tamperedRoot, alteredName) };
  assert.match(inspect(forgedSpec, tamperedRoot).failures.join('\n'), /source config/u);

  const dependencyRoot = resolve(root, 'dependency-artifacts');
  mkdirSync(dependencyRoot);
  const dependencies = { '@openfsn/ofsl-runtime': '^9.0.0' };
  writeJson(resolve(pkg.dir, 'package.json'), { ...sourceManifest, version: '3.0.0', dependencies });
  pack(dependencyRoot);
  writeFileSync(resolve(pkg.dir, 'package.json'), originalBytes);
  const dependencySpec = { ...spec, artifact: evidence(dependencyRoot) };
  assert.match(inspect(dependencySpec, dependencyRoot).failures.join('\n'), /dependency/u);
  assert.match(inspect({ ...dependencySpec, dependencies }, dependencyRoot).failures.join('\n'), /source config/u);
  const invalidRoot = resolve(root, 'invalid-artifacts');
  mkdirSync(invalidRoot);
  writeFileSync(resolve(invalidRoot, artifactPath), '无效 tgz\n', { flag: 'wx' });
  assert.match(inspect({ ...spec, artifact: evidence(invalidRoot) }, invalidRoot).failures.join('\n'), /artifact metadata 无效/u);
  const malformedRoot = resolve(root, 'malformed-artifacts');
  mkdirSync(malformedRoot);
  writeJson(resolve(malformedRoot, 'package/package.json'), null);
  const archive = spawnSync('tar', ['-czf', resolve(malformedRoot, artifactPath), '-C', malformedRoot, 'package/package.json'], { shell: false, encoding: 'utf8' });
  assert.equal(archive.status, 0, archive.error?.message ?? archive.stderr);
  assert.match(inspect({ ...spec, artifact: evidence(malformedRoot) }, malformedRoot).failures.join('\n'), /package.json 必须是对象/u);
});

test('suite9/unit4/runtime2/consumer3/composition5 按原配置生成严格包规格', (t) => {
  const { root, artifactRoot, plan } = fixture(t);
  const result = plan();
  assert.equal(result.status, 'GO', result.failures.join('\n'));
  assert.deepEqual(Object.fromEntries(result.packageSpecs.map((spec) => [spec.name, spec.version])), {
    '@openfsn/ofsl-runtime': '2.0.0', '@openfsn/ofsl-consumer-kit': '3.0.0', '@openfsn/ofstd': '5.0.0', '@openfsn/ofsl-numeric': '4.0.0',
  });
  const spec = result.packageSpecs.find((item) => item.module === 'numeric');
  assert.deepEqual(spec.dependencies, { '@openfsn/ofsl-runtime': '^2.0.0' });
  const packageRoot = resolve(root, spec.sourcePath);
  const manifest = packageFixture(packageRoot, spec);
  const inspect = (declared = spec) => validatePackageMetadata({ sourceRoot: root, packageRoot, artifactRoot, spec: declared, expectedVersion: '9.0.0' });
  assert.deepEqual(inspect(), []);
  writeJson(resolve(packageRoot, 'package.json'), { ...manifest, version: '6.0.0' });
  assert.match(inspect().join('\n'), /version/u);
  assert.match(inspect({ ...spec, version: '6.0.0' }).join('\n'), /version/u);
  writeJson(resolve(packageRoot, 'package.json'), { ...manifest, dependencies: { '@openfsn/ofsl-runtime': '2.0.0' } });
  assert.match(inspect().join('\n'), /dependency|依赖/u);
  assert.match(inspect({ ...spec, dependencies: { '@openfsn/ofsl-runtime': '2.0.0' } }).join('\n'), /dependency|依赖/u);
  writeJson(resolve(packageRoot, 'package.json'), manifest);
  assert.match(inspect({ ...spec, artifactPath: '../outside.tgz' }).join('\n'), /path/u);
  assert.match(inspect({ ...spec, artifact: { ...spec.artifact, sha256: '0'.repeat(64) } }).join('\n'), /sha256/u);
  const renamed = 'renamed.tgz';
  writeFileSync(resolve(artifactRoot, renamed), readFileSync(resolve(artifactRoot, spec.artifactPath)));
  assert.match(inspect({ ...spec, artifactPath: renamed, artifact: { ...spec.artifact, path: renamed } }).join('\n'), /path/u);
  assert.match(validatePackageMetadata({ sourceRoot: root, packageRoot, artifactRoot, spec, expectedVersion: '8.0.0' }).join('\n'), /suite|套件/u);
});

test('fresh installed metadata 使用受验 spec 独立版本与实际依赖范围', (t) => {
  const { root } = fixture(t);
  const sandboxRoot = resolve(root, 'consumer');
  const spec = { name: '@openfsn/ofsl-numeric', version: '4.0.0', module: 'numeric', target: 'ts', requiresRuntime: true, dependencies: { '@openfsn/ofsl-runtime': '^2.0.0' } };
  const packageRoot = resolve(sandboxRoot, 'node_modules', ...spec.name.split('/'));
  const manifest = packageFixture(packageRoot, spec);
  const inspect = () => inspectInstalledPackages({ sandboxRoot, packageSpecs: [spec], version: '9.0.0', rootDir: root });
  assert.equal(inspect().packages[0].version, '4.0.0');
  writeJson(resolve(packageRoot, 'package.json'), { ...manifest, version: '9.0.0' });
  assert.throws(inspect, /version|版本/u);
  writeJson(resolve(packageRoot, 'package.json'), { ...manifest, dependencies: { '@openfsn/ofsl-runtime': '2.0.0' } });
  assert.throws(inspect, /dependency|依赖/u);
});

test('原 family SDK 依赖边与 runtime 依赖均由同一 source plan 校验', (t) => {
  const { root, artifactRoot } = fixture(t);
  const configPath = resolve(root, 'openfsn.package.json');
  const config = readJson(configPath);
  Object.assign(config.extensions['openfsn.ofsl'].options.packages, {
    'unit:network_dns': { version: '6.0.0', dependencies: { 'composition:network': { range: '^7.0.0', kinds: ['sdk'] } } },
    'composition:network': { version: '7.0.0' },
  });
  writeJson(configPath, config);
  const spec = {
    name: '@openfsn/ofsl-network_dns', version: '6.0.0', requiresRuntime: true,
    dependencies: { '@openfsn/ofsl-runtime': '2.0.0', '@openfsn/ofsl-network': '^7.0.0' },
    artifactPath: 'openfsn-ofsl-network_dns-6.0.0.tgz',
  };
  const bytes = Buffer.from('独立 SDK 边归档夹具\n');
  writeFileSync(resolve(artifactRoot, spec.artifactPath), bytes);
  spec.artifact = { path: spec.artifactPath, sizeBytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
  const packageRoot = resolve(root, 'generated/ts/network_dns');
  const manifest = packageFixture(packageRoot, spec);
  const inspect = (declared = spec) => validatePackageMetadata({ sourceRoot: root, packageRoot, artifactRoot, spec: declared, expectedVersion: '9.0.0' });
  assert.deepEqual(inspect(), []);
  const dependencies = { ...spec.dependencies, '@openfsn/ofsl-network': '7.0.0' };
  writeJson(resolve(packageRoot, 'package.json'), { ...manifest, dependencies });
  assert.match(inspect({ ...spec, dependencies }).join('\n'), /dependency/u);
});

test('fresh observation 精确绑定受验 packageSpecs 的独立版本、依赖与名称集合', (t) => {
  const { plan } = fixture(t);
  const packageSpecs = plan().packageSpecs;
  const packages = packageSpecs.map((spec) => ({ ...spec, entry: './Entry.js', types: './Entry.d.ts', runtimeDependency: spec.dependencies['@openfsn/ofsl-runtime'] ?? null }));
  const requirements = { activeTargets: [], targetChecks: [], surfaces: [], requirements: {}, packageSpecs };
  const observation = { activeTargets: [], targets: {}, surfaces: {}, packages, paths: [], smoke: {} };
  assert.deepEqual(validateFreshOfflineObservation(observation, requirements), []);
  const numeric = packages.find((item) => item.module === 'numeric');
  numeric.version = '9.0.0';
  assert.match(validateFreshOfflineObservation(observation, requirements).join('\n'), /version/u);
  numeric.version = '4.0.0';
  numeric.dependencies = { '@openfsn/ofsl-runtime': '2.0.0' };
  numeric.runtimeDependency = '2.0.0';
  assert.match(validateFreshOfflineObservation(observation, requirements).join('\n'), /dependency/u);
  packages.pop();
  assert.match(validateFreshOfflineObservation(observation, requirements).join('\n'), /package/u);
});

test('正式 fresh receipt 原 reader 按 source config 拒绝串改包版本与范围', (t) => {
  const { root } = fixture(t);
  const names = ['numeric', 'math', 'binary', 'memory_buffer', 'text_codec', 'collections', 'time', 'deterministic_random', 'atomic', 'synchronization', 'execution', 'debug'];
  const packages = [
    { name: '@openfsn/ofsl-runtime', version: '2.0.0', dependencies: {}, runtimeDependency: null },
    { name: '@openfsn/ofsl-consumer-kit', version: '3.0.0', dependencies: {}, runtimeDependency: null },
    { name: '@openfsn/ofstd', version: '5.0.0', dependencies: { '@openfsn/ofsl-runtime': '2.0.0' }, runtimeDependency: '2.0.0' },
    ...names.map((name) => ({ name: `@openfsn/ofsl-${name}`, version: name === 'numeric' ? '4.0.0' : '9.0.0', dependencies: { '@openfsn/ofsl-runtime': name === 'numeric' ? '^2.0.0' : '2.0.0' }, runtimeDependency: name === 'numeric' ? '^2.0.0' : '2.0.0' })),
  ];
  const receipt = {
    receiptType: 'fresh-offline-consumers-receipt', status: 'GO', laneStatus: 'FRESH_OFFLINE_CONSUMER_RECEIPT', version: '9.0.0', module: 'ofstd',
    commit: 'a'.repeat(40), finalCommit: 'a'.repeat(40), sourceWorktreeStatus: '', finalWorktreeStatus: '',
    packages, targets: {}, surfaces: [], scans: {}, smoke: {}, packageArtifacts: [], deliveryFiles: [],
  };
  const inspect = () => {
    Object.assign(receipt, calculateFreshOfflineReceiptDigests(receipt));
    return verifyFreshOfflineConsumerReceipt({ receipt, root, expectedVersion: '9.0.0', expectedModule: 'ofstd' });
  };
  assert.deepEqual(inspect(), []);
  const numeric = packages.find((item) => item.name === '@openfsn/ofsl-numeric');
  numeric.version = '8.0.0';
  assert.match(inspect().join('\n'), /version/u);
  numeric.version = '4.0.0';
  numeric.dependencies = { '@openfsn/ofsl-runtime': '2.0.0' };
  numeric.runtimeDependency = '2.0.0';
  assert.match(inspect().join('\n'), /dependency/u);
});
