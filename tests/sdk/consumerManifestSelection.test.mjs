import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { test } from 'node:test';

import { buildConsumerManifest, runBuildConsumerManifestCli, writeConsumerDelivery } from '../../scripts/sdk/build-consumer-manifest.mjs';
import { repoRoot, tsPackage } from '../../scripts/sdk/sdk-packages.mjs';
import { listModuleNames, loadModulesRegistry } from '../../scripts/generator/load-sdk-targets.mjs';
import { readRepositoryVersion } from '../../scripts/lib/ofsl-contract-utils.mjs';
import {
  OFSL_OUTPUT_LAYOUT_BINDING_ENV,
  resolveOfslOutputLayout,
  resolveOfslOutputLayoutBinding,
} from '../../scripts/lib/ofsl-output-layout.mjs';

let fixtureSequence = 0;
const repositoryVersion = readRepositoryVersion({ sourceRoot: repoRoot });

function withSdkManifest(sdkManifest, callback) {
  const tempDir = resolve(repoRoot, 'temp', `consumer-manifest-selection-${process.pid}-${fixtureSequence++}`);
  const sdkManifestPath = resolve(tempDir, 'manifest.json');
  mkdirSync(tempDir, { recursive: true });
  writeFileSync(resolve(tempDir, 'README.md'), '本目录仅供 consumer manifest 原 API 回归使用，结束后由原清理钩子删除。\n', 'utf8');
  writeFileSync(sdkManifestPath, `${JSON.stringify(sdkManifest)}\n`, 'utf8');
  try {
    return callback(sdkManifestPath, tempDir);
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
}

function buildPlatformManifest(sdkManifestPath) {
  return buildConsumerManifest({
    sdkManifestPath,
    moduleNames: ['platform'],
    generatedAt: '2026-09-08T00:00:00.000Z',
  });
}

function asset(path) {
  return { path, bytes: 1, sha256: 'a'.repeat(64) };
}

test('旧 SDK manifest 未声明所选 platform 时必须 fail-closed', () => {
  withSdkManifest({
    modules: ['crypto'],
    files: [],
  }, (sdkManifestPath) => {
    assert.throws(
      () => buildPlatformManifest(sdkManifestPath),
      /SDK 交付 manifest selection\.modules 与所选模块不一致.*platform/,
    );
  });
});

test('其他模块文件不得进入当前单模块 consumer manifest', () => {
  withSdkManifest({
    modules: ['platform'],
    files: [asset('modules/crypto/c/include/ofsn_crypto.h')],
  }, (sdkManifestPath) => {
    const manifest = buildPlatformManifest(sdkManifestPath);
    assert.deepEqual(manifest.assets, []);
  });
});

test('consumerManifestDefaultsUseConfiguredOutputLayout', () => {
  withSdkManifest({ modules: listModuleNames(), files: [] }, (fixtureManifestPath, tempDir) => {
    const outputRoot = resolve(tempDir, 'configured-output');
    const layout = resolveOfslOutputLayout({ sourceRoot: repoRoot, outputBaseRoot: outputRoot });
    mkdirSync(layout.paths.sdk, { recursive: true });
    const sdkManifestPath = resolve(layout.paths.sdk, 'manifest.json');
    const sdkManifest = JSON.parse(readFileSync(fixtureManifestPath, 'utf8'));
    sdkManifest.artifactsDir = relative(layout.paths.sdk, layout.paths.packages).replaceAll('\\', '/');
    writeFileSync(sdkManifestPath, `${JSON.stringify(sdkManifest)}\n`, 'utf8');
    const cryptoPackage = tsPackage('crypto_primitives', {
      rootDir: repoRoot,
      registryRoot: repoRoot,
      sourceRoot: repoRoot,
      outputBaseRoot: outputRoot,
      generatedRoot: layout.paths.generated,
    });
    mkdirSync(cryptoPackage.dir, { recursive: true });
    writeFileSync(resolve(cryptoPackage.dir, 'package.json'), `${JSON.stringify({
      name: cryptoPackage.name,
      version: layout.config.version,
      exports: { '.': { default: `./${cryptoPackage.tsEntry}` } },
    })}\n`, 'utf8');
    const env = { ...process.env };
    delete env[OFSL_OUTPUT_LAYOUT_BINDING_ENV];

    const result = runBuildConsumerManifestCli(['--output-root', outputRoot], {
      sourceRoot: repoRoot,
      environment: env,
    });

    const consumerDir = resolve(layout.paths.sdk, 'consumer');
    const consumerManifestPath = resolve(consumerDir, 'consumer-manifest.json');
    const consumerManifest = JSON.parse(readFileSync(consumerManifestPath, 'utf8'));
    assert.equal(result.args.consumerDir, consumerDir);
    assert.equal(consumerManifest.source.sdkManifest, relative(repoRoot, sdkManifestPath).replaceAll('\\', '/'));
    const packageArtifactPrefix = `${relative(repoRoot, layout.paths.packages).replaceAll('\\', '/')}/`;
    const packageArtifacts = consumerManifest.packages.filter((pkg) => pkg.artifact !== null);
    assert.ok(packageArtifacts.length > 0);
    assert.ok(packageArtifacts.every((pkg) => pkg.artifact.path.startsWith(packageArtifactPrefix)));
    assert.equal(Object.hasOwn(consumerManifest, 'consumerHints'), false);
    const nativeAssets = JSON.parse(readFileSync(resolve(consumerDir, 'native-assets.json'), 'utf8'));
    assert.equal(resolve(consumerDir, nativeAssets.sourceConsumerManifest), consumerManifestPath);
    assert.deepEqual(nativeAssets.assets, consumerManifest.nativeAssets);
    assert.equal(existsSync(resolve(consumerDir, 'README.md')), true);
  });
});

test('Consumer Delivery 按已验证布局检查版本化 packages 根', () => {
  withSdkManifest({
    modules: ['crypto_primitives'],
    selection: { modules: ['crypto_primitives'], profile: 'crypto_primitives' },
    files: [],
  }, (fixtureManifestPath, tempDir) => {
    const outputRoot = resolve(tempDir, 'materialized-output');
    const layout = resolveOfslOutputLayout({ sourceRoot: repoRoot, outputBaseRoot: outputRoot });
    mkdirSync(layout.paths.sdk, { recursive: true });
    mkdirSync(layout.paths.packages, { recursive: true });
    const sdkManifestPath = resolve(layout.paths.sdk, 'manifest.json');
    const sdkManifest = JSON.parse(readFileSync(fixtureManifestPath, 'utf8'));
    sdkManifest.artifactsDir = relative(layout.paths.sdk, layout.paths.packages).replaceAll('\\', '/');
    writeFileSync(sdkManifestPath, `${JSON.stringify(sdkManifest)}\n`, 'utf8');
    const cryptoPackage = tsPackage('crypto_primitives', {
      rootDir: repoRoot,
      registryRoot: repoRoot,
      sourceRoot: repoRoot,
      outputBaseRoot: outputRoot,
      generatedRoot: layout.paths.generated,
    });
    mkdirSync(cryptoPackage.dir, { recursive: true });
    writeFileSync(resolve(cryptoPackage.dir, 'package.json'), `${JSON.stringify({
      name: cryptoPackage.name,
      version: layout.config.version,
      exports: { '.': { default: `./${cryptoPackage.tsEntry}` } },
    })}\n`, 'utf8');
    const layoutOptions = {
      sourceRoot: layout.paths.sourceRoot,
      outputBaseRoot: layout.paths.outputBaseRoot,
      mode: layout.paths.mode,
      candidateId: layout.paths.candidateId,
    };
    const expected = buildConsumerManifest({
      sdkManifestPath,
      moduleNames: ['crypto_primitives'],
      selectionName: 'crypto_primitives',
      outputLayout: layoutOptions,
      artifactRoot: layout.paths.packages,
      generatedAt: '2026-10-11T00:00:00.000Z',
    });
    for (const pkg of expected.packages) {
      writeFileSync(resolve(layout.paths.packages, pkg.artifact.path.split('/').at(-1)), `测试制品：${pkg.name}\n`, 'utf8');
    }

    const { manifest } = writeConsumerDelivery({
      sdkManifestPath,
      moduleNames: ['crypto_primitives'],
      selectionName: 'crypto_primitives',
      outputLayout: layoutOptions,
      consumerDir: resolve(layout.paths.sdk, 'consumer'),
      generatedAt: '2026-10-11T00:00:00.000Z',
    });
    assert.ok(manifest.packages.length > 0);
    assert.ok(manifest.packages.every((pkg) => pkg.artifact.exists), '不得改查 Source/dist 下的旧制品');
    const prefix = `${relative(repoRoot, layout.paths.packages).replaceAll('\\', '/')}/`;
    assert.ok(manifest.packages.every((pkg) => pkg.artifact.path.startsWith(prefix)));
  });
});

test('合法单模块路径仍能准确归属 platform', () => {
  withSdkManifest({
    modules: ['platform'],
    files: [asset('modules/platform/c/include/ofsn_platform.h')],
  }, (sdkManifestPath) => {
    const manifest = buildPlatformManifest(sdkManifestPath);
    assert.equal(manifest.assets[0].module, 'platform');
    assert.equal(manifest.assets[0].target, 'core_c_api');
  });
});

test('consumerManifestUsesCanonicalCryptoModuleSurfaces', () => {
  const canonicalAssets = [
    asset('modules/crypto_primitives/c/bin/windows-x64/ofsl_crypto_primitives.dll'),
    asset('modules/crypto_primitives/cpp/lib/windows-x64/ofsl_crypto_primitives_cpp_sdk_static.lib'),
    asset('modules/crypto_primitives/wasm/crypto_primitives.wasm'),
  ];
  const retiredRootAssets = [
    asset('c/bin/windows-x64/ofsl_crypto_primitives.dll'),
    asset('cpp/lib/windows-x64/ofsl_crypto_primitives_cpp_sdk_static.lib'),
    asset('wasm/crypto_primitives.wasm'),
  ];
  withSdkManifest({
    modules: ['crypto_primitives'],
    selection: { modules: ['crypto_primitives'], profile: 'crypto_primitives' },
    files: [...canonicalAssets, ...retiredRootAssets],
  }, (sdkManifestPath) => {
    const manifest = buildConsumerManifest({
      sdkManifestPath,
      moduleNames: ['crypto_primitives'],
      selectionName: 'crypto_primitives',
      generatedAt: '2026-10-11T00:00:00.000Z',
    });
    assert.deepEqual(
      manifest.assets.map((entry) => entry.path),
      canonicalAssets.map(({ path }) => path).sort(),
    );
    assert.ok(manifest.assets.every((entry) => entry.module === 'crypto_primitives'));
    assert.deepEqual(manifest.nativeAssets.map(({ path }) => path), canonicalAssets.map(({ path }) => path).sort());
    const cRoute = manifest.routes.find((route) => route.source === 'nativeAssets' && route.target === 'c');
    const cppRoute = manifest.routes.find((route) => route.source === 'nativeAssets' && route.target === 'cpp');
    const wasmRoute = manifest.routes.find((route) => route.source === 'nativeAssets' && route.target === 'wasm');
    assert.deepEqual(cRoute.assets, ['modules/crypto_primitives/c/bin/windows-x64/ofsl_crypto_primitives.dll']);
    assert.deepEqual(cppRoute.assets, ['modules/crypto_primitives/cpp/lib/windows-x64/ofsl_crypto_primitives_cpp_sdk_static.lib']);
    assert.deepEqual(wasmRoute.assets, ['modules/crypto_primitives/wasm/crypto_primitives.wasm']);
  });
});

test('consumerManifestRejectsArtifactDirectoryOutsideRepository', () => {
  withSdkManifest({
    modules: ['crypto_primitives'],
    selection: { modules: ['crypto_primitives'], profile: 'crypto_primitives' },
    artifactsDir: '../../..',
    files: [],
  }, (sdkManifestPath) => {
    assert.throws(
      () => buildConsumerManifest({ sdkManifestPath, moduleNames: ['crypto_primitives'], selectionName: 'crypto_primitives' }),
      /artifactsDir 不得指向仓库外/u,
    );
  });
});

test('临时 native-cpp 投影不得生成完整 consumer manifest', () => {
  withSdkManifest({
    deliverySurface: 'native-cpp',
    modules: ['platform'],
    files: [asset('modules/platform/c/include/ofsn_platform.h')],
  }, (sdkManifestPath) => {
    assert.throws(
      () => buildPlatformManifest(sdkManifestPath),
      /consumer manifest 只接受 full SDK 交付面.*native-cpp/u,
    );
  });
});

test('原 consumer getter 与 writer 仅按显式 artifactRoot 判断受管制品', () => {
  const moduleNames = loadModulesRegistry().sdkCompositions.ofstd.contractUnits;
  withSdkManifest({ modules: moduleNames, selection: { modules: moduleNames, profile: 'ofstd' }, files: [] }, (sdkManifestPath, tempDir) => {
    const artifactRoot = resolve(tempDir, '当前制品');
    const missingRoot = resolve(tempDir, '其他制品');
    mkdirSync(artifactRoot);
    mkdirSync(missingRoot);
    const options = { sdkManifestPath, moduleNames, selectionName: 'ofstd', releaseVersion: repositoryVersion, artifactRoot, generatedAt: '2026-10-07T00:00:00.000Z' };
    const pending = buildConsumerManifest(options);
    assert.equal(pending.packages.length, moduleNames.length + 2);
    const layout = resolveOfslOutputLayoutBinding({ sourceRoot: repoRoot });
    const artifactPrefix = `${relative(repoRoot, layout.paths.packages).replaceAll('\\', '/')}/`;
    for (const pkg of pending.packages) {
      assert.ok(pkg.artifact.path.startsWith(artifactPrefix), pkg.artifact.path);
      const fileName = pkg.artifact.path.slice(artifactPrefix.length);
      assert.match(fileName, /^[^/]+\.tgz$/u);
      writeFileSync(resolve(artifactRoot, fileName), `制品存在性夹具：${pkg.name}\n`, 'utf8');
    }
    const consumerDir = resolve(tempDir, 'consumer');
    const { manifest } = writeConsumerDelivery({ ...options, consumerDir });
    assert.deepEqual(JSON.parse(readFileSync(resolve(consumerDir, 'consumer-manifest.json'), 'utf8')), manifest);
    assert.deepEqual(manifest.packages.map(pkg => pkg.name), pending.packages.map(pkg => pkg.name));
    for (const pkg of manifest.packages) {
      assert.equal(pkg.artifact.exists, true, pkg.name);
      assert.ok(pkg.artifact.path.startsWith(artifactPrefix), pkg.artifact.path);
      assert.match(pkg.artifact.path.slice(artifactPrefix.length), /^[^/]+\.tgz$/u);
    }
    assert.doesNotMatch(JSON.stringify(manifest), /[a-z]:[\\/]/iu);
    const missing = buildConsumerManifest({ ...options, artifactRoot: missingRoot });
    assert.ok(missing.packages.every(pkg => pkg.artifact.exists === false), '不得从其他制品根回退取包');
    const implicit = buildConsumerManifest({ ...options, artifactRoot: undefined });
    for (const pkg of implicit.packages) assert.equal(pkg.artifact.exists, existsSync(resolve(repoRoot, pkg.artifact.path)));
    const removed = manifest.packages[0];
    rmSync(resolve(artifactRoot, removed.artifact.path.slice(artifactPrefix.length)));
    const afterRemoval = buildConsumerManifest(options);
    assert.equal(afterRemoval.packages[0].artifact.exists, false, '显式根中已消失的制品必须如实标记');
    assert.ok(afterRemoval.packages.slice(1).every(pkg => pkg.artifact.exists === true));
  });
});
