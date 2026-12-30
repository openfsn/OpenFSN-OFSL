import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

import { validateCaseAllocationEvidence } from '../../migration/v2/caseAllocationModel.mjs';
import { validateTargetIndexDocument } from '../../migration/v2/inventoryModel.mjs';

const root = new URL('../../../', import.meta.url);
const wave2CaseId = 'v2-ofstd-wave2-semantic';

export function loadWave2Allocation({ root: outputRoot = fileURLToPath(root) } = {}) {
  const caseRows = loadCaseAllocationRows(outputRoot);
  const allocation = caseRows.find((row) => row.caseId === wave2CaseId);
  assert.ok(allocation, `canonical case allocation 缺少 ${wave2CaseId}`);
  assert.equal(allocation.developmentOwnerStage, 'ofstd-wave2');
  assert.equal(allocation.targetRowIds.length, 140, 'Wave2 semantic target rows 必须 exact140');

  const decisions = loadTargetDecisions(outputRoot);
  const byId = new Map(decisions.map((row) => [row.rowId, row]));
  const rows = allocation.targetRowIds.map((rowId) => {
    const row = byId.get(rowId);
    assert.ok(row, `${wave2CaseId} 引用了不存在的 target row：${rowId}`);
    assert.equal(row.caseIds.includes(wave2CaseId), true, `${rowId} 未绑定 Wave2 semantic case`);
    assert.equal(row.action, 'move', `${rowId} Wave2 只接受 current move row`);
    return row;
  });
  assert.equal(new Set(rows.map((row) => row.rowId)).size, 140, 'Wave2 target rows 必须互异');
  return { allocation, rows };
}

export function groupWave2RowsByUnit(rows) {
  const groups = new Map();
  for (const row of rows) {
    const group = groups.get(row.contractUnit) ?? [];
    group.push(row);
    groups.set(row.contractUnit, group);
  }
  return new Map([...groups].sort(([left], [right]) => compareCodeUnits(left, right)));
}

export function assertWave2DriverCoverage(groups, handlers) {
  assert.deepEqual(
    [...handlers.keys()].sort(compareCodeUnits),
    [...groups.keys()].sort(compareCodeUnits),
    'Wave2 handler units 必须由 canonical exact140 分组决定',
  );
  for (const [unit, rows] of groups) {
    const handler = handlers.get(unit);
    assert.ok(handler, `${unit} 缺少 Wave2 handler`);
    const driverSources = handler.driverPaths.map((path) => readFileSync(new URL(path, root), 'utf8')).join('\n');
    const methodRows = rows.filter((row) => row.kind === 'method');
    for (const row of methodRows) {
      assert.equal(typeof row.cSymbol, 'string', `${row.rowId} 缺少 canonical cSymbol`);
      assert.equal(driverSources.includes(row.cSymbol), true,
        `${row.rowId} 的真实 C API ${row.cSymbol} 未进入 Wave2 driver`);
    }
  }
}

function loadCaseAllocationRows(outputRoot) {
  const index = JSON.parse(readFileSync(resolve(outputRoot, 'reports/migrations/v2/case-allocation.json'), 'utf8'));
  const rows = index.parts.flatMap((part) => {
    const path = resolve(outputRoot, part.path);
    assert.equal(relative(outputRoot, path).replaceAll('\\', '/'), part.path, `case allocation shard 越界：${part.path}`);
    return readFileSync(path, 'utf8').split(/\r?\n/u).filter(Boolean).map((line) => JSON.parse(line));
  });
  validateCaseAllocationEvidence({ index, rows });
  return rows;
}

function loadTargetDecisions(outputRoot) {
  const indexPath = resolve(outputRoot, 'tests/migration/v2/target-decisions.json');
  const index = JSON.parse(readFileSync(indexPath, 'utf8'));
  const records = index.parts.map((part) => {
    const path = resolve(dirname(indexPath), part.path);
    assert.equal(relative(dirname(indexPath), path).replaceAll('\\', '/'), part.path, `target shard 越界：${part.path}`);
    return { path: part.path, text: readFileSync(path, 'utf8') };
  });
  return validateTargetIndexDocument(index, records);
}

function compareCodeUnits(left, right) {
  return left < right ? -1 : (left > right ? 1 : 0);
}
