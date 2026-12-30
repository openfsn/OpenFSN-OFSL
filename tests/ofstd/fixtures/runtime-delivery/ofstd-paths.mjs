import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

export const OFSTD_UNITS = Object.freeze(['numeric', 'math', 'binary', 'memory_buffer']);

export function readOfstdMatrixManifest(repoRoot, unit) {
  return readCanonicalJson(repoRoot, unit, `${unit}.matrix.manifest.json`);
}

export function readOfstdVectors(repoRoot, unit) {
  return readCanonicalJson(repoRoot, unit, `vectors/${unit}.json`);
}

export function readOfstdIdl(repoRoot, unit, manifest) {
  assertUnit(unit);
  if (typeof manifest?.idl !== 'string' || manifest.idl.length === 0) {
    throw new Error(`${unit} manifest 缺少 canonical IDL 路径`);
  }
  return readJsonPath(repoRoot, manifest.idl);
}

function readCanonicalJson(repoRoot, unit, suffix) {
  assertUnit(unit);
  return readJsonPath(repoRoot, `tests/modules/ofstd/${suffix}`);
}

function readJsonPath(repoRoot, relativePath) {
  const path = resolve(repoRoot, ...relativePath.split('/'));
  const source = readFileSync(path, 'utf8');
  return {
    path,
    relativePath,
    source,
    value: JSON.parse(source),
  };
}

function assertUnit(unit) {
  if (!OFSTD_UNITS.includes(unit)) {
    throw new Error(`未知 OFSTD unit：${unit}`);
  }
}
