import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseSource } from '../../scripts/compiler/lib/parse-source.mjs';
import { buildSemanticModel } from '../../scripts/compiler/lib/build-semantic-model.mjs';
import { resolveTypes } from '../../scripts/compiler/lib/resolve-types.mjs';
import { emitIr } from '../../scripts/compiler/lib/emit-ir.mjs';
import { verifyIr } from '../../scripts/compiler/lib/verify-ir.mjs';
import { emitIdl } from '../../scripts/compiler/lib/emit-idl.mjs';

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

function compileSample() {
  const sourcePath = 'ofsl/dsl/modules/sample/sample.ofsl.ts';
  const failures = [];
  const semantic = resolveTypes(buildSemanticModel(parseSource(SYNTHETIC_SAMPLE_DSL, sourcePath, failures), failures), failures);
  const ir = emitIr(semantic, 'v2');
  verifyIr(ir, semantic, failures, 'v2');
  const idl = emitIdl(ir, failures, 'v2');
  return { ir, idl, failures };
}

test('纯计算 owner cleanup 由 DSL 经单次 Verify 投影到 IR/IDL', () => {
  const { ir, idl, failures } = compileSample();
  assert.deepEqual(failures, []);
  assert.equal(ir.types.SampleResource.lifecycle.ownerCleanup, 'sampleOwnerCleanup');
  assert.equal(idl.types.SampleResource.lifecycle.ownerCleanup, 'sampleOwnerCleanup');
  const cleanup = idl.services.Sample.functions.sampleOwnerCleanup;
  assert.equal(cleanup.cSymbol, 'ofsn_sample_owner_cleanup');
  assert.equal(cleanup.exposure, 'native_runtime_abi');
  assert.deepEqual(cleanup.params, []);
  assert.equal(cleanup.returns.type, 'void');
  assert.deepEqual(cleanup.attributes.requires.all, []);
});

test('owner cleanup 拒绝敏感权限、参数、公开方法和偏离 unit 的符号', () => {
  for (const mutate of [
    (fn) => { fn.attributes.requires = { all: ['sample.use'] }; },
    (fn) => { fn.params = [{ name: 'state', type: { type: 'SampleResource' } }]; },
    (fn) => { fn.exposure = 'portable_api'; },
    (fn) => { fn.cSymbol = 'ofsn_other_owner_cleanup'; },
    (fn) => { fn.returns = { type: 'bool' }; },
  ]) {
    const { ir } = compileSample();
    assert.ok(ir.services.Sample.functions.sampleOwnerCleanup);
    mutate(ir.services.Sample.functions.sampleOwnerCleanup);
    const failures = [];
    verifyIr(ir, { functions: [] }, failures, 'v2');
    assert.ok(failures.some((failure) => failure.includes('lifecycle.ownerCleanup')), failures.join('\n'));
  }
});
