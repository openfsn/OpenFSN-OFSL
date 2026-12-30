import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

import {
  TARGET_DECISION_SHARD_DIR,
  TARGET_DECISIONS_PATH,
  repoRoot,
  extractCurrentInventory,
  rebindTargetSourceCoordinates,
  targetDecisionSemanticDigest,
  validateTargetCoverage,
} from './inventoryModel.mjs';
import { resolveTargetSourceRow } from './targetCoverageAdapter.mjs';
import {
  buildSourceTargetExpectation,
  readCurrentSourceApprovalDigest,
  sourceApprovalDigestOfRows,
  validateCurrentSourceApproval,
  validateSourceTargetResourceRelations,
  validateSourceTargetRows,
} from './sourceTargetExpectation.mjs';
import { compileSourceUnitsInMemory } from '../../../scripts/compiler/compile-dsl.mjs';
import { sha256OfCanonicalJson } from '../../../scripts/release/lib/release-utils.mjs';

const HISTORICAL_SOURCE_ROW_COUNT = 351;
const CURRENT_SOURCE_ROW_COUNT = 633;
const RFC0053_RETIRED_HISTORICAL_ROW_COUNT = 158;
const ACTIVE_HISTORICAL_SOURCE_ROW_COUNT = HISTORICAL_SOURCE_ROW_COUNT - 1 - RFC0053_RETIRED_HISTORICAL_ROW_COUNT;
const ADDED_SOURCE_ROW_COUNT = CURRENT_SOURCE_ROW_COUNT - ACTIVE_HISTORICAL_SOURCE_ROW_COUNT;

function readTargetIndexBytes() {
  const paths = [TARGET_DECISIONS_PATH, ...listPartPaths()];
  return paths.map((path) => ({
    path,
    sha256: createHash('sha256').update(readFileSync(resolve(repoRoot, path))).digest('hex'),
  }));
}

function listPartPaths() {
  const index = JSON.parse(readFileSync(resolve(repoRoot, TARGET_DECISIONS_PATH), 'utf8'));
  return index.parts.map((part) => `${TARGET_DECISION_SHARD_DIR}/${part.path.split('/').at(-1)}`);
}

test('Compiler 内存入口无输出，失败可捕获且不终止调用方', () => {
  const originalWrite = process.stdout.write;
  let output = '';
  process.stdout.write = (chunk) => {
    output += String(chunk);
    return true;
  };
  try {
    assert.equal(compileSourceUnitsInMemory(['ofsl/dsl/modules/crypto_primitives/crypto_primitives.ofsl.ts']).length, 1);
  } finally {
    process.stdout.write = originalWrite;
  }
  assert.equal(output, '');
  assert.throws(
    () => compileSourceUnitsInMemory(['ofsl/dsl/modules/missing/missing.ofsl.ts']),
    /内存编译失败：.*DSL source does not exist/s,
  );
  assert.equal(true, true, '失败抛出后测试调用方仍能继续执行');
});

test('source expected 从当前 DSL/IDL 与原 projection 重算，并绑定历史身份和行为字段', () => {
  const before = readTargetIndexBytes();
  const expected = buildSourceTargetExpectation({ sourceRoot: repoRoot });
  const after = readTargetIndexBytes();

  assert.deepEqual(after, before, '构建 Source expected 不得改写历史 target raw bytes');
  assert.equal(expected.schemaVersion, 'ofsl-v2-source-target-expectation-1');
  assert.equal(expected.sourceRoot, repoRoot);
  assert.equal(expected.rowCount, expected.rows.length);
  assert.equal(expected.rows.length, CURRENT_SOURCE_ROW_COUNT);
  const currentOrdinals = expected.rows.map(({ ordinal }) => ordinal).sort((left, right) => left - right);
  assert.equal(new Set(currentOrdinals).size, CURRENT_SOURCE_ROW_COUNT, '当前 Source ordinal 必须唯一');
  assert.equal(currentOrdinals[0], 1);
  assert.equal(currentOrdinals.at(-1), HISTORICAL_SOURCE_ROW_COUNT + ADDED_SOURCE_ROW_COUNT,
    '新增 Source ordinal 必须续接完整历史尾部，退休行 ordinal 不复用');
  assert.match(expected.currentInventoryDigest, /^[0-9a-f]{64}$/);
  assert.match(expected.expectationDigest, /^[0-9a-f]{64}$/);

  const row = expected.rows.find(({ rowId }) => rowId === 'crypto_symmetric:method:CryptoSymmetric.aes128CtrCrypt');
  assert.ok(row, 'RFC-0053 拆迁方法必须在当前 Source expected 中保留规范投影');
  assert.equal(row.action, 'move');
  assert.equal(row.publicOwner, 'crypto.symmetric.AES128CTR');
  assert.equal(row.publicSubject, 'aes128ctr');
  assert.deepEqual(row.publicVerb, []);
  assert.equal(row.cppMethod, 'crypt');
  assert.equal(row.tsExport, 'AES128CTR');
  assert.equal(row.packageExport, 'crypto/symmetric/AES128CTR');
  assert.equal(row.reviewProvenance?.isHistorical, false);
  assert.equal(row.authorityBasis, row.reviewProvenance.currentAuthority.authorityBasis);
  assert.equal(row.generationRunId, null, '源决策不能伪造真实 Generator run');
  const historicalNumeric = expected.rows.find(({ rowId }) => rowId === 'numeric:method:Numeric.convert');
  assert.equal(historicalNumeric.reviewProvenance?.isHistorical, true);
  assert.equal(typeof historicalNumeric.reviewProvenance?.reviewedAt, 'string');
  assert.equal(historicalNumeric.reviewProvenance.status, 'decision-reviewed');
  assert.ok(historicalNumeric.reviewProvenance.fieldApproval.historicalReusedFields.includes('requires'));
  assert.equal(historicalNumeric.authorityBasis, historicalNumeric.reviewProvenance.currentAuthority.authorityBasis);
  assert.notEqual(historicalNumeric.authorityBasis, historicalNumeric.reviewProvenance.authorityBasis);
  assert.equal(typeof historicalNumeric.reviewProvenance.generationRunId, 'string');
  const historical = listPartPaths().flatMap((path) => readFileSync(resolve(repoRoot, path), 'utf8')
    .split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line)));
  assert.equal(historical.length, HISTORICAL_SOURCE_ROW_COUNT);
  const current = extractCurrentInventory().rows;
  for (const original of historical) {
    const actual = expected.rows.find((entry) => entry.rowId === original.rowId);
    if (original.rowId === 'logger:method:Logger.logWrite') {
      assert.equal(actual, undefined, 'RFC-0046 已退休的旧 logger stub 不得继续进入当前 Source expected');
      assert.equal(original.targetDeclarationId, 'logger.Logger.write');
      assert.equal(original.cSymbol, 'ofsn_log_write');
      continue;
    }
    if (resolveTargetSourceRow(original, current) === null) {
      assert.equal(actual, undefined, `RFC-0053 已拆迁/退役历史行不得直接冒充原 rowId：${original.rowId}`);
      continue;
    }
    assert.equal(actual.ordinal, original.ordinal);
    assert.deepEqual(Object.fromEntries(['status', 'reviewer', 'reviewedAt', 'authorityBasis', 'generationRunId']
      .map((key) => [key, actual.reviewProvenance[key]])), Object.fromEntries(['status', 'reviewer', 'reviewedAt', 'authorityBasis', 'generationRunId']
      .map((key) => [key, original[key]])), `历史 provenance 必须保留：${original.rowId}`);
  }
});

test('只读 proposal 保留351冻结记录并按RFC-0046退休旧stub，新增行不伪造历史批准', () => {
  const before = readTargetIndexBytes();
  const proposal = readCurrentSourceApprovalDigest();
  assert.deepEqual(readTargetIndexBytes(), before, '当前 source 选择不得改写冻结 target decisions');
  assert.equal(proposal.rowCount, CURRENT_SOURCE_ROW_COUNT);
  assert.equal(proposal.archivedHistoricalRowCount, HISTORICAL_SOURCE_ROW_COUNT);
  assert.equal(proposal.historicalRowCount, ACTIVE_HISTORICAL_SOURCE_ROW_COUNT);
  assert.equal(proposal.retiredHistoricalRowIds.length, 1 + RFC0053_RETIRED_HISTORICAL_ROW_COUNT);
  assert.equal(proposal.retiredHistoricalRowIds.includes('logger:method:Logger.logWrite'), true);
  assert.notEqual(proposal.historicalSourceApprovalDigest, '5fc1da381cb58b76583c40d5732a5ed2c6c4455ea6968be8e33c96cfbbeb3956',
    '当前 logger 退役与新增显式授权元数据必须重新签审，不能继承旧351摘要');
  assert.equal(proposal.addedRows.length, ADDED_SOURCE_ROW_COUNT);
  const loggerRows = proposal.addedRows.filter((row) => row.profile === 'logger');
  assert.equal(loggerRows.length, 15, 'live LoggerSession additions 必须完整进入待审 proposal');
  assert.equal(loggerRows.filter((row) => row.kind === 'method').length, 10);
  assert.equal(loggerRows.filter((row) => row.kind === 'type').length, 5);
  assert.equal(loggerRows.some((row) => row.rowId === 'logger:method:Logger.logWrite'), false,
    '不得将已退休 Logger.write 映射为新 LoggerSession 行');
  const debugContainerRows = proposal.addedRows.filter((row) => row.contractUnit === 'debug' && row.kind === 'container');
  assert.deepEqual(debugContainerRows.map((row) => row.rowId), ['debug:container:Debug'],
    'RFC-0046 新增的 debug 单元只产生一个结构性 container 行');
  assert.deepEqual(Object.fromEntries(['action', 'exposure', 'publicOwner', 'cSymbol']
    .map((key) => [key, debugContainerRows[0][key]])), {
    action: 'retain', exposure: 'internal', publicOwner: null, cSymbol: null,
  }, 'Debug container 必须保留 Generator 的结构性投影，不冒充公开 API');
  const debugPublicRows = proposal.addedRows.filter((row) => row.contractUnit === 'debug' && row.kind !== 'container');
  assert.ok(debugPublicRows.length > 0, 'debug 公共声明必须进入新增 Source proposal');
  assert.ok(debugPublicRows.every((row) => row.action === 'add'
    && typeof row.exposure === 'string' && row.exposure.length > 0
    && typeof row.publicOwner === 'string' && row.publicOwner.length > 0),
  'debug 公开声明必须保留明确 action、exposure 和 publicOwner');
  const debugMethods = debugPublicRows.filter((row) => row.kind === 'method');
  assert.ok(debugMethods.length > 0, 'Debug Console 方法必须进入公开投影');
  assert.ok(debugMethods.every((row) => row.exposure === 'portable_api'
    && row.publicOwner === 'debug.Console'
    && typeof row.publicSubject === 'string' && row.publicSubject.length > 0
    && typeof row.publicVerb === 'string' && row.publicVerb.length > 0
    && typeof row.cSymbol === 'string' && row.cSymbol.length > 0),
  'Debug Console 方法必须保留完整公开元数据和 C ABI 投影');
  assert.deepEqual(proposal.addedRows.map((row) => row.ordinal), Array.from(
    { length: ADDED_SOURCE_ROW_COUNT },
    (_, index) => HISTORICAL_SOURCE_ROW_COUNT + index + 1,
  ));
  for (const row of proposal.addedRows) {
    assert.deepEqual(row.reviewProvenance, { isHistorical: false });
    for (const key of ['reviewer', 'reviewedAt', 'generationRunId', 'authorityBasis']) assert.equal(row[key], null);
    assert.equal(row.status, 'pending', 'proposal 不是批准');
  }
});

test('历史坐标仅在内存重绑，严格coverage仍拒绝旧坐标与未知映射', () => {
  const before = readTargetIndexBytes();
  const historical = listPartPaths().flatMap((path) => readFileSync(resolve(repoRoot, path), 'utf8')
    .split(/\r?\n/).filter(Boolean).map(JSON.parse));
  const current = extractCurrentInventory().rows;
  const retiredRows = historical.filter((row) => resolveTargetSourceRow(row, current) === null);
  const retiredLoggerRows = retiredRows.filter((row) => row.rowId === 'logger:method:Logger.logWrite');
  assert.equal(historical.length, HISTORICAL_SOURCE_ROW_COUNT, '冻结历史仍必须完整保留351条记录');
  assert.equal(retiredLoggerRows.length, 1, 'RFC-0046 本轮仅退休唯一旧 logger stub');
  assert.equal(retiredRows.length, 1 + RFC0053_RETIRED_HISTORICAL_ROW_COUNT, '仅 RFC-0046 与 RFC-0053 退役/拆迁行不得直接映射到 live source');
  const retiredIds = new Set(retiredRows.map((row) => row.rowId));
  const activeHistorical = historical.filter((row) => !retiredIds.has(row.rowId));
  assert.equal(activeHistorical.length, ACTIVE_HISTORICAL_SOURCE_ROW_COUNT);
  assert.equal(resolveTargetSourceRow(retiredLoggerRows[0], current), null,
    'RFC-0046 退役的 Logger.write 不得绑定到 live LoggerSession');

  const binding = rebindTargetSourceCoordinates(activeHistorical, current);
  const physicalRows = activeHistorical.map((row) => current.find((entry) => entry.rowId === row.rowId
    || row.rowId === 'deterministic_random:method:Random.get' && entry.rowId === 'deterministic_random:method:DeterministicRandom.randomGet'));
  assert.equal(binding.beforeSemanticDigest, targetDecisionSemanticDigest(activeHistorical));
  assert.equal(binding.afterSemanticDigest, binding.beforeSemanticDigest);
  assert.ok(binding.changedFieldCounts.sourceLine > 0);
  assert.throws(() => validateTargetCoverage(activeHistorical, physicalRows), /materialized add source identity/);
  assert.equal(validateTargetCoverage(binding.rows, physicalRows).targetCount, ACTIVE_HISTORICAL_SOURCE_ROW_COUNT);
  assert.throws(() => rebindTargetSourceCoordinates(activeHistorical, current, { sourceIdentities: {} }), /无对应 live declaration/);
  assert.deepEqual(readTargetIndexBytes(), before);
});

test('文件系统新增行严格绑定授权与资源伴随签名、权限、所有权和类型字段', () => {
  const proposal = readCurrentSourceApprovalDigest();
  const rows = proposal.addedRows.filter((row) => row.profile === 'filesystem');
  assert.ok(rows.length > 0, 'filesystem 拆分子单元新增行不得为空');
  for (const [unit, name, owner, subject, verb, method, requirements, output] of [
    ['filesystem_io', 'handleClose', 'FileHandle', 'file_handle', 'close', 'close', ['filesystem.close', 'filesystem.grant_valid'], { type: 'void' }],
    ['filesystem_io', 'handleRead', 'FileHandle', 'file_handle', 'read', 'readSync', ['filesystem.grant_valid', 'filesystem.read'], { type: 'bytes', ownership: 'caller' }],
    ['filesystem_io', 'handleWrite', 'FileHandle', 'file_handle', 'write', 'writeSync', ['filesystem.grant_valid', 'filesystem.write'], { type: 'uint64' }],
    ['filesystem_io', 'syncOpen', 'File', 'file_sync', 'open', 'openSync', ['filesystem.grant_valid'], { type: 'FileHandleRef', ownership: 'caller' }],
    ['filesystem_io', 'syncRead', 'File', 'file_sync', 'read', 'readSync', ['filesystem.grant_valid', 'filesystem.read'], { type: 'bytes', ownership: 'caller' }],
    ['filesystem_io', 'syncWrite', 'File', 'file_sync', 'write', 'writeSync', ['filesystem.grant_valid', 'filesystem.write'], { type: 'uint64' }],
  ]) {
    const row = rows.find((entry) => entry.contractUnit === unit && entry.declarationId === `FilesystemIo.${name}`);
    assert.ok(row, `缺少 ${unit}.${name}`);
    assert.equal(row.publicOwner, `filesystem_io.${owner}`);
    assert.equal(row.targetDeclarationId, `filesystem_io.${owner}.${method}`);
    assert.equal(row.publicSubject, subject);
    assert.equal(row.publicVerb, verb);
    assert.equal(row.cSymbol, `ofsn_${subject}_${verb}`);
    assert.equal(row.wasmExport, row.cSymbol);
    assert.equal(row.cppClass, owner);
    assert.equal(row.cppMethod, method);
    assert.equal(row.tsExport, owner);
    assert.equal(row.packageExport, `filesystem_io/${owner}`);
    assert.equal(row.exposure, 'portable_api');
    assert.equal(row.cSignature.requiresContext, true);
    assert.equal(row.sourceSignature.authorizationRoute, 'managed_r1');
    assert.deepEqual(row.requires, requirements);
    assert.deepEqual(row.output, output);
  }
  for (const [name, fields, expectedTarget, expectedPackage] of [
    ['SyncOpenRequest', [['uri', { t: 'string' }], ['mode', { t: 'string' }]], 'filesystem_io.file.SyncOpenRequest', 'filesystem_io/file/SyncOpenRequest'],
    ['SyncPathRequest', [['uri', { t: 'string' }]], 'filesystem_io.SyncPathRequest', 'filesystem_io/SyncPathRequest'],
  ]) {
    const row = rows.find((entry) => entry.contractUnit === 'filesystem_io' && entry.declarationId === name);
    assert.ok(row, `缺少 filesystem_io.${name}`);
    assert.equal(row.targetDeclarationId, expectedTarget);
    assert.equal(row.packageExport, expectedPackage);
    assert.equal(row.exposure, 'value_type');
    assert.equal(row.cSymbol, null);
    assert.equal(row.wasmExport, null);
    assert.deepEqual(row.sourceSignature.f, fields);
  }
  const open = rows.find((row) => row.contractUnit === 'filesystem_io' && row.declarationId === 'FilesystemIo.syncOpen');
  assert.equal(open.sourceSignature.authorizationRoute, 'managed_r1');
  assert.deepEqual(open.sourceSignature.q, ['filesystem.grant_valid']);
  assert.deepEqual(open.sourceSignature.select, { parameter: 'request', field: 'mode', cases: [
    { value: 'r', all: ['filesystem.read'] }, { value: 'w', all: ['filesystem.write'] }, { value: 'wx', all: ['filesystem.write'] },
  ] });
  assert.deepEqual(open.sourceSignature.ownedRequest, { parameter: 'request' });
  assert.deepEqual(open.sourceSignature.resourceCompanion, {
    ownerParameter: 'owner', resource: 'return', companionParameter: 'companion', byteLength: 32, cleanup: 'ofsn_resource_cleanup_v1',
  });
  const existsRow = rows.find((row) => row.contractUnit === 'filesystem_meta' && row.declarationId === 'FilesystemMeta.syncExists');
  assert.equal(existsRow.sourceSignature.permissionDenied, 'false');
  assert.equal(open.cppMethod, 'openSync');
  assert.equal(open.cSymbol, 'ofsn_file_sync_open');
  assert.deepEqual(open.requires, ['filesystem.grant_valid']);
  assert.throws(() => validateCurrentSourceApproval(proposal.addedRows), /未审源码变化不得继承历史批准/);
});

test('权限selector、route与R2元数据任一变化必须改变Source审批摘要', () => {
  const { addedRows } = readCurrentSourceApprovalDigest();
  const before = sourceApprovalDigestOfRows(addedRows);
  for (const [rowId, key, mutate] of [
    ['filesystem_io:method:FilesystemIo.syncOpen', 'select', (value) => { value.cases[0].all = ['filesystem.write']; }],
    ['filesystem_io:method:FilesystemIo.syncOpen', 'authorizationRoute', () => 'legacy_literal'],
    ['filesystem_io:method:FilesystemIo.syncOpen', 'ownedRequest', (value) => { value.parameter = 'other'; }],
    ['filesystem_io:method:FilesystemIo.syncOpen', 'resourceCompanion', (value) => { value.byteLength = 16; }],
    ['filesystem_meta:method:FilesystemMeta.syncExists', 'permissionDenied', () => 'true'],
  ]) {
    const rows = structuredClone(addedRows);
    const row = rows.find((entry) => entry.rowId === rowId);
    const replacement = mutate(row.sourceSignature[key]);
    if (replacement !== undefined) row.sourceSignature[key] = replacement;
    row.sourceSignatureDigest = sha256OfCanonicalJson(row.sourceSignature);
    assert.notEqual(sourceApprovalDigestOfRows(rows), before, `${key} 不得逃逸Source审批摘要`);
  }
});

test('HashStream 六新增行独立绑定签名、权限、资源与 C/SDK 投影', () => {
  const expected = buildSourceTargetExpectation();
  const byId = new Map(expected.rows.map((row) => [row.rowId, row]));
  const rows = ['hashStreamCreate', 'hashStreamDestroy', 'hashStreamDigest', 'ownerCleanup', 'hashStreamUpdate']
    .map((suffix) => byId.get(`crypto_stream:method:CryptoStream.${suffix}`));
  const type = byId.get('crypto_stream:type:HashStream');
  assert.deepEqual(type.sourceSignature, {
    f: [], k: 'resource', l: { create: 'hashStreamCreate', destroy: 'hashStreamDestroy', ownerCleanup: 'ownerCleanup' },
    n: 'HashStream', p: null, r: null, v: null,
  });
  assert.deepEqual(type.lifecycle, { create: 'hashStreamCreate', destroy: 'hashStreamDestroy', ownerCleanup: 'ownerCleanup' });
  assert.equal(type.resourceCapability, 'linearized');
  assert.equal(type.targetDeclarationId, 'crypto.stream.HashStream');
  assert.equal(type.cSymbol, null);
  assert.equal(type.cSignature, null);
  assert.equal(type.cppMethod, null);
  assert.equal(type.wasmExport, null);
  const stream = { name: 'stream', type: { type: 'HashStream' } };
  const algorithm = { name: 'algorithm', type: { type: 'string', ownership: 'borrow' } };
  const outputLength = { name: 'outputLength', type: { type: 'uint32' } };
  const data = { name: 'data', type: { type: 'bytes', ownership: 'borrow' } };
  const expectations = [
    { method: 'create', subject: 'hash_stream', verb: 'create', exposure: 'portable_api', requires: ['crypto_stream.stream'], inputs: [algorithm, outputLength], output: { type: 'HashStream', ownership: 'caller' }, parameters: [algorithm, outputLength], result: { type: 'HashStream' }, resourceResult: { relation: 'independent', dependencies: [] } },
    { method: 'dispose', cppMethod: '~HashStream', subject: 'hash_stream', verb: 'destroy', exposure: 'portable_api', requires: [], inputs: [{ ...stream, ownership: 'transfer' }], output: { type: 'void' }, parameters: [stream], result: { type: 'void' }, resourceResult: null },
    { method: 'digest', subject: 'hash_stream', verb: 'complete', exposure: 'portable_api', requires: ['crypto_stream.stream'], inputs: [{ ...stream, ownership: 'borrow' }], output: { type: 'bytes', ownership: 'caller' }, parameters: [stream], result: { type: 'bytes', ownership: 'caller' }, resourceResult: null },
    { method: 'ownerCleanup', subject: 'crypto_stream_owner', verb: 'cleanup', exposure: 'native_runtime_abi', requires: [], inputs: [], output: { type: 'void' }, parameters: [], result: { type: 'void' }, resourceResult: null },
    { method: 'update', subject: 'hash_stream', verb: 'update', exposure: 'portable_api', requires: ['crypto_stream.stream'], inputs: [{ ...stream, ownership: 'borrow' }, data], output: { type: 'void' }, parameters: [stream, data], result: { type: 'void' }, resourceResult: null },
  ];
  for (const [index, row] of rows.entries()) {
    const literal = expectations[index];
    assert.equal(row.targetDeclarationId, `crypto.stream.HashStream.${literal.method}`);
    assert.equal(row.cppMethod, literal.cppMethod ?? literal.method);
    assert.equal(row.publicSubject, literal.subject);
    assert.equal(row.publicVerb, literal.verb);
    assert.equal(row.exposure, literal.exposure);
    assert.deepEqual(row.requires, literal.requires);
    assert.deepEqual(row.inputs, literal.inputs);
    assert.deepEqual(row.output, literal.output);
    assert.deepEqual(row.resourceResult, literal.resourceResult);
    assert.equal(row.cHeader, 'ofsn_crypto_stream.h');
    assert.equal(row.cSymbol, `ofsn_${literal.subject}_${literal.verb}`);
    assert.equal(row.wasmExport, row.cSymbol);
    assert.deepEqual(row.cSignature, { parameters: literal.parameters, result: literal.result, requiresContext: literal.requires.length > 0, return: 'ofsn_status_t' });
    assert.equal(row.lifecycle, null);
  }
  for (const row of [...rows, type]) {
    assert.equal(row.action, 'add');
    assert.equal(row.publicOwner, 'crypto.stream.HashStream');
    assert.equal(row.cppNamespace, 'openfsn::crypto::stream');
    assert.equal(row.cppClass, 'HashStream');
    assert.equal(row.tsExport, 'HashStream');
    assert.equal(row.packageExport, 'crypto/stream/HashStream');
    assert.equal(row.threadSafe, false);
    assert.equal(row.ownerUnit, 'crypto_stream');
    assert.equal(row.ownerInstance, null);
    assert.equal(row.reviewProvenance.isHistorical, false);
    assert.deepEqual(row.reviewProvenance.fieldApproval.historicalReusedFields, []);
    assert.equal(Object.hasOwn(row.reviewProvenance, 'reviewer'), false);
    assert.equal(Object.hasOwn(row.reviewProvenance, 'generationRunId'), false);
    assert.equal(row.generationRunId, null);
  }
});

test('新增行的 permission/owner 漂移、未知新增与伪造历史 provenance 不能继承批准', () => {
  const expected = buildSourceTargetExpectation();
  for (const key of ['publicOwner', 'requires']) {
    const rows = structuredClone(expected.rows);
    rows.find((row) => row.rowId === 'crypto_stream:method:CryptoStream.hashStreamCreate')[key] = key === 'requires' ? ['unapproved.permission'] : 'crypto.stream.NewOwner';
    assert.throws(() => validateCurrentSourceApproval(rows), /未审源码变化不得继承历史批准/);
  }
  const rows = structuredClone(expected.rows);
  rows.push({ ...structuredClone(rows.find((row) => row.rowId === 'crypto_stream:method:CryptoStream.hashStreamCreate')), rowId: 'crypto_stream:method:CryptoStream.unapprovedCreate', reviewProvenance: { isHistorical: true } });
  assert.throws(() => validateCurrentSourceApproval(rows), /未审源码变化不得继承历史批准/);
  const forged = structuredClone(expected);
  forged.rows.find((row) => row.rowId === 'crypto_stream:type:HashStream').reviewProvenance.isHistorical = true;
  const { expectationDigest, ...input } = forged;
  forged.expectationDigest = sha256OfCanonicalJson(input);
  assert.throws(() => validateSourceTargetRows(structuredClone(forged.rows), forged), /Source expected.*独立内存/);
});

test('本次规则批准名称独立断言，任意新名与permission不能继承历史批准', () => {
  const expected = buildSourceTargetExpectation();
  const version = expected.rows.find((row) => row.rowId === 'foundation:global:ofsn_abi_get_version');
  assert.equal(version.publicOwner, 'foundation.Version');
  assert.equal(version.cSymbol, 'ofsn_version_get');
  assert.equal(version.targetDeclarationId, 'foundation.Version.get');
  assert.equal(version.cppClass, 'Version');
  assert.equal(version.cppMethod, 'get');
  assert.equal(version.cSignature, 'ofsn_status_t ofsn_version_get(ofsn_version_t* out_version)');
  assert.ok(version.reviewProvenance.fieldApproval.currentRuleFields.includes('publicOwner'));
  const capability = expected.rows.find((row) => row.rowId === 'foundation:global:ofsn_abi_get_capability_version');
  assert.equal(capability.publicOwner, 'foundation.Capability');
  assert.equal(capability.cSymbol, 'ofsn_capability_query');
  assert.equal(capability.targetDeclarationId, 'foundation.Capability.query');
  assert.equal(capability.cppClass, 'Capability');
  assert.equal(capability.cppMethod, 'query');
  assert.equal(capability.cSignature, 'ofsn_status_t ofsn_capability_query(ofsn_capability_t capability, ofsn_version_t* out_version, int32_t* out_supported)');
  const message = expected.rows.find((row) => row.rowId === 'foundation:global:ofsn_status_message');
  assert.equal(message.targetDeclarationId, 'foundation.Status.message');
  assert.equal(message.cppClass, 'Status');
  assert.equal(message.cppMethod, 'message');
  assert.equal(message.cSignature, 'const char* ofsn_status_message_get(ofsn_status_t status)');
  const executor = expected.rows.find((row) => row.rowId === 'execution:method:Execution.executorRunOne');
  assert.equal(executor.publicVerb, 'run_one');
  assert.equal(executor.cppMethod, 'runOne');
  assert.equal(executor.cSymbol, 'ofsn_executor_run_one');
  for (const key of ['publicOwner', 'requires']) {
    const rows = structuredClone(expected.rows);
    rows.find((row) => row.rowId === version.rowId)[key] = key === 'requires' ? ['unapproved.permission'] : 'foundation.NewOwner';
    assert.throws(() => validateCurrentSourceApproval(rows), /未审源码变化不得继承历史批准/);
  }
});

test('Source expected 不接收 Generator actual 作为预期输入，旧投影漂移会被原 validator 拒绝', () => {
  const expected = buildSourceTargetExpectation({ sourceRoot: repoRoot });
  assert.throws(
    () => buildSourceTargetExpectation({ sourceRoot: repoRoot, actualRows: [{ rowId: 'poison' }] }),
    /禁止接收 candidate 或 Generator actual 输入/,
  );
  const altered = structuredClone(expected.rows);
  const target = altered.find(({ rowId }) => rowId === 'crypto_symmetric:method:CryptoSymmetric.aes128CtrCrypt');
  target.cppMethod = 'staleCandidateValue';

  assert.throws(() => validateSourceTargetRows(altered, expected), /Source expected.*cppMethod/);
});

test('SourceRoot 必须绑定当前 Compiler/Generator 模块根', () => {
  assert.throws(
    () => buildSourceTargetExpectation({ sourceRoot: resolve(repoRoot, 'temp/p42u') }),
    /唯一 SourceRoot/,
  );
});

test('actual 合法 null 字段不得通过省略 key 冒充已读回', () => {
  const expected = buildSourceTargetExpectation();
  const actual = structuredClone(expected.rows);
  delete actual.find((row) => row.kind === 'container').publicSubject;
  assert.throws(() => validateSourceTargetRows(actual, expected), /required 字段缺失.*publicSubject/);
});

test('actual 与伪造 expected 一起改值并重算摘要不能自产通过', () => {
  const poisoned = structuredClone(buildSourceTargetExpectation());
  poisoned.rows.find((row) => row.rowId === 'crypto_symmetric:method:CryptoSymmetric.aes128CtrCrypt').cppMethod = 'selfApproved';
  const { expectationDigest, ...input } = poisoned;
  poisoned.expectationDigest = sha256OfCanonicalJson(input);
  assert.throws(() => validateSourceTargetRows(structuredClone(poisoned.rows), poisoned), /Source expected.*独立内存/);
});

test('carrier/ownership/verbDecisionStatus 单字段同改 actual/expected 仍拒绝', () => {
  const expected = buildSourceTargetExpectation();
  for (const key of ['carrier', 'ownership', 'verbDecisionStatus']) {
    const poisoned = structuredClone(expected);
    poisoned.rows.find((row) => row.rowId === 'crypto_symmetric:method:CryptoSymmetric.aes128CtrCrypt')[key] = 'unapproved';
    const { expectationDigest, ...input } = poisoned;
    poisoned.expectationDigest = sha256OfCanonicalJson(input);
    assert.throws(() => validateCurrentSourceApproval(poisoned.rows), /未审源码变化不得继承历史批准/);
    assert.throws(() => validateSourceTargetRows(structuredClone(poisoned.rows), poisoned), /Source expected.*独立内存/);
  }
});

test('资源返回引用须同 unit，并与各自 owner/lifecycle 一致', () => {
  const expected = buildSourceTargetExpectation();
  assert.doesNotThrow(() => validateSourceTargetResourceRelations(expected.rows));
  const id = 'execution:method:Execution.taskGetFuture';
  for (const mutation of [
    (row) => { row.resourceResult = null; },
    (row) => { row.resourceResult.dependencies = ['not.a.creator']; },
    (row) => { row.resourceResult.dependencies = ['synchronization.Mutex.create']; },
    (row) => { row.resourceResult.dependencies = ['execution.Callback.register']; },
    (row) => { row.ownerInstance = 'OtherInstance'; },
  ]) {
    const rows = structuredClone(expected.rows);
    mutation(rows.find((row) => row.rowId === id));
    assert.throws(() => validateSourceTargetResourceRelations(rows), /resourceResult|ownerInstance/);
  }
});

test('consumer/creator 两端自洽的伪造 instance 仍不能替换已批准 source 资源事实', () => {
  const expected = buildSourceTargetExpectation();
  const actual = structuredClone(expected.rows);
  for (const row of actual.filter((entry) => entry.ownerInstance === 'Task')) {
    row.ownerInstance = 'foreignTaskInstance';
    if (row.lifecycle?.ownerInstance) row.lifecycle.ownerInstance = 'foreignTaskInstance';
  }
  assert.throws(() => validateSourceTargetRows(actual, expected), /Source expected.*ownerInstance|Source expected.*lifecycle/);
});
