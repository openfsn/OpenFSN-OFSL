import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { canonicalizeIr } from '../../scripts/compiler/lib/canonicalize-ir.mjs';
import { preparePackageApiEmitContexts } from '../../scripts/generator/generate-from-idl.mjs';
import { listActiveModuleNames } from '../../scripts/generator/load-sdk-targets.mjs';
import { buildPermissionCatalog, planPermissionCatalogs } from '../../scripts/generator/lib/permission-catalog.mjs';
import { attachCAbiModel } from '../../scripts/generator/lib/emit-context.mjs';

const contexts = preparePackageApiEmitContexts(listActiveModuleNames());
const context = (name) => contexts.find((item) => item.moduleName === name);

test('目录只投影 active80，默认 unit/profile 去重后精确 89 份', () => {
  const failures = [];
  const plans = planPermissionCatalogs(contexts.map((emitContext) => ({ emitContext, deliveryProfile: 'module' })),
    { outputRoot: resolve('temp/p49-development-20261023/compiler/catalog-plan'), generatedRoot: resolve('temp/p49-development-20261023/compiler/catalog-plan/generated') }, failures);
  assert.deepEqual(failures, []);
  assert.equal(plans.length, 89);
  assert.equal(new Set(plans.map((plan) => plan.outputPath)).size, 89);
  assert.ok(plans.every((plan) => plan.outputPath.includes('generated')));
  const ofstd = JSON.parse(plans.find((plan) => plan.relativeOutputPath.endsWith('/ofstd.json')).text);
  assert.equal(ofstd.contractUnits.length, 14);
  assert.deepEqual(ofstd.definitions, []);
  assert.ok(ofstd.operations.length > 0);
  assert.ok(ofstd.operations.every((operation) => operation.contextParameterIndex === null));
});

test('目录 identity 仅为前五字段 canonical compact UTF8 加 LF 的 SHA256', () => {
  const catalog = buildPermissionCatalog([context('filesystem_io')]);
  const { compatibilityId, ...body } = catalog;
  assert.equal(compatibilityId, createHash('sha256').update(`${JSON.stringify(canonicalizeIr(body))}\n`).digest('hex'));
  assert.deepEqual(catalog, buildPermissionCatalog([context('filesystem_io')]));
  assert.ok(catalog.definitions.some((definition) => definition.kind === 'verification_condition'
    && definition.proofKind === 'runtime.filesystem.grant_current.v1'));
  assert.equal(catalog.operations.filter((operation) => operation.authorizationRoute === 'managed_r1').length, 18);
  assert.ok(catalog.operations.some((operation) => operation.authorizationRoute === 'legacy_literal'));
});

test('新增 API 改变目录兼容身份且旧目录对象不自动增权', () => {
  const original = buildPermissionCatalog([context('logger')]);
  const changed = { ...context('logger'), idl: structuredClone(context('logger').idl), functions: [...context('logger').functions] };
  const [service] = Object.keys(changed.idl.services);
  const [name, method] = Object.entries(changed.idl.services[service].functions).find(([, fn]) => fn.action !== 'delete');
  changed.idl.services[service].functions.extra = { ...method, cSymbol: 'ofsn_logger_extra' };
  changed.functions.push({ name: 'extra', cAbi: { ...changed.functions.find((fn) => fn.name === name).cAbi, cName: 'ofsn_logger_extra' } });
  const successor = buildPermissionCatalog([changed]);
  assert.notEqual(original.compatibilityId, successor.compatibilityId);
  assert.equal(successor.operations.length, original.operations.length + 1);
  assert.ok(!original.operations.some((operation) => operation.method === 'extra'));
});

test('旧格式、重复 unit、跨格式 composition 均不生成新目录', () => {
  const old = { ...context('logger'), idl: { ...context('logger').idl, idlVersion: '2.0.0' } };
  assert.throws(() => buildPermissionCatalog([old]), /2.1.0/);
  assert.throws(() => buildPermissionCatalog([context('logger'), context('logger')]), /重复 unit/);
  const failures = [];
  assert.deepEqual(planPermissionCatalogs([{ emitContext: old }, { emitContext: context('crypto_primitives') }], { outputRoot: resolve('temp') }, failures), []);
  assert.ok(failures.some((failure) => /禁止混合/.test(failure)));
});

test('无 Context 的显式 route 元数据不插入参数或授权调用', () => {
  const owner = context('math');
  const fn = { ...owner.functions[0], attributes: { ...owner.functions[0].attributes, authorizationRoute: 'managed_r1' } };
  const failures = [];
  attachCAbiModel(fn, owner, failures);
  assert.deepEqual(failures, []);
  assert.equal(fn.cAbi.contextParameterIndex, null);
  assert.equal(fn.cAbi.requiresAuth, false);
  assert.doesNotMatch(fn.cAbi.glueBody, /ofsn_context_has_permission|ofsn_context_require_route/);
});

test('敏感 managed route 投影明确检查且不降级到 legacy 包装', () => {
  const owner = context('logger');
  const sessionEmit = owner.functions.find((candidate) => candidate.name === 'sessionEmit');
  assert.ok(sessionEmit, 'logger.sessionEmit 必须存在');
  const fn = { ...sessionEmit, attributes: { ...sessionEmit.attributes, authorizationRoute: 'managed_r1' } };
  const failures = [];
  attachCAbiModel(fn, owner, failures);
  assert.deepEqual(failures, []);
  assert.match(fn.cAbi.glueBody, /OFSN_AUTHORIZATION_ROUTE_MANAGED_R1/);
  assert.doesNotMatch(fn.cAbi.glueBody, /OFSN_AUTHORIZATION_ROUTE_LEGACY_LITERAL/);
});
