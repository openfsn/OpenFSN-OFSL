import assert from 'node:assert/strict';

// 验证当前 JS runtime 浮点 canonical 切片，同时保留完整 Ryu/B1 尚未关闭的边界。
export function assertCanonicalFloatOracle({ oracle, encode, decode, materialize }) {
  assert.equal(oracle.floatOracle?.status, 'partial-js-runtime-oracle');
  assert.match(oracle.floatOracle?.boundary ?? '', /Full B1 remains pending/);

  const positives = new Map(oracle.positive.map((vector) => [vector.id, vector]));
  const negatives = new Map(oracle.negative.map((vector) => [vector.id, vector]));

  for (const id of oracle.floatOracle.positiveIds) {
    const vector = positives.get(id);
    assert.ok(vector, `missing positive float oracle vector ${id}`);
    const value = materialize(vector.value);
    const actual = encode(vector.type, value);
    assert.equal(actual, vector.expectedJson, id);
    assert.equal(encode(vector.type, decode(vector.type, vector.expectedJson)), vector.expectedJson, id);
    assert.equal(JSON.stringify(JSON.parse(vector.expectedJson)), vector.expectedJson, id);
    assertFloatRoundTrip(vector.type, vector.expectedJson, value, id);
  }

  for (const id of oracle.floatOracle.negativeIds) {
    const vector = negatives.get(id);
    assert.ok(vector, `missing negative float oracle vector ${id}`);
    const error = new RegExp(vector.error);
    if (vector.operation === 'decode') {
      assert.throws(() => decode(vector.type, vector.json), error, id);
    } else {
      assert.throws(() => encode(vector.type, materialize(vector.value)), error, id);
    }
  }
}

function assertFloatRoundTrip(typeRef, expectedJson, value, id) {
  const parsed = JSON.parse(expectedJson);
  if (typeRef.type === 'float32') {
    assert.equal(Math.fround(parsed), Math.fround(value), `${id}: float32 round-trip`);
    return;
  }
  if (typeRef.type === 'float64') {
    if (Object.is(value, -0)) {
      assert.equal(parsed, 0, `${id}: -0 canonicalizes to 0`);
      return;
    }
    assert.equal(parsed, value, `${id}: float64 round-trip`);
  }
}
