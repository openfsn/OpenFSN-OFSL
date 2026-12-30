import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assertExpect } from './assert-expect.mjs';
import { normalizeJsonMatrixValue } from './json-matrix-value.mjs';

const context = { vectorId: 'json-integer-boundary', adapter: 'unit', method: 'read' };

test('JSON 整数归一化无损保留上下界并逐项处理数组', () => {
  const actual = { values: [0n, 18446744073709551615n, -9223372036854775808n] };
  const expected = { values: ['0', '18446744073709551615', '-9223372036854775808'] };
  assertExpect(normalizeJsonMatrixValue(actual, expected), { json: expected }, context);
  assert.equal(actual.values[1], 18446744073709551615n);
});

test('JSON 数组混合 typed 叶子和字符串时保留各自精确类型及 bytes', () => {
  const bytes = Uint8Array.of(0, 255);
  const actual = [1n, 2n, 3n, -1n, bytes];
  const expected = ['1', '2', { $ofslU64: '3' }, { $ofslI64: '-1' }, { $ofslBytesHex: '00ff' }];
  const normalized = normalizeJsonMatrixValue(actual, expected);
  assert.deepEqual(normalized, ['1', '2', 3n, -1n, bytes]);
  assert.equal(normalized[4], bytes);
  assertExpect(normalized, { json: expected }, context);
});

test('JSON 归一化不修复缺字段、错结构、错误类型或范围不符', () => {
  const expected = { count: { $type: 'string', $regex: '^[1-9][0-9]*$' } };
  for (const actual of [{}, [], { count: 7 }, { count: null }, { count: 0n }, { count: -1n }]) {
    assert.throws(() => assertExpect(normalizeJsonMatrixValue(actual, expected), { json: expected }, context));
  }
  assert.throws(() => assertExpect(
    normalizeJsonMatrixValue({ count: '7' }, { count: { $ofslU64: '7' } }),
    { json: { count: { $ofslU64: '7' } } },
    context,
  ));
});

test('JSON 归一化不展开不透明资源和顶层 object matcher', () => {
  const resource = { counter: 7n };
  resource.self = resource;
  assert.equal(normalizeJsonMatrixValue(resource, {}, true), resource);
  assert.equal(normalizeJsonMatrixValue(resource, { $type: 'object' }), resource);
});
