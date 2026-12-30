import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  buildCAbiParam,
  buildCAbiReturn,
  resolveAbiKind,
} from '../../scripts/generator/lib/emit-context.mjs';
import {
  buildLogicalType,
  buildNamedTypeModels,
  derivePublicTypes,
} from '../../scripts/generator/lib/logical-type-model.mjs';

const targets = ['ts', 'cpp_sdk'];
const types = {
  NetworkBytes: {
    kind: 'alias',
    target: { type: 'bytes' },
    carrier: { type: 'bytes' },
  },
  NetworkCount: {
    kind: 'alias',
    target: { type: 'uint32' },
    carrier: { type: 'uint32' },
  },
  NetworkEnvelope: {
    kind: 'struct',
    fields: [
      { name: 'data', type: { type: 'NetworkBytes' } },
    ],
  },
  NetworkKind: {
    kind: 'enum',
    values: [{ name: 'BINARY', value: 1 }],
  },
};

test('named bytes alias 直接 lowering 为 raw C buffer 与 canonical SDK bytes', () => {
  const failures = [];
  const common = { failures, sdkTargetIds: targets, types };
  const input = buildCAbiParam(
    { name: 'payload', type: { type: 'NetworkBytes' } },
    { ...common, position: 'params', path: 'params.payload' },
  );
  const output = buildCAbiReturn(
    { type: 'NetworkBytes' },
    { ...common, path: 'returns' },
  );

  assert.deepEqual(failures, []);
  assert.equal(resolveAbiKind({ type: 'NetworkBytes' }, { types }), 'bytes');
  assert.deepEqual(input.logicalType, { type: 'bytes' });
  assert.deepEqual(input.cDecls, ['const uint8_t* payload', 'uint64_t payload_len']);
  assert.deepEqual(output.cDecls, ['uint8_t* out_buf', 'uint64_t out_cap', 'uint64_t* out_len']);
  assert.deepEqual(input.publicTypes, {
    ts: 'Uint8Array',
    cpp_sdk: 'std::vector<std::uint8_t>',
  });
  assert.deepEqual(output.publicTypes, input.publicTypes);
});

test('named primitive alias 在 composite 内仍按 primitive public type 投影', () => {
  const failures = [];
  const models = buildNamedTypeModels(types, targets, failures, {
    cPrefix: 'ofsn_network',
    constantPrefix: 'OFSN_NETWORK',
  });

  assert.deepEqual(failures, []);
  assert.deepEqual(models.NetworkBytes.target, { type: 'bytes' });
  assert.deepEqual(models.NetworkBytes.carrier, { type: 'bytes' });
  assert.deepEqual(models.NetworkEnvelope.fields[0].logicalType, { type: 'bytes' });
  assert.deepEqual(models.NetworkEnvelope.fields[0].publicTypes, {
    ts: 'Uint8Array',
    cpp_sdk: 'std::vector<std::uint8_t>',
  });
  assert.deepEqual(
    derivePublicTypes({ type: 'NetworkBytes' }, types, targets),
    models.NetworkEnvelope.fields[0].publicTypes,
  );
  assert.deepEqual(
    derivePublicTypes({ type: 'NetworkBytes' }, models, targets),
    models.NetworkEnvelope.fields[0].publicTypes,
  );
});

test('named scalar alias 复用 primitive carrier，struct 与 enum 不受 alias lowering 影响', () => {
  const failures = [];
  const count = buildCAbiParam(
    { name: 'count', type: { type: 'NetworkCount' } },
    { failures, position: 'params', path: 'params.count', sdkTargetIds: targets, types },
  );

  assert.deepEqual(failures, []);
  assert.equal(resolveAbiKind({ type: 'NetworkCount' }, { types }), 'scalar');
  assert.deepEqual(count.cDecls, ['uint32_t count']);
  assert.deepEqual(count.publicTypes, { ts: 'number', cpp_sdk: 'std::uint32_t' });
  assert.equal(resolveAbiKind({ type: 'NetworkEnvelope' }, { types }), 'utf8_json');
  assert.equal(resolveAbiKind({ type: 'NetworkKind' }, { types }), 'scalar');
  assert.deepEqual(buildLogicalType({ type: 'NetworkEnvelope' }, { failures, types }), { type: 'NetworkEnvelope' });
});
