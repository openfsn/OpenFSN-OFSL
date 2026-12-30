#!/usr/bin/env node
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { resolveOfslOutputLayoutBinding } from '../../../scripts/lib/ofsl-output-layout.mjs';

const moduleDir = resolve(dirname(fileURLToPath(import.meta.url)));
const repoRoot = resolve(moduleDir, '..', '..', '..');
const { paths } = resolveOfslOutputLayoutBinding({ sourceRoot: repoRoot });
const sourcePath = resolve(repoRoot, 'ofsl', 'dsl', 'modules', 'network_capability', 'network_capability.ofsl.ts');
const coreHeaderPath = resolve(repoRoot, 'cpp', 'core', 'network_capability', 'network_capability_core.h');
const coreSourcePath = resolve(repoRoot, 'cpp', 'core', 'network_capability', 'network_capability_core.cpp');
const palHeaderPath = resolve(repoRoot, 'cpp', 'pal', 'network', 'network_provider.hpp');
const palSourcePath = resolve(repoRoot, 'cpp', 'pal', 'network', 'network_provider.cpp');
const contextSourcePath = resolve(repoRoot, 'cpp', 'runtime', 'ofsn_context.cpp');
const formalArtifacts = {
  ir: resolve(repoRoot, 'ofsl', 'ir', 'network_capability', 'network_capability.ir.json'),
  idl: resolve(repoRoot, 'ofsl', 'idl', 'network_capability', 'network_capability.json'),
  cApi: resolve(repoRoot, 'cpp', 'c_api', 'ofsn_network_capability.h'),
  cppSdk: resolve(paths.generated, 'cpp_sdk', 'network_capability', 'Network.hpp'),
  tsSdk: resolve(paths.generated, 'ts', 'network_capability', 'Network.ts'),
};

function compilerOutput(result) {
  return `${result.stdout ?? ''}\n${result.stderr ?? ''}`;
}

function fileFingerprint(path) {
  if (!existsSync(path)) return null;
  const stat = statSync(path);
  return `${stat.size}:${stat.mtimeMs}`;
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
      '-latest',
      '-products',
      '*',
      '-requires',
      'Microsoft.VisualStudio.Component.VC.Tools.x86.x64',
      '-property',
      'installationPath',
    ], { encoding: 'utf8', windowsHide: true });
    if (result.status !== 0) continue;
    const installationPath = (result.stdout ?? '').trim().split(/\r?\n/).find(Boolean);
    if (!installationPath) continue;
    const vcvars = join(installationPath, 'VC', 'Auxiliary', 'Build', 'vcvars64.bat');
    if (existsSync(vcvars)) return vcvars;
  }
  return null;
}

test('network_capability DSL 保持 accepted public contract 与受限消息模型', () => {
  assert.ok(existsSync(sourcePath), `缺少 network_capability DSL：${sourcePath}`);
  const source = readFileSync(sourcePath, 'utf8');
  for (const typeName of [
    'IPAddress',
    'IPEndpoint',
    'NetworkProviderMode',
    'NetworkTransportSemantics',
    'NetworkProviderIdentity',
    'NetworkOperationOptions',
    'NetworkErrorInfo',
    'NetworkCapabilitySnapshot',
    'NetworkBytes',
    'NetworkHeaders',
    'NetworkMessage',
  ]) {
    assert.match(source, new RegExp(`\\b${typeName}\\b`), `DSL 缺少公共值类型 ${typeName}`);
    assert.match(source, new RegExp(`@ofsl\\.public_owner network_capability\\.${typeName}\\b`), `${typeName} owner 必须是 network_capability`);
  }
  assert.match(source, /export type NetworkBytes = bytes;/, 'NetworkBytes 必须保持直接 bytes alias，不得包装为 Base64 或 JSON struct');
  assert.match(source, /@ofsl\.kind union[\s\S]*export type NetworkMessage\s*=[\s\S]*\{\s*kind:\s*'text';\s*text:\s*string\s*\}[\s\S]*\{\s*kind:\s*'binary';\s*data:\s*NetworkBytes\s*\}/, 'NetworkMessage 必须是 text/binary 判别联合');
  assert.doesNotMatch(source, /NetworkMessageKind|text:\s*string \| null|data:\s*NetworkBytes \| null/, '公开消息模型不得保留重复 enum 或 nullable struct');
  assert.match(source, /export default abstract class NetworkCapability\b/, '内部 compiler service key 必须命名为 NetworkCapability');
  assert.match(source, /@ofsl\.public_owner network_capability\.Network\b/, '公开 façade owner 必须保持 network_capability.Network');
  assert.match(source, /@ofsl\.public_verb info\b/, 'capability info 必须使用 info verb');
  assert.match(source, /@ofsl\.c_symbol ofsn_network_capability_info\b/, 'capability info 必须绑定唯一 C symbol');
  assert.match(source, /@ofsl\.async true\b/, 'capability info 必须声明 async');
  assert.match(source, /@ofsl\.throws INVALID_ARG,PERMISSION_DENIED,INTERNAL\b/, 'capability info 必须声明已登记错误');
  assert.match(source, /@ofsl\.requires network\.capability\.read\b/, 'capability info 必须保持 accepted 权限名');
  assert.doesNotMatch(source, /NetworkRuntime|NetworkDNS|NetworkTCP|NetworkUDP|Base64|base64/i, 'DSL 不得泄漏禁用 façade 或 payload Base64');
});
test('network_capability 真实 compiler 投影 GREEN 且只写入 temp IR/IDL', () => {
  const outputDir = resolve(repoRoot, 'temp', 'network-v2', 'capability-compile');
  mkdirSync(outputDir, { recursive: true });
  const formalBefore = Object.fromEntries(
    Object.entries(formalArtifacts).map(([lane, path]) => [lane, fileFingerprint(path)]),
  );
  const result = spawnSync(process.execPath, [
    'scripts/compiler/compile-dsl.mjs',
    'ofsl/dsl/modules/network_capability/network_capability.ofsl.ts',
    '--profile',
    'v2',
    '--out-dir',
    'temp/network-v2/capability-compile',
  ], { cwd: repoRoot, encoding: 'utf8', windowsHide: true });
  const output = compilerOutput(result);
  assert.equal(result.status, 0, `accepted contract compiler 编译失败：\n${output}`);
  assert.match(output, /compiled 1 DSL source/, 'compiler 必须报告单一 network_capability DSL source');
  const tempIrPath = resolve(outputDir, 'ofsl', 'ir', 'network_capability', 'network_capability.ir.json');
  const tempIdlPath = resolve(outputDir, 'ofsl', 'idl', 'network_capability', 'network_capability.json');
  assert.ok(existsSync(tempIrPath), `缺少 temp IR：${tempIrPath}`);
  assert.ok(existsSync(tempIdlPath), `缺少 temp IDL：${tempIdlPath}`);
  const ir = JSON.parse(readFileSync(tempIrPath, 'utf8'));
  const idl = JSON.parse(readFileSync(tempIdlPath, 'utf8'));
  for (const artifact of [ir, idl]) {
    const service = artifact.services?.NetworkCapability;
    assert.ok(service, '内部 compiler service key 必须保持 NetworkCapability');
    const info = service.functions?.info;
    assert.ok(info, 'temp IR/IDL 必须包含 capability info');
    assert.equal(info.publicOwner, 'network_capability.Network', '公开 façade owner 必须保持 network_capability.Network');
    assert.equal(info.publicMethod, 'info', 'capability info public method 漂移');
    assert.equal(info.publicVerb, 'info', 'capability info public verb 漂移');
    assert.equal(info.cSymbol, 'ofsn_network_capability_info', 'capability info C symbol 漂移');
    assert.equal(info.attributes?.async, true, 'capability info 必须进入 async operation projection');
    assert.deepEqual(info.attributes?.requires, { all: ['network.capability.read'] }, 'capability info 权限 family 漂移');
    const bytesType = artifact.types?.NetworkBytes;
    assert.equal(bytesType?.kind, 'alias', 'NetworkBytes 必须保持 alias');
    assert.deepEqual(bytesType?.target, { type: 'bytes' }, 'NetworkBytes 必须直接指向 raw bytes');
    assert.deepEqual(bytesType?.carrier, { type: 'bytes' }, 'NetworkBytes carrier 必须保持 raw bytes');
    assert.equal(bytesType?.fields, undefined, 'NetworkBytes 不得包装为 JSON struct');
    const messageType = artifact.types?.NetworkMessage;
    assert.equal(messageType?.kind, 'union', 'NetworkMessage 必须是命名 union');
    assert.equal(messageType?.discriminator, 'kind', 'NetworkMessage discriminator 必须是 kind');
    assert.deepEqual(messageType?.variants, [
      { tag: 'text', fields: [{ name: 'text', type: { type: 'string' } }] },
      { tag: 'binary', fields: [{ name: 'data', type: { type: 'NetworkBytes' } }] },
    ], 'NetworkMessage variants 必须保持 canonical text/binary shape');
  }
  const formalAfter = Object.fromEntries(
    Object.entries(formalArtifacts).map(([lane, path]) => [lane, fileFingerprint(path)]),
  );
  assert.deepEqual(formalAfter, formalBefore, 'compiler 只能写入 temp/network-v2/capability-compile，不得写 formal IR/IDL/C ABI/SDK');
});

test('network_capability formal C ABI/SDK 必须由主链路物化，不能用 test-only fixture 代替', () => {
  const missing = Object.entries(formalArtifacts)
    .filter(([, path]) => !existsSync(path))
    .map(([lane, path]) => `${lane}: ${path}`);
  assert.equal(missing.length, 0, [
    '正式 IR/IDL/C ABI/TS SDK/C++ SDK 尚未由主链路物化，不能把 Core harness 当作生成物验收。',
    ...missing,
  ].join('\n'));
  if (missing.length === 0) {
    const header = readFileSync(formalArtifacts.cApi, 'utf8');
    for (const symbol of [
      'ofsn_network_capability_info',
      'ofsn_network_capability_info_operation_poll',
      'ofsn_network_capability_info_operation_take_json',
      'ofsn_network_capability_info_operation_cancel',
      'ofsn_network_capability_info_operation_destroy',
    ]) {
      assert.match(header, new RegExp('\\b' + symbol + '\\b'), 'C ABI async operation family 缺少 ' + symbol);
    }
    const startSignatures = [...header.matchAll(/ofsn_status_t ofsn_network_capability_info\(([^)]*)\)/giu)];
    assert.equal(startSignatures.length, 1, 'async start ABI 必须只声明一次 IDL canonical cSymbol');
    const startSignature = startSignatures[0];
    assert.match(startSignature[1], /^\s*const ofsn_context_t\*\s*context\s*,/i, '受保护 async start 必须把 context 放在参数 0');
    assert.match(startSignature[1], /\*\*\s*out_operation\s*$/i, 'async start ABI 必须携带 out_operation');
    assert.doesNotMatch(header, /\bofsn_network_capability_info_with_auth\b/i, '同一操作不得生成第二个授权符号');
  }
});

test('network_capability Core 复用 PAL Provider 契约且不得持有静态 capability JSON', () => {
  const coreHeader = readFileSync(coreHeaderPath, 'utf8');
  const coreSource = readFileSync(coreSourcePath, 'utf8');
  const palHeader = readFileSync(palHeaderPath, 'utf8');
  assert.match(coreHeader, /#include\s+"\.\.\/\.\.\/pal\/network\/network_provider\.hpp"/, 'Core 必须直接复用 PAL Provider 类型');
  assert.doesNotMatch(coreHeader, /struct\s+NetworkProviderIdentity\b/, 'Core 不得定义第二份 Provider identity');
  assert.doesNotMatch(coreHeader, /struct\s+NetworkCapabilitySnapshot\b/, 'Core 不得定义第二份 capability snapshot');
  assert.doesNotMatch(coreSource, /capabilityJson|ofsl-network-capability/, 'Core info 不得返回手写静态 capability JSON');
  assert.match(palHeader, /networkUnitOperations\s*\(/, 'PAL 必须公开 unit operation 真源');
  assert.match(palHeader, /networkOperationPermission\s*\(/, 'PAL 必须公开 operation permission 真源');
});

import { runNetworkNative, outputOf } from './native-cmake.mjs';

test('network_capability Core 使用现有 CMake target 编译并运行 harness', () => {
  for (const path of [coreHeaderPath, coreSourcePath, palHeaderPath, palSourcePath]) {
    assert.ok(existsSync(path), `缺少 Network capability lane 文件：${path}`);
  }
  const result = runNetworkNative('network_capability');
  assert.equal(result.build.status, 0, `CMake Native 构建失败：\n${outputOf(result.build)}`);
  assert.ok(result.run, 'CMake Native 未产生 cpp_test 运行结果');
  assert.equal(result.run.status, 0, `CMake harness 运行失败：\n${outputOf(result.run)}`);
  assert.match(result.run.stdout ?? '', /NETWORK_CORE_HARNESS_GREEN/, 'Core harness 未报告 GREEN');
});
