import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import test from 'node:test';

import { collectModulePackDescriptors, consumerKitPackage, npmArtifactFileName, repoRoot, runtimePackage } from '../../scripts/sdk/sdk-packages.mjs';
import { loadModulesRegistry } from '../../scripts/generator/load-sdk-targets.mjs';
import { buildEmitContext } from '../../scripts/generator/lib/emit-context.mjs';
import { buildPermissionCatalog } from '../../scripts/generator/lib/permission-catalog.mjs';
import { expandTemplates } from '../../scripts/generator/lib/expand-templates.mjs';
import { renderTemplate } from '../../scripts/generator/lib/template-renderer.mjs';
import { resolveGeneratedEntries } from '../../scripts/clean/clean-generated.mjs';
import { nativeBinaryArtifactSpecs } from '../../scripts/native/native-artifact-specs.mjs';
import { createOfslOutputLayoutEnvironment, resolveOfslOutputLayout, resolveOfslLayoutPath } from '../../scripts/lib/ofsl-output-layout.mjs';
import {
  cryptoInputs,
  foundationInputContents,
  foundationInputs,
  nativeInputs,
  numericInputs,
  runtimeHeaderInputs,
} from './materializeDeliveryScopeFixtures.mjs';
import { findOfslPackage, loadOfslPackagePlan } from '../../scripts/lib/ofsl-package-plan-loader.mjs';
import {
  expectedMaterializedPaths,
  buildMaterializePackArguments,
  parseDeliveryRoot,
  resolveMaterializedGeneratedAt,
  resolveMaterializeSelection,
  resolvePackModuleArg,
  runMaterialize as runMaterializeProduction,
  shouldMaterializeNetworkCppComposition,
} from '../../scripts/sdk/materialize-delivery.mjs';

const fixtureRoot = resolve(repoRoot, 'temp', `materialize-delivery-scope-${process.pid}`);
const deliveryRoot = resolve(fixtureRoot, 'sdk');
const sourceRoot = resolve(fixtureRoot, 'input');
const packageConfig = readFileSync(resolve(repoRoot, 'openfsn.package.json'), 'utf8');
const deliveryInventorySource = readFileSync(resolve(repoRoot, 'scripts', 'sdk', 'materialize-delivery-inventory.mjs'), 'utf8');

function resetFixtureRoot(version = '2.0.0', { nativeGroups = [], profiles } = {}) {
  rmSync(fixtureRoot, { recursive: true, force: true });
  mkdirSync(fixtureRoot, { recursive: true });
  writeFileSync(resolve(fixtureRoot, 'README.md'), '中文说明：本目录仅用于 materialize delivery scope 测试，测试结束后删除。\n', 'utf8');
  mkdirSync(sourceRoot, { recursive: true });
  const config = JSON.parse(packageConfig);
  config.version = version;
  const options = config.extensions['openfsn.ofsl'].options;
  options.native.libraryGroups = nativeGroups;
  if (profiles) options.profiles = profiles;
  writeFileSync(resolve(sourceRoot, 'openfsn.package.json'), `${JSON.stringify(config, null, 2)}\n`, 'utf8');
  const registryRoot = resolve(sourceRoot, 'ofsl', 'registry');
  mkdirSync(registryRoot, { recursive: true });
  for (const name of ['modules.json', 'sdk-targets.json']) {
    copyFileSync(resolve(repoRoot, 'ofsl', 'registry', name), resolve(registryRoot, name));
  }
  for (const name of ['runtime', 'consumer-kit']) {
    const directory = resolve(sourceRoot, 'packages', `ofsl-${name}`);
    mkdirSync(directory, { recursive: true });
    copyFileSync(resolve(repoRoot, 'packages', `ofsl-${name}`, 'package.json'), resolve(directory, 'package.json'));
  }
  writePermissionFixtureInputs();
}

function writePermissionFixtureInputs({ moduleNames = ['foundation', 'numeric', 'crypto_primitives'], fixtureSourceRoot = sourceRoot, outputRoot = fixtureSourceRoot } = {}) {
  const registry = loadModulesRegistry({ rootDir: fixtureSourceRoot });
  const layout = resolveOfslOutputLayout({ sourceRoot: fixtureSourceRoot, outputBaseRoot: outputRoot });
  for (const moduleName of moduleNames) {
    const descriptor = registry.modules[moduleName];
    const idlPath = resolve(fixtureSourceRoot, descriptor.idl);
    if (fixtureSourceRoot !== repoRoot) {
      mkdirSync(resolve(idlPath, '..'), { recursive: true });
      copyFileSync(resolve(repoRoot, descriptor.idl), idlPath);
    }
    const failures = [];
    const context = buildEmitContext({
      idl: JSON.parse(readFileSync(idlPath, 'utf8')),
      requestedModuleName: moduleName, sdkSurface: descriptor.sdkSurface,
      coreBinding: descriptor.coreBinding, sdkTargetIds: [],
    }, failures);
    assert.deepEqual(failures, [], '权限夹具必须使用当前 IDL 和原 Generator');
    const catalogPath = resolve(layout.paths.generated, 'metadata', 'permission-catalog', `${moduleName}.json`);
    mkdirSync(resolve(catalogPath, '..'), { recursive: true });
    writeFileSync(catalogPath, `${JSON.stringify(buildPermissionCatalog([context]))}\n`, 'utf8');
  }
}

function runMaterializeFixture(options) {
  const outputRoot = options.outputRoot ?? options.sourceRoot;
  const layout = resolveOfslOutputLayout({
    sourceRoot: options.sourceRoot,
    outputBaseRoot: outputRoot,
    mode: options.mode,
    candidateId: options.candidateId,
  });
  if (outputRoot !== repoRoot) mkdirSync(layout.paths.packages, { recursive: true });
  return runMaterializeProduction({
    ...options,
    outputRoot,
    allowMissingPackageApiForTests: true,
  });
}

function sourceInputPath(logicalPath) {
  return resolveOfslLayoutPath(resolveOfslOutputLayout({ sourceRoot, outputBaseRoot: sourceRoot }), logicalPath);
}

function writeFixtureInput(input, layout = null) {
  const activeLayout = layout ?? resolveOfslOutputLayout({ sourceRoot, outputBaseRoot: sourceRoot });
  const path = resolveOfslLayoutPath(activeLayout, input);
  mkdirSync(resolve(path, '..'), { recursive: true });
  if (input.startsWith('cpp/runtime/')) {
    copyFileSync(resolve(repoRoot, input), path);
    return;
  }
  const manifestMatch = input.match(/^dist\/cpp_sdk\/([^/]+)\/([A-Z][A-Za-z0-9]*)\.sources\.json$/u);
  const tsPackageMatch = input.match(/^dist\/ts\/([^/]+)\/package\.json$/u);
  const content = manifestMatch
    ? `${JSON.stringify({
      format: 'ofsl.cpp-sdk-sources.v1',
      module: manifestMatch[1],
      surface: manifestMatch[2],
      sources: manifestMatch[1] === 'numeric'
        ? [`${manifestMatch[2]}.cpp`, `${manifestMatch[2]}.part-000.cpp`]
        : [`${manifestMatch[2]}.cpp`],
      privateSupport: manifestMatch[1] === 'numeric'
        ? [`${manifestMatch[2]}.support.hpp`, `${manifestMatch[2]}.support.part-000.inc`]
        : [],
    }, null, 2)}\n`
    : tsPackageMatch
      ? `${JSON.stringify({
        name: tsPackageMatch[1] === 'foundation' ? '@openfsn/ofstd' : `@openfsn/ofsl-${tsPackageMatch[1]}`,
        version: '2.0.0',
        dependencies: { '@openfsn/ofsl-runtime': '2.0.0' },
        ...(tsPackageMatch[1] === 'foundation' ? {
          exports: { '.': { types: './Foundation.d.ts', default: './Foundation.js' } },
          files: foundationInputs.filter((path) => path.startsWith('dist/ts/foundation/') && !path.endsWith('/package.json'))
            .map((path) => path.slice('dist/ts/foundation/'.length)),
        } : {}),
      }, null, 2)}\n`
      : input === 'packages/ofsl-runtime/package.json'
        ? `${JSON.stringify({
          name: '@openfsn/ofsl-runtime',
          version: '2.0.0',
        }, null, 2)}\n`
        : Object.hasOwn(foundationInputContents, input)
          ? foundationInputContents[input]
    : input.endsWith('/package.json') ? '{}\n' : `${input}\n`;
  writeFileSync(path, content, 'utf8');
}

resetFixtureRoot();

function writeDeliveryFixtureFile(relativePath, content) {
  const path = resolve(deliveryRoot, relativePath);
  mkdirSync(resolve(path, '..'), { recursive: true });
  writeFileSync(path, content, 'utf8');
}

function snapshotDeliveryTree() {
  const files = [];
  const visit = (directory) => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = resolve(directory, entry.name);
      if (entry.isDirectory()) visit(path);
      else if (entry.isFile()) {
        files.push([relative(deliveryRoot, path).replaceAll('\\', '/'), readFileSync(path)]);
      }
    }
  };
  if (existsSync(deliveryRoot)) visit(deliveryRoot);
  return new Map(files.sort(([left], [right]) => left.localeCompare(right)));
}

test.after(() => rmSync(fixtureRoot, { recursive: true, force: true }));

test('wasm-ts 投影在写前拒绝构建、release、组合、正式根与旧交付身份', async () => {
  const target = resolve(fixtureRoot, 'wasm-ts-boundaries');
  const request = { sourceRoot: repoRoot, outputRoot: fixtureRoot, deliveryRoot: target,
    moduleNames: ['numeric'], profileName: 'numeric', deliverySurface: 'wasm-ts', skipBuild: true };
  for (const [change, expected] of [
    [{ skipBuild: false }, /skipBuild/u],
    [{ releaseVersion: '2.0.0' }, /releaseVersion/u],
    [{ moduleNames: ['foundation', 'numeric'] }, /单一/u],
    [{ moduleNames: ['foundation'], profileName: 'ofstd' }, /profile|单一/u],
    [{ deliveryRoot: resolveOfslOutputLayout({ sourceRoot: repoRoot, outputBaseRoot: repoRoot }).paths.sdk }, /temp/u],
    [{ deliveryRoot: resolve(repoRoot, 'temp') }, /temp/u],
  ]) {
    await assert.rejects(() => runMaterializeProduction({ ...request, ...change }), expected);
    assert.equal(existsSync(target), false, '无效投影参数不得创建交付目录');
  }
  mkdirSync(target);
  const marker = resolve(target, 'old.txt');
  writeFileSync(marker, '来源不明的旧目录\n');
  await assert.rejects(() => runMaterializeProduction(request), /现有|旧目录/u);
  assert.equal(readFileSync(marker, 'utf8'), '来源不明的旧目录\n');
  const manifest = { selection: { modules: ['numeric'], profile: 'numeric' }, modules: ['numeric'] };
  const manifestPath = resolve(target, 'manifest.json');
  const bytes = Buffer.from(`${JSON.stringify(manifest)}\n`);
  writeFileSync(manifestPath, bytes);
  await assert.rejects(() => runMaterializeProduction(request), /identity 不匹配/u);
  assert.deepEqual(readFileSync(manifestPath), bytes);
  const linked = resolve(fixtureRoot, 'wasm-ts-linked');
  symlinkSync(target, linked, process.platform === 'win32' ? 'junction' : 'dir');
  await assert.rejects(() => runMaterializeProduction({ ...request, deliveryRoot: linked }), /temp|symlink|Junction/u);
  assert.deepEqual(readFileSync(manifestPath), bytes, '链接路径拒绝不得改写真实目标');
});

test('scoped clean 拒绝已经移除的额外 SDK target 选项', () => {
  assert.throws(
    () => resolveGeneratedEntries({ moduleNames: ['crypto_primitives'], includeFrozen: true }),
    /未知 scoped clean option/u,
  );
});

test('materialize 时间戳只允许在同一 release version 内复用', () => {
  const previous = '2026-08-22T00:00:00.000Z';
  const fallback = '2026-08-23T00:00:00.000Z';
  const versioned = JSON.stringify({ generatedAt: previous, releaseVersion: '1.0.0' });
  const legacy = JSON.stringify({ generatedAt: previous });

  assert.equal(resolveMaterializedGeneratedAt(versioned, fallback, '1.0.0'), previous);
  assert.equal(resolveMaterializedGeneratedAt(versioned, fallback, '1.0.1'), fallback);
  assert.equal(resolveMaterializedGeneratedAt(legacy, fallback, '1.0.0'), fallback);
  assert.equal(resolveMaterializedGeneratedAt(legacy, fallback), previous);
});

test('materialize 自构建使用 pack 接受的配置布局参数，不传 artifact-root', async () => {
  const layout = resolveOfslOutputLayout({ sourceRoot: repoRoot, outputBaseRoot: fixtureRoot });
  const args = buildMaterializePackArguments(layout, layout.paths.packages);
  const { main } = await import('../../scripts/sdk/pack.mjs');
  await assert.rejects(() => main(['--module', '__invalid_profile__', ...args]), (error) => {
    assert.doesNotMatch(error.message, /不支持的 pack 参数/u);
    assert.match(error.message, /module|模块|profile/iu);
    return true;
  });
  assert.equal(args.includes('--artifact-root'), false);
  const customRoot = resolve(fixtureRoot, 'other-artifacts');
  mkdirSync(customRoot, { recursive: true });
  const sentinel = resolve(customRoot, 'sentinel.bin');
  const bytes = Buffer.from([0, 1, 2, 255]);
  writeFileSync(sentinel, bytes);
  const customArgs = buildMaterializePackArguments(layout, customRoot);
  assert.equal(customArgs.includes('--artifact-root'), true);
  await assert.rejects(() => main(['--module', '__invalid_profile__', ...customArgs]), (error) => {
    assert.equal(error.message, '组件归档根由产品配置和目标槽决定，不能单独覆盖 artifact 根');
    return true;
  });
  assert.deepEqual(readFileSync(sentinel), bytes);
  assert.deepEqual(readdirSync(customRoot), ['sentinel.bin']);
});

test('OFSTD composition 构建保留原始 profile 名并拒绝危险 delivery root', async () => {
  assert.equal(resolvePackModuleArg({
    moduleNames: ['foundation', 'numeric'],
    profileName: 'ofstd',
    allModuleNames: ['foundation', 'numeric', 'crypto_primitives'],
  }), ' --module ofstd');
  await assert.rejects(
    () => runMaterializeFixture({
      skipBuild: true,
      moduleNames: ['foundation'],
      deliveryRoot: resolve(repoRoot, '..'),
      sourceRoot,
    }),
    /必须位于配置 SDK 根或 temp/,
  );
  assert.throws(
    () => resolveMaterializeSelection({ moduleNames: ['..'] }),
    /未知或不安全模块/,
  );
  assert.equal(resolveMaterializeSelection({ moduleNames: ['foundation', 'numeric'] }), null);
});

test('程序式 fixture materialize 静默且生产 CLI 拒绝缺少配置 API 的包', async () => {
  resetFixtureRoot();
  const materializerUrl = new URL('../../scripts/sdk/materialize-delivery.mjs', import.meta.url).href;
  writeFileSync(resolve(fixtureRoot, 'README.md'), '中文说明：本目录用于程序式 SDK materialize 日志路由测试，测试结束后由原清理钩子删除。\n', 'utf8');
  const outputLayout = resolveOfslOutputLayout({ sourceRoot: repoRoot, outputBaseRoot: fixtureRoot });
  for (const input of [
    ...numericInputs.filter((path) => path.startsWith('dist/') || path.startsWith('cpp/c_api/')),
    ...nativeInputs('numeric', 'separate'),
  ]) writeFixtureInput(input, outputLayout);
  writePermissionFixtureInputs({ moduleNames: ['numeric'], fixtureSourceRoot: repoRoot, outputRoot: fixtureRoot });
  const artifactRoot = resolve(fixtureRoot, '当前制品 artifacts');
  const releaseVersion = outputLayout.config.version;
  const packagePlan = loadOfslPackagePlan({ rootDir: repoRoot, config: outputLayout.config });
  mkdirSync(artifactRoot);
  for (const pkg of [runtimePackage, consumerKitPackage, ...collectModulePackDescriptors('numeric').filter(entry => entry.kind === 'npm').map(entry => entry.pkg)]) {
    const version = findOfslPackage(packagePlan, pkg.packageId ?? pkg.name).version;
    writeFileSync(resolve(artifactRoot, npmArtifactFileName(pkg.name, version)), `制品存在性夹具：${pkg.name}\n`, 'utf8');
  }
  const programmaticRunnerPath = resolve(fixtureRoot, 'programmatic-materialize.mjs');
  writeFileSync(programmaticRunnerPath, [
    `import { runMaterialize } from ${JSON.stringify(materializerUrl)};`,
    `await runMaterialize({ skipBuild: true, moduleNames: ['numeric'], deliveryRoot: ${JSON.stringify(deliveryRoot)}, sourceRoot: ${JSON.stringify(repoRoot)}, outputRoot: ${JSON.stringify(fixtureRoot)}, artifactRoot: ${JSON.stringify(artifactRoot)}, releaseVersion: ${JSON.stringify(releaseVersion)}, allowMissingPackageApiForTests: true });`,
  ].join('\n') + '\n', 'utf8');
  const programmaticRun = spawnSync(process.execPath, [programmaticRunnerPath], {
    cwd: repoRoot,
    encoding: 'utf8',
    env: createOfslOutputLayoutEnvironment(outputLayout, process.env),
    shell: false,
    timeout: 30_000,
    windowsHide: true,
  });
  assert.equal(programmaticRun.status, 0, programmaticRun.stderr || programmaticRun.error?.message);
  assert.equal(programmaticRun.stdout, '', '程序式 materialize 不得向机器 stdout 写完成日志');
  assert.equal(programmaticRun.stderr, '');
  const assertArtifactBinding = () => {
    const sdkManifest = JSON.parse(readFileSync(resolve(deliveryRoot, 'manifest.json'), 'utf8'));
    assert.equal(resolve(deliveryRoot, sdkManifest.artifactsDir), artifactRoot);
    const consumer = JSON.parse(readFileSync(resolve(deliveryRoot, 'consumer/consumer-manifest.json'), 'utf8'));
    assert.equal(consumer.packages.length, 3);
    assert.ok(consumer.packages.every(pkg => pkg.artifact.exists === true));
    assert.doesNotMatch(JSON.stringify(consumer), /[a-z]:[\\/]/iu);
  };
  assertArtifactBinding();

  const cliRun = spawnSync(process.execPath, [
    resolve(repoRoot, 'scripts/sdk/materialize-delivery.mjs'),
    '--module', 'numeric', '--skip-build', '--output-root', fixtureRoot, '--delivery-root', deliveryRoot,
    '--artifact-root', artifactRoot, '--release-version', releaseVersion,
  ], {
    cwd: repoRoot,
    encoding: 'utf8',
    shell: false,
    timeout: 30_000,
    windowsHide: true,
    env: createOfslOutputLayoutEnvironment(outputLayout, process.env),
  });
  assert.notEqual(cliRun.status, 0, cliRun.stdout || cliRun.error?.message);
  assert.match(cliRun.stderr, /API export 缺失/u);
  assert.equal(cliRun.stdout, '', 'API 缺失时 production CLI 不得输出成功日志');
  assertArtifactBinding();
});

test('程序式物化按显式 SourceRoot 解析 profile registry', async () => {
  resetFixtureRoot('2.0.0', { nativeGroups: [] });
  const registryPath = resolve(sourceRoot, 'ofsl', 'registry', 'modules.json');
  const registry = JSON.parse(readFileSync(registryPath, 'utf8'));
  registry.sdkCompositions.fixtureNumeric = { contractUnits: ['crypto_primitives'], identity: { packageName: '@openfsn/ofsl-fixture-numeric' } };
  writeFileSync(registryPath, `${JSON.stringify(registry, null, 2)}\n`, 'utf8');

  await assert.rejects(
    () => runMaterializeFixture({
      skipBuild: true,
      moduleNames: ['numeric'],
      profileName: 'fixtureNumeric',
      sourceRoot,
      outputRoot: sourceRoot,
    }),
    /profile 与模块集合不一致/u,
  );
});

test('cryptoMaterializationRemovesLegacyRootMirrors', async () => {
  resetFixtureRoot('2.0.0', { nativeGroups: [], profiles: ['crypto_primitives'] });
  const registryPath = resolve(sourceRoot, 'ofsl', 'registry', 'modules.json');
  const registry = JSON.parse(readFileSync(registryPath, 'utf8'));
  registry.modules = { crypto_primitives: { ...registry.modules.crypto_primitives, binaryUnit: 'crypto_primitives', sdkSurface: 'FixtureCrypto', sdkTargets: ['ts'] } };
  registry.familyValueBindings = registry.familyValueBindings.filter((binding) => registry.modules[binding.consumerUnit] && registry.modules[binding.ownerUnit]);
  registry.activeProfiles = ['crypto_primitives'];
  registry.sdkCompositions = {
    fixtureCrypto: { contractUnits: ['crypto_primitives'], identity: { packageName: '@openfsn/ofsl-fixture-crypto' } },
  };
  writeFileSync(registryPath, `${JSON.stringify(registry, null, 2)}\n`, 'utf8');
  const layout = resolveOfslOutputLayout({ sourceRoot, outputBaseRoot: sourceRoot });
  const fixtureInputs = cryptoInputs
    .filter((input) => !input.startsWith('dist/cpp_sdk/crypto_primitives/'))
    .map((input) => input.replaceAll('CryptoPrimitives', 'FixtureCrypto'));
  for (const input of [...fixtureInputs, ...nativeInputs('crypto_primitives', 'separate')]) {
    writeFixtureInput(input, layout);
  }
  for (const surface of ['c', 'cpp', 'wasm', 'ts', 'js']) {
    writeDeliveryFixtureFile(`${surface}/retired.marker`, 'legacy mirror fixture\n');
  }

  await runMaterializeFixture({
    skipBuild: true,
    profileName: 'fixtureCrypto',
    deliveryRoot,
    sourceRoot,
    generatedAt: '2026-10-11T00:00:00.000Z',
  });

  const manifestPath = resolve(deliveryRoot, 'manifest.json');
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  const manifestPaths = new Set(manifest.files.map(({ path }) => path));
  for (const surface of ['c', 'cpp', 'wasm', 'ts', 'js']) {
    assert.equal(existsSync(resolve(deliveryRoot, surface)), false, `顶层 ${surface} 镜像必须清除`);
  }
  for (const path of [
    'modules/crypto_primitives/c/include/ofsn_crypto_primitives.h',
    'modules/crypto_primitives/c/include/ofsn_runtime_debug.h',
    'modules/crypto_primitives/wasm/crypto_primitives.wasm',
    'modules/crypto_primitives/ts/src/FixtureCrypto.ts',
    'modules/crypto_primitives/js/FixtureCrypto.js',
  ]) {
    assert.equal(manifestPaths.has(path), true, `唯一 crypto 入口缺少 ${path}`);
  }
  assert.equal([...manifestPaths].some((path) => path.startsWith('modules/crypto_primitives/cpp/')), false);
  assert.deepEqual(manifest.selection.modules, ['crypto_primitives']);
  assert.equal(manifest.files.some(({ path }) => /^(?:c|cpp|wasm|ts|js)\//u.test(path)), false);
  for (const file of manifest.files) {
    const bytes = readFileSync(resolve(deliveryRoot, ...file.path.split('/')));
    if (file.path.endsWith('/c/include/ofsn_runtime_debug.h')) assert.deepEqual(bytes, readFileSync(resolve(repoRoot, 'cpp/runtime/ofsn_runtime_debug.h')));
    assert.equal(bytes.byteLength, file.bytes, `manifest 文件长度不匹配：${file.path}`);
    assert.equal(createHash('sha256').update(bytes).digest('hex'), file.sha256, `manifest hash 不匹配：${file.path}`);
  }

  const consumerManifest = JSON.parse(readFileSync(resolve(deliveryRoot, 'consumer', 'consumer-manifest.json'), 'utf8'));
  assert.equal(consumerManifest.source.sdkManifest, relative(repoRoot, manifestPath).replaceAll('\\', '/'));
  assert.deepEqual(consumerManifest.modules.map(({ id }) => id), ['crypto_primitives']);
  const wasmPath = 'modules/crypto_primitives/wasm/crypto_primitives.wasm';
  assert.equal(consumerManifest.assets.some(({ path }) => path === wasmPath), true);
  const wasmRoute = consumerManifest.routes.find((route) => route.source === 'nativeAssets' && route.target === 'wasm');
  assert.ok(wasmRoute.assets.includes(wasmPath));
  const nativeAssets = JSON.parse(readFileSync(resolve(deliveryRoot, 'consumer', 'native-assets.json'), 'utf8'));
  assert.equal(nativeAssets.sourceConsumerManifest, 'consumer-manifest.json');
  assert.deepEqual(nativeAssets.assets, consumerManifest.nativeAssets);
  assert.equal(consumerManifest.assets.some(({ path }) => /^(?:c|cpp|wasm|ts|js)\//u.test(path)), false);
});

test('仅 Network composition 接入 C++ CMake package 物化', () => {
  assert.equal(shouldMaterializeNetworkCppComposition('network'), true);
  assert.equal(shouldMaterializeNetworkCppComposition('network_http'), true);
  assert.equal(shouldMaterializeNetworkCppComposition('network_websocket'), true);
  assert.equal(shouldMaterializeNetworkCppComposition('network_server'), true);
  assert.equal(shouldMaterializeNetworkCppComposition('ofstd'), false);
  assert.equal(shouldMaterializeNetworkCppComposition(null), false);
});

test('foundation C++ 物化保持 header-only，不要求 source manifest', () => {
  resetFixtureRoot();
  const generatedRoot = resolve(fixtureRoot, 'header-only-generated');
  const module = loadModulesRegistry({ rootDir: repoRoot }).modules.foundation;
  const failures = [];
  const context = buildEmitContext({
    idl: JSON.parse(readFileSync(resolve(repoRoot, module.idl), 'utf8')),
    requestedModuleName: 'foundation', sdkSurface: module.sdkSurface,
    sdkTargetIds: module.sdkTargets, coreBinding: module.coreBinding, deliveryProfile: 'module',
    packageLicense: JSON.parse(packageConfig).license,
  }, failures);
  const plans = expandTemplates({
    moduleName: 'foundation', sdkSurface: module.sdkSurface,
    sdkTargetIds: ['ts', 'cpp_sdk'], deliveryProfile: 'module', failures,
  }).filter(([, outputPath]) => outputPath.startsWith('dist/ts/foundation/')
    || (outputPath.startsWith('dist/cpp_sdk/foundation/') && outputPath.endsWith('.hpp')));
  for (const [templatePath, outputPath] of plans) {
    const target = resolve(generatedRoot, outputPath.slice('dist/'.length));
    mkdirSync(resolve(target, '..'), { recursive: true });
    writeFileSync(target, `${renderTemplate(templatePath, context, failures).trim()}\n`, 'utf8');
  }
  assert.deepEqual(failures, [], 'Foundation header-only 夹具必须沿当前模板组渲染');
  const packageRoot = resolve(generatedRoot, 'ts', 'foundation');
  const manifest = JSON.parse(readFileSync(resolve(packageRoot, 'package.json'), 'utf8'));
  for (const artifact of manifest.files.filter((path) => !path.includes('/') && /\.(?:js|d\.ts)$/u.test(path) && !path.endsWith('.wasm.js'))) {
    writeFileSync(resolve(packageRoot, artifact), 'export {};\n', 'utf8');
  }
  const paths = expectedMaterializedPaths({ moduleNames: ['foundation'], sourceRoot: repoRoot, generatedRoot });
  assert.equal(paths.includes('modules/foundation/cpp/include/Foundation.hpp'), true);
  assert.equal(paths.includes('modules/foundation/cpp/include/SecureRandom.hpp'), true);
  assert.equal(paths.includes('modules/foundation/ts/src/SecureRandom.ts'), true);
  assert.equal(paths.includes('modules/foundation/ts/dist/SecureRandom.js'), true);
  assert.equal(paths.includes('modules/foundation/ts/dist/SecureRandom.d.ts'), true);
  assert.equal(paths.includes('modules/foundation/js/SecureRandom.js'), true);
  assert.equal(paths.includes('modules/foundation/js/SecureRandom.d.ts'), false);
  assert.equal(paths.some((path) => path.startsWith('modules/foundation/cpp/src/')), false);
});

test('delivery inventory 不再接受 frozen target 开关', () => {
  assert.doesNotMatch(deliveryInventorySource, /includeFrozen/u);
});

test('物化 TS/JS package 默认套件版本与独立 runtime 版本且不改写源 package', async () => {
  resetFixtureRoot('2.1.0');
  const configPath = resolve(sourceRoot, 'openfsn.package.json');
  const config = JSON.parse(readFileSync(configPath, 'utf8'));
  config.extensions['openfsn.ofsl'].options.packages['support:runtime'].version = '2.0.0';
  writeFileSync(configPath, `${JSON.stringify(config, null, 2)}\n`, 'utf8');
  for (const input of [
    ...numericInputs,
    ...foundationInputs.filter((input) => input.startsWith('packages/ofsl-runtime/')),
    ...nativeInputs('numeric', 'separate'),
  ]) writeFixtureInput(input);
  const sourceModulePackage = sourceInputPath('dist/ts/numeric/package.json');
  const sourceRuntimePackage = sourceInputPath('packages/ofsl-runtime/package.json');
  const sourceModuleText = readFileSync(sourceModulePackage, 'utf8');
  const sourceRuntimeText = readFileSync(sourceRuntimePackage, 'utf8');

  await runMaterializeFixture({
    skipBuild: true,
    moduleNames: ['numeric'],
    deliveryRoot,
    sourceRoot,
    releaseVersion: '2.1.0',
    generatedAt: '2026-08-23T00:00:00.000Z',
  });

  for (const surface of ['ts', 'js']) {
    const packageJson = JSON.parse(readFileSync(resolve(deliveryRoot, 'modules', 'numeric', surface, 'package.json'), 'utf8'));
    assert.equal(packageJson.version, '2.1.0');
    assert.equal(packageJson.dependencies['@openfsn/ofsl-runtime'], '2.0.0');
  }
  const runtimePackage = JSON.parse(readFileSync(resolve(deliveryRoot, 'modules', 'numeric', 'ts', 'runtime', 'package.json'), 'utf8'));
  assert.equal(runtimePackage.version, '2.0.0');
  assert.equal(readFileSync(sourceModulePackage, 'utf8'), sourceModuleText);
  assert.equal(readFileSync(sourceRuntimePackage, 'utf8'), sourceRuntimeText);
});

test('scoped materialize 拒绝 symlink/Junction delivery root', async () => {
  const linkRoot = resolve(fixtureRoot, 'sdk-link');
  const linkTarget = resolve(fixtureRoot, 'sdk-link-target');
  mkdirSync(linkTarget, { recursive: true });
  symlinkSync(linkTarget, linkRoot, 'junction');
  await assert.rejects(
    () => runMaterializeFixture({
      skipBuild: true,
      moduleNames: ['foundation'],
      deliveryRoot: linkRoot,
      sourceRoot,
    }),
    /symlink|Junction/i,
  );
});

test('scoped materialize 同一 identity 可重跑并保留兄弟模块', async () => {
  resetFixtureRoot();
  assert.ok(deliveryRoot.startsWith(resolve(repoRoot, 'temp')), '测试 delivery root 必须位于 temp/**');
  for (const input of [
    ...foundationInputs,
    ...numericInputs,
    ...nativeInputs('foundation', 'none'),
    ...nativeInputs('numeric', 'separate'),
  ]) writeFixtureInput(input);
  await runMaterializeFixture({
    skipBuild: true,
    moduleNames: ['foundation'],
    deliveryRoot,
    sourceRoot,
    generatedAt: '2026-08-23T00:00:00.000Z',
  });
  const ts = JSON.parse(readFileSync(resolve(deliveryRoot, 'modules/foundation/ts/package.json')));
  const js = JSON.parse(readFileSync(resolve(deliveryRoot, 'modules/foundation/js/package.json')));
  assert.equal(ts.exports['.'].types, './dist/Foundation.d.ts');
  assert.equal(js.exports['.'].types, undefined);
  assert.equal(js.exports['.'].default, './Foundation.js');
  const secureRandomHeader = resolve(deliveryRoot, 'modules/foundation/cpp/include/SecureRandom.hpp');
  assert.equal(existsSync(secureRandomHeader), true, 'Foundation SecureRandom 同名头文件必须随聚合头物化');
  for (const [sourcePath, targetPath] of [
    ['cpp/runtime/ofsn_runtime_debug.h', 'modules/foundation/c/include/ofsn_runtime_debug.h'],
    ['cpp/runtime/ofsn_runtime_debug.h', 'modules/foundation/cpp/include/ofsn_runtime_debug.h'],
    ['dist/cpp_sdk/foundation/Foundation.hpp', 'modules/foundation/cpp/include/Foundation.hpp'],
    ['dist/cpp_sdk/foundation/SecureRandom.hpp', 'modules/foundation/cpp/include/SecureRandom.hpp'],
    ['dist/ts/foundation/Foundation.ts', 'modules/foundation/ts/src/Foundation.ts'],
    ['dist/ts/foundation/Foundation.js', 'modules/foundation/ts/dist/Foundation.js'],
    ['dist/ts/foundation/Foundation.d.ts', 'modules/foundation/ts/dist/Foundation.d.ts'],
    ['dist/ts/foundation/SecureRandom.ts', 'modules/foundation/ts/src/SecureRandom.ts'],
    ['dist/ts/foundation/SecureRandom.js', 'modules/foundation/ts/dist/SecureRandom.js'],
    ['dist/ts/foundation/SecureRandom.d.ts', 'modules/foundation/ts/dist/SecureRandom.d.ts'],
    ['dist/ts/foundation/SecureRandom.js', 'modules/foundation/js/SecureRandom.js'],
  ]) {
    const src = sourceInputPath(sourcePath);
    const dst = resolve(deliveryRoot, targetPath);
    assert.equal(existsSync(dst), true, `${targetPath} 缺失`);
    assert.deepEqual(readFileSync(dst), readFileSync(src), `${targetPath} 字节漂移`);
  }
  assert.equal(existsSync(resolve(deliveryRoot, 'modules/foundation/js/SecureRandom.d.ts')), false);
  assert.match(readFileSync(resolve(deliveryRoot, 'modules/foundation/ts/src/Foundation.ts'), 'utf8'), /SecureRandom\.js/u);
  assert.match(readFileSync(resolve(deliveryRoot, 'modules/foundation/cpp/include/Foundation.hpp'), 'utf8'), /SecureRandom\.hpp/u);
  mkdirSync(resolve(deliveryRoot, 'modules', 'foundation', 'obsolete'), { recursive: true });
  mkdirSync(resolve(deliveryRoot, 'modules', 'numeric', 'obsolete'), { recursive: true });
  writeFileSync(resolve(deliveryRoot, 'modules', 'foundation', 'obsolete', 'stale.marker'), 'remove\n', 'utf8');
  writeFileSync(resolve(deliveryRoot, 'modules', 'numeric', 'obsolete', 'sibling.marker'), 'keep\n', 'utf8');
  writeFileSync(resolve(deliveryRoot, 'modules', 'numeric', 'sibling.marker'), 'keep\n', 'utf8');

  await runMaterializeFixture({
    skipBuild: true,
    moduleNames: ['foundation'],
    deliveryRoot,
    sourceRoot,
    generatedAt: '2026-08-23T00:00:00.000Z',
  });

  assert.equal(
    existsSync(resolve(deliveryRoot, 'modules', 'numeric', 'sibling.marker')),
    true,
    'scoped materialize 不得删除兄弟模块目录',
  );
  assert.equal(
    existsSync(resolve(deliveryRoot, 'modules', 'numeric', 'obsolete', 'sibling.marker')),
    true,
    'scoped materialize 不得删除兄弟模块目录',
  );
  assert.equal(
    existsSync(resolve(deliveryRoot, 'modules', 'foundation', 'obsolete', 'stale.marker')),
    false,
    '当前模块的过期目录必须清理',
  );
  const manifest = JSON.parse(readFileSync(resolve(deliveryRoot, 'manifest.json'), 'utf8'));
  assert.deepEqual(manifest.modules, ['foundation']);
  assert.deepEqual(manifest.selection, { modules: ['foundation'], profile: 'foundation' });
  const consumerManifest = JSON.parse(readFileSync(resolve(deliveryRoot, 'consumer', 'consumer-manifest.json'), 'utf8'));
  assert.deepEqual(consumerManifest.modules.map((module) => module.id), ['foundation']);
  assert.equal(
    consumerManifest.assets.some((asset) => asset.path.startsWith('modules/numeric/')),
    false,
    '当前 consumer manifest 不得吸收兄弟模块旧资产',
  );

  writeFileSync(resolve(deliveryRoot, 'modules', 'foundation', 'sibling.marker'), 'keep\n', 'utf8');
  const beforeMismatchedIdentity = snapshotDeliveryTree();
  await assert.rejects(() => runMaterializeFixture({
    skipBuild: true,
    moduleNames: ['numeric'],
    deliveryRoot,
    sourceRoot,
    generatedAt: '2026-08-23T00:00:00.000Z',
  }), /identity 不匹配/);
  assert.deepEqual(snapshotDeliveryTree(), beforeMismatchedIdentity, 'identity mismatch 不得改写交付树');
});

test('旧物化库不得替代当前宿主 required Native 输入', async () => {
  resetFixtureRoot();
  for (const input of [
    ...numericInputs,
    ...foundationInputs.filter((input) => input.startsWith('packages/ofsl-runtime/')),
    ...nativeInputs('numeric', 'separate'),
  ]) writeFixtureInput(input);
  await runMaterializeFixture({
    skipBuild: true,
    moduleNames: ['numeric'],
    deliveryRoot,
    sourceRoot,
    generatedAt: '2026-08-23T00:00:00.000Z',
  });
  const wrapperSpec = nativeBinaryArtifactSpecs({ unit: 'numeric', cppSdkMode: 'separate' })
    .find((spec) => spec.role === 'cpp-sdk-static-library');
  const materializedWrapper = resolve(
    deliveryRoot,
    'modules',
    'numeric',
    'cpp',
    wrapperSpec.deliveryKind,
    wrapperSpec.deliveryDirectory,
    wrapperSpec.path.split('/').at(-1),
  );
  assert.equal(existsSync(materializedWrapper), true);
  const wrapperPath = sourceInputPath(wrapperSpec.path);
  rmSync(wrapperPath, { force: true });
  await assert.rejects(
    () => runMaterializeFixture({
      skipBuild: true,
      moduleNames: ['numeric'],
      deliveryRoot,
      sourceRoot,
      generatedAt: '2026-08-23T00:00:00.000Z',
    }),
    /缺少 SDK 交付输入.*cpp_sdk_static/u,
  );
  assert.equal(existsSync(materializedWrapper), true, '事务回滚必须保留失败前的有效物化库');
  writeFileSync(wrapperPath, '');
  await assert.rejects(
    () => runMaterializeFixture({
      skipBuild: true,
      moduleNames: ['numeric'],
      deliveryRoot,
      sourceRoot,
      generatedAt: '2026-08-23T00:00:00.000Z',
    }),
    /Native SDK 交付输入是空文件.*cpp_sdk_static/u,
  );
});

test('scoped materialize 跳过不完整的非当前兄弟模块', async () => {
  resetFixtureRoot();
  assert.ok(deliveryRoot.startsWith(resolve(repoRoot, 'temp')), '测试 delivery root 必须位于 temp/**');
  for (const input of [...foundationInputs, ...nativeInputs('foundation', 'none')]) writeFixtureInput(input);
  mkdirSync(resolve(deliveryRoot, 'modules', 'crypto_primitives'), { recursive: true });
  writeFileSync(resolve(deliveryRoot, 'modules', 'crypto_primitives', 'stale.marker'), 'keep\n', 'utf8');

  await runMaterializeFixture({
    skipBuild: true,
    moduleNames: ['foundation'],
    deliveryRoot,
    sourceRoot,
    generatedAt: '2026-08-23T00:00:00.000Z',
  });

  assert.equal(
    existsSync(resolve(deliveryRoot, 'modules', 'crypto_primitives', 'stale.marker')),
    true,
    '不完整兄弟模块不属于当前物化范围时必须保留但不吸收入 manifest',
  );
  const manifest = JSON.parse(readFileSync(resolve(deliveryRoot, 'manifest.json'), 'utf8'));
  assert.deepEqual(manifest.modules, ['foundation']);
  assert.equal(
    manifest.files.some((file) => file.path === 'modules/crypto_primitives/stale.marker'),
    false,
    '不完整兄弟模块不得进入 manifest.files 摘要',
  );
  const consumerManifest = JSON.parse(readFileSync(resolve(deliveryRoot, 'consumer', 'consumer-manifest.json'), 'utf8'));
  assert.deepEqual(consumerManifest.modules.map((module) => module.id), ['foundation']);
});

for (const failurePhase of ['manifest', 'consumer', 'manifest-final']) {
  test(`scoped materialize 在 ${failurePhase} 写入后失败时恢复完整交付树`, async () => {
    resetFixtureRoot();
    for (const input of [...foundationInputs, ...nativeInputs('foundation', 'none')]) writeFixtureInput(input);
    for (const [path, content] of [
      ['modules/foundation/previous.marker', 'module-before\n'],
      ['legacy/foundation/previous.marker', 'legacy-before\n'],
      ['consumer/consumer-manifest.json', '{"version":"before"}\n'],
      ['consumer/native-assets.json', '{"assets":[]}\n'],
      ['consumer/README.md', 'consumer-before\n'],
      ['README.md', 'readme-before\n'],
      ['manifest.json', '{"generatedAt":"2026-01-01T00:00:00.000Z","modules":["foundation"],"selection":{"modules":["foundation"],"profile":"foundation"},"releaseVersion":null,"deliverySurface":"full"}\n'],
      ['modules/crypto_primitives/keep.marker', 'outside-scope\n'],
    ]) writeDeliveryFixtureFile(path, content);
    const before = snapshotDeliveryTree();
    const injectedError = new Error(`注入物化失败：${failurePhase}`);

    await assert.rejects(() => runMaterializeFixture({
      skipBuild: true,
      moduleNames: ['foundation'],
      deliveryRoot,
      sourceRoot,
      generatedAt: '2026-09-21T00:00:00.000Z',
      afterWrite(phase) {
        if (phase === failurePhase) throw injectedError;
      },
    }), (error) => error === injectedError);

    assert.deepEqual(snapshotDeliveryTree(), before);
  });
}

test('materialize 只接受显式 delivery-root 参数且拒绝缺少路径', () => {
  assert.equal(parseDeliveryRoot([]), null);
  assert.equal(
    parseDeliveryRoot(['--delivery-root', 'temp/delivery-candidates/1.0.0/ofstd']),
    resolve(repoRoot, 'temp/delivery-candidates/1.0.0/ofstd'),
  );
  assert.throws(() => parseDeliveryRoot(['--delivery-root']), /需要明确的 SDK delivery 目录/u);
});
