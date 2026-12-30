import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';

import { runCommandResult } from '../framework/run-command.mjs';
import { compileTypeScriptSdkPackage } from '../../scripts/sdk/build-sdk.mjs';
import { runGenerator } from '../../scripts/generator/generate-from-idl.mjs';
import {
  buildWasmProbeSource,
  createWasmApi,
  deferredCallbackCanonicalVector,
  repoRoot,
} from './deferredCallbackFixtures.mjs';

const taskTempRoot = resolve(repoRoot, 'temp', 'g0t-wasm');
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });

test('G0-T Language 生成 TS SDK 必须经正式 deferred Runtime 在真实 Node/Web WASM 往返通用向量', async (t) => {
  ensureTaskTempRoot();
  const runRoot = createRunRoot();
  t.after(() => rmSync(runRoot, { recursive: true, force: true }));
  const compilerRoot = resolve(runRoot, 'compiler');
  const generatedRoot = resolve(runRoot, 'generated');
  mkdirSync(compilerRoot, { recursive: true });
  mkdirSync(generatedRoot, { recursive: true });

  const sourcePath = resolve(repoRoot, 'ofsl', 'dsl', 'modules', 'language', 'language.ofsl.ts');
  const compilerArgs = [
    resolve(repoRoot, 'scripts', 'compiler', 'compile-dsl.mjs'),
    sourcePath,
    '--profile', 'v2',
    '--out-dir', compilerRoot,
  ];
  const compilerResult = runCommandResult(process.execPath, compilerArgs, { cwd: repoRoot, timeout: 30_000 });
  assert.equal(compilerResult.status, 0, formatCommandFailure('official Compiler CLI', compilerResult));

  const idlPath = resolve(compilerRoot, 'ofsl', 'idl', 'language', 'language.json');
  const idl = JSON.parse(readFileSync(idlPath, 'utf8'));
  const compiledFunction = idl.services?.Language?.functions?.trans;
  assert.equal(compiledFunction?.attributes?.async, true);
  assert.equal(compiledFunction?.attributes?.deferred, true);
  assert.equal(compiledFunction?.cSymbol, 'ofsn_language_trans');

  const generated = runGenerator({
    outputRoot: runRoot,
    generatedRoot,
    mode: 'development',
    outputTarget: 'web',
    deliveryProfile: 'test_fixture',
    jobs: [{
      moduleName: 'language',
      idlPath,
      sdkSurface: 'Language',
      sdkTargetIds: ['ts', 'cpp_sdk'],
      coreBinding: 'generated_core_anchor',
      deliveryProfile: 'test_fixture',
      allowFixtureLifecycleGlue: true,
    }],
  });
  assert.deepEqual(generated.failures, []);
  assert.ok(generated.totalTemplates > 0);

  const generatedPaths = generated.artifactPlans.map((plan) => plan.relativeOutputPath.replaceAll('\\', '/'));
  const tsOwnerPath = generatedPaths.find((path) => path.includes('/ts/') && path.includes('/owners/')
    && /Language\.ts$/u.test(path));
  const cppOwnerPath = generatedPaths.find((path) => path.includes('/cpp_sdk/') && path.includes('/owners/')
    && /Language\.hpp$/u.test(path));
  const cppOwnerImplementationPath = generatedPaths.find((path) => path.includes('/cpp_sdk/')
    && /Language\.cpp$/u.test(path));
  assert.ok(tsOwnerPath, `missing generated TS owner; outputs=${generatedPaths.join(',')}`);
  assert.ok(cppOwnerPath, `missing generated C++ SDK owner; outputs=${generatedPaths.join(',')}`);
  assert.ok(cppOwnerImplementationPath, `missing generated C++ SDK implementation; outputs=${generatedPaths.join(',')}`);

  const cHeaderPath = resolve(runRoot, 'cpp', 'c_api', 'ofsn_language.h');
  const cSourcePath = resolve(generatedRoot, 'cpp', 'language', 'language_c_api.cpp');
  const cHeader = readFileSync(cHeaderPath, 'utf8');
  assert.match(cHeader, /ofsn_language_trans_operation_request_take/u);
  assert.match(cHeader, /ofsn_language_trans_operation_complete/u);
  assert.match(cHeader, /scope_causal_token/u);
  const tsOwner = readFileSync(resolveGeneratedPath(generatedRoot, runRoot, tsOwnerPath), 'utf8');
  const cppOwner = readFileSync(resolveGeneratedPath(generatedRoot, runRoot, cppOwnerPath), 'utf8');
  const cppOwnerImplementation = readFileSync(resolveGeneratedPath(generatedRoot, runRoot, cppOwnerImplementationPath), 'utf8');
  assert.match(tsOwner, /CallbackScope/u);
  assert.match(tsOwner, /trans_operation_request_take/u);
  assert.match(cppOwner, /CallbackScope/u);
  assert.match(cppOwnerImplementation, /trans_operation_complete/u);

  const tsSdkSourceRoot = resolve(generatedRoot, 'ts', 'language');
  const scopedConsumerPath = resolve(tsSdkSourceRoot, 'deferred_callback_scope_consumer.ts');
  writeFileSync(scopedConsumerPath, `import { Language } from './Language.js';

type GeneratedCallbackScope = Language.DeferredCallbackScope;
type GeneratedCallbackHandler = Language.DeferredDispatcherHandler;
type GeneratedScopedMethod = GeneratedCallbackScope['invoke']['transAsync'];

const handler: GeneratedCallbackHandler = async (_requestBytes, scope) => {
  const invoke: GeneratedScopedMethod = (...args) => scope.invoke.transAsync(...args);
  void invoke;
  // @ts-expect-error causal scope tokens stay inside the generated wrapper
  scope.ownerToken;
  return new Uint8Array();
};
const dispatcher = Language.bindDeferredDispatcher(handler);
void dispatcher;
`, { encoding: 'utf8', flag: 'wx' });
  const tsSdkOutputRoot = resolve(runRoot, 'ts-sdk');
  const tsSdkBuild = compileTypeScriptSdkPackage({
    root: repoRoot,
    sourceRoot: tsSdkSourceRoot,
    outputRoot: tsSdkOutputRoot,
    generatedRoot,
  });
  const tsSdkEntryPath = resolve(tsSdkOutputRoot, 'Language.js');
  const stagedRuntimeEntryPath = resolve(tsSdkOutputRoot, 'node_modules', '@openfsn', 'ofsl-runtime', 'src', 'index.js');
  assert.equal(existsSync(tsSdkEntryPath), true, `正式 SDK TypeScript 编译入口缺失：${tsSdkEntryPath}`);
  assert.equal(existsSync(stagedRuntimeEntryPath), true, `正式 SDK Runtime 暂存入口缺失：${stagedRuntimeEntryPath}`);

  const probeSourcePath = resolve(generatedRoot, 'deferred_callback_probe.cpp');
  writeFileSync(probeSourcePath, buildWasmProbeSource(), { encoding: 'utf8', flag: 'wx' });
  const wasmBuilderArgs = [
    resolve(repoRoot, 'scripts', 'wasm', 'build-module-wasm.mjs'),
    '--test-fixture', 'deferred-callback',
    '--output-root', runRoot,
    '--mode', 'development',
    '--output-target', 'web',
  ];
  const wasmBuildResult = runCommandResult(process.execPath, wasmBuilderArgs, {
    cwd: repoRoot,
    timeout: 430_000,
    maxBuffer: 8 * 1024 * 1024,
  });
  assert.equal(wasmBuildResult.status, 0, formatCommandFailure('fixed Emscripten CMake fixture build', wasmBuildResult));

  const wasmDirectory = resolve(generatedRoot, 'wasm', 'deferred-callback');
  const wasmModulePath = resolve(wasmDirectory, 'deferred_callback_probe.mjs');
  const wasmPath = resolve(wasmDirectory, 'deferred_callback_probe.wasm');
  const wasmBytes = readFileSync(wasmPath);
  assert.ok(wasmBytes.length > 0, 'Emscripten output must be a non-empty real WASM binary');
  const wasmSha256 = createHash('sha256').update(wasmBytes).digest('hex');
  const moduleFactory = (await import(pathToFileURL(wasmModulePath).href)).default;
  const wasm = await moduleFactory();
  const api = createWasmApi(wasm);
  const status = readStatusCodes();
  const operationState = readOperationStateCodes(cHeader);
  const languageHandle = api.createLanguage();
  assert.equal(languageHandle.status, status.OFSN_OK);
  assert.notEqual(languageHandle.language, 0);

  const request = deferredCallbackCanonicalVector.request;
  const response = deferredCallbackCanonicalVector.response;
  const first = api.start(languageHandle.language, request);
  const shared = api.start(languageHandle.language, request);
  assert.equal(first.status, status.OFSN_OK);
  assert.equal(shared.status, status.OFSN_OK);
  assert.notEqual(first.operation, 0);
  assert.notEqual(shared.operation, 0);

  const firstRequest = api.requestTake(first.operation);
  const sharedRequest = api.requestTake(shared.operation);
  assert.equal(decoder.decode(firstRequest.bytes), request, 'request_take must return the canonical Native vector bytes unchanged');
  assert.equal(decoder.decode(sharedRequest.bytes), request);
  assert.deepEqual(sharedRequest.scope, firstRequest.scope, 'same-key waiters share one owner/request/causal scope');
  assert.ok(firstRequest.scope.ownerToken > 0n);
  assert.ok(firstRequest.scope.generation > 0n);
  assert.ok(firstRequest.scope.requestToken > 0n);
  assert.ok(firstRequest.scope.causalToken > 0n);
  assert.equal(api.poll(first.operation), operationState.PENDING, 'operation must remain pending until complete');
  assert.equal(api.poll(shared.operation), operationState.PENDING);

  api.setScope(firstRequest.scope, request);
  assert.equal(api.complete(first.operation, { ...firstRequest.scope, ownerToken: firstRequest.scope.ownerToken + 1n }, response),
    status.OFSN_ERR_INVALID_ARG, 'forged owner token must be rejected before Core dispatch');
  assert.equal(api.complete(first.operation, { ...firstRequest.scope, requestToken: firstRequest.scope.requestToken + 1n }, response),
    status.OFSN_ERR_INVALID_ARG, 'forged request token must be rejected before Core dispatch');
  assert.equal(api.complete(first.operation, { ...firstRequest.scope, causalToken: firstRequest.scope.causalToken + 1n }, '{"text":"forged"}'),
    status.OFSN_ERR_INVALID_ARG, 'forged causal token must be rejected before Core dispatch');
  assert.equal(api.complete(first.operation, { ...firstRequest.scope, generation: firstRequest.scope.generation + 1n }, response),
    status.OFSN_ERR_INVALID_ARG, 'stale generation must be rejected before Core dispatch');
  assert.equal(api.reentryCount(), 0, 'invalid scope attempts must not dispatch Core completion');

  assert.equal(api.complete(first.operation, firstRequest.scope, response), status.OFSN_OK);
  assert.equal(api.reentryCount(), 1, 'accepted completion must dispatch one causal reentry probe');
  assert.equal(api.reentryStatus(), status.OFSN_ERR_BUSY, 'same-causal reentry must be BUSY');
  assert.equal(api.complete(shared.operation, sharedRequest.scope, '{"text":"duplicate"}'),
    status.OFSN_ERR_INVALID_ARG, 'shared operation must reject duplicate completion');
  assert.equal(api.reentryCount(), 1, 'duplicate completion must not re-enter Core');
  assert.equal(api.poll(first.operation), operationState.READY, 'successful complete must make operation ready');
  assert.equal(api.poll(shared.operation), operationState.READY);
  assert.equal(decoder.decode(api.take(first.operation)), response);
  assert.equal(decoder.decode(api.take(shared.operation)), response, 'shared waiter must receive the same completed bytes');
  assert.equal(api.destroy(first.operation), status.OFSN_OK);
  assert.equal(api.complete(first.operation, firstRequest.scope, response), status.OFSN_ERR_NOT_INITIALIZED,
    'destroyed operation scope must be expired');
  assert.equal(api.destroy(shared.operation), status.OFSN_OK);

  const independentRequestA = '{"q":2}';
  const independentRequestB = '{"q":3}';
  const independentA = api.start(languageHandle.language, independentRequestA);
  const independentB = api.start(languageHandle.language, independentRequestB);
  assert.equal(independentA.status, status.OFSN_OK);
  assert.equal(independentB.status, status.OFSN_OK);
  const requestA = api.requestTake(independentA.operation);
  const requestB = api.requestTake(independentB.operation);
  const scopeA = requestA.scope;
  const scopeB = requestB.scope;
  assert.equal(scopeA.ownerToken, scopeB.ownerToken);
  assert.equal(scopeA.generation, scopeB.generation);
  assert.notEqual(scopeA.requestToken, scopeB.requestToken, 'independent requests must keep distinct request tokens');
  assert.notEqual(scopeA.causalToken, scopeB.causalToken, 'independent requests must keep distinct causal tokens');
  api.setScope(scopeA, independentRequestA);
  assert.equal(api.complete(independentA.operation, scopeA, '{"text":"two"}'), status.OFSN_OK);
  assert.equal(api.poll(independentB.operation), operationState.PENDING,
    'same-owner independent pending work must remain live through another operation completion');
  api.setScope(scopeB, independentRequestB);
  assert.equal(api.complete(independentB.operation, scopeB, '{"text":"three"}'), status.OFSN_OK,
    'independent pending operation must progress while another operation is completing');
  assert.equal(api.reentryStatus(), status.OFSN_ERR_BUSY);
  assert.equal(decoder.decode(api.take(independentA.operation)), '{"text":"two"}');
  assert.equal(decoder.decode(api.take(independentB.operation)), '{"text":"three"}');
  assert.equal(api.destroy(independentA.operation), status.OFSN_OK);
  assert.equal(api.destroy(independentB.operation), status.OFSN_OK);

  const cancelled = api.start(languageHandle.language, '{"q":4}');
  assert.equal(cancelled.status, status.OFSN_OK);
  const cancelledRequest = api.requestTake(cancelled.operation);
  assert.equal(api.cancel(cancelled.operation), status.OFSN_OK);
  assert.equal(api.complete(cancelled.operation, cancelledRequest.scope, response), status.OFSN_ERR_INVALID_ARG,
    'cancelled request scope must not accept late completion');
  assert.equal(api.destroy(cancelled.operation), status.OFSN_OK);
  assert.equal(api.destroyLanguage(languageHandle.language), status.OFSN_OK);

  const [{ Language }, runtime] = await Promise.all([
    import(pathToFileURL(tsSdkEntryPath).href),
    import(pathToFileURL(stagedRuntimeEntryPath).href),
  ]);
  const { ResourceOwner } = await import(pathToFileURL(resolve(
    tsSdkOutputRoot,
    'node_modules',
    '@openfsn',
    'ofsl-runtime',
    'src',
    'resourceOwner.js',
  )).href);
  runtime.configureOfslRuntime({ moduleFactories: { language: () => wasm } });
  let language = null;
  let runtimeWasm = null;
  let isolatedRuntimeA = null;
  let isolatedRuntimeB = null;
  let isolatedLanguageA = null;
  let isolatedLanguageB = null;
  try {
    language = await Language.create();
    runtimeWasm = language.ownerToken;
    assert.equal(runtimeWasm.moduleName, 'language');
    const completionCount = runtimeWasm.getExport('ofsl_deferred_callback_probe_reentry_count')();
    const startScopes = [];
    const originalRunDeferred = runtimeWasm.runDeferred.bind(runtimeWasm);
    runtimeWasm.runDeferred = async (options) => {
      startScopes.push([...options.inputs.slice(0, 4)]);
      return originalRunDeferred(options);
    };
    const dispatches = [];
    runtimeWasm.registerDeferredDispatcher(async (requestBytes, scope) => {
      const requestWire = decoder.decode(requestBytes);
      assert.equal(requestWire, request, '正式 Runtime dispatcher 必须收到 canonical Native vector bytes');
      assert.deepEqual(Object.keys(scope).sort(), ['causalToken', 'generation', 'ownerToken', 'requestToken'],
        '原始 Runtime dispatcher 必须保持原始四字段 scope，不接收 generated invoker');
      for (const field of ['ownerToken', 'generation', 'requestToken', 'causalToken']) {
        assert.equal(typeof scope[field], 'bigint', `Runtime CallbackScope.${field} 必须是 bigint`);
        assert.ok(scope[field] > 0n, `Runtime CallbackScope.${field} 必须由真实 WASM 生成`);
      }
      dispatches.push({ requestWire, scope });
      return encoder.encode(response);
    });

    const resultPromise = language.transAsync(JSON.parse(request), null);
    assert.equal(typeof resultPromise.then, 'function', '生成的 Language.transAsync 必须返回 Promise');
    const result = await resultPromise;
    assert.deepEqual(result, JSON.parse(response), 'Promise 必须返回真实 WASM Core 完成的 canonical JSON 结果');
    assert.equal(dispatches.length, 1, '一个 generated transAsync 必须仅 dispatch 一次用户回调');
    assert.equal(dispatches[0].requestWire, request);
    assert.equal(runtimeWasm.getExport('ofsl_deferred_callback_probe_reentry_count')(), completionCount + 1,
      'Runtime deferred completion 必须恰好抵达一次 WASM Core complete phase');
    assert.deepEqual(startScopes[0], [0n, 0n, 0n, 0n], '普通 generated transAsync 必须保留零 scope');

    const scopedRequest = '{"q":5}';
    const scopedValue = JSON.parse(scopedRequest);
    let scopedDispatchCount = 0;
    let scopedCallbackScope = null;
    let scopedInvocation = null;
    let scopedResult = null;
    let scopedError = null;
    runtimeWasm.registerDeferredDispatcher(Language.bindDeferredDispatcher(async (requestBytes, scope) => {
      scopedDispatchCount += 1;
      assert.equal(decoder.decode(requestBytes), scopedRequest);
      if (scopedDispatchCount === 1) {
        scopedCallbackScope = scope;
        await new Promise((resolve) => setImmediate(resolve));
        try {
          scopedInvocation = {
            kind: 'resolved',
            value: await scope.invoke.transAsync(scopedValue, null),
          };
        } catch (error) {
          scopedInvocation = { kind: 'rejected', code: error.code, name: error.name, message: error.message };
        }
      }
      return encoder.encode(response);
    }));
    try {
      scopedResult = await language.transAsync(scopedValue, null);
    } catch (error) {
      scopedError = error;
    }
    const sharedRequest = '{"q":6}';
    const sharedValue = JSON.parse(sharedRequest);
    let releaseShared;
    const sharedGate = new Promise((resolve) => { releaseShared = resolve; });
    let sharedDispatchCount = 0;
    const sharedScopes = [];
    runtimeWasm.registerDeferredDispatcher(async (requestBytes, scope) => {
      assert.equal(decoder.decode(requestBytes), sharedRequest);
      sharedDispatchCount += 1;
      sharedScopes.push(scope);
      await sharedGate;
      return encoder.encode(response);
    });
    const sharedPromises = [
      language.transAsync(sharedValue, null),
      language.transAsync(sharedValue, null),
    ];
    await new Promise((resolve) => setImmediate(resolve));
    const sharedDispatchesBeforeRelease = sharedDispatchCount;
    releaseShared();
    const sharedResults = await Promise.allSettled(sharedPromises);

    const immediateSharedRequest = '{"q":9}';
    let immediateSharedDispatches = 0;
    runtimeWasm.registerDeferredDispatcher(Language.bindDeferredDispatcher((requestBytes) => {
      assert.equal(decoder.decode(requestBytes), immediateSharedRequest);
      immediateSharedDispatches += 1;
      return encoder.encode(response);
    }));
    const immediateSharedResults = await Promise.allSettled([
      language.transAsync(JSON.parse(immediateSharedRequest), null),
      language.transAsync(JSON.parse(immediateSharedRequest), null),
    ]);
    t.diagnostic(`sameKeyImmediate=${immediateSharedDispatches}/${immediateSharedResults.map((entry) => (
      entry.status === 'rejected' ? `${entry.reason?.name}:${entry.reason?.code}:${entry.reason?.message}` : 'fulfilled'
    )).join(',')}`);
    assert.equal(immediateSharedDispatches, 1,
      '真实 WASM 同 key waiter 即使 dispatcher 立即完成也只能 dispatch 一次');
    assert.ok(immediateSharedResults.every((entry) => entry.status === 'fulfilled'),
      `快速同 key waiter 必须共享同一真实 Core 终态：${immediateSharedResults.map((entry) => (
        entry.status === 'rejected' ? `${entry.reason?.name}:${entry.reason?.code}:${entry.reason?.message}` : 'ok'
      )).join(',')}`);
    assert.deepEqual(immediateSharedResults.map((entry) => entry.value), [JSON.parse(response), JSON.parse(response)]);

    const delayedRequestTakeRequest = '{"q":11}';
    let releaseDelayedPoll;
    let notifyDelayedPoll;
    const delayedPollGate = new Promise((resolve) => { releaseDelayedPoll = resolve; });
    const delayedPollObserved = new Promise((resolve) => { notifyDelayedPoll = resolve; });
    const originalResourceOwnerContinue = ResourceOwner.prototype.continue;
    const delayedCompletionCount = runtimeWasm.getExport('ofsl_deferred_callback_probe_reentry_count')();
    let delayedPollCount = 0;
    let delayedRequestTakeDispatches = 0;
    runtimeWasm.registerDeferredDispatcher(Language.bindDeferredDispatcher((requestBytes) => {
      assert.equal(decoder.decode(requestBytes), delayedRequestTakeRequest);
      delayedRequestTakeDispatches += 1;
      return encoder.encode(response);
    }));
    ResourceOwner.prototype.continue = function continueAfterDelayedPendingPoll(name, args) {
      const result = originalResourceOwnerContinue.call(this, name, args);
      if (name !== 'callNoHandle' || args[0] !== 'ofsn_language_trans_operation_poll') return result;
      return Promise.resolve(result).then(async (state) => {
        delayedPollCount += 1;
        if (delayedPollCount === 2) {
          notifyDelayedPoll();
          await delayedPollGate;
        }
        return state;
      });
    };
    let delayedFirstResult;
    let delayedSecondResults;
    try {
      const delayedValue = JSON.parse(delayedRequestTakeRequest);
      const delayedPromises = [
        language.transAsync(delayedValue, null),
        language.transAsync(delayedValue, null),
      ];
      await delayedPollObserved;
      delayedFirstResult = await delayedPromises[0];
      releaseDelayedPoll();
      delayedSecondResults = await Promise.allSettled([delayedPromises[1]]);
    } finally {
      releaseDelayedPoll();
      ResourceOwner.prototype.continue = originalResourceOwnerContinue;
    }
    t.diagnostic(`lateRequestTakeAfterPendingPoll=${delayedRequestTakeDispatches}; `
      + `first=${JSON.stringify(delayedFirstResult)}; second=${delayedSecondResults?.[0]?.status}/`
      + `${delayedSecondResults?.[0]?.reason?.name ?? 'no-name'}/`
      + `${delayedSecondResults?.[0]?.reason?.code ?? 'no-code'}`);
    assert.deepEqual(delayedFirstResult, JSON.parse(response));
    assert.deepEqual(delayedSecondResults?.map((entry) => entry.status), ['fulfilled'],
      `迟到 waiter 必须读回同一 WASM operation 终态：${delayedSecondResults?.[0]?.reason?.name}:${delayedSecondResults?.[0]?.reason?.code}`);
    assert.deepEqual(delayedSecondResults[0].value, JSON.parse(response));
    assert.equal(delayedRequestTakeDispatches, 1,
      '第二 waiter 的 pending poll 与 request_take 之间若被调度延后，不得重复 dispatch');
    assert.equal(runtimeWasm.getExport('ofsl_deferred_callback_probe_reentry_count')(), delayedCompletionCount + 1,
      '迟到 waiter 读回同一终态不得重复进入 Core completion');

    const timeoutSharedRequest = '{"q":10}';
    const timeoutSharedValue = JSON.parse(timeoutSharedRequest);
    let releaseTimeoutShared;
    let notifyTimeoutDispatcher;
    let notifySecondRequestTake;
    let notifyTimeoutDispatcherSettled;
    const timeoutSharedGate = new Promise((resolve) => { releaseTimeoutShared = resolve; });
    let releaseThirdRequestTake;
    const thirdRequestTakeGate = new Promise((resolve) => { releaseThirdRequestTake = resolve; });
    let releaseSecondRequestTake;
    const secondRequestTakeGate = new Promise((resolve) => { releaseSecondRequestTake = resolve; });
    const timeoutDispatcherReady = new Promise((resolve) => { notifyTimeoutDispatcher = resolve; });
    const secondRequestTakeReady = new Promise((resolve) => { notifySecondRequestTake = resolve; });
    let notifyThirdRequestTake;
    const thirdRequestTakeReady = new Promise((resolve) => { notifyThirdRequestTake = resolve; });
    const timeoutDispatcherSettled = new Promise((resolve) => { notifyTimeoutDispatcherSettled = resolve; });
    let timeoutSharedDispatches = 0;
    let timeoutSharedSideEffects = 0;
    let timeoutSharedRequestTakeCalls = 0;
    let timeoutInvocationIndex = 0;
    const timeoutOperations = [];
    const timeoutCompletionCount = api.reentryCount();
    const originalRuntimeRunDeferred = runtimeWasm.runDeferred.bind(runtimeWasm);
    const originalTimeoutResourceOwnerContinue = ResourceOwner.prototype.continue;
    runtimeWasm.runDeferred = (options) => originalRuntimeRunDeferred({
      ...options,
      timeoutMs: [40, 180, 3_000][timeoutInvocationIndex++] ?? 3_000,
    });
    ResourceOwner.prototype.continue = function gateLateSharedRequestTake(name, args) {
      const result = originalTimeoutResourceOwnerContinue.call(this, name, args);
      if (name === 'callNoHandle' && args[0] === 'ofsn_language_trans_operation_start') {
        return Promise.resolve(result).then((operation) => {
          timeoutOperations.push(operation);
          return operation;
        });
      }
      if (name !== 'callDeferredRequestTake') return result;
      const requestTakeIndex = ++timeoutSharedRequestTakeCalls;
      if (requestTakeIndex !== 2 && requestTakeIndex !== 3) return result;
      return Promise.resolve(result).then(async (requestTake) => {
        const notify = requestTakeIndex === 2 ? notifySecondRequestTake : notifyThirdRequestTake;
        notify();
        await (requestTakeIndex === 2 ? secondRequestTakeGate : thirdRequestTakeGate);
        return requestTake;
      });
    };
    runtimeWasm.registerDeferredDispatcher(Language.bindDeferredDispatcher(async (requestBytes) => {
      assert.equal(decoder.decode(requestBytes), timeoutSharedRequest);
      timeoutSharedDispatches += 1;
      timeoutSharedSideEffects += 1;
      notifyTimeoutDispatcher();
      await timeoutSharedGate;
      notifyTimeoutDispatcherSettled();
      return encoder.encode(response);
    }));
    const timeoutWaiters = [];
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 0 });
    try {
      const timeoutSharedPromises = [
        language.transAsync(timeoutSharedValue, null),
        language.transAsync(timeoutSharedValue, null),
      ].map((promise) => Promise.allSettled([promise]));
      timeoutWaiters.push(...timeoutSharedPromises);
      await timeoutDispatcherReady;
      await secondRequestTakeReady;
      await new Promise((resolve) => setImmediate(resolve));
      t.mock.timers.tick(40);
      const timedOutWaiter = await timeoutSharedPromises[0];
      assert.equal(timedOutWaiter[0].status, 'rejected');
      assert.equal(timedOutWaiter[0].reason?.code, status.OFSN_ERR_BUSY,
        '首个 waiter 超时只能结束自己的等待');
      assert.equal(timeoutOperations.length, 2, 'A 与 B 必须各自持有真实 Core waiter handle');
      assert.equal(api.poll(timeoutOperations[1]), operationState.PENDING,
        'A cancel/destroy 后，B 的真实 Core operation 仍必须 pending');

      const thirdWaiter = Promise.allSettled([language.transAsync(timeoutSharedValue, null)]);
      timeoutWaiters.push(thirdWaiter);
      await thirdRequestTakeReady;
      assert.equal(timeoutOperations.length, 3, 'C 必须持有真实 Core waiter handle');
      assert.equal(api.poll(timeoutOperations[2]), operationState.PENDING,
        'B 存活时，C 的真实 Core start 必须 join 同一 pending operation');
      t.mock.timers.tick(140);
      const secondWaiter = await timeoutSharedPromises[1];
      assert.equal(secondWaiter[0].status, 'rejected');
      assert.equal(secondWaiter[0].reason?.code, status.OFSN_ERR_BUSY,
        'B timeout 只能移除 B 自己的 Core waiter');
      assert.equal(api.poll(timeoutOperations[2]), operationState.PENDING,
        'B cancel/destroy 后，C 的真实 Core operation 仍必须 pending');

      releaseTimeoutShared();
      await timeoutDispatcherSettled;
      await new Promise((resolve) => setImmediate(resolve));
      assert.equal(api.poll(timeoutOperations[2]), operationState.PENDING,
        '原 callback settle 后、C late join 前不得提前 complete');
      assert.equal(api.reentryCount(), timeoutCompletionCount,
        '没有活跃 Runtime participant 时不得进入 Core complete phase');
      releaseThirdRequestTake();
      const remainingWaiter = await thirdWaiter;
      assert.deepEqual(remainingWaiter.map((entry) => entry.status), ['fulfilled'],
        `另一 waiter 必须用仍有效 handle 完成：${remainingWaiter[0].reason?.name}:${remainingWaiter[0].reason?.code}:${remainingWaiter[0].reason?.message}`);
      assert.deepEqual(remainingWaiter[0].value, JSON.parse(response));
      assert.equal(timeoutSharedDispatches, 1,
        'A/B timeout 后，真实 Core 同 key waiter 必须复用原 dispatcher 结果');
      assert.equal(timeoutSharedSideEffects, 1, '真实 Core waiter 不得重放回调副作用');
      assert.equal(timeoutSharedRequestTakeCalls, 3,
        '链式超时场景必须确认三个 waiter 都已通过真实 WASM request_take');
      assert.equal(api.reentryCount(), timeoutCompletionCount + 1,
        '迟到 waiter 复用结果后，真实 WASM Core complete 只能执行一次');
      t.diagnostic(`链式超时同 key=${timeoutSharedDispatches}/${timeoutSharedSideEffects}/${timeoutSharedRequestTakeCalls}; `
        + `first=${timedOutWaiter[0].status}:${timedOutWaiter[0].reason?.code}; `
        + `remaining=${remainingWaiter[0].status}`);
    } finally {
      releaseTimeoutShared();
      releaseSecondRequestTake();
      releaseThirdRequestTake();
      await Promise.all(timeoutWaiters);
      t.mock.timers.reset();
      runtimeWasm.runDeferred = originalRuntimeRunDeferred;
      ResourceOwner.prototype.continue = originalTimeoutResourceOwnerContinue;
    }

    const independentRequestA = '{"q":7}';
    const independentRequestB = '{"q":8}';
    let releaseIndependent;
    const independentGate = new Promise((resolve) => { releaseIndependent = resolve; });
    let independentDispatchCount = 0;
    const independentScopes = [];
    runtimeWasm.registerDeferredDispatcher(async (requestBytes, scope) => {
      independentDispatchCount += 1;
      independentScopes.push({ requestWire: decoder.decode(requestBytes), scope });
      await independentGate;
      return encoder.encode(response);
    });
    const independentPromises = [
      language.transAsync(JSON.parse(independentRequestA), null),
      language.transAsync(JSON.parse(independentRequestB), null),
    ];
    await new Promise((resolve) => setImmediate(resolve));
    const independentDispatchesBeforeRelease = independentDispatchCount;
    releaseIndependent();
    const independentResults = await Promise.allSettled(independentPromises);
    const summarizeResult = (entry) => entry.status === 'rejected'
      ? `rejected:${entry.reason?.name ?? 'no-name'}:${entry.reason?.code ?? 'no-code'}:${entry.reason?.message ?? 'no-message'}`
      : 'fulfilled';
    t.diagnostic(`scoped=${scopedInvocation?.kind ?? 'not-entered'}/${scopedInvocation?.name ?? 'no-name'}/`
      + `${scopedInvocation?.code ?? 'no-code'}/${scopedInvocation?.message ?? 'no-message'}, `
      + `scopedDispatches=${scopedDispatchCount}, outerError=${scopedError
        ? `${scopedError.name ?? 'no-name'}:${scopedError.code ?? 'no-code'}:${scopedError.message ?? 'no-message'}`
        : 'none'}, `
      + `startScopes=${JSON.stringify(startScopes.map((scope) => scope.map(String)))}, `
      + `shared=${sharedDispatchesBeforeRelease}/${sharedDispatchCount}:${sharedResults.map(summarizeResult).join(',')}, `
      + `independent=${independentDispatchesBeforeRelease}/${independentDispatchCount}:${independentResults.map(summarizeResult).join(',')}`);
    assert.equal(scopedInvocation?.kind, 'rejected',
      '跨 await 的 generated scoped invoker 必须让同实例因果重入在 start 阶段拒绝');
    assert.equal(scopedInvocation?.code, status.OFSN_ERR_BUSY,
      '跨 await 的同实例因果重入必须为 BUSY');
    assert.equal(scopedDispatchCount, 1, 'scoped BUSY 不得再次进入用户 dispatcher');
    assert.equal(scopedError, null, '外层 deferred dispatch 应继续完成');
    assert.deepEqual(scopedResult, JSON.parse(response));
    assert.deepEqual(Object.keys(scopedCallbackScope).sort(), ['invoke', 'operation'],
      'generated handler 必须只收到 operation 与 scope-bound invoker，不暴露四字段 carrier');
    assert.equal(scopedCallbackScope.operation, 'transAsync',
      'generated handler 的 operation 判别值必须对应当前 deferred 方法');
    assert.equal(startScopes[2].length, 4);
    assert.ok(startScopes[2].every((token) => token > 0n),
      'generated invoker must carry all four causal tokens into C ABI start after await');
    assert.equal(sharedDispatchesBeforeRelease, 1,
      '普通同 key inflight waiter 必须共享一次 generated dispatcher 调用');
    assert.equal(sharedDispatchCount, 1);
    assert.ok(sharedResults.every((entry) => entry.status === 'fulfilled'),
      `普通同 key waiter 都应完成：${sharedResults.map((entry) => entry.status === 'rejected' ? entry.reason?.code : 'ok').join(',')}`);
    assert.deepEqual(sharedResults.map((entry) => entry.value), [JSON.parse(response), JSON.parse(response)]);
    assert.equal(sharedScopes.length, 1);
    assert.equal(independentDispatchesBeforeRelease, 2,
      '同实例的不同 key deferred 请求必须能在一个 scope 等待期间并发进入 dispatcher');
    assert.equal(independentDispatchCount, 2);
    assert.deepEqual(independentScopes.map((entry) => entry.requestWire).sort(), [independentRequestA, independentRequestB]);
    assert.equal(independentScopes[0].scope.ownerToken, independentScopes[1].scope.ownerToken);
    assert.equal(independentScopes[0].scope.generation, independentScopes[1].scope.generation);
    assert.notEqual(independentScopes[0].scope.requestToken, independentScopes[1].scope.requestToken);
    assert.notEqual(independentScopes[0].scope.causalToken, independentScopes[1].scope.causalToken);
    assert.ok(independentResults.every((entry) => entry.status === 'fulfilled'),
      `不同 key 并发 waiter 都应完成：${independentResults.map((entry) => entry.status === 'rejected' ? entry.reason?.code : 'ok').join(',')}`);
    assert.deepEqual(independentResults.map((entry) => entry.value), [JSON.parse(response), JSON.parse(response)]);

    const createIsolatedLanguage = async () => {
      const wasmFacade = await runtime.loadOfslWasm('language', {
        defaultModuleUrl: pathToFileURL(wasmModulePath).href,
        moduleFactory,
        noCache: true,
      });
      const rawLanguage = await wasmFacade.callNoHandle('ofsn_language_create', [], { kind: 'resource' });
      const owner = Language.createFromOwner(wasmFacade, wasmFacade, rawLanguage, wasmFacade);
      return { wasmFacade, owner };
    };
    const [isolatedA, isolatedB] = await Promise.all([
      createIsolatedLanguage(),
      createIsolatedLanguage(),
    ]);
    isolatedRuntimeA = isolatedA.wasmFacade;
    isolatedRuntimeB = isolatedB.wasmFacade;
    isolatedLanguageA = isolatedA.owner;
    isolatedLanguageB = isolatedB.owner;
    assert.notStrictEqual(isolatedRuntimeA, isolatedRuntimeB,
      '跨实例验收必须使用两个独立的 Runtime/WASM facade');
    const crossInstanceRequest = '{"q":9}';
    let releaseCrossInstance;
    const crossInstanceGate = new Promise((resolve) => { releaseCrossInstance = resolve; });
    const crossInstanceDispatches = [0, 0];
    const crossInstanceScopes = [];
    const registerCrossInstanceDispatcher = (wasmFacade, index) => {
      wasmFacade.registerDeferredDispatcher(async (requestBytes, scope) => {
        assert.equal(decoder.decode(requestBytes), crossInstanceRequest);
        crossInstanceDispatches[index] += 1;
        crossInstanceScopes[index] = [scope.ownerToken, scope.generation, scope.requestToken, scope.causalToken];
        await crossInstanceGate;
        return encoder.encode(response);
      });
    };
    registerCrossInstanceDispatcher(isolatedRuntimeA, 0);
    registerCrossInstanceDispatcher(isolatedRuntimeB, 1);
    const crossInstancePromises = [
      isolatedLanguageA.transAsync(JSON.parse(crossInstanceRequest), null),
      isolatedLanguageB.transAsync(JSON.parse(crossInstanceRequest), null),
    ];
    await new Promise((resolve) => setImmediate(resolve));
    const crossInstanceDispatchesBeforeRelease = [...crossInstanceDispatches];
    releaseCrossInstance();
    const crossInstanceResults = await Promise.allSettled(crossInstancePromises);
    assert.deepEqual(crossInstanceDispatchesBeforeRelease, [1, 1],
      '两个独立 WASM 实例即使生成相同 scope token，也必须各自 dispatch');
    assert.deepEqual(crossInstanceDispatches, [1, 1]);
    assert.deepEqual(crossInstanceScopes[0], crossInstanceScopes[1],
      '独立 WASM 实例的首个操作应生成相同数值 scope，以验证 Runtime 按实例隔离');
    assert.ok(crossInstanceResults.every((entry) => entry.status === 'fulfilled'),
      `跨实例 waiter 都应完成：${crossInstanceResults.map((entry) => entry.status === 'rejected' ? `${entry.reason?.name}:${entry.reason?.code}:${entry.reason?.message}` : 'ok').join(',')}`);
    assert.deepEqual(crossInstanceResults.map((entry) => entry.value), [JSON.parse(response), JSON.parse(response)]);
    t.diagnostic(`crossInstanceDispatches=${crossInstanceDispatchesBeforeRelease.join(',')}; `
      + `sameNumericScope=${JSON.stringify(crossInstanceScopes.map((scope) => scope.map(String)))}; `
      + `results=${crossInstanceResults.map((entry) => entry.status).join(',')}`);
  } finally {
    try {
      if (language) await language.dispose();
    } finally {
      try {
        if (isolatedLanguageA) await isolatedLanguageA.dispose();
      } finally {
        try {
          if (isolatedLanguageB) await isolatedLanguageB.dispose();
        } finally {
          await Promise.all([
            runtimeWasm?.teardown(),
            isolatedRuntimeA?.teardown(),
            isolatedRuntimeB?.teardown(),
          ].filter(Boolean));
        }
      }
    }
  }

  t.diagnostic(`Compiler/WASM exit=0; templates=${generated.totalTemplates}; artifacts=${generatedPaths.length}; wasm=${wasmBytes.length}B sha256=${wasmSha256}`);
  t.diagnostic(`TS SDK=${tsSdkEntryPath}; Runtime=${stagedRuntimeEntryPath}; wasmPath=${wasmPath.slice(repoRoot.length + 1).replaceAll('\\', '/')}`);
});

function ensureTaskTempRoot() {
  if (existsSync(taskTempRoot)) {
    if (lstatSync(taskTempRoot).isSymbolicLink()) throw new Error('G0-T task temp root must not be a link');
  } else {
    mkdirSync(taskTempRoot, { recursive: true });
  }
  const readmePath = resolve(taskTempRoot, 'README.md');
  if (!existsSync(readmePath)) {
    writeFileSync(readmePath,
      '# OFSL Language G0-T generated TypeScript deferred WASM probe\n\n归属：OpenFSN-OFSL Plan0002 G0-T。用途：保留本轮 Compiler/Generator/正式 TypeScript SDK 编译/CMake 与 Node/Web WASM deferred callback 探针的临时输入和证据。保留条件：主代理复核真实 generated TS SDK→Runtime→WASM lane；复核后且无后续验收引用时清理。\n',
      { encoding: 'utf8', flag: 'wx' });
  }
}

function createRunRoot() {
  return mkdtempSync(resolve(taskTempRoot, 'w-'));
}

function readStatusCodes() {
  const header = readFileSync(resolve(repoRoot, 'cpp', 'runtime', 'ofsn_status.h'), 'utf8');
  return Object.fromEntries(['OFSN_OK', 'OFSN_ERR_INVALID_ARG', 'OFSN_ERR_NOT_INITIALIZED', 'OFSN_ERR_BUSY']
    .map((name) => {
      const match = new RegExp(`#define\\s+${name}\\s+(-?\\d+)`, 'u').exec(header);
      assert.ok(match, `${name} is missing from the authoritative status header`);
      return [name, Number(match[1])];
    }));
}

function readOperationStateCodes(header) {
  return Object.fromEntries(['PENDING', 'READY', 'FAILED', 'CANCELLED'].map((state) => {
    const match = new RegExp(`OFSN_LANGUAGE_DEFERRED_OPERATION_${state}\\s*=\\s*(\\d+)`, 'u').exec(header);
    assert.ok(match, `generated Language C header is missing deferred state ${state}`);
    return [state, Number(match[1])];
  }));
}

function formatCommandFailure(label, result) {
  return `${label} failed: status=${result.status ?? 'null'} error=${result.error?.message ?? ''}\nstdout:\n${result.stdout ?? ''}\nstderr:\n${result.stderr ?? ''}`;
}

function resolveGeneratedPath(generatedRoot, outputRoot, relativeOutputPath) {
  const normalized = relativeOutputPath.replaceAll('\\', '/');
  return normalized.startsWith('dist/')
    ? resolve(generatedRoot, normalized.slice('dist/'.length))
    : resolve(outputRoot, relativeOutputPath);
}
