import { legacyV2Profile } from './permissionTestSupport.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { canonicalizeIr } from '../../scripts/compiler/lib/canonicalize-ir.mjs';
import { emitIdl } from '../../scripts/compiler/lib/emit-idl.mjs';
import { emitIr } from '../../scripts/compiler/lib/emit-ir.mjs';
import { parseSource } from '../../scripts/compiler/lib/parse-source.mjs';
import { buildSemanticModel } from '../../scripts/compiler/lib/build-semantic-model.mjs';
import { resolveTypes } from '../../scripts/compiler/lib/resolve-types.mjs';
import { verifyIr } from '../../scripts/compiler/lib/verify-ir.mjs';
import { validateJsonAgainstSchema } from '../../scripts/lib/ofsl-contract-utils.mjs';
import { readFileSync } from 'node:fs';

const networkSourcePath = 'ofsl/dsl/modules/network_capability/network_capability.ofsl.ts';

function compile(source, sourcePath = networkSourcePath, profile = legacyV2Profile) {
  const failures = [];
  const parsed = parseSource(source, sourcePath, failures);
  const semantic = buildSemanticModel(parsed, failures);
  const resolved = resolveTypes(semantic, failures, profile);
  const ir = canonicalizeIr(emitIr(resolved, profile));
  verifyIr(ir, resolved, failures, profile);
  const idl = emitIdl(ir, failures, profile);
  return { failures, semantic, resolved, ir, idl };
}

function compileFile(sourcePath) {
  return compile(readFileSync(sourcePath, 'utf8'), sourcePath, 'v2');
}

function networkSource(permission = 'network.capability.read') {
  return `/**
 * @ofsl.file.module ofsl.network_capability
 * @ofsl.file.idlModule network_capability
 * @ofsl.file.version 2.0.0
 */
/** @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner network_capability.NetworkBytes
 */
export type NetworkBytes = bytes;

export default abstract class NetworkCapability {
  /**
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner network_capability.Network
   * @ofsl.public_subject network_capability
   * @ofsl.public_verb info
   * @ofsl.c_symbol ofsn_network_capability_info
   * @ofsl.public_method info
   * @ofsl.requires ${permission}
   * @ofsl.thread_safe true
   */
  abstract info(): NetworkBytes;
}
`;
}

function networkDnsSource(permission = 'network.dns.resolve') {
  return networkSource(permission)
    .replaceAll('ofsl.network_capability', 'ofsl.network_dns')
    .replaceAll('network_capability', 'network_dns')
    .replaceAll('NetworkCapability', 'NetworkDns')
    .replaceAll('NetworkBytes', 'DnsResult')
    .replaceAll('ofsn_network_dns_info', 'ofsn_network_dns_resolve')
    .replaceAll(' info()', ' resolve()')
    .replaceAll(' info\n', ' resolve\n');
}

test('v2 受限 primitive alias 保留逻辑名称并声明 direct bytes carrier', () => {
  const result = compile(networkSource());
  assert.deepEqual(result.failures, []);
  assert.deepEqual(result.ir.types.NetworkBytes, {
    kind: 'alias',
    target: { type: 'bytes' },
    carrier: { type: 'bytes' },
    action: 'add',
    exposure: 'value_type',
    publicOwner: 'network_capability.NetworkBytes',
  });
  assert.deepEqual(result.ir.services.NetworkCapability.functions.info.returns, { type: 'NetworkBytes' });
  assert.deepEqual(result.idl.types.NetworkBytes, result.ir.types.NetworkBytes);
  assert.deepEqual(result.idl.services.NetworkCapability.functions.info.returns, { type: 'NetworkBytes' });

  const irSchema = JSON.parse(readFileSync('ofsl/schema/ir.v2.schema.json', 'utf8'));
  const idlSchema = JSON.parse(readFileSync('ofsl/schema/idl.v2.schema.json', 'utf8'));
  assert.deepEqual(validateJsonAgainstSchema(result.ir, irSchema), []);
  assert.deepEqual(validateJsonAgainstSchema(result.idl, idlSchema), []);
});

test('v2 Network capability 只允许 canonical read permission', () => {
  assert.deepEqual(compile(networkSource('network.capability.read')).failures, []);
  assert.ok(compile(networkSource('network.capability.info')).failures.some((item) => item.includes('@ofsl.requires')));
  assert.ok(compile(networkSource('crypto.capability.read')).failures.some((item) => item.includes('@ofsl.requires')));
});

test('live Network HTTP DSL 必须投影 execute、internal Wire carrier 与公开 HTTPVersion', () => {
  const sourcePath = 'ofsl/dsl/modules/network_http/network_http.ofsl.ts';
  const result = compileFile(sourcePath);
  assert.deepEqual(result.failures, []);

  const execute = result.ir.services.NetworkHttp.functions.execute;
  assert.equal(execute.cSymbol, 'ofsn_http_execute');
  assert.equal(execute.publicVerb, 'execute');
  assert.equal(execute.generatedCoreAnchor, 'ofsl::network_http::execute');
  assert.equal(execute.attributes.async, true);
  assert.deepEqual(execute.attributes.requires.all, ['network.http.execute']);
  assert.deepEqual(execute.params.map((param) => param.name), ['request', 'requestBody', 'options']);
  assert.deepEqual(execute.params[1].type, { type: 'NetworkBytesWire' });
  assert.deepEqual(execute.returns, { type: 'HTTPResponse' });
  assert.deepEqual(result.ir.types.HTTPResponse.fields, [
    { name: 'head', type: { type: 'HTTPResponseHead' } },
    { name: 'body', type: { type: 'NetworkBytesWire' } },
  ]);

  for (const typeName of [
    'NetworkProviderModeWire',
    'NetworkTransportSemanticsWire',
    'NetworkHeaderWire',
    'NetworkHeadersWire',
    'NetworkOperationOptionsWire',
    'NetworkProviderIdentityWire',
    'NetworkBytesWire',
  ]) {
    assert.equal(result.ir.types[typeName].exposure, 'internal', `${typeName} 必须保持 unit-local internal carrier`);
  }
  assert.equal(result.ir.types.HTTPVersion.exposure, 'value_type');
  assert.equal(result.ir.types.HTTPVersion.publicOwner, 'network_http.HTTPVersion');
});

test('非 capability Network unit 的 Wire mirror 必须全部保持 internal', () => {
  for (const moduleName of ['network_dns', 'network_tcp', 'network_udp', 'network_http', 'network_websocket', 'network_server']) {
    const result = compileFile(`ofsl/dsl/modules/${moduleName}/${moduleName}.ofsl.ts`);
    assert.deepEqual(result.failures, []);
    for (const [typeName, typeDef] of Object.entries(result.ir.types)) {
      if (typeName.endsWith('Wire')) {
        assert.equal(typeDef.exposure, 'internal', `${moduleName}.${typeName} 必须保持 unit-local internal carrier`);
      }
    }
  }
});

test('v2 Network unit 只允许本 unit 的 operation permission', () => {
  assert.deepEqual(
    compile(networkDnsSource(), 'ofsl/dsl/modules/network_dns/network_dns.ofsl.ts').failures,
    [],
  );
  assert.ok(
    compile(
      networkDnsSource('network.capability.read'),
      'ofsl/dsl/modules/network_dns/network_dns.ofsl.ts',
    ).failures.some((item) => item.includes('@ofsl.requires')),
  );
  assert.ok(
    compile(
      networkDnsSource('network.dns.read'),
      'ofsl/dsl/modules/network_dns/network_dns.ofsl.ts',
    ).failures.some((item) => item.includes('@ofsl.requires')),
  );
});

test('VerifyIRPass 拒绝绕过 semantic model 注入的跨 unit permission', () => {
  const result = compile(
    networkDnsSource(),
    'ofsl/dsl/modules/network_dns/network_dns.ofsl.ts',
  );
  assert.deepEqual(result.failures, []);
  result.ir.services.NetworkDns.functions.resolve.attributes.requires = ['network.capability.read'];

  const failures = [];
  verifyIr(result.ir, result.resolved, failures, legacyV2Profile);
  assert.ok(failures.some((item) => item.includes('[VIR-023]') && item.includes('non-canonical permission')));
});

test('非 family module 的 permission 仍限制为自身模块前缀', () => {
  const source = networkSource('crypto.capability.read')
    .replaceAll('ofsl.network_capability', 'ofsl.crypto')
    .replaceAll('network_capability', 'crypto')
    .replaceAll('NetworkCapability', 'Crypto')
    .replaceAll('NetworkBytes', 'CryptoBytes')
    .replaceAll('ofsn_crypto_info', 'ofsn_crypto_info');
  const result = compile(source, 'ofsl/dsl/modules/crypto/crypto.ofsl.ts');
  assert.deepEqual(result.failures, []);
  const wrongFamily = compile(source.replace('crypto.capability.read', 'network.capability.read'), 'ofsl/dsl/modules/crypto/crypto.ofsl.ts');
  assert.ok(wrongFamily.failures.some((item) => item.includes('@ofsl.requires')));
});
