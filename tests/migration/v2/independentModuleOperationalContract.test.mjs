// Plan0037 受保护修复只扩展唯一 case graph 与 generatedCoreAnchor 绑定，不建立模块专用真源。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';

import { renderCppSdkHeaderPlans } from '../../../scripts/generator/lib/cpp-sdk-sharding.mjs';
import { buildEmitContext } from '../../../scripts/generator/lib/emit-context.mjs';
import { loadOfslPackagePlan } from '../../../scripts/lib/ofsl-package-plan-loader.mjs';
import { readJson } from '../../../scripts/lib/ofsl-contract-utils.mjs';
import { renderTemplate } from '../../../scripts/generator/lib/template-renderer.mjs';
import { CASE_ALLOCATION_GRAPH } from './caseAllocationModel.mjs';
import { compareCodeUnits, repoRoot, validateTargetIndexDocument } from './inventoryModel.mjs';

const MODULE_CASES = Object.freeze({
  crypto: Object.freeze({ caseId: 'v2-modules-crypto-semantic', expectedRows: 68 }),
  filesystem: Object.freeze({ caseId: 'v2-modules-filesystem-semantic', expectedRows: 22 }),
  logger: Object.freeze({ caseId: 'v2-modules-logger-semantic', expectedRows: 1 }),
});
const AGGREGATE_CASE_ID = 'v2-modules-aggregate-semantic';
const EXPECTED_ACTIVE_METHODS = Object.freeze({
  crypto_primitives: 44,
  crypto_symmetric: 27,
  crypto_asymmetric: 26,
  crypto_stream: 13,
  filesystem_io: 30,
  filesystem_meta: 11,
  filesystem_watch: 5,
  filesystem_lock: 6,
  logger: 10,
});

test('Plan0037：唯一 case graph 为三模块 lane 与 aggregate 分配互斥 semantic cases', () => {
  for (const [profile, expected] of Object.entries(MODULE_CASES)) {
    assert.deepEqual(CASE_ALLOCATION_GRAPH[expected.caseId], {
      developmentOwnerStage: `modules-${profile}`,
      receiptScope: 'modules',
      finalPolicy: 'rerun',
    });
  }
  assert.deepEqual(CASE_ALLOCATION_GRAPH[AGGREGATE_CASE_ID], {
    developmentOwnerStage: 'modules-aggregate',
    receiptScope: 'modules',
    finalPolicy: 'rerun',
  });

  const rows = readTargetRows();
  const semanticCaseIds = new Set([
    ...Object.values(MODULE_CASES).map((entry) => entry.caseId),
    AGGREGATE_CASE_ID,
  ]);
  const counts = Object.fromEntries([...semanticCaseIds].map((caseId) => [caseId, 0]));
  for (const row of rows.filter((candidate) => Object.hasOwn(MODULE_CASES, candidate.profile))) {
    const assigned = (row.caseIds ?? []).filter((caseId) => semanticCaseIds.has(caseId));
    const expectedCaseId = expectedSemanticCase(row);
    assert.deepEqual(assigned, expectedCaseId === null ? [] : [expectedCaseId],
      `${row.rowId}: modules semantic case 必须机械、互斥且唯一`);
    if (expectedCaseId !== null) {
      assert.equal(row.developmentOwnerStage, CASE_ALLOCATION_GRAPH[expectedCaseId].developmentOwnerStage,
        `${row.rowId}: developmentOwnerStage 必须与唯一 case graph 同源`);
      counts[expectedCaseId] += 1;
    }
  }
  assert.deepEqual(counts, {
    [AGGREGATE_CASE_ID]: 3,
    [MODULE_CASES.crypto.caseId]: MODULE_CASES.crypto.expectedRows,
    [MODULE_CASES.filesystem.caseId]: MODULE_CASES.filesystem.expectedRows,
    [MODULE_CASES.logger.caseId]: MODULE_CASES.logger.expectedRows,
  });
});

test('Plan0037：九个独立 split active 单元由 IDL 显式绑定唯一 Core anchor', () => {
  const registry = readJson('ofsl/registry/modules.json');
  for (const [moduleName, expectedCount] of Object.entries(EXPECTED_ACTIVE_METHODS)) {
    assert.equal(registry.modules[moduleName].coreBinding, 'generated_core_anchor',
      `${moduleName}: profile必须显式选择generated_core_anchor`);
    const functions = readFunctions(readJson(`ofsl/idl/${moduleName}/${moduleName}.json`));
    assert.equal(functions.length, expectedCount, `${moduleName}: active method计数漂移`);
    if (moduleName === 'crypto_stream') {
      assert.equal(functions.filter((fn) => fn.exposure === 'portable_api').length, 12, 'portable SDK 方法数与 ABI 方法数分开');
      assert.deepEqual(functions.filter((fn) => fn.exposure === 'native_runtime_abi').map((fn) => fn.name).sort(),
        ['ownerCleanup']);
    }
    for (const fn of functions) {
      assert.equal(fn.generatedCoreAnchor, `ofsl::${moduleName}::${fn.name}`,
        `${moduleName}.${fn.name}: 缺少唯一Core-facing anchor`);
    }
  }
});

test('Plan0037：三模块受管 glue 不得保留 NOT_SUPPORTED skeleton', () => {
  const registry = readJson('ofsl/registry/modules.json');
  for (const moduleName of Object.keys(EXPECTED_ACTIVE_METHODS)) {
    const failures = [];
    const context = buildEmitContext({
      idl: readJson(`ofsl/idl/${moduleName}/${moduleName}.json`),
      requestedModuleName: moduleName,
      sdkSurface: registry.modules[moduleName].sdkSurface,
      sdkTargetIds: [],
      deliveryProfile: 'test_fixture',
      coreBinding: registry.modules[moduleName].coreBinding,
    }, failures);
    assert.deepEqual(failures, [], `${moduleName}: emit context必须闭合`);
    const glue = renderTemplate('generator/templates/cpp_core/c_api_glue.ejs', context, failures);
    assert.deepEqual(failures, [], `${moduleName}: glue必须可渲染`);
    assert.doesNotMatch(glue, /_with_auth\b/u, `${moduleName}: glue不得为同一操作发射并列授权符号`);
    for (const fn of context.functions) {
      assert.equal(typeof fn.generatedCoreAnchor, 'string', `${moduleName}.${fn.name}: glue缺少IDL anchor`);
      const declarations = [...glue.matchAll(new RegExp(`^ofsn_status_t\\s+${escapeRegExp(fn.cAbi.cName)}\\s*\\(`, 'gm'))];
      const expectedDefinitions = fn.isAsyncOperation ? 3 : 1;
      assert.equal(declarations.length, expectedDefinitions, `${moduleName}.${fn.name}: canonical cSymbol 定义数量漂移`);
      const anchoredBody = glue.slice(declarations[0].index);
      const nextDefinition = anchoredBody.slice(1).search(/\nofsn_status_t\s+/u);
      const bodySlice = nextDefinition === -1 ? anchoredBody : anchoredBody.slice(0, nextDefinition + 1);
      if (fn.isAsyncOperation) {
        assert.match(glue, new RegExp(`${escapeRegExp(fn.generatedCoreAnchor)}\\(`), `${moduleName}.${fn.name}: glue必须调用IDL anchor`);
      } else {
        assert.match(bodySlice, new RegExp(`${escapeRegExp(fn.generatedCoreAnchor)}\\(`), `${moduleName}.${fn.name}: glue必须调用IDL anchor`);
      }
      assert.doesNotMatch(bodySlice, /ctx->core/u, `${moduleName}.${fn.name}: 不得保留pending skeleton`);
      if (fn.cAbi.requiresAuth && !fn.isAsyncOperation) {
        const publicBody = functionBody(glue, fn.cAbi.cName);
        assert.match(publicBody, new RegExp(`^ofsn_status_t ${escapeRegExp(fn.cAbi.cName)}\\(\\s*const ofsn_context_t\\* context\\s*,`, 'm'),
          `${moduleName}.${fn.name}: 受保护 canonical cSymbol 必须把 context 放在参数 0`);
        const permissionCheckIndex = publicBody.lastIndexOf('ofsn_context_has_permission');
        const coreAnchorIndex = publicBody.indexOf(`${fn.generatedCoreAnchor}(`);
        assert.ok(permissionCheckIndex >= 0 && permissionCheckIndex < coreAnchorIndex,
          `${moduleName}.${fn.name}: 所有权限 scope 检查必须先于 Core anchor`);
        assert.doesNotMatch(publicBody, /\bctx\b/u, `${moduleName}.${fn.name}: generated_core_anchor无模块ctx`);
      }
    }
  }
});

test('Plan0037：三模块 active SDK 必须把受管 context 传入同一 canonical C ABI', () => {
  const registry = readJson('ofsl/registry/modules.json');
  const packagePlan = loadOfslPackagePlan();
  for (const moduleName of Object.keys(EXPECTED_ACTIVE_METHODS)) {
    const failures = [];
    const context = buildEmitContext({
      idl: readJson(`ofsl/idl/${moduleName}/${moduleName}.json`),
      requestedModuleName: moduleName,
      sdkSurface: registry.modules[moduleName].sdkSurface,
      sdkTargetIds: ['cpp_sdk', 'ts'],
      deliveryProfile: 'test_fixture',
      coreBinding: registry.modules[moduleName].coreBinding,
      packagePlan,
    }, failures);
    assert.deepEqual(failures, [], `${moduleName}: SDK emit context必须闭合`);
    const cppPlans = renderCppSdkHeaderPlans({
      templatePath: 'generator/templates/cpp_sdk/sdk.hpp.ejs',
      relativeOutputPath: `dist/cpp_sdk/${moduleName}/${registry.modules[moduleName].sdkSurface}.hpp`,
      outputPath: resolve(repoRoot, `dist/cpp_sdk/${moduleName}/${registry.modules[moduleName].sdkSurface}.hpp`),
    }, context, failures);
    assert.deepEqual(failures, [], `${moduleName}: C++ SDK必须可渲染`);
    const cppAll = cppPlans.map((item) => item.text).join('\n');
    assert.match(cppAll, new RegExp(`namespace openfsn::${escapeRegExp(moduleName)} \\{[\\s\\S]*using ::openfsn::OfslContext;`),
      `${moduleName}: C++ SDK必须复用零异常共享 ::openfsn::OfslContext`);
    for (const owner of context.cppSdkDeclarationModels) {
      for (const fn of owner.functions.filter((candidate) => candidate.requiresAuth)) {
        assert.match(fn.sdkSignatureModel.cppParamList,
          /^const ::openfsn::OfslContext& context(?:,|$)/,
          `${moduleName}.${fn.name}: C++ SDK必须显式接收受管 context`);
        assert.match(fn.sdkSignatureModel.tsParamList, /^context: OfslContext(?:,|$)/,
          `${moduleName}.${fn.name}: TypeScript SDK必须显式接收受管 context`);
        assert.match(cppAll,
          new RegExp(`${escapeRegExp(fn.cAbi.cName)}\\(context\\.nativeHandle\\(\\)(?:,|\\))`),
          `${moduleName}.${fn.name}: C++ SDK必须向 canonical cSymbol 传递 context`);
      }
    }
    for (const part of context.tsSdkOwnerParts) {
      const source = renderTemplate('generator/templates/ts_sdk/sdk-owner.ejs', {
        ...context,
        tsSdkOwnerPart: part,
      }, failures);
      for (const fn of part.functions.filter((candidate) => candidate.requiresAuth)) {
        assert.match(source, new RegExp(`callNoHandle\\('${escapeRegExp(fn.cAbi.cName)}', \\[context(?:,|\\])`),
          `${moduleName}.${fn.name}: TS SDK必须以 context 参数 0 调用 canonical cSymbol`);
      }
      assert.doesNotMatch(source, /callNoHandleWithAuth|WithAuth/u, `${moduleName}: TS SDK不得依赖 WithAuth helper`);
    }
    assert.deepEqual(failures, [], `${moduleName}: TS SDK必须可渲染`);
  }
});

function expectedSemanticCase(row) {
  if (row.kind === 'container') return AGGREGATE_CASE_ID;
  if (row.profile === 'logger' && row.action === 'add') return null;
  return MODULE_CASES[row.profile].caseId;
}

function readTargetRows() {
  const index = readJson('tests/migration/v2/target-decisions.json');
  const records = index.parts.map((part) => ({
    path: part.path,
    text: readFileSync(resolve(repoRoot, 'tests/migration/v2', part.path), 'utf8'),
  }));
  return validateTargetIndexDocument(index, records);
}

function readFunctions(idl) {
  return Object.values(idl.services ?? {}).flatMap((service) => Object.entries(service.functions ?? {})
    .filter(([, fn]) => fn.action !== 'delete')
    .map(([name, fn]) => ({ name, ...fn })));
}

function functionBody(source, cName) {
  const start = source.indexOf(`ofsn_status_t ${cName}(`);
  assert.notEqual(start, -1, `缺少${cName}`);
  const next = source.indexOf('\nofsn_status_t ', start + 1);
  return source.slice(start, next === -1 ? source.length : next);
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
