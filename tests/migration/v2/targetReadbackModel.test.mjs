import assert from 'node:assert/strict';
import test from 'node:test';

import { sha256OfCanonicalJson } from '../../../scripts/release/lib/release-utils.mjs';
import { buildSourceTargetExpectation } from './sourceTargetExpectation.mjs';
import { expectedTargetReadbackPublicMethod } from './inventoryModel.mjs';
import { summarizeGeneratedCoreAnchors, TARGET_READBACK_SCHEMA, validateTargetReadback } from './targetReadbackModel.mjs';

function fixture(targetRows) {
  const rows = targetRows.map((target) => ({ ...structuredClone(target), publicMethod: expectedTargetReadbackPublicMethod(target), sourceEvidence: { generatedCoreAnchor: target.generatedCoreAnchor }, status: 'green' }));
  const observationRows = targetRows.map((row) => ({ sourceRowId: row.rowId, targetDeclarationId: row.targetDeclarationId, generatedCoreAnchor: row.generatedCoreAnchor }));
  return { readback: { schemaVersion: TARGET_READBACK_SCHEMA, rows, readbackDigest: sha256OfCanonicalJson(rows), generatedCoreAnchor: summarizeGeneratedCoreAnchors(rows) }, observationRows };
}

test('真实 source 资源关系不能被 target/actual 一致篡改绕过', () => {
  const rows = structuredClone(buildSourceTargetExpectation().rows);
  rows.find((row) => row.rowId === 'execution:method:Execution.taskGetFuture').resourceResult.dependencies = ['synchronization.Mutex.create'];
  const { readback, observationRows } = fixture(rows);
  assert.throws(() => validateTargetReadback(readback, rows, { observationRows }), /resourceResult.*unit/);
});

test('live-source projection 的 null 也要严格读回', () => {
  const targets = buildSourceTargetExpectation().rows;
  const { readback, observationRows } = fixture(targets);
  readback.rows.find((row) => row.kind === 'container').cSymbol = 'ofsn_unapproved';
  readback.readbackDigest = sha256OfCanonicalJson(readback.rows);
  assert.throws(() => validateTargetReadback(readback, targets, { observationRows }), /projection.*cSymbol/);
});

test('current/live readback 缺lifecycle字段必须失败', () => {
  const targets = buildSourceTargetExpectation().rows;
  const { readback, observationRows } = fixture(targets);
  delete readback.rows.find((row) => row.rowId === 'execution:method:Execution.taskGetFuture').lifecycle;
  readback.readbackDigest = sha256OfCanonicalJson(readback.rows);
  assert.throws(() => validateTargetReadback(readback, targets, { observationRows }), /缺少字段.*lifecycle/);
});

test('当前批准 target 去掉provenance不能退回历史分支', () => {
  const targets = buildSourceTargetExpectation().rows.map(({ reviewProvenance, ...row }) => row);
  const { readback, observationRows } = fixture(targets);
  assert.throws(() => validateTargetReadback(readback, targets, { observationRows }), /generationRunId 阶段无效/);
});
