// C++ 插桩构建公共库：被 coverage-cpp / sanitizer-cpp gate 共享。
// 职责：用 clang++ 把同一份 C++ Core + C API glue + C++ SDK 驱动按给定插桩标志编译为目标对象，
// 再在 windows-msvc 目标下经 vcvars + link.exe 链接 MSVC 自带 compiler-rt 运行时（非 Windows 直接用 clang++ 链接），
// 产出可运行的插桩测试二进制。各 gate 只表达「用什么插桩标志 / 链接哪个运行时」，编译链接细节统一收敛在此。
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { repoRoot } from './release-utils.mjs';
import { assertRegularPath, readCurrentBuildCaches, resolveCurrentBuildBinding } from '../../cmake/current-build-cache.mjs';
import { resolveCmakeTools } from '../../cmake/resolve-cmake-tools.mjs';
import { listUnitsByBinaryUnit, loadModulesRegistry, resolveModuleBinaryUnit, resolveModuleProfile } from '../../generator/load-sdk-targets.mjs';
import { resolveNativeRuntimeCatalog } from '../../generator/lib/native-runtime-catalog.mjs';
import { resolveNativeCmakeToolchain } from '../../native/native-cmake-toolchain.mjs';
import { resolveNativeTools } from '../../native/resolve-native-tools.mjs';
import { DEFAULT_NATIVE_CMAKE_BUILD_TIMEOUT_MS } from '../../native/native-build-timeout.mjs';
import { runWithVcvars } from '../../native/run-with-vcvars.mjs';
import { assertOwnedDirectoryTree } from '../../fs/assert-owned-path.mjs';
import { requireCppSdkSourcePlan } from '../../sdk/materialize-delivery-inventory.mjs';
import { resolveReleaseArtifactPath, resolveReleaseOutputLayout } from './ofsl-release-layout.mjs';

// 与 CMakeLists.txt / cmake/ofsl-module-targets.cmake / cmake/ofsl-native-plan.cmake 保持同源闭包。
const NON_CRYPTO_BOTAN_UNITS = Object.freeze([
  'storage',
  'device_identity',
  'device_biometrics',
  'hardware_keystore',
]);
const CRYPTO_PRIMITIVES_HEADER_DEPENDENTS = Object.freeze(new Set([
  'storage',
  'crypto_symmetric',
  'crypto_asymmetric',
  'crypto_otp',
  'crypto_jose',
]));

function deriveBotanUnits() {
  const registry = loadModulesRegistry({ rootDir: repoRoot });
  const cryptoUnits = Object.keys(registry.modules ?? {}).filter((unit) => unit.startsWith('crypto_'));
  return Object.freeze(new Set([...cryptoUnits, ...NON_CRYPTO_BOTAN_UNITS]));
}

const MEMORY_DEPENDENTS = Object.freeze(new Set(['collections', 'synchronization', 'execution']));
const BINARY_DEPENDENTS = Object.freeze(new Set([
  'crypto_primitives',
  'crypto_symmetric',
  'crypto_asymmetric',
  'crypto_otp',
  'crypto_jose',
  'language',
  'logger',
  'storage',
]));
const BOTAN_UNITS = deriveBotanUnits();
// 对齐 Native Runtime 源闭包（含 ofsn_debug.cpp）；直接编译沿用 catalog.hpp 的 inline 模式。
const FILESYSTEM_RUNTIME_SOURCES = Object.freeze([
  'cpp/runtime/ofsn_authority.cpp',
  'cpp/runtime/ofsn_authority_database.cpp',
  'cpp/runtime/ofsn_policy.cpp',
  'cpp/runtime/ofsn_policy_database.cpp',
  'cpp/runtime/ofsn_policy_json.cpp',
  'cpp/runtime/ofsn_policy_model.cpp',
  'cpp/runtime/ofsn_platform_policy.cpp',
  'cpp/runtime/ofsn_policy_host.cpp',
  'cpp/pal/filesystem/filesystem_provider.cpp',
  'cpp/pal/filesystem/filesystem_provider_linux.cpp',
  'cpp/pal/filesystem/filesystem_provider_macos.cpp',
  'cpp/pal/filesystem/filesystem_provider_windows.cpp',
  'cpp/pal/filesystem/filesystem_provider_wasm.cpp',
  'cpp/runtime/ofsn_authority_tokens.cpp',
  'cpp/runtime/ofsn_authority_operations.cpp',
  'cpp/runtime/ofsn_context.cpp',
  'cpp/runtime/ofsn_runtime.cpp',
  'cpp/runtime/ofsn_debug.cpp',
]);

// 插桩编译输入：与 Native / WASM 构建同源（同一份双轨 C++ Core），外加 C++ SDK 驱动跑测试向量（H5 单一实现）。
export const CPP_SOURCES = buildCppSources('crypto_primitives', 'tests/crypto/native/cpp_core_suite.cpp');
export const CPP_INCLUDE_DIRS = buildCppIncludeDirs('crypto_primitives');
// 覆盖目标：唯一手填语义层中可被 Windows clang/MSVC 稳定插桩的 C++ Core 源。
export const CPP_CORE_SOURCES = listCppCoreSources('crypto_primitives')
  .filter((source) => !source.endsWith('_generated_core_anchor.cpp'));

export function buildCppSources(moduleName, driverSource, options = {}) {
  const layout = resolveCurrentLayout(options);
  const sourceRoot = options.sourceRoot ?? layout?.paths.sourceRoot ?? repoRoot;
  const generatedRoot = layout?.paths.generated ?? resolve(sourceRoot, 'dist');
  const sdkSourceRoot = options.sdkSourceRoot ?? sourceRoot;
  const sdkGeneratedRoot = options.sdkSourceRoot ? resolve(sdkSourceRoot, 'dist') : generatedRoot;
  const generatedPath = (path) => layout
    ? resolveReleaseArtifactPath(path, { sourceRoot, layout })
    : path;
  const sdkSources = listCppSdkSources(moduleName, sdkSourceRoot, sdkGeneratedRoot, layout, sourceRoot);
  const memorySources = listOfstdMemorySources(layout, sourceRoot);
  if (moduleName.startsWith('filesystem_') && options.includeIntegration === true) {
    return [
      generatedPath(`dist/cpp/${moduleName}/${moduleName}_c_api.cpp`),
      ...listCppCoreSources(moduleName),
      ...FILESYSTEM_RUNTIME_SOURCES,
      ...sdkSources,
      driverSource,
    ];
  }
  if (moduleName.startsWith('filesystem_')) {
    return [
      generatedPath(`dist/cpp/${moduleName}/${moduleName}_c_api.cpp`),
      ...listCppCoreSources(moduleName),
      ...FILESYSTEM_RUNTIME_SOURCES,
      driverSource,
    ];
  }
  const generatedCapi = generatedPath(`dist/cpp/${moduleName}/${moduleName}_c_api.cpp`);
  return [
    generatedCapi,
    ...listCppCoreSources(moduleName),
    ...(MEMORY_DEPENDENTS.has(moduleName) ? memorySources : []),
    ...(BINARY_DEPENDENTS.has(moduleName) ? listOfstdBinarySources() : []),
    'cpp/runtime/ofsn_context.cpp',
    'cpp/runtime/ofsn_runtime.cpp',
    ...sdkSources,
    driverSource,
  ];
}

export function buildCppIncludeDirs(moduleName, options = {}) {
  const { cryptoBackendLib = null } = options;
  if (BOTAN_UNITS.has(moduleName) && cryptoBackendLib) {
    const backendRoot = dirname(cryptoBackendLib);
    const includeRoot = resolve(backendRoot, 'build/include/public');
    assertRegularPath(includeRoot, true);
    assertOwnedDirectoryTree({ baseRoot: backendRoot, target: includeRoot, label: 'Botan public headers' });
  }
  const layout = resolveCurrentLayout(options);
  const sourceRoot = options.sourceRoot ?? layout?.paths.sourceRoot ?? repoRoot;
  const generatedPath = (path) => layout
    ? resolveReleaseArtifactPath(path, { sourceRoot, layout })
    : path;
  const generatedSdkDir = layout
    ? resolve(layout.paths.generated, 'cpp_sdk', moduleName)
    : resolve(repoRoot, 'dist', 'cpp_sdk', moduleName);
  return [
    ...(moduleName.startsWith('filesystem_') && layout ? [generatedPath('cpp/c_api/')] : []),
    'cpp/c_api',
    'cpp/runtime',
    `cpp/core/${moduleName}`,
    'cpp/core/ofstd',
    ...(existsSync(generatedSdkDir) ? [generatedPath(`dist/cpp_sdk/${moduleName}`)] : []),
    ...(moduleName.startsWith('filesystem_') ? [generatedPath(`dist/cpp_sdk/${moduleName}`)] : []),
    ...(moduleName === 'collections' || moduleName === 'synchronization' || moduleName === 'execution'
      ? [generatedPath('dist/cpp_sdk/memory_buffer'), 'cpp/core/memory_buffer'] : []),
    ...(BOTAN_UNITS.has(moduleName) ? [
      generatedPath(`dist/cpp_sdk/${moduleName}`),
      ...(CRYPTO_PRIMITIVES_HEADER_DEPENDENTS.has(moduleName) ? ['cpp/core/crypto_primitives'] : []),
      ...(cryptoBackendLib ? [resolve(dirname(cryptoBackendLib), 'build/include/public')] : []),
    ] : []),
  ];
}

function listCppSdkSources(moduleName, sourceRoot = repoRoot, generatedRoot = resolve(sourceRoot, 'dist'), layout = null, layoutSourceRoot = sourceRoot) {
  const sdkDir = resolve(generatedRoot, 'cpp_sdk', moduleName);
  if (!existsSync(sdkDir)) return [];
  const failures = [];
  const profile = resolveModuleProfile(moduleName, failures);
  if (!profile || failures.length > 0) throw new Error(`${moduleName} C++ SDK profile 无效：${failures.join('；')}`);
  // 生产源由 Generator manifest 决定，矩阵测试入口仅由 driver 纳入。
  const plan = requireCppSdkSourcePlan(moduleName, profile.sdkSurface, sourceRoot, generatedRoot);
  return plan.sources.map((entry) => layout
    ? resolveReleaseArtifactPath(`dist/cpp_sdk/${moduleName}/${entry}`, { sourceRoot: layoutSourceRoot, layout })
    : `dist/cpp_sdk/${moduleName}/${entry}`);
}

function listOfstdMemorySources(layout = null, sourceRoot = repoRoot) {
  const resolveGenerated = (path) => layout
    ? resolveReleaseArtifactPath(path, { sourceRoot, layout })
    : path;
  return [
    resolveGenerated('dist/cpp/memory_buffer/memory_buffer_c_api.cpp'),
    ...listCppCoreSources('memory_buffer'),
    resolveGenerated('dist/cpp_sdk/memory_buffer/MemoryBuffer.cpp'),
  ];
}

function resolveCurrentLayout(options = {}) {
  if (!options.layout && options.outputRoot == null && options.sdkSourceRoot) return null;
  return resolveReleaseOutputLayout({
    sourceRoot: options.sourceRoot ?? options.layout?.paths?.sourceRoot ?? repoRoot,
    outputRoot: options.outputRoot,
    layout: options.layout ?? null,
  });
}

function listOfstdBinarySources() {
  return ['cpp/core/binary/binary_core.cpp'];
}

export function cppCoreSources(moduleName) {
  return listCppCoreSources(moduleName)
    .filter((source) => !source.endsWith('_generated_core_anchor.cpp'));
}

function listCppCoreSources(moduleName) {
  const coreDir = resolve(repoRoot, 'cpp/core', moduleName);
  return readdirSync(coreDir)
    .filter((entry) => entry.endsWith('.cpp'))
    .sort()
    .map((entry) => `cpp/core/${moduleName}/${entry}`);
}

// 必须复用 Native 的工具链与 BuildPlan，防止误选其他工具链或旧目录中的 Botan。
export function resolveNativeCryptoBackendLib(options = {}) {
  return resolveNativeModuleBackendLib('crypto_primitives', options);
}

function matchesModuleOrBinaryUnitCache(cacheModules, moduleName) {
  if (!Array.isArray(cacheModules) || cacheModules.length === 0) return false;
  if (cacheModules.length === 1 && cacheModules[0] === moduleName) return true;
  const binaryUnit = resolveModuleBinaryUnit(moduleName);
  const members = listUnitsByBinaryUnit(binaryUnit).slice().sort();
  if (cacheModules.length !== members.length) return false;
  const sorted = cacheModules.slice().sort();
  return sorted.every((item, index) => item === members[index]);
}

function resolveNativeModuleBackendLib(moduleName, {
  root = repoRoot,
  layout = null,
  platform = process.platform,
  resolveTools = resolveNativeTools,
  resolveToolchain = resolveNativeCmakeToolchain,
  resolveCmake = resolveCmakeTools,
  resolvePosixIdentity,
} = {}) {
  const selectedLayout = resolveCurrentLayout({ sourceRoot: root, outputRoot: layout?.paths?.outputBaseRoot, layout });
  const binding = resolveCurrentBuildBinding({ layout: selectedLayout, lane: 'native', platform,
    resolveTools, resolveToolchain, resolveCmake, resolvePosixIdentity });
  const caches = readCurrentBuildCaches({ layout: selectedLayout, lane: 'native', binding, modules: [moduleName] })
    .filter((cache) => matchesModuleOrBinaryUnitCache(cache.modules, moduleName));
  if (caches.length > 1) throw new Error(`${moduleName} Native producer 缓存身份不唯一`);
  if (!caches.length) return null;
  const botanBuildDir = readBotanBuildDirectory(caches[0].buildDir, selectedLayout);
  if (!botanBuildDir) return null;
  const library = resolve(botanBuildDir, 'botan.lib');
  if (!existsSync(library)) return null;
  assertRegularPath(library);
  return library;
}

function ensureNativeCryptoBackendLib(layout = null) {
  let cryptoBackendLib = resolveNativeCryptoBackendLib({ layout });
  if (cryptoBackendLib) {
    return cryptoBackendLib;
  }
  const build = spawnSync(
    process.execPath,
    ['scripts/native/build-module-native.mjs', '--module', 'crypto_primitives'],
    { cwd: repoRoot, encoding: 'utf8', shell: false },
  );
  if (build.status !== 0) {
    throw new Error(`crypto native Botan 依赖构建失败: ${tail(build)}`);
  }
  cryptoBackendLib = resolveNativeCryptoBackendLib({ layout });
  if (!cryptoBackendLib) {
    throw new Error('crypto native 构建完成后仍未找到 vendored Botan 静态库');
  }
  return cryptoBackendLib;
}

// WASM sanitizer 链接用 Botan：须先完成 wasm CMake build（同一份 Core + vendored Botan 双轨）。
export function resolveWasmCryptoBackendLib({ layout = null, binding = null } = {}) {
  const selectedLayout = layout ?? resolveReleaseOutputLayout({
    sourceRoot: repoRoot,
    args: ['--output-target', 'web'],
  });
  binding ??= resolveCurrentBuildBinding({ layout: selectedLayout, lane: 'wasm' });
  const caches = readCurrentBuildCaches({ layout: selectedLayout, lane: 'wasm', binding, modules: ['crypto_primitives'] })
    .filter((cache) => matchesModuleOrBinaryUnitCache(cache.modules, 'crypto_primitives'));
  if (caches.length > 1) throw new Error('WASM crypto producer 缓存身份不唯一');
  if (!caches.length) return null;
  const botanBuildDir = readBotanBuildDirectory(caches[0].buildDir, selectedLayout);
  if (!botanBuildDir) return null;
  const library = resolve(botanBuildDir, 'botan.lib');
  if (!existsSync(library)) return null;
  assertRegularPath(library);
  return library;
}

// 聚合 ofsl_crypto binaryUnit 全部成员单元 Core + C API 源与头文件，供 cpp_core_suite 在 WASM ASAN+UBSAN 下零缺口编测。
export function buildCryptoSuiteSanitizerInputs({ layout = null, cryptoBackendLib = null } = {}) {
  const selectedLayout = layout ?? resolveReleaseOutputLayout({
    sourceRoot: repoRoot,
    args: ['--output-target', 'web'],
  });
  const cryptoUnits = listUnitsByBinaryUnit(resolveModuleBinaryUnit('crypto_primitives'));
  const sourceSet = new Set();
  const includeSet = new Set();
  for (const unit of cryptoUnits) {
    sourceSet.add(resolveReleaseArtifactPath(`dist/cpp/${unit}/${unit}_c_api.cpp`, { sourceRoot: repoRoot, layout: selectedLayout }));
    for (const src of listCppCoreSources(unit)) sourceSet.add(src);
    for (const dir of buildCppIncludeDirs(unit, { layout: selectedLayout, cryptoBackendLib })) {
      includeSet.add(dir);
    }
  }
  for (const src of listOfstdBinarySources()) sourceSet.add(src);
  sourceSet.add('cpp/runtime/ofsn_context.cpp');
  sourceSet.add('cpp/runtime/ofsn_runtime.cpp');
  sourceSet.add('cpp/runtime/ofsn_debug.cpp');
  sourceSet.add('tests/crypto/native/cpp_core_suite.cpp');
  return {
    sources: [...sourceSet],
    includeDirs: [...includeSet],
  };
}

const toWin = (path) => resolve(path).replace(/\//g, '\\');

function readBotanBuildDirectory(cmakeBuildDir, layout) {
  const cachePath = resolve(cmakeBuildDir, 'CMakeCache.txt');
  if (!existsSync(cachePath)) return null;
  const cache = readFileSync(cachePath, 'utf8');
  const match = cache.match(/^OFSL_BOTAN_BUILD_DIR:PATH=(.+)$/mu);
  if (!match) return null;
  const botanBuildDir = match[1].trim();
  if (!isAbsolute(botanBuildDir)) throw new Error('Botan CMake cache 输出目录必须是绝对路径');
  const allowedRoot = resolve(layout.paths.runRoot, 'build');
  const relation = relative(allowedRoot, resolve(botanBuildDir));
  if (relation === '' || relation === '..' || relation.startsWith(`..${sep}`) || isAbsolute(relation)) {
    throw new Error(`Botan CMake cache 输出目录越过当前版本化 dist 槽：${botanBuildDir}`);
  }
  return resolve(botanBuildDir);
}

function tail(result) {
  return `${result.stdout ?? ''}${result.stderr ?? ''}`.trim().split(/\r?\n/).slice(-8).join(' | ').slice(0, 1600);
}

// 先生成 C API glue / C++ SDK 等产物，保证插桩编译输入齐备；已有产物时直接复用，不覆盖其他模块的已编译 TS 产物。
export function regenerateArtifacts({ reuseValidatedBuild = false, layout = null } = {}) {
  const selectedLayout = layout ?? resolveCurrentLayout();
  const cryptoUnits = listUnitsByBinaryUnit(resolveModuleBinaryUnit('crypto_primitives'));
  const sources = cryptoUnits.flatMap((unit) => buildCppSources(unit, 'tests/crypto/native/cpp_core_suite.cpp', { layout: selectedLayout }));
  const missing = [...new Set(sources)].filter((path) => !existsSync(resolve(repoRoot, path)));
  if (missing.length === 0) {
    return { ok: true, reused: true };
  }
  if (reuseValidatedBuild) {
    return { ok: false, error: `复用已验证 Generator 产物失败，缺少：${missing.join(', ')}` };
  }
  for (const unit of cryptoUnits) {
    const genArgs = ['scripts/generator/generate-from-idl.mjs', '--module', unit];
    if (selectedLayout?.paths?.outputTarget) {
      genArgs.push('--output-target', selectedLayout.paths.outputTarget);
    }
    const gen = spawnSync(process.execPath, genArgs, {
      cwd: repoRoot,
      encoding: 'utf8',
      shell: false,
    });
    if (gen.status !== 0) {
      return { ok: false, error: `generator 产物生成失败(${unit}): ${tail(gen)}` };
    }
  }
  return { ok: true };
}

// 编译并链接插桩二进制：compileFlags 为每个源文件的 clang++ 插桩标志；
// windowsLibs 为 windows-msvc 链接时追加的库（如 MSVC compiler-rt）；posixLinkFlags 为非 Windows 链接标志。
export function buildInstrumentedBinary({ toolchain, workDir, compileFlags, windowsLibs = [], posixLinkFlags = [] }) {
  return buildModuleInstrumentedBinary({
    moduleName: 'crypto_primitives',
    driverSource: 'tests/crypto/native/cpp_core_suite.cpp',
    toolchain,
    workDir,
    compileFlags,
    windowsLibs,
    posixLinkFlags,
  });
}

function prepareFilesystemCoverageInputs(layout, workDir) {
  const catalog = resolveNativeRuntimeCatalog({ generatedRoot: layout.paths.generated, units: ['filesystem_io'] });
  const directory = resolve(workDir, 'filesystem-trusted-coverage');
  mkdirSync(directory, { recursive: true });
  const header = resolve(directory, 'catalog.inc');
  const cmakePath = (value) => value.replaceAll('\\', '/');
  writeFileSync(resolve(directory, 'CMakeLists.txt'), [
    'cmake_minimum_required(VERSION 3.24)',
    'project(OFSLFilesystemCoverage LANGUAGES NONE)',
    `include("${cmakePath(resolve(repoRoot, 'cmake/ofsl-policy-catalog.cmake'))}")`,
    `ofsl_generate_policy_catalog_header("${cmakePath(catalog)}" "${cmakePath(header)}")`,
    '',
  ].join('\n'), 'utf8');
  const generate = spawnSync(resolveCmakeTools().cmake, ['-S', directory, '-B', resolve(directory, 'build')],
    { cwd: repoRoot, encoding: 'utf8', shell: false });
  if (generate.status !== 0 || !existsSync(header)) throw new Error(`filesystem coverage 正式目录嵌入失败：${tail(generate)}`);
  const wrapper = resolve(directory, 'sync-vectors.cpp');
  writeFileSync(wrapper, [
    '#define main ofslFilesystemTrustedCoverageVectors',
    `#include "${cmakePath(resolve(repoRoot, 'tests/filesystem/native/syncFilesystem.cpp'))}"`,
    '',
  ].join('\n'), 'utf8');
  return {
    source: wrapper,
    includes: [repoRoot],
    flags: ['-DOFSL_FILESYSTEM_TRUSTED_COVERAGE',
      `-DOFSL_FILESYSTEM_COVERAGE_CATALOG="${cmakePath(catalog)}"`,
      `-DOFSN_COMPILED_POLICY_CATALOG_INCLUDE="${cmakePath(header)}"`],
  };
}

export function buildModuleInstrumentedBinary({ moduleName, driverSource, toolchain, workDir, compileFlags, windowsLibs = [], posixLinkFlags = [], linkLibraries = [] }) {
  const layout = resolveCurrentLayout();
  let cryptoBackendLib = null;
  if (BOTAN_UNITS.has(moduleName)) {
    try {
      cryptoBackendLib = ensureNativeCryptoBackendLib(layout);
    } catch (error) {
      return {
        ok: false,
        error: `${error.message}`,
      };
    }
  }

  let filesystemCoverage = null;
  if (moduleName.startsWith('filesystem_') && toolchain.isWindows) {
    try {
      filesystemCoverage = prepareFilesystemCoverageInputs(layout, workDir);
    } catch (error) {
      return { ok: false, error: error.message };
    }
  }
  const sources = [...buildCppSources(moduleName, driverSource, { layout }), ...(filesystemCoverage ? [filesystemCoverage.source] : [])];
  let includes;
  try {
    includes = [...buildCppIncludeDirs(moduleName, { cryptoBackendLib, layout }), ...(filesystemCoverage?.includes ?? [])].map((dir) => `-I${dir}`);
  } catch (error) {
    return { ok: false, error: error.message };
  }
  // Windows：Native CMake/Botan 统一使用静态 CRT，coverage 手工编译必须对齐，避免 /MT 与 /MD 混链。
  const windowsCompileExtras = toolchain.isWindows ? ['-fms-runtime-lib=static'] : [];
  const objects = buildInstrumentedObjectPaths(sources, workDir);
  const compileDeadline = Date.now() + DEFAULT_NATIVE_CMAKE_BUILD_TIMEOUT_MS;
  const compileRemaining = () => Math.max(1, compileDeadline - Date.now());
  for (const [sourceIndex, source] of sources.entries()) {
    if (Date.now() >= compileDeadline) return { ok: false, error: 'C++ 插桩编译超过整次编译预算' };
    const objPath = objects[sourceIndex];
    const compile = spawnSync(
      toolchain.clangxx,
      ['-std=c++20', ...compileFlags, ...(filesystemCoverage?.flags ?? []), ...windowsCompileExtras, '-g', ...includes, '-c', source, '-o', objPath],
      { cwd: repoRoot, encoding: 'utf8', shell: false, timeout: compileRemaining() },
    );
    if (compile.status !== 0) {
      return { ok: false, error: `clang++ 编译 ${source} 失败: ${tail(compile)}` };
    }
  }

  const exePath = join(workDir, toolchain.isWindows ? 'cpp_instrumented.exe' : 'cpp_instrumented');

  if (Date.now() >= compileDeadline) return { ok: false, error: 'C++ 插桩链接前已超过整次编译预算' };
  if (toolchain.isWindows) {
    // windows-msvc：clang 插桩产物经 link.exe 链接 MSVC 自带 compiler-rt 运行时与 bcrypt（vcvars 把库目录放入 LIB）。
    const objArgs = objects.map((obj) => `"${toWin(obj)}"`).join(' ');
    const libArgs = [
      ...windowsLibs,
      ...(cryptoBackendLib ? [`"${toWin(cryptoBackendLib)}"`] : []),
      ...linkLibraries.map((library) => `"${toWin(library)}"`),
      'crypt32.lib',
      'user32.lib',
      'ws2_32.lib',
      'bcrypt.lib',
      'legacy_stdio_definitions.lib',
    ].join(' ');
    try {
      runWithVcvars({
        vcvars: toolchain.vcvars,
        cwd: repoRoot,
        label: 'link instrumented C++ binary',
        timeout: compileRemaining(),
        commands: [`link /nologo /OUT:"${toWin(exePath)}" ${objArgs} ${libArgs}`],
      });
    } catch (error) {
      return { ok: false, error: `link.exe 链接失败: ${String(error.message).split(/\r?\n/).slice(-8).join(' | ').slice(0, 1600)}` };
    }
    return { ok: true, exePath };
  }

  // 非 Windows：clang++ 直接作链接驱动，自带 compiler-rt 满足插桩运行时。
  const link = spawnSync(
    toolchain.clangxx,
    [...posixLinkFlags, ...objects, ...(cryptoBackendLib ? [cryptoBackendLib] : []), ...linkLibraries, '-o', exePath],
    { cwd: repoRoot, encoding: 'utf8', shell: false, timeout: compileRemaining() },
  );
  if (link.status !== 0) {
    return { ok: false, error: `clang++ 链接失败: ${tail(link)}` };
  }
  return { ok: true, exePath };
}

export function buildInstrumentedObjectPaths(sources, workDir) {
  return sources.map((_, index) => join(workDir, `tu-${String(index).padStart(3, '0')}.obj`));
}

const MAX_OUTPUT_CHARS = 1024 * 1024;
const COMPILE_CONCURRENCY = 4;
const WSL_WRAPPER = String.raw`#!/usr/bin/env bash
set -euo pipefail
mode="$1"
task="$2"
work="$3"
pid_file="$work/$task.pgid"
case "$mode" in
  run)
    shift 3
    cancel_file="$work/$task.cancel"
    if [[ -e "$cancel_file" ]]; then
      exit 143
    fi
    start_time="$(awk '{print $22}' "/proc/$$/stat")"
    boot_id="$(< /proc/sys/kernel/random/boot_id)"
    printf '%s %s %s\n' "$$" "$start_time" "$boot_id" > "$pid_file"
    if [[ -e "$cancel_file" ]]; then
      kill -KILL -- "-$$" 2>/dev/null || true
      exit 143
    fi
    exec "$@"
    ;;
  cancel)
    : > "$work/$task.cancel"
    if [[ -r "$pid_file" ]]; then
      read -r pgid start_time boot_id < "$pid_file" || true
      current_start_time=''
      current_boot_id=''
      if [[ "$pgid" =~ ^[0-9]+$ && -r "/proc/$pgid/stat" ]]; then
        current_start_time="$(awk '{print $22}' "/proc/$pgid/stat")"
        current_boot_id="$(< /proc/sys/kernel/random/boot_id)"
      fi
      if [[ "$pgid" =~ ^[0-9]+$ && "$start_time" =~ ^[0-9]+$ && "$current_start_time" == "$start_time" && "$current_boot_id" == "$boot_id" ]]; then
        kill -KILL -- "-$pgid" 2>/dev/null || true
      fi
    fi
    ;;
  *)
    exit 64
    ;;
esac
`;

export async function compileCppExecutable({
  compiler,
  prefixArgs = [],
  compileFlags,
  linkFlags = compileFlags,
  sources,
  outputPath,
  workDir,
  cwd,
  env,
  deadline,
  compileTimeoutMs = DEFAULT_NATIVE_CMAKE_BUILD_TIMEOUT_MS,
  wsl = null,
}) {
  if (!Array.isArray(sources) || sources.length === 0) {
    return { ok: false, code: 'INVALID_INPUT', stage: 'compile', message: 'C++ 源文件列表不能为空' };
  }
  if (!Number.isFinite(deadline) || deadline <= 0) {
    return { ok: false, code: 'INVALID_INPUT', stage: 'compile', message: 'C++ 构建 deadline 无效' };
  }

  if (!Number.isSafeInteger(compileTimeoutMs) || compileTimeoutMs <= 0) {
    return { ok: false, code: 'INVALID_INPUT', stage: 'compile', message: 'C++ 构建 compileTimeoutMs 必须为正安全整数' };
  }
  const startedAt = Date.now();
  const effectiveDeadline = Math.min(deadline, startedAt + compileTimeoutMs);
  const withBudget = (result) => ({ ...result, compileTimeoutMs,
    effectiveTimeoutMs: Math.max(0, effectiveDeadline - startedAt), elapsedMs: Date.now() - startedAt });

  const parent = resolve(workDir);
  mkdirSync(parent, { recursive: true });
  const buildDirectory = mkdtempSync(join(parent, 'cpp-build-'));
  writeFileSync(join(buildDirectory, 'README.md'), [
    '# 临时 C++ 插桩编译目录',
    '',
    '此目录由 OFSTD sanitizer gate 为本次调用创建，包含独立翻译单元对象、进程输出控制文件和最终测试程序。',
    'gate 结束时会清理上级临时工作目录；不要复用其中的对象或进程标记。',
    '',
  ].join('\n'), 'utf8');

  const runner = createRunner({ wsl, buildDirectory });
  const controller = new AbortController();
  const objects = sources.map((_, index) => join(buildDirectory, `tu-${String(index).padStart(3, '0')}.o`));
  let nextIndex = 0;
  let failure = null;
  const cleanupFailures = [];

  async function compileWorker() {
    while (failure === null) {
      const index = nextIndex++;
      if (index >= sources.length) return;
      const source = sources[index];
      const isCSource = source.endsWith('.c');
      // C 源文件剥离仅 C++ 有效标志并显式按 C11 编译（支撑 third_party/lexbor-encoding 等静态 C 依赖）。
      const unitFlags = isCSource
        ? ['-x', 'c', '-std=gnu11', ...compileFlags.filter((flag) => !flag.startsWith('-std=c++') && flag !== '-fexceptions' && !flag.startsWith('-sDISABLE_EXCEPTION_CATCHING'))]
        : compileFlags;
      const result = await runTask(runner, {
        command: compiler,
        args: [
          ...prefixArgs,
          ...unitFlags,
          '-c',
          runner.mapPath(source),
          '-o',
          runner.mapPath(objects[index]),
        ],
        cwd,
        env,
        deadline: effectiveDeadline,
        taskId: `tu-${String(index).padStart(3, '0')}`,
        signal: controller.signal,
      });
      if (!result.ok) {
        if (result.code === 'PROCESS_TREE_CLEANUP_FAILED') cleanupFailures.push({ source, ...result.cleanup });
        if (failure === null && result.code !== 'ABORTED') {
          failure = { ...result, stage: 'compile', source };
          controller.abort();
        }
        return;
      }
      if (!isRegularFile(objects[index])) {
        if (failure === null) {
          failure = {
            ok: false,
            code: 'COMPILER_FAILED',
            stage: 'compile',
            source,
            exitCode: 0,
            output: '编译器退出成功但未生成对象文件：' + objects[index],
          };
          controller.abort();
        }
        return;
      }
    }
  }

  const workerCount = Math.min(COMPILE_CONCURRENCY, sources.length);
  await Promise.all(Array.from({ length: workerCount }, () => compileWorker()));
  if (failure !== null) {
    if (cleanupFailures.length) return withBudget({ ...failure, code: 'PROCESS_TREE_CLEANUP_FAILED',
      originalFailure: failure, cleanupFailures, buildDirectory,
      output: `${failure.output ?? ''}\n编译子进程树清理失败，残余进程状态未确认。` });
    return withBudget({ ...failure, buildDirectory });
  }

  const link = await runTask(runner, {
    command: compiler,
    args: [
      ...prefixArgs,
      ...linkFlags,
      ...objects.map((path) => runner.mapPath(path)),
      '-o',
      runner.mapPath(outputPath),
    ],
    cwd,
    env,
    deadline: effectiveDeadline,
    taskId: 'link',
  });
  if (!link.ok) return withBudget({ ...link, stage: 'link', buildDirectory });
  if (!isRegularFile(outputPath)) {
    return withBudget({
      ok: false,
      code: 'COMPILER_FAILED',
      stage: 'link',
      exitCode: 0,
      output: '链接器退出成功但未生成最终程序：' + outputPath,
      buildDirectory,
    });
  }
  return withBudget({ ok: true, buildDirectory, outputPath });
}

function createRunner({ wsl, buildDirectory }) {
  if (wsl === null) {
    return {
      mapPath: (value) => value,
      start: ({ command, args, cwd, env }) => spawn(command, args, {
        cwd,
        env,
        shell: false,
        windowsHide: true,
        detached: process.platform !== 'win32',
        stdio: ['ignore', 'pipe', 'pipe'],
      }),
      cancel: async () => {},
    };
  }

  const scriptPath = join(buildDirectory, 'wsl-compile-wrapper.sh');
  writeFileSync(scriptPath, WSL_WRAPPER, 'utf8');
  const guestScriptPath = windowsPathToWsl(scriptPath);
  const guestBuildDirectory = windowsPathToWsl(buildDirectory);
  const executable = wsl.executable ?? 'wsl.exe';
  const baseArgs = ['--cd', wsl.root, '--exec'];

  return {
    mapPath: mapWslArgument,
    start: ({ command, args, cwd, env, taskId }) => spawn(executable, [
      ...baseArgs,
      'setsid', '--wait', 'bash', guestScriptPath, 'run', taskId, guestBuildDirectory,
      command,
      ...args.map(mapWslArgument),
    ], {
      cwd,
      env,
      shell: false,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    }),
    cancel: async ({ taskId }) => {
      spawnSync(executable, [
        ...baseArgs,
        'bash', guestScriptPath, 'cancel', taskId, guestBuildDirectory,
      ], {
        encoding: 'utf8',
        shell: false,
        windowsHide: true,
        timeout: 5000,
        maxBuffer: 64 * 1024,
      });
    },
  };
}

function runTask(runner, { command, args, cwd, env, deadline, taskId, signal }) {
  if (Date.now() >= deadline) {
    return Promise.resolve({ ok: false, code: 'ETIMEDOUT', exitCode: null, output: '' });
  }

  return new Promise((resolveTask) => {
    let child;
    let spawnError = null;
    let output = '';
    let timedOut = false;
    let aborted = false;
    let terminating = null;
    let settled = false;
    let closed = false;
    let closeDeadline;

    const cleanupFailed = (cleanup) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      clearTimeout(closeDeadline);
      signal?.removeEventListener('abort', onAbort);
      child.stdout?.destroy();
      child.stderr?.destroy();
      child.unref();
      resolveTask({ ok: false, code: 'PROCESS_TREE_CLEANUP_FAILED', exitCode: child.exitCode,
        output: `${output}\n编译子进程树清理失败，残余进程状态未确认：${cleanup.reason}${cleanup.error ? ` (${cleanup.error})` : ''}。`,
        cleanup: { ...cleanup, pid: child.pid, residual: 'unknown' } });
    };

    const appendOutput = (chunk) => {
      output += chunk.toString('utf8');
      if (output.length > MAX_OUTPUT_CHARS) output = output.slice(-MAX_OUTPUT_CHARS);
    };
    const terminate = () => {
      if (terminating !== null) return terminating;
      terminating = (async () => {
        try {
          await runner.cancel({ taskId, pid: child?.pid });
        } catch {
          // 最后的 host PID 树清理仍会尝试执行。
        }
        await new Promise((resume) => setImmediate(resume));
        if (closed) return;
        const cleanup = await killHostProcessTree(child);
        if (!cleanup.ok && !cleanup.awaitClose) cleanupFailed(cleanup);
        else if (!settled && !closed) {
          // 根进程退出不代表继承管道的子进程已退出，仍须等 close。
          closeDeadline = setTimeout(() => {
            // 其他同步清树可能占满本轮；先让已排队的 close 事件完成分派。
            setImmediate(() => setImmediate(() => {
              if (!closed) cleanupFailed({ reason: '清树后管道未在期限内关闭' });
            }));
          }, 5000);
        }
      })();
      return terminating;
    };
    const onAbort = () => {
      aborted = true;
      void terminate();
    };

    try {
      child = runner.start({ command, args, cwd, env, taskId });
    } catch (error) {
      resolveTask({ ok: false, code: error.code ?? 'SPAWN_FAILED', exitCode: null, output: String(error) });
      return;
    }

    const timeout = setTimeout(() => {
      timedOut = true;
      void terminate();
    }, Math.max(1, deadline - Date.now()));
    child.stdout?.on('data', appendOutput);
    child.stderr?.on('data', appendOutput);
    child.once('error', (error) => { spawnError = error; });
    if (signal?.aborted) onAbort();
    else signal?.addEventListener('abort', onAbort, { once: true });

    child.once('close', async (exitCode, signalName) => {
      closed = true;
      if (terminating !== null) await terminating;
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      clearTimeout(closeDeadline);
      signal?.removeEventListener('abort', onAbort);
      if (timedOut) {
        resolveTask({ ok: false, code: 'ETIMEDOUT', exitCode, signal: signalName, output });
      } else if (aborted) {
        resolveTask({ ok: false, code: 'ABORTED', exitCode, signal: signalName, output });
      } else if (spawnError !== null) {
        resolveTask({ ok: false, code: spawnError.code ?? 'SPAWN_FAILED', exitCode, output: `${output}\n${spawnError.message}` });
      } else if (exitCode !== 0) {
        resolveTask({ ok: false, code: 'COMPILER_FAILED', exitCode, signal: signalName, output });
      } else {
        resolveTask({ ok: true, exitCode: 0, output });
      }
    });
  });
}

async function killHostProcessTree(child) {
  const pid = child?.pid;
  if (!Number.isInteger(pid) || pid <= 0) return { ok: false, reason: '缺少受管子进程 PID' };
  if (process.platform === 'win32') {
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      if (child.exitCode !== null || child.signalCode !== null) {
        if (attempt === 1) return { awaitClose: true };
        return { ok: false, reason: '根进程已退出，无法确认原子进程树清理结果', attempts: attempt - 1 };
      }
      const result = spawnSync('taskkill.exe', ['/PID', String(pid), '/T', '/F'], {
        encoding: 'utf8',
        shell: false,
        windowsHide: true,
        timeout: 5000,
        maxBuffer: 64 * 1024,
      });
      if (!result.error && result.status === 0) return { ok: true };
      // 首次请求撞上自然退出时只等 close；超时重试后失去根进程仍属未确认。
      if (!result.error && result.status === 128 && attempt === 1) return { awaitClose: true };
      if (result.error?.code !== 'ETIMEDOUT' || attempt === 3) {
        return { ok: false, reason: 'taskkill 未完成', attempts: attempt,
          status: result.status, error: result.error?.code ?? null };
      }
      // 先处理 ChildProcess 退出事件，禁止对已退出根进程的旧 PID 重试。
      await new Promise((resume) => setImmediate(resume));
    }
  } else {
    try {
      process.kill(-pid, 'SIGKILL');
    } catch {
      try { process.kill(pid, 'SIGKILL'); } catch {}
    }
    return { ok: true };
  }
}

function isRegularFile(path) {
  if (!existsSync(path)) return false;
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

// 核心/安全驱动集合的默认源码与头文件（供 Win clang-cl ASan+UBSan 与 WSL gcc ASan+UBSan 共用）。
export const SECURITY_CORE_SANITIZER_SOURCES = Object.freeze([
  'cpp/runtime/ofsn_runtime.cpp',
  'cpp/runtime/ofsn_context.cpp',
  'cpp/runtime/ofsn_debug.cpp',
  'cpp/runtime/ofsn_async_executor.cpp',
  'cpp/core/json/json_core.cpp',
  'cpp/core/json/json_patch_core.cpp',
  'cpp/core/uri/uri_core.cpp',
  'cpp/core/uri/uri_posix_path_core.cpp',
  'cpp/core/uri/uri_win32_path_core.cpp',
  'cpp/core/memory_buffer/memory_buffer_core.cpp',
]);

export const SECURITY_CORE_SANITIZER_INCLUDES = Object.freeze([
  '.',
  'cpp/runtime',
  'cpp/c_api',
  'cpp/core/ofstd',
  'cpp/core/json',
  'cpp/core/uri',
  'cpp/core/memory_buffer',
]);

export function buildSecuritySanitizerInputs({ driverSource, extraSources = [], extraIncludes = [] } = {}) {
  const sources = [...new Set([...SECURITY_CORE_SANITIZER_SOURCES, ...extraSources, ...(driverSource ? [driverSource] : [])])];
  const includeDirs = [...new Set([...SECURITY_CORE_SANITIZER_INCLUDES, ...extraIncludes])];
  return { sources, includeDirs };
}

function mapWslArgument(value) {
  if (/^[A-Za-z]:[\\/]/.test(value)) return windowsPathToWsl(value);
  if (value.startsWith('-I') && /^[A-Za-z]:[\\/]/.test(value.slice(2))) {
    return `-I${windowsPathToWsl(value.slice(2))}`;
  }
  return value;
}

function windowsPathToWsl(value) {
  const match = /^([A-Za-z]):[\\/](.*)$/.exec(value);
  if (!match) return value.replaceAll('\\', '/');
  return `/mnt/${match[1].toLowerCase()}/${match[2].replaceAll('\\', '/')}`;
}
