// composite test-only harness：用生成 TS SDK + fake byte boundary 验证 typed args 的 canonical JSON 往返。
import assert from 'node:assert/strict';

import { encodeOfslCanonicalJson, decodeOfslCanonicalJson } from '@openfsn/ofsl-runtime';
import { isTypedArgsInput } from '../decode-input.mjs';
import { invokeSdkMethod } from '../invoke-sdk-method.mjs';
import { importGeneratedTsSdkFromIdl } from '../generated-ts-sdk-fixture.mjs';
import { repoRoot } from '../matrix-runner.mjs';

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const HANDLE = 9101;

/**
 * @param {'test-wasm' | 'test-native'} lane
 * @param {import('../adapter-context.mjs').AdapterContext} ctx
 */
export async function createCompositeHarnessAdapter(lane, ctx) {
  assert.ok(['test-wasm', 'test-native'].includes(lane), `未知 test-only harness lane: ${lane}`);
  const SdkClass = await importGeneratedTsSdkFromIdl(repoRoot, {
    idl: ctx.idlInfo.raw,
    moduleName: ctx.module,
    sdkSurface: ctx.manifest?.sdkSurface,
  });
  const state = { pending: null };
  const functionMap = buildFunctionMap(ctx);
  const fakeBoundary = createFakeBoundary(ctx, lane, functionMap, state);
  const sdk = new SdkClass(fakeBoundary, HANDLE);

  return {
    async invoke(method, args) {
      state.pending = { method, args };
      const fn = functionMap.get(method);
      assert.ok(fn, `未知 fixture 方法: ${method}`);
      const result = await invokeSdkMethod(sdk, method, args);
      return normalizeResultForMatrix(fn.returns, result, ctx.idlInfo.raw.types ?? {});
    },
    _sdk: sdk,
  };
}

export async function destroyCompositeHarnessAdapter(handle) {
  void handle;
}

function createFakeBoundary(ctx, lane, functionMap, state) {
  return {
    async callBytesVector(functionName, handle, inputs) {
      return runBoundaryCall(ctx, lane, functionMap, state, functionName, handle, inputs, false);
    },
    async callOptionalBytesVector(functionName, handle, inputs) {
      return runBoundaryCall(ctx, lane, functionMap, state, functionName, handle, inputs, true);
    },
  };
}

function runBoundaryCall(ctx, lane, functionMap, state, functionName, handle, inputs, optionalReturn) {
  assert.equal(handle, HANDLE, `${lane} handle 不一致`);
  const pending = state.pending;
  assert.ok(pending, `${lane} 缺少待验证调用状态`);
  const fn = functionMap.get(pending.method);
  assert.ok(fn, `${lane} 未知待验证方法: ${pending.method}`);
  assert.equal(functionName, fn.cName, `${lane} C ABI 函数名不一致`);
  assert.equal(optionalReturn, fn.returns?.type === 'optional', `${lane} optional lane 选择不一致`);

  const values = getInputValues(pending.args);
  assert.equal(inputs.length, fn.params.length, `${lane} 输入参数个数不一致`);
  assert.equal(values.length, fn.params.length, `${lane} typed args 个数不一致`);

  const decodedArgs = fn.params.map((param, index) => {
    const actualText = decoder.decode(inputs[index]);
    const expectedText = encodeOfslCanonicalJson(param.type, values[index], { types: ctx.idlInfo.raw.types ?? {} });
    assert.equal(actualText, expectedText, `${lane}/${pending.method} 第 ${index} 个参数 wire 不一致`);
    const decodedValue = decodeOfslCanonicalJson(param.type, actualText, { types: ctx.idlInfo.raw.types ?? {} });
    assert.deepEqual(normalizeForAssert(decodedValue), normalizeForAssert(values[index]), `${lane}/${pending.method} 第 ${index} 个参数 decode 不一致`);
    return decodedValue;
  });

  const responseValue = runHarnessMethod(lane, pending.method, decodedArgs);
  if (responseValue === null) {
    return null;
  }
  return encoder.encode(encodeOfslCanonicalJson(optionalReturn ? fn.returns.item : fn.returns, responseValue, {
    types: ctx.idlInfo.raw.types ?? {},
  }));
}

export function buildFunctionMap(ctx) {
  const map = new Map();
  for (const service of Object.values(ctx.idlInfo.raw.services ?? {})) {
    for (const [name, fn] of Object.entries(service.functions ?? {})) {
      map.set(name, {
        ...fn,
        cName: `ofsn_${ctx.module}_${toSnakeCase(name)}`,
      });
    }
  }
  return map;
}

export function getInputValues(args) {
  if (isTypedArgsInput(args)) {
    return args.values;
  }
  return [args];
}

export function runHarnessMethod(lane, method, args) {
  if (method === 'projectProfile') {
    const [profile, tags, note] = args;
    return {
      name: `${profile.name}:harness`,
      blob: profile.blob,
      scores: copyRecord(profile.scores, { tagCount: BigInt(tags.length) }),
      tags: [...tags, 'harness'],
      note,
      labels: copyRecord(profile.labels, { lane: [note === null ? null : String(note)] }),
      ratio: note === null ? 0 : profile.ratio,
    };
  }
  if (method === 'maybeProfile') {
    const [profile] = args;
    if (profile.note === null) {
      return null;
    }
    return {
      name: `${profile.name}:harness`,
      blob: profile.blob,
      scores: copyRecord(profile.scores, {}),
      tags: [...profile.tags, 'harness'],
      note: profile.note,
      labels: copyRecord(profile.labels, { lane: [profile.note] }),
      ratio: 0,
    };
  }
  throw new Error(`未实现的 harness 方法: ${method}`);
}

export function normalizeResultForMatrix(typeRef, value, types) {
  if (value === null) {
    return null;
  }
  return JSON.parse(encodeOfslCanonicalJson(typeRef, value, { types }));
}

export function normalizeForAssert(value) {
  if (value instanceof Uint8Array) {
    return { __bytesHex: Buffer.from(value).toString('hex') };
  }
  if (typeof value === 'bigint') {
    return { __integer: value.toString() };
  }
  if (typeof value === 'number' && Number.isSafeInteger(value)) {
    return { __integer: value.toString() };
  }
  if (Array.isArray(value)) {
    return value.map((item) => normalizeForAssert(item));
  }
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, item]) => [key, normalizeForAssert(item)]),
    );
  }
  return value;
}

function copyRecord(record, additions) {
  return Object.assign(Object.create(null), record, additions);
}

function toSnakeCase(value) {
  return value.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase();
}
