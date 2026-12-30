import assert from 'node:assert/strict';
import test from 'node:test';

import { sha256OfCanonicalJson } from '../../../scripts/release/lib/release-utils.mjs';

import {
  createCutoverAppliedManifest,
  createCutoverReadyReceipt,
  validateCutoverAppliedManifest,
  validateCutoverReadyReceipt,
} from './finalCandidateModel.mjs';
import { currentModulesReceiptModelInputs as precutoverInputs } from './currentReceiptModelFixture.mjs';

test('CUTOVER_READY 复用三层 receipt、allowlist、closure 并绑定 case allocation', () => {
  const inputs = precutoverInputs();
  const receipt = createCutoverReadyReceipt({ ...inputs, allowHistoricalEvidence: true });
  validateCutoverReadyReceipt(receipt, { ...inputs, allowHistoricalEvidence: true });
  assert.equal(receipt.receiptName, 'CUTOVER_READY');
  assert.equal(receipt.status, 'cutover-ready');
  assert.equal(receipt.migrationRunId, inputs.candidate.migrationRunId);
  assert.equal(receipt.coverage.caseAllocationCoverageDigest,
    inputs.candidate.receiptCoverageDigestMap.caseAllocation);
});

test('CUTOVER_APPLIED 创建 revision+1 clean candidate 并冻结 candidateInputs', () => {
  const inputs = precutoverInputs();
  const ready = createCutoverReadyReceipt({ ...inputs, allowHistoricalEvidence: true });
  const applied = createCutoverAppliedManifest({
    ...inputs,
    cutoverReadyReceipt: ready,
    postCutoverSourceTreeDigest: 'a'.repeat(64),
    cutoverDigest: 'b'.repeat(64),
    sourceCommit: 'c'.repeat(40),
    candidateId: 'candidate-v2-clean-001',
    version: '2.0.0',
    allowHistoricalEvidence: true,
  });
  validateCutoverAppliedManifest({
    manifest: applied,
    predecessor: inputs.candidate,
    cutoverReadyReceipt: ready,
    allowHistoricalEvidence: true,
  });
  assert.equal(applied.status, 'cutover-applied');
  assert.equal(applied.manifestRevision, inputs.candidate.manifestRevision + 1);
  assert.equal(applied.candidateId, 'candidate-v2-clean-001');
  assert.deepEqual(applied.requiredProfiles.map(({ profile }) => profile), ['crypto', 'filesystem', 'logger', 'ofstd']);
  assert.equal(applied.candidateInputs.cutoverDigest, applied.cutoverDigest);
  assert.equal(applied.candidateInputs.postCutoverSourceTreeDigest, applied.sourceTreeDigest);
  assert.equal(applied.receipts.cutoverReceipt.oldSurfaceNegativeDigest,
    sha256OfCanonicalJson(inputs.oldSurfaceNegative));
});

test('CUTOVER_READY/CUTOVER_APPLIED 对 migration、digest、candidate identity 和 toolchain 漂移 fail-closed', () => {
  const inputs = precutoverInputs();
  const ready = createCutoverReadyReceipt({ ...inputs, allowHistoricalEvidence: true });
  assert.throws(() => validateCutoverReadyReceipt({ ...ready, migrationRunId: 'd'.repeat(64) }, { ...inputs, allowHistoricalEvidence: true }));
  assert.throws(() => createCutoverAppliedManifest({
    ...inputs, cutoverReadyReceipt: ready, postCutoverSourceTreeDigest: '', cutoverDigest: 'b'.repeat(64),
    sourceCommit: 'c'.repeat(40), candidateId: 'candidate', version: '2.0.0', allowHistoricalEvidence: true,
  }));
  const applied = createCutoverAppliedManifest({
    ...inputs, cutoverReadyReceipt: ready, postCutoverSourceTreeDigest: 'a'.repeat(64), cutoverDigest: 'b'.repeat(64),
    sourceCommit: 'c'.repeat(40), candidateId: 'candidate', version: '2.0.0', allowHistoricalEvidence: true,
  });
  assert.throws(() => validateCutoverAppliedManifest({
    manifest: { ...applied, candidateInputs: { ...applied.candidateInputs, toolchain: { node: 'drift' } } },
    predecessor: inputs.candidate, cutoverReadyReceipt: ready, allowHistoricalEvidence: true,
  }));
});
