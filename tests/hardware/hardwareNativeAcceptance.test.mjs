// @aiep ofsl-plan-0013-v221-hardware-info-and-device-identity#feature/wave2-hardware-pkg-and-seal
// v2.21 hardware 与 device_identity 跨平台（Windows / Linux）Native 实机 + Plan0049 权限负测 + ASan/UBSan 验收入口。
import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { runGenerator } from '../../scripts/generator/generate-from-idl.mjs';
import { resolveOfslOutputLayout } from '../../scripts/lib/ofsl-output-layout.mjs';
import { resolveNativeTools } from '../../scripts/native/resolve-native-tools.mjs';
import { captureVcvarsEnvironment, runNativeFixture } from '../../scripts/native/run-with-vcvars.mjs';
import { resolveClangClToolchain } from '../../scripts/release/lib/llvm-toolchain.mjs';
import { runTestProcess } from '../framework/run-test-process.mjs';
import { cleanupRepoTempDir, mkRepoTempDir } from '../framework/temp-root.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const SANITIZER_MARKERS = [/runtime error:/i, /AddressSanitizer/i, /UndefinedBehaviorSanitizer/i, /LeakSanitizer/i];

const HARDWARE_CORE_SOURCES = [
  'cpp/core/hardware/ram_info_core.cpp',
  'cpp/core/hardware/cpu_list_core.cpp',
  'cpp/core/hardware/power_info_core.cpp',
  'cpp/core/hardware/battery_list_core.cpp',
  'cpp/core/hardware/hardware_inventory_core.cpp',
  'cpp/core/hardware/hardware_fingerprint_core.cpp',
  'cpp/core/hardware/hardware_identifier_core.cpp',
];

const DEVICE_IDENTITY_CORE_SOURCES = [
  'cpp/core/device_identity/device_identity_core.cpp',
  'cpp/core/device_identity/device_identity_attestation.cpp',
];

const HARDWARE_PAL_SHARED_SOURCES = [
  'cpp/pal/hardware/hardware_identity_l0.cpp',
  'cpp/pal/hardware/hardware_smbios_edid_tpm.cpp',
];

const HARDWARE_PAL_WINDOWS_SOURCES = [
  'cpp/pal/hardware/windows/cpu_list_windows.cpp',
  'cpp/pal/hardware/windows/ram_info_windows.cpp',
  'cpp/pal/hardware/windows/power_info_windows.cpp',
  'cpp/pal/hardware/windows/hardware_battery_list_windows.cpp',
  'cpp/pal/hardware/windows/hardware_extended_windows_hw.cpp',
  'cpp/pal/hardware/windows/hardware_extended_windows_id.cpp',
];

const HARDWARE_PAL_LINUX_SOURCES = [
  'cpp/pal/hardware/linux/cpu_list_linux.cpp',
  'cpp/pal/hardware/linux/ram_info_linux.cpp',
  'cpp/pal/hardware/linux/power_info_linux.cpp',
  'cpp/pal/hardware/linux/hardware_battery_list_linux.cpp',
  'cpp/pal/hardware/linux/hardware_extended_linux_hw.cpp',
  'cpp/pal/hardware/linux/hardware_extended_linux_id.cpp',
];

const MINIMAL_RUNTIME_SOURCES = [
  'cpp/runtime/ofsn_runtime.cpp',
  'cpp/runtime/ofsn_context.cpp',
  'cpp/runtime/ofsn_debug.cpp',
];

const PLAN0049_RUNTIME_SOURCES = [
  ...MINIMAL_RUNTIME_SOURCES,
  'cpp/runtime/ofsn_authority.cpp',
  'cpp/runtime/ofsn_authority_database.cpp',
  'cpp/runtime/ofsn_authority_tokens.cpp',
  'cpp/runtime/ofsn_authority_operations.cpp',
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
];

const WINDOWS_SYSTEM_LIBS = [
  'advapi32.lib',
  'iphlpapi.lib',
  'kernel32.lib',
  'psapi.lib',
  'setupapi.lib',
  'bcrypt.lib',
  'crypt32.lib',
  'user32.lib',
  'ws2_32.lib',
];

// 在当前目标 dist 构建槽（或显式指定的 OFSL_BOTAN_BUILD_ROOT）中定位已编译的 vendored Botan 静态库与公开头文件目录。
function findBuiltBotan(target) {
  const layout = resolveOfslOutputLayout({ sourceRoot: repoRoot, outputTarget: target });
  const candidateRoots = [
    process.env.OFSL_BOTAN_BUILD_ROOT ? resolve(process.env.OFSL_BOTAN_BUILD_ROOT) : null,
    resolve(layout.paths.runRoot, 'build'),
  ].filter(Boolean);
  const libNames = process.platform === 'win32'
    ? ['botan.lib', 'botan-3.lib']
    : ['libbotan.a', 'libbotan-3.a', 'botan.lib'];

  for (const buildRoot of candidateRoots) {
    if (!existsSync(buildRoot)) continue;
    for (const entry of readdirSync(buildRoot, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const botanDir = resolve(buildRoot, entry.name, 'third_party', 'botan');
      const incDir = resolve(botanDir, 'build', 'include', 'public');
      if (!existsSync(incDir)) continue;
      for (const libName of libNames) {
        const libPath = resolve(botanDir, libName);
        if (existsSync(libPath)) {
          return { libPath, includeDir: incDir };
        }
      }
    }
  }
  return null;
}

const INCLUDE_DIRS = [
  repoRoot,
  resolve(repoRoot, 'cpp/c_api'),
  resolve(repoRoot, 'cpp/runtime'),
  resolve(repoRoot, 'cpp/core/hardware'),
  resolve(repoRoot, 'cpp/core/device_identity'),
  resolve(repoRoot, 'cpp/core/ofstd'),
];

function currentPlatformTarget() {
  if (process.platform === 'win32') return 'windows-x64';
  if (process.platform === 'linux') return 'linux-x64';
  return null;
}

function platformPalSources() {
  if (process.platform === 'win32') return HARDWARE_PAL_WINDOWS_SOURCES;
  if (process.platform === 'linux') return HARDWARE_PAL_LINUX_SOURCES;
  throw new Error(`当前平台不受支持：${process.platform}`);
}

function ensureGeneratedCapiFiles(workDir) {
  const target = currentPlatformTarget();
  const layout = resolveOfslOutputLayout({ sourceRoot: repoRoot, outputTarget: target });
  const existingHw = resolve(layout.paths.generated, 'cpp/hardware/hardware_c_api.cpp');
  const existingDi = resolve(layout.paths.generated, 'cpp/device_identity/device_identity_c_api.cpp');
  if (existsSync(existingHw) && existsSync(existingDi)) {
    return { hardwareCapi: existingHw, deviceIdentityCapi: existingDi };
  }
  const genOutRoot = join(workDir, 'gen-capi');
  const genRoot = join(genOutRoot, 'gen');
  for (const moduleName of ['hardware', 'device_identity']) {
    const res = runGenerator({
      moduleName,
      outputRoot: genOutRoot,
      generatedRoot: genRoot,
      outputTarget: target,
    });
    assert.deepEqual(res.failures, [], `${moduleName} C API 胶水生成失败：${res.failures.join('; ')}`);
  }
  return {
    hardwareCapi: resolve(genRoot, 'cpp/hardware/hardware_c_api.cpp'),
    deviceIdentityCapi: resolve(genRoot, 'cpp/device_identity/device_identity_c_api.cpp'),
  };
}

function buildSuiteSpecList(gen, botan) {
  const toAbs = (rel) => resolve(repoRoot, rel);
  const pal = [...HARDWARE_PAL_SHARED_SOURCES, ...platformPalSources()].map(toAbs);
  const hwCore = HARDWARE_CORE_SOURCES.map(toAbs);
  const diCore = DEVICE_IDENTITY_CORE_SOURCES.map(toAbs);

  return [
    {
      id: 'hardware_identity_native_suite',
      driver: toAbs('tests/hardware/native/hardware_identity_native_suite.cpp'),
      sources: [
        gen.hardwareCapi,
        gen.deviceIdentityCapi,
        ...hwCore,
        ...diCore,
        ...pal,
        ...MINIMAL_RUNTIME_SOURCES.map(toAbs),
        toAbs('tests/hardware/native/hardware_identity_native_suite.cpp'),
      ],
      extraIncludeDirs: botan ? [botan.includeDir] : [],
      extraLinkLibs: botan ? [botan.libPath] : [],
      usesBotan: Boolean(botan),
      marker: 'HARDWARE_IDENTITY_NATIVE_SUITE_OK',
    },
    {
      id: 'plan0049_authority_suite',
      driver: toAbs('tests/hardware/native/hardware_plan0049_authority_suite.cpp'),
      sources: [
        gen.hardwareCapi,
        ...hwCore,
        ...pal,
        ...PLAN0049_RUNTIME_SOURCES.map(toAbs),
        toAbs('tests/hardware/native/hardware_plan0049_authority_suite.cpp'),
      ],
      extraIncludeDirs: [],
      extraLinkLibs: [],
      usesBotan: false,
      marker: 'HARDWARE_PLAN0049_AUTHORITY_SUITE_OK',
    },
  ];
}

function writeTempReadme(dirPath, note) {
  writeFileSync(
    join(dirPath, 'README.md'),
    `# v2.21 hardware Native 验收临时目录\n\n归属：tests/hardware/hardwareNativeAcceptance.test.mjs。\n用途：${note}\n保留条件：测试结束由 finally 自动清理。\n`,
    'utf8',
  );
}

function resolveWindowsAsanStaticThunk(llvm) {
  const candidate = llvm.asanThunk?.replace('asan_dynamic_runtime_thunk', 'asan_static_runtime_thunk') ?? null;
  assert.ok(candidate && existsSync(candidate), `缺少 Windows LLVM 静态 CRT ASan thunk：${candidate}`);
  return candidate;
}

function compileWindowsSharedAsanObjects(workDir, sharedSources, vcEnv, llvm) {
  const objDir = join(workDir, 'obj-shared');
  mkdirSync(objDir, { recursive: true });
  const compile = runTestProcess(
    llvm.clangCl,
    [
      '/nologo', '/std:c++20', '/EHsc', '/utf-8', '/MT', '/c',
      '-fsanitize=address,undefined', '-fno-sanitize-recover=all',
      '/D_DISABLE_STL_ANNOTATION', '/Zi', '/O1',
      ...INCLUDE_DIRS.map((dir) => `/I${dir}`),
      ...sharedSources,
      `/Fo${objDir}\\`,
      `/Fd${join(workDir, 'win_asan_shared.pdb')}`,
    ],
    { cwd: repoRoot, env: vcEnv, encoding: 'utf8', timeout: 240_000 },
  );
  assert.equal(compile.error, undefined, `clang-cl 共享对象编译异常：${compile.error?.message}`);
  assert.equal(
    compile.status,
    0,
    `Windows clang-cl ASan+UBSan 共享对象编译失败：\n${compile.stdout ?? ''}\n${compile.stderr ?? ''}`,
  );
  return sharedSources.map((src) => {
    const base = src.split(/[\\/]/u).at(-1).replace(/\.cpp$/u, '.obj');
    return join(objDir, base);
  });
}

function runWindowsClangClSanitizerSuite(workDir, suite, sharedSet, sharedObjs, vcEnv, llvm, asanStaticThunk) {
  const objDir = join(workDir, `obj-${suite.id}`);
  mkdirSync(objDir, { recursive: true });
  const exePath = join(workDir, `win_asan_${suite.id}.exe`);
  const pdbPath = join(workDir, `win_asan_${suite.id}.pdb`);
  const extraSources = suite.sources.filter((src) => !sharedSet.has(src));

  const compile = runTestProcess(
    llvm.clangCl,
    [
      '/nologo', '/std:c++20', '/EHsc', '/utf-8', '/MT',
      '-fsanitize=address,undefined', '-fno-sanitize-recover=all',
      '/D_DISABLE_STL_ANNOTATION', '/Zi', '/O1',
      ...INCLUDE_DIRS.map((dir) => `/I${dir}`),
      ...(suite.extraIncludeDirs ?? []).map((dir) => `/I${dir}`),
      ...extraSources,
      ...sharedObjs,
      `/Fo${objDir}\\`,
      `/Fd${pdbPath}`,
      `/Fe${exePath}`,
      '/link',
      `/wholearchive:${asanStaticThunk}`,
      llvm.asanLib,
      ...(suite.extraLinkLibs ?? []),
      ...WINDOWS_SYSTEM_LIBS,
    ],
    { cwd: repoRoot, env: vcEnv, encoding: 'utf8', timeout: 240_000 },
  );
  assert.equal(compile.error, undefined, `clang-cl 执行异常(${suite.id})：${compile.error?.message}`);
  assert.equal(
    compile.status,
    0,
    `Windows clang-cl ASan+UBSan 编译失败(${suite.id})：\n${compile.stdout ?? ''}\n${compile.stderr ?? ''}`,
  );

  // 混链非 ASan 静态库 botan.lib 时关闭跨 TU 容器容量误报，保留全部堆/栈越界、UAF、双重释放与 UBSan 检测。
  const asanOptions = suite.usesBotan ? 'halt_on_error=1:detect_container_overflow=0' : 'halt_on_error=1';
  const run = runTestProcess(exePath, [], {
    cwd: workDir,
    env: {
      ...vcEnv,
      ASAN_OPTIONS: asanOptions,
      UBSAN_OPTIONS: 'print_stacktrace=1:halt_on_error=1',
    },
    encoding: 'utf8',
    timeout: 90_000,
  });
  const output = `${run.stdout ?? ''}${run.stderr ?? ''}`;
  assert.equal(run.error, undefined, `ASan+UBSan 运行异常(${suite.id})：${run.error?.message}`);
  assert.equal(run.status, 0, `Windows ASan+UBSan 运行失败(${suite.id})：\n${output}`);
  for (const marker of SANITIZER_MARKERS) {
    assert.equal(marker.test(output), false, `Windows ASan+UBSan 检出报告(${suite.id})：\n${output}`);
  }
  assert.ok(output.includes(suite.marker), `Windows ASan+UBSan 缺少通过标记 ${suite.marker}：\n${output}`);
}

function compileLinuxSharedAsanObjects(workDir, sharedSources) {
  const objDir = join(workDir, 'obj-shared-linux');
  mkdirSync(objDir, { recursive: true });
  const compile = runTestProcess(
    'g++',
    [
      '-pipe', '-std=c++20', '-fexceptions', '-pthread', '-c',
      '-fsanitize=address,undefined', '-fno-sanitize-recover=all', '-O1', '-g',
      ...INCLUDE_DIRS.flatMap((dir) => ['-I', dir]),
      ...sharedSources,
    ],
    { cwd: objDir, encoding: 'utf8', timeout: 600_000 },
  );
  assert.equal(compile.error, undefined, `g++ ASan 共享对象编译异常：${compile.error?.message}`);
  assert.equal(
    compile.status,
    0,
    `Linux g++ ASan+UBSan 共享对象编译失败：\n${compile.stdout ?? ''}\n${compile.stderr ?? ''}`,
  );
  return sharedSources.map((src) => {
    const base = src.split(/[\\/]/u).at(-1).replace(/\.cpp$/u, '.o');
    return join(objDir, base);
  });
}

function runLinuxGccSanitizerSuite(workDir, suite, sharedSet, sharedObjs) {
  const exePath = join(workDir, `linux_asan_${suite.id}`);
  const extraSources = suite.sources.filter((src) => !sharedSet.has(src));
  const compile = runTestProcess(
    'g++',
    [
      '-pipe', '-std=c++20', '-fexceptions', '-pthread',
      '-fsanitize=address,undefined', '-fno-sanitize-recover=all', '-O1', '-g',
      ...INCLUDE_DIRS.flatMap((dir) => ['-I', dir]),
      ...(suite.extraIncludeDirs ?? []).flatMap((dir) => ['-isystem', dir]),
      ...extraSources,
      ...sharedObjs,
      ...(suite.extraLinkLibs ?? []),
      '-o', exePath,
    ],
    { cwd: repoRoot, encoding: 'utf8', timeout: 600_000 },
  );
  assert.equal(compile.error, undefined, `g++ ASan 执行异常(${suite.id})：${compile.error?.message}`);
  assert.equal(
    compile.status,
    0,
    `Linux g++ ASan+UBSan 编译失败(${suite.id})：\n${compile.stdout ?? ''}\n${compile.stderr ?? ''}`,
  );

  const asanOptions = suite.usesBotan ? 'halt_on_error=1:detect_container_overflow=0' : 'halt_on_error=1';
  const run = runTestProcess(exePath, [], {
    cwd: workDir,
    env: {
      ...process.env,
      ASAN_OPTIONS: asanOptions,
      UBSAN_OPTIONS: 'print_stacktrace=1:halt_on_error=1',
    },
    encoding: 'utf8',
    timeout: 90_000,
  });
  const output = `${run.stdout ?? ''}${run.stderr ?? ''}`;
  assert.equal(run.error, undefined, `Linux ASan 运行异常(${suite.id})：${run.error?.message}`);
  assert.equal(run.status, 0, `Linux g++ ASan+UBSan 运行失败(${suite.id})：\n${output}`);
  for (const marker of SANITIZER_MARKERS) {
    assert.equal(marker.test(output), false, `Linux ASan+UBSan 检出报告(${suite.id})：\n${output}`);
  }
  assert.ok(output.includes(suite.marker), `Linux ASan+UBSan 缺少通过标记 ${suite.marker}：\n${output}`);
}

test('用例 1：校验本平台已构建 hardware 与 device_identity 增量原生与生成产物存在', {
  skip: currentPlatformTarget() === null,
}, () => {
  const target = currentPlatformTarget();
  const layout = resolveOfslOutputLayout({ sourceRoot: repoRoot, outputTarget: target });
  const hwLibDir = resolve(layout.paths.libraries, 'native/hardware');
  const diLibDir = resolve(layout.paths.libraries, 'native/device_identity');

  if (process.platform === 'win32') {
    for (const required of [
      resolve(hwLibDir, 'ofsl_hardware.dll'),
      resolve(hwLibDir, 'ofsl_hardware.lib'),
      resolve(hwLibDir, 'ofsl_hardware_cpp_sdk_static.lib'),
      resolve(diLibDir, 'ofsl_device_identity.dll'),
      resolve(diLibDir, 'ofsl_device_identity.lib'),
      resolve(diLibDir, 'ofsl_device_identity_cpp_sdk_static.lib'),
      resolve(layout.paths.generated, 'cpp/hardware/hardware_c_api.cpp'),
      resolve(layout.paths.generated, 'cpp/device_identity/device_identity_c_api.cpp'),
    ]) {
      assert.equal(existsSync(required), true, `缺少 Windows 增量构建产物：${required}`);
    }
  } else {
    // Linux 在 build:profiles 后可产出 libofsl_*.so 与 .a；若尚未独立构建仍可由后续测试通过源码编测验证。
    assert.equal(existsSync(resolve(repoRoot, 'cpp/c_api/ofsn_hardware.h')), true, '缺少 ofsn_hardware.h');
    assert.equal(existsSync(resolve(repoRoot, 'cpp/c_api/ofsn_device_identity.h')), true, '缺少 ofsn_device_identity.h');
  }
});

test('用例 2：Native 实机全链路、Plan0049 权限负测与 >=1200 并发压测双套件通过', {
  skip: currentPlatformTarget() === null,
  timeout: 300_000,
}, () => {
  const workDir = mkRepoTempDir(repoRoot, ['hardware-v221'], 'native');
  writeTempReadme(workDir, '编译并执行 hardware_identity_native_suite 与 hardware_plan0049_authority_suite');
  try {
    const botan = findBuiltBotan(currentPlatformTarget());
    assert.ok(botan !== null, `未在 dist/${currentPlatformTarget()} 下找到已构建的 vendored Botan 静态库`);
    const gen = ensureGeneratedCapiFiles(workDir);
    const suites = buildSuiteSpecList(gen, botan);
    for (const suite of suites) {
      const output = join(workDir, process.platform === 'win32' ? `${suite.id}.exe` : suite.id);
      const res = runNativeFixture({
        cwd: workDir,
        sources: suite.sources,
        includeDirectories: INCLUDE_DIRS,
        systemIncludeDirectories: suite.extraIncludeDirs ?? [],
        output,
        linkLibraries: [
          ...(suite.extraLinkLibs ?? []),
          ...(process.platform === 'win32' ? WINDOWS_SYSTEM_LIBS : []),
        ],
        env: process.platform === 'win32'
          ? { ...process.env, CL: [process.env.CL, '/MP4'].filter(Boolean).join(' ') }
          : process.env,
        label: `v2.21 hardware ${suite.id}`,
        compileTimeout: 240_000,
        runTimeout: 90_000,
      });
      assert.equal(
        res.compile.status,
        0,
        `${suite.id} 编译失败：\n${res.compile.stdout ?? ''}\n${res.compile.stderr ?? ''}`,
      );
      assert.ok(res.run, `${suite.id} 必须实际执行产物`);
      const outputText = `${res.run.stdout ?? ''}${res.run.stderr ?? ''}`;
      assert.equal(res.run.status, 0, `${suite.id} 运行失败：\n${outputText}`);
      assert.ok(outputText.includes(suite.marker), `${suite.id} 缺少通过标记 ${suite.marker}：\n${outputText}`);
    }
  } finally {
    cleanupRepoTempDir(repoRoot, workDir);
  }
});

test('用例 3：Windows(clang-cl) / Linux(g++) ASan+UBSan 双套件零报告通过', {
  skip: currentPlatformTarget() === null,
  timeout: 900_000,
}, () => {
  const workDir = mkRepoTempDir(repoRoot, ['hardware-v221'], 'asan-ubsan');
  writeTempReadme(workDir, '使用 ASan+UBSan 编译并实跑 hardware_identity_native_suite 与 hardware_plan0049_authority_suite');
  try {
    const botan = findBuiltBotan(currentPlatformTarget());
    assert.ok(botan !== null, `未在 dist/${currentPlatformTarget()} 下找到已构建的 vendored Botan 静态库`);
    const gen = ensureGeneratedCapiFiles(workDir);
    const suites = buildSuiteSpecList(gen, botan);

    if (process.platform === 'win32') {
      const llvm = resolveClangClToolchain();
      assert.equal(llvm.asanAvailable, true, `缺少 Windows LLVM ASan 工具链：${llvm.missing.join(' / ')}`);
      const asanStaticThunk = resolveWindowsAsanStaticThunk(llvm);
      const tools = resolveNativeTools();
      const vcEnv = captureVcvarsEnvironment({
        vcvars: tools.vcvars,
        cwd: repoRoot,
        temporaryDirectory: workDir,
      });
      copyFileSync(llvm.asanDll, join(workDir, basename(llvm.asanDll)));
      const sharedSources = suites[0].sources.filter((src) => suites[1].sources.includes(src));
      const sharedSet = new Set(sharedSources);
      const sharedObjs = compileWindowsSharedAsanObjects(workDir, sharedSources, vcEnv, llvm);
      for (const suite of suites) {
        runWindowsClangClSanitizerSuite(workDir, suite, sharedSet, sharedObjs, vcEnv, llvm, asanStaticThunk);
      }
    } else {
      const sharedSources = suites[0].sources.filter((src) => suites[1].sources.includes(src));
      const sharedSet = new Set(sharedSources);
      const sharedObjs = compileLinuxSharedAsanObjects(workDir, sharedSources);
      for (const suite of suites) {
        runLinuxGccSanitizerSuite(workDir, suite, sharedSet, sharedObjs);
      }
    }
  } finally {
    cleanupRepoTempDir(repoRoot, workDir);
  }
});
