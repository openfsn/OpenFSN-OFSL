import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { resolveNativeTools } from '../../scripts/native/resolve-native-tools.mjs';
import { cleanupRepoTempDir, mkRepoTempDir } from '../framework/temp-root.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const driver = resolve(repoRoot, 'tests/ofstd/native/canonical_json_budget_test.cpp');
const includePaths = [repoRoot, resolve(repoRoot, 'cpp/runtime'), resolve(repoRoot, 'cpp/core/ofstd')];
const tempDir = mkRepoTempDir(repoRoot, ['tests', 'ofstd', 'canonical-json-budget'], 'focused');
const executable = resolve(tempDir, process.platform === 'win32' ? 'canonical_json_budget_test.exe' : 'canonical_json_budget_test');

try {
  assert.ok(existsSync(driver), 'OFSTD canonical JSON budget driver 尚未实现');
  const compilation = compile();
  assert.equal(compilation.status, 0, failure('OFSTD canonical JSON budget 编译失败', compilation));
  const run = spawnSync(executable, [], { cwd: tempDir, encoding: 'utf8', shell: false, timeout: 30_000, windowsHide: true });
  assert.equal(run.status, 0, failure('OFSTD canonical JSON budget 行为测试失败', run));
  assert.match(run.stdout.trim(), /^CANONICAL_JSON_BUDGET checks=\d+ failures=0$/);
  console.log(`OFSTD canonical JSON budget focused PASS: ${run.stdout.trim()}`);
} finally {
  cleanupRepoTempDir(repoRoot, tempDir);
}

function compile() {
  if (process.platform === 'win32') {
    const tools = resolveNativeTools({ allowMissing: true });
    assert.ok(tools.vcvars, `MSVC vcvars64.bat 不可用：${tools.failures.join('; ')}`);
    const runner = resolve(tempDir, 'compile-canonical-json-budget.cmd');
    writeFileSync(runner, [
      '@echo off',
      `call "${tools.vcvars}" >nul`,
      'if errorlevel 1 exit /b 91',
      `cl.exe /nologo /std:c++20 /EHsc /utf-8 /W4 "${driver}" ${includePaths.map((path) => `/I"${path}"`).join(' ')} /Fe:"${executable}"`,
      'exit /b %errorlevel%',
    ].join('\r\n'), 'utf8');
    return spawnSync('cmd.exe', ['/d', '/s', '/c', runner], {
      cwd: tempDir,
      encoding: 'utf8',
      shell: false,
      timeout: 60_000,
      windowsHide: true,
    });
  }
  for (const command of ['clang++', 'g++', 'c++']) {
    const probe = spawnSync(command, ['--version'], { encoding: 'utf8', shell: false });
    if (probe.status !== 0) continue;
    return spawnSync(command, [
      '-std=c++20', '-Wall', '-Wextra', driver,
      ...includePaths.flatMap((path) => ['-I', path]), '-o', executable,
    ], { cwd: repoRoot, encoding: 'utf8', shell: false, timeout: 60_000 });
  }
  assert.fail('未找到可用 C++20 编译器');
}

function failure(label, result) {
  return `${label}\nstatus=${result.status}\n${[result.stdout, result.stderr, result.error?.message].filter(Boolean).join('\n')}`;
}
