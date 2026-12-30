import assert from 'node:assert/strict';
import test from 'node:test';

import { runDeferred } from '@openfsn/ofsl-runtime/deferredRuntime';

const REQUEST = new Uint8Array([1, 2, 3]);
const RESPONSE = new Uint8Array([4, 5, 6]);

for (const settleBeforeLateJoin of [false, true]) {
  test(`同 key waiter 延后加入时只 dispatch 一次（${settleBeforeLateJoin ? '回调先 settle' : '回调仍 pending'}）`, {
    timeout: 5_000,
  }, async () => {
    const harness = createSharedWaiterHarness();
    const first = runDeferred(harness.wasm, {
      startExportName: 'resolve_start',
      inputs: [REQUEST],
      dispatcher: harness.dispatcher,
      timeoutMs: 30,
    }).then(
      (value) => ({ status: 'fulfilled', value }),
      (error) => ({ status: 'rejected', error }),
    );
    const second = runDeferred(harness.wasm, {
      startExportName: 'resolve_start',
      inputs: [REQUEST],
      dispatcher: harness.dispatcher,
      timeoutMs: 3_000,
    });

    try {
      await harness.dispatcherStarted;
      await harness.secondRequestTakeCaptured;
      const firstResult = await first;

      assert.equal(firstResult.status, 'rejected');
      assert.equal(firstResult.error?.name, 'OFSN_ERR_BUSY', '首个 waiter 超时应返回 BUSY');
      assert.equal(harness.core.state, 'pending', '取消首个 waiter 后 Core operation 仍应 pending');
      assert.equal(harness.core.waiters.size, 1, 'Core 中应只保留第二 waiter');

      if (settleBeforeLateJoin) {
        harness.releaseDispatcher();
        await harness.dispatcherSettled;
        await new Promise((resolve) => setImmediate(resolve));
        assert.equal(harness.core.state, 'pending', '尚未加入 Runtime 的 waiter 存活时不能提前 complete');
        harness.dispatcherResponse.fill(9);
      }

      harness.releaseSecondRequestTake();
      await new Promise((resolve) => setImmediate(resolve));
      assert.equal(harness.dispatchCount, 1, '第二 waiter late join 不得重放 dispatcher');

      if (!settleBeforeLateJoin) harness.releaseDispatcher();
      assert.deepEqual([...await second], [...RESPONSE], '第二 waiter 应从共享 operation 取得原结果');
      assert.equal(harness.dispatchCount, 1, '同一 Core operation 只能 dispatch 一次');
      assert.equal(harness.sideEffectCount, 1, '回调副作用只能发生一次');
      assert.equal(harness.completeCount, 1, 'Core complete 只能调用一次');
    } finally {
      harness.releaseDispatcher();
      harness.releaseSecondRequestTake();
      await Promise.allSettled([first, second]);
    }
  });
}

test('第二个候选超时后仍保留第三个同 scope waiter', { timeout: 5_000 }, async () => {
  const harness = createSharedWaiterHarness();
  const first = runDeferred(harness.wasm, {
    startExportName: 'resolve_start',
    inputs: [REQUEST],
    dispatcher: harness.dispatcher,
    timeoutMs: 30,
  }).catch((error) => error);
  const second = runDeferred(harness.wasm, {
    startExportName: 'resolve_start',
    inputs: [REQUEST],
    dispatcher: harness.dispatcher,
    timeoutMs: 150,
  }).catch((error) => error);
  let third;

  try {
    await harness.dispatcherStarted;
    await harness.requestTakeCaptured(2);
    const firstError = await first;
    assert.equal(firstError?.name, 'OFSN_ERR_BUSY', '首 waiter 应按自身 deadline 超时');
    assert.equal(harness.core.state, 'pending');
    assert.equal(harness.core.waiters.size, 1, '第二 waiter 仍保持 Core operation pending');

    third = runDeferred(harness.wasm, {
      startExportName: 'resolve_start',
      inputs: [REQUEST],
      dispatcher: harness.dispatcher,
      timeoutMs: 3_000,
    });
    await harness.requestTakeCaptured(3);
    assert.equal(harness.core.waiters.size, 2, '第三 start 必须加入仍 pending 的同一 Core operation');

    harness.releaseDispatcher();
    await harness.dispatcherSettled;
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(harness.core.state, 'pending', '无已 join 的 Runtime participant 时只能缓存 dispatcher 结果');
    harness.dispatcherResponse.fill(9);

    const secondError = await second;
    assert.equal(secondError?.name, 'OFSN_ERR_BUSY', '第二候选也应只结束自己的等待');
    assert.equal(harness.core.state, 'pending');
    assert.equal(harness.core.waiters.size, 1, '第三 waiter 存活时不能丢弃共享完成结果');

    harness.releaseRequestTake(3);
    assert.deepEqual([...await third], [...RESPONSE], '第三 late join 应接手仍 pending 的 Core operation');
    assert.equal(harness.dispatchCount, 1);
    assert.equal(harness.sideEffectCount, 1);
    assert.equal(harness.completeCount, 1);
  } finally {
    harness.releaseDispatcher();
    harness.releaseRequestTake(2);
    harness.releaseRequestTake(3);
    await Promise.allSettled([first, second, ...(third ? [third] : [])]);
  }
});

function createSharedWaiterHarness() {
  const core = { state: 'pending', waiters: new Set(), result: null };
  const scope = { ownerToken: 1n, generation: 1n, requestToken: 1n, causalToken: 1n };
  const dispatcherResponse = new Uint8Array(RESPONSE);
  let nextHandle = 1;
  let requestTakeCount = 0;
  let dispatchCount = 0;
  let sideEffectCount = 0;
  let completeCount = 0;
  let releaseDispatcher;
  let releaseSecondRequestTake;
  let notifyDispatcherStarted;
  let notifyDispatcherSettled;
  let notifySecondRequestTakeCaptured;
  let notifyThirdRequestTakeCaptured;
  const dispatcherGate = new Promise((resolve) => { releaseDispatcher = resolve; });
  const secondRequestTakeGate = new Promise((resolve) => { releaseSecondRequestTake = resolve; });
  let releaseThirdRequestTake;
  const thirdRequestTakeGate = new Promise((resolve) => { releaseThirdRequestTake = resolve; });
  const dispatcherStarted = new Promise((resolve) => { notifyDispatcherStarted = resolve; });
  const dispatcherSettled = new Promise((resolve) => { notifyDispatcherSettled = resolve; });
  const secondRequestTakeCaptured = new Promise((resolve) => { notifySecondRequestTakeCaptured = resolve; });
  const thirdRequestTakeCaptured = new Promise((resolve) => { notifyThirdRequestTakeCaptured = resolve; });
  const wasm = {
    async callNoHandle(name, args) {
      if (name === 'resolve_start') {
        const operation = { id: nextHandle++, active: true };
        core.waiters.add(operation);
        return operation;
      }
      if (name === 'resolve_poll') return { state: core.state === 'pending' ? 0 : 1 };
      if (name === 'resolve_complete') {
        const [operation, ownerToken, generation, requestToken, causalToken, output] = args;
        assert.equal(operation.active, true, 'complete 必须使用仍存活的 waiter handle');
        assert.deepEqual([ownerToken, generation, requestToken, causalToken], [1n, 1n, 1n, 1n]);
        assert.equal(core.state, 'pending', 'Core 只能完成一次');
        core.state = 'ready';
        core.result = output;
        completeCount += 1;
        return;
      }
      if (name === 'resolve_cancel') {
        removeWaiter(args[0]);
        return;
      }
      throw new Error(`不支持的 Core 调用：${name}`);
    },
    async callDeferredRequestTake() {
      requestTakeCount += 1;
      if (core.state !== 'pending') {
        throw Object.assign(new Error('Core operation 已进入终态'), { name: 'OFSN_ERR_INVALID_ARG' });
      }
      const request = { scope, requestBytes: REQUEST };
      if (requestTakeCount === 2) {
        notifySecondRequestTakeCaptured();
        await secondRequestTakeGate;
      } else if (requestTakeCount === 3) {
        notifyThirdRequestTakeCaptured();
        await thirdRequestTakeGate;
      }
      return request;
    },
    async callBytesVector(_name, operation) {
      assert.equal(operation.active, true, 'take 必须使用仍存活的 waiter handle');
      assert.equal(core.state, 'ready');
      return core.result;
    },
    async destroyHandle(_name, operation) {
      removeWaiter(operation);
    },
  };
  const dispatcher = async () => {
    dispatchCount += 1;
    sideEffectCount += 1;
    if (dispatchCount === 1) {
      notifyDispatcherStarted();
      await dispatcherGate;
      notifyDispatcherSettled();
    }
    return dispatcherResponse;
  };

  return {
    wasm,
    core,
    dispatcher,
    dispatcherResponse,
    get dispatchCount() { return dispatchCount; },
    get sideEffectCount() { return sideEffectCount; },
    get completeCount() { return completeCount; },
    dispatcherStarted,
    dispatcherSettled,
    secondRequestTakeCaptured,
    releaseDispatcher,
    releaseSecondRequestTake,
    requestTakeCaptured(callIndex) {
      if (callIndex === 2) return secondRequestTakeCaptured;
      if (callIndex === 3) return thirdRequestTakeCaptured;
      throw new Error(`未知 request_take 次数：${callIndex}`);
    },
    releaseRequestTake(callIndex) {
      if (callIndex === 2) releaseSecondRequestTake();
      else if (callIndex === 3) releaseThirdRequestTake();
      else throw new Error(`未知 request_take 次数：${callIndex}`);
    },
  };

  function removeWaiter(operation) {
    if (!operation?.active) return;
    operation.active = false;
    core.waiters.delete(operation);
    if (core.waiters.size === 0 && core.state === 'pending') core.state = 'cancelled';
  }
}
