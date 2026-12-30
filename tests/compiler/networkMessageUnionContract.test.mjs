import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { test } from 'node:test';

const repoRoot = resolve(import.meta.dirname, '..', '..');
const sourcePath = 'ofsl/dsl/modules/network_capability/network_capability.ofsl.ts';
const outputRoot = 'temp/network-v2/message-union-contract';

test('NetworkMessage 编译为公开判别联合，variant payload 保持 string/raw bytes', () => {
  const result = spawnSync(process.execPath, [
    'scripts/compiler/compile-dsl.mjs',
    sourcePath,
    '--profile', 'v2',
    '--out-dir', outputRoot,
  ], { cwd: repoRoot, encoding: 'utf8' });

  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  for (const lane of ['ir', 'idl']) {
    const artifact = JSON.parse(readFileSync(resolve(
      repoRoot,
      outputRoot,
      `ofsl/${lane}/network_capability/network_capability${lane === 'ir' ? '.ir' : ''}.json`,
    ), 'utf8'));
    assert.equal(artifact.types.NetworkMessage?.kind, 'union');
    assert.equal(artifact.types.NetworkMessage?.discriminator, 'kind');
    assert.deepEqual(artifact.types.NetworkMessage?.variants, [
      { tag: 'text', fields: [{ name: 'text', type: { type: 'string' } }] },
      { tag: 'binary', fields: [{ name: 'data', type: { type: 'NetworkBytes' } }] },
    ]);
    assert.equal(artifact.types.NetworkMessageKind, undefined, '逻辑 union 不得再维护重复 enum 真源');
  }
});
