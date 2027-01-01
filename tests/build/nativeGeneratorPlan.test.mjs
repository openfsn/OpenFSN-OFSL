import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

import { resolveCmakeTools } from '../../scripts/cmake/resolve-cmake-tools.mjs';
import { runReleaseProcess } from '../../scripts/release/lib/release-utils.mjs';
import { loadModulesRegistry } from '../../scripts/generator/load-sdk-targets.mjs';
import {
  buildNativeTargets,
  compactNativeLibraryCacheArgs,
  configureNative,
  materializeNativeCmakeArtifacts,
  planNativeBuildTargets,
  planNativeGeneratorSteps,
  quoteNativeCmdArg,
  readNativeCmakeArtifacts,
} from '../../scripts/native/build-module-native.mjs';
import { createNativeCmakeConfiguration, resolveNativeCmakeToolchain } from '../../scripts/native/native-cmake-toolchain.mjs';

test('Native canonical 拒绝指向不存在目标的文件链接且不创建目标', (t) => {
  const sandbox = mkdtempSync(resolve(import.meta.dirname, '../../temp/native-dangling-guard-'));
  const canonical = resolve(sandbox, 'native');
  const build = resolve(canonical, '.toolchains/config-a');
  const source = resolve(build, 'logger/current.dll');
  const destination = resolve(canonical, 'logger/current.dll');
  const outside = resolve(sandbox, 'protected/new.dll');
  mkdirSync(resolve(build, 'logger'), { recursive: true });
  mkdirSync(resolve(canonical, 'logger'), { recursive: true });
  mkdirSync(resolve(sandbox, 'protected'));
  writeFileSync(resolve(sandbox, 'README.md'), '本目录验证 Native canonical 链接边界。\n');
  writeFileSync(source, 'fixture');
  let linked = false;
  t.after(() => {
    if (linked && lstatSync(destination).isSymbolicLink()) unlinkSync(destination);
    rmSync(sandbox, { recursive: true, force: true });
  });
  try { symlinkSync(outside, destination, 'file'); } catch (error) {
    if (['EPERM', 'EACCES'].includes(error.code)) { t.skip(`当前环境不允许创建文件符号链接：${error.code}`); return; }
    throw error;
  }
  linked = true;
  assert.throws(() => materializeNativeCmakeArtifacts({ artifacts: [{ path: source }],
    nativeOutputRoots: { build, canonical } }), /链接|普通文件/u);
  assert.equal(existsSync(outside), false);
});

test('Native CRT generator表达式经cmd参数引用后不得成为重定向', () => {
  assert.equal(quoteNativeCmdArg('-DCMAKE_MSVC_RUNTIME_LIBRARY=MultiThreaded$<$<CONFIG:Debug>:Debug>'),
    '"-DCMAKE_MSVC_RUNTIME_LIBRARY=MultiThreaded$<$<CONFIG:Debug>:Debug>"');
});

test('Native 构建执行器收到本次调用的完整捕获环境', () => {
  const environment = { Path: 'synthetic-msvc-path', INCLUDE: 'synthetic-include' };
  let seen;
  buildNativeTargets({
    cmakeTools: { cmake: '__ofsl_cmake_must_not_run__' }, generator: 'Ninja',
    nativeBuildDir: '__unused__', moduleNames: ['foundation'], executionEnvironment: environment,
  }, (command, args, nativeTools, generator, label, executionEnvironment) => {
    seen = executionEnvironment;
  });
  assert.equal(seen === environment, true, '构建不能丢弃解析时捕获的工具链环境');
});

test('Native 仅捕获一次环境并用同一环境解析真实工具路径，完整环境不可序列化', () => {
  const vcvars = resolve('temp/native-initialization-r171/VS/VC/Auxiliary/Build/vcvars64.bat');
  const bin = resolve(vcvars, '../../..', 'Tools/MSVC/14.44.35207/bin/Hostx64/x64');
  const canary = 'synthetic-native-private-environment';
  const environment = { Path: 'synthetic-path', include: 'C:/include', LIB: 'C:/lib', cl: '/DSYNTHETIC=1', VCToolsVersion: '14.44.35207', PRIVATE_CANARY: canary };
  let captures = 0;
  let probes = 0;
  const toolchain = resolveNativeCmakeToolchain({
    vcvars, cwd: resolve(import.meta.dirname, '../..'), env: {},
    captureEnvironment: () => { captures += 1; return environment; },
    spawn: (command, args, options) => {
      probes += 1;
      assert.equal(command, 'where.exe');
      assert.deepEqual(args, ['cl.exe', 'link.exe']);
      assert.equal(options.env === environment, true, '路径探测必须消费同次捕获环境');
      assert.equal(options.shell, false);
      assert.equal(options.timeout, 60_000);
      return { status: 0, stdout: `${bin}/cl.exe\n${bin}/link.exe\n` };
    },
  });
  assert.equal(captures, 1);
  assert.equal(probes, 1);
  assert.equal(toolchain.executionEnvironment === environment, true);
  assert.equal(Object.getOwnPropertyDescriptor(toolchain, 'executionEnvironment').enumerable, false);
  assert.equal(JSON.stringify(toolchain).includes(canary), false);
  assert.equal(JSON.stringify(toolchain).includes('synthetic-path'), false);
  assert.equal(toolchain.environment.INCLUDE, 'C:/include');
  assert.equal(toolchain.environment.CL, '/DSYNTHETIC=1', 'Windows 大小写等价的编译参数仍进入配置身份');
  const configuration = createNativeCmakeConfiguration({ toolchain, cmakeTools: { cmake: 'C:/cmake.exe', ninja: 'C:/ninja.exe' } });
  const previousProjection = createNativeCmakeConfiguration({
    toolchain: { key: toolchain.key, compiler: toolchain.compiler, linker: toolchain.linker },
    cmakeTools: { cmake: 'C:/cmake.exe', ninja: 'C:/ninja.exe' }, environment: { ...environment, INCLUDE: environment.include, CL: environment.cl },
  });
  assert.equal(configuration.key, previousProjection.key, '配置身份继续只计算原环境字段投影');
  assert.equal(JSON.stringify(configuration).includes(canary), false);
});

test('Native 并行配置环境不能冒充本次工具链捕获环境', () => {
  let seen;
  buildNativeTargets({
    cmakeTools: { cmake: '__ofsl_cmake_must_not_run__' }, generator: 'Ninja',
    nativeBuildDir: '__unused__', moduleNames: ['foundation'], environment: { CMAKE_BUILD_PARALLEL_LEVEL: '4' },
  }, (command, args, nativeTools, generator, label, executionEnvironment) => { seen = executionEnvironment; });
  assert.equal(seen, undefined);
  if (process.platform === 'win32') {
    assert.throws(() => buildNativeTargets({
      cmakeTools: { cmake: '__ofsl_cmake_must_not_run__' }, generator: 'Ninja', nativeTools: { vcvars: 'fixture' },
      nativeBuildDir: '__unused__', moduleNames: ['foundation'],
    }), /缺少本次工具链捕获环境/u);
  }
});

test('Native 工具路径探测失败不得输出捕获环境或探测原文，缺少输入时不捕获', () => {
  const canary = 'synthetic-private-failure-output';
  let captures = 0;
  const captureEnvironment = () => { captures += 1; return { PRIVATE_CANARY: canary }; };
  assert.throws(() => resolveNativeCmakeToolchain({ captureEnvironment }), /缺少 vcvars\/cwd/u);
  assert.equal(captures, 0);
  assert.throws(() => resolveNativeCmakeToolchain({
    vcvars: 'fixture', cwd: resolve(import.meta.dirname, '../..'), captureEnvironment,
    spawn: () => ({ status: 1, stdout: canary, stderr: canary }),
  }), (error) => {
    assert.equal(error.message.includes(canary), false);
    return /路径解析失败/u.test(error.message);
  });
  assert.equal(captures, 1);
});

test('Native File API 仅物化请求target闭包产物并保留旧canonical及同bytes的mtime', (t) => {
  const parent = resolve(import.meta.dirname, '../../temp/p42-i1-native-20261017');
  mkdirSync(parent, { recursive: true });
  const sandbox = mkdtempSync(resolve(parent, 'artifacts-'));
  t.after(() => rmSync(sandbox, { recursive: true, force: true }));
  writeFileSync(resolve(sandbox, 'README.md'), '本轮Native File API和canonical物化夹具；测试后仅删除本目录。\n');
  const nativeBuildDir = resolve(sandbox, 'binary');
  const reply = resolve(nativeBuildDir, '.cmake/api/v1/reply');
  const canonical = resolve(sandbox, 'lib/native');
  const build = resolve(canonical, '.toolchains/config-a');
  mkdirSync(reply, { recursive: true });
  mkdirSync(resolve(build, 'logger'), { recursive: true });
  mkdirSync(resolve(canonical, 'old'), { recursive: true });
  writeFileSync(resolve(canonical, 'old/keep.dll'), 'old');
  writeFileSync(resolve(build, 'logger/ofsl_logger.dll'), 'current-a');
  writeFileSync(resolve(build, 'logger/stale.dll'), 'stale');
  const json = (name, value) => writeFileSync(resolve(reply, name), JSON.stringify(value));
  json('index-current.json', { reply: { 'codemodel-v2': { kind: 'codemodel', version: { major: 2 }, jsonFile: 'codemodel.json' } } });
  json('codemodel.json', { paths: { source: sandbox, build: nativeBuildDir }, configurations: [{ name: 'Release', targets: [
    { id: 'logger', name: 'ofsl_logger_shared', jsonFile: 'logger.json' },
    { id: 'other', name: 'unrequested', jsonFile: 'other.json' },
  ] }] });
  json('logger.json', { id: 'logger', name: 'ofsl_logger_shared', nameOnDisk: 'ofsl_logger.dll', type: 'SHARED_LIBRARY', artifacts: [
    { path: resolve(build, 'logger/ofsl_logger.dll') }, { path: resolve(build, 'logger/optional-symbols.pdb') },
  ] });
  const options = { nativeBuildDir, nativeOutputRoot: build, sourceRoot: sandbox, requestedTargets: ['ofsl_logger_shared'] };
  const artifacts = readNativeCmakeArtifacts(options);
  assert.deepEqual(artifacts.map((item) => item.path), [resolve(build, 'logger/ofsl_logger.dll')]);
  const copied = materializeNativeCmakeArtifacts({ artifacts, nativeOutputRoots: { build, canonical } });
  assert.deepEqual(copied, [resolve(canonical, 'logger/ofsl_logger.dll')]);
  assert.equal(readFileSync(copied[0], 'utf8'), 'current-a');
  assert.equal(existsSync(resolve(canonical, 'logger/stale.dll')), false);
  assert.equal(readFileSync(resolve(canonical, 'old/keep.dll'), 'utf8'), 'old');
  const before = statSync(copied[0]).mtimeMs;
  materializeNativeCmakeArtifacts({ artifacts, nativeOutputRoots: { build, canonical } });
  assert.equal(statSync(copied[0]).mtimeMs, before);
  assert.throws(() => readNativeCmakeArtifacts({ ...options, configuration: 'Debug' }), /缺少当前配置/u);
  assert.throws(() => readNativeCmakeArtifacts({ ...options, sourceRoot: parent }), /根与当前配置不一致/u);
  assert.throws(() => readNativeCmakeArtifacts({ ...options, nativeOutputRoot: resolve(canonical, '.toolchains/config-b') }), /不属于当前 Native 配置/u);
  writeFileSync(resolve(build, 'logger/ofsl_logger.dll'), 'next-a');
  assert.throws(() => materializeNativeCmakeArtifacts({
    artifacts: [...artifacts, { path: resolve(build, 'missing.lib') }], nativeOutputRoots: { build, canonical },
  }), /ENOENT/u);
  assert.equal(readFileSync(copied[0], 'utf8'), 'current-a');
});

test('Native 合库成员的 canonical 可执行文件携带其精确 DLL 依赖', (t) => {
  const parent = resolve(import.meta.dirname, '../../temp/p42-i2-native-groups-20261017');
  mkdirSync(parent, { recursive: true });
  const sandbox = mkdtempSync(resolve(parent, 'group-projection-'));
  t.after(() => rmSync(sandbox, { recursive: true, force: true }));
  writeFileSync(resolve(sandbox, 'README.md'), 'Native 合库 DLL 依赖闭包与 canonical 投影夹具。\n');
  const nativeBuildDir = resolve(sandbox, 'binary');
  const reply = resolve(nativeBuildDir, '.cmake/api/v1/reply');
  const canonical = resolve(sandbox, 'native');
  const build = resolve(canonical, '.toolchains/config-a');
  mkdirSync(reply, { recursive: true });
  for (const file of ['group/ofsl_group.dll', 'group/ofsl_group.lib', 'logger/ofsl_group.dll', 'logger/logger_cpp_test.exe']) {
    mkdirSync(resolve(build, file, '..'), { recursive: true });
    writeFileSync(resolve(build, file), file.endsWith('.dll') ? 'same-dll' : file);
  }
  const json = (name, value) => writeFileSync(resolve(reply, name), JSON.stringify(value));
  json('index-current.json', { reply: { 'codemodel-v2': { kind: 'codemodel', version: { major: 2 }, jsonFile: 'codemodel.json' } } });
  json('codemodel.json', { paths: { source: sandbox, build: nativeBuildDir }, configurations: [{ name: 'Release', targets: [
    { id: 'group', name: 'ofsl_group', jsonFile: 'group.json' },
    { id: 'consumer', name: 'ofsl_logger_cpp_test', jsonFile: 'consumer.json' },
  ] }] });
  json('group.json', { id: 'group', name: 'ofsl_group', type: 'SHARED_LIBRARY', nameOnDisk: 'ofsl_group.dll', artifacts: [
    { path: resolve(build, 'group/ofsl_group.dll') }, { path: resolve(build, 'group/ofsl_group.lib') },
  ] });
  json('consumer.json', { id: 'consumer', name: 'ofsl_logger_cpp_test', type: 'EXECUTABLE', nameOnDisk: 'logger_cpp_test.exe',
    dependencies: [{ id: 'group' }], artifacts: [{ path: resolve(build, 'logger/logger_cpp_test.exe') }] });
  const artifacts = readNativeCmakeArtifacts({ nativeBuildDir, nativeOutputRoot: build, sourceRoot: sandbox, requestedTargets: ['ofsl_logger_cpp_test'] });
  assert.ok(artifacts.some((item) => item.type === 'RUNTIME_DEPENDENCY' && item.path === resolve(build, 'logger/ofsl_group.dll')));
  materializeNativeCmakeArtifacts({ artifacts, nativeOutputRoots: { build, canonical } });
  assert.equal(readFileSync(resolve(canonical, 'logger/ofsl_group.dll'), 'utf8'), 'same-dll');
  assert.equal(readFileSync(resolve(canonical, 'group/ofsl_group.dll'), 'utf8'), 'same-dll');
});

function captureNativeBuild(moduleNames, overrides = {}) {
  const calls = [];
  const nativeBuildDir = resolve(import.meta.dirname, '../../temp/native-build-argument-probe');
  buildNativeTargets({
    cmakeTools: { cmake: '__ofsl_cmake_must_not_run__' },
    nativeTools: null,
    generator: 'Ninja',
    nativeBuildDir,
    moduleNames,
    enableNetworkNativeProviderMigration: true,
    environment: {},
    ...overrides,
  }, (command, args, nativeTools, generator, label) => {
    calls.push({ command, args, nativeTools, generator, label });
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].command, '__ofsl_cmake_must_not_run__');
  assert.equal(calls[0].label, 'build native CMake targets');
  assert.deepEqual(calls[0].args.slice(0, 3), ['--build', nativeBuildDir, '--target']);
  return calls[0].args;
}

test('Native 支持并发的 generator 显式继承并规范化既有资源限制', () => {
  for (const generator of ['Ninja', 'Visual Studio 17 2022']) {
    for (const value of ['4', ' \t0004 ']) {
      const args = captureNativeBuild(['foundation'], {
        generator, force: true, environment: { CMAKE_BUILD_PARALLEL_LEVEL: value },
      });
      assert.deepEqual(args.slice(args.indexOf('--parallel')), [
        '--parallel', '4',
        ...(process.platform === 'win32' && generator.startsWith('Visual Studio') ? ['--config', 'Release'] : []),
        '--clean-first',
      ]);
    }
  }
});

test('Native 未配置或空白并发限制时保留既有无数字 parallel 参数', () => {
  for (const environment of [{}, { CMAKE_BUILD_PARALLEL_LEVEL: '' }, { CMAKE_BUILD_PARALLEL_LEVEL: ' \t ' }]) {
    assert.equal(captureNativeBuild(['foundation'], { environment }).at(-1), '--parallel');
  }
});

test('Native 非法并发限制在调用构建执行器前失败', () => {
  for (const generator of ['Ninja', 'Visual Studio 17 2022']) {
    for (const value of ['0', '-1', '1.5', 'Infinity', '9007199254740992', 'four']) {
      let calls = 0;
      assert.throws(() => buildNativeTargets({
        cmakeTools: { cmake: '__ofsl_cmake_must_not_run__' },
        generator, nativeBuildDir: '__unused__', moduleNames: ['foundation'],
        environment: { CMAKE_BUILD_PARALLEL_LEVEL: value },
      }, () => { calls += 1; }), /CMAKE_BUILD_PARALLEL_LEVEL 必须是正整数/u, `${generator}: ${value}`);
      assert.equal(calls, 0, '非法配置不得启动构建');
    }
  }
});

test('Native 不支持并发的 generator 不受无关并发环境变量影响', () => {
  for (const generator of ['NMake Makefiles', 'Unix Makefiles']) {
    const expected = captureNativeBuild(['foundation'], { generator, force: true });
    assert.equal(expected.includes('--parallel'), false);
    assert.equal(expected.at(-1), '--clean-first');
    for (const value of ['4', 'invalid']) {
      assert.deepEqual(captureNativeBuild(['foundation'], {
        generator, force: true, environment: { CMAKE_BUILD_PARALLEL_LEVEL: value },
      }), expected);
    }
  }
});

test('Native 默认参数读取真实子进程环境中的并发限制', () => {
  const result = spawnSync(process.execPath, ['--input-type=module', '--eval', [
    "import { buildNativeTargets } from './scripts/native/build-module-native.mjs';",
    "buildNativeTargets({ cmakeTools: { cmake: '__ofsl_cmake_must_not_run__' }, generator: 'Ninja', nativeBuildDir: '__unused__', moduleNames: ['foundation'] },",
    '  (command, args) => process.stdout.write(JSON.stringify(args)));',
  ].join('\n')], {
    cwd: resolve(import.meta.dirname, '../..'),
    env: { ...process.env, CMAKE_BUILD_PARALLEL_LEVEL: ' 0004 ' },
    encoding: 'utf8', shell: false, windowsHide: true, timeout: 10_000,
  });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout).slice(-2), ['--parallel', '4']);
});

test('Native force和未验证隔离输出保留clean-first，已验证增量不强制clean', () => {
  assert.equal(captureNativeBuild(['logger'], { force: true }).includes('--clean-first'), true);
  assert.equal(captureNativeBuild(['logger'], { rebuildSharedNativeOutputs: true }).includes('--clean-first'), true);
  assert.equal(captureNativeBuild(['logger'], { force: false, rebuildSharedNativeOutputs: false }).includes('--clean-first'), false);
});

test('Native Network 同 graph 构建 HTTP 与 Server 时必须构建授权夹具', () => {
  const selections = [
    ['network_http', 'network_server'],
    ['network_server', 'network_http'],
    ['network_capability', 'network_dns', 'network_tcp', 'network_udp', 'network_http', 'network_websocket', 'network_server'],
  ];
  for (const moduleNames of selections) {
    const args = captureNativeBuild(moduleNames);
    assert.equal(args.filter((target) => target === 'network_authorization_c_api').length, 1,
      `${moduleNames.join(',')} 必须实际请求既有授权 target`);
    assert.equal(args.at(-1), '--parallel');
    const withoutAuthorization = args.filter((target) => target !== 'network_authorization_c_api');
    assert.deepEqual(withoutAuthorization, captureNativeBuild(moduleNames, {
      enableNetworkNativeProviderMigration: false,
    }), '授权夹具必须只追加 target 并完整保留既有构建参数');
  }
});

test('Native 不完整 Network graph 或关闭迁移时不得请求不存在的授权夹具', () => {
  for (const moduleNames of [['network_http'], ['network_server'], ['crypto']]) {
    assert.equal(captureNativeBuild(moduleNames).includes('network_authorization_c_api'), false);
  }
  assert.equal(captureNativeBuild(['network_http', 'network_server'], {
    enableNetworkNativeProviderMigration: false,
  }).includes('network_authorization_c_api'), false);
});

test('Native composition 生成计划必须先生成再严格校验每个 unit', () => {
  const steps = planNativeGeneratorSteps({
    moduleNames: ['unit_alpha', 'unit_beta'],
    sdkDependencyModules: ['unit_shared'],
  });
  assert.deepEqual(steps, [
    ['scripts/generator/generate-from-idl.mjs', '--modules', 'unit_shared,unit_alpha,unit_beta'],
    ['scripts/generator/generate-from-idl.mjs', '--check', '--modules', 'unit_shared,unit_alpha,unit_beta'],
  ]);
});

test('Native 精确批量选择去重后保持依赖优先和候选布局', () => {
  const steps = planNativeGeneratorSteps({
    moduleNames: ['unit_alpha', 'unit_beta'],
    sdkDependencyModules: ['unit_shared', 'unit_alpha', 'unit_shared'],
    outputBaseRoot: '/candidate-output', mode: 'release', candidateId: 'candidate-a',
  });
  assert.equal(steps.length, 2);
  for (const args of steps) {
    assert.equal(args[args.indexOf('--modules') + 1], 'unit_shared,unit_alpha,unit_beta');
    assert.deepEqual(args.slice(-6), [
      '--out-dir', '/candidate-output', '--mode', 'release', '--candidate-id', 'candidate-a',
    ]);
  }
  assert.deepEqual(steps.map((args) => args.includes('--check')), [false, true]);
});

test('单模块 Native 有 SDK 依赖时保留原生成阶段例外且覆盖依赖', () => {
  assert.deepEqual(planNativeGeneratorSteps({
    moduleNames: ['unit_alpha'], sdkDependencyModules: ['unit_shared'],
  }), [
    ['scripts/generator/generate-from-idl.mjs', '--modules', 'unit_shared,unit_alpha'],
  ]);
});

test('单模块 Native 仅为 active target 运行一次生成入口', () => {
  assert.deepEqual(planNativeGeneratorSteps({
    moduleNames: ['unit_alpha'],
  }), [
    ['scripts/generator/generate-from-idl.mjs', '--module', 'unit_alpha'],
  ]);
});

test('Native CLI 对未知参数 fail-fast', () => {
  const root = resolve(import.meta.dirname, '../..');
  const result = spawnSync(process.execPath, [
    'scripts/native/build-module-native.mjs', '--unsupported-native-option', '--module', '__invalid__',
  ], {
    cwd: root,
    encoding: 'utf8',
    windowsHide: true,
    shell: false,
    timeout: 30_000,
    maxBuffer: 1024 * 1024,
  });
  const output = `${result.stdout}\n${result.stderr}`;
  assert.notEqual(result.status, 0, '未知 Native 参数必须 fail-closed');
  assert.match(output, /不支持的 Native build 参数/u, output);
});

test('Native --delivery-only 与 --skip-generate 精确剥离测试与重复生成目标', () => {
  const cryptoUnits = loadModulesRegistry().sdkCompositions.crypto.contractUnits;
  const libraries = [
    { id: 'crypto', units: cryptoUnits, targets: { shared: 'ofsl_crypto_shared' } },
    { id: 'uri', units: ['uri'], targets: { shared: 'ofsl_uri_shared', static: 'ofsl_uri_static' } },
    { id: 'network_http', units: ['network_http'], targets: { shared: 'ofsl_network_http_shared' } },
    { id: 'network_server', units: ['network_server'], targets: { shared: 'ofsl_network_server_shared' } },
  ];
  const moduleNames = [...cryptoUnits, 'uri', 'network_http', 'network_server'];
  const defaultTargets = planNativeBuildTargets({
    moduleNames, libraries, enableNetworkNativeProviderMigration: true,
  });
  assert.ok(defaultTargets.includes('ofsl_network_http_cpp_test'));
  assert.ok(defaultTargets.includes('ofsl_uri_typed_test'));
  assert.ok(defaultTargets.includes('ofsl_crypto_baseline_test'));
  assert.ok(defaultTargets.includes('network_authorization_c_api'));

  const deliveryTargets = planNativeBuildTargets({
    moduleNames, libraries, enableNetworkNativeProviderMigration: true, deliveryOnly: true,
  });
  assert.deepEqual(deliveryTargets, [
    'ofsl_crypto_shared',
    'ofsl_uri_shared',
    'ofsl_uri_static',
    'ofsl_network_http_shared',
    'ofsl_network_server_shared',
    'ofsl_network_native_runtime',
  ]);
  assert.equal(
    deliveryTargets.some((target) => /_(?:cpp|typed|resource)_test$|_demo$|^(?:network_authorization_c_api|ofsl_crypto_baseline_test)$/u.test(target)),
    false,
  );

  // 纯能力/值计算网络单元不应拉入 ofsl_network_native_runtime
  assert.deepEqual(planNativeBuildTargets({
    moduleNames: ['network_capability', 'network_cidr'],
    libraries: [
      { id: 'network_capability', targets: { shared: 'ofsl_network_capability_shared' } },
      { id: 'network_cidr', targets: { shared: 'ofsl_network_cidr_shared' } },
    ],
    enableNetworkNativeProviderMigration: true,
    deliveryOnly: true,
  }), ['ofsl_network_capability_shared', 'ofsl_network_cidr_shared']);

  assert.deepEqual(planNativeGeneratorSteps({
    moduleNames: ['config', 'uri'],
    skipGenerate: true,
  }), []);
});

test('compactNativeLibraryCacheArgs 在超长单树参数下切为 CMake -C 预加载文件并保持列表语义', (t) => {
  const shortArgs = ['-S', import.meta.dirname, '-B', 'temp/b', '-DOFSL_MODULE=config', '-DOFSL_NATIVE_LIBRARY_IDS=config'];
  assert.deepEqual(compactNativeLibraryCacheArgs(shortArgs, resolve(import.meta.dirname, '../../temp/b')), shortArgs);

  const repoRoot = resolve(import.meta.dirname, '../..');
  const sandbox = mkdtempSync(resolve(repoRoot, 'temp', 'native-preload-cache-'));
  writeFileSync(resolve(sandbox, 'README.md'), 'CMake -C 预加载测试夹具，结束自动清理。\n');
  t.after(() => rmSync(sandbox, { recursive: true, force: true }));
  const longUnits = Array.from({ length: 260 }, (_, index) => `unit_${index}`);
  const longArgs = [
    '-S', sandbox,
    '-B', resolve(sandbox, 'build'),
    `-DOFSL_NATIVE_LIBRARY_IDS=${longUnits.join(';')}`,
    '-DOFSL_NATIVE_UNIT_foo-bar=evil',
    '-DOFSL_NATIVE_config_UNITS$x=evil',
    ...longUnits.map((unit) => `-DOFSL_NATIVE_${unit}_UNITS=${unit};extra_${unit}`),
    ...longUnits.map((unit) => `-DOFSL_NATIVE_${unit}_CONSUMER_TARGETS=OFSL::${unit};ofsl_${unit}_shared`),
    '-DOFSL_TARGET_WASM=OFF',
  ];
  const compacted = compactNativeLibraryCacheArgs(longArgs, resolve(sandbox, 'build'));
  if (process.platform === 'win32') {
    assert.equal(compacted[4], '-C');
    const preloadPath = compacted[5];
    assert.ok(preloadPath.endsWith('ofsl-native-plan-cache.cmake'));
    assert.ok(existsSync(preloadPath));
    const preloadSource = readFileSync(preloadPath, 'utf8');
    assert.equal(preloadSource.includes('foo-bar'), false, '非法连字符变量名不得写入 CMake 预加载文件');
    assert.equal(preloadSource.includes('UNITS$x'), false, '非法字符变量名不得写入 CMake 预加载文件');
    assert.equal(compacted.includes('-DOFSL_NATIVE_UNIT_foo-bar=evil'), true);
    assert.equal(compacted.includes('-DOFSL_NATIVE_config_UNITS$x=evil'), true);
    assert.equal(compacted.includes('-DOFSL_TARGET_WASM=OFF'), true);
    assert.equal(compacted.some((item) => /^-(?:DOFSL_NATIVE_LIBRARY_IDS|DOFSL_NATIVE_unit_)/u.test(item)), false);

    mkdirSync(resolve(sandbox, 'src'), { recursive: true });
    writeFileSync(resolve(sandbox, 'src', 'CMakeLists.txt'), [
      'cmake_minimum_required(VERSION 3.24)',
      'project(PreloadTest LANGUAGES NONE)',
      'list(LENGTH OFSL_NATIVE_LIBRARY_IDS _id_len)',
      'if(NOT _id_len EQUAL 260)',
      '  message(FATAL_ERROR "OFSL_NATIVE_LIBRARY_IDS length=${_id_len}")',
      'endif()',
      'if(NOT "${OFSL_NATIVE_unit_259_CONSUMER_TARGETS}" STREQUAL "OFSL::unit_259;ofsl_unit_259_shared")',
      '  message(FATAL_ERROR "unexpected consumer list: ${OFSL_NATIVE_unit_259_CONSUMER_TARGETS}")',
      'endif()',
    ].join('\n'));
    const run = runReleaseProcess(resolveCmakeTools().cmake, [
      '-S', resolve(sandbox, 'src'),
      '-B', resolve(sandbox, 'cmake-out'),
      '-C', preloadPath,
    ], { cwd: repoRoot });
    assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`);
  }
});

test('configureNative 在 cache 模块身份冲突时直接拒绝且不落盘预加载文件', (t) => {
  const repoRoot = resolve(import.meta.dirname, '../..');
  const sandbox = mkdtempSync(resolve(repoRoot, 'temp', 'native-cache-conflict-'));
  writeFileSync(resolve(sandbox, 'README.md'), 'CMake cache 拒绝覆盖顺序夹具，结束自动清理。\n');
  t.after(() => rmSync(sandbox, { recursive: true, force: true }));
  const nativeBuildDir = resolve(sandbox, 'native-build');
  mkdirSync(nativeBuildDir, { recursive: true });
  writeFileSync(resolve(nativeBuildDir, 'CMakeCache.txt'), 'OFSL_MODULE:STRING=other_module\n', 'utf8');
  const longArgs = Array.from({ length: 260 }, (_, index) => `-DOFSL_NATIVE_unit_${index}_UNITS=unit_${index}`);
  let invoked = 0;
  assert.throws(() => configureNative({
    cmakeTools: { cmake: '__unused__', ninja: null },
    nativeTools: null,
    nativeBuildDir,
    moduleNames: ['config'],
    sdkSurfaces: ['Config'],
    cmakeArguments: longArgs,
    enableNetworkNativeProviderMigration: false,
    deliveryOnly: true,
    libraries: [{ id: 'config', linkage: 'shared', units: ['config'] }],
    generatedRoot: resolve(sandbox, 'gen'),
    librariesRoot: resolve(sandbox, 'lib'),
    nativeConfiguration: null,
    executionEnvironment: {},
    outputBaseRoot: sandbox,
    mode: 'development',
    candidateId: null,
    outputTarget: process.platform === 'win32' ? 'windows-x64' : 'linux-x64',
  }, () => { invoked += 1; }), /Native CMake cache 与模块身份不一致，拒绝覆盖/u);
  assert.equal(invoked, 0);
  assert.equal(existsSync(resolve(nativeBuildDir, 'ofsl-native-plan-cache.cmake')), false);
});
