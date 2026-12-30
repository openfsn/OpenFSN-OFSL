import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

import { assertAggregateDriverCoverage, loadAggregateAllocation } from './assert-aggregate-allocation.mjs';
import { extractCurrentInventory } from '../../migration/v2/inventoryModel.mjs';

const sourceRoot = resolve(fileURLToPath(new URL('../../../', import.meta.url)));
const driverPath = resolve(sourceRoot, 'tests/ofstd/v2/native/ofstd_aggregate_test.cpp');

test('Aggregate driver 按 live C 投影验收并拒绝仅含旧符号的调用', () => {
  const { rows } = loadAggregateAllocation({ root: sourceRoot });
  const driverSource = readFileSync(driverPath, 'utf8');
  const liveRows = extractCurrentInventory({ root: sourceRoot }).rows;
  const liveById = new Map(liveRows.map((row) => [row.rowId, row]));

  assert.doesNotThrow(() => assertAggregateDriverCoverage(rows, driverSource, { sourceRoot }));

  const stableId = 'foundation:global:ofsn_abi_get_capability_version';
  const priorProjection = rows.find((row) => row.rowId === stableId);
  const liveProjection = liveById.get(stableId);
  assert.ok(priorProjection?.cSymbol && liveProjection?.cSymbol);
  assert.notEqual(priorProjection.cSymbol, liveProjection.cSymbol,
    '测试需保留被冻结旧投影与当前 live 投影的真实差异');
  const oldSymbolOnlyDriver = driverSource.replace(
    `${liveProjection.cSymbol}(`,
    `${priorProjection.cSymbol}(`,
  );
  assert.notEqual(oldSymbolOnlyDriver, driverSource, '负例必须替换真实 driver 调用');
  assert.throws(
    () => assertAggregateDriverCoverage(rows, oldSymbolOnlyDriver, { sourceRoot }),
    (error) => error.message.includes(`真实 C API ${liveProjection.cSymbol} 未进入 Aggregate driver`),
    '只包含冻结旧 C 名的 driver 必须失败',
  );
});
