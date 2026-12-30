// @aiep ofsl-plan-0014-v222-async-model-and-stdlib-core#feature/wave2-security-p5-and-seal-222
// 系统原语（HTTP MIME/multipart、CIDR、TLS 重定向、walkDir、Glob、Mmap、Terminal、IPC）、Plan0049 沙箱越权负测与双端 ASan+UBSan 验收。
import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { runGenerator } from '../../scripts/generator/generate-from-idl.mjs';
import { resolveOfslOutputLayout } from '../../scripts/lib/ofsl-output-layout.mjs';
import { resolveNativeCmakeToolchain } from '../../scripts/native/native-cmake-toolchain.mjs';
import { resolveNativeTools } from '../../scripts/native/resolve-native-tools.mjs';
import { captureVcvarsEnvironment, runNativeFixture } from '../../scripts/native/run-with-vcvars.mjs';
import { resolveClangClToolchain } from '../../scripts/release/lib/llvm-toolchain.mjs';
import { runTestProcess } from '../framework/run-test-process.mjs';
import { cleanupRepoTempDir, mkRepoTempDir } from '../framework/temp-root.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const SANITIZER_MARKERS = [/runtime error:/i, /AddressSanitizer/i, /UndefinedBehaviorSanitizer/i, /LeakSanitizer/i];

const PLAN0049_RUNTIME_SOURCES = [
  'cpp/runtime/ofsn_runtime.cpp',
  'cpp/runtime/ofsn_context.cpp',
  'cpp/runtime/ofsn_debug.cpp',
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

const CORE_UNITS = ['network_cidr', 'filesystem_glob', 'filesystem_mmap', 'terminal', 'ipc'];
const WINDOWS_SYSTEM_LIBS = ['advapi32.lib', 'bcrypt.lib', 'kernel32.lib'];

function currentTarget() {
  if (process.platform === 'win32') return 'windows-x64';
  if (process.platform === 'linux') return 'linux-x64';
  return null;
}

function runChecked(cmd, args, opts, label) {
  const res = runTestProcess(cmd, args, { encoding: 'utf8', ...opts });
  assert.equal(res.error, undefined, `${label} 执行异常：${res.error?.message}`);
  assert.equal(res.status, 0, `${label} 失败 (exit=${res.status})：\n${res.stdout ?? ''}\n${res.stderr ?? ''}`);
  return res;
}

function ensureGeneratedCapis(workDir, unitNames) {
  const target = currentTarget();
  const layout = resolveOfslOutputLayout({ sourceRoot: repoRoot, outputTarget: target });
  const map = {};
  for (const unit of unitNames) {
    const existing = resolve(layout.paths.generated, `cpp/${unit}/${unit}_c_api.cpp`);
    if (existsSync(existing)) {
      map[unit] = existing;
      continue;
    }
    const genOutRoot = join(workDir, `gen-${unit}`);
    const genRoot = join(genOutRoot, 'gen');
    const res = runGenerator({ moduleName: unit, outputRoot: genOutRoot, generatedRoot: genRoot, outputTarget: target });
    assert.deepEqual(res.failures, [], `${unit} C API 生成失败：${res.failures.join('; ')}`);
    map[unit] = resolve(genRoot, `cpp/${unit}/${unit}_c_api.cpp`);
  }
  return map;
}

function coreSuiteSources(capis) {
  const isWin = process.platform === 'win32';
  const toAbs = (rel) => resolve(repoRoot, rel);
  return [
    ...PLAN0049_RUNTIME_SOURCES.map(toAbs),
    toAbs('cpp/core/network_cidr/network_cidr_core.cpp'),
    toAbs('cpp/core/network_cidr/network_cidr_generated_core_anchor.cpp'),
    toAbs('cpp/core/filesystem_io/filesystem_io_core.cpp'),
    toAbs('cpp/core/filesystem_io/filesystem_io_directory_core.cpp'),
    toAbs('cpp/core/filesystem_glob/filesystem_glob_core.cpp'),
    toAbs('cpp/core/filesystem_glob/filesystem_glob_generated_core_anchor.cpp'),
    toAbs('cpp/core/filesystem_mmap/filesystem_mmap_core.cpp'),
    toAbs('cpp/core/filesystem_mmap/filesystem_mmap_generated_core_anchor.cpp'),
    toAbs('cpp/core/terminal/terminal_core.cpp'),
    toAbs('cpp/core/terminal/terminal_generated_core_anchor.cpp'),
    toAbs(isWin ? 'cpp/pal/terminal/windows/terminal_windows.cpp' : 'cpp/pal/terminal/posix/terminal_posix.cpp'),
    toAbs('cpp/core/ipc/ipc_core.cpp'),
    toAbs('cpp/core/ipc/ipc_generated_core_anchor.cpp'),
    toAbs(isWin ? 'cpp/pal/ipc/windows/ipc_windows.cpp' : 'cpp/pal/ipc/posix/ipc_posix.cpp'),
    ...CORE_UNITS.map((u) => capis[u]),
    toAbs('tests/ipc/native/system_primitives_native_suite.cpp'),
  ];
}

function coreSuiteIncludes() {
  return [
    repoRoot,
    resolve(repoRoot, 'cpp/c_api'),
    resolve(repoRoot, 'cpp/runtime'),
    resolve(repoRoot, 'cpp/core/ofstd'),
    resolve(repoRoot, 'cpp/core/network_cidr'),
    resolve(repoRoot, 'cpp/core/filesystem_glob'),
    resolve(repoRoot, 'cpp/core/filesystem_mmap'),
    resolve(repoRoot, 'cpp/core/terminal'),
    resolve(repoRoot, 'cpp/core/ipc'),
  ];
}

test('用例 1：核实 archive.extractToDirectory 与 network_tls.tlsConnect 均绑定 LEGACY_LITERAL 沙箱隔离路由，且预建 HTTP/TLS/walkDir 实机通过', {
  skip: currentTarget() === null,
  timeout: 240_000,
}, () => {
  const workDir = mkRepoTempDir(repoRoot, ['system-primitives-acceptance'], 'prebuilt-net-fs');
  writeFileSync(join(workDir, 'README.md'), '归属：systemPrimitivesAndSandboxAcceptance.test.mjs；用途：HTTP/TLS/walkDir 实机测试；结束自动清理。\n', 'utf8');
  try {
    // 静态复核 archive_c_api 与 network_tls_c_api 对 MANAGED_R1 MiniApp guest 均物理拒绝
    const readFullGlue = (entryPath, prefix) => {
      const dir = dirname(entryPath);
      const parts = readdirSync(dir)
        .filter((name) => name === `${prefix}_c_api.cpp` || name.startsWith(`${prefix}_c_api.part-`))
        .sort();
      return parts.map((name) => readFileSync(resolve(dir, name), 'utf8')).join('\n');
    };
    const capis = ensureGeneratedCapis(workDir, ['archive', 'network_tls']);
    const tlsGlue = readFullGlue(capis.network_tls, 'network_tls');
    assert.match(tlsGlue, /ofsn_tls_connect[\s\S]*?OFSN_AUTHORIZATION_ROUTE_LEGACY_LITERAL/u, 'ofsn_tls_connect 必须阻断 MANAGED_R1 guest');
    const arcGlue = readFullGlue(capis.archive, 'archive');
    assert.match(arcGlue, /ofsn_archive_directory_decode[\s\S]*?OFSN_AUTHORIZATION_ROUTE_LEGACY_LITERAL/u, 'ofsn_archive_directory_decode 必须阻断 MANAGED_R1 guest');

    const target = currentTarget();
    const layout = resolveOfslOutputLayout({ sourceRoot: repoRoot, outputTarget: target });
    const nativeRoot = resolve(layout.paths.libraries, 'native');
    const driverCpp = resolve(repoRoot, 'tests/ipc/native/system_primitives_native_suite.cpp');
    const cApiInc = resolve(repoRoot, 'cpp/c_api');
    const runtimeInc = resolve(repoRoot, 'cpp/runtime');

    // 复用预建的 filesystem / network_http / network_tls / archive 库（filesystem 置首位确保 walkDir 命中同模块 context 句柄表）
    const prebuiltGroups = [
      { dir: 'filesystem', name: 'ofsl_filesystem' },
      { dir: 'network_http', name: 'ofsl_network_http' },
      { dir: 'network_tls', name: 'ofsl_network_tls' },
      { dir: 'archive', name: 'ofsl_archive' },
    ];

    if (process.platform === 'win32') {
      const impLibs = [];
      for (const g of prebuiltGroups) {
        const modDir = resolve(nativeRoot, g.dir);
        const imp = resolve(modDir, `${g.name}.lib`);
        const dll = resolve(modDir, `${g.name}.dll`);
        assert.ok(existsSync(imp) && existsSync(dll), `缺少预建 Windows 产物：${dll}`);
        impLibs.push(imp);
        copyFileSync(dll, join(workDir, `${g.name}.dll`));
      }
      const netRtDll = resolve(nativeRoot, 'network-providers/ofsl_network_native_runtime_v1.dll');
      if (existsSync(netRtDll)) copyFileSync(netRtDll, join(workDir, 'ofsl_network_native_runtime_v1.dll'));
      const tools = resolveNativeTools();
      const toolchain = resolveNativeCmakeToolchain({ vcvars: tools.vcvars, cwd: repoRoot });
      const exePath = join(workDir, 'sys_prebuilt_net_fs.exe');
      runChecked(
        toolchain.compiler,
        [
          '/nologo', '/std:c++20', '/EHsc', '/O2', '/MT', '/utf-8', '/DNOMINMAX',
          '/DOFSL_SYS_MODE_PREBUILT_NET_FS=1',
          `/I${cApiInc}`, `/I${runtimeInc}`,
          driverCpp, `/Fo${join(workDir, 'netfs.obj')}`, `/Fe${exePath}`,
          '/link', ...impLibs,
        ],
        { cwd: repoRoot, env: toolchain.executionEnvironment, timeout: 120_000 },
        '编译 HTTP/TLS/walkDir Native 套件',
      );
      const run = runChecked(exePath, [join(workDir, 'fs-work')], { cwd: workDir, env: toolchain.executionEnvironment, timeout: 120_000 }, '运行 HTTP/TLS/walkDir Native 套件');
      assert.ok(`${run.stdout}${run.stderr}`.includes('SYSTEM_PRIMITIVES_PREBUILT_NET_FS_OK'), '缺少通过标记');
      return;
    }

    const soPaths = prebuiltGroups.map((g) => resolve(nativeRoot, g.dir, `lib${g.name}.so`));
    assert.ok(soPaths.every((p) => existsSync(p)), `Linux 缺少预建库：${soPaths.filter((p) => !existsSync(p)).join(', ')}`);
    const rpath = [...prebuiltGroups.map((g) => resolve(nativeRoot, g.dir)), resolve(nativeRoot, 'network-providers')].join(':');
    const exePath = join(workDir, 'sys_prebuilt_net_fs');
    runChecked(
      'g++',
      [
        '-pipe', '-std=c++20', '-O2', '-pthread', '-DOFSL_SYS_MODE_PREBUILT_NET_FS=1',
        '-I', cApiInc, '-I', runtimeInc,
        driverCpp, ...soPaths, `-Wl,-rpath,${rpath}`, '-o', exePath,
      ],
      { cwd: repoRoot, timeout: 120_000 },
      '编译 Linux HTTP/TLS/walkDir Native 套件',
    );
    const run = runChecked(exePath, [join(workDir, 'fs-work')], { cwd: workDir, timeout: 120_000 }, '运行 Linux HTTP/TLS/walkDir Native 套件');
    assert.ok(`${run.stdout}${run.stderr}`.includes('SYSTEM_PRIMITIVES_PREBUILT_NET_FS_OK'), '缺少通过标记');
  } finally {
    cleanupRepoTempDir(repoRoot, workDir);
  }
});

test('用例 2：CIDR/Glob/Mmap/Terminal/IPC(1200 并发) + Plan0049 Managed Guest 沙箱越权负测 Native 实机通过', {
  skip: currentTarget() === null,
  timeout: 360_000,
}, () => {
  const workDir = mkRepoTempDir(repoRoot, ['system-primitives-acceptance'], 'core-ipc-sandbox');
  writeFileSync(join(workDir, 'README.md'), '归属：systemPrimitivesAndSandboxAcceptance.test.mjs；用途：系统原语与沙箱实机测试；结束自动清理。\n', 'utf8');
  try {
    const capis = ensureGeneratedCapis(workDir, CORE_UNITS);
    const exePath = join(workDir, process.platform === 'win32' ? 'sys_core_ipc_sandbox.exe' : 'sys_core_ipc_sandbox');
    const res = runNativeFixture({
      cwd: workDir,
      sources: coreSuiteSources(capis),
      includeDirectories: coreSuiteIncludes(),
      output: exePath,
      linkLibraries: process.platform === 'win32' ? WINDOWS_SYSTEM_LIBS : ['-lrt'],
      runArguments: [join(workDir, 'fs-work')],
      env: process.platform === 'win32'
        ? { ...process.env, CL: [process.env.CL, '/MP4'].filter(Boolean).join(' ') }
        : process.env,
      label: 'system_primitives core+ipc+sandbox',
      compileTimeout: 300_000,
      runTimeout: 120_000,
    });
    assert.equal(res.compile.status, 0, `编译失败：\n${res.compile.stdout ?? ''}\n${res.compile.stderr ?? ''}`);
    assert.equal(res.run?.status, 0, `运行失败：\n${res.run?.stdout ?? ''}\n${res.run?.stderr ?? ''}`);
    assert.ok(`${res.run?.stdout ?? ''}${res.run?.stderr ?? ''}`.includes('SYSTEM_PRIMITIVES_CORE_IPC_SANDBOX_OK'), '缺少通过标记');
  } finally {
    cleanupRepoTempDir(repoRoot, workDir);
  }
});

test('用例 3：Windows(clang-cl) / Linux(g++ -pipe) ASan+UBSan 零报告验收系统原语、IPC 1200 并发与沙箱越权', {
  skip: currentTarget() === null,
  timeout: 900_000,
}, () => {
  const workDir = mkRepoTempDir(repoRoot, ['system-primitives-acceptance'], 'asan-ubsan');
  writeFileSync(join(workDir, 'README.md'), '归属：systemPrimitivesAndSandboxAcceptance.test.mjs；用途：ASan+UBSan 系统原语测试；结束自动清理。\n', 'utf8');
  try {
    const capis = ensureGeneratedCapis(workDir, CORE_UNITS);
    const sources = coreSuiteSources(capis);
    const includes = coreSuiteIncludes();

    if (process.platform === 'win32') {
      const llvm = resolveClangClToolchain();
      assert.equal(llvm.asanAvailable, true, `缺少 Windows LLVM ASan 工具链：${llvm.missing.join(' / ')}`);
      const tools = resolveNativeTools();
      const vcEnv = captureVcvarsEnvironment({ vcvars: tools.vcvars, cwd: repoRoot, temporaryDirectory: workDir });
      copyFileSync(llvm.asanDll, join(workDir, basename(llvm.asanDll)));
      const objDir = join(workDir, 'obj');
      mkdirSync(objDir, { recursive: true });
      const exePath = join(workDir, 'win_asan_sys_suite.exe');
      runChecked(
        llvm.clangCl,
        [
          '/nologo', '/std:c++20', '/EHsc', '/utf-8', '/MD', '/O1', '/Zi', '/DNOMINMAX',
          '-fsanitize=address,undefined', '-fno-sanitize-recover=all', '/D_DISABLE_STL_ANNOTATION',
          ...includes.map((d) => `/I${d}`),
          ...sources,
          `/Fo${objDir}\\`,
          `/Fd${join(workDir, 'win_asan_sys.pdb')}`,
          `/Fe${exePath}`,
          '/link', `/wholearchive:${llvm.asanThunk}`, llvm.asanLib, ...WINDOWS_SYSTEM_LIBS,
        ],
        { cwd: repoRoot, env: vcEnv, timeout: 360_000 },
        'Windows clang-cl ASan+UBSan 编译系统原语套件',
      );
      const run = runChecked(
        exePath,
        [join(workDir, 'fs-work')],
        {
          cwd: workDir,
          env: { ...vcEnv, ASAN_OPTIONS: 'halt_on_error=1', UBSAN_OPTIONS: 'print_stacktrace=1:halt_on_error=1' },
          timeout: 180_000,
        },
        'Windows ASan+UBSan 运行系统原语套件',
      );
      const out = `${run.stdout ?? ''}${run.stderr ?? ''}`;
      for (const marker of SANITIZER_MARKERS) assert.equal(marker.test(out), false, `Windows ASan+UBSan 检出报告：\n${out}`);
      assert.ok(out.includes('SYSTEM_PRIMITIVES_CORE_IPC_SANDBOX_OK'), `缺少通过标记：\n${out}`);
      return;
    }

    const exePath = join(workDir, 'linux_asan_sys_suite');
    runChecked(
      'g++',
      [
        '-pipe', '-std=c++20', '-fexceptions', '-pthread', '-O1', '-g',
        '-fsanitize=address,undefined', '-fno-sanitize-recover=all',
        ...includes.flatMap((d) => ['-I', d]),
        ...sources,
        '-lrt',
        '-o', exePath,
      ],
      { cwd: repoRoot, timeout: 600_000 },
      'Linux g++ ASan+UBSan 编译系统原语套件',
    );
    const run = runChecked(
      exePath,
      [join(workDir, 'fs-work')],
      {
        cwd: workDir,
        env: { ...process.env, ASAN_OPTIONS: 'halt_on_error=1', UBSAN_OPTIONS: 'print_stacktrace=1:halt_on_error=1' },
        timeout: 180_000,
      },
      'Linux g++ ASan+UBSan 运行系统原语套件',
    );
    const out = `${run.stdout ?? ''}${run.stderr ?? ''}`;
    for (const marker of SANITIZER_MARKERS) assert.equal(marker.test(out), false, `Linux ASan+UBSan 检出报告：\n${out}`);
    assert.ok(out.includes('SYSTEM_PRIMITIVES_CORE_IPC_SANDBOX_OK'), `缺少通过标记：\n${out}`);
  } finally {
    cleanupRepoTempDir(repoRoot, workDir);
  }
});
