import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, readdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, relative, resolve } from 'node:path';

import { repoRoot } from './prerequisite-model.mjs';
import {
  SURFACE_ARCHIVE_DIRECTORY,
  buildSurfaceInventory,
  encodeSurfaceInventoryArchive,
} from './surface-inventory-model.mjs';

const prerequisitePath = resolve(repoRoot, 'tests/ofstd/contracts/prerequisite-freeze.json');
const outputPath = resolve(repoRoot, 'tests/ofstd/contracts/surface-inventory.json');
const prerequisite = JSON.parse(readFileSync(prerequisitePath, 'utf8'));
const inventory = buildSurfaceInventory(prerequisite);
const archive = encodeSurfaceInventoryArchive(inventory);
const archiveRoot = resolve(repoRoot, SURFACE_ARCHIVE_DIRECTORY);

mkdirSync(archiveRoot, { recursive: true });
for (const name of readdirSync(archiveRoot)) {
  if (!/^part-\d+\.jsonl$/.test(name)) continue;
  const path = resolve(archiveRoot, name);
  assertManagedPart(path);
  assert.ok(statSync(path).isFile(), `受管 archive part 不是文件：${name}`);
  unlinkSync(path);
}
for (const part of archive.parts) {
  const path = resolve(repoRoot, part.path);
  assertManagedPart(path);
  writeFileSync(path, part.content, 'utf8');
}
writeFileSync(outputPath, `${JSON.stringify(archive.index, null, 2)}\n`, 'utf8');
console.log(`[OFSTD v0.8 surface] generated ${inventory.summary.functions} functions, ${inventory.summary.types} types, ${archive.parts.length} archive parts`);

function assertManagedPart(path) {
  const normalized = resolve(path);
  const child = relative(archiveRoot, normalized);
  assert.ok(child && !child.startsWith('..') && !child.includes(':') && dirname(normalized) === archiveRoot,
    `archive part 超出受管目录：${path}`);
  assert.match(basename(normalized), /^part-\d+\.jsonl$/, `archive part 文件名无效：${path}`);
}
