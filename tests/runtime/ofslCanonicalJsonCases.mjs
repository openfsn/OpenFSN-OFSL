import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { encodeOfslCanonicalJson, decodeOfslCanonicalJson } from '@openfsn/ofsl-runtime';
import { assertCanonicalFloatOracle } from './canonicalFloatOracle.mjs';

const canonicalJsonOracle = JSON.parse(
  readFileSync(new URL('../fixtures/composite/canonical-json-oracle.json', import.meta.url), 'utf8'),
);
function materializeOracleValue(value) {
  if (Array.isArray(value)) {
    return value.map((item) => materializeOracleValue(item));
  }
  if (value && typeof value === 'object') {
    if (Object.hasOwn(value, '$bytesHex')) {
      const hex = value.$bytesHex;
      assert.equal(hex.length % 2, 0);
      return Uint8Array.from(hex.match(/../g).map((byte) => Number.parseInt(byte, 16)));
    }
    if (Object.hasOwn(value, '$int64')) return BigInt(value.$int64);
    if (Object.hasOwn(value, '$uint64')) return BigInt(value.$uint64);
    if (Object.hasOwn(value, '$float32')) return Math.fround(materializeOracleFloat(value.$float32));
    if (Object.hasOwn(value, '$float64')) return materializeOracleFloat(value.$float64);
    return Object.fromEntries(
      Object.entries(value).map(([key, nested]) => [key, materializeOracleValue(nested)]),
    );
  }
  return value;
}

function materializeOracleFloat(value) {
  if (value === 'NaN') return Number.NaN;
  if (value === 'Infinity') return Number.POSITIVE_INFINITY;
  if (value === '-Infinity') return Number.NEGATIVE_INFINITY;
  if (value === '-0') return -0;
  return Number(value);
}

test('canonical JSON codec 按 logical type 编码 array / map / optional / struct 与特殊 leaf wire', () => {
  const profileType = {
    kind: 'struct',
    fields: [
      { name: 'name', type: { type: 'string' } },
      { name: 'payload', type: { type: 'bytes' } },
      { name: 'scores', type: { type: 'map', key: { type: 'string' }, value: { type: 'uint64' } } },
      { name: 'signed', type: { type: 'int64' } },
      { name: 'ratios', type: { type: 'array', items: { type: 'float64' } } },
      { name: 'note', type: { type: 'optional', item: { type: 'string' } } },
    ],
  };

  const json = encodeOfslCanonicalJson(profileType, {
    name: 'plain',
    payload: new Uint8Array([0, 1, 2, 253, 254, 255]),
    scores: {
      'é': 2n,
      'a': 1n,
      '😀': 3n,
    },
    signed: -9223372036854775808n,
    ratios: [-0, 1, 1.5],
    note: null,
  });

  assert.equal(
    json,
    '{"name":"plain","note":null,"payload":"AAEC/f7/","ratios":[0,1,1.5],"scores":{"a":"1","é":"2","😀":"3"},"signed":"-9223372036854775808"}',
  );
  assert.equal(JSON.stringify(JSON.parse(json)), json);
});

test('canonical JSON codec 解码 named struct 并保留 optional 内部 null', () => {
  const typeRef = { type: 'array', items: { type: 'Profile' } };
  const options = {
    types: {
      Profile: {
        kind: 'struct',
        fields: [
          { name: 'name', type: { type: 'string' } },
          { name: 'payload', type: { type: 'bytes' } },
          { name: 'maybe', type: { type: 'optional', item: { type: 'int64' } } },
        ],
      },
    },
  };

  const decoded = decodeOfslCanonicalJson(
    typeRef,
    '[{"maybe":null,"name":"xy","payload":"AAE="}]',
    options,
  );
  assert.equal(decoded[0].name, 'xy');
  assert.equal(decoded[0].maybe, null);
  assert.deepEqual([...decoded[0].payload], [0, 1]);
  assert.equal(encodeOfslCanonicalJson(typeRef, decoded, options), '[{"maybe":null,"name":"xy","payload":"AAE="}]');
});

test('canonical JSON codec 拒绝重复 / 缺失 / 未知字段、重复 map key 与非 canonical 拼写', () => {
  const pointType = {
    kind: 'struct',
    fields: [
      { name: 'x', type: { type: 'float64' } },
      { name: 'y', type: { type: 'optional', item: { type: 'uint64' } } },
    ],
  };

  assert.throws(() => encodeOfslCanonicalJson(pointType, { x: 1 }), /missing required field y/);
  assert.throws(() => encodeOfslCanonicalJson(pointType, { x: 1, y: null, z: 2 }), /unknown field z/);
  assert.throws(() => decodeOfslCanonicalJson(pointType, '{"x":1,"x":2,"y":null}'), /duplicate object key x/);
  assert.throws(() => decodeOfslCanonicalJson({ type: 'map', key: { type: 'string' }, value: { type: 'uint64' } }, '{"a":"1","a":"2"}'), /duplicate object key a/);
  assert.throws(() => decodeOfslCanonicalJson(pointType, '{"x":1}'), /missing required field y/);
  const decoded = decodeOfslCanonicalJson(pointType, '{"x":1,"y":null,"z":{"future":true}}');
  assert.equal(decoded.x, 1);
  assert.equal(decoded.y, null);
  assert.equal(Object.hasOwn(decoded, 'z'), false);
  assert.throws(() => decodeOfslCanonicalJson(pointType, '{"x":"bad","y":null,"z":2}'), /number value expected/);
  assert.throws(() => decodeOfslCanonicalJson(pointType, '{"x":1,"y":null,"z":1.0}'), /non-canonical JSON/);
  assert.throws(() => decodeOfslCanonicalJson({ type: 'map', key: { type: 'string' }, value: { type: 'uint64' } }, '{"é":"2","a":"1"}'), /non-canonical JSON/);
  assert.throws(() => decodeOfslCanonicalJson({ type: 'float64' }, '1.0'), /non-canonical JSON/);
  assert.throws(() => decodeOfslCanonicalJson({ type: 'float64' }, '1e0'), /non-canonical JSON/);
  assert.throws(() => encodeOfslCanonicalJson({ type: 'string' }, 'x\u0000y'), /must not contain NUL/);
  assert.throws(() => decodeOfslCanonicalJson({ type: 'string' }, '"x\\u0000y"'), /must not contain NUL/);
});

test('canonical JSON map key 拒绝非法文本并安全往返 __proto__', () => {
  const mapType = { type: 'map', key: { type: 'string' }, value: { type: 'uint64' } };

  assert.throws(() => encodeOfslCanonicalJson(mapType, new Map([['a\u0000b', 1n]])), /must not contain NUL/);
  assert.throws(() => decodeOfslCanonicalJson(mapType, '{"a\\u0000b":"1"}'), /must not contain NUL/);
  assert.throws(() => encodeOfslCanonicalJson(mapType, new Map([['\ud800', 1n]])), /well-formed UTF-16/);
  assert.throws(() => decodeOfslCanonicalJson(mapType, '{"\\ud800":"1"}'), /well-formed UTF-16/);
  assert.throws(() => encodeOfslCanonicalJson(mapType, new Map([['\udc00', 1n]])), /well-formed UTF-16/);
  assert.throws(() => decodeOfslCanonicalJson(mapType, '{"\\udc00":"1"}'), /well-formed UTF-16/);

  const encoded = encodeOfslCanonicalJson(mapType, new Map([['__proto__', 1n], ['😀', 2n]]));
  assert.equal(encoded, '{"__proto__":"1","😀":"2"}');
  const decoded = decodeOfslCanonicalJson(mapType, encoded);
  assert.equal(Object.getPrototypeOf(decoded), null);
  assert.equal(Object.hasOwn(decoded, '__proto__'), true);
  assert.equal(decoded.__proto__, 1n);
  assert.equal(decoded['😀'], 2n);
});

test('canonical JSON codec 严格校验 bytes 与 int64 / uint64 wire', () => {
  assert.equal(encodeOfslCanonicalJson({ type: 'bytes' }, new Uint8Array()), '""');
  assert.deepEqual([...decodeOfslCanonicalJson({ type: 'bytes' }, '"AAE="')], [0, 1]);
  assert.throws(() => decodeOfslCanonicalJson({ type: 'bytes' }, '"AAE"'), /canonical Base64/);
  assert.throws(() => decodeOfslCanonicalJson({ type: 'bytes' }, '"AA-_"'), /canonical Base64/);
  assert.throws(() => decodeOfslCanonicalJson({ type: 'int64' }, '"-0"'), /canonical int64/);
  assert.throws(() => decodeOfslCanonicalJson({ type: 'int64' }, '1'), /int64 JSON string/);
  assert.throws(() => decodeOfslCanonicalJson({ type: 'uint64' }, '"18446744073709551616"'), /uint64 range/);
  assert.equal(decodeOfslCanonicalJson({ type: 'uint64' }, '"18446744073709551615"'), 18446744073709551615n);
});

test('canonical JSON codec 固住 JS runtime float spelling 切片、-0 输出 0 且非有限值 fail-fast', () => {
  assert.equal(encodeOfslCanonicalJson({ type: 'float64' }, -0), '0');
  assert.equal(encodeOfslCanonicalJson({ type: 'float64' }, 1), '1');
  assert.equal(encodeOfslCanonicalJson({ type: 'float32' }, Math.fround(1)), '1');
  assert.equal(encodeOfslCanonicalJson({ type: 'float32' }, Math.fround(1.3)), '1.3');
  assert.equal(encodeOfslCanonicalJson({ type: 'float32' }, Math.fround(1e-7)), '1e-7');
  assert.equal(encodeOfslCanonicalJson({ type: 'float64' }, 1e21), '1e+21');
  assert.throws(() => decodeOfslCanonicalJson({ type: 'float32' }, '1.2999999523162842'), /non-canonical JSON/);
  assert.throws(() => encodeOfslCanonicalJson({ type: 'float64' }, Number.NaN), /finite float/);
  assert.throws(() => encodeOfslCanonicalJson({ type: 'float64' }, Number.POSITIVE_INFINITY), /finite float/);
});

test('canonical JSON codec 通过共享 oracle 向量覆盖六语言后续 codec 基线', () => {
  const options = { types: canonicalJsonOracle.types };

  for (const vector of canonicalJsonOracle.positive) {
    const value = materializeOracleValue(vector.value);
    assert.equal(
      encodeOfslCanonicalJson(vector.type, value, options),
      vector.expectedJson,
      vector.id,
    );
    assert.equal(
      encodeOfslCanonicalJson(
        vector.type,
        decodeOfslCanonicalJson(vector.type, vector.expectedJson, options),
        options,
      ),
      vector.expectedJson,
      vector.id,
    );
  }

  for (const vector of canonicalJsonOracle.negative) {
    const error = new RegExp(vector.error);
    if (vector.operation === 'decode') {
      assert.throws(() => decodeOfslCanonicalJson(vector.type, vector.json, options), error, vector.id);
    } else {
      assert.throws(
        () => encodeOfslCanonicalJson(vector.type, materializeOracleValue(vector.value), options),
        error,
        vector.id,
      );
    }
  }
});

test('canonical JSON float oracle 固住 JS runtime 最小 B1 切片并保留完整 Ryu 边界', () => {
  assertCanonicalFloatOracle({
    oracle: canonicalJsonOracle,
    materialize: materializeOracleValue,
    encode: (type, value) => encodeOfslCanonicalJson(type, value, { types: canonicalJsonOracle.types }),
    decode: (type, json) => decodeOfslCanonicalJson(type, json, { types: canonicalJsonOracle.types }),
  });
});
