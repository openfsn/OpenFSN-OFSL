import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  extractCurrentInventory,
  materializeTargetDecisionIndex,
  repoRoot,
  TARGET_DECISIONS_PATH,
  TARGET_READBACK_PATH,
  toSpecRow,
} from './inventoryModel.mjs';
import { sha256OfCanonicalJson } from '../../../scripts/release/lib/release-utils.mjs';
import { buildSourceTargetExpectation } from './sourceTargetExpectation.mjs';

const CHECK_BATCH_A_PATH = fileURLToPath(new URL('./checkBatchA.mjs', import.meta.url));
const INVENTORY_INDEX_PATH = 'tests/migration/v2/current-inventory.json';

test('checkBatchA --output-root 从指定临时根读取 inventory index', () => {
  const outputRoot = createTempRoot();
  try {
    assert.equal(existsSync(resolve(repoRoot, INVENTORY_INDEX_PATH)), true, 'canonical inventory 应已存在，以便验证默认根未被忽略');
    const canonicalBefore = snapshotInventoryFiles(repoRoot);
    const { status, result } = runCheckBatchA(['--output-root', outputRoot]);
    assert.equal(status, 2);
    assert.equal(result.failures.some((failure) => (
      failure.code === 'V2_INVENTORY_INDEX_MISSING' && failure.path === INVENTORY_INDEX_PATH
    )), true, '空临时根应报告缺少其 inventory index');

    const current = extractCurrentInventory();
    const expectedRowsDigest = sha256OfCanonicalJson(current.rows.map(toSpecRow));
    const firstWrite = runCheckBatchA(['--write', '--output-root', outputRoot]);
    assertInventoryRun(firstWrite, current.rows.length);
    const firstFiles = snapshotInventoryFiles(outputRoot);
    const index = JSON.parse(readFileSync(resolve(outputRoot, INVENTORY_INDEX_PATH), 'utf8'));
    assert.equal(index.source.sourceCommit, current.source.sourceCommit);
    assert.equal(index.sourceInventoryDigest, current.inventoryDigest, 'fresh current inventory index 必须绑定 Source inventory digest');
    assert.equal(index.aggregate.rowsDigest, expectedRowsDigest, '候选 inventory rows 必须与当前 live Source 完全一致');
    assert.equal(index.aggregate.rowCount, current.rows.length);
    const { indexDigest, ...indexBody } = index;
    assert.equal(indexDigest, sha256OfCanonicalJson(indexBody), 'current inventory indexDigest 必须覆盖 Source binding metadata');

    const secondWrite = runCheckBatchA(['--write', '--output-root', outputRoot]);
    assertInventoryRun(secondWrite, current.rows.length);
    assert.deepEqual(snapshotInventoryFiles(outputRoot), firstFiles, '同一 Source 的第二次写入必须字节稳定');

    const readback = runCheckBatchA(['--output-root', outputRoot]);
    assertInventoryRun(readback, current.rows.length);
    assert.equal(readback.result.shardCount, index.parts.length);
    assert.deepEqual(snapshotInventoryFiles(repoRoot), canonicalBefore, '候选输出不能改写 canonical current inventory');
  } finally {
    removeTempRoot(outputRoot);
  }
});

test('checkBatchA --output-root 将 readback 与生成观察限制在指定根', () => {
  const outputRoot = createTempRoot();
  try {
    const run = runCheckBatchA(['--output-root', outputRoot]);
    assert.equal(run.status, 2);
    assert.equal(run.result.failures.some((failure) => (
      failure.code === 'V2_TARGET_READBACK_MISSING' && failure.path === TARGET_READBACK_PATH
    )), true, '指定根缺少 target readback 时必须 fail-closed');
    assert.equal(run.result.failures.some((failure) => (
      failure.code === 'V2_TARGET_DECISIONS_MISSING'
    )), true, '空 fresh outputRoot 缺少 Source-bound target decisions 时必须 fail-closed');
    assert.equal(run.result.failures.some((failure) => (
      failure.message?.includes('old surface negative digest 漂移')
    )), false, '输出根缺少 artifacts 时不能回退到 Source 根的旧 raw digest');
  } finally {
    removeTempRoot(outputRoot);
  }
});

test('checkBatchA --output-root 接受当前 Source 派生的 fresh target index', () => {
  const outputRoot = createTempRoot();
  try {
    const current = extractCurrentInventory();
    const write = runCheckBatchA(['--write', '--output-root', outputRoot]);
    assertInventoryRun(write, current.rows.length);
    writeFreshTargetIndex(outputRoot);

    const run = runCheckBatchA(['--output-root', outputRoot]);
    assert.equal(run.result.failures.some((failure) => (
      failure.code === 'V2_TARGET_DECISIONS_MISSING'
        || failure.code === 'V2_SOURCE_TARGET_INDEX_MISMATCH'
        || failure.code === 'V2_TARGET_DECISION_COVERAGE_DRIFT'
        || failure.code === 'V2_TARGET_DECISION_SCHEMA_INVALID'
    )), false, 'Source-bound fresh target index 应通过独立 Source expectation 校验');
    assert.equal(run.result.failures.some((failure) => (
      failure.code === 'V2_TARGET_READBACK_MISSING' && failure.path === TARGET_READBACK_PATH
    )), true, 'fresh outputRoot 仍须从自身读取 target readback');
  } finally {
    removeTempRoot(outputRoot);
  }
});

test('checkBatchA --output-root 拒绝重算索引的新增源码行缺失与字段篡改', () => {
  for (const transform of [
    (rows) => rows.filter((row) => row.rowId !== 'crypto_stream:type:AeadStream'),
    (rows) => rows.map((row) => row.rowId === 'crypto_stream:type:AeadStream' ? { ...row, threadSafe: !row.threadSafe } : row),
  ]) {
    const outputRoot = createTempRoot();
    try {
      assertInventoryRun(runCheckBatchA(['--write', '--output-root', outputRoot]), extractCurrentInventory().rows.length);
      writeFreshTargetIndex(outputRoot, transform);
      const run = runCheckBatchA(['--output-root', outputRoot]);
      assert.equal(run.status, 2);
      assert.equal(run.result.failures.some((failure) => failure.code === 'V2_SOURCE_TARGET_INDEX_MISMATCH'), true,
        '通用index/shard摘要有效时仍须拒绝不符合当前Source exact-set的target');
      assert.equal(run.result.failures.some((failure) => failure.code === 'V2_TARGET_DECISION_SCHEMA_INVALID'), false,
        '负例必须越过通用索引校验，专门命中Source exact-set');
    } finally {
      removeTempRoot(outputRoot);
    }
  }
});

test('checkBatchA --output-root 拒绝重算 indexDigest 的错误 Source inventory stamp', () => {
  const outputRoot = createTempRoot();
  try {
    const current = extractCurrentInventory();
    const write = runCheckBatchA(['--write', '--output-root', outputRoot]);
    assertInventoryRun(write, current.rows.length);

    const indexPath = resolve(outputRoot, INVENTORY_INDEX_PATH);
    const index = JSON.parse(readFileSync(indexPath, 'utf8'));
    const { indexDigest: _indexDigest, ...indexBody } = index;
    const tampered = { ...indexBody, sourceInventoryDigest: '0'.repeat(64) };
    tampered.indexDigest = sha256OfCanonicalJson(tampered);
    assert.equal(tampered.indexDigest, sha256OfCanonicalJson(Object.fromEntries(
      Object.entries(tampered).filter(([key]) => key !== 'indexDigest'),
    )), '负例须重算 indexDigest，专门验证 Source binding');
    writeFileSync(indexPath, JSON.stringify(tampered, null, 2) + String.fromCharCode(10), 'utf8');

    const run = runCheckBatchA(['--output-root', outputRoot]);
    assert.equal(run.result.failures.some((failure) => (
      failure.code === 'V2_SOURCE_CURRENT_INVENTORY_MISMATCH'
    )), true, 'fresh outputRoot 必须验证 Source inventory stamp，而不只验证通用 indexDigest');
  } finally {
    removeTempRoot(outputRoot);
  }
});
test('checkBatchA --output-root 拒绝缺少 Source expectation 的 historical target index', () => {
  const outputRoot = createTempRoot();
  try {
    const current = extractCurrentInventory();
    const write = runCheckBatchA(['--write', '--output-root', outputRoot]);
    assertInventoryRun(write, current.rows.length);
    copyHistoricalTargetIndex(outputRoot);

    const run = runCheckBatchA(['--output-root', outputRoot]);
    assert.equal(run.result.failures.some((failure) => (
      failure.code === 'V2_SOURCE_TARGET_INDEX_MISMATCH'
    )), true, 'outputRoot 中的 historical target index 不得替代当前 Source expectation');
    assert.equal(run.result.failures.some((failure) => (
      failure.code === 'V2_TARGET_DECISIONS_MISSING'
    )), false, '存在但不匹配的 target index 应报告绑定漂移，而非回退 Source 历史表');
  } finally {
    removeTempRoot(outputRoot);
  }
});
test('checkBatchA 拒绝越界或 Junction 输出根并保留默认根读取行为', (t) => {
  const outputRoot = createTempRoot();
  const linkTarget = resolve(outputRoot, 'link-target');
  const linkRoot = resolve(outputRoot, 'linked-output');
  let junctionCreated = false;
  try {
    const outsideRoot = resolve(repoRoot, '..', 'OpenFSN-OFSL-output-root-outside');
    const outside = runCheckBatchA(['--output-root', outsideRoot]);
    assert.equal(outside.status, 2);
    assert.equal(outside.result.failures.some((failure) => (
      failure.code === 'V2_INVENTORY_MODEL_ERROR' && failure.message.includes('--output-root')
    )), true, '仓库以外的输出根必须被拒绝');
    assert.equal(existsSync(outsideRoot), false, '拒绝越界路径不能创建目录');

    mkdirSync(linkTarget);
    try {
      symlinkSync(linkTarget, linkRoot, 'junction');
      junctionCreated = true;
    } catch (error) {
      if (['EPERM', 'EACCES', 'UNKNOWN'].includes(error?.code)) {
        t.skip(`当前 Windows 环境不允许创建测试 Junction：${error.code}`);
        return;
      }
      throw error;
    }
    assert.equal(lstatSync(linkRoot).isSymbolicLink(), true, '测试路径必须确实是 Junction');
    const junction = runCheckBatchA(['--output-root', linkRoot]);
    assert.equal(junction.status, 2);
    assert.equal(junction.result.failures.some((failure) => (
      failure.code === 'V2_INVENTORY_MODEL_ERROR' && failure.message.includes('Junction')
    )), true, 'Junction 输出根必须在读取前被拒绝');
    assert.equal(existsSync(resolve(linkTarget, INVENTORY_INDEX_PATH)), false, '拒绝 Junction 不能写入链接目标');

    const incompatible = runCheckBatchA(['--output-root', outputRoot, '--materialize-candidate']);
    assert.equal(incompatible.status, 2);
    assert.equal(incompatible.result.failures.some((failure) => (
      failure.code === 'V2_INVENTORY_MODEL_ERROR' && failure.message.includes('--materialize-candidate')
    )), true, '临时 inventory 根不能误路由正式 candidate materializer');

    const defaultRoot = runCheckBatchA([]);
    assert.equal(defaultRoot.result.failures.some((failure) => (
      failure.code === 'V2_INVENTORY_INDEX_MISSING' && failure.path === INVENTORY_INDEX_PATH
    )), false, '未传参数时仍应读取仓库 canonical inventory');
  } finally {
    if (junctionCreated) rmSync(linkRoot, { recursive: true, force: true });
    removeTempRoot(outputRoot);
  }
});

function writeFreshTargetIndex(root, transform = (rows) => rows) {
  const expectation = buildSourceTargetExpectation({ sourceRoot: repoRoot });
  materializeTargetDecisionIndex(transform(expectation.rows), {
    root,
    metadata: {
      schemaVersion: 'ofsl-v2-target-decisions-1',
      ordering: 'rowId-ascending',
      sourceExpectation: {
        schemaVersion: expectation.schemaVersion,
        sourceCommit: expectation.sourceCommit,
        currentInventoryDigest: expectation.currentInventoryDigest,
        expectationDigest: expectation.expectationDigest,
      },
    },
  });
}

function copyHistoricalTargetIndex(root) {
  const indexPath = resolve(repoRoot, TARGET_DECISIONS_PATH);
  const index = JSON.parse(readFileSync(indexPath, 'utf8'));
  const sourceDirectory = resolve(repoRoot, 'tests/migration/v2');
  const files = [{ sourcePath: indexPath, relativePath: TARGET_DECISIONS_PATH }];
  for (const part of index.parts) {
    files.push({
      sourcePath: resolve(sourceDirectory, part.path),
      relativePath: 'tests/migration/v2/' + part.path,
    });
  }
  for (const file of files) {
    const destination = resolve(root, file.relativePath);
    mkdirSync(dirname(destination), { recursive: true });
    copyFileSync(file.sourcePath, destination);
  }
}
function createTempRoot() {
  const tempPath = resolve(repoRoot, 'temp');
  assert.equal(lstatSync(repoRoot).isSymbolicLink(), false, '仓库根不能是 Junction 或符号链接');
  assert.equal(lstatSync(tempPath).isSymbolicLink(), false, 'temp 根不能是 Junction 或符号链接');
  const root = mkdtempSync(resolve(tempPath, 'check-batch-a-output-root-'));
  writeFileSync(resolve(root, 'README.md'), '中文说明：这是 checkBatchA 输出根路由 focused 测试夹具，测试结束后删除。\n', 'utf8');
  return root;
}

function removeTempRoot(root) {
  const relation = relative(resolve(repoRoot, 'temp'), resolve(root));
  assert.ok(relation && relation !== '..' && !relation.startsWith(`..${sep}`) && !isAbsolute(relation));
  rmSync(root, { recursive: true, force: true });
}

function runCheckBatchA(args) {
  const run = spawnSync(process.execPath, [CHECK_BATCH_A_PATH, ...args], {
    cwd: repoRoot,
    encoding: 'utf8',
    shell: false,
    windowsHide: true,
  });
  assert.equal(run.error, undefined, run.error?.message);
  assert.ok(run.stdout, run.stderr || 'checkBatchA 没有返回 JSON');
  return { status: run.status, result: JSON.parse(run.stdout) };
}

function snapshotInventoryFiles(root) {
  const shardRoot = resolve(root, 'tests/migration/v2/current-inventory');
  const paths = [resolve(root, INVENTORY_INDEX_PATH), ...readdirSync(shardRoot)
    .filter((name) => /^part-\d{3}\.jsonl$/.test(name))
    .sort()
    .map((name) => resolve(shardRoot, name))];
  return paths.map((path) => {
    const bytes = readFileSync(path);
    return {
      path: relative(root, path).replaceAll('\\', '/'),
      bytes: bytes.length,
      sha256: createHash('sha256').update(bytes).digest('hex'),
    };
  });
}

function assertInventoryRun(run, expectedRows) {
  assert.ok([0, 2].includes(run.status), `checkBatchA 意外退出：${run.status}`);
  assert.equal(run.result.inventoryRows, expectedRows);
  assert.ok(run.result.shardCount > 0, 'inventory 应包含 shard');
  assert.equal(run.result.failures.some((failure) => (
    ['V2_INVENTORY_INDEX_MISSING', 'V2_INVENTORY_MODEL_ERROR'].includes(failure.code)
  )), false, 'inventory 写入或原 reader 不得报告错误');
}
