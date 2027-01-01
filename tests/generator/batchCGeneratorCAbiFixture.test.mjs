import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { relative, resolve, sep } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { runGenerator } from '../../scripts/generator/generate-from-idl.mjs';
import { buildEmitContext } from '../../scripts/generator/lib/emit-context.mjs';
import { expandTemplates } from '../../scripts/generator/lib/expand-templates.mjs';
import { validateFixtureReadback } from '../../scripts/generator/lib/fixture-readback.mjs';
import { isCAbiStageArtifact } from '../../scripts/generator/lib/generation-observation.mjs';
import { renderCppSdkHeaderPlans } from '../../scripts/generator/lib/cpp-sdk-sharding.mjs';
import { planArtifacts } from '../../scripts/generator/lib/plan-artifacts.mjs';
import { inspectTemplateRendererSyntax, renderTemplate } from '../../scripts/generator/lib/template-renderer.mjs';
import { resolveOfslLayoutPath, resolveOfslOutputLayoutBinding } from '../../scripts/lib/ofsl-output-layout.mjs';
import { extractBracedDeclaration, extractCppFunction, extractCppOwnerMethod, extractTsOwnerMethod } from './lib/publicSdkMethodSelection.mjs';
import {
  assertCppLexicalSyntax,
  assertInputBoundsBeforeCoreAnchor,
  assertNoCppCoreBinding,
  assertNoFrozenTargetArtifacts,
  assertPendingCppCoreSkeleton,
  assertPendingTsCoreSkeleton,
  countOccurrences,
  escapeRegex,
  fixtureIdl,
  fixtureIdlForModule,
  v1FixtureIdl,
} from './batchCGeneratorCAbiFixtureSupport.mjs';

const repoRoot = resolve(fileURLToPath(new URL('../../', import.meta.url)));
const outputLayout = resolveOfslOutputLayoutBinding({ sourceRoot: repoRoot });
const reportsRoot = resolve(repoRoot, 'reports/migrations/v2');
const cppTemplatePaths = [
  'generator/templates/cpp_sdk/dto.hpp.ejs',
  'generator/templates/cpp_sdk/sdk.hpp.ejs',
  'generator/templates/cpp_sdk/sdk-owner.hpp.ejs',
];

test('Batch C C++ 模板复用共享受控 EJS AST 检查器', () => {
  const failures = [];
  const counts = { templates: 0, expressions: 0, scriptlets: 0 };
  for (const templatePath of cppTemplatePaths) {
    const source = readFileSync(resolve(repoRoot, templatePath), 'utf8');
    const inspection = inspectTemplateRendererSyntax(templatePath, source);
    failures.push(...inspection.failures);
    counts.templates += inspection.counts.templates;
    counts.expressions += inspection.counts.expressions;
    counts.scriptlets += inspection.counts.scriptlets;
  }
  assert.deepEqual(failures, []);
  assert.equal(counts.templates, cppTemplatePaths.length);
  assert.equal(counts.expressions > 0 && counts.scriptlets > 0, true);
});

test('Batch C Generator 对 synthetic V1 IDL 必须 fail closed，不得成功 lowering', () => {
  const failures = [];
  const context = buildEmitContext({
    idl: v1FixtureIdl(),
    requestedModuleName: 'batch_c_v1_fixture',
    sdkSurface: 'BatchCV1Fixture',
    sdkTargetIds: ['cpp_sdk', 'ts'],
    coreBinding: 'generated_core_anchor',
    deliveryProfile: 'test_fixture',
  }, failures);
  assert.equal(context, null);
  assert.match(failures.join('\n'), /current IDL schema 2\.x; received 1\.0\.0/);
});

test('Batch C staged render 不接受 synthetic V1 IDL', () => {
  const failures = [];
  const context = buildEmitContext({
    idl: v1FixtureIdl(),
    requestedModuleName: 'batch_c_v1_fixture',
    sdkSurface: 'BatchCV1Fixture',
    sdkTargetIds: ['cpp_sdk', 'ts'],
    coreBinding: 'generated_core_anchor',
    deliveryProfile: 'test_fixture',
  }, failures);
  assert.equal(context, null);
  assert.match(failures.join('\n'), /current IDL schema 2\.x; received 1\.0\.0/);
});

test('Batch F 受控 EJS 的 v2 if/else 分支只走同一渲染器', () => {
  const failures = [];
  const context = buildEmitContext({
    idl: fixtureIdl(),
    requestedModuleName: 'batch_c_fixture',
    sdkSurface: 'BatchCFixture',
    sdkTargetIds: ['cpp_sdk', 'ts'],
    coreBinding: 'generated_core_anchor',
    deliveryProfile: 'test_fixture',
  }, failures);
  const cppHeaderPlans = renderCppSdkHeaderPlans({
    templatePath: 'generator/templates/cpp_sdk/sdk.hpp.ejs',
    relativeOutputPath: 'dist/cpp_sdk/batch_c_fixture/BatchCFixture.hpp',
    outputPath: resolve(repoRoot, 'temp/batch-c-fixture/BatchCFixture.hpp'),
  }, context, failures);
  const rendered = [
    'generator/templates/c_api/header.ejs',
    'generator/templates/cpp_core/c_api_glue.ejs',
    'generator/templates/wasm/exports.cmake.ejs',
  ].map((templatePath) => renderTemplate(templatePath, context, failures));
  const tsBarrel = renderTemplate('generator/templates/ts_sdk/sdk.ejs', context, failures);
  const tsOwners = context.tsSdkOwnerParts.map((part) => renderTemplate(
    'generator/templates/ts_sdk/sdk-owner.ejs', { ...context, tsSdkOwnerPart: part }, failures,
  ));

  assert.equal(context.isV2, true);
  assert.deepEqual(failures, []);
  assert.equal(cppHeaderPlans.length > 1, true);
  assert.equal(rendered.every((source) => source.length > 0), true);
  assert.match(rendered[0], /ofsn_session_create/);
  const aggregateHeader = cppHeaderPlans.find((plan) => plan.templatePath === 'generator/templates/cpp_sdk/sdk.hpp.ejs')?.text ?? '';
  const ownerHeaders = cppHeaderPlans.filter((plan) => plan.templatePath === 'generator/templates/cpp_sdk/sdk-owner.hpp.ejs');
  assert.match(aggregateHeader, /#include "owners\/session\/Session\.hpp"/);
  assert.equal(ownerHeaders.some((plan) => plan.text.includes('#include "ofsn_cpp_sdk_base.hpp"') || plan.text.includes('#include "ofsn_cpp_json.hpp"')), true);
  assert.equal(ownerHeaders.some((plan) => plan.text.includes('#include <span>')), false, 'v3 Header-Only C++ SDK 不得引入 <span>');
  assert.equal(ownerHeaders.some((plan) => /class Session final/.test(plan.text)), true);
  assert.match(tsBarrel, /export \{ Session/);
  assert.match(tsOwners.join('\n'), /class Session/);
});

test('Batch F Foundation C++ SDK 由同名 SecureRandom 头提供原类定义', () => {
  const modules = JSON.parse(readFileSync(resolve(repoRoot, 'ofsl/registry/modules.json'), 'utf8')).modules;
  const module = modules.foundation;
  const failures = [];
  const context = buildEmitContext({
    idl: JSON.parse(readFileSync(resolve(repoRoot, module.idl), 'utf8')),
    requestedModuleName: 'foundation',
    sdkSurface: module.sdkSurface,
    sdkTargetIds: module.sdkTargets,
    coreBinding: module.coreBinding,
    deliveryProfile: 'module',
  }, failures);
  const plans = planArtifacts(expandTemplates({
    moduleName: 'foundation',
    sdkSurface: module.sdkSurface,
    sdkTargetIds: module.sdkTargets,
    deliveryProfile: 'module',
    failures,
  }), repoRoot, failures);
  const outputs = new Map(plans
    .filter((plan) => /generator\/templates\/foundation\/(?:Foundation|SecureRandom)\.hpp\.ejs$/u.test(plan.templatePath))
    .map((plan) => [plan.relativeOutputPath, renderTemplate(plan.templatePath, context, failures)]));

  assert.deepEqual(failures, []);
  const aggregate = outputs.get('dist/cpp_sdk/foundation/Foundation.hpp') ?? '';
  const secureRandom = outputs.get('dist/cpp_sdk/foundation/SecureRandom.hpp') ?? '';
  assert.match(aggregate, /#include "SecureRandom\.hpp"/);
  assert.doesNotMatch(aggregate, /class SecureRandom final/);
  assert.match(secureRandom, /class SecureRandom final/);
  assert.match(secureRandom, /static ::openfsn::Status fill\(uint8_t\* data, size_t size\) noexcept/);
  assert.match(secureRandom, /static ::openfsn::Status fill\(::openfsn::Bytes& out\) noexcept/);
  assert.match(secureRandom, /ofsn_random_fill/);
});

test('Batch F active14 C++ SDK Header-Only 产物保持可解析的结构和公开类型限定', () => {
  const observation = JSON.parse(readFileSync(resolve(reportsRoot, 'generator-artifacts.json'), 'utf8'));
  const modules = JSON.parse(readFileSync(resolve(repoRoot, 'ofsl/registry/modules.json'), 'utf8')).modules;
  const activeModules = observation.modules.map((entry) => entry.module).sort();
  assert.equal(activeModules.length, 14);
  for (const moduleName of activeModules) {
    const module = modules[moduleName];
    const sdkSurface = module?.sdkSurface;
    assert.equal(typeof sdkSurface, 'string', `${moduleName}: active SDK surface`);
    const failures = [];
    const plans = planArtifacts(expandTemplates({
      moduleName,
      sdkSurface,
      sdkTargetIds: module.sdkTargets,
      deliveryProfile: 'module',
      failures,
    }), repoRoot, failures).filter((plan) => /^dist[\\/]cpp_sdk[\\/]/.test(plan.relativeOutputPath) && plan.relativeOutputPath.endsWith('.hpp'));
    assert.deepEqual(failures, []);
    assert.equal(plans.length > 0, true, `${moduleName}: active C++ SDK artifact plan`);
    for (const plan of plans) {
      const physicalPath = resolveOfslLayoutPath(outputLayout, plan.relativeOutputPath);
      assert.equal(existsSync(physicalPath), true, `${moduleName}: ${plan.relativeOutputPath}`);
      assertCppLexicalSyntax(readFileSync(physicalPath, 'utf8'), plan.relativeOutputPath);
    }
  }

  const numericArithmeticHeader = readFileSync(
    resolveOfslLayoutPath(outputLayout, 'dist/cpp_sdk/numeric/owners/NumericArithmetic.hpp'),
    'utf8',
  );
  assert.match(numericArithmeticHeader, /::openfsn::numeric::NumericOperation operation/);
  assert.match(numericArithmeticHeader, /::openfsn::numeric::NumericType leftType/);
  assert.match(numericArithmeticHeader, /struct BinaryResult \{/);
  assert.equal(numericArithmeticHeader.indexOf('struct BinaryResult') < numericArithmeticHeader.indexOf('class NumericArithmetic'), true);
});

test('Batch F v2 public owner projection 使用稳定 ordinal，乱序输入不得改变 owner 或成员顺序', () => {
  const canonical = buildFixtureV2Context(fixtureIdl());
  const shuffled = fixtureIdl();
  shuffled.types = Object.fromEntries(Object.entries(shuffled.types).reverse());
  shuffled.services.BatchCFixture.functions = Object.fromEntries(
    Object.entries(shuffled.services.BatchCFixture.functions).reverse(),
  );
  const reordered = buildFixtureV2Context(shuffled);
  const expectedOwners = deriveFixturePublicOwners(fixtureIdl());
  assert.deepEqual(canonical.publicOwnerModels.map((model) => model.owner), expectedOwners);
  assert.deepEqual(reordered.publicOwnerModels.map((model) => model.owner), expectedOwners);
  assert.deepEqual(
    reordered.publicOwnerModels.map((model) => ({
      owner: model.owner,
      functions: model.functions.map((fn) => fn.cSymbol),
      type: model.typeKind,
      values: model.values.map((value) => value.name),
      fields: model.fields.map((field) => field.name),
    })),
    canonical.publicOwnerModels.map((model) => ({
      owner: model.owner,
      functions: model.functions.map((fn) => fn.cSymbol),
      type: model.typeKind,
      values: model.values.map((value) => value.name),
      fields: model.fields.map((field) => field.name),
    })),
  );
  for (const owner of canonical.publicOwnerModels) {
    assert.deepEqual(owner.functions.map((fn) => fn.cSymbol), [...owner.functions.map((fn) => fn.cSymbol)].sort());
  }
});

test('Batch F v2 C ABI 在调用 Core anchor 前先校验 bytes、string 与 UTF-8 JSON 输入边界', () => {
  const failures = [];
  const context = buildEmitContext({
    idl: fixtureIdl(),
    requestedModuleName: 'batch_c_fixture',
    sdkSurface: 'BatchCFixture',
    sdkTargetIds: ['cpp_sdk', 'ts'],
    coreBinding: 'generated_core_anchor',
    deliveryProfile: 'test_fixture',
  }, failures);
  const glue = renderTemplate('generator/templates/cpp_core/c_api_glue.ejs', context, failures);
  assert.deepEqual(failures, []);
  for (const [symbol, carrier] of [
    ['ofsn_value_encode', 'payload'],
    ['ofsn_payload_free', 'payload'],
    ['ofsn_value_format', 'text'],
  ]) assertInputBoundsBeforeCoreAnchor(extractCppFunction(glue, symbol), carrier, symbol);
});

test('Batch C 共享 Generator/C ABI-first fixture 整批闭合', (t) => {
  const fixtureRoot = createFixtureRoot();
  t.after(() => removeFixtureRoot(fixtureRoot));
  const idlPath = resolve(fixtureRoot, 'batch-c-fixture.idl.json');
  writeFileSync(idlPath, `${JSON.stringify(fixtureIdl(), null, 2)}\n`, 'utf8');

  const renderOrder = [];
  const generated = runFixture(fixtureRoot, idlPath, {
    renderArtifact(templatePath, context, failures) {
      renderOrder.push(`render:${templatePath}`);
      return renderTemplate(templatePath, context, failures);
    },
    onFixtureStage({ stage }) {
      renderOrder.push(`stage:${stage}`);
    },
  });
  assert.deepEqual(generated.failures, []);
  assert.equal(generated.jobs.length, 1);
  assert.equal(generated.fixtureReadbacks.length, 1);
  assert.equal(generated.candidateManifests.length, 1);
  assert.deepEqual(generated.fixtureStages.map((stage) => stage.stage), ['c_abi', 'readback', 'projections']);

  const readbackPath = generated.fixtureEvidencePaths[0]['generator-fixture-readback.json'];
  const manifestPath = generated.fixtureEvidencePaths[0]['generator-fixture-candidate-manifest.json'];
  assert.equal(isInside(fixtureRoot, readbackPath), true);
  assert.equal(isInside(fixtureRoot, manifestPath), true);
  assert.equal(isInside(reportsRoot, readbackPath), false);
  assert.equal(isInside(reportsRoot, manifestPath), false);
  const readback = JSON.parse(readFileSync(readbackPath, 'utf8'));
  assert.equal(validateFixtureReadback(readback), true);

  const header = readFileSync(resolve(fixtureRoot, 'cpp/c_api/ofsn_batch_c_fixture.h'), 'utf8');
  const cases = [
    ['multi-owner', () => assert.deepEqual(readback.owners.map((item) => item.owner), deriveFixturePublicOwners(fixtureIdl()))],
    ['canonical JSON', () => assert.equal(readback.compositeTransport, 'utf8_json')],
    ['C ABI readback stage', () => assertCAbiReadbackScope(readback)],
    ['renderer stage ordering', () => assertCAbiRenderBeforeReadback(renderOrder)],
    ['subject-only', () => assert.match(header, /ofsn_status_t ofsn_sha256\(/)],
    ['deleted v2 surface', () => assertDeletedV2Surface(header, readback)],
    ['auth', () => assertAuthReadback(header, readback)],
    ['active C++/TS projection', () => assertActiveV2Projection(fixtureRoot, generated.artifactPlans)],
    ['resource lifecycle', () => assertResourceLifecycle(fixtureRoot, header, readback)],
    ['resource dependency', () => assert.equal(readback.functions.find((item) => item.cSymbol === 'ofsn_session_get')?.resourceResult?.relation, 'dependent')],
    ['copy/free carrier', () => assertOwnershipReadback(header, readback)],
    ['negative export', () => assertNegativeExport(fixtureRoot, idlPath)],
    ['ordering', () => assertCAbiFirstOrdering(generated.artifactPlans.map((item) => item.relativeOutputPath))],
    ['projection artifacts', () => assertProjectionArtifacts(generated.artifactPlans.map((item) => item.relativeOutputPath))],
    ['readback', () => assert.equal(readback.functions.every((item, index, rows) => index === 0 || rows[index - 1].cSymbol < item.cSymbol), true)],
    ['determinism/reuse', () => assertReusableFixture(fixtureRoot, idlPath, readback.readbackDigest)],
  ];
  for (const [name, verify] of cases) verify(name);
});

test('Batch C v2 active target 不生成退役 Node 资产且拒绝显式请求', (t) => {
  const fixtureRoot = createFixtureRoot();
  t.after(() => removeFixtureRoot(fixtureRoot));
  const idlPath = resolve(fixtureRoot, 'batch-c-fixture.idl.json');
  writeFileSync(idlPath, `${JSON.stringify(fixtureIdl(), null, 2)}\n`, 'utf8');

  const active = runFixture(resolve(fixtureRoot, 'active'), idlPath);
  assert.deepEqual(active.failures, []);
  assertNoFrozenTargetArtifacts(active.artifactPlans.map((item) => item.relativeOutputPath));

  const retired = runFixture(resolve(fixtureRoot, 'retired'), idlPath, {
    sdkTargetIds: ['node'],
  });
  assert.equal(retired.failures.length > 0, true, '退役 Node target 必须显式拒绝');
  assert.deepEqual(retired.artifactPlans, []);
  assertNoFrozenTargetArtifacts(retired.artifactPlans.map((item) => item.relativeOutputPath));
});

test('Batch C 同次 v2 multi-job C symbol collision 在任何 render/write 前 fail-fast 且 run 后释放', (t) => {
  const fixtureRoot = createFixtureRoot();
  t.after(() => removeFixtureRoot(fixtureRoot));
  const leftPath = resolve(fixtureRoot, 'left.idl.json');
  const rightPath = resolve(fixtureRoot, 'right.idl.json');
  const left = fixtureIdlForModule('batch_c_fixture_left');
  const right = fixtureIdlForModule('batch_c_fixture_right');
  writeFileSync(leftPath, `${JSON.stringify(left, null, 2)}\n`, 'utf8');
  writeFileSync(rightPath, `${JSON.stringify(right, null, 2)}\n`, 'utf8');

  const collision = runGenerator({
    outputRoot: fixtureRoot,
    candidateManifest: true,
    deliveryProfile: 'test_fixture',
    jobs: [
      fixtureJob('batch_c_fixture_left', leftPath, 'BatchCFixtureLeft'),
      fixtureJob('batch_c_fixture_right', rightPath, 'BatchCFixtureRight'),
    ],
  });
  assert.equal(collision.failures.some((item) => item.includes('duplicates')), true);
  assert.deepEqual(collision.artifactPlans, []);
  assert.equal(existsSync(resolve(fixtureRoot, 'cpp/c_api/ofsn_batch_c_fixture_left.h')), false);

  const recovery = runFixture(resolve(fixtureRoot, 'recovery'), leftPath, {
    moduleName: 'batch_c_fixture_left',
    sdkSurface: 'BatchCFixtureLeft',
  });
  assert.deepEqual(recovery.failures, []);
});

function runFixture(outputRoot, idlPath, overrides = {}) {
  const {
    moduleName = 'batch_c_fixture',
    sdkSurface = 'BatchCFixture',
    sdkTargetIds = ['cpp_sdk', 'ts'],
    ...generatorOverrides
  } = overrides;
  return runGenerator({
    outputRoot,
    candidateManifest: true,
    deliveryProfile: 'test_fixture',
    jobs: [{
      moduleName,
      idlPath,
      sdkSurface,
      sdkTargetIds,
      coreBinding: 'generated_core_anchor',
      deliveryProfile: 'test_fixture',
      allowFixtureLifecycleGlue: true,
    }],
    ...generatorOverrides,
  });
}

function fixtureJob(moduleName, idlPath, sdkSurface) {
  return {
    moduleName,
    idlPath,
    sdkSurface,
    sdkTargetIds: ['cpp_sdk', 'ts'],
    coreBinding: 'generated_core_anchor',
    deliveryProfile: 'test_fixture',
    allowFixtureLifecycleGlue: true,
  };
}

function buildFixtureV2Context(idl) {
  const failures = [];
  const context = buildEmitContext({
    idl,
    requestedModuleName: 'batch_c_fixture',
    sdkSurface: 'BatchCFixture',
    sdkTargetIds: ['cpp_sdk', 'ts'],
    coreBinding: 'generated_core_anchor',
    deliveryProfile: 'test_fixture',
  }, failures);
  assert.deepEqual(failures, []);
  return context;
}

function deriveFixturePublicOwners(idl) {
  return [...new Set([
    ...Object.values(idl.types ?? {}).map((type) => type.publicOwner),
    ...Object.values(idl.services.BatchCFixture.functions).map((fn) => fn.publicOwner),
  ].filter((owner) => typeof owner === 'string' && owner.length > 0))].sort();
}

function assertNegativeExport(fixtureRoot, idlPath) {
  const invalidRoot = resolve(fixtureRoot, 'invalid-export');
  mkdirSync(invalidRoot, { recursive: true });
  const invalid = fixtureIdl();
  invalid.services.BatchCFixture.functions.payloadCopy.cSymbol = 'ofsn_payload_copy_wrong';
  const invalidIdl = resolve(invalidRoot, 'invalid.idl.json');
  writeFileSync(invalidIdl, `${JSON.stringify(invalid, null, 2)}\n`, 'utf8');
  const result = runFixture(invalidRoot, invalidIdl);
  assert.equal(result.failures.some((item) => item.includes('payloadCopy.cSymbol must equal ofsn_payload_copy')), true);
  assert.equal(existsSync(resolve(invalidRoot, 'cpp/c_api/ofsn_batch_c_fixture.h')), false);
}

function assertCAbiFirstOrdering(paths) {
  const header = paths.findIndex((path) => /^cpp[\\/]c_api[\\/]/.test(path));
  const glue = paths.findIndex((path) => /^dist[\\/]cpp[\\/].+_c_api\.cpp$/.test(path));
  const skeleton = paths.findIndex((path) => /^dist[\\/]cpp[\\/].+_impl\.cpp$/.test(path));
  const cpp = paths.findIndex((path) => /^dist[\\/]cpp_sdk[\\/]/.test(path));
  const ts = paths.findIndex((path) => /^dist[\\/]ts[\\/]/.test(path));
  assert.equal(header >= 0 && glue >= 0 && skeleton >= 0 && cpp >= 0 && ts >= 0, true);
  assert.equal(header < glue && glue < skeleton && skeleton < cpp && cpp < ts, true);
}

function assertCAbiReadbackScope(readback) {
  const paths = readback.artifacts.map((artifact) => artifact.path);
  assert.equal(paths.some((path) => /^cpp[\\/]c_api[\\/]/.test(path)), true);
  assert.equal(paths.some((path) => /^dist[\\/]cpp[\\/].+_c_api\.cpp$/.test(path)), true);
  assert.equal(paths.some((path) => /^dist[\\/](?:cpp_sdk|ts|wasm)[\\/]/.test(path)), false);
  assert.equal(readback.artifacts.every((artifact) => !Object.hasOwn(artifact, 'text')), true);
  const scopeViolations = readback.artifacts
    .map((artifact, index) => ({ index, path: artifact.path, template: artifact.template }))
    .filter((artifact) => !isCAbiStageArtifact(artifact));
  assert.deepEqual(scopeViolations, [], `C ABI readback 下游污染：${JSON.stringify(scopeViolations)}`);
  assert.doesNotMatch(JSON.stringify(readback), /generator\/templates\/(?:cpp_sdk|ts_sdk|wasm)\//);
}

function assertCAbiRenderBeforeReadback(order) {
  const readback = order.indexOf('stage:readback');
  assert.notEqual(readback, -1);
  const cAbiRenders = order
    .map((entry, index) => ({ entry, index }))
    .filter(({ entry }) => entry.startsWith('render:generator/templates/c_api/')
      || entry.startsWith('render:generator/templates/cpp_core/c_api_glue'));
  const downstreamRenders = order
    .map((entry, index) => ({ entry, index }))
    .filter(({ entry }) => entry.startsWith('render:') && !cAbiRenders.some((item) => item.entry === entry));
  assert.equal(cAbiRenders.length >= 2, true);
  assert.equal(cAbiRenders.every(({ index }) => index < readback), true);
  assert.equal(downstreamRenders.every(({ index }) => index > readback), true);
}

function assertAuthReadback(header, readback) {
  const bridgeReadModel = fixtureOwnerModel('Bridge').functions
    .find((item) => item.cSymbol === 'ofsn_bridge_read');
  assert.ok(bridgeReadModel, 'bridge read fixture 必须包含唯一 canonical C symbol');
  assert.match(header, /ofsn_bridge_read\(const ofsn_context_t\* context/);
  assert.equal([...header.matchAll(/\bofsn_bridge_read\s*\(/gu)].length, 1,
    '权限要求只能投影一个 bridge read C symbol');
  assert.equal(bridgeReadModel.cAbi.cName, 'ofsn_bridge_read');
  assert.equal(bridgeReadModel.cAbi.prototypeParams[0], 'const ofsn_context_t* context');
  const bridgeRead = readback.functions.find((item) => item.cSymbol === 'ofsn_bridge_read');
  assert.equal(bridgeRead?.cSymbol, 'ofsn_bridge_read');
  assert.equal(bridgeRead?.requiresContext, true);
  assert.deepEqual(bridgeRead?.requires, ['fixture.read']);
}

function assertDeletedV2Surface(header, readback) {
  for (const name of ['encrypt', 'decrypt', 'randomBytes']) {
    assert.equal(readback.functions.some((item) => item.name === name), false, `${name} 不得进入 C ABI readback`);
    assert.doesNotMatch(header, new RegExp(`\\b${name}\\b`), `${name} 不得进入公开 C header`);
  }
}

function readFixtureCppSdkAll(fixtureRoot) {
  const rootDir = resolve(fixtureRoot, 'dist/cpp_sdk/batch_c_fixture');
  const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = resolve(dir, entry.name);
    if (entry.isDirectory()) return walk(full);
    return entry.isFile() && /\.(?:hpp|inl)$/u.test(entry.name) ? [readFileSync(full, 'utf8')] : [];
  });
  return walk(rootDir).join('\n');
}

function assertResourceLifecycle(fixtureRoot, header, readback) {
  assert.match(header, /ofsn_session_create\([\s\S]*out_handle/);
  assert.match(header, /ofsn_session_destroy\(/);
  const cpp = readFixtureCppSdkAll(fixtureRoot);
  assertOperationalSessionProjection(cpp, readFixtureTsOwner(fixtureRoot, 'Session'));
  const glue = readFileSync(resolve(fixtureRoot, 'dist/cpp/batch_c_fixture/batch_c_fixture_c_api.cpp'), 'utf8');
  const sessionGetGlue = extractCppFunction(glue, 'ofsn_session_get');
  const rollbackMarker = 'const ofsn_status_t ofsl_lifecycle_rollback_status';
  assert.equal(countOccurrences(sessionGetGlue, rollbackMarker), 0,
    'dependent resource method不得伪造生命周期rollback实现');
  assert.match(sessionGetGlue, /ofsl::batch_c_fixture::sessionGet\(/,
    'dependent resource method must call only its declared Core anchor');
  assert.equal(readback.functions.find((item) => item.cSymbol === 'ofsn_session_create')?.resourceLifecycle, 'create');
  assert.equal(readback.functions.find((item) => item.cSymbol === 'ofsn_session_destroy')?.resourceLifecycle, 'destroy');
}

function assertOwnershipReadback(header, readback) {
  assert.match(header, /ofsn_payload_copy\(/);
  assert.match(header, /ofsn_payload_free\(/);
  assert.match(header, /uint8_t\* out_buf, uint64_t out_cap, uint64_t\* out_len/);
  const copy = readback.functions.find((item) => item.cSymbol === 'ofsn_payload_copy');
  const free = readback.functions.find((item) => item.cSymbol === 'ofsn_payload_free');
  assert.equal(copy?.params[0]?.ownership, 'borrow');
  assert.equal(copy?.result?.ownership, 'caller');
  assert.equal(free?.params[0]?.ownership, 'caller');
}

function assertProjectionArtifacts(paths) {
  for (const pattern of [
    /^dist[\\/]cpp[\\/].+_impl\.cpp$/,
    /^dist[\\/]cpp_sdk[\\/].+\.hpp$/,
    /^dist[\\/]cpp_sdk[\\/]batch_c_fixture[\\/]owners[\\/](?:[A-Za-z0-9_]+[\\/])*[A-Z][A-Za-z0-9_]*\.hpp$/,
    /^dist[\\/]ts[\\/].+\.ts$/,
    /^dist[\\/]ts[\\/]batch_c_fixture[\\/]owners[\\/](?:[A-Za-z0-9_]+[\\/])*[A-Z][A-Za-z0-9_]*\.ts$/,
    /^dist[\\/]ts[\\/]batch_c_fixture[\\/]package\.json$/,
    /^dist[\\/]wasm[\\/]batch_c_fixture[\\/]exports\.cmake$/,
  ]) {
    assert.equal(paths.some((path) => pattern.test(path)), true, String(pattern));
  }
}

function assertActiveV2Projection(fixtureRoot, plans) {
  const paths = plans.map((item) => item.relativeOutputPath);
  assertNoFrozenTargetArtifacts(paths);
  assert.equal(existsSync(resolve(fixtureRoot, 'dist/cpp_sdk/batch_c_fixture/BatchCFixture.cpp')), false,
    'v3 Header-Only 模式不得生成 BatchCFixture.cpp');
  const cpp = readFixtureCppSdkAll(fixtureRoot);
  const tsSources = fixturePublicOwnerModels().map((owner) => readFixtureTsOwner(fixtureRoot, owner.className));
  assertOperationalSdkProjection(cpp, readFixtureTsOwner(fixtureRoot, 'Bridge'), 'Bridge', 'ofsn_bridge_read');
  assertOperationalSdkProjection(cpp, readFixtureTsOwner(fixtureRoot, 'Payload'), 'Payload', 'ofsn_payload_copy');
  assertAllV2SdkBindings(cpp, tsSources.join('\n'));
}

function assertOperationalSdkProjection(cpp, ts, owner, cSymbol) {
  const model = fixtureOwnerModel(owner);
  const cppMethod = extractCppOwnerMethod(cpp, model, cSymbol);
  const tsMethod = extractTsOwnerMethod(ts, model, cSymbol);
  const fn = model.functions.find((candidate) => candidate.cSymbol === cSymbol);
  const callName = fn.cAbi.cName;
  assert.equal(fn.cAbi.requiresAuth, fn.cAbi.requires.length > 0,
    `${cSymbol}: 内部 ABI 模型的 context 要求必须来自 DSL requires`);
  assert.match(cppMethod, new RegExp(`\\b${escapeRegex(callName)}\\s*\\(`),
    `${cSymbol}: C++ SDK必须机械调用C ABI`);
  assert.match(tsMethod, new RegExp(`callNoHandle\\('${escapeRegex(callName)}'`),
    `${cSymbol}: TypeScript SDK必须机械调用WASM C ABI`);
}

function fixturePublicOwnerModels() {
  return buildFixtureV2Context(fixtureIdl()).tsSdkOwnerParts;
}

function readFixtureTsOwner(fixtureRoot, ownerName) {
  const part = fixturePublicOwnerModels().find((candidate) => candidate.className === ownerName);
  assert.ok(part, `missing ${ownerName} TypeScript owner plan`);
  return readFileSync(resolve(fixtureRoot, 'dist/ts/batch_c_fixture', part.relativePath), 'utf8');
}

function assertOperationalSessionProjection(cpp, ts) {
  const destructor = extractBracedDeclaration(cpp, 'Session::~Session()', 'Session C++ destructor');
  assert.match(destructor, /dispose\(\)/, 'Session C++ destructor必须委托唯一dispose');
  assert.match(cpp, /\bofsn_session_create\s*\(/);
  assert.match(cpp, /\bofsn_session_get\s*\(/);
  assert.match(ts, /callNoHandle\('ofsn_session_create'/);
  assert.match(ts, /callNoHandle\('ofsn_session_get'/);
  assert.match(ts, /destroyHandle\('ofsn_session_destroy'/);
}

function assertAllV2SdkBindings(cpp, ts) {
  for (const cSymbol of fixturePublicCSymbols()) {
    const escaped = escapeRegex(cSymbol);
    assert.match(cpp, new RegExp(`\\b${escaped}\\s*\\(`));
    assert.match(ts, new RegExp(`(?:callNoHandle|destroyHandle)\\('${escaped}'`));
  }
}

function fixturePublicCSymbols() {
  return Object.values(fixtureIdl().services.BatchCFixture.functions)
    .map((fn) => fn.cSymbol)
    .filter((cSymbol) => typeof cSymbol === 'string')
    .sort();
}

function assertNoDirectV2SdkBindings(cpp, ts, cSymbols) {
  for (const cSymbol of cSymbols) {
    const escaped = escapeRegex(cSymbol);
    assert.doesNotMatch(cpp, new RegExp(`\\b${escaped}\\s*\\(`), `${cSymbol}: C++ SDK 不得直连 C ABI/Core`);
    assert.doesNotMatch(ts, new RegExp(`this\\.wasm\\.[^(]+\\(['"]${escaped}['"]`), `${cSymbol}: TypeScript SDK 不得直连 C ABI/Core`);
  }
}

function assertReusableFixture(fixtureRoot, idlPath, digest) {
  const result = runFixture(fixtureRoot, idlPath, {
    checkOnly: true,
    reuseGenerated: true,
  });
  assert.deepEqual(result.failures, []);
  assert.equal(result.fixtureReadbacks[0].readbackDigest, digest);
}

function createFixtureRoot() {
  const tempRoot = resolve(repoRoot, 'temp');
  mkdirSync(tempRoot, { recursive: true });
  const root = mkdtempSync(resolve(tempRoot, 'batch-c-generator-'));
  if (!isInside(tempRoot, root)) throw new Error('fixture root 必须位于仓库 temp/**');
  return root;
}

function removeFixtureRoot(root) {
  if (!isInside(resolve(repoRoot, 'temp'), root)) throw new Error('拒绝清理 temp 目录外路径');
  rmSync(root, { recursive: true, force: true });
}

function isInside(root, path) {
  const relation = relative(resolve(root), resolve(path));
  return relation !== '' && relation !== '..' && !relation.startsWith(`..${sep}`);
}

function fixtureOwnerModel(ownerName) {
  const owner = fixturePublicOwnerModels()
    .find((candidate) => candidate.className === ownerName);
  assert.ok(owner, `missing fixture owner ${ownerName}`);
  return owner;
}
