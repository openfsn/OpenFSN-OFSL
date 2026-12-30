#!/usr/bin/env node
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

import { outputOf, runNetworkNativeTarget } from './native-cmake.mjs';
import { resolveOfslOutputLayoutBinding } from '../../../scripts/lib/ofsl-output-layout.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const { paths } = resolveOfslOutputLayoutBinding({ sourceRoot: repoRoot });
const cApiHeader = resolve(repoRoot, 'cpp', 'c_api', 'ofsn_network_tcp.h');
const cppSdkHeader = resolve(paths.generated, 'cpp_sdk', 'network_tcp', 'TCP.hpp');

test('network_tcp generated C ABI 通过现有 CMake 真实闭合 loopback、exactly-once take 与 resource ownership', () => {
  assert.ok(existsSync(cApiHeader), `缺少 TCP C ABI：${cApiHeader}`);
  assert.ok(existsSync(cppSdkHeader), `缺少 TCP C++ SDK：${cppSdkHeader}`);
  const header = readFileSync(cApiHeader, 'utf8');
  for (const symbol of [
    'ofsn_tcp_connect',
    'ofsn_tcp_connect_operation_take_socket',
    'ofsn_tcp_socket_write_operation_take_scalar',
    'ofsn_tcp_socket_read_operation_take_bytes',
    'ofsn_tcp_socket_destroy',
  ]) {
    assert.match(header, new RegExp(`\\b${symbol}\\b`), `C ABI 缺少 ${symbol}`);
  }
  const connectSignatures = [...header.matchAll(/ofsn_status_t\s+ofsn_tcp_connect\s*\(([^)]*)\)\s*;/gu)];
  assert.equal(connectSignatures.length, 1, 'connect 必须只声明一次 IDL canonical cSymbol');
  const connectSignature = connectSignatures[0];
  assert.match(connectSignature[1], /^\s*const ofsn_context_t\*\s*context\s*,/u, '受保护 connect 必须把 context 放在参数 0');
  assert.doesNotMatch(header, /\bofsn_[A-Za-z0-9_]+_with_auth\b/u, 'TCP 头不得保留并列 _with_auth 符号');

  const result = runNetworkNativeTarget('network_tcp', 'resource_test', [], { runTimeout: 15_000 });
  assert.equal(result.build.status, 0, `CMake Native 构建失败：\n${outputOf(result.build)}`);
  assert.ok(result.run, 'CMake Native 未产生 resource_test 运行结果');
  assert.equal(result.run.status, 0, `C ABI harness 运行失败：\n${outputOf(result.run)}`);
  assert.match(result.run.stdout ?? '', /NETWORK_TCP_C_ABI_HARNESS_GREEN/, 'C ABI harness 未报告 GREEN');
});
