#!/usr/bin/env node
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { basename, dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { verifyNativeAssets } from '@openfsn/ofsl-consumer-kit';
import { resolveProductReleaseVersion } from '../../../scripts/lib/ofsl-contract-utils.mjs';
import { findOfslPackage, loadOfslPackagePlan } from '../../../scripts/lib/ofsl-package-plan-loader.mjs';
import { npmArtifactFileName, parseArtifactRoot, parseReleaseVersion } from '../../../scripts/sdk/sdk-packages.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const args = process.argv.slice(2);
const sourceRoot = resolve(repoRoot, parseDirectoryOption(args, '--source-root') ?? '.');
const deliveryRootArg = parseDirectoryOption(args, '--delivery-root');
if (!deliveryRootArg) throw new Error('OFSTD consumer smoke 必须显式指定当前候选 --delivery-root');
const sdkRoot = resolve(sourceRoot, deliveryRootArg);
const consumerRoot = resolve(sdkRoot, 'consumer');
const releaseVersion = resolveProductReleaseVersion(parseReleaseVersion(args), { sourceRoot });
// 仅本仓 sourceRoot 可采集自有 Native 事实；外部传入 Source 禁止执行其中脚本。
const packagePlan = loadOfslPackagePlan({
  rootDir: sourceRoot,
  ...(sourceRoot === repoRoot ? {} : { nativeFacts: {} }),
});
assert.equal(releaseVersion, packagePlan.suiteVersion, '套件版本必须绑定 source 包计划');
const artifactRootArg = parseDirectoryOption(args, '--artifact-root');
const artifactRoot = artifactRootArg === null
  ? parseArtifactRoot(args, { rootDir: sourceRoot })
  : parseArtifactRoot(['--artifact-root', resolve(sourceRoot, artifactRootArg)]);
const consumerManifestPath = resolve(consumerRoot, 'consumer-manifest.json');
const nativeAssetsPath = resolve(consumerRoot, 'native-assets.json');
const required = [
  ...['support:runtime', 'composition:ofstd'].map((id) => {
    const pkg = findOfslPackage(packagePlan, id);
    return resolve(artifactRoot, npmArtifactFileName(pkg.name, pkg.version));
  }),
  consumerManifestPath,
  nativeAssetsPath,
];

for (const path of required) {
  assert.ok(existsSync(path), `缺少 OFSTD 受管交付输入：${path}`);
}

const manifest = readJson(consumerManifestPath);
const nativeManifest = readJson(nativeAssetsPath);
const expectedUnits = findOfslPackage(packagePlan, 'composition:ofstd').units;
const expectedActiveTargets = new Set(['ts', 'cpp_sdk']);
const frozenTargets = new Set(['node', 'php', 'java', 'python']);

assert.equal(manifest.schemaVersion, 'ofsl-consumer-manifest@1');
assert.equal(nativeManifest.schemaVersion, 'ofsl-native-assets@1');
assert.equal(manifest.assetRoot, '..');
assert.deepEqual(new Set(manifest.targets.map((target) => target.id)), expectedActiveTargets);
assert.deepEqual(new Set(nativeManifest.assets.map((asset) => asset.path)), new Set(manifest.nativeAssets.map((asset) => asset.path)));
const actualUnits = manifest.modules.map((module) => module.id);
assert.equal(expectedUnits.length, 14, 'OFSTD registry 必须维持 14 个 active contract units');
assert.equal(actualUnits.length, expectedUnits.length, 'OFSTD consumer manifest 的 contract unit 数量必须与 registry 完全一致');
assert.deepEqual([...actualUnits].sort(), [...expectedUnits].sort(), 'OFSTD consumer manifest 必须精确覆盖 registry 的 active contract units');

for (const target of frozenTargets) {
  assert.ok(!manifest.targets.some((item) => item.id === target), `默认 consumer manifest 不得启用 frozen target：${target}`);
}

for (const pkg of manifest.packages) {
  const identity = findOfslPackage(packagePlan, pkg.name);
  assert.equal(pkg.version, identity.version, `${pkg.name} 版本必须绑定包计划`);
  if (pkg.artifact) {
    assert.equal(pkg.artifact.exists, true, `${pkg.name} 缺少受管 tgz`);
    assert.equal(basename(pkg.artifact.path), npmArtifactFileName(pkg.name, identity.version), `${pkg.name} 制品路径与包计划不一致`);
    const path = pkg.artifact.path.startsWith('dist/_artifacts/')
      ? resolve(artifactRoot, pkg.artifact.path.slice('dist/_artifacts/'.length))
      : pkg.artifact.path.startsWith('../../../packages/')
        ? resolve(sdkRoot, pkg.artifact.path)
        : resolve(sourceRoot, pkg.artifact.path);
    assert.equal(path, resolve(artifactRoot, npmArtifactFileName(pkg.name, identity.version)), `${pkg.name} 制品路径不属于本次制品根`);
    assert.ok(existsSync(path), `${pkg.name} 制品路径不存在`);
  }
}

const routeTargets = new Set(manifest.routes.map((route) => route.target));
for (const target of ['c', 'cpp', 'wasm']) {
  assert.ok(routeTargets.has(target), `consumer manifest 缺少 active ${target} route`);
  assert.ok(manifest.routes.some((route) => route.target === target && route.status === 'available'), `${target} route 不可用`);
}

const allowedAssetTargets = new Set(['core_c_api', 'cpp_sdk', 'ts']);
for (const asset of manifest.nativeAssets) {
  assert.ok(allowedAssetTargets.has(asset.target), `native asset target 不在 allowlist：${asset.path} -> ${asset.target}`);
  assert.ok(!isAbsolute(asset.path), `native asset 不得使用绝对路径：${asset.path}`);
  assert.ok(!asset.path.split('/').includes('..'), `native asset 不得越过交付根：${asset.path}`);
  const path = resolve(sdkRoot, asset.path);
  assert.ok(path === sdkRoot || path.startsWith(`${sdkRoot}${sep}`), `native asset 解析越界：${asset.path}`);
  assert.ok(existsSync(path), `native asset 缺失：${asset.path}`);
  assert.equal(statSync(path).size, asset.bytes, `native asset bytes 不匹配：${asset.path}`);
  assert.equal(sha256(path), asset.sha256, `native asset sha256 不匹配：${asset.path}`);
}

assert.ok(manifest.nativeAssets.some((asset) => asset.target === 'core_c_api' && asset.path.includes('/c/')));
assert.ok(manifest.nativeAssets.some((asset) => asset.target === 'cpp_sdk' && asset.path.includes('/cpp/')));
assert.ok(manifest.nativeAssets.some((asset) => asset.target === 'ts' && asset.path.includes('/wasm/')));
assert.equal(verifyNativeAssets(manifest, { assetRoot: sdkRoot }).status, 'pass');

const manifestText = readFileSync(consumerManifestPath, 'utf8');
assert.doesNotMatch(manifestText, /[A-Z]:[\\/]/i, 'consumer manifest 不得泄漏绝对路径');
assert.doesNotMatch(manifestText, /nodejs|php|java|python/i, '默认 consumer manifest 不得包含 frozen 交付面');

console.log(`[OFSTD fresh consumer] manifest pass modules=${manifest.modules.length} packages=${manifest.packages.length} nativeAssets=${manifest.nativeAssets.length} routes=${[...routeTargets].sort().join(',')}`);

function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

function parseDirectoryOption(argv, option) {
  const indexes = argv.flatMap((arg, index) => arg === option || arg.startsWith(`${option}=`) ? [index] : []);
  if (indexes.length > 1) throw new Error(`${option} 只能指定一次`);
  if (indexes.length === 0) return null;
  const index = indexes[0];
  const value = argv[index] === option ? argv[index + 1] : argv[index].slice(`${option}=`.length);
  if (!value || value.startsWith('--')) throw new Error(`${option} 需要目录路径`);
  return value;
}

function sha256(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}
