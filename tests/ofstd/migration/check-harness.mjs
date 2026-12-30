import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  OFSTD_UNITS,
  loadUnitManifest,
  loadUnitVectors,
} from '../native/conformance-corpus.mjs';
import { materializeInventory, validateMigrationInventory } from './inventory-model.mjs';
import {
  compareBehaviorSnapshots,
  scanUsage,
  validateStoredHarnessArtifacts,
  validateHarnessManifest,
} from './harness-model.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const checkOnly = process.argv.includes('--check');
const writeCurrentSnapshot = process.argv.includes('--write-current-snapshot');
const inventoryPath = 'tests/ofstd/migration/inventory.json';
const historicalSnapshotPath = 'tests/ofstd/migration/behavior-snapshot.json';
const currentSnapshotPath = 'tests/ofstd/migration/behavior-snapshot-rfc0029-current-v1.json';
const usageReportPath = 'tests/ofstd/migration/usage-report.json';
const manifestPath = 'tests/ofstd/migration/harness-manifest.json';
const formalCandidateCommit = process.env.OFSTD_V08_FORMAL_CANDIDATE
  ?? readJson('reports/release/0.8.0/ofstd_acceptance_report.json').candidateCommit;
const inventoryIndex = readJson(inventoryPath);
const inventory = materializeInventory(inventoryIndex, inventoryIndex.parts.map((path) => readJsonLines(path)));
const sourceCommit = inventory.sourceCommit;

validateMigrationInventory(inventory);
assert.equal(inventory.formalCandidateCommit, formalCandidateCommit, 'harness baseline 未绑定 v0.8 formal candidate');
const manifest = {
  schemaVersion: '1.0.0',
  runner: 'tests/ofstd/migration/check-harness.mjs',
  inventoryPath,
  historicalSnapshotPath,
  currentSnapshotPath,
  usageReportPath,
  corpusPaths: corpusPaths(),
};
validateHarnessManifest(manifest);

const fixtureUsage = scanUsage([
  { path: 'cpp/core/migration-negative.cpp', text: readFixture('ordinary-core-negative.cpp') },
  { path: 'cpp/runtime/ofsn_clock_provider.h', text: readFixture('pal-adapter-allowed.cpp') },
  { path: 'third_party/example/source.cpp', text: readFixture('third-party-allowed.cpp') },
], {
  allowlist: [{
    path: 'cpp/runtime/ofsn_clock_provider.h',
    categories: ['vector-bytes'],
    reason: '宿主 provider 签名边界',
  }],
});
assert.equal(fixtureUsage.findings.length, 1, '共享 usage fixture 未产生唯一 RED finding');
assert.equal(fixtureUsage.findings[0].path, 'cpp/core/migration-negative.cpp');

const snapshot = buildBehaviorSnapshot();
compareBehaviorSnapshots(snapshot, structuredClone(snapshot));

if (checkOnly) {
  const storedManifest = readJson(manifestPath);
  assert.deepEqual(storedManifest, manifest, 'harness manifest 与唯一 runner/corpus 期望不一致');
  const storedUsageReport = readJson(usageReportPath);
  const usageParts = storedUsageReport.parts.map((path) => readJsonLines(path));
  const historicalSnapshot = readJson(historicalSnapshotPath);
  const currentSnapshot = readJson(currentSnapshotPath);
  const validation = validateStoredHarnessArtifacts({
    manifest: storedManifest,
    usageReport: storedUsageReport,
    usageParts,
    historicalSnapshot,
    currentSnapshot,
    liveSnapshot: snapshot,
  });
  console.log(`[OFSTD v0.9 harness] mode=check manifest=valid historicalSnapshot=retained currentSnapshot=matched baselineFindings=${validation.findingCount} snapshotCases=${validation.caseCount} blockingGate=disabled`);
} else if (writeCurrentSnapshot) {
  writeJson(currentSnapshotPath, snapshot);
  console.log(`[OFSTD migration harness] mode=write-current-snapshot path=${currentSnapshotPath} cases=${snapshot.cases.length}`);
} else {
  throw new Error('必须显式使用 --check 或 --write-current-snapshot；禁止刷新 historical snapshot。');
}

function buildBehaviorSnapshot() {
  const cases = [];
  for (const unit of OFSTD_UNITS) {
    const unitManifest = loadUnitManifest(unit);
    cases.push({
      id: `${unit.name}/manifest`,
      unit: unit.name,
      kind: 'manifest',
      manifest: unitManifest,
    });
    if (unit.vectors) {
      for (const vector of loadUnitVectors(unit)) {
        cases.push({
          id: `${unit.name}/${vector.id}`,
          unit: unit.name,
          kind: 'vector',
          method: vector.method ?? vector.operation ?? null,
          expected: vector.expect ?? null,
        });
      }
    }
  }
  cases.sort((left, right) => left.id.localeCompare(right.id));
  return {
    schemaVersion: '1.0.0',
    sourceCommit,
    formalCandidateCommit,
    source: 'tests/modules/ofstd',
    cases,
  };
}

function corpusPaths() {
  return OFSTD_UNITS.flatMap((unit) => [
    `tests/modules/ofstd/${unit.manifest}`,
    ...(unit.vectors ? [`tests/modules/ofstd/${unit.vectors}`] : []),
  ]).sort();
}

function readFixture(name) {
  return readText(`tests/fixtures/ofstd-migration/${name}`);
}

function readJson(path) {
  return JSON.parse(readText(path));
}

function readJsonLines(path) {
  return readText(path).split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line));
}

function readText(path) {
  return readFileSync(resolve(repoRoot, path), 'utf8');
}

function writeJson(path, value) {
  writeFileSync(resolve(repoRoot, path), `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}
