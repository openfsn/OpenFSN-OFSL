import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';

import {
  TARGET_DECISIONS_PATH,
  materializeTargetDecisionIndex,
  repoRoot,
} from './inventoryModel.mjs';
import { buildSourceTargetExpectation } from './sourceTargetExpectation.mjs';
import { childEnvironmentWithExactMainTrust } from './candidateMaterializationTestFixture.mjs';
import {
  materializeContractReceipt,
  materializeMigrationCandidate,
} from './candidateMaterializer.mjs';

const ACCEPTANCE_TEMP_ROOT = process.env.OFSL_MIGRATION_TEST_DIRECTORY
  ? resolve(process.env.OFSL_MIGRATION_TEST_DIRECTORY, `source-target-integration-${process.pid}-${Date.now()}`)
  : resolve(repoRoot, 'temp/p42-g0-model-20261014/integration');
const CURRENT_INVENTORY_PATH = 'tests/migration/v2/current-inventory.json';
const TEMP_README = '# source expectation 验收夹具\n\n本目录中的子目录由本测试临时创建。\n';
const SOURCE_INDEX_ERROR = /V2_SOURCE_TARGET_INDEX_MISMATCH/;
const CURRENT_INDEX_ERROR = /V2_SOURCE_CURRENT_INVENTORY_MISMATCH/;
const NON_CANONICAL_SOURCE_ERROR = /唯一 SourceRoot/;

function ensureAcceptanceTempRoot() {
  const projectTemp = resolve(repoRoot, 'temp');
  const relation = relative(projectTemp, ACCEPTANCE_TEMP_ROOT);
  assert.ok(relation && relation !== '..' && !relation.startsWith(`..${sep}`) && !isAbsolute(relation),
    '验收临时目录必须位于本仓库 temp/**');
  for (let current = ACCEPTANCE_TEMP_ROOT; current !== projectTemp; current = dirname(current)) {
    if (existsSync(current)) assert.equal(lstatSync(current).isSymbolicLink(), false, `临时目录禁止链接：${current}`);
  }
  assert.equal(lstatSync(projectTemp).isSymbolicLink(), false);
  if (existsSync(ACCEPTANCE_TEMP_ROOT)) {
    assert.equal(lstatSync(ACCEPTANCE_TEMP_ROOT).isSymbolicLink(), false);
  } else {
    mkdirSync(ACCEPTANCE_TEMP_ROOT, { recursive: true });
  }
  const readmePath = join(ACCEPTANCE_TEMP_ROOT, 'README.md');
  if (existsSync(readmePath)) {
    assert.equal(lstatSync(readmePath).isSymbolicLink(), false);
  } else {
    writeFileSync(readmePath, TEMP_README, { encoding: 'utf8', flag: 'wx' });
  }
}

function createFixtureRoot(name) {
  ensureAcceptanceTempRoot();
  const root = mkdtempSync(join(ACCEPTANCE_TEMP_ROOT, `${name}-`));
  writeFileSync(join(root, 'README.md'), TEMP_README, { encoding: 'utf8', flag: 'wx' });
  return root;
}

function assertContained(base, path) {
  const relation = relative(resolve(base), resolve(path));
  assert.ok(relation !== '..' && !relation.startsWith(`..${sep}`) && !relation.startsWith(sep));
}

function copyHistoricalTargetIndex(root) {
  const indexPath = resolve(repoRoot, TARGET_DECISIONS_PATH);
  const index = JSON.parse(readFileSync(indexPath, 'utf8'));
  const sourceDirectory = resolve(repoRoot, 'tests/migration/v2');
  const files = [{ sourcePath: indexPath, relativePath: TARGET_DECISIONS_PATH }];
  for (const part of index.parts) {
    const sourcePath = resolve(sourceDirectory, part.path);
    assertContained(sourceDirectory, sourcePath);
    files.push({
      sourcePath,
      relativePath: `tests/migration/v2/${part.path}`,
    });
  }
  copyFiles(root, files);
  return index;
}

function copyCurrentInventoryIndex(root) {
  const indexPath = resolve(repoRoot, CURRENT_INVENTORY_PATH);
  const index = JSON.parse(readFileSync(indexPath, 'utf8'));
  const files = [{ sourcePath: indexPath, relativePath: CURRENT_INVENTORY_PATH }];
  for (const part of index.parts) {
    const sourcePath = resolve(repoRoot, part.path);
    assertContained(repoRoot, sourcePath);
    files.push({ sourcePath, relativePath: part.path });
  }
  copyFiles(root, files);
  return index;
}

function copyFiles(root, files) {
  for (const file of files) {
    const destination = resolve(root, file.relativePath);
    assertContained(root, destination);
    mkdirSync(dirname(destination), { recursive: true });
    copyFileSync(file.sourcePath, destination);
  }
}

function writeFreshTargetIndex(root) {
  const expectation = buildSourceTargetExpectation({ sourceRoot: repoRoot });
  const sourceExpectation = {
    schemaVersion: expectation.schemaVersion,
    sourceCommit: expectation.sourceCommit,
    currentInventoryDigest: expectation.currentInventoryDigest,
    expectationDigest: expectation.expectationDigest,
  };
  materializeTargetDecisionIndex(expectation.rows, {
    root,
    metadata: {
      schemaVersion: 'ofsl-v2-target-decisions-1',
      ordering: 'rowId-ascending',
      sourceExpectation,
    },
  });
}

function snapshotTree(root) {
  const entries = [];
  const walk = (directory) => {
    for (const name of readdirSync(directory).sort()) {
      const path = join(directory, name);
      const stat = lstatSync(path);
      assert.equal(stat.isSymbolicLink(), false, `fixture 不得包含链接：${path}`);
      if (stat.isDirectory()) {
        walk(path);
      } else {
        entries.push([
          relative(root, path).split(sep).join('/'),
          createHash('sha256').update(readFileSync(path)).digest('hex'),
        ]);
      }
    }
  };
  walk(root);
  return entries;
}

function withFixture(name, prepare, run) {
  const root = createFixtureRoot(name);
  let baseline = null;
  try {
    prepare(root);
    baseline = snapshotTree(root);
    run(root, baseline);
    assert.deepEqual(snapshotTree(root), baseline, 'R1/R2 负例不得改写输出夹具');
  } finally {
    if (baseline && existsSync(root) && isWithinAcceptanceTemp(root)
      && lstatSync(root).isDirectory()
      && !lstatSync(root).isSymbolicLink()
      && JSON.stringify(snapshotTree(root)) === JSON.stringify(baseline)) {
      rmSync(root, { recursive: true, force: false });
    }
  }
}

function isWithinAcceptanceTemp(path) {
  const relation = relative(ACCEPTANCE_TEMP_ROOT, resolve(path));
  return relation !== '' && relation !== '..'
    && !relation.startsWith(`..${sep}`) && !relation.startsWith(sep);
}

function sourceTargetSnapshot() {
  const indexPath = resolve(repoRoot, TARGET_DECISIONS_PATH);
  const index = JSON.parse(readFileSync(indexPath, 'utf8'));
  const shardRoot = resolve(repoRoot, 'tests/migration/v2');
  const paths = [indexPath, ...index.parts.map((part) => resolve(shardRoot, part.path))];
  return paths.map((path) => ({
    path: relative(repoRoot, path).split(sep).join('/'),
    sha256: createHash('sha256').update(readFileSync(path)).digest('hex'),
  }));
}

for (const [name, materialize] of [
  ['R1 candidate', materializeMigrationCandidate],
  ['R2 receipt', materializeContractReceipt],
]) {
  test(`${name} 从 outputRoot 读取 target index 并拒绝旧 historical map`, () => {
    withFixture(`${name}-stale-target-`, (root) => {
      const oldIndex = copyHistoricalTargetIndex(root);
      assert.equal(Object.hasOwn(oldIndex, 'sourceExpectation'), false);
    }, (root) => {
      const beforeSource = sourceTargetSnapshot();
      assert.throws(
        () => materialize({ root, sourceRoot: repoRoot }),
        SOURCE_INDEX_ERROR,
      );
      assert.deepEqual(sourceTargetSnapshot(), beforeSource, '真实 Source 历史字节必须保持不变');
    });
  });

  test(`${name} 拒绝把旧 candidate outputRoot 冒充 SourceRoot`, () => {
    withFixture(`${name}-source-drift-`, (root) => {
      copyHistoricalTargetIndex(root);
    }, (root) => {
      assert.throws(
        () => materialize({ root, sourceRoot: root }),
        NON_CANONICAL_SOURCE_ERROR,
      );
    });
  });
}

test('R1/R2 拒绝未绑定 Source digest 的 current inventory index', () => {
  withFixture('current-inventory-source-binding-', (root) => {
    writeFreshTargetIndex(root);
    const oldIndex = copyCurrentInventoryIndex(root);
    assert.equal(Object.hasOwn(oldIndex, 'sourceInventoryDigest'), false);
  }, (root, baseline) => {
    for (const materialize of [materializeMigrationCandidate, materializeContractReceipt]) {
      assert.throws(
        () => materialize({ root, sourceRoot: repoRoot }),
        CURRENT_INDEX_ERROR,
      );
      assert.deepEqual(snapshotTree(root), baseline, '拒绝旧 current index 时不得改写输出夹具');
    }
  });
});

function runReadonlyChild(script) {
  return spawnSync(process.execPath, [
    '--permission',
    '--allow-fs-read=*',
    '--input-type=module',
    '--eval',
    script,
  ], {
    cwd: repoRoot,
    encoding: 'utf8',
    shell: false,
    timeout: 20_000,
    maxBuffer: 1 * 1024 * 1024,
    env: childEnvironmentWithExactMainTrust(),
  });
}

test('import 原 Compiler 模块不运行 CLI，且在只读权限下不会写盘', () => {
  withFixture('compiler-import-readonly-', (root) => {}, (root) => {
    const probePath = join(root, 'blocked-write.probe');
    const compilerUrl = pathToFileURL(resolve(repoRoot, 'scripts/compiler/compile-dsl.mjs')).href;
    const script = [
      "import { writeFileSync } from 'node:fs';",
      'let denied = false;',
      `try { writeFileSync(${JSON.stringify(probePath)}, 'forbidden'); }`,
      "catch (error) { denied = error?.code === 'ERR_ACCESS_DENIED'; }",
      "if (!denied) throw new Error('只读权限未能阻止写入探针');",
      `await import(${JSON.stringify(compilerUrl)});`,
    ].join('\n');
    const result = runReadonlyChild(script);

    assert.equal(result.error, undefined, result.error?.message);
    assert.equal(result.status, 0, result.stderr || result.stdout);
    assert.equal(result.stdout, '', 'import 不得触发 CLI 输出');
    assert.equal(existsSync(probePath), false, '权限探针不能写入 fixture');
  });
});

test('内存 Compiler 成功调用静默，失败抛出后调用进程可继续', () => {
  const compilerUrl = pathToFileURL(resolve(repoRoot, 'scripts/compiler/compile-dsl.mjs')).href;
  const success = runReadonlyChild([
    `import { compileSourceUnitsInMemory } from ${JSON.stringify(compilerUrl)};`,
    "const units = compileSourceUnitsInMemory(['ofsl/dsl/modules/crypto/crypto.ofsl.ts']);",
    'if (units.length !== 1) process.exitCode = 1;',
  ].join('\n'));
  assert.equal(success.error, undefined, success.error?.message);
  assert.equal(success.status, 0, success.stderr || success.stdout);
  assert.equal(success.stdout, '', '内存编译成功不得输出 CLI 日志');

  const failure = runReadonlyChild([
    `import { compileSourceUnitsInMemory } from ${JSON.stringify(compilerUrl)};`,
    'let caught = false;',
    'try { compileSourceUnitsInMemory([\'ofsl/dsl/modules/__missing__/__missing__.ofsl.ts\']); }',
    'catch (error) { caught = error instanceof Error; }',
    'if (!caught) process.exitCode = 1;',
    "process.stdout.write('continued');",
  ].join('\n'));
  assert.equal(failure.error, undefined, failure.error?.message);
  assert.equal(failure.status, 0, failure.stderr || failure.stdout);
  assert.equal(failure.stdout, 'continued', 'Compiler失败必须可由调用方catch并继续');
});
