import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';
import { configureOfslRuntime, loadOfslWasm, OfslWasmModule, OFSLError } from '@openfsn/ofsl-runtime';
import { parseSource } from '../../scripts/compiler/lib/parse-source.mjs';
import { buildSemanticModel } from '../../scripts/compiler/lib/build-semantic-model.mjs';
import { resolveTypes } from '../../scripts/compiler/lib/resolve-types.mjs';
import { emitIr } from '../../scripts/compiler/lib/emit-ir.mjs';
import { verifyIr } from '../../scripts/compiler/lib/verify-ir.mjs';
import { emitIdl } from '../../scripts/compiler/lib/emit-idl.mjs';
import { buildEmitContext } from '../../scripts/generator/lib/emit-context.mjs';
import { renderTemplate } from '../../scripts/generator/lib/template-renderer.mjs';
import { readJson } from '../../scripts/lib/ofsl-contract-utils.mjs';
import { resolveOfslPackagePlan } from '../../scripts/lib/ofsl-package-plan.mjs';

const PACKAGE_PLAN = (() => {
  const productConfig = readJson('openfsn.package.json');
  const config = structuredClone(productConfig);
  config.extensions['openfsn.ofsl'].options.native = { libraryGroups: [] };
  return resolveOfslPackagePlan({
    config,
    modulesRegistry: readJson('ofsl/registry/modules.json'),
    supportPackages: {
      runtime: readJson('packages/ofsl-runtime/package.json'),
      'consumer-kit': readJson('packages/ofsl-consumer-kit/package.json'),
    },
  });
})();

const SYNTHETIC_SAMPLE_DSL = `/**
 * 测试用 SampleResource 合成契约。
 *@ofsl.file.module ofsl.sample
 *@ofsl.file.idlModule sample
 *@ofsl.file.generated_core_anchor_namespace ofsl::sample
 *@ofsl.file.version 2.0.0
 */

/**
 *@ofsl.kind resource*@ofsl.lifecycle create=sampleResourceCreate destroy=sampleResourceDestroy ownerCleanup=sampleOwnerCleanup
 *@ofsl.action add*@ofsl.exposure portable_api*@ofsl.public_owner sample.SampleResource
 *@ofsl.resource_capability linearized*@ofsl.thread_safe false
 */
export interface SampleResource {}

/**
 *@ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
 */
export default abstract class Sample {
  /**
   *@ofsl.resource_result independent*@ofsl.action add*@ofsl.exposure portable_api*@ofsl.public_owner sample.SampleResource*@ofsl.public_subject sample_resource*@ofsl.public_verb create*@ofsl.c_symbol ofsn_sample_resource_create*@ofsl.public_method create*@ofsl.thread_safe false*@ofsl.requires []*@ofsl.authorization_route legacy_literal */
  abstract sampleResourceCreate(): SampleResource;

  /**
   *@ofsl.action add*@ofsl.exposure portable_api*@ofsl.public_owner sample.SampleResource*@ofsl.public_subject sample_resource*@ofsl.public_verb digest_hex*@ofsl.c_symbol ofsn_sample_resource_digest_hex*@ofsl.public_method readHex*@ofsl.thread_safe false*@ofsl.requires []*@ofsl.authorization_route legacy_literal */
  abstract sampleResourceReadHex(state: SampleResource): string;

  /**
   *@ofsl.action add*@ofsl.exposure native_runtime_abi*@ofsl.public_owner sample.SampleResource*@ofsl.public_subject sample_resource*@ofsl.public_verb destroy*@ofsl.c_symbol ofsn_sample_resource_destroy*@ofsl.public_method destroy*@ofsl.thread_safe false*@ofsl.requires []*@ofsl.authorization_route legacy_literal */
  abstract sampleResourceDestroy(state: SampleResource): void;

  /**
   *@ofsl.action add*@ofsl.exposure native_runtime_abi*@ofsl.public_owner sample.SampleResource*@ofsl.public_subject sample_owner*@ofsl.public_verb cleanup*@ofsl.c_symbol ofsn_sample_owner_cleanup*@ofsl.public_method ownerCleanup*@ofsl.thread_safe false*@ofsl.requires []*@ofsl.authorization_route legacy_literal */
  abstract sampleOwnerCleanup(): void;
}
`;

function buildSyntheticSampleIdl() {
  const failures = [];
  const semantic = resolveTypes(buildSemanticModel(parseSource(SYNTHETIC_SAMPLE_DSL, 'ofsl/dsl/modules/sample/sample.ofsl.ts', failures), failures), failures);
  const ir = emitIr(semantic, 'v2');
  verifyIr(ir, semantic, failures, 'v2');
  const idl = emitIdl(ir, failures, 'v2');
  assert.deepEqual(failures, []);
  return idl;
}

function generatedOwner(moduleName, ownerName, wasm, mutate = () => {}) {
  const registry = readJson('ofsl/registry/modules.json');
  const idl = moduleName === 'sample'
    ? buildSyntheticSampleIdl()
    : JSON.parse(readFileSync(new URL(`../../ofsl/idl/${moduleName}/${moduleName}.json`, import.meta.url), 'utf8'));
  const sdkSurface = moduleName === 'sample' ? 'Sample' : registry.modules[moduleName].sdkSurface;
  mutate(idl);
  const failures = [];
  const context = buildEmitContext({ idl, requestedModuleName: moduleName, sdkSurface,
    sdkTargetIds: ['ts', 'cpp_sdk'],
    deliveryProfile: moduleName === 'sample' ? 'test_fixture' : 'module',
    coreBinding: 'generated_core_anchor',
    packagePlan: PACKAGE_PLAN }, failures);
  const part = context.tsSdkOwnerParts.find((entry) => entry.owner === ownerName);
  const source = renderTemplate('generator/templates/ts_sdk/sdk-owner.ejs', { ...context, tsSdkOwnerPart: part }, failures);
  assert.deepEqual(failures, []);
  const generated = ts.transpileModule(source.replaceAll('import.meta.url', JSON.stringify(import.meta.url)), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exports = {};
  vm.runInNewContext(generated, { exports, require: () => ({ OFSLError, loadOfslWasm: async () => wasm }), TextEncoder, TextDecoder, Uint8Array, URL });
  return { owner: exports[part.className], context };
}

function fixture(moduleName = 'sample', cleanupStatus = 0) {
  const calls = [];
  const heap = new Uint8Array(65536);
  const view = new DataView(heap.buffer);
  const encoder = new TextEncoder();
  heap.set(encoder.encode('OFSN_ERR_NOT_INITIALIZED\0'), 8);
  heap.set(encoder.encode('测试生命周期错误\0'), 64);
  let next = 128;
  let live = 0;
  const instance = {
    HEAPU8: heap,
    ofsn_alloc(length) { const result = next; next += Number(length) + 8; return result; },
    ofsn_free() {},
    ofsn_status_name_get() { return 8; },
    ofsn_status_message_get() { return 64; },
    create(slot) { live += 1; view.setUint32(slot, live, true); calls.push('create'); return 0; },
    update() { calls.push('update'); return 0; },
    ofsn_context_create_from_json(_data, _length, slot) { view.setUint32(slot, 37, true); return 0; },
    ofsn_context_destroy() { calls.push('context-destroy'); return 0; },
    [`ofsn_${moduleName}_owner_cleanup`]() { calls.push(`cleanup:${live}`); live = 0; return cleanupStatus; },
  };
  return { instance, calls, get live() { return live; } };
}

test('公开 teardown 回收实例全部资源，重复及并发调用共用一个 promise，借入 Context 保留', async () => {
  const f = fixture();
  const wasm = await loadOfslWasm('sample', { instance: f.instance });
  const context = await wasm.createContext(['sample.use']);
  await wasm.callNoHandle('create', [], { kind: 'resource' });
  await wasm.callNoHandle('create', [], { kind: 'resource' });
  const first = wasm.teardown();
  assert.equal(wasm.teardown(), first);
  await first;
  await wasm.teardown();
  assert.equal(f.live, 0);
  assert.deepEqual(f.calls, ['create', 'create', 'cleanup:2']);
  await assert.rejects(() => wasm.callNoHandle('update'), { code: -4 });
  assert.deepEqual(f.calls, ['create', 'create', 'cleanup:2']);
  await context.destroy();
  assert.equal(f.calls.at(-1), 'context-destroy', '借入 Context 仍可由其持有者显式释放');
});

test('teardown 等待在途调用完成，closing 不准新调用，失败后永久 closed 且重复成功', async () => {
  const f = fixture('sample', -999);
  const wasm = new OfslWasmModule('sample', f.instance);
  let release;
  let began;
  const started = new Promise((resolve) => { began = resolve; });
  const operation = wasm.call(async () => {
    began();
    await new Promise((resolve) => { release = resolve; });
    return 23;
  });
  await started;
  const closed = wasm.teardown();
  assert.equal(wasm.teardown(), closed);
  await assert.rejects(() => wasm.callNoHandle('update'), { code: -4 });
  assert.deepEqual(f.calls, []);
  release();
  assert.equal(await operation, 23);
  await assert.rejects(() => closed, (error) => error instanceof OFSLError && error.code === -999);
  await wasm.teardown();
  await assert.rejects(() => wasm.createHandle('create'), { code: -4 });
  assert.deepEqual(f.calls, ['cleanup:0']);
});

test('并发 loader 共享实例 owner，teardown 使共享 consumer 失效但独立实例不受影响', async () => {
  let factories = 0;
  const created = [];
  configureOfslRuntime({ moduleFactories: { life_cache: async () => {
    factories += 1;
    await Promise.resolve();
    const f = fixture('life_cache'); created.push(f); return f.instance;
  } } });
  const [first, second] = await Promise.all([loadOfslWasm('life_cache'), loadOfslWasm('life_cache')]);
  assert.equal(first, second);
  assert.equal(factories, 1);
  const isolated = await loadOfslWasm('life_cache', { noCache: true });
  await first.callNoHandle('create', [], { kind: 'resource' });
  await isolated.callNoHandle('create', [], { kind: 'resource' });
  await first.teardown();
  await assert.rejects(() => second.callNoHandle('update'), { code: -4 });
  await isolated.callNoHandle('update');
  assert.equal(created[1].live, 1);
  const replacement = await loadOfslWasm('life_cache');
  assert.notEqual(replacement, first);
  await first.teardown();
  assert.equal(await loadOfslWasm('life_cache'), replacement);
  await isolated.teardown();
  await replacement.teardown();
});

test('同一底层实例的 constructor 与显式 loader 别名共用关闭状态，关闭后重包装不得复活', async () => {
  const f = fixture();
  f.instance.exports = {};
  const first = new OfslWasmModule('sample', f.instance);
  const second = new OfslWasmModule('sample', { instance: f.instance });
  const loaded = await loadOfslWasm('sample', { instance: f.instance });
  const independent = new OfslWasmModule('sample', fixture().instance);
  const closing = first.teardown();
  assert.equal(second.teardown(), closing, '同一底层实例必须共用关闭 Promise');
  assert.throws(() => second.call(() => assert.fail('closing 别名不得执行新调用')), { code: -4 });
  await assert.rejects(() => loaded.callNoHandle('update'), { code: -4 });
  await closing;
  const repackaged = new OfslWasmModule('sample', f.instance);
  const reloaded = await loadOfslWasm('sample', { instance: { instance: f.instance } });
  for (const alias of [first, second, loaded, repackaged, reloaded]) {
    assert.throws(() => alias.call(() => assert.fail('closed 别名不得复活')), { code: -4 });
    await alias.teardown();
  }
  assert.deepEqual(f.calls, ['cleanup:0'], '同一 Core cleanup 只能执行一次');
  assert.equal(independent.call(() => 23), 23, '不同底层实例仍可独立调用');
  await independent.teardown();
});

test('factory 返回同一底层实例时共享在途调用和缓存失效范围', async () => {
  const f = fixture('life_factory_alias');
  let returned = f.instance;
  const firstFactory = () => returned;
  const secondFactory = () => returned;
  configureOfslRuntime({ moduleFactories: { life_factory_alias: firstFactory } });
  const first = await loadOfslWasm('life_factory_alias');
  configureOfslRuntime({ moduleFactories: { life_factory_alias: secondFactory } });
  const second = await loadOfslWasm('life_factory_alias');
  const explicit = await loadOfslWasm('life_factory_alias', { moduleFactory: () => f.instance });
  let release;
  const operation = second.call(() => new Promise((resolve) => { release = () => resolve(37); }));
  let closed = false;
  const closing = first.teardown();
  const observed = closing.then(() => { closed = true; });
  await Promise.resolve();
  assert.equal(closed, false, '别名的在途调用必须阻止过早 cleanup');
  assert.deepEqual(f.calls, []);
  assert.throws(() => explicit.call(() => assert.fail('factory 别名不得在 closing 后调用')), { code: -4 });
  release();
  assert.equal(await operation, 37);
  await observed;
  assert.deepEqual(f.calls, ['cleanup:0']);
  const staleFactory = await loadOfslWasm('life_factory_alias');
  assert.throws(() => staleFactory.call(() => assert.fail('factory 不得复活已关闭实例')), { code: -4 });
  const fresh = fixture('life_factory_alias');
  returned = fresh.instance;
  const replacement = await loadOfslWasm('life_factory_alias');
  assert.equal(replacement.call(() => 41), 41, 'closed 返回值不得重新污染缓存');
  configureOfslRuntime({ moduleFactories: { life_factory_alias: firstFactory } });
  const firstKeyReloaded = await loadOfslWasm('life_factory_alias');
  assert.equal(firstKeyReloaded.call(() => 43), 43, '同 owner 的其他缓存键也必须失效');
  await first.teardown();
  assert.equal(await loadOfslWasm('life_factory_alias'), replacement);
  await replacement.teardown();
});

test('同一底层实例不能跨模块重绑，active 和 closed 均拒绝', async () => {
  const f = fixture();
  const wasm = new OfslWasmModule('sample', f.instance);
  for (const closed of [false, true]) {
    if (closed) await wasm.teardown();
    assert.throws(() => new OfslWasmModule('other_module', f.instance), TypeError);
    await assert.rejects(() => loadOfslWasm('other_module', { instance: f.instance }), TypeError);
    await assert.rejects(() => loadOfslWasm('other_module', { moduleFactory: () => f.instance }), TypeError);
  }
  assert.deepEqual(f.calls, ['cleanup:0']);
});

test('失败 loader 不保留 rejected cache，旧 pending 失败不移除新配置实例', async () => {
  let rejectOld;
  configureOfslRuntime({ moduleFactories: { life_retry: () => new Promise((_, reject) => { rejectOld = reject; }) } });
  const pending = loadOfslWasm('life_retry');
  await Promise.resolve();
  const good = fixture('life_retry');
  configureOfslRuntime({ moduleFactories: { life_retry: () => good.instance } });
  const current = await loadOfslWasm('life_retry');
  rejectOld(new Error('测试加载失败'));
  await assert.rejects(() => pending, (error) => error.code === 'OFSL_WASM_FACTORY_FAILED' && error.cause.message === '测试加载失败');
  assert.equal(await loadOfslWasm('life_retry'), current);
  await current.teardown();
});

test('同一 factory 首次加载失败后允许重试，无 cleanup 导出的单元仍能关闭', async () => {
  const f = fixture('life_no_cleanup');
  delete f.instance.ofsn_life_no_cleanup_owner_cleanup;
  let attempts = 0;
  configureOfslRuntime({ moduleFactories: { life_no_cleanup: () => {
    attempts += 1;
    if (attempts === 1) throw new Error('测试首次失败');
    return f.instance;
  } } });
  await assert.rejects(() => loadOfslWasm('life_no_cleanup'), (error) => error.code === 'OFSL_WASM_FACTORY_FAILED' && error.cause.message === '测试首次失败');
  const wasm = await loadOfslWasm('life_no_cleanup');
  assert.equal(attempts, 2);
  await wasm.teardown();
  assert.throws(() => wasm.call(() => assert.fail('关闭后不得执行 callback')), { code: -4 });
  assert.deepEqual(f.calls, []);
});

test('同栈回调启动 teardown 后，新业务调用仍须在本地拒绝', async () => {
  const f = fixture();
  const wasm = new OfslWasmModule('sample', f.instance);
  let closing;
  const rejected = wasm.call(() => {
    closing = wasm.teardown();
    assert.throws(() => wasm.call(() => assert.fail('不得重入新调用')), { code: -4 });
    return assert.rejects(() => wasm.callNoHandle('update'), { code: -4 });
  });
  await rejected;
  await closing;
  assert.deepEqual(f.calls, ['cleanup:0']);
});

function deferredFixture() {
  const f = fixture();
  const view = new DataView(f.instance.HEAPU8.buffer);
  let complete = false;
  Object.assign(f.instance, {
    resolve_start(_data, _length, slot) { view.setUint32(slot, 71, true); f.calls.push('start'); return 0; },
    resolve_poll(_operation, slot) { view.setInt32(slot, complete ? 1 : 0, true); return 0; },
    resolve_request_take(_operation, output, capacity, length, ...scope) {
      view.setBigUint64(length, 1n, true);
      for (const pointer of scope) view.setBigUint64(pointer, 1n, true);
      if (capacity > 0) f.instance.HEAPU8[output] = 9;
      return 0;
    },
    resolve_complete() { complete = true; f.calls.push('complete'); return 0; },
    resolve_take(_operation, output, capacity, length) {
      view.setBigUint64(length, 1n, true);
      if (capacity > 0) f.instance.HEAPU8[output] = 77;
      return 0;
    },
    resolve_destroy() { f.calls.push('destroy'); return 0; },
    resolve_cancel() { f.calls.push('cancel'); return 0; },
  });
  return f;
}

test('公开 deferred 调用在 closing 后完成原请求，随后 cleanup，不取消或重放', async () => {
  const f = deferredFixture();
  const wasm = new OfslWasmModule('sample', f.instance);
  let release;
  let ready;
  const started = new Promise((resolve) => { ready = resolve; });
  const operation = wasm.runDeferred({ startExportName: 'resolve_start', inputs: [new Uint8Array([9])], dispatcher: async () => {
    ready();
    return new Promise((resolve) => { release = () => resolve(new Uint8Array([42])); });
  } });
  await started;
  const closing = wasm.teardown();
  await assert.rejects(() => wasm.callNoHandle('update'), { code: -4 });
  release();
  assert.deepEqual(await operation, new Uint8Array([77]));
  await closing;
  assert.deepEqual(f.calls, ['start', 'complete', 'destroy', 'cleanup:0']);
});

test('deferred 超时的迟到 start 仍属于在途，先回收 operation 再结束 owner', async () => {
  const f = deferredFixture();
  let release;
  const delayed = new Promise((resolve) => { release = resolve; });
  class DelayedStart extends OfslWasmModule {
    async callNoHandle(name, inputs, result, options) {
      if (name === 'resolve_start') await delayed;
      return super.callNoHandle(name, inputs, result, options);
    }
  }
  const wasm = new DelayedStart('sample', f.instance);
  await assert.rejects(() => wasm.runDeferred({ startExportName: 'resolve_start', inputs: [new Uint8Array([9])], timeoutMs: 5 }), { code: -7 });
  let closed = false;
  const closing = wasm.teardown().then(() => { closed = true; });
  try {
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.equal(closed, false, '迟到 start 未 settle 前不得关闭 owner');
    assert.deepEqual(f.calls, []);
  } finally {
    release();
  }
  await closing;
  assert.deepEqual(f.calls, ['start', 'cancel', 'destroy', 'cleanup:0']);
});

test('生成回调内 teardown 后，原调用仍完成 bytes 输出编组，新业务继续拒绝', async () => {
  const f = fixture('execution');
  const view = new DataView(f.instance.HEAPU8.buffer);
  const functions = new Map();
  let pointer = 1;
  let invoke;
  let closing;
  f.instance.addFunction = (callback) => { const id = pointer++; functions.set(id, callback); return id; };
  f.instance.removeFunction = (id) => functions.delete(id);
  f.instance.ofsn_callback_create = (invocation, _release, _user, slot) => {
    invoke = functions.get(invocation); view.setUint32(slot, 37, true); return 0;
  };
  f.instance.invoke_registered = () => invoke(0, 1, 0n, 0, 0n, 1024, 1032, 1040, 1048);
  const wasm = new OfslWasmModule('execution', f.instance);
  const { owner } = generatedOwner('execution', 'execution.Callback', wasm);
  await owner.register(() => {
    closing = wasm.teardown();
    assert.throws(() => wasm.call(() => assert.fail('回调内新业务不得启动')), { code: -4 });
    return { kind: 2, scalarPayload: 3n, bytesPayload: new Uint8Array([7]) };
  });
  try {
    await wasm.callNoHandle('invoke_registered');
  } finally {
    await closing;
  }
  assert.equal(view.getInt32(1024, true), 2);
  assert.equal(view.getBigUint64(1032, true), 3n);
  assert.equal(view.getBigUint64(1048, true), 1n);
  assert.equal(f.instance.HEAPU8[view.getUint32(1040, true)], 7);
  assert.throws(() => wasm.allocateCallbackOutput(new Uint8Array([1])), { code: -4 });
});

test('生成非 deferred async 资源方法在 start 内关闭 owner 后仍完成 poll/take/destroy', async () => {
  const f = fixture();
  const wasm = new OfslWasmModule('sample', f.instance);
  const { owner, context } = generatedOwner('sample', 'sample.SampleResource', wasm, (idl) => {
    idl.services.Sample.functions.sampleResourceReadHex.attributes.async = true;
  });
  const declaration = context.functions.find((entry) => entry.name === 'sampleResourceReadHex');
  const operation = declaration.operationModel;
  const view = new DataView(f.instance.HEAPU8.buffer);
  let closing;
  f.instance[declaration.cAbi.cName] = (handle, slot) => {
    assert.equal(handle, 17); view.setUint32(slot, 71, true); f.calls.push('start'); closing = wasm.teardown(); return 0;
  };
  f.instance[operation.pollSymbol] = (_handle, slot) => { view.setInt32(slot, 1, true); f.calls.push('poll'); return 0; };
  f.instance[operation.takeSymbol] = (_handle, output, capacity, length) => {
    view.setBigUint64(length, 2n, true);
    if (capacity > 0) f.instance.HEAPU8.set(new TextEncoder().encode('ok'), output);
    return 0;
  };
  f.instance[operation.destroySymbol] = () => { f.calls.push('destroy'); return 0; };
  const resource = owner.createFromOwner(wasm, wasm, 17, wasm);
  try {
    assert.equal(await resource.readHex(), 'ok');
  } finally {
    await closing;
  }
  assert.deepEqual(f.calls, ['start', 'poll', 'destroy', 'cleanup:0']);
});

test('同步或异步 call 完成后，泄露的内部 this 均不得延长 closing 准入', async () => {
  for (const asynchronous of [false, true]) {
    const f = fixture();
    const wasm = new OfslWasmModule('sample', f.instance);
    const scope = asynchronous
      ? await wasm.call(async function() { await Promise.resolve(); return this; })
      : wasm.call(function() { return this; });
    const closing = wasm.teardown();
    try {
      await assert.rejects(async () => scope.callNoHandle('create', [], { kind: 'resource' }), { code: -4 });
    } finally {
      await closing;
    }
    assert.deepEqual(f.calls, ['cleanup:0']);
  }
});
