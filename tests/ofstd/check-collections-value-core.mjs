import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { resolveNativeTools } from '../../scripts/native/resolve-native-tools.mjs';
import { runWithVcvars } from '../../scripts/native/run-with-vcvars.mjs';
import { resolveOfslLayoutPath } from '../../scripts/lib/ofsl-output-layout.mjs';
import { cleanupRepoTempDir, mkRepoTempDir } from '../framework/temp-root.mjs';
import { resolveRunnerLayout } from '../framework/ofslRunnerLayout.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const layout = resolveRunnerLayout({ sourceRoot: repoRoot });
const asanRequested = process.argv.includes('--asan');
const header = resolve(repoRoot, 'cpp/core/collections/collections_core.h');
const sources = [
  resolveOfslLayoutPath(layout, 'dist/cpp/collections/collections_c_api.cpp'),
  resolve(repoRoot, 'cpp/runtime/ofsn_runtime.cpp'),
  resolve(repoRoot, 'cpp/core/collections/collections_core.cpp'),
  resolve(repoRoot, 'cpp/core/collections/collections_value_access.cpp'),
  resolve(repoRoot, 'cpp/core/collections/collections_generated_core_anchor.cpp'),
];
const includePaths = [
  repoRoot,
  resolve(repoRoot, 'cpp/runtime'),
  resolve(repoRoot, 'cpp/c_api'),
  resolve(repoRoot, 'cpp/core/collections'),
  resolve(repoRoot, 'cpp/core/ofstd'),
];
const driver = resolve(repoRoot, 'tests/ofstd/native/collections_value_core_test.cpp');
const tempDir = mkRepoTempDir(repoRoot, ['tests', 'collections-value-core'], 'focused');
const executable = resolve(tempDir, process.platform === 'win32' ? 'collections_value_core_test.exe' : 'collections_value_core_test');

try {
  assert.ok(existsSync(header), 'Collections Value Core header 尚未实现');
  for (const source of sources) assert.ok(existsSync(source), `Collections Value Core source 尚未实现: ${source}`);

  const compilation = compile();
  assert.equal(compilation.status, 0, failure('Collections Value Core 编译失败', compilation));
  const run = execute();
  assert.equal(run.status, 0, failure('Collections Value Core 行为测试失败', run));
  assert.match(run.stdout.trim(), /^COLLECTIONS_VALUE_CORE checks=\d+ failures=0$/);
  console.log(`Collections Value Core focused PASS: ${run.stdout.trim()}`);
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
        `cl.exe /nologo /MP4 /std:c++20 /EHsc /utf-8 /W4${asanRequested ? ' /fsanitize=address /Zi' : ''} "${driver}" ${sources.map((source) => `"${source}"`).join(' ')} ${includePaths.map((path) => `/I"${path}"`).join(' ')} /Fe:"${executable}"`,
      ],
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
    return spawnSync(command, ['-std=c++20', '-Wall', '-Wextra', '-pthread', ...(asanRequested ? ['-fsanitize=address,undefined', '-fno-sanitize-recover=all'] : []), driver, ...sources, ...includePaths.flatMap((path) => ['-I', path]), '-o', executable], {
      cwd: repoRoot,
      encoding: 'utf8',
      shell: false,
      timeout: 60_000,
    });
  }
  assert.fail('未找到可用 C++20 编译器');
}

function execute() {
  if (process.platform === 'win32' && asanRequested) {
    const tools = resolveNativeTools({ allowMissing: true });
    return runWithVcvars({
      vcvars: tools.vcvars,
      temporaryDirectory: tempDir,
      commands: [
        'set ASAN_OPTIONS=halt_on_error=1',
        `"${executable}"`,
      ],
      cwd: tempDir,
      encoding: 'utf8',
      shell: false,
      timeout: 30_000,
      windowsHide: true,
    });
  }
  return spawnSync(executable, [], {
    cwd: tempDir,
    env: asanRequested ? { ...process.env, ASAN_OPTIONS: 'halt_on_error=1' } : process.env,
    encoding: 'utf8',
    shell: false,
    timeout: 30_000,
    windowsHide: true,
  });
}

function failure(label, result) {
  return `${label}\nstatus=${result.status}\n${[result.stdout, result.stderr, result.error?.message].filter(Boolean).join('\n')}`;
}
