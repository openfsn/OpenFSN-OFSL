import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

import { OFSL_FAST_STAGE_NAMES } from '../../../scripts/ci/ofsl-ci.mjs';
import { readCanonicalContractTestEvidence, validateCanonicalContractTestEvidence, validateContractTestEvidenceSnapshot, withEvidenceDigest } from './contractReceiptEvidence.mjs';
import { repoRoot } from './inventoryModel.mjs';

test('当前 contract evidence 绑定 Plan0045 本轮记录并使用真实 fast stage 数', () => {
  const evidence = readCanonicalContractTestEvidence();
  // 正式 proof 可由 section 操作落盘；文件后缀不代替内部 operation/phase/file 身份。
  validateCanonicalContractTestEvidence(evidence);
  const records = new Map(evidence.records.map((record) => [record.id, record]));

  assert.equal(evidence.planAcceptance.path,
    'docs/_tooling/plan/0045-plan0042-batched-closure-goal-plan.md');
  assert.equal(evidence.ciAcceptance.path,
    'docs/_tooling/plan/0045-plan0042-batched-closure-goal-plan.md');
  assert.equal(records.get('contractReceiptHandoff').count, 7);
  assert.equal(records.get('contractReceiptHandoff').parts, 7);
  assert.equal(records.get('batchA').count, 351);
  assert.equal(records.get('batchA').parts, 20);
  assert.equal(records.get('ciFast').count, OFSL_FAST_STAGE_NAMES.length);
  assert.equal(records.get('ciFast').parts, OFSL_FAST_STAGE_NAMES.length);
  assert.equal(records.get('ofstdCaseGraph').count, 4);
  assert.equal(records.get('ofstdCaseGraph').parts, 3);
});

test('冻结的旧 schema2 evidence 仅离线校验，不作为当前 canonical fallback', () => {
  const receiptPath = resolve(repoRoot, 'reports/migrations/v2/contract-receipt.json');
  const receipt = JSON.parse(readFileSync(receiptPath, 'utf8'));
  const evidence = receipt.testEvidence;

  assert.equal(evidence.planAcceptance.path,
    'docs/_tooling/plan/0037-ofsl-v2-common-contract-foundation-plan.md');
  assert.equal(evidence.ciAcceptance.path, 'docs/ci/OFSL-CI-MVP.md');
  assert.equal(evidence.records.find((record) => record.id === 'contractReceiptHandoff').count, 23);
  assert.equal(evidence.records.find((record) => record.id === 'ciFast').count, 16);
  validateContractTestEvidenceSnapshot(evidence);
  assert.throws(() => validateCanonicalContractTestEvidence(evidence));
});

test('当前默认snapshot拒绝减少fast阶段的受管路径组合，不能借历史父恢复降门槛', () => {
  const { testEvidence } = JSON.parse(readFileSync(resolve(repoRoot, 'reports/migrations/v2/contract-receipt.json')));
  const evidence = structuredClone(testEvidence);
  evidence.planAcceptance.path = 'docs/_tooling/plan/0045-plan0042-batched-closure-goal-plan.md';
  evidence.ciAcceptance.path = evidence.planAcceptance.path;
  Object.assign(evidence.records.find(({ id }) => id === 'contractReceiptHandoff'), { count: 7, parts: 7 });
  const previousCount = OFSL_FAST_STAGE_NAMES.length - 1;
  Object.assign(evidence.records.find(({ id }) => id === 'ciFast'), { count: previousCount, parts: previousCount });
  assert.throws(() => validateContractTestEvidenceSnapshot(withEvidenceDigest(evidence)), /count\/parts/u);
});
