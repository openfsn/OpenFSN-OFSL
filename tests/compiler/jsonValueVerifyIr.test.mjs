import assert from 'node:assert/strict';
import test from 'node:test';

import { verifyIr } from '../../scripts/compiler/lib/verify-ir.mjs';

test('VerifyIR v2 将 json_value 视为内置 typeRef，而不是未知 named type', () => {
  const failures = [];
  verifyIr({
    module: 'fixture',
    contract: { kind: 'module', globalSymbols: [], capabilities: [], globalErrors: [] },
    types: {},
    errors: { values: [] },
    services: {
      Fixture: {
        lifecycle: { create: false, destroy: false },
        functions: {
          echo: {
            params: [{ name: 'payload', type: { type: 'json_value' } }],
            returns: { type: 'json_value' },
            errors: [],
            action: 'add',
            exposure: 'internal',
            attributes: { async: false, requires: [], thread_safe: true },
          },
        },
      },
    },
    encoding: { composite: 'utf8_json' },
  }, { functions: [] }, failures, 'v2');

  assert.equal(failures.some((failure) => failure.includes('unknown type json_value')), false, failures.join(' | '));
});
