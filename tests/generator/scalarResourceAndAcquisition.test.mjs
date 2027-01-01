// Plan 0025 第三轮 RED：覆盖 resource carrier、混合参数索引与分配失败时的所有权闭环。
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { buildEmitContext } from '../../scripts/generator/lib/emit-context.mjs';

const targets = ['ts', 'cpp_sdk'];

test('direct resource input 必须是合法 C handle，并在 C/C++/WASM 保留 owner 检查', () => {
  const { context, failures } = buildContext(resourceFixture());
  assert.deepEqual(failures, []);
  for (const name of ['readCount', 'maybeCount', 'inspectSession']) {
    const fn = findFunction(context, name);
    assert.deepEqual(fn.cAbi.params[0].cDecls, ['ofsn_acquisitionprobe_session_t* session']);
    assert.match(fn.cAbi.glueBody, /session->owner != ctx/);
    // WHY：v3 Header-Only C++ SDK 按共享 owner tag 判活，避免 raw handle 地址复用导致旧 resource 复活。
    assert.match(fn.cAbi.sdk.cppBody, /session\.bindingIsLiveFor\(/);
    assert.match(fn.cAbi.sdk.v2WasmBody, /session\.nativeHandle/);
  }
});

test('C++ multi-buffer acquisition 必须以零异常 RAII OfsnAllocGuard 逐项获取并在失败时安全释放', () => {
  const { context, failures } = buildContext(acquisitionFixture());
  assert.deepEqual(failures, []);
  for (const name of ['multiScalar', 'multiOptional', 'multiOut', 'multiVoid']) {
    const body = findFunction(context, name).cAbi.sdk.cppBody;
    assert.doesNotMatch(body, /\btry\s*\{|\bcatch\s*\(|\bthrow\b/, `${name} 零异常 C++ SDK 不得含 try/catch/throw`);
    let previousGuard = -1;
    for (const buffer of ['first', 'second', 'third']) {
      const copyCall = body.indexOf(`copyInBytes(${buffer}, &ofsl_${buffer}_buf_, &ofsl_${buffer}_len_)`);
      const guardDecl = body.indexOf(`OfsnAllocGuard ofsl_${buffer}_guard_(ofsl_${buffer}_buf_)`);
      assert.ok(copyCall > previousGuard, `${name}.${buffer} 必须按序经 copyInBytes 获取`);
      assert.ok(guardDecl > copyCall, `${name}.${buffer} 获取后必须立即绑定 RAII OfsnAllocGuard`);
      previousGuard = guardDecl;
    }
  }
});

for (const name of ['multiScalar', 'multiOptional', 'multiOut', 'multiVoid']) {
  test(`WASM ${name} 的第二次 alloc/write/export 异常必须释放全部已获得指针`, async () => {
    const { context, failures } = buildContext(acquisitionFixture());
    assert.deepEqual(failures, []);
    const body = findFunction(context, name).cAbi.sdk.v2WasmBody;
    assert.doesNotMatch(body, /not supported by the generated WASM SDK bridge/);
    const outputAllocations = name === 'multiVoid' ? [] : [{ failAllocAt: 4 }];
    if (name === 'multiOptional') outputAllocations.push({ failAllocAt: 5 });
    for (const scenario of [
      { failAllocAt: 2 }, ...outputAllocations, { failWriteAt: 2 }, { failExport: true },
    ]) {
      const result = await executeWasmBody(body, ['first', 'second', 'third', ...(name === 'multiVoid' ? ['mode'] : [])], scenario);
      assert.equal(result.threw, true, `${name} 场景必须注入异常`);
      assert.deepEqual([...result.live], [], `${name} 异常后不得残留线性内存`);
    }
  });
}

test('buffer-only void/auth-void active 必须实现 pointer+length 与权限顺序', () => {
  const { context, failures } = buildContext(bufferVoidFixture());
  assert.deepEqual(failures, []);
  for (const name of ['bufferVoid', 'bufferVoidAuth']) {
    const fn = findFunction(context, name);
    const cName = fn.cAbi.cName;
    for (const [target, body] of Object.entries({ wasm: fn.cAbi.sdk.v2WasmBody })) {
      assert.doesNotMatch(body, /not supported|NotImplemented|LogicException/, `${name}.${target} 不得 fallback`);
      assert.match(body, new RegExp(cName));
      assert.match(body, /first/);
      assert.match(body, /second/);
    }
    assert.match(fn.cAbi.sdk.cppBody, new RegExp(`${cName}\\([^;]*first[^;]*second`, 's'));
    if (fn.cAbi.requires.length) {
      assert.equal(fn.cAbi.requiresAuth, true);
      assert.match(fn.cAbi.signature, /const ofsn_context_t\* context, ofsn_acquisitionprobe_t\* ctx, const uint8_t\* first, uint64_t first_len/);
      assert.equal(fn.cAbi.prototypeParams[0], 'const ofsn_context_t* context',
        '非空 requires 的 canonical symbol 必须把 context 放在绝对参数 0');
    }
  }
});

test('zero-length multi-buffer 必须经 copyInBytes 投影 null pointer + len=0，并保持 auth 参数在输入前', () => {
  const { context, failures } = buildContext(acquisitionFixture(true));
  assert.deepEqual(failures, []);
  const fn = findFunction(context, 'multiScalar');
  assert.match(fn.cAbi.sdk.cppBody, /copyInBytes\(first, &ofsl_first_buf_, &ofsl_first_len_\)/);
  assert.match(fn.cAbi.sdk.cppBody, /copyInBytes\(second, &ofsl_second_buf_, &ofsl_second_len_\)/);
  assert.match(fn.cAbi.sdk.cppBody, /copyInBytes\(third, &ofsl_third_buf_, &ofsl_third_len_\)/);
  assert.match(fn.cAbi.sdk.v2WasmBody, /first\.byteLength\s*===\s*0\s*\?\s*0/);
  assert.match(fn.cAbi.sdk.v2WasmBody, /second\.byteLength\s*===\s*0\s*\?\s*0/);
  assert.match(fn.cAbi.sdk.v2WasmBody, /third\.byteLength\s*===\s*0\s*\?\s*0/);
  assert.match(fn.cAbi.signature, /const ofsn_context_t\* context, ofsn_acquisitionprobe_t\* ctx, const uint8_t\* first/);
});

function buildContext(idl) {
  const failures = [];
  const context = buildEmitContext({
    idl, requestedModuleName: 'acquisitionprobe', sdkSurface: 'AcquisitionProbe',
    sdkTargetIds: targets, coreBinding: 'generated_core_anchor', deliveryProfile: 'test_fixture',
  }, failures);
  return { context, failures };
}

function resourceFixture() {
  return fixture({
    echoUint64: fn([input('value', 'uint64')], { type: 'uint64' }),
    createSession: fn([], { type: 'Session' }),
    destroySession: fn([input('session', 'Session')]),
    readCount: fn([input('session', 'Session')], { type: 'int32' }),
    maybeCount: fn([input('session', 'Session')], { type: 'optional', item: { type: 'int32' } }),
    inspectSession: fn([input('session', 'Session'), output('count', 'int32')]),
    inspectNamedHandle: fn([input('handle', 'Session'), output('count', 'int32')]),
    touchSession: fn([input('session', 'Session')]),
  }, {
    Session: { kind: 'resource', lifecycle: { create: 'createSession', destroy: 'destroySession' } },
  });
}

function acquisitionFixture(requiresAuth = false) {
  const params = [input('first', 'bytes'), input('second', 'bytes'), input('third', 'bytes')];
  const requires = requiresAuth ? ['acquisition.use'] : [];
  return fixture({
    multiScalar: fn(params, { type: 'int32' }, requires),
    multiOptional: fn(params, { type: 'optional', item: { type: 'int32' } }, requires),
    multiOut: fn([...params, output('count', 'int32')], { type: 'void' }, requires),
    multiVoid: fn([...params, input('mode', 'int32')], { type: 'void' }, requires),
  });
}

function bufferVoidFixture() {
  const params = [input('first', 'bytes'), input('second', 'Payload')];
  return fixture({
    bufferVoid: fn(params), bufferVoidAuth: fn(params, { type: 'void' }, ['acquisition.use']),
  }, { Payload: { kind: 'struct', fields: [{ name: 'value', type: { type: 'int32' } }] } });
}

function resourceTypes() {
  return {
    Mode: { kind: 'enum', values: [{ name: 'FIRST', value: 1 }, { name: 'SECOND', value: 2 }] },
    Session: { kind: 'resource', lifecycle: { create: 'createSession', destroy: 'destroySession' } },
  };
}

function fixture(functions, types = {}) {
  const moduleName = 'acquisitionprobe';
  const serviceName = 'AcquisitionProbe';
  const v2Types = Object.fromEntries(Object.entries(types).map(([name, definition]) => [name, {
    ...definition,
    action: 'move',
    exposure: definition.kind === 'resource' ? 'portable_api' : 'value_type',
    publicOwner: `${moduleName}.${name}`,
    ...(definition.kind === 'resource' ? { resourceCapability: 'linearized', threadSafe: true } : {}),
  }]));
  const v2Functions = Object.fromEntries(Object.entries(functions).map(([name, definition]) => {
    const lifecycle = Object.entries(v2Types).find(([, type]) => type.kind === 'resource'
      && (type.lifecycle?.create === name || type.lifecycle?.destroy === name));
    const [resourceName, resourceType] = lifecycle ?? [];
    const isDestroy = resourceType?.lifecycle?.destroy === name;
    const returnedResource = Object.entries(v2Types).find(([typeName, type]) => (
      type.kind === 'resource' && definition.returns?.type === typeName
    ));
    const [resultResourceName, resultResourceType] = returnedResource ?? [];
    const subject = lifecycle ? snake(resourceName) : snake(name);
    const verb = isDestroy ? 'destroy' : resourceType?.lifecycle?.create === name ? 'create' : 'convert';
    const publicOwner = lifecycle
      ? resourceType.publicOwner
      : resultResourceType?.publicOwner ?? `${moduleName}.${serviceName}`;
    const resourceInputs = definition.params
      .filter((param) => v2Types[param.type?.type]?.kind === 'resource')
      .map((param) => param.name);
    return [name, {
      ...definition,
      action: 'move',
      exposure: 'portable_api',
      publicOwner,
      publicSubject: subject,
      publicVerb: verb,
      publicMethod: isDestroy ? 'dispose' : name,
      cSymbol: `ofsn_${subject}_${verb}`,
      generatedCoreAnchor: `ofsl::${moduleName}::${name}`,
      ...(resultResourceName ? {
        resource_result: resourceInputs.length > 0
          ? { relation: 'dependent', dependencies: resourceInputs }
          : { relation: 'independent', dependencies: [] },
      } : {}),
    }];
  }));
  return {
    encoding: { composite: 'utf8_json' }, errors: { values: [] }, idlVersion: '2.0.0',
    module: moduleName, namespace: 'ofsl.acquisitionprobe', types: v2Types,
    services: { [serviceName]: { lifecycle: { create: true, destroy: true }, functions: v2Functions } },
  };
}

function fn(params, returns = { type: 'void' }, requires = []) {
  return { params, returns, errors: [], attributes: { async: false, requires } };
}

function input(name, type) { return { name, type: { type } }; }
function output(name, type) { return { name, direction: 'out', type: { type } }; }

function findFunction(context, name) {
  const fnModel = context.functions.find((item) => item.name === name);
  assert.ok(fnModel, `缺少 function model: ${name}`);
  return fnModel;
}

function assertNodeReadArgument(body, kind, param, index, label) {
  const patterns = {
    buffer: new RegExp(`CopyUint8ArrayArgument\\(env, args\\[${index}\\], "${param}"`),
    resource: new RegExp(`ReadResourceHandle\\(env, args\\[${index}\\][^\n]*"Session"[^\n]*${param}`),
    scalar: new RegExp(`napi_get_value_[a-z0-9_]+\\(env, args\\[${index}\\], &${param}_value`),
  };
  assert.match(body, patterns[kind], `${label} 必须读取 args[${index}]`);
}

function syncFunction(body, name) {
  const marker = `napi_value ${pascal(name)}Sync`;
  const start = body.indexOf(marker);
  assert.ok(start >= 0, `缺少 ${marker}`);
  return body.slice(start);
}

function readFailureBlock(sync, param) {
  const anchor = param === 'session' ? 'ReadResourceHandle' : 'napi_get_value_';
  const start = sync.indexOf(anchor);
  assert.ok(start >= 0, `缺少 ${param} 读取失败块`);
  const end = sync.indexOf('\n  }', start);
  assert.ok(end > start);
  return sync.slice(start, end + 4);
}

async function executeWasmBody(body, paramNames, scenario) {
  const javascript = body.replace(
    /\(this\.wasm\.exports\['([^']+)'\]\s+as\s+\(\.\.\.args:\s*any\[\]\)\s*=>\s*number\)/g,
    "this.wasm.exports['$1']",
  );
  const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
  const run = new AsyncFunction(...paramNames, javascript);
  const state = { allocCount: 0, writeCount: 0, next: 8, live: new Set(), threw: false };
  const mem = {
    alloc(size) {
      state.allocCount += 1;
      if (state.allocCount === scenario.failAllocAt) throw new Error('alloc injection');
      const ptr = state.next; state.next += Math.max(8, Number(size)); state.live.add(ptr); return ptr;
    },
    free(ptr) { state.live.delete(ptr); },
    write() { state.writeCount += 1; if (state.writeCount === scenario.failWriteAt) throw new Error('write injection'); },
    readI32() { return 0; }, read() { return new Uint8Array(8); }, readPtr() { return 8; },
    readI64() { return 0n; }, readU64() { return 0n; }, readU64AsSafeNumber() { return 0; },
  };
  const owner = {
    liveHandle: 1n, auth: null,
    wasm: {
      call(callback) { return callback(mem); },
      exports: new Proxy({}, { get: () => () => { if (scenario.failExport) throw new Error('export injection'); return 0; } }),
      toError(_module, status) { return new Error(`status ${status}`); },
    },
  };
  try {
    await run.call(owner, ...paramNames.map((name) => name === 'mode' ? 1 : new Uint8Array([1, 2])));
  } catch {
    state.threw = true;
  }
  return state;
}

function pascal(value) { return String(value).replace(/(^|_)([a-z0-9])/g, (_, _p, char) => char.toUpperCase()); }
function snake(value) { return String(value).replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase(); }
