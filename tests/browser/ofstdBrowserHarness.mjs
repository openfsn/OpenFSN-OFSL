import { createBrowserOwnerDispatch } from './ofstdBrowserOwnerDispatch.mjs';

export async function executeBrowserGate(units, plan, runtimeUrl) {
  const runtime = await import(runtimeUrl);
  runtime.configureOfslRuntime({ moduleUrls: Object.fromEntries(units.map((unit) => [
    unit.name, new URL(`/dist/wasm/${unit.name}/${unit.name}.js`, location.href).href,
  ])) });
  const sdks = new Map();
  const observations = [];
  try {
    for (const unit of units.filter((item) => item.mode !== 'foundation')) {
      const exports = await import(`/dist/sdk/modules/${unit.name}/ts/dist/${unit.sdkSurface}.js`);
      sdks.set(unit.name, createBrowserOwnerDispatch(unit, exports));
    }
    const foundationUnit = units.find((unit) => unit.mode === 'foundation');
    const foundation = await runtime.loadOfslWasm(foundationUnit.name);
    const { SecureRandom } = await import('/dist/sdk/modules/foundation/ts/Foundation.js');
    for (const vector of foundationUnit.cases) {
      observations.push(await observe(`foundation/${vector.id}`, 'foundation', () =>
        runFoundationVector(foundation, SecureRandom, foundationUnit.globalSymbols, vector)));
    }
    for (const unit of units.filter((item) => item.mode === 'vectors')) {
      const sdk = sdks.get(unit.name);
      for (const vector of unit.cases) {
        observations.push(await observe(`${unit.name}/${vector.id}`, unit.name, () => vector.steps
          ? runBrowserSequence(sdk, vector.steps)
          : vector.scenario ? runScenario(sdk, vector.scenario)
            : sdk.invoke(vector.method, decodeTransport(vector.args))));
      }
    }
    const collections = await runCollections(sdks.get('collections'));
    const execution = await runExecution(sdks.get('execution'));
    const multiWasmIsolation = await runMultiWasmIsolation(units, runtime);
    const coverage = {
      level: 'full-vector', foundation: plan.foundation, vectorCorpus: plan.vectorCorpus,
      collections: collections.checks, execution: execution.checks,
      total: plan.foundation + plan.vectorCorpus + collections.checks + execution.checks,
      multiWasmIsolation, skipped: plan.skipped,
    };
    return { ok: true, status: 'passed', coverageLevel: 'full-vector', coverage, observations, suites: { collections, execution } };
  } finally {
    let firstError;
    for (const sdk of [...sdks.values()].reverse()) {
      try { await sdk.destroy(); } catch (error) { firstError ??= error; }
    }
    if (firstError) throw firstError;
  }
}

async function runFoundationVector(wasm, SecureRandom, symbols, vector) {
  switch (vector.operation) {
    case 'alloc': {
      const pointer = wasm.mem.alloc(vector.size);
      try { return { null: pointer === 0 || pointer === 0n }; } finally { wasm.mem.free(pointer); }
    }
    case 'free': wasm.mem.free(0); return { status: 0 };
    case 'status': return {
      name: wasm.mem.readCString(wasm.getExport(symbols.ofsn_status_name)(vector.status)),
      message: wasm.mem.readCString(wasm.getExport(symbols.ofsn_status_message)(vector.status)),
    };
    case 'random': {
      const bytes = new Uint8Array(vector.length);
      await SecureRandom.fill(bytes);
      return { length: bytes.length };
    }
    case 'abiVersion': return { version: await wasm.callNoHandle(symbols.ofsn_abi_get_version, [], 'uint64') };
    case 'capabilityVersion': return wasm.callNoHandle(symbols.ofsn_abi_get_capability_version, [vector.capability], {
      outputs: [{ name: 'version', kind: 'uint64' }, { name: 'supported', kind: 'bool' }],
    });
    default: throw new Error(`未知 Foundation operation：${vector.operation}`);
  }
}

async function observe(key, moduleName, run) {
  try { return { key, kind: 'value', value: encodeTransport(await run()) }; }
  catch (error) {
    return { key, kind: 'error', error: {
      code: error?.code, name: error?.name, module: error?.module ?? moduleName,
      message: error?.message, nativeErrorType: error?.constructor?.name,
    } };
  }
}

async function runBrowserSequence(sdk, steps) {
  const saved = new Map();
  const observations = [];
  for (const step of steps) {
    let observation;
    try {
      const value = await sdk.invoke(step.method, decodeTransport(step.args, saved));
      observation = { id: step.id, kind: 'value', value };
      if (step.saveAs !== undefined) saved.set(step.saveAs, value);
    } catch (error) {
      observation = { id: step.id, kind: 'error', error: {
        code: error?.code, name: error?.name, module: error?.module ?? 'unknown',
        message: error?.message, nativeErrorType: error?.constructor?.name,
      } };
    }
    if (observation.kind === 'value') for (const name of step.destroyRefs) saved.delete(name);
    observations.push(observation);
  }
  return { steps: observations };
}

async function runScenario(sdk, scenario) {
  if (scenario === 'deterministicRandomKat') {
    const engine = await sdk.invoke('engineCreate', [5489n, 1]);
    try {
      return { bytes: await sdk.invoke('engineFillBytes', [engine, 10n]), next: await sdk.invoke('engineNextUint64', [engine]) };
    } finally { await sdk.invoke('engineDestroy', [engine]); }
  }
  if (scenario === 'atomicKat') {
    const value = await sdk.invoke('valueCreate', [5, 1n]);
    try {
      const previous = await sdk.invoke('valueFetchCalculate', [value, 1, 2n, 5]);
      const exchange = await sdk.invoke('valueCompareExchange', [value, 3n, 5n, 5, 5]);
      return { previous, observed: exchange.observed, exchanged: exchange.exchanged, value: await sdk.invoke('valueLoad', [value, 5]) };
    } finally { await sdk.invoke('valueDestroy', [value]); }
  }
  if (scenario === 'synchronizationKat') {
    const queue = await sdk.invoke('boundedQueueCreate', [15, 2n, 32n]);
    try {
      await sdk.invoke('boundedQueuePut', [queue, 42n, Uint8Array.of(1, 2, 3), 0n, 0]);
      const result = await sdk.invoke('boundedQueueTake', [queue, 0n, 0]);
      await sdk.invoke('boundedQueueClose', [queue]);
      return { scalar: result.scalarPayload, bytes: result.bytesPayload, present: result.present };
    } finally { await sdk.invoke('boundedQueueDestroy', [queue]); }
  }
  throw new Error(`未知 OFSTD scenario：${scenario}`);
}

async function runCollections(sdk) {
  let checks = 0;
  const one = await sdk.invoke('valueCreate', [8, 1n, new Uint8Array()]);
  const clone = await sdk.invoke('valueClone', [one]);
  assertEqual(await sdk.invoke('valueGetKind', [clone]), 8);
  assertEqual(await sdk.invoke('valueGetScalar', [clone]), 1n);
  assertEqual(clone === one, false);
  checks += 3;
  const encoded = await sdk.invoke('valueEncodeCanonicalJson', [clone]);
  const decoded = await sdk.invoke('valueDecodeCanonicalJson', [8, encoded, 8, 32n, 1024n]);
  assertEqual(await sdk.invoke('valueGetScalar', [decoded]), 1n);
  assertEqual(decoded === clone, false);
  checks += 2;
  const deque = await sdk.invoke('dequeCreate', [8, 2n, 32n]);
  assertEqual(await sdk.invoke('dequeGetSize', [deque]), 0n);
  await sdk.invoke('dequePush', [deque, 2, one]);
  assertEqual(await sdk.invoke('dequeGetSize', [deque]), 1n);
  const peeked = await sdk.invoke('dequePeek', [deque, 1]);
  const popped = await sdk.invoke('dequePop', [deque, 1]);
  assertEqual(await sdk.invoke('valueGetScalar', [peeked]), 1n);
  assertEqual(await sdk.invoke('valueGetScalar', [popped]), 1n);
  await sdk.invoke('dequeClear', [deque]);
  assertEqual(await sdk.invoke('dequeGetSize', [deque]), 0n);
  await sdk.invoke('dequeDestroy', [deque]);
  await expectReject(() => sdk.invoke('dequeGetSize', [deque]), -4);
  checks += 6;
  const list = { values: [one, clone] };
  assertEqual(await sdk.invoke('listEqual', [list, list]), true);
  assertEqual((await sdk.invoke('listReverse', [list, 0n, 2n])).values.length, 2);
  assertEqual((await sdk.invoke('listRotate', [list, 0n, 2n, 1n])).values.length, 2);
  checks += 3;
  return { checks, source: 'tests/collections/checkRuntimeMatrix.mjs' };
}

async function runExecution(sdk) {
  let checks = 0;
  const callback = await sdk.invoke('callbackRegister', [(kind, scalar, bytes) => ({
    kind: kind + 1, scalarPayload: scalar + 2n, bytesPayload: Uint8Array.from([...bytes].reverse()),
  })]);
  const token = await sdk.invoke('cancellationTokenCreate');
  const executor = await sdk.invoke('executorCreate', [2n, 0]);
  const task = await sdk.invoke('taskSubmit', [executor, callback, token, 7, 40n, Uint8Array.from([1, 2, 3])]);
  assertEqual(await sdk.invoke('executorRunOne', [executor]), true);
  const future = await sdk.invoke('taskGetFuture', [task]);
  assertEqual(await sdk.invoke('futureTakeResult', [future]), { kind: 8, scalarPayload: 42n, bytesPayload: Uint8Array.from([3, 2, 1]) });
  checks += 4;
  await sdk.invoke('cancellationTokenRequest', [token]);
  assertEqual(await sdk.invoke('cancellationTokenIsRequested', [token]), true);
  await sdk.invoke('cancellationTokenWait', [token, 0n, 0]);
  checks += 3;
  await expectReject(() => sdk.invoke('threadCreate', [callback, 10, 100n, Uint8Array.from([1])]), -5);
  assertEqual(await sdk.invoke('capabilityQuery', [12]), { version: 458752n, supported: false });
  checks += 3;
  await sdk.invoke('executorShutdown', [executor]);
  return { checks, source: 'tests/execution/wasm/runtimeSmoke.mjs' };
}

async function runMultiWasmIsolation(units, runtime) {
  let count = 0;
  for (const unit of units) {
    const left = await runtime.loadOfslWasm(unit.name, { noCache: true });
    const right = await runtime.loadOfslWasm(unit.name, { noCache: true });
    const lp = left.mem.alloc(8), rp = right.mem.alloc(8);
    try {
      if (lp === 0 || rp === 0) throw new Error(`${unit.name} WASM 分配失败`);
      if (left.heapU8.buffer === right.heapU8.buffer) throw new Error(`${unit.name} WASM 实例共享线性内存`);
      left.mem.write(lp, new Uint8Array(8).fill(165));
      assertEqual([...right.mem.read(rp, 8)], Array(8).fill(0));
      count += 1;
    } finally { left.mem.free(lp); right.mem.free(rp); }
  }
  return count;
}

function decodeTransport(value, savedReferences = new Map()) {
  if (value == null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((item) => decodeTransport(item, savedReferences));
  if (Object.hasOwn(value, '$ofslU64') || Object.hasOwn(value, '$ofslI64')) return BigInt(value.$ofslU64 ?? value.$ofslI64);
  if (Object.hasOwn(value, '$ofslBytesHex')) return Uint8Array.from(String(value.$ofslBytesHex).match(/../gu) ?? [], (item) => parseInt(item, 16));
  if (Object.hasOwn(value, '$ofslResource')) {
    if (Object.keys(value).length !== 1) throw new Error('$ofslResource 必须是只含引用名的对象');
    if (!savedReferences.has(value.$ofslResource)) throw new Error(`browser sequence 未知或已销毁引用：${value.$ofslResource}`);
    return savedReferences.get(value.$ofslResource);
  }
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, decodeTransport(item, savedReferences)]));
}

function encodeTransport(value) {
  if (typeof value === 'bigint') return value < 0n ? { $ofslI64: value.toString() } : { $ofslU64: value.toString() };
  if (value instanceof Uint8Array) return { $ofslBytesHex: Array.from(value).map((item) => item.toString(16).padStart(2, '0')).join('') };
  if (Array.isArray(value)) return value.map(encodeTransport);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, encodeTransport(item)]));
  return value;
}

function assertEqual(actual, expected) {
  const a = JSON.stringify(encodeTransport(actual)), e = JSON.stringify(encodeTransport(expected));
  if (a !== e) throw new Error(`正式 collections/execution KAT 结果不一致：${a} !== ${e}`);
}

async function expectReject(run, code) {
  let rejected = false;
  try { await run(); } catch (error) {
    rejected = true;
    if (error?.code !== code) throw error;
  }
  if (!rejected) throw new Error(`预期错误未发生：${code}`);
}
