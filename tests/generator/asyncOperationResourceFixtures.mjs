// 异步资源操作生成测试夹具辅助：提供闭合入参 IDL、resource owner IDL 与 operation 模型构造。
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildOperationModel } from '../../scripts/generator/lib/operation-model.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

export function strictAsyncFixture() {
  const struct = (name, fields) => ({
    action: 'add', exposure: 'value_type', kind: 'struct',
    publicOwner: `nested_core_fixture.${name}`, rejectUnknownFields: true, fields,
  });
  return {
    encoding: { composite: 'utf8_json' }, errors: { values: [] }, idlVersion: '2.1.0',
    module: 'nested_core_fixture', namespace: 'ofsl.nested_core_fixture', permissionDefinitions: [],
    types: {
      Empty: struct('Empty', []),
      Leaf: struct('Leaf', [
        { name: 'id', type: { type: 'int64' } },
        { name: 'payload', type: { type: 'bytes' } },
        { name: 'value', type: { type: 'int32' } },
      ]),
      Envelope: struct('Envelope', [
        { name: 'empty', type: { type: 'Empty' } },
        { name: 'items', type: { type: 'array', items: { type: 'Leaf' } } },
        { name: 'note', type: { type: 'optional', item: { type: 'string' } } },
      ]),
    },
    services: { Inspector: { functions: { inspect: {
      action: 'add', attributes: { async: true, canonical_input_max_bytes: 256, requires: { all: [] }, thread_safe: true },
      cSymbol: 'ofsn_nested_info', errors: [], exposure: 'portable_api',
      generatedCoreAnchor: 'ofsl::nested_core_fixture::inspect',
      params: [{ name: 'options', type: { type: 'optional', item: { type: 'Envelope' } } }],
      publicMethod: 'inspect', publicOwner: 'nested_core_fixture.Inspector',
      publicSubject: 'nested', publicVerb: 'info', returns: { type: 'void' },
    } } } },
  };
}

export function resourceOwnerFixtureIdl(fixture) {
  const idl = JSON.parse(readFileSync(resolve(repoRoot, 'ofsl', 'idl', fixture.moduleName, `${fixture.moduleName}.json`), 'utf8'));
  const service = idl.services[fixture.serviceName];
  const functionNames = [fixture.factoryMethod, ...(fixture.additionalMethods ?? []), 'dispose'];
  // WHY：此 fixture 只验 resource owner；async lifecycle 由单函数 V2 fixture 覆盖，避免把整份 IDL 的真实符号碰撞带入本测试。
  service.functions = Object.fromEntries(functionNames.map((name) => {
    const fn = service.functions[name];
    return [name, { ...fn, attributes: { ...fn.attributes, async: false } }];
  }));
  return idl;
}

export function resourceOperationModel() {
  return buildOperationModel({
    moduleName: 'network_tcp',
    functionName: 'connect',
    cSymbol: 'ofsn_tcp_connect',
    resultKind: 'resource',
    publicOwner: 'network_tcp.TCP',
    generatedCoreAnchor: 'ofsl::network_tcp::connect',
    resourceCType: 'ofsn_tcp_socket_t',
    resourceDestroySymbol: 'ofsn_tcp_socket_destroy',
    resourceName: 'TCPSocketRef',
  });
}

export function resourceCAbi() {
  return {
    cName: 'ofsn_tcp_connect',
    requiresAuth: false,
    requires: [],
    params: [],
    explicitOutParams: [],
    returns: {
      abiKind: 'resource',
      resourceName: 'TCPSocket',
      cDecls: ['ofsn_tcp_socket_t** out_handle'],
      publicTypes: { ts: 'TCPSocket', cpp: 'TCPSocket' },
    },
  };
}
