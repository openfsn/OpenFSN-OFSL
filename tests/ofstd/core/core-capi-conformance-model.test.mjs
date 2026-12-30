import assert from 'node:assert/strict';
import test from 'node:test';

import {
  buildConformancePlan,
  inspectConformancePlan,
  inspectRuntimeReceipts,
  loadConformanceSources,
} from './core-capi-conformance-model.mjs';

test('production：Core/C ABI 计划必须从 surface inventory 和 aggregate manifest 派生完整 unit 范围', () => {
  const plan = buildConformancePlan(loadConformanceSources());
  assert.deepEqual(plan.units, [
    'foundation', 'numeric', 'math', 'binary', 'memory', 'collections',
    'time', 'deterministic_random', 'atomic', 'synchronization', 'execution',
  ]);
  assert.equal(plan.publicFunctions, 188);
  assert.equal(plan.resources, 22);
  assert.deepEqual(plan.activeSdkTargets, ['ts', 'cpp_sdk']);
  assert.deepEqual(inspectConformancePlan(plan), []);
});

test('production：每个 unit 必须有真实 Core 或 Foundation runtime 路线，执行单元必须保留直接 Core harness', () => {
  const plan = buildConformancePlan(loadConformanceSources());
  assert.deepEqual(plan.coreRoutes.map((route) => route.units), [
    ['foundation'],
    ['numeric'],
    ['math'],
    ['binary'],
    ['memory'],
    ['collections'],
    ['time', 'deterministic_random'],
    ['atomic', 'synchronization'],
    ['execution'],
  ]);
  assert.equal(plan.coreRoutes.at(-1).command.path, 'tests/ofstd/core/execution-core-conformance.cpp');
  assert.ok(plan.coreRoutes.every((route) => route.runtime === true));
});

test('production：C ABI 计划必须复用现有 matrix/生命周期路径并绑定状态、two-phase、allocator 与异常证据', () => {
  const plan = buildConformancePlan(loadConformanceSources());
  assert.deepEqual(plan.capiRoutes.map((route) => route.kind), [
    'foundation-runtime',
    'foundation-allocator-failure',
    'matrix-cpp',
    'collections-cpp-runtime',
    'atomic-synchronization-lifecycle',
    'execution-cpp-runtime',
    'execution-capi-exception',
  ]);
  assert.deepEqual(
    plan.capiRoutes.find((route) => route.kind === 'matrix-cpp').manifests,
    [
      'numeric.matrix.manifest.json',
      'math.matrix.manifest.json',
      'binary.matrix.manifest.json',
      'memory.matrix.manifest.json',
      'time.matrix.manifest.json',
      'deterministic_random.matrix.manifest.json',
      'atomic.matrix.manifest.json',
      'synchronization.matrix.manifest.json',
    ],
  );
  assert.deepEqual(
    plan.requirements.map((requirement) => requirement.id),
    ['normal', 'boundary', 'null-invalid-utf8', 'integer-overflow', 'status-exception', 'buffer-atomicity', 'allocator-failure', 'resource-lifecycle'],
  );
  assert.ok(plan.requirements.every((requirement) => requirement.runtimeRouteKinds.length > 0));
  assert.ok(plan.requirements.find((requirement) => requirement.id === 'buffer-atomicity').runtimeRouteKinds.includes('matrix-cpp'));
  assert.ok(plan.requirements.find((requirement) => requirement.id === 'resource-lifecycle').runtimeRouteKinds.includes('atomic-synchronization-lifecycle'));
  assert.ok(plan.requirements.find((requirement) => requirement.id === 'status-exception').runtimeRouteKinds.includes('execution-capi-exception'));
});

test('production：188 个公开函数与 22 个资源必须分别绑定 raw 边界、Core/C ABI 行为和生命周期回执', () => {
  const plan = buildConformancePlan(loadConformanceSources());

  assert.equal(plan.functionCoverage.length, plan.publicFunctions);
  assert.equal(plan.resourceCoverage.length, plan.resources);
  assert.ok(plan.functionCoverage.every((entry) => (
    entry.rawCapiBoundaryCase?.id
    && entry.coreBehaviorCase?.id
    && entry.capiBehaviorCase?.id
    && entry.glueEvidence?.frozenPath
    && entry.glueEvidence?.livePath
    && entry.glueEvidence?.frozenFileSha256
    && entry.glueEvidence?.liveFileSha256
    && (entry.global ? entry.coreBehaviorCase.path === 'runtime-direct' : entry.coreBehaviorCase.path === 'core-direct')
    && entry.capiBehaviorCase.path === 'direct-raw'
    && entry.coreBehaviorCase.id !== entry.capiBehaviorCase.id
  )));
  assert.ok(plan.resourceCoverage.every((entry) => (
    entry.lifecycleCases?.repeatedDestroy?.id
    && entry.lifecycleCases?.useAfterDestroy?.id
    && entry.lifecycleCases?.destroyRace?.id
  )));
  assert.ok(plan.requirements.every((entry) => Array.isArray(entry.caseIds) && entry.caseIds.length > 0));

  const receipts = [
    ...plan.functionCoverage.flatMap((entry) => [entry.rawCapiBoundaryCase.id, entry.coreBehaviorCase.id, entry.capiBehaviorCase.id]),
    ...plan.resourceCoverage.flatMap((entry) => Object.values(entry.lifecycleCases).map((item) => item.id)),
    ...plan.requirements.flatMap((entry) => entry.caseIds),
  ];
  assert.deepEqual(inspectRuntimeReceipts(plan, receipts), []);
  assert.deepEqual(
    inspectRuntimeReceipts(plan, receipts.filter((id) => id !== 'capi-live:numeric:function:convert')),
    ['runtime-receipt:missing:capi-live:numeric:function:convert'],
  );
});

test('mutation：缺失 unit、缺失 requirement、无效命令及缺少 two-phase/lifecycle 证据必须 fail-closed', () => {
  const plan = buildConformancePlan(loadConformanceSources());
  const missingUnit = structuredClone(plan);
  missingUnit.units.pop();
  assert.ok(inspectConformancePlan(missingUnit).includes('units:surface-matrix-mismatch'));

  const missingRequirement = structuredClone(plan);
  missingRequirement.requirements = missingRequirement.requirements.filter((entry) => entry.id !== 'buffer-atomicity');
  assert.ok(inspectConformancePlan(missingRequirement).includes('requirements:missing:buffer-atomicity'));

  const invalidCommand = structuredClone(plan);
  invalidCommand.capiRoutes[1].command.path = 'tests/does-not-exist.mjs';
  assert.ok(inspectConformancePlan(invalidCommand).some((finding) => finding.startsWith('command:missing:')));

  const invalidManifest = structuredClone(plan);
  invalidManifest.capiRoutes.find((entry) => entry.kind === 'matrix-cpp').manifests[5] = 'deterministic-random.matrix.manifest.json';
  assert.ok(inspectConformancePlan(invalidManifest).includes('matrix-manifest:invalid:deterministic-random.matrix.manifest.json'));

  const missingTwoPhase = structuredClone(plan);
  missingTwoPhase.requirements.find((entry) => entry.id === 'buffer-atomicity').runtimeRouteKinds = [];
  assert.ok(inspectConformancePlan(missingTwoPhase).includes('requirements:missing-runtime:buffer-atomicity'));

  const missingLifecycle = structuredClone(plan);
  missingLifecycle.requirements.find((entry) => entry.id === 'resource-lifecycle').runtimeRouteKinds = ['matrix-cpp'];
  assert.ok(inspectConformancePlan(missingLifecycle).includes('requirements:lifecycle-route-missing'));

  const missingRawBoundary = structuredClone(plan);
  delete missingRawBoundary.functionCoverage[0].rawCapiBoundaryCase;
  assert.ok(inspectConformancePlan(missingRawBoundary).includes('function-coverage:missing-raw:foundation:symbol:ofsn_alloc'));

  const missingCoreBehavior = structuredClone(plan);
  delete missingCoreBehavior.functionCoverage[0].coreBehaviorCase;
  assert.ok(inspectConformancePlan(missingCoreBehavior).includes('function-coverage:missing-core:foundation:symbol:ofsn_alloc'));

  const missingCapiBehavior = structuredClone(plan);
  delete missingCapiBehavior.functionCoverage[0].capiBehaviorCase;
  assert.ok(inspectConformancePlan(missingCapiBehavior).includes('function-coverage:missing-capi:foundation:symbol:ofsn_alloc'));

  const missingResourceLifecycle = structuredClone(plan);
  delete missingResourceLifecycle.resourceCoverage[0].lifecycleCases.useAfterDestroy;
  assert.ok(inspectConformancePlan(missingResourceLifecycle).includes('resource-coverage:missing-useAfterDestroy:memory:resource:Buffer'));

  const missingRequirementCase = structuredClone(plan);
  missingRequirementCase.requirements.find((entry) => entry.id === 'allocator-failure').caseIds = [];
  assert.ok(inspectConformancePlan(missingRequirementCase).includes('requirements:missing-cases:allocator-failure'));
});

test('mutation：函数 glue 证据必须绑定冻结 archive 的路径、hash、symbol 与 normalized Core call', () => {
  const plan = buildConformancePlan(loadConformanceSources());
  const service = plan.functionCoverage.find((entry) => entry.key === 'numeric:function:convert');
  assert.ok(service.glueEvidence.frozenPath);
  assert.ok(service.glueEvidence.livePath);
  assert.ok(service.glueEvidence.frozenFileSha256);
  assert.ok(service.glueEvidence.liveFileSha256);
  assert.ok(service.glueEvidence.frozenBodySha256);
  assert.ok(service.glueEvidence.liveBodySha256);
  assert.ok(service.glueEvidence.frozenCoreCall);
  assert.ok(service.glueEvidence.liveCoreCall);

  const wrongPath = structuredClone(plan);
  wrongPath.functionCoverage.find((entry) => entry.key === service.key).glueEvidence.livePath = 'dist/cpp/math/math_c_api.cpp';
  assert.ok(inspectConformancePlan(wrongPath).includes(`glue-evidence:path-mismatch:${service.key}`));

  const wrongFileHash = structuredClone(plan);
  wrongFileHash.functionCoverage.find((entry) => entry.key === service.key).glueEvidence.liveFileSha256 = '0'.repeat(64);
  assert.ok(inspectConformancePlan(wrongFileHash).includes(`glue-evidence:file-hash-mismatch:${service.key}`));

  const wrongBodyHash = structuredClone(plan);
  wrongBodyHash.functionCoverage.find((entry) => entry.key === service.key).glueEvidence.liveBodySha256 = '0'.repeat(64);
  assert.ok(inspectConformancePlan(wrongBodyHash).includes(`glue-evidence:body-hash-mismatch:${service.key}`));

  const wrongCoreCall = structuredClone(plan);
  wrongCoreCall.functionCoverage.find((entry) => entry.key === service.key).glueEvidence.liveCoreCall = 'ctx->core.parse()';
  assert.ok(inspectConformancePlan(wrongCoreCall).includes(`glue-evidence:core-call-mismatch:${service.key}`));

  const wrongSymbol = structuredClone(plan);
  wrongSymbol.functionCoverage.find((entry) => entry.key === service.key).glueEvidence.symbol = 'ofsn_numeric_parse';
  assert.ok(inspectConformancePlan(wrongSymbol).includes(`glue-evidence:symbol-mismatch:${service.key}`));

  const missingBody = structuredClone(plan);
  delete missingBody.functionCoverage.find((entry) => entry.key === service.key).glueEvidence.liveBodySha256;
  assert.ok(inspectConformancePlan(missingBody).includes(`glue-evidence:body-hash-mismatch:${service.key}`));

  const foundation = plan.functionCoverage.find((entry) => entry.key === 'foundation:symbol:ofsn_alloc');
  assert.ok(foundation.glueEvidence.frozenPath);
  const wrongFoundationHash = structuredClone(plan);
  wrongFoundationHash.functionCoverage.find((entry) => entry.key === foundation.key).glueEvidence.liveFileSha256 = '0'.repeat(64);
  assert.ok(inspectConformancePlan(wrongFoundationHash).includes(`glue-evidence:file-hash-mismatch:${foundation.key}`));
});
