#!/usr/bin/env node
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const moduleDir = resolve(dirname(fileURLToPath(import.meta.url)));
const repoRoot = resolve(moduleDir, '..', '..', '..');
const vectorsPath = resolve(moduleDir, 'vectors', 'preconditions.json');
const rfcPath = resolve(repoRoot, 'docs', 'rfc', 'RFC-0012-filesystem-mainline-gate.md');

const requiredIds = [
  'filesystem-permission-deny-read',
  'filesystem-expired-osfile-grant',
  'filesystem-wrong-scheme-miniapp',
  'filesystem-missing-context-write',
  'filesystem-invalid-context-json',
  'filesystem-cross-scheme-move',
  'filesystem-resource-after-close',
];

const expectedErrorById = new Map([
  ['filesystem-permission-deny-read', { code: 'OFSN_ERR_PERMISSION_DENIED', status: -9 }],
  ['filesystem-expired-osfile-grant', { code: 'OFSN_ERR_PERMISSION_DENIED', status: -9 }],
  ['filesystem-wrong-scheme-miniapp', { code: 'OFSN_ERR_INVALID_ARG', status: -2 }],
  ['filesystem-missing-context-write', { code: 'OFSN_ERR_PERMISSION_DENIED', status: -9 }],
  ['filesystem-invalid-context-json', { code: 'OFSN_ERR_INVALID_ARG', status: -2 }],
  ['filesystem-cross-scheme-move', { code: 'OFSN_ERR_INVALID_ARG', status: -2 }],
  ['filesystem-resource-after-close', { code: 'OFSN_ERR_INVALID_ARG', status: -2 }],
]);

const implementationPaths = [
  'ofsl/dsl/modules/filesystem_io/filesystem_io.ofsl.ts',
  'ofsl/ir/filesystem_io/filesystem_io.ir.json',
  'ofsl/idl/filesystem_io/filesystem_io.json',
  'cpp/c_api/ofsn_filesystem_io.h',
  'cpp/core/filesystem_io',
];

function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

function readRfcStatus() {
  const text = readFileSync(rfcPath, 'utf8');
  const statusMatch = /^status:\s*(\S+)/m.exec(text);
  assert.ok(statusMatch, 'RFC-0012 front matter 必须声明 status。');
  return statusMatch[1];
}

test('filesystem 准入负例向量必须覆盖 RFC-0012 首批风险', () => {
  assert.ok(existsSync(vectorsPath), `缺少 filesystem 准入负例向量: ${vectorsPath}`);
  const vectors = readJson(vectorsPath);
  assert.ok(Array.isArray(vectors), 'preconditions.json 必须是 JSON 数组。');

  const ids = new Set(vectors.map((item) => item.id));
  for (const id of requiredIds) {
    assert.ok(ids.has(id), `缺少准入负例向量: ${id}`);
  }

  for (const vector of vectors) {
    assert.equal(typeof vector.id, 'string', '每条向量必须有稳定 id。');
    assert.equal(typeof vector.method, 'string', `${vector.id} 必须声明目标方法。`);
    assert.ok(vector.risk, `${vector.id} 必须声明覆盖的风险类型。`);
    assert.ok(vector.expect?.error?.code, `${vector.id} 必须固定错误码期望。`);
    assert.ok(vector.policy, `${vector.id} 必须绑定 RFC/Plan policy。`);

    const expectedError = expectedErrorById.get(vector.id);
    if (expectedError) {
      assert.equal(
        vector.expect.error.code,
        expectedError.code,
        `${vector.id} 的错误码必须稳定为 ${expectedError.code}。`,
      );
      assert.equal(
        vector.expect.error.status,
        expectedError.status,
        `${vector.id} 的状态码必须稳定为 ${expectedError.status}。`,
      );
    }
  }
});

test('RFC-0012 accepted 前不得出现 filesystem 实现文件', () => {
  const status = readRfcStatus();
  if (status === 'accepted') {
    return;
  }

  const existing = implementationPaths
    .map((rel) => [rel, resolve(repoRoot, rel)])
    .filter(([, abs]) => existsSync(abs))
    .map(([rel]) => rel);

  assert.deepEqual(
    existing,
    [],
    [
      'RFC-0012 尚未 accepted，filesystem 只能补 RFC / Spec / 负例向量，不能创建 DSL/Core/SDK 实现文件。',
      ...existing,
    ].join('\n'),
  );
});
