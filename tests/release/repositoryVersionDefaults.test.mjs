import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

import { readRepositoryVersion } from '../../scripts/lib/ofsl-contract-utils.mjs';
import * as contractUtils from '../../scripts/lib/ofsl-contract-utils.mjs';
import { commandGatesForModule } from '../../scripts/release/build-audit-report.mjs';
import { buildOfstdFormalProfile } from '../../scripts/release/lib/ofstd-formal-profile.mjs';
import * as reproducibleChecker from '../ofstd/release/check-reproducible-build.mjs';
import * as reproducibleModel from '../ofstd/release/reproducible-build-model.mjs';
import { resolveOfslLayoutPath, resolveOfslOutputLayout } from '../../scripts/lib/ofsl-output-layout.mjs';
import { findOfslPackage, loadOfslPackagePlan } from '../../scripts/lib/ofsl-package-plan-loader.mjs';
import { npmArtifactFileName } from '../../scripts/sdk/sdk-packages.mjs';

const repoRoot = resolve(import.meta.dirname, '..', '..');
const readSource = (path) => readFileSync(resolve(repoRoot, path), 'utf8');

test('release 产品默认版本统一来自仓库版本 reader', () => {
  const productDefaults = [
    ['scripts/release/coverage-ts.mjs', /return index >= 0 \? process\.argv\[index \+ 1\] : readRepositoryVersion\(\)/],
    ['scripts/release/coverage-cpp.mjs', /return index >= 0 \? process\.argv\[index \+ 1\] : readRepositoryVersion\(\)/],
    ['scripts/release/create-archive-receipt.mjs', /if \(version === undefined\) version = readRepositoryVersion\(\)/],
    ['scripts/release/create-archive-receipt.mjs', /version = readRepositoryVersion\(\)/],
    ['scripts/release/build-audit-report.mjs', /commandGatesForModule\(moduleName, version = readRepositoryVersion\(\)/],
    ['scripts/release/lib/ofstd-formal-profile.mjs', /buildOfstdFormalProfile\(version = readRepositoryVersion\(\)/],
    ['scripts/quality/check-ofstd-usage.mjs', /version = versionIndex >= 0 \? process\.argv\[versionIndex \+ 1\] : readRepositoryVersion\(\)/],
    ['tests/ofstd/consumer/check-fresh-offline.mjs', /resolveProductReleaseVersion\(parseReleaseVersion\(args\), \{ sourceRoot \}\)/],
  ];

  for (const [path, expectedDefault] of productDefaults) {
    const source = readSource(path);
    assert.match(source, /readRepositoryVersion|resolveProductReleaseVersion/, `${path} 必须依赖唯一仓库版本 reader`);
    assert.match(source, expectedDefault, `${path} 产品默认版本仍未绑定仓库版本`);
  }

  const archiveSource = readSource('scripts/release/create-archive-receipt.mjs');
  assert.match(archiveSource, /--version <semver>/, 'archive receipt usage 必须提示显式 SemVer 参数');
  assert.match(archiveSource, /if \(arg === '--version'\) version = argv\[\+\+index\] \?\? null/,
    '显式 archive receipt --version 必须覆盖仓库默认值');

  const auditSource = readSource('scripts/release/build-audit-report.mjs');
  assert.match(auditSource, /build-audit-report\.mjs <semver>/, 'release audit usage 必须提示 SemVer 参数');
  assert.match(auditSource, /requiredReleaseGateNames\(moduleName = 'foundation', version = '0\.8\.0'\)/,
    '0.8.0 baseline gate 默认语义必须保持不变');

  const version = readRepositoryVersion();
  const formalProfile = buildOfstdFormalProfile();
  const activeSdkArgs = formalProfile.find((gate) => gate.name === 'active-sdk')?.steps[0]?.args;
  const coverageArgs = formalProfile.find((gate) => gate.name === 'coverage')?.steps.flatMap((step) => step.args);
  assert.equal(activeSdkArgs?.[1], version);
  assert.equal(coverageArgs?.[1], version);
  const explicitProfile = buildOfstdFormalProfile('9.8.7');
  assert.equal(explicitProfile.find((gate) => gate.name === 'active-sdk')?.steps[0]?.args[1], '9.8.7');
  assert.equal(commandGatesForModule('foundation')[1]?.steps[0]?.args.at(-1), 'v2');
});

test('OFSTD canonical reproducible 入口完整绑定仓库版本', () => {
  const version = readRepositoryVersion();
  assert.equal(reproducibleChecker.RELEASE_VERSION, version);
  assert.equal(reproducibleModel.DEFAULT_RELEASE_VERSION, version);

  const outputRoot = resolve(repoRoot, 'temp', 'repro-version-defaults');
  const candidateId = 'repro-version-defaults';
  const outputLayout = resolveOfslOutputLayout({ sourceRoot: repoRoot, outputBaseRoot: outputRoot, mode: 'release', candidateId });
  const layoutArgs = ['--output-root', outputRoot, '--mode', 'release', '--candidate-id', candidateId];
  const commands = reproducibleModel.requiredReproducibleBuildCommands({ outputRoot, candidateId });
  assert.deepEqual(commands, [
    { id: 'build-profile', args: ['scripts/build/build-active-profiles.mjs', '--profile', 'ofstd', '--release-version', version, '--validation-snapshot', ...layoutArgs] },
    { id: 'pack-codegen-kit', args: ['scripts/tooling/pack-codegen-kit.mjs', '--output-root', outputRoot] },
    { id: 'independent-install', args: ['tests/build/check-independent-install.mjs', '--version', version, '--module', 'ofstd', ...layoutArgs] },
  ]);
  const explicitCommands = reproducibleModel.requiredReproducibleBuildCommands({ version: '9.8.7', outputRoot, candidateId });
  assert.equal(explicitCommands[0].args[4], '9.8.7');
  assert.equal(explicitCommands[2].args[2], '9.8.7');
  const plan = loadOfslPackagePlan({ rootDir: repoRoot, config: outputLayout.config });
  const support = ['support:runtime', 'support:consumer-kit'].map((id) => findOfslPackage(plan, id));
  const ofstd = findOfslPackage(plan, 'composition:ofstd');
  const codegen = JSON.parse(readSource('packages/codegen-kit/package.json'));
  const rootPackageConfig = JSON.parse(readSource('openfsn.package.json'));
  const configuredPackages = rootPackageConfig.extensions['openfsn.ofsl'].options.packages;
  assert.equal(ofstd.version, version);
  assert.deepEqual(
    support.map((item) => item.version),
    ['support:runtime', 'support:consumer-kit'].map((id) => configuredPackages[id].version),
  );
  assert.equal(codegen.version, rootPackageConfig.buildDependencies[codegen.name]);
  assert.equal(outputLayout.config.buildDependencies[codegen.name], codegen.version);
  for (const identity of [codegen, ...support, ofstd]) {
    const file = npmArtifactFileName(identity.name, identity.version);
    assert.equal(resolveOfslLayoutPath(outputLayout, `dist/_artifacts/${file}`), resolve(outputLayout.paths.packages, file));
  }

  const reproRoot = resolve(repoRoot, 'temp', 'ofstd-release', version, 'repro');
  const runRoot = resolve(reproRoot, `run-${'a'.repeat(12)}-1700000000000`);
  const layout = reproducibleModel.validateRunLayout({
    repoRoot,
    reproRoot,
    runRoot,
    inspectPath: () => ({ exists: false }),
  });
  assert.equal(layout.status, 'GO', layout.reasons.join('；'));

  const checkerPath = resolve(repoRoot, 'tests', 'ofstd', 'release', 'check-reproducible-build.mjs');
  const help = spawnSync(process.execPath, [checkerPath, '--help'], {
    cwd: repoRoot,
    encoding: 'utf8',
    shell: false,
  });
  assert.equal(help.status, 0, help.stderr);
  assert.match(help.stdout, new RegExp(`--version ${version.replaceAll('.', '\\.')}`));
  assert.ok(help.stdout.includes(`temp/ofstd-release/${version}/repro`));

  if (version !== '1.0.0') {
    assert.equal(help.stdout.includes('--version 1.0.0'), false);
    const legacy = spawnSync(process.execPath, [
      checkerPath,
      '--version', '1.0.0',
      '--module', 'ofstd',
      '--model-only',
      '--allow-non-acceptance-zero',
    ], {
      cwd: repoRoot,
      encoding: 'utf8',
      shell: false,
    });
    assert.equal(legacy.status, 1);
    assert.match(legacy.stderr, new RegExp(`唯一正式入口要求 --version ${version.replaceAll('.', '\\.')}`));
  }
});

test('fresh offline 默认版本读取产品配置，显式 release version 优先于 runtime manifest', (t) => {
  assert.equal(typeof contractUtils.resolveProductReleaseVersion, 'function');

  const fixtureRoot = mkdtempSync(resolve(repoRoot, 'temp', 'fresh-offline-release-version-'));
  t.after(() => rmSync(fixtureRoot, { recursive: true, force: true }));
  const productConfig = JSON.parse(readSource('openfsn.package.json'));
  productConfig.version = '3.4.5';
  writeFileSync(resolve(fixtureRoot, 'openfsn.package.json'), `${JSON.stringify(productConfig, null, 2)}\n`, 'utf8');
  writeFileSync(resolve(fixtureRoot, 'VERSION'), '9.9.9\n', 'utf8');
  const runtimePackagePath = resolve(fixtureRoot, 'packages', 'ofsl-runtime', 'package.json');
  mkdirSync(resolve(runtimePackagePath, '..'), { recursive: true });
  writeFileSync(runtimePackagePath, '{"version":"1.0.0"}\n', 'utf8');

  assert.equal(contractUtils.resolveProductReleaseVersion(undefined, { sourceRoot: fixtureRoot }), '3.4.5');
  assert.equal(contractUtils.resolveProductReleaseVersion('4.0.0', { sourceRoot: fixtureRoot }), '4.0.0');
});

test('产品版本错误文案不再把根 package.json 或 runtime package 当版本真源', () => {
  assert.equal(/package\.json version/u.test(readSource('scripts/build/build-all.mjs')), false);
  assert.equal(/根 package\.json version/u.test(readSource('scripts/generator/lib/emit-context.mjs')), false);
  assert.equal(/runtime package version/u.test(readSource('scripts/release/module-profiles.mjs')), false);
});
