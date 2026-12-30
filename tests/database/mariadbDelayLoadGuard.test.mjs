// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave1c-security-baseline-and-fixes
// FIX-16 / SEC-32 Windows libmariadb.dll /DELAYLOAD 绝对路径钩子真实负向与对照验证。
// 核查 CMake 硬化/延迟加载接线、dumpbin 5 项 PE 硬化与 DELAYLOAD 表，并实证同级缺 libmariadb.dll 时绝不回退加载 CWD 伪造 DLL。
import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { resolveCmakeTools } from '../../scripts/cmake/resolve-cmake-tools.mjs';
import { resolveOfslNativeOutputRoots, resolveOfslOutputLayoutBinding } from '../../scripts/lib/ofsl-output-layout.mjs';
import { createNativeCmakeConfiguration, resolveNativeCmakeToolchain } from '../../scripts/native/native-cmake-toolchain.mjs';
import { resolveNativeTools } from '../../scripts/native/resolve-native-tools.mjs';
import { runWithVcvars } from '../../scripts/native/run-with-vcvars.mjs';
import { runCommandResult } from '../framework/run-command.mjs';
import { cleanupRepoTempDir, mkRepoTempDir } from '../framework/temp-root.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const probeSourcePath = resolve(repoRoot, 'tests/database/native/mariadb_delayload_guard_probe.cpp');

const FAKE_MARIADB_DLL_SOURCE = [
  '#define WIN32_LEAN_AND_MEAN',
  '#include <windows.h>',
  'BOOL WINAPI DllMain(HINSTANCE inst, DWORD reason, LPVOID) {',
  '  if (reason == DLL_PROCESS_ATTACH) {',
  '    wchar_t path[1024] = {};',
  '    DWORD len = GetModuleFileNameW(inst, path, 1024);',
  '    if (len > 0 && len < 1000) {',
  '      while (len > 0 && path[len - 1] != L\'\\\\\' && path[len - 1] != L\'/\') --len;',
  '      const wchar_t* suffix = L"pwned.marker";',
  '      DWORD i = 0;',
  '      for (; suffix[i] != L\'\\0\' && (len + i) < 1022; ++i) path[len + i] = suffix[i];',
  '      path[len + i] = L\'\\0\';',
  '      HANDLE h = CreateFileW(path, GENERIC_WRITE, 0, nullptr, CREATE_ALWAYS, FILE_ATTRIBUTE_NORMAL, nullptr);',
  '      if (h != INVALID_HANDLE_VALUE) { DWORD w = 0; WriteFile(h, "HIJACKED", 8, &w, nullptr); CloseHandle(h); }',
  '    }',
  '  }',
  '  return TRUE;',
  '}',
  'extern "C" __declspec(dllexport) void* __stdcall mysql_init(void*) { return nullptr; }',
  '',
].join('\n');

function resolveMariaDbBuildContext() {
  const layout = resolveOfslOutputLayoutBinding({ sourceRoot: repoRoot, args: [], environment: process.env });
  const cmakeTools = resolveCmakeTools({ absolutePaths: true, allowRelativeOverrides: true });
  const nativeTools = resolveNativeTools({ allowMissing: true });
  if (!nativeTools.vcvars) return null;
  const toolchain = resolveNativeCmakeToolchain({ vcvars: nativeTools.vcvars, cwd: repoRoot });
  const configuration = createNativeCmakeConfiguration({ toolchain, cmakeTools, nativeTools });
  const nativeOutputRoots = resolveOfslNativeOutputRoots(layout, { configurationKey: configuration.key });
  const databaseOutDir = resolve(nativeOutputRoots.build, 'database');
  const databaseDll = resolve(databaseOutDir, 'ofsl_database.dll');
  const mariadbDll = resolve(databaseOutDir, 'libmariadb.dll');
  const catalogPath = resolve(layout.paths.generated, 'metadata/permission-catalog/database.json');
  return {
    layout,
    nativeTools,
    env: toolchain.executionEnvironment,
    databaseOutDir,
    databaseDll,
    mariadbDll,
    catalogPath,
  };
}

test('FIX-16 / SEC-32 CMake 与延迟加载通知钩子源码接线完整', () => {
  const mariadbCmake = readFileSync(resolve(repoRoot, 'cmake/ofsl-mariadb.cmake'), 'utf8');
  const hookCpp = readFileSync(resolve(repoRoot, 'cpp/core/database/win/database_mariadb_delayload_win.cpp'), 'utf8');

  assert.match(mariadbCmake, /ofsl_mariadb_delayload/u);
  assert.match(mariadbCmake, /database_mariadb_delayload_win\.cpp/u);
  assert.match(mariadbCmake, /\/DELAYLOAD:libmariadb\.dll/u);
  assert.match(mariadbCmake, /\/INCLUDE:\$\{_ofsl_mariadb_hook_symbol\}/u);
  assert.match(mariadbCmake, /ofsl_apply_hardening_options\(ofsl_mariadb_delayload\)/u);

  assert.match(hookCpp, /extern\s+"C"\s+const\s+PfnDliHook\s+__pfnDliNotifyHook2\s*=/u);
  assert.match(hookCpp, /dliNotePreLoadLibrary/u);
  assert.match(hookCpp, /LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR\s*\|\s*LOAD_LIBRARY_SEARCH_SYSTEM32/u);
  assert.match(hookCpp, /RaiseException\s*\(/u);
  assert.match(hookCpp, /VcppException\s*\(\s*ERROR_SEVERITY_ERROR\s*,\s*ERROR_MOD_NOT_FOUND\s*\)/u);
});

test('FIX-16 / SEC-32 Windows ofsl_database.dll 具备 DELAYLOAD+5项硬化且绝不加载 CWD 伪造 libmariadb.dll', (t) => {
  if (process.platform !== 'win32') {
    t.skip('Windows 专属 /DELAYLOAD 负向验证');
    return;
  }
  const ctx = resolveMariaDbBuildContext();
  assert.ok(ctx, 'Windows 宿主必须具备 MSVC 工具链');
  assert.ok(existsSync(ctx.databaseDll), `缺少 MariaDB 版 ofsl_database.dll：${ctx.databaseDll}`);
  assert.ok(existsSync(ctx.mariadbDll), `缺少同级 libmariadb.dll：${ctx.mariadbDll}`);
  assert.ok(existsSync(ctx.catalogPath), `缺少 database permission-catalog：${ctx.catalogPath}`);

  // 1. dumpbin 校验 5 项 PE 硬化旗标与 libmariadb.dll 延迟加载表。
  const headers = runCommandResult('dumpbin', ['/NOLOGO', '/HEADERS', '/LOADCONFIG', ctx.databaseDll], {
    cwd: repoRoot,
    env: ctx.env,
    timeout: 30_000,
    maxBuffer: 16 * 1024 * 1024,
  });
  assert.equal(headers.status, 0, `dumpbin /HEADERS /LOADCONFIG 失败：${headers.stderr}`);
  const headerText = headers.stdout ?? '';
  for (const requiredMarker of [
    /High Entropy Virtual Addresses/u,
    /Dynamic base/u,
    /NX compatible/u,
    /Control Flow Guard/u,
    /0*A00\s+Dependent Load Flag\b/iu,
    /Protect delayload IAT/iu,
  ]) {
    assert.match(headerText, requiredMarker, `ofsl_database.dll 缺少 PE 硬化标记：${requiredMarker}`);
  }
  assert.match(headerText, /RVA \[size\] of Delay Import Directory/u);
  assert.doesNotMatch(headerText, /^\s*0\s+\[\s*0\]\s+RVA \[size\] of Delay Import Directory/mu,
    'ofsl_database.dll 的 Delay Import Directory 不得为空');

  const imports = runCommandResult('dumpbin', ['/NOLOGO', '/IMPORTS', ctx.databaseDll], {
    cwd: repoRoot,
    env: ctx.env,
    timeout: 30_000,
    maxBuffer: 16 * 1024 * 1024,
  });
  assert.equal(imports.status, 0, `dumpbin /IMPORTS 失败：${imports.stderr}`);
  assert.match(imports.stdout ?? '', /Section contains the following delay load imports:[\s\S]*libmariadb\.dll/iu,
    'ofsl_database.dll 必须将 libmariadb.dll 置于 delay load imports 段');

  // 2. 构造隔离目录：bin/ 仅放 ofsl_database.dll（无 libmariadb.dll），cwd_attacker/ 放伪造 libmariadb.dll。
  const compatId = JSON.parse(readFileSync(ctx.catalogPath, 'utf8')).compatibilityId;
  assert.match(compatId, /^[0-9a-f]{64}$/u);

  const tempDir = mkRepoTempDir(repoRoot, ['tests'], 'mariadb-delayload-guard');
  try {
    const binDir = resolve(tempDir, 'bin');
    const attackerDir = resolve(tempDir, 'cwd_attacker');
    const hostRootDir = resolve(tempDir, 'host_root');
    const buildObjDir = resolve(tempDir, 'obj');
    mkdirSync(binDir, { recursive: true });
    mkdirSync(attackerDir, { recursive: true });
    mkdirSync(hostRootDir, { recursive: true });
    mkdirSync(buildObjDir, { recursive: true });

    const isolatedDbDll = resolve(binDir, 'ofsl_database.dll');
    copyFileSync(ctx.databaseDll, isolatedDbDll);

    const fakeSrcPath = resolve(buildObjDir, 'fake_libmariadb.cpp');
    const fakeDllPath = resolve(attackerDir, 'libmariadb.dll');
    writeFileSync(fakeSrcPath, FAKE_MARIADB_DLL_SOURCE, 'utf8');

    const probeExePath = resolve(binDir, 'mariadb_delayload_guard_probe.exe');
    const incRuntime = resolve(repoRoot, 'cpp/runtime');
    const incCapi = resolve(repoRoot, 'cpp/c_api');
    const incGenCapi = resolve(ctx.layout.paths.generated, 'cpp/c_api');

    runWithVcvars({
      vcvars: ctx.nativeTools.vcvars,
      cwd: buildObjDir,
      label: 'compile fake libmariadb.dll and delayload guard probe',
      commands: [
        `cl /nologo /std:c++20 /EHsc /utf-8 /LD "${fakeSrcPath}" /Fe:"${fakeDllPath}"`,
        `cl /nologo /std:c++20 /EHsc /utf-8 /I"${incGenCapi}" /I"${incCapi}" /I"${incRuntime}" "${probeSourcePath}" /Fe:"${probeExePath}"`,
      ],
    });
    assert.ok(existsSync(fakeDllPath), '伪造 libmariadb.dll 未编译成功');
    assert.ok(existsSync(probeExePath), 'delayload 探针未编译成功');

    const pwnedMarker = resolve(attackerDir, 'pwned.marker');

    // 3. 负向实测：同级无 libmariadb.dll，以 cwd_attacker 为工作目录触发 MariaDB 连接。
    // 必须被自定义钩子 fail-closed 拦截（SEH 0xC06D007E），绝不加载 CWD 伪造 libmariadb.dll。
    const missingRun = runCommandResult(
      probeExePath,
      [isolatedDbDll, hostRootDir, compatId, 'missing'],
      { cwd: attackerDir, env: ctx.env, timeout: 30_000 },
    );
    assert.equal(
      existsSync(pwnedMarker),
      false,
      '严重安全违规：CWD 伪造 libmariadb.dll 的 DllMain 被加载执行，防回退钩子未阻断劫持！',
    );
    const missingOutput = `${missingRun.stdout ?? ''}${missingRun.stderr ?? ''}`;
    const blockedViaSehInMain = missingRun.status === 0 && /MARIADB_DELAYLOAD_BLOCKED_SEH=0xC06D007E/u.test(missingOutput);
    const blockedViaWorkerSeh = missingRun.status === 0xC06D007E || missingRun.status === -1066598274;
    assert.ok(
      blockedViaSehInMain || blockedViaWorkerSeh,
      `missing 模式必须触发 0xC06D007E fail-closed 阻断（实际 exit=${missingRun.status}）：\n${missingOutput}`,
    );

    // 4. 对照实测：同级放入真实 libmariadb.dll，CWD 仍留伪造 libmariadb.dll，必须只加载同级真 DLL。
    const siblingMariaDll = resolve(binDir, 'libmariadb.dll');
    copyFileSync(ctx.mariadbDll, siblingMariaDll);
    const siblingRun = runCommandResult(
      probeExePath,
      [isolatedDbDll, hostRootDir, compatId, 'sibling'],
      { cwd: attackerDir, env: ctx.env, timeout: 30_000 },
    );
    assert.equal(
      existsSync(pwnedMarker),
      false,
      '严重安全违规：对照组中 CWD 伪造 libmariadb.dll 竟被加载执行！',
    );
    const siblingOutput = `${siblingRun.stdout ?? ''}${siblingRun.stderr ?? ''}`;
    assert.equal(siblingRun.status, 0, `sibling 模式失败(exit=${siblingRun.status})：\n${siblingOutput}`);
    const match = /MARIADB_DELAYLOAD_SIBLING_LOADED=(.+)/u.exec(siblingOutput);
    assert.ok(match, `sibling 模式未报告已加载路径：\n${siblingOutput}`);
    assert.equal(
      resolve(match[1].trim()).toLowerCase(),
      siblingMariaDll.toLowerCase(),
      `应仅加载同级真实 libmariadb.dll，实际加载：${match[1].trim()}`,
    );
  } finally {
    cleanupRepoTempDir(repoRoot, tempDir);
  }
});
