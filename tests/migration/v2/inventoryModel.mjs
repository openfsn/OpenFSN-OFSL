import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, existsSync, readdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

import { parseSource } from '../../../scripts/compiler/lib/parse-source.mjs';
import { buildSemanticModel } from '../../../scripts/compiler/lib/build-semantic-model.mjs';
import { resolveTypes } from '../../../scripts/compiler/lib/resolve-types.mjs';
import { parseTags } from '../../../scripts/compiler/lib/common.mjs';
import { sha256OfCanonicalJson, sortKeysDeep } from '../../../scripts/release/lib/release-utils.mjs';
import {
  APPROVED_ADD_ROW_IDS,
  MATERIALIZED_ADD_SOURCE_IDENTITIES_V1,
  resolveTargetSourceRow,
  validateTargetCoverage,
} from './targetCoverageAdapter.mjs';
import {
  ACTIVE_PROFILES,
  EXPECTED_COVERAGE,
  OFSTD_UNITS,
  SPEC_ROW_REQUIRED_KEYS,
  TARGET_DECISION_REQUIRED_KEYS,
  TARGET_PROJECTION_KEYS,
  TARGET_READBACK_DECISION_KEYS,
  TARGET_READBACK_RESOURCE_KEYS,
  TARGET_READBACK_TYPE_KEYS,
  TARGET_SOURCE_COORDINATE_KEYS,
  expectedTargetReadbackPublicMethod,
  validateReviewedProjectionUniqueness,
  validateSpecRow,
  validateTargetDecisionRow,
} from './inventoryRowSchema.mjs';

export const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
export const CURRENT_INVENTORY_SCHEMA = 'ofsl-v2-current-inventory.v1';

export {
  ACTIVE_PROFILES,
  EXPECTED_COVERAGE,
  SPEC_ROW_REQUIRED_KEYS,
  TARGET_DECISION_REQUIRED_KEYS,
  TARGET_PROJECTION_KEYS,
  TARGET_READBACK_DECISION_KEYS,
  TARGET_READBACK_RESOURCE_KEYS,
  TARGET_READBACK_TYPE_KEYS,
  TARGET_SOURCE_COORDINATE_KEYS,
  expectedTargetReadbackPublicMethod,
  validateReviewedProjectionUniqueness,
  validateSpecRow,
  validateTargetDecisionRow,
};

export function compareCodeUnits(left, right) {
  if (left === right) return 0;
  return left < right ? -1 : 1;
}

export { APPROVED_ADD_ROW_IDS, MATERIALIZED_ADD_SOURCE_IDENTITIES_V1, resolveTargetSourceRow, validateTargetCoverage };
// WHY：保留既有迁移消费者入口，同时 old26 清单只在专责模型维护一份。
export { OLD_SURFACE_EXPECTED } from './oldSurfaceNegativeModel.mjs';
export const TARGET_DECISIONS_PATH = 'tests/migration/v2/target-decisions.json';
export const TARGET_DECISION_SHARD_DIR = 'tests/migration/v2/target-decisions';
export const TARGET_DECISION_MAX_SHARD_BYTES = 39_000;
export const TARGET_READBACK_PATH = 'reports/migrations/v2/target-readback.json';
export const GENERATOR_ARTIFACT_INDEX_PATH = 'reports/migrations/v2/generator-artifacts.json';
export const V2_SCHEMA_PATHS = [
  'ofsl/schema/ir.v2.schema.json',
  'ofsl/schema/idl.v2.schema.json',
];

export function readJson(relativePath) {
  return JSON.parse(readFileSync(resolve(repoRoot, relativePath), 'utf8'));
}

export function activeUnitMap(registry = readJson('ofsl/registry/modules.json')) {
  const map = new Map();
  for (const [profile, units] of Object.entries(ACTIVE_PROFILES)) {
    for (const unit of units) {
      assert.equal(map.has(unit), false, `active profile 重复 contract unit：${unit}`);
      assert.ok(registry.modules?.[unit], `modules.json 缺少 active contract unit：${unit}`);
      map.set(unit, profile);
    }
  }
  assert.deepEqual(
    registry.sdkCompositions?.ofstd?.contractUnits,
    OFSTD_UNITS,
    'modules.json 的 OFSTD active membership 漂移',
  );
  return map;
}

export function extractCurrentInventory({ root = repoRoot } = {}) {
  const registry = readJsonFrom(root, 'ofsl/registry/modules.json');
  const profileByUnit = activeUnitMap(registry);
  const rows = [];
  for (const [unit, profile] of profileByUnit) {
    rows.push(...extractUnitRows(root, unit, profile));
  }
  rows.sort((left, right) => compareCodeUnits(left.rowId, right.rowId));
  const sourceCommit = gitHead(root);
  const inventory = {
    schemaVersion: CURRENT_INVENTORY_SCHEMA,
    source: {
      kind: 'live-dsl+active-modules-registry',
      modulesRegistry: 'ofsl/registry/modules.json',
      sourceCommit,
    },
    activeProfiles: Object.fromEntries(Object.entries(ACTIVE_PROFILES)),
    rows,
    summary: summarizeCoverage(rows),
  };
  return {
    ...inventory,
    inventoryDigest: sha256OfCanonicalJson(inventory),
  };
}

function extractUnitRows(root, unit, profile) {
  const sourcePath = `ofsl/dsl/modules/${unit}/${unit}.ofsl.ts`;
  const source = readFileSync(resolve(root, sourcePath), 'utf8').replaceAll('\r\n', '\n');
  const failures = [];
  const parsed = parseSource(source, sourcePath, failures);
  const semantic = buildSemanticModel(parsed, failures);
  const resolved = resolveTypes(semantic, failures);
  assert.deepEqual(failures, [], `${sourcePath} live DSL 解析失败：${failures.join('; ')}`);

  const rows = [];
  const serviceClass = parsed.classDeclarations.defaultAbstract[0];
  const methodNodes = new Map(
    serviceClass?.members
      .filter((member) => ts.isMethodDeclaration(member) && ts.isIdentifier(member.name))
      .map((member) => [member.name.text, member]) ?? [],
  );
  for (const fn of resolved.functions) {
    const node = methodNodes.get(fn.name);
    rows.push(makeRow({
      profile,
      unit,
      kind: 'method',
      declarationId: `${resolved.serviceName}.${fn.name}`,
      sourcePath,
      line: lineOf(parsed.sourceFile, node),
      signature: { name: fn.name, ...fn },
      tags: tagsOf(node, parsed.sourceFile),
      caseIds: ['v2-inventory-coverage', 'v2-signature-determinism', 'v2-permission-variant', 'v2-resource-dependency'],
    }));
  }

  const typeNodes = new Map(
    parsed.sourceFile.statements
      .filter((node) => (ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node) || ts.isEnumDeclaration(node)) && node.name)
      .map((node) => [node.name.text, node]),
  );
  for (const [name, type] of Object.entries(resolved.types)) {
    const node = typeNodes.get(name);
    rows.push(makeRow({
      profile,
      unit,
      kind: 'type',
      declarationId: name,
      sourcePath,
      line: lineOf(parsed.sourceFile, node),
      signature: { name, ...type },
      tags: tagsOf(node, parsed.sourceFile),
      caseIds: ['v2-inventory-coverage', 'v2-signature-determinism', 'v2-dsl-metadata-presence'],
    }));
  }

  rows.push(makeRow({
    profile,
    unit,
    kind: 'container',
    declarationId: resolved.serviceName,
    sourcePath,
    line: lineOf(parsed.sourceFile, serviceClass),
    signature: { name: resolved.serviceName, kind: 'container', contractKind: resolved.contract.kind },
    tags: tagsOf(serviceClass, parsed.sourceFile),
    caseIds: ['v2-inventory-coverage', 'v2-dsl-metadata-presence'],
  }));

  for (const symbol of resolved.contract.globalSymbols ?? []) {
    rows.push(makeRow({
      profile,
      unit,
      kind: 'global',
      declarationId: symbol.name,
      sourcePath,
      line: lineOfTag(source, '@ofsl.foundation.symbol', symbol.name),
      signature: symbol,
      tags: new Map([['ofsl.foundation.symbol', [symbol.name]]]),
      caseIds: ['v2-inventory-coverage', 'v2-signature-determinism', 'v2-old-surface-absence'],
    }));
  }
  return rows;
}

function makeRow({ profile, unit, kind, declarationId, sourcePath, line, signature, tags, caseIds }) {
  const sourceSignature = sortKeysDeep(compactSignature(kind, signature));
  const metadata = projectLiveMetadata(kind, signature, tags);
  const row = {
    rowId: `${unit}:${kind}:${declarationId}`,
    profile,
    contractUnit: unit,
    kind,
    declarationId,
    sourcePath,
    sourceLine: line,
    sourceSignature,
    sourceSignatureDigest: sha256OfCanonicalJson(sourceSignature),
    sourceDeclarationDigest: sha256OfCanonicalJson({ sourcePath, line, sourceSignature }),
    exposure: metadata.exposure ?? null,
    publicOwner: metadata.publicOwner ?? null,
    publicSubject: metadata.publicSubject ?? null,
    publicVerb: metadata.publicVerb ?? null,
    cSymbol: Object.hasOwn(metadata, 'cSymbol') ? metadata.cSymbol : currentSymbol(unit, kind, declarationId, signature),
    cSignature: null,
    cppPath: null,
    tsPath: null,
    lifecycle: signature.lifecycle ?? null,
    action: metadata.action ?? 'retain',
    targetDeclarationId: declarationId,
    threadSafe: metadata.threadSafe ?? signature.attributes?.thread_safe ?? null,
    requires: signature.attributes?.requires ?? [],
    resourceCapability: metadata.resourceCapability ?? null,
    semanticRetention: false,
    renameRequired: false,
    oldSurfaceAction: null,
    encodingDecision: null,
    verbDecisionStatus: 'pending',
    inputs: signature.params ?? null,
    output: signature.returns ?? null,
    carrier: null,
    nullable: null,
    ownership: null,
    borrow: null,
    transfer: null,
    error: signature.errors ?? null,
    ownerUnit: unit,
    ownerInstance: null,
    resourceResult: signature.resource_result ?? null,
    destroySemantics: null,
    cHeader: null,
    cppNamespace: null,
    cppClass: null,
    cppMethod: null,
    tsExport: null,
    wasmExport: null,
    packageExport: null,
    generatedCoreAnchor: null,
    semanticCoreEvidence: null,
    changeOwner: null,
    writeSet: null,
    caseIds: [...new Set(caseIds)].sort(compareCodeUnits),
    developmentOwnerStage: profile === 'ofstd' ? 'ofstd-aggregate' : `modules-${profile}`,
    finalPolicy: 'readback',
    receiptScope: profile,
    sharedVectors: [],
    negativeVectors: negativeVectors(kind, signature),
    oldSurfaceNegative: kind === 'global' ? 'required' : null,
    readbackDigest: null,
    reviewer: null,
    reviewedAt: null,
    status: 'pending',
    blockerReasons: [],
    generationRunId: null,
    v2MetadataPresent: hasV2Metadata(kind, metadata),
  };
  return row;
}

function compactSignature(kind, signature) {
  if (kind === 'method') {
    return {
      n: signature.name,
      p: (signature.params ?? []).map((param) => [param.name, compactType(param.type), param.ownership ?? null, param.direction ?? null]),
      r: compactType(signature.returns),
      e: signature.errors ?? [],
      q: signature.attributes?.requires ?? [],
      ...Object.fromEntries(['authorizationRoute', 'select', 'ownedRequest', 'permissionDenied']
        .filter((key) => Object.hasOwn(signature.attributes ?? {}, key))
        .map((key) => [key, signature.attributes[key]])),
      ...(signature.resourceCompanion ? { resourceCompanion: signature.resourceCompanion } : {}),
      h: signature.holds ?? [],
      rr: signature.resource_result ?? null,
    };
  }
  if (kind === 'type') {
    return {
      n: signature.name,
      k: signature.kind,
      f: (signature.fields ?? []).map((field) => [field.name, compactType(field.type)]),
      v: signature.values ?? null,
      p: signature.params ?? null,
      r: compactType(signature.returns),
      l: signature.lifecycle ?? null,
    };
  }
  if (kind === 'global') return { n: signature.name, h: signature.header, r: signature.result, p: signature.params };
  return { n: signature.name, k: signature.kind, c: signature.contractKind };
}

function compactType(type) {
  if (!type || typeof type !== 'object') return type ?? null;
  const result = { t: type.type ?? type.kind ?? null };
  if (type.item) result.i = compactType(type.item);
  if (type.items) result.a = compactType(type.items);
  if (type.key) result.k = compactType(type.key);
  if (type.value) result.v = compactType(type.value);
  if (type.ownership) result.o = type.ownership;
  return result;
}

function projectLiveMetadata(kind, signature, tags) {
  const source = kind === 'global'
    ? signature.v2 ?? {}
    : kind === 'container'
      ? projectContainerMetadata(tags)
      : signature;
  const metadata = {};
  for (const key of ['action', 'exposure', 'publicOwner', 'publicSubject', 'publicVerb', 'cSymbol', 'resourceCapability', 'threadSafe']) {
    if (Object.hasOwn(source, key)) metadata[key] = source[key];
  }
  if (kind === 'method' && Object.hasOwn(signature.attributes ?? {}, 'thread_safe')) {
    metadata.threadSafe = signature.attributes.thread_safe;
  }
  return metadata;
}

function projectContainerMetadata(tags) {
  const metadata = {};
  for (const [tag, key] of [
    ['ofsl.action', 'action'],
    ['ofsl.exposure', 'exposure'],
    ['ofsl.public_owner', 'publicOwner'],
    ['ofsl.public_subject', 'publicSubject'],
    ['ofsl.public_verb', 'publicVerb'],
    ['ofsl.c_symbol', 'cSymbol'],
    ['ofsl.resource_capability', 'resourceCapability'],
  ]) {
    const values = tags.get(tag) ?? [];
    if (values.length !== 1) continue;
    const value = values[0].trim();
    if (value) metadata[key] = value === 'null' ? null : value;
  }
  const threadSafe = tags.get('ofsl.thread_safe') ?? [];
  if (threadSafe.length === 1 && ['true', 'false'].includes(threadSafe[0])) metadata.threadSafe = threadSafe[0] === 'true';
  return metadata;
}

function hasV2Metadata(kind, metadata) {
  const required = ['action', 'exposure', 'publicOwner'];
  if (kind === 'method' || kind === 'global') required.push('publicSubject', 'publicVerb', 'cSymbol');
  return required.every((key) => Object.hasOwn(metadata, key));
}

export function toSpecRow(row) {
  const { v2MetadataPresent, ...specRow } = row;
  return specRow;
}

function negativeVectors(kind, signature) {
  const vectors = ['v2-unmapped-declaration', 'v2-ambiguous-owner', 'v2-manual-only-row', 'v2-coverage-drift', 'v2-duplicate-row', 'v2-symbol-collision'];
  if (kind === 'method') vectors.push('v2-permission-variant');
  if (signature.resource_result || signature.kind === 'resource') vectors.push('v2-resource-dependency');
  if (kind === 'method' || kind === 'global') vectors.push('v2-deletion-negative');
  return vectors;
}

function currentSymbol(unit, kind, declarationId, signature) {
  if (kind === 'global') return declarationId;
  if (kind !== 'method') return null;
  const method = signature.name ?? declarationId.split('.').at(-1);
  return `ofsn_${unit}_${toSnake(method)}`;
}

function summarizeCoverage(rows) {
  const profiles = {};
  for (const [profile, expected] of Object.entries(EXPECTED_COVERAGE)) {
    const actual = Object.fromEntries(['global', 'method', 'type', 'container'].map((kind) => [kind, 0]));
    for (const row of rows.filter((entry) => entry.profile === profile)) actual[row.kind] += 1;
    profiles[profile] = { expected, actual, total: Object.values(actual).reduce((sum, value) => sum + value, 0) };
  }
  return {
    rowCount: rows.length,
    profiles,
    rowIdDigest: sha256OfCanonicalJson(rows.map((row) => row.rowId).sort(compareCodeUnits)),
  };
}

export function validateCurrentInventory(inventory) {
  assert.equal(inventory?.schemaVersion, CURRENT_INVENTORY_SCHEMA, 'current inventory schemaVersion 无效');
  assert.equal(inventory?.source?.kind, 'live-dsl+active-modules-registry', 'current inventory 真源声明无效');
  assert.ok(/^[0-9a-f]{40}$/.test(inventory.source.sourceCommit), 'current inventory sourceCommit 无效');
  assert.ok(Array.isArray(inventory.rows) && inventory.rows.length > 0, 'current inventory rows 为空');
  const rowIds = new Set();
  for (const row of inventory.rows) {
    validateSpecRow(row);
    assert.equal(rowIds.has(row.rowId), false, `rowId duplicate：${row.rowId}`);
    rowIds.add(row.rowId);
    assert.ok(Array.isArray(row.caseIds) && row.caseIds.length > 0, `caseIds 缺失：${row.rowId}`);
    assert.equal(typeof row.v2MetadataPresent, 'boolean', `v2 metadata presence 缺失：${row.rowId}`);
    if (row.v2MetadataPresent) {
      assert.ok(['add', 'delete', 'merge', 'move', 'rename', 'retain', 'split'].includes(row.action), `live action 无效：${row.rowId}`);
      assert.equal(typeof row.exposure, 'string', `live v2 exposure 缺失：${row.rowId}`);
      assert.equal(Object.hasOwn(row, 'publicOwner'), true, `live v2 publicOwner 缺失：${row.rowId}`);
    }
  }
  const summary = summarizeCoverage(inventory.rows);
  for (const [profile, expected] of Object.entries(EXPECTED_COVERAGE)) {
    assert.deepEqual(summary.profiles[profile].actual, expected, `coverage drift：${profile}`);
  }
  const digestInput = {
    schemaVersion: inventory.schemaVersion,
    source: inventory.source,
    activeProfiles: inventory.activeProfiles,
    rows: inventory.rows,
    summary: inventory.summary,
  };
  assert.equal(inventory.inventoryDigest, sha256OfCanonicalJson(digestInput), 'inventoryDigest 不确定或漂移');
  return { status: 'valid', rowCount: inventory.rows.length, summary };
}

export function validateTargetIndexDocument(index, shardRecords) {
  assert.ok(index && typeof index === 'object' && !Array.isArray(index), 'target decisions canonical index 必须是 object');
  assert.equal(index.schemaVersion, 'ofsl-v2-target-decisions-1', 'target decisions schemaVersion 无效');
  assert.equal(index.ordering, 'rowId-ascending', 'target decisions ordering 必须为 rowId-ascending');
  assert.ok(Array.isArray(index.parts) && index.parts.length > 0, 'target decisions 缺少 parts');
  assert.equal(new Set(index.parts.map((part) => part.path)).size, index.parts.length, 'target decisions shard path 重复');
  const records = new Map(shardRecords.map((record) => [record.path, record]));
  const rows = [];
  for (const part of index.parts) {
    assert.ok(/^target-decisions\/part-\d{3}\.jsonl$/.test(part.path), `target decisions shard path 非 canonical：${part.path}`);
    const record = records.get(part.path);
    assert.ok(record, `target decisions shard 缺失：${part.path}`);
    const bytes = Buffer.from(record.text, 'utf8');
    assert.ok(bytes.length < 40_000, `target decisions shard 超过 40K：${part.path}`);
    assert.equal(bytes.length, part.sizeBytes, `target decisions shard size 漂移：${part.path}`);
    assert.equal(createHash('sha256').update(bytes).digest('hex'), part.sha256, `target decisions shard digest 漂移：${part.path}`);
    const shardRows = record.rows ?? record.text.split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line));
    assert.equal(shardRows.length, part.rowCount, `target decisions shard rowCount 漂移：${part.path}`);
    rows.push(...shardRows);
  }
  for (let i = 1; i < rows.length; i += 1) assert.ok(compareCodeUnits(rows[i - 1].rowId, rows[i].rowId) < 0, `target decisions rowId 未严格 ordinal 排序：${rows[i].rowId}`);
  assert.equal(rows.length, index.rowCount, 'target decisions aggregate rowCount 漂移');
  assert.equal(sha256OfCanonicalJson(rows), index.aggregateDigest, 'target decisions aggregateDigest 漂移');
  const { indexDigest, ...withoutDigest } = index;
  assert.equal(sha256OfCanonicalJson(withoutDigest), indexDigest, 'target decisions indexDigest 漂移');
  return rows;
}

export function materializeTargetDecisionIndex(rows, { root = repoRoot, metadata } = {}) {
  assert.ok(metadata && typeof metadata === 'object' && !Array.isArray(metadata), 'target decisions materialize 缺少 index metadata');
  const orderedRows = [...rows].sort((left, right) => compareCodeUnits(left.rowId, right.rowId));
  for (let index = 0; index < orderedRows.length; index += 1) {
    validateTargetDecisionRow(orderedRows[index]);
    if (index > 0) assert.notEqual(orderedRows[index - 1].rowId, orderedRows[index].rowId, `target decisions rowId 重复：${orderedRows[index].rowId}`);
  }

  const parts = [];
  const shardRecords = [];
  let currentRows = [];
  let currentBytes = 0;
  const flush = () => {
    if (currentRows.length === 0) return;
    const name = `part-${String(parts.length).padStart(3, '0')}.jsonl`;
    const text = `${currentRows.map((row) => JSON.stringify(sortKeysDeep(row))).join('\n')}\n`;
    const bytes = Buffer.from(text, 'utf8');
    assert.ok(bytes.length < 40_000, `target decisions shard 超过 40K：${name}=${bytes.length}`);
    const path = `target-decisions/${name}`;
    parts.push({
      path,
      rowCount: currentRows.length,
      sizeBytes: bytes.length,
      sha256: createHash('sha256').update(bytes).digest('hex'),
    });
    shardRecords.push({ path, text });
    currentRows = [];
    currentBytes = 0;
  };
  for (const row of orderedRows) {
    const rowBytes = Buffer.byteLength(`${JSON.stringify(sortKeysDeep(row))}\n`, 'utf8');
    assert.ok(rowBytes < 40_000, `target decision row 超过 40K：${row.rowId}`);
    if (currentRows.length > 0 && currentBytes + rowBytes > TARGET_DECISION_MAX_SHARD_BYTES) flush();
    currentRows.push(row);
    currentBytes += rowBytes;
  }
  flush();

  const { aggregateDigest: _aggregateDigest, indexDigest: _indexDigest, parts: _parts, rowCount: _rowCount, ...base } = metadata;
  const index = {
    ...base,
    parts,
    rowCount: orderedRows.length,
    aggregateDigest: sha256OfCanonicalJson(orderedRows),
  };
  const materialized = { ...index, indexDigest: sha256OfCanonicalJson(index) };
  const indexText = `${JSON.stringify(sortKeysDeep(materialized), null, 2)}\n`;
  assert.ok(Buffer.byteLength(indexText, 'utf8') < 40_000, `target decisions index 超过 40K：${Buffer.byteLength(indexText, 'utf8')}`);

  validateTargetIndexDocument(materialized, shardRecords);

  const shardRoot = resolve(root, TARGET_DECISION_SHARD_DIR);
  mkdirSync(shardRoot, { recursive: true });
  for (const entry of readdirSync(shardRoot)) {
    if (/^part-\d{3}\.jsonl$/.test(entry)) unlinkSync(resolve(shardRoot, entry));
  }
  for (const record of shardRecords) writeFileSync(resolve(root, 'tests/migration/v2', record.path), record.text, 'utf8');
  writeFileSync(resolve(root, TARGET_DECISIONS_PATH), indexText, 'utf8');
  return materialized;
}

export function targetDecisionSemanticDigest(rows) {
  const semanticRows = [...rows]
    .sort((left, right) => compareCodeUnits(left.rowId, right.rowId))
    .map((row) => {
      const semantic = { ...row };
      for (const key of TARGET_SOURCE_COORDINATE_KEYS) delete semantic[key];
      return semantic;
    });
  return sha256OfCanonicalJson(semanticRows);
}

export function rebindTargetSourceCoordinates(targetRows, currentRows, { sourceIdentities = MATERIALIZED_ADD_SOURCE_IDENTITIES_V1 } = {}) {
  const beforeSemanticDigest = targetDecisionSemanticDigest(targetRows);
  const changedFieldCounts = Object.fromEntries(TARGET_SOURCE_COORDINATE_KEYS.map((key) => [key, 0]));
  const changedRowIds = [];
  const reboundRows = targetRows.map((target) => {
    const physical = resolveTargetSourceRow(target, currentRows, { sourceIdentities });
    assert.ok(physical, `target source coordinate 无对应 live declaration：${target.rowId}`);
    assert.equal(target.sourcePath, physical.sourcePath, `target sourcePath 不可重绑：${target.rowId}`);
    const next = { ...target };
    for (const key of TARGET_SOURCE_COORDINATE_KEYS) {
      if (JSON.stringify(next[key]) !== JSON.stringify(physical[key])) {
        next[key] = physical[key];
        changedFieldCounts[key] += 1;
      }
    }
    if (TARGET_SOURCE_COORDINATE_KEYS.some((key) => JSON.stringify(target[key]) !== JSON.stringify(next[key]))) changedRowIds.push(target.rowId);
    return next;
  });
  const afterSemanticDigest = targetDecisionSemanticDigest(reboundRows);
  assert.equal(afterSemanticDigest, beforeSemanticDigest, 'source coordinate rebind 不得改变 target 公共决策语义');
  return Object.freeze({
    rows: reboundRows,
    beforeSemanticDigest,
    afterSemanticDigest,
    changedFieldCounts: Object.freeze(changedFieldCounts),
    changedRowIds: Object.freeze(changedRowIds.sort(compareCodeUnits)),
  });
}

function readJsonFrom(root, relativePath) {
  return JSON.parse(readFileSync(resolve(root, relativePath), 'utf8'));
}

function gitHead(root) {
  const dotGit = resolve(root, '.git');
  if (!existsSync(dotGit)) throw new Error(`无法读取 Git HEAD：缺少 ${dotGit}`);
  let gitDir = dotGit;
  try {
    if (!statSync(dotGit).isDirectory()) {
      const pointer = readFileSync(dotGit, 'utf8').trim();
      const match = /^gitdir:\s*(.+)$/i.exec(pointer);
      if (!match) throw new Error(`无法读取 Git worktree 指针：${dotGit}`);
      gitDir = resolve(dirname(dotGit), match[1]);
    }
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('无法读取 Git')) throw error;
    throw new Error(`无法读取 Git 元数据：${dotGit}`);
  }
  const headPath = resolve(gitDir, 'HEAD');
  if (!existsSync(headPath)) throw new Error(`无法读取 Git HEAD：缺少 ${headPath}`);
  const head = readFileSync(headPath, 'utf8').trim();
  const symbolic = /^ref:\s*(\S+)$/.exec(head);
  if (!symbolic) return assertGitCommit(head, headPath);
  const ref = symbolic[1];
  const refPath = resolve(gitDir, ref);
  if (existsSync(refPath)) return assertGitCommit(readFileSync(refPath, 'utf8').trim(), refPath);
  const packedPath = resolve(gitDir, 'packed-refs');
  if (existsSync(packedPath)) {
    for (const line of readFileSync(packedPath, 'utf8').split(/\r?\n/)) {
      const packed = /^([0-9a-f]{40})\s+(\S+)$/.exec(line);
      if (packed?.[2] === ref) return packed[1];
    }
  }
  throw new Error(`无法解析 Git symbolic ref：${ref}`);
}

function assertGitCommit(value, sourcePath) {
  if (!/^[0-9a-f]{40}$/.test(value)) throw new Error(`Git HEAD 不是有效 commit：${sourcePath}`);
  return value;
}

function lineOf(sourceFile, node) {
  return node ? sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1 : 1;
}

function lineOfTag(source, tag, value) {
  const lines = source.split('\n');
  const index = lines.findIndex((line) => line.includes(tag) && line.includes(value));
  return index < 0 ? 1 : index + 1;
}

function tagsOf(node, sourceFile) {
  if (!node) return new Map();
  return parseTags((node.jsDoc ?? []).map((doc) => doc.getText(sourceFile)).join('\n'));
}

function toSnake(value) {
  return value
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/([A-Z])([A-Z][a-z])/g, '$1_$2')
    .toLowerCase();
}

export function pathExists(relativePath, root = repoRoot) {
  return existsSync(resolve(root, relativePath));
}
