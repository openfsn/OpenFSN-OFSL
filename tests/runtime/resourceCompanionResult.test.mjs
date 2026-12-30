import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadOfslWasm } from '@openfsn/ofsl-runtime';

function fixture(status = 0) {
  const heap = new Uint8Array(4096);
  const view = new DataView(heap.buffer);
  const allocations = new Set();
  let next = 128;
  let calls = 0;
  const instance = {
    HEAPU8: heap,
    ofsn_alloc(size) { const pointer = next; next += Number(size) + 8; allocations.add(pointer); return pointer; },
    ofsn_free(pointer) { allocations.delete(Number(pointer)); },
    ofsn_status_name_get() { return 0; },
    ofsn_status_message_get() { return 0; },
    ofsn_open(companion, capacity, length, handle) {
      calls++;
      assert.equal(Number(capacity), 32, 'SDK 预备固定容量，不 probe 或重试 open');
      if (status !== 0) return status;
      heap.fill(7, Number(companion), Number(companion) + 32);
      view.setBigUint64(Number(length), 32n, true);
      view.setUint32(Number(handle), 48, true);
      return 0;
    },
  };
  return { instance, allocations, calls: () => calls };
}
const result = { kind: 'resource', companion: { name: 'companion', byteLength: 32 } };

test('原 callNoHandle 原子返回 resource 和固定32字节 companion，释放全部临时内存', async () => {
  const f = fixture();
  const wasm = await loadOfslWasm('resource_companion', { instance: f.instance, noCache: true });
  const value = await wasm.callNoHandle('ofsn_open', [], result);
  assert.equal(value.handle, 48);
  assert.deepEqual(value.companion, new Uint8Array(32).fill(7));
  assert.equal(f.calls(), 1);
  assert.equal(f.allocations.size, 0);
});

test('失败不返回半 resource，非法 companion descriptor 不调用 ABI', async () => {
  const f = fixture(-9);
  const wasm = await loadOfslWasm('resource_companion', { instance: f.instance, noCache: true });
  await assert.rejects(wasm.callNoHandle('ofsn_open', [], result), (error) => error.code === -9);
  assert.equal(f.allocations.size, 0);
  for (const bad of [{ name: 'other', byteLength: 32 }, { name: 'companion', byteLength: 31 }, { name: 'companion', byteLength: 32, other: true }]) {
    await assert.rejects(wasm.callNoHandle('ofsn_open', [], { kind: 'resource', companion: bad }), /companion/);
  }
  assert.equal(f.calls(), 1);
});
