import assert from 'node:assert/strict';
import test from 'node:test';

import { buildFreshOfflineConsumerPlan, validateFreshOfflineObservation } from './fresh-offline-consumers-model.mjs';

const configuration = { module: 'ofstd', contractUnits: ['foundation', 'execution'], activeTargets: ['ts', 'cpp_sdk'], frozenTargets: ['node', 'php', 'java', 'python'] };
const vectors = { foundation: [
  { id: 'capability-known', capability: 1 }, { id: 'capability-unknown', capability: 999999 },
  { id: 'status-known', status: -2, expect: { name: 'OFSN_ERR_INVALID_ARG', message: 'invalid argument' } },
  { id: 'status-unknown', status: -123456789, expect: { name: 'OFSN_ERR_UNKNOWN', message: 'unknown status' } },
] };
const idls = {
  foundation: { contract: { capabilities: [{ id: 1, name: 'FOUNDATION', available: true }, { id: 10, name: 'EXECUTION', available: true }, { id: 12, name: 'PARALLEL_THREADS', available: true }] }, services: { Foundation: { functions: {} } }, errors: { values: [] }, types: {} },
  execution: { services: { Execution: { functions: { capabilityQuery: { params: [], returns: { type: 'void' } }, threadCreate: { returns: { type: 'Thread' } }, threadJoin: { params: [{ type: { type: 'Thread' } }], returns: { type: 'WorkResult' } } } } }, errors: { values: [] }, types: { Thread: { kind: 'resource', lifecycle: { create: 'threadCreate', destroy: 'threadDestroy' } } } },
};
const packageSpecs = [
  { name: '@openfsn/ofsl-runtime', version: '1.0.0', dependencies: {} },
  { name: '@openfsn/ofsl-consumer-kit', version: '1.0.0', dependencies: {} },
  { name: '@openfsn/ofstd', version: '1.0.0', dependencies: {} },
  { name: '@openfsn/ofsl-execution', version: '1.0.0', dependencies: { '@openfsn/ofsl-runtime': '1.0.0' } },
];
const planOptions = { configuration, idls, packageSpecs, surfaces: ['c', 'cpp', 'wasm', 'ts', 'js'], vectors, errorRegistry: { global: [{ name: 'OFSN_ERR_INVALID_ARG', code: -2 }, { name: 'OFSN_ERR_NOT_SUPPORTED', code: -5 }] }, targetThreadSupport: { ts: 'unsupported', cpp_sdk: 'supported' } };

function validObservation() {
  const plan = buildFreshOfflineConsumerPlan(planOptions);
  const supportedResources = plan.requirements.resource.checks.filter((check) => check.tsStatus === 'supported');
  return {
    activeTargets: ['ts', 'cpp_sdk'], targets: { ts: { status: 'passed' }, cpp_sdk: { status: 'passed' } },
    surfaces: Object.fromEntries(plan.surfaces.map((surface) => [surface, { status: 'passed' }])),
    packages: [
      { name: '@openfsn/ofsl-runtime', target: 'support', module: null, version: '1.0.0', entry: 'index.js', types: 'index.d.ts', typesRequired: true, runtimeDependency: null },
      { name: '@openfsn/ofsl-consumer-kit', target: 'support', module: null, version: '1.0.0', entry: 'index.js', types: null, typesRequired: false, runtimeDependency: null },
      { name: '@openfsn/ofstd', target: 'ts', module: 'foundation', version: '1.0.0', entry: 'Foundation.js', types: 'Foundation.d.ts', typesRequired: true, runtimeDependency: null },
      { name: '@openfsn/ofsl-execution', target: 'ts', module: 'execution', version: '1.0.0', entry: 'Execution.js', types: 'Execution.d.ts', typesRequired: true, runtimeDependency: '1.0.0' },
    ],
    paths: ['node_modules/@openfsn/ofstd/Foundation.js'],
    smoke: {
      surfaces: Object.fromEntries(['ts', 'wasm', 'js'].map((surface) => [surface, 'passed'])),
      capability: { status: 'passed', known: true, unknown: 'fail-closed', observations: plan.requirements.capability.checks.flatMap((check) => [{ unit: check.unit, method: check.method, value: check.known }, { unit: check.unit, method: check.method, value: check.unknown, errorCode: check.unknownErrorCode }]) },
      error: { status: 'passed', known: true, unknown: 'fail-closed', observations: plan.requirements.error.checks.flatMap((check) => [{ method: check.method, code: check.known, value: check.knownExpected }, { method: check.method, code: check.unknown, value: check.unknownExpected, failClosed: true }]) },
      resource: { status: 'passed', known: true, unknown: 'fail-closed', created: supportedResources.map((check) => `${check.unit}:${check.type}`), destroyed: supportedResources.map((check) => `${check.unit}:${check.type}`), observations: plan.requirements.resource.checks.map((check) => check.tsStatus === 'supported'
        ? { unit: check.unit, type: check.type, create: check.create, destroy: check.destroy, createResult: 'passed', destroyResult: 'passed' }
        : { unit: check.unit, type: check.type, create: check.create, destroy: check.destroy, createResult: 'unsupported', destroyResult: 'not-applicable', unsupportedCode: -5 }) },
      thread: { status: 'fail-closed', reason: 'target-evidence', observations: plan.requirements.thread.checks.map((check) => ({ target: check.target, method: check.method, join: check.join, unsupportedCode: check.status === 'unsupported' ? check.unsupportedCode : null, status: check.status })) },
    },
  };
}

test('fresh/offline plan 从 IDL、registry、vectors 推导具体检查', () => {
  const plan = buildFreshOfflineConsumerPlan(planOptions);
  assert.equal(plan.requirements.capability.checks[0].known, 1);
  assert.equal(plan.requirements.capability.checks[1].known, 10);
  assert.equal(plan.requirements.error.checks[0].unknown, -123456789);
  assert.deepEqual(
    Object.fromEntries(['unit', 'type', 'create', 'destroy'].map((key) => [key, plan.requirements.resource.checks[0][key]])),
    { unit: 'execution', type: 'Thread', create: 'threadCreate', destroy: 'threadDestroy' },
  );
  assert.equal(plan.requirements.resource.checks[0].tsStatus, 'unsupported');
  assert.equal(plan.requirements.thread.checks.find((check) => check.target === 'ts').unsupportedCode, -5);
});

test('WASM negative vector 必须把对应 unit 资源标记为显式 unsupported', () => {
  const plan = buildFreshOfflineConsumerPlan({
    ...planOptions,
    configuration: { ...configuration, contractUnits: [...configuration.contractUnits, 'atomic', 'synchronization'] },
    idls: {
      ...idls,
      atomic: { services: { Atomic: { functions: { valueCreate: {} } } }, errors: { values: [] }, types: { Value: { kind: 'resource', lifecycle: { create: 'valueCreate', destroy: 'valueDestroy' } } } },
      synchronization: { services: { Synchronization: { functions: { boundedQueueCreate: {} } } }, errors: { values: [] }, types: { BoundedQueue: { kind: 'resource', lifecycle: { create: 'boundedQueueCreate', destroy: 'boundedQueueDestroy' } } } },
    },
    vectors: {
      ...vectors,
      atomic: [{ expect: { error: { code: -5 } }, skipAdapters: ['cpp'] }],
      synchronization: [{ expect: { error: { code: -5 } }, skipAdapters: ['node'] }],
    },
  });
  for (const unit of ['atomic', 'synchronization']) {
    const check = plan.requirements.resource.checks.find((item) => item.unit === unit);
    assert.equal(check.tsStatus, 'unsupported');
    assert.equal(check.unsupportedCode, -5);
  }
});

test('fresh/offline observation 必须覆盖 target/surface 与具体能力检查', () => {
  const plan = buildFreshOfflineConsumerPlan(planOptions);
  assert.deepEqual(validateFreshOfflineObservation(validObservation(), plan), []);
});

test('canonical JSON 重排 object keys 不得破坏 target/surface readback', () => {
  const plan = buildFreshOfflineConsumerPlan(planOptions);
  const observation = validObservation();
  observation.targets = { cpp_sdk: observation.targets.cpp_sdk, ts: observation.targets.ts };
  observation.surfaces = Object.fromEntries(Object.entries(observation.surfaces).reverse());
  assert.deepEqual(validateFreshOfflineObservation(observation, plan), []);
});

test('Foundation abiVersion 单点不得冒充全能力 consumer smoke', () => {
  const plan = buildFreshOfflineConsumerPlan(planOptions);
  const observation = validObservation();
  observation.smoke = { foundationAbiVersion: 'only' };
  const failures = validateFreshOfflineObservation(observation, plan);
  assert.ok(failures.some((failure) => failure.includes('capability')));
  assert.ok(failures.some((failure) => failure.includes('resource')));
  assert.ok(failures.some((failure) => failure.includes('thread')));
});

test('fresh/offline observation 拒绝 workspace/绝对路径、active target 漏报与 concrete method 漏报', () => {
  const plan = buildFreshOfflineConsumerPlan(planOptions);
  const observation = validObservation();
  observation.activeTargets = ['ts'];
  observation.paths.push('C:/workspace/openfsn-ofsl/dist/ts/execution/Execution.js');
  observation.smoke.resource.observations[0].create = 'wrongCreate';
  const failures = validateFreshOfflineObservation(observation, plan);
  assert.ok(failures.some((failure) => failure.includes('active target')));
  assert.ok(failures.some((failure) => failure.includes('workspace') || failure.includes('绝对')));
  assert.ok(failures.some((failure) => failure.includes('resource')));
});

test('线程契约只能按 executable evidence 显式 fail-closed/supported', () => {
  const plan = buildFreshOfflineConsumerPlan(planOptions);
  const observation = validObservation();
  observation.smoke.thread.observations[0].unsupportedCode = -123;
  const failures = validateFreshOfflineObservation(observation, plan);
  assert.ok(failures.some((failure) => failure.includes('thread')));
});

test('resource observation 按 unit/type 区分，不能用 execution Thread 回显 atomic Value', () => {
  const plan = {
    activeTargets: ['ts'], targetChecks: ['ts'], surfaces: ['ts'], frozenTargets: [],
    requirements: {
      resource: { required: true, checks: [
        { unit: 'atomic', type: 'Value', create: 'valueCreate', destroy: 'valueDestroy' },
        { unit: 'execution', type: 'Thread', create: 'threadCreate', destroy: 'threadDestroy' },
      ] },
    },
  };
  const observation = {
    activeTargets: ['ts'], targets: { ts: { status: 'passed' } }, surfaces: { ts: { status: 'passed' } },
    packages: [{ name: '@openfsn/ofstd', version: '1.0.0', entry: 'index.js', typesRequired: false, runtimeDependency: null }], paths: [],
    smoke: { resource: { status: 'passed', created: ['execution:Thread'], destroyed: ['execution:Thread'], observations: [{ unit: 'execution', type: 'Thread', create: 'threadCreate', destroy: 'threadDestroy', createResult: 'passed', destroyResult: 'passed' }] } },
  };
  const failures = validateFreshOfflineObservation(observation, plan);
  assert.ok(failures.some((failure) => failure.includes('atomic') || failure.includes('Value')));
});
