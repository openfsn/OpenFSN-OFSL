import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { resolveNativeTools } from '../../../scripts/native/resolve-native-tools.mjs';
import { runWithVcvars } from '../../../scripts/native/run-with-vcvars.mjs';
import { cleanupRepoTempDir, mkRepoTempDir } from '../../framework/temp-root.mjs';
import { resolveOfslLayoutPath } from '../../../scripts/lib/ofsl-output-layout.mjs';
import { resolveRunnerLayout } from '../../framework/ofslRunnerLayout.mjs';
import {
  assertAggregateDriverCoverage,
  groupAggregateRows,
  loadAggregateAllocation,
} from './assert-aggregate-allocation.mjs';

const repoRoot = resolve(fileURLToPath(new URL('../../../', import.meta.url)));
const outputLayout = resolveRunnerLayout({ sourceRoot: repoRoot });
const outputRoot = outputLayout.paths.outputBaseRoot;
const driver = resolve(repoRoot, 'tests/ofstd/v2/native/ofstd_aggregate_test.cpp');
const aggregateEvidence = loadAggregateAllocation({ root: outputRoot });
const aggregateUnits = [...groupAggregateRows(aggregateEvidence.rows)]
  .filter(([, rows]) => rows.some((row) => row.kind === 'container' && row.action === 'retain'))
  .map(([unit]) => unit);
assert.equal(aggregateUnits.length, 11, 'Aggregate production source 必须由11个 retained container机械派生');
const sources = [
  'cpp/runtime/ofsn_runtime.cpp',
  ...aggregateUnits.filter((unit) => unit !== 'foundation')
    .flatMap((unit) => [
      `cpp/core/${unit}/${unit}_core.cpp`,
      ...(unit === 'collections' ? ['cpp/core/collections/collections_value_access.cpp'] : []),
      `cpp/core/${unit}/${unit}_generated_core_anchor.cpp`,
      `dist/cpp/${unit}/${unit}_c_api.cpp`,
    ]),
].map((path) => path.startsWith('dist/')
  ? resolveOfslLayoutPath(outputLayout, path)
  : resolve(repoRoot, path));
const includes = [
  repoRoot,
  resolve(repoRoot, 'cpp/c_api'),
  resolve(repoRoot, 'cpp/runtime'),
  resolve(repoRoot, 'cpp/core/ofstd'),
];
const tempDir = mkRepoTempDir(repoRoot, ['tests', 'ofstd', 'v2', 'aggregate'], 'native-');
const executable = resolve(tempDir, process.platform === 'win32' ? 'ofstd_aggregate.exe' : 'ofstd_aggregate');

try {
  const driverSource = readFileSync(driver, 'utf8');
  assertAggregateDriverCoverage(aggregateEvidence.rows, driverSource, { sourceRoot: repoRoot });
  for (const path of [driver, ...sources]) {
    assert.equal(existsSync(path), true, `Aggregate production source 缺失：${path}`);
  }
  const compilation = compile();
  assert.equal(compilation.status, 0, failure('Aggregate 11-unit编译/链接失败', compilation));
  const run = spawnSync(executable, [], {
    cwd: tempDir,
    encoding: 'utf8',
    shell: false,
    timeout: 30_000,
    windowsHide: true,
  });
  assert.equal(run.status, 0, failure('Aggregate 真实 C API/composition行为失败', run));
  assert.match(run.stdout.trim(),
    /^OFSTD_AGGREGATE_NATIVE units=11 foundationMoves=7 crossUnitValues=1 checks=\d+ failures=0$/);
  console.log(run.stdout.trim());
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
        `cl.exe /nologo /MP4 /std:c++20 /EHsc /utf-8 /W4 "${driver}" ${sources.map((source) => `"${source}"`).join(' ')} ${includes.map((path) => `/I"${path}"`).join(' ')} /Fe:"${executable}"`,
      ],
      cwd: tempDir, encoding: 'utf8', shell: false, timeout: 180_000, windowsHide: true,
    });
  }
  for (const command of ['clang++', 'g++', 'c++']) {
    if (spawnSync(command, ['--version'], { encoding: 'utf8', shell: false }).status !== 0) continue;
    return spawnSync(command, [
      '-std=c++20', '-Wall', '-Wextra', '-pthread', driver, ...sources,
      ...includes.flatMap((path) => ['-I', path]), '-o', executable,
    ], { cwd: repoRoot, encoding: 'utf8', shell: false, timeout: 180_000 });
  }
  assert.fail('未找到可用 C++20 编译器');
}

function failure(label, result) {
  return `${label}\nstatus=${result.status}\n${[result.stdout, result.stderr, result.error?.message].filter(Boolean).join('\n')}`;
}
