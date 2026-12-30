import assert from 'node:assert/strict';
import test from 'node:test';

import { validateMigrationInventory } from './inventory-model.mjs';

function passingInventory() {
  return {
    schemaVersion: '1.0.0',
    sourceCommit: 'a'.repeat(40),
    scanRoots: ['cpp/core', 'cpp/runtime'],
    excludedRoots: ['.git', 'build', 'dist', 'node_modules', 'temp', 'third_party', 'vendor'],
    entries: [
      {
        path: 'cpp/core/memory_buffer/memory_buffer_core.cpp',
        line: 10,
        symbol: 'bytesCopy',
        capability: 'vector-bytes',
        owner: 'M-Memory',
        classification: 'ordinary-core',
        consumer: 'memory_buffer',
        behavior: ['capacity', 'order', 'ownership', 'empty', 'allocation-failure'],
        tests: ['tests/modules/ofstd/check-matrix.mjs'],
        boundary: 'ordinary-core',
      },
      {
        path: 'cpp/runtime/ofsn_context.cpp',
        line: 17,
        symbol: 'permissions',
        capability: 'string-text',
        owner: 'M-Runtime',
        classification: 'pal-or-adapter',
        consumer: 'runtime',
        behavior: ['utf8', 'nul', 'empty', 'error'],
        tests: ['tests/ofstd/check-full-acceptance.mjs'],
        boundary: 'pal-or-adapter',
      },
    ],
    writeSets: [
      { owner: 'M-Memory', paths: ['cpp/core/memory_buffer/memory_buffer_core.cpp'] },
      { owner: 'M-Runtime', paths: ['cpp/runtime/ofsn_context.cpp'] },
    ],
  };
}

test('inventory 必须包含可追踪字段与互斥 ownership', () => {
  assert.equal(validateMigrationInventory(passingInventory()).status, 'valid');
});

test('inventory 不能漏掉 tests、behavior 或 owner', () => {
  const input = passingInventory();
  input.entries[0].tests = [];
  assert.throws(() => validateMigrationInventory(input), /tests|测试|行为|owner|字段/);
});

test('第三方路径不得进入普通迁移 inventory', () => {
  const input = passingInventory();
  input.entries[0].path = 'cpp/core/third_party/foreign.cpp';
  assert.throws(() => validateMigrationInventory(input), /第三方|排除|路径/);
});

test('同一文件不得被多个 owner 写入', () => {
  const input = passingInventory();
  input.writeSets[1].paths.push(input.writeSets[0].paths[0]);
  assert.throws(() => validateMigrationInventory(input), /owner|ownership|冲突|互斥/);
});
