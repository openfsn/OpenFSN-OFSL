import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import test from 'node:test';

import { cleanGenerated, resolveGeneratedEntries } from '../../scripts/clean/clean-generated.mjs';
import { assertOwnedPath } from '../../scripts/fs/assert-owned-path.mjs';
import {
  assertValidatedBuildReuse,
  cleanOwnedPackageArtifacts,
  isCompleteModuleSelection,
} from '../../scripts/sdk/pack.mjs';
import { resolveCiChildEnvironment } from '../../scripts/ci/ofsl-ci.mjs';
import { resolveOfslOutputLayout } from '../../scripts/lib/ofsl-output-layout.mjs';

const repoRoot = resolve(import.meta.dirname, '../..');
const activeTargets = ['c', 'cpp_sdk', 'ts', 'wasm', 'native'];
const nonWindowsPlatform = process.platform !== 'win32';

test('pack 复用拒绝只有空 materialized SDK 目录的输入', () => {
  const taskTempRoot = resolve(repoRoot, 'temp', 'candidate-pack-reuse-tests-20261012');
  mkdirSync(taskTempRoot, { recursive: true });
  const sandbox = mkdtempSync(resolve(taskTempRoot, 'empty-materialized-'));
  try {
    writeFileSync(resolve(sandbox, 'README.md'), '本夹具只验证空 materialized SDK 目录不能代替已编译 TS 输入；测试结束后删除。\n', 'utf8');
    const moduleName = 'crypto';
    const layout = resolveOfslOutputLayout({ sourceRoot: repoRoot, outputBaseRoot: sandbox });
    const { paths } = layout;
    mkdirSync(resolve(paths.libraries, 'native', moduleName), { recursive: true });
    mkdirSync(resolve(paths.generated, 'wasm', moduleName), { recursive: true });
    mkdirSync(resolve(paths.sdk, 'modules', moduleName), { recursive: true });
    writeFileSync(resolve(paths.generated, 'wasm', moduleName, `${moduleName}.wasm`), 'wasm', 'utf8');
    const input = {
      moduleNames: [moduleName],
      outputBaseRoot: layout.paths.outputBaseRoot,
      layout,
    };
    assert.throws(() => assertValidatedBuildReuse({ ...input, environment: {} }), /尚未在同一 build:all DAG 验证/);
    assert.throws(() => assertValidatedBuildReuse({
      ...input,
      environment: { OPENFSN_VALIDATED_BUILD_PROFILES: 'crypto,ofstd' },
    }), (error) => /crypto/i.test(error.message) && /TS|TypeScript|SDK|\.js|\.d\.ts|编译|输入/u.test(error.message));
    const cliEnvironment = resolveCiChildEnvironment([]);
    const cliResult = spawnSync(process.execPath, [
      'scripts/sdk/pack.mjs',
      '--module', moduleName,
      '--reuse-validated-build',
      '--output-root', sandbox,
    ], {
      cwd: repoRoot,
      encoding: 'utf8',
      env: { ...process.env, OPENFSN_OFSL_OUTPUT_LAYOUT: cliEnvironment.OPENFSN_OFSL_OUTPUT_LAYOUT },
      maxBuffer: 1048576,
      shell: false,
      timeout: 10000,
      windowsHide: true,
    });
    assert.notEqual(cliResult.status, 0, 'CLI 输出根与官方绑定不一致时必须拒绝');
    assert.match(
      `${cliResult.stdout ?? ''}\n${cliResult.stderr ?? ''}`,
      /OFSL CLI outputBaseRoot 与输出布局绑定不一致/u,
      '拒绝原因必须是输出布局绑定错配',
    );
    rmSync(resolve(paths.generated, 'wasm', moduleName, `${moduleName}.wasm`));
    assert.throws(() => assertValidatedBuildReuse({
      ...input,
      environment: { OPENFSN_VALIDATED_BUILD_PROFILES: 'crypto' },
    }), /缺少已验证产物/);
  } finally {
    rmSync(sandbox, { recursive: true, force: true });
  }
});

test('scoped clean 为 selected contract units 解析 active target owned paths', () => {
  assert.deepEqual(
    resolveGeneratedEntries({
      moduleNames: ['foundation', 'numeric'],
      targets: ['c', 'cpp_sdk', 'ts', 'wasm', 'native'],
    }),
    [
      'build/native/foundation',
      'build/native/numeric',
      'dist/cpp/foundation',
      'dist/cpp/numeric',
      'dist/cpp_sdk/foundation',
      'dist/cpp_sdk/numeric',
      'dist/ts/foundation',
      'dist/ts/numeric',
      'dist/wasm/foundation',
      'dist/wasm/numeric',
    ],
  );
});

test('cleanGenerated 将 rootDir 和 dryRun 作为控制选项', () => {
  const rootDir = resolve(repoRoot, 'temp');
  assert.deepEqual(cleanGenerated({ rootDir, moduleNames: ['crypto'], targets: [] }), []);
  assert.deepEqual(cleanGenerated({ rootDir, dryRun: true, moduleNames: ['crypto'], targets: [] }), []);
});

test('scoped clean 只删除 selected contract units，保留其它模块和共享制品', () => {
  const sandbox = mkdtempSync(resolve(repoRoot, 'temp', 'clean-generated-scope-test-'));
  try {
    const selected = ['foundation', 'numeric'];
    const logicalSelected = resolveGeneratedEntries({ moduleNames: selected, targets: activeTargets });
    const logicalSibling = resolveGeneratedEntries({ moduleNames: ['filesystem'], targets: activeTargets });
    const { paths } = resolveOfslOutputLayout({ sourceRoot: repoRoot, outputBaseRoot: sandbox });
    const selectedPaths = logicalSelected.map((entry) => resolveCleanPath(paths, entry));
    const siblingPaths = logicalSibling.map((entry) => resolveCleanPath(paths, entry));
    const preservedDeliveryPath = resolve(paths.sdk, 'modules/filesystem');
    const preservedArtifactPath = paths.packages;
    const preservedBuildPath = paths.build;
    for (const path of [...selectedPaths, ...siblingPaths, preservedArtifactPath, preservedBuildPath, preservedDeliveryPath]) {
      mkdirSync(path, { recursive: true });
      writeFileSync(resolve(path, 'marker.txt'), 'marker\n', 'utf8');
    }

    const removed = cleanGenerated({
      rootDir: sandbox,
      moduleNames: selected,
      targets: activeTargets,
    });

    assert.deepEqual(removed, selectedPaths.map((path) => relative(sandbox, path).replaceAll('\\', '/')));
    for (const path of selectedPaths) {
      assert.equal(existsSync(path), false, `${path} 应被删除`);
    }
    for (const path of [...siblingPaths, preservedArtifactPath, preservedBuildPath, preservedDeliveryPath]) {
      assert.equal(existsSync(path), true, `${path} 不得被 selected clean 删除`);
    }
  } finally {
    rmSync(sandbox, { recursive: true, force: true });
  }
});

test('默认 scoped clean 只解析 active targets 并拒绝 frozen 扩展选项', () => {
  const active = resolveGeneratedEntries({ moduleNames: ['filesystem'] });
  assert.deepEqual(active, resolveGeneratedEntries({ moduleNames: ['filesystem'], targets: activeTargets }));
  assert.equal(active.some((path) => /dist\/(?:node|php|java|python)\//.test(path)), false);
  assert.throws(
    () => resolveGeneratedEntries({ moduleNames: ['filesystem'], includeFrozen: true }),
    /未知 scoped clean option：includeFrozen/,
  );
});

test('scoped clean 拒绝路径逃逸片段', () => {
  assert.throws(
    () => resolveGeneratedEntries({ moduleNames: ['../dist'] }),
    /不安全路径片段/,
  );
  assert.throws(
    () => cleanGenerated({ rootDir: resolve(repoRoot, '..'), moduleNames: ['crypto'], dryRun: true }),
    /必须位于 temp/,
  );
});

test('owned path 在 Windows 必须拒绝跨盘 target', { skip: nonWindowsPlatform }, () => {
  assert.throws(
    () => assertOwnedPath({ baseRoot: 'D:\\owned-root', target: 'C:\\Windows', label: 'cross-drive' }),
    /owner 外路径/,
  );
});

test('scoped clean 拒绝 symlink/Junction 路径且保留目标内容', () => {
  const sandbox = mkdtempSync(resolve(repoRoot, 'temp', 'clean-generated-link-test-'));
  const linkedTarget = resolve(sandbox, 'linked-target');
  try {
    mkdirSync(resolve(linkedTarget, 'ts', 'crypto'), { recursive: true });
    writeFileSync(resolve(linkedTarget, 'ts', 'crypto', 'marker.txt'), 'keep\n', 'utf8');
    symlinkSync(linkedTarget, resolve(sandbox, 'dist'), 'junction');
    assert.throws(
      () => cleanGenerated({ rootDir: sandbox, moduleNames: ['crypto'], targets: ['ts'] }),
      (error) => error.diagnostics?.some((item) => item.code === 'CONFIG_OUTPUT_LINK_ESCAPE'),
    );
    assert.equal(existsSync(resolve(linkedTarget, 'ts', 'crypto', 'marker.txt')), true);
  } finally {
    rmSync(sandbox, { recursive: true, force: true });
  }
});

function resolveCleanPath(paths, logicalPath) {
  const [root, category, moduleName] = logicalPath.split('/');
  if (root === 'dist' && category === 'cpp') return resolve(paths.generated, 'cpp', moduleName);
  if (root === 'dist' && category === 'cpp_sdk') return resolve(paths.generated, 'cpp_sdk', moduleName);
  if (root === 'dist' && category === 'ts') return resolve(paths.generated, 'ts', moduleName);
  if (root === 'dist' && category === 'wasm') return resolve(paths.generated, 'wasm', moduleName);
  if (root === 'build' && category === 'native') return resolve(paths.libraries, 'native', moduleName);
  throw new Error(`fixture clean path 未知：${logicalPath}`);
}

test('package artifact 检查保留当前版本原件与历史制品', () => {
  const sandbox = mkdtempSync(resolve(repoRoot, 'temp', 'package-artifact-owner-test-'));
  try {
    for (const name of [
      'openfsn-ofsl-crypto-0.9.0.tgz',
      'openfsn-ofsl-crypto-1.0.0-beta.1.tgz',
      'openfsn-ofsl-crypto-node-1.0.0.tgz',
      'openfsn-ofsl-crypto-extra.tgz',
      'openfsn-ofsl-filesystem-1.0.0.tgz',
    ]) {
      writeFileSync(resolve(sandbox, name), name, 'utf8');
    }
    cleanOwnedPackageArtifacts([{ name: '@openfsn/ofsl-crypto' }], { rootDir: sandbox, releaseVersion: '1.0.0-beta.1' });
    assert.equal(existsSync(resolve(sandbox, 'openfsn-ofsl-crypto-0.9.0.tgz')), true);
    assert.equal(readFileSync(resolve(sandbox, 'openfsn-ofsl-crypto-1.0.0-beta.1.tgz'), 'utf8'), 'openfsn-ofsl-crypto-1.0.0-beta.1.tgz');
    assert.equal(existsSync(resolve(sandbox, 'openfsn-ofsl-crypto-node-1.0.0.tgz')), true);
    assert.equal(existsSync(resolve(sandbox, 'openfsn-ofsl-crypto-extra.tgz')), true);
    assert.equal(existsSync(resolve(sandbox, 'openfsn-ofsl-filesystem-1.0.0.tgz')), true);
  } finally {
    rmSync(sandbox, { recursive: true, force: true });
  }
});

test('package artifact 清理缺少明确版本时拒绝且不删除制品', () => {
  const sandbox = mkdtempSync(resolve(repoRoot, 'temp', 'package-artifact-version-test-'));
  const artifact = resolve(sandbox, 'openfsn-ofsl-network-2.7.0.tgz');
  try {
    writeFileSync(artifact, '历史字节\n', 'utf8');
    assert.throws(() => cleanOwnedPackageArtifacts([{ name: '@openfsn/ofsl-network' }], { rootDir: sandbox }), /release-version|版本/u);
    assert.equal(readFileSync(artifact, 'utf8'), '历史字节\n');
  } finally {
    rmSync(sandbox, { recursive: true, force: true });
  }
});

test('完整模块选择按集合闭合判断，不接受相同数量的错误模块', () => {
  assert.equal(isCompleteModuleSelection(['crypto', 'filesystem'], ['crypto', 'filesystem']), true);
  assert.equal(isCompleteModuleSelection(['crypto', 'unknown'], ['crypto', 'filesystem']), false);
  assert.equal(isCompleteModuleSelection(['crypto', 'crypto'], ['crypto', 'filesystem']), false);
});

test('package artifact 清理拒绝 Junction 根且保留目标文件', () => {
  const sandbox = mkdtempSync(resolve(repoRoot, 'temp', 'package-artifact-link-test-'));
  const target = resolve(sandbox, 'target');
  const link = resolve(sandbox, 'artifacts-link');
  try {
    mkdirSync(target, { recursive: true });
    writeFileSync(resolve(target, 'openfsn-ofsl-crypto-1.0.0.tgz'), 'keep', 'utf8');
    symlinkSync(target, link, 'junction');
    assert.throws(
      () => cleanOwnedPackageArtifacts([{ name: '@openfsn/ofsl-crypto' }], { rootDir: link, releaseVersion: '1.0.0' }),
      /symlink|Junction/i,
    );
    assert.equal(existsSync(resolve(target, 'openfsn-ofsl-crypto-1.0.0.tgz')), true);
  } finally {
    rmSync(sandbox, { recursive: true, force: true });
  }
});

test('单模块 build 命令使用 scoped clean，不再隐式调用全局 clean', () => {
  const packageJson = JSON.parse(readFileSync(resolve(repoRoot, 'package.json'), 'utf8'));
  assert.equal(packageJson.scripts['clean:generated'], 'node scripts/clean/clean-generated.mjs');
  assert.match(packageJson.scripts['emit:generator'], /clean-generated\.mjs --all-modules/);
  assert.doesNotMatch(packageJson.scripts['emit:generator'], /npm run clean:generated/);
  assert.match(packageJson.scripts['build:wasm'], /clean-generated\.mjs --module crypto --target wasm --output-target web(?:\s|$)/);
  assert.match(
    packageJson.scripts['build:wasm'],
    /generate-from-idl\.mjs --module crypto --output-target web && node scripts\/wasm\/build-crypto-wasm\.mjs --output-target web(?:\s|$)/,
    '显式 build:wasm 才能物化 Generator 输入；WASM 测试构建本身只能校验既有候选',
  );
  assert.match(packageJson.scripts['build:native'], /clean-generated\.mjs --module crypto --target native/);
  assert.doesNotMatch(packageJson.scripts['build:wasm'], /npm run clean:generated/);
  assert.doesNotMatch(packageJson.scripts['build:native'], /npm run clean:generated/);
});

test('owned path 真实中文路径和 Windows case 等价且拒绝 Junction', async () => {
  const fs = await import('node:fs');
  mkdirSync(resolve(repoRoot, 'temp/p42-internal-path-backend-testing-20261014'), { recursive: true });
  const sandbox = mkdtempSync(resolve(repoRoot, 'temp/p42-internal-path-backend-testing-20261014/owned-'));
  const root = resolve(sandbox, '中文Owner');
  const target = resolve(root, '内层Case', 'marker.txt');
  const outside = resolve(sandbox, '外部');
  const link = resolve(root, '链接');
  try {
    writeFileSync(resolve(sandbox, 'README.md'), 'owned path 中文与 case 真实文件夹具，结束后只清理本目录。\n');
    mkdirSync(resolve(target, '..'), { recursive: true });
    mkdirSync(outside);
    writeFileSync(target, '内部字节\n');
    writeFileSync(resolve(outside, 'marker.txt'), '外部字节\n');
    for (const candidate of process.platform === 'win32' ? [target, target.toUpperCase(), target.toLowerCase()] : [target]) {
      assert.doesNotThrow(() => assertOwnedPath({ baseRoot: root, target: candidate, label: '真实中文case' }));
    }
    symlinkSync(outside, link, process.platform === 'win32' ? 'junction' : 'dir');
    assert.throws(() => assertOwnedPath({ baseRoot: root, target: resolve(link, 'marker.txt'), label: '真实链接' }), /symlink|Junction/u);
    assert.equal(readFileSync(resolve(outside, 'marker.txt'), 'utf8'), '外部字节\n');
  } finally {
    if (existsSync(link)) fs.unlinkSync(link);
    rmSync(sandbox, { recursive: true, force: true });
  }
});

test('owned path 目录 lstat 后被真实 Junction 替换仍拒绝越界', async () => {
  const { default: fs } = await import('node:fs');
  const { syncBuiltinESMExports } = await import('node:module');
  mkdirSync(resolve(repoRoot, 'temp/p42-internal-path-backend-testing-20261014'), { recursive: true });
  const sandbox = mkdtempSync(resolve(repoRoot, 'temp/p42-internal-path-backend-testing-20261014/owned-swap-'));
  const root = resolve(sandbox, 'owner');
  const inspected = resolve(root, 'moving');
  const backup = resolve(root, 'original');
  const outside = resolve(sandbox, 'outside');
  const original = fs.lstatSync;
  let replaced = false;
  try {
    writeFileSync(resolve(sandbox, 'README.md'), 'owned path 实际目录交换夹具，结束后只清理本目录。\n');
    mkdirSync(inspected, { recursive: true });
    mkdirSync(outside);
    writeFileSync(resolve(inspected, 'marker.txt'), '内部字节\n');
    writeFileSync(resolve(outside, 'marker.txt'), '外部字节\n');
    assert.doesNotThrow(() => assertOwnedPath({ baseRoot: root, target: resolve(inspected, 'marker.txt'), label: '交换前路径' }));
    fs.lstatSync = function observeLstat(filename, ...args) {
      const metadata = original.call(this, filename, ...args);
      if (!replaced && resolve(String(filename)) === inspected) {
        replaced = true;
        fs.renameSync(inspected, backup);
        symlinkSync(outside, inspected, process.platform === 'win32' ? 'junction' : 'dir');
      }
      return metadata;
    };
    syncBuiltinESMExports();
    assert.throws(() => assertOwnedPath({ baseRoot: root, target: resolve(inspected, 'marker.txt'), label: '实时路径交换' }), /owner realpath 外路径/u);
    assert.equal(replaced, true, '必须实际交换目录');
    assert.equal(readFileSync(resolve(outside, 'marker.txt'), 'utf8'), '外部字节\n');
  } finally {
    fs.lstatSync = original;
    syncBuiltinESMExports();
    if (replaced) fs.unlinkSync(inspected);
    rmSync(sandbox, { recursive: true, force: true });
  }
});
