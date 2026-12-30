#!/usr/bin/env node
// @aiep ofsl-tooling-main-pipeline-implementation-hardening-plan#feature/schema-validator-coverage
// Schema 关键字回归用例：确保仓库校验器覆盖 minProperties/maxProperties、propertyNames、
// contains 与 if/then/else，避免 validate:schema 在现网 schema 关键字上误报或漏报。
import assert from 'node:assert/strict';

import { validateJsonAgainstSchema } from '../../scripts/lib/ofsl-contract-utils.mjs';

const minMaxSchema = {
  type: 'object',
  propertyNames: { pattern: '^[a-z]+$' },
  properties: {
    foo: { type: 'string' },
  },
  minProperties: 1,
  maxProperties: 1,
  additionalProperties: false,
};

const conditionalSchema = {
  if: {
    properties: {
      kind: { const: 'A' },
    },
    required: ['kind'],
  },
  then: { required: ['payloadA'] },
  else: { required: ['payloadB'] },
  properties: {
    kind: { type: 'string' },
    payloadA: { type: 'string' },
    payloadB: { type: 'string' },
  },
};

const containsSchema = {
  type: 'array',
  contains: { type: 'number', minimum: 10 },
};

const valid = [
  { schema: minMaxSchema, instance: { foo: 'ok' }, label: 'min/max propertyName 限制通过' },
  { schema: conditionalSchema, instance: { kind: 'A', payloadA: 'yes' }, label: 'if/then 分支通过' },
  { schema: conditionalSchema, instance: { kind: 'B', payloadB: 'yes' }, label: 'if/else 分支通过' },
  { schema: containsSchema, instance: [1, 9, 12], label: 'contains 匹配通过' },
];

const invalid = [
  { schema: minMaxSchema, instance: {}, label: 'minProperties 不满足' },
  { schema: minMaxSchema, instance: { Foo: 'bad' }, label: 'propertyNames 校验阻断' },
  { schema: minMaxSchema, instance: { foo: 'ok', bar: 'extra' }, label: 'maxProperties 阻断' },
  { schema: conditionalSchema, instance: { kind: 'A' }, label: 'if/then 分支缺 payloadA' },
  { schema: conditionalSchema, instance: { kind: 'B', payloadA: 'bad' }, label: 'if/else 分支缺 payloadB' },
  { schema: containsSchema, instance: [1, 2, 3], label: 'contains 未命中任意元素' },
];

for (const item of valid) {
  assert.equal(validateJsonAgainstSchema(item.instance, item.schema).length, 0, `${item.label} 应通过`);
}

for (const item of invalid) {
  assert.equal(validateJsonAgainstSchema(item.instance, item.schema).length > 0, true, `${item.label} 应失败`);
}
