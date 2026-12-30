#!/usr/bin/env node
// C++ 运行时安全 gate：按 META-Acceptance §15（C++ Core 单测与 C API ABI 测试须在 ASAN+UBSAN 下零报告）。
// 覆盖 Emscripten WASM 轨、Win（clang-cl + clang_rt.asan_dynamic ASan+UBSan）与 WSL（Ubuntu-24.04 gcc 13.3 ASan+UBSan）三端真实 C++ Core 套件。
// 工具链缺失才如实判 skipped 并入 TEST_MATRIX_FAILED，绝不伪造 passed。
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { basename, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WASM_BUILD_COMMAND_TIMEOUT_MS } from '../wasm/wasm-build-timeout.mjs';
import { resolveNativeTools } from '../native/resolve-native-tools.mjs';
import { captureVcvarsEnvironment } from '../native/run-with-vcvars.mjs';
import { resolveCurrentBuildBinding } from '../cmake/current-build-cache.mjs';
import {
  buildCryptoSuiteSanitizerInputs,
  buildSecuritySanitizerInputs,
  regenerateArtifacts,
  resolveWasmCryptoBackendLib,
} from './lib/cpp-instrumented-build.mjs';
import { resolveEmscriptenToolchain } from './lib/emsdk-toolchain.mjs';
import { resolveClangClToolchain } from './lib/llvm-toolchain.mjs';
import { resolveReleaseOutputLayout } from './lib/ofsl-release-layout.mjs';
import { repoRoot } from './lib/release-utils.mjs';

const SANITIZER_MARKERS = [/runtime error:/i, /AddressSanitizer/i, /UndefinedBehaviorSanitizer/i, /LeakSanitizer/i];
const WSL_DISTRO = 'Ubuntu-24.04';
const WSL_GPP = '/usr/bin/g++';

const SANITIZER_CORE_SUITES = Object.freeze([
  {
    id: 'core_suite',
    driver: 'tests/runtime/native/sanitizer_core_suite.cpp',
    args: [],
    marker: 'SANITIZER_CORE_SUITE_OK',
  },
  {
    id: 'runtime_foundation',
    driver: 'tests/runtime/native/batch_d_runtime_foundation.cpp',
    args: ['{"context":{"trace":"sanitizer"},"level":2,"message":"runtime-foundation"}'],
    marker: null,
  },
]);

function runWasmLane({ reuseValidatedBuild = false } = {}) {
  const layout = resolveReleaseOutputLayout({ sourceRoot: repoRoot, args: ['--output-target', 'web'] });
  let binding;
  try {
    binding = resolveCurrentBuildBinding({ layout, lane: 'wasm' });
  } catch (error) {
    return missingToolchain(error.message);
  }
  const tc = resolveEmscriptenToolchain({ env: binding.environment });
  if (!tc.available) {
    return missingToolchain(tc.missing.join(' / ') || '未知');
  }

  const workDir = createSanitizerWorkDirectory();
  try {
    const gen = regenerateArtifacts({ reuseValidatedBuild, layout });
    if (!gen.ok) return failure(gen.error);

    let cryptoBackendLib;
    try {
      cryptoBackendLib = resolveWasmCryptoBackendLib({ layout, binding });
    } catch (error) {
      return failure(`WASM Botan 缓存身份无效：${error.message}`);
    }
    if (!cryptoBackendLib) {
      return failure('未找到当前身份的 WASM Botan 静态库；请先按同一输出布局运行 npm run build:wasm');
    }

    const outJs = join(workDir, 'san.js');
    // Botan::secure_allocator::deallocate 会在释放前对整块内存执行 secure_scrub_memory；
    // 按 LLVM libc++ 官方定制点仅对 Botan::secure_allocator 关闭容器未用容量投毒，保留其余全部 ASan/UBSan 检测。
    const compatHeader = join(workDir, 'botan_asan_allocator_compat.hpp');
    writeFileSync(compatHeader, [
      '#pragma once',
      '#ifdef __cplusplus',
      '#include <botan/secmem.h>',
      '#if defined(_LIBCPP_HAS_ASAN_CONTAINER_ANNOTATIONS_FOR_ALL_ALLOCATORS)',
      'namespace std {',
      'template <typename T>',
      'struct __asan_annotate_container_with_allocator<Botan::secure_allocator<T>> : false_type {};',
      '}',
      '#endif',
      '#endif',
      '',
    ].join('\n'), 'utf8');
    // Emscripten WASM 运行时默认不透传宿主 ASAN_OPTIONS；经 __asan_default_options 关闭与非 ASan botan.lib
    // 混链导致的跨 TU std::vector container-overflow 误报，保持全部堆/栈越界、UAF、双重释放与 UBSan 检测。
    const asanOptionsCpp = join(workDir, 'asan_options.cpp');
    writeFileSync(asanOptionsCpp, [
      'extern "C" const char* __asan_default_options() {',
      '  return "halt_on_error=1:detect_container_overflow=0";',
      '}',
      '',
    ].join('\n'), 'utf8');
    let includes;
    let sources;
    try {
      const inputs = buildCryptoSuiteSanitizerInputs({ layout, cryptoBackendLib });
      includes = inputs.includeDirs.map((dir) => `-I${dir}`);
      sources = inputs.sources;
    } catch (error) {
      return failure(`WASM Botan 头文件无效：${error.message}`);
    }
    const compile = spawnSync(
      tc.emxx,
      [
        ...(tc.emxxPrefixArgs ?? []),
        '-std=c++20', '-fexceptions', '-sDISABLE_EXCEPTION_CATCHING=0',
        '-fsanitize=address,undefined', '-fno-sanitize-recover=all', '-O1', '-g',
        '-Wno-deprecated-declarations', '-sALLOW_MEMORY_GROWTH=0', '-sINITIAL_MEMORY=134217728', '-sEXIT_RUNTIME=1',
        '-include', compatHeader,
        ...includes, ...sources, asanOptionsCpp, cryptoBackendLib, '-o', outJs,
      ],
      { cwd: repoRoot, env: tc.env, encoding: 'utf8', shell: false, timeout: WASM_BUILD_COMMAND_TIMEOUT_MS },
    );
    if (compile.status !== 0) {
      return failure(`em++ ASAN+UBSAN 编译失败: ${tailText(`${compile.stdout ?? ''}${compile.stderr ?? ''}`)}`);
    }

    const runExe = spawnSync(tc.node, [outJs], {
      cwd: repoRoot,
      // 与非 ASan 静态库 botan.lib 混链共享 std::vector 时须按 LLVM/ASan 文档关闭跨 TU 容器容量误报，
      // 仍保持全部堆/栈越界、UAF、双重释放与 UBSan 检测（halt_on_error=1）。
      env: { ...tc.env, UBSAN_OPTIONS: 'print_stacktrace=1:halt_on_error=1', ASAN_OPTIONS: 'halt_on_error=1:detect_container_overflow=0' },
      encoding: 'utf8',
      shell: false,
    });
    const output = `${runExe.stdout ?? ''}${runExe.stderr ?? ''}`;
    const reported = SANITIZER_MARKERS.some((marker) => marker.test(output));
    if (runExe.status !== 0 || reported) {
      return failure(`ASAN+UBSAN 检出报告或非零退出(exit ${runExe.status}): ${tailText(output)}`);
    }
    return {
      name: 'sanitizer',
      status: 'passed',
      summary: 'C++ Core + C API ABI 在 ASAN+UBSAN（Emscripten wasm 运行时）下零报告通过',
      blocking: null,
    };
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
}

export function runWinClangClAsanLane() {
  if (process.platform !== 'win32') {
    return missingToolchain('非 Windows 宿主无法运行 clang-cl ASan+UBSan');
  }
  const llvm = resolveClangClToolchain();
  if (!llvm.asanAvailable) {
    return missingToolchain(llvm.missing.join(' / ') || 'Windows LLVM clang-cl ASan 运行库');
  }
  const tools = resolveNativeTools({ allowMissing: true });
  if (!tools.vcvars) return missingToolchain('MSVC vcvars64.bat');

  const workDir = createSanitizerWorkDirectory();
  try {
    const vcEnv = captureVcvarsEnvironment({ vcvars: tools.vcvars, cwd: repoRoot });
    copyFileSync(llvm.asanDll, join(workDir, basename(llvm.asanDll)));
    const suiteSummaries = [];

    for (const suite of SANITIZER_CORE_SUITES) {
      const driverPath = resolve(repoRoot, suite.driver);
      if (!existsSync(driverPath)) {
        return failure(`缺少 Win sanitizer 测试驱动：${suite.driver}`);
      }
      const { sources, includeDirs } = buildSecuritySanitizerInputs({ driverSource: driverPath });
      const suiteObjDir = join(workDir, `obj-${suite.id}`);
      mkdirSync(suiteObjDir, { recursive: true });
      const exePath = join(workDir, `win_asan_ubsan_${suite.id}.exe`);
      const pdbPath = join(workDir, `win_asan_ubsan_${suite.id}.pdb`);
      const incArgs = includeDirs.map((dir) => `/I${resolve(repoRoot, dir)}`);
      const absSources = sources.map((src) => resolve(repoRoot, src));

      // clang_rt.asan_dynamic 内置 UBSan 运行时符号，/MD + -fsanitize=address,undefined 同步覆盖内存安全与 UB 检测。
      const compileAndLink = spawnSync(
        llvm.clangCl,
        [
          '/nologo', '/std:c++20', '/EHsc', '/utf-8', '/MD',
          '-fsanitize=address,undefined', '-fno-sanitize-recover=all',
          '/D_DISABLE_STL_ANNOTATION', '/Zi', '/O1',
          ...incArgs,
          ...absSources,
          `/Fo${suiteObjDir}\\`,
          `/Fd${pdbPath}`,
          `/Fe${exePath}`,
          '/link',
          `/wholearchive:${llvm.asanThunk}`,
          llvm.asanLib,
          'bcrypt.lib',
        ],
        { cwd: repoRoot, env: vcEnv, encoding: 'utf8', shell: false, timeout: 180_000 },
      );
      if (compileAndLink.error || compileAndLink.status !== 0) {
        return failure(`Win clang-cl ASan+UBSan(${suite.id}) 编译/链接失败: ${tailText(`${compileAndLink.stdout ?? ''}${compileAndLink.stderr ?? ''}`)}`);
      }

      const runExe = spawnSync(exePath, suite.args, {
        cwd: workDir,
        env: {
          ...vcEnv,
          ASAN_OPTIONS: 'halt_on_error=1',
          UBSAN_OPTIONS: 'print_stacktrace=1:halt_on_error=1',
        },
        encoding: 'utf8',
        shell: false,
        timeout: 60_000,
      });
      const output = `${runExe.stdout ?? ''}${runExe.stderr ?? ''}`;
      const reported = SANITIZER_MARKERS.some((marker) => marker.test(output));
      const markerMissing = suite.marker !== null && !output.includes(suite.marker);
      if (runExe.error || runExe.status !== 0 || reported || markerMissing) {
        return failure(`Win clang-cl ASan+UBSan(${suite.id}) 运行失败(exit ${runExe.status}): ${tailText(output)}`);
      }
      suiteSummaries.push(`${suite.id}=OK`);
    }
    return {
      name: 'sanitizer-win',
      status: 'passed',
      summary: `真实 C++ Core+Runtime(${suiteSummaries.join(', ')}) 在 Win clang-cl /MD ASan+UBSan 下零报告通过`,
      blocking: null,
    };
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
}

export function runWslGccSanitizerLane() {
  const probe = spawnSync('wsl.exe', ['-d', WSL_DISTRO, '--', WSL_GPP, '--version'], {
    encoding: 'utf8',
    shell: false,
    timeout: 15_000,
  });
  if (probe.error || probe.status !== 0) {
    return missingToolchain(`WSL ${WSL_DISTRO} ${WSL_GPP}`);
  }

  const workDir = createSanitizerWorkDirectory();
  try {
    const wslRoot = windowsPathToWsl(repoRoot);
    const suiteSummaries = [];

    for (const suite of SANITIZER_CORE_SUITES) {
      const driverPath = resolve(repoRoot, suite.driver);
      if (!existsSync(driverPath)) {
        return failure(`缺少 WSL sanitizer 测试驱动：${suite.driver}`);
      }
      const { sources, includeDirs } = buildSecuritySanitizerInputs({ driverSource: driverPath });
      const wslExe = windowsPathToWsl(join(workDir, `wsl_asan_ubsan_${suite.id}`));
      const wslInc = includeDirs.map((dir) => `-I${windowsPathToWsl(resolve(repoRoot, dir))}`);
      const wslSources = sources.map((src) => windowsPathToWsl(resolve(repoRoot, src)));

      const compile = spawnSync(
        'wsl.exe',
        [
          '-d', WSL_DISTRO, '--cd', wslRoot, '--',
          WSL_GPP, '-std=c++20', '-fexceptions', '-pthread',
          '-fsanitize=address,undefined', '-fno-sanitize-recover=all', '-O1', '-g',
          ...wslInc, ...wslSources, '-o', wslExe,
        ],
        { cwd: repoRoot, encoding: 'utf8', shell: false, timeout: 240_000 },
      );
      if (compile.error || compile.status !== 0) {
        return failure(`WSL gcc 13.3 ASan+UBSan(${suite.id}) 编译失败(err=${compile.error?.code ?? 'none'}, status=${compile.status}): ${tailText(`${compile.stdout ?? ''}${compile.stderr ?? ''}`)}`);
      }

      const runExe = spawnSync(
        'wsl.exe',
        [
          '-d', WSL_DISTRO, '--cd', wslRoot, '--',
          'env', 'ASAN_OPTIONS=halt_on_error=1', 'UBSAN_OPTIONS=print_stacktrace=1:halt_on_error=1',
          wslExe,
          ...suite.args,
        ],
        { cwd: repoRoot, encoding: 'utf8', shell: false, timeout: 60_000 },
      );
      const output = `${runExe.stdout ?? ''}${runExe.stderr ?? ''}`;
      const reported = SANITIZER_MARKERS.some((marker) => marker.test(output));
      const markerMissing = suite.marker !== null && !output.includes(suite.marker);
      if (runExe.error || runExe.status !== 0 || reported || markerMissing) {
        return failure(`WSL gcc 13.3 ASan+UBSan(${suite.id}) 运行失败(exit ${runExe.status}): ${tailText(output)}`);
      }
      suiteSummaries.push(`${suite.id}=OK`);
    }
    return {
      name: 'sanitizer-wsl',
      status: 'passed',
      summary: `真实 C++ Core+Runtime(${suiteSummaries.join(', ')}) 在 WSL Ubuntu-24.04 gcc 13.3 ASan+UBSan 下零报告通过`,
      blocking: null,
    };
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
}

export function runCppSanitizerGate({ reuseValidatedBuild = false, lane = 'wasm' } = {}) {
  if (!['all', 'wasm', 'win', 'wsl'].includes(lane)) {
    return failure(`无效 sanitizer lane：${lane}（允许 all|wasm|win|wsl）`);
  }
  if (lane === 'wasm') return runWasmLane({ reuseValidatedBuild });
  if (lane === 'win') return runWinClangClAsanLane();
  if (lane === 'wsl') return runWslGccSanitizerLane();

  const winRes = runWinClangClAsanLane();
  if (winRes.status !== 'passed') return winRes;
  const wslRes = runWslGccSanitizerLane();
  if (wslRes.status !== 'passed') return wslRes;
  const wasmRes = runWasmLane({ reuseValidatedBuild });
  if (wasmRes.status !== 'passed') return wasmRes;
  return {
    name: 'sanitizer',
    status: 'passed',
    summary: `${winRes.summary}；${wslRes.summary}；${wasmRes.summary}`,
    blocking: null,
  };
}

function windowsPathToWsl(value) {
  const match = /^([A-Za-z]):[\\/](.*)$/u.exec(value);
  if (!match) return value.replaceAll('\\', '/');
  return `/mnt/${match[1].toLowerCase()}/${match[2].replaceAll('\\', '/')}`;
}

function missingToolchain(detail) {
  return {
    name: 'sanitizer',
    status: 'skipped',
    summary: `C++ sanitizer 工具链不可用（缺 ${detail}）；无法验证 §15 ASAN+UBSAN 零报告`,
    blocking: {
      code: 'TEST_MATRIX_FAILED',
      severity: 'ERROR',
      message: `C++ sanitizer 工具链不可用（缺 ${detail}）；CI 须提供完整工具链方可验证 §15 零报告`,
    },
  };
}

export function createSanitizerWorkDirectory(parent = resolve(repoRoot, 'temp')) {
  const tempRoot = resolve(repoRoot, 'temp');
  const requestedParent = resolve(parent);
  const requestedRelative = relative(tempRoot, requestedParent);
  if (requestedRelative === '..' || requestedRelative.startsWith(`..${sep}`) || isAbsolute(requestedRelative)) {
    throw new Error(`C++ sanitizer 临时目录必须位于本仓 temp 内：${requestedParent}`);
  }

  try {
    lstatSync(tempRoot);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    try {
      mkdirSync(tempRoot);
    } catch (createError) {
      if (createError.code !== 'EEXIST') throw createError;
    }
  }
  let directory = tempRoot;
  for (const segment of ['', ...requestedRelative.split(sep).filter(Boolean)]) {
    directory = join(directory, segment);
    const info = lstatSync(directory);
    if (!info.isDirectory() || info.isSymbolicLink()) {
      throw new Error(`C++ sanitizer 临时根及祖先必须是普通目录：${directory}`);
    }
  }
  const realParent = realpathSync(requestedParent);
  const realRelative = relative(realpathSync(tempRoot), realParent);
  if (realRelative === '..' || realRelative.startsWith(`..${sep}`) || isAbsolute(realRelative)) {
    throw new Error(`C++ sanitizer 临时目录不得解析到本仓 temp 之外：${requestedParent}`);
  }

  const workDir = mkdtempSync(join(realParent, 'ofsl-sanitizer-cpp-'));
  try {
    writeFileSync(join(workDir, 'README.md'), [
      '# C++ sanitizer 临时目录',
      '',
      '此目录由 OFSL C++ sanitizer gate 为本次运行独立创建，保存 ASAN+UBSAN 编译与运行产物。',
      'gate 的 finally 仅清理本次创建的目录；不要复用其中的产物。',
      '',
    ].join('\n'), { encoding: 'utf8', flag: 'wx' });
    return workDir;
  } catch (error) {
    rmSync(workDir, { recursive: true, force: true });
    throw error;
  }
}

function failure(message) {
  return {
    name: 'sanitizer',
    status: 'failed',
    summary: `C++ sanitizer ${message}`,
    blocking: { code: 'TEST_MATRIX_FAILED', severity: 'ERROR', message: `C++ sanitizer ${message}` },
  };
}

function tailText(text) {
  const lines = text.trim().split(/\r?\n/u);
  const errorIndex = lines.findIndex((line) => /ERROR:\s*(?:AddressSanitizer|LeakSanitizer)|runtime error:/iu.test(line));
  if (errorIndex >= 0) {
    return lines.slice(errorIndex, errorIndex + 10).join(' | ').slice(0, 1600);
  }
  return lines.slice(-8).join(' | ').slice(0, 1600);
}

function main() {
  const laneArg = process.argv.find((arg) => arg.startsWith('--lane='));
  const lane = laneArg ? laneArg.slice('--lane='.length) : 'wasm';
  const gate = runCppSanitizerGate({ lane });
  console.log(`[sanitizer:cpp] ${gate.status}: ${gate.summary}`);
  if (gate.status !== 'passed') {
    process.exit(1);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  main();
}
