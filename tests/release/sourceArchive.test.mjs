import assert from 'node:assert/strict';
import test from 'node:test';

import { validateArchiveReceiptBinding } from '../../scripts/release/lib/release-binding.mjs';
import { calculateReceiptDigest } from '../../scripts/release/lib/receipt-contract.mjs';

const digest = 'a'.repeat(64);
const commit = 'b'.repeat(40);
const input = (path) => ({ path, sha256: digest });

function receipt(version = '2.8.2') {
  const value = {
    receiptType: 'archive-receipt', status: 'GO', version, sourceCommit: commit,
    archiveTree: digest, requiredArchiveDigest: digest, sdkReceiptDigest: digest, freshReceiptDigest: digest,
    releaseBinding: { anchorPath: `reports/release/${version}/source-declaration.json`, anchorDigest: digest, sessionId: 'source-session', sourceTree: digest },
    sourceArchive: {
      mode: 'release', candidateId: 'fixture-candidate', outputRoot: '.', sourceOutputRoot: 'temp/fixture',
      inputs: {
        sdkReceipt: input(`reports/release/${version}/formal-gates/active-sdk/receipt.json`),
        freshReceipt: input(`reports/release/${version}/ofstd-fresh-offline-consumers-receipt.json`),
      },
    },
  };
  value.receiptDigest = calculateReceiptDigest(value);
  return value;
}

test('普通 Source archive 显式绑定原始 SDK 与 fresh 输入', () => {
  const value = receipt();
  assert.deepEqual(validateArchiveReceiptBinding(value, { version: value.version, sourceCommit: commit }), []);
});

test('2.0 迁移候选与普通 Source archive 不能互塞', () => {
  const value = receipt('2.0.0');
  assert.notDeepEqual(validateArchiveReceiptBinding(value, { version: value.version, sourceCommit: commit }), []);
  const ordinary = receipt();
  ordinary.candidateArchive = { ...ordinary.sourceArchive };
  ordinary.receiptDigest = calculateReceiptDigest(ordinary);
  assert.notDeepEqual(validateArchiveReceiptBinding(ordinary, { version: ordinary.version, sourceCommit: commit }), []);
});

test('普通 Source 输出根允许点但拒绝路径越界和反斜杠', () => {
  for (const path of ['.', 'temp/fixture']) {
    const value = receipt();
    value.sourceArchive.sourceOutputRoot = path;
    value.receiptDigest = calculateReceiptDigest(value);
    assert.deepEqual(validateArchiveReceiptBinding(value, { version: value.version, sourceCommit: commit }), [], path);
  }
  for (const path of ['', '../other', 'temp/../other', '/absolute', 'C:/other', 'temp\\other', 'temp//other']) {
    const value = receipt();
    value.sourceArchive.sourceOutputRoot = path;
    value.receiptDigest = calculateReceiptDigest(value);
    assert.notDeepEqual(validateArchiveReceiptBinding(value, { version: value.version, sourceCommit: commit }), [], path);
  }
});
