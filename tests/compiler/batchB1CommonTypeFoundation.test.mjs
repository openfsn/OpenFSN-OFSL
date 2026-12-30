import { legacyV2Profile } from './permissionTestSupport.mjs';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

import { canonicalizeIr } from '../../scripts/compiler/lib/canonicalize-ir.mjs';
import { buildSemanticModel } from '../../scripts/compiler/lib/build-semantic-model.mjs';
import { emitIdl } from '../../scripts/compiler/lib/emit-idl.mjs';
import { emitIr } from '../../scripts/compiler/lib/emit-ir.mjs';
import { parseSource } from '../../scripts/compiler/lib/parse-source.mjs';
import { resolveTypes } from '../../scripts/compiler/lib/resolve-types.mjs';
import * as typeRegistry from '../../scripts/compiler/lib/type-registry.mjs';
import { verifyIr } from '../../scripts/compiler/lib/verify-ir.mjs';
import { validateJsonAgainstSchema } from '../../scripts/lib/ofsl-contract-utils.mjs';

const repoUrl = new URL('../../', import.meta.url);
const v2IrSchemaPath = 'ofsl/schema/ir.v2.schema.json';
const v2IdlSchemaPath = 'ofsl/schema/idl.v2.schema.json';

test('B1 v2 IR/IDL schema 是 add-only 且允许 set TypeRef', () => {
  for (const schemaPath of [v2IrSchemaPath, v2IdlSchemaPath]) {
    assert.equal(existsSync(new URL(schemaPath, repoUrl)), true, `${schemaPath} 必须存在`);
  }

  const irSchema = readSchema(v2IrSchemaPath);
  const idlSchema = readSchema(v2IdlSchemaPath);
  assert.match(irSchema.$id, /\/ir\/v2\.0\.0\/schema\.json$/);
  assert.match(idlSchema.$id, /\/idl\/v2\.0\.0\/schema\.json$/);
  assert.equal(hasSetTypeRef(irSchema), true);
  assert.equal(hasSetTypeRef(idlSchema), true);
});

test('B1 v2 profile 的 type policy 只描述编码契约，不实现值 codec', () => {
  const profile = typeRegistry.TYPE_PROFILES?.v2;
  assert.ok(profile, 'type-registry 必须唯一拥有 v2 profile');
  assert.deepEqual(profile.compositePolicy, {
    encoding: 'utf8_json',
    set: 'canonical-sorted-array',
    nestedBytes: 'base64url-no-padding',
    int64: 'decimal-string',
    uint64: 'decimal-string',
    floatSpecial: 'reject-non-finite',
    bool: { cCarrier: 'int32_t', allowedValues: [0, 1] },
  });
  assert.equal(typeRegistry.PRIMITIVE_TYPE_DESCRIPTORS.find((item) => item.name === 'bool')?.cCarrier, 'int32_t');
  assert.equal(profile.typeRefKinds.includes('set'), true);
  assert.equal(profile.typeRefKinds.includes('collections.Set'), false);
});

test('B1 默认 v1 pipeline 保持既有 schema 与 compile 行为', () => {
  const result = compileFixture('v1', { useSet: false });

  assert.deepEqual(result.failures, []);
  assert.equal(result.ir.$schema, '../../../ofsl/schema/ir.v1.schema.json');
  assert.equal(result.ir.irVersion, '1.0');
  assert.equal(result.idl.$schema, '../../../ofsl/schema/idl.v1.schema.json');
  assert.equal(result.idl.idlVersion, '1.0.0');
});

test('B1 显式 v2 profile 支持 set 与嵌套复合 TypeRef，并由 v2 schemas 验证', () => {
  const result = compileFixture('v2');

  assert.deepEqual(result.failures, []);
  assert.equal(result.ir.$schema, '../../../ofsl/schema/ir.v2.schema.json');
  assert.equal(result.ir.irVersion, '2.0');
  assert.equal(result.idl.$schema, '../../../ofsl/schema/idl.v2.schema.json');
  assert.equal(result.idl.idlVersion, '2.0.0');
  assert.deepEqual(result.ir.types.Payload.fields[0].type, {
    type: 'set',
    items: { type: 'bytes' },
  });
  assert.deepEqual(result.ir.types.Payload.fields[1].type, {
    type: 'array',
    items: {
      type: 'map',
      key: { type: 'string' },
      value: {
        type: 'optional',
        item: { type: 'Payload' },
      },
    },
  });
  assert.deepEqual(validateJsonAgainstSchema(result.ir, readSchema(v2IrSchemaPath)), []);
  assert.deepEqual(validateJsonAgainstSchema(result.idl, readSchema(v2IdlSchemaPath)), []);
});

test('B1 v1 profile 继续拒绝 v2-only Set 泛型', () => {
  const result = compileFixture('v1', { useSet: true });

  assert.equal(
    result.failures.some((item) => item.includes('Set') && item.includes('v2 profile')),
    true,
  );
});

test('B1 primitive projection 同时覆盖 v1 与 v2 schemas，且没有第二 registry', () => {
  const source = readFileSync(new URL('../../scripts/compiler/sync-primitive-schema-projection.mjs', import.meta.url), 'utf8');
  assert.match(source, /ir\.v1\.schema\.json/);
  assert.match(source, /idl\.v1\.schema\.json/);
  assert.match(source, /ir\.v2\.schema\.json/);
  assert.match(source, /idl\.v2\.schema\.json/);
  assert.doesNotMatch(source, /const\s+PRIMITIVE_TYPES\s*=/);
});

function compileFixture(profile, { useSet = profile === 'v2' } = {}) {
  if (profile === 'v2') profile = legacyV2Profile;
  const failures = [];
  const sourcePath = 'ofsl/dsl/modules/fixture/fixture.ofsl.ts';
  const parsed = parseSource(fixtureSource(useSet), sourcePath, failures);
  const semantic = buildSemanticModel(parsed, failures);
  const resolved = resolveTypes(semantic, failures, profile);
  const ir = canonicalizeIr(emitIr(resolved, profile));
  verifyIr(ir, resolved, failures, profile);
  const idl = emitIdl(ir, failures, profile);
  return { failures, ir, idl };
}

function fixtureSource(useSet) {
  return `/**
 * @ofsl.file.module ofsl.fixture
 * @ofsl.file.idlModule fixture
 * @ofsl.file.version 1.0.0
 */
/**
 * @ofsl.action move
 * @ofsl.exposure value_type
 * @ofsl.public_owner fixture.Payload
 */
export interface Payload {
  packets: ${useSet ? 'Set<Uint8Array>' : 'Uint8Array[]'};
  nested: Array<Record<string, Payload | null>>;
  count: uint64;
  ratio: float64;
  enabled: boolean;
}

export default abstract class Fixture {
  /**
   * @ofsl.action move
   * @ofsl.exposure portable_api
   * @ofsl.public_owner FixtureValue
   * @ofsl.public_subject fixture_value
   * @ofsl.public_verb convert
   * @ofsl.c_symbol ofsn_fixture_value_convert
   * @ofsl.public_method convert
   * @ofsl.thread_safe true
   * @ofsl.requires fixture.convert
   */
  abstract convert(input: Payload | null): Payload | null;
}
`;
}

function readSchema(path) {
  return JSON.parse(readFileSync(new URL(path, repoUrl), 'utf8'));
}

function hasSetTypeRef(schema) {
  return schema.$defs.typeRef.oneOf.some((branch) => branch?.properties?.type?.const === 'set');
}
