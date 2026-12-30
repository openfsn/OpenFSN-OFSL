// @aiep ofsl-runtime-authorization-system-development-plan#feature/host
import assert from 'node:assert/strict';
import test from 'node:test';
import { OfslContext, OfslWasmModule } from '@openfsn/ofsl-runtime';

function fixture(ptrSize, { bindStatus = 0, zeroOutput = false, destroyFailures = 0 } = {}) {
  const heap = new Uint8Array(8192), view = new DataView(heap.buffer), live = new Set(), calls = [];
  const owner = new Uint8Array(32).fill(2), token = new Uint8Array(32).fill(1);
  let next = 128, destroys = 0;
  const pointer = (value) => ptrSize === 8 ? BigInt(value) : value;
  const put = (slot, value) => ptrSize === 8 ? view.setBigUint64(Number(slot), BigInt(value), true) : view.setUint32(Number(slot), Number(value), true);
  const get = (slot) => ptrSize === 8 ? view.getBigUint64(Number(slot), true) : view.getUint32(Number(slot), true);
  const instance = { HEAPU8: heap, ptrSize,
    ofsn_alloc(length) { const result = next; next += Number(length) + 8; live.add(pointer(result)); return pointer(result); },
    ofsn_free(value) { assert.ok(live.delete(value)); },
    ofsn_status_name_get() { return pointer(8); }, ofsn_status_message_get() { return pointer(8); },
    ofsn_verified_context_bind_v1(a, al, o, ol, g, gl, generation, slot) {
      calls.push('bind'); assert.deepEqual([al, ol, gl, generation], [32n, 32n, 32n, 7n]);
      assert.deepEqual(heap.slice(Number(o), Number(o) + 32), new Uint8Array(32).fill(2));
      assert.equal(typeof slot, ptrSize === 8 ? 'bigint' : 'number');
      put(slot, zeroOutput ? 0 : 777); return bindStatus;
    },
    ofsn_verified_context_destroy_v1(o, ol, slot) {
      calls.push('destroy'); destroys += 1; assert.equal(ol, 32n);
      assert.deepEqual(heap.slice(Number(o), Number(o) + 32), new Uint8Array(32).fill(2));
      assert.equal(get(slot), ptrSize === 8 ? 777n : 777);
      if (destroys <= destroyFailures) return -9;
      put(slot, 0); return 0;
    },
    protected(context) { calls.push('protected'); assert.equal(Number(context), 777); return 0; },
    ofsn_mock_owner_cleanup() { calls.push('cleanup'); return 0; },
  };
  return { wasm: new OfslWasmModule('mock', instance), instance, owner, token, live, calls };
}

for (const width of [4, 8]) {
  test(`verified Context ${width * 8}位保留实例、owner副本与可信销毁入口，失败可重试`, async () => {
    const f = fixture(width, { destroyFailures: 1 });
    const context = await f.wasm.bindVerifiedContext(f.token, f.owner, f.token, 7n);
    assert.ok(context instanceof OfslContext); assert.equal('handle' in context, false);
    f.owner.fill(0); f.instance.ofsn_verified_context_destroy_v1 = () => { throw new Error('被替换入口不得使用'); };
    await f.wasm.callNoHandle('protected', [context]);
    const other = fixture(width);
    await assert.rejects(() => other.wasm.callNoHandle('protected', [context]), /cannot cross WASM instances/u);
    await assert.rejects(() => context.destroy(), { code: -9 });
    await f.wasm.callNoHandle('protected', [context]);
    await Promise.all([context.destroy(), context.destroy()]); await context.destroy();
    assert.equal(f.calls.filter((value) => value === 'destroy').length, 2);
    await assert.rejects(() => f.wasm.callNoHandle('protected', [context]), /already destroyed/u);
    assert.equal(f.live.size, 0);
  });
}

test('verified Context拒绝非32字节token和非法generation，错误输出不构造Context且清理arena', async () => {
  const f = fixture(4);
  for (const index of [0, 1, 2]) for (const value of [new Uint8Array(31), new Uint8Array(33), []]) {
    const args = [f.token, f.owner, f.token, 7n]; args[index] = value;
    await assert.rejects(() => f.wasm.bindVerifiedContext(...args), TypeError);
  }
  for (const value of [7, -1n, 1n << 64n]) await assert.rejects(() => f.wasm.bindVerifiedContext(f.token, f.owner, f.token, value));
  assert.deepEqual(f.calls, []); assert.equal(f.live.size, 0);
  for (const options of [{ bindStatus: -9 }, { zeroOutput: true }]) {
    const rejected = fixture(4, options);
    await assert.rejects(() => rejected.wasm.bindVerifiedContext(rejected.token, rejected.owner, rejected.token, 7n));
    assert.equal(rejected.live.size, 0); assert.deepEqual(rejected.calls, ['bind']);
  }
});

test('verified bind遵守实例owner终态，已借入Context在teardown后仍可释放', async () => {
  const f = fixture(4), context = await f.wasm.bindVerifiedContext(f.token, f.owner, f.token, 7n);
  await f.wasm.teardown();
  await assert.rejects(() => f.wasm.bindVerifiedContext(f.token, f.owner, f.token, 7n), { code: -4 });
  await context.destroy(); assert.equal(f.live.size, 0); assert.deepEqual(f.calls, ['bind', 'cleanup', 'destroy']);
});

test('verified bind 与 destroy 在释放线性内存前清零 32 字节敏感 token 槽位', async () => {
  const heap = new Uint8Array(8192), view = new DataView(heap.buffer), wipedAtFree = [];
  const owner = new Uint8Array(32).fill(0x22), authority = new Uint8Array(32).fill(0x11), grant = new Uint8Array(32).fill(0x33);
  const zero32 = new Uint8Array(32);
  let next = 128, tokenPtrs = [], destroyOwnerPtr = 0;
  const instance = {
    HEAPU8: heap, ptrSize: 4,
    ofsn_alloc(length) { const ptr = next; next += Number(length) + 8; return ptr; },
    ofsn_free(ptr) {
      if (tokenPtrs.includes(ptr) || ptr === destroyOwnerPtr) {
        wipedAtFree.push({ ptr, bytes: heap.slice(ptr, ptr + 32) });
      }
    },
    ofsn_status_name_get() { return 8; }, ofsn_status_message_get() { return 8; },
    ofsn_verified_context_bind_v1(a, _al, o, _ol, g, _gl, _generation, slot) {
      tokenPtrs = [a, o, g];
      view.setUint32(slot, 777, true);
      return 0;
    },
    ofsn_verified_context_destroy_v1(o, _ol, slot) {
      destroyOwnerPtr = o;
      view.setUint32(slot, 0, true);
      return 0;
    },
  };
  const wasm = new OfslWasmModule('mock', instance);
  const context = await wasm.bindVerifiedContext(authority, owner, grant, 7n);
  assert.equal(wipedAtFree.length, 3);
  for (const entry of wipedAtFree) assert.deepEqual(entry.bytes, zero32);
  await context.destroy();
  assert.equal(wipedAtFree.length, 4);
  assert.deepEqual(wipedAtFree[3].bytes, zero32);
});
