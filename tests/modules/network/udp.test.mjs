#!/usr/bin/env node
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';

import { runNetworkNative } from './native-cmake.mjs';
const moduleDir = resolve(dirname(fileURLToPath(import.meta.url)));
const repoRoot = resolve(moduleDir, '..', '..', '..');
const dslPath = resolve(repoRoot, 'ofsl', 'dsl', 'modules', 'network_udp', 'network_udp.ofsl.ts');
const coreHeaderPath = resolve(repoRoot, 'cpp', 'core', 'network_udp', 'network_udp_core.h');
const coreSourcePath = resolve(repoRoot, 'cpp', 'core', 'network_udp', 'network_udp_core.cpp');
const anchorSourcePath = resolve(repoRoot, 'cpp', 'core', 'network_udp', 'network_udp_c_api_anchor.cpp');
const udpPalHeaderPath = resolve(repoRoot, 'cpp', 'pal', 'network', 'network_udp_provider.hpp');
const udpPalSourcePath = resolve(repoRoot, 'cpp', 'pal', 'network', 'network_udp_provider.cpp');
const providerSourcePath = resolve(repoRoot, 'cpp', 'pal', 'network', 'network_provider.cpp');
const contextSourcePath = resolve(repoRoot, 'cpp', 'runtime', 'ofsn_context.cpp');

function outputOf(result) {
  return `${result.stdout ?? ''}\n${result.stderr ?? ''}`;
}

function findVsVars64() {
  const programFilesX86 = process.env.ProgramFilesX86 ?? process.env['ProgramFiles(x86)'];
  const candidates = [
    programFilesX86 && join(programFilesX86, 'Microsoft Visual Studio', 'Installer', 'vswhere.exe'),
    process.env.ProgramFiles && join(process.env.ProgramFiles, 'Microsoft Visual Studio', 'Installer', 'vswhere.exe'),
  ].filter(Boolean);
  for (const vswhere of candidates) {
    if (!existsSync(vswhere)) continue;
    const result = spawnSync(vswhere, [
      '-latest', '-products', '*', '-requires',
      'Microsoft.VisualStudio.Component.VC.Tools.x86.x64', '-property', 'installationPath',
    ], { encoding: 'utf8', windowsHide: true });
    if (result.status !== 0) continue;
    const installationPath = (result.stdout ?? '').trim().split(/\r?\n/).find(Boolean);
    if (!installationPath) continue;
    const vcvars = join(installationPath, 'VC', 'Auxiliary', 'Build', 'vcvars64.bat');
    if (existsSync(vcvars)) return vcvars;
  }
  return null;
}

test('network_udp DSL 冻结数据报 API、组播权限与 Web 不支持边界', () => {
  assert.ok(existsSync(dslPath), `缺少 network_udp DSL：${dslPath}`);
  const source = readFileSync(dslPath, 'utf8');
  assert.match(source, /export default abstract class NetworkUdp\b/);
  for (const fragment of [
    '@ofsl.public_owner network_udp.UDP',
    '@ofsl.public_verb bind',
    '@ofsl.c_symbol ofsn_udp_bind',
    '@ofsl.requires network.udp.bind',
    '@ofsl.c_symbol ofsn_udp_socket_read',
    '@ofsl.requires network.udp.read',
    '@ofsl.c_symbol ofsn_udp_socket_write',
    '@ofsl.requires network.udp.write',
    '@ofsl.c_symbol ofsn_udp_socket_info',
    '@ofsl.c_symbol ofsn_udp_socket_destroy',
    '@ofsl.public_subject multicast',
    '@ofsl.public_verb join',
    '@ofsl.c_symbol ofsn_udp_multicast_join',
    '@ofsl.requires network.udp.join',
    '@ofsl.public_verb detach',
    '@ofsl.c_symbol ofsn_udp_multicast_detach',
    '@ofsl.requires network.udp.detach',
    '@ofsl.public_verb configure',
    '@ofsl.c_symbol ofsn_udp_multicast_configure',
    '@ofsl.requires network.udp.configure',
    '@ofsl.lifecycle create=bind destroy=dispose',
  ]) {
    assert.ok(source.includes(fragment), `UDP DSL 缺少 ${fragment}`);
  }
  assert.match(source, /export type NetworkBytesWire = bytes;/);
  assert.match(source, /payload: NetworkBytesWire;/);
  assert.match(source, /abstract write\(socket: UDPSocketRef, peer: IPEndpointWire, payload: NetworkBytesWire, options: NetworkOperationOptionsWire \| null\): uint64;/);
  assert.doesNotMatch(source, /^\s*import\s/m, '物理 DSL 不得跨 unit import');
  assert.doesNotMatch(source, /Base64|base64/, 'UDP payload 不得进入 Base64/JSON 替代通道');
  assert.doesNotMatch(source, /@ofsl\.public_owner network_udp\.(IPAddress|IPEndpoint|NetworkBytes|NetworkOperationOptions|NetworkProviderIdentity)\b/,
    'UDP unit 不得重复公开 capability-owned 类型');
});

test('network_udp DSL 可由 V2 Compiler 发射数据报与组播权限及平台元数据', () => {
  const outputDir = resolve(repoRoot, 'temp', 'network-v2', 'udp-compile');
  mkdirSync(outputDir, { recursive: true });
  const result = spawnSync(process.execPath, [
    resolve(repoRoot, 'scripts', 'compiler', 'compile-dsl.mjs'),
    dslPath,
    '--profile', 'v2',
    '--out-dir', outputDir,
  ], { cwd: repoRoot, encoding: 'utf8', windowsHide: true });
  assert.equal(result.status, 0, outputOf(result));

  const idl = JSON.parse(readFileSync(resolve(outputDir, 'ofsl', 'idl', 'network_udp', 'network_udp.json'), 'utf8'));
  const service = idl.services.NetworkUdp;
  assert.deepEqual(Object.keys(service.functions).sort(), [
    'bind', 'configureMulticast', 'dispose', 'info', 'joinMulticast', 'leaveMulticast', 'read', 'write',
  ]);
  assert.deepEqual(service.lifecycle, { create: true, destroy: true });
  for (const name of ['bind', 'read', 'write']) assert.equal(service.functions[name].attributes.async, true);
  assert.equal(service.functions.info.attributes.async, false);
  assert.equal(service.functions.bind.publicOwner, 'network_udp.UDP');
  assert.equal(service.functions.bind.publicVerb, 'bind');
  assert.deepEqual(service.functions.bind.attributes.requires, { all: ['network.udp.bind'] });
  assert.deepEqual(service.functions.read.attributes.requires, { all: ['network.udp.read'] });
  assert.deepEqual(service.functions.write.attributes.requires, { all: ['network.udp.write'] });

  const multicastRows = [
    ['joinMulticast', 'join', 'ofsn_udp_multicast_join', 'network.udp.join', '浏览器安全沙箱禁止加入 UDP 组播组'],
    ['leaveMulticast', 'detach', 'ofsn_udp_multicast_detach', 'network.udp.detach', '浏览器安全沙箱禁止退出 UDP 组播组'],
    ['configureMulticast', 'configure', 'ofsn_udp_multicast_configure', 'network.udp.configure', '浏览器安全沙箱禁止配置 UDP 组播参数'],
  ];
  for (const [name, verb, cSymbol, permission, webReason] of multicastRows) {
    const row = service.functions[name];
    assert.equal(row.publicOwner, 'network_udp.UDPSocket');
    assert.equal(row.publicSubject, 'multicast');
    assert.equal(row.publicVerb, verb);
    assert.equal(row.cSymbol, cSymbol);
    assert.equal(row.attributes.async, false);
    assert.deepEqual(row.attributes.requires, { all: [permission] });
    assert.equal(row.attributes.targetSupport.web, 'unsupported');
    assert.equal(row.attributes.targetSupport.webReason, webReason);
  }
  assert.deepEqual(idl.types.UDPMulticastGroup.fields.map(({ name }) => name), [
    'groupAddress', 'interfaceAddress', 'ttl', 'loopback',
  ]);
});

test('network_udp PAL 为整次 I/O 复用 absolute deadline 并保护 fd 生命周期', () => {
  const source = `${readFileSync(udpPalHeaderPath, 'utf8')}\n${readFileSync(udpPalSourcePath, 'utf8')}`;
  assert.match(source, /network_operation_deadline\.hpp/);
  assert.match(source, /makeNetworkOperationDeadline\(timeoutMs\)/);
  assert.match(source, /remainingNetworkOperationTimeoutMs\(deadline\)/);
  assert.match(source, /std::shared_mutex/);
  assert.match(source, /std::shared_lock/);
  assert.match(source, /std::unique_lock/);
  assert.match(source, /uv_udp_set_membership/);
  assert.match(source, /uv_if_indextoiid/);
  assert.doesNotMatch(source, /return receive\(maxBytes, timeoutMs\)/);
});

test('network_udp Core/PAL 通过现有 CMake 闭合 loopback datagram 与生命周期', () => {
  for (const path of [coreHeaderPath, coreSourcePath, anchorSourcePath, udpPalHeaderPath, udpPalSourcePath]) {
    assert.ok(existsSync(path), `缺少 UDP lane 文件：${path}`);
  }
  const coreHeader = readFileSync(coreHeaderPath, 'utf8');
  const coreSource = readFileSync(coreSourcePath, 'utf8');
  const anchorSource = readFileSync(anchorSourcePath, 'utf8');
  assert.match(coreHeader, /class UDPCore final/);
  assert.match(coreHeader, /network_udp_provider\.hpp/);
  assert.doesNotMatch(coreHeader, /network_capability_core/, 'UDP Core 不得 include capability unit Core');
  for (const source of [coreSource, anchorSource]) {
    assert.doesNotMatch(source, /uv_udp_set_membership|WSAStartup|winsock2|sockaddr|recvfrom|sendto/, '宿主 datagram/multicast I/O 只能位于 PAL adapter');
  }
  assert.match(anchorSource, /!decodedTtl\.has_value\(\) && !decodedLoop\.has_value\(\)/, 'configureMulticast 必须对解码后的双空值返回 INVALID_ARG');

  const result = runNetworkNative('network_udp');
  assert.equal(result.build.status, 0, `CMake Native 构建失败：\n${outputOf(result.build)}`);
  assert.ok(result.run, 'CMake Native 未产生 cpp_test 运行结果');
  assert.equal(result.run.status, 0, `CMake harness 运行失败：\n${outputOf(result.run)}`);
  assert.match(result.run.stdout ?? '', /NETWORK_UDP_NATIVE_HARNESS_GREEN|NETWORK_UDP_NATIVE_HARNESS_SKIPPED_UNSUPPORTED_HOST/, 'UDP harness 未报告结果');
});
