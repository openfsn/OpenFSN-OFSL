// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2e-six-dim-declarations
// v2 生成观察分片与主索引物化：从 generation-observation.mjs 拆分，保持单文件不超过大小上限且读回语义完全同源。
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { relative, resolve, sep } from 'node:path';

import { repoRoot } from '../../lib/ofsl-contract-utils.mjs';
import { sha256OfCanonicalJson, sortKeysDeep } from '../../release/lib/release-utils.mjs';

export const OBSERVATION_ROOT = 'reports/migrations/v2';
const OBSERVATION_INDEX = `${OBSERVATION_ROOT}/generator-observation.json`;
const OBSERVATION_DIRECTORY = `${OBSERVATION_ROOT}/generator-observation`;
const GENERATED_CORE_ANCHOR = /^ofsl::[a-z][a-z0-9_]{0,63}::[a-z][A-Za-z0-9]{0,127}$/;
const MAX_OBSERVATION_SHARD_BYTES = 39_900;

export function materializeGenerationObservations(observations, { root = repoRoot } = {}) {
  const ordered = [...observations].sort((left, right) => compareOrdinal(left.module, right.module));
  const rootPath = resolve(root, OBSERVATION_ROOT);
  assertContained(root, rootPath);
  const directory = resolve(root, OBSERVATION_DIRECTORY);
  assertContained(root, directory);
  const stagedModules = ordered.map((observation) => stageObservationModule(observation));
  const mergedTemplateDigestMap = mergeDigestMaps(ordered, 'templateDigestMap');
  const sortedTemplateKeys = Object.keys(mergedTemplateDigestMap).sort(compareOrdinal);
  const templateIndexByPath = new Map(sortedTemplateKeys.map((path, idx) => [path, idx]));
  const modules = stagedModules.map(({ stagedParts, templateDigestMapPaths, ...module }) => ({
    ...module,
    templateDigestMapPathIndexes: templateDigestMapPaths.map((path) => templateIndexByPath.get(path)),
    parts: stagedParts.map(({ text: _text, ...part }) => part),
  }));
  // WHY：53+ active 模块下全量模块摘要嵌入主索引会突破 40K 上限，将模块详细描述拆分为受管 JSONL 分片并保留轻量模块清单。
  const moduleManifestStagedParts = stageModuleManifestParts(modules);
  const index = {
    schemaVersion: 'ofsl-v2-generator-observation-index-5',
    scope: 'source-idl-and-rendered-c-abi-only',
    modules: modules.map(({ module }) => ({ module })),
    moduleManifestParts: moduleManifestStagedParts.map(({ text: _text, ...part }) => part),
    rowCount: modules.reduce((total, module) => total + module.rowCount, 0),
    aggregateDigest: sha256OfCanonicalJson(ordered.map(({ observationDigest }) => observationDigest)),
    generationRunId: sha256OfCanonicalJson({
      modules: ordered.map(({ module, observationDigest }) => ({ module, observationDigest })),
      generatorDigestMap: mergeDigestMaps(ordered, 'generatorDigestMap'),
      templateDigestMap: mergedTemplateDigestMap,
    }),
    generatorDigestMap: mergeDigestMaps(ordered, 'generatorDigestMap'),
    templateDigestMap: mergedTemplateDigestMap,
  };
  const materialized = withDigest(index, 'indexDigest');
  const sortedMaterialized = sortKeysDeep(materialized);
  let indexText = `${JSON.stringify(sortedMaterialized, null, 2)}\n`;
  if (Buffer.byteLength(indexText, 'utf8') >= 40_000) {
    // WHY：多 active 模块场景下漂亮缩进空白占比较大，超 40K 时切换紧凑 canonical JSON 保持同语义同摘要。
    indexText = `${JSON.stringify(sortedMaterialized)}\n`;
  }
  if (Buffer.byteLength(indexText, 'utf8') >= 40_000) throw new Error(`generator observation index 超过 40K：${Buffer.byteLength(indexText, 'utf8')}`);

  // 先完整构造并校验所有分片，再替换此唯一受管目录，避免失败时留下半份 corpus。
  validateStagedObservationCorpus(stagedModules, materialized, root, moduleManifestStagedParts);
  mkdirSync(directory, { recursive: true });
  for (const name of readdirSync(directory)) {
    if (/^modules-part-\d{3}\.jsonl$/.test(name)) {
      const staleManifestPart = resolve(directory, name);
      assertContained(root, staleManifestPart);
      unlinkSync(staleManifestPart);
    }
  }
  for (const part of moduleManifestStagedParts) {
    const manifestPartPath = resolve(root, part.path);
    assertContained(root, manifestPartPath);
    writeFileSync(manifestPartPath, part.text, 'utf8');
  }
  for (const module of stagedModules) {
    const moduleDirectory = resolve(directory, module.module);
    assertContained(root, moduleDirectory);
    rmSync(moduleDirectory, { recursive: true, force: true });
    const legacyPath = resolve(directory, `${module.module}.json`);
    assertContained(root, legacyPath);
    if (existsSync(legacyPath)) unlinkSync(legacyPath);
  }
  for (const module of stagedModules) {
    const moduleDirectory = resolve(directory, module.module);
    assertContained(root, moduleDirectory);
    mkdirSync(moduleDirectory, { recursive: true });
    for (const part of module.stagedParts) writeFileSync(resolve(root, part.path), part.text, 'utf8');
  }
  writeFileSync(resolve(root, OBSERVATION_INDEX), indexText, 'utf8');
  return materialized;
}

// WHY：candidate/readback 复核必须复用 Generator 产出的同一 observation parser，避免迁移层另建分片真源。
export function readGenerationObservationCorpus({ root = repoRoot } = {}) {
  const indexPath = resolve(root, OBSERVATION_INDEX);
  assertContained(root, indexPath);
  assert.equal(existsSync(indexPath), true, 'generator observation index 缺失');
  const index = JSON.parse(readFileSync(indexPath, 'utf8'));
  assertObservationIndex(index);
  const loadedModules = index.schemaVersion === 'ofsl-v2-generator-observation-index-5'
    ? readHydratedModuleDescriptors(index, root)
    : (index.modules ?? []);
  const modules = [...loadedModules].sort((left, right) => compareOrdinal(left.module, right.module));
  assert.deepEqual(loadedModules.map((module) => module.module), modules.map((module) => module.module),
    'generator observation modules 必须严格排序');
  assert.equal(new Set(modules.map((module) => module.module)).size, modules.length, 'generator observation module 重复');
  const rows = [];
  const moduleDigestByName = {};
  const templateDigestMap = {};
  for (const module of modules) {
    assert.ok(Array.isArray(module.parts) && module.parts.length > 0, `generator observation 缺少 shards：${module.module}`);
    const moduleRows = [];
    const paths = new Set();
    for (const part of module.parts) {
      assert.match(part.path ?? '', new RegExp(`^${OBSERVATION_DIRECTORY}/${module.module}/part-\\d{3}\\.jsonl$`),
        `generator observation shard path 非 canonical：${part.path ?? '<unknown>'}`);
      assert.equal(paths.has(part.path), false, `generator observation shard path 重复：${part.path}`);
      paths.add(part.path);
      const absolute = resolve(root, part.path);
      assertContained(root, absolute);
      assert.equal(existsSync(absolute), true, `generator observation shard 缺失：${part.path}`);
      const bytes = readFileSync(absolute);
      assert.ok(bytes.length < 40_000, `generator observation shard 超过40K：${part.path}`);
      assert.equal(bytes.length, part.sizeBytes, `generator observation shard size 漂移：${part.path}`);
      assert.equal(sha256(bytes), part.sha256, `generator observation shard digest 漂移：${part.path}`);
      const shardRows = bytes.toString('utf8').split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line));
      assert.equal(shardRows.length, part.rowCount, `generator observation shard rowCount 漂移：${part.path}`);
      moduleRows.push(...shardRows);
    }
    assert.equal(moduleRows.length, module.rowCount, `generator observation rowCount 漂移：${module.module}`);
    assert.equal(sha256OfCanonicalJson(moduleRows), module.aggregateDigest, `generator observation aggregate 漂移：${module.module}`);
    assert.deepEqual(moduleRows.map((row) => row.sourceRowId), [...moduleRows.map((row) => row.sourceRowId)].sort(compareOrdinal),
      `generator observation row 排序漂移：${module.module}`);
    validateObservationGeneratedCoreAnchors(moduleRows, module.module);
    const observation = {
      schemaVersion: 'ofsl-v2-generator-observation-1',
      scope: 'source-idl-and-rendered-c-abi-only',
      module: module.module,
      idlPath: `ofsl/idl/${module.module}/${module.module}.json`,
      idlDigest: module.idlDigest,
      cAbiArtifactDigest: module.cAbiArtifactDigest,
      generatorDigestMap: index.generatorDigestMap,
      templateDigestMap: module.templateDigestMap
        ?? (Array.isArray(module.templateDigestMapPathIndexes)
          ? digestMapFromIndexes(index.templateDigestMap, module.templateDigestMapPathIndexes, module.module)
          : digestMapFromPaths(index.templateDigestMap, module.templateDigestMapPaths, module.module)),
      rows: moduleRows,
    };
    assert.equal(module.observationDigest, sha256OfCanonicalJson(observation), `generator observation digest 漂移：${module.module}`);
    rows.push(...moduleRows);
    moduleDigestByName[module.module] = module.observationDigest;
    for (const [path, digest] of Object.entries(observation.templateDigestMap)) {
      if (templateDigestMap[path] !== undefined) assert.equal(templateDigestMap[path], digest, `generator observation templateDigestMap 漂移：${path}`);
      templateDigestMap[path] = digest;
    }
  }
  assert.equal(rows.length, index.rowCount, 'generator observation index rowCount 漂移');
  assert.equal(index.aggregateDigest, sha256OfCanonicalJson(modules.map(({ observationDigest }) => observationDigest)),
    'generator observation index aggregate 漂移');
  const sortedTemplateDigestMap = Object.fromEntries(Object.entries(templateDigestMap).sort(([left], [right]) => compareOrdinal(left, right)));
  assert.deepEqual(index.templateDigestMap, sortedTemplateDigestMap, 'generator observation templateDigestMap 漂移');
  const generationRunId = sha256OfCanonicalJson({
    modules: Object.entries(moduleDigestByName).sort(([left], [right]) => compareOrdinal(left, right))
      .map(([module, observationDigest]) => ({ module, observationDigest })),
    generatorDigestMap: index.generatorDigestMap,
    templateDigestMap: sortedTemplateDigestMap,
  });
  assert.equal(index.generationRunId, generationRunId, 'generator observation generationRunId 漂移');
  return { index, modules, rows, moduleDigestByName, generatorDigestMap: index.generatorDigestMap, templateDigestMap: sortedTemplateDigestMap, generationRunId };
}

function stageObservationModule(observation) {
  const rows = [...(observation.rows ?? [])];
  const groups = chunkObservationRows(rows);
  const stagedParts = groups.map((group, index) => {
    const path = `${OBSERVATION_DIRECTORY}/${observation.module}/part-${String(index).padStart(3, '0')}.jsonl`;
    const text = `${group.map((row) => JSON.stringify(sortKeysDeep(row))).join('\n')}\n`;
    const bytes = Buffer.byteLength(text, 'utf8');
    if (bytes >= 40_000) throw new Error(`generator observation shard 超过40K：${path}=${bytes}`);
    return { path, text, rowCount: group.length, sizeBytes: bytes, sha256: sha256(text) };
  });
  return {
    module: observation.module,
    rowCount: rows.length,
    aggregateDigest: sha256OfCanonicalJson(rows),
    observationDigest: observation.observationDigest,
    idlDigest: observation.idlDigest,
    cAbiArtifactDigest: observation.cAbiArtifactDigest,
    templateDigestMapPaths: Object.keys(observation.templateDigestMap ?? {}).sort(compareOrdinal),
    stagedParts,
  };
}

function chunkObservationRows(rows) {
  const groups = [];
  let current = [];
  let bytes = 0;
  for (const row of rows) {
    const rowBytes = Buffer.byteLength(`${JSON.stringify(sortKeysDeep(row))}\n`, 'utf8');
    if (rowBytes >= 40_000) throw new Error(`generator observation row 超过40K：${row.sourceRowId}`);
    if (current.length > 0 && bytes + rowBytes >= MAX_OBSERVATION_SHARD_BYTES) {
      groups.push(current);
      current = [];
      bytes = 0;
    }
    current.push(row);
    bytes += rowBytes;
  }
  if (current.length > 0) groups.push(current);
  return groups;
}

function stageModuleManifestParts(modules) {
  const groups = [];
  let current = [];
  let bytes = 0;
  for (const module of modules) {
    const lineBytes = Buffer.byteLength(`${JSON.stringify(sortKeysDeep(module))}\n`, 'utf8');
    if (lineBytes >= 40_000) throw new Error(`generator observation module descriptor 超过40K：${module.module}`);
    if (current.length > 0 && bytes + lineBytes >= MAX_OBSERVATION_SHARD_BYTES) {
      groups.push(current);
      current = [];
      bytes = 0;
    }
    current.push(module);
    bytes += lineBytes;
  }
  if (current.length > 0) groups.push(current);
  return groups.map((group, index) => {
    const path = `${OBSERVATION_DIRECTORY}/modules-part-${String(index).padStart(3, '0')}.jsonl`;
    const text = `${group.map((entry) => JSON.stringify(sortKeysDeep(entry))).join('\n')}\n`;
    const sizeBytes = Buffer.byteLength(text, 'utf8');
    if (sizeBytes >= 40_000) throw new Error(`generator observation module manifest 分片超过40K：${path}=${sizeBytes}`);
    return { path, text, moduleCount: group.length, sizeBytes, sha256: sha256(text) };
  });
}

function readHydratedModuleDescriptors(index, root) {
  const templateKeys = Object.keys(index.templateDigestMap).sort(compareOrdinal);
  const descriptors = [];
  const seenPartPaths = new Set();
  for (const part of index.moduleManifestParts) {
    assert.match(part.path ?? '', new RegExp(`^${OBSERVATION_DIRECTORY}/modules-part-\\d{3}\\.jsonl$`),
      `generator observation module manifest path 非 canonical：${part.path ?? '<unknown>'}`);
    assert.equal(seenPartPaths.has(part.path), false, `generator observation module manifest path 重复：${part.path}`);
    seenPartPaths.add(part.path);
    const absolute = resolve(root, part.path);
    assertContained(root, absolute);
    assert.equal(existsSync(absolute), true, `generator observation module manifest 分片缺失：${part.path}`);
    const bytes = readFileSync(absolute);
    assert.ok(bytes.length < 40_000, `generator observation module manifest 分片超过40K：${part.path}`);
    assert.equal(bytes.length, part.sizeBytes, `generator observation module manifest size 漂移：${part.path}`);
    assert.equal(sha256(bytes), part.sha256, `generator observation module manifest digest 漂移：${part.path}`);
    const entries = bytes.toString('utf8').split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line));
    assert.equal(entries.length, part.moduleCount, `generator observation module manifest moduleCount 漂移：${part.path}`);
    for (const module of entries) {
      assertValidTemplateIndexes(module, templateKeys);
      descriptors.push(module);
    }
  }
  assert.deepEqual(
    descriptors.map((entry) => entry.module),
    index.modules.map((entry) => entry.module),
    'generator observation module manifest 与主索引 modules 列表不一致',
  );
  return descriptors;
}

function validateStagedObservationCorpus(stagedModules, index, root, moduleManifestStagedParts = []) {
  assertObservationIndex(index);
  for (const part of moduleManifestStagedParts) {
    const bytes = Buffer.byteLength(part.text, 'utf8');
    if (bytes !== part.sizeBytes || part.sha256 !== sha256(part.text) || bytes >= 40_000) {
      throw new Error(`generator observation staged module manifest 分片无效：${part.path}`);
    }
    assertContained(root, resolve(root, part.path));
  }
  for (const module of stagedModules) {
    const rows = [];
    for (const part of module.stagedParts) {
      const bytes = Buffer.byteLength(part.text, 'utf8');
      if (bytes !== part.sizeBytes || part.sha256 !== sha256(part.text) || bytes >= 40_000) {
        throw new Error(`generator observation staged shard 无效：${part.path}`);
      }
      assertContained(root, resolve(root, part.path));
      rows.push(...part.text.trim().split('\n').filter(Boolean).map((line) => JSON.parse(line)));
    }
    if (rows.length !== module.rowCount || sha256OfCanonicalJson(rows) !== module.aggregateDigest) {
      throw new Error(`generator observation staged aggregate 漂移：${module.module}`);
    }
    if (rows.some((row, index) => index > 0 && compareOrdinal(rows[index - 1].sourceRowId, row.sourceRowId) >= 0)) {
      throw new Error(`generator observation staged row 排序漂移：${module.module}`);
    }
  }
}

function assertValidTemplateIndexes(module, templateKeys) {
  if (Object.hasOwn(module, 'templateDigestMap') || Object.hasOwn(module, 'templateDigestMapPaths')
    || !Array.isArray(module.templateDigestMapPathIndexes)) {
    throw new Error(`generator observation module templateDigestMapPathIndexes 无效：${module.module}`);
  }
  const idxs = module.templateDigestMapPathIndexes;
  for (let i = 0; i < idxs.length; i += 1) {
    if (!Number.isInteger(idxs[i]) || idxs[i] < 0 || idxs[i] >= templateKeys.length || (i > 0 && idxs[i] <= idxs[i - 1])) {
      throw new Error(`generator observation module templateDigestMapPathIndexes 顺序或范围无效：${module.module}`);
    }
  }
}

function assertObservationIndex(index) {
  if (!['ofsl-v2-generator-observation-index-2', 'ofsl-v2-generator-observation-index-3', 'ofsl-v2-generator-observation-index-4', 'ofsl-v2-generator-observation-index-5'].includes(index.schemaVersion)) {
    throw new Error('generator observation index schemaVersion 无效');
  }
  if (!Array.isArray(index.modules) || index.modules.length === 0) throw new Error('generator observation index 缺少 modules');
  if (index.schemaVersion !== 'ofsl-v2-generator-observation-index-5'
    && index.rowCount !== index.modules.reduce((total, module) => total + module.rowCount, 0)) {
    throw new Error('generator observation index rowCount 漂移');
  }
  if (index.schemaVersion === 'ofsl-v2-generator-observation-index-5') {
    if (!Array.isArray(index.moduleManifestParts) || index.moduleManifestParts.length === 0) {
      throw new Error('generator observation index 缺少 moduleManifestParts');
    }
    for (const module of index.modules) {
      if (typeof module?.module !== 'string' || Object.hasOwn(module, 'parts') || Object.hasOwn(module, 'templateDigestMap')) {
        throw new Error(`generator observation index-5 module 摘要无效：${module?.module ?? '<unknown>'}`);
      }
    }
    const { indexDigest, ...withoutDigest } = index;
    if (indexDigest !== sha256(JSON.stringify(sortKeysDeep(withoutDigest)))) throw new Error('generator observation index digest 漂移');
    return;
  }
  if (!index.templateDigestMap || typeof index.templateDigestMap !== 'object' || Array.isArray(index.templateDigestMap)) {
    throw new Error('generator observation index templateDigestMap 无效');
  }
  const templateKeys = Object.keys(index.templateDigestMap).sort(compareOrdinal);
  for (const module of index.modules) {
    if (index.schemaVersion === 'ofsl-v2-generator-observation-index-2') {
      if (!module.templateDigestMap || typeof module.templateDigestMap !== 'object' || Array.isArray(module.templateDigestMap)) {
        throw new Error(`generator observation module templateDigestMap 无效：${module.module}`);
      }
      continue;
    }
    if (index.schemaVersion === 'ofsl-v2-generator-observation-index-4') {
      assertValidTemplateIndexes(module, templateKeys);
      continue;
    }
    if (Object.hasOwn(module, 'templateDigestMap') || !Array.isArray(module.templateDigestMapPaths)) {
      throw new Error(`generator observation module templateDigestMapPaths 无效：${module.module}`);
    }
    const orderedPaths = [...module.templateDigestMapPaths].sort(compareOrdinal);
    if (new Set(module.templateDigestMapPaths).size !== orderedPaths.length
      || module.templateDigestMapPaths.some((path, index) => path !== orderedPaths[index])) {
      throw new Error(`generator observation module templateDigestMapPaths 顺序无效：${module.module}`);
    }
  }
  const { indexDigest, ...withoutDigest } = index;
  if (indexDigest !== sha256(JSON.stringify(sortKeysDeep(withoutDigest)))) throw new Error('generator observation index digest 漂移');
}

function digestMapFromIndexes(digestMap, indexes, module) {
  const keys = Object.keys(digestMap).sort(compareOrdinal);
  const selected = {};
  for (const idx of indexes) {
    const path = keys[idx];
    if (path === undefined) throw new Error(`generator observation templateDigestMap 下标越界：${module}:${idx}`);
    selected[path] = digestMap[path];
  }
  return selected;
}

function digestMapFromPaths(digestMap, paths, module) {
  const selected = {};
  for (const path of paths) {
    if (!Object.hasOwn(digestMap, path)) throw new Error(`generator observation templateDigestMap 缺少路径：${module}:${path}`);
    selected[path] = digestMap[path];
  }
  return selected;
}

function validateObservationGeneratedCoreAnchors(rows, module) {
  for (const row of rows) {
    assert.equal(Object.hasOwn(row, 'generatedCoreAnchor'), true,
      `generator observation 缺少 generatedCoreAnchor：${module}:${row.sourceRowId ?? '<unknown>'}`);
    const anchor = row.generatedCoreAnchor;
    assert.equal(anchor === null || typeof anchor === 'string', true,
      `generator observation generatedCoreAnchor 类型无效：${module}:${row.sourceRowId ?? '<unknown>'}`);
    if (anchor !== null) assert.match(anchor, GENERATED_CORE_ANCHOR,
      `generator observation generatedCoreAnchor 格式无效：${module}:${row.sourceRowId ?? '<unknown>'}`);
  }
}

function mergeDigestMaps(observations, key) {
  const merged = {};
  for (const observation of observations) {
    for (const [path, digest] of Object.entries(observation[key] ?? {})) {
      if (merged[path] && merged[path] !== digest) {
        throw new Error(`generator observation ${key} drift: ${path}`);
      }
      merged[path] = digest;
    }
  }
  return Object.fromEntries(Object.entries(merged).sort(([left], [right]) => compareOrdinal(left, right)));
}

export function withDigest(value, field) {
  return { ...value, [field]: sha256(JSON.stringify(sortKeysDeep(value))) };
}

export function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

export function compareOrdinal(left, right) {
  return left < right ? -1 : left > right ? 1 : 0;
}

export function assertContained(root, path) {
  const relation = relative(resolve(root), resolve(path));
  if (relation === '..' || relation.startsWith(`..${sep}`)) throw new Error(`generator observation path 越界：${path}`);
}
