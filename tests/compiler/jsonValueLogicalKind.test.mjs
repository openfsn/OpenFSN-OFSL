import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { resolveTypes } from '../../scripts/compiler/lib/resolve-types.mjs';
import { resolveTypeProfile } from '../../scripts/compiler/lib/type-registry.mjs';

const repoUrl = new URL('../../', import.meta.url);

test('v2 Compiler 必须把 JsonValue 归一为显式 json_value logical kind', () => {
  const profile = resolveTypeProfile('v2');
  assert.equal(profile.typeRefKinds.includes('json_value'), true);
  for (const schemaPath of ['ofsl/schema/ir.v2.schema.json', 'ofsl/schema/idl.v2.schema.json']) {
    const schema = JSON.parse(readFileSync(new URL(schemaPath, repoUrl), 'utf8'));
    assert.equal(
      schema.$defs.typeRef.oneOf.some((branch) => branch?.properties?.type?.const === 'json_value'),
      true,
      `${schemaPath} 必须接受 json_value typeRef`,
    );
  }

  const failures = [];
  const semanticModel = {
    module: 'json-value-probe',
    types: [],
    errors: [],
    functions: [{
      name: 'echo',
      params: [{ name: 'payload', type: 'JsonValue' }],
      returns: 'JsonValue',
    }],
  };

  const resolved = resolveTypes(semanticModel, failures, 'v2');

  assert.deepEqual(failures, []);
  assert.deepEqual(resolved.functions[0].params[0].type, { type: 'json_value' });
  assert.deepEqual(resolved.functions[0].returns, { type: 'json_value' });
});
