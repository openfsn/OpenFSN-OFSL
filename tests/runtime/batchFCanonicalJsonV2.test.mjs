import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  decodeOfslCanonicalJson,
  encodeOfslCanonicalJson,
} from '@openfsn/ofsl-runtime/canonicalJson';

test('Batch F v2 canonical JSON 将 bytes 编为无填充 Base64URL，并将 Set 固定为有序 JSON 数组', () => {
  const type = { type: 'set', items: { type: 'bytes' } };
  const encoded = encodeOfslCanonicalJson(type, new Set([
    new Uint8Array([0xff]),
    new Uint8Array([0, 1]),
  ]), { profile: 'v2' });

  assert.equal(encoded, '["AAE","_w"]');
  const decoded = decodeOfslCanonicalJson(type, encoded, { profile: 'v2' });
  assert.equal(decoded instanceof Set, true);
  assert.deepEqual([...decoded].map((item) => [...item]), [[0, 1], [255]]);
  assert.equal(encodeOfslCanonicalJson({ type: 'bytes' }, new Uint8Array([0, 1])), '"AAE="');
  assert.equal(encodeOfslCanonicalJson({ type: 'bytes' }, new Uint8Array([0, 1]), { profile: 'v2' }), '"AAE"');
});

test('Batch F v2 canonical JSON 拒绝 v1 set、填充 Base64URL、无序或重复的 set wire', () => {
  const type = { type: 'set', items: { type: 'bytes' } };
  assert.throws(() => encodeOfslCanonicalJson(type, new Set(), { profile: 'v1' }), /set requires canonical JSON v2 profile/);
  assert.throws(() => decodeOfslCanonicalJson({ type: 'bytes' }, '"AAE="', { profile: 'v2' }), /Base64URL/);
  assert.throws(() => decodeOfslCanonicalJson(type, '["_w","AAE"]', { profile: 'v2' }), /strictly sorted/);
  assert.throws(() => decodeOfslCanonicalJson(type, '["AAE","AAE"]', { profile: 'v2' }), /strictly sorted/);
});

test('canonical JSON 覆盖 DSL 注册表中的 8/16 位有符号与无符号整数', () => {
  for (const [type, minimum, maximum] of [
    ['int8', -128, 127],
    ['uint8', 0, 255],
    ['int16', -32768, 32767],
    ['uint16', 0, 65535],
  ]) {
    assert.equal(encodeOfslCanonicalJson({ type }, minimum), String(minimum));
    assert.equal(encodeOfslCanonicalJson({ type }, maximum), String(maximum));
    assert.equal(decodeOfslCanonicalJson({ type }, String(minimum)), minimum);
    assert.equal(decodeOfslCanonicalJson({ type }, String(maximum)), maximum);
    assert.throws(() => encodeOfslCanonicalJson({ type }, minimum - 1), /range exceeded/);
    assert.throws(() => decodeOfslCanonicalJson({ type }, String(maximum + 1)), /range exceeded/);
  }
});
