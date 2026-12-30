// 原子与同步生命周期门禁必须覆盖真实构建、运行和销毁路径。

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
const sources = [
  'cpp/core/atomic/atomic_core.cpp',
  'cpp/core/atomic/atomic_generated_core_anchor.cpp',
  'cpp/core/synchronization/synchronization_core.cpp',
  'cpp/core/synchronization/synchronization_generated_core_anchor.cpp',
  'cpp/runtime/ofsn_context.cpp',
  'cpp/runtime/ofsn_runtime.cpp',
  resolve(generatedRoot, 'cpp/atomic/atomic_c_api.cpp'),
  resolve(generatedRoot, 'cpp/synchronization/synchronization_c_api.cpp'),
].map((path) => path.startsWith(repoRoot) ? path : resolve(repoRoot, path));
const driver = resolve(repoRoot, 'tests/ofstd/native/atomic_synchronization_lifecycle_test.cpp');
const tempDir = mkRepoTempDir(repoRoot, ['tests', 'atomic-synchronization-lifecycle'], 'focused');
const executable = resolve(tempDir, process.platform === 'win32'
  ? 'atomic_synchronization_lifecycle_test.exe'
  : 'atomic_synchronization_lifecycle_test');

try {
  for (const path of [...sources, driver]) assert.ok(existsSync(path), `lifecycle source missing: ${path}`);

  const compilation = compile();
  assert.equal(compilation.status, 0, failure('Atomic/Synchronization lifecycle compile failed', compilation));
  const run = spawnSync(executable, [], {
    cwd: tempDir,
    encoding: 'utf8',
    shell: false,
    timeout: 30_000,
    windowsHide: true,
  });
  assert.equal(run.status, 0, failure('Atomic/Synchronization lifecycle failed', run));
  assert.match(run.stdout.trim(), /^ATOMIC_SYNCHRONIZATION_LIFECYCLE checks=\d+ failures=0$/);
  console.log(`Atomic/Synchronization lifecycle PASS: ${run.stdout.trim()}`);
} finally {
  cleanupRepoTempDir(repoRoot, tempDir);
}

function compile() {
  const includes = [repoRoot, 'cpp/c_api', 'cpp/runtime', 'cpp/core/atomic', 'cpp/core/synchronization']
    .map((path) => resolve(repoRoot, path));
  if (process.platform === 'win32') {
    const tools = resolveNativeTools({ allowMissing: true });
    assert.ok(tools.vcvars, `MSVC vcvars64.bat unavailable: ${tools.failures.join('; ')}`);
    const runner = resolve(tempDir, 'compile-lifecycle.cmd');
    writeFileSync(runner, [
      '@echo off',
      `call "${tools.vcvars}" >nul`,
      'if errorlevel 1 exit /b 91',
      `cl.exe /nologo /std:c++20 /EHsc /utf-8 /W4 /MP4 "${driver}" ${sources.map((source) => `"${source}"`).join(' ')} ${includes.map((path) => `/I"${path}"`).join(' ')} /Fe:"${executable}"`,
      'exit /b %errorlevel%',
    ].join('\r\n'), 'utf8');
    return spawnSync('cmd.exe', ['/d', '/s', '/c', runner], {
      cwd: tempDir, encoding: 'utf8', shell: false, timeout: 90_000, windowsHide: true,
    });
  }
  for (const command of ['clang++', 'g++', 'c++']) {
    if (spawnSync(command, ['--version'], { encoding: 'utf8', shell: false }).status !== 0) continue;
    return spawnSync(command, [
      '-std=c++20', '-Wall', '-Wextra', '-pthread', driver, ...sources,
      ...includes.flatMap((path) => ['-I', path]), '-o', executable,
    ], { cwd: repoRoot, encoding: 'utf8', shell: false, timeout: 90_000 });
  }
  assert.fail('No C++20 compiler available');
}

function failure(label, result) {
  return `${label}\nstatus=${result.status}\n${[result.stdout, result.stderr, result.error?.message].filter(Boolean).join('\n')}`;
}
