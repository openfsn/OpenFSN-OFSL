import assert from 'node:assert/strict';
import test from 'node:test';

import {
  canonicalReceiptDigest,
  validateArchiveReceipt,
  validateConsumerSmokeReceipt,
  validatePackageTarballReadback,
  validatePostPublishEvidence,
} from './post-publish-model.mjs';

const version = '1.0.0';
const sourceCommit = '1'.repeat(40);
const archiveCommit = '2'.repeat(40);
const packagePath = 'dist/_artifacts/openfsn-ofstd-1.0.0.tgz';
const packageDigest = 'a'.repeat(64);
const sdkPath = 'reports/release/1.0.0/sdk_receipt.json';
const freshPath = 'reports/release/1.0.0/fresh_receipt.json';

function packageEvidence(overrides = {}) {
  return [{
    path: packagePath,
    name: '@openfsn/ofstd',
    version,
    metadata: { name: '@openfsn/ofstd', version },
    sha256: packageDigest,
    sizeBytes: 42,
    ...overrides,
  }];
}

function consumerReceipt(commit = archiveCommit, receiptType = 'consumer-smoke-receipt', overrides = {}) {
  const receipt = {
    receiptType,
    status: 'GO',
    version,
    commit,
    worktreeStatus: '',
  };
  return { ...receipt, receiptDigest: canonicalReceiptDigest(receipt), ...overrides };
}

function archiveReceipt(overrides = {}) {
  const sdkReceipt = consumerReceipt(sourceCommit, 'sdk-package-receipt');
  const freshReceipt = consumerReceipt(sourceCommit, 'fresh-offline-consumers-receipt');
  const receipt = {
    receiptType: 'archive-receipt',
    status: 'GO',
    version,
    sourceCommit,
    archiveTree: 'e'.repeat(64),
    releaseBinding: { anchorPath: `reports/release/${version}/source-declaration.json`, anchorDigest: 'a'.repeat(64), sessionId: 'session', sourceTree: 'b'.repeat(64) },
    requiredArchiveDigest: 'c'.repeat(64),
    sdkReceiptDigest: sdkReceipt.receiptDigest,
    freshReceiptDigest: freshReceipt.receiptDigest,
  };
  return { ...receipt, receiptDigest: canonicalReceiptDigest(receipt) , ...overrides };
}

test('archive receipt canonical digest and required identity are fail-closed', () => {
  const receipt = archiveReceipt();
  assert.deepEqual(validateArchiveReceipt(receipt, {
    version,
    tag: 'v1.0.0',
    sourceCommit,
    archiveCommit,
  }), []);
  assert.match(validateArchiveReceipt({ ...receipt, archiveCommit: '3'.repeat(40) }, {
    version,
    tag: 'v1.0.0',
    sourceCommit,
    archiveCommit,
  }).join('\n'), /archive commit|commit/i);
  assert.match(validateArchiveReceipt({ ...receipt, receiptDigest: 'd'.repeat(64) }, {
    version,
    tag: 'v1.0.0',
    sourceCommit,
    archiveCommit,
  }).join('\n'), /digest|摘要|canonical/i);
});

test('package tarball metadata and digest must match the readback observation', () => {
  const expected = packageEvidence();
  assert.deepEqual(validatePackageTarballReadback(expected, { version, expected }), []);
  assert.match(validatePackageTarballReadback(packageEvidence({ sha256: 'd'.repeat(64) }), { version, expected }).join('\n'), /sha256|digest/i);
  assert.match(validatePackageTarballReadback(packageEvidence({ metadata: { name: '@openfsn/ofstd', version: '0.9.0' } }), { version, expected }).join('\n'), /version/i);
});

test('consumer smoke receipt must be canonical, GO, clean and archive-bound', () => {
  const receipt = consumerReceipt(archiveCommit);
  assert.deepEqual(validateConsumerSmokeReceipt(receipt, {
    version,
    archiveCommit,
    expectedDigest: receipt.receiptDigest,
  }), []);
  assert.match(validateConsumerSmokeReceipt({ ...receipt, status: 'NO-GO' }, {
    version,
    archiveCommit,
    expectedDigest: receipt.receiptDigest,
  }).join('\n'), /GO|NO-GO|status/i);
  assert.match(validateConsumerSmokeReceipt({ ...receipt, commit: sourceCommit }, {
    version,
    archiveCommit,
    expectedDigest: receipt.receiptDigest,
  }).join('\n'), /commit|绑定/i);
});

test('post-publish evidence rejects absent tag, wrong tag commit, dirty F and remote mode', () => {
  const sdk = consumerReceipt(sourceCommit, 'sdk-package-receipt');
  const fresh = consumerReceipt(sourceCommit, 'fresh-offline-consumers-receipt');
  const base = {
    version,
    tag: { name: 'v1.0.0', type: 'tag', commit: archiveCommit },
    archiveCommit,
    sourceCommit,
    worktreeStatus: '',
    archiveReceipt: archiveReceipt(),
    packageArtifacts: packageEvidence(),
    expectedPackageArtifacts: packageEvidence(),
    sdkReceipt: sdk,
    freshReceipt: fresh,
    sdkReceiptDigest: sdk.receiptDigest,
    freshReceiptDigest: fresh.receiptDigest,
  };
  assert.deepEqual(validatePostPublishEvidence(base), []);
  for (const [field, value, pattern] of [
    ['tag', { name: null, type: 'tag', commit: archiveCommit }, /tag|标记/i],
    ['tag', { name: 'v1.0.0', type: 'commit', commit: archiveCommit }, /annotated|tag/i],
    ['tag', { name: 'v1.0.0', type: 'tag', commit: sourceCommit }, /commit/i],
    ['worktreeStatus', ' M file', /clean|dirty/i],
    ['remote', true, /remote|远程/i],
  ]) {
    const result = validatePostPublishEvidence({ ...base, [field]: value });
    assert.match(result.join('\n'), pattern, field);
  }
});
