import assert from 'node:assert/strict';
import { copyFileSync, existsSync, linkSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { test } from 'node:test';

import {
  buildConsumerManifest,
  runBuildConsumerManifestCli,
  writeConsumerDelivery,
  writeConsumerManifest,
} from '../../scripts/sdk/build-consumer-manifest.mjs';
import { repoRoot } from '../../scripts/sdk/sdk-packages.mjs';
import { createOfslOutputLayoutEnvironment, OFSL_OUTPUT_LAYOUT_BINDING_ENV, resolveOfslOutputLayout } from '../../scripts/lib/ofsl-output-layout.mjs';
import { runReleaseProcess } from '../../scripts/release/lib/release-utils.mjs';

let fixtureSequence = 0;

function withSourceLayout(callback) {
  const tempRoot = resolve(repoRoot, 'temp');
  const fixtureRoot = resolve(tempRoot, `consumer-manifest-layout-${process.pid}-${fixtureSequence++}`);
  const registryDir = resolve(fixtureRoot, 'ofsl', 'registry');
  mkdirSync(registryDir, { recursive: true });
  writeFileSync(resolve(fixtureRoot, 'README.md'), '本目录仅供 consumer manifest layout 回归测试，结束后由测试清理。\n', 'utf8');
  copyFileSync(resolve(repoRoot, 'openfsn.package.json'), resolve(fixtureRoot, 'openfsn.package.json'));
  copyFileSync(resolve(repoRoot, 'ofsl/registry/modules.json'), resolve(registryDir, 'modules.json'));
  copyFileSync(resolve(repoRoot, 'ofsl/registry/sdk-targets.json'), resolve(registryDir, 'sdk-targets.json'));
  for (const packagePath of ['packages/ofsl-runtime', 'packages/ofsl-consumer-kit']) {
    const fixturePackageDir = resolve(fixtureRoot, packagePath);
    mkdirSync(fixturePackageDir, { recursive: true });
    copyFileSync(resolve(repoRoot, packagePath, 'package.json'), resolve(fixturePackageDir, 'package.json'));
  }

  const configPath = resolve(fixtureRoot, 'openfsn.package.json');
  const config = JSON.parse(readFileSync(configPath, 'utf8'));
  config.directories.build.sdk = 'custom-sdk';
  config.directories.output.archives = 'custom-artifacts';
  config.extensions['openfsn.ofsl'].options.native.libraryGroups = [];
  writeFileSync(configPath, `${JSON.stringify(config, null, 2)}\n`, 'utf8');

  const modulesPath = resolve(registryDir, 'modules.json');
  const modulesRegistry = JSON.parse(readFileSync(modulesPath, 'utf8'));
  modulesRegistry.modules.crypto_primitives.sdkSurface = 'FixtureCryptoSurface';
  modulesRegistry.modules.crypto_primitives.sdkTargets = [];
  writeFileSync(modulesPath, `${JSON.stringify(modulesRegistry, null, 2)}\n`, 'utf8');

  try {
    const layout = resolveOfslOutputLayout({ sourceRoot: fixtureRoot, outputBaseRoot: fixtureRoot });
    const sdkParts = relative(resolve(fixtureRoot, 'build', layout.paths.outputTarget), layout.paths.sdk).replaceAll('\\', '/').split('/');
    assert.equal(sdkParts.length, 2);
    assert.equal(sdkParts[0].slice(0, config.version.length + 1), `${config.version}-`);
    assert.match(sdkParts[0].slice(config.version.length + 1), /^g[0-9a-f]{12}$/u);
    assert.equal(sdkParts[1], 'custom-sdk');
    assert.equal(layout.paths.packages, resolve(fixtureRoot, 'dist', layout.paths.outputTarget, `dev-${config.version}`, 'custom-artifacts'));
    mkdirSync(layout.paths.sdk, { recursive: true });
    const sdkManifestPath = resolve(layout.paths.sdk, 'manifest.json');
    const sdkManifest = {
      modules: ['crypto_primitives'],
      files: [],
      artifactsDir: relative(layout.paths.sdk, layout.paths.packages).replaceAll('\\', '/'),
    };
    writeFileSync(sdkManifestPath, `${JSON.stringify(sdkManifest)}\n`, 'utf8');
    return callback({
      fixtureRoot,
      layout,
      moduleNames: Object.keys(modulesRegistry.modules).sort(),
      sdkManifestPath,
      environment: createOfslOutputLayoutEnvironment(layout, {}),
    });
  } finally {
    rmSync(fixtureRoot, { recursive: true, force: true });
  }
}

test('程序化 consumer writer 按自定义 source layout 解析默认路径与注册表', () => {
  withSourceLayout(({ fixtureRoot, layout, layoutOptions, sdkManifestPath, environment }) => {
    const options = {
      sdkManifestPath,
      outputLayout: layout,
      outputLayoutArgs: ['--output-root', fixtureRoot],
      environment,
      moduleNames: ['crypto_primitives'],
      generatedAt: '2026-10-11T00:00:00.000Z',
    };
    const manifest = buildConsumerManifest(options);
    assert.equal(manifest.modules[0].sdkSurface, 'FixtureCryptoSurface');
    assert.equal(manifest.packages.some((pkg) => pkg.module === 'crypto_primitives'), false);
    const runtimePackage = manifest.packages.find((pkg) => pkg.name === '@openfsn/ofsl-runtime');
    const sourcePrefix = `${relative(repoRoot, fixtureRoot).replaceAll('\\', '/')}/`;
    assert.ok(runtimePackage.directory.startsWith(`${sourcePrefix}packages/ofsl-runtime`));
    assert.ok(runtimePackage.metadataPath.startsWith(`${sourcePrefix}packages/ofsl-runtime/`));
    const artifactPrefix = `${relative(repoRoot, layout.paths.packages).replaceAll('\\', '/')}/`;
    const artifacts = manifest.packages.filter((pkg) => pkg.artifact !== null);
    assert.ok(artifacts.length > 0);
    assert.ok(artifacts.every((pkg) => pkg.artifact.path.startsWith(artifactPrefix)));

    const { manifest: delivered } = writeConsumerDelivery(options);
    const consumerDir = resolve(layout.paths.sdk, 'consumer');
    assert.deepEqual(delivered, manifest);
    assert.equal(existsSync(resolve(consumerDir, 'consumer-manifest.json')), true);
    assert.equal(existsSync(resolve(consumerDir, 'native-assets.json')), true);
    assert.equal(existsSync(resolve(consumerDir, 'README.md')), true);

    rmSync(resolve(consumerDir, 'consumer-manifest.json'), { force: true });
    writeConsumerManifest(options);
    assert.equal(existsSync(resolve(consumerDir, 'consumer-manifest.json')), true);
    assert.equal(existsSync(resolve(fixtureRoot, 'dist/development/2.0.0/sdk/consumer/consumer-manifest.json')), false);
  });
});

test('显式 sourceRoot 与 outputLayout 不同源时拒绝混用', () => {
  withSourceLayout(({ layout, sdkManifestPath }) => {
    assert.throws(
      () => buildConsumerManifest({
        sourceRoot: repoRoot,
        outputLayout: layout,
        sdkManifestPath,
        moduleNames: ['crypto_primitives'],
      }),
      /sourceRoot 与 outputLayout 来源不一致/u,
    );
  });
});

test('CLI 的 --output-root 默认写入同一布局下的 consumer 目录', () => {
  withSourceLayout(({ fixtureRoot, layout, moduleNames, sdkManifestPath, environment }) => {
    const sdkManifest = JSON.parse(readFileSync(sdkManifestPath, 'utf8'));
    sdkManifest.modules = moduleNames;
    writeFileSync(sdkManifestPath, `${JSON.stringify(sdkManifest)}\n`, 'utf8');

    const result = runBuildConsumerManifestCli(['--output-root', fixtureRoot], {
      sourceRoot: fixtureRoot,
      environment,
    });
    const consumerDir = resolve(layout.paths.sdk, 'consumer');
    const consumerManifestPath = resolve(consumerDir, 'consumer-manifest.json');
    const nativeAssets = JSON.parse(readFileSync(resolve(consumerDir, 'native-assets.json'), 'utf8'));
    assert.deepEqual(JSON.parse(readFileSync(consumerManifestPath, 'utf8')), result.manifest);
    assert.equal(result.manifest.source.sdkManifest, relative(repoRoot, sdkManifestPath).replaceAll('\\', '/'));
    assert.equal(resolve(consumerDir, nativeAssets.sourceConsumerManifest), consumerManifestPath);
    assert.deepEqual(nativeAssets.assets, result.manifest.nativeAssets);
    assert.equal(JSON.stringify(result.manifest).includes(fixtureRoot.replaceAll('\\', '/')), false);
  });
});

test('CLI 在任何写入前拒绝旧固定、固定版本和候选路径', () => {
  withSourceLayout(({ fixtureRoot, sdkManifestPath, moduleNames, environment }) => {
    const sdkManifest = JSON.parse(readFileSync(sdkManifestPath, 'utf8'));
    sdkManifest.modules = moduleNames;
    writeFileSync(sdkManifestPath, `${JSON.stringify(sdkManifest)}\n`, 'utf8');
    const protectedRoots = [
      'dist/releases/2.8.3', 'dist/windows-x64/releases/2.8.3',
      'dist/candidates/2.8.3/frozen', 'dist/windows-x64/candidates/2.8.3/frozen',
      'dist/windows-x64/2.8.3', 'dist/windows-x64/rc-2.8.3-deadbeefdeadbeef',
    ];
    for (const root of protectedRoots) {
      const consumerDir = resolve(fixtureRoot, root, 'sdk/consumer');
      mkdirSync(consumerDir, { recursive: true });
      const sentinel = resolve(consumerDir, 'consumer-manifest.json');
      writeFileSync(sentinel, 'protected\n');
      const args = ['--sdk-manifest', sdkManifestPath];
      assert.throws(() => runBuildConsumerManifestCli([...args, '--out', sentinel], { sourceRoot: fixtureRoot, environment }));
      assert.throws(() => runBuildConsumerManifestCli([...args, '--consumer-dir', consumerDir], { sourceRoot: fixtureRoot, environment }));
      const safeOut = resolve(fixtureRoot, 'safe-output.json');
      assert.throws(() => runBuildConsumerManifestCli([...args, '--out', safeOut, '--native-assets-out', sentinel], { sourceRoot: fixtureRoot, environment }));
      assert.equal(existsSync(safeOut), false, '全部目标需先检查，不能先写入合法目标');
      assert.equal(readFileSync(sentinel, 'utf8'), 'protected\n');
    }

    const candidate = resolveOfslOutputLayout({ sourceRoot: fixtureRoot, outputBaseRoot: fixtureRoot,
      mode: 'release', candidateId: 'ordinary', outputTarget: 'windows-x64' });
    const candidateDir = resolve(candidate.paths.sdk, 'consumer');
    mkdirSync(candidateDir, { recursive: true });
    const candidateSentinel = resolve(candidateDir, 'consumer-manifest.json');
    writeFileSync(candidateSentinel, 'candidate\n');
    assert.throws(() => runBuildConsumerManifestCli(['--sdk-manifest', sdkManifestPath], {
      sourceRoot: fixtureRoot, environment: createOfslOutputLayoutEnvironment(candidate, {}),
    }));
    assert.equal(readFileSync(candidateSentinel, 'utf8'), 'candidate\n');
  });
});

test('CLI 预检所有有效目标并拒绝目标路径上的 Junction', () => {
  withSourceLayout(({ fixtureRoot, sdkManifestPath, moduleNames, environment }) => {
    const sdkManifest = JSON.parse(readFileSync(sdkManifestPath, 'utf8'));
    sdkManifest.modules = moduleNames;
    writeFileSync(sdkManifestPath, `${JSON.stringify(sdkManifest)}\n`, 'utf8');
    const linkTarget = resolve(fixtureRoot, 'link-target');
    const consumerDir = resolve(fixtureRoot, 'consumer-link-case');
    mkdirSync(linkTarget, { recursive: true });
    mkdirSync(consumerDir, { recursive: true });
    symlinkSync(linkTarget, resolve(consumerDir, 'native-assets.json'), 'junction');
    assert.throws(() => runBuildConsumerManifestCli(['--sdk-manifest', sdkManifestPath, '--consumer-dir', consumerDir],
      { sourceRoot: fixtureRoot, environment }), /symlink|Junction/u);
    assert.equal(existsSync(resolve(consumerDir, 'consumer-manifest.json')), false);
    assert.equal(existsSync(resolve(consumerDir, 'README.md')), false);

    const safeDir = resolve(fixtureRoot, 'standalone-output');
    const manifest = resolve(safeDir, 'consumer.json');
    const assets = resolve(safeDir, 'assets.json');
    runBuildConsumerManifestCli(['--sdk-manifest', sdkManifestPath, '--out', manifest, '--native-assets-out', assets],
      { sourceRoot: fixtureRoot, environment });
    assert.equal(existsSync(manifest), true);
    assert.equal(existsSync(assets), true);
  });
});

test('真实 CLI 预检全部输出，拒绝另一候选的冻结报告并保留首个输出', () => {
  withSourceLayout(({ fixtureRoot, sdkManifestPath, moduleNames }) => {
    const sdkManifest = JSON.parse(readFileSync(sdkManifestPath, 'utf8'));
    sdkManifest.modules = moduleNames;
    writeFileSync(sdkManifestPath, `${JSON.stringify(sdkManifest)}\n`, 'utf8');
    const safeOutput = resolve(fixtureRoot, 'safe-output.json');
    const receipt = resolve(fixtureRoot, 'other-candidate/reports/migrations/v2/final-raw-receipt.json');
    mkdirSync(resolve(receipt, '..'), { recursive: true });
    writeFileSync(safeOutput, '原首输出\n');
    writeFileSync(receipt, '{"frozen":"原报告"}\n');
    const environment = { ...process.env };
    delete environment[OFSL_OUTPUT_LAYOUT_BINDING_ENV];
    delete environment.OPENFSN_CANDIDATE_DIRTY_STATE_FILE;
    const result = runReleaseProcess(process.execPath, ['scripts/sdk/build-consumer-manifest.mjs',
      '--output-root', fixtureRoot, '--sdk-manifest', sdkManifestPath,
      '--out', safeOutput, '--native-assets-out', receipt],
    { cwd: repoRoot, env: environment });
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, /候选报告根已由其他身份占用/u);
    assert.equal(readFileSync(safeOutput, 'utf8'), '原首输出\n');
    assert.equal(readFileSync(receipt, 'utf8'), '{"frozen":"原报告"}\n');
  });
});

test('真实 CLI 写入前拒绝硬链接别名并保留全部其他输出', (t) => {
  const root = mkdtempSync(resolve(repoRoot, 'temp/consumer-hardlink-'));
  writeFileSync(resolve(root, 'README.md'), '本目录验证 consumer CLI 的硬链接写入隔离。\n');
  if (!process.env.OFSL_KEEP_HARDLINK_FIXTURES) t.after(() => rmSync(root, { recursive: true, force: true }));
  const modules = Object.keys(JSON.parse(readFileSync(resolve(repoRoot, 'ofsl/registry/modules.json'), 'utf8')).modules).sort();
  const sdkManifest = resolve(root, 'sdk-manifest.json');
  writeFileSync(sdkManifest, JSON.stringify({ modules, files: [] }));
  const receipt = resolve(root, 'other-candidate/reports/migrations/v2/final-raw-receipt.json');
  mkdirSync(resolve(receipt, '..'), { recursive: true });
  writeFileSync(receipt, '{"frozen":"原报告"}\n');
  const alias = resolve(root, 'ordinary-assets.json');
  linkSync(receipt, alias);
  assert.equal(lstatSync(alias).nlink, 2);
  const environment = { ...process.env };
  delete environment[OFSL_OUTPUT_LAYOUT_BINDING_ENV];
  delete environment.OPENFSN_CANDIDATE_DIRTY_STATE_FILE;
  const invoke = (args) => runReleaseProcess(process.execPath, ['scripts/sdk/build-consumer-manifest.mjs',
    '--output-root', root, '--sdk-manifest', sdkManifest, ...args], { cwd: repoRoot, env: environment });

  const firstOutput = resolve(root, 'first-output.json');
  const standalone = invoke(['--out', firstOutput, '--native-assets-out', alias]);
  assert.equal(standalone.status, 1, standalone.stderr);
  assert.match(standalone.stderr, /硬链接/u);
  assert.equal(existsSync(firstOutput), false);
  assert.equal(readFileSync(receipt, 'utf8'), '{"frozen":"原报告"}\n');

  const consumerDir = resolve(root, 'consumer');
  mkdirSync(consumerDir);
  const consumerManifest = resolve(consumerDir, 'consumer-manifest.json');
  writeFileSync(consumerManifest, '原 consumer 输出\n');
  linkSync(receipt, resolve(consumerDir, 'README.md'));
  const delivery = invoke(['--consumer-dir', consumerDir]);
  assert.equal(delivery.status, 1, delivery.stderr);
  assert.match(delivery.stderr, /硬链接/u);
  assert.equal(readFileSync(consumerManifest, 'utf8'), '原 consumer 输出\n');
  assert.equal(existsSync(resolve(consumerDir, 'native-assets.json')), false);
  assert.equal(readFileSync(receipt, 'utf8'), '{"frozen":"原报告"}\n');

  const ordinary = resolve(root, 'ordinary.json');
  writeFileSync(ordinary, '旧普通文件\n');
  const allowed = invoke(['--out', ordinary]);
  assert.equal(allowed.status, 0, allowed.stderr);
  assert.equal(JSON.parse(readFileSync(ordinary, 'utf8')).schemaVersion, 'ofsl-consumer-manifest@1');
});
