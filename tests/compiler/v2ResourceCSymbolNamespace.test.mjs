import { legacyV2Profile } from './permissionTestSupport.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';

import { buildSemanticModel } from '../../scripts/compiler/lib/build-semantic-model.mjs';
import { canonicalizeIr } from '../../scripts/compiler/lib/canonicalize-ir.mjs';
import { emitIdl } from '../../scripts/compiler/lib/emit-idl.mjs';
import { emitIr } from '../../scripts/compiler/lib/emit-ir.mjs';
import { parseSource } from '../../scripts/compiler/lib/parse-source.mjs';
import { resolveTypes } from '../../scripts/compiler/lib/resolve-types.mjs';
import { verifyIr } from '../../scripts/compiler/lib/verify-ir.mjs';
import { expectedPublicCSymbol } from '../../scripts/compiler/lib/v2-public-surface-registry.mjs';

const sourcePath = 'ofsl/dsl/modules/network_tcp/network_tcp.ofsl.ts';

function compile(source) {
  const failures = [];
  const parsed = parseSource(source, sourcePath, failures);
  const semantic = buildSemanticModel(parsed, failures);
  const resolved = resolveTypes(semantic, failures, legacyV2Profile);
  const ir = canonicalizeIr(emitIr(resolved, legacyV2Profile));
  verifyIr(ir, resolved, failures, legacyV2Profile);
  const idl = emitIdl(ir, failures, legacyV2Profile);
  return { failures, ir, idl };
}

function tcpSource() {
  return `/**
 * @ofsl.file.module ofsl.network_tcp
 * @ofsl.file.idlModule network_tcp
 * @ofsl.file.version 2.2.0
 */
/** @ofsl.kind resource
 * @ofsl.lifecycle create=connect destroy=dispose
 * @ofsl.action add
 * @ofsl.exposure portable_api
 * @ofsl.public_owner network_tcp.TCPSocket
 * @ofsl.resource_capability linearized
 * @ofsl.thread_safe true
 */
export interface TCPSocketRef {}

export default abstract class NetworkTcp {
  /** @ofsl.resource_result independent
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner network_tcp.TCP
   * @ofsl.public_subject tcp
   * @ofsl.public_verb connect
   * @ofsl.c_symbol ofsn_tcp_connect
   * @ofsl.public_method connect
   * @ofsl.generated_core_anchor ofsl::network_tcp::connect
   * @ofsl.thread_safe true
   */
  abstract connect(): TCPSocketRef;

  /** @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner network_tcp.TCPSocket
   * @ofsl.public_subject socket
   * @ofsl.public_verb read
   * @ofsl.c_symbol ofsn_tcp_socket_read
   * @ofsl.public_method read
   * @ofsl.generated_core_anchor ofsl::network_tcp::read
   * @ofsl.thread_safe true
   */
  abstract read(socket: TCPSocketRef): bytes;

  /** @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner network_tcp.TCPSocket
   * @ofsl.c_symbol ofsn_tcp_socket_destroy
   * @ofsl.public_method dispose
   * @ofsl.generated_core_anchor ofsl::network_tcp::dispose
   * @ofsl.thread_safe true
   */
  abstract dispose(socket: TCPSocketRef): void;
}
`;
}

test('Compiler 对 family unit 的 direct resource 边界增加 unit C namespace，但保留 canonical public subject', () => {
  const result = compile(tcpSource());
  assert.deepEqual(result.failures, []);
  assert.equal(result.idl.services.NetworkTcp.functions.connect.cSymbol, 'ofsn_tcp_connect');
  assert.equal(result.idl.services.NetworkTcp.functions.read.publicSubject, 'socket');
  assert.equal(result.idl.services.NetworkTcp.functions.read.cSymbol, 'ofsn_tcp_socket_read');
  assert.equal(result.idl.services.NetworkTcp.functions.dispose.publicSubject, null);
  assert.equal(result.idl.services.NetworkTcp.functions.dispose.publicVerb, null);
});

test('Compiler 拒绝把 family unit 前缀写回 publicSubject', () => {
  const result = compile(tcpSource().replace('@ofsl.public_subject socket', '@ofsl.public_subject tcp_socket'));
  assert.ok(result.failures.some((failure) => failure.includes('publicSubject') && failure.includes('tcp_socket')));
});

test('Compiler 只对本地 resource lifecycle destroy 接受空 subject/verb，并校验 canonical destroy symbol', () => {
  const publicDestroy = compile(tcpSource().replace(
    '   * @ofsl.c_symbol ofsn_tcp_socket_destroy',
    '   * @ofsl.public_subject socket\n   * @ofsl.public_verb destroy\n   * @ofsl.c_symbol ofsn_tcp_socket_destroy',
  ));
  assert.ok(publicDestroy.failures.some((failure) => failure.includes('lifecycle destroy') && failure.includes('publicSubject/publicVerb')));

  const wrongNamespace = compile(tcpSource().replace('ofsn_tcp_socket_destroy', 'ofsn_socket_destroy'));
  assert.ok(wrongNamespace.failures.some((failure) => failure.includes('lifecycle destroy') && failure.includes('ofsn_tcp_')));
});

test('普通模块与 DNS 非 resource operation 保持原有 C symbol 投影', () => {
  assert.equal(expectedPublicCSymbol('deque', 'push_back', {
    moduleName: 'collections',
    directResourceBoundary: true,
  }), 'ofsn_deque_push_back');
  assert.equal(expectedPublicCSymbol('dns', 'resolve', {
    moduleName: 'network_dns',
    directResourceBoundary: false,
  }), 'ofsn_dns_resolve');
});
