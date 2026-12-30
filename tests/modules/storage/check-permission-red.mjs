#!/usr/bin/env node
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const moduleDir = resolve(dirname(fileURLToPath(import.meta.url)));
const repoRoot = resolve(moduleDir, '..', '..', '..');
const manifestPath = resolve(moduleDir, 'matrix.manifest.json');
const permissionVectorsPath = resolve(moduleDir, 'vectors', 'permission.json');
const exeSuffix = process.platform === 'win32' ? '.exe' : '';

const requiredCaseIds = [
  'permission-allow-init',
  'permission-deny-init',
  'permission-missing-context-init',
  'permission-unknown-scope-init',
  'permission-invalid-context-json',
  'permission-handle-before-auth',
  'permission-destroyed-call',
];

const requiredArtifacts = {
  wasm: resolve(repoRoot, 'dist', 'wasm', 'storage', 'storage.js'),
  cpp: resolve(repoRoot, 'build', 'native', 'storage', `storage_cpp_test${exeSuffix}`),
};

test('storage permission suite 必须声明 Plan 0022 首批 RED 案例', () => {
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  const vectors = JSON.parse(readFileSync(permissionVectorsPath, 'utf8'));

  assert.ok(Array.isArray(manifest.suites), 'matrix.manifest.json.suites 必须是数组');
  assert.ok(manifest.suites.includes('permission'), 'storage matrix manifest 必须纳入 permission suite。');

  const ids = new Set(vectors.map((item) => item.id));
  for (const id of requiredCaseIds) {
    assert.ok(ids.has(id), `permission suite 缺少 RED 案例：${id}`);
  }

  for (const id of requiredCaseIds) {
    const vector = vectors.find((item) => item.id === id);
    assert.ok(vector?.expect, `${id} 必须先固定明确 expect，避免把 RED 写成只剩注释的空壳。`);
  }
});

test('storage permission suite 必须具备真实 wasm/cpp lane 产物', () => {
  const missing = Object.entries(requiredArtifacts)
    .filter(([, path]) => !existsSync(path))
    .map(([lane, path]) => `${lane}: ${path}`);

  assert.equal(
    missing.length,
    0,
    [
      'storage permission suite 已声明 allow、deny、missing context、unknown scope、invalid JSON、handle 顺序、destroyed call 首批 RED，',
      '但真实 lane 产物仍缺失，当前不能把它误报为已具备运行时 matrix。',
      ...missing,
    ].join('\n'),
  );
});
