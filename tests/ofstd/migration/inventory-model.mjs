import assert from 'node:assert/strict';

export const INVENTORY_SCHEMA_VERSION = '1.0.0';
export const SCAN_ROOTS = ['cpp/core', 'cpp/runtime'];
export const EXCLUDED_ROOTS = ['.git', 'build', 'dist', 'node_modules', 'temp', 'third_party', 'vendor'];
export const CAPABILITIES = [
  'vector-bytes',
  'string-text',
  'map-set',
  'optional-value',
  'span-view',
  'binary-helper',
  'exception-status',
];

export function materializeInventory(index, parts = []) {
  if (Array.isArray(index.entries)) return index;
  assert.ok(Array.isArray(index.parts) && index.parts.length > 0, 'inventory index 缺少 parts');
  assert.equal(parts.length, index.parts.length, 'inventory parts 数量不一致');
  return { ...index, entries: parts.flat() };
}

export function validateMigrationInventory(inventory) {
  assert.equal(inventory?.schemaVersion, INVENTORY_SCHEMA_VERSION, 'inventory schemaVersion 无效');
  assert.match(inventory.sourceCommit, /^[0-9a-f]{40}$/, 'inventory sourceCommit 必须是完整 commit');
  if (inventory.formalCandidateCommit !== undefined) {
    assert.match(inventory.formalCandidateCommit, /^[0-9a-f]{40}$/, 'inventory formalCandidateCommit 必须是完整 commit');
  }
  assert.deepEqual(inventory.scanRoots, SCAN_ROOTS, 'inventory scanRoots 必须覆盖且只覆盖 cpp/core 与 cpp/runtime');
  assert.deepEqual(inventory.excludedRoots, EXCLUDED_ROOTS, 'inventory excludedRoots 漂移');
  assert.ok(Array.isArray(inventory.entries) && inventory.entries.length > 0, 'inventory entries 不能为空');
  assert.ok(Array.isArray(inventory.writeSets) && inventory.writeSets.length > 0, 'inventory writeSets 不能为空');

  const entryKeys = new Set();
  const pathsToOwners = new Map();
  for (const entry of inventory.entries) {
    validateEntry(entry, entryKeys);
    const owner = pathsToOwners.get(entry.path);
    if (owner && owner !== entry.owner) {
      assert.fail(`同一文件被多个 owner 写入：${entry.path} (${owner}, ${entry.owner})`);
    }
    pathsToOwners.set(entry.path, entry.owner);
  }

  const writeSetPaths = new Set();
  for (const writeSet of inventory.writeSets) {
    assert.match(writeSet.owner, /^M-[A-Za-z][A-Za-z0-9-]*$/, 'writeSet owner 无效');
    assert.ok(Array.isArray(writeSet.paths) && writeSet.paths.length > 0, `writeSet ${writeSet.owner} 不能为空`);
    for (const path of writeSet.paths) {
      assert.equal(pathsToOwners.get(path), writeSet.owner, `writeSet 与 entry owner 不一致：${path}`);
      assert.equal(writeSetPaths.has(path), false, `写集 ownership 冲突：${path}`);
      writeSetPaths.add(path);
    }
  }
  assert.deepEqual([...writeSetPaths].sort(), [...pathsToOwners.keys()].sort(), '存在未分配或虚构的 ownership 路径');

  return {
    status: 'valid',
    entryCount: inventory.entries.length,
    fileCount: pathsToOwners.size,
    ownerCount: new Set(inventory.writeSets.map((writeSet) => writeSet.owner)).size,
  };
}
function validateEntry(entry, entryKeys) {
  assert.match(entry.path, /^cpp\/(core|runtime)\//, `entry 路径不在受控扫描面：${entry.path}`);
  assert.equal(/(^|\/)(third_party|vendor|build|dist|temp|node_modules)(\/|$)/.test(entry.path), false, `排除路径进入 inventory：${entry.path}`);
  assert.ok(Number.isInteger(entry.line) && entry.line > 0, `entry 行号无效：${entry.path}`);
  assert.match(entry.symbol, /^[A-Za-z_][A-Za-z0-9_:~]*$/, `entry symbol 无效：${entry.path}:${entry.line}`);
  assert.ok(CAPABILITIES.includes(entry.capability), `entry capability 无效：${entry.capability}`);
  assert.match(entry.owner, /^M-[A-Za-z][A-Za-z0-9-]*$/, `entry owner 无效：${entry.path}`);
  assert.ok(['ordinary-core', 'pal-or-adapter'].includes(entry.classification), `entry classification 无效：${entry.path}`);
  assert.ok(['ordinary-core', 'pal-or-adapter'].includes(entry.boundary), `entry boundary 无效：${entry.path}`);
  assert.match(entry.consumer, /^[a-z][a-z0-9_-]*$/, `entry consumer 无效：${entry.path}`);
  assert.ok(Array.isArray(entry.behavior) && entry.behavior.length > 0, `entry 缺少可观察行为：${entry.path}:${entry.line}`);
  assert.ok(Array.isArray(entry.tests) && entry.tests.length > 0, `entry 缺少现有测试映射：${entry.path}:${entry.line}`);
  assert.ok(entry.tests.every((path) => typeof path === 'string' && path.length > 0), `entry tests 无效：${entry.path}:${entry.line}`);
  const key = `${entry.path}:${entry.line}:${entry.capability}`;
  assert.equal(entryKeys.has(key), false, `inventory entry 重复：${key}`);
  entryKeys.add(key);
}
