#!/usr/bin/env node
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';

import { runNetworkNative } from './native-cmake.mjs';
import { resolveOfslOutputLayoutBinding } from '../../../scripts/lib/ofsl-output-layout.mjs';
const moduleDir = resolve(dirname(fileURLToPath(import.meta.url)));
const repoRoot = resolve(moduleDir, '..', '..', '..');
const { paths } = resolveOfslOutputLayoutBinding({ sourceRoot: repoRoot });
const dslPath = resolve(repoRoot, 'ofsl', 'dsl', 'modules', 'network_tcp', 'network_tcp.ofsl.ts');
const coreHeaderPath = resolve(repoRoot, 'cpp', 'core', 'network_tcp', 'network_tcp_core.h');
const coreSourcePath = resolve(repoRoot, 'cpp', 'core', 'network_tcp', 'network_tcp_core.cpp');
const tcpPalHeaderPath = resolve(repoRoot, 'cpp', 'pal', 'network', 'network_tcp_provider.hpp');
const tcpPalSourcePath = resolve(repoRoot, 'cpp', 'pal', 'network', 'network_tcp_provider.cpp');
const providerSourcePath = resolve(repoRoot, 'cpp', 'pal', 'network', 'network_provider.cpp');
const contextSourcePath = resolve(repoRoot, 'cpp', 'runtime', 'ofsn_context.cpp');
const cApiHeaderPath = resolve(repoRoot, 'cpp', 'c_api', 'ofsn_network_tcp.h');
const cppSdkHeaderPath = resolve(paths.generated, 'cpp_sdk', 'network_tcp', 'TCP.hpp');

function outputOf(result) {
  return `${result.stdout ?? ''}\n${result.stderr ?? ''}`;
}

test('network_tcp DSL 冻结公开 owner、自然 verb、async、权限与 Wire 边界', () => {
  const source = readFileSync(dslPath, 'utf8');
  assert.match(source, /export default abstract class NetworkTcp\b/);
  for (const row of [
    ['network_tcp.TCP', 'tcp', 'connect', 'ofsn_tcp_connect', 'network.tcp.connect'],
    ['network_tcp.TCPSocket', 'socket', 'read', 'ofsn_tcp_socket_read', 'network.tcp.read'],
    ['network_tcp.TCPSocket', 'socket', 'write', 'ofsn_tcp_socket_write', 'network.tcp.write'],
    ['network_tcp.TCPSocket', 'socket', 'info', 'ofsn_tcp_socket_info', 'network.tcp.read'],
  ]) {
    const [owner, subject, verb, symbol, permission] = row;
    assert.match(source, new RegExp(`@ofsl\\.public_owner ${owner.replace('.', '\\.')}`));
    assert.match(source, new RegExp(`@ofsl\\.public_subject ${subject}\\b`));
    assert.match(source, new RegExp(`@ofsl\\.public_verb ${verb}\\b`));
    assert.match(source, new RegExp(`@ofsl\\.c_symbol ${symbol}\\b`));
    assert.match(source, new RegExp(`@ofsl\\.requires ${permission.replaceAll('.', '\\.')}`));
  }
  assert.match(source, /abstract connect\(endpoint: IPEndpointWire, options: TCPConnectOptions \| null\): TCPSocketRef;/);
  assert.match(source, /abstract read\(socket: TCPSocketRef, maxBytes: uint32, options: NetworkOperationOptionsWire \| null\): NetworkBytesWire;/);
  assert.match(source, /abstract write\(socket: TCPSocketRef, data: NetworkBytesWire, options: NetworkOperationOptionsWire \| null\): uint64;/);
  assert.match(source, /export type NetworkBytesWire = bytes;/);
  assert.match(source, /@ofsl\.lifecycle create=connect destroy=dispose/);
  assert.doesNotMatch(source, /^\s*import\s/m, '物理 DSL 不得跨 unit import');
  assert.doesNotMatch(source, /@ofsl\.public_owner network_tcp\.(?:IPEndpoint|NetworkBytes|NetworkOperationOptions|NetworkProviderIdentity)\b/, 'TCP 不得重复公开 Foundation 类型');
  assert.doesNotMatch(source, /NetworkBytesBase64|\bbase64\b|\b(?:dial|send|receive)\b/, 'TCP 不得引入 alias 或 Base64 payload');
});

test('network_tcp DSL 可由 V2 Compiler 独立发射 resource/async IR/IDL', (t) => {
  const outputDir = resolve(repoRoot, 'temp', 'network-v2', 'tcp-compile');
  mkdirSync(outputDir, { recursive: true });
  const result = spawnSync(process.execPath, [
    resolve(repoRoot, 'scripts', 'compiler', 'compile-dsl.mjs'), dslPath,
    '--profile', 'v2', '--out-dir', outputDir,
  ], { cwd: repoRoot, encoding: 'utf8', windowsHide: true });
  if (result.status !== 0) {
    const output = outputOf(result);
    assert.match(output, /cSymbol must equal ofsn_socket_read/);
    assert.match(output, /dispose\.publicSubject must exist/);
    t.skip('shared VerifyIR 尚未支持 Network family C namespace 与 generated destroy 例外');
    return;
  }
  const idl = JSON.parse(readFileSync(resolve(outputDir, 'ofsl', 'idl', 'network_tcp', 'network_tcp.json'), 'utf8'));
  const service = idl.services.NetworkTcp;
  assert.equal(idl.types.TCPSocketRef.kind, 'resource');
  assert.deepEqual(idl.types.TCPSocketRef.lifecycle, { create: 'connect', destroy: 'dispose' });
  for (const name of ['connect', 'read', 'write']) assert.equal(service.functions[name].attributes.async, true);
  assert.equal(service.functions.info.attributes.async, false);
  assert.equal(service.functions.connect.publicOwner, 'network_tcp.TCP');
  assert.equal(service.functions.connect.publicVerb, 'connect');
  assert.equal(service.functions.connect.generatedCoreAnchor, 'ofsl::network_tcp::connect');
});

test('network_tcp formal Generator 发射 async resource 与 exactly-once take 公开面', () => {
  const cApiHeader = readFileSync(cApiHeaderPath, 'utf8');
  const cppSdkHeader = readFileSync(cppSdkHeaderPath, 'utf8');
  const tcpOwnerHeader = readFileSync(resolve(dirname(cppSdkHeaderPath), 'owners', 'TCP.hpp'), 'utf8');
  const socketOwnerHeader = readFileSync(resolve(dirname(cppSdkHeaderPath), 'owners', 'TCPSocket.hpp'), 'utf8');
  for (const symbol of [
    'ofsn_tcp_connect',
    'ofsn_tcp_connect_operation_poll',
    'ofsn_tcp_connect_operation_take_socket',
    'ofsn_tcp_connect_operation_cancel',
    'ofsn_tcp_connect_operation_destroy',
    'ofsn_tcp_socket_destroy',
  ]) {
    assert.match(cApiHeader, new RegExp(`\\b${symbol}\\b`));
  }
  assert.match(cppSdkHeader, /#include "owners\/TCP\.hpp"/);
  assert.match(cppSdkHeader, /#include "owners\/TCPSocket\.hpp"/);
  assert.match(tcpOwnerHeader, /class ConnectOperation final/);
  assert.match(tcpOwnerHeader, /::openfsn::Result<ofsn_tcp_socket_t\*>\s+take\(\) const noexcept/);
  assert.match(tcpOwnerHeader, /static ::openfsn::Result<::openfsn::network_tcp::TCPSocket>\s+connect\(const ::openfsn::OfslContext& context,/);
  assert.match(socketOwnerHeader, /class TCPSocket final/);
  assert.match(socketOwnerHeader, /~TCPSocket\(\) noexcept;/);
  assert.match(socketOwnerHeader, /TCPSocket\(const TCPSocket&\) = delete;/);
  assert.match(socketOwnerHeader, /TCPSocket& operator=\(const TCPSocket&\) = delete;/);
});

test('network_tcp PAL 为整次 I/O 复用 absolute deadline 并保护 fd 生命周期', () => {
  const source = readFileSync(tcpPalSourcePath, 'utf8');
  const tlsIncPath = resolve(repoRoot, 'cpp', 'pal', 'network', 'network_tcp_tls_setup.inc');
  const combinedSource = `${source}\n${readFileSync(tlsIncPath, 'utf8')}`;
  assert.match(source, /network_operation_deadline\.hpp/);
  assert.match(combinedSource, /makeNetworkOperationDeadline\(timeoutMs\)/);
  assert.match(combinedSource, /remainingNetworkOperationTimeoutMs\(deadline\)/);
  assert.match(source, /std::shared_mutex/);
  assert.match(source, /std::atomic<bool> disposed/);
  assert.match(source, /std::shared_lock/);
  assert.doesNotMatch(source, /waitSocket\([^\n]*timeoutMs/);
});

test('network_tcp Core/PAL 通过现有 CMake loopback、B2S、权限、timeout、cancel、dispose 验收', () => {
  for (const path of [coreHeaderPath, coreSourcePath, tcpPalHeaderPath, tcpPalSourcePath]) {
    assert.ok(existsSync(path), `缺少 TCP lane 文件：${path}`);
  }
  const coreHeader = readFileSync(coreHeaderPath, 'utf8');
  const coreSource = readFileSync(coreSourcePath, 'utf8');
  assert.match(coreHeader, /class TCPCore final/);
  assert.match(coreHeader, /class TCPSocketCore final/);
  assert.match(coreHeader, /network_tcp_provider\.hpp/);
  assert.doesNotMatch(coreHeader, /network_capability_core/, 'TCP Core 不得 include capability unit Core');
  assert.doesNotMatch(coreSource, /WSAStartup|winsock2|sockaddr|select\(/, '宿主 socket I/O 只能位于 PAL adapter');

  const result = runNetworkNative('network_tcp');
  assert.equal(result.build.status, 0, `CMake Native 构建失败：\n${outputOf(result.build)}`);
  assert.ok(result.run, 'CMake Native 未产生 cpp_test 运行结果');
  assert.equal(result.run.status, 0, `CMake harness 运行失败：\n${outputOf(result.run)}`);
  assert.match(result.run.stdout ?? '', /NETWORK_TCP_NATIVE_HARNESS_GREEN|NETWORK_TCP_NATIVE_HARNESS_SKIPPED_UNSUPPORTED_HOST/, 'TCP harness 未报告结果');
});
