import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { buildOwnerDispatchDescriptors, serve } from './check-ofstd-wasm-chromium.mjs';
import { createBrowserOwnerDispatch } from './ofstdBrowserOwnerDispatch.mjs';

const root = resolve(import.meta.dirname, '../..');
const idl = JSON.parse(readFileSync(resolve(root, 'ofsl/idl/execution/execution.json'), 'utf8'));
const resourceTypes = Object.fromEntries(Object.entries(idl.types).filter(([, type]) => type.kind === 'resource'));
const descriptors = buildOwnerDispatchDescriptors('execution', idl);

test('当前 IDL 的 register、Future.create 和 dispose 必须机械保留静态工厂与实例接收者', () => {
  const byName = new Map(descriptors.map((item) => [item.functionName, item]));
  assert.equal(byName.get('callbackRegister').mode, 'static');
  assert.equal(byName.get('taskGetFuture').mode, 'static');
  assert.equal(byName.get('callbackRegister').resultResourceType, 'Callback');
  assert.equal(byName.get('callbackUnregister').destroyResourceType, 'Callback');
  assert.deepEqual([byName.get('executorShutdown').mode, byName.get('executorShutdown').publicMethod], ['instance', 'close']);
});

function prepareDispatch() {
  const events = [];
  class Callback {
    static register(callback) { events.push('register'); return new Callback(callback); }
    constructor(callback) { this.callback = callback; }
    dispose() { events.push('callback-dispose'); }
  }
  class Future {
    static create(task) { events.push(['future-create', task]); return new Future(); }
    dispose() { events.push('future-dispose'); }
  }
  const selected = ['callbackRegister', 'callbackUnregister', 'taskGetFuture', 'futureDestroy'];
  const unit = { name: 'execution', resourceTypes, ownerDescriptors: descriptors.filter((item) => selected.includes(item.functionName)) };
  return { events, Callback, dispatch: createBrowserOwnerDispatch(unit, { Callback, Future }) };
}

test('浏览器调度执行真实 IDL 方法顺序，并按依赖逆序释放所有返回资源', async () => {
  const { dispatch, events, Callback } = prepareDispatch();
  const callback = await dispatch.invoke('callbackRegister', [(kind) => kind + 1]);
  assert.ok(callback instanceof Callback);
  assert.equal(callback.callback(7), 8);
  const task = {};
  await dispatch.invoke('taskGetFuture', [task]);
  await dispatch.destroy();
  assert.deepEqual(events, ['register', ['future-create', task], 'future-dispose', 'callback-dispose']);
  await assert.rejects(() => dispatch.invoke('callbackRegister', [() => {}]), /已销毁/u);
});

test('显式 dispose 不重复释放，空接收者保留 -4 错误，缺 owner 不回退聚合 SDK', async () => {
  const { dispatch, events } = prepareDispatch();
  const callback = await dispatch.invoke('callbackRegister', [() => {}]);
  await assert.rejects(() => dispatch.invoke('callbackUnregister', [null]), (error) => error.code === -4);
  await dispatch.invoke('callbackUnregister', [callback]);
  await dispatch.destroy();
  assert.deepEqual(events, ['register', 'callback-dispose']);
  assert.throws(() => createBrowserOwnerDispatch({ name: 'execution', resourceTypes, ownerDescriptors: descriptors }, {}), /owner 方法缺失/u);
});

test('资源释放失败必须传播，不能吞掉错误制造 browser GREEN', async () => {
  const unit = { name: 'execution', resourceTypes, ownerDescriptors: descriptors.filter((item) => ['callbackRegister', 'callbackUnregister'].includes(item.functionName)) };
  class Callback {
    static register() { return new Callback(); }
    dispose() { throw new Error('真实释放失败'); }
  }
  const dispatch = createBrowserOwnerDispatch(unit, { Callback });
  await dispatch.invoke('callbackRegister', [() => {}]);
  await assert.rejects(() => dispatch.destroy(), /真实释放失败/u);
  class InvalidCallback {
    static register() { return new InvalidCallback(); }
    dispose() { throw Object.assign(new Error('资源未初始化'), { code: -4 }); }
  }
  const invalid = createBrowserOwnerDispatch(unit, { Callback: InvalidCallback });
  await invalid.invoke('callbackRegister', [() => {}]);
  await assert.rejects(() => invalid.destroy(), (error) => error.code === -4);
});

test('候选页面只加载当前 owner harness，并配置全部 unit WASM URL', () => {
  const response = { writeHead() {}, end(body) { this.body = String(body); } };
  serve({ method: 'GET', url: '/__ofstd.html' }, response, { deliveryRoot: resolve(root, 'temp/fixture') });
  assert.match(response.body, /executeBrowserGate/u);
  assert.doesNotMatch(response.body, /createBrowserFoundation|new module\.Foundation|createOwnerFacade/u);
  const harness = readFileSync(resolve(import.meta.dirname, 'ofstdBrowserHarness.mjs'), 'utf8');
  assert.match(harness, /configureOfslRuntime\(\{ moduleUrls/u);
  assert.doesNotMatch(harness, /new List\(|safeClose|\.catch\(\(\) => \{\}\)/u);
});
