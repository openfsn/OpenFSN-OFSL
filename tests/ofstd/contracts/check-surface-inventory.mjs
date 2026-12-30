import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { basename, dirname, relative, resolve } from 'node:path';

import { repoRoot } from './prerequisite-model.mjs';
import {
  MAX_PERSISTED_FILE_BYTES,
  SURFACE_ARCHIVE_DIRECTORY,
  assertSurfaceInventoryCurrent,
  loadSurfaceInventoryArchive,
} from './surface-inventory-model.mjs';

const canonicalIndexPath = resolve(repoRoot, 'tests/ofstd/contracts/surface-inventory.json');
const inventoryPath = parseInventoryPath(process.argv.slice(2));
if (!existsSync(inventoryPath)) {
  throw new Error('缺少机器可读公开面清单：tests/ofstd/contracts/surface-inventory.json');
}

const indexSource = readFileSync(inventoryPath, 'utf8');
assert.ok(Buffer.byteLength(indexSource, 'utf8') < MAX_PERSISTED_FILE_BYTES,
  'surface inventory index 超过 40K');
const index = JSON.parse(indexSource);
const archiveRoot = inventoryPath === canonicalIndexPath
  ? resolve(repoRoot, SURFACE_ARCHIVE_DIRECTORY)
  : resolve(dirname(inventoryPath), 'surface-inventory');
const registeredParts = index.parts.map((part) => basename(part.path));
const actualParts = readdirSync(archiveRoot)
  .filter((name) => /^part-\d+\.jsonl$/.test(name))
  .sort();
assert.deepEqual(actualParts, [...registeredParts].sort(), 'surface archive 存在未登记或缺失的 part');
const inventory = loadSurfaceInventoryArchive(index, (partPath) => readFileSync(resolve(archiveRoot, basename(partPath)), 'utf8'));
assertSurfaceInventoryCurrent(inventory);
console.log(`[OFSTD v0.8 surface] ${inventory.summary.publicFunctions} public functions (${inventory.summary.functions} service + ${inventory.summary.globalSymbols} Foundation global), ${inventory.summary.types} types, ${inventory.summary.constants} constants, ${inventory.summary.errors} errors, ${inventory.summary.resources} resources, ${index.parts.length} archive parts`);

function parseInventoryPath(args) {
  if (args.length === 0) return canonicalIndexPath;
  assert.deepEqual(args.slice(0, 1), ['--index'], '仅支持 --index <repo/temp 内索引>');
  assert.equal(args.length, 2, '仅支持 --index <repo/temp 内索引>');
  const indexPath = resolve(repoRoot, args[1]);
  const tempRoot = resolve(repoRoot, 'temp');
  const child = relative(tempRoot, indexPath);
  assert.ok(child && !child.startsWith('..') && !child.includes(':'), `--index 必须位于 repo temp：${args[1]}`);
  return indexPath;
}
