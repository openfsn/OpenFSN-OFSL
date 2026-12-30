import assert from 'node:assert/strict';
import { test } from 'node:test';

import { buildEmitContext } from '../../scripts/generator/lib/emit-context.mjs';

test('V2 independent 资源结果不得登记 dependency 或增加 dependent_count', () => {
  const fn = generatedFunction('cloneIndependent', {
    relation: 'independent', dependencies: [],
  }, { v2: true });

  assertNoExplicitResourceDependencies(fn.cAbi.glueBody, ['left', 'right']);
});

test('V2 dependent 资源结果只能登记显式命名的直接 resource 参数', () => {
  const fn = generatedFunction('cloneDependent', {
    relation: 'dependent', dependencies: ['left'],
  }, { v2: true });

  assertExplicitResourceDependencies(fn.cAbi.glueBody, ['left']);
  assertNoNamedResourceDependency(fn.cAbi.glueBody, 'right');
});

test('Generator 必须拒绝成功 lowering 缺失 resource_result 的 V1 IDL', () => {
  const failures = [];
  const context = buildEmitContext({
    idl: fixtureIdl(),
    requestedModuleName: 'ownershipfixture',
    sdkSurface: 'OwnershipFixture',
    sdkTargetIds: [],
    deliveryProfile: 'test_fixture',
  }, failures);

  assert.equal(context, null);
  assert.match(failures.join('\n'), /module generation accepts only explicit IDL schema 2\.0\.0 \/ 2\.1\.0; received 1\.0\.0/);
});

test('v2 资源结果 C++ glue 必须完成 owner 获取、发布、rollback 与 owner 回收交接', () => {
  const { context, fn } = generatedContext('cloneDependent', {
    relation: 'dependent', dependencies: ['left'],
  }, { v2: true });
  const glue = fn.cAbi.glueBody;

  assert.equal(context.isV2, true);
  assert.equal(context.allowFixtureLifecycleGlue, true);
  assert.equal(fn.cAbi.cName, 'ofsn_value_copy');

  assertOrdered(glue, [
    'ofsl_lifecycle_envelope->owner = ctx;',
    'ofsl_lifecycle_envelope->payload = ofsl_lifecycle_payload.get();',
    'ofsl_lifecycle_handle->owner = ctx;',
    'ofsl_lifecycle_handle->envelope = ofsl_lifecycle_envelope.get();',
    'ofsl_lifecycle_envelope->wrapper = ofsl_lifecycle_handle.get();',
  ]);
  const normalTransfer = glue.slice(glue.indexOf('ofsl_lifecycle_envelope->wrapper = ofsl_lifecycle_handle.get();'));
  assertOrdered(normalTransfer, [
    'ofsl_lifecycle_envelope->wrapper = ofsl_lifecycle_handle.get();',
    'ofsl_lifecycle_publish(ofsl_lifecycle_envelope.get());',
    '*out_handle = ofsl_lifecycle_handle.release();',
    'ofsl_lifecycle_payload.release();',
    'ofsl_lifecycle_envelope.release();',
    'ofsl_lifecycle_token_open = false;',
  ]);

  const rollbackMarker = 'const ofsn_status_t ofsl_lifecycle_rollback_status';
  assert.equal(countOccurrences(glue, rollbackMarker), 4,
    '每个 token 已获取后的可观察异常出口都必须执行 rollback');
  for (const rollback of splitRollbackBlocks(glue, rollbackMarker)) {
    assertOrdered(rollback, [
      'close_payload(ctx, ofsl_lifecycle_envelope->payload);',
      'if (ofsl_lifecycle_rollback_status != OFSN_OK) {',
      'ofsl_lifecycle_publish(ofsl_lifecycle_envelope.get());',
      'ofsl_lifecycle_payload.release();',
      'ofsl_lifecycle_envelope.release();',
    ]);
  }

  assertOrdered(context.resourceDestroyCleanup, [
    'while (ctx->resource_registry_tail != nullptr)',
    'close_status = envelope->close_payload(ctx, envelope->payload);',
    'delete envelope->payload;',
    'envelope->destroy_wrapper(envelope->wrapper);',
    'delete envelope;',
  ]);
});

test('optional resource 返回必须保留真实 resource 类型、presence 与 independent lowering', () => {
  const fn = generatedFunction('tryClone', {
    relation: 'independent', dependencies: [],
  }, { returns: { type: 'optional', item: { type: 'Value' } }, v2: true });

  assert.equal(fn.cAbi.returns.resourceName, 'Value');
  assert.equal(fn.cAbi.returns.isOptionalReturn, true);
  assert.match(fn.cAbi.prototype, /ofsn_ownershipfixture_value_t\*\* out_handle, int32_t\* out_present/);
  assertNoExplicitResourceDependencies(fn.cAbi.glueBody, ['left', 'right']);
  assert.match(fn.cAbi.glueBody, /\*out_present = 0/);
  assert.match(fn.cAbi.sdk.v2WasmBody, /outPresentPtr[\s\S]*present === 0[\s\S]*return null/);
  assert.match(fn.cAbi.sdk.v2WasmBody, /Value\.createFromOwner\(OFSL_RESOURCE_FACTORY/);
  assert.doesNotMatch(fn.cAbi.sdk.v2WasmBody, /return new Value\(/);
  assert.match(`${fn.cAbi.sdk.nodeAsyncBody}\n${fn.cAbi.sdk.nodeSyncBody}`, /rawResource[\s\S]*=== null[\s\S]*return null/);
  assert.match(fn.cAbi.sdk.cppBody, /out_present[\s\S]*std::nullopt/);
});

test('v2 resource type 缺少 publicOwner 必须 fail-closed，合法夹具使用 live 元数据形状', () => {
  const idl = fixtureIdl({ v2: true });
  delete idl.types.Value.publicOwner;
  const failures = [];
  assert.throws(() => buildEmitContext({
    idl,
    requestedModuleName: 'ownershipfixture',
    sdkSurface: 'OwnershipFixture',
    sdkTargetIds: [],
    deliveryProfile: 'test_fixture',
    coreBinding: 'generated_core_anchor',
    allowFixtureLifecycleGlue: true,
  }, failures), /v2 TypeScript SDK type Value has no public owner/,
    'v2 resource type 不得借 fixture 绕过 publicOwner 闭合');
});

function assertExplicitResourceDependencies(glue, dependencyNames) {
  assert.match(glue, new RegExp(`dependencies\\.reserve\\(${dependencyNames.length}\\)`));
  for (const dependencyName of dependencyNames) {
    assert.match(glue, new RegExp(`${dependencyName}->envelope == nullptr`));
    assert.match(glue, new RegExp(`std::find\\(ofsl_lifecycle_envelope->dependencies\\.begin\\(\\), ofsl_lifecycle_envelope->dependencies\\.end\\(\\), ${dependencyName}->envelope\\)`));
    assert.match(glue, new RegExp(`dependencies\\.push_back\\(${dependencyName}->envelope\\)`));
  }
  assertCommonPublishDependencyLoop(glue);
}

function assertNoExplicitResourceDependencies(glue, dependencyNames) {
  assert.doesNotMatch(glue, /ofsl_lifecycle_envelope->dependencies\.reserve\(/);
  assert.doesNotMatch(glue, /ofsl_lifecycle_envelope->dependencies\.push_back\(/);
  assert.doesNotMatch(glue, /std::find\(ofsl_lifecycle_envelope->dependencies/);
  for (const dependencyName of dependencyNames) {
    assertNoNamedResourceDependency(glue, dependencyName, { checkCommonPublish: false });
  }
  assertCommonPublishDependencyLoop(glue);
}

function assertNoNamedResourceDependency(glue, dependencyName, { checkCommonPublish = true } = {}) {
  assert.doesNotMatch(glue, new RegExp(`${dependencyName}->envelope`));
  if (checkCommonPublish) assertCommonPublishDependencyLoop(glue);
}

function assertCommonPublishDependencyLoop(glue) {
  assert.match(glue, /for \(auto\* dependency : ofsl_lifecycle_candidate->dependencies\) \{\s+\+\+dependency->dependent_count;\s+}/);
}

function generatedFunction(name, resourceResult, options = {}) {
  return generatedContext(name, resourceResult, { v2: true, ...options }).fn;
}

function generatedContext(name, resourceResult, { returns = { type: 'Value' }, v2 = false } = {}) {
  const isV2 = v2 === true;
  const idl = fixtureIdl({ v2: isV2 });
  idl.services.OwnershipFixture.functions[name] = functionShape(resourceResult, returns, { name, v2: isV2 });
  const failures = [];
  const context = buildEmitContext({
    idl,
    requestedModuleName: 'ownershipfixture',
    sdkSurface: 'OwnershipFixture',
    sdkTargetIds: ['ts', 'cpp_sdk'],
    deliveryProfile: 'test_fixture',
    coreBinding: isV2 ? 'generated_core_anchor' : null,
    allowFixtureLifecycleGlue: isV2,
  }, failures);
  assert.deepEqual(failures, []);
  const fn = context.functions.find((item) => item.name === name);
  assert.ok(fn, `missing function ${name}`);
  return { context, fn };
}

function assertOrdered(source, fragments) {
  const normalizedSource = normalizeWhitespace(source);
  let previous = -1;
  for (const fragment of fragments) {
    const normalizedFragment = normalizeWhitespace(fragment);
    const index = normalizedSource.indexOf(normalizedFragment, previous + 1);
    assert.notEqual(index, -1, `missing generated fragment: ${fragment}`);
    assert.equal(index > previous, true, `generated order regressed: ${fragment}`);
    previous = index;
  }
}

function normalizeWhitespace(value) {
  return value.replace(/\s+/g, ' ').trim();
}

function countOccurrences(source, fragment) {
  return source.split(fragment).length - 1;
}

function splitRollbackBlocks(glue, marker) {
  const blocks = [];
  let cursor = 0;
  while (true) {
    const start = glue.indexOf(marker, cursor);
    if (start === -1) return blocks;
    const end = glue.indexOf('return OFSN_', start);
    assert.notEqual(end, -1, 'rollback 必须紧邻对应错误返回');
    blocks.push(glue.slice(start, end));
    cursor = end;
  }
}

function functionShape(resourceResult, returns, { name, v2 }) {
  return {
    ...(v2 ? { action: 'move' } : {}),
    params: [
      { name: 'left', type: { type: 'Value' } },
      { name: 'right', type: { type: 'Value' } },
    ],
    returns,
    errors: [],
    attributes: { async: false, requires: [], ...(v2 ? { thread_safe: true } : {}) },
    ...(v2 ? publicMetadataFor(name) : {}),
    ...(resourceResult ? { resource_result: resourceResult } : {}),
  };
}

function fixtureIdl({ v2 = false } = {}) {
  return {
    idlVersion: v2 ? '2.0.0' : '1.0.0', module: 'ownershipfixture', namespace: 'ofsl.ownershipfixture',
    encoding: { composite: 'utf8_json' }, errors: { values: [] },
    types: {
      Value: {
        kind: 'resource', lifecycle: { create: 'valueCreate', destroy: 'valueDestroy' },
        ...(v2 ? {
          action: 'move', exposure: 'portable_api', publicOwner: 'ownershipfixture.Value',
          resourceCapability: 'linearized', threadSafe: true,
        } : {}),
      },
    },
    services: {
      OwnershipFixture: {
        lifecycle: { create: true, destroy: true },
        functions: {
          valueCreate: {
            params: [], returns: { type: 'Value' }, errors: [],
            attributes: { async: false, requires: [], ...(v2 ? { thread_safe: true } : {}) },
            ...(v2 ? publicMetadataFor('valueCreate') : {}),
            resource_result: { relation: 'independent', dependencies: [] },
          },
          valueDestroy: {
            params: [{ name: 'value', type: { type: 'Value' } }],
            returns: { type: 'void' }, errors: [],
            attributes: { async: false, requires: [], ...(v2 ? { thread_safe: true } : {}) },
            ...(v2 ? publicMetadataFor('valueDestroy') : {}),
          },
        },
      },
    },
  };
}

function publicMetadataFor(name) {
  const publicSurface = {
    cloneDependent: ['copy', 'ofsn_value_copy'],
    cloneIndependent: ['copy', 'ofsn_value_copy'],
    cloneLegacy: ['copy', 'ofsn_value_copy'],
    tryClone: ['copy', 'ofsn_value_copy'],
    valueCreate: ['create', 'ofsn_value_create'],
    valueDestroy: ['destroy', 'ofsn_value_destroy'],
  }[name];
  if (!publicSurface) throw new Error(`missing v2 public metadata for ${name}`);
  const [publicVerb, cSymbol] = publicSurface;
  return {
    action: 'move',
    exposure: 'portable_api',
    publicOwner: 'ownershipfixture.Value',
    publicSubject: 'value',
    publicVerb,
    cSymbol,
    publicMethod: publicVerb === 'destroy' ? 'dispose' : 'copy',
    generatedCoreAnchor: `ofsl::ownershipfixture::${name}`,
  };
}
