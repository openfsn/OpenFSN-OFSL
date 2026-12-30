// @aiep ofsl-plan-0016-v224-app-platform-capabilities#feature/v224-wave1b-app-content-bridge
// @openfsn/ofsl-app-shell 5 单元核心验收、安全红线（SEC-05/SEC-35/SEC-09/SEC-29）、富剪贴板 mXSS/焦点门槛、Fuzz 语料与并发压测。
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { runGenerator } from '../../scripts/generator/generate-from-idl.mjs';
import { resolveNativeCmakeToolchain } from '../../scripts/native/native-cmake-toolchain.mjs';
import { resolveNativeTools } from '../../scripts/native/resolve-native-tools.mjs';
import { runTestProcess } from '../framework/run-test-process.mjs';
import { cleanupRepoTempDir, mkRepoTempDir } from '../framework/temp-root.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

function currentTarget() {
  if (process.platform === 'win32') return 'windows-x64';
  if (process.platform === 'linux') return 'linux-x64';
  return null;
}

function writeText(filePath, content) {
  mkdirSync(dirname(filePath), { recursive: true });
  writeFileSync(filePath, content, 'utf8');
}

function stripCppComments(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//gu, '')
    .replace(/\/\/[^\n]*/gu, '');
}

test('用例 1：静态验证富剪贴板 P9/M-1/M-4/M-5 安全加固与 clipboard_html / deeplink 两套 Fuzz 语料规范', () => {
  const clipCore = readFileSync(resolve(repoRoot, 'cpp/core/app_shell/clipboard_html_core.cpp'), 'utf8');
  const codeOnly = stripCppComments(clipCore);
  assert.match(codeOnly, /#include\s+"html_sanitizer\.hpp"/u, 'clipboard_html_core.cpp 必须静态包含 Layer 0 html_sanitizer.hpp');
  assert.equal(/ofsn_format_html|format_html_core/u.test(codeOnly), false, '严禁调用 format_html C ABI（守 P9）');
  assert.match(codeOnly, /sanitize_html_sink/u, '必须复用 ofsl::html_sanitizer::sanitize_html_sink');
  assert.match(codeOnly, /app_shell\.clipboard\.background_access/u, '后台特权必须绑定受信任 context 而非不可信入参');

  const appShellDsl = readFileSync(resolve(repoRoot, 'ofsl/dsl/modules/app_shell/app_shell.ofsl.ts'), 'utf8');
  assert.match(
    appShellDsl,
    /@ofsl\.throws\s+[^\n]*FOCUS_REQUIRED[^\n]*\r?\n\s*\*\/\r?\n\s*abstract\s+clipboardReadHtml/u,
    'clipboardReadHtml 必须在 DSL 声明 @ofsl.throws FOCUS_REQUIRED',
  );

  // M-4：Windows PAL 严禁裸 LoadLibraryW，必须使用 LOAD_LIBRARY_SEARCH_SYSTEM32。
  for (const rel of [
    'cpp/pal/app_connectivity/windows/app_connectivity_windows.cpp',
    'cpp/pal/app_permissions/windows/app_permissions_windows.cpp',
    'cpp/pal/app_lifecycle/windows/app_lifecycle_windows.cpp',
  ]) {
    const src = stripCppComments(readFileSync(resolve(repoRoot, rel), 'utf8'));
    assert.equal(/\bLoadLibraryW\s*\(/u.test(src), false, `${rel} 禁止裸调用 LoadLibraryW`);
    assert.match(src, /LoadLibraryExW\s*\([\s\S]*LOAD_LIBRARY_SEARCH_SYSTEM32/u, `${rel} 必须使用 LoadLibraryExW(..., LOAD_LIBRARY_SEARCH_SYSTEM32)`);
  }

  // M-5：Linux PAL 严禁使用 execvp 与 std::fopen。
  const linuxShell = stripCppComments(readFileSync(resolve(repoRoot, 'cpp/pal/app_shell/linux/app_shell_linux.cpp'), 'utf8'));
  assert.equal(/\bexecvp\s*\(/u.test(linuxShell), false, 'app_shell_linux.cpp 禁止使用 execvp（防 PATH 劫持）');
  for (const rel of [
    'cpp/pal/app_lifecycle/linux/app_lifecycle_linux.cpp',
    'cpp/pal/app_connectivity/linux/app_connectivity_linux.cpp',
    'cpp/pal/app_deeplink/linux/app_deeplink_linux.cpp',
  ]) {
    const src = stripCppComments(readFileSync(resolve(repoRoot, rel), 'utf8'));
    assert.equal(/\bfopen\s*\(/u.test(src), false, `${rel} 禁止使用 fopen`);
    assert.match(src, /O_NOFOLLOW/u, `${rel} 必须使用 O_NOFOLLOW 安全只读打开`);
  }

  // 验证四端 app_deeplink PAL 已接入真实启动深链读取，且 4 个 WASM PAL 均具备真实 EM_JS 浏览器探测。
  assert.match(
    stripCppComments(readFileSync(resolve(repoRoot, 'cpp/pal/app_deeplink/windows/app_deeplink_windows.cpp'), 'utf8')),
    /GetCommandLineW[\s\S]*CommandLineToArgvW/u,
    'app_deeplink_windows.cpp 必须通过 GetCommandLineW + CommandLineToArgvW 读取启动深链',
  );
  assert.match(
    stripCppComments(readFileSync(resolve(repoRoot, 'cpp/pal/app_deeplink/linux/app_deeplink_linux.cpp'), 'utf8')),
    /\/proc\/self\/cmdline/u,
    'app_deeplink_linux.cpp 必须有界读取 /proc/self/cmdline',
  );
  assert.match(
    stripCppComments(readFileSync(resolve(repoRoot, 'cpp/pal/app_deeplink/macos/app_deeplink_macos.cpp'), 'utf8')),
    /_NSGetArgc[\s\S]*_NSGetArgv/u,
    'app_deeplink_macos.cpp 必须通过 _NSGetArgc/_NSGetArgv 读取启动深链',
  );
  for (const [rel, pattern, desc] of [
    ['cpp/pal/app_deeplink/wasm/app_deeplink_wasm.cpp', /EM_JS[\s\S]*location\.href/u, 'app_deeplink_wasm.cpp 必须通过 EM_JS 读取 location.href'],
    ['cpp/pal/app_connectivity/wasm/app_connectivity_wasm.cpp', /EM_JS[\s\S]*navigator[\s\S]*onLine/u, 'app_connectivity_wasm.cpp 必须通过 EM_JS 读取 navigator.onLine 与 connection'],
    ['cpp/pal/app_permissions/wasm/app_permissions_wasm.cpp', /EM_JS[\s\S]*__OFSL_PERMISSION_SNAPSHOT__[\s\S]*Notification/u, 'app_permissions_wasm.cpp 必须通过 EM_JS 读取预探测快照与 Notification.permission'],
    ['cpp/pal/app_lifecycle/wasm/app_lifecycle_wasm.cpp', /EM_JS[\s\S]*visibilityState[\s\S]*hasFocus[\s\S]*performance\.memory/u, 'app_lifecycle_wasm.cpp 必须通过 EM_JS 读取 visibilityState、hasFocus 与 performance.memory'],
  ]) {
    const src = stripCppComments(readFileSync(resolve(repoRoot, rel), 'utf8'));
    assert.match(src, pattern, desc);
  }

  for (const [parser, minCorpus, expectedMax] of [
    ['clipboard_html', 8, 4 * 1024 * 1024],
    ['deeplink', 8, 65536],
  ]) {
    const manifestPath = resolve(repoRoot, `tests/fuzz/${parser}/manifest.json`);
    assert.ok(existsSync(manifestPath), `缺少 Fuzz manifest: ${manifestPath}`);
    const manifestRaw = readFileSync(manifestPath);
    assert.equal(manifestRaw[0] === 0xef && manifestRaw[1] === 0xbb && manifestRaw[2] === 0xbf, false, `${parser} manifest 禁止 BOM`);
    assert.equal(manifestRaw.includes(0x0d), false, `${parser} manifest 必须为纯 LF`);
    const manifest = JSON.parse(manifestRaw.toString('utf8'));
    assert.equal(manifest.version, 'ofsl.security.fuzz.v1');
    assert.equal(manifest.parser, parser);
    assert.equal(manifest.maxInputBytes, expectedMax);
    assert.ok(Array.isArray(manifest.corpus) && manifest.corpus.length >= minCorpus, `${parser} 语料数量必须 >= ${minCorpus}`);
    for (const rel of manifest.corpus) {
      const fp = resolve(repoRoot, `tests/fuzz/${parser}`, rel);
      assert.ok(existsSync(fp), `缺少 Fuzz 语料文件: ${fp}`);
      const buf = readFileSync(fp);
      assert.equal(buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf, false, `${rel} 禁止 BOM`);
      assert.equal(buf.includes(0x0d), false, `${rel} 必须为纯 LF`);
      assert.ok(buf.length > 0, `${rel} 不能为空`);
    }
  }
});

test('用例 2：5 单元 Native 实机编译与安全闭环、Plan0049 越权负测及 >=1000 次并发压测', {
  skip: currentTarget() === null,
  timeout: 420_000,
}, () => {
  const target = currentTarget();
  const workDir = mkRepoTempDir(repoRoot, ['app-shell-capabilities'], 'native-and-wasm');
  writeText(
    join(workDir, 'README.md'),
    '# app-shell 5 单元能力与安全验收临时目录\n\n归属：appShellCapabilitiesAndSecurity.test.mjs；结束自动清理。\n',
  );
  try {
    const units = ['app_lifecycle', 'app_connectivity', 'app_permissions', 'app_deeplink', 'app_shell'];
    const genCapiSources = [];
    for (const unit of units) {
      const genOutRoot = join(workDir, `gen-${unit}`);
      const genRoot = join(genOutRoot, 'gen');
      const genRes = runGenerator({
        moduleName: unit,
        outputRoot: genOutRoot,
        generatedRoot: genRoot,
        outputTarget: target,
      });
      assert.deepEqual(genRes.failures, [], `${unit} C API 生成失败：${genRes.failures.join('; ')}`);
      const capiCpp = resolve(genRoot, `cpp/${unit}/${unit}_c_api.cpp`);
      assert.ok(existsSync(capiCpp), `缺少生成文件：${capiCpp}`);
      if (unit === 'app_shell') {
        // 复用官方生成的 app_shell C ABI 入口分片（part-004 含全部 ofsn_clipboard_html_* 与权限校验）。
        const part004 = resolve(genRoot, 'cpp/app_shell/app_shell_c_api.part-004.cpp');
        assert.ok(existsSync(part004), `缺少生成分片：${part004}`);
        const appShellEntryBridge = join(workDir, 'app_shell_c_api_entries.cpp');
        writeText(appShellEntryBridge, [
          '#include "app_shell_core.h"',
          '#include <cstring>',
          'namespace ofsl::app_shell {',
          'ofsn_status_t shellOpenUri(const ofsn_context_t*, const char*, std::uint64_t) noexcept { return OFSN_ERR_NOT_SUPPORTED; }',
          '}',
          `#include "${part004.replaceAll('\\', '/')}"`,
          '',
        ].join('\n'));
        genCapiSources.push(appShellEntryBridge);
      } else {
        genCapiSources.push(capiCpp);
      }
    }

    const hostSub = process.platform === 'win32' ? 'windows' : 'linux';
    const sources = [
      ...genCapiSources,
      resolve(repoRoot, 'cpp/core/app_lifecycle/app_lifecycle_core.cpp'),
      resolve(repoRoot, `cpp/pal/app_lifecycle/${hostSub}/app_lifecycle_${hostSub}.cpp`),
      resolve(repoRoot, 'cpp/core/app_connectivity/app_connectivity_core.cpp'),
      resolve(repoRoot, `cpp/pal/app_connectivity/${hostSub}/app_connectivity_${hostSub}.cpp`),
      resolve(repoRoot, 'cpp/core/app_permissions/app_permissions_core.cpp'),
      resolve(repoRoot, `cpp/pal/app_permissions/${hostSub}/app_permissions_${hostSub}.cpp`),
      resolve(repoRoot, 'cpp/core/app_deeplink/app_deeplink_core.cpp'),
      resolve(repoRoot, `cpp/pal/app_deeplink/${hostSub}/app_deeplink_${hostSub}.cpp`),
      resolve(repoRoot, 'cpp/core/app_shell/app_shell_core.cpp'),
      resolve(repoRoot, 'cpp/core/app_shell/clipboard_html_core.cpp'),
      resolve(repoRoot, `cpp/pal/app_shell/${hostSub}/app_shell_${hostSub}.cpp`),
      resolve(repoRoot, 'cpp/core/html_sanitizer/html_sanitizer.cpp'),
      resolve(repoRoot, 'cpp/runtime/ofsn_runtime.cpp'),
      resolve(repoRoot, 'cpp/runtime/ofsn_context.cpp'),
      resolve(repoRoot, 'cpp/runtime/ofsn_debug.cpp'),
      resolve(repoRoot, 'tests/app_shell/native/app_shell_capabilities_native_suite.cpp'),
    ];
    const incDirs = [
      resolve(repoRoot, 'cpp/c_api'),
      resolve(repoRoot, 'cpp/runtime'),
      resolve(repoRoot, 'cpp/core/ofstd'),
      resolve(repoRoot, 'cpp/core/html_sanitizer'),
      resolve(repoRoot, 'cpp/core/app_lifecycle'),
      resolve(repoRoot, 'cpp/core/app_connectivity'),
      resolve(repoRoot, 'cpp/core/app_permissions'),
      resolve(repoRoot, 'cpp/core/app_deeplink'),
      resolve(repoRoot, 'cpp/core/app_shell'),
      resolve(repoRoot, 'cpp/pal/app_lifecycle'),
      resolve(repoRoot, 'cpp/pal/app_connectivity'),
      resolve(repoRoot, 'cpp/pal/app_permissions'),
      resolve(repoRoot, 'cpp/pal/app_deeplink'),
      resolve(repoRoot, 'cpp/pal/app_shell'),
    ];

    // 同步验证 4 个新增单元的 WASM PAL 非 Emscripten 降级态与 -5 契约。
    const wasmDriver = join(workDir, 'wasm_pal_verify.cpp');
    writeText(wasmDriver, [
      '#include "app_lifecycle_pal.hpp"',
      '#include "app_connectivity_pal.hpp"',
      '#include "app_permissions_pal.hpp"',
      '#include "app_deeplink_pal.hpp"',
      '#include <cstdio>',
      '#include <cstring>',
      'int main() {',
      '  std::uint8_t buf[2048]{};',
      '  std::uint64_t len = 0;',
      '  if (ofsl::pal::app_lifecycle::query_state_json(buf, sizeof(buf), &len) != OFSN_OK || len == 0) return 1;',
      '  buf[len] = 0; if (std::strstr(reinterpret_cast<const char*>(buf), "\\"foreground\\":true") == nullptr) return 11;',
      '  if (ofsl::pal::app_lifecycle::query_memory_pressure_json(buf, sizeof(buf), &len) != OFSN_OK || len == 0) return 2;',
      '  if (ofsl::pal::app_lifecycle::query_launch_info_json(buf, sizeof(buf), &len) != OFSN_OK || len == 0) return 3;',
      '  if (ofsl::pal::app_connectivity::query_network_status_json(buf, sizeof(buf), &len) != OFSN_OK || len == 0) return 4;',
      '  buf[len] = 0; if (std::strstr(reinterpret_cast<const char*>(buf), "\\"state\\":1") == nullptr) return 14;',
      '  const char* u = "https://openfsn.org";',
      '  if (ofsl::pal::app_connectivity::resolve_proxy_json(u, std::strlen(u), buf, sizeof(buf), &len) != OFSN_OK) return 5;',
      '  if (ofsl::pal::app_permissions::query_permission_status_json("usb", 3, buf, sizeof(buf), &len) != OFSN_OK) return 6;',
      '  if (ofsl::pal::app_permissions::list_supported_permissions_json(buf, sizeof(buf), &len) != OFSN_OK) return 7;',
      '  if (ofsl::pal::app_deeplink::open_external_uri(u, std::strlen(u)) != OFSN_ERR_NOT_SUPPORTED) return 8;',
      '  if (ofsl::pal::app_deeplink::query_initial_link_json(buf, sizeof(buf), &len) != OFSN_OK) return 9;',
      '  buf[len] = 0; if (std::strstr(reinterpret_cast<const char*>(buf), "\\"present\\":false") == nullptr) return 19;',
      '  std::printf("APP_SHELL_WASM_PAL_OK\\n");',
      '  return 0;',
      '}',
      '',
    ].join('\n'));

    // 真实启动子进程验证 app_deeplink getInitialLink() 对合法深链、凭据脱敏、危险协议拦截及空参数的完整行为。
    const verifyInitialLinkSubprocesses = (exePath, runOptions) => {
      const invokeLink = (extraArgs) => {
        const res = runTestProcess(exePath, ['--print-initial-link', ...extraArgs], runOptions);
        assert.equal(res.error, undefined, `初始深链子进程启动异常：${res.error?.message}`);
        assert.equal(res.status, 0, `初始深链子进程失败（args=${JSON.stringify(extraArgs)}）：\n${res.stdout ?? ''}\n${res.stderr ?? ''}`);
        const raw = (res.stdout ?? '').trim();
        return { raw, parsed: JSON.parse(raw) };
      };

      // 1. 合法自定义深链（带路径与查询参数）。
      const validCustom = invokeLink(['openfsn://app/item?id=42']);
      assert.deepEqual(validCustom.parsed, {
        host: 'app',
        path: '/item',
        present: true,
        redactedUri: 'openfsn://app/item?id=42',
        scheme: 'openfsn',
      });

      // 2. 合法深链含 user:pass@ 凭据必须彻底剥离，且 scheme/host 规范化小写。
      const redactedCred = invokeLink(['OPENFSN://alice:Secret99@App.Example/open?k=1']);
      assert.deepEqual(redactedCred.parsed, {
        host: 'app.example',
        path: '/open',
        present: true,
        redactedUri: 'openfsn://app.example/open?k=1',
        scheme: 'openfsn',
      });
      assert.equal(redactedCred.raw.includes('alice') || redactedCred.raw.includes('Secret99') || redactedCred.raw.includes('@'), false);

      // 3. 危险协议必须严格拦截过滤，返回 present: false。
      for (const dangerousArgs of [
        ['javascript:alert(1)'],
        ['file:///C:/Windows/win.ini'],
        ['JAVASCRIPT://evil/xss', 'vbscript://evil/1', 'data://text/html;base64,QQ==', 'ms-msdt://evil/id', 'powershell://evil/cmd'],
      ]) {
        const blocked = invokeLink(dangerousArgs);
        assert.deepEqual(blocked.parsed, {
          host: null,
          path: null,
          present: false,
          redactedUri: null,
          scheme: null,
        }, `危险协议参数 ${JSON.stringify(dangerousArgs)} 必须被严格拦截`);
      }

      // 4. 危险协议与合法深链并存时，跳过危险协议并提取首个合法深链。
      const skippedDanger = invokeLink(['javascript:alert(1)', 'file:///C:/Windows/win.ini', 'openfsn://app/safe?ok=1']);
      assert.deepEqual(skippedDanger.parsed, {
        host: 'app',
        path: '/safe',
        present: true,
        redactedUri: 'openfsn://app/safe?ok=1',
        scheme: 'openfsn',
      });

      // 5. 不传深链参数或仅传普通本地路径时，如实返回 present: false。
      for (const emptyArgs of [[], [repoRoot]]) {
        const none = invokeLink(emptyArgs);
        assert.deepEqual(none.parsed, {
          host: null,
          path: null,
          present: false,
          redactedUri: null,
          scheme: null,
        }, `无深链启动参数 ${JSON.stringify(emptyArgs)} 必须返回 present: false`);
      }
    };

    if (process.platform === 'win32') {
      const tools = resolveNativeTools();
      const toolchain = resolveNativeCmakeToolchain({ vcvars: tools.vcvars, cwd: repoRoot });
      const objDir = join(workDir, 'obj-native');
      mkdirSync(objDir, { recursive: true });
      const exePath = join(workDir, 'app_shell_capabilities_native_suite.exe');
      const compile = runTestProcess(
        toolchain.compiler,
        [
          '/nologo', '/std:c++20', '/EHsc', '/O2', '/MT', '/utf-8', '/DNOMINMAX',
          ...incDirs.map((d) => `/I${d}`),
          ...sources,
          `/Fo${objDir}\\`, `/Fe${exePath}`,
          '/link', 'kernel32.lib', 'user32.lib', 'shell32.lib', 'advapi32.lib',
        ],
        { cwd: repoRoot, env: toolchain.executionEnvironment, encoding: 'utf8', timeout: 150_000 },
      );
      assert.equal(compile.error, undefined, `编译 Native 套件异常：${compile.error?.message}`);
      assert.equal(compile.status, 0, `编译 Native 套件失败：\n${compile.stdout ?? ''}\n${compile.stderr ?? ''}`);

      const run = runTestProcess(exePath, [repoRoot], {
        cwd: workDir, env: toolchain.executionEnvironment, encoding: 'utf8', timeout: 60_000,
      });
      assert.equal(run.error, undefined, `运行 Native 套件异常：${run.error?.message}`);
      assert.equal(run.status, 0, `运行 Native 套件失败：\n${run.stdout ?? ''}\n${run.stderr ?? ''}`);
      assert.match(run.stdout ?? '', /APP_SHELL_CAPABILITIES_NATIVE_SUITE_OK/u);

      verifyInitialLinkSubprocesses(exePath, {
        cwd: workDir, env: toolchain.executionEnvironment, encoding: 'utf8', timeout: 30_000,
      });

      const wasmObjDir = join(workDir, 'obj-wasm-pal');
      mkdirSync(wasmObjDir, { recursive: true });
      const wasmExe = join(workDir, 'wasm_pal_verify.exe');
      const compileWasm = runTestProcess(
        toolchain.compiler,
        [
          '/nologo', '/std:c++20', '/EHsc', '/O2', '/MT', '/utf-8', '/DNOMINMAX',
          ...incDirs.map((d) => `/I${d}`),
          resolve(repoRoot, 'cpp/pal/app_lifecycle/wasm/app_lifecycle_wasm.cpp'),
          resolve(repoRoot, 'cpp/pal/app_connectivity/wasm/app_connectivity_wasm.cpp'),
          resolve(repoRoot, 'cpp/pal/app_permissions/wasm/app_permissions_wasm.cpp'),
          resolve(repoRoot, 'cpp/pal/app_deeplink/wasm/app_deeplink_wasm.cpp'),
          wasmDriver,
          `/Fo${wasmObjDir}\\`, `/Fe${wasmExe}`,
        ],
        { cwd: repoRoot, env: toolchain.executionEnvironment, encoding: 'utf8', timeout: 60_000 },
      );
      assert.equal(compileWasm.status, 0, `编译 WASM PAL 失败：\n${compileWasm.stdout ?? ''}\n${compileWasm.stderr ?? ''}`);
      const runWasm = runTestProcess(wasmExe, [], {
        cwd: workDir, env: toolchain.executionEnvironment, encoding: 'utf8', timeout: 30_000,
      });
      assert.equal(runWasm.status, 0, `运行 WASM PAL 失败：\n${runWasm.stdout ?? ''}\n${runWasm.stderr ?? ''}`);
      assert.match(runWasm.stdout ?? '', /APP_SHELL_WASM_PAL_OK/u);
    } else {
      const exePath = join(workDir, 'app_shell_capabilities_native_suite');
      const compile = runTestProcess(
        'c++',
        ['-std=c++20', '-O1', '-pipe', '-pthread', ...incDirs.map((d) => `-I${d}`), ...sources, '-ldl', '-o', exePath],
        { cwd: repoRoot, encoding: 'utf8', timeout: 240_000 },
      );
      assert.equal(compile.status, 0, `Linux 编译失败：\n${compile.stdout ?? ''}\n${compile.stderr ?? ''}`);
      const run = runTestProcess(exePath, [repoRoot], { cwd: workDir, encoding: 'utf8', timeout: 60_000 });
      assert.equal(run.status, 0, `Linux 运行失败：\n${run.stdout ?? ''}\n${run.stderr ?? ''}`);
      assert.match(run.stdout ?? '', /APP_SHELL_CAPABILITIES_NATIVE_SUITE_OK/u);

      verifyInitialLinkSubprocesses(exePath, { cwd: workDir, encoding: 'utf8', timeout: 30_000 });

      const wasmExe = join(workDir, 'wasm_pal_verify');
      const compileWasm = runTestProcess(
        'c++',
        [
          '-std=c++20', '-O1', '-pipe', ...incDirs.map((d) => `-I${d}`),
          resolve(repoRoot, 'cpp/pal/app_lifecycle/wasm/app_lifecycle_wasm.cpp'),
          resolve(repoRoot, 'cpp/pal/app_connectivity/wasm/app_connectivity_wasm.cpp'),
          resolve(repoRoot, 'cpp/pal/app_permissions/wasm/app_permissions_wasm.cpp'),
          resolve(repoRoot, 'cpp/pal/app_deeplink/wasm/app_deeplink_wasm.cpp'),
          wasmDriver, '-o', wasmExe,
        ],
        { cwd: repoRoot, encoding: 'utf8', timeout: 120_000 },
      );
      assert.equal(compileWasm.status, 0, `Linux 编译 WASM PAL 失败：\n${compileWasm.stdout ?? ''}\n${compileWasm.stderr ?? ''}`);
      const runWasm = runTestProcess(wasmExe, [], { cwd: workDir, encoding: 'utf8', timeout: 30_000 });
      assert.equal(runWasm.status, 0, `Linux 运行 WASM PAL 失败：\n${runWasm.stdout ?? ''}\n${runWasm.stderr ?? ''}`);
      assert.match(runWasm.stdout ?? '', /APP_SHELL_WASM_PAL_OK/u);
    }
  } finally {
    cleanupRepoTempDir(repoRoot, workDir);
  }
});
