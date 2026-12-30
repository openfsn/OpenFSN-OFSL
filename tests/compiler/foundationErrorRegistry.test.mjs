import assert from 'node:assert/strict';
import { test } from 'node:test';

import { projectFoundationGlobalErrors } from '../../scripts/compiler/lib/foundation-error-registry.mjs';

const foundationErrors = [
  { code: 0, message: 'ok', name: 'OFSN_OK' },
  { code: -2, message: 'invalid argument', name: 'OFSN_ERR_INVALID_ARG' },
];

test('Foundation DSL 错误描述机械投影 registry.global，保留非契约治理字段', () => {
  const registry = {
    $schema: '../schema/error-registry.v1.schema.json',
    registryVersion: '1.0.0',
    global: [{ name: 'STALE', code: -77, message: 'stale' }],
    modules: { crypto: { base: 1000, range: [-1000, -1999] } },
    reserved: [{ name: 'OFSN_RESERVED', code: -10, message: 'reserved', status: 'proposed' }],
  };

  assert.deepEqual(projectFoundationGlobalErrors(registry, foundationErrors), {
    ...registry,
    global: [
      { name: 'OFSN_OK', code: 0, message: 'ok' },
      { name: 'OFSN_ERR_INVALID_ARG', code: -2, message: 'invalid argument' },
    ],
  });
});

test('Foundation globalErrors 非数组时必须 fail-closed', () => {
  assert.throws(() => projectFoundationGlobalErrors({ global: [] }, null), /globalErrors/);
});
