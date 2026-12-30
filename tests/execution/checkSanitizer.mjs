import assert from 'node:assert/strict';
import { existsSync, writeFileSync } from 'node:fs';
import { delimiter, dirname, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { DEFAULT_NATIVE_CMAKE_BUILD_TIMEOUT_MS } from '../../scripts/native/native-build-timeout.mjs';

import { resolveNativeTools } from '../../scripts/native/resolve-native-tools.mjs';
import { mkRepoTempDir } from '../framework/temp-root.mjs';

const root = resolve(import.meta.dirname, '..', '..');
const tempDir = mkRepoTempDir(root, ['tests', 'execution-sanitizer'], 'focused');
const executable = resolve(tempDir, process.platform === 'win32' ? 'execution_asan.exe' : 'execution_sanitized');
const sources = [
  resolve(root, 'tests/execution/native/cpp_main.cpp'),
  resolve(root, 'dist/cpp_sdk/execution/Execution.cpp'),
  resolve(root, 'dist/cpp/execution/execution_c_api.cpp'),
  resolve(root, 'cpp/core/execution/execution_core.cpp'),
  resolve(root, 'cpp/runtime/ofsn_runtime.cpp'),
  resolve(root, 'cpp/runtime/ofsn_context.cpp'),
];
let sanitizerRuntimeEnv = {};
for (const source of sources) assert.ok(existsSync(source), `缺少 sanitizer 输入：${source}`);

const compilation = compile();
assert.equal(compilation.status, 0, diagnostic('execution sanitizer 编译失败', compilation));
const run = spawnSync(executable, [], {
  cwd: tempDir,
  env: { ...process.env, ...sanitizerRuntimeEnv,
    ASAN_OPTIONS: process.platform === 'win32' ? 'halt_on_error=1' : 'halt_on_error=1:detect_leaks=1',
    UBSAN_OPTIONS: 'halt_on_error=1' },
  encoding: 'utf8', shell: false, timeout: 60_000, windowsHide: true,
});
assert.equal(run.status, 0, diagnostic('execution sanitizer 运行失败', run));
assert.match(run.stdout.trim(), /^EXECUTION_CPP checks=\d+ failures=0$/);
console.log(process.platform === 'win32'
  ? `EXECUTION_SANITIZER asan=passed ubsan=environment-unavailable lsan=environment-unavailable ${run.stdout.trim()}`
  : `EXECUTION_SANITIZER asan=passed ubsan=passed lsan=passed ${run.stdout.trim()}`);

function compile() {
  if (process.platform === 'win32') {
    const tools = resolveNativeTools({ allowMissing: true });
    assert.ok(tools.vcvars, `MSVC vcvars64.bat 不可用：${tools.failures.join('; ')}`);
    const runtimeProbeScript = resolve(tempDir, 'probe-execution-asan.cmd');
    writeFileSync(runtimeProbeScript, [
      '@echo off',
      `call "${tools.vcvars}" >nul`,
      'if errorlevel 1 exit /b 91',
      'where clang_rt.asan_dynamic-x86_64.dll',
    ].join('\r\n'), 'utf8');
    const runtimeProbe = spawnSync('cmd.exe', ['/d', '/s', '/c', runtimeProbeScript], {
      encoding: 'utf8', shell: false, windowsHide: true,
    });
    assert.equal(runtimeProbe.status, 0, diagnostic('MSVC ASAN runtime 不可用', runtimeProbe));
    const runtimePath = runtimeProbe.stdout.trim().split(/\r?\n/)[0];
    sanitizerRuntimeEnv = { PATH: `${dirname(runtimePath)}${delimiter}${process.env.PATH ?? ''}` };
    const runner = resolve(tempDir, 'compile-execution-asan.cmd');
    writeFileSync(runner, [
      '@echo off',
      `call "${tools.vcvars}" >nul`,
      'if errorlevel 1 exit /b 91',
      `cl.exe /nologo /std:c++20 /EHsc /utf-8 /W4 /fsanitize=address /Zi ${sources.map((source) => `"${source}"`).join(' ')} /I"${root}" /I"${resolve(root, 'cpp/runtime')}" /I"${resolve(root, 'cpp/c_api')}" /I"${resolve(root, 'dist/cpp_sdk/execution')}" /Fe:"${executable}" /link bcrypt.lib`,
      'exit /b %errorlevel%',
    ].join('\r\n'), 'utf8');
    return spawnSync('cmd.exe', ['/d', '/s', '/c', runner], {
      cwd: tempDir, encoding: 'utf8', shell: false, timeout: DEFAULT_NATIVE_CMAKE_BUILD_TIMEOUT_MS, windowsHide: true,
    });
  }
  for (const compiler of ['clang++', 'g++', 'c++']) {
    if (spawnSync(compiler, ['--version'], { shell: false }).status !== 0) continue;
    return spawnSync(compiler, [
      '-std=c++20', '-Wall', '-Wextra', '-Werror', '-pthread',
      '-fsanitize=address,undefined,leak', '-fno-sanitize-recover=all', ...sources,
      '-I', root, '-I', resolve(root, 'cpp/runtime'), '-I', resolve(root, 'cpp/c_api'),
      '-I', resolve(root, 'dist/cpp_sdk/execution'),
      '-o', executable,
    ], { cwd: tempDir, encoding: 'utf8', shell: false, timeout: DEFAULT_NATIVE_CMAKE_BUILD_TIMEOUT_MS });
  }
  assert.fail('未找到支持 sanitizer 的 C++20 编译器');
}

function diagnostic(label, result) {
  return `${label}\nstatus=${result.status}\n${[result.stdout, result.stderr, result.error?.message].filter(Boolean).join('\n')}`;
}
