import { existsSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';

import { captureVcvarsEnvironment } from './run-with-vcvars.mjs';
import { parseNativeCmakeToolchainPaths } from './resolve-native-tools.mjs';
export { parseNativeCmakeToolchainPaths } from './resolve-native-tools.mjs';

export function nativeBuildRequiresCleanFirst({ platform = process.platform, toolchain, isolatedOutputsVerified = false } = {}) {
  return platform === 'win32' && !(typeof toolchain?.key === 'string'
    && toolchain.key.startsWith('msvc-') && isolatedOutputsVerified);
}

const NATIVE_ENVIRONMENT_FIELDS = [
  'VCToolsVersion', 'WindowsSDKVersion', 'WindowsSdkDir', 'UniversalCRTSdkDir', 'UCRTVersion',
  'CL', '_CL_', 'LINK', '_LINK_', 'CFLAGS', 'CXXFLAGS', 'LDFLAGS',
  'INCLUDE', 'LIB', 'LIBPATH',
];

export function resolvePosixCmakeBuildIdentity({ cmakeTools, generator, environment = process.env, spawn = spawnSync } = {}) {
  const fields = ['PATH', 'CC', 'CXX', 'CFLAGS', 'CXXFLAGS', 'LDFLAGS', 'AR', 'RANLIB',
    'CMAKE_GENERATOR', 'CMAKE_TOOLCHAIN_FILE'];
  const compilers = ['CC', 'CXX'].map((name, index) => {
    const command = environment[name] || (index === 0 ? 'cc' : 'c++');
    const pathResult = spawn('which', [command], { env: environment, encoding: 'utf8', shell: false, timeout: 10_000 });
    if (pathResult.error || pathResult.status !== 0 || !pathResult.stdout?.trim()) {
      throw new Error(`Native 编译器路径无法解析：${name}`);
    }
    const path = pathResult.stdout.trim().split(/\r?\n/u)[0];
    const versionResult = spawn(path, ['--version'], { env: environment, encoding: 'utf8', shell: false, timeout: 10_000 });
    if (versionResult.error || versionResult.status !== 0 || !versionResult.stdout?.trim()) {
      throw new Error(`Native 编译器版本无法读取：${name}`);
    }
    return { path, version: versionResult.stdout.trim().split(/\r?\n/u)[0] };
  });
  return Object.freeze({ cmake: cmakeTools.cmake, ninja: cmakeTools.ninja, generator, compilers,
    environment: Object.fromEntries(fields.map((name) => [name, environment[name] ?? ''])) });
}

export function createNativeCmakeConfiguration({
  toolchain, cmakeTools, nativeTools, architecture = 'x64', configuration = 'Release',
  runtimeLibrary = 'MultiThreaded$<$<CONFIG:Debug>:Debug>', environment = toolchain?.environment ?? process.env,
} = {}) {
  if (!toolchain?.key || !toolchain.compiler || !toolchain.linker) {
    throw new Error('Native 配置身份缺少 compiler/linker/toolchain');
  }
  if (architecture !== 'x64' || !['Debug', 'Release', 'RelWithDebInfo', 'MinSizeRel'].includes(configuration)) {
    throw new Error('Native 配置 architecture/configuration 无效');
  }
  if (!cmakeTools?.cmake || typeof runtimeLibrary !== 'string' || runtimeLibrary.length === 0) {
    throw new Error('Native 配置身份缺少 CMake/CRT');
  }
  const generator = cmakeTools.ninja ? 'Ninja' : nativeTools?.vcvars ? 'NMake Makefiles' : 'Visual Studio 17 2022';
  const identity = {
    toolchain: toolchain.key, compiler: normalizeWindowsPath(toolchain.compiler),
    linker: normalizeWindowsPath(toolchain.linker), architecture, configuration, runtimeLibrary, generator,
    cmake: normalizeWindowsPath(cmakeTools.cmake), makeProgram: cmakeTools.ninja ? normalizeWindowsPath(cmakeTools.ninja) : null,
    environment: Object.fromEntries(NATIVE_ENVIRONMENT_FIELDS.map((name) => [
      name, ['INCLUDE', 'LIB', 'LIBPATH'].includes(name)
        ? (environment[name] ?? '').split(';').map(normalizeWindowsPath).join(';')
        : environment[name] ?? '',
    ])),
  };
  const key = `config-${createHash('sha256').update(JSON.stringify(identity)).digest('hex').slice(0, 16)}`;
  return Object.freeze({ ...identity, key });
}

export function resolveNativeCmakeToolchain({
  vcvars, cwd, env = process.env, captureEnvironment = captureVcvarsEnvironment, spawn = spawnSync,
} = {}) {
  if (!vcvars || typeof cwd !== 'string' || !cwd) throw new Error('Native 工具链解析缺少 vcvars/cwd');
  const executionEnvironment = captureEnvironment({ vcvars, cwd, env });
  if (!executionEnvironment || typeof executionEnvironment !== 'object' || Array.isArray(executionEnvironment)
    || Object.values(executionEnvironment).some((value) => typeof value !== 'string')) {
    throw new Error('Native 工具链捕获环境无效');
  }
  const result = spawn('where.exe', ['cl.exe', 'link.exe'], {
    cwd, env: executionEnvironment, encoding: 'utf8', shell: false, windowsHide: true, timeout: 60_000,
  });
  if (result.error || result.status !== 0) {
    throw new Error(`Native 工具链路径解析失败（${result.error?.code ?? `exit ${result.status}`}）`);
  }
  const toolchain = parseNativeCmakeToolchainPaths(result.stdout, { vcvars });
  const resolved = {
    ...toolchain,
    environment: Object.fromEntries(NATIVE_ENVIRONMENT_FIELDS.map((name) => [
      name, Object.entries(executionEnvironment).find(([key]) => key.toUpperCase() === name.toUpperCase())?.[1] ?? '',
    ])),
  };
  // 完整环境仅供本次子进程调用，不进入配置身份、日志或 receipt 序列化。
  Object.defineProperty(resolved, 'executionEnvironment', { value: executionEnvironment, enumerable: false });
  return Object.freeze(resolved);
}

export function assertNativeCmakeCacheToolchain({
  cachePath,
  toolchain,
  exists = existsSync,
  read = readFileSync,
}) {
  if (!exists(cachePath)) throw new Error(`Native CMake cache missing: ${cachePath}`);
  const cache = read(cachePath, 'utf8');
  const expected = {
    CMAKE_C_COMPILER: toolchain.compiler,
    CMAKE_CXX_COMPILER: toolchain.compiler,
    CMAKE_LINKER: toolchain.linker,
  };
  for (const [key, path] of Object.entries(expected)) {
    const actual = readCmakeCachePath(cache, key);
    if (actual === null || !sameWindowsPath(actual, path)) {
      throw new Error(`Native CMake cache toolchain mismatch: ${key}`);
    }
  }
  return true;
}

export function assertNativeCmakeCacheConfiguration({
  cachePath,
  toolchain,
  generator,
  generatorInstance,
  generatorToolset,
  runtimeLibrary,
  configuration,
  configurationKey,
  nativeOutputRoot,
  exists = existsSync,
  read = readFileSync,
}) {
  if (!exists(cachePath)) throw new Error(`Native CMake cache missing: ${cachePath}`);
  const cache = read(cachePath, 'utf8');
  const expected = [
    ['CMAKE_GENERATOR', generator],
    ['CMAKE_GENERATOR_INSTANCE', generatorInstance],
    ['CMAKE_GENERATOR_TOOLSET', generatorToolset],
    ['CMAKE_MSVC_RUNTIME_LIBRARY', runtimeLibrary],
    ['CMAKE_BUILD_TYPE', configuration],
    ['OFSL_NATIVE_CONFIGURATION_KEY', configurationKey],
    ['OFSL_NATIVE_OUTPUT_ROOT', nativeOutputRoot],
  ];
  for (const [key, expectedValue] of expected) {
    if (expectedValue === undefined) continue;
    const actual = readCmakeCachePath(cache, key);
    if (actual === null || (key === 'OFSL_NATIVE_OUTPUT_ROOT' ? !sameWindowsPath(actual, expectedValue) : actual !== expectedValue)) {
      throw new Error(`Native CMake cache configuration mismatch: ${key}`);
    }
  }
  assertNativeCmakeCacheToolchain({ cachePath, toolchain, exists, read });
  return true;
}

export function assertNativeCmakeConfigurationBinding({ cachePath, toolchain, configuration, nativeOutputRoot, exists, read }) {
  return assertNativeCmakeCacheConfiguration({
    cachePath, toolchain, generator: configuration.generator,
    runtimeLibrary: configuration.runtimeLibrary,
    configuration: configuration.generator === 'Visual Studio 17 2022' ? undefined : configuration.configuration,
    configurationKey: configuration.key, nativeOutputRoot, exists, read,
  });
}

function normalizeWindowsPath(path) {
  return String(path).replaceAll('\\', '/').replace(/\/+$/u, '').toLowerCase();
}

function readCmakeCachePath(cache, key) {
  const match = cache.match(new RegExp(`^${key}:[^=]*=(.*)$`, 'mu'));
  return match ? match[1].trim() : null;
}

function sameWindowsPath(left, right) {
  return left.replaceAll('\\', '/').toLowerCase() === right.replaceAll('\\', '/').toLowerCase();
}
