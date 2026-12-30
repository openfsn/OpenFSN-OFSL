import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { resolveNativeTools } from '../../scripts/native/resolve-native-tools.mjs';
import { captureVcvarsEnvironment } from '../../scripts/native/run-with-vcvars.mjs';
import { cleanupRepoTempDir, mkRepoTempDir } from '../framework/temp-root.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const driverPath = resolve(repoRoot, 'tests/ofstd/native/binary_core_test.cpp');
const oraclePath = resolve(repoRoot, 'tests/ofstd/native/binary_core_oracle.h');
const supportPath = resolve(repoRoot, 'tests/ofstd/native/binary_core_test_support.h');
const headerPath = resolve(repoRoot, 'cpp/core/binary/binary_core.h');
const sourcePath = resolve(repoRoot, 'cpp/core/binary/binary_core.cpp');
const hookNames = ['setFailureMode', 'resetOutputCommitCount', 'outputCommitCount'];
const requiredSections = [
  'runNumericMatrix',
  'runNumericNegativeCases',
  'runFramingMatrix',
  'runFramingNegativeCases',
  'runTwoPhaseAndOverlapCases',
  'runAddressAndBorrowCases',
  'runNullAndAtomicityCases',
  'runHookInjectionCases',
  'kMinimumNumericChecks = 400',
  'kMinimumFramingChecks = 300',
  'kMinimumTwoPhaseChecks = 35',
  'kMinimumAddressChecks = 8',
  'kMinimumNullChecks = 18',
  'kMinimumNormalChecks = 800',
  'kMinimumHookChecks = 30',
];

const phases = [];
const tempDir = mkRepoTempDir(repoRoot, ['tests', 'binary-core'], 'focused');

try {
  const driverSource = readFileSync(driverPath, 'utf8');
  const oracleSource = readFileSync(oraclePath, 'utf8');
  const supportSource = readFileSync(supportPath, 'utf8');
  for (const fixturePath of [driverPath, oraclePath, supportPath]) {
    assert.ok(statSync(fixturePath).size < 40_000, `${fixturePath} 必须小于 40000 bytes`);
  }
  for (const section of requiredSections) {
    assert.match(driverSource, new RegExp(`\\b${section}\\b`), `Binary native harness 缺少 ${section}`);
  }
  assert.match(driverSource, /SPEC-OFSTD-Binary@1\.3 \/ wire-oracle-v1/);
  assert.match(driverSource, /OFSL_BINARY_CORE_TEST_HOOKS/);
  assert.match(oracleSource, /kNumericCases/);
  assert.match(oracleSource, /kIntegerBoundaries/);
  assert.match(oracleSource, /kLengthTypes/);
  assert.match(supportSource, /runSection/);
  assert.match(supportSource, /verifyNumericCase/);
  assert.match(supportSource, /verifyFramingCase/);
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

  const probeExecutable = executablePath('binary_core_probe');
  const probeCompile = compile(compiler, probeExecutable, 'probe');
  assert.equal(probeCompile.status, 0, commandFailure('Binary Core 独立 fixture probe 编译失败', probeCompile));
  phases.push('probe-compile');
  const probeRun = runExecutable(probeExecutable, 30_000);
  assert.equal(probeRun.status, 0, commandFailure('Binary Core 独立 fixture probe 运行失败', probeRun));
  assert.equal(probeRun.stdout.trim(), 'BINARY_CORE_HARNESS_PROBE checks=5 failures=0');
  phases.push('probe-run');

  const stubSurface = writeStubSurface();
  const stubNormalCompile = compile(compiler, executablePath('binary_core_stub_normal'),
    'normal', stubSurface);
  assert.equal(stubNormalCompile.status, 0,
    commandFailure('Binary Core normal 主体未通过 stub 契约编译/链接', stubNormalCompile));
  phases.push('stub-normal-contract-link');
  const stubHookCompile = compile(compiler, executablePath('binary_core_stub_hook'),
    'hook', stubSurface);
  assert.equal(stubHookCompile.status, 0,
    commandFailure('Binary Core hook 主体未通过 stub 契约编译/链接', stubHookCompile));
  phases.push('stub-hook-contract-link');

  const normalExecutable = executablePath('binary_core_normal_native');
  const normalCompile = compile(compiler, normalExecutable, 'normal');
  const missingProduction = [headerPath, sourcePath].filter((path) => !existsSync(path));
  if (missingProduction.length > 0) {
    assert.notEqual(normalCompile.status, 0, '缺少 Binary Core 生产面时正常编译不得误通过');
    assert.match(processOutput(normalCompile), /binary_core(?:\.h|\.cpp)|cpp[\\/]core[\\/]binary/i);
    phases.push('normal-production-compile:expected-missing-surface');
    assert.deepEqual(
      missingProduction.map((path) => path.slice(repoRoot.length + 1).replaceAll('\\', '/')),
      [],
      `Binary Core 生产面尚未实现；framework=${phases.join(',')}`,
    );
  }
  assert.equal(normalCompile.status, 0, commandFailure('Binary Core 正常无宏编译失败', normalCompile));
  phases.push('normal-production-compile');
  const normalRun = runExecutable(normalExecutable, 60_000);
  assert.equal(normalRun.status, 0, commandFailure('Binary Core 公共行为矩阵失败', normalRun));
  assert.match(normalRun.stdout.trim(), /^BINARY_CORE_NORMAL_NATIVE checks=\d+ failures=0 allocations=0$/);
  phases.push('normal-production-runtime');

  for (const hookName of hookNames) {
    const headerNegative = compilePublicHeaderHookNegative(compiler, hookName);
    assert.notEqual(headerNegative.status, 0, `公开 Binary header 不得声明 ${hookName}`);
    assert.match(processOutput(headerNegative), /test|namespace|not a class|undeclared/i);
    phases.push(`public-header-hook-negative:${hookName}`);
  }
  for (const hookName of hookNames) {
    const linkNegative = linkNoMacroHookNegative(compiler, hookName);
    assert.notEqual(linkNegative.status, 0, `无宏 Binary Core 不得导出 ${hookName}`);
    const output = processOutput(linkNegative);
    assert.match(output, /LNK2019|unresolved external|undefined reference/i);
    assert.match(output, new RegExp(hookName));
    phases.push(`no-macro-hook-link-negative:${hookName}`);
  }

  const hookExecutable = executablePath('binary_core_hook_native');
  const hookCompile = compile(compiler, hookExecutable, 'hook');
  assert.equal(hookCompile.status, 0, commandFailure('Binary Core 私有故障注入编译失败', hookCompile));
  phases.push('hook-injection-compile');
  const hookRun = runExecutable(hookExecutable, 60_000);
  assert.equal(hookRun.status, 0, commandFailure('Binary Core 私有故障注入矩阵失败', hookRun));
  assert.match(hookRun.stdout.trim(), /^BINARY_CORE_HOOK_NATIVE checks=\d+ failures=0$/);
  phases.push('hook-injection-runtime');

  assert.deepEqual(phases, [
    'fixture-schema',
    `toolchain:${compiler.kind}`,
    'probe-compile',
    'probe-run',
    'stub-normal-contract-link',
    'stub-hook-contract-link',
    'normal-production-compile',
    'normal-production-runtime',
    ...hookNames.map((name) => `public-header-hook-negative:${name}`),
    ...hookNames.map((name) => `no-macro-hook-link-negative:${name}`),
    'hook-injection-compile',
    'hook-injection-runtime',
  ]);
  console.log(`Binary Core focused PASS: ${phases.length}/${phases.length} phases; ${normalRun.stdout.trim()}; ${hookRun.stdout.trim()}`);
} catch (error) {
  console.error(`Binary Core focused RED: pass=${phases.length} fail=1 phases=${phases.join(',') || '[none]'}`);
  throw error;
} finally {
  cleanupRepoTempDir(repoRoot, tempDir);
}

function writeStubSurface() {
  const includeRoot = resolve(tempDir, 'stub-contract');
  const stubHeader = resolve(includeRoot, 'cpp/core/binary/binary_core.h');
  const stubSource = resolve(includeRoot, 'binary_core_stub.cpp');
  mkdirSync(dirname(stubHeader), { recursive: true });
  writeFileSync(stubHeader, [
    '#pragma once',
    '#include <cstdint>',
    'namespace ofsl::binary {',
    'struct BinaryCore {};',
    'std::int32_t readNumeric(BinaryCore*, const std::uint8_t*, std::uint64_t, std::uint64_t, std::int32_t, std::int32_t, std::uint64_t*, std::uint64_t*) noexcept;',
    'std::int32_t writeNumeric(BinaryCore*, std::int32_t, std::uint64_t, std::int32_t, std::uint8_t*, std::uint64_t, std::uint64_t*) noexcept;',
    'std::int32_t inspectLengthPrefixedBytes(BinaryCore*, const std::uint8_t*, std::uint64_t, std::uint64_t, std::int32_t, std::int32_t, std::uint64_t*, std::uint64_t*, std::uint64_t*) noexcept;',
    'std::int32_t readLengthPrefixedBytes(BinaryCore*, const std::uint8_t*, std::uint64_t, std::uint64_t, std::int32_t, std::int32_t, std::uint8_t*, std::uint64_t, std::uint64_t*) noexcept;',
    'std::int32_t writeLengthPrefixedBytes(BinaryCore*, const std::uint8_t*, std::uint64_t, std::int32_t, std::int32_t, std::uint8_t*, std::uint64_t, std::uint64_t*) noexcept;',
    '}',
  ].join('\n'), 'utf8');
  writeFileSync(stubSource, [
    '#include "cpp/core/binary/binary_core.h"',
    'namespace ofsl::binary {',
    'std::int32_t readNumeric(BinaryCore*, const std::uint8_t*, std::uint64_t, std::uint64_t, std::int32_t, std::int32_t, std::uint64_t*, std::uint64_t*) noexcept { return 0; }',
    'std::int32_t writeNumeric(BinaryCore*, std::int32_t, std::uint64_t, std::int32_t, std::uint8_t*, std::uint64_t, std::uint64_t*) noexcept { return 0; }',
    'std::int32_t inspectLengthPrefixedBytes(BinaryCore*, const std::uint8_t*, std::uint64_t, std::uint64_t, std::int32_t, std::int32_t, std::uint64_t*, std::uint64_t*, std::uint64_t*) noexcept { return 0; }',
    'std::int32_t readLengthPrefixedBytes(BinaryCore*, const std::uint8_t*, std::uint64_t, std::uint64_t, std::int32_t, std::int32_t, std::uint8_t*, std::uint64_t, std::uint64_t*) noexcept { return 0; }',
    'std::int32_t writeLengthPrefixedBytes(BinaryCore*, const std::uint8_t*, std::uint64_t, std::int32_t, std::int32_t, std::uint8_t*, std::uint64_t, std::uint64_t*) noexcept { return 0; }',
    '}',
    '#if defined(OFSL_BINARY_CORE_TEST_HOOKS)',
    'namespace ofsl::binary::test {',
    'void setFailureMode(std::int32_t) noexcept {}',
    'void resetOutputCommitCount() noexcept {}',
    'std::uint64_t outputCommitCount() noexcept { return 0; }',
    '}',
    '#endif',
  ].join('\n'), 'utf8');
  return { includeRoot, sourcePath: stubSource };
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

function compile(compiler, executable, mode, surface = null) {
  const probe = mode === 'probe';
  const hook = mode === 'hook';
  const selectedSource = surface?.sourcePath ?? sourcePath;
  const includeRoots = [...(surface ? [surface.includeRoot] : []), repoRoot];
  if (compiler.kind === 'msvc') {
    const definitions = probe
      ? ['/DOFSL_BINARY_HARNESS_PROBE']
      : (hook ? ['/DOFSL_BINARY_CORE_TEST_HOOKS'] : []);
    return spawnSync('cl.exe', [
      '/nologo', '/std:c++20', '/EHsc', '/utf-8', '/W4', '/WX',
      ...(!probe ? ['/MP4'] : []),
      ...definitions,
      driverPath,
      ...(!probe ? [selectedSource] : []),
      ...includeRoots.map((path) => `/I${path}`),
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
  return spawnSync(compiler.command, [
    '-std=c++20', '-Wall', '-Wextra', '-Werror',
    ...(probe ? ['-DOFSL_BINARY_HARNESS_PROBE'] : (hook ? ['-DOFSL_BINARY_CORE_TEST_HOOKS'] : [])),
    driverPath,
    ...(!probe ? [selectedSource] : []),
    ...includeRoots.flatMap((path) => ['-I', path]),
    '-o', executable,
  ], { cwd: repoRoot, encoding: 'utf8', shell: false, timeout: 60_000 });
}

function compilePublicHeaderHookNegative(compiler, hookName) {
  const source = resolve(tempDir, `binary_core_public_${hookName}.cpp`);
  writeFileSync(source, [
    '#include "cpp/core/binary/binary_core.h"',
    'int main() {',
    `  ${hookCall(hookName)}`,
    '  return 0;',
    '}',
  ].join('\n'), 'utf8');
  return compileOne(compiler, source, resolve(tempDir, `binary_core_public_${hookName}`), true,
    '', true);
}

function linkNoMacroHookNegative(compiler, hookName) {
  const source = resolve(tempDir, `binary_core_no_macro_${hookName}.cpp`);
  writeFileSync(source, [
    '#include <cstdint>',
    '#include "cpp/core/binary/binary_core.h"',
    'namespace ofsl::binary::test {',
    `  ${hookForwardDeclaration(hookName)}`,
    '}',
    'int main() {',
    `  ${hookCall(hookName)}`,
    '  return 0;',
    '}',
  ].join('\n'), 'utf8');
  return compileOne(compiler, source, executablePath(`binary_core_no_macro_${hookName}`), false, sourcePath);
}

function compileOne(compiler, source, output, compileOnly, extraSource = '', defineHook = false) {
  if (compiler.kind === 'msvc') {
    return spawnSync('cl.exe', [
      '/nologo', '/std:c++20', '/EHsc', '/utf-8', '/W4', '/WX',
      ...(extraSource ? ['/MP4'] : []),
      ...(defineHook ? ['/DOFSL_BINARY_CORE_TEST_HOOKS'] : []),
      source,
      ...(extraSource ? [extraSource] : []),
      `/I${repoRoot}`,
      ...(compileOnly ? ['/c', `/Fo:${output}.obj`] : [`/Fe:${output}`]),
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
    ...(defineHook ? ['-DOFSL_BINARY_CORE_TEST_HOOKS'] : []),
    ...(compileOnly ? ['-c'] : []),
    source,
    ...(extraSource ? [extraSource] : []),
    '-I', repoRoot,
    '-o', compileOnly ? `${output}.o` : output,
  ], { cwd: repoRoot, encoding: 'utf8', shell: false, timeout: 60_000 });
}

function hookForwardDeclaration(name) {
  if (name === 'setFailureMode') return 'void setFailureMode(std::int32_t) noexcept;';
  if (name === 'resetOutputCommitCount') return 'void resetOutputCommitCount() noexcept;';
  if (name === 'outputCommitCount') return 'std::uint64_t outputCommitCount() noexcept;';
  assert.fail(`未知 Binary test hook：${name}`);
}

function hookCall(name) {
  if (name === 'setFailureMode') return 'ofsl::binary::test::setFailureMode(1);';
  if (name === 'resetOutputCommitCount') return 'ofsl::binary::test::resetOutputCommitCount();';
  if (name === 'outputCommitCount') return 'static_cast<void>(ofsl::binary::test::outputCommitCount());';
  assert.fail(`未知 Binary test hook：${name}`);
}

function runExecutable(executable, timeout) {
  return spawnSync(executable, [], { cwd: tempDir, encoding: 'utf8', shell: false, timeout, windowsHide: true });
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
