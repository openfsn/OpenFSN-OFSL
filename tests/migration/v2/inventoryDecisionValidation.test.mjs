import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { TARGET_PROJECTION_KEYS, extractCurrentInventory, validateCurrentInventory, validateTargetDecisionRow } from './inventoryModel.mjs';
import { validateSourceTargetResourceRelations } from './sourceTargetExpectation.mjs';

const index = JSON.parse(readFileSync(new URL('./target-decisions.json', import.meta.url), 'utf8'));
const rows = index.parts.flatMap(({ path }) => readFileSync(new URL(path, import.meta.url), 'utf8').trim().split('\n').map(JSON.parse));
const method = rows.find((row) => row.kind === 'method' && row.action !== 'delete');

test('当前 inventory 通过 v2.22 拆分后的 active profile 覆盖校验', () => {
  const inventory = extractCurrentInventory();
  const result = validateCurrentInventory(inventory);
  assert.equal(result.rowCount, 633);
  assert.deepEqual(result.summary.profiles.crypto.actual, { global: 0, method: 121, type: 8, container: 6 });
});

function blockedRow() {
  const row = structuredClone(method);
  Object.assign(row, { status: 'blocked', authorityBasis: null, verbDecisionStatus: 'blocked', blockerReasons: ['缺少当前字段批准'], targetDeclarationId: null, publicOwner: null, publicSubject: null, publicVerb: null });
  for (const key of TARGET_PROJECTION_KEYS) row[key] = null;
  return row;
}

test('blocked 未获批准目标身份和 owner 必须严格 null', () => {
  assert.doesNotThrow(() => validateTargetDecisionRow(blockedRow()));
  for (const key of ['targetDeclarationId', 'publicOwner']) {
    const row = blockedRow();
    row[key] = method[key];
    assert.throws(() => validateTargetDecisionRow(row), new RegExp(`blocked.*${key}.*null`));
  }
});

test('resourceResult 两个叶字段、关系枚举与依赖集合均须合法', () => {
  for (const result of [{}, { relation: 'independent' }, { dependencies: [] }, { relation: 'invented', dependencies: [] }, { relation: 'independent', dependencies: ['x'] }, { relation: 'dependent', dependencies: [] }, { relation: 'dependent', dependencies: ['x', 'x'] }]) {
    const row = structuredClone(method);
    row.resourceResult = result;
    assert.throws(() => validateTargetDecisionRow(row), /resourceResult/);
  }
});

test('split/merge 没有具体关系批准时保持 blocked', () => {
  for (const action of ['split', 'merge']) {
    const reviewed = { ...structuredClone(method), action, relatedRowIds: [rows.find((row) => row.rowId !== method.rowId).rowId] };
    assert.throws(() => validateTargetDecisionRow(reviewed), /split\/merge.*blocked/);
    assert.doesNotThrow(() => validateTargetDecisionRow({ ...blockedRow(), action, relatedRowIds: reviewed.relatedRowIds }));
  }
});

test('add 迁移前 current 源坐标为空，live-source 阶段必须有真实源坐标', () => {
  const row = structuredClone(rows.find((entry) => entry.action === 'add' && entry.kind === 'type'));
  for (const key of ['sourceLine', 'sourceSignature', 'sourceSignatureDigest', 'sourceDeclarationDigest']) row[key] = null;
  assert.doesNotThrow(() => validateTargetDecisionRow(row, { sourceStage: 'pre-migration' }));
  assert.throws(() => validateTargetDecisionRow(row, { sourceStage: 'live-source' }), /sourceLine/);
  const materialized = rows.find((entry) => entry.rowId === row.rowId);
  assert.throws(() => validateTargetDecisionRow(materialized, { sourceStage: 'pre-migration' }), /add.*current.*null/);
  assert.doesNotThrow(() => validateTargetDecisionRow(materialized, { sourceStage: 'live-source' }));
});

test('resourceResult 必须拒绝自依赖与资源依赖环', () => {
  const related = rows.filter((row) => ['synchronization:type:Mutex', 'synchronization:type:Condition', 'synchronization:method:Synchronization.mutexCreate', 'synchronization:method:Synchronization.conditionCreate'].includes(row.rowId));
  assert.doesNotThrow(() => validateSourceTargetResourceRelations(related));
  const self = structuredClone(related);
  const selfMutex = self.find((row) => row.kind === 'method' && row.output?.type === 'Mutex');
  selfMutex.inputs.push({ name: 'sameMutex', type: { type: 'Mutex' }, ownership: 'borrow' });
  selfMutex.resourceResult = { relation: 'dependent', dependencies: [selfMutex.targetDeclarationId] };
  assert.throws(() => validateSourceTargetResourceRelations(self), /resourceResult.*自依赖/);

  const cycle = structuredClone(related);
  const mutex = cycle.find((row) => row.kind === 'method' && row.output?.type === 'Mutex');
  const condition = cycle.find((row) => row.kind === 'method' && row.output?.type === 'Condition');
  mutex.inputs.push({ name: 'condition', type: { type: 'Condition' }, ownership: 'borrow' });
  mutex.resourceResult = { relation: 'dependent', dependencies: [condition.targetDeclarationId] };
  assert.throws(() => validateSourceTargetResourceRelations(cycle), /resourceResult.*环/);
});
