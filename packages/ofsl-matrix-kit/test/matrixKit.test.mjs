import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  assertExpect,
  assertRequiredEvidenceRows,
  decodeInput,
  decodeTypedValue,
  encodeTypedValue,
  formatMatrixSummaryForLogKit,
  isTypedArgsInput,
  normalizeExecutionTarget,
  vectorMatchesExecutionTarget,
} from '../dist/index.js';

test('TargetMatrixSpec 与证据行校验工作正常', () => {
  const webTarget = normalizeExecutionTarget({ host: 'web', browser: 'chromium' });
  assert.equal(vectorMatchesExecutionTarget({ hosts: ['web'], browsers: ['chromium'] }, webTarget), true);
  assert.equal(vectorMatchesExecutionTarget({ hosts: ['windows'] }, webTarget), false);

  assertRequiredEvidenceRows(
    [{ id: 'v1', adapter: 'wasm', host: 'web', status: 'pass' }],
    [{ id: 'v1', adapter: 'wasm', host: 'web', status: 'pass' }],
  );
});

test('decodeInput / decodeTypedValue / assertExpect 保持高精度与结构断言', () => {
  const decoded = decodeInput({
    args: {
      limit: { $ofslU64: '18446744073709551615' },
      payload: { utf8: 'hello' },
    },
  }, { params: ['limit', 'payload'] });

  assert.equal(isTypedArgsInput(decoded), true);
  assert.equal(decoded.named.limit, 18446744073709551615n);
  assert.equal(new TextDecoder().decode(decoded.named.payload), 'hello');

  const roundTrip = decodeTypedValue(encodeTypedValue({ count: 42n, raw: new Uint8Array([0xaa, 0xbb]) }));
  assert.equal(roundTrip.count, 42n);
  assert.deepEqual(roundTrip.raw, new Uint8Array([0xaa, 0xbb]));

  assertExpect(new Uint8Array([0x01, 0x02]), { bytes: { hex: '0102' } }, {
    vectorId: 'vec-1',
    adapter: 'wasm',
    method: 'hash',
  });
  assertExpect({ ok: true, id: 'abc' }, { json: { ok: true, id: { $type: 'string' } } }, {
    vectorId: 'vec-2',
    adapter: 'cpp',
    method: 'run',
  });
});

test('formatMatrixSummaryForLogKit 严格控制 <= 8 KB 预算', () => {
  const results = Array.from({ length: 120 }, (_, i) => ({
    vectorId: `vec-${i}`,
    adapter: 'wasm',
    method: 'digest',
    status: 'fail',
    durationMs: 3,
    errorCode: -2,
    errorName: 'OFSN_ERR_INVALID_ARG',
    errorMessage: 'x'.repeat(180),
  }));
  const summary = formatMatrixSummaryForLogKit(results, { module: 'crypto', maxBytes: 2048 });
  assert.equal(summary.schemaVersion, 'ofsl-diagnostic-summary@1');
  assert.equal(summary.status, 'fail');
  assert.equal(summary.truncated, true);
  assert.ok(Buffer.byteLength(JSON.stringify(summary), 'utf8') <= 2048);
});
