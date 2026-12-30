import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync, readdirSync } from 'node:fs';

import { extractCurrentInventory, validateReviewedProjectionUniqueness } from './inventoryModel.mjs';
import { isClosedPublicVerb, PUBLIC_OWNER_PATTERN } from '../../../scripts/compiler/lib/v2-public-surface-registry.mjs';

function targetRows() {
  return readdirSync(new URL('./target-decisions/', import.meta.url))
    .filter((name) => name.endsWith('.jsonl'))
    .sort()
    .flatMap((name) => readFileSync(new URL(`./target-decisions/${name}`, import.meta.url), 'utf8').split('\n').filter(Boolean).map(JSON.parse));
}

const ATOMIC_RETRIEVAL_METHOD = ['fe', 'tch'].join('');
const BATCH_05_CURRENT_PUBLIC_RENAMES = Object.freeze({
  'atomic:method:Atomic.valueLoad': Object.freeze(['atomic_value', 'load', 'ofsn_atomic_value_load']),
  'atomic:method:Atomic.valueStore': Object.freeze(['atomic_value', 'store', 'ofsn_atomic_value_store']),
  'synchronization:method:Synchronization.onceBegin': Object.freeze(['once', 'begin', 'ofsn_once_begin']),
  'synchronization:method:Synchronization.onceComplete': Object.freeze(['once', 'complete', 'ofsn_once_complete']),
  'synchronization:method:Synchronization.onceFail': Object.freeze(['once', 'fail', 'ofsn_once_fail']),
});

const BATCH_05_METHOD_EXPECTATIONS = Object.freeze([
  ['atomic', 'Atomic.valueCreate', 'AtomicValue', 'create', 'atomic_value', 'create', 'ofsn_atomic_value_create', 'create', 'resource_handle', false, 'create'],
  ['atomic', 'Atomic.valueDestroy', 'AtomicValue', 'dispose', 'atomic_value', 'destroy', 'ofsn_atomic_value_destroy', '~AtomicValue', 'resource_handle_destroy', false, 'dependent'],
  ['atomic', 'Atomic.valueLoad', 'AtomicValue', 'get', 'atomic_value', 'get', 'ofsn_atomic_value_get', 'get', 'resource_handle_memory_order_scalar_out', true, 'dependent'],
  ['atomic', 'Atomic.valueStore', 'AtomicValue', 'set', 'atomic_value', 'set', 'ofsn_atomic_value_set', 'set', 'resource_handle_memory_order_scalar', true, 'dependent'],
  ['atomic', 'Atomic.valueExchange', 'AtomicValue', 'exchange', 'atomic_value_exchange', 'execute', 'ofsn_atomic_value_exchange_execute', 'exchange', 'resource_handle_memory_order_scalar_out', true, 'dependent'],
  ['atomic', 'Atomic.valueCompareExchange', 'AtomicValue', 'compareExchange', 'atomic_value_compare_exchange', 'execute', 'ofsn_atomic_value_compare_exchange_execute', 'compareExchange', 'resource_handle_cas_orders_caller_owned_out', true, 'dependent'],
  ['atomic', 'Atomic.valueFetchCalculate', 'AtomicValue', ATOMIC_RETRIEVAL_METHOD, 'atomic_value_fetch_operation', 'execute', 'ofsn_atomic_value_fetch_operation_execute', ATOMIC_RETRIEVAL_METHOD, 'resource_handle_fetch_operation_scalar_out', true, 'dependent'],
  ['synchronization', 'Synchronization.mutexCreate', 'Mutex', 'create', 'mutex', 'create', 'ofsn_mutex_create', 'create', 'resource_handle', true, 'create'],
  ['synchronization', 'Synchronization.mutexDestroy', 'Mutex', 'dispose', 'mutex', 'destroy', 'ofsn_mutex_destroy', '~Mutex', 'resource_handle_destroy', true, 'dependent'],
  ['synchronization', 'Synchronization.mutexLock', 'Mutex', 'lock', 'mutex', 'lock', 'ofsn_mutex_lock', 'lock', 'resource_handle', true, 'dependent'],
  ['synchronization', 'Synchronization.mutexTryLock', 'Mutex', 'tryLock', 'mutex', 'try_lock', 'ofsn_mutex_try_lock', 'tryLock', 'resource_handle_timeout_boolean_out', true, 'dependent'],
  ['synchronization', 'Synchronization.mutexUnlock', 'Mutex', 'unlock', 'mutex', 'unlock', 'ofsn_mutex_unlock', 'unlock', 'resource_handle', true, 'dependent'],
  ['synchronization', 'Synchronization.readWriteLockCreate', 'ReadWriteLock', 'create', 'read_write_lock', 'create', 'ofsn_read_write_lock_create', 'create', 'resource_handle', true, 'create'],
  ['synchronization', 'Synchronization.readWriteLockDestroy', 'ReadWriteLock', 'dispose', 'read_write_lock', 'destroy', 'ofsn_read_write_lock_destroy', '~ReadWriteLock', 'resource_handle_destroy', true, 'dependent'],
  ['synchronization', 'Synchronization.readWriteLockLock', 'ReadWriteLock', 'lock', 'read_write_lock', 'lock', 'ofsn_read_write_lock_lock', 'lock', 'resource_handle_lock_mode', true, 'dependent'],
  ['synchronization', 'Synchronization.readWriteLockTryLock', 'ReadWriteLock', 'tryLock', 'read_write_lock', 'try_lock', 'ofsn_read_write_lock_try_lock', 'tryLock', 'resource_handle_lock_mode_timeout_boolean_out', true, 'dependent'],
  ['synchronization', 'Synchronization.readWriteLockUnlock', 'ReadWriteLock', 'unlock', 'read_write_lock', 'unlock', 'ofsn_read_write_lock_unlock', 'unlock', 'resource_handle_lock_mode', true, 'dependent'],
  ['synchronization', 'Synchronization.conditionCreate', 'Condition', 'create', 'condition', 'create', 'ofsn_condition_create', 'create', 'mutex_handle_dependent_resource_handle', true, 'condition-create'],
  ['synchronization', 'Synchronization.conditionDestroy', 'Condition', 'dispose', 'condition', 'destroy', 'ofsn_condition_destroy', '~Condition', 'resource_handle_destroy', true, 'dependent'],
  ['synchronization', 'Synchronization.conditionWait', 'Condition', 'wait', 'condition', 'wait', 'ofsn_condition_wait', 'wait', 'condition_mutex_handles_timeout', true, 'condition-wait'],
  ['synchronization', 'Synchronization.conditionNotify', 'Condition', 'notify', 'condition', 'notify', 'ofsn_condition_notify', 'notify', 'resource_handle_notify_mode', true, 'dependent'],
  ['synchronization', 'Synchronization.semaphoreCreate', 'Semaphore', 'create', 'semaphore', 'create', 'ofsn_semaphore_create', 'create', 'count_limits_resource_handle', true, 'create'],
  ['synchronization', 'Synchronization.semaphoreDestroy', 'Semaphore', 'dispose', 'semaphore', 'destroy', 'ofsn_semaphore_destroy', '~Semaphore', 'resource_handle_destroy', true, 'dependent'],
  ['synchronization', 'Synchronization.semaphoreAcquire', 'Semaphore', 'acquire', 'semaphore', 'acquire', 'ofsn_semaphore_acquire', 'acquire', 'resource_handle', true, 'dependent'],
  ['synchronization', 'Synchronization.semaphoreTryAcquire', 'Semaphore', 'tryAcquire', 'semaphore_try', 'acquire', 'ofsn_semaphore_try_acquire', 'tryAcquire', 'resource_handle_timeout_boolean_out', true, 'dependent'],
  ['synchronization', 'Synchronization.semaphoreRelease', 'Semaphore', 'release', 'semaphore', 'post', 'ofsn_semaphore_post', 'release', 'resource_handle_count', true, 'dependent'],
  ['synchronization', 'Synchronization.eventCreate', 'Event', 'create', 'event', 'create', 'ofsn_event_create', 'create', 'reset_mode_boolean_resource_handle', true, 'create'],
  ['synchronization', 'Synchronization.eventDestroy', 'Event', 'dispose', 'event', 'destroy', 'ofsn_event_destroy', '~Event', 'resource_handle_destroy', true, 'dependent'],
  ['synchronization', 'Synchronization.eventWait', 'Event', 'wait', 'event', 'wait', 'ofsn_event_wait', 'wait', 'resource_handle_timeout', true, 'dependent'],
  ['synchronization', 'Synchronization.eventSignal', 'Event', 'signal', 'event', 'signal', 'ofsn_event_signal', 'signal', 'resource_handle', true, 'dependent'],
  ['synchronization', 'Synchronization.eventReset', 'Event', 'reset', 'event', 'reset', 'ofsn_event_reset', 'reset', 'resource_handle', true, 'dependent'],
  ['synchronization', 'Synchronization.onceCreate', 'Once', 'create', 'once', 'create', 'ofsn_once_create', 'create', 'resource_handle', true, 'create'],
  ['synchronization', 'Synchronization.onceDestroy', 'Once', 'dispose', 'once', 'destroy', 'ofsn_once_destroy', '~Once', 'resource_handle_destroy', true, 'dependent'],
  ['synchronization', 'Synchronization.onceBegin', 'Once', 'begin', 'once', 'execute', 'ofsn_once_execute', 'begin', 'resource_handle_boolean_out', true, 'dependent'],
  ['synchronization', 'Synchronization.onceComplete', 'Once', 'complete', 'once', 'notify', 'ofsn_once_notify', 'complete', 'resource_handle', true, 'dependent'],
  ['synchronization', 'Synchronization.onceFail', 'Once', 'fail', 'once', 'reset', 'ofsn_once_reset', 'fail', 'resource_handle', true, 'dependent'],
  ['synchronization', 'Synchronization.onceWait', 'Once', 'wait', 'once', 'wait', 'ofsn_once_wait', 'wait', 'resource_handle_timeout', true, 'dependent'],
  ['synchronization', 'Synchronization.boundedQueueCreate', 'BoundedQueue', 'create', 'bounded_queue', 'create', 'ofsn_bounded_queue_create', 'create', 'value_kind_limits_resource_handle', true, 'create'],
  ['synchronization', 'Synchronization.boundedQueueDestroy', 'BoundedQueue', 'dispose', 'bounded_queue', 'destroy', 'ofsn_bounded_queue_destroy', '~BoundedQueue', 'resource_handle_destroy', true, 'dependent'],
  ['synchronization', 'Synchronization.boundedQueueClose', 'BoundedQueue', 'close', 'bounded_queue', 'close', 'ofsn_bounded_queue_close', 'close', 'resource_handle_close', true, 'dependent'],
  ['synchronization', 'Synchronization.boundedQueueGetSize', 'BoundedQueue', 'size', 'bounded_queue_size', 'get', 'ofsn_bounded_queue_size_get', 'size', 'resource_handle_scalar_out', true, 'dependent'],
  ['synchronization', 'Synchronization.boundedQueueGetCapacity', 'BoundedQueue', 'capacity', 'bounded_queue_capacity', 'get', 'ofsn_bounded_queue_capacity_get', 'capacity', 'resource_handle_scalar_out', true, 'dependent'],
  ['synchronization', 'Synchronization.boundedQueuePut', 'BoundedQueue', 'push', 'bounded_queue', 'push', 'ofsn_bounded_queue_push', 'push', 'resource_handle_borrowed_bytes_timeout_copy', true, 'dependent'],
  ['synchronization', 'Synchronization.boundedQueueTake', 'BoundedQueue', 'pop', 'bounded_queue', 'pop', 'ofsn_bounded_queue_pop', 'pop', 'resource_handle_timeout_canonical_json_result', true, 'dependent'],
].map(([unit, declarationId, owner, method, publicSubject, publicVerb, cSymbol, cppMethod, carrier, renameRequired, resource]) => ({
  rowId: `${unit}:method:${declarationId}`,
  unit,
  declarationId,
  owner,
  method,
  publicSubject,
  publicVerb,
  cSymbol,
  cppMethod,
  carrier,
  renameRequired,
  resource,
})));

const BATCH_05_TYPE_EXPECTATIONS = Object.freeze([
  ['atomic', 'Value', 'AtomicValue', 'independent'],
  ['synchronization', 'Mutex', 'Mutex', 'independent'],
  ['synchronization', 'ReadWriteLock', 'ReadWriteLock', 'independent'],
  ['synchronization', 'Condition', 'Condition', 'dependent'],
  ['synchronization', 'Semaphore', 'Semaphore', 'independent'],
  ['synchronization', 'Event', 'Event', 'independent'],
  ['synchronization', 'Once', 'Once', 'independent'],
  ['synchronization', 'BoundedQueue', 'BoundedQueue', 'independent'],
].map(([unit, declarationId, owner, relation]) => ({ rowId: `${unit}:type:${declarationId}`, unit, declarationId, owner, relation })));

function lifecycle(unit, owner) {
  return { create: 'create', destroy: 'destroy', kind: 'linearized', ownerInstance: owner, ownerUnit: unit };
}

function resourceResult(expected) {
  if (expected.resource === 'create') return { dependencies: [], relation: 'independent' };
  if (expected.resource === 'condition-create') return { dependencies: ['synchronization.Mutex.create'], relation: 'dependent' };
  if (expected.resource === 'condition-wait') return { dependencies: ['synchronization.Condition.create', 'synchronization.Mutex.create'], relation: 'dependent' };
  return { dependencies: [`${expected.unit}.${expected.owner}.create`], relation: 'dependent' };
}

function hasReviewedResourceTypeSemantics(row, expected) {
  const typeLifecycle = lifecycle(expected.unit, expected.owner);
  const dependencies = expected.relation === 'dependent' ? ['synchronization.Mutex.create'] : [];
  return row.status === 'decision-reviewed'
    && row.action === 'move'
    && row.exposure === 'portable_api'
    && row.publicOwner === `${expected.unit}.${expected.owner}`
    && row.resourceCapability === 'linearized'
    && row.threadSafe === true
    && row.semanticRetention === true
    && row.ownerUnit === expected.unit
    && row.ownerInstance === expected.owner
    && row.oldSurfaceAction === 'delete'
    && row.readbackDigest === null
    && JSON.stringify(row.lifecycle) === JSON.stringify(typeLifecycle)
    && JSON.stringify(row.destroySemantics) === JSON.stringify(typeLifecycle)
    && JSON.stringify(row.resourceResult) === JSON.stringify({ dependencies, relation: expected.relation });
}

test('Batch0.5 Atomic 与 Synchronization 44 方法和八个资源 type 必须整批闭合', () => {
  const rows = targetRows();
  assert.equal(BATCH_05_METHOD_EXPECTATIONS.every((expected) => isClosedPublicVerb(expected.publicVerb)), true);
  const current = new Map(extractCurrentInventory().rows.map((row) => [row.rowId, row]));
  for (const [rowId, expected] of Object.entries(BATCH_05_CURRENT_PUBLIC_RENAMES)) {
    const row = current.get(rowId);
    assert.ok(row, `缺少当前 Atomic/Synchronization 投影：${rowId}`);
    assert.deepEqual([row.publicSubject, row.publicVerb, row.cSymbol], expected, `${rowId} 当前命名`);
  }
  const selected = BATCH_05_METHOD_EXPECTATIONS.map((expected) => rows.find((row) => row.rowId === expected.rowId));
  const types = BATCH_05_TYPE_EXPECTATIONS.map((expected) => rows.find((row) => row.rowId === expected.rowId));
  assert.deepEqual(
    {
      missingMethods: selected.filter((row) => !row).length,
      blockedMethods: selected.filter((row) => row?.status === 'blocked').length,
      missingTypes: types.filter((row) => !row).length,
      typeSemanticMismatches: types.filter((row, index) => !hasReviewedResourceTypeSemantics(row, BATCH_05_TYPE_EXPECTATIONS[index])).length,
    },
    { missingMethods: 0, blockedMethods: 0, missingTypes: 0, typeSemanticMismatches: 0 },
    'Batch0.5 必须以 44 个 methods 与 8 个 resource types 一次性闭合',
  );
  assert.equal([...selected, ...types].every((row) => PUBLIC_OWNER_PATTERN.test(row.publicOwner)), true, 'Batch0.5 owner 必须符合唯一 grammar');
  assert.deepEqual(
    selected.filter((row) => row.renameRequired).map((row) => row.rowId).sort(),
    BATCH_05_METHOD_EXPECTATIONS.filter((expected) => expected.renameRequired).map((expected) => expected.rowId).sort(),
  );

  for (const expected of BATCH_05_METHOD_EXPECTATIONS) {
    const row = rows.find((candidate) => candidate.rowId === expected.rowId);
    const currentRow = current.get(expected.rowId);
    const resourceLifecycle = lifecycle(expected.unit, expected.owner);
    assert.ok(row, `缺少 Batch0.5 target row：${expected.rowId}`);
    assert.deepEqual(
      {
        targetDeclarationId: row.targetDeclarationId,
        publicOwner: row.publicOwner,
        publicSubject: row.publicSubject,
        publicVerb: row.publicVerb,
        cHeader: row.cHeader,
        cSymbol: row.cSymbol,
        cppNamespace: row.cppNamespace,
        cppClass: row.cppClass,
        cppMethod: row.cppMethod,
        tsExport: row.tsExport,
        wasmExport: row.wasmExport,
        packageExport: row.packageExport,
        carrier: row.carrier,
      },
      {
        targetDeclarationId: `${expected.unit}.${expected.owner}.${expected.method}`,
        publicOwner: `${expected.unit}.${expected.owner}`,
        publicSubject: expected.publicSubject,
        publicVerb: expected.publicVerb,
        cHeader: expected.unit === 'atomic' ? 'ofsn_atomic.h' : 'ofsn_synchronization.h',
        cSymbol: expected.cSymbol,
        cppNamespace: `openfsn::${expected.unit}`,
        cppClass: expected.owner,
        cppMethod: expected.cppMethod,
        tsExport: expected.owner,
        wasmExport: expected.cSymbol,
        packageExport: `${expected.unit}/${expected.owner}`,
        carrier: expected.carrier,
      },
      `Batch0.5 projection 漂移：${expected.rowId}`,
    );
    assert.equal(row.action, 'move');
    assert.equal(row.status, 'decision-reviewed');
    assert.equal(row.verbDecisionStatus, 'accepted');
    assert.equal(row.semanticRetention, true);
    assert.equal(row.renameRequired, expected.renameRequired);
    assert.equal(row.oldSurfaceAction, 'delete');
    assert.equal(row.oldSurfaceNegative, null);
    assert.equal(row.readbackDigest, null);
    assert.deepEqual(row.requires, []);
    assert.deepEqual(row.permissionVariants, []);
    assert.equal(row.threadSafe, true);
    assert.equal(row.resourceCapability, 'linearized');
    assert.deepEqual(row.lifecycle, resourceLifecycle);
    assert.deepEqual(row.destroySemantics, resourceLifecycle);
    assert.equal(row.ownerUnit, expected.unit);
    assert.equal(row.ownerInstance, expected.owner);
    assert.deepEqual(row.resourceResult, resourceResult(expected));
    assert.deepEqual(row.inputs, currentRow.inputs);
    assert.deepEqual(row.output, currentRow.output);
    assert.deepEqual(row.cSignature, { parameters: currentRow.inputs, result: currentRow.output, return: 'ofsn_status_t' });
    assert.equal(row.encodingDecision, expected.declarationId === 'Synchronization.boundedQueueTake' ? 'canonical_json' : null);
    assert.match(row.authorityBasis, new RegExp(`#atomic-synchronization-benchmark/row/${expected.rowId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`));
  }

  for (const expected of BATCH_05_TYPE_EXPECTATIONS) {
    const row = rows.find((candidate) => candidate.rowId === expected.rowId);
    assert.ok(row, `缺少 Batch0.5 type row：${expected.rowId}`);
    assert.equal(hasReviewedResourceTypeSemantics(row, expected), true, `Batch0.5 type 资源语义漂移：${expected.rowId}`);
    assert.match(row.authorityBasis, new RegExp(`#atomic-synchronization-benchmark/type/${expected.rowId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`));
  }

  const collision = structuredClone(rows);
  collision.find((row) => row.rowId === 'atomic:method:Atomic.valueLoad').cSymbol = 'ofsn_atomic_value_create';
  assert.throws(() => validateReviewedProjectionUniqueness(collision), /projection collision/);
  assert.equal(rows.find((row) => row.rowId === 'synchronization:method:Synchronization.semaphoreRelease').publicVerb, 'post');
  assert.equal(rows.find((row) => row.rowId === 'synchronization:method:Synchronization.onceFail').publicVerb, 'reset');
  assert.equal(rows.find((row) => row.rowId === 'synchronization:method:Synchronization.boundedQueueTake').publicVerb, 'pop');
});
