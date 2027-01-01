import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

import { OFSLError } from '@openfsn/ofsl-runtime';

import { parseSource } from '../../scripts/compiler/lib/parse-source.mjs';
import { buildSemanticModel } from '../../scripts/compiler/lib/build-semantic-model.mjs';
import { resolveTypes } from '../../scripts/compiler/lib/resolve-types.mjs';
import { emitIr } from '../../scripts/compiler/lib/emit-ir.mjs';
import { verifyIr } from '../../scripts/compiler/lib/verify-ir.mjs';
import { emitIdl } from '../../scripts/compiler/lib/emit-idl.mjs';
import { buildEmitContext } from '../../scripts/generator/lib/emit-context.mjs';
import { buildCppSdkOwnerHeaderParts, renderCppSdkHeaderPlans } from '../../scripts/generator/lib/cpp-sdk-sharding.mjs';
import { buildPublicOwnerModels } from '../../scripts/generator/lib/emit-context-v2-projection.mjs';
import { renderTemplate } from '../../scripts/generator/lib/template-renderer.mjs';
import { readJson } from '../../scripts/lib/ofsl-contract-utils.mjs';
import { resolveOfslPackagePlan } from '../../scripts/lib/ofsl-package-plan.mjs';

const PACKAGE_PLAN = (() => {
  const productConfig = readJson('openfsn.package.json');
  const config = structuredClone(productConfig);
  config.extensions['openfsn.ofsl'].options.native = { libraryGroups: [] };
  return resolveOfslPackagePlan({
    config,
    modulesRegistry: readJson('ofsl/registry/modules.json'),
    supportPackages: {
      runtime: readJson('packages/ofsl-runtime/package.json'),
      'consumer-kit': readJson('packages/ofsl-consumer-kit/package.json'),
    },
  });
})();

test('仅供 Native ABI 的资源销毁保留 C ABI 和 C++ RAII，不进入公开 SDK 方法', () => {
  const { context, cHeader, cppAll, tsSource } = buildFixture({ nativeDestroy: true });
  const owner = context.publicOwnerModels.find((entry) => entry.owner === 'deterministic_random.RandomSequence');
  assert.ok(context.functions.some((fn) => fn.name === 'engineDestroy'));
  assert.deepEqual(owner.functions.map((fn) => fn.method).sort(), ['algorithm', 'create', 'fillBytes', 'next']);
  assert.equal(owner.hasDispose, false);
  assert.equal(owner.hasResourceDestructor, true);
  assert.equal(owner.usesExternalResourceDestructor, true);
  assert.equal(owner.resourceDestroyCName, 'ofsn_random_sequence_destroy');
  assert.ok(cHeader.includes(`ofsn_random_sequence_destroy(${owner.resourceCType}* sequence)`));
  assert.match(cppAll, /~RandomSequence\(\) noexcept;/u);
  assert.doesNotMatch(cppAll, /void (?:destroy|dispose)\(/u);
  assert.match(cppAll, /inline RandomSequence::~RandomSequence\(\) noexcept \{[\s\S]*?ofsn_random_sequence_destroy\(handle_\)/u);
  const tsOwner = context.tsSdkOwnerParts.find((entry) => entry.owner === owner.owner);
  assert.deepEqual(tsOwner.functions.map((fn) => fn.method).sort(), ['algorithm', 'create', 'fillBytes', 'next']);
  assert.doesNotMatch(tsSource, /(?:async )?(?:destroy|dispose)\(/u);
});

test('portable 资源 dispose 继续公开并承担既有 C++ RAII 清理', () => {
  const { context, cppAll } = buildFixture();
  const owner = context.publicOwnerModels.find((entry) => entry.owner === 'deterministic_random.RandomSequence');
  assert.ok(owner.functions.some((fn) => fn.method === 'dispose'));
  assert.equal(owner.hasDispose, true);
  assert.equal(owner.hasResourceDestructor, true);
  assert.equal(owner.usesExternalResourceDestructor, false);
  assert.match(cppAll, /void dispose\(\) noexcept;/u);
  assert.match(cppAll, /inline RandomSequence::~RandomSequence\(\) noexcept \{ dispose\(\); \}/u);
});

test('生成 TS 资源关闭失败可重试，成功后重复关闭不再下穿 C ABI', async () => {
  const { tsSource } = buildFixture();
  const generated = ts.transpileModule(tsSource.replaceAll('import.meta.url', JSON.stringify(import.meta.url)), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exports = {};
  vm.runInNewContext(generated, {
    exports,
    require: () => ({ OFSLError }),
    TextEncoder,
  });
  let calls = 0;
  const wasm = {
    async destroyHandle(name, handle) {
      assert.equal(name, 'ofsn_random_sequence_destroy');
      assert.equal(handle, 17);
      calls += 1;
      if (calls === 1) throw new OFSLError('deterministic_random', -999, 'OFSN_ERR_INTERNAL', '测试关闭失败');
    },
  };
  const resource = exports.RandomSequence.createFromOwner(wasm, wasm, 17, wasm);
  await assert.rejects(() => resource.dispose(), { code: -999 });
  assert.equal(calls, 1);
  await resource.dispose();
  assert.equal(calls, 2, '失败后仍由原资源重试关闭');
  await resource.dispose();
  assert.equal(calls, 2, '成功后重复关闭必须在本地返回');
  await assert.rejects(() => resource.next(), { code: -4 });
  assert.equal(calls, 2, '已关闭资源不得再次调用 C ABI');
});

for (const nativeDestroy of [false, true]) {
  test(`${nativeDestroy ? '内部销毁' : 'portable dispose'}资源在 C++ owner 头中以零 STL move 转移所有权并复用原析构`, () => {
    const { context } = buildFixture({ nativeDestroy });
    for (const header of resourceHeaders(context)) {
      assert.match(header, /RandomSequence\(RandomSequence&& other\) noexcept\s*:\s*handle_\(::openfsn::detail::xchg\(other\.handle_, nullptr\)\)/u);
      assert.match(header, /operator=\(RandomSequence&& other\) noexcept \{\s*if \(this == &other\) return \*this;/u);
      assert.match(header, /RandomSequence previous\(::openfsn::detail::mv\(\*this\)\);/u);
      assert.doesNotMatch(header, /operator=\(RandomSequence&&\) noexcept = default;/u);
    }
  });
}

test('非销毁 native_runtime_abi 方法保持既有 SDK 投影', () => {
  const { context } = buildFixture({ nativeMethod: true });
  const owner = context.publicOwnerModels.find((entry) => entry.owner === 'deterministic_random.RandomSequence');
  assert.ok(owner.functions.some((fn) => fn.method === 'algorithm' && fn.exposure === 'native_runtime_abi'));
});

test('需要授权的内部资源销毁不被错误投影为免授权 RAII 清理', () => {
  const { context } = buildFixture({ nativeDestroy: true });
  context.functions.find((fn) => fn.name === 'engineDestroy').cAbi.requiresAuth = true;
  const models = buildPublicOwnerModels(context.functions, context.namedTypeModels);
  const owner = models.find((entry) => entry.owner === 'deterministic_random.RandomSequence');
  assert.equal(owner.hasResourceDestructor, false);
  assert.equal(owner.usesExternalResourceDestructor, false);
  const restrictedContext = {
    ...context,
    cppSdkDeclarationModels: context.cppSdkDeclarationModels.map((model) => model.owner === owner.owner ? {
      ...model,
      hasResourceDestructor: owner.hasResourceDestructor,
      usesExternalResourceDestructor: owner.usesExternalResourceDestructor,
    } : model),
  };
  for (const header of resourceHeaders(restrictedContext)) {
    assert.match(header, /handle_ = ::openfsn::detail::xchg\(other\.handle_, nullptr\);/u);
    assert.doesNotMatch(header, /~RandomSequence\(\)/u);
  }
});

const SYNTHETIC_SAMPLE_DSL = `/**
 * 测试用 SampleResource 合成契约。
 *@ofsl.file.module ofsl.sample
 *@ofsl.file.idlModule sample
 *@ofsl.file.generated_core_anchor_namespace ofsl::sample
 *@ofsl.file.version 2.0.0
 *@ofsl.permission_definition {"id":"sample.use","kind":"assignable_action"}
 */

/**
 *@ofsl.kind resource*@ofsl.lifecycle create=sampleCreate destroy=sampleDestroy ownerCleanup=sampleOwnerCleanup
 *@ofsl.action add*@ofsl.exposure portable_api*@ofsl.public_owner sample.SampleResource
 *@ofsl.resource_capability linearized*@ofsl.thread_safe false
 */
export interface SampleResource {}

/**
 *@ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
 */
export default abstract class Sample {
  /**
   *@ofsl.resource_result independent*@ofsl.action add*@ofsl.exposure portable_api*@ofsl.public_owner sample.SampleResource*@ofsl.public_subject sample_resource*@ofsl.public_verb create*@ofsl.c_symbol ofsn_sample_resource_create*@ofsl.public_method create*@ofsl.thread_safe false*@ofsl.requires []*@ofsl.authorization_route legacy_literal */
  abstract sampleCreate(): SampleResource;

  /**
   *@ofsl.action add*@ofsl.exposure portable_api*@ofsl.public_owner sample.SampleResource*@ofsl.public_subject sample_resource*@ofsl.public_verb read*@ofsl.c_symbol ofsn_sample_resource_read*@ofsl.public_method read*@ofsl.thread_safe false*@ofsl.requires sample.use*@ofsl.authorization_route legacy_literal */
  abstract sampleRead(resource: SampleResource): string;

  /**
   *@ofsl.action add*@ofsl.exposure native_runtime_abi*@ofsl.public_owner sample.SampleResource*@ofsl.public_subject sample_resource*@ofsl.public_verb destroy*@ofsl.c_symbol ofsn_sample_resource_destroy*@ofsl.public_method destroy*@ofsl.thread_safe false*@ofsl.requires []*@ofsl.authorization_route legacy_literal */
  abstract sampleDestroy(resource: SampleResource): void;

  /**
   *@ofsl.action add*@ofsl.exposure native_runtime_abi*@ofsl.public_owner sample.SampleResource*@ofsl.public_subject sample_owner*@ofsl.public_verb cleanup*@ofsl.c_symbol ofsn_sample_owner_cleanup*@ofsl.public_method ownerCleanup*@ofsl.thread_safe false*@ofsl.requires []*@ofsl.authorization_route legacy_literal */
  abstract sampleOwnerCleanup(): void;
}
`;

function compileSampleIdl() {
  const failures = [];
  const semantic = resolveTypes(buildSemanticModel(parseSource(SYNTHETIC_SAMPLE_DSL, 'ofsl/dsl/modules/sample/sample.ofsl.ts', failures), failures), failures);
  const ir = emitIr(semantic, 'v2');
  verifyIr(ir, semantic, failures, 'v2');
  const idl = emitIdl(ir, failures, 'v2');
  assert.deepEqual(failures, []);
  return idl;
}

test('显式 ownerCleanup 保留机器生成 C ABI，不增加公开资源方法', () => {
  const idl = compileSampleIdl();
  const failures = [];
  const context = buildEmitContext({ idl, requestedModuleName: 'sample', sdkSurface: 'Sample',
    sdkTargetIds: ['ts', 'cpp_sdk'], deliveryProfile: 'test_fixture', coreBinding: 'generated_core_anchor',
    packagePlan: PACKAGE_PLAN }, failures);
  const owner = context.publicOwnerModels.find((entry) => entry.owner === 'sample.SampleResource');
  assert.deepEqual(owner.functions.map((fn) => fn.method).sort(), ['create', 'read']);
  assert.equal(context.resourceModels.find((entry) => entry.name === 'SampleResource').ownerCleanupCName, 'ofsn_sample_owner_cleanup');
  const header = renderTemplate('generator/templates/c_api/header.ejs', context, failures);
  assert.match(header, /ofsn_status_t ofsn_sample_owner_cleanup\(void\);/u);
  assert.deepEqual(failures, []);
});

function resourceHeaders(context) {
  const failures = [];
  const part = buildCppSdkOwnerHeaderParts(context, failures)
    .find((owner) => owner.owner === 'deterministic_random.RandomSequence');
  const ownerHeader = renderTemplate('generator/templates/cpp_sdk/sdk-owner.hpp.ejs', {
    ...context,
    cppSdkOwnerHeaderPart: part,
  }, failures);
  assert.deepEqual(failures, []);
  return [ownerHeader];
}

function buildFixture({ nativeDestroy = false, nativeMethod = false } = {}) {
  const idl = JSON.parse(readFileSync(new URL('../../ofsl/idl/deterministic_random/deterministic_random.json', import.meta.url), 'utf8'));
  const registry = JSON.parse(readFileSync(new URL('../../ofsl/registry/modules.json', import.meta.url), 'utf8'));
  const module = registry.modules.deterministic_random;
  const functions = idl.services.DeterministicRandom.functions;
  if (nativeDestroy) {
    functions.engineDestroy.exposure = 'native_runtime_abi';
    functions.engineDestroy.publicMethod = 'destroy';
  }
  if (nativeMethod) functions.engineGetAlgorithm.exposure = 'native_runtime_abi';
  const failures = [];
  const context = buildEmitContext({
    idl,
    requestedModuleName: 'deterministic_random',
    sdkSurface: module.sdkSurface,
    sdkTargetIds: module.sdkTargets,
    deliveryProfile: 'module',
    coreBinding: module.coreBinding,
    packagePlan: PACKAGE_PLAN,
  }, failures);
  const cHeader = renderTemplate('generator/templates/c_api/header.ejs', context, failures);
  const cppAll = renderCppSdkHeaderPlans({
    templatePath: 'generator/templates/cpp_sdk/sdk.hpp.ejs',
    relativeOutputPath: 'dist/cpp_sdk/deterministic_random/DeterministicRandom.hpp',
    outputPath: resolve(process.cwd(), 'dist/cpp_sdk/deterministic_random/DeterministicRandom.hpp'),
  }, context, failures).map((item) => item.text).join('\n');
  const tsSource = renderTemplate('generator/templates/ts_sdk/sdk-owner.ejs', {
    ...context,
    tsSdkOwnerPart: context.tsSdkOwnerParts.find((entry) => entry.owner === 'deterministic_random.RandomSequence'),
  }, failures);
  assert.deepEqual(failures, []);
  return { context, cHeader, cppAll, tsSource };
}
