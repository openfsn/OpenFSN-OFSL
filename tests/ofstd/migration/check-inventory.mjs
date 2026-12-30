import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { materializeInventory, validateMigrationInventory } from './inventory-model.mjs';
import { OFSTD_V08_RECOVERY_BASE, OFSTD_V09_PREIMAGE } from './prerequisite-model.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const inventoryPath = 'tests/ofstd/migration/inventory.json';
const formalReport = readJson('reports/release/0.8.0/ofstd_acceptance_report.json');
const inventoryIndex = readJson(inventoryPath);
const inventory = materializeInventory(inventoryIndex, inventoryIndex.parts.map((path) => readJsonLines(path)));
const head = gitOutput(['rev-parse', 'HEAD']);

assert.equal(inventory.formalCandidateCommit, formalReport.candidateCommit, 'inventory 未绑定 v0.8 formal candidate');
assert.equal(inventory.sourceCommit, OFSTD_V09_PREIMAGE, 'inventory 未绑定唯一 v0.9 preimage');
assert.equal(gitStatus(['merge-base', '--is-ancestor', OFSTD_V09_PREIMAGE, head]), 0, 'inventory HEAD 不在 v0.9 preimage 之后');
assert.equal(gitStatus(['merge-base', '--is-ancestor', inventory.sourceCommit, head]), 0, 'inventory source commit 不是当前 HEAD 祖先');
assert.equal(
  gitStatus(['diff', '--quiet', OFSTD_V08_RECOVERY_BASE, inventory.sourceCommit, '--', 'cpp/runtime', 'cpp/core']),
  0,
  'c2 到 eca preimage 不得改变 cpp/runtime 或 cpp/core 语义面',
);
const dirtyCore = gitLines(['status', '--porcelain=v1', '--untracked-files=all'])
  .map((line) => line.slice(2).trimStart().replaceAll('\\', '/'))
  .filter((path) => path.startsWith('cpp/runtime/') || path.startsWith('cpp/core/'));
assert.deepEqual(dirtyCore, [], `迁移 inventory 生成后 Core/Runtime 出现未知 dirty：${dirtyCore.join(', ')}`);

const result = validateMigrationInventory(inventory);
console.log(`[OFSTD v0.9 inventory] ${result.status} entries=${result.entryCount} files=${result.fileCount} owners=${result.ownerCount} source=${inventory.sourceCommit}`);

function readJson(path) {
  return JSON.parse(readFileSync(resolve(repoRoot, path), 'utf8'));
}

function readJsonLines(path) {
  return readFileSync(resolve(repoRoot, path), 'utf8')
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}
function gitOutput(args) {
  const result = spawnSync('git', args, { cwd: repoRoot, encoding: 'utf8', shell: false });
  assert.equal(result.status, 0, [result.stdout, result.stderr].filter(Boolean).join('\n'));
  return result.stdout.trim();
}

function gitLines(args) {
  const output = gitOutput(args);
  return output ? output.split(/\r?\n/).filter(Boolean) : [];
}

function gitStatus(args) {
  return spawnSync('git', args, { cwd: repoRoot, shell: false }).status;
}
