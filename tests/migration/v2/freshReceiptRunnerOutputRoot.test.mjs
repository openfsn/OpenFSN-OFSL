import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, relative, resolve, sep, isAbsolute } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { test } from 'node:test';

import { validateMaterializationRoots } from '../../../scripts/fs/materialization-roots.mjs';
import { createOfslOutputLayoutEnvironment, resolveOfslOutputLayout } from '../../../scripts/lib/ofsl-output-layout.mjs';
import { cleanupRepoTempDir, mkRepoTempDir } from '../../framework/temp-root.mjs';
import { runTestProcess } from '../../framework/run-test-process.mjs';
import { parseOfstdGreenArgs, runOfstdGreen } from '../../ofstd/v2/run-ofstd-green.mjs';
import { parseModulesGreenArgs, runModulesGreen } from '../../modules/v2/run-modules-green.mjs';
import { parseOfstdWaveArgs } from '../../ofstd/v2/run-ofstd-wave.mjs';
import { parseOfstdBindingsArgs } from '../../ofstd/v2/run-ofstd-bindings.mjs';
import { loadWave2Allocation } from '../../ofstd/v2/assert-wave2-allocation.mjs';
import { loadAggregateAllocation } from '../../ofstd/v2/assert-aggregate-allocation.mjs';

const repoRoot = resolve(fileURLToPath(new URL('../../../', import.meta.url)));
const fixtureRoot = resolve(repoRoot, 'temp/plan0042-fresh-receipt-runners-20261006');
const candidateManifest = 'reports/migrations/v2/candidate-manifest.json';

test('Modules 真实矩阵子进程从显式 OutputRoot 查找产物，不回落 SourceRoot', () => {
  const outputRoot = mkRepoTempDir(repoRoot, ['plan0042-modules-layout-regression-20261015'], 'matrix-root');
  try {
    writeFileSync(resolve(outputRoot, 'README.md'), '中文说明：Modules 真实子进程输出布局负例，缺产物必须指向本目录；finally 仅清理本目录。\n', 'utf8');
    const outputLayout = resolveOfslOutputLayout({ sourceRoot: repoRoot, outputBaseRoot: outputRoot, mode: 'development' });
    const environment = { ...process.env };
    // 模拟正式独立 runner，避免 node:test 内部序列化协议污染其子进程 TAP。
    delete environment.NODE_TEST_CONTEXT;
    const result = runTestProcess(process.execPath, ['--input-type=module', '-e', `
      import { runMatrix } from ${JSON.stringify(pathToFileURL(resolve(repoRoot, 'tests/modules/v2/run-modules-green.mjs')).href)};
      try { runMatrix('logger', undefined, undefined, undefined, ${JSON.stringify(outputLayout)}); }
      catch (error) { console.error(error.message); process.exitCode = 1; }
    `], { cwd: repoRoot, env: environment, encoding: 'utf8', timeout: 10_000, maxBuffer: 2 * 1024 * 1024 });
    assert.equal(result.status, 1, result.stderr);
    const message = result.stderr.replaceAll('\\\\', '/').replaceAll('\\', '/');
    assert.match(message, /C\+\+ matrix 驱动不存在:/u);
    assert.ok(message.includes(outputRoot.replaceAll('\\', '/')), `真实矩阵必须读取显式 OutputRoot：${message}`);
    assert.equal(message.includes(`${repoRoot.replaceAll('\\', '/')}/dist/development`), false);
  } finally {
    assert.equal(lstatSync(outputRoot).isSymbolicLink(), false);
    cleanupRepoTempDir(repoRoot, outputRoot);
  }
});

test('Modules TAP 真实子进程继承完整 development/release 输出绑定', () => {
  const outputRoot = mkRepoTempDir(repoRoot, ['plan0042-modules-layout-regression-20261015'], 'tap-root');
  try {
    writeFileSync(resolve(outputRoot, 'README.md'), '中文说明：Modules TAP 真实子进程布局继承夹具，finally 仅清理本目录。\n', 'utf8');
    const script = resolve(outputRoot, 'layout-child.test.mjs');
    for (const mode of ['development', 'release']) {
      const outputLayout = resolveOfslOutputLayout({
        sourceRoot: repoRoot, outputBaseRoot: outputRoot, mode,
        ...(mode === 'release' ? { candidateId: 'modules-layout-regression' } : {}),
      });
      writeFileSync(script, [
        "import assert from 'node:assert/strict';",
        "import { test } from 'node:test';",
        `import { resolveRunnerLayout } from ${JSON.stringify(pathToFileURL(resolve(repoRoot, 'tests/framework/ofslRunnerLayout.mjs')).href)};`,
        `test('子进程读取完整受管输出绑定', () => {`,
        `  const layout = resolveRunnerLayout({ sourceRoot: ${JSON.stringify(repoRoot)}, args: [] });`,
        `  for (const [key, value] of Object.entries(${JSON.stringify({
          sourceRoot: repoRoot, outputBaseRoot: outputRoot, mode, candidateId: outputLayout.paths.candidateId,
        })})) assert.equal(layout.paths[key], value);`,
        '});',
        '',
      ].join('\n'), 'utf8');
      const environment = { ...process.env };
      delete environment.NODE_TEST_CONTEXT;
      const result = runTestProcess(process.execPath, ['--input-type=module', '-e', `
        import { runTap } from ${JSON.stringify(pathToFileURL(resolve(repoRoot, 'tests/modules/v2/run-modules-green.mjs')).href)};
        console.log(JSON.stringify(runTap('layout-child', ['--test', ${JSON.stringify(script)}], 1, ${JSON.stringify(outputLayout)})));
      `], { cwd: repoRoot, env: environment, encoding: 'utf8', timeout: 10_000, maxBuffer: 2 * 1024 * 1024 });
      assert.equal(result.status, 0, `${mode}：${result.stdout}\n${result.stderr}`);
      assert.deepEqual(JSON.parse(result.stdout), { pass: 1, fail: 0, skipped: 0 });
    }
  } finally {
    assert.equal(lstatSync(outputRoot).isSymbolicLink(), false);
    cleanupRepoTempDir(repoRoot, outputRoot);
  }
});

test('Modules CLI/API 对父环境 SourceRoot 与 OutputRoot 冲突均在读取收据前严格拒绝', () => {
  const outputRoot = mkRepoTempDir(repoRoot, ['plan0042-modules-layout-regression-20261015'], 'conflict-root');
  try {
    writeFileSync(resolve(outputRoot, 'README.md'), '中文说明：Modules 输出布局冲突负例，finally 仅清理本目录。\n', 'utf8');
    const outputLayout = resolveOfslOutputLayout({ sourceRoot: repoRoot, outputBaseRoot: outputRoot, mode: 'development' });
    const environment = { ...process.env };
    delete environment.NODE_TEST_CONTEXT;
    const cases = [
      [{ ...outputLayout.paths, sourceRoot: outputRoot }, /SourceRoot 与输出布局绑定不一致/u],
      [{ ...outputLayout.paths, outputBaseRoot: repoRoot }, /CLI outputBaseRoot 与输出布局绑定不一致/u],
    ];
    for (const [paths, expected] of cases) {
      const env = createOfslOutputLayoutEnvironment(paths, environment);
      for (const args of [
        [resolve(repoRoot, 'tests/modules/v2/run-modules-green.mjs'), '--output-root', outputRoot],
        ['--input-type=module', '-e', `
          import { runModulesGreen } from ${JSON.stringify(pathToFileURL(resolve(repoRoot, 'tests/modules/v2/run-modules-green.mjs')).href)};
          runModulesGreen({ root: ${JSON.stringify(outputRoot)} });
        `],
        ['--input-type=module', '-e', `
          import { runModulesGreen } from ${JSON.stringify(pathToFileURL(resolve(repoRoot, 'tests/modules/v2/run-modules-green.mjs')).href)};
          runModulesGreen({ root: ${JSON.stringify(outputRoot)}, outputLayout: ${JSON.stringify(outputLayout)} });
        `],
      ]) {
        const result = runTestProcess(process.execPath, args, { cwd: repoRoot, env, encoding: 'utf8', timeout: 10_000 });
        assert.equal(result.status, 1, result.stderr);
        assert.match(result.stderr, expected);
        assert.equal(result.stderr.includes('ENOENT'), false);
        assert.equal(existsSync(resolve(outputRoot, candidateManifest)), false);
      }
    }
    assert.equal(parseModulesGreenArgs(['--output-root', outputRoot, '--mode=release', '--candidate-id=modules-layout-regression']).outputLayout.paths.candidateId,
      'modules-layout-regression');
    assert.throws(() => parseModulesGreenArgs(['--output-root', outputRoot, '--output-root', outputRoot]), /只能指定一次/u);
    assert.throws(() => parseModulesGreenArgs(['--mode=release']),
      (error) => error.diagnostics?.some((diagnostic) => diagnostic.path === 'candidateId'
        && diagnostic.code === 'CONFIG_CANDIDATE_ID_INVALID'));
  } finally {
    assert.equal(lstatSync(outputRoot).isSymbolicLink(), false);
    cleanupRepoTempDir(repoRoot, outputRoot);
  }
});

test('两 runner 默认仍指向仓库根，且显式候选根必须位于普通 temp 路径', () => {
  const outputRoot = mkRepoTempDir(repoRoot, ['plan0042-fresh-runner-fixture-fix-20261015'], 'runner-root');
  try {
    writeFileSync(resolve(outputRoot, 'README.md'), '中文说明：本次 runner 参数测试独立输入，finally 仅清理本目录。\n', 'utf8');
    assert.equal(lstatSync(outputRoot).isSymbolicLink(), false);
    assert.equal(parseOfstdGreenArgs([]).outputRoot, repoRoot);
    assert.equal(parseModulesGreenArgs([]).outputRoot, repoRoot);
    assert.equal(parseOfstdWaveArgs(['--stage=ofstd-wave1']).outputRoot, repoRoot);
    assert.equal(parseOfstdBindingsArgs([]).outputRoot, repoRoot);
    assert.equal(parseOfstdGreenArgs(['--output-root', outputRoot]).outputRoot, outputRoot);
    assert.equal(parseModulesGreenArgs([`--output-root=${outputRoot}`]).outputRoot, outputRoot);
    assert.equal(parseOfstdWaveArgs(['--stage=ofstd-wave2', '--output-root', outputRoot]).outputRoot, outputRoot);
    assert.equal(parseOfstdBindingsArgs([`--output-root=${outputRoot}`]).outputRoot, outputRoot);
    assert.throws(() => validateMaterializationRoots(resolve(repoRoot, 'tests'), repoRoot), /root/);
    assert.throws(() => parseOfstdGreenArgs(['--unknown']), /unknown/);
    assert.throws(() => parseModulesGreenArgs(['--output-root']), /output-root/);
    assert.throws(() => parseOfstdWaveArgs(['--stage=ofstd-wave1', '--stage=ofstd-wave2']), /stage/);
  } finally {
    assert.equal(lstatSync(outputRoot).isSymbolicLink(), false);
    cleanupRepoTempDir(repoRoot, outputRoot);
  }
});

test('两 runner 的原执行入口只从显式候选根读取 r2/r3 manifest', () => {
  mkdirSync(fixtureRoot, { recursive: true });
  const outputRoot = mkdtempSync(resolve(fixtureRoot, 'runner-root-'));
  const failurePath = resolve(repoRoot, 'temp/ofstd/v2-green/ofstd-green-failure.json');
  const failureBefore = existsSync(failurePath) ? readFileSync(failurePath) : null;
  try {
    assert.equal(lstatSync(outputRoot).isSymbolicLink(), false);
    validateMaterializationRoots(outputRoot, repoRoot);
    writeFileSync(resolve(outputRoot, 'README.md'), '中文说明：本次受控 runner root 测试输入，finally 清理。\n', 'utf8');
    const ofstd = parseOfstdGreenArgs(['--output-root', outputRoot]);
    const modules = parseModulesGreenArgs(['--output-root', outputRoot]);
    for (const [label, run] of [['OFSTD', runOfstdGreen], ['Modules', runModulesGreen]]) {
      assert.throws(() => run({ root: label === 'OFSTD' ? ofstd.outputRoot : modules.outputRoot }),
        (error) => error.code === 'ENOENT' && error.message.includes(resolve(outputRoot, candidateManifest)));
    }
    for (const load of [loadWave2Allocation, loadAggregateAllocation]) {
      assert.throws(() => load({ root: outputRoot }),
        (error) => error.code === 'ENOENT'
          && error.message.includes(resolve(outputRoot, 'reports/migrations/v2/case-allocation.json')));
    }
    const ofstdResult = spawnSync(process.execPath, [
      resolve(repoRoot, 'tests/ofstd/v2/run-ofstd-green.mjs'), '--output-root', outputRoot,
    ], { cwd: repoRoot, encoding: 'utf8', shell: false, timeout: 10_000, windowsHide: true });
    assert.equal(ofstdResult.status, 1);
    assert.ok(ofstdResult.stderr.includes(resolve(outputRoot, candidateManifest)));
    assert.equal(existsSync(resolve(outputRoot, 'temp/ofstd/v2-green/ofstd-green-failure.json')), true);
    const waveResult = spawnSync(process.execPath, [
      resolve(repoRoot, 'tests/ofstd/v2/run-ofstd-wave.mjs'), '--stage=ofstd-wave1', '--output-root', outputRoot,
    ], { cwd: repoRoot, encoding: 'utf8', shell: false, timeout: 10_000, windowsHide: true });
    assert.equal(waveResult.status, 1);
    const waveFailure = JSON.parse(waveResult.stdout).firstFailure;
    assert.equal(waveFailure.step, 'allocation-validation');
    assert.ok(waveFailure.message.includes(resolve(outputRoot, 'reports/migrations/v2/case-allocation.json')));
    assert.equal(existsSync(resolve(outputRoot, 'temp/ofstd/v2-wave/ofstd-wave1-failure.json')), true);
    const waveChild = spawnSync(process.execPath, [
      resolve(repoRoot, 'tests/ofstd/check-numeric-contract.mjs'), '--test', '--output-root', outputRoot,
    ], { cwd: repoRoot, encoding: 'utf8', shell: false, timeout: 30_000, maxBuffer: 2 * 1024 * 1024, windowsHide: true });
    assert.equal(waveChild.status, 1, `${waveChild.stdout}\n${waveChild.stderr}`);
    assert.ok(`${waveChild.stdout}\n${waveChild.stderr}`.includes(resolve(outputRoot, 'reports/migrations/v2/case-allocation.json')));
    const modulesResult = spawnSync(process.execPath, [
      resolve(repoRoot, 'tests/modules/v2/run-modules-green.mjs'), '--output-root', outputRoot,
    ], { cwd: repoRoot, encoding: 'utf8', shell: false, timeout: 10_000, windowsHide: true });
    assert.equal(modulesResult.status, 1);
    assert.ok(modulesResult.stderr.includes(resolve(outputRoot, candidateManifest)));
    assert.equal(existsSync(failurePath), failureBefore !== null);
    if (failureBefore !== null) assert.deepEqual(readFileSync(failurePath), failureBefore);
  } finally {
    const relation = relative(fixtureRoot, outputRoot);
    assert.ok(relation && relation !== '..' && !relation.startsWith(`..${sep}`) && !isAbsolute(relation));
    assert.equal(lstatSync(outputRoot).isSymbolicLink(), false);
    rmSync(outputRoot, { recursive: true, force: true });
  }
});


test('Wave2 与 Aggregate 从 target index 所在目录读取候选分片并保持覆盖数', () => {
  mkdirSync(fixtureRoot, { recursive: true });
  const outputRoot = mkdtempSync(resolve(fixtureRoot, 'index-relative-readback-'));
  try {
    validateMaterializationRoots(outputRoot, repoRoot);
    const caseIndexPath = resolve(repoRoot, 'reports/migrations/v2/case-allocation.json');
    const targetIndexPath = resolve(repoRoot, 'tests/migration/v2/target-decisions.json');
    const outputCaseIndexPath = resolve(outputRoot, 'reports/migrations/v2/case-allocation.json');
    const outputTargetIndexPath = resolve(outputRoot, 'tests/migration/v2/target-decisions.json');
    mkdirSync(dirname(outputCaseIndexPath), { recursive: true });
    mkdirSync(dirname(outputTargetIndexPath), { recursive: true });
    copyFileSync(caseIndexPath, outputCaseIndexPath);
    copyFileSync(targetIndexPath, outputTargetIndexPath);

    const caseIndex = JSON.parse(readFileSync(caseIndexPath, 'utf8'));
    for (const part of caseIndex.parts) {
      const source = resolve(repoRoot, part.path);
      const destination = resolve(outputRoot, part.path);
      const relation = relative(outputRoot, destination);
      assert.equal(relation.replaceAll('\\', '/'), part.path, `case allocation fixture 分片越界：${part.path}`);
      mkdirSync(dirname(destination), { recursive: true });
      copyFileSync(source, destination);
    }

    const targetIndex = JSON.parse(readFileSync(targetIndexPath, 'utf8'));
    for (const part of targetIndex.parts) {
      const source = resolve(dirname(targetIndexPath), part.path);
      const destination = resolve(dirname(outputTargetIndexPath), part.path);
      const relation = relative(dirname(outputTargetIndexPath), destination);
      assert.equal(relation.replaceAll('\\', '/'), part.path, `target fixture 分片越界：${part.path}`);
      mkdirSync(dirname(destination), { recursive: true });
      copyFileSync(source, destination);
    }

    assert.equal(existsSync(resolve(outputRoot, 'target-decisions/part-000.jsonl')), false);
    assert.equal(loadWave2Allocation({ root: outputRoot }).rows.length, 140);
    assert.equal(loadAggregateAllocation({ root: outputRoot }).rows.length, 42);
  } finally {
    const relation = relative(fixtureRoot, outputRoot);
    assert.ok(relation && relation !== '..' && !relation.startsWith(`..${sep}`) && !isAbsolute(relation));
    assert.equal(lstatSync(outputRoot).isSymbolicLink(), false);
    rmSync(outputRoot, { recursive: true, force: true });
  }
});

test('非法输出根只报错，不会把 OFSTD 失败收据写回 canonical 根', () => {
  const failurePaths = [
    'temp/ofstd/v2-green/ofstd-green-failure.json',
    'temp/ofstd/v2-wave/ofstd-wave1-failure.json',
    'temp/ofstd/v2-bindings/ofstd-bindings-failure.json',
  ].map((path) => resolve(repoRoot, path));
  const before = failurePaths.map((path) => existsSync(path) ? readFileSync(path) : null);
  const commands = [
    ['tests/ofstd/v2/run-ofstd-green.mjs'],
    ['tests/modules/v2/run-modules-green.mjs'],
    ['tests/ofstd/v2/run-ofstd-wave.mjs', '--stage=ofstd-wave1'],
    ['tests/ofstd/v2/run-ofstd-bindings.mjs'],
  ];
  for (const [script, ...args] of commands) {
    const result = spawnSync(process.execPath, [resolve(repoRoot, script), ...args, '--output-root', resolve(repoRoot, 'tests')], {
      cwd: repoRoot,
      encoding: 'utf8',
      shell: false,
      timeout: 10_000,
      windowsHide: true,
    });
    assert.equal(result.status, 1, `${script} 必须拒绝越界输出根：${result.stderr}`);
    assert.match(result.stderr, /仓库根或仓库 temp/);
  }
  for (let index = 0; index < failurePaths.length; index += 1) {
    assert.equal(existsSync(failurePaths[index]), before[index] !== null);
    if (before[index] !== null) assert.deepEqual(readFileSync(failurePaths[index]), before[index]);
  }
});
