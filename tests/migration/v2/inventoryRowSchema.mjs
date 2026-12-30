import assert from 'node:assert/strict';

import { sha256OfCanonicalJson } from '../../../scripts/release/lib/release-utils.mjs';
import {
  expectedPublicCSymbol,
  isClosedPublicVerb,
  isRegisteredSubjectOnlyOneShotSubject,
  isSubjectOnlyPublicVerb,
  PUBLIC_OWNER_PATTERN,
  PUBLIC_SUBJECT_PATTERN,
} from '../../../scripts/compiler/lib/v2-public-surface-registry.mjs';

export const SPEC_ROW_REQUIRED_KEYS = Object.freeze([
  'rowId', 'profile', 'contractUnit', 'kind', 'declarationId', 'sourcePath',
  'sourceSignature', 'sourceDeclarationDigest', 'exposure', 'publicOwner',
  'publicSubject', 'cSymbol', 'cSignature', 'cppPath', 'tsPath', 'lifecycle',
  'action', 'targetDeclarationId', 'publicVerb', 'requires', 'resourceResult',
  'cHeader', 'tsExport', 'wasmExport', 'generatedCoreAnchor',
  'semanticCoreEvidence', 'changeOwner', 'writeSet', 'caseIds',
  'developmentOwnerStage', 'finalPolicy', 'receiptScope', 'sharedVectors',
  'negativeVectors', 'oldSurfaceNegative', 'readbackDigest', 'reviewer',
  'reviewedAt', 'status', 'blockerReasons', 'generationRunId',
]);

export const TARGET_DECISION_REQUIRED_KEYS = Object.freeze([
  'rowId', 'profile', 'contractUnit', 'kind', 'declarationId', 'sourcePath',
  'sourceSignature', 'sourceSignatureDigest', 'sourceDeclarationDigest', 'sourceLine',
  'action', 'targetDeclarationId', 'exposure', 'publicOwner', 'publicSubject', 'publicVerb',
  'threadSafe', 'requires', 'resourceCapability', 'semanticRetention', 'renameRequired',
  'oldSurfaceAction', 'encodingDecision', 'verbDecisionStatus',
  'inputs', 'output', 'carrier', 'nullable', 'ownership', 'borrow', 'transfer', 'error',
  'ownerUnit', 'ownerInstance', 'resourceResult', 'destroySemantics',
  'cHeader', 'cSymbol', 'cSignature', 'cppNamespace', 'cppClass', 'cppMethod',
  'tsExport', 'wasmExport', 'packageExport',
  'generatedCoreAnchor', 'semanticCoreEvidence', 'changeOwner', 'writeSet',
  'caseIds', 'developmentOwnerStage', 'finalPolicy', 'receiptScope', 'sharedVectors',
  'negativeVectors', 'oldSurfaceNegative', 'readbackDigest',
  'reviewer', 'reviewedAt', 'status', 'blockerReasons', 'generationRunId', 'authorityBasis',
]);

export const TARGET_PROJECTION_KEYS = Object.freeze([
  'cHeader', 'cSymbol', 'cSignature', 'cppNamespace', 'cppClass', 'cppMethod',
  'tsExport', 'wasmExport', 'packageExport',
]);
export const TARGET_READBACK_DECISION_KEYS = Object.freeze([
  'action', 'targetDeclarationId', 'exposure', 'publicOwner', 'publicSubject', 'publicVerb',
  'threadSafe', 'requires', 'resourceCapability', 'semanticRetention', 'renameRequired',
  'oldSurfaceAction', 'encodingDecision', 'verbDecisionStatus', 'relatedRowIds',
]);
export const TARGET_READBACK_TYPE_KEYS = Object.freeze([
  'inputs', 'output', 'carrier', 'nullable', 'ownership', 'borrow', 'transfer', 'error',
]);
export const TARGET_READBACK_RESOURCE_KEYS = Object.freeze([
  'ownerUnit', 'ownerInstance', 'resourceResult', 'destroySemantics', 'lifecycle',
]);
export const TARGET_SOURCE_COORDINATE_KEYS = Object.freeze([
  'sourceLine', 'sourceSignature', 'sourceSignatureDigest', 'sourceDeclarationDigest',
]);

export const OFSTD_UNITS = [
  'foundation', 'numeric', 'math', 'binary', 'memory_buffer', 'text_codec', 'collections',
  'time', 'deterministic_random', 'atomic', 'synchronization', 'execution', 'debug', 'text_utils',
];
export const ACTIVE_PROFILES = Object.freeze({
  ofstd: OFSTD_UNITS,
  crypto: ['crypto_primitives', 'crypto_symmetric', 'crypto_asymmetric', 'crypto_stream', 'crypto_otp', 'crypto_jose'],
  filesystem: ['filesystem_io', 'filesystem_meta', 'filesystem_watch', 'filesystem_lock', 'filesystem_glob'],
  logger: ['logger'],
});
export const EXPECTED_COVERAGE = Object.freeze({
  ofstd: { global: 7, method: 283, type: 73, container: 14 },
  crypto: { global: 0, method: 121, type: 8, container: 6 },
  filesystem: { global: 0, method: 60, type: 38, container: 5 },
  logger: { global: 0, method: 10, type: 7, container: 1 },
});

export function expectedTargetReadbackPublicMethod(target = {}) {
  if (target.action === 'delete' || target.exposure === 'internal') return null;
  if (target.kind !== 'method' && target.kind !== 'global') return null;
  if (typeof target.cppMethod !== 'string' || target.cppMethod.length === 0) return null;
  return target.cppMethod.startsWith('~') ? 'dispose' : target.cppMethod;
}

export function validateSpecRow(row, { materialized = false, allowObjectProjections = false, sourceStage = 'live-source' } = {}) {
  assert.ok(row && typeof row === 'object' && !Array.isArray(row), 'inventory row 必须是 object');
  for (const key of SPEC_ROW_REQUIRED_KEYS) assert.equal(key in row, true, `inventory row 缺少 Spec0002 必填键：${row.rowId ?? '<unknown>'}.${key}`);
  assert.match(row.rowId, /^[a-z0-9_]+:(global|method|type|container):[A-Za-z0-9_.]+$/, `rowId 无效：${row.rowId}`);
  assert.equal(row.rowId, `${row.contractUnit}:${row.kind}:${row.declarationId}`, `rowId 与 identity 不一致：${row.rowId}`);
  assert.equal(typeof row.profile, 'string', `profile 类型无效：${row.rowId}`);
  assert.ok(Object.hasOwn(ACTIVE_PROFILES, row.profile) && ACTIVE_PROFILES[row.profile].includes(row.contractUnit), `profile/unit 不属于 active registry：${row.rowId}`);
  assert.equal(typeof row.contractUnit, 'string', `contractUnit 类型无效：${row.rowId}`);
  assert.equal(typeof row.kind, 'string', `kind 类型无效：${row.rowId}`);
  assert.equal(typeof row.declarationId, 'string', `declarationId 类型无效：${row.rowId}`);
  assert.equal(typeof row.sourcePath, 'string', `sourcePath 类型无效：${row.rowId}`);
  assert.equal(row.sourcePath, `ofsl/dsl/modules/${row.contractUnit}/${row.contractUnit}.ofsl.ts`, `sourcePath 与 contractUnit 不一致：${row.rowId}`);
  assert.ok(['pre-migration', 'live-source'].includes(sourceStage), 'sourceStage 无效');
  if (row.action === 'add' && sourceStage === 'pre-migration') {
    for (const key of TARGET_SOURCE_COORDINATE_KEYS) assert.equal(row[key], null, `add current 必须为 null：${key}`);
  } else {
    assert.ok(Number.isInteger(row.sourceLine) && row.sourceLine > 0, `sourceLine 无效：${row.rowId}`);
    assert.ok(row.sourceSignature && typeof row.sourceSignature === 'object' && !Array.isArray(row.sourceSignature), `sourceSignature 类型无效：${row.rowId}`);
    assert.match(row.sourceSignatureDigest, /^[0-9a-f]{64}$/, `sourceSignatureDigest 格式无效：${row.rowId}`);
    assert.match(row.sourceDeclarationDigest, /^[0-9a-f]{64}$/, `sourceDeclarationDigest 格式无效：${row.rowId}`);
    assert.equal(row.sourceSignatureDigest, sha256OfCanonicalJson(row.sourceSignature), `sourceSignatureDigest 漂移：${row.rowId}`);
    assert.equal(row.sourceDeclarationDigest, sha256OfCanonicalJson({ sourcePath: row.sourcePath, line: row.sourceLine, sourceSignature: row.sourceSignature }), `sourceDeclarationDigest 漂移：${row.rowId}`);
  }
  for (const key of ['exposure', 'publicOwner', 'publicSubject', 'publicVerb', 'cSymbol', 'cSignature', 'cppPath', 'tsPath']) {
    assert.ok(row[key] === null || typeof row[key] === 'string' || (allowObjectProjections && ((typeof row[key] === 'object' && !Array.isArray(row[key])) || (key === 'publicVerb' && Array.isArray(row[key])))), `${key} 类型/nullability 无效：${row.rowId}`);
  }
  assert.ok(row.lifecycle === null || (typeof row.lifecycle === 'object' && !Array.isArray(row.lifecycle)), `lifecycle 类型/nullability 无效：${row.rowId}`);
  assert.ok(Array.isArray(row.requires), `requires 类型无效：${row.rowId}`);
  assert.ok(row.resourceResult === null || (typeof row.resourceResult === 'object' && !Array.isArray(row.resourceResult)), `resourceResult 类型/nullability 无效：${row.rowId}`);
  if (row.resourceResult !== null) {
    const { relation, dependencies } = row.resourceResult;
    assert.ok([null, 'independent', 'dependent'].includes(relation), 'resourceResult.relation 无效');
    assert.ok(Array.isArray(dependencies) && dependencies.every((value) => typeof value === 'string' && value.length), 'resourceResult.dependencies 无效');
    assert.equal(new Set(dependencies).size, dependencies.length, 'resourceResult.dependencies 重复');
    assert.equal(dependencies.length === 0, relation !== 'dependent', 'resourceResult.relation/dependencies 冲突');
  }
  assert.ok(Array.isArray(row.caseIds), `caseIds 类型无效：${row.rowId}`);
  assert.ok(row.caseIds.every((caseId) => typeof caseId === 'string' && caseId.length > 0), `caseIds 内容无效：${row.rowId}`);
  if (materialized) assert.equal('v2MetadataPresent' in row, false, `materialized row 不得包含内存字段：${row.rowId}`);
  return row;
}

export function validateTargetDecisionRow(row, { currentRow = null, sourceStage = 'live-source' } = {}) {
  assert.ok(row && typeof row === 'object' && !Array.isArray(row), 'target decision row 必须是 object');
  for (const key of TARGET_DECISION_REQUIRED_KEYS) assert.equal(key in row, true, `target decision row 缺少必填键：${row.rowId ?? '<unknown>'}.${key}`);
  validateSpecRow({ ...row, v2MetadataPresent: false }, { allowObjectProjections: true, sourceStage });
  assert.equal(typeof row.ordinal, 'number', `ordinal 类型无效：${row.rowId}`);
  assert.ok(Number.isInteger(row.ordinal) && row.ordinal > 0, `ordinal 无效：${row.rowId}`);
  assert.ok(['add', 'retain', 'move', 'split', 'merge', 'delete', 'rename'].includes(row.action), `action 无效：${row.rowId}`);
  assert.ok(['decision-reviewed', 'blocked'].includes(row.status), `target decision status 无效：${row.rowId}`);
  if (['split', 'merge'].includes(row.action)) assert.equal(row.status, 'blocked', 'split/merge 未批准具体关系必须 blocked');
  assert.equal(typeof row.semanticRetention, 'boolean', `semanticRetention 类型无效：${row.rowId}`);
  assert.equal(typeof row.renameRequired, 'boolean', `renameRequired 类型无效：${row.rowId}`);
  assert.ok(row.threadSafe === null || typeof row.threadSafe === 'boolean', `threadSafe 类型/nullability 无效：${row.rowId}`);
  for (const key of ['requires', 'caseIds', 'sharedVectors', 'negativeVectors', 'blockerReasons', 'relatedRowIds']) assert.ok(Array.isArray(row[key]), `${key} 类型无效：${row.rowId}`);
  assert.ok(row.blockerReasons.every((reason) => typeof reason === 'string' && reason.length > 0), `blockerReasons 内容无效：${row.rowId}`);
  for (const key of ['developmentOwnerStage', 'finalPolicy', 'receiptScope', 'reviewer', 'reviewedAt']) assert.equal(typeof row[key], 'string', `${key} 类型无效：${row.rowId}`);
  assert.ok(typeof row.generationRunId === 'string' || (row.generationRunId === null && row.status === 'decision-reviewed' && row.reviewProvenance?.currentAuthority?.authorityBasis === row.authorityBasis), 'generationRunId 阶段无效');
  if (row.status === 'decision-reviewed') {
    assert.equal(typeof row.authorityBasis, 'string', `reviewed authorityBasis 类型无效：${row.rowId}`);
    assert.ok(/^[A-Za-z][A-Za-z0-9._:/#-]{2,}$/.test(row.authorityBasis), `reviewed authorityBasis 格式不可审计：${row.rowId}`);
  } else assert.equal(row.authorityBasis, null, `blocked authorityBasis 必须为 null：${row.rowId}`);
  if (row.action === 'delete') {
    assert.equal(row.targetDeclarationId, null, `delete row targetDeclarationId 必须为 null：${row.rowId}`);
    for (const key of TARGET_PROJECTION_KEYS) assert.equal(row[key], null, `delete row projection 必须为 null：${row.rowId}.${key}`);
    assert.equal(row.publicSubject, null, `delete row publicSubject 必须为 null：${row.rowId}`);
    assert.equal(row.publicVerb, null, `delete row publicVerb 必须为 null：${row.rowId}`);
  } else if (row.status !== 'blocked') {
    assert.equal(typeof row.targetDeclarationId, 'string', `非 delete row targetDeclarationId 必须为 string：${row.rowId}`);
    assert.ok(row.targetDeclarationId.length > 0, `非 delete row targetDeclarationId 为空：${row.rowId}`);
  }
  if (row.status === 'blocked') {
    for (const key of ['targetDeclarationId', 'publicOwner']) assert.equal(row[key], null, `blocked ${key} 必须为 null：${row.rowId}`);
    assert.equal(row.verbDecisionStatus, 'blocked', `blocked row verbDecisionStatus 必须为 blocked：${row.rowId}`);
    assert.equal(row.publicSubject, null, `blocked row publicSubject 必须为 null：${row.rowId}`);
    assert.equal(row.publicVerb, null, `blocked row publicVerb 必须为 null：${row.rowId}`);
    for (const key of TARGET_PROJECTION_KEYS) assert.equal(row[key], null, `blocked row projection 必须为 null：${row.rowId}.${key}`);
    assert.ok(row.blockerReasons.length > 0, `blocked row blockerReasons 不能为空：${row.rowId}`);
  } else {
    if (row.kind === 'method' && row.action !== 'delete') {
      for (const key of ['publicOwner', 'publicSubject']) assert.equal(typeof row[key], 'string', `reviewed method 字段不能为空：${row.rowId}.${key}`);
      assert.notEqual(row.publicVerb, null, `reviewed method publicVerb 不能为空：${row.rowId}`);
      for (const key of TARGET_PROJECTION_KEYS.filter((key) => key !== 'cHeader')) assert.notEqual(row[key], null, `reviewed method projection 不能为空：${row.rowId}.${key}`);
      validateReviewedPublicSurface(row);
    }
    if (row.kind === 'global' && row.exposure === 'portable_api') {
      for (const key of ['publicOwner', 'publicSubject', 'publicVerb', 'cSymbol']) assert.equal(typeof row[key], 'string', `reviewed global 字段不能为空：${row.rowId}.${key}`);
      validateReviewedPublicSurface(row);
    }
    if (row.kind === 'type' && row.action !== 'delete') assert.equal(typeof row.publicOwner, 'string', `reviewed type publicOwner 不能为空：${row.rowId}`);
  }
  if (currentRow) {
    for (const key of ['profile', 'contractUnit', 'kind', 'declarationId', 'sourcePath', 'sourceLine', 'sourceSignatureDigest', 'sourceDeclarationDigest']) {
      assert.deepEqual(row[key], currentRow[key], `target/current identity 漂移：${row.rowId}.${key}`);
    }
  }
  return row;
}

function validateReviewedPublicSurface(row) {
  assert.equal(PUBLIC_OWNER_PATTERN.test(row.publicOwner), true, `reviewed publicOwner 逻辑路径无效：${row.rowId}`);
  assert.equal(PUBLIC_SUBJECT_PATTERN.test(row.publicSubject), true, `reviewed publicSubject 无效：${row.rowId}`);
  if (isSubjectOnlyPublicVerb(row.publicVerb)) {
    assert.equal(isRegisteredSubjectOnlyOneShotSubject(row.publicSubject), true, `reviewed subject-only 未登记：${row.rowId}`);
  } else {
    assert.equal(isClosedPublicVerb(row.publicVerb), true, `reviewed publicVerb 不在 closed registry：${row.rowId}`);
  }
  assert.equal(row.cSymbol, expectedPublicCSymbol(row.publicSubject, row.publicVerb), `reviewed C symbol 不是 subject/verb 机械投影：${row.rowId}`);
}

export function validateReviewedProjectionUniqueness(rows) {
  for (const key of ['cSymbol', 'wasmExport']) {
    const owners = new Map();
    for (const row of rows.filter((entry) => entry.status === 'decision-reviewed')) {
      if (row[key] === null || row[key] === undefined) continue;
      const value = typeof row[key] === 'string' ? row[key] : JSON.stringify(row[key]);
      if (owners.has(value)) throw new Error(`reviewed projection collision：${key}=${value} rows=${owners.get(value)},${row.rowId}`);
      owners.set(value, row.rowId);
    }
  }
  return true;
}
