import assert from 'node:assert/strict';
import { lstatSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { resolveOfslBuildToolEnvironment } from '../../scripts/build/ofslBuildToolEnvironment.mjs';
import { runReleaseProcess } from '../../scripts/release/lib/release-utils.mjs';
import { calculateTypeScriptTreeSha256 } from '../../scripts/sdk/build-sdk.mjs';
import {
  browserEnvironmentKeys,
  createPreferredPlaywrightEnvironment,
  PLAYWRIGHT_PACKAGE_ENV_KEYS,
  PLAYWRIGHT_SOURCE_ENV_KEY,
  PLAYWRIGHT_ENV_KEYS,
} from '../../scripts/examples/playwright-toolchain.mjs';
import { loadPlaywright, resolveManagedPlaywrightRoots } from './check-ofstd-wasm-chromium.mjs';

const root = resolve(import.meta.dirname, '../..');
const environment = { ...process.env };
if (!PLAYWRIGHT_ENV_KEYS.some((key) => environment[key])
  && process.platform === 'win32' && environment.LOCALAPPDATA) {
  environment.PLAYWRIGHT_BROWSERS_PATH = resolve(environment.LOCALAPPDATA, 'ms-playwright');
}
const buildToolEnvironment = resolveOfslBuildToolEnvironment({ root, environment, browsers: [] });
const toolOwnerRoot = buildToolEnvironment.sourceRepoRoot;
const binding = createPreferredPlaywrightEnvironment({
  sourceRepoRoot: toolOwnerRoot,
  environment: buildToolEnvironment.env,
});
const fixtureRoot = resolve(root, 'temp/p42-browser-negative-fixture-batch-20261014', `fixtures-${process.pid}`);
let fixtureIndex = 0;
let installedToolEnvironment;

test.before(() => {
  mkdirSync(fixtureRoot, { recursive: true });
  writeFileSync(resolve(fixtureRoot, 'README.md'), '本目录归当前 browser binding 测试进程所有，仅包含真实 Git/worktree 和微型工具身份夹具，结束后清理。\n', { flag: 'wx' });
});
test.after(() => {
  assert.equal(lstatSync(fixtureRoot).isSymbolicLink(), false);
  const actualRoot = realpathSync(fixtureRoot);
  assert.equal(process.platform === 'win32' ? actualRoot.toLowerCase() : actualRoot,
    process.platform === 'win32' ? fixtureRoot.toLowerCase() : fixtureRoot, '清理不得越出本进程隔离夹具目录');
  rmSync(fixtureRoot, { recursive: true, force: true });
});

test('完全无 binding 的直启仅由正式 resolver 选择已有工具并形成完整身份', async () => {
  const unbound = { ...buildToolEnvironment.env, PLAYWRIGHT_BROWSERS_PATH: binding.cacheRoot };
  for (const key of PLAYWRIGHT_ENV_KEYS) {
    if (key !== 'PLAYWRIGHT_BROWSERS_PATH') delete unbound[key];
  }
  const selected = createPreferredPlaywrightEnvironment({ sourceRepoRoot: toolOwnerRoot, environment: unbound });
  const loaded = await loadPlaywright({ rootDir: root, env: unbound });
  assert.equal(loaded.metadata.packageRoot, selected.packageRoot);
  assert.equal(loaded.metadata.packageVersion, selected.version);
  assert.equal(loaded.metadata.treeSha256, selected.treeSha256);
  assert.equal(loaded.metadata.executableSha256, selected.executableSha256);
});

test('正式 resolver 的已绑定 GLOBAL package 实现根可由原 browser loader 读取', async () => {
  const before = { ...binding.env };
  const loaded = await loadPlaywright({ rootDir: root, env: { ...binding.env } });
  assert.equal(loaded.metadata.packageRoot, binding.packageRoot);
  assert.equal(loaded.metadata.packageVersion, binding.version);
  assert.equal(loaded.metadata.executableSha256, binding.executableSha256);
  assert.equal(loaded.engines.chromium.executablePath(), binding.executablePath);
  assert.deepEqual(binding.env, before);
});

test('绑定完整身份后版本、package tree、browser executable、任意根漂移均拒绝，不启用 fallback', () => {
  const fixture = prepareToolOwnerFixture();
  for (const [key, value] of [
    ['OPENFSN_PLAYWRIGHT_VERSION', '0.0.0'],
    ['OPENFSN_PLAYWRIGHT_TREE_SHA256', '0'.repeat(64)],
    ['OPENFSN_PLAYWRIGHT_CHROMIUM_SHA256', '0'.repeat(64)],
  ]) {
    assert.throws(() => resolveManagedPlaywrightRoots(fixture.sourceRoot, fixture.binding.version, fixture.binding.cacheRoot, {
      env: { ...fixture.binding.env, [key]: value },
    }), /没有可用的 Playwright 环境/u, key);
  }
  assert.throws(() => resolveManagedPlaywrightRoots(root, binding.version, binding.cacheRoot, {
    env: { ...binding.env, OPENFSN_PLAYWRIGHT_ROOT: resolve(root, 'temp') },
  }), /没有可用的 Playwright 环境/u, 'OPENFSN_PLAYWRIGHT_ROOT');
  const incomplete = { ...fixture.binding.env };
  delete incomplete.OPENFSN_PLAYWRIGHT_TREE_SHA256;
  assert.throws(() => resolveManagedPlaywrightRoots(fixture.sourceRoot, fixture.binding.version, fixture.binding.cacheRoot, { env: incomplete }), /身份字段不完整/u);

  const entry = resolve(fixture.binding.packageRoot, 'index.cjs');
  const original = readFileSync(entry);
  writeFileSync(entry, Buffer.concat([original, Buffer.from('// 真实文件漂移反证。\n')]));
  assert.throws(() => resolveManagedPlaywrightRoots(fixture.sourceRoot, fixture.binding.version, fixture.binding.cacheRoot, {
    env: { ...fixture.binding.env },
  }), /package tree.*摘要漂移/u);
  writeFileSync(entry, original);
  rmSync(fixture.binding.executablePath);
  assert.throws(() => resolveManagedPlaywrightRoots(fixture.sourceRoot, fixture.binding.version, fixture.binding.cacheRoot, {
    env: { ...fixture.binding.env },
  }), /浏览器缓存可执行文件不存在/u);
});

test('已绑定身份逐项缺失必须拒绝，删除 SOURCE marker 也不能进入旧目录 fallback', async () => {
  const fixture = prepareToolOwnerFixture();
  for (const key of [PLAYWRIGHT_SOURCE_ENV_KEY, ...PLAYWRIGHT_PACKAGE_ENV_KEYS, ...browserEnvironmentKeys('chromium')]) {
    const incomplete = { ...fixture.binding.env };
    delete incomplete[key];
    assert.throws(() => resolveManagedPlaywrightRoots(fixture.sourceRoot, fixture.binding.version, fixture.binding.cacheRoot, {
      env: incomplete,
    }), /身份字段不完整/u, key);
    await assert.rejects(() => loadPlaywright({ rootDir: fixture.sourceRoot, env: incomplete }), /身份字段不完整/u, key);
  }
});

function prepareToolOwnerFixture() {
  installedToolEnvironment ??= resolveOfslBuildToolEnvironment({ environment: { ...process.env }, browsers: [] }).env;
  const ownerRoot = resolve(fixtureRoot, `tool-owner-${fixtureIndex++}`);
  const sourceRoot = resolve(ownerRoot, 'temp/source');
  const toolsRoot = resolve(ownerRoot, 'temp/tools');
  const packageRoot = resolve(toolsRoot, `playwright-${binding.version}`);
  const browsersRoot = resolve(ownerRoot, 'browser-cache');
  mkdirSync(ownerRoot, { recursive: true });
  writeFileSync(resolve(ownerRoot, 'README.md'), '本目录为 browser binding 的隔离 Git owner，不属于产品 Source 或安装目录。\n');
  for (const args of [['init', '--quiet', ownerRoot], ['-C', ownerRoot, 'worktree', 'add', '--quiet', '--orphan', sourceRoot]]) {
    const result = runReleaseProcess('git', args, { timeout: 10000 });
    assert.equal(result.status, 0, result.error?.message ?? result.stderr);
  }
  const typescript = resolve(toolsRoot, 'typescript-5.9.3');
  mkdirSync(resolve(typescript, 'bin'), { recursive: true });
  mkdirSync(resolve(typescript, 'lib'), { recursive: true });
  writeFileSync(resolve(typescript, 'package.json'), JSON.stringify({
    name: 'typescript', version: '5.9.3', main: 'index.cjs', bin: { tsc: './bin/tsc' },
  }) + '\n');
  writeFileSync(resolve(typescript, 'index.cjs'), "module.exports = { version: '5.9.3' };\n");
  writeFileSync(resolve(typescript, 'lib/typescript.js'),
    "const unavailable = () => { throw new Error('身份夹具不执行编译'); }; module.exports = { version: '5.9.3', readConfigFile: unavailable, parseJsonConfigFileContent: unavailable, createProgram: unavailable, getPreEmitDiagnostics: unavailable };\n");
  writeFileSync(resolve(typescript, 'bin/tsc'), '隔离身份夹具，不执行编译器。\n');
  mkdirSync(browsersRoot);
  for (const name of ['playwright', 'playwright-core']) {
    mkdirSync(resolve(packageRoot, 'node_modules', name), { recursive: true });
    writeFileSync(resolve(packageRoot, 'node_modules', name, 'package.json'),
      JSON.stringify({ name, version: binding.version, ...(name === 'playwright' ? { main: 'index.cjs' } : {}) }) + '\n');
  }
  writeFileSync(resolve(packageRoot, 'package.json'), '{}\n');
  for (const engine of ['chromium', 'firefox', 'webkit']) {
    writeFileSync(resolve(browsersRoot, `${engine}.exe`), '隔离身份夹具，不启动浏览器。\n');
  }
  writeFileSync(resolve(packageRoot, 'node_modules/playwright/index.cjs'),
    "module.exports = Object.fromEntries(['chromium', 'firefox', 'webkit'].map(engine => [engine, { executablePath: () => require('node:path').join(process.env.PLAYWRIGHT_BROWSERS_PATH, engine + '.exe') }]));\n");
  const env = {
    ...installedToolEnvironment,
    OPENFSN_SOURCE_REPO_ROOT: ownerRoot, OPENFSN_MANAGED_TOOLS_ROOT: toolsRoot,
    OPENFSN_TYPESCRIPT_SOURCE: 'SOURCE_TEMP',
    OPENFSN_TYPESCRIPT_ROOT: typescript, OPENFSN_TYPESCRIPT_TSC: resolve(typescript, 'bin/tsc'),
    OPENFSN_TYPESCRIPT_TREE_SHA256: calculateTypeScriptTreeSha256(typescript), OPENFSN_TYPESCRIPT_VERSION: '5.9.3',
  };
  for (const key of PLAYWRIGHT_ENV_KEYS) delete env[key];
  env.PLAYWRIGHT_BROWSERS_PATH = browsersRoot;
  const selected = createPreferredPlaywrightEnvironment({
    sourceRepoRoot: ownerRoot, environment: env, globalRoots: [], fallbackRoot: resolve(packageRoot, 'node_modules/playwright'),
  });
  return { sourceRoot, binding: selected };
}
