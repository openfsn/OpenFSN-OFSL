import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { resolveNativeTools } from '../../../scripts/native/resolve-native-tools.mjs';
import { runWithVcvars } from '../../../scripts/native/run-with-vcvars.mjs';
import { resolveOfslLayoutPath } from '../../../scripts/lib/ofsl-output-layout.mjs';
import { cleanupRepoTempDir, mkRepoTempDir } from '../../framework/temp-root.mjs';
import { resolveRunnerLayout } from '../../framework/ofslRunnerLayout.mjs';

const repoRoot = resolve(fileURLToPath(new URL('../../../', import.meta.url)));
const outputLayout = resolveRunnerLayout({ sourceRoot: repoRoot });
const unit = parseUnit(process.argv.slice(2));
const configs = new Map([
  ['memory_buffer', config('memory', [
    'cpp/runtime/ofsn_runtime.cpp',
    'cpp/core/memory_buffer/memory_buffer_core.cpp',
    'cpp/core/memory_buffer/memory_buffer_generated_core_anchor.cpp',
    'dist/cpp/memory_buffer/memory_buffer_c_api.cpp',
  ])],
  ['deterministic_random', config('deterministic_random', [
    'cpp/runtime/ofsn_runtime.cpp',
    'cpp/core/deterministic_random/deterministic_random_core.cpp',
    'cpp/core/deterministic_random/deterministic_random_generated_core_anchor.cpp',
    'dist/cpp/deterministic_random/deterministic_random_c_api.cpp',
  ])],
  ['atomic', config('atomic', [
    'cpp/runtime/ofsn_runtime.cpp',
    'cpp/core/atomic/atomic_core.cpp',
    'cpp/core/atomic/atomic_generated_core_anchor.cpp',
    'dist/cpp/atomic/atomic_c_api.cpp',
  ])],
  ['synchronization', config('synchronization', [
    'cpp/runtime/ofsn_runtime.cpp',
    'cpp/core/synchronization/synchronization_core.cpp',
    'cpp/core/synchronization/synchronization_generated_core_anchor.cpp',
    'dist/cpp/synchronization/synchronization_c_api.cpp',
  ], true)],
  ['execution', config('execution', [
    'cpp/runtime/ofsn_runtime.cpp',
    'cpp/core/execution/execution_core.cpp',
    'cpp/core/execution/execution_generated_core_anchor.cpp',
    'dist/cpp/execution/execution_c_api.cpp',
  ], true)],
]);
const selected = configs.get(unit);
assert.ok(selected, `未知 Wave2 native unit：${unit}`);
const tempDir = mkRepoTempDir(repoRoot, ['tests', 'ofstd', 'v2', unit], 'native-');
const executable = resolve(tempDir, process.platform === 'win32' ? `${unit}.exe` : unit);

try {
  for (const path of [selected.driver, ...selected.sources]) {
    assert.equal(existsSync(path), true, `Wave2 ${unit} production source 缺失：${path}`);
  }
  const compilation = compile();
  assert.equal(compilation.status, 0, failure(`Wave2 ${unit} 编译/链接失败`, compilation));
  const run = spawnSync(executable, [], {
    cwd: tempDir,
    encoding: 'utf8',
    shell: false,
    timeout: 30_000,
    windowsHide: true,
  });
  assert.equal(run.status, 0, failure(`Wave2 ${unit} 真实 C API 行为失败`, run));
  assert.match(run.stdout.trim(), new RegExp(`^OFSTD_WAVE2_NATIVE unit=${unit} checks=\\d+ failures=0$`));
  console.log(run.stdout.trim());
} finally {
  cleanupRepoTempDir(repoRoot, tempDir);
}

function config(name, sources, threaded = false) {
  return {
    driver: resolve(repoRoot, `tests/ofstd/v2/native/${name}_wave2_test.cpp`),
    sources: sources.map((path) => path.startsWith('dist/')
      ? resolveOfslLayoutPath(outputLayout, path)
      : resolve(repoRoot, path)),
    threaded,
  };
}

function compile() {
  const includes = [
    repoRoot,
    resolve(repoRoot, 'cpp/c_api'),
    resolve(repoRoot, 'cpp/runtime'),
    resolve(repoRoot, `cpp/core/${unit}`),
    resolve(repoRoot, 'cpp/core/ofstd'),
  ];
  if (process.platform === 'win32') {
    const tools = resolveNativeTools({ allowMissing: true });
    assert.ok(tools.vcvars, `MSVC vcvars64.bat 不可用：${tools.failures.join('; ')}`);
    return runWithVcvars({
      vcvars: tools.vcvars,
      temporaryDirectory: tempDir,
      commands: [
        `cl.exe /nologo /MP4 /std:c++20 /EHsc /utf-8 /W4 "${selected.driver}" ${selected.sources.map((source) => `"${source}"`).join(' ')} ${includes.map((path) => `/I"${path}"`).join(' ')} /Fe:"${executable}"`,
      ],
      cwd: tempDir, encoding: 'utf8', shell: false, timeout: 120_000, windowsHide: true,
    });
  }
  for (const command of ['clang++', 'g++', 'c++']) {
    if (spawnSync(command, ['--version'], { encoding: 'utf8', shell: false }).status !== 0) continue;
    return spawnSync(command, [
      '-std=c++20', '-Wall', '-Wextra', ...(selected.threaded ? ['-pthread'] : []),
      selected.driver, ...selected.sources,
      ...includes.flatMap((path) => ['-I', path]), '-o', executable,
    ], { cwd: repoRoot, encoding: 'utf8', shell: false, timeout: 120_000 });
  }
  assert.fail('未找到可用 C++20 编译器');
}

function parseUnit(args) {
  const unitArgs = stripLayoutArgs(args);
  assert.equal(unitArgs.length, 1, 'Wave2 native runner 必须且只能传 --unit=<unit>');
  const match = /^--unit=([a-z_]+)$/.exec(unitArgs[0]);
  assert.ok(match, 'Wave2 native runner 参数格式错误');
  return match[1];
}

function stripLayoutArgs(args) {
  const result = [];
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if (['--output-root', '--mode', '--candidate-id'].includes(argument)) {
      assert.ok(args[index + 1] && !args[index + 1].startsWith('--'), `${argument} 缺少值`);
      index += 1;
    } else if (['--output-root=', '--mode=', '--candidate-id='].some((prefix) => argument.startsWith(prefix))) {
      assert.ok(argument.slice(argument.indexOf('=') + 1), `${argument.slice(0, argument.indexOf('='))} 缺少值`);
    } else {
      result.push(argument);
    }
  }
  return result;
}

function failure(label, result) {
  return `${label}\nstatus=${result.status}\n${[result.stdout, result.stderr, result.error?.message].filter(Boolean).join('\n')}`;
}
