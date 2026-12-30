import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { REVIEWED_COMPILE_SOURCES, validateReviewedCompileSourcePair } from './compileBudgetSourceAdmission.mjs';
import { validateLocalPerformanceSourceChanges } from './localPerformanceAcceptance.mjs';
const sha = bytes => createHash('sha256').update(bytes).digest('hex');

test('编译批次仅接受 Root 已亲审原字节，拒绝额外 flag、BOM、换行及原件漂移', () => {
  assert.equal(Object.keys(REVIEWED_COMPILE_SOURCES).length, 13);
  for (const [path, pair] of Object.entries(REVIEWED_COMPILE_SOURCES)) {
    const bytes = readFileSync(new URL('../../../' + path, import.meta.url));
    const change = { path, beforeSha256: pair.beforeSha256, afterSha256: sha(bytes) };
    assert.doesNotThrow(() => validateReviewedCompileSourcePair(change));
    for (const modified of [Buffer.concat([bytes, Buffer.from('额外编译参数')]),
      Buffer.concat([Buffer.from([239, 187, 191]), bytes]), Buffer.from(bytes.toString('utf8').replaceAll('\n', '\r\n'))]) {
      assert.throws(() => validateReviewedCompileSourcePair({ ...change, afterSha256: sha(modified) }));
    }
    assert.throws(() => validateReviewedCompileSourcePair({ ...change, beforeSha256: '0'.repeat(64) }));
    assert.throws(() => validateLocalPerformanceSourceChanges({ actual: [change], approved: [change] }), /真实Source/);
  }
  assert.throws(() => validateReviewedCompileSourcePair({ path: 'cpp/core/memory_buffer/memory_buffer_core.cpp', beforeSha256: null, afterSha256: '0'.repeat(64) }));
});
