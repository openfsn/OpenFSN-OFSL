import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { resolveNativeTools } from '../../scripts/native/resolve-native-tools.mjs';
import { captureVcvarsEnvironment } from '../../scripts/native/run-with-vcvars.mjs';
import { cleanupRepoTempDir, mkRepoTempDir } from '../framework/temp-root.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const driverPath = resolve(repoRoot, 'tests/ofstd/native/math_core_test.cpp');
const headerPath = resolve(repoRoot, 'cpp/core/math/math_core.h');
const sourcePath = resolve(repoRoot, 'cpp/core/math/math_core.cpp');
const hookNames = [
  'setFailureMode',
  'resetOutputCommitCount',
  'outputCommitCount',
];
const requiredSections = [
  'runRawOracleCases',
  'runNegativeAtomicityCases',
  'runFenvCases',
  'runHookInjectionCases',
  'runInstrumentedCall',
  'runInstrumentedNullOut',
  'runSingleBehaviorCases',
  'kExpectedNormalChecks = 473',
  'kExpectedHookChecks = 55',
];

const phases = [];
const tempDir = mkRepoTempDir(repoRoot, ['tests', 'math-core'], 'focused');

try {
  const driverSource = readFileSync(driverPath, 'utf8');
  for (const section of requiredSections) {
    assert.match(driverSource, new RegExp(`\\b${section}\\b`), `Native harness 缺少 ${section}`);
  }
  assert.match(driverSource, /SPEC-OFSTD-Math@1\.2 \/ raw-oracle-v1/);
  assert.match(driverSource, /OFSL_MATH_CORE_TEST_HOOKS/);
  assert.match(driverSource, /static_assert\(kZeroCases\.size\(\) == 20\)/);
  assert.match(driverSource, /static_assert\(kRawOracleCases\.size\(\) == 44\)/);
  phases.push('fixture-schema');

  const compiler = resolveCompiler();
  if (compiler.kind === 'msvc') {
    compiler.environment = captureVcvarsEnvironment({
      vcvars: compiler.vcvars,
      cwd: repoRoot,
      temporaryDirectory: tempDir,
    });
  }
  phases.push(`toolchain:${compiler.kind}`);

  const probeExecutable = executablePath('math_core_probe');
  const probeCompile = compile(compiler, probeExecutable, 'probe');
  assert.equal(probeCompile.status, 0, commandFailure('Math Core 独立 table harness probe 编译失败', probeCompile));
  phases.push('probe-compile');

  const probeRun = runExecutable(probeExecutable, 30_000);
  assert.equal(probeRun.status, 0, commandFailure('Math Core 独立 table harness probe 运行失败', probeRun));
  assert.equal(probeRun.stdout.trim(), 'MATH_CORE_HARNESS_PROBE checks=4 failures=0');
  phases.push('probe-run');

  const normalExecutable = executablePath('math_core_normal_native');
  const normalCompile = compile(compiler, normalExecutable, 'normal');
  const missingProduction = [headerPath, sourcePath].filter((path) => !existsSync(path));
  if (missingProduction.length > 0) {
    assert.notEqual(normalCompile.status, 0, '缺少 Math Core 生产面时正常无宏编译不得误通过');
    const output = processOutput(normalCompile);
    assert.match(output, /math_core(?:\.h|\.cpp)|cpp[\\/]core[\\/]math/i);
    phases.push('normal-production-compile:expected-missing-surface');
    assert.deepEqual(
      missingProduction.map((path) => path.slice(repoRoot.length + 1).replaceAll('\\', '/')),
      [],
      `Math Core 生产面尚未实现；framework=${phases.join(',')}`,
    );
  }

  assert.equal(normalCompile.status, 0, commandFailure('Math Core 正常无宏编译失败', normalCompile));
  phases.push('normal-production-compile');
  const normalRun = runExecutable(normalExecutable, 60_000);
  assert.equal(normalRun.status, 0, commandFailure('Math Core 正常公共行为矩阵失败', normalRun));
  assert.equal(normalRun.stdout.trim(), 'MATH_CORE_NORMAL_NATIVE checks=473 failures=0');
  phases.push('normal-production-runtime');

  for (const hookName of hookNames) {
    const headerNegative = compilePublicHeaderHookNegative(compiler, hookName);
    assert.notEqual(headerNegative.status, 0, `公开 header 不得声明 ${hookName}`);
    assert.match(processOutput(headerNegative), /test|namespace|not a class|undeclared/i);
    phases.push(`public-header-hook-negative:${hookName}`);
  }

  for (const hookName of hookNames) {
    const linkNegative = linkNoMacroHookNegative(compiler, hookName);
    assert.notEqual(linkNegative.status, 0, `无宏 Math Core 不得导出 ${hookName}`);
    const output = processOutput(linkNegative);
    assert.match(output, /LNK2019|unresolved external|undefined reference/i);
    assert.match(output, new RegExp(hookName));
    phases.push(`no-macro-hook-link-negative:${hookName}`);
  }

  const hookExecutable = executablePath('math_core_hook_native');
  const hookCompile = compile(compiler, hookExecutable, 'hook');
  assert.equal(hookCompile.status, 0, commandFailure('Math Core 故障注入编译失败', hookCompile));
  phases.push('hook-injection-compile');
  const hookRun = runExecutable(hookExecutable, 60_000);
  assert.equal(hookRun.status, 0, commandFailure('Math Core 故障注入矩阵失败', hookRun));
  assert.equal(hookRun.stdout.trim(), 'MATH_CORE_HOOK_NATIVE checks=55 failures=0');
  phases.push('hook-injection-runtime');
  assert.deepEqual(phases, [
    'fixture-schema',
    `toolchain:${compiler.kind}`,
    'probe-compile',
    'probe-run',
    'normal-production-compile',
    'normal-production-runtime',
    ...hookNames.map((hookName) => `public-header-hook-negative:${hookName}`),
    ...hookNames.map((hookName) => `no-macro-hook-link-negative:${hookName}`),
    'hook-injection-compile',
    'hook-injection-runtime',
  ]);
  console.log(`Math Core focused PASS: ${phases.length}/${phases.length} phases; ${normalRun.stdout.trim()}; ${hookRun.stdout.trim()}`);
} catch (error) {
  console.error(`Math Core focused RED: pass=${phases.length} fail=1 phases=${phases.join(',') || '[none]'}`);
  throw error;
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
    const probe = spawnSync(command, ['--version'], {
      encoding: 'utf8', shell: false, timeout: 10_000,
    });
    if (probe.status === 0) return { kind: 'posix', command };
  }
  assert.fail('未找到可用 C++20 编译器');
}

function compile(compiler, executable, mode) {
  const probe = mode === 'probe';
  const hook = mode === 'hook';
  if (compiler.kind === 'msvc') {
    const definitions = probe
      ? ['/DOFSL_MATH_HARNESS_PROBE']
      : (hook ? ['/DOFSL_MATH_CORE_TEST_HOOKS'] : []);
    return spawnSync('cl.exe', [
      '/nologo', '/std:c++20', '/EHsc', '/utf-8', '/W4', '/WX', '/fp:strict',
      ...(!probe ? ['/MP4'] : []),
      ...definitions,
      driverPath,
      ...(!probe ? [sourcePath] : []),
      `/I${repoRoot}`,
      `/Fe:${executable}`,
    ], {
      cwd: tempDir,
      env: compiler.environment,
      encoding: 'utf8',
      shell: false,
      timeout: 60_000,
      windowsHide: true,
    });
  }
  const args = [
    '-std=c++20', '-Wall', '-Wextra', '-Werror',
    '-fno-fast-math', '-ffp-contract=off', '-frounding-math', '-fexcess-precision=standard',
    ...(probe ? ['-DOFSL_MATH_HARNESS_PROBE'] : (hook ? ['-DOFSL_MATH_CORE_TEST_HOOKS'] : [])),
    driverPath,
    ...(!probe ? [sourcePath] : []),
    '-I', repoRoot,
    '-o', executable,
  ];
  return spawnSync(compiler.command, args, {
    cwd: repoRoot,
    encoding: 'utf8',
    shell: false,
    timeout: 60_000,
  });
}

function compilePublicHeaderHookNegative(compiler, hookName) {
  const source = resolve(tempDir, `math_core_public_${hookName}.cpp`);
  writeFileSync(source, [
    '#include "cpp/core/math/math_core.h"',
    'int main() {',
    `  ${hookCall(hookName)}`,
    '  return 0;',
    '}',
  ].join('\n'), 'utf8');
  if (compiler.kind === 'msvc') {
    return spawnSync('cl.exe', [
      '/nologo', '/std:c++20', '/EHsc', '/utf-8', '/W4', '/WX', '/fp:strict',
      '/c', source, `/I${repoRoot}`,
      `/Fo:${resolve(tempDir, `math_core_public_${hookName}.obj`)}`,
    ], {
      cwd: tempDir,
      env: compiler.environment,
      encoding: 'utf8',
      shell: false,
      timeout: 60_000,
      windowsHide: true,
    });
  }
  return spawnSync(compiler.command, [
    '-std=c++20', '-Wall', '-Wextra', '-Werror',
    '-fno-fast-math', '-ffp-contract=off', '-frounding-math', '-fexcess-precision=standard',
    '-c', source, '-I', repoRoot, '-o', resolve(tempDir, `math_core_public_${hookName}.o`),
  ], {
    cwd: repoRoot,
    encoding: 'utf8',
    shell: false,
    timeout: 60_000,
  });
}

function linkNoMacroHookNegative(compiler, hookName) {
  const source = resolve(tempDir, `math_core_no_macro_${hookName}.cpp`);
  writeFileSync(source, [
    '#include "cpp/core/math/math_core.h"',
    'namespace ofsl::math::test {',
    `  ${hookForwardDeclaration(hookName)}`,
    '}',
    'int main() {',
    `  ${hookCall(hookName)}`,
    '  return 0;',
    '}',
  ].join('\n'), 'utf8');
  const executable = executablePath(`math_core_no_macro_${hookName}`);
  if (compiler.kind === 'msvc') {
    return spawnSync('cl.exe', [
      '/nologo', '/MP4', '/std:c++20', '/EHsc', '/utf-8', '/W4', '/WX', '/fp:strict',
      source, sourcePath, `/I${repoRoot}`, `/Fe:${executable}`,
    ], {
      cwd: tempDir,
      env: compiler.environment,
      encoding: 'utf8',
      shell: false,
      timeout: 60_000,
      windowsHide: true,
    });
  }
  return spawnSync(compiler.command, [
    '-std=c++20', '-Wall', '-Wextra', '-Werror',
    '-fno-fast-math', '-ffp-contract=off', '-frounding-math', '-fexcess-precision=standard',
    source, sourcePath, '-I', repoRoot, '-o', executable,
  ], {
    cwd: repoRoot,
    encoding: 'utf8',
    shell: false,
    timeout: 60_000,
  });
}

function hookForwardDeclaration(hookName) {
  if (hookName === 'setFailureMode') return 'void setFailureMode(std::int32_t) noexcept;';
  if (hookName === 'resetOutputCommitCount') return 'void resetOutputCommitCount() noexcept;';
  if (hookName === 'outputCommitCount') return 'std::uint32_t outputCommitCount() noexcept;';
  assert.fail(`未知 Math test hook：${hookName}`);
}

function hookCall(hookName) {
  if (hookName === 'setFailureMode') return 'ofsl::math::test::setFailureMode(1);';
  if (hookName === 'resetOutputCommitCount') return 'ofsl::math::test::resetOutputCommitCount();';
  if (hookName === 'outputCommitCount') return 'static_cast<void>(ofsl::math::test::outputCommitCount());';
  assert.fail(`未知 Math test hook：${hookName}`);
}

function runExecutable(executable, timeout) {
  return spawnSync(executable, [], {
    cwd: tempDir,
    encoding: 'utf8',
    shell: false,
    timeout,
    windowsHide: true,
  });
}

function executablePath(name) {
  return resolve(tempDir, process.platform === 'win32' ? `${name}.exe` : name);
}

function commandFailure(label, result) {
  return `${label}\nstatus=${result.status}\n${processOutput(result)}`;
}

function processOutput(result) {
  return [result.stdout, result.stderr, result.error?.message].filter(Boolean).join('\n').trim();
}
