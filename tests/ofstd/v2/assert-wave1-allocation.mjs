import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { validateCaseAllocationEvidence } from '../../migration/v2/caseAllocationModel.mjs';
import { validateTargetIndexDocument } from '../../migration/v2/inventoryModel.mjs';
import { validateMaterializationRoots } from '../../../scripts/fs/materialization-roots.mjs';

const repoRoot = resolve(fileURLToPath(new URL('../../../', import.meta.url)));

export function outputRootFromArgs(args) {
  let root = repoRoot;
  let seen = false;
  for (let index = 0; index < args.length; index += 1) {
    if (args[index] === '--output-root') {
      assert.equal(seen, false, '重复指定 --output-root');
      assert.ok(args[index + 1] && !args[index + 1].startsWith('--'), '--output-root 必须带路径');
      root = args[++index];
      seen = true;
    } else if (args[index].startsWith('--output-root=')) {
      assert.equal(seen, false, '重复指定 --output-root');
      root = args[index].slice('--output-root='.length);
      assert.ok(root, '--output-root 必须带路径');
      seen = true;
    }
  }
  const outputRoot = resolve(repoRoot, root);
  validateMaterializationRoots(outputRoot, repoRoot);
  return outputRoot;
}

export function assertWave1Allocation(moduleName, expectedTargetIds, { root = repoRoot } = {}) {
  const rows = loadCaseAllocationRows(root);
  const row = rows.find((candidate) => candidate.caseId === 'v2-ofstd-wave1-semantic');
  assert.ok(row, 'canonical case allocation 缺少 v2-ofstd-wave1-semantic');
  assert.equal(row.developmentOwnerStage, 'ofstd-wave1');
  const actual = row.targetRowIds
    .filter((targetRowId) => targetRowId.startsWith(`${moduleName}:`))
    .sort(compareCodeUnits);
  assert.deepEqual(actual, [...expectedTargetIds].sort(compareCodeUnits), `${moduleName} Wave1 target rows 漂移`);
}

export function assertTargetDecisionCaseSelection({ caseId, rowId, action, root = repoRoot }) {
  const indexPath = resolve(root, 'tests/migration/v2/target-decisions.json');
  const index = JSON.parse(readFileSync(indexPath, 'utf8'));
  const shardRecords = index.parts.map((part) => {
    const text = readFileSync(resolve(dirname(indexPath), part.path), 'utf8');
    return { path: part.path, text };
  });
  const decisions = validateTargetIndexDocument(index, shardRecords);
  const selected = decisions.filter((row) => row.caseIds.includes(caseId));
  assert.equal(selected.length, 1, `${caseId} 必须从 canonical target decisions 机械选中 exact1`);
  assert.equal(selected[0].rowId, rowId);
  assert.equal(selected[0].action, action);

  const caseRows = loadCaseAllocationRows(root);
  const kat = caseRows.find((row) => row.caseId === caseId);
  assert.ok(kat, `canonical case allocation 缺少 ${caseId}`);
  assert.deepEqual(kat.targetRowIds, [rowId]);
  const semantic = caseRows.find((row) => row.caseId === 'v2-ofstd-wave1-semantic');
  assert.ok(semantic, 'canonical case allocation 缺少 v2-ofstd-wave1-semantic');
  assert.equal(semantic.targetRowIds.includes(rowId), false, 'add row 不得混入 Wave1 semantic case');
}

function loadCaseAllocationRows(root) {
  const index = JSON.parse(readFileSync(resolve(root, 'reports/migrations/v2/case-allocation.json'), 'utf8'));
  const rows = [];
  for (const part of index.parts ?? []) {
    const text = readFileSync(resolve(root, part.path), 'utf8');
    for (const line of text.split(/\r?\n/u)) {
      if (line.trim()) rows.push(JSON.parse(line));
    }
  }
  validateCaseAllocationEvidence({ index, rows });
  return rows;
}

function compareCodeUnits(left, right) {
  return left < right ? -1 : (left > right ? 1 : 0);
}
