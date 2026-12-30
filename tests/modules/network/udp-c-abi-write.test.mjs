#!/usr/bin/env node
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

import { outputOf, runNetworkNativeTarget } from './native-cmake.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const cApiHeader = resolve(repoRoot, 'cpp', 'c_api', 'ofsn_network_udp.h');

test('network_udp generated C ABI 通过现有 CMake 以 metadata+raw payload 闭合五个 anchor', () => {
  assert.ok(existsSync(cApiHeader), `缺少 UDP C ABI：${cApiHeader}`);
  const header = readFileSync(cApiHeader, 'utf8');
  for (const symbol of [
    'ofsn_udp_bind',
    'ofsn_udp_bind_operation_take_socket',
    'ofsn_udp_socket_write_operation_take_scalar',
    'ofsn_udp_socket_read_operation_take_info_json',
    'ofsn_udp_socket_read_operation_take_payload_bytes',
    'ofsn_udp_socket_destroy',
  ]) {
    assert.match(header, new RegExp(`\\b${symbol}\\b`), `C ABI 缺少 ${symbol}`);
  }
  const bindSignatures = [...header.matchAll(/ofsn_status_t\s+ofsn_udp_bind\s*\(([^)]*)\)\s*;/gu)];
  assert.equal(bindSignatures.length, 1, 'bind 必须只声明一次 IDL canonical cSymbol');
  const bindSignature = bindSignatures[0];
  assert.match(bindSignature[1], /^\s*const ofsn_context_t\*\s*context\s*,/u, '受保护 bind 必须把 context 放在参数 0');
  assert.doesNotMatch(header, /\bofsn_[A-Za-z0-9_]+_with_auth\b/u, 'UDP 头不得保留并列 _with_auth 符号');

  const result = runNetworkNativeTarget('network_udp', 'resource_test', [], { runTimeout: 15_000 });
  assert.equal(result.build.status, 0, `CMake Native 构建失败：\n${outputOf(result.build)}`);
  assert.ok(result.run, 'CMake Native 未产生 resource_test 运行结果');
  assert.equal(result.run.status, 0, `C ABI harness 运行失败：\n${outputOf(result.run)}`);
  assert.match(result.run.stdout ?? '', /NETWORK_UDP_C_ABI_HARNESS_GREEN/, 'C ABI harness 未报告 GREEN');
});
