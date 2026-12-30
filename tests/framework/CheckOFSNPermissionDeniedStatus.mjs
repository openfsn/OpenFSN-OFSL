#!/usr/bin/env node
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';

const repoRoot = resolve(import.meta.dirname, '..', '..');
const errorsRegistryPath = resolve(repoRoot, 'ofsl', 'registry', 'errors.json');
const statusHeaderPath = resolve(repoRoot, 'cpp', 'runtime', 'ofsn_status.h');
const runtimeSourcePath = resolve(repoRoot, 'cpp', 'runtime', 'ofsn_runtime.cpp');

test('OFSN_ERR_PERMISSION_DENIED 必须由 registry global 驱动并离开 reserved', () => {
  const registry = JSON.parse(readFileSync(errorsRegistryPath, 'utf8'));
  const globalEntry = registry.global?.find((entry) => entry.name === 'OFSN_ERR_PERMISSION_DENIED');
  assert.deepEqual(
    globalEntry,
    {
      name: 'OFSN_ERR_PERMISSION_DENIED',
      code: -9,
      message: 'permission denied',
    },
    'OFSN_ERR_PERMISSION_DENIED 必须作为 accepted 全局错误码进入 errors.json.global。',
  );

  assert.equal(
    registry.reserved?.some((entry) => entry.name === 'OFSN_ERR_PERMISSION_DENIED'),
    false,
    'OFSN_ERR_PERMISSION_DENIED accepted 后不得继续留在 errors.json.reserved。',
  );
});

test('OFSN_ERR_PERMISSION_DENIED 必须进入 runtime header 与 name/message 映射', () => {
  const header = readFileSync(statusHeaderPath, 'utf8');
  assert.match(
    header,
    /#define\s+OFSN_ERR_PERMISSION_DENIED\s+-9\b/,
    'ofsn_status.h 必须定义 OFSN_ERR_PERMISSION_DENIED=-9。',
  );

  const runtimeSource = readFileSync(runtimeSourcePath, 'utf8');
  assert.match(
    runtimeSource,
    /case\s+OFSN_ERR_PERMISSION_DENIED:\s*return\s+"permission denied";/,
    'ofsn_status_message() 必须把 OFSN_ERR_PERMISSION_DENIED 映射为 permission denied。',
  );
  assert.match(
    runtimeSource,
    /case\s+OFSN_ERR_PERMISSION_DENIED:\s*return\s+"OFSN_ERR_PERMISSION_DENIED";/,
    'ofsn_status_name() 必须把 -9 映射为 OFSN_ERR_PERMISSION_DENIED。',
  );
});
