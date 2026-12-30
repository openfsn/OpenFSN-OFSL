import assert from 'node:assert/strict';
import test from 'node:test';

import {
  decodeOfslCanonicalJson,
  encodeOfslCanonicalJson,
} from '@openfsn/ofsl-runtime/canonicalJson';

const STRUCT_TYPE = Object.freeze({
  kind: 'struct',
  fields: [{ name: 'known', type: { type: 'string' } }],
});

test('未知字段中的 JSON number 必须拒绝非有限值', () => {
  assert.throws(
    () => decodeOfslCanonicalJson(STRUCT_TYPE, '{"known":"ok","unknown":1e999}'),
    /finite float value expected/u,
  );
});

test('未知字段中的整数 JSON number 必须拒绝不安全整数', () => {
  assert.throws(
    () => decodeOfslCanonicalJson(STRUCT_TYPE, '{"known":"ok","unknown":9007199254740992}'),
    /safe integer/u,
  );
});

test('包含未知字段的 UTF-8 JSON 输入按实际字节数执行总预算', () => {
  const wire = '{"known":"中","unknown":{"value":"😀"}}';
  const bytes = new TextEncoder().encode(wire);
  const limits = { maxTotalBytes: bytes.byteLength, maxStringBytes: 64, maxDepth: 8, maxNodes: 16 };
  assert.ok(bytes.byteLength > wire.length);

  for (const input of [wire, bytes]) {
    assert.deepEqual(
      decodeOfslCanonicalJson(STRUCT_TYPE, input, { limits }),
      { known: '中' },
    );
    assert.throws(
      () => decodeOfslCanonicalJson(STRUCT_TYPE, input, { limits: { ...limits, maxTotalBytes: bytes.byteLength - 1 } }),
      { name: 'RangeError', message: /total byte limit exceeded/u },
    );
  }
});

test('json_value 的多字节字符串在精确 UTF-8 字符串和总量预算内往返', () => {
  const type = { type: 'json_value' };
  const options = { profile: 'v2', limits: { maxTotalBytes: 6, maxStringBytes: 4, maxDepth: 1, maxNodes: 1 } };
  const encoded = encodeOfslCanonicalJson(type, '😀', options);
  assert.equal(encoded, '"😀"');
  assert.equal(decodeOfslCanonicalJson(type, new TextEncoder().encode(encoded), options), '😀');

  for (const [limit, value, message] of [
    ['maxStringBytes', 3, /string byte limit exceeded/u],
    ['maxTotalBytes', 5, /total byte limit exceeded/u],
  ]) {
    const tooSmall = { ...options, limits: { ...options.limits, [limit]: value } };
    assert.throws(() => encodeOfslCanonicalJson(type, '😀', tooSmall), { name: 'RangeError', message });
    assert.throws(() => decodeOfslCanonicalJson(type, encoded, tooSmall), { name: 'RangeError', message });
  }
});

test('canonical JSON 拒绝限额访问器且不执行 getter', () => {
  let getterCalls = 0;
  const limits = Object.defineProperty({ maxTotalBytes: 128, maxStringBytes: 64, maxDepth: 8 }, 'maxNodes', {
    enumerable: true,
    get() {
      getterCalls += 1;
      return 1;
    },
  });

  assert.throws(
    () => encodeOfslCanonicalJson({ type: 'json_value' }, null, { limits }),
    { name: 'TypeError', message: /maxNodes must be a data property/u },
  );
  assert.throws(
    () => decodeOfslCanonicalJson(STRUCT_TYPE, '{"known":"ok"}', { limits }),
    { name: 'TypeError', message: /maxNodes must be a data property/u },
  );
  assert.equal(getterCalls, 0);
});
