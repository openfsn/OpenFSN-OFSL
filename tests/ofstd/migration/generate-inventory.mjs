import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, extname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { EXCLUDED_ROOTS, SCAN_ROOTS, validateMigrationInventory } from './inventory-model.mjs';
import { OFSTD_V08_RECOVERY_CANDIDATE, OFSTD_V09_PREIMAGE } from './prerequisite-model.mjs';

// 迁移盘点只生成受控源文件的能力命中与互斥 owner，不写入生成产物目录。
const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const outputPath = resolve(repoRoot, 'tests/ofstd/migration/inventory.json');
const partDirectory = resolve(repoRoot, 'tests/ofstd/migration/inventory');
const sourceCommit = gitOutput(['rev-parse', 'HEAD']);
assert.equal(sourceCommit, OFSTD_V09_PREIMAGE, 'migration inventory 必须在 eca89ca8 v0.9 preimage worktree 生成');
const formalCandidateCommit = process.env.OFSTD_V08_FORMAL_CANDIDATE
  ?? readJson('reports/release/0.8.0/ofstd_acceptance_report.json').candidateCommit;
assert.equal(formalCandidateCommit, OFSTD_V08_RECOVERY_CANDIDATE, 'inventory formalCandidateCommit 必须绑定 de7f83e1 v0.8 GO');
const sourceExtensions = new Set(['.c', '.cc', '.cpp', '.cxx', '.h', '.hpp']);
const capabilityRules = [
  { capability: 'vector-bytes', pattern: /\bstd::vector\b/ },
  { capability: 'string-text', pattern: /\bstd::(?:string|string_view|wstring)\b/ },
  { capability: 'map-set', pattern: /\bstd::(?:unordered_)?(?:map|set)\b/ },
  { capability: 'optional-value', pattern: /\bstd::optional\b/ },
  { capability: 'span-view', pattern: /\bstd::span\b|pointer.{0,40}length|length.{0,40}pointer/i },
  { capability: 'binary-helper', pattern: /\b(?:read|append)U(?:8|16|32|64)(?:Be|Le)\b/ },
  { capability: 'exception-status', pattern: /\b(?:try|catch)\s*\(?/ },
];
const behaviorByCapability = {
  'vector-bytes': ['capacity', 'order', 'ownership', 'empty', 'allocation-failure'],
  'string-text': ['utf8', 'nul', 'empty', 'canonical-bytes', 'error'],
  'map-set': ['key-equality', 'order', 'overwrite', 'missing', 'limit', 'concurrency'],
  'optional-value': ['null', 'missing', 'empty', 'out-present', 'status'],
  'span-view': ['mutability', 'borrow-lifetime', 'length', 'offset', 'overflow', 'instance-ownership'],
  'binary-helper': ['endianness', 'width', 'offset', 'truncation', 'length-prefix', 'wire-bytes'],
  'exception-status': ['status', 'message', 'name', 'callback-boundary', 'no-throw-across-c-abi'],
};

const entries = [];
for (const root of SCAN_ROOTS) {
  for (const path of collectSourceFiles(resolve(repoRoot, root))) {
    const relativePath = repoPath(path);
    const lines = readFileSync(path, 'utf8').split(/\r?\n/);
    lines.forEach((line, index) => {
      for (const rule of capabilityRules) {
        if (!rule.pattern.test(line)) continue;
        const owner = ownerForPath(relativePath);
        const boundary = boundaryForPath(relativePath);
        entries.push({
          path: relativePath,
          line: index + 1,
          symbol: extractSymbol(line),
          capability: rule.capability,
          owner,
          classification: boundary,
          consumer: consumerForPath(relativePath),
          behavior: behaviorByCapability[rule.capability],
          tests: existingTests(),
          boundary,
        });
      }
    });
  }
}

entries.sort((left, right) => (
  left.path.localeCompare(right.path)
  || left.line - right.line
  || left.capability.localeCompare(right.capability)
));

const writeSets = [...new Map(entries.map((entry) => [entry.owner, entry.owner])).keys()]
  .sort()
  .map((owner) => ({
    owner,
    paths: [...new Set(entries.filter((entry) => entry.owner === owner).map((entry) => entry.path))].sort(),
  }));

const inventory = {
  schemaVersion: '1.0.0',
  sourceCommit,
  formalCandidateCommit,
  scanRoots: [...SCAN_ROOTS],
  excludedRoots: [...EXCLUDED_ROOTS],
  entries,
  writeSets,
  summary: {
    entryCount: entries.length,
    fileCount: new Set(entries.map((entry) => entry.path)).size,
    owners: writeSets.map((writeSet) => writeSet.owner),
    capabilities: Object.fromEntries(
      [...new Set(entries.map((entry) => entry.capability))]
        .sort()
        .map((capability) => [capability, entries.filter((entry) => entry.capability === capability).length]),
    ),
  },
};

validateMigrationInventory(inventory);
mkdirSync(partDirectory, { recursive: true });
const parts = chunk(entries, 40);
const partPaths = parts.map((part, index) => {
  const name = `part-${String(index + 1).padStart(3, '0')}.jsonl`;
  writeFileSync(resolve(partDirectory, name), `${part.map((entry) => JSON.stringify(entry)).join('\n')}\n`, 'utf8');
  return `tests/ofstd/migration/inventory/${name}`;
});
const inventoryIndex = {
  schemaVersion: inventory.schemaVersion,
  sourceCommit: inventory.sourceCommit,
  formalCandidateCommit: inventory.formalCandidateCommit,
  scanRoots: inventory.scanRoots,
  excludedRoots: inventory.excludedRoots,
  parts: partPaths,
  writeSets: inventory.writeSets,
  summary: inventory.summary,
};
writeFileSync(outputPath, `${JSON.stringify(inventoryIndex, null, 2)}\n`, 'utf8');
console.log(`[OFSTD v0.9 inventory] entries=${inventory.summary.entryCount} files=${inventory.summary.fileCount} owners=${inventory.summary.owners.length} parts=${partPaths.length} output=tests/ofstd/migration/inventory.json`);

function collectSourceFiles(directory) {
  const files = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      if (!EXCLUDED_ROOTS.includes(entry.name)) files.push(...collectSourceFiles(path));
    } else if (sourceExtensions.has(extname(entry.name).toLowerCase())) {
      files.push(path);
    }
  }
  return files;
}

function repoPath(path) {
  return relative(repoRoot, path).replaceAll('\\', '/');
}

function readJson(path) {
  return JSON.parse(readFileSync(resolve(repoRoot, path), 'utf8'));
}

function gitOutput(args) {
  const result = spawnSync('git', args, { cwd: repoRoot, encoding: 'utf8', shell: false });
  if (result.status !== 0) throw new Error([result.stdout, result.stderr].filter(Boolean).join('\n'));
  return result.stdout.trim();
}

function chunk(values, size) {
  const result = [];
  for (let index = 0; index < values.length; index += size) result.push(values.slice(index, index + size));
  return result;
}

function ownerForPath(path) {
  if (path.startsWith('cpp/runtime/')) return 'M-Runtime';
  const module = path.split('/')[2];
  return `M-${module.split('_').map((part) => part[0].toUpperCase() + part.slice(1)).join('')}`;
}

function consumerForPath(path) {
  return path.startsWith('cpp/runtime/') ? 'runtime' : path.split('/')[2];
}

function boundaryForPath(path) {
  return /(?:adapter|provider|callback_bridge)/i.test(path) ? 'pal-or-adapter' : 'ordinary-core';
}

function existingTests() {
  return [
    'tests/modules/ofstd/check-matrix.mjs',
    'tests/ofstd/check-full-acceptance.mjs',
    'tests/ofstd/core/check-core-conformance.mjs',
    'tests/ofstd/capi/check-capi-conformance.mjs',
    'tests/ofstd/native/check-native.mjs',
    'tests/ofstd/wasm/check-parity.mjs',
  ].filter((path) => existsSync(resolve(repoRoot, path)));
}

function extractSymbol(line) {
  if (/\b(?:try|catch)\s*\(?/.test(line)) return 'exception_boundary';
  const functionMatch = line.match(/\b([A-Za-z_][A-Za-z0-9_]*(?:::[A-Za-z_][A-Za-z0-9_]*)*)\s*\(/);
  if (functionMatch && !['if', 'for', 'while', 'switch'].includes(functionMatch[1])) return functionMatch[1];
  const identifierMatch = line.match(/\b([A-Za-z_][A-Za-z0-9_]*)\b\s*(?:[;=,{]|$)/);
  return identifierMatch?.[1] ?? 'unclassified_site';
}
