import assert from 'node:assert/strict';
import { gunzipSync } from 'node:zlib';
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import test from 'node:test';

import { buildConsumerManifest } from '../../scripts/sdk/build-consumer-manifest.mjs';
import { moduleCommandGates } from '../../scripts/release/build-audit-report.mjs';
import { cleanCodegenKitArtifacts, packCodegenKit, publishCodegenKitArchive } from '../../scripts/tooling/pack-codegen-kit.mjs';
import { OFSTD_EVIDENCE_COMMANDS } from '../../tests/ofstd/check-full-acceptance.mjs';
import { generatedOutputPaths, normalizeWorktreeStatus } from '../../tests/ofstd/check-full-acceptance.mjs';
import { ofstdReleaseUnits } from '../../scripts/release/module-profiles.mjs';
import { resolveConsumerManifestModuleNames } from '../../scripts/sdk/materialize-delivery.mjs';
import { resolveOfslOutputLayout } from '../../scripts/lib/ofsl-output-layout.mjs';
import { cleanupRepoTempDir, mkRepoTempDir } from '../framework/temp-root.mjs';
import { findOfslPackage, loadOfslPackagePlan } from '../../scripts/lib/ofsl-package-plan-loader.mjs';

const repoRoot = resolve(import.meta.dirname, '..', '..');
const releaseVersion = '0.8.0';
const sourcePackagePlan = loadOfslPackagePlan({ rootDir: repoRoot });

test('OFSTD active-sdk gate 必须把同一 release version 传给唯一 SDK package checker', () => {
  const packageGate = moduleCommandGates('ofstd', releaseVersion)
    .find((gate) => gate.name === 'active-sdk');
  assert.deepEqual(packageGate?.steps, [{
    path: 'tests/ofstd/release/check-sdk-packages.mjs',
    args: ['--version', releaseVersion, '--module', 'ofstd', '--delivery-root', 'temp/delivery-candidates/0.8.0/ofstd'],
  }]);
});

test('pack、codegen、materialize 必须提供 temporary package version override 的受控恢复路径', () => {
  for (const path of [
    'scripts/sdk/pack.mjs',
    'scripts/tooling/pack-codegen-kit.mjs',
    'scripts/sdk/materialize-delivery.mjs',
  ]) {
    const source = readFileSync(resolve(repoRoot, path), 'utf8');
    assert.match(source, /releaseVersion|release-version/, `${path} 缺少 release version 入口`);
  }

  const packSource = readFileSync(resolve(repoRoot, 'scripts/sdk/pack.mjs'), 'utf8');
  const codegenSource = readFileSync(resolve(repoRoot, 'scripts/tooling/pack-codegen-kit.mjs'), 'utf8');
  const versionHelperSource = readFileSync(resolve(repoRoot, 'scripts/sdk/sdk-packages.mjs'), 'utf8');
  assert.match(packSource, /withTemporaryPackageVersions/, 'SDK pack 必须复用临时版本覆盖 helper');
  assert.doesNotMatch(codegenSource, /withTemporaryPackageVersions/, '独立 tooling 包不得随产品 release-version 临时改版');
  assert.match(codegenSource, /必须保持自身 package\.json 版本/u, 'codegen pack 必须拒绝产品版本覆盖');
  assert.match(codegenSource, /resolveProjectNpmCacheEnvironment/, 'codegen pack 必须强制使用项目内 npm cache');
  assert.match(versionHelperSource, /restoreTemporaryPackageJsonSnapshots/, '临时版本覆盖 helper 必须恢复 package.json 快照');
  assert.match(versionHelperSource, /operationFailure[\s\S]*restoreFailure/, '临时版本覆盖 helper 必须同时保留操作与恢复失败');
});

test('OFSTD pack 必须按唯一 composition units 调用现有 generator，不得混入普通模块输出', () => {
  const source = readFileSync(resolve(repoRoot, 'scripts/sdk/pack.mjs'), 'utf8');
  assert.match(source, /generate-from-idl\.mjs --modules \$\{moduleNames\.join\(','\)\}/);
  assert.doesNotMatch(source, /generate-from-idl\.mjs --all-modules/);
});

test('consumer manifest 按 Source 包计划的独立版本生成 package artifact 引用', () => {
  const tempDir = resolve(repoRoot, 'temp', `ofstd-release-version-${process.pid}`);
  const sdkManifestPath = resolve(tempDir, 'manifest.json');
  try {
    mkdirSync(tempDir, { recursive: true });
    writeFileSync(sdkManifestPath, JSON.stringify({ modules: ['foundation'], files: [] }), 'utf8');
    const manifest = buildConsumerManifest({
      sdkManifestPath,
      moduleNames: ['foundation'],
      releaseVersion: sourcePackagePlan.suiteVersion,
    });
    const npmPackages = manifest.packages.filter((pkg) => pkg.kind === 'npm');
    assert.ok(npmPackages.length > 0);
    for (const pkg of npmPackages) {
      const expectedVersion = findOfslPackage(sourcePackagePlan, pkg.name).version;
      assert.equal(pkg.version, expectedVersion, `${pkg.name} package version 未绑定独立版本`);
      assert.ok(pkg.artifact?.path.endsWith(`-${expectedVersion}.tgz`));
    }
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test('OFSTD consumer manifest 只允许 composition units，不能吸收独立 profile', () => {
  const ofstdUnits = ofstdReleaseUnits();
  const modules = resolveConsumerManifestModuleNames({
    activeModuleNames: ofstdUnits,
    materializedModuleNames: [...ofstdUnits, 'crypto', 'filesystem', 'logger'],
    profileName: 'ofstd',
  });

  assert.deepEqual(modules, ofstdUnits);
  assert.equal(modules.length, 11);
  for (const independentProfile of ['crypto', 'filesystem', 'logger']) {
    assert.equal(modules.includes(independentProfile), false);
  }
});

test('OFSTD consumer manifest 的 package 集合也不吸收独立 profile', () => {
  const tempDir = resolve(repoRoot, 'temp', `ofstd-consumer-composition-${process.pid}`);
  const sdkManifestPath = resolve(tempDir, 'manifest.json');
  try {
    mkdirSync(tempDir, { recursive: true });
    writeFileSync(sdkManifestPath, JSON.stringify({ modules: ofstdReleaseUnits(), files: [] }), 'utf8');
    const manifest = buildConsumerManifest({
      sdkManifestPath,
      moduleNames: ofstdReleaseUnits(),
      releaseVersion: sourcePackagePlan.suiteVersion,
    });

    assert.deepEqual(manifest.modules.map(({ id }) => id), ofstdReleaseUnits());
    assert.ok(manifest.packages.some(({ name }) => name === '@openfsn/ofstd'));
    for (const independentProfile of ['crypto', 'filesystem', 'logger']) {
      assert.equal(
        manifest.packages.some(({ name }) => name === `@openfsn/ofsl-${independentProfile}`),
        false,
      );
    }
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test('独立 profile 的 consumer manifest 只绑定当前精确选择，不吸收兄弟模块', () => {
  const materializedModuleNames = ['crypto', 'filesystem', 'logger'];
  assert.deepEqual(
    resolveConsumerManifestModuleNames({
      activeModuleNames: ['crypto'],
      materializedModuleNames,
      profileName: 'crypto',
    }),
    ['crypto'],
  );
});

test('独立 crypto profile 仍生成自身 consumer package', () => {
  const tempDir = resolve(repoRoot, 'temp', `crypto-consumer-profile-${process.pid}`);
  const sdkManifestPath = resolve(tempDir, 'manifest.json');
  try {
    mkdirSync(tempDir, { recursive: true });
    writeFileSync(sdkManifestPath, JSON.stringify({ modules: ['crypto'], files: [] }), 'utf8');
    const manifest = buildConsumerManifest({
      sdkManifestPath,
      moduleNames: ['crypto'],
      releaseVersion: sourcePackagePlan.suiteVersion,
    });

    assert.deepEqual(manifest.modules.map(({ id }) => id), ['crypto']);
    assert.ok(manifest.packages.some(({ name }) => name === '@openfsn/ofsl-crypto'));
    assert.equal(manifest.packages.some(({ name }) => name === '@openfsn/ofstd'), false);
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test('codegen archive 发布必须复用相同字节并拒绝覆盖冲突制品', async () => {
  const tempDir = mkRepoTempDir(repoRoot, ['tests', 'release'], 'codegen-archive-publication');
  const stagingDir = resolve(tempDir, 'staging');
  const artifactDir = resolve(tempDir, 'artifacts');
  const sameArchiveName = 'openfsn-codegen-kit-1.2.3.tgz';
  const existingSource = resolve(stagingDir, sameArchiveName);
  const existingTarget = resolve(artifactDir, sameArchiveName);
  const originalBytes = Buffer.from('受保护的归档字节');
  try {
    writeFileSync(resolve(tempDir, 'README.md'), '本目录由 codegen archive publication 测试本轮创建，可安全清理。\n', 'utf8');
    mkdirSync(stagingDir, { recursive: true });
    mkdirSync(artifactDir, { recursive: true });
    writeFileSync(existingSource, originalBytes);
    writeFileSync(existingTarget, originalBytes);

    const targetMtime = statSync(existingTarget).mtimeMs;
    assert.equal(publishCodegenKitArchive(existingSource, existingTarget), existingTarget);
    assert.deepEqual(readFileSync(existingTarget), originalBytes);
    assert.equal(statSync(existingTarget).mtimeMs, targetMtime, '相同字节的既有制品不得被重写');
    assert.equal(existsSync(existingSource), true, '相同制品分支应将 staging 清理留给调用方');

    writeFileSync(existingSource, '不同归档字节');
    assert.throws(() => publishCodegenKitArchive(existingSource, existingTarget), /拒绝覆盖已有/u);
    assert.deepEqual(readFileSync(existingTarget), originalBytes, '冲突时必须保留既有制品字节');
    assert.equal(existsSync(existingSource), true, '冲突时必须保留 staging 输入以便诊断');

    const freshArchiveName = 'openfsn-codegen-kit-1.2.4.tgz';
    const freshSource = resolve(stagingDir, freshArchiveName);
    const freshTarget = resolve(artifactDir, freshArchiveName);
    const freshBytes = Buffer.from('新制品字节');
    writeFileSync(freshSource, freshBytes);
    assert.equal(publishCodegenKitArchive(freshSource, freshTarget), freshTarget);
    assert.deepEqual(readFileSync(freshTarget), freshBytes);
    assert.equal(existsSync(freshSource), false, '新制品发布后 staging 链接应收口');

    assert.throws(
      () => publishCodegenKitArchive(existingSource, resolve(repoRoot, 'dist', '_artifacts', 'openfsn-codegen-kit-0.8.0.tgz')),
      /历史 release manifest/u,
      'release manifest 引用的历史 canonical 归档必须拒绝重建，即使目标文件缺失',
    );
  } finally {
    cleanupRepoTempDir(repoRoot, tempDir);
  }
});

test('codegen package 固定使用自身 package.json 版本并拒绝产品 releaseVersion', () => {
  const sourcePath = resolve(repoRoot, 'packages/codegen-kit/package.json');
  const sourceBefore = readFileSync(sourcePath, 'utf8');
  const packageVersion = JSON.parse(sourceBefore).version;
  const conflictingVersion = packageVersion === '1.2.3' ? '1.2.4' : '1.2.3';
  const tempDir = mkRepoTempDir(repoRoot, ['tests', 'release'], 'codegen-pack-integration');
  const artifactDir = resolve(tempDir, 'artifacts');
  const previousArtifactDir = process.env.OPENFSN_CODEGEN_KIT_ARTIFACT_DIR;
  try {
    writeFileSync(resolve(tempDir, 'README.md'), '本目录由 codegen pack 集成测试本轮创建，可安全清理。\n', 'utf8');
    mkdirSync(artifactDir, { recursive: true });
    process.env.OPENFSN_CODEGEN_KIT_ARTIFACT_DIR = relative(repoRoot, artifactDir);
    const defaultArtifactPath = packCodegenKit();
    const defaultPackageJson = JSON.parse(readTarMember(defaultArtifactPath, 'package/package.json'));
    assert.equal(defaultPackageJson.version, packageVersion);
    assert.match(defaultArtifactPath.replaceAll('\\', '/'), new RegExp(`openfsn-codegen-kit-${packageVersion}\\.tgz$`));

    assert.throws(
      () => packCodegenKit({ releaseVersion: conflictingVersion }),
      /必须保持自身 package\.json 版本/u,
    );
    const explicitArtifactPath = packCodegenKit({ releaseVersion: packageVersion });
    const explicitPackageJson = JSON.parse(readTarMember(explicitArtifactPath, 'package/package.json'));
    assert.equal(explicitPackageJson.version, packageVersion);
    assert.equal(explicitArtifactPath, defaultArtifactPath);

    const outputRoot = resolve(tempDir, 'bound-output');
    mkdirSync(outputRoot);
    writeFileSync(resolve(outputRoot, 'README.md'), '本目录由 codegen pack 集成测试本轮创建，用作显式 output-root 绑定夹具，可安全清理。\n', 'utf8');
    const isolatedEnvironment = { ...process.env };
    delete isolatedEnvironment.OPENFSN_OFSL_OUTPUT_LAYOUT;
    const boundArtifactPath = packCodegenKit({ args: ['--output-root', outputRoot], environment: isolatedEnvironment });
    const expectedArtifactPath = resolve(
      resolveOfslOutputLayout({ sourceRoot: repoRoot, outputBaseRoot: outputRoot }).paths.packages,
      `openfsn-codegen-kit-${packageVersion}.tgz`,
    );
    assert.equal(boundArtifactPath, expectedArtifactPath, '显式 output-root 必须把默认制品目录映射到版本化 package root');
  } finally {
    try {
      cleanupRepoTempDir(repoRoot, tempDir);
    } finally {
      if (previousArtifactDir === undefined) delete process.env.OPENFSN_CODEGEN_KIT_ARTIFACT_DIR;
      else process.env.OPENFSN_CODEGEN_KIT_ARTIFACT_DIR = previousArtifactDir;
      assert.equal(readFileSync(sourcePath, 'utf8'), sourceBefore);
    }
  }
});

test('codegen artifact cleaner 仅清理显式 temp 隔离目录', () => {
  const tempDir = mkRepoTempDir(repoRoot, ['tests', 'release'], 'codegen-artifact-cleaner');
  const artifactDir = resolve(tempDir, 'artifacts');
  const stalePath = resolve(artifactDir, 'openfsn-codegen-kit-0.7.0.tgz');
  const unrelatedPath = resolve(artifactDir, 'openfsn-unrelated-0.7.0.tgz');
  try {
    writeFileSync(resolve(tempDir, 'README.md'), '本目录由 codegen artifact cleaner 测试本轮创建，可安全清理。\n', 'utf8');
    mkdirSync(artifactDir, { recursive: true });
    writeFileSync(stalePath, 'stale codegen artifact', 'utf8');
    writeFileSync(unrelatedPath, 'unrelated artifact', 'utf8');
    assert.deepEqual(cleanCodegenKitArtifacts(artifactDir), ['openfsn-codegen-kit-0.7.0.tgz']);
    assert.equal(existsSync(stalePath), false, '旧 codegen artifact 必须被精确清理');
    assert.equal(existsSync(unrelatedPath), true, '非 codegen artifact 不得被误删');
    assert.throws(() => cleanCodegenKitArtifacts(resolve(repoRoot, 'dist', '_artifacts')));
  } finally {
    cleanupRepoTempDir(repoRoot, tempDir);
  }
});

test('OFSTD L7 evidence 必须显式绑定 formal release version', () => {
  const l7 = OFSTD_EVIDENCE_COMMANDS.find((command) => command.level === 'L7' && command.path.endsWith('check-fresh-offline.mjs'));
  assert.ok(l7);
  assert.deepEqual(l7.args, ['--release-version', releaseVersion]);
});

test('generated-output allowlist 必须登记 release profile 的精确 dist 叶路径而非 dist/**', () => {
  const allowed = new Set(generatedOutputPaths(releaseVersion));
  for (const path of [
    'dist/cpp/numeric/numeric_c_api.cpp',
    'dist/cpp_sdk/foundation/Foundation.hpp',
    'dist/ts/foundation/Foundation.ts',
    'dist/ts/foundation/Foundation.js',
    'dist/ts/foundation/Foundation.d.ts',
    'dist/wasm/foundation/foundation.wasm',
    'dist/wasm/foundation/foundation.js',
    'dist/wasm/foundation/exports.cmake',
    'dist/_artifacts/openfsn-ofstd-0.8.0.tgz',
  ]) {
    assert.equal(allowed.has(path), true, `缺少已登记 release output：${path}`);
  }
  for (const moduleName of ofstdReleaseUnits()) {
    for (const suffix of [`${moduleName}.wasm`, `${moduleName}.wasm.js`]) {
      assert.equal(allowed.has(`dist/ts/${moduleName}/${suffix}`), true, `缺少 copied WASM output：${moduleName}/${suffix}`);
    }
  }
  assert.equal(allowed.has('dist/unknown/unregistered.txt'), false);
  assert.equal(allowed.has('dist/cpp/composite/Composite.cpp'), false, '普通模块生成叶路径不得被 OFSTD allowlist 吸收');
  assert.equal(allowed.has('dist/'), false);
  assert.equal(allowed.has('dist/ts/foundation/FoundationTypes.ts'), false);
  assert.match(normalizeWorktreeStatus(' M dist/ts/foundation/Foundation.ts', [...allowed]), /Foundation\.ts/);

  const source = readFileSync(resolve(repoRoot, 'tests/ofstd/check-full-acceptance.mjs'), 'utf8');
  assert.doesNotMatch(source, /sdkManifest\?\.files/, '运行时 SDK manifest 不得自授权 dirty allowlist');
});

function readTarMember(gzipPath, memberName) {
  const tar = gunzipSync(readFileSync(gzipPath));
  for (let offset = 0; offset + 512 <= tar.length;) {
    const name = tar.toString('utf8', offset, offset + 100).replace(/\0.*$/, '');
    if (!name) break;
    const sizeText = tar.toString('utf8', offset + 124, offset + 136).replace(/\0.*$/, '').trim();
    const size = Number.parseInt(sizeText || '0', 8);
    const dataStart = offset + 512;
    if (name === memberName) return tar.toString('utf8', dataStart, dataStart + size);
    offset += 512 + Math.ceil(size / 512) * 512;
  }
  throw new Error(`tar 缺少成员：${memberName}`);
}
