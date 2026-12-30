import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, isAbsolute, relative, resolve } from 'node:path';
import { test } from 'node:test';

import { materializeContractReceipt, materializeMigrationCandidate } from './candidateMaterializer.mjs';
import { prepareFreshGeneratorInputs, writeFreshCurrentInventory } from './candidateMaterializationTestFixture.mjs';
import { readCanonicalContractTestEvidence } from './contractReceiptEvidence.mjs';
import { CONTRACT_RECEIPT_PATH } from './contractReceiptModel.mjs';
import {
  materializeTargetDecisionIndex,
  repoRoot,
  TARGET_DECISIONS_PATH,
} from './inventoryModel.mjs';
import { buildSourceTargetExpectation } from './sourceTargetExpectation.mjs';

const CURRENT_INVENTORY_PATH = 'tests/migration/v2/current-inventory.json';

test('contract receipt 在独立输出根读取唯一 sourceRoot 并只写入输出根', () => {
  const protectedPaths = [
    CONTRACT_RECEIPT_PATH,
    'reports/migrations/v2/candidate-manifest.json',
    'reports/migrations/v2/generator-artifacts.json',
    'reports/migrations/v2/generator-observation.json',
    CURRENT_INVENTORY_PATH,
    TARGET_DECISIONS_PATH,
  ];
  const protectedBefore = snapshot(repoRoot, protectedPaths);

  withReceiptFixture(({ root, sourcePaths, evidence }) => {
    assert.ok(sourcePaths.length > 0);
    assert.equal(sourcePaths.every((path) => !existsSync(resolve(root, path))), true,
      '隔离输出根不得包含 source 副本');
    const pending = materializeMigrationCandidate({ root, sourceRoot: repoRoot });
    assert.equal(pending.candidate.status, 'contract-candidate-pending-core');

    const result = materializeContractReceipt({ root, sourceRoot: repoRoot });
    assert.equal(result.candidate.status, 'contract-green');
    assert.equal(result.receipt.status, 'contract-green');
    assert.deepEqual(result.receipt.testEvidence, evidence, 'receipt 必须绑定 sourceRoot 当前受管测试证据');
    assert.equal(existsSync(resolve(root, CONTRACT_RECEIPT_PATH)), true);
  });

  assert.deepEqual(snapshot(repoRoot, protectedPaths), protectedBefore,
    '独立 sourceRoot 验证不得改写 canonical receipt、candidate 或输入证据');
});

test('sourceRoot 不能指向仓库内未授权的输入目录', () => {
  assert.throws(() => materializeContractReceipt({
    root: repoRoot,
    sourceRoot: resolve(repoRoot, 'tests'),
  }), /sourceRoot/);
});

function withReceiptFixture(run) {
  const temporaryParent = process.env.OFSL_MIGRATION_TEST_DIRECTORY
    ? resolve(process.env.OFSL_MIGRATION_TEST_DIRECTORY)
    : resolve(repoRoot, 'temp', 'tests');
  assertWithinTemp(temporaryParent);
  const projectTemp = resolve(repoRoot, 'temp');
  for (let current = temporaryParent; current !== projectTemp; current = dirname(current)) {
    if (existsSync(current)) assert.equal(lstatSync(current).isSymbolicLink(), false, `临时目录禁止链接：${current}`);
  }
  assert.equal(lstatSync(projectTemp).isSymbolicLink(), false);
  mkdirSync(temporaryParent, { recursive: true });
  const root = mkdtempSync(resolve(temporaryParent, 'contract-receipt-source-root-'));
  try {
    assert.equal(lstatSync(root).isSymbolicLink(), false);
    assertWithinTemp(root);
    writeFileSync(resolve(root, 'README.md'),
      '中文说明：本目录是 contract receipt sourceRoot 隔离测试夹具，只复制受管输入证据，不复制 Source；测试结束后自动删除。\n',
      'utf8');

    const targetIndex = JSON.parse(readFileSync(resolve(repoRoot, TARGET_DECISIONS_PATH), 'utf8'));
    const sourceExpectation = buildSourceTargetExpectation({ sourceRoot: repoRoot });
    const targetRows = sourceExpectation.rows;
    prepareFreshGeneratorInputs(root, sourceExpectation);
    const sourcePaths = [...new Set(targetRows.map((row) => row.sourcePath))];
    const evidence = readCanonicalContractTestEvidence({ root: repoRoot });
    for (const path of sourcePaths) assert.equal(existsSync(resolve(root, path)), false, `夹具不得复制 Source：${path}`);
    const managedEvidencePaths = new Set([
      ...evidence.records.flatMap((record) => record.tests.map((item) => item.path)),
      evidence.planAcceptance.path,
      evidence.ciAcceptance.path,
      evidence.ciProof.path,
    ]);
    assert.equal([...managedEvidencePaths].every((path) => !existsSync(resolve(root, path))), true,
      '受管 Plan、CI proof 和测试源只能从 sourceRoot 读取');

    const { aggregateDigest: _aggregateDigest, indexDigest: _indexDigest, parts: _parts, rowCount: _rowCount, ...targetMetadata } = targetIndex;
    targetMetadata.sourceExpectation = {
      schemaVersion: sourceExpectation.schemaVersion,
      sourceCommit: sourceExpectation.sourceCommit,
      currentInventoryDigest: sourceExpectation.currentInventoryDigest,
      expectationDigest: sourceExpectation.expectationDigest,
    };
    materializeTargetDecisionIndex(targetRows, { root, metadata: targetMetadata });
    writeFreshCurrentInventory(root, sourceExpectation);
    materializeMigrationCandidate({ root, sourceRoot: repoRoot });
    run({ root, sourcePaths, evidence });
  } finally {
    assertWithinTemp(root);
    assert.equal(lstatSync(root).isSymbolicLink(), false);
    rmSync(root, { recursive: true, force: true });
  }
}

function snapshot(root, paths) {
  return Object.fromEntries(paths.map((path) => [
    path,
    createHash('sha256').update(readFileSync(resolve(root, path))).digest('hex'),
  ]));
}

function assertWithinTemp(path) {
  const relation = relative(resolve(repoRoot, 'temp'), resolve(path));
  assert.ok(relation && relation !== '..' && !relation.startsWith(`..${process.platform === 'win32' ? '\\' : '/'}`)
    && !isAbsolute(relation), `夹具清理路径必须位于仓库 temp/**：${path}`);
}
