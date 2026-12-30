import assert from 'node:assert/strict';
import test from 'node:test';

import {
  canonicalizeUtf8Text,
  sha256CanonicalUtf8Text,
} from '../crypto/checkBotanBaselineLock.mjs';

test('Botan baseline 文本统一 canonical LF', () => {
  assert.equal(canonicalizeUtf8Text('alpha\r\nbeta\rgamma\n'), 'alpha\nbeta\ngamma\n');
});

test('LF、CRLF、CR 的 Botan baseline hash 完全一致', () => {
  const lf = sha256CanonicalUtf8Text(Buffer.from('alpha\nbeta\n', 'utf8'));
  const crlf = sha256CanonicalUtf8Text(Buffer.from('alpha\r\nbeta\r\n', 'utf8'));
  const cr = sha256CanonicalUtf8Text(Buffer.from('alpha\rbeta\r', 'utf8'));

  assert.equal(crlf, lf);
  assert.equal(cr, lf);
});
