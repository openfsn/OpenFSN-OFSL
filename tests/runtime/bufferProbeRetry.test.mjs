import assert from 'node:assert/strict';
import { test } from 'node:test';
import { OFSLError, loadOfslWasm } from '@openfsn/ofsl-runtime';

const OFSN_OK = 0;
const OFSN_ERR_BUFFER_TOO_SMALL = -3;

function makeBufferFixture({ probeStatus = OFSN_OK, firstWriteTooSmall = false, alwaysTooSmall = false } = {}) {
  const buffer = new ArrayBuffer(2048);
  const heap = new Uint8Array(buffer);
  const view = new DataView(buffer);
  const payload = new TextEncoder().encode('probe-b2s');
  const calls = [];
  const activeAllocations = new Set();
  const freedPointers = [];
  let next = 128;
  let writeCalls = 0;

  heap.set(new TextEncoder().encode('OFSN_ERR_BUFFER_TOO_SMALL\0'), 1);
  heap.set(new TextEncoder().encode('buffer too small\0'), 40);

  const instance = {
    HEAPU8: heap,
    _ofsn_alloc(size) {
      const length = Number(size);
      if (length === 0) return 0;
      const pointer = next;
      next += length;
      activeAllocations.add(pointer);
      return pointer;
    },
    ofsn_free(pointer) {
      const normalized = Number(pointer);
      activeAllocations.delete(normalized);
      freedPointers.push(normalized);
      return 0;
    },
    _ofsn_status_name_get() {
      return 1;
    },
    ofsn_status_message_get() {
      return 40;
    },
    ofsn_mock_buffer(outPointer, outCapacity, lengthPointer) {
      const pointer = Number(outPointer);
      calls.push({ pointer, capacity: Number(outCapacity) });
      if (pointer === 0) {
        view.setBigUint64(Number(lengthPointer), BigInt(payload.byteLength), true);
        return probeStatus;
      }

      writeCalls += 1;
      if (alwaysTooSmall || (firstWriteTooSmall && writeCalls === 1)) {
        view.setBigUint64(Number(lengthPointer), BigInt(payload.byteLength + writeCalls), true);
        return OFSN_ERR_BUFFER_TOO_SMALL;
      }
      heap.set(payload, pointer);
      view.setBigUint64(Number(lengthPointer), BigInt(payload.byteLength), true);
      return OFSN_OK;
    },
  };

  return {
    instance,
    calls,
    get activeAllocationCount() { return activeAllocations.size; },
    get freedPointers() { return [...freedPointers]; },
  };
}

async function callFixture(fixture) {
  const wasm = await loadOfslWasm('mock', { instance: fixture.instance, noCache: true });
  return wasm.callNoHandle('ofsn_mock_buffer', [], 'string');
}

test('零容量 probe 返回 BUFFER_TOO_SMALL 时继续按回填长度取值', async () => {
  const fixture = makeBufferFixture({ probeStatus: OFSN_ERR_BUFFER_TOO_SMALL });
  assert.equal(await callFixture(fixture), 'probe-b2s');
  assert.deepEqual(fixture.calls.map(({ capacity }) => capacity), [0, 9]);
  assert.equal(fixture.activeAllocationCount, 0);
});

test('零容量 probe 返回 OK 时保持兼容', async () => {
  const fixture = makeBufferFixture();
  assert.equal(await callFixture(fixture), 'probe-b2s');
  assert.deepEqual(fixture.calls.map(({ capacity }) => capacity), [0, 9]);
  assert.equal(fixture.activeAllocationCount, 0);
});

test('首次写入返回 BUFFER_TOO_SMALL 时只重分配一次并成功', async () => {
  const fixture = makeBufferFixture({ firstWriteTooSmall: true });
  assert.equal(await callFixture(fixture), 'probe-b2s');
  assert.equal(fixture.calls.length, 3);
  assert.notEqual(fixture.calls[1].pointer, fixture.calls[2].pointer);
  assert.equal(fixture.freedPointers.includes(fixture.calls[1].pointer), true);
  assert.equal(fixture.activeAllocationCount, 0);
});

test('第二次写入仍返回 BUFFER_TOO_SMALL 时透传错误且释放全部分配', async () => {
  const fixture = makeBufferFixture({ alwaysTooSmall: true });
  await assert.rejects(
    () => callFixture(fixture),
    (error) => error instanceof OFSLError && error.code === OFSN_ERR_BUFFER_TOO_SMALL,
  );
  assert.equal(fixture.calls.length, 3);
  assert.equal(fixture.freedPointers.includes(fixture.calls[1].pointer), true);
  assert.equal(fixture.freedPointers.includes(fixture.calls[2].pointer), true);
  assert.equal(fixture.activeAllocationCount, 0);
});

test('callDeferredRequestTake 在首次写入返回 BUFFER_TOO_SMALL 且长度增大时先释放旧槽再重分配并完整返回', async () => {
  const buffer = new ArrayBuffer(2048);
  const heap = new Uint8Array(buffer);
  const view = new DataView(buffer);
  const grownPayload = new TextEncoder().encode('deferred-grown-payload');
  const activeAllocations = new Map();
  const freedPointers = [];
  const calls = [];
  let next = 128;
  let writeCalls = 0;

  heap.set(new TextEncoder().encode('OFSN_ERR_BUFFER_TOO_SMALL\0'), 1);
  heap.set(new TextEncoder().encode('buffer too small\0'), 40);

  const instance = {
    HEAPU8: heap,
    _ofsn_alloc(size) {
      const length = Number(size);
      if (length === 0) return 0;
      const pointer = next;
      next += length;
      activeAllocations.set(pointer, length);
      return pointer;
    },
    ofsn_free(pointer) {
      const normalized = Number(pointer);
      activeAllocations.delete(normalized);
      freedPointers.push(normalized);
      return 0;
    },
    _ofsn_status_name_get() { return 1; },
    ofsn_status_message_get() { return 40; },
    ofsn_mock_deferred_take(operation, outPointer, outCapacity, lengthPtr, ownerPtr, generationPtr, requestPtr, causalPtr) {
      assert.equal(Number(operation), 0x123);
      const pointer = Number(outPointer);
      const capacity = Number(outCapacity);
      calls.push({ pointer, capacity, freedSnapshot: [...freedPointers], allocatedSize: activeAllocations.get(pointer) ?? 0 });
      if (pointer === 0) {
        view.setBigUint64(Number(lengthPtr), 4n, true);
        return OFSN_ERR_BUFFER_TOO_SMALL;
      }
      writeCalls += 1;
      if (writeCalls === 1) {
        view.setBigUint64(Number(lengthPtr), BigInt(grownPayload.byteLength), true);
        return OFSN_ERR_BUFFER_TOO_SMALL;
      }
      assert.equal(capacity, grownPayload.byteLength);
      assert.ok(activeAllocations.get(pointer) >= grownPayload.byteLength, '必须按新长度重新分配线性内存');
      heap.set(grownPayload, pointer);
      view.setBigUint64(Number(lengthPtr), BigInt(grownPayload.byteLength), true);
      view.setBigUint64(Number(ownerPtr), 11n, true);
      view.setBigUint64(Number(generationPtr), 7n, true);
      view.setBigUint64(Number(requestPtr), 1n, true);
      view.setBigUint64(Number(causalPtr), 2n, true);
      return OFSN_OK;
    },
  };

  const wasm = await loadOfslWasm('mock', { instance, noCache: true });
  const result = await wasm.callDeferredRequestTake('ofsn_mock_deferred_take', 0x123);
  assert.equal(calls.length, 3);
  assert.notEqual(calls[1].pointer, calls[2].pointer);
  assert.equal(calls[2].freedSnapshot.includes(calls[1].pointer), true, '重分配前必须先释放旧槽位');
  assert.deepEqual([...result.requestBytes], [...grownPayload]);
  assert.deepEqual(result.scope, { ownerToken: 11n, generation: 7n, requestToken: 1n, causalToken: 2n });
  assert.equal(activeAllocations.size, 0);
});
