import { legacyV2Profile } from './permissionTestSupport.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { canonicalizeIr } from '../../scripts/compiler/lib/canonicalize-ir.mjs';
import { buildSemanticModel } from '../../scripts/compiler/lib/build-semantic-model.mjs';
import { emitIdl } from '../../scripts/compiler/lib/emit-idl.mjs';
import { emitIr } from '../../scripts/compiler/lib/emit-ir.mjs';
import { parseSource } from '../../scripts/compiler/lib/parse-source.mjs';
import { resolveTypes } from '../../scripts/compiler/lib/resolve-types.mjs';
import { verifyIr } from '../../scripts/compiler/lib/verify-ir.mjs';

test('generatedCoreAnchor：v2 Parser→IR→IDL 保持明示 anchor，VerifyIRPass 拒绝越界 anchor', () => {
  const compiled = compileFixture();
  assert.deepEqual(compiled.failures, []);
  const fn = compiled.ir.services.Fixture.functions.convert;
  assert.equal(fn.generatedCoreAnchor, 'ofsl::fixture::convert');
  assert.equal(compiled.idl.services.Fixture.functions.convert.generatedCoreAnchor, fn.generatedCoreAnchor);

  const mutated = structuredClone(compiled.ir);
  mutated.services.Fixture.functions.convert.generatedCoreAnchor = 'ofsl::other::convert';
  const failures = [];
  verifyIr(mutated, compiled.resolved, failures, legacyV2Profile);
  assert.deepEqual(failures, [
    '[VIR-023] services.Fixture.functions.convert.generatedCoreAnchor must remain in ofsl::fixture',
  ]);
});

test('generatedCoreAnchor：文件级显式 namespace 只能投影同一 DSL 文件内的方法', () => {
  const compiled = compileFixture();
  assert.equal(compiled.ir.services.Fixture.functions.convert.generatedCoreAnchor, 'ofsl::fixture::convert');

  const failures = [];
  const parsed = parseSource(source().replace('ofsl::fixture', 'ofsl::foreign'), 'ofsl/dsl/modules/fixture/fixture.ofsl.ts', failures);
  buildSemanticModel(parsed, failures);
  assert.match(failures.join('\n'), /@ofsl\.file\.generated_core_anchor_namespace must equal ofsl::fixture/);
});

test('Storage 与 Language 生产 DSL 在 IR/IDL 中派生精确的十个 Core anchor', () => {
  const modules = [
    {
      module: 'storage',
      service: 'Storage',
      anchors: {
        create: 'ofsl::storage::create',
        set: 'ofsl::storage::set',
        get: 'ofsl::storage::get',
        remove: 'ofsl::storage::remove',
        clear: 'ofsl::storage::clear',
        dispose: 'ofsl::storage::dispose',
      },
    },
    {
      module: 'language',
      service: 'Language',
      anchors: {
        create: 'ofsl::language::create',
        configure: 'ofsl::language::configure',
        trans: 'ofsl::language::trans',
        destroy: 'ofsl::language::destroy',
      },
    },
  ];

  for (const { module, service, anchors } of modules) {
    const sourcePath = `ofsl/dsl/modules/${module}/${module}.ofsl.ts`;
    const sourceText = readDsl(sourcePath);
    const compiled = compileFixture(sourceText, sourcePath);
    assert.deepEqual(compiled.failures, [], `${module}: ${compiled.failures.join(' | ')}`);
    assert.doesNotMatch(sourceText, /@ofsl\.generated_core_anchor\s/u,
      `${module} 应仅使用文件级 namespace，不得重复声明逐方法 anchor`);

    const irFunctions = compiled.ir.services[service].functions;
    const idlFunctions = compiled.idl.services[service].functions;
    assert.deepEqual(Object.keys(irFunctions).sort(), Object.keys(anchors).sort(), `${module} anchor 方法集合漂移`);
    for (const [name, expected] of Object.entries(anchors)) {
      assert.equal(irFunctions[name].generatedCoreAnchor, expected, `${module}.${name} IR anchor`);
      assert.equal(idlFunctions[name].generatedCoreAnchor, expected, `${module}.${name} IDL anchor`);
    }
  }
});

test('Storage V2 DSL 以独立 key/value 参数表达资源合同', () => {
  const sourcePath = 'ofsl/dsl/modules/storage/storage.ofsl.ts';
  const compiled = compileFixture(readDsl(sourcePath), sourcePath);
  assert.deepEqual(compiled.failures, []);

  const functions = compiled.idl.services.Storage.functions;
  const signature = (name) => ({
    params: functions[name].params.map(({ name: paramName, type }) => [paramName, type.type]),
    returns: functions[name].returns.type,
  });
  assert.deepEqual(signature('create'), {
    params: [['payload', 'bytes']],
    returns: 'StorageRef',
  });
  assert.deepEqual(signature('set'), {
    params: [['store', 'StorageRef'], ['key', 'bytes'], ['value', 'bytes']],
    returns: 'void',
  });
  assert.deepEqual(signature('get'), {
    params: [['store', 'StorageRef'], ['key', 'bytes']],
    returns: 'bytes',
  });
  assert.deepEqual(signature('remove'), {
    params: [['store', 'StorageRef'], ['key', 'bytes']],
    returns: 'void',
  });
  assert.deepEqual(signature('clear'), {
    params: [['store', 'StorageRef']],
    returns: 'void',
  });
  assert.deepEqual(signature('dispose'), {
    params: [['store', 'StorageRef']],
    returns: 'void',
  });
});

test('Composite tombstone 在 IR/IDL 中不获得产品 Core anchor', () => {
  const sourcePath = 'ofsl/dsl/modules/composite/composite.ofsl.ts';
  const compiled = compileFixture(readDsl(sourcePath), sourcePath);
  assert.deepEqual(compiled.failures, []);

  const irFunctions = Object.values(compiled.ir.services.Composite.functions);
  const idlFunctions = Object.values(compiled.idl.services.Composite.functions);
  assert.equal(irFunctions.length, 2);
  assert.equal(idlFunctions.length, 2);
  for (const fn of [...irFunctions, ...idlFunctions]) {
    assert.equal(fn.action, 'delete');
    assert.equal(Object.hasOwn(fn, 'generatedCoreAnchor'), false);
  }
});

function compileFixture(sourceText = source(), sourcePath = 'ofsl/dsl/modules/fixture/fixture.ofsl.ts') {
  const profile = sourcePath.includes('/fixture/') ? legacyV2Profile : 'v2';
  const failures = [];
  const parsed = parseSource(sourceText, sourcePath, failures);
  const semantic = buildSemanticModel(parsed, failures);
  const resolved = resolveTypes(semantic, failures, profile);
  const ir = canonicalizeIr(emitIr(resolved, profile));
  verifyIr(ir, resolved, failures, profile);
  const idl = emitIdl(ir, failures, profile);
  return { failures, resolved, ir, idl };
}

function readDsl(sourcePath) {
  return readFileSync(new URL(`../../${sourcePath}`, import.meta.url), 'utf8');
}

function source() {
  return `/**
 * @ofsl.file.module ofsl.fixture
 * @ofsl.file.idlModule fixture
 * @ofsl.file.generated_core_anchor_namespace ofsl::fixture
 * @ofsl.file.version 2.0.0
 */
export default abstract class Fixture {
  /**
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner fixture.Value
   * @ofsl.public_subject value
   * @ofsl.public_verb convert
   * @ofsl.c_symbol ofsn_value_convert
   * @ofsl.public_method convert
   * @ofsl.thread_safe true
   */
  abstract convert(value: uint64): uint64;
}
`;
}
