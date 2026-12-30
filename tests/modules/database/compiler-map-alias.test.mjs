import assert from 'node:assert/strict';
import { test } from 'node:test';

import { compileSourceUnitsInMemory } from '../../../scripts/compiler/compile-dsl.mjs';
import { verifyIr } from '../../../scripts/compiler/lib/verify-ir.mjs';

test('Record<string, DatabaseValue> 命名 alias 在 IR/IDL 中保留 map target/carrier 并通过 VerifyIR', () => {
  const databasePath = 'ofsl/dsl/modules/database/database.ofsl.ts';
  const { ir, idl } = compileSourceUnitsInMemory([databasePath], { profile: 'v2' })[0];

  const expectedMapType = {
    type: 'map',
    key: { type: 'string' },
    value: { type: 'DatabaseValue' },
  };
  assert.deepEqual(ir.types.Parameters.target, expectedMapType);
  assert.deepEqual(ir.types.Parameters.carrier, expectedMapType);
  assert.deepEqual(idl.types.Parameters.target, expectedMapType);
  assert.deepEqual(idl.types.Parameters.carrier, expectedMapType);

  const validFailures = [];
  verifyIr(ir, null, validFailures, 'v2');
  assert.deepEqual(validFailures, [], validFailures.join('\n'));

  const invalidIr = structuredClone(ir);
  invalidIr.types.Parameters.carrier.key.type = 'uint8';
  const invalidFailures = [];
  verifyIr(invalidIr, null, invalidFailures, 'v2');
  assert.ok(invalidFailures.some((failure) => failure.includes('types.Parameters.carrier.key must be exactly { type: "string" }')),
    invalidFailures.join('\n'));
});
