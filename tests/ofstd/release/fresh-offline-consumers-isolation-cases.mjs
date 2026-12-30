import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { lstatSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';

import { repoRoot } from '../../../scripts/release/lib/release-utils.mjs';
import { mkRepoTempDir } from '../../framework/temp-root.mjs';
import {
  assertPnpmNodeModulesIsolated,
  resolvePnpmPackageManager,
} from '../../framework/pnpmOfficial.mjs';
import { buildIsolatedEnvironment, buildPnpmInstallInvocation, copyPackageArtifacts, validateOfflineTgzDependencies } from './fresh-offline-consumers-io.mjs';
import { inspectInstalledPackages } from './fresh-offline-consumers-inspection.mjs';
import { runPnpmInstall } from './check-fresh-offline-consumers.mjs';

test('fresh consumer 通过固定 pnpm 离线安装，必须绑定本次 sandbox target', () => {
  const fixtureRoot = createTaskTempRoot('pnpm-invocation-');
  const consumerRoot = resolve(fixtureRoot, 'web-isolated');
  const { env } = createConsumerFixture(consumerRoot);
  try {
    const invocation = buildPnpmInstallInvocation({ env, consumerRoot, startDirectory: repoRoot });
    assert.equal(invocation.command, process.execPath);
    assert.equal(invocation.cwd, consumerRoot);
    assert.deepEqual(invocation.args.slice(1), [
      '--dir', consumerRoot, 'install', '--offline', '--ignore-workspace', '--ignore-scripts', '--no-optional', '--no-lockfile',
      '--store-dir', resolve(consumerRoot, '.pnpm-store'),
    ]);
    assert.equal(invocation.env.COREPACK_ENABLE_NETWORK, '0');
    assert.equal(invocation.env.COREPACK_ENABLE_AUTO_PIN, '0');
    assert.equal(invocation.env.npm_config_link_workspace_packages, 'false');
    assert.equal(invocation.env.npm_config_prefer_workspace_packages, 'false');
    assert.equal(invocation.expectedVersion, resolvePnpmPackageManager(repoRoot)?.slice('pnpm@'.length) ?? null);
    assert.throws(() => buildPnpmInstallInvocation({ env, consumerRoot: repoRoot, startDirectory: repoRoot }), /必须位于 OFSL temp/u);
  } finally {
    rmSync(fixtureRoot, { recursive: true, force: true });
  }
});

test('没有父 workspace 时不注入父 pin，并由隔离 consumer 直接选择可用 pnpm', () => {
  const fixtureRoot = createTaskTempRoot('pnpm-no-parent-workspace-');
  const consumerRoot = resolve(fixtureRoot, 'consumer');
  const { manifest } = createConsumerFixture(consumerRoot, { includePackageManager: false });
  try {
    assert.equal(Object.hasOwn(manifest, 'packageManager'), false);
    const invocation = buildPnpmInstallInvocation({ consumerRoot, startDirectory: tmpdir(), env: process.env });
    assert.equal(invocation.packageManager, null);
    assert.equal(invocation.expectedVersion, null);
    assert.equal(invocation.env.COREPACK_ENABLE_PROJECT_SPEC, '0');
  } finally {
    rmSync(fixtureRoot, { recursive: true, force: true });
  }
});

test('旧事故 file:../../..、自引用 node_modules、目录包和越界依赖全部拒绝', () => {
  const fixtureRoot = createTaskTempRoot('pnpm-path-negative-');
  const consumerRoot = resolve(fixtureRoot, 'web-consumer');
  const { artifactsRoot, manifest } = createConsumerFixture(consumerRoot);
  try {
    assert.doesNotThrow(() => validateOfflineTgzDependencies(consumerRoot));
    for (const dependency of [
      'file:../../..',
      'file:./artifacts/ofstd-directory',
      'file:./node_modules/@openfsn/ofstd.tgz',
      'file:./artifacts/../../outside.tgz',
    ]) {
      const invalid = { ...manifest, dependencies: { '@openfsn/ofstd': dependency } };
      writeFileSync(resolve(consumerRoot, 'package.json'), `${JSON.stringify(invalid)}\n`, 'utf8');
      assert.throws(() => validateOfflineTgzDependencies(consumerRoot), /只允许 artifacts 内的相对 tgz/u, dependency);
    }
    const selfReference = { ...manifest, dependencies: { [manifest.name]: 'file:./artifacts/ofstd.tgz' } };
    writeFileSync(resolve(consumerRoot, 'package.json'), `${JSON.stringify(selfReference)}\n`, 'utf8');
    assert.throws(() => validateOfflineTgzDependencies(consumerRoot), /不得依赖自身 package/u);
    assert.equal(readFileSync(resolve(artifactsRoot, 'ofstd.tgz'), 'utf8'), 'local tgz fixture\n');
  } finally {
    rmSync(fixtureRoot, { recursive: true, force: true });
  }
});

test('fresh pnpm install 接受空离线 cache/userconfig，安装前已有 node_modules 必须拒绝', () => {
  const fixtureRoot = createTaskTempRoot('pnpm-offline-install-');
  const runRoot = resolve(fixtureRoot, 'run');
  const consumerRoot = resolve(fixtureRoot, 'consumer');
  mkdirSync(runRoot);
  const { env } = createConsumerFixture(consumerRoot);
  try {
    const isolatedEnv = buildIsolatedEnvironment(process.env, runRoot, 'pnpm-cache');
    let invocation;
    const version = resolvePnpmPackageManager(repoRoot)?.slice('pnpm@'.length) ?? '1.0.0';
    const spawn = (command, args, options) => {
      invocation = { command, args, options };
      if (args.at(-1) === '--version') return { status: 0, stdout: `${version}\n`, stderr: '' };
      mkdirSync(resolve(consumerRoot, '.pnpm-store'));
      mkdirSync(resolve(consumerRoot, 'node_modules'));
      return { status: 0, stdout: '', stderr: '' };
    };
    runPnpmInstall(consumerRoot, spawn, isolatedEnv, { startDirectory: repoRoot });
    assert.equal(invocation.options.shell, false);
    assert.equal(invocation.options.cwd, consumerRoot);
    assert.equal(invocation.options.env.COREPACK_ENABLE_NETWORK, '0');
    assert.ok(invocation.args.includes('--ignore-workspace'));
    assert.ok(invocation.args.includes('--offline'));
    assert.ok(invocation.args.includes('--ignore-scripts'));
    assert.equal(readFileSync(isolatedEnv.npm_config_userconfig, 'utf8'), '');
    assert.equal(readdirSyncSafe(isolatedEnv.npm_config_cache).length, 0);
  } finally {
    rmSync(fixtureRoot, { recursive: true, force: true });
  }
});

test('fresh pnpm runner 拒绝安装前 node_modules Junction', () => {
  const fixtureRoot = createTaskTempRoot('pnpm-node-modules-escape-');
  const runRoot = resolve(fixtureRoot, 'run');
  const consumerRoot = resolve(fixtureRoot, 'consumer');
  const outsideNodeModules = resolve(fixtureRoot, 'outside-node-modules');
  mkdirSync(runRoot);
  mkdirSync(outsideNodeModules);
  createConsumerFixture(consumerRoot);
  const env = buildIsolatedEnvironment(process.env, runRoot, 'pnpm-cache');
  const nodeModules = resolve(consumerRoot, 'node_modules');
  try {
    symlinkSync(outsideNodeModules, nodeModules, process.platform === 'win32' ? 'junction' : 'dir');
    assert.throws(() => runPnpmInstall(consumerRoot, () => { throw new Error('install must not run'); }, env, { startDirectory: repoRoot }), /install 前不存在/u);
  } finally {
    if (lstatSync(nodeModules, { throwIfNoEntry: false })?.isSymbolicLink()) unlinkSync(nodeModules);
    rmSync(fixtureRoot, { recursive: true, force: true });
  }
});

test('pnpm node_modules links must stay inside and cannot point to themselves or ancestors', () => {
  const fixtureRoot = createTaskTempRoot('pnpm-link-closure-');
  const consumerRoot = resolve(fixtureRoot, 'consumer');
  const nodeModules = resolve(consumerRoot, 'node_modules');
  const packageRoot = resolve(nodeModules, '.pnpm', 'ofstd@2.12.0', 'node_modules', '@openfsn', 'ofstd');
  const aliasRoot = resolve(nodeModules, '@openfsn');
  const outsidePackage = resolve(fixtureRoot, 'outside-package');
  mkdirSync(packageRoot, { recursive: true });
  mkdirSync(aliasRoot, { recursive: true });
  mkdirSync(outsidePackage);
  try {
    symlinkSync(packageRoot, resolve(aliasRoot, 'ofstd'), process.platform === 'win32' ? 'junction' : 'dir');
    assert.equal(assertPnpmNodeModulesIsolated(consumerRoot), 1);
    unlinkSync(resolve(aliasRoot, 'ofstd'));
    symlinkSync(outsidePackage, resolve(aliasRoot, 'external'), process.platform === 'win32' ? 'junction' : 'dir');
    assert.throws(() => assertPnpmNodeModulesIsolated(consumerRoot), /解析越界/u);
    unlinkSync(resolve(aliasRoot, 'external'));
    symlinkSync(nodeModules, resolve(aliasRoot, 'loop'), process.platform === 'win32' ? 'junction' : 'dir');
    assert.throws(() => assertPnpmNodeModulesIsolated(consumerRoot), /自身或祖先/u);
  } finally {
    rmSync(fixtureRoot, { recursive: true, force: true });
  }
});

test('fresh installed package identity rejects wrong name even when version matches', () => {
  const fixtureRoot = createTaskTempRoot('pnpm-installed-package-identity');
  const packageRoot = resolve(fixtureRoot, 'node_modules', '@openfsn', 'ofstd');
  mkdirSync(packageRoot, { recursive: true });
  writeFileSync(resolve(packageRoot, 'package.json'), `${JSON.stringify({
    name: '@openfsn/wrong-package', version: '1.0.0', type: 'module',
  })}\n`, 'utf8');
  try {
    assert.throws(() => inspectInstalledPackages({
      sandboxRoot: fixtureRoot,
      packageSpecs: [{ name: '@openfsn/ofstd', version: '1.0.0', module: 'foundation', target: 'ts' }],
      version: '1.0.0',
      rootDir: repoRoot,
    }), /name 未绑定受验 spec/u);
  } finally {
    rmSync(fixtureRoot, { recursive: true, force: true });
  }
});

test('fresh consumer 仅复制 sandbox 内的精确 package artifact 闭包', () => {
  const fixtureRoot = createTaskTempRoot('pnpm-artifact-closure-');
  const artifactRoot = resolve(fixtureRoot, 'artifact-source');
  const artifactStage = resolve(fixtureRoot, 'sandbox', 'artifacts');
  mkdirSync(artifactRoot);
  mkdirSync(artifactStage, { recursive: true });
  const artifactPath = '@openfsn/ofsl-runtime/ofsl-runtime-2.0.0.tgz';
  const source = resolve(artifactRoot, artifactPath);
  const payload = Buffer.from('fixture local product artifact\n', 'utf8');
  mkdirSync(resolve(source, '..'), { recursive: true });
  writeFileSync(source, payload);
  const artifact = { path: artifactPath, sizeBytes: payload.byteLength,
    sha256: createHash('sha256').update(payload).digest('hex') };
  try {
    copyPackageArtifacts([{ name: '@openfsn/ofsl-runtime', artifact }], artifactRoot, artifactStage);
    assert.deepEqual(readFileSync(resolve(artifactStage, artifactPath)), payload);
    assert.throws(() => copyPackageArtifacts([{ name: '@openfsn/ofsl-runtime', artifact: {
      ...artifact, path: '../escape.tgz' } }], artifactRoot, artifactStage), /sandbox 内的相对路径/u);
  } finally {
    rmSync(fixtureRoot, { recursive: true, force: true });
  }
});

test('pnpm offline helper 拒绝预存 node_modules 或本地 store', () => {
  const fixtureRoot = createTaskTempRoot('pnpm-preexisting-targets');
  const consumerRoot = resolve(fixtureRoot, 'consumer');
  createConsumerFixture(consumerRoot);
  try {
    for (const entry of ['node_modules', '.pnpm-store']) {
      const target = resolve(consumerRoot, entry);
      mkdirSync(target);
      assert.throws(() => buildPnpmInstallInvocation({ consumerRoot, startDirectory: repoRoot }), /必须在本次 install 前不存在/u, entry);
      rmSync(target, { recursive: true, force: true });
    }
  } finally {
    rmSync(fixtureRoot, { recursive: true, force: true });
  }
});

function createTaskTempRoot(prefix) {
  return mkRepoTempDir(repoRoot, ['tests', 'ofstd', 'fresh-offline-consumers'], prefix.replace(/-+$/u, ''));
}

function createConsumerFixture(consumerRoot, { includePackageManager = true } = {}) {
  const artifactsRoot = resolve(consumerRoot, 'artifacts');
  mkdirSync(artifactsRoot, { recursive: true });
  writeFileSync(resolve(artifactsRoot, 'ofstd.tgz'), 'local tgz fixture\n', 'utf8');
  const packageManager = resolvePnpmPackageManager(repoRoot);
  const manifest = {
    name: 'ofsl-fresh-offline-test-consumer',
    private: true,
    type: 'module',
    ...(includePackageManager && packageManager ? { packageManager } : {}),
    dependencies: { '@openfsn/ofstd': 'file:./artifacts/ofstd.tgz' },
  };
  writeFileSync(resolve(consumerRoot, 'package.json'), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  return { artifactsRoot, manifest, env: process.env };
}

function readdirSyncSafe(path) {
  return readdirSync(path);
}
