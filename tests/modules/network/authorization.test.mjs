#!/usr/bin/env node
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { resolveOfslOutputLayoutBinding } from '../../../scripts/lib/ofsl-output-layout.mjs';

const moduleDir = resolve(dirname(fileURLToPath(import.meta.url)));
const repoRoot = resolve(moduleDir, '..', '..', '..');
const { paths } = resolveOfslOutputLayoutBinding({ sourceRoot: repoRoot });
const vectorsPath = resolve(repoRoot, 'tests', 'modules', 'network', 'vectors', 'network-v2-vectors.json');
const httpCorePaths = [
  resolve(repoRoot, 'cpp', 'core', 'network_http', 'network_http_core.cpp'),
  resolve(repoRoot, 'cpp', 'core', 'network_http', 'http_exchange_core.cpp'),
  resolve(repoRoot, 'cpp', 'core', 'network_http', 'network_http_c_api_anchor.cpp'),
];
const serverCorePaths = [
  resolve(repoRoot, 'cpp', 'core', 'network_server', 'network_server_core.cpp'),
];
const cApiHeaderPaths = [
  resolve(repoRoot, 'cpp', 'c_api', 'ofsn_network_http.h'),
  resolve(repoRoot, 'cpp', 'c_api', 'ofsn_network_server.h'),
];
const cApiGlueBuilderPath = resolve(repoRoot, 'scripts', 'generator', 'lib', 'emit-context-c-abi-body.mjs');
const operationGlueBuilderPath = resolve(repoRoot, 'scripts', 'generator', 'lib', 'operation-model.mjs');
const contextPermissionChecksPath = resolve(repoRoot, 'scripts', 'generator', 'lib', 'context-permission-checks.mjs');
const authorizationFixturePath = resolve(repoRoot, 'tests', 'network_authorization', 'native', 'cpp_main.cpp');

function read(path) {
  return readFileSync(path, 'utf8');
}

test('authorization vectors 固定公开拒绝、resource 后续 context 与清理边界', () => {
  const vectors = JSON.parse(read(vectorsPath));
  const cases = vectors.cases.filter((item) => item.id.startsWith('NET-AUTH-'));
  assert.equal(vectors.schemaVersion, 'ofsl-network-vectors@1');
  assert.equal(cases.length, 5);
  for (const item of cases) {
    assert.match(item.id, /^NET-AUTH-/);
    assert.match(item.entry, /^ofsn_/);
    assert.equal(item.expected.error.code, item.expected.error.name === 'OFSN_OK' ? 0 : -9);
    assert.equal(item.ioExpected, false);
    if (item.permission !== null) assert.match(item.permission, /^network\.(http|server)\./);
  }
  assert.ok(cases.some((item) => item.resource === 'HTTPExchange'));
  assert.ok(cases.some((item) => item.resource === 'NetworkListener'));
  assert.ok(cases.some((item) => item.resource === 'NetworkSession'));
  assert.ok(cases.some((item) => item.operation === 'dispose'));
  const headers = cApiHeaderPaths.map(read).join('\n');
  // WHY：向量 entry 保留用例来源；当前 ABI 必须由 canonical cSymbol 和生成声明校验。
  for (const symbol of [
    'ofsn_http_open',
    'ofsn_http_exchange_write',
    'ofsn_server_listen',
    'ofsn_server_listener_info',
    'ofsn_server_listener_accept',
    'ofsn_server_session_info',
    'ofsn_server_session_read',
    'ofsn_server_session_write',
    'ofsn_server_session_close',
  ]) {
    const signatures = [...headers.matchAll(new RegExp(`ofsn_status_t\\s+${symbol}\\s*\\(([^)]*)\\)\\s*;`, 'gu'))];
    assert.equal(signatures.length, 1, `${symbol} 必须只声明一次`);
    const signature = signatures[0];
    assert.match(signature[1], /^\s*const ofsn_context_t\*\s*context\s*,/u, `${symbol} 必须以 context 为参数 0`);
  }
  assert.doesNotMatch(headers, /\bofsn_[A-Za-z0-9_]+_with_auth\b/u, 'HTTP/Server 头不得保留并列 _with_auth 符号');
});

test('Network Core 不得重复执行 context permission 决策', () => {
  for (const path of [...httpCorePaths, ...serverCorePaths]) {
    const source = read(path);
    assert.doesNotMatch(source, /ofsn_context_has_permission/u, `${path} 不得查询公共权限`);
    assert.doesNotMatch(source, /require(?:Execute)?Permission\s*\(/u, `${path} 不得保留 Core 权限 helper`);
  }
});

test('公开 C ABI glue 仍在 Core/Provider I/O 前执行 requires 检查', () => {
  const cApiGlueBuilder = read(cApiGlueBuilderPath);
  const operationGlueBuilder = read(operationGlueBuilderPath);
  const permissionChecks = read(contextPermissionChecksPath);
  assert.match(cApiGlueBuilder, /buildContextPermissionChecks\(cAbi\.requires\b/);
  assert.match(operationGlueBuilder, /buildContextPermissionChecks\(cAbi\.requires\b/);
  assert.match(permissionChecks, /ofsn_context_has_permission/);
  assert.match(permissionChecks, /return OFSN_ERR_PERMISSION_DENIED;/);
  assert.match(permissionChecks, /if \(!allowed\) \$\{denied\}/);
});

test('公开授权 fixture 覆盖 Server 全部迁移拒绝入口且只走 C ABI', () => {
  const source = read(authorizationFixturePath);
  for (const entry of [
    'ofsn_server_listen',
    'ofsn_server_listener_info',
    'ofsn_server_listener_accept',
    'ofsn_server_session_info',
    'ofsn_server_session_read',
    'ofsn_server_session_write',
    'ofsn_server_session_close',
  ]) {
    assert.match(source, new RegExp(`\\b${entry}\\s*\\(`), `${entry} 必须由授权 fixture 实际调用`);
  }
  assert.match(source, /expectDeniedNoOperation/u);
  assert.match(source, /expectDeniedNoOutput/u);
  assert.doesNotMatch(source, /ServerCore|network_server_core\.h/u);
});

test('公开 C ABI HTTP/Server 授权 fixture 证明拒绝无 operation、resource 错 context 与 dispose', () => {
  const suffix = process.platform === 'win32' ? '.exe' : '';
  const executable = resolve(paths.libraries, 'native', 'network_authorization', `network_authorization_c_api${suffix}`);
  assert.ok(existsSync(executable), `缺少本次 Native 构建必须产出的公开授权 fixture：${executable}`);
  const delimiter = process.platform === 'win32' ? ';' : ':';
  const pathEntries = [
    resolve(paths.libraries, 'native', 'network_http'),
    resolve(paths.libraries, 'native', 'network_server'),
    resolve(paths.libraries, 'native', 'network-providers'),
    process.env.PATH ?? '',
  ].join(delimiter);
  const result = spawnSync(executable, [], {
    cwd: repoRoot,
    encoding: 'utf8',
    env: { ...process.env, PATH: pathEntries },
    windowsHide: true,
    timeout: 30_000,
  });
  assert.equal(result.status, 0, `${result.stdout ?? ''}\n${result.stderr ?? ''}`);
  assert.match(result.stdout ?? '', /NETWORK_AUTHORIZATION_HTTP_C_ABI_GREEN/);
  assert.match(result.stdout ?? '', /NETWORK_AUTHORIZATION_SERVER_C_ABI_GREEN/);
});
