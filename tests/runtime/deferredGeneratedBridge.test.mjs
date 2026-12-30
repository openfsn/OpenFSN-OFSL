// @aiep ofsl-cross-module-plan-0006-canonical-context-c-abi-cutover#feature/consumer-migration
import assert from 'node:assert/strict';
import vm from 'node:vm';
import test from 'node:test';
import ts from 'typescript';

import { buildDeferredOperationModel, buildDeferredOperationSdkProjection } from '../../scripts/generator/lib/deferred-operation-model.mjs';
import {
  DeferredCompletionStore,
  DeferredOperationState,
  DeferredStatus,
  OfslWasmModule,
} from '@openfsn/ofsl-runtime';
import { runDeferred } from '@openfsn/ofsl-runtime/deferredRuntime';

const MODEL = buildDeferredOperationModel({
  moduleName: 'deferred_fixture',
  functionName: 'resolve',
  cSymbol: 'ofsn_deferred_fixture_resolve',
});
const PROJECTION = buildDeferredOperationSdkProjection({ model: MODEL, moduleName: 'deferred_fixture' });
const REQUEST = new TextEncoder().encode('{"source":"你好","target":"en"}');
const RESPONSE = new TextEncoder().encode('{"text":"hello"}');
const SCOPE = Object.freeze({ ownerToken: 11n, generation: 7n, requestToken: 1n, causalToken: 2n });

test('真实 OfslWasmModule mock 必须按 canonical UTF-8 JSON bytes 完成 start 与 take', async () => {
  const mock = createMockExports();
  const wasm = new OfslWasmModule('deferred_fixture', mock.instance);
  const operation = await wasm.callNoHandle(MODEL.symbols.start, [REQUEST], { kind: 'resource' });
  const result = await wasm.callBytesVector(MODEL.symbols.take, operation, []);

  assert.deepEqual([...result], [...RESPONSE]);
  assert.deepEqual(mock.observed.request, [...REQUEST]);
  assert.deepEqual(mock.observed.response, [...RESPONSE]);
});

test('生成 TS wrapper 必须通过真实 OfslWasmModule 以合法 ABI carrier 传递 CallbackScope 与响应 bytes', async () => {
  const mock = createMockExports();
  const wasm = new OfslWasmModule('deferred_fixture', mock.instance);
  const operation = await wasm.callNoHandle(MODEL.symbols.start, [REQUEST], { kind: 'resource' });
  const DeferredOperation = loadGeneratedOperationClass();
  const wrapper = DeferredOperation.createInternal(wasm, operation);

  await assert.doesNotReject(() => wrapper.complete(SCOPE, RESPONSE, 0));
  assert.equal(mock.observed.completeStatus, 0);
  assert.deepEqual(mock.observed.completeScope, [11n, 7n, 1n, 2n]);
  assert.deepEqual(mock.observed.completeBytes, [...RESPONSE]);
});

test('生成 TS wrapper 的 requestTake 必须走 runtime 支持的扁平 ABI，不得把结构化输出伪装成 json scalar', async () => {
  const mock = createMockExports();
  const wasm = new OfslWasmModule('deferred_fixture', mock.instance);
  const operation = await wasm.callNoHandle(MODEL.symbols.start, [REQUEST], { kind: 'resource' });
  const DeferredOperation = loadGeneratedOperationClass();
  const wrapper = DeferredOperation.createInternal(wasm, operation);

  const scope = await wrapper.requestTake();
  assert.deepEqual([...scope.requestBytes], [...REQUEST]);
  assert.deepEqual([scope.ownerToken, scope.generation, scope.requestToken, scope.causalToken], [11n, 7n, 1n, 2n]);
});

test('生成 TS wrapper 的 take 必须携带合法空输入 carrier 并返回 canonical bytes', async () => {
  const mock = createMockExports();
  const wasm = new OfslWasmModule('deferred_fixture', mock.instance);
  const operation = await wasm.callNoHandle(MODEL.symbols.start, [REQUEST], { kind: 'resource' });
  const DeferredOperation = loadGeneratedOperationClass();
  const wrapper = DeferredOperation.createInternal(wasm, operation);

  await assert.doesNotReject(() => wrapper.take());
});

test('memory64 的 deferred request 首轮探测必须使用 0n 空指针与 0n 容量', async () => {
  const heap = new Uint8Array(64 * 1024);
  const view = new DataView(heap.buffer);
  let nextPointer = 64;
  const nullArguments = [];
  const instance = {
    ptrSize: 8,
    HEAPU8: heap,
    ofsn_alloc: (size) => {
      const pointer = nextPointer;
      nextPointer += Math.max(Number(size), 1) + 8;
      return pointer;
    },
    ofsn_free: () => {},
    [MODEL.symbols.requestTake]: function requestTake(operation, outputPointer, capacity, lengthPointer, ownerPointer, generationPointer, requestPointer, causalPointer) {
      assert.equal(operation, 0x200n);
      nullArguments.push([outputPointer, capacity]);
      view.setBigUint64(Number(lengthPointer), 0n, true);
      view.setBigUint64(Number(ownerPointer), 11n, true);
      view.setBigUint64(Number(generationPointer), 7n, true);
      view.setBigUint64(Number(requestPointer), 1n, true);
      view.setBigUint64(Number(causalPointer), 2n, true);
      return 0;
    },
  };
  const wasm = new OfslWasmModule('deferred_fixture', instance);

  await wasm.callDeferredRequestTake(MODEL.symbols.requestTake, 0x200n);
  assert.deepEqual(nullArguments[0], [0n, 0n]);
});

test('memory64 的 buffer 首轮探测必须使用 0n 空指针与 0n 容量', async () => {
  const heap = new Uint8Array(64 * 1024);
  const view = new DataView(heap.buffer);
  let nextPointer = 64;
  const nullArguments = [];
  const output = new TextEncoder().encode('ok');
  const instance = {
    ptrSize: 8,
    HEAPU8: heap,
    ofsn_alloc: (size) => {
      const pointer = nextPointer;
      nextPointer += Math.max(Number(size), 1) + 8;
      return pointer;
    },
    ofsn_free: () => {},
    take: function take(operation, outputPointer, capacity, lengthPointer) {
      assert.equal(operation, 0x200n);
      view.setBigUint64(Number(lengthPointer), BigInt(output.byteLength), true);
      if (outputPointer === 0n || outputPointer === 0) {
        nullArguments.push([outputPointer, capacity]);
        return 0;
      }
      heap.set(output, Number(outputPointer));
      return 0;
    },
  };
  const wasm = new OfslWasmModule('deferred_fixture', instance);

  const result = await wasm.callBytesVector('take', 0x200n, []);
  assert.deepEqual([...result], [...output]);
  assert.deepEqual(nullArguments, [[0n, 0n]]);
});

test('runDeferred 使用已注册 dispatcher，且 timeout 覆盖 dispatcher 并在迟到完成后不再 complete', { timeout: 1000 }, async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 0 });
  const calls = [];
  let settleDispatcher;
  let notifyDispatcherReady;
  const dispatcherReady = new Promise((resolve) => { notifyDispatcherReady = resolve; });
  const wasm = createDeferredRuntimeStub(calls, () => new Promise((resolve) => {
    settleDispatcher = resolve;
    notifyDispatcherReady();
  }));
  wasm.registerDeferredDispatcher(wasm.dispatcher);

  const pending = wasm.runDeferred({ startExportName: 'resolve_start', inputs: [REQUEST], timeoutMs: 10 });
  const settled = pending.then(() => 'resolved', (error) => error);
  await dispatcherReady;
  t.mock.timers.tick(10);
  const outcome = await settled;

  assert.equal(outcome.code, -7);
  assert.deepEqual(calls.filter((name) => name === 'resolve_cancel' || name === 'resolve_destroy'), [
    'resolve_cancel',
    'resolve_destroy',
  ]);

  settleDispatcher(RESPONSE);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(calls.includes('resolve_complete'), false);
});

test('runDeferred 对 Core start 的 immediate-ready 结果直接 poll/take，不要求宿主 dispatcher', async () => {
  const calls = [];
  const finalValue = new TextEncoder().encode('core-final');
  const wasm = {
    async callNoHandle(name) {
      calls.push(name);
      if (name === 'resolve_start') return 9n;
      if (name === 'resolve_poll') return { state: 1 };
      throw new Error(`unexpected C ABI call: ${name}`);
    },
    async callBytesVector(name, operation) {
      calls.push(name);
      assert.equal(operation, 9n);
      return finalValue;
    },
    async destroyHandle(name, operation) {
      calls.push(name);
      assert.equal(operation, 9n);
    },
  };

  const result = await runDeferred(wasm, { startExportName: 'resolve_start' });

  assert.deepEqual([...result], [...finalValue]);
  assert.deepEqual(calls, ['resolve_start', 'resolve_poll', 'resolve_take', 'resolve_destroy']);
});

test('runDeferred 保留 dispatcher rejection，并执行 cancel/destroy', async () => {
  const calls = [];
  const failure = new Error('dispatcher failed');
  const wasm = createDeferredRuntimeStub(calls, () => Promise.reject(failure));

  await assert.rejects(
    wasm.runDeferred({ startExportName: 'resolve_start', inputs: [REQUEST], dispatcher: wasm.dispatcher }),
    (error) => error === failure,
  );
  assert.deepEqual(calls.filter((name) => name === 'resolve_cancel' || name === 'resolve_destroy'), [
    'resolve_cancel',
    'resolve_destroy',
  ]);
});

test('同 key 的两个 waiter，销毁一方不得破坏另一方的交付', () => {
  const store = new DeferredCompletionStore({ ownerToken: 'generated-owner', generation: 3 });
  const first = store.begin('same-key', null, REQUEST);
  const second = store.begin('same-key', null, REQUEST);

  assert.equal(first.status, DeferredStatus.OK);
  assert.equal(second.status, DeferredStatus.OK);
  assert.notEqual(first.waiter.waiterToken, second.waiter.waiterToken);
  assert.equal(first.request.requestToken, second.request.requestToken);

  assert.equal(store.destroy(first.waiter), DeferredStatus.OK);
  const takeScope = store.requestTake(second.request);
  assert.equal(takeScope.status, DeferredStatus.OK);
  assert.deepEqual([...takeScope.requestBytes], [...REQUEST]);
  assert.equal(store.complete(takeScope.scope, RESPONSE), DeferredStatus.OK);
  const result = store.take(second.waiter);
  assert.equal(result.status, DeferredStatus.OK);
  assert.equal(result.state, DeferredOperationState.CONSUMED);
  assert.deepEqual([...result.value], [...RESPONSE]);
});

function loadGeneratedOperationClass() {
  const source = `${PROJECTION.tsWrapperCode}\nglobalThis.__GeneratedDeferredOperation = ${PROJECTION.className};`;
  const transpiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.None,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText;
  const sandbox = {};
  vm.runInNewContext(transpiled, sandbox);
  return sandbox.__GeneratedDeferredOperation;
}

function createMockExports() {
  const heap = new Uint8Array(64 * 1024);
  const view = new DataView(heap.buffer);
  let nextPointer = 64;
  const operation = 0x200;
  const observed = {
    request: null,
    response: null,
    completeScope: null,
    completeBytes: null,
    completeStatus: null,
  };
  const alloc = (size) => {
    const pointer = nextPointer;
    nextPointer += Math.max(Number(size), 1) + 8;
    return pointer;
  };
  const instance = {
    HEAPU8: heap,
    ofsn_alloc: alloc,
    ofsn_free: () => {},
    [MODEL.symbols.start]: (requestPointer, requestLength, outOperation) => {
      observed.request = [...heap.slice(Number(requestPointer), Number(requestPointer) + Number(requestLength))];
      view.setUint32(Number(outOperation), operation, true);
      return 0;
    },
    [MODEL.symbols.take]: (handle, outPointer, capacity, lengthPointer) => {
      assert.equal(Number(handle), operation);
      view.setBigUint64(Number(lengthPointer), BigInt(RESPONSE.byteLength), true);
      if (Number(capacity) === 0) return 0;
      heap.set(RESPONSE, Number(outPointer));
      observed.response = [...RESPONSE];
      return 0;
    },
    [MODEL.symbols.requestTake]: (handle, outputPointer, capacity, lengthPointer, ownerPointer, generationPointer, requestPointer, causalPointer) => {
      assert.equal(Number(handle), operation);
      view.setBigUint64(Number(lengthPointer), BigInt(REQUEST.byteLength), true);
      view.setBigUint64(Number(ownerPointer), 11n, true);
      view.setBigUint64(Number(generationPointer), 7n, true);
      view.setBigUint64(Number(requestPointer), 1n, true);
      view.setBigUint64(Number(causalPointer), 2n, true);
      if (Number(capacity) < REQUEST.byteLength) return -3;
      heap.set(REQUEST, Number(outputPointer));
      return 0;
    },
    [MODEL.symbols.complete]: (handle, owner, generation, requestToken, causalToken, outputPointer, outputLength, status) => {
      assert.equal(Number(handle), operation);
      observed.completeScope = [BigInt(owner), BigInt(generation), BigInt(requestToken), BigInt(causalToken)];
      observed.completeBytes = [...heap.slice(Number(outputPointer), Number(outputPointer) + Number(outputLength))];
      observed.completeStatus = Number(status);
      return 0;
    },
    [MODEL.symbols.poll]: (_handle, outState) => {
      view.setInt32(Number(outState), 1, true);
      return 0;
    },
    [MODEL.symbols.cancel]: () => 0,
    [MODEL.symbols.destroy]: () => 0,
  };
  return { instance, observed };
}

function createDeferredRuntimeStub(calls, dispatcher) {
  const scope = { ownerToken: 11n, generation: 7n, requestToken: 1n, causalToken: 2n };
  let isCompleted = false;
  return {
    deferredDispatcher: dispatcher,
    registerDeferredDispatcher(value) {
      this.deferredDispatcher = value;
      this.dispatcher = value;
      return this;
    },
    async runDeferred(options) {
      return runDeferred(this, options, (code, name, message) => Object.assign(new Error(message), { code, name }));
    },
    async callNoHandle(name) {
      calls.push(name);
      if (name === 'resolve_start') return 1n;
      if (name === 'resolve_poll') return { state: isCompleted ? 1 : 0 };
      if (name === 'resolve_complete') isCompleted = true;
      return undefined;
    },
    async callDeferredRequestTake() {
      return { scope, requestBytes: REQUEST };
    },
    async callBytesVector() {
      calls.push('resolve_take');
      return RESPONSE;
    },
    async destroyHandle(name) {
      calls.push(name);
    },
    dispatcher,
  };
}
