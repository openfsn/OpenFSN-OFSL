import { legacyV2Profile } from './permissionTestSupport.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';

import { buildSemanticModel } from '../../scripts/compiler/lib/build-semantic-model.mjs';
import { emitIdl } from '../../scripts/compiler/lib/emit-idl.mjs';
import { emitIr } from '../../scripts/compiler/lib/emit-ir.mjs';
import { parseSource } from '../../scripts/compiler/lib/parse-source.mjs';
import { resolveTypes } from '../../scripts/compiler/lib/resolve-types.mjs';

const sourcePath = 'ofsl/dsl/modules/async_fixture/async_fixture.ofsl.ts';

function asyncFixtureSource(tag = '@ofsl.async true') {
  return `/**
 * @ofsl.file.idlModule async_fixture
 * @ofsl.file.module ofsl.async_fixture
 * @ofsl.file.version 2.0.0
 */
export default abstract class AsyncFixture {
  /**
   * ${tag}
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner async_fixture.AsyncFixture
   * @ofsl.public_subject async_fixture
   * @ofsl.public_verb resolve
   * @ofsl.c_symbol ofsn_async_fixture_resolve
   * @ofsl.public_method resolve
   * @ofsl.thread_safe true
   */
  abstract resolve(value: string): string;
}
`;
}

test('async annotation must survive semantic, IR, and IDL projection', () => {
  const failures = [];
  const semantic = buildSemanticModel(
    parseSource(asyncFixtureSource(), sourcePath, failures),
    failures,
  );
  const resolved = resolveTypes(semantic, failures, legacyV2Profile);
  const ir = emitIr(resolved, legacyV2Profile);
  const idl = emitIdl(ir, failures, legacyV2Profile);

  assert.deepEqual(failures, []);
  assert.equal(semantic.functions[0].attributes.async, true);
  assert.equal(ir.services.AsyncFixture.functions.resolve.attributes.async, true);
  assert.equal(idl.services.AsyncFixture.functions.resolve.attributes.async, true);
});

test('async function must expose a generic unit-local operation symbol model', () => {
  return import('../../scripts/generator/lib/operation-model.mjs').then(({ buildOperationModel }) => buildOperationModel({
    moduleName: 'async_fixture',
    functionName: 'resolve',
    cSymbol: 'ofsn_async_fixture_resolve',
    resultKind: 'json',
  })).then((operation) => {

    assert.deepEqual(operation, {
    handleType: 'ofsn_async_fixture_resolve_operation_t',
    stateType: 'ofsn_async_fixture_operation_state_t',
    symbols: {
      start: 'ofsn_async_fixture_resolve',
      poll: 'ofsn_async_fixture_resolve_operation_poll',
      take: 'ofsn_async_fixture_resolve_operation_take_json',
      cancel: 'ofsn_async_fixture_resolve_operation_cancel',
      destroy: 'ofsn_async_fixture_resolve_operation_destroy',
    },
    pollSymbol: 'ofsn_async_fixture_resolve_operation_poll',
    takeSymbol: 'ofsn_async_fixture_resolve_operation_take_json',
    payloadTakeSymbol: null,
    cancelSymbol: 'ofsn_async_fixture_resolve_operation_cancel',
    destroySymbol: 'ofsn_async_fixture_resolve_operation_destroy',
    });
  });
});

test('synchronous functions must not acquire an operation family', async () => {
  const { buildOperationModel } = await import('../../scripts/generator/lib/operation-model.mjs');
  assert.equal(buildOperationModel({
    moduleName: 'async_fixture',
    functionName: 'resolve',
    cSymbol: 'ofsn_async_fixture_resolve',
    resultKind: 'json',
    async: false,
  }), null);
});
// 验证 async operation 的生成投影保持唯一生命周期与结果通道。
