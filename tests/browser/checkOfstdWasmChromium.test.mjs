import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import test from 'node:test';

import { runReleaseProcess } from '../../scripts/release/lib/release-utils.mjs';
import { releaseGitEnvironment } from '../../scripts/release/lib/release-git-environment.mjs';
import { calculateTypeScriptTreeSha256 } from '../../scripts/sdk/build-sdk.mjs';
import { resolveOfslBuildToolEnvironment } from '../../scripts/build/ofslBuildToolEnvironment.mjs';
import { createPreferredPlaywrightEnvironment, PLAYWRIGHT_ENV_KEYS } from '../../scripts/examples/playwright-toolchain.mjs';
import { createOfslOutputLayoutEnvironment, resolveOfslOutputLayout } from '../../scripts/lib/ofsl-output-layout.mjs';
import { loadModulesRegistry } from '../../scripts/generator/load-sdk-targets.mjs';
import { loadOfslPackagePlan } from '../../scripts/lib/ofsl-package-plan-loader.mjs';
import { buildEmitContext } from '../../scripts/generator/lib/emit-context.mjs';
import { expandTemplates } from '../../scripts/generator/lib/expand-templates.mjs';
import { renderTemplate } from '../../scripts/generator/lib/template-renderer.mjs';
import { expectedMaterializedPaths } from '../../scripts/sdk/materialize-delivery.mjs';
import { decodeTypedValue } from '../framework/decode-input.mjs';
import * as runner from './check-ofstd-wasm-chromium.mjs';

const { MANAGED_PLAYWRIGHT_VERSION, resolveManagedPlaywrightRoots, serve } = runner;

const fixtureRoot = resolve(import.meta.dirname, '../../temp/ofstd-browser-delivery-fixtures', `fixtures-${process.pid}`);

test.before(() => {
  mkdirSync(fixtureRoot, { recursive: true });
  writeFileSync(resolve(fixtureRoot, 'README.md'), '本目录归 browser delivery layout 回归测试所有，仅包含本进程隔离夹具，测试结束后清理。\n', { flag: 'wx' });
});
test.after(() => {
  assert.equal(lstatSync(fixtureRoot).isSymbolicLink(), false);
  const actualRoot = realpathSync(fixtureRoot);
  assert.equal(process.platform === 'win32' ? actualRoot.toLowerCase() : actualRoot,
    process.platform === 'win32' ? fixtureRoot.toLowerCase() : fixtureRoot, '清理路径不得经链接离开本进程夹具目录');
  rmSync(fixtureRoot, { recursive: true, force: true });
});

test('browser delivery 从绑定候选 Output 读取生成清单，Source dist 不存在仍完整通过', () => {
  const fixture = prepareBrowserDeliveryFixture();
  assert.equal(existsSync(resolve(fixture.sourceRoot, 'dist')), false);
  assert.equal(existsSync(fixture.numericManifest), true);
  const observed = runner.validateBrowserDelivery(fixture.deliveryRoot, fixture.options);
  assert.deepEqual(observed, {
    root: fixture.deliveryRoot, profile: 'ofstd', releaseVersion: '2.0.0',
    units: 14, activeTargets: ['ts', 'cpp_sdk'],
  });
});

test('browser vectors 保留现行 deterministic_random 与 debug 的精确序列、引用和步骤预期', () => {
  const units = runner.loadBrowserUnits();
  const random = units.find((unit) => unit.name === 'deterministic_random');
  const randomSequence = random.cases.find((item) => item.id === 'engine-uniform-and-uuid-stateful-kat');
  assert.equal(randomSequence.steps.length, 10);
  assert.equal(randomSequence.steps[0].saveAs, 'eng');
  assert.equal(randomSequence.steps[1].args[0].$ofslResource, 'eng');
  assert.deepEqual(randomSequence.steps[1].args.slice(1).map(decodeTypedValue), [1n, 6n]);
  assert.deepEqual(randomSequence.steps.at(-1).destroyRefs, ['eng']);
  assert.deepEqual(randomSequence.steps.map(({ id, method }) => [id, method]), [
    ['create-engine', 'engineCreate'],
    ['uniform-int-1-to-6', 'engineUniformInt'],
    ['uniform-int-signed-range', 'engineUniformInt'],
    ['uniform-int-singleton-range', 'engineUniformInt'],
    ['uniform-float-unit', 'engineUniformFloat'],
    ['uniform-float-signed-range', 'engineUniformFloat'],
    ['uuid-from-engine', 'engineUuidFromEngine'],
    ['uniform-int-inverted-range-rejected', 'engineUniformInt'],
    ['uniform-float-empty-range-rejected', 'engineUniformFloat'],
    ['destroy-engine', 'engineDestroy'],
  ]);

  const debug = units.find((unit) => unit.name === 'debug');
  assert.deepEqual(debug.cases.filter((item) => item.steps).map(({ id, steps }) => [id, steps.map((step) => step.method)]), [
    ['console-timer-sequence-roundtrip', ['consoleTime', 'consoleTimeLog', 'consoleTime', 'consoleTimeEnd', 'consoleTimeEnd']],
    ['console-timer-exact-128-byte-label', ['consoleTime', 'consoleTimeEnd']],
  ]);
});

test('browser delivery 拒绝错误 Source、candidate、mode 和不完整输出布局', () => {
  const fixture = prepareBrowserDeliveryFixture();
  const binding = JSON.parse(fixture.options.environment.OPENFSN_OFSL_OUTPUT_LAYOUT);
  for (const [patch, expected] of [
    [{ sourceRoot: fixture.outputRoot }, /SourceRoot.*不一致/u],
    [{ candidateId: 'other-candidate' }, /source manifest 缺失/u],
    [{ mode: 'development', candidateId: null }, /source manifest 缺失/u],
    [{ candidateId: null }, /必须包含 candidateId/u],
    [{ mode: 'unknown' }, /mode 无效/u],
  ]) {
    const environment = { OPENFSN_OFSL_OUTPUT_LAYOUT: JSON.stringify({ ...binding, ...patch }) };
    assert.throws(() => runner.validateBrowserDelivery(fixture.deliveryRoot,
      { rootDir: fixture.sourceRoot, environment }), expected);
  }
  delete binding.outputBaseRoot;
  assert.throws(() => runner.validateBrowserDelivery(fixture.deliveryRoot, {
    rootDir: fixture.sourceRoot,
    environment: { OPENFSN_OFSL_OUTPUT_LAYOUT: JSON.stringify(binding) },
  }), /字段必须精确/u);
});

test('browser delivery 的候选生成清单缺失不得回退 Source 或已物化 SDK', () => {
  const fixture = prepareBrowserDeliveryFixture();
  rmSync(fixture.numericManifest);
  assert.throws(() => runner.validateBrowserDelivery(fixture.deliveryRoot, fixture.options), /Numeric\.sources\.json.*缺失/u);
});

test('browser delivery 保持完整 files、bytes、hash 与版本回读拒绝', () => {
  for (const mutation of ['unlisted', 'bytes', 'sha256', 'version']) {
    const fixture = prepareBrowserDeliveryFixture();
    const manifestPath = resolve(fixture.deliveryRoot, 'manifest.json');
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
    if (mutation === 'unlisted') writeDeliveryFixtureFile(fixture.deliveryRoot, 'unexpected.txt', '未登记文件\n');
    if (mutation === 'bytes') manifest.files[0].bytes += 1;
    if (mutation === 'sha256') manifest.files[0].sha256 = '0'.repeat(64);
    if (mutation === 'version') manifest.releaseVersion = '2.0.1';
    writeDeliveryFixtureFile(fixture.deliveryRoot, 'manifest.json', JSON.stringify(manifest) + '\n');
    const expected = mutation === 'unlisted' ? /磁盘文件未登记/u
      : mutation === 'version' ? /版本必须与 delivery 一致/u : new RegExp(mutation, 'u');
    assert.throws(() => runner.validateBrowserDelivery(fixture.deliveryRoot, fixture.options), expected);
  }
});

test('Playwright package 与 browser payload 必须由同一受管版本派生', () => {
  const fixture = prepareToolOwnerFixture();
  const roots = resolveManagedPlaywrightRoots(fixture.sourceRoot, MANAGED_PLAYWRIGHT_VERSION,
    fixture.browsersRoot, { env: fixture.env });
  assert.equal(roots.packageRoot, fixture.playwrightRoot);
  assert.equal(roots.binding.version, MANAGED_PLAYWRIGHT_VERSION);
  assert.equal(roots.browsersRoot, fixture.browsersRoot);
  assert.equal(roots.binding.executablePath, resolve(fixture.browsersRoot, 'chromium.exe'));
  assert.throws(() => resolveManagedPlaywrightRoots(fixture.sourceRoot, '0.0.0', fixture.browsersRoot,
    { env: fixture.env }), /版本必须符合现行门禁/u);
});

test('Source owner 直启的 SOURCE_TEMP binding 删除 SOURCE marker 必须拒绝，不能按 temp 目录形状接受', async () => {
  const fixture = prepareToolOwnerFixture();
  const incomplete = Object.fromEntries(PLAYWRIGHT_ENV_KEYS.map((key) => [key, fixture.env[key]]));
  delete incomplete.OPENFSN_PLAYWRIGHT_SOURCE;
  assert.throws(() => resolveManagedPlaywrightRoots(fixture.ownerRoot, MANAGED_PLAYWRIGHT_VERSION,
    fixture.browsersRoot, { env: incomplete }), /身份字段不完整/u);
  await assert.rejects(() => runner.loadPlaywright({ rootDir: fixture.ownerRoot, env: incomplete }), /身份字段不完整/u);
});

test('同仓 worktree 从既有 managed binding 读取 ToolOwner 的 Playwright，不改变原环境', () => {
  const fixture = prepareToolOwnerFixture();
  const before = { ...fixture.env };
  const roots = resolveManagedPlaywrightRoots(fixture.sourceRoot, MANAGED_PLAYWRIGHT_VERSION,
    fixture.browsersRoot, { env: fixture.env });
  assert.equal(roots.packageRoot, fixture.playwrightRoot);
  assert.equal(roots.browsersRoot, fixture.browsersRoot);
  assert.deepEqual(fixture.env, before);
  assert.equal(resolveManagedPlaywrightRoots(fixture.ownerRoot, MANAGED_PLAYWRIGHT_VERSION,
    fixture.browsersRoot, { env: fixture.env }).packageRoot, fixture.playwrightRoot);
});

test('另一仓即使声明完整 managed env，也不能成为 browser ToolOwner', () => {
  const fixture = prepareToolOwnerFixture();
  const otherSource = resolve(fixture.ownerRoot, 'temp', 'other-repository');
  mkdirSync(otherSource);
  runFixtureGit(['init', '--quiet', otherSource]);
  assert.throws(() => resolveManagedPlaywrightRoots(otherSource, MANAGED_PLAYWRIGHT_VERSION,
    fixture.browsersRoot, { env: fixture.env }), /同一 Git|common-dir/iu);
  assert.throws(() => resolveManagedPlaywrightRoots(fixture.sourceRoot, MANAGED_PLAYWRIGHT_VERSION,
    fixture.browsersRoot, { env: { ...fixture.env, OPENFSN_SOURCE_REPO_ROOT: otherSource } }), /同一 Source owner|ToolOwner.*声明|声明.*ToolOwner/iu);
});

test('显式 package 必须完整绑定 ToolOwner 的精确 package 身份，任意 temp 路径也不得替换', () => {
  const fixture = prepareToolOwnerFixture();
  const options = { env: { ...fixture.env } };
  assert.equal(resolveManagedPlaywrightRoots(fixture.sourceRoot, MANAGED_PLAYWRIGHT_VERSION,
    fixture.browsersRoot, options).packageRoot, fixture.playwrightRoot);
  const local = resolve(fixture.sourceRoot, 'temp', 'explicit-playwright');
  mkdirSync(local, { recursive: true });
  options.env.OPENFSN_PLAYWRIGHT_ROOT = local;
  assert.throws(() => resolveManagedPlaywrightRoots(fixture.sourceRoot, MANAGED_PLAYWRIGHT_VERSION,
    fixture.browsersRoot, options), /Playwright 环境/u);
  options.env.OPENFSN_PLAYWRIGHT_ROOT = resolve(fixture.ownerRoot, 'temp', 'other-package');
  assert.throws(() => resolveManagedPlaywrightRoots(fixture.sourceRoot, MANAGED_PLAYWRIGHT_VERSION,
    fixture.browsersRoot, options), /Playwright 环境/u);
});

test('Playwright package 或祖先 junction 不能越过受管工具边界', async () => {
  const fixture = prepareToolOwnerFixture();
  const link = resolve(fixture.ownerRoot, 'temp', 'linked-playwright');
  symlinkSync(fixture.playwrightRoot, link, 'junction');
  assert.throws(() => resolveManagedPlaywrightRoots(fixture.ownerRoot, MANAGED_PLAYWRIGHT_VERSION,
    fixture.browsersRoot, { env: { ...fixture.env, OPENFSN_PLAYWRIGHT_ROOT: link } }), /link|reparse|junction/iu);
  const nested = resolve(fixture.ownerRoot, 'temp', 'linked-parent');
  symlinkSync(resolve(fixture.ownerRoot, 'temp', 'tools'), nested, 'junction');
  assert.throws(() => resolveManagedPlaywrightRoots(fixture.ownerRoot, MANAGED_PLAYWRIGHT_VERSION,
    fixture.browsersRoot, { env: { ...fixture.env, OPENFSN_PLAYWRIGHT_ROOT: resolve(nested, 'playwright-1.62.1/node_modules/playwright') } }), /link|reparse|junction/iu);
  const core = resolve(fixture.packageRoot, 'node_modules', 'playwright-core');
  rmSync(core, { recursive: true });
  symlinkSync(fixture.browsersRoot, core, 'junction');
  await assert.rejects(() => runner.loadPlaywright({ rootDir: fixture.sourceRoot, env: fixture.env }), /link|reparse|junction/iu);
});

test('原 package loader 从同仓 ToolOwner 加载三 engine，保持独立 browser cache 路径', async () => {
  const fixture = prepareToolOwnerFixture();
  const loaded = await runner.loadPlaywright({ rootDir: fixture.sourceRoot, env: fixture.env });
  assert.equal(loaded.metadata.packageRoot, fixture.playwrightRoot);
  assert.equal(loaded.metadata.packageVersion, MANAGED_PLAYWRIGHT_VERSION);
  assert.equal(loaded.metadata.browsersPath, fixture.browsersRoot);
  for (const engine of ['chromium', 'firefox', 'webkit']) {
    assert.equal(loaded.engines[engine].fixtureEngine, engine);
  }
});

test('OFSTD Chromium runner 支持显式 delivery root，默认 browser 参数保持不变', () => {
  const deliveryRoot = prepareDeliveryFixture();
  assert.deepEqual(runner.parseRunnerArgs([]), { browser: 'chromium', deliveryRoot: null });
  assert.deepEqual(runner.parseRunnerArgs(['--browser=chromium']), {
    browser: 'chromium',
    deliveryRoot: null,
  });
  assert.deepEqual(runner.parseRunnerArgs(['--browser=chromium', '--delivery-root', deliveryRoot]), {
    browser: 'chromium',
    deliveryRoot,
  });
  assert.throws(() => runner.parseRunnerArgs(['--delivery-root']), /delivery root/iu);
  assert.throws(() => runner.parseRunnerArgs(['--delivery-root', deliveryRoot, '--delivery-root', deliveryRoot]), /重复/iu);
});

test('OFSTD Chromium runner 只接受仓内普通 temp delivery root', () => {
  const deliveryRoot = prepareDeliveryFixture();
  const repositoryRoot = resolve(import.meta.dirname, '../..');
  assert.equal(runner.resolveDeliveryRoot(deliveryRoot, { repositoryRoot }), deliveryRoot);
  assert.throws(() => runner.resolveDeliveryRoot(resolve(repositoryRoot, 'dist/sdk'), { repositoryRoot }), /temp/iu);
  const junctionLstat = (candidate) => resolve(candidate) === deliveryRoot
    ? { isSymbolicLink: () => true, isDirectory: () => true, isFile: () => false }
    : lstatSync(candidate);
  assert.throws(() => runner.resolveDeliveryRoot(deliveryRoot, { repositoryRoot, lstatFn: junctionLstat }), /symlink|junction/iu);
});

test('OFSTD browser harness 从 composition package root 导入 Foundation', () => {
  const source = readFileSync(resolve(import.meta.dirname, 'ofstdBrowserHarness.mjs'), 'utf8');
  assert.match(source,
    /await import\('\/dist\/sdk\/modules\/foundation\/ts\/Foundation\.js'\)/u,
    'Foundation 必须通过 @openfsn/ofstd package root 公开入口加载');
  assert.doesNotMatch(source,
    /await import\('\/dist\/sdk\/modules\/foundation\/ts\/dist\/Foundation\.js'\)/u,
    'Foundation 不得回退到 unit dist 入口');
});

test('OFSTD browser static URLs 映射到候选 SDK、runtime 与 WASM，缺失路径不回退 canonical', () => {
  const deliveryRoot = prepareDeliveryFixture();
  const paths = [
    ['/dist/sdk/modules/foundation/ts/Foundation.js', 'modules/foundation/ts/Foundation.js', 'candidate-foundation'],
    ['/dist/sdk/modules/foundation/ts/Status.js', 'modules/foundation/ts/Status.js', 'candidate-status'],
    ['/dist/sdk/modules/foundation/ts/SecureRandom.js', 'modules/foundation/ts/SecureRandom.js', 'candidate-secure-random'],
    ['/dist/sdk/modules/foundation/ts/runtime/dist/index.js', 'modules/foundation/ts/runtime/dist/index.js', 'candidate-runtime'],
    ['/dist/wasm/foundation/foundation.js', 'modules/foundation/wasm/foundation.js', 'candidate-wasm'],
  ];
  for (const [url, relativePath, body] of paths) {
    writeDeliveryFixtureFile(deliveryRoot, relativePath, body);
    const response = createResponse();
    serve({ method: 'GET', url }, response, { deliveryRoot });
    assert.equal(response.statusCode, 200, url);
    assert.equal(response.body.toString('utf8'), body, url);
  }
  const missing = createResponse();
  serve({ method: 'GET', url: '/dist/sdk/modules/foundation/ts/missing.js' }, missing, { deliveryRoot });
  assert.equal(missing.statusCode, 404);
});

test('browser serve 遇到受管 root 内 symlink 必须返回 404', () => {
  mkdirSync(resolve(fixtureRoot, 'assets'), { recursive: true });
  const outside = resolve(fixtureRoot, 'outside.js');
  writeFileSync(outside, 'export const outside = true;\n', 'utf8');
  const link = resolve(fixtureRoot, 'assets', 'link.js');
  let lstatFn = lstatSync;
  try {
    symlinkSync(outside, link, 'file');
  } catch (error) {
    assert.equal(error.code, 'EPERM');
    lstatFn = (candidate) => candidate === link
      ? { isSymbolicLink: () => true, isDirectory: () => false, isFile: () => false }
      : lstatSync(candidate);
  }
  const response = {
    statusCode: null,
    body: null,
    writeHead(statusCode) { this.statusCode = statusCode; },
    end(body) { this.body = body; },
  };
  serve({ method: 'GET', url: '/assets/link.js' }, response, { rootDir: fixtureRoot, lstatFn });
  assert.equal(response.statusCode, 404);
  assert.equal(response.body, 'not found');
});

test('browser serve 遇到受管 root 内 junction 必须返回 404', () => {
  const link = resolve(fixtureRoot, 'assets', 'junction.js');
  const response = {
    statusCode: null,
    body: null,
    writeHead(statusCode) { this.statusCode = statusCode; },
    end(body) { this.body = body; },
  };
  serve({ method: 'GET', url: '/assets/junction.js' }, response, {
    rootDir: fixtureRoot,
    lstatFn: (candidate) => candidate === link
      ? { isSymbolicLink: () => true, isDirectory: () => true, isFile: () => false }
      : lstatSync(candidate),
  });
  assert.equal(response.statusCode, 404);
  assert.equal(response.body, 'not found');
});

function prepareDeliveryFixture() {
  const deliveryRoot = resolve(fixtureRoot, 'delivery');
  mkdirSync(deliveryRoot, { recursive: true });
  writeFileSync(resolve(deliveryRoot, 'manifest.json'), '{}\n', 'utf8');
  return deliveryRoot;
}

let deliveryFixtureIndex = 0;

function prepareBrowserDeliveryFixture() {
  const repositoryRoot = resolve(import.meta.dirname, '../..');
  const directory = resolve(fixtureRoot, `layout-${deliveryFixtureIndex++}`);
  const sourceRoot = resolve(directory, 'source');
  const outputRoot = resolve(directory, 'output');
  copyTrackedNativePlanInputs(repositoryRoot, sourceRoot);
  for (const path of [
    'ofsl/registry/modules.json', 'ofsl/registry/sdk-targets.json',
  ]) {
    writeDeliveryFixtureFile(sourceRoot, path, readFileSync(resolve(repositoryRoot, path), 'utf8'));
  }
  const packageConfig = JSON.parse(readFileSync(resolve(repositoryRoot, 'openfsn.package.json'), 'utf8'));
  packageConfig.version = '2.0.0';
  packageConfig.extensions['openfsn.ofsl'].options.packages = {
    'support:runtime': { version: '2.0.0' },
    'support:consumer-kit': { version: '2.0.0' },
  };
  packageConfig.extensions['openfsn.ofsl'].options.native = {
    ...packageConfig.extensions['openfsn.ofsl'].options.native,
    libraryGroups: [
      { id: 'uri', packages: ['unit:uri'], linkage: 'both' },
      { id: 'regexp', packages: ['unit:regexp'], linkage: 'both' },
      { id: 'process', packages: ['unit:process'], linkage: 'both' },
    ],
  };
  writeDeliveryFixtureFile(sourceRoot, 'openfsn.package.json', JSON.stringify(packageConfig) + '\n');
  for (const name of ['runtime', 'consumer-kit']) {
    const path = `packages/ofsl-${name}/package.json`;
    const metadata = JSON.parse(readFileSync(resolve(repositoryRoot, path), 'utf8'));
    writeDeliveryFixtureFile(sourceRoot, path, JSON.stringify({ ...metadata, version: '2.0.0' }) + '\n');
  }
  writeDeliveryFixtureFile(sourceRoot, 'packages/ofsl-runtime/dist/index.js', 'export const fixture = true;\n');
  const sourceRegistry = loadModulesRegistry({ rootDir: sourceRoot });
  const composition = sourceRegistry.sdkCompositions.ofstd;
  const units = composition.contractUnits;
  const layout = resolveOfslOutputLayout({ sourceRoot, outputBaseRoot: outputRoot, mode: 'release', candidateId: 'browser-candidate' });
  writeFoundationGeneratedInputs(repositoryRoot, sourceRoot, layout.paths.generated);
  for (const unit of units.filter((name) => name !== 'foundation')) {
    const surface = sourceRegistry.modules[unit].sdkSurface;
    writeDeliveryFixtureFile(layout.paths.generated, `cpp_sdk/${unit}/${surface}.sources.json`, JSON.stringify({
      format: 'ofsl.cpp-sdk-sources.v1', module: unit, surface, sources: [`${surface}.cpp`], privateSupport: [],
    }) + '\n');
    writeDeliveryFixtureFile(layout.paths.generated, `cpp_sdk/${unit}/${surface}.cpp`, '// 独立生成清单夹具。\n');
    writeDeliveryFixtureFile(layout.paths.generated, `cpp_sdk/${unit}/${surface}.hpp`, '#pragma once\n');
  }
  const deliveryRoot = resolve(directory, 'delivery');
  const paths = expectedMaterializedPaths({ rootDir: sourceRoot, moduleNames: units, generatedRoot: layout.paths.generated });
  const foundationPackage = JSON.parse(readFileSync(resolve(layout.paths.generated, 'ts', 'foundation', 'package.json'), 'utf8'));
  const foundationJsPackage = {
    ...foundationPackage,
    exports: {
      '.': { default: './Foundation.js' },
      './wasm': './foundation.wasm.js',
      './api': foundationPackage.exports['./api'],
      './package.json': './package.json',
    },
    files: foundationPackage.files.filter((path) => !path.endsWith('.ts')),
  };
  const packages = units.map((unit) => ({ module: unit, target: 'ts', name: unit === 'foundation' ? foundationPackage.name : `@openfsn/ofsl-${unit}`, version: '2.0.0' }));
  const runtimePackage = { source: 'runtimePackage', name: '@openfsn/ofsl-runtime', version: '2.0.0' };
  const bodies = new Map(paths.map((path) => [path, '隔离 delivery 路径夹具。\n']));
  for (const pkg of packages) {
    const metadata = pkg.module === 'foundation' ? foundationPackage : { name: pkg.name, version: pkg.version };
    const jsMetadata = pkg.module === 'foundation' ? foundationJsPackage : metadata;
    bodies.set(`modules/${pkg.module}/ts/package.json`, JSON.stringify(metadata) + '\n');
    bodies.set(`modules/${pkg.module}/js/package.json`, JSON.stringify(jsMetadata) + '\n');
    bodies.set(`modules/${pkg.module}/ts/runtime/package.json`, JSON.stringify({ name: runtimePackage.name, version: runtimePackage.version }) + '\n');
  }
  bodies.set('consumer/consumer-manifest.json', JSON.stringify({
    schemaVersion: 'ofsl-consumer-manifest@1',
    modules: units.map((id) => ({ id, sdkTargets: composition.sdkTargets })),
    targets: composition.sdkTargets, packages: [...packages, runtimePackage],
  }) + '\n');
  const files = [...bodies].map(([path, body]) => {
    writeDeliveryFixtureFile(deliveryRoot, path, body);
    return { path, bytes: Buffer.byteLength(body), sha256: createHash('sha256').update(body).digest('hex') };
  });
  writeDeliveryFixtureFile(deliveryRoot, 'manifest.json', JSON.stringify({
    module: 'ofstd', modules: [...units].sort(), selection: { modules: units, profile: 'ofstd' }, releaseVersion: '2.0.0', files,
  }) + '\n');
  return {
    sourceRoot, outputRoot, deliveryRoot,
    numericManifest: resolve(layout.paths.generated, 'cpp_sdk/numeric/Numeric.sources.json'),
    options: { rootDir: sourceRoot, environment: createOfslOutputLayoutEnvironment(layout, {}) },
  };
}

function writeFoundationGeneratedInputs(repositoryRoot, sourceRoot, generatedRoot) {
  const module = loadModulesRegistry({ rootDir: sourceRoot }).modules.foundation;
  const failures = [];
  const context = buildEmitContext({
    idl: JSON.parse(readFileSync(resolve(repositoryRoot, module.idl), 'utf8')),
    requestedModuleName: 'foundation', sdkSurface: module.sdkSurface,
    sdkTargetIds: module.sdkTargets, coreBinding: module.coreBinding, deliveryProfile: 'module',
    packageLicense: JSON.parse(readFileSync(resolve(sourceRoot, 'openfsn.package.json'), 'utf8')).license,
    packagePlan: loadOfslPackagePlan({ rootDir: sourceRoot }),
  }, failures);
  const plans = expandTemplates({
    moduleName: 'foundation', sdkSurface: module.sdkSurface,
    sdkTargetIds: ['ts', 'cpp_sdk'], deliveryProfile: 'module', failures,
  }).filter(([, outputPath]) => outputPath.startsWith('dist/ts/foundation/')
    || (outputPath.startsWith('dist/cpp_sdk/foundation/') && outputPath.endsWith('.hpp')));
  // 根级清单与源文件沿真实模板渲染，派生文件仅作为 inventory 元数据夹具。
  for (const [templatePath, outputPath] of plans) {
    writeDeliveryFixtureFile(generatedRoot, outputPath.slice('dist/'.length),
      `${renderTemplate(templatePath, context, failures).trim()}\n`);
  }
  assert.deepEqual(failures, [], 'Foundation 夹具输入必须沿当前模板组渲染');
  const packageRoot = resolve(generatedRoot, 'ts', 'foundation');
  const manifest = JSON.parse(readFileSync(resolve(packageRoot, 'package.json'), 'utf8'));
  for (const artifact of manifest.files.filter((path) => !path.includes('/') && /\.(?:js|d\.ts)$/u.test(path) && !path.endsWith('.wasm.js'))) {
    writeDeliveryFixtureFile(packageRoot, artifact, 'export {};\n');
  }
}

let ownerFixtureIndex = 0;
let installedToolEnvironment;

function prepareToolOwnerFixture() {
  installedToolEnvironment ??= resolveOfslBuildToolEnvironment({
    environment: { ...process.env },
    browsers: [],
  }).env;
  const ownerRoot = resolve(fixtureRoot, `tool-owner-${ownerFixtureIndex++}`);
  const sourceRoot = resolve(ownerRoot, 'temp', 'source');
  const toolsRoot = resolve(ownerRoot, 'temp', 'tools');
  const packageRoot = resolve(toolsRoot, `playwright-${MANAGED_PLAYWRIGHT_VERSION}`);
  const browsersRoot = resolve(ownerRoot, 'browser-cache');
  mkdirSync(ownerRoot, { recursive: true });
  writeFileSync(resolve(ownerRoot, 'README.md'), '本目录为 browser ToolOwner 回归的隔离 Git 夹具，不属于产品 Source 或安装目录。\n');
  runFixtureGit(['init', '--quiet', ownerRoot]);
  runFixtureGit(['-C', ownerRoot, 'worktree', 'add', '--quiet', '--orphan', sourceRoot]);
  const typescript = resolve(toolsRoot, 'typescript-5.9.3');
  mkdirSync(resolve(typescript, 'bin'), { recursive: true });
  mkdirSync(resolve(typescript, 'lib'), { recursive: true });
  writeFileSync(resolve(typescript, 'package.json'), JSON.stringify({
    name: 'typescript', version: '5.9.3', main: 'index.cjs', bin: { tsc: './bin/tsc' },
  }) + '\n');
  writeFileSync(resolve(typescript, 'index.cjs'), "module.exports = { version: '5.9.3' };\n");
  writeFileSync(resolve(typescript, 'lib', 'typescript.js'),
    "const unavailable = () => { throw new Error('身份夹具不执行编译'); }; module.exports = { version: '5.9.3', readConfigFile: unavailable, parseJsonConfigFileContent: unavailable, createProgram: unavailable, getPreEmitDiagnostics: unavailable };\n");
  writeFileSync(resolve(typescript, 'bin', 'tsc'), '隔离夹具占位，不执行编译器。\n');
  mkdirSync(browsersRoot);
  mkdirSync(resolve(packageRoot, 'node_modules', 'playwright'), { recursive: true });
  mkdirSync(resolve(packageRoot, 'node_modules', 'playwright-core'), { recursive: true });
  writeFileSync(resolve(packageRoot, 'package.json'), '{}\n');
  writeFileSync(resolve(packageRoot, 'node_modules', 'playwright', 'package.json'),
    JSON.stringify({ name: 'playwright', version: MANAGED_PLAYWRIGHT_VERSION, main: 'index.cjs' }) + '\n');
  writeFileSync(resolve(packageRoot, 'node_modules', 'playwright-core', 'package.json'),
    JSON.stringify({ name: 'playwright-core', version: MANAGED_PLAYWRIGHT_VERSION }) + '\n');
  for (const engine of ['chromium', 'firefox', 'webkit']) {
    writeFileSync(resolve(browsersRoot, `${engine}.exe`), '隔离身份夹具，不启动浏览器。\n');
  }
  writeFileSync(resolve(packageRoot, 'node_modules', 'playwright', 'index.cjs'),
    `module.exports = Object.fromEntries(['chromium', 'firefox', 'webkit'].map(engine => [engine, { fixtureEngine: engine, executablePath: () => require('node:path').join(process.env.PLAYWRIGHT_BROWSERS_PATH, engine + '.exe') }]));\n`);
  const env = {
    ...installedToolEnvironment,
    OPENFSN_SOURCE_REPO_ROOT: ownerRoot, OPENFSN_MANAGED_TOOLS_ROOT: toolsRoot,
    OPENFSN_TYPESCRIPT_SOURCE: 'SOURCE_TEMP',
    OPENFSN_TYPESCRIPT_ROOT: typescript, OPENFSN_TYPESCRIPT_TSC: resolve(typescript, 'bin', 'tsc'),
    OPENFSN_TYPESCRIPT_TREE_SHA256: calculateTypeScriptTreeSha256(typescript), OPENFSN_TYPESCRIPT_VERSION: '5.9.3',
  };
  for (const key of PLAYWRIGHT_ENV_KEYS) delete env[key];
  env.PLAYWRIGHT_BROWSERS_PATH = browsersRoot;
  const playwrightRoot = resolve(packageRoot, 'node_modules/playwright');
  const binding = createPreferredPlaywrightEnvironment({
    sourceRepoRoot: ownerRoot, environment: env, globalRoots: [], fallbackRoot: playwrightRoot,
  });
  return { ownerRoot, sourceRoot, packageRoot, playwrightRoot, browsersRoot, env: binding.env };
}

function runFixtureGit(args) {
  const result = runReleaseProcess('git', args, { timeout: 10000 });
  assert.equal(result.status, 0, result.error?.message ?? result.stderr);
}

function writeDeliveryFixtureFile(deliveryRoot, relativePath, body) {
  const path = resolve(deliveryRoot, relativePath);
  mkdirSync(resolve(path, '..'), { recursive: true });
  writeFileSync(path, body, 'utf8');
}

function copyTrackedNativePlanInputs(repositoryRoot, sourceRoot) {
  const libraryUnits = ['uri', 'regexp', 'process'];
  const listed = runReleaseProcess('git', [
    'ls-files', '--cached', '--others', '--exclude-standard', '-z', '--', 'cmake',
    ...libraryUnits.map((unit) => `cpp/core/${unit}`),
    ...libraryUnits.map((unit) => `cpp/pal/${unit}`),
    ...libraryUnits.map((unit) => `ofsl/idl/${unit}/${unit}.json`),
  ], {
    cwd: repositoryRoot,
    env: releaseGitEnvironment(),
  });
  assert.equal(listed.status, 0, listed.stderr);
  const paths = listed.stdout.split('\0').filter(Boolean);
  for (const required of ['cmake/ofsl-native-plan.cmake', 'cmake/ofsl-runtime-objects.cmake',
    'cmake/ofsl-module.cmake', 'cmake/ofsl-network-native-targets.cmake', 'cmake/ofsl-native-module.cmake',
    'cpp/core/uri/uri_core.cpp', 'cpp/core/uri/uri_anchor.cpp', 'ofsl/idl/uri/uri.json']) {
    assert.ok(paths.includes(required), `Native SourceRoot 夹具缺少 tracked 输入：${required}`);
  }
  for (const path of paths) {
    const input = resolve(repositoryRoot, path);
    const info = lstatSync(input);
    assert.ok(info.isFile() && !info.isSymbolicLink(), `Native SourceRoot 夹具输入必须为本仓普通文件：${path}`);
    const output = resolve(sourceRoot, path);
    mkdirSync(dirname(output), { recursive: true });
    copyFileSync(input, output);
  }
}

function createResponse() {
  return {
    statusCode: null,
    body: null,
    writeHead(statusCode) { this.statusCode = statusCode; },
    end(body) { this.body = body; },
  };
}
