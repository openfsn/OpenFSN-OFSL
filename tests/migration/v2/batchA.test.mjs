import assert from 'node:assert/strict';
import test from 'node:test';
import {existsSync,lstatSync,mkdirSync,readFileSync,readdirSync,rmSync,writeFileSync} from 'node:fs';
import {dirname,isAbsolute,relative,resolve,sep} from 'node:path';
import {
  extractCurrentInventory,
  APPROVED_ADD_ROW_IDS,
  MATERIALIZED_ADD_SOURCE_IDENTITIES_V1,
  SPEC_ROW_REQUIRED_KEYS,
  TARGET_PROJECTION_KEYS,
  materializeTargetDecisionIndex,
  rebindTargetSourceCoordinates,
  repoRoot,
  toSpecRow,
  validateReviewedProjectionUniqueness,
  validateTargetCoverage,
  validateTargetDecisionRow,
  validateTargetIndexDocument,
  validateCurrentInventory,
} from './inventoryModel.mjs';
import { readCanonicalTargetReadback, validateTargetReadback } from './targetReadbackModel.mjs';
import { resolveTargetSourceRow } from './targetCoverageAdapter.mjs';
import { buildSourceTargetExpectation } from './sourceTargetExpectation.mjs';
import { sha256OfCanonicalJson } from '../../../scripts/release/lib/release-utils.mjs';
import {
  V2_PUBLIC_SURFACE_REGISTRY,
  expectedPublicCSymbol,
  isClosedPublicVerb,
  isRegisteredSubjectOnlyOneShotSubject,
  isSubjectOnlyPublicVerb,
  PUBLIC_OWNER_PATTERN,
} from '../../../scripts/compiler/lib/v2-public-surface-registry.mjs';
import {
  BATCH_02_NUMERIC_MATH_BINARY_EXPECTATIONS,
  BATCH_03_BUFFER_DEPENDENCIES,
  BATCH_03_BUFFER_LIFECYCLE,
  BATCH_03_MEMORY_EXPECTATIONS,
  CANONICAL_FILESYSTEM_TYPE_OWNERS,
} from './batchABenchmarkExpectations.mjs';
test('current inventory', () => {
  const inventory = extractCurrentInventory();
  const result = validateCurrentInventory(inventory);
  assert.equal(result.status, 'valid');
  assert.deepEqual(inventory.summary.profiles.ofstd.actual,{global:7,method:278,type:72,container:14});
  assert.equal(inventory.summary.profiles.ofstd.total, 371);
  assert.equal(inventory.summary.profiles.crypto.actual.method, 117);
  assert.equal(inventory.summary.profiles.crypto.actual.type, 8);
  assert.equal(inventory.summary.profiles.filesystem.actual.method, 56);
  assert.equal(inventory.summary.profiles.filesystem.actual.type, 36);
  assert.deepEqual(inventory.summary.profiles.logger.actual,{global:0,method:10,type:7,container:1});
});
test('Batch E coverage 闭合', () => {
  const historicalRows = targetRows();
  const current = extractCurrentInventory().rows;
  const rows = rebindTargetSourceCoordinates(historicalRows, current).rows;
  const inventory = rows.map((row) => resolveTargetSourceRow(row, current));
  assert.ok(inventory.every(Boolean));
  const coverage = validateTargetCoverage(rows, inventory);
  assert.deepEqual(coverage, {
    currentCount: 351,
    targetCount: 351,
    addCount: 6,
    missing: [],
    extras: [],
    materializedAddRowIds: [...APPROVED_ADD_ROW_IDS].sort(),
    deletedPublicAbsentRowIds: ['collections:method:Collections.listAppend','collections:method:Collections.listClear','collections:method:Collections.listCreate','collections:method:Collections.listDestroy','collections:method:Collections.listGet','collections:method:Collections.listGetSize','collections:method:Collections.listInsert','collections:method:Collections.listRemove','collections:method:Collections.listSet',
      'collections:method:Collections.mapClear','collections:method:Collections.mapCreate','collections:method:Collections.mapDestroy','collections:method:Collections.mapGet','collections:method:Collections.mapGetSize','collections:method:Collections.mapPut','collections:method:Collections.mapRemove','collections:method:Collections.setAdd','collections:method:Collections.setClear',
      'collections:method:Collections.setContains','collections:method:Collections.setCreate','collections:method:Collections.setDestroy','collections:method:Collections.setGetSize','collections:method:Collections.setRemove','collections:method:Collections.valueDestroy','crypto:method:Crypto.decrypt','crypto:method:Crypto.encrypt','crypto:method:Crypto.randomBytes'],
  });
  assert.equal(MATERIALIZED_ADD_SOURCE_IDENTITIES_V1['deterministic_random:method:Random.get'].physicalRowId, 'deterministic_random:method:DeterministicRandom.randomGet');
  const deleted = structuredClone(rows.find((row) => row.rowId === 'crypto:method:Crypto.decrypt'));
  deleted.publicOwner = 'crypto.Crypto';
  assert.throws(() => validateTargetCoverage(rows.map((row) => row.rowId === deleted.rowId ? deleted : row), inventory), /delete row v2 public field/);
  const wrongAction = {...deleted,publicOwner:null,action:'move'};
  assert.throws(() => validateTargetCoverage(rows.map((row) => row.rowId === wrongAction.rowId ? wrongAction : row), inventory), /非 delete targetDeclarationId 缺失/);
  const mapping = structuredClone(MATERIALIZED_ADD_SOURCE_IDENTITIES_V1);
  mapping['deterministic_random:method:Random.get'].physicalRowId = 'deterministic_random:method:DeterministicRandom.engineNextUint64';
  assert.throws(() => validateTargetCoverage(rows, inventory, { sourceIdentities: mapping }), /materialized add physical declaration/);
  const staleAdd = structuredClone(rows.find((row) => row.rowId === 'time:type:Duration'));
  staleAdd.sourceLine += 1;
  assert.throws(() => validateTargetCoverage(rows.map((row) => row.rowId === staleAdd.rowId ? staleAdd : row), inventory), /materialized add source identity/);
});
test('当前Source完整617行覆盖', () => {
  const current = extractCurrentInventory().rows;
  const {rows,rowCount} = buildSourceTargetExpectation({ sourceRoot: repoRoot });
  assert.equal(rowCount, 617);
  assert.deepEqual(rows.map((row) => resolveTargetSourceRow(row, current)?.rowId).sort(), current.map((row) => row.rowId).sort());
});
test('current inventory Spec0002 keys', () => {
  const row = toSpecRow(extractCurrentInventory().rows[0]);
  for (const key of SPEC_ROW_REQUIRED_KEYS) {
    assert.equal(key in row, true, `缺少必填键：${key}`);
  }
  assert.equal('v2MetadataPresent' in row, false);
});
function targetRows() {
  return readdirSync(new URL('./target-decisions/', import.meta.url)).filter((name) => name.endsWith('.jsonl')).sort().flatMap((name) => readFileSync(new URL(`./target-decisions/${name}`, import.meta.url), 'utf8').split('\n').filter(Boolean).map(JSON.parse));
}
function targetFixture() {
  const index = JSON.parse(readFileSync(new URL('./target-decisions.json', import.meta.url), 'utf8'));
  const records = index.parts.map((part) => ({path:part.path,text:readFileSync(new URL(`./${part.path}`, import.meta.url), 'utf8')}));
  return { index, records, rows: records.flatMap((record) => record.text.split('\n').filter(Boolean).map(JSON.parse)) };
}
test('row negatives', () => {
  const rows = targetRows();
  const reviewed = rows.find((row) => row.status === 'decision-reviewed' && row.kind === 'method');
  assert.ok(reviewed, '需要确定存在的 reviewed method 作为 malformed blocked 基线');
  const malformedBlocked = structuredClone(reviewed);
  Object.assign(malformedBlocked, {action:'retain',targetDeclarationId:null,exposure:null,publicOwner:null,publicSubject:null,publicVerb:null,threadSafe:null,requires:[],resourceCapability:null,semanticRetention:false,renameRequired:false,oldSurfaceAction:null,encodingDecision:null,carrier:null,nullable:null,ownership:null,borrow:null,transfer:null,ownerUnit:null,ownerInstance:null,resourceResult:null,lifecycle:null,destroySemantics:null,oldSurfaceNegative:null,readbackDigest:null,authorityBasis:null,
    status:'blocked',blockerReasons:['fixture: status 与 verb 决策不一致'],verbDecisionStatus:'blocked'
  });
  for (const key of TARGET_PROJECTION_KEYS) malformedBlocked[key] = null;
  assert.doesNotThrow(() => validateTargetDecisionRow(malformedBlocked));
  malformedBlocked.verbDecisionStatus = 'accepted';
  assert.throws(() => validateTargetDecisionRow(malformedBlocked), /verbDecisionStatus/);
  assert.throws(() => validateTargetDecisionRow({...reviewed,cSymbol:null}), /cSymbol/);
});
test('target index', () => {
  const fixture = targetFixture();
  const rows = validateTargetIndexDocument(fixture.index, fixture.records);
  assert.equal(rows.length, 351);
  assert.equal(fixture.index.rowCount, rows.length);
  const current = extractCurrentInventory().rows;
  const historicalCurrent = rows.map((row) => resolveTargetSourceRow(row, current));
  assert.ok(historicalCurrent.every(Boolean));
  assert.equal(validateTargetCoverage(rebindTargetSourceCoordinates(rows, historicalCurrent).rows, historicalCurrent).addCount, APPROVED_ADD_ROW_IDS.length);
  assert.deepEqual(rows.filter((row) => row.action === 'add').map((row) => row.rowId), [...APPROVED_ADD_ROW_IDS].sort());
});
test('v2 registry projection coverage', () => {
  const rows = targetRows();
  const reviewedOwnerRows = rows.filter((row) => row.status === 'decision-reviewed' && typeof row.publicOwner === 'string');
  const reviewedPublicRows = rows.filter((row) => row.status === 'decision-reviewed'
    && ((row.kind === 'method' && row.action !== 'delete') || (row.kind === 'global' && row.exposure === 'portable_api')));
  const subjectOnlyRows = reviewedPublicRows.filter((row) => isSubjectOnlyPublicVerb(row.publicVerb));
  const regularRows = reviewedPublicRows.filter((row) => !isSubjectOnlyPublicVerb(row.publicVerb));
  assert.ok(reviewedPublicRows.length > 0, 'reviewed public projection 不得为空');
  assert.ok(subjectOnlyRows.length > 0, 'reviewed subject-only projection 不得为空');
  assert.equal(reviewedOwnerRows.every((row) => PUBLIC_OWNER_PATTERN.test(row.publicOwner)), true);
  assert.deepEqual(Object.fromEntries(Object.keys(CANONICAL_FILESYSTEM_TYPE_OWNERS).map((rowId) => [rowId,rows.find((row) => row.rowId === rowId)?.publicOwner])),CANONICAL_FILESYSTEM_TYPE_OWNERS);
  for (const invalidOwner of ['crypto.Hash.Value', 'crypto.hash.SHA3.Value', 'crypto.hash.SHA3.Value.More']) {
    assert.equal(PUBLIC_OWNER_PATTERN.test(invalidOwner), false, `${invalidOwner} 不得成为 publicOwner`);
  }
  assert.equal(regularRows.every((row) => isClosedPublicVerb(row.publicVerb)), true);
  assert.equal(subjectOnlyRows.every((row) => isRegisteredSubjectOnlyOneShotSubject(row.publicSubject)), true);
  assert.equal(subjectOnlyRows.every((row) => row.cSymbol === expectedPublicCSymbol(row.publicSubject, row.publicVerb)), true);
  assert.equal(V2_PUBLIC_SURFACE_REGISTRY.closedVerbs.every(isClosedPublicVerb), true);
  assert.equal(V2_PUBLIC_SURFACE_REGISTRY.subjectOnlyOneShotSubjects.every(isRegisteredSubjectOnlyOneShotSubject), true);
  assert.equal([...BATCH_02_NUMERIC_MATH_BINARY_EXPECTATIONS, ...BATCH_03_MEMORY_EXPECTATIONS].every((row) => isClosedPublicVerb(row.publicVerb)), true);
  const unregistered = structuredClone(subjectOnlyRows[0]);
  unregistered.publicSubject = 'unregistered_one_shot';
  unregistered.cSymbol = 'ofsn_unregistered_one_shot';
  assert.throws(() => validateTargetDecisionRow(unregistered), /subject-only 未登记/);
});
test('target decisions 通用物化 round-trip 保持确定性且只写入隔离 temp', () => {
  const fixture = targetFixture();
  const rows = validateTargetIndexDocument(fixture.index, fixture.records);
  const tempBase = resolve(repoRoot, 'temp');
  const temporaryParent = process.env.OFSL_MIGRATION_TEST_DIRECTORY
    ? resolve(process.env.OFSL_MIGRATION_TEST_DIRECTORY) : tempBase;
  const parentRelative = relative(tempBase, temporaryParent);
  assert.ok((!parentRelative || (parentRelative !== '..' && !parentRelative.startsWith(`..${sep}`)))
    && !isAbsolute(parentRelative), '验收临时目录必须位于本仓库 temp/**');
  for (let current = temporaryParent; current !== tempBase; current = dirname(current)) {
    if (existsSync(current)) assert.equal(lstatSync(current).isSymbolicLink(), false, `临时目录禁止链接：${current}`);
  }
  assert.equal(lstatSync(tempBase).isSymbolicLink(), false);
  const tempRoot = resolve(temporaryParent, `migration-v2-target-decisions-${process.pid}-${Date.now()}`);
  const tempRelative = relative(tempBase, tempRoot);
  assert.ok(tempRelative && !tempRelative.startsWith('..') && !isAbsolute(tempRelative), 'materialize temp 路径越界');
  let created = false;
  try {
    mkdirSync(tempRoot,{recursive:true});
    created = true;
    writeFileSync(resolve(tempRoot, 'README.md'), '本目录归属 migration-v2 target decisions 隔离测试，测试结束后仅清理本次目录。\n', {encoding:'utf8',flag:'wx'});
    const first = materializeTargetDecisionIndex(rows,{root:tempRoot,metadata:fixture.index});
    const firstRecords = first.parts.map((part) => ({
      path: part.path,
      text: readFileSync(resolve(tempRoot, 'tests/migration/v2', part.path), 'utf8'),
    }));
    assert.deepEqual(validateTargetIndexDocument(first, firstRecords), rows);
    assert.ok(first.parts.every((part) => part.sizeBytes < 40_000), 'materialize shard 超过 40K');
    const second = materializeTargetDecisionIndex(rows,{root:tempRoot,metadata:first});
    assert.equal(second.aggregateDigest, first.aggregateDigest);
    assert.equal(second.indexDigest, first.indexDigest);
  } finally {
    if (created) {
      const cleanupRelative = relative(tempBase, tempRoot);
      assert.ok(cleanupRelative && !cleanupRelative.startsWith('..') && !isAbsolute(cleanupRelative), 'cleanup temp 路径越界');
      rmSync(tempRoot,{recursive:true,force:false});
    }
  }
});
test('target index/aggregate 与 shard size/hash/rowCount tamper 必须 RED', () => {
  const fixture = targetFixture();
  for (const mutate of [
    (index) => { index.indexDigest = '0'.repeat(64); },
    (index) => { index.aggregateDigest = '0'.repeat(64); },
    (index) => { index.parts[0].sizeBytes += 1; },
    (index) => { index.parts[0].rowCount += 1; },
  ]) {
    const index = structuredClone(fixture.index);
    mutate(index);
    assert.throws(() => validateTargetIndexDocument(index, fixture.records));
  }
  const records = structuredClone(fixture.records);
  records[0].text += 'tamper';
  assert.throws(() => validateTargetIndexDocument(fixture.index, records));
  const duplicatePart = structuredClone(fixture.index);
  duplicatePart.parts[1].path = duplicatePart.parts[0].path;
  assert.throws(() => validateTargetIndexDocument(duplicatePart, fixture.records), /shard path 重复/);
});
test('target shard path traversal、missing part、duplicate rowId 与 coverage drift 必须 RED', () => {
  const fixture = targetFixture();
  const traversal = structuredClone(fixture.index);
  traversal.parts[0].path = 'target-decisions/../escape.jsonl';
  assert.throws(() => validateTargetIndexDocument(traversal, fixture.records));
  assert.throws(() => validateTargetIndexDocument(fixture.index, fixture.records.slice(1)));
  assert.throws(() => validateTargetCoverage([...fixture.rows, fixture.rows[0]], extractCurrentInventory().rows));
  assert.throws(() => validateTargetCoverage(fixture.rows.filter((row) => row.action !== 'add'), extractCurrentInventory().rows));
});
test('reviewed projection uniqueness、status统计与正式 case allocation 缺失', () => {
  const rows = targetRows();
  assert.equal(rows.filter((row) => row.status === 'decision-reviewed').length + rows.filter((row) => row.status === 'blocked').length, rows.length);
  assert.doesNotThrow(() => validateReviewedProjectionUniqueness(rows));
  const reviewed = rows.find((row) => row.status === 'decision-reviewed' && row.cSymbol);
  const collision = rows.map((row) => ({...row}));
  const other = collision.find((row) => row.status === 'decision-reviewed' && row.rowId !== reviewed.rowId);
  other.cSymbol = reviewed.cSymbol;
  assert.throws(() => validateReviewedProjectionUniqueness(collision), /projection collision/);
  assert.equal(existsSync(new URL('./case-allocation.json', import.meta.url)), false);
});
test('Batch0.2 Numeric、Math、Binary整批机器decision闭合且保持carrier/readback边界', () => {
  const rows = targetRows();
  const current = new Map(extractCurrentInventory().rows.map((row) => [row.rowId, row]));
  const selected = BATCH_02_NUMERIC_MATH_BINARY_EXPECTATIONS.map((expected) => {
    const row = rows.find((candidate) => candidate.rowId === expected.rowId);
    assert.ok(row, `缺少Batch0.2 target row：${expected.rowId}`);
    return row;
  });
  assert.deepEqual(selected.map((row) => row.status), Array(BATCH_02_NUMERIC_MATH_BINARY_EXPECTATIONS.length).fill('decision-reviewed'));
  for (const expected of BATCH_02_NUMERIC_MATH_BINARY_EXPECTATIONS) {
    const row = rows.find((candidate) => candidate.rowId === expected.rowId);
    const currentRow = current.get(expected.rowId);
    const projectionKeys = ['targetDeclarationId','publicOwner','publicSubject','publicVerb','cSymbol','cppNamespace','cppClass','cppMethod','tsExport','packageExport','carrier'];
    assert.deepEqual(Object.fromEntries(projectionKeys.map((key) => [key,row[key]])),Object.fromEntries(projectionKeys.map((key) => [key,expected[key]])),`Batch0.2 projection漂移：${expected.rowId}`);
    assert.equal(row.action, 'move');
    assert.equal(row.status, 'decision-reviewed');
    assert.equal(row.verbDecisionStatus, 'accepted');
    assert.equal(row.wasmExport, expected.cSymbol);
    assert.equal(row.threadSafe, true);
    assert.equal(row.semanticRetention, true);
    assert.equal(row.renameRequired, false);
    assert.equal(row.oldSurfaceAction, 'delete');
    assert.equal(row.readbackDigest, null);
    assert.deepEqual(row.requires, []);
    assert.deepEqual(row.permissionVariants, []);
    assert.equal(row.resourceCapability, null);
    assert.equal(row.lifecycle, null);
    assert.deepEqual(row.resourceResult,{dependencies:[],relation:'independent'});
    assert.deepEqual(row.inputs, currentRow.inputs);
    assert.deepEqual(row.output, currentRow.output);
    assert.deepEqual(row.cSignature,{parameters:currentRow.inputs,result:currentRow.output,return:'ofsn_status_t'});
  }
  const collision = structuredClone(rows);
  collision.find((row) => row.rowId === 'numeric:method:Numeric.binary').cSymbol = 'ofsn_numeric_unary_execute';
  assert.throws(() => validateReviewedProjectionUniqueness(collision), /projection collision/);
  assert.equal(rows.find((row) => row.rowId === 'binary:method:Binary.inspectLengthPrefixedBytes').publicVerb, 'get');
});
test('Batch0.3 Memory 29 行整批机器decision闭合且保持资源、carrier/readback边界', () => {
  const rows = targetRows();
  const current = new Map(extractCurrentInventory().rows.map((row) => [row.rowId, row]));
  const selected = BATCH_03_MEMORY_EXPECTATIONS.map((expected) => {
    const row = rows.find((candidate) => candidate.rowId === expected.rowId);
    assert.ok(row, `缺少Batch0.3 target row：${expected.rowId}`);
    return row;
  });
  assert.deepEqual(selected.map((row) => row.status), Array(BATCH_03_MEMORY_EXPECTATIONS.length).fill('decision-reviewed'));
  // 批次计数防冻结误报。
  assert.deepEqual(selected.filter((row) => row.renameRequired).map((row) => row.rowId).sort(), BATCH_03_MEMORY_EXPECTATIONS.filter((expected) => expected.renameRequired).map((expected) => expected.rowId).sort());
  for (const expected of BATCH_03_MEMORY_EXPECTATIONS) {
    const row = rows.find((candidate) => candidate.rowId === expected.rowId);
    const currentRow = current.get(expected.rowId);
    const projectionKeys = ['targetDeclarationId','publicOwner','publicSubject','publicVerb','cHeader','cSymbol','cppNamespace','cppClass','cppMethod','tsExport','packageExport','carrier'];
    assert.deepEqual(Object.fromEntries(projectionKeys.map((key) => [key,row[key]])),{...Object.fromEntries(projectionKeys.map((key) => [key,expected[key]])),cHeader:'ofsn_memory.h',cppNamespace:'openfsn::memory'},`Batch0.3 projection漂移：${expected.rowId}`);
    assert.equal(row.action, 'move');
    assert.equal(row.status, 'decision-reviewed');
    assert.equal(row.verbDecisionStatus, 'accepted');
    assert.equal(row.wasmExport, expected.cSymbol);
    assert.equal(row.semanticRetention, true);
    assert.equal(row.renameRequired, expected.renameRequired);
    assert.equal(row.oldSurfaceAction, 'delete');
    assert.equal(row.oldSurfaceNegative, null);
    assert.equal(row.readbackDigest, null);
    assert.deepEqual(row.requires, []);
    assert.deepEqual(row.permissionVariants, []);
    assert.deepEqual(row.inputs, currentRow.inputs);
    assert.deepEqual(row.output, currentRow.output);
    assert.deepEqual(row.cSignature,{parameters:currentRow.inputs,result:currentRow.output,return:'ofsn_status_t'});
    assert.match(row.authorityBasis, /#memory-benchmark\/row\/memory:method:Memory\./);
    if (expected.resource === 'one-shot') {
      assert.equal(row.threadSafe, true);
      assert.equal(row.resourceCapability, null);
      assert.equal(row.lifecycle, null);
      assert.equal(row.ownerInstance, null);
      assert.equal(row.destroySemantics, null);
      assert.deepEqual(row.resourceResult,{dependencies:[],relation:'independent'});
    } else {
      assert.equal(row.threadSafe, false);
      assert.equal(row.resourceCapability, 'linearized');
      assert.deepEqual(row.lifecycle, BATCH_03_BUFFER_LIFECYCLE);
      assert.equal(row.ownerUnit, 'memory');
      assert.equal(row.ownerInstance, 'Buffer');
      assert.deepEqual(row.destroySemantics, BATCH_03_BUFFER_LIFECYCLE);
      assert.deepEqual(row.resourceResult,expected.resource === 'create' ? {dependencies:[],relation:'independent'} : {dependencies:BATCH_03_BUFFER_DEPENDENCIES,relation:'dependent'});
    }
  }
  const collision = structuredClone(rows);
  collision.find((row) => row.rowId === 'memory:method:Memory.bytesEqual').cSymbol = 'ofsn_memory_bytes_compare';
  assert.throws(() => validateReviewedProjectionUniqueness(collision), /projection collision/);
  assert.equal(rows.find((row) => row.rowId === 'memory:method:Memory.encodingEncode').publicOwner, 'memory.EncodingCodec');
  assert.equal(rows.find((row) => row.rowId === 'memory:method:Memory.bytesSecureZero').carrier, 'caller_owned_bytes');
});
test('readback', () => {
  const rows=targetRows();
  const canonical = readCanonicalTargetReadback({root:repoRoot});
  const readback={...structuredClone(canonical.document),rows:structuredClone(canonical.rows)};
  readback.readbackDigest=sha256OfCanonicalJson(readback.rows);
  assert.equal(validateTargetReadback(readback, rows).rowCount, rows.length);
  const resourceRow=rows.find((row) => row.rowId === 'execution:method:Execution.futureTakeResult');
  const nonResourceRow=rows.find((row) => row.rowId === 'execution:method:Execution.capabilityQuery');
  assert.ok(resourceRow, '资源行');
  assert.ok(nonResourceRow, '需要确定存在的 reviewed non-resource row');
  for (const key of ['requires','inputs','output','resourceResult','destroySemantics','cSymbol','cSignature','cppNamespace','cppClass','cppMethod','tsExport','wasmExport','packageExport','publicMethod','generatedCoreAnchor']) {
    const tampered = structuredClone(readback);
    const row = tampered.rows.find((candidate) => candidate[key] !== null && candidate[key] !== undefined) ?? tampered.rows[0];
    row[key] = Array.isArray(row[key]) ? [...row[key],'tampered'] : typeof row[key] === 'object' ? {...row[key],tampered:true} : `${row[key] ?? ''}tampered`;
    tampered.readbackDigest = sha256OfCanonicalJson(tampered.rows);
    assert.throws(() => validateTargetReadback(tampered, rows), new RegExp(key));
  }
  const green = structuredClone(readback);
  green.rows.find((row) => row.rowId === resourceRow.rowId).status = 'green';
  green.readbackDigest = sha256OfCanonicalJson(green.rows);
  const blockedTargets = structuredClone(rows);
  blockedTargets.find((row) => row.rowId === resourceRow.rowId).status = 'blocked';
  assert.throws(() => validateTargetReadback(green, blockedTargets), /GREEN/);
  const structured = structuredClone(readback);
  const structuredRow = structured.rows.find((row) => row.rowId === nonResourceRow.rowId);
  structuredRow.cSignature = {...structuredRow.cSignature,return:'tampered'};
  structured.readbackDigest = sha256OfCanonicalJson(structured.rows);
  assert.throws(() => validateTargetReadback(structured, rows), /cSignature/);
});
