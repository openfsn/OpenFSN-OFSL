import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { resolveNativeTools } from '../../../scripts/native/resolve-native-tools.mjs';
import { runWithVcvars } from '../../../scripts/native/run-with-vcvars.mjs';
import { resolveOfslLayoutPath } from '../../../scripts/lib/ofsl-output-layout.mjs';
import { cleanupRepoTempDir, mkRepoTempDir } from '../../framework/temp-root.mjs';
import { resolveRunnerLayout } from '../../framework/ofslRunnerLayout.mjs';
import { assertTargetDecisionCaseSelection, outputRootFromArgs } from './assert-wave1-allocation.mjs';

// @aiep WHY：KAT 必须调用真实 ofsn_random_get C ABI；缺少 carrier/Core 实现时保持 RED，不能在测试夹具中补语义。
const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const outputLayout = resolveRunnerLayout({ sourceRoot: repoRoot });
const outputRoot = outputRootFromArgs(process.argv.slice(2));
const tempDir = mkRepoTempDir(repoRoot, ['tests', 'ofstd', 'v2-random-get-kat'], 'focused');
const driver = resolve(tempDir, 'random_get_kat.cpp');
const executable = resolve(tempDir, process.platform === 'win32' ? 'random_get_kat.exe' : 'random_get_kat');
const cApi = resolveOfslLayoutPath(outputLayout, 'dist/cpp/deterministic_random/deterministic_random_c_api.cpp');
const coreHeader = resolve(repoRoot, 'cpp/core/deterministic_random/deterministic_random_core.h');
const coreSource = resolve(repoRoot, 'cpp/core/deterministic_random/deterministic_random_core.cpp');
const coreAnchor = resolve(repoRoot, 'cpp/core/deterministic_random/deterministic_random_generated_core_anchor.cpp');
const runtimeSource = resolve(repoRoot, 'cpp/runtime/ofsn_runtime.cpp');

try {
  assertTargetDecisionCaseSelection({
    caseId: 'v2-random-get-kat',
    rowId: 'deterministic_random:method:Random.get',
    action: 'add',
    root: outputRoot,
  });
  for (const path of [cApi, coreHeader, coreSource, coreAnchor, runtimeSource]) {
    assert.ok(existsSync(path), `Random.get KAT 生产输入缺失：${path}`);
  }
  writeFileSync(driver, [
    '#include "cpp/c_api/ofsn_deterministic_random.h"',
    '#include <cstdint>',
    '#include <cstdio>',
    '',
    'int main() {',
    '  std::uint64_t value = 0;',
    '  const auto status = ofsn_random_uint64_derive(UINT64_C(5489), &value);',
    '  if (status != 0 || value != UINT64_C(14514284786278117030)) {',
    '    std::fprintf(stderr, "RANDOM_GET_KAT status=%d value=%llu\\n",',
    '      static_cast<int>(status), static_cast<unsigned long long>(value));',
    '    return 1;',
    '  }',
    '  std::printf("RANDOM_GET_KAT checks=1 failures=0 value=%llu\\n",',
    '    static_cast<unsigned long long>(value));',
    '  return 0;',
    '}',
    '',
  ].join('\n'), 'utf8');

  const compiler = resolveCompiler();
  const compilation = compile(compiler);
  assert.equal(compilation.status, 0, commandFailure('Random.get KAT 编译失败', compilation));
  const run = spawnSync(executable, [], {
    cwd: tempDir,
    encoding: 'utf8',
    shell: false,
    timeout: 30_000,
    maxBuffer: 128 * 1024,
    windowsHide: true,
  });
  assert.equal(run.status, 0, commandFailure('Random.get KAT 运行失败', run));
  assert.match(run.stdout.trim(), /^RANDOM_GET_KAT checks=1 failures=0 value=\d+$/u);
  console.log(run.stdout.trim());
} finally {
  cleanupRepoTempDir(repoRoot, tempDir);
}

function resolveCompiler() {
  if (process.platform === 'win32') {
    const tools = resolveNativeTools({ allowMissing: true });
    assert.ok(tools.vcvars, `MSVC vcvars64.bat 不可用：${tools.failures.join('; ')}`);
    return { kind: 'msvc', vcvars: tools.vcvars };
  }
  for (const command of ['clang++', 'g++', 'c++']) {
    const probe = spawnSync(command, ['--version'], { encoding: 'utf8', shell: false, timeout: 10_000 });
    if (probe.status === 0) return { kind: 'posix', command };
  }
  assert.fail('未找到可用 C++20 编译器');
}

function compile(compiler) {
  // WHY：本 KAT 只验 one-shot C ABI，按函数裁剪未调用的 resource exports，且不在测试侧伪造其 Core anchors。
  const sources = [driver, cApi, coreSource, coreAnchor, runtimeSource];
  if (compiler.kind === 'msvc') {
    return runWithVcvars({
      vcvars: compiler.vcvars,
      temporaryDirectory: tempDir,
      commands: [
        `cl.exe /nologo /MP4 /std:c++20 /EHsc /utf-8 /W4 /WX /Gy ${sources.map((path) => `"${path}"`).join(' ')} /I"${repoRoot}" /I"${resolve(repoRoot, 'cpp/c_api')}" /I"${resolve(repoRoot, 'cpp/runtime')}" /I"${resolve(repoRoot, 'cpp/core/ofstd')}" /Fe:"${executable}" /link /OPT:REF`,
      ],
      cwd: tempDir, encoding: 'utf8', shell: false, timeout: 60_000, maxBuffer: 256 * 1024, windowsHide: true,
    });
  }
  const gcSectionsFlag = process.platform === 'darwin' ? '-Wl,-dead_strip' : '-Wl,--gc-sections';
  return spawnSync(compiler.command, [
    '-std=c++20', '-Wall', '-Wextra', '-Werror', '-ffunction-sections', ...sources,
    '-I', repoRoot, '-I', resolve(repoRoot, 'cpp/c_api'), '-I', resolve(repoRoot, 'cpp/runtime'), '-I', resolve(repoRoot, 'cpp/core/ofstd'),
    gcSectionsFlag, '-o', executable,
  ], {
    cwd: repoRoot, encoding: 'utf8', shell: false, timeout: 60_000, maxBuffer: 256 * 1024, windowsHide: true,
  });
}

function commandFailure(label, result) {
  return `${label}\nstatus=${result.status}\n${[result.stdout, result.stderr, result.error?.message].filter(Boolean).join('\n')}`;
}
