import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const checkerPath = resolve(repoRoot, 'scripts/quality/check-sdk-target-registry.mjs');

test('SDK target registry 精确保留 active targets 且不注册 frozen target', () => {
  const registry = JSON.parse(readFileSync(resolve(repoRoot, 'ofsl/registry/sdk-targets.json'), 'utf8'));

  assert.deepEqual(registry.targets.map(({ id }) => id), ['ts', 'cpp_sdk']);
  assert.deepEqual(
    Object.fromEntries(registry.targets.map(({ id, supportStatus }) => [id, supportStatus])),
    { ts: 'active', cpp_sdk: 'active' },
  );
  assert.deepEqual(Object.keys(registry.templateGroups).sort(), [
    'core_c_api',
    'core_cpp',
    'core_runtime',
    'cpp_sdk',
    'foundation_core',
    'foundation_cpp',
    'foundation_ts',
    'ts',
  ]);
});

test('SDK target schema 只允许保留的 backend 与 pack kinds', () => {
  const schema = JSON.parse(readFileSync(resolve(repoRoot, 'ofsl/schema/sdk-targets.v1.schema.json'), 'utf8'));
  const targetProperties = schema.$defs.targetEntry.properties;

  assert.deepEqual([...targetProperties.supportStatus.enum].sort(), ['active']);
  assert.deepEqual([...targetProperties.backend.enum].sort(), ['native_link', 'wasm']);
  assert.deepEqual([...targetProperties.pack.properties.kind.enum].sort(), ['none', 'npm']);
});

test('staged Network unit 不要求尚未交付的 active matrix manifest', () => {
  const result = spawnSync(process.execPath, [checkerPath], {
    cwd: repoRoot,
    encoding: 'utf8',
    windowsHide: true,
  });

  assert.equal(result.error, undefined, result.error?.message);
  assert.equal(
    result.status,
    0,
    `check:sdk-target-registry 应允许 staged unit：\n${result.stdout}\n${result.stderr}`,
  );
  assert.doesNotMatch(result.stdout, /missing matrix manifest for modules\.network_/);
});
