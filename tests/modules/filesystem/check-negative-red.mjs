#!/usr/bin/env node
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const moduleDir = resolve(dirname(fileURLToPath(import.meta.url)));
const repoRoot = resolve(moduleDir, '..', '..', '..');
const manifestPath = resolve(moduleDir, 'matrix.manifest.json');
const exeSuffix = process.platform === 'win32' ? '.exe' : '';

const requiredSuites = ['permission', 'path-model', 'resource-lifecycle'];
const requiredCaseIds = [
  'permission-deny-read',
  'permission-expired-grant-read',
  'permission-missing-context-stat',
  'permission-invalid-context-json',
  'permission-wrong-scheme-miniapp',
  'path-cross-scheme-move-denied',
  'resource-double-close',
  'resource-use-after-close',
  'resource-cross-instance-handle',
];

const requiredArtifacts = {
  dsl: resolve(repoRoot, 'ofsl', 'dsl', 'modules', 'filesystem_io', 'filesystem_io.ofsl.ts'),
  idl: resolve(repoRoot, 'ofsl', 'idl', 'filesystem_io', 'filesystem_io.json'),
  cApi: resolve(repoRoot, 'cpp', 'c_api', 'ofsn_filesystem_io.h'),
  core: resolve(repoRoot, 'cpp', 'core', 'filesystem_io'),
  wasm: resolve(repoRoot, 'dist', 'wasm', 'filesystem_io', 'filesystem_io.js'),
  cpp: resolve(repoRoot, 'build', 'native', 'filesystem_io', `filesystem_io_cpp_test${exeSuffix}`),
};

function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

function readSuiteVectors(suite) {
  return readJson(resolve(moduleDir, 'vectors', `${suite}.json`));
}

test('filesystem RED 负例向量必须覆盖 RFC-0012 首批安全边界', () => {
  const manifest = readJson(manifestPath);

  assert.equal(manifest.module, 'filesystem_io', 'matrix.manifest.json.module 必须是 filesystem_io');
  assert.equal(manifest.idl, 'ofsl/idl/filesystem_io/filesystem_io.json', 'manifest 必须指向真实 filesystem_io IDL，不使用 test-only fixture 掩盖未实现状态。');
  assert.deepEqual(manifest.tier1, ['wasm', 'cpp'], 'tier-1 必须覆盖 active wasm/cpp 两条真实 lane。');

  for (const suite of requiredSuites) {
    assert.ok(manifest.suites.includes(suite), `filesystem matrix manifest 必须纳入 ${suite} suite。`);
  }

  const vectors = requiredSuites.flatMap(readSuiteVectors);
  const ids = new Set(vectors.map((item) => item.id));
  for (const id of requiredCaseIds) {
    assert.ok(ids.has(id), `filesystem RED 缺少负例：${id}`);
  }

  const negativeVectors = vectors.filter((vector) => vector.expect?.error);
  for (const vector of negativeVectors) {
    assert.ok(vector.expect, `${vector.id} 必须固定 expect，避免 RED 变成空壳向量。`);
    assert.ok(vector.expect.error, `${vector.id} 是负例向量，必须断言明确错误码。`);
  }
});

test('filesystem 负例检查必须绑定真实交付产物', () => {
  const missing = Object.entries(requiredArtifacts)
    .filter(([, path]) => !existsSync(path))
    .map(([lane, path]) => `${lane}: ${path}`);

  assert.equal(
    missing.length,
    0,
    [
      'filesystem 负例向量必须绑定真实 DSL/IDL/C API/Core 与 active tier-1 产物。',
      '不得通过 test-only IDL、mock adapter 或孤立 dist 产物绕过真实实现缺口。',
      ...missing,
    ].join('\n'),
  );
});
