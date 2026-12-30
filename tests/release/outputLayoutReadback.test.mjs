import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, relative, resolve, sep } from 'node:path';
import test from 'node:test';

import { expectedArtifacts, validateOfstdArtifactManifest } from '../../scripts/release/lib/ofstd-artifacts.mjs';
import { collectManifestArtifacts } from '../../scripts/release/build-manifest.mjs';
import { buildCppIncludeDirs, buildCppSources } from '../../scripts/release/lib/cpp-instrumented-build.mjs';
import { FUZZ_CPP_SOURCES, resolveFuzzCompileInputs, runOfstdFuzz } from '../../scripts/release/ofstd-fuzz.mjs';
import { resolveOfstdWslSanitizerInputs } from '../../scripts/release/sanitizerOfstdCpp.mjs';
import { readCandidateFreshOfflineReceipt } from '../../scripts/release/lib/candidate-release-gates.mjs';
import { validateRootScope } from '../../scripts/release/lib/sdk-package-artifacts.mjs';
import { loadReceiptReferences, validateArtifactManifestReadback } from '../ofstd/release/check-artifact-readback.mjs';
import { validateCandidateReadbackRoots } from '../ofstd/release/check-sdk-packages.mjs';
import { buildFreshOfflineCandidateBinding, calculateExternalReceiptEvidence } from '../ofstd/release/fresh-offline-consumers-receipt.mjs';
import { CPP_SDK_SOURCE_MANIFEST_FORMAT } from '../../scripts/generator/lib/cpp-sdk-sharding.mjs';
import { repoRoot, sha256OfFile, writeCanonicalJson } from '../../scripts/release/lib/release-utils.mjs';
import {
  createOfslOutputLayoutEnvironment,
  OFSL_OUTPUT_LAYOUT_BINDING_ENV,
  resolveOfslLayoutPath,
  resolveOfslOutputLayout,
} from '../../scripts/lib/ofsl-output-layout.mjs';
import { resolveReleaseOutputLayout } from '../../scripts/release/lib/ofsl-release-layout.mjs';
import { REQUIRED_TOOL_VERSION_KEYS } from '../../scripts/release/lib/tool-versions.mjs';
import { expectedNativeArtifactSpecs, REQUIRED_NATIVE_RUNTIME_PLATFORMS } from '../../scripts/release/lib/native-artifacts.mjs';
import * as finalCandidate from '../migration/v2/runFinalCandidate.mjs';
import { findOfslPackage, loadOfslPackagePlan, ofslNpmDependencies } from '../../scripts/lib/ofsl-package-plan-loader.mjs';
import { readRepositoryVersion } from '../../scripts/lib/ofsl-contract-utils.mjs';

const sourceVersion = readRepositoryVersion();
const codegenKitVersion = JSON.parse(readFileSync(resolve(repoRoot, 'packages', 'codegen-kit', 'package.json'), 'utf8')).version;

function createFixture(prefix, sourceVersion = null) {
  const root = mkdtempSync(resolve(repoRoot, 'temp', `${prefix}-${process.pid}-`));
  writeFileSync(resolve(root, 'README.md'), '本目录由 outputLayoutReadback 测试独占，测试结束后清理。\n', 'utf8');
  const sourceRoot = sourceVersion ? root : repoRoot;
  if (sourceVersion) {
    const config = JSON.parse(readFileSync(resolve(repoRoot, 'openfsn.package.json'), 'utf8'));
    config.version = sourceVersion;
    config.extensions['openfsn.ofsl'].options.native.libraryGroups = [];
    for (const key of ['runtime', 'consumer-kit']) {
      const id = `support:${key}`;
      const overrides = config.extensions['openfsn.ofsl'].options.packages;
      overrides[id] = { ...overrides[id], version: sourceVersion };
      const path = `packages/ofsl-${key}/package.json`;
      writeJson(resolve(sourceRoot, path), { ...JSON.parse(readFileSync(resolve(repoRoot, path), 'utf8')), version: sourceVersion });
    }
    writeJson(resolve(sourceRoot, 'openfsn.package.json'), config);
    const registryPath = 'ofsl/registry/modules.json';
    writeJson(resolve(sourceRoot, registryPath), JSON.parse(readFileSync(resolve(repoRoot, registryPath), 'utf8')));
  }
  const candidateId = `ofsl-v2-${randomUUID()}`;
  const layout = resolveOfslOutputLayout({
    sourceRoot,
    outputBaseRoot: root,
    mode: 'release',
    candidateId,
  });
  return { root, sourceRoot, layout, candidateId };
}

async function withFixture(prefix, action, sourceVersion = null) {
  const fixture = createFixture(prefix, sourceVersion);
  try {
    return await action(fixture);
  } finally {
    rmSync(fixture.root, { recursive: true, force: true });
  }
}

function writeJson(path, value) {
  mkdirSync(resolve(path, '..'), { recursive: true });
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

function fixtureToolVersions() {
  return Object.fromEntries(REQUIRED_TOOL_VERSION_KEYS.map((key) => [key, {
    command: `test-${key}`,
    version: `1.0.0-${key}`,
    sourceDigest: 'b'.repeat(64),
    ...(key === 'emscripten' ? {
      path: 'C:/emsdk/emcc.exe',
      root: 'C:/emsdk',
      rootDigest: 'c'.repeat(64),
      emcc: { path: 'C:/emsdk/emcc.exe', version: '3.1.0', sourceDigest: 'd'.repeat(64) },
      emxx: { path: 'C:/emsdk/em++.exe', version: '3.1.0', sourceDigest: 'e'.repeat(64) },
      cmake: { path: 'C:/emsdk/Emscripten.cmake', sourceDigest: 'f'.repeat(64) },
    } : {}),
  }]));
}

test('无布局环境时生产入口仍解析配置默认目录与显式 CLI 布局', async () => {
  await withFixture('release-default-layout', ({ root, candidateId }) => {
    const configured = resolveReleaseOutputLayout({ sourceRoot: repoRoot, environment: {} });
    assert.ok(configured);

    const explicit = resolveReleaseOutputLayout({
      sourceRoot: repoRoot,
      outputRoot: root,
      args: ['--mode', 'release', '--candidate-id', candidateId],
      environment: {},
    });
    assert.equal(explicit.paths.outputBaseRoot, root);
    assert.equal(explicit.paths.mode, 'release');
    assert.equal(explicit.paths.candidateId, candidateId);
  });
});

test('无环境绑定时仍读取 SourceRoot 中自定义输出目录配置', async () => {
  await withFixture('release-custom-config', ({ root }) => {
    const sourceRoot = resolve(root, 'source');
    mkdirSync(sourceRoot, { recursive: true });
    const config = JSON.parse(readFileSync(resolve(repoRoot, 'openfsn.package.json'), 'utf8'));
    config.version = '2.0.0';
    config.directories.output.default = 'release-output';
    config.directories.output.archives = 'package-artifacts';
    config.directories.build.default = 'build-cache';
    config.directories.build.generated = 'generated-code';
    config.directories.build.sdk = 'consumer-sdk';
    config.directories.build.libraries = 'native-libraries';
    writeJson(resolve(sourceRoot, 'openfsn.package.json'), config);

    const layout = resolveReleaseOutputLayout({ sourceRoot, environment: {} });
    assert.equal(layout.paths.outputRoot, resolve(sourceRoot, 'release-output'));
    assert.equal(layout.paths.runRoot, resolve(sourceRoot, 'release-output', layout.paths.outputTarget, 'dev-2.0.0'));
    const cacheRoot = dirname(layout.paths.generated);
    assert.match(relative(resolve(sourceRoot, 'build-cache', layout.paths.outputTarget), cacheRoot), /^2\.0\.0-g[0-9a-f]{12}$/u);
    assert.equal(layout.paths.generated, resolve(cacheRoot, 'generated-code'));
    assert.equal(layout.paths.sdk, resolve(cacheRoot, 'consumer-sdk'));
    assert.equal(layout.paths.libraries, resolve(cacheRoot, 'native-libraries'));
    assert.equal(layout.paths.packages, resolve(sourceRoot, 'release-output', layout.paths.outputTarget, 'dev-2.0.0', 'package-artifacts'));
  });
});

test('artifact manifest readback 从candidate packages目录核验逻辑路径字节', async () => {
  await withFixture('artifact-manifest-readback-layout', ({ root, candidateId }) => {
    const sourceRoot = resolve(root, 'source');
    mkdirSync(sourceRoot, { recursive: true });
    writeJson(resolve(sourceRoot, 'openfsn.package.json'), JSON.parse(readFileSync(resolve(repoRoot, 'openfsn.package.json'), 'utf8')));
    const layout = resolveOfslOutputLayout({ sourceRoot, outputBaseRoot: root, mode: 'release', candidateId });
    const content = 'candidate package bytes\n';
    const artifactRoot = layout.paths.packages;
    const packagePath = resolve(artifactRoot, 'openfsn-ofstd-2.0.0.tgz');
    mkdirSync(artifactRoot, { recursive: true });
    writeFileSync(packagePath, content, 'utf8');
    const expected = [{
      path: 'dist/_artifacts/openfsn-ofstd-2.0.0.tgz',
      kind: 'package',
      module: 'ofstd',
      platform: 'any',
      arch: 'any',
    }];
    const toolVersions = fixtureToolVersions();
    const artifact = {
      ...expected[0],
      sha256: createHash('sha256').update(content).digest('hex'),
      sizeBytes: Buffer.byteLength(content),
    };
    const result = validateArtifactManifestReadback({
      rootDir: sourceRoot,
      outputRoot: root,
      layout,
      version: '2.0.0',
      sourceCommit: 'a'.repeat(40),
      toolVersions,
      actualToolVersions: toolVersions,
      expectedArtifacts: expected,
      manifest: {
        version: '2.0.0',
        module: 'ofstd',
        gitCommit: 'a'.repeat(40),
        toolVersions,
        artifacts: [artifact],
        sbom: [],
      },
    });
    assert.equal(result.status, 'GO', result.failures.join('\n'));
  });
});

test('native readback 保留各平台与host同名产物的独立路径和摘要', async () => {
  await withFixture('native-platform-readback', ({ root, candidateId }) => {
    const sourceRoot = resolve(root, 'source');
    mkdirSync(sourceRoot, { recursive: true });
    writeJson(resolve(sourceRoot, 'openfsn.package.json'), JSON.parse(readFileSync(resolve(repoRoot, 'openfsn.package.json'), 'utf8')));
    const layout = resolveOfslOutputLayout({ sourceRoot, outputBaseRoot: root, mode: 'release', candidateId });
    const platforms = REQUIRED_NATIVE_RUNTIME_PLATFORMS.filter(({ releasePlatform }) => ['win32-x64', 'linux-x64'].includes(releasePlatform));
    const platformSpecs = expectedNativeArtifactSpecs({ units: ['crypto_primitives'], requiredPlatforms: platforms });
    const sdkSources = platformSpecs.filter(({ path, role }) => role === 'cpp-sdk-source' && path.endsWith('/CryptoPrimitives.cpp'));
    const win32Library = platformSpecs.find(({ path, role }) => role === 'shared-library' && path.endsWith('/ofsl_crypto_primitives.dll'));
    const hostLibrary = expectedNativeArtifactSpecs({ units: ['crypto_primitives'], platform: 'win32', arch: 'x64' })
      .find(({ role }) => role === 'shared-library');
    const specs = [...sdkSources, win32Library, hostLibrary].map(({ path, kind, module, platform, arch }) => ({ path, kind, module, platform, arch }));
    assert.equal(sdkSources.length, 2);
    assert.ok(win32Library);
    assert.ok(hostLibrary);

    const contentByPath = new Map([
      [sdkSources[0].path, 'win32 sdk source bytes\n'],
      [sdkSources[1].path, 'linux sdk source bytes\n'],
      [win32Library.path, 'win32 release library bytes\n'],
      [hostLibrary.path, 'host library bytes\n'],
    ]);
    const artifacts = specs.map((spec) => {
      const physicalPath = resolveOfslLayoutPath(layout, spec.path);
      mkdirSync(resolve(physicalPath, '..'), { recursive: true });
      const content = contentByPath.get(spec.path);
      writeFileSync(physicalPath, content, 'utf8');
      return {
        ...spec,
        sha256: createHash('sha256').update(content).digest('hex'),
        sizeBytes: Buffer.byteLength(content),
      };
    });
    const nativeSdkArtifacts = artifacts.filter(({ path }) => path.endsWith('/CryptoPrimitives.cpp'));
    assert.equal(new Set(nativeSdkArtifacts.map(({ sha256 }) => sha256)).size, 2);
    assert.equal(new Set(nativeSdkArtifacts.map(({ path }) => resolveOfslLayoutPath(layout, path))).size, 2);
    assert.notEqual(
      resolveOfslLayoutPath(layout, win32Library.path),
      resolveOfslLayoutPath(layout, hostLibrary.path),
    );

    const toolVersions = fixtureToolVersions();
    const result = validateArtifactManifestReadback({
      rootDir: sourceRoot,
      outputRoot: root,
      layout,
      version: '2.0.0',
      sourceCommit: 'a'.repeat(40),
      toolVersions,
      actualToolVersions: toolVersions,
      expectedArtifacts: specs,
      optionalArtifacts: [],
      manifest: {
        version: '2.0.0',
        module: 'ofstd',
        gitCommit: 'a'.repeat(40),
        toolVersions,
        artifacts,
        sbom: [],
      },
    });
    assert.equal(result.status, 'GO', result.failures.join('\n'));
  });
});

test('SDK package readback 根必须绑定candidate packages与SDK目录', async () => {
  await withFixture('sdk-package-readback-layout', ({ root, layout, candidateId }) => {
    const artifactRoot = layout.paths.packages;
    const deliveryRoot = resolve(layout.paths.sdk, 'modules', 'ofstd');
    assert.doesNotThrow(() => validateCandidateReadbackRoots({
      root: repoRoot,
      outputRoot: root,
      artifactRoot,
      deliveryRoot,
      candidateId,
      expectedCommit: 'a'.repeat(40),
      layout,
    }));
    assert.throws(() => validateCandidateReadbackRoots({
      root: repoRoot,
      outputRoot: root,
      artifactRoot: resolve(root, 'dist', '_artifacts'),
      deliveryRoot: resolve(root, 'dist', 'sdk', 'modules', 'ofstd'),
      candidateId,
      expectedCommit: 'a'.repeat(40),
      layout,
    }), /layout|candidate/u);
  });
});

test('fresh/offline receipt候选绑定与磁盘重扫使用同一布局', async () => {
  await withFixture('fresh-offline-receipt-layout', ({ root, layout, candidateId }) => {
    const artifactRoot = layout.paths.packages;
    const deliveryRoot = resolve(layout.paths.sdk, 'modules', 'ofstd');
    const packagePath = resolve(artifactRoot, 'openfsn-ofstd-2.0.0.tgz');
    const deliveryPath = resolve(deliveryRoot, 'manifest.json');
    mkdirSync(artifactRoot, { recursive: true });
    mkdirSync(deliveryRoot, { recursive: true });
    writeFileSync(packagePath, 'package bytes', 'utf8');
    writeFileSync(deliveryPath, 'sdk manifest', 'utf8');
    const receiptOutput = resolve(root, 'reports', 'release', '2.0.0', 'ofstd-fresh-offline-consumers-receipt.json');
    const candidateBinding = buildFreshOfflineCandidateBinding({
      root: repoRoot,
      version: '2.0.0',
      candidateBinding: { candidateId, sourceCommit: 'a'.repeat(40), outputRoot: root },
      artifactRoot,
      deliveryRoot,
      receiptOutput,
      layout,
    });
    assert.equal(candidateBinding.artifactRoot, relative(repoRoot, artifactRoot).replaceAll('\\', '/'));
    assert.equal(candidateBinding.deliveryRoot, relative(repoRoot, deliveryRoot).replaceAll('\\', '/'));

    const evidence = calculateExternalReceiptEvidence({
      layout,
      receipt: {
        packageArtifacts: [{ path: 'openfsn-ofstd-2.0.0.tgz', sha256: sha256OfFile(packagePath), sizeBytes: statSync(packagePath).size }],
        deliveryFiles: [{ path: 'manifest.json', sha256: sha256OfFile(deliveryPath), bytes: statSync(deliveryPath).size }],
      },
    });
    assert.deepEqual(evidence.failures, []);
  });
});

test('当前候选 receipt 从 outputRoot reports 读回，不读取历史 Source temp receipt', async () => {
  await withFixture('release-receipt-discovery', ({ root, layout }) => {
    const sdk = { receiptType: 'sdk-package-receipt', status: 'GO', marker: 'candidate' };
    const fresh = { receiptType: 'fresh-offline-consumers-receipt', status: 'GO', marker: 'candidate' };
    writeJson(resolve(root, 'reports/release/2.0.0/audit_report.json'), {
      gates: [{ name: 'active-sdk', receipt: sdk }],
    });
    writeJson(resolve(root, 'reports/release/2.0.0/ofstd-fresh-offline-consumers-receipt.json'), fresh);

    const receipts = loadReceiptReferences('2.0.0', { outputRoot: root, layout });
    assert.deepEqual(receipts.sdk, sdk);
    assert.deepEqual(receipts.fresh, fresh);
    assert.deepEqual(receipts.receiptDiscoveryFailures, []);
  });
});

test('release manifest 保持逻辑 artifact key 并从 candidate layout 读取物理文件', async () => {
  await withFixture('release-manifest-layout', ({ root, layout }) => {
    const codegenPath = resolve(layout.paths.packages, `openfsn-codegen-kit-${codegenKitVersion}.tgz`);
    mkdirSync(layout.paths.packages, { recursive: true });
    writeFileSync(codegenPath, `codegen-kit-${codegenKitVersion} candidate bytes\n`, 'utf8');

    const expected = expectedArtifacts(sourceVersion, {
      moduleName: 'crypto',
      rootDir: repoRoot,
      outputRoot: root,
      deliveryRoot: resolve(layout.paths.sdk, 'modules', 'crypto'),
      layout,
    });
    assert.equal(expected.some(({ path }) => path === `dist/_artifacts/openfsn-codegen-kit-${codegenKitVersion}.tgz`), true);
    assert.equal(expected.some(({ path }) => path === 'dist/_artifacts/openfsn-codegen-kit-2.0.0.tgz'), false);

    assert.throws(() => collectManifestArtifacts(sourceVersion, {
      moduleName: 'crypto', outputRoot: root, layout,
    }), /必须显式指定 --delivery-root/u);
    assert.throws(() => collectManifestArtifacts(sourceVersion, {
      moduleName: 'crypto', outputRoot: root, deliveryRoot: 'dist/sdk/modules/crypto', layout,
    }), /--delivery-root 必须是绝对物理路径/u);
    const result = collectManifestArtifacts(sourceVersion, {
      moduleName: 'crypto',
      outputRoot: root,
      deliveryRoot: resolve(layout.paths.sdk, 'modules', 'crypto'),
      layout,
    });
    const codegen = result.artifacts.find(({ path }) => path === `dist/_artifacts/openfsn-codegen-kit-${codegenKitVersion}.tgz`);
    assert.ok(codegen);
    assert.equal(codegen.sha256, createHash('sha256').update(`codegen-kit-${codegenKitVersion} candidate bytes\n`).digest('hex'));
    assert.equal(codegen.sizeBytes, Buffer.byteLength(`codegen-kit-${codegenKitVersion} candidate bytes\n`));
    assert.equal(result.missing.includes(codegen.path), false);
    const cryptoVersion = findOfslPackage(loadOfslPackagePlan({ rootDir: repoRoot }), 'composition:crypto').version;
    assert.equal(result.missing.includes(`dist/_artifacts/openfsn-ofsl-crypto-${cryptoVersion}.tgz`), true);
    assert.deepEqual(result.artifacts.map(({ path }) => path), result.artifacts.map(({ path }) => path).sort((left, right) => left.localeCompare(right)));
    assert.deepEqual(result.unexpectedPackages, []);
    assert.equal(resolve(root, 'dist', '_artifacts', `openfsn-codegen-kit-${codegenKitVersion}.tgz`) === codegenPath, false);
  });
});

test('OFSL 产品版本不覆盖 codegen-kit 的独立包版本', () => {
  const paths = new Set(expectedArtifacts(sourceVersion).map(({ path }) => path));
  assert.equal(paths.has(`dist/_artifacts/openfsn-codegen-kit-${codegenKitVersion}.tgz`), true);
  assert.equal(paths.has('dist/_artifacts/openfsn-codegen-kit-2.0.0.tgz'), false);
});

test('OFSTD artifact readback 将逻辑 key 映射到 candidate packages 目录', async () => {
  await withFixture('ofstd-artifact-layout', ({ root, layout }) => {
    const path = `dist/_artifacts/openfsn-codegen-kit-${codegenKitVersion}.tgz`;
    const absolutePath = resolve(layout.paths.packages, `openfsn-codegen-kit-${codegenKitVersion}.tgz`);
    mkdirSync(layout.paths.packages, { recursive: true });
    writeFileSync(absolutePath, 'codegen-kit candidate bytes\n', 'utf8');
    const artifact = {
      path,
      kind: 'package',
      module: 'tooling',
      platform: 'any',
      arch: 'any',
      sha256: createHash('sha256').update('codegen-kit candidate bytes\n').digest('hex'),
      sizeBytes: statSync(absolutePath).size,
    };
    const failures = validateOfstdArtifactManifest({
      version: sourceVersion,
      module: 'ofstd',
      gitCommit: 'a'.repeat(40),
      toolVersions: {},
      artifacts: [artifact],
    }, {
      rootDir: repoRoot,
      outputRoot: root,
      deliveryRoot: resolve(layout.paths.sdk, 'modules', 'ofstd'),
      layout,
      verifyFiles: true,
    });
    assert.equal(failures.some((failure) => failure.startsWith('无法解析当前 OFSTD expected artifact owner：')), false);
    assert.equal(failures.some((failure) => failure.includes(`artifact 未登记或不是当前 OFSTD 预期产物：${path}`)), false);
    assert.equal(failures.some((failure) => failure.includes(path) && /sha256 与文件不一致|不可读取/u.test(failure)), false);
  });
});

test('SDK source root scope 不要求 Source/dist 存在', async () => {
  await withFixture('sdk-source-root', ({ root }) => {
    writeJson(resolve(root, 'package.json'), { name: '@openfsn/ofsl', version: '2.0.0' });
    writeJson(resolve(root, 'ofsl/registry/modules.json'), { modules: {} });
    writeJson(resolve(root, 'ofsl/registry/sdk-targets.json'), { targets: [] });
    const failures = validateRootScope({
      rootDir: root,
      spawn: (_command, _args, options) => ({ status: 0, stdout: `${options.cwd}\n`, stderr: '' }),
    });
    assert.deepEqual(failures, []);
  });
});

test('candidate fresh/offline receipt 从布局映射后的 packages 与 sdk 目录读回', async () => {
  await withFixture('fresh-offline-layout', async ({ root, sourceRoot, layout, candidateId }) => {
    const receiptModel = await import('../ofstd/release/fresh-offline-consumers-receipt.mjs');
    const checker = await import('../ofstd/release/check-fresh-offline-consumers.mjs');
    const artifactRoot = layout.paths.packages;
    const deliveryRoot = resolve(layout.paths.sdk, 'modules', 'ofstd');
    const receiptRelativePath = 'reports/release/2.0.0/ofstd-fresh-offline-consumers-receipt.json';
    const candidateManifest = { candidateId, sourceCommit: 'a'.repeat(40) };
    mkdirSync(artifactRoot, { recursive: true });
    mkdirSync(deliveryRoot, { recursive: true });
    const packagePath = resolve(artifactRoot, 'openfsn-ofstd-2.0.0.tgz');
    const deliveryPath = resolve(deliveryRoot, 'manifest.json');
    writeFileSync(packagePath, 'candidate-package-bytes', 'utf8');
    writeFileSync(deliveryPath, '{"candidate":true}\n', 'utf8');

    const candidateBinding = {
      candidateId,
      sourceCommit: candidateManifest.sourceCommit,
      outputRoot: relative(sourceRoot, root).replaceAll('\\', '/'),
      artifactRoot: relative(sourceRoot, artifactRoot).replaceAll('\\', '/'),
      deliveryRoot: relative(sourceRoot, deliveryRoot).replaceAll('\\', '/'),
    };
    const commandResults = checker.buildFreshOfflineCommands('2.0.0', deliveryRoot, {
      artifactRoot,
      candidateBinding: { ...candidateBinding, outputRoot: root },
    }).map((command) => ({ ...command, exitCode: 0, summary: 'candidate readback' }));
    // 布局读回使用包计划构造 model 观测，不代表真实安装或 smoke 验收。
    const packagePlan = loadOfslPackagePlan({ rootDir: sourceRoot });
    const composition = findOfslPackage(packagePlan, 'composition:ofstd');
    const packageIds = ['support:runtime', 'support:consumer-kit', composition.id,
      ...composition.units.map((unit) => `unit:${unit}`).filter((id) => packagePlan.packages[id].publish)];
    const packages = packageIds.map((id) => {
      const descriptor = findOfslPackage(packagePlan, id);
      const dependencies = ofslNpmDependencies(packagePlan, descriptor);
      return { name: descriptor.name, version: descriptor.version, dependencies,
        runtimeDependency: dependencies['@openfsn/ofsl-runtime'] ?? null };
    });
    const receipt = {
      receiptType: 'fresh-offline-consumers-receipt',
      status: 'GO',
      laneStatus: 'FRESH_OFFLINE_CONSUMER_RECEIPT',
      version: '2.0.0',
      module: 'ofstd',
      commit: candidateManifest.sourceCommit,
      finalCommit: candidateManifest.sourceCommit,
      sourceWorktreeStatus: '',
      finalWorktreeStatus: '',
      candidateBinding,
      commandResults,
      packages,
      packageArtifacts: [{
        name: '@openfsn/ofstd',
        path: 'openfsn-ofstd-2.0.0.tgz',
        sha256: sha256OfFile(relative(repoRoot, packagePath).replaceAll('\\', '/')),
        sizeBytes: statSync(packagePath).size,
      }],
      deliveryFiles: [{
        path: 'manifest.json',
        sha256: sha256OfFile(relative(repoRoot, deliveryPath).replaceAll('\\', '/')),
        bytes: statSync(deliveryPath).size,
      }],
    };
    Object.assign(receipt, receiptModel.calculateFreshOfflineReceiptDigests(receipt));
    writeCanonicalJson(receiptRelativePath, receipt, { rootDir: root, exclusive: true });

    const readback = readCandidateFreshOfflineReceipt({
      version: '2.0.0',
      candidateManifest,
      outputRoot: root,
      layout,
      root: sourceRoot,
    });
    assert.equal(readback.receipt.receiptDigest, receipt.receiptDigest);
    assert.equal(readback.candidateBinding.artifactRoot, candidateBinding.artifactRoot);
    for (const [packageObservations, failure] of [
      [[], /缺少 package metadata smoke/u],
      [packages.map((pkg, index) => index === 0 ? { ...pkg, version: '99.0.0' } : pkg), /package metadata version/u],
      [packages.map((pkg) => pkg.name === composition.name
        ? { ...pkg, dependencies: { '@openfsn/ofsl-runtime': '^99.0.0' }, runtimeDependency: '^99.0.0' } : pkg), /package metadata dependency/u],
    ]) {
      const invalidReceipt = { ...receipt, packages: packageObservations };
      Object.assign(invalidReceipt, receiptModel.calculateFreshOfflineReceiptDigests(invalidReceipt));
      writeCanonicalJson(receiptRelativePath, invalidReceipt, { rootDir: root });
      assert.throws(() => readCandidateFreshOfflineReceipt({
        version: '2.0.0', candidateManifest, outputRoot: root, layout, root: sourceRoot,
      }), failure);
    }
  }, '2.0.0');
});

test('C++ 插桩源与 Botan include 从 candidate generated/build 路径解析', async () => {
  await withFixture('cpp-instrumented-layout', ({ layout }) => {
    const sdkRoot = resolve(layout.paths.generated, 'cpp_sdk', 'crypto_primitives');
    const sdkSources = ['CryptoPrimitives.cpp', ...Array.from({ length: 47 }, (_, index) => `CryptoPrimitives.part-${String(index).padStart(3, '0')}.cpp`)];
    mkdirSync(sdkRoot, { recursive: true });
    for (const source of sdkSources) writeFileSync(resolve(sdkRoot, source), 'namespace {}\n', 'utf8');
    writeJson(resolve(sdkRoot, 'CryptoPrimitives.sources.json'), {
      format: CPP_SDK_SOURCE_MANIFEST_FORMAT,
      module: 'crypto_primitives',
      surface: 'CryptoPrimitives',
      sources: sdkSources,
      privateSupport: [],
    });

    const generatedCapi = resolve(layout.paths.generated, 'cpp', 'crypto_primitives', 'crypto_primitives_c_api.cpp');
    const sources = buildCppSources('crypto_primitives', 'tests/crypto/native/cpp_core_suite.cpp', { layout });
    assert.equal(sources.includes(generatedCapi), true);
    assert.equal(sources.some((source) => source.startsWith(`${sdkRoot}${sep}`)), true);
    const backend = resolve(layout.paths.build, 'web-wasm32', layout.paths.version, 'wasm-test', 'third_party', 'botan', 'botan.lib');
    const includeDir = resolve(dirname(backend), 'build', 'include', 'public');
    mkdirSync(includeDir, { recursive: true });
    const includes = buildCppIncludeDirs('crypto_primitives', { layout, cryptoBackendLib: backend });
    assert.equal(includes.includes(includeDir), true);
    assert.equal(includes.some((entry) => entry.replaceAll('\\', '/').includes('build/cmake/')), false);
  });
});

test('OFSTD 生成输入无 binding 时按 package config development runRoot 解析', () => {
  const configuredLayout = resolveReleaseOutputLayout({ sourceRoot: repoRoot, environment: {} });
  assert.equal(configuredLayout.paths.mode, 'development');
  assert.equal(configuredLayout.paths.runRoot, resolve(repoRoot, 'dist', configuredLayout.paths.outputTarget, `dev-${readRepositoryVersion()}`));

  const fuzzInputs = resolveFuzzCompileInputs(null, {});
  const fuzzCapi = resolve(configuredLayout.paths.generated, 'cpp', 'binary', 'binary_c_api.cpp');
  const fuzzSdk = resolve(configuredLayout.paths.generated, 'cpp_sdk', 'memory_buffer', 'MemoryBuffer.cpp');
  assert.equal(fuzzInputs.sources.includes(fuzzCapi), true, `fuzz 必须读取配置 runRoot 下的 C API：${fuzzCapi}`);
  assert.equal(fuzzInputs.sources.includes(fuzzSdk), true, `fuzz 必须读取配置 runRoot 下的 SDK：${fuzzSdk}`);
  assert.equal(fuzzInputs.includeArgs.includes(`-I${resolve(configuredLayout.paths.generated, 'cpp', 'memory_buffer')}`), true);
  assert.equal(fuzzInputs.includeArgs.includes(`-I${resolve(configuredLayout.paths.generated, 'cpp_sdk', 'memory_buffer')}`), true);
  assert.equal(fuzzInputs.sources.some((path) => path.startsWith('dist/')), false);
  assert.equal(fuzzInputs.includeArgs.some((argument) => argument.startsWith('-Idist/')), false);

  const sanitizerInputs = resolveOfstdWslSanitizerInputs(null, {});
  const sanitizerCapi = resolve(configuredLayout.paths.generated, 'cpp', 'memory_buffer', 'memory_buffer_c_api.cpp');
  const sanitizerSdk = resolve(configuredLayout.paths.generated, 'cpp_sdk', 'memory_buffer', 'MemoryBuffer.cpp');
  assert.equal(sanitizerInputs.sources.includes(sanitizerCapi), true, `WSL sanitizer 必须读取配置 runRoot 下的 C API：${sanitizerCapi}`);
  assert.equal(sanitizerInputs.sources.includes(sanitizerSdk), true, `WSL sanitizer 必须读取配置 runRoot 下的 SDK：${sanitizerSdk}`);
  assert.equal(sanitizerInputs.includeArgs.includes(`-I${resolve(configuredLayout.paths.generated, 'cpp', 'memory_buffer')}`), true);
  assert.equal(sanitizerInputs.includeArgs.includes(`-I${resolve(configuredLayout.paths.generated, 'cpp_sdk', 'memory_buffer')}`), true);
  assert.equal(sanitizerInputs.sources.some((path) => path.startsWith('dist/')), false);
  assert.equal(sanitizerInputs.includeArgs.some((argument) => argument.startsWith('-Idist/')), false);
});

test('OFSTD fuzz 插桩输入与 generated include 从 candidate layout 选择', async () => {
  await withFixture('ofstd-fuzz-candidate-layout', async ({ root, layout }) => {
    const generatedRoot = layout.paths.generated;
    const generatedInputs = FUZZ_CPP_SOURCES.filter((path) => path.startsWith('dist/'))
      .map((path) => resolve(generatedRoot, ...path.slice('dist/'.length).split('/')));
    for (const path of generatedInputs) {
      mkdirSync(resolve(path, '..'), { recursive: true });
      writeFileSync(path, 'namespace { int candidateFixture() { return 0; } }\n', 'utf8');
    }

    const compileLog = resolve(root, 'fuzz-compile-argv.jsonl');
    const fakeCompiler = resolve(root, 'fake-emxx.mjs');
    writeFileSync(fakeCompiler, [
      "import { appendFileSync, writeFileSync } from 'node:fs';",
      'const args = process.argv.slice(2);',
      "const outputIndex = args.indexOf('-o');",
      "if (outputIndex < 0 || !args[outputIndex + 1]) throw new Error('缺少输出路径');",
      `appendFileSync(${JSON.stringify(compileLog)}, JSON.stringify(args) + '\\n');`,
      "writeFileSync(args[outputIndex + 1], 'console.log(\"OFSTD_FUZZ seed=1 iterations=1 corpus=1 maxInputBytes=1 digest=abc failures=0\");\\n', 'utf8');",
      '',
    ].join('\n'), 'utf8');

    const expectedGeneratedIncludes = [
      resolve(generatedRoot, 'cpp_sdk', 'memory_buffer'),
      resolve(generatedRoot, 'cpp', 'memory_buffer'),
    ].map((path) => `-I${path}`);
    const previousBinding = process.env[OFSL_OUTPUT_LAYOUT_BINDING_ENV];
    process.env[OFSL_OUTPUT_LAYOUT_BINDING_ENV] = createOfslOutputLayoutEnvironment(layout)[OFSL_OUTPUT_LAYOUT_BINDING_ENV];
    try {
      const result = await runOfstdFuzz({
        sanitizer: 'asan-ubsan',
        toolchainOverride: {
          available: true,
          emxx: process.execPath,
          emxxPrefixArgs: [fakeCompiler],
          node: process.execPath,
          env: { ...process.env },
        },
      });
      assert.equal(result.status, 'passed', result.summary);
      const commands = readFileSync(compileLog, 'utf8').trim().split(/\r?\n/).map((line) => JSON.parse(line));
      const compiles = commands.filter((args) => args.includes('-c'));
      const links = commands.filter((args) => !args.includes('-c'));
      const inputs = resolveFuzzCompileInputs(layout);
      assert.equal(compiles.length, inputs.sources.length, `原 ${inputs.sources.length} 个 TU 必须各编译一次`);
      assert.deepEqual(compiles.map((args) => args[args.indexOf('-c') + 1]).sort(), [...inputs.sources].sort());
      assert.equal(links.length, 1, '全部对象仅链接一次');
      const cxxOnlyFlags = ['-std=c++20', '-fexceptions', '-sDISABLE_EXCEPTION_CATCHING=0'];
      const sharedFlags = ['-fsanitize=address,undefined', '-fno-sanitize-recover=all', '-O1', '-g'];
      const isCCompile = (args) => args.includes('-c') && args[args.indexOf('-c') + 1].endsWith('.c');
      assert.ok(compiles.some(isCCompile), 'fuzz 输入须包含静态 C 依赖 TU');
      for (const args of commands) {
        for (const flag of sharedFlags) assert.ok(args.includes(flag), `编译与链接必须保留 ${flag}`);
        if (isCCompile(args)) {
          // C TU 按 C11 编译且不得混入仅 C++ 有效的标志。
          assert.ok(args.includes('-x') && args[args.indexOf('-x') + 1] === 'c', 'C TU 必须显式 -x c');
          assert.ok(args.includes('-std=gnu11'), 'C TU 必须使用 -std=gnu11');
          for (const flag of cxxOnlyFlags) assert.equal(args.includes(flag), false, `C TU 不得携带 ${flag}`);
        } else {
          for (const flag of cxxOnlyFlags) assert.ok(args.includes(flag), `C++ 编译与链接必须保留 ${flag}`);
        }
        assert.equal(FUZZ_CPP_SOURCES.filter((path) => path.startsWith('dist/')).some((path) => args.includes(path)), false);
        assert.equal(args.some((argument) => argument.startsWith('-Idist/')), false, '不得使用旧 Source 生成目录');
      }
      for (const args of compiles) {
        for (const includePath of [...inputs.includeArgs, ...expectedGeneratedIncludes]) {
          assert.ok(args.includes(includePath), `每个 TU 必须使用原 include：${includePath}`);
        }
      }
      const link = links[0];
      for (const flag of ['-sALLOW_MEMORY_GROWTH=0', '-sINITIAL_MEMORY=134217728', '-sEXIT_RUNTIME=1']) {
        assert.ok(link.includes(flag), `最终链接必须保留 ${flag}`);
      }
      const outputs = new Map(compiles.map((args) => [args[args.indexOf('-c') + 1], args[args.indexOf('-o') + 1]]));
      assert.deepEqual(link.filter((arg) => /tu-\d{3}\.o$/.test(arg)), inputs.sources.map((source) => outputs.get(source)));
      assert.match(link[link.indexOf('-o') + 1], /ofstd-fuzz\.js$/);
    } finally {
      if (previousBinding === undefined) delete process.env[OFSL_OUTPUT_LAYOUT_BINDING_ENV];
      else process.env[OFSL_OUTPUT_LAYOUT_BINDING_ENV] = previousBinding;
    }
  });
});

test('OFSTD WSL sanitizer 的 MemoryBuffer C API、C++ SDK 与 include 从 candidate layout 选择', async () => {
  await withFixture('ofstd-wsl-sanitizer-layout', ({ layout }) => {
    const generatedRoot = layout.paths.generated;
    const memoryCapi = resolve(generatedRoot, 'cpp', 'memory_buffer', 'memory_buffer_c_api.cpp');
    const memorySdk = resolve(generatedRoot, 'cpp_sdk', 'memory_buffer', 'MemoryBuffer.cpp');
    mkdirSync(resolve(memoryCapi, '..'), { recursive: true });
    mkdirSync(resolve(memorySdk, '..'), { recursive: true });
    writeFileSync(memoryCapi, 'extern "C" int ofsn_memory_buffer_fixture(void) { return 0; }\n', 'utf8');
    writeFileSync(memorySdk, 'namespace ofsl { int memoryBufferFixture() { return 0; } }\n', 'utf8');

    const inputs = resolveOfstdWslSanitizerInputs(layout);
    assert.equal(existsSync(memoryCapi), true);
    assert.equal(existsSync(memorySdk), true);
    assert.equal(inputs.sources.includes(memoryCapi), true, `WSL sanitizer 必须读取候选 C API：${memoryCapi}`);
    assert.equal(inputs.sources.includes(memorySdk), true, `WSL sanitizer 必须读取候选 C++ SDK：${memorySdk}`);
    assert.equal(inputs.includeArgs.includes(`-I${resolve(generatedRoot, 'cpp', 'memory_buffer')}`), true);
    assert.equal(inputs.includeArgs.includes(`-I${resolve(generatedRoot, 'cpp_sdk', 'memory_buffer')}`), true);
    assert.equal(inputs.sources.includes('dist/cpp/memory_buffer/memory_buffer_c_api.cpp'), false);
    assert.equal(inputs.sources.includes('dist/cpp_sdk/memory_buffer/MemoryBuffer.cpp'), false);
    assert.equal(inputs.includeArgs.some((argument) => argument.startsWith('-Idist/')), false);
    assert.equal(inputs.sources.includes('cpp/core/memory_buffer/memory_buffer_core.cpp'), true, '手写 MemoryBuffer Core 必须保持 Source 路径');
    assert.equal(inputs.sources.includes('tests/ofstd/native/atomic_synchronization_core_test.cpp'), true);
  });
});

test('final candidate artifact digest 收集 candidate packages 与 sdk 物理目录', async () => {
  await withFixture('final-candidate-layout', ({ root, layout }) => {
    const collect = finalCandidate.collectFinalCandidateArtifactDigestMap;
    assert.equal(typeof collect, 'function');
    const packagePath = resolve(layout.paths.packages, 'openfsn-ofstd-2.0.0.tgz');
    const sdkPath = resolve(layout.paths.sdk, 'modules', 'ofstd', 'manifest.json');
    const reportPath = resolve(root, 'reports', 'release', '2.0.0', 'audit_report.json');
    for (const [path, value] of [[packagePath, 'package'], [sdkPath, 'sdk'], [reportPath, 'report']]) {
      mkdirSync(resolve(path, '..'), { recursive: true });
      writeFileSync(path, value, 'utf8');
    }

    const digests = collect({ outputRoot: root, layout, version: '2.0.0' });
    assert.equal(Object.keys(digests).length, 3);
    assert.equal(Object.hasOwn(digests, 'dist/_artifacts/openfsn-ofstd-2.0.0.tgz'), true);
    assert.equal(Object.hasOwn(digests, 'dist/sdk/modules/ofstd/manifest.json'), true);
  });
});
