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

const EXECUTION_METHOD_EXPECTATIONS = Object.freeze([
  { declarationId: 'Execution.callbackRegister', owner: 'Callback', method: 'register', subject: 'callback', verb: 'create', cSymbol: 'ofsn_callback_create', cppMethod: 'register', carrier: 'work_callback_bridge_resource_handle', relation: 'independent', dependencies: [], resource: true },
  { declarationId: 'Execution.callbackUnregister', owner: 'Callback', method: 'dispose', subject: 'callback', verb: 'destroy', cSymbol: 'ofsn_callback_destroy', cppMethod: '~Callback', carrier: 'resource_handle_destroy', relation: 'dependent', dependencies: ['execution.Callback.register'], resource: true },
  { declarationId: 'Execution.cancellationTokenCreate', owner: 'CancellationToken', method: 'create', subject: 'cancellation_token', verb: 'create', cSymbol: 'ofsn_cancellation_token_create', cppMethod: 'create', carrier: 'resource_handle', relation: 'independent', dependencies: [], resource: true },
  { declarationId: 'Execution.cancellationTokenDestroy', owner: 'CancellationToken', method: 'dispose', subject: 'cancellation_token', verb: 'destroy', cSymbol: 'ofsn_cancellation_token_destroy', cppMethod: '~CancellationToken', carrier: 'resource_handle_destroy', relation: 'dependent', dependencies: ['execution.CancellationToken.create'], resource: true },
  { declarationId: 'Execution.cancellationTokenRequest', owner: 'CancellationToken', method: 'requestCancellation', subject: 'cancellation_token', verb: 'cancel', cSymbol: 'ofsn_cancellation_token_cancel', cppMethod: 'requestCancellation', carrier: 'resource_handle_cancellation_request', relation: 'dependent', dependencies: ['execution.CancellationToken.create'], resource: true },
  { declarationId: 'Execution.cancellationTokenIsRequested', owner: 'CancellationToken', method: 'isRequested', subject: 'cancellation_token_requested', verb: 'get', cSymbol: 'ofsn_cancellation_token_requested_get', cppMethod: 'isRequested', carrier: 'resource_handle_boolean_out', relation: 'dependent', dependencies: ['execution.CancellationToken.create'], resource: true },
  { declarationId: 'Execution.cancellationTokenWait', owner: 'CancellationToken', method: 'wait', subject: 'cancellation_token', verb: 'wait', cSymbol: 'ofsn_cancellation_token_wait', cppMethod: 'wait', carrier: 'resource_handle_timeout', relation: 'dependent', dependencies: ['execution.CancellationToken.create'], resource: true },
  { declarationId: 'Execution.executorCreate', owner: 'Executor', method: 'create', subject: 'executor', verb: 'create', cSymbol: 'ofsn_executor_create', cppMethod: 'create', carrier: 'capacity_worker_count_resource_handle', relation: 'independent', dependencies: [], resource: true },
  { declarationId: 'Execution.executorDestroy', owner: 'Executor', method: 'dispose', subject: 'executor', verb: 'destroy', cSymbol: 'ofsn_executor_destroy', cppMethod: '~Executor', carrier: 'resource_handle_destroy', relation: 'dependent', dependencies: ['execution.Executor.create'], resource: true },
  { declarationId: 'Execution.executorRunOne', owner: 'Executor', method: 'runOne', subject: 'executor', verb: 'execute', cSymbol: 'ofsn_executor_execute', cppMethod: 'runOne', carrier: 'resource_handle_boolean_out', relation: 'dependent', dependencies: ['execution.Executor.create'], resource: true },
  { declarationId: 'Execution.executorShutdown', owner: 'Executor', method: 'close', subject: 'executor', verb: 'close', cSymbol: 'ofsn_executor_close', cppMethod: 'close', carrier: 'resource_handle_close', relation: 'dependent', dependencies: ['execution.Executor.create'], resource: true },
  { declarationId: 'Execution.taskSubmit', owner: 'Task', method: 'submit', subject: 'task', verb: 'submit', cSymbol: 'ofsn_task_submit', cppMethod: 'submit', carrier: 'executor_callback_token_borrowed_bytes_task_handle', relation: 'dependent', dependencies: ['execution.Executor.create', 'execution.Callback.register', 'execution.CancellationToken.create'], resource: true },
  { declarationId: 'Execution.taskDestroy', owner: 'Task', method: 'dispose', subject: 'task', verb: 'destroy', cSymbol: 'ofsn_task_destroy', cppMethod: '~Task', carrier: 'resource_handle_destroy', relation: 'dependent', dependencies: ['execution.Task.submit'], resource: true },
  { declarationId: 'Execution.taskGetState', owner: 'Task', method: 'state', subject: 'task_state', verb: 'get', cSymbol: 'ofsn_task_state_get', cppMethod: 'state', carrier: 'resource_handle_task_state_out', relation: 'dependent', dependencies: ['execution.Task.submit'], resource: true },
  { declarationId: 'Execution.taskRequestCancellation', owner: 'Task', method: 'requestCancellation', subject: 'task', verb: 'cancel', cSymbol: 'ofsn_task_cancel', cppMethod: 'requestCancellation', carrier: 'resource_handle_cancellation_request', relation: 'dependent', dependencies: ['execution.Task.submit'], resource: true },
  { declarationId: 'Execution.taskGetFuture', owner: 'Future', method: 'create', subject: 'future', verb: 'create', cSymbol: 'ofsn_future_create', cppMethod: 'create', carrier: 'task_handle_future_resource_handle', relation: 'dependent', dependencies: ['execution.Task.submit'], resource: true },
  { declarationId: 'Execution.futureDestroy', owner: 'Future', method: 'dispose', subject: 'future', verb: 'destroy', cSymbol: 'ofsn_future_destroy', cppMethod: '~Future', carrier: 'resource_handle_destroy', relation: 'dependent', dependencies: ['execution.Future.create'], resource: true },
  { declarationId: 'Execution.futureWait', owner: 'Future', method: 'wait', subject: 'future', verb: 'wait', cSymbol: 'ofsn_future_wait', cppMethod: 'wait', carrier: 'resource_handle_timeout', relation: 'dependent', dependencies: ['execution.Future.create'], resource: true },
  { declarationId: 'Execution.futureGetState', owner: 'Future', method: 'state', subject: 'future_state', verb: 'get', cSymbol: 'ofsn_future_state_get', cppMethod: 'state', carrier: 'resource_handle_task_state_out', relation: 'dependent', dependencies: ['execution.Future.create'], resource: true },
  { declarationId: 'Execution.futureTakeResult', owner: 'Future', method: 'takeResult', subject: 'future_result', verb: 'read', cSymbol: 'ofsn_future_result_read', cppMethod: 'takeResult', carrier: 'resource_handle_canonical_json_take_once', relation: 'dependent', dependencies: ['execution.Future.create'], resource: true, encoding: 'canonical_json' },
  { declarationId: 'Execution.threadCreate', owner: 'Thread', method: 'create', subject: 'thread', verb: 'create', cSymbol: 'ofsn_thread_create', cppMethod: 'create', carrier: 'callback_handle_borrowed_bytes_thread_handle', relation: 'dependent', dependencies: ['execution.Callback.register'], resource: true },
  { declarationId: 'Execution.threadDestroy', owner: 'Thread', method: 'dispose', subject: 'thread', verb: 'destroy', cSymbol: 'ofsn_thread_destroy', cppMethod: '~Thread', carrier: 'resource_handle_destroy', relation: 'dependent', dependencies: ['execution.Thread.create'], resource: true },
  { declarationId: 'Execution.threadJoin', owner: 'Thread', method: 'join', subject: 'thread', verb: 'join', cSymbol: 'ofsn_thread_join', cppMethod: 'join', carrier: 'resource_handle_canonical_json_join_once', relation: 'dependent', dependencies: ['execution.Thread.create'], resource: true, encoding: 'canonical_json' },
  { declarationId: 'Execution.threadDetach', owner: 'Thread', method: 'detach', subject: 'thread', verb: 'detach', cSymbol: 'ofsn_thread_detach', cppMethod: 'detach', carrier: 'resource_handle_detach', relation: 'dependent', dependencies: ['execution.Thread.create'], resource: true },
  { declarationId: 'Execution.threadGetState', owner: 'Thread', method: 'state', subject: 'thread_state', verb: 'get', cSymbol: 'ofsn_thread_state_get', cppMethod: 'state', carrier: 'resource_handle_thread_state_out', relation: 'dependent', dependencies: ['execution.Thread.create'], resource: true },
  { declarationId: 'Execution.threadGetIdentifier', owner: 'Thread', method: 'identifier', subject: 'thread_identifier', verb: 'get', cSymbol: 'ofsn_thread_identifier_get', cppMethod: 'identifier', carrier: 'resource_handle_scalar_out', relation: 'dependent', dependencies: ['execution.Thread.create'], resource: true },
  { declarationId: 'Execution.getCurrentThreadIdentifier', owner: 'Thread', method: 'currentIdentifier', subject: 'current_thread_identifier', verb: 'get', cSymbol: 'ofsn_current_thread_identifier_get', cppMethod: 'currentIdentifier', carrier: 'scalar_out', relation: 'independent', dependencies: [], resource: false },
  { declarationId: 'Execution.yieldThread', owner: 'Thread', method: 'yield', subject: 'thread', verb: 'yield', cSymbol: 'ofsn_thread_yield', cppMethod: 'yield', carrier: 'none', relation: 'independent', dependencies: [], resource: false },
  { declarationId: 'Execution.sleep', owner: 'Thread', method: 'sleep', subject: 'thread', verb: 'sleep', cSymbol: 'ofsn_thread_sleep', cppMethod: 'sleep', carrier: 'duration_scalar', relation: 'independent', dependencies: [], resource: false },
  { declarationId: 'Execution.getHardwareConcurrency', owner: 'Thread', method: 'hardwareConcurrency', subject: 'thread_hardware_concurrency', verb: 'get', cSymbol: 'ofsn_thread_hardware_concurrency_get', cppMethod: 'hardwareConcurrency', carrier: 'scalar_out', relation: 'independent', dependencies: [], resource: false },
  { declarationId: 'Execution.capabilityQuery', owner: 'ExecutionCapabilities', method: 'get', subject: 'execution_capability', verb: 'get', cSymbol: 'ofsn_execution_capability_get', cppMethod: 'get', carrier: 'capability_scalar_caller_owned_out', relation: 'independent', dependencies: [], resource: false },
].map((expected) => ({ ...expected, rowId: `execution:method:${expected.declarationId}`, encoding: expected.encoding ?? null })));

const EXECUTION_RESOURCE_TYPES = Object.freeze([
  ['Callback', 'register', 'independent', []],
  ['CancellationToken', 'create', 'independent', []],
  ['Executor', 'create', 'independent', []],
  ['Task', 'submit', 'dependent', ['execution.Executor.create', 'execution.Callback.register', 'execution.CancellationToken.create']],
  ['Future', 'create', 'dependent', ['execution.Task.submit']],
  ['Thread', 'create', 'dependent', ['execution.Callback.register']],
].map(([owner, create, relation, dependencies]) => ({
  rowId: `execution:type:${owner}`,
  owner,
  create,
  relation,
  dependencies,
})));

function lifecycle(owner) {
  return { create: 'create', destroy: 'destroy', kind: 'linearized', ownerInstance: owner, ownerUnit: 'execution' };
}

function hasReviewedResourceTypeSemantics(row, expected) {
  const resourceLifecycle = lifecycle(expected.owner);
  return row.status === 'decision-reviewed'
    && row.action === 'move'
    && row.exposure === 'portable_api'
    && row.publicOwner === `execution.${expected.owner}`
    && row.resourceCapability === 'linearized'
    && row.threadSafe === true
    && row.semanticRetention === true
    && row.ownerUnit === 'execution'
    && row.ownerInstance === expected.owner
    && row.oldSurfaceAction === 'delete'
    && row.readbackDigest === null
    && JSON.stringify(row.lifecycle) === JSON.stringify(resourceLifecycle)
    && JSON.stringify(row.destroySemantics) === JSON.stringify(resourceLifecycle)
    && JSON.stringify(row.resourceResult) === JSON.stringify({ dependencies: expected.dependencies, relation: expected.relation });
}

test('Batch0.6 Execution 31 methods 与六个 resource types 必须整批闭合', () => {
  const rows = targetRows();
  assert.equal(EXECUTION_METHOD_EXPECTATIONS.every((expected) => isClosedPublicVerb(expected.verb)), true);
  const current = new Map(extractCurrentInventory().rows.map((row) => [row.rowId, row]));
  const selected = EXECUTION_METHOD_EXPECTATIONS.map((expected) => rows.find((row) => row.rowId === expected.rowId));
  const types = EXECUTION_RESOURCE_TYPES.map((expected) => rows.find((row) => row.rowId === expected.rowId));

  assert.deepEqual(
    {
      missingMethods: selected.filter((row) => !row).length,
      blockedMethods: selected.filter((row) => row?.status === 'blocked').length,
      missingTypes: types.filter((row) => !row).length,
      typeSemanticMismatches: types.filter((row, index) => !hasReviewedResourceTypeSemantics(row, EXECUTION_RESOURCE_TYPES[index])).length,
    },
    { missingMethods: 0, blockedMethods: 0, missingTypes: 0, typeSemanticMismatches: 0 },
    'Batch0.6 必须以 31 个 methods 与六个 resource types 一次性闭合',
  );
  assert.equal([...selected, ...types].every((row) => PUBLIC_OWNER_PATTERN.test(row.publicOwner)), true, 'Batch0.6 owner 必须符合唯一 grammar');

  assert.deepEqual(
    selected.filter((row) => row.renameRequired).map((row) => row.rowId).sort(),
    EXECUTION_METHOD_EXPECTATIONS.map((expected) => expected.rowId).sort(),
    'Execution 31 个 C symbol 均必须按 subject/verb 重命名',
  );

  for (const expected of EXECUTION_METHOD_EXPECTATIONS) {
    const row = rows.find((candidate) => candidate.rowId === expected.rowId);
    const currentRow = current.get(expected.rowId);
    const resourceLifecycle = expected.resource ? lifecycle(expected.owner) : null;
    assert.ok(row, `缺少 Batch0.6 target row：${expected.rowId}`);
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
        targetDeclarationId: `execution.${expected.owner}.${expected.method}`,
        publicOwner: `execution.${expected.owner}`,
        publicSubject: expected.subject,
        publicVerb: expected.verb,
        cHeader: 'ofsn_execution.h',
        cSymbol: expected.cSymbol,
        cppNamespace: 'openfsn::execution',
        cppClass: expected.owner,
        cppMethod: expected.cppMethod,
        tsExport: expected.owner,
        wasmExport: expected.cSymbol,
        packageExport: `execution/${expected.owner}`,
        carrier: expected.carrier,
      },
      `Batch0.6 projection 漂移：${expected.rowId}`,
    );
    assert.equal(row.action, 'move');
    assert.equal(row.status, 'decision-reviewed');
    assert.equal(row.verbDecisionStatus, 'accepted');
    assert.equal(row.semanticRetention, true);
    assert.equal(row.renameRequired, true);
    assert.equal(row.oldSurfaceAction, 'delete');
    assert.equal(row.oldSurfaceNegative, null);
    assert.equal(row.readbackDigest, null);
    assert.deepEqual(row.requires, []);
    assert.deepEqual(row.permissionVariants, []);
    assert.equal(row.threadSafe, true);
    assert.equal(row.ownerUnit, 'execution');
    assert.deepEqual(row.inputs, currentRow.inputs);
    assert.deepEqual(row.output, currentRow.output);
    assert.deepEqual(row.cSignature, { parameters: currentRow.inputs, result: currentRow.output, return: 'ofsn_status_t' });
    assert.equal(row.encodingDecision, expected.encoding);
    assert.equal(row.resourceCapability, expected.resource ? 'linearized' : null);
    assert.equal(row.ownerInstance, expected.resource ? expected.owner : null);
    assert.deepEqual(row.lifecycle, resourceLifecycle);
    assert.deepEqual(row.destroySemantics, resourceLifecycle);
    assert.deepEqual(row.resourceResult, { dependencies: expected.dependencies, relation: expected.relation });
    assert.match(row.authorityBasis, new RegExp(`#execution-benchmark/row/${expected.rowId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`));
  }

  for (const expected of EXECUTION_RESOURCE_TYPES) {
    const row = rows.find((candidate) => candidate.rowId === expected.rowId);
    assert.ok(row, `缺少 Batch0.6 type row：${expected.rowId}`);
    assert.equal(hasReviewedResourceTypeSemantics(row, expected), true, `Batch0.6 type 资源语义漂移：${expected.rowId}`);
    assert.match(row.authorityBasis, new RegExp(`#execution-benchmark/type/${expected.rowId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`));
  }

  const collision = structuredClone(rows);
  collision.find((row) => row.rowId === 'execution:method:Execution.executorRunOne').cSymbol = 'ofsn_callback_create';
  assert.throws(() => validateReviewedProjectionUniqueness(collision), /projection collision/);
  assert.equal(rows.find((row) => row.rowId === 'execution:method:Execution.futureTakeResult').publicVerb, 'read');
  assert.equal(rows.find((row) => row.rowId === 'execution:method:Execution.threadJoin').publicVerb, 'join');
  assert.equal(rows.find((row) => row.rowId === 'execution:method:Execution.capabilityQuery').publicOwner, 'execution.ExecutionCapabilities');
});
