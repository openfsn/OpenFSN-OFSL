// @aiep ofsl-ofstd-v0-6-0-atomic-synchronization-plan#feature/atomic
// @aiep ofsl-ofstd-v0-6-0-atomic-synchronization-plan#feature/generator-sdk
// @aiep ofsl-ofstd-v0-6-0-atomic-synchronization-plan#feature/conformance

import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

const root = new URL('../../', import.meta.url);
const targets = ['ts', 'cpp_sdk'];

test('Atomic 与 Synchronization 必须经唯一 DSL 主链登记', () => {
  const registry = loadJson('ofsl/registry/modules.json');
  for (const unit of ['atomic', 'synchronization']) {
    const paths = [
      `ofsl/dsl/modules/${unit}/${unit}.ofsl.ts`,
      `ofsl/ir/${unit}/${unit}.ir.json`,
      `ofsl/idl/${unit}/${unit}.json`,
      `cpp/c_api/ofsn_${unit}.h`,
    ];
    assert.deepEqual(paths.filter((path) => !existsSync(new URL(path, root))), [], `${unit} 主链制品未完成`);
    assert.deepEqual(registry.modules[unit].sdkTargets, targets);
    assert.equal(registry.modules[unit].coreBinding, 'direct_status');
  }
  const atomicIndex = registry.sdkCompositions.ofstd.contractUnits.indexOf('atomic');
  assert.ok(atomicIndex >= 0, 'OFSTD composition 必须包含 atomic');
  assert.deepEqual(registry.sdkCompositions.ofstd.contractUnits.slice(atomicIndex, atomicIndex + 2),
    ['atomic', 'synchronization']);
});

test('Atomic 必须参数化 type/order，Synchronization 必须保持独立资源状态机', () => {
  const atomic = loadJson('ofsl/idl/atomic/atomic.json');
  assert.deepEqual(Object.keys(atomic.services.Atomic.functions), [
    'valueCreate', 'valueDestroy', 'valueLoad', 'valueStore', 'valueExchange',
    'valueCompareExchange', 'valueFetchCalculate',
  ]);
  assert.deepEqual(atomic.types.Value, {
    kind: 'resource', lifecycle: { create: 'valueCreate', destroy: 'valueDestroy' },
  });
  assert.ok(Object.values(atomic.services.Atomic.functions).every((fn) => fn.attributes.thread_safe === true));

  const synchronization = loadJson('ofsl/idl/synchronization/synchronization.json');
  assert.deepEqual(
    Object.keys(synchronization.types).filter((name) => synchronization.types[name].kind === 'resource'),
    ['BoundedQueue', 'Condition', 'Event', 'Mutex', 'Once', 'ReadWriteLock', 'Semaphore'],
  );
  assert.deepEqual(
    synchronization.services.Synchronization.functions.conditionCreate.resource_result,
    { relation: 'dependent', dependencies: ['mutex'] },
  );
  assert.deepEqual(synchronization.types.QueueTakeResult, {
    kind: 'struct',
    fields: [
      { name: 'scalarPayload', type: { type: 'uint64' } },
      { name: 'bytesPayload', type: { type: 'bytes' } },
      { name: 'present', type: { type: 'bool' } },
    ],
  });
  assert.deepEqual(
    synchronization.services.Synchronization.functions.boundedQueueTake.returns,
    { type: 'QueueTakeResult' },
  );
  assert.ok(Object.values(synchronization.services.Synchronization.functions)
    .every((fn) => fn.attributes.thread_safe === true));
});

test('v0.6 必须只增加既有 capability 与 ofsn ABI', () => {
  const foundation = loadJson('ofsl/idl/foundation/foundation.json');
  assert.deepEqual(foundation.contract.capabilities.slice(6, 9), [
    { name: 'ATOMIC', id: 7, available: true },
    { name: 'SYNCHRONIZATION', id: 8, available: true },
    { name: 'BLOCKING_WAIT', id: 9, available: true },
  ]);
  for (const path of ['cpp/c_api/ofsn_atomic.h', 'cpp/c_api/ofsn_synchronization.h']) {
    const header = readFileSync(new URL(path, root), 'utf8');
    assert.doesNotMatch(header, /ofstd_/);
  }
});

test('Atomic 与 Synchronization 在无并发能力的 WASM 边界必须 fail-closed', () => {
  for (const unit of ['atomic', 'synchronization']) {
    const idl = loadJson(`ofsl/idl/${unit}/${unit}.json`);
    const service = Object.values(idl.services)[0];
    const glue = text(`dist/cpp/${unit}/${unit}_c_api.cpp`);
    const guardCount = (glue.match(/#if defined\(__EMSCRIPTEN__\)\n  return OFSN_ERR_NOT_SUPPORTED;\n#endif/g) ?? []).length;
    assert.equal(guardCount, Object.keys(service.functions).length,
      `${unit} 每个 thread_safe 公开方法必须恰有一个 WASM capability guard`);
  }
});

test('QueueTakeResult 必须由六 SDK 复用唯一 DTO 与 Canonical JSON lowering', () => {
  const cppHeader = text('dist/cpp_sdk/synchronization/Synchronization.hpp');
  const cppTypes = text('dist/cpp_sdk/synchronization/SynchronizationTypes.hpp');
  assert.equal((cppHeader.match(/struct QueueTakeResult/g) ?? []).length, 0);
  assert.equal((cppTypes.match(/struct QueueTakeResult/g) ?? []).length, 1);

  assert.match(text('dist/ts/synchronization/Synchronization.ts'), /Promise<QueueTakeResult>/);
});

function loadJson(path) {
  assert.ok(existsSync(new URL(path, root)), `${path} 尚未实现`);
  return JSON.parse(readFileSync(new URL(path, root), 'utf8'));
}

function text(path) {
  assert.ok(existsSync(new URL(path, root)), `${path} 尚未生成`);
  return readFileSync(new URL(path, root), 'utf8');
}
