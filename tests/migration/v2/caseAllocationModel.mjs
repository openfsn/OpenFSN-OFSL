// case-allocation 是回执的唯一执行图，避免候选与测试各自维护 case 归属。
import assert from 'node:assert/strict';

import { sha256OfCanonicalJson } from '../../../scripts/release/lib/release-utils.mjs';
import { compareCodeUnits } from './inventoryModel.mjs';

export const CASE_ALLOCATION_GRAPH = Object.freeze({
  'v2-add-target-coverage': Object.freeze({ developmentOwnerStage: 'contract', receiptScope: 'contract', finalPolicy: 'readback' }),
  'v2-dsl-metadata-presence': Object.freeze({ developmentOwnerStage: 'contract', receiptScope: 'contract', finalPolicy: 'readback' }),
  'v2-inventory-coverage': Object.freeze({ developmentOwnerStage: 'contract', receiptScope: 'contract', finalPolicy: 'readback' }),
  'v2-modules-aggregate-semantic': Object.freeze({ developmentOwnerStage: 'modules-aggregate', receiptScope: 'modules', finalPolicy: 'rerun' }),
  'v2-modules-crypto-semantic': Object.freeze({ developmentOwnerStage: 'modules-crypto', receiptScope: 'modules', finalPolicy: 'rerun' }),
  'v2-modules-filesystem-semantic': Object.freeze({ developmentOwnerStage: 'modules-filesystem', receiptScope: 'modules', finalPolicy: 'rerun' }),
  'v2-modules-logger-semantic': Object.freeze({ developmentOwnerStage: 'modules-logger', receiptScope: 'modules', finalPolicy: 'rerun' }),
  'v2-old-surface-absence': Object.freeze({ developmentOwnerStage: 'contract', receiptScope: 'contract', finalPolicy: 'readback' }),
  'v2-ofstd-aggregate-semantic': Object.freeze({ developmentOwnerStage: 'ofstd-aggregate', receiptScope: 'ofstd', finalPolicy: 'rerun' }),
  'v2-ofstd-wave1-semantic': Object.freeze({ developmentOwnerStage: 'ofstd-wave1', receiptScope: 'ofstd', finalPolicy: 'rerun' }),
  'v2-ofstd-wave2-semantic': Object.freeze({ developmentOwnerStage: 'ofstd-wave2', receiptScope: 'ofstd', finalPolicy: 'rerun' }),
  'v2-permission-variant': Object.freeze({ developmentOwnerStage: 'contract', receiptScope: 'contract', finalPolicy: 'readback' }),
  'v2-random-get-kat': Object.freeze({ developmentOwnerStage: 'ofstd-wave1', receiptScope: 'ofstd', finalPolicy: 'rerun' }),
  'v2-resource-dependency': Object.freeze({ developmentOwnerStage: 'contract', receiptScope: 'contract', finalPolicy: 'readback' }),
  'v2-signature-determinism': Object.freeze({ developmentOwnerStage: 'contract', receiptScope: 'contract', finalPolicy: 'readback' }),
});

const OFSTD_SEMANTIC_CASE_BY_STAGE = Object.freeze({
  'ofstd-aggregate': 'v2-ofstd-aggregate-semantic',
  'ofstd-wave1': 'v2-ofstd-wave1-semantic',
  'ofstd-wave2': 'v2-ofstd-wave2-semantic',
});
const OFSTD_PURE_VALUE_UNITS = new Set(['binary', 'math', 'numeric', 'time']);
const OFSTD_RESOURCE_UNITS = new Set(['atomic', 'deterministic_random', 'execution', 'synchronization']);

export const CASE_ROW_COUNT = Object.keys(CASE_ALLOCATION_GRAPH).length;
export const CASE_ALLOCATION_GRAPH_DIGEST = sha256OfCanonicalJson(CASE_ALLOCATION_GRAPH);

export function caseAllocationFor(caseId) {
  const allocation = CASE_ALLOCATION_GRAPH[caseId];
  assert.ok(allocation, `case allocation 缺少 stage graph：${caseId}`);
  return allocation;
}

export function caseIdsForDevelopmentStage(stage) {
  return Object.entries(CASE_ALLOCATION_GRAPH)
    .filter(([, allocation]) => allocation.developmentOwnerStage === stage)
    .map(([id]) => id).sort(compareCodeUnits);
}

export function caseIdsForFinalRerunScope(scope) {
  return Object.entries(CASE_ALLOCATION_GRAPH).filter(([, allocation]) => allocation.receiptScope === scope
    && allocation.finalPolicy === 'rerun').map(([id]) => id).sort(compareCodeUnits);
}

export function ofstdSemanticCaseForTarget(row) {
  assert.equal(row?.profile, 'ofstd', `${row?.rowId ?? '<unknown>'}: 仅 OFSTD target 可分配 semantic case`);
  assert.notEqual(row.action, 'add', `${row.rowId}: add row 不得进入 OFSTD semantic case`);
  if (row.kind === 'container' || row.action === 'delete' || row.contractUnit === 'foundation') {
    return OFSTD_SEMANTIC_CASE_BY_STAGE['ofstd-aggregate'];
  }
  if (OFSTD_PURE_VALUE_UNITS.has(row.contractUnit)) return OFSTD_SEMANTIC_CASE_BY_STAGE['ofstd-wave1'];
  if (OFSTD_RESOURCE_UNITS.has(row.contractUnit)) return OFSTD_SEMANTIC_CASE_BY_STAGE['ofstd-wave2'];
  if (row.contractUnit === 'text_codec') return OFSTD_SEMANTIC_CASE_BY_STAGE['ofstd-wave1'];
  if (row.contractUnit === 'memory_buffer') {
    if ((row.kind === 'type' && row.declarationId === 'Buffer')
      || (row.kind === 'method' && row.declarationId.startsWith('MemoryBuffer.buffer'))) {
      return OFSTD_SEMANTIC_CASE_BY_STAGE['ofstd-wave2'];
    }
    return OFSTD_SEMANTIC_CASE_BY_STAGE['ofstd-wave1'];
  }
  if (row.contractUnit === 'collections') {
    if ((row.kind === 'type' && ['Deque', 'DequeEnd'].includes(row.declarationId))
      || (row.kind === 'method' && row.declarationId.startsWith('Collections.deque'))) {
      return OFSTD_SEMANTIC_CASE_BY_STAGE['ofstd-wave2'];
    }
    if ((row.kind === 'type' && ['List', 'SortOrder', 'Value', 'ValueKind'].includes(row.declarationId))
      || (row.kind === 'method' && row.action !== 'delete'
        && (row.declarationId.startsWith('Collections.list') || row.declarationId.startsWith('Collections.value')))) {
      return OFSTD_SEMANTIC_CASE_BY_STAGE['ofstd-wave1'];
    }
  }
  assert.fail(`${row.rowId}: OFSTD semantic stage 缺少机械分类`);
}

export function validateCaseAllocationEvidence({ index, rows }) {
  assert.equal(index?.schemaVersion, 'ofsl-v2-case-allocation-1', 'case allocation schemaVersion 漂移');
  const { indexDigest, ...withoutIndexDigest } = index ?? {};
  assert.equal(indexDigest, sha256OfCanonicalJson(withoutIndexDigest), 'case allocation indexDigest 漂移');
  assert.ok(Array.isArray(index?.parts) && index.parts.length > 0, 'case allocation 缺少 canonical parts');
  const partPaths = index.parts.map((part) => part?.path);
  assert.deepEqual(partPaths, partPaths.map((path) => path).sort(compareCodeUnits), 'case allocation shard path 未排序');
  assert.equal(new Set(partPaths).size, partPaths.length, 'case allocation shard path 重复');
  for (const path of partPaths) assert.match(path ?? '', /^reports\/migrations\/v2\/case-allocation\/part-\d{3}\.jsonl$/, 'case allocation shard path 非 canonical');
  assert.equal(index?.rowCount, CASE_ROW_COUNT, 'case allocation caseRowCount 漂移');
  assert.equal(index?.caseRowCount, CASE_ROW_COUNT, 'case allocation index caseRowCount 漂移');
  assert.equal(index?.caseAllocationGraphDigest, CASE_ALLOCATION_GRAPH_DIGEST, 'case allocation graph digest 漂移');
  assert.equal(rows?.length, CASE_ROW_COUNT, 'case allocation rows 数量漂移');
  assert.equal(index?.aggregateDigest, sha256OfCanonicalJson(rows), 'case allocation aggregateDigest 漂移');
  assert.equal(index?.caseAllocationDigest, index.aggregateDigest, 'case allocation digest 必须复用 aggregateDigest');
  const orderedIds = Object.keys(CASE_ALLOCATION_GRAPH).sort(compareCodeUnits);
  assert.deepEqual(rows.map((row) => row.caseId), orderedIds, 'case allocation caseId 集合或排序漂移');
  for (const row of rows) {
    const expected = caseAllocationFor(row.caseId);
    assert.deepEqual({
      developmentOwnerStage: row.developmentOwnerStage,
      finalPolicy: row.finalPolicy,
      receiptScope: row.receiptScope,
    }, expected, `case allocation 归属漂移：${row.caseId}`);
    assert.ok(Array.isArray(row.targetRowIds) && row.targetRowIds.length > 0, `case allocation 缺少 target 行：${row.caseId}`);
    assert.deepEqual(row.targetRowIds, [...row.targetRowIds].sort(compareCodeUnits), `case allocation target 行未排序：${row.caseId}`);
  }
}
