import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import test from 'node:test';

import { buildEmitContext } from '../../scripts/generator/lib/emit-context.mjs';
import { configureOfslRuntime, loadOfslWasm, OfslWasmModule } from '@openfsn/ofsl-runtime';
import { importGeneratedTsSdkFromIdl } from '../framework/generated-ts-sdk-fixture.mjs';

const repoRoot = resolve(import.meta.dirname, '..', '..');
const moduleName = 'direct_string_mixed_matrix';
const sdkSurface = 'DirectStringMixedMatrix';
const shapes = [
  ['stringOnly', [{ name: 'text', type: { type: 'string' } }]],
  ['scalarString', [
    { name: 'count', type: { type: 'int32' } },
    { name: 'text', type: { type: 'string' } },
  ]],
  ['stringBytesScalar', [
    { name: 'text', type: { type: 'string' } },
    { name: 'data', type: { type: 'bytes' } },
    { name: 'count', type: { type: 'int32' } },
  ]],
];
const returnCases = [
  ['void', { type: 'void' }],
  ['scalar', { type: 'int32' }],
  ['optionalScalar', optional({ type: 'int32' })],
  ['string', { type: 'string' }],
  ['optionalString', optional({ type: 'string' })],
  ['bytes', { type: 'bytes' }],
  ['optionalBytes', optional({ type: 'bytes' })],
  ['json', { type: 'Profile' }],
  ['optionalJson', optional({ type: 'Profile' })],
];
const idl = createIdl();
const failures = [];
const context = buildEmitContext({
  idl,
  requestedModuleName: moduleName,
  sdkSurface,
  sdkTargetIds: ['ts', 'cpp_sdk'],
  deliveryProfile: 'test_fixture',
  coreBinding: 'generated_core_anchor',
}, failures);
assert.ok(context, 'mixed direct-string fixture 必须建立 emit context');
assert.deepEqual(failures, [], 'mixed direct-string fixture 不得产生 Generator 错误');

const SdkClass = await importGeneratedTsSdkFromIdl(repoRoot, {
  idl,
  moduleName,
  sdkSurface,
  className: sdkSurface,
});

for (const [shapeName] of shapes) {
  for (const [returnName] of returnCases) {
    for (const authorized of [false, true]) {
      const route = authorized ? 'requires' : 'ordinary';
      const name = functionName(shapeName, returnName, authorized);
      const fn = context.functions.find((candidate) => candidate.name === name);
      assert.ok(fn, `fixture 缺少 ${name}`);

      test(`${shapeName} × ${returnName} × ${route} 可用 target 必须生成完整 mixed carrier`, () => {
        assert.equal(fn.cAbi.cName, fn.cSymbol, '权限要求不得分叉为第二个 C ABI 符号');
        assert.equal(fn.cAbi.requiresAuth, authorized);
        if (authorized) {
          assert.equal(fn.cAbi.prototypeParams[0], 'const ofsn_context_t* context');
        } else {
          assert.equal(fn.cAbi.prototypeParams.some((param) => /ofsn_context_t/u.test(param)), false);
        }
        const targetFailures = collectTargetFailures(fn, authorized);
        assert.deepEqual(targetFailures, [], targetFailures.join('\n'));
      });

      test(`${shapeName} × ${returnName} × ${route} WASM body 必须按 ABI 顺序真实执行`, async () => {
        const harness = createWasmHarness(fn, authorized, returnName);
        const runtime = await prepareRuntime(harness);
        assert.equal(typeof SdkClass[name], 'function', `V2 owner shard 必须发射 static ${name}`);
        const actual = await invokeSdk(runtime, SdkClass, name, authorized, inputValues(shapeName));
        assertRuntimeResult(actual, returnName);
        harness.assertCalls();
        if (isMixedOptionalBufferReturn(fn)) {
          await assertOptionalPresenceTransitions(fn, name, authorized, returnName, shapeName);
        }
      });
    }
  }
}

test('mixed WASM ordinary string 必须按 OK/-3/OK 扩容并复用长度槽', async () => {
  const name = functionName('scalarString', 'string', false);
  const fn = findFunction(name);
  const harness = createMixedBufferStateMachineHarness(fn, false, {
    statuses: [0, -3, 0],
    initialLength: 2,
    outputBytes: new TextEncoder().encode('结果'),
  });
  const runtime = await prepareRuntime(harness);

  assert.equal(await invokeSdk(runtime, SdkClass, name, false, inputValues('scalarString')), '结果');
  assert.deepEqual(harness.capacities(), [0, 2, 6], 'probe/final/retry 容量必须依次为 0/2/6');
  harness.assertStableOutputSlots();
  harness.assertRetryReplacedOutput();
  harness.assertReleased();
});

test('mixed WASM requires optional JSON 必须在重试时保持 ABI、presence 与解码语义', async () => {
  const name = functionName('stringBytesScalar', 'optionalJson', true);
  const fn = findFunction(name);
  const outputBytes = new TextEncoder().encode('{"displayName":"ok"}');
  const harness = createMixedBufferStateMachineHarness(fn, true, {
    statuses: [0, -3, 0],
    initialLength: 3,
    outputBytes,
    presenceValues: [1, 1, 1],
  });
  const runtime = await prepareRuntime(harness);

  assert.deepEqual(await invokeSdk(runtime, SdkClass, name, true, inputValues('stringBytesScalar')), { displayName: 'ok' });
  assert.deepEqual(harness.capacities(), [0, 3, outputBytes.length]);
  assert.deepEqual(harness.presenceValues(), [1, 1, 1], 'probe/final/retry 必须复用同一 presence 槽');
  harness.assertStableOutputSlots();
  harness.assertRetryReplacedOutput();
  harness.assertReleased();
});

test('mixed WASM 同 unit resource + buffer 必须在 B2S 后保持 handle ABI、替换 output owner 并清理', async () => {
  const name = 'inspectSessionPayloadAuthorized';
  const fn = findFunction(name);
  const outputBytes = new TextEncoder().encode('{"displayName":"resource"}');
  const harness = createMixedBufferStateMachineHarness(fn, true, {
    statuses: [0, -3, 0],
    initialLength: 2,
    outputBytes,
    presenceValues: [1, 1, 1],
  });
  const ownerToken = await prepareRuntime(harness);
  // WHY：RFC-0015 以共享 token 对象身份判 owner，raw handle 可能因地址 churn 被复用。
  const session = createSameUnitSession(47n, ownerToken);

  assert.deepEqual(
    await invokeSdk(ownerToken, SdkClass, name, true, [session, new Uint8Array([1, 2, 3])]),
    { displayName: 'resource' },
  );
  assert.equal(session.ownerChecks.length, 1, 'resource 必须仅检查一次当前 SDK 实例 owner token');
  assert.equal(session.ownerChecks[0], ownerToken, 'resource 必须仅接受当前 SDK 实例的共享 owner token 对象');
  assert.equal(session.nativeHandleReads, 1, 'V2 runtime 应复用已经投影的 resource handle 完成 probe/final/retry');
  assert.deepEqual(harness.capacities(), [0, 2, outputBytes.length], 'retry 必须使用 lenPtr 回填的新长度作为 output cap');
  harness.assertStableOutputSlots();
  harness.assertRetryReplacedOutput();
  harness.assertReleased();
});

test('mixed WASM probe/final 错误必须原样优先于 presence 与解码抛出', async (t) => {
  const name = functionName('stringBytesScalar', 'optionalJson', true);
  const fn = findFunction(name);
  for (const scenario of [
    { label: 'probe', statuses: [-5], presenceValues: [2], expectedStatus: -5 },
    { label: 'final', statuses: [0, -7], presenceValues: [1, 2], expectedStatus: -7 },
  ]) {
    await t.test(scenario.label, async () => {
      const sentinel = new Error(`${scenario.label} sentinel`);
      const harness = createMixedBufferStateMachineHarness(fn, true, {
        statuses: scenario.statuses,
        initialLength: 1,
        outputBytes: new Uint8Array([0xff]),
        presenceValues: scenario.presenceValues,
        errors: new Map([[scenario.expectedStatus, sentinel]]),
      });
      const runtime = await prepareRuntime(harness);

      await assert.rejects(
        () => invokeSdk(runtime, SdkClass, name, true, inputValues('stringBytesScalar')),
        (error) => error === sentinel,
        `${scenario.label} 错误不得被 presence 或 JSON 解码错误覆盖`,
      );
      assert.equal(harness.callCount(), scenario.statuses.length);
      harness.assertReleased();
    });
  }
});

test('mixed WASM requires optional JSON 每个分配序号失败都必须清理已取得指针', async (t) => {
  const name = functionName('stringBytesScalar', 'optionalJson', true);
  const fn = findFunction(name);
  for (let failAllocAt = 1; failAllocAt <= 6; failAllocAt += 1) {
    await t.test(`alloc ${failAllocAt}`, async () => {
      const harness = createMixedBufferStateMachineHarness(fn, true, {
        statuses: [0, -3, 0],
        initialLength: 2,
        outputBytes: new TextEncoder().encode('{"displayName":"ok"}'),
        presenceValues: [1, 1, 1],
        failAllocAt,
      });
      const runtime = await prepareRuntime(harness);

      await assert.rejects(
        () => invokeSdk(runtime, SdkClass, name, true, inputValues('stringBytesScalar')),
        new RegExp(`alloc ${failAllocAt} failed`),
      );
      harness.assertReleased();
    });
  }
});

test('mixed WASM retry 再次返回 -3 时必须只重试一次并清理全部指针', async () => {
  const name = functionName('stringBytesScalar', 'optionalJson', true);
  const fn = findFunction(name);
  const sentinel = new Error('retry exhausted');
  const harness = createMixedBufferStateMachineHarness(fn, true, {
    statuses: [0, -3, -3],
    initialLength: 2,
    outputBytes: new Uint8Array([0xff]),
    presenceValues: [1, 1, 2],
    errors: new Map([[-3, sentinel]]),
  });
  const runtime = await prepareRuntime(harness);

  await assert.rejects(
    () => invokeSdk(runtime, SdkClass, name, true, inputValues('stringBytesScalar')),
    (error) => error === sentinel,
    '第二次 -3 必须走既有 toError，且不得继续 presence/JSON 解码',
  );
  assert.equal(harness.callCount(), 3, 'OK/-3/-3 只能执行 probe、final、retry 三次');
  harness.assertStableOutputSlots();
  harness.assertRetryReplacedOutput();
  harness.assertReleased();
});

function createIdl() {
  const functions = {};
  for (const [shapeName, params] of shapes) {
    for (const [returnName, returns] of returnCases) {
      for (const authorized of [false, true]) {
        const name = functionName(shapeName, returnName, authorized);
        functions[name] = v2Function(name, {
          params,
          returns,
          errors: [],
          attributes: {
            async: false,
            requires: authorized ? ['mixed-string.use'] : [],
          },
        });
      }
    }
  }
  functions.createSession = v2Function('createSession', {
      params: [],
      returns: { type: 'Session' },
      errors: [],
      attributes: { async: false, requires: [] },
    });
  functions.destroySession = v2Function('destroySession', {
      params: [{ name: 'session', type: { type: 'Session' } }],
      returns: { type: 'void' },
      errors: [],
      attributes: { async: false, requires: [] },
    });
  functions.inspectSessionPayloadAuthorized = v2Function('inspectSessionPayloadAuthorized', {
      params: [
        { name: 'session', type: { type: 'Session' } },
        { name: 'payload', type: { type: 'bytes' } },
      ],
      returns: optional({ type: 'Profile' }),
      errors: [],
      attributes: { async: false, requires: ['mixed-string.use'] },
    });
  return {
    module: moduleName,
    namespace: 'ofsl.direct_string_mixed_matrix',
    idlVersion: '2.0.0',
    encoding: { composite: 'utf8_json' },
    errors: { values: [] },
    types: {
      Profile: {
        kind: 'struct',
        action: 'move',
        exposure: 'value_type',
        publicOwner: `${moduleName}.Profile`,
        fields: [{ name: 'displayName', type: { type: 'string' } }],
      },
      Session: {
        kind: 'resource',
        lifecycle: { create: 'createSession', destroy: 'destroySession' },
        action: 'move',
        exposure: 'portable_api',
        publicOwner: `${moduleName}.Session`,
        resourceCapability: 'linearized',
        threadSafe: true,
      },
    },
    services: {
      [sdkSurface]: { lifecycle: { create: true, destroy: true }, functions },
    },
  };
}

function v2Function(name, definition) {
  const lifecycle = name === 'createSession' || name === 'destroySession';
  const isCreate = name === 'createSession';
  const isDestroy = name === 'destroySession';
  const publicSubject = lifecycle ? 'session' : snake(name);
  const publicVerb = isCreate ? 'create' : isDestroy ? 'destroy' : 'execute';
  const resourceInputs = definition.params
    .filter((param) => param.type?.type === 'Session')
    .map((param) => param.name);
  const returnsResource = definition.returns?.type === 'Session';
  return {
    ...definition,
    action: 'move',
    exposure: 'portable_api',
    publicOwner: lifecycle || returnsResource
      ? `${moduleName}.Session`
      : `${moduleName}.${sdkSurface}`,
    publicSubject,
    publicVerb,
    publicMethod: isDestroy ? 'dispose' : name,
    cSymbol: `ofsn_${publicSubject}_${publicVerb}`,
    generatedCoreAnchor: `ofsl::${moduleName}::${name}`,
    ...(returnsResource ? {
      resource_result: resourceInputs.length > 0
        ? { relation: 'dependent', dependencies: resourceInputs }
        : { relation: 'independent', dependencies: [] },
    } : {}),
  };
}

function collectTargetFailures(fn, authorized) {
  const cName = fn.cAbi.cName;
  const sources = {
    ts: fn.cAbi.sdk.v2WasmBody,
    cpp_sdk: fn.cAbi.sdk.cppBody,
  };
  const failures = [];
  for (const [target, source] of Object.entries(sources)) {
    if (/OFSN_ERR_NOT_SUPPORTED|NotImplemented|not supported/i.test(source)) {
      failures.push(`${target}: 仍生成 unsupported bridge`);
    }
    if (!source.includes(cName)) failures.push(`${target}: 未调用 ${cName}`);
    if (!targetHasStringCarrier(target, source)) failures.push(`${target}: 缺少 direct-string carrier`);
  }
  return failures;
}

function findFunction(name) {
  const fn = context.functions.find((candidate) => candidate.name === name);
  assert.ok(fn, `fixture 缺少 ${name}`);
  return fn;
}

function targetHasStringCarrier(target, source) {
  if (target === 'ts') return source.includes('textUtf8');
  if (target === 'cpp_sdk') return source.includes('copyInString(text, &ofsl_text_buf_, &ofsl_text_len_)');
  return false;
}

function createWasmHarness(fn, authorized, returnName, presenceValues = [1, 1]) {
  const memory = new FakeMemory();
  const calls = [];
  const cName = fn.cAbi.cName;
  const inputSlots = fn.cAbi.params.reduce((count, param) => count + param.cDecls.length, 0);
  const expectedCount = (authorized ? 1 : 0) + inputSlots + fn.cAbi.returns.cDecls.length;
  const outputBytes = returnName.toLowerCase().includes('json')
    ? new TextEncoder().encode('{"displayName":"ok"}')
    : returnName.toLowerCase().includes('string')
      ? new TextEncoder().encode('结果')
      : new Uint8Array([9, 8, 7]);

  const exports = {
    [cName]: (...args) => {
      calls.push([...args]);
      assert.equal(args.length, expectedCount, `${cName} 实参数量必须匹配 C ABI`);
      assertInputPrefix(args, fn, authorized, memory);
      writeOutput(args, fn, returnName, memory, outputBytes, presenceValues[calls.length - 1] ?? 1);
      return 0;
    },
  };
  const wasm = createRuntime(memory, exports);
  return {
    wasm,
    assertCalls() {
      assert.ok(calls.length > 0, `${cName} 必须真实执行`);
      assert.equal(memory.allocated.size, 0, `${cName} 完成或失败后不得遗留线性内存`);
    },
  };
}

function createMixedBufferStateMachineHarness(fn, authorized, options) {
  const memory = new FakeMemory({ failAllocAt: options.failAllocAt });
  const calls = [];
  const outputSlots = [];
  const cName = fn.cAbi.cName;
  const outputCount = fn.cAbi.returns.cDecls.length;
  const inputSlots = fn.cAbi.params.reduce((count, param) => count + param.cDecls.length, 0);
  const expectedCount = (authorized ? 1 : 0) + inputSlots + outputCount;

  const wasm = createRuntime(memory, {
    [cName]: (...args) => {
      const callIndex = calls.length;
      calls.push([...args]);
      assert.equal(args.length, expectedCount, `${cName} 实参数量必须匹配 C ABI`);
      assertInputPrefix(args, fn, authorized, memory);
      const [outPtr, outCapacity, lenPtr, presentPtr] = args.slice(-outputCount);
      const presentValue = presentPtr === undefined ? undefined : options.presenceValues?.[callIndex] ?? 1;
      outputSlots.push({ outPtr, outCapacity: Number(outCapacity), lenPtr, presentPtr, presentValue });
      if (callIndex === 2) {
        assert.equal(memory.allocated.has(outputSlots[1].outPtr), false, 'retry 前必须释放旧 output');
      }
      const requiredLength = callIndex === 0 ? options.initialLength : options.outputBytes.length;
      memory.writeU64(lenPtr, requiredLength);
      if (presentPtr !== undefined) memory.writeI32(presentPtr, presentValue);
      const status = options.statuses[callIndex] ?? options.statuses.at(-1);
      if (status === 0 && outPtr !== 0) memory.write(outPtr, options.outputBytes);
      return status;
    },
  }, (status) => options.errors?.get(status) ?? new Error(`status ${status}`));

  return {
    wasm,
    callCount: () => calls.length,
    capacities: () => outputSlots.map((slot) => slot.outCapacity),
    presenceValues: () => outputSlots.map((slot) => slot.presentValue),
    assertStableOutputSlots() {
      assert.ok(outputSlots.length >= 2, '必须至少执行 probe 与 final');
      assert.ok(outputSlots.every((slot) => slot.lenPtr === outputSlots[0].lenPtr), '所有调用必须复用 lenPtr');
      if (fn.cAbi.returns.isOptionalReturn) {
        assert.ok(outputSlots.every((slot) => slot.presentPtr === outputSlots[0].presentPtr), '所有调用必须复用 outPresentPtr');
      }
    },
    assertRetryReplacedOutput() {
      assert.equal(outputSlots.length, 3, '重试状态机必须恰好调用三次');
      assert.equal(outputSlots[0].outPtr, 0, 'probe 不得提供 output buffer');
      assert.notEqual(outputSlots[1].outPtr, 0, 'final 必须提供首次 output buffer');
      assert.notEqual(outputSlots[2].outPtr, outputSlots[1].outPtr, 'retry 必须使用新 output buffer');
    },
    assertReleased() {
      assert.equal(memory.allocated.size, 0, `${cName} 完成或失败后不得遗留线性内存`);
      assert.deepEqual(memory.duplicateFrees, [], `${cName} 不得重复释放已分配指针`);
    },
  };
}

async function invokeSdk(wasm, sdk, name, requiresContext, args) {
  if (!requiresContext) return sdk[name](...args);
  const context = await wasm.createContext([]);
  try {
    return await sdk[name](context, ...args);
  } finally {
    await context.destroy();
  }
}

async function prepareRuntime(harness) {
  harness.wasm.instance.__ofslRuntimeAdapter = { createContext: async () => 29n };
  configureOfslRuntime({ moduleFactories: { [moduleName]: () => harness.wasm.instance } });
  return loadOfslWasm(moduleName);
}

function assertInputPrefix(args, fn, authorized, memory) {
  let index = 0;
  if (authorized) assert.equal(args[index++], 29n, 'context 必须是绝对首个参数');
  for (const param of fn.cAbi.params) {
    if (param.marshalKind === 'string' || param.marshalKind === 'buffer') {
      const pointer = args[index++];
      const length = Number(args[index++]);
      const bytes = memory.read(pointer, length);
      const expected = param.marshalKind === 'string'
        ? new TextEncoder().encode('hello')
        : new Uint8Array([1, 2, 3]);
      assert.deepEqual([...bytes], [...expected], `${param.name} pointer+length 顺序错误`);
    } else if (param.marshalKind === 'resource') {
      assert.equal(args[index++], 47n, `${param.name} 必须投影同 unit resource native handle`);
    } else {
      assert.equal(args[index++], 7, `${param.name} scalar 顺序错误`);
    }
  }
}

function createRuntime(memory, exports, toError = (status) => new Error(`status ${status}`)) {
  return new OfslWasmModule(moduleName, {
    HEAPU8: memory.heap,
    ptrSize: 4,
    exports: {
      ...exports,
      ofsn_alloc: (size) => memory.alloc(Number(size)),
      ofsn_free: (pointer) => memory.free(pointer),
      ofsn_status_name_get: (status) => { throw toError(status); },
      ofsn_context_destroy: () => 0,
    },
  });
}

function createSameUnitSession(nativeHandle, ownerToken) {
  const ownerChecks = [];
  let nativeHandleReads = 0;
  return {
    get liveHandle() {
      nativeHandleReads += 1;
      return nativeHandle;
    },
    assertOwner(actualOwnerToken) {
      ownerChecks.push(actualOwnerToken);
      assert.equal(actualOwnerToken, ownerToken, 'resource 不得跨 SDK/WASM owner token 使用');
    },
    get ownerChecks() {
      return ownerChecks;
    },
    get nativeHandleReads() {
      return nativeHandleReads;
    },
  };
}

function writeOutput(args, fn, returnName, memory, outputBytes, presentValue) {
  const outputCount = fn.cAbi.returns.cDecls.length;
  if (outputCount === 0) return;
  const outputArgs = args.slice(-outputCount);
  if (fn.cAbi.returns.abiKind === 'scalar') {
    memory.writeI32(outputArgs[0], 42);
    if (fn.cAbi.returns.isOptionalReturn) memory.writeI32(outputArgs[1], presentValue);
    return;
  }
  const [outPtr, , lenPtr, presentPtr] = outputArgs;
  memory.writeU64(lenPtr, outputBytes.length);
  if (presentPtr !== undefined) memory.writeI32(presentPtr, presentValue);
  if (outPtr !== 0) memory.write(outPtr, outputBytes);
}

function assertRuntimeResult(actual, returnName) {
  if (returnName === 'void') return assert.equal(actual, undefined);
  if (returnName === 'scalar' || returnName === 'optionalScalar') return assert.equal(actual, 42);
  if (returnName === 'string' || returnName === 'optionalString') return assert.equal(actual, '结果');
  if (returnName === 'json' || returnName === 'optionalJson') {
    return assert.deepEqual(actual, { displayName: 'ok' }, 'Canonical JSON 必须在 SDK 中解码');
  }
  assert.ok(actual instanceof Uint8Array, 'bytes 返回必须保持 Uint8Array');
  assert.deepEqual([...actual], [9, 8, 7]);
}

async function assertOptionalPresenceTransitions(fn, name, authorized, returnName, shapeName) {
  for (const scenario of [
    { presence: [0], label: 'probe absent' },
    { presence: [1, 0], label: 'final absent' },
  ]) {
    const harness = createWasmHarness(fn, authorized, returnName, scenario.presence);
    const runtime = await prepareRuntime(harness);
    assert.equal(await invokeSdk(runtime, SdkClass, name, authorized, inputValues(shapeName)), null, `${scenario.label} 必须返回 null`);
    harness.assertCalls();
  }
  for (const presence of [[2], [1, 2]]) {
    const harness = createWasmHarness(fn, authorized, returnName, presence);
    const runtime = await prepareRuntime(harness);
    await assert.rejects(
      () => invokeSdk(runtime, SdkClass, name, authorized, inputValues(shapeName)),
      /optional out_present must be 0 or 1/,
    );
    harness.assertCalls();
  }
}

function isMixedOptionalBufferReturn(fn) {
  return fn.cAbi.returns.isOptionalReturn
    && ['bytes', 'string', 'utf8_json'].includes(fn.cAbi.returns.abiKind)
    && fn.cAbi.params.some((param) => ['scalar', 'resource'].includes(param.abiKind));
}

function inputValues(shapeName) {
  if (shapeName === 'stringOnly') return ['hello'];
  if (shapeName === 'scalarString') return [7, 'hello'];
  return ['hello', new Uint8Array([1, 2, 3]), 7];
}

function functionName(shapeName, returnName, authorized) {
  return `${shapeName}${returnName[0].toUpperCase()}${returnName.slice(1)}${authorized ? 'Authorized' : ''}`;
}

function snake(value) {
  return value.replace(/([a-z0-9])([A-Z])/gu, '$1_$2').toLowerCase();
}

function optional(item) {
  return { type: 'optional', item };
}

class FakeMemory {
  constructor({ failAllocAt = 0 } = {}) {
    this.next = 64;
    this.heap = new Uint8Array(new ArrayBuffer(64 * 1024));
    this.view = new DataView(this.heap.buffer);
    this.allocated = new Set();
    this.allocCount = 0;
    this.failAllocAt = failAllocAt;
    this.duplicateFrees = [];
  }
  alloc(size) {
    this.allocCount += 1;
    if (this.allocCount === this.failAllocAt) throw new Error(`alloc ${this.allocCount} failed`);
    const pointer = this.next;
    this.next += Math.max(Number(size), 1) + 16;
    assert.ok(this.next < this.heap.byteLength, 'fixture 线性内存必须足以容纳本次测试分配');
    this.allocated.add(pointer);
    return pointer;
  }
  free(pointer) {
    if (!this.allocated.has(pointer)) this.duplicateFrees.push(pointer);
    this.allocated.delete(pointer);
  }
  write(pointer, value) { this.heap.set(new Uint8Array(value), Number(pointer)); }
  read(pointer, length) { return this.heap.slice(Number(pointer), Number(pointer) + Number(length)); }
  writeI32(pointer, value) { this.view.setInt32(Number(pointer), Number(value), true); }
  readI32(pointer) { return this.view.getInt32(Number(pointer), true); }
  writeU64(pointer, value) { this.view.setBigUint64(Number(pointer), BigInt(value), true); }
  readU64AsSafeNumber(pointer) { return Number(this.view.getBigUint64(Number(pointer), true)); }
}
