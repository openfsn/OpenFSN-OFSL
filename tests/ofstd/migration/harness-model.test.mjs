import assert from 'node:assert/strict';
import test from 'node:test';

import {
  compareBehaviorSnapshots,
  scanUsage,
  validateStoredHarnessArtifacts,
  validateHarnessManifest,
} from './harness-model.mjs';

const manifest = {
  schemaVersion: '1.0.0',
  runner: 'tests/ofstd/migration/check-harness.mjs',
  inventoryPath: 'tests/ofstd/migration/inventory.json',
  historicalSnapshotPath: 'tests/ofstd/migration/behavior-snapshot.json',
  currentSnapshotPath: 'tests/ofstd/migration/behavior-snapshot-rfc0029-current-v1.json',
  usageReportPath: 'tests/ofstd/migration/usage-report.json',
  corpusPaths: ['tests/modules/ofstd/check-matrix.mjs'],
};

test('共享 harness manifest 必须只有一个 runner 与明确 corpus', () => {
  assert.equal(validateHarnessManifest(manifest).status, 'valid');
});
test('普通 Core 直接 STL 必须产生可判定 RED finding', () => {
  const result = scanUsage([
    { path: 'cpp/core/memory_buffer/memory_buffer_core.cpp', text: 'std::vector<std::uint8_t> bytes;' },
  ], { allowlist: [] });
  assert.equal(result.findings.length, 1);
  assert.equal(result.findings[0].category, 'vector-bytes');
});

test('精确 PAL allowlist 与 third-party 边界不得产生误报', () => {
  const result = scanUsage([
    { path: 'cpp/runtime/ofsn_clock_provider.h', text: 'std::vector<int> providerState;' },
    { path: 'third_party/example/source.cpp', text: 'std::vector<int> upstreamState;' },
  ], {
    allowlist: [{ path: 'cpp/runtime/ofsn_clock_provider.h', categories: ['vector-bytes'], reason: '宿主 provider 签名边界' }],
  });
  assert.deepEqual(result.findings, []);
});

test('行为 snapshot 对 status、wire、ownership 漂移必须 fail-closed', () => {
  const baseline = {
    schemaVersion: '1.0.0',
    cases: [{ id: 'bytes-empty', status: 0, wire: '00', ownership: 'ofsn_alloc' }],
  };
  assert.equal(compareBehaviorSnapshots(baseline, structuredClone(baseline)).status, 'identical');
  const changed = structuredClone(baseline);
  changed.cases[0].wire = '01';
  assert.throws(() => compareBehaviorSnapshots(baseline, changed), /snapshot|wire|漂移/);
});

test('RFC-0029 current snapshot 可与不可变 historical baseline 分离', () => {
  const historicalManifest = {
    module: 'numeric',
    adapters: { node: { packageDir: 'dist/node/numeric' } },
  };
  const currentManifest = { module: 'numeric' };
  const historicalSnapshot = {
    schemaVersion: '1.0.0',
    sourceCommit: 'e'.repeat(40),
    formalCandidateCommit: 'd'.repeat(40),
    source: 'tests/modules/ofstd',
    cases: [{ id: 'numeric/manifest', unit: 'numeric', kind: 'manifest', manifest: historicalManifest }],
  };
  const currentSnapshot = {
    ...historicalSnapshot,
    cases: [{ id: 'numeric/manifest', unit: 'numeric', kind: 'manifest', manifest: currentManifest }],
  };
  const currentManifestSelector = {
    ...manifest,
    historicalSnapshotPath: 'tests/ofstd/migration/behavior-snapshot.json',
    currentSnapshotPath: 'tests/ofstd/migration/behavior-snapshot-rfc0029-current-v1.json',
  };
  const usageReport = {
    schemaVersion: '1.0.0',
    sourceCommit: 'e'.repeat(40),
    formalCandidateCommit: 'd'.repeat(40),
    status: 'baseline-red',
    scanner: 'tests/ofstd/migration/check-harness.mjs',
    scannedFiles: 1,
    findingCount: 1,
    parts: ['tests/ofstd/migration/usage-report/part-001.jsonl'],
  };

  assert.equal(validateStoredHarnessArtifacts({
    manifest: currentManifestSelector,
    usageReport,
    usageParts: [[{ path: 'cpp/core/example.cpp', line: 1, category: 'vector-bytes' }]],
    historicalSnapshot,
    currentSnapshot,
    liveSnapshot: structuredClone(currentSnapshot),
  }).status, 'valid');
});

test('manifest 禁止按 module 复制 runner', () => {
  const invalid = { ...manifest, runner: 'tests/ofstd/migration/check-memory-harness.mjs' };
  assert.throws(() => validateHarnessManifest(invalid), /共享|runner|唯一/);
});

test('只读 harness 校验必须绑定已有 baseline 与 part 计数', () => {
  const usageReport = {
    schemaVersion: '1.0.0',
    sourceCommit: 'e'.repeat(40),
    formalCandidateCommit: 'd'.repeat(40),
    status: 'baseline-red',
    scanner: 'tests/ofstd/migration/check-harness.mjs',
    scannedFiles: 1,
    findingCount: 1,
    parts: ['tests/ofstd/migration/usage-report/part-001.jsonl'],
  };
  const historicalSnapshot = {
    schemaVersion: '1.0.0',
    sourceCommit: 'e'.repeat(40),
    formalCandidateCommit: 'd'.repeat(40),
    source: 'tests/modules/ofstd',
    cases: [{ id: 'numeric/manifest', unit: 'numeric', kind: 'manifest', manifest: { module: 'numeric' } }],
  };
  const currentSnapshot = structuredClone(historicalSnapshot);

  assert.equal(validateStoredHarnessArtifacts({
    manifest,
    usageReport,
    usageParts: [[{ path: 'cpp/core/example.cpp', line: 1, category: 'vector-bytes' }]],
    historicalSnapshot,
    currentSnapshot,
    liveSnapshot: structuredClone(currentSnapshot),
  }).status, 'valid');

  assert.throws(() => validateStoredHarnessArtifacts({
    manifest,
    usageReport: { ...usageReport, findingCount: 2 },
    usageParts: [[{ path: 'cpp/core/example.cpp', line: 1, category: 'vector-bytes' }]],
    historicalSnapshot,
    currentSnapshot,
    liveSnapshot: structuredClone(currentSnapshot),
  }), /findingCount|part/);
});
