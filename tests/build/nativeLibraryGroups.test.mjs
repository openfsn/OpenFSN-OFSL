import assert from 'node:assert/strict';
import test from 'node:test';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { nativeBinaryArtifactSpecs, resolveNativeArtifactTarget } from '../../scripts/native/native-artifact-specs.mjs';
import { loadNativeLibraryFacts, loadNativeLibraryPlan } from '../../scripts/native/native-library-plan.mjs';
import * as nativeLibraryPlan from '../../scripts/native/native-library-plan.mjs';
import { getOfslNativeLibraryPlan, resolveOfslPackagePlan } from '../../scripts/lib/ofsl-package-plan.mjs';
import { resolveOfslOutputLayout } from '../../scripts/lib/ofsl-output-layout.mjs';
import { runGenerator } from '../../scripts/generator/generate-from-idl.mjs';
import { resolveNativeCppTestMain } from '../../scripts/native/build-module-native.mjs';
import { spawnSync } from 'node:child_process';
import { resolveCmakeTools } from '../../scripts/cmake/resolve-cmake-tools.mjs';
import { resolveNativeTools } from '../../scripts/native/resolve-native-tools.mjs';
import { runWithVcvars } from '../../scripts/native/run-with-vcvars.mjs';
import { quoteNativeCmdArg } from '../../scripts/native/build-module-native.mjs';

const rootDir = resolve(import.meta.dirname, '../..');
const nativeOutputTarget = resolveNativeArtifactTarget().outputTarget;
const readJson = (path) => JSON.parse(readFileSync(resolve(rootDir, path), 'utf8'));
const modulesRegistry = readJson('ofsl/registry/modules.json');
const supportPackages = Object.fromEntries(['runtime', 'consumer-kit'].map((name) => [name, readJson(`packages/ofsl-${name}/package.json`)]));
const config = readJson('openfsn.package.json');

test('POSIX 预检绑定显式 compiler/buildType，无法核实的 toolchain 在 probe 前拒绝', () => {
  assert.equal(typeof nativeLibraryPlan.readPosixNativeConfiguration, 'function');
  const calls = [];
  const configuration = nativeLibraryPlan.readPosixNativeConfiguration({ requestedCompiler: '/opt/clang/bin/clang++', buildType: 'Debug',
    environment: { CXX: '/wrong/c++' }, realpath: (path) => path, architecture: 'arm64',
    spawn: (command, args) => {
      calls.push({ command, args });
      return { status: 0, stderr: 'clang selected libc++', stdout: '' };
    } });
  assert.equal(configuration.compiler, '/opt/clang/bin/clang++');
  assert.equal(configuration.configuration, 'Debug');
  assert.equal(configuration.architecture, 'arm64');
  assert.equal(configuration.runtimeLibrary, 'clang selected libc++');
  assert.equal(calls[0].command, '/opt/clang/bin/clang++');
  const defaultCalls = [];
  const defaults = nativeLibraryPlan.readPosixNativeConfiguration({ environment: { CXX: 'selected-c++' }, realpath: (path) => path,
    spawn: (command, args) => {
      defaultCalls.push({ command, args });
      return command === 'which' ? { status: 0, stdout: '/usr/bin/selected-c++\n' }
        : { status: 0, stderr: 'selected libstdc++' };
    } });
  assert.deepEqual(defaultCalls[0], { command: 'which', args: ['selected-c++'] });
  assert.equal(defaultCalls[1].command, '/usr/bin/selected-c++');
  assert.equal(defaults.configuration, 'default');
  assert.throws(() => nativeLibraryPlan.readPosixNativeConfiguration({ toolchainFile: '/toolchains/cross.cmake',
    spawn: () => assert.fail('未核实 toolchain 不得探测另一 compiler') }), /CMAKE_TOOLCHAIN_FILE/u);
});

test('未选默认 unit 的辅助 target 也在所有库组生成前保留', () => {
  const configured = structuredClone(config);
  configured.extensions['openfsn.ofsl'].options.native = {
    defaultLinkage: 'shared', libraryGroups: [{ id: 'logger_cpp_test', packages: ['unit:numeric'] }],
  };
  assert.throws(() => loadNativeLibraryPlan({ rootDir, config: configured, modulesRegistry, supportPackages, moduleNames: ['numeric'] }),
    /OFSL_NATIVE_TARGET_CONFLICT/u);
});

test('URI Native 候选按同一包配置声明 both library group 且事实闭包没有 libuv', () => {
  const uriGroups = config.extensions['openfsn.ofsl'].options.native?.libraryGroups;
  const uriGroup = uriGroups?.find((group) => group.id === 'uri');
  assert.ok(uriGroup, '产品配置必须声明 URI Native library group');
  assert.deepEqual(uriGroup, { id: 'uri', packages: ['unit:uri'], linkage: 'both' });

  const nativeFacts = loadNativeLibraryFacts({ rootDir, config, modulesRegistry });
  const uriFacts = nativeFacts.units.uri;
  assert.ok(uriFacts, 'URI library group 必须进入正式 Native 源事实读取');
  assert.ok(!uriFacts.externalLibraries.includes('ofsl_libuv'), 'URI Native facts 不得包含 libuv');
  const uriSources = [...uriFacts.sourceOwners, ...uriFacts.sharedCore].map((item) => item.source);
  const runtimeSources = uriSources.filter((source) => source.includes('/cpp/runtime/'));
  assert.ok(!runtimeSources.some((source) => source.endsWith('/ofsn_async_executor.cpp')));
  for (const source of ['/ofsn_authority.cpp', '/ofsn_context.cpp', '/ofsn_runtime.cpp',
    '/filesystem_provider.cpp', '/filesystem_provider_linux.cpp',
    '/filesystem_provider_windows.cpp', '/filesystem_provider_wasm.cpp']) {
    assert.ok(uriSources.some((path) => path.endsWith(source)), `URI Native facts 必须保留 ${source}`);
  }

  const plan = loadNativeLibraryPlan({ rootDir, config, modulesRegistry, supportPackages, nativeFacts, moduleNames: ['uri'] });
  assert.equal(plan.libraries.length, 1);
  assert.equal(plan.libraries[0].id, 'uri');
  assert.deepEqual(plan.libraries[0].units, ['uri']);
  assert.equal(plan.libraries[0].linkage, 'both');
});

test('直接 cmake --build 在原配置改变后重跑全组预检并更新库类型', (t) => {
  const tools = resolveCmakeTools();
  if (!tools.ninja) return t.skip('此配置监听夹具需要现有 Ninja');
  const parent = resolve(rootDir, 'temp/p42-i2-native-preflight-review-20261017');
  mkdirSync(parent, { recursive: true });
  const readme = resolve(parent, 'README.md');
  if (!existsSync(readme)) writeFileSync(readme, 'Plan0042 I2 Native 独审修复专属夹具与红绿日志；保留原证据，不包含外部链接。\n');
  const source = mkdtempSync(resolve(parent, 'config-watch-'));
  t.after(() => rmSync(source, { recursive: true, force: true }));
  writeFileSync(resolve(source, 'README.md'), '原始 root CMake 配置监听夹具，仅构建无编译自定义目标验证重建图。\n');
  for (const path of ['CMakeLists.txt', 'package.json', 'scripts', 'cmake', 'cpp', 'ofsl/registry', 'ofsl/idl', 'ofsl/schema', 'generator/src', 'generator/templates',
    'third_party/botan', 'third_party/libuv', 'third_party/CMakeLists.txt',
    'packages/package-config/src', 'packages/package-config/package.json', 'packages/codegen-kit/src', 'packages/codegen-kit/package.json',
    'packages/ofsl-runtime/package.json', 'packages/ofsl-consumer-kit/package.json']) {
    cpSync(resolve(rootDir, path), resolve(source, path), { recursive: true, filter: (entry) => !entry.includes('node_modules') && !entry.endsWith('/temp') });
  }
  const cmakeFile = resolve(source, 'CMakeLists.txt');
  writeFileSync(cmakeFile, `${readFileSync(cmakeFile, 'utf8')}\nadd_custom_target(ofsl_config_watch COMMAND "\${CMAKE_COMMAND}" -E echo "OFSL_CONFIG_WATCH_EXECUTED 配置监听已执行")\n`);
  const configured = structuredClone(config);
  const options = configured.extensions['openfsn.ofsl'].options;
  options.native = { defaultLinkage: 'shared', libraryGroups: [] };
  const configFile = resolve(source, 'openfsn.package.json');
  const writeConfig = () => writeFileSync(configFile, `${JSON.stringify(configured, null, 2)}\n`);
  writeConfig();
  const generated = spawnSync(process.execPath, [resolve(source, 'scripts/generator/generate-from-idl.mjs'), '--modules', 'numeric',
    '--out-dir', source, '--mode', 'development', '--output-target', nativeOutputTarget], { cwd: source, encoding: 'utf8', timeout: 60_000, maxBuffer: 1024 * 1024 });
  assert.equal(generated.status, 0, generated.stderr);
  const nativeTools = resolveNativeTools({ allowMissing: true });
  const buildDir = resolve(source, 'build');
  const invoke = (args) => {
    try {
      return process.platform === 'win32'
        ? runWithVcvars({ vcvars: nativeTools.vcvars, cwd: source, timeout: 180_000,
          commands: [[tools.cmake, ...args].map(quoteNativeCmdArg).join(' ')], label: 'Native 配置变更监听' })
        : spawnSync(tools.cmake, args, { cwd: source, encoding: 'utf8', timeout: 60_000, maxBuffer: 1024 * 1024 });
    } catch (error) {
      return { status: 1, stdout: '', stderr: error.message };
    }
  };
  const first = invoke(['-S', source, '-B', buildDir, '-G', 'Ninja', `-DCMAKE_MAKE_PROGRAM=${tools.ninja}`, '-DCMAKE_BUILD_TYPE=Release',
    '-DOFSL_MODULE=numeric', '-DOFSL_ENABLE_BOTAN=ON']);
  assert.match(first.stdout, /Generating done/u, first.stderr);
  options.native.defaultLinkage = 'static';
  writeConfig();
  const rebuilt = invoke(['--build', buildDir, '--target', 'ofsl_config_watch']);
  assert.match(rebuilt.stdout, /Re-running CMake/u, `${rebuilt.stdout}\n${rebuilt.stderr}`);
  assert.match(readFileSync(resolve(buildDir, 'build.ninja'), 'utf8'), /build ofsl_numeric_static:/u);
  const planModule = resolve(source, 'scripts/lib/ofsl-package-plan-native.mjs');
  const planSource = readFileSync(planModule, 'utf8');
  writeFileSync(planModule, `${planSource}\nthrow new Error('OFSL_PLAN_INPUT_CHANGED 计划输入变更已重新预检');\n`);
  const planChanged = invoke(['--build', buildDir, '--target', 'ofsl_config_watch']);
  assert.notEqual(planChanged.status, 0);
  assert.match(`${planChanged.stdout}\n${planChanged.stderr}`, /OFSL_PLAN_INPUT_CHANGED/u);
  assert.doesNotMatch(planChanged.stdout, /OFSL_CONFIG_WATCH_EXECUTED/u);
  writeFileSync(planModule, planSource);
  options.native.defaultLinkage = 'shared';
  options.native.libraryGroups = [{ id: 'logger_cpp_test', packages: ['unit:numeric'] }];
  writeConfig();
  const invalid = invoke(['--build', buildDir, '--target', 'ofsl_config_watch']);
  assert.notEqual(invalid.status, 0);
  assert.match(`${invalid.stdout}\n${invalid.stderr}`, /OFSL_NATIVE_TARGET_CONFLICT/u);
  assert.doesNotMatch(invalid.stdout, /OFSL_CONFIG_WATCH_EXECUTED/u);
});

test('默认 Native 每 unit 只产生一个共享 Core 库与平台配套', () => {
  const specs = nativeBinaryArtifactSpecs({ unit: 'logger', platform: 'win32', arch: 'x64' });
  assert.deepEqual(specs.map((item) => item.role), ['shared-library', 'import-library', 'cpp-sdk-static-library']);
});

test('显式 static 与 both 完整保留用户请求的 Core 库类型', () => {
  const roles = (linkage) => nativeBinaryArtifactSpecs({ unit: 'logger', platform: 'linux', arch: 'x64', linkage }).map((item) => item.role);
  assert.deepEqual(roles('static'), ['static-library', 'runtime-static-library', 'cpp-sdk-static-library']);
  assert.deepEqual(roles('both'), ['shared-library', 'static-library', 'runtime-static-library', 'cpp-sdk-static-library']);
});

test('真实 CMake 源事实保留 logger 的 binary 归属，合法跨版本合库只投影一个真实库', () => {
  const configured = structuredClone(config);
  Object.assign(configured.extensions['openfsn.ofsl'].options, {
    packages: { 'unit:logger': { version: '3.1.0' }, 'unit:numeric': { version: '2.7.0' } },
    native: { defaultLinkage: 'shared', libraryGroups: [{ id: 'logging_numbers', packages: ['unit:logger', 'unit:numeric'] }] },
  });
  const nativeFacts = loadNativeLibraryFacts({ rootDir, config: configured, modulesRegistry });
  assert.ok(nativeFacts.units.logger.sharedCore.some((item) => item.owner === 'binary' && item.source.endsWith('/binary_core.cpp')));
  assert.ok(nativeFacts.units.logger.sourceOwners.some((item) => item.owner === 'logger' && item.source.endsWith('/logger_core.cpp')));
  const plan = loadNativeLibraryPlan({ rootDir, config: configured, modulesRegistry, supportPackages, nativeFacts, moduleNames: ['logger'] });
  assert.deepEqual(plan.moduleNames, ['logger', 'numeric']);
  assert.equal(plan.libraries.length, 1);
  assert.deepEqual(plan.libraries[0].memberVersions, { logger: '3.1.0', numeric: '2.7.0' });
  assert.equal(plan.libraries[0].sharedCore.filter((item) => item.source.endsWith('/ofsn_runtime.cpp')).length, 1);
  assert.deepEqual(getOfslNativeLibraryPlan(plan.packagePlan, ['support:runtime']), []);
  assert.ok(getOfslNativeLibraryPlan(plan.packagePlan, ['composition:ofstd']).includes(plan.libraries[0]));
  const owners = structuredClone(nativeFacts);
  owners.units.numeric.sourceOwners.push({ ...owners.units.logger.sourceOwners[0], owner: 'numeric' });
  const invalid = resolveOfslPackagePlan({ config: configured, modulesRegistry, supportPackages, nativeFacts: owners });
  assert.equal(invalid.valid, false);
  assert.ok(invalid.diagnostics.some((item) => item.code === 'OFSL_NATIVE_SOURCE_OWNER_CONFLICT'));
});

test('未选错误组与重复、unknown、Windows target 大小写冲突均拒绝且不改变受管文件', (t) => {
  const parent = resolve(rootDir, 'temp/p42-i2-native-groups-20261017');
  mkdirSync(parent, { recursive: true });
  const sandbox = mkdtempSync(resolve(parent, 'preflight-'));
  t.after(() => rmSync(sandbox, { recursive: true, force: true }));
  writeFileSync(resolve(sandbox, 'README.md'), 'Native 全组预检零写断言专属夹具。\n');
  const file = resolve(sandbox, 'managed.json');
  writeFileSync(file, '{"previous":true}\n');
  const before = { bytes: readFileSync(file), time: statSync(file).mtimeMs };
  const groups = [
    [{ id: 'wrong', packages: ['unit:missing'] }],
    [{ id: 'wrong', packages: ['unit:numeric', 'unit:numeric'] }],
    [{ id: 'numeric', packages: ['unit:binary'] }],
    [{ id: 'Duplicate', packages: ['unit:binary'] }, { id: 'duplicate', packages: ['unit:numeric'] }],
  ];
  for (const libraryGroups of groups) {
    const configured = structuredClone(config);
    configured.extensions['openfsn.ofsl'].options.native = { defaultLinkage: 'shared', libraryGroups };
    assert.throws(() => loadNativeLibraryPlan({ rootDir, config: configured, modulesRegistry, supportPackages,
      nativeFacts: {}, moduleNames: ['logger'] }), /预检/u);
    assert.deepEqual(readFileSync(file), before.bytes);
    assert.equal(statSync(file).mtimeMs, before.time);
  }
});

test('logger shared 只使用公开生成 consumer，显式static保留原内部harness', (t) => {
  const parent = resolve(rootDir, 'temp/p42-i2-native-groups-20261017');
  mkdirSync(parent, { recursive: true });
  const generated = mkdtempSync(resolve(parent, 'harness-'));
  t.after(() => rmSync(generated, { recursive: true, force: true }));
  writeFileSync(resolve(generated, 'README.md'), 'Logger Native 公开 consumer 与私有 focused harness 选择夹具。\n');
  const shared = [{ units: ['logger'], linkage: 'shared' }];
  assert.throws(() => resolveNativeCppTestMain('logger', generated, shared), /缺少生成/u);
  mkdirSync(resolve(generated, 'cpp_sdk/logger'), { recursive: true });
  const matrix = resolve(generated, 'cpp_sdk/logger/MatrixMain.cpp');
  writeFileSync(matrix, 'int main() { return 0; }\n');
  assert.equal(resolveNativeCppTestMain('logger', generated, shared), matrix);
  for (const linkage of ['static', 'both']) assert.equal(resolveNativeCppTestMain('logger', generated,
    [{ units: ['logger'], linkage }]), resolve(rootDir, 'tests/logger/native/cpp_main.cpp'));
});

test('原始 CMake 入口拒绝伪造的派生库 IDs，必须先经过原包计划', (t) => {
  const parent = resolve(rootDir, 'temp/p42-i2-native-groups-20261017');
  mkdirSync(parent, { recursive: true });
  const sandbox = mkdtempSync(resolve(parent, 'cmake-preflight-'));
  t.after(() => rmSync(sandbox, { recursive: true, force: true }));
  writeFileSync(resolve(sandbox, 'README.md'), '原始 CMake 完整预检负例，禁止借伪造派生参数绕过包计划。\n');
  const result = spawnSync(resolveCmakeTools().cmake, ['-S', rootDir, '-B', resolve(sandbox, 'b'),
    '-DOFSL_MODULE=logger', `-DOFSL_OUTPUT_BASE_ROOT=${sandbox}`, '-DOFSL_NATIVE_LIBRARY_IDS=forged'],
  { encoding: 'utf8', timeout: 60_000, maxBuffer: 1024 * 1024 });
  assert.notEqual(result.status, 0);
  assert.match(`${result.stdout}\n${result.stderr}`, /Native 库派生参数不一致：OFSL_NATIVE_LIBRARY_IDS/u);
});

test('原始 CMake 按 sourceRoot 配置预检未选错误组，并成功建立合法跨版本合库', (t) => {
  const parent = resolve(rootDir, 'temp/p42-i2-native-groups-20261017');
  mkdirSync(parent, { recursive: true });
  const source = mkdtempSync(resolve(parent, 'source-'));
  t.after(() => rmSync(source, { recursive: true, force: true }));
  writeFileSync(resolve(source, 'README.md'), '原始 CMake sourceRoot 合库配置夹具；独立复制受测源码，无外部链接，不修改当前 checkout 配置。\n');
  for (const path of ['CMakeLists.txt', 'package.json', 'scripts', 'cmake', 'cpp', 'ofsl/registry', 'ofsl/idl', 'ofsl/schema', 'generator/src', 'generator/templates',
    'third_party/botan', 'third_party/libuv', 'third_party/CMakeLists.txt',
    'packages/package-config/src', 'packages/package-config/package.json', 'packages/codegen-kit/src', 'packages/codegen-kit/package.json',
    'packages/ofsl-runtime/package.json', 'packages/ofsl-consumer-kit/package.json']) {
    cpSync(resolve(rootDir, path), resolve(source, path), { recursive: true, filter: (entry) => !entry.includes('node_modules') && !entry.endsWith('/temp') });
  }
  const configured = structuredClone(config);
  const options = configured.extensions['openfsn.ofsl'].options;
  options.packages = { 'unit:logger': { version: '3.1.0' }, 'unit:numeric': { version: '2.7.0' } };
  options.native = { defaultLinkage: 'shared', libraryGroups: [
    { id: 'logging_numbers', packages: ['unit:logger', 'unit:numeric'] },
    { id: 'runtime', packages: ['unit:binary'] },
  ] };
  const configFile = resolve(source, 'openfsn.package.json');
  writeFileSync(configFile, `${JSON.stringify(configured, null, 2)}\n`);
  const managed = resolve(source, 'dist/development/2.0.0/generated');
  mkdirSync(managed, { recursive: true });
  const sentinel = resolve(managed, 'previous.json');
  writeFileSync(sentinel, '{"previous":true}\n');
  const before = { bytes: readFileSync(sentinel), time: statSync(sentinel).mtimeMs };
  const tools = resolveCmakeTools();
  const invalid = spawnSync(tools.cmake, ['-S', source, '-B', resolve(source, 'bad'), '-DOFSL_MODULE=logger'],
    { encoding: 'utf8', timeout: 60_000, maxBuffer: 1024 * 1024 });
  assert.notEqual(invalid.status, 0);
  assert.match(`${invalid.stdout}\n${invalid.stderr}`, /OFSL_NATIVE_TARGET_CONFLICT/u);
  assert.doesNotMatch(`${invalid.stdout}\n${invalid.stderr}`, /compiler identification/u);
  assert.deepEqual(readFileSync(sentinel), before.bytes);
  assert.equal(statSync(sentinel).mtimeMs, before.time);

  options.native.libraryGroups.pop();
  options.profiles.push('logging_numbers');
  options.packages['composition:logging_numbers'] = { version: '1.0.0' };
  writeFileSync(configFile, `${JSON.stringify(configured, null, 2)}\n`);
  const tempRegistry = structuredClone(modulesRegistry);
  tempRegistry.activeProfiles.push('logging_numbers');
  tempRegistry.sdkCompositions.logging_numbers = {
    sdkSurface: 'LoggingNumbers',
    contractUnits: ['logger', 'numeric'],
    sdkTargets: ['ts', 'cpp_sdk'],
    packageName: '@openfsn/ofsl-logging-numbers',
    identity: {
      kind: 'sdk_composition',
      name: 'logging_numbers',
      packageName: '@openfsn/ofsl-logging-numbers',
    },
    matrix: { tier1: ['wasm', 'cpp'], tier2: [], suites: ['logger', 'numeric'], vectorCoverage: 'not_applicable' },
  };
  writeFileSync(resolve(source, 'ofsl/registry/modules.json'), `${JSON.stringify(tempRegistry, null, 2)}\n`);
  // 使用独立夹具生成资产，不消费其他 checkout 的旧 DEF 或 SDK manifest。
  const generated = spawnSync(process.execPath, [resolve(source, 'scripts/generator/generate-from-idl.mjs'), '--modules', 'logger,numeric',
    '--out-dir', source, '--mode', 'development', '--output-target', nativeOutputTarget], { cwd: source, encoding: 'utf8', timeout: 60_000, maxBuffer: 1024 * 1024 });
  assert.equal(generated.status, 0, generated.stderr);
  const nativeTools = resolveNativeTools({ allowMissing: true });
  const args = ['-S', source, '-B', resolve(source, 'good'), '-DOFSL_MODULE=logger',
    '-DOFSL_ENABLE_BOTAN=ON',
    ...(tools.ninja ? ['-G', 'Ninja', `-DCMAKE_MAKE_PROGRAM=${tools.ninja}`, '-DCMAKE_BUILD_TYPE=Release'] : [])];
  const command = [tools.cmake, ...args].map(quoteNativeCmdArg).join(' ');
  const result = process.platform === 'win32'
    ? runWithVcvars({ vcvars: nativeTools.vcvars, cwd: source, timeout: 180_000, commands: [command], label: 'Native sourceRoot 合库配置' })
    : spawnSync(tools.cmake, args, { cwd: source, encoding: 'utf8', timeout: 60_000 });
  assert.match(result.stdout, /Generating done/u);
  const goodBuildDir = resolve(source, 'good');
  const readOptionalBotanBuildDir = (buildDir) => {
    const cache = readFileSync(resolve(buildDir, 'CMakeCache.txt'), 'utf8');
    const match = cache.match(/^OFSL_BOTAN_BUILD_DIR:PATH=(.+)$/mu);
    return match ? match[1].trim().replaceAll('\\', '/') : null;
  };
  assert.ok(existsSync(resolve(goodBuildDir, 'CMakeCache.txt')));
  assert.equal(readOptionalBotanBuildDir(goodBuildDir), null, '非 crypto 模块 logger 不得构建或依赖 Botan');
  if (tools.ninja && existsSync(resolve(goodBuildDir, 'build.ninja'))) {
    assert.doesNotMatch(readFileSync(resolve(goodBuildDir, 'build.ninja'), 'utf8'), /botan/u, 'logger build.ninja 不得包含 Botan 依赖');
  }

  // 验证 crypto_primitives 仍正确隔离构建 Botan 到独立配置输出目录（沿用既有受控参数数组）。
  const cryptoLayout = resolveOfslOutputLayout({ sourceRoot: source, outputBaseRoot: source, mode: 'development', outputTarget: nativeOutputTarget });
  const cryptoGen = runGenerator({ moduleName: 'crypto_primitives', outputRoot: source, generatedRoot: cryptoLayout.paths.generated, mode: 'development', outputTarget: nativeOutputTarget });
  assert.deepEqual(cryptoGen.failures, []);
  const alternateArgs = [...args];
  alternateArgs[3] = resolve(source, 'crypto-a');
  alternateArgs[4] = '-DOFSL_MODULE=crypto_primitives';
  const alternateCommand = [tools.cmake, ...alternateArgs].map(quoteNativeCmdArg).join(' ');
  const alternate = process.platform === 'win32'
    ? runWithVcvars({ vcvars: nativeTools.vcvars, cwd: source, timeout: 180_000, commands: [alternateCommand], label: 'Native Botan 输出隔离配置' })
    : spawnSync(tools.cmake, alternateArgs, { cwd: source, encoding: 'utf8', timeout: 60_000 });
  assert.match(alternate.stdout, /Generating done/u);
  const cryptoBotanDir = readOptionalBotanBuildDir(resolve(source, 'crypto-a'));
  assert.ok(cryptoBotanDir, 'crypto CMakeCache 缺少 Botan 输出目录');
  assert.match(cryptoBotanDir, /\/dist\/[^/]+\/dev-[^/]+\/build\/[a-f0-9]{16}\/third_party\/botan$/u);
  if (process.platform === 'win32' && tools.ninja) {
    const aggregateDef = resolve(source, 'good/ofsl_logging_numbers.def');
    assert.doesNotMatch(readFileSync(aggregateDef, 'utf8'), /ofsn_log_set_sink/u);
    const goodCache = readFileSync(resolve(goodBuildDir, 'CMakeCache.txt'), 'utf8');
    const generatedRootMatch = goodCache.match(/^OFSL_GENERATED_OUTPUT_ROOT:PATH=(.+)$/mu);
    assert.ok(generatedRootMatch, 'good CMakeCache 缺少 OFSL_GENERATED_OUTPUT_ROOT');
    const unitDef = resolve(generatedRootMatch[1].trim(), 'cpp/logger/ofsn_logger.def');
    writeFileSync(unitDef, `${readFileSync(unitDef, 'utf8')}  ofsn_log_set_sink\n`);
    const buildArgs = ['--build', resolve(source, 'good'), '--target', 'ofsl_logging_numbers', '--parallel'];
    const buildResult = runWithVcvars({ vcvars: nativeTools.vcvars, cwd: source, timeout: 180_000,
      commands: [[tools.cmake, ...buildArgs].map(quoteNativeCmdArg).join(' ')], label: 'Native DEF 增量重聚合' });
    assert.match(buildResult.stdout, /Re-running CMake/u);
    assert.match(readFileSync(aggregateDef, 'utf8'), /ofsn_log_set_sink/u);
  }
});
