import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { repoRoot } from '../../../scripts/release/lib/release-utils.mjs';
import { findOfslPackage, loadOfslPackagePlan, ofslNpmDependencies } from '../../../scripts/lib/ofsl-package-plan-loader.mjs';
import { OFSL_BUILD_TOOL_ENV_KEYS } from '../../../scripts/build/ofslBuildToolEnvironment.mjs';
import { resolvePnpmPackageManager } from '../../framework/pnpmOfficial.mjs';
import { mkRepoTempDir } from '../../framework/temp-root.mjs';
import './fresh-offline-consumers-isolation-cases.mjs';
import {
  createConfiguredFixtureRoot,
  readEnvironmentValue,
  withFixtureOutputLayout,
  withTemporaryEnvironment,
} from './fresh-offline-consumers-fixture.mjs';

const checkerPath = new URL('./check-fresh-offline-consumers.mjs', import.meta.url);
const receiptPath = new URL('./fresh-offline-consumers-receipt.mjs', import.meta.url);
const inspectionPath = new URL('./fresh-offline-consumers-inspection.mjs', import.meta.url);
const builderToolchainKeys = OFSL_BUILD_TOOL_ENV_KEYS;
const builderToolchainValues = Object.fromEntries(builderToolchainKeys.map((key) => [key, `fixture-${key}`]));
function createTaskTempFixture(prefix) {
  return mkRepoTempDir(repoRoot, ['tests', 'ofstd', 'fresh-offline-consumers'], prefix.replace(/-+$/u, ''));
}

test('普通 release fresh 传递同一 layout 与包根，且不冒充旧 candidate', async () => {
  const checker = await import(checkerPath);
  const outputRoot = resolve(repoRoot, 'temp/current-v2-baseline-1103/fresh-layout');
  const deliveryRoot = resolve(outputRoot, 'delivery');
  const artifactRoot = resolve(outputRoot, 'packages');
  const parsed = checker.parseArgs(['--version', '2.8.2', '--module', 'ofstd', '--delivery-root', deliveryRoot,
    '--mode', 'release', '--output-root', outputRoot, '--candidate-id', 'fresh-id']);
  assert.deepEqual(parsed.formalBinding, { outputRoot, candidateId: 'fresh-id' });
  assert.equal(parsed.candidateBinding, undefined);
  const commands = checker.buildFreshOfflineCommands('2.8.2', deliveryRoot, { artifactRoot, formalBinding: parsed.formalBinding });
  assert.equal(commands[0].id, 'sdk-package-formal-readback');
  assert.ok(commands[0].args.includes('--mode'));
  assert.ok(!commands[0].args.includes('--reuse-candidate-artifacts'));
  for (const command of commands.slice(1)) assert.ok(command.args.includes('--artifact-root'));
  const receipt = await import(receiptPath);
  assert.equal(typeof receipt.buildFreshOfflineFormalBinding, 'function');
});

test('fresh/offline checker 复用既有 pack/materialize/consumer smoke，且正式 lane 不允许 bypass', () => {
  assert.doesNotThrow(() => readFileSync(checkerPath, 'utf8'));
  const source = readFileSync(checkerPath, 'utf8');
  const receiptSource = readFileSync(receiptPath, 'utf8');
  const inspectionSource = readFileSync(inspectionPath, 'utf8');
  const ioSource = readFileSync(new URL('./fresh-offline-consumers-io.mjs', import.meta.url), 'utf8');
  const pnpmSource = readFileSync(new URL('../../framework/pnpmOfficial.mjs', import.meta.url), 'utf8');
  assert.match(receiptSource, /check-sdk-packages\.mjs/);
  assert.match(source, /fresh-offline-consumers-inspection\.mjs/);
  assert.match(inspectionSource, /materialize-delivery\.mjs/);
  assert.match(receiptSource, /check-independent-install\.mjs/);
  assert.match(receiptSource, /check-fresh-offline\.mjs/);
  assert.match(ioSource, /runPnpmOfflineInstall/);
  assert.match(ioSource, /npm_config_cache/);
  assert.match(ioSource, /NODE_PATH: ''/);
  assert.match(pnpmSource, /'install', '--offline', '--ignore-workspace', '--ignore-scripts'/);
  assert.match(pnpmSource, /COREPACK_ENABLE_NETWORK: '0'/);
  assert.doesNotMatch(source, /npm install|runNpmInstall/u);
  assert.match(source, /runNativeSurfaceSmoke/);
  assert.match(source, /stripBuilderToolchainEnvironment/);
  assert.match(source, /cmake/);
  assert.match(source, /process\.env\.OFSL_KEEP/);
  assert.doesNotMatch(source, /--(?:skip|quick|fast|include-frozen)(?:[ =]|['"])/i);
  assert.doesNotMatch(source, /release(?:Runner|Orchestrator|Registry|Manifest)\s*[=(]/i);
});

test('fresh/offline 子链必须对每个 SDK reader 传递同一个 delivery root', async () => {
  const checker = await import('./check-fresh-offline-consumers.mjs');
  assert.throws(() => checker.buildFreshOfflineCommands('1.0.0'), /必须显式指定 --delivery-root/);
  const deliveryRoot = resolve(repoRoot, 'temp', 'delivery-candidates', '1.0.0', 'ofstd');
  const commands = checker.buildFreshOfflineCommands('1.0.0', deliveryRoot);
  for (const command of commands.filter(({ id }) => ['sdk-package-materialization', 'existing-consumer-manifest'].includes(id))) {
    assert.deepEqual(command.args.slice(-2), ['--delivery-root', deliveryRoot]);
  }
});

test('candidate fresh/offline 只读复用同一 candidate artifactRoot 与 deliveryRoot', async () => {
  const checker = await import('./check-fresh-offline-consumers.mjs');
  const packageChecker = await import('./check-sdk-packages.mjs');
  const outputRoot = resolve(repoRoot, 'temp', 'candidate-fixture');
  const artifactRoot = resolve(outputRoot, 'dist', '_artifacts');
  const deliveryRoot = resolve(outputRoot, 'dist', 'sdk', 'modules', 'ofstd');
  const binding = {
    candidateId: 'ofsl-v2-fixture',
    sourceCommit: 'a'.repeat(40),
    outputRoot,
    artifactRoot,
    deliveryRoot,
  };
  const commands = checker.buildFreshOfflineCommands('2.0.0', deliveryRoot, { artifactRoot, candidateBinding: binding });
  const packageCommand = commands.find(({ id }) => id === 'sdk-package-candidate-readback');
  const installCommand = commands.find(({ id }) => id === 'existing-independent-install');
  const consumerCommand = commands.find(({ id }) => id === 'existing-consumer-manifest');
  assert.ok(packageCommand.args.includes('--reuse-candidate-artifacts'));
  assert.ok(packageCommand.args.includes('--candidate-id'));
  assert.ok(packageCommand.args.includes(binding.candidateId));
  assert.ok(packageCommand.args.includes('--expected-commit'));
  assert.ok(packageCommand.args.includes(binding.sourceCommit));
  assert.ok(packageCommand.args.includes(artifactRoot));
  assert.ok(packageCommand.args.includes(outputRoot));
  assert.ok(installCommand.args.includes(artifactRoot));
  assert.deepEqual(consumerCommand.args.slice(-2), ['--delivery-root', deliveryRoot]);
  assert.ok(consumerCommand.args.includes(artifactRoot));

  const packageArgs = packageCommand.args;
  const parsed = packageChecker.parseArgs(packageArgs);
  assert.equal(parsed.reuseCandidateArtifacts, true);
  assert.deepEqual(packageChecker.buildPackageGateCommands('2.0.0', deliveryRoot, {
    artifactRoot,
    reuseCandidateArtifacts: true,
  }).map(({ path }) => path), ['scripts/quality/check-version-sync.mjs']);
});

test('fresh checker 必须复用并导出唯一空目录 helper', async () => {
  const checker = await import('./check-fresh-offline-consumers.mjs');
  assert.equal(typeof checker.createEmptyDirectory, 'function');
});

test('producer 保留 builder keys，consumer 清除所有工具链身份并保留 PATH/CMake', async () => {
  const io = await import('./fresh-offline-consumers-io.mjs');
  assert.equal(typeof io.stripBuilderToolchainEnvironment, 'function');
  const fixtureRoot = createTaskTempFixture('fresh-consumer-builder-env-');
  const runRoot = resolve(fixtureRoot, 'run');
  const sandboxRoot = resolve(fixtureRoot, 'sandbox');
  const pathValue = readEnvironmentValue(process.env, 'PATH') ?? '';
  const cmakeValue = 'C:/fixture/preserved-cmake';
  const caseVariants = Object.fromEntries(builderToolchainKeys.map((key) => [key.toLowerCase(), `lower-${key}`]));
  writeFileSync(resolve(fixtureRoot, 'README.md'), '本目录由 OFSL fresh consumer 环境测试创建，测试结束后清理。\n', 'utf8');
  mkdirSync(runRoot);
  mkdirSync(sandboxRoot);
  try {
    const baseEnv = {
      ...process.env,
      ...builderToolchainValues,
      ...caseVariants,
      CMAKE_PREFIX_PATH: cmakeValue,
      CMAKE_GENERATOR: 'Ninja fixture',
    };
    for (const key of Object.keys(baseEnv)) if (key.toLowerCase() === 'path') delete baseEnv[key];
    baseEnv.Path = pathValue;
    const producerEnv = io.buildIsolatedEnvironment(baseEnv, runRoot, 'pnpm-cache');
    for (const [key, value] of Object.entries(builderToolchainValues)) assert.equal(producerEnv[key], value);
    for (const [key, value] of Object.entries(caseVariants)) assert.equal(producerEnv[key], value);

    const consumerEnv = io.stripBuilderToolchainEnvironment(producerEnv);
    for (const key of [...builderToolchainKeys, ...Object.keys(caseVariants)]) assert.equal(consumerEnv[key], undefined, key);
    assert.equal(readEnvironmentValue(consumerEnv, 'PATH'), pathValue);
    assert.equal(Object.hasOwn(consumerEnv, 'Path'), true);
    assert.equal(Object.hasOwn(consumerEnv, 'PATH'), false);
    assert.equal(consumerEnv.CMAKE_PREFIX_PATH, cmakeValue);
    assert.equal(consumerEnv.CMAKE_GENERATOR, 'Ninja fixture');
    for (const key of [...builderToolchainKeys, ...Object.keys(caseVariants)]) assert.equal(producerEnv[key], baseEnv[key], key);
    const builderKeysLower = new Set([...builderToolchainKeys, ...Object.keys(caseVariants)].map((key) => key.toLowerCase()));
    for (const [key, value] of Object.entries(producerEnv)) {
      if (!builderKeysLower.has(key.toLowerCase())) assert.equal(consumerEnv[key], value, key);
    }

    const calls = [];
    const spawn = (command, args, options) => {
      calls.push({ command, args, options: { ...options, env: { ...options.env } } });
      if (args.at(-1) === '--version') {
        const version = resolvePnpmPackageManager(repoRoot).slice('pnpm@'.length);
        return { status: 0, stdout: `${version}\n`, stderr: '' };
      }
      if (args.includes('install')) {
        mkdirSync(resolve(options.cwd, '.pnpm-store'));
        mkdirSync(resolve(options.cwd, 'node_modules'));
      }
      return { status: 0, stdout: '', stderr: '' };
    };
    const artifactRoot = resolve(sandboxRoot, 'artifacts');
    mkdirSync(artifactRoot);
    writeFileSync(resolve(artifactRoot, 'runtime.tgz'), 'fixture package archive\n', 'utf8');
    const packageManager = resolvePnpmPackageManager(repoRoot);
    writeFileSync(resolve(sandboxRoot, 'package.json'), `${JSON.stringify({
      name: 'fresh-offline-fixture-consumer',
      private: true,
      ...(packageManager ? { packageManager } : {}),
      dependencies: { '@openfsn/fixture': 'file:./artifacts/runtime.tgz' },
    }, null, 2)}\n`, 'utf8');
    io.runPnpmInstall(sandboxRoot, spawn, consumerEnv, { startDirectory: repoRoot });
    io.runNodeCommand('consumer-smoke.mjs', [], sandboxRoot, spawn, consumerEnv);
    assert.equal(calls.length, 3);
    assert.equal(calls[0].options.shell, false);
    assert.equal(calls[0].options.cwd, sandboxRoot);
    assert.equal(calls[0].args.at(-1), '--version');
    assert.ok(calls[1].args.includes('--offline'));
    assert.ok(calls[1].args.includes('--ignore-workspace'));
    assert.equal(calls[1].options.cwd, sandboxRoot);
    for (const { options } of calls) {
      for (const key of [...builderToolchainKeys, ...Object.keys(caseVariants)]) assert.equal(options.env[key], undefined, key);
      assert.equal(readEnvironmentValue(options.env, 'PATH'), pathValue);
      assert.equal(options.env.CMAKE_PREFIX_PATH, cmakeValue);
      assert.equal(options.env.CMAKE_GENERATOR, 'Ninja fixture');
    }
  } finally {
    rmSync(fixtureRoot, { recursive: true, force: true });
  }
});

test('fresh checker 保留 producer builder keys，后续 JS consumer 清除且保留 PATH/CMake', async () => {
  const checker = await import('./check-fresh-offline-consumers.mjs');
  const fixtureRoot = createTaskTempFixture('fresh-consumer-js-env-');
  const runRoot = resolve(fixtureRoot, 'run');
  const pathValue = readEnvironmentValue(process.env, 'PATH') ?? '';
  const cmakeValue = 'C:/fixture/preserved-cmake';
  writeFileSync(resolve(fixtureRoot, 'README.md'), '本目录由 OFSL fresh checker JS 环境测试创建，测试结束后清理。\n', 'utf8');
  mkdirSync(runRoot);
  const captured = [];
  try {
    const result = withFixtureOutputLayout(repoRoot, () => withTemporaryEnvironment({
      ...builderToolchainValues,
      CMAKE_PREFIX_PATH: cmakeValue,
    }, () => checker.runFreshOfflineAcceptance({
      root: repoRoot,
      deliveryRoot: resolve(repoRoot, 'temp', 'not-materialized-delivery'),
      readGit: () => ({ commit: 'a'.repeat(40), status: '' }),
      makeRunRoot: () => runRoot,
      spawn: (command, args, options) => {
        captured.push({ command, args, options: { ...options, env: { ...options.env } } });
        return {
          status: captured.length === 1 ? 0 : 1,
          stdout: '',
          stderr: captured.length === 1 ? '' : 'intentional test stop',
        };
      },
    })));
    assert.equal(result.status, 'NO-GO');
    assert.equal(captured.length, 2);
    for (const key of builderToolchainKeys) {
      assert.equal(captured[0].options.env[key], builderToolchainValues[key], `producer ${key}`);
      assert.equal(captured[1].options.env[key], undefined, `consumer ${key}`);
    }
    for (const { options } of captured) {
      assert.equal(readEnvironmentValue(options.env, 'PATH'), pathValue);
      assert.equal(options.env.CMAKE_PREFIX_PATH, cmakeValue);
    }
  } finally {
    rmSync(fixtureRoot, { recursive: true, force: true });
  }
});

test('dirty checkout 只能输出 NO-GO，不能写 fresh/offline receipt', async () => {
  const checker = await import('./check-fresh-offline-consumers.mjs');
  assert.equal(typeof checker.runFreshOfflineAcceptance, 'function');
  const fixtureRoot = createConfiguredFixtureRoot('fresh-consumer-dirty-');
  try {
    const result = withFixtureOutputLayout(fixtureRoot, () => checker.runFreshOfflineAcceptance({
      root: fixtureRoot,
      deliveryRoot: resolve(fixtureRoot, 'temp', 'delivery-candidate'),
      spawn: () => ({ status: 0, stdout: 'fixture', stderr: '' }),
      writeReceipt: () => { throw new Error('dirty checker 不得尝试写 receipt'); },
      readGit: () => ({ commit: 'a'.repeat(40), status: ' M dirty-file' }),
    }));
    assert.equal(result.status, 'NO-GO');
    assert.ok(result.failures.some((failure) => failure.includes('clean') || failure.includes('dirty')));
  } finally {
    rmSync(fixtureRoot, { recursive: true, force: true });
  }
});

test('stale sandbox、空 cache/userconfig 与真实 C/C++ 双编译入口必须 fail-closed/隔离', async () => {
  const checker = await import('./check-fresh-offline-consumers.mjs');
  const fixtureRoot = createConfiguredFixtureRoot('fresh-consumer-integration-');
  const staleRoot = resolve(fixtureRoot, 'temp', 'stale-run');
  mkdirSync(staleRoot, { recursive: true });
  try {
    const result = withFixtureOutputLayout(fixtureRoot, () => checker.runFreshOfflineAcceptance({
      root: fixtureRoot,
      deliveryRoot: resolve(fixtureRoot, 'temp', 'delivery-candidate'),
      makeRunRoot: () => { writeFileSync(resolve(staleRoot, 'stale-marker'), 'stale', 'utf8'); return staleRoot; },
      readGit: () => ({ commit: 'b'.repeat(40), status: '' }),
      spawn: () => ({ status: 0, stdout: '', stderr: '' }),
    }));
    assert.equal(result.status, 'NO-GO');
    assert.match(result.failures[0], /runRoot/);
    assert.equal(readdirSync(staleRoot).includes('stale-marker'), true);
    const runRoot = checker.createFreshRunRoot(fixtureRoot, '1.0.0', 'c'.repeat(40));
    const env = checker.buildIsolatedEnvironment({ NPM_CONFIG_CACHE: 'bad', NPM_CONFIG_USERCONFIG: 'bad', NODE_PATH: 'bad' }, runRoot, 'cache');
    assert.equal(readdirSync(env.npm_config_cache).length, 0);
    assert.equal(readFileSync(env.npm_config_userconfig, 'utf8'), '');
    assert.equal(Object.keys(env).some((key) => /^NPM_CONFIG_(CACHE|USERCONFIG|OFFLINE|GLOBAL)$/i.test(key) && key !== key.toLowerCase()), false);
    const nativeCmake = checker.buildNativeConsumerCMake({
      unitPlans: checker.buildNativeConsumerUnitPlans({
        deliveryRoot: 'D:/fixture/delivery',
        units: ['foundation'],
        platform: 'windows-x64',
        native: checker.nativePlatformSpec('windows-x64'),
      }),
    });
    assert.match(nativeCmake, /LANGUAGES C CXX/);
    assert.match(nativeCmake, /add_compile_options\(\/utf-8\)/);
    assert.match(nativeCmake, /ofsl_c_consumer_/);
    assert.match(nativeCmake, /ofsl_cpp_consumer_/);
  } finally {
    rmSync(fixtureRoot, { recursive: true, force: true });
  }
});

test('native smoke 注入 runner 必须实际走 CMake C/C++ configure、build 与双可执行入口', async () => {
  const checker = await import('./check-fresh-offline-consumers.mjs');
  const fixtureRoot = createTaskTempFixture('fresh-consumer-native-runner-');
  writeFileSync(resolve(fixtureRoot, 'README.md'), '本目录由 OFSL native consumer 环境测试创建，测试结束后清理。\n', 'utf8');
  const platform = checker.resolveNativeConsumerPlatform();
  if (!platform) {
    rmSync(fixtureRoot, { recursive: true, force: true });
    return;
  }
  const library = platform === 'windows-x64' ? 'ofsl_foundation.lib' : platform.startsWith('macos-') ? 'libofsl_foundation.dylib' : 'libofsl_foundation.so';
  const dynamic = platform === 'windows-x64' ? 'ofsl_foundation.dll' : platform.startsWith('macos-') ? 'libofsl_foundation.dylib' : 'libofsl_foundation.so';
  const deliveryRoot = resolve(fixtureRoot, 'delivery');
  const sandboxRoot = resolve(fixtureRoot, 'sandbox');
  const libRoot = resolve(deliveryRoot, 'modules', 'foundation', 'cpp', 'lib', platform);
  const binRoot = resolve(deliveryRoot, 'modules', 'foundation', 'cpp', 'bin', platform);
  mkdirSync(libRoot, { recursive: true });
  mkdirSync(binRoot, { recursive: true });
  writeFileSync(resolve(platform === 'windows-x64' ? libRoot : binRoot, library), '', 'utf8');
  writeFileSync(resolve(binRoot, dynamic), '', 'utf8');
  const calls = [];
  let toolchainCalls = 0;
  try {
    const pathValue = readEnvironmentValue(process.env, 'PATH') ?? '';
    const cmakeValue = 'C:/fixture/preserved-cmake';
    const toolchainPath = 'ofsl-fixture-toolchain-path';
    const result = withTemporaryEnvironment({
      ...builderToolchainValues,
      CMAKE_PREFIX_PATH: cmakeValue,
      CMAKE_GENERATOR: 'Ninja fixture',
    }, () => {
      const nativeEnv = { ...process.env };
      for (const key of Object.keys(nativeEnv)) if (key.toLowerCase() === 'path') delete nativeEnv[key];
      nativeEnv.Path = pathValue;
      assert.equal(Object.hasOwn(nativeEnv, 'PATH'), false);
      return checker.runNativeSurfaceSmoke({
        deliveryRoot,
        configuration: { contractUnits: ['foundation'] },
        idls: {
          foundation: JSON.parse(readFileSync(resolve(repoRoot, 'ofsl/idl/foundation/foundation.json'), 'utf8')),
        },
        surfaces: ['c', 'cpp'],
        sandboxRoot,
        env: nativeEnv,
        resolveToolchain: ({ platform: resolvedPlatform, cwd, env }) => {
          toolchainCalls += 1;
          assert.equal(resolvedPlatform, platform);
          assert.equal(cwd, sandboxRoot);
          assert.equal(readEnvironmentValue(env, 'PATH'), pathValue);
          assert.equal(Object.hasOwn(env, 'Path'), true);
          assert.equal(Object.hasOwn(env, 'PATH'), false);
          for (const key of builderToolchainKeys) assert.equal(env[key], undefined, key);
          assert.equal(env.CMAKE_PREFIX_PATH, cmakeValue);
          assert.equal(env.CMAKE_GENERATOR, 'Ninja fixture');
          return { environment: { ...env, Path: toolchainPath }, configureArguments: [] };
        },
        spawn: (command, args, options) => {
          calls.push({ command, args, options: { ...options, env: { ...options.env } } });
          if (command === 'cmake' && args[0] === '--build') {
            const executableRoot = resolve(args[1], 'bin');
            mkdirSync(executableRoot, { recursive: true });
            const suffix = process.platform === 'win32' ? '.exe' : '';
            writeFileSync(resolve(executableRoot, `ofsl_cpp_consumer_foundation${suffix}`), '', 'utf8');
            writeFileSync(resolve(executableRoot, `ofsl_c_consumer_foundation${suffix}`), '', 'utf8');
          }
          return { status: 0, stdout: '', stderr: '' };
        },
      });
    });
    assert.deepEqual(result.failures, []);
    assert.equal(toolchainCalls, 1);
    assert.deepEqual(calls.slice(0, 2).map(({ command, args }) => [command, args[0]]), [['cmake', '-S'], ['cmake', '--build']]);
    assert.ok(calls.some(({ command }) => command.includes('ofsl_cpp_consumer_foundation')));
    assert.ok(calls.some(({ command }) => command.includes('ofsl_c_consumer_foundation')));
    assert.equal(calls.length, 4);
    for (const [index, { options }] of calls.entries()) {
      for (const key of builderToolchainKeys) assert.equal(options.env[key], undefined, key);
      assert.equal(options.cwd, index < 2 ? sandboxRoot : resolve(sandboxRoot, 'nb', 'bin'));
      assert.equal(options.shell, false);
      if (index < 2) {
        assert.equal(readEnvironmentValue(options.env, 'PATH'), toolchainPath, 'CMake 必须使用解析后的工具链环境');
      } else {
        assert.equal(readEnvironmentValue(options.env, 'PATH'), pathValue, 'consumer EXE 必须使用隔离后的原始环境');
      }
      assert.equal(Object.hasOwn(options.env, 'Path'), true);
      assert.equal(Object.hasOwn(options.env, 'PATH'), false);
      assert.equal(options.env.CMAKE_PREFIX_PATH, cmakeValue);
      assert.equal(options.env.CMAKE_GENERATOR, 'Ninja fixture');
    }
    assert.match(readFileSync(resolve(sandboxRoot, 'native-consumer', 'CMakeLists.txt'), 'utf8'), /LANGUAGES C CXX/);
    assert.equal(statSync(resolve(sandboxRoot, 'native-consumer', 'foundation.c')).isFile(), true);
    assert.equal(statSync(resolve(sandboxRoot, 'native-consumer', 'foundation.cpp')).isFile(), true);
  } finally {
    rmSync(fixtureRoot, { recursive: true, force: true });
  }
});

test('fresh receipt 成功 readback 重算 digest，tamper 必须失败', async () => {
  const receiptModel = await import('./fresh-offline-consumers-receipt.mjs');
  const receipt = {
    receiptType: 'fresh-offline-consumers-receipt', status: 'GO', laneStatus: 'FRESH_OFFLINE_CONSUMER_RECEIPT', version: '1.0.0', module: 'ofstd', commit: 'd'.repeat(40), finalCommit: 'd'.repeat(40), sourceWorktreeStatus: '', finalWorktreeStatus: '',
    targets: { ts: { status: 'passed' }, cpp_sdk: { status: 'passed' } }, surfaces: [{ id: 'c', status: 'passed' }], nativeSurfaceSmoke: { status: 'passed' },
    packages: [{ name: '@openfsn/ofstd', version: '1.0.0' }], smoke: { capability: { status: 'passed' } }, scans: { staged: [], installed: [], delivery: [] },
    packageArtifacts: [{ name: '@openfsn/ofstd', path: 'openfsn-ofstd-1.0.0.tgz', sha256: 'a', sizeBytes: 1 }], deliveryFiles: [{ path: 'modules/foundation/ts/package.json', sha256: 'b', bytes: 1 }],
  };
  Object.assign(receipt, receiptModel.calculateFreshOfflineReceiptDigests(receipt));
  assert.deepEqual(receiptModel.verifyFreshOfflineConsumerReceipt({ receipt, expectedCommit: receipt.commit, readGit: () => ({ commit: receipt.commit, status: '' }) }), []);
  receipt.packageArtifacts[0].sizeBytes = 2;
  assert.ok(receiptModel.verifyFreshOfflineConsumerReceipt({ receipt, expectedCommit: receipt.commit }).some((failure) => failure.includes('packageArtifactDigest')));
});

test('candidate fresh/offline receipt 必须绑定候选身份、commit 与两个真实 root', async () => {
  const receiptModel = await import('./fresh-offline-consumers-receipt.mjs');
  const checker = await import('./check-fresh-offline-consumers.mjs');
  const packagePlan = loadOfslPackagePlan({ rootDir: repoRoot });
  const version = packagePlan.suiteVersion;
  const composition = findOfslPackage(packagePlan, 'composition:ofstd');
  const candidateBinding = {
    candidateId: 'ofsl-v2-fixture',
    sourceCommit: 'a'.repeat(40),
    outputRoot: 'temp/candidate-fixture',
    artifactRoot: 'temp/candidate-fixture/dist/_artifacts',
    deliveryRoot: 'temp/candidate-fixture/dist/sdk/modules/ofstd',
  };
  const absoluteBinding = {
    candidateId: candidateBinding.candidateId,
    sourceCommit: candidateBinding.sourceCommit,
    outputRoot: resolve(repoRoot, candidateBinding.outputRoot),
  };
  const commandResults = checker.buildFreshOfflineCommands(version, resolve(repoRoot, candidateBinding.deliveryRoot), {
    artifactRoot: resolve(repoRoot, candidateBinding.artifactRoot),
    candidateBinding: absoluteBinding,
  }).map((command) => ({ ...command, exitCode: 0, summary: 'fixture readback' }));
  const packageIds = new Set(['support:runtime', 'support:consumer-kit', composition.id]);
  for (const unit of composition.units) {
    const descriptor = findOfslPackage(packagePlan, `unit:${unit}`);
    if (descriptor.publish) packageIds.add(descriptor.id);
  }
  const packages = [...packageIds].map((id) => {
    const descriptor = findOfslPackage(packagePlan, id);
    const dependencies = ofslNpmDependencies(packagePlan, descriptor);
    return { name: descriptor.name, version: descriptor.version, dependencies, runtimeDependency: dependencies['@openfsn/ofsl-runtime'] ?? null };
  });
  const receipt = {
    receiptType: 'fresh-offline-consumers-receipt', status: 'GO', laneStatus: 'FRESH_OFFLINE_CONSUMER_RECEIPT', version, module: 'ofstd',
    commit: candidateBinding.sourceCommit, finalCommit: candidateBinding.sourceCommit, sourceWorktreeStatus: '', finalWorktreeStatus: '',
    candidateBinding,
    commandResults,
    targets: {}, surfaces: [], packages, smoke: {}, scans: {}, packageArtifacts: [], deliveryFiles: [],
  };
  Object.assign(receipt, receiptModel.calculateFreshOfflineReceiptDigests(receipt));
  assert.deepEqual(receiptModel.verifyFreshOfflineConsumerReceipt({ receipt, root: repoRoot, expectedVersion: version, expectedModule: 'ofstd', expectedCommit: candidateBinding.sourceCommit, expectedCandidateBinding: candidateBinding }), []);
  const emptyPackages = { ...receipt, packages: [] };
  Object.assign(emptyPackages, receiptModel.calculateFreshOfflineReceiptDigests(emptyPackages));
  assert.ok(receiptModel.verifyFreshOfflineConsumerReceipt({ receipt: emptyPackages, root: repoRoot }).some((failure) => failure.includes('package metadata')));
  assert.ok(receiptModel.verifyFreshOfflineConsumerReceipt({ receipt, root: repoRoot, expectedCommit: 'b'.repeat(40), expectedCandidateBinding: candidateBinding }).some((failure) => /expected clean commit|candidate binding sourceCommit/u.test(failure)));
  assert.ok(receiptModel.verifyFreshOfflineConsumerReceipt({ receipt, root: repoRoot, expectedCommit: candidateBinding.sourceCommit, expectedCandidateBinding: { ...candidateBinding, deliveryRoot: 'temp/other/dist/sdk/modules/ofstd' } }).some((failure) => failure.includes('deliveryRoot')));
  const missing = structuredClone(receipt);
  delete missing.candidateBinding;
  Object.assign(missing, receiptModel.calculateFreshOfflineReceiptDigests(missing));
  assert.ok(receiptModel.verifyFreshOfflineConsumerReceipt({ receipt: missing, root: repoRoot, expectedCommit: candidateBinding.sourceCommit, expectedCandidateBinding: candidateBinding }).some((failure) => failure.includes('candidate binding')));
});

test('receipt readback 必须重跑完整 observation validator，重算 digest 也不能隐藏字段删除', async () => {
  const receiptModel = await import('./fresh-offline-consumers-receipt.mjs');
  const requirements = {
    activeTargets: ['ts'],
    packageSpecs: [{ name: '@openfsn/ofstd', version: '1.0.0', dependencies: {} }],
    targetChecks: ['ts'],
    surfaces: ['c'],
    requirements: {
      capability: { required: true, checks: [] },
      error: { required: true, checks: [] },
      resource: { required: false, checks: [] },
      thread: { required: false, checks: [] },
    },
  };
  const expectedObservation = {
    activeTargets: ['ts'],
    targets: { ts: { status: 'passed' } },
    surfaces: { c: { status: 'passed' } },
    packages: [{ name: '@openfsn/ofstd', target: 'ts', version: '1.0.0', entry: 'index.js', types: 'index.d.ts', typesRequired: true, requiresRuntime: false, runtimeDependency: null }],
    paths: ['node_modules/@openfsn/ofstd/index.js'],
    smoke: {
      surfaces: { c: 'passed' },
      capability: { status: 'passed', known: true, unknown: 'fail-closed', observations: [] },
      error: { status: 'passed', known: true, unknown: 'fail-closed', observations: [] },
    },
  };
  const receipt = {
    receiptType: 'fresh-offline-consumers-receipt', status: 'GO', laneStatus: 'FRESH_OFFLINE_CONSUMER_RECEIPT', version: '1.0.0', module: 'ofstd', commit: 'e'.repeat(40), finalCommit: 'e'.repeat(40), sourceWorktreeStatus: '', finalWorktreeStatus: '',
    activeTargets: expectedObservation.activeTargets, targets: expectedObservation.targets, surfaces: [{ id: 'c', status: 'passed' }], paths: expectedObservation.paths,
    nativeSurfaceSmoke: { status: 'passed' }, packages: expectedObservation.packages, smoke: expectedObservation.smoke, scans: { staged: [], installed: [], delivery: [] },
    packageArtifacts: [{ name: '@openfsn/ofstd', path: 'openfsn-ofstd-1.0.0.tgz', sha256: 'a', sizeBytes: 1 }], deliveryFiles: [{ path: 'modules/foundation/c/package.json', sha256: 'b', bytes: 1 }],
    commandResults: [{ id: 'sdk-package-materialization', script: 'pack.mjs', args: [], exitCode: 0, summary: 'ok' }],
  };
  Object.assign(receipt, receiptModel.calculateFreshOfflineReceiptDigests(receipt));
  const verify = (tamper) => {
    const candidate = structuredClone(receipt);
    tamper(candidate);
    Object.assign(candidate, receiptModel.calculateFreshOfflineReceiptDigests(candidate));
    return receiptModel.verifyFreshOfflineConsumerReceipt({ receipt: candidate, expectedCommit: receipt.commit, requirements, expectedObservation, expectedCommandResults: receipt.commandResults });
  };
  assert.deepEqual(receiptModel.verifyFreshOfflineConsumerReceipt({ receipt, expectedCommit: receipt.commit, requirements, expectedObservation, expectedCommandResults: receipt.commandResults }), []);
  assert.ok(verify((candidate) => { delete candidate.targets.ts; }).some((failure) => failure.includes('active target')));
  assert.ok(verify((candidate) => { candidate.surfaces = []; }).some((failure) => failure.includes('delivery surface')));
  assert.ok(verify((candidate) => { candidate.commandResults = []; }).some((failure) => failure.includes('commandResults')));
  assert.ok(verify((candidate) => { delete candidate.smoke.capability; }).some((failure) => failure.includes('capability')));
});

test('staged/installed/delivery scanner 覆盖 map、metadata path dependency 与 sibling source', async () => {
  const checker = await import('./check-fresh-offline-consumers.mjs');
  const fixtureRoot = createTaskTempFixture('fresh-consumer-scan-');
  try {
    writeFileSync(resolve(fixtureRoot, 'safe.js'), `${String.raw`export const escapedSlash = { '\\': '\\' };`}\n`, 'utf8');
    assert.equal(checker.scanFreshTree(fixtureRoot, 'safe', fixtureRoot).textFiles, 1);
    writeFileSync(resolve(fixtureRoot, 'unc.js'), `${String.raw`export const leakedPath = '\\server\share';`}\n`, 'utf8');
    assert.throws(() => checker.scanFreshTree(fixtureRoot, 'unc', fixtureRoot), /absolute path/);
    rmSync(resolve(fixtureRoot, 'unc.js'));
    writeFileSync(resolve(fixtureRoot, 'package.json'), '{"dependencies":{"bad":"file:../sibling"}}\n', 'utf8');
    assert.throws(() => checker.scanFreshTree(fixtureRoot, 'metadata', fixtureRoot), /path dependency|sibling/);
    writeFileSync(resolve(fixtureRoot, 'package.json'), '{"sources":["../sibling/source.ts"]}\n', 'utf8');
    assert.throws(() => checker.scanFreshTree(fixtureRoot, 'sibling', fixtureRoot), /sibling source path/);
  } finally {
    rmSync(fixtureRoot, { recursive: true, force: true });
  }
});

test('scanner 仅允许生成 WASM 虚拟 HOME 的完整默认环境与目录块', async () => {
  const { scanFreshTree } = await import('./fresh-offline-consumers-io.mjs');
  const fixtureRoot = createTaskTempFixture('fresh-consumer-virtual-home-');
  const environment = `var getEnvStrings = () => {
      if (!getEnvStrings.strings) {
        // Default values.
        var lang = (globalThis.navigator?.language ?? 'C').replace('-', '_') + '.UTF-8';
        var env = {
          'USER': 'web_user',
          'LOGNAME': 'web_user',
          'PATH': '/',
          'PWD': '/',
          'HOME': '/home/web_user',
          'LANG': lang,
          '_': getExecutableName()
        };
      }
    };`;
  const directories = `createDefaultDirectories() {
        FS.mkdir('/tmp');
        FS.mkdir('/home');
        FS.mkdir('/home/web_user');
      }`;
  const glue = resolve(fixtureRoot, 'module.wasm.js');
  try {
    writeFileSync(resolve(fixtureRoot, 'README.md'), '本目录由虚拟 HOME 扫描测试创建，测试后清理。\n', 'utf8');
    for (const safe of [environment, directories, `${environment}\n${directories}`]) {
      writeFileSync(glue, safe, 'utf8');
      assert.deepEqual(scanFreshTree(fixtureRoot, 'virtual-home', fixtureRoot).violations, []);
    }
    const leaks = [
      `${environment}\nconst leaked = '/home/web_user';`,
      `${directories}\nconst leaked = '/home/developer/build';`,
      environment.replace("'/home/web_user'", "'/home/developer/build'"),
      directories.replace("'/home/web_user'", "'/home/developer/build'"),
      environment.replace('getEnvStrings.strings', 'unrelated.strings'),
      directories.replace('createDefaultDirectories', 'unrelatedDirectories'),
      directories.replace('createDefaultDirectories', 'prefixcreateDefaultDirectories'),
      `${environment}\nconst leaked = 'D:/developer/build';`,
      `${directories}\nconst leaked = '${repoRoot.replaceAll('\\', '/')}';`,
    ];
    for (const leak of leaks) {
      writeFileSync(glue, leak, 'utf8');
      assert.throws(() => scanFreshTree(fixtureRoot, 'leak', fixtureRoot), /absolute path|workspace path/);
    }
    rmSync(glue);
    writeFileSync(resolve(fixtureRoot, 'package.json'), '{"home":"/home/web_user"}\n', 'utf8');
    assert.throws(() => scanFreshTree(fixtureRoot, 'metadata-home', fixtureRoot), /absolute path/);
    rmSync(resolve(fixtureRoot, 'package.json'));
    writeFileSync(resolve(fixtureRoot, 'ordinary.js'), environment, 'utf8');
    assert.throws(() => scanFreshTree(fixtureRoot, 'ordinary-home', fixtureRoot), /absolute path/);
  } finally {
    rmSync(fixtureRoot, { recursive: true, force: true });
  }
});

test('全树 scanner 遇到 symlink/junction 必须 fail-closed', async () => {
  const checker = await import('./check-fresh-offline-consumers.mjs');
  const fixtureRoot = createTaskTempFixture('fresh-consumer-link-');
  const targetRoot = resolve(fixtureRoot, 'target');
  const linkRoot = resolve(fixtureRoot, 'link');
  mkdirSync(targetRoot, { recursive: true });
  writeFileSync(resolve(targetRoot, 'safe.js'), 'export const ok = true;\n', 'utf8');
  try {
    symlinkSync(targetRoot, linkRoot, 'junction');
    assert.throws(() => checker.scanFreshTree(fixtureRoot, 'link-scan', fixtureRoot), /symlink\/junction/);
  } finally {
    rmSync(fixtureRoot, { recursive: true, force: true });
  }
});

test('receipt external readback 必须重扫磁盘，协调篡改 receipt size+digest 仍失败', async () => {
  const receiptModel = await import('./fresh-offline-consumers-receipt.mjs');
  const fixtureRoot = createTaskTempFixture('fresh-consumer-external-');
  const artifactRoot = resolve(fixtureRoot, 'dist', '_artifacts');
  const deliveryRoot = resolve(fixtureRoot, 'dist', 'sdk');
  mkdirSync(artifactRoot, { recursive: true });
  mkdirSync(deliveryRoot, { recursive: true });
  writeFileSync(resolve(artifactRoot, 'package.tgz'), 'package-bytes', 'utf8');
  writeFileSync(resolve(deliveryRoot, 'surface.js'), 'export const surface = true;\n', 'utf8');
  const receipt = {
    receiptType: 'fresh-offline-consumers-receipt', status: 'GO', laneStatus: 'FRESH_OFFLINE_CONSUMER_RECEIPT', version: '1.0.0', module: 'ofstd', commit: 'f'.repeat(40), finalCommit: 'f'.repeat(40), sourceWorktreeStatus: '', finalWorktreeStatus: '',
    packageArtifacts: [{ name: '@openfsn/ofstd', path: 'package.tgz' }], deliveryFiles: [{ path: 'surface.js' }],
  };
  try {
    const external = receiptModel.calculateExternalReceiptEvidence({ receipt, artifactRoot, deliveryRoot });
    Object.assign(receipt, { packageArtifacts: external.packageArtifacts, deliveryFiles: external.deliveryFiles });
    Object.assign(receipt, receiptModel.calculateFreshOfflineReceiptDigests(receipt));
    assert.deepEqual(receiptModel.verifyFreshOfflineConsumerReceipt({ receipt, expectedCommit: receipt.commit, artifactRoot, deliveryRoot, expectedExternalDigests: external }), []);
    const tampered = structuredClone(receipt);
    tampered.packageArtifacts[0].sha256 = '0'.repeat(64);
    tampered.packageArtifacts[0].sizeBytes += 1;
    Object.assign(tampered, receiptModel.calculateFreshOfflineReceiptDigests(tampered));
    assert.ok(receiptModel.verifyFreshOfflineConsumerReceipt({ receipt: tampered, expectedCommit: tampered.commit, artifactRoot, deliveryRoot, expectedExternalDigests: external }).some((failure) => failure.includes('sha256/size') || failure.includes('external')));
  } finally {
    rmSync(fixtureRoot, { recursive: true, force: true });
  }
});

test('真实 C/C++ fixture 必须由 CMake 编译并运行', (t) => {
  const compilerAvailable = ['cl', 'gcc', 'clang'].some((compiler) => spawnSync(process.platform === 'win32' ? 'where.exe' : 'which', [compiler], { encoding: 'utf8', shell: false }).status === 0);
  if (!compilerAvailable) {
    t.skip('本机未发现 cl/gcc/clang；真实 compiler lane 明确 blocked，不能计入 acceptance');
    return;
  }
  const fixtureRoot = createTaskTempFixture('fresh-consumer-compiler-');
  const buildRoot = resolve(fixtureRoot, 'build');
  try {
    writeFileSync(resolve(fixtureRoot, 'CMakeLists.txt'), 'cmake_minimum_required(VERSION 3.20)\nproject(fresh_fixture LANGUAGES C CXX)\nadd_executable(c_fixture main.c)\nadd_executable(cpp_fixture main.cpp)\n', 'utf8');
    writeFileSync(resolve(fixtureRoot, 'main.c'), '#include <stdio.h>\nint main(void) { puts("c"); return 0; }\n', 'utf8');
    writeFileSync(resolve(fixtureRoot, 'main.cpp'), '#include <iostream>\nint main() { std::cout << "cpp\\n"; return 0; }\n', 'utf8');
    const configure = spawnSync('cmake', ['-S', fixtureRoot, '-B', buildRoot], { encoding: 'utf8', shell: false });
    assert.equal(configure.status, 0, configure.stderr || configure.stdout);
    const build = spawnSync('cmake', ['--build', buildRoot, '--config', 'Release'], { encoding: 'utf8', shell: false });
    assert.equal(build.status, 0, build.stderr || build.stdout);
    for (const name of ['c_fixture', 'cpp_fixture']) {
      const executable = findBuiltFixture(buildRoot, name);
      assert.ok(executable, `${name} executable missing`);
      const run = spawnSync(executable, [], { encoding: 'utf8', shell: false });
      assert.equal(run.status, 0, run.stderr || run.stdout);
    }
  } finally {
    rmSync(fixtureRoot, { recursive: true, force: true });
  }
});

function findBuiltFixture(root, name) {
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    const path = resolve(root, entry.name);
    if (entry.isDirectory()) {
      const nested = findBuiltFixture(path, name);
      if (nested) return nested;
    } else if (entry.isFile() && (entry.name === name || entry.name === `${name}.exe`)) return path;
  }
  return null;
}
