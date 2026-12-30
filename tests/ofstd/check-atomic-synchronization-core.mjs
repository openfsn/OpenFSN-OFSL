import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { resolveNativeTools } from '../../scripts/native/resolve-native-tools.mjs';
import { cleanupRepoTempDir, mkRepoTempDir } from '../framework/temp-root.mjs';
import { resolveRunnerLayout } from '../framework/ofslRunnerLayout.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const outputLayout = resolveRunnerLayout({ sourceRoot: repoRoot });
const generatedRoot = outputLayout.paths.generated;
const asanRequested = process.argv.includes('--asan');
const sources = [
  resolve(repoRoot, 'cpp/runtime/ofsn_runtime.cpp'),
  resolve(repoRoot, 'cpp/core/atomic/atomic_core.cpp'),
  resolve(repoRoot, 'cpp/core/synchronization/synchronization_core.cpp'),
];
const includePaths = [
  repoRoot,
  resolve(repoRoot, 'cpp/runtime'),
  resolve(repoRoot, 'cpp/c_api'),
];
const driver = resolve(repoRoot, 'tests/ofstd/native/atomic_synchronization_core_test.cpp');
const tempDir = mkRepoTempDir(repoRoot, ['tests', 'atomic-synchronization-core'], 'focused');
const executable = resolve(tempDir, process.platform === 'win32'
  ? 'atomic_synchronization_core_test.exe'
  : 'atomic_synchronization_core_test');

try {
  for (const path of [...sources, driver]) {
    assert.ok(existsSync(path), `Atomic/Synchronization Core 行为入口尚未实现: ${path}`);
  }

  const compilation = compile();
  assert.equal(compilation.status, 0, failure('Atomic/Synchronization Core 编译失败', compilation));
  const run = spawnSync(executable, [], {
    cwd: tempDir,
    env: asanRequested ? { ...process.env, ASAN_OPTIONS: 'halt_on_error=1' } : process.env,
    encoding: 'utf8', shell: false, timeout: 30_000, windowsHide: true,
  });
  assert.equal(run.status, 0, failure('Atomic/Synchronization Core 行为测试失败', run));
  assert.match(run.stdout, /^ATOMIC_SYNCHRONIZATION_CORE checks=\d+ failures=0$/m);
  const summary = run.stdout.match(/^ATOMIC_SYNCHRONIZATION_CORE checks=\d+ failures=0$/m)?.[0];
  console.log(`Atomic/Synchronization Core focused PASS: ${summary}`);
} finally {
  cleanupRepoTempDir(repoRoot, tempDir);
}

function compile() {
  if (process.platform === 'win32') {
    const tools = resolveNativeTools({ allowMissing: true });
    assert.ok(tools.vcvars, `MSVC vcvars64.bat 不可用：${tools.failures.join('; ')}`);
    const runner = resolve(tempDir, 'compile-atomic-synchronization-core.cmd');
    writeFileSync(runner, [
      '@echo off',
      `call "${tools.vcvars}" >nul`,
      'if errorlevel 1 exit /b 91',
      `cl.exe /nologo /std:c++20 /EHsc /utf-8 /W4 /WX${asanRequested ? ' /fsanitize=address /Zi' : ''} "${driver}" ${sources.map((source) => `"${source}"`).join(' ')} ${includePaths.map((path) => `/I"${path}"`).join(' ')} /Fe:"${executable}"`,
      'exit /b %errorlevel%',
    ].join('\r\n'), 'utf8');
    return spawnSync('cmd.exe', ['/d', '/s', '/c', runner], {
      cwd: tempDir, encoding: 'utf8', shell: false, timeout: 60_000, windowsHide: true,
    });
  }
  for (const command of ['clang++', 'g++', 'c++']) {
    const probe = spawnSync(command, ['--version'], { encoding: 'utf8', shell: false });
    if (probe.status !== 0) continue;
    return spawnSync(command, [
      '-std=c++20', '-Wall', '-Wextra', '-Werror', '-pthread',
      ...(asanRequested ? ['-fsanitize=address,undefined', '-fno-sanitize-recover=all'] : []),
      driver, ...sources, ...includePaths.flatMap((path) => ['-I', path]), '-o', executable,
    ], { cwd: repoRoot, encoding: 'utf8', shell: false, timeout: 60_000 });
  }
  assert.fail('未找到可用 C++20 编译器');
}

function failure(label, result) {
  return `${label}\nstatus=${result.status}\n${[result.stdout, result.stderr, result.error?.message].filter(Boolean).join('\n')}`;
}
