import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

import { validateCaseAllocationEvidence } from '../../migration/v2/caseAllocationModel.mjs';
import { extractCurrentInventory, validateTargetIndexDocument } from '../../migration/v2/inventoryModel.mjs';

const root = new URL('../../../', import.meta.url);
const aggregateCaseId = 'v2-ofstd-aggregate-semantic';

export function loadAggregateAllocation({ root: outputRoot = fileURLToPath(root) } = {}) {
  const caseRows = loadCaseAllocationRows(outputRoot);
  const allocation = caseRows.find((row) => row.caseId === aggregateCaseId);
  assert.ok(allocation, `canonical case allocation 缺少 ${aggregateCaseId}`);
  assert.equal(allocation.developmentOwnerStage, 'ofstd-aggregate');
  assert.equal(allocation.targetRowIds.length, 42, 'Aggregate semantic target rows 必须 exact42');

  const decisions = loadTargetDecisions(outputRoot);
  const byId = new Map(decisions.map((row) => [row.rowId, row]));
  const rows = allocation.targetRowIds.map((rowId) => {
    const row = byId.get(rowId);
    assert.ok(row, `${aggregateCaseId} 引用了不存在的 target row：${rowId}`);
    assert.equal(row.caseIds.includes(aggregateCaseId), true,
      `${rowId} 未绑定 Aggregate semantic case`);
    return row;
  });
  assert.equal(new Set(rows.map((row) => row.rowId)).size, 42,
    'Aggregate target rows 必须互异');
  assert.deepEqual(actionCounts(rows), { delete: 24, move: 7, retain: 11 },
    'Aggregate exact42 必须保持冻结的11 retain/24 delete/7 move');

  const addRows = decisions.filter((row) => row.action === 'add');
  assert.equal(new Set(addRows.map((row) => row.rowId)).size, addRows.length,
    'target decisions 的 add rowId 不得重复');
  assert.equal(addRows.some((row) => allocation.targetRowIds.includes(row.rowId)), false,
    'Aggregate semantic case 不得混入 add row');
  assert.equal(addRows.some((row) => row.caseIds.includes(aggregateCaseId)), false,
    'add row 不得绑定 Aggregate semantic case');
  return { allocation, rows, addRows };
}

export function groupAggregateRows(rows) {
  const groups = new Map();
  for (const row of rows) {
    const group = groups.get(row.contractUnit) ?? [];
    group.push(row);
    groups.set(row.contractUnit, group);
  }
  return new Map([...groups].sort(([left], [right]) => compareCodeUnits(left, right)));
}

export function aggregateAllocationSummary(rows) {
  const groups = groupAggregateRows(rows);
  const kindCounts = {
    container: rows.filter((row) => row.kind === 'container').length,
    global: rows.filter((row) => row.kind === 'global').length,
    method: rows.filter((row) => row.kind === 'method').length,
    type: rows.filter((row) => row.kind === 'type').length,
  };
  assert.deepEqual(kindCounts, { container: 11, global: 7, method: 24, type: 0 },
    'Aggregate exact42 的kind分组必须保持冻结');
  return {
    rowCount: rows.length,
    actionCounts: actionCounts(rows),
    kindCounts,
    unitCounts: Object.fromEntries([...groups].map(([unit, group]) => [unit, {
      total: group.length,
      container: group.filter((row) => row.kind === 'container').length,
      global: group.filter((row) => row.kind === 'global').length,
      method: group.filter((row) => row.kind === 'method').length,
      type: group.filter((row) => row.kind === 'type').length,
    }])),
  };
}

export function assertAggregateDriverCoverage(rows, driverSource, { sourceRoot = fileURLToPath(root) } = {}) {
  const deletedMethods = rows.filter((row) => row.kind === 'method');
  assert.equal(deletedMethods.length, 24, 'Aggregate 必须覆盖24个 Collections delete method');
  for (const row of deletedMethods) {
    assert.equal(row.action, 'delete', `${row.rowId} 必须保持 delete`);
    assert.equal(row.cSymbol, null, `${row.rowId} 已删除方法不得保留 canonical cSymbol`);
  }

  const movedGlobals = rows.filter((row) => row.action === 'move' && row.kind === 'global');
  assert.equal(movedGlobals.length, 7, 'Aggregate driver 必须覆盖7个 Foundation move global');
  const liveByRowId = new Map(extractCurrentInventory({ root: sourceRoot }).rows.map((row) => [row.rowId, row]));
  for (const row of movedGlobals) {
    const live = liveByRowId.get(row.rowId);
    assert.ok(live, `${row.rowId} 在唯一 live Source 中缺失`);
    assert.equal(live.kind, 'global', `${row.rowId} live Source 类型必须是 global`);
    const symbol = live.exposure === 'native_runtime_abi' ? live.sourceSignature?.n : live.cSymbol;
    assert.equal(typeof symbol, 'string', `${row.rowId} live Source 缺少当前 C 名称`);
    assert.equal(driverSource.includes(symbol), true,
      `${row.rowId} 的真实 C API ${symbol} 未进入 Aggregate driver`);
  }
}

function actionCounts(rows) {
  return Object.fromEntries([...new Set(rows.map((row) => row.action))].sort(compareCodeUnits)
    .map((action) => [action, rows.filter((row) => row.action === action).length]));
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
