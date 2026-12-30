import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { isAbsolute, relative, resolve, sep } from 'node:path';

import { sha256OfCanonicalJson } from '../../../scripts/release/lib/release-utils.mjs';
import {
  TARGET_PROJECTION_KEYS,
  TARGET_READBACK_DECISION_KEYS,
  TARGET_READBACK_RESOURCE_KEYS,
  TARGET_READBACK_TYPE_KEYS,
  TARGET_READBACK_PATH,
  expectedTargetReadbackPublicMethod,
  repoRoot,
} from './inventoryModel.mjs';
import { SOURCE_APPROVAL_AUTHORITY, validateCurrentSourceApproval, validateSourceTargetResourceRelations, validateSourceTargetRows } from './sourceTargetExpectation.mjs';
import { readGenerationObservationCorpus } from '../../../scripts/generator/lib/generation-observation.mjs';

const READBACK_PART_PATTERN = /^reports\/migrations\/v2\/target-readback\/part-\d{3}\.jsonl$/;
const GENERATED_CORE_ANCHOR = /^ofsl::[a-z][a-z0-9_]{0,63}::[a-z][A-Za-z0-9]{0,127}$/;
export const TARGET_READBACK_SCHEMA = 'ofsl-v2-target-readback-2';

// WHY：迁移调用方必须消费同一份 index、分片和 source observation，避免 fixture 伪造过时的 readback 形态。
export function readCanonicalTargetReadback({ root = repoRoot, observationCorpus = null } = {}) {
  const path = resolve(root, TARGET_READBACK_PATH);
  assertContained(root, path, 'target readback index');
  assert.equal(existsSync(path), true, 'target readback index 缺失');
  const document = JSON.parse(readFileSync(path, 'utf8'));
  assert.equal(document?.schemaVersion, TARGET_READBACK_SCHEMA, 'target readback schemaVersion 无效');
  const rows = readTargetReadbackRows(document, { root });
  const observations = observationCorpus ?? readGenerationObservationCorpus({ root });
  return { document, rows, observations };
}

export function validateTargetReadback(readback, targetRows, { root = repoRoot, observationRows = null, sourceExpectation = null } = {}) {
  assert.equal(readback?.schemaVersion, TARGET_READBACK_SCHEMA, 'target readback schemaVersion 无效');
  const inlineRows = readback?.rows ?? readback?.entries ?? readback?.units;
  const rows = readTargetReadbackRows(readback, { root });
  const observations = indexSourceObservations(observationRows ?? readGenerationObservationCorpus({ root }).rows);
  assert.equal(rows.length, targetRows.length, 'target readback coverage rowCount 漂移');
  if (Array.isArray(readback?.parts) && !Array.isArray(inlineRows)) {
    assert.equal(readback.rowCount, rows.length, 'target readback canonical rowCount 漂移');
    const { indexDigest, ...withoutIndexDigest } = readback;
    assert.equal(indexDigest, sha256OfCanonicalJson(withoutIndexDigest), 'target readback indexDigest 漂移');
  }
  assert.equal(readback.readbackDigest ?? readback.aggregateDigest, sha256OfCanonicalJson(rows), 'target readback digest 漂移');
  const targetMap = new Map(targetRows.map((row) => [row.rowId, row]));
  const liveSource = sourceExpectation !== null || targetRows.some((row) => row.reviewProvenance?.isHistorical || row.authorityBasis === SOURCE_APPROVAL_AUTHORITY);
  if (liveSource) {
    validateSourceTargetResourceRelations(targetRows);
    validateCurrentSourceApproval(targetRows);
  }
  const seen = new Set();
  const decisionKeys = [...TARGET_READBACK_DECISION_KEYS, ...TARGET_READBACK_TYPE_KEYS, ...TARGET_READBACK_RESOURCE_KEYS]
    .filter((key) => liveSource || key !== 'lifecycle');
  for (const row of rows) {
    assert.equal(seen.has(row.rowId), false, `target readback rowId 重复：${row.rowId}`);
    seen.add(row.rowId);
    const target = targetMap.get(row.rowId);
    assert.ok(target, `target readback unmapped row：${row.rowId}`);
    for (const key of decisionKeys) {
      assert.equal(key in row, true, `target readback 缺少字段：${row.rowId}.${key}`);
      assert.deepEqual(row[key], target[key] ?? null, `target readback 字段漂移：${row.rowId}.${key}`);
    }
    for (const key of TARGET_PROJECTION_KEYS) {
      assert.equal(key in row, true, `target readback 缺少 projection 字段：${row.rowId}.${key}`);
      validateReadbackProjectionValue(row[key], key, row.rowId);
      if (liveSource || target[key] !== null) assert.deepEqual(row[key], target[key], `target readback projection 漂移：${row.rowId}.${key}`);
    }
    assert.equal('publicMethod' in row, true, `target readback 缺少 publicMethod：${row.rowId}`);
    assert.equal(row.publicMethod, expectedTargetReadbackPublicMethod(target),
      `target readback publicMethod 漂移：${row.rowId}`);
    assert.equal(Object.hasOwn(row, 'generatedCoreAnchor'), true, `target readback 缺少 generatedCoreAnchor：${row.rowId}`);
    const observed = sourceObservationForTarget(target, observations);
    const expectedAnchor = expectedGeneratedCoreAnchor(target, observed);
    assert.equal(row.generatedCoreAnchor, expectedAnchor, `target readback generatedCoreAnchor 漂移：${row.rowId}`);
    assert.equal(row.sourceEvidence?.generatedCoreAnchor ?? null, expectedAnchor,
      `target readback sourceEvidence generatedCoreAnchor 漂移：${row.rowId}`);
    if (target.status === 'blocked') assert.notEqual(row.status, 'green', `blocked row 不得伪装 readback GREEN：${row.rowId}`);
  }
  assert.deepEqual(rows.map((row) => row.rowId), [...rows.map((row) => row.rowId)].sort(), 'target readback rowId 必须严格排序');
  assert.equal(seen.size, targetMap.size, 'target readback rowId coverage 不完整');
  validateReadbackProjectionUniqueness(rows);
  assert.deepEqual(readback.generatedCoreAnchor, summarizeGeneratedCoreAnchors(rows), 'target readback generatedCoreAnchor 汇总漂移');
  if (sourceExpectation) validateSourceTargetRows(rows, sourceExpectation);
  return { rowCount: rows.length, digest: readback.readbackDigest ?? readback.aggregateDigest };
}

export function indexSourceObservations(rows) {
  const byLogicalId = new Map();
  const bySourceRowId = new Map();
  for (const row of rows) {
    assert.equal(typeof row?.sourceRowId, 'string', 'source observation 缺少 sourceRowId');
    assert.equal(bySourceRowId.has(row.sourceRowId), false, `source observation sourceRowId 重复：${row.sourceRowId}`);
    bySourceRowId.set(row.sourceRowId, row);
    if (row.targetDeclarationId !== null && row.targetDeclarationId !== undefined) {
      assert.equal(typeof row.targetDeclarationId, 'string', `source observation targetDeclarationId 类型无效：${row.sourceRowId}`);
      assert.equal(byLogicalId.has(row.targetDeclarationId), false, `source observation targetDeclarationId 重复：${row.targetDeclarationId}`);
      byLogicalId.set(row.targetDeclarationId, row);
    }
  }
  return Object.freeze({ byLogicalId, bySourceRowId });
}

export function sourceObservationForTarget(target, observations) {
  const observed = target.action === 'delete'
    ? observations.bySourceRowId.get(target.rowId)
    : observations.byLogicalId.get(target.targetDeclarationId) ?? observations.bySourceRowId.get(target.rowId);
  assert.ok(observed, `target readback 缺少 source observation：${target.rowId}`);
  return observed;
}

export function summarizeGeneratedCoreAnchors(rows) {
  const anchored = rows
    .filter((row) => typeof row.generatedCoreAnchor === 'string')
    .map((row) => ({ rowId: row.rowId, generatedCoreAnchor: row.generatedCoreAnchor }))
    .sort((left, right) => (left.rowId < right.rowId ? -1 : left.rowId > right.rowId ? 1 : 0));
  return {
    count: anchored.length,
    units: [...new Set(anchored.map((row) => row.rowId.split(':', 1)[0]))].sort(),
    digest: sha256OfCanonicalJson(anchored),
  };
}

export function readTargetReadbackRows(readback, { root = repoRoot } = {}) {
  const inline = readback?.rows ?? readback?.entries ?? readback?.units;
  if (Array.isArray(inline)) return inline;
  assert.ok(readback && typeof readback === 'object' && Array.isArray(readback.parts), 'target readback 缺少 rows/entries/units 数组或 canonical parts');
  const rows = [];
  const paths = new Set();
  for (const part of readback.parts) {
    assert.match(part?.path ?? '', READBACK_PART_PATTERN, `target readback shard path 非 canonical：${part?.path ?? '<unknown>'}`);
    assert.equal(paths.has(part.path), false, `target readback shard path 重复：${part.path}`);
    paths.add(part.path);
    const absolute = resolve(root, part.path);
    const relation = relative(resolve(root, 'reports/migrations/v2/target-readback'), absolute);
    assert.ok(relation && !relation.startsWith('..') && !isAbsolute(relation), `target readback shard path 越界：${part.path}`);
    assert.equal(existsSync(absolute), true, `target readback shard 缺失：${part.path}`);
    const bytes = readFileSync(absolute);
    assert.ok(bytes.length < 40_000, `target readback shard 超过 40K：${part.path}`);
    assert.equal(bytes.length, part.sizeBytes, `target readback shard size 漂移：${part.path}`);
    assert.equal(createHash('sha256').update(bytes).digest('hex'), part.sha256, `target readback shard digest 漂移：${part.path}`);
    const shardRows = bytes.toString('utf8').split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line));
    assert.equal(shardRows.length, part.rowCount, `target readback shard rowCount 漂移：${part.path}`);
    rows.push(...shardRows);
  }
  return rows;
}

function assertContained(root, path, label) {
  const relation = relative(resolve(root), resolve(path));
  assert.ok(relation === '' || (relation !== '..' && !relation.startsWith(`..${sep}`)), `${label} 路径越界：${path}`);
}

function validateReadbackProjectionValue(value, key, rowId) {
  const valid = value === null || typeof value === 'string' || (typeof value === 'object' && !Array.isArray(value));
  assert.equal(valid, true, `target readback projection 类型无效：${rowId}.${key}`);
}

function expectedGeneratedCoreAnchor(target, observed) {
  assert.equal(Object.hasOwn(observed, 'generatedCoreAnchor'), true,
    `source observation 缺少 generatedCoreAnchor：${target.rowId}`);
  const anchor = observed.generatedCoreAnchor ?? null;
  const isAnchoredProfile = (target.profile === 'ofstd' && target.contractUnit !== 'foundation')
    || ['crypto', 'filesystem', 'logger'].includes(target.profile);
  const isEligible = isAnchoredProfile
    && target.kind === 'method'
    && target.action !== 'delete'
    && target.exposure !== 'internal';
  if (!isEligible) {
    assert.equal(anchor, null, `非锚定 source observation 必须为 null：${target.rowId}`);
    return null;
  }
  assert.match(anchor ?? '', GENERATED_CORE_ANCHOR, `source observation generatedCoreAnchor 无效：${target.rowId}`);
  return anchor;
}

function validateReadbackProjectionUniqueness(rows) {
  for (const key of ['cSymbol', 'wasmExport']) {
    const seen = new Map();
    for (const row of rows) {
      if (row[key] === null || row[key] === undefined) continue;
      const value = typeof row[key] === 'string' ? row[key] : JSON.stringify(row[key]);
      assert.equal(seen.has(value), false, `target readback projection collision：${key}=${value}`);
      seen.set(value, row.rowId);
    }
  }
}
