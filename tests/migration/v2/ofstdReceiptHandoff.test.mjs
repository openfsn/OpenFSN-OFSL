import assert from 'node:assert/strict';
import test from 'node:test';
import { currentOfstdReceiptModelInputs } from './currentReceiptModelFixture.mjs';

import {
  createOfstdReceipt,
  transitionCandidateToOfstdGreen,
  validateOfstdReceipt,
  validateOfstdTransition,
} from './ofstdReceiptModel.mjs';

test('OFSTD_GREEN 必须聚合 Wave1/Wave2、Aggregate 与 Bindings 并追加 manifest r3', () => {
  const candidate = currentContractCandidate();
  const contractReceipt = currentContractReceipt();
  const evidence = acceptedEvidence(candidate);
  const receipt = createOfstdReceipt({ candidate, contractReceipt, evidence });
  const transitioned = transitionCandidateToOfstdGreen({ candidate, receipt });

  validateOfstdReceipt(receipt, { candidate, contractReceipt });
  validateOfstdTransition({ candidate: transitioned, receipt, contractReceipt });

  assert.equal(receipt.receiptName, 'OFSTD_GREEN');
  assert.equal(receipt.status, 'ofstd-green');
  assert.equal(receipt.subReceipts.wave1.receiptName, 'OFSTD_WAVE1_GREEN');
  assert.equal(receipt.subReceipts.wave2.receiptName, 'OFSTD_WAVE2_GREEN');
  assert.equal(receipt.aggregateEvidence.targetRowCount, 42);
  assert.equal(receipt.bindingEvidence.publicMethodCount, 220);
  assert.equal(transitioned.status, 'ofstd-green');
  assert.equal(transitioned.manifestRevision, 3);
  assert.equal(transitioned.previousManifestDigest, candidate.manifestDigest);
  assert.equal(transitioned.receipts.ofstdReceipt.receiptDigest, receipt.receiptDigest);
  assert.equal(transitioned.receiptCoverageDigestMap.ofstd, receipt.coverageDigest);
  assert.equal(transitioned.semanticCoreEvidence.receiptDigest, receipt.receiptDigest);
  assert.equal(
    transitioned.requiredProfiles.find((profile) => profile.profile === 'ofstd').stage,
    'ofstd-green',
  );
});

test('缺少任一 Wave sub-receipt 必须拒绝签发 OFSTD_GREEN', () => {
  const candidate = currentContractCandidate();
  const contractReceipt = currentContractReceipt();
  const evidence = acceptedEvidence(candidate);
  delete evidence.wave2;

  assert.throws(
    () => createOfstdReceipt({ candidate, contractReceipt, evidence }),
    /Wave2|wave2|OFSTD_WAVE2_GREEN/u,
  );
});

test('Bindings 未覆盖 12 units / 220 methods 必须拒绝签发 OFSTD_GREEN', () => {
  const candidate = currentContractCandidate();
  const contractReceipt = currentContractReceipt();
  const evidence = acceptedEvidence(candidate);
  evidence.bindings.publicMethodCount = 219;

  assert.throws(
    () => createOfstdReceipt({ candidate, contractReceipt, evidence }),
    /220/u,
  );
});

test('receipt 与最新 contract r2 不同 migration run 时必须 fail-closed', () => {
  const candidate = currentContractCandidate();
  const contractReceipt = currentContractReceipt();
  const evidence = acceptedEvidence(candidate);
  evidence.migrationRunId = 'f'.repeat(64);

  assert.throws(
    () => createOfstdReceipt({ candidate, contractReceipt, evidence }),
    /migrationRunId/u,
  );
});

test('OFSTD receipt 必须只保留 source coverage 摘要并守住 40K 上限', () => {
  const candidate = currentContractCandidate();
  const contractReceipt = currentContractReceipt();
  const evidence = acceptedEvidence(candidate);
  evidence.sourceCoverage.pathDigestMap = Object.fromEntries(
    Array.from({ length: 500 }, (_, index) => [`tests/ofstd/generated-${index}.mjs`, 'a'.repeat(64)]),
  );

  const receipt = createOfstdReceipt({ candidate, contractReceipt, evidence });

  assert.deepEqual(receipt.coverage.sourceCoverage, {
    pathCount: evidence.sourceCoverage.pathCount,
    digest: evidence.sourceCoverage.digest,
  });
  assert.ok(Buffer.byteLength(JSON.stringify(receipt), 'utf8') < 40_000);
});

function currentContractCandidate() {
  const candidate = currentOfstdReceiptModelInputs().ofstdReceipt.previousManifestSnapshot;
  assert.equal(candidate.status, 'contract-green');
  assert.equal(candidate.manifestRevision, 2);
  return candidate;
}

function currentContractReceipt() {
  return currentOfstdReceiptModelInputs().contractReceipt;
}

function acceptedEvidence(candidate) {
  return {
    schemaVersion: 'ofsl-ofstd-green-evidence-v1',
    migrationRunId: candidate.migrationRunId,
    sourceCoverage: {
      pathCount: 83,
      digest: '1'.repeat(64),
    },
    wave1: {
      receiptName: 'OFSTD_WAVE1_GREEN',
      stage: 'ofstd-wave1',
      targetRowCount: 70,
      resultDigest: '2'.repeat(64),
    },
    wave2: {
      receiptName: 'OFSTD_WAVE2_GREEN',
      stage: 'ofstd-wave2',
      targetRowCount: 140,
      methodAnchorCount: 106,
      resultDigest: '3'.repeat(64),
    },
    aggregate: {
      stage: 'ofstd-aggregate',
      targetRowCount: 42,
      unitCount: 11,
      deletedMethodCount: 24,
      resultDigest: '4'.repeat(64),
    },
    bindings: {
      stage: 'ofstd-bindings',
      unitCount: 12,
      publicMethodCount: 220,
      sharedVectorCount: 112,
      nativeVectorCount: 102,
      wasmVectorCount: 102,
      skippedVectorCount: 0,
      resultDigest: '5'.repeat(64),
    },
    performance: {
      totalDurationMs: 1,
      stageDurationsMs: { wave1: 1, wave2: 0, aggregate: 0, bindings: 0 },
      stageModes: { wave1: 'executed', wave2: 'executed', aggregate: 'executed', bindings: 'executed' },
    },
  };
}
