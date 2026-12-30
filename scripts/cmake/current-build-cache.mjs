// 只读当前 producer 身份的 CMake 缓存；路径身份仍由唯一 BuildPlan 计算。
import { existsSync, lstatSync, readFileSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';
import { createModuleSetBuildPlan, resolveModuleSetCacheLayout } from './module-set-build-plan.mjs';
import { resolveCmakeTools } from './resolve-cmake-tools.mjs';
import { createPreferredEmscriptenEnvironment } from '../build/ofslBuildToolEnvironment.mjs';
import { resolveModuleBinaryUnit, resolveModuleProfile, resolveModuleSdkDependencyUnits } from '../generator/load-sdk-targets.mjs';
import { resolveOfslNativeOutputRoots } from '../lib/ofsl-output-layout.mjs';
import { resolveNativeArtifactTarget } from '../native/native-artifact-specs.mjs';
import { assertNativeCmakeConfigurationBinding, createNativeCmakeConfiguration,
  resolveNativeCmakeToolchain, resolvePosixCmakeBuildIdentity } from '../native/native-cmake-toolchain.mjs';
import { resolveNativeTools } from '../native/resolve-native-tools.mjs';

const samePath = (a, b) => process.platform === 'win32'
  ? resolve(a).replaceAll('\\', '/').toLowerCase() === resolve(b).replaceAll('\\', '/').toLowerCase()
  : resolve(a) === resolve(b);

function sameCompilerPath(actual, expected) {
  if (!isAbsolute(actual) || !isAbsolute(expected)) return false;
  if (samePath(actual, expected)) return true;
  try {
    return statSync(actual).isFile() && statSync(expected).isFile()
      && samePath(realpathSync(actual), realpathSync(expected));
  } catch {
    return false;
  }
}

function uniqueCacheValue(cache, key) {
  const matches = [...cache.matchAll(new RegExp(`^${key}:[^=\\r\\n]*=(.*)$`, 'gmu'))];
  if (matches.length > 1) throw new Error(`CMake cache 工具身份不一致：${key} 重复`);
  return matches.length ? matches[0][1].trim() : null;
}

function readNativeCompilerPath(cache, buildDir, key) {
  const cached = uniqueCacheValue(cache, key);
  if (cached !== null) return cached;
  const version = ['MAJOR', 'MINOR', 'PATCH'].map((part) => uniqueCacheValue(cache, `CMAKE_CACHE_${part}_VERSION`));
  if (version.some((part) => !part || !/^\d{1,4}$/u.test(part))) return null;
  const language = key === 'CMAKE_C_COMPILER' ? 'C' : 'CXX';
  const compilerFile = resolve(buildDir, 'CMakeFiles', version.join('.'), `CMake${language}Compiler.cmake`);
  if (!existsSync(compilerFile)) return null;
  assertRegularPath(compilerFile);
  const content = readFileSync(compilerFile, 'utf8');
  const declarations = [...content.matchAll(new RegExp(`^[ \\t]*[sS][eE][tT][ \\t]*\\([ \\t]*${key}(?=[ \\t\\)])[^\\r\\n]*$`, 'gmu'))];
  if (declarations.length !== 1) return null;
  const declaration = new RegExp(`^[ \\t]*[sS][eE][tT][ \\t]*\\([ \\t]*${key}[ \\t]+"([^"\\r\\n]+)"[ \\t]*\\)[ \\t]*$`, 'u');
  return declaration.exec(declarations[0][0])?.[1] ?? null;
}

export function resolveCurrentBuildBinding({ layout, lane, platform = process.platform, toolchain = null,
  resolveTools = resolveNativeTools, resolveToolchain = resolveNativeCmakeToolchain,
  resolveCmake = resolveCmakeTools, resolvePosixIdentity = resolvePosixCmakeBuildIdentity,
  resolvePreferredEmscripten = createPreferredEmscriptenEnvironment } = {}) {
  const root = layout.paths.sourceRoot;
  const cmakeTools = resolveCmake({ absolutePaths: true, allowRelativeOverrides: true });
  if (lane === 'wasm') {
    const preferred = resolvePreferredEmscripten({ root,
      sourceRepoRoot: process.env.OPENFSN_SOURCE_REPO_ROOT ?? root,
      ...(process.env.OPENFSN_MANAGED_TOOLS_ROOT ? { managedToolsRoot: process.env.OPENFSN_MANAGED_TOOLS_ROOT } : {}),
      environment: process.env });
    const binding = { actualTarget: 'web', ninja: cmakeTools.ninja, generator: cmakeTools.ninja ? 'Ninja' : platform === 'win32' ? 'NMake Makefiles' : null,
      toolchainKey: null, configurationKey: null };
    Object.defineProperties(binding, { environment: { value: preferred.env }, toolchain: { value: null }, configuration: { value: null },
      toolchainIdentity: { value: { ...preferred.toolchain, cmake: cmakeTools.cmake, ninja: cmakeTools.ninja,
        flags: Object.fromEntries(['CFLAGS', 'CXXFLAGS', 'LDFLAGS', 'EMCC_CFLAGS'].map((key) => [key, process.env[key] ?? ''])) } } });
    return binding;
  }
  if (lane !== 'native') throw new Error(`未知构建 lane：${lane}`);
  const nativeTools = resolveTools({ allowMissing: true });
  const selected = platform === 'win32' ? toolchain ?? resolveToolchain({ vcvars: nativeTools.vcvars, cwd: root }) : null;
  const generator = cmakeTools.ninja ? 'Ninja' : platform === 'win32'
    ? nativeTools?.vcvars ? 'NMake Makefiles' : 'Visual Studio 17 2022' : 'Unix Makefiles';
  const configuration = selected ? createNativeCmakeConfiguration({ toolchain: selected, cmakeTools, nativeTools }) : null;
  const binding = { actualTarget: resolveNativeArtifactTarget(platform).outputTarget, ninja: cmakeTools.ninja, generator,
    toolchainKey: selected?.key ?? null, configurationKey: configuration?.key ?? null };
  Object.defineProperties(binding, { toolchain: { value: selected }, configuration: { value: configuration },
    toolchainIdentity: { value: configuration ?? resolvePosixIdentity({ cmakeTools, generator, environment: process.env }) } });
  return binding;
}

export function readCurrentBuildCaches({ layout, lane, binding, modules: requiredModules = [] }) {
  const paths = layout.paths;
  if (paths.historicalReadOnly || !paths.outputTarget || !paths.outputBaseRoot || !paths.version) {
    throw new Error('缓存读取必须绑定当前版本及目标布局');
  }
  if (lane === 'native' && paths.outputTarget !== binding.actualTarget) return [];
  const { directory, keyLength, slot } = resolveModuleSetCacheLayout(layout, binding.actualTarget);
  if (!existsSync(directory)) return [];
  assertRegularPath(directory, true);
  const matches = [];
  const keyPattern = new RegExp(`${lane}-[a-f0-9]{${keyLength}}$`, 'u');
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const key = entry.name.match(keyPattern)?.[0];
    if (!entry.isDirectory() || !key || entry.name !== slot(key)) continue;
    const buildDir = resolve(directory, entry.name);
    const cachePath = resolve(buildDir, 'CMakeCache.txt');
    if (!existsSync(cachePath)) continue;
    assertRegularPath(cachePath);
    const cache = readFileSync(cachePath, 'utf8');
    const value = (name) => cache.match(new RegExp(`^${name}:[^=]*=(.*)$`, 'mu'))?.[1]?.trim();
    const modules = (value('OFSL_MODULES') || value('OFSL_MODULE') || '').split(';').filter(Boolean);
    if (!modules.length || (requiredModules.length && !requiredModules.some((unit) => modules.includes(unit)))) continue;
    const failures = [];
    const profiles = modules.map((unit) => resolveModuleProfile(unit, failures, { rootDir: paths.sourceRoot }));
    if (failures.length) continue;
    const sdkSurfaces = profiles.map((profile) => profile.sdkSurface);
    const sdkDependencyModules = resolveModuleSdkDependencyUnits(modules, { rootDir: paths.sourceRoot });
    const binaryUnits = modules.map((unit) => resolveModuleBinaryUnit(unit, { rootDir: paths.sourceRoot }));
    const plan = createModuleSetBuildPlan({ root: paths.sourceRoot, buildRoot: paths.build, lane, modules, binaryUnits,
      sdkSurfaces, sdkDependencyModules,
      generator: binding.generator, toolchainKey: binding.toolchainKey, configurationKey: binding.configurationKey,
      outputLayout: layout, actualTarget: binding.actualTarget, toolchainIdentity: binding.toolchainIdentity });
    if (!samePath(plan.buildDir, buildDir)) continue;
    const nativeRoot = lane === 'native'
      ? resolveOfslNativeOutputRoots(layout, { configurationKey: binding.configurationKey }).build
      : resolve(paths.libraries, 'native');
    const pathsToCheck = { CMAKE_HOME_DIRECTORY: paths.sourceRoot, OFSL_OUTPUT_BASE_ROOT: paths.outputBaseRoot,
      OFSL_GENERATED_OUTPUT_ROOT: paths.generated, OFSL_NATIVE_OUTPUT_ROOT: nativeRoot };
    for (const [key, expected] of Object.entries(pathsToCheck)) {
      if (!value(key) || !samePath(value(key), expected)) throw new Error(`CMake cache 路径身份不一致：${key}`);
    }
    const fields = { OFSL_OUTPUT_MODE: paths.mode, OFSL_CANDIDATE_ID: paths.candidateId ?? '',
      OFSL_OUTPUT_TARGET: paths.outputTarget, OFSL_TARGET_WASM: lane === 'wasm' ? 'ON' : 'OFF',
      [modules.length > 1 ? 'OFSL_SDK_SURFACES' : 'OFSL_SDK_SURFACE']: sdkSurfaces.join(';'),
      OFSL_SDK_DEPENDENCY_MODULES: sdkDependencyModules.join(';') };
    if (lane === 'native' && modules.some((unit) => unit.startsWith('network_'))) {
      fields.OFSL_ENABLE_NETWORK_NATIVE_PROVIDER_MIGRATION = 'ON';
    }
    if (binding.generator !== null) fields.CMAKE_GENERATOR = binding.generator;
    for (const [key, expected] of Object.entries(fields)) {
      if ((value(key) ?? '') !== expected) throw new Error(`CMake cache 配置身份不一致：${key}`);
    }
    const posixSingleConfig = lane === 'native' && binding.actualTarget !== 'windows-x64'
      && ['Ninja', 'Unix Makefiles'].includes(binding.generator)
      && Array.isArray(binding.toolchainIdentity?.compilers);
    if (posixSingleConfig && value('CMAKE_BUILD_TYPE') !== 'Release') continue;
    if (binding.configuration) {
      assertNativeCmakeConfigurationBinding({ cachePath, toolchain: binding.toolchain,
        configuration: binding.configuration, nativeOutputRoot: nativeRoot });
      const makeProgram = binding.configuration.makeProgram;
      if (makeProgram && (!value('CMAKE_MAKE_PROGRAM') || !samePath(value('CMAKE_MAKE_PROGRAM'), makeProgram))) {
        throw new Error('CMake cache 工具身份不一致：CMAKE_MAKE_PROGRAM');
      }
    }
    else {
      const identity = binding.toolchainIdentity;
      const toolPaths = lane === 'wasm'
        ? { CMAKE_C_COMPILER: identity.emcc, CMAKE_CXX_COMPILER: identity.emxx, CMAKE_TOOLCHAIN_FILE: identity.cmakePath }
        : { CMAKE_C_COMPILER: identity.compilers?.[0]?.path, CMAKE_CXX_COMPILER: identity.compilers?.[1]?.path };
      if (identity.ninja) toolPaths.CMAKE_MAKE_PROGRAM = identity.ninja;
      for (const [key, expected] of Object.entries(toolPaths)) {
        const actual = lane === 'native' && key !== 'CMAKE_MAKE_PROGRAM'
          ? readNativeCompilerPath(cache, buildDir, key) : value(key);
        const matches = lane === 'native' && key !== 'CMAKE_MAKE_PROGRAM'
          ? actual && expected && sameCompilerPath(actual, expected)
          : actual && expected && samePath(actual, expected);
        if (!matches) throw new Error(`CMake cache 工具身份不一致：${key}`);
      }
    }
    matches.push({ buildDir, cachePath, modules, nativeRoot });
  }
  return matches;
}

export function assertRegularPath(path, directory = false) {
  const stat = lstatSync(path);
  if ((directory ? !stat.isDirectory() : !stat.isFile()) || stat.isSymbolicLink()
      || !samePath(realpathSync(path), path)) throw new Error(`缓存输入必须是无链接的普通路径：${path}`);
}
