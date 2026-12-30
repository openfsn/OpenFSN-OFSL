import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, extname, relative, resolve, sep } from 'node:path';
import { test } from 'node:test';

import { sha256OfCanonicalJson } from '../../../scripts/release/lib/release-utils.mjs';
import { repoRoot } from '../../../scripts/lib/ofsl-contract-utils.mjs';

const GENERATOR_ENTRY = 'scripts/generator/generate-from-idl.mjs';
const GENERATOR_ROOT = 'scripts/generator';
const ABI_RUNTIME_INPUTS = Object.freeze([
  'packages/ofsl-runtime/src/canonicalJson.ts',
]);
const ACTIVE_TEMPLATE_GROUPS = Object.freeze([
  'generator/templates/cpp_core',
  'generator/templates/ts_sdk',
  'generator/templates/cpp_sdk',
]);

test('Plan0037 freshness closure 必须绑定 Generator 本地 import 闭包、active templates 与唯一 canonical codec', () => {
  const observation = readJson('reports/migrations/v2/generator-observation.json');
  const artifacts = readJson('reports/migrations/v2/generator-artifacts.json');
  const candidate = readJson('reports/migrations/v2/candidate-manifest.json');
  const current = readJson('tests/migration/v2/current-inventory.json');
  const target = readJson('tests/migration/v2/target-decisions.json');
  const expectedGeneratorInputs = [
    ...collectGeneratorImportClosure(GENERATOR_ENTRY),
    ...ABI_RUNTIME_INPUTS,
  ].filter((path, index, paths) => paths.indexOf(path) === index).sort(compareOrdinal);
  const expectedTemplates = ACTIVE_TEMPLATE_GROUPS.flatMap(listFilesRecursively).sort(compareOrdinal);
  const failures = [];

  verifyDigestCoverage({
    label: 'generation observation generatorDigestMap',
    digestMap: observation.generatorDigestMap,
    expectedPaths: expectedGeneratorInputs,
    failures,
  });
  verifyDigestCoverage({
    label: 'candidate generatorDigestMap',
    digestMap: candidate.generatorDigestMap,
    expectedPaths: expectedGeneratorInputs,
    failures,
  });
  verifyDigestCoverage({
    label: 'candidate templateDigestMap',
    digestMap: candidate.templateDigestMap,
    expectedPaths: expectedTemplates,
    failures,
  });

  const baseline = candidateSourceTreeDigest({ candidate, current, target, artifacts });
  if (baseline !== candidate.sourceTreeDigest) failures.push('candidate sourceTreeDigest 未绑定当前 digest maps');
  for (const path of expectedGeneratorInputs.filter((item) => Object.hasOwn(candidate.generatorDigestMap ?? {}, item))) {
    const changed = structuredClone(candidate);
    changed.generatorDigestMap[path] = mutateDigest(changed.generatorDigestMap[path]);
    if (candidateSourceTreeDigest({ candidate: changed, current, target, artifacts }) === baseline) {
      failures.push(`candidate sourceTreeDigest 对 Generator input 不敏感：${path}`);
    }
  }
  for (const path of expectedTemplates.filter((item) => Object.hasOwn(candidate.templateDigestMap ?? {}, item))) {
    const changed = structuredClone(candidate);
    changed.templateDigestMap[path] = mutateDigest(changed.templateDigestMap[path]);
    if (candidateSourceTreeDigest({ candidate: changed, current, target, artifacts }) === baseline) {
      failures.push(`candidate sourceTreeDigest 对 template input 不敏感：${path}`);
    }
  }

  assert.deepEqual(failures, []);
});

function collectGeneratorImportClosure(entryPath) {
  const generatorRoot = resolve(repoRoot, GENERATOR_ROOT);
  const pending = [entryPath];
  const visited = new Set();
  while (pending.length > 0) {
    const path = pending.pop();
    if (visited.has(path)) continue;
    visited.add(path);
    const absolutePath = resolve(repoRoot, path);
    for (const specifier of localModuleSpecifiers(readFileSync(absolutePath, 'utf8'))) {
      if (!specifier.startsWith('.')) continue;
      const dependency = resolveLocalModule(dirname(absolutePath), specifier);
      if (!dependency || !isContained(generatorRoot, dependency)) continue;
      pending.push(toRepoPath(dependency));
    }
  }
  return [...visited].sort(compareOrdinal);
}

function localModuleSpecifiers(source) {
  const specifiers = [];
  const staticImports = /(?:^|\n)\s*(?:import|export)\s+(?:[^;]*?\s+from\s+)?['"]([^'"]+)['"]\s*;/g;
  const dynamicImports = /\bimport\(\s*['"]([^'"]+)['"]\s*\)/g;
  for (const match of source.matchAll(staticImports)) specifiers.push(match[1]);
  for (const match of source.matchAll(dynamicImports)) specifiers.push(match[1]);
  return specifiers;
}

function resolveLocalModule(parent, specifier) {
  const candidate = resolve(parent, specifier);
  const candidates = extname(candidate)
    ? [candidate]
    : [candidate, `${candidate}.mjs`, `${candidate}.js`, `${candidate}.json`];
  return candidates.find((path) => existsSync(path) && statSync(path).isFile()) ?? null;
}

function listFilesRecursively(directory) {
  const absoluteDirectory = resolve(repoRoot, directory);
  return readdirSync(absoluteDirectory, { withFileTypes: true }).flatMap((entry) => {
    const path = resolve(absoluteDirectory, entry.name);
    if (entry.isDirectory()) return listFilesRecursively(toRepoPath(path));
    return entry.isFile() ? [toRepoPath(path)] : [];
  });
}

function verifyDigestCoverage({ label, digestMap, expectedPaths, failures }) {
  const missing = expectedPaths.filter((path) => !Object.hasOwn(digestMap ?? {}, path));
  if (missing.length > 0) failures.push(`${label} 缺少受保护输入：${missing.join(', ')}`);
  for (const path of expectedPaths.filter((item) => Object.hasOwn(digestMap ?? {}, item))) {
    const actual = sha256(readFileSync(resolve(repoRoot, path)));
    if (digestMap[path] !== actual) failures.push(`${label} digest 漂移：${path}`);
  }
}

function candidateSourceTreeDigest({ candidate, current, target, artifacts }) {
  return sha256OfCanonicalJson({
    currentInventoryIndexDigest: current.indexDigest ?? null,
    targetDecisionIndexDigest: target.indexDigest,
    sourceDigestMap: candidate.sourceDigestMap,
    idlDigestMap: candidate.idlDigestMap,
    cabiDigestMap: candidate.cabiDigestMap,
    artifactIndexDigest: artifacts.indexDigest,
    oldSurfaceNegativeDigest: sha256OfCanonicalJson(artifacts.oldSurfaceNegative ?? []),
    sdkDigestMap: candidate.sdkDigestMap,
    wasmDigestMap: candidate.wasmDigestMap,
    generatorDigestMap: candidate.generatorDigestMap,
    templateDigestMap: candidate.templateDigestMap,
  });
}

function mutateDigest(digest) {
  return `${digest[0] === '0' ? '1' : '0'}${digest.slice(1)}`;
}

function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

function isContained(root, path) {
  const relation = relative(root, path);
  return relation === '' || (relation !== '..' && !relation.startsWith(`..${sep}`));
}

function toRepoPath(path) {
  return relative(repoRoot, path).split(sep).join('/');
}

function readJson(path) {
  return JSON.parse(readFileSync(resolve(repoRoot, path), 'utf8'));
}

function compareOrdinal(left, right) {
  return left < right ? -1 : left > right ? 1 : 0;
}
