// @aiep ofsl-network-plan-0011-v2-13-oss-reuse-expansion#feature/plan0011net-contract-freeze
// 声明式 @ofsl.async_payload_max_bytes 编译、校验与 Schema 投影回归测试。
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { canonicalizeIr } from '../../scripts/compiler/lib/canonicalize-ir.mjs';
import { canonicalizeTextEol } from '../../scripts/compiler/lib/canonicalize-text-eol.mjs';
import { emitIdl } from '../../scripts/compiler/lib/emit-idl.mjs';
import { emitIr } from '../../scripts/compiler/lib/emit-ir.mjs';
import { parseSource } from '../../scripts/compiler/lib/parse-source.mjs';
import { buildSemanticModel } from '../../scripts/compiler/lib/build-semantic-model.mjs';
import { resolveTypes } from '../../scripts/compiler/lib/resolve-types.mjs';
import { verifyIr } from '../../scripts/compiler/lib/verify-ir.mjs';
import { validateJsonAgainstSchema } from '../../scripts/lib/ofsl-contract-utils.mjs';

function compileSourceUnchecked(rawSource, filePath, profile = 'v2') {
  const source = canonicalizeTextEol(rawSource);
  const failures = [];
  const parsedSource = parseSource(source, filePath, failures, profile);
  const semanticModel = buildSemanticModel(parsedSource, failures, profile);
  const resolvedSemantic = resolveTypes(semanticModel, failures, profile);
  const dslHash = createHash('sha256').update(source).digest('hex');
  const ir = canonicalizeIr({
    ...emitIr({
      ...resolvedSemantic,
      _provenance: { _source: filePath, _dslHash: dslHash },
    }, profile),
  });
  verifyIr(ir, resolvedSemantic, failures, profile);
  const idl = canonicalizeIr(emitIdl(ir, failures, profile));
  return { failures, ir, idl };
}

test('声明式 async_payload_max_bytes 仅允许正整数并经 IR 投影到 IDL', () => {
  const path = 'ofsl/dsl/modules/composite_fixture/composite_fixture.ofsl.ts';
  const original = readFileSync(new URL('./fixtures/composite-v2.synthetic.ofsl.ts', import.meta.url), 'utf8');
  const asyncSource = original.replace('@ofsl.public_method projectProfile', '@ofsl.async true\n   * @ofsl.public_method projectProfile');
  const source = asyncSource.replace('@ofsl.async true', '@ofsl.async true\n   * @ofsl.async_payload_max_bytes 16777216');
  const compiled = compileSourceUnchecked(source, path, 'v2');
  assert.deepEqual(compiled.failures, []);
  assert.equal(compiled.ir.services.CompositeFixture.functions.projectProfile.attributes.async_payload_max_bytes, 16777216);
  assert.equal(compiled.idl.services.CompositeFixture.functions.projectProfile.attributes.async_payload_max_bytes, 16777216);
  for (const kind of ['ir', 'idl']) {
    const schema = JSON.parse(readFileSync(new URL(`../../ofsl/schema/${kind}.v2.1.schema.json`, import.meta.url), 'utf8'));
    assert.deepEqual(validateJsonAgainstSchema(compiled[kind], schema), []);
  }
  for (const invalid of [
    source.replace('@ofsl.async true', '@ofsl.async false'),
    source.replace('async_payload_max_bytes 16777216', 'async_payload_max_bytes 0'),
    source.replace('async_payload_max_bytes 16777216', 'async_payload_max_bytes 16777216\n   * @ofsl.async_payload_max_bytes 16777216'),
  ]) {
    const result = compileSourceUnchecked(invalid, path, 'v2');
    assert.ok(result.failures.some((failure) => failure.includes('async_payload_max_bytes')), result.failures.join('\n'));
  }
});
