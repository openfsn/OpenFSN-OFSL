import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { buildSemanticModel } from '../../scripts/compiler/lib/build-semantic-model.mjs';
import { canonicalizeIr } from '../../scripts/compiler/lib/canonicalize-ir.mjs';
import { emitIdl } from '../../scripts/compiler/lib/emit-idl.mjs';
import { emitIr } from '../../scripts/compiler/lib/emit-ir.mjs';
import { parseSource } from '../../scripts/compiler/lib/parse-source.mjs';
import { resolveTypes } from '../../scripts/compiler/lib/resolve-types.mjs';
import { verifyIr } from '../../scripts/compiler/lib/verify-ir.mjs';
import { isClosedPublicVerb } from '../../scripts/compiler/lib/v2-public-surface-registry.mjs';
import { buildEmitContext } from '../../scripts/generator/lib/emit-context.mjs';

test('Foundation Version 与 Capability 独立归属且保持原始 ABI 输出参数', () => {
  const result = compileLiveUnit('foundation');
  const expected = [
    ['ofsn_abi_get_version', 'foundation.Version', 'version', 'get', 'ofsn_version_get', [
      { name: 'outVersion', type: 'version', direction: 'out', ownership: 'borrow', nullable: true },
    ]],
    ['ofsn_abi_get_capability_version', 'foundation.Capability', 'capability', 'query', 'ofsn_capability_query', [
      { name: 'capability', type: 'capability' },
      { name: 'outVersion', type: 'version', direction: 'out', ownership: 'borrow', nullable: true },
      { name: 'outSupported', type: 'int32', direction: 'out', ownership: 'borrow', nullable: true },
    ]],
  ];
  for (const [name, owner, subject, verb, symbol, params] of expected) {
    for (const [stage, model] of Object.entries(result)) {
      const global = model.contract.globalSymbols.find((entry) => entry.name === name);
      assert.ok(global, `${stage}.${name} 必须保持 descriptor 身份`);
      assert.deepEqual(global.v2, {
        action: 'move', exposure: 'portable_api', publicOwner: owner,
        publicSubject: subject, publicVerb: verb, cSymbol: symbol, publicMethod: verb,
      }, `${stage}.${name} 的独立 owner 与原 C 名`);
      assert.equal(global.header, 'abi');
      assert.deepEqual(global.result, { type: 'status' });
      assert.deepEqual(global.params, params, `${stage}.${name} 必须保留 outVersion`);
    }
  }
  const status = result.semantic.contract.globalSymbols.find((entry) => entry.name === 'ofsn_status_message');
  assert.equal(status.v2.publicOwner, 'foundation.Status');
  assert.equal(status.v2.cSymbol, 'ofsn_status_message_get');
  const failures = [];
  const module = JSON.parse(readFileSync('ofsl/registry/modules.json', 'utf8')).modules.foundation;
  const context = buildEmitContext({
    idl: result.idl, requestedModuleName: 'foundation', sdkSurface: module.sdkSurface,
    sdkTargetIds: module.sdkTargets, deliveryProfile: 'test_fixture', coreBinding: module.coreBinding,
  }, failures);
  assert.deepEqual(failures, []);
  const declarations = context.foundationAbiSymbols.map((symbol) => symbol.cDeclaration);
  assert.deepEqual(declarations, [
    'ofsn_status_t ofsn_version_get(ofsn_version_t* out_version)',
    'ofsn_status_t ofsn_capability_query(ofsn_capability_t capability, ofsn_version_t* out_version, int32_t* out_supported)',
  ], '独立 owner 不改变生成 C 声明或 out_version');
  const runtimeHeader = readFileSync('cpp/runtime/ofsn_abi.h', 'utf8');
  for (const declaration of declarations) assert.equal(runtimeHeader.includes(`${declaration};`), true);
});

test('Executor run_one 经唯一编译与 Generator 链投影且保留 runOne 资源签名', () => {
  assert.equal(isClosedPublicVerb('run_one'), true, 'run_one 必须由唯一 closedVerbs 接受');
  const result = compileLiveUnit('execution');
  for (const [stage, model] of Object.entries(result)) {
    const fn = stage === 'semantic'
      ? model.functions.find((entry) => entry.name === 'executorRunOne')
      : model.services.Execution.functions.executorRunOne;
    assert.ok(fn, `${stage} 必须保留 executorRunOne 方法标识`);
    assert.deepEqual([fn.action, fn.exposure, fn.publicOwner, fn.publicSubject, fn.publicVerb, fn.cSymbol, fn.publicMethod],
      ['move', 'portable_api', 'execution.Executor', 'executor', 'run_one', 'ofsn_executor_run_one', 'runOne']);
    assert.deepEqual(fn.params, [{ name: 'executor', type: { type: 'Executor' } }]);
    assert.deepEqual(fn.returns, { type: 'bool' });
    assert.deepEqual(fn.errors ?? [], []);
    assert.deepEqual(fn.attributes, {
      async: false,
      authorizationRoute: 'legacy_literal',
      requires: stage === 'semantic' ? [] : { all: [] },
      targetSupport: {
        android: 'supported',
        ios: 'supported',
        linux: 'supported',
        macos: 'supported',
        web: 'degraded',
        webReason: '浏览器端为单线程事件循环语义，不支持原生多线程并行执行',
        windows: 'supported',
      },
      thread_safe: true,
    });
    assert.equal(fn.resource_result ?? null, null);
  }
  const registry = JSON.parse(readFileSync('ofsl/registry/modules.json', 'utf8'));
  const module = registry.modules.execution;
  const failures = [];
  const context = buildEmitContext({
    idl: result.idl, requestedModuleName: 'execution', sdkSurface: module.sdkSurface,
    sdkTargetIds: module.sdkTargets, deliveryProfile: 'test_fixture', coreBinding: module.coreBinding,
  }, failures);
  assert.deepEqual(failures, []);
  const owner = context.publicOwnerModels.find((entry) => entry.owner === 'execution.Executor');
  const fn = owner.functions.find((entry) => entry.method === 'runOne');
  assert.equal(fn.cAbi.cName, 'ofsn_executor_run_one');
  assert.equal(fn.sdkSignatureModel.strippedPhysicalSelf, true);
  assert.equal(fn.sdkSignatureModel.isStatic, false);
});

test('Executor 不接受词表以外的相似复合动词', () => {
  assert.equal(isClosedPublicVerb('run_many'), false);
  const result = compileLiveUnit('execution');
  const ir = structuredClone(result.ir);
  ir.services.Execution.functions.executorRunOne.publicVerb = 'run_many';
  ir.services.Execution.functions.executorRunOne.cSymbol = 'ofsn_executor_run_many';
  const failures = [];
  verifyIr(ir, result.semantic, failures, 'v2');
  assert.equal(failures.some((failure) => failure.startsWith('[VIR-023]') && failure.includes('run_many')), true,
    failures.join(' | ') || '[无]');
});

function compileLiveUnit(unit) {
  const path = `ofsl/dsl/modules/${unit}/${unit}.ofsl.ts`;
  const failures = [];
  const semantic = resolveTypes(buildSemanticModel(parseSource(readFileSync(path, 'utf8'), path, failures), failures), failures, 'v2');
  const ir = canonicalizeIr(emitIr(semantic, 'v2'));
  verifyIr(ir, semantic, failures, 'v2');
  const idl = emitIdl(ir, failures, 'v2');
  assert.deepEqual(failures, [], `${unit}: ${failures.join(' | ') || '[无]'}`);
  return { semantic, ir, idl };
}
