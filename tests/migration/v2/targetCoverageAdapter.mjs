export const APPROVED_ADD_ROW_IDS = Object.freeze([
  'logger:type:LogLevel', 'logger:type:LogRecord', 'time:type:ClockInfo',
  'time:type:Duration', 'time:type:Instant', 'deterministic_random:method:Random.get',
]);

// WHY: 只有 Random.get 的逻辑 declaration identity 与 live physical identity 不同，禁止推测其它映射。
export const MATERIALIZED_ADD_SOURCE_IDENTITIES_V1 = Object.freeze({
  'deterministic_random:method:Random.get': Object.freeze({
    physicalRowId: 'deterministic_random:method:DeterministicRandom.randomGet',
    authorityBasis: 'docs/root/spec/0003-ofsl-v2-cross-language-public-api-review-baseline.md:127-161#row/deterministic_random:method:Random.get',
  }),
});

export function validateTargetCoverage(targetRows, currentRows, { sourceIdentities = MATERIALIZED_ADD_SOURCE_IDENTITIES_V1 } = {}) {
  const current = new Map(currentRows.map((row) => [row.rowId, row]));
  if (current.size !== currentRows.length) throw new Error('current rowId 重复');
  const targets = new Set();
  for (const row of targetRows) {
    if (targets.has(row.rowId)) throw new Error(`target rowId 重复：${row.rowId}`);
    targets.add(row.rowId);
  }
  const expected = new Set(APPROVED_ADD_ROW_IDS);
  const adds = new Set(targetRows.filter((row) => row.action === 'add').map((row) => row.rowId));
  if (adds.size !== expected.size || [...expected].some((rowId) => !adds.has(rowId))) throw new Error('approved add drift');
  const matched = new Set();
  const extras = [];
  const materialized = [];
  const deleted = [];
  const used = new Set();
  for (const target of targetRows) {
    if (target.action === 'delete') {
      assertDeletedPublicAbsence(target);
      const physical = resolveTargetSourceRow(target, current, { sourceIdentities });
      if (!physical) throw new Error(`delete physical 缺失：${target.rowId}`);
      if (matched.has(physical.rowId)) throw new Error(`physical 重复映射：${physical.rowId}`);
      matched.add(physical.rowId);
      deleted.push(target.rowId);
      continue;
    }
    if (typeof target.targetDeclarationId !== 'string') throw new Error(`非 delete targetDeclarationId 缺失：${target.rowId}`);
    const physical = resolveTargetSourceRow(target, current, { sourceIdentities });
    if (physical && physical.rowId !== target.rowId) used.add(target.rowId);
    if (!physical) {
      extras.push(target.rowId);
      continue;
    }
    if (matched.has(physical.rowId)) throw new Error(`physical 重复映射：${physical.rowId}`);
    matched.add(physical.rowId);
    if (target.action === 'add') {
      assertMaterializedAddSourceIdentity(target, physical);
      materialized.push(target.rowId);
    }
  }
  const missing = [...current.keys()].filter((rowId) => !matched.has(rowId));
  const actual = new Set(materialized);
  if (used.size !== Object.keys(sourceIdentities).length || missing.length || extras.length || actual.size !== expected.size || [...expected].some((rowId) => !actual.has(rowId))) throw new Error(`coverage drift：missing=${missing.length}, extras=${extras.length}, add=${actual.size}`);
  return { currentCount: currentRows.length, targetCount: targetRows.length, addCount: materialized.length, missing: missing.sort(), extras: extras.sort(), materializedAddRowIds: materialized.sort(), deletedPublicAbsentRowIds: deleted.sort() };
}

// WHY: target 坐标刷新与 coverage 必须消费同一 logical-to-physical 映射，禁止各自推测 Random.get。
export function resolveTargetSourceRow(target, currentRows, { sourceIdentities = MATERIALIZED_ADD_SOURCE_IDENTITIES_V1 } = {}) {
  const current = currentRows instanceof Map ? currentRows : new Map(currentRows.map((row) => [row.rowId, row]));
  const direct = current.get(target.rowId);
  return direct ?? resolveMaterializedAddSource(target, current, sourceIdentities);
}

function resolveMaterializedAddSource(target, current, identities) {
  const identity = identities[target.rowId];
  if (!identity) return null;
  const physical = current.get(identity.physicalRowId);
  if (target.action !== 'add' || !physical || typeof identity.authorityBasis !== 'string' || physical.contractUnit !== target.contractUnit || physical.kind !== target.kind || physical.sourcePath !== target.sourcePath
    || JSON.stringify(physical.inputs) !== JSON.stringify(target.inputs) || JSON.stringify(physical.output) !== JSON.stringify(target.output)) throw new Error(`materialized add physical declaration identity 漂移：${target.rowId}`);
  return physical;
}

function assertMaterializedAddSourceIdentity(target, physical) {
  for (const key of ['sourceLine', 'sourceSignature', 'sourceSignatureDigest', 'sourceDeclarationDigest']) {
    if (JSON.stringify(target[key]) !== JSON.stringify(physical[key])) throw new Error(`materialized add source identity 漂移：${target.rowId}.${key}`);
  }
}

function assertDeletedPublicAbsence(row) {
  if (['publicOwner', 'publicSubject', 'publicVerb', 'cSymbol'].some((key) => row[key] !== null)) throw new Error(`delete row v2 public field 必须为 null：${row.rowId}`);
}
