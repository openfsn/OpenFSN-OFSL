import assert from 'node:assert/strict';
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';
import { spawnSync } from 'node:child_process';

import { repoRoot } from '../../../scripts/release/lib/release-utils.mjs';
import { runGenerator } from '../../../scripts/generator/generate-from-idl.mjs';
import {
  compileTypeScriptSdkPackage,
  createPreferredTypeScriptEnvironment,
  createTypeScriptCompilationBatch,
  loadManagedTypeScript,
} from '../../../scripts/sdk/build-sdk.mjs';
import { resolveOfslOutputLayout } from '../../../scripts/lib/ofsl-output-layout.mjs';
import { buildFreshOfflineConsumerPlan } from './fresh-offline-consumers-model.mjs';
import { buildSmokeSource } from './fresh-offline-consumers-smoke-source.mjs';

const contractUnits = ['foundation', 'collections', 'execution'];
const idls = Object.fromEntries(contractUnits.map((unit) => [
  unit,
  JSON.parse(readFileSync(resolve(repoRoot, 'ofsl/idl', unit, `${unit}.json`), 'utf8')),
]));
const errorRegistry = JSON.parse(readFileSync(resolve(repoRoot, 'ofsl/registry/errors.json'), 'utf8'));
const foundationVectors = JSON.parse(readFileSync(resolve(repoRoot, 'tests/modules/ofstd/vectors/foundation.json'), 'utf8'));
const resourceNames = Object.fromEntries(Object.entries(idls).map(([unit, idl]) => [
  unit,
  Object.entries(idl.types ?? {}).filter(([, type]) => type.kind === 'resource').map(([name]) => name),
]));
const freshPlan = buildFreshOfflineConsumerPlan({
  configuration: {
    module: 'ofstd',
    contractUnits,
    activeTargets: ['ts', 'cpp_sdk'],
  },
  idls,
  errorRegistry,
  surfaces: ['ts'],
  vectors: { foundation: foundationVectors },
  targetThreadSupport: { ts: 'unsupported', cpp_sdk: 'supported' },
});
const packageSpecs = [
  { name: '@openfsn/ofstd', module: 'foundation', target: 'ts' },
  { name: '@openfsn/ofsl-collections', module: 'collections', target: 'ts' },
  { name: '@openfsn/ofsl-execution', module: 'execution', target: 'ts' },
];

test('仅包含 canonical owner 的 v2 包必须执行完整生成消费者 smoke', (t) => {
  const executorClose = idls.execution.services.Execution.functions.executorShutdown;
  const executorDestroy = idls.execution.services.Execution.functions.executorDestroy;
  assert.deepEqual(
    [executorClose.cSymbol, executorClose.publicOwner, executorClose.publicMethod],
    ['ofsn_executor_close', 'execution.Executor', 'close'],
  );
  const randomGlobal = idls.foundation.contract.globalSymbols.find((symbol) => symbol.name === 'ofsn_random_bytes');
  assert.deepEqual(
    [randomGlobal?.v2?.publicOwner, randomGlobal?.v2?.publicMethod],
    ['foundation.SecureRandom', 'fill'],
  );
  const threadCreate = Object.values(idls.execution.services.Execution.functions)
    .find((item) => item.publicOwner === 'execution.Thread' && item.publicSubject === 'thread' && item.publicVerb === 'create');
  assert.deepEqual([threadCreate?.publicOwner, threadCreate?.publicMethod], ['execution.Thread', 'create']);
  const threadMethods = Object.values(idls.execution.services.Execution.functions)
    .filter((item) => item.publicOwner === 'execution.Thread')
    .map((item) => item.publicMethod);
  assert.ok(threadMethods.includes('dispose'));
  assert.ok(threadMethods.includes('join'));
  assert.deepEqual(resourceNames.collections, ['Deque']);
  assert.equal(freshPlan.requirements.thread.checks.find((item) => item.target === 'ts')?.unsupportedCode, -5);
  assert.equal(freshPlan.requirements.capability.checks.find((item) => item.unit === 'foundation')?.unknown, 999999);
  assert.equal(freshPlan.requirements.capability.checks.find((item) => item.unit === 'foundation')?.unknownErrorCode, -2);
  assert.equal(freshPlan.requirements.error.checks.find((item) => item.method === 'statusName')?.known, -2);

  const fixtureRoot = mkdtempSync(resolve(repoRoot, 'temp', 'fresh-offline-consumers-v2-'));
  t.after(() => rmSync(fixtureRoot, { recursive: true, force: true }));
  writeFileSync(resolve(fixtureRoot, 'README.md'), [
    '# fresh/offline consumer v2 测试夹具',
    '',
    '归属：tests/ofstd/release/fresh-offline-consumers-v2.test.mjs。',
    '用途：在本目录内运行当前 Generator 生成的单一 owner 包，并用确定性 WASM factory 隔离验证调用行为。',
    '本夹具不构成发布或 fresh/offline 验收证据。',
    '',
  ].join('\n'), 'utf8');

  const generatedOutputRoot = resolve(fixtureRoot, 'generated-output');
  mkdirSync(generatedOutputRoot, { recursive: true });
  const outputLayout = resolveOfslOutputLayout({
    sourceRoot: repoRoot,
    outputBaseRoot: generatedOutputRoot,
    mode: 'development',
  });
  assertRealDirectoryUnder(fixtureRoot, resolve(repoRoot, 'temp'), '夹具根目录');
  assertRealDirectoryUnder(generatedOutputRoot, fixtureRoot, 'Generator 输出根目录');
  const generated = runGenerator({
    moduleNames: contractUnits,
    outputRoot: generatedOutputRoot,
    generatedRoot: outputLayout.paths.generated,
    mode: outputLayout.paths.mode,
    candidateId: outputLayout.paths.candidateId,
  });
  assert.deepEqual(generated.failures, [], generated.failures.join('\n'));
  assert.deepEqual(generated.jobs.map((job) => job.moduleName), contractUnits);
  const { toolchain } = createPreferredTypeScriptEnvironment({ root: repoRoot });
  const typescriptApi = loadManagedTypeScript(toolchain.typescriptRoot);
  const compilationBatch = createTypeScriptCompilationBatch({ typescriptApi });
  for (const unit of contractUnits) {
    const packageRoot = resolve(outputLayout.paths.generated, 'ts', unit);
    compileTypeScriptSdkPackage({
      sourceRoot: packageRoot,
      outputRoot: packageRoot,
      root: repoRoot,
      generatedRoot: outputLayout.paths.generated,
      toolchain,
      typescriptApi,
      compilationBatch,
    });
  }

  const nodeModules = resolve(fixtureRoot, 'node_modules');
  mkdirSync(nodeModules, { recursive: true });
  assertRealDirectoryUnder(nodeModules, fixtureRoot, '夹具 node_modules');
  const runtimeScope = resolve(nodeModules, '@openfsn');
  mkdirSync(runtimeScope, { recursive: true });
  assertRealDirectoryUnder(runtimeScope, nodeModules, 'Runtime 包作用域');
  const runtimeRoot = resolve(runtimeScope, 'ofsl-runtime');
  const runtimeSource = resolve(repoRoot, 'packages/ofsl-runtime');
  assertCopySource(runtimeSource, resolve(repoRoot, 'packages'), 'Runtime 包');
  assert.equal(existsSync(runtimeRoot), false, `Runtime 包目标必须为空：${runtimeRoot}`);
  cpSync(runtimeSource, runtimeRoot, {
    recursive: true,
    filter: (source) => !source.split(sep).includes('node_modules'),
  });
  for (const [unit, packageName] of [
    ['foundation', '@openfsn/ofstd'],
    ['collections', '@openfsn/ofsl-collections'],
    ['execution', '@openfsn/ofsl-execution'],
  ]) {
    const sourceRoot = resolve(outputLayout.paths.generated, 'ts', unit);
    assert.ok(existsSync(sourceRoot), `Generator 未生成 ${unit} owner 包：${sourceRoot}`);
    assertCopySource(sourceRoot, resolve(outputLayout.paths.generated, 'ts'), `${unit} owner 包`);
    const packageRoot = resolve(nodeModules, ...packageName.split('/'));
    const packageScope = packageName.split('/')[0] === '@openfsn'
      ? runtimeScope
      : resolve(nodeModules, packageName.split('/')[0]);
    if (!existsSync(packageScope)) mkdirSync(packageScope);
    assertRealDirectoryUnder(packageScope, nodeModules, 'owner 包作用域');
    assert.equal(existsSync(packageRoot), false, `owner 包目标必须为空：${packageRoot}`);
    cpSync(sourceRoot, packageRoot, {
      recursive: true,
      filter: (source) => !source.split(sep).includes('node_modules'),
    });
    assertRealDirectoryUnder(packageRoot, nodeModules, 'owner 包副本');
  }

  const runtimeSetupPath = resolve(fixtureRoot, 'runtime-preload.mjs');
  const runtimeCallLogPath = resolve(fixtureRoot, 'runtime-calls.json');
  writeFileSync(runtimeSetupPath, runtimePreloadSource(), 'utf8');
  const smokePath = resolve(fixtureRoot, 'consumer-smoke.mjs');
  const smokeSource = buildSmokeSource(packageSpecs, ['ts'], freshPlan, idls);
  writeFileSync(smokePath, smokeSource, 'utf8');
  const result = spawnSync(process.execPath, ['--import', pathToFileURL(runtimeSetupPath).href, smokePath], {
    cwd: fixtureRoot,
    encoding: 'utf8',
    shell: false,
    timeout: 30_000,
    env: { ...process.env, OFSL_V2_CONSUMER_FIXTURE_CALL_LOG: runtimeCallLogPath },
  });
  assert.equal(result.status, 0, [result.stderr, result.stdout].filter(Boolean).join('\n'));
  const observation = JSON.parse(result.stdout.trim().split(/\r?\n/u).at(-1));
  assert.deepEqual(observation.resource.missingResources, []);
  const threadObservation = observation.thread.observations.find((item) => item.target === 'ts');
  assert.equal(threadObservation?.unsupportedCode, -5);
  assert.deepEqual(threadObservation?.error, {
    code: -5,
    name: 'OFSN_ERR_NOT_SUPPORTED',
    message: 'not supported',
    module: 'execution',
  });
  const unknownCapability = observation.capability.observations.find((item) => item.unit === 'foundation' && item.value === 999999);
  assert.deepEqual(unknownCapability?.error, {
    code: -2,
    name: 'OFSN_ERR_INVALID_ARG',
    message: 'invalid argument',
    module: 'foundation',
  });
  const statusObservations = observation.error.observations;
  for (const item of statusObservations.filter((row) => row.code === -2)) {
    assert.deepEqual(item.error, {
      code: -2,
      name: 'OFSN_ERR_INVALID_ARG',
      message: 'invalid argument',
      module: 'foundation',
    });
    assert.equal(item.value, item.method === 'statusName' ? 'OFSN_ERR_INVALID_ARG' : 'invalid argument');
  }
  const unknownStatusCode = foundationVectors.find((item) => item.id === 'status-unknown')?.status;
  assert.equal(Number.isInteger(unknownStatusCode), true);
  for (const item of statusObservations.filter((row) => row.code === unknownStatusCode)) {
    assert.deepEqual(item.error, {
      code: unknownStatusCode,
      name: 'OFSN_ERR_UNKNOWN',
      message: 'unknown status',
      module: 'foundation',
    });
    assert.equal(item.value, item.method === 'statusName' ? 'OFSN_ERR_UNKNOWN' : 'unknown status');
  }
  assert.equal(statusObservations.filter((row) => row.code === -2).length, 2);
  assert.equal(statusObservations.filter((row) => row.code === unknownStatusCode).length, 2);
  const supportedResources = freshPlan.requirements.resource.checks
    .filter((item) => item.tsStatus !== 'unsupported')
    .map((item) => `${item.unit}:${item.type}`)
    .sort();
  assert.deepEqual([...observation.resource.created].sort(), supportedResources);
  assert.deepEqual([...observation.resource.destroyed].sort(), supportedResources);
  const runtimeCalls = JSON.parse(readFileSync(runtimeCallLogPath, 'utf8'));
  const activeCalls = new Set(runtimeCalls.map(({ module, symbol }) => `${module}:${symbol}`));
  assert.ok(activeCalls.has('foundation:ofsn_random_fill'));
  assert.ok(activeCalls.has('foundation:ofsn_capability_query'));
  assert.ok(activeCalls.has('execution:ofsn_thread_create'));
  for (const check of freshPlan.requirements.resource.checks.filter((item) => item.tsStatus !== 'unsupported')) {
    const unitFunctions = Object.values(idls[check.unit].services ?? {}).flatMap((service) => Object.values(service.functions ?? {}));
    const create = unitFunctions.find((item) => item.publicOwner === `${check.unit}.${check.type}` && item.resource_result);
    const destroy = unitFunctions.find((item) => item.publicOwner === `${check.unit}.${check.type}` && item.publicMethod === 'dispose');
    assert.ok(create?.cSymbol, `IDL ${check.unit}.${check.type} create cSymbol 缺失`);
    assert.ok(destroy?.cSymbol, `IDL ${check.unit}.${check.type} dispose cSymbol 缺失`);
    assert.ok(activeCalls.has(`${check.unit}:${create.cSymbol}`));
    assert.ok(activeCalls.has(`${check.unit}:${destroy.cSymbol}`));
  }
  const executorCloseIndex = runtimeCalls.findIndex((call) => call.module === 'execution' && call.symbol === executorClose.cSymbol && call.status === 0);
  const executorDestroyIndex = runtimeCalls.findIndex((call) => call.module === 'execution' && call.symbol === executorDestroy.cSymbol && call.status === 0);
  assert.ok(executorCloseIndex >= 0, 'Executor.close 必须调用当前 IDL 的 ofsn_executor_close');
  assert.ok(executorDestroyIndex > executorCloseIndex, 'Executor.close 必须先于 Executor.dispose');
  assert.equal(activeCalls.has('execution:ofsn_executor_shutdown'), false, '不得导出已退役的 executor shutdown 符号');
  assert.deepEqual(
    observation.resource.observations.filter((item) => item.unit === 'collections').map((item) => item.type),
    ['Deque'],
  );
  assert.equal(idls.collections.types.List?.kind, 'struct');
  for (const name of ['List', 'Map', 'Set']) {
    assert.equal(resourceNames.collections.includes(name), false);
  }
});

function runtimePreloadSource() {
  return `import { writeFileSync } from 'node:fs';
import { configureOfslRuntime, encodeOfslCanonicalJson } from '@openfsn/ofsl-runtime';

const callLogPath = process.env.OFSL_V2_CONSUMER_FIXTURE_CALL_LOG;
const statusInfo = new Map([
  [0, ['OFSN_OK', 'ok']],
  [-2, ['OFSN_ERR_INVALID_ARG', 'invalid argument']],
  [-4, ['OFSN_ERR_NOT_INITIALIZED', 'not initialized']],
  [-5, ['OFSN_ERR_NOT_SUPPORTED', 'not supported']],
  [-6, ['OFSN_ERR_RESOURCE_EXHAUSTED', 'resource exhausted']],
  [-7, ['OFSN_ERR_BUSY', 'busy']],
  [-999, ['OFSN_ERR_INTERNAL', 'internal error']],
]);
const workResultTypes = { WorkResult: { kind: 'struct', fields: [
  { name: 'kind', type: { type: 'int32' } },
  { name: 'scalarPayload', type: { type: 'uint64' } },
  { name: 'bytesPayload', type: { type: 'bytes' } },
] } };
const channelResultTypes = { ChannelTakeResult: { kind: 'struct', fields: [
  { name: 'kind', type: { type: 'int32' } },
  { name: 'scalarPayload', type: { type: 'uint64' } },
  { name: 'bytesPayload', type: { type: 'bytes' } },
  { name: 'present', type: { type: 'bool' } },
] } };
const recordedCalls = [];
function record(module, symbol, args, status) {
  recordedCalls.push({ module, symbol, argument: args[0] === undefined ? null : String(args[0]), status });
  if (callLogPath) writeFileSync(callLogPath, JSON.stringify(recordedCalls), 'utf8');
}

function createModule(module) {
  const memory = new WebAssembly.Memory({ initial: 2 });
  const view = () => new DataView(memory.buffer);
  const heap = () => new Uint8Array(memory.buffer);
  let allocationPointer = 4096;
  let stringPointer = 64;
  let nextHandle = 100;
  let nextFunction = 1;
  const executors = new Set();
  const closedExecutors = new Set();
  const timers = new Set();
  const stringPointers = new Map();
  const exports = {};
  function cString(value) {
    if (stringPointers.has(value)) return stringPointers.get(value);
    const pointer = stringPointer;
    const bytes = new TextEncoder().encode(value + '\\0');
    heap().set(bytes, pointer);
    stringPointer += bytes.length;
    stringPointers.set(value, pointer);
    return pointer;
  }
  function add(symbol, invoke, shouldRecord = true) {
    exports[symbol] = (...args) => {
      const status = invoke(...args);
      if (shouldRecord) record(module, symbol, args, status);
      return status;
    };
  }
  add('ofsn_alloc', (size) => {
    const pointer = allocationPointer;
    allocationPointer += Math.max(8, Math.ceil(Number(size) / 8) * 8);
    if (allocationPointer >= memory.buffer.byteLength) throw new RangeError('测试夹具线性内存不足');
    return pointer;
  }, false);
  add('ofsn_free', () => 0, false);
  add('ofsn_status_name_get', (code) => cString(statusInfo.get(Number(code))?.[0] ?? 'OFSN_ERR_UNKNOWN'), false);
  add('ofsn_status_message_get', (code) => cString(statusInfo.get(Number(code))?.[1] ?? 'unknown status'), false);
  add('ofsn_random_fill', (pointer, length) => {
    heap().fill(0x5a, Number(pointer), Number(pointer) + Number(length));
    return 0;
  });
  add('ofsn_capability_query', (capability, versionPointer, supportedPointer) => {
    if (Number(capability) !== 1) return -2;
    view().setUint32(Number(versionPointer), 2, true);
    view().setInt32(Number(supportedPointer), 1, true);
    return 0;
  });
  add('ofsn_version_get', (versionPointer) => {
    view().setUint32(Number(versionPointer), 2, true);
    return 0;
  });
  add('ofsn_execution_capability_get', (capability, versionPointer, supportedPointer) => {
    if (![10, 12].includes(Number(capability))) return -2;
    view().setBigUint64(Number(versionPointer), 1n, true);
    view().setInt32(Number(supportedPointer), Number(capability) === 10 ? 1 : 0, true);
    return 0;
  });
  add('ofsn_executor_run_one', (_handle, resultPointer) => {
    view().setInt32(Number(resultPointer), 1, true);
    return 0;
  });
  add('ofsn_collections_deque_size_get', (_handle, resultPointer) => {
    view().setBigUint64(Number(resultPointer), 0n, true);
    return 0;
  });
  function writeJsonResult(type, value, types, args) {
    const bytes = new TextEncoder().encode(encodeOfslCanonicalJson({ type }, value, { types, profile: 'v2' }));
    const outputPointer = Number(args.at(-3));
    const outputCapacity = Number(args.at(-2));
    const lengthPointer = Number(args.at(-1));
    view().setBigUint64(lengthPointer, BigInt(bytes.byteLength), true);
    if (outputCapacity < bytes.byteLength) return -3;
    heap().set(bytes, outputPointer);
    return 0;
  }
  add('ofsn_future_result_read', (...args) => writeJsonResult('WorkResult', {
    kind: 8,
    scalarPayload: 42n,
    bytesPayload: Uint8Array.from([3, 2, 1]),
  }, workResultTypes, args));
  add('ofsn_channel_read', (...args) => writeJsonResult('ChannelTakeResult', {
    kind: 1,
    scalarPayload: 1n,
    bytesPayload: Uint8Array.from([1]),
    present: true,
  }, channelResultTypes, args));
  add('ofsn_channel_write', () => 0);
  for (const symbol of [
    'ofsn_callback_create',
    'ofsn_cancellation_token_create',
    'ofsn_channel_create',
    'ofsn_executor_create',
    'ofsn_timer_create',
    'ofsn_task_submit',
    'ofsn_future_create',
    'ofsn_collections_concurrent_list_create',
    'ofsn_collections_concurrent_map_create',
    'ofsn_collections_concurrent_set_create',
    'ofsn_collections_deque_create',
  ]) {
    add(symbol, (...args) => {
      const handle = nextHandle++;
      view().setUint32(Number(args.at(-1)), handle, true);
      if (symbol === 'ofsn_executor_create') executors.add(handle);
      if (symbol === 'ofsn_timer_create') timers.add(handle);
      return 0;
    });
  }
  add('ofsn_executor_close', (handle) => {
    const executor = Number(handle);
    if (!executors.has(executor)) return -4;
    closedExecutors.add(executor);
    return 0;
  });
  add('ofsn_executor_destroy', (handle) => {
    const executor = Number(handle);
    if (!closedExecutors.has(executor)) return -7;
    closedExecutors.delete(executor);
    executors.delete(executor);
    return 0;
  });
  add('ofsn_timer_destroy', (handle) => {
    const timer = Number(handle);
    if (!timers.has(timer)) return -4;
    timers.delete(timer);
    return 0;
  });
  add('ofsn_thread_create', () => -5);
  for (const symbol of [
    'ofsn_callback_destroy',
    'ofsn_cancellation_token_destroy',
    'ofsn_channel_destroy',
    'ofsn_channel_close',
    'ofsn_task_destroy',
    'ofsn_future_destroy',
    'ofsn_collections_concurrent_list_destroy',
    'ofsn_collections_concurrent_map_destroy',
    'ofsn_collections_concurrent_set_destroy',
    'ofsn_collections_deque_destroy',
  ]) add(symbol, () => 0);
  exports.addFunction = () => nextFunction++;
  exports.removeFunction = () => {};
  exports.memory = memory;
  return {
    exports,
    memory,
    addFunction: exports.addFunction,
    removeFunction: exports.removeFunction,
  };
}

configureOfslRuntime({
  moduleFactories: Object.fromEntries(['foundation', 'collections', 'execution'].map((module) => [
    module,
    () => createModule(module),
  ])),
});
const { SecureRandom } = await import('@openfsn/ofstd');
const fill = SecureRandom.fill;
SecureRandom.fill = async function(buffer) {
  await fill.call(this, buffer);
  if (!buffer.every((value) => value === 0x5a)) throw new Error('SecureRandom.fill 未回写测试夹具字节');
};
`;
}

function assertRealDirectoryUnder(path, allowedRoot, label) {
  const info = lstatSync(path);
  assert.equal(info.isSymbolicLink(), false, `${label} 不能是符号链接/Junction：${path}`);
  assert.equal(info.isDirectory(), true, `${label} 必须是目录：${path}`);
  const realPath = realpathSync(path);
  const realAllowedRoot = realpathSync(allowedRoot);
  const relation = relative(realAllowedRoot, realPath);
  assert.equal(
    relation === '' || (!isAbsolute(relation) && relation !== '..' && !relation.startsWith(`..${sep}`)),
    true,
    `${label} 越出允许根目录：${realPath}`,
  );
}

function assertCopySource(sourceRoot, allowedRoot, label) {
  assertRealDirectoryUnder(sourceRoot, allowedRoot, `${label} 源目录`);
  const pending = [sourceRoot];
  while (pending.length > 0) {
    const current = pending.pop();
    for (const entry of readdirSync(current)) {
      if (entry === 'node_modules') continue;
      const path = resolve(current, entry);
      const info = lstatSync(path);
      assert.equal(info.isSymbolicLink(), false, `${label} 源目录含链接：${path}`);
      if (info.isDirectory()) pending.push(path);
      else assert.equal(info.isFile(), true, `${label} 源目录含特殊文件：${path}`);
    }
  }
}
