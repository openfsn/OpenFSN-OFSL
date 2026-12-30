// @aiep: Plan0036 只消费 Plan0037 的唯一 case allocation graph，不维护第二份执行注册表。
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';

import { CASE_ALLOCATION_GRAPH } from './caseAllocationModel.mjs';
import { compareCodeUnits, repoRoot, validateTargetIndexDocument } from './inventoryModel.mjs';

const SEMANTIC_CASE_BY_STAGE = Object.freeze({
  'ofstd-aggregate': 'v2-ofstd-aggregate-semantic',
  'ofstd-wave1': 'v2-ofstd-wave1-semantic',
  'ofstd-wave2': 'v2-ofstd-wave2-semantic',
});
const SEMANTIC_CASE_IDS = Object.freeze(Object.values(SEMANTIC_CASE_BY_STAGE).sort(compareCodeUnits));
const MODULE_CASE_IDS = Object.freeze([
  'v2-modules-aggregate-semantic',
  'v2-modules-crypto-semantic',
  'v2-modules-filesystem-semantic',
  'v2-modules-logger-semantic',
]);
const EXISTING_CASE_IDS = Object.freeze([
  'v2-add-target-coverage',
  'v2-dsl-metadata-presence',
  'v2-inventory-coverage',
  'v2-old-surface-absence',
  'v2-permission-variant',
  'v2-random-get-kat',
  'v2-resource-dependency',
  'v2-signature-determinism',
]);
const CONTRACT_READBACK_CASE_IDS = Object.freeze(EXISTING_CASE_IDS.filter((caseId) => caseId !== 'v2-random-get-kat'));
const PURE_VALUE_UNITS = new Set(['binary', 'math', 'numeric', 'time']);
const RESOURCE_UNITS = new Set(['atomic', 'deterministic_random', 'execution', 'synchronization']);

test('Plan0037 case graph 在既有8 case上保留3个OFSTD并新增4个modules semantic case', () => {
  const caseIds = Object.keys(CASE_ALLOCATION_GRAPH).sort(compareCodeUnits);
  assert.deepEqual(caseIds, [...EXISTING_CASE_IDS, ...SEMANTIC_CASE_IDS, ...MODULE_CASE_IDS].sort(compareCodeUnits));

  for (const caseId of CONTRACT_READBACK_CASE_IDS) {
    assert.deepEqual(CASE_ALLOCATION_GRAPH[caseId], {
      developmentOwnerStage: 'contract',
      receiptScope: 'contract',
      finalPolicy: 'readback',
    }, `${caseId}: metadata case 归属不得漂移`);
  }
  assert.deepEqual(CASE_ALLOCATION_GRAPH['v2-random-get-kat'], {
    developmentOwnerStage: 'ofstd-wave1',
    receiptScope: 'ofstd',
    finalPolicy: 'rerun',
  });
  for (const [stage, caseId] of Object.entries(SEMANTIC_CASE_BY_STAGE)) {
    assert.deepEqual(CASE_ALLOCATION_GRAPH[caseId], {
      developmentOwnerStage: stage,
      receiptScope: 'ofstd',
      finalPolicy: 'rerun',
    }, `${caseId}: semantic case 归属错误`);
  }
});

test('251 个 current OFSTD target rows 按唯一机械规则互斥完备分为 69/140/42', () => {
  const rows = readTargetRows();
  const currentRows = rows.filter((row) => row.profile === 'ofstd' && row.action !== 'add');
  assert.equal(currentRows.length, 251);

  const expectedRowsByCase = new Map(SEMANTIC_CASE_IDS.map((caseId) => [caseId, []]));
  for (const row of currentRows) {
    const expectedCaseId = expectedSemanticCase(row);
    expectedRowsByCase.get(expectedCaseId).push(row.rowId);
    const assignedSemanticCases = (row.caseIds ?? []).filter((caseId) => SEMANTIC_CASE_IDS.includes(caseId));
    assert.deepEqual(assignedSemanticCases, [expectedCaseId], `${row.rowId}: 必须且只能包含所属 stage semantic case`);
  }

  assert.deepEqual(Object.fromEntries([...expectedRowsByCase].map(([caseId, rowIds]) => [caseId, rowIds.length])), {
    'v2-ofstd-aggregate-semantic': 42,
    'v2-ofstd-wave1-semantic': 69,
    'v2-ofstd-wave2-semantic': 140,
  });
  const allocatedRowIds = [...expectedRowsByCase.values()].flat();
  assert.equal(new Set(allocatedRowIds).size, 251, 'semantic stage 行必须互斥');
  assert.deepEqual([...allocatedRowIds].sort(compareCodeUnits), currentRows.map((row) => row.rowId).sort(compareCodeUnits),
    'semantic stage 行必须完备覆盖 current OFSTD');
});

test('4 个 OFSTD add rows 不进入 semantic stage，randomGet 只保留既有 KAT', () => {
  const addRows = readTargetRows().filter((row) => row.profile === 'ofstd' && row.action === 'add');
  assert.equal(addRows.length, 4);
  for (const row of addRows) {
    assert.deepEqual((row.caseIds ?? []).filter((caseId) => SEMANTIC_CASE_IDS.includes(caseId)), [],
      `${row.rowId}: add row 不得进入三个 semantic case`);
  }
  const randomGet = addRows.find((row) => row.rowId === 'deterministic_random:method:Random.get');
  assert.deepEqual(randomGet?.caseIds, ['v2-add-target-coverage', 'v2-random-get-kat']);
  for (const row of addRows.filter((candidate) => candidate !== randomGet)) {
    assert.deepEqual(row.caseIds, ['v2-add-target-coverage'], `${row.rowId}: 非 randomGet add row 只属于既有 add coverage`);
  }
});

test('candidate case allocation恰有15行且OFSTD semantic target counts与机械分类一致', () => {
  const targetRows = readTargetRows();
  const currentRows = targetRows.filter((row) => row.profile === 'ofstd' && row.action !== 'add');
  const expectedRowsByCase = new Map(SEMANTIC_CASE_IDS.map((caseId) => [caseId, []]));
  for (const row of currentRows) expectedRowsByCase.get(expectedSemanticCase(row)).push(row.rowId);
  for (const rowIds of expectedRowsByCase.values()) rowIds.sort(compareCodeUnits);

  const index = readJson('reports/migrations/v2/case-allocation.json');
  const caseRows = readJsonlParts(index);
  const candidate = readJson('reports/migrations/v2/candidate-manifest.json');
  assert.equal(index.caseRowCount, 15);
  assert.equal(index.rowCount, 15);
  assert.equal(caseRows.length, 15);
  assert.equal(candidate.caseAllocation?.caseRowCount, 15);
  assert.deepEqual(caseRows.map((row) => row.caseId), Object.keys(CASE_ALLOCATION_GRAPH).sort(compareCodeUnits));

  for (const [caseId, expectedTargetRowIds] of expectedRowsByCase) {
    const caseRow = caseRows.find((row) => row.caseId === caseId);
    assert.ok(caseRow, `candidate 缺少 ${caseId}`);
    assert.deepEqual(caseRow.targetRowIds, expectedTargetRowIds, `${caseId}: candidate target rows 与机械分类漂移`);
    assert.equal(caseRow.developmentOwnerStage, CASE_ALLOCATION_GRAPH[caseId].developmentOwnerStage);
    assert.equal(caseRow.receiptScope, 'ofstd');
    assert.equal(caseRow.finalPolicy, 'rerun');
  }
});

function expectedSemanticCase(row) {
  if (row.kind === 'container' || row.action === 'delete' || row.contractUnit === 'foundation') {
    return SEMANTIC_CASE_BY_STAGE['ofstd-aggregate'];
  }
  if (PURE_VALUE_UNITS.has(row.contractUnit)) return SEMANTIC_CASE_BY_STAGE['ofstd-wave1'];
  if (RESOURCE_UNITS.has(row.contractUnit)) return SEMANTIC_CASE_BY_STAGE['ofstd-wave2'];
  if (row.contractUnit === 'text_codec') return SEMANTIC_CASE_BY_STAGE['ofstd-wave1'];
  if (row.contractUnit === 'memory_buffer') {
    if ((row.kind === 'type' && row.declarationId === 'Buffer')
      || (row.kind === 'method' && row.declarationId.startsWith('MemoryBuffer.buffer'))) {
      return SEMANTIC_CASE_BY_STAGE['ofstd-wave2'];
    }
    return SEMANTIC_CASE_BY_STAGE['ofstd-wave1'];
  }
  if (row.contractUnit === 'collections') {
    if ((row.kind === 'type' && ['Deque', 'DequeEnd'].includes(row.declarationId))
      || (row.kind === 'method' && row.declarationId.startsWith('Collections.deque'))) {
      return SEMANTIC_CASE_BY_STAGE['ofstd-wave2'];
    }
    if ((row.kind === 'type' && ['List', 'SortOrder', 'Value', 'ValueKind'].includes(row.declarationId))
      || (row.kind === 'method' && row.action !== 'delete'
        && (row.declarationId.startsWith('Collections.list') || row.declarationId.startsWith('Collections.value')))) {
      return SEMANTIC_CASE_BY_STAGE['ofstd-wave1'];
    }
  }
  assert.fail(`${row.rowId}: OFSTD semantic stage 缺少机械分类`);
}

function readTargetRows() {
  const index = readJson('tests/migration/v2/target-decisions.json');
  const records = index.parts.map((part) => ({
    path: part.path,
    text: readFileSync(resolve(repoRoot, 'tests/migration/v2', part.path), 'utf8'),
  }));
  return validateTargetIndexDocument(index, records);
}

function readJsonlParts(index) {
  return index.parts.flatMap((part) => readFileSync(resolve(repoRoot, part.path), 'utf8')
    .split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line)));
}

function readJson(path) {
  const absolute = resolve(repoRoot, path);
  assert.equal(existsSync(absolute), true, `缺少 OFSTD case allocation 输入：${path}`);
  return JSON.parse(readFileSync(absolute, 'utf8'));
}
