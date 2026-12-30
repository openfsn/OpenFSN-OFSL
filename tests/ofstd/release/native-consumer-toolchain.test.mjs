import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import test from 'node:test';
import { dirname, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';

import { OFSL_BUILD_TOOL_ENV_KEYS } from '../../../scripts/build/ofslBuildToolEnvironment.mjs';
import { repoRoot } from '../../../scripts/release/lib/release-utils.mjs';
import { stripBuilderToolchainEnvironment } from './fresh-offline-consumers-io.mjs';
import {
  NATIVE_CONSUMER_MSVC_RUNTIME_LIBRARY,
  resolveNativeConsumerToolchain,
  stripNativeConsumerExecutionEnvironment,
  stripNativeConsumerToolchainEnvironment,
} from './native-consumer-toolchain.mjs';
import { resolveNativeConsumerPlatform, runNativeSurfaceSmoke } from './check-fresh-offline-consumers.mjs';

const extraBuilderEnvironmentKeys = [
  'OFSL_VCVARS',
  'OPENFSN_OFSL_OUTPUT_LAYOUT',
  'OFSL_LLVM_BIN',
  'OPENFSN_CANDIDATE_CLEAN',
  'OPENFSN_CANDIDATE_SOURCE_COMMIT',
  'OPENFSN_CANDIDATE_SOURCE_TREE_DIGEST',
  'NODE_OPTIONS',
  'NODE_PATH',
];
const forbiddenEnvironmentKeys = [...new Set([
  ...OFSL_BUILD_TOOL_ENV_KEYS,
  ...extraBuilderEnvironmentKeys,
  'OFSL_NODE', 'OFSL_NPM', 'OFSL_NPX', 'NODE', 'NPM', 'NPX',
])];

function createFixtureRoot(t, prefix) {
  const root = mkdtempSync(resolve(repoRoot, 'temp', `${prefix}-`));
  writeFileSync(resolve(root, 'README.md'), '本目录由 OFSL Native consumer toolchain 测试创建，测试结束后清理。\n', 'utf8');
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

function hasEnvironmentKey(environment, key) {
  return Object.keys(environment).some((name) => name.toUpperCase() === key.toUpperCase());
}

function assertNoBuilderEnvironment(environment) {
  for (const key of forbiddenEnvironmentKeys) assert.equal(hasEnvironmentKey(environment, key), false, key);
}

function toolsetVersionFromPath(path, executable) {
  const normalized = path.replaceAll('\\', '/');
  return new RegExp(`/VC/Tools/MSVC/(\\d+\\.\\d+\\.\\d+)/bin/Hostx64/x64/${executable}$`, 'iu').exec(normalized)?.[1] ?? null;
}

function assertMatchingToolset(toolchain) {
  const compilerVersion = toolsetVersionFromPath(toolchain.compiler, 'cl.exe');
  const linkerVersion = toolsetVersionFromPath(toolchain.linker, 'link.exe');
  assert.ok(compilerVersion, 'compiler 必须来自 x64 MSVC toolset');
  assert.equal(linkerVersion, compilerVersion, 'compiler/linker 必须来自同一 MSVC toolset');
  assert.equal(toolchain.key, `msvc-${compilerVersion}`);
  return compilerVersion;
}

test('Native EXE 执行环境剥离父 vcvars 构建身份，保留未知键且不修改调用方', () => {
  const environment = {
    Path: 'C:/preserved/path',
    vctoolsinstalldir: 'C:/VS/VC/Tools/MSVC/14.44.35207',
    VCTOOLSVERSION: '14.44.35207',
    OFSL_VCVARS: 'synthetic-native-builder-canary',
    UNKNOWN_NATIVE_CONSUMER_CANARY: 'preserved-unknown-value',
  };
  const originalEnvironment = { ...environment };
  const executionEnvironment = stripNativeConsumerExecutionEnvironment(environment);
  assert.equal(hasEnvironmentKey(executionEnvironment, 'VCToolsInstallDir'), false);
  assert.equal(hasEnvironmentKey(executionEnvironment, 'VCToolsVersion'), false);
  assertNoBuilderEnvironment(executionEnvironment);
  assert.equal(executionEnvironment.Path, environment.Path);
  assert.equal(executionEnvironment.UNKNOWN_NATIVE_CONSUMER_CANARY, 'preserved-unknown-value');
  assert.deepEqual(environment, originalEnvironment);
});

test('Native resolver 只把清洁环境交给现有 VS、toolset 与 vcvars owners', (t) => {
  const fixtureRoot = createFixtureRoot(t, 'native-consumer-toolchain-unit');
  const canary = 'synthetic-native-builder-canary';
  const environment = {
    Path: 'C:/preserved/path',
    CMAKE_PREFIX_PATH: 'C:/preserved/cmake',
    ofsl_vcvars: canary,
    openfsn_ofsl_output_layout: canary,
    ofsl_llvm_bin: canary,
    openfsn_candidate_clean: canary,
    openfsn_candidate_source_commit: canary,
    openfsn_candidate_source_tree_digest: canary,
    node_options: canary,
    node_path: canary,
    ofsl_node: canary,
  };
  const vcvars = resolve(fixtureRoot, 'VS', 'VC', 'Auxiliary', 'Build', 'vcvars64.bat');
  const toolset = '14.44.35207';
  const compilerRoot = resolve(fixtureRoot, 'VS', 'VC', 'Tools', 'MSVC', toolset, 'bin', 'Hostx64', 'x64');
  const toolchain = {
    key: `msvc-${toolset}`,
    compiler: resolve(compilerRoot, 'cl.exe'),
    linker: resolve(compilerRoot, 'link.exe'),
  };
  const seenEnvironments = [];
  let captureCalls = 0;

  const result = resolveNativeConsumerToolchain({
    platform: 'windows-x64',
    cwd: fixtureRoot,
    env: environment,
    resolveVcvars: ({ env }) => {
      seenEnvironments.push(env);
      return [vcvars];
    },
    resolveToolchain: ({ vcvars: selectedVcvars, cwd, env, captureEnvironment }) => {
      assert.equal(selectedVcvars, vcvars);
      assert.equal(cwd, fixtureRoot);
      seenEnvironments.push(env);
      assert.equal(typeof captureEnvironment, 'function', '同次工具链解析必须接管唯一的 vcvars 捕获');
      return Object.defineProperty({ ...toolchain }, 'executionEnvironment', {
        value: captureEnvironment({ vcvars: selectedVcvars, cwd, env }), enumerable: false,
      });
    },
    captureEnvironment: ({ vcvars: selectedVcvars, cwd, env }) => {
      captureCalls += 1;
      assert.equal(selectedVcvars, vcvars);
      assert.equal(cwd, fixtureRoot);
      seenEnvironments.push(env);
      return { ...env, PRIVATE_CANARY: canary, VCToolsInstallDir: resolve(fixtureRoot, 'VS', 'VC', 'Tools', 'MSVC', toolset) };
    },
  });

  assert.equal(captureCalls, 1, '同次 consumer 不得重复初始化 vcvars');
  assert.equal(result.environment.PRIVATE_CANARY === canary, true);
  assert.equal(JSON.stringify(result).includes(canary), false, 'consumer 序列化不得包含完整捕获环境');
  assert.equal(Object.getOwnPropertyDescriptor(result, 'environment').enumerable, false);
  assert.equal(result.runtimeLibrary, NATIVE_CONSUMER_MSVC_RUNTIME_LIBRARY);
  assert.equal(result.generator, 'Visual Studio 17 2022');
  assert.match(result.generatorToolset, new RegExp(`^v143,version=${toolset.replaceAll('.', '\\.')}$`, 'u'));
  assert.equal(result.generatorInstance, resolve(fixtureRoot, 'VS').replaceAll('\\', '/'));
  assertMatchingToolset(result.toolchain);
  assert.deepEqual(result.configureArguments.slice(0, 6), [
    '-G', 'Visual Studio 17 2022', '-A', 'x64', '-T', result.generatorToolset,
  ]);
  assert.ok(result.configureArguments.includes(`-DCMAKE_GENERATOR_INSTANCE=${result.generatorInstance}`));
  assert.ok(result.configureArguments.includes(`-DCMAKE_MSVC_RUNTIME_LIBRARY=${NATIVE_CONSUMER_MSVC_RUNTIME_LIBRARY}`));
  for (const seen of seenEnvironments) assertNoBuilderEnvironment(seen);
  assertNoBuilderEnvironment(result.environment);
  assert.equal(result.environment.CMAKE_PREFIX_PATH, 'C:/preserved/cmake');
  assert.equal(canary.includes(result.generatorInstance), false);
});

test('Native resolver 找不到 vcvars 时 fail-closed 且不泄漏环境 canary', (t) => {
  const fixtureRoot = createFixtureRoot(t, 'native-consumer-toolchain-missing');
  const canary = 'synthetic-native-secret-canary';
  let toolchainResolved = false;
  let environmentCaptured = false;
  let failure;
  try {
    resolveNativeConsumerToolchain({
      platform: 'windows-x64',
      cwd: fixtureRoot,
      env: { OFSL_VCVARS: canary, OPENFSN_CANDIDATE_SOURCE_COMMIT: canary },
      resolveVcvars: ({ env }) => {
        assertNoBuilderEnvironment(env);
        return [];
      },
      resolveToolchain: () => {
        toolchainResolved = true;
        throw new Error('unexpected fallback');
      },
      captureEnvironment: () => {
        environmentCaptured = true;
        throw new Error('unexpected fallback');
      },
    });
  } catch (error) {
    failure = error;
  }
  assert.ok(failure instanceof Error);
  assert.match(failure.message, /未找到 Windows consumer 所需/u);
  assert.equal(failure.message.includes(canary), false);
  assert.equal(toolchainResolved, false);
  assert.equal(environmentCaptured, false);
});

test('Windows Native runner 为 C++ consumer 固定匹配 toolset 与静态 CRT，并隔离子进程环境', { skip: process.platform !== 'win32' ? 'Windows MSVC consumer lane' : false }, (t) => {
  const platform = resolveNativeConsumerPlatform();
  if (platform !== 'windows-x64') {
    t.skip('当前宿主不是受管 Windows x64 Native consumer lane');
    return;
  }

  const fixtureRoot = createFixtureRoot(t, 'native-consumer-toolchain-smoke');
  const deliveryRoot = resolve(fixtureRoot, 'delivery');
  const sandboxRoot = resolve(fixtureRoot, 'sandbox');
  const artifactPaths = [
    resolve(deliveryRoot, 'modules', 'numeric', 'cpp', 'lib', platform, 'ofsl_numeric.lib'),
    resolve(deliveryRoot, 'modules', 'numeric', 'cpp', 'lib', platform, 'ofsl_numeric_cpp_sdk_static.lib'),
    resolve(deliveryRoot, 'modules', 'numeric', 'cpp', 'bin', platform, 'ofsl_numeric.dll'),
    resolve(deliveryRoot, 'modules', 'numeric', 'c', 'lib', platform, 'ofsl_numeric.lib'),
    resolve(deliveryRoot, 'modules', 'numeric', 'c', 'bin', platform, 'ofsl_numeric.dll'),
  ];
  for (const path of artifactPaths) {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, '', 'utf8');
  }

  const environment = { ...process.env };
  for (const key of OFSL_BUILD_TOOL_ENV_KEYS) environment[key.toLowerCase()] = `synthetic-${key}`;
  for (const key of extraBuilderEnvironmentKeys) environment[key.toLowerCase()] = `synthetic-${key}`;
  environment.OFSL_VCVARS = resolve(fixtureRoot, 'stale-builder-binding', 'vcvars64.bat');
  environment.UNKNOWN_NATIVE_CONSUMER_CANARY = 'preserved-unknown-value';
  const originalEnvironment = { ...environment };
  const resolverEnvironment = stripNativeConsumerToolchainEnvironment(stripBuilderToolchainEnvironment(environment));
  let resolvedToolchain;
  let resolverCalls = 0;

  const calls = [];
  const suffix = '.exe';
  const smokeResult = runNativeSurfaceSmoke({
    deliveryRoot,
    configuration: { contractUnits: ['numeric'] },
    idls: {
      numeric: JSON.parse(readFileSync(resolve(repoRoot, 'ofsl', 'idl', 'numeric', 'numeric.json'), 'utf8')),
    },
    surfaces: ['c', 'cpp'],
    sandboxRoot,
    env: environment,
    resolveToolchain: (options) => {
      resolverCalls += 1;
      assert.equal(options.platform, platform);
      assert.equal(options.cwd, sandboxRoot);
      assert.equal(isDeepStrictEqual(options.env, resolverEnvironment), true, 'runner 必须向真实 resolver 传递完整的清洁环境');
      resolvedToolchain = resolveNativeConsumerToolchain(options);
      return resolvedToolchain;
    },
    spawn: (command, args, options) => {
      calls.push({ command, args: [...args], options: { ...options, env: { ...options.env } } });
      if (command === 'cmake' && args[0] === '--build') {
        const executableRoot = resolve(args[1], 'bin');
        mkdirSync(executableRoot, { recursive: true });
        writeFileSync(resolve(executableRoot, `ofsl_cpp_consumer_numeric${suffix}`), '', 'utf8');
        writeFileSync(resolve(executableRoot, `ofsl_c_consumer_numeric${suffix}`), '', 'utf8');
      }
      return { status: 0, stdout: '', stderr: '' };
    },
  });

  assert.deepEqual(smokeResult.failures, []);
  assert.equal(resolverCalls, 1, '同次 runner 必须只解析一次真实工具链');
  assert.ok(resolvedToolchain);
  assertMatchingToolset(resolvedToolchain.toolchain);
  assert.equal(resolvedToolchain.runtimeLibrary, NATIVE_CONSUMER_MSVC_RUNTIME_LIBRARY);
  assertNoBuilderEnvironment(resolvedToolchain.environment);
  assert.equal(calls.length, 4);
  const configure = calls[0];
  assert.equal(configure.command, 'cmake');
  assert.equal(configure.args[0], '-S');
  assert.equal(configure.args[2], '-B');
  for (const [name, expected] of [
    ['-G', resolvedToolchain.generator],
    ['-A', 'x64'],
    ['-T', resolvedToolchain.generatorToolset],
  ]) {
    const index = configure.args.indexOf(name);
    assert.notEqual(index, -1, `CMake configure 必须显式设置 ${name}`);
    assert.equal(configure.args[index + 1], expected);
  }
  assert.ok(configure.args.includes(`-DCMAKE_GENERATOR_INSTANCE=${resolvedToolchain.generatorInstance}`));
  assert.ok(configure.args.includes(`-DCMAKE_MSVC_RUNTIME_LIBRARY=${NATIVE_CONSUMER_MSVC_RUNTIME_LIBRARY}`));
  assert.deepEqual(configure.args.slice(-resolvedToolchain.configureArguments.length), resolvedToolchain.configureArguments);

  const generatedCmake = readFileSync(resolve(sandboxRoot, 'native-consumer', 'CMakeLists.txt'), 'utf8');
  assert.ok(generatedCmake.includes(`set(CMAKE_MSVC_RUNTIME_LIBRARY "${NATIVE_CONSUMER_MSVC_RUNTIME_LIBRARY}")`));
  for (const call of calls) {
    assert.equal(call.options.shell, false);
    assertNoBuilderEnvironment(call.options.env);
    assert.equal(call.options.env.UNKNOWN_NATIVE_CONSUMER_CANARY, 'preserved-unknown-value');
  }
  assert.equal(hasEnvironmentKey(calls[0].options.env, 'VCToolsInstallDir'), true);
  assert.equal(hasEnvironmentKey(calls[1].options.env, 'VCToolsInstallDir'), true);
  assert.equal(hasEnvironmentKey(calls[0].options.env, 'VCToolsVersion'), true);
  assert.equal(hasEnvironmentKey(calls[1].options.env, 'VCToolsVersion'), true);
  assert.equal(calls[0].options.env.VCToolsVersion, resolvedToolchain.environment.VCToolsVersion);
  assert.equal(calls[1].options.env.VCToolsVersion, resolvedToolchain.environment.VCToolsVersion);
  for (const run of calls.slice(2)) {
    assert.equal(hasEnvironmentKey(run.options.env, 'VCToolsInstallDir'), false);
    assert.equal(hasEnvironmentKey(run.options.env, 'VCToolsVersion'), false);
  }
  assert.equal(environment.OFSL_VCVARS, resolve(fixtureRoot, 'stale-builder-binding', 'vcvars64.bat'));
  assert.deepEqual(environment, originalEnvironment);
  assert.equal(smokeResult.evidence.status, 'passed');
});

test('非 Windows Native consumer 不解析 MSVC toolchain', () => {
  assert.equal(resolveNativeConsumerToolchain({ platform: 'linux-x64', cwd: repoRoot, env: {} }), null);
});

test('Native consumer 缺少本次捕获环境时 fail-closed，不另行初始化或回退', () => {
  let captures = 0;
  assert.throws(() => resolveNativeConsumerToolchain({
    platform: 'windows-x64', cwd: repoRoot, env: {},
    resolveVcvars: () => ['C:/VS/VC/Auxiliary/Build/vcvars64.bat'],
    resolveToolchain: () => ({ key: 'msvc-14.44.35207' }),
    captureEnvironment: () => { captures += 1; return {}; },
  }), /缺少本次捕获环境/u);
  assert.equal(captures, 0);
});
