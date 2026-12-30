import { legacyV2Profile } from './permissionTestSupport.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';

import { buildSemanticModel } from '../../scripts/compiler/lib/build-semantic-model.mjs';
import { emitIdl } from '../../scripts/compiler/lib/emit-idl.mjs';
import { emitIr } from '../../scripts/compiler/lib/emit-ir.mjs';
import { parseSource } from '../../scripts/compiler/lib/parse-source.mjs';
import { resolveTypes } from '../../scripts/compiler/lib/resolve-types.mjs';
import { verifyIr } from '../../scripts/compiler/lib/verify-ir.mjs';

const sourcePath = 'ofsl/dsl/modules/deferred_fixture/deferred_fixture.ofsl.ts';

function deferredFixtureSource() {
  return `/**
 * @ofsl.file.idlModule deferred_fixture
 * @ofsl.file.module ofsl.deferred_fixture
 * @ofsl.file.version 2.0.0
 */
export default abstract class DeferredFixture {
  /**
   * @ofsl.async true
   * @ofsl.deferred true
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner deferred_fixture.DeferredFixture
   * @ofsl.public_subject deferred_fixture
   * @ofsl.public_verb resolve
   * @ofsl.c_symbol ofsn_deferred_fixture_resolve
   * @ofsl.public_method resolve
   * @ofsl.thread_safe true
   */
  abstract resolve(value: string): string;
}
`;
}

test('Compiler 必须投影显式 deferred completion 元数据', () => {
  const failures = [];
  const semantic = buildSemanticModel(
    parseSource(deferredFixtureSource(), sourcePath, failures),
    failures,
  );
  const resolved = resolveTypes(semantic, failures, legacyV2Profile);
  const ir = emitIr(resolved, legacyV2Profile);
  const idl = emitIdl(ir, failures, legacyV2Profile);

  assert.deepEqual(failures, []);
  const fn = idl.services.DeferredFixture.functions.resolve;
  assert.equal(fn.attributes.async, true);
  assert.equal(fn.attributes.deferred, true);
});

test('普通 async operation 不得被隐式升级为 deferred completion', () => {
  const failures = [];
  const source = deferredFixtureSource().replace('   * @ofsl.deferred true\n', '');
  const semantic = buildSemanticModel(parseSource(source, sourcePath, failures), failures);
  const resolved = resolveTypes(semantic, failures, legacyV2Profile);
  const idl = emitIdl(emitIr(resolved, legacyV2Profile), failures, legacyV2Profile);

  assert.deepEqual(failures, []);
  assert.notEqual(idl.services.DeferredFixture.functions.resolve.attributes.deferred, true);
});

test('显式 async_public_method 只给同一 deferred 函数增加第二 SDK 投影', () => {
  const failures = [];
  const source = deferredFixtureSource().replace(
    '   * @ofsl.public_method resolve\n',
    '   * @ofsl.public_method resolve\n   * @ofsl.async_public_method resolveAsync\n',
  );
  const semantic = buildSemanticModel(parseSource(source, sourcePath, failures), failures);
  const resolved = resolveTypes(semantic, failures, legacyV2Profile);
  const ir = emitIr(resolved, legacyV2Profile);
  verifyIr(ir, resolved, failures, legacyV2Profile);
  const idl = emitIdl(ir, failures, legacyV2Profile);
  const functions = idl.services.DeferredFixture.functions;

  assert.deepEqual(failures, []);
  assert.deepEqual(Object.keys(functions), ['resolve']);
  assert.equal(functions.resolve.cSymbol, 'ofsn_deferred_fixture_resolve');
  assert.equal(functions.resolve.publicMethod, 'resolve');
  assert.equal(functions.resolve.asyncPublicMethod, 'resolveAsync');
  assert.equal(functions.resolve.attributes.deferred, true);
});

test('async_public_method 仅允许有效名称且仅用于 deferred async 函数', () => {
  for (const { source, expected } of [
    {
      source: deferredFixtureSource().replace(
        '   * @ofsl.public_method resolve\n',
        '   * @ofsl.public_method resolve\n   * @ofsl.async_public_method resolve-async\n',
      ),
      expected: /asyncPublicMethod must be lowerCamel/u,
    },
    {
      source: deferredFixtureSource()
        .replace('   * @ofsl.deferred true\n', '')
        .replace(
          '   * @ofsl.public_method resolve\n',
          '   * @ofsl.public_method resolve\n   * @ofsl.async_public_method resolveAsync\n',
        ),
      expected: /asyncPublicMethod requires async=true and deferred=true/u,
    },
    {
      source: deferredFixtureSource().replace(
        '   * @ofsl.public_method resolve\n',
        '   * @ofsl.public_method resolve\n   * @ofsl.async_public_method resolve\n',
      ),
      expected: /asyncPublicMethod must differ from publicMethod/u,
    },
  ]) {
    const failures = [];
    const semantic = buildSemanticModel(parseSource(source, sourcePath, failures), failures);
    const resolved = resolveTypes(semantic, failures, legacyV2Profile);
    const ir = emitIr(resolved, legacyV2Profile);
    verifyIr(ir, resolved, failures, legacyV2Profile);
    assert.match(failures.join('\n'), expected);
  }
});
