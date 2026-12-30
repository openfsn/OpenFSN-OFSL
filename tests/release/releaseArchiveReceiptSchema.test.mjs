import assert from 'node:assert/strict';
import test from 'node:test';

import { loadSchema, validateAgainstSchema } from '../../scripts/release/lib/release-utils.mjs';
import { canonicalReceiptDigest } from '../../scripts/release/lib/post-publish-binding.mjs';
import { validateArchiveReceiptBinding } from '../../scripts/release/lib/release-binding.mjs';

const version = '1.0.0';
const sourceCommit = '1'.repeat(40);
const archiveCommit = '2'.repeat(40);

function validReceipt() {
  const receipt = {
    receiptType: 'archive-receipt', status: 'GO', version, sourceCommit,
    archiveTree: 'a'.repeat(64),
    releaseBinding: { anchorPath: `reports/release/${version}/source-declaration.json`, anchorDigest: 'b'.repeat(64), sessionId: 'session', sourceTree: 'c'.repeat(64) },
    requiredArchiveDigest: 'd'.repeat(64), sdkReceiptDigest: 'e'.repeat(64), freshReceiptDigest: 'f'.repeat(64),
  };
  return { ...receipt, receiptDigest: canonicalReceiptDigest(receipt) };
}

test('release archive receipt schema 严格校验 canonical receipt', () => {
  const schema = loadSchema('ofsl/schema/release-archive-receipt.v1.schema.json');
  const receipt = validReceipt();
  assert.deepEqual(validateAgainstSchema(receipt, schema), []);
  assert.deepEqual(validateArchiveReceiptBinding(receipt, { version, sourceCommit, archiveCommit }), []);
  assert.notDeepEqual(validateAgainstSchema({ ...receipt, extra: true }, schema), []);
  assert.match(validateArchiveReceiptBinding({ ...receipt, receiptDigest: 'e'.repeat(64) }, { version, sourceCommit, archiveCommit }).join('\n'), /digest|摘要/i);
});
