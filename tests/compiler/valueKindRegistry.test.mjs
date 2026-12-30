import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import {
  VALUE_KIND_DESCRIPTORS,
  VALUE_KIND_NAMES,
  valueKindByName,
} from '../../scripts/compiler/lib/type-registry.mjs';
import { buildSemanticModel } from '../../scripts/compiler/lib/build-semantic-model.mjs';
import { parseSource } from '../../scripts/compiler/lib/parse-source.mjs';

const expected = [
  ['NULL', 1, 'none', false, false, 'null', 'null'],
  ['BOOLEAN', 2, 'scalar', true, true, 'boolean', 'boolean'],
  ['INT8', 3, 'scalar', true, true, 'number', 'integer'],
  ['UINT8', 4, 'scalar', true, true, 'number', 'integer'],
  ['INT16', 5, 'scalar', true, true, 'number', 'integer'],
  ['UINT16', 6, 'scalar', true, true, 'number', 'integer'],
  ['INT32', 7, 'scalar', true, true, 'number', 'integer'],
  ['UINT32', 8, 'scalar', true, true, 'number', 'integer'],
  ['INT64', 9, 'scalar', true, true, 'integer-string', 'bigint'],
  ['UINT64', 10, 'scalar', true, true, 'integer-string', 'bigint'],
  ['FLOAT32', 11, 'scalar', false, true, 'number', 'float'],
  ['FLOAT64', 12, 'scalar', false, true, 'number', 'float'],
  ['CODE_POINT', 13, 'scalar', true, true, 'string', 'code-point'],
  ['STRING', 14, 'bytes', true, true, 'string', 'string'],
  ['BYTES', 15, 'bytes', true, true, 'base64', 'bytes'],
  ['LIST', 16, 'canonical-json', false, false, 'array', 'list'],
  ['DEQUE', 17, 'canonical-json', false, false, 'array', 'deque'],
  ['MAP', 18, 'canonical-json', false, false, 'object', 'map'],
  ['SET', 19, 'canonical-json', false, false, 'array', 'set'],
];

test('ValueKind 必须由唯一 type registry 按稳定编号和分类派生', () => {
  assert.deepEqual(VALUE_KIND_NAMES, expected.map(([name]) => name));
  assert.deepEqual(VALUE_KIND_DESCRIPTORS.map((entry) => [
    entry.enumName,
    entry.value,
    entry.carrier,
    entry.hashable,
    entry.orderable,
    entry.jsonClass,
    entry.sdkClass,
  ]), expected);
  assert.equal(new Set(VALUE_KIND_DESCRIPTORS.map((entry) => entry.value)).size, expected.length);
  assert.equal(valueKindByName('FLOAT64')?.value, 12);
  assert.equal(valueKindByName('UNKNOWN'), undefined);
});

test('ValueKind 派生描述符必须与 type registry owner 同源', () => {
  const projection = JSON.parse(readFileSync(new URL('../../ofsl/registry/primitive-types.generated.json', import.meta.url), 'utf8'));
  assert.deepEqual(projection.valueKinds, VALUE_KIND_DESCRIPTORS);
});

test('DSL 空 ValueKind enum 必须通过 registry directive 机械投影', () => {
  const sourcePath = 'ofsl/dsl/modules/collections/collections.ofsl.ts';
  const source = `/**
 * @ofsl.file.module ofsl.collections
 * @ofsl.file.idlModule collections
 * @ofsl.file.version 0.4.0
 */
/**
 * @ofsl.kind enum
 * @ofsl.registry value-kind
 */
export const enum ValueKind {}
export default abstract class Collections {
  abstract valueGetKind(): ValueKind;
}`;
  const failures = [];
  const semantic = buildSemanticModel(parseSource(source, sourcePath, failures), failures);
  assert.deepEqual(failures, []);
  assert.deepEqual(semantic.types[0].values, expected.map(([name, value]) => ({ name, value })));
});

test('@ofsl.registry 必须只接受 collections.ValueKind 上的单个 value-kind 指令', () => {
  for (const declaration of [
    `/**
 * @ofsl.kind resource
 * @ofsl.lifecycle create=valueCreate destroy=valueDestroy
 * @ofsl.registry value-kind
 */
export interface Value {}`,
    `/**
 * @ofsl.kind struct
 * @ofsl.registry value-kind
 */
export interface Payload { value: uint32; }`,
    `/** @ofsl.registry value-kind */
export type Payload = { value: uint32 };`,
  ]) {
    const failures = buildFailures(`${declaration}\nexport default abstract class Collections {}`);
    assert.ok(failures.some((failure) => failure.includes('@ofsl.registry value-kind is only allowed on collections.ValueKind')));
  }

  const duplicateFailures = buildFailures(`/**
 * @ofsl.kind enum
 * @ofsl.registry value-kind
 * @ofsl.registry value-kind
 */
export const enum ValueKind {}
export default abstract class Collections {}`);
  assert.ok(duplicateFailures.some((failure) => failure.includes('must declare exactly one @ofsl.registry value-kind')));
});

function buildFailures(body) {
  const sourcePath = 'ofsl/dsl/modules/collections/collections.ofsl.ts';
  const source = `/**
 * @ofsl.file.module ofsl.collections
 * @ofsl.file.idlModule collections
 * @ofsl.file.version 0.4.0
 */
${body}`;
  const failures = [];
  buildSemanticModel(parseSource(source, sourcePath, failures), failures);
  return failures;
}
