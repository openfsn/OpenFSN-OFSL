import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

import {
  assertNativeCmakeCacheConfiguration,
  assertNativeCmakeCacheToolchain,
  assertNativeCmakeConfigurationBinding,
  createNativeCmakeConfiguration,
  nativeBuildRequiresCleanFirst,
  parseNativeCmakeToolchainPaths,
} from '../../scripts/native/native-cmake-toolchain.mjs';
import { parseNativeCmakeToolchainPaths as parseNativeToolPaths, resolveVisualStudioVcvars } from '../../scripts/native/resolve-native-tools.mjs';

const professionalCompiler = 'C:/Program Files/Microsoft Visual Studio/2022/Professional/VC/Tools/MSVC/14.36.32532/bin/Hostx64/x64/cl.exe';
const professionalLinker = 'C:/Program Files/Microsoft Visual Studio/2022/Professional/VC/Tools/MSVC/14.36.32532/bin/Hostx64/x64/link.exe';
const nativeBuildDriver = readFileSync(resolve(import.meta.dirname, '../../scripts/native/build-module-native.mjs'), 'utf8');

test('Native 完整配置身份区分同版本安装、linker、CRT、configuration、generator和环境', () => {
  const options = {
    toolchain: { key: 'msvc-14.36.32532', compiler: professionalCompiler, linker: professionalLinker },
    nativeTools: { vcvars: 'fixture' }, cmakeTools: { cmake: 'C:/tools/cmake.exe', ninja: 'C:/tools/ninja.exe' }, environment: {},
  };
  const first = createNativeCmakeConfiguration(options);
  assert.equal(first.key, createNativeCmakeConfiguration(options).key);
  for (const changes of [
    { toolchain: { ...options.toolchain, compiler: professionalCompiler.replace('Professional', 'BuildTools') } },
    { toolchain: { ...options.toolchain, linker: professionalLinker.replace('Professional', 'BuildTools') } },
    { runtimeLibrary: 'MultiThreadedDLL' }, { configuration: 'Debug' },
    { cmakeTools: { cmake: 'C:/tools/cmake.exe', ninja: null } },
    { environment: { CL: '/DOTHER=1' } }, { environment: { WindowsSDKVersion: 'another-sdk' } },
    { environment: { INCLUDE: 'C:/custom/include' } }, { environment: { LIB: 'C:/custom/lib' } },
    { environment: { LIBPATH: 'C:/custom/libpath' } },
  ]) {
    assert.notEqual(createNativeCmakeConfiguration({ ...options, ...changes }).key, first.key);
  }
  assert.equal(createNativeCmakeConfiguration({ ...options, toolchain: {
    ...options.toolchain, compiler: professionalCompiler.toUpperCase().replaceAll('/', '\\'),
  } }).key, first.key, 'Windows路径大小写及分隔符不制造第二配置');
  assert.throws(() => createNativeCmakeConfiguration({ ...options, toolchain: { key: 'msvc-unknown' } }), /compiler\/linker/u);
  assert.throws(() => createNativeCmakeConfiguration({ ...options, architecture: 'unknown' }), /architecture/u);
});

test('Native配置缓存的key或输出根漂移必须在重配置前拒绝', () => {
  const toolchain = { compiler: professionalCompiler, linker: professionalLinker };
  const configuration = { key: 'config-current', configuration: 'Release', generator: 'Ninja', runtimeLibrary: 'MultiThreaded' };
  const nativeOutputRoot = 'D:/current/lib/native/.toolchains/config-current';
  const cache = [
    `CMAKE_C_COMPILER:FILEPATH=${professionalCompiler}`, `CMAKE_CXX_COMPILER:FILEPATH=${professionalCompiler}`,
    `CMAKE_LINKER:FILEPATH=${professionalLinker}`, 'CMAKE_GENERATOR:INTERNAL=Ninja',
    'CMAKE_BUILD_TYPE:STRING=Release', 'CMAKE_MSVC_RUNTIME_LIBRARY:STRING=MultiThreaded',
    `OFSL_NATIVE_CONFIGURATION_KEY:STRING=${configuration.key}`, `OFSL_NATIVE_OUTPUT_ROOT:PATH=${nativeOutputRoot}`,
  ].join('\n');
  const options = { cachePath: 'D:/cache/CMakeCache.txt', toolchain, configuration, nativeOutputRoot, exists: () => true, read: () => cache };
  assert.equal(assertNativeCmakeConfigurationBinding(options), true);
  for (const read of [
    () => cache.replace('OFSL_NATIVE_CONFIGURATION_KEY:STRING=config-current', 'OFSL_NATIVE_CONFIGURATION_KEY:STRING=config-old'),
    () => cache.replace(nativeOutputRoot, 'D:/old/lib/native'),
  ]) assert.throws(() => assertNativeCmakeConfigurationBinding({ ...options, read }), /configuration mismatch/u);
});

test('Professional MSVC toolchain 路径形成稳定 fresh-cache 身份', () => {
  assert.equal(parseNativeCmakeToolchainPaths, parseNativeToolPaths, 'CMake与vcvars会话必须使用唯一MSVC路径验证owner');
  const toolchain = parseNativeCmakeToolchainPaths([
    professionalCompiler,
    professionalLinker,
  ].join('\r\n'));
  assert.deepEqual(toolchain, {
    key: 'msvc-14.36.32532',
    compiler: professionalCompiler,
    linker: professionalLinker,
  });
});

test('Native toolchain 不得把 Professional vcvars 与同版本 BuildTools cl/link 混用', () => {
  const professionalVcvars = 'C:/Program Files/Microsoft Visual Studio/2022/Professional/VC/Auxiliary/Build/vcvars64.bat';
  const buildToolsCompiler = professionalCompiler.replace(
    'C:/Program Files/Microsoft Visual Studio/2022/Professional',
    'C:/Program Files (x86)/Microsoft Visual Studio/2022/BuildTools',
  );
  const buildToolsLinker = professionalLinker.replace(
    'C:/Program Files/Microsoft Visual Studio/2022/Professional',
    'C:/Program Files (x86)/Microsoft Visual Studio/2022/BuildTools',
  );
  assert.throws(() => parseNativeCmakeToolchainPaths(
    [buildToolsCompiler, buildToolsLinker].join('\r\n'),
    { vcvars: professionalVcvars },
  ), /vcvars|安装|toolchain|工具链/i);
});

test('已有 Native CMake cache 的 C/CXX/linker 与当前 Professional toolchain 不符时 fail-closed', () => {
  const toolchain = {
    key: 'msvc-14.36.32532',
    compiler: professionalCompiler,
    linker: professionalLinker,
  };
  const matchingCache = [
    `CMAKE_C_COMPILER:FILEPATH=${professionalCompiler}`,
    `CMAKE_CXX_COMPILER:FILEPATH=${professionalCompiler}`,
    `CMAKE_LINKER:FILEPATH=${professionalLinker}`,
  ].join('\n');
  assert.equal(assertNativeCmakeCacheToolchain({
    cachePath: 'C:/cache/CMakeCache.txt',
    toolchain,
    exists: () => true,
    read: () => matchingCache,
  }), true);

  assert.throws(() => assertNativeCmakeCacheToolchain({
    cachePath: 'C:/cache/CMakeCache.txt',
    toolchain,
    exists: () => true,
    read: () => matchingCache.replaceAll('Professional/VC/Tools/MSVC/14.36.32532', 'BuildTools/VC/Tools/MSVC/14.44.35207'),
  }), /mismatch|不匹配/i);
  assert.throws(() => assertNativeCmakeCacheToolchain({
    cachePath: 'C:/cache/missing/CMakeCache.txt',
    toolchain,
    exists: () => false,
    read: () => matchingCache,
  }), /cache|缓存|missing|缺失/i);
});

test('Native CMake cache 必须读回 generator/instance/toolset/runtime 与 Professional toolchain', () => {
  const toolchain = {
    key: 'msvc-14.36.32532',
    compiler: professionalCompiler,
    linker: professionalLinker,
  };
  const matchingCache = [
    'CMAKE_GENERATOR:INTERNAL=Ninja',
    'CMAKE_GENERATOR_INSTANCE:INTERNAL=',
    'CMAKE_GENERATOR_TOOLSET:INTERNAL=',
    `CMAKE_C_COMPILER:FILEPATH=${professionalCompiler}`,
    `CMAKE_CXX_COMPILER:FILEPATH=${professionalCompiler}`,
    `CMAKE_LINKER:FILEPATH=${professionalLinker}`,
    'CMAKE_MSVC_RUNTIME_LIBRARY:UNINITIALIZED=MultiThreaded',
  ].join('\n');
  assert.equal(assertNativeCmakeCacheConfiguration({
    cachePath: 'C:/cache/CMakeCache.txt',
    toolchain,
    generator: 'Ninja',
    generatorInstance: '',
    generatorToolset: '',
    runtimeLibrary: 'MultiThreaded',
    exists: () => true,
    read: () => matchingCache,
  }), true);
  assert.throws(() => assertNativeCmakeCacheConfiguration({
    cachePath: 'C:/cache/CMakeCache.txt',
    toolchain,
    generator: 'Ninja',
    generatorInstance: '',
    generatorToolset: '',
    runtimeLibrary: 'MultiThreaded',
    exists: () => true,
    read: () => matchingCache.replace('CMAKE_GENERATOR:INTERNAL=Ninja', 'CMAKE_GENERATOR:INTERNAL=Unix Makefiles'),
  }), /generator|配置|不匹配/i);
  assert.throws(() => assertNativeCmakeCacheConfiguration({
    cachePath: 'C:/cache/missing/CMakeCache.txt',
    toolchain,
    generator: 'Ninja',
    generatorInstance: '',
    generatorToolset: '',
    runtimeLibrary: 'MultiThreaded',
    exists: () => false,
    read: () => matchingCache,
  }), /cache|缓存|missing|缺失/i);
});

test('Native consumer 只接受显式 OFSL_VCVARS 或 exact Professional MSVC toolset', () => {
  const professional = 'C:/Program Files/Microsoft Visual Studio/2022/Professional/VC/Auxiliary/Build/vcvars64.bat';
  const buildTools = 'C:/Program Files (x86)/Microsoft Visual Studio/2022/BuildTools/VC/Auxiliary/Build/vcvars64.bat';
  const existing = (candidate) => {
    const normalized = candidate.replaceAll('\\', '/').toLowerCase();
    if (normalized === professional.toLowerCase() || normalized === buildTools.toLowerCase()) return true;
    return normalized.includes('/professional/vc/tools/msvc/14.36.32532/')
      || normalized.includes('/buildtools/vc/tools/msvc/14.44.35207/');
  };
  assert.deepEqual(resolveVisualStudioVcvars({
    env: { OFSL_VCVARS: professional },
    exists: existing,
    requiredToolset: '14.36.32532',
    requiredEdition: 'Professional',
  }), [resolve(professional)]);
  assert.deepEqual(resolveVisualStudioVcvars({
    env: { OFSL_VCVARS: 'C:/missing/vcvars64.bat' },
    exists: (candidate) => candidate.toLowerCase().endsWith('/buildtools/vc/auxiliary/build/vcvars64.bat'),
    requiredToolset: '14.36.32532',
    requiredEdition: 'Professional',
  }), []);
});

test('Windows Native driver 对 Crypto 等非 Network 模块同样强制 toolchain-keyed cache', () => {
  assert.match(nativeBuildDriver, /const nativeCmakeToolchain = process\.platform === 'win32'\s*\?/u);
  assert.doesNotMatch(nativeBuildDriver, /includesNetworkModule && process\.platform === 'win32'/u);
});

test('Windows Native 未验证隔离身份必须clean，已读回的独立输出允许真实增量', () => {
  const toolchain = { key: 'msvc-14.36.32532' };
  assert.equal(nativeBuildRequiresCleanFirst({ platform: 'win32', toolchain }), true);
  assert.equal(nativeBuildRequiresCleanFirst({ platform: 'linux', toolchain }), false);
  assert.equal(nativeBuildRequiresCleanFirst({ platform: 'win32', toolchain: null }), true);
  assert.equal(nativeBuildRequiresCleanFirst({ platform: 'win32', toolchain, isolatedOutputsVerified: true }), false);
  assert.equal(nativeBuildRequiresCleanFirst({ platform: 'win32', toolchain: null, isolatedOutputsVerified: true }), true);
  assert.match(nativeBuildDriver, /nativeBuildRequiresCleanFirst/u);
  assert.match(nativeBuildDriver, /rebuildSharedNativeOutputs/u);
  assert.match(nativeBuildDriver, /--clean-first/u);
});
