import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { basename, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const requiredNonTgz = [
  'sdk/modules/foundation/c/include/ofsn_abi.h',
  'sdk/modules/foundation/cpp/include/Foundation.hpp',
  'sdk/modules/foundation/cpp/lib/windows-x64/ofsl_foundation.lib',
  'sdk/modules/foundation/cpp/bin/windows-x64/ofsl_foundation.dll',
  'sdk/modules/foundation/wasm/foundation.wasm',
  'sdk/modules/numeric/c/include/ofsn_numeric.h',
  'sdk/modules/numeric/cpp/include/Numeric.hpp',
  'sdk/modules/numeric/wasm/numeric.wasm',
  'sdk/consumer/consumer-manifest.json',
  'sdk/consumer/native-assets.json',
  'sdk/consumer/README.md',
];

const expectedModules = [
  'foundation', 'numeric', 'math', 'binary', 'memory', 'collections',
  'time', 'deterministic_random', 'atomic', 'synchronization', 'execution',
];

export function resolveOfflineArtifactNames(packageManifest) {
  const dependencies = packageManifest?.dependencies;
  if (!dependencies || typeof dependencies !== 'object' || Array.isArray(dependencies)) {
    throw new Error('离线 smoke package.json 缺少 dependencies，无法解析制品清单');
  }

  const artifactNames = new Set();
  for (const specifier of Object.values(dependencies)) {
    if (typeof specifier !== 'string') continue;
    const match = /^file:\.\/artifacts\/([^/\\]+\.tgz)$/.exec(specifier);
    if (match) artifactNames.add(match[1]);
  }
  if (artifactNames.size === 0) {
    throw new Error('离线 smoke package.json dependencies 未声明 file:./artifacts/*.tgz 制品');
  }
  return [...artifactNames].sort();
}

export async function verifyOfflineProject(root) {
  const { verifyNativeAssets } = await import('@openfsn/ofsl-consumer-kit');
  const packageManifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  const artifactNames = resolveOfflineArtifactNames(packageManifest);
  assert.deepEqual(Object.keys(packageManifest.dependencies).sort(), [
    '@openfsn/ofsl-atomic',
    '@openfsn/ofsl-binary',
    '@openfsn/ofsl-collections',
    '@openfsn/ofsl-consumer-kit',
    '@openfsn/ofsl-deterministic_random',
    '@openfsn/ofsl-execution',
    '@openfsn/ofsl-math',
    '@openfsn/ofsl-memory',
    '@openfsn/ofsl-numeric',
    '@openfsn/ofsl-runtime',
    '@openfsn/ofsl-synchronization',
    '@openfsn/ofsl-time',
    '@openfsn/ofstd',
  ].sort(), '离线 consumer 只能安装 active OFSTD tgz 与 consumer tooling');
  for (const fileName of artifactNames) {
    assert.ok(existsSync(join(root, 'artifacts', fileName)), `missing artifacts/${fileName}`);
  }
  for (const rel of requiredNonTgz) {
    assert.ok(existsSync(join(root, rel)), `missing ${rel}`);
  }

  const consumerManifest = JSON.parse(readFileSync(join(root, 'sdk/consumer/consumer-manifest.json'), 'utf8'));
  const nativeAssets = JSON.parse(readFileSync(join(root, 'sdk/consumer/native-assets.json'), 'utf8'));
  const packageDescriptors = new Map(consumerManifest.packages.map((pkg) => [pkg.name, pkg]));
  for (const [packageName, specifier] of Object.entries(packageManifest.dependencies)) {
    const match = /^file:\.\/artifacts\/([^/\\]+\.tgz)$/.exec(specifier);
    assert.ok(match, `${packageName} 必须使用受管 artifacts/*.tgz`);
    const descriptor = packageDescriptors.get(packageName);
    assert.ok(descriptor, `${packageName} 不在 consumer manifest packages 中`);
    assert.equal(match[1], basename(descriptor.artifact.path), `${packageName} 制品文件名未绑定 manifest`);
    assert.match(match[1], new RegExp(`-${escapeRegExp(descriptor.version)}\\.tgz$`), `${packageName} 制品版本未绑定 manifest`);
    const installedManifestPath = join(root, 'node_modules', ...packageName.split('/'), 'package.json');
    assert.ok(existsSync(installedManifestPath), `${packageName} 未在 fresh node_modules 中安装`);
    const installedManifest = JSON.parse(readFileSync(installedManifestPath, 'utf8'));
    assert.equal(installedManifest.name, packageName, `${packageName} 安装包名不一致`);
    assert.equal(installedManifest.version, descriptor.version, `${packageName} 安装版本不一致`);
  }
  assert.deepEqual(consumerManifest.modules.map((module) => module.id), expectedModules);
  assert.deepEqual(new Set(consumerManifest.targets.map((target) => target.id)), new Set(['ts', 'cpp_sdk']));
  assert.equal(consumerManifest.assetRoot, '..');
  assert.deepEqual(new Set(nativeAssets.assets.map((asset) => asset.path)), new Set(consumerManifest.nativeAssets.map((asset) => asset.path)));
  const nativeVerification = verifyNativeAssets(consumerManifest, { assetRoot: resolve(root, 'sdk') });
  assert.equal(nativeVerification.status, 'pass', nativeVerification.diagnostics.join('; '));
  const allowedAssetTargets = new Set(['core_c_api', 'cpp_sdk', 'ts']);
  for (const asset of consumerManifest.nativeAssets) {
    assert.ok(allowedAssetTargets.has(asset.target), `native asset target 不在 allowlist：${asset.target}`);
    const assetPath = join(root, 'sdk', asset.path);
    const normalizedAssetPath = asset.path.replaceAll('\\', '/');
    assert.ok(!normalizedAssetPath.split('/').includes('..'), `asset path escapes sdk: ${asset.path}`);
    assert.ok(existsSync(assetPath), `missing native asset ${asset.path}`);
    assert.equal(statSync(assetPath).size, asset.bytes, `native asset size mismatch ${asset.path}`);
    assert.equal(sha256(assetPath), asset.sha256, `native asset hash mismatch ${asset.path}`);
  }

  for (const rel of walkText(root)) {
    const text = readFileSync(join(root, rel), 'utf8');
    assertNoForbiddenPathText(rel, text);
    assertNoForbiddenPackageSpecifiers(rel, text);
  }

  for (const rel of walkBinary(root)) {
    assert.ok(!rel.endsWith('/crypto_cpp_test.exe'), `${rel} must not be exported as SDK bin`);
    assertNoForbiddenBinaryPathText(rel, readFileSync(join(root, rel)));
  }
}

async function main() {
  await verifyOfflineProject(resolve('.'));
  console.log('[demo:verify] PASS');
}

function walkText(dir, base = dir) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '.npm-cache' || entry.name === 'build') continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkText(path, base));
    else if (['.c', '.cc', '.cmd', '.cpp', '.h', '.hpp', '.html', '.js', '.json', '.md', '.mjs', '.ts', '.txt'].includes(extname(entry.name).toLowerCase())) {
      out.push(path.slice(base.length + 1).replaceAll('\\', '/'));
    }
  }
  return out;
}

function walkBinary(dir, base = dir) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '.npm-cache' || entry.name === 'build') continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkBinary(path, base));
    else if (['.dll', '.exe', '.lib', '.node'].includes(extname(entry.name).toLowerCase())) {
      out.push(path.slice(base.length + 1).replaceAll('\\', '/'));
    }
  }
  return out;
}

function assertNoForbiddenPathText(label, text) {
  const forbidden = [
    /file:[A-Z]:[\\/]/i,
    /[A-Z]:[\\/]wamp[\\/]www[\\/]openFSN[\\/]/i,
    /[A-Z]:\\\\wamp\\\\www\\\\openFSN\\\\/i,
    /https?:\/\/registry\.npmjs\.org/i,
    /registry\.npmjs\.org/i,
    /@openfsn\/[^\s"'`]+-(?:node|php|java|python)(?:[^A-Za-z0-9_-]|$)/i,
  ];
  for (const pattern of forbidden) {
    assert.ok(!pattern.test(text), `${label} contains forbidden path text matching ${pattern}`);
  }
}

function assertNoForbiddenPackageSpecifiers(label, text) {
  if (!label.endsWith('package.json') && !label.endsWith('package-lock.json')) return;
  const manifest = JSON.parse(text);
  visitJsonStrings(manifest, (value) => {
    assert.ok(!/^(workspace|link):/i.test(value), `${label} contains forbidden package specifier ${value}`);
  });
}

function visitJsonStrings(value, visit) {
  if (typeof value === 'string') {
    visit(value);
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) visitJsonStrings(item, visit);
    return;
  }
  if (value && typeof value === 'object') {
    for (const item of Object.values(value)) visitJsonStrings(item, visit);
  }
}

function assertNoForbiddenBinaryPathText(label, bytes) {
  const text = bytes.toString('latin1');
  const forbidden = [
    /[A-Z]:[\\/]wamp[\\/]www[\\/]openFSN[\\/]/i,
    /[A-Z]:\\\\wamp\\\\www\\\\openFSN\\\\/i,
  ];
  for (const pattern of forbidden) {
    assert.ok(!pattern.test(text), `${label} contains forbidden binary path text matching ${pattern}`);
  }
}

function sha256(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main();
}
