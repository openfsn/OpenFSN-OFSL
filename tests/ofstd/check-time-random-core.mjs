import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { resolveNativeTools } from '../../scripts/native/resolve-native-tools.mjs';
import { runWithVcvars } from '../../scripts/native/run-with-vcvars.mjs';
import { cleanupRepoTempDir, mkRepoTempDir } from '../framework/temp-root.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const asanRequested = process.argv.includes('--asan');
const headers = [
  resolve(repoRoot, 'cpp/core/time/time_core.h'),
  resolve(repoRoot, 'cpp/core/deterministic_random/deterministic_random_core.h'),
  resolve(repoRoot, 'cpp/runtime/ofsn_clock_provider.h'),
];
const sources = [
  resolve(repoRoot, 'cpp/core/time/time_core.cpp'),
  resolve(repoRoot, 'cpp/core/deterministic_random/deterministic_random_core.cpp'),
];
const driver = resolve(repoRoot, 'tests/ofstd/native/time_random_core_test.cpp');
const tempDir = mkRepoTempDir(repoRoot, ['tests', 'time-random-core'], 'focused');
const executable = resolve(tempDir, process.platform === 'win32' ? 'time_random_core_test.exe' : 'time_random_core_test');

try {
  for (const path of [...headers, ...sources, driver]) {
    assert.ok(existsSync(path), `Time/Random Core 公共行为入口尚未实现: ${path}`);
  }
  const driverSource = readFileSync(driver, 'utf8');
  assert.match(driverSource, /extern "C" ofsn_status_t ofsn_random_fill\(/,
    'Time/Random native harness 必须替代唯一 v2 SecureRandom C ABI');
  assert.doesNotMatch(driverSource, /ofsn_random_bytes\(/,
    'Time/Random native harness 不得保留已迁移的随机 C ABI stub');
  const compilation = compile();
  assert.equal(compilation.status, 0, failure('Time/Random Core 编译失败', compilation));
  const run = execute();
  assert.equal(run.status, 0, failure('Time/Random Core 行为测试失败', run));
  assert.match(run.stdout.trim(), /^TIME_RANDOM_CORE checks=\d+ failures=0$/);
  console.log(`Time/Random Core focused PASS: ${run.stdout.trim()}`);
} finally {
  cleanupRepoTempDir(repoRoot, tempDir);
}

function compile() {
  if (process.platform === 'win32') {
    const tools = resolveNativeTools({ allowMissing: true });
    assert.ok(tools.vcvars, `MSVC vcvars64.bat 不可用：${tools.failures.join('; ')}`);
    return runWithVcvars({
      vcvars: tools.vcvars,
      temporaryDirectory: tempDir,
      commands: [
        `cl.exe /nologo /MP4 /std:c++20 /EHsc /utf-8 /W4 /WX${asanRequested ? ' /fsanitize=address /Zi' : ''} "${driver}" ${sources.map((source) => `"${source}"`).join(' ')} /I"${repoRoot}" /I"${resolve(repoRoot, 'cpp/runtime')}" /Fe:"${executable}"`,
      ],
      cwd: tempDir, encoding: 'utf8', shell: false, timeout: 60_000, windowsHide: true,
    });
  }
  for (const command of ['clang++', 'g++', 'c++']) {
    const probe = spawnSync(command, ['--version'], { encoding: 'utf8', shell: false });
    if (probe.status !== 0) continue;
    return spawnSync(command, [
      '-std=c++20', '-Wall', '-Wextra', '-Werror',
      ...(asanRequested ? ['-fsanitize=address,undefined', '-fno-sanitize-recover=all'] : []),
      driver, ...sources, '-I', repoRoot, '-I', resolve(repoRoot, 'cpp/runtime'), '-o', executable,
    ], { cwd: repoRoot, encoding: 'utf8', shell: false, timeout: 60_000 });
  }
  assert.fail('未找到可用 C++20 编译器');
}

function execute() {
  if (process.platform === 'win32' && asanRequested) {
    const tools = resolveNativeTools({ allowMissing: true });
    assert.ok(tools.vcvars, `MSVC vcvars64.bat 不可用：${tools.failures.join('; ')}`);
    return runWithVcvars({
      vcvars: tools.vcvars,
      temporaryDirectory: tempDir,
      commands: [
        `"${executable}"`,
      ],
      cwd: tempDir,
      env: { ...process.env, ASAN_OPTIONS: 'halt_on_error=1' },
      encoding: 'utf8', shell: false, timeout: 30_000, windowsHide: true,
    });
  }
  return spawnSync(executable, [], {
    cwd: tempDir,
    env: asanRequested ? { ...process.env, ASAN_OPTIONS: 'halt_on_error=1' } : process.env,
    encoding: 'utf8', shell: false, timeout: 30_000, windowsHide: true,
  });
}

function failure(label, result) {
  return `${label}\nstatus=${result.status}\n${[result.stdout, result.stderr, result.error?.message].filter(Boolean).join('\n')}`;
}
