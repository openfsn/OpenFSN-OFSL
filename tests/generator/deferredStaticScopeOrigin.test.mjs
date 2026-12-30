import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';
import ts from 'typescript';

import { buildFixtureContext, repoRoot } from './deferredCallbackFixtures.mjs';
import { renderTemplate } from '../../scripts/generator/lib/template-renderer.mjs';
import { configureOfslRuntime, loadOfslWasm, OFSLError } from '@openfsn/ofsl-runtime';

test('静态 scoped invoker 跨 await 及 Runtime 工厂切换后仍绑定来源 WASM 实例', async (t) => {
  const taskRoot = resolve(repoRoot, 'temp', 'static-deferred-scope-origin');
  mkdirSync(taskRoot, { recursive: true });
  writeFileSync(resolve(taskRoot, 'README.md'),
    '归属：OFSL Generator 静态 CallbackScope 回归。用途：隔离生成 SDK 与真实 Runtime 加载器的实例路由；各临时运行结束后清理，门禁结果另存执行日志。\n');
  const runRoot = mkdtempSync(resolve(taskRoot, 'run-'));
  t.after(() => rmSync(runRoot, { recursive: true, force: true }));
  const { context, failures } = buildFixtureContext();
  const owner = renderTemplate('generator/templates/ts_sdk/sdk-owner.ejs', {
    ...context, tsSdkOwnerPart: context.tsSdkOwnerParts[0],
  }, failures);
  const canonical = renderTemplate('generator/templates/ts_sdk/sdk-owner.ejs', {
    ...context, tsSdkOwnerPart: { shardMode: 'canonical', canonicalJsonTypesLiteral: context.canonicalJsonTypesLiteral },
  }, failures);
  assert.deepEqual(failures, []);
  mkdirSync(resolve(runRoot, '_internal'));
  writeFileSync(resolve(runRoot, 'package.json'), '{"type":"module"}\n');
  const emit = (path, source) => writeFileSync(path, ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
  }).outputText);
  emit(resolve(runRoot, 'DeferredFixture.js'), owner);
  emit(resolve(runRoot, '_internal', 'CanonicalJsonTypes.js'), canonical);
  const { DeferredFixture } = await import(pathToFileURL(resolve(runRoot, 'DeferredFixture.js')).href);
  const response = new Uint8Array([42]);
  const requestScope = Object.freeze({ ownerToken: 1n, generation: 1n, requestToken: 1n, causalToken: 1n });
  const createInstance = () => ({ HEAPU8: new Uint8Array(65536), ofsn_alloc: () => 8, ofsn_free() {} });
  const factoryA = () => createInstance();
  const factoryB = () => createInstance();
  const configure = (factory) => configureOfslRuntime({
    moduleFactories: { deferred_fixture: factory },
    moduleUrls: { deferred_fixture: pathToFileURL(resolve(runRoot, 'unused-wasm.mjs')).href },
  });
  configure(factoryA);
  const wasmA = await loadOfslWasm('deferred_fixture');
  configure(factoryB);
  const wasmB = await loadOfslWasm('deferred_fixture');
  assert.notStrictEqual(wasmA, wasmB, '必须通过真实加载器创建两个独立 facade');
  t.after(async () => { await Promise.all([wasmA.teardown(), wasmB.teardown()]); });
  configure(factoryA);
  const routes = [];
  let scopedOutcome;
  // 仅替换 deferred 执行端观察 SDK 路由；Generator、配置和实例缓存均走真实入口。
  wasmA.runDeferred = async (options) => {
    if (options.inputs[0] !== 0n) {
      routes.push('A');
      assert.deepEqual(options.inputs.slice(0, 4), [1n, 1n, 1n, 1n]);
      throw new OFSLError('deferred_fixture', -7, 'OFSN_ERR_BUSY', '同来源因果重入');
    }
    return options.dispatcher(new Uint8Array([1]), requestScope);
  };
  wasmB.runDeferred = async (options) => {
    routes.push('B');
    assert.deepEqual(options.inputs.slice(0, 4), [0n, 0n, 0n, 0n], '新普通调用不得携带旧 scope');
    return response;
  };
  wasmA.registerDeferredDispatcher(DeferredFixture.bindDeferredDispatcher(async (_request, scope) => {
    await new Promise((done) => setImmediate(done));
    configure(factoryB);
    try { scopedOutcome = { kind: 'resolved', value: await scope.invoke.resolve(new Uint8Array([1])) }; }
    catch (error) { scopedOutcome = { kind: 'rejected', code: error.code }; }
    return response;
  }));
  assert.deepEqual(await DeferredFixture.resolve(new Uint8Array([1])), response);
  assert.deepEqual(routes, ['A'], '旧 scope 必须始终回到其来源 facade');
  assert.deepEqual(scopedOutcome, { kind: 'rejected', code: -7 });
  assert.deepEqual(await DeferredFixture.resolve(new Uint8Array([1])), response);
  assert.deepEqual(routes, ['A', 'B'], '后续普通静态调用仍按当前配置选择新 facade');
});
