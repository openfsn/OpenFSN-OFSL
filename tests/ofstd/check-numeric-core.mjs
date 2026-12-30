import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { resolveNativeTools } from '../../scripts/native/resolve-native-tools.mjs';
import { captureVcvarsEnvironment } from '../../scripts/native/run-with-vcvars.mjs';
import { cleanupRepoTempDir, mkRepoTempDir } from '../framework/temp-root.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const driverPath = resolve(repoRoot, 'tests/ofstd/native/numeric_core_test.cpp');
const headerPath = resolve(repoRoot, 'cpp/core/numeric/numeric_core.h');
const sourcePath = resolve(repoRoot, 'cpp/core/numeric/numeric_core.cpp');
const includePaths = [repoRoot, resolve(repoRoot, 'cpp/runtime')];
const requiredSections = [
  'runPayloadCases',
  'runConversionCases',
  'runUnaryCases',
  'runBinaryCases',
  'runCompareCases',
  'runClampCases',
  'runParseCases',
  'runFormatCases',
  'runBoundaryAndAtomicityCases',
];

const phases = [];
const tempDir = mkRepoTempDir(repoRoot, ['tests', 'numeric-core'], 'focused');

try {
  const driverSource = readFileSync(driverPath, 'utf8');
  for (const section of requiredSections) {
    assert.match(driverSource, new RegExp(`\\b${section}\\b`), `Native harness 缺少 ${section}`);
  }
  assert.match(driverSource, /Ryu finite profile \+ Numeric signed-zero override/);
  assert.match(driverSource, /SPEC-OFSTD-Numeric@1\.3 \/ oracle-v1/);
  phases.push('fixture-schema');

  const compiler = resolveCompiler();
  phases.push(`toolchain:${compiler.kind}`);

  const probeExecutable = executablePath('numeric_core_probe');
  const probeCompile = compile(compiler, probeExecutable, true);
  assert.equal(probeCompile.status, 0, commandFailure('C++ table harness probe 编译失败', probeCompile));
  phases.push('probe-compile');

  const probeRun = spawnSync(probeExecutable, [], {
    cwd: tempDir,
    encoding: 'utf8',
    shell: false,
    timeout: 30_000,
    windowsHide: true,
  });
  assert.equal(probeRun.status, 0, commandFailure('C++ table harness probe 运行失败', probeRun));
  phases.push('probe-run');

  const nativeExecutable = executablePath('numeric_core_native');
  const nativeCompile = compile(compiler, nativeExecutable, false);
  const missingProduction = [headerPath, sourcePath].filter((path) => !existsSync(path));
  if (missingProduction.length > 0) {
    assert.notEqual(nativeCompile.status, 0, '缺少 Numeric Core 生产面时真实编译不得误通过');
    const output = processOutput(nativeCompile);
    assert.match(output, /numeric_core(?:\.h|\.cpp)|cpp[\\/]core[\\/]numeric/i);
    phases.push('production-compile:expected-missing-surface');
    assert.deepEqual(
      missingProduction.map((path) => path.slice(repoRoot.length + 1).replaceAll('\\', '/')),
      [],
      `Numeric Core 生产面尚未实现；framework=${phases.slice(0, 4).join(',')}`,
    );
  }

  assert.equal(nativeCompile.status, 0, commandFailure('Numeric Core 真实编译失败', nativeCompile));
  phases.push('production-compile');
  const nativeRun = spawnSync(nativeExecutable, [], {
    cwd: tempDir,
    encoding: 'utf8',
    shell: false,
    timeout: 60_000,
    windowsHide: true,
  });
  assert.equal(nativeRun.status, 0, commandFailure('Numeric Core 公共行为矩阵失败', nativeRun));
  assert.match(nativeRun.stdout, /NUMERIC_CORE_NATIVE checks=\d+ failures=0/);
  phases.push('production-runtime');
  console.log(`Numeric Core focused PASS: ${phases.length}/${phases.length} phases; ${nativeRun.stdout.trim()}`);
} catch (error) {
  console.error(`Numeric Core focused RED: pass=${phases.length} fail=1 phases=${phases.join(',') || '[none]'}`);
  throw error;
} finally {
  cleanupRepoTempDir(repoRoot, tempDir);
}

function resolveCompiler() {
  if (process.platform === 'win32') {
    const tools = resolveNativeTools({ allowMissing: true });
    assert.ok(tools.vcvars, `MSVC vcvars64.bat 不可用：${tools.failures.join('; ')}`);
    const environment = captureVcvarsEnvironment({ vcvars: tools.vcvars, cwd: tempDir, temporaryDirectory: tempDir });
    return { kind: 'msvc', environment };
  }
  for (const command of ['clang++', 'g++', 'c++']) {
    const probe = spawnSync(command, ['--version'], {
      encoding: 'utf8', shell: false, timeout: 10_000,
    });
    if (probe.status === 0) return { kind: 'posix', command };
  }
  assert.fail('未找到可用 C++20 编译器');
}

function compile(compiler, executable, probe) {
  if (compiler.kind === 'msvc') {
    return spawnSync('cl.exe', [
      '/nologo', '/std:c++20', '/EHsc', '/utf-8', '/W4', '/WX',
      ...(!probe ? ['/MP4'] : []),
      ...(probe ? ['/DOFSL_NUMERIC_HARNESS_PROBE'] : []),
      driverPath, ...(!probe ? [sourcePath] : []),
      ...includePaths.map((path) => `/I${path}`), `/Fe:${executable}`,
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
    ...(probe ? ['-DOFSL_NUMERIC_HARNESS_PROBE'] : []),
    driverPath,
    ...(!probe ? [sourcePath] : []),
    ...includePaths.flatMap((path) => ['-I', path]),
    '-o', executable,
  ];
  return spawnSync(compiler.command, args, {
    cwd: repoRoot,
    encoding: 'utf8',
    shell: false,
    timeout: 60_000,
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
