// Runtime mock 单元测试：覆盖 WASM 句柄、缓冲区、内存边界、JSON 编码与状态错误映射。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  OFSLError,
  OfslContext,
  OfslWasmModule,
  MemoryArena,
  loadOfslWasm,
  configureOfslRuntime,
} from '@openfsn/ofsl-runtime';
import './ofslCanonicalJsonCases.mjs';
import { registerContextLifecycleTests } from './ofslContextLifecycleCases.mjs';

const OFSN_OK = 0;
const OFSN_ERR_BUFFER_TOO_SMALL = -3;



// 指针形态由参数控制，status 文本使用静态地址。
function makeMockInstance({ ptr64 = false, heapKind = 'heapu8', allocFails = false, contextDestroyFailures = 0 } = {}) {
  const buffer = new ArrayBuffer(8192);
  const heap = new Uint8Array(buffer);
  const view = new DataView(buffer);
  const activeContextHandles = new Set();
  const contextReleaseCounts = new Map();
  let contextDestroyCalls = 0;
  let optionalNullTakeCalls = 0;
  let optionalAbsentFirstLengthTakeCalls = 0;
  let remainingContextDestroyFailures = contextDestroyFailures;
  const encoder = new TextEncoder();
  heap.set(encoder.encode('OFSN_MOCK_ERR'), 1);
  heap.set(encoder.encode('mock error'), 16);
  let next = 64;
  const asPtr = (value) => (ptr64 ? BigInt(value) : value);

  const writePtr = (slot, value) => {
    if (ptr64) {
      view.setBigUint64(Number(slot), BigInt(value), true);
    } else {
      view.setUint32(Number(slot), Number(value), true);
    }
  };

  const ofsn_alloc = (size) => {
    const bytes = Number(size);
    if (allocFails) return asPtr(0);
    if (bytes === 0) return asPtr(0);
    const ptr = next;
    next += bytes;
    return asPtr(ptr);
  };
  const ofsn_free = (_ptr) => asPtr(0);
  const ofsn_status_name_get = () => asPtr(1);
  const ofsn_status_message_get = () => asPtr(16);

  // 资源生命周期：create 把非空句柄回填 out slot 并返回 OK；destroy 返回 OK。
  const ofsn_mock_create = (slot) => {
    writePtr(slot, 0x1234);
    return OFSN_OK;
  };
  const ofsn_mock_create_null = (slot) => {
    writePtr(slot, 0);
    return OFSN_OK;
  };
  const ofsn_mock_create_err = () => 5;
  const ofsn_mock_destroy = () => OFSN_OK;
  const ofsn_mock_destroy_err = () => 7;

  // 字节回显：两段式协商——out=0 探长度，否则写回输入字节。
  const ofsn_mock_echo = (_handle, inPtr, inLen, outPtr, _outCap, lenPtr) => {
    const length = Number(inLen);
    if (Number(outPtr) === 0) {
      view.setBigUint64(Number(lenPtr), BigInt(length), true);
      return OFSN_OK;
    }
    heap.copyWithin(Number(outPtr), Number(inPtr), Number(inPtr) + length);
    view.setBigUint64(Number(lenPtr), BigInt(length), true);
    return OFSN_OK;
  };

  // 双 bytes 入参 / bool 返回：按 C ABI 将 int32_t 布尔结果写入 out_value。
  const ofsn_mock_equal = (_handle, leftPtr, leftLen, rightPtr, rightLen, outPtr) => {
    const leftLength = Number(leftLen);
    const rightLength = Number(rightLen);
    let equal = leftLength === rightLength;
    for (let index = 0; equal && index < leftLength; index += 1) {
      equal = heap[Number(leftPtr) + index] === heap[Number(rightPtr) + index];
    }
    view.setInt32(Number(outPtr), equal ? 1 : 0, true);
    return OFSN_OK;
  };

  // 双 bytes 入参 / int64 返回：返回 leftLen - rightLen，覆盖有符号 64 位 out 参数。
  const ofsn_mock_diff_i64 = (_handle, _leftPtr, leftLen, _rightPtr, rightLen, outPtr) => {
    view.setBigInt64(Number(outPtr), BigInt(Number(leftLen) - Number(rightLen)), true);
    return OFSN_OK;
  };

  // 双 bytes 入参 / uint64 返回：返回长度和，覆盖无符号 64 位 out 参数。
  const ofsn_mock_total_u64 = (_handle, _leftPtr, leftLen, _rightPtr, rightLen, outPtr) => {
    view.setBigUint64(Number(outPtr), BigInt(Number(leftLen) + Number(rightLen)), true);
    return OFSN_OK;
  };

  // 双 bytes 入参 / UTF-8 JSON 返回：两阶段输出 canonical JSON 文本，覆盖复合类型 P13 边界。
  const ofsn_mock_summary_json = (_handle, _leftPtr, leftLen, _rightPtr, rightLen, outPtr, outCap, lenPtr) => {
    const payload = encoder.encode(`{"leftLen":${Number(leftLen)},"rightLen":${Number(rightLen)}}`);
    view.setBigUint64(Number(lenPtr), BigInt(payload.byteLength), true);
    if (Number(outPtr) === 0) return OFSN_OK;
    if (Number(outCap) < payload.byteLength) return OFSN_ERR_BUFFER_TOO_SMALL;
    heap.set(payload, Number(outPtr));
    return OFSN_OK;
  };

  // optional UTF-8 JSON 返回：present=0 也须完成第二次 take，消费空结果。
  const ofsn_mock_optional_summary_null = (_handle, _leftPtr, _leftLen, _rightPtr, _rightLen, outPtr, _outCap, lenPtr, presentPtr) => {
    if (Number(presentPtr) === 0) return 11;
    view.setInt32(Number(presentPtr), 0, true);
    if (Number(lenPtr) !== 0) view.setBigUint64(Number(lenPtr), 0n, true);
    if (Number(outPtr) !== 0) optionalNullTakeCalls += 1;
    return OFSN_OK;
  };

  const ofsn_mock_optional_summary_absent_with_length = (_handle, _leftPtr, _leftLen,
    _rightPtr, _rightLen, outPtr, _outCap, lenPtr, presentPtr) => {
    view.setInt32(Number(presentPtr), 0, true);
    view.setBigUint64(Number(lenPtr), Number(outPtr) === 0 ? 0n : 1n, true);
    return OFSN_OK;
  };

  const ofsn_mock_optional_summary_absent_first_length = (_handle, _leftPtr, _leftLen,
    _rightPtr, _rightLen, outPtr, _outCap, lenPtr, presentPtr) => {
    view.setInt32(Number(presentPtr), 0, true);
    if (Number(outPtr) === 0) view.setBigUint64(Number(lenPtr), 1n, true);
    else {
      optionalAbsentFirstLengthTakeCalls += 1;
      view.setBigUint64(Number(lenPtr), 0n, true);
    }
    return OFSN_OK;
  };

  let optionalPresentFlipCalls = 0;
  const ofsn_mock_optional_summary_present_flips_absent_after_retry = (_handle, _leftPtr, _leftLen,
    _rightPtr, _rightLen, outPtr, outCap, lenPtr, presentPtr) => {
    if (Number(outPtr) === 0) {
      view.setInt32(Number(presentPtr), 1, true);
      view.setBigUint64(Number(lenPtr), 1n, true);
      return OFSN_OK;
    }
    optionalPresentFlipCalls += 1;
    if (optionalPresentFlipCalls === 1) {
      view.setInt32(Number(presentPtr), 1, true);
      view.setBigUint64(Number(lenPtr), 2n, true);
      return OFSN_ERR_BUFFER_TOO_SMALL;
    }
    view.setInt32(Number(presentPtr), 0, true);
    view.setBigUint64(Number(lenPtr), 0n, true);
    return Number(outCap) >= 2 ? OFSN_OK : OFSN_ERR_BUFFER_TOO_SMALL;
  };

  const ofsn_mock_optional_summary_value = (_handle, _leftPtr, leftLen, _rightPtr, rightLen, outPtr, outCap, lenPtr, presentPtr) => {
    if (Number(presentPtr) === 0) return 11;
    const payload = encoder.encode(`{"leftLen":${Number(leftLen)},"rightLen":${Number(rightLen)}}`);
    view.setInt32(Number(presentPtr), 1, true);
    view.setBigUint64(Number(lenPtr), BigInt(payload.byteLength), true);
    if (Number(outPtr) === 0) return OFSN_OK;
    if (Number(outCap) < payload.byteLength) return OFSN_ERR_BUFFER_TOO_SMALL;
    heap.set(payload, Number(outPtr));
    return OFSN_OK;
  };

  const ofsn_mock_optional_summary_invalid_present = (_handle, _leftPtr, _leftLen, _rightPtr, _rightLen, _outPtr, _outCap, lenPtr, presentPtr) => {
    view.setInt32(Number(presentPtr), 2, true);
    view.setBigUint64(Number(lenPtr), 0n, true);
    return OFSN_OK;
  };

  // 双 bytes 入参 / string 返回：返回不含 NUL 的 UTF-8 字节，覆盖顶层 string 两阶段协议。
  const ofsn_mock_label_string = (_handle, _leftPtr, leftLen, _rightPtr, rightLen, outPtr, outCap, lenPtr) => {
    const payload = encoder.encode(`left=${Number(leftLen)};right=${Number(rightLen)}`);
    view.setBigUint64(Number(lenPtr), BigInt(payload.byteLength), true);
    if (Number(outPtr) === 0) return OFSN_OK;
    if (Number(outCap) < payload.byteLength) return OFSN_ERR_BUFFER_TOO_SMALL;
    heap.set(payload, Number(outPtr));
    return OFSN_OK;
  };

  // 先报 BUFFER_TOO_SMALL 抬高所需长度，重试一次后成功（覆盖重分配重试分支）。
  let growCalls = 0;
  const ofsn_mock_grow = (_handle, inPtr, inLen, outPtr, _outCap, lenPtr) => {
    const length = Number(inLen);
    if (Number(outPtr) === 0) {
      view.setBigUint64(Number(lenPtr), BigInt(length), true);
      return OFSN_OK;
    }
    growCalls += 1;
    if (growCalls === 1) {
      view.setBigUint64(Number(lenPtr), BigInt(length + 8), true);
      return OFSN_ERR_BUFFER_TOO_SMALL;
    }
    heap.copyWithin(Number(outPtr), Number(inPtr), Number(inPtr) + length);
    view.setBigUint64(Number(lenPtr), BigInt(length), true);
    return OFSN_OK;
  };

  // ofsn_call_fail：sizing 段直接返回错误码，覆盖 callBytes 首段失败分支。
  const ofsn_mock_fail = () => 9;

  const ofsn_context_create_from_json = (_payloadPtr, _payloadLen, slot) => {
    const handle = 0x3456;
    activeContextHandles.add(handle);
    writePtr(slot, handle);
    return OFSN_OK;
  };
  const ofsn_context_destroy = (handle) => {
    const normalizedHandle = Number(handle);
    contextDestroyCalls += 1;
    if (normalizedHandle === 0xdead) return 5;
    if (remainingContextDestroyFailures > 0) {
      remainingContextDestroyFailures -= 1;
      return 5;
    }
    if (!activeContextHandles.delete(normalizedHandle)) return 5;
    contextReleaseCounts.set(normalizedHandle, (contextReleaseCounts.get(normalizedHandle) ?? 0) + 1);
    return OFSN_OK;
  };
  const contextTestState = {
    isActive(handle) {
      return activeContextHandles.has(Number(handle));
    },
    releaseCount(handle) {
      return contextReleaseCounts.get(Number(handle)) ?? 0;
    },
    get destroyCalls() {
      return contextDestroyCalls;
    },
  };

  const ofsn_mock_nohandle_void = () => OFSN_OK;
  const ofsn_mock_protected_void = (context) => Number(context) === 0x3456 ? OFSN_OK : 5;
  const ofsn_mock_nohandle_resource = (outPtr) => {
    writePtr(outPtr, 0x4567);
    return OFSN_OK;
  };
  const ofsn_mock_nohandle_bool = (outPtr) => {
    view.setInt32(Number(outPtr), 1, true);
    return OFSN_OK;
  };
  const ofsn_mock_nohandle_optional_bool = (outPtr, presentPtr) => {
    view.setInt32(Number(outPtr), 1, true);
    view.setInt32(Number(presentPtr), 0, true);
    return OFSN_OK;
  };
  const ofsn_mock_nohandle_u64 = (outPtr) => {
    view.setBigUint64(Number(outPtr), 42n, true);
    return OFSN_OK;
  };
  const ofsn_mock_nohandle_outputs = (flagPtr, countPtr) => {
    view.setInt32(Number(flagPtr), 1, true);
    view.setBigUint64(Number(countPtr), 9n, true);
    return OFSN_OK;
  };
  const noHandleText = encoder.encode('runtime-v2');
  const ofsn_mock_nohandle_string = (outPtr, outCap, lenPtr) => {
    view.setBigUint64(Number(lenPtr), BigInt(noHandleText.byteLength), true);
    if (Number(outPtr) === 0) return OFSN_OK;
    if (Number(outCap) < noHandleText.byteLength) return OFSN_ERR_BUFFER_TOO_SMALL;
    heap.set(noHandleText, Number(outPtr));
    return OFSN_OK;
  };
  const ofsn_mock_nohandle_optional_string = (_outPtr, _outCap, lenPtr, presentPtr) => {
    view.setInt32(Number(presentPtr), 0, true);
    view.setBigUint64(Number(lenPtr), 0n, true);
    return OFSN_OK;
  };
  const ofsn_mock_copyback = (ptr, length) => {
    for (let index = 0; index < Number(length); index += 1) heap[Number(ptr) + index] += 1;
    return OFSN_OK;
  };
  let removedCallback = null;
  const addFunction = (callback, signature) => {
    assert.equal(typeof callback, 'function');
    assert.equal(signature, 'vii');
    return 77;
  };
  const removeFunction = (pointer) => {
    removedCallback = Number(pointer);
  };

  const exports = {
    // 故意混用带/不带下划线前缀，覆盖 getExport 两个候选名分支。
    _ofsn_alloc: ofsn_alloc,
    ofsn_free,
    _ofsn_status_name_get: ofsn_status_name_get,
    ofsn_status_message_get,
    ofsn_mock_create,
    ofsn_mock_create_null,
    ofsn_mock_create_err,
    ofsn_mock_destroy,
    ofsn_mock_destroy_err,
    ofsn_mock_echo,
    ofsn_mock_equal,
    ofsn_mock_diff_i64,
    ofsn_mock_total_u64,
    ofsn_mock_summary_json,
    ofsn_mock_optional_summary_null,
    ofsn_mock_optional_summary_absent_with_length,
    ofsn_mock_optional_summary_absent_first_length,
    ofsn_mock_optional_summary_present_flips_absent_after_retry,
    ofsn_mock_optional_summary_value,
    ofsn_mock_optional_summary_invalid_present,
    ofsn_mock_label_string,
    ofsn_mock_grow,
    ofsn_mock_fail,
    ofsn_context_create_from_json,
    ofsn_context_destroy,
    ofsn_mock_nohandle_void,
    ofsn_mock_protected_void,
    ofsn_mock_nohandle_resource,
    ofsn_mock_nohandle_bool,
    ofsn_mock_nohandle_optional_bool,
    ofsn_mock_nohandle_u64,
    ofsn_mock_nohandle_outputs,
    ofsn_mock_nohandle_string,
    ofsn_mock_nohandle_optional_string,
    ofsn_mock_copyback,
    addFunction,
    removeFunction,
  };

  if (heapKind === 'memory') {
    // 原生 WebAssembly 实例形态：导出函数与线性内存统一挂在 instance.exports 下。
    const base = { exports: { ...exports, memory: { buffer } }, contextTestState,
      get optionalNullTakeCalls() { return optionalNullTakeCalls; },
      get optionalAbsentFirstLengthTakeCalls() { return optionalAbsentFirstLengthTakeCalls; } };
    if (ptr64) base.MEMORY64 = true;
    return base;
  }
  // Emscripten 实例形态：导出函数为顶层属性，线性内存以 HEAPU8 暴露。
  const base = { ...exports, HEAPU8: heap, contextTestState,
    get removedCallback() { return removedCallback; },
    get optionalNullTakeCalls() { return optionalNullTakeCalls; },
    get optionalAbsentFirstLengthTakeCalls() { return optionalAbsentFirstLengthTakeCalls; } };
  if (ptr64) base.MEMORY64 = true;
  return base;
}

test('OFSLError 携带 module / code / name 且数值码归一为 number', () => {
  const error = new OFSLError('crypto', '-1001', 'OFSN_CRYPTO_ERR_INVALID_CIPHERTEXT', 'invalid');
  assert.equal(error instanceof Error, true);
  assert.equal(error.module, 'crypto');
  assert.equal(error.code, -1001);
  assert.equal(error.name, 'OFSN_CRYPTO_ERR_INVALID_CIPHERTEXT');
  assert.equal(error.message, 'invalid');
});

test('configureOfslRuntime 校验 resolveModuleUrl 类型并接受 moduleUrls 映射', () => {
  assert.throws(() => configureOfslRuntime({ resolveModuleUrl: 'nope' }), TypeError);
  configureOfslRuntime({
    resolveModuleUrl: (name) => `https://example.test/${name}.js`,
    moduleUrls: { mock: 'https://example.test/mock.js' },
  });
  // 复位 resolveModuleUrl，避免影响后续按需解析（注入显式实例的用例不依赖它）。
  configureOfslRuntime({ resolveModuleUrl: () => new URL('https://example.test/reset.js') });
});

test('loadOfslWasm 拒绝非法模块名（fail-fast，不做隐式修复）', async () => {
  await assert.rejects(() => loadOfslWasm('Bad Name'), TypeError);
  await assert.rejects(() => loadOfslWasm('1leading'), TypeError);
});

test('loadOfslWasm 经 options.instance 注入实例并跑通句柄生命周期与字节往返', async () => {
  const instance = makeMockInstance();
  const wasm = await loadOfslWasm('mock', { instance, noCache: true });
  assert.equal(wasm instanceof OfslWasmModule, true);
  assert.equal(wasm.ptrSize, 4);

  const handle = await wasm.createHandle('ofsn_mock_create');
  const input = new Uint8Array([1, 2, 3, 127, 255]);
  const echoed = await wasm.callBytes('ofsn_mock_echo', handle, input);
  assert.deepEqual([...echoed], [...input]);

  // 空输入：两段式协商返回零长结果。
  const empty = await wasm.callBytes('ofsn_mock_echo', handle, new Uint8Array());
  assert.equal(empty.byteLength, 0);

  // BUFFER_TOO_SMALL：首次取数据报缓冲区不足，按新长度重分配重试后成功。
  const grown = await wasm.callBytes('ofsn_mock_grow', handle, input);
  assert.deepEqual([...grown], [...input]);

  await wasm.destroyHandle('ofsn_mock_destroy', handle);
});

test('loadOfslWasm 经 options.moduleFactory 注入工厂并暴露 exports 代理', async () => {
  const instance = makeMockInstance({ heapKind: 'memory' });
  const wasm = await loadOfslWasm('mock', { moduleFactory: () => instance });
  // exports 代理按名透传；非字符串属性返回 undefined。
  assert.equal(typeof wasm.exports.ofsn_free, 'function');
  assert.equal(wasm.exports[Symbol('x')], undefined);
  // heapKind=memory 走 memory.buffer 分支。
  assert.equal(wasm.heapU8 instanceof Uint8Array, true);
});

test('callback bridge 校验注册参数、复制输入、分配输出并释放函数指针', async () => {
  const instance = makeMockInstance();
  const wasm = await loadOfslWasm('mock', { instance, noCache: true });
  assert.throws(() => wasm.registerCallbackFunction('not-a-function', 'vii'), TypeError);
  assert.equal(wasm.registerCallbackFunction(() => {}, 'vii'), 77);
  wasm.unregisterCallbackFunction(0);
  wasm.unregisterCallbackFunction(77);
  assert.equal(instance.removedCallback, 77);

  assert.deepEqual([...wasm.copyCallbackInput(0, 0)], []);
  wasm.heapU8.set([3, 4, 5], 32);
  assert.deepEqual([...wasm.copyCallbackInput(32, 3)], [3, 4, 5]);
  assert.equal(wasm.allocateCallbackOutput(new Uint8Array()), 0);
  assert.throws(() => wasm.allocateCallbackOutput([1]), TypeError);
  const outputPtr = wasm.allocateCallbackOutput(new Uint8Array([7, 8]));
  assert.deepEqual([...wasm.heapU8.slice(outputPtr, outputPtr + 2)], [7, 8]);

  wasm.writeCallbackPointer(40, 0x1234);
  wasm.writeCallbackInt32(48, -7);
  wasm.writeCallbackUint64(56, 99n);
  assert.equal(wasm.dataView.getUint32(40, true), 0x1234);
  assert.equal(wasm.dataView.getInt32(48, true), -7);
  assert.equal(wasm.dataView.getBigUint64(56, true), 99n);
});

registerContextLifecycleTests({ makeMockInstance });

test('callNoHandle 覆盖 void/resource/scalar/optional/buffer/多输出与 copy-back ABI', async () => {
  const wasm = await loadOfslWasm('mock', { instance: makeMockInstance(), noCache: true });
  assert.equal(await wasm.callNoHandle('ofsn_mock_nohandle_void'), undefined);
  assert.equal(Number(await wasm.callNoHandle('ofsn_mock_nohandle_resource', [], 'resource')), 0x4567);
  assert.equal(await wasm.callNoHandle('ofsn_mock_nohandle_bool', [], 'bool'), true);
  assert.equal(
    await wasm.callNoHandle('ofsn_mock_nohandle_optional_bool', [], { kind: 'optional_bool' }),
    null,
  );
  assert.equal(await wasm.callNoHandle('ofsn_mock_nohandle_u64', [], 'uint64'), 42n);
  assert.deepEqual(
    await wasm.callNoHandle('ofsn_mock_nohandle_outputs', [], {
      outputs: [
        { name: 'enabled', kind: 'bool' },
        { name: 'count', kind: 'uint64' },
      ],
    }),
    { enabled: true, count: 9n },
  );
  assert.equal(await wasm.callNoHandle('ofsn_mock_nohandle_string', [], 'string'), 'runtime-v2');
  assert.equal(
    await wasm.callNoHandle('ofsn_mock_nohandle_optional_string', [], { kind: 'optional_string' }),
    null,
  );

  const mutable = new Uint8Array([1, 2, 3]);
  await wasm.callNoHandle('ofsn_mock_copyback', [mutable], 'void', { copyBackInputs: 0 });
  assert.deepEqual([...mutable], [2, 3, 4]);
  await assert.rejects(() => wasm.callNoHandle('ofsn_mock_nohandle_void', 'bad'), TypeError);
  await assert.rejects(() => wasm.callNoHandle('ofsn_mock_nohandle_void', [{}]), TypeError);
  await assert.rejects(
    () => wasm.callNoHandle('ofsn_mock_nohandle_void', [1], 'void', { copyBackInputs: 0 }),
    /copyBackInputs/,
  );
  await assert.rejects(() => wasm.callNoHandle('ofsn_mock_nohandle_void', [], 'unsupported'), /unsupported result kind/);
});

test('ptr64 实例走 8 字节指针读路径', async () => {
  const instance = makeMockInstance({ ptr64: true });
  const wasm = await loadOfslWasm('mock', { instance, noCache: true });
  assert.equal(wasm.ptrSize, 8);
  const handle = await wasm.createHandle('ofsn_mock_create');
  assert.equal(Number(handle), 0x1234);
});

test('createHandle 对空句柄与非 OK 状态分别抛错', async () => {
  const instance = makeMockInstance();
  const wasm = await loadOfslWasm('mock', { instance, noCache: true });
  await assert.rejects(() => wasm.createHandle('ofsn_mock_create_null'), OFSLError);
  await assert.rejects(() => wasm.createHandle('ofsn_mock_create_err'), (error) => {
    assert.equal(error instanceof OFSLError, true);
    assert.equal(error.code, 5);
    assert.equal(error.name, 'OFSN_MOCK_ERR');
    return true;
  });
});

test('destroyHandle 与 callBytes 在非 OK 状态下抛 OFSLError', async () => {
  const instance = makeMockInstance();
  const wasm = await loadOfslWasm('mock', { instance, noCache: true });
  const handle = await wasm.createHandle('ofsn_mock_create');
  await assert.rejects(() => wasm.destroyHandle('ofsn_mock_destroy_err', handle), OFSLError);
  await assert.rejects(() => wasm.callBytes('ofsn_mock_fail', handle, new Uint8Array([1])), OFSLError);
});

test('callBool 支持多个 Uint8Array 入参并返回布尔 out_value', async () => {
  const instance = makeMockInstance();
  const wasm = await loadOfslWasm('mock', { instance, noCache: true });
  const handle = await wasm.createHandle('ofsn_mock_create');
  assert.equal(
    await wasm.callBool('ofsn_mock_equal', handle, [
      new Uint8Array([1, 2, 3]),
      new Uint8Array([1, 2, 3]),
    ]),
    true,
  );
  assert.equal(
    await wasm.callBool('ofsn_mock_equal', handle, [
      new Uint8Array([1, 2, 3]),
      new Uint8Array([1, 2, 4]),
    ]),
    false,
  );
  assert.equal(
    await wasm.callBool('ofsn_mock_equal', handle, [
      new Uint8Array(),
      new Uint8Array(),
    ]),
    true,
  );
});

test('callI64 支持多个 Uint8Array 入参并按 signed 参数返回 bigint', async () => {
  const instance = makeMockInstance();
  const wasm = await loadOfslWasm('mock', { instance, noCache: true });
  const handle = await wasm.createHandle('ofsn_mock_create');
  assert.equal(
    await wasm.callI64('ofsn_mock_diff_i64', handle, [
      new Uint8Array([1]),
      new Uint8Array([1, 2, 3]),
    ]),
    -2n,
  );
  assert.equal(
    await wasm.callI64('ofsn_mock_total_u64', handle, [
      new Uint8Array([1, 2]),
      new Uint8Array([1, 2, 3]),
    ], false),
    5n,
  );
});

test('callBytesVector 与 callJson 支持多 Uint8Array 入参和 UTF-8 JSON 返回', async () => {
  const instance = makeMockInstance();
  const wasm = await loadOfslWasm('mock', { instance, noCache: true });
  const handle = await wasm.createHandle('ofsn_mock_create');
  const raw = await wasm.callBytesVector('ofsn_mock_summary_json', handle, [
    new Uint8Array([1, 2]),
    new Uint8Array([3, 4, 5]),
  ]);
  assert.equal(new TextDecoder().decode(raw), '{"leftLen":2,"rightLen":3}');
  assert.deepEqual(
    await wasm.callJson('ofsn_mock_summary_json', handle, [
      new Uint8Array([1, 2]),
      new Uint8Array([3, 4, 5]),
    ]),
    { leftLen: 2, rightLen: 3 },
  );
});

test('callOptionalBytesVector 与 callOptionalJson 消费 present=0/1 的两阶段 optional buffer 返回', async () => {
  const instance = makeMockInstance();
  const wasm = await loadOfslWasm('mock', { instance, noCache: true });
  const handle = await wasm.createHandle('ofsn_mock_create');
  const inputs = [
    new Uint8Array([1, 2]),
    new Uint8Array([3, 4, 5]),
  ];

  assert.equal(await wasm.callOptionalBytesVector('ofsn_mock_optional_summary_null', handle, inputs), null);
  assert.equal(instance.optionalNullTakeCalls, 1, 'present=0 必须执行第二次 take 消费空结果');
  assert.equal(await wasm.callOptionalJson('ofsn_mock_optional_summary_null', handle, inputs), null);
  assert.equal(instance.optionalNullTakeCalls, 2);
  assert.deepEqual(
    [...await wasm.callOptionalBytesVector('ofsn_mock_optional_summary_value', handle, inputs)],
    [...new TextEncoder().encode('{"leftLen":2,"rightLen":3}')],
  );
  assert.deepEqual(
    await wasm.callOptionalJson('ofsn_mock_optional_summary_value', handle, inputs),
    { leftLen: 2, rightLen: 3 },
  );
  await assert.rejects(
    () => wasm.callOptionalBytesVector('ofsn_mock_optional_summary_invalid_present', handle, inputs),
    /out_present must be 0 or 1/,
  );
  await assert.rejects(
    () => wasm.callOptionalBytesVector('ofsn_mock_optional_summary_absent_with_length', handle, inputs),
    OFSLError,
  );
  await assert.rejects(
    () => wasm.callOptionalBytesVector('ofsn_mock_optional_summary_absent_first_length', handle, inputs),
    OFSLError,
  );
  assert.equal(instance.optionalAbsentFirstLengthTakeCalls, 0,
    '首次 absent probe 的非零长度必须在消费前作为内部不一致拒绝');
  await assert.rejects(
    () => wasm.callOptionalBytesVector('ofsn_mock_optional_summary_present_flips_absent_after_retry', handle, inputs),
    OFSLError,
  );
});

test('callString 支持多 Uint8Array 入参和 UTF-8 string 返回', async () => {
  const instance = makeMockInstance();
  const wasm = await loadOfslWasm('mock', { instance, noCache: true });
  const handle = await wasm.createHandle('ofsn_mock_create');
  assert.equal(
    await wasm.callString('ofsn_mock_label_string', handle, [
      new Uint8Array([1, 2]),
      new Uint8Array([3, 4, 5]),
    ]),
    'left=2;right=3',
  );
});

test('callBytes 拒绝非 Uint8Array 输入', async () => {
  const instance = makeMockInstance();
  const wasm = await loadOfslWasm('mock', { instance, noCache: true });
  const handle = await wasm.createHandle('ofsn_mock_create');
  await assert.rejects(() => wasm.callBytes('ofsn_mock_echo', handle, [1, 2, 3]), TypeError);
});

test('callBool 拒绝非 Uint8Array[] 输入并透传状态错误', async () => {
  const instance = makeMockInstance();
  const wasm = await loadOfslWasm('mock', { instance, noCache: true });
  const handle = await wasm.createHandle('ofsn_mock_create');
  await assert.rejects(() => wasm.callBool('ofsn_mock_equal', handle, new Uint8Array([1])), TypeError);
  await assert.rejects(() => wasm.callBool('ofsn_mock_equal', handle, [[1], new Uint8Array([1])]), TypeError);
  await assert.rejects(() => wasm.callBool('ofsn_mock_fail', handle, [new Uint8Array([1])]), OFSLError);
});

test('callI64 拒绝非 Uint8Array[] 输入并透传状态错误', async () => {
  const instance = makeMockInstance();
  const wasm = await loadOfslWasm('mock', { instance, noCache: true });
  const handle = await wasm.createHandle('ofsn_mock_create');
  await assert.rejects(() => wasm.callI64('ofsn_mock_diff_i64', handle, new Uint8Array([1])), TypeError);
  await assert.rejects(() => wasm.callI64('ofsn_mock_diff_i64', handle, [[1], new Uint8Array([1])]), TypeError);
  await assert.rejects(() => wasm.callI64('ofsn_mock_fail', handle, [new Uint8Array([1])]), OFSLError);
});

test('callJson 拒绝非 Uint8Array[] 输入并透传状态错误', async () => {
  const instance = makeMockInstance();
  const wasm = await loadOfslWasm('mock', { instance, noCache: true });
  const handle = await wasm.createHandle('ofsn_mock_create');
  await assert.rejects(() => wasm.callJson('ofsn_mock_summary_json', handle, new Uint8Array([1])), TypeError);
  await assert.rejects(() => wasm.callJson('ofsn_mock_summary_json', handle, [[1], new Uint8Array([1])]), TypeError);
  await assert.rejects(() => wasm.callJson('ofsn_mock_fail', handle, [new Uint8Array([1])]), OFSLError);
});

test('callString 拒绝非 Uint8Array[] 输入并透传状态错误', async () => {
  const instance = makeMockInstance();
  const wasm = await loadOfslWasm('mock', { instance, noCache: true });
  const handle = await wasm.createHandle('ofsn_mock_create');
  await assert.rejects(() => wasm.callString('ofsn_mock_label_string', handle, new Uint8Array([1])), TypeError);
  await assert.rejects(() => wasm.callString('ofsn_mock_label_string', handle, [[1], new Uint8Array([1])]), TypeError);
  await assert.rejects(() => wasm.callString('ofsn_mock_fail', handle, [new Uint8Array([1])]), OFSLError);
});

test('getExport 找不到导出时 fail-fast', async () => {
  const instance = makeMockInstance();
  const wasm = await loadOfslWasm('mock', { instance, noCache: true });
  assert.throws(() => wasm.getExport('ofsn_missing'), /does not export ofsn_missing/);
});

test('MemoryArena 边界：非法长度、bigint 越界与 uint64 收窄越界均 fail-fast', async () => {
  const instance = makeMockInstance();
  const wasm = await loadOfslWasm('mock', { instance, noCache: true });
  const overflow = BigInt(Number.MAX_SAFE_INTEGER) + 1n;

  wasm.call((mem) => {
    assert.throws(() => mem.alloc(-1), RangeError);
    assert.throws(() => mem.alloc(1.5), RangeError);
    assert.throws(() => mem.alloc(overflow), RangeError);
    assert.throws(() => mem.write(overflow, new Uint8Array([1])), RangeError);

    // 0 长度读写为安全空操作。
    assert.equal(mem.read(0, 0).byteLength, 0);
    mem.write(0, new Uint8Array());

    // 写入并按 uint64 读回；越界收窄抛 RangeError。
    const ptr = mem.alloc(8);
    new DataView(wasm.heapU8.buffer).setBigUint64(ptr, overflow, true);
    assert.equal(mem.readU64(ptr), overflow);
    assert.throws(() => mem.readU64AsSafeNumber(ptr), RangeError);
    new DataView(wasm.heapU8.buffer).setInt32(ptr, -12, true);
    assert.equal(mem.readI32(ptr), -12);
    new DataView(wasm.heapU8.buffer).setBigInt64(ptr, -12n, true);
    assert.equal(mem.readI64(ptr), -12n);
    // readPtr 越界（ptr64）保留 bigint：此处 ptrSize=4，仅验证 number 读路径。
    assert.equal(typeof mem.readPtr(ptr), 'number');

    // free 未登记指针为安全空操作。
    mem.free(999999);
    return null;
  });
});

test('MemoryArena memory64 保真传递 bigint 指针、缺少或越界 byteLength 必须 fail-closed 且 wasm32 小指针不回归', async () => {
  const maxSafePointer = BigInt(Number.MAX_SAFE_INTEGER);
  const allocatedPointers = [maxSafePointer + 2n, maxSafePointer + 4n];
  const freedPointers = [];
  let allocationIndex = 0;
  const missingByteLengthHeap = {
    set() {},
    slice() {
      return Uint8Array.from([7, 8]);
    },
  };
  const memory64Wasm = {
    moduleName: 'memory64-mock',
    heapU8: missingByteLengthHeap,
    getExport(name) {
      if (name === 'ofsn_alloc') {
        return (size) => {
          assert.equal(typeof size, 'bigint');
          return allocatedPointers[allocationIndex++];
        };
      }
      if (name === 'ofsn_free') {
        return (pointer) => {
          assert.equal(typeof pointer, 'bigint');
          freedPointers.push(pointer);
          return 0;
        };
      }
      throw new Error(`unexpected memory64 export ${name}`);
    },
    toError() {
      return new Error('memory64 allocation failed');
    },
  };
  const memory64Arena = new MemoryArena(memory64Wasm);
  const firstPointer = memory64Arena.alloc(2);
  assert.equal(firstPointer, allocatedPointers[0]);
  // 缺少有效 heap.byteLength 时必须立即 fail-closed 抛 RangeError。
  assert.throws(() => memory64Arena.write(firstPointer, new Uint8Array([1, 2])), RangeError);
  assert.throws(() => memory64Arena.read(firstPointer, 2), RangeError);
  memory64Arena.free(firstPointer);
  assert.deepEqual(freedPointers, [allocatedPointers[0]]);

  const secondPointer = memory64Arena.alloc(1);
  assert.equal(secondPointer, allocatedPointers[1]);
  memory64Arena.releaseAll();
  assert.deepEqual(freedPointers, allocatedPointers);

  // 具备合法 byteLength 时，安全范围 bigint 指针正常读写，越界 bigint 指针仍拒收。
  const boundedHeap = new Uint8Array(256);
  const boundedArena = new MemoryArena({
    moduleName: 'memory64-bounded',
    pointerWidth: 8,
    heapU8: boundedHeap,
    dataView: new DataView(boundedHeap.buffer),
    getExport: () => () => 0,
    toError: () => new Error('unexpected'),
  });
  boundedArena.write(64n, new Uint8Array([7, 8]));
  assert.deepEqual([...boundedArena.read(64n, 2)], [7, 8]);
  assert.throws(() => boundedArena.write(maxSafePointer + 2n, new Uint8Array([1])), RangeError);

  const wasm32 = await loadOfslWasm('mock', { instance: makeMockInstance(), noCache: true });
  const wasm32Pointer = wasm32.call((mem) => {
    const pointer = mem.alloc(2);
    mem.write(pointer, new Uint8Array([3, 4]));
    assert.deepEqual([...mem.read(pointer, 2)], [3, 4]);
    mem.free(pointer);
    return pointer;
  });
  assert.equal(typeof wasm32Pointer, 'number');
  assert.equal(wasm32Pointer, 64);
});

test('MemoryArena.alloc 在分配器返回空指针时按资源耗尽抛错', async () => {
  const instance = makeMockInstance({ allocFails: true });
  const wasm = await loadOfslWasm('mock', { instance, noCache: true });
  assert.throws(() => wasm.call((mem) => mem.alloc(16)), (error) => {
    assert.equal(error instanceof OFSLError, true);
    assert.equal(error.code, -6);
    return true;
  });
});

test('OfslWasmModule 构造对非法实例 fail-fast', () => {
  assert.throws(() => new OfslWasmModule('mock', {}), /Invalid OFSL WASM module instance/);
  // instance.instance.exports 形态归一为 .instance。
  const inner = { exports: { _ofsn_alloc() {}, ofsn_free() {} } };
  const wasm = new OfslWasmModule('mock', { instance: inner });
  assert.equal(wasm.instance, inner);
});

test('heapU8 在实例未暴露线性内存时抛错', () => {
  const wasm = new OfslWasmModule('mock', { exports: { x() {} } });
  assert.throws(() => wasm.heapU8, /does not expose linear memory/);
});

test('MemoryArena.releaseAll 在首个槽位 free 抛错后仍释放其余全部槽位再抛出首个异常', () => {
  const pointers = [100, 200, 300];
  const freedAttempts = [];
  const firstError = new Error('free-200-failed');
  const secondError = new Error('free-100-failed');
  let index = 0;
  const arena = new MemoryArena({
    moduleName: 'release-all-mock',
    heapU8: new Uint8Array(512),
    getExport(name) {
      if (name === 'ofsn_alloc') return () => pointers[index++];
      if (name === 'ofsn_free') {
        return (ptr) => {
          freedAttempts.push(ptr);
          if (ptr === 200) throw firstError;
          if (ptr === 100) throw secondError;
          return 0;
        };
      }
      throw new Error(`unexpected export ${name}`);
    },
    toError() {
      return new Error('unexpected toError');
    },
  });
  arena.alloc(8);
  arena.alloc(8);
  arena.alloc(8);
  assert.throws(() => arena.releaseAll(), (error) => error === firstError);
  assert.deepEqual(freedAttempts, [300, 200, 100]);
});
