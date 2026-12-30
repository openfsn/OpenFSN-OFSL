import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, relative, resolve, sep } from 'node:path';

import { sha256OfCanonicalJson, sortKeysDeep } from '../../../scripts/release/lib/release-utils.mjs';
import { captureCiFileIdentities, verifyCiExecutionEvidence } from '../../../scripts/ci/ofsl-ci-evidence.mjs';
import { ofstdWaveOwnerPlan } from './run-ofstd-wave.mjs';

export const OFSTD_STAGE_CACHE_PATH = 'reports/migrations/v2/ofstd-stage-cache.json';
export const OFSTD_STAGES = Object.freeze(['wave1', 'wave2', 'aggregate', 'bindings']);

const CORE_INPUT_ROOTS = Object.freeze([
  'cmake/ofsl-module.cmake',
  'config/ofstd-stl-allowlist.json',
  'config/ofstd-stl-allowlist-platform.json',
  'cpp/core/atomic',
  'cpp/core/binary',
  'cpp/core/collections',
  'cpp/core/deterministic_random',
  'cpp/core/execution',
  'cpp/core/math',
  'cpp/core/memory_buffer',
  'cpp/core/numeric',
  'cpp/core/ofstd',
  'cpp/core/synchronization',
  'cpp/core/text_codec',
  'cpp/core/time',
  'cpp/runtime',
  'scripts/cmake',
  'scripts/native',
  'tests/collections',
  'tests/execution',
  'tests/memory',
  'tests/ofstd',
  'tests/synchronization',
  'tests/time',
]);

const BINDING_EXTRA_ROOTS = Object.freeze([
  'generator/templates/cpp_core',
  'generator/templates/cpp_sdk',
  'generator/templates/ts_sdk',
  'packages/ofsl-runtime/src',
  'scripts/generator',
  'scripts/wasm',
  'tests/framework',
  'tests/modules/ofstd',
  'tests/fixtures/ofstd-conformance',
]);

export function buildOfstdStageInputDigests({ candidate, root }) {
  const units = candidate.requiredProfiles.find((profile) => profile.profile === 'ofstd')?.contractUnits ?? [];
  assert.equal(units.length, 11, 'OFSTD stage cache contract units 必须为11');
  const coreFileDigestMap = digestRoots(CORE_INPUT_ROOTS, root);
  const bindingFileDigestMap = digestRoots([...CORE_INPUT_ROOTS, ...BINDING_EXTRA_ROOTS], root);
  const projection = {
    caseAllocationDigest: candidate.receiptCoverageDigestMap.caseAllocation,
    sourceDigestMap: selectUnitMap(candidate.sourceDigestMap, units),
    idlDigestMap: selectUnitMap(candidate.idlDigestMap, units),
    cabiDigestMap: selectUnitMap(candidate.cabiDigestMap, units),
  };
  const stageDigest = (stage) => {
    const owner = ofstdWaveOwnerPlan(stage, units);
    // 测试夹具或未知 unit 不推断归属，扩大为整个候选集合。
    const selected = expandCoreClosure(owner.units.every((unit) => units.includes(unit)) ? owner.units : units,
      units, coreFileDigestMap, root);
    const files = Object.fromEntries(Object.entries(coreFileDigestMap).filter(([path]) => {
      const coreUnit = /^cpp\/core\/([^/]+)\//u.exec(path)?.[1];
      return !coreUnit || coreUnit === 'ofstd' || selected.includes(coreUnit);
    }));
    return sha256OfCanonicalJson({ schemaVersion: 'ofsl-ofstd-core-stage-input-2',
      stage, units: selected, projection: {
        ...projection,
        sourceDigestMap: selectUnitMap(candidate.sourceDigestMap, selected),
        idlDigestMap: selectUnitMap(candidate.idlDigestMap, selected),
        cabiDigestMap: selectUnitMap(candidate.cabiDigestMap, selected),
      }, coreFileDigestMap: files });
  };
  const bindingDigest = sha256OfCanonicalJson({
    schemaVersion: 'ofsl-ofstd-binding-stage-input-1',
    projection,
    sdkDigestMap: selectUnitMap(candidate.sdkDigestMap, units),
    wasmDigestMap: selectUnitMap(candidate.wasmDigestMap, units),
    generationRunId: candidate.generationRunId,
    generatorDigestMap: candidate.generatorDigestMap,
    templateDigestMap: candidate.templateDigestMap,
    bindingFileDigestMap,
  });
  return { wave1: stageDigest('wave1'), wave2: stageDigest('wave2'), aggregate: stageDigest('aggregate'), bindings: bindingDigest };
}

export function readOfstdStageCache({ root }) {
  const path = resolve(root, OFSTD_STAGE_CACHE_PATH);
  if (!existsSync(path)) return null;
  const cache = JSON.parse(readFileSync(path, 'utf8'));
  validateCache(cache);
  return cache;
}

export function cachedStageEvidence(cache, stage, inputDigest, { current, evidenceRoot } = {}) {
  const entry = cache?.stages?.[stage];
  if (!entry || entry.inputDigest !== inputDigest) return null;
  // 旧 summary/inputDigest 不是成功执行证明；不得给旧缓存事后补齐身份。
  if (!entry.execution || !current || !evidenceRoot || stage === 'bindings') return null;
  try {
    const ref = entry.execution;
    const file = resolve(evidenceRoot, ref.path);
    assertContained(evidenceRoot, file);
    captureCiFileIdentities({ root: evidenceRoot, paths: [ref.path] });
    assert.equal(lstatSync(file).isSymbolicLink(), false, 'cache execution 禁止链接');
    const bytes = readFileSync(file);
    assert.equal(sha256(bytes), ref.sha256, 'cache execution 原始字节漂移');
    const execution = JSON.parse(bytes.toString('utf8'));
    const verification = verifyCiExecutionEvidence({
      evidence: execution, current: { stages: [current] }, evidenceRoot: dirname(file),
      requiredStages: [current.name], requiredCases: [],
    });
    if (!verification.ok) return null;
  } catch { return null; }
  return structuredClone(entry.evidence);
}

export function writeOfstdStageCache({ root, inputDigests, evidenceByStage, executionByStage = {} }) {
  const completedStages = OFSTD_STAGES.filter((stage) => evidenceByStage[stage] !== undefined);
  assert.ok(completedStages.length > 0, 'OFSTD stage cache 至少需要一个完成 stage');
  const stages = Object.fromEntries(completedStages.map((stage) => [stage, {
    inputDigest: inputDigests[stage],
    evidence: evidenceByStage[stage],
    ...(executionByStage[stage] ? { execution: executionByStage[stage] } : {}),
  }]));
  const body = { schemaVersion: 'ofsl-ofstd-stage-cache-1', stages };
  const cache = { ...body, cacheDigest: sha256OfCanonicalJson(body) };
  validateCache(cache);
  const text = `${JSON.stringify(sortKeysDeep(cache), null, 2)}\n`;
  assert.ok(Buffer.byteLength(text, 'utf8') < 40_000, 'OFSTD stage cache 超过40K');
  const path = resolve(root, OFSTD_STAGE_CACHE_PATH);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text, 'utf8');
  return cache;
}

function validateCache(cache) {
  assert.equal(cache?.schemaVersion, 'ofsl-ofstd-stage-cache-1', 'OFSTD stage cache schemaVersion 无效');
  assert.equal(cache.cacheDigest, sha256OfCanonicalJson(withoutField(cache, 'cacheDigest')), 'OFSTD stage cache digest 漂移');
  const stages = Object.keys(cache.stages ?? {});
  assert.ok(stages.length > 0, 'OFSTD stage cache stage 集合为空');
  assert.equal(stages.every((stage) => OFSTD_STAGES.includes(stage)), true,
    'OFSTD stage cache 包含未知 stage');
  for (const stage of stages) {
    assert.match(cache.stages[stage].inputDigest ?? '', /^[0-9a-f]{64}$/, `OFSTD stage cache ${stage} input digest 无效`);
    assert.equal(typeof cache.stages[stage].evidence, 'object', `OFSTD stage cache ${stage} evidence 缺失`);
  }
}

function digestRoots(roots, root) {
  const paths = roots.flatMap((path) => listFiles(path, root)).sort(compare);
  assert.equal(new Set(paths).size, paths.length, 'OFSTD stage cache source path 重复');
  return Object.fromEntries(paths.map((path) => [path, sha256(readFileSync(resolve(root, path)))]));
}

function listFiles(repoPath, root) {
  const absolute = resolve(root, repoPath);
  assertContained(root, absolute);
  assert.equal(existsSync(absolute), true, `OFSTD stage cache 输入缺失：${repoPath}`);
  const stat = lstatSync(absolute);
  assert.equal(stat.isSymbolicLink(), false, `OFSTD stage cache 禁止链接：${repoPath}`);
  if (stat.isFile()) return [normalize(repoPath)];
  return readdirSync(absolute, { withFileTypes: true }).flatMap((entry) => {
    const child = normalize(`${repoPath}/${entry.name}`);
    if (entry.isSymbolicLink()) assert.fail(`OFSTD stage cache 禁止链接：${child}`);
    if (entry.isDirectory()) return listFiles(child, root);
    return entry.isFile() ? [child] : [];
  });
}

function selectUnitMap(map, units) {
  return Object.fromEntries([...units].sort(compare).map((unit) => {
    assert.match(map?.[unit] ?? '', /^[0-9a-f]{64}$/, `OFSTD stage cache digest map 缺少 ${unit}`);
    return [unit, map[unit]];
  }));
}

function expandCoreClosure(initial, units, files, root) {
  const selected = new Set(initial);
  let changed;
  do {
    changed = false;
    for (const path of Object.keys(files)) {
      if (!path.startsWith('cpp/core/') && !path.startsWith('cpp/runtime/')) continue;
      const owner = /^cpp\/core\/([^/]+)\//u.exec(path)?.[1];
      if (owner && owner !== 'ofstd' && !selected.has(owner)) continue;
      if (!/\.(?:cpp|h|hpp)$/u.test(path)) continue;
      const source = readFileSync(resolve(root, path), 'utf8');
      for (const match of source.matchAll(/^\s*#\s*include\s*(?![<"])([^\s]+)/gmu)) {
        if (path.startsWith('cpp/runtime/')
          && (match[1] === 'OFSN_COMPILED_POLICY_CATALOG_INCLUDE' || match[1] === 'OFSN_STATUS_ALL_ERRORS_INCLUDE')) {
          continue;
        }
        return [...units].sort(compare);
      }
      for (const match of source.matchAll(/^\s*#\s*include\s*"([^"]+)"/gmu)) {
        for (const unit of units) {
          const header = match[1].replaceAll('\\', '/');
          if ((header.includes(`/core/${unit}/`) || header.includes(`../${unit}/`)
            || header.endsWith(`/${unit}_core.h`) || header === `${unit}_core.h`
            || header.endsWith(`/ofsn_${unit}.h`) || header === `ofsn_${unit}.h`) && !selected.has(unit)) {
            selected.add(unit);
            changed = true;
          }
        }
      }
    }
  } while (changed);
  return [...selected].sort(compare);
}

function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

function assertContained(root, path) {
  const relation = relative(resolve(root), resolve(path));
  assert.ok(relation === '' || (relation !== '..' && !relation.startsWith(`..${sep}`)), `OFSTD stage cache path 越界：${path}`);
}

function normalize(path) {
  return path.replaceAll('\\', '/');
}

function compare(left, right) {
  return left < right ? -1 : left > right ? 1 : 0;
}

function withoutField(value, field) {
  const { [field]: _removed, ...rest } = value;
  return rest;
}
