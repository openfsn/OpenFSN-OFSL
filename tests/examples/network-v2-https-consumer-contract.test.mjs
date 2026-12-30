#!/usr/bin/env node
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

import { resolveOfslOutputLayoutBinding } from '../../scripts/lib/ofsl-output-layout.mjs';
import { runCommandResult } from '../framework/run-command.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

test('Network 公开 SDK 暴露 Server secret-ref 与 Client trustRef', () => {
  const { paths } = resolveOfslOutputLayoutBinding({ sourceRoot: repoRoot });
  const server = readFileSync(
    resolve(paths.generated, 'cpp_sdk', 'network_server', 'owners', 'ServerTLSOptions.hpp'),
    'utf8',
  );
  const http = readFileSync(resolve(paths.generated, 'ts', 'network_http', 'HTTPTypes.ts'), 'utf8');
  const websocket = readFileSync(resolve(paths.generated, 'ts', 'network_websocket', 'WebSocketTypes.ts'), 'utf8');
  assert.match(server, /struct ServerTLSOptions[\s\S]*certificateRef[\s\S]*privateKeyRef/);
  assert.match(http, /interface HTTPExecuteOptions[\s\S]*trustRef: string \| null/);
  assert.match(http, /interface HTTPOpenOptions[\s\S]*trustRef: string \| null/);
  assert.match(websocket, /interface WebSocketConnectOptions[\s\S]*trustRef: string \| null/);
});

test('Standard Web custom CA 明确 fail-closed 且不关闭证书验证', () => {
  const httpProvider = readFileSync(resolve(repoRoot, 'packages', 'ofsl-runtime', 'src', 'browser-network-http.ts'), 'utf8');
  const websocketProvider = readFileSync(resolve(repoRoot, 'packages', 'ofsl-runtime', 'src', 'browser-network-websocket.ts'), 'utf8');
  for (const source of [httpProvider, websocketProvider]) {
    assert.match(source, /trustRef/);
    assert.doesNotMatch(source, /rejectUnauthorized\s*:\s*false|ignoreHTTPSErrors|ignore-certificate-errors/);
  }
  const result = runCommandResult(process.execPath, [
    '--test',
    'tests/runtime/browser-network-http.test.mjs',
    'tests/runtime/browser-network-websocket.test.mjs',
  ], { cwd: repoRoot, windowsHide: true, timeout: 60_000 });
  assert.equal(result.status, 0, `${result.stdout ?? ''}\n${result.stderr ?? ''}`);
});
