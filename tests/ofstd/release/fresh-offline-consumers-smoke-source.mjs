export function buildSmokeSource(packageSpecs, surfaces = [], freshPlan = {}, idls = {}) {
  const requirements = freshPlan.requirements ?? {};
  const modulePlans = packageSpecs
    .filter((spec) => spec.module && spec.target === 'ts')
    .map((spec) => ({ unit: spec.module, packageName: spec.name }));
  const owners = Object.fromEntries(modulePlans.map(({ unit }) => [unit, ownerNames(idls[unit])]));
  const resources = buildResourcePlans(requirements.resource?.checks ?? [], idls);
  const capabilities = buildCapabilityPlans(requirements.capability?.checks ?? [], idls);
  const methods = buildOwnerMethodPlans(idls);
  const statusSymbols = buildStatusSymbols(requirements.error?.checks ?? [], idls.foundation);
  const threadCapability = buildThreadCapabilityPlan(idls.execution, idls.foundation);
  const foundationCapabilitySymbol = findGlobalSymbol(idls.foundation, (symbol) => symbol.v2?.publicSubject === 'capability');
  if (!foundationCapabilitySymbol?.v2?.cSymbol) throw new Error('foundation IDL 缺少 capability C ABI globalSymbol');

  return `import assert from 'node:assert/strict';
import { configureOfslRuntime, loadOfslWasm } from '@openfsn/ofsl-runtime';

const modulePlans = ${JSON.stringify(modulePlans)};
const deliverySurfaceIds = ${JSON.stringify(surfaces)};
const contractSmokePlan = ${JSON.stringify(requirements)};
const ownerNames = ${JSON.stringify(owners)};
const resourcePlans = ${JSON.stringify(resources)};
const methodPlans = ${JSON.stringify(methods)};
const capabilityPlans = ${JSON.stringify(capabilities)};
const statusSymbols = ${JSON.stringify(statusSymbols)};
const threadCapability = ${JSON.stringify(threadCapability)};
const foundationCapabilitySymbol = ${JSON.stringify(foundationCapabilitySymbol.v2.cSymbol)};
const moduleUrls = Object.fromEntries(modulePlans.map(({ unit, packageName }) => [
  unit,
  unit === 'foundation'
    ? import.meta.resolve('@openfsn/ofstd/wasm')
    : new URL(unit + '.wasm.js', import.meta.resolve(packageName)).href,
]));
configureOfslRuntime({ moduleUrls });

const modules = new Map();
for (const item of modulePlans) modules.set(item.unit, await import(item.packageName));
const ownerFor = (unit, className) => {
  const owner = modules.get(unit)?.[className];
  assert.ok(owner, unit + ' 缺少 canonical owner：' + className);
  return owner;
};
const foundationWasm = await loadOfslWasm('foundation');
const secureRandom = ownerFor('foundation', ownerNames.foundation.SecureRandom);
const randomBytes = new Uint8Array(24);
await secureRandom.fill(randomBytes);
assert.equal(randomBytes.length, 24);
assert.ok(randomBytes instanceof Uint8Array, 'SecureRandom.fill 应接收 Uint8Array 缓冲区');

const smoke = {
  surfaces: Object.fromEntries(deliverySurfaceIds.filter((surface) => ['ts', 'wasm', 'js'].includes(surface)).map((surface) => [surface, 'passed'])),
  capability: { status: 'passed', known: true, unknown: 'fail-closed', observations: [] },
  error: { status: 'passed', known: true, unknown: 'fail-closed', observations: [] },
  resource: { status: 'passed', known: true, unknown: 'fail-closed', created: [], destroyed: [], observations: [] },
  thread: { status: 'fail-closed', reason: 'target-evidence', observations: [] },
};
const errorFields = (error) => ({ code: error?.code, name: error?.name, message: error?.message, module: error?.module });
const materializeArgument = (parameter, unit) => {
  if (parameter.kind === 'resource') return resources.get(unit + ':' + parameter.type);
  if (parameter.kind === 'callback') return callback;
  if (parameter.kind === 'bigint') return BigInt(parameter.value);
  if (parameter.kind === 'bytes') return Uint8Array.from(parameter.values);
  if (parameter.kind === 'object') return Object.fromEntries(Object.entries(parameter.fields).map(([name, value]) => [name, materializeArgument(value, unit)]));
  return parameter.value;
};
const invokeMethod = async (name) => {
  const plan = methodPlans[name];
  assert.ok(plan, 'IDL 方法计划缺失：' + name);
  const receiver = plan.receiverType
    ? resources.get(plan.unit + ':' + plan.receiverType)
    : ownerFor(plan.unit, plan.ownerClass);
  assert.ok(receiver, '方法接收者缺失：' + plan.unit + '/' + plan.receiverType);
  return await receiver[plan.publicMethod](...plan.params.map((parameter) => materializeArgument(parameter, plan.unit)));
};
const readCapability = (value) => foundationWasm.call((mem) => {
  const versionPtr = mem.alloc(8);
  const supportedPtr = mem.alloc(4);
  const status = Number(foundationWasm.getExport(foundationCapabilitySymbol)(value, versionPtr, supportedPtr));
  if (status !== 0) throw foundationWasm.toError('foundation', status);
  return { version: mem.readU64(versionPtr), supported: mem.readI32(supportedPtr) !== 0 };
});
for (const check of capabilityPlans) {
  if (check.unit === 'foundation') {
    const known = await readCapability(check.known);
    assert.equal(known.supported, true, '已知 foundation capability 应受支持');
    assert.ok(known.version > 0n, '已知 foundation capability 应返回有效版本');
    smoke.capability.observations.push({ unit: check.unit, method: check.logicalMethod, value: check.known, version: known.version.toString(), supported: known.supported });
    try {
      await readCapability(check.unknown);
      assert.fail('未知 foundation capability 意外成功');
    } catch (error) {
      assert.deepEqual(errorFields(error), {
        code: check.unknownErrorCode,
        name: check.unknownErrorName,
        message: check.unknownErrorMessage,
        module: 'foundation',
      }, '未知 foundation capability 应经 Runtime 转换为完整 C ABI 错误');
      smoke.capability.observations.push({ unit: check.unit, method: check.logicalMethod, value: check.unknown, errorCode: error?.code, error: errorFields(error) });
    }
    continue;
  }
  const owner = ownerFor(check.unit, check.ownerClass);
  const known = await owner[check.publicMethod](check.known);
  assert.equal(known.supported, true, '已知 capability 应受支持');
  assert.ok(known.version > 0n, '已知 capability 应返回有效版本');
  smoke.capability.observations.push({ unit: check.unit, method: check.logicalMethod, value: check.known, version: known.version.toString(), supported: known.supported });
  try {
    await owner[check.publicMethod](check.unknown);
    assert.fail('未知 capability 意外成功');
  } catch (error) {
    assert.equal(error?.code, check.unknownErrorCode, '未知 capability 应返回 IDL 声明的错误码');
    smoke.capability.observations.push({ unit: check.unit, method: check.logicalMethod, value: check.unknown, errorCode: error?.code, error: errorFields(error) });
  }
}
for (const check of contractSmokePlan.error?.checks ?? []) {
  for (const [code, expectedValue, expectedName, expectedMessage, failClosed] of [
    [check.known, check.knownExpected, check.knownName, check.knownMessage, false],
    [check.unknown, check.unknownExpected, check.unknownName, check.unknownMessage, true],
  ]) {
    const expectedSymbol = statusSymbols[check.method];
    assert.ok(expectedSymbol, 'foundation status globalSymbol 缺失：' + check.method);
    const actualName = foundationWasm.mem.readCString(foundationWasm.getExport(expectedSymbol.name)(code));
    const actualMessage = foundationWasm.mem.readCString(foundationWasm.getExport(expectedSymbol.message)(code));
    const error = foundationWasm.toError('foundation', code);
    const value = check.method === 'statusName' ? actualName : actualMessage;
    assert.equal(value, expectedValue, 'Foundation status 查询结果应符合 IDL 错误注册表');
    assert.equal(error.code, code, 'Runtime 错误码应保留原始 status');
    assert.deepEqual(errorFields(error), { code, name: expectedName, message: expectedMessage, module: 'foundation' }, 'Runtime 错误字段应符合 Foundation C ABI');
    smoke.error.observations.push({ method: check.method, code, value, failClosed, error: errorFields(error) });
  }
}

const resources = new Map();
const resourceEvidence = new Map();
const callback = (kind, scalarPayload, bytesPayload) => ({
  kind: kind + 1,
  scalarPayload: BigInt(scalarPayload) + 2n,
  bytesPayload: Uint8Array.from(bytesPayload).reverse(),
});
const resourceIdentity = (check) => check.unit + ':' + check.type;
const markResourceUnsupported = (check, error, evidenceMethod) => {
  resourceEvidence.set(resourceIdentity(check), {
    unit: check.unit, type: check.type, create: check.create, destroy: check.destroy,
    createResult: 'unsupported', destroyResult: 'not-applicable', unsupportedCode: error?.code,
    error: errorFields(error), evidenceMethod,
  });
};
const markResourceCreated = (check, value) => {
  const identity = resourceIdentity(check);
  resources.set(identity, value);
  smoke.resource.created.push(identity);
  resourceEvidence.set(identity, {
    unit: check.unit, type: check.type, create: check.create, destroy: check.destroy,
    createResult: 'passed', destroyResult: 'pending',
  });
};
for (const item of resourcePlans) {
  const check = item.check;
  if (item.unit === 'execution' && item.type === 'Thread') continue;
  const blocked = item.dependencies.find((dependency) => resourceEvidence.get(check.unit + ':' + dependency)?.createResult === 'unsupported');
  if (blocked) {
    assert.equal(check.tsStatus, 'unsupported', '依赖不支持时资源状态应与 IDL 计划一致');
    const dependencyEvidence = resourceEvidence.get(check.unit + ':' + blocked);
    assert.equal(dependencyEvidence.unsupportedCode, check.unsupportedCode, '依赖资源应保留原始错误码');
    markResourceUnsupported(check, { code: check.unsupportedCode }, item.create + ' blocked by ' + dependencyEvidence.create);
    continue;
  }
  const owner = ownerFor(check.unit, item.ownerClass);
  assert.equal(typeof owner[item.createMethod], 'function', item.unit + '/' + item.ownerClass + '.' + item.createMethod + ' 方法缺失');
  const args = item.params.map((param) => materializeArgument(param, check.unit));
  if (check.tsStatus === 'unsupported') {
    try {
      await owner[item.createMethod](...args);
      assert.fail(item.unit + '/' + item.type + ' 不支持的资源调用意外成功');
    } catch (error) {
      assert.equal(error?.code, check.unsupportedCode, '不支持的资源应返回 IDL 声明的错误码');
      markResourceUnsupported(check, error, check.create);
    }
    continue;
  }
  const value = await owner[item.createMethod](...args);
  assert.ok(value, item.unit + '/' + item.type + ' 资源工厂未返回实例');
  assert.equal(typeof value[item.disposeMethod], 'function', item.unit + '/' + item.type + ' 缺少 dispose 生命周期方法');
  markResourceCreated(check, value);
}

const memoryBuffer = resources.get('memory_buffer:Buffer');
if (memoryBuffer) assert.equal(await invokeMethod('bufferGetMaxSize'), 64n, 'Buffer.maxSize 应符合消费者计划');
const deque = resources.get('collections:Deque');
if (deque) assert.equal(await invokeMethod('dequeGetSize'), 0n, '新建 Deque 应为空');
const task = resources.get('execution:Task');
const executor = resources.get('execution:Executor');
const future = resources.get('execution:Future');
if (task && executor && future) {
  assert.equal(await invokeMethod('executorRunOne'), true, 'Executor.runOne 应执行一个任务');
  assert.deepEqual(await invokeMethod('futureTakeResult'), {
    kind: 8, scalarPayload: 42n, bytesPayload: Uint8Array.from([3, 2, 1]),
  }, 'Future.takeResult 应返回回调结果');
}
const channel = resources.get('execution_channel:Channel');
if (channel) {
  await invokeMethod('channelPut');
  assert.equal((await invokeMethod('channelTake')).present, true, 'Channel.take 应返回已写入值');
  await invokeMethod('channelClose');
}
const materializeThreadArgument = (parameter) => {
  if (parameter.name === 'kind') return 10;
  if (parameter.name === 'scalarPayload') return 100n;
  if (parameter.name === 'bytesPayload') return Uint8Array.from([1]);
  return materializeArgument(parameter, 'execution');
};
const tsThreadCheck = (contractSmokePlan.thread?.checks ?? []).find((check) => check.target === 'ts');
if (tsThreadCheck) {
  const threadClass = ownerNames.execution?.Thread;
  const callbackResource = resources.get('execution:Callback');
  const threadOwner = ownerFor('execution', threadClass);
  assert.ok(callbackResource, 'execution Thread 需要有效的 Callback resource');
  if (tsThreadCheck.status === 'unsupported') {
    const capability = await ownerFor('execution', threadCapability.ownerClass)[threadCapability.publicMethod](tsThreadCheck.capability);
    assert.equal(capability.supported, false, 'IDL 声明不支持时 Thread capability 应为 false');
    try {
      const threadResource = resourcePlans.find((item) => item.unit === 'execution' && item.type === 'Thread');
      const arguments_ = threadResource.params.map((parameter) => materializeThreadArgument(parameter));
      await threadOwner[threadResource.createMethod](...arguments_);
      assert.fail('不支持的 Thread.create 调用意外成功');
    } catch (error) {
      const fields = errorFields(error);
      assert.deepEqual(fields, {
        code: tsThreadCheck.unsupportedCode,
        name: threadCapability.unsupportedErrorName,
        message: threadCapability.unsupportedErrorMessage,
        module: 'execution',
      }, 'Thread.create 错误应保留 C ABI 完整错误字段');
      smoke.thread.observations.push({ target: tsThreadCheck.target, method: tsThreadCheck.method, join: tsThreadCheck.join, unsupportedCode: error?.code, status: tsThreadCheck.status, error: fields });
      const threadCheck = contractSmokePlan.resource.checks.find((item) => item.unit === 'execution' && item.type === 'Thread');
      markResourceUnsupported(threadCheck, error, tsThreadCheck.method);
    }
  } else {
    const threadResource = resourcePlans.find((item) => item.unit === 'execution' && item.type === 'Thread');
    const thread = await threadOwner[threadResource.createMethod](...threadResource.params.map((parameter) => materializeThreadArgument(parameter)));
    const result = await thread[threadCapability.threadJoinMethod]();
    assert.deepEqual(result, { kind: 11, scalarPayload: 102n, bytesPayload: Uint8Array.from([1]) }, 'Thread.join 应返回回调结果');
    await thread[threadCapability.threadDisposeMethod]();
    smoke.thread.status = 'passed';
    smoke.thread.observations.push({ target: tsThreadCheck.target, method: tsThreadCheck.method, join: tsThreadCheck.join, unsupportedCode: null, status: tsThreadCheck.status });
    const threadCheck = contractSmokePlan.resource.checks.find((item) => item.unit === 'execution' && item.type === 'Thread');
    markResourceCreated(threadCheck, thread);
    resources.delete('execution:Thread');
    smoke.resource.destroyed.push('execution:Thread');
    resourceEvidence.get('execution:Thread').destroyResult = 'passed';
  }
}
if (executor) await invokeMethod('executorShutdown');
for (const item of [...resourcePlans].reverse()) {
  const identity = resourceIdentity(item.check);
  const value = resources.get(identity);
  if (!value) continue;
  await value[item.disposeMethod]();
  smoke.resource.destroyed.push(identity);
  resourceEvidence.get(identity).destroyResult = 'passed';
  resources.delete(identity);
}
smoke.resource.observations = [...resourceEvidence.values()];
smoke.resource.missingResources = (contractSmokePlan.resource?.checks ?? [])
  .filter((check) => {
    const evidence = resourceEvidence.get(resourceIdentity(check));
    return check.tsStatus === 'unsupported'
      ? !evidence || evidence.createResult !== 'unsupported' || evidence.unsupportedCode !== check.unsupportedCode
      : !evidence || evidence.createResult !== 'passed' || evidence.destroyResult !== 'passed';
  })
  .map((check) => ({ unit: check.unit, type: check.type, create: check.create, destroy: check.destroy }));
if (smoke.resource.missingResources.length > 0) {
  smoke.resource.status = 'fail-closed';
  smoke.resource.reason = 'missing-resource-executable';
}
assert.equal(smoke.resource.created.length, smoke.resource.destroyed.length, '每个已创建资源都必须完成 dispose');
console.log(JSON.stringify(smoke));
if (smoke.resource.missingResources.length > 0) process.exitCode = 3;
`;
}

export function buildNativeSmokeSource(item, threadCheck = null, idls = {}) {
  const idl = idls[item.unit];
  if (!idl) throw new Error(`Native consumer smoke 缺少 ${item.unit} IDL`);
  if (item.unit === 'foundation') {
    const randomSymbol = findGlobalSymbol(idl, (symbol) => symbol.v2?.publicSubject === 'random');
    if (!randomSymbol?.v2?.publicOwner || !randomSymbol.v2.publicMethod) throw new Error('foundation IDL 缺少 SecureRandom canonical owner/method');
    const owner = ownerClass(randomSymbol.v2.publicOwner);
    return `#include "${owner}.hpp"\n#include <cstdint>\nint main() { uint8_t bytes[4]{}; const auto status = openfsn::foundation::${owner}::${cppMethod(randomSymbol.v2.publicMethod)}(bytes, sizeof(bytes)); return status.ok() ? 0 : 1; }\n`;
  }
  if (item.unit === 'execution' && threadCheck?.status === 'supported') {
    const thread = idl.types?.Thread;
    const callback = idl.types?.Callback;
    if (!thread?.publicOwner || !callback?.publicOwner) throw new Error('execution IDL 缺少 Thread/Callback canonical owner');
    const threadClass = ownerClass(thread.publicOwner);
    const callbackClass = ownerClass(callback.publicOwner);
    const functions = listFunctions(idl);
    const create = functions.find(({ fn }) => fn.returns?.type === 'Thread' && fn.publicOwner === thread.publicOwner && fn.resource_result)?.fn;
    const join = functions.find(({ fn }) => fn.publicOwner === thread.publicOwner && fn.publicMethod === 'join')?.fn;
    const destroy = functions.find(({ name }) => name === thread.lifecycle?.destroy)?.fn;
    const callbackCreate = functions.find(({ fn }) => fn.returns?.type === 'Callback' && fn.publicOwner === callback.publicOwner && fn.resource_result)?.fn;
    const callbackDestroy = functions.find(({ name }) => name === callback.lifecycle?.destroy)?.fn;
    if (!create?.publicMethod || !join?.publicMethod || !destroy?.publicMethod || !callbackCreate?.publicMethod || !callbackDestroy?.publicMethod) {
      throw new Error('execution IDL 缺少 Thread/Callback canonical methods');
    }
    return `#include "owners/${threadClass}.hpp"\n#include "owners/${callbackClass}.hpp"\n#include <cstdint>\nint main() { auto callbackRes = openfsn::execution::${callbackClass}::${cppMethod(callbackCreate.publicMethod)}([](int32_t kind, uint64_t scalar, ::openfsn::ByteSpan bytes) noexcept { return openfsn::execution::WorkResult{kind + 1, scalar + 1, ::openfsn::Bytes::fromSpan(bytes)}; }); if (!callbackRes.ok()) return 1; auto callback = static_cast<openfsn::execution::${callbackClass}&&>(callbackRes.value()); const uint8_t payload[] = {1, 2, 3}; auto threadRes = openfsn::execution::${threadClass}::${cppMethod(create.publicMethod)}(callback, 10, 100, ::openfsn::ByteSpan(payload, sizeof(payload))); if (!threadRes.ok()) { callback.${cppMethod(callbackDestroy.publicMethod)}(); return 2; } auto thread = static_cast<openfsn::execution::${threadClass}&&>(threadRes.value()); const auto resultRes = thread.${cppMethod(join.publicMethod)}(); thread.${cppMethod(destroy.publicMethod)}(); callback.${cppMethod(callbackDestroy.publicMethod)}(); if (!resultRes.ok()) return 3; const auto& result = resultRes.value(); return result.kind == 11 && result.scalarPayload == 101 && result.bytesPayload.size() == 3 && result.bytesPayload.data()[0] == 1 && result.bytesPayload.data()[1] == 2 && result.bytesPayload.data()[2] == 3 ? 0 : 4; }\n`;
  }
  const resource = chooseNativeResource(idl);
  if (resource) return buildNativeResourceSmoke(item.unit, idl, resource);
  return buildNativeFunctionSmoke(item.unit, idl);
}

function buildResourcePlans(checks, idls) {
  const plans = checks.map((check) => {
    const idl = idls[check.unit];
    const definition = idl?.types?.[check.type];
    const functions = listFunctions(idl);
    const factory = functions.find(({ fn }) => fn.returns?.type === check.type
      && fn.publicOwner === definition?.publicOwner && fn.resource_result);
    if (!definition?.publicOwner || !factory?.fn.publicMethod) throw new Error(`resource ${check.unit}/${check.type} 缺少 IDL canonical factory owner`);
    const destroyFunction = functions.find(({ name }) => name === definition.lifecycle?.destroy)?.fn;
    if (!destroyFunction?.publicOwner || !destroyFunction.publicMethod || destroyFunction.publicOwner !== definition.publicOwner) {
      throw new Error(`resource ${check.unit}/${check.type} 缺少 IDL canonical destroy method`);
    }
    const dependencies = (factory.fn.resource_result.dependencies ?? [])
      .map((name) => factory.fn.params.find((param) => param.name === name)?.type?.type)
      .filter((name) => typeof name === 'string' && idl.types?.[name]?.kind === 'resource');
    return {
      check,
      unit: check.unit,
      type: check.type,
      ownerClass: ownerClass(definition.publicOwner),
      createMethod: factory.fn.publicMethod,
      disposeMethod: destroyFunction.publicMethod,
      params: factory.fn.params.filter((param) => param.direction !== 'out').map((param) => ({ name: param.name, ...tsArgumentDescriptor(param, idl) })),
      dependencies,
    };
  });
  return topologicalResourcePlans(plans);
}

function buildOwnerMethodPlans(idls) {
  const logicalMethods = {
    bufferGetMaxSize: 'memory_buffer',
    dequeGetSize: 'collections',
    executorRunOne: 'execution',
    executorShutdown: 'execution',
    futureTakeResult: 'execution',
    channelPut: 'execution_channel',
    channelTake: 'execution_channel',
    channelClose: 'execution_channel',
  };
  return Object.fromEntries(Object.entries(logicalMethods).filter(([, unit]) => idls[unit]).map(([logicalName, unit]) => {
    const candidate = listFunctions(idls[unit]).find(({ name }) => name === logicalName);
    const fn = candidate?.fn;
    if (!fn?.publicOwner || !fn.publicMethod) throw new Error(`IDL 缺少 consumer smoke 方法：${unit}/${logicalName}`);
    const params = fn.params.filter((param) => param.direction !== 'out');
    const firstType = params[0]?.type?.type;
    const receiverType = idls[unit].types?.[firstType]?.kind === 'resource' ? firstType : null;
    if (receiverType && idls[unit].types[firstType].publicOwner !== fn.publicOwner) {
      throw new Error(`IDL 方法接收者与 publicOwner 不一致：${unit}/${logicalName}`);
    }
    return [logicalName, {
      unit,
      ownerClass: ownerClass(fn.publicOwner),
      publicMethod: fn.publicMethod,
      receiverType,
      params: params.slice(receiverType ? 1 : 0).map((param) => ({ name: param.name, ...tsArgumentDescriptor(param, idls[unit]) })),
    }];
  }));
}

function topologicalResourcePlans(plans) {
  const result = [];
  const remaining = [...plans];
  const created = new Set();
  while (remaining.length > 0) {
    const index = remaining.findIndex((item) => item.dependencies.every((dependency) => !plans.some((candidate) => candidate.unit === item.unit && candidate.type === dependency) || created.has(item.unit + ':' + dependency)));
    if (index < 0) throw new Error('resource factory IDL dependencies 存在循环或缺失依赖');
    const [item] = remaining.splice(index, 1);
    result.push(item);
    created.add(item.unit + ':' + item.type);
  }
  return result;
}

function buildCapabilityPlans(checks, idls) {
  return checks.map((check) => {
    if (check.unit === 'foundation') {
      const capabilitySymbol = findGlobalSymbol(idls.foundation, (symbol) => symbol.v2?.publicSubject === 'capability');
      return {
        unit: check.unit,
        logicalMethod: check.method,
        known: check.known,
        unknown: check.unknown,
        unknownErrorCode: check.unknownErrorCode,
        unknownErrorName: findErrorName(idls.foundation, check.unknownErrorCode),
        unknownErrorMessage: findErrorMessage(idls.foundation, check.unknownErrorCode),
        cSymbol: capabilitySymbol?.v2?.cSymbol,
      };
    }
    const fn = listFunctions(idls[check.unit]).find((candidate) => candidate.name === check.method)?.fn;
    if (!fn?.publicOwner || !fn.publicMethod) throw new Error(`capability ${check.unit}/${check.method} 缺少 IDL public owner/method`);
    return {
      unit: check.unit,
      logicalMethod: check.method,
      ownerClass: ownerClass(fn.publicOwner),
      publicMethod: fn.publicMethod,
      known: check.known,
      unknown: check.unknown,
      unknownErrorCode: check.unknownErrorCode,
    };
  });
}

function buildThreadCapabilityPlan(idl, foundationIdl) {
  const candidate = listFunctions(idl).find(({ fn }) => fn.publicSubject === 'execution_capability');
  if (!candidate?.fn.publicOwner || !candidate.fn.publicMethod) throw new Error('execution IDL 缺少 capability public owner/method');
  const unsupported = findError(foundationIdl, -5);
  if (!unsupported) throw new Error('IDL 缺少 OFSN_ERR_NOT_SUPPORTED');
  const thread = idl.types?.Thread;
  const functions = listFunctions(idl);
  const join = functions.find(({ fn }) => fn.publicOwner === thread?.publicOwner && fn.publicMethod === 'join')?.fn;
  const destroy = functions.find(({ name }) => name === thread?.lifecycle?.destroy)?.fn;
  if (!thread?.publicOwner || !join?.publicMethod || !destroy?.publicMethod) throw new Error('execution IDL 缺少 Thread canonical lifecycle');
  return {
    ownerClass: ownerClass(candidate.fn.publicOwner),
    publicMethod: candidate.fn.publicMethod,
    unsupportedErrorName: unsupported.name,
    unsupportedErrorMessage: unsupported.message,
    threadJoinMethod: join.publicMethod,
    threadDisposeMethod: destroy.publicMethod,
  };
}

function buildStatusSymbols(checks, foundationIdl) {
  const result = {};
  for (const check of checks) {
    const subject = check.method === 'statusName' ? 'status_name' : 'status_message';
    const symbol = findGlobalSymbol(foundationIdl, (candidate) => candidate.v2?.publicSubject === subject);
    if (!symbol?.v2?.cSymbol) throw new Error(`foundation IDL 缺少 ${subject} C ABI globalSymbol`);
    result[check.method] = check.method === 'statusName'
      ? { name: symbol.v2.cSymbol, message: findGlobalSymbol(foundationIdl, (candidate) => candidate.v2?.publicSubject === 'status_message')?.v2?.cSymbol }
      : { name: findGlobalSymbol(foundationIdl, (candidate) => candidate.v2?.publicSubject === 'status_name')?.v2?.cSymbol, message: symbol.v2.cSymbol };
  }
  return result;
}

function findErrorName(idl, code) {
  return findError(idl, code)?.name ?? null;
}

function findErrorMessage(idl, code) {
  return findError(idl, code)?.message ?? null;
}

function findError(idl, code) {
  return idl?.contract?.globalErrors?.find((error) => error.code === code) ?? null;
}

function findGlobalSymbol(idl, predicate) {
  return idl?.contract?.globalSymbols?.find(predicate);
}

function listFunctions(idl) {
  return Object.values(idl?.services ?? {}).flatMap((service) => Object.entries(service.functions ?? {})
    .map(([name, fn]) => ({ name, fn })));
}

function ownerNames(idl) {
  const names = {};
  for (const definition of Object.values(idl?.types ?? {})) {
    if (definition?.publicOwner) names[definition.publicOwner.split('.').at(-1)] = definition.publicOwner.split('.').at(-1);
  }
  for (const { fn } of listFunctions(idl)) {
    if (fn.publicOwner) names[fn.publicOwner.split('.').at(-1)] = fn.publicOwner.split('.').at(-1);
  }
  for (const symbol of idl?.contract?.globalSymbols ?? []) {
    if (symbol.v2?.publicOwner) names[ownerClass(symbol.v2.publicOwner)] = ownerClass(symbol.v2.publicOwner);
  }
  return names;
}

function ownerClass(publicOwner) {
  return typeof publicOwner === 'string' ? publicOwner.split('.').at(-1) : null;
}

function tsArgumentDescriptor(param, idl) {
  const typeName = param.type?.type;
  if (idl.types?.[typeName]?.kind === 'resource') return { kind: 'resource', type: typeName };
  if (idl.types?.[typeName]?.kind === 'enum') {
    const value = chooseEnumValue(idl.types[typeName]);
    return { kind: 'number', value: value.value };
  }
  if (typeName === 'bytes') return { kind: 'bytes', values: [1, 2, 3] };
  if (typeName === 'string') return { kind: 'string', value: 'ofsl' };
  if (typeName === 'bool') return { kind: 'boolean', value: false };
  if (['uint64', 'int64'].includes(typeName)) return { kind: 'bigint', value: param.name === 'scalarPayload' ? '40' : '64' };
  if (['uint32', 'int32', 'uint16', 'int16', 'uint8', 'int8'].includes(typeName)) {
    if (param.name === 'kind') return { kind: 'number', value: 7 };
    if (param.name === 'workerCount') return { kind: 'number', value: 0 };
    return { kind: 'number', value: 1 };
  }
  if (typeName === 'WorkCallback') return { kind: 'callback' };
  if (idl.types?.[typeName]?.kind === 'struct') {
    return {
      kind: 'object',
      fields: Object.fromEntries((idl.types[typeName].fields ?? []).map((field) => [field.name, primitiveValue(field.type?.type)])),
    };
  }
  throw new Error(`consumer smoke 无法为 ${typeName ?? '未知类型'} 参数生成合同样本`);
}

function primitiveValue(typeName) {
  if (['uint64', 'int64'].includes(typeName)) return { kind: 'bigint', value: '1' };
  if (typeName === 'bool') return { kind: 'boolean', value: false };
  if (typeName === 'string') return { kind: 'string', value: 'ofsl' };
  if (typeName === 'bytes') return { kind: 'bytes', values: [] };
  return { kind: 'number', value: 1 };
}

function chooseEnumValue(definition) {
  const values = definition.values ?? [];
  const selected = values.find(({ name }) => name === 'UINT8')
    ?? values.find(({ name }) => name === 'INT32')
    ?? values.find(({ name }) => !/^(?:NULL|UNKNOWN|NONE|INVALID)$/i.test(name))
    ?? values[0];
  if (!selected) throw new Error(`enum ${definition.publicOwner ?? '未知 owner'} 缺少 values`);
  return selected;
}

function chooseNativeResource(idl) {
  const candidates = Object.entries(idl.types ?? {})
    .filter(([, definition]) => definition.kind === 'resource')
    .map(([type, definition]) => {
      const factory = listFunctions(idl).find(({ fn }) => fn.returns?.type === type && fn.publicOwner === definition.publicOwner && fn.resource_result);
      return factory ? { type, definition, factory: factory.fn } : null;
    })
    .filter(Boolean)
    .sort((left, right) => left.factory.params.length - right.factory.params.length);
  return candidates.find(({ factory }) => (factory.resource_result.dependencies?.length ?? 0) === 0) ?? candidates[0] ?? null;
}

function buildNativeResourceSmoke(unit, idl, resource) {
  const owner = ownerClass(resource.definition.publicOwner);
  const includes = new Set([`owners/${owner}.hpp`]);
  const args = resource.factory.params.filter((param) => param.direction !== 'out').map((param) => cppArgumentExpression(param, idl, includes)).join(', ');
  const functions = listFunctions(idl);
  const destroy = functions.find(({ name }) => name === resource.definition.lifecycle?.destroy)?.fn;
  if (!destroy?.publicMethod) throw new Error(`${unit}/${resource.type} IDL 缺少 canonical destroy method`);
  const probeLogicalName = unit === 'memory_buffer' && resource.type === 'Buffer' ? 'bufferGetMaxSize'
    : unit === 'collections' && resource.type === 'Deque' ? 'dequeGetSize' : null;
  const probeFunction = probeLogicalName ? functions.find(({ name }) => name === probeLogicalName)?.fn : null;
  const probe = probeFunction?.publicMethod
    ? `const auto probeRes = resource.${cppMethod(probeFunction.publicMethod)}(); if (!probeRes.ok() || probeRes.value() != ${unit === 'memory_buffer' ? 64 : 0}) { resource.${cppMethod(destroy.publicMethod)}(); return 1; }`
    : '';
  const includeLines = [...includes].map((include) => `#include "${include}"`).join('\n');
  return `${includeLines}\n#include <cstdint>\nint main() { auto resourceRes = openfsn::${unit}::${owner}::${cppMethod(resource.factory.publicMethod)}(${args}); if (!resourceRes.ok()) return 2; auto& resource = resourceRes.value(); ${probe} resource.${cppMethod(destroy.publicMethod)}(); return 0; }\n`;
}

function buildNativeFunctionSmoke(unit, idl) {
  const logicalName = { numeric: 'format', math: 'unary', binary: 'writeNumeric', time: 'compare' }[unit];
  const candidate = listFunctions(idl).find(({ fn }) => fn.publicMethod === logicalName && fn.publicOwner);
  if (!candidate) throw new Error(`${unit} IDL 缺少可执行 canonical owner smoke`);
  const includes = new Set([`owners/${ownerClass(candidate.fn.publicOwner)}.hpp`]);
  const args = candidate.fn.params.filter((param) => param.direction !== 'out').map((param) => cppArgumentExpression(param, idl, includes)).join(', ');
  const call = `openfsn::${unit}::${ownerClass(candidate.fn.publicOwner)}::${cppMethod(candidate.fn.publicMethod)}(${args})`;
  const assertion = unit === 'numeric'
    ? `const auto output = ${call}; return output.ok() && !output.value().empty() ? 0 : 1;`
    : unit === 'binary'
      ? `const auto output = ${call}; return output.ok() && output.value().size() == 1 && output.value().data()[0] == 1 ? 0 : 1;`
      : unit === 'time'
        ? `const auto output = ${call}; return output.ok() && output.value() == 0 ? 0 : 1;`
        : `const auto output = ${call}; return output.ok() ? 0 : 1;`;
  const includeLines = [...includes].map((include) => `#include "${include}"`).join('\n');
  return `${includeLines}\n#include <cstdint>\nint main() { ${assertion} }\n`;
}

function cppArgumentExpression(param, idl, includes) {
  const typeName = param.type?.type;
  const definition = idl.types?.[typeName];
  if (definition?.kind === 'enum') {
    const value = chooseEnumValue(definition);
    const owner = ownerClass(definition.publicOwner);
    includes.add(`owners/${owner}.hpp`);
    return `openfsn::${idl.module}::${owner}::${value.name}`;
  }
  if (definition?.kind === 'struct') {
    const owner = ownerClass(definition.publicOwner);
    includes.add(`owners/${owner}.hpp`);
    const fields = (definition.fields ?? []).map((field) => cppPrimitiveExpression(field.type?.type)).join(', ');
    return `openfsn::${idl.module}::${owner}{${fields}}`;
  }
  if (definition?.kind === 'resource') throw new Error(`${idl.module} native smoke 资源 create 依赖未闭合：${param.name}`);
  if (typeName === 'bytes') return '::openfsn::ByteSpan(reinterpret_cast<const uint8_t*>("\x01\x02\x03"), 3U)';
  if (typeName === 'string') return '::openfsn::StringView("ofsl")';
  if (typeName === 'bool') return 'false';
  if (idl.module === 'numeric' && param.name === 'radix') return '10';
  if (idl.module === 'numeric' && param.name === 'precision') return '0';
  if (['uint64', 'int64'].includes(typeName)) return ['payload', 'valuePayload', 'scalarPayload'].includes(param.name) ? '1' : '64';
  if (/^(?:u?int)(?:8|16|32)$/.test(typeName ?? '')) return '1';
  throw new Error(`${idl.module} native smoke 无法为 ${typeName ?? '未知类型'} 参数生成合同样本`);
}

function cppPrimitiveExpression(typeName) {
  if (['uint64', 'int64'].includes(typeName)) return '1';
  if (typeName === 'bool') return 'false';
  if (typeName === 'string') return '::openfsn::String("ofsl")';
  if (typeName === 'bytes') return '::openfsn::Bytes{}';
  return '1';
}

function cppMethod(method) {
  return method === 'register' ? 'register_' : method;
}
