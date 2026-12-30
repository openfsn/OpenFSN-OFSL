import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { isAbsolute, relative, resolve, sep } from 'node:path';

import {
  CURRENT_INVENTORY_SCHEMA,
  compareCodeUnits,
  TARGET_DECISIONS_PATH,
  TARGET_READBACK_PATH,
  V2_SCHEMA_PATHS,
  extractCurrentInventory,
  pathExists,
  repoRoot,
  toSpecRow,
  validateSpecRow,
  validateReviewedProjectionUniqueness,
  validateTargetIndexDocument,
  validateTargetCoverage,
  validateTargetDecisionRow,
  validateCurrentInventory,
} from './inventoryModel.mjs';
import {
  OLD_SURFACE_EXPECTED,
  summarizeOldSurfaceEvidence,
  validateGeneratedOldSurfaceNegative,
  validateReportedOldSurfaceNegative,
} from './oldSurfaceNegativeModel.mjs';
import { validateTargetReadback } from './targetReadbackModel.mjs';
import { materializeMigrationCandidate } from './candidateMaterializer.mjs';
import { buildSourceTargetExpectation, validateSourceTargetIndex } from './sourceTargetExpectation.mjs';
import { sha256OfCanonicalJson, sortKeysDeep } from '../../../scripts/release/lib/release-utils.mjs';

const INVENTORY_INDEX_PATH = 'tests/migration/v2/current-inventory.json';
const INVENTORY_SHARD_DIR = 'tests/migration/v2/current-inventory';
const TARGET_DECISION_SHARD_ROOT = 'tests/migration/v2/target-decisions';
const MAX_SHARD_BYTES = 39_000;
const failures = [];
let cli;
let inventory;
let index;

try {
  cli = parseCli(process.argv.slice(2));
  const outputRoot = resolveOutputRoot(cli.outputRoot);
  if (cli.materializeCandidate && !samePath(outputRoot, repoRoot)) {
    throw new Error('--materialize-candidate 仅允许仓库根输出');
  }
  inventory = extractCurrentInventory();
  validateCurrentInventory(inventory);
  if (cli.write) index = writeInventoryIndex(inventory, outputRoot);
  else if (existsSync(resolve(outputRoot, INVENTORY_INDEX_PATH))) index = readAndValidateInventoryIndex(inventory, outputRoot);
  else failures.push({ code: 'V2_INVENTORY_INDEX_MISSING', path: INVENTORY_INDEX_PATH, message: '缺少 current inventory canonical index' });
  if (cli.materializeCandidate) materializeMigrationCandidate({ restartReason: cli.restartProtectedInput ? 'protected-input-change' : null });
  inspectV2Gaps(inventory, failures, outputRoot);
} catch (error) {
  failures.push({
    code: error?.code === 'V2_SOURCE_CURRENT_INVENTORY_MISMATCH'
      ? error.code
      : 'V2_INVENTORY_MODEL_ERROR',
    message: error instanceof Error ? error.message : String(error),
  });
}

const result = {
  status: failures.length === 0 ? 'GREEN' : 'RED',
  schemaVersion: CURRENT_INVENTORY_SCHEMA,
  inventoryRows: inventory?.rows?.length ?? 0,
  shardCount: index?.parts?.length ?? 0,
  failures,
};
console.log(JSON.stringify(result, null, 2));
process.exitCode = failures.length === 0 ? 0 : 2;

function writeInventoryIndex(inventory, root = repoRoot) {
  const rows = inventory.rows.map(toSpecRow);
  validateSpecRows(rows);
  const shardRows = chunkRows(rows);
  const shardDir = resolve(root, INVENTORY_SHARD_DIR);
  const indexPath = resolve(root, INVENTORY_INDEX_PATH);
  assertNoSymlinkComponents(root, shardDir);
  assertNoSymlinkComponents(root, indexPath);
  mkdirSync(shardDir, { recursive: true });
  for (const entry of readdirSync(shardDir)) {
    if (/^part-\d{3}\.jsonl$/.test(entry)) {
      const shardPath = resolve(shardDir, entry);
      assertNoSymlinkComponents(root, shardPath);
      unlinkSync(shardPath);
    }
  }

  const parts = shardRows.map((part, index) => {
    const name = `part-${String(index + 1).padStart(3, '0')}.jsonl`;
    const text = `${part.map((row) => JSON.stringify(sortKeysDeep(row))).join('\n')}\n`;
    const bytes = Buffer.byteLength(text, 'utf8');
    if (bytes >= 40_000) throw new Error(`inventory shard 超过 40K：${name}=${bytes}`);
    const shardPath = resolve(shardDir, name);
    assertNoSymlinkComponents(root, shardPath);
    writeFileSync(shardPath, text, 'utf8');
    return { path: `${INVENTORY_SHARD_DIR}/${name}`, rowCount: part.length, sizeBytes: bytes, sha256: sha256Bytes(Buffer.from(text, 'utf8')) };
  });

  const index = {
    schemaVersion: CURRENT_INVENTORY_SCHEMA,
    rowSchema: 'spec0002.current-inventory.row.v1',
    source: inventory.source,
    ...(samePath(root, repoRoot) ? {} : { sourceInventoryDigest: inventory.inventoryDigest }),
    format: { encoding: 'utf8-jsonl', oneObjectPerLine: true, maxShardBytes: 39_000 },
    parts,
    aggregate: {
      rowCount: rows.length,
      rowIdDigest: sha256OfCanonicalJson(rows.map((row) => row.rowId).sort(compareCodeUnits)),
      rowsDigest: sha256OfCanonicalJson(rows),
    },
    summary: inventory.summary,
  };
  const withDigest = { ...index, indexDigest: sha256OfCanonicalJson(index) };
  const indexText = `${JSON.stringify(sortKeysDeep(withDigest), null, 2)}\n`;
  if (Buffer.byteLength(indexText, 'utf8') >= 40_000) throw new Error(`current inventory index 超过 40K：${Buffer.byteLength(indexText, 'utf8')}`);
  assertNoSymlinkComponents(root, indexPath);
  writeFileSync(indexPath, indexText, 'utf8');
  return withDigest;
}

function readAndValidateInventoryIndex(inventory, root = repoRoot) {
  const indexPath = resolve(root, INVENTORY_INDEX_PATH);
  assertNoSymlinkComponents(root, indexPath);
  const index = JSON.parse(readFileSync(indexPath, 'utf8'));
  if (readFileSync(indexPath).length >= 40_000) throw new Error('current inventory index 超过 40K');
  if (index.schemaVersion !== CURRENT_INVENTORY_SCHEMA) throw new Error('current inventory index schemaVersion 无效');
  if (!samePath(root, repoRoot) && index.sourceInventoryDigest !== inventory.inventoryDigest) {
    const error = new Error('V2_SOURCE_CURRENT_INVENTORY_MISMATCH：fresh current inventory 未绑定当前 Source');
    error.code = 'V2_SOURCE_CURRENT_INVENTORY_MISMATCH';
    throw error;
  }
  if (!Array.isArray(index.parts) || index.parts.length === 0) throw new Error('current inventory index 缺少 parts');
  const rows = [];
  for (const part of index.parts) {
    if (!/^tests\/migration\/v2\/current-inventory\/part-\d{3}\.jsonl$/.test(part.path)) throw new Error(`inventory shard path 非 canonical：${part.path}`);
    const absolute = resolve(root, part.path);
    assertNoSymlinkComponents(root, absolute);
    if (!existsSync(absolute)) throw new Error(`inventory shard 缺失：${part.path}`);
    const bytes = readFileSync(absolute);
    if (bytes.length >= 40_000) throw new Error(`inventory shard 超过 40K：${part.path}`);
    if (bytes.length !== part.sizeBytes) throw new Error(`inventory shard size 漂移：${part.path}`);
    if (sha256Bytes(bytes) !== part.sha256) throw new Error(`inventory shard digest 漂移：${part.path}`);
    const shardRows = bytes.toString('utf8').split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line));
    validateSpecRows(shardRows);
    if (shardRows.length !== part.rowCount) throw new Error(`inventory shard rowCount 漂移：${part.path}`);
    rows.push(...shardRows);
  }
  if (rows.length !== index.aggregate.rowCount || rows.length !== inventory.rows.length) throw new Error('inventory aggregate rowCount 漂移');
  if (sha256OfCanonicalJson(rows) !== index.aggregate.rowsDigest) throw new Error('inventory aggregate rowsDigest 漂移');
  if (sha256OfCanonicalJson(rows.map((row) => row.rowId).sort(compareCodeUnits)) !== index.aggregate.rowIdDigest) throw new Error('inventory rowIdDigest 漂移');
  const { indexDigest, ...withoutDigest } = index;
  if (indexDigest !== sha256OfCanonicalJson(withoutDigest)) throw new Error('inventory indexDigest 漂移');
  return index;
}

function validateSpecRows(rows) {
  for (const row of rows) validateSpecRow(row, { materialized: true });
}

function chunkRows(rows) {
  const parts = [];
  let current = [];
  let bytes = 1;
  for (const row of rows) {
    const rowBytes = Buffer.byteLength(`${JSON.stringify(sortKeysDeep(row))}\n`, 'utf8');
    if (current.length > 0 && bytes + rowBytes > MAX_SHARD_BYTES) {
      parts.push(current);
      current = [];
      bytes = 1;
    }
    current.push(row);
    bytes += rowBytes;
  }
  if (current.length > 0) parts.push(current);
  return parts;
}

function inspectV2Gaps(inventory, output, outputRoot) {
  for (const schemaPath of V2_SCHEMA_PATHS) {
    if (!pathExists(schemaPath)) output.push({ code: 'V2_SCHEMA_MISSING', path: schemaPath, message: `缺少 v2 Schema：${schemaPath}` });
  }
  const metadataMissing = inventory.rows.filter((row) => !['container', 'global'].includes(row.kind) && row.v2MetadataPresent !== true);
  if (metadataMissing.length > 0) output.push({ code: 'V2_DSL_METADATA_MISSING', count: metadataMissing.length, message: `live DSL 缺少 v2 exposure/owner/subject/verb metadata：${metadataMissing.length} rows`, rowIds: metadataMissing.slice(0, 12).map((row) => row.rowId) });

  const freshOutputRoot = !samePath(outputRoot, repoRoot);
  const decisionRoot = freshOutputRoot ? outputRoot : repoRoot;
  const sourceExpectation = freshOutputRoot ? buildSourceTargetExpectation({ sourceRoot: repoRoot }) : null;
  const decisions = readOptionalJson(TARGET_DECISIONS_PATH, decisionRoot);
  let expectedRows = null;
  if (!decisions) output.push({ code: 'V2_TARGET_DECISIONS_MISSING', path: TARGET_DECISIONS_PATH, message: '缺少 target decisions 机器输入' });
  else expectedRows = inspectTargetDecisions(decisions, inventory, output, { root: decisionRoot, sourceExpectation });

  const readback = readOptionalJson(TARGET_READBACK_PATH, outputRoot);
  if (!readback) output.push({ code: 'V2_TARGET_READBACK_MISSING', path: TARGET_READBACK_PATH, message: '缺少 v2 DSL/IR/IDL/C ABI/SDK/WASM target readback' });
  else if (expectedRows) inspectReadback(readback, expectedRows, output, outputRoot, sourceExpectation);

  inspectOldSurfaceAbsence(inventory, output, outputRoot);
}

function inspectTargetDecisions(decisions, inventory, output, { root = repoRoot, sourceExpectation = null } = {}) {
  let targetIndex;
  try { targetIndex = readAndValidateTargetIndex(decisions, root); }
  catch (error) {
    output.push({ code: 'V2_TARGET_DECISION_SCHEMA_INVALID', message: error instanceof Error ? error.message : String(error) });
    return null;
  }
  if (sourceExpectation) {
    try { validateSourceTargetIndex({ index: decisions, rows: targetIndex.rows }, sourceExpectation); }
    catch (error) {
      output.push({
        code: 'V2_SOURCE_TARGET_INDEX_MISMATCH',
        message: error instanceof Error ? error.message : String(error),
      });
      return null;
    }
  }
  const rows = targetIndex.rows;
  if (targetIndex.orderingError) output.push({ code: 'V2_TARGET_DECISION_ORDERING_DRIFT', message: targetIndex.orderingError });
  const ids = new Set();
  for (const row of rows) {
    if (ids.has(row.rowId)) output.push({ code: 'V2_TARGET_DECISION_DUPLICATE', rowId: row.rowId, message: `target decision rowId 重复：${row.rowId}` });
    ids.add(row.rowId);
    try { validateTargetDecisionRow(row, { currentRow: inventory.rows.find((current) => current.rowId === row.rowId) ?? null }); }
    catch (error) { output.push({ code: 'V2_TARGET_DECISION_SCHEMA_INVALID', rowId: row.rowId, message: error instanceof Error ? error.message : String(error) }); }
  }
  // fresh target 已通过当前 Source 全量 exact-set；历史 adapter 只负责原351行批准闭包。
  if (!sourceExpectation) {
    try { validateTargetCoverage(rows, inventory.rows); }
    catch (error) { output.push({ code: 'V2_TARGET_DECISION_COVERAGE_DRIFT', message: error instanceof Error ? error.message : String(error) }); }
  }
  try { validateReviewedProjectionUniqueness(rows); }
  catch (error) { output.push({ code: 'V2_TARGET_DECISION_PROJECTION_COLLISION', message: error instanceof Error ? error.message : String(error) }); }
  const blocked = rows.filter((row) => row.status === 'blocked');
  if (blocked.length > 0) output.push({ code: 'V2_TARGET_DECISIONS_BLOCKED', count: blocked.length, rowIds: blocked.map((row) => row.rowId), message: `target decisions 存在 ${blocked.length} 个治理 blocked rows` });
  return rows;
}

function readAndValidateTargetIndex(index, root = repoRoot) {
  if (!index || typeof index !== 'object' || Array.isArray(index)) throw new Error('target decisions canonical index 必须是 object');
  const indexAbsolute = resolve(root, TARGET_DECISIONS_PATH);
  assertNoSymlinkComponents(root, indexAbsolute);
  if (readFileSync(indexAbsolute).length >= 40_000) throw new Error('target decisions index 超过 40K');
  const shardRoot = resolve(root, TARGET_DECISION_SHARD_ROOT);
  const shardRecords = [];
  for (let i = 0; i < (index.parts ?? []).length; i += 1) {
    const part = index.parts[i];
    if (!part || !/^target-decisions\/part-\d{3}\.jsonl$/.test(part.path)) throw new Error(`target decisions shard path 非 canonical：${part?.path ?? '<unknown>'}`);
    const absolute = resolve(root, 'tests/migration/v2', part.path);
    const relativeShard = relative(shardRoot, absolute);
    if (!relativeShard || relativeShard.startsWith('..') || isAbsolute(relativeShard)) throw new Error(`target decisions shard path 越界：${part.path}`);
    assertNoSymlinkComponents(root, absolute);
    if (!existsSync(absolute)) throw new Error(`target decisions shard 缺失：${part.path}`);
    const bytes = readFileSync(absolute);
    shardRecords.push({ path: part.path, text: bytes.toString('utf8') });
  }
  return { rows: validateTargetIndexDocument(index, shardRecords), orderingError: null };
}

function inspectReadback(readback, expectedRows, output, outputRoot, sourceExpectation = null) {
  try {
    validateTargetReadback(readback, expectedRows, { root: outputRoot, sourceExpectation });
  } catch (error) {
    output.push({ code: 'V2_TARGET_READBACK_SCHEMA_INVALID', message: error instanceof Error ? error.message : String(error) });
  }
}

function inspectOldSurfaceAbsence(_inventory, output, outputRoot) {
  const manifest = readOptionalJson('reports/migrations/v2/candidate-manifest.json', outputRoot);
  const receipt = readOptionalJson('reports/migrations/v2/contract-receipt.json', outputRoot);
  if (manifest?.status === 'contract-green' && receipt?.schemaVersion === 'ofsl-v2-contract-receipt-2') {
    try { validateReportedOldSurfaceNegative({ root: outputRoot }); }
    catch (error) {
      output.push({ code: 'V2_OLD_SURFACE_READBACK_MISSING', message: error instanceof Error ? error.message : String(error) });
    }
    return;
  }
  // WHY：初次 r1 候选仍需检查本地产物；已签 r2 仅复核已提交的 negative report，fresh checkout 不依赖 ignored dist/wasm。
  const evidence = summarizeOldSurfaceEvidence({ root: outputRoot });
  if (evidence.count > 0) output.push({
    code: 'V2_OLD_SURFACE_PRESENT',
    ...evidence,
    message: `旧 module-prefix C/WASM surface 尚未删除：${evidence.count}/${OLD_SURFACE_EXPECTED.length}，cutover negative 未闭合`,
  });
  else {
    try { validateGeneratedOldSurfaceNegative({ root: outputRoot, sourceRoot: repoRoot }); }
    catch (error) {
      output.push({ code: 'V2_OLD_SURFACE_READBACK_MISSING', message: error instanceof Error ? error.message : String(error) });
    }
  }
}

function readOptionalJson(relativePath, root = repoRoot) {
  const absolute = resolve(root, relativePath);
  if (!existsSync(absolute)) return null;
  try { return JSON.parse(readFileSync(absolute, 'utf8')); } catch (error) { return { __parseError: error instanceof Error ? error.message : String(error) }; }
}

function sha256Bytes(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function parseCli(argv) {
  const outputRootArguments = argv.filter((argument) => argument === '--output-root');
  if (outputRootArguments.length > 1 || argv.some((argument) => argument.startsWith('--output-root='))) {
    throw new Error('--output-root 必须只出现一次，并以独立参数提供路径');
  }
  const outputRootIndex = argv.indexOf('--output-root');
  const outputRoot = outputRootIndex < 0 ? null : argv[outputRootIndex + 1];
  if (outputRootIndex >= 0 && (!outputRoot || outputRoot.startsWith('--'))) {
    throw new Error('--output-root 缺少路径参数');
  }
  return {
    write: argv.includes('--write'),
    materializeCandidate: argv.includes('--materialize-candidate'),
    restartProtectedInput: argv.includes('--restart-protected-input'),
    outputRoot,
  };
}

function resolveOutputRoot(outputRoot) {
  const root = resolve(repoRoot, outputRoot ?? '.');
  const temporaryRoot = resolve(repoRoot, 'temp');
  if (!samePath(root, repoRoot) && !isWithin(temporaryRoot, root)) {
    throw new Error('--output-root 仅允许仓库根或仓库 temp/** 内的路径');
  }
  assertNoSymlinkComponents(repoRoot, root);
  return root;
}

function assertNoSymlinkComponents(root, target) {
  const absoluteRoot = resolve(root);
  const absoluteTarget = resolve(target);
  if (!isWithin(absoluteRoot, absoluteTarget)) throw new Error(`inventory 路径越出输出根：${absoluteTarget}`);
  let current = absoluteRoot;
  const segments = relative(absoluteRoot, absoluteTarget).split(sep).filter(Boolean);
  for (const segment of [null, ...segments]) {
    if (segment !== null) current = resolve(current, segment);
    let stats;
    try { stats = lstatSync(current); }
    catch (error) {
      if (error?.code === 'ENOENT') break;
      throw error;
    }
    if (stats.isSymbolicLink()) throw new Error(`inventory 路径不能穿过 Junction 或符号链接：${current}`);
  }
}

function isWithin(parent, target) {
  const relation = relative(resolve(parent), resolve(target));
  return relation === '' || (relation !== '..' && !relation.startsWith(`..${sep}`) && !isAbsolute(relation));
}

function samePath(left, right) {
  return relative(resolve(left), resolve(right)) === '';
}
