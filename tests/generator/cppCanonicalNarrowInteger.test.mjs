import assert from 'node:assert/strict';
import test from 'node:test';

import { buildCppCanonicalJsonAdapter } from '../../scripts/generator/lib/emit-context-cpp-canonical-json.mjs';
import { buildV2CppCanonicalSupport } from '../../scripts/generator/lib/emit-context-sdk-v2-methods.mjs';

test('C++ canonical JSON adapter 对窄整数执行精确有界 lowering', () => {
  const functions = [{
    name: 'resolve',
    generatedCoreAnchor: 'ofsl::network_dns::resolve',
    cAbi: {
      params: [{
        abiKind: 'utf8_json',
        cName: 'options',
        name: 'options',
        logicalType: { type: 'DNSResolveOptions' },
      }],
      returns: { abiKind: 'void', logicalType: { type: 'void' } },
    },
  }];
  const types = {
    DNSResolveOptions: {
      kind: 'struct',
      fields: [
        { name: 'maxResults', type: { type: 'uint16' } },
        { name: 'priority', type: { type: 'int16' } },
      ],
    },
  };

  const adapter = buildCppCanonicalJsonAdapter({ functions, types });
  assert.match(adapter.descriptors, /kCanonicalJsonUInt32Descriptor/);
  assert.match(adapter.descriptors, /kCanonicalJsonInt32Descriptor/);
  assert.match(adapter.lowering, /numeric_limits<decltype\(result\.maxResults\)>::max/);
  assert.match(adapter.lowering, /numeric_limits<decltype\(result\.priority\)>::min/);
  assert.match(adapter.lowering, /numeric_limits<[^>]+>::max/);
  assert.match(adapter.lowering, /canonical JSON unsigned integer exceeds target range/);
  assert.match(adapter.lowering, /canonical JSON signed integer exceeds target range/);
});

test('C++ canonical JSON adapter 解引用 private named primitive alias，并保持 bytes 与窄整数 carrier', () => {
  const functions = [{
    name: 'read',
    generatedCoreAnchor: 'ofsl::network_udp::read',
    cAbi: {
      params: [{
        abiKind: 'utf8_json',
        cName: 'datagram',
        name: 'datagram',
        logicalType: { type: 'UDPDatagram' },
      }, {
        abiKind: 'bytes',
        cName: 'raw_payload',
        name: 'rawPayload',
        logicalType: { type: 'NetworkBytesWire' },
      }],
      returns: { abiKind: 'void', logicalType: { type: 'void' } },
    },
  }];
  const types = {
    NetworkBytesWire: {
      kind: 'alias',
      target: { type: 'bytes' },
      carrier: { type: 'bytes' },
      exposure: 'internal',
    },
    RetryCountWire: {
      kind: 'alias',
      target: { type: 'uint16' },
      carrier: { type: 'uint16' },
      exposure: 'internal',
    },
    UDPDatagram: {
      kind: 'struct',
      fields: [
        { name: 'payload', type: { type: 'NetworkBytesWire' } },
        { name: 'retries', type: { type: 'RetryCountWire' } },
      ],
    },
  };

  const adapter = buildCppCanonicalJsonAdapter({ functions, types });
  assert.match(adapter.descriptors, /kCanonicalJsonBytesDescriptor/);
  assert.match(adapter.descriptors, /kCanonicalJsonUInt32Descriptor/);
  assert.match(adapter.lowering, /result\.payload[\s\S]*\.bytesValue/);
  assert.match(adapter.lowering, /result\.retries[\s\S]*numeric_limits<decltype\(result\.retries\)>::max/);
  assert.equal(functions[0].cAbi.params[1].cppCanonicalJson, undefined,
    'direct named bytes alias 必须继续走 raw pointer+length，不得进入 JSON adapter');
  assert.doesNotMatch(`${adapter.descriptors}\n${adapter.lowering}\n${adapter.bridges}`, /Base64|base64/);
});

test('重复 composite signature 必须复用已声明 descriptor 名称', () => {
  const functions = [{
    name: 'inspect',
    generatedCoreAnchor: 'ofsl::fixture::inspect',
    cAbi: {
      params: [{
        abiKind: 'utf8_json',
        cName: 'input',
        name: 'input',
        logicalType: { type: 'DuplicateArrays' },
      }],
      returns: { abiKind: 'void', logicalType: { type: 'void' } },
    },
  }];
  const types = {
    DuplicateArrays: {
      kind: 'struct',
      fields: [
        { name: 'first', type: { type: 'array', items: { type: 'string' } } },
        { name: 'second', type: { type: 'array', items: { type: 'string' } } },
      ],
    },
  };

  const descriptors = buildCppCanonicalJsonAdapter({ functions, types }).descriptors;
  const definitions = new Set([...descriptors.matchAll(/\b(k[A-Za-z0-9]+CanonicalJsonDescriptor)\s*\{/g)]
    .map((match) => match[1]));
  const references = [...descriptors.matchAll(/&\b(k[A-Za-z0-9]+CanonicalJsonDescriptor)\b/g)]
    .map((match) => match[1]);

  assert.ok(references.length >= 2);
  assert.ok(references.every((name) => definitions.has(name)), `存在未声明 descriptor：${references.filter((name) => !definitions.has(name)).join(', ')}`);
});

test('C++ SDK canonical support 必须将窄整数 logical type 映射到 std 固定宽度类型', () => {
  const support = buildV2CppCanonicalSupport({
    moduleName: 'fixture',
    serviceName: 'Fixture',
    idl: { services: { Fixture: { functions: {} } } },
    namedTypeModels: {
      PortValue: {
        name: 'PortValue',
        kind: 'struct',
        publicOwner: 'fixture.PortValue',
        fields: [
          { name: 'signedValue', logicalType: { type: 'int16' } },
          { name: 'port', logicalType: { type: 'uint16' } },
        ],
      },
    },
  });

  assert.match(support, /fromCanonical<std::int16_t>/);
  assert.match(support, /fromCanonical<std::uint16_t>/);
  assert.match(support, /CanonicalTraits<std::int16_t>/);
  assert.match(support, /CanonicalTraits<std::uint16_t>/);
  assert.doesNotMatch(support, /fromCanonical<(?:u?int8|u?int16)>/);
});

test('optional logical type 必须兼容 optional storage 与有默认值的直接 storage', () => {
  const functions = [{
    name: 'resolve',
    generatedCoreAnchor: 'ofsl::fixture::resolve',
    cAbi: {
      params: [{
        abiKind: 'utf8_json',
        cName: 'options',
        name: 'options',
        logicalType: { type: 'Options' },
      }],
      returns: { abiKind: 'void', logicalType: { type: 'void' } },
    },
  }];
  const types = {
    Options: {
      kind: 'struct',
      fields: [{ name: 'maxResults', type: { type: 'optional', item: { type: 'uint16' } } }],
    },
  };

  const adapter = buildCppCanonicalJsonAdapter({ functions, types });
  const generated = `${adapter.aliases}\n${adapter.lowering}`;
  assert.match(generated, /GeneratedCanonicalOptionalStorageTraits/);
  assert.match(generated, /generatedCanonicalLowerOptional<decltype\(result\.maxResults\)>/);
  assert.match(generated, /generatedCanonicalRaiseOptional\(input\.maxResults/);
  assert.doesNotMatch(generated, /decltype\(result\.maxResults\)::value_type/);
});

test('optional bytes lowering 必须显式构造目标 vector 类型', () => {
  const functions = [{
    name: 'read',
    generatedCoreAnchor: 'ofsl::platform::clipboardReadBytes',
    cAbi: {
      params: [{
        abiKind: 'utf8_json',
        cName: 'result',
        name: 'result',
        logicalType: { type: 'ClipboardBytesResult' },
      }],
      returns: { abiKind: 'void', logicalType: { type: 'void' } },
    },
  }];
  const types = {
    ClipboardBytesResult: {
      kind: 'struct',
      fields: [{ name: 'data', type: { type: 'optional', item: { type: 'bytes' } } }],
    },
  };

  const adapter = buildCppCanonicalJsonAdapter({ functions, types });
  assert.match(adapter.lowering,
    /return typename GeneratedCanonicalOptionalStorageTraits<decltype\(result\.data\)>::value_type\{decoded\.bytesValue\.begin\(\), decoded\.bytesValue\.end\(\)\};/u);
  assert.doesNotMatch(adapter.lowering, /return \{decoded\.bytesValue\.begin\(\), decoded\.bytesValue\.end\(\)\};/u);
});
