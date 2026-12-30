// WHY：嵌套 named struct 必须按 Core 实际字段类型实例化，不能制造第二套同名类型别名。
import assert from 'node:assert/strict';
import test from 'node:test';

import { buildCppCanonicalJsonAdapter } from '../../scripts/generator/lib/emit-context-cpp-canonical-json.mjs';

test('CanonicalJsonValue typed encoder 按 Core anchor 的命名 struct 参数和返回 descriptor 发射且无重复', () => {
  const functions = [
    {
      name: 'update',
      isAsyncOperation: true,
      generatedCoreAnchor: 'ofsl::database::update',
      attributes: { canonical_input_max_bytes: 4096 },
      cAbi: {
        params: [{ abiKind: 'utf8_json', cName: 'id', name: 'id', logicalType: { type: 'EntityId' } }],
        returns: { abiKind: 'utf8_json', logicalType: { type: 'MutationResult' } },
      },
    },
    ...['EntityMutationResult', 'BatchResult', 'DatabaseInfo', 'CapabilitySet', 'TransactionResult']
      .map((name) => ({
        name,
        isAsyncOperation: true,
        generatedCoreAnchor: `ofsl::database::${name}`,
        cAbi: { params: [], returns: { abiKind: 'utf8_json', logicalType: { type: name } } },
      })),
  ];
  const types = {
    DatabaseValue: {
      kind: 'struct',
      rejectUnknownFields: true,
      fields: [{ name: 'int64Value', type: { type: 'optional', item: { type: 'int64' } } }],
    },
    EntityId: {
      kind: 'struct',
      rejectUnknownFields: true,
      fields: [{ name: 'key', type: { type: 'map', key: { type: 'string' }, value: { type: 'DatabaseValue' } } }],
    },
    MutationResult: {
      kind: 'struct',
      fields: [
        { name: 'outcome', type: { type: 'uint32' } },
        { name: 'affectedRows', type: { type: 'optional', item: { type: 'uint64' } } },
      ],
    },
    EntityMutationResult: {
      kind: 'struct',
      fields: [
        { name: 'outcome', type: { type: 'uint32' } },
        { name: 'affectedRows', type: { type: 'optional', item: { type: 'uint64' } } },
        { name: 'id', type: { type: 'optional', item: { type: 'EntityId' } } },
      ],
    },
    BatchResult: {
      kind: 'struct',
      fields: [
        { name: 'outcome', type: { type: 'uint32' } },
        { name: 'affectedRows', type: { type: 'optional', item: { type: 'uint64' } } },
        { name: 'items', type: { type: 'optional', item: { type: 'array', items: { type: 'EntityMutationResult' } } } },
      ],
    },
    DatabaseInfo: { kind: 'struct', fields: [{ name: 'count', type: { type: 'uint64' } }] },
    CapabilitySet: { kind: 'struct', fields: [{ name: 'enabled', type: { type: 'bool' } }] },
    TransactionResult: { kind: 'struct', fields: [{ name: 'state', type: { type: 'uint32' } }] },
  };

  const adapter = buildCppCanonicalJsonAdapter({ functions, validationFunctions: functions, types });
  const valueEncoderNames = [...adapter.bridges.matchAll(
    /ofsn_status_t generatedCanonicalEncode(\w+)\(\s*const ofsl::ofstd::CanonicalJsonValue& input,/g,
  )].map((match) => match[1]).sort();
  assert.deepEqual(valueEncoderNames, [
    'BatchResult', 'CapabilitySet', 'DatabaseInfo', 'EntityId', 'EntityMutationResult',
    'MutationResult', 'TransactionResult',
  ], '参数和返回 descriptor 各只生成一个同名 CanonicalJsonValue encoder，并保留现有三项');
  assert.match(adapter.descriptors, /kCanonicalJsonUInt64Descriptor/,
    '返回值中的 uint64 必须沿正式 descriptor 精确编码');
});

test('C++ canonical adapter 仅为直接边界发射 bridge，并以模板承接嵌套 Core 类型', () => {
  const adapter = buildCppCanonicalJsonAdapter({
    functions: [{
      generatedCoreAnchor: 'ofsl::fixture::inspect',
      cAbi: {
        params: [],
        returns: {
          abiKind: 'utf8_json',
          logicalType: { type: 'Envelope' },
        },
      },
    }],
    types: {
      Leaf: {
        kind: 'struct',
        fields: [{ name: 'value', type: { type: 'uint64' } }],
      },
      Envelope: {
        kind: 'struct',
        fields: [{
          name: 'items',
          type: { item: { items: { type: 'Leaf' }, type: 'array' }, type: 'optional' },
        }],
      },
    },
  });

  assert.match(adapter.lowering, /template <typename Target>\ninline Target lowerLeafCanonicalValue/);
  assert.match(adapter.lowering, /lowerLeafCanonicalValue<typename [^\n]+::value_type>/);
  assert.match(adapter.bridges, /generatedCanonicalEncodeEnvelope/);
  assert.doesNotMatch(adapter.bridges, /generatedCanonicalEncodeLeaf/);
});
