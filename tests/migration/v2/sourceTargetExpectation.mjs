import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';

import { compileSourceUnitsInMemory } from '../../../scripts/compiler/compile-dsl.mjs';
import { resolveModuleCoreBinding, resolveModuleSdkSurface, resolveModuleSdkTargetIds } from '../../../scripts/generator/load-sdk-targets.mjs';
import { buildEmitContext } from '../../../scripts/generator/lib/emit-context.mjs';
import { createGeneratedCSymbolRegistry } from '../../../scripts/generator/lib/emit-context-v2-projection.mjs';
import { buildGenerationObservation } from '../../../scripts/generator/lib/generation-observation.mjs';
import { loadOfslPackagePlan } from '../../../scripts/lib/ofsl-package-plan-loader.mjs';
import { isSubjectOnlyPublicVerb } from '../../../scripts/compiler/lib/v2-public-surface-registry.mjs';
import { sha256OfCanonicalJson } from '../../../scripts/release/lib/release-utils.mjs';
import {
  TARGET_DECISIONS_PATH,
  TARGET_PROJECTION_KEYS,
  TARGET_READBACK_DECISION_KEYS,
  TARGET_READBACK_RESOURCE_KEYS,
  TARGET_READBACK_TYPE_KEYS,
  compareCodeUnits,
  extractCurrentInventory,
  rebindTargetSourceCoordinates,
  repoRoot,
  toSpecRow,
  validateTargetDecisionRow,
  validateTargetIndexDocument,
} from './inventoryModel.mjs';
import { resolveTargetSourceRow, validateTargetCoverage } from './targetCoverageAdapter.mjs';
import { caseIdsForDevelopmentStage } from './caseAllocationModel.mjs';

export const SOURCE_TARGET_EXPECTATION_SCHEMA = 'ofsl-v2-source-target-expectation-1';
export const SOURCE_APPROVAL_AUTHORITY = 'docs/root/decision/0001-plan0042-g0-post-cutover-readback-contract-decision.md#structuredRules/policy/current-source-approval';
const RFC_0046_PATH = 'docs/rfc/RFC-0046-runtime-debug-console-and-diagnostic-logger.md';
const RFC_0053_PATH = 'docs/rfc/RFC-0053-v2-20-remove-ext-and-seven-group-module-split.md';
// RFC-0053 已批 7 组拆迁目标单元（含当前 active profile 内允许携带 @ofsl.action move 的拆出单元）。
const RFC_0053_SPLIT_MOVE_UNITS = new Set([
  'crypto_primitives',
  'crypto_symmetric',
  'crypto_asymmetric',
  'crypto_stream',
  'filesystem_io',
  'filesystem_meta',
  'filesystem_watch',
  'filesystem_lock',
  'memory_buffer',
  'text_codec',
]);
// RFC-0053 显式核销的 158 条 36 单元历史行（collections 26 + crypto 69 + execution 7 + filesystem 23 + memory 33）。
const RFC_0053_RETIRED_HISTORICAL_ROW_IDS = new Set([
  'collections:method:Collections.listAppend', 'collections:method:Collections.listClear',
  'collections:method:Collections.listCreate', 'collections:method:Collections.listDestroy',
  'collections:method:Collections.listGet', 'collections:method:Collections.listGetSize',
  'collections:method:Collections.listInsert', 'collections:method:Collections.listRemove',
  'collections:method:Collections.listSet', 'collections:method:Collections.mapClear',
  'collections:method:Collections.mapCreate', 'collections:method:Collections.mapDestroy',
  'collections:method:Collections.mapGet', 'collections:method:Collections.mapGetSize',
  'collections:method:Collections.mapPut', 'collections:method:Collections.mapRemove',
  'collections:method:Collections.setAdd', 'collections:method:Collections.setClear',
  'collections:method:Collections.setContains', 'collections:method:Collections.setCreate',
  'collections:method:Collections.setDestroy', 'collections:method:Collections.setGetSize',
  'collections:method:Collections.setRemove', 'collections:method:Collections.valueDestroy',
  'collections:type:Map', 'collections:type:Set',
  'crypto:container:Crypto',
  'crypto:method:Crypto.aes128CbcDecrypt', 'crypto:method:Crypto.aes128CbcEncrypt',
  'crypto:method:Crypto.aes128CcmDecrypt', 'crypto:method:Crypto.aes128CcmEncrypt',
  'crypto:method:Crypto.aes128CtrCrypt', 'crypto:method:Crypto.aes128GcmDecrypt',
  'crypto:method:Crypto.aes128GcmEncrypt', 'crypto:method:Crypto.aes192CbcDecrypt',
  'crypto:method:Crypto.aes192CbcEncrypt', 'crypto:method:Crypto.aes192GcmDecrypt',
  'crypto:method:Crypto.aes192GcmEncrypt', 'crypto:method:Crypto.aes256CbcDecrypt',
  'crypto:method:Crypto.aes256CbcEncrypt', 'crypto:method:Crypto.aes256CcmDecrypt',
  'crypto:method:Crypto.aes256CcmEncrypt', 'crypto:method:Crypto.aes256CtrCrypt',
  'crypto:method:Crypto.aes256GcmDecrypt', 'crypto:method:Crypto.aes256GcmEncrypt',
  'crypto:method:Crypto.argon2idDerive', 'crypto:method:Crypto.chacha20Crypt',
  'crypto:method:Crypto.chacha20Poly1305Decrypt', 'crypto:method:Crypto.chacha20Poly1305Encrypt',
  'crypto:method:Crypto.cmacAes128', 'crypto:method:Crypto.cmacAes256',
  'crypto:method:Crypto.constantTimeEqual', 'crypto:method:Crypto.decrypt',
  'crypto:method:Crypto.ecGenerateKeyPair', 'crypto:method:Crypto.ecdhDeriveSharedSecret',
  'crypto:method:Crypto.ecdsaSign', 'crypto:method:Crypto.ecdsaVerify',
  'crypto:method:Crypto.eciesDecrypt', 'crypto:method:Crypto.eciesEncrypt',
  'crypto:method:Crypto.ed25519GenerateKeyPair', 'crypto:method:Crypto.ed25519PublicFromPrivate',
  'crypto:method:Crypto.ed25519Sign', 'crypto:method:Crypto.ed25519Verify',
  'crypto:method:Crypto.encrypt', 'crypto:method:Crypto.fipsSha3224',
  'crypto:method:Crypto.fipsSha3256', 'crypto:method:Crypto.fipsSha3384',
  'crypto:method:Crypto.fipsSha3512', 'crypto:method:Crypto.hkdfSha256',
  'crypto:method:Crypto.hkdfSha512', 'crypto:method:Crypto.hmacSha256',
  'crypto:method:Crypto.hmacSha512', 'crypto:method:Crypto.keccak256',
  'crypto:method:Crypto.md5Legacy', 'crypto:method:Crypto.pbkdf2Sha256',
  'crypto:method:Crypto.pbkdf2Sha512', 'crypto:method:Crypto.poly1305Mac',
  'crypto:method:Crypto.randomBytes', 'crypto:method:Crypto.ripemd160Legacy',
  'crypto:method:Crypto.rsaGenerateKeyPair', 'crypto:method:Crypto.rsaOaepDecrypt',
  'crypto:method:Crypto.rsaOaepEncrypt', 'crypto:method:Crypto.rsaPkcs1v15Decrypt',
  'crypto:method:Crypto.rsaPkcs1v15Encrypt', 'crypto:method:Crypto.rsaPkcs1v15Sign',
  'crypto:method:Crypto.rsaPkcs1v15Verify', 'crypto:method:Crypto.rsaPssSign',
  'crypto:method:Crypto.rsaPssVerify', 'crypto:method:Crypto.sha1Legacy',
  'crypto:method:Crypto.sha224', 'crypto:method:Crypto.sha256',
  'crypto:method:Crypto.sha384', 'crypto:method:Crypto.sha512',
  'crypto:method:Crypto.x25519DeriveSharedSecret', 'crypto:method:Crypto.x25519GenerateKeyPair',
  'execution:method:Execution.channelClose', 'execution:method:Execution.channelCreate',
  'execution:method:Execution.channelDestroy', 'execution:method:Execution.channelPut',
  'execution:method:Execution.channelTake', 'execution:type:Channel',
  'execution:type:ChannelTakeResult',
  'filesystem:container:Filesystem',
  'filesystem:method:Filesystem.close', 'filesystem:method:Filesystem.copy',
  'filesystem:method:Filesystem.exists', 'filesystem:method:Filesystem.listDirectory',
  'filesystem:method:Filesystem.move', 'filesystem:method:Filesystem.open',
  'filesystem:method:Filesystem.read', 'filesystem:method:Filesystem.readFile',
  'filesystem:method:Filesystem.remove', 'filesystem:method:Filesystem.stat',
  'filesystem:method:Filesystem.writeFile',
  'filesystem:type:CopyRequest', 'filesystem:type:DirectoryEntry',
  'filesystem:type:FileHandleRef', 'filesystem:type:FileStat',
  'filesystem:type:MoveOptions', 'filesystem:type:MoveRequest',
  'filesystem:type:OpenFileRequest', 'filesystem:type:PathRequest',
  'filesystem:type:ReadFileOptions', 'filesystem:type:ReadFileRequest',
  'filesystem:type:WriteFileRequest',
  'memory:container:Memory',
  'memory:method:Memory.bufferAppend', 'memory:method:Memory.bufferAssign',
  'memory:method:Memory.bufferClear', 'memory:method:Memory.bufferCreate',
  'memory:method:Memory.bufferCreateCopy', 'memory:method:Memory.bufferDestroy',
  'memory:method:Memory.bufferErase', 'memory:method:Memory.bufferGetCapacity',
  'memory:method:Memory.bufferGetMaxSize', 'memory:method:Memory.bufferGetSize',
  'memory:method:Memory.bufferInsert', 'memory:method:Memory.bufferRead',
  'memory:method:Memory.bufferReserve', 'memory:method:Memory.bufferResize',
  'memory:method:Memory.bytesCompare', 'memory:method:Memory.bytesCopy',
  'memory:method:Memory.bytesEqual', 'memory:method:Memory.bytesFill',
  'memory:method:Memory.bytesFind', 'memory:method:Memory.bytesMove',
  'memory:method:Memory.bytesSecureZero', 'memory:method:Memory.encodingDecode',
  'memory:method:Memory.encodingEncode', 'memory:method:Memory.utf8Compare',
  'memory:method:Memory.utf8DecodeNext', 'memory:method:Memory.utf8EncodeCodePoint',
  'memory:method:Memory.utf8GetCodePointCount', 'memory:method:Memory.utf8IsAscii',
  'memory:method:Memory.utf8Validate',
  'memory:type:Buffer', 'memory:type:Encoding', 'memory:type:Utf8',
]);

export function sourceApprovalDigestOfRows(rows) {
  const keys = new Set(['rowId', 'sourceSignatureDigest', ...TARGET_READBACK_DECISION_KEYS, ...TARGET_READBACK_TYPE_KEYS, ...TARGET_READBACK_RESOURCE_KEYS, ...TARGET_PROJECTION_KEYS]);
  return sha256OfCanonicalJson([...rows].sort((a, b) => compareCodeUnits(a.rowId, b.rowId))
    .map((row) => Object.fromEntries([...keys].map((key) => [key, row[key]]))));
}

function projectSourceExpectationRows(sourceRoot) {
  const current = extractCurrentInventory({ root: sourceRoot });
  const sourceProjectionRows = projectCurrentSource(current.rows);
  const historicalRows = readCanonicalHistoricalRows(sourceRoot);
  const { activeHistoricalRows, retiredHistoricalRows } = selectActiveHistoricalRows({
    sourceRoot,
    historicalRows,
    currentRows: current.rows,
    sourceProjectionRows,
  });
  // 历史 adapter 只核原迁移闭包，新增源码仍须通过完整 current-source-approval。
  const historicalCurrentRows = activeHistoricalRows.map((row) => resolveTargetSourceRow(row, current.rows));
  assert.ok(historicalCurrentRows.every(Boolean), 'Source expected 历史身份没有唯一 live source');
  const historicalCoverage = rebindTargetSourceCoordinates(activeHistoricalRows, historicalCurrentRows);
  validateTargetCoverage(historicalCoverage.rows, historicalCurrentRows);
  const projectedById = new Map(sourceProjectionRows.map((row) => [row.sourceRowId, row]));
  const historicalById = new Map(activeHistoricalRows.map((row) => [row.rowId, row]));
  const matchedCurrentIds = new Set();
  const rowIds = [...historicalById.keys()].sort(compareCodeUnits);

  const historicalExpectedRows = rowIds.map((rowId) => {
    const historicalRow = historicalById.get(rowId);
    const currentRow = resolveTargetSourceRow(historicalRow, current.rows);
    assert.ok(currentRow, `Source expected 历史身份没有唯一 live source：${rowId}`);
    assert.equal(matchedCurrentIds.has(currentRow.rowId), false, `Source expected live source 重复映射：${currentRow.rowId}`);
    matchedCurrentIds.add(currentRow.rowId);
    const { reviewer, reviewedAt, status, authorityBasis, generationRunId, ...historicalFacts } = historicalRow;
    return projectExpectationRow(historicalFacts, currentRow, projectedById, {
      isHistorical: true,
      status, reviewer, reviewedAt, authorityBasis, generationRunId,
    });
  });
  // 追加 ordinal 继续位于完整冻结历史的尾部；退休行的历史 ordinal 不复用。
  const maxHistoricalOrdinal = Math.max(...historicalRows.map((row) => row.ordinal));
  const addedRows = current.rows.filter((row) => !matchedCurrentIds.has(row.rowId))
    .sort((left, right) => compareCodeUnits(left.rowId, right.rowId))
    .map((currentRow, index) => {
      if (currentRow.kind === 'container') {
        assert.equal(currentRow.action, 'retain', `Source expected container 行必须保持结构性 retain：${currentRow.rowId}`);
      } else {
        assert.equal(currentRow.v2MetadataPresent, true, `Source expected 新增行必须显式声明公开元数据：${currentRow.rowId}`);
        const allowedActions = RFC_0053_SPLIT_MOVE_UNITS.has(currentRow.contractUnit)
          ? new Set(['add', 'move'])
          : new Set(['add']);
        assert.ok(allowedActions.has(currentRow.action),
          `Source expected 非历史行必须显式 action=${[...allowedActions].join('/')}：${currentRow.rowId}`);
      }
      matchedCurrentIds.add(currentRow.rowId);
      return projectExpectationRow({
        ...toSpecRow(currentRow),
        ordinal: maxHistoricalOrdinal + index + 1,
        caseIds: [...new Set([...currentRow.caseIds, ...caseIdsForDevelopmentStage(currentRow.developmentOwnerStage)])].sort(compareCodeUnits),
        relatedRowIds: [],
        authorityBasis: null,
      }, currentRow, projectedById, { isHistorical: false });
    });
  assert.equal(matchedCurrentIds.size, current.rows.length, 'Source expected current inventory coverage 漂移');
  const rows = [...historicalExpectedRows, ...addedRows].sort((left, right) => compareCodeUnits(left.rowId, right.rowId));
  return { current, rows, historicalById, historicalExpectedRows, addedRows, historicalRows, retiredHistoricalRows };
}

function validateRfc0053SplitAuthority(sourceRoot) {
  const rfc0053Text = readFileSync(resolve(sourceRoot, RFC_0053_PATH), 'utf8');
  assert.match(rfc0053Text, /^status:\s*["']?accepted["']?\s*$/mu, 'RFC-0053 必须仍为 accepted 才能承认 36→53 拆分迁移');
  assert.match(rfc0053Text, /^- policy\/rfc0053-zero-ext-no-shim:/mu, 'RFC-0053 缺少去 _ext 约束规则');
  assert.match(rfc0053Text, /^- policy\/rfc0053-split-36-to-53-parity:/mu, 'RFC-0053 缺少 36→53 拆分映射约束规则');
  for (const unit of RFC_0053_SPLIT_MOVE_UNITS) {
    assert.ok(rfc0053Text.includes(`| \`${unit}\` |`), `RFC-0053 拆分映射表缺少目标单元：${unit}`);
  }
}

function selectActiveHistoricalRows({ sourceRoot, historicalRows, currentRows, sourceProjectionRows }) {
  const rfcPath = resolve(sourceRoot, RFC_0046_PATH);
  const rfcText = readFileSync(rfcPath, 'utf8');
  assert.match(rfcText, /^status:\s*["']?accepted["']?\s*$/mu, 'RFC-0046 必须仍为 accepted 才能重选 logger 当前面');
  assert.match(rfcText, /零兼容以 `LoggerSession` 换 `ofsn_log_write`/u,
    'RFC-0046 必须明确批准零兼容替换旧 logger stub');
  validateRfc0053SplitAuthority(sourceRoot);

  const loggerContractRows = rfcText.split(/\r?\n/u).filter((line) => line.startsWith('| L2 `ofsl.logger`'));
  assert.equal(loggerContractRows.length, 1, 'RFC-0046 当前 logger 表必须唯一');
  const loggerContract = /`LoggerSession\.\{([^}]+)\}`/u.exec(loggerContractRows[0]);
  assert.ok(loggerContract, 'RFC-0046 当前 logger 表缺少 LoggerSession 精确方法集合');
  const approvedLoggerTargets = new Set(loggerContract[1].split(',').map((method) => `logger.LoggerSession.${method.trim()}`));
  assert.equal(approvedLoggerTargets.size, loggerContract[1].split(',').length, 'RFC-0046 logger 方法重复');

  const liveLoggerTargets = sourceProjectionRows
    .filter((row) => row.sourceRowId.startsWith('logger:method:')
      && row.publicOwner === 'logger.LoggerSession' && row.exposure === 'portable_api')
    .map((row) => row.targetDeclarationId)
    .sort(compareCodeUnits);
  assert.deepEqual(liveLoggerTargets, [...approvedLoggerTargets].sort(compareCodeUnits),
    'RFC-0046 当前 logger 表与 live Source projection 必须 exact-set 一致');

  const activeHistoricalRows = [];
  const retiredHistoricalRows = [];
  const retiredRfc0046Rows = [];
  const retiredRfc0053Ids = new Set();
  for (const row of historicalRows) {
    if (RFC_0053_RETIRED_HISTORICAL_ROW_IDS.has(row.rowId)) {
      assert.equal(resolveTargetSourceRow(row, currentRows), null,
        `RFC-0053 已拆迁/退役历史行仍映射到 live source：${row.rowId}`);
      retiredHistoricalRows.push(row);
      retiredRfc0053Ids.add(row.rowId);
      continue;
    }
    if (row.profile !== 'logger' || row.kind !== 'method' || approvedLoggerTargets.has(row.targetDeclarationId)) {
      activeHistoricalRows.push(row);
      continue;
    }
    assert.equal(resolveTargetSourceRow(row, currentRows), null,
      `RFC-0046 已退休 logger 目标仍映射到 live source：${row.rowId}`);
    retiredHistoricalRows.push(row);
    retiredRfc0046Rows.push(row);
  }

  assert.equal(retiredRfc0046Rows.length, 1, 'RFC-0046 本轮仅应退休旧 logger stub target');
  assert.equal(retiredRfc0046Rows[0].rowId, 'logger:method:Logger.logWrite');
  assert.equal(retiredRfc0046Rows[0].targetDeclarationId, 'logger.Logger.write');
  assert.equal(retiredRfc0046Rows[0].cSymbol, 'ofsn_log_write');
  assert.equal(retiredRfc0053Ids.size, RFC_0053_RETIRED_HISTORICAL_ROW_IDS.size,
    'RFC-0053 退役/拆迁历史行集合必须 exact-set 一致');
  return { activeHistoricalRows, retiredHistoricalRows };
}

function projectExpectationRow(facts, currentRow, projectedById, reviewProvenance) {
  const projection = projectedById.get(currentRow.rowId);
  assert.ok(projection, `Source expected 缺少内存 projection：${currentRow.rowId}`);
  const row = {
    ...facts,
    sourcePath: currentRow.sourcePath,
    sourceSignature: currentRow.sourceSignature,
    sourceSignatureDigest: currentRow.sourceSignatureDigest,
    sourceDeclarationDigest: currentRow.sourceDeclarationDigest,
    sourceLine: currentRow.sourceLine,
    action: projection.action,
    targetDeclarationId: projection.action === 'delete'
      ? null
      : projection.targetDeclarationId ?? currentRow.declarationId,
    exposure: projection.exposure,
    publicOwner: projection.publicOwner,
    publicSubject: projection.publicSubject,
    publicVerb: normalizePublicVerb(projection.publicVerb),
    threadSafe: projection.threadSafe,
    requires: projection.requires,
    resourceCapability: projection.resourceCapability ?? currentRow.resourceCapability ?? null,
    inputs: projection.inputs,
    output: projection.output,
    error: currentRow.error,
    resourceResult: projection.resourceResult,
    cSymbol: projection.cSymbol,
    generatedCoreAnchor: projection.generatedCoreAnchor,
    reviewProvenance,
    readbackDigest: null,
    semanticCoreEvidence: null,
  };
  for (const key of TARGET_PROJECTION_KEYS) row[key] = projection[key] ?? null;
  return row;
}

export function readCurrentSourceApprovalDigest() {
  const { rows, historicalExpectedRows, addedRows, historicalRows, retiredHistoricalRows } = projectSourceExpectationRows(repoRoot);
  return {
    rowCount: rows.length,
    sourceApprovalDigest: sourceApprovalDigestOfRows(rows),
    historicalRowCount: historicalExpectedRows.length,
    archivedHistoricalRowCount: historicalRows.length,
    retiredHistoricalRowIds: retiredHistoricalRows.map((row) => row.rowId),
    historicalSourceApprovalDigest: sourceApprovalDigestOfRows(historicalExpectedRows),
    addedRows,
  };
}

export function buildSourceTargetExpectation(options = {}) {
  assert.ok(Object.keys(options).every((key) => key === 'sourceRoot'), 'Source expected 禁止接收 candidate 或 Generator actual 输入');
  const sourceRoot = resolve(options.sourceRoot ?? repoRoot);
  assert.equal(relative(repoRoot, sourceRoot), '', 'Source expected 必须绑定唯一 SourceRoot');
  const { current, rows, historicalById } = projectSourceExpectationRows(sourceRoot);
  const currentAuthority = validateCurrentSourceApproval(rows);
  const decisionFields = [...new Set([...TARGET_READBACK_DECISION_KEYS, ...TARGET_READBACK_TYPE_KEYS, ...TARGET_READBACK_RESOURCE_KEYS, ...TARGET_PROJECTION_KEYS, 'lifecycle'])];
  const mechanicalFields = new Set(['threadSafe', 'resourceCapability', 'inputs', 'output', 'error', 'resourceResult', ...TARGET_PROJECTION_KEYS.filter((key) => key !== 'cSymbol')]);
  for (const row of rows) {
    const historical = historicalById.get(row.rowId);
    const reusedFields = historical ? decisionFields.filter((key) => isDeepStrictEqual(row[key], historical[key])) : [];
    const changedFields = decisionFields.filter((key) => !reusedFields.includes(key));
    row.reviewProvenance.fieldApproval = {
      historicalReusedFields: reusedFields,
      currentRuleFields: changedFields.filter((key) => !mechanicalFields.has(key)),
      mechanicalFields: changedFields.filter((key) => mechanicalFields.has(key)),
    };
    row.reviewProvenance.currentAuthority = currentAuthority;
    Object.assign(row, {
      status: 'decision-reviewed', reviewer: currentAuthority.reviewer, reviewedAt: currentAuthority.reviewedAt,
      authorityBasis: currentAuthority.authorityBasis, generationRunId: null,
    });
    validateTargetDecisionRow(row);
  }
  validateSourceTargetResourceRelations(rows);
  const expectation = {
    schemaVersion: SOURCE_TARGET_EXPECTATION_SCHEMA,
    sourceRoot,
    sourceCommit: current.source.sourceCommit,
    currentInventoryDigest: current.inventoryDigest,
    materializedCurrentRowsDigest: sha256OfCanonicalJson(current.rows.map(toSpecRow)),
    rowCount: rows.length,
    rows,
  };
  return { ...expectation, expectationDigest: sha256OfCanonicalJson(expectation) };
}

export function validateCurrentSourceApproval(rows) {
  const path = SOURCE_APPROVAL_AUTHORITY.split('#')[0];
  const lines = readFileSync(resolve(repoRoot, path), 'utf8').split(/\r?\n/)
    .filter((line) => line.startsWith('- policy/current-source-approval:'));
  assert.equal(lines.length, 1, 'G0 current-source-approval authority 必须唯一');
  const digest = /(?:^|[ ;])sourceApprovalDigest=([0-9a-f]{64})(?:[ ;]|$)/.exec(lines[0])?.[1];
  const reviewer = /(?:^|[ ;])reviewer=([^;]+);/.exec(lines[0])?.[1]?.trim();
  const reviewedAt = /(?:^|[ ;])reviewedAt=([^;]+);/.exec(lines[0])?.[1]?.trim();
  assert.match(digest ?? '', /^[0-9a-f]{64}$/, 'G0 current-source-approval digest 缺失');
  assert.ok(reviewer && reviewedAt && !Number.isNaN(Date.parse(reviewedAt)), 'G0 current-source-approval 签审信息缺失');
  assert.equal(sourceApprovalDigestOfRows(rows), digest, 'G0 current-source-approval：未审源码变化不得继承历史批准');
  return { authorityBasis: SOURCE_APPROVAL_AUTHORITY, sourceApprovalDigest: digest, reviewer, reviewedAt };
}

function normalizePublicVerb(value) {
  return isSubjectOnlyPublicVerb(value) ? [] : value;
}

export function validateSourceTargetIndex(target, expectation) {
  const metadata = {
    schemaVersion: SOURCE_TARGET_EXPECTATION_SCHEMA,
    sourceCommit: expectation.sourceCommit,
    currentInventoryDigest: expectation.currentInventoryDigest,
    expectationDigest: expectation.expectationDigest,
  };
  assert.deepEqual(target?.index?.sourceExpectation, metadata,
    'V2_SOURCE_TARGET_INDEX_MISMATCH：target index 与当前 Source 预期不一致（metadata）');
  assert.deepEqual(target.rows, expectation.rows,
    'V2_SOURCE_TARGET_INDEX_MISMATCH：target index 与当前 Source 预期不一致（rows）');
  return { rowCount: expectation.rowCount, indexDigest: target.index.indexDigest };
}

export function validateSourceCurrentInventoryIndex(index, expectation, rows) {
  assert.equal(index?.sourceInventoryDigest, expectation.currentInventoryDigest,
    'V2_SOURCE_CURRENT_INVENTORY_MISMATCH：当前 inventory 与 Source 预期不一致（sourceInventoryDigest）');
  assert.equal(index?.aggregate?.rowCount, expectation.rowCount,
    'V2_SOURCE_CURRENT_INVENTORY_MISMATCH：当前 inventory 与 Source 预期不一致（rowCount）');
  assert.equal(index?.aggregate?.rowsDigest, expectation.materializedCurrentRowsDigest,
    'V2_SOURCE_CURRENT_INVENTORY_MISMATCH：当前 inventory 与 Source 预期不一致（rowsDigest）');
  assert.equal(sha256OfCanonicalJson(rows), expectation.materializedCurrentRowsDigest,
    'V2_SOURCE_CURRENT_INVENTORY_MISMATCH：当前 inventory 与 Source 预期不一致（分片行字节）');
  const { indexDigest, ...withoutDigest } = index;
  assert.equal(indexDigest, sha256OfCanonicalJson(withoutDigest),
    'V2_SOURCE_CURRENT_INVENTORY_MISMATCH：当前 inventory indexDigest 漂移');
  return { rowCount: expectation.rowCount, indexDigest };
}

export function validateSourceTargetRows(actualRows, expectation) {
  assert.equal(expectation?.schemaVersion, SOURCE_TARGET_EXPECTATION_SCHEMA, 'Source expected schemaVersion 无效');
  assert.equal(relative(repoRoot, resolve(expectation.sourceRoot)), '', 'Source expected 必须绑定唯一 SourceRoot');
  assert.equal(extractCurrentInventory({ root: repoRoot }).inventoryDigest, expectation.currentInventoryDigest,
    'Source expected current inventory binding 漂移');
  assert.equal(expectation.rowCount, expectation.rows.length, 'Source expected rowCount 漂移');
  const { expectationDigest, ...digestInput } = expectation;
  assert.equal(expectationDigest, sha256OfCanonicalJson(digestInput), 'Source expected digest 漂移');
  assert.deepEqual(expectation, buildSourceTargetExpectation({ sourceRoot: expectation.sourceRoot }),
    'Source expected 必须来自独立内存 projection，禁止 actual/expected 一起自产');
  assert.equal(actualRows.length, expectation.rows.length, 'Source expected coverage rowCount 漂移');
  const actualById = new Map(actualRows.map((row) => [row.rowId, row]));
  for (const expected of expectation.rows) {
    const actual = actualById.get(expected.rowId);
    assert.ok(actual, `Source expected 缺少 actual row：${expected.rowId}`);
    for (const key of new Set([...TARGET_READBACK_DECISION_KEYS, ...TARGET_READBACK_TYPE_KEYS, ...TARGET_READBACK_RESOURCE_KEYS, 'generatedCoreAnchor', ...TARGET_PROJECTION_KEYS])) {
      assert.equal(Object.hasOwn(actual, key), true, `Source expected required 字段缺失：${expected.rowId}.${key}`);
      assert.deepEqual(actual[key], expected[key], `Source expected ${key} 漂移：${expected.rowId}`);
    }
  }
  assert.equal(actualById.size, expectation.rows.length, 'Source expected rowId 重复或额外');
  return { rowCount: expectation.rows.length, digest: expectation.expectationDigest };
}

export function validateSourceTargetResourceRelations(rows) {
  const resourceTypes = new Map(rows.filter((row) => row.kind === 'type' && row.sourceSignature?.k === 'resource')
    .map((row) => [`${row.contractUnit}:${row.declarationId}`, row]));
  const creators = new Map(rows.filter((row) => row.kind === 'method' && row.targetDeclarationId !== null)
    .map((row) => [row.targetDeclarationId, row]));
  const dependenciesByCreator = new Map();
  for (const row of rows.filter((entry) => entry.kind === 'method' && entry.status !== 'blocked' && entry.action !== 'delete')) {
    validateTargetDecisionRow(row);
    const resource = resourceTypes.get(`${row.contractUnit}:${row.output?.type}`);
    if (!resource) {
      assert.equal(row.resourceResult, null, `非资源返回 resourceResult 必须 null：${row.rowId}`);
      continue;
    }
    assert.ok(row.resourceResult && ['independent', 'dependent'].includes(row.resourceResult.relation), `资源返回 resourceResult 缺失：${row.rowId}`);
    assert.equal(row.ownerUnit, row.contractUnit, `resourceResult ownerUnit 漂移：${row.rowId}`);
    for (const owner of [row.lifecycle, resource.lifecycle, resource]) {
      if (owner?.ownerInstance != null) assert.equal(row.ownerInstance, owner.ownerInstance, `resourceResult ownerInstance 漂移：${row.rowId}`);
    }
    dependenciesByCreator.set(row.targetDeclarationId, row.resourceResult.dependencies);
    for (const dependency of row.resourceResult.dependencies) {
      assert.notEqual(dependency, row.targetDeclarationId, `resourceResult 自依赖：${row.rowId}`);
      const creator = creators.get(dependency);
      assert.ok(creator?.resourceResult, `resourceResult dependency creator 未闭合：${row.rowId}.${dependency}`);
      assert.equal(creator.contractUnit, row.contractUnit, `resourceResult dependency unit 不一致：${row.rowId}.${dependency}`);
      const input = (row.inputs ?? []).find((param) => param.type?.type === creator.output?.type && !Object.hasOwn(param, 'direction'));
      const inputResource = resourceTypes.get(`${row.contractUnit}:${creator.output?.type}`);
      assert.ok(input && inputResource, `resourceResult dependency 不是直接输入资源：${row.rowId}.${dependency}`);
      for (const owner of [creator, inputResource, inputResource.lifecycle]) {
        if (owner?.ownerUnit != null) assert.equal(owner.ownerUnit, row.ownerUnit, `resourceResult dependency ownerUnit 不一致：${row.rowId}.${dependency}`);
      }
      for (const owner of [creator.lifecycle, inputResource.lifecycle, inputResource]) {
        if (owner?.ownerInstance != null) assert.equal(creator.ownerInstance, owner.ownerInstance, `resourceResult dependency ownerInstance 不一致：${row.rowId}.${dependency}`);
      }
    }
  }
  const visited = new Set();
  const active = new Set();
  const visit = (creator) => {
    assert.equal(active.has(creator), false, `resourceResult 依赖环：${creator}`);
    if (visited.has(creator)) return;
    active.add(creator);
    for (const dependency of dependenciesByCreator.get(creator) ?? []) visit(dependency);
    active.delete(creator);
    visited.add(creator);
  };
  for (const creator of dependenciesByCreator.keys()) visit(creator);
  return true;
}

function readCanonicalHistoricalRows(sourceRoot) {
  const index = JSON.parse(readFileSync(resolve(sourceRoot, TARGET_DECISIONS_PATH), 'utf8'));
  const records = index.parts.map((part) => ({
    path: part.path,
    text: readFileSync(resolve(sourceRoot, 'tests/migration/v2', part.path), 'utf8'),
  }));
  return validateTargetIndexDocument(index, records);
}

function projectCurrentSource(currentRows) {
  const units = [...new Set(currentRows.map((row) => row.contractUnit))].sort(compareCodeUnits);
  const compiled = compileSourceUnitsInMemory(units.map((unit) => `ofsl/dsl/modules/${unit}/${unit}.ofsl.ts`));
  const generatedCSymbols = createGeneratedCSymbolRegistry();
  const rows = [];
  let packagePlan = null;
  for (const { module, idl } of compiled) {
    const failures = [];
    const sdkTargetIds = resolveModuleSdkTargetIds(module, failures);
    if (sdkTargetIds.length > 0) packagePlan ??= loadOfslPackagePlan();
    const context = buildEmitContext({
      idl,
      requestedModuleName: module,
      sdkSurface: resolveModuleSdkSurface(module, failures),
      sdkTargetIds,
      coreBinding: resolveModuleCoreBinding(module, failures),
      generatedCSymbols,
      packagePlan,
    }, failures);
    assert.deepEqual(failures, [], `Source expected 原 Generator projection 失败：${module}: ${failures.join('; ')}`);
    assert.ok(context, `Source expected 原 Generator projection 缺少 context：${module}`);
    // artifactPlans 为空，只调用原 context→row 投影；不读取或复制实际 Generator observations。
    rows.push(...buildGenerationObservation({ context, artifactPlans: [] }).rows);
  }
  return rows.sort((left, right) => compareCodeUnits(left.sourceRowId, right.sourceRowId));
}
